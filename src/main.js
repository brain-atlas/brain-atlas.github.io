import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { assetUrl, fetchCachedJson } from './asset-fetch.js';
import { decodeOrFibres, decodeSwmFibres, decodeTractFibres } from './fibre-binary.js';
import { ANT_PATHS, EYE_ANATOMY, LANDMARKS, OPTICAL_FIELD_BARS, OPTICAL_RAYS, SPHERES } from './pathways.js';
import { buildAnteriorEyeAnatomy } from './renderer/eye-anatomy.js';
import { assertTractMetadataMatches } from './tract-metadata.js';
import {
  advanceAssociationTime,
  associationGroupsFromManifest,
  associationModelFromManifest,
  canonicalContourDistance,
  createAssociationImpulseEngine,
  rawStartIsEndpointA,
  retainInstalledTractImpulses,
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
import { createSwmVibration } from './activity/swm-vibration.js';
import { createFrameDeltaReader } from './activity/frame-time.js';
import {
  ALL_FIBRE_FILTER,
  createFibreEndpointIndex,
  filterFibreEndpoints,
  writeComplementFlatLineIndices,
  writeFilteredFlatEndpointPositions,
  writeFilteredFlatLineIndices,
} from './fibre-endpoint-filter.js';
import { EMPTY_VISUAL_OVERLAYS } from './lesson/parse-lesson.js';
import { createRendererAdapter } from './lesson/renderer-adapter.js';
import { SCENE_SNAPSHOT_VERSION, splitEntityHemiRef } from './lesson/scene-state.js';
import { createCameraTransition, sampleCameraTransition } from './ui/camera-transition.js';
import { createDisplayTransition, sampleDisplayTransition } from './ui/display-transition.js';
import { sampleChronometricCascade } from './ui/chronometric-cascade.js';
import {
  createVisibilityTransition,
  isOutgoingVisibilityEntity,
  sampleVisibilityTransition,
} from './ui/visibility-transition.js';
import {
  deriveViewerPowerState,
  latestStageIntersection,
  needsContinuousViewerFrames,
  rectIntersectsViewport,
} from './ui/viewer-power.js';
import { createOpticRadiationFiring } from './renderer/optic-radiation-firing.js';
import { resolveSnappedMeshAnchorMni } from './renderer/anchor-snap.js';
import { generateAnteriorRibbonStrands } from './renderer/anterior-ribbons.js';
import {
  buildSurfaceMeshGraph,
  buildTaperedSulcusRibbonData,
  computePolylineMeanMni,
  extractGeodesicCorticalPatch,
} from './renderer/conformal-markers.js';
import { createLabelLayer } from './renderer/labels.js';
import { createAnatomyPicker } from './renderer/picking.js';
import { createPanelBridge, snapOrbitControls } from './renderer/panel-bridge.js';
import { extractHighlightedStreamlineSegments } from './renderer/streamline-highlight.js';
import {
  evaluateWavebandIntensity,
  isCascadeCentroidEntity,
  projectVerticesAlongAxis,
  sampleBridgePacketDots,
  sampleMeshVerticesDeterministic,
} from './renderer/wavefront.js';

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

const RENDER_ORDER = {
  BRAIN: 1,
  REGION: 2,
  SWM_LINES: 3,
  TRACT_LINES: 4,
  OR_LINES: 5,
  ENDPOINT_CAPS: 6,
  ANTERIOR: 7,
  ACTIVITY_POINTS: 8,
};

const OR_CAP_BASE_SIZE = 2.5;
const TRACT_CAP_BASE_SIZE = 2.2;
const SWM_POINT_SIZE = 0.85;
const SWM_TEX_CONTOURS_PER_ROW = 128;
const MAX_OPTIONAL_REGION_CACHE = 16;

function currentDpr() {
  return Math.min(2, window.devicePixelRatio || 1);
}

const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setPixelRatio(currentDpr());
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
const TURNTABLE_UP = new THREE.Vector3(0, 1, 0);
let requestedTurntableSpeed = 0;
let turntableYielded = false;
controls.addEventListener('start', () => {
  turntableYielded = true;
});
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
mniGroup.visible = false;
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
const MAX_REGION_PATCHES = 4;
const clipPlane = new THREE.Plane(new THREE.Vector3(-1, 0, 0), 80);
const hemiClipPlane = new THREE.Plane(new THREE.Vector3(1, 0, 0), 1000);
let currentCutawayPosition = Number(document.getElementById('clip')?.value ?? 0);
let brainSurfaceGraph = null;
let brainVertexNormals = null;
const brainMat = new THREE.MeshStandardMaterial({
  color: 0x9fb4d6, transparent: true, opacity: 0.16, roughness: 0.6, metalness: 0.02,
  side: THREE.DoubleSide, depthWrite: false, clippingPlanes: [clipPlane, hemiClipPlane], flatShading: false,
});
function syncBrainClipPlanes() {
  const constant = 80 - (currentCutawayPosition / 100) * 160;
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
const brainGroup = new THREE.Group(); mniGroup.add(brainGroup);
let brainLoadStarted = false;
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
        n.renderOrder = RENDER_ORDER.BRAIN;
      }
    });
    brainGroup.add(g.scene);
    labels.bumpGeometryRevision();
    reapplyLessonMaterialFactors(brainGroup);
    if (currentLessonAnnotations?.markers?.length) {
      syncMarkerSurfaceState();
    }
    rebuildVisualOverlayMeshes();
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
const ANTERIOR_SUBPART_BY_PATH_ID = {
  'left-nasal-to-right-lgn': ['anterior.left-nasal-to-right-lgn', 'anterior.crossing', 'anterior.left-hemifield'],
  'right-temporal-to-right-lgn': ['anterior.right-temporal-to-right-lgn', 'anterior.uncrossed', 'anterior.left-hemifield'],
  'right-nasal-to-left-lgn': ['anterior.right-nasal-to-left-lgn', 'anterior.crossing', 'anterior.right-hemifield'],
  'left-temporal-to-left-lgn': ['anterior.left-temporal-to-left-lgn', 'anterior.uncrossed', 'anterior.right-hemifield'],
};
const ANTERIOR_RIBBON_STRANDS_PER_PATH = 28;
const anteriorRibbonStrandCount = ANT_PATHS.length * ANTERIOR_RIBBON_STRANDS_PER_PATH;
const anteriorStrandEntries = [];
const anteriorGroup = new THREE.Group(); mniGroup.add(anteriorGroup);
for (const path of ANT_PATHS) {
  const col = new THREE.Color(path.color);
  const curve = new THREE.CatmullRomCurve3(path.cp.map((v) => new THREE.Vector3(...v)), false, 'centripetal');
  const ribbonData = generateAnteriorRibbonStrands(path, {
    strandCount: ANTERIOR_RIBBON_STRANDS_PER_PATH,
    segments: 64,
  });
  const ribbonGeo = new THREE.BufferGeometry();
  ribbonGeo.setAttribute('position', new THREE.BufferAttribute(ribbonData.segmentPositions, 3));
  ribbonGeo.setAttribute('color', new THREE.BufferAttribute(ribbonData.segmentColors, 3));
  const ribbonLines = new THREE.LineSegments(
    ribbonGeo,
    new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.20,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  ribbonLines.renderOrder = RENDER_ORDER.ANTERIOR;
  ribbonLines.userData = { pickable: false, pathId: path.id };
  anteriorGroup.add(ribbonLines);

  const pos = new Float32Array(NP * 3);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
  const points = new THREE.Points(geo, new THREE.PointsMaterial({
    color: col, size: 1.25, map: SPR, transparent: true, depthWrite: false,
    blending: THREE.AdditiveBlending, sizeAttenuation: true,
  }));
  points.renderOrder = RENDER_ORDER.ACTIVITY_POINTS;
  points.userData = { pickable: false };
  anteriorGroup.add(points);
  anteriorStrandEntries.push({
    id: path.id,
    subparts: ANTERIOR_SUBPART_BY_PATH_ID[path.id] ?? [],
    objects: [ribbonLines, points],
    hemiretinaObjects: [],
  });
  flows.push({ profile: createContourDistanceProfile(curve.getSpacedPoints(128)), geo, pos, points });
}

const markerGroup = new THREE.Group();
mniGroup.add(markerGroup);
const visualOverlayGroup = new THREE.Group();
mniGroup.add(visualOverlayGroup);
let markerObjectsById = {};
let lastMarkersSignature = '[]';
let lastCascadeSignature = 'null';
let currentLessonAnnotations = { labels: [], markers: [], cascade: null };
let currentLessonCatalog = null;
let activeVisualOverlays = EMPTY_VISUAL_OVERLAYS;
let lastVisualOverlayBuildKey = '';
let lastMarkerSurfaceKey = '';
let activeCorticalGeodesicPatchCount = 0;
let activeCorticalSurfacePatchCount = 0;
let activeRegionSurfacePatchTargets = 0;
let activeStreamlineHighlightSegments = 0;

const {
  landmarkMarkersById,
  hemiretinaObjectsByPathId,
  retinaOnlyObjects,
  opticalRaysGroup,
  opticalEntries,
  updateOpticalFlow,
  restoreContextTexturesAndBuffers: restoreOpticalBuffers,
} = buildAnteriorEyeAnatomy({
  anteriorGroup,
  eyeAnatomy: EYE_ANATOMY,
  opticalRays: OPTICAL_RAYS,
  opticalFieldBars: OPTICAL_FIELD_BARS,
  chiasmSphere: SPHERES.find((s) => s.id === 'optic-chiasm'),
  renderOrder: RENDER_ORDER,
  makeRegionMaterial,
  spriteTexture: SPR,
  createContourDistanceProfile,
  sampleContourDistance,
});
for (const entry of anteriorStrandEntries) {
  entry.hemiretinaObjects = hemiretinaObjectsByPathId[entry.id] ?? [];
}
updateOpticalFlow(0);

// ---------------------------------------------------------------------------
// Layer 3: Anatomical labels (CSS2DRenderer + leader SVG)
const brainStateScratch = { opacity: 0, visible: true, clipConstant: 0, hemiClipKey: '11' };
let hoveredLabel = null;
let externalInspectableHighlightId = null;
let labelBoostedObjects = [];
let labelBoostedMarkers = [];
let activeProseHighlight = null;
let proseBoostedObjects = [];
let proseBoostedMarkers = [];
let activeAutoProseLabels = [];
const anchorSnapCache = new WeakMap();
function setMarkerBoost(markerObj, active) {
  if (!markerObj) return;
  const isSulcus = markerObj.userData?.markerKind === 'sulcus';
  if (!isSulcus) {
    const localRoot = markerObj.children?.find((child) => child.userData?.isMarkerLocalRoot);
    if (localRoot) localRoot.scale.setScalar(active ? 1.18 : 1);
  }
  markerObj.traverse((node) => {
    const mats = Array.isArray(node.material) ? node.material : [node.material];
    for (const mat of mats.filter(Boolean)) {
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
    }
  });
}
function clearProseBoost() {
  for (const object of proseBoostedObjects) {
    setLessonMaterialHemiFactors(object, 'inspection', null);
    setLessonMaterialFactor(object, 'inspection', 1);
  }
  proseBoostedObjects = [];
  for (const markerObj of proseBoostedMarkers) {
    if (!labelBoostedMarkers.includes(markerObj)) setMarkerBoost(markerObj, false);
  }
  proseBoostedMarkers = [];
}
function clearLabelHoverBoost() {
  for (const object of labelBoostedObjects) {
    setLessonMaterialHemiFactors(object, 'inspection', null);
    setLessonMaterialFactor(object, 'inspection', 1);
  }
  labelBoostedObjects = [];
  for (const markerObj of labelBoostedMarkers) {
    if (!proseBoostedMarkers.includes(markerObj)) setMarkerBoost(markerObj, false);
  }
  labelBoostedMarkers = [];
}
const labels = createLabelLayer({
  stage,
  scene,
  camera,
  mniGroup,
  landmarks: LANDMARKS,
  boundsCache: geometryBoundsCache,
  getAnatomyCatalog: () => picker.catalog,
  getHighlightedInspectableId: () => picker.highlightedId,
  getHighlightedHemi: () => picker.highlightedHemi,
  getHoveredLabelId: () => hoveredLabel?.id ?? null,
  getBrainState: () => {
    brainStateScratch.opacity = brainMat.opacity;
    brainStateScratch.visible = brainGroup.visible;
    brainStateScratch.clipConstant = clipPlane.constant;
    brainStateScratch.hemiClipKey = `${hemiState.L ? 1 : 0}${hemiState.R ? 1 : 0}`;
    return brainStateScratch;
  },
  getOwnerObjects(label) {
    if (label.markerId) return [markerObjectsById[label.markerId]].filter((o) => o && objectIsRendered(o));
    const inspectable = label.inspectable ? picker.catalog?.inspectablesById?.[label.inspectable] : null;
    if (inspectable?.renderer?.kind === 'landmark') {
      return [landmarkMarkersById[inspectable.renderer.id]].filter((o) => o && objectIsRendered(o));
    }
    const entityId = inspectable?.entity ?? label.owner;
    const entity = picker.catalog?.entitiesById[entityId];
    if (!entity) return [];
    const allowHemi = (h) => !label.hemi || h === label.hemi;
    if (entity.renderer.id === 'or') {
      return ['L', 'R'].filter(allowHemi).map((h) => orLines[h]).filter((o) => o && objectIsRendered(o));
    }
    if (entity.renderer.id === 'swm') {
      return ['L', 'R'].filter(allowHemi).map((h) => swmLines[h]).filter((o) => o && objectIsRendered(o));
    }
    if (entity.renderer.id === 'anterior') return [anteriorGroup].filter(objectIsRendered);
    if (entity.renderer.kind === 'tract') {
      return ['L', 'R'].filter(allowHemi).map((h) => tractsById[entity.renderer.id]?.lines?.[h]).filter((o) => o && objectIsRendered(o));
    }
    return (regionsById[entity.renderer.id]?.children ?? [])
      .filter((o) => o.isMesh && allowHemi(o.userData.hemi) && objectIsRendered(o));
  },
  getFocusObjects: (entity) => lessonRendererObjects(entity),
  objectIsRendered,
  onLabelHover(label) {
    hoveredLabel = label;
    clearLabelHoverBoost();
    if (!label) {
      const fallbackHemi = externalInspectableHighlightId && externalInspectableHighlightId === picker.hoveredId
        ? picker.hoveredHemi
        : null;
      picker.setHighlight(externalInspectableHighlightId, { hemi: fallbackHemi });
      labels.refreshHighlights();
      requestViewerRender();
      return;
    }
    const inspectableId = label.inspectable
      ?? (picker.catalog?.inspectablesById?.[label.owner] ? label.owner : null);
    if (inspectableId) {
      picker.setHighlight(inspectableId, { hemi: label.hemi ?? null });
    } else {
      picker.setHighlight(externalInspectableHighlightId, {
        hemi: externalInspectableHighlightId && externalInspectableHighlightId === picker.hoveredId
          ? picker.hoveredHemi
          : null,
      });
      if (label.markerId && markerObjectsById[label.markerId]) {
        const markerObj = markerObjectsById[label.markerId];
        setMarkerBoost(markerObj, true);
        labelBoostedMarkers.push(markerObj);
      } else {
        const ownerObj = picker.catalog?.entitiesById?.[label.owner]
          ? lessonRendererObjects(picker.catalog.entitiesById[label.owner])[0]
          : null;
        if (ownerObj) {
          if (label.hemi && ownerObj.children?.some((child) => child.userData?.hemi === 'L' || child.userData?.hemi === 'R')) {
            setLessonMaterialHemiFactors(ownerObj, 'inspection', {
              L: label.hemi === 'L' ? 2.4 : 1,
              R: label.hemi === 'R' ? 2.4 : 1,
            });
          } else {
            setLessonMaterialFactor(ownerObj, 'inspection', 2.4);
          }
          labelBoostedObjects.push(ownerObj);
        }
      }
    }
    labels.refreshHighlights();
    requestViewerRender();
  },
  onLabelActivate(label) {
    const inspectableId = label?.inspectable
      ?? (picker.catalog?.inspectablesById?.[label?.owner] ? label.owner : null);
    if (inspectableId) picker.activate(inspectableId);
  },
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
const regionLoadGeneration = new Map();
const optionalRegionLru = new Set();
const orLines = {}, orCaps = {};
const hemiState = { L: true, R: true };
const regionHemi = {};
const tractsById = {}, tractHemi = {};
let lessonVisibilityActive = false;
let lessonRendererVisibility = new Set();

function lessonAllows(kind, id) {
  return !lessonVisibilityActive || lessonRendererVisibility.has(`${kind}:${id}`);
}
function isOptionalRegion(reg) {
  return reg?.catalogStatus === 'atlas-available';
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
  if (disposedAny) panelBridge.refreshRegionFailureControls(reg);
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
    while (hidden.length > MAX_OPTIONAL_REGION_CACHE) {
      if (disposeOptionalRegion(hidden.shift())) evicted = true;
    }
  }
  if (evicted) {
    labels.bumpGeometryRevision();
    picker.notifyGeometryChanged();
  }
}

function applyRegionMesh(id) {
  const grp = regionsById[id], rh = regionHemi[id] || { L: true, R: true };
  if (grp) {
    const nextVisible = lessonAllows('region', id);
    grp.visible = nextVisible;
    grp.traverse((n) => { if (n.isMesh && n.userData?.hemi) n.visible = hemiState[n.userData.hemi] && rh[n.userData.hemi]; });
    if (nextVisible && regionHasActiveHemi(id) && isOptionalRegion(regionMetadataById[id])) {
      const hasAny = grp.children.some((c) => c.isMesh) || regionMeshLoads.has(`${id}:L`) || regionMeshLoads.has(`${id}:R`);
      if (hasAny) touchOptionalRegion(id);
    }
    requestViewerRender();
  }
}
function applyTractMesh(id) {
  const t = tractsById[id], th = tractHemi[id] || { L: true, R: true };
  if (t) {
    const nextGroupVisible = lessonAllows('tract', id);
    const highlightActive = isHighlightFibreFilterActive();
    let changed = t.group.visible !== nextGroupVisible;
    t.group.visible = nextGroupVisible;
    for (const h of ['L', 'R']) {
      const vis = hemiState[h] && th[h];
      if (t.lines[h] && t.lines[h].visible !== vis) { t.lines[h].visible = vis; changed = true; }
      if (t.caps?.[h] && t.caps[h].visible !== vis) { t.caps[h].visible = vis; }
      if (t.contextLines?.[h]) {
        const ctxVis = vis && highlightActive && t.contextLines[h].geometry.drawRange.count > 0;
        if (t.contextLines[h].visible !== ctxVis) t.contextLines[h].visible = ctxVis;
      }
    }
    if (changed) tractImpulsesDirty = true;
    requestViewerRender();
  }
}
function applyHemi() {
  for (const id in regionsById) applyRegionMesh(id);
  for (const id in tractsById) applyTractMesh(id);
  const highlightActive = isHighlightFibreFilterActive();
  for (const h of ['L', 'R']) {
    const orVisible = lessonAllows('layer', 'or') && hemiState[h];
    const swmVisible = lessonAllows('layer', 'swm') && hemiState[h];
    if (orLines[h]) orLines[h].visible = orVisible;
    if (orCaps[h]) orCaps[h].visible = orVisible;
    if (swmLines[h]) swmLines[h].visible = swmVisible;
    if (swmContextLines[h]) {
      swmContextLines[h].visible = swmVisible && highlightActive && swmContextLines[h].geometry.drawRange.count > 0;
    }
  }
  syncBrainClipPlanes();
  syncMarkerSurfaceState();
  rebuildVisualOverlayMeshes();
  labels.bumpGeometryRevision();
}
function makeRegionMaterial(hex, opacity, { clippingPlanes = null } = {}) {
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
        panelBridge.refreshRegionFailureControls(reg);
        return;
      }
      regionMeshFailures.delete(loadKey);
      panelBridge.refreshRegionFailureControls(reg);
      if (!geom.attributes.normal) geom.computeVertexNormals();
      if (!geom.boundingSphere) geom.computeBoundingSphere();
      const mesh = new THREE.Mesh(geom, meshMaterial);
      mesh.frustumCulled = true;
      mesh.renderOrder = RENDER_ORDER.REGION;
      mesh.userData = { hemi };
      mesh.visible = hemiState[hemi] && (regionHemi[reg.id] ? regionHemi[reg.id][hemi] : true);
      group.add(mesh);
      labels.bumpGeometryRevision();
      reapplyLessonMaterialFactors(group);
      applyRegionMesh(reg.id);
      applyRegionSurfacePatches();
      syncDynamicLessonLabels();
      if (isOptionalRegion(reg)) evictOptionalRegions();
      picker.notifyGeometryChanged();
    }).catch((error) => {
      if (regionLoadGeneration.get(loadKey) !== loadToken) return;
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
opticRadiationPoints.renderOrder = RENDER_ORDER.ACTIVITY_POINTS;
opticRadiationPoints.userData = { pickable: false };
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
        FIB.L.push(L); FIB.R.push(R);
        for (let i = 0; i < L.length - 1; i++) {
          const aL = L[i], bL = L[i + 1];
          linePos.L[lineOff] = aL.x; linePos.L[lineOff + 1] = aL.y; linePos.L[lineOff + 2] = aL.z;
          linePos.L[lineOff + 3] = bL.x; linePos.L[lineOff + 4] = bL.y; linePos.L[lineOff + 5] = bL.z;
          linePos.R[lineOff] = -aL.x; linePos.R[lineOff + 1] = aL.y; linePos.R[lineOff + 2] = aL.z;
          linePos.R[lineOff + 3] = -bL.x; linePos.R[lineOff + 4] = bL.y; linePos.R[lineOff + 5] = bL.z;
          lineOff += 6;
        }
        const lgnL = L[0], v1L = L[L.length - 1];
        capPos.L[capOff] = lgnL.x; capPos.L[capOff + 1] = lgnL.y; capPos.L[capOff + 2] = lgnL.z;
        capPos.L[capOff + 3] = v1L.x; capPos.L[capOff + 4] = v1L.y; capPos.L[capOff + 5] = v1L.z;
        capPos.R[capOff] = -lgnL.x; capPos.R[capOff + 1] = lgnL.y; capPos.R[capOff + 2] = lgnL.z;
        capPos.R[capOff + 3] = -v1L.x; capPos.R[capOff + 4] = v1L.y; capPos.R[capOff + 5] = v1L.z;
        capOff += 6;
      }
      const lineMat = new THREE.LineBasicMaterial({ color: 0xffb060, transparent: true, opacity: 0.07, blending: THREE.AdditiveBlending, depthWrite: false });
      const orCapMat = new THREE.PointsMaterial({ color: 0xffd373, size: OR_CAP_BASE_SIZE, sizeAttenuation: false, map: SPR, transparent: true, opacity: 0.5, depthWrite: false });
      for (const h of ['L', 'R']) {
        const hemiLineMat = h === 'L' ? lineMat : lineMat.clone();
        const hemiCapMat = h === 'L' ? orCapMat : orCapMat.clone();
        const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.BufferAttribute(linePos[h], 3));
        const lines = new THREE.LineSegments(lg, hemiLineMat); lines.visible = hemiState[h]; lines.renderOrder = RENDER_ORDER.OR_LINES; lines.userData = { hemi: h }; fibreGroup.add(lines); orLines[h] = lines;
        const cg = new THREE.BufferGeometry(); cg.setAttribute('position', new THREE.BufferAttribute(capPos[h], 3));
        const caps = new THREE.Points(cg, hemiCapMat); caps.visible = hemiState[h]; caps.renderOrder = RENDER_ORDER.ENDPOINT_CAPS; caps.userData = { hemi: h, pickable: false }; fibreGroup.add(caps); orCaps[h] = caps;
      }
      opticRadiationFiring.init();
      rebuildVisualOverlayMeshes();
      labels.bumpGeometryRevision();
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
let fibreFilterCoreKey = null;
let pendingDeferredFibreFilter = false;
const deferredAssociationGroups = new Set();
let swmSourceFilterSnapshot = null;
const tractFilterMasksByGroup = {};

