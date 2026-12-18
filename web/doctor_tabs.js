/**
 * ComfyUI-Doctor Sidebar Tab Navigation System
 * Implements F13 Tab Infrastructure and prepares for A7 A7 Phase 5A
 * 
 * ═══════════════════════════════════════════════════════════════
 * CRITICAL FIX (2026-01-06): Direct DOM Reference Usage
 * ═══════════════════════════════════════════════════════════════
 * Previous issue: document.getElementById() returned null because
 * ComfyUI uses Vue.js and the sidebar container might be in a
 * different context (Shadow DOM or Vue component isolation).
 *
 * Solution: TabManager now accepts direct DOM element references
 * instead of relying on global ID lookup.
 * ═══════════════════════════════════════════════════════════════
 */

export class TabRegistry {
    constructor() {
        this.tabs = new Map();
    }

    /**
     * Register a new tab
     * @param {Object} config Tab configuration
     * @param {string} config.id Unique tab ID
     * @param {string} config.icon Icon character or HTML
     * @param {string} config.label Tab label text
     * @param {number} config.order Sort order (lower = first)
     * @param {Function} config.render Render function (container) => void
     * @param {Function} [config.onActivate] Lifecycle hook receiving the owned pane when tab becomes active
     * @param {Function} [config.onDeactivate] Lifecycle hook when tab becomes inactive
     */
    register(config) {
        if (!config.id || !config.render) {
            console.error('[ComfyUI-Doctor] Invalid tab config:', config);
            return;
        }
        this.tabs.set(config.id, config);
    }

    getTab(id) {
        return this.tabs.get(id);
    }

    getAllTabs() {
        return Array.from(this.tabs.values()).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    }

    clear() {
        this.tabs.clear();
    }
}

// Global registry instance
export const tabRegistry = new TabRegistry();

function renderTabFailure(targetEl, error) {
    const errorState = document.createElement('div');
    errorState.className = 'error-state';
    errorState.style.padding = '20px';
    errorState.style.color = '#ff5555';
    const message = String(error?.message ?? error ?? 'Unknown error');
    // SECURITY: exception messages are dynamic data and must never enter an HTML parser.
    errorState.textContent = `Failed to render tab: ${message}`;
    targetEl.replaceChildren(errorState);
}

export class TabManager {
    /**
     * Create TabManager with direct DOM element references
     * 
     * ⚠️ IMPORTANT: Use DOM elements, NOT ID strings!
     * document.getElementById() fails in ComfyUI's Vue context.
     * 
     * @param {TabRegistry} registry Tab registry instance
     * @param {HTMLElement} contentContainer DOM element for tab content
     * @param {HTMLElement} tabBarContainer DOM element for tab bar
     */
    constructor(registry, contentContainer, tabBarContainer) {
        this.registry = registry;
        this.contentContainer = contentContainer;
        this.tabBarContainer = tabBarContainer;
        this.activeTabId = null;
        this.tabCleanups = new Map();
        this.lifecycleGeneration = 0;
    }

    storeTabCleanup(tabId, cleanup) {
        if (typeof cleanup === 'function') {
            this.tabCleanups.set(tabId, cleanup);
        } else if (cleanup && typeof cleanup.destroy === 'function') {
            this.tabCleanups.set(tabId, () => cleanup.destroy());
        }
    }

