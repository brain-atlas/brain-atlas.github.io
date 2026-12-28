const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');

const { BASE_URL, monitor, openImportDialog, openViewerControls, openFullControls, closeViewerControls } = require('./helpers.cjs');

async function ready(page, viewport = { width: 1440, height: 900 }, route = '') {
  await page.setViewportSize(viewport);
  await page.goto(new URL(route, BASE_URL).href);
  await page.waitForFunction(() => document.getElementById('app')?.dataset.state === 'ready');
}

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

test('loading feedback stays inside the model box and clears when the Atlas is ready', async ({ page }) => { // Tests INV-7
  const errors = monitor(page);
  const atlasData = deferred();
  const renderer = deferred();
  await page.route('**/data/entities.json', async route => {
    await atlasData.promise;
    await route.continue();
  });
  await page.route('**/src/main.js*', async route => {
    await renderer.promise;
    await route.continue();
  });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(BASE_URL);

  const modelStatus = page.locator('#model-status');
  await expect(modelStatus).toBeVisible();
  await expect(modelStatus).toHaveText('Loading atlas data…');
  await expect(modelStatus).toHaveAttribute('role', 'status');
  await expect(modelStatus).toHaveAttribute('aria-live', 'polite');
  expect(await modelStatus.evaluate(element => document.getElementById('stage').contains(element))).toBe(true);
  await expect(page.locator('#app-status')).toBeHidden();

  atlasData.resolve();
  await expect(modelStatus).toHaveText('Loading 3D anatomy…');
  renderer.resolve();
  await page.waitForFunction(() => document.getElementById('app')?.dataset.state === 'ready');
  await expect(modelStatus).toBeHidden();
  await expect(page.locator('#app-status')).toBeHidden();
  expect(errors).toEqual([]);
});

test('Atlas is the default top-level workspace and reuses the single viewer surface', async ({ page }) => { // Tests INV-25
  const errors = monitor(page);
  await ready(page);

  await expect(page.locator('#atlas-workspace')).toBeVisible();
  await expect(page.locator('#page-scroll')).toBeHidden();
  await expect(page.locator('#atlas-heading')).toHaveText('Explore the human visual system');
  await expect(page.locator('#stage')).toBeVisible();
  await expect(page.locator('#viewer-controls-dialog')).toBeHidden();
  await openViewerControls(page);
  await expect(page.locator('#viewer-console')).toBeVisible();
  await closeViewerControls(page);
  await expect(page.locator('#explore-dialog')).toHaveCount(0);
  expect(await page.locator('canvas').count()).toBe(1);
  expect(await page.evaluate(() => ({
    workspaceMode: window.__lesson.workspaceState.mode,
    stageInAtlas: document.getElementById('atlas-workspace').contains(document.getElementById('atlas-surface')),
    rootScroll: [window.scrollX, window.scrollY],
  }))).toEqual({ workspaceMode: 'atlas', stageInAtlas: true, rootScroll: [0, 0] });
  expect(errors).toEqual([]);
});

test('checked lesson routes and browser history restore Atlas and Lesson', async ({ page }) => { // Tests INV-29
  const errors = monitor(page);
  await ready(page, { width: 1200, height: 800 }, '?lesson=retina-to-v1');

  await expect(page.locator('#page-scroll')).toBeVisible();
  await expect(page.locator('#atlas-workspace')).toBeHidden();
  await expect(page.locator('#mode-atlas-btn')).toBeVisible();
  await expect(page.locator('#mode-lesson-btn')).toHaveAttribute('aria-pressed', 'true');
  expect(new URL(page.url()).searchParams.get('lesson')).toBe('retina-to-v1');

  await page.locator('#mode-atlas-btn').click();
  await expect(page.locator('#atlas-workspace')).toBeVisible();
  await expect(page.locator('#mode-atlas-btn')).toHaveAttribute('aria-pressed', 'true');
  expect(new URL(page.url()).searchParams.has('lesson')).toBe(false);

  await page.goBack();
  await expect(page.locator('#page-scroll')).toBeVisible();
  await expect(page.locator('#lesson-title')).toBeFocused();
  expect(new URL(page.url()).searchParams.get('lesson')).toBe('retina-to-v1');
  expect(await page.evaluate(() => window.__lesson.workspaceState.mode)).toBe('lesson');

  await page.goForward();
  await expect(page.locator('#atlas-workspace')).toBeVisible();
  await expect(page.locator('#active-lesson-pill')).toBeVisible();
  expect(await page.locator('canvas').count()).toBe(1);
  expect(errors).toEqual([]);
});