function isHighlightFibreFilterActive(query = requestedFibreFilter) {
  const display = query?.display ?? 'isolate';
  const hasFilter = query?.mode !== 'all' || (query?.rules?.length ?? 0) > 0;
  return display === 'highlight' && hasFilter;
}

function clampedFibreContextOpacity(query = requestedFibreFilter) {
  const raw = query?.contextOpacity;
  const value = Number.isFinite(raw) ? raw : 0.14;
  return Math.max(0, Math.min(0.5, value));
}

function isOutgoingEntityDuringTransition(entityId) {
  return isOutgoingVisibilityEntity(lessonVisibilityTransition, entityId);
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
    if (_regions) panelBridge.buildPanel(_regions, tractsMeta);
    markViewerReady('tracts');
  }).catch((e) => { console.warn('tract metadata load failed:', e); failViewerReady(e); });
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
        size: TRACT_CAP_BASE_SIZE, sizeAttenuation: false, map: SPR, transparent: true, opacity: 0.6, depthWrite: false,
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
        lines.renderOrder = RENDER_ORDER.TRACT_LINES;
        entry.group.add(lines); entry.lines[h] = lines;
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
        contextLines.renderOrder = RENDER_ORDER.TRACT_LINES;
        entry.group.add(contextLines); entry.contextLines[h] = contextLines;
        const cg = new THREE.BufferGeometry();
        cg.setAttribute('position', new THREE.BufferAttribute(capPos, 3).setUsage(THREE.DynamicDrawUsage));
        cg.setDrawRange(0, 0);
        const caps = new THREE.Points(cg, hemiCapMat);
        caps.userData = { tractId: tr.id, hemi: h, pickable: false };
        caps.visible = vis;
        caps.renderOrder = RENDER_ORDER.ENDPOINT_CAPS;
        entry.group.add(caps); entry.caps[h] = caps;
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
tractImpulsePoints.renderOrder = RENDER_ORDER.ACTIVITY_POINTS;
tractImpulsePoints.name = 'association-impulses';
tractImpulsePoints.userData = { activity: 'modeled-association-impulses', pickable: false };
tractGroup.add(tractImpulsePoints);

