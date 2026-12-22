const CENTER_RADIUS = 0.38;
const SURROUND_RADIUS = 0.92;

function circleAreaOverlap(diskRadius, stimulusRadius) {
  if (stimulusRadius <= 0 || diskRadius <= 0) return 0;
  return Math.min(1, (stimulusRadius * stimulusRadius) / (diskRadius * diskRadius));
}

function halfPlaneCircleOverlap(radius, xCutoff) {
  // Fraction of disk of given radius covered by x <= xCutoff.
  if (xCutoff <= -radius) return 0;
  if (xCutoff >= radius) return 1;
  const ratio = xCutoff / radius;
  const theta = Math.acos(-ratio);
  const coveredArea = radius * radius * (theta - Math.sin(theta) * Math.cos(theta));
  return Math.max(0, Math.min(1, coveredArea / (Math.PI * radius * radius)));
}

function buildSpikeTicks(ratePct, { seedOffset = 0 } = {}) {
  // Deterministic qualitative spike train across a normalized 0..100 interval.
  const count = Math.max(1, Math.round((ratePct / 100) * 18));
  if (count === 1) return Object.freeze([50]);
  const ticks = [];
  for (let i = 0; i < count; i++) {
    const base = ((i + 0.5) / count) * 92 + 4;
    const jitter = Math.sin(i * 2.1 + seedOffset) * 1.4;
    ticks.push(Math.round(Math.max(3, Math.min(97, base + jitter)) * 10) / 10);
  }
  return Object.freeze(ticks);
}

export function evaluateReceptiveField({
  cellType = 'on-center',
  stimulus = 'spot',
  levelPct = 38,
} = {}) {
  if (cellType !== 'on-center' && cellType !== 'off-center') {
    throw new RangeError(`unsupported cellType: ${cellType}`);
  }
  if (stimulus !== 'spot' && stimulus !== 'edge') {
    throw new RangeError(`unsupported stimulus: ${stimulus}`);
  }
  const clampedPct = Math.max(0, Math.min(100, Number(levelPct) || 0));

  let centerLit = 0;
  let surroundLit = 0;
  if (stimulus === 'spot') {
    const spotRadius = clampedPct / 100;
    const centerArea = Math.PI * CENTER_RADIUS * CENTER_RADIUS;
    const outerArea = Math.PI * SURROUND_RADIUS * SURROUND_RADIUS;
    const surroundArea = outerArea - centerArea;

    centerLit = circleAreaOverlap(CENTER_RADIUS, spotRadius);
    const coveredCenter = centerLit * centerArea;
    const coveredOuter = circleAreaOverlap(SURROUND_RADIUS, spotRadius) * outerArea;
    surroundLit = Math.max(0, Math.min(1, (coveredOuter - coveredCenter) / surroundArea));
  } else {
    const xCutoff = -1 + 2 * (clampedPct / 100);
    const centerArea = Math.PI * CENTER_RADIUS * CENTER_RADIUS;
    const outerArea = Math.PI * SURROUND_RADIUS * SURROUND_RADIUS;
    const surroundArea = outerArea - centerArea;

    centerLit = halfPlaneCircleOverlap(CENTER_RADIUS, xCutoff);
    const coveredCenter = centerLit * centerArea;
    const coveredOuter = halfPlaneCircleOverlap(SURROUND_RADIUS, xCutoff) * outerArea;
    surroundLit = Math.max(0, Math.min(1, (coveredOuter - coveredCenter) / surroundArea));
  }

  const polarity = cellType === 'on-center' ? 1 : -1;
  const rawContrast = centerLit - 0.85 * surroundLit;
  const netDrive = polarity * rawContrast;
  const ratePct = Math.max(2, Math.min(100, Math.round(35 + netDrive * 65)));

  let stateLabel;
  if (centerLit < 0.05 && surroundLit < 0.05) {
    stateLabel = 'Darkness · tonic baseline';
  } else if (centerLit > 0.88 && surroundLit > 0.85) {
    stateLabel = 'Uniform light · surround cancels';
  } else if (stimulus === 'edge') {
    if (netDrive >= 0.25) stateLabel = 'Edge contrast · asymmetric excitation';
    else if (netDrive <= -0.25) stateLabel = 'Edge contrast · asymmetric inhibition';
    else stateLabel = 'Edge balanced · partial cancellation';
  } else if (centerLit >= 0.82 && surroundLit < 0.25) {
    stateLabel = cellType === 'on-center'
      ? 'Center matched · maximal burst'
      : 'Center matched · suppressed';
  } else if (rawContrast >= 0.25) {
    stateLabel = cellType === 'on-center'
      ? 'Center dominant · elevated firing'
      : 'Center dominant · suppressed firing';
  } else if (rawContrast <= -0.25) {
    stateLabel = cellType === 'on-center'
      ? 'Surround dominant · suppressed firing'
      : 'Surround dominant · elevated firing';
  } else {
    stateLabel = 'Partial overlap · near baseline';
  }

  return Object.freeze({
    cellType,
    stimulus,
    levelPct: clampedPct,
    centerLit: Math.round(centerLit * 1000) / 1000,
    surroundLit: Math.round(surroundLit * 1000) / 1000,
    netDrive: Math.round(netDrive * 1000) / 1000,
    ratePct,
    stateLabel,
    spikeTicks: buildSpikeTicks(ratePct, { seedOffset: cellType === 'on-center' ? 0 : 1.7 }),
  });
}

export { CENTER_RADIUS, SURROUND_RADIUS };
