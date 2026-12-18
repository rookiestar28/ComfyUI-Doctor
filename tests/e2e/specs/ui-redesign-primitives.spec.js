/**
 * Redesign primitives gallery: computed styles of the Doctor design tokens and controls in both themes.
 *
 * The gallery page (tests/e2e/gallery/primitives.html) links the real web/doctor_theme.css and nothing else,
 * so every value measured here comes from that stylesheet. Geometry is asserted as the outer size the
 * approved boards draw: a control's horizontal padding plus its transparent forced-colors edge equals the
 * board padding. Measured at the 560 px sidebar width.
 */

import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from '@playwright/test';

const FIXTURE = JSON.parse(
  fs.readFileSync(path.join(process.cwd(), 'tests', 'fixtures', 'doctor_design_tokens.json'), 'utf8'),
).tokens;
const THEMES = ['dark', 'light'];
const squash = (text) => String(text).replace(/\s+/g, '').toLowerCase();

async function openGallery(page, theme) {
  // Test-only switch used for the archived RED run: pretends the stylesheet is missing.
  if (process.env.DOCTOR_GALLERY_BLOCK_CSS === '1') {
    await page.route('**/doctor_theme.css', (route) => route.fulfill({ status: 404, body: '' }));
  }
  await page.setViewportSize({ width: 560, height: 900 });
  await page.goto(`gallery/primitives.html?theme=${theme}`);
  await page.waitForFunction(() => document.documentElement.dataset.galleryReady === '1');
  // The gallery sets the theme attribute after first paint, so controls transition from the dark set to the
  // light one; measure only once every transition has finished.
  await page.waitForFunction(() => document.getAnimations().length === 0);
}

const style = (page, selector, props, pseudo = null) => page.locator(selector).evaluate((el, [names, pseudoElement]) => {
  const computed = getComputedStyle(el, pseudoElement);
  return Object.fromEntries(names.map((name) => [name, computed.getPropertyValue(name)]));
}, [props, pseudo]);

const box = async (page, selector) => (await page.locator(selector).boundingBox());

// What a token resolves to as a colour, or as a background/shadow, in the gallery's own cascade.
const resolved = async (page, token, property) => {
  const value = await page.locator('#gallery').evaluate((root, [name, prop]) => {
    const probe = document.createElement('i');
    probe.style.cssText = `position:absolute;visibility:hidden;${prop}:var(${name})`;
    root.appendChild(probe);
    const computed = getComputedStyle(probe).getPropertyValue(prop);
    probe.remove();
    return computed;
  }, [token, property]);
  // An unresolved token yields the property's initial value on both sides of a comparison, so a missing
  // stylesheet would pass vacuously; refuse that here.
  expect(value, `${token} must resolve to a ${property}`).not.toMatch(/^$|^none$|^rgba\(0, 0, 0, 0\)$/);
  return value;
};

