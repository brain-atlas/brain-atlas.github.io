import { deepFreeze } from '../shared/utils.js';

function settledSnapshot(snapshot, { instantCamera = false } = {}) {
  return deepFreeze({
    ...snapshot,
    camera: instantCamera
      ? { ...snapshot.camera, transition: { kind: 'instant', durationMs: 0 } }
      : snapshot.camera,
    turntable: { speedDegPerSec: 0 },
    playback: { ...snapshot.playback, playing: false, settled: true },
  });
}

function validateScenes(scenes) {
  if (!Array.isArray(scenes) || scenes.length === 0) {
    throw new TypeError('lesson scene controller requires at least one scene');
  }
  for (const scene of scenes) {
    if (!scene?.id || !scene.snapshot) throw new TypeError('every lesson scene requires an id and snapshot');
  }
}

function resolveCueAndStep(scene, cueId, stepId, label = '') {
  const nextCueId = cueId ?? null;
  if (nextCueId === null) {
    if (stepId !== null && stepId !== undefined) {
      throw new RangeError(`cannot set ${label}step "${stepId}" without an active cue`);
    }
    return { cueId: null, stepId: null };
  }
  const cue = scene.cues?.find((entry) => entry.id === nextCueId);
  if (!cue) {
    throw new RangeError(`unknown ${label}cue "${nextCueId}" for lesson scene "${scene.id}"`);
  }
  const steps = Array.isArray(cue.steps) ? cue.steps : [];
  if (stepId !== null && stepId !== undefined) {
    if (!steps.some((entry) => entry.id === stepId)) {
      throw new RangeError(`unknown ${label}step "${stepId}" for cue "${nextCueId}" in scene "${scene.id}"`);
    }
    return { cueId: nextCueId, stepId };
  }
  return { cueId: nextCueId, stepId: steps.length > 0 ? steps[0].id : null };
}

export function resolveCueTarget(scene, cueId = null, stepId = null) {
  if (!scene) return null;
  if (cueId) {
    const cue = scene.cues?.find((entry) => entry.id === cueId);
    if (cue) {
      if (cue.steps?.length) {
        const step = (stepId ? cue.steps.find((entry) => entry.id === stepId) : null) ?? cue.steps[0];
        return {
          ...cue,
          ...step,
          snapshot: step.snapshot ?? cue.snapshot,
          id: cue.id,
          stepId: step.id,
          parentCue: cue,
          isStep: true,
        };
      }
      return cue;
    }
  }
  return scene;
}

