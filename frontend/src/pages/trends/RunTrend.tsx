import { useEffect, useMemo, useRef, useState } from "react";
import { Card, Empty, StatusPill, useOutside } from "../../components/ui";
import Chart from "../../charts/Chart";
import { axisBase, catColor, tooltipBase, useTokens } from "../../charts/theme";
import { tzMinutes } from "../../api";
import { useStore } from "../../store";
import { dash, fmtDateTime, fmtDur, fmtInt, fmtMetric, METRIC_LABEL } from "../../format";
import type { TxTrend } from "../../types";

const METRICS = ["avg", "p90", "p95", "p99", "max", "err", "tput"];
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const short = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

/** Several transactions picked from a drop-down, drawn run by run with the run names along the bottom, and the runs listed underneath. */
export default function RunTrend({ data, metric, onMetric, selected, onSelect }: {
  data: TxTrend; metric: string; onMetric: (m: string) => void; selected: string[]; onSelect: (labels: string[]) => void;
}) {
  const t = useTokens();
  const openRun = useStore((s) => s.openRun);
  const tz = tzMinutes();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [tag, setTag] = useState("");
  const [hl, setHl] = useState<number | null>(null);
  const [rowsShown, setRowsShown] = useState(15);
  const ref = useOutside<HTMLDivElement>(open, () => setOpen(false));
  const hlRef = useRef<HTMLTableRowElement | null>(null);
  useEffect(() => { hlRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }); }, [hl]);

  const all = data.transactions;
  const tags = useMemo(() => [...new Set(data.runs.flatMap((r) => r.tags))].sort(), [data.runs]);
  const idx = useMemo(() => data.runs.map((_, i) => i).filter((i) => !tag || data.runs[i].tags.includes(tag)), [data.runs, tag]);
  const runs = idx.map((i) => data.runs[i]);
  const shown = useMemo(() => all.filter((x) => !q || x.label.toLowerCase().includes(q.toLowerCase())), [all, q]);
  const chosen = selected.filter((l) => all.some((x) => x.label === l));
  const m = metric as keyof TxTrend["transactions"][number]["series"];
  const toggle = (l: string) => onSelect(chosen.includes(l) ? chosen.filter((x) => x !== l) : [...chosen, l]);
  const name = (r: TxTrend["runs"][number]) => r.name || `#${r.id}`;

  const option = useMemo(() => ({
    grid: { left: 60, right: 20, top: 16, bottom: 118 },
    legend: { bottom: 0, textStyle: { color: t.text2 }, itemWidth: 16, itemHeight: 8 },
    tooltip: {
      ...tooltipBase(t), trigger: "axis",
      formatter: (ps: { dataIndex: number; seriesName: string; color: string; value: number | null }[]) => {
        if (!ps.length) return "";
        const r = runs[ps[0].dataIndex];
        return `<b>${esc(name(r))}</b><br/><span style="opacity:.75">${esc(fmtDateTime(r.created, tz))} · #${r.id}</span><br/>` +
          ps.map((p) => `<span style="color:${p.color}">● ${esc(p.seriesName)} : <b>${fmtMetric(metric, p.value)}</b></span>`).join("<br/>");
      },
    },
    xAxis: { type: "category", data: runs.map((r) => short(name(r), 26)), ...axisBase(t), splitLine: { show: true, lineStyle: { type: "dashed", opacity: 0.25 } }, axisLabel: { color: t.text2, rotate: 35, fontSize: 10.5, interval: 0 } },
    yAxis: { type: "value", ...axisBase(t), axisLine: { show: false }, axisLabel: { color: t.text2, formatter: (v: number) => fmtMetric(metric, v) } },
    series: chosen.map((l) => {
      const tx = all.find((x) => x.label === l)!, color = catColor(t, all.indexOf(tx));
      return {
        name: `${l} · ${METRIC_LABEL[metric]}`, type: "line", connectNulls: true, smooth: 0.2, showSymbol: true, symbolSize: 7, lineStyle: { width: 2, color }, itemStyle: { color, borderColor: t.surf, borderWidth: 2 },
        data: idx.map((i) => tx.series[m][i] ?? null),
      };
    }),
  }), [chosen.join("|"), idx.join(","), metric, all, data.runs, t]);  // eslint-disable-line react-hooks/exhaustive-deps

  const newest = [...runs].reverse();
  return (
    <Card title="Transactions across runs" sub="Pick transactions from the list, and a metric. Each point is one run; hover for its name, date and values, click to find it in the list below.">
      <div className="filters" style={{ alignItems: "flex-end" }}>
        <div><div className="sub" style={{ marginBottom: 3 }}>Transactions</div>
          <div className="pick" ref={ref}>
            <button className="btn" style={{ minWidth: 280, textAlign: "left" }} onClick={() => setOpen(!open)} aria-expanded={open}>
              {chosen.length ? `${chosen.length} transaction${chosen.length === 1 ? "" : "s"} selected` : "Select transactions…"} ▾
            </button>
            <div className="pop" hidden={!open} style={{ width: 460 }}>
              <input type="search" placeholder={`Search ${all.length} transactions…`} value={q} onChange={(e) => setQ(e.target.value)} />
              <div className="acts">
                <button onClick={() => onSelect([...new Set([...chosen, ...shown.map((x) => x.label)])])}>Select {q ? "shown" : "all"}</button>
                <button onClick={() => onSelect([])}>Clear all</button>
              </div>
              <div className="lst">
                {shown.map((x) => (
                  <label key={x.label} title={x.label}>
                    <input type="checkbox" checked={chosen.includes(x.label)} onChange={() => toggle(x.label)} />
                    <i style={{ width: 9, height: 9, borderRadius: "50%", flex: "none", background: catColor(t, all.indexOf(x)) }} />
                    <span style={{ overflowWrap: "anywhere" }}>{x.overall ? "ALL (whole test)" : x.label}</span>
                  </label>
                ))}
                {!shown.length && <div className="empty">No transaction matches.</div>}
              </div>
            </div>
          </div>
        </div>
        <div><div className="sub" style={{ marginBottom: 3 }}>Metric</div>
          <select value={metric} onChange={(e) => onMetric(e.target.value)} aria-label="Metric">{METRICS.map((k) => <option key={k} value={k}>{METRIC_LABEL[k]}</option>)}</select></div>
        <div><div className="sub" style={{ marginBottom: 3 }}>Tag</div>
          <select value={tag} onChange={(e) => { setTag(e.target.value); setRowsShown(15); }} aria-label="Tag"><option value="">All runs</option>{tags.map((x) => <option key={x} value={x}>{x}</option>)}</select></div>
      </div>
      {!chosen.length ? <Empty>Select one or more transactions above.</Empty> : !runs.length ? <Empty>No runs carry the tag “{tag}”.</Empty> : (
        <Chart option={option} height={430} label={`${METRIC_LABEL[metric]} of the selected transactions, run by run`}
          onClick={(p) => { const i = p.dataIndex; if (i != null && runs[i]) { setHl(runs[i].id); const k = newest.findIndex((r) => r.id === runs[i].id); if (k >= rowsShown) setRowsShown(k + 1); } }} />
      )}
      <h3 style={{ margin: "14px 0 8px", fontSize: 15 }}>Recent runs{tag ? <> tagged “{tag}”</> : ""} <span className="sub">({Math.min(rowsShown, newest.length)} of latest {newest.length})</span></h3>
      <div className="tw">
        <table className="t">
          <thead><tr><th>Started</th><th>Run</th><th>Tags</th><th>Status</th><th className="num">Duration</th><th className="num">Max users</th><th>Report</th></tr></thead>
          <tbody>
            {newest.slice(0, rowsShown).map((r) => (
              <tr key={r.id} className={`r ${hl === r.id ? "sel" : ""}`} ref={hl === r.id ? hlRef : undefined} onClick={() => openRun(r.id)}>
                <td>{fmtDateTime(r.created, tz)}</td>
                <td className="wr"><b>{name(r)}</b><br /><span className="sub">#{r.id}</span></td>
                <td className="wr">{r.tags.length ? r.tags.map((x) => <span key={x} style={{ marginRight: 4, padding: "1px 8px", borderRadius: 999, background: "var(--surf2)", color: "var(--text2)", fontSize: 11.5 }}>{x}</span>) : dash}</td>
                <td><StatusPill status={r.status as never} /></td>
                <td className="num">{fmtDur(r.duration)}</td><td className="num">{fmtInt(r.users)}</td>
                <td onClick={(e) => e.stopPropagation()}><a href={`https://a.blazemeter.com/app/#/masters/${r.id}`} target="_blank" rel="noreferrer noopener" style={{ color: "var(--s1)" }}>Open in BlazeMeter ↗</a></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {newest.length > rowsShown && <div style={{ marginTop: 8 }}><button className="btn" onClick={() => setRowsShown(rowsShown + 15)}>Show 15 more</button></div>}
    </Card>
  );
}
