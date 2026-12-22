import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { useViews } from "../hooks";
import { type ViewState, useStore } from "../store";
import { useOutside } from "./ui";

export const currentState = (): ViewState => {
  const s = useStore.getState();
  return { tab: s.tab, filters: s.filters, trend: s.trend, breakdownDim: s.breakdownDim, breakdownDim2: s.breakdownDim2, reg: s.reg, release: s.release };
};

export default function ViewsMenu() {
  const { data } = useViews();
  const qc = useQueryClient();
  const applyState = useStore((s) => s.applyState);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [copied, setCopied] = useState(false);
  const [err, setErr] = useState("");
  const ref = useOutside<HTMLDivElement>(open, () => setOpen(false));

  const save = async () => {
    if (!name.trim()) return;
    try { await api.saveView(name.trim(), currentState()); setName(""); setErr(""); qc.invalidateQueries({ queryKey: ["views"] }); } catch (e) { setErr((e as Error).message); }
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(location.href); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { window.prompt("Copy this link", location.href); }
  };
  return (
    <div className="pick" ref={ref}>
      <button className="btn" onClick={() => setOpen(!open)} aria-expanded={open}>★ Views ▾</button>
      <div className="pop" hidden={!open} style={{ width: 320 }}>
        <div className="acts"><span>Saved views are shared with everyone using this server.</span></div>
        <div className="lst" style={{ maxHeight: 220 }}>
          {!data?.items.length && <div className="empty" style={{ padding: 12 }}>No saved views yet.</div>}
          {data?.items.map((v) => (
            <label key={v.id} style={{ cursor: "pointer" }} onClick={(e) => { e.preventDefault(); applyState(v.state as Partial<ViewState>); setOpen(false); }}>
              <span style={{ flex: 1 }}>{v.name}</span>
              <button className="tv" style={{ height: 20 }} aria-label={`Delete ${v.name}`} onClick={async (e) => { e.preventDefault(); e.stopPropagation(); await api.deleteView(v.id); qc.invalidateQueries({ queryKey: ["views"] }); }}>✕</button>
            </label>
          ))}
        </div>
        <div style={{ display: "flex", gap: 6, marginTop: 8 }}>
          <input type="text" placeholder="Name this view…" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && save()} style={{ flex: 1 }} />
          <button className="btn" disabled={!name.trim()} onClick={save}>Save</button>
        </div>
        {err && <div className="err">{err}</div>}
        <button className="btn" style={{ marginTop: 8, width: "100%" }} onClick={copy}>{copied ? "✓ Link copied" : "🔗 Copy link to this exact view"}</button>
      </div>
    </div>
  );
}
