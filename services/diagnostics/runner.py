"""
F14 Proactive Diagnostics - Runner

Orchestrates diagnostic checks with caching, time limits, and graceful degradation.

Execution model (R81): every registered check is an ``async def`` that does synchronous filesystem
and CPU work without awaiting anything. Awaiting such a check on ComfyUI's event loop blocks the loop for
as long as the check runs, and no ``wait_for`` can preempt it. The runner therefore executes each check
on a bounded worker pool (two threads), each in a private event loop, and keeps whatever completed.
"""

import asyncio
import contextvars
import functools
import hashlib
import inspect
import json
import logging
import time
import uuid
import weakref
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from typing import Dict, Any, List, Optional, Callable, Awaitable, Tuple

from ..time_utils import utc_isoformat

from .models import (
    HealthReport,
    HealthIssue,
    HealthCheckRequest,
    DiagnosticsScope,
    IssueCounts,
    IntentSignature,
)

logger = logging.getLogger("comfyui-doctor.diagnostics")

# Why a check or the intent scorer is listed in ``HealthReport.incomplete_checks``.
REASON_TIMEOUT = "timeout"  # started, and still running at its budget or at the global expiry
REASON_ERROR = "error"  # raised an exception
REASON_NOT_STARTED = "not_started"  # never ran: the pool was busy until the global budget ended
REASON_DEADLINE = "deadline"  # returned, but after its own deadline: results kept, scan truncated

INTENT_CHECK_NAME = "intent_signature"

# IMPORTANT (R81): the deadline lives in a context variable that the worker sets with a token and
# resets in ``finally``. Pool threads are reused and ``run_in_executor`` does not copy the caller's
# context, so a deadline left set on a worker would silently truncate the next run's checks, and a
# missing reset would leak one run's deadline into another. Unset (``None``) means "not expired", so
# checks awaited directly (tests, scripts) behave exactly as before.
_DEADLINE: "contextvars.ContextVar[Optional[float]]" = contextvars.ContextVar(
    "doctor_diagnostics_deadline", default=None
)


def diagnostics_deadline_expired() -> bool:
    """True when the running check has passed its deadline; long loops call this and return early.

    Only a check that finds nothing more to do may stop early, never one that would report a
    missing file as absent because it ran out of time.
    """
    deadline = _DEADLINE.get()
    return deadline is not None and time.monotonic() >= deadline


class DiagnosticsBusyError(RuntimeError):
    """Another diagnostics run still holds the single-flight lock after the global budget."""


@dataclass(frozen=True)
class _Outcome:
    """What one worker job produced; ``reason`` is None for a clean, in-time result."""

    value: Any
    reason: Optional[str]


async def _bounded(awaitable: Awaitable[Any], budget_seconds: float) -> Any:
    return await asyncio.wait_for(awaitable, timeout=budget_seconds)


def _execute_in_worker(
    name: str,
    call: Callable[[], Any],
    global_deadline: float,
    per_check_seconds: float,
    started: "set[str]",
) -> _Outcome:
    """Run one check on a pool thread; never raises for an ordinary failure.

    CRITICAL (R81): the per-check budget starts here, when the worker actually starts the job, not at
    submission, so time spent queued behind another check never counts against it. A job that only
    gets a worker after the global deadline never runs. ``wait_for`` cancels a check that awaits
    something; it cannot cancel code that never yields, which is why long loops also poll
    ``diagnostics_deadline_expired()`` and why the runner abandons (not kills) a still-running check.
    """
    begin = time.monotonic()
    remaining = global_deadline - begin
    if remaining <= 0:
        return _Outcome(None, REASON_NOT_STARTED)
    started.add(name)
    budget = min(per_check_seconds, remaining)
    deadline = begin + budget
    token = _DEADLINE.set(deadline)
    try:
        awaitable = call()
        if inspect.isawaitable(awaitable):
            value = asyncio.run(_bounded(awaitable, budget))
        else:
            value = awaitable
    except asyncio.TimeoutError:
        logger.warning("Diagnostics check '%s' timed out", name)
        return _Outcome(None, REASON_TIMEOUT)
    except Exception as exc:  # noqa: BLE001 - a failing check must never fail the whole run
        # Log the check name and exception type only: the message may quote workflow content.
        logger.error("Diagnostics check '%s' failed: %s", name, type(exc).__name__)
        logger.debug("Diagnostics check '%s' traceback", name, exc_info=True)
        return _Outcome(None, REASON_ERROR)
    finally:
        _DEADLINE.reset(token)
    return _Outcome(value, REASON_DEADLINE if time.monotonic() >= deadline else None)


