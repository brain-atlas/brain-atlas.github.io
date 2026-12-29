import { EMPTY_VISUAL_OVERLAYS } from '../lesson/visual-overlays.js';
import {
  captureTrustedAtlasSnapshot,
  reconcileUnsynchronizedCameraEdit,
  restoreAtlasAfterLessonEntryFailure,
} from '../ui/atlas-recovery.js';
import { ATLAS_STORAGE_KEY, writeAtlasState } from '../ui/atlas-storage.js';
import { formatCameraPoseYaml } from '../ui/camera-pose.js';
import {
  applyExploreCommands,
  createAtlasExploreSnapshot,
  createExplorePanelModel,
  createSceneExploreSnapshot,
} from '../ui/explore-session.js';
import { createLessonRuntimeCatalog } from '../ui/lesson-runtime-catalog.js';
import {
  clearStoredLessons,
  makeUniqueCustomLessonId,
  normalizeLessonTitle,
  readStoredLessons,
  removeStoredLesson,
  renameStoredLesson,
  upsertStoredLesson,
  writeStoredLessons,
} from '../ui/lesson-storage.js';
import {
  captureAtlasSnapshot,
  createHistoryIntent,
  createLessonResumeToken,
  parseWorkspaceLocation,
  resolveAtlasFallbackMessage,
  workspaceUrl,
} from '../ui/workspace-session.js';
import { byId, copyTextWithFallback, node } from './dom.js';

export function moveExploreNode(element, name, mount = byId('atlas-mount')) {
  const rect = element.getBoundingClientRect();
  const placeholder = node('div', `explore-placeholder explore-placeholder-${name}`);
  placeholder.hidden = element.hidden;
  if (!element.hidden) placeholder.style.height = `${rect.height}px`;
  element.replaceWith(placeholder);
  mount.append(element);
  return { name, element, placeholder, mount };
}

export function restoreExploreNodes(homes, { onNodeRestored = null, clearMount = null } = {}) {
  for (const home of homes) {
    if (home.placeholder?.isConnected) {
      home.placeholder.replaceWith(home.element);
      onNodeRestored?.(home);
    }
  }
  if (clearMount) clearMount();
  else byId('atlas-mount').replaceChildren();
}

export function reparentExploreNodesToAtlas(existingHomes, descriptors, moveFn = moveExploreNode) {
  const existingByName = new Map();
  for (const home of existingHomes ?? []) {
    if (home?.name) existingByName.set(home.name, home);
  }
  const nextHomes = [];
  for (const { name, element, mount } of descriptors) {
    const existing = existingByName.get(name);
    if (existing?.placeholder?.isConnected) {
      nextHomes.push(existing);
    } else {
      nextHomes.push(moveFn(element, name, mount));
    }
  }
  return nextHomes;
}

