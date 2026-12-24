"""Each step of the chat and analyze handlers, called without HTTP, and the order the handlers run them in."""

from __future__ import annotations

import asyncio
import json
from types import SimpleNamespace

import pytest

pytest.importorskip("aiohttp")

from aiohttp import web  # noqa: E402

from tests.doctor_route_harness import DoctorRouteHarness  # noqa: E402
from tests.route_contract_support import PROVIDER_BASE_URL  # noqa: E402

KEY = "SYNTHETIC-REQUEST-KEY"  # pragma: allowlist secret


@pytest.fixture(scope="module")
def harness():
    with DoctorRouteHarness() as active:
        yield active


@pytest.fixture
def chat(harness):
    return harness.module("api_handlers.chat_routes")


@pytest.fixture
def llm(harness):
    return harness.module("api_handlers.llm_routes")


@pytest.fixture
def common(harness):
    return harness.module("api_handlers.common")


class Sanitizer:
    def sanitize(self, text):
        return SimpleNamespace(
            sanitized_text=text.replace("SECRET", "<removed>"), pii_found="SECRET" in text, replacements={"secret": 1}
        )

    def sanitize_dict(self, data, keys_to_sanitize):
        return {key: self.sanitize(value).sanitized_text if isinstance(value, str) else value for key, value in data.items()}


class Recorder:
    """A response that keeps the server-sent events written to it."""

    def __init__(self):
        self.written = b""

    async def write(self, data):
        self.written += data

    def events(self):
        return [json.loads(line[len("data: "):]) for line in self.written.decode().splitlines() if line.startswith("data: ")]


class Adapter:
    """One provider line per JSON object; `[DONE]` ends the stream."""

    def parse_stream_line(self, line):
        if line == "[DONE]":
            return SimpleNamespace(done=True, skip=False, delta="")
        return SimpleNamespace(done=False, skip=False, delta=json.loads(line)["d"])


def provider_stream(*chunks):
    async def iter_chunked(_size):
        for chunk in chunks:
            yield chunk

    return SimpleNamespace(content=SimpleNamespace(iter_chunked=iter_chunked))


# ------------------------------------------------------------------ request, destination and key
def test_read_chat_request_fills_the_defaults(chat):
    read = chat._read_chat_request({})

    assert (read.messages, read.model, read.language, read.stream, read.intent, read.privacy_mode) == (
        [], "gpt-4o", "en", True, "chat", "basic"
    )


def test_read_analyze_request_fills_the_defaults(llm):
    read = llm._read_analyze_request({})

    assert (read.error_text, read.node_context, read.model, read.privacy_mode) == (None, {}, "gpt-4o", "basic")


def test_resolve_target_refuses_a_destination_that_is_not_approved(common):
    target, refusal = common._resolve_target(web, "/doctor/chat", "http://169.254.169.254/v1", "", KEY, "Chat")

    assert target is None
    assert refusal.status == 403


def test_resolve_target_returns_the_canonical_destination_and_the_key(common):
    target, refusal = common._resolve_target(web, "/doctor/chat", PROVIDER_BASE_URL, "", KEY, "Chat")

    assert refusal is None
    assert (target.base_url, target.api_key, target.is_local) == (PROVIDER_BASE_URL, KEY, False)


def test_resolve_target_refuses_a_remote_destination_without_a_key(common):
    target, refusal = common._resolve_target(web, "/doctor/chat", PROVIDER_BASE_URL, "", "", "Chat")

    assert target is None
    assert refusal.status == 401


def test_failed_node_id_prefers_the_display_node(common):
    assert common._failed_node_id({"node_id": "2", "display_node": "1"}) == "1"
    assert common._failed_node_id({"id": "9"}) == "9"


def test_retry_config_never_retries_a_server_error(common):
    assert common._retry_config().retry_on_5xx is False


# ------------------------------------------------------------------ budget and sanitizing
def test_the_budget_returns_the_trimmed_values(chat, monkeypatch):
    monkeypatch.setattr(chat.CONFIG, "r12_enabled_remote", True)
    service = SimpleNamespace(apply_token_budget=lambda context, **_kwargs: (
        {"messages": ["trimmed"], "error_context": {"error": "trimmed"}}, {"trimmed": True}
    ))

    assert chat._apply_budget(service, ["full"], {"error": "full"}, False) == (
        ["trimmed"], {"error": "trimmed"}, {"trimmed": True}
    )


