import './style.css';

import { fetchCachedJson } from './asset-fetch.js';
import { createLessonCatalog } from './lesson/catalog.js';
import { indexRegionGuides } from './ui/anatomy-inspector.js';
import { readAtlasState } from './ui/atlas-storage.js';
import { createExplorePanelModel } from './ui/explore-session.js';
import { createFooterDisclosureController } from './ui/footer-disclosure.js';
import { createLessonRuntimeCatalog } from './ui/lesson-runtime-catalog.js';
import { byId, node } from './app/dom.js';
import { createDialogsController } from './app/dialogs-dom.js';
import { createGlossaryController } from './app/glossary-dom.js';
import { createLessonPresenter } from './app/lesson-presenter.js';
import {
  createSupplementaryVisualController,
  createVisualLightboxController,
} from './app/markdown-dom.js';
import { createPanelsController } from './app/panels-dom.js';
import { createSavedViewsController } from './app/saved-views-dom.js';
import { createWorkspaceController } from './app/workspace-controller.js';

const app = byId('app');
const pageScroll = byId('page-scroll');
const skipLink = document.querySelector('.skip-link');
const sceneContainer = byId('lesson-scenes');
const reducedMotionQuery = matchMedia('(prefers-reduced-motion: reduce)');
const compactDisclosureQuery = matchMedia('(max-width: 700px)');

let catalog;
let regionGuides = null;
let assistantPanel = null;
let assistantGroundingSources = null;
let assistantPanelPromise = null;
let assistantOpenWanted = false;
let assistantOpenSerial = 0;
let rendererAdapter = null;
let rendererAdapterFactory = null;
let lessonRuntimePromise = null;
let lessonRuntime = null;
let lessonSourceUrls = {};
let lessonLibrary = [];
let rendererPowerStatusRestore = null;

const rendererAvailability = {
  unavailable: false,
  contextLost: false,
  fallbackMessage: '',
};

function setRendererAvailability({ unavailable, contextLost, fallbackMessage } = {}) {
  if (unavailable !== undefined) rendererAvailability.unavailable = Boolean(unavailable);
  if (contextLost !== undefined) rendererAvailability.contextLost = Boolean(contextLost);
  if (fallbackMessage !== undefined) rendererAvailability.fallbackMessage = String(fallbackMessage ?? '');
}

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

function getBundledAssets() {
  const assets = new Set();
  for (const record of lessonLibrary) {
    for (const visual of record.candidate?.lesson?.visuals ?? []) {
      if (typeof visual.asset === 'string') assets.add(visual.asset);
    }
  }
  return assets;
}

function surfaceClearance() {
  const topbarBottom = document.querySelector('.topbar').getBoundingClientRect().bottom;
  const stageShell = document.querySelector('.stage-shell');
  return getComputedStyle(stageShell).position === 'sticky' && innerWidth <= 980
    ? stageShell.getBoundingClientRect().bottom + 16
    : topbarBottom + 16;
}

function setTopbarStatus(message = '') {
  const status = byId('app-status');
  status.textContent = message;
  status.hidden = !message;
}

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

function probeWebGL2() {
  if (new URLSearchParams(location.search).has('no-webgl')) return false;
  const canvas = document.createElement('canvas');
  return Boolean(canvas.getContext('webgl2'));
}

function showLessonError(error) {
  console.error(error);
  if (workspace.mode === 'atlas' && !rendererAvailability.unavailable && app.dataset.state === 'ready') {
    setTopbarStatus('Lessons unavailable');
    byId('announcer').textContent = 'Lessons could not be loaded. Atlas remains available.';
    return;
  }
  const intro = byId('lesson-intro');
  intro.replaceChildren(
    node('p', 'eyebrow', 'Lesson error'),
    node('h1', '', 'This lesson could not be loaded'),
    node('p', '', 'The checked-in lesson or its catalog did not pass validation. No partial scene was activated.'),
  );
  sceneContainer.replaceChildren();
  wc.showRendererFallback('The 3D stage was not started because lesson validation failed.');
  app.dataset.state = 'error';
  setTopbarStatus('Lesson unavailable');
}

