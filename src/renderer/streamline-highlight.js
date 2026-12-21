// Pure-JS local streamline segment highlighter with smooth Gaussian radial weights.
// Zero Three.js and zero DOM imports. Supports both polyline arrays (FIB[h]) and
// flat { count, np, coords, mask } buffers (tractsById[id][h]).

function clamp01(x) {
  return x <= 0 ? 0 : x >= 1 ? 1 : x;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function emptyResult() {
  return {
    positions: new Float32Array(0),
    colors: new Float32Array(0),
    segmentCount: 0,
  };
}

function readPoint3(pt) {
  if (!pt) return null;
  const x = Array.isArray(pt) || ArrayBuffer.isView(pt) ? pt[0] : pt.x;
  const y = Array.isArray(pt) || ArrayBuffer.isView(pt) ? pt[1] : pt.y;
  const z = Array.isArray(pt) || ArrayBuffer.isView(pt) ? pt[2] : pt.z;
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return null;
  return [x, y, z];
}

function normalizeColorRgb(colorRgb) {
  if (Array.isArray(colorRgb) || ArrayBuffer.isView(colorRgb)) {
    const r = Number(colorRgb[0]);
    const g = Number(colorRgb[1]);
    const b = Number(colorRgb[2]);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return [clamp01(r), clamp01(g), clamp01(b)];
    }
  }
  return [1, 0.65, 0.3];
}

/**
 * Extract streamline LineSegments strictly within radiusMm of centerMni, weighted
 * smoothly at both endpoints by a Gaussian radial falloff (sigma = radiusMm * 0.45)
 * tapered smoothly to zero at radiusMm. When a finite maxSegments cap is smaller than
 * the qualifying segment count, uses deterministic two-pass uniform striding rather
 * than array-order prefix truncation.
 */
export function extractHighlightedStreamlineSegments(
  source,
  {
    centerMni,
    radiusMm,
    colorRgb = [1, 0.65, 0.3],
    maxSegments = Infinity,
    mask = null,
  } = {},
) {
  const center = readPoint3(centerMni);
  let cap = Infinity;
  if (maxSegments !== undefined && maxSegments !== Infinity) {
    if (!Number.isFinite(maxSegments)) return emptyResult();
    cap = Math.floor(maxSegments);
    if (cap <= 0) return emptyResult();
  }
  if (!source || !center || !Number.isFinite(radiusMm) || radiusMm <= 0) {
    return emptyResult();
  }

  const [cr, cg, cb] = normalizeColorRgb(colorRgb);
  const cx = center[0];
  const cy = center[1];
  const cz = center[2];
  const radiusSq = radiusMm * radiusMm;
  const sigma = radiusMm * 0.45;
  const invTwoSigmaSq = 1 / (2 * sigma * sigma);

  const isPolylineArray = Array.isArray(source);
  const isFlatSource = !isPolylineArray
    && typeof source === 'object'
    && Number.isFinite(source.count)
    && Number.isFinite(source.np)
    && source.coords
    && source.coords.length >= 0;

  if (!isPolylineArray && !isFlatSource) return emptyResult();

  const forEachQualifyingSegment = (visit) => {
    const check = (x0, y0, z0, x1, y1, z1) => {
      if (
        !Number.isFinite(x0) || !Number.isFinite(y0) || !Number.isFinite(z0)
        || !Number.isFinite(x1) || !Number.isFinite(y1) || !Number.isFinite(z1)
      ) {
        return;
      }
      const mx = 0.5 * (x0 + x1) - cx;
      const my = 0.5 * (y0 + y1) - cy;
      const mz = 0.5 * (z0 + z1) - cz;
      if (mx * mx + my * my + mz * mz >= radiusSq) return;
      visit(x0, y0, z0, x1, y1, z1);
    };

    if (isPolylineArray) {
      const activeMask = mask;
      for (let s = 0; s < source.length; s++) {
        if (activeMask && s < activeMask.length && !activeMask[s]) continue;
        const line = source[s];
        if (!Array.isArray(line) || line.length < 2) continue;
        let prev = readPoint3(line[0]);
        for (let i = 1; i < line.length; i++) {
          const curr = readPoint3(line[i]);
          if (prev && curr) {
            check(prev[0], prev[1], prev[2], curr[0], curr[1], curr[2]);
          }
          prev = curr;
        }
      }
      return;
    }

    const count = Math.max(0, Math.floor(source.count));
    const np = Math.max(0, Math.floor(source.np));
    const coords = source.coords;
    const activeMask = mask ?? source.mask ?? null;
    if (np < 2 || coords.length < count * np * 3) return;
    const stride = np * 3;
    for (let s = 0; s < count; s++) {
      if (activeMask && s < activeMask.length && !activeMask[s]) continue;
      const base = s * stride;
      for (let i = 0; i < np - 1; i++) {
        const o = base + i * 3;
        check(
          coords[o], coords[o + 1], coords[o + 2],
          coords[o + 3], coords[o + 4], coords[o + 5],
        );
      }
    }
  };

  let qualifyingCount = 0;
  forEachQualifyingSegment(() => { qualifyingCount++; });
  if (qualifyingCount === 0) return emptyResult();

  const outCount = Math.min(qualifyingCount, cap);
  const posBuf = new Float32Array(outCount * 6);
  const colBuf = new Float32Array(outCount * 6);
  const striding = outCount < qualifyingCount;

  const radialWeight = (distSq) => {
    const d = Math.sqrt(distSq);
    const ratio = d / radiusMm;
    if (ratio >= 1) return 0;
    return clamp01(Math.exp(-distSq * invTwoSigmaSq) * smoothstep(1, 0.7, ratio));
  };

  let qIndex = 0;
  let writeSlot = 0;
  let nextPick = 0;
  forEachQualifyingSegment((x0, y0, z0, x1, y1, z1) => {
    const curQ = qIndex++;
    if (writeSlot >= outCount) return;
    if (striding) {
      if (curQ !== nextPick) return;
      nextPick = writeSlot + 1 < outCount
        ? Math.floor(((writeSlot + 1) * qualifyingCount) / outCount)
        : qualifyingCount;
    }

    const dx0 = x0 - cx;
    const dy0 = y0 - cy;
    const dz0 = z0 - cz;
    const dx1 = x1 - cx;
    const dy1 = y1 - cy;
    const dz1 = z1 - cz;
    const w0 = radialWeight(dx0 * dx0 + dy0 * dy0 + dz0 * dz0);
    const w1 = radialWeight(dx1 * dx1 + dy1 * dy1 + dz1 * dz1);

    const o = writeSlot * 6;
    posBuf[o] = x0;
    posBuf[o + 1] = y0;
    posBuf[o + 2] = z0;
    posBuf[o + 3] = x1;
    posBuf[o + 4] = y1;
    posBuf[o + 5] = z1;

    colBuf[o] = cr * w0;
    colBuf[o + 1] = cg * w0;
    colBuf[o + 2] = cb * w0;
    colBuf[o + 3] = cr * w1;
    colBuf[o + 4] = cg * w1;
    colBuf[o + 5] = cb * w1;
    writeSlot++;
  });

  return {
    positions: posBuf,
    colors: colBuf,
    segmentCount: writeSlot,
  };
}
