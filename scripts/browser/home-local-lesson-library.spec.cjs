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

const MOCK_RUNTIME_ESM = `
export const DEFAULT_IDLE_UNLOAD_MS = 300000;
export const MAX_MANIFEST_BYTES = 1048576;
export const isExceptionsAvailable = () => true;
export const isJspiAvailable = () => true;
export const isRelaxedSimdAvailable = () => true;
export const isSharedGpuAvailable = () => false;
export const isSimdAvailable = () => true;
export const isWasmSupported = () => true;
export const isWebGpuAvailable = () => false;

function buildIntent(text) {
  const lower = String(text || '').toLowerCase();
  const side = /\\bleft\\b/.test(lower) && !/\\bright\\b/.test(lower)
    ? 'L'
    : (/\\bright\\b/.test(lower) && !/\\bleft\\b/.test(lower) ? 'R' : 'both');
  const entities = [];
  for (const id of ['region.broca', 'region.julich-001', 'tract.af', 'tract.slf3', 'region.lgn', 'region.v1', 'pathway.anterior', 'pathway.optic-radiation']) {
    if (lower.includes(id)) entities.push(id);
  }
  if (entities.length === 0) {
    if (/\\blgn\\b/.test(lower)) entities.push('region.lgn');
    if (/\\bv1\\b/.test(lower)) entities.push('region.v1');
    if (/optic\\s+radiation/.test(lower)) entities.push('pathway.optic-radiation');
    if (/retina|chiasm|anterior/.test(lower)) entities.push('pathway.anterior');
    if (/broca/.test(lower)) entities.push('region.broca', 'region.julich-001');
  }
  if (entities.length === 0) return { action: 'clarify', reason: 'Keeping closest grounded view.' };
  return { action: 'focus', entities, hemisphere: side, camera: null, keepCortex: true };
}

function buildPlan(userMsg) {
  const lower = String(userMsg || '').toLowerCase();
  if (/unicorn/.test(lower)) {
    return {
      lessonTitle: 'Atlas Coverage Exploration',
      slides: [{ title: 'Best-Effort Atlas View', viewPrompt: '', prompt: 'Explain honestly that this term is not in the Brain Atlas catalog.', ambiguous: true }],
    };
  }
  if (/broca/.test(lower) && /show it all together/.test(lower)) {
    return {
      lessonTitle: "Broca's area",
      slides: [{ title: 'Broca Together', viewPrompt: 'Show region.broca, region.julich-001, tract.af, tract.slf3', prompt: 'Combine Broca regions and connected tracts.' }],
    };
  }
  if (/broca/.test(lower)) {
    return {
      lessonTitle: "Broca's area",
      slides: [
        { title: 'Broca 44 & Area 45', viewPrompt: 'Show region.broca, region.julich-001', prompt: 'Explain Broca areas 44 and 45.' },
        { title: 'Connected Pathways', viewPrompt: 'Show region.broca, region.julich-001, tract.af, tract.slf3', prompt: 'Explain arcuate fasciculus and SLF3.' },
      ],
    };
  }
  if (/compare lgn and v1/.test(lower)) {
    return {
      lessonTitle: 'LGN vs V1',
      slides: [
        { title: 'LGN', viewPrompt: 'Show region.lgn', prompt: 'Explain LGN.' },
        { title: 'V1', viewPrompt: 'Show region.v1', prompt: 'Explain V1.' },
        { title: 'Comparing LGN & V1', viewPrompt: 'Show region.lgn, region.v1', prompt: 'Compare LGN and V1.' },
      ],
    };
  }
  if (/retina to v1/.test(lower)) {
    return {
      lessonTitle: 'Retina to V1 Pathway',
      slides: [
        { title: 'Retina & Optic Chiasm', viewPrompt: 'Show pathway.anterior', prompt: 'Explain schematic anterior pathway.' },
        { title: 'LGN & Optic Radiation', viewPrompt: 'Show region.lgn, pathway.optic-radiation', prompt: 'Explain thalamic relay.' },
        { title: 'Primary Visual Cortex (V1)', viewPrompt: 'Show region.v1', prompt: 'Explain arrival in V1.' },
      ],
    };
  }
  if (/show left v1/.test(lower)) {
    return { lessonTitle: 'Left V1', slides: [{ title: 'Left V1', viewPrompt: 'Show left region.v1', prompt: 'Explain left V1.' }] };
  }
  if (/show right v1/.test(lower)) {
    return { lessonTitle: 'Right V1', slides: [{ title: 'Right V1', viewPrompt: 'Show right region.v1', prompt: 'Explain right V1.' }] };
  }
  return { lessonTitle: 'Atlas View', slides: [{ title: 'Atlas Slide', viewPrompt: 'Show region.v1', prompt: 'Explain the visible structures.' }] };
}

export function createBrowserLlmRuntime() {
  let status = { state: 'idle', modelId: null, executionMode: null };
  return {
    getStatus: () => status,
    async load(opts = {}) {
      status = { state: 'ready', modelId: opts.modelId || 'lfm2.5-1.2b', executionMode: opts.executionMode || 'cpu' };
    },
    async unload() { status = { state: 'idle', modelId: null, executionMode: null }; },
    async unloadForContextLoss() { status = { state: 'idle', modelId: null, executionMode: null }; },
    abort() {},
    async generateStructured(messages) {
      const userMsg = Array.isArray(messages) ? (messages[messages.length - 1]?.content || '') : String(messages || '');
      return { value: { intent: buildIntent(userMsg), explanation: 'Updated 3D view.' }, rawText: '{}' };
    },
    async *chat(messages) {
      const userMsg = Array.isArray(messages) ? (messages[messages.length - 1]?.content || '') : String(messages || '');
      if (/^(?:Create a draft lesson for:|Insert slide\\(s\\) after current slide for:)/i.test(userMsg)) {
        yield { delta: JSON.stringify(buildPlan(userMsg)), done: true };
        return;
      }
      if (/unicorn|not in the brain atlas catalog/i.test(userMsg)) {
        yield { delta: 'Best-effort draft: this term is not in the Brain Atlas catalog. Showing the closest visual-system context.', done: true };
        return;
      }
      if (/quick check/i.test(userMsg)) {
        yield { delta: 'Quick check: which visible structure relays visual signals from the eye toward V1?', done: true };
        return;
      }
      yield { delta: 'Grounded atlas explanation based on the current displayed view.', done: true };
    },
  };
}
`;

