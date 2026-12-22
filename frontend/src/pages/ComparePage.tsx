import { useMemo } from "react";
import { useCompare } from "../hooks";
import { useStore } from "../store";
import { tzMinutes } from "../api";
import { Card, Empty, StatusPill } from "../components/ui";
import Chart from "../charts/Chart";
import { axisBase, catColor, tooltipBase, useTokens } from "../charts/theme";
import type { Run } from "../types";
import { dash, fmtDateTime, fmtInt, fmtMs, fmtPct } from "../format";

export default function ComparePage() {
  const ids = useStore((s) => s.compareIds);
  const clear = useStore((s) => s.clearCompare);
  const setTab = useStore((s) => s.setTab);
  const { data, isLoading, error } = useCompare(ids);
  const t = useTokens();
  const option = useMemo(() => {
    if (!data) return {};
    const rows = [...data.rows].slice(0, 12).reverse();
    return {
      grid: { left: 190, right: 20, top: 30, bottom: 24 },
      legend: { top: 0, left: 0, textStyle: { color: t.text2 }, itemWidth: 10, itemHeight: 10, icon: "roundRect" },
      tooltip: { ...tooltipBase(t), trigger: "axis", axisPointer: { type: "shadow" }, valueFormatter: (v: number) => fmtMs(v) },
      xAxis: { type: "value", ...axisBase(t), axisLabel: { color: t.text2, formatter: (v: number) => fmtMs(v) } },
      yAxis: { type: "category", data: rows.map((r) => r.label), ...axisBase(t), splitLine: { show: false },
        axisLabel: { color: t.text2, width: 175, overflow: "truncate" } },
      series: data.runs.map((r, i) => ({
        name: `#${r.id} ${r.name}`, type: "bar", barMaxWidth: 12, itemStyle: { color: catColor(t, i), borderRadius: [0, 4, 4, 0] },
        data: rows.map((x) => x.values[i]),
      })),
    };
  }, [data, t]);

  if (ids.length < 2) {
    return <Empty>Tick two to four runs in the <a href="#" onClick={(e) => { e.preventDefault(); setTab("runs"); }}>Runs</a> tab, then come back to compare them.</Empty>;
  }
  if (isLoading || !data) return <Empty>{error ? String(error) : "Loading…"}</Empty>;
  const tz = tzMinutes();
  const metrics: [string, (r: Run) => string][] = [
    ["Started", (r) => fmtDateTime(r.created, tz)], ["Users", (r) => fmtInt(r.users)], ["Hits", (r) => (r.hits ? fmtInt(r.hits) : dash)],
    ["Avg", (r) => (r.hits ? fmtMs(r.avg) : dash)], ["p90", (r) => (r.hits ? fmtMs(r.p90) : dash)], ["p95", (r) => (r.hits ? fmtMs(r.p95) : dash)],
    ["p99", (r) => (r.hits ? fmtMs(r.p99) : dash)], ["Error %", (r) => (r.hits ? fmtPct(r.errPct, 2) : dash)],
    ["Throughput", (r) => (r.tput ? r.tput.toFixed(1) + "/s" : dash)],
  ];
  return (
    <div className="grid">
      <Card span={12} title="Run comparison" right={<button className="tv" onClick={clear}>Clear selection</button>}>
        <div className="tw">
          <table className="t">
            <thead><tr><th>Metric</th>{data.runs.map((r, i) => <th key={r.id}><i style={{ display: "inline-block", width: 9, height: 9, borderRadius: 3, background: catColor(t, i), marginRight: 6 }} />#{r.id}</th>)}</tr></thead>
            <tbody>
              <tr><td>Name</td>{data.runs.map((r) => <td key={r.id}>{r.name}</td>)}</tr>
              <tr><td>Status</td>{data.runs.map((r) => <td key={r.id}><StatusPill status={r.status} /></td>)}</tr>
              {metrics.map(([l, f]) => <tr key={l}><td>{l}</td>{data.runs.map((r) => <td key={r.id}>{f(r)}</td>)}</tr>)}
            </tbody>
          </table>
        </div>
      </Card>
      <Card span={12} title="p90 per transaction" sub="Slowest transactions first. Needs per-label data from BlazeMeter, which is fetched on demand.">
        {data.rows.length ? <Chart option={option} height={Math.max(260, Math.min(data.rows.length, 12) * 34 + 60)} label="p90 per transaction by run" /> : <Empty>No transaction data for these runs.</Empty>}
      </Card>
    </div>
  );
}
