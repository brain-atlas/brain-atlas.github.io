import './style.css';

import { fetchCachedJson } from './asset-fetch.js';
import { resolveDeclaredVisualUrl } from './app/markdown-dom.js';
import { formatCameraPoseYaml } from './ui/camera-pose.js';
import { createLessonCatalog } from './lesson/catalog.js';
import { evaluateReceptiveField } from './ui/receptive-field-demo.js';
import { readAtlasState, writeAtlasState } from './ui/atlas-storage.js';
import { sampleChronometricCascade } from './ui/chronometric-cascade.js';
import {
  applyExploreCommands,
  createAtlasExploreSnapshot,
  createExplorePanelModel,
  createSceneExploreSnapshot,
} from './ui/explore-session.js';
import { createLessonSceneController } from './ui/lesson-scene-controller.js';
import { createLessonRuntimeCatalog } from './ui/lesson-runtime-catalog.js';
import {
  createSceneNavigationState,
  moveScene,
  updateSceneFromScroll,
} from './ui/scene-navigation.js';
import {
  cueActivationLine,
  cueTargetScrollTop,
  pageScrollKeyAction,
  relativeAnchorTops,
  targetScrollTop,
} from './ui/scroll-surface.js';
import {
  captureAtlasSnapshot,
  createHistoryIntent,
  createLessonResumeToken,
  parseWorkspaceLocation,
  resolveAtlasFallbackMessage,
  workspaceUrl,
} from './ui/workspace-session.js';
import { byId, node } from './app/dom.js';
import { createGlossaryController } from './app/glossary-dom.js';
import {
  createSupplementaryVisualController,
  createVisualLightboxController,
  renderMarkdownNode,
} from './app/markdown-dom.js';
import { createPanelsController } from './app/panels-dom.js';
import { createDialogsController } from './app/dialogs-dom.js';
import { createSavedViewsController } from './app/saved-views-dom.js';

let lessonRuntimePromise = null;
let lessonRuntime = null;
let lessonSourceUrls = {};
let makeLessonIntentHandled = false;

async function ensureLessonRuntime() {
  if (lessonRuntime) return lessonRuntime;
  if (!lessonRuntimePromise) {
    lessonRuntimePromise = import('./ui/lesson-runtime.js').then((runtime) => {
      const loadedLibrary = runtime.loadLessonLibrary(catalog);
      lessonRuntime = runtime;
      lessonSourceUrls = runtime.lessonSourceUrls;
      lessonLibrary = loadedLibrary;
      return runtime;
    }).catch((error) => {
      lessonRuntimePromise = null;
      throw error;
    });
  }
  return lessonRuntimePromise;
}

const app = byId('app');
const pageScroll = byId('page-scroll');
const skipLink = document.querySelector('.skip-link');
const sceneContainer = byId('lesson-scenes');
const reducedMotionQuery = matchMedia('(prefers-reduced-motion: reduce)');
const compactDisclosureQuery = matchMedia('(max-width: 700px)');

let catalog;
let lesson;
let presentation;
let navigation;
let controller = null;
let lessonDomMatchesCurrent = false;
let rendererAdapter = null;
let rendererAdapterFactory = null;
let rendererUnavailable = false;
let rendererContextLost = false;
let rendererFallbackMessage = '';
let lessonSourceKind = 'reference';
let lessonLibrary = [];
let activeLessonKey = null;
let localLessonSerial = 0;
let historySerial = 0;
let restoringHistory = false;
let pendingWorkspaceNotice = '';
const localCandidatesByKey = new Map();
const localAssetFilesByKey = new Map();
const inspectionBranchesByKey = new Map();
let activeLocalAssetUrls = new Map();
let activeLocalAssetKey = null;
let cameraPoseCopySerial = 0;

function revokeUrlMap(urlMap) {
  if (!urlMap) return;
  for (const url of urlMap.values()) {
    URL.revokeObjectURL(url);
  }
  urlMap.clear();
}

function revokeLocalAssetUrls() {
  revokeUrlMap(activeLocalAssetUrls);
}

function stageLocalAssetUrls(attachedFiles) {
  const staged = new Map();
  if (!attachedFiles) return staged;
  try {
    for (const [assetPath, file] of attachedFiles) {
      staged.set(assetPath, URL.createObjectURL(file));
    }
    return staged;
  } catch (error) {
    revokeUrlMap(staged);
    throw error;
  }
}

function getBundledAssets() {
  const assets = new Set();
  for (const record of lessonLibrary) {
    for (const visual of record.candidate?.lesson?.visuals ?? []) {
      if (typeof visual.asset === 'string') assets.add(visual.asset);
    }
  }
  return assets;
}

function getLocalAssetUrls() {
  if (lessonSourceKind !== 'local' || !activeLessonKey || activeLocalAssetKey !== activeLessonKey) {
    return null;
  }
  return activeLocalAssetUrls;
}

function resolveVisualUrl(visual) {
  return resolveDeclaredVisualUrl(visual, getLocalAssetUrls(), {
    isLocalLesson: lessonSourceKind === 'local',
    bundledAssets: getBundledAssets(),
  });
}

function refreshRenderedDeclaredAssets() {
  const localUrls = getLocalAssetUrls();
  const isLocalLesson = lessonSourceKind === 'local';
  const bundledAssets = getBundledAssets();
  for (const img of document.querySelectorAll('img[data-declared-asset]')) {
    const asset = img.dataset.declaredAsset;
    if (!asset) continue;
    const nextUrl = resolveDeclaredVisualUrl({ asset }, localUrls, {
      isLocalLesson,
      bundledAssets,
    });
    if (!nextUrl) continue;
    if (img.id === 'supplementary-image') {
      img.dataset.src = nextUrl;
    }
    const figure = img.closest('figure');
    const failure = figure?.querySelector('.lesson-inline-image-failure, #supplementary-image-failure');
    if (failure) failure.hidden = true;
    img.hidden = false;
    img.src = nextUrl;
  }
}

function restoreLocalAssetsOnPageShow() {
  const localKey = activeLocalAssetKey
    ?? (workspace.lesson.sourceKind === 'local' ? workspace.lesson.key : null);
  if (!localKey) return;
  const files = localAssetFilesByKey.get(localKey);
  if (!files || files.size === 0) return;
  if (activeLocalAssetKey === localKey && activeLocalAssetUrls.size > 0) return;
  try {
    const recreated = stageLocalAssetUrls(files);
    activeLocalAssetUrls = recreated;
    activeLocalAssetKey = localKey;
  } catch (error) {
    console.error('Failed to restore local asset URLs on pageshow:', error);
    return;
  }
  refreshRenderedDeclaredAssets();
}

function clearCameraPoseStatus() {
  cameraPoseCopySerial++;
  const status = byId('camera-pose-status');
  if (!status) return;
  status.replaceChildren();
  status.hidden = true;
}
let sceneCards = [];
let activeCueId = null;
let activeStepId = null;
let activeCueSource = 'scroll';
let activeDemoElement = null;
let activeProseHighlight = null;
let pinnedProseHighlightTarget = null;
let pinnedProseHighlightLabel = null;
let scrollCascadeOverridePlayed = false;
let lastCascadeState = null;
let lastCascadeStageKey = '';
let fallbackCascadeStageIndex = 0;
let cueTriggers = [];
let stepControls = [];
let demoCueSyncers = [];
const entityColorById = new Map();
let scrollFrame = 0;
let suppressLessonScroll = false;
let cancelSceneFocusSettlement = () => {};
let cancelCueScrollSettlement = () => {};
let exploreState = null;
let atlasSaveTimer = 0;
let atlasSavePending = false;
let restoredAtlasState = false;

const workspace = {
  phase: 'booting',
  mode: null,
  epoch: 0,
  atlas: { persistentSnapshot: null, activeSnapshot: null, kind: 'global' },
  lesson: { key: null, sourceKind: null, candidate: null, token: null },
};

function activePresentationScene(index) {
  if (!presentation) return null;
  return index === -1 ? presentation.entryScene : presentation.scenes[index];
}

function activeCueTarget(scene, cueId = activeCueId, stepId = activeStepId) {
  if (!scene) return null;
  if (cueId) {
    const cue = scene.cues?.find((entry) => entry.id === cueId);
    if (cue) {
      if (cue.steps?.length) {
        const step = (stepId ? cue.steps.find((entry) => entry.id === stepId) : null) ?? cue.steps[0];
        return { ...cue, ...step, id: cue.id, stepId: step.id, parentCue: cue, isStep: true };
      }
      return cue;
    }
  }
  return scene;
}

function activePresentationSceneWithFidelity(index) {
  const scene = activePresentationScene(index);
  if (!scene || !catalog) return scene;
  const target = activeCueTarget(scene);
  const parentCueFidelity = target?.isStep ? (target.parentCue?.fidelityIds ?? []) : [];
  const ids = new Set([...(scene.fidelityIds ?? []), ...parentCueFidelity, ...(target?.fidelityIds ?? [])]);
  let added = ids.size !== (scene.fidelityIds?.length ?? 0);
  const snapshot = target?.snapshot ?? scene.snapshot;
  for (const entityId of snapshot.visibility.entities) {
    const fidelity = catalog.entitiesById[entityId]?.fidelity;
    if (fidelity && !ids.has(fidelity)) {
      ids.add(fidelity);
      added = true;
    }
  }
  if (snapshot.annotations?.markers?.length && !ids.has('fidelity.lesson-annotations')) {
    ids.add('fidelity.lesson-annotations');
    added = true;
  }
  const hasVisualOverlays = Boolean(
    target?.visualOverlays?.surfacePatches?.length
    || target?.visualOverlays?.streamlineHighlights?.length
    || (target?.visualOverlays?.labelAnchors && Object.keys(target.visualOverlays.labelAnchors).length > 0)
    || scene.visualOverlays?.surfacePatches?.length
    || scene.visualOverlays?.streamlineHighlights?.length
    || (scene.visualOverlays?.labelAnchors && Object.keys(scene.visualOverlays.labelAnchors).length > 0),
  );
  if (hasVisualOverlays && !ids.has('fidelity.lesson-annotations')) {
    ids.add('fidelity.lesson-annotations');
    added = true;
  }
  if (snapshot.annotations?.cascade && !ids.has('fidelity.chronometric-cascade')) {
    ids.add('fidelity.chronometric-cascade');
    added = true;
  }
  if (scene.blocks?.some(({ type }) => type === 'demo') && !ids.has('fidelity.lesson-demos')) {
    ids.add('fidelity.lesson-demos');
    added = true;
  }
  if (!added && target === scene) return scene;
  return {
    ...scene,
    fidelityIds: [...ids],
    snapshot,
  };
}

function surfaceClearance() {
  const topbarBottom = document.querySelector('.topbar').getBoundingClientRect().bottom;
  const stageShell = document.querySelector('.stage-shell');
  return getComputedStyle(stageShell).position === 'sticky' && innerWidth <= 980
    ? stageShell.getBoundingClientRect().bottom + 16
    : topbarBottom + 16;
}

const glossary = createGlossaryController({ app, pageScroll, surfaceClearance });

const lightbox = createVisualLightboxController({
  getLocalAssetUrls,
  getIsLocalLesson: () => lessonSourceKind === 'local',
  getBundledAssets,
});

const visuals = createSupplementaryVisualController({
  getWorkspace: () => workspace,
  getLesson: () => lesson,
  getActiveScene: () => activePresentationScene(navigation.activeIndex),
  isRendererUnavailable: () => rendererUnavailable,
  onLayoutChange: () => rendererAdapter?.resizeToStage(),
  onExpandVisual: (visual, trigger) => lightbox.open(visual, trigger),
  getLocalAssetUrls,
  getIsLocalLesson: () => lessonSourceKind === 'local',
  getBundledAssets,
});

function lookupEntityNote(notes, key) {
  if (!notes || typeof notes !== 'object' || !key || !Object.hasOwn(notes, key)) return null;
  const value = notes[key];
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed || null;
}

function getActiveEntityNote(id, ownerEntityId) {
  if (exploreState || !lesson || !presentation || !navigation) return null;
  const notes = activePresentationScene(navigation.activeIndex)?.entityNotes ?? lesson?.entityNotes;
  return lookupEntityNote(notes, id)
    ?? lookupEntityNote(notes, ownerEntityId)
    ?? null;
}

const panels = createPanelsController({
  pageScroll,
  compactDisclosureQuery,
  getCatalog: () => catalog,
  getRendererAdapter: () => rendererAdapter,
  isRendererUnavailable: () => rendererUnavailable,
  isExploreActive: () => Boolean(exploreState),
  getActivePresentationScene: activePresentationSceneWithFidelity,
  getActiveEntityNote,
});

const dialogs = createDialogsController({
  getWorkspace: () => workspace,
  getCatalog: () => catalog,
  getLessonLibrary: () => lessonLibrary,
  getBundledAssets,
  getLessonSourceUrls: () => lessonSourceUrls,
  ensureLessonRuntime,
  onOpenCheckedLesson: openCheckedLesson,
  onOpenLocalCandidate: openLocalCandidate,
  onExitLessonSession: exitLessonSession,
  onCloseFidelity: () => panels.closeFidelity({ restoreFocus: false }),
  onCloseAnatomy: () => panels.closeAnatomyInspector({ restoreFocus: false }),
  onLessonError: showLessonError,
});

const savedViews = createSavedViewsController({
  getCatalog: () => catalog,
  canUseSavedViews,
  getExploreSnapshot: () => exploreState.snapshot,
  getRendererAdapter: () => rendererAdapter,
  applyGlobalAtlasSnapshot,
});

function setTopbarStatus(message = '') {
  const status = byId('app-status');
  status.textContent = message;
  status.hidden = !message;
}

let rendererPowerStatusRestore = null;
function setModelStatus(message = '') {
  const status = byId('model-status');
  delete status.dataset.statusOwner;
  status.textContent = message;
  status.hidden = !message;
}
function setRendererPowerStatus(message) {
  const status = byId('model-status');
  if (rendererPowerStatusRestore && status.dataset.statusOwner !== 'renderer-power') return;
  if (!rendererPowerStatusRestore) {
    rendererPowerStatusRestore = { textContent: status.textContent, hidden: status.hidden };
  }
  status.dataset.statusOwner = 'renderer-power';
  status.textContent = message;
  status.hidden = false;
}
function restoreRendererPowerStatus() {
  const status = byId('model-status');
  if (status.dataset.statusOwner === 'renderer-power') {
    status.textContent = rendererPowerStatusRestore?.textContent ?? '';
    status.hidden = rendererPowerStatusRestore?.hidden ?? true;
    delete status.dataset.statusOwner;
  }
  rendererPowerStatusRestore = null;
}

function availableSessionKeys() {
  return [...localCandidatesByKey.keys(), ...inspectionBranchesByKey.keys()];
}

function workspaceLocationIntent() {
  const intent = parseWorkspaceLocation({
    search: location.search,
    historyState: history.state,
    checkedIds: lessonLibrary.map(({ id }) => id),
    availableSessionKeys: availableSessionKeys(),
  });
  const record = lessonLibrary.find(({ id }) => id === intent.checkedLessonId);
  if (record?.candidate.summary.externalHosts.length && workspace.lesson.key !== `checked:${record.id}`) {
    return { mode: 'atlas', recovery: 'image-consent' };
  }
  return intent;
}

function workspaceRecoveryMessage(recovery) {
  if (recovery === 'image-consent') return 'This lesson uses external images. Open Lessons to review image hosts before starting it.';
  if (recovery === 'session-unavailable') return 'The local session was not retained. Returned to Atlas.';
  return 'That checked lesson is unavailable. Returned to Atlas.';
}

function writeWorkspaceHistory(mode, {
  checkedLessonId,
  sessionKey,
  replace = false,
  force = false,
} = {}) {
  if (restoringHistory && !force) return;
  const state = createHistoryIntent({
    mode,
    checkedLessonId,
    sessionKey,
    serial: ++historySerial,
  });
  const url = workspaceUrl({
    currentUrl: location.href,
    checkedLessonId: mode === 'lesson' ? (checkedLessonId ?? (sessionKey ? 'local' : undefined)) : undefined,
  });
  history[replace ? 'replaceState' : 'pushState'](state, '', url);
}

function writeCurrentLessonHistory({ replace = false } = {}) {
  if (lessonSourceKind === 'reference') {
    writeWorkspaceHistory('lesson', { checkedLessonId: activeLessonKey.slice('checked:'.length), replace });
  } else {
    writeWorkspaceHistory('lesson', { sessionKey: activeLessonKey, replace });
  }
}

function collectSceneMarkers(scene) {
  if (!scene) return [];
  const byId = new Map();
  const addList = (list) => {
    for (const marker of list ?? []) {
      if (marker?.id && !byId.has(marker.id)) byId.set(marker.id, marker);
    }
  };
  addList(scene.snapshot?.annotations?.markers);
  for (const cue of scene.cues ?? []) {
    addList(cue.snapshot?.annotations?.markers);
    for (const step of cue.steps ?? []) {
      addList(step.snapshot?.annotations?.markers);
    }
  }
  return [...byId.values()];
}

function setProseEntityHighlight(target, labelText = null) {
  activeProseHighlight = target ?? null;
  rendererAdapter?.setProseHighlight?.(target ?? null, labelText ?? null);
  for (const el of document.querySelectorAll('.prose-entity-ref[data-active="true"]')) {
    if (el.dataset.entityTarget !== target) delete el.dataset.active;
  }
}

function isEntityRefVisibleInSnapshot(target, snapshot) {
  if (!target || !snapshot || !catalog) return false;
  if (snapshot.annotations?.markers?.some((marker) => marker.id === target)) return true;
  const inspectable = catalog.inspectablesById?.[target];
  const rawEntityId = inspectable ? inspectable.entity : target.replace(/:[LR]$/, '');
  const hemi = inspectable ? null : (target.endsWith(':L') ? 'L' : (target.endsWith(':R') ? 'R' : null));
  if (!snapshot.visibility?.entities?.includes(rawEntityId)) return false;
  const globalHemi = snapshot.hemispheres?.global ?? { L: true, R: true };
  const entHemi = snapshot.hemispheres?.entities?.[rawEntityId] ?? { L: true, R: true };
  if (hemi === 'L') return Boolean(globalHemi.L && entHemi.L);
  if (hemi === 'R') return Boolean(globalHemi.R && entHemi.R);
  return Boolean((globalHemi.L && entHemi.L) || (globalHemi.R && entHemi.R));
}

