/**
 * Locate and Fix act only on the workflow an error came from.
 *
 * Two root graphs share the node id "5". The host stamps each prompt-scoped event with the id of the
 * workflow that queued it; Doctor must never resolve that node id against the other workflow, must never
 * send the workflow id to the chat provider, and must fall back to the node-class check when the host
 * (an older core, Desktop) does not report one.
 */

import { test, expect } from '@playwright/test';
import { waitForDoctorReady, clearStorage } from '../utils/helpers.js';

const WF_A = '11111111-1111-4111-8111-111111111111';
const WF_B = '22222222-2222-4222-8222-222222222222';
const NOTE_PREFIX = '[Doctor: this error was raised by a workflow other than the one open now';

function fixBlock(fixes) {
  return '```json\n' + JSON.stringify({ fixes }) + '\n```';
}

function sse(events) {
  return {
    status: 200,
    contentType: 'text/event-stream',
    body: events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(''),
  };
}

/** Load the harness; every chat request body is appended to `bodies`, and the reply proposes steps -> 10 on node 5. */
async function openHarness(page, bodies = [], reply = null) {
  await page.route('**/scripts/app.js', (route) => route.fulfill({
    status: 200, contentType: 'application/javascript', body: 'export const app = window.app;',
  }));
  await page.route('**/scripts/api.js', (route) => route.fulfill({
    status: 200, contentType: 'application/javascript', body: 'export const api = window.api;',
  }));
  await page.route('**/doctor/provider_defaults', (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify({}),
  }));
  await page.route('**/debugger/set_language', (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify({ success: true }),
  }));
  await page.route('**/debugger/last_analysis', (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify({}),
  }));
  await page.route('**/doctor/list_models', (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, models: [] }),
  }));
  const text = reply ?? ('Lower the steps:\n' + fixBlock([{ node_id: '5', widget: 'steps', to: 10 }]));
  await page.route('**/doctor/chat', (route) => {
    bodies.push(route.request().postDataJSON());
    return route.fulfill(sse([{ delta: text, done: false }, { done: true }]));
  });

  await page.goto('test-harness.html');
  await clearStorage(page);
  await waitForDoctorReady(page);
  await page.waitForFunction(() => Boolean(window.marked), null, { timeout: 15000 });
}

/** Two root graphs that both contain node "5"; `typeB` lets a test make B's node another class. */
async function installWorkflows(page, { typeB = 'KSampler' } = {}) {
  await page.evaluate(({ WF_A, WF_B, typeB }) => {
    const app = window.app;
    const make = (id, steps, type) => {
      const node = { id: 5, type, title: type, pos: [10, 20], size: [100, 60],
        widgets: [{ name: 'steps', type: 'number', value: steps }] };
      const graph = {
        id, isRootGraph: true, _nodes: [node], subgraphs: new Map(), extra: {},
        // The serialized graph deliberately carries no id: the tests look for the workflow id in requests.
        serialize() { return { nodes: this._nodes.map((n) => ({ id: n.id, type: n.type })), links: [] }; },
        getNodeById(candidate) { return this._nodes.find((n) => String(n.id) === String(candidate)) || null; },
      };
      node.graph = graph;
      return { graph, node };
    };
    const workflows = { a: make(WF_A, 20, 'KSampler'), b: make(WF_B, 30, typeB) };
    window.__wf = {
      ...workflows,
      open(which) {
        const graph = workflows[which].graph;
        app.graph = graph;
        app.rootGraph = graph;
        app.canvas.graph = graph;
        app.canvas.selected_nodes = {};
        app.canvas.lastAnimatedBounds = null;
      },
      steps: () => ({ a: workflows.a.node.widgets[0].value, b: workflows.b.node.widgets[0].value }),
    };
    window.__wf.open('a');
  }, { WF_A, WF_B, typeB });
}

/** An execution_error shaped like the host's WebSocket message; `workflowId` null mimics a core that sends none. */
async function raiseError(page, { promptId, workflowId, message, nodeType = 'KSampler' }) {
  await page.evaluate(({ promptId, workflowId, message, nodeType }) => {
    const detail = {
      prompt_id: promptId,
      node_id: '5',
      node_type: nodeType,
      exception_type: 'RuntimeError',
      exception_message: message,
      traceback: ['Traceback (most recent call last):\n', `RuntimeError: ${message}\n`],
    };
    if (workflowId) detail.workflow_id = workflowId;
    window.api._triggerEvent('execution_error', { detail });
  }, { promptId, workflowId, message, nodeType });
  const marker = message.slice(0, 40);
  await expect.poll(() => page.evaluate(() => window.app.Doctor.lastErrorData?.last_error || '')).toContain(marker);
}