for (const theme of THEMES) {
  test.describe(`primitives, ${theme} theme`, () => {
    test.beforeEach(async ({ page }) => {
      await openGallery(page, theme);
    });

    test('T-01..T-16 every token of the fixture resolves to its pinned value', async ({ page }) => {
      const wanted = FIXTURE.filter((row) => row.theme === 'base' || row.theme === theme);
      expect(wanted.length).toBeGreaterThan(100);
      const values = await page.locator('#gallery').evaluate((root, tokens) => {
        const computed = getComputedStyle(root);
        return Object.fromEntries(tokens.map((token) => [token, computed.getPropertyValue(token)]));
      }, wanted.map((row) => row.token));
      const wrong = wanted.filter((row) => squash(values[row.token]) !== squash(row.value))
        .map((row) => `${row.token}: got "${values[row.token].trim()}", want "${row.value}"`);
      expect(wrong).toEqual([]);
    });

    test('T-01 surfaces and T-02 text resolve on real elements', async ({ page }) => {
      expect((await style(page, '#gallery', ['background-color'])) ['background-color'])
        .toBe(await resolved(page, '--doctor-surface-base', 'background-color'));
      expect((await style(page, '#g-card', ['background-color']))['background-color'])
        .toBe(await resolved(page, '--doctor-surface-card', 'background-color'));
      expect((await style(page, '#g-nested', ['background-color']))['background-color'])
        .toBe(await resolved(page, '--doctor-surface-nested', 'background-color'));
      expect((await style(page, '#gallery', ['color'])).color).toBe(await resolved(page, '--doctor-text-primary', 'color'));
      const card = await style(page, '#g-card', ['border-top-left-radius', 'padding-top', 'row-gap']);
      expect(card).toEqual({ 'border-top-left-radius': '12px', 'padding-top': '16px', 'row-gap': '12px' });
    });

    test('T-04 status chips: colour and tint come from the tokens, h20 r10 padding 8, dot 6', async ({ page }) => {
      for (const kind of ['ok', 'info', 'warn', 'error', 'neutral']) {
        const chip = await style(page, `#g-chip-${kind}`, ['color', 'background-color', 'height', 'border-top-left-radius', 'padding-left', 'column-gap', 'font-size', 'font-weight']);
        const textToken = kind === 'error' ? '--doctor-status-error-text' : `--doctor-status-${kind}`;
        expect(chip.color, kind).toBe(await resolved(page, textToken, 'color'));
        expect(chip['background-color'], kind).toBe(await resolved(page, `--doctor-status-${kind}-tint`, 'background-color'));
        expect(chip.height).toBe('20px');
        expect(chip['border-top-left-radius']).toBe('10px');
        expect(chip['padding-left']).toBe('8px');
        expect(chip['column-gap']).toBe('5px');
        expect(chip['font-size']).toBe('11px');
        expect(chip['font-weight']).toBe('500');
      }
      const dot = await style(page, '#g-chip-ok', ['width', 'height'], '::before');
      expect(dot).toEqual({ width: '6px', height: '6px' });
    });

    test('T-08 buttons: h32 r7 padding+edge 12 gap 6, 12/16 weight 500, faces from the tokens', async ({ page }) => {
      for (const id of ['g-btn-secondary', 'g-btn-primary', 'g-btn-danger', 'g-btn-tinted', 'g-btn-disabled']) {
        const s = await style(page, `#${id}`, ['height', 'border-top-left-radius', 'padding-left', 'border-left-width', 'column-gap', 'font-size', 'font-weight', 'line-height']);
        expect(s.height, id).toBe('32px');
        expect(s['border-top-left-radius'], id).toBe('7px');
        expect(parseFloat(s['padding-left']) + parseFloat(s['border-left-width']), id).toBe(12);
        expect(s['column-gap'], id).toBe('6px');
        expect(s['font-size'], id).toBe('12px');
        expect(s['font-weight'], id).toBe('500');
      }
      const faces = [['g-btn-secondary', 'secondary'], ['g-btn-primary', 'primary'], ['g-btn-danger', 'danger']];
      for (const [id, kind] of faces) {
        const s = await style(page, `#${id}`, ['background-image', 'color', 'box-shadow']);
        expect(s['background-image'], id).toBe(await resolved(page, `--doctor-btn-${kind}-face`, 'background-image'));
        expect(s.color, id).toBe(await resolved(page, `--doctor-btn-${kind}-text`, 'color'));
        expect(s['box-shadow'], id).toBe(await resolved(page, `--doctor-btn-${kind}-shadow`, 'box-shadow'));
      }
      const disabled = await style(page, '#g-btn-disabled', ['color', 'background-color', 'cursor']);
      expect(disabled.color).toBe(await resolved(page, '--doctor-btn-disabled-text', 'color'));
      expect(disabled['background-color']).toBe(await resolved(page, '--doctor-btn-disabled-face', 'background-color'));
      expect(disabled.cursor).toBe('default');
    });

    test('T-08 button states by pointer: hover and pressed faces', async ({ page }) => {
      for (const [id, kind] of [['g-btn-secondary', 'secondary'], ['g-btn-primary', 'primary'], ['g-btn-danger', 'danger']]) {
        const normal = (await style(page, `#${id}`, ['background-image']))['background-image'];
        await page.locator(`#${id}`).hover();
        await expect.poll(async () => (await style(page, `#${id}`, ['background-image']))['background-image'], { message: `${id} hover` })
          .toBe(await resolved(page, `--doctor-btn-${kind}-hover-face`, 'background-image'));
        await page.mouse.down();
        // The shadow transitions (150 ms), so poll until it settles instead of reading mid-transition.
        await expect.poll(async () => (await style(page, `#${id}`, ['background-image']))['background-image'], { message: `${id} pressed face` })
          .toBe(await resolved(page, `--doctor-btn-${kind}-pressed-face`, 'background-image'));
        await expect.poll(async () => (await style(page, `#${id}`, ['box-shadow']))['box-shadow'], { message: `${id} pressed shadow` })
          .toBe(await resolved(page, `--doctor-btn-${kind}-pressed-shadow`, 'box-shadow'));
        await page.mouse.up();
        await page.mouse.move(0, 0);
        await expect.poll(async () => (await style(page, `#${id}`, ['background-image']))['background-image'], { message: `${id} back to normal` }).toBe(normal);
      }
    });

    test('T-08 the disabled button ignores hover and press', async ({ page }) => {
      const before = await style(page, '#g-btn-disabled', ['background-color', 'background-image', 'box-shadow']);
      expect(before['background-color']).toBe(await resolved(page, '--doctor-btn-disabled-face', 'background-color'));
      await page.locator('#g-btn-disabled').hover({ force: true });
      await page.mouse.down();
      await page.waitForTimeout(300); // longer than the 150 ms transition, so a wrongly applied state would show
      expect(await style(page, '#g-btn-disabled', ['background-color', 'background-image', 'box-shadow'])).toEqual(before);
      await page.mouse.up();
    });

    test('T-08 keyboard: focus ring 2px with offset 1 from the first Tab, pressed face while Space is held', async ({ page }) => {
      await page.keyboard.press('Tab');
      await expect(page.locator('#g-btn-secondary')).toBeFocused();
      const ring = await style(page, '#g-btn-secondary', ['outline-style', 'outline-width', 'outline-offset', 'outline-color']);
      expect(ring['outline-style']).toBe('solid');
      expect(ring['outline-width']).toBe('2px');
      expect(ring['outline-offset']).toBe('1px');
      expect(ring['outline-color']).toBe(await resolved(page, '--doctor-focus-ring', 'color'));
      await page.keyboard.down('Space');
      expect((await style(page, '#g-btn-secondary', ['background-image']))['background-image'])
        .toBe(await resolved(page, '--doctor-btn-secondary-pressed-face', 'background-image'));
      await page.keyboard.up('Space');
    });

    test('T-09 icon tile h44 r9 with an 18 px stroke 1.8 icon', async ({ page }) => {
      const tile = await style(page, '#g-tile', ['height', 'border-top-left-radius', 'background-image', 'box-shadow']);
      expect(tile.height).toBe('44px');
      expect(tile['border-top-left-radius']).toBe('9px');
      expect(tile['background-image']).toBe(await resolved(page, '--doctor-tile-face', 'background-image'));
      expect(tile['box-shadow']).toBe(await resolved(page, '--doctor-tile-shadow', 'box-shadow'));
      const icon = await style(page, '#g-tile svg', ['width', 'height', 'stroke-width', 'fill']);
      expect(icon).toEqual({ width: '18px', height: '18px', 'stroke-width': '1.8px', fill: 'none' });
    });

    test('T-10 segmented control: track r10 padding 3 gap 3, keys h28 min 64 padding 14 r7 12px', async ({ page }) => {
      const track = await style(page, '#g-seg', ['border-top-left-radius', 'padding-left', 'column-gap']);
      expect(track).toEqual({ 'border-top-left-radius': '10px', 'padding-left': '3px', 'column-gap': '3px' });
      for (const id of ['g-seg-a', 'g-seg-b', 'g-seg-c']) {
        const key = await style(page, `#${id}`, ['height', 'min-width', 'border-top-left-radius', 'padding-left', 'border-left-width', 'font-size']);
        expect(key.height, id).toBe('28px');
        expect(key['min-width'], id).toBe('64px');
        expect(key['border-top-left-radius'], id).toBe('7px');
        expect(parseFloat(key['padding-left']) + parseFloat(key['border-left-width']), id).toBe(14);
        expect(key['font-size'], id).toBe('12px');
      }
      expect((await box(page, '#g-seg-a')).width).toBeGreaterThanOrEqual(64);
      const selected = await style(page, '#g-seg-a', ['background-image', 'font-weight']);
      const idle = await style(page, '#g-seg-b', ['background-image', 'font-weight']);
      expect(selected['background-image']).not.toBe(idle['background-image']);
      expect(selected['font-weight']).toBe('600');
      expect(idle['font-weight']).toBe('500');
    });

    test('T-12 field and T-13 select: h32 r7 padding+edge 10, ring and face from the tokens, chevron 14', async ({ page }) => {
      const field = await style(page, '#g-field', ['height', 'border-top-left-radius', 'padding-left', 'border-left-width', 'font-size']);
      expect(field.height).toBe('32px');
      expect(field['border-top-left-radius']).toBe('7px');
      expect(parseFloat(field['padding-left']) + parseFloat(field['border-left-width'])).toBe(10);
      expect(field['font-size']).toBe('12px');
      await page.locator('#g-field').focus();
      await page.keyboard.press('Shift+Tab');
      await page.keyboard.press('Tab');
      const ring = await style(page, '#g-field', ['outline-width', 'outline-offset', 'outline-color']);
      expect(ring['outline-width']).toBe('2px');
      expect(ring['outline-offset']).toBe('1px');
      expect(ring['outline-color']).toBe(await resolved(page, '--doctor-focus-ring', 'color'));
      const select = await style(page, '#g-select', ['height', 'border-top-left-radius', 'background-image', 'box-shadow']);
      expect(select.height).toBe('32px');
      expect(select['border-top-left-radius']).toBe('7px');
      expect(select['background-image']).toBe(await resolved(page, '--doctor-select-face', 'background-image'));
      expect(select['box-shadow']).toBe(await resolved(page, '--doctor-select-shadow', 'box-shadow'));
      expect(await style(page, '#g-select .doctor-select__chevron', ['width', 'height'])).toEqual({ width: '14px', height: '14px' });
    });

    test('T-14 switch: 36x22 r11 padding 2, knob 18, the on knob sits at the far end', async ({ page }) => {
      for (const id of ['g-switch-off', 'g-switch-on']) {
        const s = await style(page, `#${id}`, ['width', 'height', 'border-top-left-radius']);
        expect(s, id).toEqual({ width: '36px', height: '22px', 'border-top-left-radius': '11px' });
        const knob = await style(page, `#${id} .doctor-switch__knob`, ['width', 'height']);
        expect(knob, id).toEqual({ width: '18px', height: '18px' });
      }
      const offTrack = await box(page, '#g-switch-off');
      const offKnob = await box(page, '#g-switch-off .doctor-switch__knob');
      const onTrack = await box(page, '#g-switch-on');
      const onKnob = await box(page, '#g-switch-on .doctor-switch__knob');
      expect(offKnob.x - offTrack.x).toBeCloseTo(2, 0);
      expect(onTrack.x + onTrack.width - (onKnob.x + onKnob.width)).toBeCloseTo(2, 0);
      expect((await style(page, '#g-switch-on', ['background-image', 'background-color']))['background-image'])
        .toBe(await resolved(page, '--doctor-switch-on-face', 'background-image'));
      expect((await style(page, '#g-switch-off', ['background-color']))['background-color'])
        .toBe(await resolved(page, '--doctor-switch-off-face', 'background-color'));
    });

    test('T-15 nested r9 padding 12, rows min-height 44, scroll area contains its overscroll', async ({ page }) => {
      expect(await style(page, '#g-nested', ['border-top-left-radius', 'padding-left']))
        .toEqual({ 'border-top-left-radius': '9px', 'padding-left': '12px' });
      expect((await box(page, '#g-row-a')).height).toBeGreaterThanOrEqual(44);
      expect((await box(page, '#g-row-b')).height).toBeGreaterThanOrEqual(44);
      const scroll = await style(page, '#g-scroll', ['overflow-y', 'overscroll-behavior-y']);
      expect(scroll).toEqual({ 'overflow-y': 'auto', 'overscroll-behavior-y': 'contain' });
    });

    test('T-16 glass: r16, blur 24 and saturation 180, edge and shadow from the tokens', async ({ page }) => {
      const glass = await style(page, '#g-glass', ['height', 'border-top-left-radius', 'backdrop-filter', 'box-shadow']);
      expect(glass.height).toBe('48px');
      expect(glass['border-top-left-radius']).toBe('16px');
      expect(squash(glass['backdrop-filter'])).toContain('blur(24px)');
      expect(squash(glass['backdrop-filter'])).toContain('saturate(1.8)');
      expect(glass['box-shadow']).toBe(await resolved(page, '--doctor-glass-shadow', 'box-shadow'));
    });

    test('forced colors keep a visible edge under the shadow ring on every control', async ({ page }) => {
      await page.emulateMedia({ forcedColors: 'active' });
      for (const selector of ['#g-btn-secondary', '#g-btn-primary', '#g-btn-danger', '#g-tile', '#g-seg-b', '#g-field', '#g-select', '#g-switch-off']) {
        const s = await style(page, selector, ['border-top-width', 'border-top-color']);
        expect(s['border-top-width'], selector).toBe('1px');
        expect(s['border-top-color'], `${selector} edge`).not.toBe('rgba(0, 0, 0, 0)');
      }
      const glass = await style(page, '#g-glass', ['backdrop-filter', 'border-top-width']);
      expect(glass['backdrop-filter']).toBe('none');
      expect(glass['border-top-width']).toBe('1px');
    });

    test('reduced motion removes every transition under a Doctor root', async ({ page }) => {
      // Control: without the emulation the same controls do transition, so 0s below is the fallback's doing.
      for (const selector of ['#g-btn-secondary', '#g-switch-on .doctor-switch__knob', '#g-seg-a']) {
        expect((await style(page, selector, ['transition-duration']))['transition-duration'], `${selector} before`).not.toBe('0s');
      }
      await page.emulateMedia({ reducedMotion: 'reduce' });
      for (const selector of ['#g-btn-secondary', '#g-switch-on .doctor-switch__knob', '#g-seg-a']) {
        const s = await style(page, selector, ['transition-duration']);
        expect(s['transition-duration'], selector).toBe('0s');
      }
    });

    test('reduced transparency: the stylesheet swaps the glass for its solid fallback (structure), and a browser probe is recorded', async ({ page }, testInfo) => {
      const structure = await page.evaluate(() => {
        const sheet = document.getElementById('doctor-theme-styles').sheet;
        const found = [];
        for (const rule of sheet.cssRules) {
          if (rule.type === CSSRule.MEDIA_RULE && /prefers-reduced-transparency:\s*reduce/.test(rule.conditionText)) {
            for (const inner of rule.cssRules) {
              if (inner.selectorText === '.doctor-surface .doctor-glass') {
                found.push({ background: inner.style.getPropertyValue('background'), filter: inner.style.getPropertyValue('backdrop-filter') });
              }
            }
          }
        }
        return found;
      });
      expect(structure).toHaveLength(1);
      expect(structure[0].background.replace(/\s+/g, '')).toContain('var(--doctor-glass-solid)');
      expect(structure[0].filter).toBe('none');

      // Playwright 1.57 has no reduced-transparency emulation; ask Chromium directly and record the answer
      // either way. The structural check above is the assertion that gates.
      let probe;
      try {
        const cdp = await page.context().newCDPSession(page);
        await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-transparency', value: 'reduce' }] });
        const glass = await style(page, '#g-glass', ['backdrop-filter', 'background-color']);
        const solid = await resolved(page, '--doctor-glass-solid', 'background-color');
        probe = glass['backdrop-filter'] === 'none' && glass['background-color'] === solid
          ? 'applied: the browser honoured the emulated feature and the solid fallback is in effect'
          : `not applied: the browser did not honour the emulated feature (backdrop-filter "${glass['backdrop-filter']}")`;
      } catch (error) {
        probe = `unavailable: ${String(error.message).split('\n')[0]}`;
      }
      testInfo.annotations.push({ type: 'cdp-reduced-transparency', description: probe });
      console.log(`[reduced-transparency probe, ${testInfo.title.slice(0, 20)}] ${probe}`);
    });
  });
}

