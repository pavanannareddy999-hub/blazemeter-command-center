import { useMemo } from "react";
import { useTxErrors } from "../../hooks";
import { Card, Empty } from "../../components/ui";
import Chart from "../../charts/Chart";
import { axisBase, catColor, tooltipBase, useTokens } from "../../charts/theme";
import { dash, fmtAgo, fmtDateTime, fmtInt } from "../../format";
import { tzMinutes } from "../../api";
import { useStore } from "../../store";

/** Which transactions produce the errors, run by run, and what the errors say (BlazeMeter's errors report). */
export default function ErrorsPanel({ runs }: { runs: number }) {
  const t = useTokens();
  const openRun = useStore((s) => s.openRun);
  const { data, isLoading, isFetching, refetch, error } = useTxErrors(runs, true);

  const option = useMemo(() => {
    if (!data) return {};
    const tz = tzMinutes();
    return {
      grid: { left: 52, right: 16, top: 30, bottom: 30 },
      legend: { top: 0, left: 0, textStyle: { color: t.text2 }, itemWidth: 10, itemHeight: 10, icon: "roundRect", type: "scroll" },
      tooltip: { ...tooltipBase(t), trigger: "axis", axisPointer: { type: "shadow", shadowStyle: { color: "rgba(128,128,128,.12)" } }, valueFormatter: (v: number) => `${fmtInt(v)} errors` },
      xAxis: { type: "category", data: data.runs.map((r) => fmtDateTime(r.created, tz).replace(/ \d{4},/, "")), ...axisBase(t), splitLine: { show: false } },
      yAxis: { type: "value", minInterval: 1, ...axisBase(t), axisLine: { show: false } },
      series: data.byTransaction.map((x, i) => ({
        name: x.label, type: "bar", stack: "e", barMaxWidth: 22, data: x.series,
        itemStyle: { color: x.other ? t.sx : catColor(t, i), borderColor: t.surf, borderWidth: 1 },
      })),
    };
  }, [data, t]);

  if (error) return <Card title="Errors"><Empty>{String(error)}</Empty></Card>;
  if (isLoading || !data) return <Card title="Errors"><Empty>Loading…</Empty></Card>;
  return (
    <Card title="Errors by transaction" sub="Number of failed samples per run, stacked by transaction · click a bar to open the run">
      {data.pending > 0 && (
        <div className="banner" role="status">Loading error details… {data.fetchErrors.length > 0 && <>BlazeMeter returned: {data.fetchErrors[0]} <button className="tv" disabled={isFetching} onClick={() => refetch()}>Retry</button></>}</div>
      )}
      {!data.byTransaction.length ? <Empty>No errors in these runs.</Empty> : (
        <>
          <Chart option={option} height={260} label="Errors per run by transaction" onClick={(p) => p.dataIndex != null && data.runs[p.dataIndex] && openRun(data.runs[p.dataIndex].id)} />
          <h4 style={{ margin: "14px 0 6px" }}>What the errors say</h4>
          {data.messagesFailed && !data.messages.length ? (
            <p className="sub">BlazeMeter's error report could not be read ({data.fetchErrors[0] ?? "no details"}). The counts above come from the transaction statistics and are still correct.</p>
          ) : !data.messages.length ? <p className="sub">{data.pending ? "Loading…" : "BlazeMeter returned no error messages for these runs."}</p> : (
            <div className="tw">
              <table className="t">
                <thead><tr><th>Error</th><th>Code</th><th>Transactions</th><th className="num">Count</th><th className="num">Runs</th><th className="num">Last seen</th></tr></thead>
                <tbody>
                  {data.messages.map((m) => (
                    <tr key={`${m.message}|${m.code}`}>
                      <td className="wr"><b>{m.message}</b></td><td>{m.code ?? dash}</td><td className="wr">{m.labels.join(", ") || dash}</td>
                      <td className="num">{fmtInt(m.count)}</td><td className="num">{m.runs}</td><td className="num">{fmtAgo(m.lastRun)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="sub" style={{ margin: "6px 0 0" }}>Messages cover the newest {data.messagesFrom} run{data.messagesFrom === 1 ? "" : "s"} that had errors.</p>
        </>
      )}
    </Card>
  );
}
