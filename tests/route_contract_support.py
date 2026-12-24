"""One valid request for every registered Doctor route, and history seeding, for the route contract tests.

The table is compared with the running route table, so a new route fails in one place until it gets an entry.
Bodies are complete enough to pass input validation and carry no credential, so no test reaches a provider.
"""

from __future__ import annotations

from typing import Any, Dict, Optional, Tuple

Operation = Tuple[str, str]

JOB_ID = "synthetic-job"
PROVIDER = "openai"
PROVIDER_BASE_URL = "https://api.openai.com/v1"

#: (method, registered path) -> (request path, JSON body or None)
ROUTE_REQUESTS: Dict[Operation, Tuple[str, Optional[Dict[str, Any]]]] = {
    ("DELETE", "/doctor/secrets/{provider}"): (f"/doctor/secrets/{PROVIDER}", None),
    ("GET", "/debugger/history"): ("/debugger/history", None),
    ("GET", "/debugger/last_analysis"): ("/debugger/last_analysis", None),
    ("GET", "/doctor/health"): ("/doctor/health", None),
    ("GET", "/doctor/health_history"): ("/doctor/health_history", None),
    ("GET", "/doctor/health_report"): ("/doctor/health_report", None),
    ("GET", "/doctor/jobs/{job_id}"): (f"/doctor/jobs/{JOB_ID}", None),
    ("GET", "/doctor/plugins"): ("/doctor/plugins", None),
    ("GET", "/doctor/provider_defaults"): ("/doctor/provider_defaults", None),
    ("GET", "/doctor/providers/{provider_id}/status"): (f"/doctor/providers/{PROVIDER}/status", None),
    ("GET", "/doctor/secrets/status"): ("/doctor/secrets/status", None),
    ("GET", "/doctor/statistics"): ("/doctor/statistics", None),
    ("GET", "/doctor/telemetry/buffer"): ("/doctor/telemetry/buffer", None),
    ("GET", "/doctor/telemetry/export"): ("/doctor/telemetry/export", None),
    ("GET", "/doctor/telemetry/status"): ("/doctor/telemetry/status", None),
    ("GET", "/doctor/ui_text"): ("/doctor/ui_text", None),
    ("POST", "/debugger/clear_history"): ("/debugger/clear_history", {}),
    ("POST", "/debugger/set_language"): ("/debugger/set_language", {"language": "en"}),
    ("POST", "/doctor/analyze"): ("/doctor/analyze", {"error": "synthetic error", "base_url": PROVIDER_BASE_URL}),
    ("POST", "/doctor/chat"): (
        "/doctor/chat",
        {"messages": [{"role": "user", "content": "hi"}], "base_url": PROVIDER_BASE_URL},
    ),
    ("POST", "/doctor/feedback/preview"): ("/doctor/feedback/preview", {}),
    ("POST", "/doctor/feedback/submit"): ("/doctor/feedback/submit", {}),
    ("POST", "/doctor/health_ack"): ("/doctor/health_ack", {"issue_id": "synthetic", "status": "acknowledged"}),
    ("POST", "/doctor/health_check"): ("/doctor/health_check", {"workflow": {}, "scope": "manual"}),
    ("POST", "/doctor/jobs/{job_id}/cancel"): (f"/doctor/jobs/{JOB_ID}/cancel", {}),
    ("POST", "/doctor/jobs/{job_id}/resume"): (f"/doctor/jobs/{JOB_ID}/resume", {}),
    ("POST", "/doctor/list_models"): ("/doctor/list_models", {"base_url": PROVIDER_BASE_URL}),
    ("POST", "/doctor/mark_resolved"): (
        "/doctor/mark_resolved",
        {"timestamp": "2026-01-01T00:00:00", "status": "resolved"},
    ),
    ("POST", "/doctor/statistics/reset"): ("/doctor/statistics/reset", {}),
    ("POST", "/doctor/telemetry/clear"): ("/doctor/telemetry/clear", {}),
    ("POST", "/doctor/telemetry/toggle"): ("/doctor/telemetry/toggle", {"enabled": False}),
    ("POST", "/doctor/telemetry/track"): (
        "/doctor/telemetry/track",
        {"category": "feature", "action": "click", "label": "synthetic", "value": 1},
    ),
    ("POST", "/doctor/verify_key"): ("/doctor/verify_key", {"base_url": PROVIDER_BASE_URL}),
    ("PUT", "/doctor/secrets"): (
        "/doctor/secrets",
        {"provider": PROVIDER, "api_key": "synthetic-route-contract-value"},  # pragma: allowlist secret
    ),
}


def seed_history(harness: Any, *, error: str = "SyntheticError: seeded entry", **fields: Any) -> None:
    """Append one entry to the history store of the harness package."""
    entry_type = harness.module("history_store").HistoryEntry
    values: Dict[str, Any] = {"timestamp": "2026-01-01T00:00:00", "error": error, "suggestion": {}}
    values.update(fields)
    harness.module("logger")._get_history_store().append(entry_type(**values))


def history_size(harness: Any) -> int:
    return len(harness.module("logger").get_analysis_history())
