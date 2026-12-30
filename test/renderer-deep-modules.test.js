import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';

import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

import { createAssetLoader, makeRegionMaterial } from '../src/renderer/asset-loader.js';
import {
  createCameraController,
  isCascadeAdvancing,
} from '../src/renderer/camera-controller.js';
import {
  prepareOrLayerObjects,
  prepareSwmLayerObjects,
  prepareTractLayerObjects,
  publishTractLayerObjects,
  writeFlatFibrePoint,
} from '../src/renderer/fibre-layer.js';
import { createLabelLayer } from '../src/renderer/labels.js';
import { createLessonMaterialBindings } from '../src/renderer/lesson-material-bindings.js';
import { createMaterialController } from '../src/renderer/material-controller.js';
import { createAnatomyPicker } from '../src/renderer/picking.js';
import { createVisualOverlays } from '../src/renderer/visual-overlays.js';
import {
  createVisibilityRegistry,
  hasDrawableGeometry,
  objectIsRendered,
} from '../src/renderer/visibility-registry.js';

function installGlobalPropertyMock(t, target, key, value) {
  const originalDescriptor = Object.getOwnPropertyDescriptor(target, key);
  Object.defineProperty(target, key, {
    value,
    writable: true,
    enumerable: true,
    configurable: true,
  });
  t.after(() => {
    if (originalDescriptor) {
      Object.defineProperty(target, key, originalDescriptor);
    } else {
      delete target[key];
    }
    assert.deepEqual(Object.getOwnPropertyDescriptor(target, key), originalDescriptor);
  });
}

function makeFakeDomElement() {
  return {
    style: {},
    addEventListener() {},
    removeEventListener() {},
    getBoundingClientRect() {
      return { left: 0, top: 0, width: 800, height: 600 };
    },
  };
}

function makeBilateralRegionGroup(baseOpacity = 0.25) {
  const group = new THREE.Group();
  const geoL = new THREE.BufferGeometry().setAttribute(
    'position',
    new THREE.BufferAttribute(new Float32Array([-10, -80, 0, -12, -80, 2, -10, -82, 2]), 3),
  );
  const geoR = new THREE.BufferGeometry().setAttribute(
    'position',
    new THREE.BufferAttribute(new Float32Array([10, -80, 0, 12, -80, 2, 10, -82, 2]), 3),
  );
  const matL = makeRegionMaterial('#38e8d6', baseOpacity);
  const matR = makeRegionMaterial('#38e8d6', baseOpacity);
  const meshL = new THREE.Mesh(geoL, matL);
  meshL.userData = { hemi: 'L' };
  const meshR = new THREE.Mesh(geoR, matR);
  meshR.userData = { hemi: 'R' };
  group.add(meshL, meshR);
  return {
    group,
    meshL,
    meshR,
    matL,
    matR,
    dispose() {
      geoL.dispose();
      geoR.dispose();
      matL.dispose();
      matR.dispose();
    },
  };
}

function buildTractTestFixtures() {
  const tractMeta = {
    schemaVersion: 1,
    space: 'ICBM2009a',
    source: 'test-fixture',
    tracts: [
      { id: 'ilf', name: 'ILF', stream: 'ventral', color: '#ff8844', np: 2 },
    ],
  };
  const tractManifest = {
    schemaVersion: 1,
    format: 'int16-ras-mm',
    scale: 0.1,
    space: 'ICBM2009a',
    source: 'test-fixture',
    binary: 'data/tracts.bin',
    tracts: [
      {
        id: 'ilf',
        name: 'ILF',
        stream: 'ventral',
        color: '#ff8844',
        np: 2,
        counts: { L: 1, R: 1 },
        offsets: { L: 0, R: 2 },
      },
    ],
  };
  // 4 points * 3 coords * 2 bytes = 24 bytes (little-endian int16 scaled by 0.1)
  const binary = new ArrayBuffer(24);
  const view = new DataView(binary);
  const values = [
    -300, -800, 0, -350, -400, -100, // L fibre
    300, -800, 0, 350, -400, -100,   // R fibre
  ];
  values.forEach((v, idx) => view.setInt16(idx * 2, v, true));

  const tractActivity = {
    tracts: [
      {
        id: 'ilf',
        endpointA: { classifier: { coordinate: 'y', select: 'minimum' } },
      },
    ],
  };

  const fibreEndpoints = {
    schemaVersion: 1,
    statuses: [
      { id: 'known', class: 'known', method: 'atlas', confidence: 'high' },
    ],
    entities: [null, 'region.v1'],
    candidateSets: [[]],
    association: [
      {
        id: 'ilf',
        L: [[[0, 1, 0, 0], [0, 1, 0, 0]]],
        R: [[[0, 1, 0, 0], [0, 1, 0, 0]]],
      },
    ],
    swm: {
      endpoints: [],
      hemispheres: '',
    },
    counts: {
      associationFibres: 2,
      swmFibres: 0,
      endpoints: 4,
      fibreQuality: { known: 2, unknown: 0, ambiguous: 0 },
    },
    presets: [],
  };

  return { tractMeta, tractManifest, binary, tractActivity, fibreEndpoints };
}

function makeAssetLoaderForTractTests({
  tractsById,
  tractHemi,
  tractGroup,
  spriteTexture,
  initTractImpulses,
  markViewerReady = () => {},
}) {
  return createAssetLoader({
    brainGroup: new THREE.Group(),
    brainMat: new THREE.MeshBasicMaterial(),
    clipPlane: new THREE.Plane(),
    hemiClipPlane: new THREE.Plane(),
    regionGroup: new THREE.Group(),
    regionsById: {},
    regionMetadataById: {},
    regionMeshFailures: new Map(),
    fibreGroup: new THREE.Group(),
    orLines: {},
    orCaps: {},
    opticRadiationProfiles: new WeakMap(),
    opticRadiationFiring: { init() {}, clear() {} },
    tractGroup,
    tractsById,
    tractHemi,
    tractStartIsAByProfile: new WeakMap(),
    swmGroup: new THREE.Group(),
    SWM: { L: null, R: null },
    swmSourceIndices: { L: [], R: [] },
    swmLines: { L: null, R: null },
    swmContextLines: { L: null, R: null },
    swmDots: [],
    swmGeo: new THREE.BufferGeometry(),
    swmPointsMat: { uniforms: { uCoords: { value: null }, uTexSize: { value: new THREE.Vector2() }, uNp: { value: 0 } } },
    hemiState: { L: true, R: true },
    regionHemi: {},
    renderOrder: { TRACT_LINES: 4, ENDPOINT_CAPS: 6 },
    spriteTexture,
    getCutawayPosition: () => 0,
    lessonAllows: () => true,
    reapplyLessonMaterialFactors: () => {},
    applyRegionMesh: () => {},
    applyTractMesh: () => {},
    applyRegionSurfacePatches: () => {},
    syncMarkerSurfaceState: () => {},
    rebuildVisualOverlayMeshes: () => {},
    syncDynamicLessonLabels: () => {},
    hasLessonMarkers: () => false,
    initTractImpulses,
    recalculateFibreFilter: () => {},
    markSwmPositionsDirty: () => {},
    bumpLabelGeometryRevision: () => {},
    notifyPickerGeometryChanged: () => {},
    buildPanel: () => {},
    refreshRegionFailureControls: () => {},
    markViewerReady,
    failViewerReady: (err) => { throw err; },
    requestRender: () => {},
  });
}

// ---------------------------------------------------------------------------
// Bug 1: Cascade 1.56x leak across regions, tracts, non-hemi children, markers
test('Bug 1: resetAxis("cascade") clears regions, tracts, non-hemi children, and markers back to base opacity', () => {
  let lateSwmPoints = null;
  const syncMarkerMaterialOpacity = (mat) => {
    const base = mat.userData.markerBaseOpacity ?? mat.opacity;
    mat.userData.markerBaseOpacity ??= base;
    const insp = mat.userData.lessonInspectionFactor ?? 1;
    const casc = mat.userData.lessonCascadeFactor ?? 1;
    mat.opacity = Math.min(1, base * insp * casc);
  };
  const mc = createMaterialController({
    getSwmPoints: () => lateSwmPoints,
    syncMarkerMaterialOpacity,
  });

  // 1. Bilateral region
  const region = makeBilateralRegionGroup(0.3);

  // 2. Bilateral tract
  const tractGroup = new THREE.Group();
  tractGroup.userData = { stream: 'ventral' };
  const tractMatL = new THREE.LineBasicMaterial({ opacity: 0.2, transparent: true });
  const tractMatR = new THREE.LineBasicMaterial({ opacity: 0.2, transparent: true });
  const tractLineL = new THREE.LineSegments(new THREE.BufferGeometry(), tractMatL);
  tractLineL.userData = { hemi: 'L' };
  const tractLineR = new THREE.LineSegments(new THREE.BufferGeometry(), tractMatR);
  tractLineR.userData = { hemi: 'R' };
  tractGroup.add(tractLineL, tractLineR);

  // 3. Parent group with bilateral lines + non-hemi child (e.g. opticRadiationPoints)
  const orGroup = new THREE.Group();
  const orLineMatL = new THREE.LineBasicMaterial({ opacity: 0.1, transparent: true });
  const orLineL = new THREE.LineSegments(new THREE.BufferGeometry(), orLineMatL);
  orLineL.userData = { hemi: 'L' };
  const orPointsMat = new THREE.PointsMaterial({ opacity: 0.4, transparent: true });
  const orPoints = new THREE.Points(new THREE.BufferGeometry(), orPointsMat);
  orPoints.userData = { pickable: false };
  orGroup.add(orLineL, orPoints);

  // 4. SWM group with lazily bound swmPoints resolved via getSwmPoints
  const swmGroup = new THREE.Group();
  const swmLineMat = new THREE.LineBasicMaterial({ opacity: 0.08, transparent: true });
  const swmLineL = new THREE.LineSegments(new THREE.BufferGeometry(), swmLineMat);
  swmLineL.userData = { hemi: 'L' };
  const swmPointsMat = new THREE.PointsMaterial({ opacity: 0.5, transparent: true });
  lateSwmPoints = new THREE.Points(new THREE.BufferGeometry(), swmPointsMat);
  swmGroup.add(swmLineL, lateSwmPoints);

  // 5. Marker
  const markerGroup = new THREE.Group();
  const markerMat = new THREE.MeshBasicMaterial({ opacity: 0.4, transparent: true });
  const markerMesh = new THREE.Mesh(new THREE.BufferGeometry(), markerMat);
  markerGroup.add(markerMesh);

  // Boost all targets on cascade axis
  mc.setHemiFactors(region.group, 'cascade', { L: 1.56, R: 1 });
  mc.setHemiFactors(tractGroup, 'cascade', { L: 1, R: 1.56 });
  mc.setFactor(orGroup, 'cascade', 1.56);
  mc.setHemiFactors(swmGroup, 'cascade', { L: 1.56, R: 1 });
  mc.setMarkerCascadeFactor(markerGroup, 1.56);

  assert.ok(Math.abs(region.matL.uniforms.uOpacity.value - 0.3 * 1.56) < 1e-6);
  assert.equal(region.matL.userData.lessonCascadeFactor, 1.56);
  assert.equal(tractMatR.userData.lessonCascadeFactor, 1.56);
  assert.equal(orPointsMat.userData.lessonCascadeFactor, 1.56);
  assert.equal(swmPointsMat.userData.lessonCascadeFactor, 1.56);
  assert.equal(markerMat.userData.lessonCascadeFactor, 1.56);

  // Reset entire cascade axis
  mc.resetAxis('cascade');

  for (const parent of [region.group, tractGroup, orGroup, swmGroup]) {
    assert.equal(parent.userData.lessonCascadeFactor, 1);
    assert.equal(parent.userData.lessonCascadeHemiFactors, null);
  }
  assert.equal(region.matL.userData.lessonCascadeFactor, 1);
  assert.equal(region.matR.userData.lessonCascadeFactor, 1);
  assert.ok(Math.abs(region.matL.uniforms.uOpacity.value - 0.3) < 1e-6);
  assert.ok(Math.abs(region.matR.uniforms.uOpacity.value - 0.3) < 1e-6);

  assert.equal(tractMatL.userData.lessonCascadeFactor, 1);
  assert.equal(tractMatR.userData.lessonCascadeFactor, 1);
  assert.ok(Math.abs(tractMatL.opacity - 0.2) < 1e-6);
  assert.ok(Math.abs(tractMatR.opacity - 0.2) < 1e-6);

  assert.equal(orLineMatL.userData.lessonCascadeFactor, 1);
  assert.equal(orPointsMat.userData.lessonCascadeFactor, 1);
  assert.ok(Math.abs(orLineMatL.opacity - 0.1) < 1e-6);
  assert.ok(Math.abs(orPointsMat.opacity - 0.4) < 1e-6);

  assert.equal(swmLineMat.userData.lessonCascadeFactor, 1);
  assert.equal(swmPointsMat.userData.lessonCascadeFactor, 1);
  assert.ok(Math.abs(swmLineMat.opacity - 0.08) < 1e-6);
  assert.ok(Math.abs(swmPointsMat.opacity - 0.5) < 1e-6);

  assert.equal(markerMat.userData.lessonCascadeFactor, 1);
  assert.ok(Math.abs(markerMat.opacity - 0.4) < 1e-6);

  region.dispose();
  for (const obj of [tractLineL, tractLineR, orLineL, orPoints, swmLineL, lateSwmPoints, markerMesh]) {
    obj.geometry.dispose();
    obj.material.dispose();
  }
});

