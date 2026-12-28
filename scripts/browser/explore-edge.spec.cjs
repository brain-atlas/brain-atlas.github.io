const { test, expect } = require('@playwright/test');
const path = require('path');
const project = path.resolve(__dirname, '../..');
const { BASE_URL, monitor, openImportDialog, openViewerControls, closeViewerControls, openFullControls } = require('./helpers.cjs');

async function ready(page, url = BASE_URL, viewport = { width: 1440, height: 900 }) {
  await page.setViewportSize(viewport);
  await page.goto(url);
  await page.waitForFunction(() => ['ready', 'fallback'].includes(document.getElementById('app')?.dataset.state));
}

async function directLesson(page, viewport) {
  await ready(page, new URL('?lesson=retina-to-v1', BASE_URL).href, viewport);
}

async function disableAllVisualizations(page) {
  const grouped = page.locator('.lyr-grpwrap > .lyr-group input:checked');
  for (let count = 0; await grouped.count(); count += 1) {
    if (count > 40) throw new Error('grouped visualization controls did not converge');
    await grouped.first().click();
  }
  const leaves = page.locator('label.lyr > input[data-id]:checked');
  for (let count = 0; await leaves.count(); count += 1) {
    if (count > 20) throw new Error('leaf visualization controls did not converge');
    await leaves.first().click();
  }
}

async function disableSelectedVisualizations(page) {
  const pills = page.locator('.pill.on');
  for (let count = 0; await pills.count(); count += 1) {
    if (count > 200) throw new Error('hemisphere visualization controls did not converge');
    const pill = pills.first();
    const group = pill.locator('xpath=ancestor::div[contains(@class,"lyr-grpwrap")]');
    const disclosure = group.locator('.lyr-disclosure');
    if (await disclosure.getAttribute('aria-expanded') === 'false') await disclosure.click();
    await pill.click();
  }
  const leaves = page.locator('label.lyr > input[data-id]:checked');
  for (let count = 0; await leaves.count(); count += 1) {
    if (count > 20) throw new Error('leaf visualization controls did not converge');
    await leaves.first().click();
  }
}

test('one renderer survives repeated Atlas<->Lesson reparenting and inline Unlock 3D cycles with exact stage aspect', async ({ page }) => { // Tests INV-28
  const errors = monitor(page);
  await directLesson(page);
  await page.evaluate(() => {
    document.querySelector('canvas').dataset.identity = 'original';
    window.__aspectAtWorkspaceMove = [];
    new MutationObserver(() => {
      const stage = document.getElementById('stage');
      const rect = stage.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        window.__aspectAtWorkspaceMove.push(Math.abs(window.__view.camera.aspect - rect.width / rect.height));
      }
    }).observe(document.getElementById('app'), { childList: true, subtree: true });
  });
  for (let cycle = 0; cycle < 3; cycle += 1) {
    await page.locator('#mode-atlas-btn').click();
    await expect(page.locator('#atlas-workspace')).toBeVisible();
    const atlasGeometry = await page.evaluate(() => {
      const rect = document.getElementById('stage').getBoundingClientRect();
      const canvasRect = document.querySelector('canvas').getBoundingClientRect();
      return {
        aspect: window.__view.camera.aspect,
        expected: rect.width / rect.height,
        canvas: [canvasRect.width, canvasRect.height],
        stage: [rect.width, rect.height],
        identity: document.querySelector('canvas').dataset.identity,
        count: document.querySelectorAll('canvas').length,
      };
    });
    expect(Math.abs(atlasGeometry.aspect - atlasGeometry.expected)).toBeLessThan(1e-6);
    expect(atlasGeometry.canvas).toEqual(atlasGeometry.stage);
    expect(atlasGeometry.identity).toBe('original');
    expect(atlasGeometry.count).toBe(1);

    await page.locator('#mode-lesson-btn').click();
    await expect(page.locator('#page-scroll')).toBeVisible();
    await page.locator('#scene-unlock-trigger').click();
    await expect(page.locator('#scene-unlock-trigger')).toHaveAttribute('aria-pressed', 'true');
    const geometry = await page.evaluate(() => {
      const rect = document.getElementById('stage').getBoundingClientRect();
      const canvasRect = document.querySelector('canvas').getBoundingClientRect();
      return {
        aspect: window.__view.camera.aspect,
        expected: rect.width / rect.height,
        canvas: [canvasRect.width, canvasRect.height],
        stage: [rect.width, rect.height],
        identity: document.querySelector('canvas').dataset.identity,
        count: document.querySelectorAll('canvas').length,
      };
    });
    expect(Math.abs(geometry.aspect - geometry.expected)).toBeLessThan(1e-6);
    expect(Math.max(...await page.evaluate(() => window.__aspectAtWorkspaceMove))).toBeLessThan(1e-6);
    expect(geometry.canvas).toEqual(geometry.stage);
    expect(geometry.identity).toBe('original');
    expect(geometry.count).toBe(1);
    await page.locator('#scene-unlock-trigger').click();
    await expect(page.locator('#scene-unlock-trigger')).toHaveAttribute('aria-pressed', 'false');
  }
  expect(errors).toEqual([]);
});

