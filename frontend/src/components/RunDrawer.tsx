import { useEffect, useMemo, useState } from "react";
import { useRunDetail } from "../hooks";
import { useStore } from "../store";
import { tzMinutes } from "../api";
import { StatusPill } from "./ui";
import { SLA_LABEL } from "./SlaPopover";
import TimelineChart from "./TimelineChart";
import { dash, fmtBytes, fmtDateTime, fmtDur, fmtInt, fmtMs, fmtPct } from "../format";

export default function RunDrawer() {
  const id = useStore((s) => s.runId);
  const close = () => useStore.getState().openRun(null);
  const { data, isLoading, error } = useRunDetail(id);
  const sla = Number(useStore((s) => s.filters.sla.p90)) || Infinity;
  const [sort, setSort] = useState<"samples" | "avg" | "p90" | "err">("p90");
  const [q, setQ] = useState("");

  useEffect(() => {
    if (id == null) return;
    const h = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [id]);

  const labels = useMemo(() => {
    const rows = (data?.labels ?? []).filter((l) => l.label !== "ALL" && l.label.toLowerCase().includes(q.toLowerCase()));
    return rows.sort((a, b) => (b[sort] ?? -1) - (a[sort] ?? -1));
  }, [data, sort, q]);
  const r = data?.run;
  const fn = r?.area === "functional";
  const maxP95 = Math.max(1, ...labels.map((l) => l.p90 ?? 0));
  const tz = tzMinutes();

  return (
    <>
      {id != null && <div style={{ position: "fixed", inset: 0, zIndex: 49, background: "rgba(0,0,0,.35)" }} onClick={close} />}
      <aside className={`drawer ${id != null ? "open" : ""}`} aria-hidden={id == null}>
        <button className="mclose" onClick={close} aria-label="Close">✕</button>
        {id != null && (isLoading ? <p className="sub">Loading run…</p> : error ? <p className="err">{String(error)}</p> : r && (
          <>
            <h2 style={{ margin: "0 0 4px" }}>{r.name}</h2>
            <div className="sub">{r.projectLabel} · {r.testName} · {fmtDateTime(r.created, tz)} · #{r.id}</div>
            <div style={{ margin: "10px 0" }}><StatusPill status={r.status} /> {r.breaches.map((k) => <span key={k} className="tag" style={{ marginRight: 4 }}>SLA: {SLA_LABEL[k] ?? k}</span>)}</div>
            {fn ? <div className="dk">{[["Duration", fmtDur(r.duration)], ["Browser/location", r.locations.join(", ") || dash]].map(([k, v]) => <div key={k}><small>{k}</small><b>{v}</b></div>)}</div> : !r.hits ? <p className="note">{r.status === "running" ? "Run in progress – results appear once it finishes." : "No result data was returned for this run."}</p> : (
              <div className="dk">
                {[["Avg", fmtMs(r.avg)], ["p90", fmtMs(r.p90)], ["p95", fmtMs(r.p95)], ["p99", fmtMs(r.p99)], ["Max", fmtMs(r.max)], ["Error rate", fmtPct(r.errPct, 2)],
                  ["Hits", fmtInt(r.hits)], ["Throughput", r.tput ? r.tput.toFixed(1) + "/s" : dash], ["Peak users", fmtInt(r.users)], ["Duration", fmtDur(r.duration)],
                  ["Data", fmtBytes(r.bytes)]].map(([k, v]) => <div key={k}><small>{k}</small><b>{v}</b></div>)}
              </div>
            )}
            <div className="sub" style={{ marginBottom: 10 }}>
              {r.scenarios.length > 0 && <>Scenarios: {r.scenarios.join(", ")} · </>}{r.tags.length > 0 && <>Tags: {r.tags.join(", ")} · </>}Locations: {r.locations.join(", ") || dash}
            </div>
            {!fn && r.hits > 0 && r.status !== "running" && <TimelineChart key={r.id} runId={r.id} />}
            {!fn && r.hits > 0 && (
              <>
                <div className="filters">
                  <h3 style={{ margin: 0 }}>Transactions</h3><span className="sp" />
                  <input type="search" placeholder="Filter…" value={q} onChange={(e) => setQ(e.target.value)} />
                  <select value={sort} onChange={(e) => setSort(e.target.value as typeof sort)}>
                    <option value="p90">Slowest p90</option><option value="avg">Slowest avg</option><option value="err">Most errors</option><option value="samples">Most samples</option>
                  </select>
                </div>
                {labels.length ? (
                  <div className="tw">
                    <table className="t">
                      <thead><tr><th>Transaction</th><th className="num">Samples</th><th className="num">Avg</th><th className="num">p90</th><th className="num">Error %</th><th style={{ width: 90 }} /></tr></thead>
                      <tbody>
                        {labels.map((l) => (
                          <tr key={l.label}>
                            <td className="wr">{l.label}</td><td className="num">{fmtInt(l.samples)}</td><td className="num">{fmtMs(l.avg)}</td>
                            <td className="num" style={{ color: (l.p90 ?? 0) > sla ? "var(--crit)" : undefined }}>{fmtMs(l.p90)}</td>
                            <td className="num">{fmtPct(l.err, 2)}</td>
                            <td><div className="tr" style={{ height: 8, background: "var(--surf2)", borderRadius: 4 }}><div style={{ height: "100%", width: `${((l.p90 ?? 0) / maxP95) * 100}%`, background: (l.p90 ?? 0) > sla ? "var(--crit)" : "var(--s1)", borderRadius: 4 }} /></div></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : <p className="note">No per-transaction data available for this run.</p>}
              </>
            )}
          </>
        ))}
      </aside>
    </>
  );
}
