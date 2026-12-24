"""No reply holds the text of an unexpected exception; the server log still has the cause.

Every handler that catches everything is broken on purpose with a text that carries a synthetic path, key and
address. The handlers run for real; only the one dependency of each is replaced.
"""

from __future__ import annotations

import ast
import json
import logging
from pathlib import Path
from typing import Any, Callable, Iterator, List

import pytest

pytest.importorskip("aiohttp")

from tests.doctor_route_harness import DoctorRouteHarness  # noqa: E402
from tests.route_contract_support import ROUTE_REQUESTS, seed_history  # noqa: E402
from tests.test_f16_community_feedback import _sample_payload  # noqa: E402
from tests.route_sources import route_source_files

PROJECT_ROOT = Path(__file__).resolve().parent.parent
SYNTHETIC_PATH = "C:/Users/SYNTHETIC-USER/private.json"
SYNTHETIC_KEY = "sk-SYNTHETIC-S39-KEY"  # pragma: allowlist secret
SYNTHETIC_ADDRESS = "http://192.0.2.7:9/internal"
LEAKS = (SYNTHETIC_PATH, "SYNTHETIC-USER", SYNTHETIC_KEY, "192.0.2.7")
CAUSE = f"cannot open {SYNTHETIC_PATH} with {SYNTHETIC_KEY} at {SYNTHETIC_ADDRESS}"
LOGGERS = ("ComfyUI-Doctor-API", "ComfyUI-Doctor.routes")
FIXED_MESSAGE = "The request could not be completed. Check the ComfyUI server log."


def _boom(*_args: Any, **_kwargs: Any):
    raise RuntimeError(CAUSE)


async def _async_boom(*_args: Any, **_kwargs: Any):
    raise RuntimeError(CAUSE)


@pytest.fixture(scope="module")
def harness() -> Iterator[DoctorRouteHarness]:
    with DoctorRouteHarness() as active:
        yield active


class _Records(logging.Handler):
    def __init__(self) -> None:
        super().__init__(level=logging.DEBUG)
        self.records: List[logging.LogRecord] = []

    def emit(self, record: logging.LogRecord) -> None:
        self.records.append(record)

    def errors(self) -> List[str]:
        return [record.getMessage() for record in self.records if record.levelno >= logging.ERROR]


@pytest.fixture
def records() -> Iterator[_Records]:
    handler = _Records()
    loggers = [logging.getLogger(name) for name in LOGGERS]
    for logger in loggers:
        logger.addHandler(handler)
    yield handler
    for logger in loggers:
        logger.removeHandler(handler)


def _attribute(module: str, name: str, replacement: Callable = _boom):
    def arrange(harness, monkeypatch):
        monkeypatch.setattr(harness.module(module), name, replacement)

    return arrange


def _method(module: str, factory: str, name: str, replacement: Callable = _boom):
    def arrange(harness, monkeypatch):
        monkeypatch.setattr(getattr(harness.module(module), factory)(), name, replacement)

    return arrange


def _toggle(harness, monkeypatch):
    store = harness.module("telemetry").get_telemetry_store()
    original = type(store).enabled
    monkeypatch.setattr(type(store), "enabled", property(original.fget, _boom))


def _health_request(harness, monkeypatch):
    runner = harness.module("services.diagnostics").get_diagnostics_runner()
    monkeypatch.setattr(runner, "run", _async_boom)


ACK_BODY = {"report_id": "synthetic-report", "issue_id": "synthetic", "status": "acknowledged"}

