import assert from 'node:assert/strict';
import test from 'node:test';

import { createLessonPresenter } from '../src/app/lesson-presenter.js';
import { EMPTY_VISUAL_OVERLAYS } from '../src/lesson/parse-lesson.js';
import { createSceneNavigationState, moveScene } from '../src/ui/scene-navigation.js';

function saveGlobals(keys) {
  const saved = new Map();
  for (const key of keys) {
    saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  }
  return () => {
    for (const [key, desc] of saved) {
      if (desc === undefined) delete globalThis[key];
      else Object.defineProperty(globalThis, key, desc);
    }
  };
}

function createFakeDom() {
  const byId = new Map();
  const proseActiveEls = [];

  const makeEl = (id = '', tag = 'div') => {
    const el = {
      id,
      tagName: tag.toUpperCase(),
      hidden: false,
      disabled: false,
      textContent: '',
      className: '',
      dataset: {},
      style: {},
      scrollTop: 0,
      clientHeight: 600,
      scrollHeight: 1600,
      children: [],
      attributes: new Map(),
      classList: {
        classes: new Set(),
        toggle(name, force) {
          const next = force === undefined ? !this.classes.has(name) : Boolean(force);
          if (next) this.classes.add(name);
          else this.classes.delete(name);
          return next;
        },
        contains(name) {
          return this.classes.has(name);
        },
      },
      setAttribute(k, v) {
        this.attributes.set(k, String(v));
      },
      getAttribute(k) {
        return this.attributes.has(k) ? this.attributes.get(k) : null;
      },
      removeAttribute(k) {
        this.attributes.delete(k);
      },
      append(...nodes) {
        for (const child of nodes) this.children.push(child);
      },
      replaceChildren(...nodes) {
        this.children = [...nodes];
      },
      querySelector(sel) {
        if (sel === '#fallback-message') return byId.get('fallback-message') ?? null;
        return null;
      },
      querySelectorAll() {
        return [];
      },
      addEventListener() {},
      removeEventListener() {},
      getBoundingClientRect() {
        return { top: 100, bottom: 200, left: 0, width: 400, height: 100 };
      },
      scrollTo() {},
      focus() {},
    };
    if (id) byId.set(id, el);
    return el;
  };

  for (const id of [
    'app',
    'page-scroll',
    'lesson-scenes',
    'lesson-intro',
    'lesson-brand-title',
    'lesson-status',
    'scene-previous',
    'scene-next',
    'scene-skip',
    'scene-position',
    'scene-count',
    'stage-heading',
    'stage-caption',
    'stage-legend',
    'stage-cascade',
    'cascade-track',
    'cascade-readout',
    'cascade-play-toggle',
    'cascade-prev',
    'cascade-next',
    'stage-fallback',
    'fallback-message',
    'announcer',
    'viewer-controls-fieldset',
    'viewer-policy-note',
  ]) {
    makeEl(id);
  }

  const brand = makeEl('', 'a');
  const skipLink = makeEl('', 'a');

  const doc = {
    title: '',
    getElementById: (id) => byId.get(id) ?? null,
    querySelector: (sel) => (sel === '.brand' ? brand : null),
    querySelectorAll: (sel) => {
      if (sel === '.prose-entity-ref[data-active="true"]') {
        return proseActiveEls.filter((el) => el.dataset.active === 'true');
      }
      return [];
    },
    createElement: (tag) => makeEl('', tag),
    createDocumentFragment: () => makeEl('', '#fragment'),
  };

  return { doc, byId, skipLink, makeEl, proseActiveEls };
}

const TEST_CATALOG = {
  fidelityIds: [
    'fidelity.cortex',
    'fidelity.regions',
    'fidelity.lesson-annotations',
    'fidelity.chronometric-cascade',
    'fidelity.lesson-demos',
  ],
  entitiesById: {
    'layer.cortex': { id: 'layer.cortex', label: 'Cortex', fidelity: 'fidelity.cortex' },
    'region.v1': { id: 'region.v1', label: 'V1', fidelity: 'fidelity.regions' },
  },
  inspectablesById: {},
};