test('responsive Atlas keeps exact stage aspect and usable controls', async ({ page }) => {
  const errors = monitor(page);
  for (const viewport of [{ width: 390, height: 844 }, { width: 800, height: 450 }, { width: 320, height: 568 }]) {
    await ready(page, BASE_URL, viewport);
    const result = await page.evaluate(() => {
      const rect = document.getElementById('stage').getBoundingClientRect();
      const lessons = document.getElementById('lessons-trigger').getBoundingClientRect();
      const model = document.getElementById('model-sources-trigger').getBoundingClientRect();
      return {
        aspectError: Math.abs(window.__view.camera.aspect - rect.width / rect.height),
        stage: [rect.width, rect.height],
        overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        lessonsTarget: [lessons.width, lessons.height],
        modelTarget: [model.width, model.height],
        root: [scrollX, scrollY],
      };
    });
    expect(result.aspectError).toBeLessThan(1e-6);
    expect(result.stage[0]).toBeGreaterThan(0);
    expect(result.stage[1]).toBeGreaterThan(0);
    expect(result.overflow).toBe(0);
    expect(result.lessonsTarget[1]).toBeGreaterThanOrEqual(44);
    expect(result.modelTarget[1]).toBeGreaterThanOrEqual(44);
    expect(result.root).toEqual([0, 0]);
    await openFullControls(page);
    await expect(page.locator('[data-explore-camera="zoom-in"]')).toBeVisible();
    await closeViewerControls(page);
  }
  expect(errors).toEqual([]);
});

test('empty Atlas visibility remains recoverable through the retained controls', async ({ page }) => { // Tests INV-47, FAIL-40
  const errors = monitor(page);
  await ready(page);
  await expect(page.locator('#app')).toHaveAttribute('data-state', 'ready');
  await openFullControls(page);

  await disableAllVisualizations(page);

  await expect(page.locator('#app')).toHaveAttribute('data-state', 'ready');
  await expect(page.locator('#stage')).toBeVisible();
  await expect(page.locator('#viewer-console')).toBeVisible();
  await expect(page.locator('#viewer-empty-state')).toBeVisible();
  await expect(page.locator('#viewer-empty-state')).toContainText('No visualizations selected');
  await expect(page.locator('#fidelity-content')).toContainText('No visualizations selected');
  expect(await page.evaluate(() => window.__lesson.exploreState.snapshot.visibility.entities)).toEqual([]);

  await page.locator('#layers input[data-id="brain"]').check();

  await expect(page.locator('#viewer-empty-state')).toBeHidden();
  expect(await page.evaluate(() => window.__lesson.exploreState.snapshot.visibility.entities)).toEqual(['layer.cortex']);

  await directLesson(page);
  await page.locator('#scene-unlock-trigger').click();
  await openFullControls(page);
  await disableSelectedVisualizations(page);
  await expect(page.locator('#app')).toHaveAttribute('data-state', 'ready');
  await expect(page.locator('#viewer-empty-state')).toBeVisible();
  expect(errors).toEqual([]);
});

