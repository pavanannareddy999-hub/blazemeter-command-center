import time

from app import txanalysis as X
from app.models import RunLabels, Watch

FLAT = [100, 102, 98, 101, 99, 100, 103, 97, 100, 101]
STEP = FLAT[:6] + [200, 205, 198, 202, 199, 201]


def test_change_point_finds_the_step_and_ignores_noise():
    assert X.change_point(FLAT, "p90") is None
    cp = X.change_point(STEP, "p90")
    assert cp["index"] == 6 and cp["worse"] and 95 < cp["pct"] < 105
    assert X.change_point([None, None] + STEP, "p90")["index"] == 8  # indexes refer to the original series
    assert X.change_point(STEP[:5], "p90") is None  # too short to say anything
    drop = X.change_point([300, 310, 290, 305, 100, 98, 102, 99, 101, 100], "tput")
    assert drop["index"] == 4 and drop["worse"]  # throughput going down is worse
    assert not X.change_point(STEP[::-1], "p90")["worse"]  # latency going down is an improvement
    assert X.change_point([10, 11, 9, 10, 11, 20, 21, 19, 20, 22], "p90") is None  # below the 50 ms noise floor


def test_degradation_stability_and_suggested_sla():
    assert X.degradation(STEP, "p90")["bad"] and not X.degradation(FLAT, "p90")["bad"]
    assert X.degradation([1, 2, 3], "p90") is None
    assert X.stability(FLAT)["rating"] == "steady"
    assert X.stability([100, 400, 90, 500, 120, 450, 100, 380])["rating"] == "jumpy"
    s = X.suggest_sla(FLAT, "p90")
    assert s["limit"] >= 103 * 1.1 and s["breaches"] == 0 and s["of"] == 10
    assert X.suggest_sla(FLAT, "tput") is None and X.suggest_sla(FLAT[:5], "p90") is None


def test_load_knee():
    pts = [(u, 100 if u < 400 else 100 + (u - 300) * 2) for u in range(100, 900, 50)]
    k = X.load_knee(pts, 50)
    assert k and k["x"] == 400 and k["baseline"] == 100
    assert X.load_knee([(u, 100) for u in range(100, 900, 50)], 50) is None  # flat: no knee
    assert X.load_knee(pts[:5], 50) is None


def _key(c):
    """The test with the most finished runs."""
    runs = c.get("/api/runs", params={"days": 0, "limit": 500}).json()["items"]
    count: dict[str, int] = {}
    for r in runs:
        if r["status"] in ("passed", "failed") and r["hits"] > 0:
            count[r["scnKey"]] = count.get(r["scnKey"], 0) + 1
    return max(count, key=count.get)


def _prime(c, key):
    """Load every transaction of the test into the cache and return the trend payload."""
    d = c.get("/api/trend/transactions", params={"days": 0, "scn": key, "runs": 40}).json()
    while d["pending"]:
        d = c.get("/api/trend/transactions", params={"days": 0, "scn": key, "runs": 40}).json()
    return d


def test_transaction_analysis_endpoint(synced):
    key = _key(synced)
    _prime(synced, key)
    d = synced.get("/api/trend/transaction-analysis", params={"days": 0, "scn": key, "metric": "p90"}).json()
    assert d["loaded"] and set(d["items"]) >= {"ALL", "GET /a", "POST /b"}
    share = d["items"]["GET /a"]["share"] + d["items"]["POST /b"]["share"]
    assert abs(share - 100) < 0.01 and d["items"]["ALL"]["share"] is None
    assert d["items"]["GET /a"]["stability"]["rating"] == "steady"  # the mock returns identical numbers every run
    assert synced.get("/api/trend/transaction-analysis", params={"scn": key, "metric": "nope"}).status_code == 400
    assert synced.get("/api/trend/transaction-analysis").status_code == 400


def test_error_trend_counts_and_messages(synced, mock):
    key = _key(synced)
    d = synced.get("/api/trend/errors", params={"days": 0, "scn": key}).json()
    for _ in range(10):
        if not d["pending"]:
            break
        d = synced.get("/api/trend/errors", params={"days": 0, "scn": key}).json()
    labels = {t["label"]: t for t in d["byTransaction"]}
    assert labels["POST /b"]["total"] > labels["GET /a"]["total"] > 0  # 12 vs 8 errors per run in the mock
    assert all(len(t["series"]) == len(d["runs"]) for t in d["byTransaction"])
    top = {m["message"]: m for m in d["messages"]}
    assert top["500 Internal Server Error"]["labels"] == ["POST /b"] and top["Connection timed out"]["code"] == "504"
    # a broken errors report must not break the rest
    mock.fail_with["errorsreport"] = (500, "nope")
    d2 = synced.get("/api/trend/errors", params={"days": 0, "scn": key}).json()
    assert d2["byTransaction"]


