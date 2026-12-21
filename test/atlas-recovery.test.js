import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

import { createLessonCatalog } from '../src/lesson/catalog.js';
import { createAtlasExploreSnapshot, createExplorePanelModel } from '../src/ui/explore-session.js';
import { createSavedViewsController } from '../src/app/saved-views-dom.js';
import { createAssistantPanel } from '../src/ui/assistant-panel.js';
import {
  captureTrustedAtlasSnapshot,
  reconcileUnsynchronizedCameraEdit,
  restoreAtlasAfterLessonEntryFailure,
} from '../src/ui/atlas-recovery.js';
import {
  reparentExploreNodesToAtlas,
  restoreExploreNodes,
} from '../src/app/workspace-controller.js';
import { readAtlasState, writeAtlasState } from '../src/ui/atlas-storage.js';
import { readSavedViews } from '../src/ui/atlas-saved-views.js';
import {
  bindOrbitUserCameraEdit,
  runCameraButtonEdit,
  snapOrbitControls,
} from '../src/renderer/panel-bridge.js';
import { captureAtlasSnapshot } from '../src/ui/workspace-session.js';

const ROOT_DIR = fileURLToPath(new URL('..', import.meta.url));

function loadRealCatalog() {
  const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(ROOT_DIR, rel), 'utf8'));
  return createLessonCatalog(
    readJson('public/data/entities.json'),
    readJson('public/data/fidelity.json'),
    readJson('public/data/fibre_filter_presets.json'),
    readJson('public/data/julich_regions.json'),
  );
}

const CATALOG = loadRealCatalog();

function createMemoryStorage() {
  const data = new Map();
  return {
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => { data.set(k, String(v)); },
    removeItem: (k) => { data.delete(k); },
    get size() { return data.size; },
    entries: () => [...data.entries()],
  };
}

class FakeElement {
  constructor(tagName, ownerDocument) {
    this.tagName = String(tagName).toUpperCase();
    this.ownerDocument = ownerDocument;
    this._id = '';
    this.className = '';
    this.attributes = new Map();
    this.children = [];
    this.parentNode = null;
    this.listeners = new Map();
    this.disabled = false;
    this.hidden = false;
    this.open = false;
    this.value = '';
    this.selected = false;
    this.multiple = false;
    this.type = '';
    this.href = '';
    this.target = '';
    this.rel = '';
    this.files = [];
    this._textContent = '';
  }

  get id() { return this._id; }
  set id(val) {
    const next = String(val ?? '');
    if (this._id && this.ownerDocument._byId.get(this._id) === this) {
      this.ownerDocument._byId.delete(this._id);
    }
    this._id = next;
    if (next) this.ownerDocument._byId.set(next, this);
  }

  get textContent() {
    if (this.children.length === 0) return this._textContent;
    return `${this._textContent}${this.children.map((c) => c.textContent).join('')}`;
  }
  set textContent(val) {
    this._textContent = String(val ?? '');
    this.children = [];
  }

  setAttribute(name, value) {
    const str = String(value);
    this.attributes.set(name, str);
    if (name === 'id') this.id = str;
    if (name === 'open') this.open = true;
  }
  getAttribute(name) { return this.attributes.has(name) ? this.attributes.get(name) : null; }
  hasAttribute(name) { return this.attributes.has(name); }
  removeAttribute(name) {
    this.attributes.delete(name);
    if (name === 'open') this.open = false;
  }

  append(...nodes) {
    for (const child of nodes) {
      if (child instanceof FakeElement) {
        child.parentNode = this;
        this.children.push(child);
      } else {
        this._textContent += String(child);
      }
    }
  }
  replaceChildren(...nodes) {
    this.children = [];
    this._textContent = '';
    this.append(...nodes);
  }
  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(fn);
  }
  removeEventListener(type, fn) {
    const list = this.listeners.get(type);
    if (!list) return;
    const idx = list.indexOf(fn);
    if (idx >= 0) list.splice(idx, 1);
  }
  dispatchEvent(eventOrType) {
    const event = typeof eventOrType === 'string' ? { type: eventOrType } : eventOrType;
    if (!event.target) event.target = this;
    for (const fn of [...(this.listeners.get(event.type) ?? [])]) {
      fn(event);
    }
  }
  click() {
    this.dispatchEvent({ type: 'click', target: this, preventDefault() {}, stopPropagation() {} });
  }
  focus() {}
  showModal() { this.open = true; this.setAttribute('open', ''); }
  close() { this.open = false; this.removeAttribute('open'); this.dispatchEvent('close'); }
}

class FakeDocument {
  constructor() { this._byId = new Map(); }
  createElement(tag) { return new FakeElement(tag, this); }
  getElementById(id) { return this._byId.get(id) ?? null; }
}

