"""Regression detection, flaky/stale tests, release comparison and data-quality checks.

Every function works on all seven metrics BlazeMeter gives us per run - average, p90, p95, p99, max,
error rate and throughput - not just p95.
"""
from __future__ import annotations

import statistics
import time
from dataclasses import dataclass

from sqlalchemy import func, select

from . import analytics as A
from .models import Run

# key, label, unit, higher_is_better, minimum absolute change that counts as real (guards against noise on tiny numbers)
METRICS = [
    ("avg", "Average", "ms", False, 50.0),
    ("p90", "p90", "ms", False, 50.0),
    ("p95", "p95", "ms", False, 50.0),
    ("p99", "p99", "ms", False, 50.0),
    ("max", "Max", "ms", False, 100.0),
    ("err", "Error rate", "%", False, 0.5),
    ("tput", "Throughput", "hits/s", True, 0.0),
]
KEYS = [m[0] for m in METRICS]
META = {m[0]: m for m in METRICS}
FINISHED = ("passed", "failed")
# Max is a single worst sample, so it needs a bigger swing than the other metrics before it counts as a regression.
NOISE_FACTOR = {"max": 2.0}


@dataclass
class Params:
    window: int = 10          # how many earlier passed runs form the baseline
    latest: int = 3           # how many of the newest runs are compared against it
    threshold: float = 15.0   # % worse than baseline that counts as a regression
    min_baseline: int = 5     # tests with fewer baseline runs are skipped


def run_vals(r: dict) -> dict[str, float | None]:
    return {"avg": r["avg"], "p90": r["p90"], "p95": r["p95"], "p99": r["p99"], "max": r["max"], "err": r["errPct"], "tput": r["tput"]}


def median_vals(rs: list[dict]) -> dict[str, float | None]:
    out: dict[str, float | None] = {}
    for k in KEYS:
        xs = [v[k] for v in map(run_vals, rs) if v[k] is not None]
        out[k] = statistics.median(xs) if xs else None
    return out


def group_vals(rs: list[dict]) -> dict[str, float | None]:
    """Hit-weighted aggregate over a set of runs (max = the highest max)."""
    m = [r for r in rs if r["hits"] > 0]
    if not m:
        return {k: None for k in KEYS}
    a = A.agg(m)
    return {"avg": a["avg"], "p90": a["p90"], "p95": a["p95"], "p99": a["p99"], "max": max(r["max"] or 0 for r in m),
            "err": a["errPct"], "tput": a["tput"]}


def compare_metric(key: str, base: float | None, cur: float | None, threshold: float) -> dict:
    """Signed % change plus whether it is a real regression / improvement for this metric."""
    _, _, _, higher_better, min_abs = META[key]
    out = {"base": base, "cur": cur, "delta": None, "regressed": False, "improved": False}
    if base is None or cur is None:
        return out
    change = cur - base
    if base:
        out["delta"] = change / abs(base) * 100
    worse = change < 0 if higher_better else change > 0
    big_enough = abs(change) >= min_abs
    pct = abs(out["delta"]) if out["delta"] is not None else float("inf") if change else 0.0
    if big_enough and pct >= threshold * NOISE_FACTOR.get(key, 1.0):
        out["regressed" if worse else "improved"] = True
    return out


def compare_all(base: dict, cur: dict, threshold: float) -> dict[str, dict]:
    return {k: compare_metric(k, base.get(k), cur.get(k), threshold) for k in KEYS}


def _score(metrics: dict[str, dict]) -> float:
    ds = [abs(m["delta"]) if m["delta"] is not None else 999.0 for m in metrics.values() if m["regressed"]]
    return max(ds, default=0.0)


def _by_test(runs: list[dict]) -> dict[str, list[dict]]:
    out: dict[str, list[dict]] = {}
    for r in runs:
        out.setdefault(r["scnKey"], []).append(r)
    for rs in out.values():
        rs.sort(key=lambda r: r["created"])
    return out


