import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useOptions, useTrendReport } from "../../hooks";
import { useStore } from "../../store";
import { api, tzMinutes } from "../../api";
import { Card, Empty, Segmented, StatusPill, useOutside } from "../../components/ui";
import Chart from "../../charts/Chart";
import { axisBase, catColor, tooltipBase, useTokens } from "../../charts/theme";
import { FLOOR, THRESHOLD, higherIsBetter } from "../../analysis";
import { fmtDateTime, fmtDur, fmtInt, fmtMetric, METRIC_LABEL } from "../../format";
import type { Run, TrendReport } from "../../types";

const METRICS = ["avg", "p90", "p95", "p99", "max", "err", "tput"];
const GRAPHS = [
  { v: "trend", l: "Trend over runs" }, { v: "runs", l: "Run vs run" }, { v: "delta", l: "Change vs baseline" },
  { v: "heat", l: "Heatmap vs baseline" }, { v: "pct", l: "Percentile profile" }, { v: "load", l: "Load & errors" },
] as const;
type Graph = (typeof GRAPHS)[number]["v"];
const short = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const usable = (r: Run) => r.hits > 0 && r.status !== "running";
const pct = (v: number | null | undefined, base: number | null | undefined) => (v == null || base == null || base === 0 ? null : ((v - base) / Math.abs(base)) * 100);
/** -1 clearly better, 0 about the same, 1 worse, 2 much worse; same noise rules as the Regressions tab */
function level(v: number | null, base: number | null, m: string): number | null {
  const d = pct(v, base);
  if (d == null || v == null || base == null) return null;
  if (Math.abs(d) < THRESHOLD || Math.abs(v - base) < (FLOOR[m] ?? 0)) return 0;
  const worse = higherIsBetter(m) ? d < 0 : d > 0;
  return worse ? (Math.abs(d) >= 50 ? 2 : 1) : -1;
}

function useRunList(scn: string) {
  const f = useStore((s) => s.filters);
  const ff = { ...f, scn };
  return useQuery({ queryKey: ["rpick", ff], queryFn: () => api.runs(ff, "created", true, 200, 0), enabled: !!scn, staleTime: 30_000 });
}

function TxPick({ all, chosen, onChange }: { all: TrendReport["transactions"]; chosen: string[]; onChange: (l: string[]) => void }) {
  const t = useTokens();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const ref = useOutside<HTMLDivElement>(open, () => setOpen(false));
  const shown = all.filter((x) => !q || x.label.toLowerCase().includes(q.toLowerCase()));
  const toggle = (l: string) => onChange(chosen.includes(l) ? chosen.filter((x) => x !== l) : [...chosen, l]);
  return (
    <div className="pick" ref={ref}>
      <button className="btn" style={{ minWidth: 240, textAlign: "left" }} onClick={() => setOpen(!open)} aria-expanded={open}>
        {chosen.length ? `${chosen.length} transaction${chosen.length === 1 ? "" : "s"} selected` : "Select transactions…"} ▾
      </button>
      <div className="pop" hidden={!open} style={{ width: 460 }}>
        <input type="search" placeholder={`Search ${all.length} transactions…`} value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="acts">
          <button onClick={() => onChange([...new Set([...chosen, ...shown.map((x) => x.label)])])}>Select {q ? "shown" : "all"}</button>
          <button onClick={() => onChange([])}>Clear all</button>
        </div>
        <div className="lst">
          {shown.map((x) => (
            <label key={x.label} title={x.label}>
              <input type="checkbox" checked={chosen.includes(x.label)} onChange={() => toggle(x.label)} />
              <i style={{ width: 9, height: 9, borderRadius: "50%", flex: "none", background: catColor(t, all.indexOf(x)) }} />
              <span style={{ overflowWrap: "anywhere" }}>{x.overall ? "ALL (whole test)" : x.label}</span>
            </label>
          ))}
          {!shown.length && <div className="empty">No transaction matches.</div>}
        </div>
      </div>
    </div>
  );
}

