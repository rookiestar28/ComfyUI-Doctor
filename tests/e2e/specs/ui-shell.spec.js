/**
 * Sidebar shell: title bar, status dot, page switch and GitHub link (rows SH-01 to SH-07 of the redesign).
 *
 * Every value is read as a computed style in the browser and compared with the design token it must come from
 * (a probe element carries `var(--token)` and its computed value is the expectation), in both themes, at the
 * sidebar's 560 px minimum width. Behavior that other specs already depend on stays pinned elsewhere; this file
 * adds the new contract: where the surface class goes, what the page switch announces, and that nothing overflows.
 */

import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { waitForDoctorReady } from '../utils/helpers.js';

// Specs run from the repository root (same convention as the other specs that read repository files).
const REPO_ROOT = process.cwd();
const THEMES = [['dark', 'inline-dark'], ['light', 'inline-light']];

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

async function openShell(page, palette = 'inline-dark') {
  await mockHost(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`test-harness.html?palette=${palette}`);
  await waitForDoctorReady(page, { timeout: 30000 });
  await expect(page.locator('#doctor-shell')).toBeVisible();
}

/** Computed value of `property` on an element that carries `property: expression` (an expectation from a token). */
function expectedValue(page, property, expression) {
  return page.evaluate(([prop, expr]) => {
    const probe = document.createElement('div');
    probe.style.setProperty(prop, expr);
    document.querySelector('#doctor-shell').appendChild(probe);
    const value = getComputedStyle(probe).getPropertyValue(prop);
    probe.remove();
    return value;
  }, [property, expression]);
}

function styleOf(page, selector, properties) {
  return page.locator(selector).first().evaluate((el, props) => {
    const computed = getComputedStyle(el);
    return Object.fromEntries(props.map((prop) => [prop, computed.getPropertyValue(prop)]));
  }, properties);
}

async function raiseError(page) {
  await page.evaluate(() => {
    window.__testMocks.api._triggerEvent('execution_error', {
      node_id: '7', node_type: 'KSampler', exception_type: 'RuntimeError',
      exception_message: 'shell dot probe', traceback: ['Traceback (most recent call last):', 'RuntimeError: shell dot probe'],
    });
  });
}

