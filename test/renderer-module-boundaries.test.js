import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import * as THREE from 'three';

import {
  MAX_OPTIONAL_REGION_CACHE,
  MAX_REGION_PATCHES,
  createAssetLoader,
  isOptionalRegion,
  makeRegionMaterial,
  writeFlatFibrePoint,
} from '../src/renderer/asset-loader.js';
import {
  MAX_SWM_POINTS,
  MAX_TRACT_IMPULSES,
  SWM_POINT_SIZE,
  SWM_TEX_CONTOURS_PER_ROW,
  clampedFibreContextOpacity,
  createFibreActivity,
  isHighlightFibreFilterActive,
  writeContextLines,
  writeFilteredGeometry,
} from '../src/renderer/fibre-activity.js';
import {
  buildMarkerSurfaceKey,
  buildVisualOverlayKey,
  createVisualOverlays,
  normalizeVisualOverlays,
} from '../src/renderer/visual-overlays.js';
import {
  MAX_CASCADE_BRIDGE_DOTS,
  MAX_CASCADE_WAVE_DOTS,
  cascadeStageClockMs,
  createCascadeWavefront,
  resolveCascadeColorRgb,
} from '../src/renderer/cascade-wavefront.js';
import {
  MATERIAL_AXES,
  createMaterialController,
} from '../src/renderer/material-controller.js';
import {
  createLessonMaterialBindings,
} from '../src/renderer/lesson-material-bindings.js';
import {
  createVisibilityRegistry,
  hasDrawableGeometry,
  objectIsRendered,
} from '../src/renderer/visibility-registry.js';
import {
  disposeObject3DResources,
  prepareOrLayerObjects,
  prepareSwmLayerObjects,
  prepareTractLayerObjects,
  publishTractLayerObjects,
  rollbackTractLayerObjects,
} from '../src/renderer/fibre-layer.js';
import {
  createCameraController,
  createSceneFromMniMatrix,
  isCascadeAdvancing,
} from '../src/renderer/camera-controller.js';
import { snapOrbitControls } from '../src/renderer/panel-bridge.js';
import { createContourDistanceProfileFromFlat } from '../src/activity/physical-contour-travel.js';

const mainSource = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
const labelsSource = fs.readFileSync(new URL('../src/renderer/labels.js', import.meta.url), 'utf8');

test('all extracted renderer modules export their factories and pure helpers', () => {
  assert.equal(typeof createAssetLoader, 'function');
  assert.equal(typeof makeRegionMaterial, 'function');
  assert.equal(typeof isOptionalRegion, 'function');
  assert.equal(typeof writeFlatFibrePoint, 'function');
  assert.equal(MAX_REGION_PATCHES, 4);
  assert.equal(MAX_OPTIONAL_REGION_CACHE, 16);

  assert.equal(typeof createFibreActivity, 'function');
  assert.equal(typeof isHighlightFibreFilterActive, 'function');
  assert.equal(typeof clampedFibreContextOpacity, 'function');
  assert.equal(typeof writeFilteredGeometry, 'function');
  assert.equal(typeof writeContextLines, 'function');
  assert.equal(MAX_TRACT_IMPULSES, 520);
  assert.equal(MAX_SWM_POINTS, 15000);
  assert.equal(SWM_POINT_SIZE, 0.85);
  assert.equal(SWM_TEX_CONTOURS_PER_ROW, 128);

  assert.equal(typeof createVisualOverlays, 'function');
  assert.equal(typeof buildMarkerSurfaceKey, 'function');
  assert.equal(typeof buildVisualOverlayKey, 'function');
  assert.equal(typeof normalizeVisualOverlays, 'function');

  assert.equal(typeof createCascadeWavefront, 'function');
  assert.equal(typeof resolveCascadeColorRgb, 'function');
  assert.equal(typeof cascadeStageClockMs, 'function');
  assert.equal(MAX_CASCADE_BRIDGE_DOTS, 480);
  assert.equal(MAX_CASCADE_WAVE_DOTS, 720);

  assert.equal(typeof createMaterialController, 'function');
  assert.equal(typeof createLessonMaterialBindings, 'function');
  assert.deepEqual(Object.keys(MATERIAL_AXES).sort(), ['cascade', 'inspection', 'selection', 'visibility']);

  assert.equal(typeof createVisibilityRegistry, 'function');
  assert.equal(typeof hasDrawableGeometry, 'function');
  assert.equal(typeof objectIsRendered, 'function');

  assert.equal(typeof prepareOrLayerObjects, 'function');
  assert.equal(typeof prepareTractLayerObjects, 'function');
  assert.equal(typeof publishTractLayerObjects, 'function');
  assert.equal(typeof rollbackTractLayerObjects, 'function');
  assert.equal(typeof prepareSwmLayerObjects, 'function');
  assert.equal(typeof disposeObject3DResources, 'function');

  assert.equal(typeof createCameraController, 'function');
  assert.equal(typeof createSceneFromMniMatrix, 'function');
  assert.equal(typeof isCascadeAdvancing, 'function');
});

