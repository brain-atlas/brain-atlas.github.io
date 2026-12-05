import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { assetUrl, fetchCachedJson } from './asset-fetch.js';
import { decodeOrFibres, decodeSwmFibres, decodeTractFibres } from './fibre-binary.js';
import { ANT_PATHS, LANDMARKS, SPHERES } from './pathways.js';
import { assertTractMetadataMatches } from './tract-metadata.js';
import {
  advanceAssociationTime,
  associationGroupsFromManifest,
  associationModelFromManifest,
  canonicalContourDistance,
  createAssociationImpulseEngine,
  updateAssociationEventPool,
} from './activity/association-impulses.js';
import {
  DIRECTED_TRAVEL_SPEED_MNI_MM_PER_DISPLAY_SECOND,
  contourTransitDuration,
  createContourDistanceProfile,
  createContourDistanceProfileFromFlat,
  distanceAfterDisplayTime,
  sampleContourDistance,
} from './activity/physical-contour-travel.js';
import { createSwmVibration, vibrationContourParameter } from './activity/swm-vibration.js';
import { createFrameDeltaReader } from './activity/frame-time.js';
import {
  ALL_FIBRE_FILTER,
  createFibreEndpointIndex,
  filterFibreEndpoints,
  writeFilteredFlatEndpointPositions,
  writeFilteredFlatLineSegments,
} from './fibre-endpoint-filter.js';
import { createRendererAdapter } from './lesson/renderer-adapter.js';
import { createCameraTransition, sampleCameraTransition } from './ui/camera-transition.js';
import { createVisibilityTransition, sampleVisibilityTransition } from './ui/visibility-transition.js';
import {
  deriveViewerPowerState,
  latestStageIntersection,
  needsContinuousViewerFrames,
  rectIntersectsViewport,
} from './ui/viewer-power.js';
import { createOpticRadiationFiring } from './renderer/optic-radiation-firing.js';
import { createLabelLayer } from './renderer/labels.js';
import { createAnatomyPicker } from './renderer/picking.js';
import { createPanelBridge } from './renderer/panel-bridge.js';

// ---------------------------------------------------------------------------
const stage = document.getElementById('stage');
const rendererReducedMotionQuery = matchMedia('(prefers-reduced-motion: reduce)');
let reduce = rendererReducedMotionQuery.matches;
rendererReducedMotionQuery.addEventListener('change', ({ matches }) => {
  reduce = matches;
  if (matches) controls.autoRotate = false;
  applyLessonPlaybackRequest();
  notifyViewerPowerState();
  requestViewerRender();
});

const viewerReadyParts = new Set();
let resolveViewerReady, rejectViewerReady;
export const viewerReady = new Promise((resolve, reject) => {
  resolveViewerReady = resolve;
  rejectViewerReady = reject;
});
function markViewerReady(part) {
  viewerReadyParts.add(part);
  if (viewerReadyParts.has('regions') && viewerReadyParts.has('tracts')) resolveViewerReady();
}
function failViewerReady(error) {
  rejectViewerReady(error instanceof Error ? error : new Error(String(error)));
}

const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
renderer.setClearColor(0x000000, 0);
renderer.localClippingEnabled = true;
stage.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(45, 1, 1, 5000);
const HOME = new THREE.Vector3(210, 75, -195);   // right / above / anterior 3-quarter
camera.position.copy(HOME);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.target.set(0, 0, 0);
controls.autoRotate = false;
controls.autoRotateSpeed = 0.55;
controls.minDistance = 30;
controls.maxDistance = 900;
controls.screenSpacePanning = true;
if (import.meta.env.DEV) window.__view = { camera, controls, scene, THREE };

scene.add(new THREE.AmbientLight(0x8ea4c8, 0.85));
const key = new THREE.DirectionalLight(0xffffff, 1.1); key.position.set(1, 1.2, 1.4); scene.add(key);
const fill = new THREE.DirectionalLight(0x88aaff, 0.5); fill.position.set(-1.2, -0.4, -1); scene.add(fill);

// ---------------------------------------------------------------------------
// MNI/ICBM RAS -> scene transform. This is the ONLY runtime coordinate transform.
//   +x = right,  +y = up (MNI superior),  +z = posterior (MNI -anterior).
// Proper -90 deg R-axis rotation (determinant +1) preserves left/right and chirality.
const MNI_CENTER = new THREE.Vector3(0, -17.5, 5);
const MNI_SCALE = 1.0;
const sceneFromMni = new THREE.Matrix4()
  .makeScale(MNI_SCALE, MNI_SCALE, MNI_SCALE)
  .multiply(new THREE.Matrix4().makeRotationX(-Math.PI / 2))
  .multiply(new THREE.Matrix4().makeTranslation(-MNI_CENTER.x, -MNI_CENTER.y, -MNI_CENTER.z));
const mniGroup = new THREE.Group();
mniGroup.matrixAutoUpdate = false;
mniGroup.matrix.copy(sceneFromMni);
mniGroup.matrixWorldNeedsUpdate = true;
scene.add(mniGroup);

// Shared geometry bounding-box cache (used by label layout and ray broadphase)
const geometryBoundsCache = new WeakMap();

function objectIsRendered(object) {
  for (let current = object; current; current = current.parent) {
    if (!current.visible) return false;
    if (current === scene) break;
  }
  const materials = Array.isArray(object.material) ? object.material : [object.material];
  if (!materials.filter(Boolean).length) return true;
  return materials.filter(Boolean).some((material) => {
    if (material.uniforms?.uOpacity) return material.uniforms.uOpacity.value > 0.01;
    return material.opacity === undefined || material.opacity > 0.01;
  });
}

// ---------------------------------------------------------------------------
// Layer 1: Brain surface (MNI152NLin2009cAsym template shell)
const clipPlane = new THREE.Plane(new THREE.Vector3(-1, 0, 0), 80);
const brainMat = new THREE.MeshStandardMaterial({
  color: 0x9fb4d6, transparent: true, opacity: 0.16, roughness: 0.6, metalness: 0.02,
  side: THREE.DoubleSide, depthWrite: false, clippingPlanes: [clipPlane], flatShading: false,
});
const brainGroup = new THREE.Group(); mniGroup.add(brainGroup);
let brainLoadStarted = false;
function loadBrain() {
  if (brainLoadStarted) return;
  brainLoadStarted = true;
  new GLTFLoader().load(assetUrl('models/brain_mni.glb'), (g) => {
    g.scene.traverse((n) => {
      if (n.isMesh) {
        if (!n.geometry.attributes.normal) n.geometry.computeVertexNormals();
        n.material = brainMat;
      }
    });
    brainGroup.add(g.scene);
    labels.bumpGeometryRevision();
    reapplyLessonMaterialFactors(brainGroup);
    requestViewerRender();
  }, undefined, (e) => {
    brainLoadStarted = false;
    console.warn('brain load failed:', e);
  });
}

// Shared point sprite
function createSpriteTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.3, 'rgba(255,255,255,0.85)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd; g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}
const SPR = createSpriteTexture();

