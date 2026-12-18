"""R83 pins: the privacy/security diagnostics check names providers and judges key presence like the chat path.

The check used to keep its own provider table and read seven plain environment names once per process.
These tests hold the contract the chat path already has: exact-host provider detection, one display
name per catalog provider, key presence read on every run from the sources ``llm_keys`` binds to the
approved destination, no key material in any output, and malformed metadata producing a finding
instead of a silently dropped check.
"""

from __future__ import annotations

import asyncio
import json
import logging
from typing import Any, Dict, List, Optional

import pytest

from services import llm_keys
from services.diagnostics.checks import privacy_security
from services.diagnostics.models import (
    DiagnosticsScope,
    HealthCheckRequest,
    HealthIssue,
    IssueSeverity,
    IssueTarget,
)
from services.outbound_policy import KIND_LOCAL, KIND_OFFICIAL, get_destination_registry
from services.secret_store import LOCKED_STATES, SecretStore
from tests.diagnostics_test_support import health_body
from tests.doctor_route_harness import DoctorRouteHarness

SENTINEL_ENV = "SENTINEL-R83-ENV-KEY-0001"  # pragma: allowlist secret
SENTINEL_STORE = "SENTINEL-R83-STORE-KEY-0002"  # pragma: allowlist secret
SENTINEL_URL = "SENTINEL-R83-URL-PART-0003"  # pragma: allowlist secret
STORE_KEY_A = "r83-synthetic-store-key-a"  # pragma: allowlist secret

OPENAI_URL = "https://api.openai.com/v1"

# (base_url, provider id, display name) for every official catalog provider.
OFFICIAL = [
    (OPENAI_URL, "openai", "OpenAI"),
    ("https://api.anthropic.com", "anthropic", "Anthropic"),
    ("https://api.deepseek.com/v1", "deepseek", "DeepSeek"),
    ("https://api.groq.com/openai/v1", "groq", "Groq"),
    ("https://generativelanguage.googleapis.com/v1beta/openai", "gemini", "Google Gemini"),
    ("https://api.x.ai/v1", "xai", "xAI"),
    ("https://openrouter.ai/api/v1", "openrouter", "OpenRouter"),
]

_KEY_ENV_NAMES = sorted(
    {name for names in llm_keys.PROVIDER_ENV_KEYS.values() for name in names}
    | set(llm_keys.GENERIC_ENV_KEYS)
    | {
        "DOCTOR_LLM_BASE_URL",
        "DOCTOR_SECRET_STORE_ENCRYPTION_KEY",
        "DOCTOR_SECRET_STORE_ENCRYPTION_REQUIRED",
    }
)


@pytest.fixture(autouse=True)
def server_store(monkeypatch, tmp_path) -> SecretStore:
    """No server-held key anywhere, and a private store file that the resolver reads."""
    for name in _KEY_ENV_NAMES:
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("DOCTOR_SECRET_STORE_WINDOWS_ACL_HARDEN", "0")
    monkeypatch.setenv("DOCTOR_SECRET_STORE_WARN_INSECURE", "0")
    store = SecretStore(filepath=str(tmp_path / "secrets.json"))
    monkeypatch.setattr(llm_keys, "get_secret_store", lambda: store)
    return store


def _workflow(base_url: Any = OPENAI_URL, privacy_mode: str = "basic", **metadata: Any) -> Dict[str, Any]:
    meta: Dict[str, Any] = {"privacy_mode": privacy_mode, "base_url": base_url}
    meta.update(metadata)
    return {"extra": {"doctor_metadata": meta}}


def _run(workflow: Any) -> List[HealthIssue]:
    request = HealthCheckRequest(workflow={}, scope=DiagnosticsScope.MANUAL)
    return asyncio.run(privacy_security.check_privacy_security(workflow, request))


def _titles(issues: List[HealthIssue]) -> List[str]:
    return sorted(issue.title for issue in issues)


def _missing_key_id(provider: str) -> str:
    return HealthIssue.generate_issue_id("missing_api_key", IssueTarget(setting="api_key"), provider)


def _evidence(issue: HealthIssue) -> List[str]:
    return list(issue.evidence)


# ---------------------------------------------------------------------------------------------- T1
@pytest.mark.parametrize("base_url,provider,display", OFFICIAL)
def test_r83_t1_every_official_provider_is_named_and_flagged(base_url, provider, display):
    issues = _run(_workflow(base_url, "none"))

    critical = [issue for issue in issues if issue.severity == IssueSeverity.CRITICAL]
    assert [issue.title for issue in critical] == ["Privacy Mode Disabled with Remote Provider"]
    assert f"Provider: {display}" in _evidence(critical[0])
    missing = [issue for issue in issues if issue.title.startswith("API Key Not Configured")]
    assert [issue.title for issue in missing] == [f"API Key Not Configured for {display}"]
    # ids hash the provider id, never the display name, so a rename cannot orphan a user's status
    assert missing[0].issue_id == _missing_key_id(provider)


