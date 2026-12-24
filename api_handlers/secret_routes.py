"""The server-side key store: status, save and delete."""

from __future__ import annotations

import logging

from ..services.admin_guard import validate_admin_request
from ..services.llm_keys import get_provider_status
from ..services.secret_store import STORE_LOCKED_ERROR_CODE, SecretStoreLockedError, get_secret_store
from .common import _admin_denied_response, _error_response, _internal_error, bound, RouteDependencies

logger = logging.getLogger("ComfyUI-Doctor-API")


async def api_secrets_status(request, deps: RouteDependencies):
    """
    Get provider key status without exposing secret values.
    Admin-gated to prevent leaking configuration sources.
    """
    web = deps.web
    try:
        # S8: read-only guard — loopback convenience, remote needs token
        allowed, code, message = validate_admin_request(request)
        if not allowed:
            return _admin_denied_response(web, code, message)

        providers = get_provider_status()
        return web.json_response({
            "success": True,
            "providers": providers,
            # State name only (ok, empty, locked_key_required, locked_key_mismatch, corrupt).
            "store": {"state": get_secret_store().get_state()},
        })
    except Exception as e:
        return _internal_error(web, "Secrets status API", e, type_only=True)


async def api_secrets_put(request, deps: RouteDependencies):
    """
    Save a provider secret to server-side secret store.
    Body: {"provider": "openai|...|generic", "api_key": "...", "admin_token"?: "..."}
    """
    web = deps.web
    try:
        data = await request.json()
    except Exception:
        return _error_response(web, "Invalid JSON", status=400, code="invalid_json")

    allowed, code, message = validate_admin_request(request, payload=data)
    if not allowed:
        return _admin_denied_response(web, code, message)

    provider = (data.get("provider") or "").strip().lower()
    api_key = (data.get("api_key") or "").strip()
    if not provider:
        return _error_response(web, "Missing provider", status=400, code="missing_provider")
    if not api_key:
        return _error_response(web, "Missing api_key", status=400, code="missing_api_key")

    valid_providers = {"openai", "anthropic", "deepseek", "groq", "gemini", "xai", "openrouter", "generic"}
    if provider not in valid_providers:
        return _error_response(web, "Invalid provider", status=400, code="invalid_provider")

    try:
        get_secret_store().set_secret(provider, api_key)
        logger.info(f"Secret saved for provider={provider}")
        return web.json_response({"success": True, "message": "Secret saved"})
    except SecretStoreLockedError as locked:
        logger.warning(f"Secrets put refused: store {locked.state}")
        return _error_response(web, str(locked), status=409, code=STORE_LOCKED_ERROR_CODE, extra={"state": locked.state})
    except Exception as e:
        return _internal_error(web, "Secrets put API", e, type_only=True)


async def api_secrets_delete(request, deps: RouteDependencies):
    """
    Delete a provider secret from server-side secret store.
    Auth: admin token in header/body policy handled by admin guard.
    """
    web = deps.web
    provider = (request.match_info.get("provider") or "").strip().lower()
    if not provider:
        return _error_response(web, "Missing provider", status=400, code="missing_provider")

    # For DELETE we read optional JSON body if present, but also support headers-only.
    payload = {}
    try:
        if request.can_read_body:
            payload = await request.json()
    except Exception:
        payload = {}

    allowed, code, message = validate_admin_request(request, payload=payload)
    if not allowed:
        return _admin_denied_response(web, code, message)

    try:
        deleted = get_secret_store().clear_secret(provider)
        if not deleted:
            return _error_response(web, "Not found", status=404, code="not_found")
        logger.info(f"Secret deleted for provider={provider}")
        return web.json_response({"success": True, "message": "Secret deleted"})
    except SecretStoreLockedError as locked:
        logger.warning(f"Secrets delete refused: store {locked.state}")
        return _error_response(web, str(locked), status=409, code=STORE_LOCKED_ERROR_CODE, extra={"state": locked.state})
    except Exception as e:
        return _internal_error(web, "Secrets delete API", e, type_only=True)


def register(routes, deps: RouteDependencies) -> None:
    routes.get("/doctor/secrets/status")(bound(api_secrets_status, deps))
    routes.put("/doctor/secrets")(bound(api_secrets_put, deps))
    routes.delete("/doctor/secrets/{provider}")(bound(api_secrets_delete, deps))
