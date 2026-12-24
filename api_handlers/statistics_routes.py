"""Error statistics, their reset and the resolution status of one entry."""

from __future__ import annotations

import logging

from ..logger import clear_analysis_history, get_analysis_history
from ..services.admin_guard import validate_admin_request
from ..services.storage_errors import StateNotSavedError
from .common import (
    _admin_denied_response,
    _error_response,
    _internal_error,
    _invalid_parameter,
    bound,
    HISTORY_NOT_CLEARED_MESSAGE,
    RouteDependencies,
    STATUS_NOT_SAVED_MESSAGE,
)

logger = logging.getLogger("ComfyUI-Doctor-API")


async def api_get_statistics(request, deps: RouteDependencies):
    """
    API endpoint to get error statistics for dashboard.

    Query params: ?time_range_days=30 (default: 30)

    Returns: {
        "success": bool,
        "statistics": {
            "total_errors": int,
            "pattern_frequency": {pattern_id: count},
            "category_breakdown": {category: count},
            "top_patterns": [{pattern_id, count, category}],
            "resolution_rate": {resolved, unresolved, ignored},
            "trend": {last_24h, last_7d, last_30d}
        }
    }
    """
    web = deps.web
    try:
        from ..statistics import StatisticsCalculator

        try:
            time_range_days = int(request.query.get("time_range_days", 30))
        except ValueError:
            return _invalid_parameter(web, "time_range_days")

        # Get history from SmartLogger
        history = get_analysis_history()

        # Calculate statistics
        statistics = StatisticsCalculator.calculate(history, time_range_days)

        logger.info(f"Statistics calculated: total_errors={statistics['total_errors']}, time_range={time_range_days}d")

        return web.json_response({
            "success": True,
            "statistics": statistics
        })
    except Exception as e:
        return _internal_error(
            web,
            "Statistics API",
            e,
            extra={
                "statistics": {
                "total_errors": 0,
                "pattern_frequency": {},
                "category_breakdown": {},
                "top_patterns": [],
                "resolution_rate": {"resolved": 0, "unresolved": 0, "ignored": 0},
                "trend": {"last_24h": 0, "last_7d": 0, "last_30d": 0}
                }
            },
        )


async def api_reset_statistics(request, deps: RouteDependencies):
    """
    API endpoint to reset statistics (clears all error history).

    Returns: {"success": bool, "message": str}
    """
    web = deps.web
    payload = {}
    try:
        if request.can_read_body:
            payload = await request.json()
    except Exception:
        payload = {}

    # CRITICAL: write-sensitive endpoint must remain admin-gated.
    allowed, code, message = validate_admin_request(request, payload=payload)
    if not allowed:
        return _admin_denied_response(web, code, message)

    try:
        success = clear_analysis_history()
        if success:
            logger.info("Statistics reset (history cleared)")
            return web.json_response({"success": True, "message": "Statistics reset successfully"})
        else:
            return _error_response(web, HISTORY_NOT_CLEARED_MESSAGE, status=500, code="clear_history_failed")
    except Exception as e:
        return _internal_error(web, "Statistics reset API", e)


async def api_mark_error_resolved(request, deps: RouteDependencies):
    """
    API endpoint to mark an error as resolved/unresolved/ignored.

    Body: {
        "timestamp": "2026-01-04T12:00:00",
        "status": "resolved"|"unresolved"|"ignored"
    }

    Returns: {"success": bool, "message": str}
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
        timestamp = data.get("timestamp")
        status = data.get("status", "resolved")

        if not timestamp:
            return _error_response(web, "Missing timestamp", status=400, code="missing_timestamp")

        if status not in ["resolved", "unresolved", "ignored"]:
            return _error_response(web, "Invalid status", status=400, code="invalid_status")

        from ..logger import update_resolution_status

        if update_resolution_status(timestamp, status):
            logger.info(f"Error marked as {status}: {timestamp}")
            return web.json_response({"success": True, "message": f"Error marked as {status}"})

        return _error_response(web, "Timestamp not found", status=404, code="not_found")

    except StateNotSavedError:
        return _error_response(web, STATUS_NOT_SAVED_MESSAGE, status=500, code="status_not_saved")
    except Exception as e:
        return _internal_error(web, "Mark resolved API", e)


def register(routes, deps: RouteDependencies) -> None:
    routes.get("/doctor/statistics")(bound(api_get_statistics, deps))
    routes.post("/doctor/statistics/reset")(bound(api_reset_statistics, deps))
    routes.post("/doctor/mark_resolved")(bound(api_mark_error_resolved, deps))
