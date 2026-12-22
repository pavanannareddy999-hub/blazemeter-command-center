import httpx
import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from tests.mock_blazemeter import MockBlazeMeter

SYNC_CFG = {"workspaces": [7], "days": 90, "max": 500}


@pytest.fixture
def mock():
    return MockBlazeMeter()


@pytest.fixture
def make_client(tmp_path, mock):
    clients = []

    def _make(**overrides):
        settings = Settings(data_dir=tmp_path, **overrides)
        app = create_app(settings, bm_transport=httpx.MockTransport(mock))
        c = TestClient(app)
        clients.append(c)
        return c

    yield _make


@pytest.fixture
def client(make_client):
    return make_client(key_id="k", key_secret="s")


@pytest.fixture
def synced(client):
    """A client that has already synced the mock account."""
    ctx = client.app.state.ctx
    ctx.sync.run(SYNC_CFG)
    assert ctx.sync.status["error"] is None, ctx.sync.status
    return client
