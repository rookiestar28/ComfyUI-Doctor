import { describe, expect, it } from 'vitest';
import {
    aiHeaderInnerHtml, emptyStateInnerHtml, errorCardHtml, formatClock, preferredNodeId, privacyChipsHtml,
    providerSelectInnerHtml, summarizeError,
} from '../../web/utils/doctor_chat_markup.js';

/**
 * The shared chat builders return HTML strings that both renderers write with `innerHTML` /
 * `dangerouslySetInnerHTML`, so every data value in them is escaped by hand. These tests feed an attack
 * payload into every data field of every builder and read the result back with a small strict tokenizer (the unit
 * environment has no DOM): no element outside the fixed set, no event-handler or URL attribute, quotes in values
 * never break out, and the payload comes back as text. The interpolation allow-list of the builder file is pinned
 * in doctor_chat_markup_interpolation.test.js.
 */
const PAYLOAD = '"><img src=x onerror=window.__x=1>\'&';

const ALLOWED_TAGS = new Set([
    'section', 'header', 'aside', 'details', 'summary', 'div', 'span', 'button', 'select', 'option', 'svg', 'path', 'circle', 'rect',
]);
const FORBIDDEN_ATTRIBUTES = new Set(['href', 'src', 'srcdoc', 'style', 'formaction', 'xlink:href', 'action', 'data', 'srcset']);

