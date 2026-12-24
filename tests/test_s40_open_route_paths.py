"""Open GET routes give local path values only to callers that pass the admin check.

The routes stay open and keep their shape. Error text is the written exception: it repeats the paths of the
failure it reports, and the sidebar needs it without a token.
"""

from __future__ import annotations

import logging
import re
import sys
import tempfile
from pathlib import Path
from typing import Any, Iterator, List, Optional, Sequence, Tuple

import pytest

pytest.importorskip("aiohttp")

from tests.doctor_route_harness import DoctorRouteHarness  # noqa: E402
from tests.route_contract_support import ROUTE_REQUESTS, seed_history  # noqa: E402

PROJECT_ROOT = Path(__file__).resolve().parent.parent
TOKEN = "S40-SYNTHETIC-ADMIN-TOKEN"  # pragma: allowlist secret
ADMIN = {"X-Doctor-Admin-Token": TOKEN}
REQUIRED = {"DOCTOR_ADMIN_TOKEN": TOKEN, "DOCTOR_REQUIRE_ADMIN_TOKEN": "1"}
SYNTHETIC = "C:/Users/SYNTHETIC-USER"
PATH_KEYS = (
    "python_executable",
    "folder_system_user_directory",
    "folder_user_directory",
    "desktop_base_path",
    "portable_comfy_root",
)
FIXED_KEYS = {"install_mode": "standard", "source": "fallback", "storage_source": "default"}
MISSING_FILE = f"{SYNTHETIC}/input/missing.png"
WIDGET_PATH = f"{SYNTHETIC}/models/checkpoints/synthetic-missing.safetensors"

_DRIVE = re.compile(r"(?<![A-Za-z])[A-Za-z]:[\\/]")
_UNC = re.compile(r"(?<![\\\w])\\\\[\w.$-]+\\|(?<![:/\w])//[\w.-]+/[\w.$-]+")
_POSIX = re.compile(r"(?<![\w./:~-])/(?:home|Users|root|opt|var|mnt|srv|tmp|usr|etc)(?=/|$|[\s'\"])")


def _flat(text: str) -> str:
    return text.replace("\\", "/").lower()


def holds_absolute_path(text: str, roots: Sequence[str]) -> bool:
    flat = _flat(text)
    if any(_flat(root) in flat for root in roots if root):
        return True
    return bool(_DRIVE.search(text) or _UNC.search(text) or _POSIX.search(text))


@pytest.mark.parametrize(
    "text",
    [
        r"C:\ComfyUI\user", "d:/x", "open 'E:/models/a.ckpt' failed", r"\\server\share\x",
        "//server/share/x", "/home/u/x", "see /var/log", "'/tmp/a'", "under /opt/comfy now",
        "relative to /srv/synthetic-root",
    ],
)
def test_the_predicate_finds_paths(text):
    assert holds_absolute_path(text, ["/srv/synthetic-root"])


@pytest.mark.parametrize(
    "text",
    [
        "https://api.openai.com/v1", "http://127.0.0.1:11434/v1", "Fetch /doctor/health and the report",
        "/doctor/openapi", "models/checkpoints", "note: see below", "https://host.example/var/x",
    ],
)
def test_the_predicate_ignores_urls_and_routes(text):
    assert not holds_absolute_path(text, ["/srv/synthetic-root"])


@pytest.fixture(scope="module")
def harness() -> Iterator[DoctorRouteHarness]:
    with DoctorRouteHarness() as active:
        yield active


def _diagnostics(**extra: str):
    values = {key: f"{SYNTHETIC}/{key}" for key in PATH_KEYS}
    values.update(FIXED_KEYS)
    values.update(extra)
    return lambda: dict(values)


@pytest.fixture
def filled(harness, monkeypatch) -> DoctorRouteHarness:
    monkeypatch.setattr(harness.module("api_handlers.health_routes"), "get_path_diagnostics", _diagnostics())
    return harness


def _get(harness, path: str, headers: Optional[dict] = None, env: Optional[dict] = None):
    with harness.patched_env(**(REQUIRED if env is None else env)):
        response = harness.request("GET", path, headers=headers)
    assert response.status == 200, response.text
    return response.json()


def _assert_hidden(storage: dict, analysis: dict) -> None:
    # The leaked values come first: a failure has to show the path, not only the missing marker.
    diagnostics = storage["path_diagnostics"]
    shown = {"data_dir": storage["data_dir"], **{key: diagnostics[key] for key in PATH_KEYS}}
    shown["log_path"] = analysis["log_path"]
    assert shown == dict.fromkeys(shown)
    assert {key: diagnostics[key] for key in FIXED_KEYS} == FIXED_KEYS
    assert storage["paths_hidden"] is True


@pytest.mark.parametrize("headers", [None, {"X-Doctor-Admin-Token": "wrong"}])
def test_path_values_are_hidden_without_the_token(filled, headers):
    storage = _get(filled, "/doctor/health", headers)["health"]["storage"]
    _assert_hidden(storage, _get(filled, "/debugger/last_analysis", headers))


@pytest.mark.parametrize("headers, env", [(ADMIN, None), (None, {})], ids=["token", "loopback"])
def test_authorized_callers_see_the_paths(filled, headers, env):
    storage = _get(filled, "/doctor/health", headers, env)["health"]["storage"]
    assert storage["data_dir"]
    assert storage["path_diagnostics"] == _diagnostics()()
    assert _get(filled, "/debugger/last_analysis", headers, env)["log_path"]
    assert storage["paths_hidden"] is False