    /**
     * Switch to specific tab
     * @param {string} tabId Target tab ID
     */
    activateTab(tabId) {
        const tab = this.registry.getTab(tabId);
        if (!tab) {
            console.error(`[ComfyUI-Doctor] Tab not found: ${tabId}`);
            return;
        }

        // 1. Deactivate current tab
        if (this.activeTabId) {
            const currentTab = this.registry.getTab(this.activeTabId);
            const currentEl = this.contentContainer.querySelector(`#doctor-tab-${this.activeTabId}`);
            if (currentEl) {
                currentEl.style.display = 'none';
            }
            // Hook
            if (currentTab?.onDeactivate) {
                try { currentTab.onDeactivate(); } catch (e) { console.error(e); }
            }
        }

        // 2. Update Active ID
        this.activeTabId = tabId;
        localStorage.setItem('doctor_active_tab', tabId);

        // 3. Update Tab Bar UI (Highlight active button)
        this.updateTabBarUI();

        // 4. Get or Create Content Container for Target Tab
        if (!this.contentContainer) {
            console.error('[ComfyUI-Doctor] Content container not set');
            return;
        }

        let targetEl = this.contentContainer.querySelector(`#doctor-tab-${tabId}`);
        if (!targetEl) {
            // Lazy Creation from render function
            targetEl = document.createElement('div');
            targetEl.id = `doctor-tab-${tabId}`;
            targetEl.className = 'doctor-tab-pane';
            // ARIA: the pane belongs to the tab key with the matching id (see renderTabBar).
            targetEl.setAttribute('role', 'tabpanel');
            targetEl.setAttribute('aria-labelledby', `doctor-tab-btn-${tabId}`);
            // Initially hidden, will be shown below
            this.contentContainer.appendChild(targetEl);

            // First Render
            try {
                console.log(`[ComfyUI-Doctor] Rendering tab: ${tabId}`);
                const cleanup = tab.render(targetEl);
                if (cleanup && typeof cleanup.then === 'function') {
                    const renderGeneration = this.lifecycleGeneration;
                    cleanup
                        .then((resolvedCleanup) => {
                            if (renderGeneration !== this.lifecycleGeneration) {
                                const lateCleanup = typeof resolvedCleanup === 'function'
                                    ? resolvedCleanup
                                    : resolvedCleanup?.destroy?.bind(resolvedCleanup);
                                if (lateCleanup) {
                                    try {
                                        lateCleanup();
                                    } catch (error) {
                                        console.error(`[ComfyUI-Doctor] Late tab cleanup failed: ${tabId}`, error);
                                    }
                                }
                                return;
                            }
                            this.storeTabCleanup(tabId, resolvedCleanup);
                        })
                        .catch((error) => {
                            if (renderGeneration !== this.lifecycleGeneration) {
                                console.error(`[ComfyUI-Doctor] Obsolete async tab render failed: ${tabId}`, error);
                                return;
                            }
                            console.error(`[ComfyUI-Doctor] Async tab render failed: ${tabId}`, error);
                            renderTabFailure(targetEl, error);
                        });
                } else {
                    this.storeTabCleanup(tabId, cleanup);
                }
            } catch (e) {
                console.error(`[ComfyUI-Doctor] Error rendering tab ${tabId}:`, e);
                renderTabFailure(targetEl, e);
            }
        }

        // ═══════════════════════════════════════════════════════════════
        // 5. Show Target - MUST USE display: flex, NOT display: block!
        // ═══════════════════════════════════════════════════════════════
        // ⚠️ CRITICAL FIX (2026-01-06): Chat scrolling broken if block
        // 
        // Previous bug: Using display: 'block' broke the flex layout chain,
        // causing child elements (messages area) to not scroll properly
        // because min-height: 0 only works in flex containers.
        //
        // DO NOT CHANGE THIS TO 'block'!
        // ═══════════════════════════════════════════════════════════════
        targetEl.style.display = 'flex';
        targetEl.style.flexDirection = 'column';

        // 6. Activate Hook
        if (tab.onActivate) {
            try { tab.onActivate(targetEl); } catch (e) { console.error(e); }
        }
    }

    /**
     * Render the Tab Bar buttons
     *
     * The bar is an ARIA tablist and each key a `button[role=tab]` with a roving tabindex.
     * IMPORTANT: other specs and `doctor_selectors.js` locate keys by the exact class `doctor-tab-button`, the
     * `data-tab-id` attribute and the `active` class, and the unit double compares `className` exactly. Those
     * stay as they are: the segmented-control look is added through `classList` (`doctor-seg__key`), never by
     * rewriting `className`, and the active state is exposed twice, as `active` and as `aria-selected`.
     */
    renderTabBar() {
        if (!this.tabBarContainer) {
            console.error('[ComfyUI-Doctor] ❌ Tab bar container not set');
            return;
        }

        this.tabBarContainer.innerHTML = '';
        this.tabBarContainer.setAttribute('role', 'tablist');
        const tabs = this.registry.getAllTabs();
        console.log(`[ComfyUI-Doctor] renderTabBar: rendering ${tabs.length} tabs`);

        tabs.forEach(tab => {
            const btn = document.createElement('button');
            btn.className = 'doctor-tab-button';
            btn.classList.add('doctor-seg__key');
            btn.setAttribute('type', 'button');
            btn.setAttribute('role', 'tab');
            btn.id = `doctor-tab-btn-${tab.id}`;
            btn.setAttribute('aria-controls', `doctor-tab-${tab.id}`);
            btn.dataset.tabId = tab.id;
            btn.title = tab.label;
            // SECURITY: the label is data (a translation or a registered name); it is text, never markup.
            btn.textContent = tab.label;

            btn.onclick = () => this.activateTab(tab.id);
            btn.onkeydown = (event) => this.handleTabKeydown(event, tab.id);
            this.tabBarContainer.appendChild(btn);
        });

        this.updateTabBarUI();
    }

