"""All aggregation lives here so the frontend stays thin and the numbers are testable."""
from __future__ import annotations

import math
import time
from dataclasses import dataclass, field
from datetime import datetime, timezone

from sqlalchemy import select

from .models import Project, Run, SlaRule, Test

DAY = 86400


@dataclass
class Filters:
    days: int | None = 30  # None / 0 = all time
    frm: float | None = None  # custom range, epoch seconds; when set it replaces `days`
    to: float | None = None
    projects: list[int] = field(default_factory=list)
    status: str | None = None
    scn: str | None = None  # "<projectId>|<test name>"
    tag: str | None = None
    q: str | None = None
    # SLA rules: key -> threshold. Upper limits for avg/p90/p95/p99/max (ms) and err (%), a lower limit for tput (hits/s).
    sla: dict[str, float] = field(default_factory=lambda: {"p90": 2000.0, "err": 2.0})
    tz: int = 0  # minutes east of UTC, so day/month buckets match the viewer's clock
    area: str = "performance"  # performance | functional (Service Virtualization and API Monitoring have their own tables)


def clean(v):
    if isinstance(v, float) and (math.isnan(v) or math.isinf(v)):
        return None
    return v


# ---------------------------------------------------------------------------------------- loading
def project_labels(s) -> dict[int, str]:
    rows = s.execute(select(Project.id, Project.name)).all()
    counts: dict[str, int] = {}
    for _, n in rows:
        counts[n] = counts.get(n, 0) + 1
    return {i: (f"{n} #{i}" if counts[n] > 1 else n) for i, n in rows}


SLA_KEYS = ("avg", "p90", "p95", "p99", "max", "err", "tput")


def parse_sla(text: str | None) -> dict[str, float] | None:
    """'p95:2000,err:2' -> {'p95': 2000.0, 'err': 2.0}. Empty string = no rules; None = use defaults."""
    if text is None:
        return None
    out: dict[str, float] = {}
    for part in text.split(","):
        k, _, v = part.partition(":")
        k = k.strip()
        if k in SLA_KEYS and v.strip():
            try:
                out[k] = float(v)
            except ValueError:
                raise ValueError(f"Bad SLA value for {k}: {v!r}")
    return out


def sla_breaches(vals: dict[str, float | None], rules: dict[str, float]) -> list[str]:
    out = []
    for k, limit in rules.items():
        v = vals.get(k)
        if v is None:
            continue
        if (k == "tput" and v < limit) or (k != "tput" and v > limit):
            out.append(k)
    return out


def load_scoped(s) -> dict[str, dict]:
    return {k: v or {} for k, v in s.execute(select(SlaRule.key, SlaRule.rules)).all()}


def effective_sla(base: dict[str, float], scoped: dict[str, dict], tags: list[str], scn_key: str) -> dict[str, float]:
    """Global rules, overridden by tag rules, overridden by test rules. A null value switches a metric off."""
    rules: dict[str, float | None] = dict(base)
    for t in sorted(tags):
        rules.update(scoped.get(f"tag:{t}", {}))
    rules.update(scoped.get(f"test:{scn_key}", {}))
    return {k: float(v) for k, v in rules.items() if v is not None and k in SLA_KEYS}


def run_dict(r: Run, plabel: str, pname: str, tname: str | None, f: Filters, scoped: dict | None = None) -> dict:
    test_name = tname or r.name or f"Test {r.test_id}"
    hits = r.hits or 0
    err = (r.failed or 0) / hits * 100 if hits else 0.0
    rules = effective_sla(f.sla, scoped or {}, r.tags or [], f"{r.project_id}|{test_name}")
    breaches = sla_breaches({"avg": r.avg, "p90": r.p90, "p95": r.p95, "p99": r.p99, "max": r.max, "err": err, "tput": r.tput}, rules) if hits and r.status != "running" else []
    return {
        "id": r.id, "area": r.area or "performance", "name": r.name or test_name, "projectId": r.project_id, "projectName": pname, "projectLabel": plabel,
        "testId": r.test_id, "testName": test_name, "scnKey": f"{r.project_id}|{test_name}", "scenarios": r.scenarios or [],
        "tags": r.tags or [], "locations": r.locations or [], "created": r.created * 1000, "ended": (r.ended or 0) * 1000,
        "status": r.status, "duration": r.duration or 0, "users": r.users or 0, "hits": hits, "failed": r.failed or 0,
        "errPct": err, "avg": r.avg, "p90": r.p90, "p95": r.p95, "p99": r.p99, "min": r.min, "max": r.max,
        "tput": r.tput, "bytes": r.bytes, "breach": bool(breaches), "breaches": breaches, "sla": rules,
    }