// ---------------------------------------------------------------------------
// Bug 2: Mid-transition axis override stays pinned while other axes finish easing
test('Bug 2: overrideSelectionFactors, overrideCutaway, and overrideTissueOpacity pin only their axis during eased display transitions', () => {
  let appliedCutaway = 0;
  let appliedTissue = 0.16;
  let appliedSelection = {};
  const mc = createMaterialController({
    applyCutaway: (val) => { appliedCutaway = val; },
    applyTissueOpacity: (val) => { appliedTissue = val; },
    applySelectionFactors: (factors) => { appliedSelection = factors; },
  });

  // Scenario A: overrideSelectionFactors mid-transition
  mc.initDisplayState({
    cutawayPosition: 0,
    tissueOpacity: 0.16,
    selectionFactors: { 'region.v1:L': 1 },
  });
  mc.beginDisplayTransition({
    toCutaway: 50,
    toTissueOpacity: 0.5,
    toMarkerOpacity: 1,
    toSelectionFactors: { 'region.v1:L': 1.65 },
    currentMarkerOpacity: 0,
    startTime: 0,
    durationMs: 550,
    reducedMotion: false,
  });

  mc.updateDisplayTransition(200);
  assert.ok(appliedCutaway > 0 && appliedCutaway < 50);
  assert.ok(appliedTissue > 0.16 && appliedTissue < 0.5);
  assert.ok(appliedSelection['region.v1:L'] > 1 && appliedSelection['region.v1:L'] < 1.65);

  mc.overrideSelectionFactors({ 'region.v1:L': 1.15 });
  assert.equal(appliedSelection['region.v1:L'], 1.15);

  mc.updateDisplayTransition(350);
  assert.equal(appliedSelection['region.v1:L'], 1.15);
  assert.ok(appliedCutaway > 20 && appliedCutaway < 50);
  assert.ok(appliedTissue > 0.25 && appliedTissue < 0.5);

  mc.updateDisplayTransition(600);
  assert.equal(mc.displayTransitioning, false);
  assert.equal(appliedSelection['region.v1:L'], 1.15);
  assert.equal(appliedCutaway, 50);
  assert.ok(Math.abs(appliedTissue - 0.5) < 1e-6);

  // Scenario B: overrideCutaway(80) and overrideTissueOpacity(0.8) mid-transition
  mc.initDisplayState({
    cutawayPosition: 0,
    tissueOpacity: 0.16,
    selectionFactors: { 'region.v1:L': 1 },
  });
  mc.beginDisplayTransition({
    toCutaway: 50,
    toTissueOpacity: 0.5,
    toMarkerOpacity: 1,
    toSelectionFactors: { 'region.v1:L': 1.65 },
    currentMarkerOpacity: 1,
    startTime: 0,
    durationMs: 550,
    reducedMotion: false,
  });

  mc.updateDisplayTransition(200);
  mc.overrideCutaway(80);
  mc.updateDisplayTransition(350);
  assert.equal(appliedCutaway, 80);
  assert.ok(appliedTissue > 0.25 && appliedTissue < 0.5);
  assert.ok(appliedSelection['region.v1:L'] > 1 && appliedSelection['region.v1:L'] < 1.65);

  mc.overrideTissueOpacity(0.8);
  mc.updateDisplayTransition(600);
  assert.equal(mc.displayTransitioning, false);
  assert.equal(appliedCutaway, 80);
  assert.equal(appliedTissue, 0.8);
  assert.ok(Math.abs(appliedSelection['region.v1:L'] - 1.65) < 1e-6);
});

// ---------------------------------------------------------------------------
// Bug 3: Prose highlight clear preserves picker highlight; overlapping marker sources compose
test('Bug 3: clearing prose inspection source preserves picker hemi highlight and overlapping marker highlights compose', () => {
  const syncMarkerMaterialOpacity = (mat) => {
    const base = mat.userData.markerBaseOpacity ?? mat.opacity;
    mat.userData.markerBaseOpacity ??= base;
    const insp = mat.userData.lessonInspectionFactor ?? 1;
    const casc = mat.userData.lessonCascadeFactor ?? 1;
    mat.opacity = Math.min(1, base * insp * casc);
  };
  const mc = createMaterialController({ syncMarkerMaterialOpacity });
  const region = makeBilateralRegionGroup(0.25);

  const catalog = {
    inspectableIds: ['region.v1'],
    inspectablesById: {
      'region.v1': {
        id: 'region.v1',
        entity: 'region.v1',
        renderer: { kind: 'region', id: 'v1' },
      },
    },
    entityIds: ['region.v1'],
    entitiesById: {
      'region.v1': {
        id: 'region.v1',
        type: 'region',
        renderer: { kind: 'region', id: 'v1' },
      },
    },
  };

  const scene = new THREE.Scene();
  scene.add(region.group);
  const camera = new THREE.PerspectiveCamera(45, 1, 1, 1000);
  const picker = createAnatomyPicker({
    domElement: makeFakeDomElement(),
    scene,
    camera,
    boundsCache: new WeakMap(),
    objectIsRendered: () => true,
    isSuspended: () => false,
    getInspectableObjects: () => [region.group],
    getInspectableGeometryIds: () => ['region.v1'],
    setInspectionSource: mc.setInspectionSource,
    clearInspectionSource: mc.clearInspectionSource,
    requestRender: () => {},
  });
  picker.configure(catalog);

  // Picker highlights left V1 at 3.2x
  picker.setHighlight('region.v1', { hemi: 'L' });
  assert.equal(region.matL.userData.lessonInspectionFactor, 3.2);
  assert.equal(region.matR.userData.lessonInspectionFactor, 1);
  assert.ok(Math.abs(region.matL.uniforms.uOpacity.value - 0.8) < 1e-6);
  assert.ok(Math.abs(region.matR.uniforms.uOpacity.value - 0.25) < 1e-6);

  // Prose hovers whole V1 at 2.4x -> L keeps max(3.2, 2.4) = 3.2, R rises to 2.4
  mc.setInspectionSource('prose', region.group, { factor: 2.4 });
  assert.equal(region.matL.userData.lessonInspectionFactor, 3.2);
  assert.equal(region.matR.userData.lessonInspectionFactor, 2.4);
  assert.ok(Math.abs(region.matL.uniforms.uOpacity.value - 0.8) < 1e-6);
  assert.ok(Math.abs(region.matR.uniforms.uOpacity.value - 0.6) < 1e-6);

  // Clearing prose MUST preserve picker's 3.2x on L while restoring R to 1
  mc.clearInspectionSource('prose');
  assert.equal(region.matL.userData.lessonInspectionFactor, 3.2);
  assert.equal(region.matR.userData.lessonInspectionFactor, 1);
  assert.ok(Math.abs(region.matL.uniforms.uOpacity.value - 0.8) < 1e-6);
  assert.ok(Math.abs(region.matR.uniforms.uOpacity.value - 0.25) < 1e-6);

  // Clearing picker restores both hemispheres to 1
  picker.setHighlight(null);
  assert.equal(region.matL.userData.lessonInspectionFactor, 1);
  assert.equal(region.matR.userData.lessonInspectionFactor, 1);
  assert.ok(Math.abs(region.matL.uniforms.uOpacity.value - 0.25) < 1e-6);
  assert.ok(Math.abs(region.matR.uniforms.uOpacity.value - 0.25) < 1e-6);

  // Overlapping labelHover + prose marker highlight
  const markerObj = new THREE.Group();
  const localRoot = new THREE.Group();
  localRoot.userData = { isMarkerLocalRoot: true };
  const markerMat = new THREE.MeshBasicMaterial({ color: 0x336699, opacity: 0.4, transparent: true });
  const markerMesh = new THREE.Mesh(new THREE.BufferGeometry(), markerMat);
  localRoot.add(markerMesh);
  markerObj.add(localRoot);

  const sulcusObj = new THREE.Group();
  sulcusObj.userData = { markerKind: 'sulcus' };
  const sulcusMat = new THREE.LineBasicMaterial({ color: 0x224466, opacity: 0.5, transparent: true });
  const sulcusLine = new THREE.LineSegments(new THREE.BufferGeometry(), sulcusMat);
  sulcusObj.add(sulcusLine);

  mc.setMarkerHighlightSource('labelHover', markerObj, true);
  mc.setMarkerHighlightSource('prose', markerObj, true);
  mc.setMarkerHighlightSource('labelHover', sulcusObj, true);
  mc.setMarkerHighlightSource('prose', sulcusObj, true);
  assert.equal(markerMat.userData.lessonInspectionFactor, 1.65);
  assert.ok(Math.abs(localRoot.scale.x - 1.18) < 1e-6);
  assert.equal(sulcusMat.color.getHex(), 0xfff3c4);

  // Clearing prose keeps both markers highlighted because labelHover is still active
  mc.clearMarkerHighlightSource('prose');
  assert.equal(markerMat.userData.lessonInspectionFactor, 1.65);
  assert.ok(Math.abs(localRoot.scale.x - 1.18) < 1e-6);
  assert.equal(sulcusMat.userData.lessonInspectionFactor, 1.65);
  assert.equal(sulcusMat.color.getHex(), 0xfff3c4);

  // Clearing labelHover restores both markers
  mc.clearMarkerHighlightSource('labelHover');
  assert.equal(markerMat.userData.lessonInspectionFactor, 1);
  assert.equal(localRoot.scale.x, 1);
  assert.equal(sulcusMat.userData.lessonInspectionFactor, 1);
  assert.equal(sulcusMat.color.getHex(), 0x224466);

  region.dispose();
  markerMesh.geometry.dispose();
  markerMat.dispose();
  sulcusLine.geometry.dispose();
  sulcusMat.dispose();
});

