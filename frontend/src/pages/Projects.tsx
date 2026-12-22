import { useProjects } from "../hooks";
import { useStore } from "../store";
import { Card, Empty, Sparkline } from "../components/ui";
import { fmtInt, fmtMs, fmtPct, fmtAgo } from "../format";
import { catColor, useTokens } from "../charts/theme";
import { MultiSeriesBars } from "../charts/charts";

export default function Projects() {
  const { data, isLoading } = useProjects();
  const setFilters = useStore((s) => s.setFilters);
  const setTab = useStore((s) => s.setTab);
  const fn = useStore((s) => s.filters.area) === "functional";
  const t = useTokens();
  if (isLoading || !data) return <Empty>Loading…</Empty>;
  if (!data.items.length) return <Empty />;
  const top = data.items.slice(0, 8);
  return (
    <>
      <div className="pgrid">
        {data.items.map((p, i) => (
          <div key={p.id} className="pc" onClick={() => { setFilters({ projects: [p.id] }); setTab("overview"); }}>
            <h4><i style={{ background: catColor(t, i) }} />{p.label}</h4>
            <div className="sub">{p.tests} tests · last run {fmtAgo(p.agg.last)}</div>
            <div className="m">
              <div><b>{fmtInt(p.agg.n)}</b>runs</div>
              <div><b>{fmtPct(p.agg.passRate, 0)}</b>pass</div>
              {fn ? <div><b style={{ color: p.agg.failN ? "var(--crit)" : undefined }}>{fmtInt(p.agg.failN)}</b>failed</div> : <>
              <div><b>{fmtMs(p.agg.p90)}</b>p90</div>
              <div><b style={{ color: p.agg.sla ? "var(--crit)" : undefined }}>{fmtInt(p.agg.sla)}</b>SLA breaches</div></>}
            </div>
            <Sparkline values={p.spark} color={catColor(t, i)} w={260} h={34} />
          </div>
        ))}
      </div>
      <div className="grid">
        <Card span={12} title="Runs per project over time" sub={`Top ${top.length} projects`}>
          <MultiSeriesBars buckets={data.buckets} series={top.map((p) => ({ name: p.label, data: p.series }))} height={300} />
        </Card>
      </div>
    </>
  );
}
