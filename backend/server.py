from fastapi import FastAPI, APIRouter, UploadFile, File, HTTPException
from dotenv import load_dotenv
from starlette.middleware.cors import CORSMiddleware
from motor.motor_asyncio import AsyncIOMotorClient
import os
import json
import base64
import logging
import tempfile
import re
from pathlib import Path
from pydantic import BaseModel, Field
from typing import List, Optional
import uuid
from datetime import datetime, timezone

from emergentintegrations.llm.chat import LlmChat, UserMessage, FileContentWithMimeType


ROOT_DIR = Path(__file__).parent
load_dotenv(ROOT_DIR / '.env')

# MongoDB connection
mongo_url = os.environ['MONGO_URL']
client = AsyncIOMotorClient(mongo_url)
db = client[os.environ['DB_NAME']]

EMERGENT_LLM_KEY = os.environ.get('EMERGENT_LLM_KEY', '')

app = FastAPI()
api_router = APIRouter(prefix="/api")


# ---------- MODELS ----------
class Player(BaseModel):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    name: str
    centralDefense: float = 0
    wingDefense: float = 0
    wingStriker: float = 0
    striker: float = 0
    mid: float = 0


class PlayerImport(BaseModel):
    name: str
    centralDefense: Optional[float] = 0
    wingDefense: Optional[float] = 0
    wingStriker: Optional[float] = 0
    striker: Optional[float] = 0
    mid: Optional[float] = 0


class GenerateTeamsRequest(BaseModel):
    attendee_ids: List[str]
    num_teams: int  # 2 or 4


# ---------- HELPERS ----------
POSITIONS = ["centralDefense", "wingDefense", "wingStriker", "striker", "mid"]
FORMATION_7 = {
    "centralDefense": 1,
    "wingDefense": 2,
    "wingStriker": 2,
    "mid": 1,
    "striker": 1,
}


def first_name(full_name: str) -> str:
    return re.split(r"\s+", full_name.strip())[0].lower() if full_name else ""


# ---------- PLAYER ENDPOINTS ----------
@api_router.get("/")
async def root():
    return {"message": "Viber Team Generator API"}


@api_router.post("/players/import")
async def import_players(file: UploadFile = File(...)):
    try:
        content = await file.read()
        data = json.loads(content)
        if not isinstance(data, list):
            raise HTTPException(status_code=400, detail="JSON must be a list of players")

        # Clear existing players then insert new
        await db.players.delete_many({})
        players = []
        for item in data:
            p = PlayerImport(**item)
            player = Player(name=p.name, centralDefense=p.centralDefense or 0,
                            wingDefense=p.wingDefense or 0, wingStriker=p.wingStriker or 0,
                            striker=p.striker or 0, mid=p.mid or 0)
            players.append(player.model_dump())
        if players:
            await db.players.insert_many([p.copy() for p in players])
        return {"imported": len(players), "players": players}
    except json.JSONDecodeError:
        raise HTTPException(status_code=400, detail="Invalid JSON file")
    except Exception as e:
        logger.exception("Import failed")
        raise HTTPException(status_code=400, detail=str(e))


@api_router.get("/players", response_model=List[Player])
async def list_players():
    players = await db.players.find({}, {"_id": 0}).to_list(1000)
    return players


@api_router.post("/players", response_model=Player)
async def add_player(p: PlayerImport):
    player = Player(
        name=p.name,
        centralDefense=p.centralDefense or 0,
        wingDefense=p.wingDefense or 0,
        wingStriker=p.wingStriker or 0,
        striker=p.striker or 0,
        mid=p.mid or 0,
    )
    doc = player.model_dump()
    await db.players.insert_one(doc.copy())
    return player


@api_router.delete("/players/{player_id}")
async def delete_player(player_id: str):
    res = await db.players.delete_one({"id": player_id})
    if res.deleted_count == 0:
        raise HTTPException(status_code=404, detail="Player not found")
    return {"deleted": True}


# ---------- SCREENSHOT EXTRACTION ----------
@api_router.post("/screenshots/extract-names")
async def extract_names(files: List[UploadFile] = File(...)):
    """Accept multiple Viber screenshots. Use Gemini 3 Flash vision to extract names.
    Then match against DB players by first name (case-insensitive)."""
    if not EMERGENT_LLM_KEY:
        raise HTTPException(status_code=500, detail="EMERGENT_LLM_KEY not configured")

    all_names: list[str] = []
    temp_files: list[str] = []
    try:
        file_contents = []
        for f in files:
            data = await f.read()
            mime = f.content_type or "image/png"
            if mime not in ("image/png", "image/jpeg", "image/webp", "image/jpg"):
                mime = "image/png"
            suffix = ".png" if "png" in mime else ".jpg"
            with tempfile.NamedTemporaryFile(delete=False, suffix=suffix) as tmp:
                tmp.write(data)
                temp_files.append(tmp.name)
                file_contents.append(FileContentWithMimeType(file_path=tmp.name, mime_type=mime))

        chat = LlmChat(
            api_key=EMERGENT_LLM_KEY,
            session_id=f"viber-extract-{uuid.uuid4()}",
            system_message=(
                "You are an expert at extracting participant names from chat app screenshots "
                "(Viber group chat). Return ONLY a JSON array of distinct names you can see as chat "
                "senders/participants. Ignore system messages, dates, and message content. "
                "Return just the names as they appear, e.g. [\"John Doe\", \"Marko P.\"]. "
                "No extra commentary, no markdown."
            ),
        ).with_model("gemini", "gemini-3-flash-preview")

        msg = UserMessage(
            text="Extract all unique participant/sender names visible in these Viber screenshots. Return only a JSON array of names.",
            file_contents=file_contents,
        )
        response = await chat.send_message(msg)
        text = str(response).strip()

        # strip markdown code fences if present
        text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text, flags=re.MULTILINE).strip()

        names = []
        try:
            parsed = json.loads(text)
            if isinstance(parsed, list):
                names = [str(n).strip() for n in parsed if str(n).strip()]
        except Exception:
            # fallback: split lines
            names = [ln.strip(" -•\t\"',") for ln in text.splitlines() if ln.strip()]

        # dedupe case-insensitive by first name display
        seen = set()
        dedup = []
        for n in names:
            key = n.lower()
            if key not in seen:
                seen.add(key)
                dedup.append(n)
        all_names = dedup
    finally:
        for tf in temp_files:
            try:
                os.unlink(tf)
            except Exception:
                pass

    # Match against DB
    db_players = await db.players.find({}, {"_id": 0}).to_list(1000)
    matched = []
    unmatched = []
    matched_fns = set()
    for extracted in all_names:
        fn = first_name(extracted)
        match = next((p for p in db_players if first_name(p["name"]) == fn), None)
        if match and match["id"] not in matched_fns:
            matched.append({"extracted": extracted, "player": match})
            matched_fns.add(match["id"])
        elif not match:
            unmatched.append(extracted)

    return {
        "extracted_names": all_names,
        "matched": matched,
        "unmatched": unmatched,
    }


