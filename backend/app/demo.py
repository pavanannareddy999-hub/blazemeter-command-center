"""Generates realistic demo data so the dashboard can be explored without a BlazeMeter account."""
import random
import time

from .db import Database
from .models import ApimResult, ApimTest, Project, Run, Test, VirtualService

DEFS = [
    ("Payments Platform", ["Login & Auth", "Send Money Flow", "Beneficiary Mgmt", "Payout Lookup"]),
    ("Customer Portal", ["Home & Search", "Checkout", "Profile & Settings"]),
    ("Mobile API", ["Session Bootstrap", "Feed & Offers", "Push Registration", "Wallet Top-up"]),
    ("Loyalty Engine", ["Points Accrual", "Reward Redemption", "Tier Recalc"]),
    ("Inventory Service", ["Stock Sync", "Order Allocation", "Bulk Import"]),
    ("Reporting & BI", ["Dashboard Load", "Export Jobs"]),
]
TAGS = ["regression", "smoke", "nightly", "release-24.12", "api", "ui", "soak", "spike"]
LOCS = ["us-east-1", "eu-west-1", "ap-south-1"]


def seed(db: Database, now: float | None = None, seed_value: int = 20261215):
    now = now or time.time()
    _seed_performance(db, now, seed_value)
    _seed_functional(db, now, seed_value)
    _seed_sv(db, now, seed_value)
    _seed_apim(db, now, seed_value)


def _seed_performance(db: Database, now: float, seed_value: int):
    with db.session() as s:
        if s.query(Run).count():
            return
    R = random.Random(seed_value)
    rid = 9_100_000
    with db.session() as s:
        for pi, (pname, scenarios) in enumerate(DEFS):
            pid = 100 + pi
            s.add(Project(id=pid, name=pname, workspace_id=1))
            for si, sc in enumerate(scenarios):
                tid = pid * 10 + si
                tags = list(dict.fromkeys([TAGS[(pi + si) % 8], TAGS[(pi * 2 + si + 3) % 8]] + (["release-24.12"] if (pi + si) % 3 == 0 else [])))
                locs = [LOCS[(pi + si) % 3]] + ([LOCS[(pi + si + 1) % 3]] if si % 2 else [])
                scn = [sc + " · API", sc + " · UI"] if si % 2 else [sc]
                s.add(Test(id=tid, name=sc, project_id=pid, tags=tags, scenarios=scn))
                base, users = 220 + R.random() * 1100, [50, 100, 200, 400, 800][R.randrange(5)]
                reg, flaky = (pi + si) % 5 == 1, (pi * 3 + si) % 7 == 2
                t, k = now - 118 * 86400 + R.random() * 86400, 0
                while t < now - 300:
                    age = (now - t) / 86400
                    k += 1
                    import math
                    drift = 1 + math.sin(k / 4 + pi) * .06 + (.55 + .012 * (42 - age) if reg and age < 42 else 0) + (R.random() - .5) * .14
                    u = round(users * (.8 + R.random() * .5))
                    avg = base * drift
                    p95 = avg * (2.2 + R.random() * 1.1) * (1.9 if flaky and R.random() < .25 else 1)
                    bad = (p95 > 3200 and R.random() < .5) or R.random() < (.2 if flaky else .05)
                    err = 3 + R.random() * 9 if bad else R.random() * .9
                    dur = int(600 + R.random() * 3000)
                    tput = u * (.55 + R.random() * .4) * (1000 / max(avg, 300)) * .9 + u * .1
                    hits = round(tput * dur)
                    status = "error" if R.random() < .015 else "failed" if bad else "passed"
                    s.add(Run(id=rid, project_id=pid, test_id=tid, name=f"{sc} #{k}", created=t, ended=t + dur, status=status,
                              locations=locs, scenarios=scn, tags=tags, users=u, summarized=True, tries=1, hits=hits,
                              failed=round(hits * err / 100), avg=avg, p90=avg * (1.7 + R.random() * .4), p95=p95,
                              p99=p95 * (1.25 + R.random() * .4), min=avg * .12, max=p95 * (2 + R.random() * 3), tput=tput,
                              duration=dur, bytes=hits * (4200 + R.random() * 5000)))
                    rid += 1
                    t += (.55 if R.random() < .35 else 1.4 + R.random() * 2.2) * 86400
        s.add(Run(id=rid, project_id=101, test_id=1011, name="Checkout #live", created=now - 600, ended=0, status="running",
                  locations=["us-east-1"], scenarios=["Checkout"], tags=["regression"], users=300))
    db.meta_set("syncedAt", now)
    db.meta_set("lastCfg", {"workspaces": [1], "days": 120, "max": 500})