@pytest.mark.parametrize(
    "base_url,display",
    [("https://api.together.xyz/v1", "Together AI"), ("https://api.mistral.ai/v1", "Mistral AI")],
)
def test_r83_t1_together_and_mistral_stay_remote_for_privacy_but_never_get_a_key_finding(base_url, display):
    critical = _run(_workflow(base_url, "none"))
    assert [issue.title for issue in critical] == ["Privacy Mode Disabled with Remote Provider"]
    assert critical[0].severity == IssueSeverity.CRITICAL
    assert f"Provider: {display}" in _evidence(critical[0])

    assert _run(_workflow(base_url, "basic")) == []


@pytest.mark.parametrize(
    "base_url,display",
    [
        ("http://localhost:1234/v1", "LM Studio"),
        ("http://127.0.0.1:11434/v1", "Ollama"),
        ("http://localhost:8080/v1", "Local LLM"),
    ],
)
def test_r83_t1_local_providers_keep_the_local_path(base_url, display):
    issues = _run(_workflow(base_url, "none"))
    assert [(issue.severity, issue.title) for issue in issues] == [
        (IssueSeverity.INFO, "Privacy Mode Disabled (Local Provider)")
    ]
    assert f"Provider: {display} (verified local)" in _evidence(issues[0])
    assert _run(_workflow(base_url, "basic")) == []


def test_r83_t1_display_names_cover_exactly_the_catalog():
    catalog = {
        entry.provider
        for entry in get_destination_registry().entries
        if entry.kind in (KIND_OFFICIAL, KIND_LOCAL)
    }
    assert set(llm_keys.PROVIDER_DISPLAY_NAMES) == catalog
    assert set(llm_keys.PROVIDER_ENV_KEYS) <= set(llm_keys.PROVIDER_DISPLAY_NAMES)
    assert all(isinstance(name, str) and name.strip() for name in llm_keys.PROVIDER_DISPLAY_NAMES.values())


# ---------------------------------------------------------------------------------------------- T6
@pytest.mark.parametrize(
    "base_url",
    [
        "https://api.openai.com@evil.example/v1",
        "https://evil.example/v1?via=api.openai.com",
        "https://api.openai.com.evil.example/v1",
        "https://evil.example/api.openai.com/v1",
    ],
)
def test_r83_t6_lookalike_hosts_are_not_classified_by_substring(base_url):
    issues = _run(_workflow(base_url, "none"))
    assert [(issue.severity, issue.title) for issue in issues] == [
        (IssueSeverity.WARNING, "Privacy Mode Disabled with Unknown Provider")
    ]
    # the host appears as typed in the URL line, but is never classified as the provider it imitates
    assert "Provider: OpenAI" not in _evidence(issues[0])
    assert not any(line.startswith("Provider:") for line in _evidence(issues[0]))
    # no key finding for an unapproved destination: chat would send no server key there either
    assert _run(_workflow(base_url, "basic")) == []


# ---------------------------------------------------------------------------------------------- T2
@pytest.mark.parametrize(
    "source",
    ["plain_env", "doctor_env", "generic_env", "store_provider", "store_generic"],
)
def test_r83_t2_no_warning_when_any_resolver_source_holds_a_key(source, monkeypatch, server_store):
    if source == "plain_env":
        monkeypatch.setenv("OPENAI_API_KEY", SENTINEL_ENV)
    elif source == "doctor_env":
        monkeypatch.setenv("DOCTOR_OPENAI_API_KEY", SENTINEL_ENV)
    elif source == "generic_env":
        monkeypatch.setenv("DOCTOR_LLM_API_KEY", SENTINEL_ENV)
    elif source == "store_provider":
        server_store.set_secret("openai", SENTINEL_STORE)
    else:
        server_store.set_secret("generic", SENTINEL_STORE)

    assert _run(_workflow(OPENAI_URL, "basic")) == []


def test_r83_t2_warning_when_no_source_holds_a_key_and_another_providers_key_does_not_count(monkeypatch):
    issues = _run(_workflow(OPENAI_URL, "basic"))
    assert [(issue.severity, issue.title) for issue in issues] == [
        (IssueSeverity.WARNING, "API Key Not Configured for OpenAI")
    ]

    monkeypatch.setenv("ANTHROPIC_API_KEY", SENTINEL_ENV)
    assert _titles(_run(_workflow(OPENAI_URL, "basic"))) == ["API Key Not Configured for OpenAI"]


