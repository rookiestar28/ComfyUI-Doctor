import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { describeApiError, requestErrorMessage } from '../../web/utils/api_error_text.js';

const SENTENCE = 'The request could not be completed. Check the ComfyUI server log.';

describe('describeApiError', () => {
    it('shows the message, never the bare code', () => {
        expect(describeApiError({ error: 'internal_error', message: SENTENCE }, {}, 'Failed')).toBe(SENTENCE);
    });

    it('localizes the two known codes', () => {
        const uiText = { diagnostics_busy: 'busy-localized', llm_destination_not_allowed: 'destination-localized' };
        expect(describeApiError({ error: 'diagnostics_busy', message: 'x' }, uiText)).toBe('busy-localized');
        expect(describeApiError({ error: 'destination_not_allowed', message: 'x' }, uiText)).toBe('destination-localized');
    });

    it('falls back to the error text, then to the fallback', () => {
        expect(describeApiError({ error: 'Internal server error' }, {}, 'Failed')).toBe('Internal server error');
        expect(describeApiError(undefined, undefined, 'Failed')).toBe('Failed');
    });
});

describe('requestErrorMessage', () => {
    it('prefers the sentence and keeps the destination code', () => {
        expect(requestErrorMessage({ error: 'internal_error', message: SENTENCE }, 'HTTP 500')).toBe(SENTENCE);
        expect(requestErrorMessage({ error: 'destination_not_allowed', message: 'x' }, 'HTTP 403'))
            .toBe('destination_not_allowed');
        expect(requestErrorMessage({}, 'HTTP 502')).toBe('HTTP 502');
    });
});

describe('sidebar sources', () => {
    const files = ['doctor_api.js', 'statistics-island.js', 'tabs/stats_tab.js', 'tabs/settings_tab.js'];

    it.each(files)('%s reads no reply error ahead of its message', (file) => {
        const source = readFileSync(resolve(process.cwd(), 'web', file), 'utf8');
        const offenders = source.split('\n').filter((line) => (
            /\b(result|data|err|healthRes|pluginsRes)\??\.error\s*\|\|/.test(line)
        ));
        expect(offenders).toEqual([]);
    });

    it.each(files)('%s prints no whole reply into the page', (file) => {
        const source = readFileSync(resolve(process.cwd(), 'web', file), 'utf8');
        // A whole reply carries the bare code; only its field errors may be printed.
        expect(source).not.toMatch(/JSON\.stringify\([^)\n]*(\|\|\s*(result|data)\b|\(\s*(result|data)\s*[,)])/);
    });
});
