const { test, expect } = require('@playwright/test');

const { BASE_URL, monitor, openFullControls, closeViewerControls } = require('./helpers.cjs');

async function ready(page, viewport = { width: 1440, height: 900 }) {
  await page.setViewportSize(viewport);
  await page.goto(new URL('?lesson=retina-to-v1', BASE_URL).href);
  await page.waitForFunction(() => document.getElementById('app')?.dataset.state === 'ready');
}

test('inline Unlock 3D stays in Lesson mode, edits scene locally, and relocking restores authored view', async ({ page }) => {
  const errors = monitor(page);
  await ready(page);
  await page.locator('#scene-next').click();
  await page.locator('#scene-skip').click();
  await page.waitForTimeout(800);
  await page.evaluate(() => {
    window.__view.camera.position.set(121, 33, -99);
    window.__view.controls.target.set(4, -6, 17);
    window.__view.controls.update();
  });
  const before = await page.evaluate(() => ({
    scene: window.__lesson.controllerState.activeSceneId,
    index: window.__lesson.controllerState.activeIndex,
    scroll: document.getElementById('page-scroll').scrollTop,
  }));
  await page.locator('#scene-unlock-trigger').click();
  await expect(page.locator('#page-scroll')).toBeVisible();
  await expect(page.locator('#atlas-workspace')).toBeHidden();
  await expect(page.locator('#scene-unlock-trigger')).toHaveAttribute('aria-pressed', 'true');
  await openFullControls(page);
  expect(await page.evaluate(() => ({
    mode: window.__lesson.workspaceState.mode,
    touch: document.querySelector('#stage canvas').style.touchAction,
    fieldset: document.getElementById('viewer-controls-fieldset').disabled,
    camera: {
      position: window.__view.camera.position.toArray().map(value => Math.round(value * 1000) / 1000),
      target: window.__view.controls.target.toArray().map(value => Math.round(value * 1000) / 1000),
    },
  }))).toEqual({
    mode: 'lesson',
    touch: 'none',
    fieldset: false,
    camera: { position: [121, 33, -99], target: [4, -6, 17] },
  });

  const authoredAnterior = await page.locator('#layers input[data-id="anterior"]').isChecked();
  const pathwayToggle = page.locator('#layers input[data-id="anterior"]');
  if (authoredAnterior) await pathwayToggle.uncheck();
  else await pathwayToggle.check();

  await page.locator('#tissue').evaluate(element => {
    element.value = '42';
    element.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(await page.locator('#tissue').inputValue()).toBe('42');

  await closeViewerControls(page);
  await page.locator('#lesson-model-sources-trigger').click();
  await expect(page.locator('#fidelity-panel')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#fidelity-panel')).toBeHidden();

  await page.locator('#scene-unlock-trigger').click();
  await expect(page.locator('#scene-unlock-trigger')).toHaveAttribute('aria-pressed', 'false');
  expect(await page.evaluate(() => ({
    mode: window.__lesson.workspaceState.mode,
    scene: window.__lesson.controllerState.activeSceneId,
    index: window.__lesson.controllerState.activeIndex,
    scroll: document.getElementById('page-scroll').scrollTop,
    canvases: document.querySelectorAll('canvas').length,
    fieldset: document.getElementById('viewer-controls-fieldset').disabled,
    touch: document.querySelector('#stage canvas').style.touchAction,
    pathwayChecked: document.querySelector('#layers input[data-id="anterior"]').checked,
  }))).toEqual({
    mode: 'lesson',
    scene: before.scene,
    index: before.index,
    scroll: before.scroll,
    canvases: 1,
    fieldset: true,
    touch: 'pan-y',
    pathwayChecked: authoredAnterior,
  });
  expect(errors).toEqual([]);
});

test('Atlas mode switch keeps persistent Atlas Home separate from paused Lesson and returns cleanly', async ({ page }) => { // Tests INV-34
  const errors = monitor(page);
  await ready(page, { width: 390, height: 844 });
  await page.locator('#scene-next').click();
  await page.locator('#scene-skip').click();
  const lessonScene = await page.evaluate(() => window.__lesson.controllerState.activeSceneId);

  await page.locator('#mode-atlas-btn').click();
  await expect(page.locator('#atlas-workspace')).toBeVisible();
  await expect(page.locator('#mode-atlas-btn')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#active-lesson-pill')).toBeVisible();
  const state = await page.evaluate(() => ({
    mode: window.__lesson.workspaceState.mode,
    kind: window.__lesson.exploreState.kind,
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    root: [scrollX, scrollY],
    canvases: document.querySelectorAll('canvas').length,
  }));
  expect(state).toEqual({
    mode: 'atlas',
    kind: 'global',
    overflow: 0,
    root: [0, 0],
    canvases: 1,
  });

  await page.locator('#mode-lesson-btn').click();
  await expect(page.locator('#atlas-workspace')).toBeHidden();
  await expect(page.locator('#mode-lesson-btn')).toHaveAttribute('aria-pressed', 'true');
  expect(await page.evaluate(() => window.__lesson.controllerState.activeSceneId)).toBe(lessonScene);
  expect(errors).toEqual([]);
});
