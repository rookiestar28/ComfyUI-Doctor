/**
 * Settings tab restyle (rows SE-01 to SE-09 of the redesign, board 04 for dark; light follows board 05's rules).
 *
 * Written before the markup exists (pins first), against the board's numbers and not against the current CSS. Every value
 * is a computed style or a box measured in the browser, in both themes, at the sidebar's 560 px minimum width.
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
 *     details#doctor-key-store-section   SE-08/09  closed by default: summary.doctor-settings-group__heading (chevron icon),
 *                                        .doctor-settings-card (warning box, three rows, #doctor-keystore-actions with delete then
 *                                        save, status line, provider status grid), then #doctor-keystore-banner > lock icon,
 *                                        .doctor-settings-banner__title and #doctor-keystore-state-notice (the message only)
 * Inside a card (.doctor-settings-card, a grid `minmax(0,1fr) 260px`, column gap 12, padding 4px 16px) the cells are grid
 * items, as on the board: `.doctor-settings-label[data-setting-label="<key>"]`, `.doctor-settings-control[data-setting="<key>"]`
 * and the full-width `p.doctor-settings-hint` (a direct child of the card). A toggle row is wrapped in
 * `label.doctor-settings-row` with `display: contents` (plan section 38: the unchanged settings.spec.js needs a native
 * checkbox and a label ancestor), so its two cells are grid items through it. Keys: enable, language, provider, baseurl, apikey, model, manual-model,
 * privacy, auto-open, include-workflow, and in the key store ks-provider, ks-key, ks-admin. A select is a native `select.doctor-select` inside `.doctor-settings-select` with an
 * `svg.doctor-icon` chevron; a text field is `input.doctor-field`; a toggle is a native `input[type=checkbox][role=switch].doctor-switch`
 * (the additive input variant of the F20 switch; the knob is drawn by `::before`), named by its label text. The ids stay: #doctor-language-select, #doctor-provider-select,
 * #doctor-baseurl-input, #doctor-apikey-input, #doctor-model-select, #doctor-refresh-models-btn, #doctor-manual-model-toggle,
 * #doctor-model-input-manual, #doctor-privacy-select, #doctor-auto-open-toggle, #doctor-include-workflow-toggle,
 * #doctor-save-settings-btn; new: #doctor-enable-toggle. Show and hide use the `hidden` attribute, never an inline style
 * (G-5); the tab carries no inline style at all (the plan's section 36.1, F-F24-14). The key store status line takes a tone
 * (`doctor-settings-status--ok|error|warn`), never a colour; a provider chip is `.doctor-chip--ok|info|neutral` by source.
 */

