from fastapi import FastAPI, APIRouter, UploadFile, File, HTTPException
from dotenv import load_dotenv
from starlette.middleware.cors import CORSMiddleware
from motor.motor_asyncio import AsyncIOMotorClient
import os
import json
import logging
import tempfile
import re
from pathlib import Path
from pydantic import BaseModel, Field
from typing import List, Optional
import uuid
from datetime import datetime, timezone

from emergentintegrations.llm.chat import LlmChat, UserMessage, FileContentWithMimeType

from team_balancer import (
    POSITIONS_CANONICAL,
    generate_variations,
)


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
    pos1: str = ""
    val1: float = 0
    rank1: float = 0
    pos2: str = ""
    val2: float = 0
    rank2: float = 0
    stamina: float = 0


class PlayerInput(BaseModel):
    name: str
    pos1: Optional[str] = ""
    val1: Optional[float] = 0
    rank1: Optional[float] = 0
    pos2: Optional[str] = ""
    val2: Optional[float] = 0
    rank2: Optional[float] = 0
    stamina: Optional[float] = 0


class GenerateTeamsRequest(BaseModel):
    attendee_ids: List[str]
    num_teams: int


# ---------- HELPERS ----------
POSITION_ALIASES = {
    "center back": "Center Back",
    "centerback": "Center Back",
    "centre back": "Center Back",
    "centreback": "Center Back",
    "central defense": "Center Back",
    "central defence": "Center Back",
    "cb": "Center Back",
    "cd": "Center Back",
    "fullback defense": "Fullback Defense",
    "fullback defence": "Fullback Defense",
    "fullbackdefense": "Fullback Defense",
    "fullback": "Fullback Defense",
    "wing defense": "Fullback Defense",
    "wing defence": "Fullback Defense",
    "wing back": "Fullback Defense",
    "wb": "Fullback Defense",
    "fb": "Fullback Defense",
    "wd": "Fullback Defense",
    "defensive mid": "Defensive Mid",
    "defensive midfielder": "Defensive Mid",
    "dmf": "Defensive Mid",
    "dm": "Defensive Mid",
    "cdm": "Defensive Mid",
    "attacking mid": "Attacking Mid",
    "attacking midfielder": "Attacking Mid",
    "amf": "Attacking Mid",
    "am": "Attacking Mid",
    "cam": "Attacking Mid",
    "striker": "Striker",
    "forward": "Striker",
    "st": "Striker",
    "str": "Striker",
    "fw": "Striker",
}


# Map input column name (lower-cased, whitespace-collapsed) -> Player field key.
# Supports the new schema with first/second position choice/value/rank.
COLUMN_ALIASES = {
    "name": "name",
    "player": "name",
    "player name": "name",

    "1st position choice": "pos1",
    "first position choice": "pos1",
    "1st choice": "pos1",
    "first choice": "pos1",
    "primary position": "pos1",
    "position 1": "pos1",
    "pos1": "pos1",
    "pos 1": "pos1",

    "1st position value": "val1",
    "first position value": "val1",
    "1st value": "val1",
    "first value": "val1",
    "value 1": "val1",
    "val1": "val1",

    "1st position rank": "rank1",
    "first position rank": "rank1",
    "1st rank": "rank1",
    "first rank": "rank1",
    "rank 1": "rank1",
    "rank1": "rank1",

    "2nd position choice": "pos2",
    "second position choice": "pos2",
    "2nd choice": "pos2",
    "second choice": "pos2",
    "secondary position": "pos2",
    "position 2": "pos2",
    "pos2": "pos2",
    "pos 2": "pos2",

    "2nd position value": "val2",
    "second position value": "val2",
    "2nd value": "val2",
    "second value": "val2",
    "value 2": "val2",
    "val2": "val2",

    "2nd position rank": "rank2",
    "second position rank": "rank2",
    "2nd rank": "rank2",
    "second rank": "rank2",
    "rank 2": "rank2",
    "rank2": "rank2",

    "stamina": "stamina",
    "endurance": "stamina",
}


def first_name(full_name: str) -> str:
    return re.split(r"\s+", full_name.strip())[0].lower() if full_name else ""


def _num(v):
    if v is None or v == "":
        return 0.0
    try:
        return float(v)
    except (TypeError, ValueError):
        return 0.0


def _normalize_position(raw) -> str:
    if not raw:
        return ""
    key = re.sub(r"\s+", " ", str(raw).strip().lower())
    val = POSITION_ALIASES.get(key)
    if val:
        return val
    # If the raw value is already a canonical name (case-insensitive match), keep it.
    for canon in POSITIONS_CANONICAL:
        if canon.lower() == key:
            return canon
    return ""


