import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

import {
  createAssociationImpulseEngine,
  updateAssociationEventPool,
} from '../src/activity/association-impulses.js';
import { assetUrl } from '../src/asset-fetch.js';
import {
  decodeOrFibres,
  decodeSwmFibres,
  decodeTractFibres,
} from '../src/fibre-binary.js';
import {
  writeFilteredFlatEndpointPositions,
  writeFilteredFlatLineSegments,
} from '../src/fibre-endpoint-filter.js';
import { createLessonCatalog } from '../src/lesson/catalog.js';
import { applySceneCommands } from '../src/lesson/commands.js';
import { schemaErrorsToDiagnostics } from '../src/lesson/diagnostics.js';
import { parseLesson } from '../src/lesson/parse-lesson.js';
import { normalizeSceneSnapshot } from '../src/lesson/scene-state.js';
import { compileSchema } from '../src/lesson/schema-validator.js';
import { validateSceneCommand } from '../src/lesson/schemas.js';
import { createAnatomyPicker } from '../src/renderer/picking.js';
import {
  buildCustomFibreFilterCommand,
  buildDisplayOnlyFibreFilterCommand,
  createPanelBridge,
  snapOrbitControls,
} from '../src/renderer/panel-bridge.js';
import { createAnatomyDetailViewModel } from '../src/ui/anatomy-inspector.js';
import { createFidelityViewModel } from '../src/ui/fidelity-view-model.js';
import { markdownToViewModel } from '../src/ui/markdown-view-model.js';
import {
  createSceneNavigationState,
  updateSceneFromScroll,
} from '../src/ui/scene-navigation.js';
import { goBuildEnvironment } from '../scripts/build-standalone.mjs';
import { parseObjMesh } from '../scripts/pack-binary-assets.mjs';
import {
  extractExactTagObject,
  ghEditReleaseArguments,
} from '../scripts/publish-standalone-release.mjs';
import { resolvePrivateCheckPaths } from '../vite.config.js';

function loadCatalog() {
  return createLessonCatalog(
    JSON.parse(fs.readFileSync('public/data/entities.json', 'utf8')),
    JSON.parse(fs.readFileSync('public/data/fidelity.json', 'utf8')),
    JSON.parse(fs.readFileSync('public/data/fibre_filter_presets.json', 'utf8')),
  );
}

test('validateSceneCommand rejects Object.prototype property names', () => {
  for (const type of ['toString', 'valueOf', 'constructor', '__proto__', 'hasOwnProperty']) {
    const diagnostics = validateSceneCommand({ type });
    assert.equal(diagnostics.length, 1, `expected unknown command diagnostic for ${type}`);
    assert.equal(diagnostics[0].code, 'scene.command.unknown');
  }
});

test('catalog lookups reject Object.prototype key "constructor" cleanly', () => {
  const catalog = loadCatalog();
  assert.throws(
    () => normalizeSceneSnapshot({
      id: 'scene-1',
      visual: 'atlas',
      camera: 'constructor',
      show: ['layer.cortex'],
      controls: { mode: 'guided' },
      layout: 'dominant',
    }, catalog),
    (error) => error.name === 'LessonContractError'
      && error.diagnostics.some((d) => d.code === 'scene.semantic.unknown-camera'),
  );
  assert.throws(
    () => normalizeSceneSnapshot({
      id: 'scene-2',
      visual: 'atlas',
      camera: 'home',
      show: ['layer.cortex'],
      fibreFilter: { preset: 'constructor', mode: 'all', setA: [], setB: [] },
      controls: { mode: 'guided' },
      layout: 'dominant',
    }, catalog),
    (error) => error.name === 'LessonContractError'
      && error.diagnostics.some((d) => d.code === 'scene.semantic.unknown-fibre-filter-preset'),
  );
  assert.throws(
    () => createFidelityViewModel({ fidelityIds: ['constructor'], entityIds: ['constructor'] }, catalog),
    /unknown fidelity record: constructor/,
  );
  assert.throws(
    () => createAnatomyDetailViewModel('constructor', catalog),
    /unknown inspectable: constructor/,
  );
});