export function createWorkspaceController({
  dom: { app, pageScroll },
  runtime: {
    getCatalog,
    getLessonLibrary,
    getLessonRuntime,
    ensureLessonRuntime,
    getBundledAssets = () => new Set(),
    updateLessonTitleMarkdown = null,
    getStorage = () => window.localStorage,
  },
  renderer: { getAdapter, isUnavailable, getFallbackMessage, setAvailability, refreshAdapter },
  ui: {
    getPanels,
    getDialogs,
    getSavedViews,
    getAssistantPanel,
    getVisuals,
    getLightbox,
    setTopbarStatus,
    setModelStatus,
    showLessonError,
    onLessonEditModeChange = null,
  },
  presenter,
}) {
  const workspace = {
    phase: 'booting',
    mode: null,
    epoch: 0,
    lessonEditMode: false,
    atlas: { persistentSnapshot: null, activeSnapshot: null, kind: 'global' },
    lesson: { key: null, sourceKind: null, candidate: null, token: null },
  };
  let exploreState = null;
  let lessonSceneExplore = null;
  let restoredAtlasState = false;
  let atlasSaveTimer = 0;
  let atlasSavePending = false;
  let lastAtlasSaveStatus = 'saved';
  let suppressCameraSaveDepth = 0;
  let unsynchronizedTrustedSnapshot = null;
  let assistantViewRevision = 0;
  let pendingWorkspaceNotice = '';
  let activeLessonKey = null;
  let pendingInitialScrollSceneId = null;
  let localLessonSerial = 0;
  let historySerial = 0;
  let popstateSerial = 0;
  let restoringHistory = false;
  let makeLessonIntentHandled = false;
  let cameraPoseCopySerial = 0;

  function isAiDraftLesson(candidate) {
    return candidate?.lesson?.status === 'draft'
      && (candidate.lesson.introductionBlocks ?? []).some(
        (b) => b?.type === 'callout'
          && b?.kind === 'boundary'
          && b?.title === 'AI-generated · may contain mistakes · unreviewed',
      );
  }

  let storedLessonsLoaded = false;
  let storedLessons = {
    loaded: false,
    status: 'empty',
    records: Object.freeze([]),
    candidatesById: new Map(),
    discardedCount: 0,
    hasQuarantinedData: false,
  };

  const localCandidatesByKey = new Map();
  const localAssetFilesByKey = new Map();
  let activeLocalAssetUrls = new Map();
  let activeLocalAssetKey = null;

  function checkedBaseIds() {
    return new Set(getLessonLibrary().map(({ id }) => id));
  }

  function storageOpts() {
    const rt = getLessonRuntime();
    return {
      catalog: getCatalog(),
      checkedBaseIds: checkedBaseIds(),
      validateImport: rt?.validateLessonImport,
      availableAssets: getBundledAssets(),
    };
  }

  function ensureStoredLessonsLoaded({ forceRefresh = false } = {}) {
    if (storedLessonsLoaded && !forceRefresh) return storedLessons;
    const rt = getLessonRuntime();
    if (!rt?.validateLessonImport) return { ...storedLessons, loaded: false };
    storedLessonsLoaded = true;
    const fresh = readStoredLessons(getStorage, storageOpts());
    storedLessons = { ...fresh, loaded: true };
    return storedLessons;
  }

  function getStoredLessons() {
    return ensureStoredLessonsLoaded();
  }

  function getEffectiveBaseCandidate(baseId) {
    ensureStoredLessonsLoaded();
    const overrideCandidate = storedLessons.candidatesById.get(baseId);
    if (overrideCandidate) {
      return { candidate: overrideCandidate, sourceKind: 'override' };
    }
    const base = getLessonLibrary().find((r) => r.id === baseId)?.candidate ?? null;
    return base ? { candidate: base, sourceKind: 'reference' } : null;
  }

  function clearCameraPoseStatus() {
    cameraPoseCopySerial++;
    const status = byId('camera-pose-status');
    if (!status) return;
    status.replaceChildren();
    status.hidden = true;
  }

  // Note: #viewer-console stays inside <dialog id="viewer-controls-dialog"> permanently.
  function atlasExploreNodeDescriptors() {
    return [
      { name: 'stage', element: document.querySelector('.stage-shell'), mount: byId('atlas-mount') },
      { name: 'fidelity', element: byId('fidelity-panel'), mount: byId('atlas-mount') },
      { name: 'footer', element: document.querySelector('.site-footer'), mount: byId('atlas-project-links') },
    ];
  }

  function invalidateAssistantView() {
    assistantViewRevision += 1;
    getAssistantPanel()?.clearUndo?.();
  }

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

  function getLocalAssetUrls() {
    const { lessonSourceKind } = presenter.getState();
    if (lessonSourceKind === 'reference' || !activeLessonKey || activeLocalAssetKey !== activeLessonKey) {
      return null;
    }
    return activeLocalAssetUrls;
  }

  function restoreLocalAssetsOnPageShow(refreshRenderedDeclaredAssets) {
    const localKey = activeLocalAssetKey
      ?? (workspace.lesson.sourceKind !== 'reference' ? workspace.lesson.key : null);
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

  function availableSessionKeys() {
    return [...localCandidatesByKey.keys()];
  }

  function customIds() {
    ensureStoredLessonsLoaded();
    return storedLessons.records.filter((r) => r.kind === 'custom').map((r) => r.id);
  }

  function workspaceLocationIntent() {
    const lessonLibrary = getLessonLibrary();
    ensureStoredLessonsLoaded();
    const intent = parseWorkspaceLocation({
      search: location.search,
      historyState: history.state,
      checkedIds: lessonLibrary.map(({ id }) => id),
      customIds: customIds(),
      availableSessionKeys: availableSessionKeys(),
    });
    if (intent.mode === 'lesson' && intent.sourceKind === 'reference') {
      const eff = getEffectiveBaseCandidate(intent.checkedLessonId);
      if (eff?.candidate?.summary?.externalHosts?.length && workspace.lesson.key !== `checked:${intent.checkedLessonId}`) {
        return { mode: 'atlas', recovery: 'image-consent' };
      }
    } else if (intent.mode === 'lesson' && intent.sourceKind === 'custom') {
      const customCandidate = storedLessons.candidatesById.get(intent.customLessonId);
      if (customCandidate?.summary?.externalHosts?.length && workspace.lesson.key !== `custom:${intent.customLessonId}`) {
        return { mode: 'atlas', recovery: 'image-consent' };
      }
    }
    return intent;
  }

  function workspaceRecoveryMessage(recovery) {
    if (recovery === 'image-consent') return 'This lesson uses external images. Open Lessons to review image hosts before starting it.';
    if (recovery === 'session-unavailable') return 'The unsaved session lesson was not retained. Returned to Atlas.';
    return 'That lesson is unavailable. Returned to Atlas.';
  }

  function writeWorkspaceHistory(mode, {
    checkedLessonId,
    customLessonId,
    sessionKey,
    replace = false,
    force = false,
  } = {}) {
    if (restoringHistory && !force) return;
    const state = createHistoryIntent({
      mode,
      checkedLessonId,
      customLessonId,
      sessionKey,
      serial: ++historySerial,
    });
    const resolvedUrlLessonId = mode === 'lesson'
      ? (checkedLessonId ?? customLessonId ?? (sessionKey ? 'local' : undefined))
      : undefined;
    const url = workspaceUrl({
      currentUrl: location.href,
      lessonId: resolvedUrlLessonId,
    });
    history[replace ? 'replaceState' : 'pushState'](state, '', url);
  }

  function writeCurrentLessonHistory({ replace = false } = {}) {
    if (activeLessonKey?.startsWith('checked:')) {
      writeWorkspaceHistory('lesson', { checkedLessonId: activeLessonKey.slice('checked:'.length), replace });
    } else if (activeLessonKey?.startsWith('custom:')) {
      writeWorkspaceHistory('lesson', { customLessonId: activeLessonKey.slice('custom:'.length), replace });
    } else {
      writeWorkspaceHistory('lesson', { sessionKey: activeLessonKey, replace });
    }
  }

  function syncUnlockButtons() {
    const inLesson = workspace.mode === 'lesson';
    const available = !isUnavailable();
    const unlocked = Boolean(lessonSceneExplore?.active);
    const unlockBtn = byId('scene-unlock-trigger');
    if (unlockBtn) {
      unlockBtn.hidden = !inLesson || !available;
      unlockBtn.setAttribute('aria-pressed', String(unlocked));
      const label = unlocked ? 'Reset scene view and lock 3D controls' : 'Unlock 3D controls for this scene';
      unlockBtn.setAttribute('aria-label', label);
      unlockBtn.title = unlocked ? 'Reset scene view' : 'Unlock 3D';
    }
    const lessonControlsBtn = byId('lesson-viewer-controls-trigger');
    if (lessonControlsBtn) {
      lessonControlsBtn.hidden = !inLesson || !available || !unlocked;
    }
  }

  function syncLessonEditModeUi() {
    const inLesson = workspace.mode === 'lesson' && Boolean(workspace.lesson?.candidate);
    const editing = inLesson && Boolean(workspace.lessonEditMode);
    app.dataset.lessonEditMode = String(editing);
    const bar = byId('lesson-edit-bar');
    if (bar) bar.hidden = !inLesson;
    const badge = byId('lesson-edit-badge');
    if (badge) badge.hidden = !editing;
    const actions = byId('lesson-edit-actions');
    if (actions) actions.hidden = !editing;
    const toggle = byId('lesson-edit-toggle');
    if (toggle) {
      toggle.setAttribute('aria-pressed', String(editing));
      toggle.textContent = editing ? 'Done' : 'Edit';
      toggle.setAttribute('aria-label', editing ? 'Exit lesson edit mode' : 'Enter lesson edit mode');
    }
    if (!editing) {
      const composer = byId('lesson-inline-composer');
      if (composer) composer.hidden = true;
      for (const btn of document.querySelectorAll?.('.scene-edit-footer [data-slide-action]') ?? []) {
        btn.setAttribute?.('aria-expanded', 'false');
      }
    }
  }

  function setLessonEditMode(enabled) {
    workspace.lessonEditMode = Boolean(enabled);
    syncLessonEditModeUi();
    onLessonEditModeChange?.(workspace.lessonEditMode);
    getAssistantPanel()?.syncAvailability?.();
    return workspace.lessonEditMode;
  }

  function setExploreAvailability(available) {
    const inLesson = workspace.mode === 'lesson';
    const hasLesson = Boolean(workspace.lesson?.candidate);
    const savedViewsAvailable = available && !inLesson && exploreState?.kind === 'global';
    getSavedViews().syncAvailability(savedViewsAvailable);

    const atlasBtn = byId('mode-atlas-btn');
    const lessonBtn = byId('mode-lesson-btn');
    const lessonPill = byId('active-lesson-pill');
    const lessonActionsBtn = byId('lesson-actions-trigger');
    const atlasDock = byId('atlas-icon-dock');
    const lessonStageHeader = byId('lesson-stage-header');

    if (atlasBtn) atlasBtn.setAttribute('aria-pressed', String(!inLesson));
    if (lessonPill) lessonPill.hidden = !hasLesson;
    if (hasLesson) {
      const lessonTitle = workspace.lesson.candidate.lesson?.title ?? 'Lesson';
      const statusLabel = workspace.lesson.candidate.presentation?.statusLabel ?? '';
      const brandTitle = byId('lesson-brand-title');
      if (brandTitle) brandTitle.textContent = lessonTitle;
      const lessonStatus = byId('lesson-status');
      if (lessonStatus) {
        lessonStatus.textContent = statusLabel;
        lessonStatus.hidden = !statusLabel;
      }
      if (lessonBtn) {
        lessonBtn.setAttribute('aria-label', `Lesson: ${lessonTitle}${statusLabel ? ', Draft' : ''}`);
        lessonBtn.title = lessonTitle;
      }
    }
    if (lessonBtn) lessonBtn.setAttribute('aria-pressed', String(inLesson));
    if (lessonActionsBtn) lessonActionsBtn.hidden = !hasLesson;
    if (atlasDock) atlasDock.hidden = inLesson;
    if (lessonStageHeader) lessonStageHeader.hidden = !inLesson;

    const lessonsBtn = byId('lessons-trigger');
    if (lessonsBtn) lessonsBtn.hidden = false;

    app.dataset.lessonSession = String(hasLesson);
    app.dataset.workspaceMode = workspace.mode ?? 'atlas';
    app.dataset.sceneUnlocked = String(Boolean(lessonSceneExplore?.active));
    syncUnlockButtons();
    syncLessonEditModeUi();
    getAssistantPanel()?.syncAvailability?.();
  }

  function setAtlasStorageNotice(status) {
    const note = byId('atlas-storage-note');
    if (!note) return;
    note.textContent = status === 'unavailable' || status === 'invalid'
      ? 'This browser cannot save Atlas settings. You can keep exploring; changes may be lost on reload.'
      : status === 'discarded'
        ? 'Saved Atlas settings could not be restored. Defaults are in use; new edits will replace them.'
        : 'Atlas settings save in this browser only.';
  }

  function getTrustedAtlasSnapshot(baseSnapshot = exploreState?.snapshot ?? null) {
    return captureTrustedAtlasSnapshot({
      unsynchronizedTrustedSnapshot,
      baseSnapshot,
      rendererAdapter: isUnavailable() ? null : getAdapter(),
      catalog: getCatalog(),
    });
  }

  function syncRecoveryAvailability({ preservePendingDeletion = false } = {}) {
    const savedViewsAvailable = !isUnavailable() && workspace.mode !== 'lesson' && exploreState?.kind === 'global';
    getSavedViews().syncAvailability(savedViewsAvailable, { preservePendingDeletion });
    getAssistantPanel()?.syncAvailability?.();
  }

  function scheduleAtlasSave() {
    if (workspace.mode !== 'atlas' || exploreState?.kind !== 'global' || exploreState.phase !== 'active' || isUnavailable()) return;
    atlasSavePending = true;
    clearTimeout(atlasSaveTimer);
    atlasSaveTimer = setTimeout(flushAtlasSave, 250);
  }

  function flushAtlasSave() {
    clearTimeout(atlasSaveTimer);
    atlasSaveTimer = 0;
    if (!atlasSavePending) return;
    atlasSavePending = false;
    if (workspace.mode !== 'atlas' || exploreState?.kind !== 'global' || (!getAdapter() && !isUnavailable())) return;
    try {
      const snapshot = getTrustedAtlasSnapshot(exploreState.snapshot);
      workspace.atlas.persistentSnapshot = snapshot;
      workspace.atlas.activeSnapshot = snapshot;
      exploreState.snapshot = snapshot;
      const status = writeAtlasState(getStorage, snapshot, getCatalog());
      lastAtlasSaveStatus = status;
      setAtlasStorageNotice(status);
    } catch {
      lastAtlasSaveStatus = 'invalid';
      setAtlasStorageNotice('invalid');
    }
  }

  function isAtlasEditable() {
    return workspace.mode === 'atlas'
      && exploreState?.phase === 'active'
      && !isUnavailable()
      && Boolean(getAdapter());
  }

  function canUseSavedViews() {
    return isAtlasEditable() && exploreState.kind === 'global';
  }

  function commitAtlasView({
    source = 'manual',
    snapshot: nextSnapshot,
    computeSnapshot = null,
    kind = exploreState?.kind,
    includedFidelityIds = exploreState?.includedFidelityIds ?? [],
    visualOverlays = undefined,
    persistPersistent = true,
    fitToStage = undefined,
    resizeToStage = false,
    resetAnatomy = false,
    beforeApply = null,
    saveMode = 'none',
    invalidateAssistant = true,
    preservePendingDeletion = false,
    syncRecovery = true,
    announcement = null,
    recoveryErrorFormat = 'snapshot',
  }) {
    const rendererAdapter = getAdapter();
    const catalog = getCatalog();
    const panels = getPanels();
    const isAssistant = source === 'assistant';
    const prevKind = exploreState?.kind;
    const prevCanonical = exploreState?.snapshot ?? null;
    const prevFidelityIds = exploreState?.includedFidelityIds ?? [];
    const prevOverlays = exploreState?.visualOverlays ?? EMPTY_VISUAL_OVERLAYS;
    const effectiveOverlays = visualOverlays !== undefined ? visualOverlays : prevOverlays;
    const prevAtlasKind = workspace.atlas.kind;
    const prevAtlasActive = workspace.atlas.activeSnapshot;
    const prevAtlasPersistent = workspace.atlas.persistentSnapshot;

    let livePrev = unsynchronizedTrustedSnapshot ?? prevCanonical;
    let renderedCamera = null;
    let resolvedSnapshot = nextSnapshot;
    let committed = false;
    let hadUnsynchronizedGuard = false;

    if (isAssistant) suppressCameraSaveDepth += 1;
    try {
      if (computeSnapshot) {
        renderedCamera = unsynchronizedTrustedSnapshot
          ? unsynchronizedTrustedSnapshot.camera
          : rendererAdapter.captureRenderedCamera();
        if (!unsynchronizedTrustedSnapshot && livePrev) {
          try {
            livePrev = captureAtlasSnapshot(livePrev, renderedCamera, catalog);
          } catch {
            // Keep canonical snapshot if live camera cannot be encoded into bounds.
          }
        }
      } else if (!unsynchronizedTrustedSnapshot && livePrev && rendererAdapter && !isUnavailable()) {
        try {
          livePrev = captureAtlasSnapshot(livePrev, rendererAdapter.captureRenderedCamera(), catalog);
        } catch {
          // Keep exploreState.snapshot when live camera capture is unavailable.
        }
      }

      resolvedSnapshot = computeSnapshot
        ? computeSnapshot({ prevCanonical, renderedCamera, catalog })
        : nextSnapshot;

      if (resetAnatomy) {
        panels.resetAnatomyInspector();
      }
      beforeApply?.(resolvedSnapshot);

      if (rendererAdapter) {
        if (resizeToStage) rendererAdapter.resizeToStage();
        rendererAdapter.apply(resolvedSnapshot);
        if (visualOverlays !== undefined) {
          rendererAdapter.setVisualOverlays?.(visualOverlays);
        }
        if (fitToStage !== undefined) {
          if (fitToStage === null) {
            rendererAdapter.beginExploreCamera(resolvedSnapshot.camera);
          } else {
            rendererAdapter.beginExploreCamera(resolvedSnapshot.camera, { fitToStage });
          }
        }
        rendererAdapter.syncExplorePanel(createExplorePanelModel(resolvedSnapshot, catalog));
      }
      panels.renderExploreFidelity(resolvedSnapshot, includedFidelityIds, { visualOverlays: effectiveOverlays });

      hadUnsynchronizedGuard = unsynchronizedTrustedSnapshot !== null;
      exploreState.kind = kind;
      exploreState.snapshot = resolvedSnapshot;
      exploreState.includedFidelityIds = includedFidelityIds;
      exploreState.visualOverlays = effectiveOverlays;
      workspace.atlas.kind = kind;
      workspace.atlas.activeSnapshot = resolvedSnapshot;
      if (kind === 'global' && persistPersistent) {
        workspace.atlas.persistentSnapshot = resolvedSnapshot;
      }
      unsynchronizedTrustedSnapshot = null;
      committed = true;
    } catch (error) {
      if (isAssistant) {
        console.error(
          recoveryErrorFormat === 'batch' ? 'Assistant command batch failed:' : 'Assistant snapshot restore failed:',
          error,
        );
        let recoveryFailed = false;
        if (livePrev && rendererAdapter) {
          try {
            rendererAdapter.apply(livePrev);
            if (visualOverlays !== undefined) {
              rendererAdapter.setVisualOverlays?.(prevOverlays);
            }
            if (fitToStage !== undefined) {
              rendererAdapter.beginExploreCamera(livePrev.camera, { fitToStage: false });
            }
            rendererAdapter.syncExplorePanel(createExplorePanelModel(livePrev, catalog));
            panels.renderExploreFidelity(livePrev, prevFidelityIds, { visualOverlays: prevOverlays });
          } catch {
            recoveryFailed = true;
          }
        } else if (recoveryErrorFormat === 'batch') {
          recoveryFailed = true;
        }
        if (recoveryFailed && livePrev) {
          unsynchronizedTrustedSnapshot = unsynchronizedTrustedSnapshot ?? livePrev;
          try {
            syncRecoveryAvailability();
          } catch (notifyError) {
            console.error('Failed to sync recovery availability after assistant rollback failure:', notifyError);
          }
          if (recoveryErrorFormat === 'batch') {
            return {
              applied: false,
              code: 'ASSISTANT_APPLY_RECOVERY_FAILED',
              message: 'The viewer failed while applying the command batch and could not confirm complete rollback.',
            };
          }
          return { ok: false, recoveryFailed: true };
        }
        if (livePrev && rendererAdapter) {
          unsynchronizedTrustedSnapshot = null;
        }
        try {
          syncRecoveryAvailability();
        } catch (notifyError) {
          console.error('Failed to sync recovery availability after assistant rollback:', notifyError);
        }
        return false;
      }
      if (exploreState) {
        exploreState.kind = prevKind;
        exploreState.snapshot = prevCanonical;
        exploreState.includedFidelityIds = prevFidelityIds;
        exploreState.visualOverlays = prevOverlays;
      }
      workspace.atlas.kind = prevAtlasKind;
      workspace.atlas.activeSnapshot = prevAtlasActive;
      workspace.atlas.persistentSnapshot = prevAtlasPersistent;
      failExplore(error, { trustedSnapshot: unsynchronizedTrustedSnapshot ?? livePrev });
      return false;
    } finally {
      if (isAssistant && !committed) suppressCameraSaveDepth = Math.max(0, suppressCameraSaveDepth - 1);
    }

    try {
      if (saveMode === 'schedule' || saveMode === 'flush') {
        scheduleAtlasSave();
        if (saveMode === 'flush') flushAtlasSave();
      }
      if (invalidateAssistant && !isAssistant) {
        invalidateAssistantView();
      }
      if (syncRecovery) {
        if (isAssistant || saveMode === 'flush' || hadUnsynchronizedGuard || source === 'reduced-motion') {
          syncRecoveryAvailability({ preservePendingDeletion });
        }
      }
      if (announcement !== null) {
        byId('announcer').textContent = announcement;
      }
    } catch (notifyError) {
      console.error('Post-commit Atlas notification failed:', notifyError);
    } finally {
      if (isAssistant) suppressCameraSaveDepth = Math.max(0, suppressCameraSaveDepth - 1);
    }
    return true;
  }

  function resetGlobalAtlas() {
    if (!canUseSavedViews()) return false;
    invalidateAssistantView();
    if (applyGlobalAtlasSnapshot(createAtlasExploreSnapshot(getCatalog()), true, 'Atlas reset to defaults.')) {
      getAdapter()?.clearOptionalRegionCache?.();
      return true;
    }
    return false;
  }

  function applyGlobalAtlasSnapshot(snapshot, fitToStage, announcement, { source = 'manual' } = {}) {
    return commitAtlasView({
      source,
      snapshot,
      kind: 'global',
      includedFidelityIds: [],
      visualOverlays: EMPTY_VISUAL_OVERLAYS,
      fitToStage,
      resetAnatomy: true,
      saveMode: 'flush',
      invalidateAssistant: source !== 'assistant',
      syncRecovery: true,
      announcement,
      recoveryErrorFormat: 'snapshot',
    });
  }

  function applyLessonSceneCommandBatch(commands) {
    if (!lessonSceneExplore?.active || workspace.mode !== 'lesson') return false;
    const rendererAdapter = getAdapter();
    const { lesson } = presenter.getState();
    if (!rendererAdapter || !lesson) return false;
    try {
      const runtimeCatalog = createLessonRuntimeCatalog(getCatalog(), lesson);
      const renderedCamera = rendererAdapter.captureRenderedCamera();
      const next = applyExploreCommands(lessonSceneExplore.snapshot, commands, renderedCamera, runtimeCatalog);
      rendererAdapter.apply(next);
      rendererAdapter.syncExplorePanel(createExplorePanelModel(next, runtimeCatalog));
      lessonSceneExplore.snapshot = next;
      return true;
    } catch (error) {
      console.error('Lesson scene 3D command failed:', error);
      return false;
    }
  }

  function applyExploreCommandBatch(commands, { source = 'manual' } = {}) {
    if (workspace.mode === 'lesson' && lessonSceneExplore?.active) {
      return applyLessonSceneCommandBatch(commands);
    }
    if (!exploreState || exploreState.phase !== 'active') return false;
    return commitAtlasView({
      source,
      computeSnapshot: ({ prevCanonical, renderedCamera, catalog }) => applyExploreCommands(
        prevCanonical,
        commands,
        renderedCamera,
        catalog,
      ),
      kind: exploreState.kind,
      includedFidelityIds: exploreState.includedFidelityIds,
      saveMode: 'schedule',
      invalidateAssistant: source !== 'assistant',
      preservePendingDeletion: true,
      syncRecovery: true,
      recoveryErrorFormat: 'batch',
    });
  }

  function handleCameraChange() {
    if (suppressCameraSaveDepth === 0 && !unsynchronizedTrustedSnapshot && !isUnavailable()) {
      scheduleAtlasSave();
    }
  }

  function handleUserCameraEdit() {
    const rendererAdapter = getAdapter();
    if (unsynchronizedTrustedSnapshot) {
      if (workspace.mode !== 'atlas' || exploreState?.phase !== 'active' || !rendererAdapter) {
        syncRecoveryAvailability();
        return;
      }
      const outcome = reconcileUnsynchronizedCameraEdit({
        unsynchronizedTrustedSnapshot,
        rendererAdapter,
        catalog: getCatalog(),
        includedFidelityIds: exploreState.includedFidelityIds ?? [],
        createExplorePanelModel,
        renderExploreFidelity: (snap, fidIds) => getPanels().renderExploreFidelity(
          snap,
          fidIds,
          { visualOverlays: exploreState.visualOverlays ?? EMPTY_VISUAL_OVERLAYS },
        ),
        onSuppressStart: () => { suppressCameraSaveDepth += 1; },
        onSuppressEnd: () => { suppressCameraSaveDepth = Math.max(0, suppressCameraSaveDepth - 1); },
      });
      if (!outcome.reconciled || !outcome.snapshot) {
        if (outcome.error) console.error('Failed to reconcile camera edit after uncertain recovery:', outcome.error);
        syncRecoveryAvailability();
        return;
      }
      exploreState.snapshot = outcome.snapshot;
      workspace.atlas.activeSnapshot = outcome.snapshot;
      if (exploreState.kind === 'global') workspace.atlas.persistentSnapshot = outcome.snapshot;
      unsynchronizedTrustedSnapshot = null;
      invalidateAssistantView();
      syncRecoveryAvailability();
      scheduleAtlasSave();
      return;
    }
    if ((workspace.mode === 'atlas' && exploreState?.phase === 'active') || workspace.mode === 'lesson') {
      invalidateAssistantView();
    }
  }

  function prepareExploreChrome() {
    const rendererUnavailable = isUnavailable();
    const rendererFallbackMessage = getFallbackMessage();
    clearCameraPoseStatus();
    const storageControls = byId('atlas-storage-controls');
    if (storageControls) storageControls.hidden = false;
    const controlsContext = byId('viewer-controls-context');
    if (controlsContext) controlsContext.textContent = 'Atlas';
    byId('scene-skip').hidden = true;
    byId('visual-selector').hidden = true;
    presenter.clearTransientHighlights();
    getAdapter()?.setVisualOverlays?.(EMPTY_VISUAL_OVERLAYS);
    presenter.renderCascadeBar(null);
    byId('stage-caption').hidden = true;
    byId('stage-legend').hidden = true;
    byId('viewer-controls-fieldset').disabled = rendererUnavailable;
    byId('viewer-policy-note').textContent = 'Drag to orbit · wheel or pinch to zoom · right-drag or two fingers to pan.';
    if (rendererUnavailable) {
      byId('fallback-message').textContent = resolveAtlasFallbackMessage(rendererFallbackMessage);
    }
    getVisuals().show('atlas', 'dominant');
  }

  function prepareInitialAtlasWorkspace() {
    const snapshot = workspace.atlas.persistentSnapshot ?? createAtlasExploreSnapshot(getCatalog());
    exploreState = {
      phase: 'opening',
      kind: 'global',
      origin: 'home',
      includedFidelityIds: [],
      visualOverlays: EMPTY_VISUAL_OVERLAYS,
      snapshot,
      visualSelectorWasHidden: byId('visual-selector').hidden,
      homes: atlasExploreNodeDescriptors().map(({ element, name, mount }) => moveExploreNode(element, name, mount)),
    };
    workspace.mode = 'atlas';
    workspace.atlas.kind = 'global';
    workspace.atlas.activeSnapshot = snapshot;
    workspace.atlas.persistentSnapshot = snapshot;
    pageScroll.hidden = true;
    pageScroll.inert = true;
    byId('atlas-workspace').hidden = false;
    prepareExploreChrome();
    getPanels().renderExploreFidelity(snapshot, [], { visualOverlays: EMPTY_VISUAL_OVERLAYS });
    presenter.renderAtlasIdentity();
    setModelStatus('Loading 3D anatomy…');
    setExploreAvailability(false);
  }

  function activateInitialAtlasRenderer() {
    const state = exploreState;
    if (!state || state.origin !== 'home') throw new Error('initial Atlas workspace is unavailable');
    const rendererAdapter = getAdapter();
    rendererAdapter.resizeToStage();
    rendererAdapter.apply(state.snapshot);
    rendererAdapter.beginExploreCamera(state.snapshot.camera, { fitToStage: !restoredAtlasState });
    rendererAdapter.setExploreCommandHandler(applyExploreCommandBatch);
    rendererAdapter.syncExplorePanel(createExplorePanelModel(state.snapshot, getCatalog()));
    state.phase = 'active';
    workspace.phase = 'atlas';
    setModelStatus();
    setTopbarStatus();
    app.dataset.state = 'ready';
    setExploreAvailability(true);
    byId('announcer').textContent = pendingWorkspaceNotice || 'Atlas workspace ready.';
    pendingWorkspaceNotice = '';
  }

  // ---- Inline Unlock 3D in Lesson mode -------------------------------------
  function unlockLessonScene() {
    if (workspace.mode !== 'lesson' || lessonSceneExplore?.active || isUnavailable()) return false;
    const rendererAdapter = getAdapter();
    const { lesson, navigation, activeCueId, activeStepId } = presenter.getState();
    if (!rendererAdapter || !lesson || !navigation) return false;
    const scene = presenter.activeScene(navigation.activeIndex);
    const target = presenter.activeCueTarget(scene, activeCueId, activeStepId);
    const runtimeCatalog = createLessonRuntimeCatalog(getCatalog(), lesson);
    const snapshot = createSceneExploreSnapshot(
      rendererAdapter.capture() ?? target.snapshot,
      rendererAdapter.captureRenderedCamera() ?? target.snapshot.camera,
      runtimeCatalog,
    );
    lessonSceneExplore = {
      active: true,
      snapshot,
      activeIndex: navigation.activeIndex,
      activeCueId,
      activeStepId,
    };
    const storageControls = byId('atlas-storage-controls');
    if (storageControls) storageControls.hidden = true;
    const controlsContext = byId('viewer-controls-context');
    if (controlsContext) controlsContext.textContent = 'Scene 3D (temporary)';
    byId('viewer-controls-fieldset').disabled = false;
    byId('viewer-policy-note').textContent = 'Temporary scene controls. Changes do not alter Atlas Home or save to the lesson.';
    try {
      rendererAdapter.apply(snapshot);
      rendererAdapter.beginExploreCamera(snapshot.camera, { fitToStage: false });
      rendererAdapter.setExploreCommandHandler(applyLessonSceneCommandBatch);
      rendererAdapter.syncExplorePanel(createExplorePanelModel(snapshot, runtimeCatalog));
    } catch (error) {
      lessonSceneExplore = null;
      if (storageControls) storageControls.hidden = false;
      byId('viewer-controls-fieldset').disabled = workspace.mode !== 'atlas' || isUnavailable();
      syncUnlockButtons();
      app.dataset.sceneUnlocked = 'false';
      console.error('Explore mode failed:', error);
      showRendererFallback('The 3D scene controls could not be unlocked. The lesson and Model & sources remain accessible.');
      return false;
    }
    setExploreAvailability(true);
    byId('announcer').textContent = '3D controls unlocked for this scene.';
    return true;
  }

  function syncUnlockedSceneReducedMotion() {
    if (!lessonSceneExplore?.active || workspace.mode !== 'lesson') return null;
    applyLessonSceneCommandBatch([]);
    return lessonSceneExplore?.snapshot ?? null;
  }

  function resetLessonSceneUnlock({ reapply = false } = {}) {
    if (!lessonSceneExplore?.active) return false;
    lessonSceneExplore = null;
    getPanels().closeViewerControls?.({ restoreFocus: false });
    const rendererAdapter = getAdapter();
    if (rendererAdapter) {
      rendererAdapter.setExploreCommandHandler(null);
      rendererAdapter.endExplore();
    }
    const storageControls = byId('atlas-storage-controls');
    if (storageControls) storageControls.hidden = false;
    const fieldset = byId('viewer-controls-fieldset');
    if (fieldset) fieldset.disabled = workspace.mode !== 'atlas' || isUnavailable();
    syncUnlockButtons();
    app.dataset.sceneUnlocked = 'false';

    if (reapply && workspace.mode === 'lesson') {
      const { navigation, activeCueId, activeStepId } = presenter.getState();
      if (navigation) {
        const scene = presenter.activeScene(navigation.activeIndex);
        const target = presenter.activeCueTarget(scene, activeCueId, activeStepId);
        presenter.updateActivePresentation(navigation.activeIndex, 'unlock-reset', {
          cueId: activeCueId,
          stepId: activeStepId,
          snapshot: target.snapshot,
          suppressAssistantInvalidation: true,
        });
        presenter.getController()?.activate?.(navigation.activeIndex, {
          cueId: activeCueId,
          stepId: activeStepId,
          reason: 'unlock-reset',
          force: true,
        });
        const { lesson } = presenter.getState();
        if (rendererAdapter && lesson) {
          rendererAdapter.syncExplorePanel(
            createExplorePanelModel(target.snapshot, createLessonRuntimeCatalog(getCatalog(), lesson)),
          );
        }
        byId('announcer').textContent = 'Scene reset to authored 3D view.';
      }
    }
    return true;
  }

  function toggleLessonSceneUnlock() {
    if (lessonSceneExplore?.active) return resetLessonSceneUnlock({ reapply: true });
    return unlockLessonScene();
  }

  function failExplore(error, { trustedSnapshot = null } = {}) {
    console.error('Atlas view update failed:', error);
    const preservedTrusted = unsynchronizedTrustedSnapshot ?? trustedSnapshot ?? null;
    if (exploreState?.kind === 'global' && preservedTrusted) {
      exploreState.snapshot = preservedTrusted;
      workspace.atlas.activeSnapshot = preservedTrusted;
      workspace.atlas.persistentSnapshot = preservedTrusted;
    }
    unsynchronizedTrustedSnapshot = null;
    showRendererFallback('The 3D Atlas could not display the requested state. Atlas sources and lessons remain accessible.');
  }

  function showPersistentAtlasState() {
    if (workspace.mode !== 'atlas' || !exploreState) return;
    const catalog = getCatalog();
    const fitToStage = !workspace.atlas.persistentSnapshot;
    const snapshot = workspace.atlas.persistentSnapshot ?? createAtlasExploreSnapshot(catalog);
    const ok = commitAtlasView({
      source: 'session',
      snapshot,
      kind: 'global',
      includedFidelityIds: [],
      visualOverlays: EMPTY_VISUAL_OVERLAYS,
      persistPersistent: false,
      fitToStage,
      resizeToStage: true,
      beforeApply: prepareExploreChrome,
      saveMode: 'none',
      invalidateAssistant: true,
      syncRecovery: false,
    });
    if (!ok) return;
    presenter.renderAtlasIdentity();
    setExploreAvailability(!isUnavailable());
  }

  // ---- 2-mode transitions: Atlas <-> Lesson & [×] Close-to-Base -----------
  function switchToAtlas(trigger = null, { historyAction = 'push', invalidateAssistant = true } = {}) {
    if (workspace.mode === 'atlas') {
      const focusEl = isUnavailable() ? byId('stage-fallback') : byId('atlas-heading');
      focusEl?.focus({ preventScroll: true });
      return;
    }
    if (workspace.phase === 'switching') return;
    const wasUnlocked = Boolean(lessonSceneExplore?.active);
    resetLessonSceneUnlock({ reapply: false });
    getPanels().closeViewerControls?.({ restoreFocus: false });
    getPanels().resetAnatomyInspector();
    if (!byId('fidelity-panel').hidden) getPanels().closeFidelity({ restoreFocus: false });
    getLightbox().close({ restoreFocus: false });
    presenter.cancelCueScrollSettlement();
    presenter.cancelSceneFocusSettlement();
    presenter.cancelScrollFrame();

    const { lesson, lessonSourceKind } = presenter.getState();
    if (lesson && workspace.lesson?.candidate) {
      try {
        workspace.lesson = {
          key: activeLessonKey,
          sourceKind: lessonSourceKind,
          candidate: workspace.lesson.candidate,
          token: captureCurrentLessonToken({ useAuthoredTarget: wasUnlocked }),
        };
      } catch (err) {
        console.error('Could not capture lesson resume token:', err);
      }
    }

    const catalog = getCatalog();
    const snapshot = workspace.atlas.persistentSnapshot ?? createAtlasExploreSnapshot(catalog);
    const rendererAdapter = getAdapter();
    const rendererUnavailable = isUnavailable();
    workspace.phase = 'switching';
    workspace.epoch += 1;

    try {
      const homes = atlasExploreNodeDescriptors().map(({ element, name, mount }) => moveExploreNode(element, name, mount));
      exploreState = {
        phase: 'active',
        kind: 'global',
        origin: 'home',
        includedFidelityIds: [],
        visualOverlays: EMPTY_VISUAL_OVERLAYS,
        snapshot,
        visualSelectorWasHidden: byId('visual-selector').hidden,
        homes,
      };
      pageScroll.hidden = true;
      pageScroll.inert = true;
      byId('atlas-workspace').hidden = false;
      prepareExploreChrome();
      if (rendererAdapter) {
        rendererAdapter.resizeToStage();
        rendererAdapter.apply(snapshot);
        rendererAdapter.setVisualOverlays?.(EMPTY_VISUAL_OVERLAYS);
        rendererAdapter.beginExploreCamera(snapshot.camera, { fitToStage: !workspace.atlas.persistentSnapshot });
        rendererAdapter.setExploreCommandHandler(applyExploreCommandBatch);
        rendererAdapter.syncExplorePanel(createExplorePanelModel(snapshot, catalog));
      }
      getPanels().renderExploreFidelity(snapshot, [], { visualOverlays: EMPTY_VISUAL_OVERLAYS });
      workspace.mode = 'atlas';
      workspace.phase = rendererUnavailable ? 'fallback' : 'atlas';
      workspace.atlas.kind = 'global';
      workspace.atlas.activeSnapshot = snapshot;
      unsynchronizedTrustedSnapshot = null;
      presenter.renderAtlasIdentity();
      if (invalidateAssistant) invalidateAssistantView();
      setTopbarStatus('');
      setExploreAvailability(!rendererUnavailable);
      rendererAdapter?.resizeToStage?.();
      if (historyAction !== 'none') {
        writeWorkspaceHistory('atlas', { replace: historyAction === 'replace' });
      }
      if (trigger) byId('mode-atlas-btn')?.focus({ preventScroll: true });
      byId('announcer').textContent = workspace.lesson?.candidate
        ? (isAiDraftLesson(workspace.lesson.candidate)
            ? 'Switched to Atlas. Draft lesson remains ready to resume.'
            : `Switched to Atlas. ${workspace.lesson.candidate.lesson.title} remains ready to resume.`)
        : 'Atlas workspace ready.';
    } catch (error) {
      failExplore(error);
    }
  }

  function switchToActiveLesson({ historyAction = 'push' } = {}) {
    if (workspace.mode === 'lesson') return;
    const session = workspace.lesson;
    if (!session?.candidate) return;
    openLessonCandidate(session.candidate, {
      key: session.key,
      sourceKind: session.sourceKind,
      resumeToken: session.token ?? null,
      historyAction,
      focus: true,
    });
  }

  function closeActiveLesson({ force = false, historyAction = 'replace', closeDialogs = true } = {}) {
    if (workspace.phase === 'switching') return false;
    if (!workspace.lesson?.candidate && workspace.mode === 'atlas') return false;
    if (workspace.lesson?.sourceKind === 'local' && !force) {
      getDialogs().openUnsavedExitDialog?.();
      return false;
    }
    resetLessonSceneUnlock({ reapply: false });
    getPanels().closeViewerControls?.({ restoreFocus: false });
    if (closeDialogs) getDialogs().closeAll();
    const closingKey = workspace.lesson?.key ?? null;
    if (workspace.mode === 'lesson') {
      switchToAtlas(null, { historyAction: 'none' });
    }
    if (closingKey && localCandidatesByKey.has(closingKey)) {
      localCandidatesByKey.delete(closingKey);
    }
    if (closingKey && localAssetFilesByKey.has(closingKey)) {
      localAssetFilesByKey.delete(closingKey);
    }
    if (activeLocalAssetKey === closingKey) {
      revokeLocalAssetUrls();
      activeLocalAssetKey = null;
    }
    activeLessonKey = null;
    workspace.lessonEditMode = false;
    workspace.lesson = { key: null, sourceKind: null, candidate: null, token: null };
    syncLessonEditModeUi();
    getAssistantPanel()?.resetLessonContext?.();
    getDialogs().renderLessonDrawer?.();
    setTopbarStatus('');
    setExploreAvailability(!isUnavailable());
    if (historyAction !== 'none') {
      writeWorkspaceHistory('atlas', { replace: historyAction === 'replace' });
    }
    byId('announcer').textContent = 'Lesson closed. Returned to Atlas.';
    const focusEl = isUnavailable() ? byId('stage-fallback') : byId('atlas-heading');
    focusEl?.focus({ preventScroll: true });
    return true;
  }

  function restoreAtlasWithoutHistory() {
    if (workspace.mode === 'lesson') switchToAtlas(null, { historyAction: 'none' });
    else showPersistentAtlasState();
  }

  function focusHistoryDestination(id, mode) {
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (workspace.mode === mode) byId(id)?.focus({ preventScroll: true });
    }));
  }

  function restoreHistoryIntent(intent) {
    const lessonLibrary = getLessonLibrary();
    ensureStoredLessonsLoaded();
    restoringHistory = true;
    try {
      invalidateAssistantView();
      getDialogs().closeAll();
      getPanels().closeViewerControls?.({ restoreFocus: false });
      getPanels().resetAnatomyInspector();
      if (!byId('fidelity-panel').hidden) getPanels().closeFidelity({ restoreFocus: false });

      if (intent.mode === 'atlas') {
        restoreAtlasWithoutHistory();
        if (intent.recovery) {
          writeWorkspaceHistory('atlas', { replace: true, force: true });
          byId('announcer').textContent = workspaceRecoveryMessage(intent.recovery);
        }
        focusHistoryDestination('atlas-heading', 'atlas');
        return;
      }

      if (intent.mode === 'lesson') {
        let candidate;
        let key;
        let sourceKind;
        if (intent.sourceKind === 'reference') {
          const eff = getEffectiveBaseCandidate(intent.checkedLessonId);
          candidate = eff?.candidate;
          key = `checked:${intent.checkedLessonId}`;
          sourceKind = eff?.sourceKind ?? 'reference';
        } else if (intent.sourceKind === 'custom') {
          candidate = storedLessons.candidatesById.get(intent.customLessonId);
          key = `custom:${intent.customLessonId}`;
          sourceKind = 'custom';
        } else {
          candidate = localCandidatesByKey.get(intent.sessionKey);
          key = intent.sessionKey;
          sourceKind = 'local';
        }
        if (!candidate) {
          restoreAtlasWithoutHistory();
          writeWorkspaceHistory('atlas', { replace: true, force: true });
          byId('announcer').textContent = 'That lesson is unavailable. Returned to Atlas.';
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
      }
    } finally {
      restoringHistory = false;
    }
  }

  function locationNeedsLessonRuntime() {
    const params = new URLSearchParams(location.search);
    return params.has('lesson')
      || params.has('make-lesson')
      || history.state?.mode === 'lesson';
  }

  function maybeOpenMakeLessonFromUrl() {
    if (makeLessonIntentHandled) return;
    if (workspace.mode !== 'atlas') return;
    if (!new URLSearchParams(location.search).has('make-lesson')) return;
    makeLessonIntentHandled = true;
    void getDialogs().openLessonDrawer({ focusTarget: 'make-lesson' });
  }

  function bindWorkspaceHistory() {
    addEventListener('popstate', async () => {
      const serial = ++popstateSerial;
      if (locationNeedsLessonRuntime() && !getLessonRuntime()) {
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

  function bindExplore() {
    byId('mode-atlas-btn')?.addEventListener('click', (event) => switchToAtlas(event.currentTarget));
    byId('mode-lesson-btn')?.addEventListener('click', () => switchToActiveLesson());
    byId('lesson-close-btn')?.addEventListener('click', () => closeActiveLesson());
    byId('scene-unlock-trigger')?.addEventListener('click', toggleLessonSceneUnlock);
    byId('copy-camera-pose')?.addEventListener('click', async () => {
      const rendererAdapter = getAdapter();
      if (!rendererAdapter || isUnavailable()) return;
      if (workspace.mode !== 'atlas' && !lessonSceneExplore?.active) return;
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
      await copyTextWithFallback(yaml, {
        isStale: () => serial !== cameraPoseCopySerial,
        onCopied: () => {
          status.replaceChildren(document.createTextNode('Camera pose copied as YAML.'));
          status.hidden = false;
        },
        onFallback: () => {
          const pre = document.createElement('pre');
          const code = document.createElement('code');
          code.textContent = yaml;
          pre.append(code);
          status.replaceChildren(
            document.createTextNode('Clipboard unavailable — copy the camera YAML below:'),
            pre,
          );
          status.hidden = false;
        },
      });
    });
  }

  function handleRendererContextLost({ fallbackMessage, onAfterAvailabilityChange = null } = {}) {
    if (!isUnavailable()) flushAtlasSave();
    resetLessonSceneUnlock({ reapply: false });
    const resolved = resolveAtlasFallbackMessage(fallbackMessage);
    setAvailability({ unavailable: true, contextLost: true, fallbackMessage: resolved });
    onAfterAvailabilityChange?.();
    setExploreAvailability(false);
  }

  function showRendererFallback(message) {
    clearCameraPoseStatus();
    resetLessonSceneUnlock({ reapply: false });
    const resolved = resolveAtlasFallbackMessage(message);
    setAvailability({ unavailable: true, fallbackMessage: resolved });
    setExploreAvailability(false);
    const { navigation, lessonSourceKind } = presenter.getState();
    if (workspace.mode === 'lesson' && navigation) presenter.syncSceneTransport(navigation.activeIndex);
    byId('stage').hidden = true;
    byId('stage-fallback').hidden = false;
    byId('fallback-message').textContent = resolved;
    byId('scene-skip').hidden = true;
    byId('scene-skip').disabled = true;
    byId('viewer-controls-fieldset').disabled = true;
    setModelStatus();
    setTopbarStatus(workspace.mode === 'lesson' && lessonSourceKind === 'local' ? 'Not saved' : '');
    workspace.phase = 'fallback';
    app.dataset.state = 'fallback';
  }

  function captureCurrentLessonToken({ useAuthoredTarget = false } = {}) {
    const { lesson, presentation, navigation, activeCueId, activeStepId, lessonSourceKind } = presenter.getState();
    const rendererAdapter = getAdapter();
    const scene = presenter.activeScene(navigation.activeIndex);
    const target = presenter.activeCueTarget(scene, activeCueId, activeStepId);
    const runtimeCatalog = createLessonRuntimeCatalog(getCatalog(), lesson);
    const isolateAuthored = useAuthoredTarget || Boolean(lessonSceneExplore?.active);
    const snapshot = isolateAuthored ? target.snapshot : (rendererAdapter?.capture() ?? target.snapshot);
    const renderedCamera = isolateAuthored
      ? { position: [...target.snapshot.camera.position], target: [...target.snapshot.camera.target] }
      : (rendererAdapter?.captureRenderedCamera() ?? {
          position: snapshot.camera.position,
          target: snapshot.camera.target,
        });
    return createLessonResumeToken({
      lessonKey: activeLessonKey,
      sourceKind: lessonSourceKind,
      activeIndex: navigation.activeIndex,
      activeCueId,
      activeStepId,
      sceneCount: presentation.scenes.length,
      hasEntryScene: Boolean(presentation.entryScene),
      scrollTop: pageScroll.scrollTop,
      selectedVisualId: getVisuals().selectedVisualId,
      snapshot,
      renderedCamera,
      focusTarget: 'mode-atlas-btn',
    }, runtimeCatalog);
  }

  function restoreLessonSurfaceHomes(state, { onNodeRestored = null } = {}) {
    const rendererAdapter = getAdapter();
    const rendererUnavailable = isUnavailable();
    clearCameraPoseStatus();
    rendererAdapter?.setExploreCommandHandler(null);
    rendererAdapter?.endExplore();
    restoreExploreNodes(state.homes, { onNodeRestored });
    byId('atlas-workspace').hidden = true;
    pageScroll.hidden = false;
    pageScroll.inert = false;
    byId('visual-selector').hidden = state.visualSelectorWasHidden;
    byId('visual-surface').classList.remove('is-split');
    byId('atlas-surface').hidden = false;
    byId('stage').hidden = rendererUnavailable;
    byId('stage-fallback').hidden = !rendererUnavailable;
    rendererAdapter?.resizeToStage();
  }

  function captureLessonEntryCheckpoint() {
    const prevState = presenter.getState();
    const prevExploreState = exploreState;
    let prevResumeToken = workspace.lesson?.token ?? null;
    if (workspace.mode === 'lesson' && workspace.lesson?.candidate
      && prevState.lesson && prevState.presentation && prevState.navigation) {
      try {
        prevResumeToken = captureCurrentLessonToken();
      } catch {
        prevResumeToken = workspace.lesson?.token ?? null;
      }
    }
    return {
      prevState,
      prevActiveUrls: activeLocalAssetUrls,
      prevActiveKey: activeLocalAssetKey,
      prevLessonKey: activeLessonKey,
      prevSourceKind: prevState.lessonSourceKind,
      prevLessonEditMode: Boolean(workspace.lessonEditMode),
      prevWorkspaceMode: workspace.mode,
      prevWorkspacePhase: workspace.phase,
      prevWorkspaceLesson: workspace.lesson,
      prevExploreState,
      prevPersistentSnapshot: workspace.atlas.persistentSnapshot,
      prevSelectedVisualId: getVisuals().selectedVisualId,
      prevResumeToken,
    };
  }

  function rollbackLessonEntryCheckpoint(checkpoint, {
    nextUrls,
    restoredHomeNames,
    prevAtlasLiveSnapshot,
    error,
  }) {
    const {
      prevState,
      prevActiveUrls,
      prevActiveKey,
      prevLessonKey,
      prevSourceKind,
      prevLessonEditMode,
      prevWorkspaceMode,
      prevWorkspacePhase,
      prevWorkspaceLesson,
      prevExploreState,
      prevPersistentSnapshot,
      prevSelectedVisualId,
      prevResumeToken,
    } = checkpoint;

    presenter.setSuppressLessonScroll(false);
    if (nextUrls !== prevActiveUrls) {
      revokeUrlMap(nextUrls);
    }
    activeLocalAssetUrls = prevActiveUrls;
    activeLocalAssetKey = prevActiveKey;
    activeLessonKey = prevLessonKey;
    presenter.setSourceKind(prevSourceKind);
    workspace.lessonEditMode = Boolean(prevLessonEditMode);
    workspace.mode = prevWorkspaceMode;
    workspace.phase = prevWorkspacePhase;
    workspace.lesson = prevWorkspaceLesson;
    workspace.atlas.persistentSnapshot = prevPersistentSnapshot;
    exploreState = prevExploreState;
    syncLessonEditModeUi();
    console.error('Lesson workspace activation failed:', error);

    let restoredPrevious = false;
    if (prevWorkspaceMode === 'lesson' && prevWorkspaceLesson?.candidate) {
      try {
        presenter.setDomMatchesCurrent(false);
        presenter.activatePreparedLesson(prevWorkspaceLesson.candidate, {
          sourceKind: prevWorkspaceLesson.sourceKind,
          initialIndex: prevState.navigation?.activeIndex ?? null,
          resumeToken: prevResumeToken,
          refreshDeclaredAssets: true,
        });
        restoredPrevious = true;
      } catch (restoreError) {
        console.error('Failed to restore previous lesson after activation error:', restoreError);
      }
    } else if (prevWorkspaceMode === 'atlas' && prevExploreState) {
      try {
        presenter.setDomMatchesCurrent(false);
        presenter.clearController();
        presenter.restoreState(prevState);
        getVisuals().setSelectedVisualId(prevSelectedVisualId);
        const restoredAtlasSnapshot = prevAtlasLiveSnapshot ?? prevExploreState.snapshot;
        prevExploreState.snapshot = restoredAtlasSnapshot;
        workspace.atlas.activeSnapshot = restoredAtlasSnapshot;
        workspace.atlas.persistentSnapshot = restoredAtlasSnapshot;
        refreshAdapter();
        const rendererAdapter = getAdapter();
        const rendererUnavailable = isUnavailable();
        const outcome = restoreAtlasAfterLessonEntryFailure({
          nodesMovedToLesson: restoredHomeNames,
          reparentAtlasNodes: () => {
            prevExploreState.homes = reparentExploreNodesToAtlas(
              prevExploreState.homes,
              atlasExploreNodeDescriptors(),
            );
          },
          restoreAtlasChrome: () => {
            pageScroll.hidden = true;
            pageScroll.inert = true;
            byId('atlas-workspace').hidden = false;
            prepareExploreChrome();
          },
          rendererAdapter,
          rendererUnavailable,
          snapshot: restoredAtlasSnapshot,
          catalog: getCatalog(),
          includedFidelityIds: [],
          createExplorePanelModel,
          renderExploreFidelity: (snap, fidIds) => getPanels().renderExploreFidelity(snap, fidIds, {
            visualOverlays: EMPTY_VISUAL_OVERLAYS,
          }),
          applyExploreCommandBatch,
          applyVisualState: () => {
            rendererAdapter.setSelectionTiers?.([]);
            rendererAdapter.setVisualOverlays?.(EMPTY_VISUAL_OVERLAYS);
          },
        });
        if (outcome.restored && outcome.synchronized) {
          unsynchronizedTrustedSnapshot = null;
          presenter.renderAtlasIdentity();
          setTopbarStatus('');
          setExploreAvailability(!rendererUnavailable);
          restoredPrevious = true;
        } else if (outcome.error) {
          console.error('Failed to restore previous Atlas workspace after activation error:', outcome.error);
        }
      } catch (restoreError) {
        console.error('Failed to restore previous Atlas workspace after activation error:', restoreError);
      }
    }
    if (!restoredPrevious) {
      showRendererFallback('The lesson could not activate the 3D stage. Its readable content and Model & sources remain available.');
    }
  }

  function openLessonCandidate(candidate, {
    key,
    sourceKind,
    resumeToken = null,
    targetSceneId = null,
    targetSceneIndex = null,
    preserveAssistantSession = false,
    preserveScroll = false,
    enterEditMode = undefined,
    focus = true,
    historyAction = 'push',
    stagedLocalUrls = null,
    stagedLocalFiles = undefined,
    replaceLocalSession = false,
  } = {}) {
    if (!candidate || workspace.phase === 'switching') return false;
    const prevPresenterState = presenter.getState();
    let preserveLogicalSceneId = null;
    const usingPendingScrollTarget = preserveScroll
      && !targetSceneId
      && targetSceneIndex === null
      && Boolean(pendingInitialScrollSceneId);
    if (preserveScroll && !targetSceneId && targetSceneIndex === null) {
      if (pendingInitialScrollSceneId) {
        preserveLogicalSceneId = pendingInitialScrollSceneId;
      } else if (workspace.mode === 'lesson' && prevPresenterState?.presentation && prevPresenterState?.navigation) {
        const idx = prevPresenterState.navigation.activeIndex;
        preserveLogicalSceneId = idx === -1
          ? (prevPresenterState.presentation.entryScene?.id ?? '__overview__')
          : (prevPresenterState.presentation.scenes?.[idx]?.id ?? null);
      }
    }
    resetLessonSceneUnlock({ reapply: false });
    getPanels().closeViewerControls?.({ restoreFocus: false });
    const prevScrollTop = preserveScroll ? pageScroll.scrollTop : null;
    const checkpoint = captureLessonEntryCheckpoint();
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
      const canReuse = checkpoint.prevActiveKey === key
        && (!needsLiveUrls || checkpoint.prevActiveUrls.size > 0);
      if (canReuse) {
        nextUrls = checkpoint.prevActiveUrls;
        nextActiveAssetKey = checkpoint.prevActiveKey;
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

    presenter.cancelCueScrollSettlement();
    getLightbox().close({ restoreFocus: false });
    flushAtlasSave();
    workspace.phase = 'switching';
    workspace.epoch += 1;
    const epoch = workspace.epoch;
    const atlasState = exploreState;
    const restoredHomeNames = new Set();
    let nextPersistentSnapshot = checkpoint.prevPersistentSnapshot;
    let prevAtlasLiveSnapshot = checkpoint.prevExploreState?.snapshot ?? null;
    try {
      if (workspace.mode === 'atlas' && atlasState) {
        if (getAdapter()) {
          prevAtlasLiveSnapshot = getTrustedAtlasSnapshot(atlasState.snapshot);
          nextPersistentSnapshot = prevAtlasLiveSnapshot;
        }
        if (!byId('fidelity-panel').hidden) getPanels().closeFidelity({ restoreFocus: false });
        restoreLessonSurfaceHomes(atlasState, {
          onNodeRestored: ({ name }) => {
            if (name) restoredHomeNames.add(name);
          },
        });
        exploreState = null;
      }
      activeLocalAssetUrls = nextUrls;
      activeLocalAssetKey = nextActiveAssetKey;
      activeLessonKey = key;
      workspace.mode = 'lesson';
      if (typeof enterEditMode === 'boolean') {
        workspace.lessonEditMode = enterEditMode;
      } else if (!resumeToken && !preserveScroll && !preserveAssistantSession) {
        workspace.lessonEditMode = false;
      }
      workspace.lesson = { key, sourceKind, candidate, token: resumeToken };
      let resolvedTargetIdx = null;
      const effectiveTargetSceneId = targetSceneId || preserveLogicalSceneId;
      if (typeof effectiveTargetSceneId === 'string' && effectiveTargetSceneId) {
        if (effectiveTargetSceneId === '__overview__' || candidate.presentation?.entryScene?.id === effectiveTargetSceneId) {
          resolvedTargetIdx = -1;
        } else {
          const foundIdx = candidate.presentation?.scenes?.findIndex((s) => s.id === effectiveTargetSceneId) ?? -1;
          if (foundIdx >= 0) resolvedTargetIdx = foundIdx;
        }
      } else if (
        Number.isInteger(targetSceneIndex)
        && targetSceneIndex >= -1
        && targetSceneIndex < (candidate.presentation?.scenes?.length ?? 0)
      ) {
        resolvedTargetIdx = targetSceneIndex;
      }
      presenter.activatePreparedLesson(candidate, {
        sourceKind,
        initialIndex: resumeToken?.activeIndex ?? (resolvedTargetIdx !== null ? resolvedTargetIdx : null),
        resumeToken,
        refreshDeclaredAssets: recreatedUrls,
      });
      workspace.phase = app.dataset.state === 'fallback' ? 'fallback' : 'lesson';
      if (historyAction !== 'none') writeCurrentLessonHistory({ replace: historyAction === 'replace' });
      workspace.atlas.persistentSnapshot = nextPersistentSnapshot;
      if (replaceLocalSession) {
        localCandidatesByKey.set(key, candidate);
        localAssetFilesByKey.set(key, stagedLocalFiles ? new Map(stagedLocalFiles) : new Map());
      } else if (sourceKind !== 'reference' && stagedLocalFiles !== undefined) {
        localAssetFilesByKey.set(key, new Map(stagedLocalFiles));
      }
      if (checkpoint.prevActiveUrls !== nextUrls) {
        revokeUrlMap(checkpoint.prevActiveUrls);
      }
    } catch (error) {
      rollbackLessonEntryCheckpoint(checkpoint, {
        nextUrls,
        restoredHomeNames,
        prevAtlasLiveSnapshot,
        error,
      });
      return false;
    }
    unsynchronizedTrustedSnapshot = null;
    if (!preserveAssistantSession) {
      invalidateAssistantView();
    }
    setExploreAvailability(!isUnavailable());
    getAdapter()?.resizeToStage?.();
    getDialogs().renderLessonDrawer?.();
    let scrollTargetIdx = null;
    if (!resumeToken && (!preserveScroll || usingPendingScrollTarget)) {
      const scrollSceneId = targetSceneId || (usingPendingScrollTarget ? pendingInitialScrollSceneId : null);
      if (typeof scrollSceneId === 'string' && scrollSceneId) {
        if (scrollSceneId === '__overview__' || candidate.presentation?.entryScene?.id === scrollSceneId) {
          scrollTargetIdx = -1;
        } else {
          const foundIdx = candidate.presentation?.scenes?.findIndex((s) => s.id === scrollSceneId) ?? -1;
          if (foundIdx >= 0) scrollTargetIdx = foundIdx;
        }
      } else if (
        Number.isInteger(targetSceneIndex)
        && targetSceneIndex >= -1
        && targetSceneIndex < (candidate.presentation?.scenes?.length ?? 0)
      ) {
        scrollTargetIdx = targetSceneIndex;
      }
    }
    if (!resumeToken && (!preserveScroll || usingPendingScrollTarget)) {
      pendingInitialScrollSceneId = (scrollTargetIdx !== null && scrollTargetIdx >= 0)
        ? (candidate.presentation?.scenes?.[scrollTargetIdx]?.id ?? null)
        : null;
    } else if (!preserveScroll) {
      pendingInitialScrollSceneId = null;
    }
    const restoreTop = preserveScroll && prevScrollTop !== null ? prevScrollTop : (resumeToken?.scrollTop ?? 0);
    presenter.setSuppressLessonScroll(true);
    requestAnimationFrame(() => {
      if (workspace.epoch !== epoch || workspace.mode !== 'lesson') return;
      if (scrollTargetIdx !== null && scrollTargetIdx >= 0) {
        const card = pageScroll.querySelector(`.lesson-scene[data-scene-index="${scrollTargetIdx}"]`);
        if (card) card.scrollIntoView({ behavior: 'instant', block: 'start' });
        else pageScroll.scrollTo({ top: restoreTop, behavior: 'instant' });
      } else {
        pageScroll.scrollTo({ top: scrollTargetIdx === -1 ? 0 : restoreTop, behavior: 'instant' });
      }
      requestAnimationFrame(() => {
        if (workspace.epoch !== epoch || workspace.mode !== 'lesson') return;
        if (scrollTargetIdx !== null && scrollTargetIdx >= 0) {
          const card = pageScroll.querySelector(`.lesson-scene[data-scene-index="${scrollTargetIdx}"]`);
          if (card) card.scrollIntoView({ behavior: 'instant', block: 'start' });
        } else {
          pageScroll.scrollTo({ top: scrollTargetIdx === -1 ? 0 : restoreTop, behavior: 'instant' });
        }
        pendingInitialScrollSceneId = null;
        presenter.setSuppressLessonScroll(false);
        presenter.syncScrollDrivenCascade();
        presenter.syncViewportAutoProseLabels();
        if (focus) byId('mode-atlas-btn')?.focus({ preventScroll: true });
      });
    });
    const isAiDraft = isAiDraftLesson(candidate);
    byId('announcer').textContent = (preserveAssistantSession || isAiDraft)
      ? (preserveAssistantSession
          ? 'Draft lesson updated.'
          : (resumeToken ? 'Returned to draft lesson.' : 'Opened draft lesson.'))
      : (resumeToken
          ? `Returned to ${candidate.lesson.title}.`
          : `Opened lesson: ${candidate.lesson.title}.`);
    return true;
  }

  function openBaseLesson(id, { resume = false } = {}) {
    const eff = getEffectiveBaseCandidate(id);
    if (!eff) return;
    if (byId('lesson-drawer').open) byId('lesson-drawer').close();
    const token = resume && workspace.lesson.key === `checked:${id}` ? workspace.lesson.token : null;
    openLessonCandidate(eff.candidate, {
      key: `checked:${id}`,
      sourceKind: eff.sourceKind,
      resumeToken: token,
    });
  }

  function openCustomLesson(id, { resume = false } = {}) {
    ensureStoredLessonsLoaded();
    const candidate = storedLessons.candidatesById.get(id);
    if (!candidate) return;
    if (byId('lesson-drawer').open) byId('lesson-drawer').close();
    const token = resume && workspace.lesson.key === `custom:${id}` ? workspace.lesson.token : null;
    openLessonCandidate(candidate, {
      key: `custom:${id}`,
      sourceKind: 'custom',
      resumeToken: token,
    });
  }

  function persistStoredState(nextRecords, nextCandidatesById) {
    const writeStatus = writeStoredLessons(getStorage, nextRecords, storageOpts());
    if (writeStatus === 'saved') {
      storedLessons = {
        loaded: true,
        status: nextRecords.length === 0 ? 'empty' : 'restored',
        records: nextRecords,
        candidatesById: nextCandidatesById,
        discardedCount: 0,
        hasQuarantinedData: false,
      };
      return { ok: true, status: 'saved' };
    }
    return { ok: false, status: writeStatus };
  }

  function downgradeActiveSessionToLocal(candidate, prevKey, attachedFiles) {
    const localKey = `local:${++localLessonSerial}`;
    localCandidatesByKey.set(localKey, candidate);
    if (attachedFiles && attachedFiles.size > 0) {
      localAssetFilesByKey.set(localKey, new Map(attachedFiles));
    }
    if (activeLocalAssetKey === prevKey) {
      activeLocalAssetKey = localKey;
    }
    activeLessonKey = localKey;
    workspace.lesson = {
      key: localKey,
      sourceKind: 'local',
      candidate,
      token: workspace.lesson?.token ?? null,
    };
    presenter.setSourceKind?.('local');
    presenter.refreshSourceMetadata?.('local');
    writeCurrentLessonHistory({ replace: true });
    setTopbarStatus('Not saved');
    setExploreAvailability(!isUnavailable());
    getAdapter()?.resizeToStage?.();
    getDialogs().renderLessonDrawer?.();
    return localKey;
  }

  function prepareLessonUpsert(currentStored, {
    id,
    kind,
    baseLessonId,
    title,
    source,
    aiGenerated,
  }) {
    if (!currentStored?.loaded) {
      return { canSave: false, saveReason: 'unavailable' };
    }
    if (currentStored.status === 'unavailable') {
      return { canSave: false, saveReason: 'unavailable' };
    }
    if (currentStored.hasQuarantinedData) {
      return { canSave: false, saveReason: 'quarantined' };
    }
    try {
      const { records: nextRecords, record, candidate: validatedCandidate } = upsertStoredLesson(
        currentStored.records,
        {
          id,
          kind,
          baseLessonId,
          title,
          source,
          aiGenerated,
          updatedAt: Date.now(),
        },
        storageOpts(),
      );
      const nextCandidates = new Map(currentStored.candidatesById);
      nextCandidates.set(id, validatedCandidate);
      return {
        canSave: true,
        nextRecords,
        nextCandidates,
        record,
        prevRecord: currentStored.records.find((r) => r.id === id) ?? null,
      };
    } catch (err) {
      const reason = err?.code === 'limit' || err?.code === 'size' ? err.code : 'invalid';
      return { canSave: false, saveReason: reason };
    }
  }

  function openLocalCandidate(candidate, attachedFiles = null) {
    if (!candidate || workspace.phase === 'switching') {
      return { ok: false, message: 'The viewer is currently switching modes. Wait a moment and retry.' };
    }
    const currentStored = ensureStoredLessonsLoaded({ forceRefresh: true });
    let stagedUrls;
    try {
      stagedUrls = stageLocalAssetUrls(attachedFiles);
    } catch (error) {
      return {
        ok: false,
        message: `Could not prepare companion image URLs: ${error?.message || 'URL allocation failed'}. Your previous session was kept intact; you can retry.`,
      };
    }

    const title = normalizeLessonTitle(candidate.summary?.title ?? candidate.lesson?.title ?? 'Imported Lesson');
    const id = makeUniqueCustomLessonId(
      currentStored.records.map((r) => r.id),
      checkedBaseIds(),
    );
    const prepared = prepareLessonUpsert(currentStored, {
      id,
      kind: 'custom',
      baseLessonId: null,
      title,
      source: candidate.source,
      aiGenerated: false,
    });

    const key = prepared.canSave ? `custom:${id}` : `local:${++localLessonSerial}`;
    const sourceKind = prepared.canSave ? 'custom' : 'local';
    const opened = openLessonCandidate(candidate, {
      key,
      sourceKind,
      stagedLocalUrls: stagedUrls,
      stagedLocalFiles: attachedFiles ?? new Map(),
      replaceLocalSession: !prepared.canSave,
    });
    if (!opened) {
      revokeUrlMap(stagedUrls);
      return {
        ok: false,
        message: 'The local lesson could not be activated. You can retry opening or review the source.',
      };
    }

    if (!prepared.canSave) {
      return { ok: true, key, saved: false, saveReason: prepared.saveReason };
    }

    const freshStored = ensureStoredLessonsLoaded({ forceRefresh: true });
    const postPrepared = prepareLessonUpsert(freshStored, {
      id,
      kind: 'custom',
      baseLessonId: null,
      title,
      source: candidate.source,
      aiGenerated: false,
    });
    if (!postPrepared.canSave) {
      const localKey = downgradeActiveSessionToLocal(candidate, key, attachedFiles);
      return { ok: true, key: localKey, saved: false, saveReason: postPrepared.saveReason };
    }

    const persisted = persistStoredState(postPrepared.nextRecords, postPrepared.nextCandidates);
    if (!persisted.ok) {
      const localKey = downgradeActiveSessionToLocal(candidate, key, attachedFiles);
      return { ok: true, key: localKey, saved: false, saveReason: persisted.status };
    }
    getDialogs().renderLessonDrawer?.();
    return { ok: true, key, saved: true, saveReason: 'saved' };
  }

  function getActiveLocalAssetNames() {
    if (!activeLessonKey || !localAssetFilesByKey.has(activeLessonKey)) return [];
    return [...localAssetFilesByKey.get(activeLessonKey).keys()];
  }

  function captureLessonCheckpoint() {
    if (workspace.mode !== 'lesson' || !workspace.lesson?.candidate) {
      const baseSnap = exploreState?.snapshot ?? workspace.atlas.activeSnapshot ?? workspace.atlas.persistentSnapshot;
      let trustedSnap = null;
      if (baseSnap) {
        try {
          trustedSnap = structuredClone(getTrustedAtlasSnapshot(baseSnap));
        } catch {
          trustedSnap = structuredClone(baseSnap);
        }
      }
      return {
        mode: 'atlas',
        snapshot: trustedSnap,
        persistentSnapshot: workspace.atlas.persistentSnapshot
          ? structuredClone(workspace.atlas.persistentSnapshot)
          : null,
        lessonSession: workspace.lesson?.candidate
          ? {
              key: workspace.lesson.key,
              sourceKind: workspace.lesson.sourceKind,
              lessonEditMode: Boolean(workspace.lessonEditMode),
              candidate: workspace.lesson.candidate,
              token: workspace.lesson.token ?? null,
              attachedFiles: workspace.lesson.key && localAssetFilesByKey.has(workspace.lesson.key)
                ? new Map(localAssetFilesByKey.get(workspace.lesson.key))
                : null,
            }
          : null,
        storageDelta: null,
      };
    }
    const attached = activeLessonKey && localAssetFilesByKey.has(activeLessonKey)
      ? new Map(localAssetFilesByKey.get(activeLessonKey))
      : null;
    return {
      mode: 'lesson',
      lessonKey: activeLessonKey,
      sourceKind: presenter.getState().lessonSourceKind,
      lessonEditMode: Boolean(workspace.lessonEditMode),
      candidate: workspace.lesson.candidate,
      resumeToken: captureCurrentLessonToken({ useAuthoredTarget: Boolean(lessonSceneExplore?.active) }),
      attachedFiles: attached,
      storageDelta: null,
    };
  }

  function matchesExpectedVersion(records, targetId, expectedVersion) {
    if (!expectedVersion || typeof expectedVersion !== 'object') return true;
    const expectedId = expectedVersion.lessonId ?? targetId;
    const current = (Array.isArray(records) ? records : []).find((r) => r.id === expectedId) ?? null;
    if (expectedVersion.expectedAbsent) return !current;
    if (!current) return false;
    if (
      expectedVersion.expectedUpdatedAt !== undefined
      && expectedVersion.expectedUpdatedAt !== null
      && current.updatedAt !== expectedVersion.expectedUpdatedAt
    ) {
      return false;
    }
    if (
      expectedVersion.expectedSource !== undefined
      && expectedVersion.expectedSource !== null
      && current.source !== expectedVersion.expectedSource
    ) {
      return false;
    }
    return true;
  }

  function getStoredLessonUpdatedAt(lessonKey) {
    if (!lessonKey || typeof lessonKey !== 'string') return null;
    const id = lessonKey.startsWith('custom:')
      ? lessonKey.slice('custom:'.length)
      : lessonKey.startsWith('checked:')
        ? lessonKey.slice('checked:'.length)
        : null;
    if (!id) return null;
    const current = storedLessons.records.find((r) => r.id === id) ?? null;
    return current && Number.isFinite(current.updatedAt) ? current.updatedAt : null;
  }

  function saveAndActivateDraftLesson(candidate, {
    baseLessonId = null,
    existingLessonId = null,
    expectedVersion = null,
    aiGenerated = true,
    targetSceneId = null,
    targetSceneIndex = null,
    preserveAssistantSession = true,
    preserveScroll = false,
    enterEditMode = undefined,
    attachedFiles = null,
  } = {}) {
    if (!candidate || workspace.phase === 'switching') {
      return { ok: false, message: 'The viewer is currently switching modes. Wait a moment and retry.' };
    }
    const currentStored = ensureStoredLessonsLoaded({ forceRefresh: true });
    const baseSet = checkedBaseIds();
    const isBaseOverride = Boolean(baseLessonId && baseSet.has(baseLessonId));
    const title = normalizeLessonTitle(candidate.summary?.title ?? candidate.lesson?.title ?? 'Draft Lesson');
    const targetId = isBaseOverride
      ? baseLessonId
      : (existingLessonId && !baseSet.has(existingLessonId) && existingLessonId !== 'local'
          ? existingLessonId
          : makeUniqueCustomLessonId(currentStored.records.map((r) => r.id), baseSet));

    if (expectedVersion && !matchesExpectedVersion(currentStored.records, targetId, expectedVersion)) {
      return {
        ok: false,
        conflict: true,
        saveReason: 'conflict',
        message: 'This lesson was edited or removed in another tab. Build stopped to keep the newer version.',
      };
    }

    const isRevisingActiveLesson = workspace.mode === 'lesson'
      && Boolean(baseLessonId || existingLessonId || activeLessonKey?.startsWith('local:'));
    const files = attachedFiles
      ?? (isRevisingActiveLesson && activeLessonKey && localAssetFilesByKey.has(activeLessonKey)
        ? new Map(localAssetFilesByKey.get(activeLessonKey))
        : new Map());
    let stagedUrls;
    try {
      stagedUrls = stageLocalAssetUrls(files);
    } catch (error) {
      return {
        ok: false,
        message: `Could not prepare companion image URLs: ${error?.message || 'URL allocation failed'}. Your previous session was kept intact.`,
      };
    }

    const prepared = prepareLessonUpsert(currentStored, {
      id: targetId,
      kind: isBaseOverride ? 'override' : 'custom',
      baseLessonId: isBaseOverride ? baseLessonId : null,
      title,
      source: candidate.source,
      aiGenerated: Boolean(aiGenerated),
    });

    const key = prepared.canSave
      ? (isBaseOverride ? `checked:${baseLessonId}` : `custom:${targetId}`)
      : `local:${++localLessonSerial}`;
    const sourceKind = prepared.canSave
      ? (isBaseOverride ? 'override' : 'custom')
      : 'local';

    const opened = openLessonCandidate(candidate, {
      key,
      sourceKind,
      stagedLocalUrls: stagedUrls,
      stagedLocalFiles: files,
      replaceLocalSession: !prepared.canSave,
      preserveAssistantSession,
      preserveScroll,
      enterEditMode,
      targetSceneId,
      targetSceneIndex,
      focus: false,
      historyAction: workspace.mode === 'lesson' ? 'replace' : 'push',
    });
    if (!opened) {
      revokeUrlMap(stagedUrls);
      return {
        ok: false,
        message: 'The draft lesson could not be activated. Your previous view was kept intact.',
      };
    }

    if (!prepared.canSave) {
      return { ok: true, key, saved: false, saveReason: prepared.saveReason, storageDelta: null };
    }

    const freshStored = ensureStoredLessonsLoaded({ forceRefresh: true });
    if (expectedVersion && !matchesExpectedVersion(freshStored.records, targetId, expectedVersion)) {
      const localKey = downgradeActiveSessionToLocal(candidate, key, files);
      return {
        ok: false,
        conflict: true,
        key: localKey,
        saved: false,
        saveReason: 'conflict',
        message: 'This lesson was edited or removed in another tab. Build stopped to keep the newer version.',
      };
    }
    const postPrepared = prepareLessonUpsert(freshStored, {
      id: targetId,
      kind: isBaseOverride ? 'override' : 'custom',
      baseLessonId: isBaseOverride ? baseLessonId : null,
      title,
      source: candidate.source,
      aiGenerated: Boolean(aiGenerated),
    });
    if (!postPrepared.canSave) {
      const localKey = downgradeActiveSessionToLocal(candidate, key, files);
      return { ok: true, key: localKey, saved: false, saveReason: postPrepared.saveReason, storageDelta: null };
    }

    const persisted = persistStoredState(postPrepared.nextRecords, postPrepared.nextCandidates);
    if (!persisted.ok) {
      const localKey = downgradeActiveSessionToLocal(candidate, key, files);
      return { ok: true, key: localKey, saved: false, saveReason: persisted.status, storageDelta: null };
    }
    getDialogs().renderLessonDrawer?.();
    return {
      ok: true,
      key,
      saved: true,
      saveReason: 'saved',
      storageDelta: {
        lessonId: targetId,
        prevRecord: postPrepared.prevRecord,
        expectedUpdatedAt: postPrepared.record.updatedAt,
        expectedSource: postPrepared.record.source,
      },
    };
  }

  function syncPausedLessonAfterCleanup(lessonId) {
    if (workspace.mode === 'lesson' || !lessonId) return;
    if (workspace.lesson?.key === `custom:${lessonId}`) {
      const freshCand = storedLessons.candidatesById.get(lessonId);
      if (freshCand) {
        workspace.lesson = { ...workspace.lesson, candidate: freshCand, token: null };
      } else {
        activeLessonKey = null;
        workspace.lesson = { key: null, sourceKind: null, candidate: null, token: null };
      }
      setExploreAvailability(!isUnavailable());
    } else if (workspace.lesson?.key === `checked:${lessonId}`) {
      const eff = getEffectiveBaseCandidate(lessonId);
      if (eff) {
        workspace.lesson = {
          key: `checked:${lessonId}`,
          sourceKind: eff.sourceKind,
          candidate: eff.candidate,
          token: null,
        };
        setExploreAvailability(!isUnavailable());
      }
    }
  }

  function cleanupDraftLessonInStorage({
    lessonId,
    expectedUpdatedAt,
    expectedSource,
    expectedAbsent = false,
    prevRecord = null,
    replacementMarkdown = null,
    expectedSceneCount = null,
    baseLessonId = null,
    aiGenerated = true,
  } = {}) {
    if (!lessonId) return { ok: false, reason: 'missing-id' };
    const currentStored = ensureStoredLessonsLoaded({ forceRefresh: true });
    if (!currentStored.loaded || currentStored.status === 'unavailable') {
      return { ok: false, reason: 'unavailable' };
    }
    if (currentStored.hasQuarantinedData) {
      return { ok: false, reason: 'quarantined' };
    }
    if (!matchesExpectedVersion(currentStored.records, lessonId, {
      lessonId,
      expectedUpdatedAt,
      expectedSource,
      expectedAbsent,
    })) {
      return { ok: false, conflict: true, reason: 'conflict' };
    }
    if (typeof replacementMarkdown === 'string' && replacementMarkdown.trim()) {
      const rt = getLessonRuntime();
      if (!rt?.validateLessonImport) return { ok: false, reason: 'unavailable' };
      const validated = rt.validateLessonImport(replacementMarkdown, getCatalog(), {
        availableAssets: new Set([
          ...getBundledAssets(),
          ...(activeLessonKey && localAssetFilesByKey.has(activeLessonKey)
            ? localAssetFilesByKey.get(activeLessonKey).keys()
            : []),
        ]),
      });
      if (!validated.ok) return { ok: false, reason: 'invalid' };
      if (validated.value.lesson?.status !== 'draft') return { ok: false, reason: 'invalid' };
      const hasBoundary = (validated.value.lesson?.introductionBlocks ?? []).some(
        (b) => b?.type === 'callout'
          && b?.kind === 'boundary'
          && b?.title === 'AI-generated · may contain mistakes · unreviewed',
      );
      if (!hasBoundary) return { ok: false, reason: 'invalid' };
      if (
        Number.isInteger(expectedSceneCount)
        && validated.value.presentation?.scenes?.length !== expectedSceneCount
      ) {
        return { ok: false, reason: 'invalid' };
      }
      const baseSet = checkedBaseIds();
      const isBaseOverride = Boolean(baseLessonId && baseSet.has(baseLessonId));
      const title = normalizeLessonTitle(
        validated.value.summary?.title ?? validated.value.lesson?.title ?? 'Draft Lesson',
      );
      const prepared = prepareLessonUpsert(currentStored, {
        id: lessonId,
        kind: isBaseOverride ? 'override' : 'custom',
        baseLessonId: isBaseOverride ? baseLessonId : null,
        title,
        source: validated.value.source,
        aiGenerated: Boolean(aiGenerated),
      });
      if (!prepared.canSave) return { ok: false, reason: prepared.saveReason };
      const persisted = persistStoredState(prepared.nextRecords, prepared.nextCandidates);
      if (!persisted.ok) return { ok: false, reason: persisted.status };
      syncPausedLessonAfterCleanup(lessonId);
      getDialogs().renderLessonDrawer?.();
      return {
        ok: true,
        storageDelta: {
          lessonId,
          prevRecord: prepared.prevRecord,
          expectedUpdatedAt: prepared.record.updatedAt,
          expectedSource: prepared.record.source,
        },
      };
    }
    const deltaRes = applyStorageDelta({
      lessonId,
      prevRecord,
      expectedUpdatedAt,
      expectedSource,
    });
    if (deltaRes.ok) {
      syncPausedLessonAfterCleanup(lessonId);
      getDialogs().renderLessonDrawer?.();
    }
    return deltaRes;
  }

  function applyStorageDelta(delta) {
    if (!delta || !delta.lessonId) return { ok: true };
    const currentStored = ensureStoredLessonsLoaded({ forceRefresh: true });
    if (!currentStored.loaded || currentStored.status === 'unavailable') {
      return { ok: false, reason: 'unavailable' };
    }
    if (currentStored.hasQuarantinedData) {
      return { ok: false, reason: 'quarantined' };
    }
    const current = currentStored.records.find((r) => r.id === delta.lessonId) ?? null;
    if (
      !current
      || (delta.expectedUpdatedAt !== undefined && current.updatedAt !== delta.expectedUpdatedAt)
      || (delta.expectedSource !== undefined && current.source !== delta.expectedSource)
    ) {
      return {
        ok: false,
        conflict: true,
        reason: 'conflict',
        message: 'This lesson was edited or removed after the AI change, so Undo kept your newer storage state.',
      };
    }
    if (delta.prevRecord === null) {
      const nextRecords = removeStoredLesson(currentStored.records, delta.lessonId);
      const nextCandidates = new Map(currentStored.candidatesById);
      nextCandidates.delete(delta.lessonId);
      if (nextRecords.length === 0) {
        const cleared = clearStoredLessons(getStorage);
        if (cleared !== 'cleared') return { ok: false, reason: cleared };
        storedLessons = {
          loaded: true,
          status: 'empty',
          records: nextRecords,
          candidatesById: nextCandidates,
          discardedCount: 0,
          hasQuarantinedData: false,
        };
        return { ok: true };
      }
      const res = persistStoredState(nextRecords, nextCandidates);
      return res.ok ? { ok: true } : { ok: false, reason: res.status };
    }
    try {
      const { records: nextRecords, candidate: restoredCandidate } = upsertStoredLesson(
        currentStored.records,
        delta.prevRecord,
        storageOpts(),
      );
      const nextCandidates = new Map(currentStored.candidatesById);
      nextCandidates.set(delta.prevRecord.id, restoredCandidate);
      const res = persistStoredState(nextRecords, nextCandidates);
      return res.ok ? { ok: true } : { ok: false, reason: res.status };
    } catch (err) {
      return { ok: false, reason: err?.code || 'invalid' };
    }
  }

  function restoreLessonCheckpoint(checkpoint, { preserveAssistantSession = true } = {}) {
    if (!checkpoint || workspace.phase === 'switching') return false;

    if (checkpoint.mode === 'atlas') {
      if (workspace.mode === 'lesson') {
        switchToAtlas(null, { historyAction: 'none', invalidateAssistant: !preserveAssistantSession });
      }
      if (workspace.mode !== 'atlas' || !exploreState) return false;
      if (checkpoint.lessonSession?.candidate) {
        const s = checkpoint.lessonSession;
        activeLessonKey = s.key;
        workspace.lessonEditMode = Boolean(s.lessonEditMode);
        workspace.lesson = {
          key: s.key,
          sourceKind: s.sourceKind,
          candidate: s.candidate,
          token: s.token ?? null,
        };
        if (s.attachedFiles && s.key) {
          localAssetFilesByKey.set(s.key, new Map(s.attachedFiles));
        }
      } else {
        activeLessonKey = null;
        workspace.lessonEditMode = false;
        workspace.lesson = { key: null, sourceKind: null, candidate: null, token: null };
      }
      if (checkpoint.persistentSnapshot) {
        workspace.atlas.persistentSnapshot = checkpoint.persistentSnapshot;
      }
      const targetSnapshot = checkpoint.snapshot
        ?? workspace.atlas.persistentSnapshot
        ?? createAtlasExploreSnapshot(getCatalog());
      const ok = commitAtlasView({
        source: 'session',
        snapshot: targetSnapshot,
        kind: 'global',
        includedFidelityIds: [],
        visualOverlays: EMPTY_VISUAL_OVERLAYS,
        persistPersistent: false,
        fitToStage: null,
        resizeToStage: true,
        beforeApply: prepareExploreChrome,
        saveMode: 'none',
        invalidateAssistant: !preserveAssistantSession,
        syncRecovery: false,
      });
      if (!ok) return false;
      presenter.renderAtlasIdentity();
      writeWorkspaceHistory('atlas', { replace: true, force: true });
      setTopbarStatus('');
      const deltaRes = applyStorageDelta(checkpoint.storageDelta);
      // Verify the paused lesson still exists in fresh storage before restoring pill identity.
      if (workspace.lesson?.key?.startsWith('custom:')) {
        const freshStored = ensureStoredLessonsLoaded({ forceRefresh: true });
        const customId = workspace.lesson.key.slice('custom:'.length);
        const freshCand = freshStored.candidatesById.get(customId);
        if (!freshCand) {
          activeLessonKey = null;
          workspace.lesson = { key: null, sourceKind: null, candidate: null, token: null };
        } else {
          workspace.lesson = { ...workspace.lesson, candidate: freshCand };
        }
      } else if (workspace.lesson?.key?.startsWith('checked:')) {
        const baseId = workspace.lesson.key.slice('checked:'.length);
        const eff = getEffectiveBaseCandidate(baseId);
        if (eff) {
          workspace.lesson = { ...workspace.lesson, sourceKind: eff.sourceKind, candidate: eff.candidate };
        }
      }
      setExploreAvailability(!isUnavailable());
      getDialogs().renderLessonDrawer?.();
      if (!deltaRes.ok) {
        return {
          ok: false,
          conflict: Boolean(deltaRes.conflict),
          storageError: !deltaRes.conflict,
          message: deltaRes.message || 'Restored view, but browser storage could not be updated. Reload may show the previous saved list.',
        };
      }
      return true;
    }

    if (checkpoint.mode !== 'lesson' || !checkpoint.candidate) return false;
    const files = checkpoint.attachedFiles ? new Map(checkpoint.attachedFiles) : new Map();
    let stagedUrls;
    try {
      stagedUrls = stageLocalAssetUrls(files);
    } catch {
      return false;
    }
    const key = checkpoint.lessonKey;
    const opened = openLessonCandidate(checkpoint.candidate, {
      key,
      sourceKind: checkpoint.sourceKind,
      resumeToken: checkpoint.resumeToken ?? null,
      enterEditMode: typeof checkpoint.lessonEditMode === 'boolean' ? checkpoint.lessonEditMode : undefined,
      stagedLocalUrls: stagedUrls,
      stagedLocalFiles: files,
      replaceLocalSession: checkpoint.sourceKind === 'local',
      preserveAssistantSession,
      focus: false,
      historyAction: 'replace',
    });
    if (!opened) {
      revokeUrlMap(stagedUrls);
      return false;
    }
    const deltaRes = applyStorageDelta(checkpoint.storageDelta);
    getDialogs().renderLessonDrawer?.();
    if (!deltaRes.ok) {
      return {
        ok: false,
        conflict: Boolean(deltaRes.conflict),
        storageError: !deltaRes.conflict,
        message: deltaRes.message || 'Restored lesson view, but browser storage could not be updated. Reload may show the previous saved version.',
      };
    }
    return true;
  }

  function renameLesson(lessonKey, nextTitle) {
    const currentStored = ensureStoredLessonsLoaded({ forceRefresh: true });
    if (!currentStored.loaded || currentStored.status === 'unavailable') {
      return { ok: false, message: 'Browser storage is unavailable. Could not rename lesson.' };
    }
    if (currentStored.hasQuarantinedData) {
      return { ok: false, message: 'Unrecognized stored lesson data was preserved. Use Full reset to replace it.' };
    }
    const rt = getLessonRuntime();
    const rewriteTitle = updateLessonTitleMarkdown ?? rt?.updateLessonTitleMarkdown;
    if (!rt?.validateLessonImport || typeof rewriteTitle !== 'function') {
      return { ok: false, message: 'Lesson tools are still loading.' };
    }
    let normalized;
    try {
      normalized = normalizeLessonTitle(nextTitle);
    } catch (err) {
      return { ok: false, message: err.message };
    }
    const isBase = lessonKey.startsWith('checked:');
    const isCustom = lessonKey.startsWith('custom:');
    const id = isBase
      ? lessonKey.slice('checked:'.length)
      : isCustom
        ? lessonKey.slice('custom:'.length)
        : null;
    if (!id) return { ok: false, message: 'Only saved or base lessons can be renamed.' };

    let nextRecords;
    let nextCandidate;
    try {
      if (isBase && !currentStored.records.some((r) => r.id === id)) {
        const base = getLessonLibrary().find((r) => r.id === id);
        if (!base) return { ok: false, message: 'Lesson not found.' };
        const updatedSource = rewriteTitle(base.candidate.source, normalized);
        const upserted = upsertStoredLesson(
          currentStored.records,
          {
            id,
            kind: 'override',
            baseLessonId: id,
            title: normalized,
            source: updatedSource,
            aiGenerated: false,
            updatedAt: Date.now(),
          },
          storageOpts(),
        );
        nextRecords = upserted.records;
        nextCandidate = upserted.candidate;
      } else {
        const renamed = renameStoredLesson(currentStored.records, id, normalized, {
          ...storageOpts(),
          rewriteTitle,
          updatedAt: Date.now(),
        });
        nextRecords = renamed.records;
        nextCandidate = renamed.candidate;
      }
    } catch (err) {
      return { ok: false, message: err.message || 'Could not rename lesson.' };
    }

    const nextCandidates = new Map(currentStored.candidatesById);
    nextCandidates.set(id, nextCandidate);
    const persisted = persistStoredState(nextRecords, nextCandidates);
    if (!persisted.ok) {
      return { ok: false, message: 'Could not save renamed lesson in browser storage.' };
    }

    if (workspace.lesson.key === lessonKey) {
      const nextSourceKind = isBase ? 'override' : 'custom';
      const resumeToken = workspace.mode === 'lesson'
        ? captureCurrentLessonToken({ useAuthoredTarget: Boolean(lessonSceneExplore?.active) })
        : workspace.lesson.token;
      workspace.lesson = {
        key: lessonKey,
        sourceKind: nextSourceKind,
        candidate: nextCandidate,
        token: resumeToken,
      };
      if (workspace.mode === 'lesson') {
        openLessonCandidate(nextCandidate, {
          key: lessonKey,
          sourceKind: nextSourceKind,
          resumeToken,
          preserveAssistantSession: true,
          focus: false,
          historyAction: 'replace',
        });
      } else {
        setExploreAvailability(!isUnavailable());
      }
    }
    getDialogs().renderLessonDrawer?.();
    return { ok: true, title: normalized };
  }

  function resetBaseLessonOverride(baseId) {
    const currentStored = ensureStoredLessonsLoaded({ forceRefresh: true });
    if (!currentStored.loaded || currentStored.status === 'unavailable') {
      const msg = 'Could not reset this lesson in browser storage. Saved edits were kept.';
      byId('announcer').textContent = msg;
      return { ok: false, reason: 'unavailable', message: msg };
    }
    if (currentStored.hasQuarantinedData) {
      const msg = 'Unrecognized stored lesson data was preserved. Use Full reset to replace it.';
      byId('announcer').textContent = msg;
      return { ok: false, reason: 'quarantined', message: msg };
    }
    const base = getLessonLibrary().find((r) => r.id === baseId)?.candidate;
    if (!base) return { ok: false, reason: 'missing', message: 'Base lesson not found.' };
    const nextRecords = removeStoredLesson(currentStored.records, baseId);
    const nextCandidates = new Map(currentStored.candidatesById);
    nextCandidates.delete(baseId);
    if (nextRecords.length === 0) {
      const cleared = clearStoredLessons(getStorage);
      if (cleared !== 'cleared') {
        const msg = 'Could not reset this lesson in browser storage. Saved edits were kept.';
        byId('announcer').textContent = msg;
        return { ok: false, reason: cleared, message: msg };
      }
      storedLessons = {
        loaded: true,
        status: 'empty',
        records: nextRecords,
        candidatesById: nextCandidates,
        discardedCount: 0,
        hasQuarantinedData: false,
      };
    } else {
      const persisted = persistStoredState(nextRecords, nextCandidates);
      if (!persisted.ok) {
        const msg = 'Could not reset this lesson in browser storage. Saved edits were kept.';
        byId('announcer').textContent = msg;
        return { ok: false, reason: persisted.status, message: msg };
      }
    }
    if (workspace.lesson.key === `checked:${baseId}`) {
      getAssistantPanel()?.resetLessonContext?.();
      if (workspace.mode === 'lesson') {
        openLessonCandidate(base, {
          key: `checked:${baseId}`,
          sourceKind: 'reference',
          focus: false,
          historyAction: 'replace',
        });
      } else {
        workspace.lesson = { key: `checked:${baseId}`, sourceKind: 'reference', candidate: base, token: null };
        setExploreAvailability(!isUnavailable());
      }
    }
    getDialogs().renderLessonDrawer?.();
    byId('announcer').textContent = `Restored default lesson: ${base.lesson.title}.`;
    return { ok: true };
  }

  function deleteCustomLesson(customId) {
    const currentStored = ensureStoredLessonsLoaded({ forceRefresh: true });
    if (!currentStored.loaded || currentStored.status === 'unavailable') {
      const msg = 'Could not delete this lesson from browser storage. Saved lessons were kept.';
      byId('announcer').textContent = msg;
      return { ok: false, reason: 'unavailable', message: msg };
    }
    if (currentStored.hasQuarantinedData) {
      const msg = 'Unrecognized stored lesson data was preserved. Use Full reset to replace it.';
      byId('announcer').textContent = msg;
      return { ok: false, reason: 'quarantined', message: msg };
    }
    const nextRecords = removeStoredLesson(currentStored.records, customId);
    const nextCandidates = new Map(currentStored.candidatesById);
    nextCandidates.delete(customId);
    if (nextRecords.length === 0) {
      const cleared = clearStoredLessons(getStorage);
      if (cleared !== 'cleared') {
        const msg = 'Could not delete this lesson from browser storage. Saved lessons were kept.';
        byId('announcer').textContent = msg;
        return { ok: false, reason: cleared, message: msg };
      }
      storedLessons = {
        loaded: true,
        status: 'empty',
        records: nextRecords,
        candidatesById: nextCandidates,
        discardedCount: 0,
        hasQuarantinedData: false,
      };
    } else {
      const persisted = persistStoredState(nextRecords, nextCandidates);
      if (!persisted.ok) {
        const msg = 'Could not delete this lesson from browser storage. Saved lessons were kept.';
        byId('announcer').textContent = msg;
        return { ok: false, reason: persisted.status, message: msg };
      }
    }
    if (workspace.lesson.key === `custom:${customId}`) {
      closeActiveLesson({ force: true, historyAction: 'replace' });
    } else {
      getDialogs().renderLessonDrawer?.();
    }
    byId('announcer').textContent = 'Custom lesson deleted.';
    return { ok: true };
  }

  function performFullReset({ includeAtlas = false } = {}) {
    const clearedLessons = clearStoredLessons(getStorage);
    if (clearedLessons !== 'cleared') {
      const msg = 'Could not clear saved lessons in browser storage. Saved lessons were kept.';
      byId('announcer').textContent = msg;
      return { ok: false, reason: clearedLessons, message: msg };
    }
    storedLessons = {
      loaded: true,
      status: 'empty',
      records: Object.freeze([]),
      candidatesById: new Map(),
      discardedCount: 0,
      hasQuarantinedData: false,
    };
    storedLessonsLoaded = true;
    localCandidatesByKey.clear();
    localAssetFilesByKey.clear();
    revokeLocalAssetUrls();
    activeLocalAssetKey = null;
    getAssistantPanel()?.resetLessonContext?.();

    const activeKey = workspace.lesson.key;
    if (activeKey?.startsWith('checked:')) {
      const baseId = activeKey.slice('checked:'.length);
      const base = getLessonLibrary().find((r) => r.id === baseId)?.candidate;
      if (base && workspace.mode === 'lesson') {
        openLessonCandidate(base, {
          key: activeKey,
          sourceKind: 'reference',
          focus: false,
          historyAction: 'replace',
        });
      } else if (base) {
        workspace.lesson = { key: activeKey, sourceKind: 'reference', candidate: base, token: null };
        setExploreAvailability(!isUnavailable());
      }
    } else if (activeKey) {
      closeActiveLesson({ force: true, historyAction: 'replace', closeDialogs: false });
    }

    let atlasOk = true;
    let viewsOk = true;
    if (includeAtlas) {
      if (workspace.mode === 'lesson') switchToAtlas(null, { historyAction: 'replace' });
      const viewsRes = getSavedViews().clearAll?.();
      if (viewsRes && typeof viewsRes === 'object' && viewsRes.ok === false) viewsOk = false;
      clearTimeout(atlasSaveTimer);
      atlasSaveTimer = 0;
      atlasSavePending = false;
      lastAtlasSaveStatus = 'saved';
      const resetOk = resetGlobalAtlas();
      if (resetOk) {
        if (lastAtlasSaveStatus !== 'saved') atlasOk = false;
      } else {
        const defaultSnap = createAtlasExploreSnapshot(getCatalog());
        workspace.atlas.persistentSnapshot = defaultSnap;
        workspace.atlas.activeSnapshot = defaultSnap;
        if (exploreState) exploreState.snapshot = defaultSnap;
        try {
          getStorage().removeItem(ATLAS_STORAGE_KEY);
          setAtlasStorageNotice('saved');
        } catch {
          atlasOk = false;
          setAtlasStorageNotice('unavailable');
        }
      }
      writeWorkspaceHistory('atlas', { replace: true, force: true });
    } else if (workspace.mode === 'atlas') {
      writeWorkspaceHistory('atlas', { replace: true, force: true });
    }

    getDialogs().renderLessonDrawer?.();
    if (includeAtlas && (!atlasOk || !viewsOk)) {
      const msg = 'Saved lessons were reset, but browser storage could not clear Atlas Home or Saved Views.';
      byId('announcer').textContent = msg;
      return { ok: false, partial: true, reason: 'unavailable', message: msg };
    }
    byId('announcer').textContent = includeAtlas
      ? 'All local lessons, Atlas Home, and Saved Views reset.'
      : 'All local lessons reset to defaults.';
    return { ok: true };
  }

  function getActiveLessonDownload() {
    const candidate = workspace.lesson?.candidate;
    if (!candidate?.source) return null;
    return { source: candidate.source, title: candidate.lesson?.title ?? 'lesson' };
  }

  function resetRecoveryOnReducedMotion() {
    if (!exploreState) return;
    const currentSnapshot = getTrustedAtlasSnapshot(exploreState.snapshot);
    commitAtlasView({
      source: 'reduced-motion',
      snapshot: currentSnapshot,
      kind: exploreState.kind,
      includedFidelityIds: exploreState.includedFidelityIds,
      saveMode: 'none',
      invalidateAssistant: false,
      syncRecovery: true,
    });
  }

  return {
    workspace,
    getExploreState: () => exploreState,
    isLessonSceneUnlocked: () => Boolean(lessonSceneExplore?.active),
    getActiveLessonKey: () => activeLessonKey,
    setActiveLessonKey: (key) => { activeLessonKey = key; },
    getAssistantViewRevision: () => assistantViewRevision,
    getUnsynchronizedTrustedSnapshot: () => unsynchronizedTrustedSnapshot,
    isViewSynchronized: () => unsynchronizedTrustedSnapshot === null,
    initHistorySerial: () => {
      historySerial = Number.isInteger(history.state?.serial) ? history.state.serial : 0;
    },
    getNavigationSerial: () => popstateSerial,
    setStoredAtlasState: (snapshot, restored) => {
      workspace.atlas.persistentSnapshot = snapshot;
      restoredAtlasState = restored;
    },
    setPendingWorkspaceNotice: (notice) => {
      pendingWorkspaceNotice = notice;
    },
    ensureStoredLessonsLoaded,
    getStoredLessons,
    getEffectiveBaseCandidate,
    invalidateAssistantView,
    getLocalAssetUrls,
    revokeLocalAssetUrls,
    restoreLocalAssetsOnPageShow,
    workspaceLocationIntent,
    workspaceRecoveryMessage,
    writeWorkspaceHistory,
    locationNeedsLessonRuntime,
    maybeOpenMakeLessonFromUrl,
    bindWorkspaceHistory,
    setExploreAvailability,
    setAtlasStorageNotice,
    getTrustedAtlasSnapshot,
    syncRecoveryAvailability,
    scheduleAtlasSave,
    flushAtlasSave,
    isAtlasEditable,
    canUseSavedViews,
    resetGlobalAtlas,
    applyGlobalAtlasSnapshot,
    applyExploreCommandBatch,
    handleCameraChange,
    handleUserCameraEdit,
    handleRendererContextLost,
    prepareInitialAtlasWorkspace,
    activateInitialAtlasRenderer,
    toggleLessonSceneUnlock,
    resetLessonSceneUnlock,
    syncUnlockedSceneReducedMotion,
    setLessonEditMode,
    syncLessonEditModeUi,
    bindExplore,
    showRendererFallback,
    openBaseLesson,
    openCustomLesson,
    openLocalCandidate,
    saveAndActivateDraftLesson,
    cleanupDraftLessonInStorage,
    getStoredLessonUpdatedAt,
    renameLesson,
    resetBaseLessonOverride,
    deleteCustomLesson,
    performFullReset,
    getActiveLessonDownload,
    captureLessonCheckpoint,
    restoreLessonCheckpoint,
    getActiveLocalAssetNames,
    switchToAtlas,
    switchToActiveLesson,
    closeActiveLesson,
    resetRecoveryOnReducedMotion,
  };
}