import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { waitForDoctorReady } from '../utils/helpers.js';
import {
  findForbiddenGlyphs, inlineStyleOffenders, near, rectOf, styleOf, expectedValue, waitIdle, ringReport, containmentReport, edgeControlReport, scrollChainTo,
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

/** Metrics of a switch of either kind (the F23 button or the F24 input): box, faces, the knob and its travel, the focus ring. */
async function switchMetrics(page, selector, on) {
  const locator = page.locator(selector).first();
  await locator.scrollIntoViewIfNeeded();
  const isOn = () => locator.evaluate((el) => (el.tagName === 'INPUT' ? el.checked : el.getAttribute('aria-checked') === 'true'));
  if ((await isOn()) !== on) await locator.click();
  await expect.poll(isOn).toBe(on);
  await waitIdle(page);
  return locator.evaluate((el) => {
    const box = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    const knobElement = el.querySelector('.doctor-switch__knob');
    let knob;
    if (knobElement) {
      const k = knobElement.getBoundingClientRect();
      const ks = getComputedStyle(knobElement);
      knob = { width: k.width, height: k.height, offset: k.left - box.left, radius: ks.borderTopLeftRadius, face: ks.backgroundImage, shadow: ks.boxShadow };
    } else {
      const ks = getComputedStyle(el, '::before');
      const translate = (ks.transform && ks.transform !== 'none') ? new DOMMatrixReadOnly(ks.transform).m41 : 0;
      knob = {
        width: parseFloat(ks.width), height: parseFloat(ks.height), radius: ks.borderTopLeftRadius, face: ks.backgroundImage, shadow: ks.boxShadow,
        // The knob of an input is a pseudo-element, so its box cannot be measured: take its resting offset from the computed styles,
        // whether it is laid out in the flow (padding + margin) or positioned (left, measured from the padding edge).
        offset: parseFloat(style.borderLeftWidth) + (ks.position === 'absolute'
          ? parseFloat(ks.left || '0')
          : parseFloat(style.paddingLeft) + parseFloat(ks.marginLeft || '0')) + translate,
      };
    }
    return {
      width: box.width, height: box.height, radius: style.borderTopLeftRadius, face: style.backgroundImage + '|' + style.backgroundColor, shadow: style.boxShadow, knob,
    };
  });
}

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
      // Plan section 39: the pane reaches into the 16 px page padding so that its clip edge lies outside the column's paint; the column is still 528 px
      // at 16 px from the content edge, and is pinned here in absolute terms (it used to be pinned through the pane).
      near(pane.width, 560, 0.5);
      near(pane.left - content.left, 0, 0.5);
      near(panel.left - content.left, 16, 0.5);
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
        // `display` is pinned too: the legacy sidebar rule `.doctor-sidebar-content h3 { display: flex }` wins for any property the
        // heading rule leaves out, and the heading is a plain block of text.
        expect(await styleOf(page, `section[data-group="${group}"] > h3`, ['display', 'font-size', 'line-height', 'font-weight', 'color', 'margin-top', 'margin-right', 'margin-bottom', 'margin-left']), group)
          .toEqual({ display: 'block', 'font-size': '12px', 'line-height': '16px', 'font-weight': '500', color: secondary, 'margin-top': '0px', 'margin-right': '0px', 'margin-bottom': '8px', 'margin-left': '4px' });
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
        const cells = await page.locator(`${card} .doctor-settings-label, ${card} .doctor-settings-control`).evaluateAll((els) => els.map((el) => {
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
      await expect(toggle).toBeChecked(); // Doctor.General.Enable defaults to on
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
      await expect(page.locator('#doctor-manual-model-toggle')).not.toBeChecked();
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
      // Each switch row is a label with display: contents, followed by its note inside the same card.
      for (const id of ['doctor-auto-open-toggle', 'doctor-include-workflow-toggle']) {
        const row = await page.locator(`#${id}`).evaluate((el) => {
          const label = el.closest('label.doctor-settings-row');
          return { isLabel: Boolean(label), display: label ? getComputedStyle(label).display : '', followedByHint: Boolean(label?.nextElementSibling?.matches('p.doctor-settings-hint')), inCard: Boolean(label?.parentElement?.classList.contains('doctor-settings-card')) };
        });
        expect(row, id).toEqual({ isLabel: true, display: 'contents', followedByHint: true, inCard: true });
      }
      await expect(page.locator('#doctor-auto-open-toggle')).toBeChecked();
      await expect(page.locator('#doctor-include-workflow-toggle')).not.toBeChecked();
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

    test('the switches are the F20 switch as a native checkbox: 36 x 22, an 18 px knob, role switch, toggled by pointer and by Space, state in the checked property (plan section 38)', async ({ page }) => {
      await openSettings(page, { palette });
      for (const id of SWITCHES) {
        const toggle = page.locator(`#${id}`);
        await expect(toggle, id).toHaveClass(/\bdoctor-switch\b/);
        await expect(toggle, id).toHaveAttribute('role', 'switch');
        await expect(toggle, id).toHaveAttribute('type', 'checkbox');
        expect(await toggle.evaluate((el) => el.tagName), id).toBe('INPUT');
        const metrics = await switchMetrics(page, `#${id}`, false);
        near(metrics.width, 36, 0.5);
        near(metrics.height, 22, 0.5);
        near(metrics.knob.width, 18, 0.5);
        const before = await toggle.isChecked();
        await toggle.click();
        expect(await toggle.isChecked(), `${id} pointer`).toBe(!before);
        await toggle.focus();
        await page.keyboard.press('Space');
        expect(await toggle.isChecked(), `${id} keyboard`).toBe(before);
        // Clicking the label text toggles it too (the row is a label).
        await page.locator(`label.doctor-settings-row:has(#${id}) .doctor-settings-label`).click();
        expect(await toggle.isChecked(), `${id} label`).toBe(!before);
      }
    });

    test('each switch has its accessible name, found by role: the visible label text, even though the label is display: contents', async ({ page }) => {
      await openSettings(page, { palette });
      const names = {
        'doctor-enable-toggle': 'Enable Doctor (requires restart)',
        'doctor-manual-model-toggle': uiTextOf('en').enter_model_manually,
        'doctor-auto-open-toggle': uiTextOf('en').auto_open_on_error_label,
        'doctor-include-workflow-toggle': uiTextOf('en').include_workflow_context_label,
      };
      for (const [id, name] of Object.entries(names)) {
        const found = page.getByRole('switch', { name, exact: true });
        await expect(found, id).toHaveCount(1);
        expect(await found.getAttribute('id'), id).toBe(id);
      }
      expect(await page.getByRole('switch').count()).toBe(4);
    });

    test('the native switch renders like the F23 button switch: the same box, radius, faces, shadows, knob size and travel, off and on, and the same focus ring', async ({ page }) => {
      await openSettings(page, { palette });
      await page.route('**/doctor/statistics', (route) => route.fulfill(json({ success: true, statistics: { total_errors: 0, pattern_frequency: {}, category_breakdown: {}, top_patterns: [], resolution_rate: { resolved: 0, unresolved: 0, ignored: 0 }, trend: { last_24h: 0, last_7d: 0, last_30d: 0 } } })));
      // The F23 switch re-reads the status after a toggle, so the mock keeps the flag the toggle posts.
      let telemetryOn = false;
      await page.route('**/doctor/telemetry/status', (route) => route.fulfill(json({ success: true, enabled: telemetryOn, stats: { count: 0 } })));
      await page.route('**/doctor/telemetry/toggle', (route) => {
        telemetryOn = Boolean(JSON.parse(route.request().postData() || '{}').enabled);
        return route.fulfill(json({ success: true, enabled: telemetryOn }));
      });
      await page.click('.doctor-tab-button[data-tab-id="stats"]');
      const reference = '#doctor-telemetry-panel [role="switch"]';
      await expect(page.locator(reference).first()).toBeVisible();
      await page.click('.doctor-tab-button[data-tab-id="settings"]');
      const ring = async (selector) => {
        await page.locator(selector).first().focus();
        await page.keyboard.press('Shift+Tab');
        await page.keyboard.press('Tab');
        return page.locator(selector).first().evaluate((el) => { const s = getComputedStyle(el); return { visible: el.matches(':focus-visible'), width: s.outlineWidth, style: s.outlineStyle, offset: s.outlineOffset, color: s.outlineColor }; });
      };
      for (const on of [false, true]) {
        await page.click('.doctor-tab-button[data-tab-id="stats"]');
        const expected = await switchMetrics(page, reference, on);
        await page.click('.doctor-tab-button[data-tab-id="settings"]');
        const actual = await switchMetrics(page, '#doctor-auto-open-toggle', on);
        expect(actual, `state ${on ? 'on' : 'off'}`).toEqual(expected);
      }
      await page.click('.doctor-tab-button[data-tab-id="stats"]');
      const expectedRing = await ring(reference);
      await page.click('.doctor-tab-button[data-tab-id="settings"]');
      const actualRing = await ring('#doctor-auto-open-toggle');
      expect(expectedRing.visible).toBe(true);
      expect(actualRing).toEqual(expectedRing);
    });

    test('the switch states are saved through the real handlers and read back (enable, auto-open, include-workflow, the manual model value)', async ({ page }) => {
      await openSettings(page, { palette });
      const read = (id) => page.evaluate((settingId) => window.app.extensionManager.setting.get(settingId), id);
      await page.locator('#doctor-enable-toggle').focus();
      await page.keyboard.press('Space');
      await page.locator('#doctor-auto-open-toggle').click();
      await page.locator('#doctor-include-workflow-toggle').click();
      await page.locator('#doctor-manual-model-toggle').click();
      await page.locator('#doctor-model-input-manual').fill('read-back-model');
      await page.locator('#doctor-save-settings-btn').click();
      await expect(page.locator('#doctor-save-settings-btn')).toContainText('Saved');
      expect(await read('Doctor.General.Enable')).toBe(false);
      expect(await read('Doctor.Behavior.AutoOpenOnError')).toBe(false);
      expect(await read('Doctor.Behavior.IncludeWorkflowContext')).toBe(true);
      expect(await read('Doctor.LLM.Model')).toBe('read-back-model');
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
        // Keyboard order before the key field: base URL input, the tip button, the link inside the popover the button opens, the key field.
        const prepare = id === 'doctor-apikey-input'
          ? async () => {
            await page.locator('#doctor-baseurl-input').focus();
            for (let press = 0; press < 3; press += 1) await page.keyboard.press('Tab');
            expect(await page.evaluate(() => document.activeElement?.id), 'the key field is the third Tab stop after the base URL').toBe('doctor-apikey-input');
          }
          : null;
        const report = await ringReport(page, locator, '#doctor-tab-settings', prepare);
        expect(report.focusVisible, `${id} matches :focus-visible`).toBe(true);
        expect(report.hasRing, `${id} draws a ring`).toBe(true);
        expect(report.inside.left, `${id} left`).toBeGreaterThanOrEqual(-0.01);
        expect(report.inside.right, `${id} right`).toBeGreaterThanOrEqual(-0.01);
      }
    });

    test('DB-edge the Save button is flush with its row and draws the primitive\'s outer focus ring inside the real clip region (plan section 41)', async ({ page }) => {
      await openSettings(page, { palette });
      const selector = '#doctor-save-settings-btn';
      const report = await edgeControlReport(page, page.locator(selector), '.doctor-settings-save-row');
      expect(report.focusVisible, 'the Save button shows a keyboard focus ring').toBe(true);
      near(report.rightGap, 0, 0.5);
      expect([report.outlineStyle, report.outlineWidth, report.outlineOffset], 'outer ring, 2px wide at a 1px offset').toEqual(['solid', '2px', '1px']);
      const focused = (await containmentReport(page, [{ selector, sides: ['left', 'right'] }]))[0];
      expect(focused.margins.left, 'focused: clear of the clip on the left').toBeGreaterThanOrEqual(-0.01);
      expect(focused.margins.right, 'focused: clear of the clip on the right').toBeGreaterThanOrEqual(-0.01);
      await page.evaluate(() => document.activeElement?.blur());
      const rest = (await containmentReport(page, [{ selector, sides: ['left', 'right'] }]))[0];
      expect(rest.margins.left, 'at rest: clear of the clip on the left').toBeGreaterThanOrEqual(-0.01);
      expect(rest.margins.right, 'at rest: clear of the clip on the right').toBeGreaterThanOrEqual(-0.01);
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
    // The key label cell also holds the tip (its popover text is part of the cell's text), so the label text is its own element.
    await expect(page.locator('[data-setting-label="apikey"] > .doctor-settings-label__text')).toHaveText('API 金鑰');
    await expect(page.locator('[data-setting-label="model"]')).toHaveText('模型名稱');
    await expect(page.locator('[data-setting-label="manual-model"]')).toHaveText('手動輸入模型名稱');
    await expect(page.locator('[data-setting-label="privacy"]')).toHaveText('隱私模式');
    await expect(page.locator('#doctor-privacy-hint')).toHaveText(uiTextOf('zh_TW').privacy_mode_hint); // existing copy stays (decision 3 of 26.5)
    await expect(page.locator('[data-setting-label="auto-open"]')).toHaveText('發生新錯誤時自動開啟錯誤報告面板');
    await expect(page.locator('[data-setting-label="include-workflow"]')).toHaveText('聊天提問時一併傳送工作流程');
    await expect(page.locator('#doctor-save-settings-btn')).toHaveText('儲存設定');
    await expect(page.locator('#doctor-refresh-models-btn')).toHaveAttribute('aria-label', '重新整理模型清單');
    expect((await page.locator('.doctor-settings-card > p.doctor-settings-hint').first().textContent()).trim())
      .toBe(uiTextOf('zh_TW').api_key_session_only_hint.replace(/^\u26A1\s*/u, ''));
  });
});

/** The literals the legacy code painted the status line with: none may survive (plan section 38: tones come from the tokens). */
const LEGACY_STATUS_COLOURS = ['rgb(76, 175, 80)', 'rgb(229, 57, 53)', 'rgb(240, 173, 78)', 'rgb(136, 136, 136)'];

/** Mock the key store write endpoints (POST /doctor/secrets, DELETE /doctor/secrets/<provider>); the status route stays. */
async function mockSecretWrites(page, body = { success: true }) {
  await page.route('**/doctor/secrets/**', (route, request) => (new URL(request.url()).pathname.endsWith('/status') ? route.fallback() : route.fulfill(json(body))));
  await page.route('**/doctor/secrets', (route) => route.fulfill(json(body)));
}

const openKeyStore = async (page) => {
  await page.locator('#doctor-key-store-section > summary').click();
  await expect(page.locator('#doctor-keystore-providers-grid')).toContainText('openai');
  await waitIdle(page);
};

for (const [theme, palette] of THEMES) {
  test.describe(`settings tab key store, ${theme} theme`, () => {
    test('SE-08 the key store is closed by default; its summary is a group heading with a chevron; opening shows the card and loads the status', async ({ page }) => {
      const state = await openSettings(page, { palette });
      const details = page.locator('#doctor-key-store-section');
      await expect(details).toHaveJSProperty('open', false);
      await expect(page.locator('#doctor-key-store-section > .doctor-settings-card')).toBeHidden();
      expect(state.calls).not.toContain('GET /doctor/secrets/status');
      const summary = page.locator('#doctor-key-store-section > summary');
      await expect(summary).toHaveClass(/\bdoctor-settings-group__heading\b/);
      expect(await summary.locator('svg.doctor-icon').count()).toBe(1);
      expect((await summary.textContent()).trim()).toBe(uiTextOf('en').keystore_title.replace(/^\p{Extended_Pictographic}\uFE0F?\s*/u, ''));
      const secondary = await expectedValue(page, '#doctor-tab-settings', 'color', 'var(--doctor-text-secondary)');
      expect(await styleOf(page, '#doctor-key-store-section > summary', ['font-size', 'line-height', 'font-weight', 'color', 'margin-bottom', 'margin-left']))
        .toEqual({ 'font-size': '12px', 'line-height': '16px', 'font-weight': '500', color: secondary, 'margin-bottom': '8px', 'margin-left': '4px' });
      await summary.click();
      await expect(details).toHaveJSProperty('open', true);
      await expect(page.locator('#doctor-key-store-section > .doctor-settings-card')).toBeVisible();
      await expect.poll(() => state.calls.includes('GET /doctor/secrets/status')).toBe(true);
    });

    test('SE-08 the card: a warning box with an icon, three labelled rows, an equal two-button row (delete, then save) and no glyph in the labels', async ({ page }) => {
      await openSettings(page, { palette });
      await openKeyStore(page);
      const card = '#doctor-key-store-section > .doctor-settings-card';
      const tint = await expectedValue(page, '#doctor-tab-settings', 'background-color', 'var(--doctor-status-warn-tint)');
      const box = page.locator(`${card} > .doctor-settings-warning`);
      await expect(box).toHaveCount(1);
      expect(await box.locator('svg.doctor-icon').count()).toBe(1);
      expect(await styleOf(page, `${card} > .doctor-settings-warning`, ['background-color', 'border-top-left-radius', 'padding-top', 'padding-left', 'margin-top', 'margin-bottom', 'display']))
        .toMatchObject({ 'background-color': tint, 'border-top-left-radius': '9px', 'padding-top': '10px', 'padding-left': '12px', 'margin-top': '12px', 'margin-bottom': '12px', display: 'flex' });
      const warningBox = await rectOf(page, `${card} > .doctor-settings-warning`);
      near(warningBox.width, 496, 0.5); // full width of the card's inner box
      const warningText = await box.innerText();
      expect(warningText).toContain('plaintext JSON');
      expect(warningText).not.toMatch(/\u26A0|\uFE0F/u);
      const text = uiTextOf('en');
      await expect(page.locator('[data-setting-label="ks-provider"]')).toHaveText(text.keystore_provider_label);
      await expect(page.locator('[data-setting-label="ks-key"]')).toHaveText(text.keystore_api_key_label);
      await expect(page.locator('[data-setting-label="ks-admin"]')).toHaveText(text.keystore_admin_token_label);
      for (const id of ['doctor-keystore-provider', 'doctor-keystore-key', 'doctor-keystore-admin']) {
        expect(await page.locator(`[data-setting^="ks-"] #${id}`).count(), id).toBe(1);
      }
      expect(await page.locator('#doctor-keystore-provider option').count()).toBe(8);
      const actions = page.locator(`${card} > #doctor-keystore-actions`);
      await expect(actions).toHaveCount(1);
      const buttons = await actions.locator('button').evaluateAll((els) => els.map((el) => ({ id: el.id, className: el.className, icons: el.querySelectorAll('svg.doctor-icon').length, text: el.textContent.trim(), width: el.getBoundingClientRect().width, height: el.getBoundingClientRect().height })));
      expect(buttons.map((button) => button.id)).toEqual(['doctor-keystore-delete-btn', 'doctor-keystore-save-btn']);
      expect(buttons[0].className).toContain('doctor-btn--danger');
      expect(buttons[0].icons).toBe(1);
      expect(buttons[1].className).toContain('doctor-btn--primary');
      expect(buttons[0].text).toBe(text.keystore_delete_btn.replace(/^\p{Extended_Pictographic}\uFE0F?\s*/u, ''));
      expect(buttons[1].text).toBe(text.keystore_save_btn.replace(/^\p{Extended_Pictographic}\uFE0F?\s*/u, ''));
      near(buttons[0].width, buttons[1].width, 0.5);
      near(buttons[0].height, 32, 0.5);
      near(buttons[1].height, 32, 0.5);
      near(buttons[1].width * 2 + 8, 496, 1);
    });

    test('SE-08 the provider status grid: two columns, 24 px rows with the id and a chip by source (environment ok, server info, not set neutral)', async ({ page }) => {
      await openSettings(page, { palette, providerStatus: { success: true, providers: { openai: { source: 'env' }, anthropic: { source: 'server_store' }, deepseek: { source: 'none' }, mystery: { source: 'surprise' }, generic: { source: 'none' } }, store: { state: 'ok' } } });
      await openKeyStore(page);
      const grid = page.locator('#doctor-keystore-providers-grid');
      const rows = grid.locator('.doctor-settings-provider-row');
      await expect(rows).toHaveCount(5);
      const expected = { openai: ['ok', 'ENV'], anthropic: ['info', 'Server'], deepseek: ['neutral', 'None'], mystery: ['neutral', 'None'] };
      for (const [id, [tone, label]] of Object.entries(expected)) {
        const row = grid.locator(`.doctor-settings-provider-row:has(.doctor-settings-provider-name:text-is("${id}"))`);
        await expect(row, id).toHaveCount(1);
        const chip = row.locator('.doctor-chip');
        await expect(chip, id).toHaveClass(new RegExp(`\\bdoctor-chip--${tone}\\b`));
        expect((await chip.textContent()).trim(), id).toBe(label);
        near((await rectOf(page, `.doctor-settings-provider-row:has(.doctor-settings-provider-name:text-is("${id}"))`)).height, 24, 0.5);
      }
      // The generic provider id is shown with the existing localized option text; the other ids stay raw text.
      await expect(grid.locator('.doctor-settings-provider-name').last()).toHaveText(uiTextOf('en').keystore_provider_generic_option);
      const lefts = await rows.evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().left)));
      expect(new Set(lefts).size).toBe(2);
      expect(await inlineStyleOffenders(page, '#doctor-key-store-section')).toEqual([]);
    });

    test('SE-08 the status line takes a tone class, not a colour: ok after a save and a delete, error after a refusal, warn for a missing field', async ({ page }) => {
      await openSettings(page, { palette });
      await mockSecretWrites(page);
      await openKeyStore(page);
      const status = page.locator('#doctor-keystore-status');
      await page.locator('#doctor-keystore-save-btn').click();
      await expect(status).toHaveClass(/\bdoctor-settings-status--warn\b/);
      const warn = (await styleOf(page, '#doctor-keystore-status span', ['color'])).color;
      expect(warn, 'the warn tone is the warn token').toBe(await expectedValue(page, '#doctor-tab-settings', 'color', 'var(--doctor-status-warn)'));
      await page.locator('#doctor-keystore-key').fill('fixture-value');
      await page.locator('#doctor-keystore-save-btn').click();
      await expect(status).toHaveClass(/\bdoctor-settings-status--ok\b/);
      expect(await findForbiddenGlyphs(page, '#doctor-keystore-status')).toEqual([]);
      const ok = (await styleOf(page, '#doctor-keystore-status span', ['color'])).color;
      expect(ok, 'the ok tone is the ok token').toBe(await expectedValue(page, '#doctor-tab-settings', 'color', 'var(--doctor-status-ok)'));
      expect(ok, 'warn and ok differ').not.toBe(warn);
      page.once('dialog', (dialog) => dialog.accept());
      await page.locator('#doctor-keystore-delete-btn').click();
      await expect(status).toHaveClass(/\bdoctor-settings-status--ok\b/);
      await page.unroute('**/doctor/secrets/**');
      await page.unroute('**/doctor/secrets');
      await mockSecretWrites(page, { success: false, error: 'refused by the server' });
      await page.locator('#doctor-keystore-key').fill('fixture-value');
      await page.locator('#doctor-keystore-save-btn').click();
      await expect(status).toHaveClass(/\bdoctor-settings-status--error\b/);
      expect(await findForbiddenGlyphs(page, '#doctor-keystore-status')).toEqual([]);
      const error = (await styleOf(page, '#doctor-keystore-status span', ['color'])).color;
      expect(error, 'the error tone is the error token').toBe(await expectedValue(page, '#doctor-tab-settings', 'color', 'var(--doctor-status-error-text)'));
      expect(new Set([warn, ok, error]).size).toBe(3);
      for (const colour of [warn, ok, error]) expect(LEGACY_STATUS_COLOURS, colour).not.toContain(colour);
      expect(await inlineStyleOffenders(page, '#doctor-key-store-section')).toEqual([]);
      // The buttons come back with their plain labels (no glyph) after the call.
      await expect(page.locator('#doctor-keystore-save-btn')).toBeEnabled();
      expect(await findForbiddenGlyphs(page, '#doctor-keystore-actions')).toEqual([]);
    });

    for (const [state, title] of [
      ['locked_key_required', 'Key store locked'], ['locked_key_mismatch', 'Key store locked'], ['corrupt', 'Key store was reset'],
    ]) {
      test(`SE-09 the ${state} banner: an error-tinted box with a lock icon, a title and the existing message (the message element holds the message only)`, async ({ page }) => {
        await openSettings(page, { palette, providerStatus: { success: true, providers: { openai: { source: 'env' } }, store: { state } } });
        const banner = page.locator('#doctor-key-store-section > #doctor-keystore-banner');
        await expect(banner).toHaveCount(1);
        await expect(banner).toBeHidden();
        await openKeyStore(page);
        await expect(banner).toBeVisible();
        const notice = page.locator('#doctor-keystore-banner > #doctor-keystore-state-notice');
        await expect(notice).toHaveCount(1);
        await expect(notice).toHaveAttribute('data-store-state', state);
        await expect(notice).toHaveText(uiTextOf('en')[`keystore_state_${state}`]);
        expect(await banner.locator('svg.doctor-icon').count()).toBe(1);
        await expect(banner.locator('.doctor-settings-banner__title')).toHaveText(title);
        const tint = await expectedValue(page, '#doctor-tab-settings', 'background-color', 'var(--doctor-status-error-tint)');
        expect(await styleOf(page, '#doctor-keystore-banner', ['background-color', 'border-top-left-radius', 'padding-top', 'padding-left', 'display']))
          .toMatchObject({ 'background-color': tint, 'border-top-left-radius': '12px', 'padding-top': '12px', 'padding-left': '14px', display: 'flex' });
        expect(await inlineStyleOffenders(page, '#doctor-key-store-section')).toEqual([]);
        expect(await findForbiddenGlyphs(page, '#doctor-keystore-banner')).toEqual([]);
      });
    }

    test('SE-09 the banner follows the notice: hidden for a healthy store, by the hidden attribute', async ({ page }) => {
      await openSettings(page, { palette });
      await openKeyStore(page);
      await expect(page.locator('#doctor-keystore-banner')).toBeHidden();
      await expect(page.locator('#doctor-keystore-state-notice')).toBeHidden();
      expect(await page.locator('#doctor-keystore-banner').evaluate((el) => el.hidden)).toBe(true);
    });

    test('the API key tip keeps its behaviour and is restyled with the primitives: a localized label, a card-surface popover that follows keyboard focus, no legacy colours', async ({ page }) => {
      await openSettings(page, { palette });
      expect(await page.locator('#doctor-settings-tip-styles').count()).toBe(0);
      const tip = page.locator('[data-setting-label="apikey"] .doctor-tip');
      await expect(tip).toHaveCount(1);
      const button = tip.locator('button');
      await expect(button).toHaveAttribute('aria-label', uiTextOf('en').api_key_tip_label);
      const popover = tip.locator('.doctor-tip-popover');
      await expect(popover).toBeHidden();
      await button.focus();
      await expect(popover).toBeVisible();
      await expect(popover).toContainText(uiTextOf('en').api_key_tip);
      await expect(popover.locator('a')).toHaveAttribute('href', 'https://github.com/rookiestar28/ComfyUI-Doctor');
      const surface = await expectedValue(page, '#doctor-tab-settings', 'background-color', 'var(--doctor-surface-card)');
      expect((await styleOf(page, '#doctor-tab-settings .doctor-tip-popover', ['background-color']))['background-color']).toBe(surface);
      const link = (await styleOf(page, '#doctor-tab-settings .doctor-tip-popover a', ['color'])).color;
      expect(link).not.toBe('rgb(125, 183, 255)');
      await page.keyboard.press('Tab');
      await page.locator('#doctor-baseurl-input').focus();
      await expect(popover).toBeHidden();
    });

    test('SE-10 the paint of every edge block stays inside the real clip region (plan section 39): rings and shadows are not cut at the column edge', async ({ page }) => {
      await openSettings(page, { palette, providerStatus: { success: true, providers: { openai: { source: 'env' } }, store: { state: 'locked_key_mismatch' } } });
      await openKeyStore(page);
      await expect(page.locator('#doctor-keystore-banner')).toBeVisible();
      await waitIdle(page);
      // Left and right: every block that touches the column edge. The clip region is computed in the page as the intersection of the padding boxes
      // (scrollbar excluded) of every ancestor with a clipping overflow up to #doctor-tab-content, so it cannot pass against the pane alone.
      const edge = ['section[data-group="general"] > .doctor-card', 'section[data-group="ai"] > .doctor-card', 'section[data-group="privacy"] > .doctor-card',
        '#doctor-key-store-section > .doctor-settings-card', '#doctor-keystore-banner', '#doctor-save-settings-btn'];
      for (const entry of await containmentReport(page, edge.map((selector) => ({ selector, sides: ['left', 'right'] })))) {
        expect(entry.missing, `${entry.selector} exists`).toBeUndefined();
        for (const [side, margin] of Object.entries(entry.margins)) expect(margin, `${entry.selector}: paint clear of the clip on the ${side}`).toBeGreaterThanOrEqual(-0.01);
      }
      // Top: only the first block, with every scroll container in its chain at its start. Bottom: only the last block, with every container at its end.
      await scrollChainTo(page, '#doctor-settings-header', 'start');
      const [first] = await containmentReport(page, [{ selector: '#doctor-settings-header', sides: ['top'] }]);
      expect(first.margins.top, 'the first block: paint clear of the clip on the top').toBeGreaterThanOrEqual(-0.01);
      await scrollChainTo(page, '#doctor-keystore-banner', 'end');
      const [last] = await containmentReport(page, [{ selector: '#doctor-keystore-banner', sides: ['bottom'] }]);
      expect(last.margins.bottom, 'the last block: paint clear of the clip on the bottom').toBeGreaterThanOrEqual(-0.01);
    });

    test('a language change from the select and a save leaves the keyboard focus on the Save button', async ({ page }) => {
      await openSettings(page, { palette });
      await page.locator('#doctor-language-select').selectOption('zh_TW');
      await page.locator('#doctor-save-settings-btn').focus();
      await page.keyboard.press('Enter');
      await expect.poll(() => page.evaluate(() => window.app?.Doctor?.language)).toBe('zh_TW');
      await expect(page.locator('#doctor-save-settings-btn')).toBeVisible();
      await waitIdle(page);
      expect(await page.evaluate(() => document.activeElement?.id)).toBe('doctor-save-settings-btn');
    });
  });
}