// ---------------------------------------------------------------------------
// Layer 2: Schematic anterior pathway (eye -> chiasm -> LGN) + landmark spheres
const NP = 26;
const flows = [];
const anteriorGroup = new THREE.Group(); mniGroup.add(anteriorGroup);
for (const path of ANT_PATHS) {
  const col = new THREE.Color(path.color);
  const curve = new THREE.CatmullRomCurve3(path.cp.map((v) => new THREE.Vector3(...v)), false, 'centripetal');
  anteriorGroup.add(new THREE.Mesh(
    new THREE.TubeGeometry(curve, 90, 0.8, 8, false),
    new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.55, depthWrite: false }),
  ));
  anteriorGroup.add(new THREE.Mesh(
    new THREE.TubeGeometry(curve, 80, 1.9, 8, false),
    new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.08, blending: THREE.AdditiveBlending, depthWrite: false }),
  ));

  const pos = new Float32Array(NP * 3);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
  const points = new THREE.Points(geo, new THREE.PointsMaterial({
    color: col, size: 1.25, map: SPR, transparent: true, depthWrite: false,
    blending: THREE.AdditiveBlending, sizeAttenuation: true,
  }));
  anteriorGroup.add(points);
  flows.push({ profile: createContourDistanceProfile(curve.getSpacedPoints(128)), geo, pos, points });
}

const sphereGeo = new THREE.SphereGeometry(1, 20, 20);
const sphereMat = new THREE.MeshBasicMaterial({ color: 0xe8f0fb });
const landmarkMarkersById = {};
for (const s of SPHERES) {
  const material = sphereMat.clone();
  material.userData.inspectionBaseColor = material.color.getHex();
  const m = new THREE.Mesh(sphereGeo, material);
  m.userData = { landmarkId: s.id };
  m.position.set(...s.p); m.scale.setScalar(s.r); anteriorGroup.add(m);
  landmarkMarkersById[s.id] = m;
}

// ---------------------------------------------------------------------------
// Layer 3: Anatomical labels (CSS2DRenderer + leader SVG)
const labels = createLabelLayer({
  stage,
  scene,
  camera,
  mniGroup,
  landmarks: LANDMARKS,
  boundsCache: geometryBoundsCache,
  getAnatomyCatalog: () => picker.catalog,
  getHighlightedInspectableId: () => picker.highlightedId,
  getBrainState: () => ({ opacity: brainMat.opacity, visible: brainGroup.visible, clipConstant: clipPlane.constant }),
  getOwnerObjects(label) {
    if (label.inspectable) return [landmarkMarkersById[label.id]].filter(objectIsRendered);
    const entity = picker.catalog?.entitiesById[label.owner];
    if (!entity) return [];
    if (entity.renderer.id === 'or') return [orLines[label.hemi]].filter((o) => o && objectIsRendered(o));
    return (regionsById[entity.renderer.id]?.children ?? [])
      .filter((o) => o.isMesh && o.userData.hemi === label.hemi && objectIsRendered(o));
  },
  getFocusObjects: (entity) => lessonRendererObjects(entity),
  objectIsRendered,
  requestRender: () => requestViewerRender(),
});
const labelGroup = labels.group;
if (import.meta.env.DEV) window.__view.labels = labels.diagnostics;

// ---------------------------------------------------------------------------
// Layer 4: Jülich-Brain region shells
const regionGroup = new THREE.Group(); mniGroup.add(regionGroup);
const regionsById = {};
const regionMetadataById = {};
const regionMeshLoads = new Set();
const regionMeshFailures = new Map();
const orLines = {}, orCaps = {};
const hemiState = { L: true, R: true };
const regionHemi = {};
const tractsById = {}, tractHemi = {};
let lessonVisibilityActive = false;
let lessonRendererVisibility = new Set();

function lessonAllows(kind, id) {
  return !lessonVisibilityActive || lessonRendererVisibility.has(`${kind}:${id}`);
}
function applyRegionMesh(id) {
  const grp = regionsById[id], rh = regionHemi[id] || { L: true, R: true };
  if (grp) {
    grp.visible = lessonAllows('region', id);
    grp.traverse((n) => { if (n.isMesh && n.userData?.hemi) n.visible = hemiState[n.userData.hemi] && rh[n.userData.hemi]; });
    requestViewerRender();
  }
}
function applyTractMesh(id) {
  const t = tractsById[id], th = tractHemi[id] || { L: true, R: true };
  if (t) {
    t.group.visible = lessonAllows('tract', id);
    for (const h of ['L', 'R']) {
      const vis = hemiState[h] && th[h];
      if (t.lines[h]) t.lines[h].visible = vis;
      if (t.caps?.[h]) t.caps[h].visible = vis;
    }
    requestViewerRender();
  }
}
function applyHemi() {
  for (const id in regionsById) applyRegionMesh(id);
  for (const id in tractsById) applyTractMesh(id);
  for (const h of ['L', 'R']) {
    const orVisible = lessonAllows('layer', 'or') && hemiState[h];
    const swmVisible = lessonAllows('layer', 'swm') && hemiState[h];
    if (orLines[h]) orLines[h].visible = orVisible;
    if (orCaps[h]) orCaps[h].visible = orVisible;
    if (swmLines[h]) swmLines[h].visible = swmVisible;
  }
}
function makeRegionMaterial(hex, opacity) {
  return new THREE.ShaderMaterial({
    uniforms: { uColor: { value: new THREE.Color(hex) }, uOpacity: { value: opacity } },
    vertexShader: 'varying vec3 vN; varying vec3 vV;\n' +
      'void main(){ vec4 mv = modelViewMatrix * vec4(position,1.0); vV = normalize(-mv.xyz); vN = normalize(normalMatrix * normal); gl_Position = projectionMatrix * mv; }',
    fragmentShader: 'uniform vec3 uColor; uniform float uOpacity; varying vec3 vN; varying vec3 vV;\n' +
      'void main(){ float fres = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 2.2); gl_FragColor = vec4(uColor, uOpacity * (0.14 + 1.9 * fres)); }',
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
  });
}
function fetchBinary(path) {
  return fetch(assetUrl(path)).then((response) => {
    if (!response.ok) throw new Error(`binary asset request failed (${response.status}): ${path}`);
    return response.arrayBuffer();
  });
}

const regionGlbLoader = new GLTFLoader();
const regionGlbCache = new Map();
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
  const group = regionsById[reg.id];
  let mat = group.children.find((child) => child.isMesh && child.material)?.material ?? null;
  for (const hemi of Object.keys(reg.meshes)) {
    const loadKey = `${reg.id}:${hemi}`;
    if (regionMeshLoads.has(loadKey)) continue;
    regionMeshLoads.add(loadKey);
    if (!mat) mat = makeRegionMaterial(reg.color, reg.opacity);
    const meshMaterial = mat;
    const meshMeta = reg.meshes[hemi];
    loadRegionGlbMeshes(meshMeta.file).then((meshes) => {
      const nodeKey = meshMeta.node ?? `${reg.id}_${hemi}`;
      const geom = meshes.get(nodeKey) ?? (meshes.size === 1 ? meshes.values().next().value : null);
      if (!geom) {
        regionMeshLoads.delete(loadKey);
        regionMeshFailures.set(loadKey, reg);
        panelBridge.refreshRegionFailureControls(reg);
        return;
      }
      regionMeshFailures.delete(loadKey);
      panelBridge.refreshRegionFailureControls(reg);
      if (!geom.attributes.normal) geom.computeVertexNormals();
      if (!geom.boundingSphere) geom.computeBoundingSphere();
      const mesh = new THREE.Mesh(geom, meshMaterial);
      mesh.frustumCulled = true;
      mesh.userData = { hemi };
      mesh.visible = hemiState[hemi] && (regionHemi[reg.id] ? regionHemi[reg.id][hemi] : true);
      group.add(mesh);
      labels.bumpGeometryRevision();
      reapplyLessonMaterialFactors(group);
      applyRegionMesh(reg.id);
      picker.notifyGeometryChanged();
    }).catch((error) => {
      regionMeshLoads.delete(loadKey);
      regionMeshFailures.set(loadKey, reg);
      panelBridge.refreshRegionFailureControls(reg);
      document.getElementById('announcer').textContent = `${reg.name} ${hemi} mesh failed to load. Retry available.`;
      console.warn('region mesh failed:', meshMeta.file, error);
    });
  }
}
let _regions = null;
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
      const group = new THREE.Group(); group.userData = { id: reg.id, name: reg.name, parent: reg.parent };
      regionGroup.add(group);
      regionsById[reg.id] = group;
      regionMetadataById[reg.id] = reg;
    }
    _regions = regions;
    panelBridge.buildPanel(regions, tractsMeta);
    markViewerReady('regions');
  }).catch((e) => { console.warn('regions manifest failed:', e); failViewerReady(e); });
}

