import { describe, expect, it } from 'vitest';
import {
    categoriesHtml, patternsHtml, resetRowHtml, resolutionHtml, statsHeaderHtml, statsTilesHtml,
} from '../../web/utils/doctor_stats_markup.js';

/**
 * The statistics rows that both renderers draw from data alone (class (a) of the plan: header, totals, resolution bar,
 * patterns, categories, reset row) are built here as escaped HTML strings; the island mounts them with
 * `dangerouslySetInnerHTML`, the fallback with `innerHTML`. Server free text (the health and plugin output) and every
 * row with state or handlers is NOT built here (class (b)); no builder receives it.
 *
 * Every data field of every builder is fed an attack payload and the result is read back with a small strict tokenizer
 * (the unit environment has no DOM): no element outside the fixed set, no event-handler or URL attribute, no inline
 * `style` attribute (bar geometry is carried by `data-value`, a validated number, and set through the CSSOM by the wire
 * step), quotes in values never break out, and the payload comes back as text. The interpolation allow-list of the
 * builder file is pinned in doctor_stats_markup_interpolation.test.js.
 */
const PAYLOAD = '"><img src=x onerror=window.__x=1>\'&';

const ALLOWED_TAGS = new Set(['section', 'header', 'div', 'span', 'button', 'h1', 'h3', 'p', 'svg', 'path', 'circle', 'rect', 'strong', 'ul', 'li']);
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

const attr = (parsed, selector) => parsed.elements.filter(selector);

describe('statsHeaderHtml', () => {
    const html = statsHeaderHtml({ title: PAYLOAD, updatedText: PAYLOAD, refreshLabel: PAYLOAD });
    const parsed = expectSafe(html);

    it('carries the title, the meta and a refresh action, with the payload as text only', () => {
        expect(parsed.text).toContain(PAYLOAD);
        expect(attr(parsed, (el) => el.tag === 'h1')).toHaveLength(1);
        expect(attr(parsed, (el) => el.attributes['data-action'] === 'refresh')).toHaveLength(1);
        expect(attr(parsed, (el) => el.attributes.id === 'doctor-stats-updated')).toHaveLength(1);
        expect(html).toContain('id="doctor-stats-header"');
    });

    it('omits the updated meta when there is no text yet (before the first successful load)', () => {
        expect(statsHeaderHtml({ title: 'Stats', updatedText: '', refreshLabel: 'Refresh' })).not.toContain('doctor-stats-updated');
    });
});

describe('statsTilesHtml', () => {
    const html = statsTilesHtml({ tiles: [{ id: PAYLOAD, label: PAYLOAD, value: PAYLOAD }, { id: 'stats-24h', label: PAYLOAD, value: 3 }] });
    const parsed = expectSafe(html);

    it('writes the value inside its tile next to the label and escapes the id', () => {
        expect(parsed.text).toContain(PAYLOAD);
        expect(attr(parsed, (el) => el.attributes.id === PAYLOAD)).toHaveLength(1);
        expect(statsTilesHtml({ tiles: [{ id: 'stats-total', label: 'Total', value: 42 }] })).toMatch(/<div class="doctor-nested[^"]*"[^>]*>\s*<span[^>]*>Total<\/span>\s*<span id="stats-total"[^>]*>42<\/span>/);
    });
});

describe('resolutionHtml', () => {
    const segments = [
        { name: 'resolved', count: 20, label: PAYLOAD, id: 'stats-resolved-count' },
        { name: 'unresolved', count: 18, label: PAYLOAD, id: 'stats-unresolved-count' },
        { name: 'ignored', count: 4, label: PAYLOAD, id: 'stats-ignored-count' },
    ];
    const html = resolutionHtml({ title: PAYLOAD, percent: 48, percentText: PAYLOAD, ariaLabel: PAYLOAD, segments });
    const parsed = expectSafe(html);

    it('draws three segments in order with a numeric data-value and the counts under their ids', () => {
        expect(attr(parsed, (el) => el.attributes['data-segment']).map((el) => el.attributes['data-segment'])).toEqual(['resolved', 'unresolved', 'ignored']);
        expect(attr(parsed, (el) => el.attributes['data-segment']).map((el) => el.attributes['data-value'])).toEqual(['20.00', '18.00', '4.00']);
        expect(parsed.text).toContain(PAYLOAD);
        expect(html).toContain('id="doctor-resolution-bar"');
        expect(html).toContain('id="doctor-resolution-percent"');
    });

    it('turns a hostile or non-finite number into a safe numeric text and clamps it', () => {
        const hostile = resolutionHtml({ title: 't', percent: PAYLOAD, percentText: '0%', ariaLabel: 'a', segments: [{ name: 'resolved', count: PAYLOAD, label: 'l', id: 'x' }, { name: PAYLOAD, count: Infinity, label: 'l', id: 'y' }] });
        const values = attr(expectSafe(hostile), (el) => el.attributes['data-value']).map((el) => el.attributes['data-value']);
        for (const value of values) expect(value).toMatch(/^\d+\.\d\d$/);
        // A segment name outside the fixed set is replaced, never written.
        expect(hostile).not.toContain('onerror');
        expect(attr(read(hostile), (el) => el.attributes['data-segment']).map((el) => el.attributes['data-segment']).every((name) => ['resolved', 'unresolved', 'ignored'].includes(name))).toBe(true);
    });
});

