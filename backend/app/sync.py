"""Pulls projects, tests, tags and runs from BlazeMeter into the database."""
import concurrent.futures as cf
import threading
import time

from sqlalchemy import or_, select

from .apim_client import ApimClient, _ts, result_status
from .bm_client import BlazeMeterClient, BMError
from .db import Database
from .models import ApimResult, ApimTest, Project, Run, Test, VirtualService

FUNCTIONAL_TYPES = ("functionalGui", "functionalApi")


def test_area(kind: str | None) -> str:
    return "functional" if str(kind or "").startswith("functional") else "performance"


def tag_names(raw, tagmap: dict) -> list[str]:
    out: list[str] = []
    for t in raw or []:
        if isinstance(t, dict):
            name = t.get("label") or t.get("name") or tagmap.get(t.get("id"))
        elif isinstance(t, int):
            name = tagmap.get(t)
        else:
            name = str(t)
        if name and name not in out:
            out.append(name)
    return out


def run_status(m: dict) -> str:
    rs = (m.get("reportStatus") or "").lower()
    if rs in ("pass", "fail", "error"):
        return {"pass": "passed", "fail": "failed", "error": "error"}[rs]
    if not m.get("ended"):
        return "running"
    if m.get("passed") is True:
        return "passed"
    if m.get("passed") is False:
        return "failed"
    return "unknown"


def parse_summary(summary: dict, aggregate_rows: list[dict] | None = None) -> dict:
    """Turn BlazeMeter's summary (+ optional aggregate report fallback) into Run column values."""
    s = dict(summary or {})
    if aggregate_rows is not None and not (s.get("tp95") or s.get("tp90") or s.get("tp99")):
        a = next((x for x in aggregate_rows if x.get("labelName") == "ALL"), None)
        if a:  # some runs have no percentiles in the summary: use the 'ALL' row of the aggregate report
            s["tp90"], s["tp95"], s["tp99"] = a.get("90line"), a.get("95line"), a.get("99line")
            for src, dst in (("avgResponseTime", "avg"), ("maxResponseTime", "max"), ("minResponseTime", "min")):
                if not s.get(dst):
                    s[dst] = a.get(src)
            if not s.get("hits") and a.get("samples"):
                s["hits"] = a["samples"]
    num = lambda k, *alt: next((s[x] for x in (k, *alt) if s.get(x)), 0) or 0  # noqa: E731
    return {
        "hits": num("hits", "samples"), "failed": num("failed", "errors"), "avg": num("avg"), "p90": num("tp90"),
        "p95": num("tp95"), "p99": num("tp99"), "min": num("min"), "max": num("max"), "users": num("maxUsers"),
        "tput": num("avgThroughput"), "duration": num("duration"), "bytes": num("bytes"),
    }


