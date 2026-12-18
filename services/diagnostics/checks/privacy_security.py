"""
F14 Proactive Diagnostics - Privacy & Security Check

Analyzes privacy and security configuration to detect:
1. privacy_mode=none with remote provider configured → warning/critical
2. API key missing for an official provider → warning
3. Local LLM without explicit privacy_mode → info

Provider identity and key presence come from the same code the chat path uses (``llm_keys`` and the
approved destination registry); this check keeps no provider table or key-name list of its own.
"""

import logging
from typing import Any, Dict, FrozenSet, List, NamedTuple, Optional
from urllib.parse import urlsplit

from ..models import (
    HealthIssue,
    HealthCheckRequest,
    IssueCategory,
    IssueSeverity,
    IssueTarget,
)
from ... import llm_keys
from ...outbound_policy import KIND_OFFICIAL, Destination, canonicalize_base_url, get_destination_registry
from ...secret_store import LOCKED_STATES
from . import register_check

logger = logging.getLogger("comfyui-doctor.diagnostics.checks.privacy_security")


# ============================================================================
# Configuration
# ============================================================================

# Remote hosts that are not in the approved destination registry but are still remote, so that
# privacy_mode=none against them keeps its CRITICAL finding. Exact scheme/host/port only.
# IMPORTANT (R83): this set classifies privacy risk only. It never selects or implies a credential
# (adding these hosts to the registry would widen server-key binding), so no key finding is raised for them.
_PRIVACY_ONLY_REMOTE_HOSTS = {
    ("https", "api.together.xyz", 443): ("together", "Together AI"),
    ("https", "api.mistral.ai", 443): ("mistral", "Mistral AI"),
}

# Known local LLM hosts (any port: a self-hosted server on another port is still local)
LOCAL_LLM_HOSTS = {"localhost", "127.0.0.1", "0.0.0.0", "::1"}

_SERVER_KEY_SOURCES_UNKNOWN = None


class _Provider(NamedTuple):
    """How the check sees the configured endpoint."""

    provider_id: str  # catalog id, or "" when unknown
    display_name: str
    is_local: bool
    is_remote: bool


_UNKNOWN_PROVIDER = _Provider("", "", False, False)


def _classify_provider(base_url: str) -> _Provider:
    """Exact-host classification (the chat path's rule); never a substring match."""
    provider_id = llm_keys.detect_provider(base_url)
    if provider_id in llm_keys.LOCAL_PROVIDERS:
        return _Provider(provider_id, llm_keys.PROVIDER_DISPLAY_NAMES.get(provider_id, provider_id), True, False)
    if provider_id:
        return _Provider(provider_id, llm_keys.PROVIDER_DISPLAY_NAMES.get(provider_id, provider_id), False, True)

    canonical = canonicalize_base_url(base_url)
    if canonical is not None:
        extra = _PRIVACY_ONLY_REMOTE_HOSTS.get((canonical.scheme, canonical.host, canonical.port))
        if extra is not None:
            return _Provider(extra[0], extra[1], False, True)

    try:
        hostname = (urlsplit(base_url).hostname or "").lower()
    except ValueError:
        hostname = ""
    if hostname in LOCAL_LLM_HOSTS:
        return _Provider("local", "Local LLM", True, False)
    return _UNKNOWN_PROVIDER


def _display_url(base_url: str) -> str:
    """``scheme://host[:port]`` only: userinfo, path, query and fragment never reach a finding."""
    try:
        parts = urlsplit(base_url)
        host = parts.hostname
        port = parts.port
    except ValueError:
        return "(unparseable URL)"
    if not parts.scheme or not host:
        return "(unparseable URL)"
    if ":" in host:
        host = f"[{host}]"
    return f"{parts.scheme.lower()}://{host}" + (f":{port}" if port else "")


def _server_key_sources(destination: Optional[Destination]) -> Optional[FrozenSet[str]]:
    """Source labels of the server-held key the chat path would use, ``None`` when presence is unknown.

    IMPORTANT (R83): presence must be read from the resolver's own sources on every run. This check kept
    its own table of plain environment names, cached for the process lifetime, and it drifted away from
    the resolver: a key held in a ``DOCTOR_*`` variable or the server key store raised a false "API key
    not configured" warning on every run. Do not add a cache or a second source list here.
    A locked or unreadable store is unknown, never "no key": a missing-key warning would then be false.
    """
    try:
        sources = llm_keys.server_key_sources(destination)
        if sources:
            return sources
        # the same store object the resolver reads, so a locked store here is a locked store there
        state = llm_keys.get_secret_store().get_state()
    except Exception as exc:  # noqa: BLE001 - presence stays unknown; only the exception type is logged
        logger.debug("Server key presence unknown (%s)", type(exc).__name__)
        return _SERVER_KEY_SOURCES_UNKNOWN
    if state in LOCKED_STATES:
        logger.debug("Server key store is %s; key presence unknown", state)
        return _SERVER_KEY_SOURCES_UNKNOWN
    return sources


