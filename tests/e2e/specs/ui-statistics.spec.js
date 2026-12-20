/**
 * Statistics tab restyle (rows ST-01 to ST-12 of the redesign, board 03 for dark; light follows board 05's rules).
 *
 * Written before the markup exists (pins first), against the board's numbers and not against the current CSS. Every value
 * is a computed style or a box measured in the browser, in both themes and both renderers (the Preact island and the
 * vanilla fallback) at the sidebar's 560 px minimum width. Rows that only the island has (D-9: the resolution bar ST-03,
 * the mark-as actions ST-04, the diagnostics ST-07, the ack refresh ST-12) are pinned for the island only.
 *
 * HOOK CONTRACT (the markup the production commit must provide; existing ids that other specs use stay on their renderer):
 *   pane      #doctor-tab-stats                       gets class doctor-surface
 *   column    #doctor-stats-column                    the one child of the pane; its direct children, in board order:
 *     #doctor-stats-header        ST-01  (h1 title, #doctor-stats-updated meta, [data-action="refresh"] secondary button)
 *     #doctor-stats-metrics       ST-02..04  .doctor-card (tiles #stats-total and #stats-24h inside .doctor-nested; island:
 *                                 #doctor-resolution-bar [role=img] with [data-segment=resolved|unresolved|ignored],
 *                                 #doctor-resolution-percent, and #resolution-actions with #btn-mark-* buttons)
 *     #doctor-top-patterns        ST-05  .doctor-card, rows .pattern-item (.pattern-name, .pattern-count, optional .doctor-chip)
 *     #doctor-category-breakdown  ST-06  .doctor-card, rows .category-bar (.bar-label, .bar-fill[data-value])
 *     #doctor-diagnostics-panel   ST-07  island only; .doctor-card; svg ring #doctor-health-ring; issues .diagnostics-issue
 *                                 [data-issue-id] with [data-action="toggle-issue|locate|ack|ignore"]
 *     #doctor-trust-health-panel  ST-08  .doctor-card; #doctor-trust-health-refresh-btn; #doctor-health-output, #doctor-plugins-output
 *     #doctor-telemetry-panel     ST-09  .doctor-card; one [role=switch].doctor-switch; #doctor-telemetry-view-btn|export-btn|clear-btn
 *     #doctor-feedback-panel      ST-10  native <details class="doctor-disclosure">, closed by default
 *     #doctor-stats-reset-row     ST-11  last block; #doctor-stats-reset-btn [data-action="reset"].doctor-btn--danger
 * Tile and bar geometry: a bar fill carries `data-value` (percent) and sets the single inline custom property
 * `--doctor-value` through the CSSOM; no other inline style exists in the tab (plan 33.1). Legacy class names
 * `stat-card`, `stats-grid`, `stats-panel`, `stats-empty`, `stat-value`, `stat-label`, `top-patterns` are gone.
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
const RENDERERS = ['island', 'vanilla'];
const LEGACY_CLASSES = ['stat-card', 'stats-grid', 'stats-panel', 'stats-empty', 'stat-value', 'stat-label', 'top-patterns'];

test.use({ locale: 'en-US', timezoneId: 'Asia/Taipei' });

const STATS = {
  success: true,
  statistics: {
    total_errors: 42,
    pattern_frequency: { cuda_oom_classic: 15, missing_module: 10, type_mismatch: 8, model_not_found: 6, invalid_workflow: 3 },
    category_breakdown: { memory: 20, workflow: 12, model_loading: 8, framework: 2 },
    top_patterns: [
      { pattern_id: 'cuda_oom_classic', count: 15, category: 'memory' },
      { pattern_id: 'missing_module', count: 10, category: 'framework' },
      { pattern_id: 'type_mismatch', count: 8, category: 'workflow' },
      { pattern_id: 'model_not_found', count: 6, category: 'model_loading' },
      { pattern_id: 'invalid_workflow', count: 3 }, // no category: the chip is absent (F23-A2)
    ],
    resolution_rate: { resolved: 20, unresolved: 18, ignored: 4 },
    trend: { last_24h: 3, last_7d: 12, last_30d: 42 },
  },
};
const STATS_CHANGED = {
  success: true,
  statistics: { ...STATS.statistics, total_errors: 60, category_breakdown: { memory: 6, workflow: 12, model_loading: 30, framework: 12 } },
};
const issue = (id, severity, title, status = 'open') => ({
  issue_id: id, category: 'workflow', severity, title, summary: `${title} summary`,
  evidence: [{ kind: 'node', value: 'KSampler #5' }], recommendation: ['Connect the model input.'], status, target: { node_id: 5 },
});
const reportOf = (score, counts = { critical: 0, warning: 2, info: 1 }, issues = [issue('i-1', 'warning', 'Disconnected Required Input')]) => ({
  report_id: `rep-${score}`, timestamp: Date.UTC(2026, 11, 18, 9, 21), health_score: score, duration_ms: 12, partial: false, incomplete_checks: [], counts, issues,
});
const HEALTH = { success: true, health: { logger: { dropped_messages: 2 }, ssrf: { blocked_total: 1 }, last_analysis: { timestamp: '2026-01-10T00:00:00Z', pipeline_status: 'ok' } } };
const PLUGINS = {
  success: true,
  plugins: {
    config: { enabled: false, allowlist_count: 0, signature_required: false }, trust_counts: { untrusted: 1 },
    plugins: [{ file: 'example.py', plugin_id: 'example.plugin', trust: 'untrusted', reason: 'not_allowlisted' }],
  },
};
const json = (body, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });

const uiTextOf = (lang) => JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'i18n_data', `${lang}.json`), 'utf8')).ui_text;

/**
 * Open the harness on the stats tab with the real i18n table, one renderer and one palette. `calls` records every request
 * to /doctor/*; `state.stats` and `state.report` can be swapped by a test between requests (the routes read them live).
 */
async function openStats(page, { palette = 'inline-dark', renderer = 'island', lang = 'en', stats = STATS, statsStatus = 200, report = reportOf(82), telemetryEnabled = false, total = '42', needColumn = true, advanceableClock = false } = {}) {
  const state = { stats, report, calls: [], telemetryEnabled };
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
    const url = new URL(request.url());
    const name = url.pathname.replace(/^.*\/doctor\//, '/doctor/');
    state.calls.push(`${request.method()} ${name}`);
    const answers = {
      '/doctor/statistics': () => (statsStatus === 200 ? json(state.stats) : json({ success: false, error: 'boom' }, statsStatus)),
      '/doctor/statistics/reset': () => json({ success: true }),
      '/doctor/mark_resolved': () => json({ success: true, message: 'Status updated' }),
      '/doctor/health_report': () => json({ success: true, report: state.report }),
      '/doctor/health_check': () => json({ success: true, report: state.report }),
      '/doctor/health_ack': () => json({ success: true, message: 'ok' }),
      '/doctor/health': () => json(HEALTH),
      '/doctor/plugins': () => json(PLUGINS),
      '/doctor/telemetry/status': () => json({ success: true, enabled: state.telemetryEnabled, stats: { count: 12 } }),
      '/doctor/telemetry/toggle': () => { state.telemetryEnabled = !state.telemetryEnabled; return json({ success: true, enabled: state.telemetryEnabled }); },
      '/doctor/telemetry/buffer': () => json({ success: true, events: [{ type: 'test', ts: '2026-01-10T00:00:00Z' }] }),
      '/doctor/telemetry/clear': () => json({ success: true }),
      '/doctor/telemetry/export': () => json({ events: [] }),
      '/doctor/feedback/preview': () => json({ success: true, submission_id: 's', files: {}, warnings: [], github: { ready: true }, preview: { schema_version: '1.0' } }),
    };
    const answer = answers[name];
    return answer ? route.fulfill(answer()) : route.fallback();
  });
  if (advanceableClock) {
    // The header time is client clock text: make it change on demand (a 2 minute step) so a refetch re-sets the header string
    // deterministically. Only `new Date()` and `Date.now()` move; timers and animations run on the real clock.
    await page.addInitScript(() => {
      const RealDate = Date;
      let offset = 0;
      window.__advanceClock = (ms) => { offset += ms; };
      window.Date = class extends RealDate {
        constructor(...args) { if (args.length === 0) super(RealDate.now() + offset); else super(...args); }
        static now() { return RealDate.now() + offset; }
      };
    });
  }
  await page.addInitScript((value) => localStorage.setItem('mock_comfyui_setting:Doctor.General.Language', value), lang);
  if (renderer === 'vanilla') await page.addInitScript(() => localStorage.setItem('doctor_preact_disabled', 'true'));
  await page.setViewportSize({ width: 1280, height: 1400 });
  await page.goto(`test-harness.html?palette=${palette}`);
  await waitForDoctorReady(page, { timeout: 30000 });
  await page.evaluate(() => { if (window.api) window.api.fetchApi = undefined; });
  await page.click('.doctor-tab-button[data-tab-id="stats"]');
  // The vanilla language pin (PF23-1) is GREEN at the base, before the column exists, so it opts out of waiting for it.
  if (needColumn) await expect(page.locator('#doctor-stats-column')).toBeVisible();
  if (statsStatus === 200) await expect(page.locator('#stats-total')).toHaveText(total);
  await waitIdle(page);
  return state;
}

