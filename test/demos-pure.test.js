import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import test from 'node:test';

import {
  CENTER_RADIUS,
  CORTICAL_CHANNELS,
  CORTICAL_LAYERS,
  DEMO_PALETTE,
  GABOR_BANDS,
  GABOR_ORIENTATIONS,
  METHODS_AXES,
  NEURO_METHODS,
  OPTICS_EYES,
  OPTICS_QUADRANTS,
  SURROUND_RADIUS,
  buildProceduralFaceLuminance,
  evaluateCorticalColumn,
  evaluateGaborFilter,
  evaluateMethodsExplorer,
  evaluateReceptiveField,
  evaluateRetinotopicV1Warp,
  projectRetinotopicV1Point,
  traceEyeOptics8Channels,
} from '../src/ui/demos/index.js';

test('demo barrel exports palette and receptive-field helpers as frozen pure data', () => {
  assert.equal(Object.isFrozen(DEMO_PALETTE), true);
  assert.equal(DEMO_PALETTE.bgDeep, '#050a10');
  assert.equal(DEMO_PALETTE.cyan, '#43dccb');
  assert.equal(CENTER_RADIUS, 0.38);
  assert.equal(SURROUND_RADIUS, 0.92);
  assert.equal(typeof evaluateReceptiveField, 'function');
});

