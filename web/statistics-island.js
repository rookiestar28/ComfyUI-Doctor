/**
 * Preact component for ComfyUI-Doctor Statistics Dashboard.
 * Visualizes error trends, patterns, and resolution rates.
 * Replaces vanilla JS rendering in doctor_ui.js.
 *
 * F23 restyle: the tab is one column (`#doctor-stats-column`) of blocks drawn with the design primitives
 * (web/doctor_theme.css, below the surface scope). The rows that depend only on data (header, totals, resolution bar, patterns,
 * categories, reset row) are escaped HTML strings from web/utils/doctor_stats_markup.js, shared with the vanilla
 * fallback and mounted through `RawBlock`; the rows with their own state (mark-as actions, diagnostics, trust and
 * health, telemetry, community feedback) are components. Nothing here carries an inline style.
 */

import { loadPreact, isPreactEnabled } from './preact-loader.js';
import { DoctorAPI } from './doctor_api.js';
import { doctorFetch } from './utils/doctor_http.js';
import { judgeSanitizerUrl } from './doctor_rendering.js';
// 5C.2: Use selectors for UI text
import { getUIText, getWorkflowContext } from './doctor_selectors.js';
import { setState } from './doctor_actions.js';
// R5: Error Boundaries
import { createErrorBoundaryAsync } from './ErrorBoundary.js';
// T14: Utils
import { toSafeCount } from './utils/stats_logic.js';
import { t } from './utils/i18n_fallback.js';
import { getComfyRootGraph, getDoctorSetting, isDoctorErrorBoundariesEnabled } from './comfyui_frontend_compat.js';
import { getDominantIntents, hasNoMatchedIntent } from './utils/intent_logic.js';
import { formatHealthSummary } from './utils/health_summary.js';
import { describeApiError, revealMessage } from './utils/api_error_text.js';
import { commitAdminToken, getAdminToken, setAdminToken as holdAdminToken, watchAdminToken } from './utils/doctor_admin_token.js';
import { iconSvg } from './utils/doctor_icons.js';
import { buildStatsBlocks, formatClock } from './utils/doctor_stats_blocks.js';
import { splitStatsBlock } from './utils/doctor_stats_markup.js';
import { applyDoctorValues, captureFocusAction, restoreFocusAction, setBusy } from './utils/doctor_stats_dom.js';

let preactModules = null;
let islandMounted = false;
let currentContainer = null;

// =========================================================
// R5: ERROR BOUNDARIES FEATURE FLAG
// =========================================================

/**
 * Check if Error Boundaries feature is enabled.
 * Must match the check in doctor.js.
 */
function isErrorBoundariesEnabled() {
    return isDoctorErrorBoundariesEnabled(window.app);
}

// =========================================================
// HELPERS
// =========================================================

// T14: formatPatternName moved to utils/stats_logic.js

