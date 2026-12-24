"""Admin authorization of the routes that change state, checked on the running routes.

`POST /debugger/clear_history` obeys the same rules as `/doctor/statistics/reset`. Every other write route is
either guarded or listed below with the reason it is open, so a new or forgotten route fails here.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Dict, Iterator, Optional, Set

import pytest

pytest.importorskip("aiohttp")

from tests.doctor_route_harness import DoctorRouteHarness  # noqa: E402
from tests.route_contract_support import ROUTE_REQUESTS, Operation, history_size, seed_history  # noqa: E402

PROJECT_ROOT = Path(__file__).resolve().parent.parent
CLEAR = "/debugger/clear_history"
TOKEN = "S38-SYNTHETIC-ADMIN-TOKEN"  # pragma: allowlist secret
TOKEN_HEADER = {"X-Doctor-Admin-Token": TOKEN}
REQUIRED = {"DOCTOR_ADMIN_TOKEN": TOKEN, "DOCTOR_REQUIRE_ADMIN_TOKEN": "1"}

#: Write routes that run without the admin token, each with the reason. A route that is not guarded and not
#: listed, or listed and guarded, fails the class test.
OPEN_WRITE_ROUTES: Dict[Operation, str] = {
    ("POST", "/debugger/set_language"): "changes the process language in memory only; the sidebar calls it on load",
    ("POST", "/doctor/analyze"): "user function; operator-approved destinations only, rate limited",
    ("POST", "/doctor/chat"): "user function; operator-approved destinations only, rate limited",
    ("POST", "/doctor/verify_key"): "user function; operator-approved destinations only, light rate limit",
    ("POST", "/doctor/list_models"): "user function; operator-approved destinations only, light rate limit",
    ("POST", "/doctor/feedback/preview"): "read-only; the submit route is guarded",
    ("POST", "/doctor/health_check"): "user function; stores one report in a bounded store, one run at a time",
    ("POST", "/doctor/telemetry/track"): "same-origin and field checks; stores nothing unless telemetry is on",
}


@pytest.fixture(scope="module")
def harness() -> Iterator[DoctorRouteHarness]:
    with DoctorRouteHarness() as active:
        yield active


@pytest.fixture
def seeded(harness) -> DoctorRouteHarness:
    harness.module("logger").clear_analysis_history()
    seed_history(harness)
    assert history_size(harness) == 1
    return harness


def _raw_post(harness: DoctorRouteHarness, body: bytes, headers: Optional[Dict[str, str]] = None):
    async def scenario(client):
        response = await client.post(
            CLEAR, data=body, headers={"Content-Type": "application/json", **(headers or {})}
        )
        return response.status, await response.text()

    return harness.run(scenario)


@pytest.mark.parametrize("headers", [None, {"X-Doctor-Admin-Token": "wrong"}])
def test_clear_history_refuses_without_the_token_and_keeps_the_history(seeded, headers):
    with seeded.patched_env(**REQUIRED):
        response = seeded.request("POST", CLEAR, headers=headers)
    assert (response.status, history_size(seeded)) == (401, 1)
    assert response.json()["error"] == "unauthorized"


@pytest.mark.parametrize("kwargs", [{"headers": TOKEN_HEADER}, {"json": {"admin_token": TOKEN}}])
def test_clear_history_accepts_the_token_from_header_or_body(seeded, kwargs):
    with seeded.patched_env(**REQUIRED):
        response = seeded.request("POST", CLEAR, **kwargs)
    assert (response.status, response.json()) == (200, {"success": True})
    assert history_size(seeded) == 0


def test_clear_history_stays_open_to_a_loopback_caller_without_a_configured_token(seeded):
    response = seeded.request("POST", CLEAR)
    assert (response.status, response.json()) == (200, {"success": True})
    assert history_size(seeded) == 0


def test_clear_history_refuses_a_remote_caller_without_a_configured_token(seeded, monkeypatch):
    # The harness connects over loopback, so the caller is made remote at the guard of the synthetic package.
    monkeypatch.setattr(seeded.module("services.admin_guard"), "is_loopback_request", lambda request: False)
    response = seeded.request("POST", CLEAR)
    assert (response.status, history_size(seeded)) == (403, 1)
    assert response.json()["error"] == "remote_admin_denied"


@pytest.mark.parametrize("body", [b"{not json", b"[1]", b'"text"'])
def test_a_broken_or_non_object_body_is_decided_by_the_guard(seeded, body):
    with seeded.patched_env(**REQUIRED):
        refused_status, _ = _raw_post(seeded, body)
        assert refused_status == 401
        assert history_size(seeded) == 1
        allowed_status, _ = _raw_post(seeded, body, TOKEN_HEADER)
    assert allowed_status == 200
    assert history_size(seeded) == 0


def test_the_request_table_covers_exactly_the_registered_routes(harness):
    assert set(ROUTE_REQUESTS) == set(harness.registered_operations)


def _openapi_admin_operations() -> Set[Operation]:
    spec = json.loads((PROJECT_ROOT / "docs" / "openapi.json").read_text(encoding="utf-8"))
    return {
        (method.upper(), path)
        for path, operations in spec["paths"].items()
        for method, operation in operations.items()
        if isinstance(operation, dict) and {"AdminTokenAuth": []} in operation.get("security", [])
    }


def _guarded_operations(harness: DoctorRouteHarness) -> Set[Operation]:
    guarded = set()
    with harness.patched_env(**REQUIRED):
        for operation in harness.registered_operations:
            path, body = ROUTE_REQUESTS[operation]
            response = harness.request(operation[0], path, json=body)
            # IMPORTANT: 401 alone is not the guard. analyze and chat answer 401 `missing_api_key`.
            if response.status == 401 and response.json().get("error") == "unauthorized":
                guarded.add(operation)
    return guarded


def test_every_write_route_is_guarded_or_listed_and_openapi_agrees(harness):
    guarded = _guarded_operations(harness)
    open_writes = {op for op in harness.registered_operations if op[0] != "GET"} - guarded

    assert sorted(open_writes) == sorted(OPEN_WRITE_ROUTES)
    assert sorted(guarded) == sorted(_openapi_admin_operations())
    assert all(reason.strip() for reason in OPEN_WRITE_ROUTES.values())
