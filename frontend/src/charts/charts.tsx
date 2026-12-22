import { useMemo } from "react";
import Chart from "./Chart";
import { axisBase, catColor, outcomeColor, tooltipBase, useTokens } from "./theme";
import { fmtDay, fmtMs, fmtPct } from "../format";
import { tzMinutes } from "../api";
import type { Agg, Buckets } from "../types";

const labels = (b: { starts: number[] }) => b.starts.map((s) => fmtDay(s, tzMinutes()));

/** Daily/weekly run counts stacked by outcome. 2px surface gaps separate the segments. */
export function OutcomeBars({ buckets, height = 260 }: { buckets: Buckets; height?: number }) {
  const t = useTokens();
  const option = useMemo(() => {
    const x = labels(buckets);
    const mk = (name: string, f: (a: Agg) => number) => ({
      name, type: "bar", stack: "o", barMaxWidth: 26, data: buckets.aggs.map(f),
      itemStyle: { color: outcomeColor(t, name), borderColor: t.surf, borderWidth: 1 },
    });
    return {
      grid: { left: 36, right: 12, top: 30, bottom: 26 },
      legend: { top: 0, left: 0, textStyle: { color: t.text2 }, itemWidth: 10, itemHeight: 10, icon: "roundRect" },
      tooltip: { ...tooltipBase(t), trigger: "axis", axisPointer: { type: "shadow", shadowStyle: { color: "rgba(128,128,128,.12)" } } },
      xAxis: { type: "category", data: x, ...axisBase(t), splitLine: { show: false } },
      yAxis: { type: "value", minInterval: 1, ...axisBase(t), axisLine: { show: false } },
      series: [
        mk("Passed", (a) => a.passN), mk("Failed", (a) => a.failN), mk("Error", (a) => a.errN),
        mk("Running", (a) => a.n - a.passN - a.failN - a.errN),
      ],
    };
  }, [buckets, t]);
  return <Chart option={option} height={height} label="Runs per period stacked by outcome" />;
}

/** Latency lines on a single ms axis (no dual axes). SLA drawn as a dashed reference line. */
export function LatencyLines({ buckets, sla, height = 260 }: { buckets: Buckets; sla?: number; height?: number }) {
  const t = useTokens();
  const option = useMemo(() => {
    const x = labels(buckets);
    const line = (name: string, k: "avg" | "p90" | "p99", color: string, extra: object = {}) => ({
      name, type: "line", smooth: 0.25, showSymbol: buckets.aggs.length < 40, symbolSize: 6, connectNulls: true,
      lineStyle: { width: 2 }, itemStyle: { color, borderColor: t.surf, borderWidth: 2 },
      data: buckets.aggs.map((a) => (a[k] == null ? null : Math.round(a[k] as number))), ...extra,
    });
    return {
      grid: { left: 52, right: 14, top: 30, bottom: 26 },
      legend: { top: 0, left: 0, textStyle: { color: t.text2 }, itemWidth: 14, itemHeight: 3, icon: "roundRect" },
      tooltip: { ...tooltipBase(t), trigger: "axis", valueFormatter: (v: number) => fmtMs(v) },
      xAxis: { type: "category", data: x, ...axisBase(t), splitLine: { show: false }, boundaryGap: false },
      yAxis: { type: "value", ...axisBase(t), axisLine: { show: false }, axisLabel: { color: t.text2, formatter: (v: number) => fmtMs(v) } },
      series: [
        line("Avg", "avg", t.cat[0]),
        line("p90", "p90", t.cat[1], sla ? { markLine: { silent: true, symbol: "none", lineStyle: { color: t.crit, type: "dashed", width: 1.5 },
          label: { formatter: "SLA", color: t.crit, position: "insideStartTop" }, data: [{ yAxis: sla }] } } : {}),
        line("p99", "p99", t.cat[3], { lineStyle: { width: 1.5, opacity: 0.8 } }),
      ],
    };
  }, [buckets, sla, t]);
  return <Chart option={option} height={height} label="Response time trend" />;
}

