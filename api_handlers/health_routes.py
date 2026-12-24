"""The server health report.

IMPORTANT: nothing here may import the diagnostics or the telemetry. /doctor/health is the route that has to
answer when one of them cannot load.
"""

from __future__ import annotations

from ..config import CONFIG
from ..logger import get_last_analysis, get_logger_metrics
from ..security import get_ssrf_metrics
from ..services.admin_guard import validate_admin_request
from ..services.doctor_paths import get_doctor_data_dir, get_path_diagnostics
from ..services.dynamic_vram_advisory import get_dynamic_vram_advisory
from ..services.path_visibility import visible_path_diagnostics
from ..session_manager import SessionManager
from .common import _internal_error, bound, RouteDependencies


async def api_health(request, deps: RouteDependencies):
    """
    Health endpoint for internal diagnostics.
    Returns logger queue stats, SSRF counters, and last analysis state.
    """
    web = deps.web
    try:
        last_analysis = get_last_analysis()
        analysis_meta = last_analysis.get("analysis_metadata") or {}
        # IMPORTANT: the route stays open; local paths go to callers that pass the admin check only.
        paths_allowed, _, _ = validate_admin_request(request)
        payload = {
            "logger": get_logger_metrics(),
            "dynamic_vram_advisory": get_dynamic_vram_advisory(),
            "ssrf": get_ssrf_metrics(),
            "storage": {
                "data_dir": get_doctor_data_dir() if paths_allowed else None,
                "history_size_bytes": getattr(CONFIG, "history_size_bytes", 0),
                "path_diagnostics": visible_path_diagnostics(get_path_diagnostics(), allowed=paths_allowed),
                "paths_hidden": not paths_allowed,
            },
            "outbound_proxy": SessionManager.get_proxy_diagnostics(),
            "last_analysis": {
                "timestamp": last_analysis.get("timestamp"),
                "pipeline_status": analysis_meta.get("pipeline_status"),
            },
        }
        return web.json_response({"success": True, "health": payload})
    except Exception as e:
        return _internal_error(web, "Health API", e)


def register(routes, deps: RouteDependencies) -> None:
    routes.get("/doctor/health")(bound(api_health, deps))
