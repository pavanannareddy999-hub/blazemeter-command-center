from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel

from .. import analytics as A
from .. import trends as T
from .. import watchlist as W
from ..models import Watch
import time
from .data import F, ctx, labels_for

router = APIRouter()


@router.get("/trend/groups")
def group_trend(request: Request, dim: str = "scenario", top: int = 10, f: A.Filters = F):
    if f.area != "performance":
        raise HTTPException(400, "Trends need response-time metrics, which only Performance runs have.")
    try:
        with ctx(request).db.session() as s:
            return T.group_trend(s, f, dim, max(1, min(top, 20)))
    except ValueError as e:
        raise HTTPException(400, str(e))


@router.get("/trend/transactions")
def transaction_trend(request: Request, runs: int = 40, period: str = "current", f: A.Filters = F):
    if f.area != "performance":
        raise HTTPException(400, "Transactions only exist for Performance runs.")
    if not f.scn:
        raise HTTPException(400, "Pick a test first (scn=<projectId>|<test name>).")
    return T.transaction_trend(ctx(request), f, labels_for, max_runs=max(2, min(runs, 120)),
                                period=period if period in ("current", "previous") else "current")


@router.get("/trend/report")
def trend_report(request: Request, ids: str, f: A.Filters = F):
    if f.area != "performance":
        raise HTTPException(400, "Trend reports need Performance runs.")
    wanted = [int(x) for x in ids.split(",") if x.strip().isdigit()][:30]
    if len(wanted) < 2:
        raise HTTPException(400, "Pick at least two runs.")
    return T.trend_report(ctx(request), f, wanted, labels_for)


@router.get("/trend/transaction-across-tests")
def transaction_across_tests(request: Request, label: str, per_test: int = 12, f: A.Filters = F):
    if f.area != "performance":
        raise HTTPException(400, "Transactions only exist for Performance runs.")
    if not label.strip():
        raise HTTPException(400, "Give the transaction name.")
    return T.transaction_across_tests(ctx(request), f, label.strip(), labels_for, per_test=max(2, min(per_test, 40)))


METRIC_KEYS = ("avg", "p90", "p95", "p99", "max", "err", "tput", "samples")


@router.get("/trend/transaction-analysis")
def transaction_analysis(request: Request, metric: str = "p90", runs: int = 40, f: A.Filters = F):
    if f.area != "performance" or not f.scn:
        raise HTTPException(400, "Pick a Performance test first.")
    if metric not in METRIC_KEYS:
        raise HTTPException(400, f"metric must be one of {', '.join(METRIC_KEYS)}")
    return T.transaction_analysis(ctx(request), f, metric, labels_for, max_runs=max(2, min(runs, 120)))


@router.get("/trend/errors")
def error_trend(request: Request, runs: int = 40, f: A.Filters = F):
    if f.area != "performance" or not f.scn:
        raise HTTPException(400, "Pick a Performance test first.")
    return T.error_trend(ctx(request), f, labels_for, max_runs=max(2, min(runs, 120)))


@router.get("/trend/load-curve")
def load_curve(request: Request, x: str = "users", y: str = "p90", top: int = 6, f: A.Filters = F):
    if f.area != "performance":
        raise HTTPException(400, "Load curves need Performance runs.")
    try:
        with ctx(request).db.session() as s:
            return T.load_curve(s, f, x, y, max(1, min(top, 12)))
    except ValueError as e:
        raise HTTPException(400, str(e))


class WatchIn(BaseModel):
    scn: str
    label: str
    metric: str = "p90"


@router.get("/watchlist")
def watch_list(request: Request):
    return {"items": W.list_items(ctx(request))}


@router.post("/watchlist")
def watch_add(body: WatchIn, request: Request):
    if body.metric not in METRIC_KEYS or body.metric == "samples" or not body.scn or not body.label:
        raise HTTPException(400, "Need scn, label and a latency/error/throughput metric.")
    c = ctx(request)
    with c.db.session() as s:
        dup = s.query(Watch).filter_by(scn_key=body.scn, label=body.label, metric=body.metric).first()
        if not dup:
            s.add(Watch(scn_key=body.scn, label=body.label, metric=body.metric, created=time.time()))
    return {"items": W.list_items(c)}


@router.delete("/watchlist/{wid}")
def watch_remove(wid: int, request: Request):
    c = ctx(request)
    with c.db.session() as s:
        w = s.get(Watch, wid)
        if w:
            s.delete(w)
    return {"items": W.list_items(c)}
