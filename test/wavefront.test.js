import assert from 'node:assert/strict';
import test from 'node:test';

import {
  createContourDistanceProfile,
  createContourDistanceProfileFromFlat,
  sampleContourDistance,
} from '../src/activity/physical-contour-travel.js';
import {
  evaluateWavebandIntensity,
  isCascadeCentroidEntity,
  orientContourForward,
  projectVerticesAlongAxis,
  sampleBridgePacketDots,
  sampleMeshVerticesDeterministic,
} from '../src/renderer/wavefront.js';

test('sampleMeshVerticesDeterministic samples deterministically and skips non-finite vertices', () => {
  const raw = new Float32Array([
    0, 0, 0,
    Number.NaN, 1, 2,
    10, 0, 0,
    20, Number.POSITIVE_INFINITY, 0,
    20, 0, 0,
    30, 0, 0,
    40, 0, 0,
    50, 0, 0,
  ]);
  const first = sampleMeshVerticesDeterministic(raw, 3);
  const second = sampleMeshVerticesDeterministic(raw, 3);
  assert.equal(first.count, 3);
  assert.deepEqual(Array.from(first.positions), Array.from(second.positions));
  for (let i = 0; i < first.positions.length; i++) {
    assert.ok(Number.isFinite(first.positions[i]));
  }
  // Finite vertices are x = 0, 10, 20, 30, 40, 50 -> mean = 25
  assert.ok(Math.abs(first.centroid[0] - 25) < 1e-6);
  assert.equal(first.centroid[1], 0);
  assert.equal(first.centroid[2], 0);

  // Empty / invalid inputs fail gracefully
  const empty = sampleMeshVerticesDeterministic(new Float32Array([Number.NaN, 0, 0]), 10);
  assert.equal(empty.count, 0);
  assert.equal(empty.positions.length, 0);
  assert.equal(sampleMeshVerticesDeterministic(null, 10).count, 0);
  assert.equal(sampleMeshVerticesDeterministic(raw, 0).count, 0);
});

test('projectVerticesAlongAxis normalizes along entry->exit and falls back radially when degenerate', () => {
  const pts = new Float32Array([
    0, 0, 0,
    10, 0, 0,
    20, 0, 0,
  ]);
  const alongX = projectVerticesAlongAxis(pts, [-5, 0, 0], [30, 0, 0]);
  assert.equal(alongX.length, 3);
  assert.ok(Math.abs(alongX[0] - 0) < 1e-6);
  assert.ok(Math.abs(alongX[1] - 0.5) < 1e-6);
  assert.ok(Math.abs(alongX[2] - 1) < 1e-6);

  // Reversed axis flips coordinates
  const reversed = projectVerticesAlongAxis(pts, [30, 0, 0], [-5, 0, 0]);
  assert.ok(Math.abs(reversed[0] - 1) < 1e-6);
  assert.ok(Math.abs(reversed[2] - 0) < 1e-6);

  // Degenerate axis (entry ~= exit) falls back to normalized radial distance from centroid [10,0,0]
  const radialDegenerate = projectVerticesAlongAxis(pts, [5, 0, 0], [5, 0, 0]);
  assert.ok(Math.abs(radialDegenerate[1] - 0) < 1e-6);
  assert.ok(Math.abs(radialDegenerate[0] - 1) < 1e-6);
  assert.ok(Math.abs(radialDegenerate[2] - 1) < 1e-6);

  // Missing endpoints also use radial fallback
  const radialMissing = projectVerticesAlongAxis(pts, null, null);
  assert.deepEqual(Array.from(radialMissing), Array.from(radialDegenerate));

  assert.equal(projectVerticesAlongAxis(new Float32Array(0), [0, 0, 0], [1, 0, 0]).length, 0);
});

