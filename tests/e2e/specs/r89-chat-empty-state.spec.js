/**
 * The chat empty state follows the error state (R89-A3, plan R89 section 6.4, tests T5, T6 and T10).
 *
 * Defect at the base: the Preact island rendered the `idle` empty state ("No errors detected") whenever it had no
 * messages, also while the error card and the red status dot were shown. The vanilla fallback has always chosen the
 * state from the error: `idle` without an error, `start` with one, `cleared` after Clear.
 *
 * The rule table (one row per behavior, both renderers unless a row says otherwise):
 *   no error                              -> idle
 *   an error, no messages                 -> start    (the island showed idle: RED at the base)
 *   the error goes away                   -> idle
 *   Clear with an error (confirmed)       -> cleared  (the island showed idle: RED at the base)
 *   Clear without an error (confirmed)    -> island idle (deliberate divergence, plan 6.4), vanilla cleared (as today, F2)
 *   Clear dismissed (island only)         -> unchanged
 *   a message arrives                     -> no empty state
 *   a new error after Clear               -> start
 *
 * Every state is read from the rendered text of `#doctor-messages .doctor-chat-empty__title`, never from an injected
 * override: the error comes through `window.app.Doctor.handleNewError`, the error going away through
 * `window.app.Doctor.updateSidebarTab(null)` (the code path of an empty last-analysis record).
 */

import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { waitForDoctorReady } from '../utils/helpers.js';

const REPO_ROOT = process.cwd();
const RENDERERS = ['island', 'vanilla'];
const LANGS = ['en', 'de', 'es', 'fr', 'it', 'ja', 'ko', 'zh_CN', 'zh_TW'];
// The five languages whose start and cleared sentences were the English text at the base (R89-A4).
const UNTRANSLATED_AT_BASE = ['de', 'es', 'fr', 'it', 'ko'];

test.use({ locale: 'en-US', timezoneId: 'Asia/Taipei' });

const ERROR = {
  last_error: 'Traceback (most recent call last):\n  File "nodes.py", line 12, in load\nValueError: invalid tokenizer',
  timestamp: '2026-12-20T10:00:00',
  node_context: { node_id: '99', node_name: 'LTXAVTextEncoderLoader', node_class: 'LTXAVTextEncoderLoader' },
  suggestion: 'SUGGESTION: Check the text_encoder file name.',
  analysis_metadata: { sanitization: { privacy_mode: 'basic', pii_found: false } },
};
const ERROR_NEXT = { ...ERROR, timestamp: '2026-12-20T10:05:00', last_error: ERROR.last_error + '\nAgain' };

const json = (body, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });
const sse = (events) => ({ status: 200, contentType: 'text/event-stream', body: events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join('') });
const uiTextOf = (lang) => JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'i18n_data', `${lang}.json`), 'utf8')).ui_text;
const evidenceDir = () => process.env.R89_EVIDENCE_DIR || '';
const SHOT_LANGS = ['en', 'fr', 'zh_TW'];

/** Before/after image for the composites: taken only when R89_EVIDENCE_DIR is set, and BEFORE any assertion of the row. */
async function shot(locator, name) {
  const dir = evidenceDir();
  if (!dir) return;
  // Wait for the element and the fonts first, so the image shows the settled layout (and the hook exists exactly once).
  await expect(locator, `shot ${name}: hook`).toHaveCount(1);
  await expect(locator, `shot ${name}: visible`).toBeVisible();
  await locator.evaluate(() => document.fonts.ready);
  fs.mkdirSync(path.join(dir, 'shots'), { recursive: true });
  await locator.screenshot({ path: path.join(dir, 'shots', `${name}.png`) });
}

