import assert from 'node:assert/strict';
import test from 'node:test';

import {
  LESSON_SCHEMA_VERSION,
  validateCalloutDirective,
  validateCueDirective,
  validateDemoDirective,
  validateLessonMetadata,
  validateSceneDirective,
} from '../src/lesson/schemas.js';
import { createDiagnostic } from '../src/lesson/diagnostics.js';

const validMetadata = {
  title: 'How visual fields cross',
  schema: 2,
  status: 'draft',
  visuals: [{
    id: 'retinotopy-diagram',
    type: 'image',
    src: 'https://example.org/retinotopy.png',
    alt: 'Nasal and temporal retinal fields',
    caption: 'Visual-field projection before the chiasm',
    credit: 'Example Author',
    source: 'https://example.org/source',
  }],
};

const validScene = {
  id: 'chiasm',
  visual: 'atlas',
  camera: 'lateral',
  show: ['pathway.anterior', 'region.lgn'],
  controls: { mode: 'look' },
  layout: 'dominant',
};

test('schema version and structured diagnostic records are stable plain data', () => {
  assert.equal(LESSON_SCHEMA_VERSION, 2);
  assert.deepEqual(
    createDiagnostic('lesson.test', 'Example message', {
      line: 4,
      column: 7,
      path: '/visuals/0/src',
    }),
    {
      code: 'lesson.test',
      message: 'Example message',
      line: 4,
      column: 7,
      path: '/visuals/0/src',
    },
  );
});

test('valid lesson metadata and explicit scene directives pass strict schemas', () => {
  assert.deepEqual(validateLessonMetadata(validMetadata), []);
  assert.deepEqual(validateSceneDirective(validScene), []);
});

test('unknown lesson schema versions, lifecycle statuses, and fields are rejected', () => {
  const versionErrors = validateLessonMetadata({ ...validMetadata, schema: 99 });
  assert.equal(versionErrors[0].code, 'lesson.schema.const');
  assert.equal(versionErrors[0].path, '/schema');

  const statusErrors = validateLessonMetadata({ ...validMetadata, status: 'reviewed' });
  assert.equal(statusErrors[0].code, 'lesson.schema.const');
  assert.equal(statusErrors[0].path, '/status');

  const fieldErrors = validateSceneDirective({ ...validScene, onEnter: 'run-code' });
  assert.equal(fieldErrors[0].code, 'scene.schema.additionalProperties');
  assert.equal(fieldErrors[0].path, '/onEnter');
});

test('schema v2 supports callout, cue, local asset visual, objectives, turntable, and marker directives', () => {
  assert.deepEqual(validateLessonMetadata({
    ...validMetadata,
    objectives: [{ id: 'A', text: 'Explain retinotopic midline crossing.' }],
    visuals: [{
      id: 'local-split',
      type: 'image',
      asset: 'lessons/face-recognition/hemifield-split-v1.png',
      alt: 'Split face diagram',
      caption: 'Split face caption',
      credit: 'Brain Atlas contributors',
    }],
  }), []);
  assert.deepEqual(validateCalloutDirective({
    kind: 'predict',
    title: 'Predict before viewing',
    objectives: ['A'],
    prompt: 'What crosses at the optic chiasm?',
    answer: 'Nasal retinal axons cross.',
  }), []);
  assert.deepEqual(validateCueDirective({
    id: 'focus-crossed',
    label: 'Highlight crossed nasal axons',
    caption: 'Crossed fibers carry the temporal hemifield.',
    legend: ['pathway.anterior', 'region.lgn'],
    selection: {
      selected: null,
      emphasized: ['region.lgn:R'],
      subparts: ['anterior.crossing', 'anterior.left-hemifield'],
      strength: 0.8,
    },
    turntable: { speedDegPerSec: 6 },
    markers: [
      { id: 'mfs-1', kind: 'sulcus', label: 'Mid-fusiform sulcus', pointsMni: [[38, -68, -14], [38, -42, -19]] },
      { id: 'lesion-1', kind: 'lesion', label: 'Ventral lesion', mni: [40, -52, -18], radiusMm: 10 },
    ],
  }), []);
});

