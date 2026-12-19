/**
 * Settings tab restyle, part 1 (rows SE-01 to SE-07 of the redesign, board 04 for dark; light follows board 05's rules).
 *
 * Written before the markup exists (pins first), against the board's numbers and not against the current CSS. Every value
 * is a computed style or a box measured in the browser, in both themes, at the sidebar's 560 px minimum width. Part 2 (the
 * key store SE-08, the locked and corrupt banner SE-09, the API key tip, the language sweep) follows in its own commit.
 *
 * HOOK CONTRACT (the markup the production commit must provide; every existing id that another spec uses stays):
 *   pane     #doctor-tab-settings        gets class doctor-surface
 *   panel    #doctor-settings-panel      the one child of the pane (flex column, gap 20, no padding); its visible direct
 *                                        children, in board order:
 *     #doctor-settings-header            SE-01  h1#doctor-settings-title, 32 px row
 *     section[data-group="general"]      SE-02..SE-04  h3.doctor-settings-group__heading + .doctor-settings-card
 *     section[data-group="ai"]           SE-05
 *     section[data-group="privacy"]      SE-06
 *     #doctor-settings-save-row          SE-07  #doctor-save-settings-btn.doctor-btn--primary at the right (D-10: no chip)
 *     details#doctor-key-store-section   SE-08/09  (part 2)
 * Inside a card (.doctor-settings-card, a grid `minmax(0,1fr) 260px`, column gap 12, padding 4px 16px) the cells are flat
 * children, as on the board: `.doctor-settings-label[data-setting-label="<key>"]`, `.doctor-settings-control[data-setting="<key>"]`
 * and the full-width `p.doctor-settings-hint`. Keys: enable, language, provider, baseurl, apikey, model, manual-model,
 * privacy, auto-open, include-workflow. A select is a native `select.doctor-select` inside `.doctor-settings-select` with an
 * `svg.doctor-icon` chevron; a text field is `input.doctor-field`; a toggle is `button.doctor-switch[role=switch]
 * [aria-checked]` with a `.doctor-switch__knob`. The ids stay: #doctor-language-select, #doctor-provider-select,
 * #doctor-baseurl-input, #doctor-apikey-input, #doctor-model-select, #doctor-refresh-models-btn, #doctor-manual-model-toggle,
 * #doctor-model-input-manual, #doctor-privacy-select, #doctor-auto-open-toggle, #doctor-include-workflow-toggle,
 * #doctor-save-settings-btn; new: #doctor-enable-toggle. Show and hide use the `hidden` attribute, never an inline style
 * (G-5); the tab carries no inline style at all (the plan's section 36.1, F-F24-14).
 */

import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { waitForDoctorReady } from '../utils/helpers.js';
import {
  findForbiddenGlyphs, inlineStyleOffenders, near, rectOf, styleOf, expectedValue, waitIdle, ringReport,
} from '../utils/doctor-pins.js';

const REPO_ROOT = process.cwd();
const THEMES = [['dark', 'inline-dark'], ['light', 'inline-light']];
const SELECTS = ['doctor-language-select', 'doctor-provider-select', 'doctor-model-select', 'doctor-privacy-select'];
const SWITCHES = ['doctor-enable-toggle', 'doctor-manual-model-toggle', 'doctor-auto-open-toggle', 'doctor-include-workflow-toggle'];
const FIELDS = ['doctor-baseurl-input', 'doctor-apikey-input'];
const GROUPS = ['general', 'ai', 'privacy'];

test.use({ locale: 'en-US', timezoneId: 'Asia/Taipei' });

const json = (body, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });
const uiTextOf = (lang) => JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'i18n_data', `${lang}.json`), 'utf8')).ui_text;
const MODELS = [{ id: 'gpt-4o', name: 'gpt-4o' }, { id: 'gpt-4o-mini', name: 'gpt-4o-mini' }];
const PROVIDER_STATUS = { success: true, providers: { openai: { source: 'env' }, anthropic: { source: 'server_store' }, deepseek: { source: 'none' } }, store: { state: 'ok' } };