test('evaluateWavebandIntensity returns clamped Gaussian response', () => {
  assert.ok(Math.abs(evaluateWavebandIntensity(0.5, 0.5, 0.22) - 1) < 1e-6);
  assert.ok(Math.abs(evaluateWavebandIntensity(0.72, 0.5, 0.22) - Math.exp(-0.5)) < 1e-6);
  assert.ok(evaluateWavebandIntensity(0, 1, 0.22) < 0.001);
  assert.equal(evaluateWavebandIntensity(Number.NaN, 0.5, 0.22), 0);
  assert.equal(evaluateWavebandIntensity(0.5, 0.5, 0), 0);
  assert.equal(evaluateWavebandIntensity(0.5, 0.5, -0.1), 0);
});

test('orientContourForward is invariant to raw streamline storage reversal', () => {
  const forward = createContourDistanceProfile([
    [10, -80, 0],
    [15, -60, 0],
    [20, -40, 0],
  ]);
  const reversed = createContourDistanceProfile([
    [20, -40, 0],
    [15, -60, 0],
    [10, -80, 0],
  ]);
  const fromCentroid = [10, -82, 0];
  const toCentroid = [20, -38, 0];

  assert.deepEqual(orientContourForward(forward, fromCentroid, toCentroid), { oriented: true, reverse: false });
  assert.deepEqual(orientContourForward(reversed, fromCentroid, toCentroid), { oriented: true, reverse: true });

  // Works identically with flat profiles created by createContourDistanceProfileFromFlat
  const flatReversed = createContourDistanceProfileFromFlat(
    new Float32Array([20, -40, 0, 15, -60, 0, 10, -80, 0]),
    0,
    3,
  );
  assert.deepEqual(orientContourForward(flatReversed, fromCentroid, toCentroid), { oriented: true, reverse: true });
});

test('orientContourForward and sampleBridgePacketDots skip unresolved, missing-anchor, and tied contours in both storage orders', () => {
  const forward = createContourDistanceProfile([[1, 0, 0], [0, 0, 0], [-1, 0, 0]]);
  const reversed = createContourDistanceProfile([[-1, 0, 0], [0, 0, 0], [1, 0, 0]]);
  const unresolvedEndpoints = { lengthMm: 2 };

  // Missing centroids
  assert.deepEqual(orientContourForward(forward, null, null), { oriented: false, reverse: false });
  assert.deepEqual(orientContourForward(reversed, null, null), { oriented: false, reverse: false });
  assert.equal(sampleBridgePacketDots([forward], {
    progress: 0.25,
    intensity: 1,
    fromCentroid: null,
    toCentroid: null,
    maxContours: 4,
    tailDots: 1,
    sampleContourDistanceFn: sampleContourDistance,
  }).count, 0);
  assert.equal(sampleBridgePacketDots([reversed], {
    progress: 0.25,
    intensity: 1,
    fromCentroid: null,
    toCentroid: null,
    maxContours: 4,
    tailDots: 1,
    sampleContourDistanceFn: sampleContourDistance,
  }).count, 0);

  // Tied scores (symmetric from/to anchors and identical from===to anchors)
  const tiedFrom = [0, -1, 0];
  const tiedTo = [0, 1, 0];
  assert.deepEqual(orientContourForward(forward, tiedFrom, tiedTo), { oriented: false, reverse: false });
  assert.deepEqual(orientContourForward(reversed, tiedFrom, tiedTo), { oriented: false, reverse: false });
  assert.deepEqual(orientContourForward(forward, [0, 0, 0], [0, 0, 0]), { oriented: false, reverse: false });
  assert.deepEqual(orientContourForward(reversed, [0, 0, 0], [0, 0, 0]), { oriented: false, reverse: false });
  assert.equal(sampleBridgePacketDots([forward], {
    progress: 0.25,
    intensity: 1,
    fromCentroid: tiedFrom,
    toCentroid: tiedTo,
    maxContours: 4,
    tailDots: 1,
    sampleContourDistanceFn: sampleContourDistance,
  }).count, 0);
  assert.equal(sampleBridgePacketDots([reversed], {
    progress: 0.25,
    intensity: 1,
    fromCentroid: tiedFrom,
    toCentroid: tiedTo,
    maxContours: 4,
    tailDots: 1,
    sampleContourDistanceFn: sampleContourDistance,
  }).count, 0);

  // Unresolved endpoints with valid lengthMm
  assert.deepEqual(orientContourForward(unresolvedEndpoints, [0, 0, 0], [10, 0, 0]), { oriented: false, reverse: false });
  assert.equal(sampleBridgePacketDots([unresolvedEndpoints], {
    progress: 0.5,
    intensity: 1,
    fromCentroid: [0, 0, 0],
    toCentroid: [10, 0, 0],
    maxContours: 4,
    tailDots: 1,
    sampleContourDistanceFn: sampleContourDistance,
  }).count, 0);
});

