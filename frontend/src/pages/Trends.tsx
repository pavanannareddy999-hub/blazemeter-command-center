import { useEffect, useMemo, useState } from "react";
import { useGroupTrend, useOptions, useTxAcross, useTxAnalysis, useTxTrend, useTxTrendOf, useWatchlist } from "../hooks";
import Heatmap from "./trends/Heatmap";
import ErrorsPanel from "./trends/ErrorsPanel";
import LoadCurveView from "./trends/LoadCurveView";
import RunTrend from "./trends/RunTrend";
import TrendReportView from "./trends/TrendReport";
import { band, breaches, degradation, higherIsBetter, median } from "../analysis";
import { useStore } from "../store";
import { tzMinutes } from "../api";
import { Card, Delta, Empty, HBar, Segmented, Sparkline } from "../components/ui";
import type { TxAcross, TxTrend } from "../types";
import Chart from "../charts/Chart";
import { axisBase, catColor, tooltipBase, useTokens } from "../charts/theme";
import { dash, fmtDateTime, fmtDay, fmtInt, fmtMetric, METRIC_LABEL } from "../format";

const METRICS = ["avg", "p90", "p95", "p99", "max", "err", "tput"] as const;
const GROUP_DIMS = [{ v: "scenario", l: "Scenario" }, { v: "test", l: "Test" }, { v: "tag", l: "Tag" }, { v: "project", l: "Project" }, { v: "location", l: "Location" }];
const fmt = (m: string, v: number | null | undefined) => (m === "runs" || m === "samples" ? fmtInt(v) : fmtMetric(m, v));
const goodWhen = (m: string): "up" | "down" | "none" => (m === "tput" ? "up" : m === "runs" || m === "samples" ? "none" : "down");
const half = (v: (number | null)[]): [number | null, number | null] => {
  const x = v.filter((n): n is number => n != null);
  if (x.length < 4) return [null, null];
  const h = Math.floor(x.length / 2);
  const mean = (a: number[]) => a.reduce((s, n) => s + n, 0) / a.length;
  return [mean(x.slice(0, h)), mean(x.slice(h))];
};
const MetricPick = ({ value, onChange, extra }: { value: string; onChange: (v: string) => void; extra?: { v: string; l: string }[] }) => (
  <Segmented value={value} onChange={onChange} options={[...METRICS.map((m) => ({ v: m as string, l: METRIC_LABEL[m] })), ...(extra ?? [])]} />
);

function slaFor(metric: string, sla: Record<string, string>): number | undefined {
  const v = Number(sla[metric]);
  return sla[metric] !== undefined && sla[metric] !== "" && !isNaN(v) ? v : undefined;
}

