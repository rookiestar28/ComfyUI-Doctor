/**
 * Doctor UI Factory - Creates the visual elements for the Doctor extension
 */
import { app } from "../../scripts/app.js";
import { getRuntimeApiKey } from "./llm_key_store.js";
import {
    getComfyNodeById,
    getComfyNodeFromGraph,
    getComfyRootGraph,
    getComfyValidationNodeErrors,
    getDoctorRuntimeSettings,
    surfaceComfyValidationNodeErrors,
    resolveComfyNodeTarget,
} from "./comfyui_frontend_compat.js";
import { DoctorAPI } from "./doctor_api.js";
import { doctorFetch } from "./utils/doctor_http.js";
import { registerThemeRoot } from "./utils/doctor_theme.js";
import {
    extractErrorInfo,
    truncateError,
    updateRightErrorPanel,
} from "./doctor_right_panel.js";
import { doctorContext } from "./doctor_state.js";
import { describeLlmError } from "./utils/llm_error_text.js";
import { toSafeCount } from "./utils/stats_logic.js";
import { buildChatErrorContext } from "./chat_workflow_context.js";
import {
    OWNERSHIP_FIELD,
    carryOwnership,
    createPromptWorkflowMap,
    ownershipFromDetail,
    resolveOwnedTarget,
} from "./utils/workflow_ownership.js";
import { createVanillaChatState } from "./utils/vanilla_chat_state.js";

/**
 * CRITICAL INITIALIZATION WARNING (Added 2026-01-03)
 * ===================================================
 * This class uses ASYNC initialization via loadUIText().
 *
 * DO NOT call doctorUI.getUIText() BEFORE the DoctorUI instance is created!
 *
 * Problem Pattern (INCORRECT):
 * ```javascript
 * const label = doctorUI.getUIText('some_key');  // ❌ ERROR: doctorUI doesn't exist yet!
 * const doctorUI = new DoctorUI({...});  // Created AFTER usage
 * ```
 *
 * Correct Pattern:
 * ```javascript
 * const doctorUI = new DoctorUI({...});  // Create FIRST
 * // Then use getUIText() in code that runs AFTER initialization
 * ```
 *
 * For code that runs BEFORE DoctorUI creation (e.g., ComfyUI settings registration),
 * use hardcoded fallback strings instead of getUIText().
 *
 * See: web/doctor.js lines 75, 119 for examples of correct hardcoded fallbacks.
 */
export class DoctorUI {
    constructor(options = {}) {
        // ═══════════════════════════════════════════════════════════════
        // CRITICAL: Language Fallback Configuration
        // ═══════════════════════════════════════════════════════════════
        // ⚠️ WARNING: Fallback must be 'en' (NOT 'zh_TW' or other languages)
        //
        // This fallback is used when options.language is undefined/null
        // MUST MATCH:
        //   - Backend: i18n.py (_current_language = "en")
        //   - Frontend: doctor.js (DEFAULTS.LANGUAGE = "en")
        //
        // Last Modified: 2026-01-03 (Fixed from 'zh_TW' to 'en')
        // ═══════════════════════════════════════════════════════════════
        this.language = options.language || 'en';  // ⚠️ DO NOT CHANGE fallback
        this.pollInterval = options.pollInterval || 2000;
        // F17: Use strict check - default is now true for new installs
        this.autoOpenOnError = options.autoOpenOnError !== undefined ? options.autoOpenOnError : true;
        this.enableNotifications = options.enableNotifications !== undefined ? options.enableNotifications : true;
        this.api = options.api || null;  // ComfyUI API for event subscription

        this.focusRequestGeneration = 0;
        this.pendingNodeFocus = null;
        this.isVisible = false;
        this.panel = null;
        this.pollTimerId = null;

        // ═══════════════════════════════════════════════════════════════
        // 5B.1: Island Mode Gating Flags
        // ═══════════════════════════════════════════════════════════════
        // When Preact islands are active, DoctorUI should NOT manipulate
        // their DOM directly. These flags are set by tab renderers.
        // ═══════════════════════════════════════════════════════════════
        this.chatIslandActive = false;
        this.statsIslandActive = false;

        // Deduplication state
        this.lastErrorHash = null;
        this.lastErrorTimestamp = 0;
        this.ERROR_DEBOUNCE_MS = 1000;  // Ignore duplicate errors within 1 second
        this.nodeContextBySignature = new Map();
        this.executionLineageByKey = new Map();
        this.EXECUTION_LINEAGE_TTL_MS = 5 * 60 * 1000;
        // R88: which workflow each prompt came from. Deliberately NOT cleared with the execution lineage
        // or on reconnect: a running prompt outlives a reconnect and its error can still arrive after
        // it; the map's own 32-entry bound keeps it small.
        this.promptWorkflows = createPromptWorkflowMap();
        // R85: history, single in-flight request, Stop and Clear of the vanilla fallback chat.
        this.vanillaChat = createVanillaChatState();
        this.MAX_EXECUTION_LINEAGE_ENTRIES = 200;
        this.lastIgnoredAccountPrecondition = null;

        // ═══════════════════════════════════════════════════════════════
        // CRITICAL: UI Text Loading Order
        // ═══════════════════════════════════════════════════════════════
        // ⚠️ WARNING: this.uiText MUST be loaded BEFORE createSidebar()
        //
        // Common Bug Pattern (INCORRECT):
        //   this.uiText = {};
        //   this.loadUIText();        // ❌ Async, doesn't wait
        //   this.createSidebar();     // ❌ Creates UI before translations load
        //   Result: All UI text shows "[Missing: key_name]"
        //
        // Correct Pattern (CURRENT):
        //   this.uiText = {};
        //   this.loadUIText().then(() => {  // ✅ Wait for translations
        //       this.createSidebar();       // ✅ Create UI after load
        //   });
        //
        // Why This Matters:
        //   - Sidebar uses getUIText() extensively (save_settings_btn, etc.)
        //   - If uiText is empty {}, getUIText() returns "[Missing: ...]"
        //   - Users see broken UI with missing translations
        //
        // Last Modified: 2026-01-03 (Fixed race condition)
        // ═══════════════════════════════════════════════════════════════
        this.uiText = {};
        this.meta = null;

        this.createStyles();
        this.createMenuButton();

        // ⚠️ CRITICAL: Load UI text FIRST, then create sidebar
        // DO NOT move createSidebar() before loadUIText() completes!
        // NOTE: doctor.js awaits uiTextReady before registerSidebarTab to avoid "[Missing]" tooltip/title.
        this.uiTextReady = this.loadUIText().then(() => {
            this.createSidebar();
        });

        // Subscribe to ComfyUI execution_error events (instant, more accurate)
        this.subscribeToExecutionErrors();

        // Start polling for errors (fallback for non-execution errors)
        this.startErrorMonitor();

        // Note: LLM settings are registered in doctor.js
    }

    /**
     * Load UI text translations from backend
     *
     * ⚠️ ASYNC WARNING (Added 2026-01-03):
     * This method is asynchronous and does NOT block the constructor.
     * this.uiText will be empty {} until this promise resolves.
     *
     * This means:
     * - getUIText() will return "[Missing: key]" if called before this completes
     * - UI elements created in constructor may initially show fallback text
     * - Language updates happen via updateUILanguage() after loading
     */
    async loadUIText() {
        try {
            const endpoint = `/doctor/ui_text?lang=${encodeURIComponent(this.language || 'en')}`;

            const response = await doctorFetch(endpoint);

            const data = (response && typeof response.json === 'function')
                ? await response.json()
                : response;
            this.uiText = data.text || {};
            this.meta = data.meta || null;
            console.log(`[ComfyUI-Doctor] Loaded UI text for language: ${data.language}, Keys: ${Object.keys(this.uiText).length}`);
            if (this.uiText.statistics_title) console.log(`[ComfyUI-Doctor] statistics_title: ${this.uiText.statistics_title}`);
            else console.log(`[ComfyUI-Doctor] statistics_title MISSING`);

            // Update UI if already created
            if (this.panel) {
                this.updateUILanguage();
            }
        } catch (error) {
            console.error("[ComfyUI-Doctor] Failed to load UI text:", error);
            // Fallback to English defaults
            this.uiText = {
                "info_title": "INFO",
                "info_message": "Click 🏥 Doctor button (left sidebar) to analyze errors with AI",
                "settings_hint": "Settings available in",
                "settings_path": "ComfyUI Settings → Doctor",
                "sidebar_hint": "Open the Doctor sidebar (left panel) to analyze with AI",
                "locate_node_btn": "Locate Node on Canvas",
                "stop_btn": "Stop Generating",
                "generation_stopped_user": "Generation stopped by user.",
                "locate_error_other_workflow": "This error came from a different workflow than the one open now",
                "locate_error_class_mismatch": "The node with this ID is not the node that failed",
                "no_errors": "No active errors detected.",
                "analyze_with_ai": "✨ Analyze with AI",
                "ai_analysis_title": "AI Analysis:",
                "thinking": "Thinking...",
                "missing_api_key_title": "Missing API Key",
                "api_key_tip": "Tip: Prefer using Google AI Studio's free API quota for AI debugging. For more info, see:",
                "connecting_to_ai": "Connecting to AI...",
                "connecting_to_local_llm": "Connecting to local LLM...",
                "system_running_smoothly": "System running smoothly",
                "no_errors_detected": "No errors detected",
                "node_label": "Node",
                "ask_ai_placeholder": "Ask AI about this error...",
                "send_btn": "Send",
                "clear_btn": "Clear",
                "doctor_ai_title": "🤖 Doctor AI",
                "expand_btn": "Expand",
                "regenerate_btn": "Regenerate Last",
                "stop_btn": "Stop Generating",
                "confirm_clear": "Clear conversation?",
                "clear_history": "Clear History",
                "statistics_title": "Error Statistics",
                "stats_total_errors": "Total (30d)",
                "stats_last_24h": "Last 24h",
                "stats_last_7d": "Last 7d",
                "stats_last_30d": "Last 30d",
                "stats_top_patterns": "Top Error Patterns",
                "stats_resolution_rate": "Resolution Rate",
                "stats_error": "Failed to load statistics",
                "stats_categories": "Categories",
                "stats_loading": "Loading...",
                "stats_no_data": "No data yet",
                "stats_resolved": "Resolved",
                "stats_unresolved": "Unresolved",
                "stats_ignored": "Ignored",
                "category_memory": "Memory",
                "category_workflow": "Workflow",
                "category_model_loading": "Model Loading",
                "category_framework": "Framework",
                "category_generic": "Generic",
            };
            this.meta = {
                name: "ComfyUI-Doctor",
                version: "unknown",
                repository: "https://github.com/rookiestar28/ComfyUI-Doctor",
            };
        }
    }

    /**
     * Get translated UI text by key
     *
     * ⚠️ TIMING WARNING (Added 2026-01-03):
     * This method can only be called AFTER the DoctorUI instance is created.
     * If this.uiText hasn't loaded yet, it returns "[Missing: key]".
     *
     * DO NOT use this in code that runs before DoctorUI instantiation!
     * Use hardcoded fallback strings instead for early initialization code.
     */
    getUIText(key) {
        return this.uiText[key] || `[Missing: ${key}]`;
    }

    /**
     * Show the sidebar status dot's state. The colour comes from the stylesheet (`data-state` selects the
     * `--doctor-dot-ok` or `--doctor-dot-error` token); the accessible name carries the state in words, so the
     * dot never relies on colour alone. IMPORTANT: do not set a colour inline here; an inline style would win
     * over the theme and the dot would stay wrong in the other colour scheme.
     * @param {boolean} hasError True while the latest diagnosis is an error
     */
    setStatusDotState(hasError) {
        const dot = document.getElementById('doctor-tab-status');
        if (!dot) return;
        dot.dataset.state = hasError ? 'error' : 'ok';
        const text = this.uiText?.[hasError ? 'sidebar_status_error' : 'sidebar_status_ok'];
        dot.setAttribute('aria-label', (typeof text === 'string' && text.trim())
            ? text
            : (hasError ? 'Status: error detected' : 'Status: no errors'));
    }

    /**
     * Update UI language when language changes
     */
    updateUILanguage() {
        // This will be called when language changes
        // For now, we'll implement the specific UI updates in the relevant methods
        this.updateInfoCard();
        this.updateLogCard();
        this.updateStatisticsPanel();
    }

