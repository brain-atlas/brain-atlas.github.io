import * as THREE from 'three';
import { createCameraTransition, sampleCameraTransition } from '../ui/camera-transition.js';
import { bindOrbitUserCameraEdit, snapOrbitControls } from './panel-bridge.js';

export const MNI_CENTER_COORDS = Object.freeze([0, -17.5, 5]);
export const MNI_SCALE = 1.0;

const TURNTABLE_UP = new THREE.Vector3(0, 1, 0);

export function createSceneFromMniMatrix() {
  return new THREE.Matrix4()
    .makeScale(MNI_SCALE, MNI_SCALE, MNI_SCALE)
    .multiply(new THREE.Matrix4().makeRotationX(-Math.PI / 2))
    .multiply(new THREE.Matrix4().makeTranslation(
      -MNI_CENTER_COORDS[0],
      -MNI_CENTER_COORDS[1],
      -MNI_CENTER_COORDS[2],
    ));
}

export function isCascadeAdvancing({
  activeCascade,
  cascadePaused = false,
  cascadeStageOverride = null,
  reducedMotion = false,
  cascadeUiMode = 'auto',
  cascadeOnceCompleted = false,
} = {}) {
  return Boolean(
    activeCascade
    && !cascadePaused
    && cascadeStageOverride === null
    && !reducedMotion
    && !(cascadeUiMode === 'once' && cascadeOnceCompleted),
  );
}

