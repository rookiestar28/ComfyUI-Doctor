/**
 * The admin token the user typed, held in the memory of this page only.
 *
 * CRITICAL: never write it to localStorage, sessionStorage, a cookie, a ComfyUI setting, a URL or a log. A reload
 * forgets it on purpose.
 *
 * IMPORTANT: only input by the user writes here. A field that is drawn is filled from the holder and never writes back,
 * or a freshly drawn empty field would erase the token.
 */
let token = '';

export function getAdminToken() {
    return token;
}

export function setAdminToken(value) {
    token = String(value ?? '').trim();
}

export function clearAdminToken() {
    token = '';
}