function syncProseEntityRefStates(snapshot) {
  const buttons = document.querySelectorAll('.prose-entity-ref');
  for (const button of buttons) {
    const target = button.dataset.entityTarget;
    const label = button.dataset.entityLabel || button.textContent?.trim() || target;
    const hasInspectable = Boolean(button.dataset.inspectableId);
    const inView = isEntityRefVisibleInSnapshot(target, snapshot);
    const disabled = !inView || (rendererUnavailable && !hasInspectable);
    button.disabled = disabled;
    if (disabled) {
      delete button.dataset.active;
      if (pinnedProseHighlightTarget === target) {
        pinnedProseHighlightTarget = null;
        pinnedProseHighlightLabel = null;
      }
      if (activeProseHighlight === target) {
        setProseEntityHighlight(null);
      }
      button.setAttribute('aria-label', !inView
        ? `${label} (not shown in current view)`
        : `${label} (3D highlight unavailable without WebGL)`);
    } else {
      button.setAttribute('aria-label', hasInspectable
        ? `${label} — inspect anatomy`
        : `${label} — highlight in 3D view`);
    }
  }
}

function renderProseEntityRef(model) {
  const button = node('button', 'prose-entity-ref', model.label);
  button.type = 'button';
  button.dataset.entityTarget = model.target;
  button.dataset.entityLabel = model.label;
  if (model.inspectableId) button.dataset.inspectableId = model.inspectableId;
  button.setAttribute('aria-label', model.inspectableId
    ? `${model.label} — inspect anatomy`
    : `${model.label} — highlight in 3D view`);
  const enter = () => {
    if (button.disabled) return;
    button.dataset.active = 'true';
    setProseEntityHighlight(model.target, model.label);
  };
  const leave = () => {
    if (pinnedProseHighlightTarget === model.target) return;
    delete button.dataset.active;
    if (pinnedProseHighlightTarget) {
      setProseEntityHighlight(pinnedProseHighlightTarget, pinnedProseHighlightLabel);
    } else if (activeProseHighlight === model.target) {
      setProseEntityHighlight(null);
    }
  };
  button.addEventListener('pointerenter', enter);
  button.addEventListener('focus', enter);
  button.addEventListener('pointerleave', leave);
  button.addEventListener('blur', leave);
  button.addEventListener('click', (event) => {
    if (button.disabled) return;
    if (model.inspectableId) {
      panels.applyAnatomyIntent({
        type: 'activate',
        id: model.inspectableId,
        input: event.detail === 0 ? 'keyboard' : 'pointer',
      }, { invoker: button });
    } else if (pinnedProseHighlightTarget === model.target) {
      pinnedProseHighlightTarget = null;
      pinnedProseHighlightLabel = null;
      delete button.dataset.active;
      setProseEntityHighlight(null);
    } else {
      pinnedProseHighlightTarget = model.target;
      pinnedProseHighlightLabel = model.label;
      button.dataset.active = 'true';
      setProseEntityHighlight(model.target, model.label);
    }
  });
  return button;
}

function syncViewportAutoProseLabels() {
  if (!rendererAdapter?.setAutoProseLabels) return;
  if (workspace.mode !== 'lesson' || exploreState || !navigation) {
    rendererAdapter.setAutoProseLabels([]);
    return;
  }
  const scene = activePresentationScene(navigation.activeIndex);
  if (!scene?.autoLabelProse) {
    rendererAdapter.setAutoProseLabels([]);
    return;
  }
  const card = navigation.activeIndex >= 0 ? sceneCards[navigation.activeIndex] : byId('lesson-intro');
  if (!card) {
    rendererAdapter.setAutoProseLabels([]);
    return;
  }
  const surfaceRect = pageScroll.getBoundingClientRect();
  const topBound = Math.max(surfaceRect.top, surfaceClearance() - 16);
  const seen = new Set();
  const specs = [];
  for (const el of card.querySelectorAll('.prose-entity-ref')) {
    if (el.disabled || el.closest('details:not([open])')) continue;
    const target = el.dataset.entityTarget;
    if (!target || seen.has(target)) continue;
    const rect = el.getBoundingClientRect();
    if (rect.height <= 0 || rect.bottom < topBound || rect.top > surfaceRect.bottom) continue;
    seen.add(target);
    specs.push({ target, text: el.textContent?.trim() || target });
    if (specs.length >= 4) break;
  }
  rendererAdapter.setAutoProseLabels(specs);
}

const EMPTY_VISUAL_OVERLAYS = Object.freeze({
  labelAnchors: Object.freeze({}),
  markerSurface: Object.freeze({}),
  surfacePatches: Object.freeze([]),
  streamlineHighlights: Object.freeze([]),
});

function clearTransientM2State() {
  activeProseHighlight = null;
  pinnedProseHighlightTarget = null;
  pinnedProseHighlightLabel = null;
  for (const el of document.querySelectorAll('.prose-entity-ref[data-active="true"]')) {
    delete el.dataset.active;
  }
  rendererAdapter?.setProseHighlight?.(null);
  rendererAdapter?.setAutoProseLabels?.([]);
  rendererAdapter?.setSelectionTiers?.([]);
}

function scrollCascadeStageForScene(sceneIndex, cascade) {
  const stages = cascade?.stages ?? [];
  if (stages.length < 2) return 0;
  const card = sceneIndex >= 0 ? sceneCards[sceneIndex] : byId('lesson-intro');
  if (!card) return 0;
  const surfaceRect = pageScroll.getBoundingClientRect();
  const cardRect = card.getBoundingClientRect();
  const clearance = surfaceClearance();
  const span = Math.max(1, cardRect.height - Math.max(120, surfaceRect.bottom - clearance));
  const raw = (clearance - cardRect.top) / span;
  const progress = Math.max(0, Math.min(1, raw));
  return Math.min(stages.length - 1, Math.floor(progress * stages.length));
}

function syncScrollDrivenCascade() {
  if (workspace.mode !== 'lesson' || exploreState || !navigation || scrollCascadeOverridePlayed) return;
  const target = activeCueTarget(activePresentationScene(navigation.activeIndex), activeCueId, activeStepId);
  const cascade = target?.snapshot?.annotations?.cascade ?? null;
  if (!cascade || cascade.stages?.length < 2 || target?.cascadeUi?.trigger !== 'scroll') return;
  const stageIdx = scrollCascadeStageForScene(navigation.activeIndex, cascade);
  if (rendererUnavailable) {
    if (fallbackCascadeStageIndex !== stageIdx) {
      fallbackCascadeStageIndex = stageIdx;
      updateFallbackCascadeBar();
    }
  } else if (lastCascadeState?.stageIndex !== stageIdx || !lastCascadeState?.paused) {
    rendererAdapter?.setCascadeControl?.({ paused: true, stageIndex: stageIdx });
  }
}

function applyCascadeUiPolicy(target, { restart = false } = {}) {
  const cascade = target?.snapshot?.annotations?.cascade ?? null;
  if (!cascade) {
    scrollCascadeOverridePlayed = false;
    lastCascadeState = null;
    lastCascadeStageKey = '';
    fallbackCascadeStageIndex = 0;
    renderCascadeBar(null);
    return;
  }
  const ui = target?.cascadeUi ?? { mode: 'loop', trigger: 'auto' };
  const isManual = ui.mode === 'manual' || ui.trigger === 'click';
  const isScroll = ui.trigger === 'scroll';
  if (restart) scrollCascadeOverridePlayed = false;
  if (rendererAdapter?.setCascadeControl) {
    const initialScrollStage = isScroll
      ? scrollCascadeStageForScene(navigation?.activeIndex ?? 0, cascade)
      : 0;
    rendererAdapter.setCascadeControl({
      mode: ui.mode,
      paused: isManual || isScroll || reducedMotionQuery.matches,
      stageIndex: isManual ? 0 : (isScroll ? initialScrollStage : null),
      restart,
    });
  } else if (isScroll && rendererUnavailable) {
    fallbackCascadeStageIndex = scrollCascadeStageForScene(navigation?.activeIndex ?? 0, cascade);
    updateFallbackCascadeBar();
  }
}

function renderCascadeBar(state) {
  const cascadeEl = byId('stage-cascade');
  const track = byId('cascade-track');
  const readout = byId('cascade-readout');
  const playBtn = byId('cascade-play-toggle');
  const prevBtn = byId('cascade-prev');
  const nextBtn = byId('cascade-next');
  if (!cascadeEl || !track || !readout || !playBtn || !prevBtn || !nextBtn) return;

  lastCascadeState = state;
  if (!state || !state.stages?.length || workspace.mode !== 'lesson') {
    cascadeEl.hidden = true;
    readout.textContent = '';
    return;
  }

  const stageKey = state.stages.map((s) => `${s.atMs}:${s.label}`).join('|');
  if (stageKey !== lastCascadeStageKey) {
    lastCascadeStageKey = stageKey;
    const buttons = state.stages.map((stage, idx) => {
      const btn = node('button', 'stage-cascade-dot', String(idx + 1));
      btn.type = 'button';
      btn.dataset.stageIndex = String(idx);
      btn.title = `~${stage.atMs} ms · ${stage.label}`;
      btn.setAttribute('aria-label', `Stage ${idx + 1}: ${stage.label} (~${stage.atMs} ms)`);
      btn.setAttribute('aria-pressed', 'false');
      btn.addEventListener('click', () => {
        if (rendererUnavailable) {
          fallbackCascadeStageIndex = idx;
          updateFallbackCascadeBar();
        } else {
          rendererAdapter?.setCascadeControl?.({ paused: true, stageIndex: idx });
        }
      });
      return btn;
    });
    track.replaceChildren(...buttons);
  }

  const activeIdx = Number.isInteger(state.stageIndex) && state.stageIndex >= 0
    ? state.stageIndex
    : 0;
  for (const btn of track.querySelectorAll('.stage-cascade-dot')) {
    btn.setAttribute('aria-pressed', String(Number(btn.dataset.stageIndex) === activeIdx));
  }
  const stageCount = state.stages.length;
  prevBtn.disabled = stageCount < 2 || activeIdx <= 0;
  nextBtn.disabled = stageCount < 2 || activeIdx >= stageCount - 1;
  const activeTarget = navigation
    ? activeCueTarget(activePresentationScene(navigation.activeIndex), activeCueId, activeStepId)
    : null;
  const settledTarget = Boolean(activeTarget?.snapshot?.playback?.settled);
  playBtn.hidden = rendererUnavailable || state.mode === 'manual';
  if (!playBtn.hidden) {
    const canReplay = Boolean(state.completed) && state.mode === 'once';
    const effectiveCanPlay = state.canPlay !== undefined ? Boolean(state.canPlay) : !settledTarget;
    const isPaused = Boolean(state.paused) || !effectiveCanPlay;
    const label = canReplay ? 'Replay' : (isPaused ? 'Play' : 'Pause');
    playBtn.textContent = label;
    playBtn.setAttribute('aria-label', `${label} sequence`);
    playBtn.disabled = reducedMotionQuery.matches || !effectiveCanPlay;
  }
  readout.textContent = state.summaryText ?? '';
  cascadeEl.hidden = false;
}

function updateFallbackCascadeBar() {
  if (!rendererUnavailable || workspace.mode !== 'lesson' || !navigation) return;
  const scene = activePresentationScene(navigation.activeIndex);
  const target = activeCueTarget(scene, activeCueId, activeStepId);
  const cascade = target?.snapshot?.annotations?.cascade ?? null;
  if (!cascade) {
    renderCascadeBar(null);
    return;
  }
  const clamped = Math.max(0, Math.min(cascade.stages.length - 1, fallbackCascadeStageIndex));
  fallbackCascadeStageIndex = clamped;
  const sampled = sampleChronometricCascade(cascade, 0, {
    active: true,
    reducedMotion: false,
    mode: 'manual',
    stageIndexOverride: clamped,
  });
  renderCascadeBar({
    active: true,
    mode: 'manual',
    paused: true,
    completed: false,
    stageIndex: sampled.activeStageIndex,
    stageCount: cascade.stages.length,
    activeStage: sampled.activeStage,
    stages: cascade.stages,
    summaryText: sampled.summaryText,
    phase: sampled.phase,
  });
}

function bindCascadeControls() {
  byId('cascade-play-toggle')?.addEventListener('click', () => {
    if (!lastCascadeState || rendererUnavailable || lastCascadeState.mode === 'manual') return;
    if (reducedMotionQuery.matches || lastCascadeState.canPlay === false) return;
    if (lastCascadeState.completed && lastCascadeState.mode === 'once') {
      scrollCascadeOverridePlayed = true;
      rendererAdapter?.setCascadeControl?.({ paused: false, stageIndex: null, restart: true });
    } else if (lastCascadeState.paused) {
      scrollCascadeOverridePlayed = true;
      rendererAdapter?.setCascadeControl?.({ paused: false, stageIndex: null });
    } else {
      rendererAdapter?.setCascadeControl?.({ paused: true });
    }
  });
  byId('cascade-prev')?.addEventListener('click', () => {
    if (!lastCascadeState?.stages?.length) return;
    const cur = Math.max(0, lastCascadeState.stageIndex ?? 0);
    const nextIdx = Math.max(0, cur - 1);
    if (rendererUnavailable) {
      fallbackCascadeStageIndex = nextIdx;
      updateFallbackCascadeBar();
    } else {
      rendererAdapter?.setCascadeControl?.({ paused: true, stageIndex: nextIdx });
    }
  });
  byId('cascade-next')?.addEventListener('click', () => {
    if (!lastCascadeState?.stages?.length) return;
    const cur = Math.max(0, lastCascadeState.stageIndex ?? 0);
    const nextIdx = Math.min(lastCascadeState.stages.length - 1, cur + 1);
    if (rendererUnavailable) {
      fallbackCascadeStageIndex = nextIdx;
      updateFallbackCascadeBar();
    } else {
      rendererAdapter?.setCascadeControl?.({ paused: true, stageIndex: nextIdx });
    }
  });
}

function markdownFragment(markdown, seen, { markers = [] } = {}) {
  return renderMarkdownNode(
    lessonRuntime.markdownToViewModel(markdown, {
      glossary: lesson.glossary,
      seen,
      definitions: lesson.markdownDefinitions,
      objectives: lesson?.objectives ?? [],
      entityCatalog: catalog,
      markers,
    }),
    {
      renderGlossaryTerm: glossary.renderTerm,
      renderObjectiveRef: glossary.renderObjectiveRef,
      renderEntityRef: renderProseEntityRef,
      getLesson: () => lesson,
      isLessonMode: () => workspace.mode === 'lesson',
      onExpandImage: (visual, trigger) => lightbox.open(visual, trigger),
      getLocalAssetUrls,
      getIsLocalLesson: () => lessonSourceKind === 'local',
      getBundledAssets,
    },
  );
}

const CALLOUT_LABELS = {
  predict: 'Predict before you begin',
  check: 'Quick check',
  transfer: 'Clinical & real-world transfer',
  retrieval: 'Active recall',
  boundary: 'Model boundary',
  note: 'Note',
};

function renderCalloutBlock(callout, seen, { markers = [] } = {}) {
  const box = node('aside', 'lesson-callout');
  box.dataset.kind = callout.kind;
  const header = node('div', 'lesson-callout-header');
  header.append(node('span', 'lesson-callout-kicker', CALLOUT_LABELS[callout.kind] ?? callout.kind));
  if (callout.objectives?.length) {
    const refs = node('span', 'lesson-callout-refs');
    for (const objId of callout.objectives) {
      refs.append(node('span', 'lesson-callout-ref', `LO ${objId}`));
    }
    header.append(refs);
  }
  box.append(header);
  box.append(node('h3', 'lesson-callout-title', callout.title));
  const body = node('div', 'lesson-callout-body');
  body.append(markdownFragment(callout.promptMarkdown, seen, { markers }));
  box.append(body);
  if (callout.answerMarkdown) {
    const details = document.createElement('details');
    details.className = 'lesson-callout-answer';
    details.append(node('summary', '', 'Reveal explanation'));
    const answerBody = node('div', 'lesson-callout-answer-body');
    answerBody.append(markdownFragment(callout.answerMarkdown, seen, { markers }));
    details.append(answerBody);
    details.addEventListener('toggle', () => {
      syncScrollDrivenCascade();
      syncViewportAutoProseLabels();
    });
    box.append(details);
  }
  return box;
}

function renderObjectivesBlock(objectives) {
  const box = node('section', 'lesson-callout');
  box.dataset.kind = 'objectives';
  box.setAttribute('aria-label', 'Lesson objectives');
  const header = node('div', 'lesson-callout-header');
  header.append(node('span', 'lesson-callout-kicker', 'Lesson objectives'));
  box.append(header);
  const list = node('ol', 'lesson-objectives-list');
  for (const objective of objectives) {
    const item = node('li', 'lesson-objectives-item');
    item.append(node('span', 'lesson-objective-badge', objective.id), node('span', '', objective.text));
    list.append(item);
  }
  box.append(list);
  return box;
}

function scrollCueIntoReadingBand(triggerElement) {
  cancelCueScrollSettlement();
  const destTop = cueTargetScrollTop({
    scrollTop: pageScroll.scrollTop,
    cueTop: triggerElement.getBoundingClientRect().top,
    clearanceTop: surfaceClearance(),
    viewportHeight: pageScroll.clientHeight,
    maxScrollTop: pageScroll.scrollHeight - pageScroll.clientHeight,
  });
  if (reducedMotionQuery.matches || Math.abs(destTop - pageScroll.scrollTop) < 1) {
    suppressLessonScroll = true;
    pageScroll.scrollTo({ top: destTop, behavior: 'instant' });
    suppressLessonScroll = false;
    navigation = Object.freeze({ ...navigation, lastScrollY: pageScroll.scrollTop });
    syncScrollDrivenCascade();
    syncViewportAutoProseLabels();
    return;
  }
  suppressLessonScroll = true;
  let settled = false;
  let timer = 0;
  const cleanup = () => {
    pageScroll.removeEventListener('scrollend', finish);
    clearTimeout(timer);
    suppressLessonScroll = false;
    if (cancelCueScrollSettlement === cleanup) cancelCueScrollSettlement = () => {};
  };
  const finish = () => {
    if (settled) return;
    settled = true;
    cleanup();
    suppressLessonScroll = false;
    navigation = Object.freeze({ ...navigation, lastScrollY: pageScroll.scrollTop });
    syncScrollDrivenCascade();
    syncViewportAutoProseLabels();
  };
  cancelCueScrollSettlement = cleanup;
  pageScroll.addEventListener('scrollend', finish, { once: true });
  timer = setTimeout(finish, 750);
  pageScroll.scrollTo({ top: destTop, behavior: 'smooth' });
}

