/**
 * Mock ComfyUI app object for isolated testing
 *
 * This provides the minimal interface that Doctor UI expects from ComfyUI,
 * allowing us to test the UI without running a full ComfyUI instance.
 */

export function createMockComfyUIApp(options = {}) {
  const mockSettings = new Map();
  const mockExtensions = [];
  const sidebarRegistrationCalls = [];

  function registerExtensionSettings(extension) {
    extension.settings?.forEach((setting) => {
      uiSettings.addSetting(setting);
    });
  }
  const mockSidebarTabs = [];
  const renderedTabs = new Set();

  const storagePrefix = 'mock_comfyui_setting:';
  const storageKey = (id) => `${storagePrefix}${id}`;

  function readStoredSetting(id) {
    try {
      const raw = localStorage.getItem(storageKey(id));
      if (raw === null) return undefined;
      return JSON.parse(raw);
    } catch (e) {
      // If JSON parsing fails, fall back to raw string or undefined.
      try {
        const raw = localStorage.getItem(storageKey(id));
        return raw === null ? undefined : raw;
      } catch {
        return undefined;
      }
    }
  }

  function writeStoredSetting(id, value) {
    try {
      localStorage.setItem(storageKey(id), JSON.stringify(value));
    } catch (e) {
      // Ignore storage errors in test harness.
    }
  }

  function renderSidebarTab(config) {
    if (!config || renderedTabs.has(config.id)) {
      return;
    }

    const tabContainer = document.getElementById('mock-sidebar-tabs');
    if (tabContainer && config.render) {
      const tabElement = document.createElement('div');
      tabElement.id = `sidebar-tab-${config.id}`;
      tabElement.className = 'mock-sidebar-tab';
      tabElement.style.cssText = 'min-width: 19px; width: 29px; flex-basis: 31px;';
      tabContainer.appendChild(tabElement);

      // Render the tab content
      config.render(tabElement);
      renderedTabs.add(config.id);
    }
  }

  function scheduleSidebarRender(config) {
    if (typeof window === 'undefined') {
      return;
    }

    if (window.__doctorTestReady) {
      renderSidebarTab(config);
      return;
    }

    window.addEventListener('doctor-ready', () => {
      renderSidebarTab(config);
    }, { once: true });
  }

  function registerSidebarTab(config, registerOptions = {}, source = 'extensionManager.sidebarTab') {
    console.log('[Mock] Registering sidebar tab:', config.id);
    sidebarRegistrationCalls.push({ id: config.id, source });
    if (registerOptions.prepend) {
      mockSidebarTabs.unshift(config);
    } else {
      mockSidebarTabs.push(config);
    }
    scheduleSidebarRender(config);

    return config;
  }

  function unregisterSidebarTab(id) {
    const index = mockSidebarTabs.findIndex((tab) => tab.id === id);
    if (index < 0) return;

    const [removed] = mockSidebarTabs.splice(index, 1);
    if (removed?.type === 'custom' && typeof removed.destroy === 'function') {
      removed.destroy();
    }
    renderedTabs.delete(id);
    document.getElementById(`sidebar-tab-${id}`)?.remove();
  }

  function createMockGraph(initialNodes = []) {
    return {
      _nodes: initialNodes,
      isRootGraph: false,
      subgraphs: new Map(),
      extra: {},
      serialize() {
        return {
          nodes: this._nodes.map((node) => ({ ...node })),
          links: [],
          extra: this.extra,
        };
      },
      clear() {
        this._nodes = [];
      },
      getNodeById(id) {
        return this._nodes.find((node) => String(node.id) === String(id)) || null;
      },
    };
  }

  const graph = createMockGraph();
  graph.isRootGraph = true;

  // R86: the settings API is built once so a host that exposes only `extensionManager.setting`
  // (options.uiSettingsMode === 'modern-only', tests only) can be modelled without `app.ui`.
  const uiSettings = {
    addSetting(config) {
      console.log('[Mock] Adding setting:', config.id);
      mockSettings.set(config.id, config);
      // Persist settings across page reloads within Playwright via localStorage.
      // This is required for tests that validate "persist after reload" behavior.
      const stored = readStoredSetting(config.id);
      if (typeof stored !== 'undefined') {
        mockSettings.get(config.id).value = stored;
      } else if (config.defaultValue !== undefined) {
        mockSettings.get(config.id).value = config.defaultValue;
        writeStoredSetting(config.id, config.defaultValue);
      }
      return config;
    },
    getSettingValue(id, defaultValue) {
      const stored = readStoredSetting(id);
      if (typeof stored !== 'undefined') {
        return stored;
      }
      const setting = mockSettings.get(id);
      return setting?.value ?? setting?.defaultValue ?? defaultValue;
    },
    setSettingValue(id, value) {
      const setting = mockSettings.get(id);
      if (setting) {
        setting.value = value;
      } else {
        // Create setting if it doesn't exist
        mockSettings.set(id, { id, value, defaultValue: value });
      }
      writeStoredSetting(id, value);
    },
  };

  const app = {
    ui: options.uiSettingsMode === 'modern-only' ? {} : { settings: uiSettings },
    graph,
    rootGraph: graph,
    isGraphReady: true,
    canvas: {
      graph,
      subgraph: undefined,
      ds: { scale: 1, offset: [0, 0] },
      selected_nodes: {},
      lastAnimatedBounds: null,
      canvas: { width: 1920, height: 1080 },
      setGraph(targetGraph) {
        this.graph = targetGraph;
      },
      animateToBounds(bounds) {
        this.lastAnimatedBounds = bounds;
      },
      selectNodes(nodes) {
        this.selected_nodes = Object.fromEntries(nodes.map((node) => [String(node.id), node]));
      },
      setDirty() {},
      draw() {},
    },
    extensionManager: {
      lastNodeErrors: null,
      lastExecutionError: null,
      setting: {
        get(id) {
          return uiSettings.getSettingValue(id);
        },
        set(id, value) {
          uiSettings.setSettingValue(id, value);
        },
      },
      sidebarTab: options.sidebarApiMode === 'deprecated-only' ? undefined : {
        get sidebarTabs() {
          return mockSidebarTabs;
        },
        registerSidebarTab(config, registerOptions) {
          return registerSidebarTab(config, registerOptions, 'extensionManager.sidebarTab');
        },
        unregisterSidebarTab,
        toggleSidebarTab() {},
      },
      registerSidebarTab(config) {
        return registerSidebarTab(config, {}, 'extensionManager.registerSidebarTab');
      },
      unregisterSidebarTab,
      getSidebarTabs() {
        return mockSidebarTabs;
      },
    },
    registerExtension(extension) {
      console.log('[Mock] Registering extension:', extension.name);
      mockExtensions.push(extension);
      registerExtensionSettings(extension);
      // Call setup immediately for testing
      if (extension.setup) {
        setTimeout(() => extension.setup.call(extension, app), 0);
      }
    },
    __getSidebarRegistrationCalls() {
      return sidebarRegistrationCalls.map((call) => ({ ...call }));
    },
  };

  // Mock sidebar API (for left sidebar tabs)
  if (typeof window !== 'undefined') {
    window.comfyAPI = window.comfyAPI || {};
    window.comfyAPI.sidebarTab = window.comfyAPI.sidebarTab || {
      addTab(config) {
        console.log('[Mock] Adding sidebar tab:', config.id);
        mockSidebarTabs.push(config);
        scheduleSidebarRender(config);

        return config;
      },
    };
  }

  return app;
}

