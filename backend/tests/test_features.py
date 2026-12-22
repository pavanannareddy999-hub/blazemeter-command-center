import io
import smtplib

import httpx
import pytest
from fastapi.testclient import TestClient

from app import alerts
from app.config import Settings
from app.main import create_app
from app.timeline import find_all_label_id


@pytest.fixture
def demo(make_client):
    return make_client(demo=True)


# --- insights over the API (demo data has built-in regressions and flaky tests) -----------------------------------
def test_regressions_endpoint_covers_all_metrics(demo):
    r = demo.get("/api/regressions").json()
    assert [m["key"] for m in r["metrics"]] == ["avg", "p90", "p95", "p99", "max", "err", "tput"]
    assert r["summary"]["regressed"] >= 2
    top = r["items"][0]
    assert top["status"] == "regressed" and set(top["metrics"]) == {"avg", "p90", "p95", "p99", "max", "err", "tput"}
    assert top["metrics"]["p95"]["delta"] > 15
    assert demo.get("/api/regressions?threshold=0").status_code == 400
    strict = demo.get("/api/regressions?threshold=400").json()
    assert strict["summary"]["regressed"] < r["summary"]["regressed"]


def test_attention_panel(demo):
    a = demo.get("/api/attention").json()
    assert a["regressionCount"] >= 2 and a["testsChecked"] > 5 and len(a["regressions"]) <= 5
    assert {"flaky", "stale", "breaching"} <= set(a)
    one = demo.get("/api/attention?projects=100").json()
    assert all(x["projectId"] == 100 for x in one["regressions"])


def test_release_endpoints(demo):
    d = demo.get("/api/release?a=nightly&b=smoke").json()
    assert d["rows"] and d["runsA"] > 0 and d["runsB"] > 0 and set(d["summary"]) >= {"regressed", "improved", "stable"}
    assert set(d["rows"][0]["a"]) == {"avg", "p90", "p95", "p99", "max", "err", "tput"}
    assert demo.get("/api/release?a=smoke&b=smoke").status_code == 400
    csv_text = demo.get("/api/release.csv?a=nightly&b=smoke").text.splitlines()
    assert csv_text[0].startswith("Project,Test,Status") and "Throughput change %" in csv_text[0]
    from openpyxl import load_workbook
    wb = load_workbook(io.BytesIO(demo.get("/api/release.xlsx?a=nightly&b=smoke").content))
    assert wb.active["A1"].value.startswith("Release comparison: nightly")
    assert wb.active.cell(4, 1).value == "Project" and wb.active.max_row > 5


def test_quality_banner(synced, mock):
    q = synced.get("/api/quality").json()
    assert q["total"] == 17 and q["running"] == 1 and q["noData"] == 0
    synced.app.state.ctx.db.meta_set("lastSyncError", "HTTP 500 from BlazeMeter")
    assert any("last sync failed" in i["text"] for i in synced.get("/api/quality").json()["issues"])


# --- per-test / per-tag SLA rules ----------------------------------------------------------------------------------
def test_scoped_sla_rules_override_global(synced):
    def breaching():
        return synced.get("/api/overview?days=0&sla=p95:100").json()["kpi"]["cur"]["sla"]
    assert breaching() == 16                                            # global p95 > 100 ms: every finished run
    # tag rule: runs tagged 'regression' (Send Money 6 runs, Checkout 4 finished) get a far looser limit
    synced.put("/api/sla-rules", json={"key": "tag:regression", "rules": {"p95": 99999}})
    assert breaching() == 6
    # test rule beats the global one, and a null switches the metric off for that test (Login: 4 runs)
    synced.put("/api/sla-rules", json={"key": "test:1|Login", "rules": {"p95": None}})
    assert breaching() == 2
    # a test rule also beats a tag rule
    synced.put("/api/sla-rules", json={"key": "test:1|Send Money", "rules": {"p95": 100}})
    assert breaching() == 2 + 6
    listed = synced.get("/api/sla-rules").json()["rules"]
    assert {r["key"] for r in listed} == {"tag:regression", "test:1|Login", "test:1|Send Money"}
    for k in ("tag:regression", "test:1|Login", "test:1|Send Money"):
        synced.put("/api/sla-rules", json={"key": k, "rules": {}})      # empty rules = delete
    assert synced.get("/api/sla-rules").json()["rules"] == [] and breaching() == 16


def test_sla_rule_validation(synced):
    assert synced.put("/api/sla-rules", json={"key": "nope", "rules": {"p95": 1}}).status_code == 400
    assert synced.put("/api/sla-rules", json={"key": "tag:x", "rules": {"latency": 1}}).status_code == 400


# --- saved views ---------------------------------------------------------------------------------------------------
def test_saved_views_crud(demo):
    vid = demo.post("/api/views", json={"name": "Payments nightly", "state": {"tab": "runs", "filters": {"tag": "nightly"}}}).json()["id"]
    items = demo.get("/api/views").json()["items"]
    assert items[0]["name"] == "Payments nightly" and items[0]["state"]["filters"]["tag"] == "nightly"
    assert demo.post("/api/views", json={"name": "", "state": {}}).status_code == 422
    assert demo.delete(f"/api/views/{vid}").status_code == 200 and demo.get("/api/views").json()["items"] == []
    assert demo.delete(f"/api/views/{vid}").status_code == 404


# --- alerts --------------------------------------------------------------------------------------------------------
class FakeSMTP:
    sent: list = []

    def __init__(self, host, port, timeout=0):
        self.host, self.port = host, port

    def __enter__(self): return self
    def __exit__(self, *a): return False
    def starttls(self): self.tls = True
    def login(self, u, p): self.cred = (u, p)
    def send_message(self, msg, to_addrs): FakeSMTP.sent.append((msg, to_addrs))