for (const [theme, palette] of THEMES) {
  test.describe(`sidebar shell, ${theme} theme`, () => {
    test.beforeEach(async ({ page }) => {
      await openShell(page, palette);
    });

    test('SH-01 the title bar is a glass bar pinned above the tab content', async ({ page }) => {
      const bar = await styleOf(page, '#doctor-shell-header', [
        'margin-top', 'margin-right', 'margin-bottom', 'margin-left', 'height', 'padding-top', 'padding-right',
        'padding-bottom', 'padding-left', 'border-top-left-radius', 'border-bottom-right-radius', 'background-color',
        'box-shadow', 'backdrop-filter', 'display', 'align-items', 'column-gap']);
      expect([bar['margin-top'], bar['margin-right'], bar['margin-bottom'], bar['margin-left']]).toEqual(['8px', '8px', '0px', '8px']);
      expect(bar.height).toBe('48px');
      expect([bar['padding-top'], bar['padding-right'], bar['padding-bottom'], bar['padding-left']]).toEqual(['0px', '8px', '0px', '14px']);
      expect(bar['border-top-left-radius']).toBe('16px');
      expect(bar['border-bottom-right-radius']).toBe('16px');
      expect(bar['background-color']).toBe(await expectedValue(page, 'background-color', 'var(--doctor-glass-face)'));
      expect(bar['box-shadow']).toBe(await expectedValue(page, 'box-shadow', 'var(--doctor-glass-shadow)'));
      expect(bar['backdrop-filter']).toBe(await expectedValue(page, 'backdrop-filter', 'var(--doctor-glass-blur)'));
      expect(bar.display).toBe('flex');
      expect(bar['align-items']).toBe('center');
      expect(bar['column-gap']).toBe('10px');
      expect(await page.locator('#doctor-shell-header').evaluate((el) => el.tagName)).toBe('HEADER');

      // D-7: the bar sits above the tab content and never overlaps it (content does not scroll under it).
      const geometry = await page.evaluate(() => {
        const root = document.querySelector('.doctor-sidebar-content').getBoundingClientRect();
        const header = document.querySelector('#doctor-shell-header').getBoundingClientRect();
        const content = document.querySelector('#doctor-tab-content').getBoundingClientRect();
        return { headerTop: header.top - root.top, headerBottom: header.bottom, contentTop: content.top, headerWidth: header.width, rootWidth: root.width };
      });
      expect(geometry.headerTop).toBe(8);
      expect(geometry.contentTop).toBeGreaterThanOrEqual(geometry.headerBottom);
      expect(geometry.rootWidth).toBe(560);
      expect(geometry.headerWidth).toBe(544);
    });

    test('SH-02 the status dot is 8 px and takes its colour from a state token, not from an inline style', async ({ page }) => {
      const dot = page.locator('#doctor-tab-status');
      await expect(dot).toHaveAttribute('role', 'img');
      await expect(dot).toHaveAttribute('data-state', 'ok');
      const okName = await dot.getAttribute('aria-label');
      expect(okName && okName.trim().length).toBeGreaterThan(0);
      const box = await dot.boundingBox();
      expect([Math.round(box.width), Math.round(box.height)]).toEqual([8, 8]);
      expect(await styleOf(page, '#doctor-tab-status', ['background-color']))
        .toEqual({ 'background-color': await expectedValue(page, 'background-color', 'var(--doctor-dot-ok)') });
      expect(await dot.evaluate((el) => /^(4px|50%)$/.test(getComputedStyle(el).borderTopLeftRadius))).toBe(true);
      expect(await dot.getAttribute('style')).toBeNull();

      await raiseError(page);
      await expect(dot).toHaveAttribute('data-state', 'error');
      expect(await styleOf(page, '#doctor-tab-status', ['background-color']))
        .toEqual({ 'background-color': await expectedValue(page, 'background-color', 'var(--doctor-dot-error)') });
      expect(await dot.getAttribute('aria-label')).not.toBe(okName);
      expect(await dot.getAttribute('style')).toBeNull();
    });

    test('SH-03 the title is 600 14/20 without an emoji and the version is a 11 px meta', async ({ page }) => {
      const title = page.locator('#doctor-shell-header h2');
      // The title is the host-provided `sidebar_doctor_title` text (the mock host serves its own English table).
      const mockTitle = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'tests', 'e2e', 'mocks', 'ui-text.json'), 'utf8')).en.sidebar_doctor_title;
      await expect(title).toHaveText(mockTitle);
      expect(await styleOf(page, '#doctor-shell-header h2', ['font-weight', 'font-size', 'line-height', 'color', 'white-space']))
        .toEqual({
          'font-weight': '600', 'font-size': '14px', 'line-height': '20px', 'white-space': 'nowrap',
          color: await expectedValue(page, 'color', 'var(--doctor-text-primary)'),
        });
      expect(await styleOf(page, '#doctor-sidebar-version', ['font-size', 'line-height', 'color']))
        .toEqual({
          'font-size': '11px', 'line-height': '14px',
          color: await expectedValue(page, 'color', 'var(--doctor-text-secondary)'),
        });
      expect(await page.locator('#doctor-shell-header').innerText()).not.toMatch(/\p{Extended_Pictographic}/u);
    });

    test('SH-04 the page switch is a segmented control with tab semantics', async ({ page }) => {
      const bar = page.locator('#doctor-tab-bar');
      await expect(bar).toHaveAttribute('role', 'tablist');
      expect((await bar.getAttribute('aria-label') || '').trim().length).toBeGreaterThan(0);
      expect(await styleOf(page, '#doctor-tab-bar', ['padding-top', 'padding-left', 'column-gap', 'border-top-left-radius', 'background-color']))
        .toEqual({
          'padding-top': '3px', 'padding-left': '3px', 'column-gap': '3px', 'border-top-left-radius': '10px',
          'background-color': await expectedValue(page, 'background-color', 'var(--doctor-seg-track)'),
        });

      const keys = page.locator('#doctor-tab-bar .doctor-tab-button');
      await expect(keys).toHaveCount(3);
      expect(await keys.evaluateAll((els) => els.map((el) => [el.tagName, el.getAttribute('role'), el.dataset.tabId, el.id]))).toEqual([
        ['BUTTON', 'tab', 'chat', 'doctor-tab-btn-chat'],
        ['BUTTON', 'tab', 'stats', 'doctor-tab-btn-stats'],
        ['BUTTON', 'tab', 'settings', 'doctor-tab-btn-settings'],
      ]);
      const selectedFace = await expectedValue(page, 'background-image', 'var(--doctor-seg-key-selected-face)');
      const idleFace = await expectedValue(page, 'background-image', 'var(--doctor-seg-key-face)');
      const selected = await styleOf(page, '#doctor-tab-btn-chat', ['height', 'min-width', 'border-top-left-radius', 'background-image', 'box-shadow', 'font-weight']);
      expect(selected.height).toBe('28px');
      expect(selected['min-width']).toBe('64px');
      expect(selected['border-top-left-radius']).toBe('7px');
      expect(selected['background-image']).toBe(selectedFace);
      expect(selected['box-shadow']).toBe(await expectedValue(page, 'box-shadow', 'var(--doctor-seg-key-selected-shadow)'));
      expect(selected['font-weight']).toBe('600');
      expect((await styleOf(page, '#doctor-tab-btn-stats', ['background-image']))['background-image']).toBe(idleFace);
      await expect(page.locator('#doctor-tab-btn-chat')).toHaveAttribute('aria-selected', 'true');
      await expect(page.locator('#doctor-tab-btn-chat')).toHaveAttribute('tabindex', '0');
      await expect(page.locator('#doctor-tab-btn-stats')).toHaveAttribute('aria-selected', 'false');
      await expect(page.locator('#doctor-tab-btn-stats')).toHaveAttribute('tabindex', '-1');
      await expect(page.locator('#doctor-tab-chat')).toHaveAttribute('role', 'tabpanel');
      await expect(page.locator('#doctor-tab-chat')).toHaveAttribute('aria-labelledby', 'doctor-tab-btn-chat');
      await expect(page.locator('#doctor-tab-btn-chat')).toHaveAttribute('aria-controls', 'doctor-tab-chat');
    });

    test('SH-04 a click and the keyboard move the selection and show the matching pane', async ({ page }) => {
      await page.locator('#doctor-tab-btn-stats').click();
      await expect(page.locator('#doctor-tab-btn-stats')).toHaveAttribute('aria-selected', 'true');
      await expect(page.locator('#doctor-tab-stats')).toBeVisible();
      await expect(page.locator('#doctor-tab-chat')).toBeHidden();

      await page.locator('#doctor-tab-btn-stats').focus();
      await page.keyboard.press('ArrowRight');
      await expect(page.locator('#doctor-tab-btn-settings')).toHaveAttribute('aria-selected', 'true');
      await expect(page.locator('#doctor-tab-btn-settings')).toBeFocused();
      await expect(page.locator('#doctor-tab-settings')).toBeVisible();
      await page.keyboard.press('ArrowRight');
      await expect(page.locator('#doctor-tab-btn-chat')).toBeFocused();
      await page.keyboard.press('End');
      await expect(page.locator('#doctor-tab-btn-settings')).toBeFocused();
      await page.keyboard.press('Home');
      await expect(page.locator('#doctor-tab-btn-chat')).toBeFocused();
      await page.keyboard.press('ArrowLeft');
      await expect(page.locator('#doctor-tab-btn-settings')).toBeFocused();
      await expect(page.locator('#doctor-tab-btn-settings')).toHaveAttribute('tabindex', '0');
      await expect(page.locator('#doctor-tab-btn-chat')).toHaveAttribute('tabindex', '-1');
    });

    test('SH-05 the GitHub link is a secondary button with the product name and a 14 px external icon', async ({ page }) => {
      const link = page.locator('#doctor-sidebar-github-link');
      await expect(link).toHaveText('GitHub');
      await expect(link).toHaveAttribute('target', '_blank');
      await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
      expect(await link.getAttribute('href')).toMatch(/^https:\/\//);
      await expect(link).toHaveClass(/doctor-btn/);
      const style = await styleOf(page, '#doctor-sidebar-github-link', ['height', 'border-top-left-radius', 'color', 'background-image', 'display', 'column-gap']);
      expect(style.height).toBe('32px');
      expect(style['border-top-left-radius']).toBe('7px');
      expect(style.color).toBe(await expectedValue(page, 'color', 'var(--doctor-btn-tinted-text)'));
      expect(style['background-image']).toBe(await expectedValue(page, 'background-image', 'var(--doctor-btn-secondary-face)'));
      const icon = link.locator('svg');
      await expect(icon).toHaveCount(1);
      await expect(icon).toHaveAttribute('aria-hidden', 'true');
      const box = await icon.boundingBox();
      expect([Math.round(box.width), Math.round(box.height)]).toEqual([14, 14]);
    });

    test('SH-06 and SH-07 the page has 16 px padding and sits on the base surface', async ({ page }) => {
      expect(await styleOf(page, '#doctor-tab-content', ['padding-top', 'padding-right', 'padding-left', 'overflow', 'min-height', 'box-sizing']))
        .toEqual({
          'padding-top': '16px', 'padding-right': '16px', 'padding-left': '16px', overflow: 'hidden', 'min-height': '0px', 'box-sizing': 'border-box',
        });
      const root = await styleOf(page, '.doctor-sidebar-content', ['padding-top', 'padding-left', 'background-color', 'min-width']);
      expect(root['padding-top']).toBe('0px');
      expect(root['padding-left']).toBe('0px');
      expect(root['min-width']).toBe('560px');
      expect(root['background-color']).toBe(await expectedValue(page, 'background-color', 'var(--doctor-surface-base)'));
    });

    test('the surface class is on the shell wrapper and the restyled chat pane only, and legacy tab content keeps its own font and colour', async ({ page }) => {
      // The surface class is on the shell wrapper, the chat pane and the floating panel root (`#doctor-sidebar`); the statistics and settings panes
      // are not created before their tabs are opened, and the sidebar column roots stay without it. The owners are compared as a set (sorted): the
      // order of the two mount points in the document is not what this pins, the exact members are (the same shape as ui-theme-wiring.spec.js).
      const owners = await page.evaluate(() => [...document.querySelectorAll('.doctor-surface')].map((el) => el.id || el.className));
      expect([...owners].sort()).toEqual(['doctor-shell', 'doctor-sidebar', 'doctor-tab-chat']);
      const state = await page.evaluate(() => {
        const root = document.querySelector('.doctor-sidebar-content');
        const content = document.querySelector('#doctor-tab-content');
        return {
          rootHasSurface: root.classList.contains('doctor-surface'),
          rootHasTokens: root.classList.contains('doctor-ui'),
          panesWithSurface: [...document.querySelectorAll('.doctor-tab-pane')].filter((pane) => pane.classList.contains('doctor-surface')).map((pane) => pane.id),
          contentInside: Boolean(content.closest('.doctor-surface')),
          contentFont: getComputedStyle(content).fontSize,
        };
      });
      expect(state).toMatchObject({ rootHasSurface: false, rootHasTokens: true, panesWithSurface: ['doctor-tab-chat'], contentInside: false });
      expect(state.contentFont).not.toBe('13px');
    });
  });
}