// ---------------------------------------------------------------------------
// Bug 4: Atomic tract retry, tract_activity.json res.ok, & staged prepare rollback
test('Bug 4a: tract_activity.json HTTP 500 rejects cleanly and leaves entry.group empty', async (t) => {
  const { tractMeta, tractManifest, binary, fibreEndpoints } = buildTractTestFixtures();
  const warnings = [];
  installGlobalPropertyMock(t, console, 'warn', (...args) => { warnings.push(args); });
  installGlobalPropertyMock(t, globalThis, 'fetch', async (url) => {
    const u = String(url);
    if (u.endsWith('tracts_metadata.json')) return { ok: true, status: 200, json: async () => tractMeta };
    if (u.endsWith('tracts.json')) return { ok: true, status: 200, json: async () => tractManifest };
    if (u.endsWith('tracts.bin')) return { ok: true, status: 200, arrayBuffer: async () => binary.slice(0) };
    if (u.endsWith('tract_activity.json')) return { ok: false, status: 500, json: async () => ({}) };
    if (u.endsWith('fibre_endpoints.json')) return { ok: true, status: 200, json: async () => fibreEndpoints };
    throw new Error(`unexpected fetch: ${u}`);
  });

  const tractGroup = new THREE.Group();
  const tractsById = {};
  const tractHemi = {};
  let initCalled = false;
  let readyResolve;
  const metaReady = new Promise((resolve) => { readyResolve = resolve; });

  const loader = makeAssetLoaderForTractTests({
    tractsById,
    tractHemi,
    tractGroup,
    spriteTexture: null,
    initTractImpulses: () => { initCalled = true; },
    markViewerReady: () => readyResolve(),
  });

  loader.loadTractMetadata();
  await metaReady;
  await loader.loadTracts();

  assert.equal(initCalled, false);
  assert.equal(loader.tractActivityMeta, null);
  assert.equal(tractsById.ilf.group.children.length, 0);
  assert.ok(
    warnings.some((args) => String(args[1]?.message ?? args[1]).includes('tract activity request failed (500)')),
    'expected tract_activity.json 500 failure warning',
  );
});

test('Bug 4b: failed initTractImpulses rolls back and disposes resources so retry produces exactly 6 children (never 12)', async (t) => {
  const { tractMeta, tractManifest, binary, tractActivity, fibreEndpoints } = buildTractTestFixtures();
  const warnings = [];
  installGlobalPropertyMock(t, console, 'warn', (...args) => { warnings.push(args); });
  installGlobalPropertyMock(t, globalThis, 'fetch', async (url) => {
    const u = String(url);
    if (u.endsWith('tracts_metadata.json')) return { ok: true, status: 200, json: async () => tractMeta };
    if (u.endsWith('tracts.json')) return { ok: true, status: 200, json: async () => tractManifest };
    if (u.endsWith('tracts.bin')) return { ok: true, status: 200, arrayBuffer: async () => binary.slice(0) };
    if (u.endsWith('tract_activity.json')) return { ok: true, status: 200, json: async () => tractActivity };
    if (u.endsWith('fibre_endpoints.json')) return { ok: true, status: 200, json: async () => fibreEndpoints };
    throw new Error(`unexpected fetch: ${u}`);
  });

  let spriteDisposeCount = 0;
  const sharedSpriteTexture = {
    isTexture: true,
    dispose() { spriteDisposeCount++; },
  };

  const tractGroup = new THREE.Group();
  const tractsById = {};
  const tractHemi = {};
  const attempt1GeoDisposals = new Map();
  const attempt1MatDisposals = new Map();
  let attempt = 0;
  let readyResolve;
  const metaReady = new Promise((resolve) => { readyResolve = resolve; });

  const loader = makeAssetLoaderForTractTests({
    tractsById,
    tractHemi,
    tractGroup,
    spriteTexture: sharedSpriteTexture,
    initTractImpulses: () => {
      attempt++;
      if (attempt === 1) {
        assert.equal(tractsById.ilf.group.children.length, 6);
        for (const child of tractsById.ilf.group.children) {
          if (child.geometry && !attempt1GeoDisposals.has(child.geometry)) {
            attempt1GeoDisposals.set(child.geometry, 0);
            const orig = child.geometry.dispose.bind(child.geometry);
            child.geometry.dispose = () => {
              attempt1GeoDisposals.set(child.geometry, attempt1GeoDisposals.get(child.geometry) + 1);
              orig();
            };
          }
          if (child.material && !attempt1MatDisposals.has(child.material)) {
            attempt1MatDisposals.set(child.material, 0);
            const orig = child.material.dispose.bind(child.material);
            child.material.dispose = () => {
              attempt1MatDisposals.set(child.material, attempt1MatDisposals.get(child.material) + 1);
              orig();
            };
          }
        }
        throw new Error('simulated initTractImpulses failure');
      }
    },
    markViewerReady: () => readyResolve(),
  });

  loader.loadTractMetadata();
  await metaReady;

  // Attempt 1 fails inside initTractImpulses -> full atomic rollback
  await loader.loadTracts();
  assert.equal(attempt, 1);
  assert.equal(tractsById.ilf.group.children.length, 0);
  assert.deepEqual(tractsById.ilf.lines, {});
  assert.deepEqual(tractsById.ilf.contextLines, {});
  assert.deepEqual(tractsById.ilf.caps, {});
  assert.equal(loader.tractActivityMeta, null);
  assert.ok(attempt1GeoDisposals.size > 0);
  assert.ok(attempt1MatDisposals.size > 0);
  for (const count of attempt1GeoDisposals.values()) assert.equal(count, 1);
  for (const count of attempt1MatDisposals.values()) assert.equal(count, 1);
  assert.equal(spriteDisposeCount, 0);
  assert.ok(warnings.some((args) => String(args[1]?.message ?? args[1]).includes('simulated initTractImpulses failure')));

  // Attempt 2 succeeds -> exact 6 children (L/R lines, contextLines, caps), never 12
  await loader.loadTracts();
  assert.equal(attempt, 2);
  assert.equal(tractsById.ilf.group.children.length, 6);
  assert.ok(tractsById.ilf.lines.L && tractsById.ilf.lines.R);
  assert.ok(tractsById.ilf.contextLines.L && tractsById.ilf.contextLines.R);
  assert.ok(tractsById.ilf.caps.L && tractsById.ilf.caps.R);
  assert.equal(spriteDisposeCount, 0);

  for (const child of [...tractsById.ilf.group.children]) {
    child.geometry?.dispose?.();
    child.material?.dispose?.();
  }
});

test('Bug 4c: prepareTractLayerObjects failing on malformed 2nd tract leaves 1st tract group empty and disposes staged resources without disposing shared spriteTexture', (t) => {
  let geoDisposals = 0;
  let matDisposals = 0;
  const origGeoDispose = THREE.BufferGeometry.prototype.dispose;
  const origMatDispose = THREE.Material.prototype.dispose;
  installGlobalPropertyMock(t, THREE.BufferGeometry.prototype, 'dispose', function wrappedGeoDispose() {
    geoDisposals++;
    return origGeoDispose.call(this);
  });
  installGlobalPropertyMock(t, THREE.Material.prototype, 'dispose', function wrappedMatDispose() {
    matDisposals++;
    return origMatDispose.call(this);
  });

  let spriteDisposeCount = 0;
  const sharedSpriteTexture = {
    isTexture: true,
    dispose() { spriteDisposeCount++; },
  };
  const group1 = new THREE.Group();
  const group2 = new THREE.Group();
  const tractsById = {
    ilf: { group: group1 },
    slf1: { group: group2 },
  };
  const validHemi = {
    count: 1,
    np: 2,
    coords: new Float32Array([-30, -80, 0, -35, -40, -10]),
  };

  // Pre-validation failure (malformed coords on 2nd tract)
  assert.throws(() => {
    prepareTractLayerObjects({
      tracts: [
        { id: 'ilf', color: '#ff8844', L: validHemi, R: validHemi },
        { id: 'slf1', color: '#44aaff', L: { count: 1, np: 2, coords: null }, R: validHemi },
      ],
      activity: { tracts: [{ id: 'ilf' }, { id: 'slf1' }] },
      tractsById,
      tractHemi: { ilf: { L: true, R: true }, slf1: { L: true, R: true } },
      hemiState: { L: true, R: true },
      spriteTexture: sharedSpriteTexture,
      renderOrder: { TRACT_LINES: 4, ENDPOINT_CAPS: 6 },
    });
  }, /malformed/);
  assert.equal(group1.children.length, 0);
  assert.equal(spriteDisposeCount, 0);

  // Mid-staging failure after 1st tract's 6 geometries & materials are staged
  const failingSecondTract = {
    id: 'slf1',
    get color() { throw new Error('malformed 2nd tract color'); },
    L: validHemi,
    R: validHemi,
  };
  assert.throws(() => {
    prepareTractLayerObjects({
      tracts: [
        { id: 'ilf', color: '#ff8844', L: validHemi, R: validHemi },
        failingSecondTract,
      ],
      activity: { tracts: [{ id: 'ilf' }, { id: 'slf1' }] },
      tractsById,
      tractHemi: { ilf: { L: true, R: true }, slf1: { L: true, R: true } },
      hemiState: { L: true, R: true },
      spriteTexture: sharedSpriteTexture,
      renderOrder: { TRACT_LINES: 4, ENDPOINT_CAPS: 6 },
    });
  }, /malformed 2nd tract color/);

  assert.equal(group1.children.length, 0);
  assert.equal(group2.children.length, 0);
  assert.equal(geoDisposals, 6);
  assert.equal(matDisposals, 6);
  assert.equal(spriteDisposeCount, 0);
});

// ---------------------------------------------------------------------------
// Bug 5: Empty [0, 0] drawRange excludes visible SLF1 LineSegments from rendered label roots
test('Bug 5: [0,0] drawRange excludes visible LineSegments from hasDrawableGeometry, objectIsRendered, and getLabelOwnerObjects', () => {
  const scene = new THREE.Scene();
  const slf1Group = new THREE.Group();
  scene.add(slf1Group);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([
    -20, -40, 40,
    -20, -20, 45,
    -20, 0, 50,
    -20, 20, 52,
  ]), 3));
  geo.setIndex([0, 1, 1, 2, 2, 3]);
  geo.setDrawRange(0, 0);

  const mat = new THREE.LineBasicMaterial({ opacity: 0.5, transparent: true });
  const lines = new THREE.LineSegments(geo, mat);
  lines.visible = true;
  lines.userData = { tractId: 'slf1', hemi: 'L' };
  slf1Group.add(lines);

  const catalog = {
    inspectablesById: {},
    entitiesById: {
      'tract.slf1': {
        id: 'tract.slf1',
        type: 'tract',
        renderer: { kind: 'tract', id: 'slf1' },
      },
    },
  };
  const registry = createVisibilityRegistry({
    scene,
    tractsById: { slf1: { group: slf1Group, lines: { L: lines, R: null } } },
    hemiState: { L: true, R: true },
  });

  // Empty draw range [0, 0]
  assert.equal(hasDrawableGeometry(lines), false);
  assert.equal(objectIsRendered(lines, { root: scene }), false);
  assert.equal(registry.objectIsRendered(lines), false);
  assert.deepEqual(registry.getLabelOwnerObjects({ owner: 'tract.slf1', hemi: 'L' }, catalog), []);

  // Populated draw range [0, 6]
  geo.setDrawRange(0, 6);
  assert.equal(hasDrawableGeometry(lines), true);
  assert.equal(objectIsRendered(lines, { root: scene }), true);
  assert.equal(registry.objectIsRendered(lines), true);
  assert.deepEqual(registry.getLabelOwnerObjects({ owner: 'tract.slf1', hemi: 'L' }, catalog), [lines]);

  geo.dispose();
  mat.dispose();
});

// ---------------------------------------------------------------------------
// Bonus 6: Stationary cascade RAF tick predicate
test('Bonus 6: isCascadeAdvancing returns false when stationary and true only when actively advancing', () => {
  const cascade = { cycleMs: 4000, stages: [{ atMs: 50 }] };

  assert.equal(isCascadeAdvancing({ activeCascade: null }), false);
  assert.equal(isCascadeAdvancing({ activeCascade: cascade, cascadePaused: true }), false);
  assert.equal(isCascadeAdvancing({ activeCascade: cascade, cascadeStageOverride: 0 }), false);
  assert.equal(isCascadeAdvancing({ activeCascade: cascade, reducedMotion: true }), false);
  assert.equal(isCascadeAdvancing({ activeCascade: cascade, cascadeUiMode: 'once', cascadeOnceCompleted: true }), false);

  assert.equal(isCascadeAdvancing({
    activeCascade: cascade,
    cascadePaused: false,
    cascadeStageOverride: null,
    reducedMotion: false,
    cascadeUiMode: 'auto',
    cascadeOnceCompleted: false,
  }), true);
  assert.equal(isCascadeAdvancing({
    activeCascade: cascade,
    cascadePaused: false,
    cascadeStageOverride: null,
    reducedMotion: false,
    cascadeUiMode: 'once',
    cascadeOnceCompleted: false,
  }), true);
});