function makeSnapshot(entities = ['layer.cortex'], extra = {}) {
  return {
    visual: { id: 'atlas', layout: 'dominant' },
    visibility: { entities },
    hemispheres: { global: { L: true, R: true }, entities: {} },
    selection: { selected: null, emphasized: [] },
    annotations: { markers: [], labels: [], cascade: null },
    playback: { playing: true, settled: false },
    ...extra,
  };
}

test('syncSceneTransport uses predict intro callout presence rather than hardcoded lesson key', () => {
  const { doc, byId, skipLink } = createFakeDom();
  const restoreGlobals = saveGlobals(['document']);
  try {
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      writable: true,
      value: doc,
    });

    const presenter = createLessonPresenter({
      dom: {
        app: byId.get('app'),
        pageScroll: byId.get('page-scroll'),
        sceneContainer: byId.get('lesson-scenes'),
        skipLink,
      },
      runtime: { getCatalog: () => TEST_CATALOG },
    });

    const scene0 = { id: 's0', title: 'Scene 1', snapshot: makeSnapshot() };
    const scene1 = { id: 's1', title: 'Scene 2', snapshot: makeSnapshot() };
    const presentation = { entryScene: null, scenes: [scene0, scene1] };

    // Lesson WITH a predict callout in introductionBlocks (even for an arbitrary local lesson)
    presenter.restoreState({
      lesson: {
        id: 'custom-local-lesson',
        title: 'Custom Predict Lesson',
        introductionBlocks: [
          { type: 'markdown', markdown: 'Intro' },
          { type: 'callout', kind: 'predict', title: 'Predict' },
        ],
      },
      presentation,
      navigation: createSceneNavigationState(2, 1, { hasEntryScene: false }),
      lessonSourceKind: 'local',
    });

    presenter.syncSceneTransport(0);
    assert.equal(byId.get('scene-previous').textContent, '← Previous');
    presenter.syncSceneTransport(1);
    assert.equal(byId.get('scene-previous').textContent, '← Review prediction');
    assert.equal(byId.get('scene-position').textContent, 'Lesson complete');

    // Lesson WITHOUT a predict callout in introductionBlocks
    presenter.restoreState({
      lesson: {
        id: 'generic-lesson',
        title: 'Generic Opening Lesson',
        introductionBlocks: [
          { type: 'markdown', markdown: 'Intro' },
          { type: 'callout', kind: 'note', title: 'Note' },
        ],
      },
      presentation,
      navigation: createSceneNavigationState(2, 1, { hasEntryScene: false }),
      lessonSourceKind: 'local',
    });

    presenter.syncSceneTransport(1);
    assert.equal(byId.get('scene-previous').textContent, '← Review opening');
  } finally {
    restoreGlobals();
  }
});

