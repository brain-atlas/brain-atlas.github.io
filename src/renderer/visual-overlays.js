import * as THREE from 'three';
import { EMPTY_VISUAL_OVERLAYS } from '../lesson/visual-overlays.js';
import {
  buildTaperedSulcusRibbonData,
  extractGeodesicCorticalPatch,
} from './conformal-markers.js';
import { extractHighlightedStreamlineSegments } from './streamline-highlight.js';

export function buildMarkerSurfaceKey({
  markers = [],
  brainAllowed = false,
  graphReady = false,
  markerSurface = null,
} = {}) {
  const surfFlags = markers
    .filter((m) => m && (m.kind === 'lesion' || m.kind === 'locus'))
    .map((m) => `${m.id}:${markerSurface?.[m.id] ? 1 : 0}`)
    .join(',');
  return `${brainAllowed ? 1 : 0}|${graphReady ? 1 : 0}|${surfFlags}`;
}

export function buildVisualOverlayKey({
  hemiState,
  cortexPatches = [],
  highlights = [],
  brainAllowed = false,
  brainGraphReady = false,
  hasOrHighlight = false,
  orAllowed = false,
  orLoaded = false,
  tractParts = [],
  fibreFilterInputKey = '',
} = {}) {
  return [
    hemiState?.L ? 1 : 0,
    hemiState?.R ? 1 : 0,
    cortexPatches.length ? (brainAllowed ? 1 : 0) : '-',
    cortexPatches.length ? (brainGraphReady ? 1 : 0) : '-',
    hasOrHighlight ? (orAllowed ? 1 : 0) : '-',
    hasOrHighlight ? (orLoaded ? 1 : 0) : '-',
    tractParts.join(','),
    fibreFilterInputKey ?? '',
    JSON.stringify(cortexPatches),
    JSON.stringify(highlights),
  ].join('|');
}

export function normalizeVisualOverlays(overlays = null) {
  return (overlays && typeof overlays === 'object')
    ? {
      labelAnchors: overlays.labelAnchors && typeof overlays.labelAnchors === 'object' ? overlays.labelAnchors : {},
      markerSurface: overlays.markerSurface && typeof overlays.markerSurface === 'object' ? overlays.markerSurface : {},
      surfacePatches: Array.isArray(overlays.surfacePatches) ? overlays.surfacePatches : [],
      streamlineHighlights: Array.isArray(overlays.streamlineHighlights) ? overlays.streamlineHighlights : [],
    }
    : EMPTY_VISUAL_OVERLAYS;
}

