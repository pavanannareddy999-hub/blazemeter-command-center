import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import type { WatchItem } from "./types";
import { useEffect, useRef } from "react";
import { api, effectiveDays } from "./api";
import { useStore } from "./store";

const keep = { placeholderData: keepPreviousData, staleTime: 15_000 };

export const useAppState = () =>
  useQuery({ queryKey: ["state"], queryFn: api.state, refetchInterval: (q) => (q.state.data?.status.running ? 1200 : 15_000) });

/** Refetch all data once a running sync finishes. */
export function useRefreshOnSyncDone() {
  const { data } = useAppState();
  const qc = useQueryClient();
  const was = useRef(false);
  useEffect(() => {
    const running = !!data?.status.running;
    if (was.current && !running) qc.invalidateQueries({ predicate: (q) => q.queryKey[0] !== "state" });
    was.current = running;
  }, [data?.status.running, qc]);
}

export const useOptions = () => {
  const f = useStore((s) => s.filters);
  return useQuery({ queryKey: ["options", f.days, f.from, f.to, f.area], queryFn: () => api.options({ ...f, projects: [] }), ...keep });
};
export const useOverview = () => {
  const f = useStore((s) => s.filters);
  return useQuery({ queryKey: ["overview", f], queryFn: () => api.overview(f), ...keep });
};
export const useBreakdown = () => {
  const f = useStore((s) => s.filters);
  const dim = useStore((s) => s.breakdownDim);
  const dim2 = useStore((s) => s.breakdownDim2);
  return useQuery({ queryKey: ["breakdown", f, dim, dim2], queryFn: () => api.breakdown(f, dim, dim2), ...keep });
};
export const useProjects = () => {
  const f = useStore((s) => s.filters);
  return useQuery({ queryKey: ["projects", f], queryFn: () => api.projects(f), ...keep });
};
export const useTests = () => {
  const f = useStore((s) => s.filters);
  return useQuery({ queryKey: ["tests", f], queryFn: () => api.tests(f), ...keep });
};
export const useRuns = (sort: string, desc: boolean, limit: number, offset: number) => {
  const f = useStore((s) => s.filters);
  return useQuery({ queryKey: ["runs", f, sort, desc, limit, offset], queryFn: () => api.runs(f, sort, desc, limit, offset), ...keep });
};
export const useRunDetail = (id: number | null) => {
  const f = useStore((s) => s.filters);
  return useQuery({ queryKey: ["run", id, f.sla], queryFn: () => api.run(f, id!), enabled: id != null, staleTime: 60_000 });
};
export const useCompare = (ids: number[]) => {
  const f = useStore((s) => s.filters);
  return useQuery({ queryKey: ["compare", ids, f.sla], queryFn: () => api.compare(f, ids), enabled: ids.length >= 2, staleTime: 60_000 });
};

export const useRegressions = () => {
  const f = useStore((s) => s.filters);
  const reg = useStore((s) => s.reg);
  return useQuery({ queryKey: ["regressions", f, reg], queryFn: () => api.regressions(f, reg), ...keep });
};
export const useAttention = () => {
  const f = useStore((s) => s.filters);
  const reg = useStore((s) => s.reg);
  return useQuery({ queryKey: ["attention", f, reg], queryFn: () => api.attention(f, reg), ...keep });
};
export const useQuality = () => useQuery({ queryKey: ["quality"], queryFn: api.quality, staleTime: 30_000 });
export const useRelease = () => {
  const f = useStore((s) => s.filters);
  const r = useStore((s) => s.release);
  return useQuery({ queryKey: ["release", f.projects, f.sla, r], queryFn: () => api.release(f, r.a, r.b, r.threshold), enabled: !!r.a && !!r.b && r.a !== r.b, ...keep });
};
export const useSlaRules = () => {
  const f = useStore((s) => s.filters);
  return useQuery({ queryKey: ["slaRules", f.sla], queryFn: () => api.slaRules(f) });
};
export const useViews = () => useQuery({ queryKey: ["views"], queryFn: api.views });
export const useAlertStatus = () => useQuery({ queryKey: ["alertStatus"], queryFn: api.alertStatus });
export const useTimeline = (id: number | null, interval: number, enabled: boolean) =>
  useQuery({ queryKey: ["timeline", id, interval], queryFn: () => api.timeline(id!, interval), enabled: enabled && id != null, staleTime: 10 * 60_000, retry: 0 });

