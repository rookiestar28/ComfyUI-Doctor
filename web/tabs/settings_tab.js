import { app } from "../../../scripts/app.js";
import { DoctorAPI } from "../doctor_api.js";
import { doctorFetch } from "../utils/doctor_http.js";
import { getRuntimeApiKey, setRuntimeApiKey } from "../llm_key_store.js";
import { SUPPORTED_LANGUAGES, getDoctorRuntimeSettings, getDoctorSetting, isDoctorEnabled, setDoctorSetting } from "../comfyui_frontend_compat.js";
import { LLM_PROVIDER_OPTIONS } from "../llm_provider_quick_switch.js";
import { DESTINATION_NOT_ALLOWED, describeLlmError } from "../utils/llm_error_text.js";
import { describeApiError, isAdminRefusal, revealMessage } from "../utils/api_error_text.js";
import { bindAdminTokenField, watchAdminToken } from "../utils/doctor_admin_token.js";
import { escapeHtml } from "../utils/doctor_chat_markup.js";
import { iconSvg } from "../utils/doctor_icons.js";

// F24: the settings pane opts into the design surface here and nowhere else (the surface class scopes every primitive of
// web/doctor_theme.css). State is a class or an attribute: this tab carries no inline style and no colour literal.

const SELECT_CHEVRON = { className: 'doctor-select__chevron doctor-settings-select__chevron' };

/** A select inside its wrapper, with the chevron the wrapper positions; the options are filled by `fillSelect`. */
const selectBox = (id) => `<span class="doctor-settings-select"><select id="${id}" class="doctor-select"></select>${iconSvg('chevronDown', SELECT_CHEVRON)}</span>`;

/** Replace a select's options with text-only options; `ids` optionally gives an option an id. */
function fillSelect(select, items, selected) {
    const options = items.map((item) => {
        const option = document.createElement('option');
        option.value = item.value;
        option.textContent = String(item.text ?? '');
        if (item.id) option.id = item.id;
        if (item.value === selected) option.selected = true;
        return option;
    });
    select.replaceChildren(...options);
}

