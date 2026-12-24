"""The text of every module that defines Doctor HTTP routes, found by directory and never by a hand-written list.

A test that asserts something is ABSENT passes on a file that no longer holds the code, so every test that reads
route source reads it from here.
"""

from __future__ import annotations

import ast
import re
from pathlib import Path
from typing import List

PROJECT_ROOT = Path(__file__).resolve().parent.parent


def route_source_files(root: Path = PROJECT_ROOT) -> List[Path]:
    return [root / "api_routes.py", *sorted((root / "api_handlers").glob("*.py")), root / "services" / "routes.py"]


def route_source(root: Path = PROJECT_ROOT) -> str:
    return "\n".join(path.read_text(encoding="utf-8") for path in route_source_files(root))


def handler_source(method: str, path: str, root: Path = PROJECT_ROOT) -> str:
    """The source of the one function registered for `method path`."""
    registration = rf'routes\.{method.lower()}\("{re.escape(path)}"\)'
    names = re.findall(
        rf"{registration}(?:\((?:bound\()?|\s*\n\s*async def )(\w+)", route_source(root)
    )
    assert len(names) == 1, f"{method} {path} is registered {len(names)} times: {names}"

    found = []
    for source_file in route_source_files(root):
        source = source_file.read_text(encoding="utf-8")
        found += [
            ast.get_source_segment(source, node)
            for node in ast.walk(ast.parse(source))
            if isinstance(node, ast.AsyncFunctionDef) and node.name == names[0]
        ]
    assert len(found) == 1, f"{names[0]} is defined {len(found)} times"
    return found[0]