/** The visible direct children of the column, as boxes. */
const blocks = (page) => page.locator('#doctor-stats-column').evaluate((column) => [...column.children]
  .filter((el) => !el.hidden && getComputedStyle(el).display !== 'none')
  .map((el) => {
    const box = el.getBoundingClientRect();
    return { id: el.id, left: box.left, right: box.right, top: box.top, bottom: box.bottom, width: box.width, height: box.height };
  }));

const orderFor = (renderer) => [
  'doctor-stats-header', 'doctor-stats-metrics', 'doctor-top-patterns', 'doctor-category-breakdown',
  ...(renderer === 'island' ? ['doctor-diagnostics-panel'] : []),
  'doctor-trust-health-panel', 'doctor-telemetry-panel', 'doctor-feedback-panel', 'doctor-stats-reset-row',
];
const CARDS = ['doctor-stats-metrics', 'doctor-top-patterns', 'doctor-category-breakdown', 'doctor-diagnostics-panel', 'doctor-trust-health-panel', 'doctor-telemetry-panel'];

/** Open the community feedback disclosure and (island) the first diagnostics issue: the expanded states. */
async function expandAll(page, renderer) {
  await page.locator('#doctor-feedback-panel > summary').click();
  await expect(page.locator('#doctor-feedback-panel')).toHaveAttribute('open', '');
  if (renderer === 'island') {
    await page.locator('#doctor-diagnostics-panel [data-action="toggle-issue"]').first().click();
    await expect(page.locator('#doctor-diagnostics-panel [data-action="toggle-issue"]').first()).toHaveAttribute('aria-expanded', 'true');
  }
  await waitIdle(page);
}

