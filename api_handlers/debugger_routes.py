"""The last analysis, the history, the language and the UI texts."""

from __future__ import annotations

from ..i18n import SUPPORTED_LANGUAGES, UI_TEXT, get_language, set_language
from ..logger import clear_analysis_history, get_analysis_history, get_last_analysis
from ..services.admin_guard import validate_admin_request
from .common import (
    _admin_denied_response,
    _error_response,
    _internal_error,
    bound,
    HISTORY_NOT_CLEARED_MESSAGE,
    RouteDependencies,
)


async def api_get_last_analysis(request, deps: RouteDependencies):
    """
    API endpoint to get the last error analysis.

    Returns:
        JSON with status, log_path, last error details, and suggestion.
    """
    web = deps.web
    log_path = deps.log_path
    analysis = get_last_analysis()
    # The route stays open (the sidebar polls it), so a refusal is no error: only the path is withheld.
    paths_allowed, _, _ = validate_admin_request(request)
    return web.json_response({
        "status": "running",
        "log_path": log_path if paths_allowed else None,
        "language": get_language(),
        "supported_languages": SUPPORTED_LANGUAGES,
        "last_error": analysis.get("error"),
        "suggestion": analysis.get("suggestion"),
        "timestamp": analysis.get("timestamp"),
        "node_context": analysis.get("node_context"),
        "analysis_metadata": analysis.get("analysis_metadata"),
        "matched_pattern_id": analysis.get("matched_pattern_id"),
        "pattern_category": analysis.get("pattern_category"),
        "pattern_priority": analysis.get("pattern_priority"),
        "resolution_status": analysis.get("resolution_status"),
    })


async def api_set_language(request, deps: RouteDependencies):
    """
    API endpoint to change the suggestion language.

    Body: {"language": "zh_TW"}
    """
    web = deps.web
    try:
        data = await request.json()
    except Exception:
        return _error_response(web, "Invalid JSON", status=400, code="invalid_json")

    try:
        if "language" in data:
            set_language(data["language"])
            return web.json_response({"success": True, "language": data["language"]})
        return _error_response(web, "Missing language parameter", status=400, code="missing_language")
    except Exception as e:
        return _internal_error(web, "Set language API", e)


async def api_get_ui_text(request, deps: RouteDependencies):
    """
    API endpoint to get all UI text translations for current language.

    Query params (optional): ?lang=zh_TW
    """
    web = deps.web
    try:
        lang = request.query.get("lang", get_language())
        ui_text = UI_TEXT.get(lang, UI_TEXT["en"])

        def _get_doctor_meta() -> dict:
            # Best-effort metadata for UI display.
            # IMPORTANT: prefer pyproject.toml values for UI consistency.
            meta = {
                "name": "ComfyUI-Doctor",
                "version": "unknown",
                "repository": "https://github.com/rookiestar28/ComfyUI-Doctor",
            }

            # Primary source: local pyproject.toml
            try:
                from pathlib import Path
                import re

                # IMPORTANT: this file is one level below the package root; with a single `.parent` the version
                # silently reads as unknown.
                pyproject_path = Path(__file__).resolve().parent.parent / "pyproject.toml"
                if pyproject_path.exists():
                    content = pyproject_path.read_text(encoding="utf-8", errors="ignore")
                    m = re.search(r'(?m)^version\s*=\s*"([^"]+)"\s*$', content)
                    if m:
                        meta["version"] = m.group(1).strip()
                    m_repo = re.search(
                        r'(?ms)^\[project\.urls\].*?^Repository\s*=\s*"([^"]+)"\s*$',
                        content,
                    )
                    if m_repo:
                        meta["repository"] = m_repo.group(1).strip()
            except Exception:
                pass

            # Fallback source: installed distribution metadata.
            if meta["version"] in ("unknown", "", None):
                try:
                    import importlib.metadata as _metadata  # py3.8+

                    # Distribution name may differ depending on install method.
                    for dist_name in ("ComfyUI-Doctor", "comfyui-doctor"):
                        try:
                            meta["version"] = _metadata.version(dist_name)
                            break
                        except Exception:
                            pass
                except Exception:
                    pass
            return meta

        return web.json_response({
            "language": lang,
            "text": ui_text,
            "meta": _get_doctor_meta(),
        })
    except Exception as e:
        return _internal_error(web, "UI text API", e)


async def api_get_history(request, deps: RouteDependencies):
    """
    API endpoint to get error analysis history.

    Returns:
        JSON with history list (most recent first).
    """
    web = deps.web
    return web.json_response({
        "history": get_analysis_history(),
        "count": len(get_analysis_history()),
    })


async def api_clear_history(request, deps: RouteDependencies):
    """
    API endpoint to clear error analysis history.

    Returns:
        JSON with success status.
    """
    web = deps.web
    payload = {}
    try:
        if request.can_read_body:
            payload = await request.json()
    except Exception:
        payload = {}

    # CRITICAL: every route that reaches clear_analysis_history() is admin-gated, and the guard runs
    # before any side effect. An unguarded twin of /doctor/statistics/reset lets any caller delete the
    # whole history.
    allowed, code, message = validate_admin_request(request, payload=payload)
    if not allowed:
        return _admin_denied_response(web, code, message)

    try:
        if not clear_analysis_history():
            return _error_response(web, HISTORY_NOT_CLEARED_MESSAGE, status=500, code="clear_history_failed")
        return web.json_response({"success": True})
    except Exception as e:
        return _internal_error(web, "Clear history API", e)


def register(routes, deps: RouteDependencies) -> None:
    routes.get("/debugger/last_analysis")(bound(api_get_last_analysis, deps))
    routes.post("/debugger/set_language")(bound(api_set_language, deps))
    routes.get("/doctor/ui_text")(bound(api_get_ui_text, deps))
    routes.get("/debugger/history")(bound(api_get_history, deps))
    routes.post("/debugger/clear_history")(bound(api_clear_history, deps))