export default function TrendReportView() {
  const tr = useStore((s) => s.trend);
  const setTrend = useStore((s) => s.setTrend);
  const scnA = useStore((s) => s.filters.scn);
  const setFilters = useStore((s) => s.setFilters);
  const openRun = useStore((s) => s.openRun);
  const { data: opts } = useOptions();
  const t = useTokens();
  const tz = tzMinutes();
  const scnB = tr.scnB ?? "";
  const rids = tr.rids ?? [];
  const metric = METRICS.includes(tr.metric) ? tr.metric : "p90";
  const [graph, setGraph] = useState<Graph>("trend");
  const [sel, setSel] = useState<string[]>([]);
  const [baseId, setBaseId] = useState(0);
  const [cmpId, setCmpId] = useState(0);
  const [open, setOpen] = useState(false);
  const [rq, setRq] = useState("");
  const pickRef = useOutside<HTMLDivElement>(open, () => setOpen(false));
  const LA = useRunList(scnA), LB = useRunList(scnB);
  const rep = useTrendReport(rids);
  const data = rep.data;

  const options = useMemo(() => {
    const items = [...(LA.data?.items ?? []), ...(scnB && scnB !== scnA ? LB.data?.items ?? [] : [])].filter(usable);
    return items.sort((a, b) => b.created - a.created);
  }, [LA.data, LB.data, scnA, scnB]);
  const both = !!scnA && !!scnB && scnA !== scnB;
  const setIds = (ids: number[]) => setTrend({ rids: ids });
  const shownOpts = options.filter((r) => !rq || `${r.name} ${r.testName}`.toLowerCase().includes(rq.toLowerCase()));

  // ---- derived report data
  const runs = data?.runs ?? [];
  const labels = useMemo(() => runs.map((r) => (runs.filter((x) => x.name === r.name).length > 1 ? `${short(r.name, 20)} #${r.id}` : short(r.name, 24))), [runs]);
  const bi = Math.max(0, runs.findIndex((r) => r.id === baseId));
  const ci = runs.findIndex((r) => r.id === cmpId) >= 0 ? runs.findIndex((r) => r.id === cmpId) : runs.length - 1;
  const m = metric as keyof TrendReport["transactions"][number]["series"];
  const tx = data?.transactions ?? [];
  const get = (x: TrendReport["transactions"][number], i: number) => x.series[m][i] ?? null;
  const byLabel = useMemo(() => new Map(tx.map((x) => [x.label, x])), [tx]);
  const chosen = sel.map((l) => byLabel.get(l)).filter((x): x is NonNullable<typeof x> => !!x);
  const body = tx.filter((x) => !x.overall);
  const lastVal = (x: (typeof tx)[number]) => [...x.series[m]].reverse().find((v) => v != null) ?? 0;
  const dev = (x: (typeof tx)[number], i: number) => pct(get(x, i), get(x, bi));
  const topSlow = [...body].sort((a, b) => lastVal(b) - lastVal(a)).slice(0, 10);
  const topDelta = [...body].sort((a, b) => Math.abs(dev(b, ci) ?? 0) - Math.abs(dev(a, ci) ?? 0)).slice(0, 15);
  const topHeat = [...body].sort((a, b) => Math.max(...runs.map((_, i) => Math.abs(dev(b, i) ?? 0))) - Math.max(...runs.map((_, i) => Math.abs(dev(a, i) ?? 0)))).slice(0, 30);
  const whole = tx.find((x) => x.overall);
  const fallbackNote = (what: string) => (chosen.length ? null : <p className="sub" style={{ margin: "0 0 6px" }}>{what} Pick transactions in the list above to choose your own.</p>);

  const lineOption = (series: { name: string; color: string; data: (number | null)[]; dashed?: boolean }[], fmtv: (v: number | null) => string) => ({
    grid: { left: 60, right: 20, top: 16, bottom: 122 },
    legend: { bottom: 0, textStyle: { color: t.text2 }, itemWidth: 16, itemHeight: 8, type: "scroll" },
    tooltip: {
      ...tooltipBase(t), trigger: "axis",
      formatter: (ps: { dataIndex: number; seriesName: string; color: string; value: number | null }[]) => {
        if (!ps.length) return "";
        const r = runs[ps[0].dataIndex];
        return `<b>${esc(r.name)}</b><br/><span style="opacity:.75">${esc(fmtDateTime(r.created, tz))} · #${r.id}${ps[0].dataIndex === bi ? " · baseline" : ""}</span><br/>` +
          ps.map((p) => `<span style="color:${p.color}">● ${esc(p.seriesName)} : <b>${fmtv(p.value)}</b></span>`).join("<br/>");
      },
    },
    xAxis: { type: "category", data: labels, ...axisBase(t), splitLine: { show: true, lineStyle: { type: "dashed", opacity: 0.25 } }, axisLabel: { color: t.text2, rotate: 35, fontSize: 10.5, interval: 0 } },
    yAxis: { type: "value", ...axisBase(t), axisLine: { show: false }, axisLabel: { color: t.text2, formatter: (v: number) => fmtv(v) } },
    series: series.map((s) => ({
      name: s.name, type: "line", connectNulls: true, smooth: 0.2, showSymbol: true, symbolSize: 7, lineStyle: { width: 2, color: s.color, type: s.dashed ? "dashed" : "solid" },
      itemStyle: { color: s.color, borderColor: t.surf, borderWidth: 2 }, data: s.data,
    })),
  });
  const fm = (v: number | null) => fmtMetric(metric, v);
  const onRunClick = (p: { dataIndex?: number }) => { if (p.dataIndex != null && runs[p.dataIndex]) openRun(runs[p.dataIndex].id); };

  const charts = (() => {
    if (!data || !runs.length) return null;
    if (graph === "trend") {
      const rows = chosen.length ? chosen : whole ? [whole] : [];
      return (<>
        {fallbackNote("Showing the whole test.")}
        {rows.length ? <Chart option={lineOption(rows.map((x) => ({ name: `${x.overall ? "ALL (whole test)" : x.label} · ${METRIC_LABEL[metric]}`, color: catColor(t, tx.indexOf(x)), data: runs.map((_, i) => get(x, i)) })), fm)} height={450} label="Metric per run" onClick={onRunClick} /> : <Empty>Pick transactions above.</Empty>}
      </>);
    }
    if (graph === "pct") {
      const x = chosen[0] ?? whole;
      if (!x) return <Empty>Pick a transaction above.</Empty>;
      const keys = ["avg", "p90", "p95", "p99", "max"] as const;
      return (<>
        <p className="sub" style={{ margin: "0 0 6px" }}>{x.overall ? "Whole test" : x.label}: how far the slow tail sits from the average, run by run.{chosen.length > 1 ? " Showing the first transaction picked." : ""}</p>
        <Chart option={lineOption(keys.map((k, i) => ({ name: METRIC_LABEL[k], color: catColor(t, i), data: runs.map((_, j) => x.series[k][j] ?? null) })), (v) => fmtMetric("p90", v))} height={450} label="Percentiles per run" onClick={onRunClick} />
      </>);
    }
    if (graph === "runs") {
      const rows = chosen.length ? chosen : topSlow;
      const option = {
        grid: { left: 60, right: 20, top: 16, bottom: 150 },
        legend: { bottom: 0, type: "scroll", textStyle: { color: t.text2 }, itemWidth: 12, itemHeight: 10 },
        tooltip: { ...tooltipBase(t), trigger: "axis", axisPointer: { type: "shadow" }, valueFormatter: (v: number) => fm(v) },
        xAxis: { type: "category", data: rows.map((x) => short(x.overall ? "ALL (whole test)" : x.label, 30)), ...axisBase(t), splitLine: { show: false }, axisLabel: { color: t.text2, rotate: 35, fontSize: 10.5, interval: 0 } },
        yAxis: { type: "value", ...axisBase(t), axisLine: { show: false }, axisLabel: { color: t.text2, formatter: (v: number) => fm(v) } },
        series: runs.map((_, i) => ({ name: labels[i] + (i === bi ? " (baseline)" : ""), type: "bar", barMaxWidth: 16, itemStyle: { color: catColor(t, i), borderRadius: [3, 3, 0, 0] }, data: rows.map((x) => get(x, i)) })),
      };
      return (<>{fallbackNote(`Showing the ${topSlow.length} slowest transactions of the newest run.`)}{runs.length > 8 && <p className="sub" style={{ margin: "0 0 6px" }}>The first 8 runs have their own colour, the rest are grey.</p>}<Chart option={option} height={470} label="Metric by transaction, one bar per run" /></>);
    }
    if (graph === "delta") {
      const rows = (chosen.length ? chosen : topDelta).map((x) => ({ x, d: dev(x, ci), l: level(get(x, ci), get(x, bi), metric) })).filter((r) => r.d != null);
      const option = {
        grid: { left: 230, right: 36, top: 12, bottom: 28 },
        tooltip: { ...tooltipBase(t), trigger: "axis", axisPointer: { type: "shadow" }, formatter: (ps: { dataIndex: number }[]) => {
          const r = rows[ps[0].dataIndex]; return `<b>${esc(r.x.label)}</b><br/>baseline ${fm(get(r.x, bi))} → ${fm(get(r.x, ci))}<br/><b>${r.d! > 0 ? "+" : ""}${r.d!.toFixed(1)}%</b>`;
        } },
        xAxis: { type: "value", ...axisBase(t), axisLabel: { color: t.text2, formatter: (v: number) => `${v > 0 ? "+" : ""}${v}%` } },
        yAxis: { type: "category", inverse: true, data: rows.map((r) => short(r.x.label, 34)), ...axisBase(t), splitLine: { show: false }, axisLabel: { color: t.text2, fontSize: 11 } },
        series: [{ type: "bar", barMaxWidth: 14, data: rows.map((r) => ({ value: +r.d!.toFixed(1), itemStyle: { color: r.l === 0 ? t.sx : r.l! > 0 ? (r.l === 2 ? t.crit : t.warn) : t.cat[0], borderRadius: 3 } })),
          markLine: { silent: true, symbol: "none", lineStyle: { color: t.axis, type: "dashed" }, label: { color: t.text2, formatter: "{c}%" }, data: [{ xAxis: -THRESHOLD }, { xAxis: THRESHOLD }] } }],
      };
      return (<>
        <div className="filters"><span className="sub">Compare</span>
          <select value={runs[ci]?.id} onChange={(e) => setCmpId(+e.target.value)} aria-label="Run to compare">{runs.map((r, i) => <option key={r.id} value={r.id}>{labels[i]}</option>)}</select>
          <span className="sub">against the baseline {labels[bi]} · grey = within {THRESHOLD}% or below the noise floor, amber/red = worse, blue = better</span></div>
        {fallbackNote(`Showing the ${topDelta.length} transactions that moved most.`)}
        {rows.length ? <Chart option={option} height={Math.max(220, rows.length * 28 + 60)} label="Change against baseline per transaction" /> : <Empty>Nothing to compare: pick a run other than the baseline.</Empty>}
      </>);
    }
    if (graph === "heat") {
      const rows = chosen.length ? chosen : topHeat;
      const cells: number[][] = [];
      rows.forEach((x, y) => runs.forEach((_, i) => { const l = level(get(x, i), get(x, bi), metric); if (l != null) cells.push([i, y, l]); }));
      const option = {
        grid: { left: 230, right: 16, top: 8, bottom: 140 },
        tooltip: { ...tooltipBase(t), position: "top", formatter: (p: { value: number[] }) => {
          const [xi, yi] = p.value, x = rows[yi], d = dev(x, xi);
          return `<b>${esc(x.label)}</b><br/>${esc(runs[xi].name)}<br/>${METRIC_LABEL[metric]}: <b>${fm(get(x, xi))}</b>${xi === bi ? " (baseline)" : d == null ? "" : ` · ${d > 0 ? "+" : ""}${d.toFixed(1)}% vs baseline`}`;
        } },
        xAxis: { type: "category", data: labels, ...axisBase(t), splitLine: { show: false }, axisLabel: { color: t.text2, rotate: 35, fontSize: 10.5, interval: 0 } },
        yAxis: { type: "category", inverse: true, data: rows.map((x) => short(x.label, 34)), ...axisBase(t), splitLine: { show: false }, axisLabel: { color: t.text2, fontSize: 11 } },
        visualMap: { type: "piecewise", orient: "horizontal", left: "center", bottom: 0, itemWidth: 14, itemHeight: 12, textStyle: { color: t.text2 }, dimension: 2,
          pieces: [{ value: -1, label: "better", color: t.cat[0] }, { value: 0, label: "about the same", color: t.grid }, { value: 1, label: "worse", color: t.warn }, { value: 2, label: "much worse (50%+)", color: t.crit }] },
        series: [{ type: "heatmap", data: cells, itemStyle: { borderColor: t.surf, borderWidth: 2, borderRadius: 3 } }],
      };
      return (<>{fallbackNote(`Showing the ${topHeat.length} transactions that moved most.`)}<Chart option={option} height={Math.max(260, rows.length * 24 + 190)} label="Every transaction against every run, coloured by distance from the baseline run" onClick={(p) => { const v = (p as unknown as { value?: number[] }).value; if (v) openRun(runs[v[0]].id); }} /></>);
    }
    // load & errors: one chart per measure, because they have different units
    const small = (title: string, vals: (number | null)[], fmtv: (v: number | null) => string, bar?: boolean) => (
      <Card title={title} key={title}>
        <Chart height={200} label={title} onClick={onRunClick} option={{
          grid: { left: 56, right: 12, top: 10, bottom: 70 },
          tooltip: { ...tooltipBase(t), trigger: "axis", valueFormatter: (v: number) => fmtv(v) },
          xAxis: { type: "category", data: labels, ...axisBase(t), splitLine: { show: false }, axisLabel: { color: t.text2, rotate: 35, fontSize: 10, interval: 0 } },
          yAxis: { type: "value", ...axisBase(t), axisLine: { show: false }, axisLabel: { color: t.text2, formatter: (v: number) => fmtv(v) } },
          series: [bar ? { type: "bar", barMaxWidth: 16, data: vals, itemStyle: { color: t.sx, borderRadius: [3, 3, 0, 0] } }
            : { type: "line", smooth: 0.2, connectNulls: true, symbolSize: 7, data: vals, lineStyle: { width: 2, color: catColor(t, 0) }, itemStyle: { color: catColor(t, 0), borderColor: t.surf, borderWidth: 2 } }],
        }} />
      </Card>
    );
    return (
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(420px,1fr))", gap: 14 }}>
        {small("Virtual users per run", runs.map((r) => r.users), (v) => fmtInt(v), true)}
        {small("Throughput per run", runs.map((r) => r.tput), (v) => fmtMetric("tput", v))}
        {small("Error % per run", runs.map((r) => r.errPct), (v) => fmtMetric("err", v))}
        {small("Whole-test p90 per run", runs.map((r) => r.p90), (v) => fmtMetric("p90", v))}
      </div>
    );
  })();

  const tableRows = chosen.length ? chosen : [...(whole ? [whole] : []), ...body.slice(0, 60)];
  const exportCsv = () => {
    const q = (s: string | number | null) => `"${String(s ?? "").replace(/"/g, '""')}"`;
    const head = ["Transaction", ...runs.flatMap((_, i) => [`${labels[i]} ${METRIC_LABEL[metric]}`, `${labels[i]} change vs baseline %`])];
    const lines = [head, ...tx.map((x) => [x.label, ...runs.flatMap((_, i) => [get(x, i), i === bi ? "" : dev(x, i) == null ? "" : +dev(x, i)!.toFixed(1)])])];
    const url = URL.createObjectURL(new Blob([lines.map((l) => l.map(q).join(",")).join("\n")], { type: "text/csv" }));
    const a = document.createElement("a"); a.href = url; a.download = `trend-report-${metric}.csv`; a.click(); URL.revokeObjectURL(url);
  };
  const testsOpt = opts?.tests ?? [];
  const selTest = (value: string, onChange: (v: string) => void, ph: string, label: string) => (
    <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={label} style={{ maxWidth: 320 }}>
      <option value="">{ph}</option>{testsOpt.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}
    </select>
  );

  return (
    <>
      <div className="filters">
        {selTest(scnA, (v) => { setFilters({ scn: v }); setIds([]); }, "Select scenario…", "Scenario")}
        {selTest(scnB, (v) => { setTrend({ scnB: v }); }, "Add runs from another scenario…", "Second scenario")}
        <div className="pick" ref={pickRef}>
          <button className="btn" onClick={() => setOpen(!open)} aria-expanded={open} disabled={!scnA && !scnB}>{rids.length ? `${rids.length} run${rids.length === 1 ? "" : "s"} selected` : "Select runs…"} ▾</button>
          <div className="pop" hidden={!open} style={{ width: 520 }}>
            <input type="search" placeholder="Search runs…" value={rq} onChange={(e) => setRq(e.target.value)} />
            <div className="acts">
              <span style={{ display: "inline-flex", gap: 10 }}>
                <button onClick={() => setIds(options.slice(0, 5).map((r) => r.id))}>Newest 5</button>
                <button onClick={() => setIds(options.slice(0, 10).map((r) => r.id))}>Newest 10</button>
                <button onClick={() => setIds([...new Set([...rids, ...shownOpts.map((r) => r.id)])].slice(0, 30))}>Select {rq ? "shown" : "all"} (max 30)</button>
              </span>
              <button onClick={() => setIds([])}>Clear all</button>
            </div>
            <div className="lst">
              {shownOpts.map((r) => (
                <label key={r.id} title={r.name}>
                  <input type="checkbox" checked={rids.includes(r.id)} onChange={() => setIds(rids.includes(r.id) ? rids.filter((x) => x !== r.id) : [...rids, r.id].slice(0, 30))} />
                  <span style={{ overflowWrap: "anywhere" }}>{r.name}{both ? <span className="sub"> · {short(r.testName, 24)}</span> : null}</span>
                  <span className="n">{fmtDateTime(r.created, tz).replace(/ \d{4},/, "")}</span>
                </label>
              ))}
              {!shownOpts.length && <div className="empty">{scnA || scnB ? "No finished runs with results here." : "Pick a scenario first."}</div>}
            </div>
          </div>
        </div>
        <select value={metric} onChange={(e) => setTrend({ metric: e.target.value })} aria-label="Metric">{METRICS.map((k) => <option key={k} value={k}>{METRIC_LABEL[k]}</option>)}</select>
        {runs.length > 1 && <><span className="sub">Baseline</span>
          <select value={runs[bi]?.id} onChange={(e) => setBaseId(+e.target.value)} aria-label="Baseline run">{runs.map((r, i) => <option key={r.id} value={r.id}>{labels[i]}</option>)}</select></>}
      </div>
      {rids.length < 2 ? <Empty>Pick a scenario (and optionally a second one), then select two or more runs. The report compares their transactions, load and errors, and can use any run as the baseline.</Empty>
        : rep.error ? <Empty>{String(rep.error)}</Empty> : !data ? <Empty>Loading…</Empty> : (
          <>
            {data.pending > 0 && (
              <div className="banner" role="status">
                Loading transaction data from BlazeMeter, {data.runs.length} of {data.total} runs done. The report updates as runs arrive.
                {data.fetchErrors.length > 0 && <> BlazeMeter returned: {data.fetchErrors[0]} <button className="tv" onClick={() => rep.refetch()}>Retry</button></>}
              </div>
            )}
            {data.skipped.length > 0 && <div className="banner" role="status">{data.skipped.length} selected run{data.skipped.length === 1 ? " has" : "s have"} no result data from BlazeMeter and {data.skipped.length === 1 ? "is" : "are"} left out: {data.skipped.slice(0, 3).map((r) => r.name).join(", ")}{data.skipped.length > 3 ? "…" : ""}.</div>}
            {runs.length < 2 ? <Empty>{data.pending ? "Waiting for the first runs…" : "Fewer than two of the selected runs have result data."}</Empty> : (
              <>
                <Card title="Runs in this report" sub={`Oldest to newest · baseline: ${labels[bi]} · click a row to open the run`}>
                  <div className="tw"><table className="t">
                    <thead><tr><th>Run</th><th>Test</th><th>Started</th><th>Status</th><th className="num">Users</th><th className="num">Duration</th><th className="num">Hits</th><th className="num">Error %</th><th className="num">Throughput</th><th className="num">p90</th></tr></thead>
                    <tbody>{runs.map((r, i) => (
                      <tr key={r.id} className="r" onClick={() => openRun(r.id)}>
                        <td className="wr"><i style={{ display: "inline-block", width: 9, height: 9, borderRadius: 3, background: catColor(t, i), marginRight: 7 }} /><b>{r.name}</b>{i === bi && <span className="tag n" style={{ marginLeft: 6 }}>baseline</span>}<br /><span className="sub">#{r.id}</span></td>
                        <td className="wr">{r.testName}</td><td>{fmtDateTime(r.created, tz)}</td>
                        <td><StatusPill status={r.status as never} />{r.breach && <> <span className="tag">SLA</span></>}</td>
                        <td className="num">{fmtInt(r.users)}</td><td className="num">{fmtDur(r.duration)}</td><td className="num">{fmtInt(r.hits)}</td>
                        <td className="num">{fmtMetric("err", r.errPct)}</td><td className="num">{fmtMetric("tput", r.tput)}</td><td className="num">{fmtMetric("p90", r.p90)}</td>
                      </tr>))}</tbody>
                  </table></div>
                </Card>
                <div style={{ height: 14 }} />
                <Card title={`${METRIC_LABEL[metric]} · ${GRAPHS.find((g) => g.v === graph)!.l}`} sub="Choose a graph type and the transactions to draw. Click a point or bar group to open that run."
                  right={<TxPick all={tx} chosen={sel} onChange={setSel} />}>
                  <div className="filters" style={{ marginTop: 0 }}><Segmented value={graph} onChange={(g) => setGraph(g as Graph)} options={GRAPHS.map((g) => ({ v: g.v, l: g.l }))} /></div>
                  {charts}
                </Card>
                <div style={{ height: 14 }} />
                <Card title={`${METRIC_LABEL[metric]} per transaction and run`} sub={`Percentages compare each run with the baseline (${labels[bi]}); coloured when 15% or more and beyond the noise floor · ${chosen.length ? "the transactions you picked" : "the whole test and the 60 busiest transactions"}${data.totalTransactions > tx.length ? "" : ""}`}
                  right={<button className="btn" onClick={exportCsv}>Download CSV</button>}>
                  <div className="tw"><table className="t">
                    <thead><tr><th>Transaction</th>{runs.map((r, i) => <th key={r.id} className="num" title={r.name}>{labels[i]}{i === bi ? " ★" : ""}</th>)}</tr></thead>
                    <tbody>{tableRows.map((x) => (
                      <tr key={x.label}>
                        <td className="wr" title={x.label}><b>{x.overall ? "ALL (whole test)" : x.label}</b></td>
                        {runs.map((_, i) => {
                          const d = dev(x, i), l = level(get(x, i), get(x, bi), metric);
                          return <td key={i} className="num">{fm(get(x, i))}{i !== bi && d != null && <div style={{ fontSize: 11, color: l === 0 || l == null ? "var(--text2)" : l > 0 ? "var(--crit)" : "var(--good)" }}>{d > 0 ? "+" : ""}{d.toFixed(0)}%</div>}</td>;
                        })}
                      </tr>))}</tbody>
                  </table></div>
                </Card>
              </>
            )}
          </>
        )}
    </>
  );
}
