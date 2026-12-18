/**
 * ComfyUI-Doctor Chat Tab Component
 * Provides AI chat interface within the Doctor sidebar.
 * Uses Island Registry for standardized mount/unmount.
 */
import { app } from "../../../scripts/app.js";
import { register, mount, unmount } from "../island_registry.js";
import { activateChatIsland, renderChatIsland, unmountChatIsland } from "../chat-island.js";
import { isPreactEnabled } from "../preact-loader.js";
import { applyProviderQuickSwitch, getProviderQuickSwitchState } from "../llm_provider_quick_switch.js";
import { doctorContext } from "../doctor_state.js";
import { getDoctorBooleanSetting } from "../comfyui_frontend_compat.js";
import { t } from "../utils/i18n_fallback.js";
import {
    emptyStateInnerHtml, escapeHtml, privacyChipsHtml, providerSelectInnerHtml,
} from "../utils/doctor_chat_markup.js";
import { iconSvg } from "../utils/doctor_icons.js";

// R85: which containers hold the vanilla fallback, which a late Preact island took over, and which it was
// refused. WeakSets: a destroyed sidebar container must not be kept alive by this bookkeeping.
const vanillaOwned = new WeakSet();
const lateIslands = new WeakSet();
const keptVanilla = new WeakSet();

/**
 * The late-island claim, called by renderChatIsland right before it writes to the container.
 *
 * IMPORTANT (R85): the island registry gives up on a slow render after its timeout and fills the
 * container with the vanilla fallback, but it cannot cancel the render. When the vendor files finally
 * arrive, the island would clear that fallback and draw over it, with `chatIslandActive` still false.
 * Owner rule (2026-12-18): the island takes over only while the fallback is still blank and idle; typed
 * but unsent composer text counts as use. Otherwise the fallback keeps the container for the session.
 * Everything here is synchronous: the decision and the takeover must not be separated by an await.
 */
function claimContainer(container) {
    if (!vanillaOwned.has(container)) return true; // normal path: nothing was rendered here yet

    const doctorUI = app.Doctor;
    if (container.isConnected === false) {
        keptVanilla.add(container);
        return false;
    }
    if (!doctorUI.isVanillaChatBlank()) {
        console.debug('[ChatTab] Late chat island skipped: the fallback chat is in use');
        keptVanilla.add(container);
        return false;
    }

    // Takeover: the vanilla DOM is about to be replaced, so its references and state go with it.
    vanillaOwned.delete(container);
    lateIslands.add(container);
    clearOwnedVanillaReferences(doctorUI, container);
    doctorUI.chatIslandActive = true;
    if (doctorUI.lastErrorData) doctorContext.setState({ workflowContext: doctorUI.lastErrorData });
    return true;
}

// ═══════════════════════════════════════════════════════════════
// ISLAND REGISTRATION (5C.1)
// ═══════════════════════════════════════════════════════════════

register({
    id: 'chat',
    isEnabled: () => isPreactEnabled(),
    render: async (container, props) => {
        const success = await renderChatIsland(container, props, { replace: true, mayRender: () => claimContainer(container) });
        // A refused late island is a decision, not a failure: throwing would run onError/recordError long
        // after the registry already moved on.
        if (!success && !keptVanilla.has(container)) throw new Error('ChatIsland render returned false');
    },
    unmount: (container) => {
        unmountChatIsland(container);
    },
    fallbackRender: (container, error) => {
        renderVanilla(container);
    },
    onError: (error) => {
        console.warn('[ChatTab] Island error:', error?.message);
    }
});

// ═══════════════════════════════════════════════════════════════
// TAB RENDER & ACTIVATE
// ═══════════════════════════════════════════════════════════════

export async function render(container) {
    const doctorUI = app.Doctor;

    // F22: the chat pane is a restyled surface (the sidebar shell and the other panes are not). The pane keeps
    // the tab-pane rules of the sidebar for its height and overflow; this class only opts it into the theme.
    container.classList.add('doctor-surface');

    // 5C.1: Use registry for mount - it handles Preact and fallback automatically
    // Attempt Preact via Registry
    const success = await mount('chat', container, { uiText: doctorUI.uiText });

    // A destroyed manager can detach the pane while the async island load is pending.
    if (container.isConnected === false) {
        if (success) unmount('chat', container);
        clearOwnedVanillaReferences(doctorUI, container);
        return () => {};
    }

    if (success) {
        // 5B.1: Set island active flag to gate DoctorUI DOM updates
        doctorUI.chatIslandActive = true;
        // Clear vanilla references so DoctorUI doesn't try to manipulate removed DOM.
        doctorUI.sidebarErrorContext = null;
        doctorUI.sidebarSanitizationStatus = null;
        doctorUI.sidebarMessages = null;
        doctorUI.sidebarInput = null;
        doctorUI.sidebarSendBtn = null;
        doctorUI.sidebarClearBtn = null;
        doctorUI.sidebarStopBtn = null;
        doctorUI.updateSanitizationStatusVanilla = null;
    } else {
        // 5B.1: Ensure flag is false when Preact fails
        // Note: fallbackRender was already called by registry
        doctorUI.chatIslandActive = false;
    }

    const ownedVanillaReferences = success ? null : {
        errorContext: doctorUI.sidebarErrorContext,
        sanitizationStatus: doctorUI.sidebarSanitizationStatus,
        messages: doctorUI.sidebarMessages,
        input: doctorUI.sidebarInput,
        sendBtn: doctorUI.sidebarSendBtn,
        clearBtn: doctorUI.sidebarClearBtn,
        stopBtn: doctorUI.sidebarStopBtn,
        updateSanitizationStatus: doctorUI.updateSanitizationStatusVanilla,
    };

    return () => {
        if (container.isConnected !== false) {
            doctorUI.chatIslandActive = false;
        }
        clearOwnedVanillaReferences(doctorUI, container, ownedVanillaReferences);
        if (success || lateIslands.has(container)) {
            unmount('chat', container);
        }
    };
}