// ---------------------------------------------------------------------------
// F1 closure: evicted region meshes and cleared markers are not retained
test('F1 closure: evicted region meshes and cleared markers receive zero writes on subsequent resets', () => {
  const syncMarkerMaterialOpacity = (mat) => {
    const base = mat.userData.markerBaseOpacity ?? mat.opacity;
    mat.userData.markerBaseOpacity ??= base;
    const insp = mat.userData.lessonInspectionFactor ?? 1;
    const casc = mat.userData.lessonCascadeFactor ?? 1;
    mat.opacity = Math.min(1, base * insp * casc);
  };
  const mc = createMaterialController({ syncMarkerMaterialOpacity });
  const group = new THREE.Group();
  const evictedWrites = [];

  for (let i = 0; i < 16; i++) {
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), makeRegionMaterial('#38e8d6', 0.25));
    mesh.userData = { hemi: 'L' };
    group.add(mesh);
    mc.setHemiFactors(group, 'selection', i % 2 === 0 ? { L: 1, R: 1 } : { L: 0.3, R: 1.6 });
    mc.setHemiFactors(group, 'cascade', { L: 1.56, R: 1 });
    mc.setInspectionSource('picker', group, { hemiFactors: { L: 3.2, R: 1 } });

    group.remove(mesh);
    mesh.geometry.dispose();
    mesh.material.dispose();

    const tracker = { writes: 0 };
    const origOpacity = mesh.material.uniforms.uOpacity.value;
    let storedOpacity = origOpacity;
    Object.defineProperty(mesh.material.uniforms.uOpacity, 'value', {
      configurable: true,
      get: () => storedOpacity,
      set: (val) => { tracker.writes++; storedOpacity = val; },
    });
    for (const key of ['lessonSelectionFactor', 'lessonCascadeFactor', 'lessonInspectionFactor']) {
      let stored = mesh.material.userData[key];
      Object.defineProperty(mesh.material.userData, key, {
        configurable: true,
        get: () => stored,
        set: (val) => { tracker.writes++; stored = val; },
      });
    }
    evictedWrites.push(tracker);
  }

  // Subsequent updates/resets must touch only live owner descendants, never evicted meshes.
  mc.setHemiFactors(group, 'selection', { L: 0.4, R: 1.4 });
  mc.resetAxis('selection');
  mc.resetAxis('cascade');
  mc.resetAxis('inspection');
  for (const tracker of evictedWrites) {
    assert.equal(tracker.writes, 0);
  }

  // Replacement mesh receives active factors cleanly via reapplyAll.
  const replacement = new THREE.Mesh(new THREE.BufferGeometry(), makeRegionMaterial('#38e8d6', 0.25));
  replacement.userData = { hemi: 'L' };
  group.add(replacement);
  mc.setHemiFactors(group, 'selection', { L: 0.4, R: 1.4 });
  mc.setInspectionSource('picker', group, { hemiFactors: { L: 3.2, R: 1 } });
  const freshChild = new THREE.Mesh(new THREE.BufferGeometry(), makeRegionMaterial('#38e8d6', 0.25));
  freshChild.userData = { hemi: 'L' };
  group.add(freshChild);
  mc.reapplyAll(group);
  assert.equal(freshChild.material.userData.lessonSelectionFactor, 0.4);
  assert.equal(freshChild.material.userData.lessonInspectionFactor, 3.2);
  assert.ok(Math.abs(freshChild.material.uniforms.uOpacity.value - Math.min(1, 0.25 * 0.4 * 3.2)) < 1e-6);

  // Transient markers cleared by source or neutral cascade factor receive zero writes on resetAxis.
  const marker = new THREE.Group();
  const markerMat = new THREE.MeshBasicMaterial({ opacity: 0.4, transparent: true });
  const markerMesh = new THREE.Mesh(new THREE.BufferGeometry(), markerMat);
  marker.add(markerMesh);
  mc.setMarkerHighlightSource('prose', marker, true);
  mc.setMarkerHighlightSource('labelHover', marker, true);
  mc.clearMarkerHighlightSource('prose');
  mc.clearMarkerHighlightSource('labelHover');
  mc.setMarkerCascadeFactor(marker, 1.56);
  mc.setMarkerCascadeFactor(marker, 1);

  let markerWrites = 0;
  let storedMarkerOpacity = markerMat.opacity;
  Object.defineProperty(markerMat, 'opacity', {
    configurable: true,
    get: () => storedMarkerOpacity,
    set: (val) => { markerWrites++; storedMarkerOpacity = val; },
  });
  mc.resetAxis('inspection');
  mc.resetAxis('cascade');
  assert.equal(markerWrites, 0);

  for (const obj of [replacement, freshChild, markerMesh]) {
    obj.geometry.dispose();
    obj.material.dispose();
  }
});

test('FU-023: visualOverlays.rebuildLessonMarkers evicts replaced active markers from materialController without cascade reset', () => {
  const markerGroup = new THREE.Group();
  const visualOverlayGroup = new THREE.Group();
  const clipPlane = new THREE.Plane(new THREE.Vector3(-1, 0, 0), 80);
  const hemiClipPlane = new THREE.Plane(new THREE.Vector3(1, 0, 0), 1000);
  const spriteTexture = new THREE.Texture();
  let markers = [];
  let overlays = null;
  const mc = createMaterialController({
    syncMarkerMaterialOpacity: (mat) => overlays?.syncMarkerMaterialOpacity(mat),
  });
  overlays = createVisualOverlays({
    markerGroup,
    visualOverlayGroup,
    clipPlane,
    hemiClipPlane,
    spriteTexture,
    renderOrder: { REGION: 2, ANTERIOR: 3, ACTIVITY_POINTS: 4 },
    maxRegionPatches: 4,
    makeRegionMaterial,
    hemiState: { L: true, R: true },
    regionsById: {},
    tractsById: {},
    tractHemi: {},
    lessonAllows: () => true,
    getLessonCatalog: () => null,
    getLessonAnnotations: () => ({ markers }),
    getBrainSurfaceGraph: () => null,
    getBrainVertexNormals: () => null,
    getFibres: () => null,
    getFibreFilterInputKey: () => '',
    getTractFilterMasksByGroup: () => ({}),
    onMarkerDisposed: (markerObj) => mc.evictMarker(markerObj),
  });

  markers = [{ id: 'm1', kind: 'landmark', label: 'M1', mni: [0, 0, 0], radiusMm: 4 }];
  overlays.rebuildLessonMarkers(markers);
  const oldMarker = overlays.markerObjectsById.m1;
  assert.ok(oldMarker);
  mc.setMarkerCascadeFactor(oldMarker, 1.56);
  mc.setMarkerHighlightSource('prose', oldMarker, true);
  mc.setMarkerHighlightSource('labelHover', oldMarker, true);

  // Rebuild markers while keeping the active cascade unchanged (no resetAxis('cascade') first).
  markers = [{ id: 'm1', kind: 'landmark', label: 'M1 updated', mni: [2, 0, 0], radiusMm: 5 }];
  overlays.rebuildLessonMarkers(markers);
  const newMarker = overlays.markerObjectsById.m1;
  assert.ok(newMarker);
  assert.notEqual(newMarker, oldMarker);

  // Trap all descendant material writes on the disposed marker.
  const oldWriteTracker = { writes: 0 };
  oldMarker.traverse((node) => {
    const mats = Array.isArray(node.material) ? node.material : [node.material];
    for (const mat of mats.filter(Boolean)) {
      if (mat.uniforms?.uOpacity) {
        let stored = mat.uniforms.uOpacity.value;
        Object.defineProperty(mat.uniforms.uOpacity, 'value', {
          configurable: true,
          get: () => stored,
          set: (val) => { oldWriteTracker.writes++; stored = val; },
        });
      }
      let storedOpacity = mat.opacity;
      Object.defineProperty(mat, 'opacity', {
        configurable: true,
        get: () => storedOpacity,
        set: (val) => { oldWriteTracker.writes++; storedOpacity = val; },
      });
      for (const key of ['lessonCascadeFactor', 'lessonInspectionFactor']) {
        let stored = mat.userData?.[key];
        Object.defineProperty(mat.userData, key, {
          configurable: true,
          get: () => stored,
          set: (val) => { oldWriteTracker.writes++; stored = val; },
        });
      }
    }
  });

  // Clearing highlights and resetting axes must perform zero writes on the evicted marker.
  mc.resetAxis('cascade');
  mc.clearMarkerHighlightSource('prose');
  mc.clearMarkerHighlightSource('labelHover');
  mc.resetAxis('inspection');
  assert.equal(oldWriteTracker.writes, 0);

  // Replacement marker receives fresh cascade/highlight factors and resets cleanly.
  mc.setMarkerCascadeFactor(newMarker, 1.56);
  mc.setMarkerHighlightSource('prose', newMarker, true);
  let newCascadeFactor = null;
  let newInspFactor = null;
  newMarker.traverse((node) => {
    const mats = Array.isArray(node.material) ? node.material : [node.material];
    for (const mat of mats.filter(Boolean)) {
      newCascadeFactor = mat.userData.lessonCascadeFactor;
      newInspFactor = mat.userData.lessonInspectionFactor;
    }
  });
  assert.equal(newCascadeFactor, 1.56);
  assert.equal(newInspFactor, 1.65);

  mc.resetAxis('cascade');
  mc.resetAxis('inspection');
  newMarker.traverse((node) => {
    const mats = Array.isArray(node.material) ? node.material : [node.material];
    for (const mat of mats.filter(Boolean)) {
      assert.equal(mat.userData.lessonCascadeFactor, 1);
      assert.equal(mat.userData.lessonInspectionFactor, 1);
    }
  });

  // Reapplying active prose and labelHover highlights restores inspection factor 1.65 after rebuild.
  let boundOverlays = null;
  const bindings = createLessonMaterialBindings({
    materialController: mc,
    visibilityRegistry: { resolveEntityObjects: () => [] },
    picker: { catalog: null, hoveredId: null, hoveredHemi: null, setHighlight() {} },
    labels: { refreshHighlights() {} },
    getMarkerObjectsById: () => boundOverlays?.markerObjectsById ?? {},
  });
  boundOverlays = createVisualOverlays({
    markerGroup,
    visualOverlayGroup,
    clipPlane,
    hemiClipPlane,
    spriteTexture,
    renderOrder: { REGION: 2, ANTERIOR: 3, ACTIVITY_POINTS: 4 },
    maxRegionPatches: 4,
    makeRegionMaterial,
    hemiState: { L: true, R: true },
    regionsById: {},
    tractsById: {},
    tractHemi: {},
    lessonAllows: () => true,
    getLessonCatalog: () => null,
    getLessonAnnotations: () => ({ markers }),
    getBrainSurfaceGraph: () => null,
    getBrainVertexNormals: () => null,
    getFibres: () => null,
    getFibreFilterInputKey: () => '',
    getTractFilterMasksByGroup: () => ({}),
    onMarkerDisposed: (markerObj) => mc.evictMarker(markerObj),
    onMarkersRebuilt: () => bindings.reapplyMarkerHighlights(),
  });
  boundOverlays.rebuildLessonMarkers(markers);
  const preRebuildMarker = boundOverlays.markerObjectsById.m1;
  bindings.setProseHighlight('m1', 'Marker 1');
  bindings.onLabelHover({ id: 'lbl-m1', markerId: 'm1', owner: 'marker' });
  boundOverlays.rebuildLessonMarkers([{ id: 'm1', kind: 'landmark', label: 'M1 v3', mni: [4, 0, 0], radiusMm: 5 }]);
  const postRebuildMarker = boundOverlays.markerObjectsById.m1;
  assert.notEqual(postRebuildMarker, preRebuildMarker);
  postRebuildMarker.traverse((node) => {
    const mats = Array.isArray(node.material) ? node.material : [node.material];
    for (const mat of mats.filter(Boolean)) {
      assert.equal(mat.userData.lessonInspectionFactor, 1.65);
    }
  });
  // Clearing prose keeps labelHover active on the rebuilt marker, then clearing labelHover restores 1.
  bindings.setProseHighlight(null);
  postRebuildMarker.traverse((node) => {
    const mats = Array.isArray(node.material) ? node.material : [node.material];
    for (const mat of mats.filter(Boolean)) {
      assert.equal(mat.userData.lessonInspectionFactor, 1.65);
    }
  });
  bindings.cancelLabelHover();
  postRebuildMarker.traverse((node) => {
    const mats = Array.isArray(node.material) ? node.material : [node.material];
    for (const mat of mats.filter(Boolean)) {
      assert.equal(mat.userData.lessonInspectionFactor, 1);
    }
  });

  boundOverlays.clearMarkerGroup();
  spriteTexture.dispose();
});

