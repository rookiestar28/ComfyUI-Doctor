"""What the route modules share: the start-up dependencies, the reply helpers and the fixed messages."""

from __future__ import annotations

import functools
import logging
from dataclasses import dataclass, field
from typing import Any, Callable

from ..config import CONFIG
from ..llm_client import (
    FAILURE_DESTINATION_NOT_ALLOWED,
    FAILURE_HTTP_STATUS,
    FAILURE_RATE_LIMITED,
    FAILURE_REDIRECT,
    FAILURE_TIMEOUT,
    RetryConfig,
)
from ..security import record_ssrf_block
from ..services.api_response import admin_denied_response, error_response, internal_error_response
from ..services.llm_keys import resolve_api_key
from ..services.outbound_policy import (
    DESTINATION_NOT_ALLOWED,
    DESTINATION_NOT_ALLOWED_MESSAGE,
    Destination,
    get_destination_registry,
)

logger = logging.getLogger("ComfyUI-Doctor-API")


@dataclass(frozen=True)
class RouteDependencies:
    """What exists only at start: the host's modules and the values `__init__.py` reads once.

    Everything a module can import, it imports.
    """

    web: Any
    aiohttp: Any
    log_path: str
    token_budget_service: Any
    doctor_llm_base_url: str
    ollama_base_url: str
    lmstudio_base_url: str
    close_retry_response: Callable[[Any], None]
    startup_print: Callable[..., None]


def bound(handler, deps: RouteDependencies):
    """The handler aiohttp calls: `handler(request, deps)` under the handler's own name."""

    @functools.wraps(handler)
    async def route(request):
        return await handler(request, deps)

    return route


# Fixed client-facing messages. Upstream bodies, resolved addresses and raw exception text are
# never returned to the caller (they would turn any reachable endpoint into a read oracle).
CONNECTION_FAILED_MESSAGE = "Could not connect to the LLM provider."
REDIRECT_MESSAGE = "The LLM provider answered with a redirect, which is not followed."
RATE_LIMITED_UPSTREAM_MESSAGE = "The LLM provider rate limit was exceeded. Please retry later."
TIMEOUT_MESSAGE = "The LLM provider did not respond in time."
HISTORY_NOT_CLEARED_MESSAGE = (
    "The history could not be fully cleared; the old data may still be on disk. See the server log."
)
TELEMETRY_NOT_CLEARED_MESSAGE = (
    "The telemetry buffer was emptied in memory, but its file could not be written; the old data is still on disk."
)
STATUS_NOT_SAVED_MESSAGE = (
    "The status was changed but could not be saved, so it holds for this session only. See the server log."
)


def _error_response(web, message: str, status: int, code: str | None = None, extra: dict | None = None):
    """Standardized Doctor API error response payload/status."""
    return error_response(web, message, status, code=code, extra=extra)


def _admin_denied_response(web, code: str, message: str):
    """Standardized admin denial response payload/status for write-sensitive APIs."""
    return admin_denied_response(web, code, message)


def _internal_error(web, operation: str, error: BaseException, *, extra: dict | None = None,
                    type_only: bool = False):
    """The reply for an unexpected exception (see internal_error_response)."""
    return internal_error_response(web, logger, operation, error, extra=extra, type_only=type_only)


def _invalid_parameter(web, name: str):
    return _error_response(
        web, f"Parameter '{name}' must be an integer", status=400, code="invalid_parameter"
    )


def _local_llm_auth_placeholder() -> str:
    return "local-llm"


def _upstream_status_message(status: int) -> str:
    return f"The LLM provider returned HTTP {int(status)}."


def _match_destination(base_url: object, route_name: str) -> "Destination | None":
    """Return the operator-approved destination for a requested base URL (no DNS, no I/O).

    CRITICAL: this exact-match lookup is the only way a request selects an outbound destination;
    outbound URLs must be built from the returned entry, never from the caller's string.
    """
    destination = get_destination_registry().match(base_url)
    if destination is None:
        record_ssrf_block(DESTINATION_NOT_ALLOWED)
        logger.warning(f"Outbound destination refused in {route_name}: base URL is not approved")
    return destination


@dataclass(frozen=True)
class LLMTarget:
    """An approved destination and the key that may be sent to it."""

    destination: Destination
    base_url: str
    api_key: str = field(repr=False)
    is_local: bool


def _resolve_target(web, path: str, base_url: object, provider, request_api_key, label: str):
    """Returns (target, None), or (None, the refusal). `label` names the caller in the log line."""
    # S29: only operator-approved destinations (exact match before any DNS or socket use)
    destination = _match_destination(base_url, path)
    if destination is None:
        return None, _error_response(web, DESTINATION_NOT_ALLOWED_MESSAGE, status=403, code=DESTINATION_NOT_ALLOWED)

    # Resolve API key via request -> ENV -> server store
    api_key, key_source, resolved_provider, is_local = resolve_api_key(
        base_url=destination.base_url,
        provider_hint=provider,
        request_api_key=request_api_key,
        destination=destination,
    )
    if not api_key and not is_local:
        return None, _error_response(web, "Missing API Key", status=401, code="missing_api_key")
    logger.info(f"{label} key source={key_source}, provider={resolved_provider or 'unknown'}, local={is_local}")
    return LLMTarget(destination, destination.base_url, api_key, is_local), None


def _retry_config() -> RetryConfig:
    """R6: the retry policy of a provider request."""
    return RetryConfig(
        max_retries=CONFIG.llm_max_retries,
        request_timeout_seconds=CONFIG.llm_request_timeout,
        total_timeout_seconds=CONFIG.llm_total_timeout,
        retry_on_5xx=False,  # Conservative: a repeated POST can be billed twice
    )


def _failed_node_id(node_context):
    """The id under which a node context names the failed node."""
    return (
        node_context.get("display_node")
        or node_context.get("node_id")
        or node_context.get("real_node_id")
        or node_context.get("id")
    )


def _retry_failure_message(result) -> "tuple[str, str]":
    """Map a failed retry result to (code, fixed message) without upstream or network text."""
    kind = getattr(result, "failure_kind", None)
    status = getattr(result, "status", None)
    if status is None and getattr(result, "response", None) is not None:
        status = getattr(result.response, "status", None)
    if kind == FAILURE_DESTINATION_NOT_ALLOWED:
        return DESTINATION_NOT_ALLOWED, DESTINATION_NOT_ALLOWED_MESSAGE
    if kind == FAILURE_REDIRECT:
        return "llm_error", REDIRECT_MESSAGE
    if kind == FAILURE_RATE_LIMITED:
        return "llm_error", RATE_LIMITED_UPSTREAM_MESSAGE
    if kind == FAILURE_TIMEOUT:
        return "llm_error", TIMEOUT_MESSAGE
    if (kind == FAILURE_HTTP_STATUS or kind is None) and isinstance(status, int):
        return "llm_error", _upstream_status_message(status)
    return "network_error", CONNECTION_FAILED_MESSAGE
