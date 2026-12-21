const { test, expect } = require('@playwright/test');

const { BASE_URL, monitor } = require('./helpers.cjs');
const HAS_DEV_HOOKS = process.env.PRODUCTION_PREVIEW !== '1';

async function ready(page, viewport = { width: 1440, height: 900 }, path = '') {
  await page.setViewportSize(viewport);
  await page.goto(new URL(path, BASE_URL).href);
  await page.waitForFunction(() => ['ready', 'fallback'].includes(document.getElementById('app')?.dataset.state));
}

async function openInspectableList(page) {
  const disclosure = page.locator('#anatomy-browser');
  if (!await disclosure.evaluate(element => element.open)) {
    await disclosure.locator(':scope > summary').click();
  }
}

test('catalog search finds common names and atlas terms while exposing hidden results', async ({ page }) => { // Tests INV-36, INV-41
  const errors = monitor(page);
  await ready(page);
  await openInspectableList(page);
  const search = page.locator('#anatomy-search');
  await expect(search).toBeVisible();

  await search.fill('lateral geniculate');
  await expect(page.locator('#anatomy-options [data-catalog-id]')).toHaveCount(1);
  await expect(page.locator('#anatomy-options [data-catalog-id="region.lgn"]')).toContainText('Available in current view');

  await search.fill('hOc4la');
  await expect(page.locator('#anatomy-options [data-catalog-id]')).toHaveCount(1);
  await expect(page.locator('#anatomy-options [data-catalog-id="region.loa"]')).toContainText('LOC-a');

  await search.fill('region.v1');
  const viewer = page.locator('#viewer-console');
  if (!await viewer.evaluate(element => element.open)) await viewer.locator(':scope > summary').click();
  await page.locator('#viewer-full-controls > summary').click();
  await page.locator('#layers button').filter({ hasText: 'Early / shared' }).first().click();
  const v1Toggle = page.locator('#layers .layer-entity-toggle').filter({ hasText: /^V1$/ });
  await v1Toggle.click();
  const v1 = page.locator('#anatomy-options [data-catalog-id="region.v1"]');
  await expect(v1).toContainText('Hidden in current view');
  await expect(v1).toHaveAttribute('aria-disabled', 'true');
  await v1.focus();
  await v1.press('Enter');
  await expect(page.locator('#anatomy-inspector')).toBeHidden();

  await v1Toggle.click();
  await expect(v1).toHaveAttribute('aria-disabled', 'false');
  await v1.focus();
  await expect(page.locator('#anatomy-preview')).toHaveText('V1');
  await v1.click();
  await expect(page.locator('#anatomy-inspector-title')).toHaveText('Primary visual cortex (V1)');
  expect(errors).toEqual([]);
});