test('src/ui/demos and src/lesson remain strictly zero-DOM and zero-Three.js', async () => {
  const dirs = ['../src/ui/demos', '../src/lesson'];
  const forbidden = /\bwindow\s*\.|\bdocument\s*\.\s*(?:createElement|createElementNS|getElementById|querySelector|querySelectorAll|body|head|documentElement|addEventListener)|\btypeof\s+(?:document|window)\b|\b(?:HTMLElement|SVGElement|CanvasRenderingContext2D)\b|from ['"]three['"]/;
  for (const relDir of dirs) {
    const dirUrl = new URL(`${relDir}/`, import.meta.url);
    const entries = await readdir(dirUrl);
    for (const name of entries) {
      if (!name.endsWith('.js')) continue;
      const content = await readFile(new URL(name, dirUrl), 'utf8');
      assert.doesNotMatch(content, forbidden, `forbidden DOM/Three.js reference in ${relDir}/${name}`);
    }
  }
});

test('methods-explorer encodes 9 modalities, exact 5 universal-brain modalities, and normalized axes', () => {
  assert.equal(Object.isFrozen(METHODS_AXES), true);
  assert.equal(METHODS_AXES.spatial.minLog10, -3);
  assert.equal(METHODS_AXES.spatial.maxLog10, 2.5);
  assert.equal(METHODS_AXES.temporal.minLog10, -0.5);
  assert.equal(METHODS_AXES.temporal.maxLog10, 9.5);
  assert.equal(NEURO_METHODS.length, 9);

  const universalIds = NEURO_METHODS.filter((m) => m.universalBrain).map((m) => m.id).sort();
  assert.deepEqual(universalIds, ['ecog', 'eeg', 'fmri', 'fnirs', 'meg']);
  assert.equal(NEURO_METHODS.find((m) => m.id === 'single-unit').universalBrain, false);
  const fnirs = NEURO_METHODS.find((m) => m.id === 'fnirs');
  assert.equal(fnirs.color, DEMO_PALETTE.emerald);
  assert.match(fnirs.temporalLabel, /hemodynamic lag/i);

  const state = evaluateMethodsExplorer({ selectedMethod: 'meg', highlightUniversalBrain: true });
  assert.equal(Object.isFrozen(state), true);
  assert.equal(Object.isFrozen(state.items), true);
  assert.equal(state.universalBrainCount, 5);
  assert.equal(state.selected.id, 'meg');
  assert.equal(state.selected.isSelected, true);
  for (const item of state.items) {
    assert.ok(item.xNorm >= 0 && item.xNorm <= 1);
    assert.ok(item.yNorm >= 0 && item.yNorm <= 1);
    assert.equal(item.dimmed, !item.universalBrain);
  }

  assert.throws(() => evaluateMethodsExplorer({ selectedMethod: 'pet' }), RangeError);
});

test('cortical-column models laminar M/P/K routing, L5 subcortical outputs, and L6 LGN feedback', () => {
  assert.deepEqual(CORTICAL_LAYERS.map((l) => l.id), ['L1', 'L2-3', 'L4A', 'L4B', 'L4Ca', 'L4Cb', 'L5', 'L6']);
  assert.deepEqual(Object.keys(CORTICAL_CHANNELS), ['all', 'magnocellular', 'parvocellular', 'koniocellular']);

  const magno = evaluateCorticalColumn({ channel: 'magnocellular', selectedLayer: 'L4B' });
  assert.equal(Object.isFrozen(magno), true);
  assert.deepEqual(magno.layers.filter((l) => l.isHighlighted).map((l) => l.id), ['L4B', 'L4Ca']);
  assert.equal(magno.activeLayer.id, 'L4B');
  assert.match(magno.activeLayer.outputs, /MT/i);

  const parvo = evaluateCorticalColumn({ channel: 'parvocellular', selectedLayer: 'L4Cb' });
  assert.deepEqual(parvo.layers.filter((l) => l.isHighlighted).map((l) => l.id), ['L2-3', 'L4A', 'L4Cb']);
  assert.match(parvo.channelInfo.pathwaySummary, /interblobs/i);

  const konio = evaluateCorticalColumn({ channel: 'koniocellular', selectedLayer: 'L2-3' });
  assert.equal(konio.layers.find((l) => l.id === 'L2-3').isHighlighted, true);
  assert.match(konio.channelInfo.pathwaySummary, /blobs/i);

  const l5 = evaluateCorticalColumn({ channel: 'all', selectedLayer: 'L5' });
  assert.match(l5.activeLayer.outputs, /SC|superior colliculus/i);
  assert.match(l5.activeLayer.outputs, /pulvinar/i);

  const l6 = evaluateCorticalColumn({ channel: 'all', selectedLayer: 'L6' });
  assert.match(l6.activeLayer.outputs, /LGN/i);
  assert.match(l6.columnOrganization, /ocular-dominance/i);
  assert.match(l6.columnOrganization, /orientation/i);
  assert.match(magno.channelInfo.pathwaySummary, /intermix/i);

  assert.throws(() => evaluateCorticalColumn({ channel: 'alpha' }), RangeError);
  assert.throws(() => evaluateCorticalColumn({ selectedLayer: 'L9' }), RangeError);
});

test('eye-optics-8ch traces all 8 channels with accurate crossing, LGN layers, and calcarine inversion', () => {
  assert.deepEqual(OPTICS_EYES, ['both', 'left', 'right']);
  assert.deepEqual(OPTICS_QUADRANTS, ['UL', 'UR', 'LL', 'LR']);

  const allBothUL = traceEyeOptics8Channels({ eye: 'both', quadrant: 'UL' });
  assert.equal(Object.isFrozen(allBothUL), true);
  assert.equal(allBothUL.channels.length, 8);
  assert.equal(allBothUL.activeChannels.length, 2);

  const byId = new Map(allBothUL.channels.map((c) => [c.channelId, c]));
  // Left eye, upper-left field -> inferior-nasal retina -> crosses -> right tract -> LGN [1,4,6] -> Meyer's loop -> right V1 lower calcarine
  assert.deepEqual(
    {
      retinalQuadrant: byId.get('left-UL').retinalQuadrant,
      crossing: byId.get('left-UL').crossing,
      opticTract: byId.get('left-UL').opticTract,
      lgnLayers: byId.get('left-UL').lgnLayers,
      radiationBranch: byId.get('left-UL').radiationBranch,
      v1Hemisphere: byId.get('left-UL').v1Hemisphere,
      calcarineBank: byId.get('left-UL').calcarineBank,
    },
    {
      retinalQuadrant: 'inferior-nasal',
      crossing: 'crossed',
      opticTract: 'right',
      lgnLayers: [1, 4, 6],
      radiationBranch: 'meyers-loop',
      v1Hemisphere: 'right',
      calcarineBank: 'lower-calcarine',
    },
  );
  // Right eye, upper-left field -> inferior-temporal retina -> uncrossed -> right tract -> LGN [2,3,5] -> Meyer's loop -> right V1 lower calcarine
  assert.deepEqual(
    {
      retinalQuadrant: byId.get('right-UL').retinalQuadrant,
      crossing: byId.get('right-UL').crossing,
      opticTract: byId.get('right-UL').opticTract,
      lgnLayers: byId.get('right-UL').lgnLayers,
      radiationBranch: byId.get('right-UL').radiationBranch,
      v1Hemisphere: byId.get('right-UL').v1Hemisphere,
      calcarineBank: byId.get('right-UL').calcarineBank,
    },
    {
      retinalQuadrant: 'inferior-temporal',
      crossing: 'uncrossed',
      opticTract: 'right',
      lgnLayers: [2, 3, 5],
      radiationBranch: 'meyers-loop',
      v1Hemisphere: 'right',
      calcarineBank: 'lower-calcarine',
    },
  );

  // Lower-right field in right eye -> superior-nasal -> crossed -> left tract -> parietal-dorsal -> left V1 upper calcarine
  const rightLR = traceEyeOptics8Channels({ eye: 'right', quadrant: 'LR' });
  assert.equal(rightLR.activeChannels.length, 1);
  assert.equal(rightLR.activeChannels[0].channelId, 'right-LR');
  assert.equal(rightLR.activeChannels[0].retinalQuadrant, 'superior-nasal');
  assert.equal(rightLR.activeChannels[0].crossing, 'crossed');
  assert.equal(rightLR.activeChannels[0].opticTract, 'left');
  assert.deepEqual(rightLR.activeChannels[0].lgnLayers, [1, 4, 6]);
  assert.equal(rightLR.activeChannels[0].radiationBranch, 'parietal-dorsal');
  assert.equal(rightLR.activeChannels[0].v1Hemisphere, 'left');
  assert.equal(rightLR.activeChannels[0].calcarineBank, 'upper-calcarine');

  // Verify invariants across all 8 channels (coral = LVF, violet = RVF, matching pathways.js).
  for (const c of allBothUL.channels) {
    assert.equal(c.v1Hemisphere, c.opticTract);
    assert.equal(c.v1Hemisphere, c.hemifield === 'left' ? 'right' : 'left');
    assert.equal(c.color, c.hemifield === 'left' ? DEMO_PALETTE.coral : DEMO_PALETTE.violet);
    assert.deepEqual(c.lgnLayers, c.crossing === 'crossed' ? [1, 4, 6] : [2, 3, 5]);
    assert.equal(c.calcarineBank, c.verticalField === 'upper' ? 'lower-calcarine' : 'upper-calcarine');
    assert.equal(c.radiationBranch, c.verticalField === 'upper' ? 'meyers-loop' : 'parietal-dorsal');
  }

  assert.throws(() => traceEyeOptics8Channels({ eye: 'cyclopean' }), RangeError);
  assert.throws(() => traceEyeOptics8Channels({ quadrant: 'CENTER' }), RangeError);
});

test('retinotopic-v1-warp performs complex-log split mapping, calcarine inversion, and clamps invalid inputs', () => {
  const centered = evaluateRetinotopicV1Warp({ fixationX: 0, fixationY: 0, gridSize: 10 });
  assert.equal(Object.isFrozen(centered), true);
  assert.equal(centered.leftHemifieldToRightV1.hemisphere, 'right');
  assert.equal(centered.rightHemifieldToLeftV1.hemisphere, 'left');
  assert.ok(centered.schwartzA >= 0.35 && centered.schwartzA <= 0.7);
  assert.ok(centered.fovealMagnificationPct > 0 && centered.fovealMagnificationPct < 100);
  assert.ok(centered.peripheralCompressionRatio > 1);

  const upperCell = centered.cells.find((c) => c.ry > 0.5);
  const lowerCell = centered.cells.find((c) => c.ry < -0.5);
  assert.equal(upperCell.calcarineBank, 'lower-calcarine');
  assert.equal(lowerCell.calcarineBank, 'upper-calcarine');
  assert.ok(upperCell.v < 0);
  assert.ok(lowerCell.v > 0);

  // Screen projection puts upper visual field (lower bank, v < 0) near BOTTOM (larger y)
  // and lower visual field (upper bank, v > 0) near TOP (smaller y) on both hemispheres.
  const midY = 34 + 142 / 2;
  for (const [hemi, xPole] of [['right', 162], ['left', 198]]) {
    const upProj = projectRetinotopicV1Point(upperCell, { hemisphere: hemi, xPole, xSpan: 144, yTop: 34, ySpan: 142 });
    const lowProj = projectRetinotopicV1Point(lowerCell, { hemisphere: hemi, xPole, xSpan: 144, yTop: 34, ySpan: 142 });
    assert.ok(upProj.y > midY, `${hemi} V1 upper VF must render below horizontal meridian`);
    assert.ok(lowProj.y < midY, `${hemi} V1 lower VF must render above horizontal meridian`);
  }

  // Foveal share integration is invariant to display gridSize and smooth on small shifts.
  const coarse = evaluateRetinotopicV1Warp({ fixationX: 0, fixationY: 0, gridSize: 4 });
  const fine = evaluateRetinotopicV1Warp({ fixationX: 0, fixationY: 0, gridSize: 24 });
  const shifted = evaluateRetinotopicV1Warp({ fixationX: 0.1, fixationY: 0, gridSize: 10 });
  assert.equal(coarse.fovealMagnificationPct, centered.fovealMagnificationPct);
  assert.equal(fine.fovealMagnificationPct, centered.fovealMagnificationPct);
  assert.ok(Math.abs(shifted.fovealMagnificationPct - centered.fovealMagnificationPct) < 2.0);
  assert.match(centered.compressionReference, /r = 0/);

  const fovealCell = centered.cells.reduce((best, c) => (c.eccentricity < best.eccentricity ? c : best));
  const farCell = centered.cells.reduce((best, c) => (c.eccentricity > best.eccentricity ? c : best));
  assert.ok(fovealCell.magnification > farCell.magnification);
  assert.ok(fovealCell.acuity > farCell.acuity);
  assert.ok(fovealCell.chroma > farCell.chroma);

  // projectRetinotopicV1Point clamps out-of-range inputs and guards non-finite values.
  const oobHigh = projectRetinotopicV1Point(
    { uNorm: 2.5, vNorm: -1 },
    { hemisphere: 'left', xPole: 198, xSpan: 144, yTop: 34, ySpan: 142 },
  );
  assert.deepEqual(oobHigh, { x: 342, y: 176 });
  const nonFinite = projectRetinotopicV1Point(null, {
    hemisphere: 'right', xPole: 162, xSpan: 144, yTop: 34, ySpan: 142,
  });
  assert.deepEqual(nonFinite, { x: 162, y: 105 });
  const nanCoords = projectRetinotopicV1Point(
    { uNorm: Number.NaN, vNorm: Number.POSITIVE_INFINITY },
    { hemisphere: 'left', xPole: 198, xSpan: 144, yTop: 34, ySpan: 142 },
  );
  assert.deepEqual(nanCoords, { x: 198, y: 105 });

  // Invalid/NaN/out-of-range inputs clamp deterministically, including tiny negative values -> +0.
  const bad = evaluateRetinotopicV1Warp({ fixationX: NaN, fixationY: 9, gridSize: 200 });
  assert.deepEqual(bad.fixation, { x: 0, y: 1 });
  assert.equal(bad.gridSize, 24);
  const neg = evaluateRetinotopicV1Warp({ fixationX: -5, fixationY: -0.0001, gridSize: 1 });
  assert.equal(neg.fixation.x, -1);
  assert.equal(Object.is(neg.fixation.y, 0), true);
  assert.equal(neg.gridSize, 4);
});

test('gabor-filter generates deterministic procedural face luminance and normalized 2D responses', () => {
  assert.deepEqual(Object.keys(GABOR_BANDS), ['lsf', 'msf', 'hsf']);
  assert.deepEqual(GABOR_ORIENTATIONS, [0, 45, 90, 135]);

  const face = buildProceduralFaceLuminance(24);
  assert.equal(Object.isFrozen(face), true);
  assert.equal(face.values.length, 24 * 24);
  assert.ok(face.values.every((v) => Number.isFinite(v) && v >= 0 && v <= 1));
  assert.deepEqual(buildProceduralFaceLuminance(24).values, face.values);

  const lsf = evaluateGaborFilter({ band: 'lsf', orientationDeg: 90, gridSize: 24 });
  const hsf = evaluateGaborFilter({ band: 'hsf', orientationDeg: 0, gridSize: 24 });
  assert.equal(Object.isFrozen(lsf), true);
  assert.equal(lsf.kernel.values.length, lsf.kernel.size * lsf.kernel.size);
  assert.equal(lsf.centerSlice.length, lsf.kernel.size);
  assert.equal(lsf.response.values.length, 24 * 24);
  assert.ok(lsf.response.values.every((v) => Number.isFinite(v) && v >= -1 && v <= 1));
  assert.ok(hsf.response.values.every((v) => Number.isFinite(v) && v >= -1 && v <= 1));
  assert.ok(lsf.energySummary.rms > 0 && lsf.energySummary.rms <= 1);
  assert.notDeepEqual(lsf.response.values, hsf.response.values);

  assert.throws(() => evaluateGaborFilter({ band: 'vsf' }), RangeError);
  assert.throws(() => evaluateGaborFilter({ orientationDeg: 33 }), RangeError);
});
