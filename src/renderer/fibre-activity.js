import * as THREE from 'three';
import {
  advanceAssociationTime,
  associationGroupsFromManifest,
  associationModelFromManifest,
  canonicalContourDistance,
  createAssociationImpulseEngine,
  retainInstalledTractImpulses,
  updateAssociationEventPool,
} from '../activity/association-impulses.js';
import {
  DIRECTED_TRAVEL_SPEED_MNI_MM_PER_DISPLAY_SECOND,
  contourTransitDuration,
  distanceAfterDisplayTime,
  sampleContourDistance,
} from '../activity/physical-contour-travel.js';
import {
  ALL_FIBRE_FILTER,
  filterFibreEndpoints,
  writeComplementFlatLineIndices,
  writeFilteredFlatEndpointPositions,
  writeFilteredFlatLineIndices,
} from '../fibre-endpoint-filter.js';

export const MAX_TRACT_IMPULSES = 520;
export const MAX_SWM_POINTS = 15000;
export const SWM_POINT_SIZE = 0.85;
export const SWM_TEX_CONTOURS_PER_ROW = 128;

export function isHighlightFibreFilterActive(query = ALL_FIBRE_FILTER) {
  const display = query?.display ?? 'isolate';
  const hasFilter = query?.mode !== 'all' || (query?.rules?.length ?? 0) > 0;
  return display === 'highlight' && hasFilter;
}

export function clampedFibreContextOpacity(query = ALL_FIBRE_FILTER) {
  const raw = query?.contextOpacity;
  const value = Number.isFinite(raw) ? raw : 0.14;
  return Math.max(0, Math.min(0.5, value));
}

export function writeFilteredGeometry(lines, caps, flatSet, mask) {
  if (!lines || !caps || !flatSet) return;
  const lineIndex = lines.geometry.index;
  const capAttribute = caps.geometry.attributes.position;
  const indexCount = writeFilteredFlatLineIndices(flatSet.count, flatSet.np, mask, lineIndex.array);
  const capPoints = writeFilteredFlatEndpointPositions(flatSet.coords, flatSet.count, flatSet.np, mask, capAttribute.array);
  lines.geometry.setDrawRange(0, indexCount);
  caps.geometry.setDrawRange(0, capPoints);
  if (indexCount > 0) {
    lineIndex.clearUpdateRanges();
    lineIndex.addUpdateRange(0, indexCount);
    lineIndex.needsUpdate = true;
  }
  if (capPoints > 0) {
    capAttribute.clearUpdateRanges();
    capAttribute.addUpdateRange(0, capPoints * 3);
    capAttribute.needsUpdate = true;
  }
}

export function writeContextLines(
  contextLines,
  flatSet,
  mask,
  highlightActive,
  baseScale,
  contextOpacity,
  parentVisible,
  applyLessonMaterialOpacity,
) {
  if (!contextLines || !flatSet) return;
  const baseOpacity = baseScale * contextOpacity;
  contextLines.material.userData.lessonBaseOpacity = baseOpacity;
  applyLessonMaterialOpacity(contextLines.material);
  if (!highlightActive) {
    contextLines.geometry.setDrawRange(0, 0);
    contextLines.visible = false;
    return;
  }
  const indexAttr = contextLines.geometry.index;
  const indexCount = writeComplementFlatLineIndices(flatSet.count, flatSet.np, mask, indexAttr.array);
  contextLines.geometry.setDrawRange(0, indexCount);
  if (indexCount > 0) {
    indexAttr.clearUpdateRanges();
    indexAttr.addUpdateRange(0, indexCount);
    indexAttr.needsUpdate = true;
  }
  contextLines.visible = Boolean(parentVisible && indexCount > 0);
}

