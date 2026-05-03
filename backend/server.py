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
POSITIONS_CANONICAL = [
    "Central Defense",
    "Wing Defense",
    "Defensive Mid",
    "Attacking Mid",
    "Striker",
]


class Player(BaseModel):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    name: str
    seeding: float = 0  # 1-5, higher = better
    position: str = ""


class PlayerImport(BaseModel):
    name: str
    seeding: Optional[float] = 0
    position: Optional[str] = ""


class GenerateTeamsRequest(BaseModel):
    attendee_ids: List[str]
    num_teams: int


# ---------- HELPERS ----------
POSITION_ALIASES = {
    "central defense": "Central Defense",
    "central defence": "Central Defense",
    "centre back": "Central Defense",
    "center back": "Central Defense",
    "cb": "Central Defense",
    "cd": "Central Defense",
    "wing defense": "Wing Defense",
    "wing defence": "Wing Defense",
    "wing back": "Wing Defense",
    "wd": "Wing Defense",
    "wb": "Wing Defense",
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
    "mid": "Attacking Mid",
    "midfielder": "Attacking Mid",
    "striker": "Striker",
    "forward": "Striker",
    "st": "Striker",
    "str": "Striker",
    "fw": "Striker",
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
    return POSITION_ALIASES.get(key, str(raw).strip())


def _normalize_player(item: dict) -> dict:
    """Accept current schema (name/seeding/position) and legacy per-position ratings.
    Keys are matched case-insensitively (e.g. 'Name', 'NAME', 'name' all work)."""
    # Build a case-insensitive lookup of the input dict
    ci = {str(k).strip().lower(): v for k, v in item.items()}

    name = (ci.get("name") or "").strip() if isinstance(ci.get("name"), str) else str(ci.get("name") or "").strip()

    # Seeding may come as 'seeding', 'seed', 'rating'
    seeding = ci.get("seeding")
    if seeding is None or seeding == "":
        seeding = ci.get("seed")
    if seeding is None or seeding == "":
        seeding = ci.get("rating")
    if seeding is None or seeding == "":
        legacy_vals = [
            _num(ci.get(k))
            for k in ("centraldefense", "wingdefense", "wingstriker", "mid", "striker",
                     "center_back", "wing_def", "wing_str", "midfielder")
        ]
        seeding = max(legacy_vals) if legacy_vals else 0

    position_raw = ci.get("position") or ci.get("pos") or ""
    return {
        "name": name,
        "seeding": _num(seeding),
        "position": _normalize_position(position_raw),
    }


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
async def add_player(p: PlayerImport):
    player = Player(
        name=p.name.strip(),
        seeding=p.seeding or 0,
        position=_normalize_position(p.position),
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
            # fallback: split lines
            names = [ln.strip(" -•\t\"',") for ln in text.splitlines() if ln.strip()]

        # Normalize 'you (Name)' patterns → just the Name inside parens
        def clean(n: str) -> str:
            m = re.match(r"^\s*you\s*\(\s*(.+?)\s*\)\s*$", n, flags=re.IGNORECASE)
            return m.group(1).strip() if m else n.strip()

        names = [clean(n) for n in names if clean(n)]

        # dedupe case-insensitive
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

    # Match against DB: match on first name; if multiple candidates, disambiguate by last name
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
            # disambiguate by last-name exact match first, then prefix match
            if ext_last:
                exact = [c for c in candidates if last_name(c["name"]) == ext_last]
                if exact:
                    chosen = exact[0]
                else:
                    prefix = [c for c in candidates if last_name(c["name"]).startswith(ext_last)]
                    if prefix:
                        chosen = prefix[0]
            # if still ambiguous, skip (don't auto-pick to avoid wrong match)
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
def _slot_template(team_size: int) -> dict:
    """Per-team formation slots. Baseline 7-a-side: 1 CD + 2 WD + 2 DMF + 1 AMF + 1 STR.
    If team_size > 7 add extras alternately to Wing Defense then Defensive Mid.
    If team_size < 7 leave as-is; smaller teams will simply not fill every slot."""
    slots = {
        "Central Defense": 1,
        "Wing Defense": 2,
        "Defensive Mid": 2,
        "Attacking Mid": 1,
        "Striker": 1,
    }
    extras = team_size - 7
    toggle = ["Wing Defense", "Defensive Mid"]
    i = 0
    while extras > 0:
        slots[toggle[i % 2]] += 1
        extras -= 1
        i += 1
    return slots


def generate_balanced_teams(attendees: List[dict], num_teams: int) -> List[dict]:
    """Divide attendees into num_teams aiming for the per-team formation while
    balancing total seeding across teams. Players whose position is missing or
    unrecognised, or who can't fit a slot, are assigned to whichever team needs
    more players and has the lowest current seeding total."""
    if num_teams < 2:
        raise HTTPException(status_code=400, detail="num_teams must be at least 2")
    if len(attendees) < num_teams:
        raise HTTPException(
            status_code=400,
            detail=f"Need at least {num_teams} attendees to form {num_teams} teams.",
        )

    def seed(p):
        return float(p.get("seeding") or 0)

    # Even team sizes (extras distributed to first teams)
    n = len(attendees)
    base, extra = divmod(n, num_teams)
    team_sizes = [base + (1 if i < extra else 0) for i in range(num_teams)]

    teams = []
    for i in range(num_teams):
        teams.append({
            "id": i + 1,
            "name": f"Team {i + 1}",
            "members": [],
            "total_skill": 0.0,
            "avg_skill": 0.0,
            "_slots": _slot_template(team_sizes[i]),
            "_filled": {pos: 0 for pos in POSITIONS_CANONICAL},
            "_size": team_sizes[i],
        })

    # Bucket by position
    buckets: dict = {pos: [] for pos in POSITIONS_CANONICAL}
    other: list = []
    for p in attendees:
        pos = _normalize_position(p.get("position"))
        if pos in buckets:
            buckets[pos].append(p)
        else:
            other.append(p)

    overflow: list = []

    # Assign per position, top seed first to team with lowest total + room for that position
    for pos_name in POSITIONS_CANONICAL:
        group = sorted(buckets[pos_name], key=seed, reverse=True)
        for player in group:
            candidates = [
                t for t in teams
                if t["_filled"][pos_name] < t["_slots"][pos_name]
                and len(t["members"]) < t["_size"]
            ]
            if not candidates:
                overflow.append(player)
                continue
            target = min(candidates, key=lambda t: (t["total_skill"], len(t["members"])))
            target["members"].append(player)
            target["_filled"][pos_name] += 1
            target["total_skill"] += seed(player)

    # Place unknown-position + overflow players where there is still room, balancing skill
    leftover = sorted(other + overflow, key=seed, reverse=True)
    for player in leftover:
        candidates = [t for t in teams if len(t["members"]) < t["_size"]]
        if not candidates:
            candidates = teams
        target = min(candidates, key=lambda t: (t["total_skill"], len(t["members"])))
        target["members"].append(player)
        target["total_skill"] += seed(player)

    # Finalize — strip private fields
    for t in teams:
        nn = max(len(t["members"]), 1)
        t["total_skill"] = round(t["total_skill"], 2)
        t["avg_skill"] = round(t["total_skill"] / nn, 2)
        for k in ("_slots", "_filled", "_size"):
            t.pop(k, None)
    return teams


@api_router.post("/teams/generate")
async def generate_teams(req: GenerateTeamsRequest):
    if req.num_teams < 2:
        raise HTTPException(status_code=400, detail="num_teams must be at least 2")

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
    if req.num_teams < 2:
        raise HTTPException(status_code=400, detail="num_teams must be at least 2")
    attendees = [p.model_dump() for p in req.attendees]
    teams = generate_balanced_teams(attendees, req.num_teams)
    return {"num_teams": req.num_teams, "teams": teams}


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
