import * as THREE from 'three';
import { sampleContourDistance } from '../activity/physical-contour-travel.js';
import { splitEntityHemiRef } from '../lesson/scene-state.js';
import { computePolylineMeanMni } from './conformal-markers.js';
import {
  evaluateWavebandIntensity,
  isCascadeCentroidEntity,
  projectVerticesAlongAxis,
  sampleBridgePacketDots,
  sampleMeshVerticesDeterministic,
} from './wavefront.js';

export const MAX_CASCADE_BRIDGE_DOTS = 480;
export const MAX_CASCADE_WAVE_DOTS = 720;

export function resolveCascadeColorRgb(hex, fallback = [1, 0.84, 0.55]) {
  if (!hex) return fallback;
  const c = new THREE.Color(hex);
  return [
    Math.min(1, c.r * 1.15 + 0.08),
    Math.min(1, c.g * 1.15 + 0.08),
    Math.min(1, c.b * 1.15 + 0.08),
  ];
}

export function cascadeStageClockMs(cascade, stageIndex) {
  const stages = Array.isArray(cascade?.stages) ? cascade.stages : [];
  if (stages.length < 2) return 0;
  const cycleMs = cascade.cycleMs > 0 ? cascade.cycleMs : 4500;
  const clamped = Math.max(0, Math.min(stages.length - 1, Math.trunc(stageIndex)));
  const minMs = stages[0].atMs;
  const maxMs = stages[stages.length - 1].atMs;
  const span = maxMs - minMs;
  const stageFrac = span > 0
    ? 0.08 + 0.8 * ((stages[clamped].atMs - minMs) / span)
    : 0.08 + 0.8 * (clamped / (stages.length - 1));
  return stageFrac * cycleMs;
}

