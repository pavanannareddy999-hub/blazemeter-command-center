"""Trend views: groups (scenario / test / tag ...) over time, and per-transaction trends across the runs of one test."""
from __future__ import annotations

import math
from concurrent.futures import ThreadPoolExecutor, wait

from . import analytics as A
from . import txanalysis as X

HOUR = 3600
RUN_METRICS = ("avg", "p90", "p95", "p99", "max", "err", "tput", "runs")
TX_METRICS = ("avg", "p90", "p95", "p99", "max", "err", "tput", "samples")
GROUP_DIMS = ("scenario", "test", "tag", "project", "location")


def granularity(span: float) -> tuple[str, float]:
    if span <= 2 * A.DAY:
        return "hour", HOUR
    if span <= 150 * A.DAY:
        return "day", A.DAY
    return "week", 7 * A.DAY


def _starts(frm: float, to: float, step: float, tz: int) -> list[float]:
    # align to the viewer's local hour / midnight so buckets match their clock
    off = tz * 60
    t = math.floor((frm + off) / step) * step - off
    out = []
    while t <= to:
        out.append(t)
        t += step
    return out


def _point(rs: list[dict]) -> dict:
    a = A.agg(rs)
    return {"avg": a["avg"], "p90": a["p90"], "p95": a["p95"], "p99": a["p99"], "err": a["errPct"], "tput": a["tput"],
            "max": max((r["max"] for r in rs if r["hits"] > 0 and r["max"]), default=None), "runs": len(rs)}


def group_trend(s, f: A.Filters, dim: str, top: int = 10, now: float | None = None) -> dict:
    if dim not in GROUP_DIMS:
        raise ValueError(f"dim must be one of {', '.join(GROUP_DIMS)}")
    frm, to, cur, _ = A.current_and_previous(s, f, now)
    gran, step = granularity(to - frm)
    starts = _starts(frm, to, step, f.tz)
    groups = []
    for name, rs in A.group_by(cur, dim, f.tz).items():
        buckets: list[list[dict]] = [[] for _ in starts]
        for r in rs:
            buckets[A.bucket_index(starts, r["created"] / 1000)].append(r)
        series = {m: [] for m in RUN_METRICS}
        for b in buckets:
            p = _point([r for r in b])
            measured = any(r["hits"] > 0 for r in b)
            for m in RUN_METRICS:
                series[m].append(p[m] if (m == "runs" or measured) else None)
        whole = _point(rs)
        sp = A.spark(rs, "p90", 200)
        h = len(sp) // 2
        change = None
        if len(sp) >= 4 and sum(sp[:h]):
            change = (sum(sp[h:]) / (len(sp) - h) - sum(sp[:h]) / h) / (sum(sp[:h]) / h) * 100
        groups.append({"name": name, "runs": len(rs), "series": series, "overall": whole, "change": change,
                       "projectId": rs[0]["projectId"], "scnKey": rs[0]["scnKey"]})
    groups.sort(key=lambda g: -g["runs"])
    total = len(groups)
    groups = groups[:top]
    return A.deep_clean({"dim": dim, "granularity": gran, "starts": [t * 1000 for t in starts], "groups": groups, "totalGroups": total,
                         "range": {"from": frm * 1000, "to": to * 1000}})



def _load_labels(c, runs: list[dict], get_labels, fetch_cap: int, deadline: float) -> tuple[dict[int, list], int, list[str]]:
    """Per-run transaction rows: from the cache, plus up to `fetch_cap` runs (newest first) fetched from BlazeMeter.
    Returns (rows by run id, runs still pending, error messages). A call never waits longer than `deadline` seconds."""
    from .models import RunLabels
    cached: dict[int, list] = {}
    if runs:
        with c.db.session() as s:
            for r in runs:
                row = s.get(RunLabels, r["id"])
                if row:
                    cached[r["id"]] = row.data
    todo = [r for r in runs if r["id"] not in cached]
    if c.settings.demo:  # generated locally, nothing to wait for
        fetch_cap = len(todo)
    batch = todo[-fetch_cap:] if (fetch_cap and get_labels) else []
    errors: list[str] = []

    def one(r):
        try:
            return r["id"], get_labels(c, r, retries=2)
        except Exception as e:  # noqa: BLE001 - one bad run must not hide the rest
            errors.append(getattr(e, "detail", None) or str(e))
            return r["id"], None

    if batch:
        # slow runs keep loading in the background (labels_for caches them) and the next call picks them up
        ex = ThreadPoolExecutor(max_workers=6)
        futs = [ex.submit(one, r) for r in batch]
        done, _ = wait(futs, timeout=deadline)
        ex.shutdown(wait=False, cancel_futures=True)
        for fu in done:
            rid, lab = fu.result()
            if lab is not None:
                cached[rid] = lab
    pending = len([r for r in runs if r["id"] not in cached])
    return cached, pending, errors


