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
 * In-page helpers, kept as source text so that the ring report and the containment report run the same arithmetic in the
 * page (a function passed to `evaluate` is serialised and cannot close over module scope).
 *
 * `paintExtentOf(el)`: how far the element paints outside its border box on each side, from the computed `outline`
 * (width plus offset, an inward ring has a reach of 0) and the outer `box-shadow` entries (spread plus blur, shifted by the
 * offsets; `inset` entries do not reach outside). `hasRing` is true for an outline or a shadow with blur or spread.
 *
 * `clipRegionOf(el, stopSelector)`: the region in which the element can be seen. It is the intersection of the padding
 * boxes, scrollbar excluded (rect plus `clientLeft`/`clientTop`, with `clientWidth`/`clientHeight`), of every ancestor up to
 * and including the element matching `stopSelector` whose computed overflow is not `visible` on that axis. An axis that is
 * `visible` does not narrow the region.
 */
const IN_PAGE_HELPERS = `
function paintExtentOf(el) {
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
  for (const shadow of style.boxShadow.split(/,(?![^(]*\\))/)) {
    if (!shadow.trim() || shadow.trim() === 'none' || /inset/.test(shadow)) continue;
    const [ox = 0, oy = 0, blur = 0, spread = 0] = [...shadow.matchAll(/(-?[\\d.]+)px/g)].map((m) => parseFloat(m[1]));
    if (blur > 0 || spread > 0) hasShadowRing = true;
    grow({
      left: Math.max(0, spread + blur - ox), right: Math.max(0, spread + blur + ox),
      top: Math.max(0, spread + blur - oy), bottom: Math.max(0, spread + blur + oy),
    });
  }
  return { outset, hasRing: hasOutline || hasShadowRing };
}
function clipRegionOf(el, stopSelector) {
  const stop = document.querySelector(stopSelector);
  const region = { left: -Infinity, right: Infinity, top: -Infinity, bottom: Infinity };
  for (let ancestor = el.parentElement; ancestor; ancestor = ancestor.parentElement) {
    const style = getComputedStyle(ancestor);
    const clipX = style.overflowX !== 'visible';
    const clipY = style.overflowY !== 'visible';
    if (clipX || clipY) {
      const rect = ancestor.getBoundingClientRect();
      const left = rect.left + ancestor.clientLeft;
      const top = rect.top + ancestor.clientTop;
      if (clipX) { region.left = Math.max(region.left, left); region.right = Math.min(region.right, left + ancestor.clientWidth); }
      if (clipY) { region.top = Math.max(region.top, top); region.bottom = Math.min(region.bottom, top + ancestor.clientHeight); }
    }
    if (ancestor === stop) break;
  }
  return region;
}
`;

/** Build a function for `evaluate` whose body can call the in-page helpers above. */
const inPage = (args, body) => new Function(...args, `${IN_PAGE_HELPERS}\n${body}`);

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
  return locator.evaluate(inPage(['el', 'clip'], `
    const clipBox = el.closest(clip).getBoundingClientRect();
    const box = el.getBoundingClientRect();
    const { outset, hasRing } = paintExtentOf(el);
    return {
      focusVisible: el.matches(':focus-visible'),
      hasRing,
      inside: { left: box.left - outset.left - clipBox.left, right: clipBox.right - (box.right + outset.right) },
    };
  `), clipSelector);
}

/**
 * Edge-control report (plan section 41, decision B revert): focus `locator` by keyboard and report the ring it draws as computed
 * values, and how far its right border edge is from the right edge of `edgeSelector` (0 = flush). The values are read literally
 * (`2px` / `1px`): the F20 contract pins the focus tokens, so a literal here is a second guard on them, and an inward override
 * (a negative offset) or an inset shows up as a different number.
 */
