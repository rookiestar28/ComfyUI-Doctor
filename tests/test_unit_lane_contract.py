"""The JS unit lane runs in every gate, and the Node version the gates accept can run it.

The unit tests once ran only when somebody remembered them. Four local scripts and one hosted job run them
now; each of those places can lose the lane on its own, so each one is checked here.
"""

from __future__ import annotations

import importlib.util
import json
import re
import shutil
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
WORKFLOW = ROOT / ".github" / "workflows" / "focused-regression-gate.yml"
STAGE = "Frontend unit tests (npm run test:unit)"
NODE_CHECK = "check_node_version.py"
HOSTED_JOB = "focused-unit-gate"
TRIGGERS = (
    "tests/unit/**",
    "vitest.config.js",
    "package.json",
    "package-lock.json",
    "scripts/preflight-js.mjs",
    "scripts/check-e2e-budget.mjs",
)

# script -> texts that must appear in this order
GATE_ORDER = {
    "scripts/run_full_tests_windows.ps1": (
        NODE_CHECK, 'Run-Checked "npm ci"', STAGE, "npx playwright install chromium",
    ),
    "scripts/run_full_tests_linux.sh": (
        NODE_CHECK, 'run_step "npm ci"', STAGE, "npx playwright install chromium",
    ),
    "scripts/focused_gate.sh": (
        NODE_CHECK, "npm ci", "npm run test:unit", "npx playwright install chromium",
    ),
}


def _read(relative: str) -> str:
    return (ROOT / relative).read_text(encoding="utf-8-sig")


def _load(relative: str, name: str):
    spec = importlib.util.spec_from_file_location(name, ROOT / relative)
    assert spec and spec.loader, f"{relative} cannot be loaded"
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _order_failures(text: str, markers) -> list[str]:
    position = 0
    for marker in markers:
        found = text.find(marker, position)
        if found < 0:
            return [f"missing or out of order: {marker}"]
        position = found + len(marker)
    return []


@pytest.mark.parametrize("script", sorted(GATE_ORDER))
def test_gate_script_checks_node_then_runs_the_unit_lane_before_the_browser(script):
    assert _order_failures(_read(script), GATE_ORDER[script]) == []


@pytest.mark.parametrize("script", sorted(GATE_ORDER))
def test_the_order_check_notices_a_removed_or_moved_stage(script):
    markers = GATE_ORDER[script]
    text = _read(script)
    assert _order_failures(text, markers) == []
    for marker in markers[:3]:
        assert _order_failures(text.replace(marker, "removed"), markers), marker


@pytest.mark.parametrize("script", sorted(GATE_ORDER))
def test_the_order_check_notices_a_stage_moved_before_the_install(script):
    check, install, stage = GATE_ORDER[script][:3]
    text = _read(script)
    moved = text.replace(stage, "removed").replace(install, f"{stage}\n{install}", 1)
    assert _order_failures(moved, GATE_ORDER[script])


def test_pre_push_runs_the_full_gate_scripts():
    text = _read("scripts/pre_push_checks.sh")
    assert "run_full_tests_windows.ps1" in text
    assert "run_full_tests_linux.sh" in text


def _focused_gate_calls(monkeypatch, *, unit_passes: bool):
    gate = _load("scripts/focused_gate.py", "doctor_focused_gate_under_test")
    calls: list[str] = []

    def fake_run_command(command, cwd=None, timeout=300):
        text = " ".join(Path(part).stem if index == 0 else str(part) for index, part in enumerate(command))
        calls.append(text)
        return (unit_passes or "test:unit" not in text), "", ""

    monkeypatch.setattr(gate, "run_command", fake_run_command)
    return gate.run_e2e_gate(), calls


def _index(calls: list[str], needle: str) -> int:
    matches = [index for index, call in enumerate(calls) if needle in call]
    assert matches, f"never ran: {needle}; ran {calls}"
    return matches[0]


def test_python_focused_gate_runs_the_unit_lane_before_the_browser(monkeypatch):
    passed, calls = _focused_gate_calls(monkeypatch, unit_passes=True)
    assert passed
    assert _index(calls, NODE_CHECK) < _index(calls, "run test:unit") < _index(calls, "playwright install")


def test_python_focused_gate_stops_at_a_failing_unit_lane(monkeypatch):
    passed, calls = _focused_gate_calls(monkeypatch, unit_passes=False)
    assert not passed
    _index(calls, "run test:unit")
    assert not [call for call in calls if "playwright" in call or call == "npm test"]


@pytest.mark.skipif(shutil.which("npm") is None, reason="npm is not installed")
def test_python_focused_gate_can_start_npm_on_this_platform():
    # A bare "npm" is not found by CreateProcess on Windows: the gate has to resolve the .cmd shim.
    gate = _load("scripts/focused_gate.py", "doctor_focused_gate_npm_under_test")
    success, stdout, _ = gate.run_command(["npm", "--version"], timeout=60)
    assert success and stdout.strip()


