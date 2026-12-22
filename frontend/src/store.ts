import { create } from "zustand";
import type { RegParams } from "./types";

export type Area = "performance" | "functional" | "sv" | "apim";
export const AREAS: { v: Area; l: string }[] = [
  { v: "performance", l: "Performance" }, { v: "functional", l: "Functional" },
  { v: "sv", l: "Service Virtualization" }, { v: "apim", l: "API Monitoring" },
];
export type Tab = "overview" | "regressions" | "releases" | "breakdown" | "trends" | "projects" | "tests" | "runs" | "compare";
export const AREA_TABS: Record<Area, Tab[]> = {
  performance: ["overview", "regressions", "releases", "breakdown", "trends", "projects", "tests", "runs", "compare"],
  functional: ["overview", "breakdown", "projects", "tests", "runs"],  // the metric-based tabs do not apply to functional runs
  sv: ["overview"], apim: ["overview"],
};
export interface Filters {
  area: Area; days: number; from: number; to: number; /* custom range, epoch ms; 0 = use `days` */ projects: number[]; status: string; scn: string; tag: string; q: string; sla: Record<string, string>;
}

interface Store {
  tab: Tab; setTab: (t: Tab) => void;
  filters: Filters; setFilters: (p: Partial<Filters>) => void; resetFilters: () => void; setArea: (a: Area) => void;
  theme: "dark" | "light"; toggleTheme: () => void;
  runId: number | null; openRun: (id: number | null) => void;
  compareIds: number[]; toggleCompare: (id: number) => void; clearCompare: () => void;
  showConnect: boolean; setShowConnect: (v: boolean) => void;
  reg: RegParams; setReg: (p: Partial<RegParams>) => void;
  release: { a: string; b: string; threshold: number }; setRelease: (p: Partial<{ a: string; b: string; threshold: number }>) => void;
  slaModal: { open: boolean; key?: string }; openSlaModal: (key?: string) => void; closeSlaModal: () => void;
  applyState: (s: Partial<ViewState>) => void;
  trend: TrendState; setTrend: (p: Partial<TrendState>) => void;
  breakdownDim: string; breakdownDim2: string; setBreakdown: (dim: string, dim2?: string) => void;
}

export interface TrendState { mode: "groups" | "transactions" | "across" | "load" | "vs" | "report"; scnB?: string; rids?: number[]; dim: string; metric: string; runs: number; picked: string[]; label: string; loadX?: "users" | "tput" }

export interface ViewState {
  trend: TrendState;
  tab: Tab; filters: Filters; breakdownDim: string; breakdownDim2: string; reg: RegParams; release: { a: string; b: string; threshold: number };
}

const loadTheme = (): "dark" | "light" => {
  try {
    const t = localStorage.getItem("bm-theme");
    if (t === "light" || t === "dark") return t;
  } catch { /* storage unavailable */ }
  return "dark";
};
const initialTheme = loadTheme();
document.documentElement.dataset.theme = initialTheme;

export const DEFAULT_SLA: Record<string, string> = { p90: "2000", err: "2" };
export const defaultFilters = (): Filters => ({ area: "performance", days: 30, from: 0, to: 0, projects: [], status: "", scn: "", tag: "", q: "", sla: { ...DEFAULT_SLA } });

export const useStore = create<Store>((set, get) => ({
  tab: "overview", setTab: (tab) => set({ tab }),
  filters: defaultFilters(),
  setFilters: (p) => set({ filters: { ...get().filters, ...p } }),
  resetFilters: () => {
    set({ filters: { ...defaultFilters(), sla: get().filters.sla, area: get().filters.area } });
  },
  // switching area clears the filters that only make sense inside the previous one (projects, tags and tests differ per area)
  setArea: (area) => {
    const tab = AREA_TABS[area].includes(get().tab) ? get().tab : "overview";
    set({ tab, filters: { ...get().filters, area, projects: [], status: "", scn: "", tag: "", q: "" } });
  },
  theme: initialTheme,
  toggleTheme: () => {
    const next = get().theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next; // set synchronously so charts read the new tokens
    try { localStorage.setItem("bm-theme", next); } catch { /* ignore */ }
    set({ theme: next });
  },
  runId: null, openRun: (runId) => set({ runId }),
  compareIds: [],
  toggleCompare: (id) => {
    const cur = get().compareIds;
    set({ compareIds: cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id].slice(-4) });
  },
  clearCompare: () => set({ compareIds: [] }),
  showConnect: false, setShowConnect: (showConnect) => set({ showConnect }),
  reg: { window: 10, latest: 3, threshold: 15, min_baseline: 5 }, setReg: (p) => set({ reg: { ...get().reg, ...p } }),
  release: { a: "", b: "", threshold: 15 }, setRelease: (p) => set({ release: { ...get().release, ...p } }),
  slaModal: { open: false }, openSlaModal: (key) => set({ slaModal: { open: true, key } }), closeSlaModal: () => set({ slaModal: { open: false } }),
  applyState: (s) => set({
    ...(s.tab ? { tab: s.tab } : {}), ...(s.filters ? { filters: { ...defaultFilters(), ...s.filters } } : {}),
    ...(s.tab && s.filters?.area && !AREA_TABS[s.filters.area].includes(s.tab) ? { tab: "overview" as Tab } : {}),
    ...(s.trend ? { trend: { ...get().trend, ...s.trend } } : {}),
    ...(s.breakdownDim ? { breakdownDim: s.breakdownDim } : {}), ...(s.breakdownDim2 ? { breakdownDim2: s.breakdownDim2 } : {}),
    ...(s.reg ? { reg: { ...get().reg, ...s.reg } } : {}), ...(s.release ? { release: { ...get().release, ...s.release } } : {}),
  }),
  trend: { mode: "groups", dim: "scenario", metric: "p90", runs: 40, picked: [], label: "" }, setTrend: (p) => set({ trend: { ...get().trend, ...p } }),
  breakdownDim: "project", breakdownDim2: "outcome",
  setBreakdown: (breakdownDim, dim2) => set({ breakdownDim, breakdownDim2: dim2 ?? (breakdownDim === "outcome" ? "project" : "outcome") }),
}));