// ---------------------------------------------------------------------------
// Layer 5: Optic-radiation streamlines + directed LGN->V1 firing tracers
const fibreGroup = new THREE.Group(); mniGroup.add(fibreGroup);
let FIB = null;
const opticRadiationProfiles = new WeakMap();
const MAXTR = 600;
const trGeo = new THREE.BufferGeometry();
trGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAXTR * 3), 3).setUsage(THREE.DynamicDrawUsage));
trGeo.setDrawRange(0, 0);
const opticRadiationPoints = new THREE.Points(trGeo, new THREE.PointsMaterial({
  color: 0xfff0d8, size: 1.3, map: SPR, transparent: true, depthWrite: false,
  blending: THREE.AdditiveBlending, sizeAttenuation: true,
}));
opticRadiationPoints.frustumCulled = false;
fibreGroup.add(opticRadiationPoints);

const opticRadiationFiring = createOpticRadiationFiring({
  maxTracers: MAXTR,
  getFibres: () => FIB,
  getProfile: (poly) => opticRadiationProfiles.get(poly),
  isHemisphereVisible: (hemi) => Boolean(hemiState[hemi]),
});

function writeFlatFibrePoint(coords, fibreIndex, np, t, target, offset) {
  const clamped = Math.max(0, Math.min(1, t)) * (np - 1);
  const i = Math.min(np - 2, Math.floor(clamped));
  const f = clamped - i;
  const a = (fibreIndex * np + i) * 3;
  const b = a + 3;
  target[offset] = coords[a] + (coords[b] - coords[a]) * f;
  target[offset + 1] = coords[a + 1] + (coords[b + 1] - coords[a + 1]) * f;
  target[offset + 2] = coords[a + 2] + (coords[b + 2] - coords[a + 2]) * f;
}

let orLoadStarted = false;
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
      const raw = new Array(np);
      for (let f = 0; f < n; f++) {
        const base = f * np * 3;
        const forward = coords[base + 1] >= coords[base + (np - 1) * 3 + 1];
        for (let p = 0; p < np; p++) {
          const idx = forward ? p : (np - 1 - p);
          const o = base + idx * 3;
          raw[p] = new THREE.Vector3(coords[o], coords[o + 1], coords[o + 2]);
        }
        const L = new THREE.CatmullRomCurve3(raw, false, 'centripetal').getSpacedPoints(SPLINE_N);
        const R = L.map((v) => new THREE.Vector3(-v.x, v.y, v.z));
        opticRadiationProfiles.set(L, createContourDistanceProfile(L));
        opticRadiationProfiles.set(R, createContourDistanceProfile(R));
        FIB.L.push(L); FIB.R.push(R);
        for (let i = 0; i < L.length - 1; i++) {
          const aL = L[i], bL = L[i + 1], aR = R[i], bR = R[i + 1];
          linePos.L[lineOff] = aL.x; linePos.L[lineOff + 1] = aL.y; linePos.L[lineOff + 2] = aL.z;
          linePos.L[lineOff + 3] = bL.x; linePos.L[lineOff + 4] = bL.y; linePos.L[lineOff + 5] = bL.z;
          linePos.R[lineOff] = aR.x; linePos.R[lineOff + 1] = aR.y; linePos.R[lineOff + 2] = aR.z;
          linePos.R[lineOff + 3] = bR.x; linePos.R[lineOff + 4] = bR.y; linePos.R[lineOff + 5] = bR.z;
          lineOff += 6;
        }
        const lgnL = L[0], v1L = L[L.length - 1], lgnR = R[0], v1R = R[R.length - 1];
        capPos.L[capOff] = lgnL.x; capPos.L[capOff + 1] = lgnL.y; capPos.L[capOff + 2] = lgnL.z;
        capPos.L[capOff + 3] = v1L.x; capPos.L[capOff + 4] = v1L.y; capPos.L[capOff + 5] = v1L.z;
        capPos.R[capOff] = lgnR.x; capPos.R[capOff + 1] = lgnR.y; capPos.R[capOff + 2] = lgnR.z;
        capPos.R[capOff + 3] = v1R.x; capPos.R[capOff + 4] = v1R.y; capPos.R[capOff + 5] = v1R.z;
        capOff += 6;
      }
      const lineMat = new THREE.LineBasicMaterial({ color: 0xffb060, transparent: true, opacity: 0.07, blending: THREE.AdditiveBlending, depthWrite: false });
      const capMat = new THREE.PointsMaterial({ color: 0xffd373, size: 2.5, sizeAttenuation: false, map: SPR, transparent: true, opacity: 0.5, depthWrite: false });
      for (const h of ['L', 'R']) {
        const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.BufferAttribute(linePos[h], 3));
        const lines = new THREE.LineSegments(lg, lineMat); lines.visible = hemiState[h]; fibreGroup.add(lines); orLines[h] = lines;
        const cg = new THREE.BufferGeometry(); cg.setAttribute('position', new THREE.BufferAttribute(capPos[h], 3));
        const caps = new THREE.Points(cg, capMat); caps.visible = hemiState[h]; fibreGroup.add(caps); orCaps[h] = caps;
      }
      opticRadiationFiring.init();
      reapplyLessonMaterialFactors(fibreGroup);
      picker.notifyGeometryChanged();
      requestViewerRender();
    }).catch((e) => {
      orLoadStarted = false;
      console.warn('fibres load failed:', e);
    });
}

// ---------------------------------------------------------------------------
// Layer 6: Visual-stream association tracts + modeled stochastic impulses
const tractGroup = new THREE.Group(); mniGroup.add(tractGroup);
let tractMetadata = null, tractsMeta = null, tractActivityMeta = null;
let tractGeometryLoad = null;
let fibreEndpointIndexPromise = null;
let fibreEndpointIndex = null;
let requestedFibreFilter = ALL_FIBRE_FILTER;
let fibreFilterResult = null;
let fibreFilterLastRebuildMs = null;
let fibreFilterInputKey = null;
const tractFilterMasksByGroup = {};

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

