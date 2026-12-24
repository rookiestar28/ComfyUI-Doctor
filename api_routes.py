"""
ComfyUI PromptServer route registration for ComfyUI-Doctor.

Route handlers live outside the package entry point so __init__.py remains a
startup/export module for the ComfyUI custom-node host. This module only wires
them: one module per domain lives in `api_handlers/`.
"""

from __future__ import annotations

import logging

from .api_handlers import (
    chat_routes,
    debugger_routes,
    feedback_routes,
    health_routes,
    llm_routes,
    secret_routes,
    statistics_routes,
)
from .api_handlers.common import RouteDependencies
from .services.outbound_policy import get_destination_registry

logger = logging.getLogger("ComfyUI-Doctor-API")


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

def _dependencies(context: dict) -> RouteDependencies:
    return RouteDependencies(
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


def _register_service_routes(routes) -> None:
    """The plugin, job and provider status routes of services/routes.py (R20)."""
    try:
        from .services.routes import (
            api_cancel_job,
            api_get_job,
            api_plugins,
            api_provider_status,
            api_resume_job,
        )

        routes.get("/doctor/plugins")(api_plugins)
        routes.get("/doctor/jobs/{job_id}")(api_get_job)
        routes.post("/doctor/jobs/{job_id}/resume")(api_resume_job)
        routes.post("/doctor/jobs/{job_id}/cancel")(api_cancel_job)
        routes.get("/doctor/providers/{provider_id}/status")(api_provider_status)

    except ImportError as e:
        logger.error(f"Failed to import API routes: {e}")


def register_api_routes(context: dict) -> None:
    """Register all PromptServer routes with the values only __init__.py has at start."""
    deps = _dependencies(context)
    routes = context["server"].PromptServer.instance.routes
    # IMPORTANT: fix the approved LLM destinations now, while ComfyUI loads the node. Building the
    # registry lazily on the first request would let a later os.environ change (e.g. by another
    # custom node) approve new destinations.
    get_destination_registry()

    debugger_routes.register(routes, deps)
    llm_routes.register(routes, deps)
    chat_routes.register(routes, deps)
    secret_routes.register(routes, deps)
    statistics_routes.register(routes, deps)
    feedback_routes.register(routes, deps)
    health_routes.register(routes, deps)

    # IMPORTANT: telemetry and diagnostics are imported here, not at the top: a failure to load either must
    # leave every route above, /doctor/health among them, registered.
    from .api_handlers import telemetry_routes

    telemetry_routes.register(routes, deps)
    _register_service_routes(routes)

    from .api_handlers import diagnostics_routes

    diagnostics_routes.register(routes, deps)

    _print_registered_routes(deps.startup_print)
