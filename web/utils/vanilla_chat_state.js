/**
 * State of the vanilla (fallback) chat: history, the single in-flight request, Stop and Clear.
 *
 * Pure (no DOM, no host import) so the unit suite can pin it; DoctorUI only translates it to DOM.
 *
 * IMPORTANT: a request's epilogue runs after Stop and Clear too. Every request therefore carries a token,
 * and `finishRequest` ignores a superseded token, so a stream that ends after Clear can neither write
 * history nor end the busy state of the request that followed it.
 */
import { buildChatHistory } from './chat_history.js';

export function createVanillaChatState() {
    let history = [];
    let busy = false;
    let touched = false;
    let token = 0;
    let controller = null;
    let stoppedByUser = false;

    function abortInFlight() {
        if (controller) controller.abort();
        controller = null;
    }

    function reset() {
        abortInFlight();
        history = [];
        busy = false;
        touched = false;
        stoppedByUser = false;
        token += 1; // makes every earlier request inert
    }

    return {
        get history() { return history.map((m) => ({ ...m })); },
        get busy() { return busy; },

        /** Start a request with `userText` as the newest user turn; null while one is in flight. */
        beginRequest(userText) {
            if (busy) return null;
            token += 1;
            controller = new AbortController();
            busy = true;
            touched = true;
            stoppedByUser = false;
            history.push({ role: 'user', content: userText });
            return { token, signal: controller.signal, messages: buildChatHistory(history) };
        },

        /** End the request of `requestToken`; a non-empty reply becomes an assistant turn. */
        finishRequest(requestToken, assistantText) {
            if (requestToken !== token) return { applied: false, stoppedByUser: false };
            const stopped = stoppedByUser;
            busy = false;
            controller = null;
            stoppedByUser = false;
            if (typeof assistantText === 'string' && assistantText.length > 0) {
                history.push({ role: 'assistant', content: assistantText });
            }
            return { applied: true, stoppedByUser: stopped };
        },

        stop() {
            if (!busy || !controller) return false;
            stoppedByUser = true;
            controller.abort();
            return true;
        },

        clear: reset,
        reset,
        markTouched() { touched = true; },

        /** Blank and idle: nothing sent, nothing in flight, nothing shown since the last Clear. */
        isPristine() { return !busy && history.length === 0 && !touched; },
    };
}