test('parseLesson returns structured diagnostics instead of throwing on visuals: [null]', () => {
  const catalog = loadCatalog();
  const source = [
    '---',
    'schema: 2',
    'title: Broken visuals',
    'visuals:',
    '  - ',
    '---',
    '',
    '# Intro',
    '',
    '```atlas-scene',
    'id: s1',
    'visual: atlas',
    'camera: home',
    'show: [layer.cortex]',
    'controls: { mode: guided }',
    'layout: dominant',
    '```',
    '',
    'Body text.',
  ].join('\n');
  const result = parseLesson(source, catalog);
  assert.equal(result.ok, false);
  assert.ok(result.diagnostics.length > 0);
});

test('cross-scene Markdown handles >, unclosed code fences, nested defs, first-wins, and __proto__', () => {
  const catalog = loadCatalog();
  const source = [
    '---',
    'schema: 2',
    'title: Reference edge cases',
    '---',
    '',
    '[shared]: https://first.example/a>b "First"',
    '[shared]: https://second.example/ignored "Second"',
    '[__proto__]: https://proto.example/safe',
    '',
    '```atlas-scene',
    'id: s1',
    'visual: atlas',
    'camera: home',
    'show: [layer.cortex]',
    'controls: { mode: guided }',
    'layout: dominant',
    '```',
    '',
    'Link [with angle][shared] and [proto][__proto__].',
    '',
    '> [nested]: https://nested.example/inside-quote',
    '',
    'See [nested ref][nested].',
    '',
    '```',
    'unclosed code fence at end of scene',
  ].join('\n');
  const parsed = parseLesson(source, catalog);
  assert.equal(parsed.ok, true, JSON.stringify(parsed.diagnostics));
  assert.equal(Object.hasOwn(parsed.value.markdownDefinitions, '__proto__'), true);
  assert.equal(parsed.value.markdownDefinitions.shared.url, 'https://first.example/a>b');

  const model = markdownToViewModel(parsed.value.scenes[0].proseMarkdown, {
    definitions: parsed.value.markdownDefinitions,
  });
  const links = [];
  const collect = (node) => {
    if (node.type === 'link') links.push(node.url);
    for (const child of node.children ?? []) collect(child);
  };
  collect(model);
  assert.deepEqual(links, [
    'https://first.example/a>b',
    'https://proto.example/safe',
    'https://nested.example/inside-quote',
  ]);
});

test('applySceneCommands validates input snapshot and rejects invalid commands before scene.replace', () => {
  const catalog = loadCatalog();
  const valid = normalizeSceneSnapshot({
    id: 'base',
    visual: 'atlas',
    camera: 'home',
    show: ['layer.cortex'],
    controls: { mode: 'explore' },
    layout: 'dominant',
  }, catalog);

  assert.throws(
    () => applySceneCommands({ broken: true }, [{ type: 'cutaway.set', position: 10 }], catalog),
    (error) => error.name === 'LessonContractError',
  );
  assert.throws(
    () => applySceneCommands(valid, [
      { type: 'hemispheres.set-entity', entity: 'layer.cortex', L: true, R: false },
      { type: 'scene.replace', snapshot: valid },
    ], catalog),
    (error) => error.name === 'LessonContractError'
      && error.diagnostics.some((d) => d.code === 'scene.semantic.unsupported-hemisphere-filter'),
  );
});

test('binary fibre codecs and flat writers reject invalid counts, scales, overlaps, and short buffers', () => {
  assert.throws(
    () => decodeOrFibres({ format: 'int16-ras-mm', n: -1, np: 4, scale: 0.01 }, new ArrayBuffer(0)),
    RangeError,
  );
  assert.throws(
    () => decodeSwmFibres({ format: 'int16-ras-mm', n: 1, np: 2, scale: Number.NaN }, new ArrayBuffer(16)),
    RangeError,
  );
  assert.throws(
    () => decodeTractFibres({
      format: 'int16-ras-mm',
      scale: 0.1,
      tracts: [{ id: 'ilf', np: 2, counts: { L: 1, R: 1 }, offsets: { L: 0, R: 1 } }],
    }, new ArrayBuffer(24)),
    /overlaps/,
  );

  const coords = new Float32Array(6);
  const mask = new Uint8Array([1, 1]);
  const target = new Float32Array(24);
  assert.throws(() => writeFilteredFlatLineSegments(coords, 2, 2, mask, target), RangeError);
  assert.throws(() => writeFilteredFlatEndpointPositions(coords, 2, 0, mask, target), TypeError);
});

