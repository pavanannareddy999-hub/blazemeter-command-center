import { useBreakdown } from "../hooks";
import { useStore } from "../store";
import { api } from "../api";
import { Card, Empty, HBar, Segmented, Sparkline } from "../components/ui";
import Heat from "../components/Heat";
import { MultiSeriesBars } from "../charts/charts";
import { fmtInt, fmtMs, fmtPct } from "../format";
import { catColor, useTokens } from "../charts/theme";

const DIMS = [
  { v: "project", l: "Project" }, { v: "test", l: "Test" }, { v: "scenario", l: "Scenario" },
  { v: "tag", l: "Tag" }, { v: "location", l: "Location" }, { v: "outcome", l: "Outcome" }, { v: "month", l: "Month" },
];

export default function Breakdown() {
  const dim = useStore((s) => s.breakdownDim);
  const dim2 = useStore((s) => s.breakdownDim2);
  const setBreakdown = useStore((s) => s.setBreakdown);
  const f = useStore((s) => s.filters);
  const fn = f.area === "functional";
  const setFilters = useStore((s) => s.setFilters);
  const { data, isLoading } = useBreakdown();
  const t = useTokens();

  const pick = (name: string) => {
    if (dim === "tag" && name !== "(untagged)") setFilters({ tag: name });
    else if (dim === "scenario") setFilters({ scn: name });
    else if (dim === "outcome") setFilters({ status: name.toLowerCase() });
    else if (dim === "project") {
      const g = data?.groups.find((x) => x.name === name);
      if (g?.projectId != null) setFilters({ projects: [g.projectId] });
    }
  };

  const groups = data?.groups ?? [];
  const top = groups.slice(0, 8);
  const rest = groups.slice(8);
  const series = [
    ...top.map((g) => ({ name: g.name, data: g.series })),
    ...(rest.length ? [{ name: `Other (${rest.length})`, data: rest[0].series.map((_, i) => rest.reduce((s, g) => s + g.series[i], 0)) }] : []),
  ];

  return (
    <>
      <div className="filters" style={{ marginBottom: 14 }}>
        <span className="sub">Count runs by</span>
        <Segmented value={dim} options={DIMS} onChange={(v) => setBreakdown(v)} />
        <span className="sub" style={{ marginLeft: 10 }}>split by</span>
        <select value={dim2} onChange={(e) => setBreakdown(dim, e.target.value)}>
          {DIMS.filter((d) => d.v !== dim).map((d) => <option key={d.v} value={d.v}>{d.l}</option>)}
        </select>
        <span className="sp" />
        <a className="btn" href={api.exportUrl("breakdown", f, dim)} download>⬇ CSV</a>
      </div>
      {isLoading || !data ? <Empty>Loading…</Empty> : !groups.length ? <Empty /> : (
        <div className="grid">
          <Card span={5} title={`Runs per ${dim}`} sub={`${fmtInt(data.total)} runs · a run with several ${dim}s counts once under each`}>
            <HBar onPick={pick}
              rows={groups.slice(0, 20).map((g, i) => ({ key: g.name, label: g.name, value: g.agg.n, text: fmtInt(g.agg.n), color: catColor(t, i) }))} />
            {groups.length > 20 && <div className="note">+ {groups.length - 20} more in the table below.</div>}
          </Card>
          <Card span={7} title="Over time" sub={`Top ${top.length} by run count${rest.length ? ", rest grouped as Other" : ""}`}>
            <MultiSeriesBars buckets={data.buckets} series={series} height={300} />
          </Card>
          <Card span={12} title={`${DIMS.find((d) => d.v === dim)?.l} × ${DIMS.find((d) => d.v === dim2)?.l}`} sub="Run counts · darker = more runs">
            {data.pivot.rows.length ? (
              <Heat rows={data.pivot.rows} cols={data.pivot.cols} matrix={data.pivot.matrix.map((r) => r.map((v) => (v ? v : null)))} format={(v) => `${v} runs`} legend={["fewer", "more"]} />
            ) : <Empty>No data</Empty>}
          </Card>
          <Card span={12} title="Details">
            <div className="tw">
              <table className="t">
                <thead><tr>
                  <th>{DIMS.find((d) => d.v === dim)?.l}</th><th className="num">Runs</th><th className="num">Pass rate</th>
                  {!fn && <><th className="num">Avg</th><th className="num">p90</th><th className="num">Error %</th><th className="num">SLA breaches</th><th>Trend</th></>}
                </tr></thead>
                <tbody>
                  {groups.map((g) => (
                    <tr key={g.name} className="r" onClick={() => pick(g.name)}>
                      <td className="wr">{g.name}</td><td className="num">{fmtInt(g.agg.n)}</td><td className="num">{fmtPct(g.agg.passRate)}</td>
                      {!fn && <><td className="num">{fmtMs(g.agg.avg)}</td><td className="num">{fmtMs(g.agg.p90)}</td><td className="num">{fmtPct(g.agg.errPct, 2)}</td>
                      <td className="num">{g.agg.sla ? <span className="tag">{g.agg.sla}</span> : "–"}</td>
                      <td><Sparkline values={g.spark} color="var(--s2)" /></td></>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}
    </>
  );
}