export function createCascadeWavefront({
  spriteTexture,
  renderOrder,
  swmPointsMat,
  landmarks,
  spheres,
  hemiState,
  regionHemi,
  regionsById,
  regionMetadataById,
  tractsById,
  tractContoursByGroup,
  tractGroupHemisphereVisible,
  lessonAllows,
  getLessonAnnotations,
  getMarkerObjectsById,
}) {
  const cascadeBridgeGeo = new THREE.BufferGeometry();
  cascadeBridgeGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAX_CASCADE_BRIDGE_DOTS * 3), 3).setUsage(THREE.DynamicDrawUsage));
  cascadeBridgeGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(MAX_CASCADE_BRIDGE_DOTS * 3), 3).setUsage(THREE.DynamicDrawUsage));
  cascadeBridgeGeo.setDrawRange(0, 0);
  const cascadeBridgePoints = new THREE.Points(cascadeBridgeGeo, new THREE.PointsMaterial({
    size: 2.6, map: spriteTexture, vertexColors: true, transparent: true, depthWrite: false,
    blending: THREE.AdditiveBlending, sizeAttenuation: true,
  }));
  cascadeBridgePoints.frustumCulled = false;
  cascadeBridgePoints.renderOrder = renderOrder.ACTIVITY_POINTS;
  cascadeBridgePoints.name = 'cascade-bridge-wavefront';
  cascadeBridgePoints.userData = { activity: 'cascade-bridge-wavefront', pickable: false };

  const cascadeWaveGeo = new THREE.BufferGeometry();
  cascadeWaveGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAX_CASCADE_WAVE_DOTS * 3), 3).setUsage(THREE.DynamicDrawUsage));
  cascadeWaveGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(MAX_CASCADE_WAVE_DOTS * 3), 3).setUsage(THREE.DynamicDrawUsage));
  cascadeWaveGeo.setDrawRange(0, 0);
  const cascadeWavePoints = new THREE.Points(cascadeWaveGeo, new THREE.PointsMaterial({
    size: 2.4, map: spriteTexture, vertexColors: true, transparent: true, depthWrite: false,
    blending: THREE.AdditiveBlending, sizeAttenuation: true,
  }));
  cascadeWavePoints.frustumCulled = false;
  cascadeWavePoints.renderOrder = renderOrder.ACTIVITY_POINTS;
  cascadeWavePoints.name = 'cascade-region-wavefront';
  cascadeWavePoints.userData = { activity: 'cascade-region-wavefront', pickable: false };

  const cascadeVertexSampleCache = new WeakMap();
  const cascadeProjectionCache = new WeakMap();
  let cascadeBridgeDrawn = 0;
  let cascadeWaveDrawn = 0;

  function clearCascadeWavefront() {
    if (cascadeBridgeDrawn !== 0 || cascadeBridgeGeo.drawRange.count !== 0) {
      cascadeBridgeDrawn = 0;
      cascadeBridgeGeo.setDrawRange(0, 0);
    }
    if (cascadeWaveDrawn !== 0 || cascadeWaveGeo.drawRange.count !== 0) {
      cascadeWaveDrawn = 0;
      cascadeWaveGeo.setDrawRange(0, 0);
    }
    if (swmPointsMat.uniforms.uCascadeBoost.value !== 1) {
      swmPointsMat.uniforms.uCascadeBoost.value = 1;
    }
  }

  function getCachedCascadeVertexSample(geometry) {
    const posAttr = geometry?.attributes?.position;
    if (!posAttr?.array) return null;
    let cached = cascadeVertexSampleCache.get(geometry);
    if (!cached) {
      cached = sampleMeshVerticesDeterministic(posAttr.array, 96);
      cascadeVertexSampleCache.set(geometry, cached);
    }
    return cached;
  }

  function getCachedCascadeProjection(geometry, sampled, entryMni, exitMni) {
    let map = cascadeProjectionCache.get(geometry);
    if (!map) {
      map = new Map();
      cascadeProjectionCache.set(geometry, map);
    }
    const key = `${entryMni ? entryMni.map((v) => v.toFixed(1)).join(',') : 'none'}->${exitMni ? exitMni.map((v) => v.toFixed(1)).join(',') : 'none'}`;
    let proj = map.get(key);
    if (!proj) {
      proj = projectVerticesAlongAxis(sampled.positions, entryMni, exitMni);
      if (map.size > 8) map.clear();
      map.set(key, proj);
    }
    return proj;
  }

  function resolveCascadeTargetCentroidMni(ref, catalog, preferredHemi = null) {
    const currentLessonAnnotations = getLessonAnnotations();
    const marker = currentLessonAnnotations?.markers?.find((item) => item.id === ref);
    if (marker) {
      if (Array.isArray(marker.mni) && marker.mni.length === 3) return [...marker.mni];
      if (marker.pointsMni?.length) return computePolylineMeanMni(marker.pointsMni);
    }
    const inspectable = catalog.inspectablesById?.[ref];
    if (inspectable?.renderer?.kind === 'landmark') {
      const landmark = landmarks.find((item) => item.id === inspectable.renderer.id);
      if (landmark) return [...landmark.p];
      const sphere = spheres.find((item) => item.id === inspectable.renderer.id);
      if (sphere) return [...sphere.p];
    }
    const { entityId, hemi } = splitEntityHemiRef(ref);
    const entity = catalog.entitiesById?.[entityId];
    if (!isCascadeCentroidEntity(entity)) return null;
    const regMeta = regionMetadataById[entity.renderer.id];
    const h = hemi ?? preferredHemi ?? (hemiState.R ? 'R' : 'L');
    const centroid = regMeta?.meshes?.[h]?.centroid
      ?? regMeta?.meshes?.R?.centroid
      ?? regMeta?.meshes?.L?.centroid;
    return Array.isArray(centroid) && centroid.length === 3 ? centroid : null;
  }

  function resolveCascadeStageCentroidMni(stage, catalog, preferredHemi = null) {
    const targets = Array.isArray(stage?.targets) ? stage.targets : [];
    let sx = 0;
    let sy = 0;
    let sz = 0;
    let n = 0;
    for (const ref of targets) {
      const p = resolveCascadeTargetCentroidMni(ref, catalog, preferredHemi);
      if (!p) continue;
      sx += p[0];
      sy += p[1];
      sz += p[2];
      n++;
    }
    return n > 0 ? [sx / n, sy / n, sz / n] : null;
  }

  function updateWavefront({ sample, stages, catalog, lessonEntityOpacities }) {
    const bridgePosAttr = cascadeBridgeGeo.attributes.position;
    const bridgeColAttr = cascadeBridgeGeo.attributes.color;
    const bridgePosArr = bridgePosAttr.array;
    const bridgeColArr = bridgeColAttr.array;
    let bridgeCursor = 0;

    const wavePosAttr = cascadeWaveGeo.attributes.position;
    const waveColAttr = cascadeWaveGeo.attributes.color;
    const wavePosArr = wavePosAttr.array;
    const waveColArr = waveColAttr.array;
    let waveCursor = 0;

    let swmCascadeBoost = 1;
    const markerObjectsById = getMarkerObjectsById();
    const currentLessonAnnotations = getLessonAnnotations();

    const bridgeTransits = Array.isArray(sample.bridgeTransits) ? sample.bridgeTransits : [];
    for (const transit of bridgeTransits) {
      if (!(transit?.intensity > 0.005)) continue;
      if (transit.bridgeRef === 'layer.swm') {
        swmCascadeBoost = Math.max(swmCascadeBoost, 1 + 0.55 * transit.intensity);
        continue;
      }
      if (bridgeCursor >= MAX_CASCADE_BRIDGE_DOTS) continue;
      const { entityId, hemi } = splitEntityHemiRef(transit.bridgeRef);
      const entity = catalog.entitiesById?.[entityId];
      if (!entity || entity.renderer.kind !== 'tract') continue;
      const entityOpacity = lessonEntityOpacities[entityId] ?? 1;
      if (!lessonAllows('tract', entity.renderer.id) || entityOpacity <= 0.01) continue;
      const tractEntry = tractsById[entity.renderer.id];
      const rgb = tractEntry?.rgb
        ? [Math.min(1, tractEntry.rgb[0] * 1.2 + 0.12), Math.min(1, tractEntry.rgb[1] * 1.2 + 0.12), Math.min(1, tractEntry.rgb[2] * 1.2 + 0.12)]
        : [1, 0.85, 0.55];
      const hemis = hemi ? [hemi] : ['L', 'R'];
      for (const h of hemis) {
        if (bridgeCursor >= MAX_CASCADE_BRIDGE_DOTS) break;
        if (!tractGroupHemisphereVisible(entity.renderer.id, h)) continue;
        const profiles = tractContoursByGroup[`${entity.renderer.id}:${h}`];
        if (!profiles?.length) continue;
        const fromCentroid = resolveCascadeStageCentroidMni(stages[transit.fromStageIndex], catalog, h);
        const toCentroid = resolveCascadeStageCentroidMni(stages[transit.toStageIndex], catalog, h);
        const packet = sampleBridgePacketDots(profiles, {
          progress: transit.progress,
          intensity: transit.intensity * entityOpacity,
          fromCentroid,
          toCentroid,
          maxContours: 18,
          tailDots: 3,
          tailStep: 0.045,
          sampleContourDistanceFn: sampleContourDistance,
        });
        for (let k = 0; k < packet.count && bridgeCursor < MAX_CASCADE_BRIDGE_DOTS; k++) {
          const dst = bridgeCursor * 3;
          const src = k * 3;
          bridgePosArr[dst] = packet.positions[src];
          bridgePosArr[dst + 1] = packet.positions[src + 1];
          bridgePosArr[dst + 2] = packet.positions[src + 2];
          const w = packet.intensities[k];
          bridgeColArr[dst] = rgb[0] * w;
          bridgeColArr[dst + 1] = rgb[1] * w;
          bridgeColArr[dst + 2] = rgb[2] * w;
          bridgeCursor++;
        }
      }
    }

    const regionWaves = Array.isArray(sample.regionWaves) ? sample.regionWaves : [];
    for (const wave of regionWaves) {
      if (!(wave?.intensity > 0.005)) continue;
      if (wave.targetRef === 'layer.swm') {
        swmCascadeBoost = Math.max(swmCascadeBoost, 1 + 0.5 * wave.intensity);
        continue;
      }
      if (waveCursor >= MAX_CASCADE_WAVE_DOTS) continue;
      if (markerObjectsById[wave.targetRef] || catalog.inspectablesById?.[wave.targetRef]?.renderer?.kind === 'landmark') {
        const center = resolveCascadeTargetCentroidMni(wave.targetRef, catalog);
        if (!center) continue;
        const markerDef = currentLessonAnnotations?.markers?.find((item) => item.id === wave.targetRef);
        const rgb = resolveCascadeColorRgb(markerDef?.color, [1, 0.88, 0.58]);
        const ringRadius = 4.0 + 3.0 * wave.progress;
        const ringIntensity = wave.intensity * 0.78;
        const ringDots = 12;
        for (let i = 0; i < ringDots && waveCursor < MAX_CASCADE_WAVE_DOTS; i++) {
          const angle = (i / ringDots) * Math.PI * 2;
          const dst = waveCursor * 3;
          wavePosArr[dst] = center[0] + Math.cos(angle) * ringRadius;
          wavePosArr[dst + 1] = center[1] + Math.sin(angle) * ringRadius * 0.7;
          wavePosArr[dst + 2] = center[2] + Math.sin(angle) * ringRadius * 0.7;
          waveColArr[dst] = rgb[0] * ringIntensity;
          waveColArr[dst + 1] = rgb[1] * ringIntensity;
          waveColArr[dst + 2] = rgb[2] * ringIntensity;
          waveCursor++;
        }
        continue;
      }
      const { entityId, hemi } = splitEntityHemiRef(wave.targetRef);
      const entity = catalog.entitiesById?.[entityId];
      if (!entity || entity.renderer.kind !== 'region') continue;
      const entityOpacity = lessonEntityOpacities[entityId] ?? 1;
      if (!lessonAllows('region', entity.renderer.id) || entityOpacity <= 0.01) continue;
      const group = regionsById[entity.renderer.id];
      if (!group) continue;
      const regMeta = regionMetadataById[entity.renderer.id];
      const rgb = resolveCascadeColorRgb(regMeta?.color, [0.95, 0.82, 0.55]);
      const hemis = hemi ? [hemi] : ['L', 'R'];
      for (const h of hemis) {
        if (waveCursor >= MAX_CASCADE_WAVE_DOTS) break;
        if (!hemiState[h] || !(regionHemi[entity.renderer.id]?.[h] ?? true)) continue;
        const hemiMesh = group.children.find((child) => child.isMesh && child.userData?.hemi === h);
        if (!hemiMesh?.geometry?.attributes?.position) continue;
        const sampled = getCachedCascadeVertexSample(hemiMesh.geometry);
        if (!sampled || sampled.count === 0) continue;
        const entryMni = wave.stageIndex > 0 ? resolveCascadeStageCentroidMni(stages[wave.stageIndex - 1], catalog, h) : null;
        const exitMni = wave.stageIndex < stages.length - 1 ? resolveCascadeStageCentroidMni(stages[wave.stageIndex + 1], catalog, h) : null;
        const proj = getCachedCascadeProjection(hemiMesh.geometry, sampled, entryMni, exitMni);
        for (let k = 0; k < sampled.count && waveCursor < MAX_CASCADE_WAVE_DOTS; k++) {
          const band = evaluateWavebandIntensity(proj[k], wave.progress, 0.22);
          const dotIntensity = band * wave.intensity * entityOpacity;
          if (dotIntensity < 0.08) continue;
          const src = k * 3;
          const dst = waveCursor * 3;
          wavePosArr[dst] = sampled.positions[src];
          wavePosArr[dst + 1] = sampled.positions[src + 1];
          wavePosArr[dst + 2] = sampled.positions[src + 2];
          waveColArr[dst] = rgb[0] * dotIntensity;
          waveColArr[dst + 1] = rgb[1] * dotIntensity;
          waveColArr[dst + 2] = rgb[2] * dotIntensity;
          waveCursor++;
        }
      }
    }

    cascadeBridgeDrawn = bridgeCursor;
    cascadeBridgeGeo.setDrawRange(0, bridgeCursor);
    if (bridgeCursor > 0) {
      bridgePosAttr.clearUpdateRanges();
      bridgePosAttr.addUpdateRange(0, bridgeCursor * 3);
      bridgePosAttr.needsUpdate = true;
      bridgeColAttr.clearUpdateRanges();
      bridgeColAttr.addUpdateRange(0, bridgeCursor * 3);
      bridgeColAttr.needsUpdate = true;
    }

    cascadeWaveDrawn = waveCursor;
    cascadeWaveGeo.setDrawRange(0, waveCursor);
    if (waveCursor > 0) {
      wavePosAttr.clearUpdateRanges();
      wavePosAttr.addUpdateRange(0, waveCursor * 3);
      wavePosAttr.needsUpdate = true;
      waveColAttr.clearUpdateRanges();
      waveColAttr.addUpdateRange(0, waveCursor * 3);
      waveColAttr.needsUpdate = true;
    }

    swmPointsMat.uniforms.uCascadeBoost.value = swmCascadeBoost;
  }

  const api = {
    bridgePoints: cascadeBridgePoints,
    wavePoints: cascadeWavePoints,
    clearCascadeWavefront,
    getCachedCascadeVertexSample,
    getCachedCascadeProjection,
    resolveCascadeTargetCentroidMni,
    resolveCascadeStageCentroidMni,
    updateWavefront,
  };
  if (import.meta.env && import.meta.env.DEV) {
    Object.defineProperties(api, {
      bridgeDrawn: { get: () => cascadeBridgeDrawn, enumerable: true },
      waveDrawn: { get: () => cascadeWaveDrawn, enumerable: true },
    });
  }
  return Object.freeze(api);
}
