import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildSurfaceMeshGraph,
  buildTaperedSulcusRibbonData,
  computePolylineMeanMni,
  extractGeodesicCorticalPatch,
} from '../src/renderer/conformal-markers.js';

/**
 * Build a folded U-shaped two-bank sulcal sheet:
 *   - Top bank: z = +1.0, x in [0, 20], y in [0, 10]
 *   - Deep sulcal fundus fold connecting top bank to bottom bank at x = 20
 *   - Bottom bank: z = -1.0, x in [0, 20], y in [0, 10]
 * Near x = 4, the two banks are only 2.0 mm apart in Euclidean 3D space,
 * but ~34 mm apart along the cortical manifold!
 */
function buildFoldedSulcalSheet(nx = 21, ny = 11) {
  const positions = [];
  const normals = [];
  const indices = [];
  const idx = (bank, ix, iy) => bank * (nx * ny) + iy * nx + ix;

  // Bank 0: top sheet at z = +1 (outward normal +z)
  for (let iy = 0; iy < ny; iy++) {
    for (let ix = 0; ix < nx; ix++) {
      positions.push(ix, iy, 1);
      normals.push(0, 0, 1);
    }
  }
  // Bank 1: bottom sheet at z = -1 (outward normal -z)
  for (let iy = 0; iy < ny; iy++) {
    for (let ix = 0; ix < nx; ix++) {
      positions.push(ix, iy, -1);
      normals.push(0, 0, -1);
    }
  }

  for (let bank = 0; bank < 2; bank++) {
    for (let iy = 0; iy < ny - 1; iy++) {
      for (let ix = 0; ix < nx - 1; ix++) {
        const a = idx(bank, ix, iy);
        const b = idx(bank, ix + 1, iy);
        const c = idx(bank, ix + 1, iy + 1);
        const d = idx(bank, ix, iy + 1);
        if (bank === 0) {
          indices.push(a, b, c, a, c, d);
        } else {
          indices.push(a, c, b, a, d, c);
        }
      }
    }
  }

  // Fold connecting the two banks along x = nx - 1 (fundus).
  const foldX = nx - 1;
  for (let iy = 0; iy < ny - 1; iy++) {
    const t0 = idx(0, foldX, iy);
    const t1 = idx(0, foldX, iy + 1);
    const b0 = idx(1, foldX, iy);
    const b1 = idx(1, foldX, iy + 1);
    indices.push(t0, b0, b1, t0, b1, t1);
  }

  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    indices: new Uint32Array(indices),
  };
}

test('buildSurfaceMeshGraph produces compact deduplicated CSR graph and skips non-finite vertices', () => {
  const positions = new Float32Array([
    0, 0, 0,
    1, 0, 0,
    0, 1, 0,
    1, 1, 0,
    NaN, 0, 0,
  ]);
  // Two triangles sharing diagonal (1, 2), plus one referencing non-finite vertex 4.
  const indices = new Uint32Array([
    0, 1, 2,
    1, 3, 2,
    0, 1, 4,
    2, 2, 3, // degenerate self-loop
  ]);

  const graph = buildSurfaceMeshGraph(positions, indices);
  assert.equal(graph.vertexCount, 5);
  assert.equal(graph.offsets.length, 6);
  // Vertex 1 connects to 0, 2, 3 (deduplicated).
  const v1Neighbors = Array.from(graph.neighbors.subarray(graph.offsets[1], graph.offsets[2]));
  assert.deepEqual(v1Neighbors, [0, 2, 3]);
  // Vertex 4 is non-finite so it has zero edges.
  assert.equal(graph.offsets[5] - graph.offsets[4], 0);
  // Edge weight (0 -> 1) is 1.0 mm, (1 -> 2) is sqrt(2) mm.
  assert.ok(Math.abs(graph.weights[graph.offsets[1]] - 1) < 1e-6);
  assert.ok(Math.abs(graph.weights[graph.offsets[1] + 1] - Math.SQRT2) < 1e-5);
});