test('orientContourForward and sampleBridgePacketDots handle decisive single-anchor orientation identically across storage orders', () => {
  const forward = createContourDistanceProfile([[0, 0, 0], [50, 0, 0], [100, 0, 0]]);
  const reversed = createContourDistanceProfile([[100, 0, 0], [50, 0, 0], [0, 0, 0]]);

  // Only fromCentroid resolved
  assert.deepEqual(orientContourForward(forward, [-5, 0, 0], null), { oriented: true, reverse: false });
  assert.deepEqual(orientContourForward(reversed, [-5, 0, 0], null), { oriented: true, reverse: true });
  const fromFwd = sampleBridgePacketDots([forward], {
    progress: 0.25,
    intensity: 1,
    fromCentroid: [-5, 0, 0],
    toCentroid: null,
    maxContours: 4,
    tailDots: 1,
    sampleContourDistanceFn: sampleContourDistance,
  });
  const fromRev = sampleBridgePacketDots([reversed], {
    progress: 0.25,
    intensity: 1,
    fromCentroid: [-5, 0, 0],
    toCentroid: null,
    maxContours: 4,
    tailDots: 1,
    sampleContourDistanceFn: sampleContourDistance,
  });
  assert.equal(fromFwd.count, 1);
  assert.equal(fromRev.count, 1);
  assert.deepEqual(Array.from(fromFwd.positions), Array.from(fromRev.positions));
  assert.ok(Math.abs(fromFwd.positions[0] - 25) < 1e-4);

  // Only toCentroid resolved
  assert.deepEqual(orientContourForward(forward, null, [105, 0, 0]), { oriented: true, reverse: false });
  assert.deepEqual(orientContourForward(reversed, null, [105, 0, 0]), { oriented: true, reverse: true });
  const toFwd = sampleBridgePacketDots([forward], {
    progress: 0.25,
    intensity: 1,
    fromCentroid: null,
    toCentroid: [105, 0, 0],
    maxContours: 4,
    tailDots: 1,
    sampleContourDistanceFn: sampleContourDistance,
  });
  const toRev = sampleBridgePacketDots([reversed], {
    progress: 0.25,
    intensity: 1,
    fromCentroid: null,
    toCentroid: [105, 0, 0],
    maxContours: 4,
    tailDots: 1,
    sampleContourDistanceFn: sampleContourDistance,
  });
  assert.equal(toFwd.count, 1);
  assert.equal(toRev.count, 1);
  assert.deepEqual(Array.from(toFwd.positions), Array.from(toRev.positions));
  assert.ok(Math.abs(toFwd.positions[0] - 25) < 1e-4);
});

