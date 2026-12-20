/**
 * Preact component for ComfyUI-Doctor Chat Interface.
 * Implements full chat functionality including streaming, markdown, code highlighting, and fix suggestions.
 * This is the only chat panel; tabs/chat_tab.js renders the vanilla fallback when Preact is unavailable.
 */

import { app } from "../../scripts/app.js";
import { getDoctorBooleanSetting, getDoctorSetting } from "./comfyui_frontend_compat.js";
import { buildChatErrorContext } from './chat_workflow_context.js';
import { loadPreact, isPreactEnabled } from './preact-loader.js';
import { DoctorAPI } from './doctor_api.js';
import { FixHandler } from './doctor_fix_handler.js';
// 5C.2: Use read-only selectors
import {
    getMessages, getWorkflowContext, getSettings, getIsProcessing, getSanitizationMetadata,
    onMessagesChanged, onStateChanged
} from './doctor_selectors.js';
// 5C.2: Use actions for state mutations (separate from selectors)
import {
    refreshSettings, addMessage, clearMessages, setProcessing, setState
} from './doctor_actions.js';
// 5C.3: Use shared rendering utilities
import {
    loadRenderingAssets, sanitizeHtml, highlightCodeBlocks, addCopyButtons
} from './doctor_rendering.js';
import {
    applyProviderQuickSwitch,
    getProviderQuickSwitchState,
} from './llm_provider_quick_switch.js';
// R5: Error Boundaries
import { createErrorBoundaryAsync } from './ErrorBoundary.js';
import { isDoctorErrorBoundariesEnabled } from './comfyui_frontend_compat.js';
import { fixContextFromRecord } from './utils/workflow_ownership.js';
import { buildChatHistory } from './utils/chat_history.js';
import { describeLlmError } from './utils/llm_error_text.js';
import { t } from './utils/i18n_fallback.js';
import { iconSvg } from './utils/doctor_icons.js';
import {
    aiHeaderInnerHtml, chatEmptyStateKind, emptyStateInnerHtml, errorCardHtml, formatClock, privacyChipsHtml,
    providerSelectInnerHtml, summarizeError, wireErrorCard,
} from './utils/doctor_chat_markup.js';

// Shared State
let preactModules = null;
let fixHandler = null;
// Set by the mounted island: re-reads the include-workflow setting that decides whether the hint shows.
let refreshWorkflowHint = null;

const PENDING_REPLY = '...';

function updateMessage(id, patch) {
    const messages = getMessages();
    if (!messages.some((m) => m.id === id)) return;
    setState({ messages: messages.map((m) => (m.id === id ? { ...m, ...patch } : m)) });
}

/**
 * Final notice for a finished chat request, or null when the streamed reply stands as is.
 * `DoctorAPI.streamChat` reports failures through its callback and never rethrows, so the outcome
 * is decided here from the abort signal, the reported failure and the streamed content.
 */
function describeChatOutcome({ aborted, stoppedByUser, failure, content }, uiText) {
    if (aborted) {
        return stoppedByUser
            ? { role: 'system', content: t(uiText, 'generation_stopped_user', 'Generation stopped by user.') }
            : null;
    }
    const streamError = t(uiText, 'stream_error', 'Stream Error');
    let detail = '';
    if (failure) {
        const message = typeof failure?.message === 'string' ? failure.message : String(failure);
        detail = describeLlmError(message, uiText) || streamError;
    } else if (!content) {
        detail = streamError;
    }
    return detail ? { role: 'error', content: `${t(uiText, 'chat_error', 'Chat error')}: ${detail}` } : null;
}

function finishPendingReply(id, content, outcome) {
    const messages = getMessages();
    if (!messages.some((m) => m.id === id)) return; // history was cleared meanwhile
    if (content) {
        if (outcome) addMessage(outcome.role, outcome.content);
        return;
    }
    setState({
        messages: outcome
            ? messages.map((m) => (m.id === id ? { ...m, role: outcome.role, content: outcome.content } : m))
            : messages.filter((m) => m.id !== id),
    });
}

// 5C.3: Local loadAssets, loadScript, sanitizeHtml removed - using shared doctor_rendering.js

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
// COMPONENTS
// =========================================================

