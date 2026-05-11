import { useMemo, useRef, useState } from "react";
import { Upload, UserPlus, X, ImagePlus, CheckCircle2, AlertCircle, Search } from "lucide-react";
import { api } from "../lib/api";
import { toast } from "sonner";
import { POSITIONS_META, PositionBadge, bestPosition } from "./DatabaseTab";

export default function AttendanceTab({ players, attendees, setAttendees }) {
  const fileRef = useRef(null);
  const [uploading, setUploading] = useState(false);
  const [matchResult, setMatchResult] = useState(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerQuery, setPickerQuery] = useState("");
  const [picked, setPicked] = useState(() => new Set());

  // Ad-hoc player form
  const [adhocOpen, setAdhocOpen] = useState(false);
  const [adhoc, setAdhoc] = useState({
    name: "",
    pos1: "Attacking Mid",
    val1: 5,
    rank1: 3,
    pos2: "",
    val2: 0,
    rank2: 0,
    stamina: 5,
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

  // Multi-select roster picker
  const availablePlayers = useMemo(() => {
    const attendIds = new Set(attendees.map((a) => a.id));
    return players.filter((p) => !attendIds.has(p.id));
  }, [players, attendees]);

  const filteredAvailable = useMemo(() => {
    const q = pickerQuery.trim().toLowerCase();
    if (!q) return availablePlayers;
    return availablePlayers.filter((p) => p.name.toLowerCase().includes(q));
  }, [availablePlayers, pickerQuery]);

  const togglePick = (id) => {
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectAllVisible = () => {
    setPicked((prev) => {
      const next = new Set(prev);
      filteredAvailable.forEach((p) => next.add(p.id));
      return next;
    });
  };

  // Pick all visible players whose best position equals `posLabel`
  const selectByPosition = (posLabel) => {
    setPicked((prev) => {
      const next = new Set(prev);
      filteredAvailable.forEach((p) => {
        if (bestPosition(p) === posLabel) next.add(p.id);
      });
      return next;
    });
  };

  const clearPicked = () => setPicked(new Set());

  const addPickedToAttendees = () => {
    if (picked.size === 0) return;
    const toAdd = availablePlayers.filter((p) => picked.has(p.id));
    setAttendees([...attendees, ...toAdd]);
    toast.success(`Added ${toAdd.length} player${toAdd.length === 1 ? "" : "s"}`);
    setPicked(new Set());
    setPickerQuery("");
    setPickerOpen(false);
  };

  const addAdhoc = () => {
    if (!adhoc.name.trim()) {
      toast.error("Name is required");
      return;
    }
    const player = {
      id: `adhoc-${Date.now()}`,
      name: adhoc.name.trim(),
      pos1: adhoc.pos1 || "",
      val1: Number(adhoc.val1) || 0,
      rank1: Number(adhoc.rank1) || 0,
      pos2: adhoc.pos2 || "",
      val2: Number(adhoc.val2) || 0,
      rank2: Number(adhoc.rank2) || 0,
      stamina: Number(adhoc.stamina) || 0,
    };
    setAttendees([...attendees, player]);
    setAdhoc({
      name: "",
      pos1: "Attacking Mid", val1: 5, rank1: 3,
      pos2: "", val2: 0, rank2: 0,
      stamina: 5,
    });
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
            <button
              type="button"
              onClick={() => setPickerOpen((s) => !s)}
              className="vt-input text-left flex items-center justify-between hover:border-white/30 transition-colors"
              data-testid="add-from-roster-trigger"
            >
              <span className={availablePlayers.length === 0 ? "text-[#A3A3A3]" : "text-white"}>
                {availablePlayers.length === 0
                  ? "All roster players are attendees"
                  : pickerOpen
                  ? "Close picker"
                  : `Pick from ${availablePlayers.length} roster players…`}
              </span>
              <UserPlus size={16} className="text-[#A3A3A3]" />
            </button>
          </div>
          <button
            className="vt-btn-ghost flex items-center gap-2 justify-center"
            onClick={() => setAdhocOpen((s) => !s)}
            data-testid="toggle-adhoc-button"
          >
            <Upload size={16} /> {adhocOpen ? "Hide" : "Add new player (not in roster)"}
          </button>
        </div>

        {pickerOpen && availablePlayers.length > 0 && (
          <div className="mt-6 p-4 rounded-lg bg-black/60 border border-white/10" data-testid="roster-picker">
            <div className="flex flex-col md:flex-row items-stretch md:items-center gap-3 mb-3">
              <div className="flex-1 relative">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#A3A3A3]" />
                <input
                  type="search"
                  placeholder="Search by name…"
                  value={pickerQuery}
                  onChange={(e) => setPickerQuery(e.target.value)}
                  className="vt-input pl-9"
                  data-testid="picker-search-input"
                />
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={selectAllVisible}
                  className="text-[10px] uppercase tracking-widest text-[#A3A3A3] hover:text-white px-3 py-2 rounded border border-white/10 hover:border-white/30"
                  data-testid="picker-select-all"
                >
                  Select all{filteredAvailable.length !== availablePlayers.length ? " visible" : ""}
                </button>
                <button
                  type="button"
                  onClick={clearPicked}
                  disabled={picked.size === 0}
                  className="text-[10px] uppercase tracking-widest text-[#A3A3A3] hover:text-white disabled:opacity-40 px-3 py-2 rounded border border-white/10 hover:border-white/30"
                  data-testid="picker-clear"
                >
                  Clear
                </button>
              </div>
            </div>

            {/* Quick-filter chips by best position */}
            <div className="flex flex-wrap items-center gap-2 mb-3">
              <span className="text-[10px] uppercase tracking-widest text-[#A3A3A3] mr-1">
                Quick add by role:
              </span>
              {POSITIONS_META.map((pos) => {
                const count = filteredAvailable.filter(
                  (p) => bestPosition(p) === pos.label
                ).length;
                return (
                  <button
                    key={pos.key}
                    type="button"
                    disabled={count === 0}
                    onClick={() => selectByPosition(pos.label)}
                    className="text-[10px] uppercase tracking-widest font-bold px-3 py-1.5 rounded border disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
                    style={{
                      background: count > 0 ? `${pos.color}18` : "transparent",
                      color: pos.color,
                      borderColor: `${pos.color}55`,
                    }}
                    data-testid={`picker-add-${pos.key}`}
                  >
                    All {pos.short} <span className="opacity-70">({count})</span>
                  </button>
                );
              })}
            </div>

            <div className="border border-white/10 rounded-md max-h-72 overflow-auto" data-testid="picker-list">
              {filteredAvailable.length === 0 ? (
                <div className="p-6 text-center text-[#A3A3A3] text-sm">No matches</div>
              ) : (
                <ul className="divide-y divide-white/5">
                  {filteredAvailable.map((p) => {
                    const isPicked = picked.has(p.id);
                    return (
                      <li
                        key={p.id}
                        onClick={() => togglePick(p.id)}
                        className={`px-4 py-2 flex items-center gap-3 cursor-pointer transition-colors ${
                          isPicked ? "bg-[#CCFF00]/10" : "hover:bg-white/5"
                        }`}
                        data-testid={`picker-item-${p.id}`}
                      >
                        <span
                          className={`w-4 h-4 rounded border flex items-center justify-center ${
                            isPicked ? "bg-[#CCFF00] border-[#CCFF00]" : "border-white/30"
                          }`}
                          aria-hidden
                        >
                          {isPicked && (
                            <svg width="10" height="10" viewBox="0 0 12 12" fill="none">
                              <path d="M2 6 L5 9 L10 3" stroke="#000" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                            </svg>
                          )}
                        </span>
                        <span className="text-white flex-1 truncate text-sm">{p.name}</span>
                        <PositionBadge position={bestPosition(p)} />
                        <span className="text-[10px] uppercase tracking-widest text-[#A3A3A3]">
                          val <b className="text-white">{Number(p.val1 || 0)}</b>
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            <div className="mt-4 flex items-center justify-between">
              <div className="text-xs uppercase tracking-widest text-[#A3A3A3]">
                {picked.size} selected
              </div>
              <button
                onClick={addPickedToAttendees}
                disabled={picked.size === 0}
                className="vt-btn-primary flex items-center gap-2"
                data-testid="picker-add-button"
              >
                <UserPlus size={16} /> Add {picked.size > 0 ? `${picked.size} player${picked.size === 1 ? "" : "s"}` : "selected"}
              </button>
            </div>
          </div>
        )}

        {adhocOpen && (
          <div className="mt-6 p-6 rounded-lg bg-black/60 border border-white/10" data-testid="adhoc-form">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <div className="col-span-2 md:col-span-4">
                <div className="vt-label mb-1">Name</div>
                <input
                  className="vt-input"
                  placeholder="Full name"
                  value={adhoc.name}
                  onChange={(e) => setAdhoc({ ...adhoc, name: e.target.value })}
                  data-testid="adhoc-name-input"
                />
              </div>

              <div className="col-span-2">
                <div className="vt-label mb-1">1st Position Choice</div>
                <select
                  className="vt-input"
                  value={adhoc.pos1}
                  onChange={(e) => setAdhoc({ ...adhoc, pos1: e.target.value })}
                  data-testid="adhoc-pos1-input"
                >
                  <option value="">(none)</option>
                  {POSITIONS_META.map((pos) => (
                    <option key={pos.key} value={pos.label}>{pos.label}</option>
                  ))}
                </select>
              </div>
              <div>
                <div className="vt-label mb-1">Value 1</div>
                <input
                  type="number" min="0" max="10"
                  className="vt-input"
                  value={adhoc.val1}
                  onChange={(e) => setAdhoc({ ...adhoc, val1: e.target.value })}
                  data-testid="adhoc-val1-input"
                />
              </div>
              <div>
                <div className="vt-label mb-1">Rank 1</div>
                <input
                  type="number" min="0"
                  className="vt-input"
                  value={adhoc.rank1}
                  onChange={(e) => setAdhoc({ ...adhoc, rank1: e.target.value })}
                  data-testid="adhoc-rank1-input"
                />
              </div>

              <div className="col-span-2">
                <div className="vt-label mb-1">2nd Position Choice</div>
                <select
                  className="vt-input"
                  value={adhoc.pos2}
                  onChange={(e) => setAdhoc({ ...adhoc, pos2: e.target.value })}
                  data-testid="adhoc-pos2-input"
                >
                  <option value="">(none)</option>
                  {POSITIONS_META.map((pos) => (
                    <option key={pos.key} value={pos.label}>{pos.label}</option>
                  ))}
                </select>
              </div>
              <div>
                <div className="vt-label mb-1">Value 2</div>
                <input
                  type="number" min="0" max="10"
                  className="vt-input"
                  value={adhoc.val2}
                  onChange={(e) => setAdhoc({ ...adhoc, val2: e.target.value })}
                  data-testid="adhoc-val2-input"
                />
              </div>
              <div>
                <div className="vt-label mb-1">Rank 2</div>
                <input
                  type="number" min="0"
                  className="vt-input"
                  value={adhoc.rank2}
                  onChange={(e) => setAdhoc({ ...adhoc, rank2: e.target.value })}
                  data-testid="adhoc-rank2-input"
                />
              </div>

              <div>
                <div className="vt-label mb-1">Stamina</div>
                <input
                  type="number" min="0"
                  className="vt-input"
                  value={adhoc.stamina}
                  onChange={(e) => setAdhoc({ ...adhoc, stamina: e.target.value })}
                  data-testid="adhoc-stamina-input"
                />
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
          <div className="flex items-center gap-3">
            <h3 className="font-heading text-xl font-bold uppercase tracking-tight">Attendees</h3>
            <span className="text-xs uppercase tracking-widest text-[#A3A3A3]">
              {attendees.length} ready
            </span>
          </div>
          {attendees.length > 0 && (
            <button
              onClick={() => {
                if (window.confirm(`Remove all ${attendees.length} attendees?`)) {
                  setAttendees([]);
                  toast.success("Attendees cleared");
                }
              }}
              className="text-[10px] uppercase tracking-widest text-[#A3A3A3] hover:text-[#FF3B30] flex items-center gap-1.5 px-3 py-1.5 rounded border border-white/10 hover:border-[#FF3B30]/40 transition-colors"
              data-testid="clear-attendees-button"
            >
              <X size={12} /> Clear all
            </button>
          )}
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
