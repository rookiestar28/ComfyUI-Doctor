/**
 * A failed request shows the server's sentence, never the bare code.
 *
 * The server answers an unexpected error with `error: "internal_error"` and a sentence in `message`. Every
 * place of both renderers that shows a failed reply is driven here with such a reply.
 */
import { test, expect } from '@playwright/test';
import { waitForDoctorReady, clearStorage, disablePreact } from '../utils/helpers.js';

const CODE = 'internal_error';
const SENTENCE = 'The request could not be completed. Check the ComfyUI server log.';

const json = (body, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });
const failure = json({ success: false, error: CODE, message: SENTENCE }, 500);
const fail = (route) => route.fulfill(failure);
const reply = (body) => (route) => route.fulfill(json(body));

async function open(page, { vanilla = false, routes = [] } = {}) {
  for (const name of ['app', 'api']) {
    await page.route(`**/scripts/${name}.js`, (route) => route.fulfill({
      status: 200, contentType: 'application/javascript', body: `export const ${name} = window.${name};`,
    }));
  }
  await page.route('**/doctor/provider_defaults', reply({}));
  await page.route('**/debugger/set_language', reply({ success: true }));
  await page.route('**/debugger/last_analysis', reply({}));
  await page.route('**/doctor/list_models', reply({ success: true, models: [] }));
  await page.route('**/doctor/statistics**', reply({
    success: true,
    statistics: {
      total_errors: 0, pattern_frequency: {}, category_breakdown: {}, top_patterns: [],
      resolution_rate: { resolved: 0, unresolved: 0, ignored: 0 }, trend: { last_24h: 0, last_7d: 0, last_30d: 0 },
    },
  }));
  // Routes registered later win, so a case overrides the defaults above.
  for (const [pattern, handler] of routes) await page.route(pattern, handler);
  if (vanilla) await disablePreact(page);
  await page.goto('test-harness.html');
  // The Preact-disabled flag is read during async init; clearing storage would drop it.
  if (!vanilla) await clearStorage(page);
  await page.evaluate(() => { if (window.api) window.api.fetchApi = undefined; });
  await waitForDoctorReady(page);
}

async function showsTheSentence(locator) {
  await expect(locator).toContainText(SENTENCE, { useInnerText: true });
  await expect(locator).not.toContainText(CODE, { useInnerText: true });
}

const openStats = (page) => page.click('.doctor-tab-button[data-tab-id="stats"]');

for (const vanilla of [false, true]) {
  const renderer = vanilla ? 'vanilla' : 'preact';

  test.describe(`failed replies show a sentence (${renderer})`, () => {
    test('chat', async ({ page }) => {
      await open(page, { vanilla, routes: [['**/doctor/chat', fail]] });
      await page.fill('#doctor-input', 'why did this fail?');
      await page.click('#doctor-send-btn');
      await showsTheSentence(page.locator('body'));
    });

    test('health and plugin report', async ({ page }) => {
      await open(page, { vanilla, routes: [['**/doctor/health', fail], ['**/doctor/plugins', fail]] });
      await openStats(page);
      await page.click('#doctor-trust-health-refresh-btn');
      await showsTheSentence(page.locator('#doctor-health-output'));
      await showsTheSentence(page.locator('#doctor-plugins-output'));
    });

    for (const step of ['preview', 'submit']) {
      test(`feedback ${step}`, async ({ page }) => {
        const preview = {
          success: true, submission_id: 's', files: {}, warnings: [], github: { ready: true },
          preview: { schema_version: '1.0' },
        };
        await open(page, {
          vanilla,
          routes: [
            ['**/doctor/feedback/preview', step === 'preview' ? fail : reply(preview)],
            ['**/doctor/feedback/submit', fail],
          ],
        });
        await openStats(page);
        await page.evaluate(() => {
          window.app?.Doctor?.handleNewError?.({
            last_error: 'RuntimeError: mock', error_summary: 'RuntimeError: mock', suggestion: 'Test suggestion',
            timestamp: '2026-02-26T12:00:00Z', node_context: { node_id: '12', node_name: 'KSampler' },
          });
        });
        await page.locator('#doctor-feedback-panel summary').click();
        await page.fill('#doctor-feedback-suggestion', 'Test suggestion');
        await page.click('#doctor-feedback-preview-btn');
        if (step === 'submit') await page.click('#doctor-feedback-submit-btn');
        await showsTheSentence(page.locator('#doctor-feedback-status'));
        // The output box must not print the whole failed reply, code included, under the sentence.
        await expect(page.locator('#doctor-feedback-preview-output')).not.toContainText(CODE);
      });
    }
  });
}

test.describe('failed replies show a sentence (single renderer places)', () => {
  test('statistics load', async ({ page }) => {
    await open(page, { routes: [['**/doctor/statistics**', fail]] });
    await openStats(page);
    await showsTheSentence(page.locator('body'));
  });

  test('diagnostics run', async ({ page }) => {
    await open(page, { routes: [['**/doctor/health_report', reply({ success: true, report: null })], ['**/doctor/health_check', fail]] });
    await openStats(page);
    await page.click('#doctor-run-diagnostics-btn');
    await showsTheSentence(page.locator('#doctor-diagnostics-panel'));
  });

  async function openKeyStore(page, routes) {
    await open(page, { routes });
    await page.click('.doctor-tab-button[data-tab-id="settings"]');
    await page.locator('#doctor-key-store-section summary').click();
  }

  const emptyStatus = ['**/doctor/secrets/status', reply({ success: true, providers: {} })];

  test('key store status', async ({ page }) => {
    await openKeyStore(page, [['**/doctor/secrets/status', fail]]);
    await showsTheSentence(page.locator('#doctor-keystore-providers-grid'));
  });

  test('key store save', async ({ page }) => {
    await openKeyStore(page, [emptyStatus, ['**/doctor/secrets', fail]]);
    await page.locator('#doctor-keystore-key').fill('fixture-value');
    await page.locator('#doctor-keystore-save-btn').click();
    await showsTheSentence(page.locator('#doctor-keystore-status'));
  });

  test('key store delete', async ({ page }) => {
    page.on('dialog', (dialog) => dialog.accept());
    await openKeyStore(page, [['**/doctor/secrets/*', fail], emptyStatus]);
    await page.locator('#doctor-keystore-delete-btn').click();
    await showsTheSentence(page.locator('#doctor-keystore-status'));
  });
});
