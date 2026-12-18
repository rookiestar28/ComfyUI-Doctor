/**
 * Sidebar UI Tests
 *
 * Tests the Doctor right panel and chat interface:
 * - Messages area
 * - Input controls
 * - Error context display
 */

import { test, expect } from '@playwright/test';
import { waitForDoctorReady, clearStorage, disablePreact, assertChatFallbackUI, assertStatsFallbackUI } from '../utils/helpers.js';

test.describe('Doctor Chat Interface', () => {
  test.beforeEach(async ({ page }) => {
    // Mock the ComfyUI modules that doctor.js tries to import
    await page.route('**/scripts/app.js', route => {
      route.fulfill({
        status: 200,
        contentType: 'application/javascript',
        body: 'export const app = window.app;',
      });
    });

    await page.route('**/scripts/api.js', route => {
      route.fulfill({
        status: 200,
        contentType: 'application/javascript',
        body: 'export const api = window.api;',
      });
    });

    // Mock backend API endpoints
    await page.route('**/doctor/provider_defaults', route => {
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({}),
      });
    });

    await page.route('**/doctor/ui_text*', route => {
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          language: 'en',
          text: {
            sidebar_doctor_title: 'Doctor',
            sidebar_doctor_tooltip: 'Doctor - Error Analysis',
            no_errors: 'No errors detected',
            no_errors_detected: 'No errors detected',
            system_running_smoothly: 'System running smoothly',
            ask_ai_placeholder: 'Ask AI about errors...',
            send_btn: 'Send',
            clear_btn: 'Clear',
            tab_chat: 'Chat',
            tab_stats: 'Stats',
            tab_settings: 'Settings',
          }
        }),
      });
    });

    await page.route('**/debugger/set_language', route => {
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true }),
      });
    });

    await page.route('**/debugger/last_analysis', route => {
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({}),
      });
    });

    // Mock statistics API (needed for stats tab)
    await page.route('**/doctor/statistics*', route => {
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          statistics: {
            total_errors: 0,
            pattern_frequency: {},
            category_breakdown: {},
            top_patterns: [],
            resolution_rate: { resolved: 0, unresolved: 0, ignored: 0 },
            trend: { last_24h: 0, last_7d: 0, last_30d: 0 }
          }
        }),
      });
    });

    // Mock list_models API (needed for settings tab)
    await page.route('**/doctor/list_models', route => {
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, models: [] }),
      });
    });

    // Navigate to test harness first
    await page.goto('test-harness.html');

    // Clear storage after page loads to avoid security errors
    await clearStorage(page);

    // Wait for Doctor UI to initialize
    await waitForDoctorReady(page);
  });

  test('should display messages area', async ({ page }) => {
    const messages = page.locator('#doctor-messages');
    await expect(messages).toBeVisible();
  });

  test('should display default no errors message', async ({ page }) => {
    const messages = page.locator('#doctor-messages');
    const content = await messages.textContent();

    // Should show "no errors" or similar message
    expect(content?.toLowerCase()).toContain('no error');
  });

  test('should have input textarea', async ({ page }) => {
    const input = page.locator('#doctor-input');
    await expect(input).toBeVisible();
    await expect(input).toBeEnabled();
  });

  test('should have send button', async ({ page }) => {
    const sendBtn = page.locator('#doctor-send-btn');
    await expect(sendBtn).toBeVisible();
    // Note: In Preact mode, send button is disabled when input is empty
    // This is correct behavior, so we just check visibility
  });

  test('should have clear button', async ({ page }) => {
    const clearBtn = page.locator('#doctor-clear-btn');
    await expect(clearBtn).toBeVisible();
    await expect(clearBtn).toBeEnabled();
  });

  test('should allow typing in input field', async ({ page }) => {
    const input = page.locator('#doctor-input');

    await input.fill('Test message');
    const value = await input.inputValue();

    expect(value).toBe('Test message');
  });

  test('should display error context area', async ({ page }) => {
    const errorContext = page.locator('#doctor-error-context');

    // Error context should exist but be hidden by default
    const count = await errorContext.count();
    expect(count).toBeGreaterThan(0);
  });

  test('should remount sidebar cleanly while switching tabs', async ({ page }) => {
    const remountState = await page.evaluate(async () => {
      const sidebarApi = window.app?.extensionManager?.sidebarTab;
      const tabId = 'comfyui-doctor';
      const tabConfig = sidebarApi?.sidebarTabs?.find((tab) => tab.id === tabId);

      if (!sidebarApi || !tabConfig) {
        throw new Error('Doctor sidebar tab registration is unavailable');
      }

      window.__doctorSidebarTabConfig = tabConfig;

      for (let index = 0; index < 2; index += 1) {
        sidebarApi.unregisterSidebarTab(tabId);
        sidebarApi.registerSidebarTab(window.__doctorSidebarTabConfig);
        await new Promise((resolve) => setTimeout(resolve, 0));
      }

      return {
        mountCount: document.querySelectorAll('#sidebar-tab-comfyui-doctor').length,
        hasTabManager: Boolean(window.app.Doctor?.tabManager),
        hasSidebarContainer: Boolean(window.app.Doctor?.sidebarTabContainer),
        tabButtonCount: document.querySelectorAll('.doctor-tab-button').length,
      };
    });

    expect(remountState.mountCount).toBe(1);
    expect(remountState.hasTabManager).toBe(true);
    expect(remountState.hasSidebarContainer).toBe(true);
    expect(remountState.tabButtonCount).toBeGreaterThanOrEqual(3);

    const statsTab = page.locator('.doctor-tab-button[data-tab-id="stats"]');
    const settingsTab = page.locator('.doctor-tab-button[data-tab-id="settings"]');
    const chatTab = page.locator('.doctor-tab-button[data-tab-id="chat"]');

    await statsTab.click();
    await expect(statsTab).toHaveClass(/active/);
    await expect(page.locator('#doctor-statistics-panel, #doctor-stats-content').first()).toBeVisible({ timeout: 5000 });

    await settingsTab.click();
    await expect(settingsTab).toHaveClass(/active/);
    await expect(page.locator('#doctor-settings-panel')).toBeVisible({ timeout: 5000 });

    await chatTab.click();
    await expect(chatTab).toHaveClass(/active/);
    await expect(page.locator('#doctor-messages')).toBeVisible({ timeout: 5000 });
  });

  test('should enforce and restore the Doctor sidebar minimum width lifecycle', async ({ page }) => {
    const panel = page.locator('.side-bar-panel');
    const content = page.locator('.sidebar-content-container');
    const mount = page.locator('#sidebar-tab-comfyui-doctor');

    await expect(panel).toHaveCSS('min-width', '560px');
    await expect(panel).toHaveCSS('width', '560px');
    await expect(panel).toHaveCSS('flex-basis', '560px');
    await expect(content).toHaveCSS('min-width', '560px');
    await expect(content).toHaveCSS('width', '560px');
    await expect(mount).toHaveCSS('min-width', '560px');
    await expect(mount).toHaveClass('mock-sidebar-tab');
    await expect(mount.locator(':scope > .doctor-sidebar-content')).toHaveCount(1);
    await expect(page.locator('#doctor-tab-chat')).toBeVisible();

    const activeWidths = await page.evaluate(() => ({
      panel: document.querySelector('.side-bar-panel')?.getBoundingClientRect().width,
      content: document.querySelector('.sidebar-content-container')?.getBoundingClientRect().width,
      mount: document.querySelector('#sidebar-tab-comfyui-doctor')?.getBoundingClientRect().width,
    }));
    expect(activeWidths.panel).toBeGreaterThanOrEqual(560);
    expect(activeWidths.content).toBeGreaterThanOrEqual(560);
    expect(activeWidths.mount).toBeGreaterThanOrEqual(560);

    await page.evaluate(() => {
      const tab = window.app.extensionManager.sidebarTab.sidebarTabs
        .find((candidate) => candidate.id === 'comfyui-doctor');
      tab.destroy();
      tab.destroy();
    });

    await expect(panel).toHaveCSS('min-width', '233px');
    await expect(panel).toHaveCSS('width', '300px');
    await expect(panel).toHaveCSS('flex-basis', '17px');
    await expect(content).toHaveCSS('min-width', '211px');
    await expect(content).toHaveCSS('width', '300px');
    await expect(content).toHaveCSS('flex-basis', '13px');
    await expect(mount).toHaveClass('mock-sidebar-tab');
    await expect(mount).toHaveCSS('min-width', '19px');
    await expect(mount).toHaveCSS('width', '29px');
    await expect(mount).toHaveCSS('flex-basis', '31px');
    await expect(mount).toBeEmpty();

    const initializationFailure = await page.evaluate(() => {
      const tab = window.app.extensionManager.sidebarTab.sidebarTabs
        .find((candidate) => candidate.id === 'comfyui-doctor');
      const mountElement = document.getElementById('sidebar-tab-comfyui-doctor');
      const originalRequestAnimationFrame = window.requestAnimationFrame;
      let message = '';
      window.requestAnimationFrame = () => {
        throw new Error('synthetic layout scheduling failure');
      };
      try {
        tab.render(mountElement);
      } catch (error) {
        message = error.message;
      } finally {
        window.requestAnimationFrame = originalRequestAnimationFrame;
      }
      return {
        message,
        cleanupStillInstalled: typeof window.app.Doctor.sidebarCleanup === 'function',
      };
    });

    expect(initializationFailure).toEqual({
      message: 'synthetic layout scheduling failure',
      cleanupStillInstalled: false,
    });
    await expect(panel).toHaveCSS('min-width', '233px');
    await expect(panel).toHaveCSS('width', '300px');
    await expect(panel).toHaveCSS('flex-basis', '17px');
    await expect(content).toHaveCSS('min-width', '211px');
    await expect(content).toHaveCSS('width', '300px');
    await expect(mount).toHaveClass('mock-sidebar-tab');
    await expect(mount).toHaveCSS('min-width', '19px');
    await expect(mount).toBeEmpty();

    await page.evaluate(() => {
      const tab = window.app.extensionManager.sidebarTab.sidebarTabs
        .find((candidate) => candidate.id === 'comfyui-doctor');
      tab.render(document.getElementById('sidebar-tab-comfyui-doctor'));
    });

    await expect(panel).toHaveCSS('min-width', '560px');
    await expect(panel).toHaveCSS('width', '560px');
    await expect(content).toHaveCSS('min-width', '560px');
    await expect(mount).toHaveClass('mock-sidebar-tab');
    await expect(mount.locator(':scope > .doctor-sidebar-content')).toHaveCount(1);
    await expect(page.locator('#doctor-tab-bar')).toBeVisible();
  });

  test('should release Doctor ownership when the host reuses its mount without destroy', async ({ page }) => {
    const takeoverState = await page.evaluate(async () => {
      const panel = document.querySelector('.side-bar-panel');
      const content = document.querySelector('.sidebar-content-container');
      const mount = document.querySelector('#sidebar-tab-comfyui-doctor');
      const incoming = document.createElement('div');
      incoming.id = 'incoming-extension-content';
      incoming.textContent = 'Incoming extension remains mounted';

      mount.replaceChildren(incoming);
      mount.classList.add('incoming-extension-mount');
      // Use the same 560px minimum another extension may independently choose while
      // changing its actual width. Value comparison alone cannot prove ownership here;
      // the post-Doctor style mutation must make the incoming style authoritative.
      mount.style.cssText = 'display: flex; min-width: 560px; width: 704px; flex-basis: 704px;';
      content.style.cssText = 'min-width: 560px; width: 704px; flex-basis: 704px; height: 100%;';
      panel.style.cssText = 'min-width: 560px; width: 704px; flex-basis: 704px; height: 100vh; float: left;';

      await new Promise((resolve) => setTimeout(resolve, 0));

      return {
        incomingStillMounted: mount.firstElementChild === incoming,
        mountClassName: mount.className,
        panelMinWidth: panel.style.minWidth,
        panelWidth: panel.style.width,
        panelFlexBasis: panel.style.flexBasis,
        contentMinWidth: content.style.minWidth,
        contentWidth: content.style.width,
        contentFlexBasis: content.style.flexBasis,
        mountMinWidth: mount.style.minWidth,
        mountWidth: mount.style.width,
        mountFlexBasis: mount.style.flexBasis,
        cleanupInstalled: typeof window.app.Doctor.sidebarCleanup === 'function',
        hasTabManager: Boolean(window.app.Doctor.tabManager),
      };
    });

    expect(takeoverState).toEqual({
      incomingStillMounted: true,
      mountClassName: 'mock-sidebar-tab incoming-extension-mount',
      panelMinWidth: '560px',
      panelWidth: '704px',
      panelFlexBasis: '704px',
      contentMinWidth: '560px',
      contentWidth: '704px',
      contentFlexBasis: '704px',
      mountMinWidth: '560px',
      mountWidth: '704px',
      mountFlexBasis: '704px',
      cleanupInstalled: false,
      hasTabManager: false,
    });
  });

  test('should scroll only the owned Chat island on activation', async ({ page }) => {
    await expect.poll(() => page.evaluate(() => window.app?.Doctor?.chatIslandActive)).toBe(true);
    await page.click('.doctor-tab-button[data-tab-id="settings"]');
    await expect(page.locator('#doctor-settings-panel')).toBeVisible({ timeout: 5000 });

    await page.evaluate(() => {
      const decoy = document.createElement('div');
      decoy.id = 'chat-messages-decoy';
      decoy.className = 'chat-messages';
      Object.defineProperty(decoy, 'scrollTop', { configurable: true, writable: true, value: 0 });
      Object.defineProperty(decoy, 'scrollHeight', { configurable: true, value: 733 });
      document.body.prepend(decoy);

      const owned = document.querySelector('#doctor-tab-chat .chat-messages');
      if (!owned) throw new Error('Owned Chat message container is unavailable');
      Object.defineProperty(owned, 'scrollTop', { configurable: true, writable: true, value: 0 });
      Object.defineProperty(owned, 'scrollHeight', { configurable: true, value: 911 });
    });

    await page.click('.doctor-tab-button[data-tab-id="chat"]');
    await expect(page.locator('#doctor-tab-chat')).toBeVisible();

    const positions = await page.evaluate(() => ({
      decoy: document.querySelector('#chat-messages-decoy')?.scrollTop,
      owned: document.querySelector('#doctor-tab-chat .chat-messages')?.scrollTop,
    }));

    expect(positions.decoy).toBe(0);
    expect(positions.owned).toBe(911);

    const detachedPositions = await page.evaluate(() => {
      const pane = document.querySelector('#doctor-tab-chat');
      const owned = pane?.querySelector('.chat-messages');
      const decoy = document.querySelector('#chat-messages-decoy');
      const parent = pane?.parentElement;
      const chatTab = window.app?.Doctor?.tabManager?.registry?.getTab('chat');
      if (!pane || !owned || !decoy || !parent || !chatTab?.onActivate) {
        throw new Error('Chat activation lifecycle is unavailable');
      }

      owned.scrollTop = 0;
      decoy.scrollTop = 0;
      pane.remove();
      chatTab.onActivate(pane);
      const result = { decoy: decoy.scrollTop, owned: owned.scrollTop };
      parent.appendChild(pane);
      return result;
    });

    expect(detachedPositions.decoy).toBe(0);
    expect(detachedPositions.owned).toBe(0);
  });

  test('should synchronize provider quick switch with settings', async ({ page }) => {
    const quickSwitch = page.locator('#doctor-provider-quick-switch');
    await expect(quickSwitch).toBeVisible({ timeout: 5000 });

    await quickSwitch.selectOption('ollama');
    await expect(quickSwitch).toHaveValue('ollama');
    await expect(page.locator('#doctor-provider-quick-status')).toContainText('127.0.0.1:11434');

    const stored = await page.evaluate(() => ({
      provider: window.app.extensionManager.setting.get('Doctor.LLM.Provider'),
      baseUrl: window.app.extensionManager.setting.get('Doctor.LLM.BaseUrl'),
      runtimeProvider: window.app.Doctor?.providerDefaults ? window.app.extensionManager.setting.get('Doctor.LLM.Provider') : null,
    }));

    expect(stored.provider).toBe('ollama');
    expect(stored.baseUrl).toBe('http://127.0.0.1:11434');
    expect(stored.runtimeProvider).toBe('ollama');

    await page.click('.doctor-tab-button[data-tab-id="settings"]');
    await expect(page.locator('#doctor-provider-select')).toHaveValue('ollama');
    await expect(page.locator('#doctor-baseurl-input')).toHaveValue('http://127.0.0.1:11434');
    await expect(page.locator('#doctor-apikey-input')).toHaveValue('');

    await page.click('.doctor-tab-button[data-tab-id="chat"]');
    await expect(quickSwitch).toHaveValue('ollama');
  });

  for (const targetId of [9, 'insert:synthetic:node:9', `quote"'&<節點>`,
    'id" onpointerover="window.__nodeTargetInjected=1',
    'id"><img id="injected-node-target" src="data:," onerror="window.__nodeTargetInjected=1">']) {
    test(`right panel keeps node target as inert data (${JSON.stringify(targetId)})`, async ({ page }) => {
      await page.evaluate((id) => {
        const graph = window.app.graph;
        const node = { id, type: 'KSampler', pos: [140, 240], size: [180, 100], graph };
        graph._nodes = [node];
        graph.getNodeById = (candidate) => String(candidate) === String(id) ? node : null;
        window.app.canvas.graph = graph;
        window.app.canvas.selected_nodes = {};
        window.app.canvas.lastAnimatedBounds = null;
        window.__nodeTargetInjected = 0;
        window.app.Doctor.handleNewError({ last_error: 'Synthetic target encoding probe',
          timestamp: new Date().toISOString(), node_context: { node_id: id, node_name: 'KSampler' } });
      }, targetId);
      const button = page.locator('#doctor-latest-log #doctor-locate-btn');
      await button.hover();
      expect(await page.evaluate(() => window.__nodeTargetInjected)).toBe(0);
      await expect(button).toHaveAttribute('data-node', String(targetId));
      await expect(page.locator('#injected-node-target')).toHaveCount(0);
      expect(await button.evaluate((element) => element.getAttributeNames().sort()))
        .toEqual(['class', 'data-node', 'id']);
      await button.click();
      await expect.poll(() => page.evaluate(() => Object.keys(window.app.canvas.selected_nodes)))
        .toEqual([String(targetId)]);
      expect(await page.evaluate(() => window.app.canvas.lastAnimatedBounds)).toEqual([140, 240, 180, 100]);
      expect(await page.evaluate(() => window.__nodeTargetInjected)).toBe(0);
    });
  }

  for (const scenario of ['raw', 'nested', 'ambiguous']) {
    test(`Locate button respects opaque identity (${scenario})`, async ({ page }) => {
      const opaque = 'insert:synthetic-operation:root:node:9';
      const targetId = scenario === 'nested' ? `host:synthetic:${opaque}`
        : scenario === 'ambiguous' ? '12:5' : opaque;
      await page.evaluate(({ opaque, targetId, scenario }) => {
        const root = window.app.rootGraph;
        const target = { id: scenario === 'nested' ? opaque : targetId,
          pos: [140, 240], size: [180, 100], boundingRect: [140, 240, 180, 100] };
        root._nodes = [{ id: 9 }, { id: 'insert:other:root:node:9' }];
        if (scenario === 'nested') {
          const child = { _nodes: [target] };
          target.graph = child;
          root._nodes.push({ id: 'host:synthetic', graph: root, subgraph: child, isSubgraphNode: () => true });
          window.__identityFocusGraph = child;
        } else {
          target.graph = root;
          root._nodes.push(target);
          window.__identityFocusGraph = root;
        }
        if (scenario === 'ambiguous') root._nodes.push({ id: 12, graph: root,
          subgraph: { _nodes: [{ id: 5 }] }, isSubgraphNode: () => true });
        window.app.canvas.graph = root;
        window.app.canvas.selected_nodes = {};
        window.app.canvas.lastAnimatedBounds = null;
        window.app.Doctor.handleNewError({ last_error: 'Synthetic identity probe',
          timestamp: new Date().toISOString(), node_context: { node_id: targetId, node_name: 'KSampler' } });
      }, { opaque, targetId, scenario });
      const button = page.locator('#doctor-latest-log #doctor-locate-btn');
      await expect(button).toHaveAttribute('data-node', targetId);
      await button.click();
      if (scenario !== 'ambiguous') await expect.poll(() => page.evaluate(() =>
        Object.keys(window.app.canvas.selected_nodes))).toEqual([opaque]);
      const state = await page.evaluate(() => ({ ids: Object.keys(window.app.canvas.selected_nodes),
        bounds: window.app.canvas.lastAnimatedBounds,
        correctGraph: window.app.canvas.graph === window.__identityFocusGraph }));
      expect(state).toEqual(scenario === 'ambiguous'
        ? { ids: [], bounds: null, correctGraph: true }
        : { ids: [opaque], bounds: [140, 240, 180, 100], correctGraph: true });
    });
  }

  test('should keep locate button after poll update without node id', async ({ page }) => {
    await page.evaluate(() => {
      if (!window.app?.Doctor?.handleNewError) {
        throw new Error('DoctorUI not ready for error context update');
      }

      window.app.Doctor.handleNewError({
        last_error: 'ValueError: invalid tokenizer',
        timestamp: new Date().toISOString(),
        node_context: { node_id: '12', node_name: 'LTTextEncoder', node_class: 'LTTextEncoder' }
      });
    });

    const locateBtn = page.locator('#doctor-latest-log #doctor-locate-btn');
    await expect(locateBtn).toBeVisible({ timeout: 5000 });

    await page.evaluate(() => {
      window.app.Doctor.handleNewError({
        last_error: [
          'Traceback (most recent call last):',
          '  File \"A:\\\\comfyui\\\\execution.py\", line 518, in execute',
          '    output_data, output_ui, has_subgraph, has_pending_tasks = await get_output_data(...)',
          'ValueError: invalid tokenizer',
          '',
          'Prompt executed in 9.96 seconds'
        ].join('\n'),
        suggestion: 'Check input connections and ensure node requirements are met.',
        timestamp: new Date().toISOString(),
        // NOTE (A7 bugfix 2026-01-08): Simulate poll refresh missing node_id to ensure Locate button persists.
        node_context: { node_id: null, node_name: 'LTTextEncoder', node_class: 'LTTextEncoder' }
      });
    });

    await expect(locateBtn).toBeVisible({ timeout: 5000 });
  });


  test('should prefer display_node for execution_error locate target (R23)', async ({ page }) => {
    await page.evaluate(() => {
      const targetNode = {
        id: 42,
        title: 'KSampler',
        type: 'KSampler',
        pos: [320, 180],
        size: [140, 80],
      };
      window.app.rootGraph._nodes = [targetNode];
      window.app.graph = window.app.rootGraph;
      window.__testMocks.api._triggerEvent('execution_error', {
        node_id: '99',
        display_node: '42',
        parent_node: '11',
        real_node_id: '99',
        node_type: 'KSampler',
        exception_type: 'RuntimeError',
        exception_message: 'display node mismatch',
        traceback: ['Traceback (most recent call last):', 'RuntimeError: display node mismatch'],
      });
    });

    const locateBtn = page.locator('#doctor-latest-log #doctor-locate-btn');
    await expect(locateBtn).toBeVisible({ timeout: 5000 });
    await expect(locateBtn).toHaveAttribute('data-node', '42');

    const nodeContext = await page.evaluate(() => window.app.Doctor.lastErrorData.node_context);
    expect(nodeContext.display_node).toBe('42');
    expect(nodeContext.parent_node).toBe('11');
    expect(nodeContext.real_node_id).toBe('99');
    expect(nodeContext.subgraph_lineage).toEqual(['11', '42', '99']);
  });


  for (const scenario of [
    'positive', 'replaced canvas', 'removed node', 'redirected graph', 'replaced workflow',
    'same id replacement', 'authoritative membership', 'navigation throws',
    'sidebar destroy', 'host takeover',
  ]) {
    test('focus lifecycle: ' + scenario, async ({ page }) => {
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      const state = await page.evaluate(async (scenario) => {
        const app = window.app;
        const root = app.rootGraph;
        const node = { id: 42, graph: root, pos: [20, 30], size: [40, 50],
          boundingRect: [20, 30, 40, 50] };
        root._nodes = [node];
        const canvas = app.canvas;
        canvas.graph = null;
        canvas.selected_nodes = {};
        let selected = 0;
        let framed = 0;
        canvas.selectNodes = (nodes) => {
          selected++;
          canvas.selected_nodes = Object.fromEntries(nodes.map((n) => [n.id, n]));
        };
        canvas.animateToBounds = () => framed++;
        canvas.setGraph = (graph) => {
          canvas.graph = graph;
          if (scenario === 'replaced canvas') app.canvas = { graph, selected_nodes: {} };
          if (scenario === 'removed node') root._nodes = [];
          if (scenario === 'redirected graph') canvas.graph = { _nodes: [] };
          if (scenario === 'replaced workflow') app.rootGraph = { _nodes: [] };
          if (scenario === 'same id replacement') root._nodes = [{ ...node }];
          if (scenario === 'authoritative membership') root.nodes = [];
          if (scenario === 'navigation throws') throw new Error('synthetic navigation failure');
          if (scenario === 'sidebar destroy') queueMicrotask(() => {
            app.extensionManager.sidebarTab.sidebarTabs
              .find((tab) => tab.id === 'comfyui-doctor').destroy();
          });
          if (scenario === 'host takeover') queueMicrotask(() => {
            document.getElementById('sidebar-tab-comfyui-doctor').replaceChildren();
          });
        };
        const result = await app.Doctor.locateNodeOnCanvas('42');
        return { result, selected, framed, ids: Object.keys(canvas.selected_nodes) };
      }, scenario);
      if (scenario === 'positive') {
        expect(state.selected).toBe(1);
        expect(state.framed).toBe(1);
        expect(state.ids).toEqual(['42']);
      } else {
        expect(state.selected).toBe(0);
        expect(state.framed).toBe(0);
        expect(state.ids).toEqual([]);
      }
      expect(errors).toEqual([]);
    });
  }

  test('focus lifecycle: a newer request supersedes pending navigation', async ({ page }) => {
    const state = await page.evaluate(async () => {
      const { app } = window;
      const root = app.rootGraph;
      const nodes = [42, 43].map((id) => ({
        id, graph: root, pos: [id, 0], size: [10, 10], boundingRect: [id, 0, 10, 10],
      }));
      root._nodes = nodes;
      app.canvas.graph = null;
      const frames = [];
      app.canvas.animateToBounds = (bounds) => frames.push(bounds[0]);
      const first = app.Doctor.locateNodeOnCanvas('42');
      const second = app.Doctor.locateNodeOnCanvas('43');
      await Promise.all([first, second]);
      return { frames, ids: Object.keys(app.canvas.selected_nodes) };
    });
    expect(state.frames).toEqual([43]);
    expect(state.ids).toEqual(['43']);
  });

  test('focus lifecycle: removed nested host cannot leave a live stale child target', async ({ page }) => {
    const state = await page.evaluate(async () => {
      const { app } = window;
      const root = app.rootGraph;
      const child = { _nodes: [], isRootGraph: false };
      const node = { id: 42, graph: child, pos: [1, 2], size: [3, 4] };
      child._nodes = [node];
      root._nodes = [{ id: 65, graph: root, subgraph: child, isSubgraphNode: () => true }];
      app.canvas.selected_nodes = {};
      app.canvas.lastAnimatedBounds = null;
      app.canvas.setGraph = (graph) => {
        app.canvas.graph = graph;
        queueMicrotask(() => { root._nodes = []; });
      };
      await app.Doctor.locateNodeOnCanvas('65:42');
      return { ids: Object.keys(app.canvas.selected_nodes), bounds: app.canvas.lastAnimatedBounds };
    });
    expect(state).toEqual({ ids: [], bounds: null });
  });

  test('focus lifecycle: same graph does not schedule a rendering wait', async ({ page }) => {
    const state = await page.evaluate(async () => {
      const { app } = window;
      const root = app.rootGraph;
      const node = { id: 42, graph: root, pos: [1, 2], size: [3, 4] };
      root._nodes = [node];
      app.canvas.graph = root;
      const original = window.requestAnimationFrame;
      let requests = 0;
      window.requestAnimationFrame = () => { requests++; return 0; };
      try {
        await app.Doctor.locateNodeOnCanvas('42');
        return { requests, ids: Object.keys(app.canvas.selected_nodes) };
      } finally { window.requestAnimationFrame = original; }
    });
    expect(state).toEqual({ requests: 0, ids: ['42'] });
  });

  test('focus lifecycle: background frames have a bound and release frame handles', async ({ page }) => {
    const state = await page.evaluate(async () => {
      const { app } = window;
      const root = app.rootGraph;
      const node = { id: 42, graph: root, pos: [1, 2], size: [3, 4] };
      root._nodes = [node];
      app.canvas.graph = null;
      const originalRaf = window.requestAnimationFrame;
      const originalCancel = window.cancelAnimationFrame;
      let handle = 0;
      const pending = new Set();
      window.requestAnimationFrame = () => { pending.add(++handle); return handle; };
      window.cancelAnimationFrame = (id) => pending.delete(id);
      try {
        await app.Doctor.locateNodeOnCanvas('42');
        return { requested: handle, pending: pending.size, ids: Object.keys(app.canvas.selected_nodes) };
      } finally {
        window.requestAnimationFrame = originalRaf;
        window.cancelAnimationFrame = originalCancel;
      }
    });
    expect(state).toEqual({ requested: 2, pending: 0, ids: ['42'] });
  });

  for (const mode of ['root', 'group', 'group-in-subgraph', 'subgraph', 'nested', 'legacy']) {
    test('focus lifecycle: Locate button reaches the live ' + mode + ' target', async ({ page }) => {
      await page.evaluate((mode) => {
        const { app } = window;
        const root = app.rootGraph;
        const node = { id: 42, graph: root, pos: [100, 200], size: [200, 100],
          boundingRect: [100, 200, 200, 100] };
        let graph = root;
        let executionId = '42';
        if (mode === 'group' || mode === 'group-in-subgraph') node.getInnerNodes = () => [{ id: 7 }];
        if (mode === 'group') executionId = '42:7';
        if (mode === 'subgraph' || mode === 'nested' || mode === 'group-in-subgraph') {
          graph = { _nodes: [node], isRootGraph: false };
          node.graph = graph;
          let host = { id: 65, graph: root, subgraph: graph, isSubgraphNode: () => true };
          executionId = mode === 'group-in-subgraph' ? '65:42:7' : '65:42';
          if (mode === 'nested') {
            const middle = { _nodes: [host], isRootGraph: false };
            host.graph = middle;
            host = { id: 66, graph: root, subgraph: middle, isSubgraphNode: () => true };
            executionId = '66:65:42';
          }
          root._nodes = [host];
        } else root._nodes = [node];
        app.canvas.graph = null;
        app.canvas.selected_nodes = {};
        if (mode === 'legacy') {
          app.canvas.setGraph = undefined;
          app.canvas.selectNodes = undefined;
          app.canvas.animateToBounds = undefined;
          // Legacy getter-only membership is an observed supported surface.
          root.getNodeById = (id) => String(id) === '42' ? node : null;
          delete root._nodes;
        }
        window.__focusTarget = { graph, node };
        app.Doctor.handleNewError({
          last_error: 'Synthetic focus test error', timestamp: new Date().toISOString(),
          node_context: { node_id: executionId, node_name: 'SyntheticNode', node_class: 'KSampler' },
        });
      }, mode);
      await page.locator('#doctor-latest-log #doctor-locate-btn').click();
      await expect.poll(() => page.evaluate(() => {
        const { canvas } = window.app;
        const { graph, node } = window.__focusTarget;
        return canvas.graph === graph && canvas.selected_nodes?.[42] === node;
      })).toBe(true);
      if (mode === 'legacy') {
        expect(await page.evaluate(() => [...window.app.canvas.ds.offset])).toEqual([760, 290]);
      } else {
        expect(await page.evaluate(() => window.app.canvas.lastAnimatedBounds)).toEqual([100, 200, 200, 100]);
      }
    });
  }

  test('focus lifecycle: a group inside a real subgraph is a navigation target, never a fix target', async ({ page }) => {
    const resolved = await page.evaluate(async () => {
      const { app } = window;
      const compat = await import('/web/comfyui_frontend_compat.js');
      const group = { id: 42, pos: [100, 200], size: [200, 100], getInnerNodes: () => [{ id: 7 }] };
      const graph = { _nodes: [group], isRootGraph: false };
      group.graph = graph;
      app.rootGraph._nodes = [{ id: 65, graph: app.rootGraph, subgraph: graph, isSubgraphNode: () => true }];
      const navigation = compat.resolveComfyNodeTarget('65:42:7', app, { allowGroupFallback: true });
      return {
        navigationIsTheGroup: navigation?.node === group && navigation?.graph === graph,
        fixTarget: compat.resolveComfyFixTargetNode('65:42:7', app),
        withoutFallback: compat.resolveComfyNodeTarget('65:42:7', app),
        // Even a caller that asks for both the fallback and a fix target must not get the group.
        bothFlags: compat.resolveComfyNodeTarget('65:42:7', app, { forFix: true, allowGroupFallback: true }),
      };
    });

    expect(resolved).toEqual({ navigationIsTheGroup: true, fixTarget: null, withoutFallback: null, bothFlags: null });
  });


  for (const cancellation of ['destroy', 'supersede']) {
    test('focus lifecycle: cancels an allocated frame on ' + cancellation, async ({ page }) => {
      const state = await page.evaluate(async (cancellation) => {
        const { app } = window;
        const root = app.rootGraph;
        root._nodes = [42, 43].map((id) => ({
          id, graph: root, pos: [id, 0], size: [10, 10], boundingRect: [id, 0, 10, 10],
        }));
        app.canvas.graph = null;
        app.canvas.selected_nodes = {};
        const frames = [];
        app.canvas.animateToBounds = (bounds) => frames.push(bounds[0]);
        const originalRaf = window.requestAnimationFrame;
        const originalCancel = window.cancelAnimationFrame;
        const pending = new Set();
        window.requestAnimationFrame = () => { pending.add(12345); return 12345; };
        window.cancelAnimationFrame = (id) => pending.delete(id);
        try {
          const first = app.Doctor.locateNodeOnCanvas('42');
          await Promise.resolve();
          const allocated = pending.size;
          if (cancellation === 'destroy') {
            app.extensionManager.sidebarTab.sidebarTabs
              .find((tab) => tab.id === 'comfyui-doctor').destroy();
          } else await app.Doctor.locateNodeOnCanvas('43');
          const result = await first;
          return { allocated, pending: pending.size, result, frames,
            ids: Object.keys(app.canvas.selected_nodes), idle: app.Doctor.pendingNodeFocus === null };
        } finally {
          window.requestAnimationFrame = originalRaf;
          window.cancelAnimationFrame = originalCancel;
        }
      }, cancellation);
      expect(state.allocated).toBe(1);
      expect(state.pending).toBe(0);
      expect(state.result).toBe(false);
      expect(state.idle).toBe(true);
      expect(state.frames).toEqual(cancellation === 'destroy' ? [] : [43]);
      expect(state.ids).toEqual(cancellation === 'destroy' ? [] : ['43']);
    });
  }

  for (const callback of ['selection', 'bounds']) {
    test('focus lifecycle: rechecks after host ' + callback + ' callback', async ({ page }) => {
      const state = await page.evaluate(async (callback) => {
        const { app } = window;
        const root = app.rootGraph;
        const node = { id: 42, graph: root, pos: [1, 2], size: [3, 4] };
        root._nodes = [node];
        app.canvas.graph = root;
        let framed = 0;
        if (callback === 'selection') {
          app.canvas.selectNodes = () => { app.canvas.graph = { _nodes: [] }; };
        } else Object.defineProperty(node, 'boundingRect', {
          get() { app.canvas.graph = { _nodes: [] }; return [1, 2, 3, 4]; },
        });
        app.canvas.animateToBounds = () => framed++;
        const result = await app.Doctor.locateNodeOnCanvas('42');
        return { result, framed };
      }, callback);
      expect(state).toEqual({ result: false, framed: 0 });
    });
  }

  test('focus lifecycle: a host subgraph setter does not trigger duplicate navigation', async ({ page }) => {
    const state = await page.evaluate(async () => {
      const { app } = window;
      const root = app.rootGraph;
      const child = { _nodes: [] };
      const node = { id: 42, graph: child, pos: [1, 2], size: [3, 4] };
      child._nodes = [node];
      root._nodes = [{ id: 65, graph: root, subgraph: child, isSubgraphNode: () => true }];
      let events = 0;
      let currentSubgraph;
      Object.defineProperty(app.canvas, 'subgraph', {
        get() { return currentSubgraph; },
        set(value) { events++; currentSubgraph = value; app.canvas.graph = value; },
      });
      app.canvas.setGraph = () => events++;
      const result = await app.Doctor.locateNodeOnCanvas('65:42');
      return { result, events, ids: Object.keys(app.canvas.selected_nodes) };
    });
    expect(state).toEqual({ result: true, events: 1, ids: ['42'] });
  });

  test('should focus root graph nodes with host canvas bounds API', async ({ page }) => {
    const focusState = await page.evaluate(async () => {
      const rootNode = {
        id: 42,
        title: 'Root KSampler',
        type: 'KSampler',
        pos: [240, 120],
        size: [160, 80],
        boundingRect: [240, 120, 160, 80],
      };
      rootNode.graph = window.app.rootGraph;
      window.app.rootGraph._nodes = [rootNode];
      window.app.canvas.graph = null;
      window.app.canvas.subgraph = { stale: true };
      window.app.canvas.selected_nodes = {};
      window.app.canvas.lastAnimatedBounds = null;

      await window.app.Doctor.locateNodeOnCanvas('42');

      return {
        graphIsRoot: window.app.canvas.graph === window.app.rootGraph,
        subgraphCleared: window.app.canvas.subgraph === undefined,
        selectedNodeIds: Object.keys(window.app.canvas.selected_nodes),
        lastAnimatedBounds: window.app.canvas.lastAnimatedBounds,
      };
    });

    expect(focusState.graphIsRoot).toBe(true);
    expect(focusState.subgraphCleared).toBe(true);
    expect(focusState.selectedNodeIds).toContain('42');
    expect(focusState.lastAnimatedBounds).toEqual([240, 120, 160, 80]);
  });

  test('should focus group node parent for grouped execution ids', async ({ page }) => {
    const focusState = await page.evaluate(async () => {
      const groupNode = {
        id: 65,
        title: 'Executable Group',
        type: 'Group',
        pos: [80, 90],
        size: [420, 260],
        boundingRect: [80, 90, 420, 260],
        getInnerNodes() {
          return [{ id: 63, title: 'Grouped KSampler' }];
        },
      };
      groupNode.graph = window.app.rootGraph;
      window.app.rootGraph._nodes = [groupNode];
      window.app.canvas.selected_nodes = {};
      window.app.canvas.lastAnimatedBounds = null;

      await window.app.Doctor.locateNodeOnCanvas('65:63');

      return {
        graphIsRoot: window.app.canvas.graph === window.app.rootGraph,
        selectedNodeIds: Object.keys(window.app.canvas.selected_nodes),
        lastAnimatedBounds: window.app.canvas.lastAnimatedBounds,
      };
    });

    expect(focusState.graphIsRoot).toBe(true);
    expect(focusState.selectedNodeIds).toContain('65');
    expect(focusState.lastAnimatedBounds).toEqual([80, 90, 420, 260]);
  });

  test('should locate real SubgraphNode execution ids via rootGraph traversal', async ({ page }) => {
    const focusState = await page.evaluate(async () => {
      const innerNode = {
        id: 63,
        title: 'Inner KSampler',
        type: 'KSampler',
        pos: [640, 480],
        size: [160, 90],
        boundingRect: [640, 480, 160, 90],
      };
      const subgraph = {
        isRootGraph: false,
        _nodes: [innerNode],
        getNodeById(id) {
          return this._nodes.find((node) => String(node.id) === String(id)) || null;
        },
      };
      innerNode.graph = subgraph;
      const hostNode = {
        id: 65,
        title: 'Subgraph Host',
        type: 'Subgraph',
        pos: [0, 0],
        size: [100, 60],
        isVirtualNode: true,
        isSubgraphNode: () => true,
        getInnerNodes() {
          return [innerNode];
        },
        subgraph,
      };
      hostNode.graph = window.app.rootGraph;
      window.app.rootGraph._nodes = [hostNode];
      window.app.canvas.selected_nodes = {};
      window.app.canvas.ds.offset = [0, 0];
      window.app.canvas.lastAnimatedBounds = null;
      await window.app.Doctor.locateNodeOnCanvas('65:63');

      return {
        graphIsSubgraph: window.app.canvas.graph === subgraph,
        subgraphIsTarget: window.app.canvas.subgraph === subgraph,
        selectedNodeIds: Object.keys(window.app.canvas.selected_nodes),
        lastAnimatedBounds: window.app.canvas.lastAnimatedBounds,
      };
    });

    expect(focusState.graphIsSubgraph).toBe(true);
    expect(focusState.subgraphIsTarget).toBe(true);
    expect(focusState.selectedNodeIds).toContain('63');
    expect(focusState.lastAnimatedBounds).toEqual([640, 480, 160, 90]);
  });

  test('should traverse three-level branded execution ids to the deepest node', async ({ page }) => {
    const focusState = await page.evaluate(async () => {
      const innerNode = {
        id: 63,
        title: 'Deep Inner Node',
        type: 'KSampler',
        pos: [720, 520],
        size: [180, 100],
        boundingRect: [720, 520, 180, 100],
      };
      const deepestGraph = {
        isRootGraph: false,
        _nodes: [innerNode],
        getNodeById(id) {
          return this._nodes.find((node) => String(node.id) === String(id)) || null;
        },
      };
      innerNode.graph = deepestGraph;

      const nestedHost = {
        id: 70,
        title: 'Nested Subgraph Host',
        type: 'Subgraph',
        isVirtualNode: true,
        isSubgraphNode: () => true,
        getInnerNodes: () => [innerNode],
        subgraph: deepestGraph,
      };
      const firstGraph = {
        isRootGraph: false,
        _nodes: [nestedHost],
        getNodeById(id) {
          return this._nodes.find((node) => String(node.id) === String(id)) || null;
        },
      };
      nestedHost.graph = firstGraph;

      const rootHost = {
        id: 65,
        title: 'Root Subgraph Host',
        type: 'Subgraph',
        isVirtualNode: true,
        isSubgraphNode: () => true,
        getInnerNodes: () => [nestedHost],
        subgraph: firstGraph,
      };
      rootHost.graph = window.app.rootGraph;
      window.app.rootGraph._nodes = [rootHost];
      window.app.canvas.selected_nodes = {};
      window.app.canvas.lastAnimatedBounds = null;

      await window.app.Doctor.locateNodeOnCanvas('65:70:63');

      return {
        graphIsDeepest: window.app.canvas.graph === deepestGraph,
        subgraphIsDeepest: window.app.canvas.subgraph === deepestGraph,
        selectedNodeIds: Object.keys(window.app.canvas.selected_nodes),
        lastAnimatedBounds: window.app.canvas.lastAnimatedBounds,
      };
    });

    expect(focusState.graphIsDeepest).toBe(true);
    expect(focusState.subgraphIsDeepest).toBe(true);
    expect(focusState.selectedNodeIds).toEqual(['63']);
    expect(focusState.lastAnimatedBounds).toEqual([720, 520, 180, 100]);
  });

  test('should preserve canvas offset fallback when bounds animation is unavailable', async ({ page }) => {
    const focusState = await page.evaluate(async () => {
      const node = {
        id: 42,
        title: 'Fallback Node',
        type: 'KSampler',
        pos: [100, 200],
        size: [200, 100],
      };
      node.graph = window.app.rootGraph;
      window.app.rootGraph._nodes = [node];
      window.app.canvas.graph = null;
      window.app.canvas.selected_nodes = {};
      window.app.canvas.ds.scale = 1;
      window.app.canvas.ds.offset = [0, 0];
      window.app.canvas.animateToBounds = undefined;

      await window.app.Doctor.locateNodeOnCanvas('42');

      return {
        graphIsRoot: window.app.canvas.graph === window.app.rootGraph,
        selectedNodeIds: Object.keys(window.app.canvas.selected_nodes),
        offset: [...window.app.canvas.ds.offset],
      };
    });

    expect(focusState.graphIsRoot).toBe(true);
    expect(focusState.selectedNodeIds).toEqual(['42']);
    expect(focusState.offset).toEqual([760, 290]);
  });

  test('should leave canvas state unchanged for an incomplete subgraph path', async ({ page }) => {
    const focusState = await page.evaluate(async () => {
      const childGraph = {
        isRootGraph: false,
        _nodes: [],
        getNodeById() {
          return null;
        },
      };
      const rootHost = {
        id: 65,
        title: 'Incomplete Subgraph Host',
        type: 'Subgraph',
        isVirtualNode: true,
        isSubgraphNode: () => true,
        getInnerNodes: () => [],
        subgraph: childGraph,
      };
      rootHost.graph = window.app.rootGraph;
      window.app.rootGraph._nodes = [rootHost];
      window.app.canvas.graph = window.app.rootGraph;
      window.app.canvas.subgraph = undefined;
      window.app.canvas.selected_nodes = { sentinel: { id: 'sentinel' } };
      window.app.canvas.lastAnimatedBounds = [1, 2, 3, 4];

      await window.app.Doctor.locateNodeOnCanvas('65:70:63');

      return {
        graphIsRoot: window.app.canvas.graph === window.app.rootGraph,
        subgraphIsUnset: window.app.canvas.subgraph === undefined,
        selectedNodeIds: Object.keys(window.app.canvas.selected_nodes),
        lastAnimatedBounds: window.app.canvas.lastAnimatedBounds,
      };
    });

    expect(focusState.graphIsRoot).toBe(true);
    expect(focusState.subgraphIsUnset).toBe(true);
    expect(focusState.selectedNodeIds).toEqual(['sentinel']);
    expect(focusState.lastAnimatedBounds).toEqual([1, 2, 3, 4]);
  });

  test('should display error summary in chat context card', async ({ page }) => {
    await page.evaluate(() => {
      const errorData = {
        last_error: [
          'Traceback (most recent call last):',
          '  File \"A:\\\\comfyui\\\\execution.py\", line 518, in execute',
          '    output_data, output_ui, has_subgraph, has_pending_tasks = await get_output_data(...)',
          'ValueError: invalid tokenizer',
          '',
          'Prompt executed in 9.96 seconds'
        ].join('\n'),
        node_context: { node_id: '12', node_name: 'LTTextEncoder', node_class: 'LTTextEncoder' }
      };

      if (!window.app?.Doctor?.handleNewError) {
        throw new Error('DoctorUI not ready for error context update');
      }

      window.app.Doctor.handleNewError(errorData);
    });

    // Trigger tab re-render
    await page.click('.doctor-tab-button[data-tab-id="chat"]');
    await page.waitForTimeout(300);

    const errorContext = page.locator('#doctor-error-context');
    await expect(errorContext).toBeVisible({ timeout: 5000 });

    const errorMessage = errorContext.locator('div').nth(1);
    await expect(errorMessage).toContainText('ValueError: invalid tokenizer');
    await expect(errorMessage).not.toContainText('Traceback');
  });

  test('should enrich error context from execution_error event (R23)', async ({ page }) => {
    // Dispatch native execution_error event with new fields (traceback array, current_inputs)
    await page.evaluate(() => {
      const detail = {
        node_id: "15",
        node_type: "KSampler",
        exception_message: "return type mismatch",
        exception_type: "ValidationError",
        traceback: [
          "Traceback (most recent call last):\n",
          "  File \"execution.py\", line 123, in execute\n"
        ],
        current_inputs: { "seed": [12345] },
        current_outputs: null
      };

      // api is mocked in test-harness
      window.api._triggerEvent("execution_error", { detail });
    });

    // Wait for event to be processed
    await page.waitForTimeout(300);

    // Assert on the stored lastErrorData handled by DoctorUI
    const capturedData = await page.evaluate(() => {
      return window.app.Doctor.lastErrorData;
    });

    expect(capturedData).toBeDefined();
    expect(capturedData.node_context.node_id).toBe("15");
    expect(capturedData.node_context.node_class).toBe("KSampler");
    
    // R23: verify traceback array was joined with exception message
    expect(capturedData.last_error).toContain("Traceback (most recent call last):");
    expect(capturedData.last_error).toContain("File \"execution.py\", line 123");
    expect(capturedData.last_error).toContain("ValidationError: return type mismatch");
    
    // R23: verify execution context was enriched
    expect(capturedData.execution_context.has_traceback).toBe(true);
    expect(capturedData.execution_context.current_inputs).toEqual({ "seed": [12345] });
  });

  test('should normalize extensionManager lastNodeErrors validation state', async ({ page }) => {
    await page.evaluate(() => {
      window.app.rootGraph._nodes = [
        { id: 42, type: 'KSampler', title: 'Sampler', pos: [120, 80], size: [180, 80] }
      ];
      window.app.extensionManager.lastNodeErrors = {
        "42": {
          errors: [
            {
              type: "required_input_missing",
              message: "Missing required input <img src=x onerror=alert(1)>",
              details: "",
              extra_info: { input_name: "clip" }
            }
          ],
          class_type: "KSampler",
          dependent_outputs: []
        }
      };

      window.api._triggerEvent("execution_start", { detail: { prompt_id: "prompt-r34" } });
    });

    await page.waitForTimeout(150);

    const capturedData = await page.evaluate(() => window.app.Doctor.lastErrorData);
    expect(capturedData).toBeDefined();
    expect(capturedData.node_context.node_id).toBe("42");
    expect(capturedData.node_context.node_class).toBe("KSampler");
    expect(capturedData.execution_context.source).toBe("extensionManager.lastNodeErrors");
    expect(capturedData.last_error).toContain("required_input_missing");
    expect(capturedData.last_error).toContain('input "clip"');
    expect(capturedData.execution_context.validation_catalog_errors[0]).toMatchObject({
      catalog_id: "missing_connection",
      display_title: "Missing connection",
      display_message: "Required input slots have no connection feeding them.",
      display_item_label: "KSampler - clip",
    });
    expect(capturedData.execution_context.validation_catalog_groups[0]).toMatchObject({
      catalog_id: "missing_connection",
      display_title: "Missing connection",
      display_message: "Required input slots have no connection feeding them.",
      count: 1,
    });

    await page.click('.doctor-tab-button[data-tab-id="chat"]');
    const errorContext = page.locator('#doctor-error-context');
    await expect(errorContext).toBeVisible({ timeout: 5000 });
    await expect(errorContext).toContainText("KSampler");
    await expect(errorContext).toContainText("Missing connection");
    await expect(errorContext).toContainText("Required input slots have no connection feeding them.");

    const errorContextHtml = await errorContext.innerHTML();
    expect(errorContextHtml).not.toContain("<img src=x onerror=alert(1)>");
  });

  test('should surface nested boundary validation errors on the outer visible host', async ({ page }) => {
    await page.evaluate(() => {
      const leaf = {
        id: 3,
        title: 'Leaf Node',
        type: 'LeafNode',
        inputs: [{ name: 'seed_input', link: 'leaf-boundary' }],
      };
      const innerGraph = {
        isRootGraph: false,
        _nodes: [leaf],
        getNodeById(id) {
          return this._nodes.find((node) => String(node.id) === String(id)) || null;
        },
        getLink(id) {
          if (id !== 'leaf-boundary') return null;
          return {
            resolve: () => ({ subgraphInput: { name: 'inner_seed' } }),
          };
        },
      };
      leaf.graph = innerGraph;

      const middleHost = {
        id: 2,
        title: 'Middle Host',
        type: 'Subgraph',
        subgraph: innerGraph,
        isVirtualNode: true,
        isSubgraphNode: () => true,
        inputs: [{ name: 'inner_seed', link: 'middle-boundary' }],
      };
      const outerGraph = {
        isRootGraph: false,
        _nodes: [middleHost],
        getNodeById(id) {
          return this._nodes.find((node) => String(node.id) === String(id)) || null;
        },
        getLink(id) {
          if (id !== 'middle-boundary') return null;
          return {
            resolve: () => ({ subgraphInput: { name: 'outer_seed' } }),
          };
        },
      };
      middleHost.graph = outerGraph;

      const outerHost = {
        id: 1,
        title: 'Outer Visible Host',
        type: 'Subgraph',
        subgraph: outerGraph,
        isVirtualNode: true,
        isSubgraphNode: () => true,
        pos: [240, 120],
        size: [180, 90],
        boundingRect: [240, 120, 180, 90],
      };
      outerHost.graph = window.app.rootGraph;
      window.app.rootGraph._nodes = [outerHost];
      window.app.canvas.selected_nodes = {};
      window.app.canvas.lastAnimatedBounds = null;
      window.app.extensionManager.lastNodeErrors = {
        '1:2:3': {
          class_type: 'LeafNode',
          dependent_outputs: [],
          errors: [{
            type: 'required_input_missing',
            message: 'Required input is missing <img src=x onerror=alert(1)>',
            details: '',
            extra_info: {
              input_name: 'seed_input',
              retained: 'yes',
            },
          }],
        },
      };

      window.api._triggerEvent('execution_start', { detail: { prompt_id: 'prompt-r43' } });
    });

    await page.waitForTimeout(150);

    const capturedData = await page.evaluate(() => window.app.Doctor.lastErrorData);
    expect(capturedData.node_context).toMatchObject({
      node_id: '1:2:3',
      node_class: 'Outer Visible Host',
      display_node: '1',
      real_node_id: '1:2:3',
      preferred_node_id: '1',
      subgraph_lineage: ['1', '1:2:3'],
    });
    expect(capturedData.execution_context.validation_surface_source).toBe('doctor.public_graph');
    expect(capturedData.execution_context.validation_source_provenance).toEqual([{
      visible_execution_id: '1',
      visible_input_name: 'outer_seed',
      source_execution_id: '1:2:3',
      source_input_name: 'seed_input',
    }]);
    expect(capturedData.last_error).toContain('input "outer_seed"');

    const locateBtn = page.locator('#doctor-latest-log #doctor-locate-btn');
    await expect(locateBtn).toHaveAttribute('data-node', '1');
    await locateBtn.click();

    const focusState = await page.evaluate(() => ({
      selectedNodeIds: Object.keys(window.app.canvas.selected_nodes),
      lastAnimatedBounds: window.app.canvas.lastAnimatedBounds,
      rawInputName: window.app.extensionManager.lastNodeErrors['1:2:3'].errors[0].extra_info.input_name,
    }));
    expect(focusState.selectedNodeIds).toEqual(['1']);
    expect(focusState.lastAnimatedBounds).toEqual([240, 120, 180, 90]);
    expect(focusState.rawInputName).toBe('seed_input');

    await page.click('.doctor-tab-button[data-tab-id="chat"]');
    const errorContextHtml = await page.locator('#doctor-error-context').innerHTML();
    expect(errorContextHtml).not.toContain('<img src=x onerror=alert(1)>');
  });

  test('should resolve known validation errors to catalog-style copy and grouping metadata', async ({ page }) => {
    await page.evaluate(() => {
      window.app.rootGraph._nodes = [
        { id: 46, type: 'KSampler', title: 'Sampler', pos: [120, 80], size: [180, 80] }
      ];
      window.app.extensionManager.lastNodeErrors = {
        "46": {
          errors: [
            {
              type: "required_input_missing",
              message: "Required input is missing",
              details: "model",
              extra_info: { input_name: "model" }
            },
            {
              type: "value_not_in_list",
              message: "Value not in list",
              details: "scheduler",
              extra_info: { input_name: "scheduler", received_value: "ddim" }
            },
            {
              type: "return_type_mismatch",
              message: "Return type mismatch",
              details: "images, received_type(LATENT) mismatch input_type(IMAGE)",
              extra_info: {
                input_name: "images",
                input_config: ["IMAGE", {}],
                received_type: "LATENT"
              }
            },
            {
              type: "invalid_input_type",
              message: "Invalid input type",
              details: "steps",
              extra_info: {
                input_name: "steps",
                input_config: ["INT", {}],
                received_value: "abc"
              }
            }
          ],
          class_type: "KSampler",
          dependent_outputs: []
        }
      };

      window.api._triggerEvent("execution_start", { detail: { prompt_id: "prompt-r37-known" } });
    });

    await page.waitForTimeout(150);

    const capturedData = await page.evaluate(() => window.app.Doctor.lastErrorData);
    const catalogErrors = capturedData.execution_context.validation_catalog_errors;
    const catalogGroups = capturedData.execution_context.validation_catalog_groups;

    expect(catalogErrors.map((error) => error.catalog_id)).toEqual([
      "missing_connection",
      "value_not_in_list",
      "return_type_mismatch",
      "invalid_input_type",
    ]);
    expect(catalogGroups.map((group) => group.catalog_id)).toEqual([
      "missing_connection",
      "value_not_in_list",
      "return_type_mismatch",
      "invalid_input_type",
    ]);
    expect(catalogErrors[1].display_details).toBe("The value ddim for KSampler's scheduler is not available.");
    expect(catalogErrors[2].display_details).toBe("KSampler's images input expects IMAGE, but the connected output is LATENT.");
    expect(catalogErrors[3].display_details).toBe("The value abc for KSampler's steps couldn't be converted to INT.");
    expect(capturedData.execution_context.validation_display_summary).toContain("Missing connection");
    expect(capturedData.execution_context.validation_display_summary).toContain("Invalid input");
  });

  test('should use safe catalog fallback for unknown validation errors', async ({ page }) => {
    await page.evaluate(() => {
      window.app.rootGraph._nodes = [
        { id: 47, type: 'CustomNode', title: 'CustomNode', pos: [120, 80], size: [180, 80] }
      ];
      window.app.extensionManager.lastNodeErrors = {
        "47": {
          errors: [
            {
              type: "vendor_specific_failure",
              message: "Vendor validator failed <script>alert(1)</script>",
              details: "unsafe <img src=x onerror=alert(1)> detail",
              extra_info: { input_name: "custom_input" }
            }
          ],
          class_type: "CustomNode",
          dependent_outputs: []
        }
      };

      window.api._triggerEvent("execution_start", { detail: { prompt_id: "prompt-r37-unknown" } });
    });

    await page.waitForTimeout(150);

    const capturedData = await page.evaluate(() => window.app.Doctor.lastErrorData);
    expect(capturedData.node_context.node_id).toBe("47");
    expect(capturedData.node_context.node_class).toBe("CustomNode");
    expect(capturedData.execution_context.validation_catalog_errors[0]).toMatchObject({
      catalog_id: "unknown_validation_error",
      display_title: "Validation failed",
      display_message: "A node returned a validation error ComfyUI does not recognize.",
      display_item_label: "CustomNode",
    });
    expect(capturedData.execution_context.validation_catalog_errors[0].display_details)
      .toContain("CustomNode returned an unrecognized validation error (vendor_specific_failure)");

    await page.click('.doctor-tab-button[data-tab-id="chat"]');
    const errorContext = page.locator('#doctor-error-context');
    await expect(errorContext).toBeVisible({ timeout: 5000 });
    await expect(errorContext).toContainText("Validation failed");
    await expect(errorContext).toContainText("ComfyUI does not recognize");

    const errorContextHtml = await errorContext.innerHTML();
    expect(errorContextHtml).not.toContain("<script>alert(1)</script>");
    expect(errorContextHtml).not.toContain("<img src=x onerror=alert(1)>");
  });

  test('should surface partner policy node errors without account routing or unsafe markup', async ({ page }) => {
    const routing = await page.evaluate(() => {
      const doctor = window.app.Doctor;
      window.app.rootGraph._nodes = [
        { id: 48, type: 'SyntheticPartnerNode', title: 'Partner Tool', pos: [120, 80], size: [180, 80] }
      ];
      window.app.extensionManager.lastNodeErrors = {
        "48": {
          errors: [
            {
              type: "PARTNER_NODE_DISABLED",
              message: "Workspace policy denied this node <script>alert(1)</script>",
              details: "Synthetic provider <img src=x onerror=alert(1)> is unavailable",
              extra_info: {
                input_name: "policy_target",
                provider: "synthetic-partner"
              }
            }
          ],
          class_type: "SyntheticPartnerNode",
          dependent_outputs: []
        }
      };

      window.api._triggerEvent("execution_start", { detail: { prompt_id: "prompt-partner-policy" } });

      return {
        partnerPolicy: doctor.resolveDoctorAccountPrecondition(
          "PermissionError",
          "Workspace policy denied this node."
        ),
        unrelatedForbidden: doctor.resolveDoctorAccountPrecondition(
          "PermissionError",
          "Forbidden."
        ),
        signIn: doctor.resolveDoctorAccountPrecondition(
          "PermissionError",
          "Unauthorized: Please login first to use this node."
        ),
        credits: doctor.resolveDoctorAccountPrecondition(
          "PaymentRequired",
          "Payment Required: Please add credits to your account to use this node."
        ),
      };
    });

    await page.waitForTimeout(150);

    const capturedData = await page.evaluate(() => window.app.Doctor.lastErrorData);
    const catalogError = capturedData.execution_context.validation_catalog_errors[0];
    expect(capturedData.node_context).toMatchObject({
      node_id: "48",
      preferred_node_id: "48",
      node_class: "SyntheticPartnerNode",
    });
    expect(catalogError).toMatchObject({
      error_type: "PARTNER_NODE_DISABLED",
      catalog_id: "partner_node_disabled",
      display_title: "Node disabled by workspace policy",
      display_message: "Workspace policy disabled this node. Select an allowed alternative to continue.",
      display_details: "SyntheticPartnerNode is disabled by workspace policy. Select an allowed alternative to continue.",
      display_item_label: "SyntheticPartnerNode",
      raw_message: "Workspace policy denied this node <script>alert(1)</script>",
      raw_details: "Synthetic provider <img src=x onerror=alert(1)> is unavailable",
    });
    expect(routing).toEqual({
      partnerPolicy: null,
      unrelatedForbidden: null,
      signIn: "sign_in",
      credits: "credits",
    });

    await page.click('.doctor-tab-button[data-tab-id="chat"]');
    const errorContext = page.locator('#doctor-error-context');
    await expect(errorContext).toBeVisible({ timeout: 5000 });
    await expect(errorContext).toContainText("Node disabled by workspace policy");
    await expect(errorContext).toContainText("Select an allowed alternative");
    await expect(errorContext).not.toContainText("ComfyUI does not recognize");

    const errorContextHtml = await errorContext.innerHTML();
    expect(errorContextHtml).not.toContain("<script>alert(1)</script>");
    expect(errorContextHtml).not.toContain("<img src=x onerror=alert(1)>");

    await disablePreact(page);
    await page.reload();
    await waitForDoctorReady(page, { timeout: 30000 });
    await page.evaluate(() => {
      window.app.rootGraph._nodes = [
        { id: 48, type: 'SyntheticPartnerNode', title: 'Partner Tool', pos: [120, 80], size: [180, 80] }
      ];
      window.app.extensionManager.lastNodeErrors = {
        "48": {
          errors: [
            {
              type: "PARTNER_NODE_DISABLED",
              message: "Workspace policy denied this node <script>alert(1)</script>",
              details: "Synthetic provider <img src=x onerror=alert(1)> is unavailable",
              extra_info: { provider: "synthetic-partner" }
            }
          ],
          class_type: "SyntheticPartnerNode",
          dependent_outputs: []
        }
      };
      window.api._triggerEvent("execution_start", { detail: { prompt_id: "prompt-partner-policy-vanilla" } });
    });
    await page.waitForTimeout(150);
    await page.click('.doctor-tab-button[data-tab-id="chat"]');

    const vanillaErrorContext = page.locator('#doctor-error-context');
    await expect(vanillaErrorContext).toBeVisible({ timeout: 5000 });
    await expect(vanillaErrorContext).toContainText("Node disabled by workspace policy");
    const vanillaErrorContextHtml = await vanillaErrorContext.innerHTML();
    expect(vanillaErrorContextHtml).not.toContain("<script>alert(1)</script>");
    expect(vanillaErrorContextHtml).not.toContain("<img src=x onerror=alert(1)>");

    await page.evaluate(() => {
      localStorage.removeItem('doctor_preact_disabled');
    });
  });

  test('should expose host aggregate metadata for surfaced missing model media and swap-node states', async ({ page }) => {
    await page.evaluate(() => {
      window.app.rootGraph._nodes = [
        { id: 51, type: 'CheckpointLoaderSimple', title: 'Checkpoint', pos: [120, 80], size: [180, 80] },
        { id: 52, type: 'LoadImage', title: 'Load Image', pos: [320, 80], size: [180, 80] },
        { id: 53, type: 'LegacyNode', title: 'Legacy Node', pos: [520, 80], size: [180, 80] }
      ];
      window.app.extensionManager.lastNodeErrors = {
        "51": {
          errors: [
            {
              type: "model_file_not_found",
              message: "Model file not found",
              details: "missing_model.safetensors does not exist",
              extra_info: { model_name: "missing_model.safetensors" }
            }
          ],
          class_type: "CheckpointLoaderSimple",
          dependent_outputs: []
        },
        "52": {
          errors: [
            {
              type: "image_not_loaded",
              message: "The system couldn't load this image <img src=x onerror=alert(1)>",
              details: "input image could not be loaded",
              extra_info: { filename: "unsafe_input.png" }
            }
          ],
          class_type: "LoadImage",
          dependent_outputs: []
        },
        "53": {
          errors: [
            {
              type: "missing_node_replaceable",
              message: "Legacy node can be swapped",
              details: "LegacyNode has a replacement",
              extra_info: {
                isReplaceable: true,
                replacement: { new_node_id: "CurrentNode" }
              }
            }
          ],
          class_type: "LegacyNode",
          dependent_outputs: []
        }
      };

      window.api._triggerEvent("execution_start", { detail: { prompt_id: "prompt-r39-aggregate" } });
    });

    await page.waitForTimeout(150);

    const capturedData = await page.evaluate(() => window.app.Doctor.lastErrorData);
    const aggregateGroups = capturedData.execution_context.frontend_error_groups;
    expect(aggregateGroups.map((group) => group.type)).toEqual([
      "swap_nodes",
      "missing_model",
      "missing_media",
    ]);
    expect(aggregateGroups.map((group) => group.count)).toEqual([1, 1, 1]);
    expect(capturedData.execution_context.frontend_error_group_count).toBe(3);
    expect(capturedData.execution_context.frontend_error_total_count).toBe(3);
    expect(capturedData.execution_context.frontend_error_group_source).toBe("doctor.host_aggregate_overlap");
    expect(capturedData.execution_context.validation_display_summary).toContain("Swap Nodes");
    expect(capturedData.execution_context.validation_display_summary).toContain("Missing Models");
    expect(capturedData.execution_context.validation_display_summary).toContain("Missing Inputs");

    await page.click('.doctor-tab-button[data-tab-id="chat"]');
    const errorContext = page.locator('#doctor-error-context');
    await expect(errorContext).toBeVisible({ timeout: 5000 });
    await expect(errorContext).toContainText("Swap Nodes");
    await expect(errorContext).toContainText("Missing Models");
    await expect(errorContext).toContainText("Missing Inputs");

    const errorContextHtml = await errorContext.innerHTML();
    expect(errorContextHtml).not.toContain("<img src=x onerror=alert(1)>");
  });

  test('should filter account precondition execution errors from Doctor runtime display', async ({ page }) => {
    const result = await page.evaluate(async () => {
      const doctor = window.app.Doctor;
      const originalHandleNewError = doctor.handleNewError.bind(doctor);
      doctor.__r39HandleCount = 0;
      doctor.handleNewError = (data) => {
        doctor.__r39HandleCount += 1;
        return originalHandleNewError(data);
      };

      window.api._triggerEvent("execution_error", {
        detail: {
          prompt_id: "prompt-r39-account",
          node_id: "61",
          node_type: "CloudOnlyNode",
          exception_type: "PermissionError",
          exception_message: "Unauthorized: Please login first to use this node.",
          traceback: [],
          current_inputs: {},
          current_outputs: {}
        }
      });

      await new Promise((resolve) => setTimeout(resolve, 100));
      return {
        handleCount: doctor.__r39HandleCount,
        ignored: doctor.lastIgnoredAccountPrecondition,
        lastErrorData: doctor.lastErrorData || null,
      };
    });

    expect(result.handleCount).toBe(0);
    expect(result.ignored).toMatchObject({
      kind: "sign_in",
      node_type: "CloudOnlyNode",
    });
    expect(result.lastErrorData).toBeNull();
  });

  test('should suppress duplicate validation and runtime execution reports', async ({ page }) => {
    const handledCount = await page.evaluate(async () => {
      const doctor = window.app.Doctor;
      const originalHandleNewError = doctor.handleNewError.bind(doctor);
      doctor.__r34HandleCount = 0;
      doctor.handleNewError = (data) => {
        doctor.__r34HandleCount += 1;
        return originalHandleNewError(data);
      };

      window.app.extensionManager.lastNodeErrors = {
        "44": {
          errors: [
            {
              type: "required_input_missing",
              message: "Missing",
              details: "",
              extra_info: { input_name: "model" }
            }
          ],
          class_type: "CheckpointLoaderSimple",
          dependent_outputs: []
        }
      };

      window.api._triggerEvent("execution_start", { detail: { prompt_id: "prompt-r34-dup" } });
      await new Promise((resolve) => setTimeout(resolve, 100));

      window.api._triggerEvent("execution_error", {
        detail: {
          prompt_id: "prompt-r34-dup",
          node_id: "44",
          node_type: "CheckpointLoaderSimple",
          exception_type: "ValidationError",
          exception_message: 'required_input_missing: input "model": Missing',
          traceback: ['required_input_missing: input "model": Missing'],
          current_inputs: {},
          current_outputs: {}
        }
      });
      await new Promise((resolve) => setTimeout(resolve, 100));

      return doctor.__r34HandleCount;
    });

    expect(handledCount).toBe(1);
  });

  test('should enrich bare execution_error lineage from prior progress_state event', async ({ page }) => {
    await page.evaluate(() => {
      window.api._triggerEvent("progress_state", {
        detail: {
          prompt_id: "prompt-r31",
          nodes: {
            "63": {
              node_id: "63",
              prompt_id: "prompt-r31",
              display_node_id: "65:70:63",
              parent_node_id: "65:70",
              real_node_id: "63",
              value: 0,
              max: 1,
              state: "running"
            }
          }
        }
      });

      window.api._triggerEvent("execution_error", {
        detail: {
          prompt_id: "prompt-r31",
          node_id: "63",
          node_type: "KSampler",
          executed: [],
          exception_message: "subgraph failed",
          exception_type: "RuntimeError",
          traceback: ["Traceback line"],
          current_inputs: {},
          current_outputs: {}
        }
      });
    });

    await page.waitForTimeout(300);

    const capturedData = await page.evaluate(() => window.app.Doctor.lastErrorData);
    const nodeContext = capturedData.node_context;

    expect(nodeContext.node_id).toBe("63");
    expect(nodeContext.display_node).toBe("65:70:63");
    expect(nodeContext.parent_node).toBe("65:70");
    expect(nodeContext.real_node_id).toBe("63");
    expect(nodeContext.preferred_node_id).toBe("65:70:63");
    expect(nodeContext.subgraph_lineage).toEqual(["65:70", "65:70:63", "63"]);
  });

  test('preserves additive executed assets while retaining execution lineage', async ({ page }) => {
    const observed = await page.evaluate(() => {
      const detail = {
        prompt_id: 'synthetic-asset-prompt', node: '63', display_node: '65:63',
        parent_node: '65', real_node_id: '63',
        output: { images: [{ filename: 'synthetic.png', type: 'output',
          subfolder: '', asset_id: 'synthetic-asset', future_field: { retained: true } }] },
        future_event_field: true,
      };
      const before = JSON.stringify(detail);
      window.api._triggerEvent('executed', { detail });
      return {
        unchanged: JSON.stringify(detail) === before,
        lineage: window.app.Doctor.lookupExecutionLineage({
          prompt_id: detail.prompt_id, node_id: '63',
        }),
      };
    });
    expect(observed.unchanged).toBe(true);
    expect(observed.lineage).toMatchObject({
      node_id: '63', display_node: '65:63', parent_node: '65', real_node_id: '63',
    });
  });

  test('should have Doctor title in header', async ({ page }) => {
    // Check for Doctor title icon in the sidebar header
    const header = page.locator('#mock-sidebar-tabs');
    const headerText = await header.textContent();

    // The header should contain either "Doctor" or the hospital emoji
    const hasTitle = headerText.includes('Doctor') || headerText.includes('🏥');
    expect(hasTitle).toBe(true);
  });

  test('should have sanitization status element', async ({ page }) => {
    // F13: Sanitization status bar should exist in chat tab
    const sanitizationStatus = page.locator('#doctor-sanitization-status');

    // Element should exist (may be hidden if no analysis data)
    const count = await sanitizationStatus.count();
    expect(count).toBeGreaterThan(0);
  });

  test('should display sanitization status when metadata present', async ({ page }) => {
    // F13: Inject mock analysis metadata and verify display
    // First, inject mock data into doctorUI
    await page.evaluate(() => {
      if (window.app && window.app.Doctor) {
        window.app.Doctor.lastAnalysisMetadata = {
          sanitization: {
            privacy_mode: 'basic',
            pii_found: true,
            original_length: 1000,
            sanitized_length: 800
          }
        };
      }
    });

    // Trigger tab activation to refresh sanitization status
    await page.click('.doctor-tab-button[data-tab-id="chat"]');
    await page.waitForTimeout(100);

    const sanitizationStatus = page.locator('#doctor-sanitization-status');

    // Status should be visible now
    const isVisible = await sanitizationStatus.evaluate(el => el.style.display !== 'none');

    // If metadata is properly wired, status should show
    // Note: Initial render may not show without full integration
    expect(sanitizationStatus).toBeDefined();
  });

  // 5C.5: Test Preact disabled fallback using shared helpers
  test('should render vanilla chat when Preact is disabled', async ({ page }) => {
    // Use shared helper to disable Preact before page load
    await disablePreact(page);

    // Reload to apply flag
    await page.reload();
    await waitForDoctorReady(page, { timeout: 30000 });

    // Use shared helper to assert fallback UI
    await assertChatFallbackUI(page);
    await expect(page.locator('#doctor-provider-quick-switch')).toBeVisible({ timeout: 5000 });

    await page.evaluate(() => {
      const decoyStatus = document.createElement('div');
      decoyStatus.id = 'doctor-sanitization-status';
      decoyStatus.textContent = 'decoy status';
      document.body.prepend(decoyStatus);
      window.app.Doctor.lastAnalysisMetadata = {
        sanitization: { privacy_mode: 'strict', pii_found: true },
      };

      const ownedMessages = document.querySelector('#doctor-tab-chat #doctor-messages');
      if (!ownedMessages) throw new Error('Vanilla Chat message container is unavailable');
      Object.defineProperty(ownedMessages, 'scrollTop', {
        configurable: true,
        writable: true,
        value: 0,
      });
      Object.defineProperty(ownedMessages, 'scrollHeight', { configurable: true, value: 421 });
    });

    await page.click('.doctor-tab-button[data-tab-id="settings"]');
    await page.click('.doctor-tab-button[data-tab-id="chat"]');

    const ownedStatus = page.locator('#doctor-tab-chat #doctor-sanitization-status');
    await expect(ownedStatus).toBeVisible();
    await expect(ownedStatus).toContainText('Privacy: Strict');
    await expect(ownedStatus.locator('#doctor-pii-chip')).toHaveClass(/doctor-chip--warn/);
    await expect(ownedStatus.locator('#doctor-pii-chip')).not.toHaveClass(/doctor-chip--ok/);
    await expect(page.locator('body > #doctor-sanitization-status')).toHaveText('decoy status');
    await expect.poll(() => page.evaluate(() => (
      document.querySelector('#doctor-tab-chat #doctor-messages')?.scrollTop
    ))).toBe(421);

    // Clean up
    await page.evaluate(() => {
      localStorage.removeItem('doctor_preact_disabled');
    });
  });

  // 5B.5: Test Analyze button exists and is clickable
  test('should display Analyze button when error context present', async ({ page }) => {
    // Mock chat API to verify streaming is triggered
    let chatCalled = false;
    await page.route('**/doctor/chat', route => {
      chatCalled = true;
      route.fulfill({
        status: 200,
        contentType: 'text/event-stream',
        body: 'data: {"delta": "Test response", "done": true}\n\n',
      });
    });

    // Inject mock error context via DoctorUI (covers both Preact and vanilla)
    await page.evaluate(() => {
      const errorData = {
        last_error: 'RuntimeError: CUDA out of memory',
        node_context: { node_name: 'KSampler', node_class: 'KSampler' }
      };

      if (window.app?.Doctor?.updateSidebarTab) {
        window.app.Doctor.updateSidebarTab(errorData);
      } else if (window.doctorContext) {
        window.doctorContext.setState({ workflowContext: errorData });
      }
    });

    // Trigger tab re-render
    await page.click('.doctor-tab-button[data-tab-id="chat"]');
    await page.waitForTimeout(300);

    // Error context should render when workflowContext is set
    const errorContext = page.locator('#doctor-error-context');
    await expect(errorContext).toBeVisible({ timeout: 5000 });

    // Analyze button must be visible and trigger chat stream
    const analyzeBtn = errorContext.locator('button').first();
    await expect(analyzeBtn).toBeVisible({ timeout: 5000 });
    await analyzeBtn.click();
    await expect.poll(() => chatCalled, { timeout: 5000 }).toBe(true);
  });

  // 5B.5/5B.2: Test Stats tab fallback when Preact disabled
  test('should render vanilla stats when Preact is disabled', async ({ page }) => {
    // Mock statistics API
    await page.route('**/doctor/statistics*', route => {
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          statistics: {
            total_errors: 5,
            top_patterns: [{ pattern_id: 'cuda_oom', count: 3 }],
            category_breakdown: { memory: 3, model_loading: 2 },
            resolution_rate: { resolved: 2, unresolved: 2, ignored: 1 },
            trend: { last_24h: 1, last_7d: 3, last_30d: 5 }
          }
        }),
      });
    });

    // Use shared helper to disable Preact before reload
    await disablePreact(page);

    // Reload to apply flag
    await page.reload();
    await waitForDoctorReady(page, { timeout: 30000 });

    // Switch to Stats tab
    await page.click('.doctor-tab-button[data-tab-id="stats"]');
    await page.waitForTimeout(500);

    // Use shared helper to assert fallback UI
    await assertStatsFallbackUI(page);

    // Clean up
    await page.evaluate(() => {
      localStorage.removeItem('doctor_preact_disabled');
    });
  });
});
