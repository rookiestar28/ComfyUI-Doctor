"""
S37 regression tests: the admin token is compared in constant time and a hostile token never raises.

The route handlers call ``validate_admin_request`` before any other work, so an exception here is an
unhandled HTTP 500, and a plain ``==`` on the token is a (theoretical) timing side channel.
"""

import hmac
from pathlib import Path
from types import SimpleNamespace

import pytest

from services import admin_guard
from services.admin_guard import validate_admin_request

CONFIGURED = "s3cret-token-value"  # pragma: allowlist secret


def _request(headers=None, remote="203.0.113.9"):
    return SimpleNamespace(headers=dict(headers or {}), remote=remote)


@pytest.fixture(autouse=True)
def _token_env(monkeypatch):
    monkeypatch.setenv("DOCTOR_ADMIN_TOKEN", CONFIGURED)
    monkeypatch.delenv("DOCTOR_REQUIRE_ADMIN_TOKEN", raising=False)
    monkeypatch.delenv("DOCTOR_ALLOW_REMOTE_ADMIN", raising=False)


def test_s37_t1_right_token_passes_and_wrong_token_fails_from_a_remote_address():
    ok, code, _ = validate_admin_request(_request({"X-Doctor-Admin-Token": CONFIGURED}))
    assert (ok, code) == (True, "ok")

    ok, code, _ = validate_admin_request(_request({"X-Doctor-Admin-Token": CONFIGURED + "x"}))
    assert (ok, code) == (False, "unauthorized")

    ok, code, _ = validate_admin_request(_request({}))
    assert (ok, code) == (False, "unauthorized")


@pytest.mark.parametrize(
    "token",
    [
        "ab\udcff",  # what aiohttp produces for an invalid UTF-8 header byte (surrogateescape)
        "\ud800x",  # a JSON \u escape: outside the surrogateescape range
        "密碼",
        "x" * 10000,
    ],
)
def test_s37_t2_a_hostile_token_is_unauthorized_and_never_raises(token):
    ok, code, _ = validate_admin_request(_request({"X-Doctor-Admin-Token": token}))
    assert (ok, code) == (False, "unauthorized")

    ok, code, _ = validate_admin_request(_request(), payload={"admin_token": token})
    assert (ok, code) == (False, "unauthorized")


def test_s37_t2_a_matching_non_ascii_token_still_authorizes(monkeypatch):
    monkeypatch.setenv("DOCTOR_ADMIN_TOKEN", "密碼-ok")
    ok, code, _ = validate_admin_request(_request({"X-Doctor-Admin-Token": "密碼-ok"}))
    assert (ok, code) == (True, "ok")


@pytest.mark.parametrize("payload", [{"admin_token": 5}, {"admin_token": True}, {"admin_token": ["x"]}, [1, 2], "text", 7])
def test_s37_t2_a_malformed_body_is_unauthorized_not_a_crash(payload):
    ok, code, _ = validate_admin_request(_request(), payload=payload)
    assert (ok, code) == (False, "unauthorized")


def test_s37_t2_a_malformed_body_does_not_hide_a_valid_header_token():
    ok, code, _ = validate_admin_request(
        _request({"X-Doctor-Admin-Token": CONFIGURED}), payload={"admin_token": 5}
    )
    assert (ok, code) == (True, "ok")


def test_s37_t3_the_comparison_goes_through_compare_digest(monkeypatch):
    calls = []
    real = hmac.compare_digest

    def spy(a, b):
        calls.append((type(a), type(b)))
        return real(a, b)

    monkeypatch.setattr(admin_guard.hmac, "compare_digest", spy)
    ok, _, _ = validate_admin_request(_request({"X-Doctor-Admin-Token": CONFIGURED}))
    assert ok is True
    assert calls == [(bytes, bytes)]


def test_s37_t3_the_plain_equality_is_gone_from_the_source():
    source = Path(admin_guard.__file__).read_text(encoding="utf-8")
    assert "provided_token == configured_token" not in source
    assert "compare_digest" in source
