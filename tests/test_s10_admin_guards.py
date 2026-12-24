"""
S10 regression tests:
- Ensure write-sensitive endpoints are admin-guarded.
- Keep route-level guard coverage explicit for future refactors.
"""

from pathlib import Path
from tests.route_sources import handler_source, route_source


def _load_source(relative_path: str) -> str:
    root = Path(__file__).resolve().parent.parent
    candidate = root / relative_path
    if candidate.exists():
        return candidate.read_text(encoding="utf-8")
    raise FileNotFoundError(f"Cannot find {relative_path}")


def _function_block(source: str, function_name: str) -> str:
    marker = f"async def {function_name}("
    start = source.find(marker)
    assert start >= 0, f"Function missing: {function_name}"

    next_idx = source.find("\nasync def ", start + len(marker))
    if next_idx < 0:
        next_idx = len(source)
    return source[start:next_idx]


def test_s10_write_sensitive_routes_are_admin_guarded():
    for path in (
        "/debugger/clear_history",
        "/doctor/statistics/reset",
        "/doctor/mark_resolved",
        "/doctor/telemetry/clear",
        "/doctor/telemetry/toggle",
        "/doctor/health_ack",
    ):
        assert "validate_admin_request(" in handler_source("POST", path), f"Missing admin guard: {path}"


def test_s10_job_mutation_handlers_are_admin_guarded():
    routes_source = _load_source("services/routes.py")

    for function_name in ("api_resume_job", "api_cancel_job"):
        block = _function_block(routes_source, function_name)
        assert "validate_admin_request(" in block, f"Missing admin guard in {function_name}"


def test_s10_package_entrypoint_only_wires_route_modules():
    source = _load_source("__init__.py")

    assert "register_api_routes(" in source
    assert "@server.PromptServer.instance.routes." not in source
    assert "async def api_" not in source


def test_a11_api_routes_keep_expected_method_path_contracts():
    source = route_source()
    expected_markers = [
        'routes.get("/debugger/last_analysis")',
        'routes.post("/debugger/set_language")',
        'routes.get("/doctor/ui_text")',
        'routes.post("/doctor/analyze")',
        'routes.post("/doctor/chat")',
        'routes.get("/debugger/history")',
        'routes.post("/debugger/clear_history")',
        'routes.get("/doctor/provider_defaults")',
        'routes.get("/doctor/secrets/status")',
        'routes.put("/doctor/secrets")',
        'routes.delete("/doctor/secrets/{provider}")',
        'routes.post("/doctor/verify_key")',
        'routes.post("/doctor/list_models")',
        'routes.get("/doctor/statistics")',
        'routes.post("/doctor/statistics/reset")',
        'routes.post("/doctor/mark_resolved")',
        'routes.post("/doctor/feedback/preview")',
        'routes.post("/doctor/feedback/submit")',
        'routes.get("/doctor/health")',
        'routes.get("/doctor/telemetry/status")',
        'routes.get("/doctor/telemetry/buffer")',
        'routes.post("/doctor/telemetry/track")',
        'routes.post("/doctor/telemetry/clear")',
        'routes.get("/doctor/telemetry/export")',
        'routes.post("/doctor/telemetry/toggle")',
        'routes.post("/doctor/health_check")',
        'routes.get("/doctor/health_report")',
        'routes.get("/doctor/health_history")',
        'routes.post("/doctor/health_ack")',
    ]

    for marker in expected_markers:
        assert marker in source, f"Missing route contract: {marker}"
