/**
 * ComfyUI-Doctor Extension Entry Point
 * Registers settings with ComfyUI's settings panel and initializes the Doctor UI.
 */
import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";
import { DoctorUI } from "./doctor_ui.js";
import { DoctorAPI } from "./doctor_api.js";
import { doctorFetch } from "./utils/doctor_http.js";
import { ensureThemeStylesheet, registerThemeRoot } from "./utils/doctor_theme.js";
import { iconSvg } from "./utils/doctor_icons.js";
import { isPreactEnabled, loadPreact, getLoadError } from "./preact-loader.js";
import { tabRegistry, TabManager } from "./doctor_tabs.js";
import {
    enforceDoctorSidebarMinWidth,
} from "./doctor_sidebar_layout.js";
import * as ChatTab from "./tabs/chat_tab.js";
import * as StatsTab from "./tabs/stats_tab.js";
import * as SettingsTab from "./tabs/settings_tab.js";
// R5: Error Boundaries
import { installGlobalErrorHandlers } from "./global_error_handler.js";
import { getRuntimeApiKey, setRuntimeApiKey, migrateLegacyApiKeyFromSettings } from "./llm_key_store.js";
import {
    DOCTOR_DEFAULTS,
    DOCTOR_EXTENSION_SETTINGS,
    destroyDoctorSidebarMount,
    ensureDoctorSettingsRegistered,
    getDoctorRuntimeSettings,
    getDoctorSetting,
    isDoctorEnabled,
    isDoctorErrorBoundariesEnabled,
    registerDoctorSidebarTab,
} from "./comfyui_frontend_compat.js";

// ═══════════════════════════════════════════════════════════════════════════
// A7: PREACT ISLANDS FEATURE FLAG
// ═══════════════════════════════════════════════════════════════════════════
// Controls whether Preact-based UI components (islands) are loaded.
// When disabled, the extension uses pure Vanilla JS fallback UI.
//
// How to disable: localStorage.setItem('doctor_preact_disabled', 'true')
// Last Modified: 2026-01-05 (A7 Phase 2)
// ═══════════════════════════════════════════════════════════════════════════
const PREACT_ISLANDS_ENABLED = localStorage.getItem('doctor_preact_disabled') !== 'true' && isPreactEnabled();

// Provider default URLs (will be fetched from backend on init)
let PROVIDER_DEFAULTS = {
    "openai": "https://api.openai.com/v1",
    "anthropic": "https://api.anthropic.com",
    "deepseek": "https://api.deepseek.com/v1",
    "groq": "https://api.groq.com/openai/v1",
    "gemini": "https://generativelanguage.googleapis.com/v1beta/openai",
    "xai": "https://api.x.ai/v1",
    "openrouter": "https://openrouter.ai/api/v1",
    "ollama": "http://127.0.0.1:11434",
    "lmstudio": "http://localhost:1234/v1",
    "custom": ""
};

// ═══════════════════════════════════════════════════════════════════════════
// R5: ERROR BOUNDARIES FEATURE FLAG
// ═══════════════════════════════════════════════════════════════════════════

// Fetch provider defaults from backend (supports env vars)
async function loadProviderDefaults() {
    try {
        const response = await doctorFetch('/doctor/provider_defaults');
        if (response.ok) {
            const defaults = await response.json();
            PROVIDER_DEFAULTS = { ...PROVIDER_DEFAULTS, ...defaults };
            console.log('[ComfyUI-Doctor] Provider defaults loaded:', PROVIDER_DEFAULTS);
        }
    } catch (error) {
        console.warn('[ComfyUI-Doctor] Failed to load provider defaults, using fallback:', error);
    }
}

// ComfyUI Settings → About panel badges (ComfyUI_frontend AboutPanel.vue)
const DOCTOR_REPO_URL = "https://github.com/rookiestar28/ComfyUI-Doctor";
const DOCTOR_ABOUT_BADGES = [
    {
        label: "ComfyUI Doctor",
        url: DOCTOR_REPO_URL,
        icon: "pi pi-github",
    },
];

