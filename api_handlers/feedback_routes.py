"""Community feedback: preview and submit."""

from __future__ import annotations

import logging
from pathlib import Path

from ..services.admin_guard import validate_admin_request
from ..services.audit import ActionAudit
from ..services.community_feedback import (
    FeedbackValidationError,
    GitHubFeedbackConfig,
    GitHubNotConfiguredError,
    GitHubRequestError,
    build_feedback_preview,
    submit_feedback,
)
from ..services.doctor_paths import get_doctor_data_dir
from .common import _admin_denied_response, _error_response, _internal_error, bound, RouteDependencies

logger = logging.getLogger("ComfyUI-Doctor-API")


async def api_feedback_preview(request, deps: RouteDependencies):
    """
    F16 preview endpoint (read-only): validate + sanitize community feedback payload.
    Returns sanitized preview and GitHub config readiness (without exposing token).
    """
    web = deps.web
    try:
        data = await request.json()
    except Exception:
        return _error_response(web, "Invalid JSON", status=400, code="invalid_json")

    try:
        preview = build_feedback_preview(data, github_config=GitHubFeedbackConfig.from_env())
        return web.json_response({"success": True, **preview})
    except FeedbackValidationError as e:
        return _error_response(
            web,
            str(e),
            status=400,
            code="validation_error",
            extra={"field_errors": getattr(e, "field_errors", {}) or {}},
        )
    except Exception as e:
        return _internal_error(web, "Feedback preview API", e)


async def api_feedback_submit(request, deps: RouteDependencies):
    """
    F16 submit endpoint (write-sensitive): create GitHub PR with append-only feedback JSON files.
    Admin-gated (loopback convenience mode allowed when no admin token is configured).
    """
    web = deps.web
    try:
        data = await request.json()
    except Exception:
        return _error_response(web, "Invalid JSON", status=400, code="invalid_json")

    # IMPORTANT: write-sensitive endpoint must remain admin-gated.
    allowed, code, message = validate_admin_request(request, payload=data)
    if not allowed:
        return _admin_denied_response(web, code, message)

    try:
        result = await submit_feedback(data, github_config=GitHubFeedbackConfig.from_env())

        # Best-effort redacted audit log (server-side only; no secrets recorded)
        try:
            audit = ActionAudit(Path(get_doctor_data_dir()))
            audit.log_action(
                provider="github",
                action="feedback_pr_submit",
                decision="allow",
                meta={
                    "submission_id": result.get("submission_id"),
                    "repo": ((result.get("github") or {}).get("repo")),
                    "branch": ((result.get("github") or {}).get("branch")),
                    "pr_url": ((result.get("github") or {}).get("pr_url")),
                },
            )
        except Exception as audit_err:
            logger.warning(f"Feedback audit log failed: {audit_err}")

        return web.json_response({"success": True, **result})
    except FeedbackValidationError as e:
        return _error_response(
            web,
            str(e),
            status=400,
            code="validation_error",
            extra={"field_errors": getattr(e, "field_errors", {}) or {}},
        )
    except GitHubNotConfiguredError:
        logger.warning("Feedback submit refused: DOCTOR_GITHUB_TOKEN is not configured")
        return _error_response(
            web,
            "DOCTOR_GITHUB_TOKEN is not configured on the server", status=500, code="github_not_configured"
        )
    except GitHubRequestError as e:
        logger.error(f"Feedback submit refused by GitHub: {e.log_detail}")
        return _error_response(web, f"GitHub refused the request (HTTP {e.status})", status=500, code="github_error")
    except Exception as e:
        return _internal_error(web, "Feedback submit API", e)


def register(routes, deps: RouteDependencies) -> None:
    routes.post("/doctor/feedback/preview")(bound(api_feedback_preview, deps))
    routes.post("/doctor/feedback/submit")(bound(api_feedback_submit, deps))
