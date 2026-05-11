# Viber Team Generator — PRD

## Problem Statement (verbatim)
Build me a website where I can give multiple screenshot of viber. Extract name from viber and search into database. First ask me to import json file of list of players. Compare first name with name in db, if matched save it to generate team. Give option to generate 2 or 4 teams. Also add an option to add new player not listed from screenshot. As a manager I want to generate balanced team.

## Current Player Schema (Feb 2026 — updated)
```
{
  "name": "Janesh Devkota",
  "1st position Choice": "Defensive Mid",
  "1st position Value": 8,
  "1st position Rank": 5,
  "2nd position Choice": "Attacking Mid",
  "2nd position value": 5,
  "2nd position Rank": 3,
  "Stamina": 9
}
```
Stored internally as: `{ id, name, pos1, val1, rank1, pos2, val2, rank2, stamina }`

## Team Generation Rules (Feb 2026)
- Per-team formation for 7-a-side: **1 CB · 2 FB · 2 DMF · 1 AMF · 1 STR**
- Overflow (team_size > 7) extras added in order:
  `Center Back → Striker → Defensive Mid → Fullback Defense → Attacking Mid`
- Draft per position (snake-direction alternating):
  - **Pass A**: highest-value player whose `pos1` matches the slot (sorted by `val1 desc, rank1 desc, stamina desc`)
  - **Pass B**: if no 1st-choice candidate remains, highest-value player whose `pos2` matches (sorted by `val2 desc, rank2 desc, stamina desc`)
- Open slots after pass 1 → greedy bipartite by available value
- Stragglers → placed in any open slot (or appended) by lowest-team-skill preference

## User choices (latest)
- Screenshot OCR: Gemini 3 Flash (vision) via Emergent Universal LLM Key
- Auth: single-user (no login)
- Rank semantics: higher rank = better; used as tie-breaker when two players share the same value

## Architecture
- Backend: FastAPI + MongoDB (`motor`), `emergentintegrations` for Gemini 3 Flash vision
  - `/app/backend/server.py` — API routing, imports, schemas, OCR
  - `/app/backend/team_balancer.py` — Snake-draft team generation algorithm (extracted Feb 2026)
- Frontend: React 19 + Tailwind + Shadcn UI + lucide-react + sonner toasts + `html-to-image`
- Theme: Dark "Performance Pro" — #0A0A0A bg, Volt Green #CCFF00 accent

## Endpoints
- `GET /api/` — health
- `POST /api/players/import` — multipart JSON file; clears & inserts roster (auto-aliases column names)
- `GET /api/players` — list roster (excludes `_id`)
- `POST /api/players` — add single player
- `DELETE /api/players/{id}` — remove player
- `POST /api/screenshots/extract-names` — multi-image upload → Gemini extracts names → matched/unmatched
- `POST /api/teams/generate` — `{ attendee_ids, num_teams }`
- `POST /api/teams/generate-with-players` — `{ attendees[], num_teams }` (supports ad-hoc guests)
- `POST /api/matches` — persist a generated match for sharing
- `GET /api/matches`, `GET /api/matches/{id}`, `DELETE /api/matches/{id}`

## Frontend Flow (3 tabs)
1. **Database** — Sample JSON download, JSON import, roster table (Name · 1st Pos · V1 · R1 · 2nd Pos · V2 · R2 · Stamina)
2. **Attendance** — Viber screenshot upload (Gemini OCR), matched/unmatched summary, multi-select from roster with quick-add by 1st-choice position, ad-hoc guest form (new fields: pos1/val1/rank1/pos2/val2/rank2/stamina)
3. **Tactical Board** — Pick 2/3/4 teams, generate, manual tap-to-swap + pointer drag-and-drop, PNG export + native share

## Implemented (Feb 2026)
- [x] JSON roster import + CRUD with auto-alias for varying column names
- [x] Multi-screenshot OCR via Gemini 3 Flash
- [x] First-name case-insensitive matching (last-name disambiguation)
- [x] Add from roster (multi-select) + ad-hoc guest players
- [x] **NEW Feb 2026** — Migrated to `1st/2nd position choice/value/rank + stamina` schema
- [x] **NEW Feb 2026** — Snake-draft uses 1st-choice → 2nd-choice fallback; overflow order CB→STR→DMF→FB→AMF
- [x] **NEW Feb 2026** — Extracted team-balancer into `team_balancer.py` module
- [x] **NEW Feb 2026** — Stamina factored into draft sort (composite val+stam weighted per variant)
- [x] **NEW Feb 2026** — Three team variations generated each run (Balanced / Stamina First / Skill First); picker UI lets user choose; sorted by lowest skill-spread first
- [x] **NEW Feb 2026** — Fullback Defense rendered as `WD` on team/lineup displays (DB/roster still shows `FB`)
- [x] Mobile-friendly Pointer-Event drag-and-drop & tap-to-swap
- [x] Match Save / Share / PNG export with native share sheet
- [x] Position-aware Quick-add by 1st-choice role on attendance picker

## Roadmap (P2)
- [ ] Position balance indicator on Attendance tab (e.g., ✅ 2 CB · 4 FB · 2 DMF · 2 AMF · 4 STR)
- [ ] Per-team formation-mix badge on lineup card (e.g., `1·2·2·1·1`)
- [ ] Live Δ skill warning on manual swaps that unbalance teams
- [ ] Per-player skill toggle on share card

## Roadmap (P3)
- [ ] Inline edit of pos1/val1/rank1 in roster table (no re-import)
- [ ] Drag-to-reorder attendees
- [ ] "Recent attendances" quick-reload (last 5 matches)
- [ ] Auto team rotation across multiple matches
- [ ] Post-match results form that auto-tunes ratings

## Project Health
- Broken: None
- Mocked: None
- 3rd Party: Gemini 3 Flash Vision (Emergent LLM Key)