test('asset-loader pure helpers preserve material, optional-region, and interpolation semantics', () => {
  assert.equal(isOptionalRegion({ catalogStatus: 'atlas-available' }), true);
  assert.equal(isOptionalRegion({ catalogStatus: 'default' }), false);
  assert.equal(isOptionalRegion(null), false);

  const coords = new Float32Array([
    0, 0, 0,
    10, 20, 30,
    20, 40, 60,
  ]);
  const out = new Float32Array(3);
  writeFlatFibrePoint(coords, 0, 3, 0.25, out, 0);
  assert.deepEqual(Array.from(out), [5, 10, 15]);
  writeFlatFibrePoint(coords, 0, 3, 1.5, out, 0);
  assert.deepEqual(Array.from(out), [20, 40, 60]);

  const unclipped = makeRegionMaterial('#38e8d6', 0.5);
  assert.equal(unclipped.uniforms.uOpacity.value, 0.5);
  assert.equal(unclipped.uniforms.uPatchCount.value, 0);
  assert.equal(unclipped.uniforms.uPatchCenter.value.length, MAX_REGION_PATCHES);
  assert.equal(unclipped.clipping, false);
  unclipped.dispose();

  const plane = new THREE.Plane(new THREE.Vector3(-1, 0, 0), 0);
  const clipped = makeRegionMaterial('#ffd166', 0.74, { clippingPlanes: [plane] });
  assert.equal(clipped.clipping, true);
  assert.equal(clipped.clippingPlanes.length, 1);
  clipped.dispose();
});

test('fibre-activity pure helpers preserve highlight detection and context opacity clamping', () => {
  assert.equal(isHighlightFibreFilterActive({ mode: 'all', display: 'highlight', rules: [] }), false);
  assert.equal(isHighlightFibreFilterActive({ mode: 'touching', display: 'isolate', rules: [] }), false);
  assert.equal(isHighlightFibreFilterActive({ mode: 'touching', display: 'highlight', rules: [] }), true);
  assert.equal(
    isHighlightFibreFilterActive({ mode: 'all', display: 'highlight', rules: [{ mode: 'touching' }] }),
    true,
  );

  assert.equal(clampedFibreContextOpacity({}), 0.14);
  assert.equal(clampedFibreContextOpacity({ contextOpacity: -0.2 }), 0);
  assert.equal(clampedFibreContextOpacity({ contextOpacity: 0.9 }), 0.5);
  assert.equal(clampedFibreContextOpacity({ contextOpacity: 0.25 }), 0.25);
});

test('visual-overlays pure build keys and normalization are deterministic', () => {
  const markerKey = buildMarkerSurfaceKey({
    markers: [
      { id: 'm-lesion', kind: 'lesion' },
      { id: 'm-sulcus', kind: 'sulcus' },
      { id: 'm-locus', kind: 'locus' },
    ],
    brainAllowed: true,
    graphReady: true,
    markerSurface: { 'm-lesion': true },
  });
  assert.equal(markerKey, '1|1|m-lesion:1,m-locus:0');

  const overlayKey = buildVisualOverlayKey({
    hemiState: { L: true, R: false },
    cortexPatches: [{ id: 'p1', entityId: 'layer.cortex' }],
    highlights: [{ id: 'h1', entityId: 'pathway.optic-radiation' }],
    brainAllowed: true,
    brainGraphReady: true,
    hasOrHighlight: true,
    orAllowed: true,
    orLoaded: false,
    tractParts: ['ilf:1:10:11'],
    fibreFilterInputKey: 'k1',
  });
  assert.ok(overlayKey.startsWith('1|0|1|1|1|0|ilf:1:10:11|k1|'));

  const emptyNorm = normalizeVisualOverlays(null);
  assert.deepEqual(emptyNorm.surfacePatches, []);
  assert.deepEqual(emptyNorm.streamlineHighlights, []);
  const partialNorm = normalizeVisualOverlays({ labelAnchors: { a: [1, 2, 3] } });
  assert.deepEqual(partialNorm.labelAnchors, { a: [1, 2, 3] });
  assert.deepEqual(partialNorm.markerSurface, {});
});