    /**
     * Update INFO card with current language
     */
    updateInfoCard() {
        const infoCard = document.querySelector('#doctor-content-area .doctor-card:first-child');
        if (infoCard) {
            infoCard.innerHTML = `
                <div class="doctor-card-title">${this.getUIText('info_title')}</div>
                <div class="doctor-card-body" style="font-size:12px;color:#888;line-height:1.6;">
                    ${this.getUIText('info_message')}
                </div>
            `;
        }
    }

    /**
     * Subscribe to ComfyUI's native execution_error WebSocket events.
     * This provides instant error notifications with accurate node context.
     */
    subscribeToExecutionErrors() {
        if (!this.api) {
            console.warn("[ComfyUI-Doctor] API not available, relying on polling only");
            return;
        }

        this.api.addEventListener("executing", (event) => {
            const detail = this.extractEventDetail(event);
            ownershipFromDetail(detail, this.promptWorkflows);
            this.rememberExecutionLineage(detail);
        });
        this.api.addEventListener("executed", (event) => {
            const detail = this.extractEventDetail(event);
            ownershipFromDetail(detail, this.promptWorkflows);
            this.rememberExecutionLineage(detail);
        });
        this.api.addEventListener("progress_state", (event) => {
            const detail = this.extractEventDetail(event);
            ownershipFromDetail(detail, this.promptWorkflows);
            this.rememberProgressStateLineage(detail);
        });
        this.api.addEventListener("execution_start", (event) => {
            const detail = this.extractEventDetail(event);
            ownershipFromDetail(detail, this.promptWorkflows);
            this.clearExecutionLineage(detail?.prompt_id);
            this.scheduleFrontendValidationErrorSync();
        });
        this.api.addEventListener("execution_success", (event) => {
            const detail = this.extractEventDetail(event);
            ownershipFromDetail(detail, this.promptWorkflows);
            this.clearExecutionLineage(detail?.prompt_id);
        });
        this.api.addEventListener("execution_interrupted", (event) => {
            const detail = this.extractEventDetail(event);
            ownershipFromDetail(detail, this.promptWorkflows);
            this.clearExecutionLineage(detail?.prompt_id);
        });
        this.api.addEventListener("reconnected", () => {
            this.clearExecutionLineage();
        });

        this.api.addEventListener("execution_error", (event) => {
            console.log("[ComfyUI-Doctor] 🔴 Execution error received via WebSocket");

            const detail = this.extractEventDetail(event);
            const ownership = ownershipFromDetail(detail, this.promptWorkflows);
            const {
                node_id,
                node_type,
                exception_message,
                exception_type,
                display_node,
                parent_node,
                real_node_id,
                current_inputs,
                current_outputs,
            } = detail;
            const cachedLineage = this.lookupExecutionLineage(detail);
            const enrichedDisplayNode = display_node || cachedLineage?.display_node || null;
            const enrichedParentNode = parent_node || cachedLineage?.parent_node || null;
            const enrichedRealNodeId = real_node_id || cachedLineage?.real_node_id || null;
            const preferredNodeId = enrichedDisplayNode || node_id || enrichedRealNodeId;
            const tracebackText = this.formatExecutionTraceback(detail);
            const accountPrecondition = this.resolveDoctorAccountPrecondition(exception_type, exception_message);
            if (accountPrecondition) {
                this.lastIgnoredAccountPrecondition = {
                    kind: accountPrecondition,
                    node_type: node_type || null,
                    timestamp: new Date().toISOString(),
                };
                console.log("[ComfyUI-Doctor] Account precondition routed outside Doctor error display");
                return;
            }

            // Create error hash for deduplication
            const errorHash = this.getErrorHash(preferredNodeId, exception_type, exception_message);

            if (this.shouldIgnoreDuplicateError(errorHash)) {
                console.log("[ComfyUI-Doctor] Duplicate error ignored");
                return;
            }

            const subgraphLineage = [enrichedParentNode, enrichedDisplayNode, enrichedRealNodeId, node_id]
                .filter(value => value !== null && value !== undefined && value !== '')
                .map(value => String(value))
                .filter((value, index, self) => self.indexOf(value) === index);

            // Build data object compatible with existing updateLogCard
            const data = {
                last_error: tracebackText || `${exception_type}: ${exception_message}`,
                traceback: tracebackText,
                suggestion: null,  // Will be fetched from backend or analyzed by AI
                timestamp: new Date().toISOString(),
                execution_context: {
                    current_inputs: current_inputs || null,
                    current_outputs: current_outputs || null,
                    has_traceback: Boolean(tracebackText),
                },
                node_context: {
                    node_id: node_id ? String(node_id) : null,
                    node_name: node_type || null,  // node_type is the class name
                    node_class: node_type || null,
                    custom_node_path: null,
                    display_node: enrichedDisplayNode ? String(enrichedDisplayNode) : null,
                    parent_node: enrichedParentNode ? String(enrichedParentNode) : null,
                    real_node_id: enrichedRealNodeId ? String(enrichedRealNodeId) : null,
                    preferred_node_id: preferredNodeId ? String(preferredNodeId) : null,
                    subgraph_lineage: subgraphLineage,
                },
            };
            // R88: a TOP-LEVEL field on purpose. node_context is sanitized into the LLM prompt, and a
            // workflow id must never travel with a chat request (buildChatErrorContext strips this field).
            if (ownership) data[OWNERSHIP_FIELD] = ownership;

            // Update UI
            this.handleNewError(data);
        });

        console.log("[ComfyUI-Doctor] 📡 Subscribed to execution_error events");
    }

    extractEventDetail(event) {
        return event?.detail || event || {};
    }

    lineageCacheKey(promptId, nodeId) {
        if (nodeId === null || nodeId === undefined || nodeId === '') return null;
        return `${promptId || '*'}:${String(nodeId)}`;
    }

    rememberExecutionLineage(detail) {
        if (!detail || typeof detail !== 'object') return;
        const lineage = {
            prompt_id: detail.prompt_id || null,
            node_id: detail.node_id || detail.node || null,
            display_node: detail.display_node || detail.display_node_id || null,
            parent_node: detail.parent_node || detail.parent_node_id || null,
            real_node_id: detail.real_node_id || detail.real_node || null,
            timestamp: Date.now(),
        };

        if (!lineage.node_id && !lineage.display_node && !lineage.real_node_id) return;
        this.storeExecutionLineage(lineage);
    }

    rememberProgressStateLineage(detail) {
        const nodes = detail?.nodes;
        if (!nodes || typeof nodes !== 'object') return;

        Object.entries(nodes).forEach(([fallbackNodeId, state]) => {
            if (!state || typeof state !== 'object') return;
            this.storeExecutionLineage({
                prompt_id: state.prompt_id || detail.prompt_id || null,
                node_id: state.node_id || fallbackNodeId,
                display_node: state.display_node_id || state.display_node || null,
                parent_node: state.parent_node_id || state.parent_node || null,
                real_node_id: state.real_node_id || state.real_node || null,
                timestamp: Date.now(),
            });
        });
    }

    storeExecutionLineage(lineage) {
        this.compactExecutionLineage();
        const ids = [lineage.node_id, lineage.display_node, lineage.real_node_id]
            .filter(value => value !== null && value !== undefined && value !== '')
            .map(value => String(value));

        ids.forEach((id) => {
            const promptKey = this.lineageCacheKey(lineage.prompt_id, id);
            const globalKey = this.lineageCacheKey(null, id);
            if (promptKey) this.executionLineageByKey.set(promptKey, lineage);
            if (globalKey) this.executionLineageByKey.set(globalKey, lineage);
        });
    }

    lookupExecutionLineage(detail) {
        this.compactExecutionLineage();
        const promptId = detail?.prompt_id || null;
        const ids = [detail?.node_id, detail?.display_node, detail?.real_node_id]
            .filter(value => value !== null && value !== undefined && value !== '')
            .map(value => String(value));

        for (const id of ids) {
            const promptKey = this.lineageCacheKey(promptId, id);
            const globalKey = this.lineageCacheKey(null, id);
            const match = this.executionLineageByKey.get(promptKey) || this.executionLineageByKey.get(globalKey);
            if (match) return match;
        }
        return null;
    }

    compactExecutionLineage() {
        const now = Date.now();
        for (const [key, lineage] of this.executionLineageByKey.entries()) {
            if (!lineage?.timestamp || (now - lineage.timestamp) > this.EXECUTION_LINEAGE_TTL_MS) {
                this.executionLineageByKey.delete(key);
            }
        }

        while (this.executionLineageByKey.size > this.MAX_EXECUTION_LINEAGE_ENTRIES) {
            const oldestKey = this.executionLineageByKey.keys().next().value;
            if (oldestKey === undefined) break;
            this.executionLineageByKey.delete(oldestKey);
        }
    }

    clearExecutionLineage(promptId = null) {
        if (!promptId) {
            this.executionLineageByKey.clear();
            return;
        }
        const prefix = `${promptId}:`;
        for (const key of this.executionLineageByKey.keys()) {
            if (key.startsWith(prefix)) {
                this.executionLineageByKey.delete(key);
            }
        }
    }

    /**
     * Generate a hash for error deduplication.
     */
    getErrorHash(nodeId, exceptionType, exceptionMessage) {
        const msg = exceptionMessage ? exceptionMessage.slice(0, 100) : '';
        return `${nodeId || 'unknown'}-${exceptionType || 'Error'}-${msg}`;
    }

    shouldIgnoreDuplicateError(errorHash) {
        const now = Date.now();
        if (errorHash === this.lastErrorHash && (now - this.lastErrorTimestamp) < this.ERROR_DEBOUNCE_MS) {
            return true;
        }

        this.lastErrorHash = errorHash;
        this.lastErrorTimestamp = now;
        return false;
    }

    resolveDoctorAccountPrecondition(exceptionType, exceptionMessage) {
        const message = typeof exceptionMessage === 'string'
            ? exceptionMessage.trim()
            : '';
        if (!message) return null;

        const exactMatches = new Map([
            ['Unauthorized: Please login first to use this node.', 'sign_in'],
            ['Payment Required: Please add credits to your account to use this node.', 'credits'],
            ['Payment Required: Please add credits to your workspace to continue.', 'credits'],
            ['Workspace has no active subscription. Please subscribe to a plan to continue.', 'subscription'],
            ['User has no active subscription. Please subscribe to a plan to continue.', 'subscription'],
            ['Subscription required to queue workflows', 'subscription'],
        ]);

        if (exactMatches.has(message)) {
            return exactMatches.get(message);
        }

        if (message.toLowerCase().startsWith('the following private models require a subscription upgrade:')) {
            return 'subscription';
        }

        return null;
    }

    normalizeNodeId(nodeId) {
        if (nodeId === null || nodeId === undefined || nodeId === '') return null;
        return String(nodeId);
    }

    getPreferredNodeId(nodeContext) {
        if (!nodeContext) return null;
        return (
            this.normalizeNodeId(nodeContext.preferred_node_id)
            || this.normalizeNodeId(nodeContext.display_node)
            || this.normalizeNodeId(nodeContext.node_id)
            || this.normalizeNodeId(nodeContext.real_node_id)
        );
    }

    formatExecutionTraceback(detail) {
        if (!detail) return null;
        const traceback = detail.traceback;
        const tracebackText = Array.isArray(traceback)
            ? traceback.join('\n')
            : (typeof traceback === 'string' ? traceback : '');
        if (!tracebackText) return null;

        const summary = [detail.exception_type, detail.exception_message]
            .filter(Boolean)
            .join(': ');
        if (!summary || tracebackText.includes(summary)) {
            return tracebackText;
        }
        return `${tracebackText}\n${summary}`;
    }

    scheduleFrontendValidationErrorSync() {
        this.syncFrontendValidationErrors();
        window.setTimeout(() => this.syncFrontendValidationErrors(), 50);
    }

    syncFrontendValidationErrors() {
        const rawNodeErrors = getComfyValidationNodeErrors(app);
        if (!rawNodeErrors) return;
        const nodeErrors = surfaceComfyValidationNodeErrors(rawNodeErrors, app);

        const frontendAggregateGroups = this.buildFrontendAggregateGroupsFromNodeErrors(nodeErrors);

        Object.entries(nodeErrors).forEach(([nodeId, nodeError]) => {
            const normalized = this.normalizeFrontendValidationError(nodeId, nodeError, frontendAggregateGroups);
            if (!normalized) return;

            const errorHash = this.getErrorHash(
                normalized.node_context?.preferred_node_id || normalized.node_context?.node_id,
                "ValidationError",
                normalized.execution_context?.validation_summary || normalized.last_error,
            );
            if (this.shouldIgnoreDuplicateError(errorHash)) return;

            this.handleNewError(normalized);
        });
    }

