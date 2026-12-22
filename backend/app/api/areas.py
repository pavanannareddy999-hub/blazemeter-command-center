from fastapi import APIRouter, Query, Request

from .. import areas

router = APIRouter()


def ctx(request: Request):
    return request.app.state.ctx


@router.get("/sv")
def service_virtualization(request: Request, days: int = 30, q: str | None = None):
    with ctx(request).db.session() as s:
        return areas.sv_view(s, days or None, q)


@router.get("/apim")
def api_monitoring(request: Request, days: int = 30, bucket: str | None = None, tz: int = Query(0)):
    with ctx(request).db.session() as s:
        return areas.apim_view(s, days or None, bucket or None, tz)
