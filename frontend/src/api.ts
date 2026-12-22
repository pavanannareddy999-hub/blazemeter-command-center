import type {
  TrendReport,
  AlertStatus, Attention, Quality, RegParams, Regressions, Release, SavedView, SlaRuleRow, Timeline,
  ApimView, SvView, AppState, Breakdown, Compare, Options, Overview, ProjectsView, RunDetail, RunsPage, SyncStatus, TestRow, Workspace, GroupTrend, TxTrend, TxAcross, TxAnalysis, TxErrors, LoadCurve, WatchItem,
} from "./types";
import type { Filters } from "./store";

export const tzMinutes = () => -new Date().getTimezoneOffset();

export class ApiError extends Error {}

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, { ...init, headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) } });
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      const j = await res.json();
      msg = j.detail ?? j.error ?? msg;
    } catch { /* not json */ }
    throw new ApiError(typeof msg === "string" ? msg : JSON.stringify(msg));
  }
  return res.json() as Promise<T>;
}

export function filterQuery(f: Filters, extra: Record<string, string | number | boolean | undefined> = {}): string {
  const p = new URLSearchParams();
  p.set("days", String(f.days));
  if (f.from) { p.set("from", String(f.from)); if (f.to) p.set("to", String(f.to)); }
  p.set("area", f.area === "functional" ? "functional" : "performance");
  if (f.projects.length) p.set("projects", f.projects.join(","));
  if (f.status) p.set("status", f.status);
  if (f.scn) p.set("scn", f.scn);
  if (f.tag) p.set("tag", f.tag);
  if (f.q) p.set("q", f.q);
  p.set("sla", Object.entries(f.sla).filter(([, v]) => v.trim() !== "" && !isNaN(+v)).map(([k, v]) => `${k}:${+v}`).join(","));
  p.set("tz", String(tzMinutes()));
  for (const [k, v] of Object.entries(extra)) if (v !== undefined) p.set(k, String(v));
  return p.toString();
}

/** Days to ask the (non run based) Service Virtualization / API Monitoring views for when a custom range is set. */
export const effectiveDays = (f: Filters) => (f.from ? Math.max(1, Math.ceil((Date.now() - f.from) / 86400000)) : f.days);

