"""
Admin guard helpers for write-sensitive endpoints.
"""

from __future__ import annotations

import hmac
import ipaddress
import os
from typing import Any, Dict, Optional, Tuple


def _is_truthy(value: str) -> bool:
    return (value or "").strip().lower() in {"1", "true", "yes", "on"}


def get_admin_token() -> str:
    return os.getenv("DOCTOR_ADMIN_TOKEN", "").strip()


def is_admin_token_required() -> bool:
    return _is_truthy(os.getenv("DOCTOR_REQUIRE_ADMIN_TOKEN", "0"))


def is_remote_admin_allowed() -> bool:
    return _is_truthy(os.getenv("DOCTOR_ALLOW_REMOTE_ADMIN", "0"))


def get_admin_guard_startup_warning() -> str:
    configured_token = get_admin_token()
    if configured_token:
        return ""

    if is_admin_token_required():
        return (
            "DOCTOR_REQUIRE_ADMIN_TOKEN=1 is set but DOCTOR_ADMIN_TOKEN is not configured; "
            "admin-gated endpoints will fail closed."
        )

    return (
        "DOCTOR_ADMIN_TOKEN is not configured; loopback convenience mode is active. "
        "Any local process can call admin-gated loopback endpoints. "
        "Set DOCTOR_REQUIRE_ADMIN_TOKEN=1 with DOCTOR_ADMIN_TOKEN for shared servers."
    )


def is_loopback_request(request: Any) -> bool:
    remote = (getattr(request, "remote", None) or "").strip()
    if not remote:
        # Fallback to transport peername if available
        try:
            peer = request.transport.get_extra_info("peername")
            if isinstance(peer, tuple) and peer:
                remote = str(peer[0])
        except Exception:
            remote = ""

    if not remote:
        return False

    if remote in {"localhost", "::1"}:
        return True

    try:
        return ipaddress.ip_address(remote).is_loopback
    except Exception:
        return False


def _tokens_match(provided: str, configured: str) -> bool:
    """
    Constant-time token comparison.

    IMPORTANT (S37): never go back to `provided == configured`. A plain comparison stops at the first
    differing byte, and the project's own convention (secret_store.py) is `hmac.compare_digest`.
    Both sides are encoded with `surrogatepass` on purpose: aiohttp decodes header bytes with
    `surrogateescape` (lone surrogates U+DC80 to U+DCFF) and a JSON body can carry any lone surrogate
    through a unicode escape, such as U+D800. A strict `.encode("utf-8")` raises on those and would turn a
    wrong token into an unhandled HTTP 500, and `compare_digest(str, str)` raises `TypeError` on any
    non-ASCII text.
    """
    if not isinstance(provided, str) or not isinstance(configured, str):
        return False
    if not provided or not configured:
        return False
    return hmac.compare_digest(
        provided.encode("utf-8", "surrogatepass"),
        configured.encode("utf-8", "surrogatepass"),
    )


def _extract_admin_token(request: Any, payload: Optional[Dict[str, Any]] = None) -> str:
    # A JSON body can be any value: a non-dict payload or a non-string token counts as absent, so a
    # hostile body ends in the normal 401 and never in an AttributeError (HTTP 500).
    body = payload if isinstance(payload, dict) else {}
    raw_body_token = body.get("admin_token")
    body_token = raw_body_token.strip() if isinstance(raw_body_token, str) else ""
    if body_token:
        return body_token

    header_token = (
        request.headers.get("X-Doctor-Admin-Token", "").strip()
        or request.headers.get("X-Admin-Token", "").strip()
    )
    if header_token:
        return header_token

    auth = request.headers.get("Authorization", "").strip()
    if auth.lower().startswith("bearer "):
        return auth[7:].strip()
    return ""


def validate_admin_request(request: Any, payload: Optional[Dict[str, Any]] = None) -> Tuple[bool, str, str]:
    """
    Returns: (allowed, code, message)
    codes: ok | unauthorized | remote_admin_denied
    """
    configured_token = get_admin_token()
    provided_token = _extract_admin_token(request, payload=payload)

    if configured_token:
        if _tokens_match(provided_token, configured_token):
            return True, "ok", "authorized"
        return False, "unauthorized", "Invalid or missing admin token"

    if is_admin_token_required():
        # CRITICAL: fail closed for shared-server deployments that opt out of loopback convenience mode.
        return False, "unauthorized", "Admin token required; configure DOCTOR_ADMIN_TOKEN"

    # Convenience mode: no token configured. Any local process can call loopback endpoints.
    if is_loopback_request(request):
        return True, "ok", "authorized (loopback convenience mode)"

    if is_remote_admin_allowed():
        return True, "ok", "authorized (remote opt-in)"

    return False, "remote_admin_denied", "Remote admin denied by default; set DOCTOR_ALLOW_REMOTE_ADMIN=1"
