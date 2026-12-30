import { splitEntityHemiRef } from '../shared/utils.js';
import { isCascadeAdvancing } from './camera-controller.js';

export function createLessonMaterialBindings({
  materialController,
  visibilityRegistry,
  picker,
  labels,
  getCatalog = () => null,
  getMarkerObjectsById = () => ({}),
  landmarkMarkersById = {},
  syncTransientLessonLabels = () => {},
  requestRender = () => {},
  onPanelCutaway = () => {},
  onPanelTissue = () => {},
} = {}) {
  let hoveredLabel = null;
  let externalInspectableHighlightId = null;
  let activeProseHighlight = null;
  let pendingDisplayTarget = null;
  let pendingMarkerFadeIn = false;

  function restoreExternalPickerHighlight() {
    const fallbackHemi = (
      externalInspectableHighlightId
      && externalInspectableHighlightId === picker.hoveredId
    ) ? picker.hoveredHemi : null;
    picker.setHighlight(externalInspectableHighlightId, { hemi: fallbackHemi });
  }

  function cancelLabelHover() {
    hoveredLabel = null;
    materialController.clearInspectionSource('labelHover');
    materialController.clearMarkerHighlightSource('labelHover');
    restoreExternalPickerHighlight();
    labels.refreshHighlights();
  }

  function onLabelHover(label) {
    if (!label) {
      cancelLabelHover();
      requestRender();
      return;
    }
    hoveredLabel = label;
    materialController.clearInspectionSource('labelHover');
    materialController.clearMarkerHighlightSource('labelHover');
    const catalog = picker.catalog ?? getCatalog();
    const inspectableId = label.inspectable
      ?? (catalog?.inspectablesById?.[label.owner] ? label.owner : null);
    if (inspectableId) {
      picker.setHighlight(inspectableId, { hemi: label.hemi ?? null });
    } else {
      restoreExternalPickerHighlight();
      const markersById = getMarkerObjectsById();
      if (label.markerId && markersById[label.markerId]) {
        materialController.setMarkerHighlightSource('labelHover', markersById[label.markerId], true);
      } else {
        const ownerEntity = catalog?.entitiesById?.[label.owner];
        const ownerObj = ownerEntity
          ? visibilityRegistry.resolveEntityObjects(ownerEntity)[0]
          : null;
        if (ownerObj) {
          if (label.hemi && ownerObj.children?.some((child) => child.userData?.hemi === 'L' || child.userData?.hemi === 'R')) {
            materialController.setInspectionSource('labelHover', ownerObj, {
              hemiFactors: {
                L: label.hemi === 'L' ? 2.4 : 1,
                R: label.hemi === 'R' ? 2.4 : 1,
              },
            });
          } else {
            materialController.setInspectionSource('labelHover', ownerObj, { factor: 2.4 });
          }
        }
      }
    }
    labels.refreshHighlights();
    requestRender();
  }

  function setInspectableHighlight(id) {
    externalInspectableHighlightId = id;
    if (!hoveredLabel) {
      restoreExternalPickerHighlight();
    }
    labels.refreshHighlights();
  }

  function resetForAdapter(catalog) {
    externalInspectableHighlightId = null;
    hoveredLabel = null;
    activeProseHighlight = null;
    pendingDisplayTarget = null;
    pendingMarkerFadeIn = false;
    picker.configure(catalog);
    materialController.resetAxis('inspection');
    materialController.resetAxis('cascade');
    materialController.clearDisplayTransition();
    materialController.initDisplayState({
      cutawayPosition: materialController.currentCutawayPosition,
      tissueOpacity: materialController.currentTissueOpacity,
      selectionFactors: Object.freeze({}),
    });
  }

  function beginApplyDisplayBatch() {
    pendingDisplayTarget = {
      cutawayPosition: materialController.targetCutawayPosition,
      tissueOpacity: materialController.targetTissueOpacity,
      selectionFactors: materialController.targetSelectionFactors,
    };
    pendingMarkerFadeIn = false;
  }

  function markPendingMarkerFadeIn(flag) {
    pendingMarkerFadeIn = Boolean(flag);
  }

  function commitApplyDisplayBatch({
    startTime,
    now = startTime,
    durationMs = 0,
    reducedMotion = false,
    currentMarkerOpacity = 1,
  } = {}) {
    if (!pendingDisplayTarget) return null;
    materialController.beginDisplayTransition({
      toCutaway: pendingDisplayTarget.cutawayPosition,
      toTissueOpacity: pendingDisplayTarget.tissueOpacity,
      toMarkerOpacity: 1,
      toSelectionFactors: pendingDisplayTarget.selectionFactors,
      currentMarkerOpacity: pendingMarkerFadeIn ? 0 : currentMarkerOpacity,
      startTime,
      durationMs,
      reducedMotion,
    });
    return materialController.updateDisplayTransition(now);
  }

  function endApplyDisplayBatch() {
    pendingDisplayTarget = null;
    pendingMarkerFadeIn = false;
  }

  function setCutaway(position) {
    if (pendingDisplayTarget) {
      pendingDisplayTarget.cutawayPosition = position;
    } else {
      materialController.overrideCutaway(position);
    }
    onPanelCutaway(position);
  }

  function setMaterial(tissueOpacity) {
    if (pendingDisplayTarget) {
      pendingDisplayTarget.tissueOpacity = tissueOpacity;
    } else {
      materialController.overrideTissueOpacity(tissueOpacity);
    }
    onPanelTissue(tissueOpacity);
  }

  function setSelection(value, factors) {
    labels.setSelection(value);
    labels.bumpGeometryRevision();
    if (pendingDisplayTarget) {
      pendingDisplayTarget.selectionFactors = factors;
    } else {
      materialController.overrideSelectionFactors(factors);
    }
  }

  function setSelectionTiers(factors) {
    if (pendingDisplayTarget) {
      pendingDisplayTarget.selectionFactors = factors;
    } else {
      materialController.overrideSelectionFactors(factors);
    }
  }

  function setProseHighlight(target = null, labelText = null) {
    materialController.clearInspectionSource('prose');
    materialController.clearMarkerHighlightSource('prose');
    if (!target) {
      activeProseHighlight = null;
      syncTransientLessonLabels();
      labels.refreshHighlights();
      requestRender();
      return;
    }
    activeProseHighlight = {
      target,
      labelText: typeof labelText === 'string' && labelText ? labelText : null,
    };
    const markersById = getMarkerObjectsById();
    if (markersById[target]) {
      materialController.setMarkerHighlightSource('prose', markersById[target], true);
    } else {
      const catalog = getCatalog() ?? picker.catalog;
      const inspectable = catalog?.inspectablesById?.[target];
      const { entityId, hemi } = inspectable
        ? { entityId: inspectable.entity, hemi: null }
        : splitEntityHemiRef(target);
      const entity = catalog?.entitiesById?.[entityId];
      if (inspectable?.renderer?.kind === 'landmark') {
        const markerMesh = landmarkMarkersById[inspectable.renderer.id];
        if (markerMesh) {
          materialController.setInspectionSource('prose', markerMesh, { factor: 2.4 });
        }
      } else if (entity) {
        for (const ownerObj of visibilityRegistry.resolveEntityObjects(entity)) {
          if (hemi && ownerObj.children?.some((child) => child.userData?.hemi === 'L' || child.userData?.hemi === 'R')) {
            materialController.setInspectionSource('prose', ownerObj, {
              hemiFactors: {
                L: hemi === 'L' ? 2.4 : 1,
                R: hemi === 'R' ? 2.4 : 1,
              },
            });
          } else {
            materialController.setInspectionSource('prose', ownerObj, { factor: 2.4 });
          }
        }
      }
    }
    syncTransientLessonLabels();
    labels.refreshHighlights();
    requestRender();
  }

  function reapplyMarkerHighlights() {
    const markersById = getMarkerObjectsById();
    if (activeProseHighlight?.target && markersById[activeProseHighlight.target]) {
      materialController.setMarkerHighlightSource('prose', markersById[activeProseHighlight.target], true);
    }
    if (hoveredLabel?.markerId && markersById[hoveredLabel.markerId]) {
      materialController.setMarkerHighlightSource('labelHover', markersById[hoveredLabel.markerId], true);
    }
  }

  function clearCascadeMaterialFactors() {
    materialController.resetAxis('cascade');
  }

  function shouldTickCascade(cascadeState) {
    return isCascadeAdvancing(cascadeState);
  }

  return {
    cancelLabelHover,
    onLabelHover,
    setInspectableHighlight,
    resetForAdapter,
    beginApplyDisplayBatch,
    markPendingMarkerFadeIn,
    commitApplyDisplayBatch,
    endApplyDisplayBatch,
    setCutaway,
    setMaterial,
    setSelection,
    setSelectionTiers,
    setProseHighlight,
    reapplyMarkerHighlights,
    clearCascadeMaterialFactors,
    shouldTickCascade,
    get hoveredLabel() { return hoveredLabel; },
    get externalInspectableHighlightId() { return externalInspectableHighlightId; },
    get activeProseHighlight() { return activeProseHighlight; },
    get isBatchingDisplay() { return Boolean(pendingDisplayTarget); },
    get pendingMarkerFadeIn() { return pendingMarkerFadeIn; },
  };
}