const tractActivityById = {};
const tractContoursByGroup = {};
const tractGroupParts = {};
const tractStartIsAByProfile = new WeakMap();
const tractImpulseStats = {};
let tractImpulseEngine = null;
let tractImpulseTime = 0;
let activeTractImpulses = [];
let tractImpulsesDirty = true;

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
  const explicit = lessonEntityOpacities[`tract.${id}`];
  const base = explicit !== undefined ? explicit : (lessonVisibilityActive ? 0 : 1);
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
  if (import.meta.env.DEV) {
    window.__view.association = {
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
}
function updateTractImpulses(dt, playing = st.flow) {
  if (!tractImpulseEngine || !anyTractGroupVisible()) {
    if (tractImpulseGeo.drawRange.count !== 0) tractImpulseGeo.setDrawRange(0, 0);
    tractImpulsesDirty = true;
    return;
  }
  if (!playing && !reduce && !tractImpulsesDirty) return;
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
    col[k * 3] = rgb[0] * opacity; col[k * 3 + 1] = rgb[1] * opacity; col[k * 3 + 2] = rgb[2] * opacity; k++;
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
const swmContextLines = { L: null, R: null };
const swmDots = []; let swmT = 0;
let swmLoadStarted = false;
let swmPositionsDirty = true;
const MAXSWM = 15000;
const swmGeo = new THREE.BufferGeometry();
swmGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAXSWM * 3), 3));
swmGeo.setAttribute('aParams', new THREE.BufferAttribute(new Float32Array(MAXSWM * 4), 4));
swmGeo.setAttribute('aSourceIndex', new THREE.BufferAttribute(new Float32Array(MAXSWM), 1));
swmGeo.setIndex(new THREE.BufferAttribute(new Uint16Array(MAXSWM), 1).setUsage(THREE.DynamicDrawUsage));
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
    uSettled: { value: reduce ? 1 : 0 },
    uSize: { value: SWM_POINT_SIZE },
    uScale: { value: 300 },
    uSprite: { value: SPR },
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
swmPoints.renderOrder = RENDER_ORDER.ACTIVITY_POINTS;
swmPoints.name = 'swm-vibration';
swmPoints.userData = { pickable: false };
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
    const texWidth = SWM_TEX_CONTOURS_PER_ROW * np;
    const texHeight = Math.max(1, Math.ceil(n / SWM_TEX_CONTOURS_PER_ROW));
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
      const row = Math.floor(idx / SWM_TEX_CONTOURS_PER_ROW);
      const colBase = (idx - row * SWM_TEX_CONTOURS_PER_ROW) * np;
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
      if (idx < MAXSWM) {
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
      lines.renderOrder = RENDER_ORDER.SWM_LINES;
      swmGroup.add(lines); swmLines[h] = lines;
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
      contextLines.renderOrder = RENDER_ORDER.SWM_LINES;
      swmGroup.add(contextLines); swmContextLines[h] = contextLines;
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
  const settled = reduce || st.settled;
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
    const limit = Math.min(swmDots.length, MAXSWM);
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

function writeFilteredGeometry(lines, caps, flatSet, mask) {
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

function writeContextLines(contextLines, flatSet, mask, highlightActive, baseScale, contextOpacity, parentVisible) {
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

function recalculateFibreFilter({ geometryChanged = false } = {}) {
  if (!fibreEndpointIndex) {
    panelBridge.updateFibreFilterStatus(null);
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
  labels.bumpGeometryRevision();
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
      );
    }
    swmPositionsDirty = true;
  }
  if (deferredAny) {
    pendingDeferredFibreFilter = true;
  } else if (!lessonVisibilityTransition) {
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
  panelBridge.updateFibreFilterStatus(fibreFilterResult);
  panelBridge.syncFibreFilterControls(requestedFibreFilter);
  fibreFilterLastRebuildMs = performance.now() - startedAt;
  rebuildVisualOverlayMeshes({ force: true });
  requestViewerRender();
}

// ---------------------------------------------------------------------------
// Cascade traveling-dot wavefronts (parented strictly inside mniGroup)
const MAX_CASCADE_BRIDGE_DOTS = 480;
const cascadeBridgeGeo = new THREE.BufferGeometry();
cascadeBridgeGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAX_CASCADE_BRIDGE_DOTS * 3), 3).setUsage(THREE.DynamicDrawUsage));
cascadeBridgeGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(MAX_CASCADE_BRIDGE_DOTS * 3), 3).setUsage(THREE.DynamicDrawUsage));
cascadeBridgeGeo.setDrawRange(0, 0);
const cascadeBridgePoints = new THREE.Points(cascadeBridgeGeo, new THREE.PointsMaterial({
  size: 2.6, map: SPR, vertexColors: true, transparent: true, depthWrite: false,
  blending: THREE.AdditiveBlending, sizeAttenuation: true,
}));
cascadeBridgePoints.frustumCulled = false;
cascadeBridgePoints.renderOrder = RENDER_ORDER.ACTIVITY_POINTS;
cascadeBridgePoints.name = 'cascade-bridge-wavefront';
cascadeBridgePoints.userData = { activity: 'cascade-bridge-wavefront', pickable: false };
mniGroup.add(cascadeBridgePoints);

const MAX_CASCADE_WAVE_DOTS = 720;
const cascadeWaveGeo = new THREE.BufferGeometry();
cascadeWaveGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAX_CASCADE_WAVE_DOTS * 3), 3).setUsage(THREE.DynamicDrawUsage));
cascadeWaveGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(MAX_CASCADE_WAVE_DOTS * 3), 3).setUsage(THREE.DynamicDrawUsage));
cascadeWaveGeo.setDrawRange(0, 0);
const cascadeWavePoints = new THREE.Points(cascadeWaveGeo, new THREE.PointsMaterial({
  size: 2.4, map: SPR, vertexColors: true, transparent: true, depthWrite: false,
  blending: THREE.AdditiveBlending, sizeAttenuation: true,
}));
cascadeWavePoints.frustumCulled = false;
cascadeWavePoints.renderOrder = RENDER_ORDER.ACTIVITY_POINTS;
cascadeWavePoints.name = 'cascade-region-wavefront';
cascadeWavePoints.userData = { activity: 'cascade-region-wavefront', pickable: false };
mniGroup.add(cascadeWavePoints);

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

function resolveCascadeColorRgb(hex, fallback = [1, 0.84, 0.55]) {
  if (!hex) return fallback;
  const c = new THREE.Color(hex);
  return [
    Math.min(1, c.r * 1.15 + 0.08),
    Math.min(1, c.g * 1.15 + 0.08),
    Math.min(1, c.b * 1.15 + 0.08),
  ];
}

if (import.meta.env.DEV) {
  window.__view.cascadeWavefront = {
    get bridgeDrawn() { return cascadeBridgeDrawn; },
    get waveDrawn() { return cascadeWaveDrawn; },
    get swmCascadeBoost() { return swmPointsMat.uniforms.uCascadeBoost.value; },
  };
  window.__view.m4Overlays = {
    get anteriorRibbonStrands() { return anteriorRibbonStrandCount; },
    get brainGraphReady() { return Boolean(brainSurfaceGraph); },
    get corticalGeodesicPatches() { return activeCorticalGeodesicPatchCount + activeCorticalSurfacePatchCount; },
    get regionSurfacePatchTargets() { return activeRegionSurfacePatchTargets; },
    get streamlineHighlightSegments() { return activeStreamlineHighlightSegments; },
    get labelAnchorOverrides() { return Object.keys(activeVisualOverlays?.labelAnchors ?? {}).length; },
  };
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
      get opticsVisible() { return opticalRaysGroup.visible; },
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
let lessonDisplayTransition = null;
let lessonEntityOpacities = Object.freeze({});
let currentTissueOpacity = Number(document.getElementById('tissue')?.value ?? 16) / 100;
let targetCutawayPosition = currentCutawayPosition;
let targetTissueOpacity = currentTissueOpacity;
let currentMarkerOpacity = 1;
let currentSelectionFactors = Object.freeze({});
let targetSelectionFactors = Object.freeze({});
let updateLessonVisibility = () => {};
let updateLessonDisplay = () => {};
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
let viewerContextLost = false;
let viewerContextLostHandler = () => {};
let viewerContextRestoredHandler = () => {};
let initialSnapshotApplied = false;
let lastStageWidth = -1;
let lastStageHeight = -1;
let lastStageDpr = -1;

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
    lessonDisplayTransition = shiftTransitionAfterSuspension(lessonDisplayTransition, viewerSuspendedAt ?? now, now);
    viewerSuspendedAt = null;
    skipNextFrameDelta = true;
  }
  if (previous.suspended !== next.suspended || previous.reason !== next.reason) {
    notifyViewerPowerState({ resumed: previous.suspended && !next.suspended });
  }
  if (!next.suspended) requestViewerRender();
}
function requestViewerRender() {
  if (viewerContextLost || currentViewerPowerState().suspended || viewerFrameRequest !== null) return;
  viewerFrameRequest = requestAnimationFrame(animate);
}

function resize() {
  if (viewerContextLost) return;
  const { width, height } = stage.getBoundingClientRect();
  if (!(width > 0 && height > 0)) return;
  const dpr = currentDpr();
  if (width === lastStageWidth && height === lastStageHeight && dpr === lastStageDpr) return;
  lastStageWidth = width;
  lastStageHeight = height;
  lastStageDpr = dpr;
  renderer.setPixelRatio(dpr);
  swmPointsMat.uniforms.uScale.value = height * dpr * 0.5;
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
  renderer.setSize(width, height);
  labels.setSize(width, height);
  if (initialSnapshotApplied && !viewerContextLost && !currentViewerPowerState().suspended) {
    renderer.render(scene, camera);
    labels.render();
  }
  requestViewerRender();
}
renderer.domElement.addEventListener('webglcontextlost', (event) => {
  event.preventDefault();
  if (viewerFrameRequest !== null) {
    cancelAnimationFrame(viewerFrameRequest);
    viewerFrameRequest = null;
  }
  viewerContextLost = true;
  picker?.cancelHover?.();
  viewerContextLostHandler();
});
renderer.domElement.addEventListener('webglcontextrestored', () => {
  viewerContextLost = false;
  SPR.needsUpdate = true;
  if (swmPointsMat.uniforms.uCoords.value) swmPointsMat.uniforms.uCoords.value.needsUpdate = true;
  for (const flow of flows) flow.geo.attributes.position.needsUpdate = true;
  restoreOpticalBuffers();
  trGeo.attributes.position.needsUpdate = true;
  tractImpulseGeo.attributes.position.needsUpdate = true;
  tractImpulseGeo.attributes.color.needsUpdate = true;
  swmGeo.attributes.position.needsUpdate = true;
  swmGeo.attributes.aParams.needsUpdate = true;
  swmGeo.attributes.aSourceIndex.needsUpdate = true;
  if (swmGeo.index) swmGeo.index.needsUpdate = true;
  swmPositionsDirty = true;
  tractImpulsesDirty = true;
  skipNextFrameDelta = true;
  lastStageWidth = -1;
  lastStageHeight = -1;
  lastStageDpr = -1;
  viewerContextRestoredHandler();
  resize();
  lessonTransitionStateChange(lessonTransitioning);
  requestViewerRender();
});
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
  if (opticalRaysGroup.visible) {
    updateOpticalFlow(st.anteriorDistanceMm);
  }
}

