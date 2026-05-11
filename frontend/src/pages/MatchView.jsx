import { useEffect, useState } from "react";
import { useParams, Link } from "react-router-dom";
import { TrendingUp, ArrowLeft, Trophy, Calendar, Share2 } from "lucide-react";
import { api } from "../lib/api";
import { toast } from "sonner";
import { PositionBadge, bestPosition } from "../components/DatabaseTab";

const POSITION_FIELD = {
  "Center Back": "centerBack",
  "Fullback Defense": "fullbackDefense",
  "Defensive Mid": "defensiveMid",
  "Attacking Mid": "attackingMid",
  "Striker": "striker",
};

function compositeSkill(p, pos) {
  const posName = pos || p.assignedPosition || p.pos1 || "";
  // New schema (pos1/val1, pos2/val2, stamina)
  if (p.pos1 !== undefined || p.pos2 !== undefined) {
    let val = 0;
    if (posName && posName === p.pos1) val = Number(p.val1 || 0);
    else if (posName && posName === p.pos2) val = Number(p.val2 || 0);
    return val + Number(p.stamina || 0);
  }
  // Legacy saved-match support (old 5-rating + seed schema)
  if (posName && POSITION_FIELD[posName]) {
    return Number(p[POSITION_FIELD[posName]] || 0) + Number(p.seed || 0) + Number(p.stamina || 0);
  }
  return Number(p.seeding || 0);
}

const accentColors = ["#CCFF00", "#14F195", "#FF3B30", "#8B5CF6", "#22D3EE", "#F472B6"];

export default function MatchView() {
  const { id } = useParams();
  const [match, setMatch] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    api
      .get(`/matches/${id}`)
      .then((r) => setMatch(r.data))
      .catch(() => setError("Match not found"));
  }, [id]);

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      toast.success("Link copied");
    } catch {
      toast.message(window.location.href);
    }
  };

  if (error) {
    return (
      <div className="min-h-screen flex items-center justify-center px-6" data-testid="match-view-error">
        <div className="text-center">
          <div className="font-heading text-4xl font-black uppercase">404</div>
          <div className="text-[#A3A3A3] mt-2">{error}</div>
          <Link to="/" className="inline-block mt-6 vt-btn-primary">Back home</Link>
        </div>
      </div>
    );
  }
  if (!match) {
    return <div className="min-h-screen flex items-center justify-center text-[#A3A3A3]" data-testid="match-view-loading">Loading…</div>;
  }

  const date = new Date(match.created_at);
  const total = match.teams.reduce((s, t) => s + (t.members?.length || 0), 0);
  const cols =
    match.teams.length === 2
      ? "grid-cols-2"
      : match.teams.length === 3
      ? "grid-cols-3"
      : "grid-cols-2 md:grid-cols-4";

  return (
    <div className="min-h-screen" data-testid="match-view-page">
      <header className="border-b border-white/10 bg-black/70 backdrop-blur-xl">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-3 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-md bg-[#CCFF00] flex items-center justify-center text-black">
              <Trophy size={18} strokeWidth={2.5} />
            </div>
            <div>
              <div className="font-heading text-xl font-black uppercase tracking-tight leading-none">
                {match.name}
              </div>
              <div className="text-[10px] uppercase tracking-[0.25em] text-[#A3A3A3] mt-1 flex items-center gap-1">
                <Calendar size={10} /> {date.toLocaleString()} · {total} players
              </div>
            </div>
          </div>
          <div className="flex items-center gap-4">
            <button
              onClick={copyLink}
              className="text-xs uppercase tracking-widest text-[#CCFF00] hover:text-white flex items-center gap-1"
              data-testid="copy-link-button"
            >
              <Share2 size={14} /> Copy
            </button>
            <Link
              to="/"
              className="text-xs uppercase tracking-widest text-[#A3A3A3] hover:text-white flex items-center gap-1"
              data-testid="back-home-link"
            >
              <ArrowLeft size={14} /> Back
            </Link>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
        <div className={`grid ${cols} gap-0 vt-card overflow-hidden`} data-testid="match-teams-grid">
          {match.teams.map((team, idx) => (
            <ReadOnlyTeamColumn key={team.id} team={team} idx={idx} />
          ))}
        </div>
      </main>

      <footer className="py-6 text-center text-[10px] uppercase tracking-[0.3em] text-[#A3A3A3]">
        Viber Team Generator · Shared lineup
      </footer>
    </div>
  );
}

function ReadOnlyTeamColumn({ team, idx }) {
  const accent = accentColors[idx % accentColors.length];
  // Support new structure (members) and legacy structure (slots) for older saved matches
  const members =
    team.members ||
    (team.slots
      ? ["centralDefense", "wingDefense", "wingStriker", "mid", "striker"].flatMap(
          (pos) => team.slots[pos] || []
        )
      : []);
  return (
    <div className="border-r border-white/10 last:border-r-0" data-testid={`view-team-${team.id}`}>
      <div
        className="px-4 py-3 border-b border-white/10 flex items-center justify-between"
        style={{ background: `linear-gradient(90deg, ${accent}18, transparent)` }}
      >
        <div className="flex items-center gap-2">
          <div
            className="w-7 h-7 rounded-md flex items-center justify-center font-heading font-black text-sm"
            style={{ background: accent, color: "#000" }}
          >
            {team.id}
          </div>
          <div className="font-heading text-base uppercase tracking-tight">{team.name}</div>
        </div>
        <div className="flex items-center gap-1 text-[10px] uppercase tracking-widest text-[#A3A3A3]">
          <TrendingUp size={10} style={{ color: accent }} />
          <b className="text-white">avg {team.avg_skill ?? team.total_skill ?? 0}</b>
        </div>
      </div>
      <ul className="py-2">
        {members.map((p, i) => {
          const pos = p.assignedPosition || p.position || p.pos1 || (p.centerBack !== undefined ? bestPosition(p) : null);
          return (
            <li
              key={`${p.id || p.name}-${i}`}
              className="px-4 py-1 text-sm text-white hover:bg-white/5 flex items-center gap-2"
            >
              <span className="w-1 h-1 rounded-full" style={{ background: accent }} />
              <span className="truncate flex-1">{p.name}</span>
              <PositionBadge position={pos} variant="team" />
            </li>
          );
        })}
      </ul>
      <div className="px-4 py-2 border-t border-white/5 text-[10px] uppercase tracking-widest text-[#A3A3A3]">
        {members.length} players · sum {team.total_skill ?? 0}
      </div>
    </div>
  );
}
