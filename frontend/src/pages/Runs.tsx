import { useEffect, useState } from "react";
import { useRuns } from "../hooks";
import { useStore } from "../store";
import { api, tzMinutes } from "../api";
import { Card, Empty, StatusPill, useDebounced } from "../components/ui";
import { dash, fmtDateTime, fmtDur, fmtInt, fmtMs, fmtPct } from "../format";

const PAGE = 50;
const COLS: { k: string; l: string; num?: boolean }[] = [
  { k: "created", l: "Started" }, { k: "status", l: "Status" }, { k: "name", l: "Run" }, { k: "project", l: "Project" }, { k: "test", l: "Test" },
  { k: "users", l: "Users", num: true }, { k: "hits", l: "Hits", num: true }, { k: "avg", l: "Avg", num: true }, { k: "p90", l: "p90", num: true },
  { k: "errPct", l: "Error %", num: true }, { k: "duration", l: "Duration", num: true },
];

const FUNCTIONAL_HIDDEN = new Set(["users", "hits", "avg", "p90", "errPct"]);

export default function Runs() {
  const [sort, setSort] = useState("created");
  const [desc, setDesc] = useState(true);
  const [page, setPage] = useState(0);
  const f = useStore((s) => s.filters);
  const setFilters = useStore((s) => s.setFilters);
  const openRun = useStore((s) => s.openRun);
  const cmp = useStore((s) => s.compareIds);
  const toggle = useStore((s) => s.toggleCompare);
  const setTab = useStore((s) => s.setTab);
  const fn = f.area === "functional";
  const cols = fn ? COLS.filter((c) => !FUNCTIONAL_HIDDEN.has(c.k)) : COLS;
  const { data, isLoading } = useRuns(sort, desc, PAGE, page * PAGE);
  const [q, setQ] = useState(f.q);
  const dq = useDebounced(q, 350);
  useEffect(() => { if (dq !== useStore.getState().filters.q) { setFilters({ q: dq }); setPage(0); } }, [dq, setFilters]);
  const tz = tzMinutes();
  const pages = Math.max(1, Math.ceil((data?.total ?? 0) / PAGE));

  const th = (c: (typeof COLS)[number]) => (
    <th key={c.k} className={`s ${c.num ? "num" : ""}`} onClick={() => { if (sort === c.k) setDesc(!desc); else { setSort(c.k); setDesc(true); } setPage(0); }}>
      {c.l}{sort === c.k ? (desc ? " ▼" : " ▲") : ""}
    </th>
  );

  return (
    <Card title="Runs" sub={data ? `${fmtInt(data.total)} runs match` : ""} right={
      <div className="filters" style={{ margin: 0 }}>
        <input type="search" placeholder="Search run, test, project…" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 230 }} />
        {cmp.length >= 2 && <button className="btn pri" onClick={() => setTab("compare")}>Compare {cmp.length} →</button>}
        <a className="btn" href={api.exportUrl("runs", f)} download>⬇ CSV</a>
      </div>
    }>
      {isLoading || !data ? <Empty>Loading…</Empty> : !data.items.length ? <Empty /> : (
        <>
          <div className="tw">
            <table className="t">
              <thead><tr><th /> {cols.map(th)}<th>Tags</th></tr></thead>
              <tbody>
                {data.items.map((r) => (
                  <tr key={r.id} className="r" onClick={() => openRun(r.id)}>
                    <td onClick={(e) => e.stopPropagation()}><input type="checkbox" checked={cmp.includes(r.id)} onChange={() => toggle(r.id)} aria-label={`Compare run ${r.id}`} /></td>
                    <td>{fmtDateTime(r.created, tz)}</td><td><StatusPill status={r.status} />{r.breach && <> <span className="tag">SLA</span></>}</td>
                    <td className="wr">{r.name}</td><td className="wr">{r.projectLabel}</td><td className="wr">{r.testName}</td>
                    {!fn && <><td className="num">{fmtInt(r.users)}</td><td className="num">{r.hits ? fmtInt(r.hits) : dash}</td>
                    <td className="num">{r.hits ? fmtMs(r.avg) : dash}</td><td className="num">{r.hits ? fmtMs(r.p90) : dash}</td>
                    <td className="num">{r.hits ? fmtPct(r.errPct, 2) : dash}</td></>}<td className="num">{fmtDur(r.duration)}</td>
                    <td className="wr">{r.tags.join(", ") || dash}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="filters" style={{ marginTop: 12, justifyContent: "space-between" }}>
            <span className="sub">Page {page + 1} of {pages}{cmp.length ? ` · ${cmp.length} selected for compare` : ""}</span>
            <div>
              <button className="btn" disabled={page === 0} onClick={() => setPage(page - 1)}>← Prev</button>{" "}
              <button className="btn" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>Next →</button>
            </div>
          </div>
        </>
      )}
    </Card>
  );
}