function hexRGB(hex) {
  const n = parseInt(hex.replace('#', ''), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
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
      tractsById[tract.id] = { group, lines: {}, caps: {}, profiles: { L: [], R: [] }, L: [], R: [], rgb: null };
    }
    if (_regions) panelBridge.buildPanel(_regions, tractsMeta);
    markViewerReady('tracts');
  }).catch((e) => { console.warn('tract metadata load failed:', e); failViewerReady(e); });
}
function loadTracts() {
  if (tractGeometryLoad) return tractGeometryLoad;
  tractGeometryLoad = Promise.all([
    fetch(assetUrl('data/tracts.json')).then((response) => {
      if (!response.ok) throw new Error(`tract geometry request failed (${response.status})`);
      return response.json();
    }),
    fetch(assetUrl('data/tract_activity.json')).then((r) => r.json()),
    ensureFibreEndpointIndex(),
  ]).then(([tractSource, activity, endpointIndex]) => {
    assertTractMetadataMatches(tractSource, tractMetadata);
    return fetchBinary(tractSource.binary).then((bin) => [decodeTractFibres(tractSource, bin), activity, endpointIndex]);
  }).then(([{ tracts }, activity, endpointIndex]) => {
    fibreEndpointIndex = endpointIndex;
    tractActivityMeta = activity;
    for (const tr of tracts) {
      const mat = new THREE.LineBasicMaterial({ color: tr.color, transparent: true, opacity: 0.06, blending: THREE.AdditiveBlending, depthWrite: false });
      const rgb = hexRGB(tr.color);
      const capMat = new THREE.PointsMaterial({
        color: new THREE.Color(Math.min(1, rgb[0] * 1.3), Math.min(1, rgb[1] * 1.3), Math.min(1, rgb[2] * 1.3)),
        size: 2.2, sizeAttenuation: false, map: SPR, transparent: true, opacity: 0.6, depthWrite: false,
      });
      const entry = tractsById[tr.id];
      entry.rgb = rgb;
      for (const h of ['L', 'R']) {
        const { count, np, coords } = tr[h];
        entry[h] = { count, np, coords };
        for (let f = 0; f < count; f++) {
          entry.profiles[h].push(createContourDistanceProfileFromFlat(coords, f * np * 3, np));
        }
        const fullMask = new Uint8Array(count).fill(1);
        const linePos = new Float32Array(count * (np - 1) * 2 * 3);
        const capPos = new Float32Array(count * 2 * 3);
        writeFilteredFlatLineSegments(coords, count, np, fullMask, linePos);
        writeFilteredFlatEndpointPositions(coords, count, np, fullMask, capPos);
        const vis = hemiState[h] && tractHemi[tr.id][h];
        const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(linePos, 3).setUsage(THREE.DynamicDrawUsage));
        const lines = new THREE.LineSegments(g, mat); lines.userData = { tractId: tr.id, hemi: h }; lines.visible = vis;
        entry.group.add(lines); entry.lines[h] = lines;
        const cg = new THREE.BufferGeometry(); cg.setAttribute('position', new THREE.BufferAttribute(capPos, 3).setUsage(THREE.DynamicDrawUsage));
        const caps = new THREE.Points(cg, capMat); caps.userData = { tractId: tr.id, hemi: h }; caps.visible = vis;
        entry.group.add(caps); entry.caps[h] = caps;
      }
    }
    initTractImpulses(activity);
    recalculateFibreFilter({ geometryChanged: true });
    for (const id in tractsById) {
      reapplyLessonMaterialFactors(tractsById[id].group);
      applyTractMesh(id);
    }
    picker.notifyGeometryChanged();
    requestViewerRender();
  }).catch((e) => {
    tractGeometryLoad = null;
    console.warn('tract geometry load failed:', e);
  });
  return tractGeometryLoad;
}

const MAX_TRACT_IMPULSES = 520;
const tractImpulseGeo = new THREE.BufferGeometry();
tractImpulseGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAX_TRACT_IMPULSES * 3), 3).setUsage(THREE.DynamicDrawUsage));
tractImpulseGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(MAX_TRACT_IMPULSES * 3), 3).setUsage(THREE.DynamicDrawUsage));
tractImpulseGeo.setDrawRange(0, 0);
const tractImpulsePoints = new THREE.Points(tractImpulseGeo, new THREE.PointsMaterial({
  size: 2.0, map: SPR, vertexColors: true, transparent: true, depthWrite: false,
  blending: THREE.AdditiveBlending, sizeAttenuation: true,
}));
tractImpulsePoints.frustumCulled = false;
tractImpulsePoints.name = 'association-impulses';
tractImpulsePoints.userData = { activity: 'modeled-association-impulses' };
tractGroup.add(tractImpulsePoints);

const tractActivityById = {};
const tractContoursByGroup = {};
const tractImpulseStats = {};
let tractImpulseEngine = null;
let tractImpulseTime = 0;
let activeTractImpulses = [];