export function ErrorLine({ buckets, sla, height = 220 }: { buckets: Buckets; sla?: number; height?: number }) {
  const t = useTokens();
  const option = useMemo(() => ({
    grid: { left: 44, right: 14, top: 12, bottom: 26 },
    tooltip: { ...tooltipBase(t), trigger: "axis", valueFormatter: (v: number) => fmtPct(v, 2) },
    xAxis: { type: "category", data: labels(buckets), ...axisBase(t), splitLine: { show: false }, boundaryGap: false },
    yAxis: { type: "value", ...axisBase(t), axisLine: { show: false }, axisLabel: { color: t.text2, formatter: "{value}%" } },
    series: [{
      name: "Error rate", type: "line", smooth: 0.25, connectNulls: true, symbolSize: 6, lineStyle: { width: 2 },
      itemStyle: { color: t.serious, borderColor: t.surf, borderWidth: 2 },
      areaStyle: { color: t.serious, opacity: 0.12 },
      data: buckets.aggs.map((a) => (a.errPct == null ? null : +a.errPct.toFixed(3))),
      markLine: sla ? { silent: true, symbol: "none", lineStyle: { color: t.crit, type: "dashed", width: 1.5 },
        label: { formatter: "SLA", color: t.crit, position: "insideStartTop" }, data: [{ yAxis: sla }] } : undefined,
    }],
  }), [buckets, sla, t]);
  return <Chart option={option} height={height} label="Error rate trend" />;
}

export function ScatterUsers({ points, sla, onPick, height = 280 }: {
  points: { id: number; name: string; project: string; users: number; p90: number | null; status: string }[];
  sla?: number; onPick?: (id: number) => void; height?: number;
}) {
  const t = useTokens();
  const option = useMemo(() => {
    const pj = [...new Set(points.map((p) => p.project))];
    return {
      grid: { left: 56, right: 14, top: 16, bottom: 36 },
      tooltip: { ...tooltipBase(t), trigger: "item", formatter: (p: { data: { name: string; value: number[]; project: string } }) =>
        `<b>${p.data.name}</b><br/>${p.data.project}<br/>${p.data.value[0]} users · p90 ${fmtMs(p.data.value[1])}` },
      xAxis: { type: "value", name: "peak virtual users", nameLocation: "middle", nameGap: 24, nameTextStyle: { color: t.text2 }, ...axisBase(t) },
      yAxis: { type: "value", ...axisBase(t), axisLine: { show: false }, axisLabel: { color: t.text2, formatter: (v: number) => fmtMs(v) } },
      series: pj.map((name, i) => ({
        name, type: "scatter", symbolSize: 9, itemStyle: { color: catColor(t, i), borderColor: t.surf, borderWidth: 1.5, opacity: 0.9 },
        data: points.filter((p) => p.project === name && p.p90 != null).map((p) => ({ name: p.name, project: p.project, id: p.id, value: [p.users, p.p90] })),
        markLine: i === 0 && sla ? { silent: true, symbol: "none", lineStyle: { color: t.crit, type: "dashed" }, label: { formatter: "SLA", color: t.crit, position: "insideStartTop" }, data: [{ yAxis: sla }] } : undefined,
      })),
    };
  }, [points, sla, t]);
  return <Chart option={option} height={height} label="p90 versus peak users" onClick={(p) => { const d = p.data as { id?: number }; if (d?.id && onPick) onPick(d.id); }} />;
}

/** Stacked bars for one breakdown group set, or grouped horizontal bars of counts. */
export function MultiSeriesBars({ buckets, series, height = 260 }: { buckets: { starts: number[] }; series: { name: string; data: number[] }[]; height?: number }) {
  const t = useTokens();
  const option = useMemo(() => ({
    grid: { left: 36, right: 12, top: 34, bottom: 26 },
    legend: { top: 0, left: 0, type: "scroll", textStyle: { color: t.text2 }, itemWidth: 10, itemHeight: 10, icon: "roundRect" },
    tooltip: { ...tooltipBase(t), trigger: "axis", axisPointer: { type: "shadow" } },
    xAxis: { type: "category", data: labels(buckets), ...axisBase(t), splitLine: { show: false } },
    yAxis: { type: "value", minInterval: 1, ...axisBase(t), axisLine: { show: false } },
    series: series.map((s, i) => ({
      name: s.name, type: "bar", stack: "s", barMaxWidth: 26, data: s.data,
      itemStyle: { color: catColor(t, i), borderColor: t.surf, borderWidth: 1 },
    })),
  }), [buckets, series, t]);
  return <Chart option={option} height={height} label="Runs over time by group" />;
}