test('activeSceneWithFidelity delegates to deriveFidelityIds including visualOverlays and demos, preserving same-object optimization', () => {
  const { doc, byId, skipLink } = createFakeDom();
  const restoreGlobals = saveGlobals(['document']);
  try {
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      writable: true,
      value: doc,
    });

    const presenter = createLessonPresenter({
      dom: {
        app: byId.get('app'),
        pageScroll: byId.get('page-scroll'),
        sceneContainer: byId.get('lesson-scenes'),
        skipLink,
      },
      runtime: { getCatalog: () => TEST_CATALOG },
    });

    const unchangedScene = {
      id: 'unchanged',
      title: 'Unchanged',
      fidelityIds: ['fidelity.cortex'],
      snapshot: makeSnapshot(['layer.cortex']),
      blocks: [{ type: 'markdown', markdown: 'Plain text' }],
    };

    const overlayAndDemoScene = {
      id: 'rich',
      title: 'Rich Scene',
      fidelityIds: ['fidelity.cortex'],
      snapshot: makeSnapshot(['layer.cortex', 'region.v1']),
      visualOverlays: { surfacePatches: [{ id: 'patch-1' }] },
      blocks: [{ type: 'demo', kind: 'gabor-filter', title: 'Gabor' }],
      cues: [
        {
          id: 'cue-cascade',
          label: 'Cascade cue',
          snapshot: makeSnapshot(['layer.cortex'], {
            annotations: {
              markers: [],
              labels: [],
              cascade: { cycleMs: 4000, stages: [{ atMs: 50, label: 'V1' }] },
            },
          }),
          visualOverlays: { labelAnchors: { 'region.v1': [0, 0, 0] } },
        },
      ],
    };

    presenter.restoreState({
      lesson: { id: 'l1', title: 'Lesson' },
      presentation: { entryScene: null, scenes: [unchangedScene, overlayAndDemoScene] },
      navigation: createSceneNavigationState(2, 0, { hasEntryScene: false }),
      activeCueId: null,
      activeStepId: null,
    });

    // Same-object optimization when no fidelity IDs were added and target === scene
    assert.equal(presenter.activeSceneWithFidelity(0), unchangedScene);

    // Rich scene derives entity fidelity, visualOverlays -> lesson-annotations, and demos -> lesson-demos
    const enriched = presenter.activeSceneWithFidelity(1);
    assert.notEqual(enriched, overlayAndDemoScene);
    assert.deepEqual(enriched.fidelityIds, [
      'fidelity.cortex',
      'fidelity.lesson-annotations',
      'fidelity.lesson-demos',
      'fidelity.regions',
    ]);

    // Active cue derives cascade + cue snapshot + cue visualOverlays + scene demos
    presenter.restoreState({ activeCueId: 'cue-cascade', activeStepId: null });
    const cueEnriched = presenter.activeSceneWithFidelity(1);
    assert.equal(cueEnriched.snapshot, overlayAndDemoScene.cues[0].snapshot);
    assert.deepEqual(cueEnriched.fidelityIds, [
      'fidelity.chronometric-cascade',
      'fidelity.cortex',
      'fidelity.lesson-annotations',
      'fidelity.lesson-demos',
    ]);
  } finally {
    restoreGlobals();
  }
});

test('clearTransientHighlights resets prose highlights, auto-prose labels, and selection tiers', () => {
  const { doc, byId, skipLink, makeEl, proseActiveEls } = createFakeDom();
  const restoreGlobals = saveGlobals(['document']);
  try {
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      writable: true,
      value: doc,
    });

    const activeRef = makeEl('', 'button');
    activeRef.dataset.active = 'true';
    proseActiveEls.push(activeRef);

    const calls = {
      proseHighlight: [],
      autoProseLabels: [],
      selectionTiers: [],
    };
    const adapter = {
      setProseHighlight: (val) => calls.proseHighlight.push(val),
      setAutoProseLabels: (val) => calls.autoProseLabels.push(val),
      setSelectionTiers: (val) => calls.selectionTiers.push(val),
    };

    const presenter = createLessonPresenter({
      dom: {
        app: byId.get('app'),
        pageScroll: byId.get('page-scroll'),
        sceneContainer: byId.get('lesson-scenes'),
        skipLink,
      },
      renderer: { getAdapter: () => adapter },
    });

    presenter.clearTransientHighlights();

    assert.equal('active' in activeRef.dataset, false);
    assert.deepEqual(calls.proseHighlight, [null]);
    assert.deepEqual(calls.autoProseLabels, [[]]);
    assert.deepEqual(calls.selectionTiers, [[]]);
  } finally {
    restoreGlobals();
  }
});