def alert_settings(**kw):
    return Settings(smtp_host="mail", alert_from="bm@x.com", alert_to="a@x.com, b@x.com", sla_p90_ms=1000, sla_error_pct=100, **kw)


def test_alerts_only_fire_for_new_runs_and_first_pass_is_a_baseline(synced, mock):
    ctx = synced.app.state.ctx
    st = alert_settings(alert_webhook_url="https://hooks.example/x")
    hooks = []
    http = httpx.Client(transport=httpx.MockTransport(lambda req: (hooks.append(req.read()), httpx.Response(200))[1]))
    kw = {"smtp_factory": FakeSMTP, "http": http}
    FakeSMTP.sent.clear()
    ctx.db.meta_set("alertedRuns", None)                                           # the first sync already recorded a baseline
    assert alerts.run_alerts(ctx.db, st, **kw)["skipped"] == "baseline recorded"
    assert alerts.run_alerts(ctx.db, st, **kw)["skipped"] == "nothing new"          # same runs again: no duplicates
    # a new finished run that breaches p90 > 1000
    from app.models import Run
    import time
    with ctx.db.session() as s:
        s.add(Run(id=999001, project_id=1, test_id=10, name="fresh", created=time.time() - 60, ended=time.time(), status="failed", hits=1000, failed=1,
                  avg=900, p90=1500, p95=2500, p99=3000, max=5000, tput=50, summarized=True, tags=["regression"], scenarios=["send-web"]))
    r = alerts.run_alerts(ctx.db, st, **kw)
    assert r["sent"] == ["email", "webhook"] and r["breaches"] == 1 and r["error"] is None
    msg, to = FakeSMTP.sent[-1]
    assert to == ["a@x.com", "b@x.com"] and "run #999001" in msg.get_content() and "p90 1.50 s (limit 1.00 s)" in msg.get_content()
    assert b"SLA breaches" in hooks[-1]
    assert alerts.run_alerts(ctx.db, st, **kw)["skipped"] == "nothing new"          # not alerted twice
    assert ctx.db.meta_get("lastAlert")["sent"] == ["email", "webhook"]


def test_alert_channel_failure_is_reported_not_raised(synced):
    st = alert_settings(alert_webhook_url="https://hooks.example/x")
    def boom(*a, **k): raise smtplib.SMTPException("relay denied")
    http = httpx.Client(transport=httpx.MockTransport(lambda req: httpx.Response(500)))
    sent, errors = alerts.send(st, "s", "b", smtp_factory=boom, http=http)
    assert sent == [] and any("relay denied" in e for e in errors) and any("webhook" in e for e in errors)


def test_alert_status_and_test_endpoint(make_client):
    c = make_client()
    assert c.get("/api/alerts/status").json()["channels"] == []
    assert c.post("/api/alerts/test").status_code == 400


# --- run timeline --------------------------------------------------------------------------------------------------
def test_find_all_label_id_in_nested_tree():
    tree = {"children": [{"name": "Response Time", "children": [{"name": "ALL", "labelId": "L-ALL", "children": []}, {"name": "GET /a", "labelId": "L-A"}]}]}
    assert find_all_label_id(tree) == "L-ALL"
    assert find_all_label_id({"children": [{"labelId": "only"}]}) == "only"
    assert find_all_label_id({"children": []}) is None


def test_timeline_fetch_parses_points_and_caches(synced, mock):
    calls = []
    orig = mock.__call__

    def with_timeline(request: httpx.Request):
        path = request.url.path.replace("/api/v4", "")
        if path.endswith("/timeline/kpis"):
            calls.append(path)
            return httpx.Response(200, json={"result": {"children": [{"name": "Response Time", "children": [{"name": "ALL", "labelId": "LBL"}]}]}})
        if path.endswith("/kpi-values"):
            kid = request.url.params["id"]
            assert kid.startswith("label/LBL/")
            kpi, stat = kid.split("/")[2:4]
            val = {"t": 300 if stat == "avg" else 900, "na": 50, "n": 120, "ec": 2}[kpi]
            key = f"{kpi}_{stat}" if kpi == "t" else kpi
            return httpx.Response(200, json={"result": [{"labelId": "LBL", "kpis": [{"ts": 1000 + i * 60, key: val + i} for i in range(3)]}]})
        return orig(request)

    ctx = synced.app.state.ctx
    ctx.bm._http = httpx.Client(transport=httpx.MockTransport(with_timeline), headers={"Accept": "application/json"})
    rid = synced.get("/api/runs?days=0&status=passed&limit=1").json()["items"][0]["id"]
    d = synced.get(f"/api/runs/{rid}/timeline").json()
    assert d["t"] == [1_000_000, 1_060_000, 1_120_000] and d["avg"] == [300, 301, 302] and d["p95"] == [900, 901, 902]
    assert d["users"] == [50, 51, 52] and d["hits"] == [120, 121, 122] and d["errors"] == [2, 3, 4]
    synced.get(f"/api/runs/{rid}/timeline")
    assert len(calls) == 1                                                       # second call served from the cache
    assert synced.get(f"/api/runs/{rid}/timeline?interval=5").status_code == 400
    assert synced.get("/api/runs/1/timeline").status_code == 404


def test_timeline_demo_mode(demo):
    rid = demo.get("/api/runs?status=passed&limit=1").json()["items"][0]["id"]
    d = demo.get(f"/api/runs/{rid}/timeline").json()
    assert len(d["t"]) == 60 and all(len(d[k]) == 60 for k in ("avg", "p95", "users", "hits", "errors"))
