"""The local telemetry buffer."""

from __future__ import annotations

from ..config import CONFIG
from ..services.admin_guard import validate_admin_request
from ..telemetry import get_telemetry_store
from .common import (
    _admin_denied_response,
    _error_response,
    _internal_error,
    bound,
    RouteDependencies,
    TELEMETRY_NOT_CLEARED_MESSAGE,
)


async def api_telemetry_status(request, deps: RouteDependencies):
    """
    Get telemetry status and buffer stats.
    Returns: {"success": bool, "enabled": bool, "stats": {...}}
    """
    web = deps.web
    try:
        store = get_telemetry_store()
        stats = store.get_stats()
        return web.json_response({
            "success": True,
            "enabled": store.enabled,
            "stats": stats,
            "upload_destination": None,  # Phase 1-3: local only
        })
    except Exception as e:
        return _internal_error(web, "Telemetry status API", e)


async def api_telemetry_buffer(request, deps: RouteDependencies):
    """
    Get buffered telemetry events.
    Returns: {"success": bool, "events": [...]}
    """
    web = deps.web
    try:
        store = get_telemetry_store()
        events = store.get_buffer()
        return web.json_response({
            "success": True,
            "events": events,
            "count": len(events),
        })
    except Exception as e:
        return _internal_error(web, "Telemetry buffer API", e)


async def api_telemetry_track(request, deps: RouteDependencies):
    """
    Record a telemetry event.
    Body: {"category": str, "action": str, "label"?: str, "value"?: int}
    Returns: {"success": bool, "message": str}
    """
    web = deps.web
    try:
        # Security: Same-origin check (reject cross-origin requests)
        origin = request.headers.get("Origin", "")
        host = request.headers.get("Host", "")
        if origin:
            # Extract host from origin (e.g., "http://localhost:8188" -> "localhost:8188")
            from urllib.parse import urlparse
            origin_host = urlparse(origin).netloc
            if origin_host and host and origin_host != host:
                return _error_response(web, "Cross-origin request rejected", status=403, code="cross_origin_rejected")

        # Security: Check Content-Type
        content_type = request.headers.get("Content-Type", "")
        if "application/json" not in content_type:
            return _error_response(web, "Content-Type must be application/json", status=400, code="invalid_content_type")

        # Security: Payload size limit (1KB)
        content_length = request.content_length or 0
        if content_length > 1024:
            return _error_response(web, "Payload too large", status=413, code="payload_too_large")

        # Parse JSON
        try:
            data = await request.json()
        except Exception:
            return _error_response(web, "Invalid JSON", status=400, code="invalid_json")

        if not isinstance(data, dict):
            return _error_response(web, "Invalid JSON", status=400, code="invalid_json")

        # Security: Reject unexpected fields
        allowed_fields = {"category", "action", "label", "value"}
        if set(data.keys()) - allowed_fields:
            return _error_response(web, "Unexpected fields", status=400, code="unexpected_fields")

        # Track event
        store = get_telemetry_store()
        success, message = store.track(data)

        return web.json_response({"success": success, "message": message})
    except Exception as e:
        return _internal_error(web, "Telemetry track API", e)


async def api_telemetry_clear(request, deps: RouteDependencies):
    """
    Clear all buffered telemetry events.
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
        store = get_telemetry_store()
        if store.clear() is False:
            return _error_response(web, TELEMETRY_NOT_CLEARED_MESSAGE, status=500, code="telemetry_clear_failed")
        return web.json_response({"success": True, "message": "Buffer cleared"})
    except Exception as e:
        return _internal_error(web, "Telemetry clear API", e)


async def api_telemetry_export(request, deps: RouteDependencies):
    """
    Export telemetry buffer as downloadable JSON file.
    Returns: JSON file download
    """
    web = deps.web
    try:
        store = get_telemetry_store()
        json_data = store.export_json()

        return web.Response(
            body=json_data,
            content_type="application/json",
            headers={
                "Content-Disposition": "attachment; filename=telemetry_export.json"
            }
        )
    except Exception as e:
        return _internal_error(web, "Telemetry export API", e)


async def api_telemetry_toggle(request, deps: RouteDependencies):
    """
    Toggle telemetry enabled/disabled state.
    Body: {"enabled": bool}
    Returns: {"success": bool, "enabled": bool}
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
        enabled = data.get("enabled", False)

        store = get_telemetry_store()
        store.enabled = bool(enabled)

        return web.json_response({
            "success": True,
            "enabled": store.enabled,
            "message": "Telemetry enabled" if store.enabled else "Telemetry disabled"
        })
    except Exception as e:
        return _internal_error(web, "Telemetry toggle API", e)


def register(routes, deps: RouteDependencies) -> None:
    # Initialize telemetry with config setting
    get_telemetry_store().enabled = CONFIG.telemetry_enabled

    routes.get("/doctor/telemetry/status")(bound(api_telemetry_status, deps))
    routes.get("/doctor/telemetry/buffer")(bound(api_telemetry_buffer, deps))
    routes.post("/doctor/telemetry/track")(bound(api_telemetry_track, deps))
    routes.post("/doctor/telemetry/clear")(bound(api_telemetry_clear, deps))
    routes.get("/doctor/telemetry/export")(bound(api_telemetry_export, deps))
    routes.post("/doctor/telemetry/toggle")(bound(api_telemetry_toggle, deps))
