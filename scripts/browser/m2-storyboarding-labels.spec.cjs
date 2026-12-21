const { test, expect } = require('@playwright/test');

const { BASE_URL, monitor } = require('./helpers.cjs');

async function ready(page, viewport = { width: 1440, height: 900 }, path = '') {
  await page.setViewportSize(viewport);
  await page.goto(new URL(path, BASE_URL).href);
  await page.waitForFunction(() => ['ready', 'fallback'].includes(document.getElementById('app')?.dataset.state));
}

function buildM2TestLesson() {
  const filler = Array.from({ length: 8 }, (_, i) => `Paragraph ${i + 1} provides vertical scrolling space for cue testing.`).join('\n\n');
  return [
    '---',
    'title: "M2 Storyboarding & Labels Regression"',
    'schema: 2',
    'status: draft',
    'autoLabelProse: true',
    '---',
    '',
    '# M2 Storyboarding & Labels Regression',
    '',
    'Intro paragraph referencing [[entity:region.v1|Primary V1]].',
    '',
    '```atlas-scene',
    'id: scene-one',
    'title: "Asymmetry & Cascade"',
    'visual: atlas',
    'camera: home',
    'show: [layer.cortex, region.v1, region.v2, region.fg4, region.lgn]',
    'legend: [region.v1, region.fg4, region.lgn]',
    'fidelity: [fidelity.cortex, fidelity.julich-regions, fidelity.lesson-annotations, fidelity.chronometric-cascade, fidelity.lesson-demos]',
    'selection:',
    '  selected: null',
    '  emphasized: [region.fg4:R]',
    '  secondary: [region.fg4:L]',
    '  strength: 0.8',
    'labels:',
    '  - target: region.v1:R',
    '    text: "V1 (R)"',
    '  - target: region.fg4:R',
    '    text: "FG4 (R)"',
    'markers:',
    '  - id: demo-locus',
    '    kind: locus',
    '    label: "Demo focus locus"',
    '    mni: [28, -60, -10]',
    'cascade:',
    '  cycleMs: 2400',
    '  mode: once',
    '  trigger: auto',
    '  stages:',
    '    - label: "Early V1 arrival"',
    '      atMs: 60',
    '      targets: [region.v1:R]',
    '    - label: "Fusiform stage"',
    '      atMs: 170',
    '      targets: [region.fg4:R]',
    'controls: { mode: look }',
    'layout: dominant',
    '```',
    '',
    '## Scene One: Asymmetry & Cascade',
    '',
    'Compare [[entity:region.fg4:R|Right FFA]], [[entity:region.lgn|LGN relay]], and hidden [[entity:region.mt|Hidden MT]] in the live 3D view.',
    '',
    '```atlas-callout',
    'kind: check',
    'title: "Collapsed answer check"',
    'prompt: "Which visual area immediately surrounds V1?"',
    'answer: "Visual area [[entity:region.v2|Area V2]] surrounds V1."',
    '```',
    '',
    '```atlas-demo',
    'kind: receptive-field',
    'title: "Marker Prompt Demo"',
    'caption: "Demonstrates inline marker references inside demo prompts."',
    'prompt: "Inspect [[entity:demo-locus|Focus locus]] in the scene."',
    '```',
    '',
    '```atlas-cue',
    'id: click-only-cue',
    'label: "Manual click cue"',
    'trigger: click',
    'caption: "Activated strictly on click"',
    'selection:',
    '  selected: null',
    '  emphasized: [region.lgn:R]',
    '  strength: 0.75',
    'cascade: null',
    '```',
    '',
    filler,
    '',
    '```atlas-cue',
    'id: later-scroll-cue',
    'label: "Later scroll cue"',
    'trigger: scroll',
    'caption: "Later scroll cue took over"',
    '```',
    '',
    '```atlas-cue',
    'id: grp-a',
    'label: "Group A"',
    'group: compare-group',
    'trigger: click',
    'caption: "Group A active"',
    '```',
    '',
    '```atlas-cue',
    'id: grp-b',
    'label: "Group B"',
    'group: compare-group',
    'trigger: click',
    'caption: "Group B active"',
    '```',
    '',
    '```atlas-cue',
    'id: multi-step',
    'label: "Two-step breakout"',
    'trigger: click',
    'steps:',
    '  - id: step-one',
    '    label: "Focus V1"',
    '    caption: "Step one caption"',
    '  - id: step-two',
    '    label: "Focus FG4"',
    '    caption: "Step two caption"',
    '```',
    '',
    '```atlas-cue',
    'id: manual-cascade-cue',
    'label: "Manual sequence"',
    'trigger: click',
    'cascade:',
    '  cycleMs: 2400',
    '  mode: manual',
    '  trigger: click',
    '  stages:',
    '    - label: "Manual A"',
    '      atMs: 50',
    '      targets: [region.v1:R]',
    '    - label: "Manual B"',
    '      atMs: 150',
    '      targets: [region.fg4:R]',
    '```',
    '',
    '```atlas-cue',
    'id: paused-playback-cue',
    'label: "Paused playback sequence"',
    'trigger: click',
    'playback: { playing: false, speed: 65, settled: false }',
    'cascade:',
    '  cycleMs: 2000',
    '  mode: loop',
    '  trigger: click',
    '  stages:',
    '    - label: "Paused A"',
    '      atMs: 50',
    '      targets: [region.v1:R]',
    '    - label: "Paused B"',
    '      atMs: 150',
    '      targets: [region.fg4:R]',
    '```',
    '',
    '```atlas-cue',
    'id: loop-wrap-cue',
    'label: "Loop wrap sequence"',
    'trigger: click',
    'playback: { playing: true, speed: 70, settled: false }',
    'cascade:',
    '  cycleMs: 1000',
    '  mode: loop',
    '  trigger: auto',
    '  stages:',
    '    - label: "Wrap A"',
    '      atMs: 10',
    '      targets: [region.v1:R]',
    '    - label: "Wrap B"',
    '      atMs: 60',
    '      targets: [region.fg4:R]',
    '```',
    '',
    filler,
    '',
  ].join('\n');
}