test.describe('the light and dark sets differ where the boards say so', () => {
  test('the same control resolves to different surfaces per theme and identical geometry', async ({ page }) => {
    await openGallery(page, 'dark');
    const dark = await style(page, '#g-btn-secondary', ['height', 'padding-left', 'background-image']);
    const darkBox = await box(page, '#g-btn-secondary');
    await openGallery(page, 'light');
    const light = await style(page, '#g-btn-secondary', ['height', 'padding-left', 'background-image']);
    const lightBox = await box(page, '#g-btn-secondary');
    expect(light.height).toBe(dark.height);
    expect(light['padding-left']).toBe(dark['padding-left']);
    expect(light['background-image']).not.toBe(dark['background-image']);
    expect(lightBox.width).toBeCloseTo(darkBox.width, 0);
  });
});

// F22 (the first slice with a primitive that logic must hide, the Stop button): an author `display` rule on a primitive
// (`.doctor-btn` is inline-flex, `.doctor-chip` inline-flex, `.doctor-card` flex) must never defeat the `hidden` attribute.
for (const theme of THEMES) {
  test.describe(`hidden primitives, ${theme} theme`, () => {
    test('an element with the hidden attribute computes display none whatever the primitive sets', async ({ page }) => {
      await openGallery(page, theme);
      for (const id of ['g-hidden-btn', 'g-hidden-primary', 'g-hidden-chip', 'g-hidden-card']) {
        expect((await style(page, `#${id}`, ['display'])).display, `#${id} must be display: none`).toBe('none');
        await expect(page.locator(`#${id}`), `#${id} is not visible`).toBeHidden();
      }
      // The same classes without the attribute still use their own display (the rule must not hide everything). The
      // probe sits in a plain block box: a flex item (the gallery's button rows) is blockified, inline-flex becomes flex.
      const probeDisplay = await page.evaluate(() => {
        const wrap = document.createElement('div');
        const probe = document.createElement('button');
        probe.className = 'doctor-btn';
        wrap.appendChild(probe);
        document.querySelector('#g-hidden-set').closest('.doctor-surface').appendChild(wrap);
        const display = getComputedStyle(probe).display;
        wrap.remove();
        return display;
      });
      expect(probeDisplay).toBe('inline-flex');
    });
  });
}

