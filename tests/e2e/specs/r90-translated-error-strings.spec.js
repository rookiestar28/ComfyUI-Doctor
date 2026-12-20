/**
 * The error detail strings in the browser, in German and Korean (R90-A1, A2; plan R90 section 8, test T3).
 *
 * Defect at the base: five strings that the interface draws (the chat error card disclosure, the AI reply label, the
 * title fallback of the error card, the panel disclosure and the sidebar tooltip) were the English text in de, es, fr, it
 * and ko (the tooltip in four of them). T3 reads each one from the rendered page and compares it with the language's own
 * value in `i18n_data/<lang>.json`, read at test time, in de and ko, with en as the control.
 *
 * Two keys of the same fix have no screen to read, and the plan says so: `show_error_details` is chosen by a branch that
 * cannot run (the panel disclosure is drawn only for a text longer than 500 characters, and that text is always
 * truncated, so its label is always `show_full_error`), and the omitted-lines marker built by `truncateError` is
 * dropped by its only caller. The marker is therefore read from the function's return value
 * (`window.app.Doctor.truncateError`), which is a call and not a screen read; `show_error_details` is pinned by the
 * data tests only.
 *
 * With R90_EVIDENCE_DIR set, the elements are photographed and the observed texts are written to a JSON file BEFORE any
 * assertion of the row, so a RED run at the base keeps its evidence. The assertions are soft: one RED run lists every row.
 */

import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { waitForDoctorReady } from '../utils/helpers.js';

const REPO_ROOT = process.cwd();
const LANGS = ['en', 'de', 'ko'];
const RENDERERS = ['island', 'vanilla'];

test.use({ locale: 'en-US', timezoneId: 'Asia/Taipei' });

const ERROR = {
  last_error: 'Traceback (most recent call last):\n  File "nodes.py", line 12, in load\nValueError: invalid tokenizer',
  timestamp: '2026-12-20T10:00:00',
  node_context: { node_id: '99', node_name: 'LTXAVTextEncoderLoader', node_class: 'LTXAVTextEncoderLoader' },
  suggestion: 'SUGGESTION: Check the text_encoder file name.',
  analysis_metadata: { sanitization: { privacy_mode: 'basic', pii_found: false } },
};
// A node that has an id only: the error card title falls back to the `unknown_error` text.
const ERROR_NO_NODE_NAME = { ...ERROR, timestamp: '2026-12-20T10:05:00', node_context: { node_id: '99' } };
// More than 500 characters, so the panel draws its disclosure.
const LONG_ERROR = {
  ...ERROR,
  last_error: ['Traceback (most recent call last):',
    ...Array.from({ length: 14 }, (_, index) => `  File "module_${index}.py", line ${index + 10}, in step_${index}`),
    `  LongUnbrokenLine_${'x'.repeat(400)}`, 'ValueError: invalid tokenizer'].join('\n'),
};
// 20 lines of 40 characters: over 500 characters and over 10 lines, so `truncateError` omits 20 - 6 = 14 lines.
const TWENTY_LINES = Array.from({ length: 20 }, (_, index) => `line ${String(index + 1).padStart(2, '0')} ${'.'.repeat(31)}`).join('\n');
const OMITTED = 14;

const json = (body, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });
const sse = (events) => ({ status: 200, contentType: 'text/event-stream', body: events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join('') });
const uiTextOf = (lang) => JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'i18n_data', `${lang}.json`), 'utf8')).ui_text;
const evidenceDir = () => process.env.R90_EVIDENCE_DIR || '';

/** The expected text is the language's own value; a missing key fails here by name. */
function expectedText(lang) {
  const text = uiTextOf(lang);
  for (const key of ['show_full_error', 'ai_analysis_header', 'unknown_error', 'lines_omitted', 'sidebar_doctor_tooltip']) {
    expect(typeof text[key] === 'string' && text[key].trim().length > 0, `i18n key ${lang}.${key} exists`).toBe(true);
  }
  return text;
}

