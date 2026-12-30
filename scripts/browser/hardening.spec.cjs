const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');

const { BASE_URL, monitor, openImportDialog, openViewerControls, openFullControls, closeViewerControls } = require('./helpers.cjs');
const AXE_SOURCE = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');

async function waitForQuietRequests(page, active, quietMs = 400) {
  for (;;) {
    await page.waitForTimeout(quietMs);
    if (active.size === 0) return;
  }
}

async function seriousAccessibilityViolations(page) {
  await page.waitForTimeout(200); // Audit the settled CSS state, not the initial 150 ms control transition.
  await page.evaluate(AXE_SOURCE);
  return page.evaluate(async () => {
    const result = await axe.run(document, {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] },
    });
    return result.violations
      .filter(({ impact }) => impact === 'serious' || impact === 'critical')
      .map(({ id, impact, help, nodes }) => ({
        id,
        impact,
        help,
        targets: nodes.map(({ target }) => target),
      }));
  });
}

test('compact workspaces and modal surfaces pass serious automated accessibility checks', async ({ page }) => { // Tests INV-9, INV-10, INV-30, INV-42
  const errors = monitor(page);
  const audits = {};
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(BASE_URL);
  await page.waitForFunction(() => document.getElementById('app')?.dataset.state === 'ready');
  audits.atlas = await seriousAccessibilityViolations(page);

  await page.locator('#lessons-trigger').click();
  audits.drawer = await seriousAccessibilityViolations(page);
  await page.keyboard.press('Escape');
  await openImportDialog(page);
  audits.import = await seriousAccessibilityViolations(page);
  await page.keyboard.press('Escape');

  await page.goto(new URL('?lesson=retina-to-v1', BASE_URL).href);
  await page.waitForFunction(() => document.getElementById('app')?.dataset.state === 'ready');
  audits.lesson = await seriousAccessibilityViolations(page);
  await page.locator('#lesson-model-sources-trigger').click();
  audits.modelSources = await seriousAccessibilityViolations(page);
  await expect(page.locator('#fidelity-panel')).toContainText(
    'Event rates, rhythms, bursts, time dilation, the common 40 MNI mm/display-second speed at activity speed 70, and playback scaling are illustrative rather than measured LGN or V1 physiology or universal axonal conduction velocity.',
  );
  await page.locator('#fidelity-close').click();

  await page.locator('#anatomy-browser').evaluate(element => { element.open = true; });
  await page.locator('#anatomy-options [data-inspectable-id="region.lgn"]').evaluate(element => element.click());
  audits.anatomyInspector = await seriousAccessibilityViolations(page);

  await page.goto(new URL('?no-webgl=1&lesson=retina-to-v1', BASE_URL).href);
  await page.waitForFunction(() => document.getElementById('app')?.dataset.state === 'fallback');
  audits.noWebglLesson = await seriousAccessibilityViolations(page);

  expect(audits).toEqual({
    atlas: [],
    drawer: [],
    import: [],
    lesson: [],
    modelSources: [],
    anatomyInspector: [],
    noWebglLesson: [],
  });
  expect(errors).toEqual([]);
});

