const { test, expect } = require('@playwright/test');

const { BASE_URL, monitor, openViewerControls, closeViewerControls } = require('./helpers.cjs');

async function open(page, {
  path = '',
  viewport = { width: 390, height: 844 },
  states = ['ready'],
} = {}) {
  await page.setViewportSize(viewport);
  await page.goto(new URL(path, BASE_URL).href);
  await page.waitForFunction(expected => expected.includes(document.getElementById('app')?.dataset.state), states);
}

test('compact Atlas and lesson drawer preserve focus, touch targets, and contained layout', async ({ page }) => { // Tests INV-30
  const errors = monitor(page);
  await open(page);
  const shell = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    scrollWidth: document.documentElement.scrollWidth,
    rootScroll: [scrollX, scrollY],
    topbar: document.querySelector('.topbar').getBoundingClientRect().toJSON(),
    stage: document.getElementById('stage').getBoundingClientRect().toJSON(),
    cameraDistance: window.__view.camera.position.distanceTo(window.__view.controls.target),
  }));
  expect(shell.scrollWidth).toBe(shell.viewport);
  expect(shell.rootScroll).toEqual([0, 0]);
  expect(shell.stage.height).toBeGreaterThan(240);
  expect(shell.cameraDistance).toBeGreaterThan(380);

  await page.locator('#lessons-trigger').click();
  await expect(page.locator('#lesson-drawer')).toBeVisible();
  const drawer = await page.locator('#lesson-drawer').boundingBox();
  expect(drawer.width).toBeLessThanOrEqual(390);
  expect(drawer.y + drawer.height).toBeLessThanOrEqual(845);
  const targets = await page.locator('#lesson-drawer button').evaluateAll(buttons => buttons
    .filter(button => button.getClientRects().length)
    .map(button => button.getBoundingClientRect().height));
  expect(targets.every(height => height >= 44)).toBe(true);
  await page.keyboard.press('Escape');
  await expect(page.locator('#lessons-trigger')).toBeFocused();
  expect(errors).toEqual([]);
});

test('compact 2-mode lesson pill controls are restrained, accessible, and contained', async ({ page }) => { // Tests INV-30, INV-34
  const errors = monitor(page);
  for (const viewport of [{ width: 390, height: 844 }, { width: 320, height: 568 }]) {
    await open(page, { viewport });
    await page.locator('#lessons-trigger').click();
    await page.locator('[data-start-lesson="retina-to-v1"]').click();
    await page.locator('#mode-atlas-btn').click();

    const controls = await page.locator('#active-lesson-pill').evaluate(element => {
      const lessonButton = document.getElementById('mode-lesson-btn');
      const closeButton = document.getElementById('lesson-close-btn');
      const atlasButton = document.getElementById('mode-atlas-btn');
      return {
        hidden: element.hidden,
        atlasHeight: atlasButton.getBoundingClientRect().height,
        lessonHeight: lessonButton.getBoundingClientRect().height,
        closeHeight: closeButton.getBoundingClientRect().height,
        closeWidth: closeButton.getBoundingClientRect().width,
        overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        overlap: Math.max(0, atlasButton.getBoundingClientRect().right - element.getBoundingClientRect().left),
      };
    });
    expect(controls.hidden).toBe(false);
    expect(controls.atlasHeight).toBeGreaterThanOrEqual(44);
    expect(controls.lessonHeight).toBeGreaterThanOrEqual(44);
    expect(controls.closeHeight).toBeGreaterThanOrEqual(44);
    expect(controls.closeWidth).toBeGreaterThanOrEqual(44);
    expect(controls.overlap).toBe(0);
    expect(controls.overflow).toBe(0);
  }
  expect(errors).toEqual([]);
});

test('no-WebGL Atlas retains lessons, sources, import, and semantic return without Three.js', async ({ page }) => { // Tests INV-31
  const errors = monitor(page);
  const resources = [];
  page.on('request', request => resources.push(request.url()));
  await open(page, { path: '?no-webgl=1', states: ['fallback'] });

  await expect(page.locator('#atlas-workspace')).toBeVisible();
  await expect(page.locator('#stage-fallback')).toBeVisible();
  await expect(page.locator('#lessons-trigger')).toBeVisible();
  expect(await page.locator('canvas').count()).toBe(0);
  expect(resources.some(url => /\/src\/main\.js|three/i.test(url))).toBe(false);

  await page.locator('#lessons-trigger').click();
  await expect(page.locator('#lesson-drawer-open-local')).toBeVisible();
  await expect(page.locator('#atlas-project-links a')).toHaveCount(4);
  await page.locator('[data-start-lesson="retina-to-v1"]').click();
  await expect(page.locator('#lesson-title')).toHaveText('Early Vision: Retina to the Cortical Streams');
  await expect(page.locator('#mode-atlas-btn')).toBeVisible();
  await page.locator('#mode-atlas-btn').click();
  await expect(page.locator('#active-lesson-pill')).toBeVisible();
  await expect(page.locator('#fallback-message')).toContainText('WebGL2 is unavailable or was disabled');
  await page.locator('#mode-lesson-btn').click();
  await expect(page.locator('#lesson-title')).toBeVisible();
  await page.locator('#lesson-close-btn').click();
  await expect(page.locator('#active-lesson-pill')).toBeHidden();
  await expect(page.locator('#fallback-message')).toContainText('WebGL2 is unavailable or was disabled');
  await expect(page.locator('#stage-fallback')).toBeFocused();
  expect(await page.evaluate(() => window.__lesson.workspaceState.lessonToken)).toBeNull();
  expect(await page.locator('canvas').count()).toBe(0);
  expect(errors).toEqual([]);
});

