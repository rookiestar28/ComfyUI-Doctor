/**
 * Host theme detection, theme roots and the theme stylesheet loader (F20).
 *
 * Doctor's surfaces follow the host's palette, not the operating system's. `web/doctor_theme.css` holds the
 * token sets: `.doctor-ui` is the dark set and `[data-doctor-theme="light"]` swaps in the light overrides.
 * This module decides which one applies and keeps every registered Doctor root in step with the host.
 *
 * Detection order (the same `light_theme` palette flag drives every host lane):
 *   1. `document.documentElement.style.colorScheme` is "light" or "dark" (frontends >= 1.61 set it inline);
 *   2. the body carries the `dark-theme` class (Desktop 1.43 adds it for a dark palette);
 *   3. the luminance of the computed `--bg-color` (defined on every lane), when none of the above decided;
 *   4. dark, which is also what the stylesheet shows when nothing is known.
 * A missing `dark-theme` class does not decide "light" on its own: a newer frontend may not have set the
 * inline value yet on the first frame, and a dark host must not flash light in that case. The change
 * observers re-theme on the next frame once the host's signal arrives.
 *
 * Side-effect free at import time; nothing here touches the DOM until a function is called.
 */

export const THEME_STYLESHEET_ID = 'doctor-theme-styles';
export const THEME_STYLESHEET_FILE = './doctor_theme.css';
export const STYLESHEET_WAIT_MS = 2000;

const ROOT_CLASS = 'doctor-ui';
const THEME_ATTRIBUTE = 'data-doctor-theme';
const HOST_DARK_CLASS = 'dark-theme';

/**
 * Perceived luminance (0 to 1) of a CSS colour, or null when the value cannot be read.
 * Reads `#rgb`, `#rrggbb`, `#rrggbbaa`, `rgb()` and `rgba()`; anything else (names, `var()`, keywords) is null.
 */
export function parseColorLuminance(value) {
    if (typeof value !== 'string') return null;
    const text = value.trim().toLowerCase();
    let channels = null;
    const hex = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(text);
    if (hex) {
        const digits = hex[1].length === 3 ? hex[1].split('').map((c) => c + c).join('') : hex[1];
        channels = [0, 2, 4].map((offset) => parseInt(digits.slice(offset, offset + 2), 16));
    } else {
        const rgb = /^rgba?\(\s*([^)]*)\)$/.exec(text);
        if (rgb) {
            const parts = rgb[1].split(/[\s,/]+/).filter(Boolean).slice(0, 3);
            if (parts.length === 3) {
                channels = parts.map((part) => (part.endsWith('%') ? (parseFloat(part) / 100) * 255 : parseFloat(part)));
            }
        }
    }
    if (!channels || channels.some((channel) => !Number.isFinite(channel))) return null;
    const [r, g, b] = channels.map((channel) => Math.min(255, Math.max(0, channel)));
    return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

/**
 * Decide the host theme from an environment snapshot: `{ colorScheme, bodyClasses, bgColor }`.
 * Always returns "light" or "dark"; a missing or malformed snapshot is dark.
 */
export function detectHostTheme(env) {
    const scheme = typeof env?.colorScheme === 'string' ? env.colorScheme.trim().toLowerCase() : '';
    if (scheme === 'light' || scheme === 'dark') return scheme;
    const classes = Array.isArray(env?.bodyClasses) ? env.bodyClasses : [];
    if (classes.includes(HOST_DARK_CLASS)) return 'dark';
    const luminance = parseColorLuminance(env?.bgColor);
    if (luminance !== null) return luminance >= 0.5 ? 'light' : 'dark';
    return 'dark';
}

/** Read the environment snapshot that `detectHostTheme` needs; never throws. */
export function readHostThemeEnv(doc, win) {
    let colorScheme = '';
    let bodyClasses = [];
    let bgColor = '';
    try {
        colorScheme = doc?.documentElement?.style?.colorScheme || '';
    } catch (_error) { /* an unreadable value counts as absent */ }
    try {
        if (doc?.body?.classList?.contains(HOST_DARK_CLASS)) bodyClasses = [HOST_DARK_CLASS];
    } catch (_error) { /* same */ }
    try {
        const style = win?.getComputedStyle?.(doc.documentElement);
        bgColor = (style?.getPropertyValue?.('--bg-color') || '').trim();
    } catch (_error) { /* same */ }
    return { colorScheme, bodyClasses, bgColor };
}

/**
 * Keep the registered Doctor roots in step with the host theme.
 *
 * `registerRoot(el)` gives the element the `doctor-ui` class and the theme attribute at once and starts the
 * two host observers (`<html>` style/data-theme, `<body>` class) on the first root; `unregisterRoot(el)`
 * forgets it and stops the observers with the last root, so a torn-down sidebar leaves nothing behind.
 * A palette switch rewrites many host variables in one burst, so observer callbacks only schedule one
 * re-theme per animation frame.
 */
