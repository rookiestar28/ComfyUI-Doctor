import { describe, expect, it } from 'vitest';
import {
    THEME_STYLESHEET_ID,
    createThemeController,
    detectHostTheme,
    ensureThemeStylesheet,
    parseColorLuminance,
} from '../../web/utils/doctor_theme.js';

// ── fakes ────────────────────────────────────────────────────────────────────────────────────────────────

function makeHost({ colorScheme = '', bodyClasses = [], bgColor = '' } = {}) {
    const observers = [];
    class FakeObserver {
        constructor(callback) {
            this.callback = callback;
            this.targets = [];
            this.connected = false;
            observers.push(this);
        }
        observe(target, options) {
            this.targets.push({ target, options });
            this.connected = true;
        }
        disconnect() {
            this.connected = false;
        }
    }
    const frames = [];
    const documentElement = { style: { colorScheme }, attrs: {}, classes: new Set() };
    const body = { classNames: new Set(bodyClasses), classList: { contains: (name) => body.classNames.has(name) } };
    const doc = { documentElement, body };
    const env = { bgColor };
    const win = {
        getComputedStyle: () => ({ getPropertyValue: (name) => (name === '--bg-color' ? env.bgColor : '') }),
        requestAnimationFrame: (callback) => {
            frames.push(callback);
            return frames.length;
        },
        cancelAnimationFrame: (id) => {
            frames[id - 1] = null;
        },
        MutationObserver: FakeObserver,
    };
    const runFrames = () => {
        const pending = frames.splice(0).filter(Boolean);
        pending.forEach((callback) => callback());
        return pending.length;
    };
    return { doc, win, body, documentElement, observers, frames, runFrames, env };
}

function makeRoot() {
    const classes = new Set();
    const attrs = {};
    return {
        classList: { add: (name) => classes.add(name), contains: (name) => classes.has(name) },
        setAttribute: (name, value) => {
            attrs[name] = String(value);
        },
        getAttribute: (name) => (name in attrs ? attrs[name] : null),
    };
}

// ── colour parsing and the detection order ──────────────────────────────────────────────────────────────

describe('parseColorLuminance', () => {
    it('reads hex and rgb forms', () => {
        expect(parseColorLuminance('#ffffff')).toBeCloseTo(1, 3);
        expect(parseColorLuminance('#fff')).toBeCloseTo(1, 3);
        expect(parseColorLuminance('#000000')).toBe(0);
        expect(parseColorLuminance('rgb(255, 255, 255)')).toBeCloseTo(1, 3);
        expect(parseColorLuminance('rgba(0, 0, 0, 0.5)')).toBe(0);
        expect(parseColorLuminance(' #17181b ')).toBeLessThan(0.1);
    });

    it('returns null for anything it cannot read', () => {
        for (const value of ['', null, undefined, 'transparent', 'var(--x)', '#12', 'rgb(1,2)', 42]) {
            expect(parseColorLuminance(value)).toBeNull();
        }
    });
});

describe('detectHostTheme order: inline color scheme, then the body class, then --bg-color, default dark', () => {
    const lanes = [
        // [label, env, expected]
        ['core >= 1.61, light palette', { colorScheme: 'light', bodyClasses: [], bgColor: '#ffffff' }, 'light'],
        ['core >= 1.61, dark palette', { colorScheme: 'dark', bodyClasses: [], bgColor: '#202020' }, 'dark'],
        ['the inline value wins over a stale body class', { colorScheme: 'light', bodyClasses: ['dark-theme'], bgColor: '#202020' }, 'light'],
        ['the inline value wins over the luminance', { colorScheme: 'dark', bodyClasses: [], bgColor: '#ffffff' }, 'dark'],
        ['Desktop 1.43, dark palette', { colorScheme: '', bodyClasses: ['dark-theme'], bgColor: '#202020' }, 'dark'],
        ['Desktop 1.43, light palette (class removed, :root --bg-color is white)', { colorScheme: '', bodyClasses: [], bgColor: '#ffffff' }, 'light'],
        ['a combined value is not a decision', { colorScheme: 'light dark', bodyClasses: [], bgColor: '#ffffff' }, 'light'],
        ['first frame before the inline value, dark host', { colorScheme: '', bodyClasses: [], bgColor: '#202020' }, 'dark'],
        ['no signal at all', { colorScheme: '', bodyClasses: [], bgColor: '' }, 'dark'],
        ['an unreadable --bg-color', { colorScheme: '', bodyClasses: [], bgColor: 'var(--bg)' }, 'dark'],
        ['the body class beats a light --bg-color', { colorScheme: '', bodyClasses: ['dark-theme'], bgColor: '#ffffff' }, 'dark'],
    ];
    for (const [label, env, expected] of lanes) {
        it(label, () => {
            expect(detectHostTheme(env)).toBe(expected);
        });
    }

    it('falls back to dark for a missing or malformed environment', () => {
        expect(detectHostTheme()).toBe('dark');
        expect(detectHostTheme(null)).toBe('dark');
        expect(detectHostTheme({ colorScheme: 7, bodyClasses: 'dark-theme', bgColor: {} })).toBe('dark');
    });
});

