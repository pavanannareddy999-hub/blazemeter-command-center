export interface Agg {
  n: number; passN: number; failN: number; errN: number;
  passRate: number | null; hits: number; failed: number; errPct: number | null;
  avg: number | null; p90: number | null; p95: number | null; p99: number | null;
  tput: number | null; users: number; dur: number; sla: number; last: number;
}
export interface Buckets { weekly: boolean; starts: number[]; aggs: Agg[] }
export interface Run {
  id: number; area?: "performance" | "functional"; name: string; projectId: number; projectName: string; projectLabel: string;
  testId: number | null; testName: string; scnKey: string; scenarios: string[]; tags: string[]; locations: string[];
  created: number; ended: number; status: "passed" | "failed" | "error" | "running" | "unknown";
  duration: number; users: number; hits: number; failed: number; errPct: number | null;
  avg: number | null; p90: number | null; p95: number | null; p99: number | null;
  min: number | null; max: number | null; tput: number | null; bytes: number | null; breach: boolean; breaches: string[];
}
export interface LabelRow {
  label: string; samples: number; avg: number | null; med: number | null; p90: number | null; p95: number | null;
  p99: number | null; min: number | null; max: number | null; err: number | null; tput: number | null;
}
export interface Options {
  projects: { id: number; label: string; runs: number }[];
  tags: { name: string; runs: number }[];
  tests: { key: string; label: string; projectId: number }[];
  totalRuns: number; oldest: number | null;
}
export interface Overview {
  range: { from: number; to: number; days: number };
  kpi: { cur: Agg; prev: Agg | null };
  buckets: Buckets;
  projects: { id: number; label: string; agg: Agg }[];
  tests: { key: string; test: string; project: string; projectId: number; agg: Agg }[];
  heat: { rows: string[]; binStarts: number[]; binWidth: number; matrix: (number | null)[][] };
  scatter: { id: number; name: string; project: string; users: number; avg: number | null; p90: number | null; status: string }[];
}
export interface Group { name: string; agg: Agg; spark: number[]; series: number[]; projectId?: number; scnKey?: string }
export interface Breakdown {
  dim: string; dim2: string; total: number; groups: Group[];
  buckets: { weekly: boolean; starts: number[] };
  pivot: { rows: string[]; cols: string[]; matrix: number[][] };
}
export interface ProjectRow { id: number; label: string; agg: Agg; spark: number[]; tests: number; series: number[] }
export interface ProjectsView { items: ProjectRow[]; buckets: { weekly: boolean; starts: number[] }; total: number }
export interface TestRow { key: string; test: string; project: string; projectId: number; agg: Agg; spark: number[]; trend: number | null }
export interface RunsPage { total: number; items: Run[] }
export interface RunDetail { run: Run; labels: LabelRow[] }
export interface Compare { runs: Run[]; rows: { label: string; values: (number | null)[] }[] }
export interface Workspace { id: number; name: string }
export interface SyncStatus { running: boolean; progress: number; message: string; error: string | null; started: number | null; finished: number | null }
export interface AppState {
  configured: boolean; remembered: boolean; demo: boolean; hasData: boolean; runCount: number; syncedAt: number | null;
  lastCfg: { workspaces: number[]; days: number; max: number } | null;
  status: SyncStatus; syncIntervalMinutes: number; base: string; sla: { p90: number; err: number };
  counts: Record<"performance" | "functional" | "sv" | "apim", number>; apimConfigured: boolean; apimRemembered: boolean;
  problems: { functional: string | null; sv: string | null; apim: string | null };
}

export type MetricKey = "avg" | "p90" | "p95" | "p99" | "max" | "err" | "tput";
export interface MetricDef { key: MetricKey; label: string; unit: string; higherBetter: boolean }
export interface MetricCmp { base: number | null; cur: number | null; delta: number | null; regressed: boolean; improved: boolean }
export type MetricCmps = Record<MetricKey, MetricCmp>;
export interface RegressionItem {
  key: string; test: string; project: string; projectId: number; lastRunId: number; lastRun: number; latestRunIds: number[];
  baselineRuns: number; metrics: MetricCmps; regressed: MetricKey[]; improved: MetricKey[];
  status: "regressed" | "improved" | "stable"; score: number; p90: (number | null)[];
}
export interface RegParams { window: number; latest: number; threshold: number; min_baseline: number }
export interface Regressions {
  items: RegressionItem[]; params: RegParams; metrics: MetricDef[]; summary: { regressed: number; improved: number; stable: number };
}
export interface Attention {
  regressions: RegressionItem[]; regressionCount: number; improvedCount: number; testsChecked: number;
  flaky: { key: string; test: string; project: string; projectId: number; runs: number; flips: number; failRate: number; pattern: string }[];
  stale: { key: string; test: string; project: string; projectId: number; daysSince: number; cadenceDays: number; lastRun: number }[];
  breaching: { key: string; test: string; project: string; projectId: number; runId: number; created: number; breaches: MetricKey[]; values: Record<MetricKey, number | null>; limits: Record<string, number> }[];
}
export type MetricVals = Record<MetricKey, number | null>;
export interface ReleaseRow {
  key: string; test: string; project: string; projectId: number; runsA: number; runsB: number; a: MetricVals; b: MetricVals;
  metrics: Partial<MetricCmps>; regressed: MetricKey[]; improved: MetricKey[];
  status: "regressed" | "improved" | "stable" | "new" | "missing"; score: number;
}
export interface Release {
  a: string; b: string; threshold: number; rows: ReleaseRow[]; summary: Record<ReleaseRow["status"], number>;
  totals: Partial<MetricCmps>; runsA: number; runsB: number;
}
export interface Quality { total: number; noData: number; noP90: number; unsummarized: number; running: number; unknown: number; syncedAt: number | null; issues: { level: "info" | "warn" | "error"; text: string; area?: string }[] }
export interface SlaRuleRow { key: string; scope: "test" | "tag"; name: string; rules: Record<string, number | null> }
export interface SavedView { id: number; name: string; state: Record<string, unknown>; created: number }
export interface AlertStatus { channels: string[]; alertOn: string[]; regressionPct: number; last: { at: number; sent: string[]; error: string | null; breaches: number; regressions: number } | null; emailTo: string | null }
export interface Timeline { interval: number; t: number[]; avg: (number | null)[]; p90: (number | null)[]; p95: (number | null)[]; p99: (number | null)[]; max: (number | null)[]; users: (number | null)[]; hits: (number | null)[]; errors: (number | null)[] }