test('canonical L and R edits retain semantic subgroup disclosure, focus, and scroll', async ({ page }) => { // Tests INV-48, FAIL-41
  const errors = monitor(page);
  await ready(page);
  await openFullControls(page);
  const viewer = page.locator('#viewer-controls-dialog .viewer-controls-dialog-body');

  async function exercise(entityId, parentIndeterminate) {
    const row = page.locator(`[data-entity-id="${entityId}"]`);
    const group = row.locator('xpath=ancestor::div[contains(@class,"lyr-grpwrap")]');
    const disclosure = group.locator('.lyr-disclosure');
    const children = group.locator('.lyr-kids');
    await expect(disclosure).toHaveAttribute('aria-expanded', 'false');
    const controlsId = await disclosure.getAttribute('aria-controls');
    expect(controlsId).toBeTruthy();
    await expect(children).toHaveAttribute('id', controlsId);
    await disclosure.click();
    await expect(disclosure).toHaveAttribute('aria-expanded', 'true');

    const entityName = (await row.locator('.layer-entity-toggle').textContent()).trim();
    for (const hemisphere of ['L', 'R']) {
      const side = hemisphere === 'L' ? 'left' : 'right';
      const pill = row.getByRole('button', { name: `Show ${side} hemisphere for ${entityName}`, exact: true });
      await pill.focus();
      const scrollTop = await viewer.evaluate(element => element.scrollTop);
      await pill.press('Enter');
      await expect(disclosure).toHaveAttribute('aria-expanded', 'true');
      await expect(pill).toBeFocused();
      expect(await viewer.evaluate(element => element.scrollTop)).toBe(scrollTop);
    }
    const parent = group.locator('.lyr-group input[type="checkbox"]');
    await expect(parent).not.toBeChecked();
    expect(await parent.evaluate(input => input.indeterminate)).toBe(parentIndeterminate);
  }

  await exercise('region.lgn', false);
  await exercise('tract.ilf', true);
  expect(errors).toEqual([]);
});

test('Viewer controls dialog opens non-modal wide and modal compact with clean reopen', async ({ page }) => { // Tests INV-49, FAIL-42
  const errors = monitor(page);
  await ready(page);
  const dialog = page.locator('#viewer-controls-dialog');
  const trigger = page.locator('#viewer-controls-trigger');
  await expect(dialog).toBeHidden();
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');

  await openViewerControls(page);
  await expect(dialog).toBeVisible();
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');
  expect(await dialog.evaluate(el => el.matches(':modal'))).toBe(false);

  await closeViewerControls(page);
  await expect(dialog).toBeHidden();
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  await expect(trigger).toBeFocused();

  await ready(page, BASE_URL, { width: 390, height: 844 });
  await expect(dialog).toBeHidden();
  await openViewerControls(page);
  await expect(dialog).toBeVisible();
  expect(await dialog.evaluate(el => el.matches(':modal'))).toBe(true);
  const compact = await page.evaluate(() => ({
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
  }));
  expect(compact.overflow).toBe(0);
  await closeViewerControls(page);
  await expect(dialog).toBeHidden();
  expect(errors).toEqual([]);
});