test('updateActivePresentation, applyExplicitNavigation, and activateSceneCue invoke setSelectionTiers and setVisualOverlays once per transition', () => {
  const { doc, byId, skipLink } = createFakeDom();
  const restoreGlobals = saveGlobals(['document']);
  try {
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      writable: true,
      value: doc,
    });

    const tierCalls = [];
    const overlayCalls = [];
    const adapter = {
      apply() {},
      setSelectionTiers: (tiers) => tierCalls.push(tiers),
      setVisualOverlays: (overlays) => overlayCalls.push(overlays),
      setAutoProseLabels() {},
      setCascadeControl() {},
    };

    const presenter = createLessonPresenter({
      dom: {
        app: byId.get('app'),
        pageScroll: byId.get('page-scroll'),
        sceneContainer: byId.get('lesson-scenes'),
        skipLink,
      },
      media: { reducedMotionQuery: { matches: true } },
      runtime: { getCatalog: () => TEST_CATALOG },
      renderer: { getAdapter: () => adapter, isUnavailable: () => false },
      workspace: {
        getWorkspace: () => ({ mode: 'lesson' }),
        getExploreState: () => null,
        invalidateAssistantView() {},
      },
      ui: {
        getPanels: () => ({ syncAnatomyAvailability() {}, renderFidelity() {} }),
        getVisuals: () => ({ show() {} }),
        getAssistantPanel: () => ({ syncAvailability() {} }),
      },
    });

    const overlayA = { surfacePatches: [{ id: 'p-a' }], streamlineHighlights: [], labelAnchors: {} };
    const overlayCue = { surfacePatches: [{ id: 'p-cue' }], streamlineHighlights: [], labelAnchors: {} };
    const scene0 = {
      id: 'scene-0',
      title: 'Scene 0',
      snapshot: makeSnapshot(['layer.cortex']),
      selectionTiers: { secondary: ['region.v1:L'] },
      visualOverlays: overlayA,
      cues: [
        {
          id: 'cue-1',
          label: 'Cue 1',
          snapshot: makeSnapshot(['layer.cortex', 'region.v1']),
          selectionTiers: { secondary: ['region.v1:R'] },
          visualOverlays: overlayCue,
        },
      ],
    };
    const scene1 = {
      id: 'scene-1',
      title: 'Scene 1',
      snapshot: makeSnapshot(['layer.cortex']),
    };

    const nav0 = createSceneNavigationState(2, 0, { hasEntryScene: false });
    presenter.restoreState({
      lesson: { id: 'l-once', title: 'Once Lesson', introductionBlocks: [] },
      presentation: { entryScene: null, scenes: [scene0, scene1] },
      navigation: nav0,
      activeCueId: null,
      activeStepId: null,
    });

    // 1. Direct updateActivePresentation calls each setter exactly once
    presenter.updateActivePresentation(0, 'initial');
    assert.equal(tierCalls.length, 1);
    assert.equal(overlayCalls.length, 1);
    assert.deepEqual(tierCalls[0], ['region.v1:L']);
    assert.equal(overlayCalls[0], overlayA);

    // 2. activateSceneCue calls each setter exactly once (no duplicate pre-call)
    tierCalls.length = 0;
    overlayCalls.length = 0;
    presenter.activateSceneCue(0, 'cue-1', { reason: 'cue' });
    assert.equal(tierCalls.length, 1);
    assert.equal(overlayCalls.length, 1);
    assert.deepEqual(tierCalls[0], ['region.v1:R']);
    assert.equal(overlayCalls[0], overlayCue);

    // 3. applyExplicitNavigation calls each setter exactly once (no duplicate pre-call)
    tierCalls.length = 0;
    overlayCalls.length = 0;
    const nav1 = moveScene(presenter.getState().navigation, 1);
    presenter.applyExplicitNavigation(nav1);
    assert.equal(tierCalls.length, 1);
    assert.equal(overlayCalls.length, 1);
    assert.deepEqual(tierCalls[0], []);
    assert.equal(overlayCalls[0], EMPTY_VISUAL_OVERLAYS);
  } finally {
    restoreGlobals();
  }
});