test('sampleBridgePacketDots emits synchronized forward-oriented packets and skips invalid profiles', () => {
  const forward = createContourDistanceProfile([[0, 0, 0], [50, 0, 0], [100, 0, 0]]);
  const reversed = createContourDistanceProfile([[100, 10, 0], [50, 10, 0], [0, 10, 0]]);
  const invalidZero = { lengthMm: 0 };

  const result = sampleBridgePacketDots([forward, invalidZero, reversed], {
    progress: 0.6,
    intensity: 0.8,
    fromCentroid: [0, 5, 0],
    toCentroid: [100, 5, 0],
    maxContours: 10,
    tailDots: 3,
    tailStep: 0.1,
    sampleContourDistanceFn: sampleContourDistance,
  });

  // 2 valid contours × 3 dots each
  assert.equal(result.count, 6);
  assert.equal(result.positions.length, 18);
  assert.equal(result.intensities.length, 6);

  // Both contours' head dots must sit at x = 60 regardless of storage order!
  assert.ok(Math.abs(result.positions[0] - 60) < 1e-4);
  assert.ok(Math.abs(result.positions[3] - 50) < 1e-4);
  assert.ok(Math.abs(result.positions[6] - 40) < 1e-4);
  assert.ok(Math.abs(result.positions[9] - 60) < 1e-4);
  assert.ok(Math.abs(result.positions[12] - 50) < 1e-4);
  assert.ok(Math.abs(result.positions[15] - 40) < 1e-4);

  // Head intensity exceeds trailing dots
  assert.ok(result.intensities[0] > result.intensities[1]);
  assert.ok(result.intensities[1] > result.intensities[2]);

  // Deterministic striding obeys maxContours
  const many = Array.from({ length: 40 }, (_, i) => (
    createContourDistanceProfile([[0, i, 0], [100, i, 0]])
  ));
  const capped = sampleBridgePacketDots(many, {
    progress: 0.5,
    intensity: 1,
    fromCentroid: [0, 20, 0],
    toCentroid: [100, 20, 0],
    maxContours: 5,
    tailDots: 2,
    tailStep: 0.05,
    sampleContourDistanceFn: sampleContourDistance,
  });
  assert.equal(capped.count, 10);

  // Zero intensity returns empty immediately
  const silent = sampleBridgePacketDots([forward], {
    progress: 0.5,
    intensity: 0,
    sampleContourDistanceFn: sampleContourDistance,
  });
  assert.equal(silent.count, 0);
});

test('isCascadeCentroidEntity allows only region entities and tract-only stage anchors yield zero packets', () => {
  assert.equal(isCascadeCentroidEntity({ renderer: { kind: 'region', id: 'v4v' } }), true);
  for (const entity of [
    { renderer: { kind: 'tract', id: 'vof' } },
    { renderer: { kind: 'layer', id: 'swm' } },
    { renderer: { kind: 'layer', id: 'brain' } },
    { renderer: { kind: 'layer', id: 'labels' } },
    { renderer: { kind: 'layer', id: 'or' } },
    { renderer: { kind: 'layer', id: 'anterior' } },
    { renderer: null },
    {},
    null,
    undefined,
  ]) {
    assert.equal(isCascadeCentroidEntity(entity), false);
  }

  // Simulate tract-only stage -> cortex stage: neither entity supplies a centroid.
  const fromCentroid = isCascadeCentroidEntity({ renderer: { kind: 'tract', id: 'vof' } }) ? [30, -70, 0] : null;
  const toCentroid = isCascadeCentroidEntity({ renderer: { kind: 'layer', id: 'brain' } }) ? [0, 0, 0] : null;
  const forward = createContourDistanceProfile([[28, -80, 0], [30, -60, 0], [32, -40, 0]]);
  const reversed = createContourDistanceProfile([[32, -40, 0], [30, -60, 0], [28, -80, 0]]);
  assert.equal(fromCentroid, null);
  assert.equal(toCentroid, null);
  assert.equal(sampleBridgePacketDots([forward], {
    progress: 0.5,
    intensity: 1,
    fromCentroid,
    toCentroid,
    sampleContourDistanceFn: sampleContourDistance,
  }).count, 0);
  assert.equal(sampleBridgePacketDots([reversed], {
    progress: 0.5,
    intensity: 1,
    fromCentroid,
    toCentroid,
    sampleContourDistanceFn: sampleContourDistance,
  }).count, 0);
});