function exposeLessonDebugState() {
  if (!import.meta.env.DEV) return;
  window.__lesson = {
    get lesson() { return presenter.getDebugState().lesson; },
    get presentation() { return presenter.getDebugState().presentation; },
    get catalog() { return catalog; },
    get navigation() { return presenter.getDebugState().navigation; },
    get controllerState() { return presenter.getDebugState().controllerState; },
    get activeCueId() { return presenter.getDebugState().activeCueId; },
    get activeStepId() { return presenter.getDebugState().activeStepId; },
    get exploreState() {
      const state = wc.getExploreState();
      return state ? {
        phase: state.phase,
        kind: state.kind,
        snapshot: state.snapshot,
      } : null;
    },
    get sourceKind() { return presenter.getDebugState().sourceKind; },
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
  if (rendererAvailability.contextLost) return;
  wc.handleRendererContextLost({
    fallbackMessage: 'The 3D graphics context was lost. Attempting to restore automatically — readable content and Model & sources remain available.',
    onAfterAvailabilityChange: () => {
      assistantPanel?.unloadForContextLoss?.();
    },
  });
  const { navigation } = presenter.getState();
  if (workspace.mode === 'lesson' && navigation) presenter.syncSceneTransport(navigation.activeIndex);
  byId('stage').hidden = true;
  byId('stage-fallback').hidden = false;
  byId('fallback-message').textContent = rendererAvailability.fallbackMessage;
  byId('scene-skip').hidden = true;
  byId('scene-skip').disabled = true;
  byId('viewer-controls-fieldset').disabled = true;
  setModelStatus('3D context lost — waiting to restore…');
  workspace.phase = 'fallback';
  app.dataset.state = 'fallback';
  byId('announcer').textContent = 'The 3D graphics context was lost. Waiting to restore automatically.';
}

function onRendererContextRestored() {
  if (!rendererAvailability.contextLost) return;
  setRendererAvailability({ unavailable: false, contextLost: false, fallbackMessage: '' });
  byId('stage').hidden = false;
  byId('stage-fallback').hidden = true;
  setModelStatus();
  byId('viewer-controls-fieldset').disabled = workspace.mode !== 'atlas' && !wc.isLessonSceneUnlocked();
  const exploreState = wc.getExploreState();
  const { navigation } = presenter.getState();
  if (workspace.mode === 'atlas' && exploreState) {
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
    presenter.getController()?.setReady?.();
    const liveSnapshot = rendererAdapter?.capture();
    const scene = presenter.activeScene(navigation.activeIndex);
    const activeSnapshot = liveSnapshot?.visual && liveSnapshot?.visibility
      ? liveSnapshot
      : scene?.snapshot;
    presenter.updateActivePresentation(navigation.activeIndex, 'initial', {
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
  presenter.clearController();
  const { lesson } = presenter.getState();
  rendererAdapter = rendererAdapterFactory(
    lesson ? createLessonRuntimeCatalog(catalog, lesson) : catalog,
    {
      onTransitionStateChange: onRendererTransitionStateChange,
      onPowerStateChange: onRendererPowerStateChange,
      onCameraChange: wc.handleCameraChange,
      onUserCameraEdit: wc.handleUserCameraEdit,
      onCascadeStateChange: presenter.renderCascadeBar,
      onContextLost: onRendererContextLost,
      onContextRestored: onRendererContextRestored,
    },
  );
  rendererAdapter.setAnatomyIntentHandler((intent) => panels.applyAnatomyIntent(intent));
  rendererAdapter.setAnatomyGeometryHandler(panels.renderAnatomyOptions);
  rendererAdapter.setInspectableHighlight(panels.previewedId);
}

const glossary = createGlossaryController({ app, pageScroll, surfaceClearance });

const presenter = createLessonPresenter({
  dom: { app, pageScroll, sceneContainer, skipLink },
  media: { reducedMotionQuery },
  runtime: {
    getCatalog: () => catalog,
    getLessonRuntime: () => lessonRuntime,
    getBundledAssets,
  },
  renderer: {
    getAdapter: () => rendererAdapter,
    isUnavailable: () => rendererAvailability.unavailable,
    refreshAdapter: refreshRendererAdapter,
  },
  workspace: {
    getWorkspace: () => workspace,
    getExploreState: () => wc.getExploreState(),
    getLocalAssetUrls: () => wc.getLocalAssetUrls(),
    invalidateAssistantView: () => wc.invalidateAssistantView(),
    leaveLessonForAtlas: (trigger, opts) => wc.switchToAtlas(trigger, opts),
    showRendererFallback: (msg) => wc.showRendererFallback(msg),
    onBeforeSceneNavigate: () => wc.resetLessonSceneUnlock({ reapply: false }),
    isLessonSceneUnlocked: () => wc.isLessonSceneUnlocked(),
    isAssistantLessonBusy: () => lastAssistantBusy || inlineSubmitInFlight,
  },
  ui: {
    getGlossary: () => glossary,
    getPanels: () => panels,
    getVisuals: () => visuals,
    getLightbox: () => lightbox,
    getAssistantPanel: () => assistantPanel,
    setTopbarStatus,
    onBeforeRenderLesson: parkInlineLessonComposer,
    onAfterRenderLesson: syncSlideEditFooters,
  },
  surfaceClearance,
  onDebugStateChanged: exposeLessonDebugState,
});

const wc = createWorkspaceController({
  dom: { app, pageScroll },
  runtime: {
    getCatalog: () => catalog,
    getLessonLibrary: () => lessonLibrary,
    getLessonRuntime: () => lessonRuntime,
    ensureLessonRuntime,
    getBundledAssets,
  },
  renderer: {
    getAdapter: () => rendererAdapter,
    isUnavailable: () => rendererAvailability.unavailable,
    getFallbackMessage: () => rendererAvailability.fallbackMessage,
    setAvailability: setRendererAvailability,
    refreshAdapter: refreshRendererAdapter,
  },
  ui: {
    getPanels: () => panels,
    getDialogs: () => dialogs,
    getSavedViews: () => savedViews,
    getAssistantPanel: () => assistantPanel,
    getVisuals: () => visuals,
    getLightbox: () => lightbox,
    setTopbarStatus,
    setModelStatus,
    showLessonError,
    onLessonEditModeChange: (editing) => {
      if (!editing) closeInlineLessonComposer({ clearStatus: true });
      else syncSlideEditFooters();
      syncCompactStageHeightVar();
    },
  },
  presenter,
});
const workspace = wc.workspace;

const lightbox = createVisualLightboxController({
  getLocalAssetUrls: () => wc.getLocalAssetUrls(),
  getIsLocalLesson: () => presenter.getState().lessonSourceKind !== 'reference',
  getBundledAssets,
});

const visuals = createSupplementaryVisualController({
  getWorkspace: () => workspace,
  getLesson: () => presenter.getState().lesson,
  getActiveScene: () => presenter.activeScene(presenter.getState().navigation.activeIndex),
  isRendererUnavailable: () => rendererAvailability.unavailable,
  onLayoutChange: () => rendererAdapter?.resizeToStage(),
  onExpandVisual: (visual, trigger) => lightbox.open(visual, trigger),
  getLocalAssetUrls: () => wc.getLocalAssetUrls(),
  getIsLocalLesson: () => presenter.getState().lessonSourceKind !== 'reference',
  getBundledAssets,
});

const panels = createPanelsController({
  pageScroll,
  compactDisclosureQuery,
  getCatalog: () => catalog,
  getRegionGuides: () => regionGuides,
  getRendererAdapter: () => rendererAdapter,
  isRendererUnavailable: () => rendererAvailability.unavailable,
  isExploreActive: () => Boolean(wc.getExploreState()),
  getActivePresentationScene: presenter.activeSceneWithFidelity,
  getActiveEntityNote: presenter.getActiveEntityNote,
  onBeforeOpenPanel: () => {
    cancelPendingAssistantOpen();
    if (assistantPanel?.isOpen()) assistantPanel.close({ restoreFocus: false });
  },
});

const dialogs = createDialogsController({
  getWorkspace: () => workspace,
  getCatalog: () => catalog,
  getLessonLibrary: () => lessonLibrary,
  getStoredLessons: wc.getStoredLessons,
  getBundledAssets,
  getLessonSourceUrls: () => lessonSourceUrls,
  ensureLessonRuntime,
  onOpenBaseLesson: wc.openBaseLesson,
  onOpenCustomLesson: wc.openCustomLesson,
  onOpenLocalCandidate: wc.openLocalCandidate,
  onRenameLesson: wc.renameLesson,
  onResetBaseLesson: wc.resetBaseLessonOverride,
  onDeleteCustomLesson: wc.deleteCustomLesson,
  onFullReset: wc.performFullReset,
  onCloseActiveLesson: wc.closeActiveLesson,
  onUndoLessonEdit: () => assistantPanel?.undoLessonRevision?.() ?? { ok: false },
  canUndoLessonEdit: () => Boolean(assistantPanel?.canUndoLesson?.()),
  getLessonUndoLabel: () => assistantPanel?.getLessonUndoTarget?.()?.drawerLabel ?? '',
  getActiveLessonDownload: wc.getActiveLessonDownload,
  onCloseFidelity: () => panels.closeFidelity({ restoreFocus: false }),
  onCloseAnatomy: () => panels.closeAnatomyInspector({ restoreFocus: false }),
  onCloseViewerControls: () => panels.closeViewerControls?.({ restoreFocus: false }),
  onBeforeOpenDialog: () => {
    cancelPendingAssistantOpen();
    if (assistantPanel?.isOpen()) assistantPanel.close({ restoreFocus: false });
  },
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

function buildEntityColors(julichRegions, tractsMeta) {
  const colors = new Map();
  for (const region of julichRegions.regions ?? []) {
    const entityId = region.entityId ?? `region.${region.id}`;
    if (region.color) colors.set(entityId, region.color);
  }
  for (const tract of tractsMeta.tracts ?? []) {
    if (tract.id && tract.color) colors.set(`tract.${tract.id}`, tract.color);
  }
  colors.set('pathway.optic-radiation', '#ffb060');
  colors.set('layer.swm', '#9a90c0');
  colors.set('pathway.anterior', '#43dccb');
  colors.set('layer.cortex', '#9db0c4');
  return colors;
}

function cancelPendingAssistantOpen() {
  assistantOpenWanted = false;
  assistantOpenSerial += 1;
  byId('assistant-trigger')?.removeAttribute?.('aria-busy');
}

const footerDisclosure = createFooterDisclosureController({
  document,
  collapseMs: 10_000,
});
let inlineComposerMode = null;
let inlineComposerTarget = null;
let inlineSubmitSerial = 0;
let inlineSubmitInFlight = false;
let lastAssistantBusy = false;
let lastCanUndoLesson = false;
let lastUndoTarget = null;
let lastInlineFooter = null;
let bannerScrollSuppressRaf = 0;

function extractCleanDomProse(container) {
  if (!container) return '';
  const parts = [];
  for (const child of Array.from(container.children ?? [])) {
    if (child.classList?.contains('scene-edit-footer')) continue;
    const text = child.textContent ? child.textContent.replace(/\s+/g, ' ').trim() : '';
    if (text) parts.push(text);
  }
  return parts.join(' ').trim();
}

function extractCompactProseExcerpt(markdown, maxLen = 180) {
  const cleaned = String(markdown ?? '')
    .replace(/`{3,}[\s\S]*?`{3,}/g, ' ')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\[\[\s*entity\s*:[^|\]]+\|\s*([^\]]+)\s*\]\]/gi, '$1')
    .replace(/\[\[\s*entity\s*:\s*([^\]]+)\s*\]\]/gi, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen - 1).trimEnd()}…` : cleaned;
}

function findSlideFooterByTarget(target) {
  if (!target) return null;
  const footers = Array.from(byId('lesson-reader')?.querySelectorAll?.('.scene-edit-footer') ?? []);
  if (target.sceneId) {
    const bySceneId = footers.find((el) => el.dataset.sceneId === target.sceneId);
    if (bySceneId) return bySceneId;
  }
  if (Number.isInteger(target.sceneIndex)) {
    return footers.find((el) => Number(el.dataset.sceneIndex) === target.sceneIndex) ?? null;
  }
  return null;
}

function parkInlineLessonComposer() {
  const host = byId('lesson-inline-composer-host');
  const editBar = byId('lesson-edit-bar');
  const composer = byId('lesson-inline-composer');
  const statusEl = byId('lesson-inline-status');
  if (host && composer && composer.parentElement !== host) host.append(composer);
  if (editBar && statusEl && statusEl.parentElement !== editBar) editBar.append(statusEl);
}

function syncSlideEditFooters() {
  const footers = Array.from(byId('lesson-reader')?.querySelectorAll?.('.scene-edit-footer') ?? []);
  const undoTarget = lastCanUndoLesson ? lastUndoTarget : null;
  const hasScopedIds = Boolean(undoTarget && Array.isArray(undoTarget.sceneIds) && undoTarget.sceneIds.length > 0);
  const scopedIdSet = hasScopedIds ? new Set(undoTarget.sceneIds) : null;
  let matchedAnyUndoFooter = false;

  for (const footer of footers) {
    const idx = Number(footer.dataset.sceneIndex);
    const sceneId = footer.dataset.sceneId || '';
    const editBtn = footer.querySelector('button[data-slide-action="edit"]');
    const insertBtn = footer.querySelector('button[data-slide-action="insert"]');
    const undoBtn = footer.querySelector('button[data-slide-action="undo"]');
    const isTarget = Boolean(
      inlineComposerTarget
      && ((inlineComposerTarget.sceneId && sceneId === inlineComposerTarget.sceneId)
        || (!inlineComposerTarget.sceneId && idx === inlineComposerTarget.sceneIndex)),
    );
    if (editBtn) {
      editBtn.disabled = lastAssistantBusy;
      editBtn.setAttribute('aria-expanded', String(isTarget && inlineComposerMode === 'edit'));
    }
    if (insertBtn) {
      insertBtn.disabled = lastAssistantBusy;
      insertBtn.setAttribute('aria-expanded', String(isTarget && inlineComposerMode === 'insert'));
    }
    const matchesUndo = Boolean(
      undoTarget
      && undoTarget.kind !== 'create-lesson'
      && (scopedIdSet
        ? (sceneId && scopedIdSet.has(sceneId))
        : (Number.isInteger(undoTarget.sceneIndex) && idx === undoTarget.sceneIndex)),
    );
    if (undoBtn) {
      undoBtn.hidden = !matchesUndo;
      undoBtn.disabled = !matchesUndo || lastAssistantBusy;
      if (matchesUndo) {
        matchedAnyUndoFooter = true;
        undoBtn.textContent = undoTarget.label || 'Undo';
        undoBtn.setAttribute('aria-label', undoTarget.drawerLabel || undoTarget.label || 'Undo');
      }
    }
  }

  const barUndoBtn = byId('lesson-inline-undo-btn');
  if (barUndoBtn) {
    const showBarUndo = Boolean(
      lastCanUndoLesson && (!lastUndoTarget || lastUndoTarget.kind === 'create-lesson' || !matchedAnyUndoFooter),
    );
    barUndoBtn.hidden = !showBarUndo;
    barUndoBtn.disabled = !showBarUndo || lastAssistantBusy;
    if (showBarUndo) {
      barUndoBtn.textContent = lastUndoTarget?.drawerLabel || 'Undo draft lesson';
    }
  }

  if (inlineComposerTarget && inlineComposerMode) {
    const targetFooter = findSlideFooterByTarget(inlineComposerTarget);
    const slot = targetFooter?.querySelector('.scene-edit-composer-slot');
    const composer = byId('lesson-inline-composer');
    const statusEl = byId('lesson-inline-status');
    if (slot && composer && !composer.hidden) {
      if (composer.parentElement !== slot) slot.append(composer);
      if (statusEl && statusEl.parentElement !== slot) slot.append(statusEl);
    } else if (!targetFooter) {
      closeInlineLessonComposer({ restoreFocus: false });
    }
  }
}

function syncInlineSubmitDisabled() {
  const submit = byId('lesson-inline-submit');
  if (submit) submit.disabled = inlineSubmitInFlight || lastAssistantBusy;
}
let compactStageResizeObserver = null;

function syncCompactStageHeightVar() {
  const stageShell = workspace.mode === 'lesson'
    ? document.querySelector('.lesson-layout .stage-shell')
    : null;
  if (!stageShell) {
    app.style.removeProperty('--compact-stage-h');
    return;
  }
  const rect = stageShell.getBoundingClientRect();
  const heightPx = Math.max(0, Math.round(rect.height));
  app.style.setProperty('--compact-stage-h', `${heightPx}px`);
}

if (typeof ResizeObserver === 'function') {
  const stageShell = document.querySelector('.lesson-layout .stage-shell');
  if (stageShell) {
    compactStageResizeObserver = new ResizeObserver(() => {
      if (workspace.mode === 'lesson') syncCompactStageHeightVar();
    });
    compactStageResizeObserver.observe(stageShell);
  }
}
window.addEventListener('resize', () => {
  if (workspace.mode === 'lesson') syncCompactStageHeightVar();
});

function setInlineLessonStatus(message = '') {
  const el = byId('lesson-inline-status');
  if (!el) return;
  const text = String(message ?? '').trim();
  el.textContent = text;
  el.hidden = !text;
}

function renderInlineFooterNotices(footer) {
  if (footer) lastInlineFooter = footer;
  const current = lastInlineFooter;
  const composerEl = byId('lesson-inline-footer-notice');
  const workingEl = byId('lesson-working-footer-notice');
  const composerOpen = Boolean(byId('lesson-inline-composer') && !byId('lesson-inline-composer').hidden);
  const workingOpen = Boolean(byId('lesson-working-banner') && !byId('lesson-working-banner').hidden);
  const renderedComposer = footerDisclosure.renderInto(composerEl, current, { active: composerOpen });
  const renderedWorking = footerDisclosure.renderInto(workingEl, current, { active: workingOpen });
  if ((renderedComposer || renderedWorking) && current?.modelId) {
    const activeEls = [];
    if (renderedComposer) activeEls.push(composerEl);
    if (renderedWorking) activeEls.push(workingEl);
    footerDisclosure.scheduleCollapse(current.modelId, activeEls);
  }
}

footerDisclosure.subscribe(() => {
  renderInlineFooterNotices(assistantPanel?.getFooterNotice?.() ?? { visible: false });
});

function syncInlineLessonAiUi(state, footer = null) {
  const workingBanner = byId('lesson-working-banner');
  const workingText = byId('lesson-working-text');
  const workingProgress = byId('lesson-working-progress');
  const working = state?.workingProgress ?? null;
  const showWorking = workspace.mode === 'lesson' && (Boolean(working) || Boolean(state?.isLoading && state?.busy));
  const anchorEl = workspace.mode === 'lesson' && pageScroll.scrollTop > 0
    ? (pageScroll.querySelector('.lesson-scene.is-active') ?? byId('lesson-reader')?.querySelector('.lesson-scene'))
    : null;
  const beforeTop = anchorEl ? anchorEl.getBoundingClientRect().top : null;
  if (workingBanner) workingBanner.hidden = !showWorking;
  if (workingText && showWorking) {
    workingText.textContent = working?.label
      || state?.progress?.message
      || state?.modelStatusText
      || 'Working…';
  }
  if (workingProgress) {
    if (showWorking && working && working.total > 0) {
      workingProgress.max = working.total;
      workingProgress.value = Math.max(0, Math.min(working.total, working.current));
      workingProgress.hidden = false;
    } else if (showWorking && state?.progress && state.progress.phase !== 'ready') {
      workingProgress.max = 100;
      workingProgress.value = state.progress.progress ?? 0;
      workingProgress.hidden = false;
    } else {
      workingProgress.hidden = true;
    }
  }
  lastAssistantBusy = Boolean(state?.busy);
  lastCanUndoLesson = Boolean(state?.canUndoLesson);
  lastUndoTarget = state?.lessonUndoTarget ?? null;
  syncSlideEditFooters();
  syncInlineSubmitDisabled();
  renderInlineFooterNotices(footer);
  if (anchorEl && beforeTop !== null) {
    const delta = Math.round(anchorEl.getBoundingClientRect().top - beforeTop);
    if (delta !== 0) {
      presenter.setSuppressLessonScroll(true);
      pageScroll.scrollTo({ top: Math.max(0, pageScroll.scrollTop + delta), behavior: 'instant' });
      if (bannerScrollSuppressRaf) cancelAnimationFrame(bannerScrollSuppressRaf);
      bannerScrollSuppressRaf = requestAnimationFrame(() => {
        bannerScrollSuppressRaf = 0;
        presenter.setSuppressLessonScroll(false);
      });
    }
  }
  syncCompactStageHeightVar();
}

function focusSlideActionButton(mode, target) {
  const footer = findSlideFooterByTarget(target);
  const btn = footer?.querySelector(`button[data-slide-action="${mode}"]`)
    ?? byId('lesson-edit-toggle');
  btn?.focus?.({ preventScroll: true });
}

function closeInlineLessonComposer({ restoreFocus = false, clearStatus = false } = {}) {
  const prevMode = inlineComposerMode;
  const prevTarget = inlineComposerTarget;
  inlineComposerMode = null;
  inlineComposerTarget = null;
  inlineSubmitSerial += 1;
  inlineSubmitInFlight = false;
  syncInlineSubmitDisabled();
  const composer = byId('lesson-inline-composer');
  if (composer) composer.hidden = true;
  if (clearStatus) setInlineLessonStatus('');
  parkInlineLessonComposer();
  syncSlideEditFooters();
  renderInlineFooterNotices(assistantPanel?.getFooterNotice?.() ?? lastInlineFooter);
  if (restoreFocus && prevMode) {
    focusSlideActionButton(prevMode, prevTarget);
  }
}

function openInlineLessonComposer(mode, target = null) {
  const resolvedTarget = target && typeof target === 'object'
    ? {
        sceneIndex: Number.isInteger(target.sceneIndex) ? target.sceneIndex : -1,
        sceneId: typeof target.sceneId === 'string' ? target.sceneId : '',
      }
    : null;
  const isSame = Boolean(
    inlineComposerMode === mode
    && !byId('lesson-inline-composer')?.hidden
    && inlineComposerTarget?.sceneId === (resolvedTarget?.sceneId ?? '')
    && inlineComposerTarget?.sceneIndex === (resolvedTarget?.sceneIndex ?? -1),
  );
  if (isSame) {
    closeInlineLessonComposer({ restoreFocus: true });
    return;
  }
  inlineComposerMode = mode;
  inlineComposerTarget = resolvedTarget;
  setInlineLessonStatus('');
  const isInsert = mode === 'insert';
  const isOverview = resolvedTarget?.sceneIndex === -1;
  const slideLabel = isOverview
    ? 'overview'
    : (Number.isInteger(resolvedTarget?.sceneIndex) && resolvedTarget.sceneIndex >= 0
        ? `slide ${resolvedTarget.sceneIndex + 1}`
        : 'this slide');
  const composer = byId('lesson-inline-composer');
  const label = byId('lesson-inline-label');
  const input = byId('lesson-inline-input');
  const submit = byId('lesson-inline-submit');
  if (label) {
    label.textContent = isInsert
      ? `Insert slide(s) after ${slideLabel}`
      : `Edit ${slideLabel}`;
  }
  if (input) input.setAttribute('placeholder', isInsert ? 'Describe the slide(s) to insert…' : 'Describe how to update this slide…');
  if (submit) submit.textContent = isInsert ? 'Insert' : 'Apply edit';
  if (resolvedTarget && !wc.getExploreState()) {
    presenter.activateSceneInPlace(resolvedTarget.sceneIndex);
  }
  const footer = findSlideFooterByTarget(resolvedTarget);
  const slot = footer?.querySelector('.scene-edit-composer-slot');
  const statusEl = byId('lesson-inline-status');
  if (composer) {
    if (slot) {
      slot.append(composer);
      if (statusEl) slot.append(statusEl);
    }
    composer.hidden = false;
  }
  syncInlineSubmitDisabled();
  syncSlideEditFooters();
  composer?.scrollIntoView?.({ block: 'nearest' });
  input?.focus?.({ preventScroll: true });
  void ensureAssistantPanel().then((panel) => {
    renderInlineFooterNotices(panel.getFooterNotice?.());
    void panel.probeCapabilities?.().then(() => {
      renderInlineFooterNotices(panel.getFooterNotice?.());
    });
  }).catch(() => {});
}

function bindLessonEditBar() {
  byId('lesson-edit-toggle')?.addEventListener('click', () => {
    const next = !workspace.lessonEditMode;
    if (!next) closeInlineLessonComposer({ clearStatus: true });
    wc.setLessonEditMode(next);
    byId('lesson-edit-toggle')?.focus?.({ preventScroll: true });
  });
  byId('lesson-reader')?.addEventListener('click', (event) => {
    const btn = event.target?.closest?.('button[data-slide-action]');
    if (!btn || btn.disabled) return;
    const action = btn.dataset.slideAction;
    if (action === 'undo') {
      const idx = Number(btn.dataset.sceneIndex);
      const sceneId = btn.dataset.sceneId || '';
      const undoTarget = { sceneIndex: Number.isInteger(idx) ? idx : -1, sceneId };
      setInlineLessonStatus('');
      closeInlineLessonComposer({ restoreFocus: false });
      assistantPanel?.undoLessonRevision?.();
      if (workspace.mode === 'lesson') {
        focusSlideActionButton('edit', undoTarget);
      }
      return;
    }
    if (action === 'edit' || action === 'insert') {
      const idx = Number(btn.dataset.sceneIndex);
      const sceneId = btn.dataset.sceneId || '';
      openInlineLessonComposer(action, {
        sceneIndex: Number.isInteger(idx) ? idx : -1,
        sceneId,
      });
    }
  });
  byId('lesson-inline-cancel')?.addEventListener('click', () => closeInlineLessonComposer({ restoreFocus: true, clearStatus: true }));
  byId('lesson-inline-composer')?.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      closeInlineLessonComposer({ restoreFocus: true });
    }
  });
  byId('lesson-inline-input')?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      if (event.repeat || inlineSubmitInFlight || lastAssistantBusy) return;
      byId('lesson-inline-composer')?.requestSubmit?.();
    }
  });
  byId('lesson-inline-undo-btn')?.addEventListener('click', () => {
    setInlineLessonStatus('');
    assistantPanel?.undoLessonRevision?.();
    if (workspace.mode === 'lesson') {
      byId('lesson-edit-toggle')?.focus?.({ preventScroll: true });
    } else {
      byId('assistant-trigger')?.focus?.({ preventScroll: true });
    }
  });
  byId('lesson-working-stop')?.addEventListener('click', () => {
    assistantPanel?.stop?.();
  });
  byId('lesson-inline-composer')?.addEventListener('submit', (event) => {
    event.preventDefault();
    if (inlineSubmitInFlight || lastAssistantBusy) return;
    const input = byId('lesson-inline-input');
    const text = String(input?.value ?? '').trim();
    if (!text) {
      setInlineLessonStatus('Enter a request first.');
      input?.focus?.();
      return;
    }
    const mode = inlineComposerMode === 'insert' ? 'insert' : 'edit';
    const target = inlineComposerTarget
      ? { sceneIndex: inlineComposerTarget.sceneIndex, sceneId: inlineComposerTarget.sceneId }
      : null;
    if (target && !wc.getExploreState()) {
      presenter.activateSceneInPlace(target.sceneIndex);
    }
    const submitEpoch = workspace.epoch;
    const submitLessonKey = wc.getActiveLessonKey();
    const mySerial = ++inlineSubmitSerial;
    inlineSubmitInFlight = true;
    setInlineLessonStatus('');
    syncInlineSubmitDisabled();
    void ensureAssistantPanel().then(async (panel) => {
      if (
        mySerial !== inlineSubmitSerial
        || workspace.mode !== 'lesson'
        || workspace.epoch !== submitEpoch
        || wc.getActiveLessonKey() !== submitLessonKey
      ) {
        return;
      }
      renderInlineFooterNotices(panel.getFooterNotice?.());
      const outcome = await (mode === 'insert'
        ? panel.submitInsertSlides(text, target)
        : panel.submitEditSlide(text, target));
      if (
        mySerial !== inlineSubmitSerial
        || workspace.mode !== 'lesson'
        || outcome?.superseded
        || (outcome?.lessonKey && wc.getActiveLessonKey() !== outcome.lessonKey)
        || (!outcome?.lessonKey && wc.getActiveLessonKey() !== submitLessonKey)
      ) {
        return;
      }
      if (outcome?.ok) {
        if (input && String(input.value ?? '').trim() === text) input.value = '';
        setInlineLessonStatus('');
        closeInlineLessonComposer({ restoreFocus: false });
        focusSlideActionButton(mode, target);
      } else {
        const msg = outcome?.message
          || (outcome?.stopped ? (mode === 'insert' ? 'Slide insertion stopped. Your text was kept so you can retry.' : 'Slide edit stopped. Your text was kept so you can retry.') : '')
          || (outcome?.conflict ? 'This lesson changed in another tab. Your text was kept so you can retry.' : '')
          || (Array.isArray(outcome?.diagnostics) && outcome.diagnostics.length > 0
            ? outcome.diagnostics.map((d) => d?.message || d?.code).filter(Boolean).join(' · ')
            : '')
          || 'Could not apply change. Your text was kept so you can retry.';
        setInlineLessonStatus(msg);
        byId('announcer').textContent = msg;
        if (!byId('lesson-inline-composer')?.hidden) {
          input?.focus?.({ preventScroll: true });
        }
      }
    }).catch((error) => {
      console.error(error);
      if (mySerial !== inlineSubmitSerial || workspace.mode !== 'lesson') return;
      const msg = 'AI Assistant could not be loaded. Your text was kept so you can try again.';
      setInlineLessonStatus(msg);
      byId('announcer').textContent = msg;
      input?.focus?.({ preventScroll: true });
    }).finally(() => {
      if (mySerial === inlineSubmitSerial) {
        inlineSubmitInFlight = false;
        syncInlineSubmitDisabled();
      }
    });
  });
}

async function ensureAssistantPanel() {
  if (assistantPanel) return assistantPanel;
  if (!assistantPanelPromise) {
    assistantPanelPromise = Promise.all([
      import('./ui/assistant-panel.js'),
      import('./llm/atlas-grounding.js'),
    ]).then(([panelMod, groundingMod]) => {
      const grounding = groundingMod.createAtlasGrounding({
        catalog,
        ...assistantGroundingSources,
      });
      assistantPanel = buildAssistantPanel(panelMod.createAssistantPanel, grounding);
      return assistantPanel;
    }).catch((error) => {
      assistantPanelPromise = null;
      throw error;
    });
  }
  return assistantPanelPromise;
}

function buildAssistantPanel(createAssistantPanelFn, assistantGrounding) {
  return createAssistantPanelFn({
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
      const { navigation } = presenter.getState();
      if (workspace.mode === 'lesson' && navigation) {
        const baseSnapshot = presenter.activeSceneWithFidelity(navigation.activeIndex)?.snapshot ?? null;
        if (baseSnapshot && rendererAdapter && !rendererAvailability.unavailable) {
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
      const { navigation } = presenter.getState();
      if (workspace.mode === 'lesson' && navigation) {
        return presenter.activeSceneWithFidelity(navigation.activeIndex)?.fidelityIds ?? [];
      }
      return [];
    },
    getContextKey: () => {
      const { navigation, activeCueId, activeStepId } = presenter.getState();
      return `${workspace.mode ?? 'none'}:${wc.getExploreState()?.kind ?? 'none'}:${workspace.epoch}`
        + `:${wc.getAssistantViewRevision()}:${navigation?.activeIndex ?? -1}:${activeCueId ?? ''}:${activeStepId ?? ''}`;
    },
    isGlobalAtlas: () => workspace.mode === 'atlas' && wc.getExploreState()?.kind === 'global',
    isViewSynchronized: wc.isViewSynchronized,
    getLessonContext: () => {
      if (workspace.mode !== 'lesson') return null;
      const { lesson, presentation, navigation, lessonSourceKind } = presenter.getState();
      if (!lesson || !presentation || !navigation) return null;
      const activeIndex = navigation.activeIndex;
      const activeScene =
        activeIndex >= 0
          ? presentation.scenes?.[activeIndex] ?? null
          : presentation.entryScene ?? presentation.scenes?.[0] ?? null;
      const proseNode =
        activeIndex >= 0
          ? pageScroll.querySelector(`.lesson-scene[data-scene-index="${activeIndex}"] .scene-copy`)
          : byId('lesson-intro');
      const rawProse = extractCleanDomProse(proseNode);
      const activeKey = wc.getActiveLessonKey();
      const baseLessonId = activeKey?.startsWith('checked:') ? activeKey.slice('checked:'.length) : null;
      const customLessonId = activeKey?.startsWith('custom:') ? activeKey.slice('custom:'.length) : null;
      const slides = (presentation.scenes ?? []).map((scene, index) => ({
        index,
        id: scene?.id ?? `scene-${index + 1}`,
        title: scene?.title ?? `Slide ${index + 1}`,
        caption: scene?.caption ?? '',
        entities: Array.isArray(scene?.snapshot?.visibility?.entities)
          ? [...scene.snapshot.visibility.entities]
          : [],
        proseExcerpt: extractCompactProseExcerpt(scene?.proseMarkdown ?? '', 180),
        sceneProse: extractCompactProseExcerpt(scene?.proseMarkdown ?? '', 600),
      }));
      return {
        lessonKey: activeKey,
        lessonId: customLessonId ?? baseLessonId ?? lesson.id ?? null,
        baseLessonId,
        title: lesson.title ?? '',
        summary: lesson.summary ?? '',
        sourceKind: lessonSourceKind,
        isDraft: lesson.status === 'draft',
        source: workspace.lesson?.candidate?.source ?? '',
        updatedAt: wc.getStoredLessonUpdatedAt?.(activeKey) ?? null,
        activeSceneIndex: activeIndex,
        sceneId: activeScene?.id ?? null,
        sceneTitle: activeScene?.title ?? lesson.title ?? '',
        sceneProse: rawProse.length > 600 ? `${rawProse.slice(0, 599)}…` : rawProse,
        sceneCount: presentation.scenes?.length ?? 0,
        slides,
      };
    },
    openDraftLesson: async (markdown, {
      targetSceneId = null,
      targetSceneIndex = null,
      expectedSceneCount = null,
      baseLessonId = null,
      existingLessonId = null,
      expectedVersion = null,
      aiGenerated = true,
      enterEditMode = undefined,
      preserveScroll = false,
      preserveAssistantSession = true,
      shouldActivate = null,
    } = {}) => {
      const initialEpoch = workspace.epoch;
      const initialNavSerial = wc.getNavigationSerial?.() ?? 0;
      let rt;
      try {
        rt = await ensureLessonRuntime();
      } catch (error) {
        return {
          ok: false,
          diagnostics: [{ code: 'runtime.load.failed', message: error?.message || 'Lesson validator unavailable.' }],
        };
      }
      if (
        workspace.epoch !== initialEpoch
        || (wc.getNavigationSerial?.() ?? 0) !== initialNavSerial
        || (typeof shouldActivate === 'function' && !shouldActivate())
      ) {
        return { ok: false, stale: true };
      }
      wc.ensureStoredLessonsLoaded?.({ forceRefresh: true });
      const checkpoint = wc.captureLessonCheckpoint();
      const availableAssets = new Set([
        ...getBundledAssets(),
        ...(wc.getActiveLocalAssetNames?.() ?? []),
      ]);
      const validated = rt.validateLessonImport(markdown, catalog, { availableAssets });
      if (!validated.ok) {
        return {
          ok: false,
          diagnostics: validated.diagnostics ?? [{ code: 'import.invalid', message: 'Draft lesson failed validation.' }],
        };
      }
      // Post-validation AI draft security contract enforcement:
      const contractErrors = [];
      if (validated.value.lesson?.status !== 'draft') {
        contractErrors.push({ code: 'draft.contract.status', message: 'Draft lesson must carry status: draft.' });
      }
      const hasBoundaryCallout = (validated.value.lesson?.introductionBlocks ?? []).some(
        (b) => b?.type === 'callout'
          && b?.kind === 'boundary'
          && b?.title === 'AI-generated · may contain mistakes · unreviewed',
      );
      if (!hasBoundaryCallout) {
        contractErrors.push({
          code: 'draft.contract.boundary',
          message: 'Draft lesson must include the AI-generated boundary callout in the introduction.',
        });
      }
      if (
        Number.isInteger(expectedSceneCount)
        && validated.value.presentation?.scenes?.length !== expectedSceneCount
      ) {
        contractErrors.push({
          code: 'draft.contract.scene-count',
          message: `Draft lesson scene count (${validated.value.presentation?.scenes?.length ?? 0}) did not match expected (${expectedSceneCount}).`,
        });
      }
      if (contractErrors.length > 0) {
        return { ok: false, diagnostics: contractErrors };
      }
      if (
        workspace.epoch !== initialEpoch
        || (wc.getNavigationSerial?.() ?? 0) !== initialNavSerial
        || (typeof shouldActivate === 'function' && !shouldActivate())
      ) {
        return { ok: false, stale: true };
      }
      const activated = wc.saveAndActivateDraftLesson(validated.value, {
        baseLessonId,
        existingLessonId,
        expectedVersion,
        aiGenerated,
        targetSceneId,
        targetSceneIndex,
        preserveAssistantSession,
        preserveScroll,
        enterEditMode,
      });
      if (activated?.conflict) {
        return {
          ok: false,
          conflict: true,
          message: activated.message,
          ...(activated.key ? { activeLessonKey: activated.key } : {}),
        };
      }
      if (!activated.ok) {
        return {
          ok: false,
          diagnostics: [{ code: 'draft.activate.failed', message: activated.message || 'Could not open draft lesson.' }],
        };
      }
      if (enterEditMode === true && assistantPanel?.isOpen?.()) {
        assistantPanel.close({ restoreFocus: false });
      }
      return {
        ok: true,
        checkpoint: {
          ...checkpoint,
          storageDelta: activated.storageDelta ?? null,
        },
        storageDelta: activated.storageDelta ?? null,
        activeLessonKey: activated.key,
        epoch: workspace.epoch,
        saved: Boolean(activated.saved),
        saveReason: activated.saveReason ?? (activated.saved ? 'saved' : 'unavailable'),
        title: validated.value.summary.title,
        sceneCount: validated.value.summary.sceneCount,
        source: validated.value.source,
      };
    },
    restoreLessonCheckpoint: (checkpoint) => wc.restoreLessonCheckpoint(checkpoint, { preserveAssistantSession: true }),
    cleanupDraftLessonInStorage: (args) => wc.cleanupDraftLessonInStorage(args),
    isLessonEditMode: () => Boolean(workspace.lessonEditMode),
    onRequestEnterEditMode: () => wc.setLessonEditMode(true),
    footerController: footerDisclosure,
    getCatalog: () => catalog,
    getGrounding: () => assistantGrounding,
    canResetView: wc.canUseSavedViews,
    resetView: wc.resetGlobalAtlas,
    canEditView: wc.isAtlasEditable,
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
      if (byId('viewer-controls-dialog') && !byId('viewer-controls-dialog').hidden) {
        panels.closeViewerControls?.({ restoreFocus: false });
      }
    },
    onSessionStateChange: (state, footer) => {
      syncInlineLessonAiUi(state, footer);
    },
    announce: (text) => {
      byId('announcer').textContent = text;
    },
  });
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
    presenter.setEntityColors(buildEntityColors(julichRegions, tractsMeta));
    catalog = createLessonCatalog(entities, fidelity, fibreFilterPresets, julichRegions);
    regionGuides = indexRegionGuides(regionGuidesManifest, catalog);
    assistantGroundingSources = {
      julichRegions,
      tractsMeta,
      regionGuides: regionGuidesManifest,
    };
    const storedAtlas = readAtlasState(() => window.localStorage, catalog);
    wc.setStoredAtlasState(storedAtlas.snapshot, storedAtlas.status === 'restored');
    wc.setAtlasStorageNotice(storedAtlas.status);
    byId('reset-atlas').addEventListener('click', wc.resetGlobalAtlas);
    savedViews.bind();
    window.addEventListener('pagehide', () => {
      assistantPanel?.cleanupOnPageHide?.();
      wc.flushAtlasSave();
    });
    window.addEventListener('pagehide', wc.revokeLocalAssetUrls);
    window.addEventListener('pageshow', () => wc.restoreLocalAssetsOnPageShow(presenter.refreshRenderedDeclaredAssets));
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) wc.flushAtlasSave();
    });
    wc.initHistorySerial();
    if (wc.locationNeedsLessonRuntime()) await ensureLessonRuntime();
    const initialIntent = wc.workspaceLocationIntent();
    let initialLesson = null;
    if (initialIntent.mode === 'lesson' && initialIntent.sourceKind === 'reference') {
      const eff = wc.getEffectiveBaseCandidate(initialIntent.checkedLessonId);
      if (eff) {
        initialLesson = {
          key: `checked:${initialIntent.checkedLessonId}`,
          sourceKind: eff.sourceKind,
          candidate: eff.candidate,
          checkedLessonId: initialIntent.checkedLessonId,
        };
      }
    } else if (initialIntent.mode === 'lesson' && initialIntent.sourceKind === 'custom') {
      const customCandidate = wc.getStoredLessons().candidatesById.get(initialIntent.customLessonId);
      if (customCandidate) {
        initialLesson = {
          key: `custom:${initialIntent.customLessonId}`,
          sourceKind: 'custom',
          candidate: customCandidate,
          customLessonId: initialIntent.customLessonId,
        };
      }
    }
    workspace.mode = initialLesson ? 'lesson' : 'atlas';
    if (initialLesson) {
      wc.setActiveLessonKey(initialLesson.key);
      presenter.activatePreparedLesson(initialLesson.candidate, { sourceKind: initialLesson.sourceKind });
    }
    presenter.bindNavigation();
    panels.bind();
    dialogs.bind();
    visuals.bind();
    lightbox.bind();
    wc.bindExplore();
    bindLessonEditBar();
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && assistantOpenWanted) {
        cancelPendingAssistantOpen();
      }
    });
    byId('assistant-trigger')?.addEventListener('click', (event) => {
      if (workspace.phase === 'switching' || workspace.phase === 'booting') return;
      const invoker = event.currentTarget;
      if (assistantPanel) {
        if (assistantPanel.isOpen()) assistantPanel.close();
        else assistantPanel.open(invoker);
        return;
      }
      if (assistantOpenWanted) {
        cancelPendingAssistantOpen();
        return;
      }
      assistantOpenWanted = true;
      const openToken = ++assistantOpenSerial;
      const openEpoch = workspace.epoch;
      invoker?.setAttribute?.('aria-busy', 'true');
      void ensureAssistantPanel().then((panel) => {
        if (openToken !== assistantOpenSerial) return;
        invoker?.removeAttribute?.('aria-busy');
        const shouldOpen = assistantOpenWanted
          && workspace.epoch === openEpoch
          && workspace.phase !== 'switching'
          && workspace.phase !== 'booting'
          && !document.querySelector('dialog:modal');
        assistantOpenWanted = false;
        if (shouldOpen) panel.open(invoker);
      }).catch((error) => {
        if (openToken !== assistantOpenSerial) return;
        invoker?.removeAttribute?.('aria-busy');
        assistantOpenWanted = false;
        console.error(error);
        byId('announcer').textContent = 'AI Assistant could not be loaded. Try again.';
      });
    });
    wc.bindWorkspaceHistory();
    document.body.classList.toggle('reduced-motion', reducedMotionQuery.matches);
    reducedMotionQuery.addEventListener('change', ({ matches }) => {
      document.body.classList.toggle('reduced-motion', matches);
      if (wc.isAtlasEditable()) {
        wc.resetRecoveryOnReducedMotion();
        return;
      }
      const { navigation } = presenter.getState();
      if (workspace.mode === 'lesson' && wc.isLessonSceneUnlocked()) {
        presenter.getController()?.setReducedMotion(matches, { apply: false });
        const unlockedSnap = wc.syncUnlockedSceneReducedMotion();
        if (navigation) {
          presenter.updateActivePresentation(navigation.activeIndex, 'initial', {
            snapshot: unlockedSnap ?? undefined,
            visualId: visuals.selectedVisualId,
            suppressAssistantInvalidation: true,
          });
        }
        return;
      }
      presenter.getController()?.setReducedMotion(matches);
      if (workspace.mode === 'lesson' && navigation) {
        presenter.updateActivePresentation(navigation.activeIndex, 'initial', {
          visualId: visuals.selectedVisualId,
        });
      }
    });
    if (initialLesson) {
      workspace.lesson = {
        key: initialLesson.key,
        sourceKind: initialLesson.sourceKind,
        candidate: initialLesson.candidate,
        token: null,
      };
      workspace.phase = 'booting';
      pageScroll.hidden = false;
      pageScroll.inert = false;
      byId('atlas-workspace').hidden = true;
      wc.writeWorkspaceHistory('lesson', {
        ...(initialLesson.checkedLessonId ? { checkedLessonId: initialLesson.checkedLessonId } : {}),
        ...(initialLesson.customLessonId ? { customLessonId: initialLesson.customLessonId } : {}),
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
      setRendererAvailability({ unavailable: false, fallbackMessage: '' });
      rendererAdapterFactory = renderer.createLessonRendererAdapter;
      refreshRendererAdapter();
      if (workspace.mode === 'atlas') {
        wc.activateInitialAtlasRenderer();
        wc.maybeOpenMakeLessonFromUrl();
      } else {
        rendererAdapter.resizeToStage();
        presenter.createCurrentController();
        const { lesson, navigation, lessonSourceKind } = presenter.getState();
        const initialTarget = presenter.activeCueTarget(presenter.activeScene(navigation.activeIndex));
        presenter.updateActivePresentation(navigation.activeIndex);
        presenter.applyCascadeUiPolicy(initialTarget, { restart: true });
        rendererAdapter.syncExplorePanel(
          createExplorePanelModel(initialTarget.snapshot, createLessonRuntimeCatalog(catalog, lesson)),
        );
        rendererAdapter.endExplore();
        workspace.phase = 'lesson';
        setModelStatus();
        setTopbarStatus(lessonSourceKind === 'local' ? 'Not saved' : '');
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