    /**
     * Arrow keys, Home and End move the selection and the focus (automatic activation).
     * The arrows follow the reading direction of the bar, so they are mirrored in a right-to-left page.
     * @param {KeyboardEvent} event
     * @param {string} tabId Tab of the key that received the event
     */
    handleTabKeydown(event, tabId) {
        const tabs = this.registry.getAllTabs();
        const index = tabs.findIndex((tab) => tab.id === tabId);
        if (index < 0 || tabs.length === 0) return;

        let rtl = false;
        try {
            rtl = typeof getComputedStyle === 'function'
                && getComputedStyle(this.tabBarContainer).direction === 'rtl';
        } catch (_) {
            rtl = false;
        }
        const forward = rtl ? 'ArrowLeft' : 'ArrowRight';
        const backward = rtl ? 'ArrowRight' : 'ArrowLeft';

        let target = null;
        if (event.key === forward) target = (index + 1) % tabs.length;
        else if (event.key === backward) target = (index - 1 + tabs.length) % tabs.length;
        else if (event.key === 'Home') target = 0;
        else if (event.key === 'End') target = tabs.length - 1;
        if (target === null) return;

        event.preventDefault();
        const targetId = tabs[target].id;
        this.activateTab(targetId);
        const targetKey = this.tabBarContainer.querySelector(`#doctor-tab-btn-${targetId}`);
        if (targetKey && typeof targetKey.focus === 'function') targetKey.focus();
    }

    updateTabBarUI() {
        if (!this.tabBarContainer) return;

        // Reset all active classes; exactly one key is selected and reachable by Tab (roving tabindex).
        const buttons = this.tabBarContainer.querySelectorAll('.doctor-tab-button');
        buttons.forEach(btn => {
            const selected = btn.dataset.tabId === this.activeTabId;
            if (selected) {
                btn.classList.add('active');
            } else {
                btn.classList.remove('active');
            }
            btn.setAttribute('aria-selected', selected ? 'true' : 'false');
            btn.setAttribute('tabindex', selected ? '0' : '-1');
        });
    }

    /**
     * Initialize tab system
     * @returns {string} Initial tab ID
     */
    init() {
        this.renderTabBar();

        // Restore active tab or default to first
        const saved = localStorage.getItem('doctor_active_tab');
        const first = this.registry.getAllTabs()[0]?.id;
        const initial = (saved && this.registry.getTab(saved)) ? saved : first;

        if (initial) {
            this.activateTab(initial);
        }
        return initial;
    }

    destroy() {
        // IMPORTANT: invalidate pending renders before running resolved cleanup.
        this.lifecycleGeneration += 1;

        if (this.activeTabId) {
            const currentTab = this.registry.getTab(this.activeTabId);
            if (currentTab?.onDeactivate) {
                try { currentTab.onDeactivate(); } catch (e) { console.error(e); }
            }
        }

        for (const [tabId, cleanup] of this.tabCleanups.entries()) {
            try {
                cleanup();
            } catch (e) {
                console.error(`[ComfyUI-Doctor] Tab cleanup failed: ${tabId}`, e);
            }
        }
        this.tabCleanups.clear();

        if (this.contentContainer) {
            this.contentContainer.innerHTML = '';
        }
        if (this.tabBarContainer) {
            this.tabBarContainer.innerHTML = '';
        }
        this.activeTabId = null;
    }
}