def _usable(runs: list[dict]) -> list[dict]:
    return [r for r in runs if r["hits"] > 0 and r["status"] != "running"]


def transaction_trend(c, f: A.Filters, get_labels, max_runs: int = 40, fetch_cap: int = 6, deadline: float = 20,
                      period: str = "current", now: float | None = None) -> dict:
    """Per-transaction series over the (up to) `max_runs` newest finished runs of the test selected by f.scn.
    `period="previous"` uses the equally long period right before the selected one (for overlays).
    Labels of runs not seen before are fetched from BlazeMeter (newest first, at most `fetch_cap` per call so every call
    returns quickly); `pending` says how many are left."""
    with c.db.session() as s:
        frm, to, cur, prev = A.current_and_previous(s, f, now)
    runs = _usable(prev if period == "previous" else cur)[-max_runs:]
    cached, pending, errors = _load_labels(c, runs, get_labels, fetch_cap, deadline)
    shown = [r for r in runs if r["id"] in cached]
    idx = {r["id"]: i for i, r in enumerate(shown)}
    tx: dict[str, dict] = {}
    for r in shown:
        for row in cached[r["id"]]:
            name = row.get("label")
            if not name:
                continue
            t = tx.setdefault(name, {"label": name, "overall": name == "ALL", "samples": 0,
                                     "series": {m: [None] * len(shown) for m in TX_METRICS}})
            i = idx[r["id"]]
            t["samples"] += row.get("samples") or 0
            for m in TX_METRICS:
                t["series"][m][i] = row.get(m)
    items = sorted(tx.values(), key=lambda t: (not t["overall"], -t["samples"]))
    return A.deep_clean({
        "runs": [{"id": r["id"], "created": r["created"], "name": r["name"], "status": r["status"], "users": r["users"],
                  "tags": r["tags"], "duration": r["duration"]} for r in shown],
        "transactions": items[:151], "totalTransactions": len(items),
        "total": len(runs), "pending": pending, "fetchErrors": errors[:3],
        "test": shown[-1]["testName"] if shown else None, "scnKey": f.scn, "period": period,
        "range": {"from": (frm - (to - frm) if period == "previous" else frm) * 1000, "to": (frm if period == "previous" else to) * 1000},
    })


def trend_report(c, f: A.Filters, ids: list[int], get_labels, fetch_cap: int = 6, deadline: float = 20) -> dict:
    """LoadRunner-style trend report: the chosen runs (any tests, oldest first) with every transaction's stats per run.
    Runs without result data are listed in `skipped`. Labels not seen before are fetched a few per call; `pending` says how many are left."""
    with c.db.session() as s:
        found = [r for r in (A.get_run(s, i, f) for i in dict.fromkeys(ids)) if r]
    found.sort(key=lambda r: r["created"])
    usable = _usable(found)
    skipped = [{"id": r["id"], "name": r["name"]} for r in found if r not in usable]
    cached, pending, errors = _load_labels(c, usable, get_labels, fetch_cap, deadline)
    shown = [r for r in usable if r["id"] in cached]
    idx = {r["id"]: i for i, r in enumerate(shown)}
    tx: dict[str, dict] = {}
    for r in shown:
        for row in cached[r["id"]]:
            name = row.get("label")
            if not name:
                continue
            t = tx.setdefault(name, {"label": name, "overall": name == "ALL", "samples": 0,
                                     "series": {m: [None] * len(shown) for m in TX_METRICS}})
            t["samples"] += row.get("samples") or 0
            for m in TX_METRICS:
                t["series"][m][idx[r["id"]]] = row.get(m)
    items = sorted(tx.values(), key=lambda t: (not t["overall"], -t["samples"]))
    keep = ("id", "name", "created", "status", "users", "tags", "duration", "testName", "projectLabel", "scnKey", "hits", "failed", "errPct",
            "avg", "p90", "p95", "p99", "tput", "breach")
    return A.deep_clean({"runs": [{k: r.get(k) for k in keep} for r in shown], "transactions": items[:301], "totalTransactions": len(items),
                         "total": len(usable), "pending": pending, "fetchErrors": errors[:3], "skipped": skipped})


