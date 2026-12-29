import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { assetUrl, fetchCachedJson } from '../asset-fetch.js';
import { decodeOrFibres, decodeSwmFibres, decodeTractFibres } from '../fibre-binary.js';
import { assertTractMetadataMatches } from '../tract-metadata.js';
import { createFibreEndpointIndex } from '../fibre-endpoint-filter.js';
import { buildSurfaceMeshGraph } from './conformal-markers.js';
import {
  disposeCollectedResources,
  disposeObject3DResources,
  disposePreparedOrObjects,
  disposePreparedSwmObjects,
  disposePreparedTractObjects,
  prepareOrLayerObjects,
  prepareSwmLayerObjects,
  prepareTractLayerObjects,
  publishOrLayerObjects,
  publishSwmLayerObjects,
  publishTractLayerObjects,
  rollbackOrLayerObjects,
  rollbackSwmLayerObjects,
  rollbackTractLayerObjects,
  writeFlatFibrePoint,
} from './fibre-layer.js';

export const MAX_REGION_PATCHES = 4;
export const MAX_OPTIONAL_REGION_CACHE = 16;

export { writeFlatFibrePoint };

export function isOptionalRegion(reg) {
  return reg?.catalogStatus === 'atlas-available';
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

  function handleBrainFailure(error) {
    brainLoadStarted = false;
    console.warn('brain load failed:', error);
  }

  function loadBrain() {
    if (brainLoadStarted) return;
    brainLoadStarted = true;
    new GLTFLoader().load(assetUrl('models/brain_mni.glb'), (g) => {
      const sharedMaterials = new Set(brainMat ? [brainMat] : []);
      const overwrittenMaterials = new Set();
      const candidateScene = g?.scene ?? null;
      let nextGraph = null;
      let nextNormals = null;

      try {
        if (!candidateScene) {
          throw new Error('brain GLB missing scene');
        }
        candidateScene.traverse((n) => {
          if (n.isMesh) {
            if (!n.geometry.attributes.normal) n.geometry.computeVertexNormals();
            if (!nextGraph && n.geometry.attributes.position && n.geometry.index) {
              nextGraph = buildSurfaceMeshGraph(
                n.geometry.attributes.position.array,
                n.geometry.index.array,
              );
              nextNormals = n.geometry.attributes.normal.array;
            }
            const originalMaterials = Array.isArray(n.material) ? n.material : [n.material];
            for (const mat of originalMaterials) {
              if (mat && !sharedMaterials.has(mat)) {
                overwrittenMaterials.add(mat);
              }
            }
            n.material = brainMat;
            n.renderOrder = renderOrder.BRAIN;
          }
        });
      } catch (error) {
        disposeCollectedResources([candidateScene], {
          skipMaterials: sharedMaterials,
          extraMaterials: overwrittenMaterials,
        });
        handleBrainFailure(error);
        return;
      }

      if (overwrittenMaterials.size > 0) {
        try {
          disposeCollectedResources([], {
            skipMaterials: sharedMaterials,
            extraMaterials: overwrittenMaterials,
          });
        } catch {
          // Best-effort disposal of replaced GLB materials.
        }
      }

      const prevChildren = [...brainGroup.children];
      const prevGraph = brainSurfaceGraph;
      const prevNormals = brainVertexNormals;
      try {
        for (const child of prevChildren) {
          brainGroup.remove(child);
        }
        brainGroup.add(candidateScene);
        brainSurfaceGraph = nextGraph ?? prevGraph;
        brainVertexNormals = nextNormals ?? prevNormals;
        bumpLabelGeometryRevision();
        reapplyLessonMaterialFactors(brainGroup);
        if (hasLessonMarkers()) {
          syncMarkerSurfaceState();
        }
        rebuildVisualOverlayMeshes();
        requestRender();
      } catch (error) {
        try {
          candidateScene.parent?.remove(candidateScene);
          brainGroup.remove(candidateScene);
        } catch {
          // Best-effort detach before restoring prior state.
        }
        for (const child of prevChildren) {
          try {
            if (!brainGroup.children.includes(child)) {
              brainGroup.add(child);
            }
          } catch {
            // Best-effort restore of prior children.
          }
        }
        brainSurfaceGraph = prevGraph;
        brainVertexNormals = prevNormals;
        disposeObject3DResources(candidateScene, { skipMaterials: sharedMaterials });
        handleBrainFailure(error);
        return;
      }

      if (prevChildren.length) {
        disposeCollectedResources(prevChildren, { skipMaterials: sharedMaterials });
      }
    }, undefined, handleBrainFailure);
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
        let staged = null;
        let published = false;
        try {
          staged = prepareOrLayerObjects({
            n,
            np,
            coords,
            orCapBaseSize,
            spriteTexture,
            renderOrder,
            hemiState,
          });
          published = true;
          FIB = publishOrLayerObjects(staged, {
            fibreGroup,
            orLines,
            orCaps,
            opticRadiationProfiles,
          });
          opticRadiationFiring.init();
          rebuildVisualOverlayMeshes();
          bumpLabelGeometryRevision();
          reapplyLessonMaterialFactors(fibreGroup);
          notifyPickerGeometryChanged();
          requestRender();
        } catch (error) {
          if (published) {
            rollbackOrLayerObjects(staged, { fibreGroup, orLines, orCaps });
            FIB = null;
            opticRadiationFiring?.clear?.();
          } else {
            disposePreparedOrObjects(staged);
          }
          throw error;
        }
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
    fetchCachedJson('data/tracts_metadata.json').then((metadata) => {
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
      fetch(assetUrl('data/tract_activity.json')).then((r) => {
        if (!r.ok) throw new Error(`tract activity request failed (${r.status})`);
        return r.json();
      }),
      ensureFibreEndpointIndex(),
    ]).then(([{ tracts }, activity, endpointIndex]) => {
      let staged = null;
      let published = false;
      try {
        staged = prepareTractLayerObjects({
          tracts,
          activity,
          tractsById,
          tractHemi,
          hemiState,
          tractCapBaseSize,
          spriteTexture,
          renderOrder,
        });
        fibreEndpointIndex = endpointIndex;
        tractActivityMeta = activity;
        published = true;
        publishTractLayerObjects(staged, { tractsById, tractStartIsAByProfile });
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
      } catch (error) {
        if (published) {
          rollbackTractLayerObjects(staged, { tractsById });
        } else {
          disposePreparedTractObjects(staged);
        }
        tractActivityMeta = null;
        tractGeometryLoad = null;
        throw error;
      }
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
      let staged = null;
      let published = false;
      try {
        staged = prepareSwmLayerObjects({
          decoded,
          maxSwm,
          swmTexContoursPerRow,
          renderOrder,
          hemiState,
        });
        fibreEndpointIndex = endpointIndex;
        swmAllCoords = staged.allCoords;
        swmNp = staged.np;
        published = true;
        publishSwmLayerObjects(staged, {
          swmGroup,
          SWM,
          swmSourceIndices,
          swmLines,
          swmContextLines,
          swmDots,
          swmGeo,
          swmPointsMat,
        });
        recalculateFibreFilter({ geometryChanged: true });
        markSwmPositionsDirty();
        reapplyLessonMaterialFactors(swmGroup);
        notifyPickerGeometryChanged();
      } catch (error) {
        if (published) {
          rollbackSwmLayerObjects(staged, {
            swmGroup,
            SWM,
            swmSourceIndices,
            swmLines,
            swmContextLines,
            swmDots,
            swmGeo,
            swmPointsMat,
          });
          swmAllCoords = null;
          swmNp = 0;
        } else {
          disposePreparedSwmObjects(staged);
        }
        throw error;
      }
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
