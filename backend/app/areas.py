"""Views for the two areas that are not test-run based: Service Virtualization and API Monitoring."""
from __future__ import annotations

import time

from sqlalchemy import select

from .analytics import DAY, deep_clean
from .models import ApimResult, ApimTest, VirtualService


def _rate(passed: int, failed: int) -> float | None:
    return passed / (passed + failed) * 100 if passed + failed else None


# ------------------------------------------------------------------------------ Service Virtualization
def sv_view(s, days: int | None, q: str | None = None, now: float | None = None) -> dict:
    now = now or time.time()
    since = now - days * DAY if days else 0
    rows = list(s.scalars(select(VirtualService).order_by(VirtualService.updated.desc())))
    needle = (q or "").lower()
    items = [
        {"id": v.id, "name": v.name, "description": v.description, "status": v.status, "service": v.service_name,
         "workspaceId": v.workspace_id, "created": v.created * 1000, "updated": v.updated * 1000, "createdBy": v.created_by,
         "updatedBy": v.updated_by, "recent": v.updated >= since or v.created >= since}
        for v in rows if not needle or needle in f"{v.name} {v.description or ''} {v.service_name or ''} {v.created_by or ''}".lower()
    ]
    by_creator: dict[str, int] = {}
    for v in rows:
        by_creator[v.created_by or "unknown"] = by_creator.get(v.created_by or "unknown", 0) + 1
    by_status: dict[str, int] = {}
    for v in rows:
        by_status[v.status or "not reported"] = by_status.get(v.status or "not reported", 0) + 1
    weeks: dict[int, int] = {}
    for v in rows:
        if v.updated and v.updated >= since:
            wk = int(v.updated // (7 * DAY))
            weeks[wk] = weeks.get(wk, 0) + 1
    return deep_clean({
        "kpi": {"services": len(rows), "createdInPeriod": sum(1 for v in rows if v.created >= since),
                "updatedInPeriod": sum(1 for v in rows if v.updated >= since), "creators": len(by_creator),
                "workspaces": len({v.workspace_id for v in rows})},
        "items": items,
        "byCreator": sorted(({"name": k, "count": c} for k, c in by_creator.items()), key=lambda x: -x["count"])[:10],
        "byStatus": sorted(({"name": k, "count": c} for k, c in by_status.items()), key=lambda x: -x["count"]),
        "updatesWeekly": [{"t": wk * 7 * DAY * 1000, "n": n} for wk, n in sorted(weeks.items())],
        "statusKnown": any(v.status for v in rows),
    })


# ------------------------------------------------------------------------------------- API Monitoring
def apim_view(s, days: int | None, bucket: str | None = None, tz: int = 0, now: float | None = None) -> dict:
    now = now or time.time()
    since = now - days * DAY if days else 0
    tests = {t.id: t for t in s.scalars(select(ApimTest)) if not bucket or t.bucket_key == bucket}
    stmt = select(ApimResult).where(ApimResult.started >= since).order_by(ApimResult.started)
    results = [r for r in s.scalars(stmt) if r.test_id in tests]
    all_buckets = {}
    for t in s.scalars(select(ApimTest)):
        all_buckets[t.bucket_key] = {"key": t.bucket_key, "name": t.bucket_name, "team": t.team}

    def agg(rs: list[ApimResult]) -> dict:
        p = sum(1 for r in rs if r.status == "passed")
        f = sum(1 for r in rs if r.status == "failed")
        ap, af = sum(r.assertions_passed for r in rs), sum(r.assertions_failed for r in rs)
        durs = [r.finished - r.started for r in rs if r.finished and r.finished >= r.started]
        return {"runs": len(rs), "passed": p, "failed": f, "passRate": _rate(p, f), "assertionRate": _rate(ap, af),
                "avgDuration": sum(durs) / len(durs) if durs else None, "requests": sum(r.requests for r in rs)}

    by_test: dict[str, list[ApimResult]] = {}
    for r in results:
        by_test.setdefault(r.test_id, []).append(r)

    test_rows = []
    for tid, t in tests.items():
        rs = by_test.get(tid, [])
        last = rs[-1] if rs else None
        a = agg(rs)
        test_rows.append({"id": tid, "name": t.name, "bucket": t.bucket_name, "bucketKey": t.bucket_key, **a,
                          "lastStatus": last.status if last else None, "lastRun": last.started * 1000 if last else None,
                          "regions": sorted({r.region for r in rs if r.region}),
                          "recent": [r.status for r in rs[-12:]]})
    test_rows.sort(key=lambda r: (r["lastStatus"] != "failed", -(r["failed"] or 0), r["name"].lower()))

    bucket_rows = []
    for key, b in sorted(all_buckets.items(), key=lambda kv: kv[1]["name"].lower()):
        if bucket and key != bucket:
            continue
        mine = [t for t in test_rows if t["bucketKey"] == key]
        rs = [r for r in results if r.bucket_key == key]
        a = agg(rs)
        bucket_rows.append({**b, "tests": len(mine), **a, "failing": sum(1 for t in mine if t["lastStatus"] == "failed"),
                            "lastRun": rs[-1].started * 1000 if rs else None})

    daily: dict[int, dict] = {}
    for r in results:
        d = int((r.started + tz * 60) // DAY)
        row = daily.setdefault(d, {"passed": 0, "failed": 0, "other": 0})
        row[r.status if r.status in ("passed", "failed") else "other"] += 1
    series = [{"t": (d * DAY - tz * 60) * 1000, **v} for d, v in sorted(daily.items())]

    name_of = {t.id: (t.name, t.bucket_name) for t in tests.values()}
    recent_failures = [
        {"id": r.id, "test": name_of[r.test_id][0], "bucket": name_of[r.test_id][1], "started": r.started * 1000,
         "duration": r.finished - r.started if r.finished >= r.started > 0 else None, "assertionsFailed": r.assertions_failed,
         "region": r.region, "environment": r.environment}
        for r in reversed([r for r in results if r.status == "failed"][-25:])
    ]
    return deep_clean({
        "kpi": {**agg(results), "buckets": len(bucket_rows), "tests": len(tests),
                "failingNow": sum(1 for t in test_rows if t["lastStatus"] == "failed")},
        "daily": series, "buckets": bucket_rows, "tests": test_rows, "recentFailures": recent_failures,
        "allBuckets": sorted(all_buckets.values(), key=lambda b: b["name"].lower()),
    })