// ---------------------------------------------------------------------------
// F2 + P2-1 + B3c + E10 closure: ancestor/descendant, mixed OR non-hemi, hemi+hemi, landmark switch
test('F2/P2-1 closure: ancestor/descendant and mixed OR inspection sources compose accurately in both clear orders', () => {
  const mc = createMaterialController();

  // Ancestor prose + descendant landmark picker in both clear orders
  const parent = new THREE.Group();
  const landmark = new THREE.Mesh(
    new THREE.BufferGeometry(),
    new THREE.MeshBasicMaterial({ color: 0x345678, opacity: 0.25, transparent: true }),
  );
  landmark.material.userData.inspectionBaseColor = 0x345678;
  const landmarkB = new THREE.Mesh(
    new THREE.BufferGeometry(),
    new THREE.MeshBasicMaterial({ color: 0x112233, opacity: 0.25, transparent: true }),
  );
  landmarkB.material.userData.inspectionBaseColor = 0x112233;
  parent.add(landmark);

  const catalog = {
    inspectablesById: {
      lmA: { id: 'lmA', renderer: { kind: 'landmark', id: 'lmA' } },
      lmB: { id: 'lmB', renderer: { kind: 'landmark', id: 'lmB' } },
    },
    entitiesById: {},
  };
  const picker = createAnatomyPicker({
    domElement: makeFakeDomElement(),
    scene: new THREE.Scene(),
    camera: new THREE.PerspectiveCamera(),
    boundsCache: new WeakMap(),
    objectIsRendered: () => true,
    isSuspended: () => false,
    getInspectableObjects: (target) => [target.renderer.id === 'lmA' ? landmark : landmarkB],
    getInspectableGeometryIds: () => ['lmA', 'lmB'],
    setInspectionSource: mc.setInspectionSource,
    clearInspectionSource: mc.clearInspectionSource,
    requestRender: () => {},
  });
  picker.configure(catalog);

  // Order 1: clear prose first -> picker stays 0.8 + teal
  picker.setHighlight('lmA');
  mc.setInspectionSource('prose', parent, { factor: 2.4 });
  assert.ok(Math.abs(landmark.material.opacity - 0.8) < 1e-6);
  assert.equal(landmark.material.color.getHex(), 0x43dccb);
  mc.clearInspectionSource('prose');
  assert.ok(Math.abs(landmark.material.opacity - 0.8) < 1e-6);
  assert.equal(landmark.material.color.getHex(), 0x43dccb);
  picker.setHighlight(null);
  assert.ok(Math.abs(landmark.material.opacity - 0.25) < 1e-6);
  assert.equal(landmark.material.color.getHex(), 0x345678);

  // Order 2: clear picker first -> prose parent stays 0.6 + base color
  picker.setHighlight('lmA');
  mc.setInspectionSource('prose', parent, { factor: 2.4 });
  picker.setHighlight(null);
  assert.ok(Math.abs(landmark.material.opacity - 0.6) < 1e-6);
  assert.equal(landmark.material.color.getHex(), 0x345678);
  mc.clearInspectionSource('prose');
  assert.ok(Math.abs(landmark.material.opacity - 0.25) < 1e-6);

  // E10: switching directly from landmark A to B restores A's base color and tints B teal
  picker.setHighlight('lmA');
  assert.equal(landmark.material.color.getHex(), 0x43dccb);
  picker.setHighlight('lmB');
  assert.equal(landmark.material.color.getHex(), 0x345678);
  assert.equal(landmarkB.material.color.getHex(), 0x43dccb);
  picker.setHighlight(null);
  assert.equal(landmarkB.material.color.getHex(), 0x112233);

  // Mixed OR group (hemi L/R lines + non-hemi opticRadiationPoints)
  const orGroup = new THREE.Group();
  const lineL = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ opacity: 0.2, transparent: true }));
  lineL.userData = { hemi: 'L' };
  const lineR = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ opacity: 0.2, transparent: true }));
  lineR.userData = { hemi: 'R' };
  const pts = new THREE.Points(new THREE.BufferGeometry(), new THREE.PointsMaterial({ opacity: 0.2, transparent: true }));
  orGroup.add(lineL, lineR, pts);

  // prose whole 2.4 + picker hemi L 3.2 -> clear prose -> pts = 1, L = 3.2, R = 1
  mc.setInspectionSource('prose', orGroup, { factor: 2.4 });
  mc.setInspectionSource('picker', orGroup, { hemiFactors: { L: 3.2, R: 1 } });
  mc.clearInspectionSource('prose');
  assert.equal(pts.material.userData.lessonInspectionFactor, 1);
  assert.equal(lineL.material.userData.lessonInspectionFactor, 3.2);
  assert.equal(lineR.material.userData.lessonInspectionFactor, 1);
  mc.clearInspectionSource('picker');

  // picker whole 3.2 + prose hemi L 2.4 -> clear picker -> pts = 1, L = 2.4, R = 1
  mc.setInspectionSource('picker', orGroup, { factor: 3.2 });
  mc.setInspectionSource('prose', orGroup, { hemiFactors: { L: 2.4, R: 1 } });
  mc.clearInspectionSource('picker');
  assert.equal(pts.material.userData.lessonInspectionFactor, 1);
  assert.equal(lineL.material.userData.lessonInspectionFactor, 2.4);
  assert.equal(lineR.material.userData.lessonInspectionFactor, 1);
  mc.clearInspectionSource('prose');

  // B3c: hemi+hemi max composition
  mc.setInspectionSource('picker', orGroup, { hemiFactors: { L: 3.2, R: 1 } });
  mc.setInspectionSource('prose', orGroup, { hemiFactors: { L: 1, R: 2.4 } });
  assert.equal(lineL.material.userData.lessonInspectionFactor, 3.2);
  assert.equal(lineR.material.userData.lessonInspectionFactor, 2.4);
  assert.equal(pts.material.userData.lessonInspectionFactor, 1);
  mc.clearInspectionSource('picker');
  assert.equal(lineL.material.userData.lessonInspectionFactor, 1);
  assert.equal(lineR.material.userData.lessonInspectionFactor, 2.4);
  mc.clearInspectionSource('prose');
  assert.equal(lineR.material.userData.lessonInspectionFactor, 1);

  for (const obj of [landmark, landmarkB, lineL, lineR, pts]) {
    obj.geometry.dispose();
    obj.material.dispose();
  }
});

// ---------------------------------------------------------------------------
// P2-2 + F2 closure: createLessonMaterialBindings guards adapter wiring (B1d/B1e/B2d/B3d/B6e)
test('P2-2/F2 closure: createLessonMaterialBindings enforces cascade reset, transition override, prose source isolation, hover cancel, and RAF gating', () => {
  const regionV1 = makeBilateralRegionGroup(0.25);
  const regionLgn = makeBilateralRegionGroup(0.25);
  let appliedSelection = {};
  let appliedCutaway = 0;
  let appliedTissue = 0.16;
  const mc = createMaterialController({
    applyCutaway: (v) => { appliedCutaway = v; },
    applyTissueOpacity: (v) => { appliedTissue = v; },
    applySelectionFactors: (f) => { appliedSelection = f; },
  });

  const catalog1 = {
    inspectableIds: ['region.v1', 'region.lgn'],
    inspectablesById: {
      'region.v1': { id: 'region.v1', entity: 'region.v1', renderer: { kind: 'region', id: 'v1' } },
      'region.lgn': { id: 'region.lgn', entity: 'region.lgn', renderer: { kind: 'region', id: 'lgn' } },
    },
    entitiesById: {
      'region.v1': { id: 'region.v1', type: 'region', renderer: { kind: 'region', id: 'v1' } },
      'region.lgn': { id: 'region.lgn', type: 'region', renderer: { kind: 'region', id: 'lgn' } },
    },
  };
  const catalog2 = {
    inspectableIds: ['region.v1'],
    inspectablesById: {
      'region.v1': { id: 'region.v1', entity: 'region.v1', renderer: { kind: 'region', id: 'v1' } },
    },
    entitiesById: {
      'region.v1': { id: 'region.v1', type: 'region', renderer: { kind: 'region', id: 'v1' } },
    },
  };
  let activeCatalog = catalog1;
  const visibilityRegistry = createVisibilityRegistry({
    scene: new THREE.Scene(),
    regionsById: { v1: regionV1.group, lgn: regionLgn.group },
    hemiState: { L: true, R: true },
  });
  const picker = createAnatomyPicker({
    domElement: makeFakeDomElement(),
    scene: new THREE.Scene(),
    camera: new THREE.PerspectiveCamera(),
    boundsCache: new WeakMap(),
    objectIsRendered: () => true,
    isSuspended: () => false,
    getInspectableObjects: (target) => visibilityRegistry.getInspectableObjects(target, activeCatalog),
    getInspectableGeometryIds: () => activeCatalog.inspectableIds,
    setInspectionSource: mc.setInspectionSource,
    clearInspectionSource: mc.clearInspectionSource,
    requestRender: () => {},
  });
  picker.configure(activeCatalog);

  let refreshCount = 0;
  const bindings = createLessonMaterialBindings({
    materialController: mc,
    visibilityRegistry,
    picker,
    labels: {
      setSelection() {},
      bumpGeometryRevision() {},
      refreshHighlights() { refreshCount++; },
    },
    getCatalog: () => activeCatalog,
  });

  // B1e: clearCascadeMaterialFactors resets boosted cascade factor back to base
  mc.setHemiFactors(regionV1.group, 'cascade', { L: 1.56, R: 1 });
  assert.equal(regionV1.matL.userData.lessonCascadeFactor, 1.56);
  bindings.clearCascadeMaterialFactors();
  assert.equal(regionV1.matL.userData.lessonCascadeFactor, 1);
  assert.ok(Math.abs(regionV1.matL.uniforms.uOpacity.value - 0.25) < 1e-6);

  // B2d: setSelectionTiers mid-transition pins selection via overrideSelectionFactors
  mc.initDisplayState({ cutawayPosition: 0, tissueOpacity: 0.16, selectionFactors: { 'region.v1:L': 1 } });
  mc.beginDisplayTransition({
    toCutaway: 50,
    toTissueOpacity: 0.5,
    toSelectionFactors: { 'region.v1:L': 1.65 },
    startTime: 0,
    durationMs: 500,
    reducedMotion: false,
  });
  mc.updateDisplayTransition(150);
  bindings.setSelectionTiers({ 'region.v1:L': 1.1 });
  mc.updateDisplayTransition(500);
  assert.equal(appliedSelection['region.v1:L'], 1.1);
  assert.equal(appliedCutaway, 50);
  assert.ok(Math.abs(appliedTissue - 0.5) < 1e-6);

  // B3d: setProseHighlight(null) clears 'prose' only, preserving 'picker'
  picker.setHighlight('region.v1', { hemi: 'L' });
  bindings.setProseHighlight('region.v1', 'Primary visual cortex');
  assert.equal(regionV1.matL.userData.lessonInspectionFactor, 3.2);
  assert.equal(regionV1.matR.userData.lessonInspectionFactor, 2.4);
  bindings.setProseHighlight(null);
  assert.equal(regionV1.matL.userData.lessonInspectionFactor, 3.2);
  assert.equal(regionV1.matR.userData.lessonInspectionFactor, 1);

  // F2: external highlight A -> hover inspectable label B -> cancelLabelHover restores A
  bindings.setInspectableHighlight('region.v1');
  assert.equal(picker.highlightedId, 'region.v1');
  bindings.onLabelHover({ id: 'lgn-label', inspectable: 'region.lgn', owner: 'region.lgn', hemi: 'R' });
  assert.equal(picker.highlightedId, 'region.lgn');
  assert.equal(picker.highlightedHemi, 'R');
  bindings.cancelLabelHover();
  assert.equal(bindings.hoveredLabel, null);
  assert.equal(picker.highlightedId, 'region.v1');
  assert.equal(regionV1.matL.userData.lessonInspectionFactor, 3.2);
  assert.equal(regionV1.matR.userData.lessonInspectionFactor, 3.2);
  assert.ok(refreshCount > 0);

  // B1d + F2: resetForAdapter resets cascade/inspection and clears stale external/hover state
  mc.setHemiFactors(regionV1.group, 'cascade', { L: 1.56, R: 1.56 });
  bindings.onLabelHover({ id: 'lgn-label', inspectable: 'region.lgn', owner: 'region.lgn', hemi: 'L' });
  activeCatalog = catalog2;
  bindings.resetForAdapter(catalog2);
  assert.equal(picker.highlightedId, null);
  assert.equal(bindings.hoveredLabel, null);
  assert.equal(bindings.externalInspectableHighlightId, null);
  assert.equal(bindings.activeProseHighlight, null);
  assert.equal(regionV1.matL.userData.lessonCascadeFactor, 1);
  assert.equal(regionV1.matL.userData.lessonInspectionFactor, 1);
  assert.equal(regionLgn.matL.userData.lessonInspectionFactor, 1);

  // B6e: shouldTickCascade delegates to isCascadeAdvancing
  const cascade = { cycleMs: 4000, stages: [{ atMs: 50 }] };
  assert.equal(bindings.shouldTickCascade({ activeCascade: cascade, cascadePaused: true }), false);
  assert.equal(bindings.shouldTickCascade({ activeCascade: cascade, cascadeStageOverride: 0 }), false);
  assert.equal(bindings.shouldTickCascade({ activeCascade: cascade, reducedMotion: true }), false);
  assert.equal(bindings.shouldTickCascade({ activeCascade: cascade, cascadeUiMode: 'once', cascadeOnceCompleted: true }), false);
  assert.equal(bindings.shouldTickCascade({ activeCascade: cascade }), true);

  regionV1.dispose();
  regionLgn.dispose();
});

