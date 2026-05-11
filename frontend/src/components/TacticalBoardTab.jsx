import { useEffect, useState, useRef } from "react";
import { Swords, Users, TrendingUp, Save, Share2, Trash2, ExternalLink, Download, Send } from "lucide-react";
import { api } from "../lib/api";
import { toast } from "sonner";
import { Link } from "react-router-dom";
import { toPng } from "html-to-image";
import { PositionBadge, bestPosition } from "./DatabaseTab";

function compositeSkill(p, pos) {
  const posName = pos || p.assignedPosition || p.pos1 || "";
  let val = 0;
  if (posName && posName === p.pos1) val = Number(p.val1 || 0);
  else if (posName && posName === p.pos2) val = Number(p.val2 || 0);
  return val + Number(p.stamina || 0);
}

const accentColors = ["#CCFF00", "#14F195", "#FF3B30", "#8B5CF6", "#22D3EE", "#F472B6"];

export default function TacticalBoardTab({ attendees, teams, setTeams }) {
  const [numTeams, setNumTeams] = useState(2);
  const [loading, setLoading] = useState(false);
  const [matchName, setMatchName] = useState("");
  const [saving, setSaving] = useState(false);
  const [savedMatches, setSavedMatches] = useState([]);
  const [lastSavedId, setLastSavedId] = useState(null);
  const [selected, setSelected] = useState(null); // {teamId, idx}
  const [dragSrc, setDragSrc] = useState(null);
  const [dragOver, setDragOver] = useState(null);
  const [variations, setVariations] = useState(null);
  const [activeVariation, setActiveVariation] = useState(0);
  const dragRef = useRef({ active: false, startX: 0, startY: 0, src: null, pid: null });
  const shareRef = useRef(null);

  const canGenerate = attendees.length >= numTeams;

  const loadMatches = async () => {
    try {
      const r = await api.get("/matches");
      setSavedMatches(r.data || []);
    } catch {
      setSavedMatches([]);
    }
  };

  useEffect(() => {
    loadMatches();
  }, []);

  const generate = async () => {
    setLoading(true);
    try {
      const res = await api.post("/teams/generate-with-players", {
        attendees,
        num_teams: numTeams,
      });
      const vs = res.data.variations || (res.data.teams ? [{ label: "Variation 1", teams: res.data.teams, spread: 0 }] : []);
      setVariations(vs);
      setActiveVariation(0);
      setTeams(vs[0]?.teams || res.data.teams);
      setLastSavedId(null);
      toast.success(`Generated ${vs.length} balanced variation${vs.length === 1 ? "" : "s"}`);
    } catch (err) {
      toast.error(err.response?.data?.detail || "Generation failed");
    } finally {
      setLoading(false);
    }
  };

  // Pick a variation from the generated set
  const pickVariation = (idx) => {
    if (!variations || !variations[idx]) return;
    setActiveVariation(idx);
    // Deep-clone so subsequent swaps don't mutate the cached variations
    setTeams(variations[idx].teams.map((t) => ({ ...t, members: t.members.map((m) => ({ ...m })) })));
    setSelected(null);
    setLastSavedId(null);
  };

  const saveMatch = async () => {
    if (!teams) return;
    setSaving(true);
    try {
      const r = await api.post("/matches", {
        name: matchName.trim(),
        teams,
        num_teams: teams.length,
      });
      setLastSavedId(r.data.id);
      setMatchName("");
      toast.success(`Saved as "${r.data.name}"`);
      await loadMatches();
    } catch {
      toast.error("Failed to save match");
    } finally {
      setSaving(false);
    }
  };

  const copyShareLink = async (id) => {
    const url = `${window.location.origin}/match/${id}`;
    try {
      await navigator.clipboard.writeText(url);
      toast.success("Share link copied", { description: url });
    } catch {
      toast.message("Share link", { description: url });
    }
  };

  const deleteMatch = async (id) => {
    try {
      await api.delete(`/matches/${id}`);
      toast.success("Match deleted");
      if (lastSavedId === id) setLastSavedId(null);
      await loadMatches();
    } catch {
      toast.error("Failed to delete");
    }
  };

  // Render the lineup card to a PNG blob
  const captureLineup = async () => {
    if (!shareRef.current) return null;
    try {
      const dataUrl = await toPng(shareRef.current, {
        backgroundColor: "#0A0A0A",
        cacheBust: true,
        pixelRatio: 2,
      });
      const res = await fetch(dataUrl);
      return await res.blob();
    } catch (e) {
      console.error("capture failed", e);
      return null;
    }
  };

  // Auto-save (if needed) then open native share sheet with image + public link
  const shareLineup = async () => {
    if (!teams) return;
    let id = lastSavedId;
    if (!id) {
      try {
        const r = await api.post("/matches", {
          name: matchName.trim(),
          teams,
          num_teams: teams.length,
        });
        id = r.data.id;
        setLastSavedId(id);
        loadMatches();
      } catch {
        toast.error("Failed to save before share");
        return;
      }
    }
    const url = `${window.location.origin}/match/${id}`;
    const blob = await captureLineup();
    if (!blob) {
      toast.error("Could not generate image");
      return;
    }
    const file = new File([blob], `${(matchName || "match").replace(/\s+/g, "-")}.png`, {
      type: "image/png",
    });
    const shareData = {
      title: matchName.trim() || "Match Lineup",
      text: `${matchName.trim() || "Match Lineup"} — ${url}`,
      url,
      files: [file],
    };
    try {
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share(shareData);
        return;
      }
      if (navigator.share) {
        await navigator.share({ title: shareData.title, text: shareData.text, url });
        return;
      }
    } catch (e) {
      if (e?.name === "AbortError") return;
    }
    // Fallback: download PNG + copy URL
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = file.name;
    a.click();
    URL.revokeObjectURL(a.href);
    try {
      await navigator.clipboard.writeText(url);
      toast.success("Image downloaded · link copied");
    } catch {
      toast.success("Image downloaded");
    }
  };

  const downloadImage = async () => {
    const blob = await captureLineup();
    if (!blob) {
      toast.error("Could not generate image");
      return;
    }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${(matchName || "match").replace(/\s+/g, "-") || "lineup"}.png`;
    a.click();
    URL.revokeObjectURL(a.href);
    toast.success("Image downloaded");
  };

  // Swap a player between two teams
  const handleSwap = (srcTeamId, srcIdx, dstTeamId, dstIdx) => {
    if (srcTeamId === dstTeamId && srcIdx === dstIdx) return;
    setTeams((prev) => {
      if (!prev) return prev;
      const next = prev.map((t) => ({ ...t, members: [...t.members] }));
      const src = next.find((t) => t.id === srcTeamId);
      const dst = next.find((t) => t.id === dstTeamId);
      if (!src || !dst) return prev;
      const a = src.members[srcIdx];
      const b = dst.members[dstIdx];
      if (!a || !b) return prev;
      src.members[srcIdx] = b;
      dst.members[dstIdx] = a;
      const recompute = (t) => {
        const total = t.members.reduce((s, p) => s + compositeSkill(p), 0);
        t.total_skill = Math.round(total * 100) / 100;
        t.avg_skill = Math.round((total / Math.max(t.members.length, 1)) * 100) / 100;
      };
      recompute(src);
      if (dst !== src) recompute(dst);
      return next;
    });
    toast.success("Players swapped");
    setSelected(null);
  };

  // Click-to-swap: first click selects, second click swaps. Click same player to deselect.
  const handleSelect = (teamId, idx) => {
    if (!selected) {
      setSelected({ teamId, idx });
      return;
    }
    if (selected.teamId === teamId && selected.idx === idx) {
      setSelected(null);
      return;
    }
    handleSwap(selected.teamId, selected.idx, teamId, idx);
  };

  // Pointer-event handlers — work on both touch (Android Chrome) and mouse.
  // Short press without movement → tap-to-select. Press + drag (>6px) → drag-to-swap.
  const handlePointerDown = (e, teamId, idx) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    dragRef.current = {
      active: false,
      startX: e.clientX,
      startY: e.clientY,
      src: { teamId, idx },
      pid: e.pointerId,
    };
  };

  const handlePointerMove = (e) => {
    const r = dragRef.current;
    if (!r.src) return;
    const dx = e.clientX - r.startX;
    const dy = e.clientY - r.startY;
    if (!r.active && Math.hypot(dx, dy) > 6) {
      r.active = true;
      setDragSrc(r.src);
    }
    if (r.active) {
      const el = document.elementFromPoint(e.clientX, e.clientY);
      const row = el && el.closest ? el.closest("[data-pid]") : null;
      if (row && row.dataset.pid) {
        try {
          setDragOver(JSON.parse(row.dataset.pid));
        } catch { /* ignore */ }
      } else {
        setDragOver(null);
      }
    }
  };

  const handlePointerUp = (e) => {
    const r = dragRef.current;
    try { e.currentTarget.releasePointerCapture(r.pid); } catch { /* ignore */ }
    if (r.active && dragOver && r.src) {
      handleSwap(r.src.teamId, r.src.idx, dragOver.teamId, dragOver.idx);
    } else if (!r.active && r.src) {
      handleSelect(r.src.teamId, r.src.idx);
    }
    dragRef.current = { active: false, startX: 0, startY: 0, src: null, pid: null };
    setDragSrc(null);
    setDragOver(null);
  };

  const pointerHandlers = {
    onPointerDown: handlePointerDown,
    onPointerMove: handlePointerMove,
    onPointerUp: handlePointerUp,
    onPointerCancel: handlePointerUp,
  };

  return (
    <div className="space-y-6" data-testid="tactical-tab">
      <div className="vt-card p-6">
        <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-6">
          <div>
            <div className="vt-label mb-2">Step 3</div>
            <h2 className="font-heading text-3xl font-black uppercase tracking-tight">
              Generate Balanced Teams
            </h2>
            <p className="text-[#A3A3A3] mt-2 max-w-xl text-sm">
              All attendees split evenly. Balanced by composite score (position value + stamina).
              Three variations generated — pick the one you prefer.
            </p>
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <div className="vt-label mb-2">Teams</div>
              <div className="inline-flex rounded-md border border-white/10 overflow-hidden">
                {[2, 3, 4].map((n) => (
                  <button
                    key={n}
                    onClick={() => setNumTeams(n)}
                    className={`px-4 py-2.5 text-sm font-bold uppercase tracking-wider transition-colors ${
                      numTeams === n
                        ? "bg-[#CCFF00] text-black"
                        : "bg-transparent text-white hover:bg-white/5"
                    }`}
                    data-testid={`num-teams-${n}`}
                  >
                    {n}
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
              <Swords size={16} /> {loading ? "Balancing…" : "Generate"}
            </button>
          </div>
        </div>
        <div className="mt-4 flex flex-wrap gap-4 text-xs uppercase tracking-widest text-[#A3A3A3]">
          <div className="flex items-center gap-2">
            <Users size={12} /> Attendees <b className="text-white ml-1">{attendees.length}</b>
          </div>
          {teams && (
            <div className="text-[#CCFF00] font-bold">
              Drag a player onto another to swap (or just tap two)
              {selected && (
                <button
                  onClick={() => setSelected(null)}
                  className="ml-3 text-[10px] underline text-[#A3A3A3]"
                  data-testid="cancel-swap"
                >
                  cancel
                </button>
              )}
            </div>
          )}
          {!canGenerate && (
            <div className="text-[#FF3B30]">Need at least {numTeams} attendees</div>
          )}
        </div>
      </div>

      {teams && (
        <>
          {variations && variations.length > 1 && (
            <div className="vt-card p-4" data-testid="variation-picker">
              <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
                <div>
                  <div className="vt-label">Pick a variation</div>
                  <div className="text-[11px] text-[#A3A3A3] mt-1">
                    Same players, different team splits. Lower Δ = more balanced.
                  </div>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {variations.map((v, i) => {
                  const isActive = i === activeVariation;
                  return (
                    <button
                      key={i}
                      type="button"
                      onClick={() => pickVariation(i)}
                      className={`text-left px-4 py-3 rounded-md border transition-colors ${
                        isActive
                          ? "border-[#CCFF00] bg-[#CCFF00]/10"
                          : "border-white/10 hover:border-white/30 hover:bg-white/5"
                      }`}
                      data-testid={`variation-${i}`}
                    >
                      <div className="flex items-center justify-between">
                        <div className={`font-heading uppercase tracking-tight font-bold ${isActive ? "text-[#CCFF00]" : "text-white"}`}>
                          {v.label}
                        </div>
                        <div className="text-[10px] uppercase tracking-widest text-[#A3A3A3]">
                          Δ <b className={isActive ? "text-[#CCFF00]" : "text-white"}>{v.spread}</b>
                        </div>
                      </div>
                      <div className="text-[10px] uppercase tracking-widest text-[#A3A3A3] mt-1">
                        {v.teams.map((t) => `T${t.id} ${t.avg_skill}`).join(" · ")}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div ref={shareRef} data-testid="share-card" className="vt-card overflow-hidden">
            <div className="px-5 py-3 border-b border-white/10 flex items-center justify-between bg-black/60">
              <div className="font-heading text-lg uppercase tracking-tight">
                {matchName.trim() || "Match Lineup"}
              </div>
              <div className="text-[10px] uppercase tracking-widest text-[#A3A3A3]">
                {attendees.length} players · {teams.length} teams
              </div>
            </div>
            <div
              className={`grid gap-0 ${
                teams.length === 2
                  ? "grid-cols-2"
                  : teams.length === 3
                  ? "grid-cols-3"
                  : "grid-cols-2 md:grid-cols-4"
              }`}
            >
              {teams.map((t, idx) => (
                <TeamColumn
                  key={t.id}
                  team={t}
                  idx={idx}
                  onSelect={handleSelect}
                  selected={selected}
                  dragSrc={dragSrc}
                  dragOver={dragOver}
                  pointerHandlers={pointerHandlers}
                  dense={teams.length >= 4}
                />
              ))}
            </div>
          </div>

          <div className="vt-card p-5" data-testid="save-match-panel">
            <div className="flex flex-col md:flex-row items-stretch md:items-end gap-3">
              <div className="flex-1">
                <div className="vt-label mb-2">Save & share lineup</div>
                <input
                  className="vt-input"
                  placeholder="Match name (optional) — e.g. Saturday 7pm"
                  value={matchName}
                  onChange={(e) => setMatchName(e.target.value)}
                  data-testid="match-name-input"
                />
              </div>
              <button
                className="vt-btn-primary flex items-center gap-2 justify-center"
                onClick={shareLineup}
                data-testid="share-lineup-button"
              >
                <Send size={16} /> Share
              </button>
              <button
                className="vt-btn-ghost flex items-center gap-2 justify-center"
                onClick={downloadImage}
                data-testid="download-image-button"
              >
                <Download size={16} /> PNG
              </button>
              <button
                className="vt-btn-ghost flex items-center gap-2 justify-center"
                onClick={saveMatch}
                disabled={saving}
                data-testid="save-match-button"
              >
                <Save size={16} /> {saving ? "Saving…" : "Save"}
              </button>
              {lastSavedId && (
                <button
                  className="vt-btn-ghost flex items-center gap-2 justify-center"
                  onClick={() => copyShareLink(lastSavedId)}
                  data-testid="copy-share-button"
                >
                  <Share2 size={16} /> Link
                </button>
              )}
            </div>
            <div className="mt-3 text-[10px] uppercase tracking-widest text-[#A3A3A3]">
              Share opens your native share sheet (WhatsApp · Viber · Messages) with image + public link.
            </div>
            {lastSavedId && (
              <div className="mt-2 text-xs text-[#A3A3A3] break-all">
                Public link:{" "}
                <Link
                  to={`/match/${lastSavedId}`}
                  target="_blank"
                  className="text-[#CCFF00] hover:underline"
                  data-testid="saved-match-link"
                >
                  {window.location.origin}/match/{lastSavedId}
                </Link>
              </div>
            )}
          </div>
        </>
      )}

      {savedMatches.length > 0 && (
        <div className="vt-card overflow-hidden" data-testid="saved-matches-list">
          <div className="px-6 py-3 border-b border-white/10 flex items-center justify-between">
            <h3 className="font-heading text-lg font-bold uppercase tracking-tight">
              Saved Matches
            </h3>
            <span className="text-xs uppercase tracking-widest text-[#A3A3A3]">
              {savedMatches.length}
            </span>
          </div>
          <ul className="divide-y divide-white/5 max-h-60 overflow-auto">
            {savedMatches.map((m) => (
              <li
                key={m.id}
                className="flex items-center justify-between px-6 py-2.5 hover:bg-white/5 text-sm"
                data-testid={`saved-match-${m.id}`}
              >
                <div>
                  <div className="text-white font-medium">{m.name}</div>
                  <div className="text-[10px] text-[#A3A3A3] uppercase tracking-widest mt-0.5">
                    {m.num_teams} teams · {new Date(m.created_at).toLocaleDateString()}
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <Link
                    to={`/match/${m.id}`}
                    target="_blank"
                    className="text-[#CCFF00] hover:text-white flex items-center gap-1 text-xs uppercase tracking-widest"
                    data-testid={`open-match-${m.id}`}
                  >
                    <ExternalLink size={14} /> Open
                  </Link>
                  <button
                    className="text-[#A3A3A3] hover:text-[#CCFF00]"
                    onClick={() => copyShareLink(m.id)}
                    data-testid={`copy-match-${m.id}`}
                    aria-label="Copy link"
                  >
                    <Share2 size={14} />
                  </button>
                  <button
                    className="text-[#A3A3A3] hover:text-[#FF3B30]"
                    onClick={() => deleteMatch(m.id)}
                    data-testid={`delete-match-${m.id}`}
                    aria-label="Delete match"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function TeamColumn({ team, idx, onSelect, selected, dragSrc, dragOver, pointerHandlers, dense }) {
  const accent = accentColors[idx % accentColors.length];
  return (
    <div
      className="border-r border-white/10 last:border-r-0"
      data-testid={`team-col-${team.id}`}
    >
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
          <b className="text-white">avg {team.avg_skill}</b>
        </div>
      </div>
      <ul className={dense ? "py-1" : "py-2"}>
        {team.members.map((p, i) => {
          const isSelected = selected && selected.teamId === team.id && selected.idx === i;
          const isDragSrc = dragSrc && dragSrc.teamId === team.id && dragSrc.idx === i;
          const isDragOver = dragOver && dragOver.teamId === team.id && dragOver.idx === i;
          return (
            <li
              key={`${p.id || p.name}-${i}`}
              data-pid={JSON.stringify({ teamId: team.id, idx: i })}
              onPointerDown={(e) => pointerHandlers.onPointerDown(e, team.id, i)}
              onPointerMove={pointerHandlers.onPointerMove}
              onPointerUp={pointerHandlers.onPointerUp}
              onPointerCancel={pointerHandlers.onPointerCancel}
              style={{ touchAction: "none", userSelect: "none" }}
              className={`px-4 ${
                dense ? "py-0.5 text-[13px]" : "py-1 text-sm"
              } text-white cursor-pointer flex items-center gap-2 transition-colors ${
                isDragSrc
                  ? "opacity-40"
                  : isDragOver
                  ? "bg-[#CCFF00]/30 ring-1 ring-inset ring-[#CCFF00]"
                  : isSelected
                  ? "bg-[#CCFF00]/20 ring-1 ring-inset ring-[#CCFF00]"
                  : "hover:bg-white/5"
              }`}
              data-testid={`team-${team.id}-member-${i}`}
            >
              <span className="w-1 h-1 rounded-full" style={{ background: accent }} />
              <span className="truncate flex-1 pointer-events-none">{p.name}</span>
              <span className="pointer-events-none">
                <PositionBadge position={p.assignedPosition || bestPosition(p)} variant="team" />
              </span>
            </li>
          );
        })}
      </ul>
      <div className="px-4 py-2 border-t border-white/5 text-[10px] uppercase tracking-widest text-[#A3A3A3]">
        {team.members.length} players · sum {team.total_skill}
      </div>
    </div>
  );
}