def test_load_curve(synced):
    d = synced.get("/api/trend/load-curve", params={"days": 0, "x": "users", "y": "p90"}).json()
    assert d["tests"] and all({"x", "y", "id"} <= set(p) for t in d["tests"] for p in t["points"])
    assert synced.get("/api/trend/load-curve", params={"x": "nope"}).status_code == 400
    d = synced.get("/api/trend/load-curve", params={"days": 0, "x": "tput", "y": "err"}).json()
    assert d["x"] == "tput"


def test_watchlist_add_list_remove_and_alert(synced, monkeypatch):
    c = synced.app.state.ctx
    key = _key(synced)
    runs = synced.get("/api/runs", params={"days": 0, "scn": key, "limit": 500}).json()["items"]
    fin = sorted([r for r in runs if r["status"] in ("passed", "failed") and r["hits"] > 0], key=lambda r: r["created"])
    assert len(fin) >= 6, "mock data should have enough runs for one test"
    # seed history: flat p90 for older runs and a big jump in the newest three
    with c.db.session() as s:
        for i, r in enumerate(fin[-13:]):
            p90 = 1000 if i < len(fin[-13:]) - 3 else 2500
            s.merge(RunLabels(run_id=r["id"], data=[{"label": "GET /a", "samples": 100, "avg": p90 / 2, "p90": p90 + (i % 3) * 10, "p95": p90, "p99": p90, "max": p90, "err": 0, "tput": 3}]))
    r = synced.post("/api/watchlist", json={"scn": key, "label": "GET /a", "metric": "p90"}).json()
    assert len(r["items"]) == 1 and r["items"][0]["status"] == "bad"
    assert len(synced.post("/api/watchlist", json={"scn": key, "label": "GET /a", "metric": "p90"}).json()["items"]) == 1  # no duplicates
    assert synced.post("/api/watchlist", json={"scn": key, "label": "x", "metric": "samples"}).status_code == 400
    sent = []
    monkeypatch.setattr("app.alerts.channels", lambda st: ["email"])
    monkeypatch.setattr("app.alerts.send", lambda st, subject, body, **kw: (sent.append((subject, body)) or (["email"], [])))
    from app import watchlist
    res = watchlist.evaluate(c, lambda *a, **k: [])
    assert res["sent"] == ["email"] and "GET /a" in sent[0][1] and "worse than usual" in sent[0][0]
    again = watchlist.evaluate(c, lambda *a, **k: [])
    assert again["skipped"] == "nothing new" and len(sent) == 1  # alerted once, not on every sync
    wid = synced.get("/api/watchlist").json()["items"][0]["id"]
    assert synced.delete(f"/api/watchlist/{wid}").json()["items"] == []


def test_new_endpoints_in_demo(make_client):
    c = make_client(demo=True)
    key = c.get("/api/options").json()["tests"][0]["key"]
    d = c.get("/api/trend/errors", params={"scn": key}).json()
    assert d["byTransaction"] and d["messages"] and d["pending"] == 0
    a = c.get("/api/trend/transaction-analysis", params={"scn": key}).json()
    assert a["loaded"] > 10 and any(v["stability"] for v in a["items"].values())
    assert c.post("/api/watchlist", json={"scn": key, "label": "GET /api/rates", "metric": "p90"}).status_code == 200


def test_save_cache_survives_a_concurrent_insert(tmp_path):
    from concurrent.futures import ThreadPoolExecutor
    from app.db import Database
    from app.models import RunLabels
    db = Database(f"sqlite:///{tmp_path}/t.db")
    with ThreadPoolExecutor(12) as ex:
        list(ex.map(lambda _: db.save_cache(RunLabels, 5, [{"label": "a"}]), range(24)))
    with db.session() as s:
        assert s.get(RunLabels, 5).data == [{"label": "a"}]


def test_trend_report_across_two_tests(make_client):
    c = make_client(demo=True)
    tests = c.get("/api/options").json()["tests"]
    ids = []
    for t in tests[:2]:
        page = c.get("/api/runs", params={"scn": t["key"], "limit": 6}).json()["items"]
        ids += [r["id"] for r in page if r["hits"]][:3]
    assert len(ids) >= 4
    d = c.get("/api/trend/report", params={"ids": ",".join(map(str, ids))}).json()
    assert d["pending"] == 0 and len(d["runs"]) == len(ids)
    assert [r["created"] for r in d["runs"]] == sorted(r["created"] for r in d["runs"])  # oldest first
    assert d["transactions"][0]["overall"] and len(d["transactions"][0]["series"]["p90"]) == len(ids)
    assert c.get("/api/trend/report", params={"ids": str(ids[0])}).status_code == 400
