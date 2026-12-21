// Pure zero-DOM Schwartz complex-log retinotopic V1 cortical magnification model.
// Maps left visual hemifield -> right V1 and right visual hemifield -> left V1
// via w = log(z + a), with vertical calcarine-bank inversion.

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function normalizeFixation(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  const clamped = clamp(value, -1, 1);
  const rounded = Math.round(clamped * 1000) / 1000;
  return rounded === 0 ? 0 : rounded;
}

function normalizeGridSize(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 10;
  return Math.max(4, Math.min(24, Math.round(value)));
}

function round4(value) {
  return Math.round(value * 10000) / 10000;
}

const SCHWARTZ_A = 0.45;
const MAX_U = Math.log(Math.hypot(2 + SCHWARTZ_A, 2)) - Math.log(SCHWARTZ_A);
const MAX_V = Math.PI / 2;

function mapPointToCortex(vx, vy, fixationX, fixationY) {
  // Visual-field coordinates relative to current fixation.
  const rx = vx - fixationX;
  const ry = vy - fixationY;
  const eccentricity = Math.hypot(rx, ry);
  const absRx = Math.abs(rx);
  // Complex-log conformal map: z = |rx| + i * (-ry) so upper visual field (ry > 0)
  // lands on negative v (lower calcarine bank) and lower field lands on positive v (upper bank).
  const realPart = absRx + SCHWARTZ_A;
  const imagPart = -ry;
  const u = Math.log(Math.hypot(realPart, imagPart)) - Math.log(SCHWARTZ_A);
  const v = Math.atan2(imagPart, realPart);

  // Relative linear cortical magnification M(r) = a / (r + a), normalized to 1 at fovea.
  const linearMag = SCHWARTZ_A / (eccentricity + SCHWARTZ_A);
  // Areal magnification M^2(r) normalized to fovea.
  const arealMag = linearMag * linearMag;
  const acuity = clamp(1 / (1 + 2.6 * eccentricity), 0.08, 1);
  const chroma = clamp(1 / (1 + 1.8 * eccentricity * eccentricity), 0.15, 1);
  const calcarineBank = ry > 1e-6
    ? 'lower-calcarine'
    : ry < -1e-6
      ? 'upper-calcarine'
      : 'horizontal-meridian';

  return Object.freeze({
    vx: round4(vx),
    vy: round4(vy),
    rx: round4(rx),
    ry: round4(ry),
    u: round4(u),
    v: round4(v),
    uNorm: round4(clamp(u / MAX_U, 0, 1)),
    vNorm: round4(clamp((v + MAX_V) / (2 * MAX_V), 0, 1)),
    eccentricity: round4(eccentricity),
    magnification: round4(linearMag),
    arealMagnification: round4(arealMag),
    acuity: round4(acuity),
    chroma: round4(chroma),
    calcarineBank,
  });
}

function buildHemifieldMap({
  hemisphere,
  visualHemifield,
  xStart,
  xEnd,
  fixationX,
  fixationY,
  halfSteps,
  rowSteps,
}) {
  const horizontalLines = [];
  for (let row = 0; row <= rowSteps; row++) {
    const vy = -1 + (2 * row) / rowSteps;
    const pts = [];
    for (let col = 0; col <= halfSteps; col++) {
      const vx = xStart + ((xEnd - xStart) * col) / halfSteps;
      pts.push(mapPointToCortex(vx, vy, fixationX, fixationY));
    }
    horizontalLines.push(Object.freeze(pts));
  }

  const verticalLines = [];
  for (let col = 0; col <= halfSteps; col++) {
    const vx = xStart + ((xEnd - xStart) * col) / halfSteps;
    const pts = [];
    for (let row = 0; row <= rowSteps; row++) {
      const vy = -1 + (2 * row) / rowSteps;
      pts.push(mapPointToCortex(vx, vy, fixationX, fixationY));
    }
    verticalLines.push(Object.freeze(pts));
  }

  return Object.freeze({
    hemisphere,
    visualHemifield,
    horizontalLines: Object.freeze(horizontalLines),
    verticalLines: Object.freeze(verticalLines),
  });
}

