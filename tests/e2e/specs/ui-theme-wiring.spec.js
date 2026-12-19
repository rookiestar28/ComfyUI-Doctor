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
  // section 39 gives every surface pane), and those differences are asserted positively. The floating panel is no longer a legacy
  // reference (F25): it leaves the equality loop, the primitives it now receives are asserted against the same primitives in a
  // restyled pane, and the removed legacy names are proved gone by probes outside any surface.
  // What a surface pane legitimately changes: its base font and colour, and (plan section 39) its box, which reaches 16 px into the page padding.
  const SURFACE_PANE_DECLARED = ['font-size', 'line-height', 'font-family', 'color', 'width', 'padding-left'];
  const PROPS = [
    'font-size', 'line-height', 'font-family', 'font-weight', 'color', 'background-color', 'background-image',
    'padding-top', 'padding-left', 'border-top-width', 'border-top-left-radius', 'row-gap', 'display',
    'box-shadow', 'width', 'transition-duration', 'overscroll-behavior-y',
  ];
  // F25: the primitives a surface root gives its descendants. `width` is left out: it follows the container (the panel is 372 px, a pane 528 px).
  const PRIMITIVE_PROPS = PROPS.filter((prop) => prop !== 'width');
  // F25: the panel's PN-01 box, asserted with the link (the geometry itself is pinned per element in ui-panel.spec.js).
  const PANEL_BOX_PROPS = ['width', 'border-top-left-radius', 'padding-top', 'padding-left', 'row-gap'];
  // F25: the legacy names that the panel's old style block declared, with the tag each was used on. Derived from the removed rules
  // (`.doctor-header`, `.doctor-title`, `.doctor-close`, `.doctor-content`, `.doctor-card` and `.doctor-card.error`, `.doctor-card-title`,
  // `.doctor-card-body`, `.doctor-action-btn`, `.doctor-status-dot` and `.doctor-status-dot.active`); the property list covers what those rules declared.
  const LEGACY_NAMES = [
    ['div', 'doctor-header'], ['div', 'doctor-title'], ['button', 'doctor-close'], ['div', 'doctor-content'], ['div', 'doctor-card'],
    ['div', 'doctor-card error'], ['div', 'doctor-card-title'], ['div', 'doctor-card-body'], ['button', 'doctor-action-btn'],
    ['span', 'doctor-status-dot'], ['span', 'doctor-status-dot active'],
  ];
  const LEGACY_PROPS = [
    ...PROPS, 'margin-top', 'margin-bottom', 'border-top-style', 'border-top-color', 'border-left-width', 'border-left-color', 'border-bottom-width',
    'cursor', 'text-transform', 'letter-spacing', 'justify-content', 'align-items', 'column-gap', 'flex-grow', 'overflow-y', 'text-align', 'height',
  ];

  test('computed styles of the roots and of legacy elements are equal with and without the link', async ({ page }) => {
    await mockHost(page);
    await page.emulateMedia({ reducedMotion: 'reduce', forcedColors: 'none' });
    await page.goto('test-harness.html');
    await waitForDoctorReady(page, { timeout: 30000 });
    // The chat pane (restyled by F22) is the default; the settings pane is created when its tab is opened.
    await page.click('.doctor-tab-button[data-tab-id="settings"]');
    await page.locator('#doctor-tab-settings').waitFor();

    const result = await page.evaluate(async ({ props, primitiveProps, boxProps, legacyProps, LEGACY_NAMES_IN }) => {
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
      // F25: the same three primitives inside the panel root and inside the chat pane (a restyled surface), and one element per removed
      // legacy name on the body (outside every surface) beside a plain element of each tag.
      const chatForProbes = sidebar.querySelector('#doctor-tab-chat');
      // The three probes of each side sit inside a plain block wrapper: a direct child of the panel root (a flex or grid container, it has a
      // row gap) would be blockified into a flex item and compute a different `display` than the same primitive in the block-level chat pane,
      // for a reason that has nothing to do with the theme. The wrappers are asserted to be blocks below.
      const panelWrap = mark(panel, 'div', '', 'probe-panel-wrap');
      const chatWrap = mark(chatForProbes, 'div', '', 'probe-chat-wrap');
      mark(panelWrap, 'div', 'doctor-card', 'probe-panel-card');
      mark(panelWrap, 'select', 'doctor-select', 'probe-panel-select');
      mark(panelWrap, 'button', 'doctor-btn', 'probe-panel-btn');
      mark(chatWrap, 'div', 'doctor-card', 'probe-chat-card');
      mark(chatWrap, 'select', 'doctor-select', 'probe-chat-select');
      mark(chatWrap, 'button', 'doctor-btn', 'probe-chat-btn');
      LEGACY_NAMES_IN.forEach(([tag, className], index) => mark(document.body, tag, className, `probe-legacy-${index}`));
      ['div', 'button', 'span'].forEach((tag) => mark(document.body, tag, '', `probe-plain-${tag}`));
      const targets = {
        sidebarRoot: sidebar,
        probeSidebarCard: document.getElementById('probe-sidebar-card'),
        probeSidebarSelect: document.getElementById('probe-sidebar-select'),
        settingsPane: sidebar.querySelector('#doctor-tab-settings'),
        chatPane: sidebar.querySelector('#doctor-tab-chat'),
        sidebarContent: sidebar.querySelector('#doctor-tab-content'),
      };
      const byId = (id) => document.getElementById(id);
      const primitives = (prefix) => ({ card: byId(`probe-${prefix}-card`), select: byId(`probe-${prefix}-select`), btn: byId(`probe-${prefix}-btn`) });
      const legacyElements = Object.fromEntries(LEGACY_NAMES_IN.map(([tag, className], index) => [`${tag}.${className}`, byId(`probe-legacy-${index}`)]));
      const plainElements = { div: byId('probe-plain-div'), button: byId('probe-plain-button'), span: byId('probe-plain-span') };
      const missing = [
        ...Object.entries(targets), ...Object.entries(primitives('panel')), ...Object.entries(primitives('chat')),
        ...Object.entries(legacyElements), ...Object.entries(plainElements),
      ].filter(([, el]) => !el).map(([name]) => name);
      const read = () => Object.fromEntries(Object.entries(targets).filter(([, el]) => el).map(([name, el]) => {
        const computed = getComputedStyle(el);
        return [name, Object.fromEntries(props.map((prop) => [prop, computed.getPropertyValue(prop)]))];
      }));
      const readSet = (elements, list) => Object.fromEntries(Object.entries(elements).map(([name, el]) => {
        const computed = getComputedStyle(el);
        return [name, Object.fromEntries(list.map((prop) => [prop, computed.getPropertyValue(prop)]))];
      }));
      const readF25 = () => ({
        panelBox: readSet({ panelRoot: panel }, boxProps).panelRoot,
        wrapperDisplay: { panel: getComputedStyle(panelWrap).display, chat: getComputedStyle(chatWrap).display },
        panelPrimitives: readSet(primitives('panel'), primitiveProps),
        chatPrimitives: readSet(primitives('chat'), primitiveProps),
        legacy: readSet(legacyElements, legacyProps),
        plain: readSet(plainElements, legacyProps),
      });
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
        panel: { fontFamily: getComputedStyle(panel).fontFamily, color: getComputedStyle(panel).color, fontSize: getComputedStyle(panel).fontSize, lineHeight: getComputedStyle(panel).lineHeight },
      });
      const link = document.getElementById('doctor-theme-styles');
      const withSheet = { loaded: Boolean(link?.sheet), values: read(), shell: readShell(), chat: readChat(), settings: readSettings(), faces: readFaces(), f25: readF25() };
      link.remove();
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const withoutSheet = { loaded: Boolean(document.getElementById('doctor-theme-styles')), values: read(), shell: readShell(), chat: readChat(), settings: readSettings(), faces: readFaces(), f25: readF25() };
      return { missing, withSheet, withoutSheet };
    }, { props: PROPS, primitiveProps: PRIMITIVE_PROPS, boxProps: PANEL_BOX_PROPS, legacyProps: LEGACY_PROPS, LEGACY_NAMES_IN: LEGACY_NAMES });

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
    // F25 (soft assertions: one RED log names every failing assertion of this block, and a failure still fails the test): the floating panel is a surface. With the link its root shows the PN-01 box and the same base face as the chat pane; without
    // the link it shows neither the face nor that box (the plain panel). The face is the declared difference of every surface root.
    expect.soft(result.withSheet.f25.panelBox).toEqual({
      width: '372px', 'border-top-left-radius': '16px', 'padding-top': '8px', 'padding-left': '8px', 'row-gap': '8px',
    });
    expect.soft(result.withSheet.faces.panel).toEqual({ ...result.withSheet.faces.chat, fontSize: '13px', lineHeight: '18px' });
    expect.soft(result.withoutSheet.faces.panel.fontSize).not.toBe('13px');
    expect.soft(result.withoutSheet.faces.panel.fontFamily).not.toBe(result.withSheet.faces.panel.fontFamily);
    expect.soft(result.withoutSheet.faces.panel.color).not.toBe(result.withSheet.faces.panel.color);
    // With the link each primitive inside the panel computes exactly what the same primitive computes in the chat pane, and that is not
    // what the plain element computes without the link: the comparison cannot pass by both sides being unstyled.
    expect.soft(result.withSheet.f25.wrapperDisplay, 'the probe wrappers are plain blocks, so no probe is a flex item').toEqual({ panel: 'block', chat: 'block' });
    expect.soft(result.withoutSheet.f25.wrapperDisplay).toEqual({ panel: 'block', chat: 'block' });
    for (const name of ['card', 'select', 'btn']) {
      expect.soft(result.withSheet.f25.panelPrimitives[name], `panel ${name} with the link vs the chat pane's`).toEqual(result.withSheet.f25.chatPrimitives[name]);
      expect.soft(result.withoutSheet.f25.panelPrimitives[name], `panel ${name} without the link`).not.toEqual(result.withSheet.f25.panelPrimitives[name]);
    }
    // The removed legacy names are gone: outside every surface each one computes what a plain element of its tag computes, with the link and
    // without it (the old rules were unscoped, so a surviving rule would show here). The panel source guard (test_f25_panel_contract.py)
    // proves the same from the source.
    for (const [key, values] of Object.entries(result.withSheet.f25.legacy)) {
      const tag = key.split('.')[0];
      expect.soft(values, `legacy ${key} with the link vs a plain ${tag}`).toEqual(result.withSheet.f25.plain[tag]);
      expect.soft(result.withoutSheet.f25.legacy[key], `legacy ${key} without the link vs a plain ${tag}`).toEqual(result.withoutSheet.f25.plain[tag]);
    }
    // Only the shell wrapper, the chat pane, the settings pane and (F25) the floating panel root carry the surface class (the statistics pane is
    // not created before its tab is opened), and the roots keep the token class. The ids are compared as a set (sorted), because the order of the
    // two mount points in the document is not what this pins; the count and the exact members are.
    expect.soft((await page.locator('.doctor-surface').evaluateAll((els) => els.map((el) => el.id))).sort())
      .toEqual(['doctor-shell', 'doctor-sidebar', 'doctor-tab-chat', 'doctor-tab-settings']);
    // The panel root carries the class itself and none of its descendants does: the primitives reach the panel's children through the root.
    expect.soft(await page.locator('#doctor-sidebar.doctor-surface').count()).toBe(1);
    expect.soft(await page.locator('#doctor-sidebar .doctor-surface').count()).toBe(0);
    expect.soft(await page.locator('.doctor-sidebar-content.doctor-ui, #doctor-sidebar.doctor-ui').count()).toBe(2);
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
