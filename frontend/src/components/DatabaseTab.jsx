import { useRef, useState } from "react";
import { Upload, Trash2, Download, FileJson } from "lucide-react";
import { api } from "../lib/api";
import { toast } from "sonner";

const SAMPLE = [
  { name: "John Petrov", centralDefense: 8, wingDefense: 6, wingStriker: 7, striker: 5, mid: 9 },
  { name: "Marko Jovanovic", centralDefense: 9, wingDefense: 7, wingStriker: 4, striker: 3, mid: 6 },
  { name: "Ivan Horvat", centralDefense: 5, wingDefense: 8, wingStriker: 9, striker: 7, mid: 6 },
];

const POS_COLS = [
  { key: "centralDefense", label: "CD" },
  { key: "wingDefense", label: "WD" },
  { key: "wingStriker", label: "WS" },
  { key: "mid", label: "MID" },
  { key: "striker", label: "STR" },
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
      {/* Upload zone */}
      <div className="vt-card p-8">
        <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-6">
          <div>
            <div className="vt-label mb-2">Step 1</div>
            <h2 className="font-heading text-3xl font-black uppercase tracking-tight">
              Import Roster
            </h2>
            <p className="text-[#A3A3A3] mt-2 max-w-xl">
              Upload a JSON file with your full roster. Each player has skill ratings (0–10) for
              Central Defense, Wing Defense, Wing Striker, Mid, and Striker.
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
  { "name": "John Petrov", "centralDefense": 8, "wingDefense": 6,
    "wingStriker": 7, "striker": 5, "mid": 9 }
]`}
        </pre>
      </div>

      {/* Roster table */}
      <div className="vt-card overflow-hidden">
        <div className="px-6 py-4 border-b border-white/10 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <FileJson size={18} className="text-[#CCFF00]" />
            <h3 className="font-heading text-xl font-bold uppercase tracking-tight">
              Roster
            </h3>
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
                  {POS_COLS.map((c) => (
                    <th key={c.key} className="text-center py-3 px-2">{c.label}</th>
                  ))}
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
                    {POS_COLS.map((c) => (
                      <td key={c.key} className="text-center py-3 px-2 text-[#A3A3A3]">
                        <RatingPill value={p[c.key]} />
                      </td>
                    ))}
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

function RatingPill({ value }) {
  const v = Number(value || 0);
  const bg = v >= 8 ? "bg-[#CCFF00] text-black" : v >= 5 ? "bg-white/10 text-white" : "bg-white/5 text-[#A3A3A3]";
  return (
    <span className={`inline-flex items-center justify-center w-7 h-7 text-xs font-bold rounded ${bg}`}>
      {v}
    </span>
  );
}
