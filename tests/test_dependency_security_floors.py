"""Offline regressions for dependency versions with security minimums."""

import json
from pathlib import Path
import re

import pytest


REPO_ROOT = Path(__file__).resolve().parents[1]
POSTCSS_PATCHED_FLOOR = (8, 5, 18)


def _release_tuple(version: str) -> tuple[int, int, int]:
    parts = version.split(".")
    assert len(parts) == 3
    return tuple(int(part) for part in parts)


def test_postcss_override_and_lock_resolve_a_patched_release():
    package = json.loads((REPO_ROOT / "package.json").read_text("utf-8"))
    lock = json.loads((REPO_ROOT / "package-lock.json").read_text("utf-8"))

    override = package.get("overrides", {}).get("postcss")
    assert isinstance(override, str), "PostCSS security override is required"
    assert _release_tuple(override) >= POSTCSS_PATCHED_FLOOR

    postcss_entries = {
        path: entry
        for path, entry in lock.get("packages", {}).items()
        if path == "node_modules/postcss"
        or path.endswith("/node_modules/postcss")
    }
    assert set(postcss_entries) == {"node_modules/postcss"}

    locked = postcss_entries["node_modules/postcss"]
    assert locked.get("version") == override
    assert _release_tuple(locked["version"]) >= POSTCSS_PATCHED_FLOOR
    assert locked.get("resolved", "").startswith(
        "https://registry.npmjs.org/postcss/-/postcss-"
    )
    assert locked.get("integrity", "").startswith("sha512-")


def _assert_vite_security_floor(package: dict, lock: dict) -> None:
    # IMPORTANT: do not pin vite under "overrides". npm applies the pin to every parent, so Dependabot sees
    # "vitest requires exactly this vite" and cannot open a security update. The lockfile fixes the version.
    assert not re.search(r'"vite(@[^"]*)?":', json.dumps(package.get("overrides", {}))), (
        "A vite override blocks Dependabot security updates"
    )
    entries = {
        path: entry
        for path, entry in lock.get("packages", {}).items()
        if path == "node_modules/vite" or path.endswith("/node_modules/vite")
    }
    assert "node_modules/vite" in entries, "Canonical Vite package is required"
    for path, entry in entries.items():
        version = entry.get("version")
        release = re.fullmatch(r"6\.4\.(0|[1-9][0-9]*)", version) if isinstance(version, str) else None
        # IMPORTANT: Vite bundles launch-editor; a standalone override cannot patch it.
        # Floors differ by major branch, so do not accept an arbitrary newer major.
        # 6.4.6 is the first 6.4 release with the fix of GHSA-p4f5-76q4-ffq7, so it is the floor: the
        # lockfile cannot slide back to 6.4.5 or lower and silently reopen the advisory. (6.4.4 was once
        # treated as patched although the server.fs.deny bypass with queries affects it.)
        assert release and int(release[1]) >= 6, (
            f"Vite needs a patched stable 6.4.x release (6.4.6 or newer): {path}"
        )
        assert entry.get("resolved") == (
            f"https://registry.npmjs.org/vite/-/vite-{version}.tgz"
        ), f"Untrusted Vite resolution: {path}"
        assert isinstance(entry.get("integrity"), str) and entry["integrity"].startswith(
            "sha512-"
        ), f"Missing Vite integrity: {path}"


def test_every_locked_vite_copy_is_a_patched_release_without_an_override():
    package = json.loads((REPO_ROOT / "package.json").read_text("utf-8"))
    lock = json.loads((REPO_ROOT / "package-lock.json").read_text("utf-8"))
    _assert_vite_security_floor(package, lock)


def _vite_entry(version="6.4.6") -> dict:
    return {
        "version": version,
        "resolved": f"https://registry.npmjs.org/vite/-/vite-{version}.tgz",
        "integrity": "sha512-synthetic-fixture",
    }


def _vite_fixture(version="6.4.6"):
    return {"overrides": {"esbuild": "0.28.1"}}, {"packages": {"node_modules/vite": _vite_entry(version)}}


@pytest.mark.parametrize("version", ["6.4.6", "6.4.7"])
def test_vite_accepts_the_first_patched_release_and_newer_patches(version):
    package, lock = _vite_fixture(version)
    lock["packages"]["node_modules/tool/node_modules/vite"] = _vite_entry("6.4.6")
    _assert_vite_security_floor(package, lock)


@pytest.mark.parametrize("version", [
    None, "", "6.4.3", "6.4.4", "6.4.5", "6.4.bad", "6.4.04", "6.4.6-beta.1", "^6.4.6",
    "7.0.0", "8.0.0", "6.4.6 ", "6.4.-4",
])
@pytest.mark.parametrize("path", ["node_modules/vite", "node_modules/tool/node_modules/vite"])
def test_vite_rejects_malformed_vulnerable_or_unreviewed_locked_copies(path, version):
    package, lock = _vite_fixture()
    lock["packages"][path] = _vite_entry(version)  # consistent URL, so only the version can be refused
    with pytest.raises(AssertionError, match="patched stable 6.4.x"):
        _assert_vite_security_floor(package, lock)


@pytest.mark.parametrize("overrides", [
    {"vite": "6.4.6"}, {"vite@^6": "6.4.6"}, {"vitest": {"vite": "6.4.6"}},
])
def test_a_vite_override_is_rejected_at_any_depth(overrides):
    _, lock = _vite_fixture()
    with pytest.raises(AssertionError, match="blocks Dependabot"):
        _assert_vite_security_floor({"overrides": overrides}, lock)


@pytest.mark.parametrize("mutation,reason", [
    ("missing_canonical", "Canonical Vite"),
    ("missing_version", "patched stable 6.4.x"),
    ("version_drift", "Untrusted Vite resolution"),
    ("non_registry", "Untrusted Vite resolution"),
    ("missing_integrity", "Missing Vite integrity"),
])
def test_vite_rejects_lock_graph_drift(mutation, reason):
    package, lock = _vite_fixture()
    entry = lock["packages"]["node_modules/vite"]
    if mutation == "missing_canonical":
        lock["packages"].clear()
    elif mutation == "missing_version":
        entry.pop("version")
    elif mutation == "version_drift":
        entry["version"] = "6.4.7"
    elif mutation == "non_registry":
        entry["resolved"] = "file:untrusted-vite.tgz"
    else:
        entry.pop("integrity")
    with pytest.raises(AssertionError, match=reason):
        _assert_vite_security_floor(package, lock)
