import assert from 'node:assert/strict';
import test from 'node:test';

import { copyTextWithFallback, settleAfterScroll } from '../src/app/dom.js';
import { deriveFidelityIds, hasVisualOverlays } from '../src/lesson/fidelity.js';
import { EMPTY_VISUAL_OVERLAYS } from '../src/lesson/parse-lesson.js';
import { normalizeSceneSnapshot } from '../src/lesson/scene-state.js';
import { exploreFidelityIds } from '../src/ui/explore-session.js';
import { resolveCueTarget } from '../src/ui/lesson-scene-controller.js';

const CATALOG = {
  entityIds: ['layer.cortex', 'pathway.anterior', 'region.lgn'],
  visualIds: ['atlas'],
  cameraIds: ['home'],
  fibreFilterPresetIds: [],
  fibreFilterSelectorIds: [],
  fidelityIds: [
    'fidelity.anterior',
    'fidelity.chronometric-cascade',
    'fidelity.cortex',
    'fidelity.lesson-annotations',
    'fidelity.lesson-demos',
    'fidelity.regions',
  ],
  entitiesById: {
    'layer.cortex': { id: 'layer.cortex', type: 'layer', label: 'Cortex', hemisphereMode: 'global', fidelity: 'fidelity.cortex', renderer: {} },
    'pathway.anterior': { id: 'pathway.anterior', type: 'pathway', label: 'Anterior', hemisphereMode: 'none', fidelity: 'fidelity.anterior', renderer: {} },
    'region.lgn': { id: 'region.lgn', type: 'region', label: 'LGN', hemisphereMode: 'bilateral', fidelity: 'fidelity.regions', renderer: {} },
  },
  cameraPresets: {
    home: { position: [10, 20, 30], target: [0, 0, 0], transition: { kind: 'instant', durationMs: 0 } },
  },
};

const BASE_CATALOG = {
  ...CATALOG,
  fidelityIds: ['fidelity.anterior', 'fidelity.cortex', 'fidelity.regions'],
};

function makeSnapshot(overrides = {}) {
  return normalizeSceneSnapshot({
    id: 'test-scene',
    visual: 'atlas',
    camera: 'home',
    show: ['layer.cortex', 'region.lgn'],
    controls: { mode: 'explore' },
    layout: 'dominant',
    ...overrides,
  }, CATALOG);
}

test('hasVisualOverlays detects empty, invalid, and populated overlay shapes', () => {
  assert.equal(hasVisualOverlays(null), false);
  assert.equal(hasVisualOverlays(undefined), false);
  assert.equal(hasVisualOverlays('overlays'), false);
  assert.equal(hasVisualOverlays(42), false);
  assert.equal(hasVisualOverlays({}), false);
  assert.equal(hasVisualOverlays(EMPTY_VISUAL_OVERLAYS), false);
  assert.equal(hasVisualOverlays({ markerSurface: { m1: true } }), false);
  assert.equal(hasVisualOverlays({ surfacePatches: 'not-array', streamlineHighlights: 1, labelAnchors: 'abc' }), false);

  assert.equal(hasVisualOverlays({ surfacePatches: [{ id: 'p1' }] }), true);
  assert.equal(hasVisualOverlays({ streamlineHighlights: [{ id: 'h1' }] }), true);
  assert.equal(hasVisualOverlays({ labelAnchors: { 'region.lgn': [0, 0, 0] } }), true);
});

test('deriveFidelityIds combines entities, included IDs, overlays, cascade, and demos in sorted frozen output', () => {
  const snapshot = {
    visibility: { entities: ['region.lgn', 'layer.cortex', 'region.lgn', 'toString'] },
    annotations: {
      markers: [],
      cascade: { cycleMs: 4000, stages: [] },
    },
  };
  const result = deriveFidelityIds({
    snapshot,
    catalog: CATALOG,
    included: ['fidelity.anterior', 'fidelity.cortex'],
    visualOverlays: [
      EMPTY_VISUAL_OVERLAYS,
      { labelAnchors: { 'region.lgn': [1, 2, 3] } },
    ],
    hasDemos: true,
    validate: true,
  });

  assert.equal(Object.isFrozen(result), true);
  assert.deepEqual(result, [
    'fidelity.anterior',
    'fidelity.chronometric-cascade',
    'fidelity.cortex',
    'fidelity.lesson-annotations',
    'fidelity.lesson-demos',
    'fidelity.regions',
  ]);
});