def test_a_budget_that_fails_leaves_the_payload_and_reports_nothing(chat, monkeypatch):
    monkeypatch.setattr(chat.CONFIG, "r12_enabled_remote", True)

    def broken(*_args, **_kwargs):
        raise ValueError("synthetic")

    service = SimpleNamespace(apply_token_budget=broken)

    assert chat._apply_budget(service, ["full"], {"error": "full"}, False) == (["full"], {"error": "full"}, {})


def test_the_chat_input_is_sanitized_and_only_user_messages_change(chat):
    messages = [{"role": "user", "content": "SECRET one"}, {"role": "assistant", "content": "SECRET two"}]
    context = {"error": "SECRET" + "x" * chat.CHAT_MAX_ERROR_LENGTH, "node_context": {"path": "SECRET"}}

    error_text, node_context, workflow = chat._sanitize_chat_input(Sanitizer(), messages, context)

    assert error_text.startswith("<removed>") and error_text.endswith("[... truncated ...]")
    assert node_context == {"path": "<removed>"}
    assert workflow == ""
    assert [message["content"] for message in messages] == ["<removed> one", "SECRET two"]


def test_the_analysis_input_is_sanitized_and_cut(llm):
    text = "SECRET" + "x" * llm.ANALYZE_MAX_ERROR_LENGTH

    error_text, node_context, workflow = llm._sanitize_analysis_input(Sanitizer(), text, {"path": "SECRET"}, None)

    assert error_text.startswith("<removed>") and error_text.endswith("[... truncated ...]")
    assert node_context == {"path": "<removed>"}
    assert workflow is None


# ------------------------------------------------------------------ system prompt
def test_parse_workflow_accepts_text_and_objects_and_refuses_broken_text(chat):
    assert chat._parse_workflow('{"a": 1}') == {"a": 1}
    assert chat._parse_workflow({"a": 1}) == {"a": 1}
    assert chat._parse_workflow("{broken") is None
    assert chat._parse_workflow("") is None


def test_enrich_error_is_empty_without_an_error(chat):
    assert chat._enrich_error({}, {}, None) == (None, None)
    assert chat._enrich_error({"workflow": "x"}, {}, None) == (None, None)


def test_enrich_error_accepts_last_error_and_categorizes(chat):
    enriched, category = chat._enrich_error({"last_error": "CUDA out of memory"}, {}, None)

    assert "out of memory" in enriched["error_message"]
    assert category["category"]


def test_reply_language_falls_back_to_the_request_header(chat):
    assert chat._reply_language("ja", {}) == "ja"
    assert chat._reply_language("xx", {"Accept-Language": "de"}) == chat.parse_language_code("de")


def test_the_node_explanation_prompt_names_the_selected_nodes(chat):
    assert '**Selected Node(s):** ["KSampler"]' in chat._node_explanation_prompt("en", ["KSampler"])
    assert "Selected Node(s)" not in chat._node_explanation_prompt("en", [])


def test_the_debug_prompt_holds_only_what_it_was_given(chat):
    prompt = chat._debug_prompt("en", "boom", {"node_id": "3"}, "")

    assert "boom" in prompt and '"node_id": "3"' in prompt
    assert "Workflow (simplified)" not in prompt


def test_the_category_lines(chat):
    lines = chat._category_lines({"category": "oom", "confidence": 0.5, "suggested_approach": "less"})

    assert lines == "Category: oom\nConfidence: 50%\nSuggested Approach: less\n"


def enriched(**values):
    return {
        "error_type": "RuntimeError", "error_message": "boom", "traceback": "", "failed_node": None,
        "workflow_structure": {}, **values,
    }


def test_the_legacy_block_quotes_and_cuts_the_traceback(chat):
    block = chat._legacy_error_block(enriched(traceback="t" * 3000), None)

    assert "Error Type: RuntimeError\nError Message: boom\n" in block
    assert "t" * 2000 + "\n[... truncated ...]" in block
    assert "t" * 2001 not in block


def composer(monkeypatch, chat, compose):
    monkeypatch.setattr(
        chat.ErrorAnalyzer, "build_llm_context", staticmethod(lambda *a, **k: SimpleNamespace(llm_context=None))
    )
    monkeypatch.setattr(chat, "get_prompt_composer", lambda: SimpleNamespace(compose=compose))
    monkeypatch.setattr(chat.CONFIG, "r14_use_prompt_composer", True)


def test_the_composer_block_falls_back_to_the_enriched_context(chat, monkeypatch):
    seen = {}
    composer(monkeypatch, chat, lambda context, _config: seen.update(context) or "BLOCK")

    assert chat._composer_context_block(enriched(), {"node_id": "3"}, None, "basic") == "BLOCK"
    assert seen["error_summary"] == "boom"
    assert seen["node_info"]["node_id"] == "3"