test('extractGeodesicCorticalPatch follows the folded manifold and does not bleed across the Euclidean gap', () => {
  const sheet = buildFoldedSulcalSheet(21, 11);
  const graph = buildSurfaceMeshGraph(sheet.positions, sheet.indices);

  // Seed on top bank at (4, 5, +1). Opposite bank at (4, 5, -1) is only 2 mm away in 3D,
  // but ~34 mm away geodesically around the fundus at x = 20!
  const patch = extractGeodesicCorticalPatch(graph, {
    centerMni: [4, 5, 1],
    radiusMm: 4,
  });

  assert.equal(patch.matched, true);
  assert.ok(patch.nearestDistMm < 1e-4);
  assert.ok(patch.vertexCount > 0 && patch.triangleCount > 0);
  assert.equal(patch.positions.length, patch.vertexCount * 3);
  assert.equal(patch.weights.length, patch.vertexCount);
  assert.equal(patch.distancesMm.length, patch.vertexCount);
  assert.equal(patch.indices.length, patch.triangleCount * 3);

  // Every extracted vertex MUST lie on the top bank (z = +1), proving zero Euclidean jump.
  for (let i = 0; i < patch.vertexCount; i++) {
    assert.equal(patch.positions[i * 3 + 2], 1, `vertex ${i} bled across sulcal gap`);
  }
});

test('normal half-space guard prevents cross-bank bleed even right at the fundus fold', () => {
  const sheet = buildFoldedSulcalSheet(21, 11);
  const graph = buildSurfaceMeshGraph(sheet.positions, sheet.indices);

  // Seed directly at the fold lip (19, 5, +1) where the opposite bank IS geodesically close!
  const unguarded = extractGeodesicCorticalPatch(graph, {
    centerMni: [19, 5, 1],
    radiusMm: 3,
  });
  const guarded = extractGeodesicCorticalPatch(graph, {
    centerMni: [19, 5, 1],
    radiusMm: 3,
    normalAxis: [0, 0, 1],
    normalMinDot: 0.15,
    vertexNormals: sheet.normals,
  });

  let unguardedBottomHighWeight = 0;
  for (let i = 0; i < unguarded.vertexCount; i++) {
    if (unguarded.positions[i * 3 + 2] < 0 && unguarded.weights[i] >= 0.015) {
      unguardedBottomHighWeight++;
    }
  }
  let guardedBottomHighWeight = 0;
  for (let i = 0; i < guarded.vertexCount; i++) {
    if (guarded.positions[i * 3 + 2] < 0 && guarded.weights[i] >= 0.015) {
      guardedBottomHighWeight++;
    }
  }

  assert.ok(unguardedBottomHighWeight > 0, 'expected unguarded fundus patch to cross to opposite bank');
  assert.equal(guardedBottomHighWeight, 0, 'normal half-space guard must suppress opposite-bank weights');
});

test('extractGeodesicCorticalPatch rejects deep subcortical targets beyond maxSnapDistanceMm', () => {
  const sheet = buildFoldedSulcalSheet(11, 11);
  const graph = buildSurfaceMeshGraph(sheet.positions, sheet.indices);

  const missed = extractGeodesicCorticalPatch(graph, {
    centerMni: [5, 5, 25], // 24 mm away from nearest surface vertex
    radiusMm: 5,
    maxSnapDistanceMm: 6,
  });

  assert.equal(missed.matched, false);
  assert.ok(Math.abs(missed.nearestDistMm - 24) < 1e-4);
  assert.equal(missed.vertexCount, 0);
  assert.equal(missed.triangleCount, 0);
  assert.equal(missed.positions.length, 0);
  assert.equal(missed.weights.length, 0);
  assert.equal(missed.distancesMm.length, 0);
  assert.equal(missed.indices.length, 0);
});

