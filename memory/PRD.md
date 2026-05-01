# Viber Team Generator — PRD

## Problem Statement (verbatim)
Build me a website where I can give multiple screenshot of viber. Extract name from viber and search into database. First ask me to import json file of list of players. Compare first name with name in db, if matched save it to generate team. Give option to generate 2 or 4 teams. Also add an option to add new player not listed from screenshot. As a manager I want to generate balanced team with 1 mid, 3 defense, 1 striker, 1 mid.

## User choices
- Screenshot OCR: Gemini 3 Flash (vision) via Emergent Universal LLM Key
- Player JSON fields: name, centralDefense, wingDefense, wingStriker, striker, mid (0–10 skill ratings)
- Formation per team (7 players): 1 CD · 2 WD · 2 WS · 1 MID · 1 STR
- Balancing: each player assigned to best-rated position; total team skill balanced (greedy snake-like fill)
- Auth: single-user (no login)

## Architecture
- Backend: FastAPI + MongoDB (`motor`), `emergentintegrations` for Gemini 3 Flash vision
- Frontend: React 19 + Tailwind + Shadcn UI + lucide-react + sonner toasts
- Theme: Dark "Performance Pro" — #0A0A0A bg, Volt Green #CCFF00 accent, Barlow Condensed headings + Manrope body

## Endpoints
- `GET /api/` — health
- `POST /api/players/import` — multipart JSON file; clears & inserts roster
- `GET /api/players` — list roster (excludes `_id`)
- `POST /api/players` — add single player
- `DELETE /api/players/{id}` — remove player
- `POST /api/screenshots/extract-names` — multi-image upload → Gemini extracts names → matched/unmatched against roster by first name (case-insensitive)
- `POST /api/teams/generate` — { attendee_ids, num_teams } → balanced teams
- `POST /api/teams/generate-with-players` — { attendees[], num_teams } → supports ad-hoc guest players

## Frontend Flow (3 tabs)
1. **Database** — Download sample JSON, Import JSON, roster table with rating pills & delete
2. **Attendance** — Upload Viber screenshots (AI matching), matched/unmatched summary, add from roster dropdown, ad-hoc guest form, attendees list with remove
3. **Tactical Board** — Pick 2 or 4 teams, generate, view pitch visualization + roster list + total skill per team

## Implemented (Feb 2026)
- [x] JSON roster import + CRUD
- [x] Multi-screenshot OCR via Gemini 3 Flash
- [x] First-name case-insensitive matching
- [x] Add from roster / ad-hoc guest players
- [x] Balanced team generator (2 or 4 teams; 7-a-side formation)
- [x] Tactical pitch visualization + team cards
- [x] Dark high-contrast design system with Volt Green accent

## Backlog (P1 / P2)
- P1: Save/share a generated match (persisted history)
- P1: Exportable team sheet (PDF / shareable link)
- P2: Drag-and-drop manual swap between teams on the tactical board
- P2: Multi-manager auth (Google) with per-user rosters
- P2: Aggregate player stats over multiple matches; adjust ratings automatically
