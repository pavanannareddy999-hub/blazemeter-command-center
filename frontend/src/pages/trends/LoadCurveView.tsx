import { useMemo } from "react";
import { useLoadCurve } from "../../hooks";
import { useStore } from "../../store";
import { Card, Empty, Segmented } from "../../components/ui";
import Chart from "../../charts/Chart";
import { axisBase, catColor, tooltipBase, useTokens } from "../../charts/theme";
import { fmtInt, fmtMetric, METRIC_LABEL } from "../../format";

const YS = ["avg", "p90", "p95", "p99", "max", "err"];
const xFmt = (x: string, v: number) => (x === "users" ? `${fmtInt(v)} users` : `${v.toFixed(1)} hits/s`);

/** Response time against load, one dot per run, per test. The knee marks where response time starts to climb with load. */
export default function LoadCurveView() {
  const tr = useStore((s) => s.trend);
  const setTrend = useStore((s) => s.setTrend);
  const openRun = useStore((s) => s.openRun);
  const t = useTokens();
  const x = tr.loadX ?? "users";
  const y = YS.includes(tr.metric) ? tr.metric : "p90";
  const { data, isLoading, error } = useLoadCurve(x, y);
  const tests = useMemo(() => [...(data?.tests ?? [])].sort((a, b) => a.test.localeCompare(b.test)), [data]);

  const option = useMemo(() => ({
    grid: { left: 56, right: 16, top: 12, bottom: 38 },
    tooltip: { ...tooltipBase(t), trigger: "item", formatter: (p: { seriesName: string; value: number[]; data: { name?: string } }) =>
      `<b>${p.seriesName}</b><br/>${p.data.name ?? ""}<br/>${xFmt(x, p.value[0])} → ${METRIC_LABEL[y]} <b>${fmtMetric(y, p.value[1])}</b>` },
    xAxis: { type: "value", name: x === "users" ? "Virtual users" : "Throughput (hits/s)", nameLocation: "middle", nameGap: 26, nameTextStyle: { color: t.text2 }, ...axisBase(t), scale: true },
    yAxis: { type: "value", ...axisBase(t), axisLine: { show: false }, axisLabel: { color: t.text2, formatter: (v: number) => fmtMetric(y, v) } },
    series: tests.map((s, i) => ({
      name: s.test, type: "scatter", symbolSize: 10, itemStyle: { color: catColor(t, i), borderColor: t.surf, borderWidth: 2, opacity: 0.9 },
      data: s.points.map((p) => ({ value: [p.x, p.y], name: p.name, runId: p.id })),
      ...(s.knee ? { markLine: { silent: true, symbol: "none", lineStyle: { color: catColor(t, i), type: "dashed", width: 1.5 }, label: { formatter: `knee ≈ ${xFmt(x, s.knee.x)}`, color: t.text2, position: "insideEndTop" }, data: [{ xAxis: s.knee.x }] } } : {}),
    })),
  }), [tests, x, y, t]);

  return (
    <>
      <div className="filters">
        <Segmented value={x} onChange={(v) => setTrend({ loadX: v as "users" | "tput" })} options={[{ v: "users", l: "By virtual users" }, { v: "tput", l: "By throughput" }]} />
        <Segmented value={y} onChange={(m) => setTrend({ metric: m })} options={YS.map((m) => ({ v: m, l: METRIC_LABEL[m] }))} />
      </div>
      {error ? <Empty>{String(error)}</Empty> : isLoading || !data ? <Empty>Loading…</Empty> : !tests.length ? <Empty>No runs with load figures in this period.</Empty> : (
        <>
          <Card title={`${METRIC_LABEL[y]} against ${x === "users" ? "virtual users" : "throughput"}`} sub={`${tests.length} busiest test${tests.length === 1 ? "" : "s"} · one dot per run · click a dot to open the run`}>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 6 }}>
              {tests.map((s, i) => <span key={s.scnKey} className="chip on"><i style={{ display: "inline-block", width: 10, height: 10, borderRadius: 3, background: catColor(t, i), marginRight: 6 }} />{s.test}</span>)}
            </div>
            <Chart option={option} height={360} label={`${METRIC_LABEL[y]} against load per run`}
              onClick={(p) => { const id = (p as unknown as { data?: { runId?: number } }).data?.runId; if (id) openRun(id); }} />
            <p className="sub" style={{ margin: "8px 0 0" }}>Runs of the same test at different load levels are needed to see a bend, so a test that is always run at one load shows no knee. Differences in environment or test data between runs can also move the dots.</p>
          </Card>
          <div style={{ height: 14 }} />
          <Card title="Where response time starts to climb" sub={`Baseline = median at the lowest third of the load levels · knee = first load where the next runs are 1.5× that baseline`}>
            <div className="tw">
              <table className="t">
                <thead><tr><th>Test</th><th>Project</th><th className="num">Runs</th><th className="num">Low-load {METRIC_LABEL[y]}</th><th className="num">Knee at</th></tr></thead>
                <tbody>
                  {tests.map((s, i) => (
                    <tr key={s.scnKey}>
                      <td className="wr"><i style={{ display: "inline-block", width: 9, height: 9, borderRadius: 3, background: catColor(t, i), marginRight: 7 }} /><b>{s.test}</b></td><td className="wr">{s.project}</td>
                      <td className="num">{s.points.length}</td>
                      <td className="num">{s.knee ? fmtMetric(y, s.knee.baseline) : "–"}</td>
                      <td className="num">{s.knee ? <b>{xFmt(x, s.knee.x)}</b> : <span className="sub">{s.points.length < 8 ? "needs 8+ runs" : "no knee found"}</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      )}
    </>
  );
}
