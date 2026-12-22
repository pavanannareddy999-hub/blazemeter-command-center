import type { MetricCmp, MetricKey } from "../types";
import { fmtMetric, fmtSigned } from "../format";

/** A value with its change chip. Red = real regression, green = real improvement, grey = within noise. */
export default function MetricCell({ k, c, showValue = true }: { k: MetricKey; c: MetricCmp | undefined; showValue?: boolean }) {
  if (!c || c.cur == null) return <span className="sub">–</span>;
  const cls = c.regressed ? "b" : c.improved ? "g" : "n";
  return (
    <span title={`${fmtMetric(k, c.base)} → ${fmtMetric(k, c.cur)}`} style={{ display: "inline-flex", flexDirection: "column", alignItems: "flex-end", lineHeight: 1.25 }}>
      {showValue && <span>{fmtMetric(k, c.cur)}</span>}
      <span className={`dl ${cls}`} style={{ fontSize: 11 }}>{c.delta == null && !c.regressed && !c.improved ? "–" : fmtSigned(c.delta)}</span>
    </span>
  );
}
