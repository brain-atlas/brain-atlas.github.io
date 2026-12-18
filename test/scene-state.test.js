import assert from 'node:assert/strict';
import test from 'node:test';

import { getCatalogIndex } from '../src/lesson/catalog.js';
import {
  deepFreeze,
  normalizeSceneSnapshot,
  serializeSceneSnapshot,
} from '../src/lesson/scene-state.js';
import { createLessonRuntimeCatalog } from '../src/ui/lesson-runtime-catalog.js';
import { MINIMAL_SCENE, TEST_CATALOG } from '../test-fixtures/lesson-context.js';

function assertDeepFrozen(value) {
  if (value === null || typeof value !== 'object') return;
  assert.equal(Object.isFrozen(value), true);
  for (const child of Object.values(value)) assertDeepFrozen(child);
}

test('minimal author scene normalizes to a complete canonical snapshot', () => {
  const snapshot = normalizeSceneSnapshot(MINIMAL_SCENE, TEST_CATALOG);

  assert.deepEqual(snapshot, {
    schemaVersion: 4,
    camera: {
      position: [300, 15, 0],
      target: [0, 0, 0],
      transition: { kind: 'instant', durationMs: 0 },
    },
    visibility: {
      entities: ['pathway.anterior', 'region.lgn'],
    },
    hemispheres: {
      global: { L: true, R: true },
      entities: {},
    },
    fibreFilter: { preset: null, mode: 'all', setA: [], setB: [] },
    cutaway: { position: 0 },
    material: { tissueOpacity: 0.16 },
    playback: { playing: true, speed: 70, settled: false },
    selection: { selected: null, emphasized: [], subparts: [], strength: 1 },
    visual: { id: 'atlas', layout: 'dominant' },
    controlPolicy: { mode: 'look' },
    annotations: { labels: [], markers: [], cascade: null },
    turntable: { speedDegPerSec: 0 },
  });
});

test('normalization expands explicit fields, sorts IDs, and freezes every level', () => {
  const snapshot = normalizeSceneSnapshot({
    ...MINIMAL_SCENE,
    camera: {
      position: [1, 2, 3],
      target: [4, 5, 6],
      transition: { kind: 'ease', durationMs: 900 },
    },
    show: ['tract.ilf', 'pathway.anterior'],
    hemispheres: {
      global: { L: true, R: false },
      entities: {
        'tract.ilf': { L: false, R: true },
        'region.lgn': { L: true, R: true },
      },
    },
    fibreFilter: 'fibre-filter.test',
    cutaway: 42,
    tissueOpacity: 0.35,
    playback: { playing: false, speed: 90, settled: true },
    selection: {
      selected: 'tract.ilf',
      emphasized: ['tract.ilf', 'pathway.anterior'],
      strength: 0.6,
    },
    visual: 'retinotopy-diagram',
    layout: 'split',
    controls: { mode: 'explore' },
  }, TEST_CATALOG);

  assert.deepEqual(snapshot.visibility.entities, ['pathway.anterior', 'tract.ilf']);
  assert.deepEqual(Object.keys(snapshot.hemispheres.entities), ['region.lgn', 'tract.ilf']);
  assert.deepEqual(snapshot.selection.emphasized, ['pathway.anterior', 'tract.ilf']);
  assert.deepEqual(snapshot.fibreFilter, {
    preset: 'fibre-filter.test',
    mode: 'touches-any',
    setA: ['region.lgn'],
    setB: [],
  });
  assertDeepFrozen(snapshot);
  assert.throws(() => snapshot.visibility.entities.push('region.lgn'), TypeError);
});

test('custom endpoint filters normalize unordered selectors into complete state', () => {
  const snapshot = normalizeSceneSnapshot({
    ...MINIMAL_SCENE,
    fibreFilter: {
      preset: null,
      mode: 'connects-between',
      setA: ['region.lgn', 'endpoint.unknown'],
      setB: ['region.spl7a', 'endpoint.ambiguous'],
    },
  }, TEST_CATALOG);

  assert.deepEqual(snapshot.fibreFilter, {
    preset: null,
    mode: 'connects-between',
    setA: ['endpoint.unknown', 'region.lgn'],
    setB: ['endpoint.ambiguous', 'region.spl7a'],
  });
});

