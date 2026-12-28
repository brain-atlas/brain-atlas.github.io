const { test, expect } = require('@playwright/test');

const { BASE_URL, monitor, openImportDialog } = require('./helpers.cjs');
const HAS_DEV_HOOKS = process.env.PRODUCTION_PREVIEW !== '1';

async function ready(page, viewport = { width: 1440, height: 900 }, path = '') {
  await page.setViewportSize(viewport);
  await page.goto(new URL(path, BASE_URL).href);
  await page.waitForFunction(() => ['ready', 'fallback'].includes(document.getElementById('app')?.dataset.state));
}

function buildM4TestLesson() {
  return [
    '---',
    'title: "M4 Glass-Brain & Conformal Overlays Regression"',
    'schema: 2',
    'status: draft',
    '---',
    '',
    '# M4 Glass-Brain & Conformal Overlays Regression',
    '',
    '```atlas-scene',
    'id: glass-conformal',
    'title: "Glass-Brain Eye, Ribbons & Conformal Patches"',
    'visual: atlas',
    'camera: home',
    'show: [layer.cortex, pathway.anterior, pathway.optic-radiation, region.lgn, region.v1, tract.ilf]',
    'fidelity: [fidelity.cortex, fidelity.anterior-pathway, fidelity.optic-radiation, fidelity.julich-regions, fidelity.association-tracts, fidelity.lesson-annotations]',
    'selection:',
    '  selected: null',
    '  emphasized: [pathway.anterior, region.v1:L]',
    '  subparts: [anterior.optics, anterior.retina]',
    '  strength: 0.65',
    'markers:',
    '  - id: cortical-locus',
    '    kind: locus',
    '    label: "Occipital Focus"',
    '    mni: [-14, -92, 6]',
    '    radiusMm: 10',
    '    surface: true',
    '  - id: cortical-lesion',
    '    kind: lesion',
    '    label: "Posterior Lesion Zone"',
    '    mni: [22, -88, -6]',
    '    radiusMm: 12',
    '    surface: true',
    '  - id: deep-amygdala-lesion',
    '    kind: lesion',
    '    label: "Amygdala Deep Lesion"',
    '    mni: [25, -3, -24]',
    '    radiusMm: 7',
    '  - id: calcarine-sulcus',
    '    kind: sulcus',
    '    label: "Calcarine Sulcus"',
    '    pointsMni: [[-8, -72, 2], [-10, -80, 3], [-11, -88, 2], [-9, -95, 0]]',
    '  - id: optic-landmark',
    '    kind: landmark',
    '    label: "Chiasmal Reference"',
    '    mni: [0, 2, -12]',
    '    radiusMm: 4',
    'surfacePatches:',
    '  - id: v1-upper-bank',
    '    target: region.v1:L',
    '    centerMni: [-10, -86, 8]',
    '    radiusMm: 10',
    '    normalAxis: [0, 0, 1]',
    '    normalMinDot: 0.15',
    '    color: "#38e8d6"',
    '    intensity: 0.9',
    '  - id: cortex-ventral-patch',
    '    target: layer.cortex',
    '    centerMni: [-36, -66, -14]',
    '    radiusMm: 14',
    '    color: "#f4a261"',
    '    intensity: 0.85',
    'streamlineHighlights:',
    '  - id: meyers-loop-seg',
    '    target: pathway.optic-radiation',
    '    centerMni: [-32, -38, -12]',
    '    radiusMm: 22',
    '    color: "#ffd166"',
    '    kind: disconnection',
    '  - id: ilf-mid-seg',
    '    target: tract.ilf:R',
    '    centerMni: [42, -34, -14]',
    '    radiusMm: 24',
    '    color: "#80ed99"',
    '    kind: highlight',
    'labels:',
    '  - target: region.v1:L',
    '    text: "V1 Upper Bank"',
    '    anchorMni: [-9, -86, 7]',
    '  - target: cortical-locus',
    '    text: "Cortical Focus"',
    '  - target: deep-amygdala-lesion',
    '    text: "Deep Lesion"',
    '  - target: calcarine-sulcus',
    '    text: "Calcarine Sulcus"',
    'controls: { mode: look }',
    'layout: dominant',
    '```',
    '',
    '## Glass-Brain Eye, Ribbons & Conformal Patches',
    '',
    'Tests fibrous multi-strand anterior ribbons, sculpted glass-brain eye geometry, opt-in surface patches alongside default in-place halos/rings/pinpoints, facing-direction-filtered sub-region patches, uncapped streamline segment highlights, tapered sulcal ribbons, and exact MNI label pins.',
    '',
    '```atlas-cue',
    'id: hide-cortex',
    'label: "Hide cortex shell"',
    'trigger: click',
    'showRemove: [layer.cortex]',
    '```',
    '',
    '```atlas-cue',
    'id: show-cortex',
    'label: "Restore cortex shell"',
    'trigger: click',
    'showAdd: [layer.cortex]',
    '```',
    '',
  ].join('\n');
}