export const useSv = (q: string) => {
  const days = useStore((s) => effectiveDays(s.filters));
  return useQuery({ queryKey: ["sv", days, q], queryFn: () => api.sv(days, q), ...keep });
};
export const useApim = (bucket: string) => {
  const days = useStore((s) => effectiveDays(s.filters));
  return useQuery({ queryKey: ["apim", days, bucket], queryFn: () => api.apim(days, bucket), ...keep });
};

export const useGroupTrend = (dim: string) => {
  const f = useStore((s) => s.filters);
  return useQuery({ queryKey: ["groupTrend", f, dim], queryFn: () => api.groupTrend(f, dim), ...keep });
};
/** The server loads a few uncached runs per call, so keep asking until nothing is pending (stops on errors; the UI offers Retry). */
export function usePendingLoop(q: { data?: { pending: number; fetchErrors: string[] }; isFetching: boolean; refetch: () => unknown }) {
  const { refetch } = q;
  const pending = q.data?.pending ?? 0;
  const stuck = (q.data?.fetchErrors.length ?? 0) > 0;
  useEffect(() => {
    if (pending > 0 && !stuck && !q.isFetching) { const t = setTimeout(() => refetch(), 150); return () => clearTimeout(t); }
  }, [pending, stuck, q.isFetching, refetch]);
}

export const useTxTrend = (runs: number, enabled: boolean, period: "current" | "previous" = "current") => {
  const f = useStore((s) => s.filters);
  const q = useQuery({ queryKey: ["txTrend", f, runs, period], queryFn: () => api.txTrend(f, runs, period), enabled: enabled && !!f.scn && f.area === "performance", ...keep });
  usePendingLoop(q);
  return q;
};

/** Transaction trend of one named test, independent of the scenario filter (used to put two scenarios side by side). */
export const useTxTrendOf = (scn: string, runs: number) => {
  const f = useStore((s) => s.filters);
  const ff = { ...f, scn };
  const q = useQuery({ queryKey: ["txTrend", ff, runs, "current"], queryFn: () => api.txTrend(ff, runs, "current"), enabled: !!scn && f.area === "performance", ...keep });
  usePendingLoop(q);
  return q;
};

export const useTrendReport = (ids: number[]) => {
  const f = useStore((s) => s.filters);
  const key = [...ids].sort((a, b) => a - b);
  const q = useQuery({ queryKey: ["trendReport", { ...f, scn: "" }, key], queryFn: () => api.trendReport({ ...f, scn: "" }, key), enabled: key.length >= 2 && f.area === "performance", ...keep });
  usePendingLoop(q);
  return q;
};

export const useTxAcross = (label: string, enabled: boolean) => {
  const f = useStore((s) => s.filters);
  const q = useQuery({ queryKey: ["txAcross", { ...f, scn: "" }, label], queryFn: () => api.txAcross({ ...f, scn: "" }, label), enabled: enabled && !!label.trim() && f.area === "performance", ...keep });
  usePendingLoop(q);
  return q;
};

/** Facts computed on the server from the runs already loaded (change points, stability, time share, suggested limits). */
export const useTxAnalysis = (metric: string, runs: number, ready: boolean) => {
  const f = useStore((s) => s.filters);
  return useQuery({ queryKey: ["txAnalysis", f, metric, runs, ready], queryFn: () => api.txAnalysis(f, metric, runs), enabled: ready && !!f.scn && f.area === "performance", ...keep });
};
export const useTxErrors = (runs: number, enabled: boolean) => {
  const f = useStore((s) => s.filters);
  const q = useQuery({ queryKey: ["txErrors", f, runs], queryFn: () => api.txErrors(f, runs), enabled: enabled && !!f.scn && f.area === "performance", ...keep });
  usePendingLoop(q);
  return q;
};
export const useLoadCurve = (x: string, y: string) => {
  const f = useStore((s) => s.filters);
  return useQuery({ queryKey: ["loadCurve", f, x, y], queryFn: () => api.loadCurve(f, x, y), enabled: f.area === "performance", ...keep });
};
export const useWatchlist = () => {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["watchlist"], queryFn: api.watchList, staleTime: 30_000 });
  const set = (r: { items: WatchItem[] }) => qc.setQueryData(["watchlist"], r);
  return {
    items: q.data?.items ?? [],
    add: (scn: string, label: string, metric: string) => api.watchAdd(scn, label, metric).then(set),
    remove: (id: number) => api.watchRemove(id).then(set),
  };
};