def transaction_across_tests(c, f: A.Filters, label: str, get_labels, per_test: int = 12, max_tests: int = 8,
                             fetch_cap: int = 6, deadline: float = 20, now: float | None = None) -> dict:
    """One transaction (matched by exact name) followed through every test that has it: the newest `per_test` finished
    runs of each of the `max_tests` busiest tests in the selected period/filters."""
    with c.db.session() as s:
        _, _, cur, _ = A.current_and_previous(s, f, now)
    by_test: dict[str, list[dict]] = {}
    for r in _usable(cur):
        by_test.setdefault(r["scnKey"], []).append(r)
    ranked = sorted(by_test.values(), key=lambda rs: -len(rs))[:max_tests]
    runs = [r for rs in ranked for r in rs[-per_test:]]
    runs.sort(key=lambda r: r["created"])
    cached, pending, errors = _load_labels(c, runs, get_labels, fetch_cap, deadline)
    tests = []
    for rs in ranked:
        pts = []
        for r in rs[-per_test:]:
            row = next((x for x in cached.get(r["id"], []) if x.get("label") == label), None)
            if row:
                pts.append({"id": r["id"], "created": r["created"], **{m: row.get(m) for m in TX_METRICS}})
        if pts:
            tests.append({"scnKey": rs[0]["scnKey"], "test": rs[0]["testName"], "project": rs[0]["projectLabel"], "points": pts})
    return A.deep_clean({"label": label, "tests": tests, "testsChecked": len(ranked), "total": len(runs), "pending": pending,
                         "fetchErrors": errors[:3]})


def transaction_analysis(c, f: A.Filters, metric: str, get_labels=None, max_runs: int = 40, now: float | None = None) -> dict:
    """Facts about each transaction of the selected test, from runs whose labels are already cached (never fetches):
    where its level changed, how stable it is, its share of the response time, a suggested limit."""
    with c.db.session() as s:
        _, _, cur, _ = A.current_and_previous(s, f, now)
    runs = _usable(cur)[-max_runs:]
    cached, pending, _ = _load_labels(c, runs, get_labels if c.settings.demo else None, 0, 20)  # demo labels are generated, real ones come from the cache only
    shown = [r for r in runs if r["id"] in cached]
    series: dict[str, list] = {}
    weight: dict[str, float] = {}
    for i, r in enumerate(shown):
        for row in cached[r["id"]]:
            name = row.get("label")
            if not name:
                continue
            series.setdefault(name, [None] * len(shown))[i] = row.get(metric)
            if name != "ALL":
                weight[name] = weight.get(name, 0.0) + (row.get("samples") or 0) * (row.get("avg") or 0)
    total = sum(weight.values()) or 1.0
    out = {}
    for name, vals in series.items():
        cp = X.change_point(vals, metric)
        if cp:
            run = shown[cp["index"]]
            cp = {**cp, "runId": run["id"], "created": run["created"], "runName": run["name"]}
        out[name] = {"changePoint": cp, "stability": X.stability(vals), "suggestedSla": X.suggest_sla(vals, metric),
                     "degradation": X.degradation(vals, metric),
                     "share": weight[name] / total * 100 if name in weight else None, "timeMs": weight.get(name)}
    return A.deep_clean({"metric": metric, "loaded": len(shown), "total": len(runs), "pending": pending, "items": out})


# ---------------------------------------------------------------------------------------------- errors
def fetch_run_errors(c, run: dict, retries: int = 5) -> list[dict]:
    """Rows of BlazeMeter's errors report for a run: [{message, code, label, count}]. Cached. The field names are
    read defensively because they come from BlazeMeter's report API and differ a little between report versions."""
    from .models import RunErrors
    if c.settings.demo:
        from . import demo
        return demo.demo_errors(run)
    with c.db.session() as s:
        row = s.get(RunErrors, run["id"])
        if row:
            return row.data
    raw = c.bm.get(f"/masters/{run['id']}/reports/errorsreport/data", retries=retries).get("result") or []
    out = []
    for x in raw:
        if not isinstance(x, dict):
            continue
        for sub in (x.get("errors") if isinstance(x.get("errors"), list) else [x]):
            if not isinstance(sub, dict):
                continue
            msg = sub.get("errorMessage") or sub.get("message") or sub.get("responseMessage") or sub.get("rm") or sub.get("name")
            cnt = sub.get("count") or sub.get("errorsCount") or sub.get("errorCount") or sub.get("samples") or 0
            if msg is None and not cnt:
                continue
            out.append({"message": str(msg or "(no message)")[:300], "code": str(sub.get("errorCode") or sub.get("responseCode") or sub.get("rc") or sub.get("code") or "") or None,
                        "label": x.get("labelName") or sub.get("labelName") or sub.get("label") or None, "count": cnt})
    c.db.save_cache(RunErrors, run["id"], out)
    return out


