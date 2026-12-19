/**
 * Chat tab restyle (rows CH-01 to CH-09 of the redesign, board 02 for dark and board 05 for light).
 *
 * Every value is a computed style read in the browser and compared with the design token it must come from (a
 * probe element carries `var(--token)` and its computed value is the expectation), in both themes, in both
 * renderers (the Preact island and the vanilla fallback), at the sidebar's 560 px minimum width. Structure the
 * existing chat specs depend on is asserted by those specs and stays untouched (see test_f22_chat_contract.py);
 * this file adds the new contract: the card markup, the button rows, the D-8 Stop behavior, Locate, Regenerate,
 * the full-error disclosure, the workflow hint, message times, overflow in four languages, and the parity of what
 * both renderers draw (F-F22-18: the fix box and the markdown body are island-only and pinned as such).
 */

import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { waitForDoctorReady } from '../utils/helpers.js';
import { containmentReport, edgeControlReport, scrollChainTo, waitIdle } from '../utils/doctor-pins.js';

const REPO_ROOT = process.cwd();
const THEMES = [['dark', 'inline-dark'], ['light', 'inline-light']];
const RENDERERS = ['island', 'vanilla'];
const GLYPH = /[\u{1F300}-\u{1FAFF}\u2600-\u27BF\u25B6\u25BA\u25B8\u2B50\u2705\u274C\u26A1\u2713\u2714]/u;

const PAYLOAD = '"><img src=x onerror=window.__x=1>\'&';

const WF_A = '11111111-1111-4111-8111-111111111111';
const WF_B = '22222222-2222-4222-8222-222222222222';

test.use({ locale: 'en-US', timezoneId: 'Asia/Taipei' });

const ERROR = {
  last_error: 'Traceback (most recent call last):\n  File "nodes.py", line 12, in load\nValueError: invalid tokenizer',
  timestamp: '2026-12-18T17:19:48',
  node_context: { node_id: '99', node_name: 'LTXAVTextEncoderLoader', node_class: 'LTXAVTextEncoderLoader' },
  suggestion: '💡 SUGGESTION: Check the text_encoder file name. Download the tokenizer files again.',
  analysis_metadata: { sanitization: { privacy_mode: 'basic', pii_found: false } },
};
const FIX_BLOCK = '```json\n' + JSON.stringify({ fixes: [{ node_id: '99', widget: 'text_encoder', from: 'old.safetensors', to: 'new_fp16.safetensors', reason: 'file name must match' }] }) + '\n```';
const REPLY = '**Root cause**\n\nThe loader cannot find a matching tokenizer:\n\n1. Check the `text_encoder` version.\n2. Refresh the model list.\n\n- use fp16\n- download again\n\n' + FIX_BLOCK;

function sse(events) {
  return { status: 200, contentType: 'text/event-stream', body: events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join('') };
}

function uiTextOf(lang) {
  return { [lang]: JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'i18n_data', `${lang}.json`), 'utf8')).ui_text };
}

/**
 * Open the harness with the real i18n table of `lang`, one renderer and one palette. `chat` answers /doctor/chat;
 * every request body is recorded in `bodies`; a hold in `holds` delays the Nth answer.
 */
async function openChat(page, { palette = 'inline-dark', renderer = 'island', lang = 'en', reply = REPLY, bodies = [], holds = [], status = 200, errorBody = null } = {}) {
  await page.route('**/scripts/app.js', (route) => route.fulfill({ status: 200, contentType: 'application/javascript', body: 'export const app = window.app;' }));
  await page.route('**/scripts/api.js', (route) => route.fulfill({ status: 200, contentType: 'application/javascript', body: 'export const api = window.api;' }));
  await page.route('**/doctor/provider_defaults', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }));
  await page.route('**/debugger/set_language', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{"success":true}' }));
  await page.route('**/debugger/last_analysis', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }));
  await page.route('**/doctor/list_models', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{"success":true,"models":[]}' }));
  await page.route('**/mocks/ui-text.json', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(uiTextOf(lang)) }));
  await page.route('**/doctor/chat', async (route) => {
    const index = bodies.length;
    bodies.push(route.request().postDataJSON());
    if (holds[index]) await holds[index];
    if (status !== 200) return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(errorBody || { error: 'Upstream exploded' }) }).catch(() => {});
    return route.fulfill(sse([{ delta: typeof reply === 'function' ? reply(index + 1) : reply, done: false }, { done: true }])).catch(() => {});
  });
  await page.addInitScript((value) => localStorage.setItem('mock_comfyui_setting:Doctor.General.Language', value), lang);
  if (renderer === 'vanilla') await page.addInitScript(() => localStorage.setItem('doctor_preact_disabled', 'true'));
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`test-harness.html?palette=${palette}`);
  await waitForDoctorReady(page, { timeout: 30000 });
  if (renderer === 'island') await page.waitForFunction(() => Boolean(window.marked), null, { timeout: 15000 });
  await expect(page.locator('#doctor-input')).toBeVisible();
  await page.waitForFunction(() => document.getAnimations().length === 0);
  return bodies;
}

const raise = (page, data = ERROR) => page.evaluate((error) => window.app.Doctor.handleNewError(error), data);

/**
 * The privacy chips follow the last analysis metadata. The island reads it when a record arrives; the fallback has
 * always refreshed them when its tab is activated (at base too), so after a record the fallback needs one activation.
 */
async function showPrivacyChips(page, renderer) {
  if (renderer !== 'vanilla') return;
  await page.click('.doctor-tab-button[data-tab-id="settings"]');
  await page.click('.doctor-tab-button[data-tab-id="chat"]');
}

async function ask(page, text) {
  await page.fill('#doctor-input', text);
  await page.click('#doctor-send-btn');
}

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