/**
 * Open the harness on the settings tab with the real i18n table, one palette and one language. `calls` records every request
 * to /doctor/*. `settings` seeds the mock host settings (JSON values, keyed by setting id).
 */
async function openSettings(page, {
  palette = 'inline-dark', lang = 'en', settings = {}, models = MODELS, modelsDelayMs = 0, providerStatus = PROVIDER_STATUS,
} = {}) {
  const state = { calls: [] };
  await page.route('**/scripts/app.js', (route) => route.fulfill({ status: 200, contentType: 'application/javascript', body: 'export const app = window.app;' }));
  await page.route('**/scripts/api.js', (route) => route.fulfill({ status: 200, contentType: 'application/javascript', body: 'export const api = window.api;' }));
  await page.route('**/doctor/provider_defaults', (route) => route.fulfill(json({ openai: 'https://api.openai.com/v1', deepseek: 'https://api.deepseek.com/v1' })));
  await page.route('**/debugger/set_language', (route) => route.fulfill(json({ success: true })));
  await page.route('**/debugger/last_analysis', (route) => route.fulfill(json({})));
  await page.route('**/mocks/ui-text.json', (route) => route.fulfill(json({ [lang]: uiTextOf(lang) })));
  await page.route('**/doctor/ui_text*', (route) => {
    const requested = new URL(route.request().url()).searchParams.get('lang') || lang;
    return route.fulfill(json({ language: requested, text: uiTextOf(requested) }));
  });
  await page.route('**/doctor/list_models', async (route) => {
    if (modelsDelayMs) await new Promise((resolve) => { setTimeout(resolve, modelsDelayMs); });
    return route.fulfill(json({ success: true, models }));
  });
  await page.route('**/doctor/secrets/status', (route) => route.fulfill(json(providerStatus)));
  await page.route('**/doctor/**', (route, request) => {
    const url = new URL(request.url());
    state.calls.push(`${request.method()} ${url.pathname.replace(/^.*\/doctor\//, '/doctor/')}`);
    return route.fallback();
  });
  await page.addInitScript(([language, seeded]) => {
    localStorage.setItem('mock_comfyui_setting:Doctor.General.Language', JSON.stringify(language));
    localStorage.setItem('mock_comfyui_setting:Doctor.LLM.Provider', JSON.stringify('openai'));
    localStorage.setItem('mock_comfyui_setting:Doctor.LLM.BaseUrl', JSON.stringify('https://api.openai.com/v1'));
    localStorage.setItem('mock_comfyui_setting:Doctor.LLM.Model', JSON.stringify('gpt-4o'));
    for (const [id, value] of Object.entries(seeded)) localStorage.setItem(`mock_comfyui_setting:${id}`, JSON.stringify(value));
  }, [lang, settings]);
  await page.setViewportSize({ width: 1280, height: 1600 });
  await page.goto(`test-harness.html?palette=${palette}`);
  await waitForDoctorReady(page, { timeout: 30000 });
  await page.evaluate(() => { if (window.api) window.api.fetchApi = undefined; });
  await page.click('.doctor-tab-button[data-tab-id="settings"]');
  await expect(page.locator('#doctor-settings-panel')).toBeVisible();
  await expect(page.locator('#doctor-model-select')).toContainText('gpt-4o');
  await waitIdle(page);
  return state;
}

/** The visible direct children of the panel, as boxes. */
const blocks = (page) => page.locator('#doctor-settings-panel').evaluate((panel) => [...panel.children]
  .filter((el) => !el.hidden && getComputedStyle(el).display !== 'none')
  .map((el) => {
    const box = el.getBoundingClientRect();
    return { key: el.dataset.group || el.id, left: box.left, right: box.right, top: box.top, bottom: box.bottom, width: box.width, height: box.height };
  }));

const ORDER = ['doctor-settings-header', ...GROUPS, 'doctor-settings-save-row', 'doctor-key-store-section'];