test('cascade-wavefront pure helpers and factory preserve FU-013 parameters unchanged', () => {
  assert.deepEqual(resolveCascadeColorRgb(null), [1, 0.84, 0.55]);
  assert.deepEqual(resolveCascadeColorRgb(null, [0.1, 0.2, 0.3]), [0.1, 0.2, 0.3]);
  const boosted = resolveCascadeColorRgb('#ffffff');
  assert.deepEqual(boosted, [1, 1, 1]);
  const tinted = resolveCascadeColorRgb('#000000');
  assert.deepEqual(tinted, [0.08, 0.08, 0.08]);

  const cascade = {
    cycleMs: 4000,
    stages: [{ atMs: 50 }, { atMs: 100 }, { atMs: 150 }],
  };
  assert.ok(Math.abs(cascadeStageClockMs(cascade, 0) - 0.08 * 4000) < 1e-6);
  assert.ok(Math.abs(cascadeStageClockMs(cascade, 1) - 0.48 * 4000) < 1e-6);
  assert.ok(Math.abs(cascadeStageClockMs(cascade, 2) - 0.88 * 4000) < 1e-6);

  const mockSwmMat = { uniforms: { uCascadeBoost: { value: 1.5 } } };
  const wf = createCascadeWavefront({
    spriteTexture: null,
    renderOrder: { ACTIVITY_POINTS: 8 },
    swmPointsMat: mockSwmMat,
    landmarks: [],
    spheres: [],
    hemiState: { L: true, R: true },
    regionHemi: {},
    regionsById: {},
    regionMetadataById: {},
    tractsById: {},
    tractContoursByGroup: {},
    tractGroupHemisphereVisible: () => false,
    lessonAllows: () => true,
    getLessonAnnotations: () => ({ markers: [] }),
    getMarkerObjectsById: () => ({}),
  });
  assert.equal(wf.bridgePoints.name, 'cascade-bridge-wavefront');
  assert.equal(wf.bridgePoints.material.size, 2.6);
  assert.equal(wf.bridgePoints.material.blending, THREE.AdditiveBlending);
  assert.equal(wf.bridgePoints.material.sizeAttenuation, true);
  assert.equal(wf.wavePoints.name, 'cascade-region-wavefront');
  assert.equal(wf.wavePoints.material.size, 2.4);
  assert.equal(wf.wavePoints.material.blending, THREE.AdditiveBlending);
  assert.equal(wf.wavePoints.material.sizeAttenuation, true);
  wf.clearCascadeWavefront();
  assert.equal(mockSwmMat.uniforms.uCascadeBoost.value, 1);
  assert.equal(wf.bridgePoints.geometry.drawRange.count, 0);
  assert.equal(wf.wavePoints.geometry.drawRange.count, 0);
  assert.equal(wf.bridgeDrawn, undefined, 'DEV-only bridgeDrawn getter must stay omitted outside DEV');
  assert.equal(wf.waveDrawn, undefined, 'DEV-only waveDrawn getter must stay omitted outside DEV');
  wf.bridgePoints.geometry.dispose();
  wf.bridgePoints.material.dispose();
  wf.wavePoints.geometry.dispose();
  wf.wavePoints.material.dispose();
});