function buildAutoAnalysisPrompt(workflowContext, uiText) {
    const nodeName = workflowContext?.node_context?.node_name || 'Unknown';
    const nodeClass = workflowContext?.node_context?.node_class || 'Unknown';
    const nodeLabel = `${nodeName} (${nodeClass})`;
    const errorSummary = workflowContext?.error_summary || summarizeError(workflowContext?.last_error);

    const template = uiText?.analyze_prompt_label
        || 'Analyze this error and provide debugging suggestions:\n\n**Error:** {0}\n**Node:** {1}';

    // R14: Avoid sending the entire traceback as a user message.
    // The backend already receives full `error_context` and builds a system prompt (PromptComposer).
    return template
        .replace('{0}', errorSummary || 'Unknown Error')
        .replace('{1}', nodeLabel);
}

/**
 * The three parts of the privacy row, drawn from the shared markup builders so the fallback renderer draws
 * the same structure (CH-09). State is the `hidden` attribute and attributes of the markup, never inline style.
 */
function SanitizationStatus({ metadata, uiText }) {
    const { html } = preactModules;
    // Always render the container for E2E compatibility; without metadata it is hidden and empty.
    const chips = privacyChipsHtml(metadata, uiText);
    return html`<div id="doctor-sanitization-status" class="doctor-chat-privacy__chips sanitization-status" hidden=${!chips} dangerouslySetInnerHTML=${{ __html: chips }}></div>`;
}

function ErrorContextCard({ workflowContext, uiText, onAnalyze }) {
    const { html, useEffect, useRef } = preactModules;
    const rootRef = useRef(null);
    const markup = errorCardHtml(workflowContext, uiText);

    // The markup is set by `dangerouslySetInnerHTML` (every dynamic value is escaped in the builder); the behavior
    // is attached afterwards. IMPORTANT: re-attach whenever the markup or a handler changes, because a new
    // markup string replaces the buttons.
    useEffect(() => {
        if (!rootRef.current || !markup) return;
        wireErrorCard(rootRef.current, workflowContext, {
            uiText,
            onAnalyze,
            locate: (nodeId, context) => app?.Doctor?.locateNodeOnCanvas?.(nodeId, context),
        });
    }, [markup, workflowContext, uiText, onAnalyze]);

    // Always render the container for E2E compatibility.
    return html`<div id="doctor-error-context" class="doctor-chat-slot" ref=${rootRef} hidden=${!markup} dangerouslySetInnerHTML=${{ __html: markup }}></div>`;
}

function PrivacyRow({ metadata, uiText, providerState, disabled, onSwitch }) {
    const { html } = preactModules;
    return html`
        <div class="doctor-chat-privacy">
            <${SanitizationStatus} metadata=${metadata} uiText=${uiText} />
            <span class="doctor-chat-select"
                onChange=${(event) => { if (event.target?.id === 'doctor-provider-quick-switch') onSwitch(event.target.value); }}
                dangerouslySetInnerHTML=${{ __html: providerSelectInnerHtml(providerState, { disabled }) }}></span>
            <span id="doctor-provider-quick-status" class="doctor-sr-only">${providerState?.baseUrl || ''}</span>
        </div>
    `;
}

