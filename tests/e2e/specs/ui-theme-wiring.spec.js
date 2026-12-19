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

test.describe('the stylesheet changes nothing visible until a surface opts in', () => {
  // The stylesheet must not restyle anything that has not opted in: the roots carry `.doctor-ui` (tokens only),
  // and only a slice's own root carries `.doctor-surface`. Legacy rules such as `.doctor-card` and `.doctor-select`
  // share names with the primitives, so they are measured with the link present and again with the link removed.
  // F21 is the first slice to opt in: the sidebar shell wrapper `#doctor-shell` carries the class and the sidebar root
  // sits on the base surface. F22 adds the chat pane `#doctor-tab-chat`, F24 adds the settings pane `#doctor-tab-settings`. Those are
  // the declared differences below; everything else stays equal. No pane is legacy any more, so the settings pane is measured with its
  // declared differences removed from the comparison (the base font and colour of a surface, and the width and padding that plan
  // section 39 gives every surface pane), and those differences are asserted positively; the floating panel and the probes stay the
  // legacy references.
  // What a surface pane legitimately changes: its base font and colour, and (plan section 39) its box, which reaches 16 px into the page padding.
  const SURFACE_PANE_DECLARED = ['font-size', 'line-height', 'font-family', 'color', 'width', 'padding-left'];
  const PROPS = [
    'font-size', 'line-height', 'font-family', 'font-weight', 'color', 'background-color', 'background-image',
    'padding-top', 'padding-left', 'border-top-width', 'border-top-left-radius', 'row-gap', 'display',
    'box-shadow', 'width', 'transition-duration', 'overscroll-behavior-y',
  ];

  test('computed styles of the roots and of legacy elements are equal with and without the link', async ({ page }) => {
    await mockHost(page);
    await page.emulateMedia({ reducedMotion: 'reduce', forcedColors: 'none' });
    await page.goto('test-harness.html');
    await waitForDoctorReady(page, { timeout: 30000 });
    // The chat pane (restyled by F22) is the default; the settings pane is created when its tab is opened.
    await page.click('.doctor-tab-button[data-tab-id="settings"]');
    await page.locator('#doctor-tab-settings').waitFor();

    const result = await page.evaluate(async (props) => {
      // Probes for legacy names that no element uses today, placed where the legacy styles would reach them.
      const sidebar = document.querySelector('.doctor-sidebar-content');
      const panel = document.querySelector('#doctor-sidebar');
      const mark = (parent, tag, className, id) => {
        const el = document.createElement(tag);
        el.className = className;
        el.id = id;
        el.textContent = 'x';
        parent.appendChild(el);
        return el;
      };
      mark(sidebar, 'div', 'doctor-card', 'probe-sidebar-card');
      mark(sidebar, 'select', 'doctor-select', 'probe-sidebar-select');
      mark(panel, 'div', 'doctor-card', 'probe-panel-card');
      mark(panel, 'select', 'doctor-select', 'probe-panel-select');
      mark(panel, 'button', 'doctor-btn', 'probe-panel-btn');
      const targets = {
        sidebarRoot: sidebar,
        panelRoot: panel,
        legacyCard: panel.querySelector('.doctor-card:not(#probe-panel-card)'),
        legacyCardBody: panel.querySelector('.doctor-card-body'),
        probeSidebarCard: document.getElementById('probe-sidebar-card'),
        probeSidebarSelect: document.getElementById('probe-sidebar-select'),
        probePanelCard: document.getElementById('probe-panel-card'),
        probePanelSelect: document.getElementById('probe-panel-select'),
        probePanelBtn: document.getElementById('probe-panel-btn'),
        settingsPane: sidebar.querySelector('#doctor-tab-settings'),
        chatPane: sidebar.querySelector('#doctor-tab-chat'),
        sidebarContent: sidebar.querySelector('#doctor-tab-content'),
      };
      const missing = Object.entries(targets).filter(([, el]) => !el).map(([name]) => name);
      const read = () => Object.fromEntries(Object.entries(targets).filter(([, el]) => el).map(([name, el]) => {
        const computed = getComputedStyle(el);
        return [name, Object.fromEntries(props.map((prop) => [prop, computed.getPropertyValue(prop)]))];
      }));
      const shell = document.querySelector('#doctor-shell');
      const readShell = () => ({ fontSize: getComputedStyle(shell).fontSize, lineHeight: getComputedStyle(shell).lineHeight });
      const chat = document.querySelector('#doctor-tab-chat');
      const readChat = () => ({ fontSize: getComputedStyle(chat).fontSize, lineHeight: getComputedStyle(chat).lineHeight });
      const settings = document.querySelector('#doctor-tab-settings');
      const readSettings = () => ({ fontSize: getComputedStyle(settings).fontSize, lineHeight: getComputedStyle(settings).lineHeight });
      // The base face (font family and colour) that every surface takes from the same rule: read for both panes so that they are compared with each other.
      const readFaces = () => ({
        settings: { fontFamily: getComputedStyle(settings).fontFamily, color: getComputedStyle(settings).color },
        chat: { fontFamily: getComputedStyle(chat).fontFamily, color: getComputedStyle(chat).color },
      });
      const link = document.getElementById('doctor-theme-styles');
      const withSheet = { loaded: Boolean(link?.sheet), values: read(), shell: readShell(), chat: readChat(), settings: readSettings(), faces: readFaces() };
      link.remove();
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const withoutSheet = { loaded: Boolean(document.getElementById('doctor-theme-styles')), values: read(), shell: readShell(), chat: readChat(), settings: readSettings(), faces: readFaces() };
      return { missing, withSheet, withoutSheet };
    }, PROPS);

    expect(result.missing).toEqual([]);
    expect(result.withSheet.loaded).toBe(true);
    expect(result.withoutSheet.loaded).toBe(false);
    // A target that resolves in neither run would compare two empty values: the settings pane must be there.
    expect(Object.keys(result.withSheet.values)).toContain('settingsPane');
    expect(Object.keys(result.withoutSheet.values)).toContain('settingsPane');
    expect(Object.keys(result.withoutSheet.values).sort()).toEqual(Object.keys(result.withSheet.values).sort());
    for (const [name, values] of Object.entries(result.withSheet.values)) {
      // The chat pane opted in (F22): its difference is declared and asserted below, not compared here.
      if (name === 'chatPane') continue;
      // The settings pane opted in (F24): every property except the declared ones is still compared; the declared ones are asserted below.
      if (name === 'settingsPane') {
        const compared = (all) => Object.fromEntries(Object.entries(all).filter(([prop]) => !SURFACE_PANE_DECLARED.includes(prop)));
        expect(compared(values), `${name} with the link vs without it (declared differences removed)`).toEqual(compared(result.withoutSheet.values[name]));
        continue;
      }
      // F21 declares one difference: the sidebar root sits on the base surface once the stylesheet is there.
      const [withLink, withoutLink] = name === 'sidebarRoot'
        ? [{ ...values, 'background-color': undefined }, { ...result.withoutSheet.values[name], 'background-color': undefined }]
        : [values, result.withoutSheet.values[name]];
      expect(withLink, `${name} with the link vs without it`).toEqual(withoutLink);
    }
    // The declared differences are real with the link and absent without it, so the exemption cannot hide a missing rule.
    expect(result.withSheet.values.sidebarRoot['background-color']).toBe('rgb(23, 24, 27)');
    expect(result.withoutSheet.values.sidebarRoot['background-color']).not.toBe('rgb(23, 24, 27)');
    expect(result.withSheet.shell).toEqual({ fontSize: '13px', lineHeight: '18px' });
    expect(result.withoutSheet.shell.fontSize).not.toBe('13px');
    expect(result.withoutSheet.shell.lineHeight).not.toBe('18px');
    expect(result.withSheet.chat).toEqual({ fontSize: '13px', lineHeight: '18px' });
    expect(result.withoutSheet.chat.fontSize).not.toBe('13px');
    expect(result.withoutSheet.chat.lineHeight).not.toBe('18px');
    expect(result.withSheet.settings).toEqual({ fontSize: '13px', lineHeight: '18px' });
    expect(result.withoutSheet.settings.fontSize).not.toBe('13px');
    expect(result.withoutSheet.settings.lineHeight).not.toBe('18px');
    // The font family and colour left out of the comparison are asserted here: both surfaces take them from the same rule, so with the link the settings
    // pane equals the chat pane (nothing is hard-coded), and without the link each differs from what it has with the link, as the size and line height do.
    expect(result.withSheet.faces.settings).toEqual(result.withSheet.faces.chat);
    expect(result.withoutSheet.faces.settings.fontFamily).not.toBe(result.withSheet.faces.settings.fontFamily);
    expect(result.withoutSheet.faces.settings.color).not.toBe(result.withSheet.faces.settings.color);
    expect(result.withSheet.values.settingsPane.width).toBe('560px');
    expect(result.withSheet.values.settingsPane['padding-left']).toBe('16px');
    expect(result.withoutSheet.values.settingsPane.width).not.toBe('560px');
    expect(result.withoutSheet.values.settingsPane['padding-left']).toBe('0px');
    // Only the shell wrapper, the chat pane and the settings pane carry the surface class (the floating panel has none yet, and the statistics pane
    // is not created before its tab is opened), and the roots keep the token class.
    expect(await page.locator('.doctor-surface').evaluateAll((els) => els.map((el) => el.id))).toEqual(['doctor-shell', 'doctor-tab-chat', 'doctor-tab-settings']);
    expect(await page.locator('#doctor-sidebar.doctor-surface, #doctor-sidebar .doctor-surface').count()).toBe(0);
    expect(await page.locator('.doctor-sidebar-content.doctor-ui, #doctor-sidebar.doctor-ui').count()).toBe(2);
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