test('renderLesson attaches per-slide edit footers, invokes lifecycle hooks around replacement, and activateSceneInPlace skips scrollTo', () => {
  const { doc, byId, skipLink } = createFakeDom();
  const restoreGlobals = saveGlobals(['document']);
  try {
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      writable: true,
      value: doc,
    });

    const events = [];
    let scrollCalls = 0;
    byId.get('page-scroll').scrollTo = () => { scrollCalls += 1; };

    const presenter = createLessonPresenter({
      dom: {
        app: byId.get('app'),
        pageScroll: byId.get('page-scroll'),
        sceneContainer: byId.get('lesson-scenes'),
        skipLink,
      },
      runtime: {
        getCatalog: () => TEST_CATALOG,
        getLessonRuntime: () => ({ markdownToViewModel: () => ({ type: 'root', children: [] }) }),
      },
      ui: {
        getPanels: () => ({ syncAnatomyAvailability() {}, renderFidelity() {} }),
        getVisuals: () => ({ show() {}, renderSelector() {} }),
        getAssistantPanel: () => ({ syncAvailability() {} }),
        onBeforeRenderLesson: () => events.push('before'),
        onAfterRenderLesson: () => events.push('after'),
      },
    });

    const scene0 = { id: 's0', title: 'Scene 1', snapshot: makeSnapshot(), proseMarkdown: 'One' };
    const scene1 = { id: 's1', title: 'Scene 2', snapshot: makeSnapshot(), proseMarkdown: 'Two' };
    const entryScene = { id: 'entry', title: 'Overview', snapshot: makeSnapshot() };

    presenter.restoreState({
      lesson: { id: 'l-foot', title: 'Footer Lesson', introductionBlocks: [] },
      presentation: { entryScene, scenes: [scene0, scene1], statusLabel: null },
      navigation: createSceneNavigationState(2, 0, { hasEntryScene: true }),
      lessonSourceKind: 'custom',
    });

    presenter.renderLesson();
    assert.deepEqual(events, ['before', 'after']);
    const introChildren = byId.get('lesson-intro').children;
    const overviewFooter = introChildren.find((c) => c.className === 'scene-edit-footer');
    assert.ok(overviewFooter, 'Overview footer should render when entryScene exists');
    assert.equal(overviewFooter.dataset.sceneIndex, '-1');
    assert.equal(overviewFooter.dataset.sceneId, 'entry');

    const frag = byId.get('lesson-scenes').children[0];
    assert.equal(frag.children.length, 2);
    for (let i = 0; i < 2; i += 1) {
      const content = frag.children[i].children[1];
      const footer = content.children.find((c) => c.className === 'scene-edit-footer');
      assert.ok(footer, `Slide ${i + 1} should have bottom .scene-edit-footer`);
      assert.equal(footer.dataset.sceneIndex, String(i));
      assert.equal(footer.dataset.sceneId, `s${i}`);
    }

    // Without entryScene -> no overview footer
    presenter.restoreState({
      presentation: { entryScene: null, scenes: [scene0], statusLabel: null },
    });
    presenter.renderLesson();
    const noEntryFooter = byId.get('lesson-intro').children.find((c) => c.className === 'scene-edit-footer');
    assert.equal(noEntryFooter, undefined);

    // activateSceneInPlace changes activeIndex without calling pageScroll.scrollTo
    presenter.restoreState({
      presentation: { entryScene: null, scenes: [scene0, scene1], statusLabel: null },
      navigation: createSceneNavigationState(2, 0, { hasEntryScene: false }),
    });
    assert.equal(presenter.activateSceneInPlace(1), true);
    assert.equal(presenter.getState().navigation.activeIndex, 1);
    assert.equal(scrollCalls, 0);
  } finally {
    restoreGlobals();
  }
});