def error_trend(c, f: A.Filters, get_labels, max_runs: int = 40, fetch_cap: int = 6, deadline: float = 20, now: float | None = None) -> dict:
    """Error counts per transaction per run (from the label stats) and the top error messages (from the errors report,
    only for runs that had errors; fetched a few runs per call like the other views)."""
    with c.db.session() as s:
        _, _, cur, _ = A.current_and_previous(s, f, now)
    runs = _usable(cur)[-max_runs:]
    cached, pending_labels, errs = _load_labels(c, runs, get_labels, fetch_cap, deadline)
    shown = [r for r in runs if r["id"] in cached]
    counts: dict[str, list] = {}
    for i, r in enumerate(shown):
        for row in cached[r["id"]]:
            name = row.get("label")
            if not name or name == "ALL":
                continue
            n = (row.get("samples") or 0) * (row.get("err") or 0) / 100
            counts.setdefault(name, [0.0] * len(shown))[i] = round(n)
    ranked = sorted(counts.items(), key=lambda kv: -sum(kv[1]))
    ranked = [(k, v) for k, v in ranked if sum(v)]
    top = ranked[:7]
    rest = [sum(v[i] for _, v in ranked[7:]) for i in range(len(shown))] if len(ranked) > 7 else None
    by_tx = [{"label": k, "total": sum(v), "series": v} for k, v in top]
    if rest and any(rest):
        by_tx.append({"label": "Other transactions", "total": sum(rest), "series": rest, "other": True})
    # messages: only runs that had errors, newest first, capped
    had_errors = {r["id"] for i, r in enumerate(shown) if any(v[i] for _, v in ranked)}
    err_runs = [r for r in shown if r["id"] in had_errors][-12:]
    todo = [r for r in err_runs if not _errors_cached(c, r)]
    allowed = {r["id"] for r in todo[-(len(todo) if c.settings.demo else fetch_cap):]}
    todo_ids = {r["id"] for r in todo}
    msgs_by_run, merrors = {}, []
    for r in err_runs:
        if r["id"] in todo_ids and r["id"] not in allowed:
            continue
        try:
            msgs_by_run[r["id"]] = fetch_run_errors(c, r, retries=2)
        except Exception as e:  # noqa: BLE001 - the errors report is optional
            merrors.append(getattr(e, "detail", None) or str(e))
    pending_msgs = len([r for r in err_runs if r["id"] not in msgs_by_run])
    agg: dict[tuple, dict] = {}
    for rid, rows in msgs_by_run.items():
        for x in rows:
            k = (x["message"], x.get("code"))
            a = agg.setdefault(k, {"message": x["message"], "code": x.get("code"), "count": 0, "runs": set(), "labels": {}, "lastRun": 0})
            a["count"] += x.get("count") or 0
            a["runs"].add(rid)
            if x.get("label"):
                a["labels"][x["label"]] = a["labels"].get(x["label"], 0) + (x.get("count") or 0)
            a["lastRun"] = max(a["lastRun"], next((r["created"] for r in shown if r["id"] == rid), 0))
    messages = sorted(agg.values(), key=lambda a: -a["count"])[:12]
    for a in messages:
        a["runs"] = len(a["runs"])
        a["labels"] = [k for k, _ in sorted(a["labels"].items(), key=lambda kv: -kv[1])[:4]]
    return A.deep_clean({"runs": [{"id": r["id"], "created": r["created"]} for r in shown], "byTransaction": by_tx, "messages": messages,
                         "total": len(runs), "pending": pending_labels + pending_msgs, "fetchErrors": (errs + merrors)[:3],
                         "messagesFrom": len(msgs_by_run), "messagesFailed": bool(merrors)})


def _errors_cached(c, run) -> bool:
    from .models import RunErrors
    if c.settings.demo:
        return True
    with c.db.session() as s:
        return s.get(RunErrors, run["id"]) is not None


# ---------------------------------------------------------------------------------------------- response time vs load
LOAD_X = {"users": "users", "tput": "tput"}


def load_curve(s, f: A.Filters, x: str, y: str, top: int = 6, now: float | None = None) -> dict:
    if x not in LOAD_X or y not in ("avg", "p90", "p95", "p99", "max", "err"):
        raise ValueError("x must be users or tput; y one of avg, p90, p95, p99, max, err")
    _, _, cur, _ = A.current_and_previous(s, f, now)
    by_test: dict[str, list[dict]] = {}
    for r in _usable(cur):
        if r[LOAD_X[x]]:
            by_test.setdefault(r["scnKey"], []).append(r)
    tests = []
    for rs in sorted(by_test.values(), key=lambda g: -len(g))[:top]:
        pts = [{"id": r["id"], "created": r["created"], "x": r[LOAD_X[x]], "y": r[y if y != "err" else "errPct"], "name": r["name"]} for r in rs]
        knee = X.load_knee([(p["x"], p["y"]) for p in pts], I_FLOOR(y))
        tests.append({"scnKey": rs[0]["scnKey"], "test": rs[0]["testName"], "project": rs[0]["projectLabel"], "points": pts, "knee": knee})
    return A.deep_clean({"x": x, "y": y, "tests": tests})


def I_FLOOR(y: str) -> float:
    return X.FLOOR.get(y, 0.0)
