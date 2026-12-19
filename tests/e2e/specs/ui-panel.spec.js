/**
 * Floating error-report panel restyle (rows PN-01 to PN-04 of the redesign, board 06 for dark and its light counterpart).
 *
 * Every value is a computed style read in the browser and compared with the design token it must come from (a probe
 * element carries `var(--token)` and its computed value is the expectation), in both themes, at the harness viewport
 * of 1280 x 720 unless a test says otherwise. The panel is the `#doctor-sidebar` aside that `doctor_ui.js` creates; it
 * has no second renderer. Structure the existing specs depend on (`sidebar`, `workflow-ownership`, `settings`,
 * `sidebar-early-error`) is asserted by those specs and stays untouched (see test_f25_panel_contract.py); this file adds
 * the new contract: geometry, the closed state, motion and the glass with its fallbacks (A to C), then the header, the
 * diagnosis section, the hint, the suggestion cases and the states (D to H), the containment of its blocks (I) and
 * overflow with the inline-style count (J).
 */

import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { waitForDoctorReady } from '../utils/helpers.js';
import { containmentReport, edgeControlReport, expectedValue, scrollChainTo, styleOf, waitIdle } from '../utils/doctor-pins.js';

const REPO_ROOT = process.cwd();
const THEMES = [['dark', 'inline-dark'], ['light', 'inline-light']];
const ASIDE = '#doctor-sidebar';
// The close control: the base markup calls it `.doctor-close`, the restyled one `.doctor-panel__close`; the toggle behaviour is the same.
const CLOSE = '#doctor-sidebar .doctor-close, #doctor-sidebar .doctor-panel__close';

test.use({ locale: 'en-US', timezoneId: 'Asia/Taipei' });

function uiTextOf(lang) {
  return { [lang]: JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'i18n_data', `${lang}.json`), 'utf8')).ui_text };
}

/**
 * Open the harness with the real i18n table of `lang` and one host palette, the panel closed (it is created closed and
 * opens on a toggle or on an error). `reducedMotion` emulates the media feature before the first paint.
 */
async function openHarness(page, { palette = 'inline-dark', lang = 'en', width = 1280, height = 720, reducedMotion = null } = {}) {
  await page.route('**/scripts/app.js', (route) => route.fulfill({ status: 200, contentType: 'application/javascript', body: 'export const app = window.app;' }));
  await page.route('**/scripts/api.js', (route) => route.fulfill({ status: 200, contentType: 'application/javascript', body: 'export const api = window.api;' }));
  await page.route('**/doctor/provider_defaults', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }));
  await page.route('**/debugger/set_language', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{"success":true}' }));
  await page.route('**/debugger/last_analysis', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }));
  await page.route('**/doctor/list_models', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{"success":true,"models":[]}' }));
  await page.route('**/mocks/ui-text.json', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(uiTextOf(lang)) }));
  await page.addInitScript((value) => localStorage.setItem('mock_comfyui_setting:Doctor.General.Language', value), lang);
  if (reducedMotion) await page.emulateMedia({ reducedMotion });
  await page.setViewportSize({ width, height });
  await page.goto(`test-harness.html?palette=${palette}`);
  await waitForDoctorReady(page, { timeout: 30000 });
  await page.locator(ASIDE).waitFor({ state: 'attached' });
  // The harness draws a fixed "Ready for Testing" badge at the top right (z-index 10000). It is test-page chrome, not a Doctor element, and it
  // covers the panel's close control (a click on it is intercepted), so it is removed once the page is ready.
  await page.evaluate(() => document.getElementById('test-status')?.remove());
  await waitIdle(page);
}

/** Open or close the panel the way the host menu button does (`Doctor.toggle()`), then wait until it has settled. */
async function setOpen(page, open) {
  await page.evaluate((want) => {
    const doctor = window.app.Doctor;
    if (doctor.isVisible !== want) doctor.toggle();
  }, open);
  if (open) await expect(page.locator(ASIDE)).toHaveClass(/visible/);
  else await expect(page.locator(ASIDE)).not.toHaveClass(/visible/);
  await waitIdle(page);
}