export function createThemeController({ document: doc, window: win } = {}) {
    const roots = new Set();
    let observers = [];
    let frameId = null;
    let theme = 'dark';

    const requestFrame = (callback) => (typeof win?.requestAnimationFrame === 'function'
        ? win.requestAnimationFrame(callback)
        : setTimeout(callback, 16));
    const cancelFrame = (id) => {
        if (typeof win?.cancelAnimationFrame === 'function') win.cancelAnimationFrame(id);
        else clearTimeout(id);
    };

    const apply = () => {
        for (const root of roots) root.setAttribute(THEME_ATTRIBUTE, theme);
    };

    const refresh = () => {
        theme = detectHostTheme(readHostThemeEnv(doc, win));
        apply();
        return theme;
    };

    const schedule = () => {
        if (frameId !== null) return;
        frameId = requestFrame(() => {
            frameId = null;
            refresh();
        });
    };

    const startObservers = () => {
        if (observers.length || typeof win?.MutationObserver !== 'function') return;
        const watch = (target, attributeFilter) => {
            if (!target) return;
            const observer = new win.MutationObserver(schedule);
            observer.observe(target, { attributes: true, attributeFilter });
            observers.push(observer);
        };
        watch(doc?.documentElement, ['style', 'data-theme']);
        watch(doc?.body, ['class']);
    };

    const stopObservers = () => {
        observers.forEach((observer) => observer.disconnect());
        observers = [];
        if (frameId !== null) {
            cancelFrame(frameId);
            frameId = null;
        }
    };

    return {
        registerRoot(root) {
            if (!root || typeof root.setAttribute !== 'function') return;
            const first = roots.size === 0;
            roots.add(root);
            root.classList?.add(ROOT_CLASS);
            if (first) startObservers();
            refresh();
        },
        unregisterRoot(root) {
            if (!roots.delete(root)) return;
            if (roots.size === 0) stopObservers();
        },
        refresh,
        getTheme: () => theme,
        rootCount: () => roots.size,
    };
}

let sharedController = null;

/**
 * Register a Doctor root with the shared controller of the current page. Returns the function that
 * unregisters it (call it from the surface's teardown); outside a browser it does nothing.
 */
export function registerThemeRoot(root) {
    if (typeof document === 'undefined' || typeof window === 'undefined') return () => {};
    if (!sharedController) sharedController = createThemeController({ document, window });
    sharedController.registerRoot(root);
    return () => sharedController?.unregisterRoot(root);
}

/**
 * Make sure the theme stylesheet is on the page and wait for it, at most `timeoutMs`.
 *
 * Resolves, never rejects: "existing" (the link is there and its sheet is loaded, so there is nothing to
 * wait for), "loaded", "error", "timeout" or "unavailable". An existing link whose sheet has not arrived is
 * waited for without adding a second link. `moduleUrl` is the importing module's `import.meta.url`, which
 * keeps the path correct under a reverse-proxy sub-path.
 */
export function ensureThemeStylesheet(doc, moduleUrl, {
    timeoutMs = STYLESHEET_WAIT_MS,
    setTimeoutFn = setTimeout,
    clearTimeoutFn = clearTimeout,
} = {}) {
    if (!doc || typeof doc.getElementById !== 'function') return Promise.resolve('unavailable');
    let link = doc.getElementById(THEME_STYLESHEET_ID);
    if (link?.sheet) return Promise.resolve('existing');
    if (!link) {
        if (!doc.head || typeof doc.createElement !== 'function') return Promise.resolve('unavailable');
        let href;
        try {
            href = new URL(THEME_STYLESHEET_FILE, moduleUrl).href;
        } catch (_error) {
            return Promise.resolve('unavailable');
        }
        link = doc.createElement('link');
        link.id = THEME_STYLESHEET_ID;
        link.rel = 'stylesheet';
        link.href = href;
        return waitForLink(link, () => doc.head.appendChild(link), { timeoutMs, setTimeoutFn, clearTimeoutFn });
    }
    return waitForLink(link, null, { timeoutMs, setTimeoutFn, clearTimeoutFn });
}

function waitForLink(link, attach, { timeoutMs, setTimeoutFn, clearTimeoutFn }) {
    return new Promise((resolve) => {
        let done = false;
        let timer = null;
        const finish = (result) => {
            if (done) return;
            done = true;
            if (timer !== null) clearTimeoutFn(timer);
            resolve(result);
        };
        link.addEventListener?.('load', () => finish('loaded'));
        link.addEventListener?.('error', () => finish('error'));
        timer = setTimeoutFn(() => finish('timeout'), timeoutMs);
        if (attach) attach();
    });
}
