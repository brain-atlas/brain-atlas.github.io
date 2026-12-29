import { createDisplayTransition, sampleDisplayTransition } from '../ui/display-transition.js';

export const MATERIAL_AXES = Object.freeze({
  selection: Object.freeze(['lessonSelectionFactor', 'lessonSelectionHemiFactors']),
  visibility: Object.freeze(['lessonVisibilityFactor', null]),
  inspection: Object.freeze(['lessonInspectionFactor', 'lessonInspectionHemiFactors']),
  cascade: Object.freeze(['lessonCascadeFactor', 'lessonCascadeHemiFactors']),
});

const INSPECTION_SOURCES = new Set(['picker', 'labelHover', 'prose']);
const MARKER_HIGHLIGHT_SOURCES = new Set(['prose', 'labelHover']);

function assertAxis(axis) {
  const entry = MATERIAL_AXES[axis];
  if (!entry) throw new RangeError(`unknown material factor axis: ${axis}`);
  return entry;
}

function assertInspectionSource(source) {
  if (!INSPECTION_SOURCES.has(source)) {
    throw new RangeError(`unknown inspection source: ${source}`);
  }
}

function assertMarkerHighlightSource(source) {
  if (!MARKER_HIGHLIGHT_SOURCES.has(source)) {
    throw new RangeError(`unknown marker highlight source: ${source}`);
  }
}

function forEachMaterial(node, callback) {
  const materials = Array.isArray(node?.material) ? node.material : [node?.material];
  for (const material of materials) {
    if (material) callback(material);
  }
}

function traverseNodeMaterials(object, callback) {
  if (!object) return;
  if (typeof object.traverse === 'function') {
    object.traverse((node) => forEachMaterial(node, callback));
  } else {
    forEachMaterial(object, callback);
  }
}

function freezeSelectionFactors(factors) {
  return Object.freeze({ ...(factors && typeof factors === 'object' ? factors : {}) });
}

function pinTransitionAxis(transition, axisKey, value) {
  if (!transition) return null;
  return Object.freeze({
    ...transition,
    from: Object.freeze({ ...transition.from, [axisKey]: value }),
    to: Object.freeze({ ...transition.to, [axisKey]: value }),
  });
}