async function importLesson(page, source) {
  await openImportDialog(page);
  await page.locator('#lesson-import-source').fill(source);
  await page.locator('#lesson-import-validate').click();
  await expect(page.locator('#lesson-import-open')).toBeEnabled();
  await page.locator('#lesson-import-open').click();
}

test('M4 glass-brain & conformal overlays lesson loads cleanly with updated disclosures, Explore/Return, and Exit', async ({ page }) => {
  const errors = monitor(page);
  await ready(page);
  await importLesson(page, buildM4TestLesson());

  await expect(page.locator('#scene-count')).toContainText('Scene 1 of 1');
  expect(await page.locator('canvas').count()).toBe(1);

  // Verify updated M4 disclosures render in Model & sources.
  await page.locator('#lesson-model-sources-trigger').click();
  const fidelityPanel = page.locator('#fidelity-panel');
  await expect(fidelityPanel).toBeVisible();
  await expect(fidelityPanel).toContainText(/multi-strand fibrous anterior ribbons/i);
  await expect(fidelityPanel).toContainText(/saddle-shaped chiasm sheath/i);
  await expect(fidelityPanel).toContainText(/default to an in-place translucent halo, subtle 3D rings, and pinpoint/i);
  await expect(fidelityPanel).toContainText(/surface: true/i);
  await expect(fidelityPanel).toContainText(/facing-direction filter/i);
  await expect(fidelityPanel).toContainText(/mirrored legacy exception/i);
  await expect(fidelityPanel).toContainText(/streamline-segment highlights/i);
  await page.keyboard.press('Escape');

  // Verify exact anchorMni label renders cleanly.
  await expect(page.locator('.lbl3d')).toContainText(['V1 Upper Bank']);

  // Unlock 3D -> Lock preserves the lesson cleanly; Close returns to Atlas Home.
  await page.locator('#scene-unlock-trigger').click();
  await expect(page.locator('#scene-unlock-trigger')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#scene-unlock-trigger').click();
  await expect(page.locator('#scene-unlock-trigger')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#scene-count')).toContainText('Scene 1 of 1');
  await page.locator('#lesson-close-btn').click();
  const confirmExit = page.locator('#lesson-exit-confirm');
  if (await confirmExit.isVisible().catch(() => false)) {
    await confirmExit.click();
  }
  await expect(page.locator('#atlas-workspace')).toBeVisible();
  await expect(page.locator('#active-lesson-pill')).toBeHidden();
  expect(errors).toEqual([]);
});

test('M4 lesson works cleanly in ?no-webgl=1 fallback', async ({ page }) => {
  const errors = monitor(page);
  await ready(page, { width: 1280, height: 800 }, '?no-webgl=1');
  await importLesson(page, buildM4TestLesson());

  await expect(page.locator('#scene-count')).toContainText('Scene 1 of 1');
  await expect(page.locator('#stage-heading')).toContainText('Glass-Brain Eye, Ribbons & Conformal Patches');
  await expect(page.locator('#page-scroll')).toContainText('Glass-Brain Eye, Ribbons & Conformal Patches');
  expect(errors).toEqual([]);
});

test('M4 dev diagnostics confirm fibrous strands, opt-in patches, cortex gating, uncapped OR highlights, hover stability, sulcus tint, and Exit cleanup', async ({ page }) => {
  test.skip(!HAS_DEV_HOOKS, 'Requires development-only window.__view.m4Overlays hook.');
  const errors = monitor(page);
  await ready(page);
  await importLesson(page, buildM4TestLesson());

  await page.waitForFunction(() => {
    const m4 = window.__view?.m4Overlays;
    return m4
      && m4.anteriorRibbonStrands === 112
      && m4.brainGraphReady === true
      && m4.corticalGeodesicPatches === 3
      && m4.regionSurfacePatchTargets >= 1
      && m4.streamlineHighlightSegments > 12000
      && m4.labelAnchorOverrides === 1;
  }, { timeout: 20_000 });

  const active = await page.evaluate(() => ({ ...window.__view.m4Overlays }));
  expect(active.anteriorRibbonStrands).toBe(112);
  expect(active.brainGraphReady).toBe(true);
  // 2 opt-in cortical markers (cortical-locus, cortical-lesion) + 1 layer.cortex patch; deep-amygdala-lesion stays in-place.
  expect(active.corticalGeodesicPatches).toBe(3);
  expect(active.regionSurfacePatchTargets).toBeGreaterThanOrEqual(1);
  // Uncapped OR (14,401 segments) + ILF (~2,748 segments) >> legacy 8,000 cap.
  expect(active.streamlineHighlightSegments).toBeGreaterThan(12000);
  expect(active.labelAnchorOverrides).toBe(1);

  // Hovering a marker label keeps localRoot centered at marker.mni (< 0.5 mm drift) and tints sulcus uColor.
  const readMarkerState = () => page.evaluate(() => {
    const out = { deepPos: null, deepScale: null, sulcusColor: null };
    window.__view.scene.traverse((obj) => {
      if (obj.userData?.markerId === 'deep-amygdala-lesion' && obj.userData?.markerKind === 'lesion' && obj.children) {
        const localRoot = obj.children.find((c) => c.userData?.isMarkerLocalRoot);
        if (localRoot) {
          out.deepPos = localRoot.position.toArray();
          out.deepScale = localRoot.scale.x;
        }
      }
      if (obj.userData?.markerId === 'calcarine-sulcus' && obj.isMesh && obj.material?.uniforms?.uColor?.value) {
        out.sulcusColor = obj.material.uniforms.uColor.value.getHex();
      }
    });
    return out;
  });

  const beforeHover = await readMarkerState();
  expect(beforeHover.deepPos).toEqual([25, -3, -24]);
  expect(beforeHover.deepScale).toBeCloseTo(1, 5);
  expect(beforeHover.sulcusColor).toBe(0xffd166);

  const deepLabel = page.locator('.lbl3d', { hasText: 'Deep Lesion' }).first();
  await expect(deepLabel).toBeVisible();
  await deepLabel.hover();
  await page.waitForTimeout(80);
  const duringDeepHover = await readMarkerState();
  const drift = Math.hypot(
    duringDeepHover.deepPos[0] - beforeHover.deepPos[0],
    duringDeepHover.deepPos[1] - beforeHover.deepPos[1],
    duringDeepHover.deepPos[2] - beforeHover.deepPos[2],
  );
  expect(drift).toBeLessThan(0.5);
  expect(duringDeepHover.deepScale).toBeCloseTo(1.18, 2);
  await page.mouse.move(10, 10);
  await page.waitForTimeout(80);

  const sulcusLabel = page.locator('.lbl3d', { hasText: 'Calcarine Sulcus' }).first();
  await expect(sulcusLabel).toBeVisible();
  await sulcusLabel.hover();
  await page.waitForTimeout(80);
  const duringSulcusHover = await readMarkerState();
  expect(duringSulcusHover.sulcusColor).toBe(0xfff3c4);
  await page.mouse.move(10, 10);
  await page.waitForTimeout(80);
  const afterSulcusHover = await readMarkerState();
  expect(afterSulcusHover.sulcusColor).toBe(0xffd166);

  // Hovering an opt-in surface: true cortical marker keeps its cortical patch mesh fixed at origin / scale 1.
  const readCorticalPatchState = () => page.evaluate(() => {
    let out = null;
    window.__view.scene.traverse((obj) => {
      if (obj.userData?.markerId === 'cortical-locus' && obj.isMesh) {
        out = { pos: obj.position.toArray(), scale: obj.scale.toArray() };
      }
    });
    return out;
  });
  const patchBeforeHover = await readCorticalPatchState();
  expect(patchBeforeHover).toEqual({ pos: [0, 0, 0], scale: [1, 1, 1] });
  const corticalLabel = page.locator('.lbl3d', { hasText: 'Cortical Focus' }).first();
  await expect(corticalLabel).toBeVisible();
  await corticalLabel.hover();
  await page.waitForTimeout(80);
  expect(await readCorticalPatchState()).toEqual({ pos: [0, 0, 0], scale: [1, 1, 1] });
  await page.mouse.move(10, 10);
  await page.waitForTimeout(80);

  // Hiding layer.cortex removes all cortical geodesic patches (overlay + opt-in markers); restoring brings back 3.
  await page.getByRole('button', { name: 'Hide cortex shell' }).click();
  await page.waitForFunction(() => window.__view?.m4Overlays?.corticalGeodesicPatches === 0, { timeout: 10_000 });
  await page.getByRole('button', { name: 'Restore cortex shell' }).click();
  await page.waitForFunction(() => window.__view?.m4Overlays?.corticalGeodesicPatches === 3, { timeout: 10_000 });

  // N1 regression: direct switch from Lesson A (markers + overlays) to Lesson B (no markers/overlays) clears all stale markers.
  const activeMarkerCount = await page.evaluate(() => window.__view?.lesson?.markerCount);
  expect(activeMarkerCount).toBe(5);
  const lessonB = [
    '---',
    'title: "M4 Clean Switch Target"',
    'schema: 2',
    'status: draft',
    '---',
    '',
    '# M4 Clean Switch Target',
    '',
    '```atlas-scene',
    'id: clean-scene',
    'title: "Clean Scene Without Markers"',
    'visual: atlas',
    'camera: home',
    'show: [layer.cortex, region.lgn]',
    'fidelity: [fidelity.cortex, fidelity.julich-regions]',
    'controls: { mode: look }',
    'layout: dominant',
    '```',
    '',
    '## Clean Scene Without Markers',
    '',
    'Verifies direct lesson switching leaves zero stale markers or overlays.',
    '',
  ].join('\n');
  await importLesson(page, lessonB);
  await expect(page.locator('#stage-heading')).toContainText('Clean Scene Without Markers');
  await page.waitForFunction(() => {
    const l = window.__view?.lesson;
    const m4 = window.__view?.m4Overlays;
    return l
      && l.markerCount === 0
      && Array.isArray(l.annotations?.markers)
      && l.annotations.markers.length === 0
      && m4
      && m4.corticalGeodesicPatches === 0
      && m4.regionSurfacePatchTargets === 0
      && m4.streamlineHighlightSegments === 0
      && m4.labelAnchorOverrides === 0;
  }, { timeout: 10_000 });
  // Stay at 0 across multiple animation frames (no marker re-materialization after direct switch).
  await page.waitForTimeout(250);
  expect(await page.evaluate(() => window.__view?.lesson?.markerCount)).toBe(0);
  expect(await page.evaluate(() => window.__view?.m4Overlays?.corticalGeodesicPatches)).toBe(0);

  // Closing lesson clears transient/overlay counts while preserving 112 fibrous anterior ribbon strands.
  await page.locator('#lesson-close-btn').click();
  const confirmExit = page.locator('#lesson-exit-confirm');
  if (await confirmExit.isVisible().catch(() => false)) {
    await confirmExit.click();
  }
  await page.waitForFunction(() => {
    const m4 = window.__view?.m4Overlays;
    return m4
      && m4.corticalGeodesicPatches === 0
      && m4.regionSurfacePatchTargets === 0
      && m4.streamlineHighlightSegments === 0
      && m4.labelAnchorOverrides === 0;
  }, { timeout: 10_000 });
  const cleared = await page.evaluate(() => ({ ...window.__view.m4Overlays }));
  expect(cleared.anteriorRibbonStrands).toBe(112);
  expect(errors).toEqual([]);
});
