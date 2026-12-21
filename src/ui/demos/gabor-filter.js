// Pure zero-DOM 2D oriented Gabor filter and procedural frontal-face luminance template.

export const GABOR_BANDS = Object.freeze({
  lsf: Object.freeze({
    id: 'lsf',
    label: 'Low spatial frequency (LSF)',
    shortLabel: 'LSF',
    sigma: 0.38,
    cyclesPerUnit: 1.4,
    description: 'Coarse global luminance gradients and holistic facial silhouette.',
  }),
  msf: Object.freeze({
    id: 'msf',
    label: 'Medium spatial frequency (MSF)',
    shortLabel: 'MSF',
    sigma: 0.24,
    cyclesPerUnit: 2.8,
    description: 'Mid-scale contours, brow arches, eye sockets, and mouth shape.',
  }),
  hsf: Object.freeze({
    id: 'hsf',
    label: 'High spatial frequency (HSF)',
    shortLabel: 'HSF',
    sigma: 0.14,
    cyclesPerUnit: 5.2,
    description: 'Fine local edges, eyelashes, nostrils, and surface detail.',
  }),
});

export const GABOR_ORIENTATIONS = Object.freeze([0, 45, 90, 135]);

function clamp01(value) {
  return Math.max(0, Math.min(1, value));
}

function normalizeGridSize(gridSize) {
  if (typeof gridSize !== 'number' || !Number.isFinite(gridSize)) return 24;
  return Math.max(8, Math.min(48, Math.round(gridSize)));
}

function gaussian2(dx, dy, sx, sy) {
  return Math.exp(-0.5 * ((dx * dx) / (sx * sx) + (dy * dy) / (sy * sy)));
}

function round4(value) {
  return Math.round(value * 10000) / 10000;
}

export function buildProceduralFaceLuminance(gridSize = 24) {
  const n = normalizeGridSize(gridSize);
  const values = [];
  for (let row = 0; row < n; row++) {
    const y = -1 + ((row + 0.5) * 2) / n; // -1 top, +1 bottom
    for (let col = 0; col < n; col++) {
      const x = -1 + ((col + 0.5) * 2) / n; // -1 left, +1 right
      let lum = 0.16;

      // Soft skin oval centered slightly below top to leave crown space.
      const ovalDist = Math.hypot(x / 0.62, (y - 0.04) / 0.8);
      if (ovalDist < 1.12) {
        const mask = clamp01((1.08 - ovalDist) / 0.16);
        const lighting = 0.72 + 0.14 * (1 - Math.abs(x) * 0.9) - 0.12 * Math.max(0, y - 0.35);
        lum = lum * (1 - mask) + lighting * mask;
      }

      // Subtle dark hair crown frame.
      const hair = gaussian2(x, y + 0.66, 0.56, 0.22);
      lum -= 0.38 * hair;

      // Left & right eyebrows.
      lum -= 0.42 * gaussian2(x + 0.25, y + 0.26, 0.14, 0.045);
      lum -= 0.42 * gaussian2(x - 0.25, y + 0.26, 0.14, 0.045);

      // Eye sockets + sclera + dark iris/pupil.
      lum -= 0.16 * gaussian2(x + 0.24, y + 0.11, 0.13, 0.09);
      lum -= 0.16 * gaussian2(x - 0.24, y + 0.11, 0.13, 0.09);
      lum += 0.22 * gaussian2(x + 0.24, y + 0.10, 0.085, 0.048);
      lum += 0.22 * gaussian2(x - 0.24, y + 0.10, 0.085, 0.048);
      lum -= 0.68 * gaussian2(x + 0.24, y + 0.10, 0.042, 0.042);
      lum -= 0.68 * gaussian2(x - 0.24, y + 0.10, 0.042, 0.042);

      // Nose bridge highlight and dark nostrils.
      lum += 0.16 * gaussian2(x, y - 0.08, 0.05, 0.22);
      lum -= 0.32 * gaussian2(x + 0.07, y - 0.26, 0.045, 0.032);
      lum -= 0.32 * gaussian2(x - 0.07, y - 0.26, 0.045, 0.032);

      // Mouth slit and subtle chin shadow.
      lum -= 0.46 * gaussian2(x, y - 0.46, 0.22, 0.048);
      lum -= 0.12 * gaussian2(x, y - 0.68, 0.24, 0.09);

      values.push(round4(clamp01(lum)));
    }
  }
  return Object.freeze({
    gridSize: n,
    values: Object.freeze(values),
  });
}