for (const [theme, palette] of THEMES) {
  test.describe(`settings tab, ${theme} theme`, () => {
    test('the pane is a surface; the panel holds the blocks in board order; the legacy panel styling is gone', async ({ page }) => {
      await openSettings(page, { palette });
      await expect(page.locator('#doctor-tab-settings')).toHaveClass(/\bdoctor-surface\b/);
      expect(await page.locator('#doctor-tab-settings > #doctor-settings-panel').count()).toBe(1);
      expect((await blocks(page)).map((block) => block.key)).toEqual(ORDER);
      // The ids the unchanged specs depend on stay, each exactly once (F-F24-19).
      const ids = [...SELECTS, ...SWITCHES, ...FIELDS, 'doctor-refresh-models-btn', 'doctor-model-input-manual', 'doctor-save-settings-btn',
        'doctor-key-store-section', 'doctor-keystore-provider', 'doctor-keystore-key', 'doctor-keystore-admin', 'doctor-keystore-save-btn',
        'doctor-keystore-delete-btn', 'doctor-keystore-state-notice', 'doctor-keystore-status', 'doctor-keystore-providers-grid'];
      for (const id of ids) expect(await page.locator(`[id="${id}"]`).count(), `#${id}`).toBe(1);
      // The panel no longer scrolls or pads itself: the tab pane does.
      expect(await styleOf(page, '#doctor-settings-panel', ['display', 'flex-direction', 'row-gap', 'padding-top', 'padding-left', 'overflow-y', 'height']))
        .toMatchObject({ display: 'flex', 'flex-direction': 'column', 'row-gap': '20px', 'padding-top': '0px', 'padding-left': '0px' });
    });

    test('SH-06 the panel is the board width: 528 px blocks in the 560 px sidebar, no stacked padding, 20 px between blocks, 16 px under the last', async ({ page }) => {
      await openSettings(page, { palette });
      const content = await rectOf(page, '#doctor-tab-content');
      const pane = await rectOf(page, '#doctor-tab-settings');
      const panel = await rectOf(page, '#doctor-settings-panel');
      near(content.width, 560, 0.5);
      near(pane.width, 528, 0.5);
      near(pane.left - content.left, 16, 0.5);
      near(panel.left, pane.left, 0.5);
      near(panel.width, 528, 0.5);
      const list = await blocks(page);
      for (const block of list) {
        near(block.width, 528, 0.5);
        near(block.left, panel.left, 0.5);
      }
      near(list[0].top, panel.top, 0.5);
      for (let index = 1; index < list.length; index += 1) near(list[index].top - list[index - 1].bottom, 20, 0.5);
      near(panel.bottom - list[list.length - 1].bottom, 16, 0.5);
      expect(await styleOf(page, '#doctor-tab-settings', ['font-size', 'line-height'])).toEqual({ 'font-size': '13px', 'line-height': '18px' });
    });

    test('SE-01 the title is a 32 px row with a 17/22 semibold heading and no emoji', async ({ page }) => {
      await openSettings(page, { palette });
      near((await rectOf(page, '#doctor-settings-header')).height, 32, 0.5);
      const title = page.locator('#doctor-settings-header h1#doctor-settings-title');
      await expect(title).toHaveCount(1);
      expect((await title.textContent()).trim()).toBe(uiTextOf('en').settings_title);
      expect(await styleOf(page, '#doctor-settings-title', ['font-size', 'line-height', 'font-weight', 'margin-top', 'margin-bottom']))
        .toEqual({ 'font-size': '17px', 'line-height': '22px', 'font-weight': '600', 'margin-top': '0px', 'margin-bottom': '0px' });
    });

    test('SE-02 each group has a heading outside its card: 12/16 medium in the secondary text colour, margin 0 0 8px 4px', async ({ page }) => {
      await openSettings(page, { palette });
      const secondary = await expectedValue(page, '#doctor-tab-settings', 'color', 'var(--doctor-text-secondary)');
      for (const group of GROUPS) {
        const heading = page.locator(`section[data-group="${group}"] > h3.doctor-settings-group__heading`);
        await expect(heading, group).toHaveCount(1);
        expect(await page.locator(`section[data-group="${group}"] .doctor-settings-card h3`).count(), `${group} heading is not inside the card`).toBe(0);
        expect(await heading.evaluate((el) => el.nextElementSibling?.className), group).toContain('doctor-settings-card');
        expect(await styleOf(page, `section[data-group="${group}"] > h3`, ['font-size', 'line-height', 'font-weight', 'color', 'margin-top', 'margin-right', 'margin-bottom', 'margin-left']), group)
          .toEqual({ 'font-size': '12px', 'line-height': '16px', 'font-weight': '500', color: secondary, 'margin-top': '0px', 'margin-right': '0px', 'margin-bottom': '8px', 'margin-left': '4px' });
      }
    });

    test('SE-03 the group cards: card surface, radius 12, padding 4/16, a 1fr + 260 px grid with a 12 px column gap, 44 px minimum rows with a divider between rows', async ({ page }) => {
      await openSettings(page, { palette });
      const surface = await expectedValue(page, '#doctor-tab-settings', 'background-color', 'var(--doctor-surface-card)');
      const shadow = await expectedValue(page, '#doctor-tab-settings', 'box-shadow', 'var(--doctor-card-shadow)');
      const divider = await expectedValue(page, '#doctor-tab-settings', 'border-top', 'var(--doctor-row-divider)');
      for (const group of GROUPS) {
        const card = `section[data-group="${group}"] > .doctor-settings-card`;
        expect(await styleOf(page, card, ['display', 'padding-top', 'padding-right', 'padding-bottom', 'padding-left', 'border-top-left-radius', 'column-gap', 'margin-top', 'border-top-width', 'background-color', 'box-shadow']), group)
          .toMatchObject({ display: 'grid', 'padding-top': '4px', 'padding-right': '16px', 'padding-bottom': '4px', 'padding-left': '16px', 'border-top-left-radius': '12px', 'column-gap': '12px', 'margin-top': '0px', 'border-top-width': '0px', 'background-color': surface, 'box-shadow': shadow });
        const cells = await page.locator(`${card} > .doctor-settings-label, ${card} > .doctor-settings-control`).evaluateAll((els) => els.map((el) => {
          const box = el.getBoundingClientRect();
          return { label: el.classList.contains('doctor-settings-label'), width: box.width, height: box.height, border: getComputedStyle(el).borderTop, top: box.top };
        }));
        expect(cells.length, `${group} cells`).toBeGreaterThanOrEqual(2);
        const cardBox = await rectOf(page, card);
        cells.forEach((cell, index) => {
          expect(cell.height, `${group} cell ${index} min height`).toBeGreaterThanOrEqual(43.5);
          if (!cell.label) near(cell.width, 260, 0.5);
          else near(cell.width, cardBox.width - 32 - 12 - 260, 0.5);
        });
        // The first row has no divider; every later row's cells carry the row divider token.
        const firstTop = cells[0].top;
        for (const cell of cells) {
          if (Math.abs(cell.top - firstTop) < 0.5) expect(cell.border).not.toContain('1px solid');
        }
        expect(cells.some((cell) => cell.border === divider), `${group} has a divider row`).toBe(true);
      }
    });

    test('SE-03 labels are 12/16 medium; hints are full-width 11/14 tertiary meta lines', async ({ page }) => {
      await openSettings(page, { palette });
      const tertiary = await expectedValue(page, '#doctor-tab-settings', 'color', 'var(--doctor-text-tertiary)');
      const labels = page.locator('.doctor-settings-label');
      expect(await labels.count()).toBeGreaterThanOrEqual(9);
      for (const style of await labels.evaluateAll((els) => els.map((el) => {
        const computed = getComputedStyle(el);
        return { fontSize: computed.fontSize, lineHeight: computed.lineHeight, fontWeight: computed.fontWeight, display: computed.display, align: computed.alignItems };
      }))) {
        expect(style).toEqual({ fontSize: '12px', lineHeight: '16px', fontWeight: '500', display: 'flex', align: 'center' });
      }
      const hints = page.locator('.doctor-settings-card > p.doctor-settings-hint');
      expect(await hints.count()).toBe(4); // the API key note, the privacy mode, auto-open and include-workflow notes
      for (const hint of await hints.evaluateAll((els) => els.map((el) => {
        const computed = getComputedStyle(el);
        const card = el.parentElement.getBoundingClientRect();
        const box = el.getBoundingClientRect();
        return { fontSize: computed.fontSize, lineHeight: computed.lineHeight, color: computed.color, width: box.width, cardInner: card.width - 32 };
      }))) {
        expect(hint).toMatchObject({ fontSize: '11px', lineHeight: '14px', color: tertiary });
        near(hint.width, hint.cardInner, 0.5);
      }
    });

    test('SE-04 the general group: the enable switch with the restart note, and the language select', async ({ page }) => {
      await openSettings(page, { palette });
      const label = page.locator('[data-setting-label="enable"]');
      expect((await label.textContent()).trim()).toBe('Enable Doctor (requires restart)');
      const toggle = page.locator('#doctor-enable-toggle');
      await expect(toggle).toHaveAttribute('role', 'switch');
      await expect(toggle).toHaveAttribute('aria-checked', 'true'); // Doctor.General.Enable defaults to on
      expect(await toggle.getAttribute('aria-label')).toBe('Enable Doctor');
      expect(await page.locator('[data-setting="enable"] #doctor-enable-toggle').count()).toBe(1);
      expect(await page.locator('[data-setting="language"] #doctor-language-select').count()).toBe(1);
      expect(await page.locator('#doctor-language-select option').count()).toBeGreaterThanOrEqual(9);
      await expect(page.locator('#doctor-language-select')).toHaveValue('en');
    });

    test('SE-05 the AI group: provider, a mono base URL, a password key with the bolt note, the model select with an icon-only refresh button, the manual-model switch', async ({ page }) => {
      await openSettings(page, { palette });
      expect(await page.locator('[data-setting="provider"] #doctor-provider-select').count()).toBe(1);
      const baseUrl = page.locator('[data-setting="baseurl"] input#doctor-baseurl-input');
      await expect(baseUrl).toHaveValue('https://api.openai.com/v1');
      expect((await styleOf(page, '#doctor-baseurl-input', ['font-family']))['font-family']).toMatch(/mono|consolas/i);
      const key = page.locator('[data-setting="apikey"] input#doctor-apikey-input');
      await expect(key).toHaveAttribute('type', 'password');
      await expect(key).toHaveAttribute('placeholder', uiTextOf('en').api_key_placeholder);
      // The note under the key row: a bolt icon in the warning tone, then the session-only text without the lightning glyph.
      const note = page.locator('.doctor-settings-card > p.doctor-settings-hint').first();
      expect(await note.locator('svg.doctor-icon').count()).toBe(1);
      expect((await note.textContent()).trim()).toBe(uiTextOf('en').api_key_session_only_hint.replace(/^\u26A1\s*/u, ''));
      // The model row: the select, then a 32 px icon-only refresh button 8 px away.
      const modelBox = await rectOf(page, '#doctor-model-select');
      const refresh = page.locator('#doctor-refresh-models-btn');
      await expect(refresh).toHaveClass(/\bdoctor-btn\b/);
      expect((await refresh.textContent()).trim()).toBe('');
      expect(await refresh.locator('svg.doctor-icon').count()).toBe(1);
      expect(await refresh.getAttribute('aria-label')).toBe(uiTextOf('en').refresh_model_list);
      const refreshBox = await rectOf(page, '#doctor-refresh-models-btn');
      near(refreshBox.width, 32, 0.5);
      near(refreshBox.height, 32, 0.5);
      near(refreshBox.left - modelBox.right, 8, 1);
      near(modelBox.width, 260 - 8 - 32, 1.5);
      await expect(page.locator('[data-setting-label="manual-model"]')).toHaveText(uiTextOf('en').enter_model_manually);
      await expect(page.locator('#doctor-manual-model-toggle')).toHaveAttribute('aria-checked', 'false');
    });

    test('SE-06 the privacy group: the privacy select with its note, and two switches with their notes (no lock emoji)', async ({ page }) => {
      await openSettings(page, { palette });
      const text = uiTextOf('en');
      expect(await page.locator('[data-setting="privacy"] #doctor-privacy-select').count()).toBe(1);
      await expect(page.locator('[data-setting-label="privacy"]')).toHaveText(text.privacy_mode);
      await expect(page.locator('#doctor-privacy-hint')).toHaveText(text.privacy_mode_hint);
      await expect(page.locator('[data-setting-label="auto-open"]')).toHaveText(text.auto_open_on_error_label);
      await expect(page.locator('[data-setting-label="include-workflow"]')).toHaveText(text.include_workflow_context_label);
      await expect(page.locator('#doctor-include-workflow-hint')).toHaveText(text.include_workflow_context_hint);
      // Each switch is followed by its note, inside the same card.
      for (const id of ['doctor-auto-open-toggle', 'doctor-include-workflow-toggle']) {
        const followed = await page.locator(`#${id}`).evaluate((el) => el.closest('.doctor-settings-control')?.nextElementSibling?.matches('p.doctor-settings-hint'));
        expect(followed, id).toBe(true);
      }
      await expect(page.locator('#doctor-auto-open-toggle')).toHaveAttribute('aria-checked', 'true');
      await expect(page.locator('#doctor-include-workflow-toggle')).toHaveAttribute('aria-checked', 'false');
    });

    test('the selects are the select primitive: 32 px, radius 7, 12/16 medium, the select face, a chevron inside the wrapper, and the legacy width and padding lose', async ({ page }) => {
      await openSettings(page, { palette });
      const face = await expectedValue(page, '#doctor-tab-settings', 'background-image', 'var(--doctor-select-face)');
      const shadow = await expectedValue(page, '#doctor-tab-settings', 'box-shadow', 'var(--doctor-select-shadow)');
      for (const id of SELECTS) {
        const select = page.locator(`#${id}`);
        await expect(select, id).toHaveClass(/\bdoctor-select\b/);
        expect(await select.evaluate((el) => el.parentElement.className), id).toContain('doctor-settings-select');
        expect(await select.locator('xpath=..').locator('svg.doctor-icon').count(), `${id} chevron`).toBe(1);
        const computed = await styleOf(page, `#${id}`, ['height', 'border-top-left-radius', 'font-size', 'line-height', 'font-weight', 'background-image', 'box-shadow', 'padding-left', 'padding-right', 'margin-top', 'display']);
        expect(computed, id).toMatchObject({
          height: '32px', 'border-top-left-radius': '7px', 'font-size': '12px', 'line-height': '16px', 'font-weight': '500', 'background-image': face, 'box-shadow': shadow, 'margin-top': '0px',
        });
        expect(parseFloat(computed['padding-left']), `${id} legacy padding 4px/8px must not win`).toBeGreaterThanOrEqual(11);
        if (id !== 'doctor-model-select') near((await rectOf(page, `#${id}`)).width, 260, 1.5);
      }
    });

    test('the text fields are the field primitive: 32 px, radius 7, the field face and ring', async ({ page }) => {
      await openSettings(page, { palette });
      const face = await expectedValue(page, '#doctor-tab-settings', 'background-color', 'var(--doctor-field-face)');
      const ring = await expectedValue(page, '#doctor-tab-settings', 'box-shadow', 'var(--doctor-field-ring)');
      await page.locator('#doctor-key-store-section > summary').click();
      for (const id of [...FIELDS, 'doctor-keystore-key', 'doctor-keystore-admin']) {
        await expect(page.locator(`#${id}`), id).toHaveClass(/\bdoctor-field\b/);
        expect(await styleOf(page, `#${id}`, ['height', 'border-top-left-radius', 'font-size', 'line-height', 'background-color', 'box-shadow']), id)
          .toMatchObject({ height: '32px', 'border-top-left-radius': '7px', 'font-size': '12px', 'line-height': '16px', 'background-color': face, 'box-shadow': ring });
        near((await rectOf(page, `#${id}`)).width, 260, 1.5);
      }
    });

    test('the switches are the switch primitive: 36 x 22 with an 18 px knob, toggled by pointer and by keyboard, the state in aria-checked', async ({ page }) => {
      await openSettings(page, { palette });
      for (const id of SWITCHES) {
        const toggle = page.locator(`#${id}`);
        await expect(toggle, id).toHaveClass(/\bdoctor-switch\b/);
        await expect(toggle, id).toHaveAttribute('role', 'switch');
        expect(await toggle.evaluate((el) => el.tagName), id).toBe('BUTTON');
        expect(await toggle.getAttribute('type'), id).toBe('button');
        expect((await toggle.getAttribute('aria-label')) || '', `${id} has an accessible name`).not.toBe('');
        const box = await rectOf(page, `#${id}`);
        near(box.width, 36, 0.5);
        near(box.height, 22, 0.5);
        near((await rectOf(page, `#${id} .doctor-switch__knob`)).width, 18, 0.5);
        const before = await toggle.getAttribute('aria-checked');
        await toggle.click();
        await expect(toggle, `${id} pointer`).toHaveAttribute('aria-checked', before === 'true' ? 'false' : 'true');
        await toggle.focus();
        await page.keyboard.press('Space');
        await expect(toggle, `${id} keyboard`).toHaveAttribute('aria-checked', before);
      }
    });

    test('SE-05 the manual-model switch swaps the select and the refresh button for the manual field by attribute, not by inline style', async ({ page }) => {
      await openSettings(page, { palette });
      await page.locator('#doctor-manual-model-toggle').click();
      await expect(page.locator('#doctor-model-input-manual')).toBeVisible();
      await expect(page.locator('#doctor-model-input-manual')).toHaveValue('gpt-4o');
      await expect(page.locator('#doctor-model-select')).toBeHidden();
      await expect(page.locator('#doctor-refresh-models-btn')).toBeHidden();
      expect(await page.locator('#doctor-model-select').evaluate((el) => el.closest('.doctor-settings-select').hidden)).toBe(true);
      expect(await inlineStyleOffenders(page, '#doctor-tab-settings')).toEqual([]);
      await page.locator('#doctor-manual-model-toggle').click();
      await expect(page.locator('#doctor-model-select')).toBeVisible();
      await expect(page.locator('#doctor-model-input-manual')).toBeHidden();
    });

    test('SE-05 the refresh button is busy while the list loads (an attribute, no glyph swap) and idle after', async ({ page }) => {
      await openSettings(page, { palette, modelsDelayMs: 1200 });
      const refresh = page.locator('#doctor-refresh-models-btn');
      await expect(refresh).not.toHaveAttribute('aria-busy', 'true');
      await refresh.click();
      await expect(refresh).toHaveAttribute('aria-busy', 'true');
      await expect(refresh).toBeDisabled();
      expect((await refresh.textContent()).trim()).toBe('');
      await expect(refresh).not.toHaveAttribute('aria-busy', 'true', { timeout: 8000 });
      await expect(refresh).toBeEnabled();
    });

    test('SE-07 the save row: a lone primary button at the right, at least 120 px wide, 32 px high; the confirmation stays on its label (D-10)', async ({ page }) => {
      await openSettings(page, { palette });
      const button = page.locator('#doctor-settings-save-row > #doctor-save-settings-btn');
      await expect(button).toHaveCount(1);
      await expect(button).toHaveClass(/\bdoctor-btn--primary\b/);
      expect((await button.textContent()).trim()).toBe(uiTextOf('en').save_settings_btn);
      const row = await rectOf(page, '#doctor-settings-save-row');
      const box = await rectOf(page, '#doctor-save-settings-btn');
      expect(box.width).toBeGreaterThanOrEqual(119.5);
      near(box.height, 32, 0.5);
      near(box.right, row.right, 0.5);
      expect(await page.locator('#doctor-settings-save-row .doctor-chip').count()).toBe(0);
      await button.click();
      await expect(button).toContainText('Saved');
      expect(await findForbiddenGlyphs(page, '#doctor-save-settings-btn')).toEqual([]);
    });

    test('no emoji or removed glyph in the tab: text, titles, labels, placeholders and button content, loaded and with the key store open', async ({ page }) => {
      await openSettings(page, { palette });
      expect(await findForbiddenGlyphs(page, '#doctor-tab-settings')).toEqual([]);
      await page.locator('#doctor-key-store-section > summary').click();
      await expect(page.locator('#doctor-keystore-providers-grid')).toContainText('openai');
      expect(await findForbiddenGlyphs(page, '#doctor-tab-settings')).toEqual([]);
    });

    test('G-5 no inline style anywhere in the tab, loaded and with the key store open', async ({ page }) => {
      await openSettings(page, { palette });
      expect(await inlineStyleOffenders(page, '#doctor-tab-settings')).toEqual([]);
      await page.locator('#doctor-key-store-section > summary').click();
      await expect(page.locator('#doctor-keystore-providers-grid')).toContainText('openai');
      expect(await inlineStyleOffenders(page, '#doctor-tab-settings')).toEqual([]);
    });

    test('the focus ring of every control is drawn inside the clipped pane', async ({ page }) => {
      await openSettings(page, { palette });
      for (const id of [...SELECTS, ...SWITCHES, ...FIELDS, 'doctor-refresh-models-btn', 'doctor-save-settings-btn']) {
        const locator = page.locator(`#${id}`);
        if (!(await locator.isVisible())) continue;
        const report = await ringReport(page, locator, '#doctor-tab-settings');
        expect(report.focusVisible, `${id} matches :focus-visible`).toBe(true);
        expect(report.hasRing, `${id} draws a ring`).toBe(true);
        expect(report.inside.left, `${id} left`).toBeGreaterThanOrEqual(-0.01);
        expect(report.inside.right, `${id} right`).toBeGreaterThanOrEqual(-0.01);
      }
    });
  });
}

