const { test, expect } = require('@playwright/test');
const { BASE_URL, monitor } = require('./helpers.cjs');

const VALID_80_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80" viewBox="0 0 80 80"><rect width="80" height="80" fill="#2c7"/></svg>';
const SCRIPT_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><script>alert(1)</script></svg>';
const TAB_IMAGE_SET_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect mask="image-set(\'da&#9;ta:image/png;base64,AA==\' 1x)"/></svg>';

function makeLocalLesson(assetPath, title = 'Companion Asset Fixture') {
  return `---
title: ${title}
schema: 2
status: draft
visuals:
  - id: fig-local
    type: image
    asset: ${assetPath}
    alt: Local test diagram
    caption: Local companion figure fixture.
    credit: Browser regression test
---

# ${title}

Intro text.

\`\`\`atlas-scene
id: s1
visual: atlas
camera: home
show: [layer.cortex, region.v1]
fidelity: [fidelity.cortex, fidelity.julich-regions]
controls: { mode: look }
layout: dominant
\`\`\`

## Scene One

![Local test diagram](asset:${assetPath})

Body prose for local lesson.
`;
}

async function waitForReady(page) {
  await page.waitForFunction(() => document.querySelector('#app')?.dataset.state === 'ready', null, { timeout: 20_000 });
}

async function openImportDialog(page) {
  const topbarTrigger = page.locator('#lesson-import-trigger');
  if (await topbarTrigger.isVisible()) {
    await topbarTrigger.click();
  } else {
    await page.locator('#lessons-trigger').click();
    await page.locator('#lesson-drawer-open-local').click();
  }
  await expect(page.locator('#lesson-import-dialog')).toBeVisible();
}

test('companion image validation rejects unattached/unsafe SVGs and manages blob lifecycle across Explore/Return/Exit', async ({ page }) => { // Tests UI INV-18
  await page.setViewportSize({ width: 1280, height: 800 });
  const errors = monitor(page);
  await page.goto(BASE_URL);
  await waitForReady(page);

  const assetPath = 'lessons/smoke-local/fig.svg';
  const lessonSource = makeLocalLesson(assetPath);
  await openImportDialog(page);
  await page.locator('#lesson-import-source').fill(lessonSource);

  // Unbundled and unattached asset fails with positioned diagnostic
  await page.locator('#lesson-import-validate').click();
  await expect(page.locator('#lesson-import-result')).toContainText('Line 8, column 12:');
  await expect(page.locator('#lesson-import-result')).toContainText('is not bundled in this viewer');
  await expect(page.locator('#lesson-import-result')).toContainText('/visuals/0/asset');
  await expect(page.locator('#lesson-import-open')).toBeDisabled();

  // Malicious <script> SVG rejected
  await page.locator('#lesson-import-assets').setInputFiles({
    name: 'fig.svg',
    mimeType: 'image/svg+xml',
    buffer: Buffer.from(SCRIPT_SVG),
  });
  await page.locator('#lesson-import-validate').click();
  await expect(page.locator('#lesson-import-result')).toContainText('contains forbidden scripts');
  await expect(page.locator('#lesson-import-open')).toBeDisabled();

  // Tab-obfuscated image-set data: SVG rejected
  await page.locator('#lesson-import-assets').setInputFiles({
    name: 'fig.svg',
    mimeType: 'image/svg+xml',
    buffer: Buffer.from(TAB_IMAGE_SET_SVG),
  });
  await page.locator('#lesson-import-validate').click();
  await expect(page.locator('#lesson-import-result')).toContainText('contains forbidden scripts');
  await expect(page.locator('#lesson-import-open')).toBeDisabled();

  // Valid static SVG passes and renders as blob: image
  await page.locator('#lesson-import-assets').setInputFiles({
    name: 'fig.svg',
    mimeType: 'image/svg+xml',
    buffer: Buffer.from(VALID_80_SVG),
  });
  await page.locator('#lesson-import-validate').click();
  await expect(page.locator('#lesson-import-open')).toBeEnabled();
  await page.locator('#lesson-import-open').click();

  const img = page.locator(`#page-scroll img[data-declared-asset="${assetPath}"]`).first();
  await expect(img).toBeVisible();
  await page.waitForFunction((p) => {
    const el = document.querySelector(`#page-scroll img[data-declared-asset="${p}"]`);
    return el && el.complete && el.naturalWidth === 80 && el.currentSrc.startsWith('blob:');
  }, assetPath);
  const blobUrl = await img.evaluate((el) => el.currentSrc);
  expect(await page.locator('canvas').count()).toBe(1);

  // Blob remains valid across Back to atlas -> Return to lesson with one canvas
  await page.locator('#back-to-atlas').click();
  await expect(page.locator('#atlas-workspace')).toBeVisible();
  expect(await page.locator('canvas').count()).toBe(1);
  await page.locator('#return-to-lesson').click();
  await expect(page.locator('#page-scroll')).toBeVisible();
  await page.waitForFunction((p) => {
    const el = document.querySelector(`#page-scroll img[data-declared-asset="${p}"]`);
    return el && el.complete && el.naturalWidth === 80 && el.currentSrc.startsWith('blob:');
  }, assetPath);

  // Exit local lesson (with confirmation) revokes the blob URL
  await page.locator('#back-to-atlas').click();
  await page.locator('#exit-lesson').click();
  await expect(page.locator('#lesson-exit-dialog')).toBeVisible();
  await page.locator('#lesson-exit-confirm').click();
  await expect(page.locator('#lesson-exit-dialog')).toBeHidden();
  expect(errors).toEqual([]);

  const loadsAfterExit = await page.evaluate((url) => new Promise((resolve) => {
    const probe = new Image();
    probe.onload = () => resolve(true);
    probe.onerror = () => resolve(false);
    probe.src = url;
  }), blobUrl);
  expect(loadsAfterExit).toBe(false);
});

