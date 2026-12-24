/**
 * The one HTTP transport for Doctor's backend routes.
 *
 * IMPORTANT (R84): never call `fetch('/doctor/...')` or `fetch('/debugger/...')` directly, and never read
 * `window.api`. ComfyUI can be served behind a reverse proxy under a sub-path (`/comfy/`); the host's own
 * `api.fetchApi(route)` prefixes that base path and `/api`, but a root-absolute `fetch` goes to the origin
 * root and returns 404, so every Doctor call fails while the extension itself still loads. That holds only
 * because every host-module import climbs exactly to `<base>/scripts/`: `web/*.js` use `../../scripts/...`
 * and `web/<sub>/*.js` use `../../../scripts/...` (one more `../` resolves outside the prefix and the
 * extension never loads; a root mount hides it). `tests/test_r84_no_root_fetch.py` holds this rule.
 * `window.api` is not the host API: only the E2E harness defines it, a real host never does, so a branch guarded by it is
 * test-only. The host module is imported, the way `doctor.js` imports it.
 *
 * Fallback order for hosts that lack part of the API: `api.fetchApi`, then `fetch(api.apiURL(route))`, then
 * a plain `fetch(route)` (a bare page without the host module).
 *
 * The host's `fetchApi` aborts a request whose response headers have not arrived after 60 s (non-cloud
 * builds, frontend 1.61 and newer). Routes that send no headers until slow work ends would be cut off by it
 * where a raw fetch waited, so they pass the host's per-call opt-out (`timeoutMs: null`). The set is held
 * here, not at each call site, so a new call site cannot forget it. Older hosts ignore the unknown key.
 */
import { api } from "../../../scripts/api.js";
import { getAdminToken } from "./doctor_admin_token.js";

export const ADMIN_TOKEN_HEADER = 'X-Doctor-Admin-Token';

// The operations of the sidebar that the server guards with the admin token. Held here, like SLOW_ROUTES, so that a
// call site can neither forget the header nor send the token anywhere else. `{provider}` stands for exactly one path
// segment. tests/test_r93_admin_token_contract.py compares this list with docs/openapi.json.
export const GUARDED_OPERATIONS = Object.freeze([
    'POST /doctor/mark_resolved',
    'POST /doctor/statistics/reset',
    'POST /doctor/health_ack',
    'POST /doctor/telemetry/toggle',
    'POST /doctor/telemetry/clear',
    'POST /doctor/feedback/submit',
    'GET /doctor/secrets/status',
    'PUT /doctor/secrets',
    'DELETE /doctor/secrets/{provider}',
]);

const ONE_SEGMENT = '{provider}';
// A header value the browser can send and the server reads back unchanged.
const SENDABLE_TOKEN = /^[\x20-\x7e]+$/;

function isGuarded(method, path) {
    return GUARDED_OPERATIONS.some((operation) => {
        const [wanted, pattern] = operation.split(' ');
        if (wanted !== method) return false;
        if (!pattern.endsWith(ONE_SEGMENT)) return pattern === path;
        const prefix = pattern.slice(0, -ONE_SEGMENT.length);
        const rest = path.slice(prefix.length);
        return path.startsWith(prefix) && rest.length > 0 && !rest.includes('/');
    });
}

// Routes whose response headers wait for an LLM provider or an external service.
const SLOW_ROUTES = new Set([
    '/doctor/analyze',
    '/doctor/chat',
    '/doctor/list_models',
    '/doctor/verify_key',
    '/doctor/feedback/submit',
]);

let warnedPlainFetch = false;

function routePath(route) {
    const text = String(route);
    const query = text.indexOf('?');
    return query === -1 ? text : text.slice(0, query);
}

/**
 * Copy of the caller's init. `fetchApi` mutates the headers object it is given on some host versions
 * (1.43, 1.61.21), so a shared or reused constant must never reach it.
 */
function prepareInit(route, init) {
    const options = { ...(init || {}) };
    if (options.headers) {
        options.headers = Object.fromEntries(new Headers(options.headers).entries());
    }
    const path = routePath(route);
    if (SLOW_ROUTES.has(path)) {
        options.timeoutMs = null;
    }
    const token = getAdminToken();
    // CRITICAL: the token goes to the guarded operations only, never into the URL or another route.
    if (SENDABLE_TOKEN.test(token) && isGuarded(String(options.method || 'GET').toUpperCase(), path)) {
        options.headers = { ...(options.headers || {}), [ADMIN_TOKEN_HEADER]: token };
    }
    return options;
}

/**
 * Fetch one of Doctor's backend routes through the host.
 *
 * @param {string} route - Root-relative backend route, for example `/doctor/statistics?time_range_days=30`.
 * @param {RequestInit} [init] - Passed through unchanged apart from a copied headers object;
 *   `signal` and streaming response bodies are untouched.
 * @returns {Promise<Response>}
 */
export async function doctorFetch(route, init) {
    const options = prepareInit(route, init);
    if (typeof api?.fetchApi === 'function') {
        return api.fetchApi(route, options);
    }
    if (typeof api?.apiURL === 'function') {
        return fetch(api.apiURL(route), options);
    }
    if (!warnedPlainFetch) {
        warnedPlainFetch = true;
        console.debug('[ComfyUI-Doctor] Host API unavailable; using a plain fetch for backend routes');
    }
    return fetch(route, options);
}
