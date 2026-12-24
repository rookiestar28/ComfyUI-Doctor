/**
 * The admin token the user typed, held in the memory of this page only.
 *
 * CRITICAL: never write it to localStorage, sessionStorage, a cookie, a ComfyUI setting, a URL or a log. A reload
 * forgets it on purpose.
 *
 * IMPORTANT: only input by the user writes here. A field that is drawn is filled from the holder and never writes back,
 * or a freshly drawn empty field would erase the token.
 *
 * IMPORTANT: the sidebar draws a tab once and then only hides it, so two token fields exist at the same time. Every
 * field watches the holder; filling one only when it is drawn leaves it stale, and an empty stale field cannot even be
 * used to clear the token, because clearing it raises no input event.
 */
let token = '';
const watchers = new Set();

function notify(committed) {
    for (const watcher of [...watchers]) watcher(token, committed);
}

export function getAdminToken() {
    return token;
}

export function setAdminToken(value) {
    token = String(value ?? '').trim();
    notify(false);
}

export function clearAdminToken() {
    setAdminToken('');
}

/** The user has finished changing the token (a field's `change` event). */
export function commitAdminToken() {
    notify(true);
}

/**
 * Call `watcher(token, committed)` on every change. `committed` is true once the user has finished typing.
 * Returns the function that stops watching.
 */
export function watchAdminToken(watcher) {
    watchers.add(watcher);
    return () => watchers.delete(watcher);
}

/** Tie a password field of the vanilla renderer to the holder, in both directions. */
export function bindAdminTokenField(input) {
    input.value = token;
    input.addEventListener('input', () => setAdminToken(input.value));
    input.addEventListener('change', () => commitAdminToken());
    const stop = watchAdminToken((value) => {
        if (!input.isConnected) {
            stop(); // the field was drawn again or removed
            return;
        }
        // Comparing the trimmed text keeps a space the user is still typing.
        if (input.value.trim() !== value) input.value = value;
    });
    return stop;
}