function createFakeOrbitElement() {
  const listeners = new Map();
  const docListeners = new Map();
  const ownerDoc = {
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      docListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      docListeners.get(type)?.delete(fn);
    },
    dispatchEvent(event) {
      const ev = { preventDefault() {}, stopPropagation() {}, ...event };
      for (const fn of [...(docListeners.get(ev.type) ?? [])]) fn.call(ownerDoc, ev);
    },
  };
  const target = {
    clientWidth: 800,
    clientHeight: 600,
    style: {},
    ownerDocument: ownerDoc,
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatchEvent(event) {
      const ev = { preventDefault() {}, stopPropagation() {}, ...event };
      for (const fn of [...(listeners.get(ev.type) ?? [])]) fn.call(target, ev);
    },
    setPointerCapture() {},
    releasePointerCapture() {},
    getRootNode() { return ownerDoc; },
  };
  return { element: target, ownerDoc };
}

function installFakeDom(ids) {
  const doc = new FakeDocument();
  const elements = {};
  for (const id of ids) {
    const el = doc.createElement(id.includes('dialog') || id.includes('drawer') ? 'dialog' : 'div');
    el.id = id;
    elements[id] = el;
  }
  const prevDoc = globalThis.document;
  globalThis.document = doc;
  return {
    doc,
    elements,
    restore() {
      globalThis.document = prevDoc;
    },
  };
}

function makeSnapshot({ position, target = [0, 0, 0], cutaway }) {
  const base = createAtlasExploreSnapshot(CATALOG);
  return captureAtlasSnapshot(
    {
      ...base,
      cutaway: { ...base.cutaway, position: cutaway },
    },
    { position, target },
    CATALOG,
  );
}

