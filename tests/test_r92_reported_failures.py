"""Failures that broad handlers hid: unreadable history, one unknown config key, one composite node id, and
writes that did not happen.

Each case states what the user gets, not which handler changed.
"""

from __future__ import annotations

import contextlib
from pathlib import Path
from typing import Iterator

import pytest

import config as doctor_config
from history_store import HistoryEntry, HistoryStore
from services.workflow_pruner import PruneConfig, WorkflowPruner
from tests.doctor_route_harness import DoctorRouteHarness
from tests.route_contract_support import history_size, seed_history

SYNTHETIC_KEY = "R92-SYNTHETIC-SIGNATURE-KEY"  # pragma: allowlist secret
TIMESTAMP = "2026-01-01T00:00:00"


def _entry(error: str) -> HistoryEntry:
    return HistoryEntry(timestamp=TIMESTAMP, error=error, suggestion={})


@pytest.mark.parametrize(
    "content",
    [b'[{"timestamp": "t", "error": "\xff"}]', b'[{"timestamp": "t", "error": "\xe4\xb8', b'[{"timestamp": ',
     b'{"entries": []}'],
    ids=["invalid-byte", "cut-off-character", "broken-json", "not-a-list"],
)
def test_a_damaged_history_file_is_moved_aside_and_recording_goes_on(tmp_path, content):
    path = tmp_path / "error_history.json"
    path.write_bytes(content)

    HistoryStore(str(path)).append(_entry("SyntheticError: after the damage"))

    assert [entry["error"] for entry in HistoryStore(str(path)).get_all()] == ["SyntheticError: after the damage"]
    assert [moved.read_bytes() for moved in tmp_path.glob("error_history.json.corrupt-*")] == [content]


def test_a_telemetry_file_that_is_not_utf8_does_not_break_the_store(tmp_path):
    from telemetry import TelemetryStore

    path = tmp_path / "telemetry.json"
    path.write_bytes(b'[{"label": "\xff"}]')

    assert TelemetryStore(str(path), enabled=True).get_buffer() == []


@pytest.mark.parametrize(
    "unknown",
    ["made_up_key", "plugins_signature_required", "Plugin_signature_required", "enabled_community_plugins"],
)
def test_an_unknown_config_key_keeps_the_known_settings_and_plugins_off(tmp_path, monkeypatch, capsys, caplog,
                                                                         unknown):
    path = tmp_path / "config.json"
    path.write_text(
        '{"history_size": 7, "enable_community_plugins": true, '
        f'"plugin_signature_key": "{SYNTHETIC_KEY}", "{unknown}": true}}',
        encoding="utf-8",
    )
    monkeypatch.setattr(doctor_config, "_get_config_path_candidates", lambda: [str(path)])

    loaded = doctor_config.load_config()

    output = caplog.text + "".join(capsys.readouterr())
    assert loaded.history_size == 7
    assert loaded.enable_community_plugins is False
    assert unknown in output
    assert SYNTHETIC_KEY not in output


def test_one_composite_node_id_does_not_stop_the_fallback_pruning():
    workflow = {str(number): {"class_type": "Synthetic", "inputs": {}} for number in range(1, 201)}
    workflow["12:3"] = {"class_type": "Synthetic", "inputs": {}}
    settings = PruneConfig()

    result = WorkflowPruner().prune(workflow, "999999", settings)

    assert len(result.pruned_workflow_json) == settings.fallback_recent_nodes_count
    assert "200" in result.pruned_workflow_json


#: A lone surrogate: what a file name that is not UTF-8 decodes to on Linux, or a JSON escape in a workflow.
LONE = "name-\udcff"


def test_an_entry_with_a_lone_surrogate_does_not_stop_the_history(tmp_path):
    path = tmp_path / "error_history.json"
    store = HistoryStore(str(path))

    store.append(_entry(f"SyntheticError: {LONE}"))
    store.append(HistoryEntry(timestamp="2026-01-02T00:00:00", error="SyntheticError: after", suggestion={}))

    # `get_all` lists the newest first.
    assert [entry["error"] for entry in HistoryStore(str(path)).get_all()] == [
        "SyntheticError: after",
        f"SyntheticError: {LONE}",
    ]