// The floating panel injects an unscoped stylesheet (web/doctor_ui.js) whose `.doctor-card` rule declares a margin and a
// border that the card primitive does not, so on any card under `.doctor-surface` the legacy values win (28 px gaps
// instead of 16, a grey border drawn next to the shadow edge, a red bar on `.doctor-card.error`). The primitive owns its
// whole box: margin 0 and no border. The `.doctor-select` rule is fully overridden by the primitive (every property it
// declares is declared there too) and must change nothing.
// LEGACY_PANEL_SHEET is a literal test fixture copied from the stylesheet injected by web/doctor_ui.js (the `.doctor-card`,
// `.doctor-card.error` and `.doctor-select` rules, lines 2365-2428 at the time of writing); it is never imported.
const LEGACY_PANEL_SHEET = `
.doctor-card { background: #2a2a2a; border: 1px solid #444; border-radius: 6px; padding: 12px; margin-bottom: 12px; }
.doctor-card.error { border-left: 4px solid #ff4444; }
.doctor-select { background: #111; color: #eee; border: 1px solid #444; padding: 4px; border-radius: 3px; width: 120px; }
`;
const SIDES = ['top', 'right', 'bottom', 'left'];
const CORNERS = ['top-left', 'top-right', 'bottom-right', 'bottom-left'];
// Every property the legacy `.doctor-select` rule declares, as computed longhands.
const SELECT_DECLARED = [
  'background-color', 'color', 'width',
  ...SIDES.flatMap((side) => [`border-${side}-width`, `border-${side}-style`, `border-${side}-color`, `padding-${side}`]),
  ...CORNERS.map((corner) => `border-${corner}-radius`),
];

