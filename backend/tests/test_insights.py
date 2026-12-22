import time

import pytest

from app import insights as I

DAY = 86_400_000
NOW = time.time()


def mk(i, test="T", status="passed", days_ago=0.0, tags=(), **v):
    vals = {"avg": 400, "p90": 800, "p95": 1000, "p99": 1500, "max": 4000, "errPct": 0.5, "tput": 100, **v}
    return {"id": i, "scnKey": f"1|{test}", "testName": test, "projectLabel": "P", "projectId": 1, "created": NOW * 1000 - days_ago * DAY,
            "status": status, "hits": 1000, "failed": 5, "tags": list(tags), "breaches": [], "breach": False, "sla": {}, "users": 100, "duration": 600, **vals}


def history(n=12, test="T", **v):
    return [mk(i, test, days_ago=n - i + 5, **v) for i in range(n)]


# --- single-metric comparison rules -------------------------------------------------------------------------------
def test_compare_metric_direction_and_noise_guards():
    c = I.compare_metric
    assert c("p95", 1000, 1300, 15)["regressed"]                     # 30% slower
    assert c("p95", 1000, 700, 15)["improved"]                       # 30% faster
    assert not c("p95", 100, 130, 15)["regressed"]                   # +30% but only 30 ms: noise guard
    assert c("tput", 100, 70, 15)["regressed"]                       # throughput: lower is worse
    assert c("tput", 100, 130, 15)["improved"]
    assert c("err", 0.0, 1.2, 15)["regressed"]                       # from zero: percentage undefined but 1.2 points is real
    assert not c("err", 0.2, 0.4, 15)["regressed"]                   # +100% but only 0.2 points
    assert c("p95", None, 5, 15)["delta"] is None


# --- regressions across all metrics -------------------------------------------------------------------------------
def test_regression_flags_every_degraded_metric():
    runs = history() + [mk(100 + i, days_ago=i * .1, avg=700, p95=2100, max=9000, errPct=2.5, tput=60) for i in range(3)]
    [x] = I.regressions(runs)
    assert x["status"] == "regressed"
    assert set(x["regressed"]) == {"avg", "p95", "max", "err", "tput"}   # p90/p99 unchanged in this setup
    assert x["metrics"]["p95"]["delta"] == pytest.approx(110)
    assert x["metrics"]["tput"]["delta"] == pytest.approx(-40)


def test_stable_and_improved_and_too_little_history():
    stable = I.regressions(history() + [mk(100 + i, days_ago=i * .1) for i in range(3)])
    assert [x["status"] for x in stable] == ["stable"]
    better = I.regressions(history() + [mk(100 + i, days_ago=i * .1, p95=500, avg=200) for i in range(3)])
    assert better[0]["status"] == "improved" and "p95" in better[0]["improved"]
    assert I.regressions(history(4) + [mk(100 + i) for i in range(3)]) == []      # < min_baseline passed runs


def test_baseline_ignores_failed_runs_and_threshold_param():
    hist = history(8) + [mk(50 + i, status="failed", days_ago=3, p95=9000) for i in range(3)]
    latest = [mk(100 + i, days_ago=i * .1, p95=1200) for i in range(3)]
    assert I.regressions(hist + latest, I.Params(threshold=15))[0]["metrics"]["p95"]["base"] == 1000
    assert I.regressions(hist + latest, I.Params(threshold=15))[0]["status"] == "regressed"
    assert I.regressions(hist + latest, I.Params(threshold=30))[0]["status"] == "stable"


# --- flaky / stale / breaching ------------------------------------------------------------------------------------
def test_flaky_needs_alternation_not_just_failures():
    alt = [mk(i, "Flaky", "passed" if i % 2 == 0 else "failed", days_ago=20 - i) for i in range(10)]
    always_bad = [mk(i, "Bad", "failed", days_ago=20 - i) for i in range(10)]
    streak = [mk(i, "Streak", "passed" if i < 6 else "failed", days_ago=20 - i) for i in range(10)]
    got = I.flaky(alt + always_bad + streak)
    assert [x["test"] for x in got] == ["Flaky"] and got[0]["pattern"].startswith("✓✕")


def test_stale_compares_against_the_tests_own_cadence():
    daily = [mk(i, "Daily", days_ago=40 - i) for i in range(20)]              # ran daily, last run 21 days ago
    weekly = [mk(100 + i, "Weekly", days_ago=60 - 7 * i) for i in range(8)]   # weekly, last run 11 days ago -> not overdue enough
    live = [mk(200 + i, "Live", days_ago=5 - i) for i in range(5)]
    got = I.stale(daily + weekly + live, now=NOW)
    assert [x["test"] for x in got] == ["Daily"] and got[0]["daysSince"] == pytest.approx(21, abs=.1)


def test_breaching_now_uses_latest_run_only():
    ok = mk(1, "A", days_ago=2); bad = mk(2, "A", days_ago=1); bad["breaches"] = ["p95", "err"]
    recovered = mk(3, "B", days_ago=2); recovered["breaches"] = ["avg"]; fine = mk(4, "B", days_ago=1)
    got = I.breaching_now([ok, bad, recovered, fine])
    assert [(x["test"], x["breaches"]) for x in got] == [("A", ["p95", "err"])]


# --- release comparison -------------------------------------------------------------------------------------------
class FakeSession:  # release_compare only needs runs; patch the loader
    pass


def test_release_compare_all_metrics(monkeypatch):
    runs = ([mk(i, "Pay", days_ago=30 + i, tags=["r1"]) for i in range(3)] + [mk(10 + i, "Pay", days_ago=i, tags=["r2"], p95=1500, tput=70) for i in range(3)]
            + [mk(20, "Login", days_ago=30, tags=["r1"]), mk(21, "Login", days_ago=1, tags=["r2"])]
            + [mk(30, "OnlyOld", days_ago=30, tags=["r1"]), mk(31, "OnlyNew", days_ago=1, tags=["r2"])])
    monkeypatch.setattr(I.A, "load_runs", lambda s, f: runs)
    d = I.release_compare(None, I.A.Filters(), "r1", "r2", 15)
    by = {r["test"]: r for r in d["rows"]}
    assert by["Pay"]["status"] == "regressed" and set(by["Pay"]["regressed"]) == {"p95", "tput"}
    assert by["Login"]["status"] == "stable"
    assert by["OnlyOld"]["status"] == "missing" and by["OnlyNew"]["status"] == "new"
    assert d["summary"]["regressed"] == 1 and d["rows"][0]["test"] == "Pay"       # regressions listed first
    assert d["totals"]["p95"]["cur"] > d["totals"]["p95"]["base"]
    # totals only cover tests present on both sides: OnlyOld / OnlyNew must not skew them (3+1 runs vs 3+1 runs)
    assert d["totals"]["p95"]["base"] == pytest.approx(1000) and d["totals"]["p95"]["cur"] == pytest.approx((1500 * 3 + 1000) / 4)


def test_max_needs_a_bigger_swing_than_other_metrics():
    assert not I.compare_metric("max", 4000, 5000, 15)["regressed"]      # +25% < 2 x 15%
    assert I.compare_metric("max", 4000, 5400, 15)["regressed"]          # +35% >= 30%
    assert I.compare_metric("p95", 1000, 1350, 15)["regressed"]
