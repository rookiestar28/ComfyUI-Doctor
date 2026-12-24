"""What is sent to the language model provider, recorded so that a restructuring can be compared with it.

Run on the tree before the change with `A22_PAYLOAD_SNAPSHOT=<file>` to record, and on the tree after it with
`A22_PAYLOAD_BASELINE=<file>` to compare. Without either variable it only checks that every case reaches the
provider. The URL, the header names and the whole JSON body are recorded; header values never are.
"""

from __future__ import annotations

import copy
import json
import os
from pathlib import Path
from types import SimpleNamespace
from typing import Any, Dict

import pytest

pytest.importorskip("aiohttp")

from tests.doctor_route_harness import DoctorRouteHarness  # noqa: E402
from tests.route_contract_support import PROVIDER_BASE_URL  # noqa: E402
from tests.test_a22_route_characterization import _mask_text  # noqa: E402

KEY = "SYNTHETIC-REQUEST-KEY"  # pragma: allowlist secret
LOCAL_BASE_URL = "http://127.0.0.1:11434/v1"
PRIVATE = "C:\\Users\\SYNTHETICUSER\\models\\a.safetensors reported by synthetic.person@example.com"
ERROR = f"RuntimeError: CUDA out of memory while loading {PRIVATE}"
TRACEBACK = f'Traceback (most recent call last):\n  File "{PRIVATE}", line 1\nRuntimeError: boom\n'
NODE = {"node_id": "3", "node_class": "KSampler", "custom_node_path": "C:\\Users\\SYNTHETICUSER\\custom_nodes\\x"}
WORKFLOW = {
    "1": {"class_type": "CheckpointLoaderSimple", "inputs": {"ckpt_name": "a.safetensors"}},
    "2": {"class_type": "CLIPTextEncode", "inputs": {"text": PRIVATE, "clip": ["1", 1]}},
    "3": {"class_type": "KSampler", "inputs": {"model": ["1", 0], "positive": ["2", 0], "steps": 50}},
}
LARGE_WORKFLOW = {
    **WORKFLOW,
    **{str(i): {"class_type": "PreviewImage", "inputs": {"images": ["3", 0], "note": "n" * 200}} for i in range(4, 40)},
}


class _Sampler:
    """A host node class whose required inputs the failed node does not all have."""

    @classmethod
    def INPUT_TYPES(cls):  # noqa: N802 (ComfyUI's name)
        return {"required": {"model": ("MODEL",), "latent_image": ("LATENT",)}}


def _raise(*_args: Any, **_kwargs: Any) -> Any:
    raise ValueError("synthetic")


def _chat(error: Any = ERROR, *, context: Dict[str, Any] | None = None, **fields: Any) -> Dict[str, Any]:
    error_context: Dict[str, Any] = {} if error is None else {"error": error, "node_context": dict(NODE)}
    error_context.update(context or {})
    return {
        "base_url": PROVIDER_BASE_URL, "api_key": KEY, "model": "gpt-test", "stream": False,
        "messages": [{"role": "user", "content": f"Why did this fail? {PRIVATE}"}],
        "error_context": error_context, **fields,
    }


def _analyze(**fields: Any) -> Dict[str, Any]:
    return {"base_url": PROVIDER_BASE_URL, "api_key": KEY, "model": "gpt-test", "error": ERROR, **fields}


def _local(body: Dict[str, Any]) -> Dict[str, Any]:
    return {**body, "base_url": LOCAL_BASE_URL, "api_key": ""}


# (name, path, body, settings, request headers)
def _cases():
    chat, analyze = "/doctor/chat", "/doctor/analyze"
    off = {"composer": False}
    with_workflow = {"traceback": TRACEBACK, "workflow": WORKFLOW}
    yield "explain node, selected", chat, _chat(None, intent="explain_node", selected_nodes=["KSampler"]), {}, {}
    yield "explain node, none selected", chat, _chat(None, intent="explain_node"), {}, {}
    yield "chat without an error", chat, _chat(None), {}, {}
    yield "chat with error", chat, _chat(), {}, {}
    yield "chat with last_error", chat, _chat(None, context={"last_error": ERROR}), {}, {}
    yield "composer on", chat, _chat(context=with_workflow), {"composer": True}, {}
    yield "composer off", chat, _chat(context=with_workflow), off, {}
    yield "composer raising", chat, _chat(context=with_workflow), {"composer": "raises"}, {}
    yield "environment raising", chat, _chat(), {**off, "environment": "raises"}, {}
    yield "environment raising, no error", chat, _chat(None), {"environment": "raises"}, {}
    yield "workflow as object", chat, _chat(context={"workflow": WORKFLOW}), off, {}
    yield "workflow as text", chat, _chat(context={"workflow": json.dumps(WORKFLOW)}), off, {}
    yield "workflow broken", chat, _chat(context={"workflow": "{broken"}), off, {}
    yield "workflow over the limit", chat, _chat(context={"workflow": LARGE_WORKFLOW}), off, {}
    yield "workflow over the limit, no error", chat, _chat(None, context={"workflow": LARGE_WORKFLOW}), {}, {}
    for composer in (True, False):
        yield (f"failed node found, composer {composer}", chat,
               _chat(context={"workflow": WORKFLOW}), {"composer": composer, "registry": True}, {})
        yield (f"failed node not found, composer {composer}", chat,
               _chat(context={"workflow": WORKFLOW, "node_context": {"node_id": "99"}}), {"composer": composer}, {})
    yield "long traceback", chat, _chat(context={"traceback": "t" * 3000}), off, {}
    yield "long error", chat, _chat("e" * 5000), off, {}
    yield "empty error text with a workflow", chat, _chat(None, context={"workflow": "x", "error": "", "last_error": ""}), {}, {}
    yield "many messages", chat, _chat(messages=[
        {"role": "user" if i % 2 == 0 else "assistant", "content": f"message {i} {PRIVATE}"} for i in range(15)
    ]), {}, {}
    yield "budget off", chat, _chat(context=with_workflow), {"budget": False}, {}
    yield "budget trimming", chat, _chat(context={"traceback": "frame\n" * 2000, "workflow": LARGE_WORKFLOW}), {
        "budget": "tight"}, {}
    yield "budget raising", chat, _chat(context=with_workflow), {"budget": "raises"}, {}
    yield "unknown language", chat, _chat(language="xx"), off, {"Accept-Language": "ja"}
    yield "stream", chat, _chat(context=with_workflow, stream=True), {}, {}
    for privacy in ("none", "basic", "strict"):
        yield f"privacy {privacy}, remote", chat, _chat(context=with_workflow, privacy_mode=privacy), off, {}
        yield f"privacy {privacy}, local", chat, _local(_chat(context=with_workflow, privacy_mode=privacy)), off, {}
    for composer in (True, False, "raises"):
        yield f"analyze, composer {composer}", analyze, _analyze(), {"composer": composer}, {}
        yield (f"analyze with context, composer {composer}", analyze,
               _analyze(node_context=dict(NODE), workflow=WORKFLOW), {"composer": composer}, {})
    yield "analyze, long error", analyze, _analyze(error="e" * 9000), off, {}
    yield "analyze, environment raising", analyze, _analyze(), {**off, "environment": "raises"}, {}
    yield "analyze, language", analyze, _analyze(language="ja"), off, {}


