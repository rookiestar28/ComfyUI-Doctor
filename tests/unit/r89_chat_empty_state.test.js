import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import * as markup from '../../web/utils/doctor_chat_markup.js';

/**
 * The chat empty state follows the error state (R89-T7).
 *
 * `chatEmptyStateKind({ hasError, cleared })` is the one place that decides which of the three empty states the
 * Preact island draws; the vanilla fallback keeps its own three inline calls (plan R89 section 6.4), and the browser
 * spec `r89-chat-empty-state.spec.js` pins both renderers against the same rule table. The source pins below stop the
 * unconditional `'idle'` of the island from coming back.
 */
const ROOT = process.cwd();
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8');

describe('chatEmptyStateKind', () => {
    it('is exported as a function (the helper exists)', () => {
        expect(typeof markup.chatEmptyStateKind).toBe('function');
    });

    it('draws idle without an error, whether or not the chat was cleared', () => {
        expect(markup.chatEmptyStateKind?.({ hasError: false, cleared: false })).toBe('idle');
        expect(markup.chatEmptyStateKind?.({ hasError: false, cleared: true })).toBe('idle');
    });

    it('draws start with an error and cleared only after a Clear under that error', () => {
        expect(markup.chatEmptyStateKind?.({ hasError: true, cleared: false })).toBe('start');
        expect(markup.chatEmptyStateKind?.({ hasError: true, cleared: true })).toBe('cleared');
    });

    it('treats missing input as no error and not cleared', () => {
        expect(markup.chatEmptyStateKind?.()).toBe('idle');
        expect(markup.chatEmptyStateKind?.({})).toBe('idle');
    });

    it('returns only kinds that emptyStateInnerHtml draws', () => {
        const kinds = new Set();
        for (const hasError of [true, false]) {
            for (const cleared of [true, false]) kinds.add(markup.chatEmptyStateKind?.({ hasError, cleared }));
        }
        expect([...kinds].sort()).toEqual(['cleared', 'idle', 'start']);
        for (const kind of kinds) expect(markup.emptyStateInnerHtml({}, kind)).toContain('doctor-chat-empty__title');
    });
});

describe('the island source', () => {
    const island = read('web/chat-island.js');

    it('chooses the empty state through the helper', () => {
        expect(island).toMatch(/chatEmptyStateKind\(/);
    });

    it('no longer draws the idle state unconditionally', () => {
        expect(island).not.toMatch(/emptyStateInnerHtml\(\s*uiText\s*,\s*'idle'\s*\)/);
    });

    it('the stateChanged subscription does not compare the new context with the render-scope variable (stale closure)', () => {
        // The effect has `[]` deps, so `workflowContext` inside it is the first render's `null`: such a comparison lets a
        // new error through and never lets a withdrawn one (`null`) through (the card would stay on screen).
        const start = island.indexOf('onStateChanged(');
        expect(start).toBeGreaterThan(-1);
        const handler = island.slice(start, island.indexOf('return () =>', start));
        expect(handler).not.toMatch(/!==\s*workflowContext\b/);
        expect(handler).toMatch(/setWorkflowContext\(/);
    });
});

describe('the vanilla fallback source is not part of R89', () => {
    it('keeps its three inline states (idle, start, cleared) in doctor_ui.js', () => {
        const source = read('web/doctor_ui.js');
        for (const kind of ['idle', 'start', 'cleared']) expect(source).toContain(`emptyStateInnerHtml(this.uiText, '${kind}')`);
        expect(source).not.toMatch(/chatEmptyStateKind/);
    });
});