function escapeRegexLiteral(text) {
    return String(text || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function deriveSuggestionText(ctx) {
    const raw = ctx?.suggestion;
    if (!raw) return '';
    if (typeof raw === 'string') return raw;
    if (typeof raw === 'object') {
        return raw.message || raw.summary || raw.actions?.join?.('\n') || '';
    }
    return '';
}

function buildFeedbackSeed({ stats }) {
    const ctx = getWorkflowContext() || {};
    const summary = (ctx.error_summary || ctx.last_error || ctx.error || '').trim();
    const seedLine = (summary.split('\n').find(Boolean) || 'RuntimeError').slice(0, 180);
    const topPatternId = stats?.top_patterns?.[0]?.pattern_id || 'community_user_feedback';
    return {
        patternId: String(topPatternId).toLowerCase().replace(/[^a-z0-9_.-]/g, '_').slice(0, 120) || 'community_user_feedback',
        regex: escapeRegexLiteral(seedLine),
        category: stats?.top_patterns?.[0]?.category || 'generic',
        priority: 60,
        suggestion: deriveSuggestionText(ctx),
        errorContext: ctx,
    };
}

/** A finding's evidence entry as one line of text (a string, or the `{kind, value}` object the report holds). */
function evidenceText(entry) {
    if (entry == null) return '';
    if (typeof entry === 'string') return entry;
    if (typeof entry === 'object') {
        const raw = entry.value ?? entry.explain ?? entry.signal_id ?? '';
        const value = typeof raw === 'object' ? JSON.stringify(raw) : String(raw);
        return entry.kind ? `${entry.kind}: ${value}` : value;
    }
    return String(entry);
}

function recommendationText(entry) {
    if (typeof entry === 'string') return entry;
    return entry && typeof entry === 'object' ? String(entry.text || entry.message || '') : '';
}

const SEVERITY_TONE = Object.freeze({ critical: 'error', warning: 'warn', info: 'info' });
const TRUST_TONE = Object.freeze({ trusted: 'ok', unsigned: 'warn', untrusted: 'error', blocked: 'error' });

function healthBand(score) {
    if (score >= 80) return 'ok';
    if (score >= 50) return 'warn';
    return 'error';
}

// =========================================================
// COMPONENTS
// =========================================================

function Icon({ name, tone }) {
    const { html } = preactModules;
    const className = tone ? `doctor-stats-icon doctor-stats-icon--${tone}` : 'doctor-stats-icon';
    return html`<span class=${className} dangerouslySetInnerHTML=${{ __html: iconSvg(name) }}></span>`;
}

/**
 * Mounts one builder string (web/utils/doctor_stats_markup.js) as an element of the column.
 *
 * IMPORTANT (focus and geometry): the element itself is rendered by Preact and only its inside is the string, so a changed
 * string re-creates the controls inside it. Three things are then redone: the bar geometry (`applyDoctorValues`), the
 * busy state, and keyboard focus. Focus is read in the render phase, BEFORE Preact sets the new inside, and only when the
 * string is about to change and focus is inside this block; it is restored in the layout effect after the set. A set that
 * leaves the string alone, or that happens while focus is elsewhere, never moves focus. Handlers are delegated through a
 * fixed table (`actions`), never built from the string, and a busy control is `aria-disabled` (not `disabled`, which would
 * drop its focus).
 */
function RawBlock({ markup, actions, busy }) {
    const { html, useRef, useLayoutEffect } = preactModules;
    const ref = useRef(null);
    const committed = useRef(markup);
    const pendingFocus = useRef('');
    if (markup !== committed.current) {
        pendingFocus.current = captureFocusAction(ref.current);
    }

    useLayoutEffect(() => {
        const element = ref.current;
        if (!element) return;
        applyDoctorValues(element);
        if (pendingFocus.current) restoreFocusAction(element, pendingFocus.current);
        pendingFocus.current = '';
        committed.current = markup;
    }, [markup]);

    const busyKey = (busy || []).join(',');
    useLayoutEffect(() => {
        const element = ref.current;
        if (!element) return;
        const known = [...element.querySelectorAll('[data-action]')].map((control) => control.dataset.action);
        setBusy(element, known, false);
        setBusy(element, busy || [], true);
    }, [markup, busyKey]);

    const handleClick = (event) => {
        const element = ref.current;
        const control = event.target && event.target.closest ? event.target.closest('[data-action]') : null;
        if (!element || !control || !element.contains(control)) return;
        if (control.getAttribute('aria-disabled') === 'true') return;
        const name = control.dataset.action;
        if (actions && Object.hasOwn(actions, name)) actions[name]();
    };

    const parts = splitStatsBlock(markup);
    return html`<${parts.tag} ref=${ref} id=${parts.id || undefined} class=${parts.className || undefined} onClick=${handleClick} dangerouslySetInnerHTML=${{ __html: parts.inner }} />`;
}

/**
 * F15: Resolution Actions Component
 * Allows users to mark the latest error as resolved/unresolved/ignored.
 */
/** The detail of the latest-error meta: 「name · 節點 #id」 for an error with a node, the clock time otherwise. */
function latestErrorText(packed, uiText) {
    const [name, id, clock] = String(packed).split('\u0001');
    if (!name && !id) return clock;
    const ref = id ? (uiText?.stats_node_ref || 'Node #{0}').replace('{0}', id) : '';
    return [name, ref].filter(Boolean).join(' \u00b7 ');
}

function ResolutionActions({ uiText, onStatusUpdate }) {
    const { html, useState, useEffect, useRef } = preactModules;

    const [timestamp, setTimestamp] = useState(null);
    const [currentStatus, setCurrentStatus] = useState(null);
    const [updating, setUpdating] = useState(false);
    const [message, setMessage] = useState(null);
    const messageRef = useRef(null);
    // Only a click sets this state: a refusal is brought into view.
    useEffect(() => {
        if (message?.type === 'error') revealMessage(messageRef.current);
    }, [message]);
    const [latestError, setLatestError] = useState('');

    // Track the last seen timestamp to detect new errors
    const lastSeenTimestamp = useRef(null);
    // Track if user has manually set status (prevents polling from overwriting)
    const userSetStatus = useRef(false);

    // Subscribe to workflowContext for timestamp
    useEffect(() => {
        const updateFromContext = () => {
            const ctx = getWorkflowContext();
            if (ctx?.timestamp) {
                // Only reset status when a NEW error arrives (different timestamp)
                if (ctx.timestamp !== lastSeenTimestamp.current) {
                    lastSeenTimestamp.current = ctx.timestamp;
                    setTimestamp(ctx.timestamp);
                    // Only use context status for new errors, default to unresolved
                    setCurrentStatus(ctx.resolution_status || 'unresolved');
                    userSetStatus.current = false; // Reset user flag for new error
                }
                // If same timestamp and user has set status, preserve it
            } else {
                setTimestamp(null);
                setCurrentStatus(null);
                lastSeenTimestamp.current = null;
                userSetStatus.current = false;
            }
            // The latest-error meta is client text taken from what the sidebar already holds. The pieces are kept as data and
            // joined at render time, so a language change re-words it. With a node it names the node (board: 「name · 節點 #id」);
            // an error without a node keeps the time of the last analysed error (F-P3: the actions stay tied to that error).
            const last = window.app?.Doctor?.lastErrorData;
            const node = last?.node_context && typeof last.node_context === 'object' ? last.node_context : null;
            const name = node ? String(node.node_name || node.node_class || '') : '';
            const id = node && node.node_id != null ? String(node.node_id) : '';
            const clock = last?.timestamp ? formatClock(last.timestamp) : '';
            // One string, so an unchanged error does not re-render on every poll (the parts are split again by `latestErrorText`).
            setLatestError((name || id) ? [name, id, ''].join('\u0001') : (clock ? ['', '', clock].join('\u0001') : ''));
        };

        updateFromContext();

        // Poll for context updates (simpler than full subscription for now)
        const interval = setInterval(updateFromContext, 2000);
        return () => clearInterval(interval);
    }, []);

    const handleMarkStatus = async (status) => {
        if (!timestamp || updating) return;

        setUpdating(true);
        setMessage(null);
        let visibleFor = 3000;

        try {
            const result = await DoctorAPI.markResolved(timestamp, status);
            // `status_not_saved` changed the status in memory, so the view follows it and still says what failed.
            if (result.success || result.error === 'status_not_saved') {
                setCurrentStatus(status);
                userSetStatus.current = true; // Prevent polling from overwriting
                const ctx = getWorkflowContext();
                if (ctx?.timestamp === timestamp) {
                    setState({ workflowContext: { ...ctx, resolution_status: status } });
                }
                // Trigger stats refresh
                onStatusUpdate?.();
            }
            if (result.success) {
                setMessage({ type: 'ok', text: uiText?.status_update_success || 'Status updated' });
            } else {
                visibleFor = 8000; // a refusal is a sentence to read
                setMessage({ type: 'error', text: describeApiError(result, uiText, uiText?.status_update_failed || 'Failed to update status') });
            }
        } catch (e) {
            setMessage({ type: 'error', text: uiText?.status_update_failed || 'Failed to update status' });
        } finally {
            setUpdating(false);
            setTimeout(() => setMessage(null), visibleFor);
        }
    };

    const disabled = !timestamp || updating;
    const noError = uiText?.no_error_to_mark || 'No error to mark';
    const choices = [
        { id: 'btn-mark-resolved', status: 'resolved', icon: 'check', tone: 'ok', label: uiText?.mark_resolved_btn || 'Resolved' },
        { id: 'btn-mark-unresolved', status: 'unresolved', icon: 'warning', tone: 'warn', label: uiText?.mark_unresolved_btn || 'Unresolved' },
        { id: 'btn-mark-ignored', status: 'ignored', icon: 'minusCircle', tone: 'neutral', label: uiText?.mark_ignored_btn || 'Ignored' },
    ];

    return html`
        <div id="resolution-actions" class="doctor-stats-mark">
            <div class="doctor-stats-mark__head">
                <span class="doctor-stats-label">${uiText?.mark_as || 'Mark as'}</span>
                ${latestError ? html`<span data-role="latest-error" class="doctor-stats-meta">${(uiText?.stats_latest_error || 'Latest error: {0}').replace('{0}', latestErrorText(latestError, uiText))}</span>` : null}
            </div>
            <div class="doctor-stats-actions">
                ${choices.map((choice) => html`
                    <button
                        id=${choice.id}
                        type="button"
                        class=${currentStatus === choice.status ? 'doctor-btn doctor-btn--tinted' : 'doctor-btn'}
                        aria-pressed=${currentStatus === choice.status ? 'true' : 'false'}
                        onClick=${() => handleMarkStatus(choice.status)}
                        disabled=${disabled}
                        title=${disabled ? noError : undefined}
                    >
                        <${Icon} name=${choice.icon} tone=${choice.tone} />
                        <span>${choice.label}</span>
                    </button>
                `)}
            </div>
            ${message ? html`<p ref=${messageRef} class=${message.type === 'ok' ? 'doctor-stats-note doctor-stats-note--ok' : 'doctor-stats-note doctor-stats-note--error'} role="status">${message.text}</p>` : null}
            ${disabled && !updating ? html`<p class="doctor-stats-hint">${noError}</p>` : null}
        </div>
    `;
}

function CommunityFeedbackSection({ uiText, stats }) {
    const { html, useEffect, useMemo, useRef, useState } = preactModules;
    const seed = useMemo(() => buildFeedbackSeed({ stats }), [stats]);

    const [patternId, setPatternId] = useState(seed.patternId);
    const [regexText, setRegexText] = useState(seed.regex);
    const [category, setCategory] = useState(seed.category || 'generic');
    const [priority, setPriority] = useState(String(seed.priority || 60));
    const [suggestion, setSuggestion] = useState(seed.suggestion || '');
    const [includeStats, setIncludeStats] = useState(true);
    const [adminToken, setAdminToken] = useState(() => getAdminToken());
    // The key-store field may change the token while this island stays mounted.
    useEffect(() => {
        const follow = (value) => setAdminToken((shown) => (shown.trim() === value ? shown : value));
        follow(getAdminToken());
        return watchAdminToken(follow);
    }, []);
    const [previewOutput, setPreviewOutput] = useState('');
    const [previewMeta, setPreviewMeta] = useState(null);
    const [status, setStatus] = useState(null);
    const statusRef = useRef(null);
    // Only preview and submit set an error here: a refusal is brought into view.
    useEffect(() => {
        if (status?.type === 'error') revealMessage(statusRef.current);
    }, [status]);
    const [loadingPreview, setLoadingPreview] = useState(false);
    const [submitting, setSubmitting] = useState(false);

    useEffect(() => {
        // Soft autofill only when fields are blank to avoid overwriting user edits.
        if (!patternId) setPatternId(seed.patternId || 'community_user_feedback');
        if (!regexText) setRegexText(seed.regex || 'RuntimeError');
        if (!suggestion) setSuggestion(seed.suggestion || '');
        if (!category) setCategory(seed.category || 'generic');
    }, [seed, patternId, regexText, suggestion, category]);

    const buildPayload = () => ({
        pattern_candidate: {
            id: patternId,
            regex: regexText,
            category,
            priority: Number(priority || 60),
            notes: 'Submitted via Doctor F16 Quick Community Feedback',
        },
        suggestion_candidate: {
            language: 'en',
            message: suggestion,
        },
        error_context: seed.errorContext || getWorkflowContext() || {},
        include_stats: includeStats,
        stats_snapshot: includeStats
            ? { ...(stats || {}), time_range_days: 30 }
            : null,
    });

    const renderFieldErrors = (fieldErrors) => {
        if (!fieldErrors || typeof fieldErrors !== 'object') return '';
        return Object.entries(fieldErrors)
            .map(([k, v]) => `${k}: ${v}`)
            .join('\n');
    };

    const handleAutofill = () => {
        const fresh = buildFeedbackSeed({ stats });
        setPatternId(fresh.patternId || 'community_user_feedback');
        setRegexText(fresh.regex || 'RuntimeError');
        setCategory(fresh.category || 'generic');
        if (fresh.suggestion) setSuggestion(fresh.suggestion);
        setStatus(null);
    };

    const handlePreview = async () => {
        setLoadingPreview(true);
        setStatus(null);
        try {
            const result = await DoctorAPI.previewCommunityFeedback(buildPayload());
            if (result?.success) {
                setPreviewMeta(result);
                setPreviewOutput(JSON.stringify(result.preview, null, 2));
                const warn = (result.warnings || []).length;
                const warnMsg = uiText?.feedback_preview_ready_warnings
                    ? uiText.feedback_preview_ready_warnings.replace('{0}', warn)
                    : `Preview ready (${warn} warning${warn > 1 ? 's' : ''})`;
                setStatus({ type: 'success', text: warn ? warnMsg : (uiText?.feedback_preview_ready || 'Preview ready') });
            } else {
                setPreviewMeta(null);
                const details = renderFieldErrors(result?.field_errors);
                setPreviewOutput(details || '');
                setStatus({ type: 'error', text: describeApiError(result, uiText, uiText?.feedback_preview_failed || 'Preview failed') });
            }
        } catch (e) {
            setStatus({ type: 'error', text: e?.message || uiText?.feedback_preview_failed || 'Preview failed' });
        } finally {
            setLoadingPreview(false);
        }
    };

    const handleSubmit = async () => {
        setSubmitting(true);
        setStatus(null);
        try {
            const result = await DoctorAPI.submitCommunityFeedback(buildPayload());
            if (result?.success) {
                const prUrl = result?.github?.pr_url;
                const successText = uiText?.feedback_submit_success || 'GitHub PR created';
                // IMPORTANT (S36): only an address the sanitizer's judge accepts may reach the anchor's href. Preact
                // escapes attribute text but does not block a javascript: address, and the server reply is not trusted.
                // Any other non-empty value is shown as plain text (the template renders `text` escaped).
                const safePrUrl = judgeSanitizerUrl(prUrl, 'a');
                if (safePrUrl) {
                    setStatus({ type: 'success', text: successText, url: safePrUrl });
                } else {
                    setStatus({ type: 'success', text: prUrl ? `${successText}: ${prUrl}` : successText });
                }
                if (result.preview) {
                    setPreviewOutput(JSON.stringify(result.preview, null, 2));
                }
            } else {
                const details = renderFieldErrors(result?.field_errors);
                if (details) setPreviewOutput(details);
                setStatus({ type: 'error', text: describeApiError(result, uiText, uiText?.feedback_submit_failed || 'Submit failed') });
            }
        } catch (e) {
            setStatus({ type: 'error', text: e?.message || uiText?.feedback_submit_failed || 'Submit failed' });
        } finally {
            setSubmitting(false);
        }
    };

    return html`
        <details id="doctor-feedback-panel" class="doctor-card doctor-disclosure doctor-stats-feedback">
            <summary class="doctor-stats-feedback__summary">
                <span class="doctor-stats-feedback__lead"><${Icon} name="chat" /></span>
                <span class="doctor-stats-feedback__text">
                    <span class="doctor-stats-label">${uiText?.feedback_quick_title || 'Quick Community Feedback (GitHub PR)'}</span>
                    <span class="doctor-stats-hint">${uiText?.feedback_quick_hint || 'Create a sanitized feedback PR with pattern candidate + verified suggestion. Server-side GitHub token required for submit.'}</span>
                </span>
                <${Icon} name="chevronRight" />
            </summary>
            <div class="doctor-stats-feedback__body">
                <div class="doctor-stats-feedback__pair">
                    <input id="doctor-feedback-pattern-id" class="doctor-field" value=${patternId} onInput=${(e) => setPatternId(e.target.value)} placeholder=${uiText?.feedback_pattern_id_placeholder || 'pattern id'} />
                    <span class="doctor-stats-select">
                        <select id="doctor-feedback-category" class="doctor-select" value=${category} onChange=${(e) => setCategory(e.target.value)}>
                            <option value="generic">generic</option>
                            <option value="workflow">workflow</option>
                            <option value="memory">memory</option>
                            <option value="model_loading">model_loading</option>
                            <option value="framework">framework</option>
                            <option value="validation">validation</option>
                            <option value="type">type</option>
                            <option value="execution">execution</option>
                        </select>
                        <span class="doctor-stats-select__chevron-box" aria-hidden="true" dangerouslySetInnerHTML=${{ __html: iconSvg('chevronDown', { className: 'doctor-select__chevron doctor-stats-select__chevron' }) }}></span>
                    </span>
                </div>
                <div class="doctor-stats-feedback__pair doctor-stats-feedback__pair--wide">
                    <textarea id="doctor-feedback-pattern-regex" class="doctor-field" value=${regexText} onInput=${(e) => setRegexText(e.target.value)} rows="2" placeholder=${uiText?.feedback_regex_placeholder || 'Regex pattern'}></textarea>
                    <input id="doctor-feedback-priority" class="doctor-field" type="number" min="1" max="100" value=${priority} onInput=${(e) => setPriority(e.target.value)} placeholder="60" />
                </div>
                <textarea id="doctor-feedback-suggestion" class="doctor-field" value=${suggestion} onInput=${(e) => setSuggestion(e.target.value)} rows="3" placeholder=${uiText?.feedback_suggestion_placeholder || 'Verified suggestion / fix notes'}></textarea>
                <div class="doctor-stats-feedback__bar">
                    <label class="doctor-stats-feedback__check">
                        <input id="doctor-feedback-include-stats" type="checkbox" checked=${includeStats} onChange=${(e) => setIncludeStats(!!e.target.checked)} />
                        ${uiText?.feedback_include_stats_label || 'Include statistics snapshot (30d)'}
                    </label>
                    <button id="doctor-feedback-autofill-btn" type="button" class="doctor-btn" onClick=${handleAutofill}>
                        <${Icon} name="refresh" />
                        <span>${uiText?.feedback_autofill_btn || 'Autofill from latest error'}</span>
                    </button>
                </div>
                <input id="doctor-feedback-admin-token" class="doctor-field" type="password" value=${adminToken} onInput=${(e) => { setAdminToken(e.target.value); holdAdminToken(e.target.value); }} onChange=${() => commitAdminToken()} placeholder=${uiText?.feedback_admin_token_placeholder || 'Admin token (optional if loopback/no DOCTOR_ADMIN_TOKEN)'} />
                <div class="doctor-stats-feedback__buttons">
                    <button id="doctor-feedback-preview-btn" type="button" class="doctor-btn" onClick=${handlePreview} disabled=${loadingPreview || submitting}>
                        ${loadingPreview ? (uiText?.feedback_previewing_btn || 'Previewing...') : (uiText?.feedback_preview_btn || 'Preview Sanitized Payload')}
                    </button>
                    <button id="doctor-feedback-submit-btn" type="button" class="doctor-btn doctor-btn--primary" onClick=${handleSubmit} disabled=${submitting || loadingPreview}>
                        ${submitting ? (uiText?.feedback_submitting_btn || 'Creating PR...') : (uiText?.feedback_submit_btn || 'Create GitHub PR')}
                    </button>
                </div>
                <div id="doctor-feedback-status" ref=${statusRef} class=${status?.type === 'error' ? 'doctor-stats-note doctor-stats-note--error' : 'doctor-stats-note doctor-stats-note--ok'} role="status">
                    ${status?.url
            ? html`<span>${status.text}: </span><a class="doctor-stats-feedback__link" href=${status.url} target="_blank" rel="noopener noreferrer">${status.url}</a>`
            : (status?.text || '')}
                </div>
                <pre id="doctor-feedback-preview-output" class="doctor-stats-feedback__preview">${previewOutput || (uiText?.feedback_preview_empty || 'Preview output will appear here.')}</pre>
                ${previewMeta?.warnings?.length ? html`<p class="doctor-stats-note doctor-stats-note--warn">${previewMeta.warnings.join(' | ')}</p>` : null}
            </div>
        </details>
    `;
}

/**
 * F14: Diagnostics Section Component
 * Proactive health checks and intent signature display
 */
function DiagnosticsSection({ uiText, onDiagnosticsRun }) {
    const { html, useState, useCallback, useEffect, useRef } = preactModules;

    const [report, setReport] = useState(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState(null);
    // IMPORTANT: the notice is at the top of the card and the acknowledge buttons are further down, so a refused one
    // must be revealed. The count moves on that click only: the same notice also shows load and run failures, which
    // must not move the view. A count, not the text, so a second identical refusal is revealed too.
    const noticeRef = useRef(null);
    const [refusedClicks, setRefusedClicks] = useState(0);
    useEffect(() => {
        if (refusedClicks) revealMessage(noticeRef.current);
    }, [refusedClicks]);
    const [expanded, setExpanded] = useState({});  // Track expanded issues
    const [expandedEvidence, setExpandedEvidence] = useState({}); // P3: Track expanded intent evidence

    // P3: Toggle evidence expansion
    const toggleEvidence = useCallback((intentId) => {
        setExpandedEvidence(prev => ({ ...prev, [intentId]: !prev[intentId] }));
    }, []);

    // Fetch last report on mount (and again after a finding is acknowledged: ST-12)
    const fetchLastReport = useCallback(async () => {
        try {
            const res = await doctorFetch('/doctor/health_report');
            const data = await res.json();
            if (data.success && data.report) {
                setReport(data.report);
            }
        } catch (e) {
            console.warn('[DiagnosticsSection] Failed to fetch last report:', e);
        }
    }, []);

    // Run diagnostics
    const runDiagnostics = useCallback(async () => {
        setLoading(true);
        setError(null);
        try {
            // Get workflow from ComfyUI
            // P2: Support newer ComfyUI versions with app.rootGraph
            const graph = getComfyRootGraph(window.app);
            const serialized = graph?.serialize?.() || {};

            // The server cannot see a key typed into this browser session. Send only whether one exists:
            // a boolean, never the key itself (the privacy check then reports a session key as a note
            // instead of a missing-key warning).
            let hasSessionKey = false;
            try {
                hasSessionKey = Boolean(String(window.app?.Doctor?.getRuntimeApiKey?.() || '').trim());
            } catch (e) {
                hasSessionKey = false;
            }

            // P1.5 Fix: Inject doctor metadata for privacy checks.
            // IMPORTANT (R83): build the request from a copy. `serialize()` may return a reference to the
            // live graph's own `extra` (older hosts and the E2E mock do); writing the metadata into it
            // would leave the base URL and privacy mode in the user's graph and in saved workflows.
            const serializedExtra = serialized.extra && typeof serialized.extra === 'object' && !Array.isArray(serialized.extra)
                ? serialized.extra
                : {};
            const workflow = {
                ...serialized,
                extra: {
                    ...serializedExtra,
                    doctor_metadata: {
                        privacy_mode: getDoctorSetting("Doctor.Privacy.Mode", "basic", window.app),
                        base_url: getDoctorSetting("Doctor.LLM.BaseUrl", "", window.app),
                        llm_model: getDoctorSetting("Doctor.LLM.Model", "", window.app),
                        has_session_key: hasSessionKey
                    }
                }
            };

            const res = await doctorFetch('/doctor/health_check', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    workflow,
                    scope: 'manual',
                    options: { include_intent: true, max_paths: 50 }
                })
            });
            const data = await res.json();
            if (data.success) {
                setReport(data.report);
                onDiagnosticsRun?.();
            } else if (data.error === 'diagnostics_busy') {
                // The backend answers 409 with a code; show the localized sentence, never the raw code.
                setError(uiText?.diagnostics_busy || 'A diagnostics run is already in progress. Try again in a moment.');
            } else {
                setError(describeApiError(data, uiText, 'Failed to run diagnostics'));
            }
        } catch (e) {
            setError(e.message || 'Failed to run diagnostics');
        } finally {
            setLoading(false);
        }
    }, [onDiagnosticsRun, uiText]);

    // Checks that did not finish, split by why: an `error` check never ran to the end, while the others
    // stopped early (budget or deadline) and the report covers only what completed.
    const incompleteChecks = Array.isArray(report?.incomplete_checks) ? report.incomplete_checks : [];
    const failedCheckNames = incompleteChecks.filter(c => c?.reason === 'error').map(c => c.name).join(', ');
    const stoppedCheckNames = incompleteChecks.filter(c => c?.reason !== 'error').map(c => c?.name).join(', ');

    // Load last report on component mount
    preactModules.useEffect(() => {
        fetchLastReport();
    }, [fetchLastReport]);

    // Locate node on canvas
    const handleLocateNode = useCallback((nodeId) => {
        // Doctor UI is at app.Doctor (see doctor.js line 223)
        if (nodeId != null && window.app?.Doctor?.locateNodeOnCanvas) {
            window.app.Doctor.locateNodeOnCanvas(nodeId);
        }
    }, []);

    // Acknowledge issue.
    // IMPORTANT (ST-12): the backend merges the acknowledgement into the stored report, which is also what changes the
    // score and the counts. The reply carries only success, so the merged report is read back with the read-only GET; the
    // local copy is never patched (it would keep the old score) and no new check is run (no POST health_check).
    const handleAckIssue = useCallback(async (reportId, issueId, status) => {
        try {
            const res = await doctorFetch('/doctor/health_ack', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ report_id: reportId, issue_id: issueId, status })
            });
            const data = await res.json();
            // `status_not_saved` holds the new status in memory, so the report is read back in that case too.
            if (data.success || data.error === 'status_not_saved') {
                await fetchLastReport();
            }
            setError(data.success ? null : describeApiError(data, uiText, uiText?.status_update_failed || 'Failed to update status'));
            if (!data.success) setRefusedClicks((count) => count + 1);
        } catch (e) {
            console.error('[DiagnosticsSection] Ack error:', e);
            setError(uiText?.status_update_failed || 'Failed to update status');
            setRefusedClicks((count) => count + 1);
        }
    }, [fetchLastReport, uiText]);

    // Toggle issue expansion
    const toggleExpand = useCallback((issueId) => {
        setExpanded(prev => ({ ...prev, [issueId]: !prev[issueId] }));
    }, []);

    const score = report && Number.isFinite(Number(report.health_score)) ? Math.min(Math.max(Number(report.health_score), 0), 100) : 0;
    const circumference = 2 * Math.PI * 23;
    const arc = `${(circumference * score / 100).toFixed(2)} ${circumference.toFixed(2)}`;
    const counts = report?.counts || {};
    const intents = report ? getDominantIntents(report) : [];
    const lastRun = report?.timestamp ? new Date(report.timestamp) : null;
    // 「上次執行 <time>」 beside the card title, the same clock text as the header's (ST-01); no duration.
    const lastRunClock = lastRun ? formatClock(lastRun) : '';
    const lastRunText = lastRunClock ? `${uiText?.diagnostics_last_run || 'Last run'} ${lastRunClock}` : '';
    const severityLabel = {
        critical: uiText?.diagnostics_critical || 'Critical',
        warning: uiText?.diagnostics_warning || 'Warning',
        info: uiText?.diagnostics_info || 'Info',
    };

    return html`
        <div id="doctor-diagnostics-panel" class="doctor-card">
            <div class="doctor-stats-card-head">
                <h3 class="doctor-stats-card-title">${uiText?.diagnostics_title || 'Diagnostics'}</h3>
                ${lastRunText ? html`<span data-role="last-run" class="doctor-stats-meta">${lastRunText}</span>` : null}
                <span class="doctor-stats-spacer"></span>
                <button id="doctor-run-diagnostics-btn" type="button" class="doctor-btn doctor-btn--primary" onClick=${runDiagnostics} disabled=${loading}>
                    ${loading ? (uiText?.diagnostics_running || 'Running...') : (uiText?.diagnostics_run_btn || 'Run Diagnostics')}
                </button>
            </div>

            ${error ? html`<div ref=${noticeRef} class="doctor-stats-notice doctor-stats-notice--error" role="alert">${error}</div>` : null}

            ${stoppedCheckNames ? html`
                <div id="diagnostics-partial-notice" class="doctor-stats-notice doctor-stats-notice--warn">
                    ${(uiText?.diagnostics_partial_notice || 'Some checks stopped early, so these results are incomplete: {checks}.').replace('{checks}', stoppedCheckNames)}
                </div>
            ` : null}
            ${failedCheckNames ? html`
                <div id="diagnostics-check-failed-notice" class="doctor-stats-notice doctor-stats-notice--error">
                    ${(uiText?.diagnostics_check_failed_notice || 'Some checks could not run: {checks}.').replace('{checks}', failedCheckNames)}
                </div>
            ` : null}

            ${report ? html`
                <div id="doctor-diagnostics-score" class="doctor-nested doctor-stats-health">
                    <svg id="doctor-health-ring" class="doctor-stats-ring" viewBox="0 0 56 56" role="img" aria-label=${`${uiText?.diagnostics_score || 'Health'} ${Math.round(score)}`}>
                        <circle class="doctor-stats-ring__track" cx="28" cy="28" r="23"></circle>
                        <circle class=${`doctor-stats-ring__arc doctor-stats-ring__arc--${healthBand(score)}`} cx="28" cy="28" r="23" stroke-dasharray=${arc} transform="rotate(-90 28 28)"></circle>
                        <text id="diagnostics-health-score" class="doctor-stats-ring__score" x="28" y="28" text-anchor="middle" dominant-baseline="central">${Math.round(score)}</text>
                    </svg>
                    <div class="doctor-stats-health__text">
                        <span id="diagnostics-health-line" class="doctor-stats-label">${(uiText?.diagnostics_score_line || 'Health {0} / 100').replace('{0}', String(Math.round(score)))}</span>
                        <div class="doctor-stats-chips">
                            <span id="diagnostics-critical-count" class="doctor-chip doctor-chip--error">${severityLabel.critical} ${toSafeCount(counts.critical)}</span>
                            <span id="diagnostics-warning-count" class="doctor-chip doctor-chip--warn">${severityLabel.warning} ${toSafeCount(counts.warning)}</span>
                            <span id="diagnostics-info-count" class="doctor-chip doctor-chip--info">${severityLabel.info} ${toSafeCount(counts.info)}</span>
                        </div>
                    </div>
                </div>

                ${intents.length > 0 ? html`
                    <div id="diagnostics-intent-banner" class="doctor-nested doctor-stats-intents">
                        <span class="doctor-stats-label">${t(uiText, 'diagnostics_likely_intents', 'Likely intents')}</span>
                        ${intents.map((intent) => {
        const isExpanded = expandedEvidence[intent.intent_id];
        return html`
                            <div class="intent-row doctor-stats-intent">
                                <div class="doctor-stats-intent__head">
                                    <strong>${t(uiText, `intent_${intent.intent_id}`, intent.intent_id)}</strong>
                                    <span class="doctor-chip doctor-chip--info">${Math.round(intent.confidence * 100)}%</span>
                                    ${intent.stage ? html`<span class="doctor-chip doctor-chip--neutral">${t(uiText, `intent_stage_${intent.stage}`, intent.stage)}</span>` : null}
                                </div>
                                ${intent.evidence?.length > 0 ? html`
                                    ${intent.evidence.slice(0, isExpanded ? 8 : 2).map((ev) => html`
                                        <span class="doctor-stats-hint">${ev.explain || ev.signal_id}</span>
                                    `)}
                                    ${intent.evidence.length > 2 ? html`
                                        <button type="button" class="doctor-stats-linkbtn" onClick=${() => toggleEvidence(intent.intent_id)}>
                                            ${isExpanded ? t(uiText, 'diagnostics_show_less', 'Show less') : t(uiText, 'diagnostics_show_more', 'Show more')}
                                        </button>
                                    ` : null}
                                ` : null}
                            </div>
                        `;
    })}
                    </div>
                ` : (hasNoMatchedIntent(report) ? html`
                    <div id="diagnostics-intent-banner" class="doctor-nested doctor-stats-intents">
                        <span class="doctor-stats-hint">${t(uiText, 'diagnostics_intent_none', 'No dominant intent detected')}</span>
                    </div>
                ` : null)}

                ${report.issues?.length > 0 ? html`
                    <div id="diagnostics-issues-list" class="doctor-stats-issues">
                        ${report.issues.map((issue) => {
        const open = !!expanded[issue.issue_id];
        const evidence = Array.isArray(issue.evidence) ? issue.evidence : [];
        const recommendations = Array.isArray(issue.recommendation) ? issue.recommendation : [];
        const tone = SEVERITY_TONE[issue.severity] || 'neutral';
        return html`
                            <div class="diagnostics-issue" data-issue-id=${issue.issue_id}>
                                <button type="button" class="doctor-stats-issue__toggle" data-action="toggle-issue" aria-expanded=${open ? 'true' : 'false'} onClick=${() => toggleExpand(issue.issue_id)}>
                                    <span class=${`doctor-chip doctor-chip--${tone}`}>${severityLabel[issue.severity] || issue.severity}</span>
                                    <span class="doctor-stats-issue__title">${issue.title}</span>
                                    ${issue.status !== 'open' ? html`<span class="doctor-chip doctor-chip--neutral">${issue.status}</span>` : null}
                                    <${Icon} name="chevronDown" />
                                </button>
                                <p class="doctor-stats-issue__summary">${issue.summary}</p>
                                ${open ? html`
                                    <div class="doctor-stats-issue__body">
                                        ${evidence.length > 0 || recommendations.length > 0 ? html`
                                            <div class="doctor-stats-facts">
                                                ${evidence.length > 0 ? html`
                                                    <span class="doctor-stats-hint">${uiText?.diagnostics_evidence || 'Evidence'}</span>
                                                    <div>${evidence.map((ev) => html`<div class="doctor-stats-facts__mono">${evidenceText(ev)}</div>`)}</div>
                                                ` : null}
                                                ${recommendations.length > 0 ? html`
                                                    <span class="doctor-stats-hint">${uiText?.diagnostics_recommendation || 'Recommendation'}</span>
                                                    <div>${recommendations.map((rec) => html`<p class="doctor-stats-facts__value">${recommendationText(rec)}</p>`)}</div>
                                                ` : null}
                                            </div>
                                        ` : null}
                                        <div class="doctor-stats-actions">
                                            ${issue.target?.node_id != null ? html`
                                                <button type="button" class="doctor-btn" data-action="locate" onClick=${() => handleLocateNode(issue.target.node_id)}>
                                                    <${Icon} name="locateTarget" />
                                                    <span>${uiText?.diagnostics_locate_node || 'Locate Node'}</span>
                                                </button>
                                            ` : null}
                                            ${issue.status === 'open' ? html`
                                                <button type="button" class="doctor-btn" data-action="ack" onClick=${() => handleAckIssue(report.report_id, issue.issue_id, 'acknowledged')}>
                                                    <${Icon} name="check" tone="ok" />
                                                    <span>${uiText?.diagnostics_ack || 'Acknowledge'}</span>
                                                </button>
                                                <button type="button" class="doctor-btn" data-action="ignore" onClick=${() => handleAckIssue(report.report_id, issue.issue_id, 'ignored')}>
                                                    <${Icon} name="eyeOff" tone="neutral" />
                                                    <span>${uiText?.diagnostics_ignore || 'Ignore'}</span>
                                                </button>
                                            ` : null}
                                        </div>
                                    </div>
                                ` : null}
                            </div>
                        `;
    })}
                    </div>
                ` : html`
                    <div id="diagnostics-no-issues" class="doctor-stats-state">${uiText?.diagnostics_no_issues || 'No issues detected'}</div>
                `}
            ` : html`
                <div id="diagnostics-empty-state" class="doctor-stats-state">${uiText?.diagnostics_empty || 'Run diagnostics to check your workflow health'}</div>
            `}
        </div>
    `;
}

