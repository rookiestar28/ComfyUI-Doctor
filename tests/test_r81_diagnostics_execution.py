"""R81: diagnostics checks must not block the event loop, and their time limits must work.

Before the fix every check was an await-free ``async def``: the per-check and global ``wait_for``
limits could not preempt it, the checks ran back to back on ComfyUI's event loop, and on Python 3.12+
the global timer fired only after every check had finished and then discarded all results (a stored
report with zero issues and a score of 100).

These tests use only structural assertions and event-gated blockers (see ``diagnostics_test_support``);
any wall-clock bound carries a margin of at least one second. Budgets are injected on the runner instance.
"""

from __future__ import annotations

import ast
import asyncio
import copy
import inspect
import threading
import time

import pytest

pytest.importorskip("aiohttp")

from services.diagnostics import runner as runner_module  # noqa: E402
from services.diagnostics.checks import get_registered_checks, model_assets  # noqa: E402
from services.diagnostics.models import HealthCheckRequest  # noqa: E402
from services.diagnostics.runner import DiagnosticsRunner  # noqa: E402
from tests.diagnostics_test_support import (  # noqa: E402
    Gate,
    get_from_os_thread,
    health_body,
    isolated_runner,
    make_issue,
)
from tests.doctor_route_harness import DoctorRouteHarness  # noqa: E402


def _request() -> HealthCheckRequest:
    return HealthCheckRequest(workflow={"nodes": [], "links": []}, include_intent=False)


def _fresh_runner(checks, **budgets) -> DiagnosticsRunner:
    runner = DiagnosticsRunner()
    for name, check in checks.items():
        runner.register_check(name, check)
    for attribute, value in budgets.items():
        setattr(runner, attribute, value)
    return runner


def _incomplete(report) -> dict:
    return {entry["name"]: entry["reason"] for entry in report.to_dict().get("incomplete_checks", [])}


def test_r81_t1_event_loop_serves_requests_while_a_check_runs():
    """A blocked check must not stop the loop: a GET sent while it runs is answered before it ends.

    Base behavior: the check runs on the loop thread, so the GET cannot be served until the check's
    own cap ends it, and the response arrives after the check finished.
    """
    gate = Gate()
    outcome = {}

    async def blocking_check(workflow, request):
        gate.hold()
        return []

    with DoctorRouteHarness() as harness:
        runner = harness.module("services.diagnostics.runner").get_diagnostics_runner()

        def issue_get(port):
            assert gate.entered.wait(10.0), "the check never started"
            outcome["status"], outcome["returned_at"] = get_from_os_thread(port, "/doctor/health_history?limit=1")
            gate.release()

        async def scenario(client):
            getter = threading.Thread(target=issue_get, args=(client.port,), daemon=True)
            getter.start()
            response = await client.post("/doctor/health_check", json=health_body())
            outcome["post_status"] = response.status
            await asyncio.to_thread(getter.join, 10.0)

        try:
            with isolated_runner(runner, {"r81_blocker": blocking_check}):
                harness.run(scenario)
        finally:
            gate.release()

    assert outcome["post_status"] == 200
    assert outcome["status"] == 200
    assert not gate.timed_out, "the check ended by its own cap: the GET could not be served while the check ran"
    assert outcome["returned_at"] <= gate.finished_at


def test_r81_t2_global_budget_keeps_completed_results_and_labels_the_rest():
    gate = Gate(cap=1.5)

    async def fast(workflow, request):
        return [make_issue("fast-1")]

    async def blocker(workflow, request):
        gate.hold()
        return [make_issue("late")]

    runner = _fresh_runner(
        {"fast": fast, "b1": blocker, "b2": blocker, "b3": blocker},
        DEFAULT_GLOBAL_TIMEOUT_MS=300,
        DEFAULT_CHECK_TIMEOUT_MS=2000,
    )
    try:
        report = asyncio.run(runner.run(_request()))
    finally:
        gate.release()

    assert [issue.issue_id for issue in report.issues] == ["fast-1"], "a completed check's result was discarded"
    payload = report.to_dict()
    assert payload.get("partial") is True
    # The two blockers occupy both workers; the third never started (FIFO queue, two workers).
    assert _incomplete(report) == {"b1": "timeout", "b2": "timeout", "b3": "not_started"}
    assert payload["health_score"] == 90, "a partial report must score only what completed"


