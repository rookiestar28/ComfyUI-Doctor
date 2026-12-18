/**
 * Doctor design stylesheet and host theme wiring.
 *
 * The stylesheet loads whether or not Error Boundaries are enabled, the first render happens after it
 * has loaded, a second setup neither adds a link nor waits for the cap, and every Doctor-owned root follows
 * the host palette through each detection lane, including a change after load.
 */

import { test, expect } from '@playwright/test';
import { waitForDoctorReady } from '../utils/helpers.js';

const STYLE_ID = 'doctor-theme-styles';

async function mockHost(page) {
  await page.route('**/scripts/app.js', (route) => route.fulfill({
    status: 200, contentType: 'application/javascript', body: 'export const app = window.app;',
  }));
  await page.route('**/scripts/api.js', (route) => route.fulfill({
    status: 200, contentType: 'application/javascript', body: 'export const api = window.api;',
  }));
  await page.route('**/doctor/provider_defaults', (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: '{}',
  }));
}

async function themeOf(page, selector) {
  return page.locator(selector).first().getAttribute('data-doctor-theme');
}

test.describe('Doctor design stylesheet', () => {
  test.beforeEach(async ({ page }) => {
    await mockHost(page);
  });

  test('loads with Error Boundaries disabled and styles the roots', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('mock_comfyui_setting:Doctor.General.ErrorBoundaries', 'false');
    });
    await page.goto('test-harness.html');
    await waitForDoctorReady(page, { timeout: 30000 });

    // The conditional error-boundary stylesheet must be absent, proving the design link is independent of it.
    await expect(page.locator('link[href$="error_boundary.css"]')).toHaveCount(0);
    await expect(page.locator(`link#${STYLE_ID}`)).toHaveCount(1);
    expect(await page.evaluate((id) => Boolean(document.getElementById(id).sheet), STYLE_ID)).toBe(true);

    const root = page.locator('.doctor-sidebar-content');
    await expect(root).toHaveClass(/doctor-ui/);
    // A token resolves on the root only when the stylesheet is applied to it.
    expect(await root.evaluate((el) => getComputedStyle(el).getPropertyValue('--doctor-radius-control').trim())).toBe('7px');
  });

  test('the first sidebar render happens after the stylesheet has loaded', async ({ page }) => {
    await page.addInitScript(() => {
      window.__stylesheetStateAtFirstRender = null;
      const observer = new MutationObserver(() => {
        if (window.__stylesheetStateAtFirstRender !== null) return;
        if (!document.querySelector('.doctor-sidebar-content')) return;
        const link = document.getElementById('doctor-theme-styles');
        window.__stylesheetStateAtFirstRender = link ? Boolean(link.sheet) : 'no-link';
        observer.disconnect();
      });
      observer.observe(document, { childList: true, subtree: true });
    });
    await page.goto('test-harness.html');
    await waitForDoctorReady(page, { timeout: 30000 });
    expect(await page.evaluate(() => window.__stylesheetStateAtFirstRender)).toBe(true);
  });

  test('a second setup adds no second link and does not take the wait cap', async ({ page }) => {
    await page.goto('test-harness.html');
    await waitForDoctorReady(page, { timeout: 30000 });
    const result = await page.evaluate(async () => {
      const { ensureThemeStylesheet, STYLESHEET_WAIT_MS } = await import('/web/utils/doctor_theme.js');
      const started = performance.now();
      const state = await ensureThemeStylesheet(document, new URL('/web/doctor.js', location.href).href);
      return {
        state,
        elapsed: performance.now() - started,
        cap: STYLESHEET_WAIT_MS,
        links: document.querySelectorAll('link#doctor-theme-styles').length,
      };
    });
    expect(result.state).toBe('existing');
    expect(result.links).toBe(1);
    expect(result.elapsed).toBeLessThan(result.cap / 4);
  });
});

test.describe('Doctor roots follow the host palette', () => {
  const lanes = [
    ['inline-light', 'light'],
    ['inline-dark', 'dark'],
    ['body-dark', 'dark'],
    ['bg-light', 'light'],
    ['bg-dark', 'dark'],
    ['none', 'dark'],
  ];

  for (const [palette, expected] of lanes) {
    test(`palette ${palette} gives ${expected} on the sidebar and the floating panel`, async ({ page }) => {
      await mockHost(page);
      await page.goto(`test-harness.html?palette=${palette}`);
      await waitForDoctorReady(page, { timeout: 30000 });
      await expect.poll(() => themeOf(page, '.doctor-sidebar-content')).toBe(expected);
      await expect.poll(() => themeOf(page, '#doctor-sidebar')).toBe(expected);
    });
  }

  test('a palette change after load re-themes every root', async ({ page }) => {
    await mockHost(page);
    await page.goto('test-harness.html?palette=inline-dark');
    await waitForDoctorReady(page, { timeout: 30000 });
    await expect.poll(() => themeOf(page, '.doctor-sidebar-content')).toBe('dark');

    // dark -> light -> dark first, then the other lanes; each step checks the attribute and a computed style
    // (the surface token differs per theme) on both registered roots.
    const surface = { light: '#f5f5f7', dark: '#17181b' };
    const tokenOf = (selector) => page.locator(selector).first().evaluate(
      (el) => getComputedStyle(el).getPropertyValue('--doctor-surface-base').trim());
    for (const [palette, expected] of [['inline-light', 'light'], ['inline-dark', 'dark'], ['body-dark', 'dark'],
      ['bg-light', 'light'], ['bg-dark', 'dark'], ['inline-light', 'light'], ['inline-dark', 'dark']]) {
      await page.evaluate((name) => window.__setHostPalette(name), palette);
      for (const selector of ['.doctor-sidebar-content', '#doctor-sidebar']) {
        await expect.poll(() => themeOf(page, selector), { message: `${palette} ${selector}` }).toBe(expected);
        await expect.poll(() => tokenOf(selector), { message: `${palette} ${selector} token` }).toBe(surface[expected]);
      }
    }
  });

  test('the light set changes the surface token and keeps the base tokens', async ({ page }) => {
    await mockHost(page);
    await page.goto('test-harness.html?palette=inline-light');
    await waitForDoctorReady(page, { timeout: 30000 });
    await expect.poll(() => themeOf(page, '.doctor-sidebar-content')).toBe('light');
    const read = (token) => page.locator('.doctor-sidebar-content').evaluate(
      (el, name) => getComputedStyle(el).getPropertyValue(name).trim(), token);
    expect(await read('--doctor-surface-base')).toBe('#f5f5f7');
    expect(await read('--doctor-radius-control')).toBe('7px');
    await page.evaluate(() => window.__setHostPalette('inline-dark'));
    await expect.poll(() => read('--doctor-surface-base')).toBe('#17181b');
  });
});
