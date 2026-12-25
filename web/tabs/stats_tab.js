/**
 * ComfyUI-Doctor Stats Tab Component
 * Provides statistics dashboard within the Doctor sidebar.
 * Uses Island Registry for standardized mount/unmount.
 */
import { app } from "../../../scripts/app.js";
import { register, mount } from "../island_registry.js";
import { renderStatisticsIsland, unmountStatisticsIsland } from "../statistics-island.js";
import { isPreactEnabled } from "../preact-loader.js";
import { DoctorAPI } from "../doctor_api.js";
import { doctorFetch } from "../utils/doctor_http.js";
import { formatHealthSummary } from "../utils/health_summary.js";
import { describeApiError, revealMessage } from "../utils/api_error_text.js";
import { bindAdminTokenField } from "../utils/doctor_admin_token.js";
import { judgeSanitizerUrl } from "../doctor_rendering.js";
import { escapeHtml } from "../utils/doctor_chat_markup.js";
import { iconSvg } from "../utils/doctor_icons.js";
import { t as textOr } from "../utils/i18n_fallback.js";

let isPreactMode = false;

function escapeRegexLiteral(text) {
    return String(text || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function deriveSuggestionText(ctx) {
    const raw = ctx?.suggestion;
    if (!raw) return '';
    if (typeof raw === 'string') return raw;
    if (typeof raw === 'object') return raw.message || raw.summary || '';
    return '';
}

// ═══════════════════════════════════════════════════════════════
// ISLAND REGISTRATION (5C.1)
// ═══════════════════════════════════════════════════════════════

register({
    id: 'stats',
    isEnabled: () => isPreactEnabled(),
    render: async (container, props) => {
        const success = await renderStatisticsIsland(container, props, { replace: true });
        if (!success) throw new Error('StatisticsIsland render returned false');
    },
    unmount: (container) => {
        unmountStatisticsIsland();
    },
    fallbackRender: (container, error) => {
        renderVanilla(container);
    },
    onError: (error) => {
        console.warn('[StatsTab] Island error:', error?.message);
    }
});

// ═══════════════════════════════════════════════════════════════
// TAB RENDER & ACTIVATE
// ═══════════════════════════════════════════════════════════════

export async function render(container) {
    const doctorUI = app.Doctor;

    // F23: the statistics pane opts into the design surface here and nowhere else (the surface class scopes every
    // primitive of web/doctor_theme.css). It is set before the first mount so that both renderers draw inside it.
    container.classList.add('doctor-surface');

    // 5C.1: Use registry for mount - it handles Preact and fallback automatically
    isPreactMode = false;

    // Try Preact Island via Registry
    const success = await mount('stats', container, { uiText: doctorUI.uiText });

    if (success) {
        isPreactMode = true;
        // 5B.1: Set island active flag to gate DoctorUI DOM updates
        doctorUI.statsIslandActive = true;
        doctorUI.sidebarStatsPanel = null;
    } else {
        // 5B.1: Ensure flag is false when Preact fails
        // Note: fallbackRender was already called by registry
        doctorUI.statsIslandActive = false;
    }

    return () => {
        doctorUI.statsIslandActive = false;
        doctorUI.sidebarStatsPanel = null;
        if (isPreactMode) {
            unmountStatisticsIsland();
            isPreactMode = false;
        }
    };
}

export function onActivate() {
    const doctorUI = app.Doctor;

    // Refresh for Vanilla only when running in vanilla mode.
    if (!isPreactMode && typeof doctorUI.renderStatistics === 'function') {
        doctorUI.renderStatistics();
    }

    // Refresh for Preact
    // Dispatch event to trigger refresh in island
    if (isPreactMode) {
        window.dispatchEvent(new CustomEvent('doctor-refresh-stats'));
    }
}

// ═══════════════════════════════════════════════════════════════
// VANILLA RENDERER (fallback of the island)
// ═══════════════════════════════════════════════════════════════
//
// F23: the fallback draws the same column as the island, from the same builder strings, for the sections it has today
// (no resolution bar, mark-as actions or diagnostics). The data-only rows start as empty placeholders with their ids
// and are filled by `doctorUI.renderStatisticsBlocks`; the trust, telemetry and feedback rows are built here once.

const TRUST_TONES = { trusted: 'ok', unsigned: 'warn', untrusted: 'error', blocked: 'error' };

/** A text of the current table of `doctorUI`, with a fallback for a key the table lacks. */
function sayOf(doctorUI, key, fallback) {
    return textOr(doctorUI.uiText, key, fallback);
}

function renderVanilla(container) {
    const doctorUI = app.Doctor;
    const say = (key, fallback) => sayOf(doctorUI, key, fallback);

    const column = document.createElement('div');
    column.id = 'doctor-stats-column';
    column.className = 'doctor-stats-column';

    column.innerHTML = `
        <div id="doctor-stats-header"></div>
        <div id="doctor-stats-metrics" class="doctor-card"><div class="doctor-stats-tiles"></div></div>
        <div id="doctor-top-patterns"></div>
        <div id="doctor-category-breakdown" hidden></div>
        <div id="doctor-trust-health-panel" class="doctor-card">
            <div class="doctor-stats-card-head">
                <h3 class="doctor-stats-card-title">${escapeHtml(say('trust_health_title', 'Trust & Health'))}</h3>
                <span class="doctor-stats-spacer"></span>
                <button id="doctor-trust-health-refresh-btn" type="button" class="doctor-btn">${iconSvg('refresh')}<span>${escapeHtml(say('refresh_btn', 'Refresh'))}</span></button>
            </div>
            <div id="doctor-trust-rows" class="doctor-stats-trust-slot">
                <div id="doctor-health-output" class="doctor-stats-output doctor-stats-output--meta">${escapeHtml(say('trust_health_hint', 'Fetch /doctor/health and plugin trust report (scan-only).'))}</div>
                <div id="doctor-plugins-output" class="doctor-stats-output" hidden></div>
            </div>
        </div>
        <div id="doctor-telemetry-panel" class="doctor-card">
            <div class="doctor-stats-switch-row">
                <span class="doctor-stats-switch-row__text">
                    <span class="doctor-stats-label">${escapeHtml(say('telemetry_label', 'Anonymous Telemetry'))}</span>
                    <span class="doctor-stats-hint">${escapeHtml(say('telemetry_description', 'Send anonymous usage data to help improve Doctor'))}</span>
                </span>
                <button id="doctor-telemetry-toggle" type="button" role="switch" class="doctor-switch" aria-checked="false" aria-label="${escapeHtml(say('telemetry_label', 'Anonymous Telemetry'))}"><span class="doctor-switch__knob"></span></button>
            </div>
            <div id="doctor-telemetry-stats" class="doctor-stats-hint">${escapeHtml(say('telemetry_upload_none', 'Upload destination: None (local only)'))}</div>
            <div class="doctor-stats-actions">
                <button id="doctor-telemetry-view-btn" type="button" class="doctor-btn">${escapeHtml(say('telemetry_view_buffer', 'View Buffer'))}</button>
                <button id="doctor-telemetry-export-btn" type="button" class="doctor-btn">${escapeHtml(say('telemetry_export', 'Export'))}</button>
                <button id="doctor-telemetry-clear-btn" type="button" class="doctor-btn doctor-btn--danger">${escapeHtml(say('telemetry_clear_all', 'Clear All'))}</button>
            </div>
            <p id="doctor-telemetry-message" class="doctor-stats-note" role="status" hidden></p>
        </div>
        <details id="doctor-feedback-panel" class="doctor-card doctor-disclosure doctor-stats-feedback">
            <summary class="doctor-stats-feedback__summary">
                <span class="doctor-stats-icon doctor-stats-feedback__lead">${iconSvg('chat')}</span>
                <span class="doctor-stats-feedback__text">
                    <span class="doctor-stats-label">${escapeHtml(say('feedback_quick_title', 'Quick Community Feedback (GitHub PR)'))}</span>
                    <span class="doctor-stats-hint">${escapeHtml(say('feedback_quick_hint', 'Create a sanitized feedback PR with pattern candidate + verified suggestion. Server-side GitHub token required for submit.'))}</span>
                </span>
                <span class="doctor-stats-icon">${iconSvg('chevronRight')}</span>
            </summary>
            <div class="doctor-stats-feedback__body">
                <div class="doctor-stats-feedback__pair">
                    <input id="doctor-feedback-pattern-id" class="doctor-field" placeholder="${escapeHtml(say('feedback_pattern_id_placeholder', 'pattern id'))}" />
                    <span class="doctor-stats-select">
                        <select id="doctor-feedback-category" class="doctor-select">
                            <option value="generic">generic</option>
                            <option value="workflow">workflow</option>
                            <option value="memory">memory</option>
                            <option value="model_loading">model_loading</option>
                            <option value="framework">framework</option>
                            <option value="validation">validation</option>
                            <option value="type">type</option>
                            <option value="execution">execution</option>
                        </select>
                        <span aria-hidden="true">${iconSvg('chevronDown', { className: 'doctor-select__chevron doctor-stats-select__chevron' })}</span>
                    </span>
                </div>
                <div class="doctor-stats-feedback__pair doctor-stats-feedback__pair--wide">
                    <textarea id="doctor-feedback-pattern-regex" class="doctor-field" rows="2" placeholder="${escapeHtml(say('feedback_regex_placeholder', 'Regex pattern'))}"></textarea>
                    <input id="doctor-feedback-priority" class="doctor-field" type="number" min="1" max="100" value="60" />
                </div>
                <textarea id="doctor-feedback-suggestion" class="doctor-field" rows="3" placeholder="${escapeHtml(say('feedback_suggestion_placeholder', 'Verified suggestion / fix notes'))}"></textarea>
                <div class="doctor-stats-feedback__bar">
                    <label class="doctor-stats-feedback__check">
                        <input id="doctor-feedback-include-stats" type="checkbox" checked />
                        ${escapeHtml(say('feedback_include_stats_label', 'Include statistics snapshot (30d)'))}
                    </label>
                    <button id="doctor-feedback-autofill-btn" type="button" class="doctor-btn"><span class="doctor-stats-icon">${iconSvg('refresh')}</span><span>${escapeHtml(say('feedback_autofill_btn', 'Autofill from latest error'))}</span></button>
                </div>
                <input id="doctor-feedback-admin-token" class="doctor-field" type="password" placeholder="${escapeHtml(say('feedback_admin_token_placeholder', 'Admin token (optional if loopback/no DOCTOR_ADMIN_TOKEN)'))}" />
                <div class="doctor-stats-feedback__buttons">
                    <button id="doctor-feedback-preview-btn" type="button" class="doctor-btn">${escapeHtml(say('feedback_preview_btn', 'Preview Sanitized Payload'))}</button>
                    <button id="doctor-feedback-submit-btn" type="button" class="doctor-btn doctor-btn--primary">${escapeHtml(say('feedback_submit_btn', 'Create GitHub PR'))}</button>
                </div>
                <div id="doctor-feedback-status" class="doctor-stats-note doctor-stats-note--ok" role="status"></div>
                <pre id="doctor-feedback-preview-output" class="doctor-stats-feedback__preview">${escapeHtml(say('feedback_preview_empty', 'Preview output will appear here.'))}</pre>
            </div>
        </details>
        <div id="doctor-stats-reset-row"></div>
        <p id="doctor-stats-reset-message" class="doctor-stats-note" role="status" hidden></p>
    `;

    container.appendChild(column);
    doctorUI.sidebarStatsPanel = column;

    // A new column has new placeholders: forget what the previous column was last drawn with.
    doctorUI.statsBlockMarkup = {};
    // Fill the placeholders at once (labels, empty lists), then fetch the numbers.
    if (typeof doctorUI.renderStatisticsBlocks === 'function') {
        doctorUI.renderStatisticsBlocks(null);
    }

    // Wire up the header and reset row (delegated), the F16 community feedback panel, the trust and health button and
    // the telemetry controls.
    setupStatsActionHandlers(column, doctorUI);
    setupCommunityFeedbackHandlers(column, doctorUI);
    setupTrustHealthHandlers(column, doctorUI);
    setupTelemetryHandlers(column, doctorUI);

    if (typeof doctorUI.renderStatistics === 'function') {
        doctorUI.renderStatistics();
    }
}

// ═══════════════════════════════════════════════════════════════
// REFRESH AND RESET HANDLERS (R16)
// ═══════════════════════════════════════════════════════════════

/**
 * The refresh button (header) and the reset button (last row) live in builder strings that `renderStatisticsBlocks`
 * re-creates when their text changes, so the handler is delegated on the column and looks the action up in a fixed table.
 * A busy reset button is `aria-disabled` (not `disabled`), which keeps its keyboard focus.
 */
function setupStatsActionHandlers(column, doctorUI) {
    const message = column.querySelector('#doctor-stats-reset-message');
    const say = (key, fallback) => sayOf(doctorUI, key, fallback);

    const showMessage = (text, type) => {
        if (!message) return;
        message.textContent = text;
        message.className = type === 'ok' ? 'doctor-stats-note doctor-stats-note--ok' : 'doctor-stats-note doctor-stats-note--error';
        message.hidden = false;
        // The line is under the last block of the column, so it is revealed for a refusal and for a success alike.
        revealMessage(message);
        // A refusal is a sentence to read; a confirmation is a glance.
        setTimeout(() => { message.hidden = true; }, type === 'ok' ? 3000 : 8000);
    };

    const reset = async (button) => {
        if (!confirm(say('stats_reset_confirm', 'Reset statistics? This will clear all error history.'))) return;
        button.setAttribute('aria-disabled', 'true');
        try {
            const result = await DoctorAPI.resetStatistics();
            if (result.success) {
                showMessage(say('stats_reset_success', 'Statistics reset successfully'), 'ok');
                // Refresh stats
                if (typeof doctorUI.renderStatistics === 'function') {
                    doctorUI.renderStatistics();
                }
            } else {
                showMessage(describeApiError(result, doctorUI?.uiText, say('stats_reset_failed', 'Failed to reset statistics')), 'error');
            }
        } catch (e) {
            showMessage(say('stats_reset_failed', 'Failed to reset statistics'), 'error');
        } finally {
            // The row may have been re-created meanwhile: clear the busy mark on the live button.
            const live = column.querySelector('#doctor-stats-reset-btn');
            if (live) live.removeAttribute('aria-disabled');
        }
    };

    const actions = {
        refresh: () => {
            if (typeof doctorUI.renderStatistics === 'function') {
                doctorUI.renderStatistics();
            }
        },
        reset,
    };

    column.addEventListener('click', (event) => {
        const control = event.target && event.target.closest ? event.target.closest('[data-action]') : null;
        if (!control || !column.contains(control) || control.getAttribute('aria-disabled') === 'true') return;
        const name = control.dataset.action;
        if (Object.hasOwn(actions, name)) actions[name](control);
    });
}

// IMPORTANT: a failed reply is never printed whole: it holds the bare error code. Only the field errors are shown.
function fieldErrorText(result) {
    const errors = result?.field_errors;
    return errors && Object.keys(errors).length ? JSON.stringify(errors, null, 2) : '';
}

function setupCommunityFeedbackHandlers(container, doctorUI) {
    const patternIdInput = container.querySelector('#doctor-feedback-pattern-id');
    const categorySelect = container.querySelector('#doctor-feedback-category');
    const regexInput = container.querySelector('#doctor-feedback-pattern-regex');
    const priorityInput = container.querySelector('#doctor-feedback-priority');
    const suggestionInput = container.querySelector('#doctor-feedback-suggestion');
    const includeStatsInput = container.querySelector('#doctor-feedback-include-stats');
    const adminTokenInput = container.querySelector('#doctor-feedback-admin-token');
    if (adminTokenInput) bindAdminTokenField(adminTokenInput);
    const autofillBtn = container.querySelector('#doctor-feedback-autofill-btn');
    const previewBtn = container.querySelector('#doctor-feedback-preview-btn');
    const submitBtn = container.querySelector('#doctor-feedback-submit-btn');
    const statusDiv = container.querySelector('#doctor-feedback-status');
    const previewOutput = container.querySelector('#doctor-feedback-preview-output');

    if (!patternIdInput || !regexInput || !suggestionInput || !previewBtn || !submitBtn) return;

    const say = (key, fallback) => sayOf(doctorUI, key, fallback);

    const getSeed = () => {
        const ctx = doctorUI.lastErrorData || {};
        const summary = (ctx.error_summary || ctx.last_error || ctx.error || '').trim();
        const seedLine = (summary.split('\n').find(Boolean) || 'RuntimeError').slice(0, 180);
        return {
            patternId: 'community_user_feedback',
            category: 'generic',
            regex: escapeRegexLiteral(seedLine || 'RuntimeError'),
            suggestion: deriveSuggestionText(ctx),
            errorContext: ctx,
        };
    };

    // IMPORTANT (S34): the status line is built from text nodes and a created anchor, never from innerHTML.
    // Its text comes from responses (`result.error`, `e.message`) and the pull-request address comes from the
    // server's GitHub reply; either one holding markup or a javascript: address must stay inert.
    const setStatus = (text, type = 'success', linkUrl = null) => {
        if (!statusDiv) return;
        statusDiv.className = type === 'error' ? 'doctor-stats-note doctor-stats-note--error' : 'doctor-stats-note doctor-stats-note--ok';
        statusDiv.textContent = '';
        if (!linkUrl) {
            statusDiv.textContent = text || '';
            // A refusal never carries a link; only preview and submit set one, and both follow a click.
            if (type === 'error') revealMessage(statusDiv);
            return;
        }
        const href = judgeSanitizerUrl(linkUrl, 'a');
        if (!href) {
            statusDiv.textContent = (text || '') + ': ' + linkUrl;
            return;
        }
        const link = document.createElement('a');
        link.setAttribute('href', href);
        link.setAttribute('target', '_blank');
        link.setAttribute('rel', 'noopener noreferrer');
        link.className = 'doctor-stats-feedback__link';
        link.textContent = href;
        statusDiv.append(document.createTextNode((text || '') + ': '), link);
    };

    const buildPayload = async () => {
        const includeStats = !!includeStatsInput?.checked;
        let statsSnapshot = null;
        if (includeStats) {
            const statsResult = await DoctorAPI.getStatistics(30);
            if (statsResult?.success) {
                statsSnapshot = { ...(statsResult.statistics || {}), time_range_days: 30 };
            }
        }
        return {
            pattern_candidate: {
                id: patternIdInput.value,
                regex: regexInput.value,
                category: categorySelect?.value || 'generic',
                priority: Number(priorityInput?.value || 60),
                notes: 'Submitted via Doctor F16 Quick Community Feedback',
            },
            suggestion_candidate: {
                language: 'en',
                message: suggestionInput.value,
            },
            error_context: (doctorUI.lastErrorData || {}),
            include_stats: includeStats,
            stats_snapshot: statsSnapshot,
        };
    };

    const fillFromLatest = () => {
        const seed = getSeed();
        if (!patternIdInput.value) patternIdInput.value = seed.patternId;
        patternIdInput.value = seed.patternId;
        categorySelect.value = seed.category;
        regexInput.value = seed.regex;
        if (seed.suggestion) suggestionInput.value = seed.suggestion;
        if (previewOutput) previewOutput.textContent = say('feedback_preview_empty', 'Preview output will appear here.');
        setStatus('');
    };

    autofillBtn?.addEventListener('click', fillFromLatest);
    fillFromLatest();

    previewBtn.addEventListener('click', async () => {
        previewBtn.disabled = true;
        submitBtn.disabled = true;
        previewBtn.textContent = say('feedback_previewing_btn', 'Previewing...');
        setStatus('');
        try {
            const payload = await buildPayload();
            const result = await DoctorAPI.previewCommunityFeedback(payload);
            if (result?.success) {
                if (previewOutput) previewOutput.textContent = JSON.stringify(result.preview, null, 2);
                const warnCount = (result.warnings || []).length;
                if (warnCount > 0) {
                    const warnTemplate = say('feedback_preview_ready_warnings', '');
                    const warnText = warnTemplate
                        ? warnTemplate.replace('{0}', warnCount)
                        : 'Preview ready (' + warnCount + ' warning' + (warnCount > 1 ? 's' : '') + ')';
                    setStatus(warnText);
                } else {
                    setStatus(say('feedback_preview_ready', 'Preview ready'));
                }
            } else {
                if (previewOutput) previewOutput.textContent = fieldErrorText(result);
                setStatus(describeApiError(result, doctorUI?.uiText, say('feedback_preview_failed', 'Preview failed')), 'error');
            }
        } catch (e) {
            setStatus(e?.message || say('feedback_preview_failed', 'Preview failed'), 'error');
        } finally {
            previewBtn.disabled = false;
            submitBtn.disabled = false;
            previewBtn.textContent = say('feedback_preview_btn', 'Preview Sanitized Payload');
        }
    });

    submitBtn.addEventListener('click', async () => {
        previewBtn.disabled = true;
        submitBtn.disabled = true;
        submitBtn.textContent = say('feedback_submitting_btn', 'Creating PR...');
        setStatus('');
        try {
            const payload = await buildPayload();
            const result = await DoctorAPI.submitCommunityFeedback(payload);
            if (result?.success) {
                const prUrl = result?.github?.pr_url;
                const successText = say('feedback_submit_success', 'GitHub PR created');
                if (prUrl) {
                    setStatus(successText, 'success', prUrl);
                } else {
                    setStatus(successText);
                }
                if (previewOutput && result.preview) previewOutput.textContent = JSON.stringify(result.preview, null, 2);
            } else {
                const details = fieldErrorText(result);
                if (previewOutput && details) previewOutput.textContent = details;
                setStatus(describeApiError(result, doctorUI?.uiText, say('feedback_submit_failed', 'Submit failed')), 'error');
            }
        } catch (e) {
            setStatus(e?.message || say('feedback_submit_failed', 'Submit failed'), 'error');
        } finally {
            previewBtn.disabled = false;
            submitBtn.disabled = false;
            submitBtn.textContent = say('feedback_submit_btn', 'Create GitHub PR');
        }
    });
}

// ═══════════════════════════════════════════════════════════════
// TRUST & HEALTH HANDLERS (Moved from Settings tab)
// ═══════════════════════════════════════════════════════════════

function setupTrustHealthHandlers(container, doctorUI) {
    const trustHealthBtn = container.querySelector('#doctor-trust-health-refresh-btn');
    // The two board rows (健康檢查 with a status chip, 插件信任報告) exist only after a refresh: the fetch is on demand, as it
    // always was, and before it only the hint shows. The island draws the same rows from a template.
    // Hook contract: the two output ids exist exactly once at every moment (the placeholders in the slot before the first refresh,
    // the rows' own after it); see the island's TrustHealthSection.
    const rowsSlot = container.querySelector('#doctor-trust-rows');

    // Server text only ever reaches the page as a text node.
    const node = (tag, className, text) => {
        const el = document.createElement(tag);
        if (className) el.className = className;
        if (text !== undefined) el.textContent = text;
        return el;
    };

    const renderTrustBadge = (trust) => node('span', 'doctor-chip doctor-chip--' + (TRUST_TONES[trust] || 'neutral'), trust || 'unknown');

    const buildHealthRow = (healthData, healthText) => {
        const row = node('div', 'doctor-row doctor-stats-trust-row');
        row.dataset.row = 'health';
        let tone = 'warn';
        let chipText = 'unknown';
        if (healthData.error) {
            tone = 'error';
            chipText = sayOf(doctorUI, 'trust_status_error', 'Error');
        } else {
            const status = healthData.last_analysis?.pipeline_status;
            tone = status === 'ok' ? 'ok' : 'warn';
            chipText = status === 'ok' ? sayOf(doctorUI, 'trust_status_ok', 'OK') : (status || 'unknown');
        }
        const chip = node('span', 'doctor-chip doctor-chip--' + tone, chipText);
        chip.id = 'doctor-health-status';
        const detail = node('div', 'doctor-stats-output doctor-stats-output--detail doctor-stats-output--meta', healthText);
        detail.id = 'doctor-health-output';
        row.append(node('span', 'doctor-stats-label', sayOf(doctorUI, 'trust_row_health', 'Health check')), chip, detail);
        return row;
    };

    const buildPluginsRow = (pluginsRes) => {
        const row = node('div', 'doctor-row doctor-stats-trust-row');
        row.dataset.row = 'plugins';
        const output = node('div', 'doctor-stats-output doctor-stats-output--inline');
        output.id = 'doctor-plugins-output';
        if (pluginsRes?.success && pluginsRes.plugins) {
            const payload = pluginsRes.plugins;
            const items = payload.plugins || [];
            if (!items.length) {
                output.textContent = sayOf(doctorUI, 'plugins_none_found', 'No plugins found.');
            } else {
                output.className = 'doctor-stats-output doctor-stats-output--detail';
                const enabled = payload.config?.enabled ? 'enabled' : 'disabled';
                const allowlistCount = payload.config?.allowlist_count ?? 0;
                const sigRequired = payload.config?.signature_required ? 'required' : 'optional';
                output.appendChild(node('div', 'doctor-stats-hint', 'Plugins: ' + enabled + ', allowlist=' + allowlistCount + ', signature=' + sigRequired));
                const list = node('div', 'doctor-stats-plugins');
                items.slice(0, 10).forEach((p) => {
                    const entry = node('div', 'doctor-stats-plugin');
                    const text = node('div', 'doctor-stats-plugin__text');
                    text.append(
                        node('div', 'doctor-stats-plugin__name', p.plugin_id || p.file || 'unknown'),
                        node('div', 'doctor-stats-plugin__file', (p.file || '') + (p.reason ? ' \u00b7 ' + p.reason : '')),
                    );
                    entry.append(renderTrustBadge(p.trust), text);
                    list.appendChild(entry);
                });
                output.appendChild(list);
                const trustCounts = payload.trust_counts || {};
                output.appendChild(node('div', 'doctor-stats-hint', 'Trust counts: ' + (Object.entries(trustCounts).map(([k, v]) => k + '=' + v).join(', ') || 'none')));
            }
        } else if (pluginsRes) {
            output.textContent = 'Plugins: ' + describeApiError(pluginsRes, doctorUI?.uiText, 'Failed to load /doctor/plugins');
        }
        row.append(node('span', 'doctor-stats-label', sayOf(doctorUI, 'trust_row_plugins', 'Plugin trust report')), output);
        return row;
    };

    const showRows = (healthData, healthText, pluginsRes) => {
        const wrap = node('div', 'doctor-stats-trust-rows');
        wrap.append(buildHealthRow(healthData, healthText), buildPluginsRow(pluginsRes));
        // replaceChildren drops the placeholders (the hint line in the health output and the hidden plugins output), so each of
        // the two ids exists once (the rows carry them) and the hint is one line at any time: the meta line above the rows.
        const hint = node('p', 'doctor-stats-hint', sayOf(doctorUI, 'trust_health_hint', 'Fetch /doctor/health and plugin trust report (scan-only).'));
        hint.dataset.role = 'trust-hint';
        rowsSlot.replaceChildren(hint, wrap);
    };

    const refreshTrustHealth = async () => {
        if (!trustHealthBtn || !rowsSlot) return;

        trustHealthBtn.disabled = true;

        try {
            // Both requests go out together and both rows are written together, so the health line never changes
            // before the plugin list is there.
            const [healthRes, pluginsRes] = await Promise.all([DoctorAPI.getHealth(), DoctorAPI.getPluginsReport()]);
            if (healthRes?.success && healthRes.health) {
                showRows(healthRes.health, formatHealthSummary(healthRes.health), pluginsRes);
            } else {
                const failed = { error: describeApiError(healthRes, doctorUI?.uiText, 'Failed to load /doctor/health') };
                showRows(failed, formatHealthSummary(failed), pluginsRes);
            }
        } catch (e) {
            const failed = { error: e?.message || 'error' };
            showRows(failed, formatHealthSummary(failed), null);
        } finally {
            trustHealthBtn.disabled = false;
        }
    };

    if (trustHealthBtn) {
        trustHealthBtn.onclick = () => refreshTrustHealth();
    }
}

// ═══════════════════════════════════════════════════════════════
// TELEMETRY HANDLERS (Moved from Settings tab)
// ═══════════════════════════════════════════════════════════════

function setupTelemetryHandlers(container, doctorUI) {
    const telemetryToggle = container.querySelector('#doctor-telemetry-toggle');
    const telemetryStats = container.querySelector('#doctor-telemetry-stats');
    const telemetryMessage = container.querySelector('#doctor-telemetry-message');
    const telemetryViewBtn = container.querySelector('#doctor-telemetry-view-btn');
    const telemetryClearBtn = container.querySelector('#doctor-telemetry-clear-btn');
    const telemetryExportBtn = container.querySelector('#doctor-telemetry-export-btn');

    // The switch is the F20 primitive: its state is `aria-checked`, and the knob moves by the stylesheet.
    const setEnabled = (enabled) => {
        if (telemetryToggle) telemetryToggle.setAttribute('aria-checked', enabled ? 'true' : 'false');
    };

    const flash = (text, type) => {
        if (!telemetryMessage) return;
        telemetryMessage.textContent = text;
        telemetryMessage.className = type === 'ok' ? 'doctor-stats-note doctor-stats-note--ok' : 'doctor-stats-note doctor-stats-note--error';
        telemetryMessage.hidden = false;
        if (type !== 'ok') revealMessage(telemetryMessage);
        setTimeout(() => { telemetryMessage.hidden = true; }, type === 'ok' ? 1500 : 8000);
    };

    // One meta line above the buttons: the buffer count and the upload destination (ST-09).
    const withDestination = (countText) => countText + ' \u00b7 ' + sayOf(doctorUI, 'telemetry_upload_none', 'Upload destination: None (local only)');

    const updateTelemetryStats = async () => {
        if (!telemetryStats) return;
        try {
            const res = await doctorFetch('/doctor/telemetry/status');
            const data = await res.json();
            if (data.success) {
                setEnabled(!!data.enabled);
                const count = data.stats?.count || 0;
                telemetryStats.textContent = withDestination(sayOf(doctorUI, 'telemetry_buffer_count', '').replace('{n}', count) || 'Currently buffered: ' + count + ' events');
            }
        } catch (e) {
            telemetryStats.textContent = withDestination('Status unavailable');
        }
    };

    if (telemetryToggle) {
        telemetryToggle.onclick = async () => {
            try {
                const res = await doctorFetch('/doctor/telemetry/toggle', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ enabled: telemetryToggle.getAttribute('aria-checked') !== 'true' })
                });
                const data = await res.json();
                // IMPORTANT: a refused request carries no `enabled`; taking it would show the switch as off.
                if (!data.success) {
                    flash(describeApiError(data, doctorUI?.uiText, sayOf(doctorUI, 'status_update_failed', 'Failed to update status')), 'error');
                    return;
                }
                setEnabled(!!data.enabled);
                updateTelemetryStats();
            } catch (e) {
                console.error('[ComfyUI-Doctor] Telemetry toggle error:', e);
                flash(sayOf(doctorUI, 'status_update_failed', 'Failed to update status'), 'error');
            }
        };
    }

    if (telemetryViewBtn) {
        telemetryViewBtn.onclick = async () => {
            try {
                const res = await doctorFetch('/doctor/telemetry/buffer');
                const data = await res.json();
                if (data.success) {
                    const events = data.events || [];
                    const content = events.length > 0
                        ? JSON.stringify(events.slice(-20), null, 2)
                        : 'No events buffered';
                    alert('Telemetry Buffer (' + events.length + ' events):\n\n' + content.slice(0, 2000));
                }
            } catch (e) {
                alert('Failed to load buffer');
            }
        };
    }

    if (telemetryClearBtn) {
        telemetryClearBtn.onclick = async () => {
            if (!confirm(sayOf(doctorUI, 'telemetry_confirm_clear', 'Clear all telemetry data?'))) {
                return;
            }
            try {
                const res = await doctorFetch('/doctor/telemetry/clear', { method: 'POST' });
                const data = await res.json();
                if (data.success) {
                    flash(sayOf(doctorUI, 'telemetry_cleared', 'Telemetry buffer cleared'), 'ok');
                    updateTelemetryStats();
                } else {
                    flash(describeApiError(data, doctorUI?.uiText, sayOf(doctorUI, 'status_update_failed', 'Failed to update status')), 'error');
                }
            } catch (e) {
                flash(sayOf(doctorUI, 'status_update_failed', 'Failed to update status'), 'error');
            }
        };
    }

    if (telemetryExportBtn) {
        telemetryExportBtn.onclick = async () => {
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
                flash(sayOf(doctorUI, 'status_update_failed', 'Failed to update status'), 'error');
            }
        };
    }

    // Load telemetry status on init
    updateTelemetryStats();
}