for (const theme of THEMES) {
  test.describe(`legacy panel stylesheet versus the primitives, ${theme} theme`, () => {
    test('a card under the surface keeps margin 0 and no border with the legacy rules loaded; the select is unchanged', async ({ page }) => {
      await openGallery(page, theme);
      const selectBefore = await style(page, '#g-select', SELECT_DECLARED);
      await page.addStyleTag({ content: LEGACY_PANEL_SHEET });
      await page.evaluate(() => {
        // Inside the surface: the cards the sidebar draws. Outside it (appended to the body): the control that
        // proves the fixture is live, since these must still compute the legacy values.
        const make = (tag, id, className, parent, where = 'after') => {
          const el = document.createElement(tag);
          el.id = id; el.className = className; el.textContent = id;
          if (where === 'after') parent.after(el); else parent.appendChild(el);
        };
        make('section', 'g-error-card', 'doctor-card error', document.querySelector('#g-card'));
        make('section', 'g-legacy-card', 'doctor-card', document.body, 'append');
        make('section', 'g-legacy-error', 'doctor-card error', document.body, 'append');
        make('button', 'g-legacy-select', 'doctor-select', document.body, 'append');
      });

      // Control (outside `.doctor-surface`): the legacy sheet is live.
      expect((await style(page, '#g-legacy-card', ['margin-bottom', 'border-top-width'])), 'legacy fixture is live on a card').toEqual({ 'margin-bottom': '12px', 'border-top-width': '1px' });
      expect((await style(page, '#g-legacy-error', ['border-left-width'])), 'legacy fixture is live on an error card').toEqual({ 'border-left-width': '4px' });
      expect((await style(page, '#g-legacy-select', ['padding-top', 'width'])), 'legacy fixture is live on a select').toEqual({ 'padding-top': '4px', width: '120px' });

      // Under `.doctor-surface`: the primitive owns its box.
      for (const id of ['g-card', 'g-error-card']) {
        const computed = await style(page, `#${id}`, [...SIDES.map((side) => `margin-${side}`), ...SIDES.map((side) => `border-${side}-width`)]);
        for (const side of SIDES) {
          expect(computed[`margin-${side}`], `#${id} margin-${side}`).toBe('0px');
          expect(computed[`border-${side}-width`], `#${id} border-${side}-width`).toBe('0px');
        }
      }
      expect(await style(page, '#g-select', SELECT_DECLARED)).toEqual(selectBefore);
    });
  });
}
