import { useMemo, useState } from "react";
import { useTimeline } from "../hooks";
import Chart from "../charts/Chart";
import { axisBase, tooltipBase, useTokens } from "../charts/theme";
import { fmtMs } from "../format";
import { Segmented } from "./ui";
import { tzMinutes } from "../api";
import type { Timeline } from "../types";

type Group = "response" | "users" | "hits" | "errors";
const pad = (n: number) => String(n).padStart(2, "0");

/** Response time (avg, p90, p95, p99, max), virtual users, hits and errors across the duration of one run. */
export default function TimelineChart({ runId }: { runId: number }) {
  const [asked, setAsked] = useState(false);
  const [interval, setInterval] = useState(60);
  const [group, setGroup] = useState<Group>("response");
  const [hide, setHide] = useState<string[]>(["max"]);
  const { data, isLoading, error } = useTimeline(runId, interval, asked);
  const t = useTokens();
  const tz = tzMinutes();

  const option = useMemo(() => {
    if (!data) return {};
    const x = data.t.map((ms) => { const d = new Date(ms + tz * 60000); return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}${data.interval < 60 ? ":" + pad(d.getUTCSeconds()) : ""}`; });
    const line = (name: keyof Timeline, label: string, color: string, extra: object = {}) => ({
      name: label, type: "line", showSymbol: false, smooth: 0.2, lineStyle: { width: 2 }, itemStyle: { color }, data: data[name], ...extra,
    });
    const series = group === "response"
      ? ([["avg", "Avg", t.cat[0]], ["p90", "p90", t.cat[2]], ["p95", "p95", t.cat[1]], ["p99", "p99", t.cat[3]], ["max", "Max", t.cat[4]]] as const).filter(([k]) => !hide.includes(k)).map(([k, l, c]) => line(k, l, c))
      : group === "users" ? [line("users", "Virtual users", t.cat[6], { areaStyle: { opacity: 0.15 } })]
      : group === "hits" ? [line("hits", "Hits / interval", t.cat[2], { areaStyle: { opacity: 0.15 } })]
      : [line("errors", "Errors / interval", t.serious, { areaStyle: { opacity: 0.15 } })];
    return {
      grid: { left: 52, right: 14, top: 26, bottom: 24 },
      legend: { top: 0, left: 0, textStyle: { color: t.text2 }, itemWidth: 14, itemHeight: 3, icon: "roundRect" },
      tooltip: { ...tooltipBase(t), trigger: "axis", valueFormatter: (v: number) => (group === "response" ? fmtMs(v) : String(Math.round(v * 10) / 10)) },
      xAxis: { type: "category", data: x, ...axisBase(t), splitLine: { show: false }, boundaryGap: false },
      yAxis: { type: "value", ...axisBase(t), axisLine: { show: false }, axisLabel: { color: t.text2, formatter: (v: number) => (group === "response" ? fmtMs(v) : String(v)) } },
      series,
    };
  }, [data, group, hide, t, tz]);

  if (!asked) return <button className="btn" onClick={() => setAsked(true)}>Load time series (response time, users, hits, errors)</button>;
  return (
    <div style={{ margin: "14px 0" }}>
      <div className="filters">
        <h3 style={{ margin: 0 }}>During the run</h3><span className="sp" />
        <Segmented value={group} onChange={setGroup} options={[{ v: "response", l: "Response time" }, { v: "users", l: "Users" }, { v: "hits", l: "Hits" }, { v: "errors", l: "Errors" }]} />
        <Segmented value={interval} onChange={setInterval} options={[{ v: 60, l: "1 min" }, { v: 10, l: "10 s" }]} />
      </div>
      {group === "response" && (
        <div className="chips" style={{ marginBottom: 6 }}>
          {["avg", "p90", "p95", "p99", "max"].map((k) => (
            <button key={k} className={`chip ${hide.includes(k) ? "" : "on"}`} onClick={() => setHide(hide.includes(k) ? hide.filter((x) => x !== k) : [...hide, k])}>{k === "max" ? "Max" : k}</button>
          ))}
        </div>
      )}
      {isLoading ? <p className="sub">Loading from BlazeMeter…</p> : error ? <p className="err">{String(error)}</p> : data && data.t.length ? <Chart option={option} height={230} label="Run time series" /> : <p className="note">BlazeMeter returned no time-series points for this run.</p>}
    </div>
  );
}