test('association impulse engine rejects non-finite targetTime and handles empty contour groups', () => {
  const engine = createAssociationImpulseEngine({
    groups: [{ groupId: 'ilf:L', tractId: 'ilf', hemi: 'L', probabilityAToB: 0.5 }],
  });
  assert.throws(() => engine.advanceTo(Number.NaN), TypeError);
  assert.throws(() => engine.advanceTo(Number.POSITIVE_INFINITY), TypeError);

  const pool = updateAssociationEventPool([], [
    { time: 0.1, groupId: 'ilf:L', aToB: true, contourUnit: 0.5, speedMmPerDisplaySecond: 40 },
  ], 0.2, { contoursByGroup: { 'ilf:L': [] } });
  assert.equal(pool.active.length, 0);
  assert.equal(pool.dropped, 1);
});

test('scene navigation handles upward scroll on resumed lesson and rejects non-finite viewportHeight', () => {
  const resumed = createSceneNavigationState(4, 2, { hasEntryScene: true, initialScrollY: 2000 });
  const scrolledUp = updateSceneFromScroll(resumed, {
    anchorTops: [-1200, -400, 700, 1500],
    viewportHeight: 1000,
    scrollY: 1800,
  });
  assert.equal(scrolledUp.activeIndex, 1);
  assert.equal(scrolledUp.lastReason, 'scroll-backward');

  assert.throws(
    () => updateSceneFromScroll(resumed, {
      anchorTops: [0, 100, 200, 300],
      viewportHeight: Number.POSITIVE_INFINITY,
      scrollY: 0,
    }),
    TypeError,
  );
});

test('schema-validator and diagnostics guard prototype formats, invalid schemas, NaN, and JSON Pointers', () => {
  assert.throws(() => compileSchema({ type: 'string', format: 'toString' }, {}), /unknown JSON Schema format/);
  assert.throws(() => compileSchema({ type: 'bogus' }), /unsupported JSON Schema type/);
  assert.throws(() => compileSchema({ type: 'object', additionalProperties: 42 }), TypeError);

  const uniqueArr = compileSchema({ type: 'array', uniqueItems: true });
  assert.equal(uniqueArr([{ x: 1 }, Number.NaN, Number.NaN]), false);

  const diags = schemaErrorsToDiagnostics('scene', [{
    instancePath: '/hemispheres/entities',
    keyword: 'additionalProperties',
    message: 'must NOT have additional properties',
    params: { additionalProperty: 'a/b~c' },
  }]);
  assert.equal(diags[0].path, '/hemispheres/entities/a~1b~0c');
});

test('vite private-source path resolver blocks protocol-relative URLs and preserves /@fs/ POSIX root', () => {
  assert.equal(resolvePrivateCheckPaths('//data-local/secret.json', '/repo', '/repo/public'), null);
  assert.deepEqual(
    resolvePrivateCheckPaths('/@fs/Users/hays/Projects/brain-atlas/data-local/x', '/repo', '/repo/public'),
    ['/Users/hays/Projects/brain-atlas/data-local/x'],
  );
});