test('supplementary visuals require complete metadata and valid credential-free HTTPS sources', () => {
  const diagnostics = validateLessonMetadata({
    ...validMetadata,
    visuals: [{
      id: 'unsafe',
      type: 'image',
      src: 'javascript:alert(1)',
      alt: '',
      caption: 'Unsafe image',
      credit: 'Unknown',
      source: 'http://example.org/source',
    }],
  });

  const paths = new Set(diagnostics.map(({ path }) => path));
  assert.deepEqual(
    ['/visuals/0', '/visuals/0/alt', '/visuals/0/source', '/visuals/0/src'].filter((p) => !paths.has(p)),
    [],
  );
  assert.equal(diagnostics.some(({ code }) => code === 'lesson.schema.oneOf'), true);

  for (const src of ['https://', 'https://user:secret@example.org/image.png']) {
    const invalidUrl = validateLessonMetadata({
      ...validMetadata,
      visuals: [{ ...validMetadata.visuals[0], src }],
    });
    assert.equal(invalidUrl.some(({ path }) => path === '/visuals/0/src'), true);
  }
});

test('schema diagnostics use a supplied field locator', () => {
  const diagnostics = validateSceneDirective(
    { ...validScene, layout: 'invented' },
    {
      origin: { line: 10, column: 1 },
      locate(path) {
        return path === '/layout' ? { line: 16, column: 9 } : null;
      },
    },
  );

  assert.deepEqual(diagnostics[0], {
    code: 'scene.schema.enum',
    message: 'must be equal to one of the allowed values',
    line: 16,
    column: 9,
    path: '/layout',
  });
});

test('schema v2 accepts bounded entityNotes on metadata and scenes and rejects invalid shapes', () => {
  const notes = [{ entity: 'region.lgn', note: 'Acts as a thalamic relay in this scene.' }];
  assert.deepEqual(validateLessonMetadata({ ...validMetadata, entityNotes: notes }), []);
  assert.deepEqual(validateSceneDirective({ ...validScene, entityNotes: notes }), []);

  const invalidCases = [
    [{ entity: 'region.lgn', note: '   ' }],
    [{ entity: 'region.lgn', note: 'x'.repeat(601) }],
    [{ entity: 'region.lgn', note: 'bad\u0000text' }],
    [{ entity: 'Invalid Id', note: 'ok' }],
    [{ entity: 'region.lgn' }],
    [{ note: 'ok' }],
    [{ entity: 'region.lgn', note: 'ok', extra: true }],
    Array.from({ length: 65 }, (_, i) => ({ entity: `region.t${i}`, note: 'ok' })),
  ];
  for (const entityNotes of invalidCases) {
    assert.ok(validateLessonMetadata({ ...validMetadata, entityNotes }).length > 0, JSON.stringify(entityNotes));
    assert.ok(validateSceneDirective({ ...validScene, entityNotes }).length > 0, JSON.stringify(entityNotes));
  }
  assert.deepEqual(
    validateLessonMetadata({
      ...validMetadata,
      entityNotes: [{ entity: 'region.lgn', note: '😀'.repeat(600) }],
    }),
    [],
  );
});

