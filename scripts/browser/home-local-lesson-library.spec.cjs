const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');

const { BASE_URL, openImportDialog, openFullControls, closeViewerControls } = require('./helpers.cjs');

const CUSTOM_KEY = 'brain-atlas.custom-lessons';
const ATLAS_KEY = 'brain-atlas.atlas-state';
const VISUAL_FIXTURE = fs.readFileSync(
  path.resolve(__dirname, '../../test/fixtures/lessons/visual-field-crossing.md'),
  'utf8',
);

const MOCK_RUNTIME_ESM = `
export function createBrowserLlmRuntime() {
  let status = { state: 'idle', modelId: null, resolvedDevice: 'cpu', loadMs: 1, lastError: null };
  return {
    getStatus: () => status,
    async load() { status = { state: 'ready', modelId: 'qwen3-1.7b', resolvedDevice: 'cpu', loadMs: 1, lastError: null }; return status; },
    async unload() { status = { state: 'idle', modelId: null, resolvedDevice: 'cpu', loadMs: null, lastError: null }; },
    async unloadForContextLoss() { status = { state: 'idle', modelId: null, resolvedDevice: 'cpu', loadMs: null, lastError: null }; },
    async clearCache() { return { ok: true }; },
    abort() {},
    async *chat(messages) {
      const userMsg = Array.isArray(messages) ? (messages[messages.length - 1]?.content || '') : '';
      const sysMsg = Array.isArray(messages) ? (messages[0]?.content || '') : '';
      if (/Plan a short 1 to 3 slide/i.test(sysMsg)) {
        yield {
          delta: JSON.stringify({
            lessonTitle: 'Retina to V1 Pathway',
            slides: [
              { title: 'Retina & Optic Chiasm', viewPrompt: 'Show pathway.anterior', prompt: 'Explain schematic anterior pathway.' },
              { title: 'Primary Visual Cortex (V1)', viewPrompt: 'Show region.v1', prompt: 'Explain V1.' },
            ],
          }),
          done: true,
        };
        return;
      }
      if (/unicorn|absent from Brain Atlas/i.test(userMsg)) {
        yield { delta: 'This fictional term is not in the Brain Atlas catalog.', done: true };
        return;
      }
      yield { delta: 'Grounded atlas explanation based on the current view.', done: true };
    },
  };
}
`;

function monitor(page) {
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));
  return errors;
}

async function blockCloudfront(page) {
  await page.route('https://d1cnhgeb5miioy.cloudfront.net/**', (route) => route.abort());
}

async function mockRuntime(page) {
  const fulfill = (r) => r.fulfill({ status: 200, contentType: 'application/javascript; charset=utf-8', body: MOCK_RUNTIME_ESM });
  await page.route('**/src/llm/runtime.js*', fulfill);
  await page.route('**/assets/runtime-*.js*', fulfill);
}

async function ready(page, query = '', okStates = ['ready']) {
  await page.goto(new URL(query, BASE_URL).href);
  await page.waitForFunction(
    (allowed) => allowed.includes(document.getElementById('app')?.dataset.state),
    okStates,
    { timeout: 30_000 },
  );
}

async function createDraft(page, promptText) {
  await mockRuntime(page);
  await page.locator('#assistant-trigger').click();
  await expect(page.locator('#assistant-drawer')).toBeVisible();
  await page.locator('#assistant-prompt').fill(promptText);
  await page.locator('#assistant-create-draft').click();
  await expect(page.locator('#page-scroll')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('#lesson-status')).toBeVisible();
}

test('lazy-loads assistant/view-commands on first click and handles toggle-cancel', async ({ page }) => {
  const errors = monitor(page);
  await blockCloudfront(page);
  const requests = [];
  page.on('request', (r) => { if (/\/(?:ui\/assistant-panel|llm\/)/i.test(r.url())) requests.push(r.url()); });
  await ready(page);
  expect(requests).toEqual([]);
  await page.locator('#assistant-trigger').click();
  await expect(page.locator('#assistant-drawer')).toBeVisible();
  expect(requests.length).toBeGreaterThan(0);
  await page.keyboard.press('Escape');
  await expect(page.locator('#assistant-drawer')).toBeHidden();
  expect(errors).toEqual([]);
});

