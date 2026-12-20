/**
 * Markup of the chat tab parts that both renderers draw (F22).
 *
 * The chat has two renderers, the Preact island and the vanilla fallback, and the redesign requires them to
 * draw the same structure (CH-09). The parts with the most structure (the privacy chips, the error card, the
 * empty state, the AI card header) are therefore built here, once, as escaped HTML strings, and each renderer
 * only mounts them: the island through `dangerouslySetInnerHTML`, the fallback through `innerHTML`. A change to
 * one of these parts cannot reach one renderer only.
 *
 * Pure and side-effect free at import time (no host import): every dynamic value goes through `escapeHtml`
 * or is a class name chosen from a fixed set here, and the callbacks the card needs (Analyze, Locate) are
 * passed in by the caller.
 */
import { iconSvg } from './doctor_icons.js';
import { t } from './i18n_fallback.js';
import { suggestionText } from './doctor_suggestion.js';
import { checkableNodeClass } from './workflow_ownership.js';

const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (char) => HTML_ESCAPES[char]);
}

const MODE_FALLBACK = Object.freeze({ basic: 'Basic', strict: 'Strict', none: 'None' });

/** The error line of a record: the last `SomethingError:` line, else the last meaningful line. */
export function summarizeError(lastError) {
    if (!lastError) return '';
    const lines = String(lastError).trim().split('\n');

    for (let i = lines.length - 1; i >= 0; i--) {
        const line = lines[i].trim();
        if (/^[A-Z][a-zA-Z0-9]*(?:Error|Exception|Warning|Interrupt):/.test(line)) {
            return line;
        }
    }

    for (let i = lines.length - 1; i >= 0; i--) {
        const line = lines[i].trim();
        if (line && !line.startsWith('Prompt executed') && !line.startsWith('+-')) {
            return line;
        }
    }

    return lines[lines.length - 1]?.trim() || '';
}

/** The id Locate acts on, in the order the diagnostics use (mirrors DoctorUI.getPreferredNodeId). */
export function preferredNodeId(nodeContext) {
    if (!nodeContext || typeof nodeContext !== 'object') return null;
    for (const candidate of [nodeContext.preferred_node_id, nodeContext.display_node, nodeContext.node_id, nodeContext.real_node_id]) {
        if (candidate !== null && candidate !== undefined && candidate !== '') return String(candidate);
    }
    return null;
}

/** The local wall-clock time of a timestamp, or '' when it is missing or not a date. */
export function formatClock(value) {
    if (value === null || value === undefined || value === '') return '';
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? '' : date.toLocaleTimeString();
}

function titleCase(word) {
    const text = String(word);
    return text ? text.charAt(0).toUpperCase() + text.slice(1) : text;
}

/**
 * One chip: an optional leading icon (by name, from the fixed icon table) and a text span that truncates with an
 * ellipsis. Every value is escaped here, so a caller can pass data without thinking about it.
 */
function chip({ id, tone, text, iconName = '' }) {
    const label = escapeHtml(text);
    const idAttribute = id ? ` id="${escapeHtml(id)}"` : '';
    const iconClass = iconName ? ' doctor-chat-chip--icon' : '';
    const iconMarkup = iconName ? iconSvg(iconName) : '';
    return `<span${idAttribute} class="doctor-chip doctor-chip--${escapeHtml(tone)}${iconClass}" title="${label}">${iconMarkup}<span class="doctor-chat-chip__text">${label}</span></span>`;
}

/**
 * The two chips of the privacy row: the privacy mode (neutral, with a lock) and the PII result (ok or warn).
 * '' when the analysis carries no sanitization metadata, so the row shows the provider switch alone.
 * An unknown mode string is shown as text (it is escaped here), never as markup (S34).
 */
export function privacyChipsHtml(metadata, uiText) {
    if (!metadata || typeof metadata !== 'object') return '';
    const mode = typeof metadata.privacy_mode === 'string' && metadata.privacy_mode ? metadata.privacy_mode : 'basic';
    const piiFound = metadata.pii_found === true;
    const modeLabel = t(uiText, 'sanitization_' + mode, Object.hasOwn(MODE_FALLBACK, mode) ? MODE_FALLBACK[mode] : mode);
    const privacyText = String(t(uiText, 'chat_privacy_chip', 'Privacy: {0}')).replace('{0}', () => String(modeLabel));
    const piiText = piiFound
        ? t(uiText, 'sanitization_pii_found', 'PII removed')
        : t(uiText, 'sanitization_pii_not_found', 'No PII detected');
    return chip({ id: 'doctor-privacy-chip', tone: 'neutral', text: privacyText, iconName: 'lock' })
        + chip({ id: 'doctor-pii-chip', tone: piiFound ? 'warn' : 'ok', text: piiText });
}