def test_the_error_prompt_uses_the_composer_block(chat, monkeypatch):
    composer(monkeypatch, chat, lambda *_args: "COMPOSED")

    prompt, composed = chat._error_analysis_prompt(enriched(), None, {}, None, "basic", "en")

    assert composed is True
    assert "COMPOSED" in prompt and "**ERROR CONTEXT**" not in prompt


def test_the_error_prompt_falls_back_when_the_composer_fails(chat, monkeypatch):
    def broken(*_args):
        raise ValueError("synthetic")

    composer(monkeypatch, chat, broken)

    prompt, composed = chat._error_analysis_prompt(enriched(), None, {}, None, "basic", "en")

    assert composed is False
    assert "**ERROR CONTEXT**" in prompt


def test_an_environment_that_cannot_be_read_adds_nothing(chat, monkeypatch):
    def broken():
        raise OSError("synthetic")

    monkeypatch.setattr(chat, "get_system_environment", broken)

    assert chat._environment_block() == ""


@pytest.mark.parametrize(
    "intent, context, composed, has_environment",
    [("explain_node", {}, True, True), ("chat", {}, True, True), ("chat", {"error": "boom"}, True, False),
     ("chat", {"error": "boom"}, False, True)],
)
def test_the_environment_is_added_unless_the_composer_formatted_the_context(
    chat, monkeypatch, intent, context, composed, has_environment
):
    composer(monkeypatch, chat, lambda *_args: "COMPOSED")
    monkeypatch.setattr(chat.CONFIG, "r14_use_prompt_composer", composed)
    monkeypatch.setattr(chat, "_environment_block", lambda: "ENVIRONMENT")
    request = chat._read_chat_request({"intent": intent})

    prompt = chat._build_system_prompt(request, {}, context, context.get("error", ""), {}, "")

    assert ("ENVIRONMENT" in prompt) is has_environment


def test_the_analysis_prompts(llm, monkeypatch):
    assert "Respond in ja." in llm._analysis_system_prompt("ja")
    monkeypatch.setattr(llm.CONFIG, "r14_use_prompt_composer", False)
    assert llm._composer_analysis_prompt("boom", {}, None, "basic") is None
    monkeypatch.setattr(llm, "get_system_environment", lambda: (_ for _ in ()).throw(OSError("synthetic")))

    prompt = llm._legacy_analysis_prompt("boom", {"node_id": "3"}, "flow")

    assert prompt.startswith("Error:\nboom\n\n")
    assert "Node Context:" in prompt and "flow" in prompt
    assert "[System environment info unavailable]" in prompt


# ------------------------------------------------------------------ provider request and replies
def test_only_the_last_messages_are_sent(chat, monkeypatch):
    sent = {}

    def build_chat_request(base_url, api_key, model, system_prompt, messages, **_kwargs):
        sent["messages"] = messages
        return SimpleNamespace(url=base_url)

    monkeypatch.setattr(
        chat, "get_llm_provider_adapter_for_provider",
        lambda _provider: SimpleNamespace(build_chat_request=build_chat_request),
    )
    target = SimpleNamespace(destination=SimpleNamespace(provider="openai"), base_url="u", api_key=KEY)

    chat._build_provider_request(target, "m", "s", list(range(25)), False)

    assert sent["messages"] == list(range(25 - chat.MAX_HISTORY, 25))


def failed_request(monkeypatch, module):
    async def get_session(**_kwargs):
        return object()

    async def refused(*_args, **_kwargs):
        return SimpleNamespace(
            success=False, response=None, status=500, failure_kind=None, attempts=1, error="HTTP 500"
        )

    monkeypatch.setattr(module.SessionManager, "get_session", staticmethod(get_session))
    monkeypatch.setattr(module, "llm_request_with_retry", refused)
    monkeypatch.setattr(module, "sanitize_outbound_payload", lambda payload, _sanitizer: payload)
    closed = []
    deps = SimpleNamespace(web=web, close_retry_response=closed.append)
    target = SimpleNamespace(destination=SimpleNamespace(is_loopback=False))
    request = SimpleNamespace(url="u", headers={}, payload={})
    return deps, target, request, closed


def test_a_failed_request_without_streaming_answers_503(chat, monkeypatch):
    deps, target, request, closed = failed_request(monkeypatch, chat)

    reply = asyncio.run(chat._reply_once(deps, target, None, request, None, {}))

    assert (reply.status, len(closed)) == (503, 1)


