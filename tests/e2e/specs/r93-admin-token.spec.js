/**
 * On a server that asks for an admin token, every protected action of the sidebar says so, and works after the
 * token was typed once. The mocked server refuses a protected request without the right header.
 */
import { test, expect } from '@playwright/test';
import { waitForDoctorReady, clearStorage, disablePreact } from '../utils/helpers.js';

const TOKEN = 'r93-synthetic-token';
const REQUIRED = 'This server needs the admin token.';
const REMOTE = 'This server does not allow administration from another computer.';
const HEADER = 'x-doctor-admin-token';
const UNSAVED = 'The status was changed but could not be saved.';
/** Set to a folder to save pictures of a refusal (before and after the change, dark and light). */
const PICTURES = process.env.R93_PICTURES;

const json = (body, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });
const REPORT = {
  report_id: 'r93-report', timestamp: '2026-01-10T00:00:00Z', health_score: 80, counts: { warning: 1 },
  issues: [{ issue_id: 'r93-issue', severity: 'warning', status: 'open', category: 'workflow', title: 'Synthetic issue', summary: 'For the test', evidence: [], recommendation: [] }],
};

// More issues than one screen holds: the notice at the top of the card is then out of view from the last button.
const longReport = (count) => ({
  ...REPORT,
  counts: { warning: count },
  issues: Array.from({ length: count }, (_, index) => ({ ...REPORT.issues[0], issue_id: `r93-issue-${index}`, title: `Synthetic issue ${index}` })),
});

async function open(page, { vanilla = false, refusal = 'unauthorized', palette = '', unsaved = false, issues = 0 } = {}) {
  const server = { calls: [], enabled: true };
  for (const name of ['app', 'api']) {
    await page.route(`**/scripts/${name}.js`, (route) => route.fulfill({
      status: 200, contentType: 'application/javascript', body: `export const ${name} = window.${name};`,
    }));
  }
  const open_ = {
    '/debugger/set_language': () => json({ success: true }),
    '/debugger/last_analysis': () => json({}),
    '/doctor/provider_defaults': () => json({}),
    '/doctor/list_models': () => json({ success: true, models: [] }),
    '/doctor/chat': () => json({ success: true, content: 'ok' }),
    '/doctor/statistics': () => json({
      success: true,
      statistics: {
        total_errors: 0, pattern_frequency: {}, category_breakdown: {}, top_patterns: [],
        resolution_rate: { resolved: 0, unresolved: 0, ignored: 0 }, trend: { last_24h: 0, last_7d: 0, last_30d: 0 },
      },
    }),
    '/doctor/health_report': () => json({ success: true, report: issues ? longReport(issues) : REPORT }),
    '/doctor/feedback/preview': () => json({
      success: true, submission_id: 's', files: {}, warnings: [], github: { ready: true }, preview: { schema_version: '1.0' },
    }),
    '/doctor/telemetry/status': () => json({ success: true, enabled: server.enabled, stats: { count: 3 } }),
  };
  const guarded = {
    '/doctor/statistics/reset': () => json({ success: true }),
    '/doctor/mark_resolved': () => json({ success: true, message: 'Status updated' }),
    '/doctor/health_ack': () => json({ success: true }),
    '/doctor/telemetry/toggle': () => { server.enabled = !server.enabled; return json({ success: true, enabled: server.enabled }); },
    '/doctor/telemetry/clear': () => json({ success: true }),
    '/doctor/secrets/status': () => json({ success: true, providers: {} }),
    '/doctor/secrets': () => json({ success: true }),
    '/doctor/feedback/submit': () => json({ success: true }),
  };
  // Delete names the provider in the path.
  const guardedFor = (name) => guarded[name]
    || (name.startsWith('/doctor/secrets/') ? () => json({ success: true }) : null);
  await page.route(/\/(doctor|debugger)\//, (route) => {
    const request = route.request();
    const name = new URL(request.url()).pathname.replace(/^.*?(\/(doctor|debugger)\/)/, '$1');
    const token = request.headers()[HEADER];
    server.calls.push({ name, token });
    const answer = guardedFor(name);
    if (answer) {
      if (token !== TOKEN) {
        const status = refusal === 'unauthorized' ? 401 : 403;
        return route.fulfill(json({ success: false, error: refusal, message: 'server English' }, status));
      }
      if (unsaved && name === '/doctor/mark_resolved') {
        return route.fulfill(json({ success: false, error: 'status_not_saved', message: UNSAVED }, 500));
      }
      return route.fulfill(answer());
    }
    return open_[name] ? route.fulfill(open_[name]()) : route.fallback();
  });
  page.on('dialog', (dialog) => dialog.accept());
  if (vanilla) await disablePreact(page);
  await page.goto(palette ? `test-harness.html?palette=${palette}` : 'test-harness.html');
  if (!vanilla) await clearStorage(page);
  await page.evaluate(() => { if (window.api) window.api.fetchApi = undefined; });
  await waitForDoctorReady(page);
  return server;
}

