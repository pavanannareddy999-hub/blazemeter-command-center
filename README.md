# BlazeMeter Command Center

A self-hosted dashboard for all your BlazeMeter executions: run counts and metrics by **project, test, scenario, tag, location and outcome**, trends, SLA tracking, per-run transaction tables and run-to-run comparison.

- **Backend:** FastAPI + SQLAlchemy (SQLite by default, any SQL database via `BM_DATABASE_URL`)
- **Frontend:** React + TypeScript + Vite + ECharts
- All aggregation happens on the server; the browser is a thin client.

![Overview](docs/img/overview.png)

Project page: https://pavanannareddy999-hub.github.io/blazemeter-command-center/ (screenshots use demo data)

## Run it (Windows / macOS / Linux)

Needs Python 3.11+ and Node 20+ (Node only for the one-time UI build; `frontend/dist` is already included).

```bash
cd backend
python -m venv .venv && . .venv/bin/activate      # Windows: .venv\Scripts\activate
pip install -r requirements.txt
python -m uvicorn app.main:get_app --factory --port 8000
```
Open http://localhost:8000, click **Connect**, enter your BlazeMeter API key ID and secret (create it under *Settings → API Keys*), tick the workspaces to sync, and press **Sync now**.

Try it first without BlazeMeter: `BM_DEMO=true python -m uvicorn app.main:get_app --factory --port 8000`  
(Windows PowerShell: `$env:BM_DEMO="true"; python -m uvicorn ...`)

Rebuild the UI after editing it: `cd frontend && npm install && npm run build`. For live frontend development run the backend on port 8000 and `npm run dev` (port 5173, proxies `/api`).

## What is in it
Overview · **Regressions** · **Releases** · Breakdown · Projects · Tests · Runs · Compare, plus a "Needs attention" panel, a data-quality banner, per-test and per-tag SLA rules, saved/shareable views, alerts and an in-run time-series chart. Everything works on all seven metrics BlazeMeter gives per run: **average, p90, p95, p99, max, error rate and throughput**. The headline percentile everywhere (KPI tile, tables, charts, default SLA) is **p90**, which is what BlazeMeter shows on its report page; p95 and p99 stay available when BlazeMeter provides them.

- **Regressions:** each test's newest runs (default 3) are compared with the median of its previous 10 *passed* runs. A metric counts as regressed when it is worse by at least the threshold (default 15%) *and* by more than a noise floor (50 ms, 0.5 error points, ...). Max needs twice the swing because it is a single worst sample. Needs at least 5 baseline runs. The date-range filter is ignored on purpose.
- **Releases:** compare two tags (baseline vs candidate) test by test across all metrics, with Excel/CSV export and a print-friendly PDF view. The "All tests combined" row only covers tests present in both tags.
- **SLA rules:** the header SLA menu sets global limits for any metric; *Per-test & per-tag rules* override them (test beats tag beats global; "off" switches a metric off). A run breaches if any rule is violated.
- **Saved views:** filters, tab and settings live in the URL, so the address bar is always a shareable link. Named views are stored on the server and shared by everyone using it.
- **Needs attention:** regressions, tests breaching their SLA on the latest run, flaky tests (flipping pass/fail) and tests that have gone quiet compared with their own usual cadence.
- **Run drawer:** "Load time series" fetches avg/p90/p95/p99/max, users, hits and errors over the run from BlazeMeter's timeline API (cached). *Unverified against a live account*: it follows the documented `timeline/kpis` and `kpi-values` endpoints.

## Areas: Performance, Functional, Service Virtualization, API Monitoring

The switch at the top of the page filters everything below it (projects, runs, KPIs, tabs).

| Area | Source | What you get |
|---|---|---|
| Performance | `/api/v4` (your API key) | everything: all metrics, SLA, regressions, releases |
| Functional | `/api/v4`, functional tests and masters | runs, pass rate, duration, flaky tests, per project/test. No response-time metrics. |
| Service Virtualization | `mock.blazemeter.com` (same key) | inventory and activity of virtual services (BlazeMeter reports no runs for them) |
| API Monitoring | `api.runscope.com` (separate token) | buckets, tests, pass/fail runs, assertions, recent failures |

API Monitoring needs its own token: Sync settings > API Monitoring. Without it that tab shows a setup prompt.

**Not verified against a live account.** These were built from the public docs and tested against mocks only. If a tab is empty after a sync, the Sync settings / data-quality banner shows the error BlazeMeter returned. Field names for functional runs, service-virtualization status and API Monitoring may need a small tweak.

## Trends and custom date-time range

- **Custom range** (next to 7d / 30d / ...): pick an exact start and end date and time, or a quick range (last hour, 6 h, 24 h, today, yesterday). It applies to every tab; the previous-period comparison uses the same length of time right before it. Times use your browser's time zone.
- **Trends tab > Scenario & group trend:** any metric (avg, p90, p95, p99, max, error %, throughput) over time per scenario, test, tag, project or location, with an SLA line, a comparison table and a trend sparkline. BlazeMeter reports response times per run, so a run with several scenarios counts for each of them with the same run-level numbers.
- **Trends tab > Transaction trend:** pick a test and see each transaction (label) across its latest 10-120 runs. Tick up to 8 transactions to plot, sort by biggest change, and press "All metrics" on one to see avg, p90, p95, p99, max, error %, throughput and samples as separate trend charts. Click any point to open that run. Per-run transaction data is fetched from BlazeMeter the first time (30 runs at a time, shown as it loads) and cached afterwards.