function hasVisibleAnimatedLayer() {
  if (anteriorGroup.visible) return true;
  if (!hemiState.L && !hemiState.R) return false;
  if (fibreGroup.visible && Boolean(FIB)) return true;
  if (swmGroup.visible && swmDots.length > 0 && swmGeo.drawRange.count > 0) return true;
  if (tractImpulseEngine && anyTractGroupVisible()) return true;
  if (activeLessonCascade) return true;
  return false;
}

function animate(timestamp) {
  viewerFrameRequest = null;
  viewerFrameCount++;
  const powerState = currentViewerPowerState();
  if (viewerContextLost || powerState.suspended) return;
  const measuredDelta = readFrameDelta(timestamp);
  const dt = skipNextFrameDelta ? 0 : measuredDelta;
  skipNextFrameDelta = false;
  let cameraTransitioning = false;
  updateLessonVisibility(timestamp);
  updateLessonDisplay(timestamp);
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
  updateLessonCascade(dt, powerState.activityActive);
  const turntableActive = !reduce
    && !viewerContextLost
    && !powerState.suspended
    && !lessonCameraTransition
    && !turntableYielded
    && requestedTurntableSpeed !== 0
    && lessonControlMode !== 'explore';
  if (turntableActive && dt > 0) {
    const angle = THREE.MathUtils.degToRad(requestedTurntableSpeed * dt);
    camera.position.sub(controls.target).applyAxisAngle(TURNTABLE_UP, angle).add(controls.target);
    camera.lookAt(controls.target);
  }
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
    displayTransitioning: Boolean(lessonDisplayTransition),
    autoRotate: controls.autoRotate || turntableActive,
    controlsChanged,
    hasVisibleAnimatedLayer: hasVisibleAnimatedLayer(),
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
function applyLessonMaterialOpacity(material) {
  const selection = material.userData.lessonSelectionFactor ?? 1;
  const visibility = material.userData.lessonVisibilityFactor ?? 1;
  const inspection = material.userData.lessonInspectionFactor ?? 1;
  const cascade = material.userData.lessonCascadeFactor ?? 1;
  const factor = selection * visibility * inspection * cascade;
  if (material.uniforms?.uOpacity) {
    material.userData.lessonBaseUniformOpacity ??= material.uniforms.uOpacity.value;
    material.uniforms.uOpacity.value = Math.min(1, material.userData.lessonBaseUniformOpacity * factor);
  } else {
    material.userData.lessonBaseOpacity ??= material.opacity;
    material.opacity = Math.min(1, material.userData.lessonBaseOpacity * factor);
    if (material === brainMat) syncBrainTransparency();
  }
}
const LESSON_MATERIAL_FACTOR_KEYS = Object.freeze({
  selection: ['lessonSelectionFactor', 'lessonSelectionHemiFactors'],
  visibility: ['lessonVisibilityFactor', null],
  inspection: ['lessonInspectionFactor', 'lessonInspectionHemiFactors'],
  cascade: ['lessonCascadeFactor', 'lessonCascadeHemiFactors'],
});
function setLessonMaterialFactor(object, axis, factor) {
  const entry = LESSON_MATERIAL_FACTOR_KEYS[axis];
  if (!entry) throw new RangeError(`unknown material factor axis: ${axis}`);
  const [key] = entry;
  object.userData[key] = factor;
  if (object.userData?.stream !== undefined && axis !== 'visibility') {
    tractImpulsesDirty = true;
  }
  object.traverse((node) => {
    const materials = Array.isArray(node.material) ? node.material : [node.material];
    for (const material of materials.filter(Boolean)) {
      material.userData[key] = factor;
      applyLessonMaterialOpacity(material);
    }
  });
}
function setLessonMaterialHemiFactors(object, axis, factorsByHemi) {
  const entry = LESSON_MATERIAL_FACTOR_KEYS[axis];
  if (!entry || !entry[1]) return;
  const [key, hemiKey] = entry;
  object.userData[hemiKey] = factorsByHemi ? { ...factorsByHemi } : null;
  const combinedFactor = factorsByHemi ? Math.max(factorsByHemi.L, factorsByHemi.R) : 1;
  object.userData[key] = combinedFactor;
  if (object.userData?.stream !== undefined && axis !== 'visibility') tractImpulsesDirty = true;
  let updatedAnyHemi = false;
  for (const child of object.children) {
    const h = child.userData?.hemi;
    if (h === 'L' || h === 'R') {
      updatedAnyHemi = true;
      setLessonMaterialFactor(child, axis, factorsByHemi ? factorsByHemi[h] : 1);
    } else if (child.isPoints && child === swmPoints) {
      setLessonMaterialFactor(child, axis, combinedFactor);
    }
  }
  if (!updatedAnyHemi) {
    setLessonMaterialFactor(object, axis, combinedFactor);
  }
}

function reapplyLessonMaterialFactors(object) {
  for (const [axis, [key, hemiKey]] of Object.entries(LESSON_MATERIAL_FACTOR_KEYS)) {
    if (hemiKey && object.userData[hemiKey]) {
      setLessonMaterialHemiFactors(object, axis, object.userData[hemiKey]);
    } else if (object.userData[key] !== undefined) {
      setLessonMaterialFactor(object, axis, object.userData[key]);
    }
  }
}

function clearMarkerGroup() {
  for (const child of [...markerGroup.children]) {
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
    map: SPR,
    transparent: true,
    opacity: baseOpacity,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    sizeAttenuation: true,
    ...(clippingPlanes?.length ? { clippingPlanes } : {}),
  });
  mat.userData.markerBaseOpacity = baseOpacity;
  const pts = new THREE.Points(geo, mat);
  pts.renderOrder = RENDER_ORDER.ACTIVITY_POINTS;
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
      const list = (h === 'L' || h === 'R') ? perHemi[h].slice(0, MAX_REGION_PATCHES) : [];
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
  const hasOrHl = highlights.some((hl) => hl.entityId === 'pathway.optic-radiation');
  const tractParts = highlights
    .filter((hl) => hl.entityId.startsWith('tract.'))
    .map((hl) => {
      const entity = currentLessonCatalog?.entitiesById?.[hl.entityId];
      const tractId = entity?.renderer?.id ?? hl.entityId.slice('tract.'.length);
      const tr = tractsById[tractId];
      const th = tractHemi[tractId];
      return `${tractId}:${lessonAllows('tract', tractId) ? 1 : 0}:${th?.L ? 1 : 0}${th?.R ? 1 : 0}:${tr?.L?.coords?.length ? 1 : 0}${tr?.R?.coords?.length ? 1 : 0}`;
    });
  return [
    hemiState.L ? 1 : 0,
    hemiState.R ? 1 : 0,
    cortexPatches.length ? (lessonAllows('layer', 'brain') ? 1 : 0) : '-',
    cortexPatches.length ? (brainSurfaceGraph ? 1 : 0) : '-',
    hasOrHl ? (lessonAllows('layer', 'or') ? 1 : 0) : '-',
    hasOrHl ? (FIB ? 1 : 0) : '-',
    tractParts.join(','),
    fibreFilterInputKey ?? '',
    JSON.stringify(cortexPatches),
    JSON.stringify(highlights),
  ].join('|');
}

function rebuildVisualOverlayMeshes({ force = false } = {}) {
  const nextKey = computeVisualOverlayBuildKey();
  if (!force && nextKey === lastVisualOverlayBuildKey) return;
  lastVisualOverlayBuildKey = nextKey;
  clearVisualOverlayGroup();
  const patches = activeVisualOverlays?.surfacePatches ?? [];
  const highlights = activeVisualOverlays?.streamlineHighlights ?? [];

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
      mesh.renderOrder = RENDER_ORDER.ANTERIOR;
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
        lines.renderOrder = RENDER_ORDER.ANTERIOR;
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
        lines.renderOrder = RENDER_ORDER.ANTERIOR;
        lines.userData = { pickable: false, highlightId: hl.id, hemi: h };
        visualOverlayGroup.add(lines);
        activeStreamlineHighlightSegments += seg.segmentCount;
      }
    }
  }
}

function computeMarkerSurfaceKey(markers = currentLessonAnnotations?.markers ?? []) {
  const brainAllowed = lessonAllows('layer', 'brain');
  const graphReady = Boolean(brainSurfaceGraph);
  const surfFlags = markers
    .filter((m) => m && (m.kind === 'lesion' || m.kind === 'locus'))
    .map((m) => `${m.id}:${activeVisualOverlays?.markerSurface?.[m.id] ? 1 : 0}`)
    .join(',');
  return `${brainAllowed ? 1 : 0}|${graphReady ? 1 : 0}|${surfFlags}`;
}

function syncMarkerSurfaceState({ force = false } = {}) {
  const markers = currentLessonAnnotations?.markers ?? [];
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
      mesh.renderOrder = RENDER_ORDER.ANTERIOR;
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
      halo.renderOrder = RENDER_ORDER.REGION;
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
      patchMesh.renderOrder = RENDER_ORDER.ANTERIOR;
      patchMesh.userData = { pickable: false, markerId: marker.id, markerKind: marker.kind };
      holder.add(patchMesh);
      activeCorticalGeodesicPatchCount++;

      const ringMat = makeRegionMaterial(baseHex, 0.44, markerClip);
      ringMat.userData.markerBaseOpacity = 0.44;
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(Math.max(1.8, marker.radiusMm * 0.42), 0.14, 8, 28),
        ringMat,
      );
      ring.renderOrder = RENDER_ORDER.ANTERIOR;
      localRoot.add(ring);
    } else {
      const haloMat = makeRegionMaterial(baseHex, 0.36, markerClip);
      haloMat.userData.markerBaseOpacity = 0.36;
      const halo = new THREE.Mesh(
        new THREE.SphereGeometry(marker.radiusMm * 0.88, 24, 18),
        haloMat,
      );
      halo.renderOrder = RENDER_ORDER.REGION;
      const ringAMat = makeRegionMaterial(baseHex, 0.56, markerClip);
      ringAMat.userData.markerBaseOpacity = 0.56;
      const ringA = new THREE.Mesh(
        new THREE.TorusGeometry(marker.radiusMm * 0.92, 0.14, 8, 32),
        ringAMat,
      );
      ringA.renderOrder = RENDER_ORDER.ANTERIOR;
      const ringBMat = makeRegionMaterial(baseHex, 0.48, markerClip);
      ringBMat.userData.markerBaseOpacity = 0.48;
      const ringB = new THREE.Mesh(
        new THREE.TorusGeometry(marker.radiusMm * 0.92, 0.14, 8, 32),
        ringBMat,
      );
      ringB.rotation.x = Math.PI / 2;
      ringB.renderOrder = RENDER_ORDER.ANTERIOR;
      localRoot.add(halo, ringA, ringB);
    }
    localRoot.add(createPinpointSprite([0, 0, 0], pinHex, 2.4, 0.92, markerClip));
    holder.add(localRoot);
    markerGroup.add(holder);
    markerObjectsById[marker.id] = holder;
  }
  applyMarkerGroupOpacity(currentMarkerOpacity);
}

function chooseVisibleAnchorHemi(entityId, requestedHemi, rendererKind, rendererId) {
  if (requestedHemi) return requestedHemi;
  const hMap = rendererKind === 'region' ? regionHemi[rendererId] : (rendererKind === 'tract' ? tractHemi[rendererId] : null);
  const rOk = Boolean(hemiState.R && (!hMap || hMap.R));
  const lOk = Boolean(hemiState.L && (!hMap || hMap.L));
  if (rOk) return 'R';
  if (lOk) return 'L';
  return 'R';
}

