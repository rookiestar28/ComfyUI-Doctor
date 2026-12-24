"""Say a lasting fault once per process instead of on every error or request."""

import threading
from typing import Set, Tuple

_lock = threading.Lock()
_seen: Set[Tuple[str, str]] = set()


def first_occurrence(site: str, error: BaseException) -> bool:
    """True the first time an error of this type is reported for this site."""
    key = (site, type(error).__name__)
    with _lock:
        if key in _seen:
            return False
        _seen.add(key)
        return True
