// Pure-JS anterior optic-nerve / optic-tract ribbon geometry and saddle chiasm sheath.
// Zero Three.js and zero DOM imports. All coordinates remain in MNI152NLin2009cAsym RAS mm.

const DEFAULT_CHIASM_MNI = Object.freeze([0, 2, -12]);
const EPS = 1e-6;

function clamp01(x) {
  return x <= 0 ? 0 : x >= 1 ? 1 : x;
}

function smoothstep(edge0, edge1, x) {
  const span = edge1 - edge0;
  if (Math.abs(span) < EPS) return x >= edge1 ? 1 : 0;
  const t = clamp01((x - edge0) / span);
  return t * t * (3 - 2 * t);
}

function readPoint3(pt) {
  if (!pt) return null;
  const x = Array.isArray(pt) || ArrayBuffer.isView(pt) ? pt[0] : pt.x;
  const y = Array.isArray(pt) || ArrayBuffer.isView(pt) ? pt[1] : pt.y;
  const z = Array.isArray(pt) || ArrayBuffer.isView(pt) ? pt[2] : pt.z;
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return null;
  return [x, y, z];
}

function parseHexColorRgb(hex) {
  if (typeof hex !== 'string') return [0.82, 0.88, 0.96];
  const raw = hex.trim().replace(/^#/, '');
  if (raw.length === 3 && /^[0-9a-fA-F]{3}$/.test(raw)) {
    return [
      parseInt(raw[0] + raw[0], 16) / 255,
      parseInt(raw[1] + raw[1], 16) / 255,
      parseInt(raw[2] + raw[2], 16) / 255,
    ];
  }
  if (raw.length === 6 && /^[0-9a-fA-F]{6}$/.test(raw)) {
    return [
      parseInt(raw.slice(0, 2), 16) / 255,
      parseInt(raw.slice(2, 4), 16) / 255,
      parseInt(raw.slice(4, 6), 16) / 255,
    ];
  }
  return [0.82, 0.88, 0.96];
}

function dist3(a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const dz = b[2] - a[2];
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

function normalize3(v, fallback = [0, 1, 0]) {
  const len = Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]);
  if (!Number.isFinite(len) || len < EPS) return [fallback[0], fallback[1], fallback[2]];
  return [v[0] / len, v[1] / len, v[2] / len];
}