test.describe('settings tab width', () => {
  for (const lang of ['en', 'de', 'ja', 'zh_TW']) {
    test(`the pane has no horizontal overflow in ${lang}, with every group, the key store open and a banner shown`, async ({ page }) => {
      await openSettings(page, { lang, providerStatus: { success: true, providers: { openai: { source: 'env' }, anthropic: { source: 'server_store' }, generic: { source: 'none' } }, store: { state: 'locked_key_mismatch' } } });
      await openKeyStore(page);
      await expect(page.locator('#doctor-keystore-banner')).toBeVisible();
      const overflow = await page.locator('#doctor-tab-settings').evaluate((pane) => {
        const paneBox = pane.getBoundingClientRect();
        const wide = [...pane.querySelectorAll('*')].filter((el) => {
          const box = el.getBoundingClientRect();
          return box.width > 0 && (box.right > paneBox.right + 0.5 || box.left < paneBox.left - 0.5);
        }).map((el) => `${el.tagName.toLowerCase()}#${el.id}.${typeof el.className === 'string' ? el.className : ''}`);
        return { scroll: pane.scrollWidth - pane.clientWidth, wide };
      });
      expect(overflow.scroll, lang).toBeLessThanOrEqual(0);
      expect(overflow.wide, lang).toEqual([]);
    });
  }
});

