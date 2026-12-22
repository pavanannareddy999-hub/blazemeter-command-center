import { useMemo, useState } from "react";
import { useAppState, useOptions } from "../hooks";
import { AREAS, useStore } from "../store";
import { fmtCompact, fmtDateTime } from "../format";
import { tzMinutes } from "../api";
import { Segmented, useOutside } from "./ui";
import ViewsMenu from "./ViewsMenu";
import { catColor, useTokens } from "../charts/theme";

function ProjectPicker() {
  const { data } = useOptions();
  const sel = useStore((s) => s.filters.projects);
  const setFilters = useStore((s) => s.setFilters);
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const ref = useOutside<HTMLDivElement>(open, () => setOpen(false));
  const t = useTokens();
  const all = data?.projects ?? [];
  const shown = useMemo(() => all.filter((p) => p.label.toLowerCase().includes(q.toLowerCase())), [all, q]);
  const toggle = (id: number) => setFilters({ projects: sel.includes(id) ? sel.filter((x) => x !== id) : [...sel, id] });

  return (
    <div className="pick" ref={ref}>
      <button className="btn" onClick={() => setOpen(!open)} aria-expanded={open}>
        Projects: {sel.length ? `${sel.length} selected` : `all (${all.length})`} ▾
      </button>
      <div className="pop" hidden={!open}>
        <input type="search" placeholder="Search projects…" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="acts">
          <button onClick={() => setFilters({ projects: shown.map((p) => p.id) })}>Select shown</button>
          <button onClick={() => setFilters({ projects: [] })}>Clear</button>
        </div>
        <div className="lst">
          {shown.map((p) => (
            <label key={p.id}>
              <input type="checkbox" checked={sel.includes(p.id)} onChange={() => toggle(p.id)} />
              <i style={{ width: 9, height: 9, borderRadius: "50%", background: catColor(t, all.indexOf(p)) }} />{p.label}<span className="n">{p.runs}</span>
            </label>
          ))}
          {!shown.length && <div className="empty">No project matches.</div>}
        </div>
      </div>
    </div>
  );
}

/** Which BlazeMeter product the whole dashboard is looking at. Switching clears the filters that belong to the previous one. */
function AreaSwitch() {
  const area = useStore((s) => s.filters.area);
  const setArea = useStore((s) => s.setArea);
  const { data } = useAppState();
  return (
    <nav className="areas no-print" aria-label="BlazeMeter product area">
      {AREAS.map((a) => (
        <button key={a.v} className={area === a.v ? "on" : ""} onClick={() => setArea(a.v)} aria-pressed={area === a.v}>
          {a.l}<span className="n">{data ? fmtCompact(data.counts[a.v]) : ""}</span>
        </button>
      ))}
    </nav>
  );
}

const pad = (n: number) => String(n).padStart(2, "0");
const toLocal = (ms: number) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const fromLocal = (v: string) => (v ? new Date(v).getTime() : 0);