// ── the controller ──────────────────────────────────────────────────────────────────────────────────────

describe('createThemeController', () => {
    it('themes a registered root at once and marks it as a Doctor root', () => {
        const host = makeHost({ colorScheme: 'light' });
        const controller = createThemeController({ document: host.doc, window: host.win });
        const root = makeRoot();
        controller.registerRoot(root);
        expect(root.classList.contains('doctor-ui')).toBe(true);
        expect(root.getAttribute('data-doctor-theme')).toBe('light');
        expect(controller.getTheme()).toBe('light');
    });

    it('re-themes every root once per frame after a palette change, however many mutations arrive', () => {
        const host = makeHost({ colorScheme: 'dark' });
        const controller = createThemeController({ document: host.doc, window: host.win });
        const first = makeRoot();
        const second = makeRoot();
        controller.registerRoot(first);
        controller.registerRoot(second);
        const [htmlObserver, bodyObserver] = host.observers;
        expect(htmlObserver.targets[0].target).toBe(host.documentElement);
        expect(htmlObserver.targets[0].options.attributeFilter).toEqual(expect.arrayContaining(['style', 'data-theme']));
        expect(bodyObserver.targets[0].target).toBe(host.body);
        expect(bodyObserver.targets[0].options.attributeFilter).toEqual(['class']);

        host.documentElement.style.colorScheme = 'light';
        for (let i = 0; i < 25; i += 1) htmlObserver.callback([]);
        bodyObserver.callback([]);
        expect(host.frames.filter(Boolean)).toHaveLength(1);
        expect(first.getAttribute('data-doctor-theme')).toBe('dark');
        expect(host.runFrames()).toBe(1);
        expect(first.getAttribute('data-doctor-theme')).toBe('light');
        expect(second.getAttribute('data-doctor-theme')).toBe('light');

        host.documentElement.style.colorScheme = 'dark';
        htmlObserver.callback([]);
        host.runFrames();
        expect(first.getAttribute('data-doctor-theme')).toBe('dark');
    });

    it('picks up a late inline color scheme on the next frame (the first frame may show the dark fallback)', () => {
        const host = makeHost({ colorScheme: '', bgColor: '' });
        const controller = createThemeController({ document: host.doc, window: host.win });
        const root = makeRoot();
        controller.registerRoot(root);
        expect(root.getAttribute('data-doctor-theme')).toBe('dark');
        host.documentElement.style.colorScheme = 'light';
        host.observers[0].callback([]);
        host.runFrames();
        expect(root.getAttribute('data-doctor-theme')).toBe('light');
    });

    it('stops observing when the last root is removed and starts again for a new one', () => {
        const host = makeHost({ colorScheme: 'dark' });
        const controller = createThemeController({ document: host.doc, window: host.win });
        const root = makeRoot();
        controller.registerRoot(root);
        expect(host.observers.every((observer) => observer.connected)).toBe(true);
        host.observers[0].callback([]);
        expect(host.frames.filter(Boolean)).toHaveLength(1);
        controller.unregisterRoot(root);
        expect(controller.rootCount()).toBe(0);
        expect(host.observers.every((observer) => !observer.connected)).toBe(true);
        expect(host.frames.filter(Boolean)).toHaveLength(0);

        controller.registerRoot(makeRoot());
        expect(controller.rootCount()).toBe(1);
        expect(host.observers.filter((observer) => observer.connected)).toHaveLength(2);
    });

    it('registering the same root twice keeps one entry; unregistering an unknown root is harmless', () => {
        const host = makeHost({ colorScheme: 'dark' });
        const controller = createThemeController({ document: host.doc, window: host.win });
        const root = makeRoot();
        controller.registerRoot(root);
        controller.registerRoot(root);
        expect(controller.rootCount()).toBe(1);
        expect(() => controller.unregisterRoot(makeRoot())).not.toThrow();
        expect(controller.rootCount()).toBe(1);
    });

    it('ignores a missing root and works without a MutationObserver', () => {
        const host = makeHost({ colorScheme: 'light' });
        delete host.win.MutationObserver;
        const controller = createThemeController({ document: host.doc, window: host.win });
        expect(() => controller.registerRoot(null)).not.toThrow();
        const root = makeRoot();
        controller.registerRoot(root);
        expect(root.getAttribute('data-doctor-theme')).toBe('light');
        expect(controller.rootCount()).toBe(1);
    });

    it('refresh() re-reads the host on demand', () => {
        const host = makeHost({ colorScheme: 'dark' });
        const controller = createThemeController({ document: host.doc, window: host.win });
        const root = makeRoot();
        controller.registerRoot(root);
        host.documentElement.style.colorScheme = 'light';
        expect(controller.refresh()).toBe('light');
        expect(root.getAttribute('data-doctor-theme')).toBe('light');
    });
});