function MessageItem({ msg, uiText, pending = false, showRegenerate = false, onRegenerate }) {
    const { html, useState, useEffect, useRef } = preactModules;
    const contentRef = useRef(null);
    const [assetsSettled, setAssetsSettled] = useState(Boolean(window.marked));

    // Re-render once the shared asset load settles (it never rejects), so a reply that arrived first
    // switches from plain text to markdown.
    useEffect(() => {
        if (assetsSettled) return;
        loadRenderingAssets().then(() => setAssetsSettled(true));
    }, []);

    useEffect(() => {
        if (!contentRef.current) return;

        // CRITICAL: error/system bubbles carry server, provider or island status text. Render them as
        // text only (no markdown, no fix detection): failure strings must never become markup.
        if (msg.role === 'error' || msg.role === 'system') {
            contentRef.current.textContent = msg.content || '';
            return;
        }
        // The class marks a body shown as plain text, which keeps its line breaks (rendered markdown must not).
        contentRef.current.classList.toggle('doctor-chat-message--plain', !window.marked);
        // IMPORTANT: without marked (assets still loading or missing) show the reply as plain text;
        // returning early here left assistant bubbles blank.
        if (!window.marked) {
            contentRef.current.textContent = msg.content || '';
            return;
        }

        // Match vanilla behavior: allow fix buttons to appear in chat content.
        if (!fixHandler && app) {
            fixHandler = new FixHandler(app);
        }

        // Markdown Render
        const rawHtml = window.marked.parse(msg.content || '');
        // Avoid raw HTML injection from markdown.
        contentRef.current.innerHTML = sanitizeHtml(rawHtml);

        // 5C.3: Use shared highlight/copy utilities
        highlightCodeBlocks(contentRef.current);
        addCopyButtons(contentRef.current);

        // IMPORTANT: only assistant replies may offer fix buttons; user/system/error text can carry
        // pasted or reflected fix blocks. Content was replaced above, so buttons never accumulate.
        if (fixHandler && msg.role === 'assistant') {
            const fixData = fixHandler.detectFixes(msg.content || '');
            if (fixData) {
                // The reply's own workflow (captured at send time), not whichever error is stored now.
                fixHandler.renderFixButtons(contentRef.current, fixData, uiText, msg.fixContext || null);
            }
        }

    }, [msg.content, msg.role, assetsSettled]);

    // User, system and error messages are single bubbles. An answer is a card: the header and the Regenerate
    // button are siblings of the body, because the effect above replaces the body's content on every render.
    if (msg.role !== 'assistant') {
        return html`<div class="doctor-chat-message ${msg.role}" ref=${contentRef}></div>`;
    }
    return html`
        <article class="doctor-card doctor-chat-ai">
            <header class="doctor-chat-card__head" dangerouslySetInnerHTML=${{ __html: aiHeaderInnerHtml(uiText, { time: formatClock(msg.timestamp), pending }) }}></header>
            <div class="doctor-chat-message ${msg.role}" ref=${contentRef} hidden=${pending}></div>
            ${showRegenerate && html`
                <div class="doctor-btn-row doctor-btn-row--end">
                    <button type="button" id="doctor-regenerate-btn" class="doctor-btn doctor-btn--tinted" onClick=${onRegenerate}>
                        <span class="doctor-chat-icon" dangerouslySetInnerHTML=${{ __html: iconSvg('regenerate') }}></span>
                        <span class="doctor-chat-btn__label">${uiText?.regenerate_btn || 'Regenerate Last'}</span>
                    </button>
                </div>
            `}
        </article>
    `;
}