- **Normal range and anomalies:** each point is compared with the 10 runs before it (median plus a noise allowance, at least 15% and the same absolute floors as the Regressions tab). Points outside it are red. With one transaction plotted the grey band is drawn too.
- **Needs a look:** transactions whose newest 3 runs are clearly worse than their own earlier history, worst first. Click one to plot it.
- **Markers and load:** dotted lines mark where the virtual users changed by 25% or more and where a tag first appears (usually a release tag). A small chart underneath shows users per run.
- **Previous period:** dashed lines overlay the equally long period before the selected one, matched run by run.
- **SLA per transaction:** the SLA line from the filter bar is drawn, and the table counts runs over the limit for each transaction (latency and error metrics).
- **Slow tail chart** (under "All metrics"): avg, p90, p95 and p99 together, with the p90-p99 gap shaded.
- **One transaction across tests:** type a transaction name (or press "Across tests" on a row) to follow it through the 8 busiest tests, newest 12 runs each. Names must match exactly.

- **Since when?** The system looks for the run where a transaction's level stepped up or down (a clear shift against its own noise, beyond the 15% rule). It is marked on the chart, shown in the "Changed" column and in the "Needs a look" cards; clicking it opens Compare with the run before and the run at the step.
- **Heatmap:** every transaction against every run, coloured by distance from its normal range (blue better, grey normal, amber worse, red much worse). Worst of the newest runs first.
- **Where the time goes:** each transaction's share of total response time (samples x average).
- **Errors by transaction:** failed samples per run, stacked by transaction, plus the top error messages from BlazeMeter's errors report (newest 12 runs that had errors). If that report cannot be read, the counts still show.
- **Stability:** how much a transaction swings between runs (steady under 10%, variable under 25%, else jumpy).
- **Suggested limit:** its own 95th percentile plus 10%, with the number of loaded runs that were over it. Information only: SLA rules in this tool are per run or test, so the transaction limits are not enforced anywhere.
- **Watchlist:** press "Watch" on a transaction. After each sync the newest 3 runs are compared with the 10 before; when one turns worse than usual you get one alert through your configured email/webhook (not again until it recovers and relapses). Fetching those runs' transaction data happens during the sync.
- **Response vs load** (4th mode): response time against virtual users or throughput, one dot per run, per test, with the load where it starts to climb ("knee"). It needs runs of the same test at different load levels.

- **Select all / Clear all** above the transaction table plot every listed transaction (the first 8 get their own colour, the rest are grey) or none.

- **Compare scenarios** (5th Trends mode): pick scenario A and scenario B; transactions with the same name in both are shown together, with both lines on one chart (solid = A, dashed = B when several are plotted), plus latest and typical (median) values and the B-vs-A difference. No scenario is chosen for you anywhere: pick from the drop-downs.

- **Transactions across runs** (top of Transaction trend): pick several transactions from a drop-down and a metric; the chart has one point per run with the run names along the bottom, a tooltip with run name, date and values, and the runs listed underneath (newest first, with a tag filter and "Open in BlazeMeter"). The BlazeMeter link is built as `https://a.blazemeter.com/app/#/masters/<run id>`, which is unverified against a live account.

- **Trend report** (6th Trends mode, in the spirit of a LoadRunner trend report): pick a scenario (and optionally a second one), select 2 to 30 runs, choose any run as the baseline, then look at the same runs through six graph types: trend over runs, run vs run (grouped bars), change vs baseline (%), heatmap vs baseline, percentile profile (avg/p90/p95/p99/max of one transaction), and load & errors (users, throughput, error %, whole-test p90). Below are a runs summary table and a transaction x run table with the change against the baseline in every cell (coloured at 15% or more and beyond the noise floor), with "Download CSV". Runs without result data from BlazeMeter are left out and listed.

## Alerts
After every sync the server looks at runs it has not alerted on yet and sends one message for new SLA breaches and regressions, by email and/or webhook. The first sync after install only records existing runs, so there is no flood of old history. Configure in `.env`: `BM_SMTP_HOST`, `BM_SMTP_PORT`, `BM_SMTP_USER`, `BM_SMTP_PASSWORD`, `BM_ALERT_FROM`, `BM_ALERT_TO` (comma-separated) and/or `BM_ALERT_WEBHOOK_URL` (Slack or Teams incoming webhook). Optional: `BM_ALERT_ON` (`breach,regression`), `BM_ALERT_REGRESSION_PCT`, `BM_PUBLIC_URL` (adds a link). **Sync settings → Send test alert** checks the setup.

## Connecting once
Tick **Remember** and the key is stored **encrypted** (Fernet) in `BM_DATA_DIR`; you will not be asked again after a restart. **Disconnect & forget key** deletes it. For a team deployment set `BM_KEY_ID` / `BM_KEY_SECRET` instead so nobody needs to connect. The server re-syncs by itself every `BM_SYNC_INTERVAL_MINUTES`.

## Corporate network / SSL errors
TLS verification is never disabled. If you see `CERTIFICATE_VERIFY_FAILED` behind a TLS-inspecting proxy, set `BM_CA_BUNDLE` to your company root CA (PEM). The OS trust store is also used via `truststore`, and only Python's extra-strict X.509 flag is relaxed by default (`BM_STRICT_TLS=1` restores it).

## Security
Set `BM_APP_PASSWORD` before exposing it beyond your machine (HTTP Basic auth; put it behind HTTPS). Use a read-only BlazeMeter key.

## Docker
`cp .env.example .env && docker compose up --build` → http://localhost:8000 (not tested in the build environment).

## Tests
`cd backend && pip install -r requirements-dev.txt && pytest` (51 tests, run against an in-memory mock BlazeMeter, fake SMTP and a fake webhook).

## Notes
- Counting: a run with several tags/scenarios/locations counts once under each value, so those totals can exceed the number of runs. Tag counts use the run's tags, falling back to its test's tags.
- Percentiles are hit-weighted averages across runs; when BlazeMeter's summary has no p90 (or p95), the aggregate report's "ALL" row is used.
