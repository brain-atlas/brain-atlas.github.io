import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { assetUrl, fetchCachedJson } from '../asset-fetch.js';
import { decodeOrFibres, decodeSwmFibres, decodeTractFibres } from '../fibre-binary.js';
import { assertTractMetadataMatches } from '../tract-metadata.js';
import { rawStartIsEndpointA } from '../activity/association-impulses.js';
import {
  createContourDistanceProfile,
  createContourDistanceProfileFromFlat,
} from '../activity/physical-contour-travel.js';
import { createSwmVibration } from '../activity/swm-vibration.js';
import { createFibreEndpointIndex } from '../fibre-endpoint-filter.js';
import { buildSurfaceMeshGraph } from './conformal-markers.js';

export const MAX_REGION_PATCHES = 4;
export const MAX_OPTIONAL_REGION_CACHE = 16;

export function isOptionalRegion(reg) {
  return reg?.catalogStatus === 'atlas-available';
}

export function writeFlatFibrePoint(coords, fibreIndex, np, t, target, offset) {
  const clamped = Math.max(0, Math.min(1, t)) * (np - 1);
  const i = Math.min(np - 2, Math.floor(clamped));
  const f = clamped - i;
  const a = (fibreIndex * np + i) * 3;
  const b = a + 3;
  target[offset] = coords[a] + (coords[b] - coords[a]) * f;
  target[offset + 1] = coords[a + 1] + (coords[b + 1] - coords[a + 1]) * f;
  target[offset + 2] = coords[a + 2] + (coords[b + 2] - coords[a + 2]) * f;
}

export function makeRegionMaterial(hex, opacity, { clippingPlanes = null } = {}) {
  const useClipping = Boolean(clippingPlanes?.length);
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(hex) },
      uOpacity: { value: opacity },
      uPatchCount: { value: 0 },
      uPatchCenter: { value: Array.from({ length: MAX_REGION_PATCHES }, () => new THREE.Vector3()) },
      uPatchRadius: { value: new Array(MAX_REGION_PATCHES).fill(1) },
      uPatchNormalAxis: { value: Array.from({ length: MAX_REGION_PATCHES }, () => new THREE.Vector3()) },
      uPatchNormalMinDot: { value: new Array(MAX_REGION_PATCHES).fill(-1) },
      uPatchColor: { value: Array.from({ length: MAX_REGION_PATCHES }, () => new THREE.Color(0x38e8d6)) },
      uPatchIntensity: { value: new Array(MAX_REGION_PATCHES).fill(0) },
    },
    vertexShader:
      'varying vec3 vN; varying vec3 vV; varying vec3 vMniPos; varying vec3 vMniNormal;\n' +
      (useClipping ? '#include <clipping_planes_pars_vertex>\n' : '') +
      'void main(){\n' +
      '  vMniPos = position;\n' +
      '  float rawLen = length(normal);\n' +
      '  vMniNormal = rawLen > 1e-6 ? normal / rawLen : vec3(0.0, 0.0, 1.0);\n' +
      '  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);\n' +
      '  float vLen = length(mvPosition.xyz);\n' +
      '  vV = vLen > 1e-6 ? -mvPosition.xyz / vLen : vec3(0.0, 0.0, 1.0);\n' +
      '  vec3 nrm = normalMatrix * normal;\n' +
      '  float nLen = length(nrm);\n' +
      '  vN = nLen > 1e-6 ? nrm / nLen : vec3(0.0, 0.0, 1.0);\n' +
      '  gl_Position = projectionMatrix * mvPosition;\n' +
      (useClipping ? '  #include <clipping_planes_vertex>\n' : '') +
      '}',
    fragmentShader:
      'uniform vec3 uColor; uniform float uOpacity;\n' +
      'uniform int uPatchCount;\n' +
      'uniform vec3 uPatchCenter[4];\n' +
      'uniform float uPatchRadius[4];\n' +
      'uniform vec3 uPatchNormalAxis[4];\n' +
      'uniform float uPatchNormalMinDot[4];\n' +
      'uniform vec3 uPatchColor[4];\n' +
      'uniform float uPatchIntensity[4];\n' +
      'varying vec3 vN; varying vec3 vV; varying vec3 vMniPos; varying vec3 vMniNormal;\n' +
      (useClipping ? '#include <clipping_planes_pars_fragment>\n' : '') +
      'void main(){\n' +
      (useClipping ? '  #include <clipping_planes_fragment>\n' : '') +
      '  float nLen = length(vN);\n' +
      '  float vLen = length(vV);\n' +
      '  vec3 n = nLen > 1e-6 ? vN / nLen : vec3(0.0, 0.0, 1.0);\n' +
      '  vec3 v = vLen > 1e-6 ? vV / vLen : vec3(0.0, 0.0, 1.0);\n' +
      '  float ndotv = clamp(abs(dot(n, v)), 0.0, 1.0);\n' +
      '  float fres = pow(max(0.0, 1.0 - ndotv), 2.2);\n' +
      '  float alpha = clamp(uOpacity * (0.14 + 1.9 * fres), 0.0, 1.0);\n' +
      '  vec3 outColor = uColor;\n' +
      '  if (uPatchCount > 0) {\n' +
      '    float mnLen = length(vMniNormal);\n' +
      '    vec3 mn = mnLen > 1e-6 ? vMniNormal / mnLen : vec3(0.0, 0.0, 1.0);\n' +
      '    float totalW = 0.0;\n' +
      '    vec3 accumColor = vec3(0.0);\n' +
      '    for (int i = 0; i < 4; i++) {\n' +
      '      if (i >= uPatchCount) break;\n' +
      '      float sigma = max(0.5, uPatchRadius[i] * 0.6);\n' +
      '      float dist = length(vMniPos - uPatchCenter[i]);\n' +
      '      float normD = dist / sigma;\n' +
      '      float w = exp(-0.5 * normD * normD);\n' +
      '      float ring = exp(-pow((normD - 1.0) * 6.0, 2.0)) * 0.22;\n' +
      '      float axLen = length(uPatchNormalAxis[i]);\n' +
      '      float hemiGuard = 1.0;\n' +
      '      if (axLen > 0.5 && uPatchNormalMinDot[i] > -0.999) {\n' +
      '        float d = dot(mn, uPatchNormalAxis[i] / axLen);\n' +
      '        float lo = max(-1.0, uPatchNormalMinDot[i] - 0.12);\n' +
      '        float hi = max(lo + 1e-4, min(1.0, uPatchNormalMinDot[i] + 0.12));\n' +
      '        hemiGuard = smoothstep(lo, hi, d);\n' +
      '      }\n' +
      '      float contrib = clamp((w + ring) * hemiGuard * uPatchIntensity[i], 0.0, 1.0);\n' +
      '      accumColor += uPatchColor[i] * contrib;\n' +
      '      totalW += contrib;\n' +
      '    }\n' +
      '    if (totalW > 1e-4) {\n' +
      '      float mixAmt = clamp(totalW, 0.0, 1.0);\n' +
      '      outColor = mix(outColor, accumColor / totalW, mixAmt);\n' +
      '      alpha = clamp(alpha + mixAmt * 0.52, 0.0, 1.0);\n' +
      '    }\n' +
      '  }\n' +
      '  gl_FragColor = vec4(outColor, alpha);\n' +
      '  #include <colorspace_fragment>\n' +
      '}',
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    ...(useClipping ? { clipping: true, clippingPlanes } : {}),
  });
}

