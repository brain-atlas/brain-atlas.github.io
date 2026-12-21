import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import Ajv from 'ajv';

import httpsFormats from '../src/lesson/https-formats.js';
import {
  calloutDirectiveSchema,
  commandSchemas,
  cueDirectiveSchema,
  demoDirectiveSchema,
  entityCatalogSchema,
  fidelityCatalogSchema,
  fibreFilterPresetCatalogSchema,
  lessonMetadataSchema,
  sceneDirectiveSchema,
} from '../src/lesson/schema-definitions.js';
import { compileSchema } from '../src/lesson/schema-validator.js';
import { lessonValidators } from '../src/lesson/schemas.js';

const source = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');

test('lesson runtime validators are CSP-safe without eval, new Function, or Ajv runtime code', async () => {
  const [validatorEngine, runtimeSchemas] = await Promise.all([
    source('src/lesson/schema-validator.js'),
    source('src/lesson/schemas.js'),
  ]);

  assert.equal(Object.keys(lessonValidators).length, 22);
  assert.doesNotMatch(validatorEngine, /\bnew Function\b|\beval\s*\(|\brequire\s*\(|from ['"]ajv/);
  assert.doesNotMatch(runtimeSchemas, /from ['"]ajv['"]|\bnew Ajv\b|generated-validators/);
  assert.equal(typeof lessonValidators.lessonMetadata, 'function');
  assert.equal(typeof lessonValidators.calloutDirective, 'function');
  assert.equal(typeof lessonValidators.cueDirective, 'function');
  assert.equal(typeof lessonValidators.demoDirective, 'function');
  assert.equal(typeof lessonValidators.commandSceneReplace, 'function');
  assert.equal(typeof lessonValidators.commandFibreFilterSet, 'function');
  assert.equal(typeof lessonValidators.commandAnnotationsSet, 'function');
  assert.equal(typeof lessonValidators.commandTurntableSet, 'function');
  assert.equal(typeof lessonValidators.fibreFilterPresetCatalog, 'function');
});

test('schema-validator rejects unsupported JSON Schema keywords at compile time', () => {
  assert.throws(
    () => compileSchema({ type: 'object', patternProperties: { '^a': { type: 'string' } } }),
    /unsupported JSON Schema keyword: patternProperties/,
  );
  assert.throws(
    () => compileSchema({ type: 'string', format: 'unknown-format' }, httpsFormats),
    /unknown JSON Schema format: unknown-format/,
  );
});

test('schema-validator matches Ajv strict validation across all 22 schemas and edge cases', () => {
  const ajv = new Ajv({ allErrors: true, strict: true });
  ajv.addFormat('https-url', httpsFormats['https-url']);
  ajv.addFormat('lesson-asset-path', httpsFormats['lesson-asset-path']);

  const pairs = [
    ['lessonMetadata', lessonMetadataSchema, [
      { title: 'T', schema: 2 },
      { title: 'T', schema: 2, status: 'draft', entryScene: 'intro' },
      { title: 'T', schema: 1 },
      { title: 'T', schema: 99 },
      { title: 'T', schema: 2, extra: true },
      { title: 'T', schema: 2, glossary: { terms: [{ id: 'a', term: '😀'.repeat(80), definition: 'ok' }] } },
      { title: 'T', schema: 2, glossary: { terms: [{ id: 'a', term: '😀'.repeat(81), definition: 'ok' }] } },
      { title: 'T', schema: 2, visuals: [{ id: 'img', type: 'image', src: 'https://example.org/a.png', alt: 'a', caption: 'c', credit: 'cr', source: 'https://example.org', aspectRatio: 0 }] },
      { title: 'T', schema: 2, visuals: [{ id: 'local', type: 'image', asset: 'lessons/face-recognition/hemifield-split-v1.png', alt: 'a', caption: 'c', credit: 'cr' }] },
      { title: 'T', schema: 2, visuals: [{ id: 'bad', type: 'image', asset: '../secret.png', alt: 'a', caption: 'c', credit: 'cr' }] },
      { title: 'T', schema: 2, objectives: [{ id: 'A', text: 'Explain pathways' }] },
      { title: 'T', schema: 2, entityNotes: [{ entity: 'region.lgn', note: 'Thalamic relay.' }] },
      { title: 'T', schema: 2, entityNotes: [{ entity: 'region.lgn', note: '😀'.repeat(600) }] },
      { title: 'T', schema: 2, entityNotes: [{ entity: 'region.lgn', note: '😀'.repeat(601) }] },
      { title: 'T', schema: 2, entityNotes: [{ entity: 'region.lgn', note: '   ' }] },
      { title: 'T', schema: 2, entityNotes: [{ entity: 'region.lgn', note: 'bad\u0007bell' }] },
      { title: 'T', schema: 2, entityNotes: [{ entity: 'region.lgn', note: 'ok', extra: 1 }] },
      { title: 'T', schema: 2, entityNotes: Array.from({ length: 65 }, (_, i) => ({ entity: `region.t${i}`, note: 'ok' })) },
      { title: 'T', schema: 2, autoLabelProse: true },
      { title: 'T', schema: 2, autoLabelProse: 'true' },
    ]],
    ['sceneDirective', sceneDirectiveSchema, [
      { id: 's1', visual: 'atlas', camera: 'overview', show: ['layer.cortex'], controls: { mode: 'guided' }, layout: 'dominant' },
      { id: 's1', visual: 'atlas', camera: { position: [1, 2, 3], target: [0, 0, 0], transition: { kind: 'ease', durationMs: 500 } }, show: ['layer.cortex', 'layer.cortex'], controls: { mode: 'guided' }, layout: 'dominant' },
      { id: 's1', visual: 'atlas', camera: { position: [1, 2, NaN], target: [0, 0, 0] }, show: [], controls: { mode: 'look' }, layout: 'split' },
      { id: 's1', visual: 'atlas', camera: 'overview', show: [], fibreFilter: { preset: null, mode: 'all', setA: [], setB: [] }, controls: { mode: 'explore' }, layout: 'detail', legend: 'auto', turntable: { speedDegPerSec: 6 } },
      { id: 's1', visual: 'atlas', camera: 'overview', show: [], controls: { mode: 'guided' }, layout: 'dominant', entityNotes: [{ entity: 'region.lgn', note: 'Scene note.\nLine two.' }] },
      { id: 's1', visual: 'atlas', camera: 'overview', show: [], controls: { mode: 'guided' }, layout: 'dominant', entityNotes: [{ entity: 'region.lgn', note: '' }] },
      { id: 's1', visual: 'atlas', camera: 'overview', show: [], controls: { mode: 'guided' }, layout: 'dominant', entityNotes: [{ entity: 'region.lgn', note: 'ok', extra: true }] },
      { id: 's1', visual: 'atlas', camera: 'overview', show: [], controls: { mode: 'guided' }, layout: 'dominant', autoLabelProse: true, selection: { emphasized: ['region.lgn:R'], secondary: ['tract.ilf:L'] }, cascade: { cycleMs: 4000, mode: 'once', trigger: 'click', stages: [{ label: 'S1', atMs: 40, targets: ['region.lgn'] }, { label: 'S2', atMs: 120, targets: ['tract.ilf'] }] } },
      { id: 's1', visual: 'atlas', camera: 'overview', show: [], controls: { mode: 'guided' }, layout: 'dominant', cascade: { cycleMs: 4000, mode: 'bogus', stages: [{ label: 'S1', atMs: 40, targets: ['region.lgn'] }, { label: 'S2', atMs: 120, targets: ['tract.ilf'] }] } },
      { id: 's1', visual: 'atlas', camera: 'overview', show: [], controls: { mode: 'guided' }, layout: 'dominant', selection: { secondary: ['region.lgn', 'region.lgn'] } },
      { id: 's1', visual: 'atlas', camera: 'overview', show: [], controls: { mode: 'guided' }, layout: 'dominant', fibreFilter: { preset: null, mode: 'all', setA: [], setB: [], display: 'highlight', contextOpacity: 0.25, combine: 'and', rules: [{ target: null, mode: 'touches-any', setA: ['region.lgn'], setB: [] }, { target: 'layer.swm', mode: 'connects-within', setA: ['region.v1'], setB: [] }] } },
      { id: 's1', visual: 'atlas', camera: 'overview', show: [], controls: { mode: 'guided' }, layout: 'dominant', fibreFilter: { preset: null, mode: 'all', setA: [], setB: [], display: 'ghost' } },
      { id: 's1', visual: 'atlas', camera: 'overview', show: [], controls: { mode: 'guided' }, layout: 'dominant', fibreFilter: { preset: null, mode: 'all', setA: [], setB: [], contextOpacity: 0.51 } },
      { id: 's1', visual: 'atlas', camera: 'overview', show: [], controls: { mode: 'guided' }, layout: 'dominant', fibreFilter: { preset: null, mode: 'all', setA: [], setB: [], combine: 'xor' } },
      { id: 's1', visual: 'atlas', camera: 'overview', show: [], controls: { mode: 'guided' }, layout: 'dominant', fibreFilter: { preset: null, mode: 'all', setA: [], setB: [], rules: Array.from({ length: 13 }, () => ({ mode: 'all', setA: [], setB: [] })) } },
      { id: 's1', visual: 'atlas', camera: 'overview', show: [], controls: { mode: 'guided' }, layout: 'dominant', fibreFilter: { preset: null, mode: 'all', setA: [], setB: [], rules: [{ mode: 'all', setA: [], setB: [], extra: 1 }] } },
      { id: 's1', visual: 'atlas', camera: 'overview', show: [], controls: { mode: 'guided' }, layout: 'dominant', fibreFilter: { preset: null, mode: 'all', setA: [], setB: [], rules: [{ target: 'tract.ilf', setA: [], setB: [] }] } },
      { id: 's1', visual: 'atlas', camera: 'overview', show: [], controls: { mode: 'guided' }, layout: 'dominant', labels: [{ target: 'region.lgn:R', text: 'LGN', anchorMni: [24, -23, -8] }], surfacePatches: [{ id: 'p1', target: 'layer.cortex', centerMni: [0, -80, 10], radiusMm: 15, normalAxis: [0, 1, 0], normalMinDot: 0.1, color: '#aAbBcC', intensity: 0.8 }], streamlineHighlights: [{ id: 'h1', target: 'tract.ilf:R', centerMni: [40, -50, -10], radiusMm: 20, color: '#00ffaa', kind: 'disconnection' }] },
      { id: 's1', visual: 'atlas', camera: 'overview', show: [], controls: { mode: 'guided' }, layout: 'dominant', labels: [{ target: 'region.lgn', anchorMni: [1, 2] }] },
      { id: 's1', visual: 'atlas', camera: 'overview', show: [], controls: { mode: 'guided' }, layout: 'dominant', labels: [{ target: 'region.lgn', anchorMni: [251, 0, 0] }] },
      { id: 's1', visual: 'atlas', camera: 'overview', show: [], controls: { mode: 'guided' }, layout: 'dominant', markers: [{ id: 'm1', kind: 'locus', label: 'L', mni: [0, 0, 0], surface: true }] },
      { id: 's1', visual: 'atlas', camera: 'overview', show: [], controls: { mode: 'guided' }, layout: 'dominant', markers: [{ id: 'm1', kind: 'landmark', label: 'L', mni: [0, 0, 0], surface: true }] },
      { id: 's1', visual: 'atlas', camera: 'overview', show: [], controls: { mode: 'guided' }, layout: 'dominant', surfacePatches: [{ id: 'p1', target: 'layer.cortex', centerMni: [251, 0, 0], radiusMm: 10 }] },
      { id: 's1', visual: 'atlas', camera: 'overview', show: [], controls: { mode: 'guided' }, layout: 'dominant', surfacePatches: [{ id: 'p1', target: 'layer.cortex', centerMni: [0, 0, 0], radiusMm: 10, color: '#12345' }] },
      { id: 's1', visual: 'atlas', camera: 'overview', show: [], controls: { mode: 'guided' }, layout: 'dominant', surfacePatches: [{ id: 'p1', target: 'layer.cortex', centerMni: [0, 0, 0], radiusMm: 1 }] },
      { id: 's1', visual: 'atlas', camera: 'overview', show: [], controls: { mode: 'guided' }, layout: 'dominant', surfacePatches: [{ id: 'p1', target: 'layer.cortex', centerMni: [0, 0, 0], radiusMm: 10, intensity: 0.05 }] },
      { id: 's1', visual: 'atlas', camera: 'overview', show: [], controls: { mode: 'guided' }, layout: 'dominant', surfacePatches: Array.from({ length: 9 }, (_, i) => ({ id: `p${i}`, target: 'layer.cortex', centerMni: [0, 0, 0], radiusMm: 10 })) },
      { id: 's1', visual: 'atlas', camera: 'overview', show: [], controls: { mode: 'guided' }, layout: 'dominant', streamlineHighlights: [{ id: 'h1', target: 'tract.ilf', centerMni: [0, 0, 0], radiusMm: 3 }] },
      { id: 's1', visual: 'atlas', camera: 'overview', show: [], controls: { mode: 'guided' }, layout: 'dominant', streamlineHighlights: [{ id: 'h1', target: 'tract.ilf', centerMni: [0, 0, 0], radiusMm: 10, kind: 'sever' }] },
      { id: 's1', visual: 'atlas', camera: 'overview', show: [], controls: { mode: 'guided' }, layout: 'dominant', streamlineHighlights: Array.from({ length: 7 }, (_, i) => ({ id: `h${i}`, target: 'tract.ilf', centerMni: [0, 0, 0], radiusMm: 10 })) },
    ]],
    ['calloutDirective', calloutDirectiveSchema, [
      { kind: 'predict', title: 'Predict', prompt: 'What happens?' },
      { kind: 'check', title: 'Check', objectives: ['A'], prompt: 'Why?', answer: 'Because.' },
      { kind: 'invalid', title: 'No', prompt: 'Missing valid kind' },
    ]],
    ['cueDirective', cueDirectiveSchema, [
      { id: 'cue-1', label: 'Highlight FG4 R', selection: { selected: null, emphasized: ['region.fg4:R'], subparts: [], strength: 0.8 }, cascade: null },
      { id: 'cue-2', label: 'Crossed axons', selection: { subparts: ['anterior.crossing'] }, markers: [{ id: 'm1', kind: 'sulcus', label: 'MFS', pointsMni: [[38, -68, -14], [38, -42, -19]] }], cascade: { cycleMs: 4000, stages: [{ label: 'S1', atMs: 60, targets: ['region.v1:R'] }, { label: 'S2', atMs: 170, targets: ['region.fg4:R'] }] } },
      { id: 'cue-3', label: 'Optics and retina', selection: { subparts: ['anterior.optics', 'anterior.retina'] }, cascade: null },
      { id: 'cue-bad', label: 'Bad turntable', turntable: { speedDegPerSec: 99 } },
      { id: 'cue-steps', label: 'Storyboard', trigger: 'click', group: 'tour', steps: [{ id: 's1', label: 'Step one', selection: { secondary: ['region.lgn:L'] } }, { id: 's2', label: 'Step two', caption: 'Done', cascade: { cycleMs: 2500, mode: 'manual', trigger: 'scroll', stages: [{ label: 'A', atMs: 10, targets: ['region.lgn'] }, { label: 'B', atMs: 50, targets: ['tract.ilf'] }] } }] },
      { id: 'cue-one-step', label: 'Too few steps', steps: [{ id: 'only', label: 'Only' }] },
      { id: 'cue-bad-trigger', label: 'Bad trigger', trigger: 'hover' },
      { id: 'cue-overlays', label: 'Overlays', surfacePatches: [{ id: 'p1', target: 'layer.cortex', centerMni: [0, -80, 0], radiusMm: 12 }], streamlineHighlights: [{ id: 'h1', target: 'pathway.optic-radiation', centerMni: [20, -60, 0], radiusMm: 15, kind: 'highlight' }], steps: [{ id: 's1', label: 'Step 1', surfacePatches: [] }, { id: 's2', label: 'Step 2', streamlineHighlights: [{ id: 'h2', target: 'tract.ilf', centerMni: [30, -40, -10], radiusMm: 12 }] }] },
      { id: 'cue-bad-overlay', label: 'Bad overlay', surfacePatches: [{ id: 'p1', target: 'layer.cortex', centerMni: [0, 0, 0], radiusMm: 10, color: '#bad' }] },
      { id: 'cue-bad-step-overlay', label: 'Bad step overlay', steps: [{ id: 's1', label: 'Step 1', streamlineHighlights: [{ id: 'h1', target: 'tract.ilf', centerMni: [0, 0, 0], radiusMm: 51 }] }, { id: 's2', label: 'Step 2' }] },
    ]],
    ['demoDirective', demoDirectiveSchema, [
      { kind: 'image-flip', title: 'Inversion test', visual: 'portrait-a', caption: 'Inversion caption', cueUpright: 'cue-up', cueInverted: 'cue-inv' },
      { kind: 'composite-face', title: 'Composite test', topVisual: 'top-a', bottomVisual: 'bottom-b', caption: 'Composite caption' },
      { kind: 'receptive-field', title: 'Center-surround test', caption: 'Spot vs edge contrast.', defaultCellType: 'on-center' },
      { kind: 'visual-field-lesion', title: 'Clinical lesion test', caption: 'Trace visual field defects.', sites: [{ id: 'optic-nerve', label: 'Optic nerve', syndrome: 'Ipsilateral monocular blindness', leftEyeLoss: 'none', rightEyeLoss: 'full', cue: 'cue-nerve', summary: 'Interrupts one nerve before the chiasm.' }] },
      { kind: 'receptive-field', title: 'Bad cellType', caption: 'Invalid cell type.', defaultCellType: 'bipolar' },
      { kind: 'visual-field-lesion', title: 'Empty sites', caption: 'Missing sites.', sites: [] },
      { kind: 'image-flip', title: 'Missing visual', caption: 'No visual field' },
      { kind: 'methods-explorer', title: 'Methods map', caption: 'Spatial vs temporal trade-offs.', defaultMethod: 'meg', highlightUniversalBrain: true },
      { kind: 'methods-explorer', title: 'Bad method', caption: 'Invalid method.', defaultMethod: 'pet' },
      { kind: 'cortical-column', title: 'V1 column', caption: 'Laminar M/P/K routing.', defaultChannel: 'magnocellular', defaultLayer: 'L4Ca', cueMagnocellular: 'cue-m', cueParvocellular: 'cue-p', cueKoniocellular: 'cue-k' },
      { kind: 'cortical-column', title: 'Bad layer', caption: 'Invalid layer.', defaultLayer: 'L9' },
      { kind: 'eye-optics-8ch', title: '8-channel tracer', caption: 'Optical inversion and crossing.', defaultEye: 'left', defaultQuadrant: 'UL', cueLeftHemifield: 'cue-lh', cueRightHemifield: 'cue-rh', cueMeyersLoop: 'cue-ml' },
      { kind: 'eye-optics-8ch', title: 'Bad quadrant', caption: 'Invalid quad.', defaultQuadrant: 'CC' },
      { kind: 'retinotopic-v1-warp', title: 'V1 warp', caption: 'Foveal magnification.', visual: 'scene-grid', defaultFixationX: -0.25, defaultFixationY: 0.5, cueLeftHemifield: 'cue-lh', cueRightHemifield: 'cue-rh' },
      { kind: 'retinotopic-v1-warp', title: 'Fixation OOB', caption: 'Bad fixation.', defaultFixationX: 1.5 },
      { kind: 'gabor-filter', title: 'Gabor filter', caption: 'Spatial frequency bands.', visual: 'face-img', defaultBand: 'hsf', defaultOrientationDeg: 45, cueLsf: 'cue-lsf', cueHsf: 'cue-hsf' },
      { kind: 'gabor-filter', title: 'Bad angle', caption: 'Invalid orientation.', defaultOrientationDeg: 30 },
    ]],
    ['entityCatalog', entityCatalogSchema, [
      { schemaVersion: 1, cameraPresets: { overview: { position: [0, 0, 1], target: [0, 0, 0] } }, inspectables: [], entities: [] },
      { schemaVersion: 1, cameraPresets: {}, inspectables: [], entities: [] },
    ]],
    ['fidelityCatalog', fidelityCatalogSchema, [
      { schemaVersion: 1, records: [] },
      { schemaVersion: 2, records: [] },
    ]],
    ['fibreFilterPresetCatalog', fibreFilterPresetCatalogSchema, [
      { schemaVersion: 1, specialSelectors: [], presets: [] },
      { schemaVersion: 1, specialSelectors: [], presets: [{ id: 'p', label: 'P', description: 'D', hemispherePolicy: 'wrong', query: { mode: 'all', setA: [], setB: [] } }] },
    ]],
    ['commandFibreFilterSet', commandSchemas['fibre-filter.set'], [
      { type: 'fibre-filter.set', preset: null, mode: 'touches-any', setA: ['region.lgn'], setB: [] },
      { type: 'fibre-filter.set', preset: null, mode: 'all', setA: [], setB: [], display: 'highlight', contextOpacity: 0.3, combine: 'or', rules: [{ target: 'tract.ilf', mode: 'connects-between', setA: ['region.lgn'], setB: ['region.v1'] }] },
      { type: 'fibre-filter.set', preset: null, mode: 'all', setA: [], setB: [], display: 'bad' },
      { type: 'fibre-filter.set', preset: null, mode: 'all', setA: [], setB: [], contextOpacity: 0.9 },
      { type: 'fibre-filter.set', preset: null, mode: 'all', setA: [], setB: [], rules: [{ target: null, mode: 'all', setA: [], setB: [], unknown: true }] },
    ]],
    ['commandPlaybackSet', commandSchemas['playback.set'], [
      { type: 'playback.set', playing: true, speed: 70, settled: false },
      { type: 'playback.set', playing: true, speed: 5, settled: false },
      { type: 'playback.set', playing: true, speed: 70, settled: false, extra: 1 },
    ]],
    ['commandAnnotationsSet', commandSchemas['annotations.set'], [
      { type: 'annotations.set', labels: ['region.fg4:R'], markers: [] },
      { type: 'annotations.set', labels: [], markers: [{ id: 'l1', kind: 'lesion', label: 'Lesion', mni: [40, -50, -18] }] },
      { type: 'annotations.set', extra: true },
    ]],
    ['commandTurntableSet', commandSchemas['turntable.set'], [
      { type: 'turntable.set', speedDegPerSec: 6 },
      { type: 'turntable.set', speedDegPerSec: -20 },
      { type: 'turntable.set', speedDegPerSec: 25 },
    ]],
  ];

  for (const [name, schema, samples] of pairs) {
    const ajvValidate = ajv.compile(schema);
    const runtimeValidate = lessonValidators[name];
    for (const sample of samples) {
      assert.equal(
        runtimeValidate(sample),
        ajvValidate(sample),
        `parity mismatch for ${name} on ${JSON.stringify(sample)}`,
      );
    }
  }
});
