import { useMemo, useState } from "react";
import { Card } from "../../components/ui";
import Chart from "../../charts/Chart";
import { axisBase, tooltipBase, useTokens } from "../../charts/theme";
import { band } from "../../analysis";
import { fmtDateTime, fmtMetric, METRIC_LABEL } from "../../format";
import { tzMinutes } from "../../api";
import { useStore } from "../../store";
import type { TxTrend } from "../../types";

/** Every transaction against every run. A cell is coloured by how far that value is from the normal range built from the
 *  runs before it, so one bad run shows as a column and one bad transaction as a row. */
export default function Heatmap({ data, metric }: { data: TxTrend; metric: string }) {
  const t = useTokens();
  const openRun = useStore((s) => s.openRun);
  const [top, setTop] = useState(30);
  const rows = useMemo(() => {
    const all = data.transactions.filter((x) => !x.overall).map((x) => {
      const v = x.series[metric as keyof typeof x.series];
      const b = band(v, metric);
      const recent = b.z.slice(-3).filter((n): n is number => n != null);
      return { x, v, z: b.z, score: recent.length ? recent.reduce((s, n) => s + n, 0) / recent.length : -Infinity };
    });
    return all.sort((a, b) => b.score - a.score).slice(0, top);  // worst of the newest runs first
  }, [data, metric, top]);

  const option = useMemo(() => {
    const cells: (number | null)[][] = [];
    rows.forEach((r, y) => r.z.forEach((z, x) => { if (z != null) cells.push([x, y, Math.max(-3, Math.min(5, +z.toFixed(2)))]); }));
    const tz = tzMinutes();
    return {
      grid: { left: 190, right: 16, top: 8, bottom: 56 },
      tooltip: { ...tooltipBase(t), position: "top", formatter: (p: { value: number[] }) => {
        const [xi, yi] = p.value, r = rows[yi], run = data.runs[xi];
        return `<b>${r.x.label}</b><br/>${fmtDateTime(run.created, tz)} · ${run.name}<br/>${METRIC_LABEL[metric]}: <b>${fmtMetric(metric, r.v[xi])}</b><br/>${p.value[2] > 1 ? "worse than usual" : p.value[2] < -1 ? "better than usual" : "normal"}`;
      } },
      xAxis: { type: "category", data: data.runs.map((r) => fmtDateTime(r.created, tz).replace(/ \d{4},/, "")), ...axisBase(t), splitLine: { show: false }, axisLabel: { color: t.text2, fontSize: 10, hideOverlap: true } },
      yAxis: { type: "category", inverse: true, data: rows.map((r) => (r.x.label.length > 30 ? r.x.label.slice(0, 29) + "…" : r.x.label)), ...axisBase(t), splitLine: { show: false }, axisLabel: { color: t.text2, fontSize: 11 } },
      visualMap: { type: "piecewise", orient: "horizontal", left: "center", bottom: 0, itemWidth: 14, itemHeight: 12, textStyle: { color: t.text2 }, dimension: 2,
        pieces: [{ max: -1, label: "better than usual", color: t.cat[0] }, { min: -1, max: 1, label: "normal", color: t.grid }, { min: 1, max: 2, label: "worse", color: t.warn }, { min: 2, label: "much worse", color: t.crit }] },
      series: [{ type: "heatmap", data: cells, itemStyle: { borderColor: t.surf, borderWidth: 2, borderRadius: 3 }, emphasis: { itemStyle: { borderColor: t.text, borderWidth: 1 } } }],
    };
  }, [rows, data, metric, t]);

  return (
    <Card title={`${METRIC_LABEL[metric]} heatmap`} sub="Each cell is one run of one transaction, compared with the 10 runs before it · worst of the newest runs first · click a cell to open the run"
      right={<select value={top} onChange={(e) => setTop(+e.target.value)} aria-label="Rows"><option value={15}>Top 15</option><option value={30}>Top 30</option><option value={60}>Top 60</option><option value={150}>All</option></select>}>
      <Chart option={option} height={Math.max(180, rows.length * 22 + 80)} label={`${METRIC_LABEL[metric]} per transaction and run, coloured by distance from normal`}
        onClick={(p) => { const v = (p as unknown as { value?: number[] }).value; if (v) openRun(data.runs[v[0]].id); }} />
    </Card>
  );
}
