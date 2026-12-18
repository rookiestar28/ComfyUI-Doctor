/**
 * The vanilla fallback chat has the same conversation contract as the Preact chat.
 *
 * The fallback renders when Preact is disabled, when its vendor files fail to load, or when the island
 * render times out. It must keep the conversation history, allow one request at a time, offer Stop, reset
 * on Clear, and a Preact chat that finishes loading late must not wipe a fallback that is in use.
 */

import { test, expect } from '@playwright/test';
import { waitForDoctorReady, disablePreact } from '../utils/helpers.js';

function sse(text) {
  const events = [{ delta: text, done: false }, { done: true }];
  return {
    status: 200,
    contentType: 'text/event-stream',
    body: events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(''),
  };
}

/**
 * Open the harness. `holds` is a queue of promises: the Nth chat request waits for the Nth entry (an entry
 * of null answers at once). Every chat request body is recorded in `bodies`.
 */
async function openHarness(page, { vanilla = true, holds = [], bodies = [], reply = (n) => `answer ${n}` } = {}) {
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
  await page.route('**/doctor/chat', async (route) => {
    const index = bodies.length;
    bodies.push(route.request().postDataJSON());
    const hold = holds[index];
    if (hold) await hold;
    // A request aborted by Stop or Clear has no one left to answer.
    await route.fulfill(sse(reply(index + 1))).catch(() => {});
  });
  if (vanilla) await disablePreact(page);
  await page.goto('test-harness.html');
  await waitForDoctorReady(page);
  await expect(page.locator('#doctor-input')).toBeVisible();
  return bodies;
}

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

const send = (page) => page.click('#doctor-send-btn');
async function ask(page, text) {
  await page.fill('#doctor-input', text);
  await send(page);
}
const bubbleCount = (page) => page.locator('#doctor-messages > div[data-role]').count();

