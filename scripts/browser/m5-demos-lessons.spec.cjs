const fs = require('node:fs');
const path = require('node:path');
const { test, expect } = require('@playwright/test');

const { BASE_URL } = require('./helpers.cjs');

const SCREENSHOT_DIR = process.env.M5_SCREENSHOT_DIR || '';

function ensureScreenshotDir() {
  if (SCREENSHOT_DIR) fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
}

async function saveShot(page, name) {
  if (!SCREENSHOT_DIR) return;
  ensureScreenshotDir();
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, `${name}.png`) });
}

async function saveElementShot(locator, name) {
  if (!SCREENSHOT_DIR) return;
  ensureScreenshotDir();
  await locator.screenshot({ path: path.join(SCREENSHOT_DIR, `${name}.png`) });
}

function attachErrorListeners(page) {
  const errors = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
  });
  return errors;
}

async function waitForLessonReady(page, query, viewport = { width: 1440, height: 900 }) {
  await page.setViewportSize(viewport);
  await page.goto(new URL(query, BASE_URL).href);
  await page.waitForFunction(() => ['ready', 'fallback'].includes(document.getElementById('app')?.dataset.state));
  await page.waitForSelector('#lesson-scenes .lesson-scene');
}

async function scrollElementIntoLessonView(locator) {
  await locator.scrollIntoViewIfNeeded();
  await locator.page().waitForTimeout(180);
}

