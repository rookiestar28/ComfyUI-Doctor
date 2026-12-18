/**
 * R84: Doctor behind a reverse proxy that serves ComfyUI under a sub-path.
 *
 * A spec-owned copy of the e2e server models the real host layout under `/comfy/`:
 *   - Doctor's web directory at   /comfy/extensions/ComfyUI-Doctor/   (the host imports extensions there)
 *   - the host shims only at      /comfy/scripts/app.js and /comfy/scripts/api.js
 *   - the backend only at         /comfy/api/doctor/* and /comfy/api/debugger/*
 * and answers 404 to everything outside the prefix (root /scripts, /doctor, /debugger, /extensions).
 * The default harness serves the extension one level too shallow and answers every root path, which is
 * why neither failure below could be seen before.
 *
 * T1  Doctor mounts, and every backend call goes to /comfy/api/... and succeeds.
 * T3  A user Stop (AbortSignal) still ends a request that goes through the host `fetchApi`.
 * T4  The host's response-headers timeout does not abort routes that answer only when slow work ends.
 */

import { test as base, expect } from '@playwright/test';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { waitForDoctorReady } from '../utils/helpers.js';

const PREFIX = '/comfy';
const EXTENSION = 'ComfyUI-Doctor';
const SERVER_START_TIMEOUT_MS = 15000;

// Routes the e2e server answers itself; everything else under /comfy/api is answered by this spec.
const SERVER_ANSWERED = [
  /^\/doctor\/telemetry\//,
  /^\/doctor\/health_report$/,
  /^\/doctor\/provider_defaults$/,
  /^\/doctor\/ui_text$/,
  /^\/doctor\/statistics$/,
  /^\/debugger\/last_analysis$/,
  /^\/debugger\/set_language$/,
];

function startSubPathServer() {
  // IMPORTANT (R84): the sub-path mode variable belongs to this spec's own server process only. The default
  // server started by playwright.config.js must never see it, or every other spec would lose its root URLs.
  if (process.env.DOCTOR_E2E_BASE_PATH !== undefined) {
    throw new Error('DOCTOR_E2E_BASE_PATH must not be set in the test runner environment');
  }
  const child = spawn(process.execPath, [path.resolve(process.cwd(), 'scripts/e2e-server.mjs')], {
    cwd: process.cwd(),
    env: { ...process.env, DOCTOR_E2E_BASE_PATH: PREFIX, PW_WEB_SERVER_PORT: '0' },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  const ready = new Promise((resolve, reject) => {
    let log = '';
    const timer = setTimeout(() => reject(new Error(`sub-path server did not start: ${log}`)), SERVER_START_TIMEOUT_MS);
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => {
      log += chunk;
      const match = log.match(/at (http:\/\/127\.0\.0\.1:\d+)\/comfy/);
      if (match) {
        clearTimeout(timer);
        resolve(match[1]);
      }
    });
    child.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`sub-path server exited early (${code}): ${log}`));
    });
  });
  return { child, ready };
}

async function stopServer(child) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise((resolve) => child.once('exit', resolve));
  child.kill();
  await exited;
}

const test = base.extend({
  subPathOrigin: [async ({}, use) => {
    const { child, ready } = startSubPathServer();
    try {
      await use(await ready);
    } finally {
      await stopServer(child);
    }
  }, { scope: 'worker' }],
});

const CANNED = {
  '/doctor/health_check': { success: true, report: { report_id: 'r84', timestamp: 1, health_score: 100, duration_ms: 1, issues: [], partial: false, incomplete_checks: [] } },
  '/doctor/health': { success: true, health: { status: 'ok' } },
  '/doctor/plugins': { success: true, plugins: [] },
  '/doctor/secrets/status': { success: true, providers: {} },
  '/doctor/secrets': { success: true },
  '/doctor/mark_resolved': { success: true },
  '/doctor/statistics/reset': { success: true },
  '/doctor/feedback/preview': { success: true },
  '/doctor/feedback/submit': { success: true },
  '/doctor/health_ack': { success: true },
  '/doctor/analyze': { success: true, analysis: 'ok' },
  '/doctor/list_models': { success: true, models: [] },
};

function sseBody(events) {
  return events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join('');
}