function activateSceneCue(sceneIndex, cueId, {
  stepId = null,
  reason = 'cue',
  triggerElement = null,
  demoElement = null,
} = {}) {
  if (exploreState || !presentation) return;
  const targetScene = activePresentationScene(sceneIndex);
  if (!targetScene) return;
  cancelSceneFocusSettlement();
  const cue = cueId ? targetScene.cues?.find((entry) => entry.id === cueId) : null;
  const resolvedStepId = cue?.steps?.length
    ? (stepId && cue.steps.some((entry) => entry.id === stepId) ? stepId : cue.steps[0].id)
    : null;
  const target = activeCueTarget(targetScene, cueId, resolvedStepId);
  const changedScene = navigation.activeIndex !== sceneIndex;
  const changedCueOrStep = changedScene || activeCueId !== cueId || activeStepId !== resolvedStepId;
  activeCueId = cueId;
  activeStepId = resolvedStepId;
  activeCueSource = reason === 'demo' ? 'demo' : 'cue';
  activeDemoElement = reason === 'demo' ? demoElement : null;
  if (changedScene) {
    navigation = Object.freeze({ ...navigation, activeIndex: sceneIndex, lastReason: reason });
    fallbackCascadeStageIndex = 0;
  } else if (changedCueOrStep) {
    fallbackCascadeStageIndex = 0;
  }
  rendererAdapter?.setSelectionTiers?.(target?.selectionTiers?.secondary ?? []);
  rendererAdapter?.setVisualOverlays?.(target?.visualOverlays ?? EMPTY_VISUAL_OVERLAYS);
  updateActivePresentation(sceneIndex, reason, { cueId, stepId: resolvedStepId });
  controller?.activate(sceneIndex, { cueId, stepId: resolvedStepId, reason });
  applyCascadeUiPolicy(target, { restart: changedCueOrStep });
  if (reason === 'cue-click' && triggerElement) {
    scrollCueIntoReadingBand(triggerElement);
  }
}

function findLessonVisual(id) {
  return lesson?.visuals?.find((item) => item.id === id) ?? null;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
let demoInstanceCounter = 0;

function svgEl(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== null && v !== undefined) el.setAttribute(k, String(v));
  }
  return el;
}

function scotomaRectForLoss(loss, eyeSide, cx, cy, r) {
  let normalized = loss;
  if (loss === 'nasal') normalized = eyeSide === 'L' ? 'right-half' : 'left-half';
  else if (loss === 'temporal') normalized = eyeSide === 'L' ? 'left-half' : 'right-half';
  switch (normalized) {
    case 'full': return { x: cx - r, y: cy - r, width: r * 2, height: r * 2 };
    case 'left-half': return { x: cx - r, y: cy - r, width: r, height: r * 2 };
    case 'right-half': return { x: cx, y: cy - r, width: r, height: r * 2 };
    case 'upper-left': return { x: cx - r, y: cy - r, width: r, height: r };
    case 'upper-right': return { x: cx, y: cy - r, width: r, height: r };
    case 'lower-left': return { x: cx - r, y: cy, width: r, height: r };
    case 'lower-right': return { x: cx, y: cy, width: r, height: r };
    default: return null;
  }
}

function renderDemoBlock(demo, seen, { sceneIndex, markers = [] } = {}) {
  const demoUid = ++demoInstanceCounter;
  const box = node('aside', 'lesson-callout lesson-demo');
  box.dataset.kind = 'demo';
  box.dataset.demoKind = demo.kind;
  const header = node('div', 'lesson-callout-header');
  header.append(node('span', 'lesson-callout-kicker', demo.kind === 'receptive-field' ? 'Illustrative model · Interactive demo' : 'Interactive demo'));
  const statusPill = node('span', 'lesson-demo-status');
  statusPill.setAttribute('aria-live', 'polite');
  header.append(statusPill);
  box.append(header);
  box.append(node('h3', 'lesson-callout-title', demo.title));

  if (demo.promptMarkdown) {
    const body = node('div', 'lesson-callout-body');
    body.append(markdownFragment(demo.promptMarkdown, seen, { markers }));
    box.append(body);
  }

  if (demo.kind === 'image-flip') {
    const visual = findLessonVisual(demo.visual);
    const frame = node('div', 'lesson-demo-stage lesson-demo-flip-stage');
    const img = document.createElement('img');
    img.className = 'lesson-demo-flip-img';
    img.alt = visual?.alt ?? demo.title;
    img.loading = 'lazy';
    img.decoding = 'async';
    img.referrerPolicy = 'no-referrer';
    if (visual?.asset) img.dataset.declaredAsset = visual.asset;
    if (visual) {
      const url = resolveVisualUrl(visual);
      if (url) img.src = url;
    }

    const toggle = node('button', 'lesson-demo-btn', 'Invert 180°');
    toggle.type = 'button';
    toggle.setAttribute('aria-pressed', 'false');
    statusPill.textContent = demo.uprightLabel;

    let inverted = false;
    const sync = ({ triggerCue = false } = {}) => {
      img.classList.toggle('is-inverted', inverted);
      toggle.setAttribute('aria-pressed', String(inverted));
      toggle.textContent = inverted ? 'Restore upright' : 'Invert 180°';
      statusPill.textContent = inverted ? demo.invertedLabel : demo.uprightLabel;
      if (triggerCue && sceneIndex !== null && workspace.mode === 'lesson' && !exploreState) {
        const cueId = inverted ? demo.cueInverted : demo.cueUpright;
        if (cueId) activateSceneCue(sceneIndex, cueId, { reason: 'demo', demoElement: box });
      }
    };
    toggle.addEventListener('click', () => {
      inverted = !inverted;
      sync({ triggerCue: true });
    });
    if (sceneIndex !== null && (demo.cueUpright || demo.cueInverted)) {
      demoCueSyncers.push({
        sceneIndex,
        sync(cueId) {
          if (demo.cueInverted && cueId === demo.cueInverted) {
            if (!inverted) {
              inverted = true;
              sync({ triggerCue: false });
            }
          } else if (demo.cueUpright && cueId === demo.cueUpright) {
            if (inverted) {
              inverted = false;
              sync({ triggerCue: false });
            }
          }
        },
      });
    }

    const controls = node('div', 'lesson-demo-controls');
    controls.append(toggle);
    frame.append(img);
    box.append(frame, controls);
  } else if (demo.kind === 'composite-face') {
    const topVisual = findLessonVisual(demo.topVisual);
    const bottomVisual = findLessonVisual(demo.bottomVisual);
    const frame = node('div', 'lesson-demo-stage lesson-demo-composite-stage');
    const stack = node('div', 'lesson-demo-composite-stack');
    const topImg = document.createElement('img');
    topImg.className = 'lesson-demo-composite-half lesson-demo-composite-top';
    topImg.alt = topVisual?.alt ?? 'Upper face half';
    topImg.loading = 'lazy';
    topImg.decoding = 'async';
    topImg.referrerPolicy = 'no-referrer';
    if (topVisual?.asset) topImg.dataset.declaredAsset = topVisual.asset;
    if (topVisual) {
      const url = resolveVisualUrl(topVisual);
      if (url) topImg.src = url;
    }

    const seam = node('div', 'lesson-demo-composite-seam');
    seam.setAttribute('aria-hidden', 'true');

    const bottomImg = document.createElement('img');
    bottomImg.className = 'lesson-demo-composite-half lesson-demo-composite-bottom';
    bottomImg.alt = bottomVisual?.alt ?? 'Lower face half';
    bottomImg.loading = 'lazy';
    bottomImg.decoding = 'async';
    bottomImg.referrerPolicy = 'no-referrer';
    if (bottomVisual?.asset) bottomImg.dataset.declaredAsset = bottomVisual.asset;
    if (bottomVisual) {
      const url = resolveVisualUrl(bottomVisual);
      if (url) bottomImg.src = url;
    }

    stack.append(topImg, seam, bottomImg);
    frame.append(stack);

    const sliderId = `demo-offset-${demoUid}`;
    const toggle = node('button', 'lesson-demo-btn', 'Offset halves');
    toggle.type = 'button';
    toggle.setAttribute('aria-pressed', 'false');

    const label = document.createElement('label');
    label.className = 'lesson-demo-range-label';
    label.htmlFor = sliderId;
    label.textContent = 'Misalignment';
    const slider = document.createElement('input');
    slider.id = sliderId;
    slider.type = 'range';
    slider.min = '0';
    slider.max = '100';
    slider.value = '0';

    const syncOffset = (pct) => {
      const clamped = Math.max(0, Math.min(100, Number(pct) || 0));
      const isOffset = clamped >= 25;
      stack.style.setProperty('--composite-shift', String(clamped));
      slider.value = String(clamped);
      toggle.setAttribute('aria-pressed', String(isOffset));
      toggle.textContent = isOffset ? 'Align halves' : 'Offset halves';
      statusPill.textContent = isOffset ? demo.offsetLabel : demo.alignedLabel;
      frame.classList.toggle('is-offset', isOffset);
    };
    syncOffset(0);

    toggle.addEventListener('click', () => {
      syncOffset(Number(slider.value) >= 25 ? 0 : 78);
    });
    slider.addEventListener('input', () => {
      syncOffset(slider.value);
    });

    const controls = node('div', 'lesson-demo-controls');
    controls.append(toggle, label, slider);
    box.append(frame, controls);
  } else if (demo.kind === 'receptive-field') {
    let cellType = demo.defaultCellType ?? 'on-center';
    let stimulus = 'spot';
    let levelPct = 38;

    const frame = node('div', 'lesson-demo-stage lesson-demo-rf-stage');
    const clipId = `rf-aperture-clip-${demoUid}`;
    const svg = svgEl('svg', {
      class: 'lesson-demo-rf-svg',
      viewBox: '0 0 240 184',
      role: 'img',
      'aria-label': 'Center-surround retinal ganglion receptive field diagram',
    });
    const defs = svgEl('defs');
    const clip = svgEl('clipPath', { id: clipId });
    clip.append(svgEl('circle', { cx: 120, cy: 92, r: 74 }));
    defs.append(clip);
    svg.append(defs);

    const cx = 120;
    const cy = 92;
    const rOuter = 74;
    const rSurround = Math.round(rOuter * 0.92);
    const rCenter = Math.round(rOuter * 0.38);

    svg.append(svgEl('circle', {
      cx, cy, r: rOuter, fill: '#050a10', stroke: 'rgba(148, 181, 215, 0.3)', 'stroke-width': 1.4,
    }));
    const surroundRing = svgEl('circle', {
      cx, cy, r: rSurround, fill: 'rgba(255, 139, 131, 0.08)', stroke: '#ff8b83',
      'stroke-width': 1.6, 'stroke-dasharray': '5 4',
    });
    const centerDisc = svgEl('circle', {
      cx, cy, r: rCenter, fill: 'rgba(67, 220, 203, 0.14)', stroke: '#43dccb',
      'stroke-width': 1.8, 'stroke-dasharray': '4 3',
    });

    const stimGroup = svgEl('g', { 'clip-path': `url(#${clipId})` });
    const spotBeam = svgEl('circle', {
      cx, cy, r: 28, fill: 'rgba(255, 220, 140, 0.38)', stroke: '#ffd166', 'stroke-width': 1.8,
    });
    const edgeBeam = svgEl('rect', {
      x: cx - rOuter, y: cy - rOuter, width: 0, height: rOuter * 2, fill: 'rgba(255, 220, 140, 0.38)',
    });
    const edgeLine = svgEl('line', {
      x1: cx - rOuter, y1: cy - rOuter, x2: cx - rOuter, y2: cy + rOuter,
      stroke: '#ffd166', 'stroke-width': 2,
    });
    stimGroup.append(spotBeam, edgeBeam, edgeLine);

    const centerSign = svgEl('text', {
      x: cx, y: cy + 5, 'text-anchor': 'middle', fill: '#bff8f1',
      'font-family': 'ui-monospace, SFMono-Regular, monospace', 'font-size': 15, 'font-weight': 700,
    });
    const surroundSign = svgEl('text', {
      x: cx, y: cy - rCenter - 16, 'text-anchor': 'middle', fill: '#ffc0ba',
      'font-family': 'ui-monospace, SFMono-Regular, monospace', 'font-size': 13, 'font-weight': 700,
    });
    svg.append(surroundRing, centerDisc, stimGroup, centerSign, surroundSign);

    const readoutRow = node('div', 'lesson-demo-rf-readout');
    const meterWrap = node('div', 'lesson-demo-rf-meter');
    const meterFill = node('div', 'lesson-demo-rf-meter-fill');
    meterWrap.append(meterFill);
    const rateLabel = node('span', 'lesson-demo-rf-rate', '100% drive');
    readoutRow.append(node('span', 'lesson-demo-rf-label', 'Relative firing (illustrative)'), meterWrap, rateLabel);

    const rasterSvg = svgEl('svg', {
      class: 'lesson-demo-rf-raster',
      viewBox: '0 0 260 28',
      'aria-hidden': 'true',
    });
    rasterSvg.append(svgEl('rect', {
      x: 1, y: 1, width: 258, height: 26, rx: 4, fill: '#050a10', stroke: 'rgba(148, 181, 215, 0.2)',
    }));
    const rasterTicksGroup = svgEl('g');
    rasterSvg.append(rasterTicksGroup);

    frame.append(svg, readoutRow, rasterSvg);

    const cellToggle = node('button', 'lesson-demo-btn', 'ON-center');
    cellToggle.type = 'button';
    const stimToggle = node('button', 'lesson-demo-btn', 'Spot stimulus');
    stimToggle.type = 'button';
    const presetDark = node('button', 'lesson-demo-btn', 'Dark');
    presetDark.type = 'button';
    const presetCenter = node('button', 'lesson-demo-btn', 'Center spot');
    presetCenter.type = 'button';
    const presetFull = node('button', 'lesson-demo-btn', 'Full light');
    presetFull.type = 'button';

    const sliderId = `demo-rf-${demoUid}`;
    const sliderLabel = document.createElement('label');
    sliderLabel.className = 'lesson-demo-range-label';
    sliderLabel.htmlFor = sliderId;
    const slider = document.createElement('input');
    slider.id = sliderId;
    slider.type = 'range';
    slider.min = '0';
    slider.max = '100';
    slider.value = String(levelPct);

    const syncRf = () => {
      const res = evaluateReceptiveField({ cellType, stimulus, levelPct });
      const isOn = cellType === 'on-center';
      centerDisc.setAttribute('fill', isOn ? 'rgba(67, 220, 203, 0.14)' : 'rgba(255, 139, 131, 0.14)');
      centerDisc.setAttribute('stroke', isOn ? '#43dccb' : '#ff8b83');
      surroundRing.setAttribute('fill', isOn ? 'rgba(255, 139, 131, 0.08)' : 'rgba(67, 220, 203, 0.08)');
      surroundRing.setAttribute('stroke', isOn ? '#ff8b83' : '#43dccb');
      centerSign.textContent = isOn ? '+' : '−';
      centerSign.setAttribute('fill', isOn ? '#bff8f1' : '#ffc0ba');
      surroundSign.textContent = isOn ? '− surround' : '+ surround';
      surroundSign.setAttribute('fill', isOn ? '#ffc0ba' : '#bff8f1');

      if (stimulus === 'spot') {
        const beamR = (res.levelPct / 100) * rOuter;
        spotBeam.setAttribute('r', beamR.toFixed(1));
        spotBeam.style.display = res.levelPct > 0 ? '' : 'none';
        edgeBeam.style.display = 'none';
        edgeLine.style.display = 'none';
      } else {
        const beamW = (res.levelPct / 100) * (rOuter * 2);
        const edgeX = cx - rOuter + beamW;
        edgeBeam.setAttribute('width', beamW.toFixed(1));
        edgeBeam.style.display = res.levelPct > 0 ? '' : 'none';
        edgeLine.setAttribute('x1', edgeX.toFixed(1));
        edgeLine.setAttribute('x2', edgeX.toFixed(1));
        edgeLine.style.display = res.levelPct > 0 && res.levelPct < 100 ? '' : 'none';
        spotBeam.style.display = 'none';
      }

      meterFill.style.width = `${res.ratePct}%`;
      meterFill.dataset.drive = res.ratePct >= 60 ? 'high' : (res.ratePct <= 18 ? 'low' : 'mid');
      rateLabel.textContent = `${res.ratePct}%`;
      statusPill.textContent = res.stateLabel;

      const tickColor = res.ratePct >= 60 ? '#43dccb' : (res.ratePct <= 18 ? '#ff8b83' : '#9db0c4');
      rasterTicksGroup.replaceChildren(...res.spikeTicks.map((xPct) => {
        const x = 6 + (xPct / 100) * 248;
        return svgEl('line', {
          x1: x.toFixed(1), y1: 5, x2: x.toFixed(1), y2: 23,
          stroke: tickColor, 'stroke-width': 2.2, 'stroke-linecap': 'round',
        });
      }));

      cellToggle.textContent = isOn ? 'Cell: ON-center' : 'Cell: OFF-center';
      cellToggle.setAttribute('aria-pressed', String(!isOn));
      stimToggle.textContent = stimulus === 'spot' ? 'Stimulus: Spot' : 'Stimulus: Edge';
      stimToggle.setAttribute('aria-pressed', String(stimulus === 'edge'));
      presetCenter.textContent = stimulus === 'spot' ? 'Center spot' : 'Edge at center';
      sliderLabel.textContent = stimulus === 'spot' ? 'Spot size' : 'Edge position';
      slider.value = String(res.levelPct);
    };

    cellToggle.addEventListener('click', () => {
      cellType = cellType === 'on-center' ? 'off-center' : 'on-center';
      syncRf();
    });
    stimToggle.addEventListener('click', () => {
      stimulus = stimulus === 'spot' ? 'edge' : 'spot';
      levelPct = stimulus === 'spot' ? 38 : 50;
      syncRf();
    });
    presetDark.addEventListener('click', () => { levelPct = 0; syncRf(); });
    presetCenter.addEventListener('click', () => { levelPct = stimulus === 'spot' ? 38 : 50; syncRf(); });
    presetFull.addEventListener('click', () => { levelPct = 100; syncRf(); });
    slider.addEventListener('input', () => { levelPct = Number(slider.value); syncRf(); });

    syncRf();
    const controls = node('div', 'lesson-demo-controls');
    controls.append(cellToggle, stimToggle, presetDark, presetCenter, presetFull, sliderLabel, slider);
    box.append(frame, controls);
  } else if (demo.kind === 'visual-field-lesion') {
    let activeSiteIdx = 0;
    const frame = node('div', 'lesson-demo-stage lesson-demo-vf-stage');
    const svg = svgEl('svg', {
      class: 'lesson-demo-vf-svg',
      viewBox: '0 0 360 162',
      role: 'img',
      'aria-label': 'Binocular patient visual-field loss charts for left and right eyes',
    });
    const defs = svgEl('defs');
    const leftClipId = `vf-clip-l-${demoUid}`;
    const rightClipId = `vf-clip-r-${demoUid}`;
    const r = 52;
    const leftCenter = { x: 92, y: 84 };
    const rightCenter = { x: 268, y: 84 };
    for (const [id, c] of [[leftClipId, leftCenter], [rightClipId, rightCenter]]) {
      const clip = svgEl('clipPath', { id });
      clip.append(svgEl('circle', { cx: c.x, cy: c.y, r }));
      defs.append(clip);
    }
    svg.append(defs);

    const scotomaLayers = {};
    for (const [eyeSide, titleText, c, clipId, leftTag, rightTag] of [
      ['L', 'Left eye field', leftCenter, leftClipId, 'Temp', 'Nas'],
      ['R', 'Right eye field', rightCenter, rightClipId, 'Nas', 'Temp'],
    ]) {
      const title = svgEl('text', {
        x: c.x, y: 18, 'text-anchor': 'middle', fill: '#edf4fb',
        'font-family': 'ui-monospace, SFMono-Regular, monospace', 'font-size': 12, 'font-weight': 700,
      });
      title.textContent = titleText;
      svg.append(title);
      svg.append(svgEl('circle', {
        cx: c.x, cy: c.y, r, fill: '#050a10', stroke: 'rgba(148, 181, 215, 0.36)', 'stroke-width': 1.4,
      }));
      const scotoma = svgEl('rect', {
        x: 0, y: 0, width: 0, height: 0,
        fill: 'rgba(255, 107, 107, 0.56)', stroke: '#ff8b83', 'stroke-width': 1.5,
        'clip-path': `url(#${clipId})`,
      });
      scotomaLayers[eyeSide] = scotoma;
      svg.append(scotoma);
      svg.append(svgEl('line', {
        x1: c.x - r, y1: c.y, x2: c.x + r, y2: c.y,
        stroke: 'rgba(148, 181, 215, 0.35)', 'stroke-width': 1, 'stroke-dasharray': '3 3',
      }));
      svg.append(svgEl('line', {
        x1: c.x, y1: c.y - r, x2: c.x, y2: c.y + r,
        stroke: 'rgba(148, 181, 215, 0.35)', 'stroke-width': 1, 'stroke-dasharray': '3 3',
      }));
      const tL = svgEl('text', {
        x: c.x - r - 6, y: c.y + 4, 'text-anchor': 'end', fill: '#9db0c4',
        'font-family': 'ui-monospace, SFMono-Regular, monospace', 'font-size': 10,
      });
      tL.textContent = leftTag;
      const tR = svgEl('text', {
        x: c.x + r + 6, y: c.y + 4, 'text-anchor': 'start', fill: '#9db0c4',
        'font-family': 'ui-monospace, SFMono-Regular, monospace', 'font-size': 10,
      });
      tR.textContent = rightTag;
      svg.append(tL, tR);
    }

    const siteSummary = node('p', 'lesson-demo-vf-summary');
    frame.append(svg, siteSummary);

    const controls = node('div', 'lesson-demo-controls');
    const siteButtons = demo.sites.map((site, idx) => {
      const btn = node('button', 'lesson-demo-btn', site.label);
      btn.type = 'button';
      btn.dataset.siteId = site.id;
      btn.setAttribute('aria-pressed', String(idx === 0));
      btn.addEventListener('click', () => syncSite(idx, { triggerCue: true }));
      controls.append(btn);
      return btn;
    });

    function syncSite(idx, { triggerCue = false } = {}) {
      activeSiteIdx = idx;
      const site = demo.sites[idx];
      statusPill.textContent = site.syndrome;
      siteSummary.textContent = site.summary;
      for (const [eyeSide, loss, c] of [
        ['L', site.leftEyeLoss, leftCenter],
        ['R', site.rightEyeLoss, rightCenter],
      ]) {
        const rect = scotomaRectForLoss(loss, eyeSide, c.x, c.y, r);
        const el = scotomaLayers[eyeSide];
        if (!rect) {
          el.style.display = 'none';
        } else {
          el.style.display = '';
          el.setAttribute('x', rect.x);
          el.setAttribute('y', rect.y);
          el.setAttribute('width', rect.width);
          el.setAttribute('height', rect.height);
        }
      }
      siteButtons.forEach((btn, i) => btn.setAttribute('aria-pressed', String(i === idx)));
      if (triggerCue && site.cue && sceneIndex !== null && workspace.mode === 'lesson' && !exploreState) {
        activateSceneCue(sceneIndex, site.cue, { reason: 'demo', demoElement: box });
      }
    }

    syncSite(activeSiteIdx, { triggerCue: false });
    if (sceneIndex !== null && demo.sites.some((site) => site.cue)) {
      demoCueSyncers.push({
        sceneIndex,
        sync(cueId) {
          if (!cueId) return;
          const matchIdx = demo.sites.findIndex((site) => site.cue === cueId);
          if (matchIdx >= 0 && matchIdx !== activeSiteIdx) {
            syncSite(matchIdx, { triggerCue: false });
          }
        },
      });
    }
    box.append(frame, controls);
  }

  const caption = node('p', 'lesson-demo-caption', demo.caption);
  box.append(caption);
  return box;
}

