"""The route harness fakes take effect in the modules that hold the handlers now.

A fake left on a module nobody reads would let a route test pass for the wrong reason.
"""

from __future__ import annotations

import pytest

pytest.importorskip("aiohttp")

from tests.doctor_route_harness import DoctorRouteHarness  # noqa: E402
from tests.route_contract_support import PROVIDER_BASE_URL  # noqa: E402

PROVIDER = {"base_url": PROVIDER_BASE_URL, "api_key": "SYNTHETIC-REQUEST-KEY", "model": "gpt-test"}  # pragma: allowlist secret
CHAT = {**PROVIDER, "messages": [{"role": "user", "content": "hi"}]}


@pytest.fixture(scope="module")
def harness():
    with DoctorRouteHarness() as active:
        yield active


@pytest.mark.parametrize("module", ["api_handlers.llm_routes", "api_handlers.chat_routes"])
def test_the_route_module_reads_the_fakes(harness, module):
    reader = harness.module(module)

    assert reader.llm_request_with_retry.__name__ == "fake_llm_request_with_retry"
    assert reader.get_system_environment.__name__ == "fake_system_environment"


@pytest.mark.parametrize(
    "path, body",
    [
        ("/doctor/analyze", {**PROVIDER, "error": "synthetic error"}),
        ("/doctor/chat", {**CHAT, "stream": False}),
        ("/doctor/chat", {**CHAT, "stream": True}),
    ],
)
def test_the_provider_request_goes_through_the_fake(harness, path, body):
    harness.captured.clear()

    response = harness.request("POST", path, json=body)

    assert response.status == 200, response.text
    assert [captured.via for captured in harness.captured] == ["llm_request_with_retry"]


def test_a_patch_point_that_no_module_reads_is_refused(harness):
    with pytest.raises(AssertionError, match="stale"):
        harness._replace("api_routes", "llm_request_with_retry", None)