export function createFibreActivity({
  tractGroup,
  tractsById,
  tractHemi,
  tractStartIsAByProfile,
  swmGroup,
  SWM,
  swmSourceIndices,
  swmLines,
  swmContextLines,
  swmDots,
  hemiState,
  flows,
  anteriorPointCount,
  opticalRaysGroup,
  updateOpticalFlow,
  spriteTexture,
  renderOrder,
  getPlaybackState,
  isReducedMotion,
  getLessonVisibilityActive,
  getLessonEntityOpacities,
  lessonAllows,
  isOutgoingEntityDuringTransition,
  isVisibilityTransitionActive,
  getFibreEndpointIndex,
  getSwmAllCoords,
  getTractActivityMeta,
  applyLessonMaterialOpacity,
  bumpLabelGeometryRevision,
  updateFibreFilterStatus,
  syncFibreFilterControls,
  onFilterRebuilt,
  onTractImpulsesInitialized = null,
  requestRender,
}) {
  const tractImpulseGeo = new THREE.BufferGeometry();
  tractImpulseGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAX_TRACT_IMPULSES * 3), 3).setUsage(THREE.DynamicDrawUsage));
  tractImpulseGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(MAX_TRACT_IMPULSES * 3), 3).setUsage(THREE.DynamicDrawUsage));
  tractImpulseGeo.setDrawRange(0, 0);
  const tractImpulsePoints = new THREE.Points(tractImpulseGeo, new THREE.PointsMaterial({
    size: 2.0, map: spriteTexture, vertexColors: true, transparent: true, depthWrite: false,
    blending: THREE.AdditiveBlending, sizeAttenuation: true,
  }));
  tractImpulsePoints.frustumCulled = false;
  tractImpulsePoints.renderOrder = renderOrder.ACTIVITY_POINTS;
  tractImpulsePoints.name = 'association-impulses';
  tractImpulsePoints.userData = { activity: 'modeled-association-impulses', pickable: false };
  tractGroup.add(tractImpulsePoints);

  const swmGeo = new THREE.BufferGeometry();
  swmGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAX_SWM_POINTS * 3), 3));
  swmGeo.setAttribute('aParams', new THREE.BufferAttribute(new Float32Array(MAX_SWM_POINTS * 4), 4));
  swmGeo.setAttribute('aSourceIndex', new THREE.BufferAttribute(new Float32Array(MAX_SWM_POINTS), 1));
  swmGeo.setIndex(new THREE.BufferAttribute(new Uint16Array(MAX_SWM_POINTS), 1).setUsage(THREE.DynamicDrawUsage));
  swmGeo.setDrawRange(0, 0);
  const initialSwmTex = new THREE.DataTexture(new Float32Array(4), 1, 1, THREE.RGBAFormat, THREE.FloatType);
  initialSwmTex.minFilter = THREE.NearestFilter;
  initialSwmTex.magFilter = THREE.NearestFilter;
  initialSwmTex.generateMipmaps = false;
  initialSwmTex.needsUpdate = true;
  const swmPointsMat = new THREE.ShaderMaterial({
    uniforms: {
      uCoords: { value: initialSwmTex },
      uTexSize: { value: new THREE.Vector2(1, 1) },
      uContoursPerRow: { value: SWM_TEX_CONTOURS_PER_ROW },
      uNp: { value: 8 },
      uTime: { value: 0 },
      uSettled: { value: isReducedMotion() ? 1 : 0 },
      uSize: { value: SWM_POINT_SIZE },
      uScale: { value: 300 },
      uSprite: { value: spriteTexture },
      uColor: { value: new THREE.Color(0xc8bdf0) },
      uOpacity: { value: 0.7 },
      uCascadeBoost: { value: 1.0 },
    },
    vertexShader:
      'attribute vec4 aParams;\n' +
      'attribute float aSourceIndex;\n' +
      'uniform sampler2D uCoords;\n' +
      'uniform vec2 uTexSize;\n' +
      'uniform float uContoursPerRow;\n' +
      'uniform float uNp;\n' +
      'uniform float uTime;\n' +
      'uniform float uSettled;\n' +
      'uniform float uSize;\n' +
      'uniform float uScale;\n' +
      'uniform float uCascadeBoost;\n' +
      'vec3 fetchCoord(float contourIdx, float pointIdx) {\n' +
      '  float row = floor((contourIdx + 0.5) / uContoursPerRow);\n' +
      '  float contourInRow = contourIdx - row * uContoursPerRow;\n' +
      '  float col = contourInRow * uNp + pointIdx;\n' +
      '  vec2 uv = vec2((col + 0.5) / uTexSize.x, (row + 0.5) / uTexSize.y);\n' +
      '  return texture2D(uCoords, uv).xyz;\n' +
      '}\n' +
      'void main() {\n' +
      '  float safeMaxAmp = max(0.0, min(aParams.x, 1.0 - aParams.x));\n' +
      '  float amp = min(aParams.y * mix(1.0, 1.35, clamp((uCascadeBoost - 1.0) / 0.8, 0.0, 1.0)), safeMaxAmp);\n' +
      '  float t = uSettled > 0.5\n' +
      '    ? aParams.x\n' +
      '    : aParams.x + amp * sin(6.28318530718 * aParams.z * uTime + aParams.w);\n' +
      '  float maxSeg = max(1.0, uNp - 1.0);\n' +
      '  float clamped = clamp(t, 0.0, 1.0) * maxSeg;\n' +
      '  float i0 = min(maxSeg - 1.0, floor(clamped));\n' +
      '  float frac = clamped - i0;\n' +
      '  vec3 p0 = fetchCoord(aSourceIndex, i0);\n' +
      '  vec3 p1 = fetchCoord(aSourceIndex, i0 + 1.0);\n' +
      '  vec4 mv = modelViewMatrix * vec4(mix(p0, p1, frac), 1.0);\n' +
      '  gl_Position = projectionMatrix * mv;\n' +
      '  gl_PointSize = uSize * (uScale / max(0.001, -mv.z));\n' +
      '}',
    fragmentShader:
      'uniform sampler2D uSprite;\n' +
      'uniform vec3 uColor;\n' +
      'uniform float uOpacity;\n' +
      'uniform float uCascadeBoost;\n' +
      'void main() {\n' +
      '  vec4 tex = texture2D(uSprite, gl_PointCoord);\n' +
      '  float alpha = clamp(tex.a * uOpacity * uCascadeBoost, 0.0, 1.0);\n' +
      '  gl_FragColor = vec4(uColor * tex.rgb, alpha);\n' +
      '  #include <colorspace_fragment>\n' +
      '}',
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const swmPoints = new THREE.Points(swmGeo, swmPointsMat);
  swmPoints.frustumCulled = false;
  swmPoints.renderOrder = renderOrder.ACTIVITY_POINTS;
  swmPoints.name = 'swm-vibration';
  swmPoints.userData = { pickable: false };
  swmGroup.add(swmPoints);

  const tractActivityById = {};
  const tractContoursByGroup = {};
  const tractGroupParts = {};
  const tractImpulseStats = {};
  const tractFilterMasksByGroup = {};
  const swmFilterMasks = { L: new Uint8Array(0), R: new Uint8Array(0) };
  const deferredAssociationGroups = new Set();

  let tractImpulseEngine = null;
  let tractImpulseTime = 0;
  let activeTractImpulses = [];
  let tractImpulsesDirty = true;

  let swmT = 0;
  let swmPositionsDirty = true;
  let swmSourceFilterSnapshot = null;

  let requestedFibreFilter = ALL_FIBRE_FILTER;
  let fibreFilterResult = null;
  let fibreFilterLastRebuildMs = null;
  let fibreFilterInputKey = null;
  let fibreFilterCoreKey = null;
  let pendingDeferredFibreFilter = false;

  function tractGroupHemisphereVisible(id, hemi) {
    const entry = tractsById[id];
    return Boolean(
      tractGroup.visible
      && entry?.group.visible
      && entry.lines[hemi]?.visible
      && tractContoursByGroup[`${id}:${hemi}`]?.length > 0,
    );
  }

  function tractImpulseOpacity(id, hemi = null) {
    const lessonEntityOpacities = getLessonEntityOpacities();
    const explicit = lessonEntityOpacities[`tract.${id}`];
    const base = explicit !== undefined ? explicit : (getLessonVisibilityActive() ? 0 : 1);
    const groupData = tractsById[id]?.group.userData;
    const selection = hemi
      ? (groupData?.lessonSelectionHemiFactors?.[hemi] ?? groupData?.lessonSelectionFactor ?? 1)
      : (groupData?.lessonSelectionFactor ?? 1);
    const inspection = hemi
      ? (groupData?.lessonInspectionHemiFactors?.[hemi] ?? groupData?.lessonInspectionFactor ?? 1)
      : (groupData?.lessonInspectionFactor ?? 1);
    const cascade = hemi
      ? (groupData?.lessonCascadeHemiFactors?.[hemi] ?? groupData?.lessonCascadeFactor ?? 1)
      : (groupData?.lessonCascadeFactor ?? 1);
    return Math.max(0, Math.min(1, base * selection * inspection * cascade));
  }

  function anyTractGroupVisible() {
    for (const groupId of Object.keys(tractContoursByGroup)) {
      const { tractId, hemi } = tractGroupParts[groupId];
      if (tractGroupHemisphereVisible(tractId, hemi) && tractImpulseOpacity(tractId, hemi) > 0) return true;
    }
    return false;
  }

  function getAssociationDiagnostics() {
    if (import.meta.env && import.meta.env.DEV) {
      return {
        points: tractImpulsePoints,
        get modelTime() { return tractImpulseTime; },
        get activeCount() { return activeTractImpulses.length; },
        get eligibleRenderedGroups() {
          return Object.keys(tractContoursByGroup)
            .filter((groupId) => {
              const [id, hemi] = groupId.split(':');
              return tractGroupHemisphereVisible(id, hemi) && tractImpulseOpacity(id, hemi) > 0;
            })
            .sort();
        },
        get renderedGroups() {
          return activeTractImpulses
            .map((event) => event.groupId)
            .filter((groupId) => {
              const [id, hemi] = groupId.split(':');
              return tractGroupHemisphereVisible(id, hemi) && tractImpulseOpacity(id, hemi) > 0;
            });
        },
        get physicalTravel() {
          const lengths = Object.values(tractContoursByGroup).flatMap((profiles) => profiles.map((p) => p.lengthMm));
          const shortestLengthMm = Math.min(...lengths);
          const longestLengthMm = Math.max(...lengths);
          return Object.freeze({
            unit: 'MNI mm per display second',
            speedMmPerDisplaySecond: DIRECTED_TRAVEL_SPEED_MNI_MM_PER_DISPLAY_SECOND,
            profileCount: lengths.length,
            shortestLengthMm,
            longestLengthMm,
            shortestTransitDisplaySeconds: contourTransitDuration({ lengthMm: shortestLengthMm }),
            longestTransitDisplaySeconds: contourTransitDuration({ lengthMm: longestLengthMm }),
          });
        },
        get activeTravel() {
          return activeTractImpulses.map((event) => Object.freeze({
            groupId: event.groupId,
            lengthMm: event.contourProfile.lengthMm,
            distanceMm: distanceAfterDisplayTime(tractImpulseTime - event.time, event.speedMmPerDisplaySecond),
            speedMmPerDisplaySecond: event.speedMmPerDisplaySecond,
          }));
        },
        get stats() { return structuredClone(tractImpulseStats); },
      };
    }
    return null;
  }

  function initTractImpulses(activity) {
    for (const key of Object.keys(tractActivityById)) delete tractActivityById[key];
    for (const key of Object.keys(tractContoursByGroup)) delete tractContoursByGroup[key];
    for (const key of Object.keys(tractGroupParts)) delete tractGroupParts[key];
    for (const key of Object.keys(tractImpulseStats)) delete tractImpulseStats[key];
    for (const tract of activity.tracts) {
      tractActivityById[tract.id] = tract;
      for (const hemi of ['L', 'R']) {
        const groupId = `${tract.id}:${hemi}`;
        const profiles = tractsById[tract.id].profiles[hemi];
        const mask = tractFilterMasksByGroup[groupId];
        tractContoursByGroup[groupId] = mask ? profiles.filter((_, index) => mask[index]) : profiles;
        tractGroupParts[groupId] = { tractId: tract.id, hemi };
        tractImpulseStats[groupId] = { aToB: 0, bToA: 0 };
      }
    }
    tractImpulseEngine = createAssociationImpulseEngine({
      groups: associationGroupsFromManifest(activity),
      seed: activity.model.seed,
      model: associationModelFromManifest(activity),
    });
    tractImpulseTime = 0;
    activeTractImpulses = [];
    tractImpulsesDirty = true;
    onTractImpulsesInitialized?.();
  }

  function updateTractImpulses(dt, playing = getPlaybackState().flow) {
    if (!tractImpulseEngine || !anyTractGroupVisible()) {
      if (tractImpulseGeo.drawRange.count !== 0) tractImpulseGeo.setDrawRange(0, 0);
      tractImpulsesDirty = true;
      return;
    }
    const reduce = isReducedMotion();
    if (!playing && !reduce && !tractImpulsesDirty) return;
    const st = getPlaybackState();
    const nextTime = advanceAssociationTime(tractImpulseTime, dt, {
      playing,
      speed: st.speed / 70,
      reducedMotion: reduce,
    });
    const logicalEvents = nextTime > tractImpulseTime ? tractImpulseEngine.advanceTo(nextTime) : [];
    tractImpulseTime = nextTime;
    for (const event of logicalEvents) {
      const counts = tractImpulseStats[event.groupId];
      counts[event.aToB ? 'aToB' : 'bToA']++;
    }
    const tractActivityMeta = getTractActivityMeta();
    const pool = updateAssociationEventPool(activeTractImpulses, logicalEvents, tractImpulseTime, {
      maxActive: tractActivityMeta.model.maxActiveRenderedImpulses,
      contoursByGroup: tractContoursByGroup,
      isVisible: (groupId) => {
        const { tractId, hemi } = tractGroupParts[groupId];
        return tractGroupHemisphereVisible(tractId, hemi) && tractImpulseOpacity(tractId, hemi) > 0;
      },
    });
    activeTractImpulses = reduce ? [] : pool.active;

    const posAttr = tractImpulseGeo.attributes.position;
    const colAttr = tractImpulseGeo.attributes.color;
    const arr = posAttr.array;
    const col = colAttr.array;
    let k = 0;
    for (const event of activeTractImpulses) {
      if (k >= MAX_TRACT_IMPULSES) break;
      const { tractId: id, hemi } = tractGroupParts[event.groupId];
      const opacity = tractImpulseOpacity(id, hemi);
      if (!tractGroupHemisphereVisible(id, hemi) || opacity <= 0 || !event.contourProfile) continue;
      const distanceMm = distanceAfterDisplayTime(tractImpulseTime - event.time, event.speedMmPerDisplaySecond);
      const rawDistanceMm = canonicalContourDistance(
        event.contourProfile,
        tractActivityById[id].endpointA.classifier,
        event.aToB,
        distanceMm,
        tractStartIsAByProfile.get(event.contourProfile),
      );
      sampleContourDistance(event.contourProfile, rawDistanceMm, { target: arr, offset: k * 3 });
      const rgb = tractsById[id].rgb;
      col[k * 3] = rgb[0] * opacity;
      col[k * 3 + 1] = rgb[1] * opacity;
      col[k * 3 + 2] = rgb[2] * opacity;
      k++;
    }
    tractImpulseGeo.setDrawRange(0, k);
    if (k > 0) {
      posAttr.clearUpdateRanges();
      posAttr.addUpdateRange(0, k * 3);
      posAttr.needsUpdate = true;
      colAttr.clearUpdateRanges();
      colAttr.addUpdateRange(0, k * 3);
      colAttr.needsUpdate = true;
    }
    tractImpulsesDirty = false;
  }

  function updateSwm(dt, playing = getPlaybackState().flow) {
    const swmAllCoords = getSwmAllCoords();
    if (!swmDots.length || !swmAllCoords || !swmGroup.visible || (!hemiState.L && !hemiState.R)) {
      if (swmGeo.drawRange.count !== 0) swmGeo.setDrawRange(0, 0);
      swmPositionsDirty = true;
      return;
    }
    const st = getPlaybackState();
    const settled = isReducedMotion() || st.settled;
    const settledVal = settled ? 1 : 0;
    const advancing = playing && !settled;
    if (!advancing && !swmPositionsDirty && swmPointsMat.uniforms.uSettled.value === settledVal) return;
    if (advancing) swmT += dt * (st.speed / 70);
    swmPointsMat.uniforms.uTime.value = swmT;
    swmPointsMat.uniforms.uSettled.value = settledVal;
    if (swmPositionsDirty) {
      const indexAttr = swmGeo.index;
      const indexArr = indexAttr.array;
      const mask = isOutgoingEntityDuringTransition('layer.swm') && swmSourceFilterSnapshot
        ? swmSourceFilterSnapshot
        : fibreFilterResult?.swm;
      const limit = Math.min(swmDots.length, MAX_SWM_POINTS);
      let k = 0;
      for (let i = 0; i < limit; i++) {
        const d = swmDots[i];
        if (!hemiState[d.hemi] || !mask?.[d.sourceIndex]) continue;
        indexArr[k++] = i;
      }
      swmGeo.setDrawRange(0, k);
      if (k > 0) {
        indexAttr.clearUpdateRanges();
        indexAttr.addUpdateRange(0, k);
        indexAttr.needsUpdate = true;
      }
      swmPositionsDirty = false;
    }
  }

  function updateAnteriorFlow() {
    const st = getPlaybackState();
    for (const flow of flows) {
      for (let i = 0; i < anteriorPointCount; i++) {
        const distanceMm = (i / anteriorPointCount) * flow.profile.lengthMm + st.anteriorDistanceMm;
        sampleContourDistance(flow.profile, distanceMm, { wrap: true, target: flow.pos, offset: i * 3 });
      }
      flow.geo.attributes.position.needsUpdate = true;
    }
    if (opticalRaysGroup.visible) {
      updateOpticalFlow(st.anteriorDistanceMm);
    }
  }

  function recalculateFibreFilter({ geometryChanged = false } = {}) {
    const fibreEndpointIndex = getFibreEndpointIndex();
    if (!fibreEndpointIndex) {
      updateFibreFilterStatus(null);
      return;
    }
    const filterCoreKey = JSON.stringify([
      requestedFibreFilter.preset ?? null,
      requestedFibreFilter.mode,
      requestedFibreFilter.setA,
      requestedFibreFilter.setB,
      requestedFibreFilter.combine ?? 'or',
      requestedFibreFilter.rules ?? [],
      hemiState.L,
      hemiState.R,
    ]);
    const highlightActive = isHighlightFibreFilterActive(requestedFibreFilter);
    const contextOpacity = clampedFibreContextOpacity(requestedFibreFilter);
    const key = `${filterCoreKey}|${requestedFibreFilter.display ?? 'isolate'}|${contextOpacity}`;
    const queryChanged = filterCoreKey !== fibreFilterCoreKey;
    const keyChanged = key !== fibreFilterInputKey;
    if (!keyChanged && !geometryChanged && !pendingDeferredFibreFilter) return;
    bumpLabelGeometryRevision();
    const startedAt = performance.now();
    if (queryChanged || !fibreFilterResult) {
      fibreFilterResult = filterFibreEndpoints(fibreEndpointIndex, requestedFibreFilter, hemiState);
      fibreFilterCoreKey = filterCoreKey;
    }
    fibreFilterInputKey = key;
    let deferredAny = false;
    for (const group of fibreFilterResult.association) {
      const entry = tractsById[group.id];
      if (!entry) continue;
      const outgoing = isOutgoingEntityDuringTransition(`tract.${group.id}`);
      const th = tractHemi[group.id] || { L: true, R: true };
      for (const hemi of ['L', 'R']) {
        const mask = group[hemi];
        const groupId = `${group.id}:${hemi}`;
        if (outgoing) {
          deferredAny = true;
          deferredAssociationGroups.add(groupId);
          continue;
        }
        const leavingDeferral = deferredAssociationGroups.delete(groupId);
        tractFilterMasksByGroup[groupId] = mask;
        tractGroupParts[groupId] ??= { tractId: group.id, hemi };
        if (!entry.lines[hemi]) {
          tractContoursByGroup[groupId] = [];
          if (leavingDeferral) {
            activeTractImpulses = retainInstalledTractImpulses(activeTractImpulses, groupId, []);
          }
          continue;
        }
        tractContoursByGroup[groupId] = entry.profiles[hemi].filter((_, index) => mask[index]);
        writeFilteredGeometry(entry.lines[hemi], entry.caps[hemi], entry[hemi], mask);
        writeContextLines(
          entry.contextLines?.[hemi],
          entry[hemi],
          mask,
          highlightActive,
          0.06,
          contextOpacity,
          hemiState[hemi] && th[hemi],
          applyLessonMaterialOpacity,
        );
        if (leavingDeferral) {
          activeTractImpulses = retainInstalledTractImpulses(
            activeTractImpulses,
            groupId,
            tractContoursByGroup[groupId],
          );
        }
      }
    }
    const swmOutgoing = isOutgoingEntityDuringTransition('layer.swm');
    if (swmOutgoing) {
      deferredAny = true;
    } else {
      swmSourceFilterSnapshot = fibreFilterResult.swm;
      for (const hemi of ['L', 'R']) {
        const flatSet = SWM[hemi];
        const count = flatSet ? flatSet.count : 0;
        const mask = new Uint8Array(count);
        for (let index = 0; index < count; index++) {
          mask[index] = fibreFilterResult.swm[swmSourceIndices[hemi][index]];
        }
        swmFilterMasks[hemi] = mask;
        if (swmLines[hemi] && flatSet) {
          const lineIndex = swmLines[hemi].geometry.index;
          const indexCount = writeFilteredFlatLineIndices(flatSet.count, flatSet.np, mask, lineIndex.array);
          swmLines[hemi].geometry.setDrawRange(0, indexCount);
          if (indexCount > 0) {
            lineIndex.clearUpdateRanges();
            lineIndex.addUpdateRange(0, indexCount);
            lineIndex.needsUpdate = true;
          }
        }
        writeContextLines(
          swmContextLines[hemi],
          flatSet,
          mask,
          highlightActive,
          0.08,
          contextOpacity,
          lessonAllows('layer', 'swm') && hemiState[hemi],
          applyLessonMaterialOpacity,
        );
      }
      swmPositionsDirty = true;
    }
    if (deferredAny) {
      pendingDeferredFibreFilter = true;
    } else if (!isVisibilityTransitionActive()) {
      pendingDeferredFibreFilter = false;
    }
    if (queryChanged) {
      if (deferredAny) {
        activeTractImpulses = activeTractImpulses.filter((event) => {
          const part = tractGroupParts[event.groupId];
          return part && isOutgoingEntityDuringTransition(`tract.${part.tractId}`);
        });
      } else {
        activeTractImpulses = [];
        tractImpulseGeo.setDrawRange(0, 0);
      }
    }
    tractImpulsesDirty = true;
    updateFibreFilterStatus(fibreFilterResult);
    syncFibreFilterControls(requestedFibreFilter);
    fibreFilterLastRebuildMs = performance.now() - startedAt;
    onFilterRebuilt();
    requestRender();
  }

  function restoreContextBuffers() {
    if (swmPointsMat.uniforms.uCoords.value) swmPointsMat.uniforms.uCoords.value.needsUpdate = true;
    tractImpulseGeo.attributes.position.needsUpdate = true;
    tractImpulseGeo.attributes.color.needsUpdate = true;
    swmGeo.attributes.position.needsUpdate = true;
    swmGeo.attributes.aParams.needsUpdate = true;
    swmGeo.attributes.aSourceIndex.needsUpdate = true;
    if (swmGeo.index) swmGeo.index.needsUpdate = true;
    swmPositionsDirty = true;
    tractImpulsesDirty = true;
  }

  function resetFilterState() {
    pendingDeferredFibreFilter = false;
    deferredAssociationGroups.clear();
    swmSourceFilterSnapshot = null;
    fibreFilterInputKey = null;
    fibreFilterCoreKey = null;
  }

  const api = {
    tractImpulseGeo,
    tractImpulsePoints,
    tractContoursByGroup,
    tractFilterMasksByGroup,
    swmGeo,
    swmPointsMat,
    swmPoints,
    initTractImpulses,
    updateTractImpulses,
    tractGroupHemisphereVisible,
    tractImpulseOpacity,
    anyTractGroupVisible,
    updateSwm,
    updateAnteriorFlow,
    writeFilteredGeometry,
    writeContextLines: (contextLines, flatSet, mask, highlightActive, baseScale, contextOpacity, parentVisible) => (
      writeContextLines(
        contextLines,
        flatSet,
        mask,
        highlightActive,
        baseScale,
        contextOpacity,
        parentVisible,
        applyLessonMaterialOpacity,
      )
    ),
    recalculateFibreFilter,
    restoreContextBuffers,
    resetFilterState,
    markTractImpulsesDirty() { tractImpulsesDirty = true; },
    markSwmPositionsDirty() { swmPositionsDirty = true; },
    resetSwmTime() { swmT = 0; },
    clearTractImpulses() {
      activeTractImpulses = [];
      tractImpulseGeo.setDrawRange(0, 0);
    },
    setRequestedFibreFilter(value) { requestedFibreFilter = value; },
    hasPendingDeferredFibreFilter() { return pendingDeferredFibreFilter; },
    consumePendingDeferredFibreFilter() {
      const had = pendingDeferredFibreFilter;
      pendingDeferredFibreFilter = false;
      return had;
    },
    hasTractImpulseEngine() { return Boolean(tractImpulseEngine); },
    isHighlightActive() { return isHighlightFibreFilterActive(requestedFibreFilter); },
    get fibreFilterInputKey() { return fibreFilterInputKey; },
    get requestedFibreFilter() { return requestedFibreFilter; },
  };
  if (import.meta.env && import.meta.env.DEV) {
    Object.defineProperties(api, {
      getAssociationDiagnostics: { value: getAssociationDiagnostics, enumerable: true },
      swmModelTime: { get: () => swmT, enumerable: true },
      fibreFilterResult: { get: () => fibreFilterResult, enumerable: true },
      fibreFilterLastRebuildMs: { get: () => fibreFilterLastRebuildMs, enumerable: true },
      selectedAssociationContours: {
        get: () => Object.values(tractFilterMasksByGroup)
          .reduce((sum, mask) => sum + mask.reduce((count, value) => count + value, 0), 0),
        enumerable: true,
      },
      eligibleAssociationContours: {
        get: () => Object.values(tractContoursByGroup).reduce((sum, contours) => sum + contours.length, 0),
        enumerable: true,
      },
      selectedSwmContours: {
        get: () => swmFilterMasks.L.reduce((sum, value) => sum + value, 0)
          + swmFilterMasks.R.reduce((sum, value) => sum + value, 0),
        enumerable: true,
      },
    });
  }
  return Object.freeze(api);
}
