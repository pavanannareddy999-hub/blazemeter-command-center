import csv
import io
import time

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import Response
from pydantic import BaseModel, Field

from .. import alerts
from .. import analytics as A
from .. import insights as I
from ..models import SavedView, SlaRule
from .data import F, ctx

router = APIRouter()


def params(window: int = 10, latest: int = 3, threshold: float = 15.0, min_baseline: int = 5) -> I.Params:
    if not (1 <= latest <= 10 and 3 <= window <= 50 and 1 <= min_baseline <= window and 0 < threshold <= 500):
        raise ValueError("window 3-50, latest 1-10, min_baseline 1..window, threshold 1-500")
    return I.Params(window=window, latest=latest, threshold=threshold, min_baseline=min_baseline)


P = Depends(params)


def _all_time(f: A.Filters) -> A.Filters:
    return A.Filters(days=None, projects=f.projects, tag=f.tag, scn=f.scn, q=f.q, sla=f.sla, tz=f.tz, area=f.area)


@router.get("/regressions")
def regressions(request: Request, f: A.Filters = F, p: I.Params = P):
    with ctx(request).db.session() as s:
        items = I.regressions(A.load_runs(s, _all_time(f)), p)
    return A.deep_clean({"items": items, "params": p.__dict__, "metrics": [{"key": m[0], "label": m[1], "unit": m[2], "higherBetter": m[3]} for m in I.METRICS],
                         "summary": {k: sum(1 for x in items if x["status"] == k) for k in ("regressed", "improved", "stable")}})


@router.get("/attention")
def attention(request: Request, f: A.Filters = F, p: I.Params = P):
    with ctx(request).db.session() as s:
        return A.deep_clean(I.attention(s, f, p))


@router.get("/quality")
def quality(request: Request):
    c = ctx(request)
    with c.db.session() as s:
        return A.deep_clean(I.quality(s, c.db))


def _release(request: Request, f: A.Filters, a: str, b: str, threshold: float) -> dict:
    if not a or not b or a == b:
        raise ValueError("Pick two different tags to compare")
    with ctx(request).db.session() as s:
        return A.deep_clean(I.release_compare(s, f, a, b, threshold))


@router.get("/release")
def release(request: Request, a: str, b: str, threshold: float = 15.0, f: A.Filters = F):
    return _release(request, f, a, b, threshold)


def _release_rows(d: dict):
    head = ["Project", "Test", "Status", "Runs A", "Runs B"]
    for k, label, unit, *_ in I.METRICS:
        head += [f"{label} A ({unit})", f"{label} B ({unit})", f"{label} change %"]
    rows = []
    for r in d["rows"]:
        row = [r["project"], r["test"], r["status"], r["runsA"], r["runsB"]]
        for k in I.KEYS:
            m = r["metrics"].get(k, {})
            row += [r["a"].get(k), r["b"].get(k), None if m.get("delta") is None else round(m["delta"], 1)]
        rows.append(row)
    return head, rows


@router.get("/release.csv")
def release_csv(request: Request, a: str, b: str, threshold: float = 15.0, f: A.Filters = F):
    head, rows = _release_rows(_release(request, f, a, b, threshold))
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(head)
    w.writerows(rows)
    return Response(buf.getvalue(), media_type="text/csv", headers={"Content-Disposition": f'attachment; filename="release_{a}_vs_{b}.csv"'})


@router.get("/release.xlsx")
def release_xlsx(request: Request, a: str, b: str, threshold: float = 15.0, f: A.Filters = F):
    from openpyxl import Workbook
    from openpyxl.styles import Font, PatternFill
    d = _release(request, f, a, b, threshold)
    head, rows = _release_rows(d)
    wb = Workbook()
    ws = wb.active
    ws.title = "Release comparison"
    ws.append([f"Release comparison: {a} (baseline) vs {b} (candidate) - regression threshold {threshold:g}%"])
    ws["A1"].font = Font(bold=True, size=13)
    ws.append(["Generated", time.strftime("%Y-%m-%d %H:%M UTC", time.gmtime()), "Regressed", d["summary"]["regressed"], "Improved", d["summary"]["improved"]])
    ws.append([])
    ws.append(head)
    for c in ws[4]:
        c.font = Font(bold=True)
    red, green = PatternFill("solid", fgColor="F8CBCB"), PatternFill("solid", fgColor="CDEFD0")
    for r in rows:
        ws.append([round(v, 2) if isinstance(v, float) else v for v in r])
        ws.cell(ws.max_row, 3).fill = red if r[2] == "regressed" else green if r[2] == "improved" else PatternFill()
    ws.freeze_panes = "C5"
    for col in ws.columns:
        ws.column_dimensions[col[0].column_letter].width = 22 if col[0].column in (1, 2) else 13
    out = io.BytesIO()
    wb.save(out)
    return Response(out.getvalue(), media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    headers={"Content-Disposition": f'attachment; filename="release_{a}_vs_{b}.xlsx"'})