test.describe('settings tab reduced motion', () => {
  test('under prefers-reduced-motion the input switch knob has no transition, like the knob of the button switch', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openSettings(page);
    await page.route('**/doctor/statistics', (route) => route.fulfill(json({ success: true, statistics: { total_errors: 0, pattern_frequency: {}, category_breakdown: {}, top_patterns: [], resolution_rate: { resolved: 0, unresolved: 0, ignored: 0 }, trend: { last_24h: 0, last_7d: 0, last_30d: 0 } } })));
    await page.route('**/doctor/telemetry/status', (route) => route.fulfill(json({ success: true, enabled: false, stats: { count: 0 } })));
    await page.click('.doctor-tab-button[data-tab-id="stats"]');
    const reference = page.locator('#doctor-telemetry-panel [role="switch"]').first();
    await expect(reference).toBeVisible();
    const buttonKnob = await reference.evaluate((el) => getComputedStyle(el.querySelector('.doctor-switch__knob')).transitionDuration);
    expect(buttonKnob).toBe('0s');
    await page.click('.doctor-tab-button[data-tab-id="settings"]');
    for (const id of SWITCHES) {
      const inputKnob = await page.locator(`#${id}`).evaluate((el) => getComputedStyle(el, '::before').transitionDuration);
      expect(inputKnob, id).toBe(buttonKnob);
    }
  });
});
