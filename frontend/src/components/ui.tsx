import { type ReactNode, useEffect, useRef, useState } from "react";
import { STATUS, deltaPct, fmtDelta } from "../format";

export function Card({ title, sub, children, span = 12, right }: { title: string; sub?: string; children: ReactNode; span?: number; right?: ReactNode }) {
  return (
    <section className={`card c${span}`}>
      <header>
        <div><h3>{title}</h3>{sub && <p>{sub}</p>}</div>
        {right}
      </header>
      {children}
    </section>
  );
}

export const Empty = ({ children = "No runs match the current filters." }: { children?: ReactNode }) => <div className="empty">{children}</div>;

export function StatusPill({ status }: { status: string }) {
  const s = STATUS[status] ?? STATUS.unknown;
  return <span className="st" style={{ color: s.color }}><b style={{ background: s.color }}>{s.icon}</b>{s.label}</span>;
}

/** Tiny inline-SVG trend line for KPI tiles and table rows. */
export function Sparkline({ values, color = "var(--s1)", w = 90, h = 22 }: { values: (number | null)[]; color?: string; w?: number; h?: number }) {
  const pts = values.map((v, i) => [i, v] as const).filter((p): p is readonly [number, number] => p[1] != null);
  if (pts.length < 2) return <svg width={w} height={h} aria-hidden />;
  const lo = Math.min(...pts.map((p) => p[1])), hi = Math.max(...pts.map((p) => p[1])), span = hi - lo || 1;
  const x = (i: number) => (i / (values.length - 1)) * (w - 2) + 1;
  const y = (v: number) => h - 3 - ((v - lo) / span) * (h - 6);
  const d = pts.map((p, i) => `${i ? "L" : "M"}${x(p[0]).toFixed(1)},${y(p[1]).toFixed(1)}`).join(" ");
  const last = pts[pts.length - 1];
  return (
    <svg width={w} height={h} aria-hidden>
      <path d={d} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={x(last[0])} cy={y(last[1])} r={2.5} fill={color} />
    </svg>
  );
}

export function Delta({ cur, prev, goodWhen }: { cur: number | null | undefined; prev: number | null | undefined; goodWhen: "up" | "down" | "none" }) {
  const d = deltaPct(cur, prev);
  if (d == null) return null;
  const flat = Math.abs(d) < 0.5;
  const good = goodWhen === "none" || flat ? null : (d > 0) === (goodWhen === "up");
  return <span className={`dl ${flat || good === null ? "n" : good ? "g" : "b"}`}>{fmtDelta(d)}</span>;
}

export function HBar({ rows, color, onPick }: {
  rows: { key: string; label: string; sub?: string; value: number; text: string; color?: string }[];
  color?: string; onPick?: (key: string) => void;
}) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <div>
      {rows.map((r) => (
        <div key={r.key} className="hb" data-go={onPick ? "" : undefined} onClick={() => onPick?.(r.key)} title={r.label}>
          <div className="lbl">{r.label}{r.sub && <small>{r.sub}</small>}</div>
          <div className="tr"><div className="fl" style={{ width: `${(r.value / max) * 100}%`, background: r.color ?? color ?? "var(--s1)" }} /></div>
          <div className="vv">{r.text}</div>
        </div>
      ))}
    </div>
  );
}

export function Segmented<T extends string | number>({ value, options, onChange }: { value: T; options: { v: T; l: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="seg" role="group">
      {options.map((o) => <button key={String(o.v)} className={o.v === value ? "on" : ""} onClick={() => onChange(o.v)}>{o.l}</button>)}
    </div>
  );
}

/** Click-outside helper for popovers. */
export function useOutside<T extends HTMLElement>(open: boolean, close: () => void) {
  const ref = useRef<T>(null);
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) close(); };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, [open, close]);
  return ref;
}

export function useDebounced<T>(value: T, ms = 300): T {
  const [v, setV] = useState(value);
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return v;
}