function renderBlockSequence(blocks, seen, { sceneIndex = null, markers = [] } = {}) {
  const fragment = document.createDocumentFragment();
  let currentGroup = null;
  let currentGroupId = null;

  const flushGroup = () => {
    currentGroup = null;
    currentGroupId = null;
  };

  for (const block of blocks) {
    if (block.type !== 'cue' || !block.group || block.group !== currentGroupId) {
      flushGroup();
    }
    if (block.type === 'markdown') {
      fragment.append(markdownFragment(block.markdown, seen, { markers }));
    } else if (block.type === 'callout') {
      fragment.append(renderCalloutBlock(block, seen, { markers }));
    } else if (block.type === 'demo') {
      fragment.append(renderDemoBlock(block, seen, { sceneIndex, markers }));
    } else if (block.type === 'cue' && sceneIndex !== null) {
      const triggerMode = block.trigger ?? 'both';
      const wrap = node('div', 'lesson-cue');
      wrap.dataset.sceneIndex = String(sceneIndex);
      wrap.dataset.cueId = block.id;
      wrap.dataset.cueTrigger = triggerMode;
      const button = node('button', 'lesson-cue-trigger');
      button.type = 'button';
      button.dataset.sceneIndex = String(sceneIndex);
      button.dataset.cueId = block.id;
      button.setAttribute('aria-pressed', 'false');
      button.append(node('span', 'lesson-cue-dot'), node('span', '', block.label));
      if (triggerMode === 'click') {
        button.append(node('span', 'lesson-cue-trigger-badge', 'Click'));
      }
      button.addEventListener('click', () => activateSceneCue(sceneIndex, block.id, {
        reason: 'cue-click',
        triggerElement: wrap,
      }));
      wrap.append(button);
      if (block.steps?.length) {
        const stepsRail = node('div', 'lesson-cue-steps');
        stepsRail.setAttribute('role', 'group');
        stepsRail.setAttribute('aria-label', `${block.label} steps`);
        const prevBtn = node('button', 'lesson-cue-step-nav', '←');
        prevBtn.type = 'button';
        prevBtn.setAttribute('aria-label', 'Previous step');
        prevBtn.addEventListener('click', () => {
          const curIdx = Math.max(0, block.steps.findIndex((s) => s.id === activeStepId));
          const nextStep = block.steps[Math.max(0, curIdx - 1)];
          if (nextStep) activateSceneCue(sceneIndex, block.id, { stepId: nextStep.id, reason: 'cue-click' });
        });
        stepsRail.append(prevBtn);
        const stepButtons = block.steps.map((step, idx) => {
          const sBtn = node('button', 'lesson-cue-step-btn', `${idx + 1}. ${step.label}`);
          sBtn.type = 'button';
          sBtn.dataset.stepId = step.id;
          sBtn.dataset.cueId = block.id;
          sBtn.setAttribute('aria-pressed', 'false');
          sBtn.addEventListener('click', () => activateSceneCue(sceneIndex, block.id, {
            stepId: step.id,
            reason: 'cue-click',
          }));
          stepsRail.append(sBtn);
          return { stepId: step.id, button: sBtn, stepIndex: idx };
        });
        const nextBtn = node('button', 'lesson-cue-step-nav', '→');
        nextBtn.type = 'button';
        nextBtn.setAttribute('aria-label', 'Next step');
        nextBtn.addEventListener('click', () => {
          const curIdx = Math.max(0, block.steps.findIndex((s) => s.id === activeStepId));
          const nextStep = block.steps[Math.min(block.steps.length - 1, curIdx + 1)];
          if (nextStep) activateSceneCue(sceneIndex, block.id, { stepId: nextStep.id, reason: 'cue-click' });
        });
        stepsRail.append(nextBtn);
        stepControls.push({
          sceneIndex,
          cueId: block.id,
          prevButton: prevBtn,
          nextButton: nextBtn,
          stepButtons,
        });
        wrap.append(stepsRail);
      }
      cueTriggers.push({ element: wrap, button, sceneIndex, cueId: block.id, trigger: triggerMode });
      if (block.group) {
        if (!currentGroup) {
          currentGroup = node('div', 'lesson-cue-group');
          currentGroup.setAttribute('role', 'group');
          currentGroup.dataset.cueGroup = block.group;
          currentGroupId = block.group;
          fragment.append(currentGroup);
        }
        currentGroup.append(wrap);
      } else {
        fragment.append(wrap);
      }
    }
  }
  return fragment;
}

function syncStageLegendAndCaption(scene, target, snapshot) {
  const captionEl = byId('stage-caption');
  const legendEl = byId('stage-legend');
  const captionText = target?.caption ?? scene?.caption ?? '';
  captionEl.textContent = captionText;
  captionEl.hidden = !captionText;

  const legendMode = target?.legend ?? scene?.legend ?? 'off';
  if (!legendMode || legendMode === 'off') {
    legendEl.replaceChildren();
    legendEl.hidden = true;
    return;
  }

  const selectedId = snapshot.selection?.selected ?? null;
  const emphasizedSet = new Set(snapshot.selection?.emphasized ?? []);
  const secondarySet = new Set(target?.selectionTiers?.secondary ?? []);
  const stripHemi = (ref) => ref.replace(/:[LR]$/, '');
  const rawIds = Array.isArray(legendMode)
    ? legendMode
    : snapshot.visibility.entities.filter((id) => id !== 'layer.cortex' && id !== 'layer.labels');
  const items = [];
  for (const rawId of rawIds) {
    const entity = catalog.entitiesById[rawId];
    if (!entity) continue;
    const hasSelected = selectedId === rawId;
    const hasPrimary = hasSelected || emphasizedSet.has(rawId);
    const hasR = emphasizedSet.has(`${rawId}:R`);
    const hasL = emphasizedSet.has(`${rawId}:L`);
    const hasSec = secondarySet.has(rawId);
    const secR = secondarySet.has(`${rawId}:R`);
    const secL = secondarySet.has(`${rawId}:L`);
    const primR = hasPrimary || hasR;
    const primL = hasPrimary || hasL;
    const isFocused = hasPrimary || hasR || hasL;
    const hemiTag = primR && !primL ? 'R' : (primL && !primR ? 'L' : null);
    const li = node('li', 'stage-legend-item');
    const swatch = node('span', 'stage-legend-swatch');
    const color = entityColorById.get(rawId) ?? entityColorById.get(stripHemi(rawId));
    if (color) swatch.style.color = color;
    li.append(swatch, node('span', '', entity.label));
    if (primR && !primL && (secL || hasSec)) {
      li.append(node('span', 'stage-legend-role', '(R > L)'));
    } else if (primL && !primR && (secR || hasSec)) {
      li.append(node('span', 'stage-legend-role', '(L > R)'));
    } else if (!isFocused && (hasSec || secL || secR)) {
      const secHemi = secR && !secL ? 'R' : (secL && !secR ? 'L' : null);
      const roleParts = [secHemi, 'secondary'].filter(Boolean);
      li.append(node('span', 'stage-legend-role', `(${roleParts.join(' · ')})`));
    } else if (hemiTag || isFocused) {
      const roleParts = [hemiTag, isFocused ? 'focus' : null].filter(Boolean);
      li.append(node('span', 'stage-legend-role', `(${roleParts.join(' · ')})`));
    }
    items.push(li);
  }
  legendEl.replaceChildren(...items);
  legendEl.hidden = items.length === 0;
}

function renderLessonIdentity() {
  const statusLabel = presentation.statusLabel;
  byId('lesson-brand-title').textContent = lesson.title;
  document.querySelector('.brand').setAttribute(
    'aria-label',
    `Brain Atlas home: ${lesson.title}${statusLabel ? ', Draft' : ''}`,
  );
  const headerStatus = byId('lesson-status');
  headerStatus.textContent = statusLabel ?? '';
  headerStatus.hidden = !statusLabel;
  document.title = `Brain Atlas — ${lesson.title}${statusLabel ? ` ${statusLabel}` : ''}`;
  skipLink.textContent = 'Skip to lesson';
  skipLink.href = '#lesson-reader';
}

function renderAtlasIdentity() {
  glossary.close();
  byId('lesson-brand-title').textContent = 'Visual system atlas';
  document.querySelector('.brand').setAttribute('aria-label', 'Brain Atlas home');
  byId('lesson-status').hidden = true;
  document.title = 'Brain Atlas — Explore the human visual system';
  skipLink.textContent = 'Skip to atlas';
  skipLink.href = '#stage';
}

function renderLesson() {
  glossary.clear();
  activeCueId = null;
  activeStepId = null;
  activeCueSource = 'scroll';
  activeDemoElement = null;
  activeProseHighlight = null;
  lastCascadeState = null;
  lastCascadeStageKey = '';
  fallbackCascadeStageIndex = 0;
  cueTriggers = [];
  stepControls = [];
  demoCueSyncers = [];
  const seen = new Set();
  const statusLabel = presentation.statusLabel;
  renderLessonIdentity();
  const intro = byId('lesson-intro');
  const introMarkers = collectSceneMarkers(presentation.entryScene);
  intro.replaceChildren(
    lesson.introductionBlocks?.length
      ? renderBlockSequence(lesson.introductionBlocks, seen, { markers: introMarkers })
      : markdownFragment(lesson.introductionMarkdown, seen, { markers: introMarkers }),
  );
  const title = intro.querySelector('h1');
  if (title) {
    title.id = 'lesson-title';
    title.tabIndex = -1;
  }
  if (lesson.objectives?.length) {
    intro.append(renderObjectivesBlock(lesson.objectives));
  }
  const meta = node('div', 'lesson-meta');
  if (statusLabel) {
    const status = node('span', 'lesson-status', statusLabel);
    status.setAttribute('aria-label', 'Lesson status: Draft');
    meta.append(status);
  }
  if (lessonSourceKind === 'local') meta.append(node('span', '', 'Local lesson · not saved'));
  meta.append(node('span', '', `${presentation.scenes.length} scenes`), node('span', '', 'Data, models & limitations disclosed'));
  intro.append(meta);

  const fragment = document.createDocumentFragment();
  sceneCards = presentation.scenes.map((scene, index) => {
    const card = node('section', 'lesson-scene');
    card.id = `scene-${scene.id}`;
    card.dataset.sceneIndex = index;
    card.setAttribute('aria-label', `Scene ${index + 1}: ${scene.title}`);
    const rail = node('div', 'scene-rail');
    rail.append(node('span', 'scene-number', String(index + 1).padStart(2, '0')));
    const content = node('div', 'scene-copy');
    const sceneMarkers = collectSceneMarkers(scene);
    content.append(
      scene.blocks?.length
        ? renderBlockSequence(scene.blocks, seen, { sceneIndex: index, markers: sceneMarkers })
        : markdownFragment(scene.proseMarkdown, seen, { markers: sceneMarkers }),
    );
    const heading = content.querySelector('h1, h2, h3, h4, h5, h6');
    if (heading) heading.tabIndex = -1;
    card.append(rail, content);
    fragment.append(card);
    return card;
  });
  sceneContainer.replaceChildren(fragment);
  visuals.renderSelector();
}

function syncSceneTransport(index) {
  const isEntry = index === -1;
  const isComplete = index === presentation.scenes.length - 1;
  const previous = byId('scene-previous');
  const next = byId('scene-next');
  app.dataset.lessonCompletion = String(isComplete);
  byId('scene-position').textContent = isEntry ? 'Scroll to begin' : (isComplete ? 'Lesson complete' : `Scene ${index + 1} of ${presentation.scenes.length}`);
  previous.disabled = isEntry;
  previous.textContent = isComplete
    ? (activeLessonKey === 'checked:retina-to-v1' ? '← Review prediction' : '← Review opening')
    : '← Previous';
  next.disabled = isComplete && rendererUnavailable;
  next.textContent = isComplete
    ? (rendererUnavailable ? 'Atlas unavailable' : 'Explore in Atlas →')
    : 'Next →';
}

