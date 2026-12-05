function freezeState(state) {
  return Object.freeze(state);
}

function assertSceneCount(sceneCount) {
  if (!Number.isInteger(sceneCount) || sceneCount < 1) {
    throw new TypeError('sceneCount must be a positive integer');
  }
}

export function createSceneNavigationState(sceneCount, initialIndex = 0, options = {}) {
  assertSceneCount(sceneCount);
  if (!Number.isInteger(initialIndex) || initialIndex < -1 || initialIndex >= sceneCount) {
    throw new RangeError('initial scene index is out of bounds');
  }
  const hasEntryScene = options.hasEntryScene ?? (initialIndex === -1);
  if (typeof hasEntryScene !== 'boolean' || (initialIndex === -1 && !hasEntryScene)) {
    throw new TypeError('entry navigation state is invalid');
  }
  const initialScrollY = options.initialScrollY ?? null;
  if (initialScrollY !== null && !Number.isFinite(initialScrollY)) {
    throw new TypeError('initialScrollY must be null or a finite number');
  }
  return freezeState({
    sceneCount,
    activeIndex: initialIndex,
    activationCount: 1,
    lastReason: 'initial',
    lastScrollY: initialScrollY,
    hasEntryScene,
  });
}

function activate(state, activeIndex, lastReason, lastScrollY = state.lastScrollY) {
  if (activeIndex === state.activeIndex) {
    if (lastScrollY === state.lastScrollY) return state;
    return freezeState({ ...state, lastScrollY });
  }
  return freezeState({
    ...state,
    activeIndex,
    activationCount: state.activationCount + 1,
    lastReason,
    lastScrollY,
  });
}

export function moveScene(state, delta) {
  if (!Number.isInteger(delta) || Math.abs(delta) !== 1) {
    throw new TypeError('scene movement must be -1 or 1');
  }
  const minimumIndex = state.hasEntryScene ? -1 : 0;
  const target = Math.max(minimumIndex, Math.min(state.sceneCount - 1, state.activeIndex + delta));
  return activate(state, target, delta > 0 ? 'explicit-next' : 'explicit-previous');
}

export function updateSceneFromScroll(state, {
  anchorTops,
  viewportHeight,
  scrollY,
  forwardThreshold = 0.55,
  backwardThreshold = 0.65,
}) {
  if (!Array.isArray(anchorTops) || anchorTops.length !== state.sceneCount) {
    throw new TypeError('anchorTops must contain one number per scene');
  }
  if (!Number.isFinite(viewportHeight) || !(viewportHeight > 0) || !Number.isFinite(scrollY)) {
    throw new TypeError('viewportHeight and scrollY must be finite');
  }

  const minimumIndex = state.hasEntryScene ? -1 : 0;
  let direction;
  if (state.lastScrollY === null) {
    if (state.activeIndex > minimumIndex && anchorTops[state.activeIndex] >= viewportHeight * backwardThreshold) {
      direction = -1;
    } else {
      direction = scrollY > 0 ? 1 : 0;
    }
  } else {
    direction = Math.sign(scrollY - state.lastScrollY);
  }
  let target = state.activeIndex;

  if (direction > 0) {
    const boundary = viewportHeight * forwardThreshold;
    while (target + 1 < state.sceneCount && anchorTops[target + 1] <= boundary) target++;
  } else if (direction < 0) {
    const boundary = viewportHeight * backwardThreshold;
    while (target > minimumIndex && anchorTops[target] >= boundary) target--;
  }

  return activate(
    state,
    target,
    direction < 0 ? 'scroll-backward' : 'scroll-forward',
    scrollY,
  );
}
