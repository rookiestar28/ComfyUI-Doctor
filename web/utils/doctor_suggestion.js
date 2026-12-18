/**
 * The built-in suggestion of an error record, as one plain string.
 *
 * Every surface that shows the suggestion (the chat card, in both renderers, and later the floating panel) uses
 * this one function. IMPORTANT: it strips the `💡 SUGGESTION: ` prefix and nothing else. The earlier inline
 * extraction kept only the last ". "-delimited fragment and appended a full stop, which dropped the first
 * sentences of a multi-sentence suggestion and doubled the stop of a Chinese one ("...程式。."). Do not
 * re-introduce a sentence split here.
 *
 * Returns text, never markup: callers escape it or assign it as a text node.
 */
const PREFIX = '\uD83D\uDCA1 SUGGESTION:';

export function suggestionText(raw) {
    if (typeof raw !== 'string') return '';
    let text = raw.trim();
    if (text.startsWith(PREFIX)) text = text.slice(PREFIX.length);
    return text.trim();
}