function buildGaborKernel(kernelSize, bandInfo, orientationDeg) {
  const half = (kernelSize - 1) / 2;
  const theta = (orientationDeg * Math.PI) / 180;
  const cosT = Math.cos(theta);
  const sinT = Math.sin(theta);
  const raw = [];
  let sum = 0;

  for (let row = 0; row < kernelSize; row++) {
    const y = (row - half) / half;
    for (let col = 0; col < kernelSize; col++) {
      const x = (col - half) / half;
      const xPrime = x * cosT + y * sinT;
      const yPrime = -x * sinT + y * cosT;
      const env = Math.exp(-0.5 * (xPrime * xPrime + yPrime * yPrime) / (bandInfo.sigma * bandInfo.sigma));
      const carrier = Math.cos(2 * Math.PI * bandInfo.cyclesPerUnit * xPrime * 0.5);
      const val = env * carrier;
      raw.push(val);
      sum += val;
    }
  }

  // Zero-mean DC correction so uniform luminance produces zero response.
  const mean = sum / raw.length;
  let maxAbs = 0;
  let absSum = 0;
  const centered = raw.map((val) => {
    const v = val - mean;
    const a = Math.abs(v);
    if (a > maxAbs) maxAbs = a;
    absSum += a;
    return v;
  });

  const normScale = maxAbs > 0 ? 1 / maxAbs : 1;
  const l1Scale = absSum > 0 ? 1 / absSum : 1;
  const displayValues = centered.map((v) => round4(v * normScale));
  const convWeights = centered.map((v) => v * l1Scale);

  const centerRow = Math.floor(kernelSize / 2);
  const centerSlice = displayValues.slice(centerRow * kernelSize, (centerRow + 1) * kernelSize);

  return {
    kernelSize,
    displayValues: Object.freeze(displayValues),
    convWeights,
    centerSlice: Object.freeze(centerSlice),
  };
}

export function evaluateGaborFilter({
  band = 'lsf',
  orientationDeg = 90,
  gridSize = 24,
} = {}) {
  if (!Object.hasOwn(GABOR_BANDS, band)) {
    throw new RangeError(`unsupported Gabor band: ${band}`);
  }
  if (!GABOR_ORIENTATIONS.includes(orientationDeg)) {
    throw new RangeError(`unsupported Gabor orientationDeg: ${orientationDeg}`);
  }

  const bandInfo = GABOR_BANDS[band];
  const n = normalizeGridSize(gridSize);
  const face = buildProceduralFaceLuminance(n);
  const kernelSize = 11;
  const halfK = Math.floor(kernelSize / 2);
  const kernel = buildGaborKernel(kernelSize, bandInfo, orientationDeg);

  // 2D convolution with edge clamping.
  const rawResponse = new Array(n * n);
  let maxAbs = 0;
  for (let row = 0; row < n; row++) {
    for (let col = 0; col < n; col++) {
      let acc = 0;
      for (let kr = 0; kr < kernelSize; kr++) {
        const sr = Math.max(0, Math.min(n - 1, row + kr - halfK));
        for (let kc = 0; kc < kernelSize; kc++) {
          const sc = Math.max(0, Math.min(n - 1, col + kc - halfK));
          acc += face.values[sr * n + sc] * kernel.convWeights[kr * kernelSize + kc];
        }
      }
      rawResponse[row * n + col] = acc;
      const a = Math.abs(acc);
      if (a > maxAbs) maxAbs = a;
    }
  }

  const scale = maxAbs > 1e-9 ? 1 / maxAbs : 0;
  let sumAbs = 0;
  let sumSq = 0;
  let activeCount = 0;
  const responseValues = rawResponse.map((val) => {
    const normalized = Math.max(-1, Math.min(1, val * scale));
    const a = Math.abs(normalized);
    sumAbs += a;
    sumSq += normalized * normalized;
    if (a >= 0.25) activeCount++;
    return round4(normalized);
  });

  const total = responseValues.length;
  const energySummary = Object.freeze({
    meanAbs: round4(sumAbs / total),
    peakAbs: round4(maxAbs),
    rms: round4(Math.sqrt(sumSq / total)),
    activeRatio: round4(activeCount / total),
  });

  return Object.freeze({
    band,
    orientationDeg,
    gridSize: n,
    bandInfo,
    kernel: Object.freeze({
      size: kernelSize,
      values: kernel.displayValues,
    }),
    centerSlice: kernel.centerSlice,
    face,
    response: Object.freeze({
      gridSize: n,
      values: Object.freeze(responseValues),
    }),
    energySummary,
  });
}
