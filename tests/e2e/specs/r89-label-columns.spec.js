/**
 * Statistics label columns hold their labels in every language (R89-A2, A5; plan R89 sections 6.1-6.3, 7.3, tests T1-T4).
 *
 * Defect at the base: the diagnostics issue facts grid is `64px | 1fr` and the categories rows are `72px | bar | 28px`
 * with an ellipsis, so a label longer than its column ("Recommendation", "Model Loading", "Empfehlung", ...) runs into
 * its value or is cut. The F23 composites were reviewed in zh_TW, whose labels fit.
 *
 * Every number here is measured in the browser at the sidebar's 560 px width, in all nine UI languages:
 *   - truncated:     `scrollWidth > clientWidth` of the label box;
 *   - spills:        the label's text range ends past the right edge of its own box;
 *   - overlapsValue: the text range intersects the value box (facts) or the bar track (categories).
 * Failures are collected with `expect.soft`, so one RED log names every language and label. Hooks are asserted present
 * with `toHaveCount(...)` before any measure, so a missing element cannot pass silently.
 *
 * Validity of the new CSS (review finding F1 of the plan): the declared `grid-template-columns` values are read from the
 * parsed stylesheet (a declaration the parser rejects is simply absent), each is checked with `CSS.supports`, and the
 * live computed track counts are asserted (2 for the facts block, 3 for the categories container). These read the
 * declarations themselves; they do not inject an override and are not evidence of state.
 *
 * When `R89_EVIDENCE_DIR` is set, each test writes its measurements to `<dir>/measurements/<test>.json`; otherwise the
 * spec writes nothing outside Playwright's own output.
 */

import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { waitForDoctorReady } from '../utils/helpers.js';
import { waitIdle } from '../utils/doctor-pins.js';

const REPO_ROOT = process.cwd();
const LANGS = ['en', 'de', 'es', 'fr', 'it', 'ja', 'ko', 'zh_CN', 'zh_TW'];
const BOARD_LANGS = ['zh_TW', 'zh_CN', 'ja']; // the board's own language and the two others measured to fit the board's columns
const RENDERERS = ['island', 'vanilla'];
const EXTRA_LIGHT = ['en', 'de'];
const FACTS_FLOOR = 64; // board 03 facts label column (px)
const CATEGORY_FLOOR = 72; // board 03 category name column (px)

test.use({ locale: 'en-US', timezoneId: 'Asia/Taipei' });

const STATS = {
  success: true,
  statistics: {
    total_errors: 42,
    pattern_frequency: { cuda_oom_classic: 15, missing_module: 10, type_mismatch: 8, model_not_found: 6, invalid_workflow: 3 },
    // All five category names the interface draws, so every one is measured.
    category_breakdown: { memory: 14, workflow: 10, model_loading: 8, framework: 6, generic: 4 },
    top_patterns: [
      { pattern_id: 'cuda_oom_classic', count: 15, category: 'memory' },
      { pattern_id: 'missing_module', count: 10, category: 'framework' },
    ],
    resolution_rate: { resolved: 20, unresolved: 18, ignored: 4 },
    trend: { last_24h: 3, last_7d: 12, last_30d: 42 },
  },
};
const REPORT = {
  report_id: 'rep-82', timestamp: Date.UTC(2026, 11, 18, 9, 21), health_score: 82, duration_ms: 12, partial: false, incomplete_checks: [],
  counts: { critical: 0, warning: 1, info: 0 },
  issues: [{
    issue_id: 'i-1', category: 'workflow', severity: 'warning', title: 'Disconnected Required Input', summary: 'Disconnected Required Input summary',
    evidence: [{ kind: 'node', value: 'KSampler #5' }], recommendation: ['Connect the model input.'], status: 'open', target: { node_id: 5 },
  }],
};
const HEALTH = { success: true, health: { logger: { dropped_messages: 2 }, ssrf: { blocked_total: 1 }, last_analysis: { timestamp: '2026-01-10T00:00:00Z', pipeline_status: 'ok' } } };
const PLUGINS = { success: true, plugins: { config: { enabled: false, allowlist_count: 0, signature_required: false }, trust_counts: { untrusted: 1 }, plugins: [] } };
const json = (body, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });
const uiTextOf = (lang) => JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'i18n_data', `${lang}.json`), 'utf8')).ui_text;