test('deriveFidelityIds distinguishes validate: true vs validate: false and supports markers', () => {
  const snapshot = {
    visibility: { entities: ['layer.cortex'] },
    annotations: {
      markers: [{ id: 'm1' }],
      cascade: null,
    },
  };

  assert.throws(
    () => deriveFidelityIds({ snapshot, catalog: BASE_CATALOG }),
    (err) => err instanceof RangeError && /unknown fidelity record: fidelity\.lesson-annotations/.test(err.message),
  );
  assert.throws(
    () => deriveFidelityIds({ snapshot, catalog: CATALOG, included: ['fidelity.unknown'] }),
    (err) => err instanceof RangeError && /unknown fidelity record: fidelity\.unknown/.test(err.message),
  );

  // Fallback to fidelityById when fidelityIds array is absent
  const mapCatalog = {
    entitiesById: CATALOG.entitiesById,
    fidelityById: {
      'fidelity.cortex': {},
      'fidelity.lesson-annotations': {},
    },
  };
  assert.deepEqual(deriveFidelityIds({ snapshot, catalog: mapCatalog, validate: true }), [
    'fidelity.cortex',
    'fidelity.lesson-annotations',
  ]);

  // Non-validating mode passes unknown IDs through and skips empty/non-string included items
  assert.deepEqual(
    deriveFidelityIds({
      snapshot: { visibility: { entities: ['layer.cortex'] }, annotations: { markers: [], cascade: 'invalid' } },
      catalog: { entitiesById: CATALOG.entitiesById },
      included: ['', null, undefined, 'fidelity.custom'],
      hasDemos: true,
      validate: false,
    }),
    ['fidelity.cortex', 'fidelity.custom', 'fidelity.lesson-demos'],
  );
});

test('exploreFidelityIds delegates to deriveFidelityIds with optional visualOverlays', () => {
  const snapshot = makeSnapshot();

  assert.deepEqual(exploreFidelityIds(snapshot, BASE_CATALOG, ['fidelity.anterior']), [
    'fidelity.anterior',
    'fidelity.cortex',
    'fidelity.regions',
  ]);

  assert.deepEqual(
    exploreFidelityIds(snapshot, CATALOG, [], {
      visualOverlays: { surfacePatches: [{ id: 'patch-1' }] },
    }),
    ['fidelity.cortex', 'fidelity.lesson-annotations', 'fidelity.regions'],
  );

  assert.throws(
    () => exploreFidelityIds(snapshot, BASE_CATALOG, [], {
      visualOverlays: { streamlineHighlights: [{ id: 'hl-1' }] },
    }),
    (err) => err instanceof RangeError && /unknown fidelity record: fidelity\.lesson-annotations/.test(err.message),
  );
});

test('resolveCueTarget handles missing scenes, cues, steps, and fallbacks', () => {
  const sceneSnap = { id: 'scene' };
  const cueSnap = { id: 'cue' };
  const step1Snap = { id: 'step-1' };
  const cueWithSteps = {
    id: 'cue-steps',
    label: 'Steps cue',
    snapshot: cueSnap,
    steps: [
      { id: 's1', label: 'Step 1', snapshot: step1Snap },
      { id: 's2', label: 'Step 2' },
    ],
  };
  const plainCue = { id: 'cue-plain', label: 'Plain cue', snapshot: cueSnap };
  const scene = { id: 'scene-1', snapshot: sceneSnap, cues: [plainCue, cueWithSteps] };

  assert.equal(resolveCueTarget(null), null);
  assert.equal(resolveCueTarget(undefined, 'cue-plain'), null);
  assert.equal(resolveCueTarget(scene), scene);
  assert.equal(resolveCueTarget(scene, 'missing-cue'), scene);
  assert.equal(resolveCueTarget(scene, 'cue-plain'), plainCue);

  const firstStep = resolveCueTarget(scene, 'cue-steps');
  assert.equal(firstStep.id, 'cue-steps');
  assert.equal(firstStep.stepId, 's1');
  assert.equal(firstStep.isStep, true);
  assert.equal(firstStep.parentCue, cueWithSteps);
  assert.equal(firstStep.snapshot, step1Snap);

  const fallbackFirst = resolveCueTarget(scene, 'cue-steps', 'unknown-step');
  assert.equal(fallbackFirst.stepId, 's1');
  assert.equal(fallbackFirst.snapshot, step1Snap);

  const secondStep = resolveCueTarget(scene, 'cue-steps', 's2');
  assert.equal(secondStep.stepId, 's2');
  assert.equal(secondStep.snapshot, cueSnap);
});