    normalizeFrontendValidationError(nodeId, nodeError, frontendAggregateGroups = null) {
        if (!nodeError || typeof nodeError !== 'object') return null;

        const validationErrors = Array.isArray(nodeError.errors) ? nodeError.errors : [];
        if (!validationErrors.length) return null;

        const preferredNodeId = this.normalizeNodeId(nodeId);
        if (!preferredNodeId) return null;

        const graphNode = getComfyNodeById(preferredNodeId, app);
        const nodeClass = nodeError.class_type || graphNode?.type || graphNode?.title || 'Unknown';
        const sourceProvenance = validationErrors
            .map(error => {
                const extraInfo = error?.extra_info;
                if (
                    typeof extraInfo?.source_execution_id !== 'string'
                    || typeof extraInfo?.source_input_name !== 'string'
                    || typeof extraInfo?.input_name !== 'string'
                ) {
                    return null;
                }
                return {
                    visible_execution_id: preferredNodeId,
                    visible_input_name: extraInfo.input_name,
                    source_execution_id: extraInfo.source_execution_id,
                    source_input_name: extraInfo.source_input_name,
                };
            })
            .filter(Boolean)
            .filter((item, index, items) => items.findIndex(candidate =>
                candidate.visible_execution_id === item.visible_execution_id
                && candidate.visible_input_name === item.visible_input_name
                && candidate.source_execution_id === item.source_execution_id
                && candidate.source_input_name === item.source_input_name
            ) === index);
        const fullySurfaced = sourceProvenance.length === validationErrors.length;
        const primarySourceId = fullySurfaced
            ? this.normalizeNodeId(sourceProvenance[0]?.source_execution_id)
            : null;
        const hasVisibleSourceSplit = Boolean(
            primarySourceId && primarySourceId !== preferredNodeId,
        );
        const sourceExecutionIds = sourceProvenance
            .map(item => this.normalizeNodeId(item.source_execution_id))
            .filter(Boolean);
        const subgraphLineage = [preferredNodeId, ...sourceExecutionIds]
            .filter((value, index, values) => values.indexOf(value) === index);
        const summary = validationErrors
            .map(error => this.formatFrontendValidationError(error))
            .filter(Boolean)
            .join('; ');
        if (!summary) return null;

        const catalogErrors = validationErrors
            .map(error => this.resolveFrontendValidationCatalogError(error, nodeClass))
            .filter(Boolean);
        const catalogGroups = this.groupFrontendValidationCatalogErrors(catalogErrors);
        const aggregateGroups = Array.isArray(frontendAggregateGroups)
            ? frontendAggregateGroups
            : this.groupFrontendAggregateErrors(catalogErrors);
        const aggregateDisplaySummary = aggregateGroups
            .map(group => `${group.display_title}: ${group.display_message}`)
            .filter(Boolean)
            .join('; ');
        const validationDisplaySummary = (aggregateDisplaySummary || catalogGroups
            .map(group => `${group.display_title}: ${group.display_message}`)
            .filter(Boolean)
            .join('; '));
        const validationDetailsSummary = catalogErrors
            .map(error => error.display_details || error.display_message || error.raw_summary)
            .filter(Boolean)
            .join('; ');

        return {
            last_error: `ValidationError: ${summary}`,
            traceback: null,
            suggestion: validationDetailsSummary || `Validation Error in ${nodeClass}: ${summary}. Check input connections and ensure node requirements are met.`,
            timestamp: new Date().toISOString(),
            execution_context: {
                source: "extensionManager.lastNodeErrors",
                has_traceback: false,
                validation_summary: summary,
                validation_display_summary: validationDisplaySummary,
                validation_details_summary: validationDetailsSummary,
                validation_catalog_errors: catalogErrors,
                validation_catalog_groups: catalogGroups,
                frontend_error_groups: aggregateGroups,
                frontend_error_group_count: aggregateGroups.length,
                frontend_error_total_count: aggregateGroups.reduce((sum, group) => sum + group.count, 0),
                frontend_error_group_source: aggregateGroups.length
                    ? 'doctor.host_aggregate_overlap'
                    : 'doctor.validation_catalog',
                validation_error_count: validationErrors.length,
                validation_surface_source: sourceProvenance.length
                    ? 'doctor.public_graph'
                    : 'doctor.raw_fallback',
                validation_source_provenance: sourceProvenance,
            },
            node_context: {
                node_id: hasVisibleSourceSplit ? primarySourceId : preferredNodeId,
                node_name: nodeClass,
                node_class: nodeClass,
                custom_node_path: null,
                display_node: hasVisibleSourceSplit ? preferredNodeId : null,
                parent_node: null,
                real_node_id: hasVisibleSourceSplit ? primarySourceId : null,
                preferred_node_id: preferredNodeId,
                subgraph_lineage: subgraphLineage,
            },
        };
    }

    formatFrontendValidationError(error) {
        if (!error || typeof error !== 'object') return '';

        const inputName = error.extra_info?.input_name;
        const label = error.type || 'validation_error';
        const message = error.message || error.details || '';
        const details = error.details && error.details !== message ? error.details : '';
        return [label, inputName ? `input "${inputName}"` : '', message, details]
            .filter(Boolean)
            .join(': ');
    }

    resolveFrontendValidationCatalogError(error, nodeClass) {
        if (!error || typeof error !== 'object') return null;

        const nodeName = this.normalizeValidationCatalogNodeName(nodeClass);
        const inputName = this.getValidationCatalogInputName(error);
        const errorType = error.type || 'unknown_validation_error';
        const rawDetails = this.getValidationCatalogRawDetails(error);
        const rawSummary = this.formatFrontendValidationError(error);
        const params = this.getValidationCatalogParams(error, nodeName, inputName, rawDetails, errorType);
        const rule = this.getValidationCatalogRule(error, rawDetails);
        const displayDetails = this.resolveValidationCatalogDetails(error, rule.catalog_id, params);
        const toastMessage = this.resolveValidationCatalogToastMessage(error, rule.catalog_id, params, displayDetails);
        const hostAggregateGroup = this.resolveFrontendHostAggregateGroup(error, rule.catalog_id, params, rawSummary);

        return {
            error_type: errorType,
            catalog_id: rule.catalog_id,
            display_title: rule.display_title,
            display_message: rule.display_message,
            display_details: displayDetails,
            display_item_label: rule.item_label === 'node'
                ? nodeName
                : `${nodeName} - ${inputName}`,
            toast_title: rule.toast_title,
            toast_message: toastMessage,
            raw_message: error.message || '',
            raw_details: error.details || '',
            raw_summary: rawSummary,
            host_aggregate_group: hostAggregateGroup,
        };
    }

    groupFrontendValidationCatalogErrors(catalogErrors) {
        const groups = new Map();

        catalogErrors.forEach((error) => {
            if (!error?.catalog_id) return;
            if (!groups.has(error.catalog_id)) {
                groups.set(error.catalog_id, {
                    catalog_id: error.catalog_id,
                    display_title: error.display_title,
                    display_message: error.display_message,
                    count: 0,
                });
            }
            groups.get(error.catalog_id).count += 1;
        });

        return Array.from(groups.values());
    }

    buildFrontendAggregateGroupsFromNodeErrors(nodeErrors) {
        if (!nodeErrors || typeof nodeErrors !== 'object') return [];

        const catalogErrors = [];
        Object.entries(nodeErrors).forEach(([nodeId, nodeError]) => {
            if (!nodeError || typeof nodeError !== 'object') return;
            const validationErrors = Array.isArray(nodeError.errors) ? nodeError.errors : [];
            if (!validationErrors.length) return;

            const graphNode = getComfyNodeById(this.normalizeNodeId(nodeId), app);
            const nodeClass = nodeError.class_type || graphNode?.type || graphNode?.title || 'Unknown';
            validationErrors.forEach((error) => {
                const catalogError = this.resolveFrontendValidationCatalogError(error, nodeClass);
                if (catalogError) catalogErrors.push(catalogError);
            });
        });

        return this.groupFrontendAggregateErrors(catalogErrors);
    }

    groupFrontendAggregateErrors(catalogErrors) {
        const groups = new Map();

        catalogErrors.forEach((error) => {
            const sourceGroup = error?.host_aggregate_group;
            if (!sourceGroup?.type) return;

            const key = sourceGroup.group_key || sourceGroup.type;
            if (!groups.has(key)) {
                groups.set(key, {
                    type: sourceGroup.type,
                    group_key: key,
                    catalog_id: sourceGroup.catalog_id || key,
                    display_title: sourceGroup.display_title,
                    display_message: sourceGroup.display_message,
                    priority: sourceGroup.priority,
                    count: 0,
                });
            }
            groups.get(key).count += 1;
        });

        return Array.from(groups.values()).sort((a, b) => a.priority - b.priority);
    }

    resolveFrontendHostAggregateGroup(error, catalogId, params, rawSummary) {
        if (this.isSwapNodeValidationError(error)) {
            return {
                type: 'swap_nodes',
                group_key: 'swap_nodes',
                catalog_id: 'swap_nodes',
                display_title: 'Swap Nodes',
                display_message: 'One or more missing nodes have compatible replacements.',
                priority: 0,
            };
        }

        if (this.isMissingNodeValidationError(error)) {
            return {
                type: 'missing_node',
                group_key: 'missing_node',
                catalog_id: 'missing_node',
                display_title: 'Missing Node Packs',
                display_message: 'One or more node types are unavailable.',
                priority: 1,
            };
        }

        if (this.isMissingModelValidationError(error, rawSummary)) {
            return {
                type: 'missing_model',
                group_key: 'missing_model',
                catalog_id: 'missing_model',
                display_title: 'Missing Models',
                display_message: 'Some referenced models are unavailable.',
                priority: 2,
            };
        }

        if (catalogId === 'image_not_loaded' || this.isMissingMediaValidationError(error, rawSummary)) {
            return {
                type: 'missing_media',
                group_key: 'missing_media',
                catalog_id: 'missing_media',
                display_title: 'Missing Inputs',
                display_message: 'Some referenced input files are unavailable.',
                priority: 3,
            };
        }

        return null;
    }

    isSwapNodeValidationError(error) {
        const type = String(error?.type || '').toLowerCase();
        const info = error?.extra_info || {};
        return (
            type === 'swap_nodes'
            || type === 'missing_node_replaceable'
            || type === 'node_replacement_available'
            || info.isReplaceable === true
            || info.is_replaceable === true
            || Boolean(info.replacement?.new_node_id || info.new_node_id)
        );
    }

    isMissingNodeValidationError(error) {
        const type = String(error?.type || '').toLowerCase();
        return type === 'missing_node' || type === 'node_type_missing';
    }

    isMissingModelValidationError(error, rawSummary) {
        const type = String(error?.type || '').toLowerCase();
        if (this.isOrdinaryValidationCatalogType(type)) {
            return false;
        }
        if ([
            'missing_model',
            'model_not_found',
            'model_file_not_found',
            'checkpoint_not_found',
            'model_missing',
        ].includes(type)) {
            return true;
        }

        const text = this.buildValidationSearchText(error, rawSummary);
        const mentionsModel = /\b(model|checkpoint|lora|vae|embedding|controlnet)\b/.test(text);
        const missingFile = (
            text.includes('not found')
            || text.includes('does not exist')
            || text.includes('no such file')
            || text.includes('missing model')
        );
        return mentionsModel && missingFile;
    }

    isMissingMediaValidationError(error, rawSummary) {
        const type = String(error?.type || '').toLowerCase();
        if ([
            'missing_media',
            'media_not_found',
            'image_not_found',
            'input_file_not_found',
            'image_not_loaded',
        ].includes(type)) {
            return true;
        }

        const text = this.buildValidationSearchText(error, rawSummary);
        const mentionsMedia = /\b(media|image|video|input file|input asset)\b/.test(text);
        const missingFile = (
            text.includes('not found')
            || text.includes('does not exist')
            || text.includes('no such file')
            || text.includes('could not be loaded')
            || text.includes("couldn't load")
        );
        return mentionsMedia && missingFile;
    }

