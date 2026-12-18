export function sampleChronometricCascade(cascade, elapsedMs = 0, {
  active = true,
  reducedMotion = false,
  speedScale = 1,
} = {}) {
  if (!cascade || !Array.isArray(cascade.stages) || cascade.stages.length < 2) {
    return Object.freeze({
      active: false,
      phase: 0,
      activeStageIndex: -1,
      activeStage: null,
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

  if (!active || reducedMotion) {
    const settledLabel = cascade.speedNote || 'illustrative order';
    return Object.freeze({
      active: false,
      phase: 0,
      activeStageIndex: -1,
      activeStage: null,
      targetFactors: Object.freeze({}),
      summaryText: `Illustrative timing (${settledLabel}, settled): ~${minMs}–${maxMs} ms · ${stages[0].label} → ${stages[stages.length - 1].label}`,
    });
  }

  const phase = (((elapsedMs % cycleMs) + cycleMs) % cycleMs) / cycleMs;
  const positions = stages.map((stage, index) => (
    span > 0
      ? 0.08 + 0.8 * ((stage.atMs - minMs) / span)
      : 0.08 + 0.8 * (index / (stages.length - 1))
  ));

  const targetFactors = Object.create(null);
  for (const stage of stages) {
    for (const ref of stage.targets) {
      if (!(ref in targetFactors)) targetFactors[ref] = 0.78;
    }
    for (const ref of stage.bridges ?? []) {
      if (!(ref in targetFactors)) targetFactors[ref] = 0.85;
    }
  }

  let bestIndex = -1;
  let bestEnv = 0;

  for (let i = 0; i < stages.length; i++) {
    const leftGap = i > 0 ? positions[i] - positions[i - 1] : Infinity;
    const rightGap = i < stages.length - 1 ? positions[i + 1] - positions[i] : Infinity;
    const nearestGap = Math.min(leftGap, rightGap);
    const sigma = Number.isFinite(nearestGap)
      ? Math.max(0.05, Math.min(0.14, nearestGap * 0.72))
      : 0.14;
    const env = Math.exp(-0.5 * ((phase - positions[i]) / sigma) ** 2);
    if (env > bestEnv) {
      bestEnv = env;
      bestIndex = i;
    }
    const boost = 0.78 + 1.45 * env;
    for (const ref of stages[i].targets) {
      targetFactors[ref] = Math.max(targetFactors[ref] ?? 0, boost);
    }

    if (i < stages.length - 1 && stages[i].bridges?.length) {
      const mid = (positions[i] + positions[i + 1]) / 2;
      const bridgeSigma = Math.max(0.045, (positions[i + 1] - positions[i]) * 0.42);
      const bridgeEnv = Math.exp(-0.5 * ((phase - mid) / bridgeSigma) ** 2);
      const bridgeBoost = 0.85 + 1.15 * bridgeEnv;
      for (const ref of stages[i].bridges) {
        targetFactors[ref] = Math.max(targetFactors[ref] ?? 0, bridgeBoost);
      }
    }
  }

  const activeStageIndex = phase <= 0.94 && bestEnv >= 0.18 ? bestIndex : -1;
  const activeStage = activeStageIndex >= 0 ? stages[activeStageIndex] : null;
  const summaryText = activeStage
    ? `Illustrative cascade (${speedNote}): ~${activeStage.atMs} ms · ${activeStage.label}`
    : `Illustrative cascade (${speedNote}): cycle reset (~${minMs}–${maxMs} ms)`;

  return Object.freeze({
    active: true,
    phase,
    activeStageIndex,
    activeStage,
    targetFactors: Object.freeze({ ...targetFactors }),
    summaryText,
  });
}