# ============================================================================
# Check Implementation
# ============================================================================

@register_check("privacy_security")
async def check_privacy_security(
    workflow: Dict[str, Any],
    request: HealthCheckRequest,
) -> List[HealthIssue]:
    """
    Check privacy and security configuration for issues.

    Returns list of HealthIssues for detected problems.
    """
    issues: List[HealthIssue] = []

    # Extract settings from workflow metadata if available. A missing, null or non-object `extra` or
    # `doctor_metadata` is reported instead of raising: the runner would swallow the error and the check
    # would silently vanish from the report.
    extra = workflow.get("extra") if isinstance(workflow, dict) else None
    metadata = extra.get("doctor_metadata") if isinstance(extra, dict) else None
    if not isinstance(metadata, dict):
        return [_create_settings_not_provided_info()]

    privacy_mode = metadata.get("privacy_mode", "basic")
    base_url = metadata.get("base_url", "")
    if not isinstance(base_url, str):
        base_url = ""
    # Only a real boolean counts: the sidebar sends a flag, never the key itself.
    has_session_key = metadata.get("has_session_key") is True

    provider = _classify_provider(base_url) if base_url else _UNKNOWN_PROVIDER

    # Check 1: privacy_mode=none with remote provider
    if privacy_mode == "none" and provider.is_remote:
        issues.append(_create_privacy_none_remote_issue(provider))

    # Check 2: privacy_mode=none with unknown provider (potential risk)
    if privacy_mode == "none" and not provider.is_local and not provider.is_remote and base_url:
        issues.append(_create_privacy_none_unknown_issue(base_url))

    # Check 3: official provider without a usable API key. Only an approved, official destination
    # counts: chat sends no server-held key anywhere else, so there is nothing to be missing.
    destination = get_destination_registry().match(base_url) if base_url else None
    if destination is not None and destination.kind == KIND_OFFICIAL:
        sources = _server_key_sources(destination)
        if sources is None:
            if not has_session_key:
                issues.append(_create_key_store_locked_info())
        elif not sources:
            if has_session_key:
                issues.append(_create_session_key_only_info(provider))
            else:
                issues.append(_create_missing_api_key_issue(destination.provider))

    # Check 4: Local provider with privacy_mode=none (info - this is OK but user should be aware)
    if privacy_mode == "none" and provider.is_local:
        issues.append(_create_local_privacy_none_info(provider))

    return issues


def _create_settings_not_provided_info() -> HealthIssue:
    """The request carried no readable privacy settings, so the privacy checks could not run."""
    target = IssueTarget(setting="privacy_mode")
    return HealthIssue(
        issue_id=HealthIssue.generate_issue_id("privacy_settings_missing", target, ""),
        category=IssueCategory.PRIVACY,
        severity=IssueSeverity.INFO,
        title="Privacy Settings Not Provided",
        summary="The request carried no readable privacy settings, so privacy and key checks were skipped",
        evidence=[
            "workflow.extra.doctor_metadata is missing or is not an object",
        ],
        recommendation=[
            "Run the diagnostics from the Doctor sidebar, which sends the privacy settings",
            "API callers: send extra.doctor_metadata with privacy_mode and base_url",
        ],
        target=target,
    )


def _create_privacy_none_remote_issue(provider: _Provider) -> HealthIssue:
    """Create issue for privacy_mode=none with remote provider."""
    target = IssueTarget(setting="privacy_mode")
    return HealthIssue(
        issue_id=HealthIssue.generate_issue_id("privacy_none_remote", target, provider.provider_id),
        category=IssueCategory.PRIVACY,
        severity=IssueSeverity.CRITICAL,
        title="Privacy Mode Disabled with Remote Provider",
        summary=f"privacy_mode=none is configured but using remote provider ({provider.display_name})",
        evidence=[
            f"Current privacy_mode: none",
            f"Provider: {provider.display_name}",
            "Data will be sent to remote servers without sanitization",
        ],
        recommendation=[
            "Change privacy_mode to 'basic' or 'strict' for remote providers",
            "privacy_mode=none should only be used with local LLMs",
            "Review what data is being sent to the AI provider",
        ],
        target=target,
    )


