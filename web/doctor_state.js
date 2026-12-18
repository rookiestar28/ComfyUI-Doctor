
import { app } from "../../scripts/app.js";
import { getRuntimeApiKey } from "./llm_key_store.js";
import { getDoctorRuntimeSettings, hasDoctorSettingsApi } from "./comfyui_frontend_compat.js";

/**
 * Global State Management for Doctor Chat
 * Implements a Pub/Sub pattern to manage chat state, settings, and context.
 */
class DoctorContext {
    constructor() {
        this.listeners = new Map();

        // Initial State
        this.state = {
            messages: [],
            sessionId: this.generateUUID(),
            selectedNodes: [], // Currently selected nodes in canvas
            workflowContext: null, // Metadata about current workflow
            isProcessing: false,
            settings: {
                apiKey: "",
                baseUrl: "",
                model: "",
                provider: "openai",
                language: "en"
            }
        };

        this.initSettings();
    }

    generateUUID() {
        return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
            var r = Math.random() * 16 | 0, v = c == 'x' ? r : (r & 0x3 | 0x8);
            return v.toString(16);
        });
    }

    // --- Event Bus ---

    subscribe(event, callback) {
        if (!this.listeners.has(event)) {
            this.listeners.set(event, new Set());
        }
        this.listeners.get(event).add(callback);
        // Return unsubscribe function
        return () => {
            const set = this.listeners.get(event);
            if (set) {
                set.delete(callback);
            }
        };
    }

    publish(event, data) {
        if (this.listeners.has(event)) {
            this.listeners.get(event).forEach(cb => cb(data));
        }
    }

    // --- State Actions ---

    setState(updates) {
        const oldState = { ...this.state };
        this.state = { ...this.state, ...updates };

        // Publish generic state change
        this.publish('stateChanged', { prev: oldState, current: this.state });

        // Publish specific changes
        Object.keys(updates).forEach(key => {
            if (oldState[key] !== this.state[key]) {
                this.publish(`change:${key}`, this.state[key]);
            }
        });
    }

    addMessage(role, content, metadata = {}) {
        const newMsg = {
            id: this.generateUUID(),
            role,
            content,
            timestamp: Date.now(),
            ...metadata
        };

        const messages = [...this.state.messages, newMsg];
        this.setState({ messages });
        this.publish('messageAdded', newMsg);

        return newMsg;
    }

    clearMessages() {
        this.setState({ messages: [] });
    }

    setProcessing(isProcessing) {
        this.setState({ isProcessing });
    }

    // --- Context Actions ---

    setSelectedNodes(nodes) {
        // checks if significantly changed
        const currentIds = this.state.selectedNodes.map(n => n.id).sort().join(',');
        const newIds = nodes.map(n => n.id).sort().join(',');

        if (currentIds !== newIds) {
            this.setState({ selectedNodes: nodes });
        }
    }

    // --- Settings Management ---

    initSettings() {
        // We defer this slightly to ensure app.ui.settings is ready if loaded early
        setTimeout(() => {
            this.refreshSettings();
        }, 100);
    }

    refreshSettings() {
        // IMPORTANT (R86): gate on "any settings API", never on the legacy `app.ui.settings` alone. A host
        // that exposes only `extensionManager.setting` was skipped here, so the chat request kept empty
        // base URL, model and language and the backend refused it. With no API at all (very early load)
        // the previous settings stay, as before.
        if (!hasDoctorSettingsApi(app)) return;

        let runtime;
        try {
            runtime = getDoctorRuntimeSettings(app);
        } catch (error) {
            console.warn('[ComfyUI-Doctor] Could not read the Doctor settings; keeping the previous ones:', error);
            return;
        }
        const { baseUrl, model, language, provider } = runtime;
        const newSettings = {
            apiKey: getRuntimeApiKey(),
            baseUrl: baseUrl || "",
            model,
            language,
            provider
        };

        this.setState({ settings: newSettings });
    }
}

// Singleton Instance
export const doctorContext = new DoctorContext();
