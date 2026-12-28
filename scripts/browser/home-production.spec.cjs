const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');

const { BASE_URL, openImportDialog } = require('./helpers.cjs');
const source = fs.readFileSync(path.join(__dirname, '../../test/fixtures/lessons/visual-field-crossing.md'), 'utf8');

test.skip(process.env.PRODUCTION_PREVIEW !== '1', 'production preview only');

async function open(page, route = '', states = ['ready']) {
  await page.goto(new URL(route, BASE_URL).href);
  await page.waitForFunction(expected => expected.includes(document.getElementById('app')?.dataset.state), states);
}

test('production Atlas and checked Lesson share one canvas without debug hooks', async ({ page }) => { // Tests INV-28
  const errors = [];
  page.on('pageerror', error => errors.push(String(error)));
  await open(page);
  await expect(page.locator('#atlas-workspace')).toBeVisible();
  expect(await page.locator('canvas').count()).toBe(1);
  expect(await page.evaluate(() => ({ view: '__view' in window, lesson: '__lesson' in window })))
    .toEqual({ view: false, lesson: false });

  await page.locator('#lessons-trigger').click();
  await page.locator('[data-start-lesson="retina-to-v1"]').click();
  expect(new URL(page.url()).searchParams.get('lesson')).toBe('retina-to-v1');
  await expect(page.locator('#lesson-title')).toBeVisible();
  await page.locator('#mode-atlas-btn').click();
  await expect(page.locator('#active-lesson-pill')).toBeVisible();
  await page.locator('#mode-lesson-btn').click();
  await expect(page.locator('#lesson-title')).toBeVisible();
  await page.locator('#lesson-close-btn').click();
  await expect(page.locator('#active-lesson-pill')).toBeHidden();
  await page.locator('#lessons-trigger').click();
  await expect(page.locator('[data-start-lesson="retina-to-v1"]')).toHaveText('Start');
  expect(await page.locator('canvas').count()).toBe(1);
  expect(errors).toEqual([]);
});

test('production imported lesson auto-saves with opaque ID; storage denial stays memory-only', async ({ page, context }) => { // Tests INV-29
  await open(page);
  await openImportDialog(page);
  await page.locator('#lesson-import-source').fill(source);
  await page.locator('#lesson-import-validate').click();
  await expect(page.locator('#lesson-import-open')).toBeEnabled();
  await page.locator('#lesson-import-open').click();
  const savedId = new URL(page.url()).searchParams.get('lesson');
  expect(savedId).toMatch(/^custom-[0-9a-f]{12}$/);
  expect(await page.evaluate(() => sessionStorage.length)).toBe(0);
  await page.reload();
  await page.waitForFunction(() => document.getElementById('app')?.dataset.state === 'ready');
  // External-image custom lessons return to Atlas on fresh load for host disclosure before opening.
  await expect(page.locator('#atlas-workspace')).toBeVisible();
  await page.locator('#lessons-trigger').click();
  await expect(page.locator('#custom-lessons')).toContainText('example.org');
  await page.locator(`[data-start-custom-lesson="${savedId}"]`).click();
  await expect(page.locator('#lesson-title')).toHaveText('How visual fields cross');
  expect(new URL(page.url()).searchParams.get('lesson')).toBe(savedId);

  const deniedPage = await context.newPage();
  await deniedPage.addInitScript(() => {
    Storage.prototype.setItem = () => { throw new DOMException('Denied', 'SecurityError'); };
  });
  await open(deniedPage);
  await openImportDialog(deniedPage);
  await deniedPage.locator('#lesson-import-source').fill(source);
  await deniedPage.locator('#lesson-import-validate').click();
  await expect(deniedPage.locator('#lesson-import-open')).toBeEnabled();
  await deniedPage.locator('#lesson-import-open').click();
  await expect(deniedPage.locator('#app-status')).toHaveText('Not saved');
  expect(new URL(deniedPage.url()).searchParams.get('lesson')).toBe('local');
  expect(await deniedPage.evaluate(() => sessionStorage.length)).toBe(0);
  await deniedPage.reload();
  await deniedPage.waitForFunction(() => document.getElementById('app')?.dataset.state === 'ready');
  await expect(deniedPage.locator('#atlas-workspace')).toBeVisible();
  await expect(deniedPage.locator('#announcer')).toContainText('not retained');
  expect(new URL(deniedPage.url()).searchParams.has('lesson')).toBe(false);
  await deniedPage.close();
});

test('production no-WebGL Atlas defers Three.js and lazy AI/composer bundles', async ({ page }) => { // Tests INV-31
  const resources = [];
  page.on('request', request => resources.push(request.url()));
  await open(page, '?no-webgl=1', ['fallback']);
  await expect(page.locator('#atlas-workspace')).toBeVisible();
  expect(await page.locator('canvas').count()).toBe(0);
  expect(resources.some(url => /(?:three|assistant-panel|lesson-composer|atlas-grounding|runtime)-[^/]+\.js/i.test(url))).toBe(false);
  await page.locator('#anatomy-browser > summary').click();
  await page.locator('#anatomy-options [data-inspectable-id="landmark.optic-chiasm"]').click();
  await expect(page.locator('#anatomy-inspector')).toContainText('Jeffery 2001');
  await page.locator('#anatomy-inspector-close').click();
  await page.locator('#lessons-trigger').click();
  await page.locator('[data-start-lesson="retina-to-v1"]').click();
  await expect(page.locator('#lesson-title')).toBeVisible();
  expect(resources.some(url => /three-[^/]+\.js/i.test(url))).toBe(false);
});
