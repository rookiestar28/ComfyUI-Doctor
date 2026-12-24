"""The route-source helper reads a new route module without being told about it."""

from __future__ import annotations

from tests.route_sources import handler_source, route_source


def _tree(root, module: str) -> None:
    (root / "api_handlers").mkdir()
    (root / "services").mkdir()
    (root / "api_routes.py").write_text("PLANTED_IN_WIRING = 1\n", encoding="utf-8")
    (root / "services" / "routes.py").write_text("PLANTED_IN_SERVICES = 1\n", encoding="utf-8")
    (root / "api_handlers" / "planted_routes.py").write_text(module, encoding="utf-8")


def test_a_new_route_module_is_read(tmp_path):
    _tree(tmp_path, "PLANTED_IN_A_NEW_MODULE = 1\n")

    source = route_source(tmp_path)

    for marker in ("PLANTED_IN_WIRING", "PLANTED_IN_A_NEW_MODULE", "PLANTED_IN_SERVICES"):
        assert marker in source


def test_the_handler_of_a_route_is_found_by_its_registration(tmp_path):
    _tree(tmp_path, (
        "async def api_planted(request, deps):\n    return 'planted body'\n\n\n"
        "def register(routes, deps):\n    routes.post(\"/doctor/planted\")(bound(api_planted, deps))\n"
    ))

    assert "planted body" in handler_source("POST", "/doctor/planted", tmp_path)