/**
 * Mock of the host `api` module.
 *
 * R84: `apiBase` models the real host. The default (null) keeps the historical root-absolute behavior,
 * so every spec's `page.route('**' + '/doctor/...')` handler and the e2e server keep answering. A string
 * (for example '/comfy') models a reverse proxy that serves ComfyUI under a sub-path: `fetchApi` and
 * `apiURL` then prefix `api_base + '/api'` exactly like `ComfyApi.apiURL` in the host frontend, and every
 * route is forwarded unchanged (no canned answers), so a root-absolute call from Doctor fails here as it
 * would behind the proxy.
 */
export function createMockComfyUIAPI({ apiBase = null, headersTimeoutMs = null } = {}) {
  const eventListeners = new Map();
  const subPath = typeof apiBase === 'string';
  const api_base = subPath ? apiBase : '';
  // Resolved against this module, so the dictionary is found whatever prefix the harness is served under.
  const uiTextUrl = new URL('./ui-text.json', import.meta.url).href;
  const apiURL = (route) => (subPath ? `${api_base}/api${route}` : route);

  // The host's `fetchApi` aborts a request whose response headers do not arrive within 60 s (non-cloud
  // builds) unless the call passes `timeoutMs: null`. `headersTimeoutMs` models that with a shortened
  // clock; the timer covers response headers only and is cleared once the fetch promise settles.
  const forward = (url, options) => {
    if (!headersTimeoutMs || options?.timeoutMs === null) return fetch(url, options);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new DOMException('headers timeout', 'TimeoutError')), headersTimeoutMs);
    const outer = options?.signal;
    if (outer) {
      if (outer.aborted) controller.abort(outer.reason);
      else outer.addEventListener('abort', () => controller.abort(outer.reason), { once: true });
    }
    return fetch(url, { ...options, signal: controller.signal }).finally(() => clearTimeout(timer));
  };

  return {
    api_base,
    apiURL,

    addEventListener(event, callback) {
      if (!eventListeners.has(event)) {
        eventListeners.set(event, []);
      }
      eventListeners.get(event).push(callback);
      console.log(`[Mock API] Registered listener for: ${event}`);
    },

    removeEventListener(event, callback) {
      const listeners = eventListeners.get(event);
      if (listeners) {
        const index = listeners.indexOf(callback);
        if (index > -1) {
          listeners.splice(index, 1);
        }
      }
    },

    async fetchApi(endpoint, options = {}) {
      console.log(`[Mock API] Fetching: ${endpoint}`);

      // IMPORTANT (R84): forward `options` unchanged and return the real Response (streams, AbortSignal).
      if (subPath) {
        return forward(apiURL(endpoint), options);
      }

      // Mock UI text endpoint (used by doctor_ui.js loadUIText)
      if (endpoint.startsWith('/doctor/ui_text')) {
        const uiTextData = await fetch(uiTextUrl).then(r => r.json());
        // Extract language from query param, default to 'en'
        const urlParams = new URLSearchParams(endpoint.split('?')[1] || '');
        const lang = urlParams.get('lang') || 'en';
        return {
          ok: true,
          status: 200,
          json: async () => ({
            text: uiTextData[lang] || uiTextData.en || {},
            language: lang,
            // Test-only hook: a spec sets window.__testDoctorMeta (init script) to serve the sidebar meta; absent = no meta.
            ...(window.__testDoctorMeta ? { meta: window.__testDoctorMeta } : {}),
          }),
        };
      }

      // Mock i18n endpoint (used by statistics dashboard and other components)
      if (endpoint === '/debugger/get_ui_text' || endpoint.startsWith('/debugger/get_ui_text?')) {
        const uiTextData = await fetch(uiTextUrl).then(r => r.json());
        const urlParams = new URLSearchParams(endpoint.split('?')[1] || '');
        const lang = urlParams.get('lang') || 'en';
        return {
          ok: true,
          status: 200,
          json: async () => ({
            text: uiTextData[lang] || uiTextData.en || {},
            language: lang
          }),
        };
      }

      // Mock settings endpoint
      if (endpoint === '/doctor/settings') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            language: 'en',
            provider: 'openai',
            model: 'gpt-4',
          }),
        };
      }

      // IMPORTANT (R84): every other route goes to the network like the real host. A canned `{}` here let
      // call sites that bypass the real transport look healthy, and hid the sub-path failure.
      return fetch(endpoint, options);
    },

    // Trigger mock events for testing
    _triggerEvent(event, data) {
      const listeners = eventListeners.get(event);
      if (listeners) {
        const payload = data && typeof data === 'object' && 'detail' in data ? data : { detail: data };
        listeners.forEach(callback => callback(payload));
      }
    },
  };
}
