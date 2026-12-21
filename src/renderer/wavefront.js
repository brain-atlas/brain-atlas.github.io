function isFinitePoint3(point) {
  return Array.isArray(point)
    && point.length >= 3
    && Number.isFinite(point[0])
    && Number.isFinite(point[1])
    && Number.isFinite(point[2]);
}

function squaredDistance3(a, b) {
  const dx = a[0] - b[0];
  const dy = a[1] - b[1];
  const dz = a[2] - b[2];
  return dx * dx + dy * dy + dz * dz;
}

function clamp01(value) {
  if (!Number.isFinite(value)) return 0;
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

function profileEndpoints(profile) {
  if (!profile || typeof profile !== 'object') return null;
  if (isFinitePoint3(profile.startPoint) && isFinitePoint3(profile.endPoint)) {
    return { start: profile.startPoint, end: profile.endPoint };
  }
  if (Array.isArray(profile.points) && profile.points.length >= 2) {
    const start = profile.points[0];
    const end = profile.points[profile.points.length - 1];
    if (isFinitePoint3(start) && isFinitePoint3(end)) return { start, end };
  }
  if (profile.flatCoords instanceof Float32Array && Number.isInteger(profile.pointCount) && profile.pointCount >= 2) {
    const last = (profile.pointCount - 1) * 3;
    const fc = profile.flatCoords;
    if (last + 2 < fc.length) {
      const start = [fc[0], fc[1], fc[2]];
      const end = [fc[last], fc[last + 1], fc[last + 2]];
      if (isFinitePoint3(start) && isFinitePoint3(end)) return { start, end };
    }
  }
  return null;
}

/**
 * Deterministic strided sampling over finite XYZ vertices in MNI mm.
 */
export function sampleMeshVerticesDeterministic(positions, maxSamples = 96) {
  const empty = { positions: new Float32Array(0), count: 0, centroid: [0, 0, 0] };
  if (!positions || typeof positions.length !== 'number' || positions.length < 3) {
    return empty;
  }
  const limit = Math.max(0, Math.floor(Number.isFinite(maxSamples) ? maxSamples : 96));
  const totalVertices = Math.floor(positions.length / 3);
  let finiteCount = 0;
  let sumX = 0;
  let sumY = 0;
  let sumZ = 0;

  for (let i = 0; i < totalVertices; i++) {
    const base = i * 3;
    const x = positions[base];
    const y = positions[base + 1];
    const z = positions[base + 2];
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
    finiteCount++;
    sumX += x;
    sumY += y;
    sumZ += z;
  }

  if (finiteCount === 0) return empty;
  const centroid = [sumX / finiteCount, sumY / finiteCount, sumZ / finiteCount];
  if (limit === 0) {
    return { positions: new Float32Array(0), count: 0, centroid };
  }

  const outCount = Math.min(finiteCount, limit);
  const out = new Float32Array(outCount * 3);

  // Pick deterministic sorted indices into the finite-vertex sequence.
  let nextPick = 0;
  let targetFiniteIdx = outCount === finiteCount ? 0 : Math.floor((nextPick * finiteCount) / outCount);
  let seenFinite = 0;

  for (let i = 0; i < totalVertices && nextPick < outCount; i++) {
    const base = i * 3;
    const x = positions[base];
    const y = positions[base + 1];
    const z = positions[base + 2];
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
    if (seenFinite === targetFiniteIdx) {
      const dst = nextPick * 3;
      out[dst] = x;
      out[dst + 1] = y;
      out[dst + 2] = z;
      nextPick++;
      targetFiniteIdx = outCount === finiteCount
        ? nextPick
        : Math.floor((nextPick * finiteCount) / outCount);
    }
    seenFinite++;
  }

  return { positions: out, count: nextPick, centroid };
}

/**
 * Project sampled XYZ vertices onto normalized wave coordinates v in [0, 1]
 * along entryMni -> exitMni, falling back to normalized radial distance from
 * the sampled centroid when the axis is missing or degenerate.
 */
export function projectVerticesAlongAxis(sampledPositions, entryMni, exitMni) {
  if (!sampledPositions || typeof sampledPositions.length !== 'number' || sampledPositions.length < 3) {
    return new Float32Array(0);
  }
  const count = Math.floor(sampledPositions.length / 3);
  const out = new Float32Array(count);

  if (isFinitePoint3(entryMni) && isFinitePoint3(exitMni)) {
    const dx = exitMni[0] - entryMni[0];
    const dy = exitMni[1] - entryMni[1];
    const dz = exitMni[2] - entryMni[2];
    const len = Math.hypot(dx, dy, dz);
    if (len > 1e-4) {
      const ux = dx / len;
      const uy = dy / len;
      const uz = dz / len;
      let minP = Infinity;
      let maxP = -Infinity;
      for (let i = 0; i < count; i++) {
        const base = i * 3;
        const p = (sampledPositions[base] - entryMni[0]) * ux
          + (sampledPositions[base + 1] - entryMni[1]) * uy
          + (sampledPositions[base + 2] - entryMni[2]) * uz;
        out[i] = p;
        if (p < minP) minP = p;
        if (p > maxP) maxP = p;
      }
      const span = maxP - minP;
      if (span > 1e-6) {
        for (let i = 0; i < count; i++) {
          out[i] = clamp01((out[i] - minP) / span);
        }
      } else {
        out.fill(0.5);
      }
      return out;
    }
  }

  // Fallback: normalized radial distance from sampled centroid.
  let sumX = 0;
  let sumY = 0;
  let sumZ = 0;
  for (let i = 0; i < count; i++) {
    const base = i * 3;
    sumX += sampledPositions[base];
    sumY += sampledPositions[base + 1];
    sumZ += sampledPositions[base + 2];
  }
  const cx = sumX / count;
  const cy = sumY / count;
  const cz = sumZ / count;
  let maxR = 0;
  for (let i = 0; i < count; i++) {
    const base = i * 3;
    const r = Math.hypot(
      sampledPositions[base] - cx,
      sampledPositions[base + 1] - cy,
      sampledPositions[base + 2] - cz,
    );
    out[i] = r;
    if (r > maxR) maxR = r;
  }
  if (maxR > 1e-6) {
    for (let i = 0; i < count; i++) {
      out[i] = clamp01(out[i] / maxR);
    }
  } else {
    out.fill(0.5);
  }
  return out;
}

/**
 * Smooth Gaussian waveband intensity clamped to [0, 1].
 */
export function evaluateWavebandIntensity(v, progress, width = 0.22) {
  if (!Number.isFinite(v) || !Number.isFinite(progress) || !Number.isFinite(width) || width <= 0) {
    return 0;
  }
  const z = (v - progress) / width;
  return clamp01(Math.exp(-0.5 * z * z));
}

/**
 * Restrict cascade bridge-orientation centroids strictly to Jülich MPM region
 * entities so tracts, SWM, cortex, labels, and schematic pathways never supply
 * arbitrary or storage-order-dependent stage anchors.
 */
export function isCascadeCentroidEntity(entity) {
  return Boolean(entity && entity.renderer?.kind === 'region');
}

/**
 * Compare squared distance of contour endpoints against fromCentroidMni and
 * toCentroidMni so packets always traverse from -> to regardless of storage order.
 */
export function orientContourForward(profile, fromCentroidMni, toCentroidMni) {
  const endpoints = profileEndpoints(profile);
  if (!endpoints) return Object.freeze({ oriented: false, reverse: false });
  const hasFrom = isFinitePoint3(fromCentroidMni);
  const hasTo = isFinitePoint3(toCentroidMni);
  if (!hasFrom && !hasTo) return Object.freeze({ oriented: false, reverse: false });

  let forwardScore = 0;
  let reverseScore = 0;
  if (hasFrom) {
    forwardScore += squaredDistance3(endpoints.start, fromCentroidMni);
    reverseScore += squaredDistance3(endpoints.end, fromCentroidMni);
  }
  if (hasTo) {
    forwardScore += squaredDistance3(endpoints.end, toCentroidMni);
    reverseScore += squaredDistance3(endpoints.start, toCentroidMni);
  }
  if (!Number.isFinite(forwardScore) || !Number.isFinite(reverseScore)) {
    return Object.freeze({ oriented: false, reverse: false });
  }
  const eps = 1e-9 * Math.max(1, forwardScore, reverseScore);
  if (Math.abs(reverseScore - forwardScore) <= eps) {
    return Object.freeze({ oriented: false, reverse: false });
  }
  return Object.freeze({ oriented: true, reverse: reverseScore < forwardScore });
}

/**
 * Sample synchronized burst packet dots along deterministically strided bridge contours.
 */
export function sampleBridgePacketDots(profiles, {
  progress = 0,
  intensity = 0,
  fromCentroid = null,
  toCentroid = null,
  maxContours = 18,
  tailDots = 3,
  tailStep = 0.045,
  sampleContourDistanceFn,
} = {}) {
  const empty = { positions: new Float32Array(0), intensities: new Float32Array(0), count: 0 };
  if (
    !Array.isArray(profiles)
    || profiles.length === 0
    || !Number.isFinite(progress)
    || !Number.isFinite(intensity)
    || intensity <= 0
    || typeof sampleContourDistanceFn !== 'function'
  ) {
    return empty;
  }

  const validProfiles = [];
  for (let i = 0; i < profiles.length; i++) {
    const profile = profiles[i];
    if (profile && Number.isFinite(profile.lengthMm) && profile.lengthMm > 0) {
      validProfiles.push(profile);
    }
  }
  if (validProfiles.length === 0) return empty;

  const safeMaxContours = Math.max(0, Math.floor(Number.isFinite(maxContours) ? maxContours : 18));
  const safeTailDots = Math.max(1, Math.floor(Number.isFinite(tailDots) ? tailDots : 3));
  const safeTailStep = Number.isFinite(tailStep) && tailStep >= 0 ? tailStep : 0.045;
  if (safeMaxContours === 0) return empty;

  const selectedCount = Math.min(validProfiles.length, safeMaxContours);
  const maxDots = selectedCount * safeTailDots;
  const positions = new Float32Array(maxDots * 3);
  const intensities = new Float32Array(maxDots);
  let count = 0;

  for (let k = 0; k < selectedCount; k++) {
    const profileIndex = selectedCount === validProfiles.length
      ? k
      : Math.floor((k * validProfiles.length) / selectedCount);
    const profile = validProfiles[profileIndex];
    const orientation = orientContourForward(profile, fromCentroid, toCentroid);
    if (!orientation.oriented) continue;
    const { reverse } = orientation;

    for (let t = 0; t < safeTailDots; t++) {
      const frac = progress - t * safeTailStep;
      if (frac < 0 || frac > 1) continue;
      const distanceMm = frac * profile.lengthMm;
      sampleContourDistanceFn(profile, distanceMm, {
        reverse,
        wrap: false,
        target: positions,
        offset: count * 3,
      });
      const tailFalloff = safeTailDots === 1 ? 1 : (1 - (t / safeTailDots) * 0.72);
      intensities[count] = clamp01(intensity * tailFalloff);
      count++;
    }
  }

  return {
    positions: count < maxDots ? positions.subarray(0, count * 3) : positions,
    intensities: count < maxDots ? intensities.subarray(0, count) : intensities,
    count,
  };
}
