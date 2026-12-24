"""
ComfyUI PromptServer route registration for ComfyUI-Doctor.

Route handlers live outside the package entry point so __init__.py remains a
startup/export module for the ComfyUI custom-node host.
"""

from __future__ import annotations

import asyncio
import json
import logging
import re
from pathlib import Path

from .api_handlers import (
    chat_routes,
    debugger_routes,
    feedback_routes,
    llm_routes,
    secret_routes,
    statistics_routes,
)
from .api_handlers.common import RouteDependencies
from .services.prompt_helpers import (
    categorize_error,
    collect_error_context,
    get_error_analysis_prompt,
    parse_language_code,
    validate_fix_schema,
)
from .llm_client import (
    FAILURE_DESTINATION_NOT_ALLOWED,
    FAILURE_HTTP_STATUS,
    FAILURE_RATE_LIMITED,
    FAILURE_REDIRECT,
    FAILURE_TIMEOUT,
)
from .security import record_ssrf_block
from .services.llm_provider_adapters import get_llm_provider_adapter_for_provider
from .services.outbound_policy import (
    DESTINATION_NOT_ALLOWED,
    DESTINATION_NOT_ALLOWED_MESSAGE,
    Destination,
    get_destination_registry,
    is_destination_policy_error,
)
from .services.secret_store import STORE_LOCKED_ERROR_CODE, SecretStoreLockedError
from .terminal_output import emit_doctor_log
from .services.api_response import INTERNAL_ERROR_MESSAGE, internal_error_response
from .services.path_visibility import visible_path_diagnostics
from .services.storage_errors import StateNotSavedError

logger = logging.getLogger("ComfyUI-Doctor-API")

# Fixed client-facing messages. Upstream bodies, resolved addresses and raw exception text are
# never returned to the caller (they would turn any reachable endpoint into a read oracle).
CONNECTION_FAILED_MESSAGE = "Could not connect to the LLM provider."
REDIRECT_MESSAGE = "The LLM provider answered with a redirect, which is not followed."
RATE_LIMITED_UPSTREAM_MESSAGE = "The LLM provider rate limit was exceeded. Please retry later."
TIMEOUT_MESSAGE = "The LLM provider did not respond in time."


def _internal_error(operation: str, error: BaseException, *, extra: dict | None = None, type_only: bool = False):
    """The reply for an unexpected exception (see internal_error_response); `web` is injected at registration."""
    return internal_error_response(web, logger, operation, error, extra=extra, type_only=type_only)


def _invalid_parameter(name: str):
    return _error_response(f"Parameter '{name}' must be an integer", status=400, code="invalid_parameter")


def _local_llm_auth_placeholder() -> str:
    return "local-llm"


def _upstream_status_message(status: int) -> str:
    return f"The LLM provider returned HTTP {int(status)}."


def _match_destination(base_url: object, route_name: str) -> "Destination | None":
    """Return the operator-approved destination for a requested base URL (no DNS, no I/O).

    CRITICAL: this exact-match lookup is the only way a request selects an outbound destination;
    outbound URLs must be built from the returned entry, never from the caller's string.
    """
    destination = get_destination_registry().match(base_url)
    if destination is None:
        record_ssrf_block(DESTINATION_NOT_ALLOWED)
        logger.warning(f"Outbound destination refused in {route_name}: base URL is not approved")
    return destination


def _retry_failure_message(result) -> "tuple[str, str]":
    """Map a failed retry result to (code, fixed message) without upstream or network text."""
    kind = getattr(result, "failure_kind", None)
    status = getattr(result, "status", None)
    if status is None and getattr(result, "response", None) is not None:
        status = getattr(result.response, "status", None)
    if kind == FAILURE_DESTINATION_NOT_ALLOWED:
        return DESTINATION_NOT_ALLOWED, DESTINATION_NOT_ALLOWED_MESSAGE
    if kind == FAILURE_REDIRECT:
        return "llm_error", REDIRECT_MESSAGE
    if kind == FAILURE_RATE_LIMITED:
        return "llm_error", RATE_LIMITED_UPSTREAM_MESSAGE
    if kind == FAILURE_TIMEOUT:
        return "llm_error", TIMEOUT_MESSAGE
    if (kind == FAILURE_HTTP_STATUS or kind is None) and isinstance(status, int):
        return "llm_error", _upstream_status_message(status)
    return "network_error", CONNECTION_FAILED_MESSAGE


