import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { createLessonCatalog } from '../src/lesson/catalog.js';
import { createAtlasExploreSnapshot } from '../src/ui/explore-session.js';
import {
  ALLOWED_ASSISTANT_COMMANDS,
  classifyPrompt,
  createAtlasGrounding,
  resolveViewCommands,
  validateAtlasAssistantCommands,
} from '../src/llm/view-commands.js';

const ROOT_DIR = fileURLToPath(new URL('..', import.meta.url));
const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(ROOT_DIR, rel), 'utf8'));

const catalog = createLessonCatalog(
  readJson('public/data/entities.json'),
  readJson('public/data/fidelity.json'),
  readJson('public/data/fibre_filter_presets.json'),
  readJson('public/data/julich_regions.json'),
);
const grounding = createAtlasGrounding({
  catalog,
  julichRegions: readJson('public/data/julich_regions.json'),
  tractsMeta: readJson('public/data/tracts_metadata.json'),
});

test('10-command allowlist bans scene.replace, visual.set, controls.set, annotations.set, and out-of-bounds cameras', () => {
  const snapshot = createAtlasExploreSnapshot(catalog);
  assert.equal(ALLOWED_ASSISTANT_COMMANDS.length, 10);
  for (const banned of ['scene.replace', 'visual.set', 'controls.set', 'annotations.set']) {
    const diags = validateAtlasAssistantCommands([{ type: banned }], { snapshot, catalog });
    assert.equal(diags[0]?.code, 'ASSISTANT_COMMAND_DISALLOWED');
  }
  assert.equal(
    validateAtlasAssistantCommands([{ type: 'bogus.cmd' }], { snapshot, catalog })[0]?.code,
    'ASSISTANT_COMMAND_UNKNOWN',
  );
  assert.equal(
    validateAtlasAssistantCommands([{ type: 'camera.set', camera: { position: [500000, 0, 0], target: [0, 0, 0] } }], { snapshot, catalog })[0]?.code,
    'ASSISTANT_CAMERA_OUT_OF_BOUNDS',
  );
  assert.equal(
    validateAtlasAssistantCommands([{ type: 'turntable.set', speedDegPerSec: 6 }], { snapshot, catalog })[0]?.code,
    'ASSISTANT_TURNTABLE_UNSUPPORTED_IN_EXPLORE',
  );
  assert.equal(
    validateAtlasAssistantCommands([
      { type: 'hemispheres.set-global', L: true, R: false },
      { type: 'hemispheres.set-global', L: false, R: true },
    ], { snapshot, catalog })[0]?.code,
    'ASSISTANT_DUPLICATE_GLOBAL_HEMISPHERE',
  );
});

test('classifyPrompt routes read-only questions to explain and directives to view', () => {
  assert.equal(classifyPrompt('Explain this view'), 'explain');
  assert.equal(classifyPrompt('What is real vs schematic?'), 'explain');
  assert.equal(classifyPrompt('Show memory regions'), 'view');
  assert.equal(classifyPrompt('Set cutaway to 40%'), 'view');
  assert.equal(classifyPrompt('Show V1', { canEditView: false }), 'explain');
});

test('resolveViewCommands handles focus, hemisphere, cutaway, opacity, playback, reset, and no-op detection', () => {
  const snapshot = createAtlasExploreSnapshot(catalog);

  const mem = resolveViewCommands('Show memory regions', { snapshot, catalog, grounding });
  assert.equal(mem.ok, true);
  assert.ok(mem.commands.some((c) => c.type === 'visibility.set' && c.entity === 'region.julich-027' && c.visible));

  const orLeft = resolveViewCommands('Show left optic radiation', { snapshot, catalog, grounding });
  assert.equal(orLeft.ok, true);
  assert.ok(orLeft.commands.some((c) => c.type === 'hemispheres.set-global' && c.L === true && c.R === false));

  const cut = resolveViewCommands('Set cutaway to 50', { snapshot, catalog, grounding });
  assert.equal(cut.ok, true);
  assert.deepEqual(cut.commands, [{ type: 'cutaway.set', position: 50 }]);

  const noopCut = resolveViewCommands('Cutaway off', { snapshot, catalog, grounding });
  assert.equal(noopCut.ok, true);
  assert.equal(noopCut.alreadySatisfied, true);

  const op = resolveViewCommands('Make cortex transparent', { snapshot, catalog, grounding });
  assert.equal(op.ok, true);
  assert.deepEqual(op.commands, [{ type: 'material.set', tissueOpacity: 0.04 }]);

  const pb = resolveViewCommands('Pause animation', { snapshot, catalog, grounding });
  assert.equal(pb.ok, true);
  assert.equal(pb.commands[0].type, 'playback.set');
  assert.equal(pb.commands[0].playing, false);

  const unknown = resolveViewCommands('Summon purple unicorns', { snapshot, catalog, grounding });
  assert.equal(unknown.ok, false);
  assert.deepEqual(unknown.commands, []);
});

