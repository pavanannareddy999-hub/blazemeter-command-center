import { useOverview } from "../hooks";
import { useStore } from "../store";
import { Card, Empty, HBar } from "../components/ui";
import Kpis from "../components/Kpis";
import Attention from "../components/Attention";
import Heat, { binLabels } from "../components/Heat";
import { ErrorLine, LatencyLines, OutcomeBars, ScatterUsers } from "../charts/charts";
import { fmtInt, fmtMs, fmtPct } from "../format";
import { catColor, useTokens } from "../charts/theme";

export default function Overview() {
  const { data, isLoading } = useOverview();
  const f = useStore((s) => s.filters);
  const setFilters = useStore((s) => s.setFilters);
  const openRun = useStore((s) => s.openRun);
  const setTab = useStore((s) => s.setTab);
  const t = useTokens();
  if (isLoading || !data) return <Empty>Loading…</Empty>;
  if (!data.kpi.cur.n) return <Empty>{f.area === "functional" ? "No functional runs match the current filters. Functional runs appear after a sync finds GUI or API functional tests in your projects." : undefined}</Empty>;
  const { cur, prev } = data.kpi;
  const slaP90 = f.sla.p90 ? Number(f.sla.p90) : undefined;
  const slaErr = f.sla.err ? Number(f.sla.err) : undefined;
  const total = data.projects.reduce((s, p) => s + p.agg.n, 0);

  if (f.area === "functional") {
    const rate = (n: number | null) => (n == null ? 0 : n);
    const projects = data.projects.filter((p) => p.agg.n >= 3).sort((a, b) => rate(a.agg.passRate) - rate(b.agg.passRate)).slice(0, 8);
    const tests = data.tests.filter((x) => x.agg.n >= 3).sort((a, b) => rate(a.agg.passRate) - rate(b.agg.passRate)).slice(0, 8);
    const pc = (v: number | null) => (v != null && v < 80 ? "var(--crit)" : v != null && v < 95 ? "var(--warn)" : "var(--good)");
    return (
      <>
        <Kpis cur={cur} prev={prev} buckets={data.buckets} />
        <div style={{ marginBottom: 14 }}><Attention /></div>
        <div className="grid">
          <Card span={8} title="Runs over time" sub={`${data.buckets.weekly ? "Weekly" : "Daily"} functional runs by outcome`}>
            <OutcomeBars buckets={data.buckets} />
          </Card>
          <Card span={4} title="Busiest projects" sub={`Top ${Math.min(10, data.projects.length)} of ${data.projects.length} projects · ${total} runs · click to filter`}>
            <HBar onPick={(k) => setFilters({ projects: [Number(k)] })}
              rows={data.projects.slice(0, 10).map((p, i) => ({ key: String(p.id), label: p.label, value: p.agg.n, text: fmtInt(p.agg.n), color: catColor(t, i) }))} />
          </Card>
          <Card span={6} title="Least reliable tests" sub="Lowest pass rate first · tests with at least 3 runs">
            {tests.length ? <HBar rows={tests.map((x) => ({ key: x.key, label: x.test, sub: x.project, value: rate(x.agg.passRate), text: `${fmtPct(x.agg.passRate, 0)} · ${x.agg.n} runs`, color: pc(x.agg.passRate) }))} /> : <Empty>Not enough runs yet.</Empty>}
          </Card>
          <Card span={6} title="Pass rate by project" sub="Lowest first · projects with at least 3 runs">
            {projects.length ? <HBar rows={projects.map((p) => ({ key: String(p.id), label: p.label, value: rate(p.agg.passRate), text: `${fmtPct(p.agg.passRate, 0)} · ${p.agg.n} runs`, color: pc(p.agg.passRate) }))}
              onPick={(k) => setFilters({ projects: [Number(k)] })} /> : <Empty>Not enough runs yet.</Empty>}
          </Card>
        </div>
      </>
    );
  }

  return (
    <>
      <Kpis cur={cur} prev={prev} buckets={data.buckets} />
      <div style={{ marginBottom: 14 }}><Attention /></div>
      <div className="grid">
        <Card span={8} title="Runs over time" sub={`${data.buckets.weekly ? "Weekly" : "Daily"} runs by outcome`}>
          <OutcomeBars buckets={data.buckets} />
        </Card>
        <Card span={4} title="Busiest projects" sub={`Top ${Math.min(10, data.projects.length)} of ${data.projects.length} projects · ${total} runs · click to filter`}>
          <HBar
            onPick={(k) => setFilters({ projects: [Number(k)] })}
            rows={data.projects.slice(0, 10).map((p, i) => ({ key: String(p.id), label: p.label, value: p.agg.n, text: fmtInt(p.agg.n), color: catColor(t, i) }))}
          />
        </Card>
        <Card span={8} title="Response time" sub="Hit-weighted average, p90 and p99 per period">
          <LatencyLines buckets={data.buckets} sla={slaP90} />
        </Card>
        <Card span={4} title="Error rate" sub="Failed requests ÷ total requests">
          <ErrorLine buckets={data.buckets} sla={slaErr} height={260} />
        </Card>
        <Card span={7} title="p90 by project over time" sub="Darker = slower. Hover a cell for the value.">
          {data.heat.rows.length ? (
            <Heat rows={data.heat.rows} cols={binLabels(data.heat.binStarts)} matrix={data.heat.matrix} format={fmtMs} legend={["faster", "slower"]} />
          ) : <Empty>No data</Empty>}
        </Card>
        <Card span={5} title="Load vs latency" sub="Each dot is a run · click to open">
          <ScatterUsers points={data.scatter} sla={slaP90} onPick={openRun} />
        </Card>
        <Card span={12} title="Slowest tests" sub="By p90 in the selected period" right={<button className="tv" onClick={() => setTab("tests")}>All tests →</button>}>
          <HBar
            rows={[...data.tests].sort((a, b) => (b.agg.p90 ?? 0) - (a.agg.p90 ?? 0)).slice(0, 8).map((x) => ({
              key: x.key, label: x.test, sub: x.project, value: x.agg.p90 ?? 0, text: `${fmtMs(x.agg.p90)} · ${fmtPct(x.agg.errPct, 1)} err`,
              color: (x.agg.p90 ?? 0) > (slaP90 ?? Infinity) ? "var(--crit)" : "var(--s1)",
            }))}
          />
        </Card>
      </div>
    </>
  );
}