const ORIGINAL_NAVIGATOR_DESCRIPTOR = Object.getOwnPropertyDescriptor(globalThis, 'navigator');

function createNavigatorStubber(t) {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'navigator', original);
    else delete globalThis.navigator;
  });
  return (value) => {
    Object.defineProperty(globalThis, 'navigator', {
      value,
      configurable: true,
      writable: true,
    });
  };
}

test('copyTextWithFallback uses clipboard API with receiver binding and falls back cleanly', async (t) => {
  const setNavigator = createNavigatorStubber(t);
  let receivedThis = null;
  let receivedText = null;
  const clipboard = {
    async writeText(text) {
      receivedThis = this;
      receivedText = text;
    },
  };
  setNavigator({ clipboard });

  let copied = 0;
  let fellBack = 0;
  const ok = await copyTextWithFallback('hello atlas', {
    onCopied: () => { copied++; },
    onFallback: () => { fellBack++; },
  });
  assert.equal(ok, true);
  assert.equal(receivedThis, clipboard);
  assert.equal(receivedText, 'hello atlas');
  assert.equal(copied, 1);
  assert.equal(fellBack, 0);

  // Stale result suppresses onCopied
  let staleCopied = 0;
  let staleFallback = 0;
  const staleOk = await copyTextWithFallback('stale', {
    isStale: () => true,
    onCopied: () => { staleCopied++; },
    onFallback: () => { staleFallback++; },
  });
  assert.equal(staleOk, false);
  assert.equal(staleCopied, 0);
  assert.equal(staleFallback, 0);

  // Rejection triggers fallback
  setNavigator({
    clipboard: {
      async writeText() {
        throw new Error('denied');
      },
    },
  });
  let rejectCopied = 0;
  let rejectFallback = 0;
  const rejectOk = await copyTextWithFallback('denied text', {
    onCopied: () => { rejectCopied++; },
    onFallback: () => { rejectFallback++; },
  });
  assert.equal(rejectOk, false);
  assert.equal(rejectCopied, 0);
  assert.equal(rejectFallback, 1);

  // Missing clipboard triggers fallback
  setNavigator({});
  let missingFallback = 0;
  const missingOk = await copyTextWithFallback('no clipboard', {
    onFallback: () => { missingFallback++; },
  });
  assert.equal(missingOk, false);
  assert.equal(missingFallback, 1);
});

test('globalThis.navigator descriptor is restored verbatim after copyTextWithFallback stubs', () => {
  assert.deepEqual(
    Object.getOwnPropertyDescriptor(globalThis, 'navigator'),
    ORIGINAL_NAVIGATOR_DESCRIPTOR,
  );
});

test('settleAfterScroll settles once on scrollend, timeout, or cancel', async () => {
  const makeTarget = () => {
    const target = new EventTarget();
    return target;
  };

  // Settles on scrollend
  const target1 = makeTarget();
  let calls1 = 0;
  settleAfterScroll(target1, () => { calls1++; }, { timeoutMs: 500 });
  target1.dispatchEvent(new Event('scrollend'));
  target1.dispatchEvent(new Event('scrollend'));
  assert.equal(calls1, 1);

  // Settles on timeout
  const target2 = makeTarget();
  let calls2 = 0;
  settleAfterScroll(target2, () => { calls2++; }, { timeoutMs: 10 });
  await new Promise((resolve) => setTimeout(resolve, 35));
  target2.dispatchEvent(new Event('scrollend'));
  assert.equal(calls2, 1);

  // Cancel prevents onSettle and calls onCancel
  const target3 = makeTarget();
  let calls3 = 0;
  let cancelled3 = 0;
  const cancel = settleAfterScroll(target3, () => { calls3++; }, {
    timeoutMs: 10,
    onCancel: () => { cancelled3++; },
  });
  cancel();
  cancel();
  target3.dispatchEvent(new Event('scrollend'));
  await new Promise((resolve) => setTimeout(resolve, 35));
  assert.equal(calls3, 0);
  assert.equal(cancelled3, 1);
});