FUNCTIONAL = {  # project index -> GUI functional tests
    0: ["Login smoke (GUI)", "Send money journey (GUI)"], 1: ["Checkout journey (GUI)", "Profile edit (GUI)"],
    2: ["Wallet top-up (GUI)"], 3: ["Reward redemption (GUI)"], 5: ["Dashboard render (GUI)"],
}


def _seed_functional(db: Database, now: float, seed_value: int):
    with db.session() as s:
        if s.query(Test).filter(Test.area == "functional").count():
            return
    R = random.Random(seed_value + 1)
    rid = 9_300_000
    with db.session() as s:
        for pi, names in FUNCTIONAL.items():
            pid = 100 + pi
            for si, name in enumerate(names):
                tid = 5000 + pi * 10 + si
                tags = ["smoke" if si == 0 else "regression", "ui"]
                s.add(Test(id=tid, name=name, project_id=pid, tags=tags, scenarios=[], area="functional", kind="functionalGui"))
                flaky = (pi + si) % 3 == 1
                t = now - 118 * 86400 + R.random() * 86400
                k = 0
                while t < now - 600:
                    k += 1
                    dur = int(90 + R.random() * 800)
                    status = "failed" if R.random() < (.28 if flaky else .08) else "passed"
                    s.add(Run(id=rid, area="functional", project_id=pid, test_id=tid, name=f"{name} #{k}", created=t, ended=t + dur,
                              status=status, locations=["chrome-latest"], scenarios=[], tags=tags, users=1, summarized=True, tries=1,
                              duration=dur))
                    rid += 1
                    t += (.4 + R.random() * 1.6) * 86400


SV_NAMES = ["Payments Gateway", "KYC Provider", "Rates Service", "Notification Hub", "Ledger Core", "Beneficiary Registry", "Card Processor",
            "Fraud Scoring", "Partner Onboarding", "Address Lookup", "Loyalty Points API", "Inventory Feed", "Tax Engine", "Email Relay"]
PEOPLE = ["asha.rao@example.com", "vikram.n@example.com", "meera.k@example.com", "pavan.r@example.com"]


def _seed_sv(db: Database, now: float, seed_value: int):
    with db.session() as s:
        if s.query(VirtualService).count():
            return
    R = random.Random(seed_value + 2)
    with db.session() as s:
        for i, n in enumerate(SV_NAMES):
            created = now - (30 + R.random() * 300) * 86400
            updated = created + R.random() * (now - created) * (.2 if i % 3 else 1)
            s.add(VirtualService(id=1600 + i, workspace_id=1, name=f"{n} (mock)", description=f"Virtual service for the {n.lower()} dependency",
                                 created=created, updated=updated, created_by=PEOPLE[i % 4], updated_by=PEOPLE[(i + 1) % 4]))


APIM = {("pay1", "Payments APIs", "Payments Team"): ["Auth token", "Create transfer", "Transfer status", "FX rates", "Beneficiary list"],
        ("mob1", "Mobile APIs", "Mobile Team"): ["Session", "Feed", "Push registration", "Wallet balance"],
        ("par1", "Partner APIs", "Platform Team"): ["Onboard partner", "Webhook delivery", "Catalog sync"]}