def regressions(runs: list[dict], p: Params | None = None) -> list[dict]:
    """Compare each test's newest runs with its own recent history, across all metrics."""
    p = p or Params()
    items = []
    for key, rs in _by_test(runs).items():
        done = [r for r in rs if r["status"] in FINISHED and r["hits"] > 0]
        if len(done) <= p.latest:
            continue
        latest = done[-p.latest:]
        history = [r for r in done[:-p.latest] if r["status"] == "passed"][-p.window:]
        if len(history) < p.min_baseline:
            continue
        metrics = compare_all(median_vals(history), median_vals(latest), p.threshold)
        bad = [k for k in KEYS if metrics[k]["regressed"]]
        good = [k for k in KEYS if metrics[k]["improved"]]
        last = latest[-1]
        items.append({
            "key": key, "test": last["testName"], "project": last["projectLabel"], "projectId": last["projectId"],
            "lastRunId": last["id"], "lastRun": last["created"], "latestRunIds": [r["id"] for r in latest],
            "baselineRuns": len(history), "metrics": metrics, "regressed": bad, "improved": good,
            "status": "regressed" if bad else "improved" if good else "stable", "score": _score(metrics),
            "p90": [r["p90"] for r in done[-24:]],  # sparkline
        })
    items.sort(key=lambda x: (x["status"] != "regressed", -x["score"], x["test"]))
    return items


def flaky(runs: list[dict], min_runs: int = 6) -> list[dict]:
    """Tests that keep flipping between pass and fail."""
    out = []
    for key, rs in _by_test(runs).items():
        done = [r for r in rs if r["status"] in ("passed", "failed", "error")]
        if len(done) < min_runs:
            continue
        flips = sum(1 for a, b in zip(done, done[1:]) if (a["status"] == "passed") != (b["status"] == "passed"))
        fail_rate = sum(1 for r in done if r["status"] != "passed") / len(done)
        score = flips / (len(done) - 1)
        if score >= 0.35 and 0.1 <= fail_rate <= 0.9:
            out.append({"key": key, "test": done[-1]["testName"], "project": done[-1]["projectLabel"], "projectId": done[-1]["projectId"],
                        "runs": len(done), "flips": flips, "failRate": fail_rate * 100, "score": score,
                        "pattern": "".join("✓" if r["status"] == "passed" else "✕" for r in done[-12:])})
    out.sort(key=lambda x: -x["score"])
    return out


def stale(runs: list[dict], now: float | None = None) -> list[dict]:
    """Recurring tests that have gone quiet for much longer than their usual cadence."""
    now_ms = (now or time.time()) * 1000
    out = []
    for key, rs in _by_test(runs).items():
        if len(rs) < 4:
            continue
        ts = [r["created"] for r in rs]
        gaps = [b - a for a, b in zip(ts, ts[1:])]
        cadence = statistics.median(gaps)
        since = now_ms - ts[-1]
        if since > 3 * max(cadence, 86_400_000) and since > 3 * 86_400_000:
            out.append({"key": key, "test": rs[-1]["testName"], "project": rs[-1]["projectLabel"], "projectId": rs[-1]["projectId"],
                        "daysSince": since / 86_400_000, "cadenceDays": cadence / 86_400_000, "runs": len(rs), "lastRun": ts[-1]})
    out.sort(key=lambda x: -x["daysSince"] / max(x["cadenceDays"], 1))
    return out


def breaching_now(runs: list[dict]) -> list[dict]:
    out = []
    for key, rs in _by_test(runs).items():
        done = [r for r in rs if r["status"] in FINISHED and r["hits"] > 0]
        if done and done[-1]["breaches"]:
            r = done[-1]
            out.append({"key": key, "test": r["testName"], "project": r["projectLabel"], "projectId": r["projectId"], "runId": r["id"],
                        "created": r["created"], "breaches": r["breaches"], "values": run_vals(r), "limits": r["sla"]})
    out.sort(key=lambda x: -len(x["breaches"]))
    return out


def attention(s, f: A.Filters, p: Params | None = None, now: float | None = None, top: int = 5) -> dict:
    g = A.Filters(days=None, projects=f.projects, tag=f.tag, scn=f.scn, q=f.q, sla=f.sla, tz=f.tz, area=f.area)
    runs = A.load_runs(s, g)
    reg = regressions(runs, p)
    return {
        "regressions": [x for x in reg if x["status"] == "regressed"][:top],
        "regressionCount": sum(1 for x in reg if x["status"] == "regressed"),
        "improvedCount": sum(1 for x in reg if x["status"] == "improved"),
        "testsChecked": len(reg),
        "flaky": flaky(runs)[:top], "stale": stale(runs, now)[:top], "breaching": breaching_now(runs)[:top],
    }


