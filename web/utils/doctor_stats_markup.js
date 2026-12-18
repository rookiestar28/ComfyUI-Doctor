/**
 * Markup of the statistics tab rows that both renderers draw from data alone (F23).
 *
 * The statistics tab has two renderers, the Preact island and the vanilla fallback, and the redesign requires them to
 * draw the same rows. The rows that depend only on data (the header, the two totals, the resolution bar, the patterns,
 * the categories and the reset row) are therefore built here, once, as escaped HTML strings; the island mounts a row
 * with `dangerouslySetInnerHTML` (see `splitStatsBlock`), the fallback with `innerHTML`.
 *
 * IMPORTANT: every data value goes through `escapeHtml` and sits in text or a double-quoted attribute, and every class
 * name comes from a fixed set in this file. A number that reaches an attribute is first turned into validated
 * numeric text (`decimalText`). Nothing here carries a handler, an inline `style` or a transient state: handlers are
 * delegated on the wrapper through `data-action`, busy state is set on the element after the string is mounted, and
 * bar geometry is the number in `data-value` that the wire step copies into one CSS custom property. Server free text
 * (the health and plugin output) is NEVER given to a builder; it stays a text node.
 *
 * Pure and side-effect free at import time. No DOM access.
 */
import { iconSvg } from './doctor_icons.js';
import { escapeHtml } from './doctor_chat_markup.js';
import { toSafeCount } from './stats_logic.js';

const SEGMENT_NAMES = Object.freeze(['resolved', 'unresolved', 'ignored']);
const TONE_NAMES = Object.freeze(['memory', 'model', 'workflow', 'framework', 'generic']);
const MAX_VALUE = Number.MAX_SAFE_INTEGER;

/** A number as fixed two-decimal text, from any input: a non-finite or negative value is 0, a large one is capped. */
function decimalText(value, max = 100) {
    const number = Number(value);
    const safe = Number.isFinite(number) ? Math.min(Math.max(number, 0), max) : 0;
    return safe.toFixed(2);
}

/** A whole percentage as text (hostile input is 0). */
function percentLabel(value) {
    const number = Number(value);
    return String(Number.isFinite(number) ? Math.round(Math.min(Math.max(number, 0), 100)) : 0);
}

/** The category id the API uses to the colour-token name used by the stylesheet. */
export function toneOfCategory(category) {
    if (category === 'memory') return 'memory';
    if (category === 'model_loading') return 'model';
    if (category === 'workflow') return 'workflow';
    if (category === 'framework') return 'framework';
    return 'generic';
}

const pickTone = (tone) => (TONE_NAMES.includes(tone) ? tone : 'generic');

/** Header row: the title, the last-updated meta (only after a successful load) and the refresh action. */
export function statsHeaderHtml({ title, updatedText, refreshLabel }) {
    const updated = updatedText
        ? `<span id="doctor-stats-updated" class="doctor-stats-meta">${escapeHtml(updatedText)}</span>`
        : '';
    return `<div id="doctor-stats-header" class="doctor-stats-header">`
        + `<h1 id="doctor-statistics-panel" class="doctor-stats-title">${escapeHtml(title)}</h1>`
        + `${updated}`
        + `<span class="doctor-stats-spacer"></span>`
        + `<button type="button" class="doctor-btn" data-action="refresh">${iconSvg('refresh')}<span>${escapeHtml(refreshLabel)}</span></button>`
        + `</div>`;
}

/** The two total tiles (label first, then the number, as the board draws them). */
export function statsTilesHtml({ tiles }) {
    const items = (tiles || []).map((tile) => `<div class="doctor-nested doctor-stats-tile">`
        + `<span class="doctor-stats-meta">${escapeHtml(tile.label)}</span>`
        + `<span id="${escapeHtml(tile.id)}" class="doctor-stats-metric">${escapeHtml(tile.value)}</span>`
        + `</div>`).join('');
    return `<div class="doctor-stats-tiles">${items}</div>`;
}