test('resolveViewCommands handles P1/P2 prompt matrix, metadata aliases, all 6 camera presets, and hemisphere reconciliation', () => {
  const snapshot = createAtlasExploreSnapshot(catalog);
  const visOn = (res) => res.commands.filter((c) => c.type === 'visibility.set' && c.visible).map((c) => c.entity);
  const visOff = (res) => res.commands.filter((c) => c.type === 'visibility.set' && !c.visible).map((c) => c.entity);

  const wm = resolveViewCommands('Show working memory', { snapshot, catalog, grounding });
  assert.equal(wm.ok, true);
  assert.ok(visOn(wm).includes('region.dlpfc'));
  assert.equal(visOn(wm).includes('region.julich-027'), false);

  const vc = resolveViewCommands('Show visual cortex', { snapshot, catalog, grounding });
  assert.equal(vc.ok, true);
  assert.ok(visOn(vc).includes('region.v1') && visOn(vc).includes('pathway.optic-radiation'));

  const hideV1 = resolveViewCommands('Hide primary visual cortex', { snapshot, catalog, grounding });
  assert.equal(hideV1.ok, true);
  assert.deepEqual(visOff(hideV1), ['region.v1']);

  const face = resolveViewCommands('Show all face regions', { snapshot, catalog, grounding });
  assert.equal(face.ok, true);
  assert.ok(visOn(face).includes('region.fg4') && visOn(face).length < 20);

  const tracts = resolveViewCommands('Show all tracts', { snapshot, catalog, grounding });
  assert.equal(tracts.ok, true);
  assert.ok(visOn(tracts).includes('tract.ilf') && visOn(tracts).length < 20);

  assert.equal(resolveViewCommands('Hide V1 and show V2', { snapshot, catalog, grounding }).ok, false);
  assert.equal(resolveViewCommands("Don't hide V1", { snapshot, catalog, grounding }).ok, false);
  assert.equal(resolveViewCommands("Don't hide all", { snapshot, catalog, grounding }).ok, false);
  assert.equal(resolveViewCommands('Hide left optic radiation', { snapshot, catalog, grounding }).ok, false);

  const noCortex = resolveViewCommands('Show V1 without cortex', { snapshot, catalog, grounding });
  assert.equal(noCortex.ok, true);
  assert.equal(visOn(noCortex).includes('layer.cortex'), false);
  assert.ok(visOff(noCortex).includes('layer.cortex'));

  const dorsal = resolveViewCommands('dorsal stream', { snapshot, catalog, grounding });
  assert.equal(dorsal.ok, true);
  assert.equal(dorsal.commands.some((c) => c.type === 'camera.set'), false);
  assert.ok(visOn(dorsal).includes('tract.slf1'));

  const slf = resolveViewCommands('Show superior longitudinal fasciculus', { snapshot, catalog, grounding });
  assert.equal(slf.ok, true);
  assert.equal(slf.commands.some((c) => c.type === 'camera.set'), false);
  assert.ok(visOn(slf).includes('tract.slf1'));

  // All 6 camera presets (start off-home so 'home view' emits a real camera.set)
  const offHomeSnap = { ...snapshot, camera: { ...snapshot.camera, position: [0, 200, 200] } };
  for (const [phrase, key] of [
    ['anterior view', 'anterior'], ['posterior view', 'posterior'],
    ['top view', 'top'], ['dorsal view', 'dorsal'],
    ['lateral view', 'lateral'], ['home view', 'home'],
  ]) {
    const res = resolveViewCommands(phrase, { snapshot: offHomeSnap, catalog, grounding });
    assert.equal(res.ok, true, phrase);
    const cam = res.commands.find((c) => c.type === 'camera.set');
    assert.deepEqual(cam?.camera?.position, catalog.cameraPresets[key].position, phrase);
  }

  // Real Jülich and tract metadata aliases
  assert.ok(visOn(resolveViewCommands('Show Area 45 (IFG)', { snapshot, catalog, grounding })).includes('region.julich-001'));
  assert.ok(visOn(resolveViewCommands('Show Arcuate', { snapshot, catalog, grounding })).includes('tract.af'));

  // Hemisphere reconciliation: Show left V1 emits global only; switching global clears stale local override
  const leftV1 = resolveViewCommands('Show left V1', { snapshot, catalog, grounding });
  assert.ok(leftV1.commands.some((c) => c.type === 'hemispheres.set-global' && c.L === true && c.R === false));
  assert.equal(leftV1.commands.some((c) => c.type === 'hemispheres.set-entity' && c.entity === 'region.v1'), false);

  const staleSnap = { ...snapshot, hemispheres: { global: { L: true, R: false }, entities: { 'region.v1': { L: true, R: false } } } };
  const rightHemi = resolveViewCommands('Show right hemisphere', { snapshot: staleSnap, catalog, grounding });
  assert.ok(rightHemi.commands.some((c) => c.type === 'hemispheres.set-global' && c.L === false && c.R === true));
  assert.ok(rightHemi.commands.some((c) => c.type === 'hemispheres.set-entity' && c.entity === 'region.v1' && c.L === true && c.R === true));
});

