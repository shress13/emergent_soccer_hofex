import { useState } from "react";
import { Swords, Users, TrendingUp } from "lucide-react";
import { api } from "../lib/api";
import { toast } from "sonner";

const per_team = 7;

export default function TacticalBoardTab({ attendees, teams, setTeams }) {
  const [numTeams, setNumTeams] = useState(2);
  const [loading, setLoading] = useState(false);

  const required = numTeams * per_team;
  const canGenerate = attendees.length >= required;

  const generate = async () => {
    setLoading(true);
    try {
      const res = await api.post("/teams/generate-with-players", {
        attendees,
        num_teams: numTeams,
      });
      setTeams(res.data.teams);
      toast.success(`Generated ${res.data.num_teams} balanced teams`);
    } catch (err) {
      toast.error(err.response?.data?.detail || "Generation failed");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-6" data-testid="tactical-tab">
      <div className="vt-card p-8">
        <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-6">
          <div>
            <div className="vt-label mb-2">Step 3</div>
            <h2 className="font-heading text-3xl font-black uppercase tracking-tight">
              Generate Balanced Teams
            </h2>
            <p className="text-[#A3A3A3] mt-2 max-w-xl">
              7-a-side formation · 1 CD · 2 WD · 2 WS · 1 MID · 1 STR. Each player plays at their
              strongest position and total skill is balanced across teams.
            </p>
          </div>
          <div className="flex flex-wrap items-end gap-4">
            <div>
              <div className="vt-label mb-2">Number of teams</div>
              <div className="inline-flex rounded-md border border-white/10 overflow-hidden">
                {[2, 4].map((n) => (
                  <button
                    key={n}
                    onClick={() => setNumTeams(n)}
                    className={`px-5 py-3 text-sm font-bold uppercase tracking-wider transition-colors ${
                      numTeams === n
                        ? "bg-[#CCFF00] text-black"
                        : "bg-transparent text-white hover:bg-white/5"
                    }`}
                    data-testid={`num-teams-${n}`}
                  >
                    {n} Teams
                  </button>
                ))}
              </div>
            </div>
            <button
              className="vt-btn-primary flex items-center gap-2"
              onClick={generate}
              disabled={!canGenerate || loading}
              data-testid="generate-teams-button"
            >
              <Swords size={16} /> {loading ? "Balancing…" : "Generate Teams"}
            </button>
          </div>
        </div>

        <div className="mt-6 flex flex-wrap gap-6 text-sm">
          <div className="flex items-center gap-2 text-[#A3A3A3]" data-testid="stat-attendees-req">
            <Users size={14} /> Attendees: <b className="text-white">{attendees.length}</b> / Required:{" "}
            <b className="text-white">{required}</b>
          </div>
          {!canGenerate && (
            <div className="text-[#FF3B30]">
              Need {required - attendees.length} more attendee(s) to form {numTeams} teams.
            </div>
          )}
        </div>
      </div>

      {teams && (
        <div
          className={`grid gap-6 ${teams.length === 2 ? "md:grid-cols-2" : "md:grid-cols-2 lg:grid-cols-4"}`}
          data-testid="teams-grid"
        >
          {teams.map((t, idx) => (
            <TeamCard key={t.id} team={t} idx={idx} />
          ))}
        </div>
      )}
    </div>
  );
}

function TeamCard({ team, idx }) {
  const cd = team.slots.centralDefense?.[0];
  const wd = team.slots.wingDefense || [];
  const ws = team.slots.wingStriker || [];
  const mid = team.slots.mid?.[0];
  const str = team.slots.striker?.[0];

  const accentColors = ["#CCFF00", "#14F195", "#FF3B30", "#8B5CF6"];
  const accent = accentColors[idx % accentColors.length];

  return (
    <div className="vt-card overflow-hidden" data-testid={`team-card-${team.id}`}>
      <div
        className="px-5 py-4 border-b border-white/10 flex items-center justify-between"
        style={{ background: `linear-gradient(90deg, ${accent}14, transparent)` }}
      >
        <div className="flex items-center gap-3">
          <div
            className="w-9 h-9 rounded-md flex items-center justify-center font-heading font-black"
            style={{ background: accent, color: "#000" }}
          >
            {team.id}
          </div>
          <h3 className="font-heading text-xl font-black uppercase tracking-tight">{team.name}</h3>
        </div>
        <div className="flex items-center gap-1 text-xs uppercase tracking-widest text-[#A3A3A3]">
          <TrendingUp size={12} /> <b className="text-white ml-1">{team.total_skill}</b>
        </div>
      </div>

      {/* Pitch visualization */}
      <div className="pitch-bg relative h-96 border-b border-white/10">
        {/* Half-line */}
        <div className="absolute top-1/2 left-0 right-0 h-px bg-white/10" />
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-16 h-16 border border-white/10 rounded-full" />

        {/* Striker (top) */}
        <PitchNode top="8%" left="50%" label="STR" player={str} rating={str?.striker} accent={accent} />

        {/* Mid (upper-center) */}
        <PitchNode top="28%" left="50%" label="MID" player={mid} rating={mid?.mid} accent={accent} />

        {/* Wing Strikers */}
        <PitchNode top="48%" left="22%" label="WS" player={ws[0]} rating={ws[0]?.wingStriker} accent={accent} />
        <PitchNode top="48%" left="78%" label="WS" player={ws[1]} rating={ws[1]?.wingStriker} accent={accent} />

        {/* Wing Defenders */}
        <PitchNode top="70%" left="28%" label="WD" player={wd[0]} rating={wd[0]?.wingDefense} accent={accent} />
        <PitchNode top="70%" left="72%" label="WD" player={wd[1]} rating={wd[1]?.wingDefense} accent={accent} />

        {/* Central Defense */}
        <PitchNode top="88%" left="50%" label="CD" player={cd} rating={cd?.centralDefense} accent={accent} />
      </div>

      {/* Roster list */}
      <div className="p-4 space-y-1 text-sm">
        {["centralDefense", "wingDefense", "wingStriker", "mid", "striker"].map((pos) =>
          team.slots[pos].map((p, i) => (
            <div
              key={`${pos}-${i}`}
              className="flex items-center justify-between text-[#A3A3A3] px-2 py-1 rounded hover:bg-white/5"
            >
              <span className="text-white font-medium">{p.name}</span>
              <span className="text-xs uppercase tracking-widest">
                {posLabel(pos)} · <b className="text-white">{p[pos]}</b>
              </span>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

function posLabel(pos) {
  return (
    { centralDefense: "CD", wingDefense: "WD", wingStriker: "WS", mid: "MID", striker: "STR" }[
      pos
    ] || pos
  );
}

function PitchNode({ top, left, label, player, rating, accent }) {
  if (!player) return null;
  const initials = player.name
    .split(" ")
    .map((s) => s[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
  return (
    <div
      className="absolute -translate-x-1/2 -translate-y-1/2 flex flex-col items-center gap-1"
      style={{ top, left }}
    >
      <div
        className="w-11 h-11 rounded-full flex items-center justify-center text-xs font-black"
        style={{
          background: "#141414",
          border: `2px solid ${accent}`,
          color: "#fff",
          boxShadow: `0 0 12px ${accent}40`,
        }}
        title={player.name}
      >
        {initials}
      </div>
      <div className="text-[10px] uppercase tracking-widest font-bold text-white px-1.5 py-0.5 rounded bg-black/70">
        {label} · {rating ?? 0}
      </div>
      <div className="text-[10px] text-white/80 max-w-[80px] truncate">{player.name}</div>
    </div>
  );
}
