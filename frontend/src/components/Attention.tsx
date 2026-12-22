import { useAttention } from "../hooks";
import { useStore } from "../store";
import { Card } from "./ui";
import { METRIC_LABEL, fmtMetric, fmtSigned } from "../format";
import type { ReactNode } from "react";

function Col({ title, count, tone, children, empty }: { title: string; count: number; tone: string; children: ReactNode; empty: string }) {
  return (
    <div style={{ minWidth: 0 }}>
      <div style={{ display: "flex", gap: 8, alignItems: "baseline", marginBottom: 6 }}>
        <b style={{ fontSize: 13 }}>{title}</b><span className="tag" style={{ borderColor: count ? tone : "var(--bd)", color: count ? tone : "var(--text2)" }}>{count}</span>
      </div>
      {count ? children : <div className="sub" style={{ padding: "4px 0" }}>{empty}</div>}
    </div>
  );
}
const Row = ({ onClick, title, sub, right }: { onClick?: () => void; title: string; sub: string; right?: ReactNode }) => (
  <div className="hb" style={{ gridTemplateColumns: "1fr auto", cursor: onClick ? "pointer" : "default" }} onClick={onClick} data-go={onClick ? "" : undefined}>
    <div className="lbl" title={`${title} – ${sub}`}>{title}<small>{sub}</small></div>{right}
  </div>
);

export default function Attention() {
  const { data } = useAttention();
  const setTab = useStore((s) => s.setTab);
  const openRun = useStore((s) => s.openRun);
  if (!data) return null;
  const worst = (x: (typeof data.regressions)[number]) => { const k = [...x.regressed].sort((a, b) => Math.abs(x.metrics[b].delta ?? 999) - Math.abs(x.metrics[a].delta ?? 999))[0]; return k ? `${METRIC_LABEL[k]} ${fmtSigned(x.metrics[k].delta)}` : ""; };
  return (
    <Card title="Needs attention" sub={`${data.testsChecked} recurring tests checked across all runs (ignores the date range)`}
      right={<button className="tv" onClick={() => setTab("regressions")}>All regressions →</button>}>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(240px,1fr))", gap: 22 }}>
        <Col title="Regressions" count={data.regressionCount} tone="var(--crit)" empty="Nothing slower than its baseline.">
          {data.regressions.map((x) => <Row key={x.key} onClick={() => openRun(x.lastRunId)} title={x.test} sub={`${x.project} · ${x.regressed.length} metric${x.regressed.length > 1 ? "s" : ""}`} right={<span className="dl b">{worst(x)}</span>} />)}
        </Col>
        <Col title="Breaching SLA now" count={data.breaching.length} tone="var(--crit)" empty="Every test's latest run is within its SLA.">
          {data.breaching.map((x) => <Row key={x.key} onClick={() => openRun(x.runId)} title={x.test} sub={x.project} right={<span className="dl b">{x.breaches.map((k) => `${METRIC_LABEL[k]} ${fmtMetric(k, x.values[k])}`).slice(0, 1).join("")}{x.breaches.length > 1 ? ` +${x.breaches.length - 1}` : ""}</span>} />)}
        </Col>
        <Col title="Flaky" count={data.flaky.length} tone="var(--warn)" empty="No test keeps flipping between pass and fail.">
          {data.flaky.map((x) => <Row key={x.key} title={x.test} sub={`${x.project} · fails ${x.failRate.toFixed(0)}% of ${x.runs} runs`} right={<span className="sub" style={{ letterSpacing: 1, fontFamily: "monospace" }}>{x.pattern.slice(-8)}</span>} />)}
        </Col>
        <Col title="Gone quiet" count={data.stale.length} tone="var(--warn)" empty="Every recurring test ran on schedule.">
          {data.stale.map((x) => <Row key={x.key} title={x.test} sub={`${x.project} · usually every ${x.cadenceDays < 1.5 ? "day" : x.cadenceDays.toFixed(0) + " days"}`} right={<span className="dl n">{x.daysSince.toFixed(0)} d ago</span>} />)}
        </Col>
      </div>
    </Card>
  );
}