test('resolveViewCommands closes qualified-cortex, negation/exclusion, side-addition, labels, and hide-cutaway edge cases', () => {
  const snapshot = createAtlasExploreSnapshot(catalog);
  const visOn = (res) => res.commands.filter((c) => c.type === 'visibility.set' && c.visible).map((c) => c.entity);
  const visOff = (res) => res.commands.filter((c) => c.type === 'visibility.set' && !c.visible).map((c) => c.entity);

  // Qualified cortex names never leak to layer.cortex
  for (const p of ['Hide orbitofrontal cortex', 'Hide parietal cortex', 'Show parietal cortex']) {
    const res = resolveViewCommands(p, { snapshot, catalog, grounding });
    assert.equal(visOn(res).includes('layer.cortex'), false, p);
    assert.equal(visOff(res).includes('layer.cortex'), false, p);
  }
  const hideMotor = resolveViewCommands('Hide motor cortex', { snapshot, catalog, grounding });
  assert.equal(hideMotor.ok, true);
  assert.equal(visOff(hideMotor).includes('layer.cortex'), false);
  const noAud = resolveViewCommands('Show all without auditory cortex', { snapshot, catalog, grounding });
  assert.equal(noAud.ok, true);
  assert.equal(visOn(noAud).includes('layer.cortex'), true);
  assert.equal(visOff(noAud).includes('region.julich-011'), true);

  // Negations, exclusions, and smart quotes
  assert.equal(classifyPrompt('Do not hide V1'), 'view');
  for (const bad of [
    'Show all except V1', 'Show everything except the cortex', 'Show everything except V1',
    'Hide everything but V1', 'Show V1, not V2', 'Show V1 but not V2', 'Show V1 excluding V2',
    "Don't display V1", 'Don’t hide V1', 'Do not hide V1', "Don't pause animation",
    'Stop showing V1', 'Show no labels', 'Hide left V1 and right V2',
    'Show V1 not V2', 'Hide both left V1 and right V2',
    'Hide everything apart from V1', 'Hide everything besides V1', 'Hide everything aside from V1',
    'Hide everything save V1', 'Hide everything, but keep V1', 'Show everything apart from V1',
    'Show everything minus the cortex', 'Show V1, no labels', 'Show V1 with no labels',
    'Show V1 and no labels', 'Show V1 instead of V2', 'Show V1 rather than V2', 'Show V1 minus V2',
    'Hide all tracts but ILF', 'Hide all tracts save ILF', 'Hide all tracts, keep ILF',
    'Hide all save V1', 'Hide all regions but V1', 'Show all tracts but ILF',
    'No labels', 'Labels off', 'Turn labels off', 'Show V1 with labels off', 'Show V1 sans labels',
  ]) {
    assert.equal(resolveViewCommands(bad, { snapshot, catalog, grounding }).ok, false, bad);
  }

  // Side-specific additions preserve existing sides and unlock local overrides
  const leftV1Snap = { ...snapshot, visibility: { entities: ['layer.cortex', 'region.v1'] }, hemispheres: { global: { L: true, R: false }, entities: {} } };
  const addRightV2 = resolveViewCommands('Add right V2', { snapshot: leftV1Snap, catalog, grounding });
  assert.equal(addRightV2.ok, true);
  assert.ok(addRightV2.commands.some((c) => c.type === 'hemispheres.set-global' && c.L === true && c.R === true));
  assert.ok(addRightV2.commands.some((c) => c.type === 'hemispheres.set-entity' && c.entity === 'region.v1' && c.L === true && c.R === false));
  assert.ok(addRightV2.commands.some((c) => c.type === 'hemispheres.set-entity' && c.entity === 'region.v2' && c.L === false && c.R === true));

  const localLeftSnap = { ...snapshot, visibility: { entities: ['layer.cortex', 'region.v1'] }, hemispheres: { global: { L: true, R: true }, entities: { 'region.v1': { L: true, R: false } } } };
  const addRightV1 = resolveViewCommands('Add right V1', { snapshot: localLeftSnap, catalog, grounding });
  assert.equal(addRightV1.ok, true);
  assert.equal(addRightV1.alreadySatisfied, false);
  assert.ok(addRightV1.commands.some((c) => c.type === 'hemispheres.set-entity' && c.entity === 'region.v1' && c.L === true && c.R === true));

  // Turn on labels keeps other structures; Hide the cutaway clears cutaway
  const labels = resolveViewCommands('Turn on labels', { snapshot, catalog, grounding });
  assert.equal(labels.ok, true);
  assert.equal(visOff(labels).length, 0);
  const cutSnap = { ...snapshot, cutaway: { position: 45 } };
  const hideCut = resolveViewCommands('Hide the cutaway', { snapshot: cutSnap, catalog, grounding });
  assert.equal(hideCut.ok, true);
  assert.deepEqual(hideCut.commands, [{ type: 'cutaway.set', position: 0 }]);

  // Working bare-cortex, no cutaway, hide all tracts, and combined hide
  assert.ok(visOn(resolveViewCommands('Isolate cortex', { snapshot, catalog, grounding })).includes('layer.cortex'));
  assert.ok(visOn(resolveViewCommands('Display cortex', { snapshot, catalog, grounding })).includes('layer.cortex'));
  const hideV1Cortex = resolveViewCommands('Hide V1 and cortex', { snapshot, catalog, grounding });
  assert.ok(visOff(hideV1Cortex).includes('region.v1') && visOff(hideV1Cortex).includes('layer.cortex'));
  assert.equal(resolveViewCommands('Hide all tracts', { snapshot, catalog, grounding }).ok, true);
  assert.deepEqual(resolveViewCommands('No cutaway', { snapshot: cutSnap, catalog, grounding }).commands, [{ type: 'cutaway.set', position: 0 }]);
  const hideCutV1 = resolveViewCommands('Hide the cutaway and V1', { snapshot: cutSnap, catalog, grounding });
  assert.ok(hideCutV1.commands.some((c) => c.type === 'cutaway.set' && c.position === 0));
  assert.ok(visOff(hideCutV1).includes('region.v1'));
  const hideAllNoV1 = resolveViewCommands('Hide everything without V1', { snapshot, catalog, grounding });
  assert.equal(hideAllNoV1.ok, true);
  assert.equal(visOff(hideAllNoV1).includes('region.v1'), false);
  const withLabels = { ...snapshot, visibility: { entities: [...snapshot.visibility.entities, 'layer.labels'] } };
  assert.equal(visOff(resolveViewCommands('Turn off labels', { snapshot: withLabels, catalog, grounding })).includes('layer.labels'), true);
  assert.deepEqual(resolveViewCommands('Cutaway off', { snapshot: cutSnap, catalog, grounding }).commands, [{ type: 'cutaway.set', position: 0 }]);
});