/**
 * Trust & Health Section Component (Moved from Settings tab)
 * Displays /doctor/health and /doctor/plugins info
 */
function TrustHealthSection({ uiText }) {
    const { html, useState } = preactModules;

    const [healthData, setHealthData] = useState(null);
    const [pluginsData, setPluginsData] = useState(null);
    const [loading, setLoading] = useState(false);

    const refreshTrustHealth = async () => {
        setLoading(true);
        try {
            // Both requests go out together and both states are set in the same turn (one render), so the health line never
            // changes before the plugin list is there.
            const [healthRes, pluginsRes] = await Promise.all([DoctorAPI.getHealth(), DoctorAPI.getPluginsReport()]);
            setHealthData(healthRes?.success ? healthRes.health : { error: describeApiError(healthRes, uiText, 'Failed') });
            setPluginsData(pluginsRes?.success ? pluginsRes.plugins : { error: describeApiError(pluginsRes, uiText, 'Failed') });
        } catch (e) {
            setHealthData({ error: e?.message || 'error' });
            setPluginsData(null);
        } finally {
            setLoading(false);
        }
    };

    const renderBadge = (trust) => html`<span class=${`doctor-chip doctor-chip--${TRUST_TONE[trust] || 'neutral'}`}>${trust || 'unknown'}</span>`;

    // Hook contract: `#doctor-health-output` and `#doctor-plugins-output` exist at every moment, exactly once each, because the
    // unchanged specs and the statistics pin read them on open. Before the first refresh they are the hint line and an empty
    // hidden element; after it the same ids live inside the two board rows and the hint becomes the one meta line above them
    // (one hint at any time). Dropping the
    // placeholders, or keeping them next to the rows, breaks either those readers or the one-id rule.
    // The hint is the card's only text until the first refresh; the two board rows exist only after it (the fetch is on demand,
    // as it always was). Server text (the health summary, the pipeline status, plugin ids, files and reasons) is only ever
    // given to the template as a text child, never as markup: Preact renders it as a text node.
    const hint = uiText?.trust_health_hint || 'Fetch /doctor/health and plugin trust report (scan-only).';
    const showRows = healthData !== null || pluginsData !== null;
    // The hint is the formatter's text for an empty result; the rows only exist with a result, so it is never shown here.
    const healthText = formatHealthSummary(healthData, hint);
    let healthChip = { tone: 'warn', text: 'unknown' };
    if (healthData?.error) healthChip = { tone: 'error', text: uiText?.trust_status_error || 'Error' };
    else if (healthData) {
        const status = healthData.last_analysis?.pipeline_status;
        healthChip = status === 'ok' ? { tone: 'ok', text: uiText?.trust_status_ok || 'OK' } : { tone: 'warn', text: status || 'unknown' };
    }
    const noPlugins = !pluginsData?.error && !(pluginsData?.plugins?.length > 0);

    return html`
        <div id="doctor-trust-health-panel" class="doctor-card">
            <div class="doctor-stats-card-head">
                <h3 class="doctor-stats-card-title">${uiText?.trust_health_title || 'Trust & Health'}</h3>
                <span class="doctor-stats-spacer"></span>
                <button id="doctor-trust-health-refresh-btn" type="button" class="doctor-btn" onClick=${refreshTrustHealth} disabled=${loading}>
                    <${Icon} name="refresh" />
                    <span>${uiText?.refresh_btn || 'Refresh'}</span>
                </button>
            </div>
            ${showRows ? null : html`
                <div id="doctor-health-output" class="doctor-stats-output doctor-stats-output--meta">${hint}</div>
                <div id="doctor-plugins-output" class="doctor-stats-output" hidden></div>
            `}
            ${showRows ? html`
                <p class="doctor-stats-hint" data-role="trust-hint">${hint}</p>
                <div class="doctor-stats-trust-rows">
                    <div class="doctor-row doctor-stats-trust-row" data-row="health">
                        <span class="doctor-stats-label">${uiText?.trust_row_health || 'Health check'}</span>
                        <span id="doctor-health-status" class=${`doctor-chip doctor-chip--${healthChip.tone}`}>${healthChip.text}</span>
                        <div id="doctor-health-output" class="doctor-stats-output doctor-stats-output--detail doctor-stats-output--meta">${healthText}</div>
                    </div>
                    <div class="doctor-row doctor-stats-trust-row" data-row="plugins">
                        <span class="doctor-stats-label">${uiText?.trust_row_plugins || 'Plugin trust report'}</span>
                        <div id="doctor-plugins-output" class=${noPlugins || pluginsData?.error ? 'doctor-stats-output doctor-stats-output--inline' : 'doctor-stats-output doctor-stats-output--detail'}>
                            ${pluginsData?.error
            ? `Plugins: ${pluginsData.error}`
            : pluginsData?.plugins?.length > 0
                ? html`
                                    <div class="doctor-stats-hint">
                                        Plugins: ${pluginsData.config?.enabled ? 'enabled' : 'disabled'}, allowlist=${pluginsData.config?.allowlist_count ?? 0}, signature=${pluginsData.config?.signature_required ? 'required' : 'optional'}
                                    </div>
                                    <div class="doctor-stats-plugins">
                                        ${pluginsData.plugins.slice(0, 10).map(p => html`
                                            <div class="doctor-stats-plugin">
                                                ${renderBadge(p.trust)}
                                                <div class="doctor-stats-plugin__text">
                                                    <div class="doctor-stats-plugin__name">${p.plugin_id || p.file || 'unknown'}</div>
                                                    <div class="doctor-stats-plugin__file">${p.file || ''}${p.reason ? ` \u00b7 ${p.reason}` : ''}</div>
                                                </div>
                                            </div>
                                        `)}
                                    </div>
                                    <div class="doctor-stats-hint">
                                        Trust counts: ${Object.entries(pluginsData.trust_counts || {}).map(([k, v]) => `${k}=${v}`).join(', ') || 'none'}
                                    </div>
                                `
                : (pluginsData ? (uiText?.plugins_none_found || 'No plugins found.') : '')}
                        </div>
                    </div>
                </div>
            ` : null}
        </div>
    `;
}

