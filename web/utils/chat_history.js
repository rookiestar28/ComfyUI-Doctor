/**
 * Conversation history of a chat request, shared by the Preact island and the vanilla fallback so the
 * two paths cannot drift.
 *
 * IMPORTANT: the chat route forwards history roles verbatim to the provider. Island-only bubbles
 * (error/system notices) and the pending placeholder must never be sent back as conversation history.
 */
export function buildChatHistory(messages, pendingId = null) {
    return messages
        .filter((m) => (pendingId === null || pendingId === undefined || m.id !== pendingId)
            && (m.role === 'user' || m.role === 'assistant')
            && typeof m.content === 'string')
        .map((m) => ({ role: m.role, content: m.content }));
}