async function flushMicrotasks() {
  for (let i = 0; i < 4; i += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

function createMockRuntime(chatMessagesOut) {
  let state = 'idle';
  return {
    createBrowserLlmRuntime({ onProgress } = {}) {
      return {
        async load() {
          state = 'ready';
          onProgress?.({ phase: 'ready', modelId: 'qwen3-1.7b', resolvedDevice: 'cpu', progress: 100 });
        },
        async *chat(messages, opts = {}) {
          chatMessagesOut.push(messages);
          const chunk = { delta: 'Synced explanation.', done: false };
          opts.onChunk?.(chunk);
          yield chunk;
          yield { delta: '', done: true };
        },
        async generateStructured() {
          return { value: { commands: [], explanation: '' }, rawText: '{}' };
        },
        abort() {},
        async unload() { state = 'idle'; },
        async unloadForContextLoss() { state = 'idle'; },
        getStatus() {
          return Object.freeze({
            state,
            modelId: state === 'ready' ? 'qwen3-1.7b' : null,
            executionMode: 'cpu',
            requestedExecutionMode: 'cpu',
            resolvedDevice: 'cpu',
            loadMs: 10,
            lastError: null,
          });
        },
      };
    },
  };
}

test('1. Drag and wheel after rejected Create or Undo reconcile trusted filters across renderer, controls, fidelity, Explain, and storage', async () => {
  for (const kind of ['global', 'scene']) {
    for (const scenario of ['create-rejected', 'undo-rejected']) {
      for (const gesture of ['drag', 'wheel']) {
        const storage = createMemoryStorage();
        const trustedSnapshot = scenario === 'create-rejected'
          ? makeSnapshot({ position: [100, 20, 200], cutaway: 0 })
          : makeSnapshot({ position: [0, 30, 350], cutaway: 50 });
        const untrustedPose = scenario === 'create-rejected' ? [0, 30, 350] : [100, 20, 200];
        const untrustedCutaway = scenario === 'create-rejected' ? 50 : 0;

        const camera = new THREE.PerspectiveCamera(45, 4 / 3, 1, 5000);
        camera.position.fromArray(untrustedPose);
        const { element, ownerDoc } = createFakeOrbitElement();
        const controls = new OrbitControls(camera, element);
        controls.enableDamping = false;
        controls.target.set(0, 0, 0);
        controls.update();

        let renderedCutaway = untrustedCutaway;
        let panelCutaway = untrustedCutaway;
        let fidelityCutaway = untrustedCutaway;
        let activeSnapshot = trustedSnapshot;
        let unsynchronized = trustedSnapshot;
        let suppressDepth = 0;
        let saveCount = 0;

        const rendererAdapter = {
          captureRenderedCamera: () => ({
            position: camera.position.toArray(),
            target: controls.target.toArray(),
          }),
          apply(snap) {
            renderedCutaway = snap.cutaway.position;
            snapOrbitControls(controls, snap.camera.position, snap.camera.target);
          },
          syncExplorePanel(model) {
            panelCutaway = model.cutaway.position;
          },
        };

        const flushSave = () => {
          if (kind !== 'global') return;
          const snap = captureTrustedAtlasSnapshot({
            unsynchronizedTrustedSnapshot: unsynchronized,
            baseSnapshot: activeSnapshot,
            rendererAdapter,
            catalog: CATALOG,
          });
          activeSnapshot = snap;
          writeAtlasState(() => storage, snap, CATALOG);
          saveCount += 1;
        };

        const tracker = bindOrbitUserCameraEdit(controls, {
          onUserCameraEdit() {
            const outcome = reconcileUnsynchronizedCameraEdit({
              unsynchronizedTrustedSnapshot: unsynchronized,
              rendererAdapter,
              catalog: CATALOG,
              createExplorePanelModel,
              renderExploreFidelity(snap) { fidelityCutaway = snap.cutaway.position; },
              onSuppressStart: () => { suppressDepth += 1; },
              onSuppressEnd: () => { suppressDepth = Math.max(0, suppressDepth - 1); },
            });
            assert.equal(outcome.reconciled, true);
            activeSnapshot = outcome.snapshot;
            unsynchronized = null;
            flushSave();
          },
        });
        controls.addEventListener('change', () => {
          if (suppressDepth === 0 && !unsynchronized) flushSave();
        });

        const chatMessages = [];
        const dom = installFakeDom([
          'assistant-trigger',
          'assistant-drawer',
          'assistant-drawer-close',
          'assistant-drawer-body',
        ]);
        try {
          const panel = createAssistantPanel({
            document: dom.doc,
            navigator: {},
            WebAssembly: {},
            getSnapshot: () => captureTrustedAtlasSnapshot({
              unsynchronizedTrustedSnapshot: unsynchronized,
              baseSnapshot: activeSnapshot,
              rendererAdapter,
              catalog: CATALOG,
            }),
            getCatalog: () => CATALOG,
            isGlobalAtlas: () => kind === 'global',
            isViewSynchronized: () => unsynchronized === null,
            canEditView: () => true,
            loadRuntimeModule: async () => createMockRuntime(chatMessages),
          });
          dom.doc.getElementById('assistant-load-mirror').click();
          await flushMicrotasks();
          assert.equal(dom.doc.getElementById('assistant-run-explain').disabled, true);

          if (gesture === 'drag') {
            element.dispatchEvent({ type: 'pointerdown', pointerType: 'mouse', pointerId: 1, button: 0, clientX: 400, clientY: 300 });
            ownerDoc.dispatchEvent({ type: 'pointermove', pointerType: 'mouse', pointerId: 1, clientX: 470, clientY: 300 });
            ownerDoc.dispatchEvent({ type: 'pointerup', pointerType: 'mouse', pointerId: 1, clientX: 470, clientY: 300 });
          } else {
            element.dispatchEvent({ type: 'wheel', clientX: 400, clientY: 300, deltaY: 120, deltaMode: 0 });
          }

          assert.equal(unsynchronized, null);
          assert.equal(suppressDepth, 0);
          assert.equal(renderedCutaway, trustedSnapshot.cutaway.position);
          assert.equal(panelCutaway, trustedSnapshot.cutaway.position);
          assert.equal(fidelityCutaway, trustedSnapshot.cutaway.position);

          panel.syncAvailability();
          assert.equal(dom.doc.getElementById('assistant-run-explain').disabled, false);
          dom.doc.getElementById('assistant-run-explain').click();
          await flushMicrotasks();
          assert.equal(chatMessages.length, 1);
          const prompt = chatMessages[0].map((m) => m.content).join('\n');
          const expectedCutaway = `${trustedSnapshot.cutaway.position}%`;
          const expectedX = String(Number(camera.position.x.toFixed(1)));
          const expectedZ = String(Number(camera.position.z.toFixed(1)));
          assert.ok(prompt.includes(expectedCutaway), `expected ${expectedCutaway} in ${prompt}`);
          assert.ok(prompt.includes(expectedX), `expected ${expectedX} in ${prompt}`);
          assert.ok(prompt.includes(expectedZ), `expected ${expectedZ} in ${prompt}`);

          if (kind === 'global') {
            const read = readAtlasState(() => storage, CATALOG);
            assert.equal(read.status, 'restored');
            assert.equal(read.snapshot.cutaway.position, trustedSnapshot.cutaway.position);
            assert.ok(Math.abs(read.snapshot.camera.position[0] - camera.position.x) < 1e-6);
            assert.ok(saveCount >= 1);
          } else {
            assert.equal(storage.size, 0);
          }
        } finally {
          dom.restore();
          tracker.dispose();
          controls.dispose();
        }
      }
    }
  }
});

test('2. Second projection failure during drag keeps unsynchronizedTrustedSnapshot intact and pending save flushes original trusted view', () => {
  const storage = createMemoryStorage();
  const trusted = makeSnapshot({ position: [100, 20, 200], cutaway: 0 });
  const camera = new THREE.PerspectiveCamera(45, 4 / 3, 1, 5000);
  camera.position.set(0, 30, 350);
  const { element, ownerDoc } = createFakeOrbitElement();
  const controls = new OrbitControls(camera, element);
  controls.target.set(0, 0, 0);
  controls.update();

  let unsynchronized = trusted;
  let suppressDepth = 0;
  let changeSaves = 0;
  const rendererAdapter = {
    captureRenderedCamera: () => ({ position: camera.position.toArray(), target: controls.target.toArray() }),
    apply() { throw new Error('second projection fault'); },
    syncExplorePanel() {},
  };

  const tracker = bindOrbitUserCameraEdit(controls, {
    onUserCameraEdit() {
      const outcome = reconcileUnsynchronizedCameraEdit({
        unsynchronizedTrustedSnapshot: unsynchronized,
        rendererAdapter,
        catalog: CATALOG,
        createExplorePanelModel,
        renderExploreFidelity() {},
        onSuppressStart: () => { suppressDepth += 1; },
        onSuppressEnd: () => { suppressDepth = Math.max(0, suppressDepth - 1); },
      });
      assert.equal(outcome.reconciled, false);
    },
  });
  controls.addEventListener('change', () => {
    if (suppressDepth === 0 && !unsynchronized) changeSaves += 1;
  });

  element.dispatchEvent({ type: 'pointerdown', pointerType: 'mouse', pointerId: 1, button: 0, clientX: 400, clientY: 300 });
  ownerDoc.dispatchEvent({ type: 'pointermove', pointerType: 'mouse', pointerId: 1, clientX: 480, clientY: 300 });
  ownerDoc.dispatchEvent({ type: 'pointerup', pointerType: 'mouse', pointerId: 1, clientX: 480, clientY: 300 });

  assert.equal(unsynchronized, trusted);
  assert.equal(suppressDepth, 0);
  assert.equal(changeSaves, 0);

  const flushed = captureTrustedAtlasSnapshot({
    unsynchronizedTrustedSnapshot: unsynchronized,
    baseSnapshot: trusted,
    rendererAdapter,
    catalog: CATALOG,
  });
  writeAtlasState(() => storage, flushed, CATALOG);
  const read = readAtlasState(() => storage, CATALOG);
  assert.deepEqual(read.snapshot.camera.position, [100, 20, 200]);
  assert.equal(read.snapshot.cutaway.position, 0);

  tracker.dispose();
  controls.dispose();
});

test('3. runCameraButtonEdit emits zero edits on no-op Back preset and reconciles moving Front preset', () => {
  const trusted = makeSnapshot({ position: [100, 20, 200], cutaway: 0 });
  for (const enableDamping of [false, true]) {
    const camera = new THREE.PerspectiveCamera(45, 4 / 3, 1, 5000);
    camera.position.set(0, 30, 350);
    const { element } = createFakeOrbitElement();
    const controls = new OrbitControls(camera, element);
    controls.enableDamping = enableDamping;
    controls.target.set(0, 0, 0);
    controls.update();

    let unsynchronized = trusted;
    let editCalls = 0;
    const rendererAdapter = {
      captureRenderedCamera: () => ({ position: camera.position.toArray(), target: controls.target.toArray() }),
      apply(snap) { snapOrbitControls(controls, snap.camera.position, snap.camera.target); },
      syncExplorePanel() {},
    };

    const movedBack = runCameraButtonEdit(
      controls,
      () => snapOrbitControls(controls, [0, 30, 350], [0, 0, 0]),
      () => { editCalls += 1; },
    );
    assert.equal(movedBack, false);
    assert.equal(editCalls, 0);
    assert.equal(unsynchronized, trusted);

    const movedFront = runCameraButtonEdit(
      controls,
      () => snapOrbitControls(controls, [0, 30, -350], [0, 0, 0]),
      () => {
        editCalls += 1;
        const outcome = reconcileUnsynchronizedCameraEdit({
          unsynchronizedTrustedSnapshot: unsynchronized,
          rendererAdapter,
          catalog: CATALOG,
          createExplorePanelModel,
          renderExploreFidelity() {},
        });
        assert.equal(outcome.reconciled, true);
        unsynchronized = null;
        assert.ok(Math.abs(outcome.snapshot.camera.position[0] - 0) < 1e-6);
        assert.ok(Math.abs(outcome.snapshot.camera.position[1] - 30) < 1e-6);
        assert.ok(Math.abs(outcome.snapshot.camera.position[2] - (-350)) < 1e-6);
        assert.equal(outcome.snapshot.cutaway.position, 0);
      },
    );
    assert.equal(movedFront, true);
    assert.equal(editCalls, 1);
    assert.equal(unsynchronized, null);

    controls.dispose();
  }
});

test('4. Named views pauses Save while view is unconfirmed and preserves Restore for recovery', () => {
  const storage = createMemoryStorage();
  const prevStorage = globalThis.window;
  globalThis.window = { localStorage: storage };
  const dom = installFakeDom([
    'saved-views-controls',
    'saved-views-status',
    'saved-view-name',
    'saved-view-select',
    'saved-view-save',
    'saved-view-restore',
    'saved-view-rename',
    'saved-view-delete',
    'saved-view-confirmation',
    'saved-view-delete-question',
    'saved-view-cancel',
    'saved-view-confirm',
  ]);
  try {
    let synchronized = true;
    let activeSnapshot = makeSnapshot({ position: [100, 20, 200], cutaway: 0 });
    const untrustedCamera = { position: [0, 30, 350], target: [0, 0, 0] };
    const rendererAdapter = {
      captureRenderedCamera: () => untrustedCamera,
    };
    const controller = createSavedViewsController({
      getCatalog: () => CATALOG,
      canUseSavedViews: () => true,
      getExploreSnapshot: () => activeSnapshot,
      getRendererAdapter: () => rendererAdapter,
      isViewSynchronized: () => synchronized,
      captureCurrentSnapshot: () => captureTrustedAtlasSnapshot({
        unsynchronizedTrustedSnapshot: synchronized ? null : activeSnapshot,
        baseSnapshot: activeSnapshot,
        rendererAdapter,
        catalog: CATALOG,
      }),
      applyGlobalAtlasSnapshot(snap) {
        activeSnapshot = snap;
        synchronized = true;
        controller.syncAvailability(true);
        return true;
      },
    });
    controller.bind();

    // Seed one valid saved view while synchronized
    dom.elements['saved-view-name'].value = 'Baseline';
    dom.elements['saved-view-save'].click();
    assert.match(dom.elements['saved-views-status'].textContent, /Saved “Baseline”/);
    assert.equal(readSavedViews(() => storage, CATALOG).views.length, 1);

    // Enter uncertain recovery state: Save disables and direct click is refused
    synchronized = false;
    controller.syncAvailability(true);
    assert.equal(dom.elements['saved-view-save'].disabled, true);
    assert.equal(dom.elements['saved-view-restore'].disabled, false);
    assert.match(dom.elements['saved-views-status'].textContent, /paused/i);
    dom.elements['saved-view-name'].value = 'MixedProbe';
    dom.elements['saved-view-save'].click();
    assert.equal(readSavedViews(() => storage, CATALOG).views.length, 1);

    // Restore remains enabled and recovers Save availability
    dom.elements['saved-view-restore'].click();
    assert.equal(synchronized, true);
    assert.equal(dom.elements['saved-view-save'].disabled, false);
    assert.match(dom.elements['saved-views-status'].textContent, /Restored “Baseline”/);
  } finally {
    dom.restore();
    globalThis.window = prevStorage;
  }
});

test('5. Lesson entry capture preserves full trusted snapshot with zero mixed camera/filter values', () => {
  const afterCreateFail = makeSnapshot({ position: [100, 20, 200], cutaway: 0 });
  const afterUndoFail = makeSnapshot({ position: [0, 30, 350], cutaway: 50 });

  const createCaptured = captureTrustedAtlasSnapshot({
    unsynchronizedTrustedSnapshot: afterCreateFail,
    baseSnapshot: afterCreateFail,
    rendererAdapter: { captureRenderedCamera: () => ({ position: [0, 30, 350], target: [0, 0, 0] }) },
    catalog: CATALOG,
  });
  assert.deepEqual(createCaptured.camera.position, [100, 20, 200]);
  assert.equal(createCaptured.cutaway.position, 0);

  const undoCaptured = captureTrustedAtlasSnapshot({
    unsynchronizedTrustedSnapshot: afterUndoFail,
    baseSnapshot: afterUndoFail,
    rendererAdapter: { captureRenderedCamera: () => ({ position: [100, 20, 200], target: [0, 0, 0] }) },
    catalog: CATALOG,
  });
  assert.deepEqual(undoCaptured.camera.position, [0, 30, 350]);
  assert.equal(undoCaptured.cutaway.position, 50);
});

test('6. clearUndo respects host sync state (never inviting Explain while paused) and re-enables cleanly after branch sync', async () => {
  for (const isGlobal of [true, false]) {
    const dom = installFakeDom([
      'assistant-trigger',
      'assistant-drawer',
      'assistant-drawer-close',
      'assistant-drawer-body',
    ]);
    try {
      let synchronized = false;
      const chatMessages = [];
      const panel = createAssistantPanel({
        document: dom.doc,
        navigator: {},
        WebAssembly: {},
        getSnapshot: () => makeSnapshot({ position: [70, 80, 90], cutaway: 29 }),
        getCatalog: () => CATALOG,
        isGlobalAtlas: () => isGlobal,
        isViewSynchronized: () => synchronized,
        canEditView: () => true,
        loadRuntimeModule: async () => createMockRuntime(chatMessages),
      });
      dom.doc.getElementById('assistant-load-mirror').click();
      await flushMicrotasks();

      // clearUndo while host reports unsynchronized must NEVER tell user to click Explain view
      panel.clearUndo();
      const explainEl = dom.doc.getElementById('assistant-explanation-text');
      const explainBtn = dom.doc.getElementById('assistant-run-explain');
      assert.equal(explainBtn.disabled, true);
      assert.match(explainEl.textContent, /Explain view is paused/i);
      assert.equal(explainEl.textContent.includes('Click Explain view'), false);

      // Simulate direct history restoration clearing the guard
      synchronized = true;
      panel.clearUndo();
      assert.equal(explainBtn.disabled, false);
      assert.match(explainEl.textContent, /Click Explain view/i);

      explainBtn.click();
      await flushMicrotasks();
      assert.equal(chatMessages.length, 1);
      const prompt = chatMessages[0].map((m) => m.content).join('\n');
      assert.match(prompt, /29%/);
      assert.match(prompt, /70/);
      assert.match(prompt, /80/);
      assert.match(prompt, /90/);
    } finally {
      dom.restore();
    }
  }
});

test('7. restoreAtlasAfterLessonEntryFailure restores full trusted view before/after DOM movement and retains guard on rollback error', () => {
  const trusted = makeSnapshot({ position: [100, 20, 200], cutaway: 0 });

  // (a) Early fault BEFORE DOM movement (e.g. endExplore throws): no double reparent, full projection
  let reparentCountA = 0;
  let chromeCountA = 0;
  let applyCountA = 0;
  let cameraCountA = 0;
  let handlerBoundA = false;
  let panelCutawayA = -1;
  let fidelityCutawayA = -1;
  const outA = restoreAtlasAfterLessonEntryFailure({
    nodesMovedToLesson: false,
    reparentAtlasNodes: () => { reparentCountA += 1; },
    restoreAtlasChrome: () => { chromeCountA += 1; },
    rendererAdapter: {
      resizeToStage() {},
      apply() { applyCountA += 1; },
      beginExploreCamera() { cameraCountA += 1; },
      setExploreCommandHandler(fn) { handlerBoundA = typeof fn === 'function'; },
      syncExplorePanel(model) { panelCutawayA = model.cutaway.position; },
    },
    snapshot: trusted,
    catalog: CATALOG,
    includedFidelityIds: [],
    createExplorePanelModel,
    renderExploreFidelity(snap) { fidelityCutawayA = snap.cutaway.position; },
    applyExploreCommandBatch: () => true,
  });
  assert.deepEqual(outA, { restored: true, synchronized: true });
  assert.equal(reparentCountA, 0);
  assert.equal(chromeCountA, 1);
  assert.equal(applyCountA, 1);
  assert.equal(cameraCountA, 1);
  assert.equal(handlerBoundA, true);
  assert.equal(panelCutawayA, 0);
  assert.equal(fidelityCutawayA, 0);

  // (b) Fault AFTER DOM movement (e.g. resizeToStage throws): reparents nodes and projects full trusted view
  let reparentCountB = 0;
  let panelCutawayB = -1;
  let fidelityCutawayB = -1;
  const outB = restoreAtlasAfterLessonEntryFailure({
    nodesMovedToLesson: true,
    reparentAtlasNodes: () => { reparentCountB += 1; },
    restoreAtlasChrome() {},
    rendererAdapter: {
      resizeToStage() {},
      apply() {},
      beginExploreCamera() {},
      setExploreCommandHandler() {},
      syncExplorePanel(model) { panelCutawayB = model.cutaway.position; },
    },
    snapshot: trusted,
    catalog: CATALOG,
    includedFidelityIds: [],
    createExplorePanelModel,
    renderExploreFidelity(snap) { fidelityCutawayB = snap.cutaway.position; },
    applyExploreCommandBatch: () => true,
  });
  assert.deepEqual(outB, { restored: true, synchronized: true });
  assert.equal(reparentCountB, 1);
  assert.equal(panelCutawayB, 0);
  assert.equal(fidelityCutawayB, 0);

  // (c) Fault during rollback projection returns restored=false, synchronized=false
  const outC = restoreAtlasAfterLessonEntryFailure({
    nodesMovedToLesson: true,
    reparentAtlasNodes() {},
    restoreAtlasChrome() {},
    rendererAdapter: {
      resizeToStage() {},
      apply() { throw new Error('rollback apply failed'); },
      beginExploreCamera() {},
      setExploreCommandHandler() {},
      syncExplorePanel() {},
    },
    snapshot: trusted,
    catalog: CATALOG,
    includedFidelityIds: [],
    createExplorePanelModel,
    renderExploreFidelity() {},
    applyExploreCommandBatch: () => true,
  });
  assert.equal(outC.restored, false);
  assert.equal(outC.synchronized, false);
  assert.ok(outC.error instanceof Error);
});

test('8. Manual Viewer recovery re-enables Save without cancelling pending deletion, and preserves Rename notice', () => {
  const storage = createMemoryStorage();
  const prevStorage = globalThis.window;
  globalThis.window = { localStorage: storage };
  const dom = installFakeDom([
    'saved-views-controls',
    'saved-views-status',
    'saved-view-name',
    'saved-view-select',
    'saved-view-save',
    'saved-view-restore',
    'saved-view-rename',
    'saved-view-delete',
    'saved-view-confirmation',
    'saved-view-delete-question',
    'saved-view-cancel',
    'saved-view-confirm',
  ]);
  try {
    let synchronized = true;
    const activeSnapshot = makeSnapshot({ position: [100, 20, 200], cutaway: 0 });
    const controller = createSavedViewsController({
      getCatalog: () => CATALOG,
      canUseSavedViews: () => true,
      getExploreSnapshot: () => activeSnapshot,
      getRendererAdapter: () => ({ captureRenderedCamera: () => activeSnapshot.camera }),
      isViewSynchronized: () => synchronized,
      captureCurrentSnapshot: () => activeSnapshot,
      applyGlobalAtlasSnapshot: () => true,
    });
    controller.bind();

    // Seed saved view and enter recovery pause
    dom.elements['saved-view-name'].value = 'Baseline';
    dom.elements['saved-view-save'].click();
    synchronized = false;
    controller.syncAvailability(true);
    assert.equal(dom.elements['saved-view-save'].disabled, true);
    assert.match(dom.elements['saved-views-status'].textContent, /paused/i);

    // Open delete confirmation, then recover via manual Viewer control sync (preservePendingDeletion=true)
    dom.elements['saved-view-delete'].click();
    assert.equal(dom.elements['saved-view-confirmation'].hidden, false);
    synchronized = true;
    controller.syncAvailability(true, { preservePendingDeletion: true });
    assert.equal(dom.elements['saved-view-save'].disabled, false);
    assert.equal(dom.elements['saved-view-confirmation'].hidden, false);
    assert.match(dom.elements['saved-views-status'].textContent, /unchanged until you rename or delete/i);

    // Rename during recovery keeps its Rename notice after recovery completes
    dom.elements['saved-view-cancel'].click();
    synchronized = false;
    controller.syncAvailability(true);
    dom.elements['saved-view-name'].value = 'Renamed';
    dom.elements['saved-view-rename'].click();
    assert.match(dom.elements['saved-views-status'].textContent, /Renamed to “Renamed”/);
    synchronized = true;
    controller.syncAvailability(true, { preservePendingDeletion: true });
    assert.equal(dom.elements['saved-view-save'].disabled, false);
    assert.match(dom.elements['saved-views-status'].textContent, /Renamed to “Renamed”/);
  } finally {
    dom.restore();
    globalThis.window = prevStorage;
  }
});

test('9. Drawer retires stale recovery commandStatusEl on confirmed resync while preserving newer non-recovery results', async () => {
  for (const isGlobal of [true, false]) {
    const dom = installFakeDom([
      'assistant-trigger',
      'assistant-drawer',
      'assistant-drawer-close',
      'assistant-drawer-body',
    ]);
    try {
      let synchronized = true;
      let applyMode = 'ok';
      let restoreMode = 'recovery-ok-false';
      const baseSnapshot = makeSnapshot({ position: [100, 20, 200], cutaway: 0 });
      let state = 'idle';
      const runtimeMod = {
        createBrowserLlmRuntime({ onProgress } = {}) {
          return {
            async load() {
              state = 'ready';
              onProgress?.({ phase: 'ready', modelId: 'qwen3-1.7b', resolvedDevice: 'cpu', progress: 100 });
            },
            async *chat() { yield { delta: '', done: true }; },
            async generateStructured() {
              return {
                value: { commands: [{ type: 'cutaway.set', position: 50 }], explanation: 'Cutaway 50.' },
                rawText: '{}',
              };
            },
            abort() {},
            async unload() { state = 'idle'; },
            async unloadForContextLoss() { state = 'idle'; },
            getStatus() {
              return Object.freeze({
                state,
                modelId: state === 'ready' ? 'qwen3-1.7b' : null,
                executionMode: 'cpu',
                requestedExecutionMode: 'cpu',
                resolvedDevice: 'cpu',
                loadMs: 10,
                lastError: null,
              });
            },
          };
        },
      };
      const panel = createAssistantPanel({
        document: dom.doc,
        navigator: {},
        WebAssembly: {},
        getSnapshot: () => baseSnapshot,
        getCatalog: () => CATALOG,
        isGlobalAtlas: () => isGlobal,
        isViewSynchronized: () => synchronized,
        canEditView: () => true,
        applyCommands: () => {
          if (applyMode === 'recovery-failed') {
            synchronized = false;
            return { applied: false, code: 'ASSISTANT_APPLY_RECOVERY_FAILED', message: 'Rollback uncertain.' };
          }
          return true;
        },
        restoreSnapshot: () => (restoreMode === 'recovery-ok-false' ? { ok: false, recoveryFailed: true } : true),
        loadRuntimeModule: async () => runtimeMod,
      });

      dom.doc.getElementById('assistant-load-mirror').click();
      await flushMicrotasks();
      const promptEl = dom.doc.getElementById('assistant-prompt');
      const statusEl = dom.doc.getElementById('assistant-command-status');

      // Seed Undo, fail Undo -> recovery warning active
      promptEl.value = 'Set cutaway to 50';
      dom.doc.getElementById('assistant-run-view').click();
      await flushMicrotasks();
      synchronized = false;
      dom.doc.getElementById('assistant-undo-view').click();
      await flushMicrotasks();
      assert.match(statusEl.textContent, /retry Undo AI view/i);

      // While still paused, clearUndo keeps recovery warning
      panel.clearUndo();
      assert.match(statusEl.textContent, /Undo failed/i);
      assert.equal(statusEl.textContent.includes('retry Undo AI view'), true);

      // After confirmed camera recovery, clearUndo retires stale warning to View resynchronized.
      synchronized = true;
      panel.clearUndo();
      assert.equal(statusEl.textContent, 'View resynchronized.');

      // Failed Create warning also retires via syncAvailability() once resynchronized
      applyMode = 'recovery-failed';
      promptEl.value = 'Set cutaway to 50';
      dom.doc.getElementById('assistant-run-view').click();
      await flushMicrotasks();
      synchronized = false;
      panel.syncAvailability();
      assert.match(statusEl.textContent, /may have changed/i);
      synchronized = true;
      panel.syncAvailability();
      assert.equal(statusEl.textContent, 'View resynchronized.');

      // Newer non-recovery command status is NOT overwritten by syncAvailability or clearUndo
      applyMode = 'ok';
      dom.doc.getElementById('assistant-run-view').click();
      await flushMicrotasks();
      assert.equal(statusEl.textContent, 'Applied 1 view command.');
      panel.syncAvailability();
      panel.clearUndo();
      assert.equal(statusEl.textContent, 'Applied 1 view command.');
    } finally {
      dom.restore();
    }
  }
});

test('10. Partial restoreExploreNodes throw tracks per-node movement and reparents only restored nodes back to Atlas', () => {
  const names = ['stage', 'controls', 'fidelity', 'footer'];
  const mount = { name: 'atlas-mount', children: [], cleared: 0, append(el) { this.children.push(el); }, replaceChildren() { this.cleared += 1; this.children = []; } };
  const makeNodePair = (name) => {
    const element = { name, inAtlas: true };
    const placeholder = {
      name: `${name}-placeholder`,
      isConnected: true,
      replaceWith(next) {
        if (name === 'fidelity') {
          throw new Error('DOM replacement fault on fidelity');
        }
        this.isConnected = false;
        next.inAtlas = false;
      },
    };
    return { name, element, placeholder, mount };
  };

  const homes = names.map(makeNodePair);
  const restoredNames = new Set();
  assert.throws(
    () => restoreExploreNodes(homes, {
      onNodeRestored: ({ name }) => { restoredNames.add(name); },
      clearMount: () => mount.replaceChildren(),
    }),
    /DOM replacement fault on fidelity/,
  );

  assert.deepEqual([...restoredNames], ['stage', 'controls']);
  assert.equal(mount.cleared, 0, 'clearMount must not run when restoreExploreNodes throws midway');
  assert.equal(homes[2].placeholder.isConnected, true);
  assert.equal(homes[3].placeholder.isConnected, true);

  const movedBack = [];
  const descriptors = homes.map((h) => ({ name: h.name, element: h.element, mount }));
  const trusted = makeSnapshot({ position: [100, 20, 200], cutaway: 0 });
  const outcome = restoreAtlasAfterLessonEntryFailure({
    nodesMovedToLesson: restoredNames,
    reparentAtlasNodes: () => {
      const nextHomes = reparentExploreNodesToAtlas(homes, descriptors, (el, name, targetMount) => {
        movedBack.push(name);
        el.inAtlas = true;
        return {
          name,
          element: el,
          placeholder: { name: `${name}-placeholder-2`, isConnected: true },
          mount: targetMount,
        };
      });
      assert.equal(nextHomes.length, 4);
      assert.ok(nextHomes.every((h) => h.placeholder.isConnected));
      assert.strictEqual(nextHomes[2], homes[2]);
      assert.strictEqual(nextHomes[3], homes[3]);
    },
    restoreAtlasChrome() {},
    rendererAdapter: {
      resizeToStage() {},
      apply() {},
      beginExploreCamera() {},
      setExploreCommandHandler() {},
      syncExplorePanel() {},
    },
    snapshot: trusted,
    catalog: CATALOG,
    includedFidelityIds: [],
    createExplorePanelModel,
    renderExploreFidelity() {},
    applyExploreCommandBatch: () => true,
  });

  assert.deepEqual(outcome, { restored: true, synchronized: true });
  assert.deepEqual(movedBack, ['stage', 'controls']);
});