const SHOT_LANGS = ['en', 'fr', 'zh_TW'];

/** Before/after image for the composites: only when R89_EVIDENCE_DIR is set, taken before the row's assertions. */
async function shot(locator, name) {
  const dir = process.env.R89_EVIDENCE_DIR;
  if (!dir) return;
  // Wait for the element and the fonts first, so the image shows the settled layout (and the hook exists exactly once).
  await expect(locator, `shot ${name}: hook`).toHaveCount(1);
  await expect(locator, `shot ${name}: visible`).toBeVisible();
  await locator.evaluate(() => document.fonts.ready);
  fs.mkdirSync(path.join(dir, 'shots'), { recursive: true });
  await locator.screenshot({ path: path.join(dir, 'shots', `${name}.png`) });
}

function record(name, data) {
  const dir = process.env.R89_EVIDENCE_DIR;
  if (!dir) return;
  fs.mkdirSync(path.join(dir, 'measurements'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'measurements', `${name.replace(/[^A-Za-z0-9_.-]+/g, '_')}.json`), JSON.stringify(data, null, 2));
}

async function openStats(page, { palette = 'inline-dark', renderer = 'island', lang = 'en' } = {}) {
  await page.route('**/scripts/app.js', (route) => route.fulfill({ status: 200, contentType: 'application/javascript', body: 'export const app = window.app;' }));
  await page.route('**/scripts/api.js', (route) => route.fulfill({ status: 200, contentType: 'application/javascript', body: 'export const api = window.api;' }));
  await page.route('**/doctor/provider_defaults', (route) => route.fulfill(json({})));
  await page.route('**/debugger/set_language', (route) => route.fulfill(json({ success: true })));
  await page.route('**/debugger/last_analysis', (route) => route.fulfill(json({})));
  await page.route('**/doctor/list_models', (route) => route.fulfill(json({ success: true, models: [] })));
  await page.route('**/mocks/ui-text.json', (route) => route.fulfill(json({ [lang]: uiTextOf(lang) })));
  await page.route('**/doctor/ui_text*', (route) => {
    const requested = new URL(route.request().url()).searchParams.get('lang') || lang;
    return route.fulfill(json({ language: requested, text: uiTextOf(requested) }));
  });
  await page.route('**/doctor/**', (route, request) => {
    const name = new URL(request.url()).pathname.replace(/^.*\/doctor\//, '/doctor/');
    const answers = {
      '/doctor/statistics': () => json(STATS),
      '/doctor/health_report': () => json({ success: true, report: REPORT }),
      '/doctor/health_check': () => json({ success: true, report: REPORT }),
      '/doctor/health': () => json(HEALTH),
      '/doctor/plugins': () => json(PLUGINS),
      '/doctor/telemetry/status': () => json({ success: true, enabled: false, stats: { count: 0 } }),
    };
    const answer = answers[name];
    return answer ? route.fulfill(answer()) : route.fallback();
  });
  await page.addInitScript((value) => localStorage.setItem('mock_comfyui_setting:Doctor.General.Language', value), lang);
  if (renderer === 'vanilla') await page.addInitScript(() => localStorage.setItem('doctor_preact_disabled', 'true'));
  await page.setViewportSize({ width: 1280, height: 1400 });
  await page.goto(`test-harness.html?palette=${palette}`);
  await waitForDoctorReady(page, { timeout: 30000 });
  await page.evaluate(() => { if (window.api) window.api.fetchApi = undefined; });
  await page.click('.doctor-tab-button[data-tab-id="stats"]');
  await expect(page.locator('#doctor-stats-column')).toBeVisible();
  await expect(page.locator('#stats-total')).toHaveText('42');
  await waitIdle(page);
}

/** Island only: open the first diagnostics issue so the facts block (Evidence, Recommendation) is drawn. */
async function expandIssue(page) {
  const toggle = page.locator('#doctor-diagnostics-panel [data-action="toggle-issue"]').first();
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await waitIdle(page);
}

const trackCount = (value) => (!value || value === 'none' ? 0 : value.trim().split(/\s+/).length);

/** Boxes and text extents of the two facts labels against the facts block and their value cells. */
const measureFacts = (page) => page.locator('.doctor-stats-facts').evaluate((facts) => {
  const block = facts.getBoundingClientRect();
  const labels = [...facts.querySelectorAll(':scope > .doctor-stats-hint')].map((label) => {
    const box = label.getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(label);
    const text = range.getBoundingClientRect();
    const value = label.nextElementSibling.getBoundingClientRect();
    const overlapsValue = text.left < value.right - 0.5 && text.right > value.left + 0.5 && text.top < value.bottom - 0.5 && text.bottom > value.top + 0.5;
    return {
      text: label.textContent, boxWidth: box.width, textWidth: text.width, scrollWidth: label.scrollWidth, clientWidth: label.clientWidth,
      truncated: label.scrollWidth > label.clientWidth + 0.5, spills: text.right > box.right + 0.5, overlapsValue, outsideBlock: box.right > block.right + 0.5,
      valueLeft: value.left, textRight: text.right,
    };
  });
  return { columns: getComputedStyle(facts).gridTemplateColumns, blockWidth: block.width, labels };
});

/** Boxes and text extents of every category name against its row, its track and its siblings. */
const measureCategories = (page) => page.locator('#doctor-category-breakdown').evaluate((card) => {
  const container = card.querySelector('.doctor-stats-categories');
  const rows = [...card.querySelectorAll('.category-bar')].map((row) => {
    const label = row.querySelector('.bar-label');
    const track = row.querySelector('.bar-track');
    const name = [...label.childNodes].find((node) => node.nodeType === Node.TEXT_NODE);
    const range = document.createRange();
    range.selectNodeContents(name);
    const text = range.getBoundingClientRect();
    const box = label.getBoundingClientRect();
    const bar = track.getBoundingClientRect();
    const overlapsTrack = text.left < bar.right - 0.5 && text.right > bar.left + 0.5 && text.top < bar.bottom - 0.5 && text.bottom > bar.top + 0.5;
    return {
      text: name.textContent, boxWidth: box.width, textWidth: text.width, trackWidth: bar.width, scrollWidth: label.scrollWidth, clientWidth: label.clientWidth,
      truncated: label.scrollWidth > label.clientWidth + 0.5, spills: text.right > box.right + 0.5, overlapsTrack,
    };
  });
  return { columns: getComputedStyle(container).gridTemplateColumns, rows };
});

const THEME_OF = { dark: 'inline-dark', light: 'inline-light' };
const FACTS_CASES = [...LANGS.map((lang) => [lang, 'dark']), ...EXTRA_LIGHT.map((lang) => [lang, 'light'])];

// T1: the facts labels (island only: the vanilla stats tab has no evidence or recommendation rows).
for (const [lang, theme] of FACTS_CASES) {
  test(`T1 facts labels hold their text, island, ${lang}, ${theme}`, async ({ page }) => {
    await openStats(page, { palette: THEME_OF[theme], renderer: 'island', lang });
    await expandIssue(page);
    if (SHOT_LANGS.includes(lang) && (theme === 'dark' || lang === 'en')) await shot(page.locator('#doctor-diagnostics-panel'), `diagnostics_${lang}_${theme}`);
    await expect(page.locator('.doctor-stats-facts')).toHaveCount(1);
    await expect(page.locator('.doctor-stats-facts > .doctor-stats-hint')).toHaveCount(2);
    const measured = await measureFacts(page);
    record(`facts_${lang}_${theme}`, measured);
    for (const label of measured.labels) {
      const where = `${lang} ${theme} "${label.text}" (box ${label.boxWidth.toFixed(1)}, text ${label.textWidth.toFixed(1)})`;
      expect.soft(label.truncated, `${where} is truncated`).toBe(false);
      expect.soft(label.spills, `${where} spills out of its box`).toBe(false);
      expect.soft(label.overlapsValue, `${where} overlaps its value`).toBe(false);
      expect.soft(label.outsideBlock, `${where} leaves the facts block`).toBe(false);
    }
    // F1 guard: the facts block is a two-track grid whatever its widths.
    expect.soft(trackCount(measured.columns), `${lang} facts tracks: ${measured.columns}`).toBe(2);
  });
}

// T2: the category names, both renderers (the rule and the markup are shared).
const CATEGORY_CASES = [];
for (const renderer of RENDERERS) {
  for (const lang of LANGS) CATEGORY_CASES.push([renderer, lang, 'dark']);
  for (const lang of EXTRA_LIGHT) CATEGORY_CASES.push([renderer, lang, 'light']);
}
for (const [renderer, lang, theme] of CATEGORY_CASES) {
  test(`T2 category names hold their text, ${renderer}, ${lang}, ${theme}`, async ({ page }) => {
    await openStats(page, { palette: THEME_OF[theme], renderer, lang });
    if (renderer === 'island' && SHOT_LANGS.includes(lang) && (theme === 'dark' || lang === 'en')) await shot(page.locator('#doctor-category-breakdown'), `categories_${lang}_${theme}`);
    await expect(page.locator('#doctor-category-breakdown')).toHaveCount(1);
    await expect(page.locator('#doctor-category-breakdown .doctor-stats-categories')).toHaveCount(1);
    await expect(page.locator('#doctor-category-breakdown .category-bar')).toHaveCount(5);
    const measured = await measureCategories(page);
    record(`categories_${renderer}_${lang}_${theme}`, measured);
    for (const row of measured.rows) {
      const where = `${renderer} ${lang} ${theme} "${row.text}" (box ${row.boxWidth.toFixed(1)}, text ${row.textWidth.toFixed(1)})`;
      expect.soft(row.truncated, `${where} is truncated`).toBe(false);
      expect.soft(row.spills, `${where} spills out of its box`).toBe(false);
      expect.soft(row.overlapsTrack, `${where} overlaps its bar`).toBe(false);
    }
    // One label column for every row, so every bar track has one width and the bars stay comparable.
    const widths = measured.rows.map((row) => row.boxWidth);
    const tracks = measured.rows.map((row) => row.trackWidth);
    expect.soft(Math.max(...widths) - Math.min(...widths), `${renderer} ${lang} label widths differ: ${widths.map((w) => w.toFixed(1)).join(', ')}`).toBeLessThanOrEqual(0.5);
    expect.soft(Math.max(...tracks) - Math.min(...tracks), `${renderer} ${lang} bar track widths differ: ${tracks.map((w) => w.toFixed(1)).join(', ')}`).toBeLessThanOrEqual(0.5);
    // F1 guard: the container is a three-track grid (the base container is a flex column and computes `none`).
    expect.soft(trackCount(measured.columns), `${renderer} ${lang} category container tracks: ${measured.columns}`).toBe(3);
  });
}

// T1/T2 validity (F1): the declared values, read from the parsed stylesheet.
test('T1/T2 the declared grid-template-columns values are valid CSS and the fallback block exists', async ({ page }) => {
  await openStats(page, { renderer: 'island', lang: 'en' });
  const declared = await page.evaluate(() => {
    const rules = [];
    const visit = (list, context) => {
      for (const rule of list) {
        if (rule.constructor.name === 'CSSSupportsRule') visit(rule.cssRules, `${context}@supports ${rule.conditionText} `);
        else if (rule.constructor.name === 'CSSMediaRule') visit(rule.cssRules, `${context}@media ${rule.conditionText} `);
        else if (rule.selectorText && rule.style) {
          const value = rule.style.getPropertyValue('grid-template-columns');
          if (value) {
            rules.push({
              context, selector: rule.selectorText, value, gridColumn: rule.style.getPropertyValue('grid-column'), columnGap: rule.style.getPropertyValue('column-gap'),
              supported: CSS.supports('grid-template-columns', value),
            });
          }
        }
      }
    };
    let sheets = 0;
    for (const sheet of document.styleSheets) {
      if (!sheet.href || !/doctor_theme\.css/.test(sheet.href)) continue;
      sheets += 1;
      visit(sheet.cssRules, '');
    }
    return { sheets, rules };
  });
  record('declared_values', declared);
  expect(declared.sheets, 'the design stylesheet is loaded').toBe(1);
  const pick = (selector, notSupports) => declared.rules.filter((rule) => rule.selector.endsWith(selector) && (notSupports ? /@supports not /.test(rule.context) : !/@supports not /.test(rule.context)));
  const facts = pick('.doctor-stats-facts', false);
  const container = pick('.doctor-stats-categories', false);
  const bar = pick('.category-bar', false);
  const fallback = pick('.category-bar', true);
  expect.soft(facts.length, 'a facts grid-template-columns declaration survived parsing').toBeGreaterThanOrEqual(1);
  expect.soft(container.length, 'the categories container declares grid-template-columns').toBeGreaterThanOrEqual(1);
  expect.soft(bar.length, 'the category row declares grid-template-columns').toBeGreaterThanOrEqual(1);
  expect.soft(fallback.length, 'the @supports-not-subgrid fallback declares the category row tracks').toBeGreaterThanOrEqual(1);
  for (const rule of declared.rules.filter((entry) => /doctor-stats-facts|doctor-stats-categories|category-bar/.test(entry.selector))) {
    expect.soft(rule.supported, `CSS.supports rejects "${rule.value}" (${rule.context}${rule.selector})`).toBe(true);
  }
  for (const rule of fallback) {
    expect.soft(rule.gridColumn, 'the fallback must not set grid-column (the bar keeps 1 / -1 from the main rule)').toBe('');
    expect.soft(rule.columnGap, 'the fallback sets its own column gap').not.toBe('');
  }
  for (const rule of bar) expect.soft(rule.gridColumn.replace(/\s+/g, ''), 'the category row spans the container').toBe('1/-1');
});

// T3: board fidelity. In the board's own language and in the two other CJK languages the columns are the board's exactly.
for (const lang of BOARD_LANGS) {
  test(`T3 board fidelity: the label columns are ${FACTS_FLOOR} and ${CATEGORY_FLOOR} px, ${lang}`, async ({ page }) => {
    await openStats(page, { renderer: 'island', lang });
    await expandIssue(page);
    const facts = await measureFacts(page);
    const categories = await measureCategories(page);
    record(`fidelity_${lang}`, { facts, categories });
    for (const label of facts.labels) expect.soft(Math.abs(label.boxWidth - FACTS_FLOOR), `${lang} facts label "${label.text}" box ${label.boxWidth}`).toBeLessThanOrEqual(0.5);
    // Japanese `フレームワーク` is 84 px wide in a 72 px column at the base (the name is cut): its column must grow, so the
    // exact-72 fidelity applies only where every name fits the board's column (zh_TW, zh_CN).
    if (lang !== 'ja') for (const row of categories.rows) expect.soft(Math.abs(row.boxWidth - CATEGORY_FLOOR), `${lang} category "${row.text}" box ${row.boxWidth}`).toBeLessThanOrEqual(0.5);
  });
}

// T4: the sweep of every fixed-width grid column (plan 7.3): the facts and categories blocks above, the community feedback
// pairs (110 px and 80 px second columns) and the settings card (260 px control column). Offenders are elements whose content
// is wider than their box, and grid items that overlap a sibling.
const sweepRoots = (page, rootSelector, containerSelectors) => page.evaluate(([root, containers]) => {
  const offenders = [];
  const overlaps = [];
  const table = [];
  const pane = document.querySelector(root);
  const visible = (el) => {
    const box = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    return box.width > 0 && box.height > 0 && style.display !== 'none' && style.visibility !== 'hidden' && !el.closest('[hidden]');
  };
  const flatten = (el) => [...el.children].flatMap((child) => (getComputedStyle(child).display === 'contents' ? flatten(child) : [child]));
  for (const selector of containers) {
    for (const container of pane.querySelectorAll(selector)) {
      if (!visible(container)) continue;
      const items = flatten(container).filter(visible);
      table.push({
        container: selector, columns: getComputedStyle(container).gridTemplateColumns, width: container.getBoundingClientRect().width,
        items: items.map((item) => ({ item: `${item.tagName.toLowerCase()}#${item.id}.${item.className}`, width: item.getBoundingClientRect().width, scrollWidth: item.scrollWidth, clientWidth: item.clientWidth })),
      });
      for (const el of [container, ...container.querySelectorAll('*')]) {
        if (el.closest('svg') || ['INPUT', 'TEXTAREA', 'SELECT', 'OPTION'].includes(el.tagName) || el.classList.contains('doctor-sr-only') || !visible(el)) continue;
        const style = getComputedStyle(el);
        if (style.display.startsWith('inline') || /auto|scroll/.test(style.overflowX)) continue;
        if (el.scrollWidth > el.clientWidth + 0.5) offenders.push(`${selector}: ${el.tagName.toLowerCase()}#${el.id}.${el.className} scrollWidth ${el.scrollWidth} > clientWidth ${el.clientWidth}`);
      }
      for (let i = 0; i < items.length; i += 1) {
        for (let j = i + 1; j < items.length; j += 1) {
          const a = items[i].getBoundingClientRect();
          const b = items[j].getBoundingClientRect();
          // A hint tucked under its control with a negative top margin (the settings card's note) overlaps by design, but
          // only by that margin: an overlap deeper than the tuck is still reported.
          const tuck = Math.max(0, -parseFloat(getComputedStyle(items[j]).marginTop), -parseFloat(getComputedStyle(items[i]).marginTop));
          const depth = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
          if (tuck > 0 && depth <= tuck + 0.5) continue;
          if (a.left < b.right - 0.5 && a.right > b.left + 0.5 && a.top < b.bottom - 0.5 && a.bottom > b.top + 0.5) overlaps.push(`${selector}: ${items[i].className} overlaps ${items[j].className}`);
        }
      }
    }
  }
  return { offenders, overlaps, table };
}, [rootSelector, containerSelectors]);

for (const lang of LANGS) {
  test(`T4 sweep: no fixed-width grid column overflows or overlaps, island, ${lang}`, async ({ page }) => {
    await openStats(page, { renderer: 'island', lang });
    await expandIssue(page);
    await page.locator('#doctor-feedback-panel > summary').click();
    await expect(page.locator('#doctor-feedback-panel')).toHaveAttribute('open', '');
    await waitIdle(page);
    await expect(page.locator('.doctor-stats-feedback__pair')).toHaveCount(2);
    const stats = await sweepRoots(page, '#doctor-tab-stats', ['.doctor-stats-facts', '.doctor-stats-categories .category-bar', '.doctor-stats-feedback__pair']);
    await page.click('.doctor-tab-button[data-tab-id="settings"]');
    await expect(page.locator('#doctor-tab-settings .doctor-settings-card').first()).toBeVisible();
    await waitIdle(page);
    const settings = await sweepRoots(page, '#doctor-tab-settings', ['.doctor-settings-card']);
    record(`sweep_${lang}`, { stats, settings });
    expect.soft(stats.table.length, 'stats containers measured').toBeGreaterThan(0);
    expect.soft(settings.table.length, 'settings cards measured').toBeGreaterThan(0);
    for (const entry of [...stats.offenders, ...settings.offenders]) expect.soft(entry, `${lang} content wider than its box`).toBe('');
    for (const entry of [...stats.overlaps, ...settings.overlaps]) expect.soft(entry, `${lang} grid items overlap`).toBe('');
  });
}