/** The resolution rate: the percent, the stacked bar (island only) and the legend with the three counts. */
export function resolutionHtml({ title, percentText, ariaLabel, segments }) {
    const bars = (segments || []).map((segment) => {
        const name = escapeHtml(SEGMENT_NAMES.includes(segment.name) ? segment.name : 'ignored');
        const value = escapeHtml(decimalText(segment.count, MAX_VALUE));
        const empty = Number(decimalText(segment.count, MAX_VALUE)) === 0 ? ' hidden' : '';
        return `<span class="doctor-stats-segment doctor-stats-segment--${name}" data-segment="${name}" data-value="${value}"${empty}></span>`;
    }).join('');
    const legend = (segments || []).map((segment) => {
        const name = escapeHtml(SEGMENT_NAMES.includes(segment.name) ? segment.name : 'ignored');
        return `<span class="doctor-stats-legend__item">`
            + `<span class="doctor-stats-dot doctor-stats-dot--${name}"></span>`
            + `${escapeHtml(segment.label)} <strong id="${escapeHtml(segment.id)}" class="doctor-stats-count">${escapeHtml(toSafeCount(segment.count))}</strong>`
            + `</span>`;
    }).join('');
    return `<div class="doctor-stats-resolution">`
        + `<div class="doctor-stats-rate"><span class="doctor-stats-label">${escapeHtml(title)}</span>`
        + `<span class="doctor-stats-spacer"></span>`
        + `<span id="doctor-resolution-percent" class="doctor-stats-percent">${escapeHtml(percentText)}</span></div>`
        + `<div id="doctor-resolution-bar" class="doctor-stats-bar" role="img" aria-label="${escapeHtml(ariaLabel)}">${bars}</div>`
        + `<div class="doctor-stats-legend">${legend}</div>`
        + `</div>`;
}

/**
 * The top patterns card. `#doctor-stats-content` is the rows wrapper: it is a compatibility hook for the unchanged
 * statistics specs (see the guard comment in the renderers) and must stay inside this card.
 */
export function patternsHtml({ title, emptyText, rows }) {
    const list = (rows || []).map((row) => {
        const tone = escapeHtml(pickTone(row.categoryTone));
        const chip = row.categoryLabel
            ? `<span class="doctor-chip doctor-chip--neutral doctor-stats-chip doctor-stats-chip--${tone}">${escapeHtml(row.categoryLabel)}</span>`
            : '';
        return `<div class="pattern-item">`
            + `<span class="doctor-stats-rank">${escapeHtml(row.rank)}</span>`
            + `<span class="pattern-name">${escapeHtml(row.name)}</span>`
            + `${chip}`
            + `<span class="pattern-count">${escapeHtml(row.count)}</span>`
            + `</div>`;
    }).join('');
    const body = (rows || []).length > 0
        ? list
        : `<div class="doctor-stats-empty">${escapeHtml(emptyText)}</div>`;
    return `<div id="doctor-top-patterns" class="doctor-card doctor-stats-patterns">`
        + `<h3 class="doctor-stats-card-title">${escapeHtml(title)}</h3>`
        + `<div id="doctor-stats-content" class="doctor-stats-list">${body}</div>`
        + `</div>`;
}

/** The categories card: a name, a 6 px track whose fill follows `data-value`, and the count. */
export function categoriesHtml({ title, rows }) {
    const list = (rows || []).map((row) => {
        const tone = escapeHtml(pickTone(row.tone));
        const value = escapeHtml(decimalText(row.percent));
        const described = `${escapeHtml(row.count)} (${escapeHtml(percentLabel(row.percent))}%)`;
        return `<div class="category-bar">`
            + `<span class="bar-label">${escapeHtml(row.label)}<span class="doctor-sr-only"> ${described}</span></span>`
            + `<span class="bar-track"><span class="bar-fill doctor-stats-tone--${tone}" data-value="${value}"></span></span>`
            + `<span class="doctor-stats-count-cell" aria-hidden="true">${escapeHtml(row.count)}</span>`
            + `</div>`;
    }).join('');
    return `<div id="doctor-category-breakdown" class="doctor-card">`
        + `<h3 class="doctor-stats-card-title">${escapeHtml(title)}</h3>`
        + `<div class="doctor-stats-categories">${list}</div>`
        + `</div>`;
}

/** The last row: a warning note and the one danger button. */
export function resetRowHtml({ note, buttonLabel }) {
    return `<div id="doctor-stats-reset-row" class="doctor-stats-reset-row">`
        + `<p class="doctor-stats-meta">${escapeHtml(note)}</p>`
        + `<button id="doctor-stats-reset-btn" type="button" class="doctor-btn doctor-btn--danger" data-action="reset">`
        + `${iconSvg('trash')}<span>${escapeHtml(buttonLabel)}</span></button>`
        + `</div>`;
}

/**
 * Split a builder string into the element it opens and its inner HTML, so that the island can render the element
 * itself (with a ref and a handler) and fill only its inside. Only the roots built above are accepted: one element
 * with an optional `id` and a `class`, both fixed text from this file.
 */
export function splitStatsBlock(markup) {
    const match = /^<([a-z0-9]+)((?:\s+(?:id|class)="[^"<>]*")*)>([\s\S]*)<\/\1>$/.exec(String(markup));
    if (!match) return { tag: 'div', id: '', className: '', inner: '' };
    const id = /\sid="([^"]*)"/.exec(match[2]);
    const className = /\sclass="([^"]*)"/.exec(match[2]);
    return { tag: match[1], id: id ? id[1] : '', className: className ? className[1] : '', inner: match[3] };
}

/** A count from a response as a whole number (re-exported so both renderers coerce the same way). */
export const safeCount = toSafeCount;
