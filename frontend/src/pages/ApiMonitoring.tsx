import { useMemo, useState } from "react";
import { useApim, useAppState } from "../hooks";
import { useStore } from "../store";
import { tzMinutes } from "../api";
import { Card, Empty } from "../components/ui";
import Chart from "../charts/Chart";
import { axisBase, outcomeColor, tooltipBase, useTokens } from "../charts/theme";
import { dash, fmtAgo, fmtDateTime, fmtDay, fmtInt, fmtPct } from "../format";
import type { ApimView } from "../types";

const secs = (v: number | null | undefined) => (v == null ? dash : v < 10 ? `${v.toFixed(2)} s` : `${v.toFixed(1)} s`);
const COLOR: Record<string, string> = { passed: "var(--good)", failed: "var(--crit)", other: "var(--warn)" };

function DailyOutcomes({ data }: { data: ApimView["daily"] }) {
  const t = useTokens();
  const option = useMemo(() => {
    const mk = (name: string, k: "passed" | "failed" | "other") => ({
      name, type: "bar", stack: "o", barMaxWidth: 26, data: data.map((d) => d[k]),
      itemStyle: { color: outcomeColor(t, name === "Other" ? "Running" : name), borderColor: t.surf, borderWidth: 1 },
    });
    return {
      grid: { left: 40, right: 12, top: 30, bottom: 26 },
      legend: { top: 0, left: 0, textStyle: { color: t.text2 }, itemWidth: 10, itemHeight: 10, icon: "roundRect" },
      tooltip: { ...tooltipBase(t), trigger: "axis", axisPointer: { type: "shadow", shadowStyle: { color: "rgba(128,128,128,.12)" } } },
      xAxis: { type: "category", data: data.map((d) => fmtDay(d.t, tzMinutes())), ...axisBase(t), splitLine: { show: false } },
      yAxis: { type: "value", minInterval: 1, ...axisBase(t), axisLine: { show: false } },
      series: [mk("Passed", "passed"), mk("Failed", "failed"), mk("Other", "other")],
    };
  }, [data, t]);
  return <Chart option={option} height={260} label="API Monitoring runs per day by outcome" />;
}

const Strip = ({ runs }: { runs: string[] }) => (
  <span className="strip" aria-label={`Last ${runs.length} results, oldest first`}>
    {runs.map((r, i) => <i key={i} style={{ background: COLOR[r] ?? "var(--sx)" }} title={r} />)}
  </span>
);