export function onActivate(container) {
    if (!container || container.isConnected === false) return;

    const doctorUI = app.Doctor;

    if (activateChatIsland(container)) return;

    const messages = container.querySelector('#doctor-messages');
    if (messages) {
        messages.scrollTop = messages.scrollHeight;
    }

    const statusEl = container.querySelector('#doctor-sanitization-status');
    if (statusEl && doctorUI.updateSanitizationStatusVanilla) {
        doctorUI.updateSanitizationStatusVanilla(statusEl);
    }

    // The include-workflow setting is changed on another tab, so the hint is read again on every show.
    const hint = container.querySelector('#doctor-chat-hint');
    if (hint) hint.hidden = getDoctorBooleanSetting("Doctor.Behavior.IncludeWorkflowContext", false, app);
}

function clearOwnedVanillaReferences(doctorUI, container, owned = null) {
    const references = owned || {
        errorContext: doctorUI.sidebarErrorContext,
        sanitizationStatus: doctorUI.sidebarSanitizationStatus,
        messages: doctorUI.sidebarMessages,
        input: doctorUI.sidebarInput,
        sendBtn: doctorUI.sidebarSendBtn,
        clearBtn: doctorUI.sidebarClearBtn,
        stopBtn: doctorUI.sidebarStopBtn,
        updateSanitizationStatus: doctorUI.updateSanitizationStatusVanilla,
    };
    const fields = [
        ['sidebarErrorContext', 'errorContext'],
        ['sidebarSanitizationStatus', 'sanitizationStatus'],
        ['sidebarMessages', 'messages'],
        ['sidebarInput', 'input'],
        ['sidebarSendBtn', 'sendBtn'],
        ['sidebarClearBtn', 'clearBtn'],
        ['sidebarStopBtn', 'stopBtn'],
    ];

    let released = false;
    for (const [field, key] of fields) {
        const reference = references[key];
        if (reference && doctorUI[field] === reference && container.contains(reference)) {
            doctorUI[field] = null;
            released = true;
        }
    }
    // The history belongs to the DOM that showed it: once that DOM is released, a request still in
    // flight is aborted and the history forgotten, or the next question would carry turns nobody sees.
    if (released) doctorUI.vanillaChat?.reset();
    if (references.updateSanitizationStatus
        && doctorUI.updateSanitizationStatusVanilla === references.updateSanitizationStatus) {
        doctorUI.updateSanitizationStatusVanilla = null;
    }
}

// ═══════════════════════════════════════════════════════════════
// VANILLA RENDERER (Legacy F13 Logic)
// ═══════════════════════════════════════════════════════════════

