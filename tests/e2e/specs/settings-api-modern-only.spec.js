/**
 * Doctor reads its settings through whichever host settings API exists.
 *
 * A host that exposes only `extensionManager.setting` (no `app.ui.settings`) used to leave the chat
 * request with an empty base URL, model and language, which the backend refuses.
 */

import { test, expect } from '@playwright/test';
import { waitForDoctorReady, clearStorage } from '../utils/helpers.js';

const BASE_URL = 'https://api.openai.com/v1';

async function openHarness(page, query, bodies) {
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
  await page.route('**/doctor/chat', (route) => {
    bodies.push(route.request().postDataJSON());
    return route.fulfill({
      status: 200,
      contentType: 'text/event-stream',
      body: `data: ${JSON.stringify({ delta: 'ok', done: false })}\n\ndata: ${JSON.stringify({ done: true })}\n\n`,
    });
  });
  await page.goto(`test-harness.html${query}`);
  await clearStorage(page);
  await waitForDoctorReady(page);
  await expect(page.locator('#doctor-input')).toBeVisible();
}

async function configureAndAsk(page) {
  // Written through the modern API on purpose: it is the only one a modern-only host has.
  await page.evaluate((baseUrl) => {
    const setting = window.app.extensionManager.setting;
    setting.set('Doctor.LLM.BaseUrl', baseUrl);
    setting.set('Doctor.LLM.Model', 'gpt-4o');
    setting.set('Doctor.General.Language', 'fr');
  }, BASE_URL);
  await page.fill('#doctor-input', 'hello');
  await page.click('#doctor-send-btn');
}

test.describe('Settings API shapes', () => {
  test('R86-T1: a modern-only host (no app.ui.settings) still sends its configured provider settings', async ({ page }) => {
    const bodies = [];
    await openHarness(page, '?uiSettings=modern-only', bodies);
    expect(await page.evaluate(() => window.app.ui?.settings)).toBeUndefined();
    await configureAndAsk(page);
    await expect.poll(() => bodies.length).toBe(1);
    expect(bodies[0]).toMatchObject({ base_url: BASE_URL, model: 'gpt-4o', language: 'fr' });
  });

  test('R86-T1: control, a host with both APIs sends the same settings', async ({ page }) => {
    const bodies = [];
    await openHarness(page, '', bodies);
    expect(await page.evaluate(() => typeof window.app.ui.settings.getSettingValue)).toBe('function');
    await configureAndAsk(page);
    await expect.poll(() => bodies.length).toBe(1);
    expect(bodies[0]).toMatchObject({ base_url: BASE_URL, model: 'gpt-4o', language: 'fr' });
  });
});