    isOrdinaryValidationCatalogType(type) {
        return [
            'required_input_missing',
            'bad_linked_input',
            'return_type_mismatch',
            'invalid_input_type',
            'value_smaller_than_min',
            'value_bigger_than_max',
            'value_not_in_list',
            'custom_validation_failed',
            'exception_during_inner_validation',
            'exception_during_validation',
            'dependency_cycle',
        ].includes(type);
    }

    buildValidationSearchText(error, rawSummary) {
        const extraInfo = error?.extra_info || {};
        return [
            error?.type,
            error?.message,
            error?.details,
            rawSummary,
            extraInfo.input_name,
            extraInfo.filename,
            extraInfo.file,
            extraInfo.path,
            extraInfo.model_name,
            extraInfo.model_path,
            extraInfo.media_name,
        ]
            .filter(value => value !== null && value !== undefined)
            .map(value => String(value).toLowerCase())
            .join(' ');
    }

    getValidationCatalogRule(error, rawDetails) {
        if (this.isImageNotLoadedValidationError(error, rawDetails)) {
            return {
                catalog_id: 'image_not_loaded',
                display_title: 'Image not loaded',
                display_message: "The system couldn't load this image.",
                item_label: 'node',
                toast_title: "Input image couldn't be loaded",
            };
        }

        const rules = {
            required_input_missing: {
                catalog_id: 'missing_connection',
                display_title: 'Missing connection',
                display_message: 'Required input slots have no connection feeding them.',
                item_label: 'nodeInput',
                toast_title: 'Required input missing',
            },
            bad_linked_input: {
                catalog_id: 'bad_linked_input',
                display_title: 'Invalid connection',
                display_message: 'A node connection could not be read correctly.',
                item_label: 'nodeInput',
                toast_title: 'Invalid connection',
            },
            return_type_mismatch: {
                catalog_id: 'return_type_mismatch',
                display_title: 'Invalid connection',
                display_message: 'Connected nodes are using incompatible input and output types.',
                item_label: 'nodeInput',
                toast_title: 'Invalid connection',
            },
            invalid_input_type: {
                catalog_id: 'invalid_input_type',
                display_title: 'Invalid input',
                display_message: 'An input value has the wrong type.',
                item_label: 'nodeInput',
                toast_title: 'Invalid input',
            },
            value_smaller_than_min: {
                catalog_id: 'value_smaller_than_min',
                display_title: 'Input out of range',
                display_message: 'Some input values are outside the allowed range.',
                item_label: 'nodeInput',
                toast_title: 'Input out of range',
            },
            value_bigger_than_max: {
                catalog_id: 'value_bigger_than_max',
                display_title: 'Input out of range',
                display_message: 'Some input values are outside the allowed range.',
                item_label: 'nodeInput',
                toast_title: 'Input out of range',
            },
            value_not_in_list: {
                catalog_id: 'value_not_in_list',
                display_title: 'Invalid input',
                display_message: 'Some input values are not available for this node.',
                item_label: 'nodeInput',
                toast_title: 'Invalid input',
            },
            custom_validation_failed: {
                catalog_id: 'custom_validation_failed',
                display_title: 'Invalid input',
                display_message: 'A node rejected one or more input values.',
                item_label: 'nodeInput',
                toast_title: 'Invalid input',
            },
            exception_during_inner_validation: {
                catalog_id: 'exception_during_inner_validation',
                display_title: 'Validation failed',
                display_message: "The workflow couldn't validate a connected node.",
                item_label: 'nodeInput',
                toast_title: 'Validation failed',
            },
            exception_during_validation: {
                catalog_id: 'exception_during_validation',
                display_title: 'Validation failed',
                display_message: 'The workflow could not be validated because a node validation check failed unexpectedly.',
                item_label: 'node',
                toast_title: 'Validation failed',
            },
            dependency_cycle: {
                catalog_id: 'dependency_cycle',
                display_title: 'Invalid workflow',
                display_message: 'The workflow has a circular node connection.',
                item_label: 'node',
                toast_title: 'Invalid workflow',
            },
            // IMPORTANT: match the exact host type; policy-message regexes can absorb unrelated account/403 failures.
            PARTNER_NODE_DISABLED: {
                catalog_id: 'partner_node_disabled',
                display_title: 'Node disabled by workspace policy',
                display_message: 'Workspace policy disabled this node. Select an allowed alternative to continue.',
                item_label: 'node',
                toast_title: 'Node disabled by workspace policy',
            },
        };

        return rules[error.type] || {
            catalog_id: 'unknown_validation_error',
            display_title: 'Validation failed',
            display_message: 'A node returned a validation error ComfyUI does not recognize.',
            item_label: 'node',
            toast_title: 'Validation failed',
        };
    }

    resolveValidationCatalogDetails(error, catalogId, params) {
        switch (catalogId) {
            case 'missing_connection':
                return `${params.nodeName} is missing a required input: ${params.inputName}`;
            case 'bad_linked_input':
                return `${params.nodeName} has an invalid connection for ${params.inputName}.`;
            case 'return_type_mismatch':
                if (params.expectedType !== undefined && params.receivedType !== undefined) {
                    return `${params.nodeName}'s ${params.inputName} input expects ${params.expectedType}, but the connected output is ${params.receivedType}.`;
                }
                return `${params.nodeName} has an incompatible connection for ${params.inputName}.`;
            case 'invalid_input_type':
                if (params.expectedType !== undefined && params.receivedValue !== undefined) {
                    return `The value ${params.receivedValue} for ${params.nodeName}'s ${params.inputName} couldn't be converted to ${params.expectedType}.`;
                }
                return `${params.nodeName} couldn't convert ${params.inputName} to the expected type.`;
            case 'value_smaller_than_min':
                if (params.receivedValue !== undefined && params.minValue !== undefined) {
                    return `The value ${params.receivedValue} for ${params.nodeName}'s ${params.inputName} is below the minimum ${params.minValue}.`;
                }
                return `${params.nodeName} has a value below the minimum for ${params.inputName}.`;
            case 'value_bigger_than_max':
                if (params.receivedValue !== undefined && params.maxValue !== undefined) {
                    return `The value ${params.receivedValue} for ${params.nodeName}'s ${params.inputName} is above the maximum ${params.maxValue}.`;
                }
                return `${params.nodeName} has a value above the maximum for ${params.inputName}.`;
            case 'value_not_in_list':
                if (params.receivedValue !== undefined) {
                    return `The value ${params.receivedValue} for ${params.nodeName}'s ${params.inputName} is not available.`;
                }
                return `${params.nodeName} has an unsupported value for ${params.inputName}.`;
            case 'custom_validation_failed':
                if (params.rawDetails) {
                    return `${params.nodeName} failed custom validation: ${params.rawDetails}`;
                }
                return `${params.nodeName} rejected the value for ${params.inputName}.`;
            case 'exception_during_inner_validation':
                if (params.rawDetails) {
                    return `${params.nodeName} couldn't validate ${params.inputName}: ${params.rawDetails}`;
                }
                return `${params.nodeName} couldn't validate ${params.inputName}.`;
            case 'exception_during_validation':
                if (params.rawDetails) {
                    return `${params.nodeName} failed during validation: ${params.rawDetails}`;
                }
                return `${params.nodeName} failed during validation.`;
            case 'dependency_cycle':
                if (params.rawDetails) {
                    return `${params.nodeName} is part of a circular connection: ${this.formatDependencyCycleDetails(params.rawDetails)}`;
                }
                return `${params.nodeName} is part of a circular connection.`;
            case 'partner_node_disabled':
                return `${params.nodeName} is disabled by workspace policy. Select an allowed alternative to continue.`;
            case 'image_not_loaded':
                return `The image for ${params.nodeName} couldn't be loaded. Try adding it again.`;
            case 'unknown_validation_error':
            default:
                if (params.rawDetails) {
                    return `${params.nodeName} returned an unrecognized validation error (${params.errorType}): ${params.rawDetails}`;
                }
                return `${params.nodeName} returned an unrecognized validation error: ${params.errorType}`;
        }
    }

    resolveValidationCatalogToastMessage(error, catalogId, params, displayDetails) {
        if ([
            'return_type_mismatch',
            'invalid_input_type',
            'value_smaller_than_min',
            'value_bigger_than_max',
            'value_not_in_list',
            'custom_validation_failed',
            'exception_during_inner_validation',
            'exception_during_validation',
        ].includes(catalogId)) {
            return displayDetails;
        }

        switch (catalogId) {
            case 'missing_connection':
                return `${params.nodeName} is missing a required input: ${params.inputName}`;
            case 'bad_linked_input':
                return `${params.nodeName} has an invalid connection for ${params.inputName}.`;
            case 'dependency_cycle':
                return `${params.nodeName} is part of a circular connection.`;
            case 'image_not_loaded':
                return `The image for ${params.nodeName} couldn't be loaded. Try adding it again.`;
            case 'unknown_validation_error':
                return `${params.nodeName} returned an unrecognized validation error.`;
            default:
                return displayDetails;
        }
    }

    getValidationCatalogParams(error, nodeName, inputName, rawDetails, errorType) {
        const params = {
            nodeName,
            inputName,
            errorType: errorType || 'unknown',
            rawDetails: rawDetails || '',
        };

        const receivedValue = this.formatValidationCatalogValue(error.extra_info?.received_value);
        const receivedType = this.formatValidationCatalogValue(error.extra_info?.received_type);
        const expectedType = this.getValidationInputConfigType(error);
        const minValue = this.getValidationInputConfigValue(error, 'min');
        const maxValue = this.getValidationInputConfigValue(error, 'max');

        if (receivedValue !== undefined) params.receivedValue = receivedValue;
        if (receivedType !== undefined) params.receivedType = receivedType;
        if (expectedType !== undefined) params.expectedType = expectedType;
        if (minValue !== undefined) params.minValue = minValue;
        if (maxValue !== undefined) params.maxValue = maxValue;

        return params;
    }

    normalizeValidationCatalogNodeName(nodeName) {
        return typeof nodeName === 'string' && nodeName.trim()
            ? nodeName.trim()
            : 'This node';
    }

    getValidationCatalogInputName(error) {
        const inputName = error?.extra_info?.input_name;
        return typeof inputName === 'string' && inputName.trim()
            ? inputName.trim()
            : 'unknown input';
    }

    getValidationCatalogRawDetails(error) {
        const parts = [
            typeof error?.message === 'string' ? error.message : '',
            typeof error?.details === 'string' ? error.details : '',
        ].filter(Boolean);
        return parts.join('\n').trim();
    }

    getValidationInputConfigType(error) {
        const inputConfig = error?.extra_info?.input_config;
        if (!Array.isArray(inputConfig)) return undefined;
        return this.formatValidationCatalogValue(inputConfig[0]);
    }

    getValidationInputConfigValue(error, key) {
        const inputConfig = error?.extra_info?.input_config;
        if (!Array.isArray(inputConfig)) return undefined;
        const config = inputConfig[1];
        if (!config || typeof config !== 'object') return undefined;
        return this.formatValidationCatalogValue(config[key]);
    }

    formatValidationCatalogValue(value) {
        if (value === undefined || value === null) return undefined;
        if (typeof value === 'string') return value;
        if (typeof value === 'number' || typeof value === 'boolean') {
            return String(value);
        }

        try {
            return JSON.stringify(value);
        } catch {
            return undefined;
        }
    }

    formatDependencyCycleDetails(details) {
        return String(details || '').replace(/\s*->\s*/g, ' to ');
    }

    isImageNotLoadedValidationError(error, rawDetails) {
        return error?.type === 'custom_validation_failed'
            && /invalid image file|\[errno 21\].*is a directory/i.test(rawDetails || '');
    }

    getComfyGraph() {
        if (!app) return null;
        return getComfyRootGraph(app);
    }

    getNodeFromGraph(graph, nodeId) {
        return getComfyNodeFromGraph(graph, nodeId);
    }

    getChildGraphFromNode(node) {
        return this.isHostSubgraphNode(node) ? node.subgraph : null;
    }

    isHostSubgraphNode(node) {
        if (!node?.subgraph) return false;
        try {
            return typeof node.isSubgraphNode !== 'function'
                || node.isSubgraphNode() === true;
        } catch {
            return false;
        }
    }

    isHostGroupNode(node) {
        if (!node) return false;
        // IMPORTANT: real SubgraphNode is virtual and exposes getInnerNodes();
        // classify its public child graph before applying group heuristics.
        if (this.isHostSubgraphNode(node)) return false;
        try {
            return node.isGroupNode?.() === true
                || node.isVirtualNode === true
                || typeof node.getInnerNodes === 'function';
        } catch {
            return false;
        }
    }

