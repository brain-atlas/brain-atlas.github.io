import assert from 'node:assert/strict';
import test from 'node:test';
import { extractHighlightedStreamlineSegments } from '../src/renderer/streamline-highlight.js';

test('extractHighlightedStreamlineSegments handles polyline arrays with object and tuple points', () => {
  const polylines = [
    [
      { x: 0, y: 0, z: 0 },
      { x: 2, y: 0, z: 0 },
      { x: 4, y: 0, z: 0 },
      { x: 20, y: 0, z: 0 }, // midpoint at x=12, outside radius 6
    ],
    [
      [0, 1, 0],
      [0, 3, 0],
      [0, 15, 0],
    ],
  ];

  const res = extractHighlightedStreamlineSegments(polylines, {
    centerMni: [0, 0, 0],
    radiusMm: 6,
    colorRgb: [1, 0.5, 0.2],
  });

  // Kept: (0->2), (2->4) from line 0; (0,1->0,3) from line 1.
  assert.equal(res.segmentCount, 3);
  assert.ok(res.positions instanceof Float32Array);
  assert.ok(res.colors instanceof Float32Array);
  assert.equal(res.positions.length, 3 * 6);
  assert.equal(res.colors.length, 3 * 6);

  // Endpoint at exact center (0,0,0) gets weight 1.0 -> full colorRgb.
  assert.ok(Math.abs(res.colors[0] - 1.0) < 1e-5);
  assert.ok(Math.abs(res.colors[1] - 0.5) < 1e-5);
  assert.ok(Math.abs(res.colors[2] - 0.2) < 1e-5);

  // Endpoint at (2,0,0) gets Gaussian weight exp(-0.5 * (2 / (6 * 0.45))^2) * smoothstep(1, 0.7, 2/6=0.333 -> 1).
  const expectedW2 = Math.exp(-0.5 * (2 / (6 * 0.45)) ** 2);
  assert.ok(Math.abs(res.colors[3] - expectedW2) < 1e-5);
  assert.ok(res.colors[3] < res.colors[0], 'weight should fall off radially');
});

test('extractHighlightedStreamlineSegments handles flat buffers and respects mask exclusion', () => {
  const coords = new Float32Array([
    // Streamline 0 (included): 3 points near origin
    0, 0, 0,  1, 0, 0,  2, 0, 0,
    // Streamline 1 (masked out): 3 points right at origin
    0, 0, 0,  0, 1, 0,  0, 2, 0,
    // Streamline 2 (included): 3 points far away
    50, 0, 0,  51, 0, 0,  52, 0, 0,
  ]);
  const mask = new Uint8Array([1, 0, 1]);

  const res = extractHighlightedStreamlineSegments(
    { count: 3, np: 3, coords, mask },
    { centerMni: [0, 0, 0], radiusMm: 5 },
  );

  // Only streamline 0's 2 segments should remain.
  assert.equal(res.segmentCount, 2);
  assert.equal(res.positions[0], 0);
  assert.equal(res.positions[3], 1);
  assert.equal(res.positions[6], 1);
  assert.equal(res.positions[9], 2);
});

test('extractHighlightedStreamlineSegments is uncapped by default at OR scale, strides uniformly when capped, and tapers to zero at radiusMm', () => {
  // OR-scale synthetic bundle: 220 streamlines x 128 points = 27,940 segments.
  const orCount = 220;
  const orNp = 128;
  const orPolys = Array.from({ length: orCount }, (_, s) => {
    const z = ((s / (orCount - 1)) - 0.5) * 4;
    return Array.from({ length: orNp }, (__, i) => [((i / (orNp - 1)) - 0.5) * 4, 0, z]);
  });
  const uncapped = extractHighlightedStreamlineSegments(orPolys, {
    centerMni: [0, 0, 0],
    radiusMm: 50,
  });
  assert.equal(uncapped.segmentCount, orCount * (orNp - 1));

  // Finite cap uses deterministic uniform striding across early and late streamlines (never prefix-only).
  const strided = extractHighlightedStreamlineSegments(orPolys, {
    centerMni: [0, 0, 0],
    radiusMm: 50,
    maxSegments: 10,
  });
  assert.equal(strided.segmentCount, 10);
  const firstZ = strided.positions[2];
  const lastZ = strided.positions[(strided.segmentCount - 1) * 6 + 2];
  assert.ok(firstZ < -1.5, `expected early streamline sample, got z=${firstZ}`);
  assert.ok(lastZ > 1.5, `expected late streamline sample, got z=${lastZ}`);

  // Radial taper reaches exactly 0 at radiusMm (no hard 31% cutoff).
  const taper = extractHighlightedStreamlineSegments([[[0, 0, 0], [9.9, 0, 0]]], {
    centerMni: [0, 0, 0],
    radiusMm: 10,
    colorRgb: [1, 1, 1],
  });
  assert.equal(taper.segmentCount, 1);
  assert.ok(taper.colors[3] < 0.01, `expected endpoint near radiusMm to fade toward 0, got ${taper.colors[3]}`);
});

test('extractHighlightedStreamlineSegments enforces maxSegments cap and handles invalid inputs', () => {
  const line = [];
  for (let i = 0; i < 100; i++) line.push([i * 0.1, 0, 0]);

  const capped = extractHighlightedStreamlineSegments([line], {
    centerMni: [0, 0, 0],
    radiusMm: 20,
    maxSegments: 7,
  });
  assert.equal(capped.segmentCount, 7);
  assert.equal(capped.positions.length, 42);
  assert.equal(capped.colors.length, 42);

  // Invalid inputs return empty typed arrays without throwing.
  for (const bad of [
    extractHighlightedStreamlineSegments(null, { centerMni: [0, 0, 0], radiusMm: 5 }),
    extractHighlightedStreamlineSegments([line], { centerMni: [NaN, 0, 0], radiusMm: 5 }),
    extractHighlightedStreamlineSegments([line], { centerMni: [0, 0, 0], radiusMm: -2 }),
    extractHighlightedStreamlineSegments([line], { centerMni: [0, 0, 0], radiusMm: 5, maxSegments: 0 }),
    extractHighlightedStreamlineSegments([line], { centerMni: [0, 0, 0], radiusMm: 5, maxSegments: NaN }),
    extractHighlightedStreamlineSegments({ count: 1, np: 1, coords: new Float32Array([0, 0, 0]) }, { centerMni: [0, 0, 0], radiusMm: 5 }),
  ]) {
    assert.equal(bad.segmentCount, 0);
    assert.equal(bad.positions.length, 0);
    assert.equal(bad.colors.length, 0);
  }
});