def test_a_report_with_a_lone_surrogate_does_not_stop_the_diagnostics_store(tmp_path):
    from services.diagnostics.store import DiagnosticsStore
    from services.time_utils import utc_isoformat

    store = DiagnosticsStore(storage_dir=str(tmp_path))
    for report_id, title in (("first", LONE), ("second", "after")):
        store._reports[report_id] = {"report_id": report_id, "timestamp": utc_isoformat(),
                                     "issues": [{"issue_id": report_id, "title": title}]}
        store._save()  # the reload below says whether it was written

    reloaded = DiagnosticsStore(storage_dir=str(tmp_path))
    assert {key: value["issues"][0]["title"] for key, value in reloaded._reports.items()} == {
        "first": LONE,
        "second": "after",
    }


def test_a_telemetry_label_with_a_lone_surrogate_does_not_stop_the_store(tmp_path):
    from telemetry import TelemetryStore

    path = tmp_path / "telemetry.json"
    store = TelemetryStore(str(path), enabled=True)

    for label in (LONE, "after"):
        assert store.track({"category": "session", "action": "start", "label": label})[0] is True

    reloaded = TelemetryStore(str(path), enabled=True)
    assert [event["label"] for event in reloaded.get_buffer()] == [LONE, "after"]
    reloaded.export_json().encode("utf-8")


@pytest.fixture(scope="module")
def harness() -> Iterator[DoctorRouteHarness]:
    with DoctorRouteHarness() as active:
        yield active


@contextlib.contextmanager
def _unwritable(temporary: Path) -> Iterator[None]:
    """A directory where the store puts its temporary file: the real write fails with OSError."""
    temporary.mkdir()
    try:
        yield
    finally:
        temporary.rmdir()


def _post(harness: DoctorRouteHarness, path: str, body: dict):
    async def scenario(client):
        response = await client.post(path, json=body)
        return response.status, await response.json()

    return harness.run(scenario)


def _history(harness: DoctorRouteHarness) -> Path:
    harness.module("logger").clear_analysis_history()
    seed_history(harness)
    return Path(harness.module("logger")._get_history_store()._filepath)


@pytest.mark.parametrize("route", ["/debugger/clear_history", "/doctor/statistics/reset"])
def test_a_history_clear_that_was_not_written_is_not_a_success(harness, route):
    path = _history(harness)
    assert _post(harness, route, {})[0] == 200
    path = _history(harness)
    before = path.read_bytes()

    with _unwritable(Path(f"{path}.tmp")):
        status, body = _post(harness, route, {})

    assert path.read_bytes() == before
    assert (status, body["success"]) == (500, False)
    assert body["error"] == "clear_history_failed"


def test_a_resolution_status_that_was_not_written_is_not_a_success(harness):
    path = _history(harness)
    request = {"timestamp": TIMESTAMP, "status": "resolved"}
    assert _post(harness, "/doctor/mark_resolved", request)[0] == 200
    path = _history(harness)
    before = path.read_bytes()

    with _unwritable(Path(f"{path}.tmp")):
        status, body = _post(harness, "/doctor/mark_resolved", request)

    assert path.read_bytes() == before
    assert (status, body["success"]) == (500, False)
    assert body["error"] == "status_not_saved"
    assert history_size(harness) == 1


def test_a_telemetry_clear_that_was_not_written_is_not_a_success(harness):
    store = harness.module("telemetry").get_telemetry_store()
    path = Path(store._filepath)
    path.parent.mkdir(parents=True, exist_ok=True)
    assert _post(harness, "/doctor/telemetry/clear", {})[0] == 200
    before = path.read_bytes()

    with _unwritable(Path(f"{path}.tmp")):
        status, body = _post(harness, "/doctor/telemetry/clear", {})

    assert path.read_bytes() == before
    assert (status, body["success"]) == (500, False)
    assert body["error"] == "telemetry_clear_failed"


def test_an_issue_status_that_was_not_written_is_not_a_success(harness):
    store = harness.module("services.diagnostics.store").get_diagnostics_store()
    store._reports["r92-report"] = {"report_id": "r92-report", "issues": [{"issue_id": "r92-issue"}]}
    request = {"report_id": "r92-report", "issue_id": "r92-issue", "status": "acknowledged"}
    assert _post(harness, "/doctor/health_ack", request)[0] == 200
    before = store.store_path.read_bytes()
    request["status"] = "ignored"

    with _unwritable(store.store_path.with_suffix(".tmp")):
        status, body = _post(harness, "/doctor/health_ack", request)

    assert store.store_path.read_bytes() == before
    assert (status, body["success"]) == (500, False)
    assert body["error"] == "status_not_saved"
