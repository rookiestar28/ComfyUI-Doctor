/**
 * Shared measurements for the sidebar restyle pins (statistics tab first; settings and the floating panel reuse them).
 *
 * Everything here reads the real browser: computed styles, boxes, the focus ring a control draws. Nothing is derived from
 * the stylesheet text. `ui-chat.spec.js` keeps its own copies on purpose (its assertions are pinned and not edited).
 */

import { expect } from '@playwright/test';

/**
 * The glyphs the restyle removes from the sidebar: every code point found by the static scan of the statistics tab
 * (plan section 33.4) plus the variation selector. U+25B2 and U+25BC are not Extended_Pictographic, so the explicit
 * list is what makes the pin exact. Legitimate content is absent from the list by construction: the fix arrow U+2192,
 * the ellipsis U+2026, the middle dot U+00B7 and the multiplication sign U+00D7.
 */
export const REMOVED_GLYPH_CODE_POINTS = [
  0x1F3AF, 0x1F4A1, 0x1F4C1, 0x1F4CA, 0x1F4CD, 0x1F4E8, 0x1F504, 0x1F525, 0x1F534, 0x1F535, 0x1F5D1, 0x1F6E1, 0x1F7E1, 0x1FA7A,
  0x21BA, 0x23F1, 0x23F3, 0x25B2, 0x25B6, 0x25BC, 0x26A0, 0x26AA, 0x2705, 0x2713, 0x2714, 0x274C, 0xFE0F,
];
export const FORBIDDEN_GLYPH_SOURCE = `\\p{Extended_Pictographic}|[${REMOVED_GLYPH_CODE_POINTS.map((cp) => `\\u{${cp.toString(16)}}`).join('')}]`;

/**
 * Every forbidden glyph in the text, `title`, `aria-label`, `placeholder` and button content of `rootSelector`.
 * Returns the offending strings (an empty array passes).
 */
export function findForbiddenGlyphs(page, rootSelector) {
  return page.evaluate(([selector, source]) => {
    const forbidden = new RegExp(source, 'u');
    const root = document.querySelector(selector);
    const hits = [];
    const visit = (el) => {
      for (const attr of ['title', 'aria-label', 'placeholder', 'alt']) {
        const value = el.getAttribute(attr);
        if (value && forbidden.test(value)) hits.push(`${el.tagName.toLowerCase()}#${el.id} ${attr}="${value}"`);
      }
      for (const node of el.childNodes) {
        if (node.nodeType === Node.TEXT_NODE && forbidden.test(node.textContent)) hits.push(`${el.tagName.toLowerCase()}#${el.id} text="${node.textContent.trim()}"`);
      }
    };
    visit(root);
    root.querySelectorAll('*').forEach(visit);
    return hits;
  }, [rootSelector, FORBIDDEN_GLYPH_SOURCE]);
}

/**
 * Elements under `rootSelector` that carry an inline style other than the single `--doctor-value` custom property
 * (plan 33.1: bar and ring geometry is set through the CSSOM as one custom property, nothing else is inline).
 */
export function inlineStyleOffenders(page, rootSelector) {
  return page.evaluate((selector) => [...document.querySelectorAll(`${selector} [style]`)]
    .filter((el) => !(el.style.length === 1 && el.style[0] === '--doctor-value'))
    .map((el) => `${el.tagName.toLowerCase()}#${el.id}.${typeof el.className === 'string' ? el.className : ''} style="${el.getAttribute('style')}"`), rootSelector);
}

export const near = (actual, expected, tolerance = 1) => expect(Math.abs(actual - expected), `${actual} vs ${expected}`).toBeLessThanOrEqual(tolerance);

/** Box of the first match, in page coordinates. */
export const rectOf = (page, selector) => page.locator(selector).first().evaluate((el) => {
  const box = el.getBoundingClientRect();
  return { left: box.left, right: box.right, top: box.top, bottom: box.bottom, width: box.width, height: box.height };
});

/** Computed values of `properties` on the first match. */
export const styleOf = (page, selector, properties) => page.locator(selector).first().evaluate((el, props) => {
  const computed = getComputedStyle(el);
  return Object.fromEntries(props.map((prop) => [prop, computed.getPropertyValue(prop)]));
}, properties);

/** Computed value of `property` on a probe inside `rootSelector` that carries `property: expression` (an expectation from a token). */
export function expectedValue(page, rootSelector, property, expression) {
  return page.evaluate(([root, prop, expr]) => {
    const probe = document.createElement('div');
    probe.style.setProperty(prop, expr);
    document.querySelector(root).appendChild(probe);
    const value = getComputedStyle(probe).getPropertyValue(prop);
    probe.remove();
    return value;
  }, [rootSelector, property, expression]);
}

/** Wait until no animation or transition is running, so computed geometry and colours are settled. */
export const waitIdle = (page) => page.waitForFunction(() => document.getAnimations().length === 0);

/**
 * Focus `locator` by keyboard (so `:focus-visible` matches) and report what ring it draws and whether it stays inside the
 * clip box of `clipSelector` (a tab pane clips with overflow hidden, so a ring or resting edge drawn outside the box of
 * an edge-flush control would be cut). The resting `box-shadow` counts as drawn extent. A ring drawn inward (negative
 * outline offset) has a reach of 0.
 */
export async function ringReport(page, locator, clipSelector, prepare = null) {
  if (prepare) {
    // The caller reaches the control by its own keyboard path (the default dance below lands elsewhere when the previous
    // focusable opens something that holds another focusable, such as a popover with a link).
    await prepare();
  } else {
    await locator.focus();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
  }
  return locator.evaluate((el, clip) => {
    const clipBox = el.closest(clip).getBoundingClientRect();
    const box = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    let outset = { left: 0, right: 0, top: 0, bottom: 0 };
    const grow = (next) => {
      outset = {
        left: Math.max(outset.left, next.left), right: Math.max(outset.right, next.right),
        top: Math.max(outset.top, next.top), bottom: Math.max(outset.bottom, next.bottom),
      };
    };
    const hasOutline = style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0;
    if (hasOutline) {
      const reach = Math.max(0, parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset || '0'));
      grow({ left: reach, right: reach, top: reach, bottom: reach });
    }
    let hasShadowRing = false;
    for (const shadow of style.boxShadow.split(/,(?![^(]*\))/)) {
      if (!shadow.trim() || shadow.trim() === 'none' || /inset/.test(shadow)) continue;
      const [ox = 0, oy = 0, blur = 0, spread = 0] = [...shadow.matchAll(/(-?[\d.]+)px/g)].map((m) => parseFloat(m[1]));
      if (blur > 0 || spread > 0) hasShadowRing = true;
      grow({
        left: Math.max(0, spread + blur - ox), right: Math.max(0, spread + blur + ox),
        top: Math.max(0, spread + blur - oy), bottom: Math.max(0, spread + blur + oy),
      });
    }
    return {
      focusVisible: el.matches(':focus-visible'),
      hasRing: hasOutline || hasShadowRing,
      inside: { left: box.left - outset.left - clipBox.left, right: clipBox.right - (box.right + outset.right) },
    };
  }, clipSelector);
}
