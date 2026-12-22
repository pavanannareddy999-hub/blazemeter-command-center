import { useState } from "react";
import { useRegressions } from "../hooks";
import { useStore } from "../store";
import { Card, Empty, Segmented, Sparkline } from "../components/ui";
import MetricCell from "../components/MetricCell";
import { fmtAgo, METRIC_LABEL } from "../format";
import { tzMinutes } from "../api";
import { fmtDateTime } from "../format";
import type { MetricKey } from "../types";

const KEYS: MetricKey[] = ["avg", "p90", "p95", "p99", "max", "err", "tput"];

export default function Regressions() {
  const reg = useStore((s) => s.reg);
  const setReg = useStore((s) => s.setReg);
  const openRun = useStore((s) => s.openRun);
  const { data, isLoading } = useRegressions();
  const [show, setShow] = useState<"regressed" | "all">("regressed");
  const rows = (data?.items ?? []).filter((x) => show === "all" || x.status === "regressed");
  const tz = tzMinutes();

  return (
    <>
      <div className="filters" style={{ marginBottom: 14 }}>
        <Segmented value={show} onChange={setShow} options={[{ v: "regressed", l: `Regressed (${data?.summary.regressed ?? 0})` }, { v: "all", l: `All tests (${data?.items.length ?? 0})` }]} />
        <label className="sub">Worse than baseline by ≥ <input type="number" min={1} max={500} style={{ width: 62 }} value={reg.threshold} onChange={(e) => setReg({ threshold: Math.max(1, +e.target.value || 15) })} /> %</label>
        <label className="sub">newest <input type="number" min={1} max={10} style={{ width: 52 }} value={reg.latest} onChange={(e) => setReg({ latest: Math.min(10, Math.max(1, +e.target.value || 3)) })} /> runs vs</label>
        <label className="sub">previous <input type="number" min={3} max={50} style={{ width: 56 }} value={reg.window} onChange={(e) => setReg({ window: Math.min(50, Math.max(3, +e.target.value || 10)), min_baseline: Math.min(reg.min_baseline, Math.max(3, +e.target.value || 10)) })} /> passed runs</label>
        <span className="sp" />
        {data && <span className="sub">{data.summary.improved} improved · {data.summary.stable} stable</span>}
      </div>
      <Card title="Regressions" sub="Each test's newest runs vs its own recent passed runs (median), across all seven metrics. Red = real regression, green = real improvement; tiny absolute changes are ignored as noise. Ignores the date range.">
        {isLoading || !data ? <Empty>Loading…</Empty> : !rows.length ? <Empty>{show === "regressed" ? "No regressions at this threshold. 🎉 Try lowering it, or show all tests." : "No test has enough history yet (needs ≥ 5 passed runs before the newest ones)."}</Empty> : (
          <div className="tw">
            <table className="t">
              <thead><tr>
                <th>Test</th><th>Project</th>{KEYS.map((k) => <th key={k} className="num">{METRIC_LABEL[k]}</th>)}<th>p90 trend</th><th className="num">Latest run</th>
              </tr></thead>
              <tbody>
                {rows.map((x) => (
                  <tr key={x.key} className="r" onClick={() => openRun(x.lastRunId)} title="Open the newest run">
                    <td className="wr"><b>{x.test}</b>{x.status === "regressed" && <> <span className="tag">{x.regressed.length} metric{x.regressed.length > 1 ? "s" : ""}</span></>}</td>
                    <td className="wr">{x.project}</td>
                    {KEYS.map((k) => <td key={k} className="num"><MetricCell k={k} c={x.metrics[k]} /></td>)}
                    <td><Sparkline values={x.p90} color={x.status === "regressed" ? "var(--crit)" : "var(--s1)"} /></td>
                    <td className="num" title={fmtDateTime(x.lastRun, tz)}>{fmtAgo(x.lastRun)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