# ------------------------------------------------------------------------------- per-test / per-tag SLA rules
class RuleBody(BaseModel):
    key: str
    rules: dict[str, float | None] = Field(default_factory=dict)


@router.get("/sla-rules")
def list_rules(request: Request, f: A.Filters = F):
    with ctx(request).db.session() as s:
        rows = [{"key": k, "scope": k.split(":", 1)[0], "name": k.split(":", 1)[1].split("|", 1)[-1], "rules": v or {}} for k, v in A.load_scoped(s).items()]
    return {"global": f.sla, "rules": sorted(rows, key=lambda r: (r["scope"], r["name"].lower()))}


@router.put("/sla-rules")
def put_rule(body: RuleBody, request: Request):
    if body.key.split(":", 1)[0] not in ("test", "tag") or ":" not in body.key or len(body.key) < 6:
        raise ValueError("key must look like 'test:<projectId>|<test name>' or 'tag:<name>'")
    bad = set(body.rules) - set(A.SLA_KEYS)
    if bad:
        raise ValueError(f"unknown metric(s): {', '.join(sorted(bad))}")
    with ctx(request).db.session() as s:
        if not body.rules:
            row = s.get(SlaRule, body.key)
            if row:
                s.delete(row)
        else:
            s.merge(SlaRule(key=body.key, rules=body.rules))
    return {"ok": True}


# ------------------------------------------------------------------------------------------- saved views
class ViewBody(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    state: dict


@router.get("/views")
def list_views(request: Request):
    from sqlalchemy import select
    with ctx(request).db.session() as s:
        return {"items": [{"id": v.id, "name": v.name, "state": v.state, "created": v.created * 1000} for v in s.scalars(select(SavedView).order_by(SavedView.name))]}


@router.post("/views", status_code=201)
def create_view(body: ViewBody, request: Request):
    if len(str(body.state)) > 20_000:
        raise ValueError("view too large")
    with ctx(request).db.session() as s:
        v = SavedView(name=body.name.strip(), state=body.state, created=time.time())
        s.add(v)
        s.flush()
        return {"id": v.id}


@router.delete("/views/{view_id}")
def delete_view(view_id: int, request: Request):
    with ctx(request).db.session() as s:
        v = s.get(SavedView, view_id)
        if not v:
            raise HTTPException(404, "View not found")
        s.delete(v)
    return {"ok": True}


# ----------------------------------------------------------------------------------------------- alerts
@router.get("/alerts/status")
def alert_status(request: Request):
    c = ctx(request)
    st = c.settings
    return {"channels": alerts.channels(st), "alertOn": st.alert_on.split(","), "regressionPct": st.alert_regression_pct,
            "last": c.db.meta_get("lastAlert"), "emailTo": st.alert_to if alerts.channels(st).count("email") else None}


@router.post("/alerts/test")
def alert_test(request: Request):
    c = ctx(request)
    if not alerts.channels(c.settings):
        raise HTTPException(400, "No alert channel configured. Set BM_SMTP_HOST/BM_ALERT_FROM/BM_ALERT_TO and/or BM_ALERT_WEBHOOK_URL.")
    sent, errors = alerts.send(c.settings, "[BlazeMeter] Test alert", "This is a test alert from BlazeMeter Command Center. Alerts are working.")
    if errors and not sent:
        raise HTTPException(502, "; ".join(errors))
    return {"sent": sent, "errors": errors}
