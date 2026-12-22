"""FastAPI application factory."""
import asyncio
import secrets
from contextlib import asynccontextmanager
from dataclasses import dataclass
from pathlib import Path

import httpx
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response
from fastapi.staticfiles import StaticFiles

from . import alerts, demo, watchlist
from .apim_client import ApimClient
from .bm_client import BlazeMeterClient
from .config import Settings
from .credentials import CredentialStore
from .db import Database
from .sync import SyncManager


@dataclass
class Context:
    settings: Settings
    db: Database
    bm: BlazeMeterClient
    sync: SyncManager
    creds: CredentialStore
    apim: ApimClient
    remembered: bool = False
    apim_remembered: bool = False


def create_app(settings: Settings | None = None, bm_transport: httpx.BaseTransport | None = None,
               static_dir: Path | None = None) -> FastAPI:
    settings = settings or Settings()
    db = Database(settings.db_url)
    bm = BlazeMeterClient(settings.base_url, settings.ca_bundle, settings.strict_tls, transport=bm_transport,
                          backoff=0 if bm_transport else 1.5)
    apim = ApimClient(settings.apim_base_url, settings.ca_bundle, settings.strict_tls, transport=bm_transport,
                      backoff=0 if bm_transport else 1.5)
    sync = SyncManager(db, bm, apim=apim, sv_base=settings.sv_base_url, apim_max=settings.apim_max_results)
    ctx = Context(settings, db, bm, sync, CredentialStore(settings.data_dir), apim)
    def after_sync():
        alerts.run_alerts(db, settings)
        try:
            from .api.data import labels_for
            watchlist.evaluate(ctx, labels_for)
        except Exception:  # noqa: BLE001 - alerts must never break a sync
            pass

    ctx.sync.on_done = after_sync
    if settings.key_id and settings.key_secret:
        bm.set_credentials(settings.key_id, settings.key_secret)
    elif (saved := ctx.creds.load()):
        bm.set_credentials(*saved)
        ctx.remembered = True
    if settings.apim_token:
        apim.set_token(settings.apim_token)
    elif (tok := ctx.creds.load_apim()):
        apim.set_token(tok)
        ctx.apim_remembered = True
    if settings.demo:
        demo.seed(db)

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        task = asyncio.create_task(_scheduler(ctx)) if settings.sync_interval_minutes > 0 and not settings.demo else None
        yield
        if task:
            task.cancel()

    app = FastAPI(title="BlazeMeter Command Center", version="1.0.0", lifespan=lifespan)
    app.state.ctx = ctx
    app.add_middleware(CORSMiddleware, allow_origins=[o.strip() for o in settings.cors_origins.split(",") if o.strip()],
                       allow_methods=["*"], allow_headers=["*"])

    if settings.app_password:
        @app.middleware("http")
        async def basic_auth(request: Request, call_next):
            if request.url.path == "/api/health":
                return await call_next(request)
            import base64
            hdr = request.headers.get("authorization", "")
            ok = False
            if hdr.lower().startswith("basic "):
                try:
                    _, _, pw = base64.b64decode(hdr[6:]).decode().partition(":")
                    ok = secrets.compare_digest(pw, settings.app_password)
                except Exception:
                    ok = False
            if not ok:
                return Response(status_code=401, headers={"WWW-Authenticate": 'Basic realm="BlazeMeter Command Center"'})
            return await call_next(request)

    from .api import areas as areas_api, data, insights, system, trends as trends_api
    app.include_router(system.router, prefix="/api")
    app.include_router(data.router, prefix="/api")
    app.include_router(insights.router, prefix="/api")
    app.include_router(areas_api.router, prefix="/api")
    app.include_router(trends_api.router, prefix="/api")

    @app.exception_handler(ValueError)
    async def _value_error(_, exc: ValueError):
        return JSONResponse({"error": str(exc)}, status_code=400)

    static = static_dir or (Path(settings.model_extra.get("static_dir")) if settings.model_extra and settings.model_extra.get("static_dir") else None)
    static = static or Path(__file__).resolve().parents[2] / "frontend" / "dist"
    if static.exists():
        app.mount("/", StaticFiles(directory=static, html=True), name="ui")
    return app


async def _scheduler(ctx: Context):
    """Re-sync with the last used settings every BM_SYNC_INTERVAL_MINUTES."""
    interval = ctx.settings.sync_interval_minutes * 60
    while True:
        await asyncio.sleep(interval)
        cfg = ctx.db.meta_get("lastCfg")
        if cfg and ctx.bm.configured and not ctx.sync.running:
            ctx.sync.start(cfg)


app = None


def get_app() -> FastAPI:  # used by `uvicorn app.main:get_app --factory`
    return create_app()
