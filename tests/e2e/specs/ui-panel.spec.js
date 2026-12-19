/**
 * Floating error-report panel restyle (rows PN-01 to PN-04 of the redesign, board 06 for dark and its light counterpart).
 *
 * Every value is a computed style read in the browser and compared with the design token it must come from (a probe
 * element carries `var(--token)` and its computed value is the expectation), in both themes, at the harness viewport
 * of 1280 x 720 unless a test says otherwise. The panel is the `#doctor-sidebar` aside that `doctor_ui.js` creates; it
 * has no second renderer. Structure the existing specs depend on (`sidebar`, `workflow-ownership`, `settings`,
 * `sidebar-early-error`) is asserted by those specs and stays untouched (see test_f25_panel_contract.py); this file adds
 * the new contract: geometry, the closed state, motion and the glass with its fallbacks (this part), then the header,
 * the diagnosis section, the hint, the states, the containment of its blocks and overflow (the second part).
 */

import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { waitForDoctorReady } from '../utils/helpers.js';
import { expectedValue, styleOf, waitIdle } from '../utils/doctor-pins.js';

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