export function evaluateRetinotopicV1Warp({
  fixationX = 0,
  fixationY = 0,
  gridSize = 10,
} = {}) {
  const fx = normalizeFixation(fixationX);
  const fy = normalizeFixation(fixationY);
  const size = normalizeGridSize(gridSize);
  const halfSteps = Math.max(2, Math.round(size / 2));

  // Separate Schwartz maps per hemifield so the vertical meridian splits cleanly
  // between right V1 (left visual hemifield) and left V1 (right visual hemifield).
  const leftHemifieldToRightV1 = buildHemifieldMap({
    hemisphere: 'right',
    visualHemifield: 'left',
    xStart: -1,
    xEnd: fx,
    fixationX: fx,
    fixationY: fy,
    halfSteps,
    rowSteps: size,
  });

  const rightHemifieldToLeftV1 = buildHemifieldMap({
    hemisphere: 'left',
    visualHemifield: 'right',
    xStart: fx,
    xEnd: 1,
    fixationX: fx,
    fixationY: fy,
    halfSteps,
    rowSteps: size,
  });

  // Compute central foveal share (r <= 0.30) via fixed 64x64 midpoint integration
  // of the plotted complex-log Jacobian area factor J = a^2 / ((|rx| + a)^2 + ry^2),
  // independent of display gridSize so small fixation shifts vary smoothly.
  const intSteps = 64;
  let fovealArea = 0;
  let totalArea = 0;
  for (let iy = 0; iy < intSteps; iy++) {
    const vy = -1 + ((iy + 0.5) * 2) / intSteps;
    const ry = vy - fy;
    for (let ix = 0; ix < intSteps; ix++) {
      const vx = -1 + ((ix + 0.5) * 2) / intSteps;
      const rx = vx - fx;
      const absRx = Math.abs(rx);
      const jacobian = (SCHWARTZ_A * SCHWARTZ_A) / ((absRx + SCHWARTZ_A) * (absRx + SCHWARTZ_A) + ry * ry);
      totalArea += jacobian;
      if (Math.hypot(rx, ry) <= 0.3) fovealArea += jacobian;
    }
  }

  const cells = [];
  for (let row = 0; row < size; row++) {
    const vy = -1 + ((row + 0.5) * 2) / size;
    for (let col = 0; col < size; col++) {
      const vx = -1 + ((col + 0.5) * 2) / size;
      const mapped = mapPointToCortex(vx, vy, fx, fy);
      const targetHemisphere = mapped.rx < 0 ? 'right' : 'left';
      cells.push(Object.freeze({
        row,
        col,
        targetHemisphere,
        ...mapped,
      }));
    }
  }

  const fovealMagnificationPct = totalArea > 0
    ? Math.round((fovealArea / totalArea) * 1000) / 10
    : 0;
  const peripheralMag = SCHWARTZ_A / (1 + SCHWARTZ_A);
  const peripheralCompressionRatio = Math.round((1 / peripheralMag) * 100) / 100;
  const edgeAcuity = round4(clamp(1 / (1 + 2.6 * 1.0), 0.08, 1));
  const edgeChroma = round4(clamp(1 / (1 + 1.8 * 1.0), 0.15, 1));

  return Object.freeze({
    fixation: Object.freeze({ x: fx, y: fy }),
    gridSize: size,
    schwartzA: SCHWARTZ_A,
    fovealMagnificationPct,
    peripheralCompressionRatio,
    compressionReference: 'Fovea (r = 0) vs. field edge (r = 1.0)',
    edgeAcuity,
    edgeChroma,
    inversionNote: 'Upper visual field projects to the lower calcarine bank; lower visual field projects to the upper bank.',
    leftHemifieldToRightV1,
    rightHemifieldToLeftV1,
    cells: Object.freeze(cells),
  });
}

// Projects a mapped cortical point into SVG space with vertical calcarine inversion:
// v < 0 (upper visual field -> lower calcarine bank) renders near the BOTTOM (larger y);
// v > 0 (lower visual field -> upper calcarine bank) renders near the TOP (smaller y).
export function projectRetinotopicV1Point(point, {
  hemisphere,
  xPole,
  xSpan,
  yTop,
  ySpan,
} = {}) {
  const safePoint = point && typeof point === 'object' ? point : {};
  const uNorm = Number.isFinite(safePoint.uNorm) ? clamp(safePoint.uNorm, 0, 1) : 0;
  const vNorm = Number.isFinite(safePoint.vNorm) ? clamp(safePoint.vNorm, 0, 1) : 0.5;
  const pole = Number.isFinite(xPole) ? xPole : 0;
  const spanX = Number.isFinite(xSpan) ? xSpan : 0;
  const top = Number.isFinite(yTop) ? yTop : 0;
  const spanY = Number.isFinite(ySpan) ? ySpan : 0;
  const x = hemisphere === 'right'
    ? pole - uNorm * spanX
    : pole + uNorm * spanX;
  const y = top + spanY * (1 - vNorm);
  return { x, y };
}