test('Back/Forward isolates checked lesson media from local override and bfcache restores blobs', async ({ page }) => { // Tests UI INV-18
  await page.setViewportSize({ width: 1280, height: 800 });
  const errors = monitor(page);
  const media404s = [];
  page.on('response', (res) => {
    if (res.status() === 404 && res.url().includes('/media/')) media404s.push(res.url());
  });

  await page.goto(BASE_URL);
  await waitForReady(page);

  const overrideAsset = 'lessons/retina-to-v1/early-vision-architecture.svg';
  const overrideImg = page.locator(`#page-scroll img[data-declared-asset="${overrideAsset}"]`).first();
  await page.locator('#lessons-trigger').click();
  await page.locator('[data-start-lesson="retina-to-v1"]').click();
  await overrideImg.scrollIntoViewIfNeeded();
  await page.waitForFunction((p) => {
    const el = document.querySelector(`#page-scroll img[data-declared-asset="${p}"]`);
    return el && el.complete && el.naturalWidth > 100 && !el.currentSrc.startsWith('blob:');
  }, overrideAsset);

  // Open local lesson overriding the same asset path with an 80x80 local SVG
  await openImportDialog(page);
  await page.locator('#lesson-import-source').fill(makeLocalLesson(overrideAsset, 'Override Local Fixture'));
  await page.locator('#lesson-import-assets').setInputFiles({
    name: 'early-vision-architecture.svg',
    mimeType: 'image/svg+xml',
    buffer: Buffer.from(VALID_80_SVG),
  });
  await page.locator('#lesson-import-validate').click();
  await expect(page.locator('#lesson-import-open')).toBeEnabled();
  await page.locator('#lesson-import-open').click();

  await page.waitForFunction((p) => {
    const el = document.querySelector(`#page-scroll img[data-declared-asset="${p}"]`);
    return el && el.complete && el.naturalWidth === 80 && el.currentSrc.startsWith('blob:');
  }, overrideAsset);

  // Browser Back must show checked retina-to-v1 bundled SVG (not local blob)
  await page.goBack();
  await overrideImg.scrollIntoViewIfNeeded();
  await page.waitForFunction((p) => {
    const el = document.querySelector(`#page-scroll img[data-declared-asset="${p}"]`);
    return el && el.complete && el.naturalWidth > 100 && !el.currentSrc.startsWith('blob:');
  }, overrideAsset);

  // Browser Forward must restore local lesson 80x80 blob SVG
  await page.goForward();
  await page.waitForFunction((p) => {
    const el = document.querySelector(`#page-scroll img[data-declared-asset="${p}"]`);
    return el && el.complete && el.naturalWidth === 80 && el.currentSrc.startsWith('blob:');
  }, overrideAsset);
  const preHideBlob = await page.locator(`#page-scroll img[data-declared-asset="${overrideAsset}"]`).first().evaluate((el) => el.currentSrc);

  // Simulate bfcache pagehide -> pageshow and verify a fresh live blob URL renders
  await page.evaluate(() => {
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
  });
  await page.waitForFunction(({ p, oldUrl }) => {
    const el = document.querySelector(`#page-scroll img[data-declared-asset="${p}"]`);
    return el && el.complete && el.naturalWidth === 80 && el.currentSrc.startsWith('blob:') && el.currentSrc !== oldUrl;
  }, { p: overrideAsset, oldUrl: preHideBlob });

  expect(media404s).toEqual([]);
  expect(errors).toEqual([]);
});