function updateActivePresentation(index, reason = 'initial', {
  cueId = activeCueId,
  stepId = activeStepId,
  snapshot,
  visualId,
} = {}) {
  const scene = activePresentationScene(index);
  const target = activeCueTarget(scene, cueId, stepId);
  const resolvedSnapshot = snapshot ?? target.snapshot;
  const resolvedVisualId = visualId ?? resolvedSnapshot.visual.id;
  sceneCards.forEach((card, cardIndex) => {
    const active = cardIndex === index;
    card.classList.toggle('is-active', active);
    if (active) card.setAttribute('aria-current', 'step'); else card.removeAttribute('aria-current');
  });
  let activeCueOrder = -1;
  if (cueId) {
    activeCueOrder = cueTriggers.findIndex((t) => t.sceneIndex === index && t.cueId === cueId);
  }
  cueTriggers.forEach((trigger, triggerIdx) => {
    const pressed = trigger.sceneIndex === index && trigger.cueId === cueId;
    trigger.button.setAttribute('aria-pressed', String(pressed));
    let state = 'upcoming';
    if (pressed) state = 'active';
    else if (trigger.sceneIndex < index) state = 'passed';
    else if (trigger.sceneIndex === index && activeCueOrder !== -1 && triggerIdx < activeCueOrder) state = 'passed';
    trigger.element.dataset.cueState = state;
  });
  for (const ctrl of stepControls) {
    const cueActive = ctrl.sceneIndex === index && ctrl.cueId === cueId;
    const currentStepIdx = cueActive
      ? Math.max(0, ctrl.stepButtons.findIndex((b) => b.stepId === (target?.stepId ?? stepId)))
      : -1;
    ctrl.stepButtons.forEach(({ stepId: btnStepId, button }) => {
      button.setAttribute('aria-pressed', String(cueActive && btnStepId === (target?.stepId ?? stepId)));
    });
    ctrl.prevButton.disabled = !cueActive || currentStepIdx <= 0;
    ctrl.nextButton.disabled = !cueActive || currentStepIdx >= ctrl.stepButtons.length - 1;
  }
  for (const syncer of demoCueSyncers) {
    if (syncer.sceneIndex === index) syncer.sync(cueId ?? null);
  }
  rendererAdapter?.setSelectionTiers?.(target?.selectionTiers?.secondary ?? []);
  rendererAdapter?.setVisualOverlays?.(target?.visualOverlays ?? EMPTY_VISUAL_OVERLAYS);
  panels.syncAnatomyAvailability(resolvedSnapshot);
  visuals.show(resolvedVisualId, resolvedSnapshot.visual.layout);
  syncStageLegendAndCaption(scene, target, resolvedSnapshot);
  if (rendererUnavailable) {
    updateFallbackCascadeBar();
  }
  syncProseEntityRefStates(resolvedSnapshot);
  syncViewportAutoProseLabels();
  const isEntry = index === -1;
  const count = presentation.scenes.length;
  byId('scene-count').textContent = isEntry ? 'Topic overview' : `Scene ${index + 1} of ${count}`;
  byId('stage-heading').textContent = isEntry ? lesson.title : scene.title;
  const isComplete = index === count - 1;
  syncSceneTransport(index);
  byId('stage-fallback').querySelector('#fallback-message').textContent = isEntry
    ? `Topic overview: ${lesson.title}. Scroll to begin the first scene; Model & sources describes the displayed pathway.`
    : `Current scene: ${scene.title}. Refer to the active lesson section and Model & sources for its anatomy and limitations.`;
  panels.renderFidelity(index);
  const cueAnnouncement = reason === 'cue' || reason === 'cue-click' || reason === 'demo' ? `: ${target.label}` : '';
  byId('announcer').textContent = reason === 'initial'
    ? ''
    : (isEntry
      ? `Topic overview: ${lesson.title}`
      : (isComplete
        ? `Lesson complete. Scene ${index + 1}: ${scene.title}${cueAnnouncement}`
        : `Scene ${index + 1}: ${scene.title}${cueAnnouncement}`));
  const fieldset = byId('viewer-controls-fieldset');
  fieldset.disabled = true;
  byId('viewer-policy-note').textContent = 'This lesson scene controls the display. Use Explore this scene to unlock viewer controls.';
  // Heading/visual reflow can trigger scroll anchoring. That is not reading input.
  navigation = Object.freeze({ ...navigation, lastScrollY: pageScroll.scrollTop });
}

function focusSceneAfterScroll(target) {
  cancelSceneFocusSettlement();
  if (reducedMotionQuery.matches) {
    target.focus({ preventScroll: true });
    return;
  }
  let focused = false;
  let timer = 0;
  const cleanup = () => {
    pageScroll.removeEventListener('scrollend', focus);
    clearTimeout(timer);
    if (cancelSceneFocusSettlement === cleanup) cancelSceneFocusSettlement = () => {};
  };
  const focus = () => {
    if (focused) return;
    focused = true;
    cleanup();
    target.focus({ preventScroll: true });
    syncScrollDrivenCascade();
    syncViewportAutoProseLabels();
  };
  cancelSceneFocusSettlement = cleanup;
  pageScroll.addEventListener('scrollend', focus, { once: true });
  timer = setTimeout(focus, 700);
}

function scrollToSurfaceTarget(target) {
  pageScroll.scrollTo({
    top: targetScrollTop({
      scrollTop: pageScroll.scrollTop,
      targetTop: target.getBoundingClientRect().top,
      clearanceTop: surfaceClearance(),
      maxScrollTop: pageScroll.scrollHeight - pageScroll.clientHeight,
    }),
    behavior: reducedMotionQuery.matches ? 'instant' : 'smooth',
  });
}

function applyExplicitNavigation(next) {
  if (next === navigation) return;
  cancelCueScrollSettlement();
  navigation = next;
  activeCueId = null;
  activeStepId = null;
  activeCueSource = 'scroll';
  activeDemoElement = null;
  fallbackCascadeStageIndex = 0;
  const target = activeCueTarget(activePresentationScene(next.activeIndex), null, null);
  rendererAdapter?.setSelectionTiers?.(target?.selectionTiers?.secondary ?? []);
  rendererAdapter?.setVisualOverlays?.(target?.visualOverlays ?? EMPTY_VISUAL_OVERLAYS);
  updateActivePresentation(next.activeIndex, next.lastReason, { cueId: null, stepId: null });
  if (controller) controller.activate(next.activeIndex, { cueId: null, stepId: null, reason: next.lastReason });
  applyCascadeUiPolicy(target, { restart: true });
  const destination = next.activeIndex === -1 ? byId('lesson-intro') : sceneCards[next.activeIndex];
  const focusTarget = destination.querySelector('h1, h2, h3, h4, h5, h6') ?? destination;
  scrollToSurfaceTarget(focusTarget);
  focusSceneAfterScroll(focusTarget);
}

function moveExplicit(delta) {
  if (exploreState) return;
  applyExplicitNavigation(moveScene(navigation, delta));
}

function reviewLessonOpening() {
  if (exploreState) return;
  const firstIndex = navigation.hasEntryScene ? -1 : 0;
  let next = navigation;
  while (next.activeIndex > firstIndex) next = moveScene(next, -1);
  applyExplicitNavigation(next);
}

function scrollCueForScene(sceneIndex) {
  const cueLine = cueActivationLine({
    clearanceTop: surfaceClearance(),
    viewportHeight: pageScroll.clientHeight,
  });
  let matched = null;
  for (const trigger of cueTriggers) {
    if (trigger.sceneIndex !== sceneIndex) continue;
    if (trigger.trigger === 'click') continue;
    if (trigger.element.getBoundingClientRect().top <= cueLine) matched = trigger.cueId;
  }
  return matched;
}

function onScroll() {
  if (exploreState || suppressLessonScroll || scrollFrame) return;
  scrollFrame = requestAnimationFrame(() => {
    scrollFrame = 0;
    if (exploreState) return;
    const surfaceRect = pageScroll.getBoundingClientRect();
    const surfaceTop = surfaceRect.top;
    const next = updateSceneFromScroll(navigation, {
      anchorTops: relativeAnchorTops(
        sceneCards.map((card) => card.getBoundingClientRect().top),
        surfaceTop,
      ),
      viewportHeight: pageScroll.clientHeight,
      scrollY: pageScroll.scrollTop,
    });
    const sceneChanged = next.activeIndex !== navigation.activeIndex;
    let keepDemoCue = false;
    if (!sceneChanged && activeCueSource === 'demo' && activeDemoElement) {
      const demoRect = activeDemoElement.getBoundingClientRect();
      keepDemoCue = demoRect.bottom > surfaceTop + 32 && demoRect.top < surfaceRect.bottom - 32;
    }
    const scrollMatchedCueId = keepDemoCue ? activeCueId : scrollCueForScene(next.activeIndex);
    const activeTriggerIdx = !sceneChanged && activeCueId
      ? cueTriggers.findIndex((t) => t.sceneIndex === next.activeIndex && t.cueId === activeCueId)
      : -1;
    const activeTrigger = activeTriggerIdx >= 0 ? cueTriggers[activeTriggerIdx] : null;
    const scrollMatchedIdx = scrollMatchedCueId
      ? cueTriggers.findIndex((t) => t.sceneIndex === next.activeIndex && t.cueId === scrollMatchedCueId)
      : -1;
    const keepClickCue = !sceneChanged
      && activeTrigger?.trigger === 'click'
      && (scrollMatchedCueId === null || scrollMatchedIdx < activeTriggerIdx);
    const nextCueId = (keepDemoCue || keepClickCue) ? activeCueId : scrollMatchedCueId;
    const cueChanged = nextCueId !== activeCueId;
    navigation = next;
    if (sceneChanged || cueChanged) {
      const cue = nextCueId
        ? activePresentationScene(next.activeIndex)?.cues?.find((entry) => entry.id === nextCueId)
        : null;
      activeCueId = nextCueId;
      activeStepId = cue?.steps?.length ? cue.steps[0].id : null;
      fallbackCascadeStageIndex = 0;
      if (sceneChanged || (!keepDemoCue && !keepClickCue)) {
        activeCueSource = 'scroll';
        activeDemoElement = null;
      }
      const target = activeCueTarget(activePresentationScene(next.activeIndex), activeCueId, activeStepId);
      const reason = sceneChanged ? next.lastReason : 'cue';
      rendererAdapter?.setSelectionTiers?.(target?.selectionTiers?.secondary ?? []);
      rendererAdapter?.setVisualOverlays?.(target?.visualOverlays ?? EMPTY_VISUAL_OVERLAYS);
      updateActivePresentation(next.activeIndex, reason, { cueId: activeCueId, stepId: activeStepId });
      if (controller) controller.activate(next.activeIndex, { cueId: activeCueId, stepId: activeStepId, reason });
      applyCascadeUiPolicy(target, { restart: true });
    } else {
      syncScrollDrivenCascade();
      syncViewportAutoProseLabels();
    }
  });
}

function keyboardTargetKind(target) {
  if (!(target instanceof Element)) return 'page';
  if (target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])')) return 'editable';
  if (target.closest('button, summary')) return 'interactive';
  return 'page';
}

function onPageScrollKey(event) {
  const target = event.target;
  const targetInDialog = target instanceof Element && Boolean(target.closest('dialog'));
  const action = pageScrollKeyAction({
    key: event.key,
    code: event.code,
    shiftKey: event.shiftKey,
    altKey: event.altKey,
    ctrlKey: event.ctrlKey,
    metaKey: event.metaKey,
    targetHasScrollContext: pageScroll.contains(target)
      || byId('fidelity-panel').contains(target)
      || byId('anatomy-inspector').contains(target)
      || targetInDialog,
    targetKind: keyboardTargetKind(target),
    blocked: panels.isDisclosureLocked
      || Boolean(exploreState)
      || Boolean(document.querySelector('dialog:modal')),
  });
  if (!action) return;

  event.preventDefault();
  const pageStep = pageScroll.clientHeight * 0.9;
  if (action === 'start') pageScroll.scrollTo({ top: 0, behavior: 'auto' });
  else if (action === 'end') pageScroll.scrollTo({ top: pageScroll.scrollHeight, behavior: 'auto' });
  else pageScroll.scrollBy({
    top: action === 'page-forward' ? pageStep : -pageStep,
    behavior: 'auto',
  });
}

