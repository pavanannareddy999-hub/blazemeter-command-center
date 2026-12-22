"""Statistics on per-transaction series: degradation, change points, stability, suggested limits, load knee.
Same rules as the Regressions tab (15 % threshold, absolute noise floors) and the frontend's normal-range band."""
from __future__ import annotations

import math
from statistics import median

from . import insights as I

THRESHOLD = 15.0
HIGHER_BETTER = {"tput"}
FLOOR = {k: m[4] for k, m in I.META.items()} | {"samples": 0.0}


def _clean(v) -> list[float]:
    return [x for x in v if x is not None and not (isinstance(x, float) and math.isnan(x))]


def _mad(xs: list[float], m: float) -> float:
    return median(abs(x - m) for x in xs) if xs else 0.0


def _factor(metric: str) -> float:
    return I.NOISE_FACTOR.get(metric, 1.0)


def degradation(values, metric: str) -> dict | None:
    """Newest 3 values (median) against the up-to-10 before them. `bad` = clearly worse than its own history."""
    v = _clean(values)
    if len(v) < 6:
        return None
    latest, base = median(v[-3:]), median(v[:-3][-10:])
    if not base:
        return None
    diff = latest - base
    worse = -diff if metric in HIGHER_BETTER else diff
    bad = worse > 0 and worse / abs(base) * 100 >= THRESHOLD * _factor(metric) and worse >= FLOOR.get(metric, 0)
    return {"latest": latest, "base": base, "pct": diff / base * 100, "bad": bad}


def change_point(values, metric: str, min_side: int = 4) -> dict | None:
    """The run where the level of a series stepped up or down, if there is a clear step: the split with the biggest
    shift in medians relative to the noise on both sides, that is also bigger than the 15 % / noise-floor rule."""
    idx = [i for i, x in enumerate(values) if x is not None and not (isinstance(x, float) and math.isnan(x))]
    v = [values[i] for i in idx]
    n = len(v)
    if n < 2 * min_side:
        return None
    best = None  # split with the smallest total absolute deviation around each side's median (L1 change point)
    for k in range(min_side, n - min_side + 1):
        a, b = v[:k], v[k:]
        ma, mb = median(a), median(b)
        cost = sum(abs(x - ma) for x in a) + sum(abs(x - mb) for x in b)
        if best is None or cost < best[0] - 1e-12:
            best = (cost, k, ma, mb, (_mad(a, ma) + _mad(b, mb)) / 2 * 1.4826)
    _, k, ma, mb, noise = best
    score = abs(mb - ma) / max(noise, abs(ma) * 0.03, 1e-9)
    diff = mb - ma
    if not ma or score < 3 or abs(diff) / abs(ma) * 100 < THRESHOLD * _factor(metric) or abs(diff) < FLOOR.get(metric, 0):
        return None
    worse = (diff < 0) if metric in HIGHER_BETTER else (diff > 0)
    return {"index": idx[k], "before": ma, "after": mb, "pct": diff / ma * 100, "worse": worse, "score": round(score, 1)}


def stability(values) -> dict | None:
    """How jumpy a series is: robust variation (MAD/median). steady < 10 %, variable < 25 %, else jumpy."""
    v = _clean(values)
    if len(v) < 5:
        return None
    m = median(v)
    if not m:
        return None
    cv = _mad(v, m) * 1.4826 / abs(m) * 100
    return {"cv": cv, "rating": "steady" if cv < 10 else "variable" if cv < 25 else "jumpy"}


def _two_sig_up(x: float) -> float:
    if x <= 0:
        return 0.0
    e = math.floor(math.log10(x)) - 1
    return math.ceil(x / 10**e) * 10**e


def suggest_sla(values, metric: str) -> dict | None:
    """A limit from the transaction's own history: its 95th percentile plus 10 %, never closer than the noise floor to
    its median. Only for 'lower is better' metrics."""
    v = _clean(values)
    if len(v) < 8 or metric in HIGHER_BETTER or metric == "samples":
        return None
    s = sorted(v)
    p95 = s[min(len(s) - 1, math.ceil(0.95 * len(s)) - 1)]
    limit = _two_sig_up(max(p95 * 1.10, median(v) + max(FLOOR.get(metric, 0), 0.0)))
    return {"limit": limit, "breaches": sum(1 for x in v if x > limit), "of": len(v)}


def load_knee(points: list[tuple[float, float]], floor: float = 0.0) -> dict | None:
    """Where response time starts to climb with load. Baseline = median at the lowest third of the load levels;
    the knee is the first load where the median of the next three runs is 1.5x the baseline (and above the noise floor)."""
    pts = sorted((x, y) for x, y in points if x is not None and y is not None)
    if len(pts) < 8 or len({round(x, 6) for x, _ in pts}) < 3:
        return None
    low = pts[: max(3, math.ceil(len(pts) / 3))]
    base = median(y for _, y in low)
    if base <= 0:
        return None
    thr = max(base * 1.5, base + floor)
    for i in range(len(low), len(pts)):
        win = pts[i : i + 3]
        if len(win) >= 2 and median(y for _, y in win) > thr:
            return {"x": pts[i][0], "baseline": base, "threshold": thr}
    return None