test('schema v2 supports autoLabelProse, selection.secondary, cascade mode/trigger, and storyboarded cue steps', () => {
  assert.deepEqual(validateLessonMetadata({ ...validMetadata, autoLabelProse: true }), []);
  assert.equal(validateLessonMetadata({ ...validMetadata, autoLabelProse: 'yes' }).length > 0, true);

  assert.deepEqual(validateSceneDirective({
    ...validScene,
    autoLabelProse: false,
    selection: { emphasized: ['region.lgn:R'], secondary: ['tract.ilf:L'] },
    cascade: {
      cycleMs: 4000,
      mode: 'once',
      trigger: 'click',
      stages: [
        { label: 'S1', atMs: 60, targets: ['region.lgn:R'] },
        { label: 'S2', atMs: 170, targets: ['tract.ilf:L'] },
      ],
    },
  }), []);
  assert.equal(validateSceneDirective({
    ...validScene,
    cascade: {
      cycleMs: 4000,
      mode: 'invalid-mode',
      stages: [
        { label: 'S1', atMs: 60, targets: ['region.lgn'] },
        { label: 'S2', atMs: 170, targets: ['tract.ilf'] },
      ],
    },
  }).length > 0, true);
  assert.equal(validateSceneDirective({
    ...validScene,
    selection: { secondary: ['region.lgn', 'region.lgn'] },
  }).length > 0, true);

  assert.deepEqual(validateCueDirective({
    id: 'storyboard',
    label: 'Two-step storyboard',
    trigger: 'both',
    group: 'anterior-tour',
    steps: [
      { id: 'step-a', label: 'Optic nerve', selection: { emphasized: ['region.lgn:L'], secondary: ['region.lgn:R'] } },
      { id: 'step-b', label: 'Chiasm crossing', caption: 'Crossing fibers.', legend: 'auto', turntable: { speedDegPerSec: 0 } },
    ],
  }), []);

  // Reject fewer than 2 steps, more than 8 steps, invalid trigger, unknown step key, or oversized step label
  assert.equal(validateCueDirective({
    id: 'too-few',
    label: 'One step',
    steps: [{ id: 'only', label: 'Only' }],
  }).length > 0, true);
  assert.equal(validateCueDirective({
    id: 'too-many',
    label: 'Nine steps',
    steps: Array.from({ length: 9 }, (_, i) => ({ id: `step-${i}`, label: `Step ${i}` })),
  }).length > 0, true);
  assert.equal(validateCueDirective({
    id: 'bad-trigger',
    label: 'Bad trigger',
    trigger: 'hover',
  }).length > 0, true);
  assert.equal(validateCueDirective({
    id: 'bad-step-key',
    label: 'Bad step key',
    steps: [
      { id: 'a', label: 'A', unknown: true },
      { id: 'b', label: 'B' },
    ],
  }).length > 0, true);
  assert.equal(validateCueDirective({
    id: 'long-step-label',
    label: 'Long step label',
    steps: [
      { id: 'a', label: 'x'.repeat(97) },
      { id: 'b', label: 'B' },
    ],
  }).length > 0, true);
});

test('schema v2 fibreFilter accepts legacy 4-key and v5 dual-tier/compound rule shapes', () => {
  assert.deepEqual(validateSceneDirective({
    ...validScene,
    fibreFilter: { preset: null, mode: 'touches-any', setA: ['region.lgn'], setB: [] },
  }), []);
  assert.deepEqual(validateSceneDirective({
    ...validScene,
    fibreFilter: {
      preset: null,
      mode: 'all',
      setA: [],
      setB: [],
      display: 'highlight',
      contextOpacity: 0.25,
      combine: 'and',
      rules: [
        { target: null, mode: 'touches-any', setA: ['region.lgn'], setB: [] },
        { target: 'layer.swm', mode: 'connects-within', setA: ['region.v1'], setB: [] },
        { mode: 'connects-between', setA: ['region.lgn'], setB: ['region.v1'] },
      ],
    },
  }), []);

  for (const fibreFilter of [
    { preset: null, mode: 'all', setA: [], setB: [], display: 'invalid' },
    { preset: null, mode: 'all', setA: [], setB: [], contextOpacity: 0.6 },
    { preset: null, mode: 'all', setA: [], setB: [], contextOpacity: -0.1 },
    { preset: null, mode: 'all', setA: [], setB: [], combine: 'xor' },
    { preset: null, mode: 'all', setA: [], setB: [], rules: Array.from({ length: 13 }, () => ({ mode: 'all', setA: [], setB: [] })) },
    { preset: null, mode: 'all', setA: [], setB: [], rules: [{ mode: 'all', setA: [], setB: [], extra: true }] },
    { preset: null, mode: 'all', setA: [], setB: [], rules: [{ target: null, setA: [], setB: [] }] },
  ]) {
    assert.ok(validateSceneDirective({ ...validScene, fibreFilter }).length > 0, JSON.stringify(fibreFilter));
  }
});

