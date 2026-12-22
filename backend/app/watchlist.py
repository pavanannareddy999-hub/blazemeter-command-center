"""Pinned transactions: alert when one leaves its normal range. Evaluated after every sync."""
from __future__ import annotations

import time

from . import alerts
from . import analytics as A
from . import insights as I
from . import txanalysis as X
from .models import RunLabels, Watch

HISTORY = 13  # newest 3 against the 10 before


def _series(c, scn_key: str, label: str, metric: str, get_labels=None) -> list:
    """Metric values of `label` over the newest finished runs of a test. Uses cached labels; fetches the missing ones only if
    `get_labels` is given."""
    with c.db.session() as s:
        runs = A.load_runs(s, A.Filters(days=None, scn=scn_key))
    runs = [r for r in runs if r["status"] in I.FINISHED and r["hits"] > 0][-HISTORY:]
    out = []
    for r in runs:
        rows = None
        with c.db.session() as s:
            cached = s.get(RunLabels, r["id"])
            rows = cached.data if cached else None
        if rows is None and (get_labels or c.settings.demo):
            from . import demo
            try:
                rows = demo.demo_labels(r) if c.settings.demo else get_labels(c, r, retries=2)
            except Exception:  # noqa: BLE001 - one bad run must not stop the check
                rows = None
        row = next((x for x in rows or [] if x.get("label") == label), None)
        out.append(row.get(metric) if row else None)
    return out


def list_items(c) -> list[dict]:
    with c.db.session() as s:
        items = [(w.id, w.scn_key, w.label, w.metric, w.status, w.created) for w in s.query(Watch).order_by(Watch.created).all()]
    res = []
    for wid, key, label, metric, status, created in items:
        d = X.degradation(_series(c, key, label, metric), metric)
        res.append({"id": wid, "scnKey": key, "label": label, "metric": metric, "created": created * 1000,
                    "status": ("bad" if d["bad"] else "ok") if d else "unknown", "degradation": d, "alerted": status == "bad"})
    return res


def evaluate(c, get_labels, now: float | None = None, **send_kw) -> dict:
    """Re-check every pinned transaction; alert on the ones that just turned bad."""
    now = now or time.time()
    with c.db.session() as s:
        watches = [(w.id, w.scn_key, w.label, w.metric, w.status) for w in s.query(Watch).all()]
    newly, states = [], {}
    for wid, key, label, metric, prev in watches:
        try:
            d = X.degradation(_series(c, key, label, metric, get_labels), metric)
        except Exception:  # noqa: BLE001
            continue
        if not d:
            continue
        states[wid] = "bad" if d["bad"] else "ok"
        if d["bad"] and prev != "bad":
            newly.append((key, label, metric, d))
    with c.db.session() as s:
        for wid, st in states.items():
            w = s.get(Watch, wid)
            if w:
                w.status = st
    if not newly:
        return {"sent": [], "skipped": "nothing new"}
    lines = [f"Pinned transactions outside their normal range ({len(newly)})"]
    for key, label, metric, d in newly:
        lines.append(f"  • {key.split('|', 1)[-1]} / {label}: {I.META[metric][1]} {alerts._fmt(metric, d['base'])} → {alerts._fmt(metric, d['latest'])} ({d['pct']:+.0f}%)")
    if c.settings.public_url:
        lines.append(f"\nOpen the dashboard: {c.settings.public_url.rstrip('/')}")
    if not alerts.channels(c.settings):
        return {"sent": [], "skipped": "no alert channel configured", "transactions": len(newly)}
    sent, errors = alerts.send(c.settings, f"[BlazeMeter] {len(newly)} pinned transaction(s) worse than usual", "\n".join(lines), **send_kw)
    res = {"at": now, "sent": sent, "error": "; ".join(errors) or None, "transactions": len(newly)}
    c.db.meta_set("lastWatchAlert", res)
    return res
