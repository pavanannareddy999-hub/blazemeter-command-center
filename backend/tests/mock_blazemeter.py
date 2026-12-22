"""A tiny in-memory BlazeMeter v4 API, served through httpx.MockTransport. Deterministic so tests can assert exact counts."""
import json
import time

import httpx

NOW = time.time()
H = 3600


def page(items, params):
    limit, skip = int(params.get("limit", 10)), int(params.get("skip", 0))
    return {"limit": limit, "skip": skip, "total": len(items), "result": items[skip: skip + limit], "error": None}


class MockBlazeMeter:
    def __init__(self):
        self.calls: list[str] = []
        self.tags = [{"id": 11, "label": "regression"}, {"id": 12, "label": "smoke"}, {"id": 13, "label": "nightly"}]
        self.projects = [{"id": 1, "name": "Payments"}, {"id": 2, "name": "Portal"}, {"id": 3, "name": "Payments"}]  # 1 & 3 share a name
        self.tests = [
            {"id": 10, "name": "Send Money", "projectId": 1, "tags": [{"id": 11, "label": "regression"}], "executions": [{"scenario": "send-web"}, {"scenario": "send-api"}]},
            {"id": 11, "name": "Login", "projectId": 1, "tags": [{"id": 12, "label": "smoke"}], "executions": [{"scenario": "login"}]},
            {"id": 20, "name": "Checkout", "projectId": 2, "executions": [{"scenario": "checkout"}]},  # no 'tags' key -> needs /tests/20
            {"id": 30, "name": "Misc", "projectId": 3, "tags": [], "executions": [{"scenario": "misc"}]},
        ]
        self.test_detail_tags = {20: [{"id": 13, "label": "nightly"}, {"id": 11, "label": "regression"}]}
        self.masters: list[dict] = []
        n = 5000

        def add(pid, tid, count, passed_pattern, locs, scen, running_last=False):
            nonlocal n
            for i in range(count):
                n += 1
                ended = 0 if (running_last and i == count - 1) else NOW - (n - 5000) * 6 * H + 1800
                self.masters.append({"id": n, "name": f"run {n}", "testId": tid, "projectId": pid, "created": NOW - (n - 5000) * 6 * H,
                                     "ended": ended, "passed": passed_pattern[i % len(passed_pattern)], "locations": locs, "maxUsers": 100,
                                     "scenariosMapping": [{"id": k, "name": s} for k, s in enumerate(scen)]})

        add(1, 10, 6, [True, True, False], ["us-east-1", "eu-west-1"], ["send-web", "send-api"])  # 4 pass, 2 fail
        add(1, 11, 4, [True], ["us-east-1"], ["login"])
        add(2, 20, 5, [True, True, False, True, True], ["eu-west-1"], ["checkout"], running_last=True)
        add(3, 30, 2, [True], ["us-east-1"], ["misc"])
        n += 1  # a run older than any sensible history window
        self.masters.append({"id": n, "name": "ancient", "testId": 10, "projectId": 1, "created": NOW - 400 * 86400, "ended": NOW - 400 * 86400 + 600,
                             "passed": True, "locations": [], "scenariosMapping": []})
        self.masters.sort(key=lambda m: -m["created"])
        self.fail_with: dict[str, tuple[int, str]] = {}  # path substring -> (status, body)
        self.ignore_filters = False  # True: behave like a server that ignores type= / platform= (must not relabel performance data)
        self.functional_tests = [{"id": 40, "name": "Login GUI", "projectId": 1, "tags": [], "configuration": {"type": "functionalGui"}}]
        self.functional_masters = [
            {"id": 7001 + i, "name": f"gui {i}", "testId": 40, "projectId": 1, "created": NOW - (i + 1) * 5 * H, "ended": NOW - (i + 1) * 5 * H + 300,
             "passed": p, "executionMode": "functional", "locations": [], "scenariosMapping": []}
            for i, p in enumerate([True, False, True])]
        self.services = [{"id": 1600 + i, "name": f"Mock {i}", "description": "d", "created": NOW - (40 - i) * 86400, "updated": NOW - i * 86400,
                          "createdBy": "a@x.com", "updatedBy": "b@x.com"} for i in range(3)]
        self.buckets = [{"key": "bk1", "name": "Payments APIs", "team": {"name": "Pay Team", "uuid": "u1"}, "default": False}]
        self.apim_tests = {"bk1": [{"id": "t-1", "name": "Create transfer", "description": None}, {"id": "t-2", "name": "FX rates"}]}
        self.apim_results = {
            "t-1": [{"test_run_id": f"r1-{i}", "started_at": str(NOW - i * H), "finished_at": NOW - i * H + 2.5, "result": "pass" if i != 1 else "fail",
                     "assertions_defined": 5, "assertions_passed": 5 if i != 1 else 4, "assertions_failed": 0 if i != 1 else 1,
                     "requests_executed": 3, "region": "us-east", "environment_name": "Production"} for i in range(4)],
            "t-2": [{"test_run_id": "r2-0", "started_at": NOW - 2 * H, "finished_at": NOW - 2 * H + 1, "result": "failed", "assertions_defined": 2,
                     "assertions_passed": 0, "assertions_failed": 2, "requests_executed": 1, "region": "eu-west"}]}

    # ---------------------------------------------------------------------------------------------
    def __call__(self, request: httpx.Request) -> httpx.Response:
        path = request.url.path.replace("/api/v4", "")
        params = dict(request.url.params)
        host = request.url.host
        self.calls.append(f"{host}{path}" if host != "a.blazemeter.com" and host != "mock" else path)
        if host == "api.runscope.com":
            return self.apim(request, path, params)
        if host == "mock.blazemeter.com":
            return self.sv(request, path, params)
        for sub, (code, body) in self.fail_with.items():
            if sub in path:
                return httpx.Response(code, text=body)
        if not request.headers.get("authorization", "").startswith("Basic "):
            return httpx.Response(401, json={"error": "unauthorized"})
        j = lambda o, code=200: httpx.Response(code, json=o)  # noqa: E731
        if path == "/user":
            return j({"result": {"displayName": "Mock User"}})
        if path == "/workspaces":
            return j(page([{"id": 7, "name": "Perf Workspace"}], params))
        if path == "/projects":
            return j(page(self.projects, params))
        if path == "/workspaces/7/tags":
            return j(page(self.tags, params))
        if path == "/tests":
            pid = int(params["projectId"])
            if params.get("type") and not self.ignore_filters:
                return j(page([t for t in self.functional_tests if t["projectId"] == pid and t["configuration"]["type"] == params["type"]], params))
            return j(page([t for t in self.tests if t["projectId"] == pid], params))
        if path.startswith("/tests/"):
            tid = int(path.rsplit("/", 1)[1])
            return j({"result": {"id": tid, "tags": self.test_detail_tags.get(tid, [])}})
        if path == "/masters":
            pid = int(params["projectId"])
            if params.get("platform") == "functional" and not self.ignore_filters:
                return j(page([m for m in self.functional_masters if m["projectId"] == pid], params))
            return j(page([m for m in self.masters if m["projectId"] == pid], params))
        if path.endswith("/reports/main/summary"):
            rid = int(path.split("/")[2])
            s = {"hits": 1000 + rid, "failed": 20, "avg": 400, "min": 10, "max": 5000, "maxUsers": 100, "avgThroughput": 5.5, "duration": 1800}
            if rid % 2:  # odd runs carry percentiles, even runs do not -> aggregate-report fallback
                s.update({"tp90": 1000, "tp95": 1500, "tp99": 2500})
            return j({"result": {"summary": [s]}})
        if path.endswith("/reports/aggregatereport/data"):
            return j({"result": [
                {"labelName": "GET /a", "samples": 800, "avgResponseTime": 300, "90line": 900, "95line": 1200, "99line": 2000,
                 "minResponseTime": 10, "maxResponseTime": 4000, "errorsCount": 8, "avgThroughput": 3.0, "medianResponseTime": 250},
                {"labelName": "POST /b", "samples": 200, "avgResponseTime": 700, "90line": 1900, "95line": 2600, "99line": 3900,
                 "minResponseTime": 20, "maxResponseTime": 6000, "errorsCount": 12, "avgThroughput": 1.0, "medianResponseTime": 600},
                {"labelName": "ALL", "samples": 1000, "avgResponseTime": 380, "90line": 1500, "95line": 1900, "99line": 3000,
                 "minResponseTime": 10, "maxResponseTime": 6000, "errorsCount": 20, "avgThroughput": 4.0}]})
        if path.endswith("/reports/errorsreport/data"):
            return j({"result": [
                {"labelName": "GET /a", "errors": [{"errorMessage": "Connection timed out", "errorCode": "504", "count": 5}]},
                {"labelName": "POST /b", "errorMessage": "500 Internal Server Error", "responseCode": "500", "count": 7}]})
        return j({"error": "not found: " + path}, 404)


    # ------------------------------------------------------------------------------- other products
    def sv(self, request, path, params):
        for sub, (code, body) in self.fail_with.items():
            if sub in path:
                return httpx.Response(code, text=body)
        if not request.headers.get("authorization", "").startswith("Basic "):
            return httpx.Response(401, json={"error": "unauthorized"})
        if path == "/api/v1/workspaces/7/service-mocks":
            return httpx.Response(200, json=page(self.services, params))
        return httpx.Response(404, json={"error": "nf"})

    def apim(self, request, path, params):
        for sub, (code, body) in self.fail_with.items():
            if sub in path:
                return httpx.Response(code, text=body)
        if request.headers.get("authorization") != "Bearer good-token":
            return httpx.Response(401, json={"error": "bad token"})
        if path == "/buckets":
            return httpx.Response(200, json={"data": self.buckets, "meta": {"status": "success"}})
        parts = path.strip("/").split("/")
        if len(parts) == 3 and parts[2] == "tests":
            return httpx.Response(200, json={"data": self.apim_tests.get(parts[1], []), "meta": {"status": "success"}})
        if len(parts) == 5 and parts[4] == "results":
            return httpx.Response(200, json={"data": self.apim_results.get(parts[3], []), "meta": {"status": "success"}})
        return httpx.Response(404, json={"error": "nf"})