/** Computed value of `property` on a probe that carries `property: expression` (an expectation from a token). */
function expectedValue(page, property, expression) {
  return page.evaluate(([prop, expr]) => {
    const probe = document.createElement('div');
    probe.style.setProperty(prop, expr);
    document.querySelector('#doctor-tab-chat').appendChild(probe);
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

const rect = (page, selector) => page.locator(selector).first().evaluate((el) => {
  const box = el.getBoundingClientRect();
  return { left: box.left, right: box.right, top: box.top, bottom: box.bottom, width: box.width, height: box.height };
});

const near = (actual, expected, tolerance = 1) => expect(Math.abs(actual - expected), `${actual} vs ${expected}`).toBeLessThanOrEqual(tolerance);

/**
 * The composer is idle: no request is running. D-8: the island has no Stop button then, the fallback keeps it hidden.
 * Send is not read here: the island disables it while the box is empty (F-F22-19), the fallback keeps it enabled.
 */
async function expectIdle(page, renderer, options = {}) {
  if (renderer === 'island') await expect(page.locator('#doctor-stop-btn')).toHaveCount(0, options);
  else await expect(page.locator('#doctor-stop-btn')).toBeHidden(options);
  await expect(page.locator('#doctor-input')).toBeEnabled(options);
}

/**
 * The tag and primitive-class sequence of a subtree, the shape both renderers must share. A subtree under the
 * `hidden` attribute is not drawn and is skipped: the island has no Stop button while idle, the fallback keeps it
 * hidden (D-8), and that is the one allowed difference.
 */
const shapeOf = (page, selector) => page.locator(selector).first().evaluate((root) => [root, ...root.querySelectorAll('*')]
  .filter((el) => !el.closest('[hidden]'))
  .map((el) => `${el.tagName.toLowerCase()}.${[...el.classList].filter((name) => name.startsWith('doctor-')).sort().join('.')}`));

for (const [theme, palette] of THEMES) {
  for (const renderer of RENDERERS) {
    test.describe(`chat tab, ${theme} theme, ${renderer}`, () => {
      test('the pane is a surface with the board column: 16 px between blocks, no stacked page padding, no inline style', async ({ page }) => {
        await openChat(page, { palette, renderer });
        await raise(page);
        await expect(page.locator('#doctor-tab-chat')).toHaveClass(/\bdoctor-surface\b/);
        const column = await styleOf(page, '#doctor-tab-chat > .doctor-chat', ['display', 'flex-direction', 'row-gap', 'padding-top', 'padding-right', 'padding-bottom', 'padding-left', 'margin-left', 'margin-right']);
        // The page padding (16 px top, left and right, SH-06) is supplied once by `#doctor-tab-content`; the column adds
        // only the 16 px under the composer. Padding here too would stack to 32 px (cards 496 px instead of the board's 528).
        // Plan section 39: the column's box reaches 16 px into the page padding on each side (negative margin) and pads itself back by the same
        // amount, so its clip edge lies outside what the edge blocks paint while its content box is still the 528 px column (pinned by SH-06).
        expect(column).toMatchObject({ display: 'flex', 'flex-direction': 'column', 'row-gap': '16px', 'padding-top': '0px', 'padding-right': '16px', 'padding-bottom': '16px', 'padding-left': '16px', 'margin-left': '-16px', 'margin-right': '-16px' });
        expect(await styleOf(page, '#doctor-tab-chat', ['font-size', 'line-height'])).toEqual({ 'font-size': '13px', 'line-height': '18px' });
        // G-5: no inline style on the chat markup. Rendered markdown (copy buttons of the shared renderer) is not chat markup.
        const inline = await page.evaluate(() => [...document.querySelectorAll('#doctor-tab-chat [style]')]
          .filter((el) => !el.closest('.doctor-chat-message')).map((el) => `${el.tagName.toLowerCase()}#${el.id}.${el.className}`));
        expect(inline).toEqual([]);
        // The ids and classes other specs and code depend on are kept.
        for (const selector of ['#doctor-messages', '#doctor-input', '#doctor-send-btn', '#doctor-clear-btn', '#doctor-error-context', '#doctor-sanitization-status', '#doctor-provider-quick-switch', '#doctor-provider-quick-status', '#doctor-analyze-btn']) {
          expect(await page.locator(selector).count(), selector).toBe(1);
        }
      });

      test('CL-containment the paint of every edge block stays inside the real clip region (plan section 39): rings and shadows are not cut at the column edge', async ({ page }) => {
        await openChat(page, { palette, renderer });
        await raise(page);
        await showPrivacyChips(page, renderer);
        await ask(page, 'Can I use a different encoder?');
        await expect(page.locator('#doctor-messages .doctor-chat-message.user')).toHaveText('Can I use a different encoder?');
        await expect(page.locator('#doctor-messages .doctor-chat-ai')).toBeVisible();
        await waitIdle(page);
        // Left and right: every block that touches the column edge: the privacy row, the error card, a question bubble, an answer card, the composer and the
        // Send button. The clip region is computed in the page as the intersection of the padding boxes (scrollbar excluded) of every ancestor with a
        // clipping overflow up to #doctor-tab-content (.chat-messages, .doctor-chat, the pane, the content area), so a check against the pane alone cannot pass.
        const edge = ['.doctor-chat-privacy', '#doctor-error-context .doctor-chat-error', '#doctor-messages .doctor-chat-message.user', '#doctor-messages .doctor-chat-ai',
          '.doctor-chat-composer', '#doctor-send-btn'];
        for (const entry of await containmentReport(page, edge.map((selector) => ({ selector, sides: ['left', 'right'] })))) {
          expect(entry.missing, `${entry.selector} exists`).toBeUndefined();
          for (const [side, margin] of Object.entries(entry.margins)) expect(margin, `${entry.selector}: paint clear of the clip on the ${side}`).toBeGreaterThanOrEqual(-0.01);
        }
        // Top: only the first block, every scroll container in its chain at its start. Bottom: only the last block, every container at its end.
        await scrollChainTo(page, '.doctor-chat-privacy', 'start');
        const [first] = await containmentReport(page, [{ selector: '.doctor-chat-privacy', sides: ['top'] }]);
        expect(first.margins.top, 'the first block: paint clear of the clip on the top').toBeGreaterThanOrEqual(-0.01);
        await scrollChainTo(page, '.doctor-chat-composer', 'end');
        const [last] = await containmentReport(page, [{ selector: '.doctor-chat-composer', sides: ['bottom'] }]);
        expect(last.margins.bottom, 'the last block: paint clear of the clip on the bottom').toBeGreaterThanOrEqual(-0.01);
      });

      test('SH-06 the column is the board width: 528 px cards in the 560 px sidebar, flush with the pane (no stacked padding)', async ({ page }) => {
        await openChat(page, { palette, renderer });
        await raise(page);
        await showPrivacyChips(page, renderer);
        const content = await rect(page, '#doctor-tab-content');
        const pane = await rect(page, '#doctor-tab-chat');
        near(content.width, 560, 0.5);
        // Plan section 39: the pane reaches into the 16 px page padding so that its clip edge lies outside the column's paint; the column is still 528 px
        // at 16 px from the content edge, and is pinned here in absolute terms (it used to be pinned through the pane).
        near(pane.width, 560, 0.5);
        near(pane.left - content.left, 0, 0.5);
        const columnLeft = content.left + 16;
        const columnRight = columnLeft + 528;
        const card = await rect(page, '#doctor-error-context .doctor-chat-error');
        near(card.width, 528, 0.5);
        near(card.left, columnLeft, 0.5);
        const composer = await rect(page, '.doctor-chat-composer');
        near(composer.width, 528, 0.5);
        near(composer.left, columnLeft, 0.5);
        near((await rect(page, '.doctor-chat-privacy')).left, columnLeft, 0.5);
        near((await rect(page, '.doctor-chat-privacy')).right, columnRight, 0.5);
        // 16 px under the composer (the board), and the first block starts at the top of the pane (the 16 px gap below
        // the title bar is the content padding).
        near(pane.bottom - composer.bottom, 16, 1);
        near((await rect(page, '.doctor-chat-privacy')).top, pane.top, 0.5);
      });

      test('the unscoped legacy `.doctor-card` rule does not reach the chat cards: no margin, no border, 16 px between every block', async ({ page }) => {
        // The floating panel's stylesheet (doctor_ui.js) declares `.doctor-card { margin-bottom: 12px; border: 1px solid #444 }`
        // without a scope. The primitive declares neither, so both win in the chat: 28 px gaps instead of the board's 16, and a
        // grey border drawn next to the primitive's own shadow edge.
        await openChat(page, { palette, renderer });
        await raise(page);
        await ask(page, 'first question');
        await expect(page.locator('#doctor-messages .doctor-chat-ai')).toHaveCount(1);
        await expect.poll(async () => (await page.locator('#doctor-messages .doctor-chat-ai .doctor-chat-message').last().innerText()).trim().length).toBeGreaterThan(0);
        await ask(page, 'second question');
        await expect(page.locator('#doctor-messages .doctor-chat-ai')).toHaveCount(2);
        const cards = page.locator('#doctor-tab-chat .doctor-card');
        expect(await cards.count()).toBeGreaterThanOrEqual(4);
        const computed = await cards.evaluateAll((els) => els.map((el) => {
          const style = getComputedStyle(el);
          return {
            card: `${el.tagName.toLowerCase()}.${[...el.classList].filter((name) => name.startsWith('doctor-')).join('.')}`,
            margins: [style.marginTop, style.marginRight, style.marginBottom, style.marginLeft],
            borderWidths: [style.borderTopWidth, style.borderRightWidth, style.borderBottomWidth, style.borderLeftWidth],
            borderStyles: [style.borderTopStyle, style.borderRightStyle, style.borderBottomStyle, style.borderLeftStyle],
            borderImage: style.borderImageSource,
          };
        }));
        for (const item of computed) {
          expect(item, `${item.card}: margin`).toMatchObject({ margins: ['0px', '0px', '0px', '0px'] });
          expect(item, `${item.card}: border width`).toMatchObject({ borderWidths: ['0px', '0px', '0px', '0px'] });
          expect(item, `${item.card}: border style`).toMatchObject({ borderStyles: ['none', 'none', 'none', 'none'], borderImage: 'none' });
        }
        // The error card has no accent bar either: its left edge is the primitive's, not a legacy `border-left`.
        expect(await page.locator('#doctor-error-context .doctor-chat-error').evaluate((el) => getComputedStyle(el).borderLeftWidth)).toBe('0px');
        // 16 px between consecutive blocks: error card to the message list, answer card to answer card, list to composer.
        const errorCard = await rect(page, '#doctor-error-context .doctor-chat-error');
        const messages = await rect(page, '#doctor-messages');
        near(messages.top - errorCard.bottom, 16, 0.5);
        // Every pair of consecutive blocks in the message list (question bubble, answer card, question bubble, answer card).
        const gaps = await page.locator('#doctor-messages').evaluate((list) => {
          const boxes = [...list.children].map((el) => el.getBoundingClientRect());
          return boxes.slice(1).map((box, index) => box.top - boxes[index].bottom);
        });
        expect(gaps.length).toBeGreaterThanOrEqual(3);
        for (const gap of gaps) near(gap, 16, 0.5);
        near((await rect(page, '.doctor-chat-composer')).top - messages.bottom, 16, 0.5);
      });

      test('V1 the error well, the full-text well and the box use the field face (board: white in light, #101114 in dark)', async ({ page }) => {
        await openChat(page, { palette, renderer });
        await raise(page);
        const expected = theme === 'light' ? 'rgb(255, 255, 255)' : 'rgb(16, 17, 20)';
        for (const selector of ['.doctor-chat-card__error', '.doctor-chat-card__full-text', '#doctor-input']) {
          expect(await page.locator(selector).first().evaluate((el) => getComputedStyle(el).backgroundColor), selector).toBe(expected);
        }
      });

      test('V3 and V6 the suggestion label has the weight and the colour of the suggestion text', async ({ page }) => {
        await openChat(page, { palette, renderer });
        await raise(page);
        const weights = await page.evaluate(() => ({
          label: getComputedStyle(document.querySelector('.doctor-chat-suggestion__label')).fontWeight,
          body: getComputedStyle(document.querySelector('.doctor-chat-suggestion__body')).fontWeight,
          labelColour: getComputedStyle(document.querySelector('.doctor-chat-suggestion__label')).color,
          bodyColour: getComputedStyle(document.querySelector('.doctor-chat-suggestion__body')).color,
        }));
        expect(weights.label).toBe(weights.body);
        // V6: the board draws the label inside one paragraph of one colour.
        expect(weights.labelColour).toBe(weights.bodyColour);
      });

      test('V4 no emoji in the chat column: text, labels and button content, with a code block and its copy button', async ({ page }) => {
        await openChat(page, { palette, renderer });
        await raise(page);
        await ask(page, 'analyze');
        await expect(page.locator('#doctor-messages .doctor-chat-ai')).toHaveCount(1);
        if (renderer === 'island') await expect(page.locator('#doctor-messages pre .copy-btn')).toHaveCount(1);
        const found = await page.evaluate(() => {
          const pictographic = /\p{Extended_Pictographic}/u;
          const column = document.querySelector('#doctor-tab-chat');
          const texts = [['column text', column.innerText]];
          for (const el of column.querySelectorAll('button, [title], [aria-label]')) {
            texts.push([`${el.tagName.toLowerCase()}#${el.id}.${el.className} text`, el.textContent || '']);
            texts.push([`${el.tagName.toLowerCase()}#${el.id}.${el.className} title/aria-label`, `${el.getAttribute('title') || ''} ${el.getAttribute('aria-label') || ''}`]);
          }
          return texts.filter(([, text]) => pictographic.test(text)).map(([where, text]) => `${where}: ${text.slice(0, 40)}`);
        });
        expect(found).toEqual([]);
      });

      test('V4 the code copy button is an icon with an accessible name, and shows the check icon after a successful copy', async ({ page, context }) => {
        test.skip(renderer !== 'island', 'the markdown body and its code blocks are island-only (F-F22-18)');
        await context.grantPermissions(['clipboard-read', 'clipboard-write']);
        await openChat(page, { palette, renderer });
        await raise(page);
        await ask(page, 'analyze');
        const button = page.locator('#doctor-messages pre .copy-btn');
        await expect(button).toHaveCount(1);
        await expect(button).toHaveAttribute('aria-label', 'Copy code');
        expect((await button.evaluate((el) => el.textContent)).trim()).toBe('');
        const pathOf = () => button.locator('svg.doctor-icon path').first().getAttribute('d');
        const resting = await pathOf();
        expect(await button.locator('svg.doctor-icon').count()).toBe(1);
        await button.click();
        await expect.poll(pathOf).toBe('m5 12.5 4.5 4.5L19 7.5');
        expect(resting).not.toBe('m5 12.5 4.5 4.5L19 7.5');
      });

      test('V2 in light every code token reaches 4.5:1 against the code block, in dark too', async ({ page }) => {
        test.skip(renderer !== 'island', 'the markdown body and its code blocks are island-only (F-F22-18)');
        await openChat(page, { palette, renderer });
        await raise(page);
        await ask(page, 'analyze');
        await expect(page.locator('#doctor-messages pre code.hljs')).toHaveCount(1);
        const result = await page.evaluate(() => {
          const channels = (value) => value.match(/[\d.]+/g).slice(0, 4).map(Number);
          const luminance = ([r, g, b]) => {
            const lin = (c) => { const v = c / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
            return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
          };
          const ratio = (a, b) => { const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };
          const pre = document.querySelector('#doctor-messages pre');
          const background = channels(getComputedStyle(pre).backgroundColor);
          const code = pre.querySelector('code.hljs');
          const colours = new Map([[getComputedStyle(code).color, 'code.hljs']]);
          for (const el of code.querySelectorAll('[class*="hljs-"]')) colours.set(getComputedStyle(el).color, el.className);
          return {
            background: background.join(','),
            alpha: background[3] ?? 1,
            ratios: [...colours].map(([colour, where]) => ({ where, colour, ratio: +ratio(channels(colour), background).toFixed(2) })),
          };
        });
        expect(result.alpha, 'the code block background is opaque').toBe(1);
        expect(result.ratios.length).toBeGreaterThan(2);
        for (const item of result.ratios) expect(item.ratio, `${item.where} ${item.colour} on ${result.background}`).toBeGreaterThanOrEqual(4.5);
      });

      test('with the side padding gone, the focus ring of every chat control is drawn inside the clipped column', async ({ page }) => {
        // `.doctor-chat` clips horizontally (overflow-x: hidden): a ring that is drawn outside the box of an edge-flush
        // control, such as the provider select at the right edge, would be cut. The ring extent is read from the
        // computed outline and box-shadow of the focused control.
        await openChat(page, { palette, renderer });
        await raise(page);
        await showPrivacyChips(page, renderer);
        // The island disables Send while the box is empty (F-F22-19), and a disabled button cannot take focus.
        await page.fill('#doctor-input', 'text');
        const controls = ['#doctor-provider-quick-switch', '#doctor-chat-locate-btn', '#doctor-analyze-btn', '#doctor-error-context summary', '#doctor-input', '#doctor-clear-btn', '#doctor-send-btn'];
        for (const selector of controls) {
          const control = page.locator(selector).first();
          await control.focus();
          // Keyboard modality, so that :focus-visible matches (a script focus after a pointer press would not).
          await page.keyboard.press('Shift+Tab');
          await page.keyboard.press('Tab');
          const result = await control.evaluate((el) => {
            const column = el.closest('.doctor-chat').getBoundingClientRect();
            const box = el.getBoundingClientRect();
            const style = getComputedStyle(el);
            let outset = { left: 0, right: 0, top: 0, bottom: 0 };
            const grow = (next) => { outset = { left: Math.max(outset.left, next.left), right: Math.max(outset.right, next.right), top: Math.max(outset.top, next.top), bottom: Math.max(outset.bottom, next.bottom) }; };
            if (style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0) {
              const reach = Math.max(0, parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset || '0'));
              grow({ left: reach, right: reach, top: reach, bottom: reach });
            }
            for (const shadow of style.boxShadow.split(/,(?![^(]*\))/)) {
              if (!shadow.trim() || shadow.trim() === 'none' || /inset/.test(shadow)) continue;
              const lengths = [...shadow.matchAll(/(-?[\d.]+)px/g)].map((m) => parseFloat(m[1]));
              const [ox = 0, oy = 0, blur = 0, spread = 0] = lengths;
              grow({ left: Math.max(0, spread + blur - ox), right: Math.max(0, spread + blur + ox), top: Math.max(0, spread + blur - oy), bottom: Math.max(0, spread + blur + oy) });
            }
            // Ring presence does not depend on its reach: an inward ring (negative offset) has a reach of 0.
            const hasOutline = style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0;
            const hasShadowRing = style.boxShadow.split(/,(?![^(]*\))/).some((shadow) => {
              if (!shadow.trim() || shadow.trim() === 'none' || /inset/.test(shadow)) return false;
              const [, , blur = 0, spread = 0] = [...shadow.matchAll(/(-?[\d.]+)px/g)].map((m) => parseFloat(m[1]));
              return blur > 0 || spread > 0;
            });
            return {
              focusVisible: el.matches(':focus-visible'),
              hasRing: hasOutline || hasShadowRing,
              outset,
              inside: { left: box.left - outset.left - column.left, right: column.right - (box.right + outset.right), top: box.top - outset.top - column.top },
            };
          });
          expect(result.focusVisible, `${selector} shows a keyboard focus ring`).toBe(true);
          expect(result.hasRing, `${selector} has a ring`).toBe(true);
          expect(result.inside.left, `${selector}: ring clear of the left clip edge`).toBeGreaterThanOrEqual(-0.5);
          expect(result.inside.right, `${selector}: ring clear of the right clip edge`).toBeGreaterThanOrEqual(-0.5);
          // Plan section 39 (additive): the same control against the real clip region (every clipping ancestor up to the content area), because
          // `.doctor-chat` is no longer the outermost clip once its border box is widened.
          const [real] = await containmentReport(page, [{ selector, sides: ['left', 'right'] }]);
          expect(real.margins.left, `${selector}: ring clear of the real clip region on the left`).toBeGreaterThanOrEqual(-0.5);
          expect(real.margins.right, `${selector}: ring clear of the real clip region on the right`).toBeGreaterThanOrEqual(-0.5);
        }
      });

      test('DB-edge the provider select is flush with its row and draws the primitive\'s outer focus ring inside the real clip region (plan section 41)', async ({ page }) => {
        await openChat(page, { palette, renderer });
        await raise(page);
        await showPrivacyChips(page, renderer);
        const selector = '#doctor-provider-quick-switch';
        await page.fill('#doctor-input', 'text');
        const report = await edgeControlReport(page, page.locator(selector), '.doctor-chat-privacy');
        expect(report.focusVisible, 'the select shows a keyboard focus ring').toBe(true);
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

      test('CH-01 the privacy row is 32 px: lock chip, PII chip and a 168 px provider select at the right', async ({ page }) => {
        await openChat(page, { palette, renderer });
        await raise(page);
        await showPrivacyChips(page, renderer);
        const row = page.locator('.doctor-chat-privacy');
        await expect(row).toBeVisible();
        expect(await styleOf(page, '.doctor-chat-privacy', ['height', 'display', 'align-items', 'column-gap', 'flex-wrap'])).toEqual({ height: '32px', display: 'flex', 'align-items': 'center', 'column-gap': '8px', 'flex-wrap': 'nowrap' });
        const lock = page.locator('#doctor-privacy-chip');
        await expect(lock).toHaveClass(/doctor-chip--neutral/);
        await expect(lock).toContainText('Privacy: Basic');
        expect(await lock.locator('svg.doctor-icon').count()).toBe(1);
        const pii = page.locator('#doctor-pii-chip');
        await expect(pii).toHaveClass(/doctor-chip--ok/);
        await expect(pii).toContainText('No PII detected');
        // Emoji and glyphs are gone from the row, and a long chip text truncates with a title instead of wrapping.
        expect(GLYPH.test(await row.innerText())).toBe(false);
        for (const chip of [lock, pii]) {
          expect(await chip.getAttribute('title')).toBeTruthy();
          const text = chip.locator('.doctor-chat-chip__text');
          expect(await text.evaluate((el) => { const s = getComputedStyle(el); return [s.overflow, s.textOverflow, s.whiteSpace]; })).toEqual(['hidden', 'ellipsis', 'nowrap']);
        }
        const select = page.locator('#doctor-provider-quick-switch');
        await expect(select).toHaveClass(/doctor-select/);
        const box = await rect(page, '#doctor-provider-quick-switch');
        near(box.width, 168);
        near(box.height, 32);
        // The select ends flush with the row, as on the board (owner ruling on decision B, plan section 41). Its resting edge and its focus
        // ring are drawn outside its box; that is safe because the clip edge lies 16 px outside the column (plan section 39), pinned by the
        // DB-containment test below and by CL-containment.
        near((await rect(page, '.doctor-chat-privacy')).right - box.right, 0, 0.5);
        // The endpoint text stays in the DOM for assistive technology (visually hidden, not display: none).
        expect(await page.locator('#doctor-provider-quick-status').evaluate((el) => getComputedStyle(el).display)).not.toBe('none');
        // A found PII turns the second chip to the warning set.
        await raise(page, { ...ERROR, analysis_metadata: { sanitization: { privacy_mode: 'strict', pii_found: true } } });
        await showPrivacyChips(page, renderer);
        await expect(page.locator('#doctor-pii-chip')).toHaveClass(/doctor-chip--warn/);
        await expect(page.locator('#doctor-privacy-chip')).toContainText('Privacy: Strict');
      });

      test('CH-02 the error card: chip, meta, title, mono error well, suggestion box, disclosure and the button row', async ({ page }) => {
        await openChat(page, { palette, renderer });
        await raise(page);
        const card = page.locator('#doctor-error-context .doctor-card.doctor-chat-error');
        await expect(card).toBeVisible();
        expect(await card.evaluate((el) => el.tagName)).toBe('SECTION');
        expect(await styleOf(page, '#doctor-error-context .doctor-chat-error', ['border-top-left-radius', 'padding-top', 'padding-left', 'row-gap', 'background-color', 'box-shadow']))
          .toEqual({ 'border-top-left-radius': '12px', 'padding-top': '16px', 'padding-left': '16px', 'row-gap': '12px', 'background-color': await expectedValue(page, 'background-color', 'var(--doctor-surface-card)'), 'box-shadow': await expectedValue(page, 'box-shadow', 'var(--doctor-card-shadow)') });

        const head = '#doctor-error-context .doctor-chat-card__head';
        expect(await styleOf(page, head, ['height', 'display', 'align-items', 'column-gap'])).toEqual({ height: '20px', display: 'flex', 'align-items': 'center', 'column-gap': '8px' });
        await expect(page.locator(`${head} .doctor-chip--error`)).toHaveText('Error');
        await expect(page.locator(`${head} .doctor-chat-card__meta`)).toHaveText('Node #99 · 5:19:48 PM');
        expect(await styleOf(page, `${head} .doctor-chat-card__meta`, ['font-size', 'line-height', 'color'])).toEqual({ 'font-size': '11px', 'line-height': '14px', color: await expectedValue(page, 'color', 'var(--doctor-text-tertiary)') });
        // No category in the payload: no category meta. With one: it sits at the right.
        expect(await page.locator(`${head} .doctor-chat-card__category`).count()).toBe(0);
        await raise(page, { ...ERROR, category: 'memory' });
        const category = page.locator(`${head} .doctor-chat-card__category`);
        await expect(category).toHaveText('Memory');
        near((await rect(page, `${head} .doctor-chat-card__category`)).right, (await rect(page, head)).right);

        // sidebar.spec.js:1170 reads the second div of the card: the node title is the first, the error well the second.
        const title = '#doctor-error-context .doctor-chat-card__title';
        await expect(page.locator(title)).toHaveText('LTXAVTextEncoderLoader');
        expect(await styleOf(page, title, ['font-size', 'line-height', 'font-weight'])).toEqual({ 'font-size': '14px', 'line-height': '20px', 'font-weight': '600' });
        const well = '#doctor-error-context .doctor-chat-card__error';
        expect(await page.locator('#doctor-error-context div').nth(0).getAttribute('class')).toContain('doctor-chat-card__title');
        expect(await page.locator('#doctor-error-context div').nth(1).getAttribute('class')).toContain('doctor-chat-card__error');
        await expect(page.locator(well)).toHaveText('ValueError: invalid tokenizer');
        expect(await styleOf(page, well, ['font-family', 'font-size', 'line-height', 'background-color', 'border-top-left-radius', 'padding-top', 'padding-left']))
          .toEqual({ 'font-family': await expectedValue(page, 'font-family', 'var(--doctor-font-mono)'), 'font-size': '12px', 'line-height': '16px', 'background-color': await expectedValue(page, 'background-color', 'var(--doctor-field-face)'), 'border-top-left-radius': '7px', 'padding-top': '8px', 'padding-left': '12px' });

        // F-F22-15: the whole suggestion in a nested box with the lightbulb icon; no doubled or added stop.
        const suggestion = page.locator('#doctor-error-context .doctor-chat-suggestion');
        await expect(suggestion).toHaveClass(/doctor-nested/);
        await expect(suggestion).toContainText('Check the text_encoder file name. Download the tokenizer files again.');
        expect((await suggestion.innerText()).match(/\.\./)).toBeNull();
        expect(await styleOf(page, '#doctor-error-context .doctor-chat-suggestion', ['background-color', 'border-top-left-radius', 'padding-top', 'column-gap'])).toEqual({ 'background-color': await expectedValue(page, 'background-color', 'var(--doctor-surface-nested)'), 'border-top-left-radius': '9px', 'padding-top': '12px', 'column-gap': '10px' });
        expect(await styleOf(page, '#doctor-error-context .doctor-chat-suggestion svg.doctor-icon', ['color'])).toEqual({ color: await expectedValue(page, 'color', 'var(--doctor-category-workflow)') });
        // No suggestion in the payload: the box is omitted.
        await raise(page, { ...ERROR, suggestion: undefined });
        expect(await page.locator('#doctor-error-context .doctor-chat-suggestion').count()).toBe(0);

        // The full error is collapsed text (never markup) under a glyph-free disclosure.
        const details = page.locator('#doctor-error-context details.doctor-chat-card__full');
        const summary = details.locator('summary.doctor-disclosure');
        await expect(summary).toContainText('Show full error details');
        expect(GLYPH.test(await summary.innerText())).toBe(false);
        expect(await details.evaluate((el) => el.open)).toBe(false);
        await summary.click();
        await expect(details.locator('.doctor-chat-card__full-text')).toContainText('File "nodes.py", line 12, in load');

        // Buttons: Locate (secondary) and Analyze (the only primary), equal width, 32 px, one row.
        const row = '#doctor-error-context .doctor-btn-row';
        const locate = await rect(page, '#doctor-chat-locate-btn');
        const analyze = await rect(page, '#doctor-analyze-btn');
        near(locate.width, analyze.width);
        near(locate.height, 32);
        near(analyze.height, 32);
        near(locate.top, analyze.top);
        expect(locate.right).toBeLessThanOrEqual(analyze.left + 1);
        expect(await page.locator('#doctor-error-context .doctor-btn--primary').count()).toBe(1);
        await expect(page.locator('#doctor-analyze-btn')).toHaveClass(/doctor-btn--primary/);
        expect(await page.locator(`${row} .doctor-btn`).first().getAttribute('id')).toBe('doctor-chat-locate-btn');
        await expect(page.locator('#doctor-chat-locate-notice')).toBeHidden();
        expect(await page.locator('#doctor-chat-locate-notice').getAttribute('role')).toBe('status');
        expect(GLYPH.test(await page.locator('#doctor-error-context .doctor-btn-row').innerText())).toBe(false);
      });

      test('CH-02 without a node id there is no Locate button and the lone Analyze button sits at the right', async ({ page }) => {
        await openChat(page, { palette, renderer });
        await raise(page, { ...ERROR, node_context: { node_name: 'KSampler', node_class: 'KSampler' } });
        await expect(page.locator('#doctor-error-context')).toBeVisible();
        expect(await page.locator('#doctor-chat-locate-btn').count()).toBe(0);
        await expect(page.locator('#doctor-error-context .doctor-btn-row')).toHaveClass(/doctor-btn-row--end/);
        const card = await rect(page, '#doctor-error-context .doctor-chat-error');
        const analyze = await rect(page, '#doctor-analyze-btn');
        near(analyze.right, card.right - 16);
        expect(analyze.width).toBeLessThan(card.width / 2);
        // The first button of the card is Analyze (sidebar.spec.js:2009 clicks it).
        expect(await page.locator('#doctor-error-context button').first().getAttribute('id')).toBe('doctor-analyze-btn');
      });

      test('CH-02 the full error is text: injected markup in it is never parsed', async ({ page }) => {
        await openChat(page, { palette, renderer });
        await raise(page, { ...ERROR, last_error: 'Traceback:\n<img src=x onerror="window.__f22Xss=(window.__f22Xss||0)+1">\nValueError: boom' });
        await page.locator('#doctor-error-context details.doctor-chat-card__full summary').click();
        await expect(page.locator('.doctor-chat-card__full-text')).toContainText('<img src=x onerror=');
        expect(await page.locator('#doctor-error-context img').count()).toBe(0);
        expect(await page.evaluate(() => window.__f22Xss || 0)).toBe(0);
      });

      test('F-F22-21 an attack payload in every data field of the card reaches the page as text and nothing else', async ({ page }) => {
        // Guard for the shared builders, which both renderers write with innerHTML: the unit tests parse their output,
        // this test proves the same in the browser. The old markup did not draw these fields, so it is not green at base.
        await openChat(page, { palette, renderer });
        await page.evaluate(() => { window.__x = undefined; });
        await raise(page, {
          ...ERROR,
          last_error: `Traceback:\n${PAYLOAD}\nValueError: ${PAYLOAD}`,
          node_context: { node_id: PAYLOAD, node_name: PAYLOAD, node_class: PAYLOAD },
          suggestion: `💡 SUGGESTION: ${PAYLOAD}`,
          category: PAYLOAD,
          analysis_metadata: { sanitization: { privacy_mode: PAYLOAD, pii_found: true } },
        });
        await showPrivacyChips(page, renderer);
        const card = page.locator('#doctor-error-context');
        await expect(card.locator('.doctor-chat-card__title')).toHaveText(PAYLOAD);
        expect(await page.locator('#doctor-chat-locate-btn').getAttribute('data-node')).toBe(PAYLOAD);
        await expect(card.locator('.doctor-chat-card__category')).toHaveText(PAYLOAD);
        await expect(card.locator('.doctor-chat-suggestion')).toContainText(PAYLOAD);
        await expect(page.locator('#doctor-privacy-chip')).toContainText(PAYLOAD);
        expect(await page.locator('#doctor-tab-chat img, #doctor-tab-chat script').count()).toBe(0);
        expect(await page.evaluate(() => [...document.querySelectorAll('#doctor-tab-chat *')]
          .flatMap((el) => [...el.attributes].map((attr) => attr.name)).filter((name) => /^on/i.test(name)))).toEqual([]);
        expect(await page.evaluate(() => window.__x)).toBeUndefined();
        // The pending header and the provider labels are builder output too.
        await ask(page, PAYLOAD);
        await expect(page.locator('#doctor-messages .doctor-chat-message.user')).toHaveText(PAYLOAD);
        expect(await page.locator('#doctor-tab-chat img').count()).toBe(0);
        expect(await page.evaluate(() => window.__x)).toBeUndefined();
      });

      test('a user bubble is exactly as tall as its lines: 38 px for one line, 56 px for two (no markdown margins or trailing line)', async ({ page }) => {
        // Found by the CH-09 style comparison: the island renders the bubble through markdown (`<p>text</p>` plus a
        // newline); under the bubble's `pre-wrap` the paragraph margins and the newline made a one-line bubble 82 px.
        const replies = [];
        await openChat(page, { palette, renderer, bodies: replies });
        await ask(page, 'one line');
        await expect(page.locator('#doctor-messages .doctor-chat-message.user')).toHaveCount(1);
        await expect.poll(() => replies.length).toBe(1);
        await expect(page.locator('#doctor-send-btn')).toHaveText('Send');
        const heights = async () => page.locator('#doctor-messages .doctor-chat-message.user')
          .evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().height * 10) / 10));
        expect(await heights()).toEqual([38]);
        await page.fill('#doctor-input', 'first line\nsecond line');
        await page.click('#doctor-send-btn');
        await expect.poll(() => replies.length).toBe(2);
        await expect(page.locator('#doctor-messages .doctor-chat-message.user')).toHaveCount(2);
        // The island fills a bubble's text in an effect after the element exists: measure once the text is there.
        await expect(page.locator('#doctor-messages .doctor-chat-message.user').last()).toContainText('second line');
        expect(await heights()).toEqual([38, 56]);
      });

      test('a user message of two paragraphs shows them on separate lines and never runs them together', async ({ page }) => {
        // Guard for the paragraph reset of the bubble (inline paragraphs): the island's markdown makes `<p>` per
        // paragraph, the fallback keeps one text node. Both must start paragraph two on a new line.
        const replies = [];
        await openChat(page, { palette, renderer, bodies: replies });
        await page.fill('#doctor-input', 'alpha paragraph\n\nbeta paragraph');
        await page.click('#doctor-send-btn');
        await expect.poll(() => replies.length).toBe(1);
        const bubble = page.locator('#doctor-messages .doctor-chat-message.user');
        await expect(bubble).toHaveCount(1);
        const lines = await bubble.evaluate((root) => {
          const rectOf = (needle) => {
            const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
            for (let node = walker.nextNode(); node; node = walker.nextNode()) {
              const at = node.data.indexOf(needle);
              if (at < 0) continue;
              const range = document.createRange();
              range.setStart(node, at);
              range.setEnd(node, at + needle.length);
              const rect = range.getBoundingClientRect();
              return { top: rect.top, bottom: rect.bottom, left: rect.left, height: rect.height };
            }
            return null;
          };
          return { one: rectOf('alpha paragraph'), two: rectOf('beta paragraph'), bubble: root.getBoundingClientRect().height };
        });
        expect(lines.one).not.toBeNull();
        expect(lines.two).not.toBeNull();
        // Paragraph two starts below paragraph one (a new line box), at the same left edge.
        expect(lines.two.top).toBeGreaterThanOrEqual(lines.one.bottom - 1);
        near(lines.two.left, lines.one.left);
        // At least two line boxes plus the bubble padding.
        expect(lines.bubble).toBeGreaterThanOrEqual(56);
      });

      test('CH-06 CH-07 the user bubble, the streaming card with its info chip, and CH-03 the AI card header', async ({ page }) => {
        const hold = deferred();
        await openChat(page, { palette, renderer, holds: [hold.promise] });
        await raise(page);
        await ask(page, 'Can I use a different encoder?');
        const bubble = '#doctor-messages .doctor-chat-message.user';
        await expect(page.locator(bubble)).toHaveText('Can I use a different encoder?');
        expect(await styleOf(page, bubble, ['background-color', 'border-top-left-radius', 'padding-top', 'padding-right', 'color', 'max-width'])).toMatchObject({
          'background-color': await expectedValue(page, 'background-color', 'var(--doctor-surface-raised)'), 'border-top-left-radius': '12px', 'padding-top': '10px', 'padding-right': '14px', color: await expectedValue(page, 'color', 'var(--doctor-text-primary)'),
        });
        const messages = await rect(page, '#doctor-messages');
        const user = await rect(page, bubble);
        near(user.right, messages.right - (await page.locator('#doctor-messages').evaluate((el) => parseFloat(getComputedStyle(el).paddingRight))));
        // Plan section 39: the list's box is 16 px wider on each side (its clip edge moved outward, with cancelling padding), so the bound is taken on the
        // content width, exactly the 528 px it was measured on before.
        const listPadding = await page.locator('#doctor-messages').evaluate((el) => parseFloat(getComputedStyle(el).paddingLeft) + parseFloat(getComputedStyle(el).paddingRight));
        expect(user.width).toBeLessThanOrEqual(0.8 * (messages.width - listPadding - 32) + 1);

        // CH-07: while the request is held the reply card has the info chip at the right of its header; Send keeps its label.
        const card = '#doctor-messages .doctor-chat-ai';
        const chip = page.locator(`${card} .doctor-chat-card__head .doctor-chip--info`);
        await expect(chip).toHaveText('Thinking...');
        near((await rect(page, `${card} .doctor-chat-card__head .doctor-chip--info`)).right, (await rect(page, `${card} .doctor-chat-card__head`)).right);
        await expect(page.locator('#doctor-send-btn')).toBeDisabled();
        await expect(page.locator('#doctor-send-btn')).toHaveText('Send');
        hold.resolve();
        await expect(chip).toHaveCount(0);

        // CH-03: 16 px stethoscope icon in the accent ink, the label, and the time at the right.
        const head = `${card} .doctor-chat-card__head`;
        expect(await styleOf(page, head, ['height', 'display', 'column-gap'])).toEqual({ height: '20px', display: 'flex', 'column-gap': '8px' });
        const icon = page.locator(`${head} svg.doctor-icon`).first();
        expect(await icon.evaluate((el) => [el.getBoundingClientRect().width, el.getBoundingClientRect().height, getComputedStyle(el).color])).toEqual([16, 16, await expectedValue(page, 'color', 'var(--doctor-accent-ink)')]);
        await expect(page.locator(`${head} .doctor-chat-card__label`)).toHaveText('AI Analysis');
        expect(await styleOf(page, `${head} .doctor-chat-card__label`, ['font-size', 'line-height', 'font-weight'])).toEqual({ 'font-size': '12px', 'line-height': '16px', 'font-weight': '500' });
        await expect(page.locator(`${head} .doctor-chat-card__meta`)).toHaveText(/^\d{1,2}:\d{2}:\d{2}\s?(AM|PM)$/);
        near((await rect(page, `${head} .doctor-chat-card__meta`)).right, (await rect(page, head)).right);
        // The card around the reply body is a card; the body element keeps the class the other specs read, with the text only.
        await expect(page.locator(card)).toHaveClass(/doctor-card/);
        expect(await page.locator(`${card} > .doctor-chat-message.assistant`).count()).toBe(1);
        expect(await styleOf(page, `${card} .doctor-chat-message.assistant`, ['font-size', 'line-height', 'color'])).toEqual({ 'font-size': '13px', 'line-height': '18px', color: await expectedValue(page, 'color', 'var(--doctor-text-secondary)') });
      });

      test('CH-05 Regenerate is a lone tinted button below the last answer, shown only while idle', async ({ page }) => {
        const hold = deferred();
        const bodies = await openChat(page, { palette, renderer, holds: [null, hold.promise], reply: (n) => `answer ${n}` });
        // No user message yet: nothing to regenerate.
        expect(await page.locator('#doctor-regenerate-btn').count()).toBe(0);
        await ask(page, 'first question');
        await expect(page.locator('#doctor-messages')).toContainText('answer 1');
        const button = page.locator('#doctor-regenerate-btn');
        await expect(button).toBeVisible();
        await expect(button).toHaveClass(/doctor-btn--tinted/);
        await expect(button).toHaveText('Regenerate Last');
        expect(GLYPH.test(await button.innerText())).toBe(false);
        expect(await button.locator('svg.doctor-icon').count()).toBe(1);
        // It lives in the last answer's card, at the right edge of that card's content box.
        expect(await button.evaluate((el) => Boolean(el.closest('.doctor-chat-ai')))).toBe(true);
        near((await rect(page, '#doctor-regenerate-btn')).right, (await rect(page, '#doctor-messages .doctor-chat-ai')).right - 16);
        await expect(page.locator('#doctor-regenerate-btn').locator('xpath=..')).toHaveClass(/doctor-btn-row--end/);

        // The click asks the same question again as a new turn through the send path: same request fields, history appended.
        const bubblesBefore = await page.locator('#doctor-messages .doctor-chat-message.user').count();
        await button.click();
        await expect.poll(() => bodies.length).toBe(2);
        expect(bodies[1].messages).toEqual([
          { role: 'user', content: 'first question' },
          { role: 'assistant', content: 'answer 1' },
          { role: 'user', content: 'first question' },
        ]);
        for (const key of ['error_context', 'intent', 'selected_nodes', 'language', 'privacy_mode', 'model', 'base_url']) {
          expect(bodies[1][key], key).toEqual(bodies[0][key]);
        }
        expect(Object.keys(bodies[1]).sort()).toEqual(Object.keys(bodies[0]).sort());
        // While the second request is held the control is absent; the old answer and question stay (append-only).
        await expect(page.locator('#doctor-regenerate-btn')).toHaveCount(0);
        expect(await page.locator('#doctor-messages .doctor-chat-message.user').count()).toBe(bubblesBefore + 1);
        await expect(page.locator('#doctor-messages')).toContainText('answer 1');
        hold.resolve();
        await expect(page.locator('#doctor-messages')).toContainText('answer 2');
        await expect(page.locator('#doctor-regenerate-btn')).toHaveCount(1);
        // It is on the last answer only.
        expect(await page.locator('#doctor-messages .doctor-chat-ai #doctor-regenerate-btn').count()).toBe(1);
        expect(await page.locator('#doctor-messages .doctor-chat-ai').last().locator('#doctor-regenerate-btn').count()).toBe(1);
      });

      test('CH-05 Regenerate follows the send path: a refusing destination answers it exactly as it answers Send', async ({ page }) => {
        const bodies = await openChat(page, { palette, renderer, reply: 'an answer first' });
        await ask(page, 'the question');
        await expect(page.locator('#doctor-messages')).toContainText('an answer first');
        // From now on the destination refuses every request (the same mock for both controls).
        await page.route('**/doctor/chat', (route) => {
          bodies.push(route.request().postDataJSON());
          return route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ error: 'destination_not_allowed' }) });
        });
        const notes = page.locator('#doctor-messages .doctor-chat-message.error, #doctor-messages .doctor-chat-message.assistant');
        const lastNote = () => notes.last().innerText();
        await page.click('#doctor-regenerate-btn');
        await expect.poll(() => bodies.length).toBe(2);
        await expectIdle(page, renderer);
        // An empty note must not satisfy this: the island writes a bubble's text in an effect after the element exists.
        await expect.poll(async () => (await lastNote()).trim()).not.toMatch(/^(an answer first)?$/);
        const viaRegenerate = await lastNote();
        expect(viaRegenerate.trim().length).toBeGreaterThan(0);
        const before = await notes.count();
        await ask(page, 'the question');
        await expect.poll(() => bodies.length).toBe(3);
        await expectIdle(page, renderer);
        // Send adds exactly one new note, and (the island fills a bubble's text in an effect) its text settles to the
        // Regenerate note's text.
        await expect(notes).toHaveCount(before + 1);
        await expect.poll(lastNote).toBe(viaRegenerate);
        // Both requests carried the same question and the same other fields.
        expect(bodies[1].messages.at(-1)).toEqual(bodies[2].messages.at(-1));
        expect(bodies[1].privacy_mode).toBe(bodies[2].privacy_mode);
      });

      test('CH-08 the composer: 72 px well, hint, and equal buttons; D-8 Stop is absent or hidden while idle', async ({ page }) => {
        const hold = deferred();
        await openChat(page, { palette, renderer, holds: [hold.promise] });
        const composer = '#doctor-tab-chat .doctor-chat-composer';
        await expect(page.locator(composer)).toHaveClass(/doctor-card/);
        const input = '#doctor-input';
        expect(await styleOf(page, input, ['height', 'box-sizing', 'font-size', 'line-height', 'background-color', 'border-top-left-radius', 'padding-top', 'padding-left', 'resize', 'overflow-y']))
          .toEqual({ height: '72px', 'box-sizing': 'border-box', 'font-size': '13px', 'line-height': '18px', 'background-color': await expectedValue(page, 'background-color', 'var(--doctor-field-face)'), 'border-top-left-radius': '7px', 'padding-top': '8px', 'padding-left': '10px', resize: 'none', 'overflow-y': 'auto' });
        // The old defect: the well reaching past the button row. Same right edge now.
        near((await rect(page, input)).right, (await rect(page, `${composer} .doctor-btn-row`)).right);
        near((await rect(page, input)).left, (await rect(page, `${composer} .doctor-btn-row`)).left);

        // Idle: two equal buttons, Clear then Send (the only primary); Stop is absent (island) or hidden (vanilla).
        const stop = page.locator('#doctor-stop-btn');
        if (renderer === 'island') await expect(stop).toHaveCount(0);
        else { await expect(stop).toBeHidden(); expect(await stop.getAttribute('hidden')).not.toBeNull(); }
        const idle = await page.locator(`${composer} .doctor-btn-row .doctor-btn:not([hidden])`).evaluateAll((els) => els.map((el) => [el.id, el.getBoundingClientRect().width, el.getBoundingClientRect().height]));
        expect(idle.map((row) => row[0])).toEqual(['doctor-clear-btn', 'doctor-send-btn']);
        near(idle[0][1], idle[1][1]);
        expect(idle.map((row) => row[2])).toEqual([32, 32]);
        expect(await page.locator(`${composer} .doctor-btn--primary`).count()).toBe(1);
        await expect(page.locator('#doctor-send-btn')).toHaveClass(/doctor-btn--primary/);
        // Island only: Send is disabled while the field is empty (the vanilla Send stays enabled, R85-T4 asserts it).
        if (renderer === 'island') {
          await expect(page.locator('#doctor-send-btn')).toBeDisabled();
          await page.fill('#doctor-input', 'x');
          await expect(page.locator('#doctor-send-btn')).toBeEnabled();
          await page.fill('#doctor-input', '');
        }

        // Generating: three equal buttons, Clear, Stop (with its icon), Send; Send disabled.
        await ask(page, 'long question');
        await expect(page.locator('#doctor-stop-btn')).toBeVisible();
        await expect(page.locator('#doctor-send-btn')).toBeDisabled();
        const busy = await page.locator(`${composer} .doctor-btn-row .doctor-btn:not([hidden])`).evaluateAll((els) => els.map((el) => [el.id, el.getBoundingClientRect().width]));
        expect(busy.map((row) => row[0])).toEqual(['doctor-clear-btn', 'doctor-stop-btn', 'doctor-send-btn']);
        near(busy[0][1], busy[1][1]);
        near(busy[1][1], busy[2][1]);
        expect(await page.locator('#doctor-stop-btn svg.doctor-icon').count()).toBe(1);
        hold.resolve();
        if (renderer === 'vanilla') await expect(page.locator('#doctor-send-btn')).toBeEnabled({ timeout: 10000 });
        if (renderer === 'island') await expect(page.locator('#doctor-stop-btn')).toHaveCount(0, { timeout: 10000 });
        else await expect(page.locator('#doctor-stop-btn')).toBeHidden();
      });

      test('CH-08 the workflow hint is shown while the include-workflow setting is off and refreshes when the tab is shown again', async ({ page }) => {
        await openChat(page, { palette, renderer });
        const hint = page.locator('#doctor-chat-hint');
        await expect(hint).toBeVisible();
        await expect(hint).toHaveText('Questions send only the error content. To send the workflow too, turn it on in Settings.');
        expect(await styleOf(page, '#doctor-chat-hint', ['font-size', 'line-height', 'color'])).toEqual({ 'font-size': '11px', 'line-height': '14px', color: await expectedValue(page, 'color', 'var(--doctor-text-tertiary)') });
        await page.evaluate(() => window.app.extensionManager.setting.set('Doctor.Behavior.IncludeWorkflowContext', true));
        await page.click('.doctor-tab-button[data-tab-id="settings"]');
        await page.click('.doctor-tab-button[data-tab-id="chat"]');
        await expect(hint).toBeHidden();
        await page.evaluate(() => window.app.extensionManager.setting.set('Doctor.Behavior.IncludeWorkflowContext', false));
        await page.click('.doctor-tab-button[data-tab-id="settings"]');
        await page.click('.doctor-tab-button[data-tab-id="chat"]');
        await expect(hint).toBeVisible();
      });

      test('message times live in memory only: they are not in the request or in any stored state', async ({ page }) => {
        const bodies = await openChat(page, { palette, renderer, reply: 'answer' });
        await raise(page);
        await ask(page, 'question one');
        await expect(page.locator('#doctor-messages')).toContainText('answer');
        await ask(page, 'question two');
        await expect.poll(() => bodies.length).toBe(2);
        for (const body of bodies) {
          expect(body.messages.every((message) => Object.keys(message).sort().join() === 'content,role'), JSON.stringify(body.messages)).toBe(true);
          expect(JSON.stringify(body)).not.toMatch(/"(time|createdAt|created_at)"/);
        }
        const stored = await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }));
        expect(stored).not.toContain('question one');
        expect(stored).not.toContain('"time"');
      });

      test('the empty state draws an icon, not an emoji', async ({ page }) => {
        await openChat(page, { palette, renderer });
        const text = await page.locator('#doctor-messages').innerText();
        expect(GLYPH.test(text)).toBe(false);
        expect(await page.locator('#doctor-messages svg.doctor-icon').count()).toBeGreaterThan(0);
        await expect(page.locator('#doctor-messages')).toContainText('No errors detected');
      });

      test('a failed request shows a text error in the stream and leaves the composer usable', async ({ page }) => {
        await openChat(page, { palette, renderer, status: 500 });
        await ask(page, 'probe');
        const failure = page.locator('#doctor-messages .doctor-chat-message.error, #doctor-messages .doctor-chat-message.assistant').last();
        await expect(failure).toContainText('Upstream exploded');
        await expect(page.locator('#doctor-input')).toBeEnabled();
        await page.fill('#doctor-input', 'again');
        await expect(page.locator('#doctor-send-btn')).toBeEnabled();
      });
    });
  }

  test.describe(`chat tab, ${theme} theme, island only`, () => {
    test('CH-03 CH-04 the markdown body and the suggested-fix box', async ({ page }) => {
      await openChat(page, { palette, renderer: 'island' });
      await raise(page);
      await ask(page, 'analyze');
      const body = '#doctor-messages .doctor-chat-ai .doctor-chat-message.assistant';
      await expect(page.locator(`${body} strong`)).toHaveText('Root cause');
      expect(await styleOf(page, `${body} code`, ['font-family', 'background-color', 'border-top-left-radius'])).toEqual({
        'font-family': await expectedValue(page, 'font-family', 'var(--doctor-font-mono)'), 'background-color': await expectedValue(page, 'background-color', 'var(--doctor-surface-well)'), 'border-top-left-radius': '5px',
      });
      expect(await styleOf(page, `${body} ol`, ['padding-left', 'row-gap', 'color'])).toEqual({ 'padding-left': '20px', 'row-gap': '6px', color: await expectedValue(page, 'color', 'var(--doctor-text-secondary)') });

      const box = `${body} .doctor-fix-container`;
      await expect(page.locator(box)).toHaveClass(/doctor-nested/);
      expect(await styleOf(page, box, ['background-color', 'border-top-left-radius', 'padding-top', 'row-gap'])).toEqual({ 'background-color': await expectedValue(page, 'background-color', 'var(--doctor-surface-nested)'), 'border-top-left-radius': '9px', 'padding-top': '12px', 'row-gap': '8px' });
      expect(await styleOf(page, `${box} .doctor-fix-box__icon`, ['color'])).toEqual({ color: await expectedValue(page, 'color', 'var(--doctor-status-warn)') });
      await expect(page.locator(`${box} .doctor-fix-box__title`)).toHaveText('Suggested fix');
      const description = page.locator(`${box} .doctor-fix-desc`);
      await expect(description).toContainText('text_encoder');
      await expect(description).toContainText('new_fp16.safetensors');
      expect(await styleOf(page, `${box} .doctor-fix-desc`, ['font-family', 'font-size'])).toEqual({ 'font-family': await expectedValue(page, 'font-family', 'var(--doctor-font-mono)'), 'font-size': '12px' });
      // The lone Apply button (visible label) at the right; it keeps the class and title the fix specs select, and the
      // change text inside the button as visually hidden text (fix-suggestions.spec.js:122 reads it).
      const apply = page.locator(`${box} button.doctor-fix-btn`);
      await expect(apply).toHaveCount(1);
      await expect(apply).toHaveClass(/doctor-btn\b/);
      await expect(apply).toHaveAttribute('title', 'file name must match');
      expect(GLYPH.test((await apply.locator('.doctor-fix-btn__label').innerText()))).toBe(false);
      await expect(apply.locator('.doctor-fix-btn__label')).toHaveText('Apply');
      await expect(apply).toContainText('text_encoder');
      const hidden = await apply.locator('.doctor-sr-only').evaluate((el) => { const s = getComputedStyle(el); return { position: s.position, width: s.width, height: s.height, overflow: s.overflow, display: s.display, visibility: s.visibility, clip: s.clip, clipPath: s.clipPath }; });
      expect(hidden).toMatchObject({ position: 'absolute', width: '1px', height: '1px', overflow: 'hidden' });
      expect(hidden.display).not.toBe('none');
      expect(hidden.visibility).toBe('visible');
      expect(await apply.locator('.doctor-sr-only').getAttribute('aria-hidden')).toBeNull();
      near((await rect(page, `${box} button.doctor-fix-btn`)).right, (await rect(page, box)).right - 12);
      // The R88 mark is an attribute with a CSS rule, not an inline style.
      await apply.evaluate((el) => el.setAttribute('aria-disabled', 'true'));
      expect(await apply.getAttribute('style')).toBeNull();
      expect(await apply.evaluate((el) => getComputedStyle(el).opacity)).toBe('0.5');
    });

    test('CH-03 vanilla exclusions are pinned on the other renderer: no fix box and a plain-text body', async ({ page }) => {
      await openChat(page, { palette, renderer: 'vanilla' });
      await raise(page);
      await ask(page, 'analyze');
      await expect(page.locator('#doctor-messages')).toContainText('Root cause');
      expect(await page.locator('#doctor-messages .doctor-fix-container, #doctor-messages .doctor-fix-btn').count()).toBe(0);
      const body = page.locator('#doctor-messages .doctor-chat-ai .doctor-chat-message.assistant');
      expect(await body.evaluate((el) => el.children.length)).toBe(0);
      expect(await body.innerText()).toContain('**Root cause**');
    });

    test('a Locate refusal from the chat card shows the notice, and a located node is selected after the right workflow opens', async ({ page }) => {
      await openChat(page, { palette, renderer: 'island' });
      await page.evaluate(({ WF_A, WF_B }) => {
        const app = window.app;
        const make = (id) => {
          const node = { id: 5, type: 'KSampler', title: 'KSampler', pos: [10, 20], size: [100, 60], widgets: [{ name: 'steps', type: 'number', value: 20 }] };
          const graph = { id, isRootGraph: true, _nodes: [node], subgraphs: new Map(), extra: {}, serialize() { return { nodes: [], links: [] }; }, getNodeById(c) { return this._nodes.find((n) => String(n.id) === String(c)) || null; } };
          node.graph = graph;
          return { graph, node };
        };
        const workflows = { a: make(WF_A), b: make(WF_B) };
        window.__wf = { ...workflows, open(which) { const graph = workflows[which].graph; app.graph = graph; app.rootGraph = graph; app.canvas.graph = graph; app.canvas.selected_nodes = {}; app.canvas.lastAnimatedBounds = null; } };
        window.__wf.open('a');
        window.api._triggerEvent('execution_error', { detail: { prompt_id: 'p-a', workflow_id: WF_A, node_id: '5', node_type: 'KSampler', exception_type: 'RuntimeError', exception_message: 'chat locate probe', traceback: ['Traceback (most recent call last):\n', 'RuntimeError: chat locate probe\n'] } });
      }, { WF_A, WF_B });
      await expect.poll(() => page.evaluate(() => window.app.Doctor.lastErrorData?.last_error || '')).toContain('chat locate probe');
      await page.evaluate(() => window.__wf.open('b'));
      const locate = page.locator('#doctor-chat-locate-btn');
      const notice = page.locator('#doctor-chat-locate-notice');
      await expect(locate).toBeVisible();
      await locate.click();
      await expect(notice).toBeVisible();
      await expect(notice).toContainText('different workflow');
      expect(await page.evaluate(() => Object.keys(window.app.canvas.selected_nodes))).toEqual([]);
      // The panel's own ids are not reused: a duplicate id would break the strict locators of workflow-ownership.spec.js.
      expect(await page.locator('#doctor-tab-chat #doctor-locate-btn, #doctor-tab-chat #doctor-locate-notice').count()).toBe(0);
      await page.evaluate(() => window.__wf.open('a'));
      await locate.click();
      await expect(notice).toBeHidden();
      await expect.poll(() => page.evaluate(() => Object.keys(window.app.canvas.selected_nodes))).toEqual(['5']);
    });
  });
}