test('retina-to-v1 overhauled demos, cue sync, and lightbox reparenting at 1440×900', async ({ page }) => {
  const errors = attachErrorListeners(page);
  await waitForLessonReady(page, '?lesson=retina-to-v1', { width: 1440, height: 900 });

  for (const kind of ['receptive-field', 'eye-optics-8ch', 'retinotopic-v1-warp', 'cortical-column', 'visual-field-lesion']) {
    await expect(page.locator(`.lesson-demo[data-demo-kind="${kind}"]`)).toHaveCount(1);
  }

  // 1. eye-optics-8ch + cue sync + hemifield color parity (coral LVF, violet RVF)
  const optics = page.locator('.lesson-demo[data-demo-kind="eye-optics-8ch"]');
  await scrollElementIntoLessonView(optics);
  await optics.locator('[data-eye="right"]').click();
  await optics.locator('[data-quadrant="UR"]').click();
  await expect(optics.locator('.lesson-demo-status').first()).toContainText('UR → L V1');
  await expect(page.locator('.lesson-cue-trigger[data-cue-id="right-hemifield-sort"]')).toHaveAttribute('aria-pressed', 'true');
  const urActiveStroke = await optics.locator('.lesson-demo-optics-svg path[stroke-width="2.8"]').first().getAttribute('stroke');
  expect(urActiveStroke).toBe('#b678ea');
  const ulLabelFill = await optics.locator('.lesson-demo-optics-q text', { hasText: 'UL' }).getAttribute('fill');
  const urLabelFill = await optics.locator('.lesson-demo-optics-q text', { hasText: 'UR' }).getAttribute('fill');
  expect(ulLabelFill).toBe('#ff5d54');
  expect(urLabelFill).toBe('#b678ea');
  await saveElementShot(optics, 'retina-eye-optics-8ch');

  await optics.locator('[data-quadrant="LL"]').click();
  await expect(optics.locator('.lesson-demo-status').first()).toContainText('Parietal dorsal');
  await expect(page.locator('.lesson-cue-trigger[data-cue-id="left-hemifield-sort"]')).toHaveAttribute('aria-pressed', 'true');
  const llActiveStroke = await optics.locator('.lesson-demo-optics-svg path[stroke-width="2.8"]').first().getAttribute('stroke');
  expect(llActiveStroke).toBe('#ff5d54');

  // 2. retinotopic-v1-warp (procedural fallback layers + preset + keyboard arrow + inverted V1 bank screen coords)
  const warp = page.locator('.lesson-demo[data-demo-kind="retinotopic-v1-warp"]');
  await scrollElementIntoLessonView(warp);
  await expect(warp.locator('.lesson-demo-warp-bg-pattern.is-peripheral')).toHaveCount(1);
  await expect(warp.locator('.lesson-demo-warp-bg-pattern.is-foveal')).toHaveCount(1);
  const readHemifieldOverlay = async () => warp.evaluate((el) => {
    const readRect = (sel) => {
      const r = el.querySelector(sel);
      if (!r) return null;
      return {
        x: Number(r.getAttribute('x')),
        width: Number(r.getAttribute('width')),
        fill: r.getAttribute('fill'),
      };
    };
    return {
      left: readRect('.lesson-demo-warp-hemifield.is-left'),
      right: readRect('.lesson-demo-warp-hemifield.is-right'),
    };
  });

  await warp.getByRole('button', { name: 'Fixate right (+0.5, 0)' }).click();
  const rightOverlay = await readHemifieldOverlay();
  expect(rightOverlay.left).toEqual({ x: 0, width: 150, fill: '#ff5d54' });
  expect(rightOverlay.right).toEqual({ x: 150, width: 50, fill: '#b678ea' });
  expect(rightOverlay.left.x <= 130 && 130 < rightOverlay.left.x + rightOverlay.left.width).toBe(true);
  expect(rightOverlay.right.x <= 170 && 170 < rightOverlay.right.x + rightOverlay.right.width).toBe(true);

  const pad = warp.locator('.lesson-demo-warp-pad');
  await pad.focus();
  await page.keyboard.press('ArrowLeft');
  await expect(warp.locator('.lesson-demo-telemetry')).toContainText('Fixation: (+0.40, 0.00)');

  await warp.getByRole('button', { name: 'Fixate left (−0.5, 0)' }).click();
  const leftOverlay = await readHemifieldOverlay();
  expect(leftOverlay.left).toEqual({ x: 0, width: 50, fill: '#ff5d54' });
  expect(leftOverlay.right).toEqual({ x: 50, width: 150, fill: '#b678ea' });
  expect(leftOverlay.left.x <= 30 && 30 < leftOverlay.left.x + leftOverlay.left.width).toBe(true);
  expect(leftOverlay.right.x <= 70 && 70 < leftOverlay.right.x + leftOverlay.right.width).toBe(true);

  expect(await warp.locator('.lesson-demo-warp-cortex-svg polyline').count()).toBeGreaterThan(10);
  const bankCheck = await warp.locator('.lesson-demo-warp-cortex-svg polyline').evaluateAll((pls) => {
    // At centered fixation horizontal lines span row 0 (lower VF -> upper bank -> TOP y<113) to last row (upper VF -> lower bank -> BOTTOM y>113)
    return pls.length;
  });
  expect(bankCheck).toBeGreaterThan(10);
  await warp.getByRole('button', { name: 'Center (0, 0)' }).click();
  const centeredMidCheck = await warp.locator('.lesson-demo-warp-cortex-svg').evaluate((svg) => {
    const coral = [...svg.querySelectorAll('polyline[stroke="#ff5d54"]')].filter((p) => p.getAttribute('stroke-opacity') === '0.72');
    const violet = [...svg.querySelectorAll('polyline[stroke="#b678ea"]')].filter((p) => p.getAttribute('stroke-opacity') === '0.72');
    const titles = [...svg.querySelectorAll('text')];
    const rTitleFill = titles.find((t) => t.textContent === 'Right V1 (Left visual field)')?.getAttribute('fill');
    const lTitleFill = titles.find((t) => t.textContent === 'Left V1 (Right visual field)')?.getAttribute('fill');
    const avgY = (el) => {
      const pts = el.getAttribute('points').trim().split(/\s+/).map((pair) => Number(pair.split(',')[1]));
      return pts.reduce((a, b) => a + b, 0) / pts.length;
    };
    // First horizontal line is vy=-1 (lower VF -> upper bank -> TOP y < 113); last is vy=+1 (upper VF -> lower bank -> BOTTOM y > 113)
    return {
      rTitleFill,
      lTitleFill,
      rFirstY: avgY(coral[0]),
      rLastY: avgY(coral[coral.length - 1]),
      lFirstY: avgY(violet[0]),
      lLastY: avgY(violet[violet.length - 1]),
    };
  });
  expect(centeredMidCheck.rTitleFill).toBe('#ff5d54');
  expect(centeredMidCheck.lTitleFill).toBe('#b678ea');
  expect(centeredMidCheck.rFirstY).toBeLessThan(113);
  expect(centeredMidCheck.rLastY).toBeGreaterThan(113);
  expect(centeredMidCheck.lFirstY).toBeLessThan(113);
  expect(centeredMidCheck.lLastY).toBeGreaterThan(113);
  // Gaze-relative overlay splits at center (x=100) matching cortex map titles; static target stays hemifield-neutral; zero cyan.
  const centerOverlay = await readHemifieldOverlay();
  expect(centerOverlay.left).toEqual({ x: 0, width: 100, fill: centeredMidCheck.rTitleFill });
  expect(centerOverlay.right).toEqual({ x: 100, width: 100, fill: centeredMidCheck.lTitleFill });
  const padColorCheck = await warp.evaluate((el) => {
    const cyanHits = [...el.querySelectorAll('svg *')].filter(
      (n) => n.getAttribute('fill') === '#43dccb' || n.getAttribute('stroke') === '#43dccb',
    ).length;
    const staticHemifieldHits = [...el.querySelectorAll('.lesson-demo-warp-bg-pattern *')].filter(
      (n) => ['#ff5d54', '#b678ea'].includes(n.getAttribute('fill')) || ['#ff5d54', '#b678ea'].includes(n.getAttribute('stroke')),
    ).length;
    return { cyanHits, staticHemifieldHits };
  });
  expect(padColorCheck.cyanHits).toBe(0);
  expect(padColorCheck.staticHemifieldHits).toBe(0);
  await saveElementShot(warp, 'retina-retinotopic-v1-warp');
  await saveShot(page, 'retina-v1-arrival-stage');

  // 3. cortical-column
  const column = page.locator('.lesson-demo[data-demo-kind="cortical-column"]');
  await scrollElementIntoLessonView(column);
  await column.locator('[data-channel="magnocellular"]').click();
  await column.locator('[data-layer="L4Ca"]').click();
  await expect(column.locator('.lesson-demo-detail-card')).toContainText('LGN magnocellular layers 1–2');
  await saveElementShot(column, 'retina-cortical-column');

  // 4. Demo Lightbox Expand -> Live A11y/Status -> Zoom 2× graphic growth -> Escape & State/Focus Restore
  const expandBtn = column.locator('.lesson-demo-expand');
  await expandBtn.click();
  const lightbox = page.locator('#visual-lightbox');
  await expect(lightbox).toBeVisible();
  await expect(page.locator('#visual-lightbox-demo-host')).toBeVisible();
  await expect(page.locator('#visual-lightbox-image')).toBeHidden();
  await expect(page.locator('#visual-lightbox-kicker')).toHaveText('Interactive demo');
  await expect(page.locator('#visual-lightbox-close')).toHaveAttribute('aria-label', 'Close demo');

  const host = page.locator('#visual-lightbox-demo-host');
  const modalStatus = host.locator('.lesson-demo-lightbox-status');
  await expect(modalStatus).toHaveAttribute('aria-live', 'polite');
  await expect(modalStatus).not.toHaveAttribute('aria-hidden', 'true');
  await host.locator('[data-channel="parvocellular"]').click();
  await expect(modalStatus).toContainText('P · L4Cα');

  const fitSvgW = await host.locator('.lesson-demo-column-svg').evaluate((el) => el.getBoundingClientRect().width);
  await page.locator('#visual-lightbox-zoom').click();
  await expect(page.locator('#visual-lightbox-zoom')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#visual-lightbox-stage')).toHaveClass(/is-zoomed/);
  const zoomSvgW = await host.locator('.lesson-demo-column-svg').evaluate((el) => el.getBoundingClientRect().width);
  expect(zoomSvgW, `expected Zoom 2× to double column SVG (${fitSvgW} -> ${zoomSvgW})`).toBeGreaterThanOrEqual(fitSvgW * 1.95);
  expect(zoomSvgW, `expected Zoom 2× not to overshoot column SVG (${fitSvgW} -> ${zoomSvgW})`).toBeLessThanOrEqual(fitSvgW * 2.05);
  await saveShot(page, 'retina-cortical-column-lightbox-zoom');

  await page.locator('#visual-lightbox-zoom').click();
  const backSvgW = await host.locator('.lesson-demo-column-svg').evaluate((el) => el.getBoundingClientRect().width);
  expect(backSvgW).toBeLessThan(zoomSvgW - 100);

  await page.keyboard.press('Escape');
  await expect(lightbox).toBeHidden();
  await expect(host).toBeHidden();
  await expect(host).toBeEmpty();
  await expect(column.locator('[data-channel="parvocellular"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(column.locator('.lesson-demo-status').first()).toHaveAttribute('aria-live', 'polite');
  await expect(expandBtn).toBeFocused();

  // Verify Zoom 2× stays within [1.95×, 2.05×] for retinotopic-v1-warp (cortex map & pad) and receptive-field (svg & raster).
  for (const [kind, selectors] of [
    ['retinotopic-v1-warp', ['.lesson-demo-warp-cortex-svg', '.lesson-demo-warp-pad']],
    ['receptive-field', ['.lesson-demo-rf-svg', '.lesson-demo-rf-raster']],
  ]) {
    const demoEl = page.locator(`.lesson-demo[data-demo-kind="${kind}"]`);
    await scrollElementIntoLessonView(demoEl);
    await demoEl.locator('.lesson-demo-expand').click();
    await expect(lightbox).toBeVisible();
    const fitWidths = await Promise.all(
      selectors.map((sel) => host.locator(sel).evaluate((el) => el.getBoundingClientRect().width)),
    );
    await page.locator('#visual-lightbox-zoom').click();
    const zoomWidths = await Promise.all(
      selectors.map((sel) => host.locator(sel).evaluate((el) => el.getBoundingClientRect().width)),
    );
    selectors.forEach((sel, idx) => {
      const ratio = zoomWidths[idx] / fitWidths[idx];
      expect(ratio, `${kind} ${sel} Zoom 2× ratio (${fitWidths[idx]} -> ${zoomWidths[idx]})`).toBeGreaterThanOrEqual(1.95);
      expect(ratio, `${kind} ${sel} Zoom 2× ratio (${fitWidths[idx]} -> ${zoomWidths[idx]})`).toBeLessThanOrEqual(2.05);
    });
    await page.keyboard.press('Escape');
    await expect(lightbox).toBeHidden();
  }

  expect(errors, errors.join('\n')).toEqual([]);
});

test('face-recognition overhauled demos, cue sync, storyboard, and prose refs at 1440×900', async ({ page }) => {
  const errors = attachErrorListeners(page);
  await waitForLessonReady(page, '?lesson=face-recognition', { width: 1440, height: 900 });

  for (const kind of ['retinotopic-v1-warp', 'gabor-filter', 'methods-explorer', 'image-flip', 'composite-face']) {
    await expect(page.locator(`.lesson-demo[data-demo-kind="${kind}"]`)).toHaveCount(1);
  }

  // Zero raw inline entity syntax anywhere in rendered lesson scenes
  expect(await page.locator('#lesson-scenes').textContent()).not.toContain('[[entity:');

  // 1. retinotopic-v1-warp with reference portrait + foveal/peripheral acuity layers (no misleading hemifield cue binding)
  const warp = page.locator('.lesson-demo[data-demo-kind="retinotopic-v1-warp"]');
  await scrollElementIntoLessonView(warp);
  const bgImg = warp.locator('.lesson-demo-warp-bg-img.is-peripheral');
  await expect(bgImg).toHaveCount(1);
  await page.waitForFunction((img) => img.complete && img.naturalWidth > 0, await bgImg.elementHandle());
  await expect(warp.locator('.lesson-demo-warp-bg-img.is-foveal')).toHaveCount(1);
  await warp.getByRole('button', { name: 'Fixate right (+0.5, 0)' }).click();
  await expect(warp.locator('.lesson-demo-telemetry')).toContainText('Fixation: (+0.50, 0.00)');
  await saveElementShot(warp, 'face-retinotopic-v1-warp');

  // 2. gabor-filter canvas buffers + explicit energy scale labels (no misleading band->tract cue binding)
  const gabor = page.locator('.lesson-demo[data-demo-kind="gabor-filter"]');
  await scrollElementIntoLessonView(gabor);
  const canvasInfo = await gabor.locator('canvas').evaluateAll((canvases) => canvases.map((c) => {
    const ctx = c.getContext('2d');
    const data = ctx ? ctx.getImageData(0, 0, c.width, c.height).data : [];
    let nonZeroAlpha = 0;
    for (let i = 3; i < data.length; i += 4) if (data[i] > 0) nonZeroAlpha++;
    return { w: c.width, h: c.height, nonZeroAlpha };
  }));
  expect(canvasInfo.map((c) => c.w)).toEqual([24, 11, 24]);
  expect(canvasInfo.every((c) => c.nonZeroAlpha > 0)).toBe(true);

  await gabor.locator('[data-band="hsf"]').click();
  await gabor.locator('[data-orientation="45"]').click();
  await expect(gabor.locator('.lesson-demo-status').first()).toContainText('HSF · 45°');
  await expect(gabor.locator('.lesson-demo-telemetry')).toContainText('Norm RMS ([-1,1]):');
  await expect(gabor.locator('.lesson-demo-telemetry')).toContainText('Raw peak (conv):');
  await saveElementShot(gabor, 'face-gabor-filter');

  // 3. methods-explorer + verified universal-brain modalities (fNIRS yes, Single-unit no)
  const methods = page.locator('.lesson-demo[data-demo-kind="methods-explorer"]');
  await scrollElementIntoLessonView(methods);
  const ubToggle = methods.locator('[data-universal-brain-toggle]');
  await expect(ubToggle).toHaveAttribute('aria-pressed', 'true');
  await methods.locator('[data-method-id="fnirs"]').click();
  await expect(methods.locator('.lesson-demo-detail-card')).toContainText('Functional NIRS (fNIRS)');
  await expect(methods.locator('.lesson-demo-detail-card')).toContainText('universal-brain modality');
  await methods.locator('[data-method-id="single-unit"]').click();
  await expect(methods.locator('.lesson-demo-detail-card')).toContainText('Single-unit electrophysiology');
  await expect(methods.locator('.lesson-demo-detail-card')).not.toContainText('universal-brain modality');
  await methods.locator('[data-method-id="meg"]').click();
  await expect(methods.locator('.lesson-demo-detail-card')).toContainText('Magnetoencephalography (MEG)');
  await expect(methods.locator('.lesson-demo-detail-card')).toContainText('universal-brain modality');
  await saveElementShot(methods, 'face-methods-explorer');
  await ubToggle.click();
  await expect(ubToggle).toHaveAttribute('aria-pressed', 'false');
  await ubToggle.click();
  await expect(ubToggle).toHaveAttribute('aria-pressed', 'true');

  // 4. Scene 6 storyboard steps & Scene 7 prose entity refs
  const storyboardSteps = page.locator('.lesson-cue[data-cue-id="affect-pathway-storyboard"] .lesson-cue-step-btn');
  await expect(storyboardSteps).toHaveCount(3);
  await storyboardSteps.nth(1).scrollIntoViewIfNeeded();
  await storyboardSteps.nth(1).click();
  await expect(storyboardSteps.nth(1)).toHaveAttribute('aria-pressed', 'true');

  const scene7Refs = page.locator('#scene-biographical-semantic-episodic .prose-entity-ref');
  expect(await scene7Refs.count()).toBeGreaterThanOrEqual(5);

  await page.locator('#scene-fusiform-ffa').scrollIntoViewIfNeeded();
  await page.waitForTimeout(250);
  await saveShot(page, 'face-fusiform-ffa-stage');

  await page.locator('#scene-synthesis-network').scrollIntoViewIfNeeded();
  await page.waitForTimeout(250);
  await saveShot(page, 'face-synthesis-network-stage');

  expect(errors, errors.join('\n')).toEqual([]);
});

test('compact 390×844 viewport keeps zero horizontal overflow and >=44px demo controls', async ({ page }) => {
  const errors = attachErrorListeners(page);
  for (const query of ['?lesson=retina-to-v1', '?lesson=face-recognition']) {
    await waitForLessonReady(page, query, { width: 390, height: 844 });
    const overflow = await page.evaluate(() => {
      const pageScroll = document.getElementById('page-scroll');
      return {
        docScroll: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
        paneScroll: pageScroll ? pageScroll.scrollWidth : 0,
        paneClient: pageScroll ? pageScroll.clientWidth : 0,
      };
    });
    expect(overflow.docScroll, `${query} doc overflow`).toBeLessThanOrEqual(overflow.innerWidth + 1);
    expect(overflow.paneScroll, `${query} pane overflow`).toBeLessThanOrEqual(overflow.paneClient + 1);

    const undersized = await page.evaluate(() => {
      // Every demo control (buttons & range inputs, excluding inline prose glossary/entity/LO tokens in promptMarkdown)
      const els = [...document.querySelectorAll('.lesson-demo button:not(.objective-ref):not(.prose-entity-ref):not(.glossary-term), .lesson-demo input[type="range"]')];
      return els
        .map((el) => {
          const r = el.getBoundingClientRect();
          return { tag: el.tagName, text: el.textContent?.trim() || el.getAttribute('aria-label') || el.id, w: r.width, h: r.height };
        })
        .filter((item) => (item.w > 0 || item.h > 0) && (item.h < 43.5 || item.w < 43.5));
    });
    expect(undersized, `${query} undersized demo controls: ${JSON.stringify(undersized)}`).toEqual([]);

    const interactiveSvgKids = await page.evaluate(() => {
      const kids = [...document.querySelectorAll('.lesson-demo svg *')];
      return kids
        .filter((el) => el.hasAttribute('role') || el.hasAttribute('tabindex') || getComputedStyle(el).cursor === 'pointer')
        .map((el) => ({ tag: el.tagName, cls: el.getAttribute('class') || '' }));
    });
    expect(interactiveSvgKids, `${query} unexpected interactive SVG children: ${JSON.stringify(interactiveSvgKids)}`).toEqual([]);
  }
  await saveShot(page, 'face-mobile-390x844');
  expect(errors, errors.join('\n')).toEqual([]);
});

test('no-webgl=1 and prefers-reduced-motion retain full interactive demo and lightbox parity', async ({ page }) => {
  const errors = attachErrorListeners(page);
  const threeRequests = [];
  page.on('request', (req) => {
    if (/\/three(\b|[-_.])/i.test(req.url())) threeRequests.push(req.url());
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await waitForLessonReady(page, '?no-webgl=1&lesson=face-recognition', { width: 1280, height: 800 });

  await expect(page.locator('#app')).toHaveAttribute('data-state', 'fallback');
  for (const kind of ['retinotopic-v1-warp', 'gabor-filter', 'methods-explorer', 'image-flip', 'composite-face']) {
    await expect(page.locator(`.lesson-demo[data-demo-kind="${kind}"]`)).toHaveCount(1);
  }

  const gabor = page.locator('.lesson-demo[data-demo-kind="gabor-filter"]');
  await gabor.scrollIntoViewIfNeeded();
  await gabor.locator('[data-band="hsf"]').click();
  await expect(gabor.locator('.lesson-demo-status').first()).toContainText('HSF');

  const methods = page.locator('.lesson-demo[data-demo-kind="methods-explorer"]');
  await methods.scrollIntoViewIfNeeded();
  await methods.locator('[data-method-id="single-unit"]').click();
  await expect(methods.locator('.lesson-demo-detail-card')).toContainText('Single-unit electrophysiology');

  const expandBtn = methods.locator('.lesson-demo-expand');
  await expandBtn.click();
  await expect(page.locator('#visual-lightbox')).toBeVisible();
  await expect(page.locator('#visual-lightbox-demo-host [data-method-id="single-unit"]')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#visual-lightbox-close').click();
  await expect(page.locator('#visual-lightbox')).toBeHidden();
  await expect(methods.locator('[data-method-id="single-unit"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(expandBtn).toBeFocused();

  // Verify figure lightbox restores aria-label="Close figure" after demo mode.
  const figureImg = page.locator('#lesson-scenes img[data-declared-asset]').first();
  await figureImg.scrollIntoViewIfNeeded();
  await figureImg.click();
  await expect(page.locator('#visual-lightbox')).toBeVisible();
  await expect(page.locator('#visual-lightbox-close')).toHaveAttribute('aria-label', 'Close figure');
  await expect(page.locator('#visual-lightbox-kicker')).toHaveText('Figure view');
  await page.keyboard.press('Escape');
  await expect(page.locator('#visual-lightbox')).toBeHidden();

  expect(threeRequests, `unexpected Three.js fetches under ?no-webgl=1: ${threeRequests.join(', ')}`).toEqual([]);
  expect(errors, errors.join('\n')).toEqual([]);
});
