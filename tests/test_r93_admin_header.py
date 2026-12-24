"""The header the sidebar sends is accepted by the real handlers of all nine operations."""

from __future__ import annotations

from typing import Iterator

import pytest

pytest.importorskip("aiohttp")

from tests.doctor_route_harness import DoctorRouteHarness  # noqa: E402
from tests.route_contract_support import ROUTE_REQUESTS  # noqa: E402

TOKEN = "R93-SYNTHETIC-ADMIN-TOKEN"  # pragma: allowlist secret
REQUIRED = {"DOCTOR_ADMIN_TOKEN": TOKEN, "DOCTOR_REQUIRE_ADMIN_TOKEN": "1"}
OPERATIONS = [
    ("POST", "/doctor/mark_resolved"),
    ("POST", "/doctor/statistics/reset"),
    ("POST", "/doctor/health_ack"),
    ("POST", "/doctor/telemetry/toggle"),
    ("POST", "/doctor/telemetry/clear"),
    ("POST", "/doctor/feedback/submit"),
    ("GET", "/doctor/secrets/status"),
    ("PUT", "/doctor/secrets"),
    ("DELETE", "/doctor/secrets/{provider}"),
]


@pytest.fixture(scope="module")
def harness() -> Iterator[DoctorRouteHarness]:
    with DoctorRouteHarness() as active:
        yield active


@pytest.mark.parametrize("operation", OPERATIONS, ids=[f"{method} {path}" for method, path in OPERATIONS])
def test_the_header_alone_authorizes_the_operation(harness, operation):
    method = operation[0]
    path, body = ROUTE_REQUESTS[operation]

    async def scenario(client):
        refused = await client.request(method, path, json=body)
        accepted = await client.request(method, path, json=body, headers={"X-Doctor-Admin-Token": TOKEN})
        return refused.status, accepted.status

    with harness.patched_env(**REQUIRED):
        refused, accepted = harness.run(scenario)

    assert refused == 401
    assert accepted not in (401, 403)
