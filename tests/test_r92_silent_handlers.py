"""A broad exception handler that says nothing needs a written reason.

Twice a wrong call was swallowed by such a handler and a feature stayed dead for months. A handler counts as
silent when it catches everything (bare, `Exception` or `BaseException`) and neither logs, nor raises, nor
answers with an error. Every silent handler of the tracked Python files outside `tests/` is listed below. A new
one fails here, and so does an entry whose handler is gone.

The key is `file | function | position`, where the position counts the silent handlers of that function in
source order. Line numbers are not used: they move with every edit.
"""

from __future__ import annotations

import ast
import subprocess
from pathlib import Path
from typing import Dict, Iterable, List, Set

import pytest

PROJECT_ROOT = Path(__file__).resolve().parent.parent

LOGGING_METHODS = {"debug", "info", "warning", "error", "exception", "critical", "log"}
#: Doctor's own ways to say something or to answer with an error.
LOGGING_HELPERS = {
    "emit_doctor_log",
    "_emit_doctor_log",
    "_startup_print",
    "print",
    "_warn_internal",
    "_warn_internal_once",
}
# `json_response` is not one of them: it is also how a route answers success, so a handler that returns
# `{"success": True}` after a failure would pass as speaking.
ERROR_ANSWERS = {
    "_error_response",
    "error_response",
    "_internal_error",
    "internal_error_response",
}

CLEANUP = "cleanup"
SHUTDOWN = "shutdown"
DEFAULT = "default for a bad value"
HOST = "optional host feature"
CAPTURE = "capture path"
REPORTED = "result reported to the caller"
REASONS = {CLEANUP, SHUTDOWN, DEFAULT, HOST, CAPTURE, REPORTED}


def _is_broad(node: ast.expr | None) -> bool:
    if node is None:
        return True
    parts = node.elts if isinstance(node, ast.Tuple) else [node]
    return any(isinstance(part, ast.Name) and part.id in ("Exception", "BaseException") for part in parts)


def _is_silent(handler: ast.ExceptHandler) -> bool:
    spoken = LOGGING_METHODS | LOGGING_HELPERS | ERROR_ANSWERS
    for statement in handler.body:
        for node in ast.walk(statement):
            if isinstance(node, ast.Raise):
                return False
            if isinstance(node, ast.Call):
                if getattr(node.func, "attr", getattr(node.func, "id", "")) in spoken:
                    return False
    return True


def silent_handlers(source: str, name: str) -> List[str]:
    """Keys of the silent broad handlers of one file."""
    found: List[tuple] = []

    def visit(node: ast.AST, scope: List[str]) -> None:
        for child in ast.iter_child_nodes(node):
            named = isinstance(child, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef))
            if isinstance(child, ast.ExceptHandler) and _is_broad(child.type) and _is_silent(child):
                found.append((child.lineno, ".".join(scope) or "<module>"))
            visit(child, scope + [child.name] if named else scope)

    visit(ast.parse(source), [])
    counts: Dict[str, int] = {}
    keys = []
    for _line, scope in sorted(found):
        counts[scope] = counts.get(scope, 0) + 1
        keys.append(f"{name} | {scope} | {counts[scope]}")
    return keys


def _tracked_sources() -> Dict[str, str]:
    listed = subprocess.run(
        ["git", "ls-files", "*.py"], cwd=PROJECT_ROOT, capture_output=True, text=True, check=True
    ).stdout.split()
    return {
        name: (PROJECT_ROOT / name).read_text(encoding="utf-8-sig")
        for name in listed
        if not name.startswith("tests/")
    }


def problems(found: Iterable[str], table: Dict[str, str]) -> Set[str]:
    present = set(found)
    return {f"not listed: {key}" for key in present - set(table)} | {
        f"no such handler: {key}" for key in set(table) - present
    }


_ROUTE = "api_routes.py | register_api_routes."
_META = "api_handlers/debugger_routes.py | api_get_ui_text._get_doctor_meta | "
_CALC = "statistics.py | StatisticsCalculator."
_UNINSTALL = "prestartup_script.py | PrestartupLogger.uninstall | "
_VALIDATE = "scripts/plugin_validator.py | validate_plugin | "

