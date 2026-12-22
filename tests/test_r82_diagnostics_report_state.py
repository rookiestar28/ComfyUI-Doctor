"""R82: diagnostics report state - result reuse, acknowledgement statuses, scoring and overlapping findings.

Before the fix the 60 s result cache never hit from the sidebar (the workflow hash contained a per-click
timestamp) and would have served stale statuses if it did; acknowledged and ignored statuses read ``open``
on every route response; the score ignored statuses; the lint and performance checks both flagged the same
latent-image setting; the VRAM issue id hashed a float ratio; and the status map was never pruned.

Route tests run the real handlers through ``DoctorRouteHarness`` with synthetic checks, so the findings
and their ids are deterministic. The overlap matrix runs the real checks.
"""

from __future__ import annotations

import asyncio
import platform
import sys
import types
from datetime import timedelta
from unittest.mock import patch

import pytest

pytest.importorskip("aiohttp")

from services.diagnostics.checks import runtime_performance, workflow_lint  # noqa: E402
from services.diagnostics.models import (  # noqa: E402
    DiagnosticsScope,
    HealthCheckRequest,
    HealthIssue,
    HealthReport,
    IssueCategory,
    IssueSeverity,
    IssueStatus,
    IssueTarget,
)
from services.diagnostics.runner import DiagnosticsRunner  # noqa: E402
from services.time_utils import utc_isoformat, utc_now  # noqa: E402
from tests.diagnostics_test_support import health_body, isolated_runner, make_issue  # noqa: E402
from tests.doctor_route_harness import DoctorRouteHarness  # noqa: E402

A, B = "r82-issue-a", "r82-issue-b"


async def _call(client, method, path, **kwargs):
    response = await client.request(method, path, **kwargs)
    return response.status, await response.json()


def _statuses(report):
    return {issue["issue_id"]: issue["status"] for issue in report["issues"]}


def _two_findings(models):
    async def check(workflow, request):
        return [make_issue(A, models=models), make_issue(B, models=models)]

    return check


# ---------------------------------------------------------------------------------------------- T1
def test_r82_t1_identical_runs_are_not_reused_and_the_hash_ignores_doctor_metadata():
    calls = []

    async def counting(workflow, request):
        calls.append(1)
        return []

    runner = DiagnosticsRunner()
    runner.register_check("counting", counting)
    request = HealthCheckRequest(workflow={"nodes": [], "links": []}, include_intent=False)
    asyncio.run(runner.run(request))
    asyncio.run(runner.run(request))
    assert len(calls) == 2, "a manual run must reflect current host state, so no result is reused"

    node = {"id": 1, "type": "EmptyLatentImage", "widgets_values": [512, 512, 1]}
    first = {"nodes": [node], "links": [], "extra": {"doctor_metadata": {"timestamp": 1, "privacy_mode": "basic"}}}
    second = {"nodes": [node], "links": [], "extra": {"doctor_metadata": {"timestamp": 2, "privacy_mode": "strict"}}}
    other = {"nodes": [{**node, "widgets_values": [512, 512, 2]}], "links": []}
    assert runner.compute_workflow_hash(first) == runner.compute_workflow_hash(second)
    assert runner.compute_workflow_hash(first) != runner.compute_workflow_hash(other)


