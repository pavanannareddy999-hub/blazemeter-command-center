from sqlalchemy import func, select

from app.models import Project, Run, Test
from tests.conftest import SYNC_CFG


def runs(client, area="performance"):
    with client.app.state.ctx.db.session() as s:
        return list(s.scalars(select(Run).where(Run.area == area)))


def test_sync_loads_projects_tests_and_runs(synced):
    with synced.app.state.ctx.db.session() as s:
        assert s.scalar(select(func.count()).select_from(Project)) == 3
        assert s.scalar(select(func.count()).select_from(Test).where(Test.area == "performance")) == 4
        assert s.scalar(select(func.count()).select_from(Test).where(Test.area == "functional")) == 1
    assert len(runs(synced)) == 17  # 6+4+5+2; the 400-day-old run is outside the 90-day window


def test_tags_come_from_the_test_even_when_the_list_call_omits_them(synced):
    by_test = {}
    for r in runs(synced):
        by_test.setdefault(r.test_id, r.tags)
    assert by_test[10] == ["regression"]
    assert by_test[20] == ["nightly", "regression"]  # fetched through /tests/20
    assert by_test[30] == []


def test_scenarios_locations_status(synced):
    r10 = next(r for r in runs(synced) if r.test_id == 10)
    assert r10.scenarios == ["send-web", "send-api"]
    assert r10.locations == ["us-east-1", "eu-west-1"]
    statuses = [r.status for r in runs(synced)]
    assert statuses.count("running") == 1 and statuses.count("failed") == 3 and statuses.count("passed") == 13


def test_percentiles_fall_back_to_the_aggregate_report(synced):
    finished = [r for r in runs(synced) if r.status != "running"]
    assert finished and all(r.p95 > 0 and r.hits > 0 for r in finished)
    odd = next(r for r in finished if r.id % 2)
    even = next(r for r in finished if not r.id % 2)
    assert odd.p95 == 1500 and even.p95 == 1900  # summary value vs 'ALL' row of the aggregate report


def test_second_sync_is_idempotent_and_skips_finished_summaries(synced, mock):
    before = len(runs(synced))
    mock.calls.clear()
    synced.app.state.ctx.sync.run(SYNC_CFG)
    assert len(runs(synced)) == before
    assert not [c for c in mock.calls if c.endswith("/reports/main/summary")]


def test_history_window_and_max_runs(client):
    ctx = client.app.state.ctx
    ctx.sync.run({"workspaces": [7], "days": 90, "max": 3})
    assert max(sum(1 for r in runs(client) if r.project_id == p) for p in (1, 2, 3)) == 3


def test_sync_failure_is_reported_not_raised(client, mock):
    mock.fail_with["/projects"] = (500, "boom")
    ctx = client.app.state.ctx
    ctx.sync.run(SYNC_CFG)
    assert ctx.sync.status["running"] is False and "HTTP 500" in ctx.sync.status["error"]


def test_functional_tests_and_runs_get_their_own_area(synced, mock):
    fn = runs(synced, "functional")
    assert sorted(r.status for r in fn) == ["failed", "passed", "passed"]
    assert all(r.test_id == 40 and r.summarized is False and r.hits == 0 for r in fn)
    with synced.app.state.ctx.db.session() as s:
        t = s.get(Test, 40)
        assert (t.area, t.kind) == ("functional", "functionalGui")
    assert not [c for c in mock.calls if c.startswith("/masters/7001") or c.startswith("/masters/7002") or c.startswith("/masters/7003")]  # no metrics calls


def test_a_server_that_ignores_the_type_filters_cannot_relabel_performance_data(make_client, mock):
    mock.ignore_filters = True
    c = make_client(key_id="k", key_secret="s")
    c.app.state.ctx.sync.run(SYNC_CFG)
    assert c.app.state.ctx.sync.status["error"] is None
    assert len(runs(c)) == 17 and not runs(c, "functional")
    with c.app.state.ctx.db.session() as s:
        assert s.scalar(select(func.count()).select_from(Test).where(Test.area == "functional")) == 0


def test_a_functional_listing_error_is_reported_but_does_not_fail_the_sync(make_client, mock):
    import tempfile

    import httpx
    from fastapi.testclient import TestClient

    from app.config import Settings
    from app.main import create_app

    def broken(request):
        if request.url.path.endswith("/tests") and request.url.params.get("type") == "functionalApi":
            return httpx.Response(403, text="functional not licensed")
        return mock(request)

    c = TestClient(create_app(Settings(data_dir=tempfile.mkdtemp(), key_id="k", key_secret="s"),
                              bm_transport=httpx.MockTransport(broken)))
    c.app.state.ctx.sync.run(SYNC_CFG)
    assert c.app.state.ctx.sync.status["error"] is None
    assert "functional not licensed" in (c.app.state.ctx.db.meta_get("functionalError") or "")
    assert len(runs(c)) == 17