test('cascade-wavefront updateWavefront populates bridge and region draw ranges cleanly', () => {
  const mockSwmMat = { uniforms: { uCascadeBoost: { value: 1 } } };
  const regionMesh = new THREE.Mesh(
    new THREE.BufferGeometry().setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array([
        0, 0, 0,
        10, 0, 0,
        20, 0, 0,
        30, 0, 0,
      ]), 3),
    ),
    new THREE.MeshBasicMaterial(),
  );
  regionMesh.userData = { hemi: 'L' };
  const regionGroup = new THREE.Group();
  regionGroup.add(regionMesh);

  const profile = createContourDistanceProfileFromFlat(new Float32Array([0, 0, 0, 20, 0, 0]), 0, 2);

  const wf = createCascadeWavefront({
    spriteTexture: null,
    renderOrder: { ACTIVITY_POINTS: 8 },
    swmPointsMat: mockSwmMat,
    landmarks: [],
    spheres: [],
    hemiState: { L: true, R: false },
    regionHemi: { v1: { L: true, R: false }, v2: { L: true, R: false } },
    regionsById: { v1: regionGroup, v2: regionGroup },
    regionMetadataById: {
      v1: { color: '#38e8d6', meshes: { L: { centroid: [0, 0, 0] } } },
      v2: { color: '#ffd166', meshes: { L: { centroid: [20, 0, 0] } } },
    },
    tractsById: { ilf: { color: '#ff8844' } },
    tractContoursByGroup: { 'ilf:L': [profile] },
    tractGroupHemisphereVisible: () => true,
    lessonAllows: () => true,
    getLessonAnnotations: () => ({ markers: [] }),
    getMarkerObjectsById: () => ({}),
  });

  const catalog = {
    inspectablesById: {},
    entitiesById: {
      'region.v1': { id: 'region.v1', renderer: { kind: 'region', id: 'v1' } },
      'region.v2': { id: 'region.v2', renderer: { kind: 'region', id: 'v2' } },
      'tract.ilf': { id: 'tract.ilf', renderer: { kind: 'tract', id: 'ilf' } },
    },
  };

  wf.updateWavefront({
    stages: [
      { atMs: 0, targets: ['region.v1'] },
      { atMs: 100, targets: ['region.v2'] },
    ],
    catalog,
    lessonEntityOpacities: { 'region.v1': 1, 'region.v2': 1, 'tract.ilf': 1 },
    sample: {
      bridgeTransits: [
        { fromStageIndex: 0, toStageIndex: 1, bridgeRef: 'tract.ilf', progress: 0.5, intensity: 1 },
      ],
      regionWaves: [
        { stageIndex: 0, targetRef: 'region.v1:L', progress: 0.5, intensity: 1 },
      ],
    },
  });

  assert.ok(wf.bridgePoints.geometry.drawRange.count > 0, 'expected bridge wavefront dots');
  assert.ok(wf.wavePoints.geometry.drawRange.count > 0, 'expected region wavefront dots');
  assert.ok(wf.bridgePoints.geometry.drawRange.count <= MAX_CASCADE_BRIDGE_DOTS);
  assert.ok(wf.wavePoints.geometry.drawRange.count <= MAX_CASCADE_WAVE_DOTS);
  assert.equal(mockSwmMat.uniforms.uCascadeBoost.value, 1);

  regionMesh.geometry.dispose();
  regionMesh.material.dispose();
  wf.bridgePoints.geometry.dispose();
  wf.bridgePoints.material.dispose();
  wf.wavePoints.geometry.dispose();
  wf.wavePoints.material.dispose();
});