/* ------------------------------------------------------------------ groups over time (scenario / test / tag ...) */
function GroupsView() {
  const tr = useStore((s) => s.trend);
  const setTrend = useStore((s) => s.setTrend);
  const sla = useStore((s) => s.filters.sla);
  const setFilters = useStore((s) => s.setFilters);
  const t = useTokens();
  const { data, isLoading, error } = useGroupTrend(tr.dim);
  const [off, setOff] = useState<Set<string>>(new Set());
  const metric = tr.metric;

  const groups = useMemo(() => [...(data?.groups ?? [])].sort((a, b) => a.name.localeCompare(b.name)), [data]);  // colour follows the name, not the rank
  const x = useMemo(() => (data?.starts ?? []).map((s) => (data?.granularity === "hour" ? fmtDateTime(s, tzMinutes()).slice(-11) : fmtDay(s, tzMinutes()))), [data]);

  const option = useMemo(() => {
    const limit = slaFor(metric, sla);
    return {
      grid: { left: 56, right: 16, top: 12, bottom: 30 },
      tooltip: { ...tooltipBase(t), trigger: "axis", valueFormatter: (v: number) => fmt(metric, v) },
      xAxis: { type: "category", data: x, ...axisBase(t), splitLine: { show: false }, boundaryGap: false },
      yAxis: { type: "value", ...axisBase(t), axisLine: { show: false }, axisLabel: { color: t.text2, formatter: (v: number) => fmt(metric, v) } },
      series: groups.filter((g) => !off.has(g.name)).map((g, _i) => ({
        name: g.name, type: "line", smooth: 0.2, connectNulls: true, showSymbol: x.length < 45, symbolSize: 6, lineStyle: { width: 2 },
        itemStyle: { color: catColor(t, groups.findIndex((q) => q.name === g.name)), borderColor: t.surf, borderWidth: 2 },
        data: g.series[metric as keyof typeof g.series].map((v) => (v == null ? null : metric === "err" || metric === "tput" ? +v.toFixed(3) : Math.round(v))),
        ...(_i === 0 && limit ? { markLine: { silent: true, symbol: "none", lineStyle: { color: t.crit, type: "dashed", width: 1.5 },
          label: { formatter: "SLA", color: t.crit, position: "insideStartTop" }, data: [{ yAxis: limit }] } } : {}),
      })),
    };
  }, [groups, x, metric, off, sla, t]);

  if (error) return <Empty>{String(error)}</Empty>;
  if (isLoading || !data) return <Empty>Loading…</Empty>;
  if (!groups.length) return <Empty />;
  const toggle = (n: string) => setOff((o) => { const c = new Set(o); if (c.has(n)) c.delete(n); else c.add(n); return c; });
  const dimLabel = GROUP_DIMS.find((d) => d.v === tr.dim)?.l ?? tr.dim;

  return (
    <>
      <Card title={`${METRIC_LABEL[metric]} by ${dimLabel.toLowerCase()} over time`} sub={`One point per ${data.granularity} · ${data.totalGroups > groups.length ? `top ${groups.length} of ${data.totalGroups} by run count · ` : ""}click a name to show or hide it`}
        right={<div className="filters" style={{ margin: 0 }}>
          <Segmented value={tr.dim} onChange={(dim) => { setTrend({ dim }); setOff(new Set()); }} options={GROUP_DIMS} />
          <MetricPick value={metric} onChange={(m) => setTrend({ metric: m })} />
        </div>}>
        <div className="legend" style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 6 }}>
          {groups.map((g, i) => (
            <button key={g.name} className={`chip ${off.has(g.name) ? "" : "on"}`} onClick={() => toggle(g.name)} aria-pressed={!off.has(g.name)}>
              <i style={{ display: "inline-block", width: 10, height: 10, borderRadius: 3, background: catColor(t, i), marginRight: 6, opacity: off.has(g.name) ? 0.3 : 1 }} />{g.name}
            </button>
          ))}
        </div>
        <Chart option={option} height={320} label={`${METRIC_LABEL[metric]} trend by ${dimLabel}`} />
        <p className="sub" style={{ margin: "8px 0 0" }}>BlazeMeter reports response times for the whole run, so a run that executes several scenarios counts towards each of them with the same run-level figures. Use the Transactions view for per-request numbers.</p>
      </Card>
      <div style={{ height: 14 }} />
      <Card title={`${dimLabel} comparison`} sub="Over the selected period · change compares the first and second half of the runs (p90)">
        <div className="tw">
          <table className="t">
            <thead><tr><th>{dimLabel}</th><th className="num">Runs</th><th className="num">Avg</th><th className="num">p90</th><th className="num">p95</th><th className="num">p99</th><th className="num">Max</th><th className="num">Error %</th><th className="num">Throughput</th><th className="num">p90 change</th><th>{METRIC_LABEL[metric]} trend</th><th /></tr></thead>
            <tbody>
              {[...data.groups].map((g) => (
                <tr key={g.name}>
                  <td className="wr"><i style={{ display: "inline-block", width: 9, height: 9, borderRadius: 3, background: catColor(t, groups.findIndex((q) => q.name === g.name)), marginRight: 7 }} /><b>{g.name}</b></td>
                  <td className="num">{fmtInt(g.runs)}</td>
                  {(["avg", "p90", "p95", "p99", "max", "err", "tput"] as const).map((m) => <td key={m} className="num">{fmtMetric(m, g.overall[m])}</td>)}
                  <td className="num">{g.change == null ? dash : <span className={`dl ${Math.abs(g.change) < 5 ? "n" : g.change > 0 ? "b" : "g"}`}>{g.change > 0 ? "▲" : "▼"} {Math.min(Math.abs(g.change), 999).toFixed(0)}%</span>}</td>
                  <td><Sparkline values={g.series[metric as keyof typeof g.series]} color={catColor(t, groups.findIndex((q) => q.name === g.name))} /></td>
                  <td>{tr.dim === "test" && <button className="tv" onClick={() => { setFilters({ scn: g.scnKey }); setTrend({ mode: "transactions" }); }}>Transactions →</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  );
}

/* ------------------------------------------------------------------ transactions across runs */
const shortTime = (ms: number) => fmtDateTime(ms, tzMinutes()).replace(/ \d{4},/, "");
const roundFor = (m: string, v: number | null) => (v == null ? null : m === "err" || m === "tput" ? +v.toFixed(3) : Math.round(v));

/** Vertical markers: where the virtual users changed, and where a tag shows up for the first time (usually a new release). */
function runMarkers(runs: TxTrend["runs"]) {
  const out: { i: number; text: string }[] = [];
  const seen = new Set<string>(runs[0]?.tags ?? []);
  runs.forEach((r, i) => {
    if (!i) return;
    const parts: string[] = [];
    const was = runs[i - 1].users;
    if (was && Math.abs(r.users - was) / was >= 0.25) parts.push(`users ${fmtInt(runs[i - 1].users)}→${fmtInt(r.users)}`);
    const fresh = r.tags.filter((tg) => !seen.has(tg));
    r.tags.forEach((tg) => seen.add(tg));
    if (fresh.length) parts.push(`+${fresh.slice(0, 2).join(", +")}`);
    if (parts.length) out.push({ i, text: parts.join(" · ") });
  });
  return out.slice(-8);
}

function TailChart({ runs, tx }: { runs: TxTrend["runs"]; tx: TxTrend["transactions"][number] }) {
  const t = useTokens();
  const openRun = useStore((s) => s.openRun);
  const option = useMemo(() => {
    const p90 = tx.series.p90, p99 = tx.series.p99;
    const line = (name: string, k: "avg" | "p90" | "p95" | "p99", color: string, dash?: boolean) => ({
      name, type: "line", connectNulls: true, smooth: 0.15, showSymbol: false, lineStyle: { width: 2, color, type: dash ? "dashed" : "solid" }, itemStyle: { color }, data: tx.series[k].map((v) => roundFor(k, v)),
    });
    return {
      grid: { left: 56, right: 16, top: 30, bottom: 24 },
      legend: { top: 0, left: 0, data: ["avg", "p90", "p95", "p99"], textStyle: { color: t.text2 }, itemWidth: 10, itemHeight: 10, icon: "roundRect" },
      tooltip: { ...tooltipBase(t), trigger: "axis", valueFormatter: (v: number) => fmtMetric("p90", v) },
      xAxis: { type: "category", data: runs.map((r) => shortTime(r.created)), ...axisBase(t), splitLine: { show: false }, boundaryGap: false },
      yAxis: { type: "value", ...axisBase(t), axisLine: { show: false }, axisLabel: { color: t.text2, formatter: (v: number) => fmtMetric("p90", v) } },
      series: [
        // the shaded band between p90 and p99 shows how long the slow tail is
        { name: "base", type: "line", stack: "tail", silent: true, showSymbol: false, lineStyle: { opacity: 0 }, tooltip: { show: false }, data: p90.map((v) => roundFor("p90", v)) },
        { name: "tail", type: "line", stack: "tail", silent: true, showSymbol: false, lineStyle: { opacity: 0 }, areaStyle: { color: t.cat[3], opacity: 0.18 }, tooltip: { show: false },
          data: p90.map((v, i) => (v == null || p99[i] == null ? null : Math.max(0, Math.round((p99[i] as number) - v)))) },
        line("avg", "avg", t.cat[0]), line("p90", "p90", t.cat[1]), line("p95", "p95", t.cat[2], true), line("p99", "p99", t.cat[3]),
      ],
    };
  }, [runs, tx, t]);
  return <Chart option={option} height={240} label="avg, p90, p95 and p99 across runs" onClick={(p) => p.dataIndex != null && openRun(runs[p.dataIndex].id)} />;
}

function MiniChart({ title, metric, runs, values, color }: { title: string; metric: string; runs: { id: number; created: number }[]; values: (number | null)[]; color: string }) {
  const t = useTokens();
  const openRun = useStore((s) => s.openRun);
  const bd = useMemo(() => band(values, metric), [values, metric]);
  const option = useMemo(() => ({
    grid: { left: 48, right: 8, top: 8, bottom: 20 },
    tooltip: { ...tooltipBase(t), trigger: "axis", valueFormatter: (v: number) => fmt(metric, v) },
    xAxis: { type: "category", data: runs.map((r) => shortTime(r.created)), ...axisBase(t), splitLine: { show: false }, boundaryGap: false, axisLabel: { show: false } },
    yAxis: { type: "value", scale: true, ...axisBase(t), axisLine: { show: false }, axisLabel: { color: t.text2, fontSize: 10, formatter: (v: number) => fmt(metric, v) } },
    series: [
      { name: "range-lo", type: "line", stack: "band", silent: true, showSymbol: false, lineStyle: { opacity: 0 }, tooltip: { show: false }, data: bd.lo },
      { name: "Normal range", type: "line", stack: "band", silent: true, showSymbol: false, lineStyle: { opacity: 0 }, areaStyle: { color: t.sx, opacity: 0.18 }, tooltip: { show: false },
        data: bd.hi.map((h, i) => (h == null || bd.lo[i] == null ? null : h - (bd.lo[i] as number))) },
      { type: "line", connectNulls: true, smooth: 0.15, showSymbol: true, symbolSize: 5, lineStyle: { width: 2, color }, itemStyle: { color, borderColor: t.surf, borderWidth: 1 },
        data: values.map((v, i) => (bd.bad[i] && v != null ? { value: v, symbolSize: 10, itemStyle: { color: t.crit, borderColor: t.surf, borderWidth: 2 } } : v)) },
    ],
  }), [runs, values, metric, color, t, bd]);
  const d = degradation(values, metric);
  return (
    <div className="card" style={{ padding: 12 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
        <b>{title}</b>
        <span>{fmt(metric, [...values].reverse().find((v) => v != null))} {d && <span className={`dl ${d.bad ? "b" : "n"}`}>{d.pct > 0 ? "▲" : "▼"} {Math.min(Math.abs(d.pct), 999).toFixed(0)}% vs baseline</span>}</span>
      </div>
      <Chart option={option} height={130} label={`${title} across runs`} onClick={(p) => p.dataIndex != null && openRun(runs[p.dataIndex].id)} />
    </div>
  );
}

const metric0 = (m: string) => (m === "max" || METRICS.includes(m as never) ? m : "p90");

function TransactionsView() {
  const tr = useStore((s) => s.trend);
  const setTrend = useStore((s) => s.setTrend);
  const scn = useStore((s) => s.filters.scn);
  const sla = useStore((s) => s.filters.sla);
  const setFilters = useStore((s) => s.setFilters);
  const openRun = useStore((s) => s.openRun);
  const { data: opts } = useOptions();
  const t = useTokens();
  const [showBand, setShowBand] = useState(true);
  const [markers, setMarkers] = useState(true);
  const [compare, setCompare] = useState(false);
  const { data, isLoading, isFetching, error, refetch } = useTxTrend(tr.runs, true);
  const { data: prev } = useTxTrend(tr.runs, compare, "previous");
  const { data: an } = useTxAnalysis(metric0(tr.metric), tr.runs, !!data && data.pending === 0);
  const watch = useWatchlist();
  const setTab = useStore((s) => s.setTab);
  const compareReset = useStore((s) => s.clearCompare);
  const toggleCompare = useStore((s) => s.toggleCompare);
  const [q, setQ] = useState("");
  const [none, setNone] = useState(false);
  const [sort, setSort] = useState<{ k: "label" | "latest" | "change" | "samples" | "sla"; desc: boolean }>({ k: "change", desc: true });
  const [focus, setFocus] = useState<string>("");
  const metric = tr.metric === "max" || METRICS.includes(tr.metric as never) ? tr.metric : "p90";
  const limit = slaFor(metric, sla);
  const A = an?.items ?? {};

  useEffect(() => { setFocus(""); }, [scn]);

  const rows = useMemo(() => {
    const list = (data?.transactions ?? []).map((x) => {
      const v = x.series[metric as keyof typeof x.series];
      const [a, b] = half(v);
      const d = degradation(v, metric);
      return { x, a, b, d, latest: [...v].reverse().find((n) => n != null) ?? null, change: a ? ((b as number) - a) / a * 100 : null, sla: breaches(v, limit, metric) };
    });
    const f = q.toLowerCase();
    const out = list.filter((r) => !f || r.x.label.toLowerCase().includes(f));
    const val = (r: (typeof out)[number]) => (sort.k === "label" ? r.x.label.toLowerCase() : sort.k === "latest" ? r.latest ?? -Infinity : sort.k === "samples" ? r.x.samples : sort.k === "sla" ? r.sla?.n ?? -1 : r.change ?? -Infinity);
    out.sort((p, c) => (p.x.overall ? -1 : c.x.overall ? 1 : (val(p) < val(c) ? -1 : val(p) > val(c) ? 1 : 0) * (sort.desc ? -1 : 1)));
    return out;
  }, [data, metric, q, sort, limit]);

  // transactions whose newest runs are clearly worse than their own history, worst first
  const degraded = useMemo(() => rows.filter((r) => !r.x.overall && r.d?.bad).sort((a, b) => Math.abs(b.d!.pct) - Math.abs(a.d!.pct)).slice(0, 6), [rows]);

  const picked = tr.picked.filter((p) => data?.transactions.some((x) => x.label === p));
  // nothing ticked: show the transaction that got worst (or the busiest one), alone, so its normal range and anomalies are visible
  const chartRows = none ? [] : picked.length ? picked : [(degraded[0] ?? rows.find((r) => !r.x.overall))?.x.label].filter((l): l is string => !!l);
  const single = chartRows.length === 1 ? data?.transactions.find((z) => z.label === chartRows[0]) : undefined;
  const marks = useMemo(() => (data ? runMarkers(data.runs) : []), [data]);

  const option = useMemo(() => {
    if (!data) return {};
    const lines: object[] = [];
    if (markers) marks.forEach((m) => lines.push({ xAxis: m.i, lineStyle: { color: t.sx, type: "dotted", width: 1.5 }, label: { formatter: m.text, color: t.text2, position: "insideEndTop", fontSize: 10 } }));
    chartRows.forEach((l) => {
      const cp = A[l]?.changePoint, i = cp ? data.runs.findIndex((r) => r.id === cp.runId) : -1;
      if (cp && i >= 0) lines.push({ xAxis: i, lineStyle: { color: cp.worse ? t.crit : t.cat[0], type: "solid", width: 1.5 }, label: { formatter: `${l.length > 22 ? l.slice(0, 21) + "…" : l}: ${cp.pct > 0 ? "up" : "down"} ${Math.abs(cp.pct).toFixed(0)}% from here`, color: cp.worse ? t.crit : t.text2, position: "insideEndBottom", fontSize: 10 } });
    });
    if (limit) lines.push({ yAxis: limit, lineStyle: { color: t.crit, type: "dashed", width: 1.5 }, label: { formatter: "SLA", color: t.crit, position: "insideStartTop" } });
    const bd = showBand && single ? band(single.series[metric as keyof typeof single.series], metric) : null;
    const series: object[] = [];
    if (bd) {
      series.push({ name: "range-lo", type: "line", stack: "band", silent: true, showSymbol: false, lineStyle: { opacity: 0 }, tooltip: { show: false }, data: bd.lo });
      series.push({ name: "Normal range", type: "line", stack: "band", silent: true, showSymbol: false, lineStyle: { opacity: 0 }, areaStyle: { color: t.sx, opacity: 0.2 }, tooltip: { show: false },
        data: bd.hi.map((h, i) => (h == null || bd.lo[i] == null ? null : h - (bd.lo[i] as number))) });
    }
    chartRows.forEach((l, i) => {
      const tx = data.transactions.find((z) => z.label === l)!;
      const vals = tx.series[metric as keyof typeof tx.series];
      const b = band(vals, metric);
      const color = catColor(t, i);
      series.push({
        name: l, type: "line", connectNulls: true, smooth: 0.15, showSymbol: data.runs.length < 40 || b.bad.some(Boolean), symbolSize: 6, lineStyle: { width: 2, color },
        itemStyle: { color, borderColor: t.surf, borderWidth: 2 },
        // red, larger points = outside the normal range built from the 10 runs before it
        data: vals.map((v, k) => (b.bad[k] && v != null ? { value: v, symbolSize: 11, itemStyle: { color: t.crit, borderColor: t.surf, borderWidth: 2 } } : v)),
      });
      if (compare && prev) {
        const pv = prev.transactions.find((z) => z.label === l);
        if (pv) {
          const pvals = pv.series[metric as keyof typeof pv.series];
          series.push({ name: `${l} (previous period)`, type: "line", connectNulls: true, smooth: 0.15, showSymbol: false, lineStyle: { width: 1.5, color, type: "dashed", opacity: 0.8 },
            itemStyle: { color }, data: data.runs.map((_, k) => pvals[k] ?? null) });
        }
      }
    });
    series.push({ name: "markers", type: "line", data: [], silent: true, markLine: { silent: true, symbol: "none", data: lines } });
    return {
      grid: { left: 56, right: 16, top: 12, bottom: 30 },
      tooltip: { ...tooltipBase(t), trigger: "axis", valueFormatter: (v: number) => fmt(metric, v) },
      xAxis: { type: "category", data: data.runs.map((r) => shortTime(r.created)), ...axisBase(t), splitLine: { show: false }, boundaryGap: false },
      yAxis: { type: "value", ...axisBase(t), axisLine: { show: false }, axisLabel: { color: t.text2, formatter: (v: number) => fmt(metric, v) } },
      series,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, prev, compare, metric, chartRows.join("|"), showBand, markers, marks, limit, an, t]);

  const loadOption = useMemo(() => !data ? {} : ({
    grid: { left: 56, right: 16, top: 6, bottom: 4 },
    tooltip: { ...tooltipBase(t), trigger: "axis", valueFormatter: (v: number) => `${fmtInt(v)} users` },
    xAxis: { type: "category", data: data.runs.map((r) => shortTime(r.created)), show: false },
    yAxis: { type: "value", ...axisBase(t), axisLine: { show: false }, splitNumber: 2, axisLabel: { color: t.text2, fontSize: 10 } },
    series: [{ type: "bar", barMaxWidth: 14, data: data.runs.map((r) => r.users), itemStyle: { color: t.sx, borderRadius: [3, 3, 0, 0] } }],
  }), [data, t]);

  const th = (k: typeof sort.k, l: string, num = true) => (
    <th className={`s ${num ? "num" : ""}`} onClick={() => setSort(sort.k === k ? { k, desc: !sort.desc } : { k, desc: k !== "label" })}>{l}{sort.k === k ? (sort.desc ? " ▼" : " ▲") : ""}</th>
  );
  const toggle = (l: string) => { setNone(false); setTrend({ picked: chartRows.includes(l) ? chartRows.filter((p) => p !== l) : [...chartRows, l] }); if (chartRows.includes(l) && chartRows.length === 1) setNone(true); };
  const selectAll = () => { setNone(false); setTrend({ picked: rows.map((r) => r.x.label) }); };
  const clearAll = () => { setNone(true); setTrend({ picked: [] }); };
  const focused = data?.transactions.find((x) => x.label === focus);
  const showSla = limit != null && !higherIsBetter(metric);

  return (
    <>
      <div className="filters">
        <select value={scn} onChange={(e) => { setFilters({ scn: e.target.value }); setNone(false); setTrend({ picked: [] }); }} aria-label="Test" style={{ maxWidth: 360 }}>
          <option value="">Select a test…</option>
          {(opts?.tests ?? []).map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}
        </select>
        <select value={tr.runs} onChange={(e) => setTrend({ runs: +e.target.value })} aria-label="Number of runs">
          {[10, 20, 40, 80, 120].map((n) => <option key={n} value={n}>Last {n} runs</option>)}
        </select>
        <MetricPick value={metric} onChange={(m) => setTrend({ metric: m })} />
      </div>
      {!scn ? <Empty>Pick a test from the list above to see its transaction trend. To put two tests side by side, use "Compare scenarios".</Empty> : error ? <Empty>{String(error)}</Empty> : isLoading || !data ? <Empty>Loading…</Empty> : (
        <>
          {data.pending > 0 && (
            <div className="banner" role="status">
              Loading transaction data from BlazeMeter, {data.runs.length} of {data.total} runs done. The charts update as runs arrive, and finished runs are cached for next time.
              {data.fetchErrors.length > 0 && <> BlazeMeter returned: {data.fetchErrors[0]} <button className="tv" disabled={isFetching} onClick={() => refetch()}>Retry</button></>}
            </div>
          )}
          {!data.runs.length ? <Empty>{data.pending ? "Waiting for the first runs…" : "No finished runs with results for this test in the selected period. BlazeMeter returned no result data for its runs here (see Data quality at the top), or the period is too short. Try 90d or All, or pick another test."}</Empty> : (
            <>
              {watch.items.length > 0 && (
                <>
                  <Card title="Watchlist" sub="Pinned transactions · you are alerted by email or webhook when one turns worse than usual after a sync">
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(280px,1fr))", gap: 10 }}>
                      {watch.items.map((w) => (
                        <div key={w.id} className="card" style={{ padding: 10 }}>
                          <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                            <b className="wr">{w.label}</b><button className="tv" onClick={() => watch.remove(w.id)} aria-label={`Stop watching ${w.label}`}>✕</button>
                          </div>
                          <small style={{ color: "var(--text2)" }}>{w.scnKey.split("|").slice(1).join("|")} · {METRIC_LABEL[w.metric]}</small><br />
                          {w.degradation ? <><span>{fmt(w.metric, w.degradation.base)} → {fmt(w.metric, w.degradation.latest)} </span><span className={`dl ${w.status === "bad" ? "b" : "n"}`}>{w.degradation.pct > 0 ? "▲" : "▼"} {Math.min(Math.abs(w.degradation.pct), 999).toFixed(0)}%</span></> : <span className="sub">not enough runs loaded yet</span>}
                          {" "}<span className={`tag ${w.status === "bad" ? "" : "n"}`}>{w.status === "bad" ? "worse than usual" : w.status === "ok" ? "normal" : "unknown"}</span>
                        </div>
                      ))}
                    </div>
                  </Card>
                  <div style={{ height: 14 }} />
                </>
              )}
              <Card title={degraded.length ? `Needs a look · ${degraded.length} transaction${degraded.length === 1 ? "" : "s"} worse than usual` : "Needs a look"}
                sub={`${METRIC_LABEL[metric]}: newest 3 runs against the 10 runs before them · flagged when ${higherIsBetter(metric) ? "lower" : "higher"} by 15% or more and beyond normal noise`}>
                {degraded.length ? (
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(260px,1fr))", gap: 10 }}>
                    {degraded.map(({ x, d }) => (
                      <button key={x.label} className="card" style={{ padding: 10, textAlign: "left", cursor: "pointer" }} onClick={() => setTrend({ picked: [x.label] })} title="Plot this transaction">
                        <b className="wr" style={{ display: "block" }}>{x.label}</b>
                        <span style={{ color: "var(--text2)" }}>{fmt(metric, d!.base)} → {fmt(metric, d!.latest)} </span>
                        <span className="dl b">{d!.pct > 0 ? "▲" : "▼"} {Math.min(Math.abs(d!.pct), 999).toFixed(0)}%</span>
                        {A[x.label]?.changePoint?.worse && <small style={{ display: "block", color: "var(--text2)", marginTop: 4 }}>since run {A[x.label]!.changePoint!.runName || `#${A[x.label]!.changePoint!.runId}`}, {shortTime(A[x.label]!.changePoint!.created)}</small>}
                      </button>
                    ))}
                  </div>
                ) : <p className="sub" style={{ margin: 0 }}>Every transaction is inside its normal range for {METRIC_LABEL[metric]}.</p>}
              </Card>
              <div style={{ height: 14 }} />
              <RunTrend data={data} metric={metric} onMetric={(m) => setTrend({ metric: m })} selected={chartRows}
                onSelect={(list) => { setNone(list.length === 0); setTrend({ picked: list }); }} />
              <div style={{ height: 14 }} />
              <Card title={`${METRIC_LABEL[metric]} by transaction · ${data.test ?? ""}`}
                sub={`${data.runs.length} run${data.runs.length === 1 ? "" : "s"}, oldest to newest · red dots are outside the normal range · click a point to open that run`}
                right={<div className="filters" style={{ margin: 0 }}>
                  <label><input type="checkbox" checked={showBand} onChange={(e) => setShowBand(e.target.checked)} /> Normal range{chartRows.length > 1 ? " (one transaction)" : ""}</label>
                  <label><input type="checkbox" checked={markers} onChange={(e) => setMarkers(e.target.checked)} /> Load &amp; release markers</label>
                  <label><input type="checkbox" checked={compare} onChange={(e) => setCompare(e.target.checked)} /> Previous period</label>
                </div>}>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 6 }}>
                  {chartRows.map((l, i) => <span key={l} className="chip on"><i style={{ display: "inline-block", width: 10, height: 10, borderRadius: 3, background: catColor(t, i), marginRight: 6 }} />{l}</span>)}
                  {chartRows.length > 8 && <span className="sub">{chartRows.length} plotted · the first 8 have their own colour, the rest are grey (hover a line for its name)</span>}
                  {limit != null && !higherIsBetter(metric) && <span className="chip"><i style={{ display: "inline-block", width: 14, borderTop: `2px dashed ${t.crit}`, marginRight: 6, verticalAlign: "middle" }} />SLA {fmt(metric, limit)}</span>}
                </div>
                <Chart option={option} height={320} label={`${METRIC_LABEL[metric]} per transaction across runs`} onClick={(p) => p.dataIndex != null && data.runs[p.dataIndex] && openRun(data.runs[p.dataIndex].id)} />
                <div className="sub" style={{ margin: "6px 0 2px" }}>Virtual users per run</div>
                <Chart option={loadOption} height={70} label="Virtual users per run" />
                {compare && <p className="sub" style={{ margin: "6px 0 0" }}>Dashed lines: the {prev ? prev.runs.length : "…"} runs of the equally long period before this one, lined up run by run ({prev?.runs.length ? `from ${shortTime(prev.runs[0].created)}` : "none found"}).{prev && prev.pending > 0 ? " Still loading…" : ""}</p>}
              </Card>
              <div style={{ height: 14 }} />
              <Heatmap data={data} metric={metric} />
              <div style={{ height: 14 }} />
              <Card title="Where the time goes" sub="Share of the total response time over these runs (samples × average) · a fast but very frequent call can matter more than a slow rare one">
                {an && an.loaded ? <HBar rows={Object.entries(A).filter(([, v]) => v.share != null).sort((a, b) => b[1].share! - a[1].share!).slice(0, 10).map(([label, v], i) => ({
                  key: label, label, value: v.share!, text: `${v.share!.toFixed(1)}%`, color: catColor(t, i % 8) }))}
                  onPick={(l) => setTrend({ picked: [l] })} /> : <Empty>Loading…</Empty>}
              </Card>
              <div style={{ height: 14 }} />
              <ErrorsPanel runs={tr.runs} />
              <div style={{ height: 14 }} />
              <Card title="Transactions" sub={`${data.totalTransactions} in this test${data.totalTransactions > data.transactions.length ? ` (showing the ${data.transactions.length} busiest)` : ""} · change compares the first and second half of the runs${showSla ? " · SLA = runs over the SLA limit in the filter bar" : ""}`}
                right={<span style={{ display: "inline-flex", gap: 8, alignItems: "center" }}><button className="tv" onClick={selectAll} title="Plot every transaction listed below">Select all</button><button className="tv" onClick={clearAll}>Clear all</button><input type="search" placeholder="Filter transactions…" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 220 }} /></span>}>
                <div className="tw">
                  <table className="t">
                    <thead><tr><th /> {th("label", "Transaction", false)}{th("samples", "Samples")}{th("latest", `Latest ${METRIC_LABEL[metric]}`)}{th("change", "Change")}{showSla && th("sla", "Over SLA")}<th>Changed</th><th>Stability</th><th className="num" title="Share of the total response time: samples × average">Time share</th>{!higherIsBetter(metric) && metric !== "max" && <th className="num" title="95th percentile of its own history + 10%">Suggested limit</th>}<th>Trend ({data.runs.length} runs)</th><th /></tr></thead>
                    <tbody>
                      {rows.map(({ x, a, b, latest, sla: br, d }) => (
                        <tr key={x.label} className={focus === x.label ? "r sel" : "r"}>
                          <td><input type="checkbox" checked={chartRows.includes(x.label)} onChange={() => toggle(x.label)} aria-label={`Plot ${x.label}`} /></td>
                          <td className="wr" title={x.label}><b>{x.overall ? "ALL (whole test)" : x.label}</b>{d?.bad && <span className="tag" style={{ marginLeft: 6 }}>worse than usual</span>}</td><td className="num">{fmtInt(x.samples)}</td>
                          <td className="num">{fmt(metric, latest)}</td><td className="num"><Delta cur={b} prev={a} goodWhen={goodWhen(metric)} />{a == null && dash}</td>
                          {showSla && <td className="num">{br ? (br.n ? <span className="tag">{br.n} of {br.of}</span> : `0 of ${br.of}`) : dash}</td>}
                          <td>{A[x.label]?.changePoint ? (() => { const cp = A[x.label]!.changePoint!; return <button className={`tv ${cp.worse ? "bad" : ""}`} title={`${fmt(metric, cp.before)} → ${fmt(metric, cp.after)} at ${cp.runName || "run " + cp.runId}. Click to compare before and after.`} onClick={() => { const i = data.runs.findIndex((r) => r.id === cp.runId); if (i > 0) { compareReset(); toggleCompare(data.runs[i - 1].id); toggleCompare(cp.runId); setTab("compare"); } }}>{cp.pct > 0 ? "▲" : "▼"} {Math.min(Math.abs(cp.pct), 999).toFixed(0)}% · {fmtDay(cp.created, tzMinutes())}</button>; })() : dash}</td>
                          <td>{A[x.label]?.stability ? <span className={`tag ${A[x.label]!.stability!.rating === "jumpy" ? "" : "n"}`} title={`Typical swing between runs: ${A[x.label]!.stability!.cv.toFixed(0)}%`}>{A[x.label]!.stability!.rating} · {A[x.label]!.stability!.cv.toFixed(0)}%</span> : dash}</td>
                          <td className="num">{A[x.label]?.share != null ? `${A[x.label]!.share!.toFixed(1)}%` : dash}</td>
                          {!higherIsBetter(metric) && metric !== "max" && <td className="num" title={A[x.label]?.suggestedSla ? `${A[x.label]!.suggestedSla!.breaches} of ${A[x.label]!.suggestedSla!.of} loaded runs were over this` : ""}>{A[x.label]?.suggestedSla ? fmt(metric, A[x.label]!.suggestedSla!.limit) : dash}</td>}
                          <td><Sparkline values={x.series[metric as keyof typeof x.series]} color={x.overall ? "var(--sx)" : "var(--s1)"} w={140} /></td>
                          <td style={{ whiteSpace: "nowrap" }}>
                            {!x.overall && (() => { const w = watch.items.find((i) => i.scnKey === scn && i.label === x.label && i.metric === metric); return <button className="tv" title={w ? "Stop watching" : "Alert me when this transaction leaves its normal range"} onClick={() => (w ? watch.remove(w.id) : watch.add(scn, x.label, metric))}>{w ? "★ Watching" : "☆ Watch"}</button>; })()}{" "}
                            <button className="tv" onClick={() => setFocus(focus === x.label ? "" : x.label)}>{focus === x.label ? "Hide metrics" : "All metrics"}</button>{" "}
                            {!x.overall && <button className="tv" onClick={() => setTrend({ mode: "across", label: x.label })} title="Follow this transaction through every test that has it">Across tests →</button>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Card>
              {focused && (
                <>
                  <div style={{ height: 14 }} />
                  <Card title={`${focused.overall ? "ALL (whole test)" : focused.label} · every metric`} sub="Each metric has its own scale · grey band = normal range · red dots = outside it · click a point to open the run"
                    right={<button className="tv" onClick={() => setFocus("")}>Close</button>}>
                    <div className="sub" style={{ margin: "0 0 4px" }}>Slow tail: average, p90, p95 and p99 together (shaded area = gap between p90 and p99)</div>
                    <TailChart runs={data.runs} tx={focused} />
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(320px,1fr))", gap: 12, marginTop: 12 }}>
                      {([...METRICS, "samples"] as string[]).map((m, i) => (
                        <MiniChart key={m} title={m === "samples" ? "Samples" : METRIC_LABEL[m]} metric={m} runs={data.runs} values={focused.series[m as keyof typeof focused.series]} color={catColor(t, i)} />
                      ))}
                    </div>
                  </Card>
                </>
              )}
            </>
          )}
        </>
      )}
    </>
  );
}

/* ------------------------------------------------------------------ two scenarios side by side */
const lastVal = (v: (number | null)[]) => [...v].reverse().find((n): n is number => n != null) ?? null;
const medVal = (v: (number | null)[]) => { const x = v.filter((n): n is number => n != null); return x.length ? median(x) : null; };

function CompareScenariosView() {
  const tr = useStore((s) => s.trend);
  const setTrend = useStore((s) => s.setTrend);
  const scnA = useStore((s) => s.filters.scn);
  const setFilters = useStore((s) => s.setFilters);
  const openRun = useStore((s) => s.openRun);
  const { data: opts } = useOptions();
  const t = useTokens();
  const scnB = tr.scnB ?? "";
  const metric = tr.metric === "max" || METRICS.includes(tr.metric as never) ? tr.metric : "p90";
  const A = useTxTrendOf(scnA, tr.runs);
  const B = useTxTrendOf(scnB, tr.runs);
  const [q, setQ] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  useEffect(() => { setPicked([]); }, [scnA, scnB]);
  const m = metric as keyof TxTrend["transactions"][number]["series"];
  const nameA = A.data?.test ?? "Scenario A", nameB = B.data?.test ?? "Scenario B";

  const rows = useMemo(() => {
    if (!A.data || !B.data) return [];
    const bm = new Map(B.data.transactions.map((x) => [x.label, x]));
    return A.data.transactions.filter((x) => bm.has(x.label)).map((a) => {
      const b = bm.get(a.label)!;
      const la = lastVal(a.series[m]), lb = lastVal(b.series[m]);
      const ma = medVal(a.series[m]), mb = medVal(b.series[m]);
      const diff = ma != null && mb != null && ma > 0 ? ((mb - ma) / ma) * 100 : null;
      return { label: a.label, overall: a.overall, a, b, la, lb, ma, mb, diff };
    }).sort((x, y) => Number(y.overall) - Number(x.overall) || Math.abs(y.diff ?? 0) - Math.abs(x.diff ?? 0));
  }, [A.data, B.data, m]);
  const onlyA = A.data && B.data ? A.data.transactions.length - rows.length : 0;
  const onlyB = A.data && B.data ? B.data.transactions.length - rows.length : 0;
  const shown = rows.filter((r) => !q || r.label.toLowerCase().includes(q.toLowerCase()));
  const chartRows = picked.length ? picked.filter((l) => rows.some((r) => r.label === l)) : rows.filter((r) => r.overall).map((r) => r.label).slice(0, 1);
  const multi = chartRows.length > 1;
  const toggle = (l: string) => setPicked(chartRows.includes(l) ? chartRows.filter((p) => p !== l) : [...chartRows, l]);

  const option = useMemo(() => {
    const series: object[] = [];
    chartRows.forEach((l, i) => {
      const r = rows.find((x) => x.label === l);
      if (!r) return;
      const mk = (d: TxTrend, tx: typeof r.a, name: string, color: string, dashed: boolean) => ({
        name, type: "line", connectNulls: true, smooth: 0.15, showSymbol: true, symbolSize: 6,
        lineStyle: { width: 2, type: dashed ? "dashed" : "solid" }, itemStyle: { color, borderColor: t.surf, borderWidth: 2 },
        data: d.runs.map((run, k) => ({ value: [run.created, tx.series[m][k] == null ? null : roundFor(metric, tx.series[m][k] as number)], runId: run.id })),
      });
      const ca = multi ? catColor(t, i) : catColor(t, 0), cb = multi ? catColor(t, i) : catColor(t, 1);
      series.push(mk(A.data!, r.a, multi ? `${l} · A` : `A · ${nameA}`, ca, false));
      series.push(mk(B.data!, r.b, multi ? `${l} · B` : `B · ${nameB}`, cb, multi));
    });
    return {
      grid: { left: 56, right: 16, top: 12, bottom: 30 },
      tooltip: { ...tooltipBase(t), trigger: "axis", valueFormatter: (v: number) => fmt(metric, v) },
      xAxis: { type: "time", ...axisBase(t), splitLine: { show: false } },
      yAxis: { type: "value", ...axisBase(t), axisLine: { show: false }, axisLabel: { color: t.text2, formatter: (v: number) => fmt(metric, v) } },
      series,
    };
  }, [rows, chartRows.join("|"), multi, metric, A.data, B.data, t]);  // eslint-disable-line react-hooks/exhaustive-deps

  const pending = (A.data?.pending ?? 0) + (B.data?.pending ?? 0);
  const err = A.data?.fetchErrors[0] ?? B.data?.fetchErrors[0];
  const sel = (value: string, onChange: (v: string) => void, ph: string, label: string) => (
    <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={label} style={{ maxWidth: 360 }}>
      <option value="">{ph}</option>
      {(opts?.tests ?? []).map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}
    </select>
  );
  return (
    <>
      <div className="filters">
        {sel(scnA, (v) => setFilters({ scn: v }), "Select scenario A…", "Scenario A")}
        <span className="sub">vs</span>
        {sel(scnB, (v) => setTrend({ scnB: v }), "Select scenario B…", "Scenario B")}
        <select value={tr.runs} onChange={(e) => setTrend({ runs: +e.target.value })} aria-label="Number of runs">
          {[10, 20, 40, 80, 120].map((n) => <option key={n} value={n}>Last {n} runs</option>)}
        </select>
        <MetricPick value={metric} onChange={(v) => setTrend({ metric: v })} />
      </div>
      {!scnA || !scnB ? <Empty>Pick scenario A and scenario B above. Transactions with the same name in both are compared.</Empty>
        : scnA === scnB ? <Empty>A and B are the same test. Pick a different scenario for B.</Empty>
        : A.error || B.error ? <Empty>{String(A.error ?? B.error)}</Empty>
        : !A.data || !B.data ? <Empty>Loading…</Empty> : (
          <>
            {pending > 0 && (
              <div className="banner" role="status">
                Loading transaction data from BlazeMeter, {A.data.runs.length} of {A.data.total} runs for A and {B.data.runs.length} of {B.data.total} for B. The comparison updates as runs arrive.
                {err && <> BlazeMeter returned: {err} <button className="tv" onClick={() => { A.refetch(); B.refetch(); }}>Retry</button></>}
              </div>
            )}
            {!rows.length ? <Empty>{pending ? "Waiting for the first runs…" : "No transaction names are in both tests (or one of them has no finished runs with results in this period)."}</Empty> : (
              <>
                <Card title={`${METRIC_LABEL[metric]} · A vs B`} sub={`A: ${nameA} (${A.data.runs.length} runs) · B: ${nameB} (${B.data.runs.length} runs) · ${rows.length} transactions in both${onlyA || onlyB ? ` · ${onlyA} only in A, ${onlyB} only in B` : ""} · click a point to open that run`}>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 6 }}>
                    {multi ? chartRows.map((l, i) => <span key={l} className="chip on"><i style={{ display: "inline-block", width: 10, height: 10, borderRadius: 3, background: catColor(t, i), marginRight: 6 }} />{l}</span>) : (
                      <>
                        <span className="chip on"><i style={{ display: "inline-block", width: 14, borderTop: `2px solid ${catColor(t, 0)}`, marginRight: 6, verticalAlign: "middle" }} />A · {nameA}</span>
                        <span className="chip on"><i style={{ display: "inline-block", width: 14, borderTop: `2px solid ${catColor(t, 1)}`, marginRight: 6, verticalAlign: "middle" }} />B · {nameB}</span>
                      </>
                    )}
                    {multi && <span className="sub">solid line = A, dashed line = B</span>}
                    {chartRows.length > 8 && <span className="sub">{chartRows.length} plotted · the first 8 have their own colour, the rest are grey</span>}
                  </div>
                  {chartRows.length ? <Chart option={option} height={320} label={`${METRIC_LABEL[metric]} of A and B across runs`}
                    onClick={(p) => { const id = (p as unknown as { data?: { runId?: number } }).data?.runId; if (id) openRun(id); }} /> : <Empty>Tick transactions below to plot them.</Empty>}
                </Card>
                <div style={{ height: 14 }} />
                <Card title="Transactions in both" sub="B vs A compares the typical value (median) of each test's loaded runs, so a single odd run does not decide it"
                  right={<span style={{ display: "inline-flex", gap: 8, alignItems: "center" }}><button className="tv" onClick={() => setPicked(shown.map((r) => r.label))}>Select all</button><button className="tv" onClick={() => setPicked([])}>Clear all</button><input type="search" placeholder="Filter transactions…" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 220 }} /></span>}>
                  <div className="tw">
                    <table className="t">
                      <thead><tr><th /><th>Transaction</th><th className="num">A latest</th><th className="num">B latest</th><th className="num">A typical</th><th className="num">B typical</th><th className="num">B vs A</th><th>A trend</th><th>B trend</th></tr></thead>
                      <tbody>
                        {shown.map((r) => (
                          <tr key={r.label}>
                            <td><input type="checkbox" checked={chartRows.includes(r.label)} onChange={() => toggle(r.label)} aria-label={`Plot ${r.label}`} /></td>
                            <td className="wr" title={r.label}><b>{r.overall ? "ALL (whole test)" : r.label}</b></td>
                            <td className="num">{fmt(metric, r.la)}</td><td className="num">{fmt(metric, r.lb)}</td>
                            <td className="num">{fmt(metric, r.ma)}</td><td className="num">{fmt(metric, r.mb)}</td>
                            <td className="num"><Delta cur={r.mb} prev={r.ma} goodWhen={goodWhen(metric)} />{r.diff == null && dash}</td>
                            <td><Sparkline values={r.a.series[m]} color={catColor(t, 0)} w={110} /></td>
                            <td><Sparkline values={r.b.series[m]} color={catColor(t, 1)} w={110} /></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </Card>
              </>
            )}
          </>
        )}
    </>
  );
}

/* ------------------------------------------------------------------ one transaction through every test that has it */
function AcrossView() {
  const tr = useStore((s) => s.trend);
  const setTrend = useStore((s) => s.setTrend);
  const openRun = useStore((s) => s.openRun);
  const sla = useStore((s) => s.filters.sla);
  const t = useTokens();
  const [draft, setDraft] = useState(tr.label);
  const metric = tr.metric === "max" || METRICS.includes(tr.metric as never) ? tr.metric : "p90";
  const { data, isLoading, isFetching, error, refetch } = useTxAcross(tr.label, true);
  const limit = slaFor(metric, sla);
  const tests = useMemo(() => [...(data?.tests ?? [])].sort((a, b) => a.test.localeCompare(b.test)), [data]);  // colour follows the name
  const key = (a: TxAcross["tests"][number]) => metric as keyof typeof a.points[number];

  const option = useMemo(() => ({
    grid: { left: 56, right: 16, top: 12, bottom: 30 },
    tooltip: { ...tooltipBase(t), trigger: "axis", valueFormatter: (v: number) => fmt(metric, v) },
    xAxis: { type: "time", ...axisBase(t), splitLine: { show: false } },
    yAxis: { type: "value", ...axisBase(t), axisLine: { show: false }, axisLabel: { color: t.text2, formatter: (v: number) => fmt(metric, v) } },
    series: tests.map((x, i) => ({
      name: x.test, type: "line", connectNulls: true, smooth: 0.15, showSymbol: true, symbolSize: 6, lineStyle: { width: 2 }, itemStyle: { color: catColor(t, i), borderColor: t.surf, borderWidth: 2 },
      data: x.points.map((p) => ({ value: [p.created, roundFor(metric, p[key(x)] as number | null)], runId: p.id })),
      ...(i === 0 && limit && !higherIsBetter(metric) ? { markLine: { silent: true, symbol: "none", lineStyle: { color: t.crit, type: "dashed", width: 1.5 }, label: { formatter: "SLA", color: t.crit }, data: [{ yAxis: limit }] } } : {}),
    })),
  }), [tests, metric, limit, t]);  // eslint-disable-line react-hooks/exhaustive-deps

  const submit = () => setTrend({ label: draft.trim() });
  return (
    <>
      <form className="filters" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <input type="search" placeholder="Transaction name, exactly as in BlazeMeter (e.g. POST /login)" value={draft} onChange={(e) => setDraft(e.target.value)} style={{ width: 380 }} aria-label="Transaction name" />
        <button className="btn pri" type="submit" disabled={!draft.trim()}>Show</button>
        <MetricPick value={metric} onChange={(m) => setTrend({ metric: m })} />
      </form>
      {!tr.label ? <Empty>Type a transaction name, or press "Across tests →" on a row in the Transaction trend table.</Empty>
        : error ? <Empty>{String(error)}</Empty> : isLoading || !data ? <Empty>Loading…</Empty> : (
          <>
            {data.pending > 0 && (
              <div className="banner" role="status">
                Loading transaction data from BlazeMeter, {data.total - data.pending} of {data.total} runs done.
                {data.fetchErrors.length > 0 && <> BlazeMeter returned: {data.fetchErrors[0]} <button className="tv" disabled={isFetching} onClick={() => refetch()}>Retry</button></>}
              </div>
            )}
            {!data.tests.length ? <Empty>{data.pending ? "Waiting for the first runs…" : `"${data.label}" was not found in the ${data.testsChecked} busiest test${data.testsChecked === 1 ? "" : "s"} of this period. Names must match exactly.`}</Empty> : (
              <>
                <Card title={`${METRIC_LABEL[metric]} of ${data.label}`} sub={`In ${data.tests.length} of the ${data.testsChecked} busiest tests · newest 12 runs of each · click a point to open that run`}>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 6 }}>
                    {tests.map((x, i) => <span key={x.scnKey} className="chip on"><i style={{ display: "inline-block", width: 10, height: 10, borderRadius: 3, background: catColor(t, i), marginRight: 6 }} />{x.test}</span>)}
                  </div>
                  <Chart option={option} height={320} label={`${METRIC_LABEL[metric]} of ${data.label} per test`}
                    onClick={(p) => { const id = (p as unknown as { data?: { runId?: number } }).data?.runId; if (id) openRun(id); }} />
                </Card>
                <div style={{ height: 14 }} />
                <Card title="By test" sub="Change compares the first and second half of the loaded runs">
                  <div className="tw">
                    <table className="t">
                      <thead><tr><th>Test</th><th>Project</th><th className="num">Runs</th><th className="num">Latest {METRIC_LABEL[metric]}</th><th className="num">Change</th><th>Trend</th></tr></thead>
                      <tbody>
                        {tests.map((x, i) => {
                          const v = x.points.map((p) => p[key(x)] as number | null);
                          const [a, b] = half(v);
                          return (
                            <tr key={x.scnKey}>
                              <td className="wr"><i style={{ display: "inline-block", width: 9, height: 9, borderRadius: 3, background: catColor(t, i), marginRight: 7 }} /><b>{x.test}</b></td><td className="wr">{x.project}</td>
                              <td className="num">{x.points.length}</td><td className="num">{fmt(metric, [...v].reverse().find((n) => n != null))}</td>
                              <td className="num"><Delta cur={b} prev={a} goodWhen={goodWhen(metric)} />{a == null && dash}</td>
                              <td><Sparkline values={v} color={catColor(t, i)} w={140} /></td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </Card>
              </>
            )}
          </>
        )}
    </>
  );
}

export default function Trends() {
  const mode = useStore((s) => s.trend.mode);
  const setTrend = useStore((s) => s.setTrend);
  return (
    <>
      <div className="filters">
        <Segmented value={mode} onChange={(m) => setTrend({ mode: m })} options={[{ v: "groups", l: "Scenario & group trend" }, { v: "transactions", l: "Transaction trend" }, { v: "across", l: "One transaction across tests" }, { v: "load", l: "Response vs load" }, { v: "vs", l: "Compare scenarios" }, { v: "report", l: "Trend report" }]} />
      </div>
      {mode === "groups" ? <GroupsView /> : mode === "transactions" ? <TransactionsView /> : mode === "across" ? <AcrossView /> : mode === "vs" ? <CompareScenariosView /> : mode === "report" ? <TrendReportView /> : <LoadCurveView />}
    </>
  );
}
