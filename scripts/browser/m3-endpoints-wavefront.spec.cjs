const { test, expect } = require('@playwright/test');

const { BASE_URL, monitor } = require('./helpers.cjs');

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
  await page.locator('#lesson-import-trigger').click();
  await page.locator('#lesson-import-source').fill(source);
  await page.locator('#lesson-import-validate').click();
  await expect(page.locator('#lesson-import-open')).toBeEnabled();
  await page.locator('#lesson-import-open').click();
}

test('M3 Atlas exposes 157 Jülich selectors plus 2 special selectors and toggles isolate/highlight display', async ({ page }) => {
  const errors = monitor(page);
  await ready(page);
  await page.locator('#viewer-full-controls > summary').click();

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