def test_r83_t2_gemini_and_xai_read_their_own_env_names(monkeypatch):
    monkeypatch.setenv("GOOGLE_API_KEY", SENTINEL_ENV)
    assert _run(_workflow("https://generativelanguage.googleapis.com/v1beta/openai")) == []
    monkeypatch.setenv("XAI_API_KEY", SENTINEL_ENV)
    assert _run(_workflow("https://api.x.ai/v1")) == []


def test_r83_t2_a_session_key_only_is_an_informational_note_not_a_warning():
    issues = _run(_workflow(OPENAI_URL, "basic", has_session_key=True))
    assert [(issue.severity, issue.title) for issue in issues] == [
        (IssueSeverity.INFO, "No Server-Side API Key (Session Key in Use)")
    ]
    # only a real boolean counts: a string or number must not silence the warning
    for flag in ("true", 1, "yes", None):
        assert _titles(_run(_workflow(OPENAI_URL, "basic", has_session_key=flag))) == [
            "API Key Not Configured for OpenAI"
        ]


def test_r83_t2_a_server_key_wins_over_the_session_note(monkeypatch):
    monkeypatch.setenv("DOCTOR_OPENAI_API_KEY", SENTINEL_ENV)
    assert _run(_workflow(OPENAI_URL, "basic", has_session_key=True)) == []


# ---------------------------------------------------------------------------------------------- T3
def test_r83_t3_key_presence_is_read_on_every_run(monkeypatch, server_store):
    assert _titles(_run(_workflow())) == ["API Key Not Configured for OpenAI"]

    monkeypatch.setenv("OPENAI_API_KEY", SENTINEL_ENV)
    assert _run(_workflow()) == []

    monkeypatch.delenv("OPENAI_API_KEY")
    assert _titles(_run(_workflow())) == ["API Key Not Configured for OpenAI"]

    server_store.set_secret("openai", SENTINEL_STORE)
    assert _run(_workflow()) == []
    server_store.clear_secret("openai")
    assert _titles(_run(_workflow())) == ["API Key Not Configured for OpenAI"]


def test_r83_ids_are_stable_for_the_same_configuration():
    first = [issue.issue_id for issue in _run(_workflow("https://api.x.ai/v1", "none"))]
    second = [issue.issue_id for issue in _run(_workflow("https://api.x.ai/v1", "none"))]
    assert first == second and len(set(first)) == len(first) == 2


# ---------------------------------------------------------------------------------------------- T4
SETTINGS_MISSING = ["Privacy Settings Not Provided"]


@pytest.mark.parametrize(
    "workflow",
    [
        {"extra": None},
        {"extra": "x"},
        {"extra": []},
        {"extra": {}},
        {"extra": {"doctor_metadata": None}},
        {"extra": {"doctor_metadata": "x"}},
        {"extra": {"doctor_metadata": ["privacy_mode"]}},
        {},
    ],
)
def test_r83_t4_missing_or_malformed_metadata_is_one_info_finding(workflow):
    issues = _run(workflow)
    assert [(issue.severity, issue.title) for issue in issues] == [(IssueSeverity.INFO, SETTINGS_MISSING[0])]
    # the id is stable across runs
    assert [issue.issue_id for issue in _run(workflow)] == [issue.issue_id for issue in issues]


@pytest.mark.parametrize("base_url", [12345, ["a"], {"x": 1}, None, True])
def test_r83_t4_a_non_string_base_url_is_treated_as_empty(base_url):
    assert _run(_workflow(base_url, "none")) == []
    assert _run(_workflow(base_url, "basic")) == []


def test_r83_t4_the_route_reports_the_finding_instead_of_dropping_the_check():
    workflow = {"nodes": [], "links": [], "extra": None}
    with DoctorRouteHarness() as harness:
        assert harness.configure_torch(cuda=False)
        response = harness.request("POST", "/doctor/health_check", json=health_body(workflow))
    assert response.status == 200
    report = response.json()["report"]
    assert report.get("incomplete_checks") == []
    assert report.get("partial") is False
    assert "Privacy Settings Not Provided" in [issue["title"] for issue in report["issues"]]