def load_runs(s, f: Filters, since: float | None = None, until: float | None = None) -> list[dict]:
    """Runs matching the filters, oldest first. since/until are epoch seconds."""
    labels = project_labels(s)
    names = dict(s.execute(select(Project.id, Project.name)).all())
    tnames = dict(s.execute(select(Test.id, Test.name)).all())
    scoped = load_scoped(s)
    stmt = select(Run).where(Run.area == f.area)
    if f.projects:
        stmt = stmt.where(Run.project_id.in_(f.projects))
    if since is not None:
        stmt = stmt.where(Run.created >= since)
    if until is not None:
        stmt = stmt.where(Run.created < until)
    if f.status:
        stmt = stmt.where(Run.status == f.status)
    out = []
    q = (f.q or "").lower()
    for r in s.scalars(stmt.order_by(Run.created)):
        if r.project_id not in names:
            continue
        d = run_dict(r, labels[r.project_id], names[r.project_id], tnames.get(r.test_id), f, scoped)
        if f.scn and d["scnKey"] != f.scn:
            continue
        if f.tag and f.tag not in d["tags"]:
            continue
        if q and q not in f"{d['name']} {d['testName']} {d['projectName']} {d['id']}".lower():
            continue
        out.append(d)
    return out


def window(s, f: Filters, now: float | None = None) -> tuple[float, float, float | None]:
    """(from, to, span) in epoch seconds; 'all time' starts at the oldest matching run."""
    now = now or time.time()
    if f.frm:
        end = min(f.to, now) if f.to else now
        end = max(end, f.frm + 60)
        return f.frm, end, end - f.frm
    if f.days:
        return now - f.days * DAY, now, f.days * DAY
    first = s.scalar(select(Run.created).where(Run.area == f.area).order_by(Run.created).limit(1)) or now - 30 * DAY
    return first, now, None


# ---------------------------------------------------------------------------------------- aggregates
def agg(rs: list[dict]) -> dict:
    m = [r for r in rs if r["hits"] > 0]
    hits = sum(r["hits"] for r in m)
    failed = sum(r["failed"] for r in m)
    w = lambda k: (sum(r[k] * r["hits"] for r in m) / hits) if hits else None  # noqa: E731
    pass_n = sum(1 for r in rs if r["status"] == "passed")
    fail_n = sum(1 for r in rs if r["status"] == "failed")
    err_n = sum(1 for r in rs if r["status"] == "error")
    judged = pass_n + fail_n + err_n
    return {
        "n": len(rs), "passN": pass_n, "failN": fail_n, "errN": err_n,
        "passRate": pass_n / judged * 100 if judged else None, "hits": hits, "failed": failed,
        "errPct": failed / hits * 100 if hits else None, "avg": w("avg"), "p90": w("p90"), "p95": w("p95"), "p99": w("p99"),
        "tput": sum(r["tput"] for r in m) / len(m) if m else None, "users": max((r["users"] for r in m), default=0),
        "dur": sum(r["duration"] for r in rs), "sla": sum(1 for r in rs if r["breach"]),
        "last": max((r["created"] for r in rs), default=0),
    }