test('browser Back from Lesson returns to persistent Atlas Home without overwriting it', async ({ page }) => { // Tests INV-29, INV-34
  const errors = monitor(page);
  await ready(page);
  await openFullControls(page);
  await page.locator('#clip').evaluate(input => {
    input.value = '23';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await closeViewerControls(page);
  await page.locator('#lessons-trigger').click();
  await page.locator('[data-start-lesson="retina-to-v1"]').click();
  if (await page.locator('#scene-skip').isVisible()) await page.locator('#scene-skip').click();
  await page.goBack();
  await expect(page.locator('#atlas-workspace')).toBeVisible();
  expect(await page.evaluate(() => ({
    kind: window.__lesson.exploreState.kind,
    cutaway: window.__lesson.exploreState.snapshot.cutaway.position,
  }))).toEqual({ kind: 'global', cutaway: 23 });
  await expect(page.locator('#active-lesson-pill')).toBeVisible();
  expect(errors).toEqual([]);
});

test('inline Unlock 3D stays isolated from persistent Atlas Home', async ({ page }) => { // Tests INV-28
  const errors = monitor(page);
  await ready(page);
  await openFullControls(page);
  await page.locator('#clip').evaluate(input => {
    input.value = '27';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await closeViewerControls(page);
  expect(await page.evaluate(() => window.__lesson.workspaceState.persistentAtlasSnapshot.cutaway.position)).toBe(27);

  await page.locator('#lessons-trigger').click();
  await page.locator('[data-start-lesson="retina-to-v1"]').click();
  await page.locator('#scene-next').click();
  await page.locator('#scene-skip').click();
  await page.waitForTimeout(800);
  const lessonPose = await page.evaluate(() => ({
    index: window.__lesson.navigation.activeIndex,
    camera: window.__view.camera.position.toArray(),
    target: window.__view.controls.target.toArray(),
  }));

  await page.locator('#scene-unlock-trigger').click();
  await expect(page.locator('#scene-unlock-trigger')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#page-scroll')).toBeVisible();
  await openFullControls(page);
  await page.locator('#tissue').evaluate(input => {
    input.value = '48';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await closeViewerControls(page);
  await page.locator('#scene-unlock-trigger').click();
  await expect(page.locator('#scene-unlock-trigger')).toHaveAttribute('aria-pressed', 'false');
  const returnedPose = await page.evaluate(() => ({
    index: window.__lesson.navigation.activeIndex,
    camera: window.__view.camera.position.toArray(),
    target: window.__view.controls.target.toArray(),
  }));
  expect(returnedPose.index).toBe(lessonPose.index);
  expect(returnedPose.camera.map(value => Math.round(value * 1000) / 1000))
    .toEqual(lessonPose.camera.map(value => Math.round(value * 1000) / 1000));
  expect(returnedPose.target.map(value => Math.round(value * 1000) / 1000))
    .toEqual(lessonPose.target.map(value => Math.round(value * 1000) / 1000));

  await page.locator('#mode-atlas-btn').click();
  expect(await page.evaluate(() => ({
    kind: window.__lesson.workspaceState.atlasKind,
    atlasCutaway: window.__lesson.exploreState.snapshot.cutaway.position,
    persistentCutaway: window.__lesson.workspaceState.persistentAtlasSnapshot.cutaway.position,
  }))).toEqual({ kind: 'global', atlasCutaway: 27, persistentCutaway: 27 });
  expect(errors).toEqual([]);
});

test('closing a checked lesson clears the active slot without wiping persistent Atlas Home', async ({ page }) => { // Tests INV-34, FAIL-32
  const errors = monitor(page);
  await ready(page);
  await openFullControls(page);
  await page.locator('#clip').evaluate(input => {
    input.value = '27';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await closeViewerControls(page);
  await page.locator('#lessons-trigger').click();
  await page.locator('[data-start-lesson="retina-to-v1"]').click();
  await page.locator('#scene-next').click();
  await page.locator('#scene-skip').click();
  await page.locator('#lesson-close-btn').click();

  await expect(page.locator('#active-lesson-pill')).toBeHidden();
  await expect(page.locator('#atlas-workspace')).toBeVisible();
  expect(await page.evaluate(() => ({
    mode: window.__lesson.workspaceState.mode,
    kind: window.__lesson.workspaceState.atlasKind,
    token: window.__lesson.workspaceState.lessonToken,
    cutaway: window.__lesson.exploreState.snapshot.cutaway.position,
    historyMode: history.state.mode,
    canvases: document.querySelectorAll('canvas').length,
  }))).toEqual({
    mode: 'atlas',
    kind: 'global',
    token: null,
    cutaway: 27,
    historyMode: 'atlas',
    canvases: 1,
  });
  await page.locator('#lessons-trigger').click();
  await expect(page.locator('[data-start-lesson="retina-to-v1"]')).toHaveText('Start');
  await expect(page.locator('[data-restart-lesson="retina-to-v1"]')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('imported lessons auto-save with opaque custom IDs and survive reload', async ({ page }) => { // Tests INV-29
  const errors = monitor(page);
  const source = fs.readFileSync(path.join(__dirname, '../../test/fixtures/lessons/visual-field-crossing.md'), 'utf8');
  await ready(page);

  await openImportDialog(page);
  await page.locator('#lesson-import-source').fill(source);
  await page.locator('#lesson-import-validate').click();
  await expect(page.locator('#lesson-import-open')).toBeEnabled();
  await page.locator('#lesson-import-open').click();
  await expect(page.locator('#page-scroll')).toBeVisible();
  expect(await page.evaluate(() => window.__lesson.sourceKind)).toBe('custom');
  const lessonParam = new URL(page.url()).searchParams.get('lesson');
  expect(lessonParam).toMatch(/^custom-[0-9a-f]{12}$/);
  expect(lessonParam).not.toMatch(/visual|field|crossing/i);

  await page.goBack();
  await expect(page.locator('#atlas-workspace')).toBeVisible();
  await page.goForward();
  await expect(page.locator('#page-scroll')).toBeVisible();
  expect(await page.evaluate(() => window.__lesson.sourceKind)).toBe('custom');

  await page.reload();
  await page.waitForFunction(() => ['ready', 'fallback'].includes(document.getElementById('app')?.dataset.state));
  // External-image custom lessons return to Atlas on fresh load for host disclosure before Start.
  await expect(page.locator('#atlas-workspace')).toBeVisible();
  await page.locator('#lessons-trigger').click();
  await expect(page.locator('#custom-lessons')).toContainText('example.org');
  expect(errors).toEqual([]);
});

test('unsaved local Exit requires confirmation and stale local history recovers to Atlas', async ({ page }) => { // Tests INV-34, FAIL-32
  const errors = monitor(page);
  await page.addInitScript(() => {
    Storage.prototype.setItem = () => { throw new DOMException('Denied', 'SecurityError'); };
  });
  const source = fs.readFileSync(path.join(__dirname, '../../test/fixtures/lessons/visual-field-crossing.md'), 'utf8');
  await ready(page);
  await openImportDialog(page);
  await page.locator('#lesson-import-source').fill(source);
  await page.locator('#lesson-import-validate').click();
  await page.locator('#lesson-import-open').click();
  await expect(page.locator('#app-status')).toHaveText('Not saved');
  await page.locator('#mode-atlas-btn').click();

  await page.locator('#lesson-close-btn').click();
  const dialog = page.locator('#lesson-exit-dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveAccessibleName('Close unsaved lesson?');
  await expect(dialog).toContainText('could not be auto-saved');
  await expect(page.locator('#lesson-exit-keep')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  expect(await page.evaluate(() => Boolean(window.__lesson.workspaceState.lessonToken))).toBe(true);

  await page.locator('#lesson-close-btn').click();
  await page.locator('#lesson-exit-keep').click();
  expect(await page.evaluate(() => Boolean(window.__lesson.workspaceState.lessonToken))).toBe(true);

  await page.locator('#lesson-close-btn').click();
  await page.goBack();
  await expect(dialog).toBeHidden();
  await expect(page.locator('#page-scroll')).toBeVisible();
  await page.goForward();
  await expect(page.locator('#active-lesson-pill')).toBeVisible();

  await page.locator('#lesson-close-btn').click();
  await page.locator('#lesson-exit-confirm').click();
  await expect(page.locator('#active-lesson-pill')).toBeHidden();
  expect(await page.evaluate(() => window.__lesson.workspaceState.lessonToken)).toBeNull();
  await page.goBack();
  await expect(page.locator('#atlas-workspace')).toBeVisible();
  await expect(page.locator('#announcer')).toContainText('not retained');
  expect(new URL(page.url()).searchParams.has('lesson')).toBe(false);
  expect(await page.locator('canvas').count()).toBe(1);
  expect(errors).toEqual([]);
});

test('the lesson drawer starts and resumes the checked lesson from Atlas', async ({ page }) => { // Tests INV-27
  const errors = monitor(page);
  await ready(page);

  await page.locator('#lessons-trigger').click();
  await expect(page.locator('#lesson-drawer')).toBeVisible();
  await expect(page.locator('[data-lesson-id="retina-to-v1"]')).toContainText('Early Vision: Retina to the Cortical Streams');
  await expect(page.locator('[data-lesson-id="retina-to-v1"]')).not.toContainText('[DRAFT]');
  await page.locator('[data-start-lesson="retina-to-v1"]').click();

  await expect(page.locator('#lesson-drawer')).toBeHidden();
  await expect(page.locator('#page-scroll')).toBeVisible();
  await expect(page.locator('#atlas-workspace')).toBeHidden();
  await expect(page.locator('#mode-lesson-btn')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#lesson-title')).toHaveText('Early Vision: Retina to the Cortical Streams');
  await expect(page.locator('#lesson-status')).toBeHidden();
  expect(await page.locator('canvas').count()).toBe(1);

  await page.locator('#scene-next').click();
  await page.locator('#scene-skip').click();
  await page.waitForTimeout(800);
  await page.evaluate(() => {
    window.__view.camera.position.set(91, 24, -83);
    window.__view.controls.target.set(3, -4, 21);
    window.__view.controls.update();
  });
  const lessonBefore = await page.evaluate(() => ({
    index: window.__lesson.navigation.activeIndex,
    scroll: document.getElementById('page-scroll').scrollTop,
    camera: window.__view.camera.position.toArray(),
    target: window.__view.controls.target.toArray(),
  }));

  await page.locator('#mode-atlas-btn').click();
  await expect(page.locator('#atlas-workspace')).toBeVisible();
  await expect(page.locator('#active-lesson-pill')).toBeVisible();
  expect(await page.evaluate(() => window.__lesson.workspaceState.mode)).toBe('atlas');

  await page.locator('#mode-lesson-btn').click();
  await expect(page.locator('#page-scroll')).toBeVisible();
  await expect(page.locator('#mode-lesson-btn')).toHaveAttribute('aria-pressed', 'true');
  const lessonAfter = await page.evaluate(() => ({
    index: window.__lesson.navigation.activeIndex,
    scroll: document.getElementById('page-scroll').scrollTop,
    camera: window.__view.camera.position.toArray(),
    target: window.__view.controls.target.toArray(),
    tokenScroll: window.__lesson.workspaceState.lessonToken?.scrollTop,
  }));
  expect(lessonAfter.index).toBe(lessonBefore.index);
  expect(Math.abs(lessonAfter.scroll - lessonBefore.scroll)).toBeLessThan(1);
  expect(Math.abs(lessonAfter.scroll - lessonAfter.tokenScroll)).toBeLessThan(1);
  expect(lessonAfter.camera.map(value => Math.round(value * 1000) / 1000))
    .toEqual(lessonBefore.camera.map(value => Math.round(value * 1000) / 1000));
  expect(lessonAfter.target.map(value => Math.round(value * 1000) / 1000))
    .toEqual(lessonBefore.target.map(value => Math.round(value * 1000) / 1000));
  expect(await page.locator('canvas').count()).toBe(1);
  expect(errors).toEqual([]);
});