test('renderer import failure leaves Atlas navigation and readable lessons available', async ({ page }) => { // Tests FAIL-29
  const errors = monitor(page);
  await page.route('**/src/main.js*', route => route.abort());
  await open(page, { states: ['fallback'] });

  await expect(page.locator('#atlas-workspace')).toBeVisible();
  await expect(page.locator('#stage-fallback')).toContainText('remain accessible');
  await expect(page.locator('#fallback-message')).toContainText('The 3D renderer could not initialize');
  await expect(page.locator('#fallback-message')).not.toContainText('WebGL2');
  await expect(page.locator('#lessons-trigger')).toBeVisible();
  await expect(page.locator('#viewer-controls-dialog')).toBeHidden();
  await page.locator('#lessons-trigger').click();
  await page.locator('[data-start-lesson="retina-to-v1"]').click();
  await expect(page.locator('#lesson-reader')).toBeVisible();
  await page.locator('#mode-atlas-btn').click();
  await expect(page.locator('#active-lesson-pill')).toBeVisible();
  await expect(page.locator('#fallback-message')).toContainText('The 3D renderer could not initialize');
  await expect(page.locator('#fallback-message')).not.toContainText('WebGL2');
  await page.locator('#lesson-close-btn').click();
  await expect(page.locator('#active-lesson-pill')).toBeHidden();
  await expect(page.locator('#fallback-message')).toContainText('The 3D renderer could not initialize');
  await expect(page.locator('#fallback-message')).not.toContainText('WebGL2');
  await expect(page.locator('#stage-fallback')).toBeFocused();
  expect(await page.locator('canvas').count()).toBe(0);
  expect(errors.every(error => typeof error === 'string')).toBe(true);
});

test('reduced motion settles Atlas and Lesson while preserving workspace return', async ({ page }) => { // Tests INV-32
  const errors = monitor(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page);
  await openViewerControls(page);
  await expect(page.locator('#play')).toBeDisabled();
  expect(await page.evaluate(() => window.__view.controls.autoRotate)).toBe(false);
  await closeViewerControls(page);

  await page.locator('#lessons-trigger').click();
  await page.locator('[data-start-lesson="retina-to-v1"]').click();
  expect(await page.evaluate(() => window.__lesson.controllerState.reducedMotion)).toBe(true);
  await page.locator('#mode-atlas-btn').click();
  await page.locator('#mode-lesson-btn').click();
  expect(await page.evaluate(() => window.__lesson.controllerState.reducedMotion)).toBe(true);
  await page.locator('#scene-unlock-trigger').click();
  await openViewerControls(page);
  await expect(page.locator('#play')).toBeDisabled();
  expect(errors).toEqual([]);
});

test('unknown and unavailable session routes normalize to Atlas with recovery guidance', async ({ page }) => { // Tests FAIL-30
  const errors = monitor(page);
  await open(page, { path: '?lesson=unknown' });
  expect(new URL(page.url()).searchParams.has('lesson')).toBe(false);
  await expect(page.locator('#announcer')).toContainText('unavailable');

  await page.goto(new URL('?lesson=local', BASE_URL).href);
  await page.waitForFunction(() => document.getElementById('app')?.dataset.state === 'ready');
  expect(new URL(page.url()).searchParams.has('lesson')).toBe(false);
  await expect(page.locator('#announcer')).toContainText('not retained');
  expect(await page.evaluate(() => window.__lesson.workspaceState.mode)).toBe('atlas');
  expect(errors).toEqual([]);
});

test('short-wide Atlas keeps the single stage and floating controls inside the viewport', async ({ page }) => { // Tests INV-30
  const errors = monitor(page);
  await open(page, { viewport: { width: 800, height: 450 } });
  const geometry = await page.evaluate(() => {
    const workspace = document.getElementById('atlas-workspace').getBoundingClientRect();
    const stage = document.getElementById('stage').getBoundingClientRect();
    const dock = document.getElementById('atlas-icon-dock').getBoundingClientRect();
    return {
      workspace: workspace.toJSON(),
      stage: stage.toJSON(),
      dock: dock.toJSON(),
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      canvases: document.querySelectorAll('canvas').length,
    };
  });
  expect(geometry.overflow).toBe(0);
  expect(geometry.stage.bottom).toBeLessThanOrEqual(geometry.workspace.bottom + 1);
  expect(geometry.dock.bottom).toBeLessThanOrEqual(geometry.workspace.bottom + 1);
  expect(geometry.canvases).toBe(1);
  expect(errors).toEqual([]);
});