test('every viewer axis edits canonical Atlas state without snapping the camera', async ({ page }) => {
  const errors = monitor(page);
  await ready(page);
  await openFullControls(page);
  await page.evaluate(() => {
    window.__view.camera.position.set(130, 40, -110);
    window.__view.controls.target.set(5, -3, 12);
    window.__view.controls.update();
  });
  await page.locator('#hemisphere-controls .hemi-chip input').first().uncheck();
  const lgnRow = page.locator('[data-entity-id="region.lgn"]');
  await lgnRow.locator('xpath=ancestor::div[contains(@class,"lyr-grpwrap")]').locator('.caret').click();
  await lgnRow.locator('.pill').first().click();
  await page.locator('#layers input[data-id="anterior"]').uncheck();
  await page.locator('#play').click();
  for (const [selector, value] of [['#speed', '85'], ['#clip', '42'], ['#tissue', '42']]) {
    await page.locator(selector).evaluate((element, next) => {
      element.value = next;
      element.dispatchEvent(new Event('input', { bubbles: true }));
    }, value);
  }
  expect(await page.evaluate(() => {
    const snapshot = window.__lesson.exploreState.snapshot;
    return {
      camera: {
        position: snapshot.camera.position.map(value => Math.round(value * 100) / 100),
        target: snapshot.camera.target.map(value => Math.round(value * 100) / 100),
      },
      global: snapshot.hemispheres.global,
      lgn: snapshot.hemispheres.entities['region.lgn'],
      anterior: snapshot.visibility.entities.includes('pathway.anterior'),
      playback: snapshot.playback,
      cutaway: snapshot.cutaway,
      tissue: snapshot.material.tissueOpacity,
    };
  })).toEqual({
    camera: { position: [130, 40, -110], target: [5, -3, 12] },
    global: { L: false, R: true },
    lgn: { L: false, R: true },
    anterior: false,
    playback: { playing: false, speed: 85, settled: false },
    cutaway: { position: 42 },
    tissue: 0.42,
  });

  const beforeZoom = await page.evaluate(() => window.__view.camera.position.distanceTo(window.__view.controls.target));
  await page.locator('[data-explore-camera="zoom-in"]').click();
  expect(await page.evaluate(() => window.__view.camera.position.distanceTo(window.__view.controls.target))).toBeLessThan(beforeZoom);
  const beforePan = await page.evaluate(() => window.__view.controls.target.toArray());
  await page.locator('[data-explore-camera="pan-left"]').click();
  expect(await page.evaluate(() => window.__view.controls.target.toArray())).not.toEqual(beforePan);
  await page.locator('#reset').click();
  expect(await page.evaluate(() => ({
    position: window.__view.camera.position.toArray().map(value => Math.round(value)),
    target: window.__view.controls.target.toArray().map(value => Math.round(value)),
  }))).toEqual({ position: [210, 75, -195], target: [0, 0, 0] });
  expect(errors).toEqual([]);
});

