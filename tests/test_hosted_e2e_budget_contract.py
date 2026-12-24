"""The hosted E2E job, the Playwright config and the size check must use the same time budget.

Hosted runs were cut off by GitHub although no test had failed, and a cut-off run leaves no report. Three
things prevent that, and each one lives in a different file: every shard of the matrix is really run, Playwright
stops before the step does, and the local size check knows the same numbers.
"""

import json
import re
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
WORKFLOW = ROOT / ".github" / "workflows" / "focused-regression-gate.yml"
BUDGET = json.loads((ROOT / "tests" / "e2e" / "ci-budget.json").read_text("utf-8"))
REQUIRED_JOB = "focused-e2e-gate"


def _jobs(text: str) -> dict[str, str]:
    """Split the workflow into job blocks by indentation; CI installs no YAML parser."""
    body = text.split("\njobs:\n", 1)[1]
    parts = re.split(r"(?m)^  ([a-z0-9-]+):\n", body)
    return dict(zip(parts[1::2], parts[2::2]))


def _budget_failures(text: str, budget: dict) -> list[str]:
    failures = []
    jobs = _jobs(text)
    playwright_jobs = {name: job for name, job in jobs.items() if re.search(r"run: npm (test\b|run test:(?!unit\b))", job)}
    if REQUIRED_JOB not in playwright_jobs:
        return [f"{REQUIRED_JOB} does not run the E2E suite"]

    for name, job in playwright_jobs.items():
        job_limits = re.findall(r"(?m)^    timeout-minutes: (\d+)$", job)
        step_limits = re.findall(r"(?m)^        timeout-minutes: (\d+)$", job)
        if len(job_limits) != 1 or len(step_limits) != 1:
            failures.append(f"{name}: needs one job limit and one step limit")
            continue
        # Playwright has to stop first: a run that GitHub kills writes no report.
        if not budget["globalTimeoutMinutes"] < int(step_limits[0]) < int(job_limits[0]):
            failures.append(f"{name}: limits must rise from Playwright to the step to the job")

    required = playwright_jobs[REQUIRED_JOB]
    shards = re.search(r"(?m)^        shard: \[([\d, ]+)\]$", required)
    listed = [int(value) for value in shards.group(1).split(",")] if shards else []
    expected = list(range(1, budget["shardTotal"] + 1))
    if listed != expected:
        failures.append(f"shard matrix {listed} is not {expected}")
    if f"run: npm test -- --shard=${{{{ matrix.shard }}}}/{budget['shardTotal']}\n" not in required:
        failures.append("the test command does not use the shard total of the budget")
    if not re.search(r"(?m)^      fail-fast: false$", required):
        failures.append("one failed shard must not cancel the others")
    artifacts = re.findall(r"uses: actions/upload-artifact@\S+\n        with:\n          name: (.+)\n", required)
    if not artifacts or any("${{ matrix.shard }}" not in name for name in artifacts):
        failures.append("shards must not share an artifact name")
    return failures


def _workflow_text() -> str:
    return WORKFLOW.read_text("utf-8-sig").replace("\r\n", "\n")


def test_hosted_e2e_job_matches_the_budget():
    assert _budget_failures(_workflow_text(), BUDGET) == []


def test_playwright_reads_its_total_limit_from_the_budget():
    config = (ROOT / "playwright.config.js").read_text("utf-8")
    assert "require('./tests/e2e/ci-budget.json')" in config
    assert re.search(r"globalTimeout: process\.env\.CI \? ciBudget\.globalTimeoutMinutes \* 60 \* 1000 : 0,", config)


def test_the_size_check_runs_before_every_default_e2e_run():
    scripts = json.loads((ROOT / "package.json").read_text("utf-8"))["scripts"]
    assert "node scripts/check-e2e-budget.mjs" in scripts["pretest"].split(" && ")


@pytest.mark.parametrize(
    "old,new,reason",
    [
        ("shard: [1, 2, 3, 4]", "shard: [1, 2, 3]", "shard matrix"),
        ("--shard=${{ matrix.shard }}/4", "--shard=${{ matrix.shard }}/3", "shard total"),
        ("        timeout-minutes: 20\n", "        timeout-minutes: 15\n", "limits must rise"),
        ("fail-fast: false", "fail-fast: true", "cancel the others"),
        ("name: playwright-report-${{ matrix.shard }}", "name: playwright-report", "artifact name"),
    ],
)
def test_the_contract_notices_drift(old, new, reason):
    text = _workflow_text()
    assert old in text
    assert any(reason in failure for failure in _budget_failures(text.replace(old, new), BUDGET))