describe('patternsHtml', () => {
    const rows = [
        { rank: PAYLOAD, name: PAYLOAD, count: PAYLOAD, categoryLabel: PAYLOAD, categoryTone: PAYLOAD },
        { rank: 2, name: 'missing_module', count: 10, categoryLabel: '', categoryTone: '' },
    ];
    const html = patternsHtml({ title: PAYLOAD, emptyText: PAYLOAD, rows });
    const parsed = expectSafe(html);

    it('keeps the hooks the existing specs use, shows the chip only with a category, and escapes the payload', () => {
        expect(html).toContain('id="doctor-top-patterns"');
        expect(attr(parsed, (el) => /\bpattern-item\b/.test(el.attributes.class || ''))).toHaveLength(2);
        expect(attr(parsed, (el) => /\bpattern-name\b/.test(el.attributes.class || ''))).toHaveLength(2);
        expect(attr(parsed, (el) => /\bpattern-count\b/.test(el.attributes.class || ''))).toHaveLength(2);
        expect(attr(parsed, (el) => /\bdoctor-chip\b/.test(el.attributes.class || ''))).toHaveLength(1);
        expect(parsed.text).toContain(PAYLOAD);
    });

    it('replaces an unknown tone by the neutral one and shows the empty text for no rows', () => {
        expect(html).not.toMatch(/doctor-chip--[^"\s]*img/);
        const empty = patternsHtml({ title: 'Top', emptyText: 'No data yet', rows: [] });
        expect(empty).toContain('No data yet');
        expect(empty).not.toContain('pattern-item');
    });
});

describe('categoriesHtml', () => {
    const rows = [{ label: PAYLOAD, count: PAYLOAD, percent: PAYLOAD, tone: PAYLOAD }, { label: 'workflow', count: 12, percent: 29, tone: 'workflow' }];
    const html = categoriesHtml({ title: PAYLOAD, rows });
    const parsed = expectSafe(html);

    it('keeps the hooks, carries the percent as a validated data-value and escapes the payload', () => {
        expect(html).toContain('id="doctor-category-breakdown"');
        expect(attr(parsed, (el) => /\bcategory-bar\b/.test(el.attributes.class || ''))).toHaveLength(2);
        expect(attr(parsed, (el) => /\bbar-label\b/.test(el.attributes.class || ''))).toHaveLength(2);
        const fills = attr(parsed, (el) => /\bbar-fill\b/.test(el.attributes.class || ''));
        expect(fills.map((el) => el.attributes['data-value'])).toEqual(['0.00', '29.00']);
        expect(parsed.text).toContain(PAYLOAD);
    });

    it('draws a bar-fill colour only from a fixed tone set', () => {
        const tones = attr(parsed, (el) => /\bbar-fill\b/.test(el.attributes.class || '')).map((el) => (el.attributes.class.match(/doctor-stats-tone--([a-z]+)/) || [])[1]);
        expect(tones.every((tone) => ['memory', 'model', 'workflow', 'framework', 'generic'].includes(tone))).toBe(true);
    });
});

describe('resetRowHtml', () => {
    it('is the last-row structure: a note and one danger button with its id and action', () => {
        const html = resetRowHtml({ note: PAYLOAD, buttonLabel: PAYLOAD });
        const parsed = expectSafe(html);
        expect(html).toContain('id="doctor-stats-reset-row"');
        expect(attr(parsed, (el) => el.attributes.id === 'doctor-stats-reset-btn' && el.attributes['data-action'] === 'reset')).toHaveLength(1);
        expect(attr(parsed, (el) => el.tag === 'button')).toHaveLength(1);
        expect(parsed.text).toContain(PAYLOAD);
    });
});