test('buildTaperedSulcusRibbonData tapers smoothly to minRadiusMm at endpoints with finite data', () => {
  const pts = [
    [0, 0, 0],
    [10, 2, 0],
    [20, 0, 2],
    [30, -2, 0],
  ];
  const maxR = 0.78;
  const minR = 0.18;
  const radial = 8;
  const segs = 32;
  const ribbon = buildTaperedSulcusRibbonData(pts, {
    segments: segs,
    maxRadiusMm: maxR,
    minRadiusMm: minR,
    radialSegments: radial,
  });

  const cols = radial + 1;
  assert.equal(ribbon.positions.length, (segs + 1) * cols * 3);
  assert.equal(ribbon.normals.length, (segs + 1) * cols * 3);
  assert.equal(ribbon.uParams.length, (segs + 1) * cols);
  assert.equal(ribbon.indices.length, segs * radial * 6);

  for (let i = 0; i < ribbon.positions.length; i++) {
    assert.ok(Number.isFinite(ribbon.positions[i]));
    assert.ok(Number.isFinite(ribbon.normals[i]));
  }

  const ringRadius = (station) => {
    let cx = 0; let cy = 0; let cz = 0;
    for (let j = 0; j < radial; j++) {
      const o = (station * cols + j) * 3;
      cx += ribbon.positions[o];
      cy += ribbon.positions[o + 1];
      cz += ribbon.positions[o + 2];
    }
    cx /= radial; cy /= radial; cz /= radial;
    const o0 = station * cols * 3;
    return Math.hypot(ribbon.positions[o0] - cx, ribbon.positions[o0 + 1] - cy, ribbon.positions[o0 + 2] - cz);
  };

  assert.ok(Math.abs(ringRadius(0) - minR) < 1e-3, `start radius ${ringRadius(0)} != ${minR}`);
  assert.ok(Math.abs(ringRadius(segs) - minR) < 1e-3, `end radius ${ringRadius(segs)} != ${minR}`);
  assert.ok(Math.abs(ringRadius(segs / 2) - maxR) < 1e-2, `mid radius ${ringRadius(segs / 2)} != ${maxR}`);
});

test('computePolylineMeanMni is exact and order-independent (FU-012)', () => {
  const pts = [
    [1e16, 0.1, -3],
    [1, 0.2, 4],
    [-1e16, 0.3, 5],
    [2, 0.4, -2],
    { x: 0.5, y: NaN, z: 0 }, // ignored (non-finite)
    null,
  ];
  const reversed = [...pts].reverse();
  const shuffled = [pts[2], pts[3], pts[0], pts[4], pts[1], pts[5]];

  const m1 = computePolylineMeanMni(pts);
  const m2 = computePolylineMeanMni(reversed);
  const m3 = computePolylineMeanMni(shuffled);

  assert.deepEqual(m1, m2);
  assert.deepEqual(m1, m3);
  // Exact mean of valid 4 points: x=(1e16 + 1 - 1e16 + 2)/4 = 0.75, y=1.0/4=0.25, z=4/4=1.
  assert.equal(m1[0], 0.75);
  assert.equal(m1[1], 0.25);
  assert.equal(m1[2], 1);

  assert.equal(computePolylineMeanMni([]), null);
  assert.equal(computePolylineMeanMni([[NaN, 0, 0]]), null);
});

test('buildTaperedSulcusRibbonData returns empty geometry for degenerate single-point input and extractGeodesicCorticalPatch rejects invalid maxSnapDistanceMm', () => {
  const degen = buildTaperedSulcusRibbonData([[10, 20, 30], [10, 20, 30]]);
  assert.equal(degen.positions.length, 0);
  assert.equal(degen.normals.length, 0);
  assert.equal(degen.uParams.length, 0);
  assert.equal(degen.indices.length, 0);

  const sheet = buildFoldedSulcalSheet(5, 5);
  const graph = buildSurfaceMeshGraph(sheet.positions, sheet.indices);
  for (const maxSnapDistanceMm of [NaN, -1, Infinity]) {
    const res = extractGeodesicCorticalPatch(graph, {
      centerMni: [2, 2, 1],
      radiusMm: 3,
      maxSnapDistanceMm,
    });
    assert.equal(res.matched, false);
    assert.equal(res.nearestDistMm, Infinity);
    assert.equal(res.vertexCount, 0);
  }
});