def test_a_failed_analysis_request_answers_503(llm, monkeypatch):
    deps, target, request, closed = failed_request(monkeypatch, llm)

    reply = asyncio.run(llm._request_analysis(deps, target, None, request, None))

    assert (reply.status, len(closed)) == (503, 1)


def test_a_failed_stream_request_writes_one_error_event(chat, monkeypatch):
    deps, target, request, closed = failed_request(monkeypatch, chat)
    response = Recorder()

    asyncio.run(chat._relay_provider_stream(deps, response, target, Adapter(), request, None))

    assert [(event["code"], event["done"]) for event in response.events()] == [("llm_error", True)]
    assert len(closed) == 1


def test_send_event_writes_one_server_sent_event(chat):
    response = Recorder()

    asyncio.run(chat._send_event(response, {"delta": "a", "done": False}))

    assert response.written == b'data: {"delta": "a", "done": false}\n\n'


def test_relay_line_skips_a_line_that_is_not_json(chat):
    response = Recorder()

    assert asyncio.run(chat._relay_line(response, Adapter(), "not json")) == (False, "")
    assert response.written == b""


def test_relay_chunks_joins_split_lines_and_stops_at_done(chat):
    response = Recorder()
    stream = provider_stream(b'{"d": "a', b'b"}\n\n{"d": "c"}\n[DONE]\n{"d": "late"}\n')

    assert asyncio.run(chat._relay_chunks(response, stream, Adapter())) == ("abc", "")
    assert response.events()[-1] == {"delta": "", "done": True}


def test_relay_chunks_returns_a_last_line_without_newline(chat):
    stream = provider_stream(b'{"d": "a"}\n{"d": "b"}')

    assert asyncio.run(chat._relay_chunks(Recorder(), stream, Adapter())) == ("a", '{"d": "b"}')


def test_a_fix_is_sent_only_when_the_block_is_valid(chat):
    fix = {"fixes": [{"node_id": "3", "widget": "steps", "from": 50, "to": 20, "reason": "lower"}]}
    response = Recorder()

    asyncio.run(chat._send_fix_suggestion(response, "```json\n" + json.dumps(fix) + "\n```"))
    asyncio.run(chat._send_fix_suggestion(response, '```json\n{"fixes": "no"}\n```'))

    assert response.events() == [{"type": "fix_suggestion", "data": fix}]


def test_a_broken_stream_reports_a_fixed_code(chat):
    import aiohttp

    assert chat._stream_failure(aiohttp.ClientError("x"), aiohttp)[0] == "network_error"
    assert chat._stream_failure(ValueError("x"), aiohttp)[0] == "internal_error"


def test_reply_stream_turns_an_exception_into_an_error_event(harness, chat, monkeypatch):
    async def broken(*_args, **_kwargs):
        raise ValueError("synthetic")

    monkeypatch.setattr(chat, "_relay_provider_stream", broken)
    response = harness.request(
        "POST", "/doctor/chat",
        json={"base_url": PROVIDER_BASE_URL, "api_key": KEY, "messages": [{"role": "user", "content": "hi"}]},
    )

    assert response.status == 200
    assert '"code": "internal_error"' in response.text


# ------------------------------------------------------------------ order
def test_the_chat_budgets_then_sanitizes_then_builds_the_prompt(harness, chat, monkeypatch):
    order = []
    sanitize, prompt = chat._sanitize_chat_input, chat._build_system_prompt

    def budget(_service, messages, error_context, _is_local):
        order.append("budget")
        return messages, {**error_context, "error": "after the budget"}, {}

    def sanitize_spy(sanitizer, messages, error_context):
        order.append(f"sanitize: {error_context['error']}")
        return sanitize(sanitizer, messages, error_context)

    def prompt_spy(*args):
        order.append("prompt")
        return prompt(*args)

    monkeypatch.setattr(chat, "_apply_budget", budget)
    monkeypatch.setattr(chat, "_sanitize_chat_input", sanitize_spy)
    monkeypatch.setattr(chat, "_build_system_prompt", prompt_spy)

    response = harness.request("POST", "/doctor/chat", json={
        "base_url": PROVIDER_BASE_URL, "api_key": KEY, "stream": False,
        "messages": [{"role": "user", "content": "hi"}], "error_context": {"error": "before"},
    })

    assert response.status == 200, response.text
    assert order == ["budget", "sanitize: after the budget", "prompt"]