test('release publisher helpers handle prefix-matching tag arrays and preserve generated notes on publish', () => {
  const exact = extractExactTagObject([
    { ref: 'refs/tags/v1.0.0-beta', object: { type: 'commit', sha: 'a'.repeat(40) } },
    { ref: 'refs/tags/v1.0.0', object: { type: 'commit', sha: 'b'.repeat(40) } },
  ], 'v1.0.0');
  assert.equal(exact?.sha, 'b'.repeat(40));
  assert.equal(
    extractExactTagObject([{ ref: 'refs/tags/v1.0.0-rc1', object: { type: 'commit', sha: 'c'.repeat(40) } }], 'v1.0.0'),
    null,
  );

  const argsWithoutNotes = ghEditReleaseArguments({
    repo: 'brain-atlas/brain-atlas.github.io',
    tag: 'v1.0.0',
    sha: 'a'.repeat(40),
    title: 'Brain Atlas v1.0.0',
    prerelease: false,
    latest: true,
    publish: true,
  });
  assert.equal(argsWithoutNotes.includes('--notes-file'), false);
  assert.equal(argsWithoutNotes.includes('--draft=false'), true);
});

test('parseObjMesh rejects out-of-bounds face indices and non-integer tokens', () => {
  assert.throws(
    () => parseObjMesh('v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 4\n', 'oob.obj'),
    /out of bounds/,
  );
  assert.throws(
    () => parseObjMesh('v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1abc 2 3\n', 'badtoken.obj'),
    /invalid face index/,
  );
});

test('assetUrl normalizes leading ./ and goBuildEnvironment deduplicates case-insensitive CGO_ENABLED', () => {
  assert.equal(assetUrl('./data/entities.json'), assetUrl('data/entities.json'));
  const env = goBuildEnvironment({ cgo_enabled: '1', PATH: '/bin' });
  assert.equal(env.CGO_ENABLED, '0');
  assert.equal('cgo_enabled' in env, false);
});

test('snapOrbitControls drains pending damping deltas before snapping to destination pose', () => {
  const camera = new THREE.PerspectiveCamera(45, 1, 1, 5000);
  camera.position.set(210, 75, -195);
  const controls = new OrbitControls(camera, null);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.target.set(0, 0, 0);
  controls.update();

  // Introduce pending damping momentum without draining it completely.
  controls.rotateLeft(0.5);
  controls.rotateUp(0.3);

  const destinationPosition = [0, 30, 350];
  const destinationTarget = [12, -8, 4];
  snapOrbitControls(controls, destinationPosition, destinationTarget);

  assert.equal(controls.enableDamping, true);
  assert.deepEqual(controls.target.toArray(), destinationTarget);
  destinationPosition.forEach((coord, axis) => {
    assert.ok(Math.abs(camera.position.toArray()[axis] - coord) < 1e-6);
  });

  // Subsequent update must not drift from leftover damping deltas.
  controls.update();
  destinationPosition.forEach((coord, axis) => {
    assert.ok(Math.abs(camera.position.toArray()[axis] - coord) < 1e-6);
  });
  assert.deepEqual(controls.target.toArray(), destinationTarget);
});

test('createAnatomyPicker preserves geometry notifications across configure() generation bumps', async () => {
  const catalog = loadCatalog();
  const domElement = {
    style: {},
    addEventListener() {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 100 }),
  };
  const picker = createAnatomyPicker({
    domElement,
    scene: new THREE.Scene(),
    camera: new THREE.PerspectiveCamera(45, 1, 1, 5000),
    boundsCache: new WeakMap(),
    objectIsRendered: () => true,
    isSuspended: () => false,
    getInspectableObjects: () => [],
    getInspectableGeometryIds: () => [],
    setMaterialFactor: () => {},
    requestRender: () => {},
  });

  let gen1Calls = 0;
  let gen2Calls = 0;
  picker.configure(catalog);
  picker.setGeometryHandler(() => { gen1Calls++; });
  picker.notifyGeometryChanged();

  // Reconfigure before microtask flushes, then schedule another notification in the new generation.
  picker.configure(catalog);
  picker.setGeometryHandler(() => { gen2Calls++; });
  picker.notifyGeometryChanged();
  picker.notifyGeometryChanged();

  await Promise.resolve();
  assert.equal(gen1Calls, 0);
  assert.equal(gen2Calls, 1);

  // Subsequent notifications in the same generation still fire after queue clears.
  picker.notifyGeometryChanged();
  await Promise.resolve();
  assert.equal(gen2Calls, 2);
});