app.registerExtension({
    name: "ComfyUI-Doctor",
    aboutPageBadges: DOCTOR_ABOUT_BADGES,
    settings: DOCTOR_EXTENSION_SETTINGS,

    async setup() {
        console.log("[ComfyUI-Doctor] 🟢 Frontend Extension Initialized");

        // Load provider defaults from backend (supports env vars)
        await loadProviderDefaults();
        ensureDoctorSettingsRegistered(app);

        if (!isDoctorEnabled()) {
            console.log("[ComfyUI-Doctor] Extension disabled via settings");
            return;
        }

        // F20: the design stylesheet loads whether or not Error Boundaries are enabled (error_boundary.css
        // below is conditional; copying that placement would leave the redesign unstyled for those users).
        // The request starts now and is awaited just before the sidebar renders so the first paint is styled.
        const themeStylesheetReady = ensureThemeStylesheet(document, import.meta.url);

        const migratedLegacyApiKey = migrateLegacyApiKeyFromSettings();

        const {
            language,
            pollInterval,
            autoOpenOnError,
            enableNotifications,
        } = getDoctorRuntimeSettings();

        // Create Doctor UI instance with settings
        const doctorUI = new DoctorUI({
            language,
            pollInterval,
            autoOpenOnError,
            enableNotifications,
            api,  // Pass ComfyUI API for event subscription
        });

        // Store reference on app for settings callbacks
        app.Doctor = doctorUI;
        app.Doctor.providerDefaults = PROVIDER_DEFAULTS;
        app.Doctor.getRuntimeApiKey = getRuntimeApiKey;
        app.Doctor.setRuntimeApiKey = setRuntimeApiKey;
        app.Doctor.legacyApiKeyMigrated = migratedLegacyApiKey;

        // NOTE (UI tooltip): Wait for UI text before sidebar registration to avoid "[Missing]" labels.
        // Do not remove this await unless registerSidebarTab no longer uses getUIText().
        if (doctorUI.uiTextReady) {
            await doctorUI.uiTextReady;
        }

        {
            const themeStylesheetState = await themeStylesheetReady;
            if (themeStylesheetState === 'error' || themeStylesheetState === 'timeout') {
                console.warn(`[ComfyUI-Doctor] Theme stylesheet ${themeStylesheetState}; the sidebar renders without it`);
            }
        }

        // Populate Doctor version for ComfyUI Settings → About badge (best effort).
        // Note: AboutPanel badges are computed and may not be reactive to later updates.
        // Updating immediately after uiTextReady should be early enough for typical usage.
        try {
            const meta = doctorUI?.meta;
            if (meta?.repository) DOCTOR_ABOUT_BADGES[0].url = meta.repository;
            if (meta?.version && meta.version !== "unknown") {
                DOCTOR_ABOUT_BADGES[0].label = `ComfyUI Doctor v${meta.version}`;
            }
        } catch (e) {
            // no-op: keep fallback badge label/url
        }

        // ========================================
        // Register Sidebar Tab
        // ========================================
        const sidebarRegistrationSource = registerDoctorSidebarTab(app, {
                id: "comfyui-doctor",
                icon: "pi pi-heart-fill",  // PrimeVue icon
                title: doctorUI.getUIText('sidebar_doctor_title'),
                tooltip: doctorUI.getUIText('sidebar_doctor_tooltip'),
                type: "custom",
                destroy: () => destroyDoctorSidebarMount(doctorUI),
                render: (container) => {
                    destroyDoctorSidebarMount(doctorUI);
                    let restoreLayout = () => {};
                    let manager = null;
                    let doctorRoot = null;
                    let ownershipObserver = null;
                    let sidebarDestroyed = false;
                    let unregisterThemeRoot = () => {};
                    // CRITICAL: install this cleanup before the first registry, mount, or layout
                    // mutation. Moving it below geometry/render setup makes early exceptions leak
                    // Doctor markers or PrimeVue widths; the outer catch must invoke it and rethrow.
                    const cleanup = ({ hostTakeover = false } = {}) => {
                        if (sidebarDestroyed) return;
                        sidebarDestroyed = true;
                        let cleanupError = null;
                        const runCleanupStep = (step) => {
                            try {
                                step();
                            } catch (error) {
                                cleanupError ??= error;
                            }
                        };
                        runCleanupStep(() => ownershipObserver?.disconnect());
                        runCleanupStep(() => unregisterThemeRoot());
                        runCleanupStep(() => doctorUI.cancelPendingNodeFocus());
                        runCleanupStep(() => manager?.destroy());
                        runCleanupStep(() => tabRegistry.clear());
                        if (!hostTakeover) {
                            runCleanupStep(() => container.replaceChildren());
                        }
                        runCleanupStep(() => restoreLayout({
                            preserveExternalChanges: hostTakeover,
                        }));
                        doctorRoot = null;
                        doctorUI.sidebarTabContainer = null;
                        doctorUI.tabManager = null;
                        if (doctorUI.sidebarCleanup === cleanup) {
                            doctorUI.sidebarCleanup = null;
                        }
                        if (cleanupError) throw cleanupError;
                    };
                    doctorUI.sidebarCleanup = cleanup;

                    try {
                    tabRegistry.clear();
                    container.replaceChildren();
                    doctorRoot = document.createElement('div');
                    doctorRoot.className = 'doctor-sidebar-content';
                    // SH-07: the root sits on the design's base surface; the host colour is only the fallback when the stylesheet is missing.
                    doctorRoot.style.cssText = 'display: flex; flex-direction: column; height: 100%; background: var(--doctor-surface-base, var(--bg-color, #1a1a2e));';
                    container.appendChild(doctorRoot);
                    // F20: a Doctor-owned root follows the host theme; the registration is undone in cleanup so
                    // a torn-down sidebar leaves no observer behind.
                    unregisterThemeRoot = registerThemeRoot(doctorRoot);
                    restoreLayout = enforceDoctorSidebarMinWidth(container);

                    // CRITICAL: current ExtensionSlot reuses one custom mount when its extension
                    // prop changes and only calls destroy on component unmount. Keep Doctor in an
                    // owned root and observe its removal; clearing the shared mount during takeover
                    // deletes the incoming extension, while unconditional restoration overwrites it.
                    if (typeof MutationObserver === 'function') {
                        ownershipObserver = new MutationObserver(() => {
                            if (
                                !sidebarDestroyed
                                && doctorRoot
                                && !container.contains(doctorRoot)
                            ) {
                                cleanup({ hostTakeover: true });
                            }
                        });
                        ownershipObserver.observe(container, { childList: true });
                    }

                    // Add styles for the sidebar content if not already added
                    if (!document.getElementById('doctor-sidebar-styles')) {
                        const style = document.createElement('style');
                        style.id = 'doctor-sidebar-styles';
                        style.textContent = `
                            .doctor-sidebar-content {
                                box-sizing: border-box;
                                padding: 0;
                                height: 100%;
                                min-height: 0;
                                min-width: 560px;
                                overflow-y: auto;
                                background: var(--bg-color, #1a1a2e);
                                color: var(--fg-color, #eee);
                                font-family: system-ui, -apple-system, sans-serif;
                                display: flex;
                                flex-direction: column;
                            }
                            .sidebar-content-container :has(> .doctor-sidebar-content) {
                                height: 100%;
                                min-height: 0;
                            }
                            /* CRITICAL: keep this selector and 560px aligned with doctor_sidebar_layout.js.
                               The host splitter and content wrapper must share the active Doctor minimum;
                               an inner-only rule overflows into a narrower, clipped SplitterPanel. */
                            .side-bar-panel:has(.doctor-sidebar-content),
                            .p-splitterpanel:has(.doctor-sidebar-content),
                            .sidebar-content-container:has(.doctor-sidebar-content) {
                                min-width: 560px !important;
                            }
                            .doctor-sidebar-content h3 {
                                margin: 0 0 15px 0;
                                font-size: 18px;
                                display: flex;
                                align-items: center;
                                gap: 8px;
                            }
                            @keyframes pulse {
                                0%, 100% { opacity: 1; }
                                50% { opacity: 0.5; }
                            }
                            .doctor-sidebar-content .error-card {
                                background: rgba(255, 68, 68, 0.1);
                                border: 1px solid #ff4444;
                                border-radius: 8px;
                                padding: 12px;
                                margin-bottom: 12px;
                            }
                            .doctor-sidebar-content .error-card .error-type {
                                font-weight: bold;
                                color: #ff6b6b;
                                margin-bottom: 5px;
                            }
                            .doctor-sidebar-content .error-card .error-message {
                                font-size: 13px;
                                color: #ddd;
                                word-break: break-word;
                            }
                            .doctor-sidebar-content .error-card .error-time {
                                font-size: 11px;
                                color: #888;
                                margin-top: 8px;
                            }
                            .doctor-sidebar-content .node-context {
                                background: rgba(0,0,0,0.2);
                                border-radius: 4px;
                                padding: 8px;
                                margin-top: 8px;
                                font-size: 12px;
                            }
                            .doctor-sidebar-content .node-context span {
                                display: block;
                                margin-bottom: 3px;
                            }
                            .doctor-sidebar-content .action-btn {
                                background: #333;
                                color: #eee;
                                border: 1px solid #555;
                                padding: 8px 12px;
                                border-radius: 4px;
                                cursor: pointer;
                                font-size: 12px;
                                margin-top: 8px;
                                width: 100%;
                                text-align: center;
                                transition: background 0.2s;
                            }
                            .doctor-sidebar-content .action-btn:hover {
                                background: #444;
                            }
                            .doctor-sidebar-content .action-btn.primary {
                                background: #2563eb;
                                border-color: #3b82f6;
                            }
                            .doctor-sidebar-content .action-btn.primary:hover {
                                background: #1d4ed8;
                            }
                            .doctor-sidebar-content .no-errors {
                                text-align: center;
                                padding: 40px 20px;
                                color: #888;
                            }
                            .doctor-sidebar-content .no-errors .icon {
                                font-size: 48px;
                                margin-bottom: 10px;
                            }
                            .doctor-sidebar-content .ai-response {
                                background: rgba(37, 99, 235, 0.1);
                                border: 1px solid #2563eb;
                                border-radius: 8px;
                                padding: 12px;
                                margin-top: 12px;
                                font-size: 13px;
                                line-height: 1.5;
                            }
                            .doctor-sidebar-content .ai-response h4 {
                                margin: 0 0 8px 0;
                                color: #60a5fa;
                            }
                            /* F4: Statistics Dashboard Styles */
                            .doctor-sidebar-content .stats-panel {
                                background: rgba(0,0,0,0.2);
                                border-radius: 8px;
                                padding: 12px;
                                margin: 10px 0;
                                max-height: 200px;
                                overflow-y: auto;
                                flex-shrink: 0;
                            }
                            .doctor-sidebar-content .stats-panel summary {
                                cursor: pointer;
                                font-weight: bold;
                                font-size: 13px;
                                color: #ddd;
                                display: flex;
                                align-items: center;
                                gap: 6px;
                            }
                            .doctor-sidebar-content .stats-grid {
                                display: grid;
                                grid-template-columns: 1fr 1fr;
                                gap: 8px;
                                margin-top: 10px;
                            }
                            .doctor-sidebar-content .stat-card {
                                background: rgba(255,255,255,0.05);
                                border: 1px solid #444;
                                border-radius: 6px;
                                padding: 10px;
                                text-align: center;
                                transition: transform 0.2s, box-shadow 0.2s;
                            }
                            .doctor-sidebar-content .stat-card:hover {
                                transform: translateY(-2px);
                                box-shadow: 0 4px 8px rgba(0,0,0,0.3);
                            }
                            .doctor-sidebar-content .stat-card .stat-value {
                                font-size: 24px;
                                font-weight: bold;
                                color: #f44;
                            }
                            .doctor-sidebar-content .stat-card .stat-label {
                                font-size: 11px;
                                color: #888;
                                margin-top: 4px;
                            }
                            .doctor-sidebar-content .top-patterns {
                                margin-top: 10px;
                            }
                            .doctor-sidebar-content .top-patterns h5 {
                                margin: 0 0 8px 0;
                                font-size: 12px;
                                color: #aaa;
                            }
                            .doctor-sidebar-content .pattern-item {
                                display: flex;
                                justify-content: space-between;
                                align-items: center;
                                padding: 6px 8px;
                                background: rgba(255,68,68,0.1);
                                border-radius: 4px;
                                margin-bottom: 4px;
                                font-size: 12px;
                            }
                            .doctor-sidebar-content .pattern-item .pattern-name {
                                color: #ff6b6b;
                                flex: 1;
                            }
                            .doctor-sidebar-content .pattern-item .pattern-count {
                                background: #f44;
                                color: white;
                                padding: 2px 6px;
                                border-radius: 10px;
                                font-size: 10px;
                                font-weight: bold;
                            }
                            .doctor-sidebar-content .category-bar {
                                margin-bottom: 6px;
                            }
                            .doctor-sidebar-content .category-bar .bar-label {
                                font-size: 11px;
                                color: #aaa;
                                display: flex;
                                justify-content: space-between;
                                margin-bottom: 2px;
                            }
                            .doctor-sidebar-content .category-bar .bar-track {
                                height: 6px;
                                background: #333;
                                border-radius: 3px;
                                overflow: hidden;
                            }
                            .doctor-sidebar-content .category-bar .bar-fill {
                                height: 100%;
                                border-radius: 3px;
                                transition: width 0.3s ease;
                            }
                            .doctor-sidebar-content .stats-empty {
                                text-align: center;
                                padding: 20px;
                                color: #666;
                                font-size: 12px;
                            }
                        `;
                        document.head.appendChild(style);

                        // F13: Tab System Styles
                        const tabStyle = document.createElement('style');
                        tabStyle.textContent = `
                            .doctor-tab-pane {
                                height: 100%;
                                display: none;
                                overflow: hidden;
                                /* Ensure flex children can fill height */
                                box-sizing: border-box;
                            }
                            .doctor-tab-pane[style*="display: block"] {
                                display: flex !important;
                                flex-direction: column;
                            }
                        `;
                        document.head.appendChild(tabStyle);
                    }

                    // ═══════════════════════════════════════════════════════════════
                    // LEFT SIDEBAR PANEL - Doctor Sidebar (Main UI)
                    // ═══════════════════════════════════════════════════════════════
                    // LOCATION: Left side of ComfyUI (accessed via 🏥 Doctor icon)
                    // DO NOT CONFUSE WITH: Right error panel (doctor_ui.js)
                    //
                    // STRUCTURE:
                    // 1. Header (🏥 Doctor + ⚙️ Settings toggle)
                    // 2. Settings Panel (collapsible)
                    // 3. Error Context Card (shows suggestion when error occurs)
                    // 4. Messages Area (AI chat interface)
                    // 5. Input Area (sticky at bottom)
                    //
                    // IMPORTANT NOTES:
                    // - Error Context Card displays CONCISE SUGGESTION ONLY
                    // - Suggestion extraction logic in doctor_ui.js:updateSidebarTab()
                    // - Full error details sent to LLM, only actionable advice shown here
                    // ═══════════════════════════════════════════════════════════════

                    // Create sidebar content - TAB BASED STRUCTURE (F13)
                    // 1. Shell: glass title bar with the status dot, title, version, page switch and GitHub link.
                    // IMPORTANT: `.doctor-surface` goes on this wrapper only. The root and the tab panes are not
                    // restyled yet (each tab slice opts in for its own pane), and a root that carries the class
                    // would give the whole subtree the base font and colour half way. The page switch (the
                    // `#doctor-tab-bar` element handed to TabManager) lives inside the bar.
                    // getUIText() returns a `[Missing: key]` marker for an unknown key, so read the table directly to fall back.
                    const getShellText = (key, fallback) => {
                        const text = app.Doctor.uiText?.[key];
                        return (typeof text === 'string' && text.trim()) ? text : fallback;
                    };
                    const shell = document.createElement('div');
                    shell.id = 'doctor-shell';
                    shell.className = 'doctor-shell doctor-surface';
                    const header = document.createElement('header');
                    header.id = 'doctor-shell-header';
                    header.className = 'doctor-shell__bar doctor-glass';
                    const statusDot = document.createElement('span');
                    statusDot.id = 'doctor-tab-status';
                    statusDot.className = 'doctor-shell__dot';
                    statusDot.setAttribute('role', 'img');
                    statusDot.dataset.state = 'ok';
                    statusDot.setAttribute('aria-label', getShellText('sidebar_status_ok', 'Status: no errors'));
                    const shellTitle = document.createElement('h2');
                    shellTitle.className = 'doctor-shell__title';
                    shellTitle.textContent = getShellText('sidebar_doctor_title', 'Doctor');
                    const versionEl = document.createElement('span');
                    versionEl.id = 'doctor-sidebar-version';
                    versionEl.className = 'doctor-shell__version';
                    // Bare version as on the boards. Hidden until a real version is known (no placeholder text).
                    versionEl.hidden = true;
                    const spacer = document.createElement('span');
                    spacer.className = 'doctor-shell__spacer';
                    const tabBar = document.createElement('div');
                    tabBar.id = 'doctor-tab-bar';
                    tabBar.className = 'doctor-seg';
                    tabBar.setAttribute('aria-label', getShellText('sidebar_nav_label', 'Doctor pages'));
                    const githubLink = document.createElement('a');
                    githubLink.id = 'doctor-sidebar-github-link';
                    githubLink.className = 'doctor-btn doctor-shell__link';
                    githubLink.href = 'https://github.com/rookiestar28/ComfyUI-Doctor';
                    githubLink.target = '_blank';
                    githubLink.rel = 'noopener noreferrer';
                    // The link text is the product name, not a translation. The icon markup is a constant.
                    githubLink.textContent = 'GitHub';
                    githubLink.insertAdjacentHTML('beforeend', iconSvg('externalLink', { className: 'doctor-shell__link-icon' }));
                    header.append(statusDot, shellTitle, versionEl, spacer, tabBar, githubLink);
                    shell.appendChild(header);
                    doctorRoot.appendChild(shell);

                    const applySidebarMeta = (meta) => {
                        const versionEl = header.querySelector('#doctor-sidebar-version');
                        const githubEl = header.querySelector('#doctor-sidebar-github-link');
                        if (!versionEl || !githubEl) return;

                        const version = (typeof meta?.version === 'string' && meta.version.trim() && meta.version.trim() !== 'unknown')
                            ? meta.version.trim().replace(/^v/i, '')
                            : null;
                        const repository = (typeof meta?.repository === 'string' && meta.repository.trim())
                            ? meta.repository.trim()
                            : 'https://github.com/rookiestar28/ComfyUI-Doctor';

                        // GUARD: the label is hidden, not given placeholder text, when the version is unknown.
                        // `hidden` only works while no `display` rule targets `.doctor-shell__version`; the first
                        // such rule must come with a `.doctor-surface [hidden]` rule (pinned by the shell contract test).
                        versionEl.textContent = version || '';
                        versionEl.hidden = !version;
                        githubEl.href = repository;
                    };

                    const loadSidebarMeta = async () => {
                        applySidebarMeta(app.Doctor?.meta);
                        if (app.Doctor?.meta?.version && app.Doctor.meta.version !== 'unknown') return;
                        try {
                            const currentLang = getDoctorSetting('Doctor.General.Language', DOCTOR_DEFAULTS.LANGUAGE);
                            const endpoint = `/doctor/ui_text?lang=${encodeURIComponent(currentLang)}`;
                            const response = await doctorFetch(endpoint);
                            if (!response.ok) return;
                            const data = await response.json();
                            if (!data?.meta) return;
                            app.Doctor.meta = data.meta;
                            applySidebarMeta(data.meta);
                        } catch (_) {
                            // Keep best-effort fallback in header.
                        }
                    };
                    void loadSidebarMeta();

                    // 2. The page switch (`tabBar`) was created inside the shell bar above.

                    // 3. Tab Content
                    const content = document.createElement('div');
                    content.id = 'doctor-tab-content';
                    // ⚠️ CRITICAL: min-height: 0 required for nested flex scrolling
                    // SH-06: 16 px page padding (and the 16 px gap below the title bar) comes from this one place.
                    content.style.cssText = 'flex: 1 1 0; overflow: hidden; position: relative; min-height: 0; box-sizing: border-box; padding: 16px 16px 0;';
                    doctorRoot.appendChild(content);

                    // Register Tabs
                    const getTxt = (k, f) => app.Doctor.getUIText(k) || f;

                    try {
                        console.log("[ComfyUI-Doctor] Registering Chat tab...");
                        tabRegistry.register({
                            id: 'chat',
                            icon: '💬',
                            label: getTxt('tab_chat', 'Chat'),
                            order: 10,
                            render: ChatTab.render,
                            onActivate: ChatTab.onActivate
                        });

                        console.log("[ComfyUI-Doctor] Registering Stats tab...");
                        tabRegistry.register({
                            id: 'stats',
                            icon: '📊',
                            label: getTxt('tab_stats', 'Stats'),
                            order: 20,
                            render: StatsTab.render,
                            onActivate: StatsTab.onActivate
                        });

                        console.log("[ComfyUI-Doctor] Registering Settings tab...");
                        tabRegistry.register({
                            id: 'settings',
                            icon: '⚙️',
                            label: getTxt('tab_settings', 'Settings'),
                            order: 30,
                            render: SettingsTab.render
                        });

                        console.log("[ComfyUI-Doctor] Initializing TabManager...");
                        // Init Manager - pass DOM elements directly (not IDs)
                        // ⚠️ CRITICAL: document.getElementById() fails in ComfyUI's Vue context
                        manager = new TabManager(tabRegistry, content, tabBar);
                        manager.init();
                        console.log("[ComfyUI-Doctor] ✅ TabManager initialized successfully");

                        // Store references
                        doctorUI.sidebarTabContainer = content;
                        doctorUI.tabManager = manager;
                        // Update status dot if error exists
                        if (doctorUI.lastErrorData) {
                            doctorUI.setStatusDotState(true);
                        }
                    } catch (tabError) {
                        console.error("[ComfyUI-Doctor] ❌ Tab initialization failed:", tabError);
                        // Show error message in sidebar content
                        content.innerHTML = `
                            <div style="padding: 20px; color: #ff5555;">
                                <h4>⚠️ Tab Initialization Error</h4>
                                <p id="doctor-tab-init-error-message" style="font-size: 12px; white-space: pre-wrap;"></p>
                                <p style="font-size: 10px; color: #888;">Check browser console for details</p>
                            </div>
                        `;
                        // IMPORTANT (S34): the message is assigned as text; it is an error string of unknown origin
                        // (a failing module can put markup into it), so it must never be part of the template above.
                        const tabErrorMessage = content.querySelector('#doctor-tab-init-error-message');
                        if (tabErrorMessage) tabErrorMessage.textContent = String(tabError?.message ?? tabError);
                    }
                    } catch (mountError) {
                        destroyDoctorSidebarMount(doctorUI);
                        throw mountError;
                    }
                }
            });
        if (sidebarRegistrationSource) {
            console.log(`[ComfyUI-Doctor] ✅ Sidebar tab registered via ${sidebarRegistrationSource}`);
        } else {
            console.log("[ComfyUI-Doctor] Sidebar API not available, using legacy menu button");
        }

        // Sync initial language with backend
        try {
            await DoctorAPI.setLanguage(language);
        } catch (e) {
            console.error("[ComfyUI-Doctor] Failed to sync initial language:", e);
        }

        console.log("[ComfyUI-Doctor] Settings initialized successfully");

        // ═══════════════════════════════════════════════════════════════════
        // R5: ERROR BOUNDARIES INITIALIZATION
        // ═══════════════════════════════════════════════════════════════════
        if (isDoctorErrorBoundariesEnabled()) {
            // 1. Inject Error Boundary CSS
            if (!document.getElementById('doctor-error-boundary-styles')) {
                const link = document.createElement('link');
                link.id = 'doctor-error-boundary-styles';
                link.rel = 'stylesheet';
                link.href = new URL('./error_boundary.css', import.meta.url).href;
                document.head.appendChild(link);
            }

            // 2. Install global error handlers
            installGlobalErrorHandlers();

            console.log('[ComfyUI-Doctor] ✅ Error boundaries active');
        } else {
            console.log('[ComfyUI-Doctor] Error boundaries disabled by user setting');
        }
    }
});