async function openChat(page, { renderer = 'island', lang = 'en', palette = 'inline-dark' } = {}) {
  await page.route('**/scripts/app.js', (route) => route.fulfill({ status: 200, contentType: 'application/javascript', body: 'export const app = window.app;' }));
  await page.route('**/scripts/api.js', (route) => route.fulfill({ status: 200, contentType: 'application/javascript', body: 'export const api = window.api;' }));
  await page.route('**/doctor/provider_defaults', (route) => route.fulfill(json({})));
  await page.route('**/debugger/set_language', (route) => route.fulfill(json({ success: true })));
  await page.route('**/debugger/last_analysis', (route) => route.fulfill(json({})));
  await page.route('**/doctor/list_models', (route) => route.fulfill(json({ success: true, models: [] })));
  await page.route('**/mocks/ui-text.json', (route) => route.fulfill(json({ [lang]: uiTextOf(lang) })));
  await page.route('**/doctor/chat', (route) => route.fulfill(sse([{ delta: 'Reply text.', done: false }, { done: true }])).catch(() => {}));
  await page.addInitScript((value) => localStorage.setItem('mock_comfyui_setting:Doctor.General.Language', value), lang);
  if (renderer === 'vanilla') await page.addInitScript(() => localStorage.setItem('doctor_preact_disabled', 'true'));
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`test-harness.html?palette=${palette}`);
  await waitForDoctorReady(page, { timeout: 30000 });
  if (renderer === 'island') await page.waitForFunction(() => Boolean(window.marked), null, { timeout: 15000 });
  await expect(page.locator('#doctor-input')).toBeVisible();
  await page.waitForFunction(() => document.getAnimations().length === 0);
}

const raise = (page, data = ERROR) => page.evaluate((error) => window.app.Doctor.handleNewError(error), data);
const withdraw = (page) => page.evaluate(() => window.app.Doctor.updateSidebarTab(null));
const title = (page) => page.locator('#doctor-messages .doctor-chat-empty__title');

/** The empty state is read from its rendered text: exactly one title with exactly this text. */
async function expectEmptyTitle(page, text, label) {
  await expect(page.locator('#doctor-messages .doctor-chat-empty'), `${label}: one empty state`).toHaveCount(1);
  await expect(title(page), `${label}: title`).toHaveCount(1);
  await expect(title(page), `${label}: text`).toHaveText(text);
}

for (const renderer of RENDERERS) {
  test.describe(`chat empty state, ${renderer}`, () => {
    const en = uiTextOf('en');

    test('no error: the idle state', async ({ page }) => {
      await openChat(page, { renderer });
      await expectEmptyTitle(page, en.no_errors_detected, 'no error');
      await expect(page.locator('#doctor-error-context')).toBeHidden();
    });

    test('an error and no messages: the start state, never idle', async ({ page }) => {
      await openChat(page, { renderer });
      await raise(page);
      // The error card is the visible reason the state cannot be idle.
      await expect(page.locator('#doctor-error-context')).toBeVisible();
      await expect(page.locator('#doctor-analyze-btn')).toHaveCount(1);
      await expect.soft(page.locator('#doctor-messages').getByText(en.no_errors_detected), 'idle text must not show under an error').toHaveCount(0);
      await expectEmptyTitle(page, en.click_to_start_debugging, 'error, no messages');
    });

    test('the error goes away: back to idle', async ({ page }) => {
      await openChat(page, { renderer });
      await raise(page);
      await expectEmptyTitle(page, en.click_to_start_debugging, 'error shown');
      await withdraw(page);
      await expect(page.locator('#doctor-error-context')).toBeHidden();
      await expectEmptyTitle(page, en.no_errors_detected, 'error gone');
    });

    // F5 (plan amendment): isolates the withdrawn error from the start-state text above, so one RED row names exactly this
    // defect. At the base the island keeps the old card after the error is withdrawn (its subscription compares the new
    // context with the closure's initial `null`, so a `null` never passes).
    test('the withdrawn error removes the error card', async ({ page }) => {
      await openChat(page, { renderer });
      await raise(page);
      await expect(page.locator('#doctor-error-context'), 'the card is drawn for the error').toBeVisible();
      await withdraw(page);
      await expect(page.locator('#doctor-error-context'), 'the card is gone after the error is withdrawn').toBeHidden();
      // The island clears the markup with the card; vanilla only hides the container and keeps its old markup (existing
      // behavior, vanilla is out of scope), so "nothing left" is an island assertion.
      if (renderer === 'island') await expect(page.locator('#doctor-error-context .doctor-chat-card__head'), 'nothing of the card is left').toHaveCount(0);
    });

    test('Clear (confirmed) while an error is shown: the cleared state', async ({ page }) => {
      page.on('dialog', (dialog) => dialog.accept());
      await openChat(page, { renderer });
      await raise(page);
      await page.click('#doctor-clear-btn');
      await expect.soft(page.locator('#doctor-messages').getByText(en.no_errors_detected), 'idle text must not show after Clear under an error').toHaveCount(0);
      await expectEmptyTitle(page, en.chat_cleared, 'Clear with an error');
    });

    test(`Clear (confirmed) without an error: ${renderer === 'island' ? 'idle (the deliberate divergence of plan 6.4)' : 'cleared, as it is today (F2 pin)'}`, async ({ page }) => {
      page.on('dialog', (dialog) => dialog.accept());
      await openChat(page, { renderer });
      await page.click('#doctor-clear-btn');
      await expectEmptyTitle(page, renderer === 'island' ? en.no_errors_detected : en.chat_cleared, 'Clear without an error');
    });

    test('a message arrives: no empty state; a new error after Clear shows the start state again', async ({ page }) => {
      page.on('dialog', (dialog) => dialog.accept());
      await openChat(page, { renderer });
      await raise(page);
      await page.fill('#doctor-input', 'what is wrong');
      await page.click('#doctor-send-btn');
      await expect(page.locator('#doctor-messages .doctor-chat-message').first()).toBeVisible();
      await expect(page.locator('#doctor-messages .doctor-chat-empty')).toHaveCount(0);
      await page.click('#doctor-clear-btn');
      await expectEmptyTitle(page, en.chat_cleared, 'Clear after a conversation');
      await raise(page, ERROR_NEXT);
      await expectEmptyTitle(page, en.click_to_start_debugging, 'a new error after Clear');
    });
  });
}