test.describe('Vanilla chat conversation contract', () => {
  test('R85-T1: the second send carries the first question and answer', async ({ page }) => {
    const bodies = await openHarness(page);
    await ask(page, 'first question');
    await expect(page.locator('#doctor-messages')).toContainText('answer 1');
    await ask(page, 'why?');
    await expect.poll(() => bodies.length).toBe(2);
    expect(bodies[0].messages).toEqual([{ role: 'user', content: 'first question' }]);
    expect(bodies[1].messages).toEqual([
      { role: 'user', content: 'first question' },
      { role: 'assistant', content: 'answer 1' },
      { role: 'user', content: 'why?' },
    ]);
  });

  test('R85-T1b: a question can be sent with no error selected, with an empty error context', async ({ page }) => {
    const bodies = await openHarness(page);
    expect(await page.evaluate(() => window.app.Doctor.currentErrorData ?? null)).toBeNull();
    await ask(page, 'general question');
    await expect.poll(() => bodies.length).toBe(1);
    expect(bodies[0].error_context).toEqual({});
  });

  test('R85-T1: the Analyze turn is part of the history', async ({ page }) => {
    const bodies = await openHarness(page);
    await page.evaluate(() => window.app.Doctor.handleNewError({
      last_error: 'RuntimeError: boom', timestamp: new Date().toISOString(),
      node_context: { node_id: '5', node_name: 'KSampler', node_class: 'KSampler' },
    }));
    await page.click('#doctor-analyze-btn');
    await expect(page.locator('#doctor-messages')).toContainText('answer 1');
    await ask(page, 'why?');
    await expect.poll(() => bodies.length).toBe(2);
    expect(bodies[0].messages).toHaveLength(1);
    expect(bodies[0].messages[0].role).toBe('user');
    expect(bodies[1].messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
    expect(bodies[1].messages[0].content).toBe(bodies[0].messages[0].content);
  });

  test('R85-T2: Stop exists only while busy, aborts the request and returns the chat to idle', async ({ page }) => {
    const hold = deferred();
    const bodies = await openHarness(page, { holds: [hold.promise] });
    await expect(page.locator('#doctor-stop-btn')).toBeHidden();
    const aborted = page.waitForEvent('requestfailed', (request) => request.url().includes('/doctor/chat'));
    await ask(page, 'first');
    await expect(page.locator('#doctor-stop-btn')).toBeVisible();
    await expect(page.locator('#doctor-send-btn')).toBeDisabled();
    await page.click('#doctor-stop-btn');
    await aborted;
    await expect(page.locator('#doctor-stop-btn')).toBeHidden();
    await expect(page.locator('#doctor-send-btn')).toBeEnabled();
    await expect(page.locator('#doctor-messages')).toContainText('Generation stopped by user.');
    hold.resolve();
    await ask(page, 'second');
    await expect.poll(() => bodies.length).toBe(2);
    // The stopped question stays a turn of the conversation; it has no reply.
    expect(bodies[1].messages).toEqual([
      { role: 'user', content: 'first' },
      { role: 'user', content: 'second' },
    ]);
  });

  test('R85-T3: one request at a time; Send, Enter and Analyze are refused while busy, with no side effects', async ({ page }) => {
    const hold = deferred();
    const bodies = await openHarness(page, { holds: [hold.promise] });
    await page.evaluate(() => window.app.Doctor.handleNewError({
      last_error: 'RuntimeError: boom', timestamp: new Date().toISOString(),
      node_context: { node_id: '5', node_name: 'KSampler', node_class: 'KSampler' },
    }));
    await ask(page, 'first');
    await expect(page.locator('#doctor-send-btn')).toBeDisabled();
    const before = await bubbleCount(page);

    await page.fill('#doctor-input', 'second');
    await page.press('#doctor-input', 'Enter');
    await page.evaluate(() => document.querySelector('#doctor-send-btn').click());
    await page.evaluate(() => window.app.Doctor.startAIChat({
      last_error: 'RuntimeError: boom', node_context: { node_name: 'KSampler', node_class: 'KSampler' },
    }));
    await page.waitForTimeout(300);

    expect(bodies).toHaveLength(1);
    expect(await bubbleCount(page)).toBe(before); // no notice, no bubble
    expect(await page.inputValue('#doctor-input')).toBe('second'); // the refused text is not eaten
    hold.resolve();
    await expect(page.locator('#doctor-send-btn')).toBeEnabled();
  });

  test('R85-T4: Clear resets the history, and a stream that ends afterwards changes nothing', async ({ page }) => {
    const hold = deferred();
    const bodies = await openHarness(page, { holds: [null, hold.promise, null] });
    await ask(page, 'q1');
    await expect(page.locator('#doctor-messages')).toContainText('answer 1');
    await ask(page, 'q2'); // held
    await expect(page.locator('#doctor-stop-btn')).toBeVisible();
    await page.click('#doctor-clear-btn');
    await expect(page.locator('#doctor-send-btn')).toBeEnabled();
    await expect(page.locator('#doctor-stop-btn')).toBeHidden();

    await ask(page, 'q3');
    await expect.poll(() => bodies.length).toBe(3);
    expect(bodies[2].messages).toEqual([{ role: 'user', content: 'q3' }]);
    await expect(page.locator('#doctor-messages')).toContainText('answer 3');

    hold.resolve(); // the old request's reply arrives late
    await page.waitForTimeout(300);
    await expect(page.locator('#doctor-messages')).not.toContainText('answer 2');
    await ask(page, 'q4');
    await expect.poll(() => bodies.length).toBe(4);
    expect(bodies[3].messages).toEqual([
      { role: 'user', content: 'q3' },
      { role: 'assistant', content: 'answer 3' },
      { role: 'user', content: 'q4' },
    ]);
  });

  test('R85-T6: destroying and rebuilding the sidebar forgets the history', async ({ page }) => {
    const bodies = await openHarness(page);
    await ask(page, 'before the rebuild');
    await expect(page.locator('#doctor-messages')).toContainText('answer 1');

    // The host destroys the tab and later renders it again; the mock exposes the registered config.
    await page.evaluate(() => {
      const config = window.app.extensionManager.sidebarTab.sidebarTabs.find((tab) => tab.id === 'comfyui-doctor');
      const container = document.getElementById('sidebar-tab-comfyui-doctor');
      config.destroy();
      config.render(container);
    });
    await expect(page.locator('#doctor-input')).toBeVisible();
    await expect(page.locator('#doctor-messages')).not.toContainText('before the rebuild');

    await ask(page, 'after the rebuild');
    await expect.poll(() => bodies.length).toBe(2);
    expect(bodies[1].messages).toEqual([{ role: 'user', content: 'after the rebuild' }]);
  });
});

test.describe('Late Preact chat island', () => {
  /** Hold the Preact vendor files past a shortened render timeout, so the registry falls back to vanilla. */
  async function openWithHeldVendor(page, bodies = [], holds = []) {
    const gate = deferred();
    await page.addInitScript(() => { globalThis.__doctorIslandRenderTimeoutMs = 700; });
    for (const pattern of ['**/web/lib/preact*.module.js', '**/web/lib/htm.module.js', '**/web/lib/signals-core.module.js']) {
      await page.route(pattern, async (route) => {
        await gate.promise;
        await route.continue();
      });
    }
    const logs = [];
    page.on('console', (message) => logs.push(message.text()));
    await openHarness(page, { vanilla: false, bodies, holds });
    // The registry gave up: the vanilla fallback is on screen.
    await expect(page.locator('#doctor-messages')).toBeVisible({ timeout: 15000 });
    expect(await page.evaluate(() => window.app.Doctor.chatIslandActive)).toBe(false);
    return { release: gate.resolve, logs };
  }

  async function letIslandLoad(page, release) {
    release();
    await page.evaluate(async () => {
      const loader = await import('/web/preact-loader.js');
      await loader.loadPreact();
    });
    await page.waitForTimeout(600); // the ErrorBoundary module and the claim run after the vendor load
  }

  const skippedLog = (logs) => logs.filter((line) => line.includes('Late chat island skipped')).length;

  test('R85-T5a: a blank, idle fallback is taken over; the active flag and the DOM agree', async ({ page }) => {
    const { release } = await openWithHeldVendor(page);
    await page.evaluate(() => window.app.Doctor.handleNewError({
      last_error: 'RuntimeError: boom', timestamp: new Date().toISOString(),
      node_context: { node_id: '5', node_name: 'KSampler', node_class: 'KSampler' },
    }));
    await letIslandLoad(page, release);
    // The island reuses the ids of the fallback, so the DOM proof is where the messages live.
    await expect(page.locator('.chat-island')).toHaveCount(1);
    await expect(page.locator('.chat-island #doctor-messages')).toHaveCount(1);
    await expect(page.locator('#doctor-messages')).toHaveCount(1);
    await expect(page.locator('#doctor-clear-btn')).toHaveCount(1);
    expect(await page.evaluate(() => window.app.Doctor.sidebarStopBtn ?? null)).toBeNull(); // the fallback's refs are released
    expect(await page.evaluate(() => window.app.Doctor.chatIslandActive)).toBe(true);
  });

  test('R85-T5b: a fallback with a message is kept intact (ErrorBoundaries on), with one debug line', async ({ page }) => {
    const hold = deferred();
    const bodies = [];
    const { release, logs } = await openWithHeldVendor(page, bodies, [hold.promise]);
    await ask(page, 'already talking');
    await expect.poll(() => bodies.length).toBe(1);
    await letIslandLoad(page, release);
    await expect(page.locator('.chat-island')).toHaveCount(0);
    await expect(page.locator('#doctor-messages')).toContainText('already talking');
    await expect(page.locator('#doctor-stop-btn')).toBeVisible(); // the in-flight request still has its Stop
    expect(await page.evaluate(() => window.app.Doctor.chatIslandActive)).toBe(false);
    expect(skippedLog(logs)).toBe(1);
    hold.resolve();
    await expect(page.locator('#doctor-messages')).toContainText('answer 1');
  });

  test('R85-T5b: unsent composer text keeps the fallback and the text', async ({ page }) => {
    const { release, logs } = await openWithHeldVendor(page);
    await page.fill('#doctor-input', 'a draft I have not sent');
    await letIslandLoad(page, release);
    await expect(page.locator('.chat-island')).toHaveCount(0);
    expect(await page.inputValue('#doctor-input')).toBe('a draft I have not sent');
    expect(await page.evaluate(() => window.app.Doctor.chatIslandActive)).toBe(false);
    expect(skippedLog(logs)).toBe(1);
  });
});
