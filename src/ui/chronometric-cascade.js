export function sampleChronometricCascade(cascade, elapsedMs = 0, {
  active = true,
  reducedMotion = false,
  speedScale = 1,
  mode = 'loop',
  stageIndexOverride = null,
} = {}) {
  if (!cascade || !Array.isArray(cascade.stages) || cascade.stages.length < 2) {
    return Object.freeze({
      active: false,
      phase: 0,
      activeStageIndex: -1,
      activeStage: null,
      stagePositions: Object.freeze([]),
      activeTargets: Object.freeze([]),
      activeBridges: Object.freeze([]),
      bridgeTransits: Object.freeze([]),
      regionWaves: Object.freeze([]),
      completed: false,
      targetFactors: Object.freeze({}),
      summaryText: '',
    });
  }

  const stages = cascade.stages;
  const minMs = stages[0].atMs;
  const maxMs = stages[stages.length - 1].atMs;
  const span = maxMs - minMs;
  const cycleMs = cascade.cycleMs > 0 ? cascade.cycleMs : 4500;
  const safeScale = speedScale > 0 && Number.isFinite(speedScale) ? speedScale : 1;
  const effectiveCycleMs = cycleMs / safeScale;
  const derivedNote = span > 0
    ? `~${Math.max(1, Math.round((0.8 * effectiveCycleMs) / span))}× slowed`
    : 'order only · not to scale';
  const speedNote = cascade.speedNote || derivedNote;
  const stagePositions = Object.freeze(stages.map((stage, index) => (
    span > 0
      ? 0.08 + 0.8 * ((stage.atMs - minMs) / span)
      : 0.08 + 0.8 * (index / (stages.length - 1))
  )));

  const effectiveMode = mode === 'once' || mode === 'manual' ? mode : 'loop';
  const hasOverride = Number.isInteger(stageIndexOverride)
    && stageIndexOverride >= 0
    && stageIndexOverride < stages.length;

  if (!hasOverride && (!active || reducedMotion)) {
    const settledLabel = cascade.speedNote || 'illustrative order';
    return Object.freeze({
      active: false,
      phase: 0,
      activeStageIndex: -1,
      activeStage: null,
      stagePositions,
      activeTargets: Object.freeze([]),
      activeBridges: Object.freeze([]),
      bridgeTransits: Object.freeze([]),
      regionWaves: Object.freeze([]),
      completed: false,
      targetFactors: Object.freeze({}),
      summaryText: `Illustrative timing (${settledLabel}, settled): ~${minMs}–${maxMs} ms · ${stages[0].label} → ${stages[stages.length - 1].label}`,
    });
  }

  const lastIndex = stages.length - 1;
  const lastPos = stagePositions[lastIndex];
  let phase;
  let boostPhase;
  let forcedStageIndex = null;
  let completed = false;

  if (hasOverride) {
    forcedStageIndex = stageIndexOverride;
    phase = stagePositions[forcedStageIndex];
    boostPhase = phase;
  } else if (effectiveMode === 'manual') {
    forcedStageIndex = 0;
    phase = stagePositions[0];
    boostPhase = phase;
  } else if (effectiveMode === 'once') {
    if (elapsedMs >= cycleMs) {
      completed = true;
      forcedStageIndex = lastIndex;
      phase = lastPos;
      boostPhase = lastPos;
    } else {
      const clampedElapsed = Math.max(0, elapsedMs);
      phase = clampedElapsed / cycleMs;
      boostPhase = phase > lastPos ? lastPos : phase;
      if (phase > lastPos) forcedStageIndex = lastIndex;
    }
  } else {
    phase = (((elapsedMs % cycleMs) + cycleMs) % cycleMs) / cycleMs;
    boostPhase = phase > lastPos ? lastPos : phase;
    if (phase > lastPos) forcedStageIndex = lastIndex;
  }

  const targetFactors = Object.create(null);
  for (const stage of stages) {
    for (const ref of stage.targets) {
      if (!(ref in targetFactors)) targetFactors[ref] = 0.84;
    }
    for (const ref of stage.bridges ?? []) {
      if (!(ref in targetFactors)) targetFactors[ref] = 0.85;
    }
  }

  let bestIndex = 0;
  let bestEnv = -Infinity;
  const bridgeTransits = [];
  const regionWaves = [];

  for (let i = 0; i < stages.length; i++) {
    const leftGap = i > 0 ? stagePositions[i] - stagePositions[i - 1] : Infinity;
    const rightGap = i < stages.length - 1 ? stagePositions[i + 1] - stagePositions[i] : Infinity;
    const nearestGap = Math.min(leftGap, rightGap);
    const sigma = Number.isFinite(nearestGap)
      ? Math.max(0.05, Math.min(0.14, nearestGap * 0.72))
      : 0.14;
    const env = Math.exp(-0.5 * ((boostPhase - stagePositions[i]) / sigma) ** 2);
    if (env > bestEnv) {
      bestEnv = env;
      bestIndex = i;
    }
    // Gentler Fresnel rim swell so the additive traveling-dot wave leads visually.
    const boost = 0.84 + 0.72 * env;
    const waveWindow = sigma * 2;
    const waveProgress = Math.max(0, Math.min(1, 0.5 + (boostPhase - stagePositions[i]) / (2 * waveWindow)));
    const waveIntensity = env < 0.005 ? 0 : env;
    for (const ref of stages[i].targets) {
      targetFactors[ref] = Math.max(targetFactors[ref] ?? 0, boost);
      regionWaves.push(Object.freeze({
        stageIndex: i,
        targetRef: ref,
        progress: waveProgress,
        intensity: waveIntensity,
      }));
    }

    if (i < stages.length - 1 && stages[i].bridges?.length) {
      const gap = stagePositions[i + 1] - stagePositions[i];
      const mid = (stagePositions[i] + stagePositions[i + 1]) / 2;
      const bridgeSigma = Math.max(0.045, gap * 0.42);
      const bridgeEnv = Math.exp(-0.5 * ((boostPhase - mid) / bridgeSigma) ** 2);
      const bridgeBoost = 0.85 + 1.15 * bridgeEnv;
      const rawTransit = gap > 0
        ? (boostPhase - stagePositions[i]) / gap
        : (boostPhase >= stagePositions[i] ? 1 : 0);
      const transitProgress = Math.max(0, Math.min(1, rawTransit));
      const transitIntensity = (gap > 0 && rawTransit > 0 && rawTransit < 1)
        ? 0.5 - 0.5 * Math.cos(2 * Math.PI * transitProgress)
        : 0;
      for (const ref of stages[i].bridges) {
        targetFactors[ref] = Math.max(targetFactors[ref] ?? 0, bridgeBoost);
        bridgeTransits.push(Object.freeze({
          fromStageIndex: i,
          toStageIndex: i + 1,
          bridgeRef: ref,
          progress: transitProgress,
          intensity: transitIntensity,
        }));
      }
    }
  }

  const activeStageIndex = forcedStageIndex !== null ? forcedStageIndex : bestIndex;
  const activeStage = stages[activeStageIndex];
  const activeTargets = Object.freeze([...(activeStage.targets ?? [])]);
  const activeBridges = Object.freeze([...(activeStage.bridges ?? [])]);
  const completeSuffix = completed ? ' · complete' : '';
  const summaryText = `Illustrative cascade (${speedNote}): ~${activeStage.atMs} ms · ${activeStage.label}${completeSuffix}`;

  return Object.freeze({
    active: true,
    phase,
    activeStageIndex,
    activeStage,
    stagePositions,
    activeTargets,
    activeBridges,
    bridgeTransits: Object.freeze(bridgeTransits),
    regionWaves: Object.freeze(regionWaves),
    completed,
    targetFactors: Object.freeze({ ...targetFactors }),
    summaryText,
  });
}