/**
 * Which empty state the message list shows: 'idle' without an error, otherwise 'cleared' after a confirmed Clear under that
 * error and 'start' while the error waits to be analyzed. Pure: the caller derives `hasError` and `cleared` from its state.
 * IMPORTANT: the state follows the error state. Drawing 'idle' ("No errors detected") while an error card is on screen
 * contradicts the card and the red status dot; the fallback renderer (`doctor_ui.js`) keeps its own three inline calls.
 */
export function chatEmptyStateKind({ hasError = false, cleared = false } = {}) {
    if (!hasError) return 'idle';
    return cleared ? 'cleared' : 'start';
}

/**
 * The inside of the empty-state block of the message list (the caller supplies `<div class="doctor-chat-empty">`):
 * an icon and one or two lines of text. `kind` is 'idle' (no error), 'cleared' (after Clear) or 'start' (an error
 * waits to be analyzed).
 */
export function emptyStateInnerHtml(uiText, kind = 'idle') {
    const lines = kind === 'idle'
        ? [t(uiText, 'no_errors_detected', 'No errors detected'), t(uiText, 'system_running_smoothly', 'System running smoothly')]
        : kind === 'cleared'
            ? [t(uiText, 'chat_cleared', 'Chat cleared')]
            : [t(uiText, 'click_to_start_debugging', 'Click "Analyze with AI" to start debugging')];
    const icon = iconSvg(kind === 'idle' ? 'check' : 'stethoscope', { size: 32 });
    const [first, second] = lines;
    return `${icon}<div class="doctor-chat-empty__title">${escapeHtml(first)}</div>${second ? `<div class="doctor-chat-empty__hint">${escapeHtml(second)}</div>` : ''}`;
}

/**
 * The inside of an AI answer card's header (the caller supplies `<header class="doctor-chat-card__head">`): the
 * stethoscope, the label and, at the right, the time of the answer or, while the answer is pending, the info
 * chip. IMPORTANT: the header sits OUTSIDE the `.doctor-chat-message` body, because the island replaces the
 * body's content on every render.
 */
export function aiHeaderInnerHtml(uiText, { time = '', pending = false } = {}) {
    const end = pending
        ? `<span class="doctor-chip doctor-chip--info">${escapeHtml(t(uiText, 'thinking', 'Thinking...'))}</span>`
        : (time ? `<span class="doctor-chat-card__meta">${escapeHtml(time)}</span>` : '');
    return `${iconSvg('stethoscope', { size: 16, className: 'doctor-chat-ai__icon' })}<span class="doctor-chat-card__label">${escapeHtml(t(uiText, 'ai_analysis_header', 'AI Analysis'))}</span>${end}`;
}

/**
 * The inside of the provider switch box of the privacy row (the caller supplies `<span class="doctor-chat-select">`):
 * the native select face and its chevron. `state` is `getProviderQuickSwitchState()`.
 */
export function providerSelectInnerHtml(state, { disabled = false } = {}) {
    const options = (state?.options || []).map((provider) => {
        const selected = provider.value === state?.provider ? ' selected' : '';
        return `<option value="${escapeHtml(provider.value)}"${selected}>${escapeHtml(provider.label)}</option>`;
    }).join('');
    return `<select id="doctor-provider-quick-switch" class="doctor-select" aria-label="AI provider quick switch"${disabled ? ' disabled' : ''}>${options}</select>`
        + `<span class="doctor-chat-select__icon" aria-hidden="true">${iconSvg('chevronDown', { className: 'doctor-select__chevron doctor-chat-select__chevron' })}</span>`;
}