test('snapshots round-trip through deterministic JSON serialization', () => {
  const a = normalizeSceneSnapshot(MINIMAL_SCENE, TEST_CATALOG);
  const b = normalizeSceneSnapshot({
    ...MINIMAL_SCENE,
    show: [...MINIMAL_SCENE.show].reverse(),
  }, TEST_CATALOG);

  assert.equal(serializeSceneSnapshot(a), serializeSceneSnapshot(b));
  assert.deepEqual(JSON.parse(serializeSceneSnapshot(a)), a);
});

test('per-entity hemisphere overrides require bilateral catalog capability', () => {
  assert.throws(
    () => normalizeSceneSnapshot({
      ...MINIMAL_SCENE,
      hemispheres: {
        entities: {
          'pathway.anterior': { L: true, R: false },
        },
      },
    }, TEST_CATALOG),
    (error) => {
      assert.equal(error.diagnostics[0].code, 'scene.semantic.unsupported-hemisphere-filter');
      assert.equal(error.diagnostics[0].path, '/hemispheres/entities/pathway.anterior');
      return true;
    },
  );
});

test('unknown entities, visuals, and camera presets fail with semantic diagnostics', () => {
  const cases = [
    [{ ...MINIMAL_SCENE, show: ['region.unknown'] }, 'scene.semantic.unknown-entity', '/show/0'],
    [{ ...MINIMAL_SCENE, fibreFilter: 'fibre-filter.missing' }, 'scene.semantic.unknown-fibre-filter-preset', '/fibreFilter'],
    [{ ...MINIMAL_SCENE, fibreFilter: { preset: null, mode: 'touches-any', setA: ['region.unknown'], setB: [] } }, 'scene.semantic.unknown-fibre-filter-selector', '/fibreFilter/setA/0'],
    [{ ...MINIMAL_SCENE, visual: 'unknown-visual' }, 'scene.semantic.unknown-visual', '/visual'],
    [{ ...MINIMAL_SCENE, camera: 'unknown-camera' }, 'scene.semantic.unknown-camera', '/camera'],
    [{ ...MINIMAL_SCENE, selection: { selected: 'region.unknown' } }, 'scene.semantic.unknown-entity', '/selection/selected'],
  ];

  for (const [scene, code, path] of cases) {
    assert.throws(
      () => normalizeSceneSnapshot(scene, TEST_CATALOG),
      (error) => {
        assert.equal(error.diagnostics[0].code, code);
        assert.equal(error.diagnostics[0].path, path);
        return true;
      },
    );
  }
});

test('getCatalogIndex caches frozen catalogs via WeakMap without attaching non-JSON fields', () => {
  const frozenCatalog = deepFreeze(structuredClone(TEST_CATALOG));
  const first = getCatalogIndex(frozenCatalog);
  const second = getCatalogIndex(frozenCatalog);
  assert.equal(first, second);
  assert.equal(first.entityIds instanceof Set, true);
  assert.equal(first.entityIds.has('region.lgn'), true);
  assert.equal(first.cameraIds.has('home'), true);
  assert.doesNotThrow(() => JSON.parse(JSON.stringify(frozenCatalog)));

  const mutable = { ...TEST_CATALOG, entityIds: [...TEST_CATALOG.entityIds] };
  const idxA = getCatalogIndex(mutable);
  mutable.entityIds.push('region.dynamic');
  const idxB = getCatalogIndex(mutable);
  assert.notEqual(idxA, idxB);
  assert.equal(idxB.entityIds.has('region.dynamic'), true);

  const frozenLesson = Object.freeze({ visuals: Object.freeze([Object.freeze({ id: 'diagram.extra' })]) });
  const rt1 = createLessonRuntimeCatalog(frozenCatalog, frozenLesson);
  const rt2 = createLessonRuntimeCatalog(frozenCatalog, frozenLesson);
  assert.equal(rt1, rt2);
  assert.equal(Object.isFrozen(rt1), true);
  assert.equal(Object.isFrozen(rt1.visualIds), true);
  assert.equal(getCatalogIndex(rt1), getCatalogIndex(rt2));
});