test('panel-bridge fibre-filter command builders and rule-based edit transitions stay schema-valid', () => {
  const catalog = loadCatalog();
  const baseRules = [
    {
      target: 'tract.vof',
      mode: 'touches-any',
      setA: ['region.v4v'],
      setB: [],
    },
  ];
  const ruleSnapshot = normalizeSceneSnapshot({
    id: 'rule-scene',
    visual: 'atlas',
    camera: 'home',
    show: ['layer.cortex', 'tract.vof', 'region.v4v'],
    fibreFilter: {
      preset: null,
      mode: 'all',
      setA: [],
      setB: [],
      display: 'isolate',
      contextOpacity: 0.22,
      combine: 'and',
      rules: baseRules,
    },
    controls: { mode: 'guided' },
    layout: 'dominant',
  }, catalog);

  // 1. Display-only command builder preserves rules and combine operator.
  const displayCmd = buildDisplayOnlyFibreFilterCommand(ruleSnapshot.fibreFilter, 'highlight');
  assert.deepEqual(validateSceneCommand(displayCmd), []);
  const afterDisplay = applySceneCommands(ruleSnapshot, [displayCmd], catalog);
  assert.equal(afterDisplay.fibreFilter.display, 'highlight');
  assert.equal(afterDisplay.fibreFilter.contextOpacity, 0.22);
  assert.equal(afterDisplay.fibreFilter.combine, 'and');
  assert.deepEqual(afterDisplay.fibreFilter.rules, baseRules);

  // 2. Explicit custom mode/set edit clears rules and resets combine to 'or'.
  const customCmd = buildCustomFibreFilterCommand({
    mode: 'touches-any',
    setA: ['region.v4v'],
    setB: [],
    display: 'highlight',
    contextOpacity: 0.22,
  });
  assert.deepEqual(validateSceneCommand(customCmd), []);
  const afterCustom = applySceneCommands(afterDisplay, [customCmd], catalog);
  assert.equal(afterCustom.fibreFilter.mode, 'touches-any');
  assert.deepEqual(afterCustom.fibreFilter.setA, ['region.v4v']);
  assert.equal(afterCustom.fibreFilter.combine, 'or');
  assert.deepEqual(afterCustom.fibreFilter.rules, []);

  // 3. Full createPanelBridge event wiring test over a projected rule-based v5 filter.
  const makeStubElement = (id) => {
    const listeners = new Map();
    const classSet = new Set();
    const el = {
      id,
      value: '',
      textContent: '',
      hidden: false,
      disabled: false,
      open: false,
      options: [],
      dataset: {},
      classList: {
        add: (...names) => names.forEach((n) => classSet.add(n)),
        remove: (...names) => names.forEach((n) => classSet.delete(n)),
        toggle: (n, force) => {
          const on = force === undefined ? !classSet.has(n) : Boolean(force);
          if (on) classSet.add(n);
          else classSet.delete(n);
        },
      },
      get selectedOptions() {
        return el.options.filter((opt) => opt.selected);
      },
      replaceChildren(...items) {
        el.options = items;
      },
      addEventListener(type, handler) {
        const list = listeners.get(type) ?? [];
        list.push(handler);
        listeners.set(type, list);
      },
      dispatch(type) {
        for (const handler of listeners.get(type) ?? []) {
          handler({ target: el, currentTarget: el });
        }
      },
    };
    return el;
  };

  const elements = new Map();
  for (const id of [
    'fibre-filter-preset',
    'fibre-filter-mode',
    'fibre-filter-display',
    'fibre-filter-set-a',
    'fibre-filter-set-b',
    'fibre-filter-set-a-wrap',
    'fibre-filter-set-b-wrap',
    'fibre-filter-selection-help',
    'fibre-filter-summary',
    'viewer-full-controls',
    'viewer-empty-state',
    'play',
    'playGlyph',
    'playTxt',
    'speed',
    'speedV',
    'clip',
    'clipV',
    'tissue',
    'tissueV',
    'spin',
    'reset',
  ]) {
    elements.set(id, makeStubElement(id));
  }

  const savedDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const savedOption = Object.getOwnPropertyDescriptor(globalThis, 'Option');
  const savedRaf = Object.getOwnPropertyDescriptor(globalThis, 'requestAnimationFrame');
  try {
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      writable: true,
      value: {
        getElementById: (id) => elements.get(id) ?? null,
        querySelectorAll: () => [],
      },
    });
    Object.defineProperty(globalThis, 'Option', {
      configurable: true,
      writable: true,
      value: class StubOption {
        constructor(label, value) {
          this.textContent = label;
          this.label = label;
          this.value = value;
          this.selected = false;
          this.title = '';
        }
      },
    });
    Object.defineProperty(globalThis, 'requestAnimationFrame', {
      configurable: true,
      writable: true,
      value: (fn) => fn(),
    });

    const bridge = createPanelBridge({
      stage: { getBoundingClientRect: () => ({ width: 800, height: 600 }) },
      camera: new THREE.PerspectiveCamera(45, 1, 1, 5000),
      controls: new OrbitControls(new THREE.PerspectiveCamera(45, 1, 1, 5000)),
      homePosition: new THREE.Vector3(0, 0, 300),
      hemiState: { L: true, R: true },
      regionHemi: {},
      tractHemi: {},
      regionsById: {},
      labelGroup: { visible: false },
      regionMeshFailures: new Set(),
      loadRegionMeshes: () => {},
      applyHemi: () => {},
      isReducedMotion: () => false,
      getPlaybackState: () => ({ flow: true, settled: false, speed: 70 }),
    });

    const dispatched = [];
    bridge.configureCatalog(catalog);
    bridge.setExploreCommandHandler((commands) => dispatched.push(...commands));
    bridge.projectExplorePanel({
      entities: { 'layer.cortex': { visible: true, L: true, R: true } },
      globalHemispheres: { L: true, R: true },
      fibreFilter: ruleSnapshot.fibreFilter,
      cutaway: { position: 0 },
      material: { tissueOpacity: 0.16 },
      playback: { playing: true, settled: false, speed: 70 },
    });

    // Display-only change keeps rules and combine.
    elements.get('fibre-filter-display').value = 'highlight';
    elements.get('fibre-filter-display').dispatch('change');
    assert.equal(dispatched.length, 1);
    assert.deepEqual(validateSceneCommand(dispatched[0]), []);
    const afterBridgeDisplay = applySceneCommands(ruleSnapshot, [dispatched[0]], catalog);
    assert.equal(afterBridgeDisplay.fibreFilter.display, 'highlight');
    assert.equal(afterBridgeDisplay.fibreFilter.combine, 'and');
    assert.deepEqual(afterBridgeDisplay.fibreFilter.rules, baseRules);

    // Explicit mode change from rule-based filter clears rules and resets combine to 'or'.
    dispatched.length = 0;
    elements.get('fibre-filter-mode').value = 'touches-any';
    elements.get('fibre-filter-mode').dispatch('change');
    assert.equal(dispatched.length, 1);
    assert.deepEqual(validateSceneCommand(dispatched[0]), []);
    const afterBridgeMode = applySceneCommands(afterBridgeDisplay, [dispatched[0]], catalog);
    assert.equal(afterBridgeMode.fibreFilter.mode, 'touches-any');
    assert.equal(afterBridgeMode.fibreFilter.combine, 'or');
    assert.deepEqual(afterBridgeMode.fibreFilter.rules, []);
    assert.ok(afterBridgeMode.fibreFilter.setA.length > 0);
  } finally {
    if (savedDocument) Object.defineProperty(globalThis, 'document', savedDocument);
    else delete globalThis.document;
    if (savedOption) Object.defineProperty(globalThis, 'Option', savedOption);
    else delete globalThis.Option;
    if (savedRaf) Object.defineProperty(globalThis, 'requestAnimationFrame', savedRaf);
    else delete globalThis.requestAnimationFrame;
  }
});