export async function edgeControlReport(page, locator, edgeSelector, prepare = null) {
  if (prepare) {
    await prepare();
  } else {
    await locator.focus();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
  }
  return locator.evaluate(inPage(['el', 'edge'], `
    const style = getComputedStyle(el);
    const box = el.getBoundingClientRect();
    const edgeBox = document.querySelector(edge).getBoundingClientRect();
    return {
      focusVisible: el.matches(':focus-visible'),
      outlineStyle: style.outlineStyle,
      outlineWidth: style.outlineWidth,
      outlineOffset: style.outlineOffset,
      rightGap: edgeBox.right - box.right,
    };
  `), edgeSelector);
}

/**
 * Scroll every user-scrollable ancestor of `selector` (up to `#doctor-tab-content`) to its start or its end, so that a vertical
 * containment check sees the first block at scrollTop 0 or the last block at the maximum. Only a node whose computed `overflow-y`
 * is `auto` or `scroll` is scrolled: an `overflow: hidden` box (the content area, a pane that does not scroll) can have a larger
 * `scrollHeight`, but a user cannot scroll it, so the test must not create that state.
 *
 * `stop` (optional, default `'#doctor-tab-content'`, the chain of the tab panes) is the outermost ancestor that is scrolled; the walk ends
 * there (a fixed overlay such as the error report panel uses `'#doctor-sidebar'`). A `stop` that matches no element throws: the walk would
 * otherwise run to the document root and scroll the page itself, so a mistyped selector could not fail a pin it should fail.
 */
export const scrollChainTo = (page, selector, where, stop = '#doctor-tab-content') => page.locator(selector).first().evaluate(inPage(['el', 'arg'], `
  const { where, stop } = arg;
  if (!document.querySelector(stop)) throw new Error('scrollChainTo: the stop selector matches no element: ' + stop);
  for (let node = el.parentElement; node; node = node.parentElement) {
    const overflowY = getComputedStyle(node).overflowY;
    if ((overflowY === 'auto' || overflowY === 'scroll') && node.scrollHeight > node.clientHeight) node.scrollTop = where === 'end' ? node.scrollHeight : 0;
    if (node.matches(stop)) break;
  }
`), { where, stop });

/**
 * Containment of the paint of edge blocks (plan section 39): for each `{ selector, sides }` the margin, in px, between the
 * block's border box grown by its paint extent and the real clip region (see `clipRegionOf`), for the requested sides only.
 * A negative margin is paint that the clip cuts. Left and right apply to every edge block; `top` only to the first block
 * at scrollTop 0 and `bottom` only to the last block at the maximum scroll (the caller scrolls first with `scrollChainTo`,
 * or states that nothing scrolls). Returns `{ selector, margins: { side: px } }` per item, in order.
 *
 * `stop` (optional, default `'#doctor-tab-content'`, the chain of the tab panes) names the outermost ancestor whose clip counts
 * (a fixed overlay such as the error report panel uses `'#doctor-sidebar'`). A `stop` that matches no element throws: the walk
 * would otherwise run to the document root and silently widen the region, so a mistyped selector could pass a pin it should fail.
 */
export const containmentReport = (page, items, stop = '#doctor-tab-content') => page.evaluate(inPage(['arg'], `
  const { items, stop } = arg;
  if (!document.querySelector(stop)) throw new Error('containmentReport: the stop selector matches no element: ' + stop);
  return items.map(({ selector, sides }) => {
    const el = document.querySelector(selector);
    if (!el) return { selector, missing: true, margins: {} };
    const box = el.getBoundingClientRect();
    const { outset } = paintExtentOf(el);
    const region = clipRegionOf(el, stop);
    const all = {
      left: (box.left - outset.left) - region.left, right: region.right - (box.right + outset.right),
      top: (box.top - outset.top) - region.top, bottom: region.bottom - (box.bottom + outset.bottom),
    };
    return { selector, margins: Object.fromEntries(sides.map((side) => [side, all[side]])) };
  });
`), { items, stop });