// ---------------------------------------------------------------------------
// F3 + B4c closure: loadBrain atomic two-phase prepare/publish/rollback & skipMaterials
test('F3/B4c closure: loadBrain rolls back Phase 1/2 failures exact-once, preserves brainMat, and replaces prior brain cleanly', (t) => {
  const warnings = [];
  installGlobalPropertyMock(t, console, 'warn', (...args) => warnings.push(args));

  function makeIndexedBrainMesh(material = new THREE.MeshBasicMaterial()) {
    const geo = new THREE.BoxGeometry(10, 10, 10);
    return new THREE.Mesh(geo, material);
  }

  let sharedBrainDisposals = 0;
  const brainMat = new THREE.MeshBasicMaterial();
  brainMat.addEventListener('dispose', () => { sharedBrainDisposals++; });
  const brainGroup = new THREE.Group();

  let attempt = 0;
  const attemptGeoDisposals = [];
  const attemptMatDisposals = [];
  const trackMatDisposal = (mat, list) => {
    const counter = { n: 0 };
    mat.addEventListener('dispose', () => { counter.n++; });
    list.push(counter);
    return mat;
  };
  const makeCandidate = (mode) => {
    const candidate = new THREE.Group();
    const matCounters = [];
    const sharedGlbMat = trackMatDisposal(new THREE.MeshBasicMaterial(), matCounters);
    const m1 = makeIndexedBrainMesh(sharedGlbMat);
    const mShared = makeIndexedBrainMesh(sharedGlbMat);
    const matA = trackMatDisposal(new THREE.MeshBasicMaterial(), matCounters);
    const matB = trackMatDisposal(new THREE.MeshBasicMaterial(), matCounters);
    const mMulti = makeIndexedBrainMesh([matA, matB]);
    const counter = { n: 0 };
    m1.geometry.addEventListener('dispose', () => { counter.n++; });
    attemptGeoDisposals.push(counter);
    attemptMatDisposals.push(matCounters);
    candidate.add(m1, mShared, mMulti);
    if (mode === 'already-brain-mat') {
      candidate.add(makeIndexedBrainMesh(brainMat));
    }
    if (mode === 'late-normals') {
      const badMat = trackMatDisposal(new THREE.MeshBasicMaterial(), matCounters);
      const bad = new THREE.Mesh(new THREE.BufferGeometry(), badMat);
      bad.geometry.computeVertexNormals = () => { throw new Error('late normals failure'); };
      candidate.add(bad);
    }
    return candidate;
  };

  let reapplyCalls = 0;
  installGlobalPropertyMock(t, GLTFLoader.prototype, 'load', (_url, onLoad, _onProgress, onError) => {
    attempt++;
    try {
      if (attempt === 1) onLoad({ scene: makeCandidate('late-normals') });
      else if (attempt === 2) onLoad({ scene: makeCandidate('post-attach') });
      else onLoad({ scene: makeCandidate('already-brain-mat') });
    } catch (err) {
      onError?.(err);
    }
  });

  const loader = createAssetLoader({
    brainGroup,
    brainMat,
    renderOrder: { BRAIN: 1 },
    bumpLabelGeometryRevision() {},
    reapplyLessonMaterialFactors() {
      reapplyCalls++;
      if (reapplyCalls === 1) throw new Error('post-attach failure');
    },
    hasLessonMarkers: () => false,
    rebuildVisualOverlayMeshes() {},
    requestRender() {},
  });

  // Attempt 1: Phase 1 late normals failure
  loader.loadBrain();
  assert.equal(brainGroup.children.length, 0);
  assert.equal(loader.brainSurfaceGraph, null);
  assert.equal(attemptGeoDisposals[0].n, 1);
  assert.deepEqual(attemptMatDisposals[0].map((c) => c.n), [1, 1, 1, 1]);
  assert.equal(sharedBrainDisposals, 0);

  // Attempt 2: Phase 2 post-attach failure
  loader.loadBrain();
  assert.equal(brainGroup.children.length, 0);
  assert.equal(loader.brainSurfaceGraph, null);
  assert.equal(attemptGeoDisposals[1].n, 1);
  assert.deepEqual(attemptMatDisposals[1].map((c) => c.n), [1, 1, 1]);
  assert.equal(sharedBrainDisposals, 0);

  // Attempt 3: succeeds cleanly (overwritten GLB materials disposed exact-once; brainMat preserved)
  loader.loadBrain();
  assert.equal(brainGroup.children.length, 1);
  assert.ok(loader.brainSurfaceGraph);
  assert.equal(attemptGeoDisposals[2].n, 0);
  assert.deepEqual(attemptMatDisposals[2].map((c) => c.n), [1, 1, 1]);
  assert.equal(sharedBrainDisposals, 0);

  // Replacing a pre-populated prior brain disposes prior geometry exact-once without disposing brainMat
  const priorScene = new THREE.Group();
  const priorMesh = makeIndexedBrainMesh();
  let priorDisposed = 0;
  priorMesh.geometry.addEventListener('dispose', () => { priorDisposed++; });
  priorScene.add(priorMesh);
  const replaceGroup = new THREE.Group();
  replaceGroup.add(priorScene);
  let replaceThrow = true;
  const replaceMat = new THREE.MeshBasicMaterial();
  let replaceSharedDisposed = 0;
  replaceMat.addEventListener('dispose', () => { replaceSharedDisposed++; });
  const replaceCandidates = [];
  installGlobalPropertyMock(t, GLTFLoader.prototype, 'load', (_url, onLoad) => {
    const candidate = makeCandidate('ok');
    replaceCandidates.push(candidate);
    onLoad({ scene: candidate });
  });
  const replaceLoader = createAssetLoader({
    brainGroup: replaceGroup,
    brainMat: replaceMat,
    renderOrder: { BRAIN: 1 },
    bumpLabelGeometryRevision() {},
    reapplyLessonMaterialFactors() {
      if (replaceThrow) {
        replaceThrow = false;
        throw new Error('replace post-attach failure');
      }
    },
    hasLessonMarkers: () => false,
    rebuildVisualOverlayMeshes() {},
    requestRender() {},
  });
  replaceLoader.loadBrain();
  assert.equal(replaceGroup.children[0], priorScene);
  assert.equal(priorDisposed, 0);
  assert.equal(replaceSharedDisposed, 0);
  replaceLoader.loadBrain();
  assert.equal(replaceGroup.children.length, 1);
  assert.equal(replaceGroup.children[0], replaceCandidates[1]);
  assert.equal(priorDisposed, 1);
  assert.equal(replaceSharedDisposed, 0);
  assert.ok(warnings.length >= 3);

  // Throwing dispose() on an overwritten GLB material must not block brain attachment or surface graph build.
  const throwDisposeGroup = new THREE.Group();
  const throwDisposeMat = new THREE.MeshBasicMaterial();
  const throwBrainMat = new THREE.MeshBasicMaterial();
  let throwBrainMatDisposed = 0;
  throwBrainMat.addEventListener('dispose', () => { throwBrainMatDisposed++; });
  let throwDisposeCalls = 0;
  throwDisposeMat.dispose = () => {
    throwDisposeCalls++;
    throw new Error('simulated GLB material dispose failure');
  };
  const throwCandidate = new THREE.Group();
  throwCandidate.add(makeIndexedBrainMesh(throwDisposeMat));
  installGlobalPropertyMock(t, GLTFLoader.prototype, 'load', (_url, onLoad) => {
    onLoad({ scene: throwCandidate });
  });
  const throwLoader = createAssetLoader({
    brainGroup: throwDisposeGroup,
    brainMat: throwBrainMat,
    renderOrder: { BRAIN: 1 },
    bumpLabelGeometryRevision() {},
    reapplyLessonMaterialFactors() {},
    hasLessonMarkers: () => false,
    rebuildVisualOverlayMeshes() {},
    requestRender() {},
  });
  throwLoader.loadBrain();
  assert.equal(throwDisposeCalls, 1);
  assert.equal(throwDisposeGroup.children.length, 1);
  assert.equal(throwDisposeGroup.children[0], throwCandidate);
  assert.ok(throwLoader.brainSurfaceGraph);
  assert.equal(throwBrainMatDisposed, 0);

  brainMat.dispose();
  replaceMat.dispose();
  throwBrainMat.dispose();
});