export function createLessonSceneController({
  scenes,
  entryScene = null,
  initialIndex = null,
  initialCueId = null,
  initialStepId = null,
  adapter,
  reducedMotion = false,
  onChange = () => {},
}) {
  validateScenes(scenes);
  if (entryScene && (!entryScene.id || !entryScene.snapshot)) {
    throw new TypeError('lesson entry scene requires an id and snapshot');
  }
  if (typeof adapter?.apply !== 'function') throw new TypeError('lesson scene controller requires a renderer adapter');
  const startingIndex = initialIndex ?? (entryScene ? -1 : 0);
  const startsAtEntry = startingIndex === -1 && entryScene !== null;
  if (!Number.isInteger(startingIndex)
    || (!startsAtEntry && (startingIndex < 0 || startingIndex >= scenes.length))) {
    throw new RangeError('initial lesson scene index is out of bounds');
  }
  const initialScene = startsAtEntry ? entryScene : scenes[startingIndex];
  const starting = resolveCueAndStep(initialScene, initialCueId, initialStepId, 'initial ');

  let restoredSnapshot = null;
  let state = deepFreeze({
    status: 'loading',
    activeIndex: startingIndex,
    activeSceneId: initialScene.id,
    activeCueId: starting.cueId,
    activeStepId: starting.stepId,
    activationCount: 1,
    replayCount: 0,
    lastReason: 'initial',
    reducedMotion: Boolean(reducedMotion),
    manualSettled: false,
    resumed: false,
    error: null,
  });

  function setState(patch) {
    state = deepFreeze({ ...state, ...patch });
    onChange(state);
    return state;
  }

  function currentScene() {
    return state.activeIndex === -1 ? entryScene : scenes[state.activeIndex];
  }

  function currentTargetSnapshot() {
    const scene = currentScene();
    return resolveCueTarget(scene, state.activeCueId, state.activeStepId)?.snapshot ?? scene.snapshot;
  }

  function effectiveSnapshot() {
    const snapshot = restoredSnapshot ?? currentTargetSnapshot();
    if (state.reducedMotion) return settledSnapshot(snapshot, { instantCamera: true });
    if (state.manualSettled) return settledSnapshot(snapshot, { instantCamera: true });
    return snapshot;
  }

  function applyCurrent({ restartActivity = false } = {}) {
    try {
      return adapter.apply(effectiveSnapshot(), { restartActivity });
    } catch (error) {
      setState({ status: 'error', error: error instanceof Error ? error.message : String(error) });
      throw error;
    }
  }

  const controller = {
    get state() { return state; },
    get activeScene() { return currentScene(); },
    setReady() {
      if (state.status === 'ready') return state;
      setState({ status: 'ready', error: null });
      applyCurrent({ restartActivity: true });
      return state;
    },
    activate(index, { cueId = null, stepId = null, reason = 'navigation', force = false } = {}) {
      const isEntry = index === -1 && entryScene;
      if (!Number.isInteger(index) || (!isEntry && (index < 0 || index >= scenes.length))) {
        throw new RangeError('lesson scene index is out of bounds');
      }
      const targetScene = isEntry ? entryScene : scenes[index];
      const resolved = resolveCueAndStep(targetScene, cueId, stepId);
      if (
        index === state.activeIndex
        && resolved.cueId === state.activeCueId
        && resolved.stepId === state.activeStepId
        && !force
      ) return state;
      const sameScene = index === state.activeIndex && !force;
      restoredSnapshot = null;
      setState({
        activeIndex: index,
        activeSceneId: targetScene.id,
        activeCueId: resolved.cueId,
        activeStepId: resolved.stepId,
        activationCount: sameScene ? state.activationCount : state.activationCount + 1,
        lastReason: reason,
        manualSettled: false,
        resumed: false,
        error: null,
      });
      if (state.status === 'ready') applyCurrent({ restartActivity: !sameScene });
      return state;
    },
    restore(snapshot, {
      reason = 'workspace-resume',
      reducedMotion = state.reducedMotion,
      activeIndex = state.activeIndex,
      activeCueId = null,
      activeStepId = null,
    } = {}) {
      if (state.status !== 'ready') throw new Error('lesson scene controller must be ready before restore');
      if (!snapshot || typeof snapshot !== 'object') throw new TypeError('restored lesson snapshot is required');
      if (!Number.isInteger(activeIndex)
        || (!(activeIndex === -1 && entryScene) && (activeIndex < 0 || activeIndex >= scenes.length))) {
        throw new RangeError('restored lesson scene index is out of bounds');
      }
      const targetScene = activeIndex === -1 ? entryScene : scenes[activeIndex];
      const resolved = resolveCueAndStep(targetScene, activeCueId, activeStepId, 'restored ');
      restoredSnapshot = deepFreeze(structuredClone(snapshot));
      setState({
        lastReason: reason,
        activeIndex,
        activeSceneId: targetScene.id,
        activeCueId: resolved.cueId,
        activeStepId: resolved.stepId,
        reducedMotion: Boolean(reducedMotion),
        manualSettled: false,
        resumed: true,
        error: null,
      });
      applyCurrent();
      return state;
    },
    restart() {
      if (state.reducedMotion || state.status !== 'ready') return state;
      restoredSnapshot = null;
      setState({
        replayCount: state.replayCount + 1,
        lastReason: 'restart',
        manualSettled: false,
        resumed: false,
      });
      applyCurrent({ restartActivity: true });
      return state;
    },
    skip() {
      if (state.status !== 'ready' || state.manualSettled) return state;
      setState({ lastReason: 'skip', manualSettled: true });
      applyCurrent();
      return state;
    },
    setReducedMotion(value, { apply = true } = {}) {
      const next = Boolean(value);
      if (next === state.reducedMotion) return state;
      setState({ reducedMotion: next, lastReason: 'motion-preference' });
      if (apply && state.status === 'ready') applyCurrent();
      return state;
    },
  };

  return Object.freeze(controller);
}
