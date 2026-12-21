import assert from 'node:assert/strict';
import test from 'node:test';
import { ANT_PATHS } from '../src/pathways.js';
import {
  generateAnteriorRibbonStrands,
  sampleChiasmSheathGeometryData,
  sampleCentripetalSplineFrames,
} from '../src/renderer/anterior-ribbons.js';

function assertAllFinite(arr, label) {
  for (let i = 0; i < arr.length; i++) {
    assert.ok(Number.isFinite(arr[i]), `${label}[${i}] is not finite: ${arr[i]}`);
  }
}

function measureZSpreadNearChiasm(result, chiasm = [0, 2, -12], radius = 8) {
  const { segmentPositions } = result;
  let minZ = Infinity;
  let maxZ = -Infinity;
  let minX = Infinity;
  let maxX = -Infinity;
  let count = 0;
  for (let i = 0; i < segmentPositions.length; i += 3) {
    const x = segmentPositions[i];
    const y = segmentPositions[i + 1];
    const z = segmentPositions[i + 2];
    const d = Math.hypot(x - chiasm[0], y - chiasm[1], z - chiasm[2]);
    if (d <= radius) {
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      count++;
    }
  }
  return { count, zSpan: maxZ - minZ, minX, maxX, meanX: 0.5 * (minX + maxX) };
}

test('generateAnteriorRibbonStrands emits expected layouts, finite coords, and core-to-outer brightness', () => {
  const path = ANT_PATHS.find((p) => p.id === 'right-nasal-to-left-lgn');
  const res = generateAnteriorRibbonStrands(path, { strandCount: 28, segments: 64 });

  assert.equal(res.strandCount, 28);
  assert.equal(res.segments, 64);
  assert.ok(res.segmentPositions instanceof Float32Array);
  assert.ok(res.segmentColors instanceof Float32Array);
  assert.ok(res.strandOffsets instanceof Float32Array);
  assert.equal(res.segmentPositions.length, 28 * 64 * 2 * 3);
  assert.equal(res.segmentColors.length, 28 * 64 * 2 * 3);
  assert.equal(res.strandOffsets.length, 28 * 2);

  assertAllFinite(res.segmentPositions, 'segmentPositions');
  assertAllFinite(res.segmentColors, 'segmentColors');
  assertAllFinite(res.strandOffsets, 'strandOffsets');

  // Core strand (index 0) should be centered at (0, 0) and brighter than outer strand (index 27).
  assert.equal(res.strandOffsets[0], 0);
  assert.equal(res.strandOffsets[1], 0);

  const coreLum = res.segmentColors[0] + res.segmentColors[1] + res.segmentColors[2];
  const outerOffset = 27 * 64 * 6;
  const outerLum = res.segmentColors[outerOffset]
    + res.segmentColors[outerOffset + 1]
    + res.segmentColors[outerOffset + 2];
  assert.ok(coreLum > outerLum, `expected core luminance (${coreLum}) > outer (${outerLum})`);
});

test('crossing nasal routes weave in superior/inferior z laminae while uncrossed sweep laterally', () => {
  const chiasm = [0, 2, -12];
  const crossingPath = ANT_PATHS.find((p) => p.id === 'left-nasal-to-right-lgn');
  const uncrossedLeft = ANT_PATHS.find((p) => p.id === 'left-temporal-to-left-lgn');
  const uncrossedRight = ANT_PATHS.find((p) => p.id === 'right-temporal-to-right-lgn');

  const crossRes = generateAnteriorRibbonStrands(crossingPath, { strandCount: 28, segments: 64, chiasmMni: chiasm });
  const uncrossLRes = generateAnteriorRibbonStrands(uncrossedLeft, { strandCount: 28, segments: 64, chiasmMni: chiasm });
  const uncrossRRes = generateAnteriorRibbonStrands(uncrossedRight, { strandCount: 28, segments: 64, chiasmMni: chiasm });

  const crossStats = measureZSpreadNearChiasm(crossRes, chiasm, 10);
  const uncrossLStats = measureZSpreadNearChiasm(uncrossLRes, chiasm, 12);
  const uncrossRStats = measureZSpreadNearChiasm(uncrossRRes, chiasm, 12);

  assert.ok(crossStats.count > 0 && uncrossLStats.count > 0 && uncrossRStats.count > 0);
  assert.ok(
    crossStats.zSpan > uncrossLStats.zSpan + 0.5,
    `expected crossing z-lamina spread (${crossStats.zSpan}) well above uncrossed (${uncrossLStats.zSpan})`,
  );
  // Left uncrossed temporal stays strictly lateral (negative x) and right stays positive x.
  assert.ok(uncrossLStats.maxX < chiasm[0] - 5, `left uncrossed drifted too medially: maxX=${uncrossLStats.maxX}`);
  assert.ok(uncrossRStats.minX > chiasm[0] + 5, `right uncrossed drifted too medially: minX=${uncrossRStats.minX}`);
});