const style = (page, selector, props) => styleOf(page, selector, props);
const near = (actual, expected, tolerance = 0.6) => expect(Math.abs(actual - expected), `${actual} vs ${expected}`).toBeLessThanOrEqual(tolerance);
const squash = (value) => String(value).replace(/\s+/g, '');
const alphaOf = (colour) => {
  const match = /^rgba?\(([^)]*)\)$/.exec(colour.trim());
  if (!match) return null;
  const parts = match[1].split(/[,/]\s*|\s+/).filter(Boolean);
  return parts.length > 3 ? parseFloat(parts[3]) : 1;
};
// A computed colour as [r, g, b, a] on 0-255 (alpha 0-1), whether the browser prints it as rgb()/rgba() or as color(srgb ...), which is how
// it prints a colour-mix(): the board's literal and the token expression are then compared by value, not by spelling.
const channels = (colour) => {
  const numbers = (colour.match(/-?[\d.]+(?:e-?\d+)?/g) || []).map(Number);
  const [first, second, third, alpha = 1] = numbers;
  return /^color\(\s*srgb/.test(colour) ? [first * 255, second * 255, third * 255, alpha] : [first, second, third, alpha];
};

// ---- the second part: fixtures and helpers of the content, states, containment and overflow tests -----------------------------------

const SECTION = '#doctor-latest-log';
const GLYPH = /[\u{1F300}-\u{1FAFF}\u2190-\u21FF\u2600-\u27BF\u25B6\u25BA\u25B8\u2B50\u2705\u274C\u26A1\u2713\u2714\u00D7]/u;
const PAYLOAD = '"><img src=x onerror=window.__x=1>\'&';
const LONG_LINE = `LongUnbrokenLine_${'x'.repeat(400)}`;

const ERROR = {
  last_error: 'Traceback (most recent call last):\n  File "nodes.py", line 12, in load\nValueError: invalid tokenizer',
  timestamp: '2026-12-18T17:19:48',
  node_context: { node_id: '99', node_name: 'LTXAVTextEncoderLoader', node_class: 'LTXAVTextEncoderLoader' },
  suggestion: '\uD83D\uDCA1 SUGGESTION: Check the text_encoder file name. Download the tokenizer files again.',
  analysis_metadata: { sanitization: { privacy_mode: 'basic', pii_found: false } },
};
// More than 500 characters, so the full-error disclosure appears; one very long unbroken line must scroll inside its own box.
const LONG_ERROR = {
  ...ERROR,
  last_error: ['Traceback (most recent call last):',
    ...Array.from({ length: 14 }, (_, index) => `  File "module_${index}.py", line ${index + 10}, in step_${index}`),
    `  ${LONG_LINE}`, 'ValueError: invalid tokenizer'].join('\n'),
};
const VALIDATION_ERROR = {
  ...ERROR,
  last_error: 'Failed to validate prompt for output 9:\n* KSampler 3:\n  - Value not in list: ckpt_name\nOutput will be ignored',
};

/** A UI string of the language, which must exist and be plain text (a missing key fails here, naming it). */
function key(lang, name) {
  const value = uiTextOf(lang)[lang][name];
  expect(typeof value === 'string' && value.trim().length > 0, `i18n key ${lang}.${name} exists`).toBe(true);
  return value;
}

const raise = (page, data = ERROR) => page.evaluate((error) => window.app.Doctor.handleNewError(error), data);

/** Open the harness, raise `data` (when given) and leave the panel open and settled. */
async function openWithError(page, data = ERROR, options = {}) {
  await openHarness(page, options);
  if (data) await raise(page, data);
  await setOpen(page, true);
}

/** Expand the full-error disclosure: the restyled button, or the base `summary`. */
async function expandTraceback(page) {
  await page.locator(`${SECTION} :is(.doctor-panel__disclosure, summary)`).first().click();
  await waitIdle(page);
}

/** Each hook must exist exactly once: a missing one fails here by name, not after a 10 s wait inside a style read. */
async function needHooks(page, selectors) {
  for (const selector of selectors) await expect(page.locator(selector), `the hook ${selector}`).toHaveCount(1);
}

const textOf = (page, selector) => page.locator(selector).first().evaluate((el) => el.textContent.replace(/\s+/g, ' ').trim());

for (const [theme, palette] of THEMES) {
  test.describe(`floating panel geometry, motion and glass, ${theme} theme`, () => {
    // A. PN-01 geometry and the closed state ------------------------------------------------------------------------------

    test(`A1 the open panel is the board's glass aside: inset 16, width 372, radius 16, padding 8, gap 8 (${theme})`, async ({ page }) => {
      await openHarness(page, { palette });
      await setOpen(page, true);
      const box = await page.locator(ASIDE).boundingBox();
      near(box.y, 16);
      near(1280 - (box.x + box.width), 16);
      near(720 - (box.y + box.height), 16);
      near(box.width, 372);
      const computed = await style(page, ASIDE, ['border-top-left-radius', 'padding-top', 'padding-right', 'padding-bottom', 'padding-left', 'row-gap']);
      expect(computed).toEqual({
        'border-top-left-radius': '16px', 'padding-top': '8px', 'padding-right': '8px', 'padding-bottom': '8px', 'padding-left': '8px', 'row-gap': '8px',
      });
    });

    test(`A2 the panel stays a fixed overlay at z-index 9000 and the toggle and the close control flip the visible class (${theme})`, async ({ page }) => {
      await openHarness(page, { palette });
      expect(await style(page, ASIDE, ['position', 'z-index'])).toEqual({ position: 'fixed', 'z-index': '9000' });
      await setOpen(page, true);
      expect(await page.evaluate(() => window.app.Doctor.isVisible)).toBe(true);
      await page.locator(CLOSE).click();
      await expect(page.locator(ASIDE)).not.toHaveClass(/visible/);
      expect(await page.evaluate(() => window.app.Doctor.isVisible)).toBe(false);
      await setOpen(page, true);
      expect(await style(page, ASIDE, ['position', 'z-index'])).toEqual({ position: 'fixed', 'z-index': '9000' });
    });

    test(`A3 a viewport 360 px wide clamps the width to 328 (${theme})`, async ({ page }) => {
      await openHarness(page, { palette, width: 360, height: 720 });
      await setOpen(page, true);
      const box = await page.locator(ASIDE).boundingBox();
      near(box.width, 328);
      near(360 - (box.x + box.width), 16);
      near(box.x, 16);
    });

    test(`A4 the content scrolls inside the aside and the header stays put (${theme})`, async ({ page }) => {
      await openHarness(page, { palette });
      await setOpen(page, true);
      // Filler that makes the content area taller than the aside, independent of the renderer under test.
      await page.evaluate(() => {
        const filler = document.createElement('div');
        filler.id = 'pin-filler';
        filler.textContent = 'filler';
        filler.setAttribute('aria-hidden', 'true');
        filler.style.height = '2400px';
        document.querySelector('#doctor-content-area').appendChild(filler);
      });
      const content = await style(page, '#doctor-content-area', ['overflow-y', 'overscroll-behavior-y']);
      expect(content['overflow-y']).toBe('auto');
      expect(content['overscroll-behavior-y']).toBe('contain');
      const header = page.locator('#doctor-sidebar .doctor-panel__header');
      await expect(header, 'the restyled header').toHaveCount(1);
      const before = await header.boundingBox();
      const scrolled = await page.evaluate(() => {
        const area = document.querySelector('#doctor-content-area');
        area.scrollTop = area.scrollHeight;
        return { scrollTop: area.scrollTop, asideScroll: document.querySelector('#doctor-sidebar').scrollTop };
      });
      expect(scrolled.scrollTop, 'the content area scrolled').toBeGreaterThan(100);
      expect(scrolled.asideScroll, 'the aside itself does not scroll').toBe(0);
      const after = await header.boundingBox();
      expect({ x: after.x, y: after.y, width: after.width, height: after.height }).toEqual({ x: before.x, y: before.y, width: before.width, height: before.height });
    });

    for (const reduce of [false, true]) {
      test(`A5 closed means out of the viewport and inert, open covers the point${reduce ? ', with reduced motion' : ''} (${theme})`, async ({ page }) => {
        await openHarness(page, { palette, reducedMotion: reduce ? 'reduce' : null });
        const probe = () => page.evaluate(() => {
          const element = document.elementFromPoint(window.innerWidth - 20, window.innerHeight / 2);
          return { inside: Boolean(element && element.closest('#doctor-sidebar')), pointerEvents: getComputedStyle(document.querySelector('#doctor-sidebar')).pointerEvents };
        });
        const initial = await probe();
        expect(initial.inside, 'closed at the start: the point is not inside the aside').toBe(false);
        expect(initial.pointerEvents, 'closed at the start').toBe('none');
        await setOpen(page, true);
        const open = await probe();
        expect(open.inside, 'open: the aside covers the point').toBe(true);
        expect(open.pointerEvents, 'open').toBe('auto');
        await setOpen(page, false);
        const closed = await probe();
        expect(closed.inside, 'closed again: the point is not inside the aside').toBe(false);
        expect(closed.pointerEvents, 'closed again').toBe('none');
      });
    }

    test(`A6 the panel is never visibility hidden, closed or open (${theme})`, async ({ page }) => {
      await openHarness(page, { palette });
      expect((await style(page, ASIDE, ['visibility'])).visibility).toBe('visible');
      await setOpen(page, true);
      expect((await style(page, ASIDE, ['visibility'])).visibility).toBe('visible');
    });

    // B. Motion ---------------------------------------------------------------------------------------------------------

    test(`B1 the slide is a transform and opacity transition of 0.2s, not a layout property (${theme})`, async ({ page }) => {
      await openHarness(page, { palette });
      const computed = await style(page, ASIDE, ['transition-property', 'transition-duration']);
      const properties = computed['transition-property'].split(',').map((entry) => entry.trim());
      const durations = computed['transition-duration'].split(',').map((entry) => entry.trim());
      expect(properties).toEqual(expect.arrayContaining(['transform', 'opacity']));
      expect(properties).not.toContain('right');
      expect(properties).not.toContain('all');
      expect(durations.length).toBeGreaterThan(0);
      for (const duration of durations) expect(duration).toBe('0.2s');
    });

    test(`B2 reduced motion removes the aside's own transition (${theme})`, async ({ page }) => {
      await openHarness(page, { palette, reducedMotion: 'reduce' });
      const durations = (await style(page, ASIDE, ['transition-duration']))['transition-duration'].split(',').map((entry) => entry.trim());
      for (const duration of durations) expect(duration).toBe('0s');
    });

    // C. Glass and its fallbacks (the F20 technique of ui-redesign-primitives.spec.js) ----------------------------------

    test(`C1 with backdrop-filter available the aside is the glass: blur, saturation, translucent face, the glass shadow (${theme})`, async ({ page }) => {
      await openHarness(page, { palette });
      await setOpen(page, true);
      const glass = await style(page, ASIDE, ['backdrop-filter', 'background-color', 'box-shadow']);
      expect(squash(glass['backdrop-filter'])).toContain('blur(24px)');
      expect(squash(glass['backdrop-filter'])).toContain('saturate(1.8)');
      const alpha = alphaOf(glass['background-color']);
      expect(alpha, `background ${glass['background-color']}`).not.toBeNull();
      expect(alpha).toBeLessThan(1);
      expect(glass['box-shadow']).toBe(await expectedValue(page, ASIDE, 'box-shadow', 'var(--doctor-glass-shadow)'));
    });

    test(`C2 forced colors keep a visible edge and drop the blur (gating) (${theme})`, async ({ page }) => {
      await openHarness(page, { palette });
      await setOpen(page, true);
      await page.emulateMedia({ forcedColors: 'active' });
      const glass = await style(page, ASIDE, ['backdrop-filter', 'border-top-width', 'border-top-color']);
      expect(glass['backdrop-filter']).toBe('none');
      expect(glass['border-top-width']).toBe('1px');
      expect(glass['border-top-color']).not.toBe('rgba(0, 0, 0, 0)');
    });

    test(`C3 the stylesheets swap the glass for an opaque solid under reduced transparency and without backdrop-filter (structure, gating) (${theme})`, async ({ page }) => {
      await openHarness(page, { palette });
      const found = await page.evaluate(() => {
        const unreadable = [];
        const rules = [];
        const walk = (list, sheetName, conditions) => {
          for (const rule of list) {
            if (rule.type === CSSRule.MEDIA_RULE || rule.type === CSSRule.SUPPORTS_RULE) {
              walk(rule.cssRules, sheetName, [...conditions, { kind: rule.type === CSSRule.MEDIA_RULE ? 'media' : 'supports', text: rule.conditionText || rule.media?.mediaText || '' }]);
            } else if (rule.type === CSSRule.STYLE_RULE && conditions.length) {
              const selectors = rule.selectorText.split(',').map((entry) => entry.trim());
              if (selectors.includes('#doctor-sidebar')) {
                rules.push({
                  sheet: sheetName, conditions, selector: '#doctor-sidebar',
                  background: rule.style.getPropertyValue('background') || rule.style.getPropertyValue('background-color'),
                  backdrop: rule.style.getPropertyValue('backdrop-filter'),
                });
              }
            }
          }
        };
        for (const sheet of document.styleSheets) {
          try { walk(sheet.cssRules, sheet.href || sheet.ownerNode?.id || 'inline', []); } catch { unreadable.push(sheet.href || 'inline'); }
        }
        const solid = (value) => {
          const probe = document.createElement('div');
          probe.style.setProperty('background', value);
          document.querySelector('#doctor-sidebar').appendChild(probe);
          const colour = getComputedStyle(probe).backgroundColor;
          probe.remove();
          return colour;
        };
        return { unreadable, rules: rules.map((rule) => ({ ...rule, resolvedBackground: solid(rule.background) })) };
      });
      expect(found.unreadable, 'every stylesheet is readable').toEqual([]);
      const reduced = found.rules.filter((rule) => rule.conditions.some((condition) => condition.kind === 'media' && /prefers-reduced-transparency:\s*reduce/.test(condition.text)));
      const unsupported = found.rules.filter((rule) => rule.conditions.some((condition) => condition.kind === 'supports' && /^not\s*\(.*backdrop-filter/.test(condition.text)));
      expect(reduced, 'one reduced-transparency rule for the aside').toHaveLength(1);
      expect(unsupported, 'one no-backdrop-filter rule for the aside').toHaveLength(1);
      for (const rule of [...reduced, ...unsupported]) {
        expect(rule.backdrop, `${rule.conditions.map((condition) => condition.text).join(' / ')}: backdrop-filter`).toBe('none');
        expect(rule.background, 'the fallback background is a token').toMatch(/var\(--doctor-[\w-]+\)/);
        expect(alphaOf(rule.resolvedBackground), `resolved ${rule.resolvedBackground}`).toBe(1);
      }
    });

    test(`C4 the browser's own reduced-transparency answer is recorded, not gated (${theme})`, async ({ page }, testInfo) => {
      await openHarness(page, { palette });
      await setOpen(page, true);
      // Playwright 1.57 has no reduced-transparency emulation; ask Chromium directly and record the answer either way.
      let probe;
      try {
        const cdp = await page.context().newCDPSession(page);
        await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-transparency', value: 'reduce' }] });
        const glass = await style(page, ASIDE, ['backdrop-filter', 'background-color']);
        probe = glass['backdrop-filter'] === 'none' && alphaOf(glass['background-color']) === 1
          ? 'applied: the browser honoured the emulated feature and the solid fallback is in effect'
          : `not applied: the browser did not honour the emulated feature (backdrop-filter "${glass['backdrop-filter']}")`;
      } catch (error) {
        probe = `unavailable: ${String(error.message).split('\n')[0]}`;
      }
      testInfo.annotations.push({ type: 'cdp-reduced-transparency', description: probe });
      console.log(`[panel reduced-transparency probe, ${theme}] ${probe}`);
    });
  });
}

// ==== D to H: the header, the diagnosis section, the hint and the states ====================================================================

for (const [theme, palette] of THEMES) {
  test.describe(`floating panel content and states, ${theme} theme`, () => {
    // D. PN-02 header ---------------------------------------------------------------------------------------------------

    test(`D1 the status dot is 8 px, carries its state as data and its name from the F21 keys (${theme})`, async ({ page }) => {
      await openWithError(page, null, { palette });
      await expect(page.locator('#doctor-status'), 'the status dot keeps its id').toHaveCount(1);
      const dot = page.locator('#doctor-status');
      const box = await dot.boundingBox();
      near(box.width, 8);
      near(box.height, 8);
      await expect(dot).toHaveAttribute('data-state', 'ok');
      await expect(dot).toHaveAttribute('aria-label', key('en', 'sidebar_status_ok'));
      expect(await dot.getAttribute('style'), 'no inline style').toBeNull();
      expect((await style(page, '#doctor-status', ['background-color']))['background-color'])
        .toBe(await expectedValue(page, ASIDE, 'background-color', 'var(--doctor-dot-ok)'));
      await raise(page);
      await expect(dot).toHaveAttribute('data-state', 'error');
      await expect(dot).toHaveAttribute('aria-label', key('en', 'sidebar_status_error'));
      expect((await style(page, '#doctor-status', ['background-color']))['background-color'])
        .toBe(await expectedValue(page, ASIDE, 'background-color', 'var(--doctor-dot-error)'));
    });

    test(`D2 the header reads Doctor and the panel meta, 40 px high (${theme})`, async ({ page }) => {
      await openWithError(page, null, { palette });
      const header = page.locator('#doctor-sidebar .doctor-panel__header');
      await expect(header, 'the restyled header').toHaveCount(1);
      near((await header.boundingBox()).height, 40);
      expect(await textOf(page, '.doctor-panel__title')).toBe('Doctor');
      expect(await style(page, '.doctor-panel__title', ['font-size', 'line-height', 'font-weight'])).toEqual({ 'font-size': '14px', 'line-height': '20px', 'font-weight': '600' });
      expect(await textOf(page, '.doctor-panel__meta')).toBe(key('en', 'panel_meta'));
      expect(await textOf(page, '#doctor-sidebar .doctor-panel__header')).not.toContain('ComfyUI Doctor');
    });

    test(`D3 the close control is a 32 px icon button with an accessible name and no glyph (${theme})`, async ({ page }) => {
      await openWithError(page, null, { palette });
      const name = key('en', 'panel_close_label');
      const close = page.locator('#doctor-sidebar .doctor-panel__close');
      await expect(close, 'the restyled close control').toHaveCount(1);
      const box = await close.boundingBox();
      near(box.width, 32);
      near(box.height, 32);
      expect(await close.evaluate((el) => ({ svg: el.querySelectorAll('svg').length, text: el.textContent.trim() }))).toEqual({ svg: 1, text: '' });
      await expect(close).toHaveAttribute('aria-label', name);
      await expect(page.locator(ASIDE).getByRole('button', { name })).toHaveCount(1);
      await close.click();
      await expect(page.locator(ASIDE)).not.toHaveClass(/visible/);
    });

    test(`D4 the aside is named by a key (${theme})`, async ({ page }) => {
      await openWithError(page, null, { palette });
      await expect(page.locator(ASIDE)).toHaveAttribute('aria-label', key('en', 'panel_aria_label'));
    });

    // E. PN-03 diagnosis section ----------------------------------------------------------------------------------------

    test(`E1 the section is the base surface at 72 percent with the board's blocks in order (${theme})`, async ({ page }) => {
      await openWithError(page, { ...LONG_ERROR, category: 'memory' }, { palette });
      const section = await style(page, SECTION, ['background-color', 'border-top-left-radius', 'padding-top', 'padding-right', 'padding-bottom', 'padding-left', 'row-gap']);
      expect(await page.locator(SECTION).evaluate((el) => el.tagName)).toBe('SECTION');
      // The board's tint is the base surface at 72 %: the theme expresses it as a colour-mix of an existing token (no new token).
      expect(section['background-color']).toBe(await expectedValue(page, ASIDE, 'background-color', 'color-mix(in srgb, var(--doctor-surface-base) 72%, transparent)'));
      if (theme === 'dark') {
        // Exact cross-check against the board literal, by channel value.
        const actual = channels(section['background-color']);
        const board = channels(await expectedValue(page, ASIDE, 'background-color', 'rgba(23, 24, 27, 0.72)'));
        actual.slice(0, 3).forEach((value, index) => near(value, board[index], 0.6));
        near(actual[3], board[3], 0.005);
      }
      expect(section).toMatchObject({ 'border-top-left-radius': '10px', 'padding-top': '14px', 'padding-right': '14px', 'padding-bottom': '14px', 'padding-left': '14px', 'row-gap': '12px' });
      const heading = page.locator(SECTION).getByRole('heading').first();
      await expect(heading).toHaveText(key('en', 'latest_diagnosis_title'));
      // Document order: title, chip, node name, node meta, error well, suggestion, disclosure, traceback, Locate.
      const order = await page.evaluate((selectors) => {
        const nodes = selectors.map((selector) => document.querySelector(selector));
        const missing = selectors.filter((selector, index) => !nodes[index]);
        const inOrder = nodes.every((node, index) => index === 0 || !node || !nodes[index - 1]
          || Boolean(nodes[index - 1].compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING));
        return { missing, inOrder };
      }, [`${SECTION} :is(h2, h3, h4)`, '.doctor-panel__chip', '.doctor-panel__node', '.doctor-panel__node-meta', '.doctor-panel__well',
        '.doctor-panel__suggestion', '.doctor-panel__disclosure', '.doctor-panel__traceback', '#doctor-locate-btn']);
      expect(order).toEqual({ missing: [], inOrder: true });
    });

    test(`E2 the title row, the chip, the node name and the meta line (${theme})`, async ({ page }) => {
      await openWithError(page, ERROR, { palette });
      const heading = SECTION + ' :is(h2, h3, h4)';
      await needHooks(page, [heading, '.doctor-panel__chip', '.doctor-panel__node', '.doctor-panel__node-meta']);
      expect(await style(page, heading, ['font-size', 'line-height', 'font-weight'])).toEqual({ 'font-size': '14px', 'line-height': '20px', 'font-weight': '600' });
      expect(await style(page, '.doctor-panel__chip', ['height', 'border-top-left-radius', 'font-size', 'line-height', 'font-weight']))
        .toEqual({ height: '20px', 'border-top-left-radius': '10px', 'font-size': '11px', 'line-height': '20px', 'font-weight': '500' });
      expect(await textOf(page, '.doctor-panel__chip')).toBe(key('en', 'error_label'));
      expect(await style(page, '.doctor-panel__node', ['font-size', 'line-height', 'font-weight'])).toEqual({ 'font-size': '13px', 'line-height': '18px', 'font-weight': '600' });
      expect(await textOf(page, '.doctor-panel__node')).toBe('LTXAVTextEncoderLoader');
      const meta = await style(page, '.doctor-panel__node-meta', ['font-size', 'line-height', 'color']);
      expect(meta).toMatchObject({ 'font-size': '11px', 'line-height': '14px' });
      expect(meta.color).toBe(await expectedValue(page, ASIDE, 'color', 'var(--doctor-text-tertiary)'));
      const label = key('en', 'node_label');
      expect(await textOf(page, '.doctor-panel__node-meta')).toMatch(new RegExp(`^${label} #99 · \\d{1,2}:\\d{2}(:\\d{2})?(\\s?[AP]M)?$`));
      // The category part only when the payload carries one.
      await raise(page, { ...ERROR, category: 'memory' });
      expect(await textOf(page, '.doctor-panel__node-meta')).toMatch(new RegExp(`^${label} #99 · \\d{1,2}:\\d{2}(:\\d{2})?(\\s?[AP]M)? · Memory$`));
    });

    test(`E3 the error summary is a mono error well on the chat's error-well tokens, set as text (${theme})`, async ({ page }) => {
      await openWithError(page, ERROR, { palette });
      await needHooks(page, ['.doctor-panel__well']);
      const well = await style(page, '.doctor-panel__well', ['background-color', 'box-shadow', 'border-top-left-radius', 'color', 'font-family', 'font-size', 'line-height', 'padding-top', 'padding-left']);
      expect(well).toMatchObject({ 'font-size': '12px', 'line-height': '16px', 'padding-top': '8px', 'padding-left': '12px' });
      expect(well['background-color']).toBe(await expectedValue(page, ASIDE, 'background-color', 'var(--doctor-field-face)'));
      expect(well['box-shadow']).toBe(await expectedValue(page, ASIDE, 'box-shadow', 'var(--doctor-field-ring)'));
      expect(well['border-top-left-radius']).toBe(await expectedValue(page, ASIDE, 'border-top-left-radius', 'var(--doctor-radius-control)'));
      expect(well.color).toBe(await expectedValue(page, ASIDE, 'color', 'var(--doctor-text-secondary)'));
      expect(well['font-family']).toBe(await expectedValue(page, ASIDE, 'font-family', 'var(--doctor-font-mono)'));
      // The board's dark literal is a cross-check in dark only (`--doctor-field-face` equals it there).
      if (theme === 'dark') expect(well['background-color']).toBe('rgb(16, 17, 20)');
      expect(await textOf(page, '.doctor-panel__well')).toBe('ValueError: invalid tokenizer');
    });

    test(`E3b the summary, the node name and the suggestion are text, never markup (${theme})`, async ({ page }) => {
      await openWithError(page, {
        ...ERROR,
        last_error: PAYLOAD,
        suggestion: `\uD83D\uDCA1 SUGGESTION: ${PAYLOAD}`,
        node_context: { node_id: '99', node_name: PAYLOAD, node_class: 'X' },
      }, { palette });
      await needHooks(page, ['.doctor-panel__well', '.doctor-panel__node', '.doctor-panel__suggestion']);
      expect(await textOf(page, '.doctor-panel__well')).toBe(PAYLOAD);
      expect(await textOf(page, '.doctor-panel__node')).toBe(PAYLOAD);
      expect(await textOf(page, '.doctor-panel__suggestion')).toContain(PAYLOAD);
      expect(await page.locator(`${ASIDE} img`).count()).toBe(0);
      expect(await page.evaluate(() => window.__x)).toBeUndefined();
    });

    test(`E4 the suggestion box is a nested surface with a lightbulb, the label and the whole suggestion (${theme})`, async ({ page }) => {
      await openWithError(page, ERROR, { palette });
      await needHooks(page, ['.doctor-panel__suggestion']);
      const box = await style(page, '.doctor-panel__suggestion', ['background-color', 'border-top-left-radius', 'padding-top', 'padding-left']);
      expect(box['background-color']).toBe(await expectedValue(page, ASIDE, 'background-color', 'var(--doctor-surface-nested)'));
      expect(box['border-top-left-radius']).toBe(await expectedValue(page, ASIDE, 'border-top-left-radius', 'var(--doctor-radius-nested)'));
      expect(box['padding-top']).toBe(await expectedValue(page, ASIDE, 'padding-top', 'var(--doctor-nested-pad)'));
      expect(box['padding-left']).toBe(await expectedValue(page, ASIDE, 'padding-left', 'var(--doctor-nested-pad)'));
      const first = await page.locator('.doctor-panel__suggestion').evaluate((el) => ({
        tag: el.firstElementChild?.tagName, hidden: el.firstElementChild?.getAttribute('aria-hidden'),
      }));
      expect(first).toEqual({ tag: 'svg', hidden: 'true' });
      const text = await textOf(page, '.doctor-panel__suggestion');
      const label = key('en', 'suggestion_label');
      expect(GLYPH.test(label), 'the label carries no emoji').toBe(false);
      expect(text.indexOf(label)).toBeGreaterThanOrEqual(0);
      expect(text.indexOf('Check the text_encoder file name. Download the tokenizer files again.')).toBeGreaterThan(text.indexOf(label));
    });

    test(`E5 the disclosure is a borderless text button that shows and hides the traceback (${theme})`, async ({ page }) => {
      await openWithError(page, LONG_ERROR, { palette });
      const disclosure = page.locator('.doctor-panel__disclosure');
      await expect(disclosure, 'the restyled disclosure').toHaveCount(1);
      expect(await disclosure.evaluate((el) => el.tagName)).toBe('BUTTON');
      await expect(disclosure).toHaveAttribute('aria-expanded', 'false');
      const computed = await style(page, '.doctor-panel__disclosure', ['height', 'border-top-width', 'background-color', 'font-size', 'line-height']);
      expect(computed).toEqual({ height: '20px', 'border-top-width': '0px', 'background-color': 'rgba(0, 0, 0, 0)', 'font-size': '11px', 'line-height': '14px' });
      const chevron = await disclosure.locator('svg').first().boundingBox();
      near(chevron.width, 12);
      near(chevron.height, 12);
      const label = await textOf(page, '.doctor-panel__disclosure');
      expect(label).toBe(key('en', 'show_full_error'));
      expect(GLYPH.test(label)).toBe(false);
      await expect(page.locator('.doctor-panel__traceback')).toBeHidden();
      await disclosure.click();
      await expect(disclosure).toHaveAttribute('aria-expanded', 'true');
      await expect(page.locator('.doctor-panel__traceback')).toBeVisible();
      await disclosure.click();
      await expect(disclosure).toHaveAttribute('aria-expanded', 'false');
      await expect(page.locator('.doctor-panel__traceback')).toBeHidden();
    });

    test(`E6 the expanded traceback is the one code block: dark in both themes, mono 11/15, text only (${theme})`, async ({ page }) => {
      await openWithError(page, LONG_ERROR, { palette });
      await needHooks(page, ['.doctor-panel__disclosure', 'pre.doctor-panel__traceback']);
      await page.locator('.doctor-panel__disclosure').click();
      const pre = page.locator('pre.doctor-panel__traceback');
      await expect(pre).toBeVisible();
      const computed = await style(page, 'pre.doctor-panel__traceback', ['background-color', 'color', 'box-shadow', 'border-top-left-radius', 'font-family', 'font-size', 'line-height', 'white-space', 'overflow-x']);
      expect(computed['background-color']).toBe(await expectedValue(page, ASIDE, 'background-color', 'var(--doctor-code-face)'));
      expect(computed.color).toBe(await expectedValue(page, ASIDE, 'color', 'var(--doctor-code-text)'));
      expect(computed['box-shadow']).toBe(await expectedValue(page, ASIDE, 'box-shadow', 'var(--doctor-field-ring)'));
      expect(computed['border-top-left-radius']).toBe(await expectedValue(page, ASIDE, 'border-top-left-radius', 'var(--doctor-radius-control)'));
      expect(computed['font-family']).toBe(await expectedValue(page, ASIDE, 'font-family', 'var(--doctor-font-mono)'));
      expect(computed).toMatchObject({ 'font-size': '11px', 'line-height': '15px', 'white-space': 'pre-wrap' });
      // The owner-approved deviation made explicit: the surface is dark in the light theme too.
      const [red, green, blue] = computed['background-color'].match(/[\d.]+/g).map(Number);
      expect((0.2126 * red + 0.7152 * green + 0.0722 * blue) / 255, `background ${computed['background-color']}`).toBeLessThan(0.1);
      expect(await pre.getAttribute('style'), 'no inline style').toBeNull();
      expect(await pre.evaluate((el) => [...el.childNodes].map((node) => node.nodeType))).toEqual([3]);
      // F-F25-12: a very long unbroken line scrolls inside the box, not inside the aside or its content area.
      expect(['auto', 'scroll']).toContain(computed['overflow-x']);
      const overflow = await page.evaluate(() => ['#doctor-sidebar', '#doctor-content-area'].map((selector) => {
        const el = document.querySelector(selector);
        return { selector, scrollWidth: el.scrollWidth, clientWidth: el.clientWidth };
      }));
      for (const { selector, scrollWidth, clientWidth } of overflow) expect(scrollWidth, selector).toBeLessThanOrEqual(clientWidth);
    });

    test(`E7 the Locate row is right-aligned with an icon, keeps its ids and shows the refusal by removing hidden (${theme})`, async ({ page }) => {
      await openHarness(page, { palette });
      // The refusal path of the real renderer, without building a second workflow: the host call answers "other workflow".
      await page.evaluate(() => { window.app.Doctor.locateNodeOnCanvas = (nodeId, options) => options.onRefused('other_workflow'); });
      await raise(page);
      await setOpen(page, true);
      await expect(page.locator('#doctor-locate-btn')).toHaveCount(1);
      await expect(page.locator('#doctor-locate-notice')).toHaveCount(1);
      const locate = page.locator('#doctor-locate-btn');
      expect(await locate.evaluate((el) => el.querySelectorAll('svg').length)).toBe(1);
      const text = await textOf(page, '#doctor-locate-btn');
      expect(text).toBe(key('en', 'locate_node_btn'));
      expect(GLYPH.test(text)).toBe(false);
      const right = await page.evaluate(() => ({
        button: document.querySelector('#doctor-locate-btn').getBoundingClientRect().right,
        section: document.querySelector('#doctor-latest-log').getBoundingClientRect().right - 14,
      }));
      near(right.button, right.section, 1);
      await expect(page.locator('#doctor-locate-notice')).toHaveAttribute('hidden', '');
      await locate.click();
      await expect(page.locator('#doctor-locate-notice')).not.toHaveAttribute('hidden', /.*/);
      await expect(page.locator('#doctor-locate-notice')).toBeVisible();
      await expect(page.locator('#doctor-locate-notice')).toHaveText(key('en', 'locate_error_other_workflow'));
    });

    test(`E8 every control draws the primitive's outer focus ring, never an inward one (${theme})`, async ({ page }) => {
      await openWithError(page, LONG_ERROR, { palette });
      for (const [name, selector] of [['close', '#doctor-sidebar .doctor-panel__close'], ['disclosure', '.doctor-panel__disclosure'], ['locate', '#doctor-locate-btn']]) {
        const control = page.locator(selector);
        await expect(control, name).toHaveCount(1);
        const report = await edgeControlReport(page, control, '#doctor-content-area');
        expect(report.focusVisible, `${name} :focus-visible`).toBe(true);
        expect([report.outlineStyle, report.outlineWidth, report.outlineOffset], name).toEqual(['solid', '2px', '1px']);
      }
    });

    // F. PN-04 the hint and the second hint ------------------------------------------------------------------------------

    for (const lang of ['en', 'zh_TW']) {
      test(`F1 exactly one one-line hint with an info icon and the info_message text, ${lang} (${theme})`, async ({ page }) => {
        await openWithError(page, ERROR, { palette, lang });
        const hint = page.locator('.doctor-panel__hint');
        await expect(hint).toHaveCount(1);
        expect(await hint.evaluate((el) => ({ svg: el.querySelectorAll('svg').length, hidden: el.querySelector('svg')?.getAttribute('aria-hidden') })))
          .toEqual({ svg: 1, hidden: 'true' });
        expect(await textOf(page, '.doctor-panel__hint')).toBe(key(lang, 'info_message'));
        near((await hint.boundingBox()).height, 20, 2);
        if (lang === 'zh_TW') expect(await textOf(page, '.doctor-panel__hint')).toBe('要用 AI 分析，請開啟左側的 Doctor 側欄。');
      });
    }

    test(`F2 no second hint and no emoji or arrow glyph in any text of the panel (${theme})`, async ({ page }) => {
      await openWithError(page, LONG_ERROR, { palette });
      await expandTraceback(page);
      const texts = await page.evaluate(() => {
        const found = [];
        const walker = document.createTreeWalker(document.querySelector('#doctor-sidebar'), NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) found.push(walker.currentNode.nodeValue);
        return found.join('\n');
      });
      expect(texts).not.toContain(key('en', 'sidebar_hint'));
      expect(texts.match(GLYPH) || []).toEqual([]);
    });

    // G. the suggestion cases of F-F25-14 --------------------------------------------------------------------------------

    test(`G the suggestion is shown whole, with no stray full stop (${theme})`, async ({ page }) => {
      await openWithError(page, { ...ERROR, suggestion: 'A. B. C.' }, { palette });
      expect(await textOf(page, SECTION)).toContain('A. B. C.');
      await raise(page, { ...ERROR, suggestion: '請檢查檔名。再重新下載。' });
      const zh = await textOf(page, SECTION);
      expect(zh).toContain('請檢查檔名。再重新下載。');
      expect(zh).not.toContain('。.');
      await raise(page, { ...ERROR, suggestion: 'Reinstall the node' });
      const plain = await textOf(page, SECTION);
      expect(plain).toContain('Reinstall the node');
      expect(plain).not.toContain('Reinstall the node.');
      const { suggestion, ...withoutSuggestion } = ERROR;
      await raise(page, withoutSuggestion);
      expect(await textOf(page, SECTION)).not.toContain(key('en', 'suggestion_label'));
    });

    // H. states --------------------------------------------------------------------------------------------------------

    test(`H1 the empty state is a centred muted line inside the section, with no Locate and no traceback (${theme})`, async ({ page }) => {
      await openWithError(page, null, { palette });
      expect(await textOf(page, SECTION)).toContain(key('en', 'no_errors'));
      const empty = page.locator(`${SECTION} .doctor-panel__empty`);
      await expect(empty, 'the restyled empty line').toHaveCount(1);
      const computed = await style(page, `${SECTION} .doctor-panel__empty`, ['text-align', 'color']);
      expect(computed['text-align']).toBe('center');
      expect(computed.color).toBe(await expectedValue(page, ASIDE, 'color', 'var(--doctor-text-tertiary)'));
      await expect(page.locator('#doctor-locate-btn')).toHaveCount(0);
      await expect(page.locator('.doctor-panel__traceback')).toHaveCount(0);
      await expect(page.locator('.doctor-panel__disclosure')).toHaveCount(0);
    });

    test(`H2 a validation failure keeps its two-line summary inside the well (${theme})`, async ({ page }) => {
      await openWithError(page, VALIDATION_ERROR, { palette });
      expect(await textOf(page, SECTION)).toContain('* KSampler 3:');
      expect(await textOf(page, SECTION)).toContain('- Value not in list: ckpt_name');
      const well = page.locator('.doctor-panel__well');
      await expect(well, 'the restyled well').toHaveCount(1);
      expect(await well.evaluate((el) => el.textContent)).toBe('* KSampler 3:\n- Value not in list: ckpt_name');
      expect(['pre-wrap', 'pre-line']).toContain((await style(page, '.doctor-panel__well', ['white-space']))['white-space']);
      expect((await well.boundingBox()).height).toBeGreaterThanOrEqual(44);
    });

    test(`H3 no node id draws no Locate, and the disclosure appears only above 500 characters (${theme})`, async ({ page }) => {
      const { node_context, ...withoutNode } = ERROR;
      await openWithError(page, withoutNode, { palette });
      await expect(page.locator('#doctor-locate-btn')).toHaveCount(0);
      const short = await textOf(page, SECTION);
      expect(short).not.toContain(key('en', 'show_full_error'));
      expect(short).not.toContain(key('en', 'show_error_details'));
      await raise(page, LONG_ERROR);
      expect(await textOf(page, SECTION)).toContain(key('en', 'show_full_error'));
    });
  });
}

// ==== I. containment of the blocks in the panel's clip chain (F-F25-17) ======================================================================

for (const [theme, palette] of THEMES) {
  for (const expanded of [false, true]) {
    test(`I1 left and right: the blocks and the controls, at rest and focused, stay inside the clip chain, traceback ${expanded ? 'expanded' : 'collapsed'} (${theme})`, async ({ page }) => {
      await openWithError(page, LONG_ERROR, { palette });
      if (expanded) await expandTraceback(page);
      const blocks = [SECTION, '.doctor-panel__hint'];
      const controls = ['#doctor-sidebar .doctor-panel__close', '.doctor-panel__disclosure', '#doctor-locate-btn'];
      const sides = ['left', 'right'];
      const check = (reports, state) => {
        for (const entry of reports) {
          expect(entry.missing, `${entry.selector} (${state}) exists`).toBeFalsy();
          for (const [side, margin] of Object.entries(entry.margins)) expect(margin, `${entry.selector} ${side} (${state})`).toBeGreaterThanOrEqual(-0.01);
        }
      };
      check(await containmentReport(page, [...blocks, ...controls].map((selector) => ({ selector, sides })), ASIDE), 'at rest');
      for (const selector of controls) {
        const control = page.locator(selector);
        await control.focus();
        await page.keyboard.press('Shift+Tab');
        await page.keyboard.press('Tab');
        check(await containmentReport(page, [{ selector, sides }], ASIDE), `${selector} focused`);
      }
    });

    test(`I2 top at scroll start and bottom at the maximum scroll, traceback ${expanded ? 'expanded' : 'collapsed'} (${theme})`, async ({ page }) => {
      await openWithError(page, LONG_ERROR, { palette });
      if (expanded) await expandTraceback(page);
      const first = '#doctor-content-area > :first-child';
      const last = '#doctor-content-area > :last-child';
      await scrollChainTo(page, first, 'start', ASIDE);
      const [header, top] = await containmentReport(page, [{ selector: '.doctor-panel__header', sides: ['top'] }, { selector: first, sides: ['top'] }], ASIDE);
      expect(header.missing, 'the restyled header exists').toBeFalsy();
      expect(header.margins.top, 'header top').toBeGreaterThanOrEqual(-0.01);
      expect(top.margins.top, 'first block top').toBeGreaterThanOrEqual(-0.01);
      await scrollChainTo(page, last, 'end', ASIDE);
      const [bottom] = await containmentReport(page, [{ selector: last, sides: ['bottom'] }], ASIDE);
      expect(bottom.margins.bottom, 'last block bottom').toBeGreaterThanOrEqual(-0.01);
    });
  }

  test(`I3 no ancestor of the aside makes a containing block for fixed descendants, so nothing clips it (${theme})`, async ({ page }) => {
    await openWithError(page, null, { palette });
    const offenders = await page.evaluate(() => {
      const found = [];
      const describe = (el) => `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}${el.className && typeof el.className === 'string' ? `.${el.className.trim().split(/\s+/).join('.')}` : ''}`;
      for (let node = document.querySelector('#doctor-sidebar').parentElement; node; node = node.parentElement) {
        const computed = getComputedStyle(node);
        const none = (value) => !value || value === 'none';
        const checks = {
          transform: !none(computed.transform), translate: !none(computed.translate), rotate: !none(computed.rotate), scale: !none(computed.scale),
          perspective: !none(computed.perspective), filter: !none(computed.filter), 'backdrop-filter': !none(computed.backdropFilter),
          contain: /layout|paint|strict|content/.test(computed.contain), 'container-type': computed.containerType !== 'normal',
          'content-visibility': computed.contentVisibility === 'auto', 'will-change': /transform|perspective|filter|contain|translate/.test(computed.willChange),
        };
        for (const [property, bad] of Object.entries(checks)) if (bad) found.push(`${describe(node)}: ${property}`);
      }
      return found;
    });
    expect(offenders, 'ancestors that establish a containing block').toEqual([]);
  });
}

// ==== J. overflow and inline styles ===============================================================================================================

for (const lang of ['en', 'de', 'ja', 'zh_TW']) {
  for (const [label, width] of [['372 px panel', 1280], ['360 px viewport', 360]]) {
    test(`J1 no horizontal overflow of the aside with a long unbroken line expanded, ${lang}, ${label}`, async ({ page }) => {
      await openWithError(page, LONG_ERROR, { palette: 'inline-dark', lang, width, height: 720 });
      await expandTraceback(page);
      const numbers = await page.evaluate(() => ['#doctor-sidebar', '#doctor-content-area', '#doctor-latest-log'].map((selector) => {
        const el = document.querySelector(selector);
        return { selector, scrollWidth: el.scrollWidth, clientWidth: el.clientWidth };
      }));
      for (const { selector, scrollWidth, clientWidth } of numbers) expect(scrollWidth, `${selector} ${JSON.stringify(numbers)}`).toBeLessThanOrEqual(clientWidth);
    });
  }
}

test('J2 the panel carries no inline style attribute in any state', async ({ page }) => {
  await openWithError(page, { ...LONG_ERROR, category: 'memory' }, { palette: 'inline-dark' });
  await page.evaluate(() => { window.app.Doctor.locateNodeOnCanvas = (nodeId, options) => options.onRefused('other_workflow'); });
  await raise(page, { ...LONG_ERROR, category: 'memory' });
  await expandTraceback(page);
  await page.locator('#doctor-locate-btn').click();
  const styled = await page.evaluate(() => [...document.querySelectorAll('#doctor-sidebar [style]')].map((el) => `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}${el.className && typeof el.className === 'string' ? `.${el.className.trim().split(/\s+/).join('.')}` : ''}`));
  expect(styled, 'elements with a style attribute inside the panel').toEqual([]);
});
