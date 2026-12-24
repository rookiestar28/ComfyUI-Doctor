"""Shared JSON response helpers for Doctor API routes."""

from __future__ import annotations

from typing import Any, Mapping


INTERNAL_ERROR_CODE = "internal_error"
INTERNAL_ERROR_MESSAGE = "The request could not be completed. Check the ComfyUI server log."


def error_payload(message: Any, code: str | None = None, extra: Mapping[str, Any] | None = None) -> dict[str, Any]:
    """Build the standard Doctor API error envelope."""
    text = str(message)
    payload: dict[str, Any] = {
        "success": False,
        "error": code or text,
        "message": text,
    }
    if extra:
        payload.update(dict(extra))
    return payload


def error_response(web, message: Any, status: int, code: str | None = None, extra: Mapping[str, Any] | None = None):
    """Return a standardized JSON error response without importing aiohttp at module import time."""
    return web.json_response(error_payload(message, code=code, extra=extra), status=status)


def admin_denied_response(web, code: str, message: str):
    """Return the standard admin denial response while preserving 401/403 semantics."""
    status_code = 401 if code == "unauthorized" else 403
    return error_response(web, message, status_code, code=code)


def internal_error_response(
    web,
    logger,
    operation: str,
    error: BaseException,
    *,
    extra: Mapping[str, Any] | None = None,
    type_only: bool = False,
):
    """Log an unexpected exception once and answer 500 with a fixed sentence.

    CRITICAL: exception text never goes into a reply. It can hold local paths, user names, addresses or
    parts of a secret, and some of these routes are open to other machines. Do not pass `str(error)` to a
    response helper "for debugging": the operator reads the log line written here.

    `type_only` is for the key store, whose error text holds the store path: its log line names the type
    and `errno` only.
    """
    if type_only:
        number = getattr(error, "errno", None)
        cause = type(error).__name__ + ("" if number is None else f" errno={number}")
    else:
        cause = f"{type(error).__name__}: {error}"
    logger.error("%s failed: %s", operation, cause)
    return error_response(web, INTERNAL_ERROR_MESSAGE, 500, code=INTERNAL_ERROR_CODE, extra=extra)
