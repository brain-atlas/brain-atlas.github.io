const { test, expect } = require('@playwright/test');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const { BASE_URL, openImportDialog } = require('./helpers.cjs');

const REPO_ROOT = path.resolve(__dirname, '../..');
const AI_DISCLOSURE_LABEL = 'AI-generated · may contain mistakes · unreviewed';
const STANDALONE_BIN = [
  process.env.STANDALONE_BIN,
  path.join(REPO_ROOT, 'build', 'brain-atlas'),
  path.join(REPO_ROOT, 'dist', 'standalone', 'brain-atlas'),
].filter(Boolean).find((c) => fs.existsSync(c)) ?? null;

const VISUAL_LESSON_FIXTURE = fs.readFileSync(
  path.join(REPO_ROOT, 'test/fixtures/lessons/visual-field-crossing.md'),
  'utf8',
);
const ONE_BY_ONE_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);

async function attachTelemetry(page) {
  const requests = [], consoleErrors = [], pageErrors = [];
  await page.addInitScript(() => {
    window.__cspViolations = [];
    document.addEventListener('securitypolicyviolation', (e) => {
      window.__cspViolations.push({ violatedDirective: e.violatedDirective, blockedURI: e.blockedURI });
    });
  });
  page.on('request', (r) => requests.push(r.url()));
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
  page.on('pageerror', (e) => pageErrors.push(String(e)));
  return { requests, consoleErrors, pageErrors, getCspViolations: () => page.evaluate(() => window.__cspViolations ?? []) };
}

async function openAtlasReady(page, url = BASE_URL) {
  const resp = await page.goto(url);
  await page.waitForFunction(() => document.getElementById('app')?.dataset.state === 'ready', null, { timeout: 30_000 });
  return resp;
}

function discoverStandaloneWasmRelativePath() {
  const assetsDir = path.join(REPO_ROOT, 'internal', 'site', 'dist', 'standalone-assets');
  if (!fs.existsSync(assetsDir)) return null;
  const wasmFile = fs.readdirSync(assetsDir).filter((n) => n.endsWith('.wasm')).sort()[0];
  return wasmFile ? `standalone-assets/${wasmFile}` : null;
}

