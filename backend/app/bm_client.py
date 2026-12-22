"""Thin, read-only BlazeMeter API v4 client (httpx) with retries, paging and TLS handling."""
import time
from typing import Iterator

import httpx

from .tls import TLS_HINT, make_ssl_context


class BMError(Exception):
    pass


class BlazeMeterClient:
    def __init__(self, base_url: str, ca_bundle: str | None = None, strict_tls: bool = False,
                 transport: httpx.BaseTransport | None = None, backoff: float = 1.5):
        self.base_url = base_url.rstrip("/")
        self.backoff = backoff
        kw = {"transport": transport} if transport else {"verify": make_ssl_context(ca_bundle, strict_tls)}
        self._http = httpx.Client(timeout=60, headers={"Accept": "application/json"}, **kw)
        self._auth: tuple[str, str] | None = None

    # -- credentials
    def set_credentials(self, key: str, secret: str):
        self._auth = (key, secret)

    def clear_credentials(self):
        self._auth = None

    @property
    def configured(self) -> bool:
        return self._auth is not None

    # -- requests
    def get(self, path: str, params: dict | None = None, retries: int = 5, base: str | None = None) -> dict:
        if not self._auth:
            raise BMError("No API credentials configured")
        url = (base.rstrip("/") if base else self.base_url) + path
        for attempt in range(retries):
            try:
                r = self._http.get(url, params=params, auth=self._auth)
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

    def paged(self, path: str, params: dict | None = None, limit: int = 100, base: str | None = None) -> Iterator[dict]:
        skip = 0
        while True:
            data = self.get(path, {**(params or {}), "limit": limit, "skip": skip}, base=base)
            items = data.get("result") or []
            yield from items
            skip += limit
            total = data.get("total")
            if len(items) < limit or (total is not None and skip >= total):
                return

    def user(self) -> dict:
        return self.get("/user").get("result") or {}

    def workspaces(self) -> list[dict]:
        out: list[dict] = []
        try:
            out = list(self.paged("/workspaces", {"sort[]": "name"}))
        except BMError:
            pass
        if not out:  # some tenants require an accountId
            for acc in self.paged("/accounts"):
                out += list(self.paged("/workspaces", {"accountId": acc["id"]}))
        return [{"id": w["id"], "name": w.get("name", str(w["id"]))} for w in out]