// Overflow: the pane never scrolls sideways, in four languages, in every state (the privacy row cannot wrap, so
// long chip copy truncates).
for (const lang of ['en', 'de', 'ja', 'zh_TW']) {
  for (const renderer of RENDERERS) {
    test(`no horizontal overflow at 560 px: ${lang}, ${renderer}`, async ({ page }) => {
      const hold = deferred();
      await openChat(page, { renderer, lang, holds: [null, hold.promise], reply: (n) => (n === 1 ? REPLY : 'second answer') });
      const states = {
        async empty() {},
        async error() { await raise(page); },
        async reply() { await ask(page, 'analyze'); await expect(page.locator('#doctor-messages .doctor-chat-ai')).toHaveCount(1); },
        async streaming() { await ask(page, 'again'); await expect(page.locator('#doctor-send-btn')).toBeDisabled(); },
      };
      for (const [name, step] of Object.entries(states)) {
        await step();
        const overflow = await page.evaluate(() => {
          const pane = document.querySelector('#doctor-tab-chat');
          const limit = pane.getBoundingClientRect().right + 0.5;
          const offenders = [...pane.querySelectorAll('*')]
            .filter((el) => !el.closest('pre') && !el.closest('.doctor-sr-only') && el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().right > limit)
            .map((el) => `${el.tagName.toLowerCase()}#${el.id}.${el.className}`);
          return { paneScroll: pane.scrollWidth - pane.clientWidth, messagesScroll: (() => { const m = document.querySelector('#doctor-messages'); return m.scrollWidth - m.clientWidth; })(), offenders };
        });
        expect(overflow, `${lang} ${renderer} ${name}`).toEqual({ paneScroll: 0, messagesScroll: 0, offenders: [] });
      }
      hold.resolve();
    });
  }
}

