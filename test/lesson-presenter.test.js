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