def local_midnight(ts: float, tz: int) -> float:
    off = tz * 60
    return ((ts + off) // DAY) * DAY - off


def make_buckets(frm: float, to: float, tz: int) -> tuple[list[float], bool]:
    weekly = (to - frm) > 150 * DAY
    step = 7 * DAY if weekly else DAY
    starts, t = [], local_midnight(frm, tz)
    while t <= to:
        starts.append(t)
        t += step
    return starts, weekly


def bucket_index(starts: list[float], ts: float) -> int:
    lo, hi = 0, len(starts) - 1
    while lo < hi:
        mid = (lo + hi + 1) // 2
        if starts[mid] <= ts:
            lo = mid
        else:
            hi = mid - 1
    return lo


def spark(rs: list[dict], key: str = "p90", n: int = 20) -> list[float]:
    return [r[key] for r in rs if r["hits"] > 0][-n:]


def month_key(ms: float, tz: int) -> str:
    return datetime.fromtimestamp(ms / 1000 + tz * 60, tz=timezone.utc).strftime("%Y-%m")


STATUS_LABEL = {"passed": "Passed", "failed": "Failed", "error": "Error", "running": "Running", "unknown": "Unknown"}
OUTCOME_ORDER = ["Passed", "Failed", "Error", "Running", "Unknown"]
DIMS = {
    "project": lambda r, tz: [r["projectLabel"]],
    "test": lambda r, tz: [r["testName"]],
    "scenario": lambda r, tz: r["scenarios"] or ["(unnamed)"],
    "tag": lambda r, tz: r["tags"] or ["(untagged)"],
    "location": lambda r, tz: r["locations"] or ["(unknown)"],
    "outcome": lambda r, tz: [STATUS_LABEL.get(r["status"], "Unknown")],
    "month": lambda r, tz: [month_key(r["created"], tz)],
}


def group_by(rs: list[dict], dim: str, tz: int = 0) -> dict[str, list[dict]]:
    if dim not in DIMS:
        raise ValueError(f"dim must be one of {', '.join(DIMS)}")
    out: dict[str, list[dict]] = {}
    for r in rs:
        for v in dict.fromkeys(DIMS[dim](r, tz)):
            out.setdefault(v, []).append(r)
    return out


def trend(rs: list[dict]) -> float | None:
    p = spark(rs)
    if len(p) < 4:
        return None
    h = len(p) // 2
    a, b = sum(p[:h]) / h, sum(p[h:]) / (len(p) - h)
    return (b - a) / a * 100 if a else None


def deep_clean(o):
    if isinstance(o, dict):
        return {k: deep_clean(v) for k, v in o.items()}
    if isinstance(o, list):
        return [deep_clean(v) for v in o]
    return clean(o)


# ---------------------------------------------------------------------------------------- views
def current_and_previous(s, f: Filters, now: float | None = None):
    frm, to, span = window(s, f, now)
    cur = load_runs(s, f, since=frm, until=to + 1)
    prev = load_runs(s, f, since=frm - span, until=frm) if span else []
    return frm, to, cur, prev


def buckets_payload(starts, weekly):
    return {"weekly": weekly, "starts": [t * 1000 for t in starts]}


def overview(s, f: Filters, now: float | None = None) -> dict:
    frm, to, cur, prev = current_and_previous(s, f, now)
    starts, weekly = make_buckets(frm, to, f.tz)
    groups: list[list[dict]] = [[] for _ in starts]
    for r in cur:
        groups[bucket_index(starts, r["created"] / 1000)].append(r)

    projects = [{"id": rs[0]["projectId"], "label": rs[0]["projectLabel"], "agg": agg(rs)} for rs in group_by(cur, "project").values()]
    projects.sort(key=lambda p: -p["agg"]["n"])

    # heatmap: the 12 busiest projects x equal time bins
    days = (to - frm) / DAY
    nb = max(1, round(days)) if days <= 14 else min(14, math.ceil(days / 7))
    width = (to - frm) / nb
    top = sorted(group_by(cur, "project").items(), key=lambda kv: -len(kv[1]))[:12]
    top.sort(key=lambda kv: kv[0].lower())
    matrix, counts = [], []
    for _, rs in top:
        cells = [[] for _ in range(nb)]
        for r in rs:
            cells[min(nb - 1, max(0, int((r["created"] / 1000 - frm) // width)))].append(r)
        matrix.append([agg(c)["p90"] if c else None for c in cells])
        counts.append([len(c) for c in cells])
    heat = {"rows": [k for k, _ in top], "binStarts": [(frm + i * width) * 1000 for i in range(nb)], "binWidth": width * 1000,
            "matrix": matrix, "counts": counts}

    tests = tests_view_rows(cur)
    scatter = [{"id": r["id"], "name": r["name"], "project": r["projectLabel"], "users": r["users"], "avg": r["avg"], "p90": r["p90"],
                "status": r["status"]} for r in [x for x in cur if x["hits"] > 0][-450:]]
    return deep_clean({
        "range": {"from": frm * 1000, "to": to * 1000, "days": 0 if f.frm else (f.days or 0), "custom": bool(f.frm)},
        "kpi": {"cur": agg(cur), "prev": agg(prev) if prev else None},
        "buckets": {**buckets_payload(starts, weekly), "aggs": [agg(g) for g in groups]},
        "projects": projects, "tests": tests, "heat": heat, "scatter": scatter,
    })


def tests_view_rows(cur: list[dict]) -> list[dict]:
    rows = []
    by_key: dict[str, list[dict]] = {}
    for r in cur:
        by_key.setdefault(r["scnKey"], []).append(r)
    for key, rs in by_key.items():
        rows.append({"key": key, "test": rs[0]["testName"], "project": rs[0]["projectLabel"], "projectId": rs[0]["projectId"],
                     "agg": agg(rs), "spark": spark(rs), "trend": trend(rs)})
    rows.sort(key=lambda r: -(r["agg"]["p90"] or 0))
    return rows


def tests_view(s, f: Filters, now: float | None = None) -> dict:
    _, _, cur, _ = current_and_previous(s, f, now)
    return deep_clean({"items": tests_view_rows(cur)})


def projects_view(s, f: Filters, now: float | None = None) -> dict:
    frm, to, cur, _ = current_and_previous(s, f, now)
    starts, weekly = make_buckets(frm, to, f.tz)
    items = []
    for label, rs in group_by(cur, "project").items():
        series = [0] * len(starts)
        for r in rs:
            series[bucket_index(starts, r["created"] / 1000)] += 1
        items.append({"id": rs[0]["projectId"], "label": label, "agg": agg(rs), "spark": spark(rs, n=24), "tests": len({r["testName"] for r in rs}), "series": series})
    items.sort(key=lambda p: -p["agg"]["n"])
    return deep_clean({"items": items, "buckets": buckets_payload(starts, weekly), "total": len(cur)})


def breakdown(s, f: Filters, dim: str, dim2: str, now: float | None = None) -> dict:
    frm, to, cur, _ = current_and_previous(s, f, now)
    starts, weekly = make_buckets(frm, to, f.tz)
    groups = []
    for name, rs in group_by(cur, dim, f.tz).items():
        series = [0] * len(starts)
        for r in rs:
            series[bucket_index(starts, r["created"] / 1000)] += 1
        groups.append({"name": name, "agg": agg(rs), "spark": spark(rs), "series": series,
                       "projectId": rs[0]["projectId"], "scnKey": rs[0]["scnKey"]})
    groups.sort(key=lambda g: -g["agg"]["n"])

    # pivot: top 16 groups x dim2 values
    rows = groups[:16]
    by2 = group_by(cur, dim2, f.tz)
    cols = list(by2)
    if dim2 == "month":
        cols.sort()
    elif dim2 == "outcome":
        cols.sort(key=lambda c: OUTCOME_ORDER.index(c) if c in OUTCOME_ORDER else 99)
    else:
        cols = sorted(cols, key=lambda c: -len(by2[c]))[:12]
    row_runs = group_by(cur, dim, f.tz)
    matrix = []
    for g in rows:
        by = group_by(row_runs[g["name"]], dim2, f.tz)
        matrix.append([len(by[c]) if c in by else None for c in cols])
    return deep_clean({"dim": dim, "dim2": dim2, "total": len(cur), "groups": groups, "buckets": buckets_payload(starts, weekly),
                       "pivot": {"rows": [g["name"] for g in rows], "cols": cols, "matrix": matrix}})


def options(s, f: Filters) -> dict:
    allf = Filters(days=None, sla=f.sla, area=f.area)
    runs = load_runs(s, allf)
    labels = project_labels(s)
    pc: dict[int, int] = {}
    tc: dict[str, int] = {}
    tests: dict[str, dict] = {}
    for r in runs:
        pc[r["projectId"]] = pc.get(r["projectId"], 0) + 1
        for t in r["tags"]:
            tc[t] = tc.get(t, 0) + 1
        tests[r["scnKey"]] = {"key": r["scnKey"], "label": r["testName"], "projectId": r["projectId"]}
    has_tests = set(s.scalars(select(Test.project_id).where(Test.area == f.area)))
    return {
        "projects": sorted(({"id": i, "label": lab, "runs": pc.get(i, 0)} for i, lab in labels.items() if pc.get(i) or i in has_tests),
                           key=lambda p: p["label"].lower()),
        "tags": sorted(({"name": n, "runs": c} for n, c in tc.items()), key=lambda t: t["name"].lower()),
        "tests": sorted(tests.values(), key=lambda t: t["label"].lower()),
        "totalRuns": len(runs),
        "oldest": runs[0]["created"] if runs else None,
    }


def runs_page(s, f: Filters, sort: str, desc: bool, limit: int, offset: int, now: float | None = None) -> dict:
    _, _, cur, _ = current_and_previous(s, f, now)
    keymap = {"status": lambda r: r["status"], "name": lambda r: r["name"].lower(), "project": lambda r: r["projectLabel"].lower(),
              "test": lambda r: r["testName"].lower(), "tags": lambda r: ",".join(r["tags"])}
    key = keymap.get(sort, lambda r: (r.get(sort) is None, r.get(sort) or 0))
    cur.sort(key=key, reverse=desc)
    return deep_clean({"total": len(cur), "items": cur[offset: offset + limit]})


def get_run(s, run_id: int, f: Filters) -> dict | None:
    r = s.get(Run, run_id)
    if not r:
        return None
    p = s.get(Project, r.project_id)
    t = s.get(Test, r.test_id) if r.test_id else None
    labels = project_labels(s)
    return deep_clean(run_dict(r, labels.get(r.project_id, str(r.project_id)), p.name if p else str(r.project_id), t.name if t else None, f, load_scoped(s)))