class SyncManager:
    def __init__(self, db: Database, bm: BlazeMeterClient, workers: int = 6, on_done=None, apim: ApimClient | None = None,
                 sv_base: str | None = None, apim_max: int = 100):
        self.db, self.bm, self.workers = db, bm, workers
        self.apim, self.sv_base, self.apim_max = apim, sv_base, apim_max
        self.on_done = on_done  # called after a successful sync (used for alerts)
        self._lock = threading.Lock()
        self.status = {"running": False, "progress": 0.0, "message": "", "error": None, "started": None, "finished": None}

    @property
    def running(self) -> bool:
        return self.status["running"]

    def _set(self, **kw):
        self.status.update(kw)

    def start(self, cfg: dict) -> bool:
        with self._lock:
            if self.running:
                return False
            self._set(running=True, progress=0.0, message="Starting…", error=None, started=time.time(), finished=None)
        threading.Thread(target=self.run, args=(cfg, True), daemon=True).start()
        return True

    # ------------------------------------------------------------------ the sync itself
    def run(self, cfg: dict, _already_marked: bool = False):
        if not _already_marked:
            with self._lock:
                self._set(running=True, progress=0.0, message="Starting…", error=None, started=time.time(), finished=None)
        try:
            self._run(cfg)
        except Exception as e:  # shown in the UI
            self.db.meta_set("lastSyncError", str(e))
            self._set(running=False, error=str(e), message="Sync failed", finished=time.time())
            return
        self.db.meta_set("lastSyncError", None)
        if self.on_done:
            try:
                self.on_done()
            except Exception as e:  # an alert problem must never fail the sync
                self.db.meta_set("lastAlert", {"at": time.time(), "sent": [], "error": f"alerting failed: {e}"})

    def _run(self, cfg: dict):
        bm, db = self.bm, self.db
        since = time.time() - int(cfg.get("days", 90)) * 86400
        max_runs = int(cfg.get("max", 500))
        workspaces = [int(w) for w in cfg["workspaces"]]
        self._set(progress=0.01, message="Listing projects…")

        projects, tagmap = [], {}
        for ws in workspaces:
            for p in bm.paged("/projects", {"workspaceId": ws}):
                projects.append((p["id"], p.get("name", str(p["id"])), ws))
            try:
                for t in bm.paged(f"/workspaces/{ws}/tags"):
                    tagmap[t["id"]] = t.get("label")
            except BMError:
                pass
        if not projects:
            raise BMError("No projects found in the selected workspaces")

        # ---- tests (+ tags)
        tests: dict[int, dict] = {}
        functional_error = None
        for i, (pid, pname, _ws) in enumerate(projects):
            self._set(progress=0.03 + 0.12 * i / len(projects), message=f"Listing tests · {pname}")
            listings = [("/tests", {"projectId": pid})] + [("/tests", {"projectId": pid, "type": ft}) for ft in FUNCTIONAL_TYPES]
            for n, (path, params) in enumerate(listings):
                try:
                    found = list(bm.paged(path, params))
                except BMError as e:
                    if n == 0:
                        raise
                    functional_error = functional_error or str(e)  # Functional is optional: note it, keep going
                    continue
                for t in found:
                    scen = [e.get("scenario") for e in (t.get("executions") or []) if isinstance(e, dict) and e.get("scenario")]
                    own_kind = (t.get("configuration") or {}).get("type")
                    if n and t["id"] in tests and not own_kind:
                        continue  # a server that ignores the type filter must not re-label tests the plain listing already returned
                    kind = own_kind or (params.get("type") if n else None)
                    tests[t["id"]] = {"name": t.get("name") or f"Test {t['id']}", "project": pid, "raw": t.get("tags"), "has": "tags" in t,
                                      "scen": scen, "kind": kind, "area": test_area(kind) if kind else "performance"}
        need = [tid for tid, t in tests.items() if not t["has"]]
        if need:
            def detail(tid):
                try:
                    return tid, (bm.get(f"/tests/{tid}").get("result") or {}).get("tags")
                except BMError:
                    return tid, None
            with cf.ThreadPoolExecutor(self.workers) as ex:
                for n, (tid, raw) in enumerate(ex.map(detail, need), 1):
                    tests[tid]["raw"] = raw
                    self._set(progress=0.15 + 0.1 * n / len(need), message=f"Reading test tags {n}/{len(need)}")
        for t in tests.values():
            t["tags"] = tag_names(t["raw"], tagmap)

        with db.session() as s:
            for pid, pname, ws in projects:
                row = s.get(Project, pid)
                if row:
                    row.name, row.workspace_id = pname, ws
                else:
                    s.add(Project(id=pid, name=pname, workspace_id=ws))
            for tid, t in tests.items():
                row = s.get(Test, tid)
                if row:
                    row.name, row.project_id, row.tags, row.scenarios = t["name"], t["project"], t["tags"], t["scen"]
                    row.area, row.kind = t["area"], t["kind"]
                else:
                    s.add(Test(id=tid, name=t["name"], project_id=t["project"], tags=t["tags"], scenarios=t["scen"], area=t["area"], kind=t["kind"]))
        db.meta_set("functionalError", functional_error)

        # ---- runs (masters)
        total_runs = 0
        for i, (pid, pname, _ws) in enumerate(projects):
            self._set(progress=0.25 + 0.2 * i / len(projects), message=f"Listing runs · {pname}")
            masters: list[dict] = []
            for extra in ({}, {"platform": "functional"}):
                got = 0
                try:
                    for m in bm.paged("/masters", {"projectId": pid, "sort[]": "-created", **extra}):
                        if (m.get("created") or 0) < since or got >= max_runs:
                            break
                        m["_platform"] = "functional" if extra else None
                        masters.append(m)
                        got += 1
                except BMError as e:
                    if not extra:
                        raise
                    functional_error = functional_error or str(e)
            # a run listed by both calls is kept once, as the plain listing returned it, so a server that ignores
            # the platform filter can never turn performance runs into functional ones
            masters = list({**{m["id"]: m for m in masters if m["_platform"]}, **{m["id"]: m for m in masters if not m["_platform"]}}.values())
            if not masters:
                continue
            with db.session() as s:
                existing = {r.id: r for r in s.scalars(select(Run).where(Run.id.in_([m["id"] for m in masters])))}
                for m in masters:
                    t = tests.get(m.get("testId"), {})
                    scen = [x.get("name") for x in (m.get("scenariosMapping") or []) if isinstance(x, dict) and x.get("name")]
                    if not scen:
                        scen = [e.get("scenario") for e in (m.get("executions") or []) if isinstance(e, dict) and e.get("scenario")] or t.get("scen", [])
                    is_fn = m.get("_platform") == "functional" or t.get("area") == "functional" or m.get("executionMode") == "functional"
                    fields = dict(
                        area="functional" if is_fn else "performance", project_id=pid, test_id=m.get("testId"), name=m.get("name") or t.get("name"), created=m.get("created") or 0,
                        ended=m.get("ended") or 0, status=run_status(m), scenarios=list(dict.fromkeys(scen)),
                        tags=tag_names(m.get("tags"), tagmap) or t.get("tags", []),  # report tags win, else inherit the test's
                        locations=list(dict.fromkeys(m.get("locations") or [])),
                    )
                    row = existing.get(m["id"])
                    if row:
                        for k, v in fields.items():
                            setattr(row, k, v)
                        if m.get("maxUsers"):
                            row.users = m["maxUsers"]
                    else:
                        s.add(Run(id=m["id"], users=m.get("maxUsers") or 0, **fields))
            total_runs += len(masters)

        # ---- metrics for finished runs we have not summarised yet (or whose percentiles were missing)
        with db.session() as s:
            todo = list(s.scalars(select(Run.id).where(
                Run.ended > 0, Run.created >= since, Run.area == "performance",
                or_(Run.summarized.is_(False), (Run.hits > 0) & (Run.p90 == 0) & (Run.tries < 1)))))

        def summarise(rid: int):
            try:
                summary = ((bm.get(f"/masters/{rid}/reports/main/summary").get("result") or {}).get("summary") or [{}])[0]
            except BMError:
                return rid, None
            agg_rows = None
            if not (summary.get("tp95") or summary.get("tp90") or summary.get("tp99")):
                try:
                    agg_rows = bm.get(f"/masters/{rid}/reports/aggregatereport/data").get("result") or []
                except BMError:
                    agg_rows = None
            return rid, parse_summary(summary, agg_rows)

        done = 0
        with cf.ThreadPoolExecutor(self.workers) as ex:
            pending = []
            for fut in cf.as_completed([ex.submit(summarise, rid) for rid in todo]):
                pending.append(fut.result())
                done += 1
                if len(pending) >= 25 or done == len(todo):
                    self._write_summaries(pending)
                    pending = []
                    self._set(progress=0.45 + 0.4 * done / max(len(todo), 1), message=f"Fetching run metrics {done}/{len(todo)}")

        db.meta_set("functionalError", functional_error)
        self._set(progress=0.9, message="Reading Service Virtualization…")
        self._sync_sv(workspaces)
        if self.apim is not None and self.apim.configured:
            self._set(progress=0.93, message="Reading API Monitoring…")
            self._sync_apim(since)
        db.meta_set("lastCfg", cfg)
        db.meta_set("syncedAt", time.time())
        self._set(running=False, progress=1.0, message=f"Synced {total_runs} runs from {len(projects)} projects", finished=time.time())

    # ------------------------------------------------------------------ Service Virtualization
    def _sync_sv(self, workspaces: list[int]):
        """Virtual services live on another server. A failure here is shown in the UI but never fails the sync."""
        if not self.sv_base:
            return
        err, found = None, []
        for ws in workspaces:
            try:
                for v in self.bm.paged(f"/workspaces/{ws}/service-mocks", base=self.sv_base):
                    found.append((ws, v))
            except BMError as e:
                err = err or f"workspace {ws}: {e}"
        with self.db.session() as s:
            for ws, v in found:
                vid = v.get("id")
                if vid is None:
                    continue
                vals = dict(
                    workspace_id=ws, name=v.get("name") or f"Service {vid}", description=v.get("description"),
                    status=str(v.get("status") or v.get("state") or "") or None,
                    service_name=v.get("serviceName") or (v["service"].get("name") if isinstance(v.get("service"), dict) else None),
                    created=_ts(v.get("created")), updated=_ts(v.get("updated")), created_by=v.get("createdBy"), updated_by=v.get("updatedBy"))
                row = s.get(VirtualService, int(vid))
                if row:
                    for k, x in vals.items():
                        setattr(row, k, x)
                else:
                    s.add(VirtualService(id=int(vid), **vals))
        self.db.meta_set("svError", err)
        self.db.meta_set("svSyncedAt", time.time())

    # ------------------------------------------------------------------ API Monitoring
    def _sync_apim(self, since: float):
        err = None
        try:
            buckets = self.apim.buckets()
        except BMError as e:
            self.db.meta_set("apimError", str(e))
            return
        jobs = []
        for b in buckets:
            key = b.get("key")
            if not key:
                continue
            try:
                tests = self.apim.tests(key)
            except BMError as e:
                err = err or f"bucket {b.get('name') or key}: {e}"
                continue
            for t in tests:
                if t.get("id"):
                    jobs.append((b, t))
        with self.db.session() as s:
            for b, t in jobs:
                tid = str(t["id"])
                vals = dict(bucket_key=b["key"], bucket_name=b.get("name") or b["key"], team=(b.get("team") or {}).get("name"),
                            name=t.get("name") or tid, description=t.get("description"))
                row = s.get(ApimTest, tid)
                if row:
                    for k, x in vals.items():
                        setattr(row, k, x)
                else:
                    s.add(ApimTest(id=tid, **vals))

        def fetch(job):
            b, t = job
            try:
                return job, self.apim.results(b["key"], str(t["id"]), self.apim_max), None
            except BMError as e:
                return job, [], str(e)

        with cf.ThreadPoolExecutor(self.workers) as ex:
            for n, (job, rows, e) in enumerate(ex.map(fetch, jobs), 1):
                if e:
                    err = err or e
                b, t = job
                with self.db.session() as s:
                    for r in rows:
                        rid, started = r.get("test_run_id"), _ts(r.get("started_at"))
                        if not rid or not started or started < since:
                            continue
                        vals = dict(
                            test_id=str(t["id"]), bucket_key=b["key"], started=started, finished=_ts(r.get("finished_at")),
                            status=result_status(r.get("result") or r.get("status")), assertions_defined=int(r.get("assertions_defined") or 0),
                            assertions_passed=int(r.get("assertions_passed") or 0), assertions_failed=int(r.get("assertions_failed") or 0),
                            requests=int(r.get("requests_executed") or 0), region=r.get("region"),
                            environment=r.get("environment_name") or r.get("environment_id"))
                        row = s.get(ApimResult, str(rid))
                        if row:
                            for k, x in vals.items():
                                setattr(row, k, x)
                        else:
                            s.add(ApimResult(id=str(rid), **vals))
                self._set(progress=0.93 + 0.06 * n / max(len(jobs), 1), message=f"Reading API Monitoring {n}/{len(jobs)}")
        self.db.meta_set("apimError", err)
        self.db.meta_set("apimSyncedAt", time.time())

    def _write_summaries(self, results: list[tuple[int, dict | None]]):
        with self.db.session() as s:
            for rid, vals in results:
                if vals is None:
                    continue
                r = s.get(Run, rid)
                if not r:
                    continue
                dur = vals["duration"] or (r.ended - r.created)
                r.hits, r.failed, r.avg, r.p90, r.p95, r.p99 = vals["hits"], vals["failed"], vals["avg"], vals["p90"], vals["p95"], vals["p99"]
                r.min, r.max, r.bytes = vals["min"], vals["max"], vals["bytes"]
                r.users = vals["users"] or r.users
                r.duration = dur
                r.tput = vals["tput"] or (vals["hits"] / dur if dur else 0)
                r.summarized = True
                r.tries = (r.tries or 0) + 1
