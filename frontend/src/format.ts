export const dash = "–";
const nf = new Intl.NumberFormat("en-US");

export const fmtInt = (v: number | null | undefined) => (v == null ? dash : nf.format(Math.round(v)));
export function fmtCompact(v: number | null | undefined): string {
  if (v == null) return dash;
  const a = Math.abs(v);
  if (a >= 1e9) return (v / 1e9).toFixed(a >= 1e10 ? 0 : 1) + "B";
  if (a >= 1e6) return (v / 1e6).toFixed(a >= 1e7 ? 0 : 1) + "M";
  if (a >= 1e4) return (v / 1e3).toFixed(0) + "k";
  if (a >= 1e3) return (v / 1e3).toFixed(1) + "k";
  return String(Math.round(v));
}
export function fmtMs(v: number | null | undefined): string {
  if (v == null) return dash;
  if (v >= 10000) return (v / 1000).toFixed(1) + " s";
  if (v >= 1000) return (v / 1000).toFixed(2) + " s";
  return Math.round(v) + " ms";
}
export const fmtPct = (v: number | null | undefined, d = 1) => (v == null ? dash : v.toFixed(d) + "%");
export const fmtRate = (v: number | null | undefined) => (v == null ? dash : (v >= 100 ? v.toFixed(0) : v.toFixed(1)) + "/s");
export function fmtDur(sec: number | null | undefined): string {
  if (!sec) return dash;
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = Math.round(sec % 60);
  return h ? `${h}h ${m}m` : m ? `${m}m ${s}s` : `${s}s`;
}
export function fmtBytes(b: number | null | undefined): string {
  if (b == null) return dash;
  const u = ["B", "KB", "MB", "GB", "TB"];
  let i = 0, v = b;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return v.toFixed(i ? 1 : 0) + " " + u[i];
}

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** Epoch ms -> parts in the viewer's timezone (minutes east of UTC). */
const parts = (ms: number, tz: number) => new Date(ms + tz * 60000);
export const fmtDay = (ms: number, tz: number) => { const d = parts(ms, tz); return `${d.getUTCDate()} ${MON[d.getUTCMonth()]}`; };
export function fmtDateTime(ms: number, tz: number): string {
  const d = parts(ms, tz);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCDate()} ${MON[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
}
export function fmtAgo(ms: number | null | undefined): string {
  if (!ms) return "never";
  const s = Math.max(0, (Date.now() - ms * (ms < 1e12 ? 1000 : 1)) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return Math.floor(s / 60) + " min ago";
  if (s < 86400) return Math.floor(s / 3600) + " h ago";
  return Math.floor(s / 86400) + " d ago";
}

/** Percentage change, capped so a tiny base never prints absurd numbers. */
export function deltaPct(cur: number | null | undefined, prev: number | null | undefined): number | null {
  if (cur == null || prev == null || prev === 0) return null;
  return ((cur - prev) / Math.abs(prev)) * 100;
}
export function fmtDelta(d: number | null): string {
  if (d == null) return "";
  if (Math.abs(d) > 999) return d > 0 ? "▲ >999%" : "▼ >999%";
  if (Math.abs(d) < 0.5) return "● flat";
  return (d > 0 ? "▲ " : "▼ ") + Math.abs(d).toFixed(Math.abs(d) < 10 ? 1 : 0) + "%";
}

export const STATUS: Record<string, { label: string; color: string; icon: string }> = {
  passed: { label: "Passed", color: "var(--good)", icon: "✓" },
  failed: { label: "Failed", color: "var(--crit)", icon: "✕" },
  error: { label: "Error", color: "var(--serious)", icon: "!" },
  running: { label: "Running", color: "var(--warn)", icon: "…" },
  unknown: { label: "Unknown", color: "var(--sx)", icon: "?" },
};
export const OUTCOME_COLOR: Record<string, string> = {
  Passed: "--good", Failed: "--crit", Error: "--serious", Running: "--warn", Unknown: "--sx",
};

export const METRIC_LABEL: Record<string, string> = { avg: "Avg", p90: "p90", p95: "p95", p99: "p99", max: "Max", err: "Error %", tput: "Throughput" };
export function fmtMetric(key: string, v: number | null | undefined): string {
  if (v == null) return dash;
  return key === "err" ? fmtPct(v, 2) : key === "tput" ? fmtRate(v) : fmtMs(v);
}
/** Signed percentage for a metric delta chip; returns "new" when the base was zero. */
export function fmtSigned(d: number | null): string {
  if (d == null) return "new";
  if (Math.abs(d) >= 1000) return d > 0 ? ">+999%" : "<−999%";
  return (d > 0 ? "+" : d < 0 ? "−" : "") + Math.abs(d).toFixed(Math.abs(d) < 10 ? 1 : 0) + "%";
}
