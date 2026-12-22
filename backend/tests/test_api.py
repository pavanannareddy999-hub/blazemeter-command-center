import httpx
import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from tests.conftest import SYNC_CFG


def test_connect_lists_workspaces_and_remembers_encrypted(make_client, tmp_path, mock):
    c = make_client()
    assert c.get("/api/state").json()["configured"] is False
    r = c.post("/api/connect", json={"key": "KEYID", "secret": "SECRETVALUE", "remember": True})
    assert r.status_code == 200 and r.json()["workspaces"] == [{"id": 7, "name": "Perf Workspace"}]
    blob = (tmp_path / "credentials.enc").read_bytes()
    assert b"SECRETVALUE" not in blob  # encrypted at rest
    # a brand new app instance picks the key up again: no reconnecting after a restart
    again = TestClient(create_app(Settings(data_dir=tmp_path), bm_transport=httpx.MockTransport(mock)))
    st = again.get("/api/state").json()
    assert st["configured"] and st["remembered"]
    again.post("/api/disconnect")
    assert not (tmp_path / "credentials.enc").exists() and not again.get("/api/state").json()["configured"]


def test_connect_with_bad_key_reports_error(make_client, mock):
    mock.fail_with["/user"] = (401, '{"error":"nope"}')
    c = make_client()
    r = c.post("/api/connect", json={"key": "x", "secret": "y"})
    assert r.status_code == 400 and "401" in r.json()["detail"]
    assert c.get("/api/state").json()["configured"] is False


def test_sync_endpoint_runs_and_reports_status(client):
    import time
    assert client.post("/api/sync", json=SYNC_CFG).status_code == 202
    for _ in range(100):
        st = client.get("/api/sync/status").json()
        if not st["running"]:
            break
        time.sleep(0.05)
    assert st["error"] is None and "Synced 20 runs" in st["message"]
    state = client.get("/api/state").json()
    assert state["hasData"] and state["runCount"] == 20 and state["counts"]["performance"] == 17 and state["counts"]["functional"] == 3 and state["counts"]["sv"] == 3 and state["lastCfg"]["workspaces"] == [7]
    # re-sync with no body reuses the stored settings
    assert client.post("/api/sync").status_code == 202


def test_sync_requires_credentials_and_workspaces(make_client):
    c = make_client()
    assert c.post("/api/sync", json=SYNC_CFG).status_code == 400
    assert make_client(key_id="k", key_secret="s").post("/api/sync").status_code == 400


def test_options_and_overview(synced):
    o = synced.get("/api/options").json()
    assert o["totalRuns"] == 17 and [t["name"] for t in o["tags"]] == ["nightly", "regression", "smoke"]
    assert {p["label"] for p in o["projects"]} == {"Payments #1", "Portal", "Payments #3"}
    ov = synced.get("/api/overview?days=0").json()
    assert ov["kpi"]["cur"]["n"] == 17 and ov["kpi"]["prev"] is None
    assert sum(b["n"] for b in ov["buckets"]["aggs"]) == 17


def test_runs_filter_sort_paging(synced):
    r = synced.get("/api/runs?days=0&tag=smoke&limit=2&offset=0&sort=created&desc=false").json()
    assert r["total"] == 4 and len(r["items"]) == 2 and r["items"][0]["created"] <= r["items"][1]["created"]
    r = synced.get("/api/runs?days=0&projects=2&status=failed").json()
    assert r["total"] == 1 and r["items"][0]["testName"] == "Checkout"
    assert synced.get("/api/runs?days=0&q=checkout").json()["total"] == 5


def test_breakdown_endpoint(synced):
    b = synced.get("/api/breakdown?days=0&dim=scenario&dim2=project").json()
    assert {g["name"]: g["agg"]["n"] for g in b["groups"]}["send-web"] == 6
    assert synced.get("/api/breakdown?days=0&dim=nonsense").status_code == 400


def test_run_detail_caches_labels(synced, mock):
    rid = synced.get("/api/runs?days=0&status=passed&limit=1").json()["items"][0]["id"]
    d = synced.get(f"/api/runs/{rid}").json()
    assert {x["label"] for x in d["labels"]} == {"GET /a", "POST /b", "ALL"} and d["run"]["id"] == rid
    mock.calls.clear()
    synced.get(f"/api/runs/{rid}")
    assert not any("aggregatereport" in c for c in mock.calls)  # served from the cache the second time
    assert synced.get("/api/runs/1").status_code == 404


def test_compare(synced):
    ids = [r["id"] for r in synced.get("/api/runs?days=0&status=passed&limit=3").json()["items"]]
    c = synced.get("/api/compare", params={"ids": ",".join(map(str, ids)), "days": 0}).json()
    assert len(c["runs"]) == 3 and c["rows"][0]["label"] == "POST /b" and len(c["rows"][0]["values"]) == 3


def test_csv_exports(synced):
    r = synced.get("/api/export/breakdown.csv?days=0&dim=tag")
    lines = r.text.strip().splitlines()
    assert lines[0].startswith("tag,runs") and any(l.startswith("regression,11") for l in lines)
    assert len(synced.get("/api/export/runs.csv?days=0").text.strip().splitlines()) == 18


def test_password_protection(make_client):
    c = make_client(app_password="hunter2")
    assert c.get("/api/health").status_code == 200
    assert c.get("/api/state").status_code == 401
    assert c.get("/api/state", auth=("anyone", "hunter2")).status_code == 200
    assert c.get("/api/state", auth=("anyone", "wrong")).status_code == 401


def test_demo_mode_seeds_data(make_client):
    c = make_client(demo=True)
    st = c.get("/api/state").json()
    assert st["demo"] and st["hasData"] and st["runCount"] > 1000
    assert c.post("/api/sync", json=SYNC_CFG).status_code == 400
    assert len(c.get("/api/runs?limit=1").json()["items"]) == 1


def test_tls_error_message_is_actionable(tmp_path):
    def boom(request):
        raise httpx.ConnectError("[SSL: CERTIFICATE_VERIFY_FAILED] certificate verify failed: Basic Constraints of CA cert not marked critical")
    c = TestClient(create_app(Settings(data_dir=tmp_path, key_id="k", key_secret="s"), bm_transport=httpx.MockTransport(boom)))
    r = c.post("/api/connect", json={"key": "k", "secret": "s"})
    assert r.status_code == 400 and "BM_CA_BUNDLE" in r.json()["detail"]