test('atomic draft lesson creation auto-saves [DRAFT], preserves Atlas Home, survives reload, and supports Rename/Download/Delete/Full reset', async ({ page }) => {
  test.setTimeout(90_000);
  const errors = monitor(page);
  await blockCloudfront(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await ready(page);

  await openFullControls(page);
  await page.locator('#clip').evaluate((i) => { i.value = '27'; i.dispatchEvent(new Event('input', { bubbles: true })); });
  await closeViewerControls(page);

  await createDraft(page, 'Trace retina to V1');
  await expect(page.locator('#lesson-intro')).toContainText('AI-generated · may contain mistakes · unreviewed');
  const lessonId = new URL(page.url()).searchParams.get('lesson');
  expect(lessonId).toMatch(/^custom-[0-9a-f]{12}$/);

  await page.locator('#lesson-actions-trigger').click();
  await page.locator('#lesson-rename-input').fill('Renamed Study Guide');
  await page.locator('#lesson-rename-save').click();
  await expect(page.locator('#lesson-title')).toHaveText('Renamed Study Guide');
  const dlPromise = page.waitForEvent('download');
  await page.locator('#lesson-actions-download').click();
  expect((await dlPromise).suggestedFilename()).toBe('renamed-study-guide.md');
  await page.locator('#lesson-actions-close').click();

  await page.locator('#mode-atlas-btn').click();
  expect(await page.evaluate(() => window.__lesson.exploreState.snapshot.cutaway.position)).toBe(27);

  // Storage hygiene: zero AI chat/prompt/model keys
  const storageKeys = await page.evaluate(() => Object.keys(localStorage));
  expect(storageKeys.every((k) => [CUSTOM_KEY, ATLAS_KEY, 'brain-atlas.saved-views'].includes(k))).toBe(true);

  await ready(page, `?lesson=${lessonId}`);
  await expect(page.locator('#lesson-title')).toHaveText('Renamed Study Guide');

  await page.locator('#lessons-trigger').click();
  await page.locator('#lessons-full-reset-trigger').click();
  await expect(page.locator('#full-reset-atlas-checkbox')).not.toBeChecked();
  await page.locator('#full-reset-confirm').click();
  await expect(page.locator('#atlas-workspace')).toBeVisible();
  expect(await page.evaluate(() => window.__lesson.exploreState.snapshot.cutaway.position)).toBe(27);
  expect(await page.evaluate((k) => localStorage.getItem(k), CUSTOM_KEY)).toBeNull();
  expect(errors).toEqual([]);
});

test('inline Unlock 3D resets cleanly without altering Atlas Home', async ({ page }) => {
  const errors = monitor(page);
  await blockCloudfront(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await ready(page);
  await openFullControls(page);
  await page.locator('#clip').evaluate((i) => { i.value = '22'; i.dispatchEvent(new Event('input', { bubbles: true })); });
  await closeViewerControls(page);

  await page.locator('#lessons-trigger').click();
  await page.locator('[data-start-lesson="retina-to-v1"]').click();
  await page.locator('#scene-next').click();
  if (await page.locator('#scene-skip').isVisible()) await page.locator('#scene-skip').click();
  const authored = await page.evaluate(() => window.__lesson.presentation.scenes[0].snapshot.cutaway.position);

  await page.locator('#scene-unlock-trigger').click();
  await openFullControls(page);
  await page.locator('#clip').evaluate((i) => { i.value = '60'; i.dispatchEvent(new Event('input', { bubbles: true })); });
  await closeViewerControls(page);
  await page.locator('#scene-unlock-trigger').click();
  expect(await page.evaluate(() => Number(document.getElementById('clip').value))).toBe(authored);

  await page.locator('#lesson-close-btn').click();
  expect(await page.evaluate(() => window.__lesson.exploreState.snapshot.cutaway.position)).toBe(22);
  expect(errors).toEqual([]);
});

test('fresh custom route discloses external image host and quarantine preserves newer schema data', async ({ page }) => {
  const errors = monitor(page);
  await blockCloudfront(page);
  await ready(page);
  await openImportDialog(page);
  await page.locator('#lesson-import-source').fill(VISUAL_FIXTURE);
  await page.locator('#lesson-import-validate').click();
  await page.locator('#lesson-import-open').click();
  const customId = new URL(page.url()).searchParams.get('lesson');

  await ready(page, `?no-webgl=1&lesson=${customId}`, ['fallback']);
  await page.locator('#lessons-trigger').click();
  await expect(page.locator('#custom-lessons')).toContainText('example.org');

  await page.evaluate((k) => {
    localStorage.setItem(k, JSON.stringify({ schemaVersion: 99, lessons: [{ id: 'custom-deadbeefcafe' }] }));
  }, CUSTOM_KEY);
  await ready(page, '?no-webgl=1', ['fallback']);
  await page.locator('#lessons-trigger').click();
  await expect(page.locator('#lesson-drawer')).toContainText(/kept|paused|unreadable/i);
  expect(await page.evaluate((k) => localStorage.getItem(k), CUSTOM_KEY)).toContain('"schemaVersion":99');
  expect(errors).toEqual([]);
});