export default function ApiMonitoring() {
  const [bucket, setBucket] = useState("");
  const { data, isLoading } = useApim(bucket);
  const { data: state } = useAppState();
  const setShowConnect = useStore((s) => s.setShowConnect);
  const days = useStore((s) => s.filters.days);
  const tz = tzMinutes();

  if (isLoading || !data) return <Empty>Loading…</Empty>;
  const nothing = !data.allBuckets.length;
  if (nothing) {
    return (
      <div className="empty" style={{ padding: "50px 10px" }}>
        <h2 style={{ color: "var(--text)" }}>{state?.apimConfigured ? "No API Monitoring data yet" : "Connect API Monitoring"}</h2>
        {state?.problems.apim
          ? <p>It could not be read: {state.problems.apim}</p>
          : state?.apimConfigured ? <p>The token is set, but nothing has been synced yet. Run a sync from Sync settings.</p>
            : <p>API Monitoring has its own access token, separate from your BlazeMeter API key. Add it in Sync settings, then sync.</p>}
        <button className="btn pri" onClick={() => setShowConnect(true)}>Open Sync settings</button>
      </div>
    );
  }
  const k = data.kpi;
  const per = days ? `last ${days} days` : "all time";
  const kpis: [string, string, string?][] = [
    [`Test runs (${per})`, fmtInt(k.runs)], ["Pass rate", fmtPct(k.passRate), "var(--good)"], ["Assertions passing", fmtPct(k.assertionRate), "var(--good)"],
    ["Avg run time", secs(k.avgDuration)], ["Tests", fmtInt(k.tests)], ["Failing now", fmtInt(k.failingNow), k.failingNow ? "var(--crit)" : undefined],
  ];

  return (
    <>
      <div className="filters">
        <select value={bucket} onChange={(e) => setBucket(e.target.value)} aria-label="Bucket">
          <option value="">All buckets ({data.allBuckets.length})</option>
          {data.allBuckets.map((b) => <option key={b.key} value={b.key}>{b.name}{b.team ? ` · ${b.team}` : ""}</option>)}
        </select>
        <span className="sub">Buckets are API Monitoring's equivalent of projects. Results are the newest per test, up to the sync limit.</span>
      </div>
      <div className="kpis" style={{ gridTemplateColumns: "repeat(6, 1fr)" }}>
        {kpis.map(([l, v, c]) => <div className="kpi" key={l}><div className="l">{l}</div><div className="v" style={{ color: c }}>{v}</div></div>)}
      </div>
      <div className="grid">
        <Card span={8} title="Runs per day" sub="API Monitoring test runs by outcome">
          {data.daily.length ? <DailyOutcomes data={data.daily} /> : <Empty>No runs in this period.</Empty>}
        </Card>
        <Card span={4} title="Buckets" sub="Click to filter">
          <div className="tw">
            <table className="t">
              <thead><tr><th>Bucket</th><th className="num">Tests</th><th className="num">Pass rate</th><th className="num">Failing</th></tr></thead>
              <tbody>
                {data.buckets.map((b) => (
                  <tr key={b.key} className="r" onClick={() => setBucket(b.key)}>
                    <td className="wr">{b.name}{b.team && <small style={{ display: "block", color: "var(--text2)" }}>{b.team}</small>}</td>
                    <td className="num">{b.tests}</td><td className="num">{fmtPct(b.passRate, 1)}</td>
                    <td className="num">{b.failing ? <span className="tag">{b.failing}</span> : dash}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
        <Card span={12} title="Tests" sub="Failing tests first · the strip shows the last 12 results, oldest to newest">
          <div className="tw">
            <table className="t">
              <thead><tr><th>Test</th><th>Bucket</th><th>Last</th><th>Recent results</th><th className="num">Runs</th><th className="num">Pass rate</th><th className="num">Failed</th><th className="num">Avg time</th><th>Regions</th><th className="num">Last run</th></tr></thead>
              <tbody>
                {data.tests.map((r) => (
                  <tr key={r.id}>
                    <td className="wr"><b>{r.name}</b></td><td className="wr">{r.bucket}</td>
                    <td><span className="st" style={{ color: COLOR[r.lastStatus ?? "other"] ?? "var(--sx)" }}><b style={{ background: COLOR[r.lastStatus ?? "other"] ?? "var(--sx)" }}>{r.lastStatus === "passed" ? "✓" : r.lastStatus === "failed" ? "✕" : "?"}</b>{r.lastStatus ?? "no runs"}</span></td>
                    <td><Strip runs={r.recent} /></td><td className="num">{fmtInt(r.runs)}</td><td className="num">{fmtPct(r.passRate, 1)}</td>
                    <td className="num">{r.failed ? <span className="tag">{r.failed}</span> : dash}</td><td className="num">{secs(r.avgDuration)}</td>
                    <td className="wr">{r.regions.join(", ") || dash}</td><td className="num">{fmtAgo(r.lastRun)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
        <Card span={12} title="Recent failures" sub="Newest first, up to 25">
          {data.recentFailures.length ? (
            <div className="tw">
              <table className="t">
                <thead><tr><th>Started</th><th>Test</th><th>Bucket</th><th className="num">Failed assertions</th><th className="num">Took</th><th>Region</th><th>Environment</th></tr></thead>
                <tbody>
                  {data.recentFailures.map((r) => (
                    <tr key={r.id}>
                      <td>{fmtDateTime(r.started, tz)}</td><td className="wr">{r.test}</td><td className="wr">{r.bucket}</td>
                      <td className="num">{r.assertionsFailed || dash}</td><td className="num">{secs(r.duration)}</td><td>{r.region ?? dash}</td><td>{r.environment ?? dash}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <Empty>No failed runs in this period.</Empty>}
        </Card>
      </div>
    </>
  );
}
