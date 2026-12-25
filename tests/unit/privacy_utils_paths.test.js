import { describe, expect, it, vi } from 'vitest';

vi.mock('../../web/comfyui_frontend_compat.js', () => ({ getDoctorSetting: () => 'basic' }));

const { sanitizeErrorData } = await import('../../web/privacy_utils.js');

const sanitized = (message) => sanitizeErrorData({ message, source: '', stack: '' }).message;

describe('a Windows user name in a frontend error', () => {
    const path = 'D:\\Users\\SYNTHETICUSER\\kept.js';

    it.each([
        ['plain', `cannot load ${path}`],
        ['JSON', JSON.stringify({ file: path })],
        ['JSON in JSON', JSON.stringify(JSON.stringify({ file: path }))],
        ['forward slashes', `cannot load ${path.replaceAll('\\', '/')}`],
    ])('is removed from %s text', (_form, message) => {
        const text = JSON.stringify(sanitizeErrorData({ message, source: path, stack: message }));

        expect(text).not.toContain('SYNTHETICUSER');
        expect(text).toContain('<USER_PATH>');
        expect(text).toContain('kept.js');
    });

    it.each([
        ['a name with a space', 'C:\\Users\\Synthetic Persona\\kept.js', '<USER_PATH>\\kept.js'],
        ['escaped letters', 'C:\\\\Users\\\\\\u738b\\u5c0f\\\\kept.js', '<USER_PATH>\\\\kept.js'],
        ['accented escapes', 'C:\\\\Users\\\\Jos\\xe9\\\\kept.js', '<USER_PATH>\\\\kept.js'],
        ['a quoted bare folder', '"C:\\\\Users\\\\SYNTHETICUSER"', '"<USER_PATH>"'],
        ['a folder that is not under Users', 'D:\\Users guide\\kept.js', 'D:\\Users guide\\kept.js'],
    ])('handles %s', (_case, message, expected) => {
        expect(sanitized(message)).toBe(expected);
    });

    it.each([
        ['a long name', `C:\\Users\\${'a'.repeat(200000)}`],
        ['many spaces', `C:\\Users\\${'a b'.repeat(60000)}`],
        ['spaces after a name', `C:\\Users\\a${' '.repeat(200000)}`],
        ['backslash runs', `C:${'\\'.repeat(100000)}Users${'\\'.repeat(100000)}`],
        ['slash runs', `C:${'/'.repeat(100000)}Users${'/'.repeat(100000)}`],
        ['many paths', 'C:\\Users\\a'.repeat(20000)],
        ['many escapes', `C:\\Users\\${'\\u738b'.repeat(30000)}`],
    ])('does not take long on %s', (_case, message) => {
        const started = performance.now();
        sanitized(message);

        expect(performance.now() - started).toBeLessThan(5000);
    });
});