test('no-WebGL mode renders local companion images without fetching Three.js', async ({ page }) => { // Tests UI INV-18
  await page.setViewportSize({ width: 1280, height: 800 });
  const errors = monitor(page);
  const threeOrMainRequests = [];
  page.on('request', (req) => {
    const pathname = new URL(req.url()).pathname;
    if (/\/(?:three|main)(?:-[^.]+)?\.js$/i.test(pathname)) threeOrMainRequests.push(pathname);
  });

  await page.goto(new URL('?no-webgl=1', BASE_URL).href);
  const assetPath = 'lessons/no-webgl-local/fig.svg';
  await openImportDialog(page);
  await page.locator('#lesson-import-source').fill(makeLocalLesson(assetPath, 'No-WebGL Companion Fixture'));
  await page.locator('#lesson-import-assets').setInputFiles({
    name: 'fig.svg',
    mimeType: 'image/svg+xml',
    buffer: Buffer.from(VALID_80_SVG),
  });
  await page.locator('#lesson-import-validate').click();
  await expect(page.locator('#lesson-import-open')).toBeEnabled();
  await page.locator('#lesson-import-open').click();

  await page.waitForFunction((p) => {
    const el = document.querySelector(`#page-scroll img[data-declared-asset="${p}"]`);
    return el && el.complete && el.naturalWidth === 80 && el.currentSrc.startsWith('blob:');
  }, assetPath);
  expect(await page.locator('canvas').count()).toBe(0);
  await expect(page.locator('#copy-camera-pose')).toBeHidden();
  expect(threeOrMainRequests).toEqual([]);
  expect(errors).toEqual([]);
});

test('failed pushState from lesson-derived Atlas inspection restores Model & sources and Return prose', async ({ page }) => { // Tests UI INV-18
  await page.setViewportSize({ width: 1280, height: 800 });
  const expectedErrors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') expectedErrors.push(msg.text());
  });
  const pageErrors = [];
  page.on('pageerror', (err) => pageErrors.push(String(err)));

  await page.goto(BASE_URL);
  await waitForReady(page);

  await page.locator('#lessons-trigger').click();
  await page.locator('[data-start-lesson="retina-to-v1"]').click();
  await expect(page.locator('#page-scroll')).toContainText('Retina to the Cortical Streams');

  await page.locator('#back-to-atlas').click();
  await expect(page.locator('#atlas-workspace')).toBeVisible();
  await expect(page.locator('#fidelity-context')).toHaveText('Visible in Atlas');
  await expect(page.locator('#fidelity-content')).toContainText(/\bV1\b/);
  await expect(page.locator('#fidelity-content')).not.toContainText(/\bIFOF\b/);

  // Inject one-shot pushState failure and attempt to open face-recognition
  await page.evaluate(() => {
    const orig = history.pushState.bind(history);
    history.pushState = (...args) => {
      history.pushState = orig;
      throw new DOMException('Injected pushState failure', 'SecurityError');
    };
  });
  await page.locator('#lessons-trigger').click();
  await page.locator('[data-start-lesson="face-recognition"]').click();
  await expect(page.locator('#atlas-workspace')).toBeVisible();

  await page.locator('#model-sources-trigger').click();
  await expect(page.locator('#fidelity-panel')).toBeVisible();
  await expect(page.locator('#fidelity-context')).toHaveText('Visible in Atlas');
  await expect(page.locator('#fidelity-content')).toContainText(/\bV1\b/);
  await expect(page.locator('#fidelity-content')).not.toContainText(/\bIFOF\b/);

  await page.keyboard.press('Escape');
  await page.locator('#return-to-lesson').click();
  await expect(page.locator('#page-scroll')).toContainText('Retina to the Cortical Streams');
  await expect(page.locator('#page-scroll')).not.toContainText(/From Photons to Familiar People|occipital face area/i);
  expect(pageErrors).toEqual([]);
  expect(expectedErrors.some((text) => text.includes('Injected pushState failure'))).toBe(true);
});

test('Copy camera pose meets 44x44 compact target, shows YAML fallback, and disables in Lesson mode', async ({ page }) => { // Tests UI INV-18
  await page.setViewportSize({ width: 390, height: 844 });
  const errors = monitor(page);
  await page.goto(BASE_URL);
  await waitForReady(page);

  const consoleDetails = page.locator('#viewer-console');
  if (!(await consoleDetails.evaluate((el) => el.open))) {
    await consoleDetails.locator('> summary').click();
  }
  const fullDetails = page.locator('#viewer-full-controls');
  if (!(await fullDetails.evaluate((el) => el.open))) {
    await fullDetails.locator('> summary').click();
  }

  const copyBtn = page.locator('#copy-camera-pose');
  await expect(copyBtn).toBeVisible();
  await expect(copyBtn).toBeEnabled();
  const box = await copyBtn.boundingBox();
  expect(box.width).toBeGreaterThanOrEqual(44);
  expect(box.height).toBeGreaterThanOrEqual(44);

  // Stub clipboard rejection and verify selectable YAML fallback
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: () => Promise.reject(new DOMException('Denied', 'NotAllowedError')) },
    });
  });
  await copyBtn.click();
  const status = page.locator('#camera-pose-status');
  await expect(status).toBeVisible();
  await expect(status).toContainText('camera:');
  await expect(status).toContainText('position:');
  await expect(status).toContainText('target:');

  // Open a checked lesson and verify Copy camera pose is disabled under Lesson mode
  await page.locator('#lessons-trigger').click();
  await page.locator('[data-start-lesson="retina-to-v1"]').click();
  await expect(page.locator('#page-scroll')).toBeVisible();
  await expect(copyBtn).toBeDisabled();
  expect(errors).toEqual([]);
});
