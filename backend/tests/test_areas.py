"""Functional / Service Virtualization / API Monitoring alongside Performance."""
from tests.conftest import SYNC_CFG


# ------------------------------------------------------------------------------------------ filters
def test_options_list_only_projects_that_have_something_in_the_area(synced):
    perf = {p["id"] for p in synced.get("/api/options?days=0").json()["projects"]}
    fn = synced.get("/api/options?days=0&area=functional").json()
    assert perf == {1, 2, 3}
    assert [p["id"] for p in fn["projects"]] == [1] and fn["totalRuns"] == 3 and [t["label"] for t in fn["tests"]] == ["Login GUI"]


def test_runs_and_overview_are_scoped_to_the_selected_area(synced):
    perf = synced.get("/api/runs?days=0&limit=100").json()
    fn = synced.get("/api/runs?days=0&limit=100&area=functional").json()
    assert perf["total"] == 17 and fn["total"] == 3
    assert {r["area"] for r in fn["items"]} == {"functional"} and {r["area"] for r in perf["items"]} == {"performance"}
    ov = synced.get("/api/overview?days=0&area=functional").json()
    assert ov["kpi"]["cur"]["n"] == 3 and ov["kpi"]["cur"]["passN"] == 2 and ov["kpi"]["cur"]["failN"] == 1


def test_area_must_be_performance_or_functional_for_run_endpoints(synced):
    assert synced.get("/api/overview?area=sv").status_code == 400


def test_data_quality_ignores_functional_runs(synced):
    q = synced.get("/api/quality").json()
    assert q["total"] == 17 and q["noData"] == 0  # 3 functional runs have no response-time data by design


def test_an_existing_database_gets_the_new_columns(tmp_path):
    import sqlite3

    from app.db import Database
    path = tmp_path / "old.db"
    con = sqlite3.connect(path)
    con.executescript("CREATE TABLE runs (id INTEGER PRIMARY KEY, project_id INT, created FLOAT);"
                      "CREATE TABLE tests (id INTEGER PRIMARY KEY, name VARCHAR, project_id INT);"
                      "INSERT INTO runs VALUES (1, 1, 5.0);")
    con.commit(); con.close()
    db = Database(f"sqlite:///{path}")
    with db.engine.connect() as c:
        from sqlalchemy import text
        assert c.execute(text("SELECT area FROM runs")).scalar() == "performance"
        c.execute(text("SELECT area, kind FROM tests"))


# ------------------------------------------------------------------------------ Service Virtualization
def test_virtual_services_are_synced_and_summarised(synced):
    d = synced.get("/api/sv?days=30").json()
    assert d["kpi"]["services"] == 3 and d["kpi"]["creators"] == 1 and d["kpi"]["workspaces"] == 1
    assert d["kpi"]["updatedInPeriod"] == 3 and d["kpi"]["createdInPeriod"] == 0
    assert [i["name"] for i in d["items"]] == ["Mock 0", "Mock 1", "Mock 2"]  # most recently updated first
    assert d["statusKnown"] is False
    assert [i["name"] for i in synced.get("/api/sv?q=mock 2").json()["items"]] == ["Mock 2"]


def test_service_virtualization_error_is_reported_not_fatal(make_client, mock):
    mock.fail_with["service-mocks"] = (403, "forbidden")
    c = make_client(key_id="k", key_secret="s")
    c.app.state.ctx.sync.run(SYNC_CFG)
    assert c.app.state.ctx.sync.status["error"] is None
    assert "forbidden" in c.get("/api/state").json()["problems"]["sv"]
    assert any("Service Virtualization" in i["text"] for i in c.get("/api/quality").json()["issues"])


# ------------------------------------------------------------------------------------ API Monitoring
def apim_client(make_client):
    c = make_client(key_id="k", key_secret="s", apim_token="good-token")
    c.app.state.ctx.sync.run(SYNC_CFG)
    assert c.app.state.ctx.sync.status["error"] is None
    return c


def test_api_monitoring_results_are_synced_and_summarised(make_client):
    c = apim_client(make_client)
    d = c.get("/api/apim?days=30").json()
    k = d["kpi"]
    assert (k["buckets"], k["tests"], k["runs"], k["passed"], k["failed"], k["failingNow"]) == (1, 2, 5, 3, 2, 1)
    assert round(k["passRate"]) == 60
    assert round(k["assertionRate"], 1) == round((5 * 3 + 4 + 0) / (5 * 3 + 4 + 0 + 1 + 2) * 100, 1)
    assert d["buckets"][0]["name"] == "Payments APIs" and d["buckets"][0]["team"] == "Pay Team" and d["buckets"][0]["failing"] == 1
    by = {t["name"]: t for t in d["tests"]}
    assert by["Create transfer"]["lastStatus"] == "passed" and by["FX rates"]["lastStatus"] == "failed"
    assert by["Create transfer"]["recent"] == ["passed", "passed", "failed", "passed"]  # oldest to newest: the failure was 1h ago
    assert by["FX rates"]["regions"] == ["eu-west"]
    assert d["tests"][0]["name"] == "FX rates"  # failing tests first
    assert len(d["recentFailures"]) == 2 and d["recentFailures"][0]["test"] in ("FX rates", "Create transfer")
    assert sum(x["passed"] + x["failed"] for x in d["daily"]) == 5


def test_api_monitoring_bucket_filter_and_empty(make_client, synced):
    assert synced.get("/api/apim").json()["kpi"]["runs"] == 0  # no token yet, so nothing was synced
    c = apim_client(make_client)
    assert c.get("/api/apim?bucket=nope").json()["kpi"]["tests"] == 0
    assert c.get("/api/apim?bucket=bk1").json()["kpi"]["runs"] == 5


def test_api_monitoring_token_is_checked_and_can_be_remembered_and_forgotten(make_client, mock):
    c = make_client(key_id="k", key_secret="s")
    assert c.get("/api/state").json()["apimConfigured"] is False
    r = c.post("/api/apim/connect", json={"token": "wrong"})
    assert r.status_code == 400 and "401" in r.json()["detail"]
    assert c.get("/api/state").json()["apimConfigured"] is False
    ok = c.post("/api/apim/connect", json={"token": "good-token", "remember": True})
    assert ok.status_code == 200 and ok.json() == {"buckets": 1}
    again = make_client(key_id="k", key_secret="s")  # same data dir: the encrypted token is picked up
    st = again.get("/api/state").json()
    assert st["apimConfigured"] and st["apimRemembered"]
    assert again.post("/api/apim/disconnect").status_code == 200
    assert make_client(key_id="k", key_secret="s").get("/api/state").json()["apimConfigured"] is False


def test_api_monitoring_error_is_reported_not_fatal(make_client, mock):
    mock.fail_with["buckets/bk1/tests"] = (403, "no access")
    c = apim_client(make_client)
    assert "no access" in c.get("/api/state").json()["problems"]["apim"]
    assert c.get("/api/apim").json()["kpi"]["runs"] == 0


def test_disconnect_forgets_both_credentials(make_client):
    c = make_client(key_id="k", key_secret="s", apim_token="good-token")
    c.post("/api/disconnect")
    st = c.get("/api/state").json()
    assert st["configured"] is False and st["apimConfigured"] is False