SILENT: Dict[str, str] = {
    "__init__.py | _close_retry_response | 1": CLEANUP,
    "__init__.py | _read_pyproject_value | 1": DEFAULT,
    _META + "1": DEFAULT,
    _META + "2": DEFAULT,
    _META + "3": DEFAULT,
    "api_handlers/debugger_routes.py | api_clear_history | 1": DEFAULT,
    "api_handlers/secret_routes.py | api_secrets_delete | 1": DEFAULT,
    "api_handlers/statistics_routes.py | api_reset_statistics | 1": DEFAULT,
    _ROUTE + "api_telemetry_clear | 1": DEFAULT,
    "config.py | _get_config_path_candidates | 1": HOST,
    "config.py | save_config | 1": HOST,
    "config.py | save_config | 2": REPORTED,
    "config.py | save_config | 3": CLEANUP,
    "history_store.py | HistoryStore.__init__ | 1": DEFAULT,
    "history_store.py | HistoryStore._save | 1": HOST,
    "history_store.py | HistoryStore._save | 2": CLEANUP,
    "llm_client.py | _safe_release | 1": CLEANUP,
    "logger.py | _resolve_history_path | 1": HOST,
    "logger.py | _migrate_legacy_data | 1": CLEANUP,
    "logger.py | _get_history_store | 1": DEFAULT,
    "logger.py | SafeStreamWrapper.write | 1": CAPTURE,
    "logger.py | SafeStreamWrapper.write | 2": CAPTURE,
    "logger.py | DoctorLogProcessor.__init__ | 1": DEFAULT,
    "logger.py | install | 1": CLEANUP,
    "logger.py | install | 2": HOST,
    "outbound.py | get_outbound_sanitizer | 1": DEFAULT,
    "pipeline/plugins/__init__.py | _get_doctor_version | 1": DEFAULT,
    "pipeline/plugins/__init__.py | _is_path_within | 1": REPORTED,
    "pipeline/plugins/__init__.py | scan_plugins | 1": REPORTED,
    "pipeline/stages/pattern_matcher.py | PatternMatcherStage._apply_suggestion | 1": DEFAULT,
    "pipeline/stages/pattern_matcher.py | PatternMatcherStage._apply_suggestion | 2": DEFAULT,
    "prestartup_script.py | _load_terminal_output | 1": REPORTED,
    "prestartup_script.py | _load_doctor_data_dir | 1": REPORTED,
    "prestartup_script.py | _resolve_log_dir | 1": DEFAULT,
    "prestartup_script.py | <module> | 1": DEFAULT,
    "prestartup_script.py | <module> | 2": DEFAULT,
    "prestartup_script.py | PrestartupLogger.install | 1": HOST,
    _UNINSTALL + "1": SHUTDOWN,
    _UNINSTALL + "2": SHUTDOWN,
    "prestartup_script.py | PrestartupLogger.fileno | 1": REPORTED,
    "scripts/check_outbound_safety.py | check_file | 1": REPORTED,
    "scripts/plugin_allowlist.py | classify_plugin_trust | 1": REPORTED,
    "scripts/plugin_manifest.py | get_doctor_version | 1": DEFAULT,
    "scripts/plugin_validator.py | get_doctor_version | 1": DEFAULT,
    _VALIDATE + "1": REPORTED,
    _VALIDATE + "2": REPORTED,
    _VALIDATE + "3": REPORTED,
    "scripts/plugin_validator.py | validate_config | 1": REPORTED,
    "scripts/validate_host_load.py | synthetic_package_import_context | 1": DEFAULT,
    "scripts/validate_host_load.py | check_package_imports | 1": REPORTED,
    "scripts/validate_host_load.py | check_prestartup_bootstrap | 1": REPORTED,
    "scripts/validate_host_load.py | check_prestartup_bootstrap | 2": CLEANUP,
    "scripts/validate_host_load.py | check_import_policy | 1": REPORTED,
    "services/admin_guard.py | is_loopback_request | 1": DEFAULT,
    "services/admin_guard.py | is_loopback_request | 2": REPORTED,
    "services/community_feedback.py | _safe_int | 1": DEFAULT,
    "services/diagnostics/checks/env_deps.py | _get_env_info | 1": HOST,
    "services/diagnostics/checks/model_assets.py | _sanitize_path_for_display | 1": DEFAULT,
    "services/diagnostics/checks/model_assets.py | _check_file_readable | 1": REPORTED,
    "services/diagnostics/checks/signature_packs.py | _to_severity | 1": DEFAULT,
    "services/diagnostics/checks/signature_packs.py | _to_category | 1": DEFAULT,
    "services/diagnostics/checks/signature_packs.py | _string_widget_match | 1": DEFAULT,
    "services/diagnostics/known_nodes.py | _host_registry | 1": HOST,
    "services/diagnostics/known_nodes.py | is_known_node_type | 1": DEFAULT,
    "services/dynamic_vram_advisory.py | replay_host_dynamic_vram_advisory | 1": HOST,
    "services/node_health.py | NodeHealthService.calculate_node_failures | 1": DEFAULT,
    "services/prompt_composer.py | PromptComposer._format_workflow | 1": DEFAULT,
    "services/routes.py | _optional_json_payload | 1": DEFAULT,
    "services/secret_store.py | SecretStore._chmod_0600_best_effort | 1": HOST,
    "services/secret_store.py | SecretStore._load_state | 1": REPORTED,
    "session_manager.py | _sync_close_session | 1": SHUTDOWN,
    "session_manager.py | _sync_close_session | 2": SHUTDOWN,
    "statistics.py | StatisticsCalculator.calculate.weight | 1": DEFAULT,
    _CALC + "_count_patterns | 1": DEFAULT,
    _CALC + "_count_categories | 1": DEFAULT,
    _CALC + "_get_top_patterns | 1": DEFAULT,
    _CALC + "_calculate_resolution_rate | 1": DEFAULT,
    _CALC + "_calculate_trend | 1": DEFAULT,
    "system_info.py | _run_pip_list | 1": REPORTED,
    "system_info.py | _detect_runtime_environment | 1": REPORTED,
    "telemetry.py | <module> | 1": HOST,
    "telemetry.py | get_doctor_data_dir | 1": HOST,
    "telemetry.py | get_doctor_data_dir | 2": REPORTED,
}