test('schema v2 supports labels[].anchorMni, surfacePatches, and streamlineHighlights on scenes, cues, and steps', () => {
  const validPatch = {
    id: 'patch-v1',
    target: 'layer.cortex',
    centerMni: [12, -84, 4],
    radiusMm: 12,
    normalAxis: [0, -1, 0],
    normalMinDot: 0.2,
    color: '#ffAA00',
    intensity: 0.9,
  };
  const validHighlight = {
    id: 'hl-ilf',
    target: 'tract.ilf:R',
    centerMni: [40, -52, -16],
    radiusMm: 18,
    color: '#00ccff',
    kind: 'disconnection',
  };

  assert.deepEqual(validateSceneDirective({
    ...validScene,
    labels: [{ target: 'region.lgn:R', text: 'Right LGN', anchorMni: [24, -23, -8] }],
    markers: [
      { id: 'loc-1', kind: 'locus', label: 'Opt-in locus', mni: [53, -46, 8], radiusMm: 9, surface: true },
      { id: 'les-1', kind: 'lesion', label: 'Deep lesion', mni: [25, -3, -24], radiusMm: 7, surface: false },
      { id: 'lm-1', kind: 'landmark', label: 'Landmark', mni: [0, 2, -12], radiusMm: 5 },
    ],
    surfacePatches: [{ id: 'p-min', target: 'region.lgn:L', centerMni: [-24, -23, -8], radiusMm: 2 }, validPatch],
    streamlineHighlights: [{ id: 'h-min', target: 'pathway.optic-radiation', centerMni: [20, -60, 0], radiusMm: 4 }, validHighlight],
  }), []);

  // Reject surface on landmark or sulcus, or non-boolean surface on locus/lesion
  for (const markers of [
    [{ id: 'lm-bad', kind: 'landmark', label: 'Landmark', mni: [0, 2, -12], surface: true }],
    [{ id: 'sul-bad', kind: 'sulcus', label: 'Sulcus', pointsMni: [[0, 0, 0], [1, 1, 1]], surface: true }],
    [{ id: 'loc-bad', kind: 'locus', label: 'Locus', mni: [0, 0, 0], surface: 'yes' }],
  ]) {
    assert.ok(validateSceneDirective({ ...validScene, markers }).length > 0, JSON.stringify(markers));
  }

  assert.deepEqual(validateCueDirective({
    id: 'overlay-cue',
    label: 'Overlay cue',
    labels: [{ target: 'region.lgn', anchorMni: [0, 0, 0] }],
    surfacePatches: [validPatch],
    streamlineHighlights: [validHighlight],
    steps: [
      { id: 's-a', label: 'Step A', surfacePatches: [], streamlineHighlights: [] },
      { id: 's-b', label: 'Step B', surfacePatches: [validPatch], streamlineHighlights: [validHighlight] },
    ],
  }), []);

  // Reject invalid or out-of-bounds anchorMni ([-250, 250])
  for (const anchorMni of [[1, 2], [1, 2, 3, 4], [1, 'x', 3], [1, NaN, 3], [251, 0, 0], [0, -251, 0], [1e300, 0, 0]]) {
    assert.ok(
      validateSceneDirective({ ...validScene, labels: [{ target: 'region.lgn', anchorMni }] }).length > 0,
      JSON.stringify(anchorMni),
    );
  }

  // Reject out-of-bounds marker mni and pointsMni ([-250, 250])
  for (const markers of [
    [{ id: 'loc-oob', kind: 'locus', label: 'OOB locus', mni: [300, 0, 0] }],
    [{ id: 'lm-oob', kind: 'landmark', label: 'OOB landmark', mni: [0, -251, 0] }],
    [{ id: 'sul-oob', kind: 'sulcus', label: 'OOB sulcus', pointsMni: [[0, 0, 0], [0, 0, 251]] }],
  ]) {
    assert.ok(
      validateSceneDirective({ ...validScene, markers }).length > 0,
      JSON.stringify(markers),
    );
  }

  // Reject invalid surfacePatches
  for (const surfacePatches of [
    [{ ...validPatch, centerMni: [251, 0, 0] }],
    [{ ...validPatch, centerMni: [1e300, 0, 0] }],
    [{ ...validPatch, radiusMm: 1.9 }],
    [{ ...validPatch, radiusMm: 40.1 }],
    [{ ...validPatch, normalMinDot: -1.1 }],
    [{ ...validPatch, normalMinDot: 1.1 }],
    [{ ...validPatch, intensity: 0.05 }],
    [{ ...validPatch, intensity: 1.05 }],
    [{ ...validPatch, color: '#fff' }],
    [{ ...validPatch, color: 'ffaa00' }],
    [{ ...validPatch, color: '#12345g' }],
    [{ ...validPatch, extra: true }],
    [{ id: 'missing-radius', target: 'layer.cortex', centerMni: [0, 0, 0] }],
    Array.from({ length: 9 }, (_, i) => ({ id: `p-${i}`, target: 'layer.cortex', centerMni: [0, 0, 0], radiusMm: 10 })),
  ]) {
    assert.ok(validateSceneDirective({ ...validScene, surfacePatches }).length > 0, JSON.stringify(surfacePatches));
  }

  // Reject invalid streamlineHighlights
  for (const streamlineHighlights of [
    [{ ...validHighlight, radiusMm: 3.9 }],
    [{ ...validHighlight, radiusMm: 50.1 }],
    [{ ...validHighlight, color: '#00f' }],
    [{ ...validHighlight, color: '#zzzzzz' }],
    [{ ...validHighlight, kind: 'cut' }],
    [{ ...validHighlight, extra: true }],
    [{ id: 'missing-center', target: 'tract.ilf', radiusMm: 10 }],
    Array.from({ length: 7 }, (_, i) => ({ id: `h-${i}`, target: 'tract.ilf', centerMni: [0, 0, 0], radiusMm: 10 })),
  ]) {
    assert.ok(validateSceneDirective({ ...validScene, streamlineHighlights }).length > 0, JSON.stringify(streamlineHighlights));
  }
});