function ChatIsland({ uiText }) {
    const { html, useState, useEffect, useRef, useCallback } = preactModules;

    // ⚠️ R5: E2E test injection point (production-safe double-guard)
    const isTestHarness = window.location.pathname.includes('test-harness.html') ||
        typeof window.__testMocks !== 'undefined';
    if (isTestHarness &&
        typeof window.__testErrorInjection !== 'undefined' &&
        window.__testErrorInjection.enabled &&
        window.__testErrorInjection.throwIn === 'chat') {

        // Support custom error message for PII sanitization testing
        const errorMsg = window.__testErrorInjection.customMessage ||
            (window.__testErrorInjection.mode === 'always'
                ? 'E2E Test: Permanent chat crash'
                : 'E2E Test: One-time chat crash');

        if (window.__testErrorInjection.mode === 'always') {
            throw new Error(errorMsg);
        } else if (window.__testErrorInjection.mode === 'once') {
            window.__testErrorInjection.mode = 'off'; // One-time
            throw new Error(errorMsg);
        }
    }

    // State
    const [messages, setMessages] = useState([]);
    const [inputValue, setInputValue] = useState('');
    const [isProcessing, setIsProcessing] = useState(false);
    const [workflowContext, setWorkflowContext] = useState(null);
    const [sanitizationMetadata, setSanitizationMetadata] = useState(null);
    // True after a confirmed Clear while an error is shown: the empty state then reads "cleared" instead of "start".
    const [cleared, setCleared] = useState(false);
    const hasError = Boolean(workflowContext?.last_error);
    const errorIdentity = hasError ? `${workflowContext.timestamp}|${workflowContext.last_error}` : '';
    const [providerSwitchState, setProviderSwitchState] = useState(getProviderQuickSwitchState());
    const [includeWorkflow, setIncludeWorkflow] = useState(() => getDoctorBooleanSetting("Doctor.Behavior.IncludeWorkflowContext", false, app));

    const messagesEndRef = useRef(null);
    const abortControllerRef = useRef(null);
    const stopRequestedRef = useRef(false);
    const textareaRef = useRef(null);

    // 5C.2: Subscribe via selectors instead of direct doctorContext access
    useEffect(() => {
        // Initial load via selectors
        setMessages(getMessages());
        setWorkflowContext(getWorkflowContext());
        setSanitizationMetadata(getSanitizationMetadata());
        setProviderSwitchState(getProviderQuickSwitchState());

        // Listeners via selectors
        const msgUnsub = onMessagesChanged((msgs) => {
            setMessages([...msgs]);
        });

        const stateUnsub = onStateChanged((current) => {
            setIsProcessing(current.isProcessing || false);
            setMessages(current.messages || []);
            setProviderSwitchState(getProviderQuickSwitchState());
            // IMPORTANT: this effect has `[]` deps, so every variable it reads from the render scope is the FIRST render's
            // value (`workflowContext` here is the initial `null`). Comparing the incoming context with it lets a new error
            // through but never a withdrawn one (`null`), so the old error card stayed on screen and the empty state kept
            // following it. Set unconditionally instead: Preact skips the render when the value is identical. Do not
            // bring back a comparison of the incoming context with that render-scope variable, and do not read
            // `cleared`, `messages` or `workflowContext` here to decide a reset: the resets live in the keyed effects
            // below.
            setWorkflowContext(current.workflowContext ?? null);
            setSanitizationMetadata(current.workflowContext?.analysis_metadata?.sanitization ?? null);
        });

        return () => {
            msgUnsub();
            stateUnsub();
        };
    }, []);

    // The workflow hint follows the include-workflow setting. The setting is changed on another tab, so it is read
    // again whenever this tab is shown (`activateChatIsland`).
    useEffect(() => {
        refreshWorkflowHint = () => setIncludeWorkflow(getDoctorBooleanSetting("Doctor.Behavior.IncludeWorkflowContext", false, app));
        return () => { refreshWorkflowHint = null; };
    }, []);

    // Auto-scroll
    useEffect(() => {
        if (messagesEndRef.current) {
            messagesEndRef.current.scrollIntoView({ behavior: 'smooth' });
        }
    }, [messages, messages.length]);

    // 5C.3: Load rendering assets via shared module
    useEffect(() => {
        loadRenderingAssets();
    }, []);

    // 5B.3: Cleanup on unmount - abort active streams
    useEffect(() => {
        return () => {
            if (abortControllerRef.current) {
                abortControllerRef.current.abort();
                abortControllerRef.current = null;
            }
        };
    }, []);

    const scrollToBottom = () => {
        if (messagesEndRef.current) {
            messagesEndRef.current.scrollIntoView({ behavior: "smooth" });
        }
    };

    const runChat = useCallback(async (text) => {
        if (!text || isProcessing) return;

        // 5C.2: Refresh settings via selector
        refreshSettings();
        const privacyMode = getDoctorSetting("Doctor.Privacy.Mode", "basic", app) || "basic";

        // 1. Add User Message via selector
        addMessage('user', text);
        setProcessing(true);

        // 2. Add the pending assistant reply (settled by id once the request finishes). IMPORTANT (R88):
        // it carries which workflow and node the question was about, so its Fix buttons are judged
        // against that, not against a later error. buildChatHistory sends only role and content.
        const wfCtx = getWorkflowContext();
        const fixContext = fixContextFromRecord(wfCtx);
        const pending = addMessage('assistant', PENDING_REPLY, fixContext ? { fixContext } : {});

        // 3. Prepare Payload via selectors
        const controller = new AbortController();
        abortControllerRef.current = controller;
        stopRequestedRef.current = false;

        const settings = getSettings();
        const payload = {
            messages: buildChatHistory(getMessages(), pending.id),
            error_context: buildChatErrorContext(wfCtx),
            intent: 'chat',
            selected_nodes: [],
            api_key: settings.apiKey,
            base_url: settings.baseUrl,
            model: settings.model,
            language: settings.language,
            privacy_mode: privacyMode
        };

        let fullContent = '';
        let failure = null;

        try {
            await DoctorAPI.streamChat(
                payload,
                (chunk) => {
                    if (chunk.delta) {
                        fullContent += chunk.delta;
                        updateMessage(pending.id, { content: fullContent });
                    }
                },
                (err) => {
                    console.error("Stream error", err);
                    failure = err;
                },
                controller.signal
            );
        } catch (e) {
            failure = e;
        } finally {
            // IMPORTANT: every outcome must settle the pending reply here; streamChat never rethrows,
            // so a console-only error callback left a permanent '...' bubble.
            const outcome = describeChatOutcome({
                aborted: controller.signal.aborted,
                stoppedByUser: stopRequestedRef.current,
                failure,
                content: fullContent,
            }, uiText);
            finishPendingReply(pending.id, fullContent, outcome);
            setProcessing(false);
            if (abortControllerRef.current === controller) abortControllerRef.current = null;
        }
    }, [isProcessing, uiText]);

    const handleStop = useCallback(() => {
        if (!abortControllerRef.current) return;
        stopRequestedRef.current = true;
        abortControllerRef.current.abort();
    }, []);

    const handleSend = useCallback(async () => {
        if (!inputValue.trim() || isProcessing) return;

        const text = inputValue.trim();
        setInputValue('');

        await runChat(text);
    }, [inputValue, isProcessing, runChat]);

    // `cleared` ends when a new or changed error arrives (effect A) and when the error is gone or a message arrives
    // (effect B). IMPORTANT: B must not reset on an EMPTY message list: a confirmed Clear takes the length from N to 0 and
    // would undo the `cleared` it just set. Both effects are keyed on derived values; resetting inside the `[]`
    // subscription would read stale render-scope state (see the subscription comment).
    useEffect(() => { setCleared(false); }, [errorIdentity]);
    useEffect(() => {
        if (!hasError || messages.length > 0) setCleared(false);
    }, [hasError, messages.length]);

    const handleClear = useCallback(() => {
        if (confirm(uiText?.confirm_clear || 'Clear history?')) {
            // 5C.2: Use selector action
            clearMessages();
            // A Clear without an error leaves the idle state (no Analyze button is shown to click again).
            setCleared(hasError);
        }
        // IMPORTANT: `hasError` must stay in these deps. This callback is memoized; without it `hasError` stays the
        // first render's `false` and a confirmed Clear under an error would show "start" instead of "cleared".
    }, [uiText, hasError]);

    const handleProviderSwitch = useCallback((provider) => {
        applyProviderQuickSwitch(provider);
        setProviderSwitchState(getProviderQuickSwitchState());
    }, []);

    const handleAnalyze = useCallback(() => {
        if (!workflowContext?.last_error) return;
        const prompt = buildAutoAnalysisPrompt(workflowContext, uiText);
        runChat(prompt);
    }, [workflowContext, uiText, runChat]);

    // The composer well has a fixed height (the stylesheet's 72 px) and scrolls inside, so there is no autosize.
    const handleInput = (e) => {
        setInputValue(e.target.value);
    };

    // Regenerate asks the newest user question again as a new turn, through the same path as Send (so the same
    // request fields and the same refusals apply); the history only grows.
    const handleRegenerate = useCallback(() => {
        for (let i = messages.length - 1; i >= 0; i--) {
            if (messages[i].role === 'user') {
                runChat(messages[i].content);
                return;
            }
        }
    }, [messages, runChat]);

    const lastIndex = messages.length - 1;
    const pendingIndex = isProcessing && lastIndex >= 0 && messages[lastIndex].role === 'assistant' && messages[lastIndex].content === PENDING_REPLY
        ? lastIndex
        : -1;
    const regenerateIndex = !isProcessing && lastIndex >= 0 && messages[lastIndex].role === 'assistant'
        && messages[lastIndex].content !== PENDING_REPLY
        && messages.slice(0, lastIndex).some((m) => m.role === 'user')
        ? lastIndex
        : -1;
    const stopLabel = uiText?.stop_btn || 'Stop';

    return html`
        <div class="chat-island doctor-chat">
            <${PrivacyRow}
                metadata=${sanitizationMetadata}
                uiText=${uiText}
                providerState=${providerSwitchState}
                disabled=${isProcessing}
                onSwitch=${handleProviderSwitch}
            />
            <${ErrorContextCard} workflowContext=${workflowContext} uiText=${uiText} onAnalyze=${handleAnalyze} />

            <div id="doctor-messages" class="chat-messages">
                ${messages.length === 0 && html`
                    <div class="doctor-chat-empty" dangerouslySetInnerHTML=${{ __html: emptyStateInnerHtml(uiText, chatEmptyStateKind({ hasError, cleared })) }}></div>
                `}

                ${messages.map((msg, i) => html`
                    <${MessageItem}
                        key=${i}
                        msg=${msg}
                        uiText=${uiText}
                        pending=${i === pendingIndex}
                        showRegenerate=${i === regenerateIndex}
                        onRegenerate=${handleRegenerate}
                    />
                `)}
                <div ref=${messagesEndRef}></div>
            </div>

            <div class="chat-input-area doctor-card doctor-chat-composer">
                <textarea
                    id="doctor-input"
                    class="doctor-chat-input"
                    ref=${textareaRef}
                    value=${inputValue}
                    onInput=${handleInput}
                    onKeyDown=${(e) => e.key === 'Enter' && !e.shiftKey && (e.preventDefault(), handleSend())}
                    placeholder=${uiText?.ask_ai_placeholder || 'Ask AI...'}
                    rows="1"
                    disabled=${isProcessing}
                ></textarea>
                <div id="doctor-chat-hint" class="doctor-chat-hint" hidden=${includeWorkflow}>${t(uiText, 'chat_workflow_hint', 'Questions send only the error content. To send the workflow too, turn it on in Settings.')}</div>
                <div class="doctor-btn-row">
                    <button type="button" id="doctor-clear-btn" class="doctor-btn" onClick=${handleClear}>
                        <span class="doctor-chat-btn__label">${uiText?.clear_btn || 'Clear'}</span>
                    </button>
                    ${isProcessing && html`
                        <button type="button" id="doctor-stop-btn" class="doctor-btn" onClick=${handleStop}>
                            <span class="doctor-chat-icon" dangerouslySetInnerHTML=${{ __html: iconSvg('stop') }}></span>
                            <span class="doctor-chat-btn__label">${stopLabel}</span>
                        </button>
                    `}
                    <button type="button" id="doctor-send-btn" class="doctor-btn doctor-btn--primary" onClick=${handleSend} disabled=${isProcessing || !inputValue.trim()}>
                        <span class="doctor-chat-btn__label">${uiText?.send_btn || 'Send'}</span>
                    </button>
                </div>
            </div>
        </div>
    `;
}

