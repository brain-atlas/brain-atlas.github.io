import assert from 'node:assert/strict';
import test from 'node:test';

import { applySceneCommand, applySceneCommands } from '../src/lesson/commands.js';
import { normalizeSceneSnapshot } from '../src/lesson/scene-state.js';
import { MINIMAL_SCENE, TEST_CATALOG } from '../test-fixtures/lesson-context.js';

const BASE = normalizeSceneSnapshot(MINIMAL_SCENE, TEST_CATALOG);

test('allowlisted commands update every scene-state axis without mutating prior state', () => {
  const cases = [
    [{ type: 'camera.set', camera: 'home' }, (s) => assert.deepEqual(s.camera.position, [200, 120, 300])],
    [{ type: 'visibility.set', entity: 'region.lgn', visible: false }, (s) => assert.deepEqual(s.visibility.entities, ['pathway.anterior'])],
    [{ type: 'hemispheres.set-global', L: false, R: true }, (s) => assert.deepEqual(s.hemispheres.global, { L: false, R: true })],
    [{ type: 'hemispheres.set-entity', entity: 'region.lgn', L: true, R: false }, (s) => assert.deepEqual(s.hemispheres.entities['region.lgn'], { L: true, R: false })],
    [{ type: 'fibre-filter.set', preset: null, mode: 'connects-within', setA: ['region.lgn'], setB: [] }, (s) => assert.deepEqual(s.fibreFilter, { preset: null, mode: 'connects-within', setA: ['region.lgn'], setB: [], display: 'isolate', contextOpacity: 0.14, combine: 'or', rules: [] })],
    [{ type: 'fibre-filter.set', preset: null, mode: 'all', setA: [], setB: [], display: 'highlight', contextOpacity: 0.22, combine: 'and', rules: [{ target: 'tract.ilf', mode: 'touches-any', setA: ['region.lgn'], setB: [] }, { target: null, mode: 'touches-any', setA: ['region.dlpfc'], setB: [] }] }, (s) => assert.deepEqual(s.fibreFilter, { preset: null, mode: 'all', setA: [], setB: [], display: 'highlight', contextOpacity: 0.22, combine: 'and', rules: [{ target: null, mode: 'touches-any', setA: ['region.dlpfc'], setB: [] }, { target: 'tract.ilf', mode: 'touches-any', setA: ['region.lgn'], setB: [] }] })],
    [{ type: 'cutaway.set', position: 75 }, (s) => assert.equal(s.cutaway.position, 75)],
    [{ type: 'material.set', tissueOpacity: 0.4 }, (s) => assert.equal(s.material.tissueOpacity, 0.4)],
    [{ type: 'playback.set', playing: false, speed: 100, settled: true }, (s) => assert.deepEqual(s.playback, { playing: false, speed: 100, settled: true })],
    [{ type: 'selection.set', selected: 'region.lgn', emphasized: ['region.lgn'], subparts: [], strength: 0.7 }, (s) => assert.deepEqual(s.selection, { selected: 'region.lgn', emphasized: ['region.lgn'], subparts: [], strength: 0.7 })],
    [{ type: 'visual.set', visual: 'retinotopy-diagram', layout: 'detail' }, (s) => assert.deepEqual(s.visual, { id: 'retinotopy-diagram', layout: 'detail' })],
    [{ type: 'controls.set', mode: 'guided' }, (s) => assert.deepEqual(s.controlPolicy, { mode: 'guided' })],
    [{ type: 'annotations.set', labels: [{ target: 'region.lgn:R', text: 'Right LGN' }], markers: [{ id: 'locus-1', kind: 'locus', label: 'Relay focus', mni: [24, -23, -8], radiusMm: 8 }] }, (s) => {
      assert.equal(s.annotations.labels.length, 1);
      assert.equal(s.annotations.markers[0].id, 'locus-1');
    }],
    [{ type: 'turntable.set', speedDegPerSec: 6 }, (s) => assert.deepEqual(s.turntable, { speedDegPerSec: 6 })],
  ];

  const original = JSON.stringify(BASE);
  for (const [command, verify] of cases) {
    const next = applySceneCommand(BASE, command, TEST_CATALOG);
    assert.notEqual(next, BASE);
    assert.equal(Object.isFrozen(next), true);
    verify(next);
    assert.equal(JSON.stringify(BASE), original);
  }
});

