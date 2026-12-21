import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { ANT_PATHS, EYE_ANATOMY, LANDMARKS, OPTICAL_FIELD_BARS, OPTICAL_RAYS, SPHERES } from './pathways.js';
import { buildAnteriorEyeAnatomy } from './renderer/eye-anatomy.js';
import {
  createContourDistanceProfile,
  distanceAfterDisplayTime,
  sampleContourDistance,
} from './activity/physical-contour-travel.js';
import { createFrameDeltaReader } from './activity/frame-time.js';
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
import { createLabelLayer } from './renderer/labels.js';
import { createAnatomyPicker } from './renderer/picking.js';
import { bindOrbitUserCameraEdit, createPanelBridge, snapOrbitControls } from './renderer/panel-bridge.js';
import {
  MAX_OPTIONAL_REGION_CACHE,
  MAX_REGION_PATCHES,
  createAssetLoader,
  isOptionalRegion,
  makeRegionMaterial,
} from './renderer/asset-loader.js';
import {
  MAX_SWM_POINTS,
  SWM_TEX_CONTOURS_PER_ROW,
  clampedFibreContextOpacity,
  createFibreActivity,
} from './renderer/fibre-activity.js';
import { createVisualOverlays } from './renderer/visual-overlays.js';
import {
  cascadeStageClockMs,
  createCascadeWavefront,
} from './renderer/cascade-wavefront.js';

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
let viewerUserCameraEdit = () => {};
const orbitUserEditTracker = bindOrbitUserCameraEdit(controls, {
  onInteractionStart: () => {
    turntableYielded = true;
  },
  onUserCameraEdit: () => {
    viewerUserCameraEdit();
  },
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
const clipPlane = new THREE.Plane(new THREE.Vector3(-1, 0, 0), 80);
const hemiClipPlane = new THREE.Plane(new THREE.Vector3(1, 0, 0), 1000);
let currentCutawayPosition = Number(document.getElementById('clip')?.value ?? 0);
const brainMat = new THREE.MeshStandardMaterial({
  color: 0x9fb4d6, transparent: true, opacity: 0.16, roughness: 0.6, metalness: 0.02,
  side: THREE.DoubleSide, depthWrite: false, clippingPlanes: [clipPlane, hemiClipPlane], flatShading: false,
});
const brainGroup = new THREE.Group(); mniGroup.add(brainGroup);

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
let lastMarkersSignature = '[]';
let lastCascadeSignature = 'null';
let currentLessonAnnotations = { labels: [], markers: [], cascade: null };
let currentLessonCatalog = null;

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
      visualOverlays.syncMarkerMaterialOpacity(mat);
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
    if (label.markerId) return [visualOverlays.markerObjectsById[label.markerId]].filter((o) => o && objectIsRendered(o));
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
      if (label.markerId && visualOverlays.markerObjectsById[label.markerId]) {
        const markerObj = visualOverlays.markerObjectsById[label.markerId];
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
// Layers 4-7: Regions, optic radiation, association tracts, and SWM groups
const regionGroup = new THREE.Group(); mniGroup.add(regionGroup);
const regionsById = {};
const regionMetadataById = {};
const regionMeshFailures = new Map();
const orLines = {}, orCaps = {};
const hemiState = { L: true, R: true };
const regionHemi = {};
const tractsById = {}, tractHemi = {};
const tractStartIsAByProfile = new WeakMap();
let lessonVisibilityActive = false;
let lessonRendererVisibility = new Set();

function lessonAllows(kind, id) {
  return !lessonVisibilityActive || lessonRendererVisibility.has(`${kind}:${id}`);
}

const fibreGroup = new THREE.Group(); mniGroup.add(fibreGroup);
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
  getFibres: () => assetLoader.fib,
  getProfile: (poly) => opticRadiationProfiles.get(poly),
  isHemisphereVisible: (hemi) => Boolean(hemiState[hemi]),
});

const tractGroup = new THREE.Group(); mniGroup.add(tractGroup);
const swmGroup = new THREE.Group(); mniGroup.add(swmGroup);
const SWM = { L: null, R: null };
const swmSourceIndices = { L: [], R: [] };
const swmLines = { L: null, R: null };
const swmContextLines = { L: null, R: null };
const swmDots = [];

const st = { flow: !reduce, speed: 70, anteriorDistanceMm: 0, settled: reduce };

function isOutgoingEntityDuringTransition(entityId) {
  return isOutgoingVisibilityEntity(lessonVisibilityTransition, entityId);
}

const fibreActivity = createFibreActivity({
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
  anteriorPointCount: NP,
  opticalRaysGroup,
  updateOpticalFlow,
  spriteTexture: SPR,
  renderOrder: RENDER_ORDER,
  getPlaybackState: () => st,
  isReducedMotion: () => reduce,
  getLessonVisibilityActive: () => lessonVisibilityActive,
  getLessonEntityOpacities: () => lessonEntityOpacities,
  lessonAllows,
  isOutgoingEntityDuringTransition,
  isVisibilityTransitionActive: () => Boolean(lessonVisibilityTransition),
  getFibreEndpointIndex: () => assetLoader.fibreEndpointIndex,
  getSwmAllCoords: () => assetLoader.swmAllCoords,
  getTractActivityMeta: () => assetLoader.tractActivityMeta,
  applyLessonMaterialOpacity,
  bumpLabelGeometryRevision: () => labels.bumpGeometryRevision(),
  updateFibreFilterStatus: (result) => panelBridge.updateFibreFilterStatus(result),
  syncFibreFilterControls: (query) => panelBridge.syncFibreFilterControls(query),
  onFilterRebuilt: () => visualOverlays.rebuildVisualOverlayMeshes({ force: true }),
  onTractImpulsesInitialized: import.meta.env.DEV
    ? () => { window.__view.association = fibreActivity.getAssociationDiagnostics(); }
    : null,
  requestRender: () => requestViewerRender(),
});

const assetLoader = createAssetLoader({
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
  swmGeo: fibreActivity.swmGeo,
  swmPointsMat: fibreActivity.swmPointsMat,
  hemiState,
  regionHemi,
  renderOrder: RENDER_ORDER,
  spriteTexture: SPR,
  orCapBaseSize: OR_CAP_BASE_SIZE,
  tractCapBaseSize: TRACT_CAP_BASE_SIZE,
  swmTexContoursPerRow: SWM_TEX_CONTOURS_PER_ROW,
  maxSwm: MAX_SWM_POINTS,
  maxOptionalRegionCache: MAX_OPTIONAL_REGION_CACHE,
  getCutawayPosition: () => currentCutawayPosition,
  lessonAllows,
  reapplyLessonMaterialFactors,
  applyRegionMesh,
  applyTractMesh,
  applyRegionSurfacePatches: () => visualOverlays.applyRegionSurfacePatches(),
  syncMarkerSurfaceState: () => visualOverlays.syncMarkerSurfaceState(),
  rebuildVisualOverlayMeshes: () => visualOverlays.rebuildVisualOverlayMeshes(),
  syncDynamicLessonLabels: () => syncDynamicLessonLabels(),
  hasLessonMarkers: () => Boolean(currentLessonAnnotations?.markers?.length),
  initTractImpulses: (activity) => fibreActivity.initTractImpulses(activity),
  recalculateFibreFilter: (opts) => fibreActivity.recalculateFibreFilter(opts),
  markSwmPositionsDirty: () => fibreActivity.markSwmPositionsDirty(),
  bumpLabelGeometryRevision: () => labels.bumpGeometryRevision(),
  notifyPickerGeometryChanged: () => picker.notifyGeometryChanged(),
  buildPanel: (regions, tracts) => panelBridge.buildPanel(regions, tracts),
  refreshRegionFailureControls: (reg) => panelBridge.refreshRegionFailureControls(reg),
  markViewerReady,
  failViewerReady,
  announce: (msg) => { document.getElementById('announcer').textContent = msg; },
  requestRender: () => requestViewerRender(),
});

const visualOverlays = createVisualOverlays({
  markerGroup,
  visualOverlayGroup,
  clipPlane,
  hemiClipPlane,
  spriteTexture: SPR,
  renderOrder: RENDER_ORDER,
  maxRegionPatches: MAX_REGION_PATCHES,
  makeRegionMaterial,
  hemiState,
  regionsById,
  tractsById,
  tractHemi,
  lessonAllows,
  getLessonCatalog: () => currentLessonCatalog,
  getLessonAnnotations: () => currentLessonAnnotations,
  getBrainSurfaceGraph: () => assetLoader.brainSurfaceGraph,
  getBrainVertexNormals: () => assetLoader.brainVertexNormals,
  getFibres: () => assetLoader.fib,
  getFibreFilterInputKey: () => fibreActivity.fibreFilterInputKey,
  getTractFilterMasksByGroup: () => fibreActivity.tractFilterMasksByGroup,
});

// ---------------------------------------------------------------------------
// Cascade traveling-dot wavefronts (parented strictly inside mniGroup)
const cascadeWavefront = createCascadeWavefront({
  spriteTexture: SPR,
  renderOrder: RENDER_ORDER,
  swmPointsMat: fibreActivity.swmPointsMat,
  landmarks: LANDMARKS,
  spheres: SPHERES,
  hemiState,
  regionHemi,
  regionsById,
  regionMetadataById,
  tractsById,
  tractContoursByGroup: fibreActivity.tractContoursByGroup,
  tractGroupHemisphereVisible: fibreActivity.tractGroupHemisphereVisible,
  lessonAllows,
  getLessonAnnotations: () => currentLessonAnnotations,
  getMarkerObjectsById: () => visualOverlays.markerObjectsById,
});
const cascadeBridgePoints = cascadeWavefront.bridgePoints;
mniGroup.add(cascadeBridgePoints);
const cascadeWavePoints = cascadeWavefront.wavePoints;
mniGroup.add(cascadeWavePoints);

function applyRegionMesh(id) {
  const grp = regionsById[id], rh = regionHemi[id] || { L: true, R: true };
  if (grp) {
    const nextVisible = lessonAllows('region', id);
    grp.visible = nextVisible;
    grp.traverse((n) => { if (n.isMesh && n.userData?.hemi) n.visible = hemiState[n.userData.hemi] && rh[n.userData.hemi]; });
    if (nextVisible && assetLoader.regionHasActiveHemi(id) && isOptionalRegion(regionMetadataById[id])) {
      const hasAny = grp.children.some((c) => c.isMesh)
        || assetLoader.isRegionMeshLoading(id, 'L')
        || assetLoader.isRegionMeshLoading(id, 'R');
      if (hasAny) assetLoader.touchOptionalRegion(id);
    }
    requestViewerRender();
  }
}
function applyTractMesh(id) {
  const t = tractsById[id], th = tractHemi[id] || { L: true, R: true };
  if (t) {
    const nextGroupVisible = lessonAllows('tract', id);
    const highlightActive = fibreActivity.isHighlightActive();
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
    if (changed) fibreActivity.markTractImpulsesDirty();
    requestViewerRender();
  }
}
function applyHemi() {
  for (const id in regionsById) applyRegionMesh(id);
  for (const id in tractsById) applyTractMesh(id);
  const highlightActive = fibreActivity.isHighlightActive();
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
  assetLoader.syncBrainClipPlanes();
  visualOverlays.syncMarkerSurfaceState();
  visualOverlays.rebuildVisualOverlayMeshes();
  labels.bumpGeometryRevision();
}

if (import.meta.env.DEV) {
  window.__view.swm = {
    points: fibreActivity.swmPoints,
    dots: swmDots,
    get modelTime() { return fibreActivity.swmModelTime; },
  };
  window.__view.cascadeWavefront = {
    get bridgeDrawn() { return cascadeWavefront.bridgeDrawn; },
    get waveDrawn() { return cascadeWavefront.waveDrawn; },
    get swmCascadeBoost() { return fibreActivity.swmPointsMat.uniforms.uCascadeBoost.value; },
  };
  window.__view.m4Overlays = {
    get anteriorRibbonStrands() { return anteriorRibbonStrandCount; },
    get brainGraphReady() { return Boolean(assetLoader.brainSurfaceGraph); },
    get corticalGeodesicPatches() {
      return visualOverlays.activeCorticalGeodesicPatchCount + visualOverlays.activeCorticalSurfacePatchCount;
    },
    get regionSurfacePatchTargets() { return visualOverlays.activeRegionSurfacePatchTargets; },
    get streamlineHighlightSegments() { return visualOverlays.activeStreamlineHighlightSegments; },
    get labelAnchorOverrides() { return Object.keys(visualOverlays.activeVisualOverlays?.labelAnchors ?? {}).length; },
  };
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
        const FIB = assetLoader.fib;
        return FIB ? Object.freeze([...FIB.L, ...FIB.R].map((poly) => poly[poly.length - 1])) : Object.freeze([]);
      },
    },
  };
}

