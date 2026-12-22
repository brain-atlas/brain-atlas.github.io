import './style.css';

import { fetchCachedJson } from './asset-fetch.js';
import { resolveDeclaredVisualUrl } from './app/markdown-dom.js';
import { formatCameraPoseYaml } from './ui/camera-pose.js';
import { createLessonCatalog } from './lesson/catalog.js';
import { EMPTY_VISUAL_OVERLAYS } from './lesson/parse-lesson.js';
import { createAtlasGrounding } from './llm/atlas-grounding.js';
import { createAssistantPanel } from './ui/assistant-panel.js';
import { indexRegionGuides } from './ui/anatomy-inspector.js';
import { readAtlasState } from './ui/atlas-storage.js';
import { sampleChronometricCascade } from './ui/chronometric-cascade.js';
import { createExplorePanelModel } from './ui/explore-session.js';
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
import { byId, node } from './app/dom.js';
import { createDemoBlockRenderer } from './app/demos-dom.js';
import { createGlossaryController } from './app/glossary-dom.js';
import {
  createSupplementaryVisualController,
  createVisualLightboxController,
  renderMarkdownNode,
} from './app/markdown-dom.js';
import { createPanelsController } from './app/panels-dom.js';
import { createDialogsController } from './app/dialogs-dom.js';
import { createSavedViewsController } from './app/saved-views-dom.js';
import { createWorkspaceController } from './app/workspace-controller.js';

let lessonRuntimePromise = null;
let lessonRuntime = null;
let lessonSourceUrls = {};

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
let regionGuides = null;
let assistantPanel = null;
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
let cameraPoseCopySerial = 0;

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
  return wc.getLocalAssetUrls();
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
  wc.restoreLocalAssetsOnPageShow(refreshRenderedDeclaredAssets);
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
let lastLessonPresentationKey = '';

const wc = createWorkspaceController({
  app,
  pageScroll,
  getCatalog: () => catalog,
  getLessonLibrary: () => lessonLibrary,
  getLessonRuntime: () => lessonRuntime,
  ensureLessonRuntime,
  getRendererAdapter: () => rendererAdapter,
  isRendererUnavailable: () => rendererUnavailable,
  setRendererUnavailable: (val) => { rendererUnavailable = val; },
  getRendererFallbackMessage: () => rendererFallbackMessage,
  setRendererFallbackMessage: (msg) => { rendererFallbackMessage = msg; },
  getPanels: () => panels,
  getDialogs: () => dialogs,
  getSavedViews: () => savedViews,
  getAssistantPanel: () => assistantPanel,
  getVisuals: () => visuals,
  getLightbox: () => lightbox,
  getLessonState: () => ({
    lesson,
    presentation,
    navigation,
    activeCueId,
    activeStepId,
    lessonSourceKind,
    restore: (prevLesson, prevPresentation, prevNavigation, prevActiveCueId, prevActiveStepId) => {
      lesson = prevLesson;
      presentation = prevPresentation;
      navigation = prevNavigation;
      activeCueId = prevActiveCueId;
      activeStepId = prevActiveStepId;
    },
  }),
  setLessonSourceKind: (kind) => { lessonSourceKind = kind; },
  setLessonDomMatchesCurrent: (val) => { lessonDomMatchesCurrent = val; },
  setControllerNull: () => { controller = null; },
  refreshRendererAdapter,
  activatePreparedLesson,
  activePresentationScene,
  activeCueTarget,
  activePresentationSceneWithFidelity,
  renderLessonIdentity,
  renderAtlasIdentity,
  updateActivePresentation,
  syncSceneTransport,
  renderCascadeBar,
  clearTransientM2State,
  clearCameraPoseStatus,
  syncScrollDrivenCascade,
  syncViewportAutoProseLabels,
  cancelSceneFocusSettlement: () => cancelSceneFocusSettlement(),
  cancelCueScrollSettlement: () => cancelCueScrollSettlement(),
  cancelScrollFrame: () => {
    if (scrollFrame) cancelAnimationFrame(scrollFrame);
    scrollFrame = 0;
  },
  setSuppressLessonScroll: (val) => { suppressLessonScroll = val; },
  setTopbarStatus,
  setModelStatus,
  showLessonError,
  getFormatCameraPoseYaml: () => formatCameraPoseYaml,
  getCameraPoseCopySerial: () => cameraPoseCopySerial,
  incrementCameraPoseCopySerial: () => ++cameraPoseCopySerial,
});
const workspace = wc.workspace;
const invalidateAssistantView = () => wc.invalidateAssistantView();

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
  if (wc.getExploreState() || !lesson || !presentation || !navigation) return null;
  const notes = activePresentationScene(navigation.activeIndex)?.entityNotes ?? lesson?.entityNotes;
  return lookupEntityNote(notes, id)
    ?? lookupEntityNote(notes, ownerEntityId)
    ?? null;
}

