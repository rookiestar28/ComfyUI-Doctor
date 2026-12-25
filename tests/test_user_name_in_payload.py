"""The Windows user name of a path reaches neither the AI provider nor a community feedback preview.

A workflow, a node context and a Python error text reach the prompt with doubled backslashes, so each case below
sends the same synthetic path through all three.
"""

from __future__ import annotations

import json

import pytest

pytest.importorskip("aiohttp")

from services.community_feedback import GitHubFeedbackConfig, build_feedback_preview  # noqa: E402
from tests.doctor_route_harness import DoctorRouteHarness  # noqa: E402
from tests.route_contract_support import PROVIDER_BASE_URL  # noqa: E402

KEY = "SYNTHETIC-REQUEST-KEY"  # pragma: allowlist secret
# Rare words and letters: the prompt itself must not hold them by chance.
NAMES = {"ascii": "SYNTHETICUSER", "spaced": "Zyxqua Vorpelin", "non-ascii": "龘靐齉齾"}


def _values(name: str) -> dict:
    path = f"D:\\Users\\{name}\\models\\kept.safetensors"
    error = f"RuntimeError: cannot load {FileNotFoundError(2, 'No such file or directory', path)}"
    return {
        "error": error,
        "traceback": f'Traceback (most recent call last):\n  File "{path}", line 1\n{error}\n',
        "node_context": {"node_id": "3", "node_class": "KSampler", "custom_node_path": path},
        "workflow": {"2": {"class_type": "CLIPTextEncode", "inputs": {"text": path, "options": json.dumps([path])}}},
    }


def _assert_name_is_gone(name: str, text: str) -> None:
    lowered = text.lower()
    for word in name.split():
        assert word.lower() not in lowered
    for letter in name:
        if ord(letter) > 0x7F:
            assert letter not in text and f"u{ord(letter):04x}" not in lowered


@pytest.fixture(scope="module")
def harness():
    with DoctorRouteHarness() as active:
        yield active


@pytest.mark.parametrize("name", NAMES)
@pytest.mark.parametrize("route", ["chat-stream", "chat-non-stream", "analyze"])
def test_no_request_to_the_provider_holds_the_user_name(harness, monkeypatch, route, name):
    # Without PromptComposer the prompt quotes the values as they arrived.
    monkeypatch.setattr(harness.module("config").CONFIG, "r14_use_prompt_composer", False)
    harness.captured.clear()
    values = _values(NAMES[name])
    body = {"base_url": PROVIDER_BASE_URL, "api_key": KEY, "model": "gpt-test"}
    if route == "analyze":
        path = "/doctor/analyze"
        body |= {key: values[key] for key in ("error", "node_context", "workflow")}
    else:
        path = "/doctor/chat"
        context = {**values, "workflow": json.dumps(values["workflow"])}
        body |= {"messages": [{"role": "user", "content": values["error"]}], "error_context": context}
        body["stream"] = route == "chat-stream"

    response = harness.request("POST", path, json=body)

    assert response.status == 200, response.text
    sent = json.dumps([dict(request.json or {}) for request in harness.captured], ensure_ascii=False)
    assert "cannot load" in sent and "kept.safetensors" in sent, "the error and its path were expected"
    assert "<USER_PATH>" in sent
    _assert_name_is_gone(NAMES[name], sent)


@pytest.mark.parametrize("name", NAMES)
def test_a_feedback_preview_does_not_hold_the_user_name(name):
    values = _values(NAMES[name])
    payload = {
        "pattern_candidate": {
            "id": "community_missing_file", "regex": r"FileNotFoundError: .+", "category": "workflow",
            "notes": json.dumps(values["node_context"]),
        },
        "suggestion_candidate": {"language": "en", "message": values["error"]},
        "error_context": {
            "last_error": values["traceback"], "error_summary": values["error"],
            "node_context": values["node_context"],
        },
    }

    preview = build_feedback_preview(payload, github_config=GitHubFeedbackConfig(token="", repo="example/example"))

    shown = json.dumps(preview["preview"], ensure_ascii=False)
    assert "<USER_PATH>" in shown and "kept.safetensors" in shown
    _assert_name_is_gone(NAMES[name], shown)
