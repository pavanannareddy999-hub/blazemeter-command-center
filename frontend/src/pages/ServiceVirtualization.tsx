import { useMemo, useState } from "react";
import { useAppState, useSv } from "../hooks";
import { useStore } from "../store";
import { tzMinutes } from "../api";
import { Card, Empty, HBar, useDebounced } from "../components/ui";
import Chart from "../charts/Chart";
import { axisBase, catColor, tooltipBase, useTokens } from "../charts/theme";
import { dash, fmtAgo, fmtDateTime, fmtDay, fmtInt } from "../format";
import type { SvItem } from "../types";

type K = "name" | "service" | "created" | "updated" | "createdBy";

function Weekly({ data }: { data: { t: number; n: number }[] }) {
  const t = useTokens();
  const option = useMemo(() => ({
    grid: { left: 36, right: 12, top: 12, bottom: 26 },
    tooltip: { ...tooltipBase(t), trigger: "axis", axisPointer: { type: "shadow", shadowStyle: { color: "rgba(128,128,128,.12)" } },
      valueFormatter: (v: number) => `${v} service${v === 1 ? "" : "s"} updated` },
    xAxis: { type: "category", data: data.map((d) => `wk ${fmtDay(d.t, tzMinutes())}`), ...axisBase(t), splitLine: { show: false } },
    yAxis: { type: "value", minInterval: 1, ...axisBase(t), axisLine: { show: false } },
    series: [{ type: "bar", barMaxWidth: 26, data: data.map((d) => d.n), itemStyle: { color: t.cat[0], borderRadius: [4, 4, 0, 0] } }],
  }), [data, t]);
  return <Chart option={option} height={240} label="Virtual services updated per week" />;
}

export default function ServiceVirtualization() {
  const [q, setQ] = useState("");
  const dq = useDebounced(q, 300);
  const { data, isLoading } = useSv(dq);
  const { data: state } = useAppState();
  const [sort, setSort] = useState<{ k: K; desc: boolean }>({ k: "updated", desc: true });
  const days = useStore((s) => s.filters.days);
  const t = useTokens();
  const rows = useMemo(() => {
    const items = [...(data?.items ?? [])];
    const v = (r: SvItem) => (sort.k === "created" || sort.k === "updated" ? r[sort.k] : String(r[sort.k] ?? "").toLowerCase());
    items.sort((a, b) => (v(a) < v(b) ? -1 : v(a) > v(b) ? 1 : 0) * (sort.desc ? -1 : 1));
    return items;
  }, [data, sort]);
  const tz = tzMinutes();
  if (isLoading || !data) return <Empty>Loading…</Empty>;
  if (!data.kpi.services) {
    return <Empty>{state?.problems.sv ? `Virtual services could not be read: ${state.problems.sv}` : "No virtual services were found in the synced workspaces."}</Empty>;
  }
  const th = (k: K, l: string) => (
    <th className="s" onClick={() => setSort({ k, desc: sort.k === k ? !sort.desc : k === "created" || k === "updated" })}>{l}{sort.k === k ? (sort.desc ? " ▼" : " ▲") : ""}</th>
  );
  const per = days ? `last ${days} days` : "all time";
  const kpis: [string, number][] = [["Virtual services", data.kpi.services], [`Created (${per})`, data.kpi.createdInPeriod],
    [`Updated (${per})`, data.kpi.updatedInPeriod], ["People building them", data.kpi.creators], ["Workspaces", data.kpi.workspaces]];

  return (
    <>
      <p className="sub" style={{ margin: "0 0 12px" }}>BlazeMeter's Service Virtualization API lists virtual services but does not report runs or response times for them, so this view shows your inventory and how actively it is maintained.</p>
      <div className="kpis">
        {kpis.map(([l, v]) => <div className="kpi" key={l}><div className="l">{l}</div><div className="v">{fmtInt(v)}</div></div>)}
      </div>
      <div className="grid">
        <Card span={8} title="Services updated per week" sub={`Within the ${per}`}>
          {data.updatesWeekly.length ? <Weekly data={data.updatesWeekly} /> : <Empty>No service was updated in this period.</Empty>}
        </Card>
        <Card span={4} title={data.statusKnown ? "By status" : "Created by"} sub={data.statusKnown ? "As reported by BlazeMeter" : "Top people by number of virtual services"}>
          <HBar rows={(data.statusKnown ? data.byStatus : data.byCreator).map((x, i) => ({ key: x.name, label: x.name, value: x.count, text: String(x.count), color: catColor(t, i) }))} />
        </Card>
        <Card span={12} title="Virtual services" sub={`${rows.length} shown`} right={
          <input type="search" placeholder="Search name, service, owner…" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 240 }} />}>
          <div className="tw">
            <table className="t">
              <thead><tr>{th("name", "Name")}{th("service", "Service")}<th>Description</th>{data.statusKnown && <th>Status</th>}{th("created", "Created")}{th("updated", "Last updated")}{th("createdBy", "Created by")}<th>Updated by</th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td className="wr"><b>{r.name}</b> <span className="sub">#{r.id}</span></td><td className="wr">{r.service ?? dash}</td>
                    <td className="wr" style={{ color: "var(--text2)" }}>{r.description ?? dash}</td>
                    {data.statusKnown && <td>{r.status ?? dash}</td>}
                    <td>{r.created ? fmtDateTime(r.created, tz) : dash}</td>
                    <td title={r.updated ? fmtDateTime(r.updated, tz) : ""}>{r.updated ? fmtAgo(r.updated) : dash}{r.recent ? <span className="tag" style={{ marginLeft: 6 }}>recent</span> : null}</td>
                    <td className="wr">{r.createdBy ?? dash}</td><td className="wr">{r.updatedBy ?? dash}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      </div>
    </>
  );
}
