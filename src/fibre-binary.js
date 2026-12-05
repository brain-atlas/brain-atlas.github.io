// Pure binary fibre buffer codecs (little-endian Int16/Uint16 in RAS+ mm).
// Zero Three.js or DOM dependencies; shared by the runtime loader and Node tests.

function requireBuffer(arrayBuffer, expectedBytes, label) {
  const bytes = arrayBuffer instanceof ArrayBuffer
    ? new Uint8Array(arrayBuffer)
    : ArrayBuffer.isView(arrayBuffer)
      ? new Uint8Array(arrayBuffer.buffer, arrayBuffer.byteOffset, arrayBuffer.byteLength)
      : null;
  if (!bytes) throw new TypeError(`${label} binary payload must be an ArrayBuffer or TypedArray`);
  if (bytes.byteLength !== expectedBytes) {
    throw new RangeError(`${label} binary byte length ${bytes.byteLength} !== expected ${expectedBytes}`);
  }
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

function readScaledInt16(view, byteOffset, count, scale) {
  const out = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    out[i] = view.getInt16(byteOffset + i * 2, true) * scale;
  }
  return out;
}

function readScaledUint16(view, byteOffset, count, scale) {
  const out = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    out[i] = view.getUint16(byteOffset + i * 2, true) * scale;
  }
  return out;
}