const openTab = (page, name) => page.click(`.doctor-tab-button[data-tab-id="${name}"]`);

async function openKeyStore(page) {
  await openTab(page, 'settings');
  const section = page.locator('#doctor-key-store-section');
  if (!(await section.evaluate((element) => element.open))) await section.locator('summary').click();
}

async function typeToken(page) {
  await openKeyStore(page);
  await page.locator('#doctor-keystore-admin').fill(TOKEN);
}

const lastCall = (server, name) => server.calls.filter((call) => call.name === name).at(-1);

const ACTIONS = {
  reset: {
    route: '/doctor/statistics/reset',
    run: (page) => page.click('#doctor-stats-reset-btn'),
    message: (page) => page.locator('body'),
    sentence: (page) => page.locator('#doctor-stats-reset-message'),
  },
  'telemetry switch': {
    route: '/doctor/telemetry/toggle',
    run: (page) => page.click('#doctor-telemetry-panel [role="switch"]'),
    message: (page) => page.locator('#doctor-telemetry-panel'),
    sentence: (page) => page.locator('#doctor-telemetry-panel').getByText(REQUIRED),
  },
  'telemetry clear': {
    route: '/doctor/telemetry/clear',
    run: (page) => page.click('#doctor-telemetry-clear-btn'),
    message: (page) => page.locator('#doctor-telemetry-panel'),
    sentence: (page) => page.locator('#doctor-telemetry-panel').getByText(REQUIRED),
  },
  'mark resolved': {
    route: '/doctor/mark_resolved',
    preactOnly: true,
    run: async (page) => {
      await page.evaluate(() => window.app.Doctor.handleNewError({
        last_error: 'Mock Error', timestamp: '2026-01-08T12:00:00Z', resolution_status: 'unresolved',
      }));
      await openTab(page, 'stats');
      await page.click('#btn-mark-resolved');
    },
    message: (page) => page.locator('#resolution-actions'),
    sentence: (page) => page.locator('#resolution-actions').getByText(REQUIRED),
  },
  'acknowledge issue': {
    route: '/doctor/health_ack',
    preactOnly: true,
    run: async (page) => {
      const issue = page.locator('.diagnostics-issue[data-issue-id="r93-issue"]');
      const acknowledge = issue.locator('[data-action="ack"]');
      if (!(await acknowledge.isVisible())) await issue.locator('[data-action="toggle-issue"]').click();
      await acknowledge.click();
    },
    message: (page) => page.locator('#doctor-diagnostics-panel'),
    sentence: (page) => page.locator('#doctor-diagnostics-panel').getByText(REQUIRED),
  },
};

