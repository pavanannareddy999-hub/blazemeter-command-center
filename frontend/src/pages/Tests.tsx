import { useMemo, useState } from "react";
import { useTests } from "../hooks";
import { Card, Empty, Sparkline } from "../components/ui";
import { fmtInt, fmtMs, fmtPct, fmtAgo, dash } from "../format";
import { useStore } from "../store";
import type { TestRow } from "../types";

type K = "test" | "project" | "n" | "passRate" | "avg" | "p90" | "errPct" | "sla" | "trend" | "last";
const val = (r: TestRow, k: K): number | string => {
  switch (k) {
    case "test": return r.test.toLowerCase();
    case "project": return r.project.toLowerCase();
    case "trend": return r.trend ?? -Infinity;
    default: return (r.agg[k] as number | null) ?? -Infinity;
  }
};

export default function Tests() {
  const { data, isLoading } = useTests();
  const openSla = useStore((s) => s.openSlaModal);
  const fn = useStore((s) => s.filters.area) === "functional";  // functional runs carry no response-time metrics
  const [sort, setSort] = useState<{ k: K; desc: boolean }>({ k: "n", desc: true });
  const rows = useMemo(() => {
    const items = [...(data?.items ?? [])];
    items.sort((a, b) => { const x = val(a, sort.k), y = val(b, sort.k); return (x < y ? -1 : x > y ? 1 : 0) * (sort.desc ? -1 : 1); });
    return items;
  }, [data, sort]);
  if (isLoading || !data) return <Empty>Loading…</Empty>;
  if (!rows.length) return <Empty />;
  const th = (k: K, l: string, num = true) => (
    <th className={`s ${num ? "num" : ""}`} onClick={() => setSort({ k, desc: sort.k === k ? !sort.desc : k !== "test" && k !== "project" })}>
      {l}{sort.k === k ? (sort.desc ? " ▼" : " ▲") : ""}
    </th>
  );
  return (
    <Card title="Tests" sub={fn ? `${rows.length} tests` : `${rows.length} tests · trend compares the first and second half of the period (p90)`}>
      <div className="tw">
        <table className="t">
          <thead><tr>
            {th("test", "Test", false)}{th("project", "Project", false)}{th("n", "Runs")}{th("passRate", "Pass rate")}
            {!fn && <>{th("avg", "Avg")}{th("p90", "p90")}{th("errPct", "Error %")}{th("sla", "SLA")}{th("trend", "p90 trend")}</>}{th("last", "Last run")}{!fn && <><th>Trend line</th><th>SLA</th></>}
          </tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key}>
                <td className="wr">{r.test}</td><td className="wr">{r.project}</td><td className="num">{fmtInt(r.agg.n)}</td>
                <td className="num">{fmtPct(r.agg.passRate, 0)}</td>
                {!fn && <><td className="num">{fmtMs(r.agg.avg)}</td><td className="num">{fmtMs(r.agg.p90)}</td>
                <td className="num">{fmtPct(r.agg.errPct, 2)}</td>
                <td className="num">{r.agg.sla ? <span className="tag">{r.agg.sla}</span> : dash}</td>
                <td className="num">{r.trend == null ? dash : <span className={`dl ${Math.abs(r.trend) < 5 ? "n" : r.trend > 0 ? "b" : "g"}`}>{r.trend > 0 ? "▲" : "▼"} {Math.min(Math.abs(r.trend), 999).toFixed(0)}%</span>}</td></>}
                <td className="num">{fmtAgo(r.agg.last)}</td>
                {!fn && <><td><Sparkline values={r.spark} color="var(--s2)" /></td>
                <td><button className="tv" onClick={() => openSla(`test:${r.key}`)} title="Set SLA limits for this test">Edit</button></td></>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