function bindNavigation() {
  byId('scene-previous').addEventListener('click', () => {
    if (app.dataset.lessonCompletion === 'true') reviewLessonOpening();
    else moveExplicit(-1);
  });
  byId('scene-next').addEventListener('click', (event) => {
    if (app.dataset.lessonCompletion === 'true') {
      if (!rendererUnavailable) leaveLessonForAtlas(event.currentTarget);
    } else moveExplicit(1);
  });
  byId('scene-skip').addEventListener('click', () => controller?.skip());
  bindCascadeControls();
  skipLink.addEventListener('click', (event) => {
    event.preventDefault();
    if (workspace.mode === 'atlas') {
      byId(rendererUnavailable ? 'stage-fallback' : 'stage').focus({ preventScroll: true });
      return;
    }
    const target = byId('lesson-title') ?? byId('lesson-reader');
    scrollToSurfaceTarget(target);
    focusSceneAfterScroll(target);
  });
  document.querySelector('.brand').addEventListener('click', (event) => {
    if (event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    if (workspace.mode === 'lesson') {
      leaveLessonForAtlas(event.currentTarget);
    } else {
      byId('atlas-heading').focus({ preventScroll: true });
    }
  });
  pageScroll.addEventListener('scroll', onScroll, { passive: true });
  addEventListener('resize', () => {
    if (workspace.mode === 'lesson' && !exploreState) {
      syncScrollDrivenCascade();
      syncViewportAutoProseLabels();
    }
  });
  addEventListener('keydown', onPageScrollKey);
}

function setExploreAvailability(available) {
  const inLesson = workspace.mode === 'lesson';
  const savedViewsAvailable = available && !inLesson && exploreState?.kind === 'global';
  savedViews.syncAvailability(savedViewsAvailable);
  const hasLessonSession = workspace.mode === 'atlas' && Boolean(workspace.lesson.token);
  byId('back-to-atlas').hidden = !inLesson;
  byId('explore-scene-trigger').hidden = !available || !inLesson;
  byId('lessons-trigger').hidden = inLesson;
  byId('lesson-import-trigger').hidden = false;
  byId('lesson-session-actions').hidden = !hasLessonSession;
  app.dataset.lessonSession = String(hasLessonSession);
  app.dataset.workspaceMode = workspace.mode;
}

function moveExploreNode(element, name, mount = byId('atlas-mount')) {
  const rect = element.getBoundingClientRect();
  const placeholder = node('div', `explore-placeholder explore-placeholder-${name}`);
  placeholder.hidden = element.hidden;
  if (!element.hidden) placeholder.style.height = `${rect.height}px`;
  element.replaceWith(placeholder);
  mount.append(element);
  return { element, placeholder };
}

function restoreExploreNodes(homes) {
  for (const { element, placeholder } of homes) placeholder.replaceWith(element);
  byId('atlas-mount').replaceChildren();
}

function setAtlasStorageNotice(status) {
  byId('atlas-storage-note').textContent = status === 'unavailable' || status === 'invalid'
    ? 'This browser cannot save Atlas settings. You can keep exploring; changes may be lost on reload.'
    : status === 'discarded'
      ? 'Saved Atlas settings could not be restored. Defaults are in use; new edits will replace them.'
      : 'Atlas settings save in this browser only. Lessons and temporary views are not saved.';
}

function scheduleAtlasSave() {
  if (workspace.mode !== 'atlas' || exploreState?.kind !== 'global' || exploreState.phase !== 'active') return;
  atlasSavePending = true;
  clearTimeout(atlasSaveTimer);
  atlasSaveTimer = setTimeout(flushAtlasSave, 250);
}

function flushAtlasSave() {
  clearTimeout(atlasSaveTimer);
  atlasSaveTimer = 0;
  if (!atlasSavePending) return;
  atlasSavePending = false;
  if (workspace.mode !== 'atlas' || exploreState?.kind !== 'global' || !rendererAdapter) return;
  try {
    const snapshot = captureAtlasSnapshot(exploreState.snapshot, rendererAdapter.captureRenderedCamera(), catalog);
    workspace.atlas.persistentSnapshot = snapshot;
    workspace.atlas.activeSnapshot = snapshot;
    exploreState.snapshot = snapshot;
    setAtlasStorageNotice(writeAtlasState(() => window.localStorage, snapshot, catalog));
  } catch {
    setAtlasStorageNotice('invalid');
  }
}

function canUseSavedViews() {
  return workspace.mode === 'atlas' && exploreState?.kind === 'global'
    && exploreState.phase === 'active' && !rendererUnavailable && Boolean(rendererAdapter);
}

function resetGlobalAtlas() {
  if (!canUseSavedViews()) return;
  if (applyGlobalAtlasSnapshot(createAtlasExploreSnapshot(catalog), true, 'Atlas reset to defaults.')) {
    rendererAdapter?.clearOptionalRegionCache?.();
  }
}

function applyGlobalAtlasSnapshot(snapshot, fitToStage, announcement) {
  try {
    panels.resetAnatomyInspector();
    rendererAdapter.apply(snapshot);
    rendererAdapter.beginExploreCamera(snapshot.camera, { fitToStage });
    rendererAdapter.syncExplorePanel(createExplorePanelModel(snapshot, catalog));
    exploreState.snapshot = snapshot;
    workspace.atlas.activeSnapshot = snapshot;
    workspace.atlas.persistentSnapshot = snapshot;
    panels.renderExploreFidelity(snapshot, []);
    scheduleAtlasSave();
    flushAtlasSave();
    byId('announcer').textContent = announcement;
    return true;
  } catch (error) {
    failExplore(error);
    return false;
  }
}

function applyExploreCommandBatch(commands) {
  if (!exploreState || exploreState.phase !== 'active') return;
  try {
    const next = applyExploreCommands(
      exploreState.snapshot,
      commands,
      rendererAdapter.captureRenderedCamera(),
      catalog,
    );
    rendererAdapter.apply(next);
    rendererAdapter.syncExplorePanel(createExplorePanelModel(next, catalog));
    exploreState.snapshot = next;
    workspace.atlas.activeSnapshot = next;
    if (exploreState.kind === 'global') workspace.atlas.persistentSnapshot = next;
    scheduleAtlasSave();
    panels.renderExploreFidelity(next, exploreState.includedFidelityIds);
  } catch (error) {
    failExplore(error);
  }
}

function prepareExploreChrome(kind, scene, canReturn) {
  clearCameraPoseStatus();
  byId('atlas-storage-controls').hidden = kind !== 'global';
  byId('scene-count').textContent = kind === 'global' ? 'Atlas home' : 'Lesson view in Atlas';
  byId('stage-heading').textContent = kind === 'global' ? 'Complete visual-system atlas' : (scene?.title ?? 'Atlas');
  byId('explore-scene-trigger').hidden = true;
  byId('scene-skip').hidden = true;
  byId('visual-selector').hidden = true;
  clearTransientM2State();
  if (kind === 'global') rendererAdapter?.setVisualOverlays?.(EMPTY_VISUAL_OVERLAYS);
  renderCascadeBar(null);
  byId('stage-caption').hidden = true;
  byId('stage-legend').hidden = true;
  byId('viewer-console').hidden = rendererUnavailable;
  byId('viewer-console').open = !rendererUnavailable && innerWidth > 980;
  byId('viewer-controls-fieldset').disabled = rendererUnavailable;
  byId('viewer-policy-note').textContent = kind === 'global'
    ? 'Atlas workspace: camera, layers, hemispheres, cutaway, tissue, and activity controls are available.'
    : 'Lesson view in Atlas: changes are temporary. Return restores the lesson; Exit resets Atlas Home.';
  document.querySelector('.stage-hint').hidden = rendererUnavailable;
  document.querySelector('.stage-hint').textContent = canReturn
    ? 'Drag to orbit · wheel or pinch to zoom · right-drag or two fingers to pan · Return restores the lesson · Exit resets Atlas Home.'
    : 'Drag to orbit · wheel or pinch to zoom · right-drag or two fingers to pan.';
  if (rendererUnavailable) {
    byId('fallback-message').textContent = resolveAtlasFallbackMessage(rendererFallbackMessage);
  }
  visuals.show('atlas', 'dominant');
}

function prepareInitialAtlasWorkspace() {
  const scene = navigation ? activePresentationScene(navigation.activeIndex) : null;
  const snapshot = workspace.atlas.persistentSnapshot ?? createAtlasExploreSnapshot(catalog);
  exploreState = {
    phase: 'opening',
    kind: 'global',
    origin: 'home',
    trigger: null,
    activeIndex: navigation?.activeIndex ?? null,
    authoredSnapshot: scene?.snapshot ?? null,
    includedFidelityIds: [],
    snapshot,
    savedScrollTop: pageScroll.scrollTop,
    viewerWasOpen: byId('viewer-console').open,
    visualSelectorWasHidden: byId('visual-selector').hidden,
    stageHint: document.querySelector('.stage-hint').textContent,
    homes: [
      moveExploreNode(document.querySelector('.stage-shell'), 'stage'),
      moveExploreNode(byId('viewer-console'), 'controls'),
      moveExploreNode(byId('fidelity-panel'), 'fidelity'),
      moveExploreNode(document.querySelector('.site-footer'), 'footer', byId('atlas-project-links')),
    ],
  };
  workspace.mode = 'atlas';
  workspace.atlas.kind = 'global';
  workspace.atlas.activeSnapshot = snapshot;
  workspace.atlas.persistentSnapshot = snapshot;
  pageScroll.hidden = true;
  pageScroll.inert = true;
  byId('atlas-workspace').hidden = false;
  prepareExploreChrome('global', scene, false);
  panels.renderExploreFidelity(snapshot, []);
  renderAtlasIdentity();
  setModelStatus('Loading 3D anatomy…');
  setExploreAvailability(false);
}

function activateInitialAtlasRenderer() {
  const state = exploreState;
  if (!state || state.origin !== 'home') throw new Error('initial Atlas workspace is unavailable');
  rendererAdapter.resizeToStage();
  rendererAdapter.apply(state.snapshot);
  rendererAdapter.beginExploreCamera(state.snapshot.camera, { fitToStage: !restoredAtlasState });
  rendererAdapter.setExploreCommandHandler(applyExploreCommandBatch);
  rendererAdapter.syncExplorePanel(createExplorePanelModel(state.snapshot, catalog));
  state.phase = 'active';
  workspace.phase = 'atlas';
  setModelStatus();
  setTopbarStatus();
  app.dataset.state = 'ready';
  setExploreAvailability(true);
  byId('announcer').textContent = pendingWorkspaceNotice || 'Atlas workspace ready.';
  pendingWorkspaceNotice = '';
}

function beginExplore(trigger = null) {
  const canReturn = workspace.mode === 'lesson';
  if (exploreState || (!rendererUnavailable && !rendererAdapter) || !['ready', 'fallback'].includes(app.dataset.state)) return;
  const scene = activePresentationSceneWithFidelity(navigation.activeIndex);
  const fallbackSnapshot = scene.snapshot;
  const snapshot = createSceneExploreSnapshot(
    rendererAdapter?.capture() ?? fallbackSnapshot,
    rendererAdapter?.captureRenderedCamera() ?? fallbackSnapshot.camera,
    createLessonRuntimeCatalog(catalog, lesson),
  );
  const savedScrollTop = pageScroll.scrollTop;
  panels.resetAnatomyInspector();
  if (!byId('fidelity-panel').hidden) panels.closeFidelity({ restoreFocus: false });
  cancelSceneFocusSettlement();
  if (scrollFrame) cancelAnimationFrame(scrollFrame);
  scrollFrame = 0;
  pageScroll.scrollTo({ top: savedScrollTop, behavior: 'instant' });

  exploreState = {
    phase: 'opening',
    kind: 'scene',
    origin: canReturn ? 'lesson' : 'home',
    trigger,
    activeIndex: navigation.activeIndex,
    authoredSnapshot: scene.snapshot,
    includedFidelityIds: scene.fidelityIds,
    snapshot,
    savedScrollTop,
    viewerWasOpen: byId('viewer-console').open,
    visualSelectorWasHidden: byId('visual-selector').hidden,
    stageHint: document.querySelector('.stage-hint').textContent,
    homes: [],
  };
  workspace.phase = 'switching';

  try {
    exploreState.homes.push(moveExploreNode(document.querySelector('.stage-shell'), 'stage'));
    exploreState.homes.push(moveExploreNode(byId('viewer-console'), 'controls'));
    exploreState.homes.push(moveExploreNode(byId('fidelity-panel'), 'fidelity'));
    exploreState.homes.push(moveExploreNode(document.querySelector('.site-footer'), 'footer', byId('atlas-project-links')));
    pageScroll.hidden = true;
    pageScroll.inert = true;
    byId('atlas-workspace').hidden = false;
    prepareExploreChrome('scene', scene, canReturn);
    rendererAdapter?.resizeToStage();
    if (rendererAdapter) {
      rendererAdapter.apply(snapshot);
      rendererAdapter.beginExploreCamera(snapshot.camera, { fitToStage: false });
      rendererAdapter.setExploreCommandHandler(applyExploreCommandBatch);
      rendererAdapter.syncExplorePanel(createExplorePanelModel(snapshot, catalog));
    }
    panels.renderExploreFidelity(snapshot, exploreState.includedFidelityIds);
    exploreState.phase = 'active';
    workspace.phase = rendererUnavailable ? 'fallback' : 'atlas';
    workspace.mode = 'atlas';
    workspace.atlas.kind = 'scene';
    workspace.atlas.activeSnapshot = snapshot;
    renderAtlasIdentity();
    setTopbarStatus(canReturn && lessonSourceKind === 'local' ? 'Local lesson · not saved' : '');
    setExploreAvailability(!rendererUnavailable);
    if (canReturn) byId('return-to-lesson').focus({ preventScroll: true });
    byId('announcer').textContent = `Atlas workspace opened from ${scene.title}.`;
  } catch (error) {
    failExplore(error);
  }
}

function exitExplore() {
  if (!exploreState || exploreState.phase === 'closing' || exploreState.origin !== 'lesson') return;
  const state = exploreState;
  panels.resetAnatomyInspector();
  state.phase = 'closing';
  workspace.phase = 'switching';
  let restoreError = null;
  try {
    clearCameraPoseStatus();
    if (!byId('fidelity-panel').hidden) panels.closeFidelity({ restoreFocus: false });
    rendererAdapter?.setExploreCommandHandler(null);
    rendererAdapter?.endExplore();
    restoreExploreNodes(state.homes);
    byId('atlas-workspace').hidden = true;
    pageScroll.hidden = false;
    pageScroll.inert = false;
    byId('visual-selector').hidden = state.visualSelectorWasHidden;
    document.querySelector('.stage-hint').textContent = state.stageHint;
    byId('viewer-console').open = state.viewerWasOpen;
    updateActivePresentation(state.activeIndex, 'explore-return', { cueId: activeCueId });
    renderLessonIdentity();
  } catch (error) {
    restoreError = error;
  } finally {
    suppressLessonScroll = true;
    exploreState = null;
    workspace.phase = restoreError ? 'fallback' : 'lesson';
    workspace.mode = 'lesson';
    pageScroll.scrollTo({ top: state.savedScrollTop, behavior: 'instant' });
    setExploreAvailability(!rendererUnavailable);
    requestAnimationFrame(() => {
      pageScroll.scrollTo({ top: state.savedScrollTop, behavior: 'instant' });
      suppressLessonScroll = false;
      syncScrollDrivenCascade();
      syncViewportAutoProseLabels();
      state.trigger?.focus({ preventScroll: true });
    });
  }
  if (restoreError) {
    console.error('Explore return failed:', restoreError);
    showRendererFallback('The 3D renderer could not restore the lesson after Explore. The readable lesson and Model & sources remain available.');
  } else {
    setTopbarStatus(lessonSourceKind === 'local' ? 'Local lesson · not saved' : '');
    byId('announcer').textContent = 'Returned to the authored lesson scene.';
  }
}

function failExplore(error) {
  console.error('Explore mode failed:', error);
  const inLessonOrigin = exploreState?.origin === 'lesson';
  exitExplore();
  showRendererFallback(inLessonOrigin
    ? 'Explore mode could not display the requested 3D state. The readable lesson and Model & sources remain available.'
    : 'The 3D Atlas could not display the requested state. Atlas sources and lessons remain accessible.');
}

function showPersistentAtlasState() {
  if (workspace.mode !== 'atlas' || !exploreState) return;
  const fitToStage = !workspace.atlas.persistentSnapshot;
  const snapshot = workspace.atlas.persistentSnapshot ?? createAtlasExploreSnapshot(catalog);
  const scene = navigation ? activePresentationScene(navigation.activeIndex) : null;
  exploreState.kind = 'global';
  exploreState.snapshot = snapshot;
  exploreState.includedFidelityIds = [];
  workspace.atlas.kind = 'global';
  workspace.atlas.activeSnapshot = snapshot;
  prepareExploreChrome('global', scene, Boolean(workspace.lesson.token));
  if (rendererAdapter) {
    rendererAdapter.resizeToStage();
    rendererAdapter.apply(snapshot);
    rendererAdapter.beginExploreCamera(snapshot.camera, { fitToStage });
    rendererAdapter.syncExplorePanel(createExplorePanelModel(snapshot, catalog));
  }
  panels.renderExploreFidelity(snapshot, []);
  renderAtlasIdentity();
  setExploreAvailability(!rendererUnavailable);
}

function restoreAtlasWithoutHistory() {
  if (workspace.mode === 'lesson') leaveLessonForAtlas(null, { historyAction: 'none' });
  else showPersistentAtlasState();
}

function focusHistoryDestination(id, mode) {
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (workspace.mode === mode) byId(id)?.focus({ preventScroll: true });
  }));
}

function restoreHistoryIntent(intent) {
  restoringHistory = true;
  try {
    dialogs.closeAll();
    panels.resetAnatomyInspector();
    if (!byId('fidelity-panel').hidden) panels.closeFidelity({ restoreFocus: false });

    if (intent.mode === 'atlas') {
      const derivedFromLesson = workspace.mode === 'lesson';
      restoreAtlasWithoutHistory();
      if (intent.recovery) {
        writeWorkspaceHistory('atlas', { replace: true, force: true });
        byId('announcer').textContent = workspaceRecoveryMessage(intent.recovery);
      }
      focusHistoryDestination(
        derivedFromLesson && !intent.recovery ? 'return-to-lesson' : 'atlas-heading',
        'atlas',
      );
      return;
    }
    if (intent.mode === 'lesson') {
      let candidate;
      let key;
      let sourceKind;
      if (intent.sourceKind === 'reference') {
        candidate = lessonLibrary.find(({ id }) => id === intent.checkedLessonId)?.candidate;
        key = `checked:${intent.checkedLessonId}`;
        sourceKind = 'reference';
      } else {
        candidate = localCandidatesByKey.get(intent.sessionKey);
        key = intent.sessionKey;
        sourceKind = 'local';
      }
      if (!candidate) {
        if (intent.sourceKind !== 'reference' && !localCandidatesByKey.size) {
          revokeLocalAssetUrls();
          activeLocalAssetKey = null;
          localAssetFilesByKey.clear();
        }
        restoreAtlasWithoutHistory();
        writeWorkspaceHistory('atlas', { replace: true, force: true });
        byId('announcer').textContent = 'The local session was not retained. Returned to Atlas.';
        return;
      }
      const token = workspace.lesson.key === key ? workspace.lesson.token : null;
      openLessonCandidate(candidate, {
        key,
        sourceKind,
        resumeToken: token,
        historyAction: 'none',
        focus: false,
      });
      focusHistoryDestination('lesson-title', 'lesson');
      return;
    }
    const branch = inspectionBranchesByKey.get(intent.sessionKey);
    if (!branch) {
      restoreAtlasWithoutHistory();
      writeWorkspaceHistory('atlas', { replace: true, force: true });
      byId('announcer').textContent = 'That scene inspection session is unavailable. Returned to Atlas.';
      return;
    }
    if (workspace.mode === 'lesson') {
      leaveLessonForAtlas(null, { historyAction: 'none' });
    }
    if (exploreState && rendererAdapter) {
      const branchScene = activePresentationScene(branch.lessonToken.activeIndex);
      exploreState.kind = 'scene';
      exploreState.snapshot = branch.snapshot;
      exploreState.includedFidelityIds = branchScene?.fidelityIds ?? [];
      workspace.atlas.kind = 'scene';
      workspace.atlas.activeSnapshot = branch.snapshot;
      prepareExploreChrome('scene', branchScene, Boolean(workspace.lesson.token));
      try {
        rendererAdapter.resizeToStage();
        rendererAdapter.apply(branch.snapshot);
        rendererAdapter.beginExploreCamera(branch.snapshot.camera);
        rendererAdapter.syncExplorePanel(createExplorePanelModel(branch.snapshot, catalog));
      } catch (error) {
        failExplore(error);
        return;
      }
      panels.renderExploreFidelity(branch.snapshot, exploreState.includedFidelityIds);
      setExploreAvailability(!rendererUnavailable);
      focusHistoryDestination('return-to-lesson', 'atlas');
    }
  } finally {
    restoringHistory = false;
  }
}

function locationNeedsLessonRuntime() {
  const params = new URLSearchParams(location.search);
  return params.has('lesson')
    || params.has('make-lesson')
    || history.state?.mode === 'lesson'
    || history.state?.mode === 'inspect';
}

function maybeOpenMakeLessonFromUrl() {
  if (makeLessonIntentHandled) return;
  if (workspace.mode !== 'atlas') return;
  if (!new URLSearchParams(location.search).has('make-lesson')) return;
  makeLessonIntentHandled = true;
  void dialogs.openLessonDrawer({ focusTarget: 'make-lesson' });
}

function bindWorkspaceHistory() {
  let popstateSerial = 0;
  addEventListener('popstate', async () => {
    const serial = ++popstateSerial;
    if (locationNeedsLessonRuntime() && !lessonRuntime) {
      try {
        await ensureLessonRuntime();
      } catch (error) {
        if (serial === popstateSerial) showLessonError(error);
        return;
      }
    }
    if (serial !== popstateSerial) return;
    restoreHistoryIntent(workspaceLocationIntent());
  });
}

function exitLessonSession() {
  if (workspace.mode !== 'atlas' || workspace.phase === 'switching'
    || !workspace.lesson.token || !exploreState) return;
  workspace.phase = 'switching';
  workspace.epoch += 1;
  panels.resetAnatomyInspector();
  if (!byId('fidelity-panel').hidden) panels.closeFidelity({ restoreFocus: false });
  dialogs.closeAll();
  cancelSceneFocusSettlement();
  if (scrollFrame) cancelAnimationFrame(scrollFrame);
  scrollFrame = 0;

  revokeLocalAssetUrls();
  activeLocalAssetKey = null;
  localAssetFilesByKey.clear();
  localCandidatesByKey.clear();
  inspectionBranchesByKey.clear();
  workspace.lesson = { key: null, sourceKind: null, candidate: null, token: null };
  const snapshot = createAtlasExploreSnapshot(catalog);
  const scene = navigation ? activePresentationScene(navigation.activeIndex) : null;
  exploreState.kind = 'global';
  exploreState.origin = 'home';
  exploreState.trigger = null;
  exploreState.includedFidelityIds = [];
  exploreState.snapshot = snapshot;
  workspace.atlas.kind = 'global';
  workspace.atlas.activeSnapshot = snapshot;
  workspace.atlas.persistentSnapshot = snapshot;

  try {
    prepareExploreChrome('global', scene, false);
    if (rendererAdapter) {
      rendererAdapter.resizeToStage();
      rendererAdapter.apply(snapshot);
      rendererAdapter.setVisualOverlays?.(EMPTY_VISUAL_OVERLAYS);
      rendererAdapter.clearOptionalRegionCache?.();
      rendererAdapter.beginExploreCamera(snapshot.camera, { fitToStage: true });
      rendererAdapter.syncExplorePanel(createExplorePanelModel(snapshot, catalog));
    }
    panels.renderExploreFidelity(snapshot, []);
    renderAtlasIdentity();
    dialogs.renderLessonDrawer();
    writeWorkspaceHistory('atlas', { replace: true });
    workspace.phase = rendererUnavailable ? 'fallback' : 'atlas';
    // Exit is an explicit default reset even when WebGL is unavailable.
    setAtlasStorageNotice(writeAtlasState(() => window.localStorage,
      rendererAdapter ? captureAtlasSnapshot(snapshot, rendererAdapter.captureRenderedCamera(), catalog) : snapshot, catalog));
    setTopbarStatus();
    setExploreAvailability(!rendererUnavailable);
    byId('announcer').textContent = 'Lesson closed. The complete Atlas is ready.';
    focusHistoryDestination(rendererUnavailable ? 'stage-fallback' : 'atlas-heading', 'atlas');
  } catch (error) {
    console.error('Lesson exit failed:', error);
    showRendererFallback('The lesson was closed, but the 3D Atlas could not reset. Atlas sources and lessons remain accessible.');
    focusHistoryDestination('stage-fallback', 'atlas');
  }
}