async function mockLocalLlmRuntime(page) {
  const fulfill = (route) => route.fulfill({
    status: 200,
    contentType: 'application/javascript; charset=utf-8',
    body: MOCK_RUNTIME_ESM,
  });
  await page.route('**/src/llm/runtime.js*', fulfill);
  await page.route('**/assets/runtime-*.js*', fulfill);
}

async function createLessonFromAtlas(page, promptText) {
  await mockLocalLlmRuntime(page);
  await page.locator('#assistant-trigger').click();
  await expect(page.locator('#assistant-drawer')).toBeVisible();
  await expect(page.locator('#assistant-run-view')).toHaveText('Create lesson');
  await page.locator('#assistant-prompt').fill(promptText);
  await page.locator('#assistant-run-view').click();
  await expect(page.locator('#page-scroll')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('#app')).toHaveAttribute('data-lesson-edit-mode', 'true');
  await expect(page.locator('#lesson-working-banner')).toBeHidden({ timeout: 20_000 });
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

test('Atlas single prompt creates multi-slide auto-saved [DRAFT] lesson in Edit mode, flips to Read mode, and survives reload', async ({ page }) => {
  const errors = monitor(page);
  await blockCloudfront(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await ready(page);

  await openFullControls(page);
  await page.locator('#clip').evaluate((input) => {
    input.value = '27';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await closeViewerControls(page);

  await createLessonFromAtlas(page, 'Trace the pathway from retina to V1');
  await expect(page.locator('#assistant-drawer')).toBeHidden();
  await expect(page.locator('#lesson-status')).toBeVisible();
  const sceneCount = await page.evaluate(() => window.__lesson.presentation.scenes.length);
  expect(sceneCount).toBeGreaterThanOrEqual(3);

  const customId = new URL(page.url()).searchParams.get('lesson');
  expect(customId).toMatch(/^custom-[0-9a-f]{12}$/);
  expect(customId).not.toMatch(/retina|pathway|v1/i);

  // Done flips symmetrically to Read mode while preserving [DRAFT] and boundary callout
  await page.locator('#lesson-edit-toggle').click();
  await expect(page.locator('#app')).toHaveAttribute('data-lesson-edit-mode', 'false');
  await expect(page.locator('#lesson-edit-toggle')).toHaveText('Edit');
  await expect(page.locator('#lesson-edit-actions')).toBeHidden();
  await expect(page.locator('.scene-edit-footer').first()).toBeHidden();
  await expect(page.locator('#lesson-status')).toBeVisible();
  await expect(page.locator('#lesson-intro')).toContainText('AI-generated · may contain mistakes · unreviewed');

  // Atlas Home cutaway=27 remains untouched, and AI draft title is not interpolated in #announcer
  await page.locator('#mode-atlas-btn').click();
  expect(await page.evaluate(() => window.__lesson.exploreState.snapshot.cutaway.position)).toBe(27);
  await expect(page.locator('#announcer')).toHaveText('Switched to Atlas. Draft lesson remains ready to resume.');

  // Zero cookies and zero AI keys in storage
  const storageAudit = await page.evaluate(() => ({
    cookie: document.cookie,
    local: Object.keys(localStorage),
    session: Object.keys(sessionStorage),
  }));
  expect(storageAudit.cookie).toBe('');
  expect(storageAudit.session).toEqual([]);
  expect(storageAudit.local.every((k) => [CUSTOM_KEY, ATLAS_KEY, 'brain-atlas.saved-views'].includes(k))).toBe(true);

  await page.goto(new URL(`?lesson=${customId}`, BASE_URL).href);
  await page.waitForFunction(() => document.getElementById('app')?.dataset.state === 'ready');
  await expect(page.locator('#app')).toHaveAttribute('data-lesson-edit-mode', 'false');
  expect(await page.evaluate(() => window.__lesson.presentation.scenes.length)).toBe(sceneCount);
  expect(errors).toEqual([]);
});

test('Ambiguous Atlas prompt still enters a best-effort auto-saved [DRAFT] lesson in Edit mode', async ({ page }) => {
  const errors = monitor(page);
  await blockCloudfront(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await ready(page);

  await createLessonFromAtlas(page, 'Show the unicorn cortex');
  await expect(page.locator('#lesson-status')).toBeVisible();
  await expect(page.locator('#lesson-scenes')).toContainText(/not in the Brain Atlas catalog|Best-effort draft/i);
  const customId = new URL(page.url()).searchParams.get('lesson');
  expect(customId).toMatch(/^custom-[0-9a-f]{12}$/);
  expect(errors).toEqual([]);
});

test('Lessons starts in Read mode, Edit toggles symmetrically, inline Edit/Insert persist multi-slide edits, and Undo syncs storage', async ({ page }) => {
  const errors = monitor(page);
  await blockCloudfront(page);
  await page.setViewportSize({ width: 1280, height: 800 });

  // Read mode inside #assistant-drawer shows symmetric "Edit lesson" (never Edit slide / Insert slides)
  await mockLocalLlmRuntime(page);
  await ready(page, '?lesson=retina-to-v1');
  await expect(page.locator('#app')).toHaveAttribute('data-lesson-edit-mode', 'false');
  await expect(page.locator('#lesson-edit-toggle')).toHaveText('Edit');
  await expect(page.locator('#lesson-edit-actions')).toBeHidden();
  await page.locator('#assistant-trigger').click();
  await expect(page.locator('#assistant-enter-edit-btn')).toBeVisible();
  await expect(page.locator('#assistant-lesson-entry')).toBeHidden();
  await page.locator('#assistant-enter-edit-btn').click();
  await expect(page.locator('#app')).toHaveAttribute('data-lesson-edit-mode', 'true');
  await expect(page.locator('#lesson-edit-toggle')).toHaveText('Done');
  await expect(page.locator('#assistant-lesson-entry')).toBeVisible();
  const slide0Footer = page.locator('.lesson-scene[data-scene-index="0"] .scene-edit-footer');
  const slide1Footer = page.locator('.lesson-scene[data-scene-index="1"] .scene-edit-footer');
  await expect(slide0Footer.locator('[data-slide-action="edit"]')).toBeVisible();
  await expect(slide0Footer.locator('[data-slide-action="insert"]')).toBeVisible();
  await expect(slide1Footer.locator('[data-slide-action="edit"]')).toBeVisible();

  const initialCount = await page.evaluate(() => window.__lesson.presentation.scenes.length);
  const hasEntry = await page.evaluate(() => Boolean(window.__lesson.presentation.entryScene));
  const initialBlocks = initialCount + (hasEntry ? 1 : 0);

  // Close drawer (keep Local AI mode for multi-slide Insert slide)
  await page.keyboard.press('Escape');

  // Keyboard-only inline composer opens directly inside Slide 1 footer; Escape restores focus
  await slide0Footer.locator('[data-slide-action="edit"]').click();
  await expect(slide0Footer.locator('#lesson-inline-composer')).toBeVisible();
  await page.locator('#lesson-inline-cancel').focus();
  await page.keyboard.press('Escape');
  await expect(page.locator('#lesson-inline-composer')).toBeHidden();
  await expect(slide0Footer.locator('[data-slide-action="edit"]')).toBeFocused();

  // Inline Edit slide on Slide 1 -> Add a quick check; Undo edit appears ONLY on Slide 1
  await slide0Footer.locator('[data-slide-action="edit"]').click();
  await expect(slide0Footer.locator('#lesson-inline-composer')).toBeVisible();
  await page.locator('#lesson-inline-input').fill('Add a quick check');
  await page.locator('#lesson-inline-submit').click();
  await expect(page.locator('#lesson-status')).toBeVisible({ timeout: 20_000 });
  await expect(slide0Footer.locator('[data-slide-action="undo"]')).toBeVisible();
  await expect(slide0Footer.locator('[data-slide-action="undo"]')).toHaveText('Undo edit');
  await expect(slide1Footer.locator('[data-slide-action="undo"]')).toBeHidden();
  await expect(page.locator('#lesson-inline-undo-btn')).toBeHidden();
  const afterEdit = await page.evaluate((k) => {
    const rec = JSON.parse(localStorage.getItem(k))?.lessons?.find((l) => l.id === 'retina-to-v1');
    return {
      kind: rec?.kind,
      sceneBlocks: (rec?.source?.match(/^```atlas-scene$/gm) ?? []).length,
      hasCheck: /quick check/i.test(rec?.source ?? ''),
    };
  }, CUSTOM_KEY);
  expect(afterEdit).toEqual({ kind: 'override', sceneBlocks: initialBlocks, hasCheck: true });

  // Inline Insert slide on Slide 2 -> active scene stays on inserted slide; Undo insert appears ONLY on inserted slides
  await page.locator('#scene-next').click();
  await expect.poll(async () => page.evaluate(() => window.__lesson.navigation.activeIndex)).toBe(1);
  await slide1Footer.locator('[data-slide-action="insert"]').click();
  await expect(slide1Footer.locator('#lesson-inline-composer')).toBeVisible();
  await page.locator('#lesson-inline-input').fill('Compare LGN and V1');
  await page.locator('#lesson-inline-input').evaluate((input) => {
    input.focus();
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, repeat: true }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  });
  await expect.poll(async () => page.evaluate(() => window.__lesson.presentation.scenes.length), { timeout: 20_000 }).toBe(initialCount + 3);
  await expect(page.locator('#app')).toHaveAttribute('data-lesson-edit-mode', 'true');
  await expect(page.locator('#lesson-inline-composer')).toBeHidden();
  await expect(page.locator('#lesson-inline-status')).toBeHidden();
  await expect(slide1Footer.locator('[data-slide-action="insert"]')).toBeFocused();
  await expect.poll(async () => page.evaluate(() => window.__lesson.navigation.activeIndex)).toBe(2);
  await expect(slide1Footer.locator('[data-slide-action="undo"]')).toBeHidden();
  const insertedFooter = page.locator('.lesson-scene[data-scene-index="2"] .scene-edit-footer');
  await expect(insertedFooter.locator('[data-slide-action="undo"]')).toBeVisible();
  await expect(insertedFooter.locator('[data-slide-action="undo"]')).toHaveText('Undo insert (3 slides)');
  const afterInsert = await page.evaluate((k) => {
    const rec = JSON.parse(localStorage.getItem(k))?.lessons?.find((l) => l.id === 'retina-to-v1');
    return (rec?.source?.match(/^```atlas-scene$/gm) ?? []).length;
  }, CUSTOM_KEY);
  expect(afterInsert).toBe(initialBlocks + 3);

  // One Undo click reverts the entire 3-slide insertion
  await insertedFooter.locator('[data-slide-action="undo"]').click();
  await expect.poll(async () => page.evaluate(() => window.__lesson.presentation.scenes.length)).toBe(initialCount);
  const afterUndoInsert = await page.evaluate((k) => {
    const rec = JSON.parse(localStorage.getItem(k))?.lessons?.find((l) => l.id === 'retina-to-v1');
    return {
      sceneBlocks: (rec?.source?.match(/^```atlas-scene$/gm) ?? []).length,
      hasCheck: /quick check/i.test(rec?.source ?? ''),
    };
  }, CUSTOM_KEY);
  expect(afterUndoInsert).toEqual({ sceneBlocks: initialBlocks, hasCheck: true });

  // Second Undo on Slide 1 restores unmodified shipped retina-to-v1
  await slide0Footer.locator('[data-slide-action="undo"]').click();
  await expect(page.locator('#lesson-status')).toBeHidden();
  expect(await page.evaluate((k) => localStorage.getItem(k), CUSTOM_KEY)).toBeNull();

  // Base-lesson override reset from Lessons drawer
  await slide0Footer.locator('[data-slide-action="edit"]').click();
  await page.locator('#lesson-inline-input').fill('Add a quick check');
  await page.locator('#lesson-inline-submit').click();
  await expect(page.locator('#lesson-status')).toBeVisible({ timeout: 20_000 });
  await page.locator('#lessons-trigger').click();
  const baseCard = page.locator('[data-lesson-id="retina-to-v1"]');
  await baseCard.locator('[data-focus-key="reset:retina-to-v1"]').click();
  await baseCard.locator('.lesson-inline-confirm button.danger-action', { hasText: 'Reset' }).click();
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

  await page.locator('#scene-unlock-trigger').click();
  await expect(page.locator('#scene-unlock-trigger')).toHaveAttribute('aria-pressed', 'false');
  expect(await page.evaluate(() => Number(document.getElementById('clip').value))).toBe(authoredCutaway);

  await page.locator('#scene-unlock-trigger').click();
  await openFullControls(page);
  await page.locator('#clip').evaluate((input) => {
    input.value = '60';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await expect(page.locator('#clipV')).toHaveText('60%');
  await closeViewerControls(page);
  await page.locator('.lesson-scene.is-active .lesson-cue-trigger').first().click();
  await expect(page.locator('#scene-unlock-trigger')).toHaveAttribute('aria-pressed', 'false');
  expect(await page.evaluate(() => Number(document.getElementById('clip').value))).toBe(authoredCutaway);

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

  await ready(page);
  await createLessonFromAtlas(page, 'Show left V1');
  const seededId = new URL(page.url()).searchParams.get('lesson');

  await ready(page);
  const beforeCount = await page.evaluate((k) => JSON.parse(localStorage.getItem(k)).lessons.length, CUSTOM_KEY);
  expect(beforeCount).toBe(1);

  await createLessonFromAtlas(page, 'Show right V1');
  await page.locator('#lesson-inline-undo-btn').click();
  await expect(page.locator('#atlas-workspace')).toBeVisible();
  const afterIds = await page.evaluate((k) => JSON.parse(localStorage.getItem(k)).lessons.map((l) => l.id), CUSTOM_KEY);
  expect(afterIds).toEqual([seededId]);
  expect(errors).toEqual([]);
});

test('Lessons drawer Rename keeps opaque ID, Delete removes one lesson, Download uses title slug, Full reset clears lessons and optionally Atlas', async ({ page }) => {
  test.setTimeout(90_000);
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

  await createLessonFromAtlas(page, 'Show left V1');
  const lessonId = new URL(page.url()).searchParams.get('lesson');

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

  await page.locator('#mode-atlas-btn').click();
  await createLessonFromAtlas(page, 'Show right V1');
  const disposableId = new URL(page.url()).searchParams.get('lesson');
  await page.locator('#lessons-trigger').click();
  const disposableCard = page.locator('#custom-lessons .lesson-entry-card').filter({
    has: page.locator(`[data-focus-key="delete:${disposableId}"]`),
  });
  await disposableCard.locator(`[data-focus-key="delete:${disposableId}"]`).click();
  await disposableCard.locator('.lesson-inline-confirm button.danger-action', { hasText: 'Delete' }).click();
  await expect(page.locator('#custom-lessons')).toContainText('Renamed Study Guide');
  expect(await page.evaluate((k) => JSON.parse(localStorage.getItem(k)).lessons.length, CUSTOM_KEY)).toBe(1);
  await page.keyboard.press('Escape');

  await page.locator('#lessons-trigger').click();
  await page.locator('#lessons-full-reset-trigger').click();
  await expect(page.locator('#full-reset-atlas-checkbox')).not.toBeChecked();
  await page.locator('#full-reset-confirm').click();
  await expect(page.locator('#atlas-workspace')).toBeVisible();
  expect(await page.evaluate(() => window.__lesson.exploreState.snapshot.cutaway.position)).toBe(31);
  expect(await page.evaluate((k) => localStorage.getItem(k), CUSTOM_KEY)).toBeNull();

  await page.locator('#lessons-trigger').click();
  await page.locator('#lessons-full-reset-trigger').click();
  await page.locator('#full-reset-atlas-checkbox').check();
  await page.locator('#full-reset-confirm').click();
  await expect(page.locator('#full-reset-dialog')).toBeHidden();
  expect(await page.evaluate(() => window.__lesson.exploreState.snapshot.cutaway.position)).toBe(0);
  expect(errors).toEqual([]);
});

test('fresh custom and base-override routes disclose external image hosts before loading; quarantine preserves data', async ({ page }) => {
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

test('compact mobile 320x568, 390x844, and 768x1024 keep 44px targets, zero overflow, and reachable sticky edit bar after scroll', async ({ page }) => {
  const errors = monitor(page);
  await blockCloudfront(page);

  for (const vp of [{ width: 320, height: 568 }, { width: 390, height: 844 }, { width: 768, height: 1024 }]) {
    await page.setViewportSize(vp);
    await ready(page, '?no-webgl=1&lesson=retina-to-v1', ['fallback']);
    await page.locator('#lesson-edit-toggle').click();
    await expect(page.locator('#app')).toHaveAttribute('data-lesson-edit-mode', 'true');
    // Scroll down to Slide 1 bottom footer and confirm controls stay unoccluded with >= 44px targets
    const slide1Footer = page.locator('.lesson-scene[data-scene-index="1"] .scene-edit-footer');
    await slide1Footer.scrollIntoViewIfNeeded();
    await page.waitForTimeout(80);
    const metrics = await page.evaluate(() => {
      const ids = [
        'mode-atlas-btn',
        'mode-lesson-btn',
        'lesson-close-btn',
        'lesson-actions-trigger',
        'lessons-trigger',
        'assistant-trigger',
        'lesson-edit-toggle',
      ];
      const buttons = ids.map((id) => {
        const el = document.getElementById(id);
        const rect = el.getBoundingClientRect();
        const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
        return {
          id,
          width: rect.width,
          height: rect.height,
          reachable: Boolean(hit && (hit === el || el.contains(hit))),
          hitId: hit?.id || hit?.tagName || 'none',
        };
      });
      const slideFooterBtns = Array.from(
        document.querySelectorAll('.lesson-scene[data-scene-index="1"] .scene-edit-footer button:not([hidden])'),
      ).map((el) => {
        const rect = el.getBoundingClientRect();
        const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
        return {
          id: `slide1:${el.dataset.slideAction}`,
          width: rect.width,
          height: rect.height,
          reachable: Boolean(hit && (hit === el || el.contains(hit))),
          hitId: hit?.id || hit?.tagName || 'none',
        };
      });
      return {
        overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        buttons: [...buttons, ...slideFooterBtns],
      };
    });
    expect(metrics.overflow).toBe(0);
    for (const btn of metrics.buttons) {
      expect(btn.width, `${vp.width}px #${btn.id} width`).toBeGreaterThanOrEqual(44);
      expect(btn.height, `${vp.width}px #${btn.id} height`).toBeGreaterThanOrEqual(44);
      if (btn.id.startsWith('lesson-edit-') || btn.id.startsWith('slide1:')) {
        expect(btn.reachable, `${vp.width}px #${btn.id} occluded by ${btn.hitId}`).toBe(true);
      }
    }
    await slide1Footer.locator('[data-slide-action="edit"]').click();
    await expect(slide1Footer.locator('#lesson-inline-composer')).toBeVisible();
    await page.locator('#lesson-inline-cancel').click();
    await expect(page.locator('#lesson-inline-composer')).toBeHidden();
  }
  expect(errors).toEqual([]);
});

test('Broca explanation creates 2 slides and inserting "show it all together" adds 1 combined Broca slide', async ({ page }) => {
  const errors = monitor(page);
  await blockCloudfront(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await ready(page);

  await createLessonFromAtlas(page, 'Explain the Broca area');
  await expect.poll(() => page.evaluate(() => window.__lesson.presentation.scenes.length)).toBe(2);
  await expect(page.locator('#lesson-inline-undo-btn')).toBeVisible();
  await expect(page.locator('#lesson-inline-undo-btn')).toHaveText('Undo draft lesson');

  // Insert slide from Slide 2 bottom footer
  const slide2Footer = page.locator('.lesson-scene[data-scene-index="1"] .scene-edit-footer');
  await slide2Footer.scrollIntoViewIfNeeded();
  await slide2Footer.locator('[data-slide-action="insert"]').click();
  await expect(slide2Footer.locator('#lesson-inline-composer')).toBeVisible();
  await page.locator('#lesson-inline-input').fill('show it all together');
  await page.locator('#lesson-inline-submit').click();

  await expect.poll(() => page.evaluate(() => window.__lesson.presentation.scenes.length), { timeout: 20_000 }).toBe(3);
  const slide3Entities = await page.evaluate(() => window.__lesson.presentation.scenes[2].snapshot.visibility.entities);
  for (const id of ['region.broca', 'region.julich-001', 'tract.af', 'tract.slf3']) {
    expect(slide3Entities, `Expected Slide 3 to show ${id}`).toContain(id);
  }
  const slide3Title = await page.evaluate(() => window.__lesson.presentation.scenes[2].title);
  expect(slide3Title).not.toMatch(/retina|optic\s+chiasm|visual\s+system/i);

  // Undo insert shows strictly on Slide 3's footer (NOT Slide 2 or top bar)
  const slide3Footer = page.locator('.lesson-scene[data-scene-index="2"] .scene-edit-footer');
  await expect(slide3Footer.locator('[data-slide-action="undo"]')).toBeVisible();
  await expect(slide3Footer.locator('[data-slide-action="undo"]')).toHaveText('Undo insert');
  await expect(slide2Footer.locator('[data-slide-action="undo"]')).toBeHidden();
  await expect(page.locator('#lesson-inline-undo-btn')).toBeHidden();
  expect(errors).toEqual([]);
});

test('scrolling within a lesson mid-request surfaces inline stale message and preserves typed text', async ({ page }) => {
  const errors = monitor(page);
  let releaseCf;
  const cfGate = new Promise((resolve) => { releaseCf = resolve; });
  let markCfHit;
  const cfHit = new Promise((resolve) => { markCfHit = resolve; });
  let gatedOnce = false;
  await page.route('https://d1cnhgeb5miioy.cloudfront.net/**', async (route) => {
    if (!gatedOnce) {
      gatedOnce = true;
      markCfHit();
      await cfGate;
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
  });

  await page.setViewportSize({ width: 1280, height: 800 });
  await ready(page, '?lesson=retina-to-v1');
  await page.locator('#lesson-edit-toggle').click();
  await expect(page.locator('#app')).toHaveAttribute('data-lesson-edit-mode', 'true');
  const slide0Footer = page.locator('.lesson-scene[data-scene-index="0"] .scene-edit-footer');
  await slide0Footer.locator('[data-slide-action="edit"]').click();
  await expect(slide0Footer.locator('#lesson-inline-composer')).toBeVisible();
  await page.locator('#lesson-inline-input').fill('Add a quick check');
  await page.locator('#lesson-inline-submit').click();

  await cfHit;
  await expect(page.locator('#lesson-inline-submit')).toBeDisabled();
  await page.locator('#scene-next').click();
  releaseCf();

  const expected = 'The active view or slide changed before generation started';
  await expect(page.locator('#lesson-inline-status')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('#lesson-inline-status')).toContainText(expected);
  await expect(page.locator('#announcer')).toContainText(expected);
  await expect(page.locator('#lesson-inline-composer')).toBeVisible();
  await expect(page.locator('#lesson-inline-input')).toHaveValue('Add a quick check');
  await expect(page.locator('#lesson-inline-submit')).toBeEnabled();
  expect(await page.evaluate((k) => localStorage.getItem(k), CUSTOM_KEY)).toBeNull();
  expect(errors).toEqual([]);
});

test('instant mode switches Atlas prompt to Update view and requires local AI for Insert slide while Edit slide stays available', async ({ page }) => {
  const errors = monitor(page);
  await blockCloudfront(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await ready(page);

  await page.locator('#assistant-trigger').click();
  await expect(page.locator('#assistant-run-view')).toHaveText('Create lesson');
  await page.locator('#assistant-prompt').fill('Show memory regions');
  await page.locator('#assistant-run-view').click();

  await expect(page.locator('#assistant-run-view')).toHaveText('Update view', { timeout: 20_000 });
  await expect(page.locator('#assistant-prompt')).toHaveValue('Show memory regions');
  await page.locator('#assistant-settings-toggle').click();
  await expect(page.locator('#assistant-instant-mode-toggle')).toBeVisible();
  await page.locator('#assistant-settings-toggle').click();

  await page.locator('#assistant-run-view').click();
  await expect(page.locator('#atlas-workspace')).toBeVisible();
  await expect(page.locator('#assistant-prompt')).toHaveValue('', { timeout: 20_000 });
  await page.keyboard.press('Escape');

  await ready(page, '?lesson=retina-to-v1');
  await page.locator('#lesson-edit-toggle').click();
  const slide0Footer = page.locator('.lesson-scene[data-scene-index="0"] .scene-edit-footer');
  await slide0Footer.locator('[data-slide-action="insert"]').click();
  await page.locator('#lesson-inline-input').fill('Compare LGN and V1');
  await page.locator('#lesson-inline-submit').click();
  await expect(page.locator('#lesson-inline-status')).toContainText(/local AI model/i, { timeout: 20_000 });
  await expect(page.locator('#lesson-inline-input')).toHaveValue('Compare LGN and V1');

  await page.locator('#lesson-inline-cancel').click();
  await slide0Footer.locator('[data-slide-action="edit"]').click();
  await page.locator('#lesson-inline-input').fill('Add a quick check');
  await page.locator('#lesson-inline-submit').click();
  await expect(page.locator('#lesson-status')).toBeVisible({ timeout: 20_000 });
  expect(errors).toEqual([]);
});