    getFocusTargetByExecutionId(nodeId) {
        return resolveComfyNodeTarget(nodeId, app, { allowGroupFallback: true });
    }

    getNodeByExecutionId(nodeId) {
        return this.getFocusTargetByExecutionId(nodeId)?.node || null;
    }

    navigateCanvasToGraph(graph, canvas = app?.canvas) {
        if (!canvas || !graph || app?.canvas !== canvas) return false;
        if (canvas.graph === graph) return true;

        // Keep the observed host subgraph/setGraph contract without repeating a
        // transition already completed by the subgraph setter's host listener.
        const subgraph = graph.isRootGraph || graph === this.getComfyGraph() ? undefined : graph;
        if (canvas.subgraph !== subgraph) canvas.subgraph = subgraph;
        if (app?.canvas !== canvas) return false;
        if (canvas.graph !== graph) {
            if (typeof canvas.setGraph === 'function') {
                canvas.setGraph(graph);
            } else {
                canvas.graph = graph;
            }
        }
        return app?.canvas === canvas && canvas.graph === graph;
    }

    cancelPendingNodeFocus() {
        const request = this.pendingNodeFocus;
        this.pendingNodeFocus = null;
        request?.cancelWait?.();
    }

    isCurrentNodeFocus(request) {
        const { canvas, root, graph, node, executionId } = request;
        if (this.pendingNodeFocus !== request
            || request.generation !== this.focusRequestGeneration
            || app?.canvas !== canvas || this.getComfyGraph() !== root
            || canvas.graph !== graph || (node.graph && node.graph !== graph)) return false;

        // Modern membership is authoritative; an old lookup must not resurrect a
        // removed/replaced node. Legacy hosts expose _nodes or getNodeById.
        const nodes = graph.nodes;
        if (Array.isArray(nodes)) {
            if (!nodes.includes(node)) return false;
        } else if (Array.isArray(graph._nodes)) {
            if (!graph._nodes.includes(node)) return false;
        } else if (this.getNodeFromGraph(graph, node.id) !== node) return false;

        if (executionId) {
            const current = this.getFocusTargetByExecutionId(executionId);
            if (current?.node !== node || current.graph !== graph) return false;
        }
        return true;
    }

    waitForNodeFocusFrame(request) {
        return new Promise((resolve) => {
            let frameId = null;
            let finished = false;
            const finish = (ready) => {
                if (finished) return;
                finished = true;
                window.clearTimeout(timeoutId);
                if (frameId !== null) window.cancelAnimationFrame?.(frameId);
                if (request.cancelWait === cancel) request.cancelWait = null;
                resolve(ready);
            };
            const cancel = () => finish(false);
            const timeoutId = window.setTimeout(() => finish(true), 100);
            request.cancelWait = cancel;
            if (typeof window.requestAnimationFrame === 'function') {
                frameId = window.requestAnimationFrame(() => finish(true));
            }
        });
    }

    getNodeBounds(node) {
        if (node?.boundingRect) return node.boundingRect;
        if (!Array.isArray(node?.pos)) return null;
        const width = Array.isArray(node.size) ? (node.size[0] || 100) : 100;
        const height = Array.isArray(node.size) ? (node.size[1] || 50) : 50;
        return [node.pos[0], node.pos[1], width, height];
    }

    async focusCanvasOnNode(node, graph, executionId = null) {
        this.cancelPendingNodeFocus();
        const canvas = app?.canvas;
        const root = this.getComfyGraph();
        if (!canvas || !node || !graph || !root) return false;
        const request = {
            canvas, root, graph, node, executionId,
            generation: ++this.focusRequestGeneration,
            cancelWait: null,
        };
        this.pendingNodeFocus = request;
        try {
            const graphChanged = canvas.graph !== graph;
            if (!this.navigateCanvasToGraph(graph, canvas)) return false;
            // CRITICAL: navigation and frame callbacks can replace the workflow,
            // canvas or node. Never select/frame a captured target without rechecking.
            if (!this.isCurrentNodeFocus(request)) return false;
            if (graphChanged) {
                await Promise.resolve();
                for (let frame = 0; frame < 2; frame++) {
                    if (!this.isCurrentNodeFocus(request)) return false;
                    if (!await this.waitForNodeFocusFrame(request)) return false;
                }
            }
            if (!this.isCurrentNodeFocus(request)) return false;

            if (typeof canvas.selectNodes === 'function') {
                canvas.selectNodes([node]);
            } else {
                canvas.selected_nodes = { [node.id]: node };
            }
            if (!this.isCurrentNodeFocus(request)) return false;

            const bounds = this.getNodeBounds(node);
            // A host bounds getter can run callbacks just like selection/navigation.
            if (!this.isCurrentNodeFocus(request)) return false;
            if (bounds && typeof canvas.animateToBounds === 'function') {
                canvas.animateToBounds(bounds);
            } else if (Array.isArray(node.pos)) {
                const nodeSize = Array.isArray(node.size) ? node.size : [100, 50];
                const nodeX = node.pos[0] + (nodeSize[0] || 100) / 2;
                const nodeY = node.pos[1] + (nodeSize[1] || 50) / 2;
                const canvasWidth = canvas.canvas?.width || canvas.bgcanvas?.width || 1920;
                const canvasHeight = canvas.canvas?.height || canvas.bgcanvas?.height || 1080;
                const scale = canvas.ds?.scale || 1;
                const offset = canvas.ds?.offset || canvas.offset;
                if (!this.isCurrentNodeFocus(request)) return false;
                if (offset) {
                    offset[0] = canvasWidth / 2 / scale - nodeX;
                    offset[1] = canvasHeight / 2 / scale - nodeY;
                }
            }
            if (!this.isCurrentNodeFocus(request)) return false;
            canvas.setDirty?.(true, true);
            if (!this.isCurrentNodeFocus(request)) return false;
            canvas.draw?.(true);
            return this.isCurrentNodeFocus(request);
        } finally {
            request.cancelWait?.();
            if (this.pendingNodeFocus === request) this.pendingNodeFocus = null;
        }
    }

    /**
     * Build a stable signature for error matching (used for context merging).
     */
    getErrorSignature(data) {
        if (!data || !data.last_error) return '';
        const info = this.extractErrorInfo(data);
        return info?.errorSummary || data.last_error.trim();
    }

    /**
     * Determine if two error payloads refer to the same error.
     */
    errorsMatch(current, previous) {
        const currentText = (current?.last_error || '').trim();
        const previousText = (previous?.last_error || '').trim();

        if (!currentText || !previousText) return false;
        if (currentText === previousText) return true;
        if (currentText.includes(previousText) || previousText.includes(currentText)) return true;

        const currentSig = this.getErrorSignature(current);
        const previousSig = this.getErrorSignature(previous);
        return currentSig && previousSig && currentSig === previousSig;
    }

    /**
     * Check if node context includes a usable node ID.
     */
    hasNodeId(nodeContext) {
        return Boolean(this.getPreferredNodeId(nodeContext));
    }

    /**
     * Merge node context without overwriting valid IDs with null/empty values.
     */
    mergeNodeContext(primary, fallback) {
        if (!primary && !fallback) return null;
        if (!primary) return { ...fallback };
        if (!fallback) return { ...primary };

        const merged = { ...fallback, ...primary };

        // NOTE (A7 bugfix 2026-01-08): Preserve prior node_id when updates omit it (prevents Locate button loss).
        if (!this.hasNodeId(primary) && this.hasNodeId(fallback)) {
            merged.node_id = fallback.node_id;
        }
        if (!primary.node_name && fallback.node_name) {
            merged.node_name = fallback.node_name;
        }
        if (!primary.node_class && fallback.node_class) {
            merged.node_class = fallback.node_class;
        }
        if (!primary.custom_node_path && fallback.custom_node_path) {
            merged.custom_node_path = fallback.custom_node_path;
        }
        if (!primary.display_node && fallback.display_node) {
            merged.display_node = fallback.display_node;
        }
        if (!primary.parent_node && fallback.parent_node) {
            merged.parent_node = fallback.parent_node;
        }
        if (!primary.real_node_id && fallback.real_node_id) {
            merged.real_node_id = fallback.real_node_id;
        }
        if ((!primary.subgraph_lineage || !primary.subgraph_lineage.length) && fallback.subgraph_lineage?.length) {
            merged.subgraph_lineage = fallback.subgraph_lineage.slice();
        }
        merged.preferred_node_id = this.getPreferredNodeId(merged);

        return merged;
    }

    /**
     * Normalize incoming error data and preserve context when safe.
     */
    normalizeErrorData(data) {
        if (!data) return data;

        const normalized = { ...data };

        if (!normalized.last_error && normalized.error) {
            normalized.last_error = normalized.error;
        }

        if (!normalized.error_summary && normalized.last_error) {
            const info = this.extractErrorInfo(normalized);
            normalized.error_summary = info.errorSummary;
        }

        const signature = this.getErrorSignature(normalized)
            || (normalized.last_error ? normalized.last_error.trim().slice(0, 200) : '');
        const now = Date.now();
        const hasNodeId = this.hasNodeId(normalized.node_context);

        if (signature && hasNodeId) {
            this.nodeContextBySignature.set(signature, { node_context: normalized.node_context, timestamp: now });
            if (this.nodeContextBySignature.size > 50) {
                const firstKey = this.nodeContextBySignature.keys().next().value;
                this.nodeContextBySignature.delete(firstKey);
            }
        } else if (signature && this.nodeContextBySignature.has(signature)) {
            const cached = this.nodeContextBySignature.get(signature);
            if (cached && (now - cached.timestamp) < 15000) {
                // NOTE (A7 bugfix 2026-01-08): Merge cached node context when poll data lacks node_id.
                normalized.node_context = this.mergeNodeContext(
                    normalized.node_context,
                    cached.node_context
                );
            } else if (cached) {
                this.nodeContextBySignature.delete(signature);
            }
        }

        const previous = this.lastErrorData;
        if (previous && !this.hasNodeId(normalized.node_context) && this.hasNodeId(previous.node_context)) {
            if (this.errorsMatch(normalized, previous)) {
                // NOTE (A7 bugfix 2026-01-08): Keep previous node context if same error refresh arrives without node_id.
                normalized.node_context = this.mergeNodeContext(
                    normalized.node_context,
                    previous.node_context
                );
            }
        }

        // R88: a polled or merged refresh of the SAME error keeps the workflow its event reported; a
        // record that already has its own value keeps it, and a different error never inherits one.
        return carryOwnership(normalized, previous, (next, prior) => this.errorsMatch(next, prior));
    }

    /**
     * Handle a new error (from either event or polling).
     */
    handleNewError(data) {
        const normalized = this.normalizeErrorData(data);

        // Store for sidebar tab access
        this.lastErrorData = normalized;
        // F13: Store analysis metadata for sanitization status display
        this.lastAnalysisMetadata = normalized.analysis_metadata || null;

        // Keep Preact ChatIsland in sync with new error context.
        if (doctorContext) {
            doctorContext.setState({ workflowContext: normalized });
        }

        this.updateLogCard(normalized);

        // Update sidebar tab if available
        this.updateSidebarTab(normalized);

        // Update status dot (legacy sidebar)
        const statusDot = document.getElementById('doctor-status');
        if (statusDot) statusDot.classList.add('active');

        // Auto-open sidebar on error (if enabled)
        // IMPORTANT: errors can arrive before createSidebar() (it waits for UI text); isVisible is the
        // source of truth and createSidebar() applies it. Dereferencing a null panel threw here.
        if (this.autoOpenOnError && !this.isVisible) {
            this.isVisible = true;
            this.panel?.classList.add('visible');
        }

        // Show browser notification (if enabled)
        if (this.enableNotifications && Notification.permission === 'granted') {
            const body = data.suggestion
                ? data.suggestion.substring(0, 100)
                : (data.last_error ? data.last_error.substring(0, 100) : 'New error detected');
            new Notification('ComfyUI Doctor', { body, icon: '🏥' });
        }

        // F4: Auto-refresh statistics
        this.renderStatistics();
    }