function cross3(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function dot3(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function lerpVec3(p0, p1, w0, w1, invSpan) {
  return [
    (w0 * p0[0] + w1 * p1[0]) * invSpan,
    (w0 * p0[1] + w1 * p1[1]) * invSpan,
    (w0 * p0[2] + w1 * p1[2]) * invSpan,
  ];
}

/**
 * Evaluate a centripetal Catmull-Rom spline span (alpha = 0.5) using
 * Barry-Goldman pyramidal interpolation, tolerating repeated/degenerate points.
 */
function evalCentripetalSegment(p0, p1, p2, p3, u) {
  const d01 = Math.pow(Math.max(dist3(p0, p1), EPS), 0.5);
  const d12 = Math.pow(Math.max(dist3(p1, p2), EPS), 0.5);
  const d23 = Math.pow(Math.max(dist3(p2, p3), EPS), 0.5);

  const t0 = 0;
  const t1 = t0 + d01;
  const t2 = t1 + d12;
  const t3 = t2 + d23;
  const t = t1 + clamp01(u) * (t2 - t1);

  const a1 = lerpVec3(p0, p1, t1 - t, t - t0, 1 / Math.max(t1 - t0, EPS));
  const a2 = lerpVec3(p1, p2, t2 - t, t - t1, 1 / Math.max(t2 - t1, EPS));
  const a3 = lerpVec3(p2, p3, t3 - t, t - t2, 1 / Math.max(t3 - t2, EPS));

  const b1 = lerpVec3(a1, a2, t2 - t, t - t0, 1 / Math.max(t2 - t0, EPS));
  const b2 = lerpVec3(a2, a3, t3 - t, t - t1, 1 / Math.max(t3 - t1, EPS));

  return lerpVec3(b1, b2, t2 - t, t - t1, 1 / Math.max(t2 - t1, EPS));
}

/**
 * Sample an arc-length-uniform polyline along a centripetal Catmull-Rom curve
 * and attach twist-free parallel-transport (Bishop) frames.
 */
export function sampleCentripetalSplineFrames(controlPoints, segments = 64) {
  const pts = [];
  if (Array.isArray(controlPoints)) {
    for (const raw of controlPoints) {
      const p = readPoint3(raw);
      if (p) pts.push(p);
    }
  }
  const segCount = Math.max(1, Math.floor(Number.isFinite(segments) ? segments : 64));
  if (pts.length === 0) {
    return {
      points: [],
      tangents: [],
      normals: [],
      binormals: [],
      uParams: new Float32Array(0),
      lengthMm: 0,
    };
  }

  // Collapse exact consecutive duplicates so degenerate spans cannot inject NaNs or stalls.
  const dedup = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    if (dist3(pts[i], dedup[dedup.length - 1]) > EPS) {
      dedup.push(pts[i]);
    }
  }

  let dense = [];
  if (dedup.length === 1) {
    for (let i = 0; i <= segCount; i++) dense.push([...dedup[0]]);
  } else if (dedup.length === 2) {
    const a = dedup[0];
    const b = dedup[1];
    const n = Math.max(segCount * 2, 16);
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      dense.push([
        a[0] + (b[0] - a[0]) * t,
        a[1] + (b[1] - a[1]) * t,
        a[2] + (b[2] - a[2]) * t,
      ]);
    }
  } else {
    const spanCount = dedup.length - 1;
    const stepsPerSpan = Math.max(12, Math.ceil((segCount * 3) / spanCount));
    const pStart = [
      2 * dedup[0][0] - dedup[1][0],
      2 * dedup[0][1] - dedup[1][1],
      2 * dedup[0][2] - dedup[1][2],
    ];
    const last = dedup.length - 1;
    const pEnd = [
      2 * dedup[last][0] - dedup[last - 1][0],
      2 * dedup[last][1] - dedup[last - 1][1],
      2 * dedup[last][2] - dedup[last - 1][2],
    ];
    for (let i = 0; i < spanCount; i++) {
      const p0 = i === 0 ? pStart : dedup[i - 1];
      const p1 = dedup[i];
      const p2 = dedup[i + 1];
      const p3 = i + 2 < dedup.length ? dedup[i + 2] : pEnd;
      const limit = i === spanCount - 1 ? stepsPerSpan : stepsPerSpan - 1;
      for (let s = 0; s <= limit; s++) {
        dense.push(evalCentripetalSegment(p0, p1, p2, p3, s / stepsPerSpan));
      }
    }
  }

  // Arc-length table for even station spacing.
  const cum = new Float64Array(dense.length);
  for (let i = 1; i < dense.length; i++) {
    cum[i] = cum[i - 1] + dist3(dense[i - 1], dense[i]);
  }
  const lengthMm = cum[cum.length - 1];

  const points = new Array(segCount + 1);
  const uParams = new Float32Array(segCount + 1);
  if (lengthMm < EPS) {
    for (let i = 0; i <= segCount; i++) {
      points[i] = [...dedup[0]];
      uParams[i] = i / segCount;
    }
  } else {
    let cursor = 0;
    for (let i = 0; i <= segCount; i++) {
      const u = i / segCount;
      uParams[i] = u;
      const target = u * lengthMm;
      while (cursor + 1 < cum.length - 1 && cum[cursor + 1] < target) cursor++;
      const d0 = cum[cursor];
      const d1 = cum[cursor + 1];
      const alpha = d1 > d0 + EPS ? clamp01((target - d0) / (d1 - d0)) : 0;
      const a = dense[cursor];
      const b = dense[cursor + 1];
      points[i] = [
        a[0] + (b[0] - a[0]) * alpha,
        a[1] + (b[1] - a[1]) * alpha,
        a[2] + (b[2] - a[2]) * alpha,
      ];
    }
  }

  // Unit tangents.
  const tangents = new Array(segCount + 1);
  let lastT = [0, -1, 0];
  for (let i = 0; i <= segCount; i++) {
    const prev = points[Math.max(0, i - 1)];
    const next = points[Math.min(segCount, i + 1)];
    const raw = [next[0] - prev[0], next[1] - prev[1], next[2] - prev[2]];
    const t = normalize3(raw, lastT);
    tangents[i] = t;
    lastT = t;
  }

  // Parallel-transport (Bishop) frame propagation.
  const normals = new Array(segCount + 1);
  const binormals = new Array(segCount + 1);
  const t0 = tangents[0];
  const ref = Math.abs(dot3(t0, [0, 0, 1])) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  let nCur = normalize3(cross3(ref, t0), [1, 0, 0]);
  let bCur = normalize3(cross3(t0, nCur), [0, 0, 1]);
  nCur = normalize3(cross3(bCur, t0), nCur);
  normals[0] = nCur;
  binormals[0] = bCur;

  for (let i = 1; i <= segCount; i++) {
    const tPrev = tangents[i - 1];
    const tCurr = tangents[i];
    const axis = cross3(tPrev, tCurr);
    const axisLen = Math.sqrt(dot3(axis, axis));
    const cosA = Math.max(-1, Math.min(1, dot3(tPrev, tCurr)));

    let nNext;
    if (axisLen > 1e-6) {
      // Minimal-angle Rodrigues rotation of nCur about unit axis from tPrev -> tCurr.
      const k = [axis[0] / axisLen, axis[1] / axisLen, axis[2] / axisLen];
      const sinA = axisLen;
      const kDotN = dot3(k, nCur);
      const kCrossN = cross3(k, nCur);
      nNext = [
        nCur[0] * cosA + kCrossN[0] * sinA + k[0] * kDotN * (1 - cosA),
        nCur[1] * cosA + kCrossN[1] * sinA + k[1] * kDotN * (1 - cosA),
        nCur[2] * cosA + kCrossN[2] * sinA + k[2] * kDotN * (1 - cosA),
      ];
    } else {
      nNext = [nCur[0], nCur[1], nCur[2]];
    }

    // Re-orthonormalize strictly against tCurr to eliminate drift.
    const proj = dot3(nNext, tCurr);
    nNext = [nNext[0] - proj * tCurr[0], nNext[1] - proj * tCurr[1], nNext[2] - proj * tCurr[2]];
    if (Math.sqrt(dot3(nNext, nNext)) < EPS) {
      const alt = Math.abs(dot3(tCurr, [0, 0, 1])) < 0.9 ? [0, 0, 1] : [1, 0, 0];
      nNext = cross3(alt, tCurr);
    }
    nCur = normalize3(nNext, nCur);
    bCur = normalize3(cross3(tCurr, nCur), bCur);
    nCur = normalize3(cross3(bCur, tCurr), nCur);
    normals[i] = nCur;
    binormals[i] = bCur;
  }

  return { points, tangents, normals, binormals, uParams, lengthMm };
}