// ---------------------------------------------------------------------------
// Power management & render loop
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
  fibreActivity.swmPointsMat.uniforms.uScale.value = height * dpr * 0.5;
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
  for (const flow of flows) flow.geo.attributes.position.needsUpdate = true;
  restoreOpticalBuffers();
  trGeo.attributes.position.needsUpdate = true;
  fibreActivity.restoreContextBuffers();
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

function hasVisibleAnimatedLayer() {
  if (anteriorGroup.visible) return true;
  if (!hemiState.L && !hemiState.R) return false;
  if (fibreGroup.visible && Boolean(assetLoader.fib)) return true;
  if (swmGroup.visible && swmDots.length > 0 && fibreActivity.swmGeo.drawRange.count > 0) return true;
  if (fibreActivity.hasTractImpulseEngine() && fibreActivity.anyTractGroupVisible()) return true;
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
    fibreActivity.updateAnteriorFlow();
  }
  opticRadiationFiring.update(dt, {
    playing: powerState.activityActive,
    speed: st.speed,
    visible: fibreGroup.visible,
    geometry: trGeo,
  });
  fibreActivity.updateTractImpulses(dt, powerState.activityActive);
  fibreActivity.updateSwm(dt, powerState.activityActive);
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
    if (material === brainMat) assetLoader.syncBrainTransparency();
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
    fibreActivity.markTractImpulsesDirty();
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
  if (object.userData?.stream !== undefined && axis !== 'visibility') fibreActivity.markTractImpulsesDirty();
  let updatedAnyHemi = false;
  for (const child of object.children) {
    const h = child.userData?.hemi;
    if (h === 'L' || h === 'R') {
      updatedAnyHemi = true;
      setLessonMaterialFactor(child, axis, factorsByHemi ? factorsByHemi[h] : 1);
    } else if (child.isPoints && child === fibreActivity.swmPoints) {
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
      anchorMniOverride: visualOverlays.activeVisualOverlays?.labelAnchors?.[spec.target] ?? null,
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
  getInspectableObjects(target, catalog) {
    if (target.renderer.kind === 'landmark') return [landmarkMarkersById[target.renderer.id]].filter(Boolean);
    const owner = catalog?.entitiesById?.[target.entity ?? target.id];
    return owner ? lessonRendererObjects(owner) : [];
  },
  getInspectableGeometryIds(catalog) {
    if (!catalog) return [];
    const extraRegions = (catalog.entityIds ?? []).filter((id) => (
      !Object.hasOwn(catalog.inspectablesById, id)
      && catalog.entitiesById[id]?.type === 'region'
    ));
    return [...catalog.inspectableIds, ...extraRegions].filter((id) => {
      const target = Object.hasOwn(catalog.inspectablesById, id)
        ? catalog.inspectablesById[id]
        : catalog.entitiesById[id];
      const binding = target?.renderer;
      if (!binding) return false;
      if (binding.kind === 'landmark') return Boolean(landmarkMarkersById[binding.id]);
      if (binding.kind === 'region') {
        const group = regionsById[binding.id];
        const meta = regionMetadataById[binding.id];
        if (!group || !meta?.meshes) return false;
        return Object.keys(meta.meshes).every((hemi) => (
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
  loadRegionMeshes: (reg) => assetLoader.loadRegionMeshes(reg),
  applyHemi,
  isReducedMotion: () => reduce,
  getPlaybackState: () => st,
  onUserCameraEdit: () => viewerUserCameraEdit(),
});

function resetLessonActivity() {
  st.anteriorDistanceMm = 0;
  fibreActivity.resetSwmTime();
  fibreActivity.markSwmPositionsDirty();
  fibreActivity.markTractImpulsesDirty();
  if (assetLoader.fib) opticRadiationFiring.init();
  if (assetLoader.tractActivityMeta) fibreActivity.initTractImpulses(assetLoader.tractActivityMeta);
}
function settleLessonActivity() {
  st.anteriorDistanceMm = 0;
  fibreActivity.resetSwmTime();
  fibreActivity.markSwmPositionsDirty();
  fibreActivity.markTractImpulsesDirty();
  opticRadiationFiring.clear();
  trGeo.setDrawRange(0, 0);
  fibreActivity.clearTractImpulses();
  fibreActivity.updateAnteriorFlow();
  updateOpticalFlow(0);
  fibreActivity.updateSwm(0);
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

export function createLessonRendererAdapter(catalog, {
  onTransitionStateChange = () => {},
  onPowerStateChange = () => {},
  onCameraChange = () => {},
  onUserCameraEdit = () => {},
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
  fibreActivity.resetFilterState();
  cascadeWavefront.clearCascadeWavefront();
  currentLessonAnnotations = { labels: [], markers: [], cascade: null };
  visualOverlays.reset();
  lastMarkersSignature = '[]';
  if (assetLoader.fibreEndpointIndex) {
    fibreActivity.recalculateFibreFilter({ geometryChanged: true });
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
  viewerUserCameraEdit = onUserCameraEdit;
  orbitUserEditTracker.reset();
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
      get query() { return structuredClone(fibreActivity.requestedFibreFilter); },
      get display() { return fibreActivity.requestedFibreFilter.display ?? 'isolate'; },
      get contextOpacity() { return clampedFibreContextOpacity(fibreActivity.requestedFibreFilter); },
      get summary() { return fibreActivity.fibreFilterResult ? structuredClone(fibreActivity.fibreFilterResult.summary) : null; },
      get lastRebuildMs() { return fibreActivity.fibreFilterLastRebuildMs; },
      get selectedAssociationContours() { return fibreActivity.selectedAssociationContours; },
      get eligibleAssociationContours() { return fibreActivity.eligibleAssociationContours; },
      get selectedSwmContours() { return fibreActivity.selectedSwmContours; },
      get renderedSwmDots() { return fibreActivity.swmGeo.drawRange.count; },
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
    assetLoader.syncBrainClipPlanes();
    currentTissueOpacity = sample.tissueOpacity;
    brainMat.userData.lessonBaseOpacity = currentTissueOpacity;
    applyLessonMaterialOpacity(brainMat);
    visualOverlays.applyMarkerGroupOpacity(sample.markerOpacity);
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
      fibreActivity.markSwmPositionsDirty();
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
    if (tractFactorChanged) fibreActivity.markTractImpulsesDirty();
    if (layerVisibilityChanged || anyFactorChanged || sample.done) labels.bumpGeometryRevision();
  }
  updateLessonVisibility = (time) => {
    if (!lessonVisibilityTransition) return;
    const sample = sampleVisibilityTransition(lessonVisibilityTransition, time);
    applyVisibilitySample(sample);
    if (sample.done) {
      lessonVisibilityTransition = null;
      if (fibreActivity.consumePendingDeferredFibreFilter()) {
        fibreActivity.recalculateFibreFilter({ geometryChanged: true });
      }
      if (!applyingSnapshot) {
        assetLoader.ensureVisibleOptionalRegionsLoaded();
        assetLoader.evictOptionalRegions();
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
    const markerObjectsById = visualOverlays.markerObjectsById;
    for (const markerId of cascadeTouchedMarkers) {
      const markerObj = markerObjectsById[markerId];
      if (!markerObj) continue;
      markerObj.traverse((node) => {
        const mats = Array.isArray(node.material) ? node.material : [node.material];
        for (const mat of mats.filter(Boolean)) {
          mat.userData.lessonCascadeFactor = 1;
          visualOverlays.syncMarkerMaterialOpacity(mat);
        }
      });
    }
    cascadeTouchedEntities = new Set();
    cascadeTouchedMarkers = new Set();
  };

  updateLessonCascade = (dt, playing = st.flow) => {
    const canPlay = Boolean(st.flow && !st.settled && !reduce);
    if (!activeLessonCascade) {
      cascadeWavefront.clearCascadeWavefront();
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
      cascadeWavefront.clearCascadeWavefront();
      if (cascadeTouchedEntities.size || cascadeTouchedMarkers.size) clearCascadeMaterialFactors();
      return;
    }
    const markerObjectsById = visualOverlays.markerObjectsById;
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
          visualOverlays.syncMarkerMaterialOpacity(mat);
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
          visualOverlays.syncMarkerMaterialOpacity(mat);
        }
      });
    }
    cascadeTouchedMarkers = new Set(nextMarkers.keys());

    // Drive additive traveling-dot wavefronts strictly within mniGroup.
    if (reduce) {
      cascadeWavefront.clearCascadeWavefront();
      return;
    }
    cascadeWavefront.updateWavefront({
      sample,
      stages,
      catalog,
      lessonEntityOpacities,
    });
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
      assetLoader.ensureVisibilityAssets(value.entities, catalog, { skipOptionalRegions: applyingSnapshot });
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
      if (fibreActivity.hasPendingDeferredFibreFilter()) {
        fibreActivity.recalculateFibreFilter({ geometryChanged: true });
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
        assetLoader.ensureVisibleOptionalRegionsLoaded();
        assetLoader.evictOptionalRegions();
      }
      fibreActivity.markSwmPositionsDirty();
      fibreActivity.markTractImpulsesDirty();
    },
    setFibreFilter(value) {
      remember('fibreFilter', value);
      fibreActivity.setRequestedFibreFilter(value);
      panelBridge.syncFibreFilterControls(value);
      if ((value.mode !== 'all' || (value.rules?.length ?? 0) > 0) && !assetLoader.fibreEndpointIndex) {
        assetLoader.ensureFibreEndpointIndex().catch((error) => console.warn('fibre endpoints load failed:', error));
      }
      fibreActivity.recalculateFibreFilter();
    },
    setCutaway(value) {
      if (!remember('cutaway', value)) return;
      targetCutawayPosition = value.position;
      if (pendingDisplayTarget) {
        pendingDisplayTarget.cutawayPosition = value.position;
      } else {
        currentCutawayPosition = value.position;
        assetLoader.syncBrainClipPlanes();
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
        visualOverlays.rebuildLessonMarkers(value.markers);
      } else {
        visualOverlays.syncMarkerSurfaceState();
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
      visualOverlays.applyRegionSurfacePatches();
      visualOverlays.rebuildVisualOverlayMeshes();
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
            markerOpacity: pendingMarkerFadeIn ? 0 : visualOverlays.currentMarkerOpacity,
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
        assetLoader.ensureVisibleOptionalRegionsLoaded();
        if (!lessonVisibilityTransition) assetLoader.evictOptionalRegions();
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
      visualOverlays.setVisualOverlays(overlays);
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
      if (visualOverlays.markerObjectsById[target]) {
        const markerObj = visualOverlays.markerObjectsById[target];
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
    clearOptionalRegionCache: () => assetLoader.evictOptionalRegions({ forceAll: true }),
    setExploreCommandHandler: (handler) => panelBridge.setExploreCommandHandler(handler),
    syncExplorePanel: (model) => panelBridge.projectExplorePanel(model),
    beginExploreCamera: (resetCamera, options) => panelBridge.beginExploreCamera(resetCamera, options),
    endExplore: () => panelBridge.clearExplorePanel(),
  });
}

brainMat.opacity = document.getElementById('tissue').value / 100;
assetLoader.syncBrainTransparency();
assetLoader.syncBrainClipPlanes();
if (reduce) document.getElementById('spin').classList.remove('on');
resize();
fibreActivity.updateAnteriorFlow();
assetLoader.loadRegions();
assetLoader.loadTractMetadata();
requestViewerRender();