test.describe('sidebar shell, version label', () => {
  // The boards draw the bare version ("2.2.1"). An unknown version hides the label instead of showing a placeholder.
  for (const [name, meta, expected] of [
    ['a known version is shown bare, without a prefix', { version: '2.2.1' }, '2.2.1'],
    ['a version that arrives with a leading v is shown without it', { version: 'v2.2.1' }, '2.2.1'],
  ]) {
    test(name, async ({ page }) => {
      await page.addInitScript((value) => { window.__testDoctorMeta = value; }, meta);
      await openShell(page);
      const version = page.locator('#doctor-sidebar-version');
      await expect(version).toHaveText(expected);
      await expect(version).toBeVisible();
      expect(await version.evaluate((el) => el.hidden)).toBe(false);
      expect(await page.locator('#doctor-shell-header').innerText()).not.toContain('v?');
    });
  }

  for (const [name, meta] of [
    ['an unknown version hides the label', null],
    ['a version reported as "unknown" hides the label', { version: 'unknown' }],
  ]) {
    test(name, async ({ page }) => {
      if (meta) await page.addInitScript((value) => { window.__testDoctorMeta = value; }, meta);
      await openShell(page);
      const version = page.locator('#doctor-sidebar-version');
      await expect(version).toBeHidden();
      expect(await version.evaluate((el) => el.hidden)).toBe(true);
      // `hidden` must really remove the box: no display rule of the design stylesheet may override it.
      expect(await version.evaluate((el) => getComputedStyle(el).display)).toBe('none');
      const text = await page.locator('#doctor-shell-header').innerText();
      expect(text).not.toContain('v?');
      expect(text).not.toMatch(/\bv\d/);
    });
  }
});