function fetchBinary(path) {
  return fetch(assetUrl(path)).then((response) => {
    if (!response.ok) throw new Error(`binary asset request failed (${response.status}): ${path}`);
    return response.arrayBuffer();
  });
}

export function createAssetLoader({
  brainGroup,
  brainMat,
  clipPlane,
  hemiClipPlane,
  regionGroup,
  regionsById,
  regionMetadataById,
  regionMeshFailures,
  fibreGroup,
  orLines,
  orCaps,
  opticRadiationProfiles,
  opticRadiationFiring,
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
  swmGeo,
  swmPointsMat,
  hemiState,
  regionHemi,
  renderOrder,
  spriteTexture,
  orCapBaseSize = 2.5,
  tractCapBaseSize = 2.2,
  swmTexContoursPerRow = 128,
  maxSwm = 15000,
  maxOptionalRegionCache = MAX_OPTIONAL_REGION_CACHE,
  getCutawayPosition,
  lessonAllows,
  reapplyLessonMaterialFactors,
  applyRegionMesh,
  applyTractMesh,
  applyRegionSurfacePatches,
  syncMarkerSurfaceState,
  rebuildVisualOverlayMeshes,
  syncDynamicLessonLabels,
  hasLessonMarkers,
  initTractImpulses,
  recalculateFibreFilter,
  markSwmPositionsDirty,
  bumpLabelGeometryRevision,
  notifyPickerGeometryChanged,
  buildPanel,
  refreshRegionFailureControls,
  markViewerReady,
  failViewerReady,
  announce = () => {},
  requestRender,
}) {
  let brainSurfaceGraph = null;
  let brainVertexNormals = null;
  let brainLoadStarted = false;

  const regionMeshLoads = new Set();
  const regionLoadGeneration = new Map();
  const optionalRegionLru = new Set();
  const regionGlbLoader = new GLTFLoader();
  const regionGlbCache = new Map();
  let _regions = null;

  let FIB = null;
  let orLoadStarted = false;

  let tractMetadata = null;
  let tractsMeta = null;
  let tractActivityMeta = null;
  let tractGeometryLoad = null;

  let fibreEndpointIndexPromise = null;
  let fibreEndpointIndex = null;

  let swmLoadStarted = false;
  let swmAllCoords = null;
  let swmNp = 0;

  function syncBrainClipPlanes() {
    const constant = 80 - (getCutawayPosition() / 100) * 160;
    if (hemiState.L && hemiState.R) {
      clipPlane.normal.set(-1, 0, 0);
      clipPlane.constant = constant;
      hemiClipPlane.normal.set(1, 0, 0);
      hemiClipPlane.constant = 1000;
    } else if (hemiState.L && !hemiState.R) {
      clipPlane.normal.set(-1, 0, 0);
      clipPlane.constant = constant;
      hemiClipPlane.normal.set(-1, 0, 0);
      hemiClipPlane.constant = 0;
    } else if (!hemiState.L && hemiState.R) {
      clipPlane.normal.set(1, 0, 0);
      clipPlane.constant = constant;
      hemiClipPlane.normal.set(1, 0, 0);
      hemiClipPlane.constant = 0;
    } else {
      clipPlane.normal.set(-1, 0, 0);
      clipPlane.constant = -1000;
      hemiClipPlane.normal.set(1, 0, 0);
      hemiClipPlane.constant = -1000;
    }
  }

  function syncBrainTransparency() {
    const nextTransparent = brainMat.opacity < 0.995;
    if (brainMat.transparent !== nextTransparent) {
      brainMat.transparent = nextTransparent;
      brainMat.needsUpdate = true;
    }
    brainMat.depthWrite = !nextTransparent;
  }

  function loadBrain() {
    if (brainLoadStarted) return;
    brainLoadStarted = true;
    new GLTFLoader().load(assetUrl('models/brain_mni.glb'), (g) => {
      g.scene.traverse((n) => {
        if (n.isMesh) {
          if (!n.geometry.attributes.normal) n.geometry.computeVertexNormals();
          if (!brainSurfaceGraph && n.geometry.attributes.position && n.geometry.index) {
            brainSurfaceGraph = buildSurfaceMeshGraph(
              n.geometry.attributes.position.array,
              n.geometry.index.array,
            );
            brainVertexNormals = n.geometry.attributes.normal.array;
          }
          n.material = brainMat;
          n.renderOrder = renderOrder.BRAIN;
        }
      });
      brainGroup.add(g.scene);
      bumpLabelGeometryRevision();
      reapplyLessonMaterialFactors(brainGroup);
      if (hasLessonMarkers()) {
        syncMarkerSurfaceState();
      }
      rebuildVisualOverlayMeshes();
      requestRender();
    }, undefined, (e) => {
      brainLoadStarted = false;
      console.warn('brain load failed:', e);
    });
  }

  function regionHasActiveHemi(id) {
    const rh = regionHemi[id] || { L: true, R: true };
    return Boolean((hemiState.L && rh.L) || (hemiState.R && rh.R));
  }

  function regionIsEffectivelyVisible(id) {
    return Boolean(regionsById[id]?.visible && regionHasActiveHemi(id));
  }

  function touchOptionalRegion(id) {
    if (!isOptionalRegion(regionMetadataById[id])) return;
    optionalRegionLru.delete(id);
    optionalRegionLru.add(id);
  }

  function isRegionMeshLoading(id, hemi) {
    return regionMeshLoads.has(`${id}:${hemi}`);
  }

  function loadRegionGlbMeshes(file) {
    if (!regionGlbCache.has(file)) {
      const promise = regionGlbLoader.loadAsync(assetUrl(file)).then((gltf) => {
        const meshes = new Map();
        gltf.scene.traverse((node) => {
          if (node.isMesh && node.geometry) {
            meshes.set(node.name, node.geometry);
            if (node.parent?.name && !meshes.has(node.parent.name)) {
              meshes.set(node.parent.name, node.geometry);
            }
          }
        });
        return meshes;
      }).catch((error) => {
        regionGlbCache.delete(file);
        throw error;
      });
      regionGlbCache.set(file, promise);
    }
    return regionGlbCache.get(file);
  }

  function loadRegionMeshes(reg) {
    if (!reg) return;
    const group = regionsById[reg.id];
    if (!group) return;
    if (isOptionalRegion(reg)) touchOptionalRegion(reg.id);
    const matByHemi = new Map();
    for (const child of group.children) {
      if (child.isMesh && child.userData?.hemi && child.material && !matByHemi.has(child.userData.hemi)) {
        matByHemi.set(child.userData.hemi, child.material);
      }
    }
    for (const hemi of Object.keys(reg.meshes)) {
      const loadKey = `${reg.id}:${hemi}`;
      if (regionMeshLoads.has(loadKey)) continue;
      regionMeshLoads.add(loadKey);
      const loadToken = (regionLoadGeneration.get(loadKey) ?? 0) + 1;
      regionLoadGeneration.set(loadKey, loadToken);
      let mat = matByHemi.get(hemi);
      if (!mat) {
        mat = makeRegionMaterial(reg.color, reg.opacity);
        matByHemi.set(hemi, mat);
      }
      const meshMaterial = mat;
      const meshMeta = reg.meshes[hemi];
      loadRegionGlbMeshes(meshMeta.file).then((meshes) => {
        if (regionLoadGeneration.get(loadKey) !== loadToken) return;
        const nodeKey = meshMeta.node ?? `${reg.id}_${hemi}`;
        const geom = meshes.get(nodeKey) ?? (meshes.size === 1 ? meshes.values().next().value : null);
        if (!geom) {
          regionMeshLoads.delete(loadKey);
          regionMeshFailures.set(loadKey, reg);
          refreshRegionFailureControls(reg);
          return;
        }
        regionMeshFailures.delete(loadKey);
        refreshRegionFailureControls(reg);
        if (!geom.attributes.normal) geom.computeVertexNormals();
        if (!geom.boundingSphere) geom.computeBoundingSphere();
        const mesh = new THREE.Mesh(geom, meshMaterial);
        mesh.frustumCulled = true;
        mesh.renderOrder = renderOrder.REGION;
        mesh.userData = { hemi };
        mesh.visible = hemiState[hemi] && (regionHemi[reg.id] ? regionHemi[reg.id][hemi] : true);
        group.add(mesh);
        bumpLabelGeometryRevision();
        reapplyLessonMaterialFactors(group);
        applyRegionMesh(reg.id);
        applyRegionSurfacePatches();
        syncDynamicLessonLabels();
        if (isOptionalRegion(reg)) evictOptionalRegions();
        notifyPickerGeometryChanged();
      }).catch((error) => {
        if (regionLoadGeneration.get(loadKey) !== loadToken) return;
        regionMeshLoads.delete(loadKey);
        regionMeshFailures.set(loadKey, reg);
        refreshRegionFailureControls(reg);
        announce(`${reg.name} ${hemi} mesh failed to load. Retry available.`);
        console.warn('region mesh failed:', meshMeta.file, error);
      });
    }
  }

  function ensureVisibleOptionalRegionsLoaded() {
    for (const id of Object.keys(regionsById)) {
      const reg = regionMetadataById[id];
      if (!isOptionalRegion(reg)) continue;
      if (!lessonAllows('region', id) || !regionHasActiveHemi(id)) continue;
      const group = regionsById[id];
      const missingMesh = Object.keys(reg.meshes).some((hemi) => {
        const loadKey = `${id}:${hemi}`;
        return !regionMeshLoads.has(loadKey)
          && !regionMeshFailures.has(loadKey)
          && !group.children.some((c) => c.isMesh && c.userData?.hemi === hemi);
      });
      if (missingMesh) {
        loadRegionMeshes(reg);
      } else {
        touchOptionalRegion(id);
      }
    }
  }

  function disposeOptionalRegion(id) {
    const reg = regionMetadataById[id];
    const group = regionsById[id];
    if (!isOptionalRegion(reg) || !group) return false;
    let disposedAny = false;
    const disposedMats = new Set();
    for (const hemi of Object.keys(reg.meshes)) {
      const meshMeta = reg.meshes[hemi];
      if (meshMeta.file.includes('regions_default.glb')) continue;
      const loadKey = `${id}:${hemi}`;
      regionLoadGeneration.set(loadKey, (regionLoadGeneration.get(loadKey) ?? 0) + 1);
      regionMeshLoads.delete(loadKey);
      regionMeshFailures.delete(loadKey);
      regionGlbCache.delete(meshMeta.file);
    }
    const children = [...group.children];
    for (const child of children) {
      if (!child.isMesh) continue;
      const meshMeta = reg.meshes[child.userData?.hemi];
      if (meshMeta?.file?.includes('regions_default.glb')) continue;
      group.remove(child);
      child.geometry?.dispose();
      const materials = Array.isArray(child.material) ? child.material : [child.material];
      for (const mat of materials) {
        if (mat && !disposedMats.has(mat)) {
          disposedMats.add(mat);
          mat.dispose();
        }
      }
      disposedAny = true;
    }
    optionalRegionLru.delete(id);
    if (disposedAny) refreshRegionFailureControls(reg);
    return disposedAny;
  }

  function evictOptionalRegions({ forceAll = false } = {}) {
    let evicted = false;
    if (forceAll) {
      for (const id of [...optionalRegionLru]) {
        if (disposeOptionalRegion(id)) evicted = true;
      }
    } else {
      const hidden = [];
      for (const id of optionalRegionLru) {
        if (!regionIsEffectivelyVisible(id)) hidden.push(id);
      }
      while (hidden.length > maxOptionalRegionCache) {
        if (disposeOptionalRegion(hidden.shift())) evicted = true;
      }
    }
    if (evicted) {
      bumpLabelGeometryRevision();
      notifyPickerGeometryChanged();
    }
  }

  function loadRegions() {
    Promise.all([
      fetchCachedJson('data/entities.json'),
      fetchCachedJson('data/julich_regions.json'),
    ]).then(([entities, complete]) => {
      const completeById = new Map(complete.regions.map((region) => [region.id, region]));
      const legacyRegionIds = entities.entities
        .filter(({ renderer: binding }) => binding.kind === 'region')
        .map(({ renderer: binding }) => binding.id);
      const regions = [
        ...legacyRegionIds.map((id) => completeById.get(id)).filter(Boolean),
        ...complete.regions.filter(({ catalogStatus }) => catalogStatus === 'atlas-available'),
      ];
      for (const reg of regions) {
        const group = new THREE.Group();
        group.userData = { id: reg.id, name: reg.name, parent: reg.parent };
        regionGroup.add(group);
        regionsById[reg.id] = group;
        regionMetadataById[reg.id] = reg;
      }
      _regions = regions;
      buildPanel(regions, tractsMeta);
      markViewerReady('regions');
    }).catch((e) => {
      console.warn('regions manifest failed:', e);
      failViewerReady(e);
    });
  }

  function loadFibres() {
    if (orLoadStarted) return;
    orLoadStarted = true;
    fetch(assetUrl('data/or_fibres.json'))
      .then((r) => {
        if (!r.ok) throw new Error(`OR manifest request failed (${r.status})`);
        return r.json();
      })
      .then((manifest) => fetchBinary(manifest.binary).then((buf) => decodeOrFibres(manifest, buf)))
      .then(({ n, np, coords }) => {
        FIB = { L: [], R: [] };
        const SPLINE_N = 128;
        const linePos = {
          L: new Float32Array(n * SPLINE_N * 2 * 3),
          R: new Float32Array(n * SPLINE_N * 2 * 3),
        };
        const capPos = { L: new Float32Array(n * 2 * 3), R: new Float32Array(n * 2 * 3) };
        let lineOff = 0;
        let capOff = 0;
        const raw = Array.from({ length: np }, () => new THREE.Vector3());
        for (let f = 0; f < n; f++) {
          const base = f * np * 3;
          const forward = coords[base + 1] >= coords[base + (np - 1) * 3 + 1];
          for (let p = 0; p < np; p++) {
            const idx = forward ? p : (np - 1 - p);
            const o = base + idx * 3;
            raw[p].set(coords[o], coords[o + 1], coords[o + 2]);
          }
          const L = new THREE.CatmullRomCurve3(raw, false, 'centripetal').getSpacedPoints(SPLINE_N);
          const R = L.map((v) => new THREE.Vector3(-v.x, v.y, v.z));
          opticRadiationProfiles.set(L, createContourDistanceProfile(L));
          opticRadiationProfiles.set(R, createContourDistanceProfile(R));
          FIB.L.push(L);
          FIB.R.push(R);
          for (let i = 0; i < L.length - 1; i++) {
            const aL = L[i];
            const bL = L[i + 1];
            linePos.L[lineOff] = aL.x; linePos.L[lineOff + 1] = aL.y; linePos.L[lineOff + 2] = aL.z;
            linePos.L[lineOff + 3] = bL.x; linePos.L[lineOff + 4] = bL.y; linePos.L[lineOff + 5] = bL.z;
            linePos.R[lineOff] = -aL.x; linePos.R[lineOff + 1] = aL.y; linePos.R[lineOff + 2] = aL.z;
            linePos.R[lineOff + 3] = -bL.x; linePos.R[lineOff + 4] = bL.y; linePos.R[lineOff + 5] = bL.z;
            lineOff += 6;
          }
          const lgnL = L[0];
          const v1L = L[L.length - 1];
          capPos.L[capOff] = lgnL.x; capPos.L[capOff + 1] = lgnL.y; capPos.L[capOff + 2] = lgnL.z;
          capPos.L[capOff + 3] = v1L.x; capPos.L[capOff + 4] = v1L.y; capPos.L[capOff + 5] = v1L.z;
          capPos.R[capOff] = -lgnL.x; capPos.R[capOff + 1] = lgnL.y; capPos.R[capOff + 2] = lgnL.z;
          capPos.R[capOff + 3] = -v1L.x; capPos.R[capOff + 4] = v1L.y; capPos.R[capOff + 5] = v1L.z;
          capOff += 6;
        }
        const lineMat = new THREE.LineBasicMaterial({ color: 0xffb060, transparent: true, opacity: 0.07, blending: THREE.AdditiveBlending, depthWrite: false });
        const orCapMat = new THREE.PointsMaterial({ color: 0xffd373, size: orCapBaseSize, sizeAttenuation: false, map: spriteTexture, transparent: true, opacity: 0.5, depthWrite: false });
        for (const h of ['L', 'R']) {
          const hemiLineMat = h === 'L' ? lineMat : lineMat.clone();
          const hemiCapMat = h === 'L' ? orCapMat : orCapMat.clone();
          const lg = new THREE.BufferGeometry();
          lg.setAttribute('position', new THREE.BufferAttribute(linePos[h], 3));
          const lines = new THREE.LineSegments(lg, hemiLineMat);
          lines.visible = hemiState[h];
          lines.renderOrder = renderOrder.OR_LINES;
          lines.userData = { hemi: h };
          fibreGroup.add(lines);
          orLines[h] = lines;
          const cg = new THREE.BufferGeometry();
          cg.setAttribute('position', new THREE.BufferAttribute(capPos[h], 3));
          const caps = new THREE.Points(cg, hemiCapMat);
          caps.visible = hemiState[h];
          caps.renderOrder = renderOrder.ENDPOINT_CAPS;
          caps.userData = { hemi: h, pickable: false };
          fibreGroup.add(caps);
          orCaps[h] = caps;
        }
        opticRadiationFiring.init();
        rebuildVisualOverlayMeshes();
        bumpLabelGeometryRevision();
        reapplyLessonMaterialFactors(fibreGroup);
        notifyPickerGeometryChanged();
        requestRender();
      }).catch((e) => {
        orLoadStarted = false;
        console.warn('fibres load failed:', e);
      });
  }

  function ensureFibreEndpointIndex() {
    if (!fibreEndpointIndexPromise) {
      fibreEndpointIndexPromise = fetch(assetUrl('data/fibre_endpoints.json'))
        .then((response) => {
          if (!response.ok) throw new Error(`fibre endpoint data request failed (${response.status})`);
          return response.json();
        })
        .then((artifact) => {
          fibreEndpointIndex = createFibreEndpointIndex(artifact);
          recalculateFibreFilter({ geometryChanged: true });
          return fibreEndpointIndex;
        })
        .catch((error) => {
          fibreEndpointIndexPromise = null;
          throw error;
        });
    }
    return fibreEndpointIndexPromise;
  }

  function loadTractMetadata() {
    fetch(assetUrl('data/tracts_metadata.json')).then((response) => {
      if (!response.ok) throw new Error(`tract metadata request failed (${response.status})`);
      return response.json();
    }).then((metadata) => {
      if (metadata.schemaVersion !== 1 || !Array.isArray(metadata.tracts)) throw new Error('unsupported tract metadata');
      tractMetadata = metadata;
      tractsMeta = metadata.tracts;
      for (const tract of tractsMeta) {
        tractHemi[tract.id] = tractHemi[tract.id] || { L: true, R: true };
        const group = new THREE.Group();
        group.userData = { id: tract.id, name: tract.name, stream: tract.stream };
        tractGroup.add(group);
        tractsById[tract.id] = { group, lines: {}, contextLines: {}, caps: {}, profiles: { L: [], R: [] }, L: [], R: [], rgb: null };
      }
      if (_regions) buildPanel(_regions, tractsMeta);
      markViewerReady('tracts');
    }).catch((e) => {
      console.warn('tract metadata load failed:', e);
      failViewerReady(e);
    });
  }

  function loadTracts() {
    if (tractGeometryLoad) return tractGeometryLoad;
    tractGeometryLoad = Promise.all([
      fetch(assetUrl('data/tracts.json'))
        .then((response) => {
          if (!response.ok) throw new Error(`tract geometry request failed (${response.status})`);
          return response.json();
        })
        .then((tractSource) => {
          assertTractMetadataMatches(tractSource, tractMetadata);
          return fetchBinary(tractSource.binary).then((bin) => decodeTractFibres(tractSource, bin));
        }),
      fetch(assetUrl('data/tract_activity.json')).then((r) => r.json()),
      ensureFibreEndpointIndex(),
    ]).then(([{ tracts }, activity, endpointIndex]) => {
      fibreEndpointIndex = endpointIndex;
      tractActivityMeta = activity;
      const activityById = new Map(activity.tracts.map((t) => [t.id, t]));
      for (const tr of tracts) {
        const baseColor = new THREE.Color(tr.color);
        const mat = new THREE.LineBasicMaterial({ color: baseColor, transparent: true, opacity: 0.06, blending: THREE.AdditiveBlending, depthWrite: false });
        const capColor = baseColor.clone().multiplyScalar(1.3);
        capColor.r = Math.min(1, capColor.r);
        capColor.g = Math.min(1, capColor.g);
        capColor.b = Math.min(1, capColor.b);
        const capMat = new THREE.PointsMaterial({
          color: capColor,
          size: tractCapBaseSize, sizeAttenuation: false, map: spriteTexture, transparent: true, opacity: 0.6, depthWrite: false,
        });
        const entry = tractsById[tr.id];
        entry.rgb = [baseColor.r, baseColor.g, baseColor.b];
        const classifier = activityById.get(tr.id)?.endpointA?.classifier;
        for (const h of ['L', 'R']) {
          const hemiMat = h === 'L' ? mat : mat.clone();
          const hemiCapMat = h === 'L' ? capMat : capMat.clone();
          const { count, np, coords } = tr[h];
          entry[h] = { count, np, coords };
          entry.profiles[h].length = 0;
          for (let f = 0; f < count; f++) {
            const profile = createContourDistanceProfileFromFlat(coords, f * np * 3, np);
            entry.profiles[h].push(profile);
            if (classifier) tractStartIsAByProfile.set(profile, rawStartIsEndpointA(profile, classifier));
          }
          const maxIndices = count * Math.max(0, np - 1) * 2;
          const IndexArray = count * np > 65535 ? Uint32Array : Uint16Array;
          const capPos = new Float32Array(count * 2 * 3);
          const vis = hemiState[h] && tractHemi[tr.id][h];
          const g = new THREE.BufferGeometry();
          g.setAttribute('position', new THREE.BufferAttribute(coords, 3));
          g.setIndex(new THREE.BufferAttribute(new IndexArray(maxIndices), 1).setUsage(THREE.DynamicDrawUsage));
          g.setDrawRange(0, 0);
          const lines = new THREE.LineSegments(g, hemiMat);
          lines.userData = { tractId: tr.id, hemi: h };
          lines.visible = vis;
          lines.renderOrder = renderOrder.TRACT_LINES;
          entry.group.add(lines);
          entry.lines[h] = lines;
          const ctxGeo = new THREE.BufferGeometry();
          ctxGeo.setAttribute('position', g.attributes.position);
          ctxGeo.setIndex(new THREE.BufferAttribute(new IndexArray(maxIndices), 1).setUsage(THREE.DynamicDrawUsage));
          ctxGeo.setDrawRange(0, 0);
          const ctxMat = new THREE.LineBasicMaterial({
            color: baseColor,
            transparent: true,
            opacity: 0.06 * 0.14,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
          });
          const contextLines = new THREE.LineSegments(ctxGeo, ctxMat);
          contextLines.userData = { tractId: tr.id, hemi: h, pickable: false, isContextLines: true };
          contextLines.visible = false;
          contextLines.renderOrder = renderOrder.TRACT_LINES;
          entry.group.add(contextLines);
          entry.contextLines[h] = contextLines;
          const cg = new THREE.BufferGeometry();
          cg.setAttribute('position', new THREE.BufferAttribute(capPos, 3).setUsage(THREE.DynamicDrawUsage));
          cg.setDrawRange(0, 0);
          const caps = new THREE.Points(cg, hemiCapMat);
          caps.userData = { tractId: tr.id, hemi: h, pickable: false };
          caps.visible = vis;
          caps.renderOrder = renderOrder.ENDPOINT_CAPS;
          entry.group.add(caps);
          entry.caps[h] = caps;
        }
      }
      initTractImpulses(activity);
      recalculateFibreFilter({ geometryChanged: true });
      for (const id in tractsById) {
        reapplyLessonMaterialFactors(tractsById[id].group);
        applyTractMesh(id);
      }
      rebuildVisualOverlayMeshes();
      syncDynamicLessonLabels();
      notifyPickerGeometryChanged();
      requestRender();
    }).catch((e) => {
      tractGeometryLoad = null;
      console.warn('tract geometry load failed:', e);
    });
    return tractGeometryLoad;
  }

  function loadSwm() {
    if (swmLoadStarted) return;
    swmLoadStarted = true;
    Promise.all([
      fetch(assetUrl('data/swm_fibres.json'))
        .then((r) => {
          if (!r.ok) throw new Error(`SWM manifest request failed (${r.status})`);
          return r.json();
        })
        .then((manifest) => fetchBinary(manifest.binary).then((bin) => decodeSwmFibres(manifest, bin))),
      ensureFibreEndpointIndex(),
    ]).then(([decoded, endpointIndex]) => {
      fibreEndpointIndex = endpointIndex;
      const { n, np, coords, len: lens, lloc } = decoded;
      swmAllCoords = coords;
      swmNp = np;
      const stride = np * 3;
      const hemis = new Uint8Array(n); // 0 = L, 1 = R
      let countL = 0;
      let countR = 0;
      for (let idx = 0; idx < n; idx++) {
        let mx = 0;
        const base = idx * stride;
        for (let p = 0; p < np; p++) mx += coords[base + p * 3];
        if (mx / np >= 0) { hemis[idx] = 1; countR++; }
        else { countL++; }
      }
      const coordsL = new Float32Array(countL * stride);
      const coordsR = new Float32Array(countR * stride);
      const texWidth = swmTexContoursPerRow * np;
      const texHeight = Math.max(1, Math.ceil(n / swmTexContoursPerRow));
      const texData = new Float32Array(texWidth * texHeight * 4);
      const homePositions = swmGeo.attributes.position.array;
      const paramsArr = swmGeo.attributes.aParams.array;
      const srcIdxArr = swmGeo.attributes.aSourceIndex.array;
      swmDots.length = 0;
      swmSourceIndices.L.length = 0;
      swmSourceIndices.R.length = 0;
      let writeL = 0;
      let writeR = 0;
      for (let idx = 0; idx < n; idx++) {
        const base = idx * stride;
        const isRight = hemis[idx] === 1;
        const h = isRight ? 'R' : 'L';
        swmSourceIndices[h].push(idx);
        if (isRight) {
          coordsR.set(coords.subarray(base, base + stride), writeR);
          writeR += stride;
        } else {
          coordsL.set(coords.subarray(base, base + stride), writeL);
          writeL += stride;
        }
        const row = Math.floor(idx / swmTexContoursPerRow);
        const colBase = (idx - row * swmTexContoursPerRow) * np;
        for (let p = 0; p < np; p++) {
          const so = base + p * 3;
          const to = (row * texWidth + colBase + p) * 4;
          texData[to] = coords[so];
          texData[to + 1] = coords[so + 1];
          texData[to + 2] = coords[so + 2];
          texData[to + 3] = 1;
        }
        const Lown = (lens && lens[idx]) || 25;
        const Ll = (lloc && lloc[idx]) || Lown;
        const vib = createSwmVibration({ ownLength: Lown, localMeanLength: Ll });
        swmDots.push({ hemi: h, sourceIndex: idx, ...vib });
        if (idx < maxSwm) {
          writeFlatFibrePoint(coords, idx, np, vib.home, homePositions, idx * 3);
          const po = idx * 4;
          paramsArr[po] = vib.home;
          paramsArr[po + 1] = vib.amplitude;
          paramsArr[po + 2] = vib.frequency;
          paramsArr[po + 3] = vib.phase;
          srcIdxArr[idx] = idx;
        }
      }
      const coordsTex = new THREE.DataTexture(texData, texWidth, texHeight, THREE.RGBAFormat, THREE.FloatType);
      coordsTex.minFilter = THREE.NearestFilter;
      coordsTex.magFilter = THREE.NearestFilter;
      coordsTex.generateMipmaps = false;
      coordsTex.needsUpdate = true;
      swmPointsMat.uniforms.uCoords.value?.dispose();
      swmPointsMat.uniforms.uCoords.value = coordsTex;
      swmPointsMat.uniforms.uTexSize.value.set(texWidth, texHeight);
      swmPointsMat.uniforms.uNp.value = np;
      swmGeo.attributes.position.needsUpdate = true;
      swmGeo.attributes.aParams.needsUpdate = true;
      swmGeo.attributes.aSourceIndex.needsUpdate = true;
      SWM.L = { count: countL, np, coords: coordsL };
      SWM.R = { count: countR, np, coords: coordsR };
      const grainMat = new THREE.LineBasicMaterial({ color: 0x9a90c0, transparent: true, opacity: 0.08, blending: THREE.AdditiveBlending, depthWrite: false });
      for (const h of ['L', 'R']) {
        const { count, coords: hemiCoords } = SWM[h];
        const maxIndices = count * Math.max(0, np - 1) * 2;
        const IndexArray = count * np > 65535 ? Uint32Array : Uint16Array;
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(hemiCoords, 3));
        g.setIndex(new THREE.BufferAttribute(new IndexArray(maxIndices), 1).setUsage(THREE.DynamicDrawUsage));
        g.setDrawRange(0, 0);
        const hemiGrainMat = h === 'L' ? grainMat : grainMat.clone();
        const lines = new THREE.LineSegments(g, hemiGrainMat);
        lines.visible = hemiState[h];
        lines.userData = { hemi: h };
        lines.renderOrder = renderOrder.SWM_LINES;
        swmGroup.add(lines);
        swmLines[h] = lines;
        const ctxGeo = new THREE.BufferGeometry();
        ctxGeo.setAttribute('position', g.attributes.position);
        ctxGeo.setIndex(new THREE.BufferAttribute(new IndexArray(maxIndices), 1).setUsage(THREE.DynamicDrawUsage));
        ctxGeo.setDrawRange(0, 0);
        const ctxMat = new THREE.LineBasicMaterial({
          color: 0x9a90c0,
          transparent: true,
          opacity: 0.08 * 0.14,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        });
        const contextLines = new THREE.LineSegments(ctxGeo, ctxMat);
        contextLines.visible = false;
        contextLines.userData = { hemi: h, pickable: false, isContextLines: true };
        contextLines.renderOrder = renderOrder.SWM_LINES;
        swmGroup.add(contextLines);
        swmContextLines[h] = contextLines;
      }
      recalculateFibreFilter({ geometryChanged: true });
      markSwmPositionsDirty();
      reapplyLessonMaterialFactors(swmGroup);
      notifyPickerGeometryChanged();
    }).catch((e) => {
      swmLoadStarted = false;
      console.warn('swm load failed:', e);
    });
  }

  function ensureVisibilityAssets(entityIds, catalog, { skipOptionalRegions = false } = {}) {
    for (const entityId of entityIds) {
      const { kind, id } = catalog.entitiesById[entityId].renderer;
      if (kind === 'layer' && id === 'brain') loadBrain();
      if (kind === 'layer' && id === 'or') loadFibres();
      if (kind === 'layer' && id === 'swm') loadSwm();
      if (kind === 'region') {
        const reg = regionMetadataById[id];
        if (!isOptionalRegion(reg) || (!skipOptionalRegions && regionHasActiveHemi(id))) {
          loadRegionMeshes(reg);
        }
      }
      if (kind === 'tract') loadTracts();
    }
  }

  return Object.freeze({
    syncBrainClipPlanes,
    syncBrainTransparency,
    loadBrain,
    makeRegionMaterial,
    loadRegionGlbMeshes,
    loadRegionMeshes,
    loadRegions,
    ensureVisibleOptionalRegionsLoaded,
    disposeOptionalRegion,
    evictOptionalRegions,
    touchOptionalRegion,
    regionHasActiveHemi,
    regionIsEffectivelyVisible,
    isRegionMeshLoading,
    loadFibres,
    loadTractMetadata,
    loadTracts,
    loadSwm,
    ensureFibreEndpointIndex,
    ensureVisibilityAssets,
    get brainSurfaceGraph() { return brainSurfaceGraph; },
    get brainVertexNormals() { return brainVertexNormals; },
    get fib() { return FIB; },
    get tractActivityMeta() { return tractActivityMeta; },
    get fibreEndpointIndex() { return fibreEndpointIndex; },
    get swmAllCoords() { return swmAllCoords; },
    get swmNp() { return swmNp; },
  });
}