test.describe('chat empty state, island only', () => {
  const en = uiTextOf('en');

  test('Clear dismissed: the start state is unchanged', async ({ page }) => {
    page.on('dialog', (dialog) => dialog.dismiss());
    await openChat(page, { renderer: 'island' });
    await raise(page);
    await page.click('#doctor-clear-btn');
    await expectEmptyTitle(page, en.click_to_start_debugging, 'Clear dismissed');
  });
});

// T10: every language draws its own sentence; the five that were English at the base quote their own Analyze label.
for (const lang of LANGS) {
  test(`island, ${lang}: the start and cleared sentences are the language's own`, async ({ page }) => {
    page.on('dialog', (dialog) => dialog.accept());
    const text = uiTextOf(lang);
    await openChat(page, { renderer: 'island', lang });
    await raise(page);
    if (SHOT_LANGS.includes(lang)) await shot(page.locator('#doctor-tab-chat'), `chat_error_${lang}_dark`);
    await expectEmptyTitle(page, text.click_to_start_debugging, `${lang} start`);
    await page.click('#doctor-clear-btn');
    await expectEmptyTitle(page, text.chat_cleared, `${lang} cleared`);
    if (UNTRANSLATED_AT_BASE.includes(lang)) {
      const en = uiTextOf('en');
      expect.soft(text.click_to_start_debugging, `${lang}: start sentence is not the English one`).not.toBe(en.click_to_start_debugging);
      expect.soft(text.chat_cleared, `${lang}: cleared sentence is not the English one`).not.toBe(en.chat_cleared);
      expect.soft(text.click_to_start_debugging, `${lang}: start sentence quotes the Analyze label`).toContain(text.analyze_with_ai);
      expect.soft(text.chat_cleared, `${lang}: cleared sentence quotes the Analyze label`).toContain(text.analyze_with_ai);
    }
  });
}

// Evidence only: the light-theme image of the chat with an error and no messages (composites). Skipped in ordinary runs.
test('evidence: the chat with an error and no messages, en, light', async ({ page }) => {
  test.skip(!evidenceDir(), 'writes an image only when R89_EVIDENCE_DIR is set');
  await openChat(page, { renderer: 'island', lang: 'en', palette: 'inline-light' });
  await raise(page);
  await shot(page.locator('#doctor-tab-chat'), 'chat_error_en_light');
});
