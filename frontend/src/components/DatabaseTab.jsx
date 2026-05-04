import { useRef, useState } from "react";
import { Upload, Trash2, Download, FileJson } from "lucide-react";
import { api } from "../lib/api";
import { toast } from "sonner";

const SAMPLE = [
  {
    name: "John Petrov",
    CenterBack: 4,
    "Fullback Defense": 6,
    "Attacking Mid": 9,
    "Defensive Mid": 7,
    Striker: 5,
    Seed: 8,
    Stamina: 7,
  },
  {
    name: "Marko Jovanovic",
    CenterBack: 9,
    "Fullback Defense": 7,
    "Attacking Mid": 3,
    "Defensive Mid": 5,
    Striker: 2,
    Seed: 7,
    Stamina: 9,
  },
  {
    name: "Ivan Horvat",
    CenterBack: 3,
    "Fullback Defense": 8,
    "Attacking Mid": 6,
    "Defensive Mid": 5,
    Striker: 4,
    Seed: 6,
    Stamina: 8,
  },
];

const POSITIONS = [
  { key: "centerBack", label: "Center Back", short: "CB", color: "#14F195" },
  { key: "fullbackDefense", label: "Fullback Defense", short: "FB", color: "#22D3EE" },
  { key: "defensiveMid", label: "Defensive Mid", short: "DMF", color: "#8B5CF6" },
  { key: "attackingMid", label: "Attacking Mid", short: "AMF", color: "#F472B6" },
  { key: "striker", label: "Striker", short: "STR", color: "#FF3B30" },
];

const POSITION_BY_LABEL = Object.fromEntries(POSITIONS.map((p) => [p.label, p]));

export function PositionBadge({ position }) {
  if (!position) return null;
  const meta = POSITION_BY_LABEL[position];
  if (!meta) {
    return (
      <span className="text-[10px] uppercase tracking-widest text-[#A3A3A3] bg-white/5 px-2 py-0.5 rounded">
        {position}
      </span>
    );
  }
  return (
    <span
      className="text-[10px] uppercase tracking-widest font-bold px-2 py-0.5 rounded"
      style={{ background: `${meta.color}22`, color: meta.color, border: `1px solid ${meta.color}55` }}
      title={position}
    >
      {meta.short}
    </span>
  );
}

export function RatingPill({ value }) {
  const v = Number(value || 0);
  const color =
    v >= 9 ? "bg-[#CCFF00] text-black" :
    v >= 7 ? "bg-[#14F195]/20 text-[#14F195]" :
    v >= 5 ? "bg-white/10 text-white" :
    v > 0 ? "bg-white/5 text-[#A3A3A3]" :
    "bg-transparent text-white/30";
  return (
    <span className={`inline-flex items-center justify-center min-w-[26px] h-6 px-1.5 text-xs font-bold rounded ${color}`}>
      {v || 0}
    </span>
  );
}

// Derive best position label for a player (matches backend logic)
export function bestPosition(p) {
  let best = POSITIONS[0];
  let max = -1;
  for (const pos of POSITIONS) {
    const v = Number(p[pos.key] || 0);
    if (v > max) {
      max = v;
      best = pos;
    }
  }
  return best.label;
}

export const POSITION_OPTIONS = POSITIONS.map((p) => p.label);
export const POSITIONS_META = POSITIONS;

