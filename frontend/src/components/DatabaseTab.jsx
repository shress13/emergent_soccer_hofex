import { useRef, useState } from "react";
import { Upload, Trash2, Download, FileJson } from "lucide-react";
import { api } from "../lib/api";
import { toast } from "sonner";

const SAMPLE = [
  { name: "John Petrov", seeding: 5, position: "Attacking Mid" },
  { name: "Marko Jovanovic", seeding: 4, position: "Central Defense" },
  { name: "Ivan Horvat", seeding: 3, position: "Wing Defense" },
  { name: "Stefan Novak", seeding: 5, position: "Striker" },
  { name: "Luka Kovac", seeding: 3, position: "Defensive Mid" },
];

const POSITION_BADGE = {
  "Central Defense": { short: "CD", color: "#14F195" },
  "Wing Defense": { short: "WD", color: "#22D3EE" },
  "Defensive Mid": { short: "DMF", color: "#8B5CF6" },
  "Attacking Mid": { short: "AMF", color: "#F472B6" },
  "Striker": { short: "STR", color: "#FF3B30" },
};

export function PositionBadge({ position }) {
  const meta = POSITION_BADGE[position];
  if (!meta) {
    return position ? (
      <span className="text-[10px] uppercase tracking-widest text-[#A3A3A3] bg-white/5 px-2 py-0.5 rounded">
        {position}
      </span>
    ) : null;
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

export function SeedingPill({ value }) {
  const v = Number(value || 0);
  const color =
    v >= 5 ? "bg-[#CCFF00] text-black" :
    v >= 4 ? "bg-[#14F195]/20 text-[#14F195]" :
    v >= 3 ? "bg-white/10 text-white" :
    "bg-white/5 text-[#A3A3A3]";
  return (
    <span className={`inline-flex items-center justify-center min-w-[28px] h-7 px-2 text-xs font-bold rounded ${color}`}>
      {v || 0}
    </span>
  );
}

export const POSITION_OPTIONS = [
  "Central Defense",
  "Wing Defense",
  "Defensive Mid",
  "Attacking Mid",
  "Striker",
];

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
              Upload a JSON file with your full roster. Each player has a <b className="text-white">seeding</b> (1–5,
              higher = better) and a <b className="text-white">position</b>.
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
  { "name": "John Petrov", "seeding": 5, "position": "Attacking Mid" },
  { "name": "Marko Jovanovic", "seeding": 4, "position": "Central Defense" }
]`}
        </pre>
        <div className="mt-3 text-[11px] uppercase tracking-widest text-[#A3A3A3]">
          Valid positions: Central Defense · Wing Defense · Defensive Mid · Attacking Mid · Striker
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
                <tr className="text-xs uppercase tracking-wider bg-black/50 text-white">
                  <th className="text-left py-3 px-4">Name</th>
                  <th className="text-center py-3 px-4">Seeding</th>
                  <th className="text-left py-3 px-4">Position</th>
                  <th className="text-right py-3 px-4">Action</th>
                </tr>
              </thead>
              <tbody>
                {players.map((p) => (
                  <tr
                    key={p.id}
                    className="border-b border-white/5 hover:bg-white/5 transition-colors"
                    data-testid={`roster-row-${p.id}`}
                  >
                    <td className="py-3 px-4 text-white font-medium">{p.name}</td>
                    <td className="text-center py-3 px-4">
                      <SeedingPill value={p.seeding} />
                    </td>
                    <td className="py-3 px-4">
                      <PositionBadge position={p.position} />
                    </td>
                    <td className="text-right py-3 px-4">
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
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