def test_r81_t3_per_check_deadline_keeps_a_late_result_and_global_expiry_abandons_a_stuck_check():
    """N-1: a check that returns after its own deadline but before global expiry is kept (reason
    ``deadline``); only a check still running at global expiry is ``timeout`` and abandoned."""

    async def cooperative(workflow, request):
        expired = getattr(runner_module, "diagnostics_deadline_expired", lambda: False)
        end = time.monotonic() + 0.6
        while time.monotonic() < end and not expired():
            time.sleep(0.01)
        return [make_issue("cooperative")]

    runner = _fresh_runner({"cooperative": cooperative}, DEFAULT_CHECK_TIMEOUT_MS=200, DEFAULT_GLOBAL_TIMEOUT_MS=5000)
    report = asyncio.run(runner.run(_request()))
    assert [issue.issue_id for issue in report.issues] == ["cooperative"]
    assert _incomplete(report) == {"cooperative": "deadline"}
    assert report.to_dict().get("partial") is True

    gate = Gate(cap=3.0)

    async def stuck(workflow, request):
        gate.hold()
        return [make_issue("never")]

    runner = _fresh_runner({"stuck": stuck}, DEFAULT_CHECK_TIMEOUT_MS=2000, DEFAULT_GLOBAL_TIMEOUT_MS=500)
    started = time.monotonic()
    try:
        report = asyncio.run(runner.run(_request()))
        elapsed = time.monotonic() - started
    finally:
        gate.release()
    assert _incomplete(report) == {"stuck": "timeout"}
    assert elapsed < 0.5 + 1.0, "the user's wait must stay bounded by the global budget"

    async def awaiting(workflow, request):
        await asyncio.sleep(10)
        return [make_issue("never")]

    runner = _fresh_runner({"awaiting": awaiting}, DEFAULT_CHECK_TIMEOUT_MS=200, DEFAULT_GLOBAL_TIMEOUT_MS=5000)
    started = time.monotonic()
    report = asyncio.run(runner.run(_request()))
    assert _incomplete(report) == {"awaiting": "timeout"}
    assert time.monotonic() - started < 0.2 + 1.0


def test_r81_t4_runs_are_single_flight_and_checks_run_on_a_bounded_pool():
    gate = Gate(cap=2.0)
    outcome = {}

    async def fast(workflow, request):
        return []

    class BlockingScorer:
        async def compute(self, workflow, workflow_hash):
            gate.hold()
            return None

    with DoctorRouteHarness() as harness:
        runner = harness.module("services.diagnostics.runner").get_diagnostics_runner()

        async def scenario(client):
            first = asyncio.ensure_future(client.post("/doctor/health_check", json=health_body(include_intent=True)))
            await asyncio.to_thread(gate.entered.wait, 10.0)
            second = await client.post("/doctor/health_check", json=health_body(include_intent=True))
            outcome["second_status"] = second.status
            outcome["second_body"] = await second.json()
            gate.release()
            outcome["first_status"] = (await first).status

        try:
            with isolated_runner(
                runner,
                {"fast": fast},
                intent_scorer=BlockingScorer(),
                DEFAULT_GLOBAL_TIMEOUT_MS=300,
                INTENT_TIMEOUT_MS=1500,
            ):
                harness.run(scenario)
        finally:
            gate.release()

    assert outcome["second_status"] == 409
    assert outcome["second_body"]["error"] == "diagnostics_busy"
    assert outcome["first_status"] == 200


def test_r81_t4_checks_run_on_named_worker_threads_never_more_than_two_at_once():
    lock = threading.Lock()
    state = {"running": 0, "max": 0, "threads": set()}
    hold = threading.Event()

    async def tracked(workflow, request):
        with lock:
            state["running"] += 1
            state["max"] = max(state["max"], state["running"])
            state["threads"].add(threading.current_thread().name)
        hold.wait(0.15)
        with lock:
            state["running"] -= 1
        return []

    runner = _fresh_runner({f"c{index}": tracked for index in range(5)})
    asyncio.run(runner.run(_request()))

    assert all(name.startswith("doctor-diag") for name in state["threads"]), state["threads"]
    assert state["max"] == 2, "checks must run in parallel on exactly two workers"