export function createCameraController({
  camera,
  controls,
  domElement = null,
  onUserCameraEdit = () => {},
  onCameraChange = () => {},
  onTransitionStateChange = () => {},
  requestRender = () => {},
} = {}) {
  let lessonCameraTransition = null;
  let lessonControlMode = 'explore';
  let requestedTurntableSpeed = 0;
  let turntableYielded = false;
  let lessonTransitioning = false;
  let transitionStateChangeHandler = onTransitionStateChange;
  let cameraChangeHandler = onCameraChange;
  let userCameraEditHandler = onUserCameraEdit;

  const orbitUserEditTracker = bindOrbitUserCameraEdit(controls, {
    onInteractionStart: () => {
      turntableYielded = true;
    },
    onUserCameraEdit: () => {
      userCameraEditHandler();
    },
  });

  function handleControlsChange() {
    requestRender();
    cameraChangeHandler();
  }
  controls.addEventListener('change', handleControlsChange);

  function syncInteractiveControlsEnabled() {
    controls.enabled = lessonControlMode !== 'guided' && !lessonCameraTransition;
  }

  function setLessonTransitioning(value) {
    if (lessonTransitioning === value) return;
    lessonTransitioning = value;
    transitionStateChangeHandler(value);
  }

  function notifyTransitionState() {
    transitionStateChangeHandler(lessonTransitioning);
  }

  function setCamera(value, {
    reducedMotion = false,
    now = performance.now(),
    onBeforeApply = null,
  } = {}) {
    if (typeof onBeforeApply === 'function') onBeforeApply(now);
    controls.autoRotate = false;
    if (value?.transition?.kind === 'ease' && value.transition.durationMs > 0 && !reducedMotion) {
      lessonCameraTransition = createCameraTransition({
        from: { position: camera.position.toArray(), target: controls.target.toArray() },
        to: value,
        startTime: now,
        durationMs: value.transition.durationMs,
        path: 'orbit',
      });
      syncInteractiveControlsEnabled();
      setLessonTransitioning(true);
    } else {
      lessonCameraTransition = null;
      syncInteractiveControlsEnabled();
      setLessonTransitioning(false);
      snapOrbitControls(controls, value.position, value.target);
    }
  }

  function setTurntable(speedDegPerSec, { reducedMotion = false } = {}) {
    requestedTurntableSpeed = speedDegPerSec;
    turntableYielded = false;
    if (requestedTurntableSpeed !== 0 && !reducedMotion) requestRender();
  }

  function setControlPolicy(mode) {
    lessonControlMode = mode;
    controls.autoRotate = false;
    controls.enableDamping = mode === 'explore';
    syncInteractiveControlsEnabled();
    controls.enableRotate = mode !== 'guided';
    controls.enablePan = mode === 'explore';
    controls.enableZoom = mode === 'explore';
    if (controls.touches) {
      controls.touches.ONE = mode === 'explore' ? THREE.TOUCH.ROTATE : THREE.TOUCH.PAN;
      controls.touches.TWO = THREE.TOUCH.DOLLY_PAN;
    }
    if (domElement?.style) {
      domElement.style.touchAction = mode === 'explore' ? 'none' : 'pan-y';
    }
  }

  function step(timestamp, dt, {
    reducedMotion = false,
    contextLost = false,
    suspended = false,
  } = {}) {
    let cameraTransitioning = false;
    if (lessonCameraTransition) {
      const pose = sampleCameraTransition(lessonCameraTransition, timestamp);
      camera.position.fromArray(pose.position);
      controls.target.fromArray(pose.target);
      camera.lookAt(controls.target);
      cameraTransitioning = !pose.done;
      if (pose.done) {
        lessonCameraTransition = null;
        syncInteractiveControlsEnabled();
        setLessonTransitioning(false);
      }
    }
    const turntableActive = !reducedMotion
      && !contextLost
      && !suspended
      && !lessonCameraTransition
      && !turntableYielded
      && requestedTurntableSpeed !== 0
      && lessonControlMode !== 'explore';
    if (turntableActive && dt > 0) {
      const angle = THREE.MathUtils.degToRad(requestedTurntableSpeed * dt);
      camera.position.sub(controls.target).applyAxisAngle(TURNTABLE_UP, angle).add(controls.target);
      camera.lookAt(controls.target);
    }
    const controlsChanged = cameraTransitioning ? false : Boolean(controls.update());
    return { cameraTransitioning, turntableActive, controlsChanged };
  }

  function shiftTransitionAfterSuspension(suspendedAt, resumedAt) {
    if (!lessonCameraTransition) return null;
    const pausedMs = Math.max(0, resumedAt - Math.max(suspendedAt, lessonCameraTransition.startTime));
    lessonCameraTransition = Object.freeze({
      ...lessonCameraTransition,
      startTime: lessonCameraTransition.startTime + pausedMs,
    });
    return lessonCameraTransition;
  }

  function captureRenderedCamera() {
    return {
      position: camera.position.toArray(),
      target: controls.target.toArray(),
    };
  }

  function resetForAdapter({
    onTransitionStateChange: nextTransitionStateChange,
    onCameraChange: nextCameraChange,
    onUserCameraEdit: nextUserCameraEdit,
  } = {}) {
    lessonCameraTransition = null;
    lessonTransitioning = false;
    requestedTurntableSpeed = 0;
    turntableYielded = false;
    if (typeof nextTransitionStateChange === 'function') transitionStateChangeHandler = nextTransitionStateChange;
    if (typeof nextCameraChange === 'function') cameraChangeHandler = nextCameraChange;
    if (typeof nextUserCameraEdit === 'function') userCameraEditHandler = nextUserCameraEdit;
    orbitUserEditTracker.reset();
    controls.autoRotate = false;
    controls.enableDamping = false;
    syncInteractiveControlsEnabled();
    controls.update();
    orbitUserEditTracker.reset();
    transitionStateChangeHandler(false);
  }

  function dispose() {
    controls.removeEventListener('change', handleControlsChange);
    orbitUserEditTracker.dispose();
  }

  return {
    setCamera,
    setTurntable,
    setControlPolicy,
    step,
    shiftTransitionAfterSuspension,
    captureRenderedCamera,
    resetForAdapter,
    notifyTransitionState,
    dispose,
    get cameraTransitioning() { return Boolean(lessonCameraTransition); },
    get transitionStartTime() { return lessonCameraTransition?.startTime ?? null; },
    get transitioning() { return lessonTransitioning; },
    get controlMode() { return lessonControlMode; },
    get turntableSpeedDegPerSec() { return requestedTurntableSpeed; },
    get turntableYielded() { return turntableYielded; },
  };
}