/**
 * Serves the host shims by exact URL (never a glob: a glob matches at any depth and hides the wrong
 * import depth) and answers the backend routes the e2e server does not.
 */
async function mountHost(page, origin, { slowRoutes = {} } = {}) {
  const seen = [];
  page.on('request', (request) => seen.push({ url: new URL(request.url()), method: request.method() }));
  const statuses = [];
  page.on('response', (response) => statuses.push({ url: new URL(response.url()), status: response.status() }));

  await page.route(`${origin}${PREFIX}/scripts/app.js`, (route) => route.fulfill({
    status: 200, contentType: 'application/javascript', body: 'export const app = window.app;',
  }));
  await page.route(`${origin}${PREFIX}/scripts/api.js`, (route) => route.fulfill({
    status: 200, contentType: 'application/javascript', body: 'export const api = window.api;',
  }));
  await page.route(new RegExp(`^${origin.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}${PREFIX}/api/(doctor|debugger)/`), async (route) => {
    const url = new URL(route.request().url());
    const backendPath = url.pathname.slice(`${PREFIX}/api`.length);
    if (SERVER_ANSWERED.some((pattern) => pattern.test(backendPath))) {
      await route.fallback();
      return;
    }
    const delay = slowRoutes[backendPath];
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
    if (backendPath === '/doctor/chat') {
      await route.fulfill({
        status: 200,
        contentType: 'text/event-stream',
        body: sseBody([{ delta: 'ok', done: false }, { delta: '', done: true }]),
      });
      return;
    }
    const canned = CANNED[backendPath] || (backendPath.startsWith('/doctor/secrets/') ? { success: true } : { success: true });
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(canned) });
  });
  return { seen, statuses };
}

function harnessUrl(origin, extra = '') {
  return `${origin}${PREFIX}/tests/e2e/test-harness.html?extensionFolder=${EXTENSION}&apiBase=${PREFIX}${extra}`;
}