for (const [theme, palette] of THEMES) {
  for (const renderer of RENDERERS) {
    test.describe(`stats tab, ${theme} theme, ${renderer}`, () => {
      test('the pane is a surface; the column holds the blocks in board order; no legacy class remains', async ({ page }) => {
        await openStats(page, { palette, renderer });
        await expect(page.locator('#doctor-tab-stats')).toHaveClass(/\bdoctor-surface\b/);
        expect(await page.locator('#doctor-tab-stats > #doctor-stats-column').count()).toBe(1);
        expect((await blocks(page)).map((block) => block.id)).toEqual(orderFor(renderer));
        for (const name of LEGACY_CLASSES) expect(await page.locator(`#doctor-tab-stats .${name}`).count(), `.${name}`).toBe(0);
        // The ids and classes the unchanged specs depend on stay.
        for (const selector of ['#doctor-stats-reset-btn', '#stats-total', '#stats-24h', '.pattern-item', '.pattern-name', '.pattern-count', '.category-bar', '.bar-label', '.bar-fill',
          '#doctor-feedback-panel', '#doctor-trust-health-refresh-btn', '#doctor-health-output', '#doctor-plugins-output', '#doctor-telemetry-view-btn', '#doctor-telemetry-clear-btn', '#doctor-telemetry-export-btn', '#doctor-telemetry-stats']) {
          expect(await page.locator(selector).count(), selector).toBeGreaterThan(0);
        }
      });

      test('ST-containment the paint of every edge block stays inside the real clip region (plan section 39): rings and shadows are not cut at the column edge', async ({ page }) => {
        await openStats(page, { palette, renderer });
        await waitIdle(page);
        // Left and right: every visible direct block of the column, and the header refresh button, which sits at the right edge. The clip region is computed
        // in the page as the intersection of the padding boxes (scrollbar excluded) of every ancestor with a clipping overflow up to #doctor-tab-content.
        const list = await blocks(page);
        const selectors = [...list.map((block) => `[id="${block.id}"]`), '#doctor-stats-header [data-action="refresh"]'];
        for (const entry of await containmentReport(page, selectors.map((selector) => ({ selector, sides: ['left', 'right'] })))) {
          expect(entry.missing, `${entry.selector} exists`).toBeUndefined();
          for (const [side, margin] of Object.entries(entry.margins)) expect(margin, `${entry.selector}: paint clear of the clip on the ${side}`).toBeGreaterThanOrEqual(-0.01);
        }
        // Top: only the first block, every scroll container in its chain at its start. Bottom: only the last block, every container at its end.
        const firstSelector = `[id="${list[0].id}"]`;
        const lastSelector = `[id="${list[list.length - 1].id}"]`;
        await scrollChainTo(page, firstSelector, 'start');
        const [first] = await containmentReport(page, [{ selector: firstSelector, sides: ['top'] }]);
        expect(first.margins.top, 'the first block: paint clear of the clip on the top').toBeGreaterThanOrEqual(-0.01);
        await scrollChainTo(page, lastSelector, 'end');
        const [last] = await containmentReport(page, [{ selector: lastSelector, sides: ['bottom'] }]);
        expect(last.margins.bottom, 'the last block: paint clear of the clip on the bottom').toBeGreaterThanOrEqual(-0.01);
      });

      test('SH-06 the column is the board width: 528 px blocks in the 560 px sidebar, no stacked padding, 16 px between blocks and under the last', async ({ page }) => {
        await openStats(page, { palette, renderer });
        const content = await rectOf(page, '#doctor-tab-content');
        const pane = await rectOf(page, '#doctor-tab-stats');
        const column = await rectOf(page, '#doctor-stats-column');
        near(content.width, 560, 0.5);
        // Plan section 39: the pane reaches into the 16 px page padding so that its clip edge lies outside the column's paint; the column is still 528 px
        // at 16 px from the content edge, and is pinned here in absolute terms (it used to be pinned through the pane).
        near(pane.width, 560, 0.5);
        near(pane.left - content.left, 0, 0.5);
        near(column.left - content.left, 16, 0.5);
        near(column.width, 528, 0.5);
        const list = await blocks(page);
        for (const block of list) {
          near(block.width, 528, 0.5);
          near(block.left, column.left, 0.5);
        }
        near(list[0].top, column.top, 0.5); // the first block starts at the top: the page padding is supplied once
        for (let index = 1; index < list.length; index += 1) {
          near(list[index].top - list[index - 1].bottom, 16, 0.5);
        }
        near(column.bottom - list[list.length - 1].bottom, 16, 0.5);
        const columnStyle = await styleOf(page, '#doctor-stats-column', ['display', 'flex-direction', 'row-gap', 'padding-top', 'padding-right', 'padding-left']);
        expect(columnStyle).toMatchObject({ display: 'flex', 'flex-direction': 'column', 'row-gap': '16px', 'padding-top': '0px', 'padding-right': '0px', 'padding-left': '0px' });
        expect(await styleOf(page, '#doctor-tab-stats', ['font-size', 'line-height'])).toEqual({ 'font-size': '13px', 'line-height': '18px' });
      });

      test('the cards own their box: board padding 16, radius 12, margin 0, no border, gap 12 (the pattern list 0), the card surface', async ({ page }) => {
        await openStats(page, { palette, renderer });
        const surface = await expectedValue(page, '#doctor-tab-stats', 'background-color', 'var(--doctor-surface-card)');
        for (const id of CARDS.filter((card) => renderer === 'island' || card !== 'doctor-diagnostics-panel')) {
          const selector = `#${id}`;
          await expect(page.locator(selector)).toHaveClass(/\bdoctor-card\b/);
          const computed = await styleOf(page, selector, ['padding-top', 'padding-right', 'padding-bottom', 'padding-left', 'border-top-left-radius', 'row-gap', 'margin-top', 'margin-bottom', 'border-top-width', 'border-left-width', 'background-color', 'display', 'flex-direction']);
          expect(computed, selector).toMatchObject({
            'padding-top': '16px', 'padding-right': '16px', 'padding-bottom': '16px', 'padding-left': '16px', 'border-top-left-radius': '12px',
            'margin-top': '0px', 'margin-bottom': '0px', 'border-top-width': '0px', 'border-left-width': '0px', 'background-color': surface,
            display: 'flex', 'flex-direction': 'column', 'row-gap': id === 'doctor-top-patterns' ? '0px' : '12px',
          });
        }
      });

      test('ST-01 header: 32 px row, the title without an emoji, the updated meta only after a successful load, a secondary refresh button that refetches', async ({ page }) => {
        const state = await openStats(page, { palette, renderer });
        const header = await rectOf(page, '#doctor-stats-header');
        near(header.height, 32, 0.5);
        const title = page.locator('#doctor-stats-header h1');
        expect((await title.textContent()).trim()).toBe(uiTextOf('en').statistics_title.replace(/^[^\p{L}\p{N}]+/u, '').trim());
        expect(await styleOf(page, '#doctor-stats-header h1', ['font-size', 'line-height', 'font-weight'])).toEqual({ 'font-size': '17px', 'line-height': '22px', 'font-weight': '600' });
        await expect(page.locator('#doctor-stats-updated')).toHaveText(/\d/);
        const refresh = page.locator('#doctor-stats-header [data-action="refresh"]');
        await expect(refresh).toHaveClass(/\bdoctor-btn\b/);
        await expect(refresh).not.toHaveClass(/doctor-btn--(primary|danger)/);
        expect(await refresh.locator('svg.doctor-icon').count()).toBe(1);
        expect((await refresh.textContent()).trim().length).toBeGreaterThan(0);
        const before = state.calls.filter((call) => call === 'GET /doctor/statistics').length;
        await refresh.click();
        await expect.poll(() => state.calls.filter((call) => call === 'GET /doctor/statistics').length).toBeGreaterThan(before);
      });

      test('ST-01 the updated meta is omitted until the first successful load', async ({ page }) => {
        await openStats(page, { palette, renderer, statsStatus: 500 });
        await expect(page.locator('#doctor-stats-header')).toBeVisible();
        expect(await page.locator('#doctor-stats-updated').count()).toBe(0);
      });

      test('ST-02 the two totals are nested tiles: 28/34 semibold tabular numerals, 12 px padding, two equal columns 8 px apart', async ({ page }) => {
        await openStats(page, { palette, renderer });
        await expect(page.locator('#stats-total')).toHaveText('42');
        await expect(page.locator('#stats-24h')).toHaveText('3');
        for (const id of ['stats-total', 'stats-24h']) {
          expect(await styleOf(page, `#${id}`, ['font-size', 'line-height', 'font-weight']), id).toEqual({ 'font-size': '28px', 'line-height': '34px', 'font-weight': '600' });
          expect((await styleOf(page, `#${id}`, ['font-variant-numeric']))['font-variant-numeric'], id).toContain('tabular-nums');
          const tile = page.locator(`.doctor-nested:has(> #${id})`);
          await expect(tile, `#${id} sits in a nested tile with its label`).toHaveCount(1);
          expect(await tile.evaluate((el) => getComputedStyle(el).paddingTop + ' ' + getComputedStyle(el).paddingLeft)).toBe('12px 12px');
        }
        const a = await rectOf(page, '.doctor-nested:has(> #stats-total)');
        const b = await rectOf(page, '.doctor-nested:has(> #stats-24h)');
        near(a.width, b.width, 0.5);
        near(b.left - a.right, 8, 0.5);
        near(a.top, b.top, 0.5);
      });

      test('ST-05 the top patterns: 44 px rows with a rank, the name, the category chip only when there is one, and a right-aligned tabular count', async ({ page }) => {
        await openStats(page, { palette, renderer });
        const rows = page.locator('#doctor-top-patterns .pattern-item');
        await expect(rows).toHaveCount(5);
        for (let index = 0; index < 5; index += 1) {
          const row = rows.nth(index);
          const box = await row.evaluate((el) => el.getBoundingClientRect().height);
          expect(box, `row ${index + 1} min height`).toBeGreaterThanOrEqual(43.5);
          expect(await row.locator('.pattern-count').textContent()).toBe(String(STATS.statistics.top_patterns[index].count));
          expect((await row.locator('.pattern-count').evaluate((el) => getComputedStyle(el).fontVariantNumeric))).toContain('tabular-nums');
          expect(await row.locator('.doctor-chip').count(), `row ${index + 1} chip`).toBe(STATS.statistics.top_patterns[index].category ? 1 : 0);
          expect((await row.locator('.pattern-name').textContent()).trim().length).toBeGreaterThan(0);
        }
      });

      test('ST-06 the categories: a name column with the 72 px board floor, a 6 px track with a filled bar that follows the data, a 28 px count, in the category colours', async ({ page }) => {
        await openStats(page, { palette, renderer });
        const rows = page.locator('#doctor-category-breakdown .category-bar');
        await expect(rows).toHaveCount(4);
        const fills = page.locator('#doctor-category-breakdown .bar-fill');
        const tokens = { memory: '--doctor-category-memory', workflow: '--doctor-category-workflow', model_loading: '--doctor-category-model', framework: '--doctor-category-framework' };
        const ids = ['memory', 'workflow', 'model_loading', 'framework'];
        for (let index = 0; index < 4; index += 1) {
          const fill = fills.nth(index);
          const track = fill.locator('xpath=..');
          const geometry = await fill.evaluate((el) => ({
            width: el.getBoundingClientRect().width, track: el.parentElement.getBoundingClientRect().width,
            trackHeight: el.parentElement.getBoundingClientRect().height, value: Number(el.dataset.value), background: getComputedStyle(el).backgroundColor,
          }));
          near(geometry.trackHeight, 6, 0.5);
          const expected = STATS.statistics.category_breakdown[ids[index]] / STATS.statistics.total_errors * 100;
          near(geometry.value, expected, 1);
          near(geometry.width / geometry.track * 100, geometry.value, 1.5);
          expect(geometry.background, ids[index]).toBe(await expectedValue(page, '#doctor-tab-stats', 'background-color', `var(${tokens[ids[index]]})`));
          expect(await track.evaluate((el) => getComputedStyle(el).borderTopLeftRadius)).toBe('3px');
        }
        // The board's 72 px is the floor of the name column; the column grows to the longest name (en: "Model Loading") and is
        // one shared width for every row. The exact 72 px of the board is pinned below, in zh_TW, where every name fits it.
        const widths = await page.locator('#doctor-category-breakdown .category-bar .bar-label').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().width));
        expect(Math.min(...widths), 'the name column keeps the board floor').toBeGreaterThanOrEqual(71.5);
        expect(Math.max(...widths) - Math.min(...widths), 'one shared name column').toBeLessThanOrEqual(0.5);
      });

      test('ST-06 in zh_TW (the language of the board) the category name column is exactly the board 72 px', async ({ page }) => {
        await openStats(page, { palette, renderer, lang: 'zh_TW' });
        await expect(page.locator('#doctor-category-breakdown .category-bar')).toHaveCount(4);
        const first = await rectOf(page, '#doctor-category-breakdown .category-bar .bar-label');
        near(first.width, 72, 0.5);
      });

      test('ST-08 ST-09 ST-10 ST-11 the trust and health, telemetry, feedback and reset rows use the primitives', async ({ page }) => {
        await openStats(page, { palette, renderer });
        for (const selector of ['#doctor-trust-health-refresh-btn', '#doctor-telemetry-view-btn', '#doctor-telemetry-export-btn', '#doctor-telemetry-clear-btn', '#doctor-stats-reset-btn']) {
          await expect(page.locator(selector), selector).toHaveClass(/\bdoctor-btn\b/);
        }
        await expect(page.locator('#doctor-telemetry-clear-btn')).toHaveClass(/doctor-btn--danger/);
        await expect(page.locator('#doctor-stats-reset-btn')).toHaveClass(/doctor-btn--danger/);
        await expect(page.locator('#doctor-stats-reset-btn')).toHaveAttribute('data-action', 'reset');
        // The telemetry buttons read view, export, clear; they are equal columns (3 x 1fr, 8 px gaps).
        const view = await rectOf(page, '#doctor-telemetry-view-btn');
        const exportBtn = await rectOf(page, '#doctor-telemetry-export-btn');
        const clear = await rectOf(page, '#doctor-telemetry-clear-btn');
        expect(view.left).toBeLessThan(exportBtn.left);
        expect(exportBtn.left).toBeLessThan(clear.left);
        near(view.width, exportBtn.width, 0.5);
        near(exportBtn.width, clear.width, 0.5);
        near(exportBtn.left - view.right, 8, 0.5);
        // ST-09 the switch is the primitive, off by default, and a click turns it on and tells the backend.
        const toggle = page.locator('#doctor-telemetry-panel [role="switch"]');
        await expect(toggle).toHaveCount(1);
        await expect(toggle).toHaveClass(/\bdoctor-switch\b/);
        await expect(toggle).toHaveAttribute('aria-checked', 'false');
        // ST-10 the feedback disclosure is native and closed.
        expect(await page.locator('#doctor-feedback-panel').evaluate((el) => el.tagName.toLowerCase())).toBe('details');
        await expect(page.locator('#doctor-feedback-panel')).toHaveClass(/\bdoctor-disclosure\b/);
        expect(await page.locator('#doctor-feedback-panel').evaluate((el) => el.open)).toBe(false);
        // ST-11 the reset row is the last block, a warning meta beside one danger button.
        expect((await blocks(page)).pop().id).toBe('doctor-stats-reset-row');
      });

      test('ST-09 the switch toggles by pointer and by keyboard and reports the state to the backend', async ({ page }) => {
        const state = await openStats(page, { palette, renderer });
        const toggle = page.locator('#doctor-telemetry-panel [role="switch"]');
        await toggle.click();
        await expect(toggle).toHaveAttribute('aria-checked', 'true');
        expect(state.calls).toContain('POST /doctor/telemetry/toggle');
        await toggle.focus();
        await page.keyboard.press('Space');
        await expect(toggle).toHaveAttribute('aria-checked', 'false');
        expect(state.calls.filter((call) => call === 'POST /doctor/telemetry/toggle').length).toBe(2);
      });

      test('no emoji or removed glyph in the column: text, titles, labels and button content, loaded and expanded states', async ({ page }) => {
        await openStats(page, { palette, renderer });
        expect(await findForbiddenGlyphs(page, '#doctor-tab-stats'), 'loaded').toEqual([]);
        await expandAll(page, renderer);
        expect(await findForbiddenGlyphs(page, '#doctor-tab-stats'), 'expanded').toEqual([]);
        // Every icon-only control has an accessible name.
        const nameless = await page.evaluate(() => [...document.querySelectorAll('#doctor-tab-stats button, #doctor-tab-stats [role="switch"]')]
          .filter((el) => !(el.getAttribute('aria-label') || el.textContent.trim() || el.getAttribute('title')))
          .map((el) => `${el.tagName.toLowerCase()}#${el.id}`));
        expect(nameless).toEqual([]);
      });

      test('G-5 no inline style in the tab except the single --doctor-value custom property of a bar or segment', async ({ page }) => {
        await openStats(page, { palette, renderer });
        expect(await inlineStyleOffenders(page, '#doctor-tab-stats'), 'loaded').toEqual([]);
        await expandAll(page, renderer);
        expect(await inlineStyleOffenders(page, '#doctor-tab-stats'), 'expanded').toEqual([]);
      });

      test('the feedback form and the preview use the field face (board: white in light, #101114 in dark)', async ({ page }) => {
        await openStats(page, { palette, renderer });
        await expandAll(page, renderer);
        const expected = theme === 'light' ? 'rgb(255, 255, 255)' : 'rgb(16, 17, 20)';
        for (const selector of ['#doctor-feedback-suggestion', '#doctor-feedback-pattern-id', '#doctor-feedback-preview-output']) {
          if (selector === '#doctor-feedback-preview-output') {
            await page.fill('#doctor-feedback-suggestion', 'Test suggestion');
            await page.click('#doctor-feedback-preview-btn');
            await expect(page.locator(selector)).not.toBeEmpty();
          }
          expect(await page.locator(selector).first().evaluate((el) => getComputedStyle(el).backgroundColor), selector).toBe(expected);
        }
      });

      test('the focus ring of every stats control is drawn inside the clipped pane', async ({ page }) => {
        await openStats(page, { palette, renderer });
        await expandAll(page, renderer);
        const controls = ['#doctor-stats-header [data-action="refresh"]', '#doctor-trust-health-refresh-btn', '#doctor-telemetry-panel [role="switch"]',
          '#doctor-telemetry-view-btn', '#doctor-telemetry-export-btn', '#doctor-telemetry-clear-btn', '#doctor-feedback-panel > summary', '#doctor-stats-reset-btn'];
        for (const selector of controls) {
          const report = await ringReport(page, page.locator(selector).first(), '#doctor-tab-stats');
          expect(report.focusVisible, `${selector} shows a keyboard focus ring`).toBe(true);
          expect(report.hasRing, `${selector} has a ring`).toBe(true);
          expect(report.inside.left, `${selector}: clear of the left clip edge`).toBeGreaterThanOrEqual(-0.5);
          expect(report.inside.right, `${selector}: clear of the right clip edge`).toBeGreaterThanOrEqual(-0.5);
        }
      });

      test('DB-edge the header refresh and reset buttons are flush with the column and draw the primitive\'s outer focus ring inside the real clip region (plan section 41)', async ({ page }) => {
        await openStats(page, { palette, renderer });
        await expandAll(page, renderer);
        for (const selector of ['#doctor-stats-header [data-action="refresh"]', '#doctor-stats-reset-btn']) {
          const report = await edgeControlReport(page, page.locator(selector).first(), '#doctor-stats-column');
          expect(report.focusVisible, `${selector} shows a keyboard focus ring`).toBe(true);
          near(report.rightGap, 0, 0.5);
          expect([report.outlineStyle, report.outlineWidth, report.outlineOffset], `${selector}: outer ring, 2px wide at a 1px offset`).toEqual(['solid', '2px', '1px']);
          const focused = (await containmentReport(page, [{ selector, sides: ['left', 'right'] }]))[0];
          expect(focused.margins.left, `${selector} focused: clear of the clip on the left`).toBeGreaterThanOrEqual(-0.01);
          expect(focused.margins.right, `${selector} focused: clear of the clip on the right`).toBeGreaterThanOrEqual(-0.01);
          await page.evaluate(() => document.activeElement?.blur());
          const rest = (await containmentReport(page, [{ selector, sides: ['left', 'right'] }]))[0];
          expect(rest.margins.left, `${selector} at rest: clear of the clip on the left`).toBeGreaterThanOrEqual(-0.01);
          expect(rest.margins.right, `${selector} at rest: clear of the clip on the right`).toBeGreaterThanOrEqual(-0.01);
        }
      });

      test('re-render: a refetch keeps the actions working, the server text, the open disclosure and the typed values; geometry follows the data', async ({ page }) => {
        const state = await openStats(page, { palette, renderer });
        await page.click('#doctor-trust-health-refresh-btn');
        // Wait for the refetched server text itself: the initial hint already satisfies a bare non-blank match.
        await expect(page.locator('#doctor-plugins-output')).toContainText('example.plugin');
        await expect(page.locator('#doctor-health-output')).toContainText(/\S/);
        const healthText = await page.locator('#doctor-health-output').innerText();
        const pluginText = await page.locator('#doctor-plugins-output').innerText();
        expect(pluginText).toContain('example.plugin');
        await page.locator('#doctor-feedback-panel > summary').click();
        await page.fill('#doctor-feedback-suggestion', 'typed before the refetch');
        const refresh = page.locator('#doctor-stats-header [data-action="refresh"]');
        const count = () => state.calls.filter((call) => call === 'GET /doctor/statistics').length;
        const start = count();
        await refresh.click();
        await expect.poll(count).toBe(start + 1);
        await refresh.click(); // the delegated action still fires after the string was re-set
        await expect.poll(count).toBe(start + 2);
        state.stats = STATS_CHANGED;
        await refresh.click();
        await expect(page.locator('#stats-total')).toHaveText('60');
        expect(await page.locator('#doctor-health-output').innerText()).toBe(healthText);
        expect(await page.locator('#doctor-plugins-output').innerText()).toBe(pluginText);
        expect(await page.locator('#doctor-plugins-output').getByText('example.plugin').count()).toBe(1);
        expect(await page.locator('#doctor-feedback-panel').evaluate((el) => el.open)).toBe(true);
        expect(await page.locator('#doctor-feedback-suggestion').inputValue()).toBe('typed before the refetch');
        await waitIdle(page);
        const fills = await page.locator('#doctor-category-breakdown .bar-fill').evaluateAll((els) => els.map((el) => ({
          value: Number(el.dataset.value), ratio: el.getBoundingClientRect().width / el.parentElement.getBoundingClientRect().width * 100,
        })));
        // The bars are sorted by count, descending (calculateCategoryBreakdown): model_loading 30, workflow 12, framework 12, memory 6 of 60.
        expect(fills.map((fill) => Math.round(fill.value))).toEqual([50, 20, 20, 10]);
        for (const fill of fills) near(fill.ratio, fill.value, 1.5);
        expect(await inlineStyleOffenders(page, '#doctor-tab-stats')).toEqual([]);
      });

      test('focus survives a re-set: the refresh button is re-created by its own refetch and the new one has keyboard focus; focus elsewhere or nowhere is not moved', async ({ page }) => {
        const state = await openStats(page, { palette, renderer, advanceableClock: true });
        const refresh = page.locator('#doctor-stats-header [data-action="refresh"]');
        await refresh.focus();
        await page.keyboard.press('Shift+Tab');
        await page.keyboard.press('Tab');
        const old = await refresh.elementHandle();
        const timeBefore = await page.locator('#doctor-stats-updated').innerText();
        const count = () => state.calls.filter((call) => call === 'GET /doctor/statistics').length;
        const start = count();
        state.stats = STATS_CHANGED;
        await page.evaluate(() => window.__advanceClock(120000)); // the last-updated text must differ, so the header string is re-set
        await page.keyboard.press('Enter');
        await expect.poll(count).toBe(start + 1);
        await expect(page.locator('#stats-total')).toHaveText('60');
        await expect(page.locator('#doctor-stats-updated')).not.toHaveText(timeBefore);
        // The string was re-set: the focused node is gone and the new button took the focus (F-P1).
        expect(await old.evaluate((el) => el.isConnected), 'the old refresh button was replaced').toBe(false);
        const fresh = page.locator('#doctor-stats-header [data-action="refresh"]');
        await expect(fresh).toBeFocused();
        expect(await fresh.evaluate((el) => el.matches(':focus-visible'))).toBe(true);
        // Focus on another control (the telemetry switch) is left where it is by a re-set of the header string.
        const toggle = page.locator('#doctor-telemetry-panel [role="switch"]');
        await toggle.focus();
        state.stats = STATS;
        await page.evaluate(() => window.__advanceClock(120000));
        await page.evaluate(() => document.querySelector('#doctor-stats-header [data-action="refresh"]').click());
        await expect(page.locator('#stats-total')).toHaveText('42');
        await expect(toggle).toBeFocused();
        // Focus on nothing: a re-set focuses nothing.
        await page.evaluate(() => document.activeElement && document.activeElement.blur());
        await page.evaluate(() => window.__advanceClock(120000));
        await page.evaluate(() => document.querySelector('#doctor-stats-header [data-action="refresh"]').click());
        await expect.poll(count).toBeGreaterThanOrEqual(start + 3);
        await waitIdle(page);
        expect(await page.evaluate(() => document.activeElement === document.body || document.activeElement === null)).toBe(true);
      });

      test('the reset button is re-created by a language change and the new one has keyboard focus and the new label (the native confirm dismissed)', async ({ page }) => {
        await openStats(page, { palette, renderer });
        page.on('dialog', (dialog) => dialog.dismiss());
        const reset = page.locator('#doctor-stats-reset-btn');
        await reset.focus();
        await page.keyboard.press('Shift+Tab');
        await page.keyboard.press('Tab');
        const old = await reset.elementHandle();
        await page.evaluate(async () => { const doctor = window.app.Doctor; doctor.language = 'ja'; await doctor.loadUIText(); });
        await waitIdle(page);
        const ja = uiTextOf('ja');
        await expect(page.locator('#doctor-stats-reset-btn')).toContainText(ja.stats_reset_btn);
        // The row string changed with the locale: the old node is gone and the new button took the focus (F-P2).
        expect(await old.evaluate((el) => el.isConnected), 'the old reset button was replaced').toBe(false);
        await expect(page.locator('#doctor-stats-reset-btn')).toBeFocused();
        expect(await page.locator('#doctor-stats-reset-btn').evaluate((el) => el.matches(':focus-visible'))).toBe(true);
      });

      test('the pane has no horizontal overflow in en, de, ja and zh_TW (loaded and expanded)', async ({ page }) => {
        for (const lang of ['en', 'de', 'ja', 'zh_TW']) {
          // A fresh load per language: the island takes its text when it mounts.
          await page.unrouteAll({ behavior: 'ignoreErrors' });
          await openStats(page, { palette, renderer, lang });
          await expandAll(page, renderer);
          const overflow = await page.evaluate(() => {
            const pane = document.querySelector('#doctor-tab-stats');
            const clip = pane.getBoundingClientRect();
            const wide = [...pane.querySelectorAll('*')].filter((el) => !el.closest('svg') && el.getBoundingClientRect().width > 0
              && (el.getBoundingClientRect().right > clip.right + 0.5 || el.getBoundingClientRect().left < clip.left - 0.5)).map((el) => `${el.tagName.toLowerCase()}#${el.id}.${el.className}`);
            return { scroll: pane.scrollWidth - pane.clientWidth, wide };
          });
          expect(overflow, lang).toEqual({ scroll: 0, wide: [] });
        }
      });
    });
  }
}