function tractGroupHemisphereVisible(id, hemi) {
  const entry = tractsById[id];
  return Boolean(
    tractGroup.visible
    && entry?.group.visible
    && entry.lines[hemi]?.visible
    && tractContoursByGroup[`${id}:${hemi}`]?.length > 0,
  );
}
function tractImpulseOpacity(id) {
  const explicit = lessonEntityOpacities[`tract.${id}`];
  if (explicit !== undefined) return explicit;
  return lessonVisibilityActive ? 0 : 1;
}
function anyTractGroupVisible() {
  for (const groupId of Object.keys(tractContoursByGroup)) {
    const [id, hemi] = groupId.split(':');
    if (tractGroupHemisphereVisible(id, hemi) && tractImpulseOpacity(id) > 0) return true;
  }
  return false;
}
function initTractImpulses(activity) {
  for (const key of Object.keys(tractActivityById)) delete tractActivityById[key];
  for (const key of Object.keys(tractContoursByGroup)) delete tractContoursByGroup[key];
  for (const key of Object.keys(tractImpulseStats)) delete tractImpulseStats[key];
  for (const tract of activity.tracts) {
    tractActivityById[tract.id] = tract;
    for (const hemi of ['L', 'R']) {
      const groupId = `${tract.id}:${hemi}`;
      const profiles = tractsById[tract.id].profiles[hemi];
      const mask = tractFilterMasksByGroup[groupId];
      tractContoursByGroup[groupId] = mask ? profiles.filter((_, index) => mask[index]) : profiles;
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
  if (import.meta.env.DEV) {
    window.__view.association = {
      points: tractImpulsePoints,
      get modelTime() { return tractImpulseTime; },
      get activeCount() { return activeTractImpulses.length; },
      get eligibleRenderedGroups() {
        return Object.keys(tractContoursByGroup)
          .filter((groupId) => {
            const [id, hemi] = groupId.split(':');
            return tractGroupHemisphereVisible(id, hemi) && tractImpulseOpacity(id) > 0;
          })
          .sort();
      },
      get renderedGroups() {
        return activeTractImpulses
          .map((event) => event.groupId)
          .filter((groupId) => {
            const [id, hemi] = groupId.split(':');
            return tractGroupHemisphereVisible(id, hemi) && tractImpulseOpacity(id) > 0;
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
}
function updateTractImpulses(dt, playing = st.flow) {
  if (!tractImpulseEngine || !anyTractGroupVisible()) {
    if (tractImpulseGeo.drawRange.count !== 0) tractImpulseGeo.setDrawRange(0, 0);
    return;
  }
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
  const pool = updateAssociationEventPool(activeTractImpulses, logicalEvents, tractImpulseTime, {
    maxActive: tractActivityMeta.model.maxActiveRenderedImpulses,
    contoursByGroup: tractContoursByGroup,
    isVisible: (groupId) => {
      const [id, hemi] = groupId.split(':');
      return tractGroupHemisphereVisible(id, hemi) && tractImpulseOpacity(id) > 0;
    },
  });
  activeTractImpulses = reduce ? [] : pool.active;

  const arr = tractImpulseGeo.attributes.position.array;
  const col = tractImpulseGeo.attributes.color.array;
  let k = 0;
  for (const event of activeTractImpulses) {
    const [id, hemi] = event.groupId.split(':');
    const opacity = tractImpulseOpacity(id);
    if (!tractGroupHemisphereVisible(id, hemi) || opacity <= 0 || !event.contourProfile) continue;
    const distanceMm = distanceAfterDisplayTime(tractImpulseTime - event.time, event.speedMmPerDisplaySecond);
    const rawDistanceMm = canonicalContourDistance(
      event.contourProfile,
      tractActivityById[id].endpointA.classifier,
      event.aToB,
      distanceMm,
    );
    sampleContourDistance(event.contourProfile, rawDistanceMm, { target: arr, offset: k * 3 });
    const rgb = tractsById[id].rgb;
    col[k * 3] = rgb[0] * opacity; col[k * 3 + 1] = rgb[1] * opacity; col[k * 3 + 2] = rgb[2] * opacity; k++;
  }
  tractImpulseGeo.setDrawRange(0, k);
  if (k > 0 || playing) {
    tractImpulseGeo.attributes.position.needsUpdate = true;
    tractImpulseGeo.attributes.color.needsUpdate = true;
  }
}

// ---------------------------------------------------------------------------
// Layer 7: Short-range tractography contours (legacy SWM IDs, zero-mean vibration)
// Each dot's physical swing is scaled to local-mean fibre length (clamped as an
// arc fraction of its own length; see swm-vibration.js), with random per-dot phase
// and zero net travel.
const swmGroup = new THREE.Group(); mniGroup.add(swmGroup);
const SWM = { L: null, R: null };
let swmAllCoords = null;
let swmNp = 0;
const swmSourceIndices = { L: [], R: [] };
const swmFilterMasks = { L: new Uint8Array(0), R: new Uint8Array(0) };
const swmLines = { L: null, R: null };
const swmDots = []; let swmT = 0;
let swmLoadStarted = false;
let swmPositionsDirty = true;
const MAXSWM = 15000;
const swmGeo = new THREE.BufferGeometry();
swmGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAXSWM * 3), 3).setUsage(THREE.DynamicDrawUsage));
swmGeo.setDrawRange(0, 0);
const swmPoints = new THREE.Points(swmGeo, new THREE.PointsMaterial({
  color: 0xc8bdf0, size: 0.85, map: SPR, transparent: true, opacity: 0.7,
  depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true,
}));
swmPoints.frustumCulled = false;
swmPoints.name = 'swm-vibration';
swmGroup.add(swmPoints);
if (import.meta.env.DEV) {
  window.__view.swm = { points: swmPoints, dots: swmDots, get modelTime() { return swmT; } };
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
      const Lown = (lens && lens[idx]) || 25;
      const Ll = (lloc && lloc[idx]) || Lown;
      swmDots.push({ hemi: h, sourceIndex: idx, ...createSwmVibration({ ownLength: Lown, localMeanLength: Ll }) });
    }
    SWM.L = { count: countL, np, coords: coordsL };
    SWM.R = { count: countR, np, coords: coordsR };
    const grainMat = new THREE.LineBasicMaterial({ color: 0x9a90c0, transparent: true, opacity: 0.08, blending: THREE.AdditiveBlending, depthWrite: false });
    for (const h of ['L', 'R']) {
      const { count, coords: hemiCoords } = SWM[h];
      const linePos = new Float32Array(count * (np - 1) * 2 * 3);
      writeFilteredFlatLineSegments(hemiCoords, count, np, new Uint8Array(count).fill(1), linePos);
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(linePos, 3).setUsage(THREE.DynamicDrawUsage));
      const lines = new THREE.LineSegments(g, grainMat); lines.visible = hemiState[h]; swmGroup.add(lines); swmLines[h] = lines;
    }
    recalculateFibreFilter({ geometryChanged: true });
    swmPositionsDirty = true;
    reapplyLessonMaterialFactors(swmGroup);
    picker.notifyGeometryChanged();
  }).catch((e) => {
    swmLoadStarted = false;
    console.warn('swm load failed:', e);
  });
}
function updateSwm(dt, playing = st.flow) {
  if (!swmDots.length || !swmAllCoords || !swmGroup.visible || (!hemiState.L && !hemiState.R)) {
    if (swmGeo.drawRange.count !== 0) swmGeo.setDrawRange(0, 0);
    swmPositionsDirty = true;
    return;
  }
  const advancing = playing && !reduce && !st.settled;
  if (!advancing && !swmPositionsDirty) return;
  const arr = swmGeo.attributes.position.array;
  if (advancing) swmT += dt * (st.speed / 70);
  let k = 0;
  for (const d of swmDots) {
    if (!hemiState[d.hemi] || !fibreFilterResult?.swm[d.sourceIndex]) continue;
    const t = (reduce || st.settled) ? d.home : vibrationContourParameter(d, swmT);
    writeFlatFibrePoint(swmAllCoords, d.sourceIndex, swmNp, t, arr, k * 3); k++;
  }
  swmGeo.setDrawRange(0, k);
  swmGeo.attributes.position.needsUpdate = true;
  swmPositionsDirty = false;
}

function writeFilteredGeometry(lines, caps, flatSet, mask) {
  if (!lines || !caps || !flatSet) return;
  const lineAttribute = lines.geometry.attributes.position;
  const capAttribute = caps.geometry.attributes.position;
  const lineVertices = writeFilteredFlatLineSegments(flatSet.coords, flatSet.count, flatSet.np, mask, lineAttribute.array);
  const capPoints = writeFilteredFlatEndpointPositions(flatSet.coords, flatSet.count, flatSet.np, mask, capAttribute.array);
  lines.geometry.setDrawRange(0, lineVertices);
  caps.geometry.setDrawRange(0, capPoints);
  lineAttribute.needsUpdate = true;
  capAttribute.needsUpdate = true;
}

function recalculateFibreFilter({ geometryChanged = false } = {}) {
  if (!fibreEndpointIndex) {
    panelBridge.updateFibreFilterStatus(null);
    return;
  }
  const key = JSON.stringify([requestedFibreFilter, hemiState.L, hemiState.R]);
  const queryChanged = key !== fibreFilterInputKey;
  if (!queryChanged && !geometryChanged) return;
  labels.bumpGeometryRevision();
  const startedAt = performance.now();
  if (queryChanged) {
    fibreFilterResult = filterFibreEndpoints(fibreEndpointIndex, requestedFibreFilter, hemiState);
    fibreFilterInputKey = key;
  }
  for (const group of fibreFilterResult.association) {
    const entry = tractsById[group.id];
    if (!entry) continue;
    for (const hemi of ['L', 'R']) {
      const mask = group[hemi];
      const groupId = `${group.id}:${hemi}`;
      tractFilterMasksByGroup[groupId] = mask;
      if (!entry.lines[hemi]) {
        tractContoursByGroup[groupId] = [];
        continue;
      }
      tractContoursByGroup[groupId] = entry.profiles[hemi].filter((_, index) => mask[index]);
      writeFilteredGeometry(entry.lines[hemi], entry.caps[hemi], entry[hemi], mask);
    }
  }
  for (const hemi of ['L', 'R']) {
    const flatSet = SWM[hemi];
    const count = flatSet ? flatSet.count : 0;
    const mask = new Uint8Array(count);
    for (let index = 0; index < count; index++) {
      mask[index] = fibreFilterResult.swm[swmSourceIndices[hemi][index]];
    }
    swmFilterMasks[hemi] = mask;
    if (swmLines[hemi] && flatSet) {
      const attribute = swmLines[hemi].geometry.attributes.position;
      const vertexCount = writeFilteredFlatLineSegments(flatSet.coords, flatSet.count, flatSet.np, mask, attribute.array);
      swmLines[hemi].geometry.setDrawRange(0, vertexCount);
      attribute.needsUpdate = true;
    }
  }
  if (queryChanged) {
    activeTractImpulses = [];
    tractImpulseGeo.setDrawRange(0, 0);
  }
  swmPositionsDirty = true;
  panelBridge.updateFibreFilterStatus(fibreFilterResult);
  panelBridge.syncFibreFilterControls(requestedFibreFilter);
  fibreFilterLastRebuildMs = performance.now() - startedAt;
  requestViewerRender();
}

