"""A module that cannot load takes only its own routes and the ones registered after it.

/doctor/health is registered before the telemetry and the diagnostics are imported, so it answers when either
of them is broken.
"""

from __future__ import annotations

import pytest

pytest.importorskip("aiohttp")

from tests.doctor_route_harness import DoctorRouteHarness  # noqa: E402

EARLIER = {
    "/debugger/history", "/doctor/chat", "/doctor/secrets/status", "/doctor/statistics",
    "/doctor/feedback/submit", "/doctor/health",
}


@pytest.mark.parametrize(
    "broken, lost",
    [("services.diagnostics", "/doctor/health_check"), ("telemetry", "/doctor/telemetry/status")],
)
def test_health_and_the_earlier_routes_stay_registered(broken, lost):
    with DoctorRouteHarness(broken_modules=(broken,)) as harness:
        paths = {path for _method, path in harness.registered_operations}
        response = harness.request("GET", "/doctor/health")

    assert lost not in paths, "the module was expected to fail to load"
    assert EARLIER <= paths
    assert response.status == 200, response.text
