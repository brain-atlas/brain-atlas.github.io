import { EMPTY_VISUAL_OVERLAYS } from '../lesson/parse-lesson.js';
import {
  captureTrustedAtlasSnapshot,
  reconcileUnsynchronizedCameraEdit,
  restoreAtlasAfterLessonEntryFailure,
} from '../ui/atlas-recovery.js';
import { writeAtlasState } from '../ui/atlas-storage.js';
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
import { byId, node } from './dom.js';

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
  app,
  pageScroll,
  getCatalog,
  getLessonLibrary,
  getLessonRuntime,
  ensureLessonRuntime,
  getRendererAdapter,
  isRendererUnavailable,
  setRendererUnavailable,
  getRendererFallbackMessage,
  setRendererFallbackMessage,
  getPanels,
  getDialogs,
  getSavedViews,
  getAssistantPanel,
  getVisuals,
  getLightbox,
  getLessonState,
  setLessonSourceKind,
  setLessonDomMatchesCurrent,
  setControllerNull,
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
  cancelSceneFocusSettlement,
  cancelCueScrollSettlement,
  cancelScrollFrame,
  setSuppressLessonScroll,
  setTopbarStatus,
  setModelStatus,
  showLessonError,
  getFormatCameraPoseYaml,
  getCameraPoseCopySerial,
  incrementCameraPoseCopySerial,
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
  let restoringHistory = false;
  let makeLessonIntentHandled = false;
  const localCandidatesByKey = new Map();
  const localAssetFilesByKey = new Map();
  const inspectionBranchesByKey = new Map();
  let activeLocalAssetUrls = new Map();
  let activeLocalAssetKey = null;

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
    const { lessonSourceKind } = getLessonState();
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
    const { lessonSourceKind } = getLessonState();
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
      rendererAdapter: getRendererAdapter(),
      catalog: getCatalog(),
    });
  }

  function syncRecoveryAvailability({ preservePendingDeletion = false } = {}) {
    const savedViewsAvailable = !isRendererUnavailable() && workspace.mode !== 'lesson' && exploreState?.kind === 'global';
    getSavedViews().syncAvailability(savedViewsAvailable, { preservePendingDeletion });
    getAssistantPanel()?.syncAvailability?.();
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
    if (workspace.mode !== 'atlas' || exploreState?.kind !== 'global' || !getRendererAdapter()) return;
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

  function canUseSavedViews() {
    return workspace.mode === 'atlas' && exploreState?.kind === 'global'
      && exploreState.phase === 'active' && !isRendererUnavailable() && Boolean(getRendererAdapter());
  }

  function resetGlobalAtlas() {
    if (!canUseSavedViews()) return false;
    invalidateAssistantView();
    if (applyGlobalAtlasSnapshot(createAtlasExploreSnapshot(getCatalog()), true, 'Atlas reset to defaults.')) {
      getRendererAdapter()?.clearOptionalRegionCache?.();
      return true;
    }
    return false;
  }

  function applyGlobalAtlasSnapshot(snapshot, fitToStage, announcement, { source = 'manual' } = {}) {
    const rendererAdapter = getRendererAdapter();
    const catalog = getCatalog();
    const panels = getPanels();
    const suppressCameraSave = source === 'assistant';
    let livePrev = unsynchronizedTrustedSnapshot ?? exploreState?.snapshot ?? null;
    if (!unsynchronizedTrustedSnapshot && livePrev && rendererAdapter) {
      try {
        livePrev = captureAtlasSnapshot(livePrev, rendererAdapter.captureRenderedCamera(), catalog);
      } catch {
        // Keep exploreState.snapshot when live camera capture is unavailable.
      }
    }
    if (suppressCameraSave) suppressCameraSaveDepth += 1;
    try {
      if (source !== 'assistant') {
        invalidateAssistantView();
      }
      panels.resetAnatomyInspector();
      rendererAdapter.apply(snapshot);
      rendererAdapter.beginExploreCamera(snapshot.camera, { fitToStage });
      rendererAdapter.syncExplorePanel(createExplorePanelModel(snapshot, catalog));
      panels.renderExploreFidelity(snapshot, []);
      exploreState.snapshot = snapshot;
      workspace.atlas.activeSnapshot = snapshot;
      workspace.atlas.persistentSnapshot = snapshot;
      unsynchronizedTrustedSnapshot = null;
      scheduleAtlasSave();
      flushAtlasSave();
      syncRecoveryAvailability();
      byId('announcer').textContent = announcement;
      return true;
    } catch (error) {
      if (source === 'assistant') {
        console.error('Assistant snapshot restore failed:', error);
        let recoveryFailed = false;
        if (livePrev && rendererAdapter) {
          try {
            rendererAdapter.apply(livePrev);
            rendererAdapter.beginExploreCamera(livePrev.camera, { fitToStage: false });
            rendererAdapter.syncExplorePanel(createExplorePanelModel(livePrev, catalog));
            panels.renderExploreFidelity(livePrev, []);
          } catch {
            recoveryFailed = true;
          }
        }
        if (recoveryFailed && livePrev) {
          unsynchronizedTrustedSnapshot = unsynchronizedTrustedSnapshot ?? livePrev;
        } else if (livePrev && rendererAdapter) {
          unsynchronizedTrustedSnapshot = null;
        }
        syncRecoveryAvailability();
        return recoveryFailed ? { ok: false, recoveryFailed: true } : false;
      }
      failExplore(error);
      return false;
    } finally {
      if (suppressCameraSave) suppressCameraSaveDepth = Math.max(0, suppressCameraSaveDepth - 1);
    }
  }

  function applyExploreCommandBatch(commands, { source = 'manual' } = {}) {
    if (!exploreState || exploreState.phase !== 'active') return false;
    const rendererAdapter = getRendererAdapter();
    const catalog = getCatalog();
    const panels = getPanels();
    const suppressCameraSave = source === 'assistant';
    const prevCanonical = exploreState.snapshot;
    let livePrev = unsynchronizedTrustedSnapshot ?? prevCanonical;
    if (suppressCameraSave) suppressCameraSaveDepth += 1;
    try {
      // Keep the trusted camera pose while unconfirmed so non-camera edits cannot persist an untrusted live camera.
      const renderedCamera = unsynchronizedTrustedSnapshot
        ? unsynchronizedTrustedSnapshot.camera
        : rendererAdapter.captureRenderedCamera();
      if (!unsynchronizedTrustedSnapshot) {
        try {
          livePrev = captureAtlasSnapshot(prevCanonical, renderedCamera, catalog);
        } catch {
          // Keep canonical snapshot if live camera cannot be encoded into snapshot bounds.
        }
      }
      const next = applyExploreCommands(
        prevCanonical,
        commands,
        renderedCamera,
        catalog,
      );
      rendererAdapter.apply(next);
      rendererAdapter.syncExplorePanel(createExplorePanelModel(next, catalog));
      panels.renderExploreFidelity(next, exploreState.includedFidelityIds);
      exploreState.snapshot = next;
      workspace.atlas.activeSnapshot = next;
      if (exploreState.kind === 'global') workspace.atlas.persistentSnapshot = next;
      const hadUnsynchronizedGuard = unsynchronizedTrustedSnapshot !== null;
      unsynchronizedTrustedSnapshot = null;
      scheduleAtlasSave();
      if (source !== 'assistant') {
        invalidateAssistantView();
        if (hadUnsynchronizedGuard) {
          syncRecoveryAvailability({ preservePendingDeletion: true });
        }
      } else {
        syncRecoveryAvailability({ preservePendingDeletion: true });
      }
      return true;
    } catch (error) {
      if (source === 'assistant') {
        console.error('Assistant command batch failed:', error);
        let recoveryFailed = false;
        try {
          rendererAdapter.apply(livePrev);
          rendererAdapter.syncExplorePanel(createExplorePanelModel(livePrev, catalog));
          panels.renderExploreFidelity(livePrev, exploreState.includedFidelityIds);
        } catch {
          recoveryFailed = true;
        }
        if (recoveryFailed) {
          unsynchronizedTrustedSnapshot = unsynchronizedTrustedSnapshot ?? livePrev;
          syncRecoveryAvailability();
          return {
            applied: false,
            code: 'ASSISTANT_APPLY_RECOVERY_FAILED',
            message: 'The viewer failed while applying the command batch and could not confirm complete rollback.',
          };
        }
        unsynchronizedTrustedSnapshot = null;
        syncRecoveryAvailability();
        return false;
      }
      failExplore(error);
      return false;
    } finally {
      if (suppressCameraSave) suppressCameraSaveDepth = Math.max(0, suppressCameraSaveDepth - 1);
    }
  }

  function handleCameraChange() {
    if (suppressCameraSaveDepth === 0 && !unsynchronizedTrustedSnapshot) {
      scheduleAtlasSave();
    }
  }

  function handleUserCameraEdit() {
    const rendererAdapter = getRendererAdapter();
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
        renderExploreFidelity: (snap, fidIds) => getPanels().renderExploreFidelity(snap, fidIds),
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
    const rendererUnavailable = isRendererUnavailable();
    const rendererFallbackMessage = getRendererFallbackMessage();
    clearCameraPoseStatus();
    byId('atlas-storage-controls').hidden = kind !== 'global';
    byId('scene-count').textContent = kind === 'global' ? 'Atlas home' : 'Lesson view in Atlas';
    byId('stage-heading').textContent = kind === 'global' ? 'Complete visual-system atlas' : (scene?.title ?? 'Atlas');
    byId('explore-scene-trigger').hidden = true;
    byId('scene-skip').hidden = true;
    byId('visual-selector').hidden = true;
    clearTransientM2State();
    if (kind === 'global') getRendererAdapter()?.setVisualOverlays?.(EMPTY_VISUAL_OVERLAYS);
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
    getVisuals().show('atlas', 'dominant');
  }

  function prepareInitialAtlasWorkspace() {
    const { navigation } = getLessonState();
    const scene = navigation ? activePresentationScene(navigation.activeIndex) : null;
    const snapshot = workspace.atlas.persistentSnapshot ?? createAtlasExploreSnapshot(getCatalog());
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
    getPanels().renderExploreFidelity(snapshot, []);
    renderAtlasIdentity();
    setModelStatus('Loading 3D anatomy…');
    setExploreAvailability(false);
  }

  function activateInitialAtlasRenderer() {
    const state = exploreState;
    if (!state || state.origin !== 'home') throw new Error('initial Atlas workspace is unavailable');
    const rendererAdapter = getRendererAdapter();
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
    const rendererAdapter = getRendererAdapter();
    const rendererUnavailable = isRendererUnavailable();
    const canReturn = workspace.mode === 'lesson';
    if (exploreState || (!rendererUnavailable && !rendererAdapter) || !['ready', 'fallback'].includes(app.dataset.state)) return;
    const { lesson, navigation, lessonSourceKind } = getLessonState();
    const catalog = getCatalog();
    const scene = activePresentationSceneWithFidelity(navigation.activeIndex);
    const fallbackSnapshot = scene.snapshot;
    const snapshot = createSceneExploreSnapshot(
      rendererAdapter?.capture() ?? fallbackSnapshot,
      rendererAdapter?.captureRenderedCamera() ?? fallbackSnapshot.camera,
      createLessonRuntimeCatalog(catalog, lesson),
    );
    const savedScrollTop = pageScroll.scrollTop;
    getPanels().resetAnatomyInspector();
    if (!byId('fidelity-panel').hidden) getPanels().closeFidelity({ restoreFocus: false });
    cancelSceneFocusSettlement();
    cancelScrollFrame();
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
      getPanels().renderExploreFidelity(snapshot, exploreState.includedFidelityIds);
      exploreState.phase = 'active';
      workspace.phase = rendererUnavailable ? 'fallback' : 'atlas';
      workspace.mode = 'atlas';
      workspace.atlas.kind = 'scene';
      workspace.atlas.activeSnapshot = snapshot;
      unsynchronizedTrustedSnapshot = null;
      renderAtlasIdentity();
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
    const rendererAdapter = getRendererAdapter();
    const { activeCueId, lessonSourceKind } = getLessonState();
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
      updateActivePresentation(state.activeIndex, 'explore-return', { cueId: activeCueId });
      renderLessonIdentity();
    } catch (error) {
      restoreError = error;
    } finally {
      setSuppressLessonScroll(true);
      exploreState = null;
      workspace.phase = restoreError ? 'fallback' : 'lesson';
      workspace.mode = 'lesson';
      unsynchronizedTrustedSnapshot = null;
      invalidateAssistantView();
      pageScroll.scrollTo({ top: state.savedScrollTop, behavior: 'instant' });
      setExploreAvailability(!isRendererUnavailable());
      requestAnimationFrame(() => {
        pageScroll.scrollTo({ top: state.savedScrollTop, behavior: 'instant' });
        setSuppressLessonScroll(false);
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
    const rendererAdapter = getRendererAdapter();
    const catalog = getCatalog();
    const { navigation } = getLessonState();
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
    getPanels().renderExploreFidelity(snapshot, []);
    unsynchronizedTrustedSnapshot = null;
    renderAtlasIdentity();
    invalidateAssistantView();
    setExploreAvailability(!isRendererUnavailable());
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
    const rendererAdapter = getRendererAdapter();
    const catalog = getCatalog();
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
        const branchScene = activePresentationScene(branch.lessonToken.activeIndex);
        const prevKind = exploreState.kind;
        const prevSnapshot = exploreState.snapshot;
        const prevFidelityIds = exploreState.includedFidelityIds;
        const prevAtlasKind = workspace.atlas.kind;
        const prevAtlasActive = workspace.atlas.activeSnapshot;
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
          getPanels().renderExploreFidelity(branch.snapshot, exploreState.includedFidelityIds);
        } catch (error) {
          exploreState.kind = prevKind;
          exploreState.snapshot = prevSnapshot;
          exploreState.includedFidelityIds = prevFidelityIds;
          workspace.atlas.kind = prevAtlasKind;
          workspace.atlas.activeSnapshot = prevAtlasActive;
          failExplore(error);
          return;
        }
        unsynchronizedTrustedSnapshot = null;
        invalidateAssistantView();
        setExploreAvailability(!isRendererUnavailable());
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
    let popstateSerial = 0;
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
    const rendererAdapter = getRendererAdapter();
    const catalog = getCatalog();
    const { navigation } = getLessonState();
    workspace.phase = 'switching';
    workspace.epoch += 1;
    unsynchronizedTrustedSnapshot = null;
    invalidateAssistantView();
    getPanels().resetAnatomyInspector();
    if (!byId('fidelity-panel').hidden) getPanels().closeFidelity({ restoreFocus: false });
    getDialogs().closeAll();
    cancelSceneFocusSettlement();
    cancelScrollFrame();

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
      getPanels().renderExploreFidelity(snapshot, []);
      renderAtlasIdentity();
      getDialogs().renderLessonDrawer();
      writeWorkspaceHistory('atlas', { replace: true });
      const rendererUnavailable = isRendererUnavailable();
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
      const rendererAdapter = getRendererAdapter();
      if (!rendererAdapter || isRendererUnavailable() || workspace.mode !== 'atlas') return;
      const status = byId('camera-pose-status');
      if (!status) return;
      const serial = incrementCameraPoseCopySerial();
      let yaml;
      try {
        yaml = getFormatCameraPoseYaml()(rendererAdapter.captureRenderedCamera());
      } catch {
        if (serial !== getCameraPoseCopySerial()) return;
        status.replaceChildren(document.createTextNode('Camera pose could not be read. Move or reset the camera and try again.'));
        status.hidden = false;
        return;
      }
      const showFallback = () => {
        if (serial !== getCameraPoseCopySerial()) return;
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
        if (serial !== getCameraPoseCopySerial()) return;
        status.replaceChildren(document.createTextNode('Camera pose copied as YAML.'));
        status.hidden = false;
      } catch {
        showFallback();
      }
    });
  }

  function showRendererFallback(message) {
    clearCameraPoseStatus();
    if (exploreState?.origin === 'lesson') exitExplore();
    setRendererUnavailable(true);
    const resolved = resolveAtlasFallbackMessage(message);
    setRendererFallbackMessage(resolved);
    setExploreAvailability(false);
    const { navigation, lessonSourceKind } = getLessonState();
    if (workspace.mode === 'lesson' && navigation) syncSceneTransport(navigation.activeIndex);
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
    const { lesson, presentation, navigation, activeCueId, activeStepId, lessonSourceKind } = getLessonState();
    const rendererAdapter = getRendererAdapter();
    const scene = activePresentationScene(navigation.activeIndex);
    const target = activeCueTarget(scene, activeCueId);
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
    const rendererAdapter = getRendererAdapter();
    const rendererUnavailable = isRendererUnavailable();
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

    const prevState = getLessonState();
    const prevActiveUrls = activeLocalAssetUrls;
    const prevActiveKey = activeLocalAssetKey;
    const prevLessonKey = activeLessonKey;
    const prevSourceKind = prevState.lessonSourceKind;
    const prevWorkspaceMode = workspace.mode;
    const prevWorkspacePhase = workspace.phase;
    const prevWorkspaceLesson = workspace.lesson;
    const prevExploreState = exploreState;
    const prevPersistentSnapshot = workspace.atlas.persistentSnapshot;
    const prevLesson = prevState.lesson;
    const prevPresentation = prevState.presentation;
    const prevNavigation = prevState.navigation;
    const prevActiveCueId = prevState.activeCueId;
    const prevActiveStepId = prevState.activeStepId;
    const prevSelectedVisualId = getVisuals().selectedVisualId;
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
    getLightbox().close({ restoreFocus: false });
    flushAtlasSave();
    workspace.phase = 'switching';
    workspace.epoch += 1;
    const epoch = workspace.epoch;
    const atlasState = exploreState;
    const restoredHomeNames = new Set();
    let nextPersistentSnapshot = prevPersistentSnapshot;
    let prevAtlasLiveSnapshot = prevExploreState?.snapshot ?? null;
    try {
      if (workspace.mode === 'atlas' && atlasState) {
        if (getRendererAdapter()) {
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
      setSuppressLessonScroll(false);
      if (nextUrls !== prevActiveUrls) {
        revokeUrlMap(nextUrls);
      }
      activeLocalAssetUrls = prevActiveUrls;
      activeLocalAssetKey = prevActiveKey;
      activeLessonKey = prevLessonKey;
      setLessonSourceKind(prevSourceKind);
      workspace.mode = prevWorkspaceMode;
      workspace.phase = prevWorkspacePhase;
      workspace.lesson = prevWorkspaceLesson;
      workspace.atlas.persistentSnapshot = prevPersistentSnapshot;
      exploreState = prevExploreState;
      console.error('Lesson workspace activation failed:', error);
      let restoredPrevious = false;
      if (prevWorkspaceMode === 'lesson' && prevWorkspaceLesson?.candidate) {
        try {
          setLessonDomMatchesCurrent(false);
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
          setLessonDomMatchesCurrent(false);
          setControllerNull();
          prevState.restore(prevLesson, prevPresentation, prevNavigation, prevActiveCueId, prevActiveStepId);
          getVisuals().setSelectedVisualId(prevSelectedVisualId);
          const restoredAtlasSnapshot = prevAtlasLiveSnapshot ?? prevExploreState.snapshot;
          prevExploreState.snapshot = restoredAtlasSnapshot;
          workspace.atlas.activeSnapshot = restoredAtlasSnapshot;
          if (prevExploreState.kind === 'global') {
            workspace.atlas.persistentSnapshot = restoredAtlasSnapshot;
          }
          refreshRendererAdapter();
          const rendererAdapter = getRendererAdapter();
          const rendererUnavailable = isRendererUnavailable();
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
            renderExploreFidelity: (snap, fidIds) => getPanels().renderExploreFidelity(snap, fidIds),
            applyExploreCommandBatch,
            applyVisualState: () => {
              if (prevExploreState.kind === 'scene' && prevPresentation && prevNavigation) {
                const prevScene = prevNavigation.activeIndex === -1
                  ? prevPresentation.entryScene
                  : prevPresentation.scenes[prevNavigation.activeIndex];
                const prevTarget = activeCueTarget(prevScene, prevActiveCueId, prevActiveStepId);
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
            renderAtlasIdentity();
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
      return false;
    }
    unsynchronizedTrustedSnapshot = null;
    invalidateAssistantView();
    setExploreAvailability(!isRendererUnavailable());
    getDialogs().renderLessonDrawer();
    const restoreTop = resumeToken?.scrollTop ?? 0;
    setSuppressLessonScroll(true);
    requestAnimationFrame(() => {
      if (workspace.epoch !== epoch || workspace.mode !== 'lesson') return;
      pageScroll.scrollTo({ top: restoreTop, behavior: 'instant' });
      requestAnimationFrame(() => {
        if (workspace.epoch !== epoch || workspace.mode !== 'lesson') return;
        pageScroll.scrollTo({ top: restoreTop, behavior: 'instant' });
        setSuppressLessonScroll(false);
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

  function leaveLessonForAtlas(trigger, { historyAction = 'push' } = {}) {
    if (workspace.mode !== 'lesson' || workspace.phase === 'switching') return;
    const { lesson, navigation, lessonSourceKind } = getLessonState();
    cancelCueScrollSettlement();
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
    const rendererAdapter = getRendererAdapter();
    const currentSnapshot = getTrustedAtlasSnapshot(exploreState.snapshot);
    exploreState.snapshot = currentSnapshot;
    workspace.atlas.activeSnapshot = currentSnapshot;
    if (exploreState.kind === 'global') workspace.atlas.persistentSnapshot = currentSnapshot;
    rendererAdapter.apply(currentSnapshot);
    rendererAdapter.syncExplorePanel(createExplorePanelModel(currentSnapshot, getCatalog()));
    getPanels().renderExploreFidelity(currentSnapshot, exploreState.includedFidelityIds);
    unsynchronizedTrustedSnapshot = null;
    syncRecoveryAvailability();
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
    canUseSavedViews,
    resetGlobalAtlas,
    applyGlobalAtlasSnapshot,
    applyExploreCommandBatch,
    handleCameraChange,
    handleUserCameraEdit,
    prepareInitialAtlasWorkspace,
    activateInitialAtlasRenderer,
    beginExplore,
    exitExplore,
    exitLessonSession,
    bindExplore,
    showRendererFallback,
    openCheckedLesson,
    openLocalCandidate,
    leaveLessonForAtlas,
    returnToLesson,
    resetRecoveryOnReducedMotion,
  };
}