// ---------------------------------------------------------------------------
// F4 + P3-1 closure: within-tract alloc cleanup, publish pre-cleanup (B4e), OR mirror & childadded rollback, SWM rollback & vibration
test('F4/P3-1 closure: exact-once allocation cleanup, publish replacement, OR mirror/rollback, and SWM rollback/vibration', async (t) => {
  const warnings = [];
  installGlobalPropertyMock(t, console, 'warn', (...args) => warnings.push(args));

  // 1. Within-tract prepareTractLayerObjects failure disposes allocated materials exact-once
  let matDisposeCount = 0;
  const origMatDispose = THREE.Material.prototype.dispose;
  installGlobalPropertyMock(t, THREE.Material.prototype, 'dispose', function wrappedDispose() {
    matDisposeCount++;
    return origMatDispose.call(this);
  });
  const validHemi = { count: 1, np: 2, coords: new Float32Array([-20, 1, 1, -21, 2, 3]) };
  assert.throws(() => {
    prepareTractLayerObjects({
      tracts: [{ id: 'a', L: { ...validHemi, coords: new Float32Array(1) }, R: validHemi, color: 0xff0000 }],
      activity: { tracts: [] },
      tractsById: { a: { group: new THREE.Group() } },
      hemiState: { L: true, R: true },
      spriteTexture: null,
      renderOrder: {},
    });
  }, /finite values|coordinates/);
  assert.equal(matDisposeCount, 2);

  matDisposeCount = 0;
  assert.throws(() => {
    prepareTractLayerObjects({
      tracts: [{ id: 'a', L: validHemi, R: validHemi, color: 0xff0000 }],
      activity: {
        tracts: [{ id: 'a', endpointA: { classifier: { get coordinate() { throw new Error('classifier boom'); } } } }],
      },
      tractsById: { a: { group: new THREE.Group() } },
      hemiState: { L: true, R: true },
      spriteTexture: null,
      renderOrder: {},
    });
  }, /classifier boom/);
  assert.equal(matDisposeCount, 2);

  // 2. B4e: direct publishTractLayerObjects onto non-empty group removes & disposes stale children exact-once
  const entryGroup = new THREE.Group();
  const staleChild = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial());
  let staleGeoDisposed = 0;
  let staleMatDisposed = 0;
  staleChild.geometry.addEventListener('dispose', () => { staleGeoDisposed++; });
  staleChild.material.addEventListener('dispose', () => { staleMatDisposed++; });
  entryGroup.add(staleChild);
  const tractArgs = {
    tracts: [{ id: 'a', L: validHemi, R: validHemi, color: 0xff0000 }],
    activity: { tracts: [{ id: 'a', endpointA: { classifier: { coordinate: 'y', select: 'minimum' } } }] },
    tractsById: { a: { group: entryGroup, profiles: { L: [], R: [] } } },
    tractStartIsAByProfile: new WeakMap(),
    hemiState: { L: true, R: true },
    spriteTexture: null,
    renderOrder: { TRACT_LINES: 4, ENDPOINT_CAPS: 6 },
  };
  const stagedTract = prepareTractLayerObjects(tractArgs);
  publishTractLayerObjects(stagedTract, tractArgs);
  assert.equal(entryGroup.children.length, 6);
  assert.equal(staleGeoDisposed, 1);
  assert.equal(staleMatDisposed, 1);

  // 3. OR mirror invariant (E7/E8/E14)
  const orCoords = new Float32Array([
    -20, -20, 5,
    -25, -40, 10,
    -15, -70, 0,
  ]);
  const stagedOr = prepareOrLayerObjects({
    n: 1,
    np: 3,
    coords: orCoords,
    spriteTexture: null,
    renderOrder: { OR_LINES: 2, ENDPOINT_CAPS: 6 },
    hemiState: { L: true, R: true },
  });
  for (let i = 0; i < stagedOr.fib.L[0].length; i++) {
    const l = stagedOr.fib.L[0][i];
    const r = stagedOr.fib.R[0][i];
    assert.ok(Math.abs(r.x + l.x) < 1e-6);
    assert.ok(Math.abs(r.y - l.y) < 1e-6);
    assert.ok(Math.abs(r.z - l.z) < 1e-6);
  }
  const orPosL = stagedOr.lines.L.geometry.attributes.position.array;
  const orPosR = stagedOr.lines.R.geometry.attributes.position.array;
  for (let i = 0; i < orPosL.length; i += 3) {
    assert.ok(Math.abs(orPosR[i] + orPosL[i]) < 1e-6);
    assert.ok(Math.abs(orPosR[i + 1] - orPosL[i + 1]) < 1e-6);
    assert.ok(Math.abs(orPosR[i + 2] - orPosL[i + 2]) < 1e-6);
  }
  const capL = stagedOr.caps.L.geometry.attributes.position.array;
  const capR = stagedOr.caps.R.geometry.attributes.position.array;
  for (let i = 0; i < capL.length; i += 3) {
    assert.ok(Math.abs(capR[i] + capL[i]) < 1e-6);
    assert.ok(Math.abs(capR[i + 1] - capL[i + 1]) < 1e-6);
    assert.ok(Math.abs(capR[i + 2] - capL[i + 2]) < 1e-6);
  }

  // 4. OR mid-childadded failure rolls back attached child; retry produces exact 4 OR children
  const orBin = new ArrayBuffer(1 * 3 * 3 * 2);
  const orView = new DataView(orBin);
  const orVals = [-200, -200, 50, -250, -400, 100, -150, -700, 0];
  orVals.forEach((v, i) => orView.setInt16(i * 2, v, true));
  const orManifest = { format: 'int16-ras-mm', scale: 0.1, n: 1, np: 3, binary: 'data/or_fibres.bin' };
  const swmBin = new ArrayBuffer(2 * 2 * 3 * 2 + 2 * 2 * 2);
  const swmView = new DataView(swmBin);
  const swmVals = [-100, 0, 0, -120, 10, 0, 100, 0, 0, 120, 10, 0];
  swmVals.forEach((v, i) => swmView.setInt16(i * 2, v, true));
  swmView.setUint16(24, 250, true);
  swmView.setUint16(26, 250, true);
  swmView.setUint16(28, 250, true);
  swmView.setUint16(30, 250, true);
  const swmManifest = { format: 'int16-ras-mm', scale: 0.1, metricScale: 0.1, n: 2, np: 2, binary: 'data/swm_fibres.bin' };
  const emptyEndpoints = {
    schemaVersion: 1,
    statuses: [{ id: 'known', class: 'known', method: 'atlas', confidence: 'high' }],
    entities: [null, 'region.v1'],
    candidateSets: [[]],
    association: [],
    swm: { endpoints: [[[0, 1, 0, 0], [0, 1, 0, 0]], [[0, 1, 0, 0], [0, 1, 0, 0]]], hemispheres: 'LR' },
    counts: { associationFibres: 0, swmFibres: 2, endpoints: 4, fibreQuality: { known: 2, unknown: 0, ambiguous: 0 } },
    presets: [],
  };

  installGlobalPropertyMock(t, globalThis, 'fetch', async (url) => {
    const u = String(url);
    if (u.endsWith('or_fibres.json')) return { ok: true, json: async () => orManifest };
    if (u.endsWith('or_fibres.bin')) return { ok: true, arrayBuffer: async () => orBin.slice(0) };
    if (u.endsWith('swm_fibres.json')) return { ok: true, json: async () => swmManifest };
    if (u.endsWith('swm_fibres.bin')) return { ok: true, arrayBuffer: async () => swmBin.slice(0) };
    if (u.endsWith('fibre_endpoints.json')) return { ok: true, json: async () => emptyEndpoints };
    throw new Error(`unexpected fetch: ${u}`);
  });

  const fibreGroup = new THREE.Group();
  let failOrAdd = true;
  let orClearCalls = 0;
  fibreGroup.addEventListener('childadded', () => {
    if (failOrAdd) throw new Error('simulated or childadded failure');
  });
  const orLoader = createAssetLoader({
    fibreGroup,
    orLines: {},
    orCaps: {},
    opticRadiationProfiles: new WeakMap(),
    opticRadiationFiring: { init() {}, clear() { orClearCalls++; } },
    hemiState: { L: true, R: true },
    renderOrder: { OR_LINES: 2, ENDPOINT_CAPS: 6 },
    spriteTexture: null,
    rebuildVisualOverlayMeshes() {},
    bumpLabelGeometryRevision() {},
    reapplyLessonMaterialFactors() {},
    notifyPickerGeometryChanged() {},
    requestRender() {},
  });
  orLoader.loadFibres();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(fibreGroup.children.length, 0);
  assert.equal(orLoader.fib, null);
  assert.equal(orClearCalls, 1);
  assert.ok(warnings.some((args) => String(args[1]?.message ?? args[1]).includes('simulated or childadded failure')));

  failOrAdd = false;
  orLoader.loadFibres();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(fibreGroup.children.length, 4);
  assert.ok(orLoader.fib);

  // 5. SWM prepare/zero-mean params (E9) + post-filter rollback (E13)
  const decodedSwm = {
    n: 2,
    np: 2,
    coords: new Float32Array([-10, 0, 0, -12, 1, 0, 10, 0, 0, 12, 1, 0]),
    len: new Float32Array([25, 25]),
    lloc: new Float32Array([25, 25]),
  };
  const stagedSwm = prepareSwmLayerObjects({
    decoded: decodedSwm,
    maxSwm: 15000,
    swmTexContoursPerRow: 128,
    renderOrder: { SWM_LINES: 3 },
    hemiState: { L: true, R: true },
  });
  assert.deepEqual(Array.from(stagedSwm.swmData.R.coords), [10, 0, 0, 12, 1, 0]);
  const expectedHome = new Float32Array(3);
  for (let idx = 0; idx < 2; idx++) {
    const dot = stagedSwm.dots[idx];
    writeFlatFibrePoint(decodedSwm.coords, idx, 2, dot.home, expectedHome, 0);
    assert.ok(Math.abs(stagedSwm.homePositions[idx * 3] - expectedHome[0]) < 1e-6);
    assert.ok(Math.abs(stagedSwm.homePositions[idx * 3 + 1] - expectedHome[1]) < 1e-6);
    assert.ok(Math.abs(stagedSwm.homePositions[idx * 3 + 2] - expectedHome[2]) < 1e-6);
    assert.ok(Math.abs(stagedSwm.paramsArr[idx * 4] - dot.home) < 1e-6);
    assert.ok(Math.abs(stagedSwm.paramsArr[idx * 4 + 1] - dot.amplitude) < 1e-6);
    assert.ok(Math.abs(stagedSwm.paramsArr[idx * 4 + 2] - dot.frequency) < 1e-6);
    assert.ok(Math.abs(stagedSwm.paramsArr[idx * 4 + 3] - dot.phase) < 1e-6);
  }

  const swmGroup = new THREE.Group();
  const swmDots = [];
  const swmGeo = new THREE.BufferGeometry();
  swmGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(15000 * 3), 3));
  swmGeo.setAttribute('aParams', new THREE.BufferAttribute(new Float32Array(15000 * 4), 4));
  swmGeo.setAttribute('aSourceIndex', new THREE.BufferAttribute(new Float32Array(15000), 1));
  swmGeo.setDrawRange(0, 0);
  const swmUniforms = { uCoords: { value: null }, uTexSize: { value: new THREE.Vector2() }, uNp: { value: 0 } };
  let failSwmOnce = true;
  let texDisposeCount = 0;
  const origTexDispose = THREE.Texture.prototype.dispose;
  installGlobalPropertyMock(t, THREE.Texture.prototype, 'dispose', function wrappedTexDispose() {
    texDisposeCount++;
    return origTexDispose.call(this);
  });
  const swmLoader = createAssetLoader({
    swmGroup,
    SWM: { L: null, R: null },
    swmSourceIndices: { L: [], R: [] },
    swmLines: { L: null, R: null },
    swmContextLines: { L: null, R: null },
    swmDots,
    swmGeo,
    swmPointsMat: { uniforms: swmUniforms },
    hemiState: { L: true, R: true },
    renderOrder: { SWM_LINES: 3 },
    recalculateFibreFilter() {
      if (swmDots.length) swmGeo.setDrawRange(0, swmDots.length);
    },
    markSwmPositionsDirty() {},
    reapplyLessonMaterialFactors() {
      if (failSwmOnce) {
        failSwmOnce = false;
        throw new Error('simulated swm post-filter failure');
      }
    },
    notifyPickerGeometryChanged() {},
  });
  swmLoader.loadSwm();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(swmGroup.children.length, 0);
  assert.equal(swmDots.length, 0);
  assert.equal(swmGeo.drawRange.count, 0);
  assert.equal(swmUniforms.uNp.value, 0);
  assert.equal(swmUniforms.uCoords.value, null);
  assert.equal(texDisposeCount, 1);
  assert.ok(warnings.some((args) => String(args[1]?.message ?? args[1]).includes('simulated swm post-filter failure')));

  swmLoader.loadSwm();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(swmGroup.children.length, 4);
  assert.ok(swmUniforms.uCoords.value);

  stagedSwm.coordsTex.dispose();
  swmUniforms.uCoords.value?.dispose?.();
  swmGeo.dispose();
});