# ---------------------------------------------------------------------------------------------- T5
def test_r83_t5_no_key_material_reaches_the_report_or_the_logs(monkeypatch, server_store, caplog):
    monkeypatch.setenv("DOCTOR_OPENAI_API_KEY", SENTINEL_ENV)
    monkeypatch.setenv("OPENAI_API_KEY", SENTINEL_ENV)
    monkeypatch.setenv("DOCTOR_LLM_API_KEY", SENTINEL_ENV)
    server_store.set_secret("openai", SENTINEL_STORE)
    server_store.set_secret("generic", SENTINEL_STORE)
    caplog.set_level(logging.DEBUG)

    hostile_url = f"https://user:{SENTINEL_URL}@evil.example:8443/v1/{SENTINEL_URL}?token={SENTINEL_URL}"
    outputs = []
    for url in (OPENAI_URL, "https://api.anthropic.com", "https://api.x.ai/v1", hostile_url, "http://localhost:1234/v1"):
        for mode in ("none", "basic"):
            for session in (True, False):
                issues = _run(_workflow(url, mode, has_session_key=session))
                outputs.append(json.dumps([issue.to_dict() for issue in issues], ensure_ascii=False))

    destination = get_destination_registry().match(OPENAI_URL)
    sources = llm_keys.server_key_sources(destination)
    assert isinstance(sources, frozenset) and sources <= {"env", "server_store"}

    haystack = "\n".join(outputs) + "\n" + caplog.text + "\n" + repr(sources)
    for sentinel in (SENTINEL_ENV, SENTINEL_STORE, SENTINEL_URL):
        assert sentinel not in haystack


def test_r83_t5_a_hostile_url_is_shown_as_scheme_host_and_port_only():
    url = f"https://user:{SENTINEL_URL}@evil.example:8443/v1/{SENTINEL_URL}?token={SENTINEL_URL}"
    (issue,) = _run(_workflow(url, "none"))
    assert issue.title == "Privacy Mode Disabled with Unknown Provider"
    assert "Provider URL: https://evil.example:8443" in _evidence(issue)
    assert SENTINEL_URL not in json.dumps(issue.to_dict())

    (unparseable,) = _run(_workflow("not a url at all", "none"))
    assert "Provider URL: (unparseable URL)" in _evidence(unparseable)


# ---------------------------------------------------------------------------------------------- T7
def _locked_store(tmp_path, monkeypatch) -> SecretStore:
    path = tmp_path / "locked-secrets.json"
    monkeypatch.setenv("DOCTOR_SECRET_STORE_ENCRYPTION_KEY", STORE_KEY_A)
    SecretStore(filepath=str(path)).set_secret("openai", SENTINEL_STORE)
    monkeypatch.delenv("DOCTOR_SECRET_STORE_ENCRYPTION_KEY")
    store = SecretStore(filepath=str(path))
    assert store.get_state() in LOCKED_STATES
    return store


def test_r83_t7_a_locked_store_means_presence_unknown_not_missing(monkeypatch, tmp_path, caplog):
    store = _locked_store(tmp_path, monkeypatch)
    monkeypatch.setattr(llm_keys, "get_secret_store", lambda: store)
    caplog.set_level(logging.DEBUG)

    issues = _run(_workflow(OPENAI_URL, "basic"))
    assert [(issue.severity, issue.title) for issue in issues] == [(IssueSeverity.INFO, "Server Key Store Locked")]
    assert [issue.issue_id for issue in _run(_workflow(OPENAI_URL, "basic"))] == [issue.issue_id for issue in issues]
    # the debug line names the state, never a value
    assert any(state in caplog.text for state in LOCKED_STATES)
    assert SENTINEL_STORE not in caplog.text and STORE_KEY_A not in caplog.text

    # an environment key still proves presence, so nothing is reported
    monkeypatch.setenv("DOCTOR_OPENAI_API_KEY", SENTINEL_ENV)
    assert _run(_workflow(OPENAI_URL, "basic")) == []


def test_r83_t7_an_unreadable_store_is_unknown_too(monkeypatch, server_store):
    def broken(_provider: str) -> Optional[str]:
        raise OSError("disk unavailable")

    monkeypatch.setattr(server_store, "get_secret", broken)
    issues = _run(_workflow(OPENAI_URL, "basic"))
    assert [(issue.severity, issue.title) for issue in issues] == [(IssueSeverity.INFO, "Server Key Store Locked")]


# ---------------------------------------------------------------------------------------------- resolver helper
def test_r83_server_key_sources_follow_the_resolver_and_return_labels_only(monkeypatch, server_store):
    registry = get_destination_registry()
    openai = registry.match(OPENAI_URL)
    ollama = registry.match("http://localhost:11434")

    assert llm_keys.server_key_sources(None) == frozenset()
    assert llm_keys.server_key_sources(ollama) == frozenset()
    assert llm_keys.server_key_sources(openai) == frozenset()

    server_store.set_secret("generic", SENTINEL_STORE)
    assert llm_keys.server_key_sources(openai) == frozenset({"server_store"})
    assert llm_keys.server_key_sources(ollama) == frozenset()

    monkeypatch.setenv("DOCTOR_LLM_API_KEY", SENTINEL_ENV)
    assert llm_keys.server_key_sources(openai) == frozenset({"env"})
    assert llm_keys.server_key_sources(ollama) == frozenset()