function buildCompactScrollCascadeLesson() {
  const filler = Array.from({ length: 14 }, (_, i) => `Scroll filler paragraph ${i + 1} drives scroll-linked cascade progress.`).join('\n\n');
  return [
    '---',
    'title: "M2 Eight-Stage Scroll Cascade"',
    'schema: 2',
    'status: draft',
    '---',
    '',
    '# M2 Eight-Stage Scroll Cascade',
    '',
    '```atlas-scene',
    'id: eight-stage',
    'title: "Eight Stages"',
    'visual: atlas',
    'camera: home',
    'show: [layer.cortex, region.v1, region.fg4, region.lgn]',
    'fidelity: [fidelity.cortex, fidelity.julich-regions, fidelity.chronometric-cascade]',
    'cascade:',
    '  cycleMs: 4000',
    '  mode: loop',
    '  trigger: scroll',
    '  stages:',
    '    - { label: "S1", atMs: 10, targets: [region.lgn] }',
    '    - { label: "S2", atMs: 20, targets: [region.v1] }',
    '    - { label: "S3", atMs: 30, targets: [region.fg4] }',
    '    - { label: "S4", atMs: 40, targets: [region.lgn] }',
    '    - { label: "S5", atMs: 50, targets: [region.v1] }',
    '    - { label: "S6", atMs: 60, targets: [region.fg4] }',
    '    - { label: "S7", atMs: 70, targets: [region.lgn] }',
    '    - { label: "S8", atMs: 80, targets: [region.v1] }',
    'controls: { mode: look }',
    'layout: dominant',
    '```',
    '',
    '## Eight Stages',
    '',
    filler,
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

test('M2 storyboarding, prose refs, bilateral legend, cascade scrubber, and active label highlights', async ({ page }) => {
  const errors = monitor(page);
  await ready(page);
  await importLesson(page, buildM2TestLesson());

  await expect(page.locator('#scene-count')).toContainText('Scene 1 of 1');

  // Bilateral asymmetry legend role: FG4 (R > L)
  await expect(page.locator('#stage-legend')).toContainText('(R > L)');

  // Hidden prose ref is disabled honestly
  const hiddenMtRef = page.locator('.prose-entity-ref[data-entity-target="region.mt"]');
  await expect(hiddenMtRef).toBeDisabled();

  // Auto-prose transient pill renders once the prose-referenced LGN scrolls into view (absent from explicit labels)
  await page.waitForTimeout(150);
  await page.evaluate(() => {
    const surface = document.getElementById('page-scroll');
    const lgnEl = document.querySelector('.prose-entity-ref[data-entity-target="region.lgn"]');
    if (surface && lgnEl) {
      const top = lgnEl.getBoundingClientRect().top - surface.getBoundingClientRect().top + surface.scrollTop - 160;
      surface.scrollTo({ top: Math.max(0, top), behavior: 'instant' });
      surface.dispatchEvent(new Event('scroll'));
    }
  });
  await expect(page.locator('.lbl3d-transient').filter({ hasText: /LGN|Lateral geniculate/i })).toHaveCount(1);

  // Collapsed callout answer must NOT leak an auto-prose 3D pill until expanded
  const v2Pill = page.locator('.lbl3d-transient').filter({ hasText: 'Area V2' });
  const answerSummary = page.locator('.lesson-callout-answer > summary').first();
  await expect(v2Pill).toHaveCount(0);
  await answerSummary.click();
  await expect(v2Pill).toHaveCount(1);
  await answerSummary.click();
  await expect(v2Pill).toHaveCount(0);

  // Demo prompt resolves inline marker ref (never raw [[entity:...]])
  const demoMarkerRef = page.locator('.lesson-demo .prose-entity-ref[data-entity-target="demo-locus"]');
  await expect(demoMarkerRef).toHaveCount(1);
  await expect(demoMarkerRef).toHaveText('Focus locus');
  await expect(page.locator('.lesson-demo')).not.toContainText('[[entity:');

  // Cascade scrubber renders, highlights active label pill, never flashes "cycle reset", and commits seek phase on Play
  const cascadeBar = page.locator('#stage-cascade');
  await expect(cascadeBar).toBeVisible();
  const readout = page.locator('#cascade-readout');
  await expect(readout).not.toContainText('cycle reset');
  await expect(page.locator('#cascade-track .stage-cascade-dot')).toHaveCount(2);

  await page.locator('#cascade-next').click();
  await expect(page.locator('#cascade-track .stage-cascade-dot').nth(1)).toHaveAttribute('aria-pressed', 'true');
  await expect(readout).toContainText('Fusiform stage');
  await expect(page.locator('.lbl3d.is-cascade-active').filter({ hasText: 'FG4 (R)' })).toHaveCount(1);

  await page.locator('#cascade-prev').click();
  await expect(page.locator('#cascade-track .stage-cascade-dot').nth(0)).toHaveAttribute('aria-pressed', 'true');
  await expect(readout).toContainText('Early V1 arrival');
  await expect(page.locator('.lbl3d.is-cascade-active').filter({ hasText: 'V1 (R)' })).toHaveCount(1);

  // Play resumes from sought stage 0 (does NOT jump immediately back to stage 1)
  const playBtn = page.locator('#cascade-play-toggle');
  await expect(playBtn).toHaveText('Play');
  await playBtn.click();
  await page.waitForTimeout(600);
  await expect(readout).toContainText('Early V1 arrival');
  // Once cascade completes and shows Replay
  await expect(readout).toContainText('· complete', { timeout: 6000 });
  await expect(playBtn).toHaveText('Replay');
  // Selecting final dot after completion clears completion cleanly so Play finishes to Replay again
  await page.locator('#cascade-track .stage-cascade-dot').nth(1).click();
  await expect(playBtn).toHaveText('Play');
  await expect(readout).toContainText('Fusiform stage');
  await expect(readout).not.toContainText('· complete');
  await playBtn.click();
  await expect(readout).toContainText('· complete', { timeout: 4000 });
  await expect(playBtn).toHaveText('Replay');
  await playBtn.click();
  await expect(readout).not.toContainText('· complete');

  // Grouped segmented cues
  const cueGroup = page.locator('.lesson-cue-group[data-cue-group="compare-group"]');
  await expect(cueGroup).toBeVisible();
  await expect(cueGroup.locator('.lesson-cue')).toHaveCount(2);

  // Clicking click-only-cue with cascade: null clears .is-cascade-active immediately
  await page.locator('.lesson-cue-trigger[data-cue-id="click-only-cue"]').click();
  await expect(page.locator('.lesson-cue-trigger[data-cue-id="click-only-cue"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#stage-caption')).toContainText('Activated strictly on click');
  await expect(page.locator('.lbl3d.is-cascade-active')).toHaveCount(0);

  // Wait for the cue click's smooth scroll settlement before scrolling onward
  await page.waitForTimeout(850);

  // Scrolling past later-scroll-cue yields control from the earlier click cue
  await page.evaluate(() => {
    const surface = document.getElementById('page-scroll');
    const cueEl = document.querySelector('.lesson-cue[data-cue-id="later-scroll-cue"]');
    const top = cueEl.getBoundingClientRect().top - surface.getBoundingClientRect().top + surface.scrollTop + 40;
    surface.scrollTo({ top, behavior: 'instant' });
    surface.dispatchEvent(new Event('scroll'));
  });
  await expect(page.locator('.lesson-cue-trigger[data-cue-id="later-scroll-cue"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#stage-caption')).toContainText('Later scroll cue took over');

  // Manual cascade hides Play while keeping Prev/Next
  await page.locator('.lesson-cue-trigger[data-cue-id="manual-cascade-cue"]').click();
  await expect(playBtn).toBeHidden();
  await expect(readout).toContainText('Manual A');
  await page.locator('#cascade-next').click();
  await expect(readout).toContainText('Manual B');

  // playback.playing: false disables Play while keeping manual stepping enabled
  await page.locator('.lesson-cue-trigger[data-cue-id="paused-playback-cue"]').click();
  await expect(playBtn).toBeVisible();
  await expect(playBtn).toHaveText('Play');
  await expect(playBtn).toBeDisabled();
  await expect(readout).toContainText('Paused A');
  await page.locator('#cascade-next').click();
  await expect(readout).toContainText('Paused B');
  await page.locator('#cascade-prev').click();
  await expect(readout).toContainText('Paused A');

  // Activating a playing loop cascade re-enables Play and wraps through Wrap A -> Wrap B -> Wrap A without "cycle reset" or empty readout
  await page.locator('.lesson-cue-trigger[data-cue-id="loop-wrap-cue"]').click();
  await expect(playBtn).toBeVisible();
  await expect(playBtn).toBeEnabled();
  await expect(playBtn).toHaveText('Pause');
  const wrapResult = await page.evaluate(async () => {
    const el = document.getElementById('cascade-readout');
    const started = performance.now();
    const transitions = [];
    while (performance.now() - started < 2600) {
      const text = (el?.textContent ?? '').trim();
      if (!text || /cycle reset/i.test(text)) {
        return { error: text || '<empty>', transitions };
      }
      const isA = text.includes('Wrap A');
      const isB = text.includes('Wrap B');
      if (transitions.length === 0 && isA) transitions.push('A');
      else if (transitions.length === 1 && isB) transitions.push('B');
      else if (transitions.length === 2 && isA) {
        transitions.push('A2');
        break;
      }
      await new Promise((r) => setTimeout(r, 40));
    }
    return { error: null, transitions };
  });
  expect(wrapResult.error).toBeNull();
  expect(wrapResult.transitions).toEqual(['A', 'B', 'A2']);

  // Multi-step cue storyboard navigation
  await page.locator('.lesson-cue-trigger[data-cue-id="multi-step"]').click();
  await expect(page.locator('#stage-caption')).toContainText('Step one caption');
  await expect(page.locator('.lesson-cue-step-btn[data-step-id="step-one"]')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('.lesson-cue[data-cue-id="multi-step"] .lesson-cue-step-nav[aria-label="Next step"]').click();
  await expect(page.locator('#stage-caption')).toContainText('Step two caption');
  await expect(page.locator('.lesson-cue-step-btn[data-step-id="step-two"]')).toHaveAttribute('aria-pressed', 'true');

  // Scroll back to top and hover + click inline prose entity ref
  await page.evaluate(() => {
    const surface = document.getElementById('page-scroll');
    surface.scrollTo({ top: 0, behavior: 'instant' });
    surface.dispatchEvent(new Event('scroll'));
  });
  const ffaRef = page.locator('.prose-entity-ref[data-entity-target="region.fg4:R"]');
  await expect(ffaRef).toBeVisible();
  await ffaRef.hover();
  await expect(ffaRef).toHaveAttribute('data-active', 'true');
  await ffaRef.click();
  await expect(page.locator('#anatomy-inspector')).toBeVisible();
  await expect(page.locator('#anatomy-inspector-title')).toContainText('FG4');
  expect(errors).toEqual([]);
});

test('compact 320px 8-stage scroll-triggered cascade wraps cleanly without horizontal overflow', async ({ page }) => {
  const errors = monitor(page);
  await ready(page, { width: 320, height: 568 });
  await importLesson(page, buildCompactScrollCascadeLesson());

  await expect(page.locator('#cascade-track .stage-cascade-dot')).toHaveCount(8);
  await expect(page.locator('#cascade-readout')).toContainText('S1');

  const layoutMetrics = await page.evaluate(() => {
    const bar = document.getElementById('stage-cascade');
    const track = document.getElementById('cascade-track');
    const dots = [...track.querySelectorAll('.stage-cascade-dot')].map((el) => {
      const r = el.getBoundingClientRect();
      return { w: r.width, h: r.height, right: r.right };
    });
    return {
      barRight: bar.getBoundingClientRect().right,
      trackOverflow: track.scrollWidth > track.clientWidth + 1,
      docOverflow: document.documentElement.scrollWidth > window.innerWidth + 1,
      minDotW: Math.min(...dots.map((d) => d.w)),
      minDotH: Math.min(...dots.map((d) => d.h)),
      maxDotRight: Math.max(...dots.map((d) => d.right)),
    };
  });
  expect(layoutMetrics.trackOverflow).toBe(false);
  expect(layoutMetrics.docOverflow).toBe(false);
  expect(layoutMetrics.minDotW).toBeGreaterThanOrEqual(44);
  expect(layoutMetrics.minDotH).toBeGreaterThanOrEqual(44);
  expect(layoutMetrics.maxDotRight).toBeLessThanOrEqual(layoutMetrics.barRight + 1);

  // Scrolling advances the scroll-triggered cascade past S1 (after initial open rAFs release scroll suppression)
  await page.waitForTimeout(150);
  await page.evaluate(() => {
    const surface = document.getElementById('page-scroll');
    surface.scrollTo({ top: surface.scrollHeight, behavior: 'instant' });
    surface.dispatchEvent(new Event('scroll'));
  });
  await expect(page.locator('#cascade-readout')).toContainText('S8');
  expect(errors).toEqual([]);
});

test('M2 lesson works in ?no-webgl=1 fallback with cascade stepping and prose ref card activation', async ({ page }) => {
  const errors = monitor(page);
  await ready(page, { width: 1280, height: 800 }, '?no-webgl=1');
  await importLesson(page, buildM2TestLesson());

  await expect(page.locator('#scene-count')).toContainText('Scene 1 of 1');
  await expect(page.locator('#stage-cascade')).toBeVisible();
  await expect(page.locator('#cascade-play-toggle')).toBeHidden();
  await expect(page.locator('#cascade-readout')).toContainText('Early V1 arrival');
  await expect(page.locator('#cascade-readout')).not.toContainText('cycle reset');

  await page.locator('#cascade-next').click();
  await expect(page.locator('#cascade-readout')).toContainText('Fusiform stage');
  await expect(page.locator('#cascade-track .stage-cascade-dot').nth(1)).toHaveAttribute('aria-pressed', 'true');

  await page.locator('#cascade-prev').click();
  await expect(page.locator('#cascade-readout')).toContainText('Early V1 arrival');

  const lgnRef = page.locator('.prose-entity-ref[data-entity-target="region.lgn"]');
  await expect(lgnRef).toBeVisible();
  await lgnRef.click();
  await expect(page.locator('#anatomy-inspector')).toBeVisible();
  await expect(page.locator('#anatomy-inspector-title')).toContainText('Lateral geniculate nucleus');
  expect(errors).toEqual([]);
});

test('Skip disables cascade Play and recovers on subsequent playing scene navigation', async ({ page }) => {
  const errors = monitor(page);
  await ready(page);
  const filler = Array.from({ length: 10 }, (_, i) => `Filler paragraph ${i + 1} separates scenes cleanly for Skip testing.`).join('\n\n');
  const skipLesson = [
    '---',
    'title: "M2 Skip Recovery Regression"',
    'schema: 2',
    'status: draft',
    '---',
    '',
    '# M2 Skip Recovery Regression',
    '',
    '```atlas-scene',
    'id: scene-a',
    'title: "Scene A"',
    'visual: atlas',
    'camera: home',
    'show: [layer.cortex, region.v1, region.lgn]',
    'fidelity: [fidelity.cortex, fidelity.julich-regions, fidelity.chronometric-cascade]',
    'cascade:',
    '  cycleMs: 2400',
    '  mode: loop',
    '  trigger: auto',
    '  stages:',
    '    - { label: "A1", atMs: 50, targets: [region.lgn] }',
    '    - { label: "A2", atMs: 150, targets: [region.v1] }',
    'controls: { mode: look }',
    'layout: dominant',
    '```',
    '',
    '## Scene A',
    '',
    filler,
    '',
    '```atlas-scene',
    'id: scene-b',
    'title: "Scene B"',
    'visual: atlas',
    'camera:',
    '  position: [190, 40, -140]',
    '  target: [0, -6, 0]',
    '  transition: { kind: ease, durationMs: 2500 }',
    'show: [layer.cortex, region.v1, region.fg4, region.lgn]',
    'fidelity: [fidelity.cortex, fidelity.julich-regions, fidelity.chronometric-cascade]',
    'cascade:',
    '  cycleMs: 2400',
    '  mode: loop',
    '  trigger: auto',
    '  stages:',
    '    - { label: "B1", atMs: 50, targets: [region.v1] }',
    '    - { label: "B2", atMs: 150, targets: [region.fg4] }',
    'controls: { mode: look }',
    'layout: dominant',
    '```',
    '',
    '## Scene B',
    '',
    filler,
    '',
    '```atlas-scene',
    'id: scene-c',
    'title: "Scene C"',
    'visual: atlas',
    'camera: home',
    'show: [layer.cortex, region.v1, region.lgn]',
    'fidelity: [fidelity.cortex, fidelity.julich-regions, fidelity.chronometric-cascade]',
    'cascade:',
    '  cycleMs: 2400',
    '  mode: loop',
    '  trigger: auto',
    '  stages:',
    '    - { label: "C1", atMs: 50, targets: [region.lgn] }',
    '    - { label: "C2", atMs: 150, targets: [region.v1] }',
    'controls: { mode: look }',
    'layout: dominant',
    '```',
    '',
    '## Scene C',
    '',
    filler,
    '',
  ].join('\n');
  await importLesson(page, skipLesson);
  await expect(page.locator('#scene-count')).toContainText('Scene 1 of 3');
  const playBtn = page.locator('#cascade-play-toggle');
  await expect(playBtn).toBeEnabled();

  await page.locator('#scene-next').click();
  await expect(page.locator('#scene-skip')).toBeVisible();
  await page.locator('#scene-skip').click();
  await expect(page.locator('#scene-count')).toContainText('Scene 2 of 3');
  await expect(playBtn).toBeDisabled();

  await page.locator('#scene-previous').click();
  await expect(page.locator('#scene-count')).toContainText('Scene 1 of 3');
  await expect(playBtn).toBeEnabled();
  await expect(playBtn).toHaveText('Pause');
  expect(errors).toEqual([]);
});
