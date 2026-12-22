import csv
import io
import time

from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import Response

from .. import analytics as A
from .. import demo
from ..bm_client import BMError
from ..models import Run, RunLabels, RunTimeline

router = APIRouter()


def ctx(request: Request):
    return request.app.state.ctx


def get_filters(request: Request, days: int = 30, projects: str = "", status: str | None = None, scn: str | None = None,
                tag: str | None = None, q: str | None = None, sla: str | None = None,
                tz: int = 0, area: str = "performance", from_ms: float | None = Query(None, alias="from"),
                to_ms: float | None = Query(None, alias="to")) -> A.Filters:
    st = ctx(request).settings
    if area not in ("performance", "functional"):
        raise HTTPException(400, "area must be performance or functional here")
    return A.Filters(days=days or None, projects=[int(x) for x in projects.split(",") if x.strip().isdigit()],
                     status=status or None, scn=scn or None, tag=tag or None, q=q or None,
                     sla=A.parse_sla(sla) if sla is not None else {"p90": st.sla_p90_ms, "err": st.sla_error_pct}, tz=tz, area=area,
                     frm=from_ms / 1000 if from_ms else None, to=to_ms / 1000 if to_ms else None)


# FastAPI can't use a plain function with Request + query params as a Depends() unless declared this way:
from fastapi import Depends  # noqa: E402

F = Depends(get_filters)


@router.get("/options")
def options(request: Request, f: A.Filters = F):
    with ctx(request).db.session() as s:
        return A.options(s, f)


@router.get("/overview")
def overview(request: Request, f: A.Filters = F):
    with ctx(request).db.session() as s:
        return A.overview(s, f)


@router.get("/breakdown")
def breakdown(request: Request, dim: str = "project", dim2: str = "outcome", f: A.Filters = F):
    if dim == dim2:
        dim2 = "outcome" if dim != "outcome" else "project"
    with ctx(request).db.session() as s:
        return A.breakdown(s, f, dim, dim2)


@router.get("/projects")
def projects(request: Request, f: A.Filters = F):
    with ctx(request).db.session() as s:
        return A.projects_view(s, f)


@router.get("/tests")
def tests(request: Request, f: A.Filters = F):
    with ctx(request).db.session() as s:
        return A.tests_view(s, f)


@router.get("/runs")
def runs(request: Request, f: A.Filters = F, sort: str = "created", desc: bool = True,
         limit: int = Query(50, le=1000), offset: int = 0):
    with ctx(request).db.session() as s:
        return A.runs_page(s, f, sort, desc, limit, offset)


def labels_for(c, run: dict, retries: int = 5) -> list[dict]:
    if c.settings.demo:
        return demo.demo_labels(run)
    with c.db.session() as s:
        cached = s.get(RunLabels, run["id"])
        if cached:
            return cached.data
    if run["status"] == "running" or not run["hits"]:
        return []
    try:
        rows = c.bm.get(f"/masters/{run['id']}/reports/aggregatereport/data", retries=retries).get("result") or []
    except BMError as e:
        raise HTTPException(502, str(e))
    out = []
    for x in rows:
        samples = x.get("samples") or 0
        out.append({"label": x.get("labelName"), "samples": samples, "avg": x.get("avgResponseTime"), "med": x.get("medianResponseTime"),
                    "p90": x.get("90line"), "p95": x.get("95line"), "p99": x.get("99line"), "min": x.get("minResponseTime"),
                    "max": x.get("maxResponseTime"),
                    "err": x["errorsCount"] / samples * 100 if x.get("errorsCount") is not None and samples else (x.get("errorsRate") or 0),
                    "tput": x.get("avgThroughput")})
    c.db.save_cache(RunLabels, run["id"], out)
    return out


@router.get("/runs/{run_id}")
def run_detail(run_id: int, request: Request, f: A.Filters = F):
    c = ctx(request)
    with c.db.session() as s:
        run = A.get_run(s, run_id, f)
    if not run:
        raise HTTPException(404, "Run not found")
    return {"run": run, "labels": A.deep_clean(labels_for(c, run))}


@router.get("/runs/{run_id}/timeline")
def run_timeline(run_id: int, request: Request, interval: int = 60):
    from ..timeline import fetch_timeline
    c = ctx(request)
    if interval not in (1, 10, 60):
        raise ValueError("interval must be 1, 10 or 60 seconds")
    with c.db.session() as s:
        cached = s.get(RunTimeline, run_id)
        if cached and cached.data.get("interval") == interval:
            return cached.data
        r = s.get(Run, run_id)
        if not r:
            raise HTTPException(404, "Run not found")
        started, status = r.created, r.status
    if c.settings.demo:
        data = demo.demo_timeline(run_id, started, interval)
    else:
        if status == "running":
            raise HTTPException(409, "The run is still in progress")
        try:
            data = fetch_timeline(c.bm, run_id, interval)
        except BMError as e:
            raise HTTPException(502, str(e))
    c.db.save_cache(RunTimeline, run_id, data)
    return data


@router.get("/compare")
def compare(request: Request, ids: str, f: A.Filters = F):
    c = ctx(request)
    wanted = [int(x) for x in ids.split(",") if x.strip().isdigit()][:4]
    with c.db.session() as s:
        runs = [r for r in (A.get_run(s, i, f) for i in wanted) if r]
    labels = [labels_for(c, r) for r in runs]
    names = {x["label"] for ls in labels for x in ls if x["label"] != "ALL"}
    rows = [{"label": n, "values": [next((x["p90"] for x in ls if x["label"] == n), None) for ls in labels]} for n in names]
    rows.sort(key=lambda r: -max((v or 0) for v in r["values"]))
    return A.deep_clean({"runs": runs, "rows": rows[:14]})


def _csv(name: str, header: list[str], rows: list[list]) -> Response:
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(header)
    w.writerows(rows)
    return Response(buf.getvalue(), media_type="text/csv", headers={"Content-Disposition": f'attachment; filename="{name}"'})


@router.get("/export/runs.csv")
def export_runs(request: Request, f: A.Filters = F):
    with ctx(request).db.session() as s:
        _, _, cur, _ = A.current_and_previous(s, f)
    cols = ["id", "name", "projectLabel", "testName", "scenarios", "tags", "locations", "status", "created", "duration", "users", "hits",
            "failed", "errPct", "avg", "p90", "p95", "p99", "tput"]
    rows = [[";".join(r[c]) if isinstance(r[c], list) else (time.strftime("%Y-%m-%d %H:%M:%S", time.gmtime(r[c] / 1000)) if c == "created" else r[c])
             for c in cols] for r in cur]
    return _csv("blazemeter_runs.csv", cols, rows)


@router.get("/export/breakdown.csv")
def export_breakdown(request: Request, dim: str = "project", f: A.Filters = F):
    with ctx(request).db.session() as s:
        _, _, cur, _ = A.current_and_previous(s, f)
    header = [dim, "runs", "passed", "failed", "error", "pass_rate", "avg_ms", "p90_ms", "error_pct", "last_run_utc"]
    rows = []
    for name, rs in A.group_by(cur, dim, f.tz).items():
        a = A.agg(rs)
        rows.append([name, a["n"], a["passN"], a["failN"], a["errN"], a["passRate"], a["avg"], a["p90"], a["errPct"],
                     time.strftime("%Y-%m-%d %H:%M", time.gmtime(a["last"] / 1000)) if a["last"] else ""])
    rows.sort(key=lambda r: -r[1])
    return _csv(f"runs_by_{dim}.csv", header, rows)
