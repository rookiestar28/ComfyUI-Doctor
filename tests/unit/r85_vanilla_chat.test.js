/**
 * R85 pins: the vanilla fallback chat has the island's conversation contract.
 *
 * History filtering is shared with the island (web/utils/chat_history.js); the vanilla state machine
 * (web/utils/vanilla_chat_state.js) owns history, the single in-flight request, Stop, Clear and the
 * "blank and idle" test that decides whether a late island may take the container over. The browser
 * behavior is tests/e2e/specs/vanilla-chat.spec.js.
 */
import { describe, expect, test } from "vitest";
import { buildChatHistory } from "../../web/utils/chat_history.js";
import { createVanillaChatState } from "../../web/utils/vanilla_chat_state.js";

describe("buildChatHistory (shared with the island)", () => {
    test("keeps only user and assistant turns with string content, as role and content", () => {
        const messages = [
            { id: "1", role: "user", content: "q1", timestamp: 1 },
            { id: "2", role: "assistant", content: "a1", fixContext: { nodeIds: ["5"] } },
            { id: "3", role: "system", content: "Analyzing error" },
            { id: "4", role: "error", content: "Chat error: boom" },
            { id: "5", role: "assistant", content: 42 },
            { id: "6", role: "assistant", content: "..." },
        ];
        expect(buildChatHistory(messages, "6")).toEqual([
            { role: "user", content: "q1" },
            { role: "assistant", content: "a1" },
        ]);
    });

    test("without a pending id nothing is dropped for lacking an id", () => {
        expect(buildChatHistory([{ role: "user", content: "x" }])).toEqual([{ role: "user", content: "x" }]);
        expect(buildChatHistory([{ role: "user", content: "x" }], null)).toEqual([{ role: "user", content: "x" }]);
    });
});

describe("vanilla chat state", () => {
    test("R85-T1: the second request carries the first question and answer, in order", () => {
        const state = createVanillaChatState();
        const first = state.beginRequest("first question");
        expect(first.messages).toEqual([{ role: "user", content: "first question" }]);
        state.finishRequest(first.token, "first answer");
        const second = state.beginRequest("why?");
        expect(second.messages).toEqual([
            { role: "user", content: "first question" },
            { role: "assistant", content: "first answer" },
            { role: "user", content: "why?" },
        ]);
    });

    test("R85-T1: an Analyze prompt (a user turn without a bubble) is part of the history", () => {
        const state = createVanillaChatState();
        const analyze = state.beginRequest("Analyze this error and provide debugging suggestions");
        state.finishRequest(analyze.token, "It is the seed.");
        expect(state.beginRequest("why?").messages.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
    });

    test("R85-T1: a request that ends without content adds no assistant turn", () => {
        const state = createVanillaChatState();
        const first = state.beginRequest("q");
        state.finishRequest(first.token, "");
        expect(state.beginRequest("again").messages).toEqual([
            { role: "user", content: "q" },
            { role: "user", content: "again" },
        ]);
    });

    test("R85-T2: Stop aborts the signal; partial content is kept and the stop is reported", () => {
        const state = createVanillaChatState();
        const request = state.beginRequest("q");
        expect(request.signal.aborted).toBe(false);
        expect(state.stop()).toBe(true);
        expect(request.signal.aborted).toBe(true);
        expect(state.busy).toBe(true); // the request epilogue ends it
        expect(state.finishRequest(request.token, "partial")).toEqual({ applied: true, stoppedByUser: true });
        expect(state.busy).toBe(false);
        expect(state.beginRequest("next").messages[1]).toEqual({ role: "assistant", content: "partial" });
    });

    test("R85-T2: Stop with nothing in flight does nothing", () => {
        const state = createVanillaChatState();
        expect(state.stop()).toBe(false);
        const request = state.beginRequest("q");
        state.finishRequest(request.token, "a");
        expect(state.stop()).toBe(false);
    });

    test("R85-T3: a second request is refused while one is in flight and changes nothing", () => {
        const state = createVanillaChatState();
        const first = state.beginRequest("q1");
        expect(state.beginRequest("q2")).toBeNull();
        expect(state.busy).toBe(true);
        state.finishRequest(first.token, "a1");
        expect(state.beginRequest("q3").messages).toEqual([
            { role: "user", content: "q1" },
            { role: "assistant", content: "a1" },
            { role: "user", content: "q3" },
        ]);
    });

    test("R85-T4: Clear empties the history, aborts, and makes the old request inert", () => {
        const state = createVanillaChatState();
        const stale = state.beginRequest("q1");
        state.clear();
        expect(stale.signal.aborted).toBe(true);
        expect(state.busy).toBe(false);
        expect(state.finishRequest(stale.token, "late answer")).toEqual({ applied: false, stoppedByUser: false });
        const next = state.beginRequest("fresh");
        expect(next.messages).toEqual([{ role: "user", content: "fresh" }]);
        // The stale epilogue must not end the new request either.
        state.finishRequest(stale.token, "later still");
        expect(state.busy).toBe(true);
    });

    test("R85-T5: pristine means no history, nothing in flight and nothing touched since Clear", () => {
        const state = createVanillaChatState();
        expect(state.isPristine()).toBe(true);
        state.markTouched();
        expect(state.isPristine()).toBe(false);
        state.clear();
        expect(state.isPristine()).toBe(true);
        const request = state.beginRequest("q");
        expect(state.isPristine()).toBe(false);
        state.finishRequest(request.token, "a");
        expect(state.isPristine()).toBe(false);
        state.reset();
        expect(state.isPristine()).toBe(true);
    });

    test("R85-T6: reset aborts and forgets everything", () => {
        const state = createVanillaChatState();
        const request = state.beginRequest("q");
        state.reset();
        expect(request.signal.aborted).toBe(true);
        expect(state.history).toEqual([]);
        expect(state.busy).toBe(false);
        expect(state.beginRequest("q2").messages).toEqual([{ role: "user", content: "q2" }]);
    });

    test("the exposed history is a copy", () => {
        const state = createVanillaChatState();
        state.beginRequest("q");
        state.history.push({ role: "user", content: "injected" });
        expect(state.history).toEqual([{ role: "user", content: "q" }]);
    });
});