export function createMaterialController({
  brainMat = null,
  swmPoints = null,
  getSwmPoints = null,
  syncBrainTransparency = () => {},
  onTractNonVisibilityChange = () => {},
  syncMarkerMaterialOpacity = () => {},
  applyCutaway = () => {},
  applyTissueOpacity = () => {},
  applyMarkerGroupOpacity = () => {},
  applySelectionFactors = () => {},
  onCutawayVisualStep = () => {},
} = {}) {
  const touchedByAxis = new Map(
    Object.keys(MATERIAL_AXES).map((axis) => [axis, new Set()]),
  );
  const inspectionBySource = new Map(
    [...INSPECTION_SOURCES].map((source) => [source, new Map()]),
  );
  const markerHighlightBySource = new Map(
    [...MARKER_HIGHLIGHT_SOURCES].map((source) => [source, new Set()]),
  );
  const touchedMarkersByHighlight = new Set();
  const cascadeTouchedMarkers = new Set();

  let currentCutawayPosition = 0;
  let targetCutawayPosition = 0;
  let currentTissueOpacity = 0.16;
  let targetTissueOpacity = 0.16;
  let currentSelectionFactors = Object.freeze({});
  let targetSelectionFactors = Object.freeze({});
  let displayTransition = null;

  function applyMaterialOpacity(material) {
    if (!material) return;
    const userData = (material.userData ??= {});
    const selection = userData.lessonSelectionFactor ?? 1;
    const visibility = userData.lessonVisibilityFactor ?? 1;
    const inspection = userData.lessonInspectionFactor ?? 1;
    const cascade = userData.lessonCascadeFactor ?? 1;
    const factor = selection * visibility * inspection * cascade;
    if (material.uniforms?.uOpacity) {
      userData.lessonBaseUniformOpacity ??= material.uniforms.uOpacity.value;
      material.uniforms.uOpacity.value = Math.min(1, userData.lessonBaseUniformOpacity * factor);
    } else {
      userData.lessonBaseOpacity ??= material.opacity;
      material.opacity = Math.min(1, userData.lessonBaseOpacity * factor);
      if (material === brainMat) syncBrainTransparency();
    }
  }

  function applyFactorToSubtree(object, axis, factor) {
    const [key] = assertAxis(axis);
    if (!object) return;
    object.userData ??= {};
    object.userData[key] = factor;
    if (object.userData.stream !== undefined && axis !== 'visibility') {
      onTractNonVisibilityChange();
    }
    traverseNodeMaterials(object, (material) => {
      material.userData ??= {};
      material.userData[key] = factor;
      applyMaterialOpacity(material);
    });
  }

  function setFactor(object, axis, factor) {
    const [, hemiKey] = assertAxis(axis);
    if (!object) return;
    applyFactorToSubtree(object, axis, factor);
    if (factor === 1 && (!hemiKey || !object.userData?.[hemiKey])) {
      touchedByAxis.get(axis).delete(object);
    } else {
      touchedByAxis.get(axis).add(object);
    }
  }

  function clearSubtreeAxisState(object, key, hemiKey) {
    if (!object) return;
    object.userData ??= {};
    object.userData[key] = 1;
    if (hemiKey) {
      object.userData[hemiKey] = null;
      object.userData[`${hemiKey}NonHemi`] = null;
    }
    forEachMaterial(object, (material) => {
      material.userData ??= {};
      material.userData[key] = 1;
      applyMaterialOpacity(material);
    });
    for (const child of object.children ?? []) {
      clearSubtreeAxisState(child, key, hemiKey);
    }
  }

  function setHemiFactors(object, axis, factorsByHemi, { nonHemiFactor = 1 } = {}) {
    const [key, hemiKey] = assertAxis(axis);
    if (!hemiKey || !object) return;
    const nonHemiKey = `${hemiKey}NonHemi`;
    object.userData ??= {};
    if (object.userData.stream !== undefined && axis !== 'visibility') {
      onTractNonVisibilityChange();
    }
    if (factorsByHemi === null) {
      // Traverse all descendants including non-hemi children (e.g. opticRadiationPoints)
      // so lazy/unloaded-then-loaded children never stay stuck at a prior factor.
      clearSubtreeAxisState(object, key, hemiKey);
      touchedByAxis.get(axis).delete(object);
      return;
    }
    touchedByAxis.get(axis).add(object);
    const lVal = factorsByHemi.L ?? 1;
    const rVal = factorsByHemi.R ?? 1;
    object.userData[hemiKey] = { L: lVal, R: rVal };
    object.userData[nonHemiKey] = nonHemiFactor;
    const combinedFactor = Math.max(lVal, rVal);
    object.userData[key] = combinedFactor;
    const resolvedSwmPoints = typeof getSwmPoints === 'function' ? getSwmPoints() : swmPoints;
    const children = object.children ?? [];
    let updatedAnyHemi = false;
    for (const child of children) {
      const h = child.userData?.hemi;
      if (h === 'L' || h === 'R') {
        updatedAnyHemi = true;
        applyFactorToSubtree(child, axis, h === 'L' ? lVal : rVal);
      }
    }
    if (updatedAnyHemi) {
      for (const child of children) {
        const h = child.userData?.hemi;
        if (h === 'L' || h === 'R') continue;
        if (child.isPoints && child === resolvedSwmPoints) {
          applyFactorToSubtree(child, axis, combinedFactor);
        } else {
          applyFactorToSubtree(child, axis, nonHemiFactor);
        }
      }
      forEachMaterial(object, (material) => {
        material.userData ??= {};
        material.userData[key] = nonHemiFactor;
        applyMaterialOpacity(material);
      });
    } else {
      applyFactorToSubtree(object, axis, combinedFactor);
    }
  }

  function isDescendantOrSelf(candidate, ancestor) {
    for (let current = candidate; current; current = current.parent) {
      if (current === ancestor) return true;
    }
    return false;
  }

  function objectDepth(object) {
    let depth = 0;
    for (let current = object?.parent; current; current = current.parent) {
      depth++;
    }
    return depth;
  }

  function resolveAncestorHemi(object, stopAt) {
    for (let current = object; current && current !== stopAt; current = current.parent) {
      const h = current.userData?.hemi;
      if (h === 'L' || h === 'R') return h;
    }
    return null;
  }

  function hasRelatedInspectionSource(object) {
    for (const sourceMap of inspectionBySource.values()) {
      for (const sourceObj of sourceMap.keys()) {
        if (isDescendantOrSelf(object, sourceObj) || isDescendantOrSelf(sourceObj, object)) {
          return true;
        }
      }
    }
    return false;
  }

  function recomputeInspectionTargets(seedObjects) {
    const seeds = seedObjects.filter(Boolean);
    if (seeds.length === 0) return;
    const affected = new Set(seeds);
    for (const sourceMap of inspectionBySource.values()) {
      for (const sourceObj of sourceMap.keys()) {
        if (seeds.some((seed) => isDescendantOrSelf(sourceObj, seed))) {
          affected.add(sourceObj);
        }
      }
    }
    const ordered = [...affected].sort((a, b) => objectDepth(a) - objectDepth(b));
    const resolvedSwmPoints = typeof getSwmPoints === 'function' ? getSwmPoints() : swmPoints;

    for (const object of ordered) {
      let anyApplicable = false;
      let hasOwnSource = false;
      let anyHemi = false;
      let effL = 1;
      let effR = 1;
      let effNonHemi = 1;
      let effWhole = 1;
      for (const sourceMap of inspectionBySource.values()) {
        for (const [sourceObj, entry] of sourceMap.entries()) {
          if (!isDescendantOrSelf(object, sourceObj)) continue;
          anyApplicable = true;
          if (sourceObj === object) {
            hasOwnSource = true;
            if (entry.hemiFactors) {
              anyHemi = true;
              const lVal = entry.hemiFactors.L ?? 1;
              const rVal = entry.hemiFactors.R ?? 1;
              effL = Math.max(effL, lVal);
              effR = Math.max(effR, rVal);
              effWhole = Math.max(effWhole, lVal, rVal);
            } else {
              const f = entry.factor ?? 1;
              effL = Math.max(effL, f);
              effR = Math.max(effR, f);
              effNonHemi = Math.max(effNonHemi, f);
              effWhole = Math.max(effWhole, f);
            }
          } else if (entry.hemiFactors) {
            const h = resolveAncestorHemi(object, sourceObj);
            const lVal = entry.hemiFactors.L ?? 1;
            const rVal = entry.hemiFactors.R ?? 1;
            let contrib = 1;
            if (h === 'L' || h === 'R') {
              contrib = h === 'L' ? lVal : rVal;
            } else if (object === resolvedSwmPoints) {
              contrib = Math.max(lVal, rVal);
            }
            effL = Math.max(effL, contrib);
            effR = Math.max(effR, contrib);
            effNonHemi = Math.max(effNonHemi, contrib);
            effWhole = Math.max(effWhole, contrib);
          } else {
            const f = entry.factor ?? 1;
            effL = Math.max(effL, f);
            effR = Math.max(effR, f);
            effNonHemi = Math.max(effNonHemi, f);
            effWhole = Math.max(effWhole, f);
          }
        }
      }

      if (!anyApplicable || (!anyHemi && !hasOwnSource && effWhole === 1)) {
        setHemiFactors(object, 'inspection', null);
      } else if (anyHemi) {
        setHemiFactors(object, 'inspection', { L: effL, R: effR }, { nonHemiFactor: effNonHemi });
      } else {
        object.userData ??= {};
        object.userData.lessonInspectionHemiFactors = null;
        object.userData.lessonInspectionHemiFactorsNonHemi = null;
        if (hasOwnSource) {
          setFactor(object, 'inspection', effWhole);
        } else {
          applyFactorToSubtree(object, 'inspection', effWhole);
          touchedByAxis.get('inspection').delete(object);
        }
      }
    }
  }

  function setInspectionSource(source, object, { factor = 1, hemiFactors = null } = {}) {
    assertInspectionSource(source);
    if (!object) return;
    const sourceMap = inspectionBySource.get(source);
    const normalizedHemi = hemiFactors
      ? { L: hemiFactors.L ?? 1, R: hemiFactors.R ?? 1 }
      : null;
    const isNeutral = !normalizedHemi && factor === 1;
    if (isNeutral) {
      if (!sourceMap.delete(object)) return;
      recomputeInspectionTargets([object]);
      return;
    }
    sourceMap.set(object, { factor, hemiFactors: normalizedHemi });
    recomputeInspectionTargets([object]);
  }

  function clearInspectionSource(source) {
    assertInspectionSource(source);
    const sourceMap = inspectionBySource.get(source);
    if (sourceMap.size === 0) return;
    const affected = [...sourceMap.keys()];
    sourceMap.clear();
    recomputeInspectionTargets(affected);
  }

  function isMarkerHighlighted(markerObj) {
    for (const set of markerHighlightBySource.values()) {
      if (set.has(markerObj)) return true;
    }
    return false;
  }

  function applyMarkerHighlight(markerObj, active) {
    if (!markerObj) return;
    const isSulcus = markerObj.userData?.markerKind === 'sulcus';
    if (!isSulcus) {
      const localRoot = markerObj.children?.find((child) => child.userData?.isMarkerLocalRoot);
      if (localRoot?.scale?.setScalar) localRoot.scale.setScalar(active ? 1.18 : 1);
    }
    traverseNodeMaterials(markerObj, (mat) => {
      mat.userData ??= {};
      mat.userData.lessonInspectionFactor = active ? 1.65 : 1;
      const colorTarget = mat.uniforms?.uColor?.value ?? mat.color;
      if (active) {
        if (isSulcus && colorTarget) {
          mat.userData.markerBaseColor ??= colorTarget.getHex();
          colorTarget.setHex(0xfff3c4);
        }
      } else if (mat.userData.markerBaseColor !== undefined && colorTarget) {
        colorTarget.setHex(mat.userData.markerBaseColor);
      }
      syncMarkerMaterialOpacity(mat);
    });
  }

  function setMarkerHighlightSource(source, markerObj, active) {
    assertMarkerHighlightSource(source);
    if (!markerObj) return;
    const set = markerHighlightBySource.get(source);
    if (active) {
      touchedMarkersByHighlight.add(markerObj);
      set.add(markerObj);
    } else {
      set.delete(markerObj);
    }
    const highlighted = isMarkerHighlighted(markerObj);
    if (!highlighted) touchedMarkersByHighlight.delete(markerObj);
    applyMarkerHighlight(markerObj, highlighted);
  }

  function clearMarkerHighlightSource(source) {
    assertMarkerHighlightSource(source);
    const set = markerHighlightBySource.get(source);
    if (set.size === 0) return;
    const affected = [...set];
    set.clear();
    for (const markerObj of affected) {
      const highlighted = isMarkerHighlighted(markerObj);
      if (!highlighted) touchedMarkersByHighlight.delete(markerObj);
      applyMarkerHighlight(markerObj, highlighted);
    }
  }

  function setMarkerCascadeFactor(markerObj, factor) {
    if (!markerObj) return;
    if (factor === 1) {
      cascadeTouchedMarkers.delete(markerObj);
    } else {
      cascadeTouchedMarkers.add(markerObj);
    }
    traverseNodeMaterials(markerObj, (mat) => {
      mat.userData ??= {};
      mat.userData.lessonCascadeFactor = factor;
      syncMarkerMaterialOpacity(mat);
    });
  }

  function evictMarker(markerObj) {
    if (!markerObj) return;
    cascadeTouchedMarkers.delete(markerObj);
    touchedMarkersByHighlight.delete(markerObj);
    for (const set of markerHighlightBySource.values()) {
      set.delete(markerObj);
    }
  }

  function resetAxis(axis) {
    const [, hemiKey] = assertAxis(axis);
    const touched = touchedByAxis.get(axis);
    if (axis === 'inspection') {
      for (const sourceMap of inspectionBySource.values()) {
        for (const object of sourceMap.keys()) touched.add(object);
        sourceMap.clear();
      }
      for (const set of markerHighlightBySource.values()) set.clear();
      for (const markerObj of touchedMarkersByHighlight) {
        applyMarkerHighlight(markerObj, false);
      }
      touchedMarkersByHighlight.clear();
    }
    for (const object of [...touched]) {
      if (hemiKey) setHemiFactors(object, axis, null);
      else setFactor(object, axis, 1);
    }
    touched.clear();
    if (axis === 'cascade') {
      for (const markerObj of cascadeTouchedMarkers) {
        traverseNodeMaterials(markerObj, (mat) => {
          mat.userData ??= {};
          mat.userData.lessonCascadeFactor = 1;
          syncMarkerMaterialOpacity(mat);
        });
      }
      cascadeTouchedMarkers.clear();
    }
  }

  function reapplyAll(object) {
    if (!object) return;
    const userData = object.userData ?? {};
    for (const [axis, [key, hemiKey]] of Object.entries(MATERIAL_AXES)) {
      if (axis === 'inspection' && hasRelatedInspectionSource(object)) {
        recomputeInspectionTargets([object]);
      } else if (hemiKey && userData[hemiKey]) {
        const nonHemiFactor = userData[`${hemiKey}NonHemi`] ?? 1;
        setHemiFactors(object, axis, userData[hemiKey], { nonHemiFactor });
      } else if (userData[key] !== undefined) {
        setFactor(object, axis, userData[key]);
      }
    }
  }

  function initDisplayState({
    cutawayPosition = 0,
    tissueOpacity = 0.16,
    selectionFactors = Object.freeze({}),
  } = {}) {
    const frozen = freezeSelectionFactors(selectionFactors);
    currentCutawayPosition = cutawayPosition;
    targetCutawayPosition = cutawayPosition;
    currentTissueOpacity = tissueOpacity;
    targetTissueOpacity = tissueOpacity;
    currentSelectionFactors = frozen;
    targetSelectionFactors = frozen;
    displayTransition = null;
  }

  function beginDisplayTransition({
    toCutaway = targetCutawayPosition,
    toTissueOpacity = targetTissueOpacity,
    toMarkerOpacity = 1,
    toSelectionFactors = targetSelectionFactors,
    currentMarkerOpacity = 1,
    startTime,
    durationMs,
    reducedMotion = false,
  } = {}) {
    displayTransition = createDisplayTransition({
      from: {
        cutawayPosition: currentCutawayPosition,
        tissueOpacity: currentTissueOpacity,
        markerOpacity: currentMarkerOpacity,
        selectionFactors: currentSelectionFactors,
      },
      to: {
        cutawayPosition: toCutaway,
        tissueOpacity: toTissueOpacity,
        markerOpacity: toMarkerOpacity,
        selectionFactors: toSelectionFactors,
      },
      startTime,
      durationMs,
      reducedMotion,
    });
    targetCutawayPosition = displayTransition.to.cutawayPosition;
    targetTissueOpacity = displayTransition.to.tissueOpacity;
    targetSelectionFactors = displayTransition.to.selectionFactors;
  }

  function applyDisplaySample(sample) {
    const prevCutaway = currentCutawayPosition;
    currentCutawayPosition = sample.cutawayPosition;
    applyCutaway(currentCutawayPosition);
    currentTissueOpacity = sample.tissueOpacity;
    applyTissueOpacity(currentTissueOpacity);
    applyMarkerGroupOpacity(sample.markerOpacity);
    currentSelectionFactors = sample.selectionFactors;
    applySelectionFactors(currentSelectionFactors);
    if (Math.abs(prevCutaway - sample.cutawayPosition) > 0.5 || sample.done) {
      onCutawayVisualStep(sample);
    }
  }

  function updateDisplayTransition(time) {
    if (!displayTransition) return null;
    const sample = sampleDisplayTransition(displayTransition, time);
    applyDisplaySample(sample);
    if (sample.done) displayTransition = null;
    return sample;
  }

  function shiftDisplayTransition(suspendedAt, resumedAt) {
    if (!displayTransition) return null;
    const pausedMs = Math.max(0, resumedAt - Math.max(suspendedAt, displayTransition.startTime));
    displayTransition = Object.freeze({
      ...displayTransition,
      startTime: displayTransition.startTime + pausedMs,
    });
    return displayTransition;
  }

  function isDisplayTransitioning() {
    return Boolean(displayTransition);
  }

  function clearDisplayTransition() {
    displayTransition = null;
  }

  function overrideCutaway(value) {
    const prevCutaway = currentCutawayPosition;
    currentCutawayPosition = value;
    targetCutawayPosition = value;
    displayTransition = pinTransitionAxis(displayTransition, 'cutawayPosition', value);
    applyCutaway(value);
    if (Math.abs(prevCutaway - value) > 0.5) {
      onCutawayVisualStep({ cutawayPosition: value, done: true });
    }
  }

  function overrideTissueOpacity(value) {
    currentTissueOpacity = value;
    targetTissueOpacity = value;
    displayTransition = pinTransitionAxis(displayTransition, 'tissueOpacity', value);
    applyTissueOpacity(value);
  }

  function overrideSelectionFactors(factors) {
    const frozen = freezeSelectionFactors(factors);
    currentSelectionFactors = frozen;
    targetSelectionFactors = frozen;
    displayTransition = pinTransitionAxis(displayTransition, 'selectionFactors', frozen);
    applySelectionFactors(frozen);
  }

  return {
    applyMaterialOpacity,
    setFactor,
    setHemiFactors,
    setInspectionSource,
    clearInspectionSource,
    setMarkerHighlightSource,
    clearMarkerHighlightSource,
    setMarkerCascadeFactor,
    evictMarker,
    resetAxis,
    reapplyAll,
    initDisplayState,
    beginDisplayTransition,
    updateDisplayTransition,
    shiftDisplayTransition,
    isDisplayTransitioning,
    clearDisplayTransition,
    overrideCutaway,
    overrideTissueOpacity,
    overrideSelectionFactors,
    get currentCutawayPosition() { return currentCutawayPosition; },
    get targetCutawayPosition() { return targetCutawayPosition; },
    get currentTissueOpacity() { return currentTissueOpacity; },
    get targetTissueOpacity() { return targetTissueOpacity; },
    get currentSelectionFactors() { return currentSelectionFactors; },
    get targetSelectionFactors() { return targetSelectionFactors; },
    get displayTransitioning() { return Boolean(displayTransition); },
  };
}