    /**
     * ═══════════════════════════════════════════════════════════════
     * Update LEFT SIDEBAR Tab - Doctor Sidebar Error Context
     * ═══════════════════════════════════════════════════════════════
     *
     * LOCATION: Left sidebar panel (web/doctor.js)
     * DO NOT CONFUSE WITH: Right error panel (updateLogCard method)
     *
     * PURPOSE: Updates the error context card in the left sidebar
     *
     * DISPLAY STRATEGY:
     * - Shows CONCISE SUGGESTION ONLY (actionable advice)
     * - Extracts last sentence from full suggestion
     * - Example: "Check input connections and ensure node requirements are met."
     *
     * BACKEND DATA:
     * - Full error context is sent to LLM (unchanged)
     * - Only frontend display is simplified
     *
     * EXTRACTION LOGIC:
     * - Split suggestion by period ('. ')
     * - Take last sentence as actionable advice
     * - See Lines 240-258 for implementation
     *
     * RELATED:
     * - Left sidebar structure: web/doctor.js Lines 540-559
     * - Right panel display: updateLogCard() method
     * - Documentation: .planning/ERROR_PANEL_UI_FIXES.md Issue 5
     * ═══════════════════════════════════════════════════════════════
     */
    updateSidebarTab(data) {
        const normalized = this.normalizeErrorData(data);
        if (normalized) {
            data = normalized;
        }

        // ═══════════════════════════════════════════════════════════════
        // 5B.1: Skip DOM updates when ChatIsland is active
        // ═══════════════════════════════════════════════════════════════
        // ChatIsland manages its own DOM via Preact. DoctorUI should only
        // update doctorContext (which ChatIsland subscribes to).
        // ═══════════════════════════════════════════════════════════════
        // GUARD: this call must stay BEFORE the chat-island early return below. The status dot lives in the
        // sidebar shell, outside the island; when it was updated only after that return (the vanilla fallback),
        // the dot never turned red in the default Preact renderer. Do not move it back below the return.
        this.setStatusDotState(Boolean(data && data.last_error));

        if (this.chatIslandActive) {
            // Just update context state - ChatIsland will react
            if (doctorContext) {
                doctorContext.setState({ workflowContext: data });
            }
            console.log('[DoctorUI] ChatIsland active, skipping vanilla DOM update');
            return;
        }

        // F13: Ensure Chat Tab is active and rendered if we have an error
        // This handles cases where user is on another tab (e.g. Stats) when error occurs
        if ((!this.sidebarErrorContext || !this.sidebarMessages) && this.tabManager) {
            this.tabManager.activateTab('chat');
        }

        const errorContext = this.sidebarErrorContext;
        const messages = this.sidebarMessages;

        if (!errorContext || !messages) return;

        if (!data || !data.last_error) {
            errorContext.style.display = 'none';
            messages.innerHTML = `
                <div style="text-align: center; padding: 40px 20px; color: #888;">
                    <div style="font-size: 48px; margin-bottom: 10px;">✅</div>
                    <div>${this.getUIText('no_errors_detected')}</div>
                    <div style="margin-top: 5px; font-size: 12px;">${this.getUIText('system_running_smoothly')}</div>
                </div>
            `;
            return;
        }

        // Store error data for chat
        this.currentErrorData = data;

        const nodeContext = data.node_context || {};
        const timestamp = data.timestamp ? new Date(data.timestamp).toLocaleTimeString() : 'Unknown';

        // Extract error type and message
        let errorType = 'Error';
        let errorMessage = data.last_error || 'Unknown error';
        if (errorMessage.includes(':')) {
            const colonIndex = errorMessage.indexOf(':');
            errorType = errorMessage.substring(0, colonIndex).trim();
            errorMessage = errorMessage.substring(colonIndex + 1).trim();
        }

        // ═══════════════════════════════════════════════════════════════
        // SUGGESTION EXTRACTION - Display CONCISE advice only
        // ═══════════════════════════════════════════════════════════════
        // DO NOT REMOVE OR MODIFY without consulting .planning/ERROR_PANEL_UI_FIXES.md Issue 5
        //
        // BACKEND SENDS: "Validation Error in KSampler: Return type mismatch... Check input connections and ensure node requirements are met."
        // WE DISPLAY: "Check input connections and ensure node requirements are met."
        //
        // REASON: User needs actionable advice, not verbose error description
        // IMPORTANT: Full context still sent to LLM for analysis
        // ═══════════════════════════════════════════════════════════════

        // Show error context - ONLY display suggestion if available
        errorContext.style.display = 'block';

        // Extract suggestion (remove prefix if present)
        const validationDisplaySummary = data.execution_context?.validation_display_summary || null;
        let suggestion = validationDisplaySummary || (data.suggestion
            ? data.suggestion.replace("💡 SUGGESTION: ", "").trim()
            : null);

        // Extract only the actionable part (last sentence after final period)
        if (suggestion && !validationDisplaySummary) {
            const sentences = suggestion.split('. ');
            if (sentences.length > 1) {
                // Take the last sentence (the actionable advice)
                suggestion = sentences[sentences.length - 1].trim();
                // Ensure it ends with a period
                if (!suggestion.endsWith('.')) {
                    suggestion += '.';
                }
            }
        }

        errorContext.innerHTML = `
            <div style="padding: 12px; background: rgba(74, 170, 74, 0.1); border-bottom: 1px solid #4a4;">
                <div style="font-weight: bold; color: #4a4; margin-bottom: 8px;">${this.getUIText('suggestion_label')}</div>
                ${suggestion
                ? `<div style="font-size: 13px; color: #ddd; word-break: break-word; margin-bottom: 8px; line-height: 1.5;">${this.escapeHtml(suggestion)}</div>`
                : `<div style="font-size: 13px; color: #888; font-style: italic; margin-bottom: 8px;">${this.getUIText('no_suggestion_available')}</div>`
            }
                <div style="font-size: 11px; color: #888;">🕐 ${timestamp}</div>
                ${this.hasNodeId(nodeContext) ? `
                    <div style="background: rgba(0,0,0,0.2); border-radius: 4px; padding: 8px; margin-top: 8px; font-size: 12px;">
                        <div><strong>${this.getUIText('node_label')}:</strong> ${this.escapeHtml(nodeContext.node_name || 'Unknown')} (#${this.escapeHtml(this.getPreferredNodeId(nodeContext))})</div>
                    </div>
                ` : ''}
                <button id="doctor-analyze-btn" style="width: 100%; background: #2563eb; color: white; border: none; border-radius: 4px; padding: 8px; margin-top: 8px; cursor: pointer; font-weight: bold;">${this.getUIText('analyze_with_ai')}</button>
            </div>
        `;

        // Clear messages and show welcome
        messages.innerHTML = `
            <div style="text-align: center; padding: 20px; color: #888;">
                <div style="font-size: 32px; margin-bottom: 10px;">🤖</div>
                <div>${this.getUIText('click_to_start_debugging')}</div>
            </div>
        `;

        // Attach analyze button listener - use querySelector on errorContext to ensure we find the newly created button
        console.log('[Doctor] Looking for analyze button in errorContext...');
        const analyzeBtn = errorContext.querySelector('#doctor-analyze-btn');
        console.log('[Doctor] Found button:', analyzeBtn);
        if (analyzeBtn) {
            console.log('[Doctor] Attaching click listener to Analyze button');
            analyzeBtn.onclick = () => {
                console.log('[Doctor] Analyze button clicked!');
                this.startAIChat(data);
            };
            console.log('[Doctor] Click listener attached successfully');
        } else {
            console.error('[Doctor] Analyze button NOT found in errorContext!');
            console.error('[Doctor] errorContext innerHTML:', errorContext.innerHTML);
        }

        // Wire up send button
        if (this.sidebarSendBtn && !this.sidebarSendBtn._hasListener) {
            this.sidebarSendBtn.addEventListener('click', () => this.handleSendMessage());
            this.sidebarSendBtn._hasListener = true;
        }

        // Wire up clear button
        if (this.sidebarClearBtn && !this.sidebarClearBtn._hasListener) {
            this.sidebarClearBtn.addEventListener('click', () => this.handleClearChat());
            this.sidebarClearBtn._hasListener = true;
        }

        // Wire up Enter key for input
        if (this.sidebarInput && !this.sidebarInput._hasListener) {
            this.sidebarInput.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    this.handleSendMessage();
                }
            });
            this.sidebarInput._hasListener = true;
        }
    }

    async startAIChat(data) {
        // IMPORTANT (R85): refuse while a request is in flight BEFORE any DOM change; the notice below
        // would otherwise stay in the transcript for an analysis that was never sent.
        if (this.vanillaChat.busy) return;
        try {
            console.log('[Doctor] Starting AI chat with error data:', data);
            console.log('[Doctor] this.currentErrorData:', this.currentErrorData);
            console.log('[Doctor] this.sidebarMessages:', this.sidebarMessages);

            const errorSummary = data.error_summary
                || this.extractErrorInfo({ last_error: data.last_error }).errorSummary
                || 'Unknown Error';
            const nodeName = data.node_context?.node_name || 'Unknown';
            const nodeClass = data.node_context?.node_class || 'Unknown';
            const nodeLabel = `${nodeName} (${nodeClass})`;

            const analyzeTemplate = this.getUIText('analyze_prompt_label')
                || 'Analyze this error and provide debugging suggestions:\n\n**Error:** {0}\n**Node:** {1}';

            // Add system message
            console.log('[Doctor] Adding system message...');
            this.addChatMessage('system', `Analyzing error: ${errorSummary}`);
            console.log('[Doctor] System message added');

            // Auto-trigger analysis
            console.log('[Doctor] Calling sendToAI...');
            // R14: Avoid sending full traceback as user message; backend already receives full error_context.
            const prompt = analyzeTemplate
                .replace('{0}', errorSummary)
                .replace('{1}', nodeLabel);
            await this.sendToAI(prompt);
            console.log('[Doctor] sendToAI completed');
        } catch (error) {
            console.error('[Doctor] startAIChat failed:', error);
            console.error('[Doctor] Error stack:', error.stack);
        }
    }

    addChatMessage(role, content) {
        if (!this.sidebarMessages) return;

        // Any bubble means the fallback is in use (a late island must not take it over).
        this.vanillaChat.markTouched();

        const msgDiv = document.createElement('div');
        msgDiv.style.cssText = role === 'user'
            ? 'background: #2b5c92; color: white; padding: 8px 12px; border-radius: 8px; margin-bottom: 10px; align-self: flex-end; max-width: 80%;'
            : role === 'assistant'
                ? 'background: #333; color: #eee; padding: 8px 12px; border-radius: 8px; margin-bottom: 10px; align-self: flex-start; max-width: 90%; border: 1px solid #444;'
                : 'background: transparent; color: #888; font-size: 11px; font-style: italic; padding: 4px; text-align: center; margin-bottom: 10px;';

        msgDiv.textContent = content;
        msgDiv.dataset.role = role;

        // Clear welcome message if exists
        const welcome = this.sidebarMessages.querySelector('div[style*="text-align: center"]');
        if (welcome) this.sidebarMessages.innerHTML = '';

        // Set flex layout for proper alignment
        if (!this.sidebarMessages.style.display.includes('flex')) {
            this.sidebarMessages.style.display = 'flex';
            this.sidebarMessages.style.flexDirection = 'column';
        }

        this.sidebarMessages.appendChild(msgDiv);
        this.sidebarMessages.scrollTop = this.sidebarMessages.scrollHeight;

        return msgDiv;
    }

    async handleSendMessage() {
        // IMPORTANT (R85): busy is checked BEFORE the bubble is added and the composer is cleared, so a
        // refused send (Enter or a second click during a request) neither shows a question that was never
        // sent nor eats the user's text. There is deliberately no `currentErrorData` gate: the island
        // answers questions with no error too, and the request then carries an empty error context.
        if (!this.sidebarInput || this.vanillaChat.busy) return;

        const text = this.sidebarInput.value.trim();
        if (!text) return;

        // Add user message
        this.addChatMessage('user', text);
        this.sidebarInput.value = '';

        // Send to AI
        await this.sendToAI(text);
    }

    /** Reflect the in-flight state on the vanilla controls: Send is disabled and Stop shown while busy. */
    syncVanillaChatControls() {
        const busy = this.vanillaChat.busy;
        if (this.sidebarSendBtn) {
            this.sidebarSendBtn.disabled = busy;
            this.sidebarSendBtn.style.opacity = busy ? '0.6' : '';
        }
        if (this.sidebarStopBtn) this.sidebarStopBtn.style.display = busy ? '' : 'none';
    }

    /**
     * Blank and idle, the condition under which a late Preact island may take the chat container over
     * (owner rule 2026-12-18: the fallback keeps it unless it is still empty). Unsent composer text is user
     * input and counts as use.
     */
    isVanillaChatBlank() {
        return this.vanillaChat.isPristine() && !(this.sidebarInput?.value || '').trim();
    }

    handleStopChat() {
        this.vanillaChat.stop();
    }

    async sendToAI(text) {
        // IMPORTANT (R85): the single in-flight guard lives here because every send path (composer, Enter,
        // the Analyze button) ends in this method. A refused call has no side effects.
        const request = this.vanillaChat.beginRequest(text);
        if (!request) return false;
        this.syncVanillaChatControls();

        let fullContent = '';
        let failed = false;
        let placeholderMsg = null;
        try {
            console.log('[Doctor] sendToAI called with text:', text.substring(0, 100));

            // Get LLM settings
            // S8: Use session-only runtime key (backend resolve_api_key handles ENV/store fallback)
            const apiKey = getRuntimeApiKey();
            const { baseUrl, model, language, privacyMode } = getDoctorRuntimeSettings(app);

            console.log('[Doctor] LLM Settings:', { baseUrl, model, language, hasApiKey: !!apiKey });

            const payload = {
                // The same history the island sends (shared filter), ending with this question.
                messages: request.messages,
                error_context: buildChatErrorContext(this.currentErrorData),
                intent: 'chat',
                selected_nodes: [],
                api_key: apiKey,
                base_url: baseUrl,
                model: model,
                language: language,
                privacy_mode: privacyMode
            };

            // S8: Never log secrets — redact api_key from debug output
            // Never log the error context: with the workflow opt-in it can hold a whole serialized graph.
            console.log('[Doctor] Payload prepared:', {
                ...payload,
                api_key: payload.api_key ? '***' : '(empty)',
                error_context: `(${Object.keys(payload.error_context).join(', ')})`,
            });

            // Add placeholder assistant message
            placeholderMsg = this.addChatMessage('assistant', 'Thinking...');
            console.log('[Doctor] Placeholder message added');

            try {
                console.log('[Doctor] Calling DoctorAPI.streamChat...');
                await DoctorAPI.streamChat(
                    payload,
                    (chunk) => {
                        console.log('[Doctor] Received chunk:', chunk);
                        if (chunk.delta) {
                            fullContent += chunk.delta;
                            if (placeholderMsg) placeholderMsg.textContent = fullContent;
                        }
                    },
                    (error) => {
                        console.error("[Doctor] Stream error:", error);
                        failed = true;
                        if (placeholderMsg) placeholderMsg.textContent = `Error: ${describeLlmError(error.message, this.uiText)}`;
                    },
                    request.signal
                );
                console.log('[Doctor] DoctorAPI.streamChat completed');
            } catch (e) {
                console.error('[Doctor] AI request failed:', e);
                console.error('[Doctor] Error stack:', e.stack);
                failed = true;
                if (placeholderMsg) placeholderMsg.textContent = `Error: ${describeLlmError(e.message, this.uiText)}`;
            }
        } catch (outerError) {
            failed = true;
            console.error('[Doctor] sendToAI outer catch:', outerError);
            console.error('[Doctor] Outer error stack:', outerError.stack);
        } finally {
            // History keeps what the user saw as the assistant's text: a failure shows the error text in
            // the bubble, so its partial content is not recorded. A reply cut short by Stop is kept.
            const outcome = this.vanillaChat.finishRequest(request.token, failed ? '' : fullContent);
            if (outcome.applied) {
                if (outcome.stoppedByUser && !fullContent && placeholderMsg) {
                    placeholderMsg.textContent = this.getUIText('generation_stopped_user');
                }
                this.syncVanillaChatControls();
            }
        }
        return true;
    }

    handleClearChat() {
        // Clear is state first: abort the request, forget the history, and make a late stream inert.
        this.vanillaChat.clear();
        this.syncVanillaChatControls();
        if (!this.sidebarMessages) return;
        this.sidebarMessages.innerHTML = `
            <div style="text-align: center; padding: 20px; color: #888;">
                <div style="font-size: 32px; margin-bottom: 10px;">🤖</div>
                <div>${this.getUIText('chat_cleared')}</div>
            </div>
        `;
    }

    /**
     * Escape HTML to prevent XSS.
     */
    escapeHtml(text) {
        if (!text) return '';
        const div = document.createElement('div');
        div.textContent = text;
        return div.innerHTML;
    }

    /**
     * Locate and highlight a node on the canvas.
     * Uses ComfyUI's centralized approach similar to NodesMap.
     * @param {string|number} nodeId - The node ID to locate
     * @param {{ownership?: object|null, nodeClass?: string|null, onRefused?: Function}} [context] - The
     *   error the id came from (R88). Without it the call behaves as before (diagnostics-finding Locate).
     * @returns {Promise<boolean>} Whether this request focused the current live target.
     */
    async locateNodeOnCanvas(nodeId, context = null) {
        this.cancelPendingNodeFocus();
        try {
            if (!app?.canvas) return false;
            // IMPORTANT (R88): ownership is checked before the id walk; see workflow_ownership.js.
            const resolved = resolveOwnedTarget({
                nodeId,
                ownership: context?.ownership,
                activeGraphId: getComfyRootGraph(app)?.id,
                nodeClass: context?.nodeClass,
                forFix: false,
                allowGroupFallback: true,
                resolve: (id, options) => resolveComfyNodeTarget(id, app, options),
            });
            if (resolved.status === 'other_workflow' || resolved.status === 'class_mismatch') {
                context?.onRefused?.(resolved.status);
                return false;
            }
            const target = resolved.target;
            if (!target?.node) return false;
            const executionId = this.normalizeNodeId(nodeId);
            const focused = await this.focusCanvasOnNode(target.node, target.graph, executionId);
            if (focused) console.log('[ComfyUI-Doctor] Located node on the current canvas');
            return focused;
        } catch {
            // Host callbacks may fail during teardown. Keep event-handler promises
            // contained and avoid logging workflow contents from host exceptions.
            console.warn('[ComfyUI-Doctor] Unable to locate node on the current canvas');
            return false;
        }
    }

    /**
     * F4: Update statistics panel UI text (i18n)
     * Updates static text labels in the statistics panel
     */
    updateStatisticsPanel() {
        // Update panel summary title
        const statsSummary = document.querySelector('#doctor-statistics-panel > summary');
        if (statsSummary) {
            statsSummary.textContent = `📊 ${this.getUIText('statistics_title')}`;
        }

        // Update stat card labels
        const statsGrid = document.querySelector('#doctor-stats-content .stats-grid');
        if (statsGrid) {
            const totalLabel = statsGrid.querySelector('.stat-card:nth-child(1) .stat-label');
            if (totalLabel) {
                totalLabel.textContent = this.getUIText('stats_total_errors');
            }

            const last24hLabel = statsGrid.querySelector('.stat-card:nth-child(2) .stat-label');
            if (last24hLabel) {
                last24hLabel.textContent = this.getUIText('stats_last_24h');
            }
        }

        // Update resolution rate section title
        const resolutionTitle = document.querySelector('#doctor-stats-content .resolution-section > h4');
        if (resolutionTitle) {
            resolutionTitle.textContent = this.getUIText('stats_resolution_rate');
        }

        // Update top patterns section title
        const patternsTitle = document.querySelector('#doctor-stats-content .patterns-section > h4');
        if (patternsTitle) {
            patternsTitle.textContent = `🔥 ${this.getUIText('stats_top_patterns')}`;
        }

        // Update categories section title
        const categoriesTitle = document.querySelector('#doctor-stats-content .categories-section > h4');
        if (categoriesTitle) {
            categoriesTitle.textContent = `📊 ${this.getUIText('stats_categories')}`;
        }

        // Note: Don't call renderStatistics() here to avoid unnecessary API calls
        // renderStatistics() will be called separately when needed
    }

    /**
     * F4: Render statistics dashboard panel
     * Fetches statistics from /doctor/statistics API and updates the panel
     */
    async renderStatistics() {
        // ═══════════════════════════════════════════════════════════════
        // 5B.1: Skip DOM updates when StatisticsIsland is active
        // ═══════════════════════════════════════════════════════════════
        // StatisticsIsland manages its own DOM via Preact.
        // ═══════════════════════════════════════════════════════════════
        if (this.statsIslandActive) {
            console.log('[DoctorUI] StatisticsIsland active, skipping vanilla DOM update');
            return;
        }

        try {
            // Fetch statistics from API
            const result = await DoctorAPI.getStatistics(30);

            if (!result.success) {
                console.warn('[ComfyUI-Doctor] Failed to load statistics:', result.error);
                const container = document.getElementById('doctor-stats-content');
                if (container) {
                    container.innerHTML = `
                        <div class="stats-empty" style="text-align:center;padding:20px;color:#ff6b6b;">
                            ⚠️ ${this.getUIText('stats_error')}
                        </div>
                     `;
                }
                return;
            }

            const stats = result.statistics;

            // Update stat cards
            const totalEl = document.getElementById('stats-total');
            const last24hEl = document.getElementById('stats-24h');

            if (totalEl) totalEl.textContent = stats.total_errors || 0;
            if (last24hEl) last24hEl.textContent = stats.trend?.last_24h || 0;

            // Update resolution rate (inject if missing)
            let resolvedEl = document.getElementById('stats-resolved-count');

            if (!resolvedEl) {
                const topPatternsEl = document.getElementById('doctor-top-patterns');
                if (topPatternsEl) {
                    const resolutionDiv = document.createElement('div');
                    resolutionDiv.style.cssText = "margin-bottom:15px;padding:8px;background:#222;border-radius:4px;";
                    resolutionDiv.innerHTML = `
                        <h5 style="margin:0 0 8px 0;font-size:11px;color:#aaa;">${this.getUIText('stats_resolution_rate')}</h5>
                        <div style="display:flex;justify-content:space-between;font-size:11px;">
                            <span style="color:#4caf50;">✔ ${this.getUIText('stats_resolved')}: <strong id="stats-resolved-count">0</strong></span>
                            <span style="color:#ff9800;">⚠ ${this.getUIText('stats_unresolved')}: <strong id="stats-unresolved-count">0</strong></span>
                            <span style="color:#888;">⚪ ${this.getUIText('stats_ignored')}: <strong id="stats-ignored-count">0</strong></span>
                        </div>
                    `;
                    topPatternsEl.parentNode.insertBefore(resolutionDiv, topPatternsEl);

                    // Re-fetch element
                    resolvedEl = document.getElementById('stats-resolved-count');
                }
            }

            const unresolvedEl = document.getElementById('stats-unresolved-count');
            const ignoredEl = document.getElementById('stats-ignored-count');

            if (resolvedEl) resolvedEl.textContent = stats.resolution_rate?.resolved || 0;
            if (unresolvedEl) unresolvedEl.textContent = stats.resolution_rate?.unresolved || 0;
            if (ignoredEl) ignoredEl.textContent = stats.resolution_rate?.ignored || 0;

            // Render top patterns
            const topPatternsEl = document.getElementById('doctor-top-patterns');
            if (topPatternsEl) {
                if (stats.top_patterns && stats.top_patterns.length > 0) {
                    let html = `<h5>🔥 ${this.getUIText('stats_top_patterns') || 'Top Error Patterns'}</h5>`;
                    stats.top_patterns.forEach(p => {
                        const displayName = this.formatPatternName(p.pattern_id);
                        html += `
                            <div class="pattern-item">
                                <span class="pattern-name">${this.escapeHtml(displayName)}</span>
                                <span class="pattern-count">${toSafeCount(p.count)}</span>
                            </div>
                        `;
                    });
                    topPatternsEl.innerHTML = html;
                } else {
                    topPatternsEl.innerHTML = `
                        <h5>🔥 ${this.getUIText('stats_top_patterns') || 'Top Error Patterns'}</h5>
                        <div class="stats-empty">${this.getUIText('stats_no_data') || 'No data yet'}</div>
                    `;
                }
            }

            // Render category breakdown
            const categoriesEl = document.getElementById('doctor-category-breakdown');
            if (categoriesEl && stats.category_breakdown) {
                // IMPORTANT (S34): counts go into innerHTML below, so every one is coerced to a whole number first.
                const total = toSafeCount(stats.total_errors) || 1;
                const colors = {
                    'memory': '#f44',
                    'model_loading': '#ff9800',
                    'workflow': '#2196f3',
                    'framework': '#9c27b0',
                    'generic': '#607d8b'
                };

                let html = `<h5>📁 ${this.getUIText('stats_categories') || 'Categories'}</h5>`;

                Object.entries(stats.category_breakdown).forEach(([category, rawCount]) => {
                    const count = toSafeCount(rawCount);
                    const percent = Math.round((count / total) * 100);
                    const color = colors[category] || '#888';
                    const labelKey = `category_${category}`;
                    const label = this.getUIText(labelKey) || category.replace('_', ' ');

                    html += `
                        <div class="category-bar">
                            <div class="bar-label">
                                <span>${this.escapeHtml(label)}</span>
                                <span>${count} (${percent}%)</span>
                            </div>
                            <div class="bar-track">
                                <div class="bar-fill" style="width: ${percent}%; background: ${color};"></div>
                            </div>
                        </div>
                    `;
                });

                categoriesEl.innerHTML = html;
            }

            console.log('[ComfyUI-Doctor] Statistics rendered:', stats);
        } catch (error) {
            console.error('[ComfyUI-Doctor] Failed to render statistics:', error);
        }
    }

    /**
     * F4: Format pattern ID to human-readable name
     * "cuda_oom_classic" -> "CUDA OOM"
     */
    formatPatternName(patternId) {
        if (!patternId) return 'Unknown';

        // Convert snake_case to Title Case
        return patternId
            .replace(/_/g, ' ')
            .replace(/\b\w/g, l => l.toUpperCase())
            .replace(/Oom/g, 'OOM')
            .replace(/Cuda/g, 'CUDA')
            .replace(/Vae/g, 'VAE')
            .replace(/Llm/g, 'LLM');
    }

    createStyles() {
        const style = document.createElement('style');
        style.textContent = `
            #doctor-sidebar {
                position: fixed;
                top: 0;
                right: -320px;
                width: 320px;
                height: 100vh;
                background: #222;
                border-left: 1px solid #444;
                transition: right 0.3s ease;
                z-index: 9000;
                display: flex;
                flex-direction: column;
                box-shadow: -4px 0 15px rgba(0,0,0,0.5);
                font-family: sans-serif;
            }
            #doctor-sidebar.visible {
                right: 0;
            }
            .doctor-header {
                padding: 15px;
                background: #333;
                border-bottom: 1px solid #444;
                display: flex;
                justify-content: space-between;
                align-items: center;
            }
            .doctor-title {
                font-weight: bold;
                color: #fff;
                font-size: 16px;
                display: flex;
                align-items: center;
                gap: 8px;
            }
            .doctor-close {
                cursor: pointer;
                color: #aaa;
                background: none;
                border: none;
                font-size: 18px;
            }
            .doctor-close:hover { color: #fff; }
            
            .doctor-content {
                flex: 1;
                overflow-y: auto;
                padding: 15px;
            }
            
            .doctor-card {
                background: #2a2a2a;
                border: 1px solid #444;
                border-radius: 6px;
                padding: 12px;
                margin-bottom: 12px;
            }
            .doctor-card.error {
                border-left: 4px solid #ff4444;
            }
            .doctor-card-title {
                font-size: 12px;
                color: #888;
                margin-bottom: 5px;
                text-transform: uppercase;
                letter-spacing: 0.5px;
            }
            .doctor-card-body {
                color: #ddd;
                font-size: 14px;
                line-height: 1.4;
            }
            
            .doctor-action-btn {
                background: #333;
                color: #eee;
                border: 1px solid #555;
                padding: 6px 12px;
                border-radius: 4px;
                cursor: pointer;
                font-size: 12px;
                margin-top: 8px;
                width: 100%;
                text-align: left;
                transition: background 0.2s;
            }
            .doctor-action-btn:hover { background: #444; }
            
            .doctor-status-dot {
                width: 8px;
                height: 8px;
                background: #4caf50; /* Green by default */
                border-radius: 50%;
                display: inline-block;
            }
            .doctor-status-dot.active { background: #ff4444; box-shadow: 0 0 5px #ff4444; }

            /* Settings section in sidebar */
            .doctor-settings-row {
                display: flex;
                justify-content: space-between;
                align-items: center;
                margin-bottom: 10px;
                color: #ccc;
                font-size: 13px;
            }
            .doctor-select {
                background: #111;
                color: #eee;
                border: 1px solid #444;
                padding: 4px;
                border-radius: 3px;
                width: 120px;
            }
        `;
        document.head.appendChild(style);
    }

    /**
     * Creates the Doctor sidebar panel with INFO card and LATEST DIAGNOSIS card
     *
     * UI STRUCTURE (DO NOT MODIFY):
     * ┌─────────────────────────────────────┐
     * │ ComfyUI Doctor            [×]       │ <- Header
     * ├─────────────────────────────────────┤
     * │ INFO                                │ <- Info Card (guides user to use AI)
     * │ Click 🏥 Doctor button...           │    - Title: i18n 'info_title'
     * │                                     │    - Message: i18n 'info_message'
     * ├─────────────────────────────────────┤
     * │ LATEST DIAGNOSIS                    │ <- Log Card (updated by updateLogCard)
     * │ [Error/Suggestion/Node/Button]      │    - ID: 'doctor-latest-log'
     * └─────────────────────────────────────┘
     *
     * IMPORTANT NOTES:
     * - INFO card content uses i18n keys: 'info_title', 'info_message'
     * - INFO card is updated by updateInfoCard() on language change
     * - LATEST DIAGNOSIS card is updated by updateLogCard(data)
     * - DO NOT remove #doctor-latest-log ID (required by updateLogCard)
     */
    createSidebar() {
        this.panel = document.createElement('div');
        this.panel.id = 'doctor-sidebar';

        // Header
        const header = document.createElement('div');
        header.className = 'doctor-header';
        header.innerHTML = `
            <div class="doctor-title">
                <span class="doctor-status-dot" id="doctor-status"></span>
                ComfyUI Doctor
            </div>
            <button class="doctor-close">×</button>
        `;
        header.querySelector('.doctor-close').onclick = () => this.toggle();
        this.panel.appendChild(header);

        // Content Area
        const content = document.createElement('div');
        content.className = 'doctor-content';
        content.id = 'doctor-content-area';

        // ═══════════════════════════════════════════════════════════════
        // INFO CARD - Guide users to use left sidebar for AI debugging
        // ═══════════════════════════════════════════════════════════════
        // STRUCTURE:
        //   <div class="doctor-card">
        //     <div class="doctor-card-title">INFO</div>
        //     <div class="doctor-card-body">Click 🏥 Doctor button...</div>
        //   </div>
        //
        // I18N KEYS USED:
        //   - info_title: "INFO" (or localized equivalent)
        //   - info_message: "Click 🏥 Doctor button (left sidebar)..."
        //
        // UPDATED BY: updateInfoCard() when language changes
        // ═══════════════════════════════════════════════════════════════
        const infoCard = document.createElement('div');
        infoCard.className = 'doctor-card';
        infoCard.innerHTML = `
            <div class="doctor-card-title">${this.getUIText('info_title')}</div>
            <div class="doctor-card-body" style="font-size:12px;color:#888;line-height:1.6;">
                ${this.getUIText('info_message')}
            </div>
        `;
        content.appendChild(infoCard);

        // ═══════════════════════════════════════════════════════════════
        // LATEST DIAGNOSIS CARD - Shows error analysis results
        // ═══════════════════════════════════════════════════════════════
        // INITIAL STATE: Shows "no errors" message
        // UPDATED BY: updateLogCard(data) when new error detected
        //
        // ID REQUIRED: 'doctor-latest-log' (DO NOT CHANGE)
        //
        // FINAL STRUCTURE (after updateLogCard):
        //   <div class="doctor-card error" id="doctor-latest-log">
        //     <div class="doctor-card-title">LATEST DIAGNOSIS</div>
        //     <div class="doctor-card-body">
        //       <!-- Error Summary Section -->
        //       <!-- Collapsible Full Error Details -->
        //       <!-- Suggestion Section (green theme) -->
        //       <!-- Timestamp -->
        //       <!-- Node Context -->
        //       <!-- Locate Node on Canvas Button -->
        //     </div>
        //   </div>
        // ═══════════════════════════════════════════════════════════════
        const logCard = document.createElement('div');
        logCard.className = 'doctor-card';
        logCard.innerHTML = `<div class="doctor-card-body" style="color:#777;text-align:center">${this.getUIText('no_errors')}</div>`;
        logCard.id = 'doctor-latest-log';  // REQUIRED ID - DO NOT REMOVE
        content.appendChild(logCard);

        this.panel.appendChild(content);
        // Apply visibility requested before the panel existed (early auto-open or menu toggle).
        this.panel.classList.toggle('visible', this.isVisible);
        document.body.appendChild(this.panel);
        // F20: the floating panel is a Doctor-owned root that follows the host theme.
        this.unregisterThemeRoot?.();
        this.unregisterThemeRoot = registerThemeRoot(this.panel);
    }

    createMenuButton() {
        // Find ComfyUI menu strip
        const menuStrip = document.querySelector(".comfy-menu");

        const btn = document.createElement("button");
        btn.textContent = "🏥 Doctor";
        btn.style.cssText = `
            background: transparent;
            color: var(--fg-color, #ccc);
            border: none;
            cursor: pointer;
            font-size: 14px;
            padding: 5px 10px;
            margin-top: 10px;
            border-top: 1px solid var(--border-color, #444);
            width: 100%;
            text-align: left;
        `;
        // Try to insert after the last button for visibility, or append
        if (menuStrip) {
            menuStrip.appendChild(btn);
        } else {
            // Fallback: Fixed floating button if menu strip not found
            btn.style.cssText = `
                position: fixed;
                bottom: 20px;
                right: 20px;
                z-index: 50;
                background: #333;
                border: 1px solid #555;
                border-radius: 20px;
                padding: 8px 16px;
                box-shadow: 0 2px 10px rgba(0,0,0,0.3);
            `;
            document.body.appendChild(btn);
        }

        btn.addEventListener('click', () => this.toggle());
    }

    toggle() {
        this.isVisible = !this.isVisible;
        this.panel?.classList.toggle('visible', this.isVisible);
    }

    startErrorMonitor() {
        this.lastTimestamp = null;
        this.pollTimerId = setInterval(async () => {
            const data = await DoctorAPI.getLastAnalysis();
            if (!data) return;

            // Update status dot
            const statusDot = document.getElementById('doctor-status');

            if (data.last_error && data.timestamp) {
                // Check if this is a new error (by timestamp)
                if (this.lastTimestamp !== data.timestamp) {
                    this.lastTimestamp = data.timestamp;

                    // Apply deduplication (same logic as event handler)
                    const errorHash = this.getErrorHash(
                        data.node_context?.node_id,
                        null,  // exception_type not available from polling
                        data.last_error
                    );
                    const now = Date.now();

                    if (errorHash === this.lastErrorHash && (now - this.lastErrorTimestamp) < this.ERROR_DEBOUNCE_MS) {
                        console.log("[ComfyUI-Doctor] Duplicate error from polling ignored");
                        return;
                    }

                    this.lastErrorHash = errorHash;
                    this.lastErrorTimestamp = now;

                    // Use shared handler
                    this.handleNewError(data);
                }
            } else {
                if (statusDot) statusDot.classList.remove('active');
            }
        }, this.pollInterval);
    }

    /**
     * Extract right-panel error summary and suggestion details.
     */
    extractErrorInfo(data) {
        return extractErrorInfo(data, { getUIText: this.getUIText.bind(this) });
    }

    /**
     * Truncate long error text for right-panel display.
     */
    truncateError(text, maxLength = 500) {
        return truncateError(text, { getUIText: this.getUIText.bind(this) }, maxLength);
    }

    /**
     * Update LATEST DIAGNOSIS card with error analysis results.
     */
    updateLogCard(data) {
        return updateRightErrorPanel({
            container: document.getElementById('doctor-latest-log'),
            data,
            lastErrorData: this.lastErrorData,
            getUIText: this.getUIText.bind(this),
            escapeHtml: this.escapeHtml.bind(this),
            hasNodeId: this.hasNodeId.bind(this),
            getPreferredNodeId: this.getPreferredNodeId.bind(this),
            locateNodeOnCanvas: this.locateNodeOnCanvas.bind(this),
        });
    }
}