/**
 * Generate fibrous ribbon LineSegments data along an anterior pathway control-point curve.
 * Crossing nasal routes weave in alternating superior/inferior z laminar ribbons near the
 * chiasm; uncrossed temporal routes sweep smoothly along lateral chiasmal borders.
 */
export function generateAnteriorRibbonStrands(
  path,
  { strandCount = 28, segments = 64, chiasmMni = DEFAULT_CHIASM_MNI } = {},
) {
  const safeStrands = Math.max(0, Math.floor(Number.isFinite(strandCount) ? strandCount : 28));
  const safeSegments = Math.max(1, Math.floor(Number.isFinite(segments) ? segments : 64));
  const chiasm = readPoint3(chiasmMni) ?? [...DEFAULT_CHIASM_MNI];
  const controlPoints = path?.cp ?? [];
  const sampled = sampleCentripetalSplineFrames(controlPoints, safeSegments);

  if (safeStrands === 0 || sampled.points.length === 0) {
    return {
      segmentPositions: new Float32Array(0),
      segmentColors: new Float32Array(0),
      strandCount: safeStrands,
      segments: safeSegments,
      strandOffsets: new Float32Array(safeStrands * 2),
    };
  }

  const baseRgb = parseHexColorRgb(path?.color);
  const isCrossing = Boolean(path?.crossing);
  const eyeSide = path?.eye === 'L' ? -1 : path?.eye === 'R' ? 1 : 0;
  const hemifieldPhase = path?.hemifield === 'right' ? 0 : Math.PI * 0.5;

  const semiN = 1.38;
  const semiB = 0.92;
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));

  const strandOffsets = new Float32Array(safeStrands * 2);
  const segmentPositions = new Float32Array(safeStrands * safeSegments * 2 * 3);
  const segmentColors = new Float32Array(safeStrands * safeSegments * 2 * 3);

  const stationCount = safeSegments + 1;
  const chiRadius = 14.0;
  const tempPts = new Float32Array(stationCount * 3);

  for (let s = 0; s < safeStrands; s++) {
    // Deterministic Vogel-spiral elliptical disc with strand 0 anchored at the core (0, 0).
    const rNorm = safeStrands === 1 ? 0 : Math.sqrt(s / (safeStrands - 1));
    const theta = s * goldenAngle;
    const unitN = rNorm * Math.cos(theta);
    const unitB = rNorm * Math.sin(theta);
    const offsetN = unitN * semiN;
    const offsetB = unitB * semiB;
    strandOffsets[s * 2] = offsetN;
    strandOffsets[s * 2 + 1] = offsetB;

    const parity = (s & 1) === 0 ? 1 : -1;
    const laminaIndex = ((s % 5) - 2) * 0.44;
    const brightness = 0.64 + 0.36 * (1 - rNorm);
    const colR = Math.min(1, baseRgb[0] * brightness);
    const colG = Math.min(1, baseRgb[1] * brightness);
    const colB = Math.min(1, baseRgb[2] * brightness);

    for (let i = 0; i < stationCount; i++) {
      const p = sampled.points[i];
      const n = sampled.normals[i];
      const b = sampled.binormals[i];
      const u = sampled.uParams[i];

      // Taper tightly at optic-disc exit (u = 0) and open smoothly along nerve/tract toward LGN.
      const openRamp = Math.pow(smoothstep(0.0, 0.34, u), 0.85);
      const midSwell = 0.94 + 0.14 * Math.sin(Math.PI * u);
      const taper = 0.24 + 0.76 * openRamp * midSwell;

      let x = p[0] + (n[0] * offsetN + b[0] * offsetB) * taper;
      let y = p[1] + (n[1] * offsetN + b[1] * offsetB) * taper;
      let z = p[2] + (n[2] * offsetN + b[2] * offsetB) * taper;

      const dChi = dist3(p, chiasm);
      if (dChi < chiRadius) {
        const chiProx = smoothstep(chiRadius, 0, dChi);
        if (isCrossing) {
          // Alternating superior/inferior z laminar ribbons weaving through the chiasm.
          const weave = Math.sin(u * Math.PI * 3.0 + hemifieldPhase) * 0.26;
          z += chiProx * (laminaIndex + parity * 0.82 + weave);
          x += chiProx * unitN * 0.22;
        } else {
          // Uncrossed temporal fibers sweep smoothly along lateral chiasmal borders.
          const lateralSign = eyeSide !== 0
            ? eyeSide
            : (p[0] >= chiasm[0] ? 1 : -1);
          x += lateralSign * chiProx * (0.95 + 0.38 * Math.abs(unitN));
        }
      }

      tempPts[i * 3] = x;
      tempPts[i * 3 + 1] = y;
      tempPts[i * 3 + 2] = z;
    }

    const baseOut = s * safeSegments * 6;
    for (let i = 0; i < safeSegments; i++) {
      const i0 = i * 3;
      const i1 = (i + 1) * 3;
      const o = baseOut + i * 6;

      segmentPositions[o] = tempPts[i0];
      segmentPositions[o + 1] = tempPts[i0 + 1];
      segmentPositions[o + 2] = tempPts[i0 + 2];
      segmentPositions[o + 3] = tempPts[i1];
      segmentPositions[o + 4] = tempPts[i1 + 1];
      segmentPositions[o + 5] = tempPts[i1 + 2];

      segmentColors[o] = colR;
      segmentColors[o + 1] = colG;
      segmentColors[o + 2] = colB;
      segmentColors[o + 3] = colR;
      segmentColors[o + 4] = colG;
      segmentColors[o + 5] = colB;
    }
  }

  return {
    segmentPositions,
    segmentColors,
    strandCount: safeStrands,
    segments: safeSegments,
    strandOffsets,
  };
}