/**
 * Telemetry Section Component (Moved from Settings tab)
 * Toggle, view buffer, clear, export telemetry data
 */
function TelemetrySection({ uiText }) {
    const { html, useState, useEffect, useRef } = preactModules;

    const [enabled, setEnabled] = useState(false);
    const [bufferCount, setBufferCount] = useState(0);
    const [message, setMessage] = useState(null);
    const messageRef = useRef(null);
    // Only the buttons of this card set a message: a failure is brought into view.
    useEffect(() => {
        if (message?.type === 'error') revealMessage(messageRef.current);
    }, [message]);

    const updateStatus = async () => {
        try {
            const res = await doctorFetch('/doctor/telemetry/status');
            const data = await res.json();
            if (data.success) {
                setEnabled(data.enabled);
                setBufferCount(data.stats?.count || 0);
            }
        } catch (e) {
            console.warn('[TelemetrySection] Status unavailable');
        }
    };

    useEffect(() => { updateStatus(); }, []);

    const flash = (type, text) => {
        setMessage({ type, text });
        // A refusal is a sentence to read; a confirmation is a glance.
        setTimeout(() => setMessage(null), type === 'ok' ? 1500 : 8000);
    };

    const handleToggle = async () => {
        try {
            const res = await doctorFetch('/doctor/telemetry/toggle', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ enabled: !enabled })
            });
            const data = await res.json();
            // IMPORTANT: a refused request carries no `enabled`; taking it would show the switch as off.
            if (!data.success) {
                flash('error', describeApiError(data, uiText, uiText?.status_update_failed || 'Failed to update status'));
                return;
            }
            setEnabled(data.enabled);
            updateStatus();
        } catch (e) {
            console.error('[TelemetrySection] Toggle error:', e);
            flash('error', uiText?.status_update_failed || 'Failed to update status');
        }
    };

    const handleView = async () => {
        try {
            const res = await doctorFetch('/doctor/telemetry/buffer');
            const data = await res.json();
            if (data.success) {
                const events = data.events || [];
                const content = events.length > 0
                    ? JSON.stringify(events.slice(-20), null, 2)
                    : 'No events buffered';
                alert(`Telemetry Buffer (${events.length} events):\n\n${content.slice(0, 2000)}`);
            }
        } catch (e) {
            alert('Failed to load buffer');
        }
    };

    const handleClear = async () => {
        if (!confirm(uiText?.telemetry_confirm_clear || 'Clear all telemetry data?')) return;
        try {
            const res = await doctorFetch('/doctor/telemetry/clear', { method: 'POST' });
            const data = await res.json();
            if (data.success) {
                flash('ok', uiText?.telemetry_cleared || 'Telemetry buffer cleared');
                updateStatus();
            } else {
                flash('error', describeApiError(data, uiText, uiText?.status_update_failed || 'Failed to update status'));
            }
        } catch (e) {
            flash('error', uiText?.status_update_failed || 'Failed to update status');
        }
    };

    const handleExport = async () => {
        try {
            const res = await doctorFetch('/doctor/telemetry/export');
            const blob = await res.blob();
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = 'telemetry_export.json';
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            URL.revokeObjectURL(url);
        } catch (e) {
            flash('error', uiText?.status_update_failed || 'Failed to update status');
        }
    };

    const label = uiText?.telemetry_label || 'Anonymous Telemetry';

    return html`
        <div id="doctor-telemetry-panel" class="doctor-card">
            <div class="doctor-stats-switch-row">
                <span class="doctor-stats-switch-row__text">
                    <span class="doctor-stats-label">${label}</span>
                    <span class="doctor-stats-hint">${uiText?.telemetry_description || 'Send anonymous usage data to help improve Doctor'}</span>
                </span>
                <button type="button" role="switch" class="doctor-switch" aria-checked=${enabled ? 'true' : 'false'} aria-label=${label} onClick=${handleToggle}>
                    <span class="doctor-switch__knob"></span>
                </button>
            </div>
            <div id="doctor-telemetry-stats" class="doctor-stats-hint">
                ${(uiText?.telemetry_buffer_count?.replace('{n}', bufferCount) || `Currently buffered: ${bufferCount} events`) + ' \u00b7 ' + (uiText?.telemetry_upload_none || 'Upload destination: None (local only)')}
            </div>
            <div class="doctor-stats-actions">
                <button id="doctor-telemetry-view-btn" type="button" class="doctor-btn" onClick=${handleView}>${uiText?.telemetry_view_buffer || 'View Buffer'}</button>
                <button id="doctor-telemetry-export-btn" type="button" class="doctor-btn" onClick=${handleExport}>${uiText?.telemetry_export || 'Export'}</button>
                <button id="doctor-telemetry-clear-btn" type="button" class="doctor-btn doctor-btn--danger" onClick=${handleClear}>${uiText?.telemetry_clear_all || 'Clear All'}</button>
            </div>
            ${message ? html`<p ref=${messageRef} class=${message.type === 'ok' ? 'doctor-stats-note doctor-stats-note--ok' : 'doctor-stats-note doctor-stats-note--error'} role="status">${message.text}</p>` : null}
        </div>
    `;
}

