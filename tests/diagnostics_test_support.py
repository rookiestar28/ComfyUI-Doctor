"""Shared helpers for the diagnostics runner and report-state tests (R81, R82). Not a test module.

The gates here exist so that no test depends on a wall-clock race: a blocking check waits on a
``threading.Event`` that the test releases (the wait has a hard cap, so a regression can never hang
the suite), and every test releases its gates in a ``finally`` block so no worker thread outlives it.
"""

from __future__ import annotations

import contextlib
import http.client
import threading
import time
from typing import Any, Callable, Dict, Iterator, Optional, Tuple
from unittest import mock

from services.diagnostics import models as _direct_models

BLOCK_CAP_SECONDS = 3.0


def make_issue(issue_id: str, severity: str = "warning", *, models: Any = None) -> Any:
    """A deterministic synthetic finding; the id is the only thing a test needs to track.

    ``models`` is the diagnostics models module of the code under test. Route tests pass the harness'
    synthetic-package module so the finding and the runner share one set of enum classes.
    """
    module = models if models is not None else _direct_models
    return module.HealthIssue(
        issue_id=issue_id,
        category=module.IssueCategory.PERFORMANCE,
        severity=module.IssueSeverity(severity),
        title=f"Probe {issue_id}",
        summary="synthetic finding",
        target=module.IssueTarget(setting=issue_id),
    )


def health_body(workflow: Optional[Dict[str, Any]] = None, *, include_intent: bool = False) -> Dict[str, Any]:
    """The request body of ``POST /doctor/health_check`` in the shape the sidebar sends."""
    return {
        "workflow": workflow if workflow is not None else {"nodes": [], "links": []},
        "scope": "manual",
        "options": {"include_intent": include_intent, "max_paths": 50},
    }


class Gate:
    """A capped blocking point for a synthetic check.

    ``hold()`` is called from inside the check and blocks until ``release()`` or the cap.
    ``timed_out`` tells whether the cap ended the wait (the check was never released by the test).
    """

    def __init__(self, cap: float = BLOCK_CAP_SECONDS) -> None:
        self.cap = cap
        self.entered = threading.Event()
        self._released = threading.Event()
        self.timed_out = False
        self.finished_at: Optional[float] = None

    def hold(self) -> None:
        self.entered.set()
        self.timed_out = not self._released.wait(self.cap)
        self.finished_at = time.monotonic()

    def release(self) -> None:
        self._released.set()


@contextlib.contextmanager
def isolated_runner(
    runner: Any,
    checks: Dict[str, Callable[..., Any]],
    *,
    intent_scorer: Any = None,
    **budgets: int,
) -> Iterator[Any]:
    """Point an existing (singleton) runner at synthetic checks and small budgets, then restore it.

    ``budgets`` are runner attributes such as ``DEFAULT_GLOBAL_TIMEOUT_MS``; they are set on the
    instance only, so the class defaults stay untouched for every other test.
    """
    saved = (runner._checks, runner._check_names, runner._intent_scorer, runner._last_report)
    runner._checks = list(checks.values())
    runner._check_names = list(checks.keys())
    runner._intent_scorer = intent_scorer
    runner._last_report = None
    with contextlib.ExitStack() as stack:
        for name, value in budgets.items():
            stack.enter_context(mock.patch.object(runner, name, value, create=True))
        try:
            yield runner
        finally:
            runner._checks, runner._check_names, runner._intent_scorer, runner._last_report = saved


def get_from_os_thread(port: int, path: str, *, timeout: float = 10.0) -> Tuple[int, float]:
    """Plain blocking ``GET`` on the harness server from a thread that is not the event-loop thread.

    Returns ``(status, monotonic time when the response was read)``.
    """
    connection = http.client.HTTPConnection("127.0.0.1", port, timeout=timeout)
    try:
        connection.request("GET", path)
        response = connection.getresponse()
        response.read()
        return response.status, time.monotonic()
    finally:
        connection.close()