// Island-only rows (D-9): ST-03 the resolution bar, ST-04 the mark-as actions, ST-07 the diagnostics, ST-12 the ack refresh.
for (const [theme, palette] of THEMES) {
  test.describe(`stats tab, ${theme} theme, island only`, () => {
    test('ST-03 the resolution rate: a 6 px stacked bar in three segments with 2 px gaps that follow the data, the percent, and the counts', async ({ page }) => {
      await openStats(page, { palette, renderer: 'island' });
      const bar = page.locator('#doctor-resolution-bar');
      await expect(bar).toHaveAttribute('role', 'img');
      await expect(bar).toHaveAttribute('aria-label', /20.*18.*4/);
      const metrics = await bar.evaluate((el) => {
        const box = el.getBoundingClientRect();
        const segments = [...el.querySelectorAll('[data-segment]')].map((segment) => ({
          name: segment.dataset.segment, width: segment.getBoundingClientRect().width, left: segment.getBoundingClientRect().left, background: getComputedStyle(segment).backgroundColor,
        }));
        return { height: box.height, width: box.width, radius: getComputedStyle(el).borderTopLeftRadius, segments };
      });
      near(metrics.height, 6, 0.5);
      expect(metrics.radius).toBe('3px');
      expect(metrics.segments.map((segment) => segment.name)).toEqual(['resolved', 'unresolved', 'ignored']);
      const usable = metrics.width - 4; // two 2 px gaps
      const total = 42;
      [20, 18, 4].forEach((count, index) => near(metrics.segments[index].width, usable * count / total, 1.5));
      near(metrics.segments[1].left - (metrics.segments[0].left + metrics.segments[0].width), 2, 0.5);
      for (const [index, token] of [[0, '--doctor-status-ok'], [1, '--doctor-status-warn']]) {
        expect(metrics.segments[index].background).toBe(await expectedValue(page, '#doctor-tab-stats', 'background-color', `var(${token})`));
      }
      await expect(page.locator('#doctor-resolution-percent')).toHaveText('48%');
      await expect(page.locator('#stats-resolved-count')).toHaveText('20');
      await expect(page.locator('#stats-unresolved-count')).toHaveText('18');
      await expect(page.locator('#stats-ignored-count')).toHaveText('4');
    });

    test('ST-03 with no data the track is empty and the percent is 0%', async ({ page }) => {
      const empty = { success: true, statistics: { ...STATS.statistics, total_errors: 0, top_patterns: [], category_breakdown: {}, resolution_rate: { resolved: 0, unresolved: 0, ignored: 0 }, trend: { last_24h: 0, last_7d: 0, last_30d: 0 } } };
      await openStats(page, { palette, renderer: 'island', stats: empty, total: '0' });
      await expect(page.locator('#doctor-resolution-percent')).toHaveText('0%');
      near((await rectOf(page, '#doctor-resolution-bar')).height, 6, 0.5);
    });

    test('ST-04 the mark-as actions: three equal buttons with an icon each, ids and handlers kept, the latest-error meta only when there is an error', async ({ page }) => {
      const state = await openStats(page, { palette, renderer: 'island' });
      const rects = [];
      for (const id of ['btn-mark-resolved', 'btn-mark-unresolved', 'btn-mark-ignored']) {
        await expect(page.locator(`#${id}`)).toHaveClass(/\bdoctor-btn\b/);
        expect(await page.locator(`#${id} svg.doctor-icon`).count(), id).toBe(1);
        rects.push(await rectOf(page, `#${id}`));
      }
      near(rects[0].width, rects[1].width, 0.5);
      near(rects[1].width, rects[2].width, 0.5);
      near(rects[1].left - rects[0].right, 8, 0.5);
      near(rects[2].left - rects[1].right, 8, 0.5);
      // Before any error: the latest-error meta is absent and the three actions are disabled (a mark needs an error's timestamp).
      const meta = page.locator('#resolution-actions [data-role="latest-error"]');
      expect(await meta.count()).toBe(0);
      for (const id of ['btn-mark-resolved', 'btn-mark-unresolved', 'btn-mark-ignored']) {
        await expect(page.locator(`#${id}`), id).toBeDisabled();
      }
      // An error without a node: the actions are enabled, the meta shows the time alone (it still says which error they act on)
      // and the click posts the mark.
      await page.evaluate(() => window.app.Doctor.handleNewError({ last_error: 'RuntimeError: seed', error_summary: 'RuntimeError: seed', timestamp: '2026-12-18T17:00:00' }));
      await expect(page.locator('#btn-mark-resolved')).toBeEnabled();
      await expect(meta).toHaveCount(1);
      expect(((await meta.textContent()) || '').trim().length).toBeGreaterThan(0);
      await page.click('#btn-mark-resolved');
      await expect.poll(() => state.calls).toContain('POST /doctor/mark_resolved');
      // An error with a node: the meta names the node.
      await page.evaluate(() => window.app.Doctor.handleNewError({
        last_error: 'RuntimeError: mock', error_summary: 'RuntimeError: mock', timestamp: '2026-12-18T17:19:48', node_context: { node_id: '99', node_name: 'LTXAVTextEncoderLoader' },
      }));
      await expect(page.locator('#resolution-actions [data-role="latest-error"]')).toContainText('LTXAVTextEncoderLoader');
    });

    for (const [score, band] of [[90, 'ok'], [60, 'warn'], [20, 'error']]) {
      test(`ST-07 the health ring at ${score}: 56 px, 6 px stroke, the ${band} colour, an arc of ${score}% of the circle, the number and the count chips`, async ({ page }) => {
        await openStats(page, { palette, renderer: 'island', report: reportOf(score, { critical: 1, warning: 2, info: 3 }) });
        await expect(page.locator('#diagnostics-health-score')).toHaveText(String(score));
        const ring = await page.locator('#doctor-health-ring').evaluate((svg) => {
          const box = svg.getBoundingClientRect();
          const circles = [...svg.querySelectorAll('circle')];
          const arc = circles[circles.length - 1];
          const style = getComputedStyle(arc);
          return {
            width: box.width, height: box.height, count: circles.length, radius: Number(arc.getAttribute('r')), strokeWidth: parseFloat(style.strokeWidth),
            stroke: style.stroke, dash: style.strokeDasharray, role: svg.getAttribute('role'), label: svg.getAttribute('aria-label'),
          };
        });
        near(ring.width, 56, 0.5);
        near(ring.height, 56, 0.5);
        expect(ring.count).toBe(2); // the track and the arc
        expect(ring.strokeWidth).toBe(6);
        expect(ring.role).toBe('img');
        expect(ring.label).toContain(String(score));
        const circumference = 2 * Math.PI * ring.radius;
        near(parseFloat(ring.dash.split(/[ ,]+/)[0]), circumference * score / 100, 1.5);
        expect(ring.stroke).toBe(await expectedValue(page, '#doctor-tab-stats', 'color', `var(--doctor-status-${band})`));
        await expect(page.locator('#diagnostics-critical-count')).toContainText('1');
        await expect(page.locator('#diagnostics-warning-count')).toContainText('2');
        await expect(page.locator('#diagnostics-info-count')).toContainText('3');
        for (const id of ['diagnostics-critical-count', 'diagnostics-warning-count', 'diagnostics-info-count']) {
          await expect(page.locator(`#${id}`), id).toHaveClass(/\bdoctor-chip\b/);
        }
      });
    }

    test('ST-07 an issue is a 44 px row collapsed and a three-button grid expanded; Locate only for a targeted finding; no emoji', async ({ page }) => {
      await openStats(page, { palette, renderer: 'island' });
      const row = page.locator('#doctor-diagnostics-panel .diagnostics-issue').first();
      await expect(row).toHaveAttribute('data-issue-id', 'i-1');
      const toggle = row.locator('[data-action="toggle-issue"]');
      await expect(toggle).toHaveAttribute('aria-expanded', 'false');
      expect((await toggle.evaluate((el) => el.getBoundingClientRect().height))).toBeGreaterThanOrEqual(43.5);
      await toggle.click();
      await expect(toggle).toHaveAttribute('aria-expanded', 'true');
      const buttons = row.locator('[data-action="locate"], [data-action="ack"], [data-action="ignore"]');
      await expect(buttons).toHaveCount(3);
      const widths = await buttons.evaluateAll((els) => els.map((el) => el.getBoundingClientRect().width));
      near(widths[0], widths[1], 0.5);
      near(widths[1], widths[2], 0.5);
      expect(await findForbiddenGlyphs(page, '#doctor-diagnostics-panel')).toEqual([]);
    });

    test('ST-12 acknowledging a finding refetches the merged report: the score and the counts change without a rerun or reload', async ({ page }) => {
      const state = await openStats(page, { palette, renderer: 'island', report: reportOf(82, { critical: 0, warning: 2, info: 1 }) });
      await expect(page.locator('#diagnostics-health-score')).toHaveText('82');
      // The harness answers the ack with success only (the real route does too); the merged report is served by the
      // read-only GET, which returns the new values only after the ack: this mock is opt-in for this test.
      await page.route('**/doctor/health_ack', (route) => {
        state.report = reportOf(90, { critical: 0, warning: 1, info: 1 }, [issue('i-1', 'warning', 'Disconnected Required Input', 'acknowledged')]);
        state.calls.push('POST /doctor/health_ack');
        return route.fulfill(json({ success: true, message: 'ok' }));
      });
      const row = page.locator('#doctor-diagnostics-panel .diagnostics-issue').first();
      await row.locator('[data-action="toggle-issue"]').click();
      const reads = () => state.calls.filter((call) => call === 'GET /doctor/health_report').length;
      const before = reads();
      await row.locator('[data-action="ack"]').click();
      await expect(page.locator('#diagnostics-health-score')).toHaveText('90');
      await expect(page.locator('#diagnostics-warning-count')).toContainText('1');
      expect(reads()).toBeGreaterThan(before);
      expect(state.calls).not.toContain('POST /doctor/health_check');
    });
  });
}