function StatisticsIsland({ uiText }) {
    const { html, useState, useEffect, useRef } = preactModules;

    // ⚠️ R5: E2E test injection point (production-safe double-guard)
    const isTestHarness = window.location.pathname.includes('test-harness.html') ||
        typeof window.__testMocks !== 'undefined';
    if (isTestHarness &&
        typeof window.__testErrorInjection !== 'undefined' &&
        window.__testErrorInjection.enabled &&
        window.__testErrorInjection.throwIn === 'statistics') {

        if (window.__testErrorInjection.mode === 'always') {
            throw new Error('E2E Test: Permanent statistics crash');
        } else if (window.__testErrorInjection.mode === 'once') {
            window.__testErrorInjection.mode = 'off'; // One-time
            throw new Error('E2E Test: One-time statistics crash');
        }
    }

    const [text, setText] = useState(uiText || {});
    const [stats, setStats] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(null);
    const [updatedAt, setUpdatedAt] = useState(null);
    // R16: Reset state - declared before early-returns to ensure stable hooks order
    const [resetting, setResetting] = useState(false);
    const [resetMessage, setResetMessage] = useState(null);
    const resetMessageRef = useRef(null);
    // The loading screen is only for the FIRST load: a refetch must not replace the tree, or the open disclosure,
    // the typed values and the keyboard focus would be lost.
    const hasStats = useRef(false);

    const fetchStats = async () => {
        if (!hasStats.current) setLoading(true);
        const result = await DoctorAPI.getStatistics(30);
        if (result.success) {
            hasStats.current = true;
            setStats(result.statistics);
            setError(null);
            setUpdatedAt(new Date());
        } else {
            setError(describeApiError(result, text, 'Failed to load'));
        }
        setLoading(false);
    };

    // R16: Reset handler
    const handleReset = async () => {
        if (!confirm(text?.stats_reset_confirm || 'Reset statistics? This will clear all error history.')) return;
        setResetting(true);
        setResetMessage(null);
        let visibleFor = 3000;
        try {
            const result = await DoctorAPI.resetStatistics();
            if (result.success) {
                setResetMessage({ type: 'ok', text: text?.stats_reset_success || 'Statistics reset successfully' });
                fetchStats(); // Refresh to show empty state
            } else {
                visibleFor = 8000; // a refusal is a sentence to read
                setResetMessage({ type: 'error', text: describeApiError(result, text, text?.stats_reset_failed || 'Failed to reset statistics') });
            }
        } catch (e) {
            setResetMessage({ type: 'error', text: text?.stats_reset_failed || 'Failed to reset statistics' });
        } finally {
            setResetting(false);
            setTimeout(() => setResetMessage(null), visibleFor);
        }
    };

    // The reset line is under the last block of the column, so it is revealed for a refusal and for a success alike.
    // Only the reset click sets this state.
    useEffect(() => {
        if (resetMessage) revealMessage(resetMessageRef.current);
    }, [resetMessage]);

    useEffect(() => {
        fetchStats();
        // Listen for error events/manual refresh
        const handleRefresh = () => fetchStats();
        // A language change loads a new table into `app.Doctor.uiText` and announces it through
        // `doctorUI.updateStatisticsPanel`; the island takes the new table so every label follows.
        const handleText = () => setText(window.app?.Doctor?.uiText || {});
        window.addEventListener('doctor-refresh-stats', handleRefresh);
        window.addEventListener('doctor-ui-text-changed', handleText);
        return () => {
            window.removeEventListener('doctor-refresh-stats', handleRefresh);
            window.removeEventListener('doctor-ui-text-changed', handleText);
        };
    }, []);

    const blocks = buildStatsBlocks(stats, text, updatedAt);
    const headerActions = { refresh: fetchStats };
    const resetActions = { reset: handleReset };

    // IMPORTANT (compatibility hooks): `#doctor-statistics-panel` is the page title (the `<h1>` inside the header block) and
    // `#doctor-stats-content` is the rows wrapper of the top-patterns card. Both exist in every state (loading, error,
    // loaded) because the unchanged specs (statistics, sidebar, preact-loader, error-boundaries and the shared helpers in
    // tests/e2e/utils/helpers.js) wait on them to know the tab is up. Removing or moving either breaks those specs.
    if (!stats) {
        return html`
            <div id="doctor-stats-column" class="doctor-stats-column">
                <${RawBlock} markup=${blocks.header} actions=${headerActions} />
                <div id="doctor-top-patterns" class="doctor-card doctor-stats-patterns">
                    <h3 class="doctor-stats-card-title">${text?.stats_top_patterns || 'Top Error Patterns'}</h3>
                    ${loading || !error ? html`
                        <div id="doctor-stats-content" class="doctor-stats-list doctor-stats-state" role="status">${text?.stats_loading || 'Loading stats...'}</div>
                    ` : html`
                        <div id="doctor-stats-content" class="doctor-stats-list doctor-stats-state doctor-stats-state--error" role="alert">
                            <span>${text?.stats_error || 'Error loading statistics'}</span>
                            <span class="doctor-stats-hint">${error}</span>
                            <button type="button" class="doctor-btn" onClick=${fetchStats}>
                                <${Icon} name="refresh" />
                                <span>${text?.refresh_btn || 'Refresh'}</span>
                            </button>
                        </div>
                    `}
                </div>
            </div>
        `;
    }

    return html`
        <div id="doctor-stats-column" class="doctor-stats-column">
            <${RawBlock} markup=${blocks.header} actions=${headerActions} />

            <div id="doctor-stats-metrics" class="doctor-card">
                ${error ? html`<p class="doctor-stats-note doctor-stats-note--error" role="alert">${text?.stats_error || 'Error loading statistics'}: ${error}</p>` : null}
                <${RawBlock} markup=${blocks.tiles} />
                <${RawBlock} markup=${blocks.resolution} />
                <!-- F15: Resolution Actions -->
                <${ResolutionActions} uiText=${text} onStatusUpdate=${fetchStats} />
            </div>

            <${RawBlock} markup=${blocks.patterns} />
            ${blocks.hasCategories ? html`<${RawBlock} markup=${blocks.categories} />` : null}

            <!-- F14: Diagnostics Section -->
            <${DiagnosticsSection} uiText=${text} onDiagnosticsRun=${fetchStats} />

            <!-- Trust & Health Section (Moved from Settings) -->
            <${TrustHealthSection} uiText=${text} />

            <!-- Anonymous Telemetry Section (Moved from Settings) -->
            <${TelemetrySection} uiText=${text} />

            <!-- F16: Quick Community Feedback -->
            <${CommunityFeedbackSection} uiText=${text} stats=${stats} />

            <${RawBlock} markup=${blocks.reset} actions=${resetActions} busy=${resetting ? ['reset'] : []} />
            ${resetMessage ? html`<p id="doctor-stats-reset-message" ref=${resetMessageRef} class=${resetMessage.type === 'ok' ? 'doctor-stats-note doctor-stats-note--ok' : 'doctor-stats-note doctor-stats-note--error'} role="status">${resetMessage.text}</p>` : null}
        </div>
    `;
}