export default function DatabaseTab({ players, reload }) {
  const fileRef = useRef(null);
  const [uploading, setUploading] = useState(false);

  const handleFile = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const fd = new FormData();
    fd.append("file", file);
    setUploading(true);
    try {
      const res = await api.post("/players/import", fd, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      toast.success(`Imported ${res.data.imported} players`);
      await reload();
    } catch (err) {
      toast.error(err.response?.data?.detail || "Import failed");
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const deletePlayer = async (id) => {
    try {
      await api.delete(`/players/${id}`);
      toast.success("Player removed");
      await reload();
    } catch {
      toast.error("Failed to remove player");
    }
  };

  const downloadSample = () => {
    const blob = new Blob([JSON.stringify(SAMPLE, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "sample-players.json";
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6" data-testid="database-tab">
      <div className="vt-card p-8">
        <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-6">
          <div>
            <div className="vt-label mb-2">Step 1</div>
            <h2 className="font-heading text-3xl font-black uppercase tracking-tight">
              Import Roster
            </h2>
            <p className="text-[#A3A3A3] mt-2 max-w-xl">
              Each player needs a <b className="text-white">name</b>, five <b className="text-white">position ratings</b> (1–10),
              a <b className="text-white">Seed</b>, and <b className="text-white">Stamina</b>.
            </p>
          </div>
          <div className="flex flex-wrap gap-3">
            <button
              className="vt-btn-ghost flex items-center gap-2"
              onClick={downloadSample}
              data-testid="download-sample-button"
            >
              <Download size={16} /> Sample JSON
            </button>
            <button
              className="vt-btn-primary flex items-center gap-2"
              onClick={() => fileRef.current?.click()}
              disabled={uploading}
              data-testid="import-json-button"
            >
              <Upload size={16} /> {uploading ? "Importing…" : "Import JSON"}
            </button>
            <input
              type="file"
              accept=".json,application/json"
              ref={fileRef}
              onChange={handleFile}
              className="hidden"
              data-testid="import-json-input"
            />
          </div>
        </div>

        <pre className="mt-6 p-4 bg-black border border-white/10 rounded-md text-xs text-[#A3A3A3] overflow-auto">
{`[
  { "name": "John Petrov",
    "CenterBack": 4, "Fullback Defense": 6,
    "Attacking Mid": 9, "Defensive Mid": 7, "Striker": 5,
    "Seed": 8, "Stamina": 7 }
]`}
        </pre>
        <div className="mt-3 text-[11px] uppercase tracking-widest text-[#A3A3A3]">
          Ratings 1–10 · Seed &amp; Stamina any positive scale
        </div>
      </div>

      <div className="vt-card overflow-hidden">
        <div className="px-6 py-4 border-b border-white/10 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <FileJson size={18} className="text-[#CCFF00]" />
            <h3 className="font-heading text-xl font-bold uppercase tracking-tight">Roster</h3>
            <span className="text-xs uppercase tracking-widest text-[#A3A3A3]">
              {players.length} players
            </span>
          </div>
        </div>

        {players.length === 0 ? (
          <div className="p-10 text-center text-[#A3A3A3]" data-testid="roster-empty">
            No players yet. Import a JSON file to begin.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm" data-testid="roster-table">
              <thead>
                <tr className="text-[11px] uppercase tracking-wider bg-black/50 text-white">
                  <th className="text-left py-3 px-4">Name</th>
                  <th className="text-left py-3 px-2">Best</th>
                  {POSITIONS.map((p) => (
                    <th key={p.key} className="text-center py-3 px-2" title={p.label}>
                      {p.short}
                    </th>
                  ))}
                  <th className="text-center py-3 px-2">Seed</th>
                  <th className="text-center py-3 px-2">Stamina</th>
                  <th className="text-right py-3 px-4">Action</th>
                </tr>
              </thead>
              <tbody>
                {players.map((p) => {
                  const best = bestPosition(p);
                  return (
                    <tr
                      key={p.id}
                      className="border-b border-white/5 hover:bg-white/5 transition-colors"
                      data-testid={`roster-row-${p.id}`}
                    >
                      <td className="py-2.5 px-4 text-white font-medium">{p.name}</td>
                      <td className="py-2.5 px-2">
                        <PositionBadge position={best} />
                      </td>
                      {POSITIONS.map((pos) => (
                        <td key={pos.key} className="text-center py-2.5 px-2">
                          <RatingPill value={p[pos.key]} />
                        </td>
                      ))}
                      <td className="text-center py-2.5 px-2 text-[#CCFF00] font-bold">{Number(p.seed || 0)}</td>
                      <td className="text-center py-2.5 px-2 text-[#14F195] font-bold">{Number(p.stamina || 0)}</td>
                      <td className="text-right py-2.5 px-4">
                        <button
                          onClick={() => deletePlayer(p.id)}
                          className="text-[#FF3B30] hover:text-white transition-colors"
                          data-testid={`delete-player-${p.id}`}
                          aria-label="Remove player"
                        >
                          <Trash2 size={16} />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
