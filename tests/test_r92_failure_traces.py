"""Failures that change what the user gets leave one line: a fixed sentence and the exception type.

Each case forces one site to fail with an error whose text is synthetic "private" data, then checks that the
line names the type and not the text, and that a site that says so once does not repeat itself.
"""

from __future__ import annotations

import collections
import logging
import sys
import types
from unittest.mock import MagicMock

import pytest

import logger as doctor_logger
from services import warn_once

PRIVATE = "SYNTHETIC-PRIVATE-DETAIL"


def _raise(error_type=RuntimeError):
    def raising(*_args, **_kwargs):
        raise error_type(PRIVATE)

    return raising


@pytest.fixture(autouse=True)
def fresh_state(monkeypatch):
    monkeypatch.setattr(warn_once, "_seen", set())
    monkeypatch.setattr(doctor_logger, "_original_stderr", None)
    monkeypatch.setattr(doctor_logger, "_analysis_history", collections.deque(maxlen=50))
    monkeypatch.setattr(doctor_logger, "_last_analysis", dict(doctor_logger._last_analysis))


def _lines(text: str):
    return [line for line in text.splitlines() if line.strip()]


def _one_line(text: str, type_name: str) -> None:
    lines = [line for line in _lines(text) if type_name in line]
    assert len(lines) == 1, text
    assert PRIVATE not in text


def test_a_resolution_status_that_cannot_be_saved(monkeypatch, capsys):
    monkeypatch.setattr(doctor_logger, "_get_history_store", _raise())

    for _ in range(2):
        assert doctor_logger.update_resolution_status("no-such-entry", "resolved") is False

    _one_line(capsys.readouterr().err, "RuntimeError")


def test_an_unreadable_history_shows_the_session_history_and_says_so(monkeypatch, capsys):
    monkeypatch.setattr(doctor_logger, "_get_history_store", _raise())

    for _ in range(2):
        assert doctor_logger.get_analysis_history() == []

    _one_line(capsys.readouterr().err, "RuntimeError")


@pytest.mark.parametrize("part", ["store", "queue", "processor"])
def test_a_clear_that_fails_names_the_type(monkeypatch, capsys, part):
    store, queue, processor = MagicMock(), MagicMock(), MagicMock()
    {"store": store.clear, "queue": queue.clear, "processor": processor.reset_traceback_state}[
        part
    ].side_effect = RuntimeError(PRIVATE)
    monkeypatch.setattr(doctor_logger, "_get_history_store", lambda: store)
    monkeypatch.setattr(doctor_logger, "_message_queue", queue)
    monkeypatch.setattr(doctor_logger, "_log_processor", processor)

    assert doctor_logger.clear_analysis_history() is False

    _one_line(capsys.readouterr().err, "RuntimeError")


def test_an_error_that_cannot_be_stored(monkeypatch, capsys):
    monkeypatch.setattr(doctor_logger, "_get_history_store", _raise(PermissionError))
    traceback = 'Traceback (most recent call last):\n  File "x.py", line 1, in <module>\nValueError: synthetic\n'

    for _ in range(2):
        doctor_logger.DoctorLogProcessor._record_analysis(MagicMock(), traceback, None)

    _one_line(capsys.readouterr().err, "PermissionError")


def test_a_repeated_error_that_cannot_be_merged_is_logged_at_debug(monkeypatch, caplog):
    internal = doctor_logger._doctor_internal_logger
    monkeypatch.setattr(internal, "handlers", [*internal.handlers, caplog.handler])
    monkeypatch.setattr(internal, "level", logging.DEBUG)
    monkeypatch.setattr(doctor_logger, "_get_history_store", lambda: MagicMock())
    traceback = 'Traceback (most recent call last):\n  File "x.py", line 1, in <module>\nValueError: synthetic\n'
    processor = MagicMock()
    processor._parse_ts.side_effect = OverflowError(PRIVATE)

    doctor_logger.DoctorLogProcessor._record_analysis(processor, traceback, None)

    assert "A repeated error was not merged (OverflowError)" in caplog.text
    assert PRIVATE not in caplog.text


def test_a_damaged_history_file_that_cannot_be_moved(tmp_path, monkeypatch, capsys):
    import history_store

    path = tmp_path / "error_history.json"
    path.write_bytes(b"{")
    monkeypatch.setattr(history_store.shutil, "move", _raise(PermissionError))

    assert history_store.HistoryStore(str(path)).get_all() == []

    output = "".join(capsys.readouterr())
    assert "could not be moved aside" in output and "PermissionError" in output
    assert PRIVATE not in output


def test_a_damaged_key_store_that_cannot_be_moved(tmp_path, caplog):
    from services.secret_store import SecretStore

    store = SecretStore(filepath=str(tmp_path / "secrets.json"))
    store._filepath = MagicMock()
    store._filepath.name = "secrets.json"
    store._filepath.rename.side_effect = PermissionError(PRIVATE)
    caplog.clear()  # the constructor may give its plaintext-mode notice, once per process

    store._rotate_corrupt_file()

    assert [record.levelno for record in caplog.records] == [logging.ERROR]
    _one_line(caplog.text, "PermissionError")
    assert "secrets.json" in caplog.text
    assert "was moved aside" not in caplog.text


def test_directories_that_cannot_be_resolved(tmp_path, monkeypatch, caplog):
    from services import doctor_paths

    monkeypatch.setattr(doctor_paths, "folder_paths", None)
    monkeypatch.setattr(doctor_paths, "_legacy_scan_warned", False)
    monkeypatch.setattr(doctor_paths, "_detect_comfy_root_from_extension", _raise())
    monkeypatch.setattr(doctor_paths.tempfile, "gettempdir", lambda: str(tmp_path))

    for _ in range(2):
        assert doctor_paths.get_doctor_data_dir().startswith(str(tmp_path))

    _one_line(caplog.text, "RuntimeError")