export function render(container) {
    const doctorUI = app.Doctor;
    container.classList.add('doctor-surface');

    // A missing translation comes back as "[Missing: key]", which is truthy, so a plain `||` never falls back.
    const say = (key, fallback) => {
        const text = doctorUI.getUIText(key);
        return typeof text === 'string' && text && !text.startsWith('[Missing:') ? text : fallback;
    };
    const esc = (key, fallback) => escapeHtml(say(key, fallback));

    // Get current settings values
    const {
        language: currentLanguage,
        provider: currentProvider,
        baseUrl: currentBaseUrl,
        model: currentModel,
        privacyMode: currentPrivacyMode,
        autoOpenOnError: currentAutoOpenOnError,
        includeWorkflowContext: currentIncludeWorkflowContext,
    } = getDoctorRuntimeSettings(app);
    // S8: API key is session-only; never read from persisted ComfyUI settings.
    const currentApiKey = getRuntimeApiKey();

    const settingsPanel = document.createElement('div');
    settingsPanel.id = 'doctor-settings-panel';
    settingsPanel.className = 'doctor-settings';

    // S8: Migration notice — show once per session when legacy key was imported. The notice text is the product's own
    // localized copy and may carry <br>, <code> and <strong>; it is never user or server data.
    const migrationNotice = (app.Doctor && app.Doctor.legacyApiKeyMigrated)
        ? `<div id="doctor-settings-migration" class="doctor-settings-banner doctor-settings-banner--info" role="status">
            ${iconSvg('info')}
            <span class="doctor-settings-banner__title">${esc('api_key_migrated_title', 'API Key Migrated')}</span>
            <div class="doctor-settings-banner__text">${say('api_key_migrated_notice', 'Your previously saved API key has been moved to session memory and cleared from stored settings.<br>For permanent storage, use <code>DOCTOR_LLM_API_KEY</code> environment variable or the <strong>Advanced Key Store</strong> below.')}</div>
           </div>`
        : '';

    settingsPanel.innerHTML = `
        ${migrationNotice}
        <div id="doctor-settings-header" class="doctor-settings-header">
            <h1 id="doctor-settings-title" class="doctor-settings-title">${esc('settings_title', 'Settings')}</h1>
        </div>
        <section data-group="general" class="doctor-settings-group">
            <h3 class="doctor-settings-group__heading">${esc('settings_group_general', 'General')}</h3>
            <div class="doctor-card doctor-settings-card">
                <label class="doctor-settings-row">
                    <span class="doctor-settings-label" data-setting-label="enable"><span class="doctor-settings-label__text">${esc('enable_doctor_label', 'Enable Doctor (requires restart)')}</span></span>
                    <span class="doctor-settings-control" data-setting="enable"><input type="checkbox" role="switch" class="doctor-switch" id="doctor-enable-toggle"></span>
                </label>
                <div class="doctor-settings-row">
                    <div class="doctor-settings-label" data-setting-label="language"><label class="doctor-settings-label__text" for="doctor-language-select">${esc('language_label', 'Language')}</label></div>
                    <div class="doctor-settings-control" data-setting="language">${selectBox('doctor-language-select')}</div>
                </div>
            </div>
        </section>
        <section data-group="ai" class="doctor-settings-group">
            <h3 class="doctor-settings-group__heading">${esc('settings_group_ai', 'AI connection')}</h3>
            <div class="doctor-card doctor-settings-card">
                <div class="doctor-settings-row">
                    <div class="doctor-settings-label" data-setting-label="provider"><label class="doctor-settings-label__text" for="doctor-provider-select">${esc('ai_provider_label', 'AI Provider')}</label></div>
                    <div class="doctor-settings-control" data-setting="provider">${selectBox('doctor-provider-select')}</div>
                </div>
                <div class="doctor-settings-row">
                    <div class="doctor-settings-label" data-setting-label="baseurl"><label class="doctor-settings-label__text" for="doctor-baseurl-input">${esc('base_url_label', 'Base URL')}</label></div>
                    <div class="doctor-settings-control" data-setting="baseurl"><input type="text" id="doctor-baseurl-input" class="doctor-field doctor-settings-field--mono" spellcheck="false"></div>
                </div>
                <div class="doctor-settings-row">
                    <div class="doctor-settings-label" data-setting-label="apikey">
                        <label class="doctor-settings-label__text" for="doctor-apikey-input">${esc('api_key_label', 'API Key')}</label>
                        <span class="doctor-tip">
                            <button type="button" class="doctor-tip-icon" id="doctor-apikey-tip-btn">?</button>
                            <div class="doctor-tip-popover" role="tooltip">
                                <div class="doctor-tip-text">${esc('api_key_tip', 'Session-only: this key is cleared on reload. For persistent keys, use ENV vars (DOCTOR_LLM_API_KEY) or the Advanced Key Store below. See:')}</div>
                                <a class="doctor-tip-link" href="https://github.com/rookiestar28/ComfyUI-Doctor" target="_blank" rel="noopener noreferrer">https://github.com/rookiestar28/ComfyUI-Doctor</a>
                            </div>
                        </span>
                    </div>
                    <div class="doctor-settings-control" data-setting="apikey"><input type="password" id="doctor-apikey-input" class="doctor-field" autocomplete="off"></div>
                </div>
                <p class="doctor-settings-hint doctor-settings-hint--note">${iconSvg('bolt')}<span>${esc('api_key_session_only_hint', 'Session-only — cleared on reload. Use Advanced Key Store below to persist.')}</span></p>
                <div class="doctor-settings-row">
                    <div class="doctor-settings-label" data-setting-label="model"><label class="doctor-settings-label__text" for="doctor-model-select">${esc('model_name_label', 'Model Name')}</label></div>
                    <div class="doctor-settings-control" data-setting="model">
                        <div class="doctor-settings-model">
                            <span class="doctor-settings-select"><select id="doctor-model-select" class="doctor-select"><option value="">${esc('loading_models', 'Loading models...')}</option></select>${iconSvg('chevronDown', SELECT_CHEVRON)}</span>
                            <button type="button" id="doctor-refresh-models-btn" class="doctor-btn doctor-settings-icon-btn">${iconSvg('refresh')}</button>
                            <input type="text" id="doctor-model-input-manual" class="doctor-field" spellcheck="false" hidden>
                        </div>
                    </div>
                </div>
                <label class="doctor-settings-row">
                    <span class="doctor-settings-label" data-setting-label="manual-model"><span class="doctor-settings-label__text">${esc('enter_model_manually', 'Enter model name manually')}</span></span>
                    <span class="doctor-settings-control" data-setting="manual-model"><input type="checkbox" role="switch" class="doctor-switch" id="doctor-manual-model-toggle"></span>
                </label>
            </div>
        </section>
        <section data-group="privacy" class="doctor-settings-group">
            <h3 class="doctor-settings-group__heading">${esc('settings_group_privacy', 'Privacy and behavior')}</h3>
            <div class="doctor-card doctor-settings-card">
                <div class="doctor-settings-row">
                    <div class="doctor-settings-label" data-setting-label="privacy"><label class="doctor-settings-label__text" id="doctor-privacy-label" for="doctor-privacy-select">${esc('privacy_mode', 'Privacy Mode')}</label></div>
                    <div class="doctor-settings-control" data-setting="privacy">${selectBox('doctor-privacy-select')}</div>
                </div>
                <p id="doctor-privacy-hint" class="doctor-settings-hint">${esc('privacy_mode_hint', '')}</p>
                <label class="doctor-settings-row">
                    <span class="doctor-settings-label" data-setting-label="auto-open"><span class="doctor-settings-label__text">${esc('auto_open_on_error_label', 'Auto-open error report panel on new errors')}</span></span>
                    <span class="doctor-settings-control" data-setting="auto-open"><input type="checkbox" role="switch" class="doctor-switch" id="doctor-auto-open-toggle"></span>
                </label>
                <p class="doctor-settings-hint">${esc('auto_open_on_error_hint', 'When enabled, the right-side error report panel will automatically open when a new error is detected')}</p>
                <label class="doctor-settings-row">
                    <span class="doctor-settings-label" data-setting-label="include-workflow"><span class="doctor-settings-label__text" id="doctor-include-workflow-label">${esc('include_workflow_context_label', 'Send the workflow with chat questions')}</span></span>
                    <span class="doctor-settings-control" data-setting="include-workflow"><input type="checkbox" role="switch" class="doctor-switch" id="doctor-include-workflow-toggle"></span>
                </label>
                <p id="doctor-include-workflow-hint" class="doctor-settings-hint">${esc('include_workflow_context_hint', 'When enabled, the workflow graph (node types, connections and widget values such as prompts and file names) is sent with your chat questions to the selected AI provider, after the privacy mode has been applied. Off by default.')}</p>
            </div>
        </section>
        <div id="doctor-settings-save-row" class="doctor-settings-save-row">
            <button type="button" id="doctor-save-settings-btn" class="doctor-btn doctor-btn--primary">${esc('save_settings_btn', 'Save Settings')}</button>
        </div>
        <details id="doctor-key-store-section" class="doctor-settings-keystore">
            <summary class="doctor-settings-group__heading"><span>${esc('keystore_title', 'Advanced Key Store (Server-side)')}</span>${iconSvg('chevronDown', { className: 'doctor-settings-keystore__chevron' })}</summary>
            <div class="doctor-card doctor-settings-card">
                <div class="doctor-settings-warning">${iconSvg('warning')}<span>${say('keystore_warning', 'Server store saves keys as plaintext JSON on disk (protected by OS file permissions).<br>ENV vars always take higher priority. Use only in trusted localhost/single-user environments.')}</span></div>
                <div class="doctor-settings-row">
                    <div class="doctor-settings-label" data-setting-label="ks-provider"><label class="doctor-settings-label__text" for="doctor-keystore-provider">${esc('keystore_provider_label', 'Provider')}</label></div>
                    <div class="doctor-settings-control" data-setting="ks-provider">${selectBox('doctor-keystore-provider')}</div>
                </div>
                <div class="doctor-settings-row">
                    <div class="doctor-settings-label" data-setting-label="ks-key"><label class="doctor-settings-label__text" for="doctor-keystore-key">${esc('keystore_api_key_label', 'API Key')}</label></div>
                    <div class="doctor-settings-control" data-setting="ks-key"><input type="password" id="doctor-keystore-key" class="doctor-field" autocomplete="off"></div>
                </div>
                <div class="doctor-settings-row">
                    <div class="doctor-settings-label" data-setting-label="ks-admin"><label class="doctor-settings-label__text" for="doctor-keystore-admin">${esc('keystore_admin_token_label', 'Admin Token (used for all protected actions)')}</label></div>
                    <div class="doctor-settings-control" data-setting="ks-admin"><input type="password" id="doctor-keystore-admin" class="doctor-field" autocomplete="off"></div>
                </div>
                <div id="doctor-keystore-actions" class="doctor-settings-actions">
                    <button type="button" id="doctor-keystore-delete-btn" class="doctor-btn doctor-btn--danger">${iconSvg('trash')}<span class="doctor-settings-btn-label">${esc('keystore_delete_btn', 'Delete')}</span></button>
                    <button type="button" id="doctor-keystore-save-btn" class="doctor-btn doctor-btn--primary"><span class="doctor-settings-btn-label">${esc('keystore_save_btn', 'Save to Server')}</span></button>
                </div>
                <div id="doctor-keystore-status" class="doctor-settings-status" role="status"></div>
                <div id="doctor-keystore-providers-grid" class="doctor-settings-providers"></div>
            </div>
            <div id="doctor-keystore-banner" class="doctor-settings-banner" hidden>
                ${iconSvg('lock')}
                <span class="doctor-settings-banner__title"></span>
                <div id="doctor-keystore-state-notice" class="doctor-settings-banner__text" role="status" hidden></div>
            </div>
        </details>
    `;
    container.appendChild(settingsPanel);

    // --- Interaction Logic ---

    const languageSelect = settingsPanel.querySelector('#doctor-language-select');
    const providerSelect = settingsPanel.querySelector('#doctor-provider-select');
    const baseUrlInput = settingsPanel.querySelector('#doctor-baseurl-input');
    const modelSelect = settingsPanel.querySelector('#doctor-model-select');
    const modelSelectBox = modelSelect.closest('.doctor-settings-select');
    const refreshModelsBtn = settingsPanel.querySelector('#doctor-refresh-models-btn');
    const manualToggle = settingsPanel.querySelector('#doctor-manual-model-toggle');
    const modelInputManual = settingsPanel.querySelector('#doctor-model-input-manual');
    const apiKeyInput = settingsPanel.querySelector('#doctor-apikey-input');
    const privacySelect = settingsPanel.querySelector('#doctor-privacy-select');
    const enableToggle = settingsPanel.querySelector('#doctor-enable-toggle');
    const autoOpenToggle = settingsPanel.querySelector('#doctor-auto-open-toggle');
    const includeWorkflowToggle = settingsPanel.querySelector('#doctor-include-workflow-toggle');
    const saveBtn = settingsPanel.querySelector('#doctor-save-settings-btn');

    // IMPORTANT (S34): stored values and localized strings are assigned as properties, never interpolated into an
    // attribute of the template above. `value="${stored}"` lets a stored value containing a double quote close the
    // attribute and add attributes (an event handler) or elements to the form. escapeHtml does not help here: it leaves
    // quotes untouched.
    baseUrlInput.value = String(currentBaseUrl ?? '');
    modelInputManual.value = String(currentModel ?? '');
    apiKeyInput.value = String(currentApiKey ?? '');
    apiKeyInput.placeholder = String(say('api_key_placeholder', 'Leave empty for local LLMs'));
    modelInputManual.placeholder = String(say('model_manual_placeholder', 'e.g. gpt-4o'));
    refreshModelsBtn.setAttribute('aria-label', String(say('refresh_model_list', 'Refresh model list')));
    settingsPanel.querySelector('#doctor-apikey-tip-btn').setAttribute('aria-label', String(say('api_key_tip_label', 'API key tip')));
    enableToggle.checked = isDoctorEnabled(app);
    autoOpenToggle.checked = Boolean(currentAutoOpenOnError);
    includeWorkflowToggle.checked = Boolean(currentIncludeWorkflowContext);
    fillSelect(languageSelect, SUPPORTED_LANGUAGES.map((lang) => ({ value: lang.value, text: lang.text })), currentLanguage);
    fillSelect(providerSelect, LLM_PROVIDER_OPTIONS.map((provider) => ({ value: provider.value, text: provider.label })), currentProvider);
    fillSelect(privacySelect, [
        { value: 'none', text: say('privacy_mode_none', 'None'), id: 'privacy-none-option' },
        { value: 'basic', text: say('privacy_mode_basic', 'Basic'), id: 'privacy-basic-option' },
        { value: 'strict', text: say('privacy_mode_strict', 'Strict'), id: 'privacy-strict-option' },
    ], currentPrivacyMode);

    // Load models logic
    // IMPORTANT: only the newest request may update the list; a slower earlier response (for a
    // previous base URL) must not overwrite the result for the URL now shown.
    let loadModelsGeneration = 0;
    const setRefreshBusy = (busy) => {
        refreshModelsBtn.disabled = busy;
        if (busy) refreshModelsBtn.setAttribute('aria-busy', 'true');
        else refreshModelsBtn.removeAttribute('aria-busy');
    };
    const loadModels = async () => {
        const generation = ++loadModelsGeneration;
        const baseUrl = baseUrlInput.value;
        const apiKey = apiKeyInput.value;

        if (!baseUrl) {
            // This call already invalidated any in-flight request, whose finally block will skip
            // the reset below, so restore the controls here.
            fillSelect(modelSelect, [{ value: '', text: say('settings_models_need_base_url', 'Please set Base URL first') }], '');
            modelSelect.title = '';
            modelSelect.disabled = false;
            setRefreshBusy(false);
            return;
        }

        setRefreshBusy(true);
        modelSelect.title = '';
        modelSelect.disabled = true;

        try {
            const result = await DoctorAPI.listModels(baseUrl, apiKey);
            if (generation !== loadModelsGeneration) {
                return;
            }

            if (result.success && result.models.length > 0) {
                modelSelect.innerHTML = '';
                result.models.forEach(model => {
                    const option = document.createElement('option');
                    option.value = model.id;
                    option.textContent = model.name;
                    modelSelect.appendChild(option);
                });

                // Restore selection
                // Logic: if manual is checked, we don't care about dropdown value.
                // But if we toggle back, we might want current value.
                // Also handle "currentModel not in list"

                // Get fresh currentModel from settings in case it changed via manual input previously
                const storedModel = getDoctorSetting("Doctor.LLM.Model", "", app);

                if (storedModel) {
                    const modelExists = result.models.find(m => m.id === storedModel);
                    if (modelExists) {
                        modelSelect.value = storedModel;
                    } else {
                        const option = document.createElement('option');
                        option.value = storedModel;
                        option.textContent = `${storedModel} (current)`;
                        option.selected = true;
                        modelSelect.insertBefore(option, modelSelect.firstChild);
                    }
                }
            } else if (result.error === DESTINATION_NOT_ALLOWED) {
                // Operator guidance: the base URL is not an approved destination on this server.
                const option = document.createElement('option');
                option.value = '';
                option.textContent = describeLlmError(result.error, doctorUI?.uiText);
                modelSelect.replaceChildren(option);
                modelSelect.title = option.textContent;
            } else {
                fillSelect(modelSelect, [{ value: '', text: 'No models found - use manual input' }], '');
            }
        } catch (error) {
            console.error('[ComfyUI-Doctor] Failed to load models:', error);
            if (generation === loadModelsGeneration) {
                fillSelect(modelSelect, [{ value: '', text: 'Error loading models - use manual input' }], '');
            }
        } finally {
            if (generation === loadModelsGeneration) {
                setRefreshBusy(false);
                modelSelect.disabled = false;
            }
        }
    };

    refreshModelsBtn.onclick = () => loadModels();

    // The manual field and the select swap by the `hidden` attribute; state is never an inline style.
    manualToggle.onchange = () => {
        const storedModel = getDoctorSetting("Doctor.LLM.Model", "", app);
        const manual = manualToggle.checked;
        modelSelectBox.hidden = manual;
        refreshModelsBtn.hidden = manual;
        modelInputManual.hidden = !manual;
        if (manual) modelInputManual.value = modelSelect.value || storedModel;
    };

    // Provider Defaults access (assuming stored in doctorUI or passed in somehow)
    // We will access app.Doctor.providerDefaults if available
    providerSelect.onchange = () => {
        const defaults = doctorUI.providerDefaults || {};
        baseUrlInput.value = defaults[providerSelect.value] || "";
        if (baseUrlInput.value && !manualToggle.checked) {
            loadModels();
        }
    };

    // Auto-load
    if (currentBaseUrl && !manualToggle.checked) {
        loadModels();
    }

    // Privacy Mode Translations
    const updatePrivacyTranslations = (lang) => {
        // We can fetch from API or rely on getUIText if we refresh UI text.
        // doctorUI.loadUIText() reloads and updates this.uiText.
        // We can subscribe to that or just re-render?
        // doctor.js implementation fetched directly.
        doctorFetch(`/doctor/ui_text?lang=${lang}`)
            .then(res => res.json())
            .then(text => {
                const map = text.text || text; // Handle structure
                const pLabel = settingsPanel.querySelector('#doctor-privacy-label');
                const pHint = settingsPanel.querySelector('#doctor-privacy-hint');
                const opts = {
                    none: settingsPanel.querySelector('#privacy-none-option'),
                    basic: settingsPanel.querySelector('#privacy-basic-option'),
                    strict: settingsPanel.querySelector('#privacy-strict-option')
                };

                if (map.privacy_mode) pLabel.textContent = map.privacy_mode;
                if (map.privacy_mode_hint) pHint.textContent = map.privacy_mode_hint;
                if (map.privacy_mode_none) opts.none.textContent = map.privacy_mode_none;
                if (map.privacy_mode_basic) opts.basic.textContent = map.privacy_mode_basic;
                if (map.privacy_mode_strict) opts.strict.textContent = map.privacy_mode_strict;
            })
            .catch(e => console.error(e));
    };

    let saveFeedbackTimer = null;
    saveBtn.onclick = async () => {
        const modelValue = manualToggle.checked ? modelInputManual.value : modelSelect.value;
        const providerVal = providerSelect.value;
        const baseUrlVal = baseUrlInput.value;
        const apiKeyVal = apiKeyInput.value;
        const privacyVal = privacySelect.value;
        const autoOpenVal = autoOpenToggle.checked;
        const includeWorkflowVal = includeWorkflowToggle.checked;
        const enableVal = enableToggle.checked;

        try {
            setDoctorSetting("Doctor.General.Enable", enableVal, app);
            setDoctorSetting("Doctor.General.Language", languageSelect.value, app);
            setDoctorSetting("Doctor.LLM.Provider", providerVal, app);
            setDoctorSetting("Doctor.LLM.BaseUrl", baseUrlVal, app);
            // S8: API key is session-only — store in memory, NOT in ComfyUI settings.
            setRuntimeApiKey(apiKeyVal);
            setDoctorSetting("Doctor.LLM.Model", modelValue, app);
            setDoctorSetting("Doctor.Privacy.Mode", privacyVal, app);
            // F17: Save auto-open setting and apply immediately
            setDoctorSetting("Doctor.Behavior.AutoOpenOnError", autoOpenVal, app);
            doctorUI.autoOpenOnError = autoOpenVal;
            setDoctorSetting("Doctor.Behavior.IncludeWorkflowContext", includeWorkflowVal, app);

            // Reload UI Text for new language (which also updates privacy text eventually)
            // doctorUI.updateUILanguage() -> will update info card etc.
            // We need to trigger language sync.
            await DoctorAPI.setLanguage(languageSelect.value);

            // Manually update privacy fields now for immediate feedback or rely on reload?
            updatePrivacyTranslations(languageSelect.value);

            // Ideally, reload the whole doctor UI or re-fetch uiText.
            // doctorUI.loadUIText() handles it.
            // Since doctorUI.language is what it uses, update it.
            doctorUI.language = languageSelect.value;
            await doctorUI.loadUIText(); // Reloads and updates UI

            // D-10: the confirmation stays on the button label (no chip, no glyph); the label comes back after a while.
            const originalText = saveBtn.dataset.restoreText || saveBtn.textContent;
            saveBtn.dataset.restoreText = originalText;
            saveBtn.textContent = say('settings_saved_applying', 'Saved, please refresh the UI to apply changes');
            clearTimeout(saveFeedbackTimer);
            saveFeedbackTimer = setTimeout(() => {
                saveBtn.textContent = originalText;
                delete saveBtn.dataset.restoreText;
            }, 4000);

        } catch (e) {
            console.error('Failed to save settings:', e);
            const originalText = saveBtn.dataset.restoreText || saveBtn.textContent;
            saveBtn.dataset.restoreText = originalText;
            saveBtn.textContent = say('settings_save_error', 'Save failed');
            clearTimeout(saveFeedbackTimer);
            saveFeedbackTimer = setTimeout(() => {
                saveBtn.textContent = originalText;
                delete saveBtn.dataset.restoreText;
            }, 2000);
        }
    };

    // ---- S8: Advanced Key Store Interaction ----
    const keystoreSection = settingsPanel.querySelector('#doctor-key-store-section');
    const keystoreProviderSelect = settingsPanel.querySelector('#doctor-keystore-provider');
    const keystoreKeyInput = settingsPanel.querySelector('#doctor-keystore-key');
    const keystoreAdminInput = settingsPanel.querySelector('#doctor-keystore-admin');
    const keystoreSaveBtn = settingsPanel.querySelector('#doctor-keystore-save-btn');
    const keystoreDeleteBtn = settingsPanel.querySelector('#doctor-keystore-delete-btn');
    const keystoreSaveLabel = keystoreSaveBtn.querySelector('.doctor-settings-btn-label');
    const keystoreDeleteLabel = keystoreDeleteBtn.querySelector('.doctor-settings-btn-label');
    const keystoreStatus = settingsPanel.querySelector('#doctor-keystore-status');
    const keystoreGrid = settingsPanel.querySelector('#doctor-keystore-providers-grid');
    const keystoreBanner = settingsPanel.querySelector('#doctor-keystore-banner');
    const keystoreBannerTitle = keystoreBanner.querySelector('.doctor-settings-banner__title');
    const keystoreStateNotice = settingsPanel.querySelector('#doctor-keystore-state-notice');
    keystoreKeyInput.placeholder = 'sk-...';
    keystoreAdminInput.placeholder = String(say('keystore_admin_token_placeholder', 'optional'));
    bindAdminTokenField(keystoreAdminInput);
    fillSelect(keystoreProviderSelect, [
        { value: 'openai', text: 'OpenAI' },
        { value: 'anthropic', text: 'Anthropic' },
        { value: 'deepseek', text: 'DeepSeek' },
        { value: 'groq', text: 'Groq' },
        { value: 'gemini', text: 'Google Gemini' },
        { value: 'xai', text: 'xAI' },
        { value: 'openrouter', text: 'OpenRouter' },
        { value: 'generic', text: say('keystore_provider_generic_option', 'Generic (fallback)') },
    ], 'openai');

    // A source maps to a chip tone and to the localized label of that source; an unknown source reads as "none".
    const SOURCE_CHIPS = {
        env: { tone: 'ok', key: 'keystore_source_env', fallback: 'ENV' },
        server_store: { tone: 'info', key: 'keystore_source_server', fallback: 'Server' },
        none: { tone: 'neutral', key: 'keystore_source_none', fallback: 'None' },
    };

    const replaceWithPlainText = (target, text, { tagName = 'span', className = '' } = {}) => {
        if (!target) return null;
        const element = document.createElement(tagName);
        if (className) element.className = className;
        // SECURITY: backend, exception, provider, and localized status values stay text-only.
        element.textContent = String(text ?? '');
        target.replaceChildren(element);
        return element;
    };

    // The status line takes a tone (ok, warn or error), never a colour: the stylesheet maps each tone to a theme token.
    const renderKeystoreStatus = (text, tone) => {
        keystoreStatus.className = `doctor-settings-status doctor-settings-status--${tone}`;
        replaceWithPlainText(keystoreStatus, text);
        // Save and delete only write this line. The provider grid is read without a click, so it never scrolls.
        if (tone === 'error') revealMessage(keystoreStatus);
    };

    // The three store states the status endpoint reports besides ok and empty, each with fixed copy.
    const STORE_STATE_NOTICES = {
        locked_key_required: {
            key: 'keystore_state_locked_key_required',
            titleKey: 'keystore_state_title_locked',
            titleFallback: 'Key store locked',
            fallback: 'The server key store is locked: it is encrypted, but DOCTOR_SECRET_STORE_ENCRYPTION_KEY is not set. Saved server keys are unavailable, and saving or deleting is refused. Nothing was changed or sent. Set the original key and restart ComfyUI.',
        },
        locked_key_mismatch: {
            key: 'keystore_state_locked_key_mismatch',
            titleKey: 'keystore_state_title_locked',
            titleFallback: 'Key store locked',
            fallback: 'The server key store is locked: DOCTOR_SECRET_STORE_ENCRYPTION_KEY does not match the key that encrypted it. Saved server keys are unavailable, and saving or deleting is refused. Nothing was changed or sent. Restore the original key and restart ComfyUI.',
        },
        corrupt: {
            key: 'keystore_state_corrupt',
            titleKey: 'keystore_state_title_corrupt',
            titleFallback: 'Key store was reset',
            fallback: 'The server key store file could not be read, so Doctor moved it aside and started a new, empty store. Saved server keys must be entered again. Nothing was sent anywhere.',
        },
    };

    // SECURITY: only a state NAME that is an own key of STORE_STATE_NOTICES is rendered, as fixed localized copy
    // (textContent) plus that name in data-store-state. Never render server text, a path or a key here, and look the
    // name up with Object.hasOwn: a state such as "constructor" must not resolve through the prototype chain.
    // The banner is shown exactly when the notice is: both carry the `hidden` attribute.
    const renderStoreStateNotice = (state) => {
        if (!keystoreStateNotice) return;
        const entry = typeof state === 'string' && Object.hasOwn(STORE_STATE_NOTICES, state)
            ? STORE_STATE_NOTICES[state]
            : null;
        if (!entry) {
            keystoreBanner.hidden = true;
            keystoreStateNotice.hidden = true;
            keystoreStateNotice.textContent = '';
            keystoreStateNotice.removeAttribute('data-store-state');
            keystoreBannerTitle.textContent = '';
            return;
        }
        keystoreBannerTitle.textContent = say(entry.titleKey, entry.titleFallback);
        keystoreStateNotice.textContent = say(entry.key, entry.fallback);
        keystoreStateNotice.setAttribute('data-store-state', state);
        keystoreStateNotice.hidden = false;
        keystoreBanner.hidden = false;
    };

    // A write refused by a locked store: the localized notice replaces the server's English message.
    const isLockedStoreResult = (result) => result?.code === 'secret_store_locked';

    const renderProvidersGrid = (providers) => {
        if (!keystoreGrid || !providers) return;
        const entries = Object.entries(providers);
        if (!entries.length) {
            replaceWithPlainText(
                keystoreGrid,
                say('keystore_no_providers', 'No providers configured.'),
                { tagName: 'div', className: 'doctor-settings-meta' }
            );
            return;
        }

        const title = document.createElement('div');
        title.className = 'doctor-settings-providers__title';
        title.textContent = String(say('keystore_provider_status', 'Provider Status:'));

        const grid = document.createElement('div');
        grid.className = 'doctor-settings-providers__grid';
        for (const [id, info] of entries) {
            const source = typeof info?.source === 'string' && Object.hasOwn(SOURCE_CHIPS, info.source) ? info.source : 'none';
            const chipSpec = SOURCE_CHIPS[source];
            const row = document.createElement('div');
            row.className = 'doctor-settings-provider-row';

            const providerName = document.createElement('span');
            providerName.className = 'doctor-settings-provider-name';
            providerName.textContent = id === 'generic' ? String(say('keystore_provider_generic_option', 'Generic (fallback)')) : String(id);

            const sourceChip = document.createElement('span');
            sourceChip.className = `doctor-chip doctor-chip--${chipSpec.tone}`;
            sourceChip.textContent = String(say(chipSpec.key, chipSpec.fallback));

            row.append(providerName, sourceChip);
            grid.appendChild(row);
        }
        keystoreGrid.replaceChildren(title, grid);
    };

    const loadKeystoreStatus = async () => {
        try {
            const result = await DoctorAPI.getSecretsStatus();
            if (result.success) {
                renderProvidersGrid(result.providers);
                renderStoreStateNotice(result.store?.state);
            } else {
                renderStoreStateNotice(null);
                replaceWithPlainText(
                    keystoreGrid,
                    isAdminRefusal(result)
                        ? describeApiError(result, doctorUI?.uiText)
                        : `Failed: ${describeApiError(result, doctorUI?.uiText, 'unknown')}`,
                    { tagName: 'div', className: 'doctor-settings-meta doctor-settings-meta--error' }
                );
            }
        } catch (e) {
            renderStoreStateNotice(null);
            replaceWithPlainText(
                keystoreGrid,
                `Error: ${e?.message ?? e}`,
                { tagName: 'div', className: 'doctor-settings-meta doctor-settings-meta--error' }
            );
        }
    };

    // Auto-load status when section is opened
    if (keystoreSection) {
        keystoreSection.addEventListener('toggle', () => {
            if (keystoreSection.open) loadKeystoreStatus();
        });
        // The status is first loaded before a token can be typed here, so an open section loads it again once one
        // was typed, in this field or in the feedback form.
        const stopWatching = watchAdminToken((_token, committed) => {
            if (!keystoreSection.isConnected) stopWatching();
            else if (committed && keystoreSection.open) loadKeystoreStatus();
        });
    }

    keystoreSaveBtn.onclick = async () => {
        const provider = keystoreProviderSelect?.value;
        const key = keystoreKeyInput?.value?.trim();
        if (!provider || !key) {
            renderKeystoreStatus(say('keystore_status_required', 'Provider and API Key are required.'), 'warn');
            return;
        }
        keystoreSaveBtn.disabled = true;
        keystoreSaveLabel.textContent = say('keystore_saving_btn', 'Saving...');
        try {
            const result = await DoctorAPI.saveSecret(provider, key);
            if (result.success) {
                const successText = say('keystore_save_success', 'Saved {0} key to server.');
                renderKeystoreStatus(successText.replace('{0}', provider), 'ok');
                keystoreKeyInput.value = '';
                await loadKeystoreStatus();
            } else if (isLockedStoreResult(result)) {
                renderStoreStateNotice(result.state);
                renderKeystoreStatus(say('keystore_save_failed', 'Save failed'), 'error');
            } else {
                renderKeystoreStatus(describeApiError(result, doctorUI?.uiText, say('keystore_save_failed', 'Save failed')), 'error');
            }
        } catch (e) {
            renderKeystoreStatus(e?.message ?? e, 'error');
        }
        keystoreSaveBtn.disabled = false;
        keystoreSaveLabel.textContent = say('keystore_save_btn', 'Save to Server');
    };

    keystoreDeleteBtn.onclick = async () => {
        const provider = keystoreProviderSelect?.value;
        if (!provider) return;
        const confirmMsg = say('keystore_delete_confirm', 'Delete server-stored key for "{0}"?');
        if (!confirm(confirmMsg.replace('{0}', provider))) return;
        keystoreDeleteBtn.disabled = true;
        keystoreDeleteLabel.textContent = say('keystore_deleting_btn', 'Deleting...');
        try {
            const result = await DoctorAPI.clearSecret(provider);
            if (result.success) {
                const successText = say('keystore_delete_success', 'Deleted {0} key.');
                renderKeystoreStatus(successText.replace('{0}', provider), 'ok');
                await loadKeystoreStatus();
            } else if (isLockedStoreResult(result)) {
                renderStoreStateNotice(result.state);
                renderKeystoreStatus(say('keystore_delete_failed', 'Delete failed'), 'error');
            } else {
                renderKeystoreStatus(describeApiError(result, doctorUI?.uiText, say('keystore_delete_failed', 'Delete failed')), 'error');
            }
        } catch (e) {
            renderKeystoreStatus(e?.message ?? e, 'error');
        }
        keystoreDeleteBtn.disabled = false;
        keystoreDeleteLabel.textContent = say('keystore_delete_btn', 'Delete');
    };
}
