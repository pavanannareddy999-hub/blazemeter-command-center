/** Trend analysis helpers: a rolling "normal range" per point, anomaly flags and degradation ranking.
 *  Same ideas as the Regressions tab: a baseline from earlier runs, a percentage threshold and absolute noise floors. */

export const FLOOR: Record<string, number> = { avg: 50, p90: 50, p95: 50, p99: 50, max: 100, err: 0.5, tput: 0, samples: 0 };
const NOISE_FACTOR: Record<string, number> = { max: 2 };
export const THRESHOLD = 15; // percent
export const higherIsBetter = (m: string) => m === "tput";

const clean = (v: (number | null | undefined)[]) => v.filter((n): n is number => n != null && isFinite(n));
export const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b), h = s.length >> 1;
  return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2;
};
const mad = (xs: number[], m: number) => median(xs.map((x) => Math.abs(x - m))) ?? 0;

/** How far a value may stray from the baseline before it counts as different. */
const spread = (base: number, others: number[], metric: string) =>
  Math.max(2.5 * 1.4826 * mad(others, base), (Math.abs(base) * THRESHOLD) / 100, FLOOR[metric] ?? 0) * (NOISE_FACTOR[metric] ?? 1);

/** `z`: distance from the baseline in units of the allowed spread, signed so that positive always means worse (|z| > 1 = outside the band). */
export interface Band { lo: (number | null)[]; hi: (number | null)[]; bad: boolean[]; z: (number | null)[] }

/** For every point: the normal range from the (up to) `window` points before it. Needs `minPrev` earlier values. */
export function band(values: (number | null)[], metric: string, window = 10, minPrev = 4): Band {
  const lo: (number | null)[] = [], hi: (number | null)[] = [], bad: boolean[] = [], z: (number | null)[] = [];
  values.forEach((v, i) => {
    const prev = clean(values.slice(Math.max(0, i - window), i));
    if (prev.length < minPrev) { lo.push(null); hi.push(null); bad.push(false); z.push(null); return; }
    const m = median(prev)!, sp = spread(m, prev, metric);
    lo.push(Math.max(0, m - sp)); hi.push(m + sp);  // none of these metrics can go below zero
    bad.push(v != null && (higherIsBetter(metric) ? v < m - sp : v > m + sp));
    z.push(v == null ? null : ((higherIsBetter(metric) ? m - v : v - m) / sp));
  });
  return { lo, hi, bad, z };
}

export interface Degradation { latest: number; base: number; pct: number; bad: boolean }

/** Latest value (median of the newest 3 points, so one blip does not decide) against the earlier baseline. */
export function degradation(values: (number | null)[], metric: string): Degradation | null {
  const all = clean(values);
  if (all.length < 6) return null;
  const recent = all.slice(-3), earlier = all.slice(0, -3).slice(-10);
  const latest = median(recent)!, base = median(earlier)!;
  if (!base) return null;
  const diff = latest - base, pct = (diff / base) * 100;
  const worse = higherIsBetter(metric) ? -diff : diff;
  const bad = worse > 0 && (worse / Math.abs(base)) * 100 >= THRESHOLD * (NOISE_FACTOR[metric] ?? 1) && worse >= (FLOOR[metric] ?? 0);
  return { latest, base, pct, bad };
}

/** How many of the points break a limit (lower-is-better metrics only). */
export const breaches = (values: (number | null)[], limit: number | undefined, metric: string) =>
  limit == null || higherIsBetter(metric) ? null : { n: clean(values).filter((v) => v > limit).length, of: clean(values).length };
