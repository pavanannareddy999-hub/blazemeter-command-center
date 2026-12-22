import { useState } from "react";
import { useStore } from "../store";
import { useOutside } from "./ui";

export const SLA_METRICS: { key: string; label: string; unit: string; hint: string; step: number }[] = [
  { key: "avg", label: "Average response", unit: "ms", hint: "breach if above", step: 50 },
  { key: "p90", label: "p90 response", unit: "ms", hint: "breach if above", step: 50 },
  { key: "p95", label: "p95 response", unit: "ms", hint: "breach if above", step: 100 },
  { key: "p99", label: "p99 response", unit: "ms", hint: "breach if above", step: 100 },
  { key: "max", label: "Max response", unit: "ms", hint: "breach if above", step: 500 },
  { key: "err", label: "Error rate", unit: "%", hint: "breach if above", step: 0.5 },
  { key: "tput", label: "Throughput", unit: "hits/s", hint: "breach if below", step: 10 },
];
export const SLA_LABEL: Record<string, string> = { avg: "avg", p90: "p90", p95: "p95", p99: "p99", max: "max", err: "errors", tput: "throughput" };

/** One row per BlazeMeter metric; leave a field empty to ignore that metric. */
export default function SlaPopover() {
  const sla = useStore((s) => s.filters.sla);
  const setFilters = useStore((s) => s.setFilters);
  const openSla = useStore((s) => s.openSlaModal);
  const [open, setOpen] = useState(false);
  const ref = useOutside<HTMLDivElement>(open, () => setOpen(false));
  const active = Object.entries(sla).filter(([, v]) => v.trim() !== "" && !isNaN(+v));
  const summary = active.length ? active.map(([k, v]) => `${SLA_LABEL[k]} ${k === "tput" ? "<" : ">"} ${v}`).slice(0, 2).join(" · ") + (active.length > 2 ? ` +${active.length - 2}` : "") : "off";

  return (
    <div className="pick" ref={ref}>
      <button className="btn" onClick={() => setOpen(!open)} aria-expanded={open} title="Define what counts as an SLA breach">SLA: {summary} ▾</button>
      <div className="pop" hidden={!open} style={{ right: 0, left: "auto", width: 340 }}>
        <div className="sub" style={{ marginBottom: 8 }}>A run breaches the SLA if <b>any</b> enabled rule is violated. Leave a field empty to ignore it.</div>
        {SLA_METRICS.map((m) => (
          <label key={m.key} style={{ display: "grid", gridTemplateColumns: "1fr 90px 44px", gap: 8, alignItems: "center" }}>
            <span>{m.label}<small className="sub" style={{ display: "block", fontSize: 10.5 }}>{m.hint}</small></span>
            <input type="number" min={0} step={m.step} placeholder="off" value={sla[m.key] ?? ""} onChange={(e) => setFilters({ sla: { ...sla, [m.key]: e.target.value } })} />
            <span className="sub">{m.unit}</span>
          </label>
        ))}
        <button className="btn" style={{ width: "100%", marginTop: 10 }} onClick={() => { setOpen(false); openSla(); }}>Per-test &amp; per-tag rules…</button>
        <div className="acts" style={{ marginTop: 8 }}><button onClick={() => setFilters({ sla: {} })}>Clear all</button><button onClick={() => setFilters({ sla: { p90: "2000", err: "2" } })}>Reset defaults</button></div>
      </div>
    </div>
  );
}