REGISTERED_ROUTE_DESCRIPTIONS = [
    "  - GET  /debugger/last_analysis",
    "  - GET  /debugger/history",
    "  - POST /debugger/set_language",
    "  - POST /debugger/clear_history",
    "  - GET  /doctor/ui_text",
    "  - POST /doctor/analyze",
    "  - POST /doctor/chat (SSE streaming)",
    "  - GET  /doctor/provider_defaults",
    "  - POST /doctor/verify_key",
    "  - POST /doctor/list_models",
    "  - GET  /doctor/secrets/status (S8)",
    "  - PUT  /doctor/secrets (S8)",
    "  - DELETE /doctor/secrets/{provider} (S8)",
    "  - GET  /doctor/statistics (F4)",
    "  - POST /doctor/statistics/reset (F4)",
    "  - POST /doctor/mark_resolved (F4)",
    "  - POST /doctor/feedback/preview (F16)",
    "  - POST /doctor/feedback/submit (F16)",
    "  - GET  /doctor/health",
    "  - GET  /doctor/plugins",
    "  - GET  /doctor/telemetry/status (S3)",
    "  - GET  /doctor/telemetry/buffer (S3)",
    "  - POST /doctor/telemetry/track (S3)",
    "  - POST /doctor/telemetry/clear (S3)",
    "  - GET  /doctor/telemetry/export (S3)",
    "  - POST /doctor/telemetry/toggle (S3)",
    "  - POST /doctor/health_check (F14)",
    "  - GET  /doctor/health_report (F14)",
    "  - GET  /doctor/health_history (F14)",
    "  - POST /doctor/health_ack (F14)",
]


def _print_registered_routes(startup_print) -> None:
    startup_print("API hooks registered:")
    for route_description in REGISTERED_ROUTE_DESCRIPTIONS:
        startup_print(route_description)
    startup_print("Questions, updates, suggestions, and contributions are welcome.")
    startup_print("GitHub: https://github.com/rookiestar28/ComfyUI-Doctor")
    startup_print("")
    startup_print("\n")


HISTORY_NOT_CLEARED_MESSAGE = (
    "The history could not be fully cleared; the old data may still be on disk. See the server log."
)
TELEMETRY_NOT_CLEARED_MESSAGE = (
    "The telemetry buffer was emptied in memory, but its file could not be written; the old data is still on disk."
)
STATUS_NOT_SAVED_MESSAGE = (
    "The status was changed but could not be saved, so it holds for this session only. See the server log."
)


def register_api_routes(context: dict) -> None:
    """Register all PromptServer routes using dependencies from __init__.py."""
    globals().update(context)
    deps = RouteDependencies(
        web=context["web"],
        aiohttp=context["aiohttp"],
        log_path=context["log_path"],
        token_budget_service=context["TOKEN_BUDGET_SERVICE"],
        doctor_llm_base_url=context["DOCTOR_LLM_BASE_URL"],
        ollama_base_url=context["OLLAMA_BASE_URL"],
        lmstudio_base_url=context["LMSTUDIO_BASE_URL"],
        close_retry_response=context["_close_retry_response"],
        startup_print=context["_startup_print"],
    )
    # IMPORTANT: fix the approved LLM destinations now, while ComfyUI loads the node. Building the
    # registry lazily on the first request would let a later os.environ change (e.g. by another
    # custom node) approve new destinations.
    get_destination_registry()
    debugger_routes.register(server.PromptServer.instance.routes, deps)

    llm_routes.register(server.PromptServer.instance.routes, deps)

    chat_routes.register(server.PromptServer.instance.routes, deps)

    secret_routes.register(server.PromptServer.instance.routes, deps)

    # ---- F4: Statistics Dashboard API Endpoints ----

    statistics_routes.register(server.PromptServer.instance.routes, deps)

    # ---- F16: Quick Community Feedback (GitHub PR) ----

    feedback_routes.register(server.PromptServer.instance.routes, deps)

    # ---- S3: Telemetry API Endpoints ----
    from .api_handlers import telemetry_routes

    telemetry_routes.register(server.PromptServer.instance.routes, deps)

    # ---- API Routes (R20) ----
    try:
        from .services.routes import (
            api_plugins,
            api_get_job,
            api_resume_job,
            api_cancel_job,
            api_provider_status,
        )

        # Register routes
        server.PromptServer.instance.routes.get("/doctor/plugins")(api_plugins)
        server.PromptServer.instance.routes.get("/doctor/jobs/{job_id}")(api_get_job)
        server.PromptServer.instance.routes.post("/doctor/jobs/{job_id}/resume")(api_resume_job)
        server.PromptServer.instance.routes.post("/doctor/jobs/{job_id}/cancel")(api_cancel_job)
        server.PromptServer.instance.routes.get("/doctor/providers/{provider_id}/status")(api_provider_status)

    except ImportError as e:
        logger.error(f"Failed to import API routes: {e}")




    # ---- F14: Proactive Diagnostics and server health ----
    from .api_handlers import health_routes

    health_routes.register(server.PromptServer.instance.routes, deps)

    _print_registered_routes(_startup_print)