# ---------------------------------------------------------------------------------------------- T2 / T7
def test_r82_t2_statuses_survive_reruns_restarts_and_every_read_path():
    with DoctorRouteHarness() as harness:
        models = harness.module("services.diagnostics.models")
        runner_module = harness.module("services.diagnostics.runner")
        store_module = harness.module("services.diagnostics.store")
        runner = runner_module.get_diagnostics_runner()
        store = store_module.get_diagnostics_store()

        async def scenario(client):
            status, body = await _call(client, "POST", "/doctor/health_check", json=health_body())
            first = body["report"]
            assert status == 200 and first["health_score"] == 80

            for issue_id, value in ((A, "ignored"), (B, "acknowledged")):
                status, _ = await _call(
                    client, "POST", "/doctor/health_ack",
                    json={"report_id": first["report_id"], "issue_id": issue_id, "status": value},
                )
                assert status == 200

            # R82-T7 read-back: right after the ack, with no re-run.
            _, body = await _call(client, "GET", "/doctor/health_report")
            assert _statuses(body["report"]) == {A: "ignored", B: "acknowledged"}
            assert body["report"]["health_score"] == 90

            # A re-run keeps the statuses (the sidebar re-runs on every click).
            _, body = await _call(client, "POST", "/doctor/health_check", json=health_body())
            second = body["report"]
            assert _statuses(second) == {A: "ignored", B: "acknowledged"}
            assert second["health_score"] == 90
            assert second["counts"] == {"critical": 0, "warning": 1, "info": 0}
            assert second["status_counts"] == {"open": 0, "acknowledged": 1, "ignored": 1, "resolved": 0}

            # History is recomputed on read: a status change moves the score of past runs too.
            _, body = await _call(client, "GET", "/doctor/health_history")
            assert [row["health_score"] for row in body["history"]] == [90, 90]

            # Fallback path (no in-memory report) agrees with the warm path.
            runner._last_report = None
            _, body = await _call(client, "GET", "/doctor/health_report")
            assert body.get("source") == "history"
            assert _statuses(body["report"]) == {A: "ignored", B: "acknowledged"}
            return second["report_id"]

        with isolated_runner(runner, {"two": _two_findings(models)}):
            report_id = harness.run(scenario)

        # Restart: a new store instance on the same directory keeps the statuses.
        restarted = store_module.DiagnosticsStore(storage_dir=str(store.storage_dir))
        assert restarted.get_issue_status(A) == models.IssueStatus.IGNORED
        assert _statuses(restarted.get_report(report_id)) == {A: "ignored", B: "acknowledged"}


# ---------------------------------------------------------------------------------------------- T3
def test_r82_t3_scoring_excludes_ignored_and_resolved_and_a_redetected_resolved_issue_reopens():
    def issue(status):
        return HealthIssue(
            issue_id="x", category=IssueCategory.PERFORMANCE, severity=IssueSeverity.WARNING,
            title="t", summary="s", target=IssueTarget(setting="x"), status=status,
        )

    assert HealthReport.compute_health_score([issue(IssueStatus.OPEN)]) == 90
    assert HealthReport.compute_health_score([issue(IssueStatus.ACKNOWLEDGED)]) == 90
    assert HealthReport.compute_health_score([issue(IssueStatus.IGNORED)]) == 100
    assert HealthReport.compute_health_score([issue(IssueStatus.RESOLVED)]) == 100

    with DoctorRouteHarness() as harness:
        models = harness.module("services.diagnostics.models")
        runner = harness.module("services.diagnostics.runner").get_diagnostics_runner()
        store = harness.module("services.diagnostics.store").get_diagnostics_store()

        async def ack(client, report_id, issue_id, value):
            status, _ = await _call(
                client, "POST", "/doctor/health_ack",
                json={"report_id": report_id, "issue_id": issue_id, "status": value},
            )
            assert status == 200

        async def scenario(client):
            _, body = await _call(client, "POST", "/doctor/health_check", json=health_body())
            report_id = body["report"]["report_id"]
            assert body["report"]["health_score"] == 80

            await ack(client, report_id, A, "resolved")
            _, body = await _call(client, "GET", "/doctor/health_report")
            assert body["report"]["health_score"] == 90, "a resolved issue must not be scored while it is resolved"
            await ack(client, report_id, B, "ignored")
            await ack(client, report_id, B, "acknowledged")
            _, body = await _call(client, "GET", "/doctor/health_report")
            assert body["report"]["health_score"] == 90, "an acknowledged issue still counts"

            # The same check still detects A: a resolved issue that is still present re-opens.
            _, body = await _call(client, "POST", "/doctor/health_check", json=health_body())
            assert _statuses(body["report"]) == {A: "open", B: "acknowledged"}
            assert body["report"]["health_score"] == 80
            assert store.get_issue_status(A) is None

        with isolated_runner(runner, {"two": _two_findings(models)}):
            harness.run(scenario)


# ---------------------------------------------------------------------------------------------- T4
_NO_GPU = {"gpu_memory_gb": 0, "cuda_available": False}
LINT_LATENT_TITLES = {"Very High Resolution Width", "Very High Resolution Height", "Very High Batch Size"}


def _latent(node_type, width, height, batch):
    return {"nodes": [{"id": 1, "type": node_type, "widgets_values": [width, height, batch]}], "links": []}