function bindExplore() {
  const viewer = byId('viewer-console');
  const viewerSummary = viewer.querySelector('summary');
  const syncViewerDisclosure = () => viewerSummary.setAttribute('aria-expanded', String(viewer.open));
  viewer.addEventListener('toggle', syncViewerDisclosure);
  syncViewerDisclosure();
  byId('back-to-atlas').addEventListener('click', (event) => leaveLessonForAtlas(event.currentTarget));
  byId('explore-scene-trigger').addEventListener('click', (event) => leaveLessonForAtlas(event.currentTarget));
  byId('return-to-lesson').addEventListener('click', returnToLesson);
  byId('copy-camera-pose')?.addEventListener('click', async () => {
    if (!rendererAdapter || rendererUnavailable || workspace.mode !== 'atlas') return;
    const status = byId('camera-pose-status');
    if (!status) return;
    const serial = ++cameraPoseCopySerial;
    let yaml;
    try {
      yaml = formatCameraPoseYaml(rendererAdapter.captureRenderedCamera());
    } catch {
      if (serial !== cameraPoseCopySerial) return;
      status.replaceChildren(document.createTextNode('Camera pose could not be read. Move or reset the camera and try again.'));
      status.hidden = false;
      return;
    }
    const showFallback = () => {
      if (serial !== cameraPoseCopySerial) return;
      const pre = document.createElement('pre');
      const code = document.createElement('code');
      code.textContent = yaml;
      pre.append(code);
      status.replaceChildren(
        document.createTextNode('Clipboard unavailable — copy the camera YAML below:'),
        pre,
      );
      status.hidden = false;
    };
    if (!navigator.clipboard?.writeText) {
      showFallback();
      return;
    }
    try {
      await navigator.clipboard.writeText(yaml);
      if (serial !== cameraPoseCopySerial) return;
      status.replaceChildren(document.createTextNode('Camera pose copied as YAML.'));
      status.hidden = false;
    } catch {
      showFallback();
    }
  });
}

function probeWebGL2() {
  if (new URLSearchParams(location.search).has('no-webgl')) return false;
  const canvas = document.createElement('canvas');
  return Boolean(canvas.getContext('webgl2'));
}

function showRendererFallback(message) {
  clearCameraPoseStatus();
  if (exploreState?.origin === 'lesson') exitExplore();
  rendererUnavailable = true;
  rendererFallbackMessage = resolveAtlasFallbackMessage(message);
  setExploreAvailability(false);
  if (workspace.mode === 'lesson' && navigation) syncSceneTransport(navigation.activeIndex);
  byId('stage').hidden = true;
  byId('stage-fallback').hidden = false;
  byId('fallback-message').textContent = rendererFallbackMessage;
  byId('scene-skip').hidden = true;
  byId('scene-skip').disabled = true;
  byId('viewer-controls-fieldset').disabled = true;
  byId('viewer-console').hidden = true;
  document.querySelector('.stage-hint').hidden = true;
  setModelStatus();
  setTopbarStatus(workspace.mode === 'lesson' && lessonSourceKind === 'local' ? 'Local lesson · not saved' : '');
  workspace.phase = 'fallback';
  app.dataset.state = 'fallback';
}

function showLessonError(error) {
  console.error(error);
  if (workspace.mode === 'atlas' && !rendererUnavailable && app.dataset.state === 'ready') {
    setTopbarStatus('Lessons unavailable');
    byId('announcer').textContent = 'Lessons could not be loaded. Atlas remains available.';
    return;
  }
  const intro = byId('lesson-intro');
  intro.replaceChildren(node('p', 'eyebrow', 'Lesson error'), node('h1', '', 'This lesson could not be loaded'),
    node('p', '', 'The checked-in lesson or its catalog did not pass validation. No partial scene was activated.'));
  sceneContainer.replaceChildren();
  showRendererFallback('The 3D stage was not started because lesson validation failed.');
  app.dataset.state = 'error';
  setTopbarStatus('Lesson unavailable');
}

function exposeLessonDebugState() {
  if (!import.meta.env.DEV) return;
  window.__lesson = {
    get lesson() { return lesson; },
    get presentation() { return presentation; },
    get catalog() { return catalog; },
    get navigation() { return navigation; },
    get controllerState() { return controller?.state ?? null; },
    get activeCueId() { return controller?.state?.activeCueId ?? activeCueId; },
    get activeStepId() { return controller?.state?.activeStepId ?? activeStepId; },
    get exploreState() {
      return exploreState ? {
        phase: exploreState.phase,
        kind: exploreState.kind,
        snapshot: exploreState.snapshot,
      } : null;
    },
    get sourceKind() { return lessonSourceKind; },
    get workspaceState() {
      return {
        phase: workspace.phase,
        mode: workspace.mode,
        epoch: workspace.epoch,
        atlasKind: workspace.atlas.kind,
        lessonToken: workspace.lesson.token,
        persistentAtlasSnapshot: workspace.atlas.persistentSnapshot,
      };
    },
  };
}

function onRendererTransitionStateChange(isTransitioning) {
  const skip = byId('scene-skip');
  skip.hidden = !isTransitioning || reducedMotionQuery.matches;
  skip.disabled = !isTransitioning || reducedMotionQuery.matches;
}

function onRendererPowerStateChange(state) {
  if (app.dataset.state !== 'ready') return;
  if (state.suspended) {
    const reason = state.reason === 'document-hidden' ? 'this tab is hidden' : 'the 3D viewer is offscreen';
    const resume = state.resumeEligible ? ' Activity will resume when the viewer is visible.' : '';
    setRendererPowerStatus(`Viewer paused while ${reason}.${resume}`);
    return;
  }
  if (!state.resumed) return;
  restoreRendererPowerStatus();
  byId('announcer').textContent = state.activityActive
    ? 'Viewer activity resumed.'
    : (state.reducedMotion
      ? 'Viewer visible again. Activity remains paused for reduced motion.'
      : 'Viewer visible again. Activity remains paused.');
}

function onRendererContextLost() {
  if (rendererContextLost) return;
  rendererContextLost = true;
  rendererUnavailable = true;
  rendererFallbackMessage = 'The 3D graphics context was lost. Attempting to restore automatically — readable content and Model & sources remain available.';
  setExploreAvailability(false);
  if (workspace.mode === 'lesson' && navigation) syncSceneTransport(navigation.activeIndex);
  byId('stage').hidden = true;
  byId('stage-fallback').hidden = false;
  byId('fallback-message').textContent = rendererFallbackMessage;
  byId('scene-skip').hidden = true;
  byId('scene-skip').disabled = true;
  byId('viewer-controls-fieldset').disabled = true;
  document.querySelector('.stage-hint').hidden = true;
  setModelStatus('3D context lost — waiting to restore…');
  workspace.phase = 'fallback';
  app.dataset.state = 'fallback';
  byId('announcer').textContent = 'The 3D graphics context was lost. Waiting to restore automatically.';
}

function onRendererContextRestored() {
  if (!rendererContextLost) return;
  rendererContextLost = false;
  rendererUnavailable = false;
  rendererFallbackMessage = '';
  byId('stage').hidden = false;
  byId('stage-fallback').hidden = true;
  document.querySelector('.stage-hint').hidden = false;
  setModelStatus();
  byId('viewer-controls-fieldset').disabled = workspace.mode !== 'atlas';
  if (workspace.mode === 'atlas' && exploreState) {
    byId('viewer-console').hidden = false;
    rendererAdapter?.resizeToStage();
    const liveSnapshot = rendererAdapter?.capture();
    const panelSnapshot = liveSnapshot?.visual && liveSnapshot?.visibility
      ? liveSnapshot
      : exploreState.snapshot;
    if (panelSnapshot) {
      rendererAdapter?.syncExplorePanel(createExplorePanelModel(panelSnapshot, catalog));
    }
    workspace.phase = 'atlas';
  } else if (workspace.mode === 'lesson' && navigation) {
    rendererAdapter?.resizeToStage();
    controller?.setReady?.();
    const liveSnapshot = rendererAdapter?.capture();
    const scene = activePresentationScene(navigation.activeIndex);
    const activeSnapshot = liveSnapshot?.visual && liveSnapshot?.visibility
      ? liveSnapshot
      : scene?.snapshot;
    updateActivePresentation(navigation.activeIndex, 'initial', {
      ...(activeSnapshot ? { snapshot: activeSnapshot } : {}),
      visualId: visuals.selectedVisualId,
    });
    workspace.phase = 'lesson';
  }
  app.dataset.state = 'ready';
  setExploreAvailability(true);
  byId('announcer').textContent = '3D graphics context restored.';
}

function refreshRendererAdapter() {
  if (!rendererAdapterFactory) return;
  rendererAdapter?.setAnatomyIntentHandler(null);
  rendererAdapter?.setAnatomyGeometryHandler(null);
  rendererAdapter?.setInspectableHighlight(null);
  rendererAdapter?.setExploreCommandHandler(null);
  rendererAdapter?.endExplore();
  controller = null;
  rendererAdapter = rendererAdapterFactory(
    lesson ? createLessonRuntimeCatalog(catalog, lesson) : catalog,
    {
      onTransitionStateChange: onRendererTransitionStateChange,
      onPowerStateChange: onRendererPowerStateChange,
      onCameraChange: scheduleAtlasSave,
      onCascadeStateChange: renderCascadeBar,
      onContextLost: onRendererContextLost,
      onContextRestored: onRendererContextRestored,
    },
  );
  rendererAdapter.setAnatomyIntentHandler((intent) => panels.applyAnatomyIntent(intent));
  rendererAdapter.setAnatomyGeometryHandler(panels.renderAnatomyOptions);
  rendererAdapter.setInspectableHighlight(panels.previewedId);
}

function createCurrentController() {
  if (!rendererAdapter) {
    controller = null;
    return;
  }
  controller = createLessonSceneController({
    scenes: presentation.scenes,
    entryScene: presentation.entryScene,
    initialIndex: navigation.activeIndex,
    initialCueId: activeCueId,
    initialStepId: activeStepId,
    adapter: rendererAdapter,
    reducedMotion: reducedMotionQuery.matches,
    onChange(state) {
      if (state.status === 'error') {
        showRendererFallback('The current 3D scene could not be displayed. The lesson and Model & sources remain available.');
      }
    },
  });
  controller.setReady();
}

function captureCurrentLessonToken() {
  const scene = activePresentationScene(navigation.activeIndex);
  const target = activeCueTarget(scene, activeCueId);
  const runtimeCatalog = createLessonRuntimeCatalog(catalog, lesson);
  const snapshot = rendererAdapter?.capture() ?? target.snapshot;
  const renderedCamera = rendererAdapter?.captureRenderedCamera() ?? {
    position: snapshot.camera.position,
    target: snapshot.camera.target,
  };
  return createLessonResumeToken({
    lessonKey: activeLessonKey,
    sourceKind: lessonSourceKind,
    activeIndex: navigation.activeIndex,
    activeCueId,
    activeStepId,
    sceneCount: presentation.scenes.length,
    hasEntryScene: Boolean(presentation.entryScene),
    scrollTop: pageScroll.scrollTop,
    selectedVisualId: visuals.selectedVisualId,
    snapshot,
    renderedCamera,
    focusTarget: 'back-to-atlas',
  }, runtimeCatalog);
}

function restoreLessonSurfaceHomes(state) {
  clearCameraPoseStatus();
  rendererAdapter?.setExploreCommandHandler(null);
  rendererAdapter?.endExplore();
  restoreExploreNodes(state.homes);
  byId('atlas-workspace').hidden = true;
  pageScroll.hidden = false;
  pageScroll.inert = false;
  byId('visual-selector').hidden = state.visualSelectorWasHidden;
  byId('visual-surface').classList.remove('is-split');
  byId('atlas-surface').hidden = false;
  byId('stage').hidden = rendererUnavailable;
  byId('stage-fallback').hidden = !rendererUnavailable;
  document.querySelector('.stage-hint').textContent = state.stageHint;
  byId('viewer-console').open = state.viewerWasOpen;
  rendererAdapter?.resizeToStage();
}

function openLessonCandidate(candidate, {
  key,
  sourceKind,
  resumeToken = null,
  focus = true,
  historyAction = 'push',
  stagedLocalUrls = null,
  stagedLocalFiles = undefined,
  replaceLocalSession = false,
} = {}) {
  if (!candidate || workspace.phase === 'switching') return false;

  const prevActiveUrls = activeLocalAssetUrls;
  const prevActiveKey = activeLocalAssetKey;
  const prevLessonKey = activeLessonKey;
  const prevSourceKind = lessonSourceKind;
  const prevWorkspaceMode = workspace.mode;
  const prevWorkspacePhase = workspace.phase;
  const prevWorkspaceLesson = workspace.lesson;
  const prevExploreState = exploreState;
  const prevPersistentSnapshot = workspace.atlas.persistentSnapshot;
  const prevLesson = lesson;
  const prevPresentation = presentation;
  const prevNavigation = navigation;
  const prevActiveCueId = activeCueId;
  const prevActiveStepId = activeStepId;
  const prevSelectedVisualId = visuals.selectedVisualId;
  const prevAtlasScene = prevExploreState?.kind === 'scene' && prevLesson && prevPresentation && prevNavigation
    ? activePresentationSceneWithFidelity(prevNavigation.activeIndex)
    : null;
  let prevResumeToken = prevWorkspaceLesson?.token ?? null;
  if (prevWorkspaceMode === 'lesson' && prevWorkspaceLesson?.candidate && prevLesson && prevPresentation && prevNavigation) {
    try {
      prevResumeToken = captureCurrentLessonToken();
    } catch {
      prevResumeToken = prevWorkspaceLesson?.token ?? null;
    }
  }

  let nextUrls;
  let nextActiveAssetKey;
  let recreatedUrls = false;

  if (sourceKind === 'reference') {
    nextUrls = new Map();
    nextActiveAssetKey = null;
  } else if (stagedLocalUrls) {
    nextUrls = stagedLocalUrls;
    nextActiveAssetKey = key;
    recreatedUrls = true;
  } else {
    const retainedFiles = localAssetFilesByKey.get(key) ?? null;
    const needsLiveUrls = (retainedFiles?.size ?? 0) > 0;
    const canReuse = prevActiveKey === key && (!needsLiveUrls || prevActiveUrls.size > 0);
    if (canReuse) {
      nextUrls = prevActiveUrls;
      nextActiveAssetKey = prevActiveKey;
    } else {
      try {
        nextUrls = stageLocalAssetUrls(retainedFiles);
        nextActiveAssetKey = key;
        recreatedUrls = true;
      } catch (error) {
        console.error('Local lesson asset URL staging failed:', error);
        return false;
      }
    }
  }

  cancelCueScrollSettlement();
  lightbox.close({ restoreFocus: false });
  flushAtlasSave();
  workspace.phase = 'switching';
  workspace.epoch += 1;
  const epoch = workspace.epoch;
  const atlasState = exploreState;
  let restoredHome = false;
  let nextPersistentSnapshot = prevPersistentSnapshot;
  let prevAtlasLiveSnapshot = prevExploreState?.snapshot ?? null;
  try {
    if (workspace.mode === 'atlas' && atlasState) {
      if (rendererAdapter) {
        prevAtlasLiveSnapshot = captureAtlasSnapshot(
          atlasState.snapshot,
          rendererAdapter.captureRenderedCamera(),
          catalog,
        );
        if (atlasState.kind === 'global') {
          nextPersistentSnapshot = prevAtlasLiveSnapshot;
        }
      }
      if (!byId('fidelity-panel').hidden) panels.closeFidelity({ restoreFocus: false });
      restoreLessonSurfaceHomes(atlasState);
      restoredHome = true;
      exploreState = null;
    }
    activeLocalAssetUrls = nextUrls;
    activeLocalAssetKey = nextActiveAssetKey;
    activeLessonKey = key;
    workspace.mode = 'lesson';
    workspace.lesson = { key, sourceKind, candidate, token: resumeToken };
    activatePreparedLesson(candidate, {
      sourceKind,
      initialIndex: resumeToken?.activeIndex ?? null,
      resumeToken,
      refreshDeclaredAssets: recreatedUrls,
    });
    workspace.phase = app.dataset.state === 'fallback' ? 'fallback' : 'lesson';
    if (historyAction !== 'none') writeCurrentLessonHistory({ replace: historyAction === 'replace' });
    // Commit irreversible state updates and old-URL revocation only after
    // activation AND history writes succeed so any failure rolls back cleanly.
    workspace.atlas.persistentSnapshot = nextPersistentSnapshot;
    if (replaceLocalSession) {
      localCandidatesByKey.clear();
      localCandidatesByKey.set(key, candidate);
      localAssetFilesByKey.clear();
      localAssetFilesByKey.set(key, stagedLocalFiles ? new Map(stagedLocalFiles) : new Map());
      inspectionBranchesByKey.clear();
    } else if (sourceKind === 'local' && stagedLocalFiles !== undefined) {
      localAssetFilesByKey.set(key, new Map(stagedLocalFiles));
    }
    if (prevActiveUrls !== nextUrls) {
      revokeUrlMap(prevActiveUrls);
    }
  } catch (error) {
    suppressLessonScroll = false;
    if (nextUrls !== prevActiveUrls) {
      revokeUrlMap(nextUrls);
    }
    activeLocalAssetUrls = prevActiveUrls;
    activeLocalAssetKey = prevActiveKey;
    activeLessonKey = prevLessonKey;
    lessonSourceKind = prevSourceKind;
    workspace.mode = prevWorkspaceMode;
    workspace.phase = prevWorkspacePhase;
    workspace.lesson = prevWorkspaceLesson;
    workspace.atlas.persistentSnapshot = prevPersistentSnapshot;
    exploreState = prevExploreState;
    console.error('Lesson workspace activation failed:', error);
    let restoredPrevious = false;
    if (prevWorkspaceMode === 'lesson' && prevWorkspaceLesson?.candidate) {
      try {
        lessonDomMatchesCurrent = false;
        activatePreparedLesson(prevWorkspaceLesson.candidate, {
          sourceKind: prevWorkspaceLesson.sourceKind,
          initialIndex: prevNavigation?.activeIndex ?? null,
          resumeToken: prevResumeToken,
          refreshDeclaredAssets: true,
        });
        restoredPrevious = true;
      } catch (restoreError) {
        console.error('Failed to restore previous lesson after activation error:', restoreError);
      }
    } else if (prevWorkspaceMode === 'atlas' && prevExploreState) {
      try {
        lessonDomMatchesCurrent = false;
        controller = null;
        lesson = prevLesson;
        presentation = prevPresentation;
        navigation = prevNavigation;
        activeCueId = prevActiveCueId;
        activeStepId = prevActiveStepId;
        visuals.setSelectedVisualId(prevSelectedVisualId);
        const restoredAtlasSnapshot = prevAtlasLiveSnapshot ?? prevExploreState.snapshot;
        prevExploreState.snapshot = restoredAtlasSnapshot;
        workspace.atlas.activeSnapshot = restoredAtlasSnapshot;
        if (prevExploreState.kind === 'global') {
          workspace.atlas.persistentSnapshot = restoredAtlasSnapshot;
        }
        refreshRendererAdapter();
        if (restoredHome) {
          prevExploreState.homes = [
            moveExploreNode(document.querySelector('.stage-shell'), 'stage'),
            moveExploreNode(byId('viewer-console'), 'controls'),
            moveExploreNode(byId('fidelity-panel'), 'fidelity'),
            moveExploreNode(document.querySelector('.site-footer'), 'footer', byId('atlas-project-links')),
          ];
          pageScroll.hidden = true;
          pageScroll.inert = true;
          byId('atlas-workspace').hidden = false;
          prepareExploreChrome(prevExploreState.kind, prevAtlasScene, prevExploreState.origin === 'lesson');
          byId('viewer-console').open = prevExploreState.viewerWasOpen;
          if (rendererAdapter) {
            rendererAdapter.resizeToStage();
            rendererAdapter.apply(restoredAtlasSnapshot);
            rendererAdapter.beginExploreCamera(restoredAtlasSnapshot.camera, { fitToStage: false });
            rendererAdapter.setExploreCommandHandler(applyExploreCommandBatch);
            rendererAdapter.syncExplorePanel(createExplorePanelModel(restoredAtlasSnapshot, catalog));
          }
        }
        panels.renderExploreFidelity(
          restoredAtlasSnapshot,
          prevExploreState.kind === 'scene' ? (prevExploreState.includedFidelityIds ?? []) : [],
        );
        renderAtlasIdentity();
        setTopbarStatus(prevExploreState.origin === 'lesson' && prevSourceKind === 'local' ? 'Local lesson · not saved' : '');
        setExploreAvailability(!rendererUnavailable);
        restoredPrevious = true;
      } catch (restoreError) {
        console.error('Failed to restore previous Atlas workspace after activation error:', restoreError);
      }
    }
    if (!restoredPrevious) {
      showRendererFallback('The lesson could not activate the 3D stage. Its readable content and Model & sources remain available.');
    }
    return false;
  }
  setExploreAvailability(!rendererUnavailable);
  dialogs.renderLessonDrawer();
  const restoreTop = resumeToken?.scrollTop ?? 0;
  suppressLessonScroll = true;
  requestAnimationFrame(() => {
    if (workspace.epoch !== epoch || workspace.mode !== 'lesson') return;
    pageScroll.scrollTo({ top: restoreTop, behavior: 'instant' });
    requestAnimationFrame(() => {
      if (workspace.epoch !== epoch || workspace.mode !== 'lesson') return;
      pageScroll.scrollTo({ top: restoreTop, behavior: 'instant' });
      suppressLessonScroll = false;
      syncScrollDrivenCascade();
      syncViewportAutoProseLabels();
      if (focus) byId('back-to-atlas').focus({ preventScroll: true });
    });
  });
  byId('announcer').textContent = resumeToken
    ? `Returned to ${candidate.lesson.title}.`
    : `Opened ${sourceKind === 'local' ? 'local ' : ''}lesson: ${candidate.lesson.title}.`;
  return true;
}