// CH-09: what both renderers draw has one shape (F-F22-18). The island-only parts are excluded here and pinned above.
test.describe('chat renderers share one structure', () => {
  async function shapes(page, renderer, theme) {
    const palette = theme === 'dark' ? 'inline-dark' : 'inline-light';
    await openChat(page, { palette, renderer, reply: 'plain answer' });
    await raise(page, { ...ERROR, category: 'memory' });
    await showPrivacyChips(page, renderer);
    await page.locator('#doctor-error-context details.doctor-chat-card__full summary').click();
    await ask(page, 'question');
    await expect(page.locator('#doctor-messages')).toContainText('plain answer');
    return {
      privacy: await shapeOf(page, '.doctor-chat-privacy'),
      error: await shapeOf(page, '#doctor-error-context'),
      // The bubble element itself: the island renders its text through markdown (a child element), island-only per F-F22-18.
      userBubble: (await shapeOf(page, '#doctor-messages .doctor-chat-message.user')).slice(0, 1),
      aiHeader: await shapeOf(page, '#doctor-messages .doctor-chat-ai .doctor-chat-card__head'),
      composer: await shapeOf(page, '.doctor-chat-composer'),
    };
  }

  for (const theme of ['dark', 'light']) {
    test(`the privacy row, error card, bubble, AI header and composer have the same element and class sequence, ${theme}`, async ({ browser }) => {
      const results = {};
      for (const renderer of RENDERERS) {
        const context = await browser.newContext({ locale: 'en-US', timezoneId: 'Asia/Taipei', baseURL: test.info().project.use.baseURL });
        const page = await context.newPage();
        results[renderer] = await shapes(page, renderer, theme);
        await context.close();
      }
      for (const part of Object.keys(results.island)) {
        expect(results.vanilla[part], `${part} (vanilla vs island)`).toEqual(results.island[part]);
      }
    });
  }

  test('representative computed styles are equal in both renderers', async ({ browser }) => {
    const props = ['font-size', 'line-height', 'font-weight', 'color', 'background-color', 'border-top-left-radius', 'padding-top', 'padding-left', 'row-gap', 'height', 'box-shadow'];
    const selectors = ['.doctor-chat-privacy', '#doctor-privacy-chip', '#doctor-pii-chip', '#doctor-provider-quick-switch', '.doctor-chat-error', '.doctor-chat-card__title', '.doctor-chat-card__error', '.doctor-chat-suggestion', '#doctor-analyze-btn', '#doctor-chat-locate-btn', '#doctor-messages .doctor-chat-message.user', '#doctor-messages .doctor-chat-ai', '.doctor-chat-composer', '#doctor-input', '#doctor-send-btn', '#doctor-clear-btn', '#doctor-chat-hint'];
    const collected = {};
    for (const renderer of RENDERERS) {
      const context = await browser.newContext({ locale: 'en-US', timezoneId: 'Asia/Taipei', baseURL: test.info().project.use.baseURL });
      const page = await context.newPage();
      await openChat(page, { renderer, reply: 'plain answer' });
      await raise(page);
      await showPrivacyChips(page, renderer);
      await ask(page, 'question');
      await expect(page.locator('#doctor-messages')).toContainText('plain answer');
      await expectIdle(page, renderer);
      // Send differs by design while the box is empty (F-F22-19), so both composers hold text when it is sampled.
      await page.fill('#doctor-input', 'next question');
      // Let the button transitions settle first: the island's Send changes face when the box gets text.
      await page.waitForFunction(() => document.getAnimations().length === 0);
      collected[renderer] = {};
      for (const selector of selectors) collected[renderer][selector] = await styleOf(page, selector, props);
      await context.close();
    }
    expect(collected.vanilla).toEqual(collected.island);
  });
});