export function createVisualOverlays({
  markerGroup,
  visualOverlayGroup,
  clipPlane,
  hemiClipPlane,
  spriteTexture,
  renderOrder,
  maxRegionPatches,
  makeRegionMaterial,
  hemiState,
  regionsById,
  tractsById,
  tractHemi,
  lessonAllows,
  getLessonCatalog,
  getLessonAnnotations,
  getBrainSurfaceGraph,
  getBrainVertexNormals,
  getFibres,
  getFibreFilterInputKey,
  getTractFilterMasksByGroup,
  onMarkerDisposed = () => {},
  onMarkersRebuilt = () => {},
}) {
  let markerObjectsById = {};
  let activeVisualOverlays = EMPTY_VISUAL_OVERLAYS;
  let currentMarkerOpacity = 1;
  let lastVisualOverlayBuildKey = '';
  let lastMarkerSurfaceKey = '';
  let activeCorticalGeodesicPatchCount = 0;
  let activeCorticalSurfacePatchCount = 0;
  let activeRegionSurfacePatchTargets = 0;
  let activeStreamlineHighlightSegments = 0;

  function clearMarkerGroup() {
    for (const child of [...markerGroup.children]) {
      onMarkerDisposed(child);
      child.traverse((node) => {
        if (node.geometry) node.geometry.dispose();
        const mats = Array.isArray(node.material) ? node.material : [node.material];
        for (const mat of mats.filter(Boolean)) mat.dispose();
      });
      markerGroup.remove(child);
    }
    markerObjectsById = {};
  }

  function syncMarkerMaterialOpacity(mat) {
    if (!mat) return;
    if (mat.uniforms?.uOpacity) {
      mat.userData.markerBaseOpacity ??= mat.uniforms.uOpacity.value;
      const insp = mat.userData.lessonInspectionFactor ?? 1;
      const cascade = mat.userData.lessonCascadeFactor ?? 1;
      mat.uniforms.uOpacity.value = Math.min(1, mat.userData.markerBaseOpacity * currentMarkerOpacity * insp * cascade);
      return;
    }
    mat.userData.markerBaseOpacity ??= mat.opacity;
    const insp = mat.userData.lessonInspectionFactor ?? 1;
    const cascade = mat.userData.lessonCascadeFactor ?? 1;
    mat.opacity = Math.min(1, mat.userData.markerBaseOpacity * currentMarkerOpacity * insp * cascade);
  }

  function syncOverlayMaterialOpacity(mat) {
    if (!mat) return;
    if (mat.uniforms?.uOpacity) {
      mat.userData.overlayBaseOpacity ??= mat.uniforms.uOpacity.value;
      mat.uniforms.uOpacity.value = Math.min(1, mat.userData.overlayBaseOpacity * currentMarkerOpacity);
      return;
    }
    mat.userData.overlayBaseOpacity ??= mat.opacity;
    mat.opacity = Math.min(1, mat.userData.overlayBaseOpacity * currentMarkerOpacity);
  }

  function applyMarkerGroupOpacity(opacity) {
    currentMarkerOpacity = opacity;
    for (const child of markerGroup.children) {
      child.traverse((node) => {
        const mats = Array.isArray(node.material) ? node.material : [node.material];
        for (const mat of mats.filter(Boolean)) syncMarkerMaterialOpacity(mat);
      });
    }
    for (const child of visualOverlayGroup.children) {
      child.traverse((node) => {
        const mats = Array.isArray(node.material) ? node.material : [node.material];
        for (const mat of mats.filter(Boolean)) syncOverlayMaterialOpacity(mat);
      });
    }
  }

  function createCorticalPatchMaterial(colorHex, baseOpacity, { hatched = false, radiusMm = 10 } = {}) {
    const sigma = Math.max(1, radiusMm * 0.58);
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color(colorHex) },
        uOpacity: { value: baseOpacity },
        uHatched: { value: hatched ? 1.0 : 0.0 },
        uSigma: { value: sigma },
      },
      vertexShader:
        'attribute float aWeight;\n' +
        'attribute float aDist;\n' +
        'varying float vWeight;\n' +
        'varying float vDist;\n' +
        'varying vec3 vMniPos;\n' +
        '#include <clipping_planes_pars_vertex>\n' +
        'void main() {\n' +
        '  vWeight = aWeight;\n' +
        '  vDist = aDist;\n' +
        '  vMniPos = position;\n' +
        '  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);\n' +
        '  gl_Position = projectionMatrix * mvPosition;\n' +
        '  #include <clipping_planes_vertex>\n' +
        '}',
      fragmentShader:
        'uniform vec3 uColor;\n' +
        'uniform float uOpacity;\n' +
        'uniform float uHatched;\n' +
        'uniform float uSigma;\n' +
        'varying float vWeight;\n' +
        'varying float vDist;\n' +
        'varying vec3 vMniPos;\n' +
        '#include <clipping_planes_pars_fragment>\n' +
        'void main() {\n' +
        '  #include <clipping_planes_fragment>\n' +
        '  float nd = vDist / max(0.5, uSigma);\n' +
        '  float ring1 = exp(-pow((nd - 1.0) * 7.5, 2.0)) * 0.42;\n' +
        '  float ring2 = exp(-pow((nd - 1.95) * 7.5, 2.0)) * 0.24;\n' +
        '  float hatch = 1.0;\n' +
        '  if (uHatched > 0.5) {\n' +
        '    float stripe = sin((vMniPos.y + vMniPos.z) * 1.4);\n' +
        '    hatch = 0.72 + 0.28 * smoothstep(-0.2, 0.2, stripe);\n' +
        '  }\n' +
        '  float alpha = clamp((vWeight * 0.62 + ring1 + ring2) * hatch * uOpacity, 0.0, 1.0);\n' +
        '  if (alpha < 0.008) discard;\n' +
        '  vec3 tint = mix(uColor, vec3(1.0), clamp(ring1 * 0.55, 0.0, 0.45));\n' +
        '  gl_FragColor = vec4(tint, alpha);\n' +
        '  #include <colorspace_fragment>\n' +
        '}',
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      clipping: true,
      clippingPlanes: [clipPlane, hemiClipPlane],
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    mat.userData.markerBaseOpacity = baseOpacity;
    return mat;
  }

  function createPinpointSprite(mni, colorHex, size = 2.6, baseOpacity = 0.92, { clippingPlanes = null } = {}) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(mni), 3));
    const mat = new THREE.PointsMaterial({
      color: colorHex,
      size,
      map: spriteTexture,
      transparent: true,
      opacity: baseOpacity,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      sizeAttenuation: true,
      ...(clippingPlanes?.length ? { clippingPlanes } : {}),
    });
    mat.userData.markerBaseOpacity = baseOpacity;
    const pts = new THREE.Points(geo, mat);
    pts.renderOrder = renderOrder.ACTIVITY_POINTS;
    pts.userData = { pickable: false };
    return pts;
  }

  function clearVisualOverlayGroup() {
    for (const child of [...visualOverlayGroup.children]) {
      child.traverse((node) => {
        if (node.geometry) node.geometry.dispose();
        const mats = Array.isArray(node.material) ? node.material : [node.material];
        for (const mat of mats.filter(Boolean)) mat.dispose();
      });
      visualOverlayGroup.remove(child);
    }
    activeCorticalSurfacePatchCount = 0;
    activeStreamlineHighlightSegments = 0;
  }

  function applyRegionSurfacePatches() {
    const matchedTargets = new Set();
    for (const regId of Object.keys(regionsById)) {
      const group = regionsById[regId];
      for (const child of group.children) {
        if (!child.isMesh || !child.material?.uniforms?.uPatchCount) continue;
        child.material.uniforms.uPatchCount.value = 0;
      }
    }
    const patches = activeVisualOverlays?.surfacePatches ?? [];
    const currentLessonCatalog = getLessonCatalog();
    if (!patches.length || !currentLessonCatalog) {
      activeRegionSurfacePatchTargets = 0;
      return;
    }
    for (const regId of Object.keys(regionsById)) {
      const group = regionsById[regId];
      const perHemi = { L: [], R: [] };
      for (const patch of patches) {
        if (!patch.entityId.startsWith('region.')) continue;
        const entity = currentLessonCatalog.entitiesById?.[patch.entityId];
        if (!entity || entity.renderer?.id !== regId) continue;
        if (patch.hemi === 'L' || patch.hemi === 'R') {
          perHemi[patch.hemi].push(patch);
        } else {
          perHemi.L.push(patch);
          perHemi.R.push(patch);
        }
      }
      for (const child of group.children) {
        if (!child.isMesh || !child.material?.uniforms?.uPatchCount) continue;
        const h = child.userData?.hemi;
        const list = (h === 'L' || h === 'R') ? perHemi[h].slice(0, maxRegionPatches) : [];
        const u = child.material.uniforms;
        u.uPatchCount.value = list.length;
        if (list.length > 0) matchedTargets.add(`${regId}:${h ?? 'all'}`);
        for (let i = 0; i < list.length; i++) {
          const p = list[i];
          u.uPatchCenter.value[i].set(p.centerMni[0], p.centerMni[1], p.centerMni[2]);
          u.uPatchRadius.value[i] = p.radiusMm;
          if (p.normalAxis) {
            u.uPatchNormalAxis.value[i].set(p.normalAxis[0], p.normalAxis[1], p.normalAxis[2]);
          } else {
            u.uPatchNormalAxis.value[i].set(0, 0, 0);
          }
          u.uPatchNormalMinDot.value[i] = p.normalMinDot;
          u.uPatchColor.value[i].set(p.color ?? '#38e8d6');
          u.uPatchIntensity.value[i] = p.intensity;
        }
      }
    }
    activeRegionSurfacePatchTargets = matchedTargets.size;
  }

  function computeVisualOverlayBuildKey() {
    const patches = activeVisualOverlays?.surfacePatches ?? [];
    const highlights = activeVisualOverlays?.streamlineHighlights ?? [];
    const cortexPatches = patches.filter((p) => p.entityId === 'layer.cortex');
    const hasOrHighlight = highlights.some((hl) => hl.entityId === 'pathway.optic-radiation');
    const currentLessonCatalog = getLessonCatalog();
    const tractParts = highlights
      .filter((hl) => hl.entityId.startsWith('tract.'))
      .map((hl) => {
        const entity = currentLessonCatalog?.entitiesById?.[hl.entityId];
        const tractId = entity?.renderer?.id ?? hl.entityId.slice('tract.'.length);
        const tr = tractsById[tractId];
        const th = tractHemi[tractId];
        return `${tractId}:${lessonAllows('tract', tractId) ? 1 : 0}:${th?.L ? 1 : 0}${th?.R ? 1 : 0}:${tr?.L?.coords?.length ? 1 : 0}${tr?.R?.coords?.length ? 1 : 0}`;
      });
    return buildVisualOverlayKey({
      hemiState,
      cortexPatches,
      highlights,
      brainAllowed: lessonAllows('layer', 'brain'),
      brainGraphReady: Boolean(getBrainSurfaceGraph()),
      hasOrHighlight,
      orAllowed: lessonAllows('layer', 'or'),
      orLoaded: Boolean(getFibres()),
      tractParts,
      fibreFilterInputKey: getFibreFilterInputKey() ?? '',
    });
  }

  function rebuildVisualOverlayMeshes({ force = false } = {}) {
    const nextKey = computeVisualOverlayBuildKey();
    if (!force && nextKey === lastVisualOverlayBuildKey) return;
    lastVisualOverlayBuildKey = nextKey;
    clearVisualOverlayGroup();
    const patches = activeVisualOverlays?.surfacePatches ?? [];
    const highlights = activeVisualOverlays?.streamlineHighlights ?? [];
    const brainSurfaceGraph = getBrainSurfaceGraph();
    const brainVertexNormals = getBrainVertexNormals();
    const FIB = getFibres();
    const currentLessonCatalog = getLessonCatalog();
    const tractFilterMasksByGroup = getTractFilterMasksByGroup();

    if (brainSurfaceGraph && lessonAllows('layer', 'brain') && patches.length > 0) {
      for (const patch of patches) {
        if (patch.entityId !== 'layer.cortex') continue;
        const geoData = extractGeodesicCorticalPatch(brainSurfaceGraph, {
          centerMni: patch.centerMni,
          radiusMm: patch.radiusMm,
          normalAxis: patch.normalAxis,
          normalMinDot: patch.normalMinDot,
          vertexNormals: brainVertexNormals,
          maxSnapDistanceMm: Math.max(24, patch.radiusMm * 1.6),
        });
        if (!geoData.matched || geoData.triangleCount === 0) continue;
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(geoData.positions, 3));
        geo.setAttribute('aWeight', new THREE.BufferAttribute(geoData.weights, 1));
        geo.setAttribute('aDist', new THREE.BufferAttribute(geoData.distancesMm, 1));
        geo.setIndex(new THREE.BufferAttribute(geoData.indices, 1));
        const baseOpacity = 0.68 * patch.intensity;
        const mat = createCorticalPatchMaterial(patch.color ?? '#38e8d6', baseOpacity, {
          hatched: false,
          radiusMm: patch.radiusMm,
        });
        mat.userData.overlayBaseOpacity = baseOpacity;
        syncOverlayMaterialOpacity(mat);
        const mesh = new THREE.Mesh(geo, mat);
        mesh.renderOrder = renderOrder.ANTERIOR;
        mesh.userData = { pickable: false, patchId: patch.id };
        visualOverlayGroup.add(mesh);
        activeCorticalSurfacePatchCount++;
      }
    }

    for (const hl of highlights) {
      const colorHex = hl.color ?? (hl.kind === 'disconnection' ? '#ff7a6b' : '#ffb85c');
      const c = new THREE.Color(colorHex);
      const colorRgb = [c.r, c.g, c.b];
      if (hl.entityId === 'pathway.optic-radiation' && FIB) {
        for (const h of ['L', 'R']) {
          if (!hemiState[h] || !lessonAllows('layer', 'or')) continue;
          const seg = extractHighlightedStreamlineSegments(FIB[h], {
            centerMni: hl.centerMni,
            radiusMm: hl.radiusMm,
            colorRgb,
            maxSegments: Infinity,
          });
          if (seg.segmentCount === 0) continue;
          const geo = new THREE.BufferGeometry();
          geo.setAttribute('position', new THREE.BufferAttribute(seg.positions, 3));
          geo.setAttribute('color', new THREE.BufferAttribute(seg.colors, 3));
          const baseOpacity = Math.max(0.18, Math.min(0.46, 0.44 / Math.pow(Math.max(1, seg.segmentCount / 1500), 0.24)));
          const hlMat = new THREE.LineBasicMaterial({
            vertexColors: true,
            transparent: true,
            opacity: baseOpacity,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
          });
          hlMat.userData.overlayBaseOpacity = baseOpacity;
          syncOverlayMaterialOpacity(hlMat);
          const lines = new THREE.LineSegments(geo, hlMat);
          lines.renderOrder = renderOrder.ANTERIOR;
          lines.userData = { pickable: false, highlightId: hl.id, hemi: h };
          visualOverlayGroup.add(lines);
          activeStreamlineHighlightSegments += seg.segmentCount;
        }
        continue;
      }
      if (hl.entityId.startsWith('tract.')) {
        const entity = currentLessonCatalog?.entitiesById?.[hl.entityId];
        const tractId = entity?.renderer?.id ?? hl.entityId.slice('tract.'.length);
        const tr = tractsById[tractId];
        if (!tr || !lessonAllows('tract', tractId)) continue;
        for (const h of ['L', 'R']) {
          if (hl.hemi && hl.hemi !== h) continue;
          if (!hemiState[h] || !(tractHemi[tractId]?.[h] ?? true)) continue;
          const flat = tr[h];
          if (!flat?.coords?.length) continue;
          const mask = tractFilterMasksByGroup[`${tractId}:${h}`] ?? null;
          const seg = extractHighlightedStreamlineSegments(flat, {
            centerMni: hl.centerMni,
            radiusMm: hl.radiusMm,
            colorRgb,
            maxSegments: Infinity,
            mask,
          });
          if (seg.segmentCount === 0) continue;
          const geo = new THREE.BufferGeometry();
          geo.setAttribute('position', new THREE.BufferAttribute(seg.positions, 3));
          geo.setAttribute('color', new THREE.BufferAttribute(seg.colors, 3));
          const baseOpacity = Math.max(0.18, Math.min(0.46, 0.44 / Math.pow(Math.max(1, seg.segmentCount / 1500), 0.24)));
          const hlMat = new THREE.LineBasicMaterial({
            vertexColors: true,
            transparent: true,
            opacity: baseOpacity,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
          });
          hlMat.userData.overlayBaseOpacity = baseOpacity;
          syncOverlayMaterialOpacity(hlMat);
          const lines = new THREE.LineSegments(geo, hlMat);
          lines.renderOrder = renderOrder.ANTERIOR;
          lines.userData = { pickable: false, highlightId: hl.id, hemi: h };
          visualOverlayGroup.add(lines);
          activeStreamlineHighlightSegments += seg.segmentCount;
        }
      }
    }
  }

  function computeMarkerSurfaceKey(markers = getLessonAnnotations()?.markers ?? []) {
    return buildMarkerSurfaceKey({
      markers,
      brainAllowed: lessonAllows('layer', 'brain'),
      graphReady: Boolean(getBrainSurfaceGraph()),
      markerSurface: activeVisualOverlays?.markerSurface,
    });
  }

  function syncMarkerSurfaceState({ force = false } = {}) {
    const markers = getLessonAnnotations()?.markers ?? [];
    const nextKey = computeMarkerSurfaceKey(markers);
    if (!force && nextKey === lastMarkerSurfaceKey) return;
    lastMarkerSurfaceKey = nextKey;
    rebuildLessonMarkers(markers);
  }

  function rebuildLessonMarkers(markers = []) {
    clearMarkerGroup();
    lastMarkerSurfaceKey = computeMarkerSurfaceKey(markers);
    activeCorticalGeodesicPatchCount = 0;
    const markerClip = { clippingPlanes: [clipPlane, hemiClipPlane] };
    const brainSurfaceGraph = getBrainSurfaceGraph();
    for (const marker of markers) {
      if (marker.kind === 'sulcus') {
        const ribbon = buildTaperedSulcusRibbonData(marker.pointsMni, {
          segments: 48,
          maxRadiusMm: 0.78,
          minRadiusMm: 0.18,
          radialSegments: 8,
        });
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(ribbon.positions, 3));
        geo.setAttribute('normal', new THREE.BufferAttribute(ribbon.normals, 3));
        geo.setIndex(new THREE.BufferAttribute(ribbon.indices, 1));
        const mat = makeRegionMaterial(0xffd166, 0.74, markerClip);
        mat.userData.markerBaseOpacity = 0.74;
        mat.userData.markerBaseColor = 0xffd166;
        const mesh = new THREE.Mesh(geo, mat);
        mesh.renderOrder = renderOrder.ANTERIOR;
        mesh.userData = { pickable: false, markerId: marker.id, markerKind: marker.kind };
        markerGroup.add(mesh);
        markerObjectsById[marker.id] = mesh;
        continue;
      }
      if (marker.kind === 'landmark') {
        const holder = new THREE.Group();
        holder.userData = { pickable: false, markerId: marker.id, markerKind: marker.kind };
        const localRoot = new THREE.Group();
        localRoot.position.set(...marker.mni);
        localRoot.userData = { pickable: false, isMarkerLocalRoot: true };
        const haloMat = makeRegionMaterial(0xd8e6f4, 0.42, markerClip);
        haloMat.userData.markerBaseOpacity = 0.42;
        haloMat.userData.markerBaseColor = 0xd8e6f4;
        const halo = new THREE.Mesh(
          new THREE.SphereGeometry(marker.radiusMm, 24, 18),
          haloMat,
        );
        halo.renderOrder = renderOrder.REGION;
        const pin = createPinpointSprite([0, 0, 0], 0xf2f7fc, 2.6, 0.92, markerClip);
        localRoot.add(halo, pin);
        holder.add(localRoot);
        markerGroup.add(holder);
        markerObjectsById[marker.id] = holder;
        continue;
      }
      const isLesion = marker.kind === 'lesion';
      const baseHex = isLesion ? 0xff6b6b : 0x43dccb;
      const pinHex = isLesion ? 0xffb3ad : 0x9cf3e9;
      const holder = new THREE.Group();
      holder.userData = { pickable: false, markerId: marker.id, markerKind: marker.kind };
      const localRoot = new THREE.Group();
      localRoot.position.set(...marker.mni);
      localRoot.userData = { pickable: false, isMarkerLocalRoot: true };
      const wantSurface = Boolean(activeVisualOverlays?.markerSurface?.[marker.id])
        && lessonAllows('layer', 'brain')
        && Boolean(brainSurfaceGraph);
      const patch = wantSurface
        ? extractGeodesicCorticalPatch(brainSurfaceGraph, {
          centerMni: marker.mni,
          radiusMm: marker.radiusMm,
          maxSnapDistanceMm: Math.max(20, marker.radiusMm * 1.5),
        })
        : null;
      if (patch?.matched && patch.triangleCount > 0) {
        const patchGeo = new THREE.BufferGeometry();
        patchGeo.setAttribute('position', new THREE.BufferAttribute(patch.positions, 3));
        patchGeo.setAttribute('aWeight', new THREE.BufferAttribute(patch.weights, 1));
        patchGeo.setAttribute('aDist', new THREE.BufferAttribute(patch.distancesMm, 1));
        patchGeo.setIndex(new THREE.BufferAttribute(patch.indices, 1));
        const patchMat = createCorticalPatchMaterial(baseHex, isLesion ? 0.72 : 0.66, {
          hatched: isLesion,
          radiusMm: marker.radiusMm,
        });
        const patchMesh = new THREE.Mesh(patchGeo, patchMat);
        patchMesh.renderOrder = renderOrder.ANTERIOR;
        patchMesh.userData = { pickable: false, markerId: marker.id, markerKind: marker.kind };
        holder.add(patchMesh);
        activeCorticalGeodesicPatchCount++;

        const ringMat = makeRegionMaterial(baseHex, 0.44, markerClip);
        ringMat.userData.markerBaseOpacity = 0.44;
        const ring = new THREE.Mesh(
          new THREE.TorusGeometry(Math.max(1.8, marker.radiusMm * 0.42), 0.14, 8, 28),
          ringMat,
        );
        ring.renderOrder = renderOrder.ANTERIOR;
        localRoot.add(ring);
      } else {
        const haloMat = makeRegionMaterial(baseHex, 0.36, markerClip);
        haloMat.userData.markerBaseOpacity = 0.36;
        const halo = new THREE.Mesh(
          new THREE.SphereGeometry(marker.radiusMm * 0.88, 24, 18),
          haloMat,
        );
        halo.renderOrder = renderOrder.REGION;
        const ringAMat = makeRegionMaterial(baseHex, 0.56, markerClip);
        ringAMat.userData.markerBaseOpacity = 0.56;
        const ringA = new THREE.Mesh(
          new THREE.TorusGeometry(marker.radiusMm * 0.92, 0.14, 8, 32),
          ringAMat,
        );
        ringA.renderOrder = renderOrder.ANTERIOR;
        const ringBMat = makeRegionMaterial(baseHex, 0.48, markerClip);
        ringBMat.userData.markerBaseOpacity = 0.48;
        const ringB = new THREE.Mesh(
          new THREE.TorusGeometry(marker.radiusMm * 0.92, 0.14, 8, 32),
          ringBMat,
        );
        ringB.rotation.x = Math.PI / 2;
        ringB.renderOrder = renderOrder.ANTERIOR;
        localRoot.add(halo, ringA, ringB);
      }
      localRoot.add(createPinpointSprite([0, 0, 0], pinHex, 2.4, 0.92, markerClip));
      holder.add(localRoot);
      markerGroup.add(holder);
      markerObjectsById[marker.id] = holder;
    }
    applyMarkerGroupOpacity(currentMarkerOpacity);
    onMarkersRebuilt();
  }

  function reset() {
    clearMarkerGroup();
    clearVisualOverlayGroup();
    activeCorticalGeodesicPatchCount = 0;
    activeVisualOverlays = EMPTY_VISUAL_OVERLAYS;
    applyRegionSurfacePatches();
    lastMarkerSurfaceKey = '';
    lastVisualOverlayBuildKey = '';
    currentMarkerOpacity = 1;
  }

  function setVisualOverlays(overlays = null) {
    activeVisualOverlays = normalizeVisualOverlays(overlays);
    syncMarkerSurfaceState();
    applyRegionSurfacePatches();
    rebuildVisualOverlayMeshes();
  }

  const api = {
    clearMarkerGroup,
    syncMarkerMaterialOpacity,
    syncOverlayMaterialOpacity,
    applyMarkerGroupOpacity,
    createCorticalPatchMaterial,
    createPinpointSprite,
    clearVisualOverlayGroup,
    applyRegionSurfacePatches,
    computeVisualOverlayBuildKey,
    rebuildVisualOverlayMeshes,
    computeMarkerSurfaceKey,
    syncMarkerSurfaceState,
    rebuildLessonMarkers,
    setVisualOverlays,
    reset,
    get markerObjectsById() { return markerObjectsById; },
    get activeVisualOverlays() { return activeVisualOverlays; },
    get currentMarkerOpacity() { return currentMarkerOpacity; },
  };
  if (import.meta.env && import.meta.env.DEV) {
    Object.defineProperties(api, {
      activeCorticalGeodesicPatchCount: { get: () => activeCorticalGeodesicPatchCount, enumerable: true },
      activeCorticalSurfacePatchCount: { get: () => activeCorticalSurfacePatchCount, enumerable: true },
      activeRegionSurfacePatchTargets: { get: () => activeRegionSurfacePatchTargets, enumerable: true },
      activeStreamlineHighlightSegments: { get: () => activeStreamlineHighlightSegments, enumerable: true },
    });
  }
  return Object.freeze(api);
}
