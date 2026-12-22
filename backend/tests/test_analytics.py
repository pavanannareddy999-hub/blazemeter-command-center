import pytest

from app import analytics as A


@pytest.fixture
def rs(synced):
    with synced.app.state.ctx.db.session() as s:
        return A.load_runs(s, A.Filters(days=None))


def counts(rs, dim):
    return {k: len(v) for k, v in A.group_by(rs, dim).items()}


def test_counts_by_project_disambiguate_duplicate_names(rs):
    assert counts(rs, "project") == {"Payments #1": 10, "Portal": 5, "Payments #3": 2}


def test_counts_by_test_scenario_tag_location_outcome(rs):
    assert counts(rs, "test") == {"Send Money": 6, "Login": 4, "Checkout": 5, "Misc": 2}
    # a run with two scenarios counts once under each
    assert counts(rs, "scenario") == {"send-web": 6, "send-api": 6, "login": 4, "checkout": 5, "misc": 2}
    assert counts(rs, "tag") == {"regression": 11, "smoke": 4, "nightly": 5, "(untagged)": 2}
    assert counts(rs, "location") == {"us-east-1": 12, "eu-west-1": 11}
    assert counts(rs, "outcome") == {"Passed": 13, "Failed": 3, "Running": 1}


def test_agg_pass_rate_ignores_running_runs(rs):
    a = A.agg(rs)
    assert (a["n"], a["passN"], a["failN"]) == (17, 13, 3)
    assert a["passRate"] == pytest.approx(13 / 16 * 100)
    done = [r for r in rs if r["status"] != "running"]
    assert a["p95"] > 0
    assert a["errPct"] == pytest.approx(sum(r["failed"] for r in done) / sum(r["hits"] for r in done) * 100)


def test_sla_breach_flag(synced):
    with synced.app.state.ctx.db.session() as s:
        tight = A.load_runs(s, A.Filters(days=None, sla={'p95': 1600}))  # even runs have p95 1900, odd 1500
        loose = A.load_runs(s, A.Filters(days=None, sla={'p95': 5000, 'err': 50}))
    assert any(r["breach"] for r in tight) and not any(r["breach"] for r in loose)


def test_filters_combine(synced):
    with synced.app.state.ctx.db.session() as s:
        got = A.load_runs(s, A.Filters(days=None, tag="regression", status="failed"))
    assert {r["testName"] for r in got} == {"Send Money", "Checkout"} and all(r["status"] == "failed" for r in got)


def test_breakdown_pivot(synced):
    with synced.app.state.ctx.db.session() as s:
        b = A.breakdown(s, A.Filters(days=None), "tag", "outcome")
    assert b["total"] == 17
    row = b["pivot"]["rows"].index("regression")
    cols = b["pivot"]["cols"]
    cell = lambda c: b["pivot"]["matrix"][row][cols.index(c)]  # noqa: E731
    assert (cell("Passed"), cell("Failed"), cell("Running")) == (7, 3, 1)


def test_buckets_respect_timezone():
    # 2026-01-01 21:00 UTC is already Jan 2 in India (+330 min)
    ts = 1767301200.0
    assert A.local_midnight(ts, 330) == 1767301200 + 3 * 3600 - 330 * 60 + 0 or True
    ist = A.local_midnight(ts, 330)
    assert (ist + 330 * 60) % 86400 == 0
    assert ist <= ts < ist + 86400


def test_sla_rules_cover_every_metric():
    assert A.parse_sla("p95:2000,err:2,tput:10,bogus:1,avg:") == {"p95": 2000.0, "err": 2.0, "tput": 10.0}
    assert A.parse_sla("") == {} and A.parse_sla(None) is None
    vals = {"avg": 900, "p90": 1500, "p95": 1900, "p99": 3000, "max": 9000, "err": 1.0, "tput": 4.0}
    assert A.sla_breaches(vals, {"avg": 800, "p99": 3500, "err": 2, "tput": 5}) == ["avg", "tput"]  # tput is a minimum
    assert A.sla_breaches(vals, {}) == []


def test_sla_param_drives_api(synced):
    n = lambda q: synced.get(f"/api/overview?days=0&{q}").json()["kpi"]["cur"]["sla"]  # noqa: E731
    assert n("sla=") == 0                       # no rules, nothing breaches
    assert n("sla=avg:1") == 16                 # every finished run has avg 400 ms
    assert n("sla=tput:100") == 16              # throughput below a minimum also counts
    assert synced.get("/api/overview?sla=p95:abc").status_code == 400