class DiagnosticsRunner:
    """
    Orchestrates diagnostic checks on workflow snapshots.

    Responsibilities:
    - Accept workflow snapshot + scope + options
    - Canonicalize workflow and compute hash
    - Execute registered checks on a bounded worker pool with per-check and global time limits
    - Keep every completed result and list the checks that did not finish
    - Aggregate issues and compute health score
    - Optionally compute intent signature
    - Cache results for short TTL
    """

    # Configuration
    DEFAULT_CHECK_TIMEOUT_MS = 2000  # 2s per check
    DEFAULT_GLOBAL_TIMEOUT_MS = 5000  # 5s total for the checks
    INTENT_TIMEOUT_MS = 2000  # the intent scorer runs after the checks with its own budget
    # Per-check overrides by registered name; a check without an entry uses DEFAULT_CHECK_TIMEOUT_MS.
    CHECK_TIMEOUT_MS_BY_NAME: Dict[str, int] = {}
    MAX_WORKERS = 2
    WORKER_NAME_PREFIX = "doctor-diag"
    CACHE_TTL_SECONDS = 60  # Cache results for 60s

    def __init__(self):
        self._checks: List[Callable[[Dict[str, Any], HealthCheckRequest], Awaitable[List[HealthIssue]]]] = []
        self._check_names: List[str] = []
        self._cache: Dict[str, tuple[HealthReport, float]] = {}  # (report, timestamp)
        self._last_report: Optional[HealthReport] = None
        self._intent_scorer: Optional[Any] = None  # Set by services/intent
        self._executor: Optional[ThreadPoolExecutor] = None
        # IMPORTANT (R81): one lock per running event loop. The runner is a process singleton and an
        # asyncio.Lock that has contended on one loop raises RuntimeError when used from another
        # (several loops exist in tests and scripts); a loop-keyed lock never crosses loops.
        self._locks: "weakref.WeakKeyDictionary[asyncio.AbstractEventLoop, asyncio.Lock]" = (
            weakref.WeakKeyDictionary()
        )

    def register_check(
        self,
        name: str,
        check_fn: Callable[[Dict[str, Any], HealthCheckRequest], Awaitable[List[HealthIssue]]],
    ):
        """
        Register a diagnostic check function.

        Args:
            name: Human-readable check name for logging
            check_fn: Async function that takes (workflow, request) and returns List[HealthIssue]
        """
        if name in self._check_names:
            logger.warning(f"Diagnostic check '{name}' already registered, skipping duplicate.")
            return

        self._checks.append(check_fn)
        self._check_names.append(name)
        logger.info(f"Registered diagnostic check: {name}")

    def set_intent_scorer(self, scorer: Any):
        """Set the intent signature scorer (from services/intent)."""
        self._intent_scorer = scorer

    def canonicalize_workflow(self, workflow: Dict[str, Any]) -> Dict[str, Any]:
        """
        Canonicalize workflow for deterministic hashing.

        Normalizes:
        - Sort keys
        - Strip UI-only fields (position, size, color, etc.)
        - Normalize node IDs to strings
        - Sort nodes by ID for stable ordering
        - Exclude viewport/UI state (extra.ds)
        """
        if not workflow:
            return {}

        # Fields to strip (UI-only, no semantic meaning)
        strip_fields = {"pos", "size", "color", "bgcolor", "shape", "flags", "order"}

        def normalize_node(node: Dict[str, Any]) -> Dict[str, Any]:
            """Normalize a single node, converting id to string."""
            normalized = {}
            for k, v in sorted(node.items()):
                if k in strip_fields:
                    continue
                # Normalize node id to string for consistency
                if k == "id" and v is not None:
                    normalized[k] = str(v)
                else:
                    normalized[k] = v
            return normalized

        nodes = workflow.get("nodes", [])
        links = workflow.get("links", [])

        # Normalize nodes and sort by id for deterministic ordering
        normalized_nodes = []
        if isinstance(nodes, list):
            for n in nodes:
                if isinstance(n, dict):
                    normalized_nodes.append(normalize_node(n))
            # Sort by id (now string) for stable ordering
            normalized_nodes.sort(key=lambda x: x.get("id", ""))

        canonical = {
            "nodes": normalized_nodes,
            "links": sorted(links, key=lambda x: x[0] if isinstance(x, list) and x else 0) if isinstance(links, list) else [],
        }

        # Include extra graph properties if present
        # NOTE: Exclude 'ds' (viewport/zoom state) as it's UI-only
        if "extra" in workflow and isinstance(workflow["extra"], dict):
            extra = workflow["extra"]
            # Only include workflow-relevant extra fields (not ds)
            workflow_extra = {k: v for k, v in extra.items() if k not in ("ds",)}
            if workflow_extra:
                canonical["extra"] = workflow_extra

        return canonical

    def compute_workflow_hash(self, workflow: Dict[str, Any]) -> str:
        """Compute deterministic hash of canonicalized workflow."""
        canonical = self.canonicalize_workflow(workflow)
        json_str = json.dumps(canonical, sort_keys=True, ensure_ascii=False)
        return hashlib.sha256(json_str.encode()).hexdigest()[:32]

    def _get_cache_key(self, workflow_hash: str, request: HealthCheckRequest) -> str:
        """Generate cache key from workflow hash and options."""
        options_str = f"{request.include_intent}:{request.max_paths}"
        return f"{workflow_hash}:{options_str}"

    def _get_cached_report(self, cache_key: str) -> Optional[HealthReport]:
        """Get cached report if still valid."""
        if cache_key in self._cache:
            report, timestamp = self._cache[cache_key]
            if time.time() - timestamp < self.CACHE_TTL_SECONDS:
                logger.debug(f"Cache hit for {cache_key[:16]}...")
                return report
            else:
                del self._cache[cache_key]
        return None

    def _cache_report(self, cache_key: str, report: HealthReport):
        """Cache a report with current timestamp."""
        self._cache[cache_key] = (report, time.time())
        # Limit cache size
        if len(self._cache) > 100:
            # Remove oldest entries
            oldest = sorted(self._cache.items(), key=lambda x: x[1][1])[:50]
            for key, _ in oldest:
                del self._cache[key]

    # ------------------------------------------------------------------ execution (R81)
    def _get_executor(self) -> ThreadPoolExecutor:
        # Created lazily on the event-loop thread (the only caller), so no extra locking is needed.
        if self._executor is None:
            self._executor = ThreadPoolExecutor(
                max_workers=self.MAX_WORKERS,
                thread_name_prefix=self.WORKER_NAME_PREFIX,
            )
        return self._executor

    def _lock_for_running_loop(self) -> asyncio.Lock:
        loop = asyncio.get_running_loop()
        lock = self._locks.get(loop)
        if lock is None:
            lock = asyncio.Lock()
            self._locks[loop] = lock
        return lock

    def _check_budget_seconds(self, name: str) -> float:
        return self.CHECK_TIMEOUT_MS_BY_NAME.get(name, self.DEFAULT_CHECK_TIMEOUT_MS) / 1000.0

    def _submit(
        self,
        loop: asyncio.AbstractEventLoop,
        name: str,
        call: Callable[[], Any],
        global_deadline: float,
        per_check_seconds: float,
        started: "set[str]",
    ) -> "asyncio.Future[_Outcome]":
        return loop.run_in_executor(
            self._get_executor(),
            _execute_in_worker,
            name,
            call,
            global_deadline,
            per_check_seconds,
            started,
        )

    @staticmethod
    def _collect(name: str, future: "asyncio.Future[_Outcome]", started: "set[str]") -> _Outcome:
        """The finished outcome, or a label for a job that is still queued or running.

        IMPORTANT (R81): a finished check's result is never discarded because another check ran
        out of time. A job that is still running cannot be killed; it is abandoned and its late
        result is dropped by the cancelled wrapper. A job that never started is cancelled for real.
        """
        if future.done() and not future.cancelled():
            try:
                return future.result()
            except Exception:  # noqa: BLE001 - the worker only raises on interpreter-level faults
                logger.error("Diagnostics job '%s' failed unexpectedly", name)
                return _Outcome(None, REASON_ERROR)
        future.cancel()
        return _Outcome(None, REASON_TIMEOUT if name in started else REASON_NOT_STARTED)

    async def _run_check_with_timeout(
        self,
        name: str,
        check_fn: Callable[[Dict[str, Any], HealthCheckRequest], Awaitable[List[HealthIssue]]],
        workflow: Dict[str, Any],
        request: HealthCheckRequest,
        timeout_ms: int,
    ) -> List[HealthIssue]:
        """Run a single check through the worker pool; an empty list when it did not complete."""
        loop = asyncio.get_running_loop()
        started: "set[str]" = set()
        budget = timeout_ms / 1000.0
        future = self._submit(
            loop, name, functools.partial(check_fn, workflow, request), time.monotonic() + budget, budget, started
        )
        await asyncio.wait([future], timeout=budget)
        outcome = self._collect(name, future, started)
        return outcome.value if isinstance(outcome.value, list) else []

    async def run(self, request: HealthCheckRequest) -> HealthReport:
        """
        Run diagnostics on a workflow.

        Args:
            request: Health check request with workflow and options

        Returns:
            HealthReport with issues, score, optional intent signature, and the checks that did not finish

        Raises:
            DiagnosticsBusyError: another run still holds the lock after the global budget.
        """
        lock = self._lock_for_running_loop()
        try:
            await asyncio.wait_for(lock.acquire(), timeout=self.DEFAULT_GLOBAL_TIMEOUT_MS / 1000.0)
        except asyncio.TimeoutError:
            raise DiagnosticsBusyError("A diagnostics run is already in progress") from None
        try:
            return await self._run_exclusive(request)
        finally:
            lock.release()

    async def _run_exclusive(self, request: HealthCheckRequest) -> HealthReport:
        start_time = time.time()
        workflow = request.workflow or {}
        workflow_hash = self.compute_workflow_hash(workflow)

        # Check cache
        cache_key = self._get_cache_key(workflow_hash, request)
        cached = self._get_cached_report(cache_key)
        if cached:
            return cached

        loop = asyncio.get_running_loop()
        started: "set[str]" = set()
        global_budget = self.DEFAULT_GLOBAL_TIMEOUT_MS / 1000.0
        global_deadline = time.monotonic() + global_budget

        # Submit every check at once; the pool of two runs them in registration order.
        jobs: List[Tuple[str, "asyncio.Future[_Outcome]"]] = [
            (
                name,
                self._submit(
                    loop,
                    name,
                    functools.partial(check_fn, workflow, request),
                    global_deadline,
                    self._check_budget_seconds(name),
                    started,
                ),
            )
            for name, check_fn in zip(self._check_names, self._checks)
        ]
        if jobs:
            await asyncio.wait([future for _, future in jobs], timeout=max(0.0, global_deadline - time.monotonic()))

        all_issues: List[HealthIssue] = []
        incomplete: List[Dict[str, str]] = []
        for name, future in jobs:
            outcome = self._collect(name, future, started)
            if isinstance(outcome.value, list):
                all_issues.extend(outcome.value)
            if outcome.reason is not None:
                incomplete.append({"name": name, "reason": outcome.reason})

        # Compute intent signature if requested (after the checks, with its own budget)
        intent_signature = None
        if request.include_intent and self._intent_scorer:
            intent_budget = self.INTENT_TIMEOUT_MS / 1000.0
            intent_future = self._submit(
                loop,
                INTENT_CHECK_NAME,
                functools.partial(self._intent_scorer.compute, workflow, workflow_hash),
                time.monotonic() + intent_budget,
                intent_budget,
                started,
            )
            await asyncio.wait([intent_future], timeout=intent_budget)
            intent_outcome = self._collect(INTENT_CHECK_NAME, intent_future, started)
            if isinstance(intent_outcome.value, IntentSignature):
                intent_signature = intent_outcome.value
            if intent_outcome.reason is not None:
                incomplete.append({"name": INTENT_CHECK_NAME, "reason": intent_outcome.reason})

        # Compute score and counts
        health_score = HealthReport.compute_health_score(all_issues)
        counts = HealthReport.count_issues(all_issues)

        # Build report
        duration_ms = int((time.time() - start_time) * 1000)
        report = HealthReport(
            report_id=str(uuid.uuid4()),
            timestamp=utc_isoformat(),
            duration_ms=duration_ms,
            scope=request.scope,
            workflow_hash=workflow_hash,
            health_score=health_score,
            counts=counts,
            issues=all_issues,
            intent_signature=intent_signature,
            incomplete_checks=incomplete,
        )

        # Cache and store. A partial report is never cached: a later run may complete the checks.
        if not incomplete:
            self._cache_report(cache_key, report)
        self._last_report = report

        logger.info(
            f"Diagnostics completed: score={health_score}, "
            f"issues={len(all_issues)}, incomplete={len(incomplete)}, duration={duration_ms}ms"
        )

        return report

    def get_last_report(self) -> Optional[HealthReport]:
        """Get the last computed report (cached)."""
        return self._last_report

    def clear_cache(self):
        """Clear the report cache."""
        self._cache.clear()


# Global instance
_runner: Optional[DiagnosticsRunner] = None


def get_diagnostics_runner() -> DiagnosticsRunner:
    """Get or create the global DiagnosticsRunner instance."""
    global _runner
    if _runner is None:
        _runner = DiagnosticsRunner()
    return _runner