test('bilateral :L/:R emphasis, marker collisions, and duplicate labels are validated semantically', () => {
  const bilateral = normalizeSceneSnapshot({
    ...MINIMAL_SCENE,
    selection: { selected: null, emphasized: ['region.lgn:R'], subparts: ['anterior.crossing'], strength: 0.8 },
    labels: [{ target: 'region.lgn:R', text: 'Right LGN' }],
    markers: [
      { id: 'sulcus-1', kind: 'sulcus', label: 'Sulcus trace', pointsMni: [[38, -68, -14], [38, -42, -19]] },
    ],
    turntable: { speedDegPerSec: 5 },
  }, TEST_CATALOG);
  assert.deepEqual(bilateral.selection.emphasized, ['region.lgn:R']);
  assert.deepEqual(bilateral.turntable, { speedDegPerSec: 5 });

  assert.throws(
    () => normalizeSceneSnapshot({
      ...MINIMAL_SCENE,
      selection: { emphasized: ['pathway.anterior:R'] },
    }, TEST_CATALOG),
    (error) => error.diagnostics[0].code === 'scene.semantic.unsupported-hemisphere-filter',
  );
  assert.throws(
    () => normalizeSceneSnapshot({
      ...MINIMAL_SCENE,
      markers: [{ id: 'region.lgn', kind: 'locus', label: 'Collision', mni: [0, 0, 0] }],
    }, TEST_CATALOG),
    (error) => error.diagnostics[0].code === 'scene.semantic.marker-id-collision',
  );
  assert.throws(
    () => normalizeSceneSnapshot({
      ...MINIMAL_SCENE,
      labels: ['region.lgn', { target: 'region.lgn', text: 'Dup' }],
    }, TEST_CATALOG),
    (error) => error.diagnostics[0].code === 'scene.semantic.duplicate-label-target',
  );
});

test('chronometric cascade normalizes deterministic targets/bridges and validates latency order', () => {
  const withCascade = normalizeSceneSnapshot({
    ...MINIMAL_SCENE,
    cascade: {
      cycleMs: 4000,
      stages: [
        { label: 'LGN', atMs: 40, targets: ['region.lgn:R'], bridges: ['tract.ilf:R', 'region.lgn:L'] },
        { label: 'ILF downstream', atMs: 180, targets: ['tract.ilf:R'] },
      ],
    },
  }, TEST_CATALOG);
  assert.equal(withCascade.annotations.cascade.speedNote, null);
  assert.deepEqual(withCascade.annotations.cascade.stages[0].bridges, ['region.lgn:L', 'tract.ilf:R']);

  const exploreTurntable = normalizeSceneSnapshot({
    ...MINIMAL_SCENE,
    controls: { mode: 'explore' },
    turntable: { speedDegPerSec: 3.5 },
  }, TEST_CATALOG);
  assert.deepEqual(exploreTurntable.turntable, { speedDegPerSec: 0 });

  assert.throws(
    () => normalizeSceneSnapshot({
      ...MINIMAL_SCENE,
      cascade: {
        cycleMs: 4000,
        stages: [
          { label: 'Late first', atMs: 200, targets: ['region.lgn'] },
          { label: 'Earlier second', atMs: 80, targets: ['tract.ilf'] },
        ],
      },
    }, TEST_CATALOG),
    (error) => error.diagnostics[0].code === 'scene.semantic.cascade-order',
  );

  assert.throws(
    () => normalizeSceneSnapshot({
      ...MINIMAL_SCENE,
      cascade: {
        cycleMs: 4000,
        stages: [
          { label: 'Unknown target', atMs: 40, targets: ['region.missing'] },
          { label: 'Second', atMs: 90, targets: ['region.lgn'] },
        ],
      },
    }, TEST_CATALOG),
    (error) => error.diagnostics[0].code === 'scene.semantic.unknown-cascade-target',
  );

  assert.throws(
    () => normalizeSceneSnapshot({
      ...MINIMAL_SCENE,
      cascade: {
        cycleMs: 4000,
        stages: [
          { label: 'Non-bilateral hemi ref', atMs: 40, targets: ['pathway.anterior:R'] },
          { label: 'Second', atMs: 90, targets: ['region.lgn'] },
        ],
      },
    }, TEST_CATALOG),
    (error) => error.diagnostics[0].code === 'scene.semantic.unsupported-hemisphere-filter',
  );
});
