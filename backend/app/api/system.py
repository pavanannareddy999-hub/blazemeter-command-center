from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel

from ..bm_client import BMError

router = APIRouter()


def ctx(request: Request):
    return request.app.state.ctx


@router.get("/health")
def health():
    return {"ok": True}


@router.get("/state")
def state(request: Request):
    c = ctx(request)
    from sqlalchemy import func, select
    from ..models import ApimResult, Run, VirtualService
    with c.db.session() as s:
        n = s.scalar(select(func.count()).select_from(Run)) or 0
        by_area = dict(s.execute(select(Run.area, func.count()).group_by(Run.area)).all())
        sv = s.scalar(select(func.count()).select_from(VirtualService)) or 0
        apim = s.scalar(select(func.count()).select_from(ApimResult)) or 0
    counts = {"performance": by_area.get("performance", 0), "functional": by_area.get("functional", 0), "sv": sv, "apim": apim}
    return {"configured": c.bm.configured, "remembered": c.remembered, "demo": c.settings.demo, "hasData": n > 0 or sv > 0 or apim > 0, "runCount": n,
            "counts": counts, "apimConfigured": c.apim.configured or c.settings.demo, "apimRemembered": c.apim_remembered,
            "problems": {"functional": c.db.meta_get("functionalError"), "sv": c.db.meta_get("svError"), "apim": c.db.meta_get("apimError")},
            "syncedAt": c.db.meta_get("syncedAt"), "lastCfg": c.db.meta_get("lastCfg"), "status": c.sync.status,
            "syncIntervalMinutes": c.settings.sync_interval_minutes, "base": c.settings.base_url,
            "sla": {"p90": c.settings.sla_p90_ms, "err": c.settings.sla_error_pct}}


class ConnectBody(BaseModel):
    key: str
    secret: str
    remember: bool = False


@router.post("/connect")
def connect(body: ConnectBody, request: Request):
    c = ctx(request)
    if c.settings.demo:
        raise HTTPException(400, "Demo mode is on - unset BM_DEMO to connect to BlazeMeter")
    c.bm.set_credentials(body.key.strip(), body.secret.strip())
    try:
        user = c.bm.user()
        workspaces = c.bm.workspaces()
    except BMError as e:
        c.bm.clear_credentials()
        raise HTTPException(400, str(e))
    if body.remember:
        c.creds.save(body.key.strip(), body.secret.strip())
        c.remembered = True
    return {"user": user.get("displayName") or user.get("email") or "API key", "workspaces": workspaces}


@router.post("/disconnect")
def disconnect(request: Request):
    c = ctx(request)
    c.bm.clear_credentials()
    c.apim.clear_token()
    c.creds.forget()
    c.remembered = c.apim_remembered = False
    return {"ok": True}


class ApimBody(BaseModel):
    token: str
    remember: bool = False


@router.post("/apim/connect")
def apim_connect(body: ApimBody, request: Request):
    """API Monitoring has its own access token (Bearer); check it by listing buckets."""
    c = ctx(request)
    if c.settings.demo:
        raise HTTPException(400, "Demo mode is on - unset BM_DEMO to connect")
    c.apim.set_token(body.token.strip())
    try:
        buckets = c.apim.buckets()
    except BMError as e:
        c.apim.clear_token()
        raise HTTPException(400, str(e))
    if body.remember:
        c.creds.save_apim(body.token.strip())
        c.apim_remembered = True
    return {"buckets": len(buckets)}


@router.post("/apim/disconnect")
def apim_disconnect(request: Request):
    c = ctx(request)
    c.apim.clear_token()
    c.creds.forget_apim()
    c.apim_remembered = False
    return {"ok": True}


@router.get("/workspaces")
def workspaces(request: Request):
    c = ctx(request)
    try:
        return {"workspaces": c.bm.workspaces()}
    except BMError as e:
        raise HTTPException(400, str(e))


class SyncBody(BaseModel):
    workspaces: list[int] | None = None
    days: int = 90
    max: int = 500


@router.post("/sync", status_code=202)
def start_sync(request: Request, body: SyncBody | None = None):
    c = ctx(request)
    if c.settings.demo:
        raise HTTPException(400, "Demo mode - nothing to sync")
    cfg = body.model_dump() if body and body.workspaces else c.db.meta_get("lastCfg")
    if not cfg or not cfg.get("workspaces"):
        raise HTTPException(400, "Choose at least one workspace")
    if not c.bm.configured:
        raise HTTPException(400, "Not connected - enter API credentials first")
    if not c.sync.start(cfg):
        raise HTTPException(409, "A sync is already running")
    return {"started": True}


@router.get("/sync/status")
def sync_status(request: Request):
    return ctx(request).sync.status