# ---------- TEAM GENERATION ----------
def best_position_for(player: dict, needed: dict) -> Optional[str]:
    """Return the position among those still needed (count>0) where the player rates highest."""
    available = [p for p, c in needed.items() if c > 0]
    if not available:
        return None
    return max(available, key=lambda pos: player.get(pos, 0))


def generate_balanced_teams(attendees: List[dict], num_teams: int) -> List[dict]:
    per_team = 7
    needed_total = num_teams * per_team
    if len(attendees) < needed_total:
        raise HTTPException(
            status_code=400,
            detail=f"Need {needed_total} players for {num_teams} teams; only {len(attendees)} attendees.",
        )

    # Each player's skill is their best rating across positions
    def skill(p):
        return max(p.get(pos, 0) for pos in POSITIONS)

    # Take top N players needed if more attendees than slots
    attendees_sorted = sorted(attendees, key=skill, reverse=True)
    selected = attendees_sorted[:needed_total]

    teams = []
    for i in range(num_teams):
        teams.append({
            "id": i + 1,
            "name": f"Team {i + 1}",
            "slots": {pos: [] for pos in POSITIONS},
            "needed": dict(FORMATION_7),
            "total_skill": 0.0,
        })

    # Greedy placement: highest skill first, place in team that needs their best position and has lowest total
    for player in selected:
        # rank positions by rating desc
        pos_ranking = sorted(POSITIONS, key=lambda pos: player.get(pos, 0), reverse=True)
        placed = False
        for pos in pos_ranking:
            candidate_teams = [t for t in teams if t["needed"][pos] > 0]
            if not candidate_teams:
                continue
            # choose team with lowest current total skill (balance)
            target = min(candidate_teams, key=lambda t: t["total_skill"])
            target["slots"][pos].append(player)
            target["needed"][pos] -= 1
            target["total_skill"] += player.get(pos, 0)
            placed = True
            break
        if not placed:
            # fallback: put into any team still needing anyone at any position
            for t in teams:
                for pos in POSITIONS:
                    if t["needed"][pos] > 0:
                        t["slots"][pos].append(player)
                        t["needed"][pos] -= 1
                        t["total_skill"] += player.get(pos, 0)
                        placed = True
                        break
                if placed:
                    break

    # Clean up "needed" field before returning
    for t in teams:
        t["total_skill"] = round(t["total_skill"], 2)
        del t["needed"]
    return teams


@api_router.post("/teams/generate")
async def generate_teams(req: GenerateTeamsRequest):
    if req.num_teams not in (2, 4):
        raise HTTPException(status_code=400, detail="num_teams must be 2 or 4")

    all_players = await db.players.find({}, {"_id": 0}).to_list(2000)
    # attendees may include ids not in db (ad-hoc). We only support DB ids here; ad-hoc ids
    # are passed as full embedded players from the frontend via a separate flow.
    by_id = {p["id"]: p for p in all_players}
    attendees = [by_id[a] for a in req.attendee_ids if a in by_id]
    if len(attendees) != len(req.attendee_ids):
        raise HTTPException(status_code=400, detail="Some attendee IDs not found in DB")

    teams = generate_balanced_teams(attendees, req.num_teams)
    return {"num_teams": req.num_teams, "teams": teams}


class GenerateTeamsWithPlayersRequest(BaseModel):
    attendees: List[Player]
    num_teams: int


@api_router.post("/teams/generate-with-players")
async def generate_teams_with_players(req: GenerateTeamsWithPlayersRequest):
    if req.num_teams not in (2, 4):
        raise HTTPException(status_code=400, detail="num_teams must be 2 or 4")
    attendees = [p.model_dump() for p in req.attendees]
    teams = generate_balanced_teams(attendees, req.num_teams)
    return {"num_teams": req.num_teams, "teams": teams}


# Include router
app.include_router(api_router)

app.add_middleware(
    CORSMiddleware,
    allow_credentials=True,
    allow_origins=os.environ.get('CORS_ORIGINS', '*').split(','),
    allow_methods=["*"],
    allow_headers=["*"],
)

logging.basicConfig(level=logging.INFO, format='%(asctime)s - %(name)s - %(levelname)s - %(message)s')
logger = logging.getLogger(__name__)


@app.on_event("shutdown")
async def shutdown_db_client():
    client.close()
