"""The proactive diagnostics."""

from __future__ import annotations

import asyncio
import logging

from ..services.admin_guard import validate_admin_request
from ..services.diagnostics import (
    DiagnosticsBusyError,
    HealthAckRequest,
    HealthCheckRequest,
    InvalidIssueStatus,
    get_diagnostics_runner,
    get_diagnostics_store,
)
from ..services.diagnostics.checks import init_checks
from ..services.intent import init_intent_system
from ..services.storage_errors import StateNotSavedError
from .common import (
    _admin_denied_response,
    _error_response,
    _internal_error,
    _invalid_parameter,
    bound,
    RouteDependencies,
    STATUS_NOT_SAVED_MESSAGE,
)

logger = logging.getLogger("ComfyUI-Doctor-API")


async def api_health_check(request, deps: RouteDependencies):
    """
    F14: Run diagnostics on a workflow snapshot.
    Body: {
        "workflow": {...},
        "scope": "manual|schedule|pre_exec|workflow_change",
        "options": {"include_intent": true, "max_paths": 50}
    }
    Returns: HealthReport
    """
    web = deps.web
    try:
        data = await request.json()
    except Exception:
        return _error_response(web, "Invalid JSON", status=400, code="invalid_json")

    try:
        # Parse request
        check_request = HealthCheckRequest.from_dict(data)

        # Run diagnostics
        runner = get_diagnostics_runner()
        try:
            report = await runner.run(check_request)
        except DiagnosticsBusyError:
            return _error_response(
                web,
                "A diagnostics run is already in progress",
                status=409,
                code="diagnostics_busy",
            )

        # Save to history. IMPORTANT (R81): the store rewrites its whole JSON file on every save,
        # so the write runs on a worker thread; on the event loop it would stall every request,
        # progress event and WebSocket frame of the host for the duration of the write.
        store = get_diagnostics_store()
        await asyncio.to_thread(store.save_report, report)

        # R82: answer with the statuses the user already chose (and the score they imply), not
        # with the raw run, so a rerun never shows an ignored issue as open again.
        return web.json_response({
            "success": True,
            "report": store.merge_report(report.to_dict()),
        })
    except Exception as e:
        return _internal_error(web, "Health check API", e)


async def api_health_report(request, deps: RouteDependencies):
    """
    F14: Fetch last computed health report (cached).
    Returns: HealthReport or null

    Fallback: If runner has no in-memory report, returns latest from store.
    """
    web = deps.web
    try:
        runner = get_diagnostics_runner()
        report = runner.get_last_report()

        store = get_diagnostics_store()
        if report:
            return web.json_response({
                "success": True,
                "report": store.merge_report(report.to_dict()),
            })

        # Fallback: Try to get latest from store (survives restart)
        history = store.get_history(limit=1, offset=0)
        if history:
            report_id = history[0].get("report_id")
            if report_id:
                stored_report = store.get_report(report_id)
                if stored_report:
                    return web.json_response({
                        "success": True,
                        "report": stored_report,
                        "source": "history",  # Indicate this came from store
                    })

        return web.json_response({
            "success": True,
            "report": None,
            "message": "No report available",
        })
    except Exception as e:
        return _internal_error(web, "Health report API", e)


async def api_health_history(request, deps: RouteDependencies):
    """
    F14: Fetch recent health report metadata.
    Query params: limit (default 50), offset (default 0)
    Returns: List of report metadata (no heavy payload)
    """
    web = deps.web
    try:
        values = {}
        for name, default in (("limit", "50"), ("offset", "0")):
            try:
                values[name] = int(request.query.get(name, default))
            except ValueError:
                return _invalid_parameter(web, name)
        limit, offset = values["limit"], values["offset"]

        # Clamp values
        limit = max(1, min(100, limit))
        offset = max(0, offset)

        store = get_diagnostics_store()
        history = store.get_history(limit=limit, offset=offset)

        return web.json_response({
            "success": True,
            "history": history,
            "count": len(history),
        })
    except Exception as e:
        return _internal_error(web, "Health history API", e)


async def api_health_ack(request, deps: RouteDependencies):
    """
    F14: Acknowledge/ignore/resolve an issue.
    Body: {"report_id": "...", "issue_id": "...", "status": "acknowledged|ignored|resolved"}
    Returns: {"success": bool}
    """
    web = deps.web
    try:
        data = await request.json()
    except Exception:
        return _error_response(web, "Invalid JSON", status=400, code="invalid_json")

    # CRITICAL: write-sensitive endpoint must remain admin-gated.
    allowed, code, message = validate_admin_request(request, payload=data)
    if not allowed:
        return _admin_denied_response(web, code, message)

    try:
        try:
            ack_request = HealthAckRequest.from_dict(data)
        except InvalidIssueStatus as exc:
            return _error_response(web, str(exc), status=400, code="invalid_status")

        if not ack_request.report_id or not ack_request.issue_id:
            return _error_response(
                web,
                "Missing report_id or issue_id",
                status=400,
                code="missing_issue_reference",
            )

        store = get_diagnostics_store()
        updated = store.update_issue_status(
            ack_request.report_id,
            ack_request.issue_id,
            ack_request.status,
        )

        if updated:
            return web.json_response({
                "success": True,
                "message": f"Issue status updated to {ack_request.status.value}",
            })
        else:
            return _error_response(web, "Issue not found", status=404, code="not_found")
    except StateNotSavedError:
        return _error_response(web, STATUS_NOT_SAVED_MESSAGE, status=500, code="status_not_saved")
    except Exception as e:
        return _internal_error(web, "Health ack API", e)


def register(routes, deps: RouteDependencies) -> None:
    # Initialize checks registry (registers checks with runner)
    try:
        init_checks()
    except Exception as e:
        logger.warning(f"Failed to initialize diagnostics checks: {e}")

    # Initialize intent system (registers scorer with runner)
    try:
        init_intent_system()
    except Exception as e:
        logger.warning(f"Failed to initialize intent system: {e}")

    routes.post("/doctor/health_check")(bound(api_health_check, deps))
    routes.get("/doctor/health_report")(bound(api_health_report, deps))
    routes.get("/doctor/health_history")(bound(api_health_history, deps))
    routes.post("/doctor/health_ack")(bound(api_health_ack, deps))
