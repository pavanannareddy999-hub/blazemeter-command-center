import time


def _test_key(c):
    o = c.get("/api/options").json()
    return o["tests"][0]["key"]


def test_custom_range_replaces_days(synced):
    allr = synced.get("/api/runs?days=0&limit=500").json()["items"]
    created = sorted(r["created"] for r in allr)
    mid = created[len(created) // 2] - 1  # 1 ms margin: ms -> s float conversion must not flip the boundary run
    inside = [t for t in created if mid <= t <= created[-1]]
    r = synced.get(f"/api/runs?days=7&from={mid}&to={created[-1] + 1000}&limit=500").json()
    assert r["total"] == len(inside)  # `days` is ignored once a range is given
    ov = synced.get(f"/api/overview?from={mid}&to={created[-1] + 1000}").json()
    assert ov["range"]["custom"] is True and ov["kpi"]["cur"]["n"] == len(inside)
    # a range with nothing in it is empty, not an error
    assert synced.get(f"/api/runs?from=1000&to=2000").json()["total"] == 0


def test_group_trend_by_scenario_and_test(synced):
    for dim in ("scenario", "test", "tag", "project"):
        d = synced.get(f"/api/trend/groups?days=0&dim={dim}").json()
        assert d["groups"] and d["granularity"] in ("hour", "day", "week")
        g = d["groups"][0]
        n = len(d["starts"])
        assert all(len(v) == n for v in g["series"].values())
        assert sum(g["series"]["runs"]) == g["runs"]
    assert synced.get("/api/trend/groups?dim=nope").status_code == 400
    assert synced.get("/api/trend/groups?area=functional").status_code == 400


def test_transaction_trend_fetches_then_caches(synced, mock):
    key = _test_key(synced)
    mock.calls.clear()
    d = synced.get("/api/trend/transactions", params={"days": 0, "scn": key, "runs": 10}).json()
    assert d["runs"] and len(d["runs"]) <= 6  # each call loads a small batch so it returns quickly
    while d["pending"]:  # the UI keeps asking until nothing is pending
        d = synced.get("/api/trend/transactions", params={"days": 0, "scn": key, "runs": 10}).json()
    assert d["total"] == len(d["runs"])
    names = [t["label"] for t in d["transactions"]]
    assert names[0] == "ALL" and set(names) == {"ALL", "GET /a", "POST /b"}
    t = d["transactions"][1]
    assert all(len(v) == len(d["runs"]) for v in t["series"].values())
    assert any("aggregatereport" in c for c in mock.calls)
    mock.calls.clear()
    synced.get("/api/trend/transactions", params={"days": 0, "scn": key, "runs": 10})
    assert not any("aggregatereport" in c for c in mock.calls)  # second time is served from the cache


def test_transaction_trend_needs_a_test_and_survives_fetch_errors(synced, mock):
    assert synced.get("/api/trend/transactions").status_code == 400
    key = _test_key(synced)
    mock.fail_with["aggregatereport"] = (500, "boom")
    d = synced.get("/api/trend/transactions", params={"days": 0, "scn": key}).json()
    assert d["transactions"] == [] and d["pending"] > 0 and d["total"] > 0 and d["fetchErrors"]


def test_transaction_trend_demo(make_client):
    c = make_client(demo=True)
    key = c.get("/api/options").json()["tests"][0]["key"]
    d = c.get("/api/trend/transactions", params={"scn": key, "runs": 30}).json()
    assert len(d["runs"]) >= 10 and len(d["transactions"]) > 5 and d["pending"] == 0  # demo data is generated, never pending


def _drain(get):
    d = get()
    for _ in range(30):
        if not d["pending"]:
            break
        d = get()
    return d


def test_transaction_previous_period_and_run_details(synced):
    key = _test_key(synced)
    cur = _drain(lambda: synced.get("/api/trend/transactions", params={"days": 30, "scn": key, "runs": 40}).json())
    prev = _drain(lambda: synced.get("/api/trend/transactions", params={"days": 30, "scn": key, "runs": 40, "period": "previous"}).json())
    assert cur["period"] == "current" and prev["period"] == "previous"
    assert {"tags", "users", "duration"} <= set(cur["runs"][0])
    ids = {r["id"] for r in cur["runs"]}
    assert not ids & {r["id"] for r in prev["runs"]}  # the previous period never overlaps the current one
    assert abs(prev["range"]["to"] - cur["range"]["from"]) < 5000  # adjacent windows (the two calls are made a few ms apart)


def test_transaction_across_tests(synced):
    d = _drain(lambda: synced.get("/api/trend/transaction-across-tests", params={"label": "GET /a", "days": 0}).json())
    assert d["label"] == "GET /a" and d["tests"] and d["testsChecked"] >= len(d["tests"])
    assert all(p["id"] and "p90" in p for t in d["tests"] for p in t["points"])
    none = _drain(lambda: synced.get("/api/trend/transaction-across-tests", params={"label": "nope", "days": 0}).json())
    assert none["tests"] == [] and none["testsChecked"] > 0
    assert synced.get("/api/trend/transaction-across-tests", params={"label": " "}).status_code == 400
