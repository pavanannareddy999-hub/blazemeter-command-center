"""In-run time series from BlazeMeter's timeline report: response-time stats, users, hits and errors per interval.

Docs: /masters/{id}/reports/timeline/kpis lists the KPIs and label ids; /masters/{id}/kpi-values returns the data points.
"""
from __future__ import annotations

from .bm_client import BlazeMeterClient, BMError

# output name -> (kpi code, statistic)
SERIES = {
    "avg": ("t", "avg"), "p90": ("t", "pec90"), "p95": ("t", "pec95"), "p99": ("t", "pec99"), "max": ("t", "max"),
    "users": ("na", "avg"), "hits": ("n", "avg"), "errors": ("ec", "avg"),
}


def find_all_label_id(tree) -> str | None:
    """The labelId of the 'ALL' row inside the (nested) timeline KPI tree; falls back to the first labelId seen."""
    first: list[str] = []

    def walk(node):
        if isinstance(node, dict):
            lid = node.get("labelId")
            if lid:
                first.append(lid)
                if "ALL" in (node.get("name"), node.get("label"), node.get("labelName")):
                    return lid
            for v in node.values():
                if (r := walk(v)):
                    return r
        elif isinstance(node, list):
            for v in node:
                if (r := walk(v)):
                    return r
        return None

    return walk(tree) or (first[0] if first else None)


def _value(point: dict, kpi: str, stat: str):
    for k in (f"{kpi}_{stat}", kpi, f"{kpi}_avg"):
        if k in point and point[k] is not None:
            return point[k]
    return None


def fetch_timeline(bm: BlazeMeterClient, run_id: int, interval: int = 60) -> dict:
    tree = bm.get(f"/masters/{run_id}/reports/timeline/kpis").get("result")
    label = find_all_label_id(tree)
    if not label:
        raise BMError("BlazeMeter returned no timeline data for this run")
    by_name: dict[str, dict[int, float | None]] = {}
    for name, (kpi, stat) in SERIES.items():
        res = bm.get(f"/masters/{run_id}/kpi-values", {"id": f"label/{label}/{kpi}/{stat}", "interval": interval}).get("result") or []
        points = (res[0].get("kpis") if res else None) or []
        by_name[name] = {int(p["ts"]): _value(p, kpi, stat) for p in points if "ts" in p}
    ts = sorted({t for series in by_name.values() for t in series})
    return {"interval": interval, "t": [t * 1000 for t in ts], **{n: [by_name[n].get(t) for t in ts] for n in SERIES}}