test('DOM focus previews anatomy and wide explicit activation opens cited nonmodal details', async ({ page }) => { // Tests INV-41
  const errors = monitor(page);
  await ready(page);
  const snapshot = HAS_DEV_HOOKS
    ? await page.evaluate(() => window.__lesson.exploreState.snapshot)
    : null;
  await openInspectableList(page);
  await expect(page.locator('#anatomy-options button[data-inspectable-id]')).toHaveCount(51);
  await expect(page.locator('#anatomy-options [data-catalog-id="layer.cortex"]')).toContainText('Anatomy details not yet available');
  const ofcOption = page.locator('#anatomy-options [data-catalog-id="region.ofc"]');
  await expect(ofcOption).toContainText('Available in current view');
  await ofcOption.click();
  const ofcInspector = page.locator('#anatomy-inspector');
  await expect(ofcInspector).toBeVisible();
  await expect(ofcInspector.locator('.anatomy-inspector-anatomy h3')).toHaveText('What it does');
  await expect(ofcInspector.locator('.anatomy-atlas-footnote')).toBeVisible();
  await expect(ofcInspector.locator('details.anatomy-inspector-provenance')).not.toHaveAttribute('open', '');
  const wideNoOverlap = await page.evaluate(() => {
    const ms = document.getElementById('model-sources-trigger').getBoundingClientRect();
    const ins = document.getElementById('anatomy-inspector').getBoundingClientRect();
    return { modelSourcesRight: ms.right, inspectorLeft: ins.left };
  });
  expect(wideNoOverlap.modelSourcesRight).toBeLessThanOrEqual(wideNoOverlap.inspectorLeft);
  await page.locator('#anatomy-inspector-close').click();
  await expect(ofcOption).toBeFocused();
  await openInspectableList(page);

  const lgn = page.locator('#anatomy-options [data-inspectable-id="region.lgn"]');
  await lgn.focus();
  await expect(page.locator('#anatomy-preview')).toBeVisible();
  await expect(page.locator('#anatomy-preview')).toHaveText('LGN');
  if (HAS_DEV_HOOKS) {
    expect(await page.evaluate(() => window.__view.inspector.highlightedId)).toBe('region.lgn');
  }

  await lgn.click();
  expect(await page.locator('#anatomy-browser').getAttribute('open')).toBeNull();
  const inspector = page.locator('#anatomy-inspector');
  await expect(inspector).toBeVisible();
  await expect(page.locator('#anatomy-inspector-title')).toHaveText('Lateral geniculate nucleus (LGN)');
  await expect(inspector).not.toHaveAttribute('role', 'dialog');
  await expect(inspector.locator('.anatomy-inspector-anatomy')).toBeVisible();
  await expect(inspector.locator('.anatomy-inspector-anatomy')).toContainText('What it does');
  const lgnProvenance = inspector.locator('details.anatomy-inspector-provenance');
  await expect(lgnProvenance).not.toHaveAttribute('open', '');
  await expect(inspector.locator('.anatomy-inspector-shown')).toBeHidden();
  await lgnProvenance.locator(':scope > summary.anatomy-inspector-provenance-summary').click();
  await expect(lgnProvenance).toHaveAttribute('open', '');
  await expect(inspector.locator('.anatomy-inspector-shown')).toBeVisible();
  await expect(inspector).toContainText('Shown here');
  await expect(inspector).toContainText('Literature curated');
  await expect(page.locator('.anatomy-inspector-anatomy-sources a[href^="https://doi.org/"]')).toHaveCount(1);
  if (HAS_DEV_HOOKS) {
    expect(await page.evaluate(() => window.__lesson.exploreState.snapshot)).toEqual(snapshot);
  }

  await page.locator('#anatomy-inspector-close').click();
  await expect(lgn).toBeFocused();

  await openInspectableList(page);
  const ilf = page.locator('#anatomy-options [data-inspectable-id="tract.ilf"]');
  await ilf.click();
  await expect(page.locator('#anatomy-inspector-context')).toHaveText('Association bundle');
  await expect(inspector.locator('.anatomy-inspector-anatomy')).toBeVisible();
  await expect(inspector.locator('.anatomy-inspector-anatomy')).toContainText('What it does');
  const ilfProvenance = inspector.locator('details.anatomy-inspector-provenance');
  await expect(ilfProvenance).not.toHaveAttribute('open', '');
  await ilfProvenance.locator(':scope > summary.anatomy-inspector-provenance-summary').click();
  await expect(ilfProvenance).toHaveAttribute('open', '');
  await expect(inspector.locator('.anatomy-inspector-shown')).toBeVisible();
  await expect(inspector).toContainText('Displayed dataset');
  await expect(inspector).toContainText('Displayed endpoint proximity');
  await expect(inspector).toContainText('Qualified');
  await expect(inspector).toContainText('Low confidence');
  await expect(inspector).toContainText('STS2');
  await expect(page.locator('#anatomy-inspector a[href*="PMC7615246"]').first()).toBeVisible();
  await expect(page.locator('.anatomy-inspector-anatomy-sources a[href^="https://doi.org/"]').first()).toBeVisible();
  await page.locator('#anatomy-inspector-close').click();
  await expect(ilf).toBeFocused();

  await page.locator('#lessons-trigger').click();
  await page.locator('[data-start-lesson="retina-to-v1"]').click();
  await expect(page.locator('#anatomy-inspector')).toBeHidden();
  await expect(page.locator('#anatomy-preview')).toBeHidden();
  if (HAS_DEV_HOOKS) {
    expect(await page.evaluate(() => window.__view.inspector.highlightedId)).toBe(null);
  }
  await openInspectableList(page);
  const lessonLgn = page.locator('#anatomy-options [data-inspectable-id="region.lgn"]');
  await lessonLgn.click();
  const lessonNote = page.locator('#anatomy-inspector .anatomy-inspector-lesson-note');
  await expect(lessonNote).toBeVisible();
  await expect(lessonNote).toContainText('In this lesson');
  await expect(lessonNote).toContainText(/Six-layer thalamic relay/i);
  await page.locator('#anatomy-inspector-close').click();
  expect(errors).toEqual([]);
});

