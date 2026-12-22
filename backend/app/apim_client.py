"""Thin, read-only client for BlazeMeter API Monitoring (the Runscope API). Bearer-token auth, retries, TLS handling."""
import time

import httpx

from .bm_client import BMError
from .tls import TLS_HINT, make_ssl_context


def _ts(v) -> float:
    """Timestamps arrive as epoch seconds, sometimes as strings ("1749641230.601081")."""
    try:
        return float(v)
    except (TypeError, ValueError):
        return 0.0


def result_status(raw) -> str:
    r = str(raw or "").lower()
    if r in ("pass", "passed", "success", "succeeded"):
        return "passed"
    if r in ("fail", "failed", "failure", "error"):
        return "failed"
    return "other"


class ApimClient:
    def __init__(self, base_url: str, ca_bundle: str | None = None, strict_tls: bool = False,
                 transport: httpx.BaseTransport | None = None, backoff: float = 1.5):
        self.base_url = base_url.rstrip("/")
        self.backoff = backoff
        kw = {"transport": transport} if transport else {"verify": make_ssl_context(ca_bundle, strict_tls)}
        self._http = httpx.Client(timeout=60, headers={"Accept": "application/json"}, **kw)
        self._token: str | None = None

    def set_token(self, token: str):
        self._token = token

    def clear_token(self):
        self._token = None

    @property
    def configured(self) -> bool:
        return bool(self._token)

    def get(self, path: str, params: dict | None = None, retries: int = 4) -> dict:
        if not self._token:
            raise BMError("No API Monitoring access token configured")
        for attempt in range(retries):
            try:
                r = self._http.get(self.base_url + path, params=params, headers={"Authorization": f"Bearer {self._token}"})
            except httpx.ConnectError as e:
                if "CERTIFICATE_VERIFY_FAILED" in str(e):
                    raise BMError(f"Network error on {path}: {e}. {TLS_HINT}") from e
                if attempt < retries - 1:
                    time.sleep(self.backoff * (attempt + 1))
                    continue
                raise BMError(f"Network error on {path}: {e}") from e
            except httpx.HTTPError as e:
                if attempt < retries - 1:
                    time.sleep(self.backoff * (attempt + 1))
                    continue
                raise BMError(f"Network error on {path}: {e}") from e
            if r.status_code in (429, 500, 502, 503, 504) and attempt < retries - 1:
                time.sleep(self.backoff * (attempt + 1))
                continue
            if r.status_code >= 400:
                raise BMError(f"HTTP {r.status_code} on {path}: {r.text[:300]}")
            return r.json()
        raise BMError(f"Too many retries on {path}")

    def buckets(self) -> list[dict]:
        return self.get("/buckets").get("data") or []

    def tests(self, bucket_key: str, page: int = 200) -> list[dict]:
        out: list[dict] = []
        offset = 0
        while True:
            rows = self.get(f"/buckets/{bucket_key}/tests", {"count": page, "limit": page, "offset": offset}).get("data") or []
            out += rows
            if len(rows) < page:
                return out
            offset += page

    def results(self, bucket_key: str, test_id: str, count: int) -> list[dict]:
        return self.get(f"/buckets/{bucket_key}/tests/{test_id}/results", {"count": count}).get("data") or []
