const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');

const {
  BASE_URL,
  monitor,
  openImportDialog,
  openFullControls,
  closeViewerControls,
} = require('./helpers.cjs');

const CUSTOM_KEY = 'brain-atlas.custom-lessons';
const ATLAS_KEY = 'brain-atlas.atlas-state';
const VISUAL_FIXTURE = fs.readFileSync(
  path.join(__dirname, '../../test/fixtures/lessons/visual-field-crossing.md'),
  'utf8',
);

async function blockCloudfront(page) {
  await page.route('https://d1cnhgeb5miioy.cloudfront.net/**', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }),
  );
}

async function ready(page, route = '', states = ['ready']) {
  await page.goto(new URL(route, BASE_URL).href);
  await page.waitForFunction(
    (expected) => expected.includes(document.getElementById('app')?.dataset.state),
    states,
    { timeout: 30_000 },
  );
}

async function openAssistantInstant(page) {
  await page.locator('#assistant-trigger').click();
  await expect(page.locator('#assistant-drawer')).toBeVisible();
  const toggle = page.locator('#assistant-instant-mode-toggle');
  await toggle.waitFor({ state: 'visible', timeout: 1_000 }).catch(() => {});
  if (await toggle.isVisible()) {
    const label = ((await toggle.textContent()) ?? '').trim();
    if (/Use instant mode/i.test(label)) {
      await toggle.click();
    }
  }
}

async function askInstant(page, text, modeButtonId = null) {
  if (modeButtonId) {
    await page.locator(modeButtonId).click();
  }
  await page.locator('#assistant-prompt').fill(text);
  await page.locator('#assistant-run-view').click();
  await expect(page.locator('#assistant-run-view')).toBeEnabled({ timeout: 20_000 });
}