/** Custom date-time range. Times are read in your browser's time zone, the same one the charts use. */
function DateRange() {
  const f = useStore((s) => s.filters);
  const setFilters = useStore((s) => s.setFilters);
  const [open, setOpen] = useState(false);
  const [a, setA] = useState("");
  const [b, setB] = useState("");
  const ref = useOutside<HTMLDivElement>(open, () => setOpen(false));
  const active = !!f.from;
  const openIt = () => {
    const end = f.to || Date.now();
    setA(toLocal(f.from || end - 24 * 3600 * 1000)); setB(toLocal(end)); setOpen(!open);
  };
  const apply = (from: number, to: number) => { setFilters({ from, to }); setOpen(false); };
  const now = () => Date.now();
  const startOfDay = (offset: number) => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + offset); return d.getTime(); };
  const bad = !a || fromLocal(b) <= fromLocal(a);
  const label = active ? `${fmtDateTime(f.from, tzMinutes())} → ${f.to ? fmtDateTime(f.to, tzMinutes()) : "now"}` : "Custom range";
  return (
    <div style={{ position: "relative" }} ref={ref}>
      <button className={`btn ${active ? "pri" : ""}`} onClick={openIt} aria-expanded={open} title="Pick an exact start and end date and time">📅 {label}</button>
      <div className="pop" hidden={!open} style={{ width: 330 }}>
        <div className="acts"><span>Quick ranges</span></div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 10 }}>
          <button className="tv" onClick={() => apply(now() - 3600e3, 0)}>Last hour</button>
          <button className="tv" onClick={() => apply(now() - 6 * 3600e3, 0)}>Last 6 h</button>
          <button className="tv" onClick={() => apply(now() - 24 * 3600e3, 0)}>Last 24 h</button>
          <button className="tv" onClick={() => apply(startOfDay(0), 0)}>Today</button>
          <button className="tv" onClick={() => apply(startOfDay(-1), startOfDay(0))}>Yesterday</button>
        </div>
        <label style={{ display: "block" }}>From<input type="datetime-local" value={a} max={b || undefined} onChange={(e) => setA(e.target.value)} style={{ width: "100%" }} /></label>
        <label style={{ display: "block", marginTop: 6 }}>To<input type="datetime-local" value={b} min={a || undefined} onChange={(e) => setB(e.target.value)} style={{ width: "100%" }} /></label>
        {bad && <p className="sub" style={{ margin: "6px 0 0" }}>Pick an end that is after the start.</p>}
        <div style={{ display: "flex", justifyContent: "space-between", marginTop: 10 }}>
          <button className="tv" disabled={!active} onClick={() => apply(0, 0)}>Clear</button>
          <button className="btn pri" disabled={bad} onClick={() => apply(fromLocal(a), fromLocal(b))}>Apply</button>
        </div>
      </div>
    </div>
  );
}

export default function Filters() {
  const f = useStore((s) => s.filters);
  const setFilters = useStore((s) => s.setFilters);
  const reset = useStore((s) => s.resetFilters);
  const { data } = useOptions();
  const names = new Map((data?.projects ?? []).map((p) => [p.id, p.label]));
  const dirty = f.projects.length || f.status || f.scn || f.tag || f.q;

  const runBased = f.area === "performance" || f.area === "functional";  // Service Virtualization / API Monitoring have no projects, tags or outcomes
  return (
    <>
    <AreaSwitch />
    <div className="filters">
      <Segmented value={f.from ? -1 : f.days} onChange={(days) => setFilters({ days, from: 0, to: 0 })}
        options={[{ v: 7, l: "7d" }, { v: 30, l: "30d" }, { v: 90, l: "90d" }, { v: 180, l: "180d" }, { v: 0, l: "All" }]} />
      <DateRange />
      {runBased && <><ProjectPicker />
      <select value={f.status} onChange={(e) => setFilters({ status: e.target.value })} aria-label="Outcome">
        <option value="">All outcomes</option><option value="passed">Passed</option><option value="failed">Failed</option><option value="error">Error</option><option value="running">Running</option>
      </select>
      <select value={f.tag} onChange={(e) => setFilters({ tag: e.target.value })} aria-label="Tag">
        <option value="">All tags</option>
        {(data?.tags ?? []).map((t) => <option key={t.name} value={t.name}>{t.name} ({t.runs})</option>)}
      </select>
      <div className="chips">
        {f.projects.slice(0, 4).map((id) => (
          <span key={id} className="chip on">{names.get(id) ?? id}<button aria-label="Remove" onClick={() => setFilters({ projects: f.projects.filter((x) => x !== id) })}>✕</button></span>
        ))}
        {f.projects.length > 4 && <span className="chip">+{f.projects.length - 4} more</span>}
        {f.scn && <span className="chip on">scenario: {f.scn}<button aria-label="Remove" onClick={() => setFilters({ scn: "" })}>✕</button></span>}
      </div>
      {dirty ? <button className="tv" onClick={reset}>Reset filters</button> : null}</>}
      <span className="sp" /><ViewsMenu />
    </div>
    </>
  );
}