test('reduced-motion changes during inline Unlock 3D preserve temporary edits and synchronize cleanly on relock', async ({ page }) => {
  const errors = monitor(page);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await directLesson(page);
  await page.locator('#scene-next').click();
  if (await page.locator('#scene-skip').isVisible()) await page.locator('#scene-skip').click();
  const authoredCutaway = await page.evaluate(() => String(window.__lesson.presentation.scenes[0].snapshot.cutaway.position));

  await page.locator('#scene-unlock-trigger').click();
  await openFullControls(page);
  await page.locator('#clip').evaluate((input) => {
    input.value = '60';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.locator('[data-explore-camera="zoom-in"]').click();
  await page.locator('[data-explore-camera="pan-left"]').click();
  const beforeReduce = await page.evaluate(() => ({
    clip: document.getElementById('clip').value,
    camera: window.__view.camera.position.toArray().map((v) => Math.round(v * 100) / 100),
    target: window.__view.controls.target.toArray().map((v) => Math.round(v * 100) / 100),
  }));
  expect(beforeReduce.clip).toBe('60');

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(page.locator('#play')).toBeDisabled();
  const afterReduce = await page.evaluate(() => ({
    clip: document.getElementById('clip').value,
    enableZoom: window.__view.controls.enableZoom,
    enablePan: window.__view.controls.enablePan,
    camera: window.__view.camera.position.toArray().map((v) => Math.round(v * 100) / 100),
    target: window.__view.controls.target.toArray().map((v) => Math.round(v * 100) / 100),
  }));
  expect(afterReduce).toEqual({
    clip: '60',
    enableZoom: true,
    enablePan: true,
    camera: beforeReduce.camera,
    target: beforeReduce.target,
  });

  // Subsequent edit while reduced-motion is active continues from temporary snapshot.
  await page.locator('#clip').evaluate((input) => {
    input.value = '45';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect(page.locator('#play')).toBeEnabled();
  expect(await page.locator('#clip').inputValue()).toBe('45');

  await closeViewerControls(page);
  await page.locator('#scene-unlock-trigger').click();
  expect(await page.evaluate(() => ({
    reduced: window.__lesson.controllerState.reducedMotion,
    body: document.body.classList.contains('reduced-motion'),
    clip: document.getElementById('clip').value,
  }))).toEqual({ reduced: false, body: false, clip: authoredCutaway });

  await page.locator('#scene-unlock-trigger').click();
  await openViewerControls(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(page.locator('#play')).toBeDisabled();
  await closeViewerControls(page);
  await page.locator('#scene-unlock-trigger').click();
  expect(await page.evaluate(() => ({
    reduced: window.__lesson.controllerState.reducedMotion,
    body: document.body.classList.contains('reduced-motion'),
    skip: document.getElementById('scene-skip').hidden,
  }))).toEqual({ reduced: true, body: true, skip: true });
  expect(errors).toEqual([]);
});

test('imported lesson unlocks and locks 3D controls inline', async ({ page }) => {
  const errors = monitor(page);
  await ready(page);
  await openImportDialog(page);
  await page.locator('#lesson-import-file').setInputFiles(path.join(project, 'test/fixtures/lessons/visual-field-crossing.md'));
  await page.locator('#lesson-import-validate').click();
  await expect(page.locator('#lesson-import-open')).toBeEnabled();
  await page.locator('#lesson-import-open').click();
  await page.waitForFunction(() => window.__lesson?.sourceKind === 'custom' && window.__lesson?.controllerState?.status === 'ready');
  await page.locator('#scene-unlock-trigger').click();
  await expect(page.locator('#scene-unlock-trigger')).toHaveAttribute('aria-pressed', 'true');
  expect(await page.evaluate(() => ({
    title: window.__lesson.lesson.title,
    mode: window.__lesson.workspaceState.mode,
    canvases: document.querySelectorAll('canvas').length,
    stage: document.getElementById('stage').hidden,
  }))).toEqual({ title: 'How visual fields cross', mode: 'lesson', canvases: 1, stage: false });
  await page.locator('#scene-unlock-trigger').click();
  await expect(page.locator('#scene-unlock-trigger')).toHaveAttribute('aria-pressed', 'false');
  expect(errors).toEqual([]);
});

test('inline Unlock 3D entry rolls back transactionally when panel synchronization fails', async ({ page }) => {
  const errors = monitor(page);
  await directLesson(page);
  const before = await page.evaluate(() => {
    document.getElementById('clip').remove();
    return {
      scroll: document.getElementById('page-scroll').scrollTop,
      stageParent: document.querySelector('.stage-shell').parentElement.className,
    };
  });
  await page.locator('#scene-unlock-trigger').click();
  await expect(page.locator('#app')).toHaveAttribute('data-state', 'fallback');
  await expect(page.locator('#stage')).toBeHidden();
  await expect(page.locator('#stage-fallback')).toBeVisible();
  await expect(page.locator('#mode-atlas-btn')).toBeVisible();
  expect(await page.evaluate(() => ({
    scroll: document.getElementById('page-scroll').scrollTop,
    stageParent: document.querySelector('.stage-shell').parentElement.className,
    canvases: document.querySelectorAll('canvas').length,
    unlocked: document.getElementById('app').dataset.sceneUnlocked,
  }))).toEqual({ ...before, canvases: 1, unlocked: 'false' });
  expect(errors.some(error => /Explore mode failed/i.test(error))).toBe(true);
});

test('renderer-only Unlock 3D stays unavailable in fallback Atlas and Lesson', async ({ page }) => {
  await ready(page, `${BASE_URL}?no-webgl=1`);
  await expect(page.locator('#app')).toHaveAttribute('data-state', 'fallback');
  await expect(page.locator('#scene-unlock-trigger')).toBeHidden();
  expect(await page.locator('canvas').count()).toBe(0);

  await page.locator('#lessons-trigger').click();
  await page.locator('[data-start-lesson="retina-to-v1"]').click();
  await expect(page.locator('#scene-unlock-trigger')).toBeHidden();
  await expect(page.locator('#mode-atlas-btn')).toBeVisible();
});