test('scene.replace atomically accepts a complete canonical snapshot', () => {
  const replacement = applySceneCommand(BASE, {
    type: 'scene.replace',
    snapshot: {
      ...BASE,
      cutaway: { position: 30 },
      playback: { playing: false, speed: 70, settled: true },
    },
  }, TEST_CATALOG);

  assert.equal(replacement.cutaway.position, 30);
  assert.deepEqual(replacement.playback, { playing: false, speed: 70, settled: true });
  assert.equal(JSON.stringify(BASE), JSON.stringify(normalizeSceneSnapshot(MINIMAL_SCENE, TEST_CATALOG)));
});

test('unknown commands and unknown payload keys fail before state changes', () => {
  const cases = [
    { type: 'javascript.run', source: 'alert(1)' },
    { type: 'cutaway.set', position: 20, execute: 'code' },
    { type: 'visibility.set', entity: 'region.unknown', visible: true },
    { type: 'visibility.set', entity: 'region.unknown', visible: false },
    { type: 'visibility.set', entity: 'region.lgn', visible: 'yes' },
    { type: 'fibre-filter.set', preset: null, mode: 'touches-any', setA: ['region.unknown'], setB: [] },
  ];

  for (const command of cases) {
    const before = JSON.stringify(BASE);
    assert.throws(
      () => applySceneCommand(BASE, command, TEST_CATALOG),
      (error) => Array.isArray(error.diagnostics) && error.diagnostics.length > 0,
    );
    assert.equal(JSON.stringify(BASE), before);
  }
});

test('applySceneCommands batches commands identically to sequential application and rejects overwritten semantic errors', () => {
  assert.deepEqual(applySceneCommands(BASE, [], TEST_CATALOG), BASE);

  const batch = [
    { type: 'visibility.set', entity: 'region.lgn', visible: false },
    { type: 'visibility.set', entity: 'tract.ilf', visible: true },
    { type: 'visibility.set', entity: 'region.lgn', visible: true },
    { type: 'cutaway.set', position: 60 },
    { type: 'material.set', tissueOpacity: 0.25 },
    { type: 'hemispheres.set-entity', entity: 'region.lgn', L: false, R: true },
  ];
  const sequential = batch.reduce((state, cmd) => applySceneCommand(state, cmd, TEST_CATALOG), BASE);
  const batched = applySceneCommands(BASE, batch, TEST_CATALOG);
  assert.deepEqual(batched, sequential);
  assert.equal(Object.isFrozen(batched), true);

  // Overwritten invalid semantic command must still throw.
  assert.throws(
    () => applySceneCommands(BASE, [
      { type: 'visual.set', visual: 'unknown-visual', layout: 'dominant' },
      { type: 'visual.set', visual: 'atlas', layout: 'dominant' },
    ], TEST_CATALOG),
    (error) => error.diagnostics.some((d) => d.code === 'scene.semantic.unknown-visual'),
  );

  assert.throws(
    () => applySceneCommands(BASE, [
      { type: 'fibre-filter.set', preset: null, mode: 'all', setA: [], setB: [], rules: [{ target: 'region.lgn', mode: 'touches-any', setA: ['region.lgn'], setB: [] }] },
      { type: 'fibre-filter.set', preset: null, mode: 'all', setA: [], setB: [] },
    ], TEST_CATALOG),
    (error) => error.diagnostics.some((d) => d.code === 'scene.semantic.invalid-fibre-filter-target'),
  );

  // Mid-batch scene.replace followed by more commands.
  const replaced = applySceneCommands(BASE, [
    { type: 'cutaway.set', position: 15 },
    { type: 'scene.replace', snapshot: BASE },
    { type: 'cutaway.set', position: 80 },
  ], TEST_CATALOG);
  assert.equal(replaced.cutaway.position, 80);
});