function backendRequests(seen) {
  return seen.filter(({ url }) => /\/(doctor|debugger)\//.test(url.pathname) && !url.pathname.includes('/extensions/'));
}

test.describe('Doctor behind a sub-path reverse proxy (R84)', () => {
  test('R84-T1: Doctor mounts under the prefix and every backend call goes to /comfy/api/...', async ({ page, subPathOrigin }) => {
    const { seen, statuses } = await mountHost(page, subPathOrigin);
    await page.goto(harnessUrl(subPathOrigin));

    // Doctor must load at all: a host-module import that climbs outside the prefix fails the whole graph.
    await waitForDoctorReady(page);
    expect(await page.evaluate(() => window.__doctorTestError)).toBeNull();

    // The sidebar itself drives some calls (ui text, provider defaults, last analysis); then the statistics
    // dashboard drives the island's own, and every DoctorAPI call site is exercised through the module the
    // extension loaded.
    await page.click('.doctor-tab-button[data-tab-id="stats"]');
    await expect(page.locator('#doctor-run-diagnostics-btn')).toBeVisible({ timeout: 15000 });
    await page.click('#doctor-run-diagnostics-btn');

    await page.evaluate(async (folder) => {
      const { DoctorAPI } = await import(`/comfy/extensions/${folder}/doctor_api.js`);
      const keyless = 'sentinel-not-a-key';
      await DoctorAPI.getLastAnalysis();
      await DoctorAPI.setLanguage('en');
      await DoctorAPI.analyzeError({ error: 'x' });
      await DoctorAPI.listModels('http://127.0.0.1:11434', '');
      await DoctorAPI.streamChat({ messages: [{ role: 'user', content: 'hi' }] }, () => {}, () => {});
      await DoctorAPI.getStatistics(30);
      await DoctorAPI.getHealth();
      await DoctorAPI.getPluginsReport();
      await DoctorAPI.markResolved('2026-12-18T00:00:00', 'resolved');
      await DoctorAPI.resetStatistics();
      await DoctorAPI.previewCommunityFeedback({});
      await DoctorAPI.submitCommunityFeedback({}, keyless);
      await DoctorAPI.getSecretsStatus(keyless);
      await DoctorAPI.saveSecret('openai', keyless, keyless);
      await DoctorAPI.clearSecret('openai', keyless);
    }, EXTENSION);

    const backend = backendRequests(seen);
    expect(backend.length).toBeGreaterThan(15);
    const outside = backend.filter(({ url }) => !url.pathname.startsWith(`${PREFIX}/api/`)).map(({ url }) => url.pathname);
    expect(outside, 'backend calls that left the prefix').toEqual([]);

    const rootHits = seen
      .filter(({ url }) => /^\/(scripts|doctor|debugger|extensions)\//.test(url.pathname))
      .map(({ url }) => url.pathname);
    expect(rootHits, 'requests to the origin root').toEqual([]);

    const failed = statuses
      .filter(({ url }) => url.pathname.startsWith(`${PREFIX}/api/`))
      .filter(({ status }) => status >= 400)
      .map(({ url, status }) => `${status} ${url.pathname}`);
    expect(failed, 'backend calls that failed').toEqual([]);
  });

  test('R84-T3: a user Stop ends a request that goes through the host fetchApi', async ({ page, subPathOrigin }) => {
    const { seen } = await mountHost(page, subPathOrigin, { slowRoutes: { '/doctor/chat': 4000 } });
    await page.goto(harnessUrl(subPathOrigin));
    await waitForDoctorReady(page);

    const outcome = await page.evaluate(async (folder) => {
      const { DoctorAPI } = await import(`/comfy/extensions/${folder}/doctor_api.js`);
      const controller = new AbortController();
      const started = performance.now();
      const errors = [];
      const run = DoctorAPI.streamChat({ messages: [{ role: 'user', content: 'hi' }] }, () => {}, (error) => errors.push(error.name), controller.signal);
      setTimeout(() => controller.abort(), 250);
      await run;
      return { elapsed: performance.now() - started, errors };
    }, EXTENSION);

    expect(outcome.errors, 'a user Stop is not an error').toEqual([]);
    expect(outcome.elapsed).toBeLessThan(2500);
    const chat = backendRequests(seen).filter(({ url }) => url.pathname.endsWith('/doctor/chat'));
    expect(chat.map(({ url }) => url.pathname)).toEqual([`${PREFIX}/api/doctor/chat`]);
  });

  test('R84-T4: the host headers timeout does not abort routes that answer only when slow work ends', async ({ page, subPathOrigin }) => {
    const slow = 1500;
    const { seen } = await mountHost(page, subPathOrigin, {
      slowRoutes: {
        '/doctor/analyze': slow,
        '/doctor/chat': slow,
        '/doctor/list_models': slow,
        '/doctor/feedback/submit': slow,
      },
    });
    // The mock enforces a shortened host timeout (the host's is 60 s on non-cloud builds).
    await page.goto(harnessUrl(subPathOrigin, '&headersTimeoutMs=600'));
    await waitForDoctorReady(page);

    const results = await page.evaluate(async (folder) => {
      const { DoctorAPI } = await import(`/comfy/extensions/${folder}/doctor_api.js`);
      const errors = [];
      const onError = (error) => errors.push(error.name || String(error));
      const analyze = await DoctorAPI.analyzeError({ error: 'x' });
      const models = await DoctorAPI.listModels('http://127.0.0.1:11434', '');
      const chunks = [];
      await DoctorAPI.streamChat({ messages: [{ role: 'user', content: 'hi' }] }, (chunk) => chunks.push(chunk), onError);
      const feedback = await DoctorAPI.submitCommunityFeedback({}, 'sentinel-not-a-key');
      // Control: the same slow route without the opt-out is aborted by the shortened host timeout.
      let control = 'not aborted';
      try {
        await window.api.fetchApi('/doctor/analyze', { method: 'POST', body: '{}' });
      } catch (error) {
        control = error.name;
      }
      return {
        analyze: analyze?.success, models: models?.success, chunks: chunks.length, feedback: feedback?.success, errors, control,
      };
    }, EXTENSION);

    expect(results.errors).toEqual([]);
    expect(results.analyze).toBe(true);
    expect(results.models).toBe(true);
    expect(results.chunks).toBeGreaterThan(0);
    expect(results.feedback).toBe(true);
    expect(results.control).toBe('TimeoutError');
    for (const route of ['analyze', 'list_models', 'chat', 'feedback/submit']) {
      expect(backendRequests(seen).some(({ url }) => url.pathname === `${PREFIX}/api/doctor/${route}`), route).toBe(true);
    }
  });
});
