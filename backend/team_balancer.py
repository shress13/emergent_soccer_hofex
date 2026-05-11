"""Team balancing engine.

Player schema:
    name, pos1, val1, rank1, pos2, val2, rank2, stamina

Composite skill = value + stamina. The draft uses this composite as its
primary sort key (so a high-stamina player with a slightly lower value can
still be drafted ahead of a low-stamina higher-value player). The same
composite is used for team-balance totals.

Algorithm:
    - 7-a-side base formation: 1 CB · 2 FB · 2 DMF · 1 AMF · 1 STR.
    - Extra slots when team_size > 7 are added in the order:
        Center Back -> Striker -> Defensive Mid -> Fullback Defense -> Attacking Mid.
    - Snake-draft per position. For each slot:
        Pass A — Pull the highest-composite player whose 1st choice matches the
                  slot. Sort key: ((val1 + stamina) desc, rank1 desc).
        Pass B — If no 1st-choice candidates remain for that position, pull the
                  highest-composite player whose 2nd choice matches the slot
                  ((val2 + stamina) desc, rank2 desc).
    - Stragglers (no choice matched, or attendee count > total slots) are placed
      in any open slot (or appended once teams are full) using their best
      available composite.

Variations (variant=0..2): each variant tweaks snake direction / draft order to
produce a meaningfully different but still well-balanced lineup, so the user
can choose from multiple options.
"""
from typing import List, Optional
from fastapi import HTTPException


POSITIONS_CANONICAL = [
    "Center Back",
    "Fullback Defense",
    "Defensive Mid",
    "Attacking Mid",
    "Striker",
]

OVERFLOW_ORDER = [
    "Center Back",
    "Striker",
    "Defensive Mid",
    "Fullback Defense",
    "Attacking Mid",
]

DRAFT_ORDER_DEFAULT = [
    "Center Back",
    "Defensive Mid",
    "Striker",
    "Attacking Mid",
    "Fullback Defense",
]

# Variant-specific knobs. Each variant adjusts how much stamina counts in the
# draft sort to produce genuinely different lineups. (Team balance totals
# always use plain val + stamina so they remain comparable across variants.)
VARIANTS = [
    # 0 — Balanced: composite (val + stam) sort, defense-first draft order.
    {
        "label": "Balanced",
        "draft_order": DRAFT_ORDER_DEFAULT,
        "stamina_weight": 1.0,
    },
    # 1 — Stamina-focused: boost stamina weight so high-endurance players
    #     cluster ahead of equally-skilled lower-stamina ones.
    {
        "label": "Stamina First",
        "draft_order": DRAFT_ORDER_DEFAULT,
        "stamina_weight": 2.0,
    },
    # 2 — Skill-focused with attack-first draft: raw value dominates and
    #     attackers are seated before defenders.
    {
        "label": "Skill First",
        "draft_order": [
            "Striker",
            "Attacking Mid",
            "Defensive Mid",
            "Fullback Defense",
            "Center Back",
        ],
        "stamina_weight": 0.3,
    },
]


def _num(v) -> float:
    if v is None or v == "":
        return 0.0
    try:
        return float(v)
    except (TypeError, ValueError):
        return 0.0


def slot_template(team_size: int) -> dict:
    slots = {
        "Center Back": 1,
        "Fullback Defense": 2,
        "Defensive Mid": 2,
        "Attacking Mid": 1,
        "Striker": 1,
    }
    extras = team_size - 7
    i = 0
    while extras > 0:
        slots[OVERFLOW_ORDER[i % len(OVERFLOW_ORDER)]] += 1
        extras -= 1
        i += 1
    return slots


def _player_value_at(p: dict, pos: str) -> float:
    if p.get("pos1") == pos:
        return _num(p.get("val1"))
    if p.get("pos2") == pos:
        return _num(p.get("val2"))
    return 0.0


def composite_skill(p: dict, pos: Optional[str] = None) -> float:
    """Value at the assigned position + stamina."""
    pos_name = pos or p.get("assignedPosition") or p.get("pos1") or ""
    return _player_value_at(p, pos_name) + _num(p.get("stamina"))