// ---------------------------------------------------------------------------
// Activity state, power management & render loop
const st = { flow: !reduce, speed: 70, anteriorDistanceMm: 0, settled: reduce };
if (import.meta.env.DEV) {
  window.__view.activity = {
    get state() {
      const power = currentViewerPowerState();
      return Object.freeze({
        playing: power.activityActive,
        requestedPlaying: st.flow && !st.settled,
        powerSuspended: power.suspended,
        settled: st.settled,
        reducedMotion: reduce,
        speed: st.speed,
      });
    },
    anterior: {
      points: Object.freeze(flows.map(({ points }) => points)),
      get distanceMm() { return st.anteriorDistanceMm; },
      get profileLengthsMm() { return Object.freeze(flows.map(({ profile }) => profile.lengthMm)); },
    },
    opticRadiation: {
      points: opticRadiationPoints,
      get modelTime() { return opticRadiationFiring.modelTime; },
      get activeCount() { return opticRadiationFiring.activeCount; },
      get endpointCaps() { return Object.freeze([orCaps.L, orCaps.R].filter(Boolean)); },
      get v1Endpoints() {
        return FIB ? Object.freeze([...FIB.L, ...FIB.R].map((poly) => poly[poly.length - 1])) : Object.freeze([]);
      },
    },
  };
}

let requestedLessonPlayback = null;
const timer = new THREE.Timer();
timer.connect(document);
const readFrameDelta = createFrameDeltaReader(timer);
let lessonCameraTransition = null;
let lessonVisibilityTransition = null;
let lessonEntityOpacities = Object.freeze({});
let updateLessonVisibility = () => {};
let lessonControlMode = 'explore';
let lessonTransitionStateChange = () => {};
let lessonTransitioning = false;
let viewerPowerStateChange = () => {};
let viewerDocumentVisible = !document.hidden;
let viewerStageVisible = rectIntersectsViewport(stage.getBoundingClientRect(), {
  width: window.innerWidth,
  height: window.innerHeight,
});
let viewerSuspendedAt = null;
let skipNextFrameDelta = true;
let viewerFrameRequest = null;
let viewerFrameCount = 0;
let viewerRenderCount = 0;

function setLessonTransitioning(value) {
  if (lessonTransitioning === value) return;
  lessonTransitioning = value;
  lessonTransitionStateChange(value);
}
function currentViewerPowerState() {
  return deriveViewerPowerState({
    documentVisible: viewerDocumentVisible,
    stageVisible: viewerStageVisible,
    requestedPlaying: st.flow,
    settled: st.settled,
    reducedMotion: reduce,
  });
}
function shiftTransitionAfterSuspension(transition, suspendedAt, resumedAt) {
  if (!transition) return transition;
  const pausedMs = Math.max(0, resumedAt - Math.max(suspendedAt, transition.startTime));
  return Object.freeze({ ...transition, startTime: transition.startTime + pausedMs });
}
function notifyViewerPowerState(extra = {}) {
  viewerPowerStateChange(Object.freeze({ ...currentViewerPowerState(), ...extra }));
}
function updateViewerVisibility(patch) {
  const previous = currentViewerPowerState();
  if (typeof patch.documentVisible === 'boolean') viewerDocumentVisible = patch.documentVisible;
  if (typeof patch.stageVisible === 'boolean') viewerStageVisible = patch.stageVisible;
  const next = currentViewerPowerState();
  const now = performance.now();
  if (!previous.suspended && next.suspended) {
    viewerSuspendedAt = now;
    picker.cancelHover();
    if (viewerFrameRequest !== null) cancelAnimationFrame(viewerFrameRequest);
    viewerFrameRequest = null;
  } else if (previous.suspended && !next.suspended) {
    lessonCameraTransition = shiftTransitionAfterSuspension(lessonCameraTransition, viewerSuspendedAt ?? now, now);
    lessonVisibilityTransition = shiftTransitionAfterSuspension(lessonVisibilityTransition, viewerSuspendedAt ?? now, now);
    viewerSuspendedAt = null;
    skipNextFrameDelta = true;
  }
  if (previous.suspended !== next.suspended || previous.reason !== next.reason) {
    notifyViewerPowerState({ resumed: previous.suspended && !next.suspended });
  }
  if (!next.suspended) requestViewerRender();
}
function requestViewerRender() {
  if (currentViewerPowerState().suspended || viewerFrameRequest !== null) return;
  viewerFrameRequest = requestAnimationFrame(animate);
}

function resize() {
  const { width, height } = stage.getBoundingClientRect();
  if (!(width > 0 && height > 0)) return;
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
  renderer.setSize(width, height);
  labels.setSize(width, height);
  requestViewerRender();
}
window.addEventListener('resize', resize);
document.addEventListener('visibilitychange', () => {
  updateViewerVisibility({ documentVisible: !document.hidden });
});
new IntersectionObserver((entries) => {
  updateViewerVisibility({ stageVisible: latestStageIntersection(entries, stage) });
}, { threshold: 0 }).observe(stage);
new ResizeObserver(resize).observe(stage);
let viewerCameraChange = () => {};
controls.addEventListener('change', () => {
  requestViewerRender();
  viewerCameraChange();
});

if (import.meta.env.DEV) {
  window.__view.power = {
    get state() { return currentViewerPowerState(); },
    get frameCount() { return viewerFrameCount; },
    get renderCount() { return viewerRenderCount; },
  };
}

function updateAnteriorFlow() {
  for (const flow of flows) {
    for (let i = 0; i < NP; i++) {
      const distanceMm = (i / NP) * flow.profile.lengthMm + st.anteriorDistanceMm;
      sampleContourDistance(flow.profile, distanceMm, { wrap: true, target: flow.pos, offset: i * 3 });
    }
    flow.geo.attributes.position.needsUpdate = true;
  }
}

function animate(timestamp) {
  viewerFrameRequest = null;
  viewerFrameCount++;
  const powerState = currentViewerPowerState();
  if (powerState.suspended) return;
  const measuredDelta = readFrameDelta(timestamp);
  const dt = skipNextFrameDelta ? 0 : measuredDelta;
  skipNextFrameDelta = false;
  let cameraTransitioning = false;
  updateLessonVisibility(timestamp);
  if (lessonCameraTransition) {
    const pose = sampleCameraTransition(lessonCameraTransition, timestamp);
    camera.position.fromArray(pose.position);
    controls.target.fromArray(pose.target);
    camera.lookAt(controls.target);
    cameraTransitioning = !pose.done;
    if (pose.done) {
      lessonCameraTransition = null;
      controls.enabled = lessonControlMode !== 'guided';
      setLessonTransitioning(false);
    }
  }
  if (powerState.activityActive && anteriorGroup.visible) {
    st.anteriorDistanceMm += distanceAfterDisplayTime(dt * (st.speed / 70));
    updateAnteriorFlow();
  }
  opticRadiationFiring.update(dt, {
    playing: powerState.activityActive,
    speed: st.speed,
    visible: fibreGroup.visible,
    geometry: trGeo,
  });
  updateTractImpulses(dt, powerState.activityActive);
  updateSwm(dt, powerState.activityActive);
  const controlsChanged = cameraTransitioning ? false : Boolean(controls.update());
  renderer.render(scene, camera);
  labels.render();
  labels.update(timestamp);
  viewerRenderCount++;
  const nextPowerState = currentViewerPowerState();
  if (needsContinuousViewerFrames({
    powerState: nextPowerState,
    cameraTransitioning: Boolean(lessonCameraTransition),
    visibilityTransitioning: Boolean(lessonVisibilityTransition),
    autoRotate: controls.autoRotate,
    controlsChanged,
  })) requestViewerRender();
}