test('inactive lesson prose retains full text opacity', async ({ page }) => { // Tests INV-50
  const errors = monitor(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(new URL('?lesson=retina-to-v1', BASE_URL).href);
  await page.waitForFunction(() => document.getElementById('app')?.dataset.state === 'ready');

  const inactiveSceneOpacity = await page.locator('.lesson-scene:not(.is-active)').first()
    .evaluate(element => Number.parseFloat(getComputedStyle(element).opacity));
  expect(inactiveSceneOpacity).toBe(1);
  expect(errors).toEqual([]);
});

test('semantic typography roles stay distinct without downloaded font assets', async ({ page }) => { // Tests INV-59, FAIL-52
  const errors = monitor(page);
  await page.goto(new URL('?lesson=retina-to-v1', BASE_URL).href);
  await page.waitForFunction(() => document.getElementById('app')?.dataset.state === 'ready');

  const typography = await page.evaluate(() => {
    const root = getComputedStyle(document.documentElement);
    const requiredTokens = [
      '--type-display-size', '--type-display-leading', '--type-display-tracking',
      '--type-headline-size', '--type-headline-leading', '--type-headline-tracking',
      '--type-title-size', '--type-body-size', '--type-body-leading',
      '--type-support-size', '--type-control-size', '--type-label-size', '--type-micro-size',
    ];
    const eyebrow = getComputedStyle(document.querySelector('.lesson-drawer .eyebrow'));
    const sceneNumber = getComputedStyle(document.querySelector('.scene-number'));
    const value = getComputedStyle(document.querySelector('.val'));
    return {
      tokens: Object.fromEntries(requiredTokens.map((name) => [name, root.getPropertyValue(name).trim()])),
      eyebrow: {
        fontFamily: eyebrow.fontFamily,
        fontSize: parseFloat(eyebrow.fontSize),
        fontWeight: Number.parseInt(eyebrow.fontWeight, 10),
        letterSpacing: eyebrow.letterSpacing,
        textTransform: eyebrow.textTransform,
      },
      numericVariants: [sceneNumber.fontVariantNumeric, value.fontVariantNumeric],
      fontResources: performance.getEntriesByType('resource')
        .filter(({ name }) => /\\.(?:woff2?|ttf|otf)(?:\\?|$)/i.test(name))
        .map(({ name }) => name),
    };
  });

  expect(Object.values(typography.tokens).every(Boolean)).toBe(true);
  expect(typography.eyebrow.fontFamily.toLowerCase()).toContain('mono');
  expect(typography.eyebrow.fontSize).toBeLessThanOrEqual(12);
  expect(typography.eyebrow.fontWeight).toBeGreaterThanOrEqual(600);
  expect(typography.eyebrow.letterSpacing).not.toBe('normal');
  expect(typography.eyebrow.textTransform).toBe('uppercase');
  for (const variant of typography.numericVariants) expect(variant).toContain('tabular-nums');
  expect(typography.fontResources).toEqual([]);
  expect(errors).toEqual([]);
});

test('lesson prose keeps a readable size, measure, and display rhythm', async ({ page }) => { // Tests INV-59, FAIL-52
  const errors = monitor(page);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(new URL('?lesson=retina-to-v1', BASE_URL).href);
  await page.waitForFunction(() => document.getElementById('app')?.dataset.state === 'ready');

  const wide = await page.evaluate(() => {
    const paragraph = document.querySelector('.scene-copy p');
    const paragraphStyle = getComputedStyle(paragraph);
    const probe = document.createElement('span');
    probe.style.cssText = `position: fixed; visibility: hidden; display: block; width: 1ch; font: ${paragraphStyle.font}`;
    document.body.append(probe);
    const measure = paragraph.getBoundingClientRect().width / probe.getBoundingClientRect().width;
    probe.remove();
    const display = getComputedStyle(document.querySelector('.lesson-intro h1'));
    return {
      measure,
      displayTrackingEm: parseFloat(display.letterSpacing) / parseFloat(display.fontSize),
    };
  });
  expect(wide.measure).toBeGreaterThanOrEqual(40);
  expect(wide.measure).toBeLessThanOrEqual(65);
  expect(wide.displayTrackingEm).toBeGreaterThanOrEqual(-0.04);

  await page.setViewportSize({ width: 390, height: 844 });
  const compact = await page.evaluate(() => ['p', 'li', 'blockquote'].map((tag) => {
    const style = getComputedStyle(document.querySelector(`.scene-copy ${tag}`));
    return { tag, fontSize: parseFloat(style.fontSize), lineHeight: parseFloat(style.lineHeight) };
  }));
  expect(compact.every(({ fontSize }) => fontSize >= 16)).toBe(true);
  expect(new Set(compact.map(({ fontSize }) => fontSize)).size).toBe(1);
  expect(new Set(compact.map(({ lineHeight }) => lineHeight)).size).toBe(1);
  expect(errors).toEqual([]);
});

test('long lesson and stage headings wrap without horizontal overflow', async ({ page }) => { // Tests INV-59, FAIL-52
  const errors = monitor(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(new URL('?lesson=retina-to-v1', BASE_URL).href);
  await page.waitForFunction(() => document.getElementById('app')?.dataset.state === 'ready');

  const stress = await page.evaluate(() => {
    const inspect = (selector, text) => {
      const element = document.querySelector(selector);
      element.textContent = text;
      const style = getComputedStyle(element);
      return {
        overflowWrap: style.overflowWrap,
        overflow: element.scrollWidth > element.clientWidth + 1,
      };
    };
    return {
      lesson: inspect('.lesson-intro h1', 'NeuroanatomischeSignalverarbeitungImKontralateralenGesichtsfeld'),
      stage: inspect('.stage-header h2', 'KontralateraleGesichtsfeldverarbeitungUndSignalweiterleitung'),
      documentOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    };
  });

  expect(stress.lesson).toEqual({ overflowWrap: 'anywhere', overflow: false });
  expect(stress.stage).toEqual({ overflowWrap: 'anywhere', overflow: false });
  expect(stress.documentOverflow).toBe(false);
  expect(errors).toEqual([]);
});

test('reduced motion suppresses spatial travel without erasing state feedback', async ({ page }) => { // Tests INV-53, FAIL-46
  const errors = monitor(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(new URL('?lesson=retina-to-v1', BASE_URL).href);
  await page.waitForFunction(() => document.getElementById('app')?.dataset.state === 'ready');

  const motion = await page.evaluate(() => {
    const reducedSelectors = [];
    const visit = (rules, inReducedMotion = false) => {
      for (const rule of rules) {
        const reduced = inReducedMotion || (
          rule instanceof CSSMediaRule
          && rule.conditionText.includes('prefers-reduced-motion')
          && rule.conditionText.includes('reduce')
        );
        if (reduced && rule.selectorText) reducedSelectors.push(rule.selectorText);
        if ('cssRules' in rule && rule.cssRules.length) visit(rule.cssRules, reduced);
      }
    };
    const feedbackTransitions = (element) => {
      const style = getComputedStyle(element);
      const properties = style.transitionProperty.split(',').map((value) => value.trim());
      const durations = style.transitionDuration.split(',').map((value) => parseFloat(value));
      return Object.fromEntries(properties.map((property, index) => [property, durations[index % durations.length]]));
    };
    for (const sheet of document.styleSheets) visit(sheet.cssRules);
    return {
      reducedSelectors,
      scrollBehavior: getComputedStyle(document.getElementById('page-scroll')).scrollBehavior,
      sceneTransitions: feedbackTransitions(document.querySelector('.scene-number')),
      buttonTransitions: feedbackTransitions(document.getElementById('mode-atlas-btn')),
    };
  });

  const allowedReducedSelectors = new Set([
    '.page-scroll',
    '.lesson-demo-flip-img, .lesson-demo-composite-bottom, .lesson-demo-rf-meter-fill',
    '.assistant-spinner, .assistant-progress[data-indeterminate="true"] .assistant-progress-bar, .assistant-explanation-text[data-state="streaming"]::after',
    '.assistant-progress[data-indeterminate="true"] .assistant-progress-bar',
    '.assistant-progress-bar::-webkit-progress-value',
    '.assistant-progress-bar::-moz-progress-bar',
  ]);
  expect(motion.reducedSelectors).toContain('.page-scroll');
  expect(motion.reducedSelectors).toContain('.lesson-demo-flip-img, .lesson-demo-composite-bottom, .lesson-demo-rf-meter-fill');
  expect(motion.reducedSelectors).toContain('.assistant-spinner, .assistant-progress[data-indeterminate="true"] .assistant-progress-bar, .assistant-explanation-text[data-state="streaming"]::after');
  expect(motion.reducedSelectors).toContain('.assistant-progress[data-indeterminate="true"] .assistant-progress-bar');
  expect(motion.reducedSelectors.some((s) => s === '.assistant-progress-bar::-webkit-progress-value' || s === '.assistant-progress-bar::-moz-progress-bar')).toBe(true);
  for (const selector of motion.reducedSelectors) {
    expect(allowedReducedSelectors.has(selector), `unexpected reduced-motion selector: ${selector}`).toBe(true);
  }
  expect(motion.scrollBehavior).toBe('auto');
  for (const transitions of [motion.sceneTransitions, motion.buttonTransitions]) {
    for (const property of ['color', 'border-color', 'background']) {
      expect(transitions[property]).toBeGreaterThanOrEqual(0.15);
    }
  }
  await expect(page.locator('#play')).toBeDisabled();
  expect(await page.evaluate(() => window.__view.activity.state.playing)).toBe(false);
  expect(errors).toEqual([]);
});

test('interface colors resolve through semantic root theme tokens', async ({ page }) => { // Tests INV-54, FAIL-47
  const errors = monitor(page);
  await page.goto(BASE_URL);
  await page.waitForFunction(() => document.getElementById('app')?.dataset.state === 'ready');

  const theme = await page.evaluate(() => {
    const readableSheets = [...document.styleSheets].flatMap((sheet) => {
      try { return [{ sheet, rules: sheet.cssRules }]; } catch { return []; }
    });
    const themed = readableSheets.find(({ sheet }) => sheet.ownerNode?.dataset?.viteDevId?.endsWith('/src/style.css'))
      ?? readableSheets.find(({ rules }) => [...rules].some((rule) => (
        rule instanceof CSSStyleRule
        && rule.selectorText === ':root'
        && rule.style.getPropertyValue('--bg')
      )));
    if (!themed) return { literals: [{ selector: 'missing', property: 'theme', value: 'src/style.css' }], tokens: {} };

    const literals = [];
    const literalColor = /(?:#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix|light-dark)\s*\(|\btransparent\b)/i;
    const visit = (rules) => {
      for (const rule of rules) {
        if (rule instanceof CSSStyleRule) {
          for (const property of rule.style) {
            if (rule.selectorText === ':root' && property.startsWith('--')) continue;
            const value = rule.style.getPropertyValue(property);
            const unthemed = value.replace(/--[a-z0-9_-]+/gi, '');
            const colorBearing = /(?:^|-)color$|^background(?:-|$)|^border(?:-|$)|^outline(?:-|$)|shadow$|^(?:fill|stroke|filter)$|^text-decoration(?:-|$)|^column-rule(?:-|$)/.test(property);
            const namedColor = (colorBearing || property.startsWith('--')) && (unthemed.match(/\b[a-z][a-z0-9-]*\b/gi) ?? [])
              .some((token) => !['currentcolor', 'inherit', 'initial', 'unset', 'revert'].includes(token.toLowerCase())
                && CSS.supports('color', token));
            if (literalColor.test(unthemed) || namedColor) {
              literals.push({ selector: rule.selectorText, property, value });
            }
          }
        }
        if ('cssRules' in rule && rule.cssRules.length) visit(rule.cssRules);
      }
    };
    visit(themed.rules);
    const rootRule = [...themed.rules].find((rule) => rule instanceof CSSStyleRule && rule.selectorText === ':root');
    const required = [
      '--text-on-accent', '--text-accent', '--surface-panel', '--surface-overlay', '--surface-clear',
      '--control-surface', '--accent-border', '--danger-border', '--backdrop', '--shadow-color',
      '--fallback-surface-start', '--fallback-surface-end', '--image-fallback-start', '--image-fallback-end',
    ];
    return {
      literals,
      tokens: Object.fromEntries(required.map((name) => [name, rootRule.style.getPropertyValue(name).trim()])),
    };
  });

  expect(theme.literals).toEqual([]);
  expect(Object.values(theme.tokens).every(Boolean)).toBe(true);
  expect(errors).toEqual([]);
});

test('Atlas Viewer starts with canonical essentials and retains one full-control disclosure', async ({ page }) => { // Tests INV-60
  const errors = monitor(page);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(BASE_URL);
  await page.waitForFunction(() => document.getElementById('app')?.dataset.state === 'ready');

  await openViewerControls(page);
  const viewer = page.locator('#viewer-console');
  await expect(viewer).toBeVisible();
  const quick = viewer.locator('#viewer-quick-controls');
  await expect(quick).toBeVisible();
  for (const selector of ['#hemisphere-controls', '#fibre-filter-preset', '#fibre-filter-summary', '#play', '#speed', '[data-view]']) {
    await expect(quick.locator(selector).first()).toBeVisible();
    await expect(viewer.locator(selector)).toHaveCount(selector === '[data-view]' ? 4 : 1);
  }

  const full = viewer.locator('#viewer-full-controls');
  const fullSummary = full.locator(':scope > summary');
  await expect(full).not.toHaveAttribute('open', '');
  await expect(fullSummary).toHaveText('Full controls');
  await expect(viewer.locator('#layers')).not.toBeVisible();
  await expect(viewer.locator('#fibre-filter-mode')).not.toBeVisible();
  await expect(viewer.locator('#clip')).not.toBeVisible();
  await expect(viewer.locator('#tissue')).not.toBeVisible();
  await expect(viewer.locator('#reset')).not.toBeVisible();

  await fullSummary.click();
  await expect(full).toHaveAttribute('open', '');
  for (const selector of ['#layers', '#fibre-filter-mode', '#clip', '#tissue', '#reset']) {
    await expect(viewer.locator(selector)).toBeVisible();
    await expect(viewer.locator(selector)).toHaveCount(1);
  }
  expect(errors).toEqual([]);
});

test('choosing a custom fibre preset reveals and focuses the retained query controls', async ({ page }) => { // Tests INV-60
  const errors = monitor(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(BASE_URL);
  await page.waitForFunction(() => document.getElementById('app')?.dataset.state === 'ready');
  await openViewerControls(page);

  const full = page.locator('#viewer-full-controls');
  await expect(full).not.toHaveAttribute('open', '');
  await page.locator('#fibre-filter-preset').selectOption('custom');
  await expect(full).toHaveAttribute('open', '');
  await expect(page.locator('#fibre-filter-mode')).toBeFocused();
  expect(errors).toEqual([]);
});

test('retained layer controls expose entity-specific keyboard toggles', async ({ page }) => { // Tests INV-50
  const errors = monitor(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(BASE_URL);
  await page.waitForFunction(() => document.getElementById('app')?.dataset.state === 'ready');
  await openFullControls(page);
  await page.locator('.lyr-disclosure').first().click();
  const row = page.locator('.lyr-kids .lyr-child').first();
  const entityName = (await row.locator('.lyr-t').textContent()).trim();
  const hemispheres = row.locator('.pill');
  await expect(hemispheres.nth(0)).toHaveAttribute('aria-label', `Show left hemisphere for ${entityName}`);
  await expect(hemispheres.nth(1)).toHaveAttribute('aria-label', `Show right hemisphere for ${entityName}`);

  const entityToggle = row.locator('button.lyr-t');
  await expect(entityToggle).toHaveAttribute('aria-label', `Show ${entityName} in both hemispheres`);
  await expect(entityToggle).toHaveAttribute('aria-pressed', 'true');
  await entityToggle.focus();
  await page.keyboard.press('Enter');
  await expect(entityToggle).toHaveAttribute('aria-pressed', 'false');
  await expect(hemispheres.nth(0)).toHaveAttribute('aria-pressed', 'false');
  await expect(hemispheres.nth(1)).toHaveAttribute('aria-pressed', 'false');
  expect(errors).toEqual([]);
});

test('compact keyboard journey preserves modal containment, announcements, and reciprocal focus', async ({ page }) => { // Tests INV-10, INV-22, INV-30, INV-41, INV-42
  const errors = monitor(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(BASE_URL);
  await page.waitForFunction(() => document.getElementById('app')?.dataset.state === 'ready');

  await page.locator('#lessons-trigger').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#lesson-drawer')).toBeVisible();
  await expect(page.locator('[data-start-lesson="retina-to-v1"]')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#mode-lesson-btn')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#announcer')).toContainText('Opened lesson');

  await page.locator('#lesson-model-sources-trigger').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#fidelity-panel')).toHaveAttribute('role', 'dialog');
  await expect(page.locator('#fidelity-panel')).toHaveAttribute('aria-modal', 'true');
  await expect(page.locator('#fidelity-close')).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  expect(await page.evaluate(() => document.getElementById('fidelity-panel').contains(document.activeElement))).toBe(true);
  await page.keyboard.press('Tab');
  await expect(page.locator('#fidelity-close')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('#lesson-model-sources-trigger')).toBeFocused();

  const anatomySummary = page.locator('#anatomy-browser > summary');
  await anatomySummary.focus();
  await page.keyboard.press('Enter');
  const lgn = page.locator('#anatomy-options [data-inspectable-id="region.lgn"]');
  await lgn.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#anatomy-inspector')).toHaveAttribute('role', 'dialog');
  await expect(page.locator('#anatomy-inspector-close')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(lgn).toBeFocused();

  await page.locator('#mode-atlas-btn').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#mode-atlas-btn')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#active-lesson-pill')).toBeVisible();
  await page.locator('#mode-lesson-btn').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#mode-lesson-btn')).toHaveAttribute('aria-pressed', 'true');
  expect(errors).toEqual([]);
});

test('compact and wide lessons keep minimal chrome while Import .md lives in Lessons drawer', async ({ page }) => { // Tests INV-61, FAIL-54
  const errors = monitor(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(new URL('?lesson=retina-to-v1', BASE_URL).href);
  await page.waitForFunction(() => document.getElementById('app')?.dataset.state === 'ready');

  await expect(page.locator('#mode-atlas-btn')).toBeVisible();
  const compact = await page.evaluate(() => {
    const resolveColor = (value) => {
      const probe = document.createElement('span');
      probe.style.color = value;
      document.body.append(probe);
      const resolved = getComputedStyle(probe).color;
      probe.remove();
      return resolved;
    };
    const accent = resolveColor(getComputedStyle(document.documentElement).getPropertyValue('--accent'));
    const style = (id) => getComputedStyle(document.getElementById(id));
    const next = document.getElementById('scene-next').getBoundingClientRect();
    return {
      accent,
      next: { background: style('scene-next').backgroundColor, height: next.height },
      unlockBackground: style('scene-unlock-trigger').backgroundColor,
      sourcesBackground: style('lesson-model-sources-trigger').backgroundColor,
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    };
  });
  expect(compact.next.background).toBe(compact.accent);
  expect(compact.next.height).toBeGreaterThanOrEqual(44);
  expect(compact.unlockBackground).not.toBe(compact.accent);
  expect(compact.sourcesBackground).not.toBe(compact.accent);
  expect(compact.overflow).toBe(0);

  await page.setViewportSize({ width: 1440, height: 1000 });
  await expect(page.locator('#lessons-trigger')).toBeVisible();
  await expect.poll(() => page.locator('#scene-next').evaluate((button) => getComputedStyle(button).backgroundColor))
    .not.toBe(compact.accent);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('#mode-atlas-btn').click();
  await page.locator('#lessons-trigger').click();
  await expect(page.locator('#lesson-drawer-open-local')).toBeVisible();
  expect(errors).toEqual([]);
});

test('final lesson scene offers completion actions and preserves the scene when exploring Atlas', async ({ page }) => { // Tests INV-62, FAIL-55
  const errors = monitor(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(new URL('?lesson=retina-to-v1', BASE_URL).href);
  await page.waitForFunction(() => document.getElementById('app')?.dataset.state === 'ready');
  const finalIndex = await page.evaluate(() => window.__lesson.presentation.scenes.length - 1);
  for (let step = 0; step <= finalIndex; step += 1) await page.locator('#scene-next').click();
  await page.waitForFunction((idx) => window.__lesson.navigation.activeIndex === idx, finalIndex);

  await expect(page.locator('#scene-position')).toHaveText('Lesson complete');
  await expect(page.locator('#scene-previous')).toHaveText('← Review prediction');
  await expect(page.locator('#scene-next')).toHaveText('Go to Atlas →');
  await expect(page.locator('#scene-previous')).toBeEnabled();
  await expect(page.locator('#scene-next')).toBeEnabled();
  await expect.poll(() => page.evaluate(() => {
    const probe = document.createElement('span');
    probe.style.color = getComputedStyle(document.documentElement).getPropertyValue('--accent');
    document.body.append(probe);
    const accent = getComputedStyle(probe).color;
    probe.remove();
    return {
      nextMatches: getComputedStyle(document.getElementById('scene-next')).backgroundColor === accent,
      statusMatches: getComputedStyle(document.getElementById('scene-position')).color === accent,
    };
  })).toEqual({ nextMatches: true, statusMatches: true });
  await expect(page.locator('#app')).toHaveAttribute('data-lesson-completion', 'true');
  await expect(page.locator('#announcer')).toContainText('Lesson complete');

  await page.locator('#scene-previous').click();
  await page.waitForFunction(() => window.__lesson.navigation.activeIndex === -1);
  await expect(page.locator('#scene-count')).toHaveText('Topic overview');
  await expect(page.locator('#scene-position')).toHaveText('Scroll to begin');
  await expect(page.locator('#scene-previous')).toBeDisabled();
  await expect(page.locator('#scene-next')).toHaveText('Next →');
  await expect(page.locator('#lesson-title')).toBeFocused();

  for (let step = 0; step <= finalIndex; step += 1) await page.locator('#scene-next').click();
  await page.locator('#scene-next').click();
  await expect(page.locator('#atlas-workspace')).toBeVisible();
  await expect(page.locator('#mode-atlas-btn')).toHaveAttribute('aria-pressed', 'true');
  expect(await page.evaluate(() => window.__lesson.exploreState.kind)).toBe('global');

  await page.locator('#mode-lesson-btn').click();
  await expect(page.locator('#app')).toHaveAttribute('data-lesson-completion', 'true');
  await page.locator('#scene-previous').click();
  await page.waitForFunction(() => window.__lesson.navigation.activeIndex === -1);
  await expect(page.locator('#scene-count')).toHaveText('Topic overview');
  expect(errors).toEqual([]);
});

test('no-WebGL completion keeps review available without implying Atlas exploration', async ({ page }) => { // Tests INV-62, FAIL-55
  const errors = monitor(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(new URL('?no-webgl=1&lesson=retina-to-v1', BASE_URL).href);
  await page.waitForFunction(() => document.getElementById('app')?.dataset.state === 'fallback');
  const finalFallbackIndex = await page.evaluate(() => window.__lesson.presentation.scenes.length - 1);
  for (let step = 0; step <= finalFallbackIndex; step += 1) await page.locator('#scene-next').click();
  await page.waitForFunction((idx) => window.__lesson.navigation.activeIndex === idx, finalFallbackIndex);

  await expect(page.locator('#scene-position')).toHaveText('Lesson complete');
  await expect(page.locator('#scene-previous')).toHaveText('← Review prediction');
  await expect(page.locator('#scene-next')).toHaveText('Atlas unavailable');
  await expect(page.locator('#scene-next')).toBeDisabled();
  await page.locator('#scene-previous').click();
  await page.waitForFunction(() => window.__lesson.navigation.activeIndex === -1);
  await expect(page.locator('#scene-count')).toHaveText('Topic overview');
  expect(errors).toEqual([]);
});

test('compact Atlas keeps every semantic camera action at least 44 CSS pixels high', async ({ page }) => { // Tests INV-23
  const errors = monitor(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(BASE_URL);
  await page.waitForFunction(() => document.getElementById('app')?.dataset.state === 'ready');
  await openFullControls(page);

  const actions = await page.locator('#viewer-console [data-view], #viewer-console [data-explore-camera], #reset')
    .evaluateAll(elements => elements.filter(element => element.getClientRects().length).map(element => ({
      name: element.textContent.trim(),
      height: element.getBoundingClientRect().height,
    })));
  expect(actions.length).toBeGreaterThan(0);
  expect(actions.every(({ height }) => height >= 44)).toBe(true);
  expect(errors).toEqual([]);
});

test('compact Atlas exposes 44 CSS pixel effective Viewer targets', async ({ page }) => { // Tests INV-52
  const errors = monitor(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(BASE_URL);
  await page.waitForFunction(() => document.getElementById('app')?.dataset.state === 'ready');
  await openFullControls(page);
  await page.locator('.lyr-disclosure[aria-expanded="false"]')
    .evaluateAll((disclosures) => disclosures.forEach((disclosure) => disclosure.click()));

  const targets = await page.locator('#viewer-console').evaluate((viewer) => {
    const visible = (element) => element.getClientRects().length > 0 && getComputedStyle(element).visibility !== 'hidden';
    return [...viewer.querySelectorAll('button, summary, select, input[type="range"], input[type="checkbox"]')]
      .filter((element) => visible(element) && !element.disabled)
      .map((element) => {
        const target = element.matches('input[type="checkbox"]') ? (element.closest('label') ?? element) : element;
        const rect = target.getBoundingClientRect();
        return {
          name: element.getAttribute('aria-label') || element.textContent.trim() || element.type,
          width: rect.width,
          height: rect.height,
        };
      });
  });
  expect(targets.length).toBeGreaterThan(40);
  expect(targets.filter(({ width, height }) => width < 44 || height < 44)).toEqual([]);
  expect(errors).toEqual([]);
});

test('model panel close and import picker match the 44 pixel control floor', async ({ page }) => { // Tests INV-55, FAIL-48
  const errors = monitor(page);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(BASE_URL);
  await page.waitForFunction(() => document.getElementById('app')?.dataset.state === 'ready');

  await page.locator('#model-sources-trigger').click();
  const close = await page.locator('#fidelity-close').boundingBox();
  expect(close.width).toBeGreaterThanOrEqual(44);
  expect(close.height).toBeGreaterThanOrEqual(44);
  await page.locator('#fidelity-close').click();

  await openImportDialog(page);
  const picker = await page.locator('#lesson-import-file').boundingBox();
  expect(picker.width).toBeGreaterThanOrEqual(44);
  expect(picker.height).toBeGreaterThanOrEqual(44);
  expect(errors).toEqual([]);
});

test('standalone navigation links meet the 44 pixel target floor without inflating inline citations', async ({ page }) => { // Tests INV-57
  const errors = monitor(page);
  for (const viewport of [
    { width: 390, height: 844 },
    { width: 1440, height: 1000 },
  ]) {
    await page.setViewportSize(viewport);
    await page.goto(new URL('?lesson=retina-to-v1', BASE_URL).href);
    await page.waitForFunction(() => document.getElementById('app')?.dataset.state === 'ready');

    const assertTarget = async (locator, label) => {
      const box = await locator.boundingBox();
      expect(box, `${label} should be rendered`).not.toBeNull();
      expect(box.width, `${label} width`).toBeGreaterThanOrEqual(44);
      expect(box.height, `${label} height`).toBeGreaterThanOrEqual(44);
    };

    if (viewport.width >= 700) await assertTarget(page.locator('.brand'), 'topbar brand');
    const skip = page.locator('.skip-link');
    await skip.focus();
    await assertTarget(skip, 'focused skip link');
    await page.locator('#lesson-title').focus();

    const footerLinks = page.locator('.site-footer nav a:visible');
    expect(await footerLinks.count()).toBeGreaterThan(0);
    for (let index = 0; index < await footerLinks.count(); index++) {
      await assertTarget(footerLinks.nth(index), `footer link ${index + 1}`);
    }

    await page.locator('#lesson-model-sources-trigger').click();
    const citation = page.locator('#fidelity-content a').first();
    expect(await citation.count()).toBe(1);
    expect(await citation.evaluate(element => getComputedStyle(element).display)).toBe('inline');
    await page.locator('#fidelity-close').click();
  }
  expect(errors).toEqual([]);
});

test('compact and 200%-equivalent lesson layouts contain panels without root scroll or overlap', async ({ page }) => { // Tests INV-10, INV-13, INV-15
  const errors = monitor(page);
  for (const viewport of [
    { width: 390, height: 844 },
    { width: 320, height: 568 },
    { width: 800, height: 450 },
    { width: 720, height: 450 },
  ]) {
    await page.setViewportSize(viewport);
    await page.goto(new URL('?lesson=retina-to-v1', BASE_URL).href);
    await page.waitForFunction(() => document.getElementById('app')?.dataset.state === 'ready');

    const layout = await page.evaluate(() => {
      const stageTitle = document.getElementById('stage-heading').getBoundingClientRect();
      const stageActions = document.querySelector('.stage-actions').getBoundingClientRect();
      const pageSurface = document.getElementById('page-scroll');
      const visibleButtons = [...document.querySelectorAll('.topbar button, .scene-transport button')]
        .filter(button => button.getClientRects().length && !button.disabled);
      return {
        viewport: [document.documentElement.clientWidth, document.documentElement.clientHeight],
        scrollWidth: document.documentElement.scrollWidth,
        rootScroll: [scrollX, scrollY],
        pageSurface: pageSurface.getBoundingClientRect().toJSON(),
        stageHeaderOverlap: Math.max(0, Math.min(stageTitle.right, stageActions.right) - Math.max(stageTitle.left, stageActions.left))
          * Math.max(0, Math.min(stageTitle.bottom, stageActions.bottom) - Math.max(stageTitle.top, stageActions.top)),
        minimumButtonHeight: Math.min(...visibleButtons.map(button => button.getBoundingClientRect().height)),
      };
    });
    expect(layout.scrollWidth).toBe(layout.viewport[0]);
    expect(layout.rootScroll).toEqual([0, 0]);
    expect(layout.pageSurface.left).toBeGreaterThanOrEqual(0);
    expect(layout.pageSurface.right).toBeLessThanOrEqual(layout.viewport[0] + 1);
    expect(layout.stageHeaderOverlap).toBe(0);
    expect(layout.minimumButtonHeight).toBeGreaterThanOrEqual(44);

    await page.locator('#lesson-model-sources-trigger').click();
    const panel = await page.locator('#fidelity-panel').boundingBox();
    expect(panel.x).toBeGreaterThanOrEqual(0);
    expect(panel.y).toBeGreaterThanOrEqual(0);
    expect(panel.x + panel.width).toBeLessThanOrEqual(viewport.width + 1);
    expect(panel.y + panel.height).toBeLessThanOrEqual(viewport.height + 1);
    await page.locator('#fidelity-close').click();

    await page.evaluate(() => { document.getElementById('page-scroll').scrollTop = 300; });
    expect(await page.evaluate(() => [scrollX, scrollY])).toEqual([0, 0]);
  }
  expect(errors).toEqual([]);
});

test('supplementary image DOM exists only while a validated visual is active', async ({ page }) => { // Tests INV-58
  const errors = monitor(page);
  const source = fs.readFileSync(path.join(__dirname, '../../test/fixtures/lessons/visual-field-crossing.md'), 'utf8');
  let attempts = 0;
  await page.route('https://example.org/retinotopy.png', async route => {
    attempts++;
    if (attempts === 1) {
      await route.fulfill({ status: 200, contentType: 'image/png', body: Buffer.alloc(0) });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: 'image/png',
      body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'),
    });
  });

  await page.goto(BASE_URL);
  await page.waitForFunction(() => document.getElementById('app')?.dataset.state === 'ready');
  expect(await page.locator('#supplementary-image').count()).toBe(0);

  await openImportDialog(page);
  await page.locator('#lesson-import-source').fill(source);
  await page.locator('#lesson-import-validate').click();
  await expect(page.locator('#lesson-import-open')).toBeEnabled();
  await page.locator('#lesson-import-open').click();
  await page.waitForFunction(() => window.__lesson?.controllerState?.activeIndex === 0);
  expect(await page.locator('#supplementary-image').count()).toBe(0);

  await page.locator('#scene-next').click();
  await page.waitForFunction(() => window.__lesson?.controllerState?.activeIndex === 1);
  const image = page.locator('#supplementary-image');
  await expect(image).toHaveCount(1);
  await expect(image).toHaveAttribute('alt', 'Diagram showing nasal and temporal retinal fields');
  await expect(image).toHaveAttribute('loading', 'lazy');
  await expect(image).toHaveAttribute('decoding', 'async');
  await expect(image).toHaveAttribute('referrerpolicy', 'no-referrer');
  await expect(page.locator('#supplementary-image-failure')).toBeVisible();

  await page.locator('#supplementary-image-retry').click();
  await expect(page.locator('#supplementary-visual')).toHaveAttribute('data-state', 'loaded');
  await expect(image).toBeVisible();
  expect(attempts).toBe(2);

  await page.locator('#scene-previous').click();
  await page.waitForFunction(() => window.__lesson?.controllerState?.activeIndex === 0);
  expect(await page.locator('#supplementary-image').count()).toBe(0);
  expect(errors).toEqual([]);
});

test('direct lesson entry loads active filtered SWM once and defers later-region assets', async ({ page }) => { // Tests INV-4, INV-45
  const errors = monitor(page);
  const requests = [];
  const active = new Set();
  page.on('request', request => {
    if (new URL(request.url()).origin !== new URL(BASE_URL).origin) return;
    requests.push(new URL(request.url()).pathname);
    active.add(request);
  });
  const finish = request => active.delete(request);
  page.on('requestfinished', finish);
  page.on('requestfailed', finish);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(new URL('?lesson=retina-to-v1', BASE_URL).href);
  await page.waitForFunction(() => document.getElementById('app')?.dataset.state === 'ready');
  await waitForQuietRequests(page, active);

  expect(requests).toContain('/models/brain_mni.glb');
  expect(requests).toContain('/data/or_fibres.json');
  expect(requests).toContain('/data/or_fibres.bin');
  expect(requests).toContain('/data/regions_default.glb');
  expect(requests.filter(path => path === '/data/swm_fibres.json')).toHaveLength(1);
  expect(requests.filter(path => path === '/data/swm_fibres.bin')).toHaveLength(1);
  expect(requests.filter(path => path === '/data/tracts.json')).toHaveLength(0);
  expect(requests.filter(path => path === '/data/tracts.bin')).toHaveLength(0);
  expect(requests.filter(path => path === '/data/tracts_metadata.json')).toHaveLength(1);
  expect(requests.some(path => path.startsWith('/data/regions/julich-'))).toBe(false);

  for (let index = 0; index <= 4; index++) {
    await page.locator('#scene-next').click();
    await page.waitForFunction(expected => window.__lesson?.navigation?.activeIndex === expected, index);
    // This asset test may outlast the transition: inspect and activate atomically.
    await page.locator('#scene-skip').evaluate(button => {
      if (!button.hidden && !button.disabled) button.click();
    });
    await expect.poll(() => page.evaluate(() => window.__lesson.navigation.activeIndex),
      { message: 'Heading reflow and Skip must retain the explicit scene' }).toBe(index);
  }
  await waitForQuietRequests(page, active);

  expect(requests.filter(path => path === '/data/swm_fibres.json')).toHaveLength(1);
  expect(requests.filter(path => path === '/data/tracts.json')).toHaveLength(1);
  expect(requests.filter(path => path === '/data/tracts.bin')).toHaveLength(1);
  expect(requests.filter(path => path === '/data/regions_default.glb')).toHaveLength(1);
  expect(requests.some(path => path.startsWith('/data/regions/julich-'))).toBe(false);
  expect(errors).toEqual([]);
});

test('Atlas Home still requests the complete authored default asset set', async ({ page }) => { // Tests INV-45
  const errors = monitor(page);
  const requests = [];
  const active = new Set();
  page.on('request', request => {
    if (new URL(request.url()).origin !== new URL(BASE_URL).origin) return;
    requests.push(new URL(request.url()).pathname);
    active.add(request);
  });
  const finish = request => active.delete(request);
  page.on('requestfinished', finish);
  page.on('requestfailed', finish);

  await page.goto(BASE_URL);
  await page.waitForFunction(() => document.getElementById('app')?.dataset.state === 'ready');
  await waitForQuietRequests(page, active);

  expect(requests.filter(path => path === '/data/swm_fibres.json')).toHaveLength(1);
  expect(requests.filter(path => path === '/data/swm_fibres.bin')).toHaveLength(1);
  expect(requests.filter(path => path === '/data/tracts_metadata.json')).toHaveLength(1);
  expect(requests.filter(path => path === '/data/tracts.json')).toHaveLength(1);
  expect(requests.filter(path => path === '/data/tracts.bin')).toHaveLength(1);
  expect(requests.filter(path => path === '/data/regions_default.glb')).toHaveLength(1);
  expect(errors).toEqual([]);
});