function renderVanilla(container) {
    const doctorUI = app.Doctor;
    const uiText = doctorUI.uiText;
    // One wrapper carries the board's column; it is NOT `.chat-island`, which marks the Preact renderer.
    const root = document.createElement('div');
    root.className = 'doctor-chat';

    // 0. Privacy row: the two chips (the sanitization status) and the provider quick switch.
    const privacy = document.createElement('div');
    privacy.className = 'doctor-chat-privacy';
    const sanitizationStatus = document.createElement('div');
    sanitizationStatus.id = 'doctor-sanitization-status';
    sanitizationStatus.className = 'doctor-chat-privacy__chips sanitization-status';
    sanitizationStatus.hidden = true;
    privacy.appendChild(sanitizationStatus);
    const providerStatus = document.createElement('span');
    providerStatus.id = 'doctor-provider-quick-status';
    providerStatus.className = 'doctor-sr-only';
    providerStatus.textContent = getProviderQuickSwitchState(app).baseUrl || '';
    privacy.appendChild(createProviderQuickSwitch(providerStatus));
    privacy.appendChild(providerStatus);
    root.appendChild(privacy);

    // 1. Error Context Area (filled by DoctorUI.updateSidebarTab)
    const errorContext = document.createElement('div');
    errorContext.id = 'doctor-error-context';
    errorContext.className = 'doctor-chat-slot';
    errorContext.hidden = true;
    root.appendChild(errorContext);

    // 2. Messages Area
    const messages = document.createElement('div');
    messages.id = 'doctor-messages';
    messages.className = 'chat-messages';
    messages.innerHTML = `<div class="doctor-chat-empty">${emptyStateInnerHtml(uiText, 'idle')}</div>`;
    root.appendChild(messages);

    // 3. Composer
    const inputArea = document.createElement('div');
    inputArea.id = 'doctor-input-area';
    inputArea.className = 'chat-input-area doctor-card doctor-chat-composer';
    inputArea.innerHTML = `
        <textarea id="doctor-input" class="doctor-chat-input" placeholder="${escapeHtml(doctorUI.getUIText('ask_ai_placeholder'))}" rows="1"></textarea>
        <div id="doctor-chat-hint" class="doctor-chat-hint"></div>
        <div class="doctor-btn-row">
            <button type="button" id="doctor-clear-btn" class="doctor-btn"><span class="doctor-chat-btn__label">${escapeHtml(doctorUI.getUIText('clear_btn'))}</span></button>
            <button type="button" id="doctor-stop-btn" class="doctor-btn" hidden><span class="doctor-chat-icon">${iconSvg('stop')}</span><span class="doctor-chat-btn__label">${escapeHtml(doctorUI.getUIText('stop_btn'))}</span></button>
            <button type="button" id="doctor-send-btn" class="doctor-btn doctor-btn--primary"><span class="doctor-chat-btn__label">${escapeHtml(doctorUI.getUIText('send_btn'))}</span></button>
        </div>
    `;
    const hint = inputArea.querySelector('#doctor-chat-hint');
    hint.textContent = t(uiText, 'chat_workflow_hint', 'Questions send only the error content. To send the workflow too, turn it on in Settings.');
    hint.hidden = getDoctorBooleanSetting("Doctor.Behavior.IncludeWorkflowContext", false, app);
    root.appendChild(inputArea);
    container.appendChild(root);

    // Store references for DoctorUI logic
    doctorUI.sidebarErrorContext = errorContext;
    doctorUI.sidebarSanitizationStatus = sanitizationStatus;
    doctorUI.sidebarMessages = messages;
    doctorUI.sidebarInput = inputArea.querySelector('#doctor-input');
    doctorUI.sidebarSendBtn = inputArea.querySelector('#doctor-send-btn');
    doctorUI.sidebarClearBtn = inputArea.querySelector('#doctor-clear-btn');
    doctorUI.sidebarStopBtn = inputArea.querySelector('#doctor-stop-btn');
    vanillaOwned.add(container);

    // Attach Event Listeners
    doctorUI.sidebarSendBtn.addEventListener('click', () => doctorUI.handleSendMessage());
    doctorUI.sidebarClearBtn.addEventListener('click', () => doctorUI.handleClearChat());
    doctorUI.sidebarStopBtn.addEventListener('click', () => doctorUI.handleStopChat());
    doctorUI.sidebarInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            doctorUI.handleSendMessage();
        }
    });

    doctorUI.sidebarSendBtn._hasListener = true;
    doctorUI.sidebarClearBtn._hasListener = true;
    doctorUI.sidebarInput._hasListener = true;

    // Initial Updates
    if (doctorUI.lastErrorData) {
        doctorUI.updateSidebarTab(doctorUI.lastErrorData);
    }

    // Attach update helper to doctorUI for onActivate usage
    doctorUI.updateSanitizationStatusVanilla = (el) => updateSanitizationStatus(doctorUI, el);
    updateSanitizationStatus(doctorUI, sanitizationStatus);
}

/** The select face and chevron of the provider quick switch, in the box the privacy row reserves for it. */
function createProviderQuickSwitch(status) {
    const state = getProviderQuickSwitchState(app);
    const box = document.createElement('span');
    box.className = 'doctor-chat-select';
    box.innerHTML = providerSelectInnerHtml(state);

    const select = box.querySelector('#doctor-provider-quick-switch');
    select.addEventListener('change', () => {
        const result = applyProviderQuickSwitch(select.value, app);
        status.textContent = result.baseUrl || '';
    });

    return box;
}

function updateSanitizationStatus(doctorUI, statusEl) {
    // IMPORTANT (S34): the privacy mode string comes from the analysis response. `privacyChipsHtml` escapes the
    // whole chip text, so an unknown mode is shown as text and never parsed as markup.
    const chips = privacyChipsHtml(doctorUI.lastAnalysisMetadata?.sanitization, doctorUI.uiText);
    statusEl.innerHTML = chips;
    statusEl.hidden = !chips;
}