// ---------------------------------------------------------------------------
// Material factors, anatomy picker, panel bridge & renderer adapter
function layerGroup(id) {
  return { brain: brainGroup, or: fibreGroup, anterior: anteriorGroup, labels: labelGroup, swm: swmGroup }[id] || null;
}
function lessonRendererObjects(entity) {
  const { kind, id } = entity.renderer;
  if (kind === 'layer') return [layerGroup(id)].filter(Boolean);
  if (kind === 'region') return [regionsById[id]].filter(Boolean);
  if (kind === 'tract') return tractsById[id] ? [tractsById[id].group] : [];
  return [];
}
function ensureVisibilityAssets(entityIds, catalog) {
  for (const entityId of entityIds) {
    const { kind, id } = catalog.entitiesById[entityId].renderer;
    if (kind === 'layer' && id === 'brain') loadBrain();
    if (kind === 'layer' && id === 'or') loadFibres();
    if (kind === 'layer' && id === 'swm') loadSwm();
    if (kind === 'region') loadRegionMeshes(regionMetadataById[id]);
    if (kind === 'tract') loadTracts();
  }
}
function applyLessonMaterialOpacity(material) {
  const selection = material.userData.lessonSelectionFactor ?? 1;
  const visibility = material.userData.lessonVisibilityFactor ?? 1;
  const inspection = material.userData.lessonInspectionFactor ?? 1;
  const factor = selection * visibility * inspection;
  if (material.uniforms?.uOpacity) {
    material.userData.lessonBaseUniformOpacity ??= material.uniforms.uOpacity.value;
    material.uniforms.uOpacity.value = Math.min(1, material.userData.lessonBaseUniformOpacity * factor);
  } else {
    material.userData.lessonBaseOpacity ??= material.opacity;
    material.opacity = Math.min(1, material.userData.lessonBaseOpacity * factor);
  }
}
function setLessonMaterialFactor(object, axis, factor) {
  const keys = {
    selection: 'lessonSelectionFactor',
    visibility: 'lessonVisibilityFactor',
    inspection: 'lessonInspectionFactor',
  };
  const key = keys[axis];
  if (!key) throw new RangeError(`unknown material factor axis: ${axis}`);
  object.userData[key] = factor;
  object.traverse((node) => {
    const materials = Array.isArray(node.material) ? node.material : [node.material];
    for (const material of materials.filter(Boolean)) {
      material.userData[key] = factor;
      applyLessonMaterialOpacity(material);
    }
  });
}
function reapplyLessonMaterialFactors(object) {
  for (const [axis, key] of [
    ['selection', 'lessonSelectionFactor'],
    ['visibility', 'lessonVisibilityFactor'],
    ['inspection', 'lessonInspectionFactor'],
  ]) {
    if (object.userData[key] !== undefined) setLessonMaterialFactor(object, axis, object.userData[key]);
  }
}

const picker = createAnatomyPicker({
  domElement: renderer.domElement,
  scene,
  camera,
  boundsCache: geometryBoundsCache,
  objectIsRendered,
  isSuspended: () => currentViewerPowerState().suspended,
  getInspectableObjects(inspectable, catalog) {
    if (inspectable.renderer.kind === 'landmark') return [landmarkMarkersById[inspectable.renderer.id]].filter(Boolean);
    const owner = catalog?.entitiesById?.[inspectable.entity];
    return owner ? lessonRendererObjects(owner) : [];
  },
  getInspectableGeometryIds(catalog) {
    if (!catalog) return [];
    return catalog.inspectableIds.filter((id) => {
      const { renderer: binding } = catalog.inspectablesById[id];
      if (binding.kind === 'landmark') return Boolean(landmarkMarkersById[binding.id]);
      if (binding.kind === 'region') {
        const group = regionsById[binding.id];
        return Object.keys(regionMetadataById[binding.id].meshes).every((hemi) => (
          group.children.some((mesh) => mesh.isMesh && mesh.userData.hemi === hemi)
        ));
      }
      const lines = binding.kind === 'tract' ? tractsById[binding.id]?.lines
        : binding.id === 'or' ? orLines : binding.id === 'swm' ? swmLines : null;
      return Boolean(lines?.L && lines?.R);
    });
  },
  setMaterialFactor: setLessonMaterialFactor,
  requestRender: () => requestViewerRender(),
});

const panelBridge = createPanelBridge({
  stage,
  camera,
  controls,
  homePosition: HOME,
  hemiState,
  regionHemi,
  tractHemi,
  regionsById,
  labelGroup,
  regionMeshFailures,
  loadRegionMeshes,
  applyHemi,
  isReducedMotion: () => reduce,
  getPlaybackState: () => st,
});

function resetLessonActivity() {
  st.anteriorDistanceMm = 0;
  swmT = 0;
  swmPositionsDirty = true;
  if (FIB) opticRadiationFiring.init();
  if (tractActivityMeta) initTractImpulses(tractActivityMeta);
}
function settleLessonActivity() {
  st.anteriorDistanceMm = 0;
  swmT = 0;
  swmPositionsDirty = true;
  opticRadiationFiring.clear();
  trGeo.setDrawRange(0, 0);
  activeTractImpulses = [];
  tractImpulseGeo.setDrawRange(0, 0);
  updateAnteriorFlow();
  updateSwm(0);
}
function applyLessonPlaybackRequest({ restart = false } = {}) {
  if (requestedLessonPlayback) {
    const wasSettled = st.settled;
    st.speed = requestedLessonPlayback.speed;
    st.settled = reduce || requestedLessonPlayback.settled;
    st.flow = !st.settled && requestedLessonPlayback.playing;
    if (st.settled && (!wasSettled || restart)) settleLessonActivity();
    else if (st.flow && (wasSettled || restart)) resetLessonActivity();
  }
  panelBridge.syncPlaybackControls();
}

