/**
 * Text for a failed Doctor API reply or request.
 *
 * IMPORTANT: on most replies `error` is a machine code (`internal_error`, `validation_error`, ...) and
 * `message` is the sentence. Reading `error` first prints the bare code to the user.
 */
import { DESTINATION_NOT_ALLOWED, describeLlmError } from "./llm_error_text.js";

const DIAGNOSTICS_BUSY = "diagnostics_busy";
const DIAGNOSTICS_BUSY_FALLBACK = "A diagnostics run is already in progress. Try again in a moment.";
const ADMIN_REFUSALS = {
    unauthorized: [
        "admin_token_required",
        "This server needs the admin token. Enter it in Settings, Advanced Key Store. If no token is set up, ask the server operator to set DOCTOR_ADMIN_TOKEN.",
    ],
    remote_admin_denied: [
        "admin_remote_denied",
        "This server does not allow administration from another computer.",
    ],
};

/** Whether the server refused the request because it needs admin authorization. */
export function isAdminRefusal(result) {
    return Object.hasOwn(ADMIN_REFUSALS, result?.error);
}

/** Sentence to show for a reply object: localized for known codes, else `message`, `error`, `fallback`. */
export function describeApiError(result, uiText, fallback = "") {
    const code = result?.error;
    if (isAdminRefusal(result)) {
        const [key, english] = ADMIN_REFUSALS[code];
        return uiText?.[key] || english;
    }
    if (code === DESTINATION_NOT_ALLOWED) {
        return describeLlmError(code, uiText);
    }
    if (code === DIAGNOSTICS_BUSY) {
        return uiText?.diagnostics_busy || DIAGNOSTICS_BUSY_FALLBACK;
    }
    return result?.message || code || fallback;
}

/**
 * Message for the Error thrown on a failed request. `destination_not_allowed` stays a code, because the
 * callers localize it where they show it.
 */
export function requestErrorMessage(body, fallback) {
    if (body?.error === DESTINATION_NOT_ALLOWED) {
        return body.error;
    }
    return body?.message || body?.error || fallback;
}

// IMPORTANT: the sidebar columns scroll. A message drawn under the last block, or away from the control that was
// clicked, can lie outside the visible part and look as if nothing happened. Call this for the user's own action
// only: a poll or a redraw must never move the view. `nearest` leaves a message that is already visible in place.
export function revealMessage(element) {
    element?.scrollIntoView?.({ block: 'nearest' });
}