test('lazy-loads assistant/LLM chunks on first click and handles toggle-cancel cleanly', async ({ page }) => {
  const errors = monitor(page);
  await blockCloudfront(page);
  const requests = [];
  let releaseGate;
  const gate = new Promise((resolve) => { releaseGate = resolve; });
  let markHit;
  const hitGate = new Promise((resolve) => { markHit = resolve; });
  let gatedOnce = false;

  await page.route('**/src/ui/assistant-panel.js*', async (route) => {
    requests.push(route.request().url());
    if (!gatedOnce) {
      gatedOnce = true;
      markHit();
      await gate;
    }
    await route.continue();
  });
  page.on('request', (req) => {
    if (/\/src\/(?:ui\/assistant-panel|llm\/)/i.test(req.url())) {
      requests.push(req.url());
    }
  });

  await ready(page);
  expect(requests).toEqual([]);

  // Click to start loading, wait deterministically for the module request, then cancel.
  await page.locator('#assistant-trigger').click();
  await hitGate;
  await expect(page.locator('#assistant-trigger')).toHaveAttribute('aria-busy', 'true');
  await page.locator('#assistant-trigger').click();
  await expect(page.locator('#assistant-trigger')).not.toHaveAttribute('aria-busy', 'true');

  const responseDone = page.waitForResponse((res) => /\/src\/ui\/assistant-panel\.js/.test(res.url()));
  releaseGate();
  await responseDone;
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await expect(page.locator('#assistant-drawer')).toBeHidden();
  expect(requests.length).toBeGreaterThan(0);

  // Clicking again opens the already-loaded drawer cleanly.
  await page.locator('#assistant-trigger').click();
  await expect(page.locator('#assistant-drawer')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#assistant-drawer')).toBeHidden();
  expect(errors).toEqual([]);
});

test('opening Lessons modal while assistant loads cancels assistant and preserves Escape', async ({ page }) => {
  const errors = monitor(page);
  await blockCloudfront(page);
  let releaseGate;
  const gate = new Promise((resolve) => { releaseGate = resolve; });
  let markHit;
  const hitGate = new Promise((resolve) => { markHit = resolve; });
  let gatedOnce = false;

  await page.route('**/src/ui/assistant-panel.js*', async (route) => {
    if (!gatedOnce) {
      gatedOnce = true;
      markHit();
      await gate;
    }
    await route.continue();
  });

  await ready(page);
  await page.locator('#assistant-trigger').click();
  await hitGate;
  await expect(page.locator('#assistant-trigger')).toHaveAttribute('aria-busy', 'true');

  await page.locator('#lessons-trigger').click();
  await expect(page.locator('#lesson-drawer')).toBeVisible();
  await expect(page.locator('#assistant-trigger')).not.toHaveAttribute('aria-busy', 'true');

  const responseDone = page.waitForResponse((res) => /\/src\/ui\/assistant-panel\.js/.test(res.url()));
  releaseGate();
  await responseDone;
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await expect(page.locator('#assistant-drawer')).toBeHidden();

  await page.keyboard.press('Escape');
  await expect(page.locator('#lesson-drawer')).toBeHidden();
  await expect(page.locator('#assistant-drawer')).toBeHidden();
  expect(errors).toEqual([]);
});

test('Atlas AI instant flow creates an auto-saved custom lesson with opaque URL and survives reload', async ({ page }) => {
  const errors = monitor(page);
  await blockCloudfront(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await ready(page);

  await openAssistantInstant(page);
  await askInstant(page, 'Show left V1 and set cutaway to 35%');
  await expect(page.locator('#assistant-open-lesson')).toBeVisible();
  const titleInput = page.locator('#assistant-lesson-title-input');
  await expect(titleInput).toBeVisible();
  const suggested = (await titleInput.inputValue()).trim();
  expect(suggested.length).toBeGreaterThan(0);

  const customTitle = 'Left V1 Cutaway Exploration';
  await titleInput.fill(customTitle);
  await page.locator('#assistant-open-lesson').click();

  await expect(page.locator('#page-scroll')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('#lesson-title')).toHaveText(customTitle);
  const customId = new URL(page.url()).searchParams.get('lesson');
  expect(customId).toMatch(/^custom-[0-9a-f]{12}$/);
  expect(customId).not.toMatch(/left|v1|cutaway|exploration/i);

  // Verify zero AI chat/prompt/model/undo keys in storage.
  const storageKeys = await page.evaluate(() => ({
    local: Object.keys(localStorage),
    session: Object.keys(sessionStorage),
  }));
  expect(storageKeys.session).toEqual([]);
  expect(storageKeys.local.every((k) => [CUSTOM_KEY, ATLAS_KEY, 'brain-atlas.saved-views'].includes(k))).toBe(true);

  await page.reload();
  await page.waitForFunction(() => document.getElementById('app')?.dataset.state === 'ready');
  await expect(page.locator('#lesson-title')).toHaveText(customTitle);
  expect(new URL(page.url()).searchParams.get('lesson')).toBe(customId);
  expect(errors).toEqual([]);
});

test('Lesson-mode Ask / Refine slide / Insert slide modes update views and Undo syncs storage', async ({ page }) => {
  const errors = monitor(page);
  await blockCloudfront(page);
  await page.setViewportSize({ width: 1280, height: 800 });

  await ready(page, '?lesson=retina-to-v1');
  await openAssistantInstant(page);

  await expect(page.locator('#assistant-mode-ask')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#assistant-mode-refine')).toBeVisible();
  await expect(page.locator('#assistant-mode-insert')).toBeVisible();

  const initialCount = await page.evaluate(() => window.__lesson.presentation.scenes.length);
  const hasEntry = await page.evaluate(() => Boolean(window.__lesson.presentation.entryScene));
  const initialBlocks = initialCount + (hasEntry ? 1 : 0);
  // First exercise Ask mode — must reply in thread without mutating localStorage.
  await askInstant(page, 'What does this view show?', '#assistant-mode-ask');
  await expect(page.locator('#assistant-thread')).toContainText(/view|scene|visual|atlas|retina|v1|lgn/i);
  expect(await page.evaluate((k) => localStorage.getItem(k), CUSTOM_KEY)).toBeNull();

  await askInstant(page, 'Add a quick check', '#assistant-mode-refine');
  await expect(page.locator('#assistant-undo-lesson')).toBeEnabled();
  await expect(page.locator('#lesson-status')).toBeVisible();
  const afterRefine = await page.evaluate((k) => {
    const data = JSON.parse(localStorage.getItem(k));
    const rec = data?.lessons?.find((l) => l.id === 'retina-to-v1');
    return {
      kind: rec?.kind,
      sceneBlocks: (rec?.source?.match(/^```atlas-scene$/gm) ?? []).length,
      hasCheck: /quick check/i.test(rec?.source ?? ''),
    };
  }, CUSTOM_KEY);
  expect(afterRefine).toEqual({ kind: 'override', sceneBlocks: initialBlocks, hasCheck: true });

  await askInstant(page, 'Focus on left V1', '#assistant-mode-insert');
  await expect.poll(async () => page.evaluate(() => window.__lesson.presentation.scenes.length)).toBe(initialCount + 1);
  const afterInsert = await page.evaluate((k) => {
    const rec = JSON.parse(localStorage.getItem(k))?.lessons?.find((l) => l.id === 'retina-to-v1');
    return (rec?.source?.match(/^```atlas-scene$/gm) ?? []).length;
  }, CUSTOM_KEY);
  expect(afterInsert).toBe(initialBlocks + 1);

  // Undo Insert slide -> persisted override reverts to initialBlocks scenes (still keeping quick check).
  await page.locator('#assistant-undo-lesson').click();
  await expect.poll(async () => page.evaluate(() => window.__lesson.presentation.scenes.length)).toBe(initialCount);
  const afterUndoInsert = await page.evaluate((k) => {
    const rec = JSON.parse(localStorage.getItem(k))?.lessons?.find((l) => l.id === 'retina-to-v1');
    return {
      sceneBlocks: (rec?.source?.match(/^```atlas-scene$/gm) ?? []).length,
      hasCheck: /quick check/i.test(rec?.source ?? ''),
    };
  }, CUSTOM_KEY);
  expect(afterUndoInsert).toEqual({ sceneBlocks: initialBlocks, hasCheck: true });

  // Undo Refine slide -> override removed from storage and shipped retina-to-v1 restored.
  await page.locator('#assistant-undo-lesson').click();
  await expect(page.locator('#lesson-status')).toBeHidden();
  expect(await page.evaluate((k) => localStorage.getItem(k), CUSTOM_KEY)).toBeNull();

  // Verify base lesson override can be created and reset from the Lessons drawer.
  await askInstant(page, 'Add a quick check', '#assistant-mode-refine');
  await expect(page.locator('#lesson-status')).toBeVisible();
  await page.locator('#lessons-trigger').click();
  await expect(page.locator('#lesson-drawer')).toBeVisible();
  const baseCard = page.locator('[data-lesson-id="retina-to-v1"]');
  await baseCard.locator('[data-focus-key="reset:retina-to-v1"]').click();
  await baseCard.locator('.lesson-inline-confirm button.danger-action', { hasText: 'Reset' }).click();
  await expect(page.locator('#lesson-drawer')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#lesson-status')).toBeHidden();
  expect(await page.evaluate((k) => localStorage.getItem(k), CUSTOM_KEY)).toBeNull();
  expect(errors).toEqual([]);
});

test('inline Unlock 3D resets cleanly on re-click and cue click without modifying Atlas Home', async ({ page }) => {
  const errors = monitor(page);
  await blockCloudfront(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await ready(page);

  await openFullControls(page);
  await page.locator('#clip').evaluate((input) => {
    input.value = '22';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await closeViewerControls(page);

  await page.locator('#lessons-trigger').click();
  await page.locator('[data-start-lesson="retina-to-v1"]').click();
  await page.locator('#scene-next').click();
  if (await page.locator('#scene-skip').isVisible()) await page.locator('#scene-skip').click();
  const authoredCutaway = await page.evaluate(() => window.__lesson.presentation.scenes[0].snapshot.cutaway.position);

  await page.locator('#scene-unlock-trigger').click();
  await expect(page.locator('#scene-unlock-trigger')).toHaveAttribute('aria-pressed', 'true');
  await openFullControls(page);
  await page.locator('#clip').evaluate((input) => {
    input.value = '60';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await expect(page.locator('#clip')).toHaveValue('60');
  await expect(page.locator('#clipV')).toHaveText('60%');
  await closeViewerControls(page);

  // Relocking restores authored cutaway.
  await page.locator('#scene-unlock-trigger').click();
  await expect(page.locator('#scene-unlock-trigger')).toHaveAttribute('aria-pressed', 'false');
  expect(await page.evaluate(() => Number(document.getElementById('clip').value))).toBe(authoredCutaway);

  // Unlock again, change cutaway to 60%, then click an active cue to verify cue-click relocks and restores view.
  await page.locator('#scene-unlock-trigger').click();
  await expect(page.locator('#scene-unlock-trigger')).toHaveAttribute('aria-pressed', 'true');
  await openFullControls(page);
  await page.locator('#clip').evaluate((input) => {
    input.value = '60';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await expect(page.locator('#clip')).toHaveValue('60');
  await expect(page.locator('#clipV')).toHaveText('60%');
  await closeViewerControls(page);
  await page.locator('.lesson-scene.is-active .lesson-cue-trigger').first().click();
  await expect(page.locator('#scene-unlock-trigger')).toHaveAttribute('aria-pressed', 'false');
  expect(await page.evaluate(() => Number(document.getElementById('clip').value))).toBe(authoredCutaway);

  // Closing active lesson preserves Atlas Home cutaway=22.
  await page.locator('#lesson-close-btn').click();
  await expect(page.locator('#active-lesson-pill')).toBeHidden();
  await expect(page.locator('#atlas-workspace')).toBeVisible();
  expect(await page.evaluate(() => window.__lesson.exploreState.snapshot.cutaway.position)).toBe(22);
  expect(errors).toEqual([]);
});

test('cold-start AI Save then Undo preserves pre-existing saved lessons', async ({ page }) => {
  const errors = monitor(page);
  await blockCloudfront(page);
  await page.setViewportSize({ width: 1280, height: 800 });

  // Seed one valid custom lesson, then reload plain Atlas (lesson runtime unloaded).
  await ready(page);
  await openAssistantInstant(page);
  await askInstant(page, 'Show left V1');
  await page.locator('#assistant-lesson-title-input').fill('Seeded Kept Lesson');
  await page.locator('#assistant-open-lesson').click();
  await expect(page.locator('#lesson-title')).toHaveText('Seeded Kept Lesson');
  const seededId = new URL(page.url()).searchParams.get('lesson');

  await ready(page);
  const beforeCount = await page.evaluate((k) => JSON.parse(localStorage.getItem(k)).lessons.length, CUSTOM_KEY);
  expect(beforeCount).toBe(1);

  await openAssistantInstant(page);
  await askInstant(page, 'Show right V1');
  await page.locator('#assistant-lesson-title-input').fill('Temporary Draft To Undo');
  await page.locator('#assistant-open-lesson').click();
  await expect(page.locator('#lesson-title')).toHaveText('Temporary Draft To Undo');

  await page.locator('#assistant-undo-lesson').click();
  await expect(page.locator('#atlas-workspace')).toBeVisible();
  const afterIds = await page.evaluate((k) => JSON.parse(localStorage.getItem(k)).lessons.map((l) => l.id), CUSTOM_KEY);
  expect(afterIds).toEqual([seededId]);
  expect(errors).toEqual([]);
});

test('Lessons drawer Rename keeps opaque ID, Download uses title slug, Full reset clears lessons and optionally Atlas', async ({ page }) => {
  const errors = monitor(page);
  await blockCloudfront(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await ready(page);

  await openFullControls(page);
  await page.locator('#clip').evaluate((input) => {
    input.value = '31';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await closeViewerControls(page);

  await openAssistantInstant(page);
  await askInstant(page, 'Show left V1');
  await page.locator('#assistant-lesson-title-input').fill('Original Saved Title');
  await page.locator('#assistant-open-lesson').click();
  await expect(page.locator('#lesson-title')).toHaveText('Original Saved Title');
  const lessonId = new URL(page.url()).searchParams.get('lesson');
  await page.keyboard.press('Escape');

  await page.locator('#lesson-actions-trigger').click();
  await page.locator('#lesson-rename-input').fill('Renamed Study Guide');
  await page.locator('#lesson-rename-save').click();
  await expect(page.locator('#lesson-title')).toHaveText('Renamed Study Guide');
  expect(new URL(page.url()).searchParams.get('lesson')).toBe(lessonId);

  const pendingDownload = page.waitForEvent('download');
  await page.locator('#lesson-actions-download').click();
  const download = await pendingDownload;
  expect(download.suggestedFilename()).toBe('renamed-study-guide.md');
  await page.locator('#lesson-actions-close').click();

  // Create a second custom lesson and delete it directly via the Lessons drawer.
  await page.locator('#mode-atlas-btn').click();
  await openAssistantInstant(page);
  await askInstant(page, 'Show right V1');
  await page.locator('#assistant-lesson-title-input').fill('Disposable Drawer Lesson');
  await page.locator('#assistant-open-lesson').click();
  await expect(page.locator('#lesson-title')).toHaveText('Disposable Drawer Lesson');
  const disposableId = new URL(page.url()).searchParams.get('lesson');
  await page.locator('#lessons-trigger').click();
  const disposableCard = page.locator('#custom-lessons .lesson-entry-card', { hasText: 'Disposable Drawer Lesson' });
  await disposableCard.locator(`[data-focus-key="delete:${disposableId}"]`).click();
  await disposableCard.locator('.lesson-inline-confirm button.danger-action', { hasText: 'Delete' }).click();
  await expect(page.locator('#custom-lessons')).not.toContainText('Disposable Drawer Lesson');
  await expect(page.locator('#custom-lessons')).toContainText('Renamed Study Guide');
  await page.keyboard.press('Escape');

  // Full reset (lessons only) keeps Atlas cutaway=31.
  await page.locator('#lessons-trigger').click();
  await page.locator('#lessons-full-reset-trigger').click();
  await expect(page.locator('#full-reset-atlas-checkbox')).not.toBeChecked();
  await page.locator('#full-reset-confirm').click();
  await expect(page.locator('#atlas-workspace')).toBeVisible();
  expect(await page.evaluate(() => window.__lesson.exploreState.snapshot.cutaway.position)).toBe(31);
  expect(await page.evaluate((k) => localStorage.getItem(k), CUSTOM_KEY)).toBeNull();

  // Full reset (including Atlas Home) resets cutaway back to 0.
  await page.locator('#lessons-trigger').click();
  await page.locator('#lessons-full-reset-trigger').click();
  await page.locator('#full-reset-atlas-checkbox').check();
  await page.locator('#full-reset-confirm').click();
  await expect(page.locator('#full-reset-dialog')).toBeHidden();
  expect(await page.evaluate(() => window.__lesson.exploreState.snapshot.cutaway.position)).toBe(0);
  expect(errors).toEqual([]);
});

test('fresh custom route with external images discloses hosts before loading; quarantine preserves data', async ({ page }) => {
  const errors = monitor(page);
  await blockCloudfront(page);
  const imageHits = [];
  await page.route('https://example.org/**', (route) => {
    imageHits.push(route.request().url());
    route.abort();
  });

  await ready(page);
  await openImportDialog(page);
  await page.locator('#lesson-import-source').fill(VISUAL_FIXTURE);
  await page.locator('#lesson-import-validate').click();
  await page.locator('#lesson-import-open').click();
  const customId = new URL(page.url()).searchParams.get('lesson');
  expect(customId).toMatch(/^custom-[0-9a-f]{12}$/);

  imageHits.length = 0;
  await ready(page, `?no-webgl=1&lesson=${customId}`, ['fallback']);
  await expect(page.locator('#atlas-workspace')).toBeVisible();
  expect(imageHits).toEqual([]);
  await page.locator('#lessons-trigger').click();
  await expect(page.locator('#custom-lessons')).toContainText('example.org');

  // Base-lesson override with external image also discloses hosts on fresh route reload.
  await page.evaluate(({ key, source }) => {
    localStorage.setItem(key, JSON.stringify({
      schemaVersion: 1,
      lessons: [{
        id: 'retina-to-v1',
        kind: 'override',
        baseLessonId: 'retina-to-v1',
        title: 'How visual fields cross',
        source,
        aiGenerated: false,
        updatedAt: Date.now(),
      }],
    }));
  }, { key: CUSTOM_KEY, source: VISUAL_FIXTURE });
  imageHits.length = 0;
  await ready(page, '?no-webgl=1&lesson=retina-to-v1', ['fallback']);
  await expect(page.locator('#atlas-workspace')).toBeVisible();
  expect(imageHits).toEqual([]);
  await page.locator('#lessons-trigger').click();
  await expect(page.locator('[data-lesson-id="retina-to-v1"]')).toContainText('example.org');

  // Corrupt envelope -> non-destructive quarantine keeps raw bytes until Full reset.
  await page.evaluate((k) => {
    localStorage.setItem(k, JSON.stringify({ schemaVersion: 99, lessons: [{ id: 'custom-deadbeefcafe' }] }));
  }, CUSTOM_KEY);
  await ready(page, '?no-webgl=1', ['fallback']);
  await page.locator('#lessons-trigger').click();
  await expect(page.locator('#lesson-drawer')).toContainText(/kept|paused|unreadable/i);
  const preserved = await page.evaluate((k) => localStorage.getItem(k), CUSTOM_KEY);
  expect(preserved).toContain('"schemaVersion":99');
  expect(errors).toEqual([]);
});

test('compact mobile 320x568 and 390x844 keep 44px targets and zero overflow with ?no-webgl=1 parity', async ({ page }) => {
  const errors = monitor(page);
  await blockCloudfront(page);

  for (const vp of [{ width: 320, height: 568 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(vp);
    await ready(page, '?no-webgl=1&lesson=retina-to-v1', ['fallback']);
    const metrics = await page.evaluate(() => {
      const ids = ['mode-atlas-btn', 'mode-lesson-btn', 'lesson-close-btn', 'lesson-actions-trigger', 'lessons-trigger', 'assistant-trigger'];
      const buttons = ids.map((id) => {
        const rect = document.getElementById(id).getBoundingClientRect();
        return { id, width: rect.width, height: rect.height };
      });
      return {
        overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        buttons,
      };
    });
    expect(metrics.overflow).toBe(0);
    for (const btn of metrics.buttons) {
      expect(btn.width, `${vp.width}px #${btn.id} width`).toBeGreaterThanOrEqual(44);
      expect(btn.height, `${vp.width}px #${btn.id} height`).toBeGreaterThanOrEqual(44);
    }
  }
  expect(errors).toEqual([]);
});
