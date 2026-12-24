"""The route layer stays wired by visible imports and parameters."""

from __future__ import annotations

import ast
import builtins
import symtable
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
LAYER = [ROOT / "api_routes.py", *sorted((ROOT / "api_handlers").glob("*.py"))]


def _undefined(source: str, filename: str) -> set:
    """Globals that are read but never bound at module level (the pyflakes F821 rule)."""
    top = symtable.symtable(source, filename, "exec")
    bound = {s.get_name() for s in top.get_symbols() if s.is_assigned() or s.is_imported() or s.is_namespace()}
    bound |= set(dir(builtins)) | {"__file__", "__name__"}
    missing = set()

    def walk(table):
        missing.update(
            s.get_name() for s in table.get_symbols()
            if s.is_referenced() and (s.is_global() or table is top) and s.get_name() not in bound
        )
        for child in table.get_children():
            walk(child)

    walk(top)
    return missing


def test_the_check_finds_an_undefined_name():
    assert _undefined("def f():\n    return not_defined_anywhere\n", "planted.py") == {"not_defined_anywhere"}


@pytest.mark.parametrize("path", LAYER, ids=lambda path: path.name)
def test_no_name_is_undefined_and_nothing_is_injected(path):
    source = path.read_text(encoding="utf-8")

    assert _undefined(source, path.name) == set()
    assert "globals().update" not in source


@pytest.mark.parametrize("path", LAYER, ids=lambda path: path.name)
def test_no_function_is_over_150_lines(path):
    for node in ast.walk(ast.parse(path.read_text(encoding="utf-8"))):
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            assert node.end_lineno - node.lineno + 1 <= 150, node.name


def test_every_domain_module_is_registered():
    # The route tables are also read from source, where a module nobody registers would look registered.
    wiring = (ROOT / "api_routes.py").read_text(encoding="utf-8")
    modules = sorted(path.stem for path in (ROOT / "api_handlers").glob("*_routes.py"))

    assert modules
    assert [name for name in modules if f"{name}.register(routes, deps)" not in wiring] == []


@pytest.mark.parametrize("path", LAYER, ids=lambda path: path.name)
def test_no_registration_function_is_over_60_lines(path):
    for node in ast.walk(ast.parse(path.read_text(encoding="utf-8"))):
        if isinstance(node, ast.FunctionDef) and node.name.startswith(("register", "_register")):
            assert node.end_lineno - node.lineno + 1 <= 60, node.name