# ------------------------------------------------------------------------------------------ releases
def release_compare(s, f: A.Filters, a_tag: str, b_tag: str, threshold: float = 15.0) -> dict:
    g = A.Filters(days=None, projects=f.projects, sla=f.sla, tz=f.tz, area=f.area)
    runs = [r for r in A.load_runs(s, g) if r["status"] in FINISHED and r["hits"] > 0]
    ra = [r for r in runs if a_tag in r["tags"]]
    rb = [r for r in runs if b_tag in r["tags"]]
    ga, gb = _by_test(ra), _by_test(rb)
    rows = []
    for key in sorted(set(ga) | set(gb)):
        xs, ys = ga.get(key, []), gb.get(key, [])
        sample = (ys or xs)[-1]
        va, vb = group_vals(xs), group_vals(ys)
        metrics = compare_all(va, vb, threshold) if xs and ys else {}
        bad = [k for k in KEYS if metrics.get(k, {}).get("regressed")]
        good = [k for k in KEYS if metrics.get(k, {}).get("improved")]
        rows.append({"key": key, "test": sample["testName"], "project": sample["projectLabel"], "projectId": sample["projectId"],
                     "runsA": len(xs), "runsB": len(ys), "a": va, "b": vb, "metrics": metrics, "regressed": bad, "improved": good,
                     "status": "new" if not xs else "missing" if not ys else "regressed" if bad else "improved" if good else "stable",
                     "score": _score(metrics) if metrics else 0.0})
    order = {"regressed": 0, "missing": 1, "new": 2, "improved": 3, "stable": 4}
    rows.sort(key=lambda r: (order[r["status"]], -r["score"], r["test"]))
    both = set(ga) & set(gb)  # only tests that exist on both sides, otherwise the totals compare different workloads
    ca, cb = [r for r in ra if r["scnKey"] in both], [r for r in rb if r["scnKey"] in both]
    totals = compare_all(group_vals(ca), group_vals(cb), threshold) if ca and cb else {}
    summary = {k: sum(1 for r in rows if r["status"] == k) for k in order}
    return {"a": a_tag, "b": b_tag, "threshold": threshold, "rows": rows, "summary": summary, "totals": totals,
            "runsA": len(ra), "runsB": len(rb), "generated": time.time() * 1000}


# -------------------------------------------------------------------------------------- data quality
def quality(s, db, now: float | None = None) -> dict:
    now = now or time.time()
    perf = Run.area == "performance"  # Functional runs have no response-time metrics, so they are not "missing" data
    total = s.scalar(select(func.count()).select_from(Run).where(perf)) or 0
    fin = Run.status.in_(("passed", "failed", "error"))
    no_data = s.scalar(select(func.count()).select_from(Run).where(perf, fin, Run.hits <= 0)) or 0
    no_p90 = s.scalar(select(func.count()).select_from(Run).where(perf, fin, Run.hits > 0, Run.p90 <= 0)) or 0
    unsummarized = s.scalar(select(func.count()).select_from(Run).where(perf, fin, Run.summarized.is_(False))) or 0
    running = s.scalar(select(func.count()).select_from(Run).where(Run.status == "running")) or 0
    unknown = s.scalar(select(func.count()).select_from(Run).where(Run.status == "unknown")) or 0
    synced = db.meta_get("syncedAt")
    issues = []
    if no_data:
        issues.append({"level": "warn", "area": "performance", "text": f"{no_data} finished runs returned no result data from BlazeMeter, so they are left out of averages and percentiles."})
    if no_p90:
        issues.append({"level": "warn", "area": "performance", "text": f"{no_p90} runs have no p90/p95/p99 values; those columns show a dash for them."})
    if unknown:
        issues.append({"level": "info", "area": "runs", "text": f"{unknown} runs have an unknown outcome (BlazeMeter did not report pass/fail)."})
    if synced and now - synced > 86400 * 2:
        issues.append({"level": "warn", "text": f"Data was last synced {int((now - synced) / 86400)} days ago."})
    for key, label, area in (("functionalError", "Functional tests/runs", "functional"), ("svError", "Service Virtualization", "sv"), ("apimError", "API Monitoring", "apim")):
        if db.meta_get(key):
            issues.append({"level": "warn", "area": area, "text": f"{label} could not be read completely: {db.meta_get(key)}"})
    err = db.meta_get("lastSyncError")
    if err:
        issues.append({"level": "error", "text": f"The last sync failed: {err}"})
    return {"total": total, "noData": no_data, "noP90": no_p90, "unsummarized": unsummarized, "running": running, "unknown": unknown,
            "syncedAt": synced, "issues": issues}