export function createLessonRendererAdapter(catalog, {
  onTransitionStateChange = () => {},
  onPowerStateChange = () => {},
  onCameraChange = () => {},
} = {}) {
  picker.configure(catalog);
  if (import.meta.env.DEV) window.__view.inspector = picker.diagnostics;
  panelBridge.configureCatalog(catalog);
  controls.autoRotate = false;
  controls.enableDamping = false;
  controls.update();
  lessonTransitionStateChange = onTransitionStateChange;
  lessonTransitionStateChange(lessonTransitioning);
  viewerPowerStateChange = onPowerStateChange;
  viewerCameraChange = onCameraChange;
  notifyViewerPowerState();
  if (import.meta.env.DEV) {
    window.__view.lesson = {
      get visibilityOpacities() { return structuredClone(lessonEntityOpacities); },
      get visibilityTransitioning() { return Boolean(lessonVisibilityTransition); },
      get cameraTransitioning() { return Boolean(lessonCameraTransition); },
    };
    window.__view.fibreFilter = {
      get query() { return structuredClone(requestedFibreFilter); },
      get summary() { return fibreFilterResult ? structuredClone(fibreFilterResult.summary) : null; },
      get lastRebuildMs() { return fibreFilterLastRebuildMs; },
      get selectedAssociationContours() {
        return Object.values(tractFilterMasksByGroup)
          .reduce((sum, mask) => sum + mask.reduce((count, value) => count + value, 0), 0);
      },
      get eligibleAssociationContours() {
        return Object.values(tractContoursByGroup).reduce((sum, contours) => sum + contours.length, 0);
      },
      get selectedSwmContours() {
        return swmFilterMasks.L.reduce((sum, value) => sum + value, 0)
          + swmFilterMasks.R.reduce((sum, value) => sum + value, 0);
      },
      get renderedSwmDots() { return swmGeo.drawRange.count; },
    };
  }

  let captured = { schemaVersion: 2 };
  let restartActivityOnApply = false;
  const remember = (axis, value) => {
    const changed = JSON.stringify(captured[axis]) !== JSON.stringify(value);
    captured = { ...captured, [axis]: value };
    return changed;
  };
  const entityIds = Object.keys(catalog.entitiesById);
  function applyVisibilitySample(sample) {
    labels.bumpGeometryRevision();
    lessonEntityOpacities = sample.opacities;
    lessonRendererVisibility = new Set(sample.visibleIds.map((entityId) => {
      const binding = catalog.entitiesById[entityId].renderer;
      return `${binding.kind}:${binding.id}`;
    }));
    for (const id of ['brain', 'or', 'anterior', 'labels', 'swm']) {
      const group = layerGroup(id);
      if (group) group.visible = lessonAllows('layer', id);
    }
    swmPositionsDirty = true;
    applyHemi();
    for (const entityId of entityIds) {
      const factor = sample.opacities[entityId] ?? 0;
      for (const object of lessonRendererObjects(catalog.entitiesById[entityId])) {
        setLessonMaterialFactor(object, 'visibility', factor);
      }
    }
  }
  updateLessonVisibility = (time) => {
    if (!lessonVisibilityTransition) return;
    const sample = sampleVisibilityTransition(lessonVisibilityTransition, time);
    applyVisibilitySample(sample);
    if (sample.done) lessonVisibilityTransition = null;
  };

  const bindings = {
    setCamera(value) {
      remember('camera', value);
      const now = performance.now();
      updateLessonVisibility(now);
      controls.autoRotate = false;
      if (value.transition.kind === 'ease' && value.transition.durationMs > 0 && !reduce) {
        lessonCameraTransition = createCameraTransition({
          from: { position: camera.position.toArray(), target: controls.target.toArray() },
          to: value,
          startTime: now,
          durationMs: value.transition.durationMs,
          path: 'orbit',
        });
        controls.enabled = false;
        setLessonTransitioning(true);
      } else {
        lessonCameraTransition = null;
        setLessonTransitioning(false);
        camera.position.fromArray(value.position);
        controls.target.fromArray(value.target);
        controls.update();
      }
    },
    setVisibility(value) {
      ensureVisibilityAssets(value.entities, catalog);
      const changed = remember('visibility', value);
      if (!changed && !(lessonVisibilityTransition && !lessonCameraTransition)) return;
      lessonVisibilityActive = true;
      const now = performance.now();
      lessonVisibilityTransition = createVisibilityTransition({
        fromOpacities: lessonEntityOpacities,
        toIds: value.entities,
        startTime: lessonCameraTransition?.startTime ?? now,
        durationMs: lessonCameraTransition?.durationMs ?? 0,
      });
      updateLessonVisibility(now);
    },
    setHemispheres(value) {
      if (!remember('hemispheres', value)) return;
      labels.bumpGeometryRevision();
      Object.assign(hemiState, value.global);
      for (const entity of Object.values(catalog.entitiesById)) {
        if (entity.renderer.kind === 'region') regionHemi[entity.renderer.id] = { L: true, R: true };
        if (entity.renderer.kind === 'tract') tractHemi[entity.renderer.id] = { L: true, R: true };
      }
      for (const [entityId, hemispheres] of Object.entries(value.entities)) {
        const entity = catalog.entitiesById[entityId];
        if (entity.renderer.kind === 'region') regionHemi[entity.renderer.id] = { ...hemispheres };
        if (entity.renderer.kind === 'tract') tractHemi[entity.renderer.id] = { ...hemispheres };
      }
      applyHemi();
      swmPositionsDirty = true;
    },
    setFibreFilter(value) {
      remember('fibreFilter', value);
      requestedFibreFilter = value;
      panelBridge.syncFibreFilterControls(value);
      if (value.mode !== 'all' && !fibreEndpointIndex) {
        ensureFibreEndpointIndex().catch((error) => console.warn('fibre endpoints load failed:', error));
      }
      recalculateFibreFilter();
    },
    setCutaway(value) {
      if (!remember('cutaway', value)) return;
      clipPlane.constant = 80 - (value.position / 100) * 160;
      panelBridge.setCutawayControl(value.position);
    },
    setMaterial(value) {
      if (!remember('material', value)) return;
      brainMat.userData.lessonBaseOpacity = value.tissueOpacity;
      applyLessonMaterialOpacity(brainMat);
      panelBridge.setTissueControl(value.tissueOpacity);
    },
    setPlayback(value) {
      remember('playback', value);
      requestedLessonPlayback = value;
      applyLessonPlaybackRequest({ restart: restartActivityOnApply });
    },
    setSelection(value) {
      if (!remember('selection', value)) return;
      labels.setSelection(value);
      const emphasized = new Set(value.emphasized);
      if (value.selected) emphasized.add(value.selected);
      const hasFocus = emphasized.size > 0;
      for (const entity of Object.values(catalog.entitiesById)) {
        if (entity.id === 'layer.cortex' || entity.id === 'layer.labels') continue;
        const factor = hasFocus ? (emphasized.has(entity.id) ? 1 + value.strength * 0.65 : 0.45) : 1;
        for (const object of lessonRendererObjects(entity)) setLessonMaterialFactor(object, 'selection', factor);
      }
    },
    setVisual(value) { remember('visual', value); },
    setControlPolicy(value) {
      remember('controlPolicy', value);
      lessonControlMode = value.mode;
      controls.autoRotate = false;
      controls.enabled = value.mode !== 'guided' && !lessonCameraTransition;
      controls.enableRotate = value.mode !== 'guided';
      controls.enablePan = value.mode === 'explore';
      controls.enableZoom = value.mode === 'explore';
      controls.touches.ONE = value.mode === 'explore' ? THREE.TOUCH.ROTATE : THREE.TOUCH.PAN;
      controls.touches.TWO = THREE.TOUCH.DOLLY_PAN;
      renderer.domElement.style.touchAction = value.mode === 'explore' ? 'none' : 'pan-y';
    },
    capture() { return structuredClone(captured); },
  };
  const adapter = createRendererAdapter(bindings, catalog);
  return Object.freeze({
    apply(snapshot, { restartActivity = false } = {}) {
      if (typeof restartActivity !== 'boolean') throw new TypeError('restartActivity must be a boolean');
      picker.cancelHover();
      restartActivityOnApply = restartActivity;
      try {
        const result = adapter.apply(snapshot);
        notifyViewerPowerState();
        requestViewerRender();
        return result;
      } finally {
        restartActivityOnApply = false;
      }
    },
    capture: adapter.capture,
    captureRenderedCamera() {
      return { position: camera.position.toArray(), target: controls.target.toArray() };
    },
    setAnatomyIntentHandler: (handler) => picker.setIntentHandler(handler),
    setInspectableHighlight: (id) => picker.setHighlight(id),
    getInspectableGeometryIds: () => picker.getGeometryIds(),
    setAnatomyGeometryHandler: (handler) => picker.setGeometryHandler(handler),
    resizeToStage: () => resize(),
    setExploreCommandHandler: (handler) => panelBridge.setExploreCommandHandler(handler),
    syncExplorePanel: (model) => panelBridge.projectExplorePanel(model),
    beginExploreCamera: (resetCamera, options) => panelBridge.beginExploreCamera(resetCamera, options),
    endExplore: () => panelBridge.clearExplorePanel(),
  });
}

brainMat.opacity = document.getElementById('tissue').value / 100;
if (reduce) document.getElementById('spin').classList.remove('on');
resize();
updateAnteriorFlow();
loadRegions();
loadTractMetadata();
requestViewerRender();