const panels = createPanelsController({
  pageScroll,
  compactDisclosureQuery,
  getCatalog: () => catalog,
  getRegionGuides: () => regionGuides,
  getRendererAdapter: () => rendererAdapter,
  isRendererUnavailable: () => rendererUnavailable,
  isExploreActive: () => Boolean(wc.getExploreState()),
  getActivePresentationScene: activePresentationSceneWithFidelity,
  getActiveEntityNote,
  onBeforeOpenPanel: () => {
    if (assistantPanel?.isOpen()) assistantPanel.close({ restoreFocus: false });
  },
});

const dialogs = createDialogsController({
  getWorkspace: () => workspace,
  getCatalog: () => catalog,
  getLessonLibrary: () => lessonLibrary,
  getBundledAssets,
  getLessonSourceUrls: () => lessonSourceUrls,
  ensureLessonRuntime,
  onOpenCheckedLesson: wc.openCheckedLesson,
  onOpenLocalCandidate: wc.openLocalCandidate,
  onExitLessonSession: wc.exitLessonSession,
  onCloseFidelity: () => panels.closeFidelity({ restoreFocus: false }),
  onCloseAnatomy: () => panels.closeAnatomyInspector({ restoreFocus: false }),
  onLessonError: showLessonError,
});

const savedViews = createSavedViewsController({
  getCatalog: () => catalog,
  canUseSavedViews: wc.canUseSavedViews,
  getExploreSnapshot: () => wc.getExploreState().snapshot,
  getRendererAdapter: () => rendererAdapter,
  applyGlobalAtlasSnapshot: wc.applyGlobalAtlasSnapshot,
  isViewSynchronized: wc.isViewSynchronized,
  captureCurrentSnapshot: () => wc.getTrustedAtlasSnapshot(wc.getExploreState().snapshot),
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
  if (workspace.mode !== 'lesson' || wc.getExploreState() || !navigation) {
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
  if (workspace.mode !== 'lesson' || wc.getExploreState() || !navigation || scrollCascadeOverridePlayed) return;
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
  if (wc.getExploreState() || !presentation) return;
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

const renderDemoBlock = createDemoBlockRenderer({
  markdownFragment,
  findLessonVisual,
  resolveVisualUrl,
  isLessonInteractive: () => workspace.mode === 'lesson' && !wc.getExploreState(),
  activateSceneCue,
  registerDemoCueSyncer: (syncer) => { demoCueSyncers.push(syncer); },
  onExpandDemo: (payload, trigger) => lightbox.openDemo(payload, trigger),
});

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
    ? (wc.getActiveLessonKey() === 'checked:retina-to-v1' ? '← Review prediction' : '← Review opening')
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
  const lessonViewKey = `${index}:${cueId ?? ''}:${stepId ?? ''}`;
  if (lastLessonPresentationKey && lastLessonPresentationKey !== lessonViewKey) {
    invalidateAssistantView();
  } else {
    assistantPanel?.syncAvailability?.();
  }
  lastLessonPresentationKey = lessonViewKey;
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
  if (wc.getExploreState()) return;
  applyExplicitNavigation(moveScene(navigation, delta));
}

function reviewLessonOpening() {
  if (wc.getExploreState()) return;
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
  if (wc.getExploreState() || suppressLessonScroll || scrollFrame) return;
  scrollFrame = requestAnimationFrame(() => {
    scrollFrame = 0;
    if (wc.getExploreState()) return;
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
      || Boolean(wc.getExploreState())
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
      if (!rendererUnavailable) wc.leaveLessonForAtlas(event.currentTarget);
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
      wc.leaveLessonForAtlas(event.currentTarget);
    } else {
      byId('atlas-heading').focus({ preventScroll: true });
    }
  });
  pageScroll.addEventListener('scroll', onScroll, { passive: true });
  addEventListener('resize', () => {
    if (workspace.mode === 'lesson' && !wc.getExploreState()) {
      syncScrollDrivenCascade();
      syncViewportAutoProseLabels();
    }
  });
  addEventListener('keydown', onPageScrollKey);
}

function probeWebGL2() {
  if (new URLSearchParams(location.search).has('no-webgl')) return false;
  const canvas = document.createElement('canvas');
  return Boolean(canvas.getContext('webgl2'));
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
      const state = wc.getExploreState();
      return state ? {
        phase: state.phase,
        kind: state.kind,
        snapshot: state.snapshot,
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
  assistantPanel?.unloadForContextLoss?.();
  rendererFallbackMessage = 'The 3D graphics context was lost. Attempting to restore automatically — readable content and Model & sources remain available.';
  wc.setExploreAvailability(false);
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
  const exploreState = wc.getExploreState();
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
  wc.setExploreAvailability(true);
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
      onCameraChange: wc.handleCameraChange,
      onUserCameraEdit: wc.handleUserCameraEdit,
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
        wc.showRendererFallback('The current 3D scene could not be displayed. The lesson and Model & sources remain available.');
      }
    },
  });
  controller.setReady();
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
    const [entities, fidelity, fibreFilterPresets, julichRegions, tractsMeta, regionGuidesManifest] = await Promise.all([
      fetchCachedJson('data/entities.json'),
      fetchCachedJson('data/fidelity.json'),
      fetchCachedJson('data/fibre_filter_presets.json'),
      fetchCachedJson('data/julich_regions.json'),
      fetchCachedJson('data/tracts_metadata.json'),
      fetchCachedJson('data/region_guides.json'),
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
    regionGuides = indexRegionGuides(regionGuidesManifest, catalog);
    const assistantGrounding = createAtlasGrounding({
      catalog,
      julichRegions,
      tractsMeta,
      regionGuides: regionGuidesManifest,
    });
    const storedAtlas = readAtlasState(() => window.localStorage, catalog);
    wc.setStoredAtlasState(storedAtlas.snapshot, storedAtlas.status === 'restored');
    wc.setAtlasStorageNotice(storedAtlas.status);
    byId('reset-atlas').addEventListener('click', wc.resetGlobalAtlas);
    savedViews.bind();
    window.addEventListener('pagehide', wc.flushAtlasSave);
    window.addEventListener('pagehide', wc.revokeLocalAssetUrls);
    window.addEventListener('pageshow', restoreLocalAssetsOnPageShow);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) wc.flushAtlasSave();
    });
    wc.initHistorySerial();
    if (wc.locationNeedsLessonRuntime()) await ensureLessonRuntime();
    const initialIntent = wc.workspaceLocationIntent();
    const initialLessonRecord = initialIntent.mode === 'lesson' && initialIntent.sourceKind === 'reference'
      ? lessonLibrary.find(({ id }) => id === initialIntent.checkedLessonId)
      : null;
    workspace.mode = initialLessonRecord ? 'lesson' : 'atlas';
    if (initialLessonRecord) {
      wc.setActiveLessonKey(`checked:${initialLessonRecord.id}`);
      activatePreparedLesson(initialLessonRecord.candidate);
    }
    bindNavigation();
    panels.bind();
    dialogs.bind();
    visuals.bind();
    lightbox.bind();
    wc.bindExplore();
    assistantPanel = createAssistantPanel({
      getSnapshot: () => {
        const exploreState = wc.getExploreState();
        if (workspace.mode === 'atlas') {
          if (exploreState?.phase === 'active' && exploreState.snapshot) {
            try {
              return wc.getTrustedAtlasSnapshot(exploreState.snapshot);
            } catch {
              return exploreState.snapshot;
            }
          }
          return wc.getUnsynchronizedTrustedSnapshot() ?? exploreState?.snapshot ?? null;
        }
        if (workspace.mode === 'lesson' && navigation) {
          const baseSnapshot = activePresentationSceneWithFidelity(navigation.activeIndex)?.snapshot ?? null;
          if (baseSnapshot && rendererAdapter && !rendererUnavailable) {
            try {
              const liveCam = rendererAdapter.captureRenderedCamera();
              return {
                ...baseSnapshot,
                camera: {
                  ...baseSnapshot.camera,
                  position: [...liveCam.position],
                  target: [...liveCam.target],
                },
              };
            } catch {
              return baseSnapshot;
            }
          }
          return baseSnapshot;
        }
        return null;
      },
      getFidelityIds: () => {
        const exploreState = wc.getExploreState();
        if (workspace.mode === 'atlas') {
          const hasCascade = Boolean(exploreState?.snapshot?.annotations?.cascade);
          return (exploreState?.includedFidelityIds ?? []).filter((id) => (
            id !== 'fidelity.lesson-demos'
            && (hasCascade || id !== 'fidelity.chronometric-cascade')
          ));
        }
        if (workspace.mode === 'lesson' && navigation) {
          return activePresentationSceneWithFidelity(navigation.activeIndex)?.fidelityIds ?? [];
        }
        return [];
      },
      getContextKey: () => (
        `${workspace.mode ?? 'none'}:${wc.getExploreState()?.kind ?? 'none'}:${workspace.epoch}`
        + `:${wc.getAssistantViewRevision()}:${navigation?.activeIndex ?? -1}:${activeCueId ?? ''}:${activeStepId ?? ''}`
      ),
      isGlobalAtlas: () => workspace.mode === 'atlas' && wc.getExploreState()?.kind === 'global',
      isViewSynchronized: wc.isViewSynchronized,
      getCatalog: () => catalog,
      getGrounding: () => assistantGrounding,
      canResetView: wc.canUseSavedViews,
      resetView: wc.resetGlobalAtlas,
      canEditView: () => (
        workspace.mode === 'atlas'
        && wc.getExploreState()?.phase === 'active'
        && !rendererUnavailable
        && Boolean(rendererAdapter)
      ),
      applyCommands: (commands) => wc.applyExploreCommandBatch(commands, { source: 'assistant' }),
      restoreSnapshot: (prev) => {
        const exploreState = wc.getExploreState();
        if (!exploreState || exploreState.phase !== 'active') return false;
        if (exploreState.kind === 'global') {
          return wc.applyGlobalAtlasSnapshot(prev, false, 'Undid AI view.', { source: 'assistant' });
        }
        const res = wc.applyExploreCommandBatch([{ type: 'scene.replace', snapshot: prev }], { source: 'assistant' });
        if (res === true) return true;
        if (res && typeof res === 'object' && res.code === 'ASSISTANT_APPLY_RECOVERY_FAILED') {
          return { ok: false, recoveryFailed: true };
        }
        return false;
      },
      onBeforeOpen: () => {
        if (!byId('fidelity-panel').hidden) panels.closeFidelity({ restoreFocus: false });
        if (!byId('anatomy-inspector').hidden) panels.closeAnatomyInspector({ restoreFocus: false });
      },
      announce: (text) => {
        byId('announcer').textContent = text;
      },
    });
    for (const id of ['assistant-trigger', 'stage-assistant-trigger']) {
      byId(id)?.addEventListener('click', (event) => {
        if (workspace.phase === 'switching' || workspace.phase === 'booting') return;
        if (assistantPanel?.isOpen()) assistantPanel.close();
        else assistantPanel?.open(event.currentTarget);
      });
    }
    wc.bindWorkspaceHistory();
    document.body.classList.toggle('reduced-motion', reducedMotionQuery.matches);
    reducedMotionQuery.addEventListener('change', ({ matches }) => {
      document.body.classList.toggle('reduced-motion', matches);
      if (workspace.mode === 'atlas' && wc.getExploreState()?.phase === 'active' && !rendererUnavailable && rendererAdapter) {
        wc.resetRecoveryOnReducedMotion();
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
        key: wc.getActiveLessonKey(),
        sourceKind: 'reference',
        candidate: initialLessonRecord.candidate,
        token: null,
      };
      workspace.phase = 'booting';
      pageScroll.hidden = false;
      pageScroll.inert = false;
      byId('atlas-workspace').hidden = true;
      wc.writeWorkspaceHistory('lesson', {
        checkedLessonId: initialLessonRecord.id,
        replace: true,
      });
      wc.setExploreAvailability(false);
    } else {
      wc.prepareInitialAtlasWorkspace();
      exposeLessonDebugState();
      wc.writeWorkspaceHistory('atlas', { replace: true });
      if (initialIntent.recovery) {
        const notice = wc.workspaceRecoveryMessage(initialIntent.recovery);
        wc.setPendingWorkspaceNotice(notice);
        byId('announcer').textContent = notice;
      }
    }

    if (!probeWebGL2()) {
      wc.showRendererFallback('WebGL2 is unavailable or was disabled. Atlas sources, lessons, local import, and readable scene content remain accessible.');
      wc.maybeOpenMakeLessonFromUrl();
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
        wc.activateInitialAtlasRenderer();
        wc.maybeOpenMakeLessonFromUrl();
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
        wc.setExploreAvailability(true);
      }
    } catch (error) {
      rendererAdapter = null;
      rendererAdapterFactory = null;
      console.error('3D renderer failed:', error);
      wc.showRendererFallback('The 3D renderer could not initialize. Atlas sources, lessons, local import, and readable scene content remain accessible.');
      wc.maybeOpenMakeLessonFromUrl();
    }
    exposeLessonDebugState();
  } catch (error) {
    showLessonError(error);
  }
}

start();