def _seed_apim(db: Database, now: float, seed_value: int):
    with db.session() as s:
        if s.query(ApimTest).count():
            return
    R = random.Random(seed_value + 3)
    rid = 0
    with db.session() as s:
        for (key, bname, team), names in APIM.items():
            for i, name in enumerate(names):
                tid = f"{key}-t{i}"
                s.add(ApimTest(id=tid, bucket_key=key, bucket_name=bname, team=team, name=name, description=None))
                bad_now = (len(key) + i) % 7 == 3
                flaky = (i + len(bname)) % 4 == 0
                t = now - 60 * 86400
                step = (3 + R.random() * 5) * 3600
                while t < now - 900:
                    p_fail = .02 + (.12 if flaky else 0) + (.7 if bad_now and now - t < 6 * 3600 else 0)
                    ok = R.random() >= p_fail
                    defined = 6 + i
                    failed = 0 if ok else 1 + R.randrange(2)
                    dur = .4 + R.random() * 2.2 + (3 if not ok else 0)
                    s.add(ApimResult(id=f"{tid}-{rid}", test_id=tid, bucket_key=key, started=t, finished=t + dur, status="passed" if ok else "failed",
                                     assertions_defined=defined, assertions_passed=defined - failed, assertions_failed=failed,
                                     requests=3 + i, region=["us-east", "eu-west", "ap-south"][rid % 3], environment="Production"))
                    rid += 1
                    t += step * (.7 + R.random() * .6)


LABEL_NAMES = ["GET /api/session", "POST /api/auth/login", "GET /api/accounts", "GET /api/accounts/{id}/balance", "POST /api/transfer/quote",
               "POST /api/transfer/submit", "GET /api/beneficiaries", "POST /api/beneficiaries", "GET /api/rates", "GET /api/history",
               "PUT /api/profile", "GET /static/bundle.js"]


def demo_labels(run: dict) -> list[dict]:
    R = random.Random(run["id"])
    w = [.3 + R.random() * 1.6 for _ in LABEL_NAMES]
    sw = sum(w)
    out = []
    for n, wi in zip(LABEL_NAMES, w):
        avg = run["avg"] * (.35 + R.random() * 1.7)
        p95 = avg * (2 + R.random() * 1.6)
        out.append({"label": n, "samples": round(run["hits"] * wi / sw), "avg": avg, "med": avg * .85, "p90": avg * 1.8, "p95": p95,
                    "p99": p95 * 1.3, "min": avg * .1, "max": p95 * 2.6, "err": run["errPct"] * (1 + R.random() * 2.2) if R.random() < .25 else R.random() * .4,
                    "tput": run["tput"] * wi / sw})
    out.append({"label": "ALL", "samples": run["hits"], "avg": run["avg"], "med": run["avg"] * .85, "p90": run["p90"], "p95": run["p95"],
                "p99": run["p99"], "min": run["min"], "max": run["max"], "err": run["errPct"], "tput": run["tput"]})
    return out


def demo_errors(run: dict) -> list[dict]:
    R = random.Random(run["id"] * 7)
    pool = [("Connection timed out", "504"), ("Internal Server Error", "500"), ("Service Unavailable", "503"), ("Assertion failed: balance missing", "200"),
            ("Non HTTP response message: Connection reset", "NonHttp")]
    out = []
    for lab in R.sample(LABEL_NAMES, k=min(3, len(LABEL_NAMES))):
        msg, code = R.choice(pool)
        out.append({"message": msg, "code": code, "label": lab, "count": 1 + R.randrange(max(2, int(run["hits"] * run["errPct"] / 100 / 3) + 1))})
    return out


def demo_timeline(run_id: int, started_ms: float, interval: int = 60) -> dict:
    """A plausible ramp-up / steady / ramp-down curve, so the drawer chart can be explored in demo mode."""
    import math
    R = random.Random(run_id)
    n = 60
    base, users = 250 + R.random() * 700, 50 + R.randrange(8) * 50
    t, cols = [], {k: [] for k in ("avg", "p90", "p95", "p99", "max", "users", "hits", "errors")}
    for i in range(n):
        load = min(1.0, i / 10, (n - i) / 8)
        avg = base * (1 + .9 * load ** 2 + .08 * math.sin(i / 3) + R.random() * .08)
        cols["avg"].append(avg); cols["p90"].append(avg * 1.9); cols["p95"].append(avg * 2.4); cols["p99"].append(avg * 3.4)
        cols["max"].append(avg * (5 + R.random() * 4)); cols["users"].append(round(users * load))
        cols["hits"].append(users * load * (.7 + R.random() * .2) * interval / 10 / interval * 10)
        cols["errors"].append(round(max(0, load * (R.random() * 2 - 1.2)) * 3))
        t.append(started_ms + i * interval * 1000)
    return {"interval": interval, "t": t, **cols}