for (const vanilla of [false, true]) {
  const renderer = vanilla ? 'vanilla' : 'preact';

  test.describe(`admin token (${renderer})`, () => {
    for (const [title, action] of Object.entries(ACTIONS)) {
      if (vanilla && action.preactOnly) continue;
      test(`${title}: refused with the sentence, accepted after the token is typed`, async ({ page }) => {
        const server = await open(page, { vanilla });
        await openTab(page, 'stats');
        await action.run(page);
        await expect(action.message(page)).toContainText(REQUIRED, { useInnerText: true });
        // The column scrolls, and a text check also passes on a sentence below the visible part.
        await expect(action.sentence(page)).toBeInViewport({ ratio: 0.9 });
        await expect(action.message(page)).not.toContainText('server English', { useInnerText: true });
        expect(lastCall(server, action.route).token).toBeUndefined();
        if (title === 'telemetry switch') {
          await expect(page.locator('#doctor-telemetry-panel [role="switch"]')).toHaveAttribute('aria-checked', 'true');
        }

        await typeToken(page);
        await openTab(page, 'stats');
        await action.run(page);
        await expect.poll(() => lastCall(server, action.route).token).toBe(TOKEN);
      });
    }

    test('reset: the success text is in view', async ({ page }) => {
      await open(page, { vanilla });
      await typeToken(page);
      await openTab(page, 'stats');
      await ACTIONS.reset.run(page);
      const message = page.locator('#doctor-stats-reset-message');
      await expect(message).toHaveClass(/doctor-stats-note--ok/);
      await expect(message).toBeInViewport({ ratio: 0.9 });
    });

    // Each of these follows the user's own click: the sentence has to be where the user can see it.
    const refusedInView = async (line) => {
      await expect(line).toContainText(REQUIRED, { useInnerText: true });
      await expect(line).toBeInViewport({ ratio: 0.9 });
    };

    test('feedback submit: the refusal is in view', async ({ page }) => {
      await open(page, { vanilla });
      await openTab(page, 'stats');
      await page.evaluate(() => window.app?.Doctor?.handleNewError?.({
        last_error: 'RuntimeError: mock', error_summary: 'RuntimeError: mock', suggestion: 'Test suggestion',
        timestamp: '2026-02-26T12:00:00Z', node_context: { node_id: '12', node_name: 'KSampler' },
      }));
      await page.locator('#doctor-feedback-panel summary').click();
      await page.fill('#doctor-feedback-suggestion', 'Test suggestion');
      await page.click('#doctor-feedback-preview-btn');
      await page.click('#doctor-feedback-submit-btn');
      await refusedInView(page.locator('#doctor-feedback-status'));
    });

    test('key store save: the refusal is in view', async ({ page }) => {
      await open(page, { vanilla });
      await openKeyStore(page);
      await page.locator('#doctor-keystore-key').fill('fixture-value');
      await page.locator('#doctor-keystore-save-btn').click();
      await refusedInView(page.locator('#doctor-keystore-status'));
    });

    test('key store delete: the refusal is in view', async ({ page }) => {
      await open(page, { vanilla });
      await openKeyStore(page);
      await page.locator('#doctor-keystore-delete-btn').click();
      await refusedInView(page.locator('#doctor-keystore-status'));
    });

    if (!vanilla) {
      test('acknowledge far down the list: the refusal is in view', async ({ page }) => {
        await open(page, { issues: 20 });
        await openTab(page, 'stats');
        const issue = page.locator('.diagnostics-issue').last();
        const acknowledge = issue.locator('[data-action="ack"]');
        if (!(await acknowledge.isVisible())) await issue.locator('[data-action="toggle-issue"]').click();
        await acknowledge.click();
        await refusedInView(page.locator('#doctor-diagnostics-panel').getByText(REQUIRED));
      });
    }

    test('the key store status is read again once the token is typed', async ({ page }) => {
      const server = await open(page, { vanilla });
      await openKeyStore(page);
      const grid = page.locator('#doctor-keystore-providers-grid');
      await expect(grid).toContainText(REQUIRED, { useInnerText: true });

      await page.locator('#doctor-keystore-admin').fill(TOKEN);
      await page.locator('#doctor-keystore-admin').blur();

      await expect(grid).not.toContainText(REQUIRED, { useInnerText: true });
      expect(lastCall(server, '/doctor/secrets/status').token).toBe(TOKEN);
    });

    // Both tabs are drawn once and then only hidden, so each case draws both fields before it types.
    async function drawBothFields(page) {
      await openTab(page, 'stats');
      await page.locator('#doctor-feedback-panel summary').click();
      await openKeyStore(page);
    }

    test('a token typed or cleared in one field shows in the other, both already drawn', async ({ page }) => {
      await open(page, { vanilla });
      await drawBothFields(page);
      const keyStore = page.locator('#doctor-keystore-admin');
      const feedback = page.locator('#doctor-feedback-admin-token');

      await keyStore.fill(TOKEN);
      await openTab(page, 'stats');
      await expect(feedback).toHaveValue(TOKEN);

      await feedback.fill('');
      await openTab(page, 'settings');
      await expect(keyStore).toHaveValue('');
    });

    test('an open key store section reads its status again after the token is typed in the feedback form', async ({ page }) => {
      const server = await open(page, { vanilla });
      await drawBothFields(page);
      const grid = page.locator('#doctor-keystore-providers-grid');
      await expect(grid).toContainText(REQUIRED, { useInnerText: true });

      await openTab(page, 'stats');
      await page.locator('#doctor-feedback-admin-token').fill(TOKEN);
      await page.locator('#doctor-feedback-admin-token').blur();
      await openTab(page, 'settings');

      await expect(page.locator('#doctor-keystore-admin')).toHaveValue(TOKEN);
      await expect(grid).not.toContainText(REQUIRED, { useInnerText: true });
      expect(lastCall(server, '/doctor/secrets/status').token).toBe(TOKEN);
    });

    if (!vanilla) {
      test('a status that was changed but not saved shows the change and says so', async ({ page }) => {
        await open(page, { unsaved: true });
        await typeToken(page);
        await openTab(page, 'stats');
        await ACTIONS['mark resolved'].run(page);
        await expect(page.locator('#resolution-actions')).toContainText(UNSAVED, { useInnerText: true });
        await expect(page.locator('#btn-mark-resolved')).toHaveAttribute('aria-pressed', 'true');
      });
    }

    for (const [theme, palette] of [['dark', 'inline-dark'], ['light', 'inline-light']]) {
      // Takes pictures only; it asserts nothing about the sentences, so it runs before and after the change alike.
      test(`pictures of a refusal (${theme})`, async ({ page }) => {
        test.skip(!PICTURES, 'set R93_PICTURES to a folder');
        const server = await open(page, { vanilla, palette });
        await openTab(page, 'stats');
        for (const [name, action] of [['reset', 'reset'], ['switch', 'telemetry switch']]) {
          await ACTIONS[action].run(page);
          await expect.poll(() => lastCall(server, ACTIONS[action].route)).toBeTruthy();
          await page.waitForTimeout(300);
          await page.screenshot({ path: `${PICTURES}/${renderer}-${theme}-${name}.png`, fullPage: true });
        }
      });
    }

    test('a reload forgets the token', async ({ page }) => {
      await open(page, { vanilla });
      await typeToken(page);
      await page.reload();
      await page.evaluate(() => { if (window.api) window.api.fetchApi = undefined; });
      await waitForDoctorReady(page);
      await openKeyStore(page);
      await expect(page.locator('#doctor-keystore-admin')).toHaveValue('');
    });

    test('a remote refusal has its own sentence', async ({ page }) => {
      await open(page, { vanilla, refusal: 'remote_admin_denied' });
      await openTab(page, 'stats');
      await page.click('#doctor-stats-reset-btn');
      await expect(page.locator('body')).toContainText(REMOTE, { useInnerText: true });
    });

    test('other requests never carry the token', async ({ page }) => {
      const server = await open(page, { vanilla });
      await typeToken(page);
      await openTab(page, 'chat');
      await page.fill('#doctor-input', 'why did this fail?');
      await page.click('#doctor-send-btn');
      await openTab(page, 'stats');
      await expect.poll(() => server.calls.some((call) => call.name === '/doctor/chat')).toBe(true);

      const protectedRoutes = new Set(['/doctor/secrets/status', ...Object.values(ACTIONS).map((action) => action.route)]);
      expect(server.calls.filter((call) => call.token && !protectedRoutes.has(call.name))).toEqual([]);
    });
  });
}