export interface SvItem {
  id: number; name: string; description: string | null; status: string | null; service: string | null; workspaceId: number | null;
  created: number; updated: number; createdBy: string | null; updatedBy: string | null; recent: boolean;
}
export interface SvView {
  kpi: { services: number; createdInPeriod: number; updatedInPeriod: number; creators: number; workspaces: number };
  items: SvItem[]; byCreator: { name: string; count: number }[]; byStatus: { name: string; count: number }[];
  updatesWeekly: { t: number; n: number }[]; statusKnown: boolean;
}
export interface ApimAgg { runs: number; passed: number; failed: number; passRate: number | null; assertionRate: number | null; avgDuration: number | null; requests: number }
export interface ApimView {
  kpi: ApimAgg & { buckets: number; tests: number; failingNow: number };
  daily: { t: number; passed: number; failed: number; other: number }[];
  buckets: ({ key: string; name: string; team: string | null; tests: number; failing: number; lastRun: number | null } & ApimAgg)[];
  tests: ({ id: string; name: string; bucket: string; bucketKey: string; lastStatus: string | null; lastRun: number | null; regions: string[]; recent: string[] } & ApimAgg)[];
  recentFailures: { id: string; test: string; bucket: string; started: number; duration: number | null; assertionsFailed: number; region: string | null; environment: string | null }[];
  allBuckets: { key: string; name: string; team: string | null }[];
}

export interface GroupTrend {
  dim: string; granularity: "hour" | "day" | "week"; starts: number[]; totalGroups: number; range: { from: number; to: number };
  groups: {
    name: string; runs: number; change: number | null; projectId: number; scnKey: string;
    series: Record<"avg" | "p90" | "p95" | "p99" | "max" | "err" | "tput" | "runs", (number | null)[]>;
    overall: Record<"avg" | "p90" | "p95" | "p99" | "max" | "err" | "tput" | "runs", number | null>;
  }[];
}
export interface TxTrend {
  runs: { id: number; created: number; name: string; status: string; users: number; tags: string[]; duration: number }[];
  transactions: { label: string; overall: boolean; samples: number; series: Record<"avg" | "p90" | "p95" | "p99" | "max" | "err" | "tput" | "samples", (number | null)[]> }[];
  totalTransactions: number; total: number; period: "current" | "previous"; range: { from: number; to: number }; pending: number; fetchErrors: string[]; test: string | null; scnKey: string;
}
export interface TrendReportRun {
  id: number; name: string; created: number; status: string; users: number; tags: string[]; duration: number; testName: string; projectLabel: string; scnKey: string;
  hits: number; failed: number; errPct: number | null; avg: number | null; p90: number | null; p95: number | null; p99: number | null; tput: number | null; breach: boolean;
}
export interface TrendReport {
  runs: TrendReportRun[]; transactions: TxTrend["transactions"]; totalTransactions: number; total: number; pending: number; fetchErrors: string[]; skipped: { id: number; name: string }[];
}
export interface TxAcross {
  label: string; testsChecked: number; total: number; pending: number; fetchErrors: string[];
  tests: { scnKey: string; test: string; project: string; points: ({ id: number; created: number } & Record<"avg" | "p90" | "p95" | "p99" | "max" | "err" | "tput" | "samples", number | null>)[] }[];
}

export interface TxAnalysisItem {
  changePoint: { index: number; before: number; after: number; pct: number; worse: boolean; score: number; runId: number; created: number; runName: string } | null;
  stability: { cv: number; rating: "steady" | "variable" | "jumpy" } | null;
  suggestedSla: { limit: number; breaches: number; of: number } | null;
  degradation: { latest: number; base: number; pct: number; bad: boolean } | null;
  share: number | null; timeMs: number | null;
}
export interface TxAnalysis { metric: string; loaded: number; total: number; pending: number; items: Record<string, TxAnalysisItem> }
export interface TxErrors {
  runs: { id: number; created: number }[]; total: number; pending: number; fetchErrors: string[]; messagesFrom: number; messagesFailed: boolean;
  byTransaction: { label: string; total: number; series: number[]; other?: boolean }[];
  messages: { message: string; code: string | null; count: number; runs: number; labels: string[]; lastRun: number }[];
}
export interface LoadCurve {
  x: "users" | "tput"; y: string;
  tests: { scnKey: string; test: string; project: string; points: { id: number; created: number; x: number; y: number; name: string }[]; knee: { x: number; baseline: number; threshold: number } | null }[];
}
export interface WatchItem { id: number; scnKey: string; label: string; metric: string; created: number; status: "ok" | "bad" | "unknown"; degradation: { latest: number; base: number; pct: number; bad: boolean } | null; alerted: boolean }
