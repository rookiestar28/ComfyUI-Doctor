/**
 * Fails when the default E2E suite no longer fits the time limit of the hosted CI job.
 *
 * Hosted CI runs the suite in shards with one worker each, under a fixed limit. The suite grows, the limit
 * does not: twice the hosted run was cut off after a push although no test had failed. This check compares
 * the two numbers before the tests start, so the developer sees the problem before the push.
 *
 * The numbers live in tests/e2e/ci-budget.json. `secondsPerTest` is the mean of a hosted run with one
 * worker (902 s for 425 tests on ubuntu-24.04), rounded up.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

const BUDGET_FILE = new URL('../tests/e2e/ci-budget.json', import.meta.url);

/** Reads the test count from the output of `playwright test --list`; null when there is none. */
export function parseTestTotal(output) {
    const match = /^Total: (\d+) tests? in \d+ files?\s*$/m.exec(output);
    return match ? Number(match[1]) : null;
}

export function evaluateBudget(testCount, budget) {
    const { shardTotal, secondsPerTest, globalTimeoutMinutes, maxBudgetShare } = budget;
    const numbers = [testCount, shardTotal, secondsPerTest, globalTimeoutMinutes, maxBudgetShare];
    if (!numbers.every((value) => Number.isFinite(value) && value > 0)) {
        throw new Error(`E2E budget needs positive numbers, got ${JSON.stringify({ testCount, ...budget })}`);
    }
    const minutesFor = (shards) => (Math.ceil(testCount / shards) * secondsPerTest) / 60;
    const allowedMinutes = globalTimeoutMinutes * maxBudgetShare;
    let neededShards = 1;
    while (minutesFor(neededShards) > allowedMinutes && neededShards < testCount) neededShards += 1;
    const shardMinutes = minutesFor(shardTotal);
    return { ok: shardMinutes <= allowedMinutes, shardMinutes, allowedMinutes, neededShards };
}

function main() {
    const budget = JSON.parse(fs.readFileSync(BUDGET_FILE, 'utf8'));
    const listing = spawnSync('playwright', ['test', '--list', '--reporter=list'], {
        encoding: 'utf8',
        shell: process.platform === 'win32',
        maxBuffer: 64 * 1024 * 1024,
    });
    const testCount = parseTestTotal(listing.stdout ?? '');
    if (listing.status !== 0 || !testCount) {
        // IMPORTANT: an unreadable total must fail. Passing here would switch the check off silently.
        console.error('FAIL E2E budget: could not read the test total from `playwright test --list`.');
        console.error(listing.error?.message ?? listing.stderr ?? '');
        return 1;
    }

    const result = evaluateBudget(testCount, budget);
    const summary = `${testCount} tests in ${budget.shardTotal} shards need about `
        + `${result.shardMinutes.toFixed(1)} min per shard; allowed ${result.allowedMinutes.toFixed(1)} min`;
    if (result.ok) {
        console.log(`PASS E2E budget: ${summary}`);
        return 0;
    }
    console.error(`FAIL E2E budget: ${summary}.`);
    console.error(
        `Hosted CI would cut the run off. Use at least ${result.neededShards} shards: change "shardTotal" in `
        + 'tests/e2e/ci-budget.json and the shard matrix in .github/workflows/focused-regression-gate.yml together.',
    );
    return 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    process.exit(main());
}