// =========================================================
// EXPORTS
// =========================================================

export async function renderChatIsland(container, props = {}, options = {}) {
    if (!container) return false;

    if (!isPreactEnabled()) {
        console.warn('Preact is disabled.');
        return false;
    }

    try {
        preactModules = await loadPreact();
        const { render, html } = preactModules;
        // R5: the ErrorBoundary is loaded here, before the claim below, because it is an await too.
        const useBoundary = isErrorBoundariesEnabled();
        const ErrorBoundary = useBoundary ? await createErrorBoundaryAsync() : null;

        // IMPORTANT (R85): `options.mayRender` is the late-island claim and must run AFTER every await above
        // and BEFORE the first write to the container, with no await between it and the writes below.
        // The registry gives up on a slow render after its timeout and fills the container with the vanilla
        // fallback while this function is still waiting for the vendor files; once they arrive, the claim
        // is the only thing that stops this island from wiping a fallback that has messages. Clearing
        // first and claiming later (the earlier order) wipes a fallback it then decides to keep, and an
        // await between the claim and the writes lets the fallback change after the decision.
        if (options.mayRender && !options.mayRender()) return false;
        if (options.replace) {
            container.innerHTML = '';
        }

        // R5: Wrap with ErrorBoundary if feature is enabled
        if (useBoundary) {
            render(html`
                <${ErrorBoundary}
                    islandId="chat"
                    uiText=${props.uiText || {}}
                >
                    <${ChatIsland} ...${props} />
                </${ErrorBoundary}>
            `, container);
        } else {
            // Render without ErrorBoundary (fallback to island_registry try-catch)
            render(html`<${ChatIsland} ...${props} />`, container);
        }

        return true;
    } catch (e) {
        console.error("ChatIsland render failed:", e);
        return false;
    }
}

export function activateChatIsland(container) {
    if (!container || container.isConnected === false) return false;

    const messages = container.querySelector('.chat-island .chat-messages');
    if (!messages) return false;

    refreshWorkflowHint?.();

    messages.scrollTop = messages.scrollHeight;
    return true;
}

export function unmountChatIsland(container) {
    if (!container || !preactModules) return false;

    preactModules.render(null, container);
    return true;
}