/** Image of one element, taken only when R90_EVIDENCE_DIR is set and before the row's assertions. */
async function shot(locator, name) {
  const dir = evidenceDir();
  if (!dir) return;
  await expect(locator, `shot ${name}: hook`).toHaveCount(1);
  await locator.evaluate(() => document.fonts.ready);
  fs.mkdirSync(path.join(dir, 'shots'), { recursive: true });
  await locator.screenshot({ path: path.join(dir, 'shots', `${name}.png`) });
}

function record(name, data) {
  const dir = evidenceDir();
  if (!dir) return;
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${name}.json`), JSON.stringify(data, null, 2));
}

/** Differs from the English text in every language but en (the control). */
function expectTranslated(lang, actual, english, label) {
  if (lang === 'en') expect.soft(actual, `${label}: the en control keeps the English text`).toBe(english);
  else expect.soft(actual, `${label}: ${lang} must not show the English text`).not.toBe(english);
}

async function routes(page, lang, { chat = false } = {}) {
  await page.route('**/scripts/app.js', (route) => route.fulfill({ status: 200, contentType: 'application/javascript', body: 'export const app = window.app;' }));
  await page.route('**/scripts/api.js', (route) => route.fulfill({ status: 200, contentType: 'application/javascript', body: 'export const api = window.api;' }));
  await page.route('**/doctor/provider_defaults', (route) => route.fulfill(json({})));
  await page.route('**/debugger/set_language', (route) => route.fulfill(json({ success: true })));
  await page.route('**/debugger/last_analysis', (route) => route.fulfill(json({})));
  await page.route('**/doctor/list_models', (route) => route.fulfill(json({ success: true, models: [] })));
  await page.route('**/mocks/ui-text.json', (route) => route.fulfill(json({ [lang]: uiTextOf(lang) })));
  if (chat) await page.route('**/doctor/chat', (route) => route.fulfill(sse([{ delta: 'Reply text.', done: false }, { done: true }])).catch(() => {}));
  await page.addInitScript((value) => localStorage.setItem('mock_comfyui_setting:Doctor.General.Language', value), lang);
}

async function open(page, { lang, renderer = 'island', palette = 'inline-dark', chat = false }) {
  await routes(page, lang, { chat });
  if (renderer === 'vanilla') await page.addInitScript(() => localStorage.setItem('doctor_preact_disabled', 'true'));
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`test-harness.html?palette=${palette}`);
  await waitForDoctorReady(page, { timeout: 30000 });
  if (renderer === 'island') await page.waitForFunction(() => Boolean(window.marked), null, { timeout: 15000 });
  await page.waitForFunction(() => document.getAnimations().length === 0);
}

const raise = (page, data) => page.evaluate((error) => window.app.Doctor.handleNewError(error), data);

for (const lang of LANGS) {
  for (const renderer of RENDERERS) {
    test(`T3 chat: the error card disclosure, the title fallback and the AI label are ${lang} text (${renderer})`, async ({ page }) => {
      const text = expectedText(lang);
      const en = uiTextOf('en');
      await open(page, { lang, renderer, chat: true });
      await expect(page.locator('#doctor-input')).toBeVisible();

      // 1. The disclosure of the error card (shared markup of both renderers).
      await raise(page, ERROR);
      const summary = page.locator('#doctor-error-context details.doctor-chat-card__full summary.doctor-disclosure span');
      await expect(summary, 'the disclosure text hook').toHaveCount(1);
      const summaryText = (await summary.textContent()).trim();

      // 2. The title fallback: a node with an id and no name or class.
      await raise(page, ERROR_NO_NODE_NAME);
      const cardTitle = page.locator('#doctor-error-context .doctor-chat-card__title');
      await expect(cardTitle, 'the card title hook').toHaveCount(1);
      await expect(cardTitle, 'the card title shows the fallback').not.toHaveText('LTXAVTextEncoderLoader');
      const titleText = (await cardTitle.textContent()).trim();

      // 3. The AI reply card label.
      await page.fill('#doctor-input', 'Why did it fail?');
      await page.click('#doctor-send-btn');
      const label = page.locator('#doctor-messages .doctor-chat-ai .doctor-chat-card__head .doctor-chat-card__label');
      await expect(label, 'the AI label hook').toHaveCount(1);
      const labelText = (await label.textContent()).trim();

      record(`chat_${lang}_${renderer}`, { lang, renderer, show_full_error: summaryText, unknown_error: titleText, ai_analysis_header: labelText });
      await shot(page.locator('#doctor-error-context'), `chat_error_card_${lang}_${renderer}`);
      await shot(page.locator('#doctor-messages .doctor-chat-ai .doctor-chat-card__head'), `chat_ai_label_${lang}_${renderer}`);

      expect.soft(summaryText, `${lang}/${renderer} show_full_error`).toBe(text.show_full_error);
      expectTranslated(lang, summaryText, en.show_full_error, `${renderer} show_full_error`);
      expect.soft(titleText, `${lang}/${renderer} unknown_error`).toBe(text.unknown_error);
      expectTranslated(lang, titleText, en.unknown_error, `${renderer} unknown_error`);
      expect.soft(labelText, `${lang}/${renderer} ai_analysis_header`).toBe(text.ai_analysis_header);
      expectTranslated(lang, labelText, en.ai_analysis_header, `${renderer} ai_analysis_header`);
    });
  }

  test(`T3 panel: the disclosure, the omitted-lines marker and the sidebar tooltip are ${lang} text`, async ({ page }) => {
    const text = expectedText(lang);
    const en = uiTextOf('en');
    await open(page, { lang });
    await page.locator('#doctor-sidebar').waitFor({ state: 'attached' });
    await page.evaluate(() => document.getElementById('test-status')?.remove());

    await raise(page, LONG_ERROR);
    await page.evaluate(() => { if (!window.app.Doctor.isVisible) window.app.Doctor.toggle(); });
    await expect(page.locator('#doctor-sidebar')).toHaveClass(/visible/);
    const disclosure = page.locator('.doctor-panel__disclosure');
    await expect(disclosure, 'the panel disclosure hook').toHaveCount(1);
    const disclosureText = (await disclosure.locator('span').textContent()).trim();

    // The marker: no screen draws it, so the function's return value is read (plan section 1, F2).
    const truncated = await page.evaluate((input) => window.app.Doctor.truncateError(input), TWENTY_LINES);
    expect(truncated.isTruncated, 'the 20-line text is truncated').toBe(true);

    // The tooltip of the registered sidebar tab.
    const tabs = await page.evaluate(() => window.app.extensionManager.sidebarTab.sidebarTabs.filter((tab) => tab.id === 'comfyui-doctor').map((tab) => tab.tooltip));
    expect(tabs.length, 'one Doctor sidebar tab is registered').toBe(1);

    record(`panel_${lang}`, { lang, show_full_error: disclosureText, marker: truncated.truncated, sidebar_doctor_tooltip: tabs[0] });
    await shot(disclosure, `panel_disclosure_${lang}`);

    expect.soft(disclosureText, `${lang} panel show_full_error`).toBe(text.show_full_error);
    expectTranslated(lang, disclosureText, en.show_full_error, 'panel show_full_error');

    const marker = text.lines_omitted.replace('{0}', String(OMITTED));
    expect.soft(truncated.truncated, `${lang} lines_omitted with the count filled in`).toContain(`(${marker})`);
    expect.soft(truncated.truncated, `${lang} lines_omitted leaves no raw placeholder`).not.toContain('{0}');
    if (lang !== 'en') expect.soft(truncated.truncated, `${lang} lines_omitted must not show the English text`).not.toContain(en.lines_omitted.replace('{0}', String(OMITTED)));

    expect.soft(tabs[0], `${lang} sidebar_doctor_tooltip`).toBe(text.sidebar_doctor_tooltip);
    expectTranslated(lang, tabs[0], en.sidebar_doctor_tooltip, 'sidebar_doctor_tooltip');
  });
}
