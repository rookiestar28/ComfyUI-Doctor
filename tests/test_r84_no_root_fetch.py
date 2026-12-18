"""R84 pins: Doctor's frontend reaches the host only through the host's own API and module paths.

Behind a reverse proxy that serves ComfyUI under a sub-path (``/comfy/``) two things break when the
frontend is written for a root mount:

* every backend call written as ``fetch('/doctor/...')`` goes to the origin root, not under the prefix;
* every host-module import that climbs more ``../`` than the file's real depth below the base resolves
  outside the prefix (URL resolution stops at ``/`` at a root mount, which hides the error there), so
  the module graph fails and Doctor never loads.

These scans read the shipped sources as text. The real-browser proof under a sub-path is
``tests/e2e/specs/subpath-transport.spec.js``.
"""

from __future__ import annotations

import re
from pathlib import Path
from typing import Iterator, List, Tuple

REPO_ROOT = Path(__file__).resolve().parents[1]
WEB_ROOT = REPO_ROOT / "web"
HELPER = WEB_ROOT / "utils" / "doctor_http.js"
# Vendored third-party bundles are not Doctor code and are never edited.
VENDORED_DIRS = {"lib"}

_FETCH_CALL = re.compile(r"(?<![\w$.])fetch\s*\(")
_ROUTE_LITERAL = re.compile(r"""["'`]/(?:doctor|debugger)/""")
_WINDOW_API = re.compile(r"\bwindow\s*\.\s*api\b")
_HOST_IMPORT = re.compile(r"""(?:from|import)\s*\(?\s*["']((?:\.\./)+)scripts/(app|api)\.js["']""")


def _doctor_sources() -> Iterator[Path]:
    for path in sorted(WEB_ROOT.rglob("*.js")):
        relative = path.relative_to(WEB_ROOT)
        if relative.parts[0] in VENDORED_DIRS:
            continue
        yield path


def _code_lines(path: Path) -> Iterator[Tuple[int, str]]:
    """Yield (line number, text) for lines that are not whole-line comments."""
    in_block = False
    for number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), start=1):
        stripped = line.strip()
        if in_block:
            if "*/" in stripped:
                in_block = False
            continue
        if stripped.startswith("/*"):
            if "*/" not in stripped:
                in_block = True
            continue
        if stripped.startswith("//") or stripped.startswith("*"):
            continue
        yield number, line


def _hits(pattern: "re.Pattern[str]", *, skip_helper: bool) -> List[str]:
    found: List[str] = []
    for path in _doctor_sources():
        if skip_helper and path == HELPER:
            continue
        for number, line in _code_lines(path):
            if pattern.search(line):
                found.append(f"{path.relative_to(REPO_ROOT).as_posix()}:{number}: {line.strip()[:110]}")
    return found


def test_r84_t2_the_transport_helper_exists_and_exports_doctor_fetch():
    assert HELPER.is_file(), "web/utils/doctor_http.js is the one transport helper"
    assert re.search(r"export\s+(?:async\s+)?function\s+doctorFetch\b", HELPER.read_text(encoding="utf-8"))


def test_r84_t2_no_raw_fetch_call_remains_outside_the_helper():
    found = _hits(_FETCH_CALL, skip_helper=True)
    assert found == [], "raw fetch() bypasses the host base path:\n" + "\n".join(found)


def test_r84_t2_no_root_absolute_backend_route_literal_remains_outside_the_helper():
    found = _hits(_ROUTE_LITERAL, skip_helper=True)
    # Route strings are fine as arguments to doctorFetch; they are the problem only when something
    # other than the helper sends them. The scan therefore allows a literal whose line names doctorFetch
    # or builds a route constant that is later passed to it.
    offenders = [line for line in found if "doctorFetch" not in line and "const endpoint" not in line
                 and "const route" not in line]
    assert offenders == [], "root-absolute route literal not routed through doctorFetch:\n" + "\n".join(offenders)


def test_r84_t2_no_window_api_read_remains():
    found = _hits(_WINDOW_API, skip_helper=False)
    assert found == [], "a real host never sets window.api (only the E2E harness does):\n" + "\n".join(found)


def test_r84_t2_every_host_import_resolves_to_the_base_scripts_directory():
    """The count of ``../`` must equal the file's depth below ``web/`` plus 2.

    ``web/doctor.js`` is served at ``<base>/extensions/<folder>/doctor.js``: two levels below the base,
    so it needs ``../../scripts/app.js``. ``web/tabs/x.js`` is one level deeper and needs three.
    """
    wrong: List[str] = []
    checked = 0
    for path in _doctor_sources():
        depth_below_web = len(path.relative_to(WEB_ROOT).parts) - 1
        expected = depth_below_web + 2
        text = path.read_text(encoding="utf-8")
        for match in _HOST_IMPORT.finditer(text):
            checked += 1
            actual = match.group(1).count("../")
            if actual != expected:
                wrong.append(
                    f"{path.relative_to(REPO_ROOT).as_posix()}: scripts/{match.group(2)}.js has {actual} '../', expected {expected}"
                )
    assert checked >= 13, f"expected to inspect the 13 known host imports, saw {checked}"
    assert wrong == [], "host import climbs outside the proxy prefix:\n" + "\n".join(wrong)
