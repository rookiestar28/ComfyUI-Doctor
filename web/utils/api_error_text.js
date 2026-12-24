/**
 * Text for a failed Doctor API reply or request.
 *
 * IMPORTANT: on most replies `error` is a machine code (`internal_error`, `validation_error`, ...) and
 * `message` is the sentence. Reading `error` first prints the bare code to the user.
 */
import { DESTINATION_NOT_ALLOWED, describeLlmError } from "./llm_error_text.js";

const DIAGNOSTICS_BUSY = "diagnostics_busy";
const DIAGNOSTICS_BUSY_FALLBACK = "A diagnostics run is already in progress. Try again in a moment.";

/** Sentence to show for a reply object: localized for known codes, else `message`, `error`, `fallback`. */
export function describeApiError(result, uiText, fallback = "") {
    const code = result?.error;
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