// ── the stylesheet loader (PF20-2) ──────────────────────────────────────────────────────────────────────

function makeLinkDocument({ existing = null } = {}) {
    const links = existing ? [existing] : [];
    const doc = {
        getElementById: (id) => links.find((link) => link.id === id) || null,
        createElement: (tag) => {
            const listeners = {};
            return {
                tag,
                sheet: null,
                addEventListener: (type, handler) => {
                    (listeners[type] ||= []).push(handler);
                },
                emit: (type) => (listeners[type] || []).forEach((handler) => handler()),
            };
        },
        head: { appendChild: (node) => links.push(node) },
    };
    return { doc, links };
}

function makeTimers() {
    const scheduled = [];
    return {
        scheduled,
        setTimeoutFn: (callback, ms) => {
            scheduled.push({ callback, ms, cleared: false });
            return scheduled.length;
        },
        clearTimeoutFn: (id) => {
            scheduled[id - 1].cleared = true;
        },
    };
}

describe('ensureThemeStylesheet', () => {
    const base = 'http://127.0.0.1:8188/extensions/ComfyUI-Doctor/doctor.js';

    it('adds one stylesheet link next to the module and resolves once it loads', async () => {
        const { doc, links } = makeLinkDocument();
        const timers = makeTimers();
        const pending = ensureThemeStylesheet(doc, base, timers);
        expect(links).toHaveLength(1);
        expect(links[0].id).toBe(THEME_STYLESHEET_ID);
        expect(links[0].rel).toBe('stylesheet');
        expect(links[0].href).toBe('http://127.0.0.1:8188/extensions/ComfyUI-Doctor/doctor_theme.css');
        links[0].emit('load');
        await expect(pending).resolves.toBe('loaded');
        expect(timers.scheduled[0].ms).toBe(2000);
        expect(timers.scheduled[0].cleared).toBe(true);
    });

    it('keeps the path under a reverse-proxy sub-path', async () => {
        const { doc, links } = makeLinkDocument();
        const timers = makeTimers();
        const pending = ensureThemeStylesheet(doc, 'https://host.example/comfy/extensions/ComfyUI-Doctor/doctor.js', timers);
        expect(links[0].href).toBe('https://host.example/comfy/extensions/ComfyUI-Doctor/doctor_theme.css');
        links[0].emit('load');
        await pending;
    });

    it('resolves "error" when the stylesheet fails and never rejects', async () => {
        const { doc, links } = makeLinkDocument();
        const pending = ensureThemeStylesheet(doc, base, makeTimers());
        links[0].emit('error');
        await expect(pending).resolves.toBe('error');
    });

    it('gives up after the cap when neither event arrives', async () => {
        const { doc } = makeLinkDocument();
        const timers = makeTimers();
        const pending = ensureThemeStylesheet(doc, base, timers);
        timers.scheduled[0].callback();
        await expect(pending).resolves.toBe('timeout');
    });

    it('does not wait, and adds nothing, when the link exists and its sheet is loaded', async () => {
        const existing = { id: THEME_STYLESHEET_ID, sheet: { cssRules: [] } };
        const { doc, links } = makeLinkDocument({ existing });
        const timers = makeTimers();
        await expect(ensureThemeStylesheet(doc, base, timers)).resolves.toBe('existing');
        expect(links).toHaveLength(1);
        expect(timers.scheduled).toHaveLength(0);
    });

    it('waits for an existing link whose sheet is not there yet, without adding a second link', async () => {
        const listeners = {};
        const existing = {
            id: THEME_STYLESHEET_ID,
            sheet: null,
            addEventListener: (type, handler) => {
                (listeners[type] ||= []).push(handler);
            },
        };
        const { doc, links } = makeLinkDocument({ existing });
        const timers = makeTimers();
        const pending = ensureThemeStylesheet(doc, base, timers);
        expect(links).toHaveLength(1);
        expect(timers.scheduled).toHaveLength(1);
        listeners.load.forEach((handler) => handler());
        await expect(pending).resolves.toBe('loaded');
    });

    it('a second setup after the first finished adds no second link and takes no cap', async () => {
        const { doc, links } = makeLinkDocument();
        const firstTimers = makeTimers();
        const first = ensureThemeStylesheet(doc, base, firstTimers);
        links[0].sheet = { cssRules: [] };
        links[0].emit('load');
        await first;
        const secondTimers = makeTimers();
        await expect(ensureThemeStylesheet(doc, base, secondTimers)).resolves.toBe('existing');
        expect(links).toHaveLength(1);
        expect(secondTimers.scheduled).toHaveLength(0);
    });

    it('returns "unavailable" without a document or head', async () => {
        await expect(ensureThemeStylesheet(null, base, makeTimers())).resolves.toBe('unavailable');
        await expect(ensureThemeStylesheet({ getElementById: () => null, head: null, createElement: () => ({}) }, base, makeTimers())).resolves.toBe('unavailable');
    });
});
