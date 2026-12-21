import { captureAtlasSnapshot } from './workspace-session.js';

/**
 * Capture the active Atlas snapshot without ever pairing canonical filters with
 * an untrusted live camera after a failed projection/rollback.
 */
export function captureTrustedAtlasSnapshot({
  unsynchronizedTrustedSnapshot = null,
  baseSnapshot = null,
  rendererAdapter = null,
  catalog,
} = {}) {
  if (unsynchronizedTrustedSnapshot) {
    return unsynchronizedTrustedSnapshot;
  }
  if (!baseSnapshot) {
    return null;
  }
  if (!rendererAdapter) {
    return baseSnapshot;
  }
  return captureAtlasSnapshot(baseSnapshot, rendererAdapter.captureRenderedCamera(), catalog);
}

/**
 * Reconcile a confirmed user camera move while an earlier rollback left the
 * view unconfirmed: keep the user's new rendered camera pose and re-project
 * every trusted non-camera setting across renderer, controls, and fidelity.
 */
export function reconcileUnsynchronizedCameraEdit({
  unsynchronizedTrustedSnapshot = null,
  rendererAdapter = null,
  catalog,
  includedFidelityIds = [],
  createExplorePanelModel,
  renderExploreFidelity,
  onSuppressStart = () => {},
  onSuppressEnd = () => {},
} = {}) {
  if (!unsynchronizedTrustedSnapshot) {
    return { reconciled: true, snapshot: null };
  }
  if (!rendererAdapter) {
    return { reconciled: false, snapshot: null };
  }
  onSuppressStart();
  try {
    const liveCamera = rendererAdapter.captureRenderedCamera();
    const snapshot = captureAtlasSnapshot(unsynchronizedTrustedSnapshot, liveCamera, catalog);
    rendererAdapter.apply(snapshot);
    rendererAdapter.syncExplorePanel(createExplorePanelModel(snapshot, catalog));
    renderExploreFidelity(snapshot, includedFidelityIds);
    return { reconciled: true, snapshot };
  } catch (error) {
    return { reconciled: false, snapshot: null, error };
  } finally {
    onSuppressEnd();
  }
}

/**
 * Restore an Atlas workspace after lesson entry fails, tracking DOM reparenting
 * separately from renderer teardown/resize so early throws never release the
 * recovery guard without re-projecting the complete trusted snapshot.
 */
export function restoreAtlasAfterLessonEntryFailure({
  nodesMovedToLesson = false,
  reparentAtlasNodes = () => {},
  restoreAtlasChrome = () => {},
  rendererAdapter = null,
  rendererUnavailable = false,
  snapshot,
  catalog,
  includedFidelityIds = [],
  createExplorePanelModel,
  renderExploreFidelity,
  applyExploreCommandBatch,
  applyVisualState = () => {},
} = {}) {
  try {
    if (nodesMovedToLesson) {
      reparentAtlasNodes();
    }
    restoreAtlasChrome();
    if (rendererAdapter) {
      rendererAdapter.resizeToStage();
      rendererAdapter.apply(snapshot);
      applyVisualState();
      rendererAdapter.beginExploreCamera(snapshot.camera, { fitToStage: false });
      rendererAdapter.setExploreCommandHandler(applyExploreCommandBatch);
      rendererAdapter.syncExplorePanel(createExplorePanelModel(snapshot, catalog));
    } else if (!rendererUnavailable) {
      throw new Error('Atlas renderer adapter unavailable during lesson rollback.');
    }
    renderExploreFidelity(snapshot, includedFidelityIds);
    return { restored: true, synchronized: true };
  } catch (error) {
    return { restored: false, synchronized: false, error };
  }
}