def test_a_remote_caller_without_a_configured_token_sees_no_paths(filled, monkeypatch):
    monkeypatch.setattr(filled.module("services.admin_guard"), "is_loopback_request", lambda request: False)
    storage = _get(filled, "/doctor/health", env={})["health"]["storage"]
    _assert_hidden(storage, _get(filled, "/debugger/last_analysis", env={}))


def test_a_field_added_later_is_hidden_until_somebody_decides(harness, monkeypatch):
    monkeypatch.setattr(
        harness.module("api_handlers.health_routes"), "get_path_diagnostics", _diagnostics(added_later=f"{SYNTHETIC}/new")
    )
    diagnostics = _get(harness, "/doctor/health")["health"]["storage"]["path_diagnostics"]
    assert diagnostics["added_later"] is None


def test_the_fields_the_sidebar_reads_do_not_depend_on_the_token(filled):
    hidden, shown = (_get(filled, "/doctor/health", headers)["health"] for headers in (None, ADMIN))
    for key in ("last_analysis", "ssrf", "dynamic_vram_advisory"):
        assert hidden[key] == shown[key]
    assert "queue_dropped_total" in hidden["logger"]
    assert hidden["logger"] == shown["logger"]
    hidden, shown = (_get(filled, "/debugger/last_analysis", headers) for headers in (None, ADMIN))
    assert {k: v for k, v in hidden.items() if k != "log_path"} == {k: v for k, v in shown.items() if k != "log_path"}


def test_polling_the_last_analysis_writes_no_log_line(harness):
    records: List[logging.LogRecord] = []
    handler = logging.Handler()
    handler.emit = records.append
    loggers = [logging.getLogger(), logging.getLogger("ComfyUI-Doctor-API")]
    for logger in loggers:
        logger.addHandler(handler)
    try:
        for _ in range(20):
            _get(harness, "/debugger/last_analysis")
    finally:
        for logger in loggers:
            logger.removeHandler(handler)
    assert [r.getMessage() for r in records if "doctor" in r.name.lower()] == []


def _strings(value: Any, keys: Tuple[str, ...] = ()) -> Iterator[Tuple[Tuple[str, ...], str]]:
    if isinstance(value, str):
        yield keys, value
    elif isinstance(value, dict):
        for key, item in value.items():
            yield from _strings(item, (*keys, str(key)))
    elif isinstance(value, list):
        for item in value:
            yield from _strings(item, keys)


#: route -> keys under which error text may repeat the paths of the failure
ERROR_TEXT = {"/debugger/last_analysis": ("last_error", "suggestion"), "/debugger/history": ("error", "suggestion")}


def test_no_open_reply_holds_an_absolute_path_outside_error_text(harness, monkeypatch):
    logger_module = harness.module("logger")
    error = f"FileNotFoundError: [Errno 2] No such file or directory: '{MISSING_FILE}'"
    suggestion = f"File Not Found: '{MISSING_FILE}'"
    logger_module.clear_analysis_history()
    seed_history(harness, error=error, suggestion={"message": suggestion})
    monkeypatch.setattr(
        logger_module,
        "_last_analysis",
        {**logger_module._last_analysis, "error": error, "suggestion": suggestion, "timestamp": "2026-01-01T00:00:00"},
    )
    roots = [str(harness.data_root), str(PROJECT_ROOT), str(Path.home()), tempfile.gettempdir(), sys.executable,
             SYNTHETIC]
    workflow = {
        "nodes": [{"id": 1, "type": "CheckpointLoaderSimple", "widgets_values": [WIDGET_PATH]}],
        "links": [],
    }
    # The model check asks the host which folders hold checkpoints; without an answer the widget is not examined.
    model_assets = harness.module("services.diagnostics.checks.model_assets")
    monkeypatch.setattr(model_assets, "_get_comfy_model_paths", lambda: {"checkpoints": [harness.data_root / "models"]})
    monkeypatch.setattr(model_assets, "_get_comfy_model_extensions", lambda: {"checkpoints": {".safetensors"}})
    replies, offenders, used = {}, [], set()
    with harness.patched_env(**REQUIRED):
        replies["/doctor/health_check"] = harness.request(
            "POST", "/doctor/health_check", json={"workflow": workflow, "scope": "manual"}
        )
        for method, route in harness.registered_operations:
            if method == "GET":
                replies[route] = harness.request("GET", ROUTE_REQUESTS[(method, route)][0])
    # The check names an absolute widget value "[invalid asset path]": the issue proves the widget was examined.
    assert "Asset File Not Found" in replies["/doctor/health_check"].text, "the report does not use the fixture"
    for route, response in replies.items():
        if response.status == 401:
            continue
        try:
            body = response.json()
        except ValueError:
            body = response.text
        for keys, text in _strings(body):
            if not holds_absolute_path(text, roots):
                continue
            exempt = [key for key in ERROR_TEXT.get(route, ()) if key in keys]
            if exempt:
                used.add((route, exempt[0]))
            else:
                offenders.append(f"{route} {'.'.join(keys)}: {text[:80]}")

    assert offenders == []
    assert used == {(route, key) for route, keys in ERROR_TEXT.items() for key in keys}
