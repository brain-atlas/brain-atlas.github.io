import { EMPTY_VISUAL_OVERLAYS } from '../lesson/parse-lesson.js';
import {
  captureTrustedAtlasSnapshot,
  reconcileUnsynchronizedCameraEdit,
  restoreAtlasAfterLessonEntryFailure,
} from '../ui/atlas-recovery.js';
import { writeAtlasState } from '../ui/atlas-storage.js';
import { formatCameraPoseYaml } from '../ui/camera-pose.js';
import {
  applyExploreCommands,
  createAtlasExploreSnapshot,
  createExplorePanelModel,
  createSceneExploreSnapshot,
} from '../ui/explore-session.js';
import { createLessonRuntimeCatalog } from '../ui/lesson-runtime-catalog.js';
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
  runtime: { getCatalog, getLessonLibrary, getLessonRuntime, ensureLessonRuntime },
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
  },
  presenter,
}) {
  const workspace = {
    phase: 'booting',
    mode: null,
    epoch: 0,
    atlas: { persistentSnapshot: null, activeSnapshot: null, kind: 'global' },
    lesson: { key: null, sourceKind: null, candidate: null, token: null },
  };
  let exploreState = null;
  let restoredAtlasState = false;
  let atlasSaveTimer = 0;
  let atlasSavePending = false;
  let suppressCameraSaveDepth = 0;
  let unsynchronizedTrustedSnapshot = null;
  let assistantViewRevision = 0;
  let pendingWorkspaceNotice = '';
  let activeLessonKey = null;
  let localLessonSerial = 0;
  let historySerial = 0;
  let popstateSerial = 0;
  let restoringHistory = false;
  let makeLessonIntentHandled = false;
  let cameraPoseCopySerial = 0;
  const localCandidatesByKey = new Map();
  const localAssetFilesByKey = new Map();
  const inspectionBranchesByKey = new Map();
  let activeLocalAssetUrls = new Map();
  let activeLocalAssetKey = null;

  function clearCameraPoseStatus() {
    cameraPoseCopySerial++;
    const status = byId('camera-pose-status');
    if (!status) return;
    status.replaceChildren();
    status.hidden = true;
  }

  function atlasExploreNodeDescriptors() {
    return [
      { name: 'stage', element: document.querySelector('.stage-shell'), mount: byId('atlas-mount') },
      { name: 'controls', element: byId('viewer-console'), mount: byId('atlas-mount') },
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
    if (lessonSourceKind !== 'local' || !activeLessonKey || activeLocalAssetKey !== activeLessonKey) {
      return null;
    }
    return activeLocalAssetUrls;
  }

  function restoreLocalAssetsOnPageShow(refreshRenderedDeclaredAssets) {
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

  function availableSessionKeys() {
    return [...localCandidatesByKey.keys(), ...inspectionBranchesByKey.keys()];
  }

  function workspaceLocationIntent() {
    const lessonLibrary = getLessonLibrary();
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
    const { lessonSourceKind } = presenter.getState();
    if (lessonSourceKind === 'reference') {
      writeWorkspaceHistory('lesson', { checkedLessonId: activeLessonKey.slice('checked:'.length), replace });
    } else {
      writeWorkspaceHistory('lesson', { sessionKey: activeLessonKey, replace });
    }
  }

  function setExploreAvailability(available) {
    const inLesson = workspace.mode === 'lesson';
    const savedViewsAvailable = available && !inLesson && exploreState?.kind === 'global';
    getSavedViews().syncAvailability(savedViewsAvailable);
    const hasLessonSession = workspace.mode === 'atlas' && Boolean(workspace.lesson.token);
    byId('back-to-atlas').hidden = !inLesson;
    byId('explore-scene-trigger').hidden = !available || !inLesson;
    byId('lessons-trigger').hidden = inLesson;
    byId('lesson-import-trigger').hidden = false;
    byId('lesson-session-actions').hidden = !hasLessonSession;
    app.dataset.lessonSession = String(hasLessonSession);
    app.dataset.workspaceMode = workspace.mode;
    getAssistantPanel()?.syncAvailability?.();
  }

  function setAtlasStorageNotice(status) {
    byId('atlas-storage-note').textContent = status === 'unavailable' || status === 'invalid'
      ? 'This browser cannot save Atlas settings. You can keep exploring; changes may be lost on reload.'
      : status === 'discarded'
        ? 'Saved Atlas settings could not be restored. Defaults are in use; new edits will replace them.'
        : 'Atlas settings save in this browser only. Lessons and temporary views are not saved.';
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
      setAtlasStorageNotice(writeAtlasState(() => window.localStorage, snapshot, getCatalog()));
    } catch {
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

    // Preserve any existing trusted baseline; never overwrite it with an untrusted live camera.
    let livePrev = unsynchronizedTrustedSnapshot ?? prevCanonical;
    let renderedCamera = null;
    let resolvedSnapshot = nextSnapshot;
    let committed = false;
    let hadUnsynchronizedGuard = false;

    if (isAssistant) suppressCameraSaveDepth += 1;
    try {
      // Phase 1: fallible projection only (no canonical/storage/guard mutation).
      if (computeSnapshot) {
        renderedCamera = unsynchronizedTrustedSnapshot
          ? unsynchronizedTrustedSnapshot.camera
          : rendererAdapter.captureRenderedCamera();
        if (!unsynchronizedTrustedSnapshot && livePrev) {
          try {
            livePrev = captureAtlasSnapshot(livePrev, renderedCamera, catalog);
          } catch {
            // Keep canonical snapshot if live camera cannot be encoded into snapshot bounds.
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

      // Phase 2: publish canonical state and clear recovery guard only after projection succeeds.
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

    // Post-commit persistence & isolated UI notifications (never roll back a committed view).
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

  function applyExploreCommandBatch(commands, { source = 'manual' } = {}) {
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

  function prepareExploreChrome(kind, scene, canReturn) {
    const rendererUnavailable = isUnavailable();
    const rendererFallbackMessage = getFallbackMessage();
    clearCameraPoseStatus();
    byId('atlas-storage-controls').hidden = kind !== 'global';
    byId('scene-count').textContent = kind === 'global' ? 'Atlas home' : 'Lesson view in Atlas';
    byId('stage-heading').textContent = kind === 'global' ? 'Complete visual-system atlas' : (scene?.title ?? 'Atlas');
    byId('explore-scene-trigger').hidden = true;
    byId('scene-skip').hidden = true;
    byId('visual-selector').hidden = true;
    presenter.clearTransientHighlights();
    if (kind === 'global') getAdapter()?.setVisualOverlays?.(EMPTY_VISUAL_OVERLAYS);
    presenter.renderCascadeBar(null);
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
    getVisuals().show('atlas', 'dominant');
  }

  function prepareInitialAtlasWorkspace() {
    const { navigation } = presenter.getState();
    const scene = navigation ? presenter.activeScene(navigation.activeIndex) : null;
    const snapshot = workspace.atlas.persistentSnapshot ?? createAtlasExploreSnapshot(getCatalog());
    exploreState = {
      phase: 'opening',
      kind: 'global',
      origin: 'home',
      trigger: null,
      activeIndex: navigation?.activeIndex ?? null,
      authoredSnapshot: scene?.snapshot ?? null,
      includedFidelityIds: [],
      visualOverlays: EMPTY_VISUAL_OVERLAYS,
      snapshot,
      savedScrollTop: pageScroll.scrollTop,
      viewerWasOpen: byId('viewer-console').open,
      visualSelectorWasHidden: byId('visual-selector').hidden,
      stageHint: document.querySelector('.stage-hint').textContent,
      homes: atlasExploreNodeDescriptors().map(({ element, name, mount }) => moveExploreNode(element, name, mount)),
    };
    workspace.mode = 'atlas';
    workspace.atlas.kind = 'global';
    workspace.atlas.activeSnapshot = snapshot;
    workspace.atlas.persistentSnapshot = snapshot;
    pageScroll.hidden = true;
    pageScroll.inert = true;
    byId('atlas-workspace').hidden = false;
    prepareExploreChrome('global', scene, false);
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

  function beginExplore(trigger = null) {
    const rendererAdapter = getAdapter();
    const rendererUnavailable = isUnavailable();
    const canReturn = workspace.mode === 'lesson';
    if (exploreState || (!rendererUnavailable && !rendererAdapter) || !['ready', 'fallback'].includes(app.dataset.state)) return;
    const { lesson, navigation, lessonSourceKind } = presenter.getState();
    const catalog = getCatalog();
    const scene = presenter.activeSceneWithFidelity(navigation.activeIndex);
    const fallbackSnapshot = scene.snapshot;
    const snapshot = createSceneExploreSnapshot(
      rendererAdapter?.capture() ?? fallbackSnapshot,
      rendererAdapter?.captureRenderedCamera() ?? fallbackSnapshot.camera,
      createLessonRuntimeCatalog(catalog, lesson),
    );
    const savedScrollTop = pageScroll.scrollTop;
    getPanels().resetAnatomyInspector();
    if (!byId('fidelity-panel').hidden) getPanels().closeFidelity({ restoreFocus: false });
    presenter.cancelSceneFocusSettlement();
    presenter.cancelScrollFrame();
    pageScroll.scrollTo({ top: savedScrollTop, behavior: 'instant' });

    exploreState = {
      phase: 'opening',
      kind: 'scene',
      origin: canReturn ? 'lesson' : 'home',
      trigger,
      activeIndex: navigation.activeIndex,
      authoredSnapshot: scene.snapshot,
      includedFidelityIds: scene.fidelityIds,
      visualOverlays: scene.visualOverlays ?? EMPTY_VISUAL_OVERLAYS,
      snapshot,
      savedScrollTop,
      viewerWasOpen: byId('viewer-console').open,
      visualSelectorWasHidden: byId('visual-selector').hidden,
      stageHint: document.querySelector('.stage-hint').textContent,
      homes: [],
    };
    workspace.phase = 'switching';

    try {
      exploreState.homes = atlasExploreNodeDescriptors().map(({ element, name, mount }) => moveExploreNode(element, name, mount));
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
      getPanels().renderExploreFidelity(snapshot, exploreState.includedFidelityIds, {
        visualOverlays: exploreState.visualOverlays,
      });
      exploreState.phase = 'active';
      workspace.phase = rendererUnavailable ? 'fallback' : 'atlas';
      workspace.mode = 'atlas';
      workspace.atlas.kind = 'scene';
      workspace.atlas.activeSnapshot = snapshot;
      unsynchronizedTrustedSnapshot = null;
      presenter.renderAtlasIdentity();
      invalidateAssistantView();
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
    const rendererAdapter = getAdapter();
    const { activeCueId, lessonSourceKind } = presenter.getState();
    getPanels().resetAnatomyInspector();
    state.phase = 'closing';
    workspace.phase = 'switching';
    let restoreError = null;
    try {
      clearCameraPoseStatus();
      if (!byId('fidelity-panel').hidden) getPanels().closeFidelity({ restoreFocus: false });
      rendererAdapter?.setExploreCommandHandler(null);
      rendererAdapter?.endExplore();
      restoreExploreNodes(state.homes);
      byId('atlas-workspace').hidden = true;
      pageScroll.hidden = false;
      pageScroll.inert = false;
      byId('visual-selector').hidden = state.visualSelectorWasHidden;
      document.querySelector('.stage-hint').textContent = state.stageHint;
      byId('viewer-console').open = state.viewerWasOpen;
      presenter.updateActivePresentation(state.activeIndex, 'explore-return', { cueId: activeCueId });
      presenter.renderLessonIdentity();
    } catch (error) {
      restoreError = error;
    } finally {
      presenter.setSuppressLessonScroll(true);
      exploreState = null;
      workspace.phase = restoreError ? 'fallback' : 'lesson';
      workspace.mode = 'lesson';
      unsynchronizedTrustedSnapshot = null;
      invalidateAssistantView();
      pageScroll.scrollTo({ top: state.savedScrollTop, behavior: 'instant' });
      setExploreAvailability(!isUnavailable());
      requestAnimationFrame(() => {
        pageScroll.scrollTo({ top: state.savedScrollTop, behavior: 'instant' });
        presenter.setSuppressLessonScroll(false);
        presenter.syncScrollDrivenCascade();
        presenter.syncViewportAutoProseLabels();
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

  function failExplore(error, { trustedSnapshot = null } = {}) {
    console.error('Explore mode failed:', error);
    const preservedTrusted = unsynchronizedTrustedSnapshot ?? trustedSnapshot ?? null;
    const inLessonOrigin = exploreState?.origin === 'lesson';
    if (!inLessonOrigin && exploreState?.kind === 'global' && preservedTrusted) {
      exploreState.snapshot = preservedTrusted;
      workspace.atlas.activeSnapshot = preservedTrusted;
      workspace.atlas.persistentSnapshot = preservedTrusted;
    }
    unsynchronizedTrustedSnapshot = null;
    exitExplore();
    showRendererFallback(inLessonOrigin
      ? 'Explore mode could not display the requested 3D state. The readable lesson and Model & sources remain available.'
      : 'The 3D Atlas could not display the requested state. Atlas sources and lessons remain accessible.');
  }

  function showPersistentAtlasState() {
    if (workspace.mode !== 'atlas' || !exploreState) return;
    const catalog = getCatalog();
    const { navigation } = presenter.getState();
    const fitToStage = !workspace.atlas.persistentSnapshot;
    const snapshot = workspace.atlas.persistentSnapshot ?? createAtlasExploreSnapshot(catalog);
    const scene = navigation ? presenter.activeScene(navigation.activeIndex) : null;
    const ok = commitAtlasView({
      source: 'session',
      snapshot,
      kind: 'global',
      includedFidelityIds: [],
      visualOverlays: EMPTY_VISUAL_OVERLAYS,
      persistPersistent: false,
      fitToStage,
      resizeToStage: true,
      beforeApply: () => prepareExploreChrome('global', scene, Boolean(workspace.lesson.token)),
      saveMode: 'none',
      invalidateAssistant: true,
      syncRecovery: false,
    });
    if (!ok) return;
    presenter.renderAtlasIdentity();
    setExploreAvailability(!isUnavailable());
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
    const rendererAdapter = getAdapter();
    const lessonLibrary = getLessonLibrary();
    restoringHistory = true;
    try {
      invalidateAssistantView();
      getDialogs().closeAll();
      getPanels().resetAnatomyInspector();
      if (!byId('fidelity-panel').hidden) getPanels().closeFidelity({ restoreFocus: false });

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
        const branchScene = presenter.activeSceneWithFidelity?.(
          branch.lessonToken.activeIndex,
          branch.lessonToken.activeCueId,
          branch.lessonToken.activeStepId,
        ) ?? presenter.activeScene(branch.lessonToken.activeIndex);
        const branchFidelityIds = branch.includedFidelityIds ?? branchScene?.fidelityIds ?? [];
        const branchOverlays = branch.visualOverlays ?? branchScene?.visualOverlays ?? EMPTY_VISUAL_OVERLAYS;
        const ok = commitAtlasView({
          source: 'history',
          snapshot: branch.snapshot,
          kind: 'scene',
          includedFidelityIds: branchFidelityIds,
          visualOverlays: branchOverlays,
          fitToStage: null,
          resizeToStage: true,
          beforeApply: () => prepareExploreChrome('scene', branchScene, Boolean(workspace.lesson.token)),
          saveMode: 'none',
          invalidateAssistant: false,
          syncRecovery: false,
        });
        if (!ok) return;
        setExploreAvailability(!isUnavailable());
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

  function exitLessonSession() {
    if (workspace.mode !== 'atlas' || workspace.phase === 'switching'
      || !workspace.lesson.token || !exploreState) return;
    const rendererAdapter = getAdapter();
    const catalog = getCatalog();
    const { navigation } = presenter.getState();
    workspace.phase = 'switching';
    workspace.epoch += 1;
    unsynchronizedTrustedSnapshot = null;
    invalidateAssistantView();
    getPanels().resetAnatomyInspector();
    if (!byId('fidelity-panel').hidden) getPanels().closeFidelity({ restoreFocus: false });
    getDialogs().closeAll();
    presenter.cancelSceneFocusSettlement();
    presenter.cancelScrollFrame();

    revokeLocalAssetUrls();
    activeLocalAssetKey = null;
    localAssetFilesByKey.clear();
    localCandidatesByKey.clear();
    inspectionBranchesByKey.clear();
    workspace.lesson = { key: null, sourceKind: null, candidate: null, token: null };
    const snapshot = createAtlasExploreSnapshot(catalog);
    const scene = navigation ? presenter.activeScene(navigation.activeIndex) : null;
    exploreState.kind = 'global';
    exploreState.origin = 'home';
    exploreState.trigger = null;
    exploreState.includedFidelityIds = [];
    exploreState.visualOverlays = EMPTY_VISUAL_OVERLAYS;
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
      getPanels().renderExploreFidelity(snapshot, [], { visualOverlays: EMPTY_VISUAL_OVERLAYS });
      presenter.renderAtlasIdentity();
      getDialogs().renderLessonDrawer();
      writeWorkspaceHistory('atlas', { replace: true });
      const rendererUnavailable = isUnavailable();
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
      const rendererAdapter = getAdapter();
      if (!rendererAdapter || isUnavailable() || workspace.mode !== 'atlas') return;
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
    const resolved = resolveAtlasFallbackMessage(fallbackMessage);
    setAvailability({ unavailable: true, contextLost: true, fallbackMessage: resolved });
    onAfterAvailabilityChange?.();
    setExploreAvailability(false);
  }

  function showRendererFallback(message) {
    clearCameraPoseStatus();
    if (exploreState?.origin === 'lesson') exitExplore();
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
    byId('viewer-console').hidden = true;
    document.querySelector('.stage-hint').hidden = true;
    setModelStatus();
    setTopbarStatus(workspace.mode === 'lesson' && lessonSourceKind === 'local' ? 'Local lesson · not saved' : '');
    workspace.phase = 'fallback';
    app.dataset.state = 'fallback';
  }

  function captureCurrentLessonToken() {
    const { lesson, presentation, navigation, activeCueId, activeStepId, lessonSourceKind } = presenter.getState();
    const rendererAdapter = getAdapter();
    const scene = presenter.activeScene(navigation.activeIndex);
    const target = presenter.activeCueTarget(scene, activeCueId);
    const runtimeCatalog = createLessonRuntimeCatalog(getCatalog(), lesson);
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
      selectedVisualId: getVisuals().selectedVisualId,
      snapshot,
      renderedCamera,
      focusTarget: 'back-to-atlas',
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
    document.querySelector('.stage-hint').textContent = state.stageHint;
    byId('viewer-console').open = state.viewerWasOpen;
    rendererAdapter?.resizeToStage();
  }

  function captureLessonEntryCheckpoint() {
    const prevState = presenter.getState();
    const prevExploreState = exploreState;
    const prevAtlasScene = prevExploreState?.kind === 'scene'
      && prevState.lesson && prevState.presentation && prevState.navigation
      ? presenter.activeSceneWithFidelity(prevState.navigation.activeIndex)
      : null;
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
      prevWorkspaceMode: workspace.mode,
      prevWorkspacePhase: workspace.phase,
      prevWorkspaceLesson: workspace.lesson,
      prevExploreState,
      prevPersistentSnapshot: workspace.atlas.persistentSnapshot,
      prevSelectedVisualId: getVisuals().selectedVisualId,
      prevAtlasScene,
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
      prevWorkspaceMode,
      prevWorkspacePhase,
      prevWorkspaceLesson,
      prevExploreState,
      prevPersistentSnapshot,
      prevSelectedVisualId,
      prevAtlasScene,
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
    workspace.mode = prevWorkspaceMode;
    workspace.phase = prevWorkspacePhase;
    workspace.lesson = prevWorkspaceLesson;
    workspace.atlas.persistentSnapshot = prevPersistentSnapshot;
    exploreState = prevExploreState;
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
        if (prevExploreState.kind === 'global') {
          workspace.atlas.persistentSnapshot = restoredAtlasSnapshot;
        }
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
            prepareExploreChrome(prevExploreState.kind, prevAtlasScene, prevExploreState.origin === 'lesson');
            byId('viewer-console').open = prevExploreState.viewerWasOpen;
          },
          rendererAdapter,
          rendererUnavailable,
          snapshot: restoredAtlasSnapshot,
          catalog: getCatalog(),
          includedFidelityIds: prevExploreState.kind === 'scene' ? (prevExploreState.includedFidelityIds ?? []) : [],
          createExplorePanelModel,
          renderExploreFidelity: (snap, fidIds) => getPanels().renderExploreFidelity(snap, fidIds, {
            visualOverlays: prevExploreState.kind === 'scene'
              ? (prevExploreState.visualOverlays ?? EMPTY_VISUAL_OVERLAYS)
              : EMPTY_VISUAL_OVERLAYS,
          }),
          applyExploreCommandBatch,
          applyVisualState: () => {
            if (prevExploreState.kind === 'scene' && prevState.presentation && prevState.navigation) {
              const prevScene = prevState.navigation.activeIndex === -1
                ? prevState.presentation.entryScene
                : prevState.presentation.scenes[prevState.navigation.activeIndex];
              const prevTarget = presenter.activeCueTarget(prevScene, prevState.activeCueId, prevState.activeStepId);
              rendererAdapter.setSelectionTiers?.(prevTarget?.selectionTiers?.secondary ?? []);
              rendererAdapter.setVisualOverlays?.(prevTarget?.visualOverlays ?? EMPTY_VISUAL_OVERLAYS);
            } else if (prevExploreState.kind === 'global') {
              rendererAdapter.setSelectionTiers?.([]);
              rendererAdapter.setVisualOverlays?.(EMPTY_VISUAL_OVERLAYS);
            }
          },
        });
        if (outcome.restored && outcome.synchronized) {
          unsynchronizedTrustedSnapshot = null;
          presenter.renderAtlasIdentity();
          setTopbarStatus(prevExploreState.origin === 'lesson' && prevSourceKind === 'local' ? 'Local lesson · not saved' : '');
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
    focus = true,
    historyAction = 'push',
    stagedLocalUrls = null,
    stagedLocalFiles = undefined,
    replaceLocalSession = false,
  } = {}) {
    if (!candidate || workspace.phase === 'switching') return false;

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
          if (atlasState.kind === 'global') {
            nextPersistentSnapshot = prevAtlasLiveSnapshot;
          }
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
      workspace.lesson = { key, sourceKind, candidate, token: resumeToken };
      let resolvedTargetIdx = null;
      if (typeof targetSceneId === 'string' && targetSceneId) {
        if (candidate.presentation?.entryScene?.id === targetSceneId) {
          resolvedTargetIdx = -1;
        } else {
          const foundIdx = candidate.presentation?.scenes?.findIndex((s) => s.id === targetSceneId) ?? -1;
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
        initialIndex: resumeToken?.activeIndex ?? (resolvedTargetIdx !== null && resolvedTargetIdx >= 0 ? resolvedTargetIdx : null),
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
    getDialogs().renderLessonDrawer();
    let scrollTargetIdx = null;
    if (!resumeToken) {
      if (typeof targetSceneId === 'string' && targetSceneId) {
        if (candidate.presentation?.entryScene?.id === targetSceneId) {
          scrollTargetIdx = -1;
        } else {
          const foundIdx = candidate.presentation?.scenes?.findIndex((s) => s.id === targetSceneId) ?? -1;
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
    const restoreTop = resumeToken?.scrollTop ?? 0;
    presenter.setSuppressLessonScroll(true);
    requestAnimationFrame(() => {
      if (workspace.epoch !== epoch || workspace.mode !== 'lesson') return;
      if (scrollTargetIdx !== null && scrollTargetIdx >= 0) {
        const card = pageScroll.querySelector(`.lesson-scene[data-scene-index="${scrollTargetIdx}"]`);
        if (card) {
          card.scrollIntoView({ behavior: 'instant', block: 'start' });
        } else {
          pageScroll.scrollTo({ top: restoreTop, behavior: 'instant' });
        }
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
        presenter.setSuppressLessonScroll(false);
        presenter.syncScrollDrivenCascade();
        presenter.syncViewportAutoProseLabels();
        if (focus) byId('back-to-atlas').focus({ preventScroll: true });
      });
    });
    byId('announcer').textContent = resumeToken
      ? `Returned to ${candidate.lesson.title}.`
      : `Opened ${sourceKind === 'local' ? 'local ' : ''}lesson: ${candidate.lesson.title}.`;
    return true;
  }

  function openCheckedLesson(id, { resume = false } = {}) {
    const candidate = getLessonLibrary().find((record) => record.id === id)?.candidate;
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
        kind: exploreState?.kind ?? 'global',
        origin: exploreState?.origin ?? 'home',
        snapshot: trustedSnap,
        includedFidelityIds: [...(exploreState?.includedFidelityIds ?? [])],
        visualOverlays: exploreState?.visualOverlays ?? EMPTY_VISUAL_OVERLAYS,
        lessonSession: workspace.lesson?.token ? { ...workspace.lesson } : null,
        lessonAttachedFiles:
          workspace.lesson?.token && workspace.lesson.key && localAssetFilesByKey.has(workspace.lesson.key)
            ? new Map(localAssetFilesByKey.get(workspace.lesson.key))
            : null,
        lessonLocalCandidate:
          workspace.lesson?.token && workspace.lesson.key
            ? (localCandidatesByKey.get(workspace.lesson.key) ?? null)
            : null,
        inspectionBranches: new Map(inspectionBranchesByKey),
        persistentSnapshot: workspace.atlas.persistentSnapshot
          ? structuredClone(workspace.atlas.persistentSnapshot)
          : null,
      };
    }
    const attached = activeLessonKey && localAssetFilesByKey.has(activeLessonKey)
      ? new Map(localAssetFilesByKey.get(activeLessonKey))
      : null;
    return {
      mode: 'lesson',
      lessonKey: activeLessonKey,
      sourceKind: presenter.getState().lessonSourceKind,
      candidate: workspace.lesson.candidate,
      resumeToken: captureCurrentLessonToken(),
      attachedFiles: attached,
    };
  }

  function updateLocalLessonDraft(candidate, {
    targetSceneId = null,
    targetSceneIndex = null,
    preserveAssistantSession = true,
    attachedFiles = null,
  } = {}) {
    if (!candidate || workspace.phase === 'switching') {
      return { ok: false, message: 'The viewer is currently switching modes. Wait a moment and retry.' };
    }
    const files = attachedFiles
      ?? (activeLessonKey && localAssetFilesByKey.has(activeLessonKey)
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
    const key = `local:${++localLessonSerial}`;
    const opened = openLessonCandidate(candidate, {
      key,
      sourceKind: 'local',
      stagedLocalUrls: stagedUrls,
      stagedLocalFiles: files,
      replaceLocalSession: true,
      preserveAssistantSession,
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
    return { ok: true, key };
  }

  function restoreLessonCheckpoint(checkpoint, { preserveAssistantSession = true } = {}) {
    if (!checkpoint || workspace.phase === 'switching') return false;
    if (checkpoint.mode === 'atlas') {
      if (workspace.mode === 'lesson') {
        leaveLessonForAtlas(undefined, { historyAction: 'none' });
      }
      if (workspace.mode !== 'atlas' || !exploreState) return false;
      revokeLocalAssetUrls();
      activeLocalAssetKey = null;
      localAssetFilesByKey.clear();
      localCandidatesByKey.clear();
      inspectionBranchesByKey.clear();
      workspace.lesson = checkpoint.lessonSession
        ? { ...checkpoint.lessonSession }
        : { key: null, sourceKind: null, candidate: null, token: null };
      if (checkpoint.lessonSession?.token) {
        if (checkpoint.inspectionBranches) {
          for (const [bKey, bVal] of checkpoint.inspectionBranches.entries()) {
            inspectionBranchesByKey.set(bKey, bVal);
          }
        }
        if (checkpoint.lessonSession.sourceKind === 'local' && checkpoint.lessonSession.key) {
          if (checkpoint.lessonLocalCandidate) {
            localCandidatesByKey.set(checkpoint.lessonSession.key, checkpoint.lessonLocalCandidate);
          }
          if (checkpoint.lessonAttachedFiles) {
            const restoredFiles = new Map(checkpoint.lessonAttachedFiles);
            localAssetFilesByKey.set(checkpoint.lessonSession.key, restoredFiles);
            if (restoredFiles.size > 0) {
              try {
                activeLocalAssetUrls = stageLocalAssetUrls(restoredFiles);
                activeLocalAssetKey = checkpoint.lessonSession.key;
              } catch (err) {
                console.error('Failed to restore local companion image URLs:', err);
              }
            }
          }
        }
      }
      if (checkpoint.persistentSnapshot) {
        workspace.atlas.persistentSnapshot = checkpoint.persistentSnapshot;
      }
      const targetSnapshot = checkpoint.snapshot
        ?? workspace.atlas.persistentSnapshot
        ?? createAtlasExploreSnapshot(getCatalog());
      const targetKind = checkpoint.kind ?? 'global';
      const hasLesson = Boolean(checkpoint.lessonSession?.token);
      const ok = commitAtlasView({
        source: 'session',
        snapshot: targetSnapshot,
        kind: targetKind,
        includedFidelityIds: checkpoint.includedFidelityIds ?? [],
        visualOverlays: checkpoint.visualOverlays ?? EMPTY_VISUAL_OVERLAYS,
        persistPersistent: false,
        fitToStage: null,
        resizeToStage: true,
        beforeApply: () => prepareExploreChrome(targetKind, null, hasLesson),
        saveMode: 'none',
        invalidateAssistant: !preserveAssistantSession,
        syncRecovery: false,
      });
      if (!ok) return false;
      exploreState.origin = checkpoint.origin ?? (hasLesson ? 'lesson' : 'home');
      presenter.renderAtlasIdentity();
      getDialogs().renderLessonDrawer();
      writeWorkspaceHistory('atlas', { replace: true, force: true });
      setTopbarStatus(hasLesson && checkpoint.lessonSession?.sourceKind === 'local' ? 'Local lesson · not saved' : '');
      setExploreAvailability(!isUnavailable());
      return true;
    }
    if (checkpoint.mode !== 'lesson' || !checkpoint.candidate) return false;
    if (checkpoint.sourceKind === 'reference') {
      const opened = openLessonCandidate(checkpoint.candidate, {
        key: checkpoint.lessonKey,
        sourceKind: 'reference',
        resumeToken: checkpoint.resumeToken ?? null,
        preserveAssistantSession,
        focus: false,
        historyAction: 'replace',
      });
      if (opened) {
        localCandidatesByKey.clear();
        localAssetFilesByKey.clear();
        inspectionBranchesByKey.clear();
      }
      return opened;
    }
    const files = checkpoint.attachedFiles ? new Map(checkpoint.attachedFiles) : new Map();
    let stagedUrls;
    try {
      stagedUrls = stageLocalAssetUrls(files);
    } catch {
      return false;
    }
    const key = checkpoint.lessonKey || `local:${++localLessonSerial}`;
    const opened = openLessonCandidate(checkpoint.candidate, {
      key,
      sourceKind: 'local',
      resumeToken: checkpoint.resumeToken ?? null,
      stagedLocalUrls: stagedUrls,
      stagedLocalFiles: files,
      replaceLocalSession: true,
      preserveAssistantSession,
      focus: false,
      historyAction: 'replace',
    });
    if (!opened) revokeUrlMap(stagedUrls);
    return opened;
  }

  function leaveLessonForAtlas(trigger, { historyAction = 'push' } = {}) {
    if (workspace.mode !== 'lesson' || workspace.phase === 'switching') return;
    const { lesson, navigation, lessonSourceKind } = presenter.getState();
    presenter.cancelCueScrollSettlement();
    getLightbox().close({ restoreFocus: false });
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
    getDialogs().renderLessonDrawer();
    beginExplore(trigger);
    if (workspace.mode === 'atlas' && historyAction !== 'none') {
      const sessionKey = `inspect:${++localLessonSerial}`;
      inspectionBranchesByKey.clear();
      inspectionBranchesByKey.set(sessionKey, {
        lessonKey: workspace.lesson.key,
        snapshot: exploreState.snapshot,
        lessonToken: workspace.lesson.token,
        includedFidelityIds: [...(exploreState.includedFidelityIds ?? [])],
        visualOverlays: exploreState.visualOverlays ?? EMPTY_VISUAL_OVERLAYS,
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
    beginExplore,
    exitLessonSession,
    bindExplore,
    showRendererFallback,
    openCheckedLesson,
    openLocalCandidate,
    updateLocalLessonDraft,
    captureLessonCheckpoint,
    restoreLessonCheckpoint,
    getActiveLocalAssetNames,
    leaveLessonForAtlas,
    returnToLesson,
    resetRecoveryOnReducedMotion,
  };
}