// Round 1 of the acceptance review (V1-V4): the rows that must read and draw as the board does. Pinned in zh_TW (the board's
// language) so the copy is the board's own; the layout is measured in the browser as in the pins above.
const ZH = { updated: '上次更新 ', note: '重置會清除所有錯誤歷史記錄，無法復原。', reset: '重置統計' };
const clockOf = (page, timestamp) => page.evaluate((value) => new Date(value).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }), timestamp);

for (const [theme, palette] of THEMES) {
  for (const renderer of RENDERERS) {
    test.describe(`stats tab review round 1, ${theme} theme, ${renderer}`, () => {
      test('V1 ST-01 and ST-11 copy: 「上次更新 <time>」, the reset note, and 「重置統計」 without an icon', async ({ page }) => {
        await openStats(page, { palette, renderer, lang: 'zh_TW' });
        const updated = ((await page.locator('#doctor-stats-updated').textContent()) || '').trim();
        expect(updated.startsWith(ZH.updated), updated).toBe(true);
        expect(updated.slice(ZH.updated.length), 'the clock is client text: shape only').toMatch(/\d/);
        expect(((await page.locator('#doctor-stats-reset-row p').textContent()) || '').trim()).toBe(ZH.note);
        const button = page.locator('#doctor-stats-reset-btn');
        expect(((await button.textContent()) || '').trim()).toBe(ZH.reset);
        expect(await button.locator('svg').count()).toBe(0);
        await expect(button).toHaveClass(/doctor-btn--danger/);
      });

      test('V4 ST-09 the buffer count and the upload destination are one meta line above the three buttons', async ({ page }) => {
        await openStats(page, { palette, renderer, lang: 'zh_TW' });
        const meta = page.locator('#doctor-telemetry-stats');
        await expect(meta).toHaveText('目前緩衝：12 個事件 · 上傳目的地：無（僅本地）');
        const holders = await page.locator('#doctor-telemetry-panel').evaluate((panel) => [...panel.querySelectorAll('*')]
          .filter((el) => el.textContent.includes('上傳目的地') && ![...el.children].some((child) => child.textContent.includes('上傳目的地')))
          .map((el) => el.id));
        expect(holders, 'the destination text lives in the one meta line only').toEqual(['doctor-telemetry-stats']);
        const line = await rectOf(page, '#doctor-telemetry-stats');
        const buttons = await rectOf(page, '#doctor-telemetry-view-btn');
        expect(line.bottom, 'the meta line is above the button row').toBeLessThanOrEqual(buttons.top);
        expect(await page.locator('#doctor-telemetry-stats > *').count(), 'a text line, not a group of elements').toBe(0);
      });

      test('V3 ST-08 before a refresh only the hint shows; after it the card has the board\'s two rows with the detail text inside them', async ({ page }) => {
        await openStats(page, { palette, renderer, lang: 'zh_TW' });
        const panel = page.locator('#doctor-trust-health-panel');
        await expect(panel).toContainText('取得 /doctor/health 與插件信任報告（僅掃描）。');
        expect(await panel.locator('[data-row]').count(), 'no rows before the first refresh').toBe(0);
        await page.click('#doctor-trust-health-refresh-btn');
        await expect(page.locator('#doctor-plugins-output')).toContainText('example.plugin');
        await expect(panel.locator('[data-row]')).toHaveCount(2);
        const health = panel.locator('[data-row="health"]');
        const plugins = panel.locator('[data-row="plugins"]');
        for (const row of [health, plugins]) {
          await expect(row).toHaveClass(/\bdoctor-row\b/);
          expect((await row.evaluate((el) => el.getBoundingClientRect().height))).toBeGreaterThanOrEqual(43.5);
        }
        expect(await plugins.evaluate((el) => getComputedStyle(el).borderTopWidth), 'a divider between the rows').toBe('1px');
        // Row 1: the label, a status chip (ok tone for pipeline_status=ok, the board's 正常), and the detail text.
        await expect(health.locator('.doctor-stats-label')).toHaveText('健康檢查');
        const chip = health.locator('#doctor-health-status');
        await expect(chip).toHaveClass(/\bdoctor-chip\b/);
        await expect(chip).toHaveClass(/doctor-chip--ok/);
        await expect(chip).toHaveText('正常');
        const rowBox = await rectOf(page, '[data-row="health"]');
        const chipBox = await rectOf(page, '#doctor-health-status');
        near(rowBox.right, chipBox.right, 1);
        const output = health.locator('#doctor-health-output');
        for (const text of ['pipeline_status=ok', 'ssrf_blocked=1', 'dropped_logs=2']) await expect(output).toContainText(text);
        // Row 2: the label and the plugin report (the list with its chips) inside #doctor-plugins-output.
        await expect(plugins.locator('.doctor-stats-label')).toHaveText('插件信任報告');
        const report = plugins.locator('#doctor-plugins-output');
        await expect(report).toContainText('example.plugin');
        await expect(report.locator('.doctor-chip', { hasText: 'untrusted' })).toHaveCount(1);
      });

      test('V3 ST-08 with no plugin the second row says 「找不到插件。」', async ({ page }) => {
        await openStats(page, { palette, renderer, lang: 'zh_TW' });
        await page.route('**/doctor/plugins', (route) => route.fulfill(json({
          success: true, plugins: { config: { enabled: false, allowlist_count: 0, signature_required: false }, trust_counts: {}, plugins: [] },
        })));
        await page.click('#doctor-trust-health-refresh-btn');
        await expect(page.locator('#doctor-trust-health-panel [data-row="plugins"]')).toHaveCount(1);
        await expect(page.locator('#doctor-trust-health-panel [data-row="plugins"] #doctor-plugins-output')).toContainText('找不到插件。');
      });

      // Round 2 (V5, V6). The hint is the board's meta line under the card header, visible with the rows; the health detail and the
      // hint take the meta type in the tertiary colour like the plugin detail lines. Tertiary text values are the F20 tokens.
      const TERTIARY = theme === 'light' ? 'rgb(107, 111, 122)' : 'rgb(154, 158, 169)';
      const HINT = '取得 /doctor/health 與插件信任報告（僅掃描）。';
      const hintHolders = (page) => page.locator('#doctor-trust-health-panel').evaluate((panel, hint) => [...panel.querySelectorAll('*')]
        .filter((el) => el.textContent.includes(hint) && ![...el.children].some((child) => child.textContent.includes(hint)))
        .map((el) => ({ id: el.id, inRow: !!el.closest('[data-row]') })), HINT);
      const metaOf = (locator) => locator.evaluate((el) => {
        const style = getComputedStyle(el);
        return { size: style.fontSize, line: style.lineHeight, weight: style.fontWeight, color: style.color };
      });

      test('V5 ST-08 the hint stays visible after the refresh as the one meta line between the header and the rows', async ({ page }) => {
        await openStats(page, { palette, renderer, lang: 'zh_TW' });
        const before = await hintHolders(page);
        expect(before, 'before the refresh: one hint, inside the health output (F-P9)').toEqual([{ id: 'doctor-health-output', inRow: false }]);
        await page.click('#doctor-trust-health-refresh-btn');
        await expect(page.locator('#doctor-plugins-output')).toContainText('example.plugin');
        const after = await hintHolders(page);
        expect(after.length, 'one hint at any time').toBe(1);
        expect(after[0].inRow, 'the hint is not part of a row').toBe(false);
        expect(after[0].id, 'the health output in the row no longer carries the hint').not.toBe('doctor-health-output');
        const title = await rectOf(page, '#doctor-trust-health-panel .doctor-stats-card-title');
        const refresh = await rectOf(page, '#doctor-trust-health-refresh-btn');
        const hint = await page.locator('#doctor-trust-health-panel').evaluate((panel, text) => {
          const el = [...panel.querySelectorAll('*')].find((node) => node.textContent.includes(text) && ![...node.children].some((child) => child.textContent.includes(text)));
          const box = el.getBoundingClientRect();
          return { top: box.top, bottom: box.bottom };
        }, HINT);
        const firstRow = await rectOf(page, '#doctor-trust-health-panel [data-row="health"]');
        expect(hint.top, 'below the card header').toBeGreaterThanOrEqual(Math.max(title.bottom, refresh.bottom) - 1);
        expect(hint.bottom, 'above the first row').toBeLessThanOrEqual(firstRow.top + 1);
      });

      test('V6 ST-08 the hint and the health detail are meta text in the tertiary colour, like the plugin detail lines', async ({ page }) => {
        await openStats(page, { palette, renderer, lang: 'zh_TW' });
        const expected = { size: '11px', line: '14px', weight: '400', color: TERTIARY };
        expect(await metaOf(page.locator('#doctor-health-output')), 'the hint before the refresh').toEqual(expected);
        await page.click('#doctor-trust-health-refresh-btn');
        await expect(page.locator('#doctor-plugins-output')).toContainText('example.plugin');
        expect(await metaOf(page.locator('#doctor-health-output')), 'the health detail line').toEqual(expected);
        expect(await metaOf(page.locator('#doctor-plugins-output .doctor-stats-hint').first()), 'the plugin detail line (the reference)').toEqual(expected);
        const hint = page.locator('#doctor-trust-health-panel').locator(`xpath=.//*[contains(text(), "${HINT}")]`);
        expect(await metaOf(hint.first()), 'the hint after the refresh').toEqual(expected);
        const label = await page.locator('#doctor-trust-health-panel [data-row="health"] .doctor-stats-label').evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
        const detail = await page.locator('#doctor-health-output').evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
        expect(detail, 'the detail never outweighs its row label').toBeLessThan(label);
      });

      // Round 3 (V7): the hint-to-rows distance is the card gap in both renderers (the fallback keeps them in one slot, the island
      // makes them card children), and the card before the refresh is still head + gap + hint inside its padding.
      test('V7 ST-08 the hint-to-rows gap is the card gap in both renderers; the pre-refresh card is its head, one gap and the hint', async ({ page }) => {
        await openStats(page, { palette, renderer, lang: 'zh_TW' });
        const measure = () => page.locator('#doctor-trust-health-panel').evaluate((card) => {
          const style = getComputedStyle(card);
          const px = (value) => parseFloat(value);
          const hint = [...card.querySelectorAll('*')].find((el) => el.textContent.includes('取得 /doctor/health') && ![...el.children].some((child) => child.textContent.includes('取得 /doctor/health')));
          const rows = card.querySelector('.doctor-stats-trust-rows');
          return {
            gap: px(style.rowGap), padding: px(style.paddingTop) + px(style.paddingBottom), height: card.getBoundingClientRect().height,
            head: card.querySelector('.doctor-stats-card-head').getBoundingClientRect().height,
            hintTop: hint.getBoundingClientRect().top, hintBottom: hint.getBoundingClientRect().bottom, hintHeight: hint.getBoundingClientRect().height,
            rowsTop: rows ? rows.getBoundingClientRect().top : null,
          };
        });
        const before = await measure();
        near(before.height, before.padding + before.head + before.gap + before.hintHeight, 1);
        await page.click('#doctor-trust-health-refresh-btn');
        await expect(page.locator('#doctor-plugins-output')).toContainText('example.plugin');
        const after = await measure();
        near(after.rowsTop - after.hintBottom, after.gap, 0.5);
      });
    });
  }

  test.describe(`stats tab review round 1, ${theme} theme, island only`, () => {
    test('V1 ST-04 the latest-error meta reads 「最近的錯誤：<name> · 節點 #<id>」 inline after the label; without a node it keeps the time', async ({ page }) => {
      await openStats(page, { palette, renderer: 'island', lang: 'zh_TW' });
      const meta = page.locator('#resolution-actions [data-role="latest-error"]');
      await page.evaluate(() => window.app.Doctor.handleNewError({ last_error: 'RuntimeError: seed', error_summary: 'RuntimeError: seed', timestamp: '2026-12-18T17:00:00' }));
      await expect(meta).toHaveCount(1);
      const clock = await clockOf(page, '2026-12-18T17:00:00');
      await expect(meta).toHaveText(`最近的錯誤：${clock}`);
      await page.evaluate(() => window.app.Doctor.handleNewError({
        last_error: 'RuntimeError: mock', error_summary: 'RuntimeError: mock', timestamp: '2026-12-18T17:19:48', node_context: { node_id: '99', node_name: 'LTXAVTextEncoderLoader' },
      }));
      await expect(meta).toHaveText('最近的錯誤：LTXAVTextEncoderLoader · 節點 #99');
      const label = await rectOf(page, '#resolution-actions .doctor-stats-mark__head .doctor-stats-label');
      const text = await rectOf(page, '#resolution-actions [data-role="latest-error"]');
      expect(text.left - label.right, 'inline right after the label, left-aligned').toBeGreaterThanOrEqual(0);
      expect(text.left - label.right, 'inline right after the label, left-aligned').toBeLessThanOrEqual(16);
    });

    test('V2 ST-07 the score box: a nested box holds the ring, 「健康度 N / 100」 and the chips; 「上次執行 <time>」 sits beside the card title', async ({ page }) => {
      await openStats(page, { palette, renderer: 'island', lang: 'zh_TW', report: reportOf(82) });
      const box = page.locator('#doctor-diagnostics-panel .doctor-nested:has(> #doctor-health-ring)');
      await expect(box, 'the ring is a direct child of one nested score box').toHaveCount(1);
      await expect(box).toContainText('健康度 82 / 100');
      for (const id of ['diagnostics-critical-count', 'diagnostics-warning-count', 'diagnostics-info-count']) {
        await expect(box.locator(`#${id}`), id).toHaveCount(1);
      }
      expect(await box.evaluate((el) => getComputedStyle(el).paddingTop + ' ' + getComputedStyle(el).paddingLeft)).toBe('12px 12px');
      expect(await styleOf(page, '#doctor-diagnostics-panel .doctor-nested:has(> #doctor-health-ring)', ['background-color']))
        .toEqual(await styleOf(page, '.doctor-nested:has(> #stats-total)', ['background-color']));
      // The meta is in the card head, between the title and the Run button, and reads the clock the way ST-01 does.
      const clock = await clockOf(page, Date.UTC(2026, 11, 18, 9, 21));
      const meta = page.locator('#doctor-diagnostics-panel .doctor-stats-card-head [data-role="last-run"]');
      await expect(meta).toHaveText(`上次執行 ${clock}`);
      const title = await rectOf(page, '#doctor-diagnostics-panel .doctor-stats-card-head .doctor-stats-card-title');
      const run = await rectOf(page, '#doctor-run-diagnostics-btn');
      const last = await rectOf(page, '#doctor-diagnostics-panel [data-role="last-run"]');
      expect(last.left).toBeGreaterThanOrEqual(title.right);
      expect(last.right).toBeLessThanOrEqual(run.left);
      near((last.top + last.bottom) / 2, (title.top + title.bottom) / 2, 8);
      // No issue-count line (問題 (N)), no duration.
      const panelText = (await page.locator('#doctor-diagnostics-panel').innerText());
      expect(panelText).not.toMatch(/問題\s*\(\d+\)/);
      expect(panelText).not.toMatch(/\d+ms/);
    });

    test('V2 ST-07 the en wording: 「Last run <time>」 and 「Health N / 100」, and no Issues (N) line', async ({ page }) => {
      await openStats(page, { palette, renderer: 'island', lang: 'en', report: reportOf(82) });
      const clock = await clockOf(page, Date.UTC(2026, 11, 18, 9, 21));
      await expect(page.locator('#doctor-diagnostics-panel [data-role="last-run"]')).toHaveText(`Last run ${clock}`);
      await expect(page.locator('#doctor-diagnostics-panel .doctor-nested:has(> #doctor-health-ring)')).toContainText('Health 82 / 100');
      expect(await page.locator('#doctor-diagnostics-panel').innerText()).not.toMatch(/Issues\s*\(\d+\)/);
    });
  });
}

// PF23-1: the vanilla fallback relabels the totals on a language change through `doctorUI.updateStatisticsPanel`. This is the
// pin that must be GREEN at the base and stay GREEN after the markup moves: it finds the label as the sibling of the value.
for (const [theme, palette] of THEMES) {
  test(`PF23-1 the vanilla totals are relabelled when the language changes, ${theme} theme`, async ({ page }) => {
    await openStats(page, { palette, renderer: 'vanilla', needColumn: false });
    const labelOf = (id) => page.locator(`#${id}`).evaluate((el) => el.parentElement.textContent.replace(el.textContent, '').trim());
    const before = [await labelOf('stats-total'), await labelOf('stats-24h')];
    await page.evaluate(async () => { const doctor = window.app.Doctor; doctor.language = 'ja'; await doctor.loadUIText(); });
    const ja = uiTextOf('ja');
    await expect.poll(() => labelOf('stats-total')).toContain(ja.stats_total_errors);
    await expect.poll(() => labelOf('stats-24h')).toContain(ja.stats_last_24h);
    expect(before[0]).not.toContain(ja.stats_total_errors);
  });
}
