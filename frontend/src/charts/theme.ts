import { useMemo } from "react";
import { useStore } from "../store";

export interface Tokens {
  text: string; text2: string; grid: string; axis: string; surf: string; surf2: string;
  cat: string[]; good: string; warn: string; serious: string; crit: string; seqLo: string; seqHi: string; sx: string;
}

export function readTokens(): Tokens {
  const cs = getComputedStyle(document.documentElement);
  const g = (n: string) => cs.getPropertyValue(n).trim();
  return {
    text: g("--text"), text2: g("--text2"), grid: g("--grid"), axis: g("--axis"), surf: g("--surf"), surf2: g("--surf2"),
    cat: [1, 2, 3, 4, 5, 6, 7, 8].map((i) => g(`--s${i}`)),
    good: g("--good"), warn: g("--warn"), serious: g("--serious"), crit: g("--crit"), seqLo: g("--seq-lo"), seqHi: g("--seq-hi"), sx: g("--sx"),
  };
}

/** Re-reads the CSS tokens whenever the theme flips. */
export function useTokens(): Tokens {
  const theme = useStore((s) => s.theme);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(readTokens, [theme]);
}

export const outcomeColor = (t: Tokens, name: string): string =>
  ({ Passed: t.good, Failed: t.crit, Error: t.serious, Running: t.warn }[name] ?? t.sx);

/** Colour for the i-th categorical entry; slot 9+ folds into neutral grey, never a generated hue. */
export const catColor = (t: Tokens, i: number): string => (i < t.cat.length ? t.cat[i] : t.sx);

export function axisBase(t: Tokens) {
  return {
    axisLine: { lineStyle: { color: t.axis } },
    axisTick: { show: false },
    axisLabel: { color: t.text2, fontSize: 11 },
    splitLine: { lineStyle: { color: t.grid } },
  };
}

export const tooltipBase = (t: Tokens) => ({
  backgroundColor: t.surf2, borderColor: t.grid, borderWidth: 1, padding: [8, 11],
  textStyle: { color: t.text, fontSize: 12 }, extraCssText: "border-radius:10px;box-shadow:0 10px 30px rgba(0,0,0,.35)",
});
