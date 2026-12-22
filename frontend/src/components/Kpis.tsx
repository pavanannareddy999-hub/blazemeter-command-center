import type { Agg, Buckets } from "../types";
import { fmtCompact, fmtDur, fmtInt, fmtMs, fmtPct, fmtRate } from "../format";
import { Delta, Sparkline } from "./ui";
import { useStore } from "../store";

interface Def { label: string; get: (a: Agg) => number | null; fmt: (v: number | null) => string; good: "up" | "down" | "none"; color?: string }

const DEFS: Def[] = [
  { label: "Runs", get: (a) => a.n, fmt: fmtInt, good: "none" },
  { label: "Pass rate", get: (a) => a.passRate, fmt: (v) => fmtPct(v), good: "up", color: "var(--good)" },
  { label: "Avg response", get: (a) => a.avg, fmt: fmtMs, good: "down" },
  { label: "p90", get: (a) => a.p90, fmt: fmtMs, good: "down", color: "var(--s2)" },
  { label: "Error rate", get: (a) => a.errPct, fmt: (v) => fmtPct(v, 2), good: "down", color: "var(--serious)" },
  { label: "Throughput", get: (a) => a.tput, fmt: fmtRate, good: "up" },
  { label: "Total hits", get: (a) => a.hits, fmt: fmtCompact, good: "none" },
  { label: "Peak users", get: (a) => a.users, fmt: fmtCompact, good: "none" },
  { label: "SLA breaches", get: (a) => a.sla, fmt: fmtInt, good: "down", color: "var(--crit)" },
  { label: "Test time", get: (a) => a.dur, fmt: (v) => fmtDur(v), good: "none" },
];

const FUNCTIONAL: Def[] = [
  { label: "Runs", get: (a) => a.n, fmt: fmtInt, good: "none" },
  { label: "Pass rate", get: (a) => a.passRate, fmt: (v) => fmtPct(v), good: "up", color: "var(--good)" },
  { label: "Failed runs", get: (a) => a.failN, fmt: fmtInt, good: "down", color: "var(--crit)" },
  { label: "Errored runs", get: (a) => a.errN, fmt: fmtInt, good: "down", color: "var(--serious)" },
  { label: "Test time", get: (a) => a.dur, fmt: (v) => fmtDur(v), good: "none" },
];

export default function Kpis({ cur, prev, buckets }: { cur: Agg; prev: Agg | null; buckets: Buckets }) {
  const area = useStore((s) => s.filters.area);
  return (
    <div className="kpis">
      {(area === "functional" ? FUNCTIONAL : DEFS).map((d) => (
        <div className="kpi" key={d.label}>
          <div className="l">{d.label}</div>
          <div className="v">{d.fmt(d.get(cur))}</div>
          <div className="d">{prev ? <Delta cur={d.get(cur)} prev={d.get(prev)} goodWhen={d.good} /> : null}<span>{prev ? "vs previous period" : "all time"}</span></div>
          <Sparkline values={buckets.aggs.map(d.get)} color={d.color} w={120} />
        </div>
      ))}
    </div>
  );
}
