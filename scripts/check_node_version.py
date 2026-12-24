#!/usr/bin/env python3
"""The Node.js version rule of the full gates and the focused gates, in one place.

The gates run the Vitest unit lane, so they need a Node.js release that the locked Vitest supports and that
Doctor's Playwright harness has been validated on: 22.12 or newer 22.x, or 24.x. `npm test` alone (E2E) keeps
its wider range in scripts/preflight-js.mjs.

Usage:
  python scripts/check_node_version.py             # checks `node -v`
  python scripts/check_node_version.py v24.13.1    # checks the given version string

Exit codes: 0 = accepted, 1 = refused or unreadable.
"""

from __future__ import annotations

import re
import shutil
import subprocess
import sys
from typing import Optional, Sequence

REQUIREMENT = "Node.js 22.12 or newer 22.x, or 24.x"


def is_supported(version: str) -> bool:
    match = re.fullmatch(r"v?(\d+)\.(\d+)(?:\.\d+)?", version.strip())
    if not match:
        return False
    major, minor = int(match.group(1)), int(match.group(2))
    return (major == 22 and minor >= 12) or major == 24


def _installed_version() -> str:
    node = shutil.which("node")
    if node is None:
        return ""
    try:
        result = subprocess.run([node, "-v"], capture_output=True, text=True, timeout=30, check=False)
    except (OSError, subprocess.TimeoutExpired):
        return ""
    return result.stdout.strip() if result.returncode == 0 else ""


def main(argv: Optional[Sequence[str]] = None) -> int:
    arguments = sys.argv[1:] if argv is None else list(argv)
    version = arguments[0] if arguments else _installed_version()
    if is_supported(version):
        print(f"Node.js {version} is supported.")
        return 0
    print(
        f"{REQUIREMENT} is required to run the unit tests and E2E together. "
        f"Current: {version or 'not found or unreadable'}. `npm test` alone runs E2E on Node.js 18 to 25.",
        file=sys.stderr,
    )
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