export const api = {
  state: () => req<AppState>("/api/state"),
  connect: (key: string, secret: string, remember: boolean) =>
    req<{ user: string; workspaces: Workspace[] }>("/api/connect", { method: "POST", body: JSON.stringify({ key, secret, remember }) }),
  disconnect: () => req<{ ok: boolean }>("/api/disconnect", { method: "POST" }),
  apimConnect: (token: string, remember: boolean) => req<{ buckets: number }>("/api/apim/connect", { method: "POST", body: JSON.stringify({ token, remember }) }),
  apimDisconnect: () => req<{ ok: boolean }>("/api/apim/disconnect", { method: "POST" }),
  groupTrend: (f: Filters, dim: string) => req<GroupTrend>(`/api/trend/groups?${filterQuery(f, { dim })}`),
  txTrend: (f: Filters, runs: number, period = "current") => req<TxTrend>(`/api/trend/transactions?${filterQuery(f, { runs, period })}`),
  trendReport: (f: Filters, ids: number[]) => req<TrendReport>(`/api/trend/report?${filterQuery(f, { ids: ids.join(",") })}`),
  txAnalysis: (f: Filters, metric: string, runs: number) => req<TxAnalysis>(`/api/trend/transaction-analysis?${filterQuery(f, { metric, runs })}`),
  txErrors: (f: Filters, runs: number) => req<TxErrors>(`/api/trend/errors?${filterQuery(f, { runs })}`),
  loadCurve: (f: Filters, x: string, y: string) => req<LoadCurve>(`/api/trend/load-curve?${filterQuery(f, { x, y })}`),
  watchList: () => req<{ items: WatchItem[] }>("/api/watchlist"),
  watchAdd: (scn: string, label: string, metric: string) => req<{ items: WatchItem[] }>("/api/watchlist", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ scn, label, metric }) }),
  watchRemove: (id: number) => req<{ items: WatchItem[] }>(`/api/watchlist/${id}`, { method: "DELETE" }),
  txAcross: (f: Filters, label: string) => req<TxAcross>(`/api/trend/transaction-across-tests?${filterQuery(f, { label })}`),
  sv: (days: number, q: string) => req<SvView>(`/api/sv?days=${days}&q=${encodeURIComponent(q)}`),
  apim: (days: number, bucket: string) => req<ApimView>(`/api/apim?days=${days}&bucket=${encodeURIComponent(bucket)}&tz=${tzMinutes()}`),
  startSync: (cfg?: { workspaces: number[]; days: number; max: number }) =>
    req<{ started: boolean }>("/api/sync", { method: "POST", body: cfg ? JSON.stringify(cfg) : undefined }),
  syncStatus: () => req<SyncStatus>("/api/sync/status"),
  options: (f: Filters) => req<Options>(`/api/options?${filterQuery(f)}`),
  overview: (f: Filters) => req<Overview>(`/api/overview?${filterQuery(f)}`),
  breakdown: (f: Filters, dim: string, dim2: string) => req<Breakdown>(`/api/breakdown?${filterQuery(f, { dim, dim2 })}`),
  projects: (f: Filters) => req<ProjectsView>(`/api/projects?${filterQuery(f)}`),
  tests: (f: Filters) => req<{ items: TestRow[] }>(`/api/tests?${filterQuery(f)}`),
  runs: (f: Filters, sort: string, desc: boolean, limit: number, offset: number) =>
    req<RunsPage>(`/api/runs?${filterQuery(f, { sort, desc, limit, offset })}`),
  run: (f: Filters, id: number) => req<RunDetail>(`/api/runs/${id}?${filterQuery(f)}`),
  compare: (f: Filters, ids: number[]) => req<Compare>(`/api/compare?${filterQuery(f, { ids: ids.join(",") })}`),
  regressions: (f: Filters, p: RegParams) => req<Regressions>(`/api/regressions?${filterQuery(f, { ...p })}`),
  attention: (f: Filters, p: RegParams) => req<Attention>(`/api/attention?${filterQuery(f, { ...p })}`),
  quality: () => req<Quality>("/api/quality"),
  release: (f: Filters, a: string, b: string, threshold: number) => req<Release>(`/api/release?${filterQuery(f, { a, b, threshold })}`),
  releaseUrl: (f: Filters, kind: "csv" | "xlsx", a: string, b: string, threshold: number) => `/api/release.${kind}?${filterQuery(f, { a, b, threshold })}`,
  slaRules: (f: Filters) => req<{ global: Record<string, number>; rules: SlaRuleRow[] }>(`/api/sla-rules?${filterQuery(f)}`),
  putSlaRule: (key: string, rules: Record<string, number | null>) => req<{ ok: boolean }>("/api/sla-rules", { method: "PUT", body: JSON.stringify({ key, rules }) }),
  views: () => req<{ items: SavedView[] }>("/api/views"),
  saveView: (name: string, state: unknown) => req<{ id: number }>("/api/views", { method: "POST", body: JSON.stringify({ name, state }) }),
  deleteView: (id: number) => req<{ ok: boolean }>(`/api/views/${id}`, { method: "DELETE" }),
  alertStatus: () => req<AlertStatus>("/api/alerts/status"),
  alertTest: () => req<{ sent: string[]; errors: string[] }>("/api/alerts/test", { method: "POST" }),
  timeline: (id: number, interval: number) => req<Timeline>(`/api/runs/${id}/timeline?interval=${interval}`),
  exportUrl: (kind: "runs" | "breakdown", f: Filters, dim?: string) =>
    `/api/export/${kind}.csv?${filterQuery(f, { dim })}`,
};