/**
 * Pure parametric geometry for a translucent saddle-shaped optic chiasm sheath
 * flaring gently along the 4 diagonal optic-nerve / optic-tract corners.
 */
export function sampleChiasmSheathGeometryData({
  centerMni = DEFAULT_CHIASM_MNI,
  radiusX = 5.4,
  radiusY = 4.0,
  radiusZ = 2.6,
  radialSegments = 28,
  tubularSegments = 16,
} = {}) {
  const center = readPoint3(centerMni) ?? [...DEFAULT_CHIASM_MNI];
  const rSegs = Math.max(8, Math.floor(Number.isFinite(radialSegments) ? radialSegments : 28));
  const tSegs = Math.max(6, Math.floor(Number.isFinite(tubularSegments) ? tubularSegments : 16));
  const rx = Math.max(EPS, Number.isFinite(radiusX) ? radiusX : 5.4);
  const ry = Math.max(EPS, Number.isFinite(radiusY) ? radiusY : 4.0);
  const rz = Math.max(EPS, Number.isFinite(radiusZ) ? radiusZ : 2.6);

  const cols = rSegs + 1;
  const rows = tSegs + 1;
  const vertCount = cols * rows;
  const positions = new Float32Array(vertCount * 3);
  const normals = new Float32Array(vertCount * 3);

  for (let row = 0; row < rows; row++) {
    const phi = (row / tSegs) * Math.PI;
    const sinPhi = Math.sin(phi);
    const cosPhi = Math.cos(phi);
    const eq = sinPhi * sinPhi;

    for (let col = 0; col < cols; col++) {
      // Snap seam column identically to column 0 for exact closure.
      const theta = (col % rSegs) / rSegs * Math.PI * 2;
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);

      // Four diagonal corners (theta = pi/4, 3pi/4, 5pi/4, 7pi/4) flare outward;
      // anterior/posterior midline saddles gently inward for a crisp X-sheath silhouette.
      const diagFlare = -Math.cos(4 * theta);
      const axisWaist = Math.cos(2 * theta);
      const xyFlare = 1 + eq * (0.28 * diagFlare + 0.08 * axisWaist);
      const zSaddle = 1 + 0.16 * eq * axisWaist;

      const idx = (row * cols + col) * 3;
      positions[idx] = center[0] + rx * xyFlare * sinPhi * cosT;
      positions[idx + 1] = center[1] + ry * xyFlare * sinPhi * sinT;
      positions[idx + 2] = center[2] + rz * zSaddle * cosPhi;
    }
  }

  const triList = [];
  for (let row = 0; row < tSegs; row++) {
    for (let col = 0; col < rSegs; col++) {
      const a = row * cols + col;
      const b = (row + 1) * cols + col;
      const c = (row + 1) * cols + (col + 1);
      const d = row * cols + (col + 1);
      // Skip degenerate cap slices at poles while keeping manifold coverage.
      if (row !== tSegs - 1) triList.push(a, b, c);
      if (row !== 0) triList.push(a, c, d);
    }
  }
  const indices = vertCount > 65535 ? new Uint32Array(triList) : new Uint16Array(triList);

  // Area-weighted outward vertex normals accumulated from consistently wound triangles.
  for (let t = 0; t < indices.length; t += 3) {
    const ia = indices[t] * 3;
    const ib = indices[t + 1] * 3;
    const ic = indices[t + 2] * 3;

    const abx = positions[ib] - positions[ia];
    const aby = positions[ib + 1] - positions[ia + 1];
    const abz = positions[ib + 2] - positions[ia + 2];

    const acx = positions[ic] - positions[ia];
    const acy = positions[ic + 1] - positions[ia + 1];
    const acz = positions[ic + 2] - positions[ia + 2];

    const nx = aby * acz - abz * acy;
    const ny = abz * acx - abx * acz;
    const nz = abx * acy - aby * acx;

    normals[ia] += nx;
    normals[ia + 1] += ny;
    normals[ia + 2] += nz;
    normals[ib] += nx;
    normals[ib + 1] += ny;
    normals[ib + 2] += nz;
    normals[ic] += nx;
    normals[ic + 1] += ny;
    normals[ic + 2] += nz;
  }

  // Average normals across the seam column so lighting wraps continuously.
  for (let row = 0; row < rows; row++) {
    const i0 = (row * cols) * 3;
    const i1 = (row * cols + rSegs) * 3;
    const nx = normals[i0] + normals[i1];
    const ny = normals[i0 + 1] + normals[i1 + 1];
    const nz = normals[i0 + 2] + normals[i1 + 2];
    normals[i0] = normals[i1] = nx;
    normals[i0 + 1] = normals[i1 + 1] = ny;
    normals[i0 + 2] = normals[i1 + 2] = nz;
  }

  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const idx = (row * cols + col) * 3;
      if (row === 0) {
        normals[idx] = 0;
        normals[idx + 1] = 0;
        normals[idx + 2] = 1;
        continue;
      }
      if (row === tSegs) {
        normals[idx] = 0;
        normals[idx + 1] = 0;
        normals[idx + 2] = -1;
        continue;
      }
      const nLen = Math.sqrt(
        normals[idx] * normals[idx]
        + normals[idx + 1] * normals[idx + 1]
        + normals[idx + 2] * normals[idx + 2],
      );
      if (nLen > EPS) {
        normals[idx] /= nLen;
        normals[idx + 1] /= nLen;
        normals[idx + 2] /= nLen;
      } else {
        const out = normalize3([
          positions[idx] - center[0],
          positions[idx + 1] - center[1],
          positions[idx + 2] - center[2],
        ], [0, 0, 1]);
        normals[idx] = out[0];
        normals[idx + 1] = out[1];
        normals[idx + 2] = out[2];
      }
    }
  }

  return { positions, normals, indices };
}
