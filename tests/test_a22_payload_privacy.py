"""Private values never reach the provider, and request objects do not print the key.

The error analysis prompt quotes the error and the traceback before they are sanitized, and /doctor/analyze never
sanitizes the workflow on its own: the pass over the whole payload, just before it is sent, is what covers them.
There is one such call for the chat stream, one for the chat without streaming and one for the analysis.
"""

from __future__ import annotations

import json

import pytest

pytest.importorskip("aiohttp")

from tests.doctor_route_harness import DoctorRouteHarness  # noqa: E402
from tests.route_contract_support import PROVIDER_BASE_URL  # noqa: E402

KEY = "SYNTHETIC-REQUEST-KEY"  # pragma: allowlist secret
PRIVATE = "C:\\Users\\SYNTHETICUSER\\model.safetensors synthetic.person@example.com"
ERROR = f"RuntimeError: cannot load {PRIVATE}"
TRACEBACK = f"Traceback (most recent call last):\nOSError: {PRIVATE}\n"
PROVIDER = {"base_url": PROVIDER_BASE_URL, "api_key": KEY, "model": "gpt-test"}
CHAT = {
    **PROVIDER, "messages": [{"role": "user", "content": "Why?"}],
    "error_context": {"error": ERROR, "traceback": TRACEBACK},
}
# The analysis takes no traceback; the address in the workflow is covered by the final pass alone.
ANALYZE = {
    **PROVIDER, "error": ERROR,
    "workflow": {"2": {"class_type": "CLIPTextEncode", "inputs": {"text": "ask synthetic.person@example.com"}}},
}


@pytest.fixture(scope="module")
def harness():
    with DoctorRouteHarness() as active:
        yield active


@pytest.mark.parametrize(
    "path, body",
    [
        ("/doctor/chat", {**CHAT, "stream": True}),
        ("/doctor/chat", {**CHAT, "stream": False}),
        ("/doctor/analyze", ANALYZE),
    ],
    ids=["chat-stream", "chat-non-stream", "analyze"],
)
def test_the_payload_holds_nothing_private(harness, monkeypatch, path, body):
    # Without PromptComposer the prompt quotes the values as they arrived.
    monkeypatch.setattr(harness.module("config").CONFIG, "r14_use_prompt_composer", False)
    harness.captured.clear()

    response = harness.request("POST", path, json=body)

    assert response.status == 200, response.text
    sent = json.dumps([dict(request.json or {}) for request in harness.captured])
    assert "cannot load" in sent, "the error was expected in the payload"
    assert "SYNTHETICUSER" not in sent
    assert "synthetic.person@example.com" not in sent


def test_the_request_objects_do_not_print_the_key(harness):
    chat = harness.module("api_handlers.chat_routes")
    analyze = harness.module("api_handlers.llm_routes")
    common = harness.module("api_handlers.common")
    objects = [
        chat._read_chat_request({"api_key": KEY}),
        analyze._read_analyze_request({"api_key": KEY}),
        common.LLMTarget(destination=None, base_url="u", api_key=KEY, is_local=False),
    ]

    for value in objects:
        assert KEY not in repr(value), type(value).__name__