def _run_check(check, workflow):
    return asyncio.run(check(workflow, HealthCheckRequest(workflow=workflow, include_intent=False)))


# (node type, width, height, batch) -> exactly these performance findings, one owner per setting.
OVERLAP_MATRIX = [
    ("EmptyLatentImage", 512, 512, 16, []),
    ("EmptyLatentImage", 512, 512, 17, ["Very High Batch Size"]),
    ("EmptyLatentImage", 512, 512, 31, ["Very High Batch Size"]),
    ("EmptyLatentImage", 512, 512, 32, ["Review Batch Size"]),
    ("EmptyLatentImage", 512, 512, 63, ["Review Batch Size"]),
    ("EmptyLatentImage", 512, 512, 64, ["Review Batch Size"]),
    ("EmptyLatentImage", 512, 512, 128, ["Review Batch Size"]),
    ("EmptyLatentImage", 1024, 1024, 1, []),
    ("EmptyLatentImage", 2048, 2048, 1, ["High Resolution"]),
    ("EmptyLatentImage", 4096, 4096, 1, ["Extreme Resolution Detected"]),
    ("EmptyLatentImage", 4097, 4097, 1, ["Extreme Resolution Detected"]),
    ("EmptyLatentImage", 8192, 64, 1, ["Very High Resolution Side"]),
    ("EmptyLatentImage", 8192, 1024, 1, ["Very High Resolution Side"]),
    ("EmptyLatentImage", 4097, 4097, 32, ["Extreme Resolution Detected", "Review Batch Size"]),
    ("EmptySD3LatentImage", 4096, 4096, 1, ["Extreme Resolution Detected"]),
    ("EmptySD3LatentImage", 512, 512, 20, ["Very High Batch Size"]),
]


@pytest.mark.parametrize("node_type,width,height,batch,expected", OVERLAP_MATRIX)
def test_r82_t4_one_owner_and_one_finding_per_latent_setting(node_type, width, height, batch, expected):
    workflow = _latent(node_type, width, height, batch)
    with patch.object(runtime_performance, "_get_env_info", return_value=dict(_NO_GPU)):
        perf = _run_check(runtime_performance.check_runtime_performance, workflow)
    lint = _run_check(workflow_lint.check_workflow_lint, workflow)
    # Only the three latent resource rules move to the performance check. Other lint findings stay as
    # they are (for example "Unknown Node Type" for a node outside the known-node registry).
    assert [issue.title for issue in lint if issue.title in LINT_LATENT_TITLES] == [], (
        "lint must no longer flag latent resource settings"
    )
    assert sorted(issue.title for issue in perf) == sorted(expected)


def test_r82_t4_vram_estimate_is_evidence_on_a_size_finding_and_standalone_otherwise():
    with patch.object(runtime_performance, "_get_env_info", return_value={"gpu_memory_gb": 8.0, "cuda_available": True}):
        folded = _run_check(runtime_performance.check_runtime_performance, _latent("EmptyLatentImage", 512, 512, 32))
    assert [issue.title for issue in folded] == ["Review Batch Size"]
    assert any("VRAM" in line for line in folded[0].evidence)

    with patch.object(runtime_performance, "_get_env_info", return_value={"gpu_memory_gb": 4.0, "cuda_available": True}):
        standalone = _run_check(runtime_performance.check_runtime_performance, _latent("EmptyLatentImage", 1024, 1024, 4))
    assert [issue.title for issue in standalone] == ["High Risk of Out-of-Memory (OOM)"]


# ---------------------------------------------------------------------------------------------- T5
def test_r82_t5_vram_issue_id_depends_on_integer_inputs_only():
    workflow = _latent("EmptyLatentImage", 1024, 1024, 4)

    def standalone_id(vram_gb):
        with patch.object(runtime_performance, "_get_env_info", return_value={"gpu_memory_gb": vram_gb, "cuda_available": True}):
            issues = _run_check(runtime_performance.check_runtime_performance, workflow)
        return [issue.issue_id for issue in issues if "Out-of-Memory" in issue.title]

    first = standalone_id(4.0)
    assert len(first) == 1
    assert standalone_id(4.0) == first
    assert standalone_id(4.001) == first, "a float jitter in the device report must not change the issue id"