def _arrange(harness: DoctorRouteHarness, patch: pytest.MonkeyPatch, settings: Dict[str, Any]) -> None:
    config = harness.module("config").CONFIG
    route_modules = [harness.module("api_handlers.chat_routes"), harness.module("api_handlers.llm_routes")]

    # The ring buffer holds whatever the process printed; the prompt quotes it.
    buffer = harness.module("services.log_ring_buffer").get_ring_buffer()
    patch.setattr(buffer, "get_recent", lambda *_a, **_k: ["synthetic execution log line"])

    composer = settings.get("composer", True)
    patch.setattr(config, "r14_use_prompt_composer", bool(composer))
    if composer == "raises":
        for module in route_modules:
            patch.setattr(module, "get_prompt_composer", lambda: SimpleNamespace(compose=_raise))

    if settings.get("environment") == "raises":
        for module in route_modules:
            patch.setattr(module, "get_system_environment", _raise)

    budget = settings.get("budget", True)
    patch.setattr(config, "r12_enabled_remote", bool(budget))
    if budget == "tight":
        patch.setattr(config, "r12_soft_max_tokens_remote", 150)
        patch.setattr(config, "r12_hard_max_tokens_remote", 200)
    if budget == "raises":
        patch.setattr(harness.module("services.token_budget").TokenBudgetService, "apply_token_budget", _raise)

    if settings.get("registry"):
        patch.setattr(
            harness.module("services.diagnostics.known_nodes"), "host_node_registry",
            lambda: {"KSampler": _Sampler},
        )


def _masked(value: Any, harness: DoctorRouteHarness) -> Any:
    if isinstance(value, dict):
        return {key: _masked(item, harness) for key, item in value.items()}
    if isinstance(value, list):
        return [_masked(item, harness) for item in value]
    return _mask_text(value, harness) if isinstance(value, str) else value


@pytest.fixture(scope="module")
def taken() -> Dict[str, Any]:
    result: Dict[str, Any] = {}
    with DoctorRouteHarness() as harness:
        # More cases than the default rate limit allows in a minute.
        harness.module("session_manager").SessionManager.configure_limits(core_rate_limit=100_000)
        for name, path, body, settings, headers in _cases():
            assert name not in result, f"two cases are named {name}"
            with pytest.MonkeyPatch.context() as patch:
                _arrange(harness, patch, settings)
                harness.captured.clear()
                response = harness.request("POST", path, json=copy.deepcopy(body), headers=headers)
                result[name] = {
                    "status": response.status,
                    "captured": [
                        {
                            "via": request.via,
                            "url": _mask_text(request.url, harness),
                            "header_names": sorted(request.headers),
                            "json": _masked(copy.deepcopy(dict(request.json or {})), harness),
                        }
                        for request in harness.captured
                    ],
                }
    return result


def test_every_case_reaches_the_provider(taken):
    assert [name for name, record in taken.items() if record["status"] != 200 or len(record["captured"]) != 1] == []
    if os.environ.get("A22_PAYLOAD_SNAPSHOT"):
        Path(os.environ["A22_PAYLOAD_SNAPSHOT"]).write_text(
            json.dumps(taken, indent=1, sort_keys=True, ensure_ascii=False), encoding="utf-8"
        )


@pytest.mark.skipif(not os.environ.get("A22_PAYLOAD_BASELINE"), reason="no baseline to compare with")
def test_what_is_sent_equals_the_baseline(taken):
    baseline = json.loads(Path(os.environ["A22_PAYLOAD_BASELINE"]).read_text(encoding="utf-8"))
    current = json.loads(json.dumps(taken))

    assert sorted(current) == sorted(baseline)
    assert [name for name in baseline if baseline[name] != current[name]] == []
