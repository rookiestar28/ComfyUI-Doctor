import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { evaluateBudget, parseTestTotal } from '../../scripts/check-e2e-budget.mjs';

const budget = JSON.parse(fs.readFileSync(new URL('../e2e/ci-budget.json', import.meta.url), 'utf8'));

describe('hosted E2E time budget', () => {
    it('would have stopped both pushes whose hosted run was cut off', () => {
        // 2.3.0: 834 tests, one job, 15 minutes. 2.2.1: 237 tests, one job, 8 minutes.
        expect(evaluateBudget(834, { ...budget, shardTotal: 1, globalTimeoutMinutes: 15 }).ok).toBe(false);
        expect(evaluateBudget(237, { ...budget, shardTotal: 1, globalTimeoutMinutes: 8 }).ok).toBe(false);
    });

    it('accepts the current suite and names the shards a larger one needs', () => {
        expect(evaluateBudget(834, budget).ok).toBe(true);
        const grown = evaluateBudget(1300, budget);
        expect(grown.ok).toBe(false);
        expect(grown.neededShards).toBe(5);
        expect(evaluateBudget(1300, { ...budget, shardTotal: grown.neededShards }).ok).toBe(true);
    });

    it('measures the largest shard, not the average', () => {
        const tight = { shardTotal: 2, secondsPerTest: 60, globalTimeoutMinutes: 2, maxBudgetShare: 1 };
        expect(evaluateBudget(4, tight).ok).toBe(true);
        expect(evaluateBudget(5, tight).ok).toBe(false);
    });

    it('rejects a budget without positive numbers', () => {
        for (const broken of [{ shardTotal: 0 }, { secondsPerTest: undefined }, { maxBudgetShare: Number.NaN }]) {
            expect(() => evaluateBudget(834, { ...budget, ...broken })).toThrow(/positive numbers/);
        }
        expect(() => evaluateBudget(0, budget)).toThrow(/positive numbers/);
    });

    it('reads the total of a Playwright listing and nothing else', () => {
        expect(parseTestTotal('Listing tests:\n  a.spec.js:1:1 › x\nTotal: 834 tests in 37 files\n')).toBe(834);
        expect(parseTestTotal('Total: 1 test in 1 file\r\n')).toBe(1);
        expect(parseTestTotal('  a.spec.js:1:1 › Total: 5 tests in 2 files\n')).toBeNull();
        expect(parseTestTotal('Error: no tests found\n')).toBeNull();
    });
});