async function ask(page, text) {
  await page.fill('#doctor-input', text);
  await page.click('#doctor-send-btn');
}

const fixButtons = (page) => page.locator('.doctor-chat-message.assistant .doctor-fix-btn');

test.describe('Workflow ownership of Locate and Fix', () => {
  test('R88-T1: the event stores its workflow in a top-level field, not in node_context', async ({ page }) => {
    await openHarness(page);
    await installWorkflows(page);
    await raiseError(page, { promptId: 'p-own', workflowId: WF_A, message: 'ownership probe' });
    const stored = await page.evaluate(() => window.app.Doctor.lastErrorData);
    expect(stored.workflow_ownership).toEqual({ workflow_id: WF_A, prompt_id: 'p-own' });
    expect(JSON.stringify(stored.node_context)).not.toContain(WF_A);
  });

  test('R88-T1: a later event of the same prompt without workflow_id still resolves its workflow', async ({ page }) => {
    await openHarness(page);
    await installWorkflows(page);
    await page.evaluate(({ WF_A }) => {
      window.api._triggerEvent('execution_start', { detail: { prompt_id: 'p-map', workflow_id: WF_A } });
    }, { WF_A });
    await raiseError(page, { promptId: 'p-map', workflowId: null, message: 'map probe' });
    const stored = await page.evaluate(() => window.app.Doctor.lastErrorData);
    expect(stored.workflow_ownership).toEqual({ workflow_id: WF_A, prompt_id: 'p-map' });
  });

  test('R88-T3: Locate refuses another workflow\'s error, then locates once that workflow is open', async ({ page }) => {
    await openHarness(page);
    await installWorkflows(page);
    await raiseError(page, { promptId: 'p-a', workflowId: WF_A, message: 'locate probe' });
    await page.evaluate(() => window.__wf.open('b'));

    const locate = page.locator('#doctor-latest-log #doctor-locate-btn');
    const notice = page.locator('#doctor-latest-log #doctor-locate-notice');
    await expect(locate).toBeVisible({ timeout: 5000 });
    await locate.click();
    await expect(notice).toBeVisible();
    await expect(notice).toContainText('different workflow');
    expect(await page.evaluate(() => Object.keys(window.app.canvas.selected_nodes))).toEqual([]);
    expect(await page.evaluate(() => window.app.canvas.lastAnimatedBounds)).toBeNull();

    await page.evaluate(() => window.__wf.open('a'));
    await locate.click();
    await expect(notice).toBeHidden();
    await expect.poll(() => page.evaluate(() => Object.keys(window.app.canvas.selected_nodes))).toEqual(['5']);
    expect(await page.evaluate(() => window.app.canvas.selected_nodes['5'] === window.__wf.a.node)).toBe(true);
  });

  test('R88-T3: an error of the open workflow locates at once, with no notice', async ({ page }) => {
    await openHarness(page);
    await installWorkflows(page);
    await page.evaluate(() => window.__wf.open('b'));
    await raiseError(page, { promptId: 'p-b', workflowId: WF_B, message: 'same workflow probe' });
    const locate = page.locator('#doctor-latest-log #doctor-locate-btn');
    await locate.click();
    await expect.poll(() => page.evaluate(() => window.app.canvas.selected_nodes['5'] === window.__wf.b.node)).toBe(true);
    await expect(page.locator('#doctor-latest-log #doctor-locate-notice')).toBeHidden();
  });

  test('R88-T4: a Fix written for workflow A never changes workflow B, also when B opens after the reply', async ({ page }) => {
    await openHarness(page);
    await installWorkflows(page);
    await raiseError(page, { promptId: 'p-a', workflowId: WF_A, message: 'fix probe a' });
    await ask(page, 'how do I fix this?');
    await expect(fixButtons(page)).toHaveCount(1);
    await expect(fixButtons(page).first()).not.toHaveAttribute('aria-disabled', 'true');

    // Switching after the render is caught at click time, whatever the paint said.
    await page.evaluate(() => window.__wf.open('b'));
    await fixButtons(page).first().click();
    await expect(fixButtons(page).first()).toHaveClass(/error/);
    await expect(fixButtons(page).first()).toContainText('different workflow');
    expect(await page.evaluate(() => window.__wf.steps())).toEqual({ a: 20, b: 30 });
  });

  test('R88-T4: a button painted while the other workflow is open is marked, and applies once A is open', async ({ page }) => {
    await openHarness(page);
    await installWorkflows(page);
    await raiseError(page, { promptId: 'p-a', workflowId: WF_A, message: 'fix probe paint' });
    await page.evaluate(() => window.__wf.open('b'));
    await ask(page, 'how do I fix this?');
    await expect(fixButtons(page)).toHaveCount(1);
    const button = fixButtons(page).first();
    await expect(button).toHaveAttribute('aria-disabled', 'true');
    await expect(button).toHaveAttribute('title', /different workflow/);

    // Doctor does not observe the switch: arriving at the button refreshes the mark (C-88-4).
    await page.evaluate(() => window.__wf.open('a'));
    await button.hover();
    await expect(button).not.toHaveAttribute('aria-disabled', 'true');
    await expect(button).not.toHaveAttribute('title', /different workflow/);
    await button.click();
    await expect(button).toHaveClass(/applied/);
    expect(await page.evaluate(() => window.__wf.steps())).toEqual({ a: 10, b: 30 });
  });

  test('R88-T4: an unmarked button is marked when the pointer arrives after the workflow changed', async ({ page }) => {
    await openHarness(page);
    await installWorkflows(page);
    await raiseError(page, { promptId: 'p-a', workflowId: WF_A, message: 'fix probe stale' });
    await ask(page, 'how do I fix this?');
    const button = fixButtons(page).first();
    await expect(button).not.toHaveAttribute('aria-disabled', 'true');
    await page.evaluate(() => window.__wf.open('b'));
    await button.hover();
    await expect(button).toHaveAttribute('aria-disabled', 'true');
    await expect(button).toHaveAttribute('title', /different workflow/);
    expect(await page.evaluate(() => window.__wf.steps())).toEqual({ a: 20, b: 30 });
  });

  test('R88-T4: an older reply keeps its own workflow after a newer error from another workflow arrives', async ({ page }) => {
    await openHarness(page);
    await installWorkflows(page);
    await raiseError(page, { promptId: 'p-a', workflowId: WF_A, message: 'older error a' });
    await ask(page, 'first question');
    await expect(fixButtons(page)).toHaveCount(1);

    await raiseError(page, { promptId: 'p-b', workflowId: WF_B, message: 'newer error b' });
    await page.evaluate(() => window.__wf.open('b'));
    // The stored error now belongs to B and B is open, but the reply was written for A's error.
    await fixButtons(page).first().click();
    await expect(fixButtons(page).first()).toHaveClass(/error/);
    expect(await page.evaluate(() => window.__wf.steps())).toEqual({ a: 20, b: 30 });

    // A reply to a question asked about B's error, while A is open, is refused the same way.
    await ask(page, 'second question');
    await expect(fixButtons(page)).toHaveCount(2);
    await page.evaluate(() => window.__wf.open('a'));
    await fixButtons(page).nth(1).click();
    await expect(fixButtons(page).nth(1)).toHaveClass(/error/);
    expect(await page.evaluate(() => window.__wf.steps())).toEqual({ a: 20, b: 30 });
  });

  test('R88-T5b: a record that points at a visible subgraph host locates it, although the host class differs from the failing leaf', async ({ page }) => {
    await openHarness(page);
    await installWorkflows(page);
    await page.evaluate((WF_A) => {
      // The failing node is a leaf inside a subgraph; the visible host in the open workflow has the type 'Subgraph'.
      const host = { id: 1, type: 'Subgraph', title: 'Outer Visible Host', pos: [240, 120], size: [180, 90],
        boundingRect: [240, 120, 180, 90], widgets: [] };
      const graph = window.__wf.a.graph;
      host.graph = graph;
      graph._nodes.push(host);
      window.app.Doctor.handleNewError({
        last_error: 'ValidationError: leaf input missing',
        timestamp: new Date().toISOString(),
        workflow_ownership: { workflow_id: WF_A, prompt_id: 'p-sub' },
        node_context: {
          node_id: '1:2:3', node_name: 'LeafNode', node_class: 'LeafNode', display_node: '1',
          real_node_id: '1:2:3', preferred_node_id: '1', subgraph_lineage: ['1', '1:2:3'],
        },
      });
    }, WF_A);
    const locate = page.locator('#doctor-latest-log #doctor-locate-btn');
    await expect(locate).toHaveAttribute('data-node', '1');
    await locate.click();
    await expect.poll(() => page.evaluate(() => Object.keys(window.app.canvas.selected_nodes))).toEqual(['1']);
    await expect(page.locator('#doctor-latest-log #doctor-locate-notice')).toBeHidden();
  });

  test('R88-T5: without a reported workflow, a class mismatch refuses Fix and Locate; a match applies as before', async ({ page }) => {
    await openHarness(page);
    await installWorkflows(page, { typeB: 'SaveImage' });
    // A Desktop-shaped event: no workflow_id anywhere.
    await raiseError(page, { promptId: 'p-d', workflowId: null, message: 'unknown ownership' });

    const locate = page.locator('#doctor-latest-log #doctor-locate-btn');
    const notice = page.locator('#doctor-latest-log #doctor-locate-notice');
    await ask(page, 'how do I fix this?');
    await expect(fixButtons(page)).toHaveCount(1);

    await page.evaluate(() => window.__wf.open('b'));
    await locate.click();
    await expect(notice).toContainText('not the node that failed');
    expect(await page.evaluate(() => Object.keys(window.app.canvas.selected_nodes))).toEqual([]);
    await fixButtons(page).first().click();
    await expect(fixButtons(page).first()).toHaveClass(/error/);
    await expect(fixButtons(page).first()).toContainText('not the node this fix was written for');
    expect(await page.evaluate(() => window.__wf.steps())).toEqual({ a: 20, b: 30 });

    await page.evaluate(() => window.__wf.open('a'));
    await locate.click();
    await expect.poll(() => page.evaluate(() => window.app.canvas.selected_nodes['5'] === window.__wf.a.node)).toBe(true);
    await ask(page, 'one more time');
    await expect(fixButtons(page)).toHaveCount(2);
    await fixButtons(page).nth(1).click();
    await expect(fixButtons(page).nth(1)).toHaveClass(/applied/);
    expect(await page.evaluate(() => window.__wf.steps())).toEqual({ a: 10, b: 30 });
  });

  test('R88-T6: another workflow\'s error is announced first, the open graph is withheld, and no id is sent', async ({ page }) => {
    const bodies = [];
    await openHarness(page, bodies, 'No fix needed.');
    await installWorkflows(page);
    await page.evaluate(() => window.app.ui.settings.setSettingValue('Doctor.Behavior.IncludeWorkflowContext', true));
    await raiseError(page, { promptId: 'p-a', workflowId: WF_A, message: 'chat probe a' });
    await page.evaluate(() => window.__wf.open('b'));

    await ask(page, 'what happened?');
    await expect.poll(() => bodies.length).toBe(1);
    const first = bodies[0].error_context;
    expect(first.last_error.split('\n')[0].startsWith(NOTE_PREFIX)).toBe(true);
    expect(first).not.toHaveProperty('workflow');
    expect(first).not.toHaveProperty('workflow_ownership');
    expect(JSON.stringify(bodies[0])).not.toContain(WF_A);
    expect(JSON.stringify(bodies[0])).not.toContain(WF_B);

    // Control: with A open the graph travels again and there is no note; the ownership never does.
    await page.evaluate(() => window.__wf.open('a'));
    await expect(page.locator('.doctor-chat-message.assistant')).toHaveCount(1);
    await ask(page, 'and now?');
    await expect.poll(() => bodies.length).toBe(2);
    const second = bodies[1].error_context;
    expect(typeof second.workflow).toBe('string');
    expect(second.last_error.startsWith(NOTE_PREFIX)).toBe(false);
    expect(second).not.toHaveProperty('workflow_ownership');
    expect(JSON.stringify(bodies[1])).not.toContain(WF_A);
    // History carries only role and content.
    for (const message of bodies[1].messages) expect(Object.keys(message).sort()).toEqual(['content', 'role']);
  });

  test('R88-T6: the note stays in the first 4000 characters of a very long error, and no id leaks with the setting off', async ({ page }) => {
    const bodies = [];
    await openHarness(page, bodies, 'Understood.');
    await installWorkflows(page);
    await raiseError(page, { promptId: 'p-long', workflowId: WF_A, message: 'x'.repeat(6000) });
    await page.evaluate(() => window.__wf.open('b'));

    await ask(page, 'first');
    await expect.poll(() => bodies.length).toBe(1);
    const sent = bodies[0].error_context;
    // The backend keeps error, else last_error, cut to the first 4000 characters.
    const text = (typeof sent.error === 'string' && sent.error) ? sent.error : sent.last_error;
    expect(text.length).toBeGreaterThan(4000);
    expect(text.slice(0, 4000).split('\n')[0].startsWith(NOTE_PREFIX)).toBe(true);

    // A second send after a reply that carries ownership metadata: nothing about the workflow is sent.
    await expect(page.locator('.doctor-chat-message.assistant')).toHaveCount(1);
    await ask(page, 'second');
    await expect.poll(() => bodies.length).toBe(2);
    const everything = JSON.stringify(bodies);
    for (const forbidden of ['workflow_ownership', 'workflow_id', WF_A, WF_B]) {
      expect(everything).not.toContain(forbidden);
    }
  });
});