function resolveAnnotationAnchorMni(target, markers, catalog) {
  const marker = markers.find((item) => item.id === target);
  if (marker) {
    if (marker.mni) return [...marker.mni];
    if (marker.pointsMni?.length) {
      return [...marker.pointsMni[Math.floor(marker.pointsMni.length / 2)]];
    }
  }
  const inspectable = catalog?.inspectablesById?.[target];
  if (inspectable?.renderer?.kind === 'landmark') {
    const landmark = LANDMARKS.find((item) => item.id === inspectable.renderer.id);
    if (landmark) return [...landmark.p];
    const sphere = SPHERES.find((item) => item.id === inspectable.renderer.id);
    if (sphere) return [...sphere.p];
  }
  const { entityId, hemi } = splitEntityHemiRef(target);
  const entity = catalog?.entitiesById?.[entityId];
  if (!entity) return null;
  if (entity.renderer.kind === 'region') {
    const regMeta = regionMetadataById[entity.renderer.id];
    const resolvedHemi = chooseVisibleAnchorHemi(entityId, hemi, 'region', entity.renderer.id);
    const centroidHemi = regMeta?.meshes?.[resolvedHemi]?.centroid
      ? resolvedHemi
      : (regMeta?.meshes?.R?.centroid ? 'R' : (regMeta?.meshes?.L?.centroid ? 'L' : resolvedHemi));
    const centroid = regMeta?.meshes?.[centroidHemi]?.centroid;
    if (Array.isArray(centroid) && centroid.length === 3) {
      const group = regionsById[entity.renderer.id];
      const hemiMesh = group?.children?.find((child) => child.isMesh && child.userData?.hemi === centroidHemi)
        ?? (group?.isMesh && (!group.userData?.hemi || group.userData.hemi === centroidHemi) ? group : null)
        ?? (group?.children?.length === 1 && group.children[0].isMesh && !group.children[0].userData?.hemi ? group.children[0] : null);
      return resolveSnappedMeshAnchorMni(hemiMesh, centroid, anchorSnapCache);
    }
  }
  if (entity.renderer.kind === 'tract') {
    const tr = tractsById[entity.renderer.id];
    const resolvedHemi = chooseVisibleAnchorHemi(entityId, hemi, 'tract', entity.renderer.id);
    const trH = tr?.[resolvedHemi];
    if (trH?.count > 0 && trH?.coords?.length) {
      const f = Math.floor(trH.count / 2);
      const midPt = Math.floor(trH.np / 2);
      const idx = (f * trH.np + midPt) * 3;
      return [trH.coords[idx], trH.coords[idx + 1], trH.coords[idx + 2]];
    }
    const lbMatch = LANDMARKS.find((lb) => lb.tract === entity.renderer.id);
    if (lbMatch) {
      return [resolvedHemi === 'L' ? -Math.abs(lbMatch.p[0]) : Math.abs(lbMatch.p[0]), lbMatch.p[1], lbMatch.p[2]];
    }
    return [resolvedHemi === 'L' ? -30 : 30, -48, -6];
  }
  if (entity.renderer.id === 'or') {
    const resolvedHemi = hemi ?? (hemiState.R ? 'R' : 'L');
    return [resolvedHemi === 'L' ? -30 : 30, -56, 2];
  }
  if (entity.renderer.id === 'swm') {
    const resolvedHemi = hemi ?? (hemiState.R ? 'R' : 'L');
    return [resolvedHemi === 'L' ? -38 : 38, -72, 4];
  }
  if (entity.renderer.id === 'anterior') return [0, 20, -16];
  return null;
}

function buildDynamicLabelSpec(target, text, { priority = 4, idPrefix = 'lesson-label', anchorMniOverride = null } = {}) {
  if (!currentLessonCatalog || typeof target !== 'string' || !target) return null;
  const { markers = [] } = currentLessonAnnotations;
  const anchor = (Array.isArray(anchorMniOverride) && anchorMniOverride.length === 3)
    ? [...anchorMniOverride]
    : resolveAnnotationAnchorMni(target, markers, currentLessonCatalog);
  if (!anchor) return null;
  const marker = markers.find((item) => item.id === target);
  const inspectable = currentLessonCatalog.inspectablesById?.[target];
  const { entityId, hemi } = splitEntityHemiRef(target);
  const entity = currentLessonCatalog.entitiesById[entityId];
  const defaultText = marker
    ? marker.label
    : inspectable
      ? inspectable.label
      : (entity ? `${entity.label}${hemi ? ` (${hemi})` : ''}` : target);
  return {
    id: `${idPrefix}-${target}`,
    t: text ?? defaultText,
    p: anchor,
    target,
    owner: marker ? marker.id : (inspectable ? inspectable.id : entityId),
    inspectable: inspectable ? inspectable.id : null,
    markerId: marker ? marker.id : null,
    hemi,
    priority,
  };
}

function syncTransientLessonLabels() {
  if (!currentLessonCatalog) return;
  const authoredTargets = new Set((currentLessonAnnotations.labels ?? []).map((spec) => spec.target));
  const transientBuilt = [];
  if (activeProseHighlight?.target && !authoredTargets.has(activeProseHighlight.target)) {
    const spec = buildDynamicLabelSpec(
      activeProseHighlight.target,
      activeProseHighlight.labelText ?? null,
      { priority: 5, idPrefix: 'prose-hover-label' },
    );
    if (spec) transientBuilt.push(spec);
  }
  for (const autoSpec of activeAutoProseLabels.slice(0, 4)) {
    if (!autoSpec?.target || authoredTargets.has(autoSpec.target)) continue;
    if (activeProseHighlight?.target === autoSpec.target) continue;
    const spec = buildDynamicLabelSpec(
      autoSpec.target,
      autoSpec.text ?? null,
      { priority: 1, idPrefix: 'prose-auto-label' },
    );
    if (spec) transientBuilt.push(spec);
  }
  labels.setTransientLabels(transientBuilt);
}

function syncDynamicLessonLabels() {
  if (!currentLessonCatalog) return;
  const { labels: labelSpecs } = currentLessonAnnotations;
  const built = [];
  for (const spec of (labelSpecs ?? [])) {
    const item = buildDynamicLabelSpec(spec.target, spec.text, {
      priority: 4,
      idPrefix: 'lesson-label',
      anchorMniOverride: activeVisualOverlays?.labelAnchors?.[spec.target] ?? null,
    });
    if (item) built.push(item);
  }
  labels.setDynamicLabels(built);
  syncTransientLessonLabels();
}