/** The inner HTML of `#doctor-error-context` for one error record, or '' when there is no error. */
export function errorCardHtml(record, uiText) {
    if (!record || !record.last_error) return '';
    const nodeContext = record.node_context || {};
    const nodeId = preferredNodeId(nodeContext);
    const summary = record.execution_context?.validation_display_summary
        || record.error_summary
        || summarizeError(record.last_error);
    const suggestion = suggestionText(record.suggestion);
    const time = formatClock(record.timestamp);
    const meta = [nodeId ? t(uiText, 'node_label', 'Node') + ' #' + nodeId : '', time].filter(Boolean).join(' \u00B7 ');
    const title = nodeContext.node_name || nodeContext.node_class || t(uiText, 'unknown_error', 'Unknown Error');
    const category = typeof record.category === 'string' && record.category
        ? t(uiText, 'category_' + record.category, titleCase(record.category))
        : '';
    const fullError = String(record.last_error).trim();

    const head = `<header class="doctor-chat-card__head">`
        + `<span class="doctor-chip doctor-chip--error">${escapeHtml(t(uiText, 'error_label', 'Error'))}</span>`
        + (meta ? `<span class="doctor-chat-card__meta">${escapeHtml(meta)}</span>` : '')
        + (category ? `<span class="doctor-chat-card__category">${escapeHtml(category)}</span>` : '')
        + `</header>`;
    const suggestionBox = suggestion
        ? `<aside class="doctor-chat-suggestion doctor-nested">${iconSvg('lightbulb', { size: 18, className: 'doctor-chat-suggestion__icon' })}`
            + `<div class="doctor-chat-suggestion__body"><span class="doctor-chat-suggestion__label">${escapeHtml(t(uiText, 'chat_builtin_suggestion', 'Built-in suggestion:'))}</span> ${escapeHtml(suggestion)}</div></aside>`
        : '';
    const disclosure = `<details class="doctor-chat-card__full"><summary class="doctor-disclosure">`
        + `${iconSvg('chevronRight', { size: 12, className: 'doctor-disclosure__chevron' })}`
        + `<span>${escapeHtml(t(uiText, 'show_full_error', 'Show full error details'))}</span></summary>`
        + `<div class="doctor-chat-card__full-text">${escapeHtml(fullError)}</div></details>`;
    const locate = nodeId
        ? `<button type="button" id="doctor-chat-locate-btn" class="doctor-btn" data-node="${escapeHtml(nodeId)}">${iconSvg('locate', { size: 16 })}<span class="doctor-chat-btn__label">${escapeHtml(t(uiText, 'locate_node_btn', 'Locate Node on Canvas'))}</span></button>`
        : '';
    const analyze = `<button type="button" id="doctor-analyze-btn" class="doctor-btn doctor-btn--primary">${iconSvg('sparkle', { size: 16 })}<span class="doctor-chat-btn__label">${escapeHtml(t(uiText, 'analyze_with_ai', 'Analyze with AI'))}</span></button>`;

    // IMPORTANT (sidebar.spec.js:1170): the first two `div`s of the card are the node title and the error
    // well, in that order; every other block before them is a header, aside or details element.
    return `<section class="doctor-card doctor-chat-error">${head}`
        + `<div class="doctor-chat-card__title">${escapeHtml(title)}</div>`
        + `<div class="doctor-chat-card__error">${escapeHtml(summary)}</div>`
        + suggestionBox + disclosure
        + `<div class="doctor-btn-row${locate ? '' : ' doctor-btn-row--end'}">${locate}${analyze}</div>`
        + `<div id="doctor-chat-locate-notice" class="doctor-chat-notice" role="status" hidden></div></section>`;
}

/**
 * Attach the behavior of the card built by `errorCardHtml` to `root` (the `#doctor-error-context` element).
 * `onAnalyze()` starts the analysis; `locate(nodeId, context)` is the host's locate call (R88: the context
 * carries the error's workflow ownership and the failing node's class, and `onRefused` receives the refusal).
 * A refusal is shown as text in the status notice (never as markup).
 */
export function wireErrorCard(root, record, { uiText, onAnalyze, locate }) {
    if (!root || !record) return;
    const analyzeButton = root.querySelector('#doctor-analyze-btn');
    if (analyzeButton) analyzeButton.onclick = () => onAnalyze?.();

    const locateButton = root.querySelector('#doctor-chat-locate-btn');
    const notice = root.querySelector('#doctor-chat-locate-notice');
    if (!locateButton) return;
    const ownership = record.workflow_ownership || null;
    const nodeContext = record.node_context || null;
    locateButton.onclick = () => {
        const nodeId = locateButton.getAttribute('data-node');
        if (notice) {
            notice.textContent = '';
            notice.hidden = true;
        }
        // `node_class` only, and only for the failing node itself (C-88-5), decided at click time.
        locate?.(nodeId, {
            ownership,
            nodeClass: checkableNodeClass(nodeContext, nodeId),
            onRefused: (status) => {
                if (!notice) return;
                notice.textContent = status === 'other_workflow'
                    ? t(uiText, 'locate_error_other_workflow', 'This error came from a different workflow than the one open now')
                    : t(uiText, 'locate_error_class_mismatch', 'The node with this ID is not the node that failed');
                notice.hidden = false;
            },
        });
    };
}
