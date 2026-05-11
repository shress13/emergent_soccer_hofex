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
    "Center Back",
    "Fullback Defense",
    "Defensive Mid",
    "Attacking Mid",
    "Striker",
]
# Map canonical position name -> Player field key
POSITION_FIELD = {
    "Center Back": "centerBack",
    "Fullback Defense": "fullbackDefense",
    "Defensive Mid": "defensiveMid",
    "Attacking Mid": "attackingMid",
    "Striker": "striker",
}


class Player(BaseModel):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    name: str
    centerBack: float = 0
    fullbackDefense: float = 0
    attackingMid: float = 0
    defensiveMid: float = 0
    striker: float = 0
    seed: float = 0
    stamina: float = 0


class PlayerImport(BaseModel):
    name: str
    centerBack: Optional[float] = 0
    fullbackDefense: Optional[float] = 0
    attackingMid: Optional[float] = 0
    defensiveMid: Optional[float] = 0
    striker: Optional[float] = 0
    seed: Optional[float] = 0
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
    "mid": "Attacking Mid",
    "midfielder": "Attacking Mid",
    "striker": "Striker",
    "forward": "Striker",
    "st": "Striker",
    "str": "Striker",
    "fw": "Striker",
}

# Map raw column names → canonical Player field key
RATING_KEY_ALIASES = {
    "centerback": "centerBack",
    "center back": "centerBack",
    "centreback": "centerBack",
    "centre back": "centerBack",
    "central defense": "centerBack",
    "central defence": "centerBack",
    "cb": "centerBack",
    "cd": "centerBack",
    "fullbackdefense": "fullbackDefense",
    "fullback defense": "fullbackDefense",
    "fullback defence": "fullbackDefense",
    "fullback": "fullbackDefense",
    "wing defense": "fullbackDefense",
    "wing defence": "fullbackDefense",
    "wb": "fullbackDefense",
    "fb": "fullbackDefense",
    "wd": "fullbackDefense",
    "defensivemid": "defensiveMid",
    "defensive mid": "defensiveMid",
    "defensive midfielder": "defensiveMid",
    "dmf": "defensiveMid",
    "dm": "defensiveMid",
    "attackingmid": "attackingMid",
    "attacking mid": "attackingMid",
    "attacking midfielder": "attackingMid",
    "amf": "attackingMid",
    "am": "attackingMid",
    "cam": "attackingMid",
    "striker": "striker",
    "forward": "striker",
    "st": "striker",
    "str": "striker",
    "seed": "seed",
    "seeding": "seed",
    "rating": "seed",
    "stamina": "stamina",
    "endurance": "stamina",
    "name": "name",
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
    """Build a Player-shaped dict from arbitrary input keys (case-insensitive,
    aliased: CenterBack, CB, Center Back -> centerBack, etc.)."""
    out = {
        "name": "",
        "centerBack": 0.0,
        "fullbackDefense": 0.0,
        "attackingMid": 0.0,
        "defensiveMid": 0.0,
        "striker": 0.0,
        "seed": 0.0,
        "stamina": 0.0,
    }
    for k, v in item.items():
        key = re.sub(r"\s+", " ", str(k).strip().lower())
        target = RATING_KEY_ALIASES.get(key)
        if not target:
            continue
        if target == "name":
            out["name"] = (v if isinstance(v, str) else str(v or "")).strip()
        else:
            out[target] = _num(v)
    # Legacy fallback: if seed missing but we have all-zero ratings + a 'seeding' column
    return out


def best_position(p: dict) -> str:
    """Return the canonical position name where the player rates highest."""
    return max(POSITIONS_CANONICAL, key=lambda pos: p.get(POSITION_FIELD[pos], 0))


def composite_skill(p: dict, pos: Optional[str] = None) -> float:
    """Composite skill for balancing = (rating at assigned/best position) + seed + stamina."""
    pos_name = pos or best_position(p)
    return (
        float(p.get(POSITION_FIELD[pos_name], 0) or 0)
        + float(p.get("seed", 0) or 0)
        + float(p.get("stamina", 0) or 0)
    )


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
        centerBack=p.centerBack or 0,
        fullbackDefense=p.fullbackDefense or 0,
        attackingMid=p.attackingMid or 0,
        defensiveMid=p.defensiveMid or 0,
        striker=p.striker or 0,
        seed=p.seed or 0,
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
    """Per-team formation slots. Baseline 7-a-side:
    1 Center Back + 2 Fullback Defense + 2 Defensive Mid + 1 Attacking Mid + 1 Striker.
    If team_size > 7 add extras in this priority order:
    first Attacking Mid, then Striker, then Fullback Defense (cycles)."""
    slots = {
        "Center Back": 1,
        "Fullback Defense": 2,
        "Defensive Mid": 2,
        "Attacking Mid": 1,
        "Striker": 1,
    }
    extras = team_size - 7
    toggle = ["Attacking Mid", "Striker", "Fullback Defense"]
    i = 0
    while extras > 0:
        slots[toggle[i % 3]] += 1
        extras -= 1
        i += 1
    return slots


def generate_balanced_teams(attendees: List[dict], num_teams: int) -> List[dict]:
    """Two-pass snake draft.
    Pass 1: for each formation slot, snake-draft only NATURAL specialists at
            that position (i.e. players whose best-rated position equals it),
            ranked by their rating at that position. Snake direction alternates
            every round to keep both teams fair.
    Pass 2: fill any leftover slots with the next-best player for that position
            from the remaining unassigned pool.
    This prevents a natural Fullback from being pulled into an Attacking Mid
    slot just because their AMF rating happens to be higher than some other
    leftover candidate's."""
    if num_teams < 2:
        raise HTTPException(status_code=400, detail="num_teams must be at least 2")
    if len(attendees) < num_teams:
        raise HTTPException(
            status_code=400,
            detail=f"Need at least {num_teams} attendees to form {num_teams} teams.",
        )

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

    used: set = set()

    def pick_key(p, pos):
        return (
            -float(p.get(POSITION_FIELD[pos], 0) or 0),
            -float(p.get("seed", 0) or 0),
            -float(p.get("stamina", 0) or 0),
        )

    # Pre-bucket players by their natural (best-rated) position
    natural_buckets = {pos: [] for pos in POSITIONS_CANONICAL}
    for i, p in enumerate(attendees):
        natural_buckets[best_position(p)].append(i)

    # Process scarce positions first; FB last (most populated, most flexible)
    POSITION_ORDER = [
        "Center Back",
        "Defensive Mid",
        "Striker",
        "Attacking Mid",
        "Fullback Defense",
    ]

    def assign(team, idx, pos):
        player = dict(attendees[idx])
        player["assignedPosition"] = pos
        team["members"].append(player)
        team["_filled"][pos] += 1
        team["total_skill"] += composite_skill(player, pos)
        used.add(idx)

    # ---------- PASS 1: naturals only, snake-draft per position ----------
    direction = 1
    for pos in POSITION_ORDER:
        max_rounds = max(t["_slots"].get(pos, 0) for t in teams)
        for round_idx in range(max_rounds):
            teams_needing = [
                t for t in teams
                if t["_slots"].get(pos, 0) > round_idx
                and len(t["members"]) < t["_size"]
            ]
            if not teams_needing:
                continue
            if direction == -1:
                teams_needing = list(reversed(teams_needing))
            naturals = sorted(
                [i for i in natural_buckets[pos] if i not in used],
                key=lambda i: pick_key(attendees[i], pos),
            )
            picks = naturals[: len(teams_needing)]
            for team, idx in zip(teams_needing, picks):
                assign(team, idx, pos)
            direction *= -1

    # ---------- PASS 2A: defenders stay on defense — extra CBs (and any other
    # unused defender naturals) get placed at Fullback Defense or Defensive
    # Mid (whichever they rate higher) even if the slot cap is exceeded. ---
    DEFENDER_BEST = {"Center Back", "Fullback Defense", "Defensive Mid"}
    unused_defenders = sorted(
        [
            i for i in range(len(attendees))
            if i not in used and best_position(attendees[i]) in DEFENDER_BEST
        ],
        key=lambda i: -max(
            float(attendees[i].get(POSITION_FIELD[pn], 0) or 0)
            for pn in DEFENDER_BEST
        ),
    )
    for idx in unused_defenders:
        p = attendees[idx]
        fb_r = float(p.get("fullbackDefense", 0) or 0)
        dmf_r = float(p.get("defensiveMid", 0) or 0)
        pos = "Fullback Defense" if fb_r >= dmf_r else "Defensive Mid"
        candidates = [t for t in teams if len(t["members"]) < t["_size"]]
        if not candidates:
            break
        target = min(candidates, key=lambda t: (t["total_skill"], len(t["members"])))
        assign(target, idx, pos)

    # ---------- PASS 2B: greedy bipartite — at each step, pick the (player,
    # open-slot) pair with the highest fit-adjusted rating. ---------------
    def fit_bonus(idx, pos):
        p = attendees[idx]
        max_rating = max(
            float(p.get(POSITION_FIELD[pn], 0) or 0) for pn in POSITIONS_CANONICAL
        )
        my_rating = float(p.get(POSITION_FIELD[pos], 0) or 0)
        if max_rating > 0 and my_rating == max_rating:
            return 0.5  # this position IS one of their best-rated
        if max_rating > 0 and my_rating >= max_rating - 1:
            return 0.2  # very close to their best
        return 0.0

    def pair_key(idx, pos, team):
        p = attendees[idx]
        r = float(p.get(POSITION_FIELD[pos], 0) or 0) + fit_bonus(idx, pos)
        return (
            r,
            float(p.get("seed", 0) or 0),
            float(p.get("stamina", 0) or 0),
            -team["total_skill"],
        )

    while True:
        # Build the list of open slots
        open_slots: list = []
        for team in teams:
            if len(team["members"]) >= team["_size"]:
                continue
            for pos in POSITIONS_CANONICAL:
                remaining = team["_slots"].get(pos, 0) - team["_filled"][pos]
                for _ in range(max(0, remaining)):
                    open_slots.append((team, pos))
        unused_idxs = [i for i in range(len(attendees)) if i not in used]
        if not open_slots or not unused_idxs:
            break

        best = None
        best_key = (-1.0, -1.0, -1.0, float("-inf"))
        for team, pos in open_slots:
            for idx in unused_idxs:
                key = pair_key(idx, pos, team)
                if key > best_key:
                    best_key = key
                    best = (team, pos, idx)
        if best is None:
            break
        team, pos, idx = best
        assign(team, idx, pos)

    # Any straggler players (only when attendee count > total slots) — assign
    # to their best position with team-roster room (slot cap relaxed)
    for idx in [i for i in range(len(attendees)) if i not in used]:
        player = attendees[idx]
        candidates = [t for t in teams if len(t["members"]) < t["_size"]] or teams
        target = min(candidates, key=lambda t: (t["total_skill"], len(t["members"])))
        best_pos = best_position(player)
        pc = dict(player)
        pc["assignedPosition"] = best_pos
        target["members"].append(pc)
        target["_filled"][best_pos] = target["_filled"].get(best_pos, 0) + 1
        target["total_skill"] += composite_skill(pc, best_pos)
        used.add(idx)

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