@pytest.fixture(scope="module")
def sources() -> Dict[str, str]:
    return _tracked_sources()


@pytest.fixture(scope="module")
def found(sources) -> List[str]:
    return [key for name, source in sources.items() for key in silent_handlers(source, name)]


def test_every_silent_handler_has_a_written_reason(found):
    assert problems(found, SILENT) == set()


def test_every_reason_is_one_of_the_known_ones():
    assert set(SILENT.values()) <= REASONS


def test_no_bare_except_is_left(sources):
    bare = [
        f"{name}:{node.lineno}"
        for name, source in sources.items()
        for node in ast.walk(ast.parse(source))
        if isinstance(node, ast.ExceptHandler) and node.type is None
    ]

    assert bare == []


_SAMPLE = """
def keeps_quiet():
    try:
        work()
    except Exception:
        pass
"""


def test_the_guard_notices_a_new_silent_handler_a_missing_entry_and_a_removed_handler():
    key = "sample.py | keeps_quiet | 1"
    assert silent_handlers(_SAMPLE, "sample.py") == [key]
    assert problems([key], {key: CLEANUP}) == set()
    assert problems([key, "sample.py | keeps_quiet | 2"], {key: CLEANUP}) == {
        "not listed: sample.py | keeps_quiet | 2"
    }
    assert problems([key], {}) == {f"not listed: {key}"}
    assert problems([], {key: CLEANUP}) == {f"no such handler: {key}"}


@pytest.mark.parametrize(
    ("statement", "silent"),
    [
        ("pass", True),
        ("return None", True),
        ("value = 1", True),
        ("return web.json_response({'success': True})", True),
        ("logger.debug('x')", False),
        ("emit_doctor_log('x')", False),
        ("raise", False),
        ("return _error_response('x', status=500)", False),
    ],
)
def test_the_guard_tells_a_silent_handler_from_one_that_speaks(statement, silent):
    source = _SAMPLE.replace("pass", statement)

    assert bool(silent_handlers(source, "sample.py")) is silent