// =========================================================
// EXPORTS
// =========================================================

export async function renderStatisticsIsland(container, props = {}, options = {}) {
    if (!container) return false;
    currentContainer = container;

    if (!isPreactEnabled()) {
        console.warn('Preact is disabled.');
        return false;
    }

    try {
        preactModules = await loadPreact();
        const { render, html } = preactModules;
        if (options.replace) {
            container.innerHTML = '';
        }

        // R5: Wrap with ErrorBoundary if feature is enabled
        if (isErrorBoundariesEnabled()) {
            const ErrorBoundary = await createErrorBoundaryAsync();
            render(html`
                <${ErrorBoundary}
                    islandId="statistics"
                    uiText=${props.uiText || {}}
                >
                    <${StatisticsIsland} ...${props} />
                </${ErrorBoundary}>
            `, container);
        } else {
            // Render without ErrorBoundary (fallback to island_registry try-catch)
            render(html`<${StatisticsIsland} ...${props} />`, container);
        }

        islandMounted = true;
        return true;
    } catch (e) {
        console.error("StatisticsIsland render failed:", e);
        return false;
    }
}

export function unmountStatisticsIsland() {
    if (islandMounted && currentContainer && preactModules) {
        preactModules.render(null, currentContainer);
        islandMounted = false;
        currentContainer = null;
    }
}