function spawnStandaloneBinary(binPath) {
  return new Promise((resolve, reject) => {
    const child = spawn(binPath, ['-no-open', '-addr', '127.0.0.1:0'], { cwd: REPO_ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', settled = false;
    const timer = setTimeout(() => { if (!settled) { settled = true; child.kill('SIGKILL'); reject(new Error(`Timeout: ${stdout}`)); } }, 15_000);
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
      const m = stdout.match(/http:\/\/127\.0\.0\.1:\d+\//);
      if (m && !settled) { settled = true; clearTimeout(timer); resolve({ child, url: m[0] }); }
    });
    child.on('error', (err) => { if (!settled) { settled = true; clearTimeout(timer); reject(err); } });
  });
}

test.describe('T3 Local Browser-LLM Assistant & standalone isolation E2E', () => {
  test('1. Pre-opt-in zero-traffic baseline, deterministic view commands, Undo, and responsive 44px layout', async ({ page }) => {
    const telemetry = await attachTelemetry(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await openAtlasReady(page, BASE_URL);

    expect(telemetry.requests.filter((u) => u.includes('d1cnhgeb5miioy.cloudfront.net'))).toEqual([]);
    expect(telemetry.requests.filter((u) => /wllama|\.wasm|\/llm\/runtime\.js|\/runtime-[^/]+\.js/i.test(u))).toEqual([]);

    await page.locator('#assistant-trigger').click();
    const drawer = page.locator('#assistant-drawer');
    await expect(drawer).toBeVisible();
    expect(await drawer.evaluate((el) => el.matches(':modal'))).toBe(false);
    await expect(page.locator('#assistant-explanation-badge')).toHaveText(AI_DISCLOSURE_LABEL);

    // Deterministic view command works with ZERO model download and zero runtime fetch
    await page.locator('#assistant-prompt').fill('Set cutaway to 40%');
    await page.locator('#assistant-run-view').click();
    await expect(page.locator('#assistant-command-status')).toHaveText('Applied 1 view command.');
    await expect(page.locator('#assistant-undo-view')).toBeVisible();
    await page.locator('#assistant-undo-view').click();
    await expect(page.locator('#assistant-command-status')).toHaveText('Undid last AI view change.');

    // Settings hidden behind gear toggle shows single Apache-2.0 qwen3-1.7b model
    await expect(page.locator('#assistant-settings')).toBeHidden();
    await page.locator('#assistant-settings-toggle').click();
    await expect(page.locator('#assistant-settings')).toBeVisible();
    await expect(drawer).toContainText('Qwen3 1.7B');
    await expect(drawer).toContainText('Apache-2.0');
    await expect(drawer).toContainText('d1cnhgeb5miioy.cloudfront.net');
    expect(telemetry.requests.filter((u) => u.includes('d1cnhgeb5miioy.cloudfront.net'))).toEqual([]);
    expect(telemetry.requests.filter((u) => /wllama|\.wasm|\/llm\/runtime\.js|\/runtime-[^/]+\.js/i.test(u))).toEqual([]);

    const metrics = await page.evaluate(() => ({
      overflow: document.documentElement.scrollWidth - window.innerWidth,
      heights: ['assistant-drawer-close', 'assistant-settings-toggle', 'assistant-load-mirror', 'assistant-run-view', 'assistant-create-draft']
        .map((id) => ({ id, h: document.getElementById(id)?.getBoundingClientRect().height ?? 0 })),
    }));
    expect(metrics.overflow).toBeLessThanOrEqual(0);
    for (const { id, h } of metrics.heights) expect(h, `#${id} height >= 44`).toBeGreaterThanOrEqual(44);

    await page.keyboard.press('Escape');
    await expect(drawer).toBeHidden();
    await expect(page.locator('#assistant-trigger')).toBeFocused();
    expect(await telemetry.getCspViolations()).toEqual([]);
    expect(telemetry.consoleErrors).toEqual([]);
    expect(telemetry.pageErrors).toEqual([]);
  });

  test('2. Built standalone Go binary isolation & external HTTPS <img> coexistence', async ({ page }) => {
    test.skip(!STANDALONE_BIN, 'Standalone binary not found');
    const wasmRel = discoverStandaloneWasmRelativePath();
    expect(wasmRel).toBeTruthy();
    const telemetry = await attachTelemetry(page);
    const { child, url: standaloneUrl } = await spawnStandaloneBinary(STANDALONE_BIN);
    try {
      const rootResp = await openAtlasReady(page, standaloneUrl);
      const h = rootResp.headers();
      expect(h['cross-origin-opener-policy']).toBe('same-origin');
      expect(h['cross-origin-embedder-policy']).toBe('credentialless');
      expect(h['content-security-policy']).toContain("frame-ancestors 'none'");
      expect(await page.evaluate(() => window.crossOriginIsolated)).toBe(true);

      const wasmResp = await page.request.get(new URL(wasmRel, standaloneUrl).href);
      expect(wasmResp.status()).toBe(200);
      expect(wasmResp.headers()['content-type']).toBe('application/wasm');

      const imageUrl = 'https://images.example.test/figure.png';
      await page.route(imageUrl, (r) => r.fulfill({ status: 200, contentType: 'image/png', body: ONE_BY_ONE_PNG }));
      await openImportDialog(page);
      await page.locator('#lesson-import-source').fill(VISUAL_LESSON_FIXTURE.replace('https://example.org/retinotopy.png', imageUrl).replace('visual: atlas', 'visual: retinotopy-diagram'));
      await page.locator('#lesson-import-validate').click();
      await page.locator('#lesson-import-open').click();
      await expect(page.locator('#supplementary-visual')).toHaveAttribute('data-state', 'loaded', { timeout: 15_000 });
      expect(await telemetry.getCspViolations()).toEqual([]);
      expect(telemetry.consoleErrors).toEqual([]);
      expect(telemetry.pageErrors).toEqual([]);
    } finally {
      child.kill('SIGTERM');
    }
  });
});