const picker = createAnatomyPicker({
  domElement: renderer.domElement,
  scene,
  camera,
  boundsCache: geometryBoundsCache,
  objectIsRendered,
  isSuspended: () => viewerContextLost || currentViewerPowerState().suspended,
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
  setMaterialHemiFactors: setLessonMaterialHemiFactors,
  onHighlightChange: () => { labels.refreshHighlights(); },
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
  tractImpulsesDirty = true;
  if (FIB) opticRadiationFiring.init();
  if (tractActivityMeta) initTractImpulses(tractActivityMeta);
}
function settleLessonActivity() {
  st.anteriorDistanceMm = 0;
  swmT = 0;
  swmPositionsDirty = true;
  tractImpulsesDirty = true;
  opticRadiationFiring.clear();
  trGeo.setDrawRange(0, 0);
  activeTractImpulses = [];
  tractImpulseGeo.setDrawRange(0, 0);
  updateAnteriorFlow();
  updateOpticalFlow(0);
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
  if (activeLessonCascade) {
    updateLessonCascade(0, currentViewerPowerState().activityActive);
  }
}

let activeLessonCascade = null;
let lessonCascadeClockMs = 0;
let lastLessonCascadeReadout = '';
let lastLessonCascadeLabelKey = '';
let lastLessonCascadeStateKey = '';
let cascadeUiMode = 'auto';
let cascadePaused = false;
let cascadeStageOverride = null;
let cascadeOnceCompleted = false;
let updateLessonCascade = () => {};

function cascadeStageClockMs(cascade, stageIndex) {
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

export function createLessonRendererAdapter(catalog, {
  onTransitionStateChange = () => {},
  onPowerStateChange = () => {},
  onCameraChange = () => {},
  onCascadeReadoutChange = () => {},
  onCascadeStateChange = null,
  onContextLost = () => {},
  onContextRestored = () => {},
} = {}) {
  picker.configure(catalog);
  if (import.meta.env.DEV) window.__view.inspector = picker.diagnostics;
  panelBridge.configureCatalog(catalog);
  controls.autoRotate = false;
  controls.enableDamping = false;
  controls.update();
  clearProseBoost();
  activeProseHighlight = null;
  activeAutoProseLabels = [];
  lessonCameraTransition = null;
  lessonVisibilityTransition = null;
  lessonDisplayTransition = null;
  pendingDeferredFibreFilter = false;
  deferredAssociationGroups.clear();
  swmSourceFilterSnapshot = null;
  fibreFilterInputKey = null;
  fibreFilterCoreKey = null;
  clearCascadeWavefront();
  clearMarkerGroup();
  clearVisualOverlayGroup();
  activeCorticalGeodesicPatchCount = 0;
  currentLessonAnnotations = { labels: [], markers: [], cascade: null };
  activeVisualOverlays = EMPTY_VISUAL_OVERLAYS;
  applyRegionSurfacePatches();
  lastMarkersSignature = '[]';
  lastMarkerSurfaceKey = '';
  lastVisualOverlayBuildKey = '';
  if (fibreEndpointIndex) {
    recalculateFibreFilter({ geometryChanged: true });
  }
  lastCascadeSignature = 'null';
  activeLessonCascade = null;
  lessonCascadeClockMs = 0;
  lastLessonCascadeReadout = '';
  lastLessonCascadeLabelKey = '';
  lastLessonCascadeStateKey = '';
  cascadeUiMode = 'auto';
  cascadePaused = false;
  cascadeStageOverride = null;
  cascadeOnceCompleted = false;
  const cascadeStateListeners = new Set();
  if (typeof onCascadeStateChange === 'function') cascadeStateListeners.add(onCascadeStateChange);
  const emitCascadeState = (state) => {
    for (const listener of cascadeStateListeners) listener(state);
  };
  labels.setCascadeActiveTargets([]);
  labels.setTransientLabels([]);
  onCascadeReadoutChange('');
  currentMarkerOpacity = 1;
  lessonEntityOpacities = Object.freeze({});
  targetCutawayPosition = currentCutawayPosition;
  targetTissueOpacity = currentTissueOpacity;
  currentSelectionFactors = Object.freeze({});
  targetSelectionFactors = Object.freeze({});
  lessonTransitioning = false;
  lessonTransitionStateChange = onTransitionStateChange;
  lessonTransitionStateChange(false);
  viewerPowerStateChange = onPowerStateChange;
  viewerCameraChange = onCameraChange;
  viewerContextLostHandler = onContextLost;
  viewerContextRestoredHandler = onContextRestored;
  notifyViewerPowerState();
  if (import.meta.env.DEV) {
    window.__view.lesson = {
      get visibilityOpacities() { return structuredClone(lessonEntityOpacities); },
      get visibilityTransitioning() { return Boolean(lessonVisibilityTransition); },
      get displayTransitioning() { return Boolean(lessonDisplayTransition); },
      get cameraTransitioning() { return Boolean(lessonCameraTransition); },
      get annotations() { return structuredClone(currentLessonAnnotations); },
      get turntableSpeedDegPerSec() { return requestedTurntableSpeed; },
      get turntableYielded() { return turntableYielded; },
      get markerCount() { return markerGroup.children.length; },
      get cascadeActive() { return Boolean(activeLessonCascade); },
      get cascadeReadout() { return lastLessonCascadeReadout; },
    };
    window.__view.fibreFilter = {
      get query() { return structuredClone(requestedFibreFilter); },
      get display() { return requestedFibreFilter.display ?? 'isolate'; },
      get contextOpacity() { return clampedFibreContextOpacity(requestedFibreFilter); },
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

  currentLessonCatalog = catalog;
  let captured = { schemaVersion: SCENE_SNAPSHOT_VERSION };
  let restartActivityOnApply = false;
  let applyingSnapshot = false;
  let activeApplyStartTime = 0;
  let activeApplyDurationMs = 0;
  let pendingDisplayTarget = null;
  let pendingMarkerFadeIn = false;
  const remember = (axis, value) => {
    const changed = JSON.stringify(captured[axis]) !== JSON.stringify(value);
    captured = { ...captured, [axis]: value };
    return changed;
  };
  const entityIds = Object.keys(catalog.entitiesById);
  let visibilityInitialized = false;
  let activeSelectionSecondary = [];

  function computeSelectionFactorMap(value) {
    const activeFactor = 1 + value.strength * 0.65;
    const secondaryFactor = 0.78 + value.strength * 0.27;
    const dimFactor = 0.45;
    const subpartDimFactor = 0.22;
    const hemiFocusByEntity = new Map();
    const ensureHemiFocus = (entityId) => {
      let entry = hemiFocusByEntity.get(entityId);
      if (!entry) {
        entry = { L: false, R: false };
        hemiFocusByEntity.set(entityId, entry);
      }
      return entry;
    };
    const secondaryFocusByEntity = new Map();
    const ensureSecondaryFocus = (entityId) => {
      let entry = secondaryFocusByEntity.get(entityId);
      if (!entry) {
        entry = { L: false, R: false };
        secondaryFocusByEntity.set(entityId, entry);
      }
      return entry;
    };
    for (const ref of value.emphasized) {
      const { entityId, hemi } = splitEntityHemiRef(ref);
      const entry = ensureHemiFocus(entityId);
      if (hemi) entry[hemi] = true;
      else { entry.L = true; entry.R = true; }
    }
    if (value.selected) {
      const entry = ensureHemiFocus(value.selected);
      entry.L = true;
      entry.R = true;
    }
    for (const ref of activeSelectionSecondary) {
      if (typeof ref !== 'string' || !ref) continue;
      const { entityId, hemi } = splitEntityHemiRef(ref);
      const entry = ensureSecondaryFocus(entityId);
      if (hemi) entry[hemi] = true;
      else { entry.L = true; entry.R = true; }
    }
    const subparts = value.subparts ?? [];
    const opticsRequested = subparts.includes('anterior.optics');
    const retinaRequested = subparts.includes('anterior.retina');
    const strandFilterSubparts = subparts.filter((sp) => sp !== 'anterior.optics' && sp !== 'anterior.retina');
    const hasStrandFilter = strandFilterSubparts.length > 0;
    const hasSubparts = subparts.length > 0;
    const hasFocus = hemiFocusByEntity.size > 0 || secondaryFocusByEntity.size > 0 || hasSubparts;
    const factors = {};
    for (const entity of Object.values(catalog.entitiesById)) {
      if (entity.id === 'layer.cortex' || entity.id === 'layer.brain' || entity.id === 'layer.labels') continue;
      const focus = hemiFocusByEntity.get(entity.id);
      const secondary = secondaryFocusByEntity.get(entity.id);
      if (entity.renderer.id === 'anterior') {
        const landmarkFactor = !hasFocus
          ? 1
          : ((focus || hasSubparts) ? activeFactor : (secondary ? secondaryFactor : dimFactor));
        const retinaFactor = !hasFocus ? 1 : (retinaRequested ? activeFactor : landmarkFactor);
        factors['anterior.landmark'] = landmarkFactor;
        factors['anterior.retina'] = retinaFactor;
        factors['anterior.optics'] = opticsRequested ? activeFactor : 0;
        for (const strand of anteriorStrandEntries) {
          let strandFactor = landmarkFactor;
          if (hasStrandFilter) {
            const matches = strand.subparts.some((sp) => strandFilterSubparts.includes(sp));
            strandFactor = matches ? activeFactor : subpartDimFactor;
          } else if (retinaRequested) {
            strandFactor = 0.68;
          }
          factors[`anterior.strand:${strand.id}`] = strandFactor;
          factors[`anterior.hemiretina:${strand.id}`] = hasStrandFilter ? strandFactor : retinaFactor;
        }
        opticalEntries.forEach((entry, idx) => {
          if (!opticsRequested) {
            factors[`anterior.optical:${idx}`] = 0;
          } else if (hasStrandFilter) {
            const matches = entry.subparts.some((sp) => strandFilterSubparts.includes(sp));
            factors[`anterior.optical:${idx}`] = matches ? activeFactor : subpartDimFactor;
          } else {
            factors[`anterior.optical:${idx}`] = activeFactor;
          }
        });
        continue;
      }
      if (entity.renderer.kind === 'region' || entity.renderer.kind === 'tract') {
        factors[`${entity.id}:L`] = !hasFocus
          ? 1
          : (focus?.L ? activeFactor : (secondary?.L ? secondaryFactor : dimFactor));
        factors[`${entity.id}:R`] = !hasFocus
          ? 1
          : (focus?.R ? activeFactor : (secondary?.R ? secondaryFactor : dimFactor));
        continue;
      }
      factors[entity.id] = hasFocus ? (focus ? activeFactor : (secondary ? secondaryFactor : dimFactor)) : 1;
    }
    return Object.freeze(factors);
  }

  function applySelectionFactors(factors) {
    for (const entity of Object.values(catalog.entitiesById)) {
      if (entity.id === 'layer.cortex' || entity.id === 'layer.brain' || entity.id === 'layer.labels') continue;
      if (entity.renderer.id === 'anterior') {
        const landmarkFactor = factors['anterior.landmark'] ?? 1;
        const retinaFactor = factors['anterior.retina'] ?? landmarkFactor;
        const opticsFactor = factors['anterior.optics'] ?? 0;
        for (const mesh of Object.values(landmarkMarkersById)) {
          setLessonMaterialFactor(mesh, 'selection', landmarkFactor);
        }
        for (const obj of retinaOnlyObjects) {
          setLessonMaterialFactor(obj, 'selection', retinaFactor);
        }
        for (const strand of anteriorStrandEntries) {
          const strandFactor = factors[`anterior.strand:${strand.id}`] ?? landmarkFactor;
          const hemiretinaFactor = factors[`anterior.hemiretina:${strand.id}`] ?? retinaFactor;
          for (const obj of strand.objects) setLessonMaterialFactor(obj, 'selection', strandFactor);
          for (const obj of strand.hemiretinaObjects) setLessonMaterialFactor(obj, 'selection', hemiretinaFactor);
        }
        const wasOpticsVisible = opticalRaysGroup.visible;
        opticalRaysGroup.visible = opticsFactor > 0.01;
        if (opticalRaysGroup.visible && !wasOpticsVisible) updateOpticalFlow(st.anteriorDistanceMm);
        opticalEntries.forEach((entry, idx) => {
          const opticalFactor = factors[`anterior.optical:${idx}`] ?? opticsFactor;
          for (const obj of entry.objects) setLessonMaterialFactor(obj, 'selection', opticalFactor);
        });
        continue;
      }
      if (entity.renderer.kind === 'region' || entity.renderer.kind === 'tract') {
        const factorsByHemi = {
          L: factors[`${entity.id}:L`] ?? 1,
          R: factors[`${entity.id}:R`] ?? 1,
        };
        for (const object of lessonRendererObjects(entity)) {
          setLessonMaterialHemiFactors(object, 'selection', factorsByHemi);
        }
        continue;
      }
      const factor = factors[entity.id] ?? 1;
      for (const object of lessonRendererObjects(entity)) setLessonMaterialFactor(object, 'selection', factor);
    }
  }

  function applyDisplaySample(sample) {
    const prevCutaway = currentCutawayPosition;
    currentCutawayPosition = sample.cutawayPosition;
    syncBrainClipPlanes();
    currentTissueOpacity = sample.tissueOpacity;
    brainMat.userData.lessonBaseOpacity = currentTissueOpacity;
    applyLessonMaterialOpacity(brainMat);
    applyMarkerGroupOpacity(sample.markerOpacity);
    currentSelectionFactors = sample.selectionFactors;
    applySelectionFactors(sample.selectionFactors);
    if (Math.abs(prevCutaway - sample.cutawayPosition) > 0.5 || sample.done) {
      labels.bumpGeometryRevision();
    }
  }

  updateLessonDisplay = (time) => {
    if (!lessonDisplayTransition) return;
    const sample = sampleDisplayTransition(lessonDisplayTransition, time);
    applyDisplaySample(sample);
    if (sample.done) lessonDisplayTransition = null;
  };
  function applyVisibilitySample(sample) {
    const previousOpacities = lessonEntityOpacities;
    const prevSwmVisible = swmGroup.visible;
    lessonEntityOpacities = sample.opacities;
    lessonRendererVisibility = new Set(sample.visibleIds.map((entityId) => {
      const binding = catalog.entitiesById[entityId].renderer;
      return `${binding.kind}:${binding.id}`;
    }));
    let layerVisibilityChanged = false;
    for (const id of ['brain', 'or', 'anterior', 'labels', 'swm']) {
      const group = layerGroup(id);
      if (group) {
        const nextVisible = lessonAllows('layer', id);
        if (group.visible !== nextVisible) {
          group.visible = nextVisible;
          layerVisibilityChanged = true;
        }
      }
    }
    if (
      (swmGroup.visible !== prevSwmVisible || !visibilityInitialized)
      && !isOutgoingEntityDuringTransition('layer.swm')
    ) {
      swmPositionsDirty = true;
    }
    applyHemi();
    let tractFactorChanged = false;
    let anyFactorChanged = false;
    for (const entityId of entityIds) {
      const factor = sample.opacities[entityId] ?? 0;
      const prevFactor = previousOpacities[entityId] ?? 0;
      if (visibilityInitialized && factor === prevFactor) continue;
      anyFactorChanged = true;
      if (entityId.startsWith('tract.')) tractFactorChanged = true;
      for (const object of lessonRendererObjects(catalog.entitiesById[entityId])) {
        setLessonMaterialFactor(object, 'visibility', factor);
      }
    }
    visibilityInitialized = true;
    if (tractFactorChanged) tractImpulsesDirty = true;
    if (layerVisibilityChanged || anyFactorChanged || sample.done) labels.bumpGeometryRevision();
  }
  updateLessonVisibility = (time) => {
    if (!lessonVisibilityTransition) return;
    const sample = sampleVisibilityTransition(lessonVisibilityTransition, time);
    applyVisibilitySample(sample);
    if (sample.done) {
      lessonVisibilityTransition = null;
      if (pendingDeferredFibreFilter) {
        pendingDeferredFibreFilter = false;
        recalculateFibreFilter({ geometryChanged: true });
      }
      if (!applyingSnapshot) {
        ensureVisibleOptionalRegionsLoaded();
        evictOptionalRegions();
      }
    }
  };

  let cascadeTouchedEntities = new Set();
  let cascadeTouchedMarkers = new Set();
  const clearCascadeMaterialFactors = () => {
    for (const entityId of cascadeTouchedEntities) {
      const entity = catalog.entitiesById[entityId];
      if (!entity) continue;
      if (entity.renderer.id === 'anterior') {
        for (const mesh of Object.values(landmarkMarkersById)) setLessonMaterialFactor(mesh, 'cascade', 1);
        for (const strand of anteriorStrandEntries) {
          for (const obj of strand.objects) setLessonMaterialFactor(obj, 'cascade', 1);
          for (const obj of strand.hemiretinaObjects) setLessonMaterialFactor(obj, 'cascade', 1);
        }
      } else {
        for (const object of lessonRendererObjects(entity)) {
          setLessonMaterialHemiFactors(object, 'cascade', null);
          setLessonMaterialFactor(object, 'cascade', 1);
        }
      }
    }
    for (const markerId of cascadeTouchedMarkers) {
      const markerObj = markerObjectsById[markerId];
      if (!markerObj) continue;
      markerObj.traverse((node) => {
        const mats = Array.isArray(node.material) ? node.material : [node.material];
        for (const mat of mats.filter(Boolean)) {
          mat.userData.lessonCascadeFactor = 1;
          syncMarkerMaterialOpacity(mat);
        }
      });
    }
    cascadeTouchedEntities = new Set();
    cascadeTouchedMarkers = new Set();
  };

  const resolveCascadeTargetCentroidMni = (ref, preferredHemi = null) => {
    const marker = currentLessonAnnotations?.markers?.find((item) => item.id === ref);
    if (marker) {
      if (Array.isArray(marker.mni) && marker.mni.length === 3) return [...marker.mni];
      if (marker.pointsMni?.length) return computePolylineMeanMni(marker.pointsMni);
    }
    const inspectable = catalog.inspectablesById?.[ref];
    if (inspectable?.renderer?.kind === 'landmark') {
      const landmark = LANDMARKS.find((item) => item.id === inspectable.renderer.id);
      if (landmark) return [...landmark.p];
      const sphere = SPHERES.find((item) => item.id === inspectable.renderer.id);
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
  };

  const resolveCascadeStageCentroidMni = (stage, preferredHemi = null) => {
    const targets = Array.isArray(stage?.targets) ? stage.targets : [];
    let sx = 0; let sy = 0; let sz = 0; let n = 0;
    for (const ref of targets) {
      const p = resolveCascadeTargetCentroidMni(ref, preferredHemi);
      if (!p) continue;
      sx += p[0]; sy += p[1]; sz += p[2]; n++;
    }
    return n > 0 ? [sx / n, sy / n, sz / n] : null;
  };

  updateLessonCascade = (dt, playing = st.flow) => {
    const canPlay = Boolean(st.flow && !st.settled && !reduce);
    if (!activeLessonCascade) {
      clearCascadeWavefront();
      if (cascadeTouchedEntities.size || cascadeTouchedMarkers.size) clearCascadeMaterialFactors();
      if (lastLessonCascadeLabelKey !== '') {
        lastLessonCascadeLabelKey = '';
        labels.setCascadeActiveTargets([]);
      }
      if (lastLessonCascadeReadout !== '') {
        lastLessonCascadeReadout = '';
        onCascadeReadoutChange('');
      }
      const inactiveKey = `inactive|${cascadeUiMode}|${cascadePaused}|${canPlay}`;
      if (lastLessonCascadeStateKey !== inactiveKey) {
        lastLessonCascadeStateKey = inactiveKey;
        emitCascadeState({
          active: false,
          mode: cascadeUiMode,
          paused: cascadePaused,
          canPlay,
          completed: false,
          stageIndex: -1,
          stageCount: 0,
          activeStage: null,
          stages: [],
          summaryText: '',
          phase: 0,
        });
      }
      return;
    }
    const stages = Array.isArray(activeLessonCascade.stages) ? activeLessonCascade.stages : [];
    const cycleMs = activeLessonCascade.cycleMs > 0 ? activeLessonCascade.cycleMs : 4500;
    const clampedOverride = (cascadeStageOverride !== null && stages.length > 0)
      ? Math.max(0, Math.min(stages.length - 1, Math.trunc(cascadeStageOverride)))
      : null;
    const effectivePlaying = Boolean(playing) && !cascadePaused && clampedOverride === null && !reduce;
    if (effectivePlaying && dt > 0 && !(cascadeUiMode === 'once' && cascadeOnceCompleted)) {
      const nextClock = lessonCascadeClockMs + dt * 1000 * (st.speed / 70);
      if (cascadeUiMode === 'once' && nextClock >= cycleMs) {
        lessonCascadeClockMs = cycleMs;
        cascadeOnceCompleted = true;
      } else {
        lessonCascadeClockMs = nextClock % cycleMs;
      }
    }
    let sampleClockMs = lessonCascadeClockMs;
    if (clampedOverride !== null && stages.length >= 2) {
      sampleClockMs = cascadeStageClockMs(activeLessonCascade, clampedOverride);
    }
    const sample = sampleChronometricCascade(activeLessonCascade, sampleClockMs, {
      active: Boolean(playing) || clampedOverride !== null,
      reducedMotion: reduce && clampedOverride === null,
      speedScale: st.speed / 70,
      mode: cascadeUiMode,
      stageIndexOverride: clampedOverride,
    });
    if (sample.summaryText !== lastLessonCascadeReadout) {
      lastLessonCascadeReadout = sample.summaryText;
      onCascadeReadoutChange(sample.summaryText);
    }
    const activeTargets = Array.isArray(sample.activeTargets)
      ? sample.activeTargets
      : (sample.activeStage?.targets ?? []);
    const activeBridges = Array.isArray(sample.activeBridges)
      ? sample.activeBridges
      : (sample.activeStage?.bridges ?? []);
    const activeLabelRefs = [];
    if (sample.active) {
      for (const ref of [...activeTargets, ...activeBridges]) {
        if (typeof ref !== 'string' || !ref) continue;
        activeLabelRefs.push(ref);
        const inspectable = catalog.inspectablesById?.[ref];
        if (inspectable?.renderer?.kind === 'landmark') {
          activeLabelRefs.push(inspectable.entity);
        }
      }
    }
    const nextLabelKey = [...new Set(activeLabelRefs)].sort().join('|');
    if (nextLabelKey !== lastLessonCascadeLabelKey) {
      lastLessonCascadeLabelKey = nextLabelKey;
      labels.setCascadeActiveTargets(activeLabelRefs);
    }
    const completed = Boolean(sample.completed ?? (cascadeUiMode === 'once' && cascadeOnceCompleted));
    const cascadeState = {
      active: Boolean(sample.active),
      mode: cascadeUiMode,
      paused: cascadePaused,
      canPlay,
      completed,
      stageIndex: sample.activeStageIndex ?? -1,
      stageCount: stages.length,
      activeStage: sample.activeStage ?? null,
      stages,
      summaryText: sample.summaryText ?? '',
      phase: sample.phase ?? 0,
    };
    const nextStateKey = JSON.stringify([
      cascadeState.active,
      cascadeState.mode,
      cascadeState.paused,
      cascadeState.canPlay,
      cascadeState.completed,
      cascadeState.stageIndex,
      cascadeState.stageCount,
      cascadeState.summaryText,
      Math.round(cascadeState.phase * 200),
    ]);
    if (nextStateKey !== lastLessonCascadeStateKey) {
      lastLessonCascadeStateKey = nextStateKey;
      emitCascadeState(cascadeState);
    }
    if (!sample.active) {
      clearCascadeWavefront();
      if (cascadeTouchedEntities.size || cascadeTouchedMarkers.size) clearCascadeMaterialFactors();
      return;
    }
    const nextEntities = new Map();
    const nextMarkers = new Map();
    for (const [ref, factor] of Object.entries(sample.targetFactors)) {
      if (markerObjectsById[ref]) {
        nextMarkers.set(ref, Math.max(nextMarkers.get(ref) ?? 0, factor));
        continue;
      }
      const inspectable = catalog.inspectablesById?.[ref];
      if (inspectable?.renderer?.kind === 'landmark') {
        const entityEntry = nextEntities.get(inspectable.entity) ?? { L: 1, R: 1, whole: 1 };
        entityEntry.whole = Math.max(entityEntry.whole, factor);
        nextEntities.set(inspectable.entity, entityEntry);
        continue;
      }
      const { entityId, hemi } = splitEntityHemiRef(ref);
      const entity = catalog.entitiesById[entityId];
      if (!entity) continue;
      const prev = nextEntities.get(entityId) ?? { L: 1, R: 1, whole: 1 };
      if (hemi === 'L') prev.L = Math.max(prev.L, factor);
      else if (hemi === 'R') prev.R = Math.max(prev.R, factor);
      else {
        prev.L = Math.max(prev.L, factor);
        prev.R = Math.max(prev.R, factor);
        prev.whole = Math.max(prev.whole, factor);
      }
      nextEntities.set(entityId, prev);
    }

    for (const oldEntityId of cascadeTouchedEntities) {
      if (nextEntities.has(oldEntityId)) continue;
      const entity = catalog.entitiesById[oldEntityId];
      if (!entity) continue;
      if (entity.renderer.id === 'anterior') {
        for (const mesh of Object.values(landmarkMarkersById)) setLessonMaterialFactor(mesh, 'cascade', 1);
        for (const strand of anteriorStrandEntries) {
          for (const obj of strand.objects) setLessonMaterialFactor(obj, 'cascade', 1);
          for (const obj of strand.hemiretinaObjects) setLessonMaterialFactor(obj, 'cascade', 1);
        }
      } else {
        for (const object of lessonRendererObjects(entity)) {
          setLessonMaterialHemiFactors(object, 'cascade', null);
          setLessonMaterialFactor(object, 'cascade', 1);
        }
      }
    }
    for (const [entityId, entry] of nextEntities) {
      const entity = catalog.entitiesById[entityId];
      if (!entity) continue;
      if (entity.renderer.id === 'anterior') {
        for (const mesh of Object.values(landmarkMarkersById)) setLessonMaterialFactor(mesh, 'cascade', entry.whole);
        for (const strand of anteriorStrandEntries) {
          for (const obj of strand.objects) setLessonMaterialFactor(obj, 'cascade', entry.whole);
          for (const obj of strand.hemiretinaObjects) setLessonMaterialFactor(obj, 'cascade', entry.whole);
        }
      } else if (entity.hemisphereMode === 'bilateral') {
        for (const object of lessonRendererObjects(entity)) {
          setLessonMaterialHemiFactors(object, 'cascade', { L: entry.L, R: entry.R });
        }
      } else {
        for (const object of lessonRendererObjects(entity)) {
          setLessonMaterialFactor(object, 'cascade', entry.whole);
        }
      }
    }
    cascadeTouchedEntities = new Set(nextEntities.keys());

    for (const oldMarkerId of cascadeTouchedMarkers) {
      if (nextMarkers.has(oldMarkerId)) continue;
      const markerObj = markerObjectsById[oldMarkerId];
      if (!markerObj) continue;
      markerObj.traverse((node) => {
        const mats = Array.isArray(node.material) ? node.material : [node.material];
        for (const mat of mats.filter(Boolean)) {
          mat.userData.lessonCascadeFactor = 1;
          syncMarkerMaterialOpacity(mat);
        }
      });
    }
    for (const [markerId, factor] of nextMarkers) {
      const markerObj = markerObjectsById[markerId];
      if (!markerObj) continue;
      markerObj.traverse((node) => {
        const mats = Array.isArray(node.material) ? node.material : [node.material];
        for (const mat of mats.filter(Boolean)) {
          mat.userData.lessonCascadeFactor = factor;
          syncMarkerMaterialOpacity(mat);
        }
      });
    }
    cascadeTouchedMarkers = new Set(nextMarkers.keys());

    // Drive additive traveling-dot wavefronts strictly within mniGroup.
    if (reduce) {
      clearCascadeWavefront();
      return;
    }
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
        const fromCentroid = resolveCascadeStageCentroidMni(stages[transit.fromStageIndex], h);
        const toCentroid = resolveCascadeStageCentroidMni(stages[transit.toStageIndex], h);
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
        const center = resolveCascadeTargetCentroidMni(wave.targetRef);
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
        const entryMni = wave.stageIndex > 0 ? resolveCascadeStageCentroidMni(stages[wave.stageIndex - 1], h) : null;
        const exitMni = wave.stageIndex < stages.length - 1 ? resolveCascadeStageCentroidMni(stages[wave.stageIndex + 1], h) : null;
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
        snapOrbitControls(controls, value.position, value.target);
      }
    },
    setVisibility(value) {
      ensureVisibilityAssets(value.entities, catalog, { skipOptionalRegions: applyingSnapshot });
      const changed = remember('visibility', value);
      if (!changed && !(lessonVisibilityTransition && !lessonCameraTransition)) return;
      lessonVisibilityActive = true;
      const now = activeApplyStartTime || performance.now();
      lessonVisibilityTransition = createVisibilityTransition({
        fromOpacities: lessonEntityOpacities,
        toIds: value.entities,
        startTime: lessonCameraTransition?.startTime ?? now,
        durationMs: activeApplyDurationMs,
      });
      updateLessonVisibility(now);
      if (pendingDeferredFibreFilter) {
        recalculateFibreFilter({ geometryChanged: true });
      }
    },
    setHemispheres(value) {
      if (!remember('hemispheres', value)) return;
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
      syncDynamicLessonLabels();
      if (!applyingSnapshot) {
        ensureVisibleOptionalRegionsLoaded();
        evictOptionalRegions();
      }
      swmPositionsDirty = true;
      tractImpulsesDirty = true;
    },
    setFibreFilter(value) {
      remember('fibreFilter', value);
      requestedFibreFilter = value;
      panelBridge.syncFibreFilterControls(value);
      if ((value.mode !== 'all' || (value.rules?.length ?? 0) > 0) && !fibreEndpointIndex) {
        ensureFibreEndpointIndex().catch((error) => console.warn('fibre endpoints load failed:', error));
      }
      recalculateFibreFilter();
    },
    setCutaway(value) {
      if (!remember('cutaway', value)) return;
      targetCutawayPosition = value.position;
      if (pendingDisplayTarget) {
        pendingDisplayTarget.cutawayPosition = value.position;
      } else {
        currentCutawayPosition = value.position;
        syncBrainClipPlanes();
      }
      panelBridge.setCutawayControl(value.position);
    },
    setMaterial(value) {
      if (!remember('material', value)) return;
      targetTissueOpacity = value.tissueOpacity;
      if (pendingDisplayTarget) {
        pendingDisplayTarget.tissueOpacity = value.tissueOpacity;
      } else {
        currentTissueOpacity = value.tissueOpacity;
        brainMat.userData.lessonBaseOpacity = value.tissueOpacity;
        applyLessonMaterialOpacity(brainMat);
      }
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
      labels.bumpGeometryRevision();
      const factors = computeSelectionFactorMap(value);
      targetSelectionFactors = factors;
      if (pendingDisplayTarget) {
        pendingDisplayTarget.selectionFactors = factors;
      } else {
        currentSelectionFactors = factors;
        applySelectionFactors(factors);
      }
    },
    setVisual(value) { remember('visual', value); },
    setAnnotations(value) {
      if (!remember('annotations', value)) return;
      currentLessonAnnotations = value;
      const nextSig = JSON.stringify(value.markers);
      if (nextSig !== lastMarkersSignature) {
        lastMarkersSignature = nextSig;
        pendingMarkerFadeIn = activeApplyDurationMs > 0 && initialSnapshotApplied && value.markers.length > 0;
        rebuildLessonMarkers(value.markers);
      } else {
        syncMarkerSurfaceState();
      }
      const nextCascadeSig = JSON.stringify(value.cascade ?? null);
      if (nextCascadeSig !== lastCascadeSignature) {
        lastCascadeSignature = nextCascadeSig;
        clearCascadeMaterialFactors();
        labels.setCascadeActiveTargets([]);
        activeLessonCascade = value.cascade ?? null;
        lessonCascadeClockMs = 0;
        cascadeOnceCompleted = false;
        cascadeStageOverride = null;
        cascadePaused = false;
        lastLessonCascadeLabelKey = '';
        lastLessonCascadeStateKey = '';
      }
      updateLessonCascade(0, currentViewerPowerState().activityActive);
      applyRegionSurfacePatches();
      rebuildVisualOverlayMeshes();
      syncDynamicLessonLabels();
      labels.bumpGeometryRevision();
      requestViewerRender();
    },
    setTurntable(value) {
      remember('turntable', value);
      requestedTurntableSpeed = value.speedDegPerSec;
      turntableYielded = false;
      if (requestedTurntableSpeed !== 0 && !reduce) requestViewerRender();
    },
    setControlPolicy(value) {
      remember('controlPolicy', value);
      lessonControlMode = value.mode;
      controls.autoRotate = false;
      controls.enableDamping = value.mode === 'explore';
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
      if (hoveredLabel) {
        hoveredLabel = null;
        clearLabelHoverBoost();
      }
      restartActivityOnApply = restartActivity;
      applyingSnapshot = true;
      const now = performance.now();
      activeApplyStartTime = now;
      activeApplyDurationMs = (
        !reduce
        && initialSnapshotApplied
        && snapshot?.camera?.transition?.kind === 'ease'
        && Number(snapshot?.camera?.transition?.durationMs) > 0
      ) ? snapshot.camera.transition.durationMs : 0;
      pendingMarkerFadeIn = false;
      pendingDisplayTarget = {
        cutawayPosition: targetCutawayPosition,
        tissueOpacity: targetTissueOpacity,
        selectionFactors: targetSelectionFactors,
      };
      try {
        const result = adapter.apply(snapshot);
        applyingSnapshot = false;
        const displayDurationMs = activeApplyDurationMs > 0 ? Math.min(550, activeApplyDurationMs) : 0;
        lessonDisplayTransition = createDisplayTransition({
          from: {
            cutawayPosition: currentCutawayPosition,
            tissueOpacity: currentTissueOpacity,
            markerOpacity: pendingMarkerFadeIn ? 0 : currentMarkerOpacity,
            selectionFactors: currentSelectionFactors,
          },
          to: {
            cutawayPosition: pendingDisplayTarget.cutawayPosition,
            tissueOpacity: pendingDisplayTarget.tissueOpacity,
            markerOpacity: 1,
            selectionFactors: pendingDisplayTarget.selectionFactors,
          },
          startTime: lessonCameraTransition?.startTime ?? now,
          durationMs: displayDurationMs,
          reducedMotion: reduce,
        });
        updateLessonDisplay(now);
        ensureVisibleOptionalRegionsLoaded();
        if (!lessonVisibilityTransition) evictOptionalRegions();
        if (!initialSnapshotApplied) {
          initialSnapshotApplied = true;
          mniGroup.visible = true;
        }
        notifyViewerPowerState();
        requestViewerRender();
        return result;
      } finally {
        applyingSnapshot = false;
        restartActivityOnApply = false;
        activeApplyStartTime = 0;
        activeApplyDurationMs = 0;
        pendingDisplayTarget = null;
        pendingMarkerFadeIn = false;
      }
    },
    capture: adapter.capture,
    captureRenderedCamera() {
      return { position: camera.position.toArray(), target: controls.target.toArray() };
    },
    setAnatomyIntentHandler: (handler) => picker.setIntentHandler(handler),
    setInspectableHighlight: (id) => {
      externalInspectableHighlightId = id;
      if (!hoveredLabel) {
        const nextHemi = id && id === picker.hoveredId ? picker.hoveredHemi : null;
        picker.setHighlight(id, { hemi: nextHemi });
      }
      labels.refreshHighlights();
    },
    setSelectionTiers(secondaryRefs = []) {
      const next = Array.isArray(secondaryRefs)
        ? [...new Set(secondaryRefs.filter((ref) => typeof ref === 'string' && ref))]
        : [];
      if (JSON.stringify(next) === JSON.stringify(activeSelectionSecondary)) return;
      activeSelectionSecondary = next;
      if (!captured.selection) return;
      const factors = computeSelectionFactorMap(captured.selection);
      targetSelectionFactors = factors;
      if (pendingDisplayTarget) {
        pendingDisplayTarget.selectionFactors = factors;
      } else {
        currentSelectionFactors = factors;
        applySelectionFactors(factors);
      }
      requestViewerRender();
    },
    setVisualOverlays(overlays = null) {
      activeVisualOverlays = (overlays && typeof overlays === 'object')
        ? {
          labelAnchors: overlays.labelAnchors && typeof overlays.labelAnchors === 'object' ? overlays.labelAnchors : {},
          markerSurface: overlays.markerSurface && typeof overlays.markerSurface === 'object' ? overlays.markerSurface : {},
          surfacePatches: Array.isArray(overlays.surfacePatches) ? overlays.surfacePatches : [],
          streamlineHighlights: Array.isArray(overlays.streamlineHighlights) ? overlays.streamlineHighlights : [],
        }
        : EMPTY_VISUAL_OVERLAYS;
      syncMarkerSurfaceState();
      applyRegionSurfacePatches();
      rebuildVisualOverlayMeshes();
      syncDynamicLessonLabels();
      labels.bumpGeometryRevision();
      requestViewerRender();
    },
    setProseHighlight(target = null, labelText = null) {
      clearProseBoost();
      if (!target) {
        activeProseHighlight = null;
        if (!hoveredLabel && externalInspectableHighlightId) {
          picker.setHighlight(externalInspectableHighlightId, {
            hemi: externalInspectableHighlightId === picker.hoveredId ? picker.hoveredHemi : null,
          });
        }
        syncTransientLessonLabels();
        labels.refreshHighlights();
        requestViewerRender();
        return;
      }
      activeProseHighlight = {
        target,
        labelText: typeof labelText === 'string' && labelText ? labelText : null,
      };
      if (markerObjectsById[target]) {
        const markerObj = markerObjectsById[target];
        setMarkerBoost(markerObj, true);
        proseBoostedMarkers.push(markerObj);
      } else {
        const inspectable = currentLessonCatalog?.inspectablesById?.[target];
        const { entityId, hemi } = inspectable
          ? { entityId: inspectable.entity, hemi: null }
          : splitEntityHemiRef(target);
        const entity = currentLessonCatalog?.entitiesById?.[entityId];
        if (inspectable?.renderer?.kind === 'landmark') {
          const markerMesh = landmarkMarkersById[inspectable.renderer.id];
          if (markerMesh) {
            setLessonMaterialFactor(markerMesh, 'inspection', 2.4);
            proseBoostedObjects.push(markerMesh);
          }
        } else if (entity) {
          for (const ownerObj of lessonRendererObjects(entity)) {
            if (hemi && ownerObj.children?.some((child) => child.userData?.hemi === 'L' || child.userData?.hemi === 'R')) {
              setLessonMaterialHemiFactors(ownerObj, 'inspection', {
                L: hemi === 'L' ? 2.4 : 1,
                R: hemi === 'R' ? 2.4 : 1,
              });
            } else {
              setLessonMaterialFactor(ownerObj, 'inspection', 2.4);
            }
            proseBoostedObjects.push(ownerObj);
          }
        }
      }
      syncTransientLessonLabels();
      labels.refreshHighlights();
      requestViewerRender();
    },
    setAutoProseLabels(specs = []) {
      const next = Array.isArray(specs)
        ? specs
          .filter((item) => item && typeof item.target === 'string' && item.target)
          .slice(0, 4)
          .map((item) => ({ target: item.target, text: typeof item.text === 'string' && item.text ? item.text : null }))
        : [];
      if (JSON.stringify(next) === JSON.stringify(activeAutoProseLabels)) return;
      activeAutoProseLabels = next;
      syncTransientLessonLabels();
    },
    setCascadeControl({ mode, paused, stageIndex, restart } = {}) {
      const canPlay = Boolean(st.flow && !st.settled && !reduce);
      if (restart) {
        lessonCascadeClockMs = 0;
        cascadeOnceCompleted = false;
        cascadeStageOverride = null;
      }
      if (mode !== undefined) {
        cascadeUiMode = mode;
        if (mode !== 'once') cascadeOnceCompleted = false;
      }
      if (paused !== undefined) {
        cascadePaused = (!paused && !canPlay) ? true : Boolean(paused);
      }
      if (stageIndex !== undefined) {
        if (stageIndex === null) {
          if (paused !== false || canPlay) cascadeStageOverride = null;
        } else {
          const stages = Array.isArray(activeLessonCascade?.stages) ? activeLessonCascade.stages : [];
          if (stages.length > 0) {
            const clamped = Math.max(0, Math.min(stages.length - 1, Math.trunc(stageIndex)));
            cascadeStageOverride = clamped;
            lessonCascadeClockMs = cascadeStageClockMs(activeLessonCascade, clamped);
            if (cascadeUiMode === 'once') {
              const cycleMs = activeLessonCascade.cycleMs > 0 ? activeLessonCascade.cycleMs : 4500;
              cascadeOnceCompleted = lessonCascadeClockMs >= cycleMs;
            }
          } else {
            cascadeStageOverride = Math.trunc(stageIndex);
          }
        }
      }
      lastLessonCascadeStateKey = '';
      updateLessonCascade(0, currentViewerPowerState().activityActive);
      requestViewerRender();
    },
    onCascadeStateChange(listener) {
      if (typeof listener !== 'function') return () => {};
      cascadeStateListeners.add(listener);
      return () => { cascadeStateListeners.delete(listener); };
    },
    getInspectableGeometryIds: () => picker.getGeometryIds(),
    setAnatomyGeometryHandler: (handler) => picker.setGeometryHandler(handler),
    resizeToStage: () => resize(),
    clearOptionalRegionCache: () => evictOptionalRegions({ forceAll: true }),
    setExploreCommandHandler: (handler) => panelBridge.setExploreCommandHandler(handler),
    syncExplorePanel: (model) => panelBridge.projectExplorePanel(model),
    beginExploreCamera: (resetCamera, options) => panelBridge.beginExploreCamera(resetCamera, options),
    endExplore: () => panelBridge.clearExplorePanel(),
  });
}

brainMat.opacity = document.getElementById('tissue').value / 100;
syncBrainTransparency();
syncBrainClipPlanes();
if (reduce) document.getElementById('spin').classList.remove('on');
resize();
updateAnteriorFlow();
loadRegions();
loadTractMetadata();
requestViewerRender();