def test_r81_t5_report_is_saved_off_the_event_loop_thread():
    loop_thread = threading.get_ident()
    seen = {}

    async def fast(workflow, request):
        return [make_issue("saved", models=models)]

    with DoctorRouteHarness() as harness:
        models = harness.module("services.diagnostics.models")
        runner = harness.module("services.diagnostics.runner").get_diagnostics_runner()
        store = harness.module("services.diagnostics.store").get_diagnostics_store()
        original_save = store.save_report

        def spy(report):
            seen["thread"] = threading.get_ident()
            return original_save(report)

        store.save_report = spy
        try:
            with isolated_runner(runner, {"fast": fast}):
                response = harness.request("POST", "/doctor/health_check", json=health_body())
        finally:
            del store.save_report
    assert response.status == 200
    assert seen["thread"] != loop_thread, "the whole-store rewrite ran on the event loop"


def test_r81_t6_a_raising_check_is_reported_not_swallowed():
    async def boom(workflow, request):
        raise RuntimeError("synthetic failure")

    async def fast(workflow, request):
        return [make_issue("fast-1")]

    report = asyncio.run(_fresh_runner({"boom": boom, "fast": fast}).run(_request()))
    payload = report.to_dict()
    assert [issue.issue_id for issue in report.issues] == ["fast-1"]
    assert payload.get("incomplete_checks") == [{"name": "boom", "reason": "error"}]
    assert payload.get("partial") is True
    assert "synthetic failure" not in str(payload), "the failure text must not enter the report"


def test_r81_deadline_context_is_unset_outside_runs_and_reset_between_checks():
    assert hasattr(runner_module, "diagnostics_deadline_expired"), "cooperative deadline helper is missing"
    assert runner_module.diagnostics_deadline_expired() is False

    observed = []

    async def check(workflow, request):
        # One runner, two runs: the pool's idle worker thread is reused by the second run.
        call = len(observed)
        if call == 0:
            time.sleep(0.4)  # outlives its 150 ms deadline
            observed.append(("first-end", runner_module.diagnostics_deadline_expired()))
        else:
            observed.append(("second-start", runner_module.diagnostics_deadline_expired()))
        return []

    runner = _fresh_runner({"check": check}, DEFAULT_CHECK_TIMEOUT_MS=150)
    asyncio.run(runner.run(_request()))
    runner.DEFAULT_CHECK_TIMEOUT_MS = 2000
    asyncio.run(runner.run(_request()))

    assert ("first-end", True) in observed
    assert ("second-start", False) in observed, "a stale deadline leaked into the next check"
    assert runner_module.diagnostics_deadline_expired() is False


def test_r81_real_checks_run_in_parallel_without_touching_the_shared_workflow():
    """Two checks read one workflow dict at the same time, so no check may modify it."""
    workflow = {
        "nodes": [
            {"id": 1, "type": "CheckpointLoaderSimple", "widgets_values": ["missing-model.safetensors"]},
            {"id": 2, "type": "EmptyLatentImage", "widgets_values": [512, 512, 4]},
            {"id": 3, "type": "KSampler", "widgets_values": [1, "fixed", 20, 7.0, "euler", "normal", 1.0]},
            {"id": 4, "type": "LoadImage", "widgets_values": ["input.png", "image"]},
        ],
        "links": [],
        "extra": {"doctor_metadata": {"privacy_mode": "basic", "base_url": "", "llm_model": ""}},
    }
    original = copy.deepcopy(workflow)
    runner = _fresh_runner(dict(get_registered_checks()))
    report = asyncio.run(runner.run(HealthCheckRequest(workflow=workflow, include_intent=False)))
    assert workflow == original
    assert report.to_dict()["incomplete_checks"] == [], report.to_dict()["incomplete_checks"]


def test_r81_model_assets_publishes_extensions_before_paths():
    """A concurrent reader that sees the cached paths must also see the extensions (R81 runs checks in
    parallel; otherwise it silently falls back to the default extension sets)."""
    tree = ast.parse(inspect.getsource(model_assets._get_comfy_model_paths).lstrip())
    assignments = sorted(
        (node.lineno, node.targets[0].id)
        for node in ast.walk(tree)
        if isinstance(node, ast.Assign)
        and isinstance(node.targets[0], ast.Name)
        and node.targets[0].id in {"_comfy_paths", "_comfy_extensions"}
    )
    order = [name for _, name in assignments]
    assert order and order[-2:] == ["_comfy_extensions", "_comfy_paths"], order