# ---------------------------------------------------------------------------------------------- T6
def _report(index, issue_ids):
    return HealthReport(
        report_id=f"report-{index}",
        timestamp=utc_isoformat(utc_now() + timedelta(seconds=index)),
        duration_ms=1,
        scope=DiagnosticsScope.MANUAL,
        workflow_hash="hash",
        health_score=90,
        counts=HealthReport.count_issues([]),
        issues=[make_issue(issue_id) for issue_id in issue_ids],
    )


def test_r82_t6_status_map_keeps_only_non_open_ids_of_retained_reports(tmp_path):
    from services.diagnostics.store import DiagnosticsStore

    store = DiagnosticsStore(storage_dir=str(tmp_path), max_reports=2)
    store.save_report(_report(1, ["only-in-old"]))
    assert store.get_issue_status("only-in-old") is None, "an open issue needs no stored status"
    assert store.update_issue_status("report-1", "only-in-old", IssueStatus.IGNORED)
    assert store.get_issue_status("only-in-old") == IssueStatus.IGNORED

    store.save_report(_report(2, ["kept"]))
    assert store.get_issue_status("only-in-old") == IssueStatus.IGNORED
    store.save_report(_report(3, ["kept"]))  # retention drops report-1
    assert store.get_report("report-1") is None
    assert store.get_issue_status("only-in-old") is None, "the status map must follow retention"

    assert store.update_issue_status("report-2", "kept", IssueStatus.ACKNOWLEDGED)
    assert store.update_issue_status("report-2", "kept", IssueStatus.OPEN)
    assert store.get_issue_status("kept") is None, "open means absent"


# ---------------------------------------------------------------------------------------------- T7
def test_r82_t7_ack_validates_status_and_reopens_on_open():
    with DoctorRouteHarness() as harness:
        models = harness.module("services.diagnostics.models")
        runner = harness.module("services.diagnostics.runner").get_diagnostics_runner()
        store = harness.module("services.diagnostics.store").get_diagnostics_store()

        async def scenario(client):
            _, body = await _call(client, "POST", "/doctor/health_check", json=health_body())
            report_id = body["report"]["report_id"]

            def ack(**payload):
                return _call(client, "POST", "/doctor/health_ack", json={"report_id": report_id, "issue_id": A, **payload})

            for bad in ("ignore-typo", "", 123, ["ignored"], None):
                status, body = await ack(status=bad)
                assert (status, body.get("error")) == (400, "invalid_status"), bad
                assert store.get_issue_status(A) is None, f"{bad!r} must store nothing"

            status, _ = await ack()  # a missing status keeps the documented default
            assert status == 200 and store.get_issue_status(A) == models.IssueStatus.ACKNOWLEDGED
            status, _ = await ack(status="open")
            assert status == 200 and store.get_issue_status(A) is None
            _, body = await _call(client, "GET", "/doctor/health_report")
            assert _statuses(body["report"])[A] == "open"

        with isolated_runner(runner, {"two": _two_findings(models)}):
            harness.run(scenario)


# ---------------------------------------------------------------------------------------------- T8
_BATCH = "Review Batch Size"
_TRITON = "Triton Not Installed"


# IMPORTANT: name the platform in every case. The Triton advisory (INFO, 2 points) belongs to CUDA hosts other
# than Windows, so a case without a platform passes on Windows and fails on Linux CI.
@pytest.mark.parametrize(
    "cuda,vram_gb,host_system,triton,titles,score",
    [
        (False, 0.0, "Windows", False, [_BATCH], 90),
        (True, 8.0, "Windows", False, [_BATCH], 90),
        (False, 0.0, "Linux", False, [_BATCH], 90),
        (True, 8.0, "Linux", False, [_TRITON, _BATCH], 88),
        (True, 8.0, "Linux", True, [_BATCH], 90),
    ],
)
def test_r82_t8_one_setting_costs_one_warning_through_the_route(cuda, vram_gb, host_system, triton, titles, score):
    workflow = {
        "nodes": [{"id": 7, "type": "EmptyLatentImage", "widgets_values": [512, 512, 32]}],
        "links": [],
        "extra": {"doctor_metadata": {"privacy_mode": "basic", "base_url": "", "llm_model": "", "timestamp": 1}},
    }
    with DoctorRouteHarness() as harness:
        assert harness.configure_torch(cuda=cuda, vram_gb=vram_gb, host_system=host_system, triton=triton)
        response = harness.request("POST", "/doctor/health_check", json=health_body(workflow))
    report = response.json()["report"]
    assert [issue["title"] for issue in report["issues"]] == titles
    assert report["health_score"] == score
    assert report.get("partial") is False