function openCheckedLesson(id, { resume = false } = {}) {
  const candidate = lessonLibrary.find((record) => record.id === id)?.candidate;
  if (!candidate) return;
  if (byId('lesson-drawer').open) byId('lesson-drawer').close();
  const token = resume && workspace.lesson.key === `checked:${id}` ? workspace.lesson.token : null;
  const opened = openLessonCandidate(candidate, {
    key: `checked:${id}`,
    sourceKind: 'reference',
    resumeToken: token,
  });
  if (opened && !token) {
    localCandidatesByKey.clear();
    localAssetFilesByKey.clear();
    inspectionBranchesByKey.clear();
  }
}

function openLocalCandidate(candidate, attachedFiles = null) {
  if (!candidate || workspace.phase === 'switching') {
    return { ok: false, message: 'The viewer is currently switching modes. Wait a moment and retry.' };
  }
  let stagedUrls;
  try {
    stagedUrls = stageLocalAssetUrls(attachedFiles);
  } catch (error) {
    return {
      ok: false,
      message: `Could not prepare companion image URLs: ${error?.message || 'URL allocation failed'}. Your previous session was kept intact; you can retry.`,
    };
  }
  const key = `local:${++localLessonSerial}`;
  const opened = openLessonCandidate(candidate, {
    key,
    sourceKind: 'local',
    stagedLocalUrls: stagedUrls,
    stagedLocalFiles: attachedFiles ?? new Map(),
    replaceLocalSession: true,
  });
  if (!opened) {
    revokeUrlMap(stagedUrls);
    return {
      ok: false,
      message: 'The local lesson could not be activated. You can retry opening or review the source.',
    };
  }
  return { ok: true };
}

function leaveLessonForAtlas(trigger, { historyAction = 'push' } = {}) {
  if (workspace.mode !== 'lesson' || workspace.phase === 'switching') return;
  cancelCueScrollSettlement();
  lightbox.close({ restoreFocus: false });
  workspace.lesson = {
    key: activeLessonKey,
    sourceKind: lessonSourceKind,
    candidate: workspace.lesson.candidate,
    token: captureCurrentLessonToken(),
  };
  const position = navigation.activeIndex === -1
    ? 'Topic overview'
    : `Scene ${navigation.activeIndex + 1}`;
  const returnAction = byId('return-to-lesson');
  const returnLabel = `Return to ${lesson.title}, ${position}`;
  returnAction.textContent = 'Return to lesson';
  returnAction.setAttribute('aria-label', returnLabel);
  returnAction.title = returnLabel;
  const exitAction = byId('exit-lesson');
  exitAction.title = lessonSourceKind === 'local'
    ? 'Exit this unsaved local lesson and reset the Atlas'
    : 'Exit this lesson and reset the Atlas';
  exitAction.toggleAttribute('aria-haspopup', lessonSourceKind === 'local');
  dialogs.renderLessonDrawer();
  beginExplore(trigger);
  if (workspace.mode === 'atlas' && historyAction !== 'none') {
    const sessionKey = `inspect:${++localLessonSerial}`;
    inspectionBranchesByKey.clear();
    inspectionBranchesByKey.set(sessionKey, {
      lessonKey: workspace.lesson.key,
      snapshot: exploreState.snapshot,
      lessonToken: workspace.lesson.token,
    });
    writeWorkspaceHistory('inspect', { sessionKey, replace: historyAction === 'replace' });
  }
}

function returnToLesson({ historyAction = 'push' } = {}) {
  const state = exploreState;
  const session = workspace.lesson;
  if (!state || state.origin !== 'lesson' || !session?.candidate || !session.token) return;
  openLessonCandidate(session.candidate, {
    key: session.key,
    sourceKind: session.sourceKind,
    resumeToken: session.token,
    historyAction,
  });
}

function activatePreparedLesson(candidate, {
  sourceKind = 'reference',
  initialIndex = null,
  resumeToken = null,
  refreshDeclaredAssets = false,
} = {}) {
  const retainLesson = lessonDomMatchesCurrent && resumeToken && lesson === candidate.lesson
    && (!rendererAdapter || controller?.state.status === 'ready');
  panels.resetAnatomyInspector();
  lessonSourceKind = sourceKind;
  lesson = candidate.lesson;
  presentation = candidate.presentation;
  const startIndex = initialIndex ?? (presentation.entryScene ? -1 : 0);
  const resumeVisualId = resumeToken?.selectedVisualId ?? null;
  navigation = createSceneNavigationState(presentation.scenes.length, startIndex, {
    hasEntryScene: Boolean(presentation.entryScene),
    initialScrollY: resumeToken ? resumeToken.scrollTop : null,
  });
  visuals.setSelectedVisualId(
    resumeVisualId ?? activePresentationScene(navigation.activeIndex).snapshot.visual.id,
  );
  const scrollTop = resumeToken?.scrollTop ?? 0;
  if (retainLesson) {
    activeCueId = resumeToken?.activeCueId ?? null;
    activeStepId = resumeToken?.activeStepId ?? null;
    renderLessonIdentity();
    if (refreshDeclaredAssets) refreshRenderedDeclaredAssets();
  } else {
    visuals.reset();
    lessonDomMatchesCurrent = false;
    renderLesson();
    lessonDomMatchesCurrent = true;
    activeCueId = resumeToken?.activeCueId ?? null;
    activeStepId = resumeToken?.activeStepId ?? null;
    refreshRendererAdapter();
    createCurrentController();
  }
  if (resumeToken && controller) {
    controller.restore(resumeToken.snapshot, {
      activeIndex: navigation.activeIndex,
      activeCueId,
      activeStepId,
      reducedMotion: reducedMotionQuery.matches,
    });
  }
  const activeTarget = activeCueTarget(activePresentationScene(navigation.activeIndex), activeCueId, activeStepId);
  updateActivePresentation(navigation.activeIndex, resumeToken ? 'workspace-resume' : 'initial', {
    cueId: activeCueId,
    stepId: activeStepId,
    snapshot: resumeToken?.snapshot ?? activeTarget.snapshot,
    visualId: visuals.selectedVisualId,
  });
  applyCascadeUiPolicy(activeTarget, { restart: !resumeToken });
  if (rendererAdapter) {
    const panelSnapshot = resumeToken?.snapshot ?? activeTarget.snapshot;
    const runtimeCatalog = createLessonRuntimeCatalog(catalog, lesson);
    rendererAdapter.syncExplorePanel(createExplorePanelModel(panelSnapshot, runtimeCatalog));
    rendererAdapter.endExplore();
  }
  pageScroll.scrollTo({ top: scrollTop, behavior: 'instant' });
  if (['ready', 'fallback'].includes(app.dataset.state)) {
    setTopbarStatus(sourceKind === 'local' ? 'Local lesson · not saved' : '');
  }
  exposeLessonDebugState();
}

async function start() {
  try {
    app.dataset.state = 'loading';
    setTopbarStatus();
    setModelStatus('Loading atlas data…');
    const [entities, fidelity, fibreFilterPresets, julichRegions, tractsMeta] = await Promise.all([
      fetchCachedJson('data/entities.json'),
      fetchCachedJson('data/fidelity.json'),
      fetchCachedJson('data/fibre_filter_presets.json'),
      fetchCachedJson('data/julich_regions.json'),
      fetchCachedJson('data/tracts_metadata.json'),
    ]);
    entityColorById.clear();
    for (const region of julichRegions.regions ?? []) {
      const entityId = region.entityId ?? `region.${region.id}`;
      if (region.color) entityColorById.set(entityId, region.color);
    }
    for (const tract of tractsMeta.tracts ?? []) {
      if (tract.id && tract.color) entityColorById.set(`tract.${tract.id}`, tract.color);
    }
    entityColorById.set('pathway.optic-radiation', '#ffb060');
    entityColorById.set('layer.swm', '#9a90c0');
    entityColorById.set('pathway.anterior', '#43dccb');
    entityColorById.set('layer.cortex', '#9db0c4');
    catalog = createLessonCatalog(entities, fidelity, fibreFilterPresets, julichRegions);
    const storedAtlas = readAtlasState(() => window.localStorage, catalog);
    workspace.atlas.persistentSnapshot = storedAtlas.snapshot;
    restoredAtlasState = storedAtlas.status === 'restored';
    setAtlasStorageNotice(storedAtlas.status);
    byId('reset-atlas').addEventListener('click', resetGlobalAtlas);
    savedViews.bind();
    window.addEventListener('pagehide', flushAtlasSave);
    window.addEventListener('pagehide', revokeLocalAssetUrls);
    window.addEventListener('pageshow', restoreLocalAssetsOnPageShow);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) flushAtlasSave();
    });
    historySerial = Number.isInteger(history.state?.serial) ? history.state.serial : 0;
    if (locationNeedsLessonRuntime()) await ensureLessonRuntime();
    const initialIntent = workspaceLocationIntent();
    const initialLessonRecord = initialIntent.mode === 'lesson' && initialIntent.sourceKind === 'reference'
      ? lessonLibrary.find(({ id }) => id === initialIntent.checkedLessonId)
      : null;
    workspace.mode = initialLessonRecord ? 'lesson' : 'atlas';
    if (initialLessonRecord) {
      activeLessonKey = `checked:${initialLessonRecord.id}`;
      activatePreparedLesson(initialLessonRecord.candidate);
    }
    bindNavigation();
    panels.bind();
    dialogs.bind();
    visuals.bind();
    lightbox.bind();
    bindExplore();
    bindWorkspaceHistory();
    document.body.classList.toggle('reduced-motion', reducedMotionQuery.matches);
    reducedMotionQuery.addEventListener('change', ({ matches }) => {
      document.body.classList.toggle('reduced-motion', matches);
      if (workspace.mode === 'atlas' && exploreState?.phase === 'active' && rendererAdapter) {
        const currentSnapshot = captureAtlasSnapshot(
          exploreState.snapshot,
          rendererAdapter.captureRenderedCamera(),
          catalog,
        );
        exploreState.snapshot = currentSnapshot;
        workspace.atlas.activeSnapshot = currentSnapshot;
        if (exploreState.kind === 'global') workspace.atlas.persistentSnapshot = currentSnapshot;
        rendererAdapter.apply(currentSnapshot);
        rendererAdapter.syncExplorePanel(createExplorePanelModel(currentSnapshot, catalog));
        return;
      }
      controller?.setReducedMotion(matches);
      if (workspace.mode === 'lesson' && navigation) {
        updateActivePresentation(navigation.activeIndex, 'initial', {
          visualId: visuals.selectedVisualId,
        });
      }
    });
    if (initialLessonRecord) {
      workspace.lesson = {
        key: activeLessonKey,
        sourceKind: 'reference',
        candidate: initialLessonRecord.candidate,
        token: null,
      };
      workspace.phase = 'booting';
      pageScroll.hidden = false;
      pageScroll.inert = false;
      byId('atlas-workspace').hidden = true;
      writeWorkspaceHistory('lesson', {
        checkedLessonId: initialLessonRecord.id,
        replace: true,
      });
      setExploreAvailability(false);
    } else {
      prepareInitialAtlasWorkspace();
      exposeLessonDebugState();
      writeWorkspaceHistory('atlas', { replace: true });
      if (initialIntent.recovery) {
        pendingWorkspaceNotice = workspaceRecoveryMessage(initialIntent.recovery);
        byId('announcer').textContent = pendingWorkspaceNotice;
      }
    }

    if (!probeWebGL2()) {
      showRendererFallback('WebGL2 is unavailable or was disabled. Atlas sources, lessons, local import, and readable scene content remain accessible.');
      maybeOpenMakeLessonFromUrl();
      return;
    }

    setModelStatus('Loading 3D anatomy…');
    try {
      const renderer = await import('./main.js');
      await renderer.viewerReady;
      rendererUnavailable = false;
      rendererFallbackMessage = '';
      rendererAdapterFactory = renderer.createLessonRendererAdapter;
      refreshRendererAdapter();
      if (workspace.mode === 'atlas') {
        activateInitialAtlasRenderer();
        maybeOpenMakeLessonFromUrl();
      } else {
        rendererAdapter.resizeToStage();
        createCurrentController();
        const initialTarget = activeCueTarget(activePresentationScene(navigation.activeIndex), activeCueId, activeStepId);
        rendererAdapter.setSelectionTiers?.(initialTarget?.selectionTiers?.secondary ?? []);
        rendererAdapter.setVisualOverlays?.(initialTarget?.visualOverlays ?? EMPTY_VISUAL_OVERLAYS);
        updateActivePresentation(navigation.activeIndex);
        applyCascadeUiPolicy(initialTarget, { restart: true });
        const panelSnapshot = initialTarget.snapshot;
        rendererAdapter.syncExplorePanel(
          createExplorePanelModel(panelSnapshot, createLessonRuntimeCatalog(catalog, lesson)),
        );
        rendererAdapter.endExplore();
        workspace.phase = 'lesson';
        setModelStatus();
        setTopbarStatus(lessonSourceKind === 'local' ? 'Local lesson · not saved' : '');
        app.dataset.state = 'ready';
        setExploreAvailability(true);
      }
    } catch (error) {
      rendererAdapter = null;
      rendererAdapterFactory = null;
      console.error('3D renderer failed:', error);
      showRendererFallback('The 3D renderer could not initialize. Atlas sources, lessons, local import, and readable scene content remain accessible.');
      maybeOpenMakeLessonFromUrl();
    }
    exposeLessonDebugState();
  } catch (error) {
    showLessonError(error);
  }
}

start();