test('schema v2 supports all 5 new M5 demoDirective kinds and rejects invalid fields or values', () => {
  const validDemos = [
    {
      kind: 'methods-explorer',
      title: 'Methods map',
      caption: 'Compare spatial and temporal resolution.',
      prompt: 'Toggle Universal Brain alignment.',
      defaultMethod: 'fmri',
    },
    {
      kind: 'methods-explorer',
      title: 'fNIRS mode',
      caption: 'Supports fNIRS as defaultMethod.',
      defaultMethod: 'fnirs',
      highlightUniversalBrain: true,
    },
    {
      kind: 'cortical-column',
      title: 'V1 cortical column',
      caption: 'Trace M, P, and K laminar routing.',
      defaultChannel: 'parvocellular',
      defaultLayer: 'L4Cb',
      cueMagnocellular: 'cue-m',
      cueParvocellular: 'cue-p',
      cueKoniocellular: 'cue-k',
    },
    {
      kind: 'eye-optics-8ch',
      title: '8-channel eye optics',
      caption: 'Trace simultaneous inversion and hemidecussation.',
      defaultEye: 'both',
      defaultQuadrant: 'LR',
      cueLeftHemifield: 'cue-lh',
      cueRightHemifield: 'cue-rh',
      cueMeyersLoop: 'cue-ml',
    },
    {
      kind: 'retinotopic-v1-warp',
      title: 'Retinotopic V1 warp',
      caption: 'Explore foveal magnification across fixation.',
      visual: 'retino-grid',
      defaultFixationX: -0.5,
      defaultFixationY: 0.25,
      cueLeftHemifield: 'cue-lh',
      cueRightHemifield: 'cue-rh',
    },
    {
      kind: 'gabor-filter',
      title: 'Gabor spatial-frequency filter',
      caption: 'Compare LSF, MSF, and HSF oriented responses.',
      visual: 'face-template',
      defaultBand: 'msf',
      defaultOrientationDeg: 135,
      cueLsf: 'cue-lsf',
      cueHsf: 'cue-hsf',
    },
  ];
  for (const demo of validDemos) {
    assert.deepEqual(validateDemoDirective(demo), [], JSON.stringify(demo));
  }

  const invalidDemos = [
    { kind: 'methods-explorer', title: 'Bad', caption: 'C', defaultMethod: 'optogenetics' },
    { kind: 'methods-explorer', title: 'Bad', caption: 'C', highlightUniversalBrain: 'yes' },
    { kind: 'methods-explorer', title: 'Bad', caption: 'C', extra: true },
    { kind: 'cortical-column', title: 'Bad', caption: 'C', defaultChannel: 'gamma' },
    { kind: 'cortical-column', title: 'Bad', caption: 'C', defaultLayer: 'L4D' },
    { kind: 'eye-optics-8ch', title: 'Bad', caption: 'C', defaultEye: 'middle' },
    { kind: 'eye-optics-8ch', title: 'Bad', caption: 'C', defaultQuadrant: 'ML' },
    { kind: 'retinotopic-v1-warp', title: 'Bad', caption: 'C', defaultFixationX: 1.01 },
    { kind: 'retinotopic-v1-warp', title: 'Bad', caption: 'C', defaultFixationY: -1.1 },
    { kind: 'gabor-filter', title: 'Bad', caption: 'C', defaultBand: 'uhf' },
    { kind: 'gabor-filter', title: 'Bad', caption: 'C', defaultOrientationDeg: 60 },
  ];
  for (const demo of invalidDemos) {
    assert.ok(validateDemoDirective(demo).length > 0, JSON.stringify(demo));
  }
});