# ---------------------------------------------------------------------------------------------- CR-1
def _legacy_store_file(directory):
    """A history file as an earlier version wrote it: no partial, incomplete_checks or status_counts."""
    import json

    report = {
        "report_id": "legacy-1",
        "timestamp": utc_isoformat(utc_now()),
        "duration_ms": 5,
        "scope": "manual",
        "workflow_hash": "legacyhash",
        "health_score": 90,
        "counts": {"critical": 0, "warning": 1, "info": 0},
        "issues": [{
            "issue_id": "legacy-issue", "category": "performance", "severity": "warning",
            "title": "t", "summary": "s", "status": "open", "evidence": [], "recommendation": [],
        }],
    }
    path = directory / "diagnostics_history.json"
    path.write_text(json.dumps({
        "reports": {"legacy-1": report},
        # Older versions also seeded an `open` entry for every issue; it must be read as absent.
        "issue_status": {"legacy-issue": "open"},
    }), encoding="utf-8")
    return path


def test_r82_cr1_a_report_stored_before_the_upgrade_reads_as_complete(tmp_path):
    from services.diagnostics.store import DiagnosticsStore

    _legacy_store_file(tmp_path)
    store = DiagnosticsStore(storage_dir=str(tmp_path))
    assert store.get_issue_status("legacy-issue") is None, "a legacy open entry means absent"

    report = store.get_report("legacy-1")
    assert report["partial"] is False and report["incomplete_checks"] == []
    assert report["status_counts"] == {"open": 1, "acknowledged": 0, "ignored": 0, "resolved": 0}
    assert report["health_score"] == 90

    [row] = store.get_history()
    assert row["status_counts"]["open"] == 1 and row["health_score"] == 90


def test_r82_cr1_the_last_report_route_serves_a_legacy_report_with_the_new_fields(tmp_path):
    with DoctorRouteHarness() as harness:
        runner = harness.module("services.diagnostics.runner").get_diagnostics_runner()
        store = harness.module("services.diagnostics.store").get_diagnostics_store()
        _legacy_store_file(store.storage_dir)
        store._load()
        runner._last_report = None

        async def scenario(client):
            _, body = await _call(client, "GET", "/doctor/health_report")
            return body

        body = harness.run(scenario)

    assert body.get("source") == "history"
    assert body["report"]["partial"] is False and body["report"]["incomplete_checks"] == []
    assert body["report"]["status_counts"]["open"] == 1


# ---------------------------------------------------------------------------------------------- T9
def test_r82_t9_configure_torch_does_not_leak_into_later_harnesses():
    """The torch stub outlives one harness when another test left it in ``sys.modules``.

    The full suite hit this: a CUDA-configured stub (``is_available`` true, no ``device_count``) stayed
    behind and every later harness failed in the package's startup banner. ``configure_torch`` must leave
    the stub exactly as it found it when the harness exits.
    """
    stock_cuda = types.SimpleNamespace(is_available=lambda: False)
    stub = types.ModuleType("torch")
    stub.__version__ = "0.0-harness-stub"
    stub.cuda = stock_cuda
    previous = sys.modules.get("torch")
    sys.modules["torch"] = stub
    try:
        triton_before = sys.modules.get("triton", "absent")
        system_before = platform.system()
        with DoctorRouteHarness() as harness:
            assert harness.configure_torch(cuda=True, vram_gb=8.0, host_system="Other", triton=True)
            assert stub.cuda.is_available() is True
            assert stub.cuda.device_count() == 1
            assert platform.system() == system_before, "the real platform module must stay untouched"
        assert sys.modules.get("triton", "absent") == triton_before
        assert sys.modules.get("torch") is stub
        assert stub.__version__ == "0.0-harness-stub"
        assert stub.cuda is stock_cuda
        assert not hasattr(stub, "backends")
        assert not hasattr(stub, "version")
        assert not hasattr(stub, "_doctor_harness_stub")
    finally:
        if previous is None:
            sys.modules.pop("torch", None)
        else:
            sys.modules["torch"] = previous