function roundDecimal(value, decimals) {
  const factor = 10 ** decimals;
  const rounded = Math.round(value * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function decimalsForScale(scale) {
  if (scale === 0.1) return 1;
  if (scale === 0.01) return 2;
  if (scale === 0.001) return 3;
  throw new RangeError(`unsupported quantization scale: ${scale}`);
}

function requireNonNegativeInt(value, label) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${label} must be a non-negative safe integer`);
  }
  return value;
}

function requirePositiveFinite(value, label) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new RangeError(`${label} must be a positive finite number`);
  }
  return value;
}

export function decodeOrFibres(manifest, arrayBuffer) {
  if (manifest?.format !== 'int16-ras-mm') throw new TypeError('unsupported OR binary format');
  const n = requireNonNegativeInt(manifest.n, 'or_fibres.n');
  const np = requireNonNegativeInt(manifest.np, 'or_fibres.np');
  const scale = requirePositiveFinite(manifest.scale, 'or_fibres.scale');
  const totalScalars = n * np * 3;
  if (!Number.isSafeInteger(totalScalars * 2)) throw new RangeError('or_fibres size overflows safe integer');
  const view = requireBuffer(arrayBuffer, totalScalars * 2, 'or_fibres');
  return {
    n,
    np,
    scale,
    coords: readScaledInt16(view, 0, totalScalars, scale),
  };
}

export function decodeTractFibres(manifest, arrayBuffer) {
  if (manifest?.format !== 'int16-ras-mm') throw new TypeError('unsupported tracts binary format');
  const scale = requirePositiveFinite(manifest.scale, 'tracts.scale');
  const { tracts } = manifest;
  if (!Array.isArray(tracts)) throw new TypeError('tracts manifest requires a tracts array');
  let totalPoints = 0;
  const spans = [];
  for (const [index, tract] of tracts.entries()) {
    const label = `tracts[${index}]`;
    const np = requireNonNegativeInt(tract?.np, `${label}.np`);
    const lCount = requireNonNegativeInt(tract?.counts?.L, `${label}.counts.L`);
    const rCount = requireNonNegativeInt(tract?.counts?.R, `${label}.counts.R`);
    const lOffset = requireNonNegativeInt(tract?.offsets?.L, `${label}.offsets.L`);
    const rOffset = requireNonNegativeInt(tract?.offsets?.R, `${label}.offsets.R`);
    const lPoints = lCount * np;
    const rPoints = rCount * np;
    totalPoints += lPoints + rPoints;
    if (!Number.isSafeInteger(totalPoints * 6)) throw new RangeError('tracts size overflows safe integer');
    if (lPoints > 0) spans.push({ start: lOffset, end: lOffset + lPoints, label: `${label}.L` });
    if (rPoints > 0) spans.push({ start: rOffset, end: rOffset + rPoints, label: `${label}.R` });
  }
  spans.sort((a, b) => a.start - b.start || a.end - b.end);
  for (let i = 0; i < spans.length; i++) {
    if (spans[i].end > totalPoints) {
      throw new RangeError(`${spans[i].label} offset range exceeds tracts binary buffer`);
    }
    if (i > 0 && spans[i].start < spans[i - 1].end) {
      throw new RangeError(`${spans[i].label} offset overlaps ${spans[i - 1].label}`);
    }
  }
  const view = requireBuffer(arrayBuffer, totalPoints * 3 * 2, 'tracts');
  return {
    scale,
    tracts: tracts.map((tract) => {
      const lScalars = tract.counts.L * tract.np * 3;
      const rScalars = tract.counts.R * tract.np * 3;
      return {
        ...tract,
        L: {
          count: tract.counts.L,
          np: tract.np,
          coords: readScaledInt16(view, tract.offsets.L * 3 * 2, lScalars, scale),
        },
        R: {
          count: tract.counts.R,
          np: tract.np,
          coords: readScaledInt16(view, tract.offsets.R * 3 * 2, rScalars, scale),
        },
      };
    }),
  };
}

export function decodeSwmFibres(manifest, arrayBuffer) {
  if (manifest?.format !== 'int16-ras-mm') throw new TypeError('unsupported SWM binary format');
  const n = requireNonNegativeInt(manifest.n, 'swm_fibres.n');
  const np = requireNonNegativeInt(manifest.np, 'swm_fibres.np');
  const scale = requirePositiveFinite(manifest.scale, 'swm_fibres.scale');
  const metricScale = requirePositiveFinite(manifest.metricScale ?? scale, 'swm_fibres.metricScale');
  const coordScalars = n * np * 3;
  const coordBytes = coordScalars * 2;
  const lenBytes = n * 2;
  const expectedBytes = coordBytes + lenBytes * 2;
  if (!Number.isSafeInteger(expectedBytes)) throw new RangeError('swm_fibres size overflows safe integer');
  const view = requireBuffer(arrayBuffer, expectedBytes, 'swm_fibres');
  return {
    n,
    np,
    scale,
    metricScale,
    coords: readScaledInt16(view, 0, coordScalars, scale),
    len: readScaledUint16(view, coordBytes, n, metricScale),
    lloc: readScaledUint16(view, coordBytes + lenBytes, n, metricScale),
  };
}

function flatCoordsToNested(coords, count, np, decimals) {
  const fibres = new Array(count);
  for (let f = 0; f < count; f++) {
    const pts = new Array(np);
    const base = f * np * 3;
    for (let p = 0; p < np; p++) {
      const o = base + p * 3;
      pts[p] = [
        roundDecimal(coords[o], decimals),
        roundDecimal(coords[o + 1], decimals),
        roundDecimal(coords[o + 2], decimals),
      ];
    }
    fibres[f] = pts;
  }
  return fibres;
}

export function reconstructOrJsonPayload(manifest, arrayBuffer) {
  const decoded = decodeOrFibres(manifest, arrayBuffer);
  const decimals = decimalsForScale(decoded.scale);
  return {
    n: decoded.n,
    np: decoded.np,
    fibres: flatCoordsToNested(decoded.coords, decoded.n, decoded.np, decimals),
  };
}

export function reconstructTractsJsonArray(manifest, arrayBuffer) {
  const decoded = decodeTractFibres(manifest, arrayBuffer);
  const decimals = decimalsForScale(decoded.scale);
  return decoded.tracts.map((tract) => ({
    id: tract.id,
    name: tract.name,
    stream: tract.stream,
    color: tract.color,
    np: tract.np,
    L: flatCoordsToNested(tract.L.coords, tract.L.count, tract.np, decimals),
    R: flatCoordsToNested(tract.R.coords, tract.R.count, tract.np, decimals),
  }));
}

export function reconstructSwmJsonPayload(manifest, arrayBuffer) {
  const decoded = decodeSwmFibres(manifest, arrayBuffer);
  const decimals = decimalsForScale(decoded.scale);
  const metricDecimals = decimalsForScale(decoded.metricScale);
  return {
    n: decoded.n,
    np: decoded.np,
    len: Array.from(decoded.len, (v) => roundDecimal(v, metricDecimals)),
    lloc: Array.from(decoded.lloc, (v) => roundDecimal(v, metricDecimals)),
    fibres: flatCoordsToNested(decoded.coords, decoded.n, decoded.np, decimals),
  };
}
