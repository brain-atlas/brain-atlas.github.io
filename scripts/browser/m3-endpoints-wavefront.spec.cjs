const { test, expect } = require('@playwright/test');

const { BASE_URL, monitor, openImportDialog, openFullControls } = require('./helpers.cjs');

async function ready(page, viewport = { width: 1440, height: 900 }, path = '') {
  await page.setViewportSize(viewport);
  await page.goto(new URL(path, BASE_URL).href);
  await page.waitForFunction(() => ['ready', 'fallback'].includes(document.getElementById('app')?.dataset.state));
}

function buildM3TestLesson() {
  return [
    '---',
    'title: "M3 157-Region Filter & Wavefront Regression"',
    'schema: 2',
    'status: draft',
    '---',
    '',
    '# M3 157-Region Filter & Wavefront Regression',
    '',
    '```atlas-scene',
    'id: compound-wavefront',
    'title: "Dual-Tier Compound Filter & Wavefront"',
    'visual: atlas',
    'camera: home',
    'show: [layer.cortex, region.v4v, region.fg4, region.julich-001, tract.slf2, tract.vof, layer.swm]',
    'fidelity: [fidelity.cortex, fidelity.julich-regions, fidelity.association-tracts, fidelity.superficial-white-matter, fidelity.chronometric-cascade]',
    'fibreFilter:',
    '  preset: null',
    '  mode: all',
    '  setA: []',
    '  setB: []',
    '  display: highlight',
    '  contextOpacity: 0.14',
    '  combine: or',
    '  rules:',
    '    - target: tract.slf2',
    '      mode: touches-any',
    '      setA: [region.julich-001]',
    '      setB: []',
    '    - target: tract.vof',
    '      mode: touches-any',
    '      setA: [region.v4v]',
    '      setB: []',
    '    - target: layer.swm',
    '      mode: touches-any',
    '      setA: [region.fg4]',
    '      setB: []',
    'cascade:',
    '  cycleMs: 2400',
    '  mode: loop',
    '  trigger: auto',
    '  stages:',
    '    - label: "Early V4v"',
    '      atMs: 60',
    '      targets: [region.v4v:R]',
    '      bridges: [tract.vof:R, layer.swm]',
    '    - label: "Fusiform & SLF II"',
    '      atMs: 170',
    '      targets: [region.fg4:R]',
    '      bridges: [tract.slf2:R]',
    '    - label: "Area 45 (IFG)"',
    '      atMs: 260',
    '      targets: [region.julich-001:R]',
    'controls: { mode: look }',
    'layout: dominant',
    '```',
    '',
    '## Dual-Tier Compound Filter & Wavefront',
    '',
    'Tests optional 157-region endpoint filtering, dimmed highlight context, compound per-tract rules, and the traveling-dot wavefront cascade.',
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

test('M3 Atlas exposes 157 Jülich selectors plus 2 special selectors and toggles isolate/highlight display', async ({ page }) => {
  const errors = monitor(page);
  await ready(page);
  await openFullControls(page);

  const optionCount = await page.locator('#fibre-filter-set-a option').count();
  expect(optionCount).toBe(159);

  const displaySelect = page.locator('#fibre-filter-display');
  await expect(displaySelect).toBeVisible();
  await expect(displaySelect).toHaveValue('isolate');
  await displaySelect.selectOption('highlight');
  await expect(displaySelect).toHaveValue('highlight');
  await displaySelect.selectOption('isolate');
  await expect(displaySelect).toHaveValue('isolate');
  expect(errors).toEqual([]);
});

test('M3 157-region compound-rule highlight lesson opens cleanly with interactive cascade stepping', async ({ page }) => {
  const errors = monitor(page);
  await ready(page);
  await importLesson(page, buildM3TestLesson());

  await expect(page.locator('#scene-count')).toContainText('Scene 1 of 1');
  await expect(page.locator('#stage-cascade')).toBeVisible();
  await expect(page.locator('#cascade-track .stage-cascade-dot')).toHaveCount(3);
  await page.locator('#cascade-next').click();
  await expect(page.locator('#cascade-readout')).toContainText('Fusiform & SLF II');
  await page.locator('#cascade-next').click();
  await expect(page.locator('#cascade-readout')).toContainText('Area 45 (IFG)');
  expect(errors).toEqual([]);
});

test('M3 157-region compound-rule lesson works in ?no-webgl=1 fallback', async ({ page }) => {
  const errors = monitor(page);
  await ready(page, { width: 1280, height: 800 }, '?no-webgl=1');
  await importLesson(page, buildM3TestLesson());

  await expect(page.locator('#scene-count')).toContainText('Scene 1 of 1');
  await expect(page.locator('#stage-cascade')).toBeVisible();
  await expect(page.locator('#cascade-play-toggle')).toBeHidden();
  await expect(page.locator('#cascade-readout')).toContainText('Early V4v');
  await page.locator('#cascade-next').click();
  await expect(page.locator('#cascade-readout')).toContainText('Fusiform & SLF II');
  expect(errors).toEqual([]);
});

test('M3 runtime coordinate-frame invariant: single mniGroup with det +1 and identity layer roots', async ({ page }) => {
  const errors = monitor(page);
  await ready(page, { width: 1440, height: 900 });
  await page.waitForFunction(() => Boolean(window.__view?.scene && window.__view?.THREE));
  await importLesson(page, buildM3TestLesson());
  await expect(page.locator('#stage-cascade')).toBeVisible();

  await page.waitForFunction(() => {
    const { scene } = window.__view;
    const mniGroup = scene.children.find((c) => c.name === 'mniGroup')
      ?? scene.children.find((c) => !c.isLight);
    if (!mniGroup?.visible) return false;
    const hasType = (name, pred) => {
      const group = mniGroup.children.find((c) => c.name === name);
      if (!group) return false;
      let found = false;
      group.traverse((n) => { if (pred(n)) found = true; });
      return found;
    };
    return hasType('brainGroup', (n) => n.isMesh)
      && hasType('regionGroup', (n) => n.isMesh)
      && hasType('fibreGroup', (n) => n.isLineSegments)
      && hasType('tractGroup', (n) => n.isLineSegments)
      && hasType('swmGroup', (n) => n.isLineSegments);
  }, { timeout: 30_000 }).catch(() => {});

  const report = await page.evaluate(() => {
    const { scene, THREE } = window.__view;
    scene.updateMatrixWorld(true);
    const nonLights = scene.children.filter((c) => !c.isLight);
    const mniGroup = scene.children.find((c) => c.name === 'mniGroup') ?? nonLights[0];
    const identity = new THREE.Matrix4().identity().elements;
    const maxDiff = (a, b) => a.reduce((acc, v, i) => Math.max(acc, Math.abs(v - b[i])), 0);
    const transform = (pt) => new THREE.Vector3(...pt).applyMatrix4(mniGroup.matrix).toArray();

    const childChecks = mniGroup.children.map((child, index) => ({
      index,
      name: child.name || '',
      matrixAutoUpdate: child.matrixAutoUpdate,
      localMatrixDiff: maxDiff(child.matrix.elements, identity),
    }));

    const atlasGroupNames = ['brainGroup', 'regionGroup', 'fibreGroup', 'tractGroup', 'swmGroup'];
    const atlasGroupChecks = atlasGroupNames.map((name) => {
      const group = mniGroup.children.find((c) => c.name === name);
      if (!group) {
        return { name, found: false, meshCount: 0, lineSegmentsCount: 0, drawableCount: 0, maxWorldDiff: Infinity };
      }
      let meshCount = 0;
      let lineSegmentsCount = 0;
      let drawableCount = 0;
      let maxWorldDiff = 0;
      group.traverse((n) => {
        if (n.isMesh || n.isLineSegments || n.isPoints) {
          drawableCount += 1;
          if (n.isMesh) meshCount += 1;
          if (n.isLineSegments) lineSegmentsCount += 1;
          maxWorldDiff = Math.max(maxWorldDiff, maxDiff(n.matrixWorld.elements, mniGroup.matrix.elements));
        }
      });
      return { name, found: true, meshCount, lineSegmentsCount, drawableCount, maxWorldDiff };
    });

    return {
      mniGroupName: mniGroup.name,
      nonLightCount: nonLights.length,
      allOthersAreLights: scene.children.filter((c) => c !== mniGroup).every((c) => c.isLight === true),
      matrixAutoUpdate: mniGroup.matrixAutoUpdate,
      visible: mniGroup.visible,
      det: mniGroup.matrix.determinant(),
      worldDiff: maxDiff(mniGroup.matrixWorld.elements, mniGroup.matrix.elements),
      origin: transform([0, -17.5, 5]),
      plusRight: transform([10, -17.5, 5]),
      plusSuperior: transform([0, -17.5, 15]),
      plusPosterior: transform([0, -27.5, 5]),
      childCount: mniGroup.children.length,
      childChecks,
      atlasGroupChecks,
    };
  });

  expect(report.mniGroupName).toBe('mniGroup');
  expect(report.nonLightCount).toBe(1);
  expect(report.allOthersAreLights).toBe(true);
  expect(report.matrixAutoUpdate).toBe(false);
  expect(report.visible).toBe(true);
  expect(Math.abs(report.det - 1)).toBeLessThan(1e-6);
  expect(report.worldDiff).toBeLessThan(1e-6);

  const expectVecClose = (actual, expected) => {
    expect(actual.length).toBe(3);
    for (let i = 0; i < 3; i += 1) {
      expect(Math.abs(actual[i] - expected[i])).toBeLessThan(1e-6);
    }
  };
  expectVecClose(report.origin, [0, 0, 0]);
  expectVecClose(report.plusRight, [10, 0, 0]);
  expectVecClose(report.plusSuperior, [0, 10, 0]);
  expectVecClose(report.plusPosterior, [0, 0, 10]);

  expect(report.childCount).toBe(12);
  for (const child of report.childChecks) {
    expect(child.matrixAutoUpdate).toBe(true);
    expect(child.localMatrixDiff).toBeLessThan(1e-6);
  }

  const byName = Object.fromEntries(report.atlasGroupChecks.map((c) => [c.name, c]));
  for (const groupCheck of report.atlasGroupChecks) {
    expect(groupCheck.found).toBe(true);
    expect(groupCheck.maxWorldDiff).toBeLessThan(1e-5);
  }
  expect(byName.brainGroup.meshCount).toBeGreaterThan(0);
  expect(byName.regionGroup.meshCount).toBeGreaterThan(0);
  expect(byName.fibreGroup.lineSegmentsCount).toBeGreaterThan(0);
  expect(byName.tractGroup.lineSegmentsCount).toBeGreaterThan(0);
  expect(byName.swmGroup.lineSegmentsCount).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});