test.describe('sidebar shell, languages', () => {
  const languages = ['en', 'de', 'ja', 'zh_TW'];
  for (const lang of languages) {
    test(`the title bar does not overflow at 560 px in ${lang}`, async ({ page }) => {
      const uiText = Object.fromEntries(languages.map((code) => [code,
        JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'i18n_data', `${code}.json`), 'utf8')).ui_text]));
      await page.route('**/mocks/ui-text.json', (route) => route.fulfill({
        status: 200, contentType: 'application/json', body: JSON.stringify(uiText),
      }));
      await page.addInitScript((code) => {
        localStorage.setItem('mock_comfyui_setting:Doctor.General.Language', code);
      }, lang);
      await openShell(page);
      await expect(page.locator('#doctor-tab-btn-chat')).toHaveText(uiText[lang].tab_chat);
      const fit = await page.evaluate(() => {
        const header = document.querySelector('#doctor-shell-header');
        const root = document.querySelector('.doctor-sidebar-content');
        const children = [...header.children].map((el) => {
          const box = el.getBoundingClientRect();
          return { id: el.id || el.tagName, left: box.left, right: box.right };
        });
        return {
          headerOverflow: header.scrollWidth - header.clientWidth,
          rootOverflow: root.scrollWidth - root.clientWidth,
          pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          headerRight: header.getBoundingClientRect().right,
          lastRight: Math.max(...children.map((child) => child.right)),
          title: document.querySelector('#doctor-shell-header h2').getBoundingClientRect().height,
        };
      });
      expect(fit.headerOverflow).toBeLessThanOrEqual(0);
      expect(fit.rootOverflow).toBeLessThanOrEqual(0);
      expect(fit.lastRight).toBeLessThanOrEqual(fit.headerRight);
      expect(fit.title).toBe(20);
    });
  }
});