function unescapeEntities(text) {
    return text.replace(/&(amp|lt|gt|quot|#39);/g, (_, name) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" })[name]);
}

/** Parse builder output strictly: anything that is not a well-formed tag with double-quoted attributes throws. */
function read(html) {
    const tag = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:\s+[a-zA-Z_:][\w:.-]*(?:="[^"<>]*")?)*)\s*(\/?)>/y;
    const attribute = /([a-zA-Z_:][\w:.-]*)(?:="([^"]*)")?/g;
    const elements = [];
    const text = [];
    let index = 0;
    while (index < html.length) {
        const next = html.indexOf('<', index);
        const chunk = html.slice(index, next === -1 ? html.length : next);
        expect(chunk, 'a raw > or < in text').not.toMatch(/[<>]/);
        if (chunk) text.push(unescapeEntities(chunk));
        if (next === -1) break;
        tag.lastIndex = next;
        const match = tag.exec(html);
        expect(match, `malformed tag near: ${html.slice(next, next + 60)}`).not.toBeNull();
        index = tag.lastIndex;
        if (match[1]) continue; // closing tag
        const attributes = {};
        for (const [, name, value] of match[3].matchAll(attribute)) attributes[name] = value === undefined ? '' : unescapeEntities(value);
        elements.push({ tag: match[2].toLowerCase(), attributes });
    }
    return { elements, text: text.join(' '), html };
}

function expectSafe(html) {
    const parsed = read(html);
    for (const { tag, attributes } of parsed.elements) {
        expect(ALLOWED_TAGS.has(tag), `element <${tag}>`).toBe(true);
        for (const name of Object.keys(attributes)) {
            expect(/^on/i.test(name), `attribute ${name}`).toBe(false);
            expect(FORBIDDEN_ATTRIBUTES.has(name.toLowerCase()), `attribute ${name}`).toBe(false);
        }
    }
    expect(html).not.toContain('<img');
    expect(html).not.toContain('<script');
    return parsed;
}

// Every ui string is the payload too, so the strings that come from the language table are covered as data.
const HOSTILE_TEXT = new Proxy({}, { get: () => PAYLOAD, has: () => true });

describe('errorCardHtml', () => {
    const record = {
        last_error: PAYLOAD,
        error_summary: PAYLOAD,
        execution_context: { validation_display_summary: PAYLOAD },
        node_context: { node_name: PAYLOAD, node_class: PAYLOAD, node_id: PAYLOAD, preferred_node_id: PAYLOAD, display_node: PAYLOAD, real_node_id: PAYLOAD },
        suggestion: `💡 SUGGESTION: ${PAYLOAD}`,
        category: PAYLOAD,
        timestamp: PAYLOAD,
    };

    it('shows every payload field as text and nothing as markup', () => {
        const parsed = expectSafe(errorCardHtml(record, HOSTILE_TEXT));
        expect(parsed.text).toContain(PAYLOAD);
        expect(parsed.elements.filter((el) => el.tag === 'button').length).toBe(2);
    });

    it('round-trips the node id through data-node exactly, whichever field carries it', () => {
        for (const field of ['preferred_node_id', 'display_node', 'node_id', 'real_node_id']) {
            const html = errorCardHtml({ last_error: 'x', node_context: { [field]: PAYLOAD } }, HOSTILE_TEXT);
            const parsed = expectSafe(html);
            const locate = parsed.elements.find((el) => el.attributes.id === 'doctor-chat-locate-btn');
            expect(locate?.attributes['data-node'], field).toBe(PAYLOAD);
            expect(parsed.text, field).toContain(PAYLOAD);
        }
        expect(preferredNodeId({ node_id: PAYLOAD })).toBe(PAYLOAD);
    });

    it('uses the other summary sources as text too', () => {
        for (const patch of [{ execution_context: undefined }, { execution_context: undefined, error_summary: undefined }]) {
            const parsed = expectSafe(errorCardHtml({ ...record, ...patch }, HOSTILE_TEXT));
            expect(parsed.text).toContain(PAYLOAD);
        }
    });

    it('draws nothing without an error and no Locate button without a node id', () => {
        expect(errorCardHtml(null, HOSTILE_TEXT)).toBe('');
        expect(errorCardHtml({ last_error: '' }, HOSTILE_TEXT)).toBe('');
        const parsed = expectSafe(errorCardHtml({ last_error: 'x', node_context: { node_name: 'N' } }, undefined));
        expect(parsed.elements.some((el) => el.attributes.id === 'doctor-chat-locate-btn')).toBe(false);
    });
});

describe('privacyChipsHtml', () => {
    it('escapes the mode string in the chip text and its title attribute', () => {
        const html = privacyChipsHtml({ privacy_mode: PAYLOAD, pii_found: true }, undefined);
        const parsed = expectSafe(html);
        expect(parsed.text).toContain(PAYLOAD);
        const chip = parsed.elements.find((el) => el.attributes.id === 'doctor-privacy-chip');
        expect(chip.attributes.title).toContain(PAYLOAD);
        expect(parsed.elements.find((el) => el.attributes.id === 'doctor-pii-chip').attributes.class).toContain('doctor-chip--warn');
    });

    it('treats the language table as data', () => {
        expectSafe(privacyChipsHtml({ privacy_mode: 'basic', pii_found: false }, HOSTILE_TEXT));
    });

    it('is empty without metadata', () => {
        expect(privacyChipsHtml(undefined, {})).toBe('');
        expect(privacyChipsHtml(null, {})).toBe('');
    });
});

describe('emptyStateInnerHtml and aiHeaderInnerHtml', () => {
    it('draw language strings and the time as text', () => {
        for (const kind of ['idle', 'cleared', 'start']) expect(expectSafe(emptyStateInnerHtml(HOSTILE_TEXT, kind)).text).toContain(PAYLOAD);
        for (const pending of [true, false]) {
            const parsed = expectSafe(aiHeaderInnerHtml(HOSTILE_TEXT, { time: PAYLOAD, pending }));
            expect(parsed.text).toContain(PAYLOAD);
        }
    });
});

describe('providerSelectInnerHtml', () => {
    it('escapes option values and labels and keeps the value attribute exact', () => {
        const html = providerSelectInnerHtml({ provider: PAYLOAD, options: [{ value: PAYLOAD, label: PAYLOAD }, { value: 'b', label: 'B' }] }, { disabled: true });
        const parsed = expectSafe(html);
        const option = parsed.elements.find((el) => el.tag === 'option');
        expect(option.attributes.value).toBe(PAYLOAD);
        expect('selected' in option.attributes).toBe(true);
        expect(parsed.text).toContain(PAYLOAD);
        expect('disabled' in parsed.elements.find((el) => el.tag === 'select').attributes).toBe(true);
    });

    it('handles an empty state', () => {
        expectSafe(providerSelectInnerHtml(undefined));
    });
});

describe('string helpers that feed the builders', () => {
    it('formatClock returns an empty string for anything that is not a date and never echoes its input', () => {
        for (const value of [undefined, null, '', 'not a date']) expect(formatClock(value)).toBe('');
        // The engine's legacy date parser accepts some odd strings; whatever it makes of them is a clock, not the input.
        expect(formatClock(PAYLOAD)).not.toMatch(/[<>"'&]/);
        expect(formatClock('2026-12-18T17:19:48')).not.toBe('');
    });

    it('summarizeError picks the error line and never throws on odd input', () => {
        expect(summarizeError('Traceback\nValueError: bad')).toBe('ValueError: bad');
        expect(summarizeError('')).toBe('');
        expect(summarizeError(PAYLOAD)).toBe(PAYLOAD);
    });
});
