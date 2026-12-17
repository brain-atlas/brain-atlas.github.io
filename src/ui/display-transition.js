import { easeCameraProgress } from './camera-transition.js';

function assertFiniteNumber(value, name) {
  if (!Number.isFinite(value)) throw new TypeError(`${name} must be finite`);
  return value;
}

function normalizeFactors(factors = {}, name = 'selectionFactors') {
  if (!factors || typeof factors !== 'object' || Array.isArray(factors)) {
    throw new TypeError(`${name} must be a plain object`);
  }
  const normalized = {};
  for (const [key, value] of Object.entries(factors)) {
    normalized[key] = assertFiniteNumber(value, `${name}.${key}`);
  }
  return Object.freeze(normalized);
}

function normalizeDisplayState(state = {}, name = 'state') {
  return Object.freeze({
    cutawayPosition: assertFiniteNumber(state.cutawayPosition ?? 0, `${name}.cutawayPosition`),
    tissueOpacity: assertFiniteNumber(state.tissueOpacity ?? 0.16, `${name}.tissueOpacity`),
    markerOpacity: assertFiniteNumber(state.markerOpacity ?? 1, `${name}.markerOpacity`),
    selectionFactors: normalizeFactors(state.selectionFactors ?? {}, `${name}.selectionFactors`),
  });
}

function statesMatch(from, to) {
  if (
    Math.abs(from.cutawayPosition - to.cutawayPosition) > 1e-4
    || Math.abs(from.tissueOpacity - to.tissueOpacity) > 1e-4
    || Math.abs(from.markerOpacity - to.markerOpacity) > 1e-4
  ) {
    return false;
  }
  const keys = new Set([...Object.keys(from.selectionFactors), ...Object.keys(to.selectionFactors)]);
  for (const key of keys) {
    const a = from.selectionFactors[key] ?? 1;
    const b = to.selectionFactors[key] ?? 1;
    if (Math.abs(a - b) > 1e-4) return false;
  }
  return true;
}

export function createDisplayTransition({
  from,
  to,
  startTime,
  durationMs,
  reducedMotion = false,
}) {
  if (!Number.isFinite(startTime) || !Number.isFinite(durationMs) || durationMs < 0) {
    throw new TypeError('display transition timing must be finite and non-negative');
  }
  const normalizedFrom = normalizeDisplayState(from, 'from');
  const normalizedTo = normalizeDisplayState(to, 'to');
  const unchanged = statesMatch(normalizedFrom, normalizedTo);
  return Object.freeze({
    from: normalizedFrom,
    to: normalizedTo,
    startTime,
    durationMs: reducedMotion || unchanged ? 0 : durationMs,
  });
}

export function sampleDisplayTransition(transition, time) {
  const linear = transition.durationMs === 0
    ? 1
    : Math.max(0, Math.min(1, (time - transition.startTime) / transition.durationMs));
  const eased = easeCameraProgress(linear);
  const { from, to } = transition;
  const lerp = (a, b) => a + (b - a) * eased;
  const keys = new Set([...Object.keys(from.selectionFactors), ...Object.keys(to.selectionFactors)]);
  const selectionFactors = {};
  for (const key of keys) {
    selectionFactors[key] = lerp(from.selectionFactors[key] ?? 1, to.selectionFactors[key] ?? 1);
  }
  return {
    cutawayPosition: lerp(from.cutawayPosition, to.cutawayPosition),
    tissueOpacity: lerp(from.tissueOpacity, to.tissueOpacity),
    markerOpacity: lerp(from.markerOpacity, to.markerOpacity),
    selectionFactors: Object.freeze(selectionFactors),
    progress: linear,
    done: linear >= 1,
  };
}