test('activateSceneInPlace preserves active cue on same slide and onScroll ignores passive cue flips while assistant is busy', () => {
  const { doc, byId, skipLink } = createFakeDom();
  const scrollListeners = [];
  const pageScroll = byId.get('page-scroll');
  pageScroll.addEventListener = (type, fn) => {
    if (type === 'scroll') scrollListeners.push(fn);
  };
  pageScroll.getBoundingClientRect = () => ({ top: 0, bottom: 600, left: 0, width: 800, height: 600 });

  const restoreGlobals = saveGlobals(['document', 'requestAnimationFrame', 'cancelAnimationFrame', 'addEventListener']);
  const rafQueue = [];
  const flushRaf = () => {
    while (rafQueue.length > 0) rafQueue.shift()();
  };
  try {
    Object.defineProperty(globalThis, 'document', { configurable: true, writable: true, value: doc });
    Object.defineProperty(globalThis, 'requestAnimationFrame', {
      configurable: true,
      writable: true,
      value: (cb) => {
        rafQueue.push(cb);
        return rafQueue.length;
      },
    });
    Object.defineProperty(globalThis, 'cancelAnimationFrame', { configurable: true, writable: true, value: () => {} });
    Object.defineProperty(globalThis, 'addEventListener', { configurable: true, writable: true, value: () => {} });

    let busy = false;
    let cueTop = 500; // starts below cue line
    const scene0 = {
      id: 's0',
      title: 'Scene 1',
      snapshot: makeSnapshot(['layer.cortex']),
      proseMarkdown: 'One',
      cues: [{ id: 'cue-1', label: 'Cue 1', snapshot: makeSnapshot(['layer.cortex', 'region.v1']) }],
      blocks: [{ type: 'cue', id: 'cue-1', label: 'Cue 1', trigger: 'both' }],
    };

    const presenter = createLessonPresenter({
      dom: { app: byId.get('app'), pageScroll, sceneContainer: byId.get('lesson-scenes'), skipLink },
      media: { reducedMotionQuery: { matches: true } },
      runtime: {
        getCatalog: () => TEST_CATALOG,
        getLessonRuntime: () => ({ markdownToViewModel: () => ({ type: 'root', children: [] }) }),
      },
      renderer: {
        getAdapter: () => ({
          apply() {},
          setSelectionTiers() {},
          setVisualOverlays() {},
          setAutoProseLabels() {},
          setCascadeControl() {},
        }),
        isUnavailable: () => false,
      },
      workspace: {
        getWorkspace: () => ({ mode: 'lesson' }),
        getExploreState: () => null,
        invalidateAssistantView() {},
        isAssistantLessonBusy: () => busy,
      },
      ui: {
        getPanels: () => ({ syncAnatomyAvailability() {}, renderFidelity() {} }),
        getVisuals: () => ({ show() {}, renderSelector() {} }),
        getAssistantPanel: () => ({ syncAvailability() {} }),
      },
    });

    presenter.restoreState({
      lesson: { id: 'l-cue', title: 'Cue Lesson', introductionBlocks: [] },
      presentation: { entryScene: null, scenes: [scene0], statusLabel: null },
      navigation: createSceneNavigationState(1, 0, { hasEntryScene: false }),
      lessonSourceKind: 'reference',
    });
    presenter.renderLesson();
    presenter.bindNavigation();

    // Wire mock cue element rect inside rendered sceneCard
    const card = byId.get('lesson-scenes').children[0].children[0];
    card.getBoundingClientRect = () => ({ top: 0, bottom: 900, left: 0, width: 800, height: 900 });
    const cueEl = card.children[1].children[0].children[0];
    cueEl.getBoundingClientRect = () => ({ top: cueTop, bottom: cueTop + 40, left: 0, width: 200, height: 40 });

    // Activate cue-1 on Scene 0; activateSceneInPlace(0) must keep cue-1 intact
    presenter.activateSceneCue(0, 'cue-1', { reason: 'cue' });
    assert.equal(presenter.getState().activeCueId, 'cue-1');
    assert.equal(presenter.activateSceneInPlace(0), true);
    assert.equal(presenter.getState().activeCueId, 'cue-1');

    // Passive scroll cue change (cue-1 moves above cue line -> would flip null->cue-1) ignored when busy=true
    presenter.restoreState({ activeCueId: null, activeStepId: null });
    cueTop = 10;
    busy = true;
    scrollListeners[0]();
    flushRaf();
    assert.equal(presenter.getState().activeCueId, null, 'Passive cue flip must be ignored while assistant is busy');

    // Same scroll updates cue normally once assistant is idle
    busy = false;
    scrollListeners[0]();
    flushRaf();
    assert.equal(presenter.getState().activeCueId, 'cue-1');
  } finally {
    restoreGlobals();
  }
});