# name -> (operation, arrange, body override, log carries the cause)
SITES = {
    "set_language": (("POST", "/debugger/set_language"), _attribute("api_handlers.debugger_routes", "set_language"), None, True),
    "ui_text": (("GET", "/doctor/ui_text"), _attribute("api_handlers.debugger_routes", "get_language"), None, True),
    "clear_history": (
        ("POST", "/debugger/clear_history"), _attribute("api_handlers.debugger_routes", "clear_analysis_history"), None, True,
    ),
    "secrets_status": (("GET", "/doctor/secrets/status"), _attribute("api_handlers.secret_routes", "get_provider_status"), None, False),
    "secrets_put": (("PUT", "/doctor/secrets"), _attribute("api_handlers.secret_routes", "get_secret_store"), None, False),
    "secrets_delete": (
        ("DELETE", "/doctor/secrets/{provider}"), _attribute("api_handlers.secret_routes", "get_secret_store"), None, False,
    ),
    "statistics": (("GET", "/doctor/statistics"), _attribute("api_handlers.statistics_routes", "get_analysis_history"), None, True),
    "statistics_reset": (
        ("POST", "/doctor/statistics/reset"), _attribute("api_handlers.statistics_routes", "clear_analysis_history"), None, True,
    ),
    "mark_resolved": (("POST", "/doctor/mark_resolved"), _attribute("logger", "update_resolution_status"), None, True),
    "feedback_preview": (
        ("POST", "/doctor/feedback/preview"), _attribute("api_handlers.feedback_routes", "build_feedback_preview"), None, True,
    ),
    "feedback_submit": (
        ("POST", "/doctor/feedback/submit"), _attribute("api_handlers.feedback_routes", "submit_feedback", _async_boom), None, True,
    ),
    "health": (("GET", "/doctor/health"), _attribute("api_handlers.health_routes", "get_logger_metrics"), None, True),
    "telemetry_status": (
        ("GET", "/doctor/telemetry/status"), _method("telemetry", "get_telemetry_store", "get_stats"), None, True,
    ),
    "telemetry_buffer": (
        ("GET", "/doctor/telemetry/buffer"), _method("telemetry", "get_telemetry_store", "get_buffer"), None, True,
    ),
    "telemetry_track": (
        ("POST", "/doctor/telemetry/track"), _method("telemetry", "get_telemetry_store", "track"), None, True,
    ),
    "telemetry_clear": (
        ("POST", "/doctor/telemetry/clear"), _method("telemetry", "get_telemetry_store", "clear"), None, True,
    ),
    "telemetry_export": (
        ("GET", "/doctor/telemetry/export"), _method("telemetry", "get_telemetry_store", "export_json"), None, True,
    ),
    "telemetry_toggle": (("POST", "/doctor/telemetry/toggle"), _toggle, None, True),
    "health_check": (("POST", "/doctor/health_check"), _health_request, None, True),
    "health_report": (
        ("GET", "/doctor/health_report"),
        _method("services.diagnostics", "get_diagnostics_runner", "get_last_report"), None, True,
    ),
    "health_history": (
        ("GET", "/doctor/health_history"),
        _method("services.diagnostics", "get_diagnostics_store", "get_history"), None, True,
    ),
    "health_ack": (
        ("POST", "/doctor/health_ack"),
        _method("services.diagnostics", "get_diagnostics_store", "update_issue_status"), ACK_BODY, True,
    ),
    "plugins": (("GET", "/doctor/plugins"), _attribute("pipeline.plugins", "scan_plugins"), None, True),
}


def _assert_nothing_leaked(text: str) -> None:
    assert [leak for leak in LEAKS if leak in text] == []


@pytest.mark.parametrize("site", sorted(SITES))
def test_unexpected_exception_stays_in_the_log(harness, records, monkeypatch, site):
    operation, arrange, body_override, log_has_cause = SITES[site]
    path, body = ROUTE_REQUESTS[operation]
    arrange(harness, monkeypatch)

    response = harness.request(operation[0], path, json=body_override or body)

    assert response.status == 500
    reply = response.json()
    assert (reply["success"], reply["error"], reply["message"]) == (False, "internal_error", FIXED_MESSAGE)
    _assert_nothing_leaked(response.text)
    if site == "statistics":
        assert reply["statistics"]["total_errors"] == 0
    lines = records.errors()
    assert len(lines) == 1, lines
    assert "RuntimeError" in lines[0]
    # The key-store routes name the type only: the text of their errors can hold the store path.
    assert (SYNTHETIC_PATH in lines[0]) is log_has_cause


def test_all_broad_handlers_have_a_case():
    assert len(SITES) == 23


def test_a_real_key_store_error_shows_no_path(harness, records, monkeypatch, tmp_path):
    module = harness.module("services.secret_store")
    parent = tmp_path / "SYNTHETIC-USER"
    parent.write_text("a file where the store wants a directory", encoding="utf-8")
    # The store has no path setting, so the singleton is replaced by a real store on the broken path.
    with harness.patched_env(DOCTOR_SECRET_STORE_WINDOWS_ACL_HARDEN="0"):
        monkeypatch.setattr(module, "_secret_store", module.SecretStore(filepath=str(parent / "secrets.json")))
        response = harness.request(
            "PUT", "/doctor/secrets", json=ROUTE_REQUESTS[("PUT", "/doctor/secrets")][1]
        )
    assert response.status == 500, response.text
    assert response.json()["error"] == "internal_error"
    assert "SYNTHETIC-USER" not in response.text
    assert all("SYNTHETIC-USER" not in line for line in records.errors())


def _uses(node: ast.AST, name: str) -> bool:
    return any(isinstance(child, ast.Name) and child.id == name for child in ast.walk(node))


def test_no_broad_handler_passes_its_exception_to_a_reply():
    offenders = []
    for path in route_source_files():
        relative = path.relative_to(PROJECT_ROOT).as_posix()
        tree = ast.parse(path.read_text(encoding="utf-8"))
        for handler in ast.walk(tree):
            if not isinstance(handler, ast.ExceptHandler) or not handler.name:
                continue
            if handler.type is not None and not (
                isinstance(handler.type, ast.Name) and handler.type.id in {"Exception", "BaseException"}
            ):
                continue
            for call in (node for stmt in handler.body for node in ast.walk(stmt) if isinstance(node, ast.Call)):
                called = getattr(call.func, "attr", getattr(call.func, "id", ""))
                if called not in {"_error_response", "error_response", "json_response"}:
                    continue
                if any(_uses(argument, handler.name) for argument in [*call.args, *(k.value for k in call.keywords)]):
                    offenders.append(f"{relative}:{call.lineno}")
    assert offenders == []