def generate_balanced_teams(
    attendees: List[dict],
    num_teams: int,
    variant: int = 0,
) -> List[dict]:
    if num_teams < 2:
        raise HTTPException(status_code=400, detail="num_teams must be at least 2")
    if len(attendees) < num_teams:
        raise HTTPException(
            status_code=400,
            detail=f"Need at least {num_teams} attendees to form {num_teams} teams.",
        )

    cfg = VARIANTS[variant % len(VARIANTS)]
    draft_order = cfg["draft_order"]
    stam_weight = cfg.get("stamina_weight", 1.0)
    direction = 1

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
            "_slots": slot_template(team_sizes[i]),
            "_filled": {pos: 0 for pos in POSITIONS_CANONICAL},
            "_size": team_sizes[i],
        })

    used: set = set()

    def assign(team, idx, pos):
        player = dict(attendees[idx])
        player["assignedPosition"] = pos
        team["members"].append(player)
        team["_filled"][pos] += 1
        team["total_skill"] += composite_skill(player, pos)
        used.add(idx)

    def first_choice_pool(pos):
        pool = [
            i for i in range(len(attendees))
            if i not in used and attendees[i].get("pos1") == pos
        ]
        pool.sort(key=lambda i: (
            -(_num(attendees[i].get("val1")) + stam_weight * _num(attendees[i].get("stamina"))),
            -_num(attendees[i].get("rank1")),
        ))
        return pool

    def second_choice_pool(pos):
        pool = [
            i for i in range(len(attendees))
            if i not in used and attendees[i].get("pos2") == pos
        ]
        pool.sort(key=lambda i: (
            -(_num(attendees[i].get("val2")) + stam_weight * _num(attendees[i].get("stamina"))),
            -_num(attendees[i].get("rank2")),
        ))
        return pool

    # ---- PASS 1: snake-draft per position --------------------------------
    for pos in draft_order:
        max_rounds = max(t["_slots"].get(pos, 0) for t in teams)
        for round_idx in range(max_rounds):
            teams_needing = [
                t for t in teams
                if t["_slots"].get(pos, 0) - t["_filled"][pos] > 0
                and len(t["members"]) < t["_size"]
            ]
            if not teams_needing:
                continue
            order = list(reversed(teams_needing)) if direction == -1 else teams_needing
            for team in order:
                fc = first_choice_pool(pos)
                if fc:
                    assign(team, fc[0], pos)
                    continue
                sc = second_choice_pool(pos)
                if sc:
                    assign(team, sc[0], pos)
                    continue
            direction *= -1

    # ---- PASS 2: fill open slots with best remaining player --------------
    while True:
        open_slots = []
        for team in teams:
            if len(team["members"]) >= team["_size"]:
                continue
            for pos in POSITIONS_CANONICAL:
                remaining = team["_slots"].get(pos, 0) - team["_filled"][pos]
                for _ in range(max(0, remaining)):
                    open_slots.append((team, pos))
        unused = [i for i in range(len(attendees)) if i not in used]
        if not open_slots or not unused:
            break

        best = None
        best_key = (-1.0, -1.0, -1.0, float("inf"))
        for team, pos in open_slots:
            for idx in unused:
                p = attendees[idx]
                val = _player_value_at(p, pos)
                composite = val + _num(p.get("stamina"))
                # Tie-breakers: rank then prefer lowest-skill team for balance.
                key = (composite, val, -_num(p.get("rank1")), -team["total_skill"])
                if key > best_key:
                    best_key = key
                    best = (team, pos, idx)
        if best is None:
            break
        t, pos, idx = best
        assign(t, idx, pos)

    # ---- PASS 3: stragglers ------------------------------------------------
    for idx in [i for i in range(len(attendees)) if i not in used]:
        p = attendees[idx]
        candidates = [t for t in teams if len(t["members"]) < t["_size"]] or teams
        target = min(candidates, key=lambda t: (t["total_skill"], len(t["members"])))
        best_pos = p.get("pos1") or p.get("pos2") or POSITIONS_CANONICAL[0]
        if best_pos not in POSITIONS_CANONICAL:
            best_pos = POSITIONS_CANONICAL[0]
        copy = dict(p)
        copy["assignedPosition"] = best_pos
        target["members"].append(copy)
        target["_filled"][best_pos] = target["_filled"].get(best_pos, 0) + 1
        target["total_skill"] += composite_skill(copy, best_pos)
        used.add(idx)

    # ---- finalize ----------------------------------------------------------
    for t in teams:
        nn = max(len(t["members"]), 1)
        t["total_skill"] = round(t["total_skill"], 2)
        t["avg_skill"] = round(t["total_skill"] / nn, 2)
        for k in ("_slots", "_filled", "_size"):
            t.pop(k, None)
    return teams


def generate_variations(
    attendees: List[dict],
    num_teams: int,
    n_variants: int = 3,
) -> List[dict]:
    """Generate `n_variants` distinct balanced team configurations.

    Returns a list of {label, teams, spread} dicts. `spread` is the difference
    between the highest and lowest average skill — lower is more balanced.
    Variants are sorted by spread ascending (best balance first)."""
    out = []
    for i in range(min(n_variants, len(VARIANTS))):
        teams = generate_balanced_teams(
            [dict(a) for a in attendees], num_teams, variant=i
        )
        avgs = [t["avg_skill"] for t in teams]
        spread = round(max(avgs) - min(avgs), 2) if avgs else 0.0
        out.append({
            "label": VARIANTS[i].get("label", f"Variation {i + 1}"),
            "teams": teams,
            "spread": spread,
        })
    out.sort(key=lambda v: v["spread"])
    return out