test('compact anatomy details contain focus, restore the invoker, and clear hidden owners', async ({ page }) => { // Tests INV-42, FAIL-37
  const errors = monitor(page);
  await ready(page, { width: 390, height: 844 });
  await openInspectableList(page);
  const eye = page.locator('#anatomy-options [data-inspectable-id="landmark.eye-left"]');
  await eye.click();

  const inspector = page.locator('#anatomy-inspector');
  await expect(inspector).toBeVisible();
  await expect(inspector).toHaveAttribute('role', 'dialog');
  await expect(inspector).toHaveAttribute('aria-modal', 'true');
  expect(await inspector.evaluate(element => element.matches(':modal'))).toBe(true);
  await expect(page.locator('#anatomy-inspector-close')).toBeFocused();
  const provenanceSummary = inspector.locator('summary.anatomy-inspector-provenance-summary');
  const provenance = inspector.locator('details.anatomy-inspector-provenance');
  await page.keyboard.press('Tab');
  await expect(provenanceSummary).toBeFocused();
  expect(await page.evaluate(() => !document.getElementById('app').contains(document.activeElement))).toBe(true);
  await page.keyboard.press('Enter');
  await expect(provenance).toHaveAttribute('open', '');
  await page.keyboard.press('Tab');
  await expect(inspector.locator('a[href]').first()).toBeFocused();
  expect(await page.evaluate(() => !document.getElementById('app').contains(document.activeElement))).toBe(true);
  await inspector.locator('a[href]').last().focus();
  await page.keyboard.press('Tab');
  expect(await page.evaluate(() => !document.getElementById('app').contains(document.activeElement))).toBe(true);
  await inspector.locator('a[href]').first().focus();
  await page.keyboard.press('Shift+Tab');
  await expect(provenanceSummary).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(page.locator('#anatomy-inspector-close')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(eye).toBeFocused();
  expect(await inspector.evaluate(element => element.matches(':modal'))).toBe(false);

  const viewer = page.locator('#viewer-console');
  if (!await viewer.evaluate(element => element.open)) await viewer.locator(':scope > summary').click();
  await page.locator('#viewer-full-controls > summary').click();
  const anterior = page.locator('#layers input[data-id="anterior"]');
  await anterior.uncheck();
  await expect(page.locator('#anatomy-options [data-inspectable-id^="landmark."][aria-disabled="true"]')).toHaveCount(3);
  await expect(page.locator('#anatomy-preview')).toBeHidden();
  if (HAS_DEV_HOOKS) {
    expect(await page.evaluate(() => window.__view.inspector.highlightedId)).toBe(null);
  }
  expect(errors).toEqual([]);
});

test('no-WebGL Atlas retains semantic anatomy names, status, limitations, and citations', async ({ page }) => { // Tests INV-43
  const errors = monitor(page);
  await ready(page, { width: 390, height: 844 }, '?no-webgl=1');
  await expect(page.locator('#stage-fallback')).toBeVisible();
  await openInspectableList(page);
  await page.getByLabel('Search anatomy').fill('optic chiasm');
  await expect(page.locator('#anatomy-options [data-inspectable-id="landmark.optic-chiasm"]')).toContainText('3D unavailable; text details only');
  await page.locator('#anatomy-options [data-inspectable-id="landmark.optic-chiasm"]').click();
  const inspector = page.locator('#anatomy-inspector');
  await expect(inspector).toBeVisible();
  await expect(inspector.locator('.anatomy-inspector-anatomy')).toContainText(/uncrossed temporal-retinal/i);
  const provenance = inspector.locator('details.anatomy-inspector-provenance');
  await expect(provenance).not.toHaveAttribute('open', '');
  await expect(provenance.locator(':scope > summary.anatomy-inspector-provenance-summary')).toContainText('Representation (schematic), limits & sources');
  await provenance.locator(':scope > summary.anatomy-inspector-provenance-summary').click();
  await expect(inspector).toContainText('Schematic');
  await expect(inspector.locator('a[href="https://doi.org/10.1152/physrev.2001.81.4.1393"]')).toHaveCount(3);
  expect(await page.locator('canvas').count()).toBe(0);
  expect(errors).toEqual([]);
});

test('wide open inspector updates entityNotes live across scenes and clears/restores across Explore', async ({ page }) => {
  const errors = monitor(page);
  await ready(page, { width: 1280, height: 800 });
  const filler = Array.from({ length: 10 }, (_, i) => `Paragraph ${i + 1} providing vertical reading distance so each scene occupies its own distinct scroll region inside the wide lesson reader.`).join('\n\n');
  const localLesson = [
    '---',
    'id: entity-note-sync-test',
    'title: "Entity Note Sync Test"',
    'schema: 2',
    'status: draft',
    'summary: "Regression fixture for live scene-level entityNotes updates."',
    'entityNotes:',
    '  - entity: region.v1',
    '    note: "Lesson default V1 note"',
    '  - entity: pathway.anterior',
    '    note: "Owner pathway fallback note"',
    '---',
    '',
    '```atlas-scene',
    'id: scene-one',
    'title: "Scene One"',
    'visual: atlas',
    'camera: home',
    'show: [pathway.anterior, region.lgn, region.v1]',
    'fidelity: [fidelity.anterior-pathway, fidelity.julich-regions]',
    'entityNotes:',
    '  - entity: region.lgn',
    '    note: "Scene 1 LGN note"',
    'controls: { mode: look }',
    'layout: dominant',
    '```',
    '',
    '## Scene One',
    '',
    filler,
    '',
    '```atlas-scene',
    'id: scene-two',
    'title: "Scene Two"',
    'visual: atlas',
    'camera: home',
    'show: [pathway.anterior, region.lgn, region.v1]',
    'fidelity: [fidelity.anterior-pathway, fidelity.julich-regions]',
    'entityNotes:',
    '  - entity: region.lgn',
    '    note: "Scene 2 LGN note expanded across multiple lines to force a substantial height increase above the collapsed provenance section while keeping focus and scroll anchored on the inspected provenance link below."',
    'controls: { mode: look }',
    'layout: dominant',
    '```',
    '',
    '## Scene Two',
    '',
    filler,
    '',
    '```atlas-scene',
    'id: scene-three',
    'title: "Scene Three"',
    'visual: atlas',
    'camera: home',
    'show: [pathway.anterior, region.lgn, region.v1]',
    'fidelity: [fidelity.anterior-pathway, fidelity.julich-regions]',
    'controls: { mode: look }',
    'layout: dominant',
    '```',
    '',
    '## Scene Three',
    '',
    filler,
    '',
  ].join('\n');

  await page.locator('#lesson-import-trigger').click();
  await page.locator('#lesson-import-source').fill(localLesson);
  await page.locator('#lesson-import-validate').click();
  await expect(page.locator('#lesson-import-open')).toBeEnabled();
  await page.locator('#lesson-import-open').click();

  await expect(page.locator('#scene-count')).toContainText('Scene 1 of 3');
  await openInspectableList(page);
  await page.locator('#anatomy-options [data-inspectable-id="region.lgn"]').click();
  const inspector = page.locator('#anatomy-inspector');
  const note = inspector.locator('.anatomy-inspector-lesson-note');
  const provenance = inspector.locator('details.anatomy-inspector-provenance');
  await expect(note).toContainText('Scene 1 LGN note');
  await expect(provenance.locator(':scope > summary.anatomy-inspector-provenance-summary')).toContainText('Representation, limits & sources');

  // At 1280×800 the wide nonmodal inspector must not overlap top stage actions or bottom transport buttons.
  const overlap = await page.evaluate(() => {
    const ins = document.getElementById('anatomy-inspector').getBoundingClientRect();
    const hits = (id) => {
      const el = document.getElementById(id);
      if (!el) return false;
      const r = el.getBoundingClientRect();
      return !(r.right <= ins.left || r.left >= ins.right || r.bottom <= ins.top || r.top >= ins.bottom);
    };
    return {
      explore: hits('explore-scene-trigger'),
      sources: hits('model-sources-trigger'),
      next: hits('scene-next'),
    };
  });
  expect(overlap).toEqual({ explore: false, sources: false, next: false });

  await provenance.locator(':scope > summary.anatomy-inspector-provenance-summary').click();
  await expect(provenance).toHaveAttribute('open', '');

  const scrollToScene = async (id) => {
    await page.evaluate((sceneId) => {
      const surface = document.getElementById('page-scroll');
      const card = document.getElementById(sceneId);
      const top = card.getBoundingClientRect().top - surface.getBoundingClientRect().top + surface.scrollTop;
      surface.scrollTo({ top, behavior: 'instant' });
      surface.dispatchEvent(new Event('scroll'));
    }, id);
  };

  // Focus a provenance link and scroll down, then verify a scroll-driven note-height change (Scene 1 -> Scene 2) preserves focus and scroll.
  const firstProvLink = provenance.locator('a[href]').first();
  await firstProvLink.scrollIntoViewIfNeeded();
  await firstProvLink.focus();
  await expect(firstProvLink).toBeFocused();
  const scrollBeforeNoteGrowth = await inspector.evaluate((el) => el.scrollTop);
  await scrollToScene('scene-scene-two');
  await expect(page.locator('#scene-count')).toContainText('Scene 2 of 3');
  await expect(note).toContainText('Scene 2 LGN note expanded');
  await expect(provenance).toHaveAttribute('open', '');
  await expect(firstProvLink).toBeFocused();
  const scrollAfterNoteGrowth = await inspector.evaluate((el) => el.scrollTop);
  expect(scrollAfterNoteGrowth).toBeGreaterThanOrEqual(scrollBeforeNoteGrowth);

  // Clicking #scene-next cleanly while the wide inspector stays open advances to Scene 3 without interception.
  await page.locator('#scene-next').click();
  await expect(page.locator('#scene-count')).toContainText('Scene 3 of 3');
  await expect(note).toHaveCount(0);
  await expect(provenance).toHaveAttribute('open', '');

  // Verify owner-entity fallback (landmark.eye-left -> pathway.anterior) and lesson-level entityNotes fallback on Scene 3.
  await page.locator('#anatomy-inspector-close').click();
  await openInspectableList(page);
  await page.locator('#anatomy-options [data-inspectable-id="landmark.eye-left"]').click();
  await expect(inspector.locator('.anatomy-inspector-lesson-note')).toContainText('Owner pathway fallback note');
  await page.locator('#anatomy-inspector-close').click();
  await openInspectableList(page);
  await page.locator('#anatomy-options [data-inspectable-id="region.v1"]').click();
  await expect(inspector.locator('.anatomy-inspector-lesson-note')).toContainText('Lesson default V1 note');

  await page.locator('#anatomy-inspector-close').click();
  await page.evaluate(() => {
    const surface = document.getElementById('page-scroll');
    surface.scrollTo({ top: 0, behavior: 'instant' });
    surface.dispatchEvent(new Event('scroll'));
  });
  await expect(page.locator('#scene-count')).toContainText('Scene 1 of 3');

  await page.locator('#explore-scene-trigger').click();
  await expect(page.locator('#return-to-lesson')).toBeVisible();
  await openInspectableList(page);
  await page.locator('#anatomy-options [data-inspectable-id="region.lgn"]').click();
  await expect(inspector.locator('.anatomy-inspector-lesson-note')).toHaveCount(0);
  await page.locator('#anatomy-inspector-close').click();

  await page.locator('#return-to-lesson').click();
  await openInspectableList(page);
  await page.locator('#anatomy-options [data-inspectable-id="region.lgn"]').click();
  await expect(inspector.locator('.anatomy-inspector-lesson-note')).toContainText('Scene 1 LGN note');
  expect(errors).toEqual([]);
});

test('raw canvas mouse and touch use the same preview with staged touch activation', async ({ page, context, browserName }) => { // Tests INV-44
  test.skip(!HAS_DEV_HOOKS, 'production builds intentionally omit raycast diagnostics');
  test.skip(browserName !== 'chromium', 'real touch injection is Chromium-only');
  const errors = monitor(page);
  await ready(page, { width: 1200, height: 800 });
  await page.waitForTimeout(1100);
  const hit = await page.evaluate(() => {
    const canvas = document.querySelector('#stage canvas');
    const rect = canvas.getBoundingClientRect();
    for (let y = rect.top + 20; y < rect.bottom - 20; y += 12) {
      for (let x = rect.left + 20; x < rect.right - 20; x += 12) {
        const result = window.__view.inspector.pickAt(x, y);
        if (result) return { x, y, id: result.id };
      }
    }
    return null;
  });
  expect(hit).not.toBeNull();

  await page.mouse.move(hit.x, hit.y);
  await expect(page.locator('#anatomy-preview')).toBeVisible();
  const currentHit = await page.evaluate(({ x, y }) => window.__view.inspector.pickAt(x, y), hit);
  expect(await page.evaluate(() => window.__view.inspector.highlightedId)).toBe(currentHit.id);
  await page.mouse.click(hit.x, hit.y);
  await expect(page.locator('#anatomy-inspector')).toBeVisible();
  await page.locator('#anatomy-inspector-close').click();

  await page.evaluate(() => document.getElementById('anatomy-preview').click());
  await page.locator('#anatomy-inspector-close').click();
  const empty = await page.evaluate(() => {
    const rect = document.querySelector('#stage canvas').getBoundingClientRect();
    for (let y = rect.top + 8; y < rect.bottom - 8; y += 16) {
      for (let x = rect.left + 8; x < rect.right - 8; x += 16) {
        if (!window.__view.inspector.pickAt(x, y)) return { x, y };
      }
    }
    return null;
  });
  expect(empty).not.toBeNull();
  await page.mouse.click(empty.x, empty.y);
  await expect(page.locator('#anatomy-preview')).toBeHidden();

  const client = await context.newCDPSession(page);
  const tap = async () => {
    await client.send('Input.dispatchTouchEvent', {
      type: 'touchStart', touchPoints: [{ x: hit.x, y: hit.y, radiusX: 4, radiusY: 4, force: 1, id: 1 }],
    });
    await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
  await tap();
  await expect(page.locator('#anatomy-preview')).toBeVisible();
  await expect(page.locator('#anatomy-inspector')).toBeHidden();
  await tap();
  await expect(page.locator('#anatomy-inspector')).toBeVisible();
  expect(errors).toEqual([]);
});


test('catalog reports pending geometry and preserves search/focus when loading completes', async ({ page }) => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  await page.route('**/data/regions_default.glb', async route => { await gate; await route.continue(); });
  try {
    await ready(page, { width: 390, height: 844 });
    await openInspectableList(page);
    const search = page.getByLabel('Search anatomy');
    await search.fill('hOc1');
    const result = page.locator('#anatomy-options [data-catalog-id="region.v1"]');
    await expect(result).toContainText('Geometry pending or unavailable');
    await result.focus();
    release();
    await expect(result).toContainText('Geometry loaded');
    await expect(result).toBeFocused();
    await expect(search).toHaveValue('hOc1');
    const bounds = await page.locator('.anatomy-catalog').boundingBox();
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(390);
    await result.press('Enter');
    await expect(page.locator('#anatomy-inspector-title')).toHaveText('Primary visual cortex (V1)');
    await page.keyboard.press('Escape');
    await expect(result).toBeFocused();
  } finally { release(); }
});