def _raw(harness, method: str, path: str, body: bytes):
    async def scenario(client):
        response = await client.request(method, path, data=body, headers={"Content-Type": "application/json"})
        return response.status, await response.text()

    status, text = harness.run(scenario)
    return status, json.loads(text)


@pytest.mark.parametrize(
    "path, body",
    [
        ("/debugger/set_language", b"{broken"),
        ("/doctor/health_check", b"{broken"),
        ("/doctor/health_check", b""),
        ("/doctor/telemetry/track", b"[1]"),
        ("/doctor/telemetry/track", b'"text"'),
    ],
)
def test_a_broken_request_body_is_the_callers_fault(harness, path, body):
    status, reply = _raw(harness, "POST", path, body)
    assert (status, reply["error"]) == (400, "invalid_json")


@pytest.mark.parametrize(
    "query, name",
    [
        ("/doctor/statistics?time_range_days=x", "time_range_days"),
        ("/doctor/health_history?limit=x", "limit"),
        ("/doctor/health_history?offset=1.5", "offset"),
    ],
)
def test_a_non_integer_query_value_names_the_parameter(harness, query, name):
    response = harness.request("GET", query)
    assert response.status == 400
    assert response.json()["error"] == "invalid_parameter"
    assert name in response.json()["message"]


UPSTREAM_SECRET = "upstream-SYNTHETIC-BODY-TEXT"  # pragma: allowlist secret


class _GitHubReply:
    def __init__(self, status: int, payload: Any):
        self.status = status
        self._payload = payload

    async def __aenter__(self):
        return self

    async def __aexit__(self, *_args):
        return None

    async def json(self, content_type=None):
        if self._payload is None:
            return json.loads("<html>")
        return self._payload


class _GitHubSession:
    def __init__(self, reply: _GitHubReply):
        self.reply = reply

    def request(self, *_args, **_kwargs):
        return self.reply

    async def close(self):
        return None


def test_feedback_without_a_token_says_which_variable_is_missing(harness):
    with harness.patched_env(DOCTOR_GITHUB_TOKEN=""):
        response = harness.request("POST", "/doctor/feedback/submit", json=_sample_payload())
    reply = response.json()
    assert (response.status, reply["error"]) == (500, "github_not_configured")
    assert "DOCTOR_GITHUB_TOKEN" in reply["message"]


@pytest.mark.parametrize(
    "status, payload",
    [
        (401, {"message": UPSTREAM_SECRET}),
        (403, {"message": UPSTREAM_SECRET}),
        (404, {"message": UPSTREAM_SECRET}),
        (422, {"message": UPSTREAM_SECRET}),
        (302, None),
        (502, None),
    ],
)
def test_a_github_refusal_reports_the_status_and_no_upstream_text(harness, records, monkeypatch, status, payload):
    client = harness.module("services.community_feedback").GitHubPRClient

    async def fake_enter(self):
        self._session = _GitHubSession(_GitHubReply(status, payload))
        return self

    monkeypatch.setattr(client, "__aenter__", fake_enter)
    with harness.patched_env(DOCTOR_GITHUB_TOKEN="SYNTHETIC-GITHUB-TOKEN"):  # pragma: allowlist secret
        response = harness.request("POST", "/doctor/feedback/submit", json=_sample_payload())
    reply = response.json()
    assert (response.status, reply["error"]) == (500, "github_error")
    assert str(status) in reply["message"]
    assert UPSTREAM_SECRET not in response.text
    assert "<html>" not in response.text
    assert len(records.errors()) == 1


def test_a_failed_stage_leaves_only_the_exception_type_in_replies(harness):
    orchestrator = harness.module("pipeline.orchestrator")
    context = harness.module("pipeline.context").AnalysisContext(traceback="Traceback (most recent call last):")

    class ExplodingStage:
        name = "exploding"
        requires: list = []

        def process(self, _context):
            raise PermissionError(13, "denied", SYNTHETIC_PATH)

    orchestrator.AnalysisPipeline([ExplodingStage()]).run(context)
    assert context.metadata["stage_errors"][0]["error"] == "PermissionError"
    assert context.metadata["stage_error_exploding"] == "PermissionError"

    harness.module("logger").clear_analysis_history()
    seed_history(harness, analysis_metadata=context.metadata)
    response = harness.request("GET", "/debugger/history")
    assert "PermissionError" in response.text
    assert "SYNTHETIC-USER" not in response.text