test('src/main.js preserves exact 12-child mniGroup.add(...) registration order', () => {
  // Collect mniGroup registrations in source order from src/main.js,
  // expanding createLabelLayer(...) using the exact mniGroup.add(...) calls in src/renderer/labels.js.
  const labelAdds = [...labelsSource.matchAll(/\bmniGroup\.add\(\s*([A-Za-z0-9_]+)\s*\)/g)]
    .map((match) => match[1]);
  assert.deepEqual(labelAdds, ['labelGroup', 'dynamicLabelGroup']);

  const mainRegistrations = [];
  const tokenPattern = /\bmniGroup\.add\(\s*([A-Za-z0-9_]+)\s*\)|\bcreateLabelLayer\s*\(\s*\{/g;
  for (const match of mainSource.matchAll(tokenPattern)) {
    if (match[1]) {
      mainRegistrations.push(match[1]);
    } else {
      mainRegistrations.push(...labelAdds);
    }
  }

  assert.deepEqual(mainRegistrations, [
    'brainGroup',
    'anteriorGroup',
    'markerGroup',
    'visualOverlayGroup',
    'labelGroup',
    'dynamicLabelGroup',
    'regionGroup',
    'fibreGroup',
    'tractGroup',
    'swmGroup',
    'cascadeBridgePoints',
    'cascadeWavePoints',
  ]);
  assert.equal(mainRegistrations.length, 12);
});

test('src/main.js guards every window.__view write with import.meta.env.DEV and keeps single mniGroup transform', () => {
  const lines = mainSource.split('\n');
  assert.match(mainSource, /mniGroup\.matrixAutoUpdate\s*=\s*false/);
  assert.match(mainSource, /mniGroup\.matrix\.copy\(sceneFromMni\)/);

  // Forward scan tracking brace depth inside `if (import.meta.env.DEV) { ... }` blocks,
  // plus single-line `if (import.meta.env.DEV)` statements and `import.meta.env.DEV ? ... : ...` ternaries.
  let devBlockDepth = 0;
  let inDevTernary = false;
  let totalViewRefs = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const hasViewRef = /\bwindow\.__view\b/.test(line);
    const startsDevBlock = /\bif\s*\(\s*import\.meta\.env\.DEV\s*\)\s*\{/.test(line);
    const hasInlineDevIf = /\bif\s*\(\s*import\.meta\.env\.DEV\s*\)\s+window\.__view\b/.test(line);
    const startsDevTernary = /\bimport\.meta\.env\.DEV\s*\?/.test(line)
      || (/\bimport\.meta\.env\.DEV\s*$/.test(line.trim()) && /^\s*\?/.test(lines[i + 1] ?? ''));

    if (startsDevTernary) inDevTernary = true;

    if (hasViewRef) {
      totalViewRefs++;
      const isGuarded = devBlockDepth > 0 || hasInlineDevIf || startsDevBlock || inDevTernary;
      assert.ok(isGuarded, `unguarded window.__view write at src/main.js:${i + 1}: ${line.trim()}`);
    }

    if (startsDevBlock) {
      devBlockDepth = 1;
      // Handle single-line `if (import.meta.env.DEV) { ... }`
      const afterBrace = line.slice(line.indexOf('{') + 1);
      for (const ch of afterBrace) {
        if (ch === '{') devBlockDepth++;
        else if (ch === '}') devBlockDepth = Math.max(0, devBlockDepth - 1);
      }
    } else if (devBlockDepth > 0) {
      for (const ch of line) {
        if (ch === '{') devBlockDepth++;
        else if (ch === '}') devBlockDepth = Math.max(0, devBlockDepth - 1);
      }
    }

    if (inDevTernary && /^\s*:\s*/.test(line)) {
      inDevTernary = false;
    }
  }

  assert.ok(totalViewRefs > 0, 'expected DEV-guarded window.__view references to exercise guard check');
});

test('createCameraController ignores motionless clicks and snapOrbitControls, and emits once on real user drag/wheel', () => {
  assert.match(mainSource, /\bcreateCameraController\s*\(/);
  assert.doesNotMatch(mainSource, /\bcontrols\.addEventListener\(\s*['"]start['"]/);

  const camera = new THREE.PerspectiveCamera(45, 1, 1, 5000);
  camera.position.set(210, 75, -195);
  const controls = new THREE.EventDispatcher();
  controls.object = camera;
  controls.target = new THREE.Vector3(0, 0, 0);
  controls.enableDamping = true;
  controls.autoRotate = false;
  controls.enabled = true;
  controls.enableRotate = true;
  controls.enablePan = true;
  controls.enableZoom = true;
  controls.touches = { ONE: 0, TWO: 0 };
  controls.update = () => {
    controls.dispatchEvent({ type: 'change' });
    return false;
  };

  let userEditCount = 0;
  const controller = createCameraController({
    camera,
    controls,
    onUserCameraEdit: () => { userEditCount++; },
  });

  controller.setTurntable(12);
  assert.equal(controller.turntableYielded, false);

  // Motionless click: start -> change without movement -> end emits 0 user edits.
  controls.dispatchEvent({ type: 'start' });
  controls.dispatchEvent({ type: 'change' });
  controls.dispatchEvent({ type: 'end' });
  assert.equal(userEditCount, 0);

  // Programmatic snapOrbitControls emits 0 user edits.
  snapOrbitControls(controls, [120, 40, -100], [5, 10, -5]);
  assert.equal(userEditCount, 0);

  // Real user drag/wheel: emits exactly 1 edit and yields turntable.
  controller.setTurntable(12);
  assert.equal(controller.turntableYielded, false);
  controls.dispatchEvent({ type: 'start' });
  camera.position.x += 12;
  controls.dispatchEvent({ type: 'change' });
  camera.position.y += 4;
  controls.dispatchEvent({ type: 'change' });
  controls.dispatchEvent({ type: 'end' });
  assert.equal(userEditCount, 1);
  assert.equal(controller.turntableYielded, true);

  controller.dispose();
});

test('createSceneFromMniMatrix preserves +1 determinant and canonical MNI RAS -> scene mapping', () => {
  const m = createSceneFromMniMatrix();
  assert.ok(Math.abs(m.determinant() - 1) < 1e-6, `expected det === +1, got ${m.determinant()}`);

  const origin = new THREE.Vector3(0, -17.5, 5).applyMatrix4(m);
  assert.ok(origin.distanceTo(new THREE.Vector3(0, 0, 0)) < 1e-6);

  const rightSuperior = new THREE.Vector3(10, -17.5, 15).applyMatrix4(m);
  assert.ok(rightSuperior.distanceTo(new THREE.Vector3(10, 10, 0)) < 1e-6);

  const anterior = new THREE.Vector3(0, -7.5, 5).applyMatrix4(m);
  assert.ok(anterior.distanceTo(new THREE.Vector3(0, 0, -10)) < 1e-6);
});

test('extracted renderer modules stay free of __view leaks and do not import src/main.js', () => {
  const modulePaths = [
    '../src/renderer/asset-loader.js',
    '../src/renderer/fibre-activity.js',
    '../src/renderer/visual-overlays.js',
    '../src/renderer/cascade-wavefront.js',
    '../src/renderer/material-controller.js',
    '../src/renderer/lesson-material-bindings.js',
    '../src/renderer/visibility-registry.js',
    '../src/renderer/fibre-layer.js',
    '../src/renderer/camera-controller.js',
  ];
  for (const relPath of modulePaths) {
    const source = fs.readFileSync(new URL(relPath, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /__view|__lesson|_brain-atlas\/lifecycle/, `${relPath} must not reference debug/lifecycle globals`);
    assert.doesNotMatch(source, /from\s+['"][^'"]*main\.js['"]/, `${relPath} must not import src/main.js`);
  }
});

test('DEV-only diagnostic interfaces stay omitted outside import.meta.env.DEV', () => {
  const fibre = createFibreActivity({
    tractGroup: new THREE.Group(),
    swmGroup: new THREE.Group(),
    SWM: { L: null, R: null },
    swmSourceIndices: { L: new Uint32Array(0), R: new Uint32Array(0) },
    swmLines: { L: null, R: null },
    swmContextLines: { L: null, R: null },
    swmDots: { L: null, R: null },
    renderOrder: { ACTIVITY_POINTS: 8, SWM_LINES: 3 },
    spriteTexture: null,
    hemiState: { L: true, R: true },
    tractHemi: {},
    tractsById: {},
    tractActivityById: {},
    tractStartIsAByProfile: new WeakMap(),
    flows: [],
    anteriorPointCount: 26,
    opticalRaysGroup: new THREE.Group(),
    updateOpticalFlow: () => {},
    getPlaybackState: () => ({ flow: false, speed: 70, settled: true }),
    isReducedMotion: () => false,
    getLessonVisibilityActive: () => false,
    getLessonEntityOpacities: () => ({}),
    lessonAllows: () => true,
    isOutgoingEntityDuringTransition: () => false,
    isVisibilityTransitionActive: () => false,
    getFibreEndpointIndex: () => null,
    getSwmAllCoords: () => null,
    getTractActivityMeta: () => null,
    applyLessonMaterialOpacity: () => {},
    bumpLabelGeometryRevision: () => {},
    updateFibreFilterStatus: () => {},
    syncFibreFilterControls: () => {},
    onFilterRebuilt: () => {},
    requestRender: () => {},
  });
  for (const key of [
    'getAssociationDiagnostics',
    'swmModelTime',
    'fibreFilterResult',
    'fibreFilterLastRebuildMs',
    'selectedAssociationContours',
    'eligibleAssociationContours',
    'selectedSwmContours',
  ]) {
    assert.equal(key in fibre, false, `expected ${key} to be omitted outside DEV`);
  }
  fibre.tractImpulseGeo.dispose();
  fibre.tractImpulsePoints.material.dispose();
  fibre.swmGeo.dispose();
  fibre.swmPointsMat.dispose();
});