def _jobs(text: str) -> dict[str, str]:
    body = text.split("\njobs:\n", 1)[1]
    parts = re.split(r"(?m)^  ([a-z0-9-]+):\n", body)
    return dict(zip(parts[1::2], parts[2::2]))


def _hosted_failures(text: str) -> list[str]:
    failures = []
    jobs = _jobs(text)
    job = jobs.get(HOSTED_JOB, "")
    if "run: npm run test:unit" not in job:
        return [f"{HOSTED_JOB} does not run the unit lane"]
    if "node-version: '24'" not in job:
        failures.append("the unit job does not use Node 24")
    supply, install = job.find("scripts/check_supply_chain.py --skip-install-trees"), job.find("npm ci")
    if not 0 <= supply < install:
        failures.append("the unit job installs without the supply-chain check before it")
    if not re.search(r"(?m)^    timeout-minutes: 5$", job):
        failures.append("the unit job has no five minute limit")
    complete = jobs.get("focused-gate-complete", "")
    needs = re.search(r"(?m)^    needs: \[(.*)\]$", complete)
    if not needs or HOSTED_JOB not in needs.group(1):
        failures.append("the unit job is not needed by the completion job")
    condition = next((line for line in complete.splitlines() if line.strip().startswith("if [[")), "")
    if f'needs.{HOSTED_JOB}.result }}}}" == "success"' not in condition:
        failures.append("the completion job does not check the unit job result")
    triggers = text.split("\njobs:\n", 1)[0]
    for pattern in TRIGGERS:
        if triggers.count(f"- '{pattern}'") != 2:
            failures.append(f"trigger lists: {pattern} is not in both")
    return failures


def test_hosted_gate_requires_the_unit_job():
    assert _hosted_failures(_read(".github/workflows/focused-regression-gate.yml")) == []


@pytest.mark.parametrize(
    "old, new",
    [
        ("run: npm run test:unit", "run: echo skipped"),
        ("node-version: '24'", "node-version: '18'"),
        ("needs: [focused-python-gate, focused-e2e-gate, focused-unit-gate]",
         "needs: [focused-python-gate, focused-e2e-gate]"),
        ('needs.focused-unit-gate.result }}" == "success"', 'needs.focused-unit-gate.result }}" != ""'),
        ("- 'tests/unit/**'", "- 'tests/other/**'"),
    ],
)
def test_the_hosted_check_notices_each_lost_rule(old, new):
    text = WORKFLOW.read_text(encoding="utf-8-sig")
    assert _hosted_failures(text) == []
    assert old in text
    assert _hosted_failures(text.replace(old, new))


def test_the_hosted_check_notices_an_install_without_the_supply_chain_step():
    text = WORKFLOW.read_text(encoding="utf-8-sig")
    assert _hosted_failures(text) == []
    job = _jobs(text)[HOSTED_JOB]
    mutated = text.replace(job, job.replace("scripts/check_supply_chain.py", "scripts/other.py"))
    assert _hosted_failures(mutated)


def _node_policy():
    return _load("scripts/check_node_version.py", "doctor_check_node_version_under_test")


@pytest.mark.parametrize("version", ["v22.12.0", "22.12", "v22.99.3", "v24.0.0", "v24.13.1"])
def test_supported_node_versions_are_accepted(version):
    assert _node_policy().is_supported(version) is True
    assert _node_policy().main([version]) == 0


@pytest.mark.parametrize(
    "version",
    ["v18.20.4", "v20.19.0", "v22.11.0", "v23.6.0", "v25.0.0", "v26.0.0", "v24", "", "node", "v24.x"],
)
def test_other_or_unreadable_node_versions_are_refused(version):
    assert _node_policy().is_supported(version) is False
    assert _node_policy().main([version]) != 0


def _satisfies(version: tuple, engines: str) -> bool:
    for clause in engines.split("||"):
        match = re.fullmatch(r"\s*(\^|>=)(\d+)\.(\d+)\.(\d+)\s*", clause)
        assert match, f"engines clause this test cannot read: {clause!r}"
        operator, floor = match.group(1), tuple(int(part) for part in match.groups()[1:])
        if version >= floor and (operator == ">=" or version[0] == floor[0]):
            return True
    return False


def test_every_accepted_node_version_satisfies_the_engines_of_the_locked_vitest():
    lock = json.loads(_read("package-lock.json"))
    engines = lock["packages"]["node_modules/vitest"]["engines"]["node"]
    policy = _node_policy()
    accepted = [
        (major, minor, 0) for major in range(16, 30) for minor in range(0, 40)
        if policy.is_supported(f"v{major}.{minor}.0")
    ]
    assert accepted
    assert [version for version in accepted if not _satisfies(version, engines)] == []


def test_an_empty_unit_suite_cannot_pass():
    assert "passWithNoTests" not in _read("vitest.config.js")
    assert "passWithNoTests" not in json.loads(_read("package.json"))["scripts"]["test:unit"]
