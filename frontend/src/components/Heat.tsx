import { useMemo } from "react";
import { fmtDay } from "../format";
import { tzMinutes } from "../api";

/** CSS-grid heatmap on a one-hue sequential ramp. `format` renders the tooltip value. */
export default function Heat({ rows, cols, matrix, format, legend }: {
  rows: string[]; cols: string[]; matrix: (number | null)[][]; format: (v: number) => string; legend: [string, string];
}) {
  const [lo, hi] = useMemo(() => {
    const all = matrix.flat().filter((v): v is number => v != null);
    return [Math.min(...all), Math.max(...all)];
  }, [matrix]);
  const step = cols.length > 12 ? Math.ceil(cols.length / 8) : 1;
  return (
    <div>
      <div className="heat" style={{ gridTemplateColumns: `minmax(90px,150px) repeat(${cols.length},minmax(18px,1fr))` }}>
        <div />
        {cols.map((c, i) => <div key={i} className="cl">{i % step === 0 ? c : ""}</div>)}
        {rows.map((r, ri) => (
          <div key={r} style={{ display: "contents" }}>
            <div className="rl" title={r}>{r}</div>
            {matrix[ri].map((v, ci) => (
              <div key={ci} className="ce" title={v == null ? `${r} · ${cols[ci]}: no data` : `${r} · ${cols[ci]}: ${format(v)}`}
                style={{ background: v == null ? "var(--surf2)" : `color-mix(in srgb, var(--seq-hi) ${hi === lo ? 50 : 8 + ((v - lo) / (hi - lo)) * 92}%, var(--seq-lo))` }} />
            ))}
          </div>
        ))}
      </div>
      <div className="hleg"><span>{legend[0]}</span><b /><span>{legend[1]}</span></div>
    </div>
  );
}

export const binLabels = (starts: number[]) => starts.map((s) => fmtDay(s, tzMinutes()));