def _normalize_player(item: dict) -> dict:
    """Build a Player-shaped dict from arbitrary input keys for the new schema."""
    out = {
        "name": "",
        "pos1": "",
        "val1": 0.0,
        "rank1": 0.0,
        "pos2": "",
        "val2": 0.0,
        "rank2": 0.0,
        "stamina": 0.0,
    }
    for k, v in item.items():
        key = re.sub(r"\s+", " ", str(k).strip().lower())
        target = COLUMN_ALIASES.get(key)
        if not target:
            continue
        if target == "name":
            out["name"] = (v if isinstance(v, str) else str(v or "")).strip()
        elif target in ("pos1", "pos2"):
            out[target] = _normalize_position(v)
        else:
            out[target] = _num(v)
    return out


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

        await db.players.delete_many({})
        players = []
        for item in data:
            if not isinstance(item, dict):
                continue
            norm = _normalize_player(item)
            if not norm["name"]:
                continue
            player = Player(**norm)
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
async def add_player(p: PlayerInput):
    player = Player(
        name=p.name.strip(),
        pos1=_normalize_position(p.pos1 or ""),
        val1=p.val1 or 0,
        rank1=p.rank1 or 0,
        pos2=_normalize_position(p.pos2 or ""),
        val2=p.val2 or 0,
        rank2=p.rank2 or 0,
        stamina=p.stamina or 0,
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
                "You are an expert at extracting participant/sender names from chat app "
                "screenshots (Viber group chat). Rules:\n"
                "1. Return ONLY a JSON array of distinct names of participants/senders.\n"
                "2. Ignore system messages, timestamps, and message body text.\n"
                "3. Viber uses 'You (Firstname Lastname)' or 'you (Name)' for the viewer's own "
                "messages — when you see this, extract ONLY the name inside the parentheses "
                "(not the literal word 'You').\n"
                "4. Include first name AND last name whenever visible.\n"
                "5. Output example: [\"John Doe\", \"Marko P.\"] — no markdown, no commentary."
            ),
        ).with_model("gemini", "gemini-3-flash-preview")

        msg = UserMessage(
            text=(
                "Extract all unique participant/sender names visible in these Viber screenshots. "
                "If a line starts with 'You' or 'you (' take the name inside the parentheses. "
                "Return only a JSON array of names (first and last name if visible)."
            ),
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
            names = [ln.strip(" -•\t\"',") for ln in text.splitlines() if ln.strip()]

        def clean(n: str) -> str:
            m = re.match(r"^\s*you\s*\(\s*(.+?)\s*\)\s*$", n, flags=re.IGNORECASE)
            return m.group(1).strip() if m else n.strip()

        names = [clean(n) for n in names if clean(n)]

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

    db_players = await db.players.find({}, {"_id": 0}).to_list(1000)

    def last_name(full: str) -> str:
        parts = re.split(r"\s+", (full or "").strip())
        return parts[-1].lower() if len(parts) >= 2 else ""

    matched = []
    unmatched = []
    taken_ids = set()
    for extracted in all_names:
        ext_first = first_name(extracted)
        ext_last = last_name(extracted)
        candidates = [p for p in db_players if first_name(p["name"]) == ext_first and p["id"] not in taken_ids]
        chosen = None
        if len(candidates) == 1:
            chosen = candidates[0]
        elif len(candidates) > 1:
            if ext_last:
                exact = [c for c in candidates if last_name(c["name"]) == ext_last]
                if exact:
                    chosen = exact[0]
                else:
                    prefix = [c for c in candidates if last_name(c["name"]).startswith(ext_last)]
                    if prefix:
                        chosen = prefix[0]
        if chosen:
            matched.append({"extracted": extracted, "player": chosen})
            taken_ids.add(chosen["id"])
        else:
            unmatched.append(extracted)

    return {
        "extracted_names": all_names,
        "matched": matched,
        "unmatched": unmatched,
    }


# ---------- TEAM GENERATION ----------
@api_router.post("/teams/generate")
async def generate_teams(req: GenerateTeamsRequest):
    if req.num_teams < 2:
        raise HTTPException(status_code=400, detail="num_teams must be at least 2")

    all_players = await db.players.find({}, {"_id": 0}).to_list(2000)
    by_id = {p["id"]: p for p in all_players}
    attendees = [by_id[a] for a in req.attendee_ids if a in by_id]
    if len(attendees) != len(req.attendee_ids):
        raise HTTPException(status_code=400, detail="Some attendee IDs not found in DB")

    variations = generate_variations(attendees, req.num_teams)
    return {
        "num_teams": req.num_teams,
        "teams": variations[0]["teams"] if variations else [],
        "variations": variations,
    }


class GenerateTeamsWithPlayersRequest(BaseModel):
    attendees: List[Player]
    num_teams: int


@api_router.post("/teams/generate-with-players")
async def generate_teams_with_players(req: GenerateTeamsWithPlayersRequest):
    if req.num_teams < 2:
        raise HTTPException(status_code=400, detail="num_teams must be at least 2")
    attendees = [p.model_dump() for p in req.attendees]
    variations = generate_variations(attendees, req.num_teams)
    return {
        "num_teams": req.num_teams,
        "teams": variations[0]["teams"] if variations else [],
        "variations": variations,
    }


# ---------- MATCHES (persistence + sharing) ----------
class MatchCreate(BaseModel):
    name: Optional[str] = None
    teams: List[dict]
    num_teams: int


class Match(BaseModel):
    id: str
    name: str
    teams: List[dict]
    num_teams: int
    created_at: str


@api_router.post("/matches", response_model=Match)
async def save_match(req: MatchCreate):
    if req.num_teams < 2:
        raise HTTPException(status_code=400, detail="num_teams must be at least 2")
    match = Match(
        id=str(uuid.uuid4())[:8],
        name=(req.name or "").strip() or f"Match {datetime.now(timezone.utc).strftime('%b %d, %H:%M')}",
        teams=req.teams,
        num_teams=req.num_teams,
        created_at=datetime.now(timezone.utc).isoformat(),
    )
    await db.matches.insert_one(match.model_dump())
    return match


@api_router.get("/matches", response_model=List[Match])
async def list_matches():
    docs = await db.matches.find({}, {"_id": 0}).sort("created_at", -1).to_list(200)
    return docs


@api_router.get("/matches/{match_id}", response_model=Match)
async def get_match(match_id: str):
    doc = await db.matches.find_one({"id": match_id}, {"_id": 0})
    if not doc:
        raise HTTPException(status_code=404, detail="Match not found")
    return doc


@api_router.delete("/matches/{match_id}")
async def delete_match(match_id: str):
    res = await db.matches.delete_one({"id": match_id})
    if res.deleted_count == 0:
        raise HTTPException(status_code=404, detail="Match not found")
    return {"deleted": True}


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