def test_pattern_ids_that_cannot_be_loaded(monkeypatch, capsys):
    import pattern_loader
    import telemetry

    monkeypatch.setattr(telemetry, "_pattern_cache", None)
    monkeypatch.setattr(pattern_loader, "get_pattern_loader", _raise())

    for _ in range(2):
        assert telemetry.get_pattern_allowlist() == set()

    _one_line("".join(capsys.readouterr()), "RuntimeError")


def test_old_telemetry_data_that_cannot_be_moved(tmp_path, monkeypatch, capsys):
    import telemetry

    legacy = tmp_path / "legacy.json"
    legacy.write_text("[]", encoding="utf-8")
    monkeypatch.setattr(telemetry, "_legacy_telemetry_path", lambda: str(legacy))
    monkeypatch.setattr(telemetry.os, "rename", _raise(PermissionError))

    for name in ("first.json", "second.json"):
        telemetry._migrate_legacy_telemetry_file(str(tmp_path / name))

    _one_line("".join(capsys.readouterr()), "PermissionError")


def test_a_workflow_that_is_no_json_is_named_in_the_trim_metadata():
    from services.token_budget import BudgetConfig, TokenBudgetService

    payload = {"messages": [], "error_context": {"traceback": "line\n" * 200, "workflow": "{not json"}}

    _, meta = TokenBudgetService().apply_token_budget(
        payload, True, BudgetConfig(soft_max_tokens=1, hard_max_tokens=1)
    )

    assert meta["trim"]["unparsed_workflow"] == "JSONDecodeError"


def test_model_folders_that_cannot_be_read(monkeypatch, caplog):
    from services.diagnostics.checks import model_assets

    stub = types.ModuleType("folder_paths")
    stub.get_folder_paths = _raise()
    stub.get_input_directory = _raise()
    stub.get_output_directory = _raise()
    monkeypatch.setitem(sys.modules, "folder_paths", stub)
    monkeypatch.setattr(model_assets, "_comfy_paths", None)
    monkeypatch.setattr(model_assets, "_comfy_extensions", None)

    model_assets._get_comfy_model_paths()

    assert "'checkpoints' model folder is not part of the asset check (RuntimeError)" in caplog.text
    assert "The input folder is not part of the asset check (RuntimeError)" in caplog.text
    assert "The output folder is not part of the asset check (RuntimeError)" in caplog.text
    assert PRIVATE not in caplog.text


def test_provider_settings_that_cannot_be_read(monkeypatch, caplog):
    import config
    from services.providers.base import BaseProviderAdapter

    monkeypatch.setattr(
        config.CONFIG, "guardrails", types.SimpleNamespace(PROVIDER_TIMEOUT_SECONDS=PRIVATE)
    )

    for _ in range(2):
        BaseProviderAdapter.__init__(MagicMock(), "synthetic")

    _one_line(caplog.text, "ValueError")


def test_logs_and_connections_that_cannot_be_read_are_logged_at_debug(monkeypatch, caplog):
    from services import log_ring_buffer, prompt_helpers
    from services.diagnostics import known_nodes

    class _Broken(logging.Handler):
        @property
        def buffer(self):
            raise RuntimeError(PRIVATE)

    monkeypatch.setattr(log_ring_buffer, "get_ring_buffer", _raise())
    monkeypatch.setattr(logging.getLogger("comfyui"), "handlers", [_Broken()])
    monkeypatch.setattr(known_nodes, "host_node_registry", _raise())
    caplog.set_level(logging.DEBUG, logger=prompt_helpers.logger.name)

    prompt_helpers.collect_error_context(
        {"node_id": "1"}, {"1": {"class_type": "Synthetic", "inputs": {}}}
    )

    assert "No execution logs for the prompt (RuntimeError)" in caplog.text
    assert "Missing connections of a node were not listed (RuntimeError)" in caplog.text
    assert PRIVATE not in caplog.text


def test_pattern_metadata_that_cannot_be_read_is_logged_at_debug(monkeypatch, caplog):
    from pipeline.context import AnalysisContext
    from pipeline.stages import pattern_matcher

    monkeypatch.setattr(pattern_matcher, "get_pattern_loader", _raise())
    caplog.set_level(logging.DEBUG, logger=pattern_matcher.logger.name)

    pattern_matcher.PatternMatcherStage._apply_suggestion(
        MagicMock(), AnalysisContext(traceback="x"), "synthetic_key", (), "builtin"
    )

    assert "No pattern metadata (RuntimeError)" in caplog.text
    assert PRIVATE not in caplog.text


def test_a_token_estimate_that_fails_is_logged_at_debug(caplog):
    from pipeline.context import AnalysisContext
    from pipeline.stages import llm_builder
    from services.workflow_pruner import WorkflowPruner

    pruner = MagicMock(spec=WorkflowPruner)
    pruner.estimate_tokens.side_effect = RuntimeError(PRIVATE)
    context = AnalysisContext(traceback="error")
    context.sanitized_traceback = "error"
    caplog.set_level(logging.DEBUG, logger=llm_builder.logger.name)

    llm_builder.LLMContextBuilderStage(workflow_pruner=pruner).process(context)

    assert "No token estimate (RuntimeError)" in caplog.text
    assert PRIVATE not in caplog.text