def _create_privacy_none_unknown_issue(base_url: str) -> HealthIssue:
    """Create issue for privacy_mode=none with unknown provider."""
    # IMPORTANT (R83): show scheme, host and port only. The base URL is caller-supplied and can carry
    # user:password@ userinfo, a path token or a query token; a prefix of the raw string leaked them.
    display_url = _display_url(base_url)
    target = IssueTarget(setting="privacy_mode")
    return HealthIssue(
        issue_id=HealthIssue.generate_issue_id("privacy_none_unknown", target, ""),
        category=IssueCategory.PRIVACY,
        severity=IssueSeverity.WARNING,
        title="Privacy Mode Disabled with Unknown Provider",
        summary="privacy_mode=none is configured with an unrecognized provider",
        evidence=[
            f"Current privacy_mode: none",
            f"Provider URL: {display_url}",
            "Cannot verify if this is a trusted local provider",
        ],
        recommendation=[
            "Verify the provider is a trusted local LLM service",
            "Consider using privacy_mode='basic' if unsure",
            "Only use privacy_mode=none with verified local providers",
        ],
        target=target,
    )


def _create_missing_api_key_issue(provider_id: str) -> HealthIssue:
    """Create issue for missing API key."""
    display_name = llm_keys.PROVIDER_DISPLAY_NAMES.get(provider_id, provider_id)
    env_names = " or ".join(llm_keys.PROVIDER_ENV_KEYS.get(provider_id, ()) + llm_keys.GENERIC_ENV_KEYS)
    target = IssueTarget(setting="api_key")
    return HealthIssue(
        issue_id=HealthIssue.generate_issue_id("missing_api_key", target, provider_id),
        category=IssueCategory.SECURITY,
        severity=IssueSeverity.WARNING,
        title=f"API Key Not Configured for {display_name}",
        summary=f"No server-side API key found for the {display_name} provider",
        evidence=[
            f"No environment variable ({env_names}) and no key store entry holds a key",
            f"Provider: {display_name}",
        ],
        recommendation=[
            f"Set one of {env_names}, or save the key in the Doctor key store",
            "A key typed into the browser for this session works until the page is reloaded",
            "API requests may fail without a valid API key",
        ],
        target=target,
    )


def _create_session_key_only_info(provider: _Provider) -> HealthIssue:
    """A session key is in use and no server-side key exists: fine, but not persistent."""
    target = IssueTarget(setting="api_key")
    return HealthIssue(
        issue_id=HealthIssue.generate_issue_id("session_key_only", target, provider.provider_id),
        category=IssueCategory.SECURITY,
        severity=IssueSeverity.INFO,
        title="No Server-Side API Key (Session Key in Use)",
        summary=f"Requests to {provider.display_name} use a key typed in this browser session",
        evidence=[
            f"Provider: {provider.display_name}",
            "No server-side key is configured; the session key is not kept after the page reloads",
        ],
        recommendation=[
            "Save the key in the Doctor key store or an environment variable to keep it across sessions",
        ],
        target=target,
    )


def _create_key_store_locked_info() -> HealthIssue:
    """The server key store cannot be read, so key presence is unknown."""
    target = IssueTarget(setting="api_key")
    return HealthIssue(
        issue_id=HealthIssue.generate_issue_id("key_store_locked", target, ""),
        category=IssueCategory.SECURITY,
        severity=IssueSeverity.INFO,
        title="Server Key Store Locked",
        summary="The server key store is locked or unreadable, so key presence could not be checked",
        evidence=[
            "No environment key was found and the key store could not be read",
        ],
        recommendation=[
            "Provide the key store encryption key to the server, or set the provider key in the environment",
        ],
        target=target,
    )


def _create_local_privacy_none_info(provider: _Provider) -> HealthIssue:
    """Create info issue for local provider with privacy_mode=none."""
    target = IssueTarget(setting="privacy_mode")
    return HealthIssue(
        issue_id=HealthIssue.generate_issue_id("local_privacy_none", target, provider.provider_id),
        category=IssueCategory.PRIVACY,
        severity=IssueSeverity.INFO,
        title="Privacy Mode Disabled (Local Provider)",
        summary=f"privacy_mode=none is configured with local provider ({provider.display_name})",
        evidence=[
            f"Current privacy_mode: none",
            f"Provider: {provider.display_name} (verified local)",
            "Data stays on your local machine",
        ],
        recommendation=[
            "This configuration is acceptable for local LLMs",
            "Data is not sent to external servers",
            "Consider 'basic' mode if you later switch to remote providers",
        ],
        target=target,
    )
