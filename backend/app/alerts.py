"""Email / webhook alerts for new SLA breaches and regressions, evaluated after every sync."""
from __future__ import annotations

import smtplib
import time
from email.message import EmailMessage

import httpx

from . import analytics as A
from . import insights as I
from .config import Settings
from .db import Database
from .tls import make_ssl_context

SEEN_CAP = 5000
LABEL = {k: m[1] for k, m in I.META.items()}


def channels(st: Settings) -> list[str]:
    out = []
    if st.smtp_host and st.alert_to and st.alert_from:
        out.append("email")
    if st.alert_webhook_url:
        out.append("webhook")
    return out


def _fmt(key: str, v: float | None) -> str:
    if v is None:
        return "–"
    unit = I.META[key][2]
    return f"{v:.2f}%" if unit == "%" else f"{v:.1f}/s" if unit == "hits/s" else f"{v / 1000:.2f} s" if v >= 1000 else f"{v:.0f} ms"


def compose(breaches: list[dict], regs: list[dict], st: Settings) -> tuple[str, str]:
    base = (st.public_url or "").rstrip("/")
    lines: list[str] = []
    if breaches:
        lines.append(f"SLA breaches ({len(breaches)})")
        for r in breaches[:15]:
            what = ", ".join(f"{LABEL[k]} {_fmt(k, I.run_vals(r)[k])} (limit {_fmt(k, r['sla'].get(k))})" for k in r["breaches"])
            lines.append(f"  • {r['projectLabel']} / {r['testName']} – run #{r['id']}: {what}")
    if regs:
        lines.append(f"Regressions ({len(regs)})" if not lines else f"\nRegressions ({len(regs)})")
        for x in regs[:15]:
            what = ", ".join(f"{LABEL[k]} {_fmt(k, x['metrics'][k]['base'])} → {_fmt(k, x['metrics'][k]['cur'])}"
                             + (f" ({x['metrics'][k]['delta']:+.0f}%)" if x['metrics'][k]['delta'] is not None else "") for k in x["regressed"])
            lines.append(f"  • {x['project']} / {x['test']}: {what}")
    if base:
        lines.append(f"\nOpen the dashboard: {base}")
    subject = f"[BlazeMeter] {len(breaches)} SLA breach(es), {len(regs)} regression(s)"
    return subject, "\n".join(lines)


def send(st: Settings, subject: str, body: str, *, smtp_factory=smtplib.SMTP, http: httpx.Client | None = None) -> tuple[list[str], list[str]]:
    sent, errors = [], []
    if "email" in channels(st):
        try:
            msg = EmailMessage()
            msg["Subject"], msg["From"], msg["To"] = subject, st.alert_from, st.alert_to
            msg.set_content(body)
            with smtp_factory(st.smtp_host, st.smtp_port, timeout=20) as srv:
                if st.smtp_starttls:
                    srv.starttls()
                if st.smtp_user:
                    srv.login(st.smtp_user, st.smtp_password or "")
                srv.send_message(msg, to_addrs=[a.strip() for a in (st.alert_to or "").split(",") if a.strip()])
            sent.append("email")
        except Exception as e:
            errors.append(f"email: {e}")
    if st.alert_webhook_url:
        try:
            client = http or httpx.Client(timeout=20, verify=make_ssl_context(st.ca_bundle, st.strict_tls))
            r = client.post(st.alert_webhook_url, json={"text": f"*{subject}*\n{body}"})
            r.raise_for_status()
            sent.append("webhook")
        except Exception as e:
            errors.append(f"webhook: {e}")
    return sent, errors


def run_alerts(db: Database, st: Settings, now: float | None = None, **send_kw) -> dict:
    """Look at runs we have not alerted on yet and notify. The very first evaluation only records what exists."""
    now = now or time.time()
    with db.session() as s:
        runs = A.load_runs(s, A.Filters(days=None, sla={"p90": st.sla_p90_ms, "err": st.sla_error_pct}))
    finished = [r for r in runs if r["status"] in ("passed", "failed", "error") and r["hits"] > 0]
    seen = db.meta_get("alertedRuns")
    if seen is None:
        db.meta_set("alertedRuns", [r["id"] for r in finished][-SEEN_CAP:])
        return {"sent": [], "skipped": "baseline recorded"}
    seen_set = set(seen)
    new = [r for r in finished if r["id"] not in seen_set and r["created"] > (now - 3 * 86400) * 1000]
    on = {x.strip() for x in st.alert_on.split(",")}
    breaches = [r for r in new if r["breaches"]] if "breach" in on else []
    new_ids = {r["id"] for r in new}
    regs = []
    if "regression" in on:
        regs = [x for x in I.regressions(runs, I.Params(threshold=st.alert_regression_pct)) if x["status"] == "regressed" and x["lastRunId"] in new_ids]
    db.meta_set("alertedRuns", (seen + [r["id"] for r in finished if r["id"] not in seen_set])[-SEEN_CAP:])
    if not (breaches or regs):
        return {"sent": [], "skipped": "nothing new"}
    if not channels(st):
        return {"sent": [], "skipped": "no alert channel configured", "breaches": len(breaches), "regressions": len(regs)}
    subject, body = compose(breaches, regs, st)
    sent, errors = send(st, subject, body, **send_kw)
    result = {"at": now, "sent": sent, "error": "; ".join(errors) or None, "breaches": len(breaches), "regressions": len(regs)}
    db.meta_set("lastAlert", result)
    return result
