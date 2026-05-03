import { useRef, useState } from "react";
import { Upload, UserPlus, X, ImagePlus, CheckCircle2, AlertCircle } from "lucide-react";
import { api } from "../lib/api";
import { toast } from "sonner";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { POSITION_OPTIONS, PositionBadge, SeedingPill } from "./DatabaseTab";

export default function AttendanceTab({ players, attendees, setAttendees }) {
  const fileRef = useRef(null);
  const [uploading, setUploading] = useState(false);
  const [matchResult, setMatchResult] = useState(null);
  const [selectedToAdd, setSelectedToAdd] = useState("");

  // Ad-hoc player form
  const [adhocOpen, setAdhocOpen] = useState(false);
  const [adhoc, setAdhoc] = useState({
    name: "",
    seeding: 3,
    position: POSITION_OPTIONS[0],
  });

  const handleFiles = async (e) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;
    const fd = new FormData();
    files.forEach((f) => fd.append("files", f));
    setUploading(true);
    try {
      const res = await api.post("/screenshots/extract-names", fd, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      setMatchResult(res.data);

      // Auto-add matched players to attendees
      const newOnes = res.data.matched
        .map((m) => m.player)
        .filter((p) => !attendees.find((a) => a.id === p.id));
      if (newOnes.length > 0) {
        setAttendees([...attendees, ...newOnes]);
      }
      toast.success(`Matched ${res.data.matched.length} players; ${res.data.unmatched.length} unmatched`);
    } catch (err) {
      toast.error(err.response?.data?.detail || "Extraction failed");
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const addFromDropdown = () => {
    if (!selectedToAdd) return;
    const p = players.find((x) => x.id === selectedToAdd);
    if (!p) return;
    if (attendees.find((a) => a.id === p.id)) {
      toast.message("Already an attendee");
      return;
    }
    setAttendees([...attendees, p]);
    setSelectedToAdd("");
  };

  const addAdhoc = () => {
    if (!adhoc.name.trim()) {
      toast.error("Name is required");
      return;
    }
    const player = {
      id: `adhoc-${Date.now()}`,
      name: adhoc.name.trim(),
      seeding: Number(adhoc.seeding) || 0,
      position: adhoc.position || "",
    };
    setAttendees([...attendees, player]);
    setAdhoc({ name: "", seeding: 3, position: POSITION_OPTIONS[0] });
    setAdhocOpen(false);
    toast.success(`Added ${player.name}`);
  };

  const removeAttendee = (id) => {
    setAttendees(attendees.filter((a) => a.id !== id));
  };

  return (
    <div className="space-y-6" data-testid="attendance-tab">
      {/* Upload zone */}
      <div className="vt-card p-8">
        <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-6">
          <div>
            <div className="vt-label mb-2">Step 2</div>
            <h2 className="font-heading text-3xl font-black uppercase tracking-tight">
              Mark Attendance
            </h2>
            <p className="text-[#A3A3A3] mt-2 max-w-xl">
              Drop in Viber screenshots. AI will read the names and match them against your roster.
            </p>
          </div>
          <button
            className="vt-btn-primary flex items-center gap-2"
            onClick={() => fileRef.current?.click()}
            disabled={uploading || players.length === 0}
            data-testid="upload-viber-button"
          >
            <ImagePlus size={16} />
            {uploading ? "Scanning…" : "Upload Screenshots"}
          </button>
          <input
            type="file"
            accept="image/*"
            multiple
            ref={fileRef}
            onChange={handleFiles}
            className="hidden"
            data-testid="upload-viber-input"
          />
        </div>

        {players.length === 0 && (
          <div className="mt-4 text-sm text-[#FF3B30] flex items-center gap-2">
            <AlertCircle size={14} /> Import your roster first in the Database tab.
          </div>
        )}

        {matchResult && (
          <div className="mt-6 grid md:grid-cols-2 gap-4" data-testid="match-result">
            <div className="border border-[#14F195]/40 bg-[#14F195]/5 rounded-lg p-4">
              <div className="flex items-center gap-2 mb-3">
                <CheckCircle2 className="text-[#14F195]" size={16} />
                <div className="vt-label">Matched ({matchResult.matched.length})</div>
              </div>
              <div className="flex flex-wrap gap-2">
                {matchResult.matched.map((m, i) => (
                  <span key={i} className="text-xs px-2 py-1 rounded-md bg-[#14F195]/10 border border-[#14F195]/30">
                    {m.player.name}
                  </span>
                ))}
                {matchResult.matched.length === 0 && <span className="text-xs text-[#A3A3A3]">None</span>}
              </div>
            </div>
            <div className="border border-[#FF3B30]/40 bg-[#FF3B30]/5 rounded-lg p-4">
              <div className="flex items-center gap-2 mb-3">
                <AlertCircle className="text-[#FF3B30]" size={16} />
                <div className="vt-label">Unmatched ({matchResult.unmatched.length})</div>
              </div>
              <div className="flex flex-wrap gap-2">
                {matchResult.unmatched.map((n, i) => (
                  <span key={i} className="text-xs px-2 py-1 rounded-md bg-white/5 border border-white/10 text-[#A3A3A3]">
                    {n}
                  </span>
                ))}
                {matchResult.unmatched.length === 0 && <span className="text-xs text-[#A3A3A3]">None</span>}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Manual add controls */}
      <div className="vt-card p-6">
        <div className="flex flex-col md:flex-row items-stretch md:items-end gap-4">
          <div className="flex-1">
            <div className="vt-label mb-2">Add from roster</div>
            <Select value={selectedToAdd} onValueChange={setSelectedToAdd}>
              <SelectTrigger
                className="bg-black border border-white/10 text-white"
                data-testid="add-from-roster-trigger"
              >
                <SelectValue placeholder="Select a player…" />
              </SelectTrigger>
              <SelectContent className="bg-[#141414] border-white/10 text-white">
                {players
                  .filter((p) => !attendees.find((a) => a.id === p.id))
                  .map((p) => (
                    <SelectItem key={p.id} value={p.id} className="focus:bg-white/10">
                      {p.name}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
          </div>
          <button
            className="vt-btn-ghost flex items-center gap-2 justify-center"
            onClick={addFromDropdown}
            disabled={!selectedToAdd}
            data-testid="add-from-roster-button"
          >
            <UserPlus size={16} /> Add to attendees
          </button>
          <button
            className="vt-btn-ghost flex items-center gap-2 justify-center"
            onClick={() => setAdhocOpen((s) => !s)}
            data-testid="toggle-adhoc-button"
          >
            <Upload size={16} /> {adhocOpen ? "Hide" : "Add new player (not in roster)"}
          </button>
        </div>

        {adhocOpen && (
          <div className="mt-6 p-6 rounded-lg bg-black/60 border border-white/10" data-testid="adhoc-form">
            <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
              <div className="md:col-span-2">
                <div className="vt-label mb-1">Name</div>
                <input
                  className="vt-input"
                  placeholder="Full name"
                  value={adhoc.name}
                  onChange={(e) => setAdhoc({ ...adhoc, name: e.target.value })}
                  data-testid="adhoc-name-input"
                />
              </div>
              <div>
                <div className="vt-label mb-1">Seeding (1–5)</div>
                <input
                  type="number"
                  min="1"
                  max="5"
                  className="vt-input"
                  value={adhoc.seeding}
                  onChange={(e) => setAdhoc({ ...adhoc, seeding: e.target.value })}
                  data-testid="adhoc-seeding-input"
                />
              </div>
              <div>
                <div className="vt-label mb-1">Position</div>
                <select
                  className="vt-input"
                  value={adhoc.position}
                  onChange={(e) => setAdhoc({ ...adhoc, position: e.target.value })}
                  data-testid="adhoc-position-input"
                >
                  {POSITION_OPTIONS.map((p) => (
                    <option key={p} value={p} className="bg-[#141414]">
                      {p}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="mt-4 flex justify-end">
              <button className="vt-btn-primary" onClick={addAdhoc} data-testid="adhoc-add-button">
                Add Player
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Attendees list */}
      <div className="vt-card overflow-hidden">
        <div className="px-6 py-4 border-b border-white/10 flex items-center justify-between">
          <h3 className="font-heading text-xl font-bold uppercase tracking-tight">Attendees</h3>
          <span className="text-xs uppercase tracking-widest text-[#A3A3A3]">
            {attendees.length} ready
          </span>
        </div>
        {attendees.length === 0 ? (
          <div className="p-10 text-center text-[#A3A3A3]" data-testid="attendees-empty">
            No attendees yet.
          </div>
        ) : (
          <ul className="divide-y divide-white/5" data-testid="attendees-list">
            {attendees.map((a) => (
              <li
                key={a.id}
                className="flex items-center justify-between px-6 py-3 hover:bg-white/5 transition-colors"
                data-testid={`attendee-${a.id}`}
              >
                <div className="flex items-center gap-3">
                  <div className="w-8 h-8 rounded-full bg-[#CCFF00]/20 border border-[#CCFF00]/40 flex items-center justify-center text-xs font-bold text-[#CCFF00]">
                    {a.name.charAt(0).toUpperCase()}
                  </div>
                  <span className="font-medium">{a.name}</span>
                  {a.id.startsWith("adhoc-") && (
                    <span className="text-[10px] uppercase tracking-widest text-[#A3A3A3] bg-white/5 px-2 py-0.5 rounded">
                      Guest
                    </span>
                  )}
                </div>
                <button
                  onClick={() => removeAttendee(a.id)}
                  className="text-[#A3A3A3] hover:text-[#FF3B30] transition-colors"
                  data-testid={`remove-attendee-${a.id}`}
                  aria-label="Remove attendee"
                >
                  <X size={16} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