test('ribbon bundle tapers tightly at optic-disc exit (u = 0) and opens smoothly toward LGN', () => {
  const path = ANT_PATHS.find((p) => p.id === 'left-temporal-to-left-lgn');
  const res = generateAnteriorRibbonStrands(path, { strandCount: 20, segments: 48 });

  const spreadAtStation = (segIdx) => {
    let cx = 0; let cy = 0; let cz = 0;
    const pts = [];
    for (let s = 0; s < 20; s++) {
      const o = (s * 48 + segIdx) * 6;
      const p = [res.segmentPositions[o], res.segmentPositions[o + 1], res.segmentPositions[o + 2]];
      pts.push(p);
      cx += p[0]; cy += p[1]; cz += p[2];
    }
    cx /= 20; cy /= 20; cz /= 20;
    let sum = 0;
    for (const p of pts) sum += Math.hypot(p[0] - cx, p[1] - cy, p[2] - cz);
    return sum / 20;
  };

  const startSpread = spreadAtStation(0);
  const endSpread = spreadAtStation(47);
  assert.ok(startSpread < endSpread * 0.45, `expected tight taper at u=0 (${startSpread}) vs LGN (${endSpread})`);
});

test('parallel-transport frames handle degenerate/duplicate control points with zero NaNs', () => {
  const degenerate = {
    id: 'degenerate',
    color: '#abcdef',
    crossing: true,
    eye: 'L',
    cp: [
      [0, 0, 0],
      [0, 0, 0],
      [0, 0, 10],
      [0, 0, 10],
      [0, 0, -5], // abrupt 180-degree reversal
      [0, 0, -5],
      [1, 2, -6],
    ],
  };

  const frames = sampleCentripetalSplineFrames(degenerate.cp, 32);
  for (let i = 0; i < frames.points.length; i++) {
    assertAllFinite(frames.points[i], 'point');
    assertAllFinite(frames.tangents[i], 'tangent');
    assertAllFinite(frames.normals[i], 'normal');
    assertAllFinite(frames.binormals[i], 'binormal');
    const nLen = Math.hypot(...frames.normals[i]);
    const bLen = Math.hypot(...frames.binormals[i]);
    const tDotN = frames.tangents[i][0] * frames.normals[i][0]
      + frames.tangents[i][1] * frames.normals[i][1]
      + frames.tangents[i][2] * frames.normals[i][2];
    assert.ok(Math.abs(nLen - 1) < 1e-4, `normal not unit length: ${nLen}`);
    assert.ok(Math.abs(bLen - 1) < 1e-4, `binormal not unit length: ${bLen}`);
    assert.ok(Math.abs(tDotN) < 1e-4, `tangent and normal not orthogonal: ${tDotN}`);
  }

  const res = generateAnteriorRibbonStrands(degenerate, { strandCount: 8, segments: 32 });
  assertAllFinite(res.segmentPositions, 'degenerate segmentPositions');
  assertAllFinite(res.segmentColors, 'degenerate segmentColors');

  const emptyRes = generateAnteriorRibbonStrands({ cp: [] });
  assert.equal(emptyRes.segmentPositions.length, 0);
  assert.equal(emptyRes.segmentColors.length, 0);
});

test('sampleChiasmSheathGeometryData builds valid saddle-shaped mesh with outward finite normals', () => {
  const center = [0, 2, -12];
  const geo = sampleChiasmSheathGeometryData({ centerMni: center });
  assert.ok(geo.positions instanceof Float32Array);
  assert.ok(geo.normals instanceof Float32Array);
  assert.ok(geo.indices instanceof Uint16Array);
  assert.equal(geo.positions.length, geo.normals.length);
  assert.ok(geo.indices.length % 3 === 0 && geo.indices.length > 0);
  assertAllFinite(geo.positions, 'sheath positions');
  assertAllFinite(geo.normals, 'sheath normals');

  const vertCount = geo.positions.length / 3;
  for (let i = 0; i < geo.indices.length; i++) {
    assert.ok(geo.indices[i] < vertCount, 'index out of range');
  }

  // Every vertex normal must be unit-length and point outward from center.
  for (let v = 0; v < vertCount; v++) {
    const o = v * 3;
    const nx = geo.normals[o];
    const ny = geo.normals[o + 1];
    const nz = geo.normals[o + 2];
    const nLen = Math.hypot(nx, ny, nz);
    assert.ok(Math.abs(nLen - 1) < 1e-3, `vertex ${v} normal length ${nLen}`);

    const rx = geo.positions[o] - center[0];
    const ry = geo.positions[o + 1] - center[1];
    const rz = geo.positions[o + 2] - center[2];
    const dot = nx * rx + ny * ry + nz * rz;
    assert.ok(dot > 0, `vertex ${v} normal points inward (dot=${dot})`);
  }

  // Verify 4 diagonal corners flare outward relative to anterior/posterior midline waist.
  const radiusAtEquatorialAngle = (theta) => {
    let bestDiff = Infinity;
    let bestR = 0;
    for (let v = 0; v < vertCount; v++) {
      const o = v * 3;
      const rx = (geo.positions[o] - center[0]) / 5.4;
      const ry = (geo.positions[o + 1] - center[1]) / 4.0;
      const rz = geo.positions[o + 2] - center[2];
      if (Math.abs(rz) > 0.4) continue;
      const ang = Math.atan2(ry, rx);
      let diff = Math.abs(ang - theta);
      if (diff > Math.PI) diff = Math.PI * 2 - diff;
      if (diff < bestDiff) {
        bestDiff = diff;
        bestR = Math.hypot(rx, ry);
      }
    }
    return bestR;
  };

  const diagCorner = radiusAtEquatorialAngle(Math.PI / 4);
  const midlineNotch = radiusAtEquatorialAngle(Math.PI / 2);
  assert.ok(
    diagCorner > midlineNotch + 0.35,
    `expected diagonal corner flare (${diagCorner}) > midline notch (${midlineNotch})`,
  );
});