test.describe('settings tab, zh_TW copy against board 04', () => {
  test('SE-01 to SE-07 the board copy: title, group headings, the enable label with full-width brackets, labels and the save button', async ({ page }) => {
    await openSettings(page, { lang: 'zh_TW' });
    await expect(page.locator('#doctor-settings-title')).toHaveText('設定');
    const headings = await page.locator('#doctor-settings-panel section[data-group] > h3').allTextContents();
    expect(headings.map((text) => text.trim())).toEqual(['一般', 'AI 連線', '隱私與行為']);
    await expect(page.locator('[data-setting-label="enable"]')).toHaveText('啟用 Doctor（需要重啟）');
    await expect(page.locator('[data-setting-label="language"]')).toHaveText('語言');
    await expect(page.locator('[data-setting-label="provider"]')).toHaveText('AI 供應商');
    await expect(page.locator('[data-setting-label="baseurl"]')).toHaveText('基礎 URL');
    await expect(page.locator('[data-setting-label="apikey"]')).toHaveText('API 金鑰');
    await expect(page.locator('[data-setting-label="model"]')).toHaveText('模型名稱');
    await expect(page.locator('[data-setting-label="manual-model"]')).toHaveText('手動輸入模型名稱');
    await expect(page.locator('[data-setting-label="privacy"]')).toHaveText('隱私模式');
    await expect(page.locator('#doctor-privacy-hint')).toHaveText(uiTextOf('zh_TW').privacy_mode_hint); // existing copy stays (decision 3 of 26.5)
    await expect(page.locator('[data-setting-label="auto-open"]')).toHaveText('發生新錯誤時自動開啟錯誤報告面板');
    await expect(page.locator('[data-setting-label="include-workflow"]')).toHaveText('聊天提問時一併傳送工作流程');
    await expect(page.locator('#doctor-save-settings-btn')).toHaveText('儲存設定');
    await expect(page.locator('#doctor-refresh-models-btn')).toHaveAttribute('aria-label', '重新整理模型清單');
    await expect(page.locator('#doctor-enable-toggle')).toHaveAttribute('aria-label', '啟用 Doctor');
    expect((await page.locator('.doctor-settings-card > p.doctor-settings-hint').first().textContent()).trim())
      .toBe(uiTextOf('zh_TW').api_key_session_only_hint.replace(/^\u26A1\s*/u, ''));
  });
});
