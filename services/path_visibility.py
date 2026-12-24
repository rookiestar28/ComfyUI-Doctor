"""Which local path values the replies of open routes may show.

Some GET routes stay open so the sidebar works without a token. Their local paths (user name, folder layout)
go only to callers that pass the admin check; everybody else gets the same keys with `null`.
"""

from __future__ import annotations

from typing import Any, Mapping

#: Path diagnostics fields that hold a fixed word, never a path.
PATH_FREE_DIAGNOSTIC_KEYS = frozenset({"install_mode", "source", "storage_source"})


def visible_path_diagnostics(diagnostics: Mapping[str, Any], *, allowed: bool) -> dict[str, Any]:
    """Return a copy of the path diagnostics with every value the caller may not see set to None.

    IMPORTANT: this is an allowlist. Do not turn it into a list of the path fields: a field added to the
    diagnostics later has to stay hidden until somebody decides that it holds no path.
    """
    if allowed:
        return dict(diagnostics)
    return {key: (value if key in PATH_FREE_DIAGNOSTIC_KEYS else None) for key, value in diagnostics.items()}
