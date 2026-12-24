"""The sidebar sends the admin token with exactly the guarded operations it calls.

A new guarded route that the sidebar uses fails here until `web/utils/doctor_http.js` lists it.
"""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import List, Set, Tuple

ROOT = Path(__file__).resolve().parent.parent
HTTP_METHODS = {"get", "post", "put", "delete", "patch"}


def _listed() -> Set[str]:
    source = (ROOT / "web/utils/doctor_http.js").read_text(encoding="utf-8")
    block = re.search(r"GUARDED_OPERATIONS = Object\.freeze\(\[(.*?)\]\)", source, re.S)
    assert block, "GUARDED_OPERATIONS not found"
    return set(re.findall(r"'([A-Z]+ /[^']+)'", block.group(1)))


def _guarded_by_the_server() -> Set[str]:
    spec = json.loads((ROOT / "docs/openapi.json").read_text(encoding="utf-8"))
    return {
        f"{method.upper()} {path}"
        for path, item in spec["paths"].items()
        for method, operation in item.items()
        if method in HTTP_METHODS and operation.get("security")
    }


def _calls(source: str) -> List[str]:
    """The argument text of every `doctorFetch(...)` call outside comments."""
    calls = []
    for match in re.finditer(r"doctorFetch\(", source):
        line = source[source.rfind("\n", 0, match.start()) + 1 : match.start()]
        if line.strip().startswith(("*", "//", "/*")) or line.rstrip().endswith("function"):
            continue
        depth, position = 1, match.end()
        while depth:
            depth += {"(": 1, ")": -1}.get(source[position], 0)
            position += 1
        calls.append(source[match.end() : position - 1])
    return calls


def _called_by_the_sidebar() -> Tuple[Set[str], List[str]]:
    operations, unread = set(), []
    for path in sorted((ROOT / "web").rglob("*.js")):
        if "lib" in path.relative_to(ROOT / "web").parts:
            continue
        for call in _calls(path.read_text(encoding="utf-8")):
            route = re.match(r"\s*(['\"`])(/.*?)\1", call)
            if not route:
                unread.append(f"{path.name}: {call.split(',')[0].strip()}")
                continue
            template = re.sub(r"\$\{encodeURIComponent\(provider\)\}", "{provider}", route.group(2).split("?")[0])
            method = re.search(r"\bmethod:\s*['\"](\w+)['\"]", call)
            operations.add(f"{method.group(1).upper() if method else 'GET'} {template}")
    return operations, unread


def test_the_list_holds_the_guarded_operations_the_sidebar_calls():
    called, _ = _called_by_the_sidebar()

    assert _listed() == called & _guarded_by_the_server()


def test_every_call_names_its_route_except_the_two_known_ones():
    _, unread = _called_by_the_sidebar()

    # Both read the language table from a route held in a variable; it is an open GET route.
    assert unread == ["doctor.js: endpoint", "doctor_ui.js: endpoint"]