// ---------------------------------------------------------------------------
// F5 + P3-5 closure: interrupted camera ease restores controls.enabled & resetForAdapter clears turntable/handlers
test('F5/P3-5 closure: instant and reduced-motion snaps restore controls.enabled and resetForAdapter clears prior state', () => {
  for (const mode of ['explore', 'orbit', 'guided']) {
    const camera = new THREE.PerspectiveCamera();
    camera.position.set(0, 0, 80);
    const controls = Object.assign(new THREE.EventDispatcher(), {
      object: camera,
      target: new THREE.Vector3(),
      enableDamping: true,
      autoRotate: true,
      enabled: true,
      touches: { ONE: 0, TWO: 0 },
      update() {
        this.dispatchEvent({ type: 'change' });
        return false;
      },
    });
    let oldEdits = 0;
    const controller = createCameraController({
      camera,
      controls,
      onUserCameraEdit: () => { oldEdits++; },
    });
    controller.setControlPolicy(mode);
    const easePose = { position: [80, 0, 0], target: [0, 0, 0], transition: { kind: 'ease', durationMs: 500 } };

    // Interrupt ease via instant snap
    controller.setCamera(easePose, { now: 0 });
    assert.equal(controls.enabled, false);
    controller.setCamera({ ...easePose, transition: { kind: 'instant', durationMs: 0 } }, { now: 100 });
    assert.equal(controller.transitioning, false);
    assert.equal(controls.enabled, mode !== 'guided');

    // Interrupt ease via reduced-motion snap
    controller.setCamera(easePose, { now: 200 });
    assert.equal(controls.enabled, false);
    controller.setCamera(easePose, { now: 250, reducedMotion: true });
    assert.equal(controller.transitioning, false);
    assert.equal(controls.enabled, mode !== 'guided');

    // Reset mid-ease with turntable and active drag
    controller.setTurntable(12);
    controller.setCamera(easePose, { now: 300 });
    controls.dispatchEvent({ type: 'start' });
    let nextEdits = 0;
    controller.resetForAdapter({ onUserCameraEdit: () => { nextEdits++; } });
    assert.equal(controller.transitioning, false);
    assert.equal(controller.turntableSpeedDegPerSec, 0);
    assert.equal(controller.step(400, 0.1).turntableActive, false);
    assert.equal(controls.enabled, mode !== 'guided');
    assert.equal(oldEdits, 0);
    assert.equal(nextEdits, 0);

    controller.dispose();
  }
});

// ---------------------------------------------------------------------------
// F6 + B5b + E1-E6 closure: primitive drawRange/groups/materials & material edges
test('F6/B5b/E1-E6 closure: visibility primitive completeness, material edges, reapplyAll, and shiftDisplayTransition', () => {
  const scene = new THREE.Scene();
  const group = new THREE.Group();
  scene.add(group);

  // 2-vertex LineSegments: [0, Inf] drawable, [1, Inf] 1-vertex tail false, [6, Inf] and [10, 2] false (B5b)
  const lineGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0), new THREE.Vector3(1, 1, 1)]);
  const line = new THREE.LineSegments(lineGeo, new THREE.LineBasicMaterial({ opacity: 0.5, transparent: true }));
  lineGeo.setDrawRange(0, Infinity);
  assert.equal(hasDrawableGeometry(line), true);
  lineGeo.setDrawRange(1, Infinity);
  assert.equal(hasDrawableGeometry(line), false);
  lineGeo.setDrawRange(6, Infinity);
  assert.equal(hasDrawableGeometry(line), false);
  lineGeo.setDrawRange(10, 2);
  assert.equal(hasDrawableGeometry(line), false);

  // 1-point Points is drawable; hidden material is not rendered
  const ptGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0)]);
  const pt = new THREE.Points(ptGeo, new THREE.PointsMaterial({ opacity: 0.5, transparent: true }));
  assert.equal(hasDrawableGeometry(pt), true);
  pt.material.visible = false;
  assert.equal(objectIsRendered(pt), false);

  // Multi-material geometry group: opaque unused slot must not make primitive rendered
  const multiGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(1, 0, 0)]);
  multiGeo.addGroup(0, 2, 0);
  const multiLine = new THREE.LineSegments(multiGeo, [
    new THREE.LineBasicMaterial({ opacity: 0 }),
    new THREE.LineBasicMaterial({ opacity: 1 }),
  ]);
  assert.equal(objectIsRendered(multiLine), false);

  // E5: hidden ancestor -> false; E6: uOpacity threshold 0.01 false vs 0.011 true
  const region = makeBilateralRegionGroup(0.01);
  group.add(region.group);
  assert.equal(objectIsRendered(region.meshL, { root: scene }), false);
  region.matL.uniforms.uOpacity.value = 0.011;
  assert.equal(objectIsRendered(region.meshL, { root: scene }), true);
  group.visible = false;
  assert.equal(objectIsRendered(region.meshL, { root: scene }), false);
  group.visible = true;

  // Empty Group vs populated Group in getLabelOwnerObjects
  const emptyGroup = new THREE.Group();
  const populatedGroup = new THREE.Group();
  const ownerGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(1, 0, 0)]);
  const ownerLine = new THREE.LineSegments(ownerGeo, new THREE.LineBasicMaterial({ opacity: 0.5, transparent: true }));
  populatedGroup.add(ownerLine);
  scene.add(emptyGroup, populatedGroup);
  const registry = createVisibilityRegistry({
    scene,
    layers: { anterior: emptyGroup },
    hemiState: { L: true, R: true },
  });
  const catalog = {
    inspectablesById: {},
    entitiesById: {
      'layer.anterior': { id: 'layer.anterior', type: 'layer', renderer: { kind: 'layer', id: 'anterior' } },
    },
  };
  assert.deepEqual(registry.getLabelOwnerObjects({ owner: 'layer.anterior' }, catalog), []);
  const populatedRegistry = createVisibilityRegistry({
    scene,
    layers: { anterior: populatedGroup },
    hemiState: { L: true, R: true },
  });
  assert.deepEqual(populatedRegistry.getLabelOwnerObjects({ owner: 'layer.anterior' }, catalog), [ownerLine.parent]);

  // E1: reapplyAll with active inspection source; E2: brainMat transparency sync; E3: shiftDisplayTransition; E4: resetAxis('inspection') marker restore
  let brainSyncCalls = 0;
  const brainMat = new THREE.MeshBasicMaterial({ opacity: 0.5, transparent: true });
  const mc = createMaterialController({
    brainMat,
    syncBrainTransparency: () => { brainSyncCalls++; },
    syncMarkerMaterialOpacity: (mat) => {
      mat.userData.markerBaseOpacity ??= mat.opacity;
      mat.opacity = Math.min(1, mat.userData.markerBaseOpacity * (mat.userData.lessonInspectionFactor ?? 1));
    },
  });
  mc.setFactor(brainMat.isMaterial ? { material: brainMat, userData: {} } : null, 'selection', 0.8);
  assert.equal(brainSyncCalls, 1);

  mc.beginDisplayTransition({ startTime: 100, durationMs: 400, toCutaway: 80, toTissueOpacity: 0.8 });
  mc.shiftDisplayTransition(200, 700);
  mc.updateDisplayTransition(600);
  assert.equal(mc.currentCutawayPosition, 0);
  mc.updateDisplayTransition(1000);
  assert.equal(mc.currentCutawayPosition, 80);

  const marker = new THREE.Group();
  const markerMat = new THREE.MeshBasicMaterial({ opacity: 0.4, transparent: true });
  marker.add(new THREE.Mesh(new THREE.BufferGeometry(), markerMat));
  mc.setMarkerHighlightSource('prose', marker, true);
  assert.equal(markerMat.userData.lessonInspectionFactor, 1.65);
  mc.resetAxis('inspection');
  assert.equal(markerMat.userData.lessonInspectionFactor, 1);
  assert.ok(Math.abs(markerMat.opacity - 0.4) < 1e-6);

  const inspRoot = makeBilateralRegionGroup(0.25);
  mc.setInspectionSource('picker', inspRoot.group, { factor: 2.0 });
  const lazyMesh = new THREE.Mesh(new THREE.BufferGeometry(), makeRegionMaterial('#38e8d6', 0.25));
  lazyMesh.userData = { hemi: 'L' };
  inspRoot.group.add(lazyMesh);
  mc.reapplyAll(inspRoot.group);
  assert.equal(lazyMesh.material.userData.lessonInspectionFactor, 2.0);

  lineGeo.dispose();
  line.material.dispose();
  ptGeo.dispose();
  pt.material.dispose();
  multiGeo.dispose();
  multiLine.material.forEach((m) => m.dispose());
  region.dispose();
  ownerGeo.dispose();
  ownerLine.material.dispose();
  brainMat.dispose();
  marker.children[0].geometry.dispose();
  markerMat.dispose();
  inspRoot.dispose();
  lazyMesh.geometry.dispose();
  lazyMesh.material.dispose();
});

// ---------------------------------------------------------------------------
// E11 + E12 closure: labels.js stale static cleanup and has-label-highlight removal
test('E11/E12 closure: labels.js clears stale placements, visibility, highlight class, and pending timer when hidden after dynamic clear', async (t) => {
  function makeMockElement() {
    const classes = new Set();
    return {
      ownerDocument: { defaultView: { Element: Object } },
      style: {},
      dataset: {},
      classList: {
        add: (...keys) => keys.forEach((k) => classes.add(k)),
        remove: (...keys) => keys.forEach((k) => classes.delete(k)),
        toggle: (k, on) => (on ? classes.add(k) : classes.delete(k)),
        contains: (k) => classes.has(k),
      },
      setAttribute() {},
      append() {},
      appendChild() {},
      addEventListener() {},
      remove() {},
      offsetWidth: 50,
      offsetHeight: 20,
    };
  }
  installGlobalPropertyMock(t, globalThis, 'document', {
    createElement: makeMockElement,
    createElementNS: makeMockElement,
  });

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(45, 1, 1, 1000);
  camera.position.z = 100;
  camera.updateMatrixWorld();
  const mniGroup = new THREE.Group();
  scene.add(mniGroup);
  const root = new THREE.Group();
  const spec = { id: 'a', owner: 'a', p: [0, 0, 0], t: 'Label A' };
  let requested = 0;

  const layer = createLabelLayer({
    scene,
    mniGroup,
    camera,
    stage: makeMockElement(),
    landmarks: [{ id: 's', owner: 'a', p: [0, 0, 0], t: 'Static S' }],
    boundsCache: new WeakMap(),
    getAnatomyCatalog: () => null,
    getHighlightedInspectableId: () => 'a',
    getBrainState: () => ({ opacity: 0.16, visible: true, clipConstant: 0, hemiClipKey: '11' }),
    getOwnerObjects: () => [root],
    getFocusObjects: () => [],
    objectIsRendered: () => true,
    requestRender: () => { requested++; },
  });
  layer.setSize(500, 500);

  // Show static + dynamic labels -> placements populated and has-label-highlight active
  layer.group.visible = true;
  layer.setDynamicLabels([spec]);
  layer.update(0);
  assert.ok(layer.diagnostics.placements.length >= 1);
  assert.equal(layer.renderer.domElement.classList.contains('has-label-highlight'), true);

  // Trigger throttled relayout timer, then clear dynamic/transient (nulling lastLayoutState) and hide static group before update
  layer.bumpGeometryRevision();
  layer.update(10);
  layer.setDynamicLabels([]);
  layer.setTransientLabels([]);
  layer.group.visible = false;
  layer.update(15);

  assert.equal(layer.diagnostics.placements.length, 0);
  assert.equal(layer.renderer.domElement.classList.contains('has-label-highlight'), false);
  for (const child of layer.group.children) {
    assert.equal(child.element.style.visibility, 'hidden');
  }

  requested = 0;
  await new Promise((resolve) => setTimeout(resolve, 65));
  assert.equal(requested, 0);
});
