import { useOptions, useRelease } from "../hooks";
import { useStore } from "../store";
import { api } from "../api";
import { Card, Empty } from "../components/ui";
import MetricCell from "../components/MetricCell";
import { fmtInt, fmtMetric, METRIC_LABEL } from "../format";
import type { MetricKey, ReleaseRow } from "../types";

const KEYS: MetricKey[] = ["avg", "p90", "p95", "p99", "max", "err", "tput"];
const STATUS_STYLE: Record<ReleaseRow["status"], string> = { regressed: "var(--crit)", improved: "var(--good)", stable: "var(--text2)", new: "var(--s1)", missing: "var(--warn)" };

export default function Releases() {
  const rel = useStore((s) => s.release);
  const setRelease = useStore((s) => s.setRelease);
  const f = useStore((s) => s.filters);
  const openSla = useStore((s) => s.openSlaModal);
  const { data: opts } = useOptions();
  const { data, isLoading } = useRelease();
  const tags = opts?.tags ?? [];

  const select = (v: string, on: (x: string) => void) => (
    <select value={v} onChange={(e) => on(e.target.value)}>
      <option value="">Choose a tag…</option>
      {tags.map((t) => <option key={t.name} value={t.name}>{t.name} ({t.runs} runs)</option>)}
    </select>
  );

  return (
    <>
      <div className="filters no-print" style={{ marginBottom: 14 }}>
        <span className="sub">Baseline</span>{select(rel.a, (a) => setRelease({ a }))}
        <span className="sub">vs candidate</span>{select(rel.b, (b) => setRelease({ b }))}
        <label className="sub">regression ≥ <input type="number" min={1} max={500} style={{ width: 60 }} value={rel.threshold} onChange={(e) => setRelease({ threshold: Math.max(1, +e.target.value || 15) })} /> %</label>
        <span className="sp" />
        {data && (
          <>
            <a className="btn" href={api.releaseUrl(f, "xlsx", rel.a, rel.b, rel.threshold)} download>⬇ Excel</a>
            <a className="btn" href={api.releaseUrl(f, "csv", rel.a, rel.b, rel.threshold)} download>⬇ CSV</a>
            <button className="btn" onClick={() => window.print()} title="Use your browser's 'Save as PDF'">🖨 PDF / Print</button>
          </>
        )}
      </div>
      {!rel.a || !rel.b || rel.a === rel.b ? (
        <Empty>{tags.length < 2 ? "Releases are compared by tag, so at least two tags are needed. Tag your BlazeMeter tests with the release name (e.g. release-24.12)." : "Pick two different tags to compare."}</Empty>
      ) : isLoading || !data ? <Empty>Loading…</Empty> : (
        <>
          <div className="kpis" style={{ gridTemplateColumns: "repeat(5,1fr)" }}>
            {([["regressed", "Regressed"], ["improved", "Improved"], ["stable", "Stable"], ["new", "New in candidate"], ["missing", "Missing in candidate"]] as const).map(([k, l]) => (
              <div className="kpi" key={k}><div className="l">{l}</div><div className="v" style={{ color: data.summary[k] && (k === "regressed" || k === "missing") ? STATUS_STYLE[k] : undefined }}>{data.summary[k]}</div><div className="d"><span>tests</span></div></div>
            ))}
          </div>
          <Card title={`${data.a} → ${data.b}`} sub={`${fmtInt(data.runsA)} baseline runs vs ${fmtInt(data.runsB)} candidate runs. Hit-weighted averages per test (max = highest seen). Changes of ≥ ${data.threshold}% (beyond noise) are flagged.`}
            right={<button className="tv no-print" onClick={() => openSla()}>SLA rules…</button>}>
            {!data.rows.length ? <Empty>No finished runs carry these tags.</Empty> : (
              <div className="tw" style={{ maxHeight: "none" }}>
                <table className="t">
                  <thead><tr><th>Test</th><th>Status</th><th className="num">Runs A / B</th>{KEYS.map((k) => <th key={k} className="num">{METRIC_LABEL[k]}</th>)}</tr></thead>
                  <tbody>
                    <tr style={{ background: "var(--surf2)" }}>
                      <td><b>All tests combined</b></td><td /><td className="num">{data.runsA} / {data.runsB}</td>
                      {KEYS.map((k) => <td key={k} className="num"><MetricCell k={k} c={data.totals[k]} /></td>)}
                    </tr>
                    {data.rows.map((r) => (
                      <tr key={r.key}>
                        <td className="wr"><b>{r.test}</b><div className="sub">{r.project}</div></td>
                        <td><span className="st" style={{ color: STATUS_STYLE[r.status] }}>{r.status}</span></td>
                        <td className="num">{r.runsA} / {r.runsB}</td>
                        {KEYS.map((k) => (
                          <td key={k} className="num">
                            {r.metrics[k] ? <MetricCell k={k} c={r.metrics[k]} /> : <span className="sub">{fmtMetric(k, r.status === "missing" ? r.a[k] : r.b[k])}</span>}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </>
      )}
    </>
  );
}
