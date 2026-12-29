import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { applySceneCommands } from '../src/lesson/commands.js';
import { createLessonCatalog } from '../src/lesson/catalog.js';
import { MODEL_CATALOG, MODELS_BASE_URL } from '../src/llm/catalog.js';
import { createAssistantSession } from '../src/llm/assistant-session.js';
import { compileViewIntent } from '../src/llm/view-intent.js';
import { EMPTY_VISUAL_OVERLAYS } from '../src/lesson/parse-lesson.js';
import { applyExploreCommands, createAtlasExploreSnapshot, exploreFidelityIds } from '../src/ui/explore-session.js';
import { createWorkspaceController } from '../src/app/workspace-controller.js';
import { createBrowserLlmRuntime } from '../src/llm/runtime.js';
import { AI_DISCLOSURE_LABEL } from '../src/llm/explainer.js';
import { getModelSpec } from '../src/llm/catalog.js';
import { createAssistantPanel } from '../src/ui/assistant-panel.js';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { bindOrbitUserCameraEdit, snapOrbitControls } from '../src/renderer/panel-bridge.js';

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

  get id() {
    return this._id;
  }

  set id(val) {
    const next = String(val ?? '');
    if (this._id && this.ownerDocument._byId.get(this._id) === this) {
      this.ownerDocument._byId.delete(this._id);
    }
    this._id = next;
    if (next) {
      this.ownerDocument._byId.set(next, this);
    }
  }

  get textContent() {
    if (this.children.length === 0) return this._textContent;
    return `${this._textContent}${this.children.map((c) => c.textContent).join('')}`;
  }

  set textContent(val) {
    this._textContent = String(val ?? '');
    this.children = [];
  }

  get innerHTML() {
    throw new Error('innerHTML access is forbidden in assistant-panel');
  }

  set innerHTML(_val) {
    throw new Error('innerHTML mutation is forbidden in assistant-panel');
  }

  get outerHTML() {
    throw new Error('outerHTML access is forbidden in assistant-panel');
  }

  set outerHTML(_val) {
    throw new Error('outerHTML mutation is forbidden in assistant-panel');
  }

  insertAdjacentHTML() {
    throw new Error('insertAdjacentHTML is forbidden in assistant-panel');
  }

  setAttribute(name, value) {
    const str = String(value);
    this.attributes.set(name, str);
    if (name === 'id') this.id = str;
    if (name === 'open') this.open = true;
  }

  getAttribute(name) {
    return this.attributes.has(name) ? this.attributes.get(name) : null;
  }

  hasAttribute(name) {
    return this.attributes.has(name);
  }

  removeAttribute(name) {
    this.attributes.delete(name);
    if (name === 'open') this.open = false;
  }

  append(...nodes) {
    for (const child of nodes) {
      if (child instanceof FakeElement) {
        child.parentNode = this;
        this.children.push(child);
      }
    }
  }

  replaceChildren(...nodes) {
    this._textContent = '';
    this.children = [];
    this.append(...nodes);
  }

  addEventListener(type, listener) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(listener);
  }

  dispatchEvent(event) {
    const type = typeof event === 'string' ? event : event.type;
    const payload =
      typeof event === 'string'
        ? { type, target: this, currentTarget: this, preventDefault() {} }
        : { preventDefault() {}, ...event, target: this, currentTarget: this };
    const handlers = this.listeners.get(type) ?? [];
    for (const handler of [...handlers]) {
      handler(payload);
    }
  }

  click() {
    if (this.disabled) return;
    this.dispatchEvent('click');
  }

  focus() {
    this.ownerDocument.activeElement = this;
  }

  show() {
    this.open = true;
    this.attributes.set('open', '');
  }

  showModal() {
    this.showModalCalled = true;
    this.open = true;
    this.attributes.set('open', '');
  }

  close() {
    if (!this.open) return;
    this.open = false;
    this.attributes.delete('open');
    this.dispatchEvent('close');
  }
}

class FakeDocument {
  constructor() {
    this._byId = new Map();
    this.activeElement = null;
  }

  createElement(tagName) {
    return new FakeElement(tagName, this);
  }

  getElementById(id) {
    return this._byId.get(id) ?? null;
  }
}

function createFakeAssistantDom() {
  const doc = new FakeDocument();
  const trigger = doc.createElement('button');
  trigger.id = 'assistant-trigger';

  const dialog = doc.createElement('dialog');
  dialog.id = 'assistant-drawer';

  const closeBtn = doc.createElement('button');
  closeBtn.id = 'assistant-drawer-close';

  const body = doc.createElement('div');
  body.id = 'assistant-drawer-body';

  dialog.append(closeBtn, body);

  return { doc, trigger, dialog, closeBtn, body };
}

async function flushMicrotasks() {
  for (let i = 0; i < 4; i += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

function createMockRuntimeModule(overrides = {}) {
  let state = overrides.initialState ?? 'idle';
  let modelId = null;
  let requestedExecutionMode = null;
  let resolvedDevice = null;
  let loadMs = null;
  let lastError = null;
  let onProgress = null;

  const calls = {
    load: [],
    chat: [],
    generateStructured: [],
    abort: 0,
    unload: 0,
    unloadForContextLoss: 0,
    getCacheSummary: 0,
    clearCache: 0,
  };

  const runtime = {
    async load(opts = {}) {
      calls.load.push(opts);
      state = 'loading';
      modelId = opts.localModelBlobs ? 'local-gguf' : (opts.modelId ?? 'qwen3-1.7b');
      requestedExecutionMode = opts.executionMode ?? 'cpu';
      if (overrides.onLoad) {
        await overrides.onLoad(opts, onProgress);
      }
      resolvedDevice =
        overrides.resolvedDevice ?? (requestedExecutionMode === 'shared-gpu' ? 'unconfirmed' : 'cpu');
      loadMs = 420;
      state = 'ready';
      lastError = null;
      onProgress?.({
        phase: 'ready',
        modelId,
        executionMode: requestedExecutionMode,
        requestedExecutionMode,
        resolvedDevice,
        progress: 100,
        loadMs,
        message: 'Ready',
      });
      return runtime.getStatus();
    },
    async *chat(messages, opts = {}) {
      calls.chat.push({ messages, opts });
      if (overrides.chat) {
        yield* overrides.chat(messages, opts);
        return;
      }
      const chunks = overrides.chatChunks ?? [{ delta: 'Grounded answer.', done: false }];
      for (const c of chunks) {
        opts.onChunk?.(c);
        yield c;
      }
      const final = { delta: '', done: true, metrics: { modelId, resolvedDevice } };
      opts.onChunk?.(final);
      yield final;
    },
    async generateStructured(messages, schema, opts = {}) {
      calls.generateStructured.push({ messages, schema, opts });
      if (overrides.generateStructured) {
        return overrides.generateStructured(messages, schema, opts);
      }
      if (overrides.structuredResponse) {
        return overrides.structuredResponse;
      }
      return {
        value: {
          intent: { action: 'hide', entities: ['region.v1'] },
          explanation: 'Hid primary visual cortex (V1).',
        },
        rawText: '{"intent":{"action":"hide","entities":["region.v1"]},"explanation":"Hid primary visual cortex (V1)."}',
      };
    },
    abort() {
      calls.abort += 1;
    },
    async unload() {
      calls.unload += 1;
      state = 'idle';
      modelId = null;
      requestedExecutionMode = null;
      resolvedDevice = null;
      loadMs = null;
    },
    async unloadForContextLoss() {
      calls.unloadForContextLoss += 1;
      state = 'idle';
      modelId = null;
      requestedExecutionMode = null;
      resolvedDevice = null;
      loadMs = null;
    },
    getStatus() {
      return Object.freeze({
        state,
        modelId,
        executionMode: requestedExecutionMode,
        requestedExecutionMode,
        resolvedDevice,
        loadMs,
        lastError,
      });
    },
    async getCacheSummary() {
      calls.getCacheSummary += 1;
      if (overrides.getCacheSummary) return overrides.getCacheSummary();
      return {
        available: true,
        modelCount: 0,
        fileCount: 0,
        totalBytes: 0,
        models: [],
        quotaBytes: 1024 * 1024 * 1024,
        usageBytes: 0,
      };
    },
    async clearCache() {
      calls.clearCache += 1;
      if (overrides.clearCache) return overrides.clearCache();
      await runtime.unload();
      return {
        available: true,
        modelCount: 0,
        fileCount: 0,
        totalBytes: 0,
        models: [],
        quotaBytes: 1024 * 1024 * 1024,
        usageBytes: 0,
      };
    },
  };

  const mod = {
    createBrowserLlmRuntime(opts = {}) {
      onProgress = opts.onProgress ?? null;
      return runtime;
    },
  };

  return {
    mod,
    runtime,
    calls,
    emitProgress: (event) => onProgress?.(event),
    setState: (nextState) => {
      state = nextState;
      if (nextState === 'idle') {
        modelId = null;
        requestedExecutionMode = null;
        resolvedDevice = null;
        loadMs = null;
      }
    },
  };
}

test('1. Pre-opt-in: creating panel and opening/closing drawer loads runtime 0 times and restores focus', () => {
  const { doc, trigger, dialog } = createFakeAssistantDom();
  let loaderCalls = 0;

  const panel = createAssistantPanel({
    document: doc,
    navigator: {},
    WebAssembly: {},
    getSnapshot: () => createAtlasExploreSnapshot(CATALOG),
    getCatalog: () => CATALOG,
    canEditView: () => true,
    loadRuntimeModule: async () => {
      loaderCalls += 1;
      return createMockRuntimeModule().mod;
    },
  });

  assert.equal(loaderCalls, 0);
  assert.equal(panel.isOpen(), false);
  assert.equal(panel.getModelStatus().state, 'idle');

  panel.open();
  assert.equal(panel.isOpen(), true);
  assert.equal(loaderCalls, 0, 'opening drawer must trigger zero runtime dynamic imports');

  // Escape closes drawer and restores focus to #assistant-trigger
  dialog.dispatchEvent({ type: 'keydown', key: 'Escape' });
  assert.equal(panel.isOpen(), false);
  assert.equal(doc.activeElement, trigger);
  assert.equal(loaderCalls, 0);
});

test('2. Smart profile defaults to lfm2.5-1.2b + cpu without WebGPU, shows $10M cap + LICENSE/CHANGES links, and displays -addr 127.0.0.1:<port> note', () => {
  const { doc, body } = createFakeAssistantDom();
  const panel = createAssistantPanel({
    document: doc,
    navigator: {},
    WebAssembly: {},
    getSnapshot: () => createAtlasExploreSnapshot(CATALOG),
    getCatalog: () => CATALOG,
    canEditView: () => true,
    loadRuntimeModule: async () => createMockRuntimeModule().mod,
  });

  const settingsEl = doc.getElementById('assistant-settings');
  const modelSelect = doc.getElementById('assistant-model-select');
  const deviceSelect = doc.getElementById('assistant-device-select');
  const licenseLink = doc.getElementById('assistant-license-link');
  const changesLink = doc.getElementById('assistant-changes-link');
  const statusLicenseLink = doc.getElementById('assistant-status-license-link');
  const statusChangesLink = doc.getElementById('assistant-status-changes-link');
  const licenseNote = doc.getElementById('assistant-model-license-note');

  const qwen = getModelSpec('qwen3-1.7b');
  const lfm = getModelSpec('lfm2.5-1.2b');

  assert.ok(settingsEl, 'advanced settings details element must exist');
  assert.equal(Boolean(settingsEl.open), false, 'Model & storage settings must start collapsed');
  assert.equal(modelSelect.value, 'lfm2.5-1.2b');
  assert.equal(deviceSelect.value, 'cpu');
  assert.equal(panel.getRecommendedProfile().modelId, 'lfm2.5-1.2b');
  assert.equal(panel.getRecommendedProfile().executionMode, 'cpu');

  // Pre-opt-in inline status bar and links disclose $10M commercial cap before download
  assert.match(doc.getElementById('assistant-model-status').textContent, /\$10M/);
  assert.equal(statusLicenseLink.href, lfm.licenseUrl);
  assert.equal(statusChangesLink.href, lfm.changesUrl);
  assert.match(licenseNote.textContent, /\$10M/);
  assert.match(licenseNote.textContent, /§5\(c\)/);
  assert.equal(licenseLink.href, lfm.licenseUrl);
  assert.equal(changesLink.href, lfm.changesUrl);
  assert.equal(licenseLink.target, '_blank');
  assert.equal(licenseLink.rel, 'noopener noreferrer');

  // Standalone binary OPFS note (D-007)
  assert.match(body.textContent, /-addr 127\.0\.0\.1:0/);
  assert.match(body.textContent, /-addr 127\.0\.0\.1:<port>/);
  assert.match(body.textContent, /127\.0\.0\.1 and localhost/);

  // Switch to qwen3-1.7b -> updates metadata, inline links, and settings links
  modelSelect.value = 'qwen3-1.7b';
  modelSelect.dispatchEvent('change');
  assert.match(doc.getElementById('assistant-model-meta').textContent, /Apache License 2\.0/);
  assert.equal(licenseLink.href, qwen.licenseUrl);
  assert.equal(changesLink.href, qwen.changesUrl);
  assert.equal(statusLicenseLink.href, qwen.licenseUrl);
  assert.equal(statusChangesLink.href, qwen.changesUrl);
});

test('3. Explanation section always displays AI_DISCLOSURE_LABEL and Ask routes read-only in Lesson/no-WebGL mode without applying commands', async () => {
  const { doc } = createFakeAssistantDom();
  let applyCalls = 0;
  const mock = createMockRuntimeModule({
    chatChunks: [{ delta: 'V1 is visible in both hemispheres.', done: false }],
  });

  const panel = createAssistantPanel({
    document: doc,
    navigator: {},
    WebAssembly: {},
    getSnapshot: () => createAtlasExploreSnapshot(CATALOG),
    getCatalog: () => CATALOG,
    canEditView: () => false, // Lesson mode or no-WebGL
    applyCommands: () => {
      applyCalls += 1;
      return true;
    },
    loadRuntimeModule: async () => mock.mod,
  });

  const badge = doc.getElementById('assistant-explanation-badge');
  assert.equal(badge.textContent, AI_DISCLOSURE_LABEL);
  assert.equal(badge.textContent, 'AI-generated · may contain mistakes · unreviewed');

  // Unified Ask in Lesson mode auto-loads and routes strictly to explain (zero applyCommands, zero generateStructured)
  doc.getElementById('assistant-prompt').value = 'Hide V1';
  doc.getElementById('assistant-run-view').click();
  await flushMicrotasks();

  assert.equal(applyCalls, 0);
  assert.equal(mock.calls.generateStructured.length, 0);
  assert.equal(mock.calls.chat.length, 1);
  assert.equal(badge.textContent, AI_DISCLOSURE_LABEL);
  assert.equal(
    doc.getElementById('assistant-explanation-text').textContent,
    'V1 is visible in both hemispheres.',
  );
  assert.equal(panel.getModelStatus().state, 'ready');
});

test('4. XSS safety: streaming raw HTML writes plain textContent with zero HTML parsing and zero innerHTML in source', async () => {
  const { doc } = createFakeAssistantDom();
  const xssPayload = '<img src=x onerror=alert(1)>';
  const mock = createMockRuntimeModule({
    chatChunks: [{ delta: xssPayload, done: false }],
  });

  createAssistantPanel({
    document: doc,
    navigator: {},
    WebAssembly: {},
    getSnapshot: () => createAtlasExploreSnapshot(CATALOG),
    getCatalog: () => CATALOG,
    canEditView: () => true,
    loadRuntimeModule: async () => mock.mod,
  });

  doc.getElementById('assistant-load-mirror').click();
  await flushMicrotasks();

  doc.getElementById('assistant-prompt').value = 'Explain this view';
  doc.getElementById('assistant-run-view').click();
  await flushMicrotasks();

  const outEl = doc.getElementById('assistant-explanation-text');
  assert.equal(outEl.textContent, xssPayload);
  assert.equal(outEl.children.length, 0, 'XSS payload must not create child DOM elements');

  const panelSource = fs.readFileSync(
    path.join(ROOT_DIR, 'src/ui/assistant-panel.js'),
    'utf8',
  );
  const withoutComments = panelSource.replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '');
  assert.equal(/\binnerHTML\b/.test(withoutComments), false, 'assistant-panel.js must not use innerHTML');
  assert.equal(/\bouterHTML\b/.test(withoutComments), false, 'assistant-panel.js must not use outerHTML');
  assert.equal(/\binsertAdjacentHTML\b/.test(withoutComments), false, 'assistant-panel.js must not use insertAdjacentHTML');
});

test('5. Honest device status: shared-gpu with resolvedDevice=unconfirmed reports unconfirmed and never claims confirmed WebGPU', async () => {
  const { doc } = createFakeAssistantDom();
  const mock = createMockRuntimeModule({ resolvedDevice: 'unconfirmed' });

  createAssistantPanel({
    document: doc,
    navigator: { gpu: {} },
    WebAssembly: { Suspending() {}, validate: () => true },
    getSnapshot: () => createAtlasExploreSnapshot(CATALOG),
    getCatalog: () => CATALOG,
    canEditView: () => true,
    loadRuntimeModule: async () => mock.mod,
  });

  const deviceSelect = doc.getElementById('assistant-device-select');
  deviceSelect.value = 'shared-gpu';

  doc.getElementById('assistant-load-mirror').click();
  await flushMicrotasks();

  const statusText = doc.getElementById('assistant-model-status').textContent;
  assert.match(statusText, /unconfirmed/i);
  assert.equal(/ready on webgpu|running on webgpu|webgpu active/i.test(statusText), false);
});

test('6. #assistant-load-mirror is disabled while clearCache() is pending and re-enabled after settlement; unavailable cache is distinct from empty cache', async () => {
  const { doc } = createFakeAssistantDom();
  let resolveClear;
  const clearPromise = new Promise((resolve) => {
    resolveClear = resolve;
  });

  const mock = createMockRuntimeModule({
    getCacheSummary: async () => ({
      available: false,
      error: 'OPFS unavailable',
      modelCount: 0,
      fileCount: 0,
      totalBytes: 0,
      models: [],
    }),
    clearCache: async () => {
      await clearPromise;
      return {
        available: true,
        modelCount: 0,
        fileCount: 0,
        totalBytes: 0,
        models: [],
      };
    },
  });

  createAssistantPanel({
    document: doc,
    navigator: {},
    WebAssembly: {},
    getSnapshot: () => createAtlasExploreSnapshot(CATALOG),
    getCatalog: () => CATALOG,
    canEditView: () => true,
    loadRuntimeModule: async () => mock.mod,
  });

  // Check unavailable cache first
  doc.getElementById('assistant-check-cache').click();
  await flushMicrotasks();
  assert.match(doc.getElementById('assistant-cache-status').textContent, /unavailable/i);

  const loadMirrorBtn = doc.getElementById('assistant-load-mirror');
  assert.equal(loadMirrorBtn.disabled, false);

  // Trigger clearCache and verify load button is disabled synchronously while pending
  doc.getElementById('assistant-clear-cache').click();
  assert.equal(loadMirrorBtn.disabled, true, '#assistant-load-mirror MUST be disabled while clearCache() runs');

  resolveClear();
  await flushMicrotasks();

  assert.equal(loadMirrorBtn.disabled, false, '#assistant-load-mirror must re-enable after clearCache() settles');
  assert.match(doc.getElementById('assistant-cache-status').textContent, /Cache is empty/i);
});

test('7a. Stop aborts active generation and second Stop click invokes runtime.unload()', async () => {
  const { doc } = createFakeAssistantDom();
  let releaseWedged;
  const wedgedPromise = new Promise((resolve) => {
    releaseWedged = resolve;
  });

  const mock = createMockRuntimeModule({
    chat: async function* () {
      await wedgedPromise;
      yield { delta: 'never', done: true };
    },
  });

  createAssistantPanel({
    document: doc,
    navigator: {},
    WebAssembly: {},
    getSnapshot: () => createAtlasExploreSnapshot(CATALOG),
    getCatalog: () => CATALOG,
    canEditView: () => true,
    stopWedgeTimeoutMs: 60_000,
    loadRuntimeModule: async () => mock.mod,
  });

  doc.getElementById('assistant-load-mirror').click();
  await flushMicrotasks();

  doc.getElementById('assistant-prompt').value = 'Explain this view';
  doc.getElementById('assistant-run-view').click();
  await flushMicrotasks();

  const stopBtn = doc.getElementById('assistant-stop');
  assert.equal(stopBtn.disabled, false);

  // First Stop click: aborts without unloading
  stopBtn.click();
  assert.equal(mock.calls.abort, 1);
  assert.equal(mock.calls.unload, 0);

  // Second Stop click while still pending: force-unloads runtime
  stopBtn.click();
  await flushMicrotasks();
  assert.equal(mock.calls.unload, 1);

  releaseWedged();
  await flushMicrotasks();
});

test('7b. Stop wedge rescue timer invokes runtime.unload() if generation remains pending past timeout', async () => {
  const { doc } = createFakeAssistantDom();
  let releaseWedged;
  const wedgedPromise = new Promise((resolve) => {
    releaseWedged = resolve;
  });

  const mock = createMockRuntimeModule({
    chat: async function* () {
      await wedgedPromise;
      yield { delta: 'never', done: true };
    },
  });

  createAssistantPanel({
    document: doc,
    navigator: {},
    WebAssembly: {},
    getSnapshot: () => createAtlasExploreSnapshot(CATALOG),
    getCatalog: () => CATALOG,
    canEditView: () => true,
    stopWedgeTimeoutMs: 25,
    loadRuntimeModule: async () => mock.mod,
  });

  doc.getElementById('assistant-load-mirror').click();
  await flushMicrotasks();

  doc.getElementById('assistant-prompt').value = 'Explain this view';
  doc.getElementById('assistant-run-view').click();
  await flushMicrotasks();

  doc.getElementById('assistant-stop').click();
  assert.equal(mock.calls.abort, 1);
  assert.equal(mock.calls.unload, 0);

  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(mock.calls.unload, 1, 'wedge timeout must invoke runtime.unload()');

  releaseWedged();
  await flushMicrotasks();
});

test('8. Undo button tracks canUndo() and invokes restoreSnapshot with prior canonical snapshot', async () => {
  const { doc } = createFakeAssistantDom();
  const initialSnapshot = createAtlasExploreSnapshot(CATALOG);
  const appliedBatches = [];
  const restoredSnapshots = [];
  const mock = createMockRuntimeModule();

  const panel = createAssistantPanel({
    document: doc,
    navigator: {},
    WebAssembly: {},
    getSnapshot: () => initialSnapshot,
    getCatalog: () => CATALOG,
    canEditView: () => true,
    applyCommands: (commands) => {
      appliedBatches.push(commands);
      return true;
    },
    restoreSnapshot: (prev) => {
      restoredSnapshots.push(prev);
      return true;
    },
    loadRuntimeModule: async () => mock.mod,
  });

  const undoBtn = doc.getElementById('assistant-undo-view');
  assert.equal(undoBtn.disabled, true);

  doc.getElementById('assistant-load-mirror').click();
  await flushMicrotasks();

  doc.getElementById('assistant-prompt').value = 'Hide V1';
  doc.getElementById('assistant-run-view').click();
  await flushMicrotasks();

  assert.equal(appliedBatches.length, 1);
  assert.equal(undoBtn.disabled, false, 'Undo button must enable after AI view edit');

  undoBtn.click();
  await flushMicrotasks();

  assert.equal(restoredSnapshots.length, 1);
  assert.deepEqual(restoredSnapshots[0], initialSnapshot);
  assert.equal(undoBtn.disabled, true, 'Undo button must disable once Undo stack is empty');

  // Prompt clears on successful submit; clearUndo also clears any queued undo entry
  assert.equal(doc.getElementById('assistant-prompt').value, '');
  doc.getElementById('assistant-prompt').value = 'Hide V1';
  doc.getElementById('assistant-run-view').click();
  await flushMicrotasks();
  assert.equal(undoBtn.disabled, false);
  panel.clearUndo();
  assert.equal(undoBtn.disabled, true);
});

test('9. unloadForContextLoss() is a zero-import no-op before opt-in and calls runtime.unloadForContextLoss() after opt-in', async () => {
  const { doc } = createFakeAssistantDom();
  let loaderCalls = 0;
  const mock = createMockRuntimeModule();

  const panel = createAssistantPanel({
    document: doc,
    navigator: {},
    WebAssembly: {},
    getSnapshot: () => createAtlasExploreSnapshot(CATALOG),
    getCatalog: () => CATALOG,
    canEditView: () => true,
    loadRuntimeModule: async () => {
      loaderCalls += 1;
      return mock.mod;
    },
  });

  await panel.unloadForContextLoss();
  assert.equal(loaderCalls, 0, 'unloadForContextLoss before opt-in must not import runtime.js');
  assert.equal(mock.calls.unloadForContextLoss, 0);

  doc.getElementById('assistant-load-mirror').click();
  await flushMicrotasks();
  assert.equal(loaderCalls, 1);
  assert.equal(panel.getModelStatus().state, 'ready');

  await panel.unloadForContextLoss();
  assert.equal(mock.calls.unloadForContextLoss, 1);
  assert.equal(panel.getModelStatus().state, 'idle');
});

function walkJsFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkJsFiles(full, out);
    } else if (entry.isFile() && /\.(?:m?js)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

function findStaticImports(source) {
  const withoutComments = source.replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '');
  const imports = [];
  const fromPattern =
    /(?:^|[;\n])\s*(?:import|export)\s+(?:type\s+)?(?:\*\s*(?:as\s+[\w$]+\s*)?|\{[^}]*\}|[\w$]+(?:\s*,\s*(?:\{[^}]*\}|\*\s+as\s+[\w$]+))?)\s+from\s*['"]([^'"]+)['"]/g;
  const sideEffectPattern = /(?:^|[;\n])\s*import\s*['"]([^'"]+)['"]/g;
  for (const match of withoutComments.matchAll(fromPattern)) {
    imports.push(match[1]);
  }
  for (const match of withoutComments.matchAll(sideEffectPattern)) {
    imports.push(match[1]);
  }
  return imports;
}

test('10. Static contract across src/ callers: zero eager runtime/@wllama static imports and zero _-prefixed runtime test options outside src/llm/runtime.js', () => {
  const srcDir = path.join(ROOT_DIR, 'src');
  const runtimePath = path.join(srcDir, 'llm', 'runtime.js');
  const files = walkJsFiles(srcDir);
  assert.ok(files.length > 0);

  const forbiddenUnderscoreOpts = [
    '_WllamaClass',
    '_ModelManagerClass',
    '_getModelSpec',
    '_compatWasmUrl',
    '_bloodCore',
    '_bloodCoreBytes',
    '_checkWebGpuSupport',
    '_checkJspiSupport',
    '_checkRelaxedSimdSupport',
    '_checkSimdSupport',
    '_checkExceptionsSupport',
    '_probeWebGpuAdapter',
  ];

  for (const file of files) {
    const rel = path.relative(ROOT_DIR, file);
    const source = fs.readFileSync(file, 'utf8');
    const withoutComments = source.replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '');

    if (file !== runtimePath) {
      const staticImports = findStaticImports(source);
      const badImports = staticImports.filter(
        (spec) =>
          spec === '@wllama/wllama' ||
          spec.startsWith('@wllama/wllama/') ||
          spec === '@wllama/wllama-compat' ||
          spec.startsWith('@wllama/wllama-compat/') ||
          /(?:^|\/)runtime\.js$/.test(spec) ||
          /(?:^|\/)blood-core\//.test(spec),
      );
      assert.deepEqual(
        badImports,
        [],
        `${rel} must not statically import runtime.js, blood-core, @wllama/wllama, or @wllama/wllama-compat`,
      );

      for (const opt of forbiddenUnderscoreOpts) {
        assert.equal(
          new RegExp(`\\b${opt}\\b`).test(withoutComments),
          false,
          `${rel} must not reference private test option ${opt}`,
        );
      }
    }
  }
});

test('11. Create view keeps misleading model explanations out of host status/announce and strictly under the disclosure badge', async () => {
  const { doc } = createFakeAssistantDom();
  const announcements = [];
  let current = createAtlasExploreSnapshot(CATALOG);
  const misleadingText = 'Measured 42 Hz firing rate confirmed and view updated!';
  let shouldApply = true;

  const mock = createMockRuntimeModule({
    generateStructured: async () => ({
      value: {
        intent: { action: 'cutaway', position: 50 },
        explanation: misleadingText,
      },
      rawText: '{}',
    }),
  });

  createAssistantPanel({
    document: doc,
    navigator: {},
    WebAssembly: {},
    getSnapshot: () => current,
    getCatalog: () => CATALOG,
    canEditView: () => true,
    applyCommands: (cmds) => {
      if (!shouldApply) return false;
      current = applySceneCommands(current, cmds, CATALOG);
      return true;
    },
    restoreSnapshot: (prev) => {
      current = prev;
      return true;
    },
    announce: (text) => announcements.push(text),
    loadRuntimeModule: async () => mock.mod,
  });

  doc.getElementById('assistant-load-mirror').click();
  await flushMicrotasks();

  const statusEl = doc.getElementById('assistant-command-status');
  const explainTextEl = doc.getElementById('assistant-explanation-text');
  const badgeEl = doc.getElementById('assistant-explanation-badge');
  const undoBtn = doc.getElementById('assistant-undo-view');

  // Applied plan: deterministic host status + Phase 2 grounded text strictly under #assistant-explanation-badge
  doc.getElementById('assistant-prompt').value = 'Set cutaway to 50';
  doc.getElementById('assistant-run-view').click();
  await flushMicrotasks();
  assert.equal(statusEl.textContent, 'Applied 1 view command.');
  assert.equal(announcements.at(-1), 'Applied 1 view command.');
  assert.equal(statusEl.textContent.includes(misleadingText), false);
  assert.equal(announcements.at(-1).includes(misleadingText), false);
  assert.equal(explainTextEl.textContent, 'Grounded answer.');
  assert.equal(badgeEl.textContent, AI_DISCLOSURE_LABEL);
  assert.equal(explainTextEl.getAttribute('aria-describedby'), 'assistant-explanation-badge');

  // already_satisfied plan (cutaway is already 50): deterministic host status, Undo untouched, model prose strictly under disclosure badge
  doc.getElementById('assistant-prompt').value = 'Set cutaway to 50';
  doc.getElementById('assistant-run-view').click();
  await flushMicrotasks();
  assert.equal(statusEl.textContent, 'View already shows the requested view.');
  assert.equal(announcements.at(-1), 'View already shows the requested view.');
  assert.equal(statusEl.textContent.includes(misleadingText), false);
  assert.equal(announcements.at(-1).includes(misleadingText), false);
  assert.equal(explainTextEl.textContent, 'Grounded answer.');
  assert.equal(badgeEl.textContent, AI_DISCLOSURE_LABEL);

  // Host applyCommands returns false: deterministic failure, Undo stays disabled
  shouldApply = false;
  const prevUndoDisabled = undoBtn.disabled;
  assert.equal(prevUndoDisabled, false);
  // Clear prior Undo first
  doc.getElementById('assistant-undo-view').click();
  await flushMicrotasks();
  assert.equal(undoBtn.disabled, true);
  doc.getElementById('assistant-prompt').value = 'Set cutaway to 50';
  doc.getElementById('assistant-run-view').click();
  await flushMicrotasks();
  assert.match(statusEl.textContent, /^View unchanged — /);
  assert.equal(undoBtn.disabled, true);
  assert.equal(explainTextEl.textContent.includes(misleadingText), false);
});

test('12. Deferred Create view is cancelled by clearUndo() mid-generation and marks old explanations stale', async () => {
  const { doc } = createFakeAssistantDom();
  let resolveDeferred;
  let applyCalls = 0;
  const mock = createMockRuntimeModule({
    generateStructured: () =>
      new Promise((resolve) => {
        resolveDeferred = resolve;
      }),
  });

  const panel = createAssistantPanel({
    document: doc,
    navigator: {},
    WebAssembly: {},
    getSnapshot: () => createAtlasExploreSnapshot(CATALOG),
    getCatalog: () => CATALOG,
    canEditView: () => true,
    applyCommands: () => {
      applyCalls += 1;
      return true;
    },
    loadRuntimeModule: async () => mock.mod,
  });

  doc.getElementById('assistant-load-mirror').click();
  await flushMicrotasks();

  // First run an explanation so hasGeneratedExplanation becomes true
  doc.getElementById('assistant-prompt').value = 'Explain this view';
  doc.getElementById('assistant-run-view').click();
  await flushMicrotasks();
  assert.equal(doc.getElementById('assistant-explanation-text').textContent, 'Grounded answer.');

  // Now start Create view, then close + clearUndo() simulating Reset / Enter Lesson / Exit Lesson
  doc.getElementById('assistant-prompt').value = 'Set cutaway to 50';
  doc.getElementById('assistant-run-view').click();
  await flushMicrotasks();
  panel.clearUndo();

  assert.match(
    doc.getElementById('assistant-explanation-text').textContent,
    /View changed since the last reply/,
  );

  // Late resolution must not apply or re-enable Undo
  resolveDeferred({
    value: {
      intent: { action: 'cutaway', position: 50 },
      explanation: 'Cutaway set to 50.',
    },
    rawText: '{}',
  });
  await flushMicrotasks();
  assert.equal(applyCalls, 0);
  assert.equal(doc.getElementById('assistant-undo-view').disabled, true);
  assert.match(
    doc.getElementById('assistant-command-status').textContent,
    /cancelled/i,
  );
});

test('13. Overlapping load cancellation does not clobber a newer load attempt', async () => {
  const { doc } = createFakeAssistantDom();
  const deferredLoads = [];
  const mock = createMockRuntimeModule({
    onLoad: (opts) =>
      new Promise((resolve, reject) => {
        deferredLoads.push({ opts, resolve, reject });
      }),
  });

  createAssistantPanel({
    document: doc,
    navigator: {},
    WebAssembly: {},
    getSnapshot: () => createAtlasExploreSnapshot(CATALOG),
    getCatalog: () => CATALOG,
    canEditView: () => true,
    loadRuntimeModule: async () => mock.mod,
  });

  const loadBtn = doc.getElementById('assistant-load-mirror');
  const unloadBtn = doc.getElementById('assistant-unload');
  const stopBtn = doc.getElementById('assistant-stop');
  const statusEl = doc.getElementById('assistant-model-status');

  // Start load 1
  loadBtn.click();
  await flushMicrotasks();
  assert.equal(deferredLoads.length, 1);

  // Unload triggers abort on load 1 (delaying rejection until after load 2 starts)
  unloadBtn.click();
  await flushMicrotasks();
  assert.equal(deferredLoads[0].opts.signal.aborted, true);
  assert.equal(loadBtn.disabled, false);

  // Start load 2 before load 1 settles
  loadBtn.click();
  await flushMicrotasks();
  assert.equal(deferredLoads.length, 2);
  assert.equal(loadBtn.disabled, true);
  assert.equal(stopBtn.disabled, false);

  // Now load 1 finally rejects with AbortError
  const abortErr = new Error('aborted');
  abortErr.name = 'AbortError';
  deferredLoads[0].reject(abortErr);
  await flushMicrotasks();

  // Load 2 MUST still own UI state
  assert.equal(loadBtn.disabled, true);
  assert.equal(stopBtn.disabled, false);
  assert.equal(statusEl.textContent.includes('cancelled'), false);

  // Resolve load 2 cleanly
  deferredLoads[1].resolve();
  await flushMicrotasks();
  assert.equal(loadBtn.disabled, false);
  assert.match(statusEl.textContent, /^Ready on CPU/);
});

test('14. Idle timeout auto-unload immediately refreshes open drawer status and keeps Ask/Explain ready to reload while disabling Unload', async () => {
  const { doc } = createFakeAssistantDom();
  const mock = createMockRuntimeModule();

  createAssistantPanel({
    document: doc,
    navigator: {},
    WebAssembly: {},
    getSnapshot: () => createAtlasExploreSnapshot(CATALOG),
    getCatalog: () => CATALOG,
    canEditView: () => true,
    loadRuntimeModule: async () => mock.mod,
  });

  doc.getElementById('assistant-load-mirror').click();
  await flushMicrotasks();

  assert.equal(doc.getElementById('assistant-run-view').disabled, false);
  assert.equal(doc.getElementById('assistant-unload').disabled, false);

  // Emit ready phase -> both progressBar and progressText hide so #assistant-model-status is not duplicated
  mock.emitProgress({
    phase: 'ready',
    progress: 100,
    message: 'LFM2.5 ready',
  });
  assert.equal(doc.getElementById('assistant-progress-bar').hidden, true);
  assert.equal(doc.getElementById('assistant-progress-text').hidden, true);

  mock.setState('idle');
  mock.emitProgress({
    phase: 'idle',
    reason: 'idle-timeout',
    progress: 0,
    message: 'Model unloaded after inactivity.',
  });

  assert.match(doc.getElementById('assistant-model-status').textContent, /inactivity/i);
  assert.equal(doc.getElementById('assistant-run-view').disabled, false);
  assert.equal(doc.getElementById('assistant-unload').disabled, true);
});

test('15. Cancelled generation with real runtime.js resyncs open drawer once producer settles; wedged cancel still rescues', async () => {
  const { doc } = createFakeAssistantDom();
  let releaseProducer;
  let exitCalls = 0;

  class DeferredWllama {
    setCompat() {}
    isModelLoaded() {
      return true;
    }
    async loadModel() {}
    async exit() {
      exitCalls += 1;
    }
    async createChatCompletion(opts) {
      await new Promise((resolve) => {
        releaseProducer = resolve;
      });
      if (!opts.abortSignal?.aborted) {
        opts.onData?.({
          choices: [{ delta: { content: '{"intent":{"action":"cutaway","position":50},"explanation":"Done."}' }, finish_reason: 'stop' }],
        });
      }
    }
  }

  const panel = createAssistantPanel({
    document: doc,
    navigator: {},
    WebAssembly: {},
    getSnapshot: () => createAtlasExploreSnapshot(CATALOG),
    getCatalog: () => CATALOG,
    canEditView: () => true,
    applyCommands: () => true,
    stopWedgeTimeoutMs: 500,
    loadRuntimeModule: async () => ({
      createBrowserLlmRuntime: (opts) => createBrowserLlmRuntime({ ...opts, _WllamaClass: DeferredWllama }),
    }),
  });

  // Load local GGUF
  const localInput = doc.getElementById('assistant-local-files');
  localInput.files = [new Blob([new Uint8Array([0x47, 0x47, 0x55, 0x46, 0x03, 0x00, 0x00, 0x00])])];
  localInput.dispatchEvent('change');
  await flushMicrotasks();
  assert.equal(panel.getModelStatus().state, 'ready');

  // Start Create view, cancel via clearUndo(), then release deferred producer
  doc.getElementById('assistant-prompt').value = 'Set cutaway to 50';
  doc.getElementById('assistant-run-view').click();
  await flushMicrotasks();
  panel.clearUndo();
  assert.equal(doc.getElementById('assistant-run-view').disabled, true);
  assert.equal(doc.getElementById('assistant-stop').disabled, false);

  releaseProducer();
  await flushMicrotasks();
  assert.equal(panel.getModelStatus().state, 'ready');
  assert.equal(doc.getElementById('assistant-run-view').disabled, false);
  assert.equal(doc.getElementById('assistant-unload').disabled, false);
  assert.equal(exitCalls, 0);

  // Wedged producer after clearUndo() auto-rescues via stopWedgeTimeoutMs
  const { doc: doc2 } = createFakeAssistantDom();
  let releaseWedged;
  let exitCalls2 = 0;
  class WedgedWllama extends DeferredWllama {
    async exit() {
      exitCalls2 += 1;
    }
    async createChatCompletion() {
      await new Promise((resolve) => {
        releaseWedged = resolve;
      });
    }
  }
  const panel2 = createAssistantPanel({
    document: doc2,
    navigator: {},
    WebAssembly: {},
    getSnapshot: () => createAtlasExploreSnapshot(CATALOG),
    getCatalog: () => CATALOG,
    canEditView: () => true,
    stopWedgeTimeoutMs: 25,
    loadRuntimeModule: async () => ({
      createBrowserLlmRuntime: (opts) => createBrowserLlmRuntime({ ...opts, _WllamaClass: WedgedWllama }),
    }),
  });
  const localInput2 = doc2.getElementById('assistant-local-files');
  localInput2.files = [new Blob([new Uint8Array([0x47, 0x47, 0x55, 0x46, 0x03, 0x00, 0x00, 0x00])])];
  localInput2.dispatchEvent('change');
  await flushMicrotasks();
  doc2.getElementById('assistant-prompt').value = 'Set cutaway to 50';
  doc2.getElementById('assistant-run-view').click();
  await flushMicrotasks();
  panel2.clearUndo();
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(exitCalls2, 1);
  assert.equal(panel2.getModelStatus().state, 'idle');
  releaseWedged();
  await flushMicrotasks();
});

test('16. Undo and empty-explanation applies clear stale prose while preserving Undo depth; partial streams clear on clearUndo', async () => {
  const { doc } = createFakeAssistantDom();
  let explainIndex = 0;
  let emitProse = true;
  const mock = createMockRuntimeModule({
    generateStructured: async () => ({
      value: {
        intent: { action: 'cutaway', position: 40 },
        explanation: emitProse ? 'Set cutaway to 40.' : '',
      },
      rawText: '{}',
    }),
    chat: async function* (_messages, opts) {
      explainIndex += 1;
      const chunk = { delta: `Partial chunk ${explainIndex}`, done: false };
      opts.onChunk?.(chunk);
      yield chunk;
      const err = new Error('stopped');
      err.name = 'AbortError';
      throw err;
    },
  });

  const panel = createAssistantPanel({
    document: doc,
    navigator: {},
    WebAssembly: {},
    getSnapshot: () => createAtlasExploreSnapshot(CATALOG),
    getCatalog: () => CATALOG,
    canEditView: () => true,
    applyCommands: () => true,
    restoreSnapshot: () => true,
    loadRuntimeModule: async () => mock.mod,
  });

  doc.getElementById('assistant-load-mirror').click();
  await flushMicrotasks();

  const promptEl = doc.getElementById('assistant-prompt');
  const explainEl = doc.getElementById('assistant-explanation-text');
  const undoBtn = doc.getElementById('assistant-undo-view');

  // Apply two edits (depth 2): preserves streamed partial text on aborted Phase 2
  promptEl.value = 'Set cutaway to 40 (first edit)';
  doc.getElementById('assistant-run-view').click();
  await flushMicrotasks();
  assert.equal(explainEl.textContent, 'Partial chunk 1');

  emitProse = false;
  promptEl.value = 'Set cutaway to 40 (second edit)';
  doc.getElementById('assistant-run-view').click();
  await flushMicrotasks();
  assert.equal(explainEl.textContent, 'Partial chunk 2');

  // Re-apply with prose, then Undo -> clears prose while remaining Undo entry stays enabled
  emitProse = true;
  promptEl.value = 'Set cutaway to 40 (third edit)';
  doc.getElementById('assistant-run-view').click();
  await flushMicrotasks();
  assert.equal(explainEl.textContent, 'Partial chunk 3');

  undoBtn.click();
  await flushMicrotasks();
  assert.match(explainEl.textContent, /View restored by Undo/);
  assert.equal(undoBtn.disabled, false, 'Earlier Undo entries must remain available');

  // Interrupted explain stream after 1 delta still clears on subsequent clearUndo()
  promptEl.value = 'Explain this view';
  doc.getElementById('assistant-run-view').click();
  await flushMicrotasks();
  assert.equal(explainEl.textContent, 'Partial chunk 4');
  panel.clearUndo();
  assert.match(explainEl.textContent, /View changed since the last reply/);
});

test('17. Stop during deferred runtime import finalizes cancelled status and hides progress bar', async () => {
  const { doc } = createFakeAssistantDom();
  let resolveImport;
  const mock = createMockRuntimeModule();

  createAssistantPanel({
    document: doc,
    navigator: {},
    WebAssembly: {},
    getSnapshot: () => createAtlasExploreSnapshot(CATALOG),
    getCatalog: () => CATALOG,
    canEditView: () => true,
    loadRuntimeModule: () =>
      new Promise((resolve) => {
        resolveImport = () => resolve(mock.mod);
      }),
  });

  doc.getElementById('assistant-load-mirror').click();
  await flushMicrotasks();
  doc.getElementById('assistant-stop').click();
  assert.equal(doc.getElementById('assistant-model-status').textContent, 'Cancelling model load…');

  resolveImport();
  await flushMicrotasks();
  assert.equal(doc.getElementById('assistant-model-status').textContent, 'Model load cancelled.');
  assert.equal(doc.getElementById('assistant-progress-bar').hidden, true);
  assert.equal(mock.calls.load.length, 0);
  assert.equal(doc.getElementById('assistant-load-mirror').disabled, false);
});

test('18. Stop during workspace-cancelled generation requires click-twice confirmation before unloading', async () => {
  const { doc } = createFakeAssistantDom();
  let releaseProducer;
  let exitCalls = 0;

  class SlowAbortWllama {
    setCompat() {}
    isModelLoaded() {
      return true;
    }
    async loadModel() {}
    async exit() {
      exitCalls += 1;
    }
    async createChatCompletion() {
      await new Promise((resolve) => {
        releaseProducer = resolve;
      });
    }
  }

  const panel = createAssistantPanel({
    document: doc,
    navigator: {},
    WebAssembly: {},
    getSnapshot: () => createAtlasExploreSnapshot(CATALOG),
    getCatalog: () => CATALOG,
    canEditView: () => true,
    stopWedgeTimeoutMs: 5_000,
    loadRuntimeModule: async () => ({
      createBrowserLlmRuntime: (opts) => createBrowserLlmRuntime({ ...opts, _WllamaClass: SlowAbortWllama }),
    }),
  });

  const localInput = doc.getElementById('assistant-local-files');
  localInput.files = [new Blob([new Uint8Array([0x47, 0x47, 0x55, 0x46, 0x03, 0x00, 0x00, 0x00])])];
  localInput.dispatchEvent('change');
  await flushMicrotasks();

  doc.getElementById('assistant-prompt').value = 'Set cutaway to 50';
  doc.getElementById('assistant-run-view').click();
  await flushMicrotasks();

  panel.clearUndo();
  const stopBtn = doc.getElementById('assistant-stop');
  assert.equal(stopBtn.disabled, false);

  // First Stop click asks to confirm without unloading immediately
  stopBtn.click();
  await flushMicrotasks();
  assert.equal(exitCalls, 0);
  assert.match(doc.getElementById('assistant-command-status').textContent, /Click Stop again/i);

  // Second Stop click unloads once
  stopBtn.click();
  await flushMicrotasks();
  assert.equal(exitCalls, 1);
  assert.equal(panel.getModelStatus().state, 'idle');

  releaseProducer();
  await flushMicrotasks();
});

test('19. Create view and Undo warn honestly when rollback fails (never claiming unchanged), pause Explain until resync, and allow Undo retry', async () => {
  for (const isGlobal of [true, false]) {
    const { doc } = createFakeAssistantDom();
    const announcements = [];
    let applyMode = 'ok';
    let restoreMode = 'ok';
    let currentCutaway = 0;
    let currentPosition = [100, 20, 200];
    let synchronized = true;
    const baseSnapshot = createAtlasExploreSnapshot(CATALOG);
    const getLiveSnapshot = () => ({
      ...baseSnapshot,
      camera: {
        ...baseSnapshot.camera,
        position: [...currentPosition],
        target: [0, 0, 0],
      },
      cutaway: {
        ...baseSnapshot.cutaway,
        position: currentCutaway,
      },
    });
    const mock = createMockRuntimeModule({
      generateStructured: async () => {
        const pos = applyMode === 'recovery-failed' ? 60 : 50;
        return {
          value: {
            intent: { action: 'cutaway', position: pos },
            explanation: `Set cutaway to ${pos}.`,
          },
          rawText: '{}',
        };
      },
    });

    const panel = createAssistantPanel({
      document: doc,
      navigator: {},
      WebAssembly: {},
      getSnapshot: getLiveSnapshot,
      getCatalog: () => CATALOG,
      isGlobalAtlas: () => isGlobal,
      isViewSynchronized: () => synchronized,
      canEditView: () => true,
      applyCommands: () => {
        if (applyMode === 'recovery-failed') {
          synchronized = false;
          return {
            applied: false,
            code: 'ASSISTANT_APPLY_RECOVERY_FAILED',
            message: 'Rollback uncertain.',
          };
        }
        currentCutaway = 50;
        currentPosition = [0, 30, 350];
        synchronized = true;
        return true;
      },
      restoreSnapshot: () => {
        if (restoreMode === 'recovery-ok-false') {
          synchronized = false;
          return { ok: false, recoveryFailed: true };
        }
        if (restoreMode === 'recovery-applied-false') {
          synchronized = false;
          return {
            applied: false,
            code: 'ASSISTANT_APPLY_RECOVERY_FAILED',
            message: 'Rollback uncertain.',
          };
        }
        currentCutaway = 0;
        currentPosition = [100, 20, 200];
        synchronized = true;
        return true;
      },
      announce: (text) => announcements.push(text),
      loadRuntimeModule: async () => mock.mod,
    });

    doc.getElementById('assistant-load-mirror').click();
    await flushMicrotasks();

    // Seed prior explanation prose and Undo entry
    doc.getElementById('assistant-prompt').value = 'Set cutaway to 50';
    doc.getElementById('assistant-run-view').click();
    await flushMicrotasks();
    const explainEl = doc.getElementById('assistant-explanation-text');
    const runBtn = doc.getElementById('assistant-run-view');
    const undoBtn = doc.getElementById('assistant-undo-view');
    const statusEl = doc.getElementById('assistant-command-status');
    assert.equal(explainEl.textContent, 'Grounded answer.');
    assert.equal(undoBtn.disabled, false);
    assert.equal(runBtn.disabled, false);

    // Failed Create view rollback must NOT say "View unchanged", must warn, clear prior prose,
    // pause Explain, and show workspace-appropriate recovery instructions
    applyMode = 'recovery-failed';
    doc.getElementById('assistant-prompt').value = 'Set cutaway to 60';
    doc.getElementById('assistant-run-view').click();
    await flushMicrotasks();
    assert.equal(statusEl.textContent.startsWith('View unchanged'), false);
    assert.match(statusEl.textContent, /may have changed/i);
    assert.equal(statusEl.textContent.includes('Explain view'), false);
    assert.equal(announcements.at(-1), statusEl.textContent);
    assert.match(explainEl.textContent, /Explain view is paused/i);
    if (isGlobal) {
      assert.match(statusEl.textContent, /Reset Atlas/);
    } else {
      assert.match(statusEl.textContent, /Return to lesson or Exit lesson/);
    }
    assert.equal(runBtn.disabled, false);
    const chatCallsBeforePausedExplain = mock.calls.chat.length;
    await panel.syncAvailability();
    assert.equal(mock.calls.chat.length, chatCallsBeforePausedExplain);

    // First failed Create can be followed by a successful Create that resynchronizes Explain
    applyMode = 'ok';
    currentCutaway = 25;
    doc.getElementById('assistant-prompt').value = 'Set cutaway to 50';
    doc.getElementById('assistant-run-view').click();
    await flushMicrotasks();
    assert.equal(runBtn.disabled, false);
    assert.equal(explainEl.textContent, 'Grounded answer.');

    // Undo failing with { ok: false, recoveryFailed: true } clears prior prose, announces warning,
    // pauses Explain, and keeps Undo enabled for retry
    restoreMode = 'recovery-ok-false';
    undoBtn.click();
    await flushMicrotasks();
    assert.match(statusEl.textContent, /could not confirm full rollback/i);
    assert.equal(announcements.at(-1), statusEl.textContent);
    assert.match(explainEl.textContent, /Explain view is paused/i);
    assert.equal(explainEl.textContent.includes('Set cutaway to 50.'), false);
    assert.equal(runBtn.disabled, false);
    assert.equal(undoBtn.disabled, false);
    const chatCallsBeforePausedUndoExplain = mock.calls.chat.length;
    await panel.syncAvailability();
    assert.equal(mock.calls.chat.length, chatCallsBeforePausedUndoExplain);

    // Second failed Undo ({ applied: false, code: 'ASSISTANT_APPLY_RECOVERY_FAILED' }) keeps Undo enabled and Explain paused
    restoreMode = 'recovery-applied-false';
    undoBtn.click();
    await flushMicrotasks();
    assert.match(statusEl.textContent, /could not confirm full rollback/i);
    assert.equal(undoBtn.disabled, false);
    assert.equal(panel.canExplain(), false);

    // First successful Undo retry restores confirmed view and re-enables Explain with synchronized pose/cutaway
    // (one earlier AI edit remains on the Undo stack from seeding before the failed Create)
    restoreMode = 'ok';
    undoBtn.click();
    await flushMicrotasks();
    assert.equal(statusEl.textContent, 'Undid last AI view.');
    assert.match(explainEl.textContent, /View restored by Undo/i);
    assert.equal(undoBtn.disabled, false);
    assert.equal(panel.canExplain(), true);
    const chatCallsBeforeResyncedExplain = mock.calls.chat.length;
    doc.getElementById('assistant-prompt').value = 'Explain this view';
    runBtn.click();
    await flushMicrotasks();
    assert.equal(mock.calls.chat.length, chatCallsBeforeResyncedExplain + 1);
    const userPrompt = mock.calls.chat.at(-1).messages.map((m) => m.content).join('\n');
    assert.match(userPrompt, /0%/);
    assert.match(userPrompt, /100/);
    assert.match(userPrompt, /200/);

    // Second Undo empties the stack
    undoBtn.click();
    await flushMicrotasks();
    assert.equal(undoBtn.disabled, true);
  }
});

function createFakeOrbitElement() {
  const listeners = new Map();
  const makeTarget = () => ({
    clientWidth: 800,
    clientHeight: 600,
    style: {},
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatchEvent(event) {
      const ev = {
        preventDefault() {},
        stopPropagation() {},
        ...event,
      };
      for (const fn of [...(listeners.get(ev.type) ?? [])]) {
        fn.call(target, ev);
      }
    },
    setPointerCapture() {},
    releasePointerCapture() {},
    getRootNode() {
      return ownerDoc;
    },
  });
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
      const ev = {
        preventDefault() {},
        stopPropagation() {},
        ...event,
      };
      for (const fn of [...(docListeners.get(ev.type) ?? [])]) {
        fn.call(ownerDoc, ev);
      }
    },
  };
  const target = makeTarget();
  target.ownerDocument = ownerDoc;
  return { element: target, ownerDoc };
}

test('20. bindOrbitUserCameraEdit ignores motionless clicks and snapOrbitControls, and fires once before change on real drag/wheel', () => {
  for (const enableDamping of [false, true]) {
    const camera = new THREE.PerspectiveCamera(45, 4 / 3, 1, 5000);
    camera.position.set(100, 20, 200);
    const { element, ownerDoc } = createFakeOrbitElement();
    const controls = new OrbitControls(camera, element);
    controls.enableDamping = enableDamping;
    controls.target.set(0, 0, 0);
    controls.update();

    const events = [];
    const tracker = bindOrbitUserCameraEdit(controls, {
      onInteractionStart: () => events.push('start'),
      onUserCameraEdit: () => events.push('edit'),
    });
    controls.addEventListener('change', () => {
      events.push('change');
    });

    // Motionless pointerdown + pointerup fires start (1) and edit (0)
    element.dispatchEvent({
      type: 'pointerdown',
      pointerType: 'mouse',
      pointerId: 1,
      button: 0,
      clientX: 400,
      clientY: 300,
    });
    ownerDoc.dispatchEvent({
      type: 'pointerup',
      pointerType: 'mouse',
      pointerId: 1,
      button: 0,
      clientX: 400,
      clientY: 300,
    });
    assert.deepEqual(events, ['start']);

    // Programmatic snapOrbitControls fires edit (0)
    events.length = 0;
    snapOrbitControls(controls, [0, 30, 350], [0, 0, 0]);
    assert.equal(events.includes('edit'), false);

    // Real drag fires edit once, BEFORE subsequent change listener
    events.length = 0;
    element.dispatchEvent({
      type: 'pointerdown',
      pointerType: 'mouse',
      pointerId: 2,
      button: 0,
      clientX: 400,
      clientY: 300,
    });
    ownerDoc.dispatchEvent({
      type: 'pointermove',
      pointerType: 'mouse',
      pointerId: 2,
      clientX: 480,
      clientY: 310,
    });
    ownerDoc.dispatchEvent({
      type: 'pointermove',
      pointerType: 'mouse',
      pointerId: 2,
      clientX: 520,
      clientY: 320,
    });
    ownerDoc.dispatchEvent({
      type: 'pointerup',
      pointerType: 'mouse',
      pointerId: 2,
      clientX: 520,
      clientY: 320,
    });
    assert.equal(events.filter((e) => e === 'edit').length, 1);
    const editIdx = events.indexOf('edit');
    const firstChangeIdx = events.indexOf('change');
    assert.ok(editIdx > 0 && firstChangeIdx > editIdx, `expected edit before change, got ${JSON.stringify(events)}`);

    // Real wheel zoom fires edit once
    events.length = 0;
    element.dispatchEvent({
      type: 'wheel',
      clientX: 400,
      clientY: 300,
      deltaY: 120,
      deltaMode: 0,
    });
    assert.equal(events.filter((e) => e === 'edit').length, 1);

    tracker.dispose();
    controls.dispose();
  }
});

function saveTestGlobals(keys) {
  const saved = new Map();
  for (const key of keys) {
    saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  }
  return () => {
    for (const [key, desc] of saved) {
      if (desc === undefined) delete globalThis[key];
      else Object.defineProperty(globalThis, key, desc);
    }
  };
}

function createWorkspaceTestHarness({
  rendererAdapter,
  storage = null,
  panelsOverride = {},
  assistantPanelOverride = {},
  presenterOverride = {},
  startInLesson = false,
  lessonStateOverride = null,
  lessonSceneSnapshot = null,
  skipInitialActivate = false,
} = {}) {
  const byIdMap = new Map();
  const selectorMap = new Map();

  const makeNode = (id = '', tag = 'div') => {
    const node = {
      id,
      tagName: tag.toUpperCase(),
      hidden: false,
      open: false,
      inert: false,
      disabled: false,
      textContent: '',
      className: '',
      title: '',
      dataset: {},
      style: {},
      classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
      scrollTop: 0,
      children: [],
      parentNode: null,
      attributes: new Map(),
      get isConnected() {
        return this.parentNode !== null || Boolean(this._root);
      },
      getBoundingClientRect() {
        return { width: 800, height: 600, top: 0, left: 0 };
      },
      setAttribute(k, v) {
        this.attributes.set(k, String(v));
      },
      getAttribute(k) {
        return this.attributes.has(k) ? this.attributes.get(k) : null;
      },
      toggleAttribute(k, force) {
        const next = force === undefined ? !this.attributes.has(k) : Boolean(force);
        if (next) this.attributes.set(k, '');
        else this.attributes.delete(k);
        return next;
      },
      append(...nodes) {
        for (const child of nodes) {
          if (child.parentNode) {
            const idx = child.parentNode.children.indexOf(child);
            if (idx >= 0) child.parentNode.children.splice(idx, 1);
          }
          child.parentNode = this;
          this.children.push(child);
        }
      },
      replaceChildren(...nodes) {
        for (const child of this.children) child.parentNode = null;
        this.children = [];
        this.append(...nodes);
      },
      replaceWith(replacement) {
        const parent = this.parentNode;
        if (!parent) return;
        const idx = parent.children.indexOf(this);
        if (idx >= 0) {
          parent.children.splice(idx, 1, replacement);
          replacement.parentNode = parent;
          this.parentNode = null;
        }
      },
      querySelector() {
        return null;
      },
      addEventListener() {},
      removeEventListener() {},
      focus() {},
      scrollTo() {},
    };
    if (id) byIdMap.set(id, node);
    return node;
  };

  const root = makeNode('root', 'main');
  root._root = true;

  const ids = [
    'app',
    'page-scroll',
    'atlas-workspace',
    'atlas-mount',
    'atlas-project-links',
    'atlas-storage-controls',
    'atlas-storage-note',
    'stage',
    'stage-fallback',
    'viewer-console',
    'viewer-controls-fieldset',
    'viewer-controls-context',
    'viewer-policy-note',
    'fidelity-panel',
    'scene-count',
    'stage-heading',
    'scene-skip',
    'visual-selector',
    'visual-surface',
    'atlas-surface',
    'stage-caption',
    'stage-legend',
    'mode-atlas-btn',
    'mode-lesson-btn',
    'lesson-close-btn',
    'active-lesson-pill',
    'lesson-brand-title',
    'lesson-status',
    'lesson-actions-trigger',
    'atlas-icon-dock',
    'lesson-stage-header',
    'scene-unlock-trigger',
    'lesson-viewer-controls-trigger',
    'lessons-trigger',
    'fallback-message',
    'announcer',
  ];
  for (const id of ids) {
    const el = makeNode(id);
    root.append(el);
  }
  for (const sel of ['.stage-shell', '.site-footer', '.stage-hint']) {
    const el = makeNode('', 'div');
    root.append(el);
    selectorMap.set(sel, el);
  }

  const fakeDoc = {
    getElementById: (id) => byIdMap.get(id) ?? null,
    querySelector: (sel) => selectorMap.get(sel) ?? null,
    createElement: (tag) => makeNode('', tag),
    createTextNode: (text) => ({ textContent: String(text) }),
  };

  const mem = new Map();
  const storageWrites = [];
  const fakeStorage = storage ?? {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => {
      const str = String(v);
      mem.set(k, str);
      storageWrites.push({ key: k, value: str });
    },
    removeItem: (k) => { mem.delete(k); },
  };

  const windowListeners = new Map();
  const fakeLocation = {
    href: 'http://localhost:5180/',
    search: '',
  };
  const fakeHistory = {
    state: null,
    pushState(state, _title, url) {
      this.state = state;
      if (url !== undefined) {
        const parsed = new URL(String(url), fakeLocation.href);
        fakeLocation.href = parsed.href;
        fakeLocation.search = parsed.search;
      }
    },
    replaceState(state, _title, url) {
      this.pushState(state, _title, url);
    },
  };
  const defineGlobal = (key, value) => {
    Object.defineProperty(globalThis, key, {
      configurable: true,
      writable: true,
      value,
    });
  };

  const restoreGlobals = saveTestGlobals([
    'document',
    'window',
    'innerWidth',
    'location',
    'history',
    'addEventListener',
    'removeEventListener',
    'requestAnimationFrame',
    'cancelAnimationFrame',
  ]);

  let wc = null;
  let clearUndoCalls = 0;
  let fidelitySnapshot = null;
  let lastRenderExploreFidelityArgs = null;
  let savedViewsAvailable = null;
  let rendererUnavailable = false;
  let rendererContextLost = false;
  let rendererFallbackMessage = '';
  const appliedVisualOverlays = [];
  const beginExploreCameraCalls = [];
  const wrappedAdapter = rendererAdapter
    ? {
        ...rendererAdapter,
        setVisualOverlays: (overlays) => {
          appliedVisualOverlays.push(overlays);
          rendererAdapter.setVisualOverlays?.(overlays);
        },
        beginExploreCamera: (camera, opts) => {
          beginExploreCameraCalls.push({ camera, opts });
          rendererAdapter.beginExploreCamera?.(camera, opts);
        },
      }
    : rendererAdapter;
  const sceneSnapshot = lessonSceneSnapshot ?? createAtlasExploreSnapshot(CATALOG);
  const lessonScene = {
    title: 'Scene 1',
    snapshot: sceneSnapshot,
    fidelityIds: [],
  };

  try {
    defineGlobal('document', fakeDoc);
    defineGlobal('window', { localStorage: fakeStorage });
    defineGlobal('innerWidth', 1200);
    defineGlobal('location', fakeLocation);
    defineGlobal('history', fakeHistory);
    defineGlobal('addEventListener', (type, fn) => {
      if (!windowListeners.has(type)) windowListeners.set(type, new Set());
      windowListeners.get(type).add(fn);
    });
    defineGlobal('removeEventListener', (type, fn) => {
      windowListeners.get(type)?.delete(fn);
    });
    defineGlobal('requestAnimationFrame', (cb) => {
      const id = setTimeout(() => cb(0), 0);
      id?.unref?.();
      return id;
    });
    defineGlobal('cancelAnimationFrame', (id) => {
      clearTimeout(id);
    });

    wc = createWorkspaceController({
      dom: {
        app: byIdMap.get('app'),
        pageScroll: byIdMap.get('page-scroll'),
      },
      runtime: {
        getCatalog: () => CATALOG,
        getLessonLibrary: () => [],
        getLessonRuntime: () => null,
        ensureLessonRuntime: async () => null,
      },
      renderer: {
        getAdapter: () => wrappedAdapter,
        isUnavailable: () => rendererUnavailable,
        getFallbackMessage: () => rendererFallbackMessage,
        setAvailability: ({ unavailable, contextLost, fallbackMessage } = {}) => {
          if (unavailable !== undefined) rendererUnavailable = Boolean(unavailable);
          if (contextLost !== undefined) rendererContextLost = Boolean(contextLost);
          if (fallbackMessage !== undefined) rendererFallbackMessage = String(fallbackMessage ?? '');
        },
        refreshAdapter() {},
      },
      ui: {
        getPanels: () => ({
          resetAnatomyInspector() {},
          renderExploreFidelity(snapshot, includedFidelityIds, options) {
            fidelitySnapshot = snapshot;
            lastRenderExploreFidelityArgs = { snapshot, includedFidelityIds, options };
            panelsOverride.renderExploreFidelity?.(snapshot, includedFidelityIds, options);
          },
          closeFidelity() {},
          ...Object.fromEntries(
            Object.entries(panelsOverride).filter(([k]) => k !== 'renderExploreFidelity'),
          ),
        }),
        getDialogs: () => ({ closeAll() {}, renderLessonDrawer() {}, openLessonDrawer() {} }),
        getSavedViews: () => ({
          syncAvailability(available) {
            savedViewsAvailable = available;
          },
        }),
        getAssistantPanel: () => ({
          clearUndo() {
            clearUndoCalls += 1;
          },
          syncAvailability() {},
          ...assistantPanelOverride,
        }),
        getVisuals: () => ({ show() {}, selectedVisualId: 'atlas', setSelectedVisualId() {} }),
        getLightbox: () => ({ close() {} }),
        setTopbarStatus() {},
        setModelStatus() {},
        showLessonError() {},
      },
      presenter: {
        getState: () => lessonStateOverride ?? { navigation: null, lessonSourceKind: 'reference' },
        restoreState() {},
        setSourceKind() {},
        setDomMatchesCurrent() {},
        clearController() {},
        activatePreparedLesson() {},
        activeScene: () => (startInLesson ? lessonScene : null),
        activeCueTarget: () => (startInLesson ? { snapshot: sceneSnapshot } : null),
        activeSceneWithFidelity: () => (startInLesson ? lessonScene : null),
        renderLessonIdentity() {},
        renderAtlasIdentity() {},
        updateActivePresentation() {},
        syncSceneTransport() {},
        renderCascadeBar() {},
        clearTransientHighlights() {},
        syncScrollDrivenCascade() {},
        syncViewportAutoProseLabels() {},
        cancelSceneFocusSettlement() {},
        cancelCueScrollSettlement() {},
        cancelScrollFrame() {},
        setSuppressLessonScroll() {},
        ...presenterOverride,
      },
    });

    if (startInLesson) {
      byIdMap.get('app').dataset.state = 'ready';
      wc.workspace.mode = 'lesson';
      wc.workspace.phase = 'lesson';
      wc.setActiveLessonKey('checked:test-lesson');
    } else if (!skipInitialActivate) {
      wc.prepareInitialAtlasWorkspace();
      wc.activateInitialAtlasRenderer();
    }
  } catch (err) {
    try {
      wc?.flushAtlasSave();
    } finally {
      restoreGlobals();
    }
    throw err;
  }

  return {
    wc,
    byId: byIdMap,
    fakeHistory,
    getClearUndoCalls: () => clearUndoCalls,
    getFidelitySnapshot: () => fidelitySnapshot,
    getLastRenderExploreFidelityArgs: () => lastRenderExploreFidelityArgs,
    getAppliedVisualOverlays: () => appliedVisualOverlays,
    getBeginExploreCameraCalls: () => beginExploreCameraCalls,
    getStorageWrites: () => storageWrites,
    getSavedViewsAvailable: () => savedViewsAvailable,
    isRendererUnavailable: () => rendererUnavailable,
    isRendererContextLost: () => rendererContextLost,
    getRendererFallbackMessage: () => rendererFallbackMessage,
    restoreContext() {
      rendererUnavailable = false;
      rendererContextLost = false;
      rendererFallbackMessage = '';
    },
    async dispatchPopstate() {
      const listeners = [...(windowListeners.get('popstate') ?? [])];
      for (const fn of listeners) {
        await fn({ type: 'popstate', state: fakeHistory.state });
      }
      await new Promise((resolve) => setTimeout(resolve, 15));
    },
    restore() {
      try {
        wc.flushAtlasSave();
      } finally {
        restoreGlobals();
      }
    },
  };
}

test('21. createWorkspaceController preserves trusted baseline on failed rollback, reconciles live camera edits, and guards applyGlobalAtlasSnapshot', () => {
  const baselinePose = { position: [120, 40, 260], target: [0, 0, 0] };
  const untrustedPose = { position: [-40, 15, 310], target: [0, 0, 0] };
  const userPose = { position: [80, 60, 290], target: [0, 0, 0] };

  let liveCamera = baselinePose;
  let applyCount = 0;
  let failMode = 'none'; // 'none' | 'always' | 'once'
  const appliedSnapshots = [];

  const rendererAdapter = {
    resizeToStage() {},
    apply(snapshot) {
      applyCount += 1;
      if (failMode === 'always') {
        throw new Error('forced renderer failure');
      }
      if (failMode === 'once') {
        failMode = 'none';
        throw new Error('forced single renderer failure');
      }
      appliedSnapshots.push(snapshot);
    },
    beginExploreCamera() {},
    setExploreCommandHandler() {},
    syncExplorePanel() {},
    captureRenderedCamera: () => liveCamera,
  };

  const harness = createWorkspaceTestHarness({ rendererAdapter });
  const prevConsoleError = console.error;
  console.error = () => {};
  try {
    const { wc } = harness;
    assert.equal(wc.isViewSynchronized(), true);
    const baselineCutaway = wc.getExploreState().snapshot.cutaway.position;

    // 1. Failed assistant command batch whose renderer apply mutates the live camera before throwing
    //    and whose rollback ALSO throws leaves view unsynchronized and preserves the original
    //    trusted baseline (baselinePose, not the dirty camera left behind by the failed apply).
    failMode = 'always';
    const origApply = rendererAdapter.apply;
    rendererAdapter.apply = (snapshot) => {
      liveCamera = untrustedPose;
      return origApply(snapshot);
    };
    const fail1 = wc.applyExploreCommandBatch([{ type: 'cutaway.set', position: 40 }], { source: 'assistant' });
    rendererAdapter.apply = origApply;
    assert.equal(fail1.applied, false);
    assert.equal(fail1.code, 'ASSISTANT_APPLY_RECOVERY_FAILED');
    assert.equal(wc.isViewSynchronized(), false);

    const trustedAfterFail = wc.getUnsynchronizedTrustedSnapshot();
    assert.ok(trustedAfterFail);
    assert.deepEqual(trustedAfterFail.camera.position, baselinePose.position);
    assert.equal(trustedAfterFail.cutaway.position, baselineCutaway);

    // 2. Subsequent failed retry must NOT overwrite unsynchronizedTrustedSnapshot with live camera.
    liveCamera = { position: [200, 100, 150], target: [0, 0, 0] };
    const fail2 = wc.applyExploreCommandBatch([{ type: 'cutaway.set', position: 65 }], { source: 'assistant' });
    assert.equal(fail2.applied, false);
    assert.equal(fail2.code, 'ASSISTANT_APPLY_RECOVERY_FAILED');
    assert.equal(wc.isViewSynchronized(), false);
    assert.deepEqual(wc.getUnsynchronizedTrustedSnapshot().camera.position, baselinePose.position);
    assert.equal(wc.getUnsynchronizedTrustedSnapshot().cutaway.position, baselineCutaway);
    assert.deepEqual(wc.getTrustedAtlasSnapshot().camera.position, baselinePose.position);

    // 3. A successful non-camera edit while unsynchronized pins camera to the trusted baseline pose
    //    instead of absorbing the untrusted live camera.
    failMode = 'none';
    const retryOk = wc.applyExploreCommandBatch([{ type: 'cutaway.set', position: 35 }], { source: 'assistant' });
    assert.equal(retryOk, true);
    assert.equal(wc.isViewSynchronized(), true);
    assert.equal(wc.getExploreState().snapshot.cutaway.position, 35);
    assert.deepEqual(wc.getExploreState().snapshot.camera.position, baselinePose.position);

    // 4. Real user camera edit while unsynchronized reconciles with the user's live camera
    //    and preserves trusted non-camera settings (cutaway = 35).
    failMode = 'always';
    rendererAdapter.apply = (snapshot) => {
      liveCamera = untrustedPose;
      return origApply(snapshot);
    };
    const fail3 = wc.applyExploreCommandBatch([{ type: 'cutaway.set', position: 80 }], { source: 'assistant' });
    rendererAdapter.apply = origApply;
    assert.equal(fail3.code, 'ASSISTANT_APPLY_RECOVERY_FAILED');
    assert.equal(wc.isViewSynchronized(), false);
    assert.equal(wc.getUnsynchronizedTrustedSnapshot().cutaway.position, 35);

    const clearUndoBefore = harness.getClearUndoCalls();
    liveCamera = userPose;
    failMode = 'none';
    wc.handleUserCameraEdit();
    assert.equal(wc.isViewSynchronized(), true);
    assert.deepEqual(wc.getExploreState().snapshot.camera.position, userPose.position);
    assert.equal(wc.getExploreState().snapshot.cutaway.position, 35);
    assert.equal(harness.getFidelitySnapshot().cutaway.position, 35);
    assert.ok(harness.getClearUndoCalls() > clearUndoBefore);

    // 5. applyGlobalAtlasSnapshot (assistant): apply fails, rollback succeeds -> returns false & stays synchronized.
    const candidateSnap = {
      ...wc.getExploreState().snapshot,
      cutaway: { ...wc.getExploreState().snapshot.cutaway, position: 70 },
    };
    const countBefore = applyCount;
    failMode = 'once';
    const rollbackOk = wc.applyGlobalAtlasSnapshot(candidateSnap, false, 'Restore probe', { source: 'assistant' });
    assert.equal(rollbackOk, false);
    assert.equal(wc.isViewSynchronized(), true);
    assert.equal(applyCount, countBefore + 2);
    assert.equal(appliedSnapshots.at(-1).cutaway.position, 35);

    // 6. applyGlobalAtlasSnapshot (assistant): apply AND rollback both fail -> recoveryFailed & unsynchronized.
    failMode = 'always';
    rendererAdapter.apply = (snapshot) => {
      liveCamera = untrustedPose;
      return origApply(snapshot);
    };
    const rollbackFail = wc.applyGlobalAtlasSnapshot(candidateSnap, false, 'Restore probe', { source: 'assistant' });
    rendererAdapter.apply = origApply;
    assert.deepEqual(rollbackFail, { ok: false, recoveryFailed: true });
    assert.equal(wc.isViewSynchronized(), false);
    assert.equal(wc.getUnsynchronizedTrustedSnapshot().cutaway.position, 35);
    assert.deepEqual(wc.getUnsynchronizedTrustedSnapshot().camera.position, userPose.position);
  } finally {
    console.error = prevConsoleError;
    harness.restore();
  }
});

test('21b. 2-mode switchToAtlas preserves Atlas Home, clears unsynchronized guard on popstate, and avoids inspect mode', async () => {
  const baselineSnap = createAtlasExploreSnapshot(CATALOG);
  const customAtlasSnap = { ...baselineSnap, cutaway: { ...baselineSnap.cutaway, position: 33 } };
  let liveCamera = {
    position: [...baselineSnap.camera.position],
    target: [...baselineSnap.camera.target],
  };
  let failApply = false;

  const rendererAdapter = {
    resizeToStage() {},
    capture: () => baselineSnap,
    captureRenderedCamera: () => liveCamera,
    apply() {
      if (failApply) {
        throw new Error('forced atlas apply failure');
      }
    },
    beginExploreCamera() {},
    setExploreCommandHandler() {},
    syncExplorePanel() {},
    endExplore() {},
  };

  const harness = createWorkspaceTestHarness({
    rendererAdapter,
    startInLesson: true,
    lessonSceneSnapshot: baselineSnap,
    lessonStateOverride: {
      lesson: { id: 'test-lesson', title: 'Test Lesson', visuals: [] },
      presentation: { scenes: [{ title: 'Scene 1' }], entryScene: null },
      navigation: { activeIndex: 0 },
      activeCueId: null,
      activeStepId: null,
      lessonSourceKind: 'reference',
    },
  });
  const prevConsoleError = console.error;
  console.error = () => {};
  try {
    const { wc } = harness;
    wc.setStoredAtlasState(customAtlasSnap, true);
    wc.switchToAtlas(null);
    assert.equal(harness.fakeHistory.state?.mode, 'atlas');
    assert.equal(wc.workspace.atlas.persistentSnapshot.cutaway.position, 33);
    assert.equal(wc.getExploreState().snapshot.cutaway.position, 33);
    wc.bindWorkspaceHistory();

    // Put the controller into the unsynchronized state via a double-failed assistant batch.
    failApply = true;
    const failedBatch = wc.applyExploreCommandBatch(
      [{ type: 'cutaway.set', position: 45 }],
      { source: 'assistant' },
    );
    assert.equal(failedBatch.code, 'ASSISTANT_APPLY_RECOVERY_FAILED');
    assert.equal(wc.isViewSynchronized(), false);
    assert.ok(wc.getUnsynchronizedTrustedSnapshot());

    // Successful popstate restore clears the unsynchronized guard and bumps assistant revision.
    failApply = false;
    const revBefore = wc.getAssistantViewRevision();
    const clearUndoBefore = harness.getClearUndoCalls();
    await harness.dispatchPopstate();
    assert.equal(wc.isViewSynchronized(), true);
    assert.equal(wc.getUnsynchronizedTrustedSnapshot(), null);
    assert.ok(wc.getAssistantViewRevision() > revBefore);
    assert.ok(harness.getClearUndoCalls() > clearUndoBefore);

    // Failed Atlas restore enters fallback honestly via failExplore.
    failApply = true;
    await harness.dispatchPopstate();
    assert.equal(harness.isRendererUnavailable(), true);
    assert.match(harness.getRendererFallbackMessage(), /could not display the requested state/i);
  } finally {
    console.error = prevConsoleError;
    harness.restore();
  }
});

test('21c. Atlas restore failure from unsynchronized state clears guard and preserves persistentSnapshot across fallback', async () => {
  // Case 1: home-origin Atlas commit failure while unsynchronized preserves trusted baseline across fallback & queued saves
  {
    const baselineSnap = createAtlasExploreSnapshot(CATALOG);
    const trustedPose = { position: [120, 40, 260], target: [0, 0, 0] };
    const dirtyPose = { position: [-40, 15, 310], target: [0, 0, 0] };
    let liveCamera = trustedPose;
    let failApply = false;
    const rendererAdapter = {
      resizeToStage() {},
      capture: () => baselineSnap,
      captureRenderedCamera: () => liveCamera,
      apply() {
        if (failApply) {
          liveCamera = dirtyPose;
          throw new Error('forced home atlas failure from unsynchronized state');
        }
      },
      beginExploreCamera() {},
      setExploreCommandHandler() {},
      syncExplorePanel() {},
      endExplore() {},
    };

    const harness = createWorkspaceTestHarness({ rendererAdapter });
    const prevConsoleError = console.error;
    console.error = () => {};
    try {
      const { wc } = harness;
      const baselineCutaway = wc.getExploreState().snapshot.cutaway.position;
      wc.scheduleAtlasSave();

      failApply = true;
      const failedBatch = wc.applyExploreCommandBatch(
        [{ type: 'cutaway.set', position: 55 }],
        { source: 'assistant' },
      );
      assert.equal(failedBatch.code, 'ASSISTANT_APPLY_RECOVERY_FAILED');
      assert.equal(wc.isViewSynchronized(), false);
      assert.deepEqual(wc.getUnsynchronizedTrustedSnapshot().camera.position, trustedPose.position);

      const manualResult = wc.applyGlobalAtlasSnapshot(
        wc.getExploreState().snapshot,
        false,
        'Manual apply',
        { source: 'manual' },
      );
      assert.equal(manualResult, false);
      assert.equal(harness.isRendererUnavailable(), true);
      assert.equal(wc.getUnsynchronizedTrustedSnapshot(), null);
      assert.equal(wc.isViewSynchronized(), true);
      assert.match(harness.getRendererFallbackMessage(), /could not display the requested state/i);

      assert.deepEqual(wc.getExploreState().snapshot.camera.position, trustedPose.position);
      assert.deepEqual(wc.workspace.atlas.activeSnapshot.camera.position, trustedPose.position);
      assert.deepEqual(wc.workspace.atlas.persistentSnapshot.camera.position, trustedPose.position);
      assert.deepEqual(wc.getTrustedAtlasSnapshot().camera.position, trustedPose.position);
      assert.equal(wc.getExploreState().snapshot.cutaway.position, baselineCutaway);

      wc.flushAtlasSave();
      const lastWrite = harness.getStorageWrites().at(-1);
      assert.ok(lastWrite);
      const saved = JSON.parse(lastWrite.value);
      assert.deepEqual(saved.snapshot.camera.position, trustedPose.position);
      assert.equal(saved.snapshot.cutaway.position, baselineCutaway);

      const writeCountAfterFlush = harness.getStorageWrites().length;
      liveCamera = { position: [210, 90, 140], target: [0, 0, 0] };
      wc.handleCameraChange();
      wc.flushAtlasSave();
      assert.equal(harness.getStorageWrites().length, writeCountAfterFlush);
    } finally {
      console.error = prevConsoleError;
      harness.restore();
    }
  }
});

test('21d. inline Unlock 3D stays isolated from Atlas Home and closeActiveLesson preserves persistentSnapshot', async () => {
  const globalSnap = { ...createAtlasExploreSnapshot(CATALOG), cutaway: { position: 27 } };
  const baseSnap = {
    ...createAtlasExploreSnapshot(CATALOG),
    visibility: { entities: ['region.lgn'] },
  };
  const baseScene = {
    title: 'Unlock scene',
    snapshot: baseSnap,
    fidelityIds: ['fidelity.julich-regions'],
    visualOverlays: EMPTY_VISUAL_OVERLAYS,
  };
  const applied = [];
  const rendererAdapter = {
    resizeToStage() {},
    capture: () => baseSnap,
    captureRenderedCamera: () => ({ position: [...baseSnap.camera.position], target: [...baseSnap.camera.target] }),
    apply(s) { applied.push(s); },
    beginExploreCamera() {},
    setExploreCommandHandler() {},
    syncExplorePanel() {},
    endExplore() {},
  };

  const harness = createWorkspaceTestHarness({
    rendererAdapter,
    startInLesson: true,
    lessonSceneSnapshot: baseSnap,
    lessonStateOverride: {
      lesson: { id: 'unlock-lesson', title: 'Unlock Lesson', visuals: [] },
      presentation: { scenes: [baseScene], entryScene: null },
      navigation: { activeIndex: 0 },
      activeCueId: null,
      activeStepId: null,
      lessonSourceKind: 'reference',
    },
    presenterOverride: {
      activeScene: () => baseScene,
      activeCueTarget: () => ({ snapshot: baseSnap, visualOverlays: EMPTY_VISUAL_OVERLAYS, fidelityIds: [] }),
      activeSceneWithFidelity: () => baseScene,
    },
  });
  try {
    const { wc } = harness;
    wc.setStoredAtlasState(globalSnap, true);
    wc.workspace.lesson.candidate = {
      lesson: { id: 'unlock-lesson', title: 'Unlock Lesson', visuals: [] },
      presentation: { scenes: [baseScene], entryScene: null },
    };

    assert.equal(wc.toggleLessonSceneUnlock(), true);
    assert.equal(wc.isLessonSceneUnlocked(), true);
    assert.equal(wc.applyExploreCommandBatch([{ type: 'cutaway.set', position: 60 }]), true);
    assert.equal(applied.at(-1).cutaway.position, 60);
    // Atlas Home snapshot MUST remain untouched.
    assert.equal(wc.workspace.atlas.persistentSnapshot.cutaway.position, 27);

    // Close lesson [×] returns to Atlas Home without wiping persistentSnapshot.
    wc.closeActiveLesson({ force: true });
    assert.equal(wc.workspace.mode, 'atlas');
    assert.equal(wc.workspace.lesson.candidate, null);
    assert.equal(wc.isLessonSceneUnlocked(), false);
    assert.equal(wc.workspace.atlas.persistentSnapshot.cutaway.position, 27);
    assert.equal(wc.getExploreState().snapshot.cutaway.position, 27);
  } finally {
    harness.restore();
  }
});

test('21e. commitAtlasView keeps rendered, canonical, and saved state consistent on late notification and early fidelity errors (C3)', () => {
  const baselineSnap = createAtlasExploreSnapshot(CATALOG);
  let lastAppliedCutaway = baselineSnap.cutaway.position;
  let throwSyncOnce = false;
  let throwFidelityOnce = false;

  const rendererAdapter = {
    resizeToStage() {},
    capture: () => baselineSnap,
    captureRenderedCamera: () => ({ position: [...baselineSnap.camera.position], target: [...baselineSnap.camera.target] }),
    apply(snap) {
      lastAppliedCutaway = snap.cutaway.position;
    },
    beginExploreCamera() {},
    setExploreCommandHandler() {},
    syncExplorePanel() {},
    endExplore() {},
  };

  const harness = createWorkspaceTestHarness({
    rendererAdapter,
    assistantPanelOverride: {
      syncAvailability() {
        if (throwSyncOnce) {
          throwSyncOnce = false;
          throw new Error('late syncAvailability failure');
        }
      },
    },
    panelsOverride: {
      renderExploreFidelity() {
        if (throwFidelityOnce) {
          throwFidelityOnce = false;
          throw new Error('early fidelity failure');
        }
      },
    },
  });
  const prevConsoleError = console.error;
  console.error = () => {};
  try {
    const { wc } = harness;

    // 1. Late post-commit notification throw on scheduled assistant batch does NOT roll back a committed view.
    throwSyncOnce = true;
    assert.equal(wc.applyExploreCommandBatch([{ type: 'cutaway.set', position: 55 }], { source: 'assistant' }), true);
    wc.flushAtlasSave();
    assert.equal(lastAppliedCutaway, 55);
    assert.equal(wc.getExploreState().snapshot.cutaway.position, 55);
    assert.equal(wc.workspace.atlas.persistentSnapshot.cutaway.position, 55);
    assert.equal(JSON.parse(harness.getStorageWrites().at(-1).value).snapshot.cutaway.position, 55);
    assert.equal(wc.isViewSynchronized(), true);

    // 2. Late post-commit notification throw on flushed assistant snapshot restore stays committed cleanly.
    const snap30 = { ...wc.getExploreState().snapshot, cutaway: { ...wc.getExploreState().snapshot.cutaway, position: 30 } };
    throwSyncOnce = true;
    assert.equal(wc.applyGlobalAtlasSnapshot(snap30, false, 'Restore 30', { source: 'assistant' }), true);
    assert.equal(lastAppliedCutaway, 30);
    assert.equal(wc.getExploreState().snapshot.cutaway.position, 30);
    assert.equal(JSON.parse(harness.getStorageWrites().at(-1).value).snapshot.cutaway.position, 30);

    // 3. Early Phase 1 failure (renderExploreFidelity throw) on assistant batch rolls back renderer AND writes nothing.
    const writesBeforeBatchFail = harness.getStorageWrites().length;
    throwFidelityOnce = true;
    assert.equal(wc.applyExploreCommandBatch([{ type: 'cutaway.set', position: 77 }], { source: 'assistant' }), false);
    wc.flushAtlasSave();
    assert.equal(lastAppliedCutaway, 30);
    assert.equal(wc.getExploreState().snapshot.cutaway.position, 30);
    assert.equal(wc.workspace.atlas.persistentSnapshot.cutaway.position, 30);
    assert.equal(harness.getStorageWrites().length, writesBeforeBatchFail);

    // 4. Early Phase 1 failure on flushed snapshot restore leaves rejected candidate out of storage.
    const snap88 = { ...wc.getExploreState().snapshot, cutaway: { ...wc.getExploreState().snapshot.cutaway, position: 88 } };
    const writesBeforeSnapFail = harness.getStorageWrites().length;
    throwFidelityOnce = true;
    assert.equal(wc.applyGlobalAtlasSnapshot(snap88, false, 'Restore 88', { source: 'assistant' }), false);
    assert.equal(lastAppliedCutaway, 30);
    assert.equal(wc.getExploreState().snapshot.cutaway.position, 30);
    assert.equal(JSON.parse(harness.getStorageWrites().at(-1)?.value ?? '{"snapshot":{"cutaway":{"position":30}}}').snapshot.cutaway.position, 30);
    assert.equal(harness.getStorageWrites().length, writesBeforeSnapFail);
  } finally {
    console.error = prevConsoleError;
    harness.restore();
  }
});

test('21f. rollback, checkpoint, and non-persistent global restore contracts (P2-4, P3-2: kills M2, M7, M9, M10; guards two-phase manual rollback and local URL revocation)', async () => {
  // M2: starting already unsynchronized, a second assistant batch that rolls back cleanly uses the trusted camera.
  {
    const trustedCam = { position: [120, 40, 260], target: [0, 0, 0] };
    const dirtyCam = { position: [-60, 20, 320], target: [0, 0, 0] };
    let liveCam = trustedCam;
    let failMode = 'none';
    const applied = [];
    const adapter = {
      resizeToStage() {},
      apply(snap) {
        applied.push(snap);
        if (failMode === 'always') {
          liveCam = dirtyCam;
          throw new Error('double failure');
        }
        if (failMode === 'once') {
          failMode = 'none';
          throw new Error('single failure');
        }
      },
      beginExploreCamera() {},
      setExploreCommandHandler() {},
      syncExplorePanel() {},
      captureRenderedCamera: () => liveCam,
    };
    const harness = createWorkspaceTestHarness({ rendererAdapter: adapter });
    const prevConsoleError = console.error;
    console.error = () => {};
    try {
      const { wc } = harness;
      failMode = 'always';
      assert.equal(wc.applyExploreCommandBatch([{ type: 'cutaway.set', position: 40 }], { source: 'assistant' }).code, 'ASSISTANT_APPLY_RECOVERY_FAILED');
      assert.equal(wc.isViewSynchronized(), false);

      // Diverge prevCanonical.camera from unsynchronizedTrustedSnapshot.camera to distinguish M2.
      wc.getExploreState().snapshot = {
        ...wc.getExploreState().snapshot,
        camera: { ...wc.getExploreState().snapshot.camera, position: [9, 9, 9] },
      };
      failMode = 'once';
      applied.length = 0;
      assert.equal(wc.applyExploreCommandBatch([{ type: 'cutaway.set', position: 50 }], { source: 'assistant' }), false);
      assert.equal(applied.length, 2);
      assert.deepEqual(applied[1].camera.position, trustedCam.position);
      assert.equal(wc.isViewSynchronized(), true);
    } finally {
      console.error = prevConsoleError;
      harness.restore();
    }
  }

  // M4: manual applyExploreCommandBatch failure in home origin leaves exploreState and workspace.atlas unchanged.
  {
    const baseSnap = createAtlasExploreSnapshot(CATALOG);
    let failNext = false;
    const adapter = {
      resizeToStage() {},
      apply() {
        if (failNext) {
          failNext = false;
          throw new Error('manual batch throw');
        }
      },
      beginExploreCamera() {},
      setExploreCommandHandler() {},
      syncExplorePanel() {},
      captureRenderedCamera: () => ({ position: [...baseSnap.camera.position], target: [...baseSnap.camera.target] }),
    };
    const harness = createWorkspaceTestHarness({ rendererAdapter: adapter });
    const prevConsoleError = console.error;
    console.error = () => {};
    try {
      const { wc } = harness;
      const beforeSnap = wc.getExploreState().snapshot;
      const beforeKind = wc.getExploreState().kind;
      const beforeFid = wc.getExploreState().includedFidelityIds;
      failNext = true;
      assert.equal(wc.applyExploreCommandBatch([{ type: 'cutaway.set', position: 60 }], { source: 'manual' }), false);
      assert.deepEqual(wc.getExploreState().snapshot, beforeSnap);
      assert.equal(wc.getExploreState().kind, beforeKind);
      assert.deepEqual(wc.getExploreState().includedFidelityIds, beforeFid);
      assert.deepEqual(wc.workspace.atlas.activeSnapshot, beforeSnap);
      assert.deepEqual(wc.workspace.atlas.persistentSnapshot, beforeSnap);
    } finally {
      console.error = prevConsoleError;
      harness.restore();
    }
  }

  // M8, M9, M10: failed openLocalCandidate revokes staged blob URL and restores activeLessonKey + sourceKind.
  {
    const createdUrls = [];
    const revokedUrls = [];
    const origCreate = URL.createObjectURL;
    const origRevoke = URL.revokeObjectURL;
    URL.createObjectURL = () => {
      const url = `blob:staged-${createdUrls.length + 1}`;
      createdUrls.push(url);
      return url;
    };
    URL.revokeObjectURL = (url) => { revokedUrls.push(url); };
    const sourceKinds = [];
    const baseSnap = createAtlasExploreSnapshot(CATALOG);
    const adapter = {
      resizeToStage() {},
      capture: () => baseSnap,
      captureRenderedCamera: () => ({ position: [...baseSnap.camera.position], target: [...baseSnap.camera.target] }),
      apply() {},
      beginExploreCamera() {},
      setExploreCommandHandler() {},
      syncExplorePanel() {},
      endExplore() {},
    };
    let activateCalls = 0;
    const harness = createWorkspaceTestHarness({
      rendererAdapter: adapter,
      startInLesson: true,
      lessonSceneSnapshot: baseSnap,
      lessonStateOverride: {
        lesson: { id: 'orig', title: 'Orig', visuals: [] },
        presentation: { scenes: [{ title: 'Scene 1' }], entryScene: null },
        navigation: { activeIndex: 0 },
        activeCueId: null,
        activeStepId: null,
        lessonSourceKind: 'reference',
      },
      presenterOverride: {
        setSourceKind(kind) { sourceKinds.push(kind); },
        activatePreparedLesson() {
          activateCalls += 1;
          if (activateCalls === 1) throw new Error('forced local activation error');
        },
      },
    });
    const prevConsoleError = console.error;
    console.error = () => {};
    try {
      const { wc } = harness;
      assert.equal(wc.getActiveLessonKey(), 'checked:test-lesson');
      const result = wc.openLocalCandidate(
        { lesson: { title: 'Broken Local' }, presentation: { scenes: [], entryScene: null } },
        new Map([['media/one.svg', { name: 'one.svg' }]]),
      );
      assert.equal(result.ok, false);
      assert.equal(createdUrls.length, 1);
      assert.ok(revokedUrls.includes(createdUrls[0]), 'staged blob URL must be revoked on failed entry');
      assert.equal(wc.getActiveLessonKey(), 'checked:test-lesson');
      assert.equal(sourceKinds.at(-1), 'reference');
    } finally {
      console.error = prevConsoleError;
      URL.createObjectURL = origCreate;
      URL.revokeObjectURL = origRevoke;
      harness.restore();
    }
  }

  // M7 (P3-2): showPersistentAtlasState does not promote default snapshot into workspace.atlas.persistentSnapshot.
  {
    const baseSnap = createAtlasExploreSnapshot(CATALOG);
    const adapter = {
      resizeToStage() {},
      capture: () => baseSnap,
      captureRenderedCamera: () => ({ position: [...baseSnap.camera.position], target: [...baseSnap.camera.target] }),
      apply() {},
      beginExploreCamera() {},
      setExploreCommandHandler() {},
      syncExplorePanel() {},
      endExplore() {},
    };
    const harness = createWorkspaceTestHarness({ rendererAdapter: adapter, skipInitialActivate: true });
    try {
      const { wc } = harness;
      wc.setStoredAtlasState(null, false);
      wc.prepareInitialAtlasWorkspace();
      wc.activateInitialAtlasRenderer();
      wc.setStoredAtlasState(null, false);
      wc.bindWorkspaceHistory();

      harness.fakeHistory.state = { mode: 'atlas' };
      await harness.dispatchPopstate();
      const firstCall = harness.getBeginExploreCameraCalls().at(-1);
      assert.equal(firstCall?.opts?.fitToStage, true);
      assert.equal(wc.workspace.atlas.persistentSnapshot, null);

      harness.fakeHistory.state = { mode: 'atlas' };
      await harness.dispatchPopstate();
      const secondCall = harness.getBeginExploreCameraCalls().at(-1);
      assert.equal(secondCall?.opts?.fitToStage, true);
      assert.equal(wc.workspace.atlas.persistentSnapshot, null);
    } finally {
      harness.restore();
    }
  }
});

test('21g. handleRendererContextLost flushes pending camera saves before marking unavailable without overriding recovery guards (R2-C1)', async () => {
  const acceptedPose = { position: [120, 40, 260], target: [2, 3, 4] };
  const dirtyPose = { position: [-40, 15, 310], target: [0, 0, 0] };

  // Case 1: natural 250 ms debounce during context loss preserves the accepted pose and cutaway
  {
    const baseSnap = createAtlasExploreSnapshot(CATALOG);
    let liveCam = { position: [...baseSnap.camera.position], target: [...baseSnap.camera.target] };
    const adapter = {
      resizeToStage() {},
      apply() {},
      beginExploreCamera() {},
      setExploreCommandHandler() {},
      syncExplorePanel() {},
      captureRenderedCamera: () => liveCam,
    };
    const harness = createWorkspaceTestHarness({ rendererAdapter: adapter });
    try {
      const { wc } = harness;
      assert.equal(wc.applyExploreCommandBatch([{ type: 'cutaway.set', position: 24 }], { source: 'manual' }), true);
      const writesBefore = harness.getStorageWrites().length;

      liveCam = acceptedPose;
      wc.handleUserCameraEdit();
      wc.handleCameraChange();

      let flagsAtCallback = null;
      wc.handleRendererContextLost({
        fallbackMessage: 'The 3D graphics context was lost.',
        onAfterAvailabilityChange: () => {
          flagsAtCallback = {
            unavailable: harness.isRendererUnavailable(),
            contextLost: harness.isRendererContextLost(),
          };
        },
      });
      assert.deepEqual(flagsAtCallback, { unavailable: true, contextLost: true });

      await new Promise((resolve) => setTimeout(resolve, 300));
      harness.restoreContext();
      wc.flushAtlasSave();

      assert.equal(harness.getStorageWrites().length - writesBefore, 1);
      const saved = JSON.parse(harness.getStorageWrites().at(-1).value).snapshot;
      assert.deepEqual(saved.camera.position, acceptedPose.position);
      assert.deepEqual(saved.camera.target, acceptedPose.target);
      assert.equal(saved.cutaway.position, 24);
      assert.deepEqual(wc.workspace.atlas.persistentSnapshot.camera.position, acceptedPose.position);
      assert.deepEqual(wc.workspace.atlas.persistentSnapshot.camera.target, acceptedPose.target);
    } finally {
      harness.restore();
    }
  }

  // Case 2: immediate pagehide flush during context loss writes the accepted pose exactly once
  {
    const baseSnap = createAtlasExploreSnapshot(CATALOG);
    let liveCam = { position: [...baseSnap.camera.position], target: [...baseSnap.camera.target] };
    const adapter = {
      resizeToStage() {},
      apply() {},
      beginExploreCamera() {},
      setExploreCommandHandler() {},
      syncExplorePanel() {},
      captureRenderedCamera: () => liveCam,
    };
    const harness = createWorkspaceTestHarness({ rendererAdapter: adapter });
    try {
      const { wc } = harness;
      assert.equal(wc.applyExploreCommandBatch([{ type: 'cutaway.set', position: 24 }], { source: 'manual' }), true);
      const writesBefore = harness.getStorageWrites().length;

      liveCam = acceptedPose;
      wc.handleUserCameraEdit();
      wc.handleCameraChange();
      wc.handleRendererContextLost({ fallbackMessage: 'The 3D graphics context was lost.' });
      wc.flushAtlasSave();
      harness.restoreContext();
      wc.flushAtlasSave();

      assert.equal(harness.getStorageWrites().length - writesBefore, 1);
      const saved = JSON.parse(harness.getStorageWrites().at(-1).value).snapshot;
      assert.deepEqual(saved.camera.position, acceptedPose.position);
      assert.deepEqual(saved.camera.target, acceptedPose.target);
      assert.equal(saved.cutaway.position, 24);
      assert.deepEqual(wc.workspace.atlas.persistentSnapshot.camera.position, acceptedPose.position);
      assert.deepEqual(wc.workspace.atlas.persistentSnapshot.camera.target, acceptedPose.target);
    } finally {
      harness.restore();
    }
  }

  // Case 3: active recovery guard takes precedence over dirty live camera on context loss
  {
    let liveCam = acceptedPose;
    let failApply = false;
    const adapter = {
      resizeToStage() {},
      apply() {
        if (failApply) {
          liveCam = dirtyPose;
          throw new Error('forced double failure');
        }
      },
      beginExploreCamera() {},
      setExploreCommandHandler() {},
      syncExplorePanel() {},
      captureRenderedCamera: () => liveCam,
    };
    const harness = createWorkspaceTestHarness({ rendererAdapter: adapter });
    const prevConsoleError = console.error;
    console.error = () => {};
    try {
      const { wc } = harness;
      wc.scheduleAtlasSave();
      const writesBefore = harness.getStorageWrites().length;
      failApply = true;
      assert.equal(
        wc.applyExploreCommandBatch([{ type: 'cutaway.set', position: 55 }], { source: 'assistant' }).code,
        'ASSISTANT_APPLY_RECOVERY_FAILED',
      );
      assert.equal(wc.isViewSynchronized(), false);

      wc.handleRendererContextLost({ fallbackMessage: 'The 3D graphics context was lost.' });
      assert.equal(harness.getStorageWrites().length - writesBefore, 1);
      const saved = JSON.parse(harness.getStorageWrites().at(-1).value).snapshot;
      assert.deepEqual(saved.camera.position, acceptedPose.position);
      assert.notDeepEqual(saved.camera.position, dirtyPose.position);
    } finally {
      console.error = prevConsoleError;
      harness.restore();
    }
  }

  // Case 4: context loss with no pending save writes zero times
  {
    const baseSnap = createAtlasExploreSnapshot(CATALOG);
    const adapter = {
      resizeToStage() {},
      apply() {},
      beginExploreCamera() {},
      setExploreCommandHandler() {},
      syncExplorePanel() {},
      captureRenderedCamera: () => ({ position: [...baseSnap.camera.position], target: [...baseSnap.camera.target] }),
    };
    const harness = createWorkspaceTestHarness({ rendererAdapter: adapter });
    try {
      const { wc } = harness;
      const writesBefore = harness.getStorageWrites().length;
      wc.handleRendererContextLost({ fallbackMessage: 'The 3D graphics context was lost.' });
      assert.equal(harness.getStorageWrites().length, writesBefore);
    } finally {
      harness.restore();
    }
  }
});

test('22. open(invoker) restores focus to stage trigger when visible and falls back to primary trigger when hidden', () => {
  const { doc, trigger } = createFakeAssistantDom();
  const stageTrigger = doc.createElement('button');
  stageTrigger.id = 'stage-assistant-trigger';
  let focused = null;
  let stageRects = [{}];
  let primaryRects = [{}];
  trigger.focus = () => { focused = 'primary'; };
  trigger.getClientRects = () => primaryRects;
  stageTrigger.focus = () => { focused = 'stage'; };
  stageTrigger.getClientRects = () => stageRects;

  const panel = createAssistantPanel({
    document: doc,
    navigator: {},
    WebAssembly: {},
    trigger,
    triggers: [trigger, stageTrigger],
    getSnapshot: () => createAtlasExploreSnapshot(CATALOG),
    getCatalog: () => CATALOG,
    canEditView: () => true,
  });

  panel.open(stageTrigger);
  panel.close();
  assert.equal(focused, 'stage');

  // When stage trigger becomes hidden (e.g. viewport widens), focus falls back to primary trigger
  stageRects = [];
  focused = null;
  panel.open(stageTrigger);
  panel.close();
  assert.equal(focused, 'primary');
});

test('23. Smart environment profiles select qwen3/lfm2.5 and shared-gpu/cpu based on browser capabilities', () => {
  const cases = [
    {
      name: 'Chromium WebGPU + >=8GB RAM',
      nav: { gpu: {}, userAgent: 'Mozilla/5.0 Chrome/135.0', deviceMemory: 8 },
      wasm: { Suspending() {}, validate: () => true },
      expected: { modelId: 'qwen3-1.7b', executionMode: 'shared-gpu' },
    },
    {
      name: 'Firefox WebGPU',
      nav: { gpu: {}, userAgent: 'Mozilla/5.0 Gecko/20100101 Firefox/138.0', deviceMemory: 16 },
      wasm: { Suspending() {}, validate: () => true },
      expected: { modelId: 'lfm2.5-1.2b', executionMode: 'shared-gpu' },
    },
    {
      name: 'Low-RAM Chromium WebGPU',
      nav: { gpu: {}, userAgent: 'Mozilla/5.0 Chrome/135.0', deviceMemory: 4 },
      wasm: { Suspending() {}, validate: () => true },
      expected: { modelId: 'lfm2.5-1.2b', executionMode: 'shared-gpu' },
    },
    {
      name: 'CPU-only browser',
      nav: { userAgent: 'Mozilla/5.0 Safari/605.1' },
      wasm: {},
      expected: { modelId: 'lfm2.5-1.2b', executionMode: 'cpu' },
    },
  ];

  for (const tc of cases) {
    const { doc } = createFakeAssistantDom();
    const panel = createAssistantPanel({
      document: doc,
      navigator: tc.nav,
      WebAssembly: tc.wasm,
      getSnapshot: () => createAtlasExploreSnapshot(CATALOG),
      getCatalog: () => CATALOG,
      canEditView: () => true,
    });
    assert.equal(panel.getRecommendedProfile().modelId, tc.expected.modelId, tc.name);
    assert.equal(panel.getRecommendedProfile().executionMode, tc.expected.executionMode, tc.name);
    assert.equal(doc.getElementById('assistant-model-select').value, tc.expected.modelId, tc.name);
    assert.equal(doc.getElementById('assistant-device-select').value, tc.expected.executionMode, tc.name);
  }
});

test('24. Non-modal open uses show() never showModal(), omits aria-modal, and focuses prompt input', () => {
  const { doc, dialog } = createFakeAssistantDom();
  const panel = createAssistantPanel({
    document: doc,
    navigator: {},
    WebAssembly: {},
    getSnapshot: () => createAtlasExploreSnapshot(CATALOG),
    getCatalog: () => CATALOG,
    canEditView: () => true,
  });

  panel.open();
  assert.equal(panel.isOpen(), true);
  assert.equal(Boolean(dialog.showModalCalled), false, 'open() must never call showModal()');
  assert.equal(dialog.attributes.has('aria-modal'), false, 'non-modal drawer must omit aria-modal');
  assert.equal(doc.activeElement, doc.getElementById('assistant-prompt'));
});

test('25. Auto-load on Ask/Enter/starter chip, zero load on empty prompt, and auto-fallback shared-gpu -> cpu', async () => {
  const { doc } = createFakeAssistantDom();
  let loaderCalls = 0;
  let loadAttempts = 0;
  const mock = createMockRuntimeModule({
    resolvedDevice: 'cpu',
    structuredResponse: {
      value: { intent: { action: 'cutaway', position: 40 }, explanation: 'Cutaway set to 40%.' },
      rawText: '{}',
    },
  });
  const origLoad = mock.mod.createBrowserLlmRuntime;
  mock.mod.createBrowserLlmRuntime = (opts) => {
    const rt = origLoad(opts);
    const baseLoad = rt.load;
    return {
      ...rt,
      async load(params) {
        loadAttempts += 1;
        if (loadAttempts === 1 && params.executionMode === 'shared-gpu') {
          throw new Error('WebGPU adapter unavailable');
        }
        return baseLoad(params);
      },
    };
  };

  let currentSnapshot = createAtlasExploreSnapshot(CATALOG);
  const appliedBatches = [];
  createAssistantPanel({
    document: doc,
    navigator: { gpu: {}, userAgent: 'Mozilla/5.0 Chrome/135.0', deviceMemory: 8 },
    WebAssembly: { Suspending() {}, validate: () => true },
    getSnapshot: () => currentSnapshot,
    getCatalog: () => CATALOG,
    canEditView: () => true,
    applyCommands: (commands) => {
      appliedBatches.push(commands);
      currentSnapshot = applyExploreCommands(currentSnapshot, commands, currentSnapshot.camera, CATALOG);
      return true;
    },
    loadRuntimeModule: async () => {
      loaderCalls += 1;
      return mock.mod;
    },
  });

  // Empty prompt triggers zero dynamic import / download
  doc.getElementById('assistant-prompt').value = '   ';
  doc.getElementById('assistant-run-view').click();
  await flushMicrotasks();
  assert.equal(loaderCalls, 0);

  // Enter submits non-empty prompt -> auto-loads shared-gpu, falls back once to cpu, and applies view
  const promptEl = doc.getElementById('assistant-prompt');
  promptEl.value = 'Set cutaway to 40';
  promptEl.dispatchEvent({ type: 'keydown', key: 'Enter', shiftKey: false });
  await flushMicrotasks();
  await flushMicrotasks();

  assert.equal(loaderCalls, 1);
  assert.equal(loadAttempts, 2);
  assert.equal(doc.getElementById('assistant-device-select').value, 'cpu');
  assert.deepEqual(appliedBatches, [[{ type: 'cutaway.set', position: 40 }]]);
  assert.equal(currentSnapshot.cutaway.position, 40);
  assert.equal(doc.getElementById('assistant-undo-view').hidden, false);
});

test('26. Unconfirmed-view recovery notice takes priority over non-editable Lesson notice', () => {
  const { doc } = createFakeAssistantDom();
  createAssistantPanel({
    document: doc,
    navigator: {},
    WebAssembly: {},
    getSnapshot: () => createAtlasExploreSnapshot(CATALOG),
    getCatalog: () => CATALOG,
    canEditView: () => false,
    isViewSynchronized: () => false,
  });

  assert.equal(doc.getElementById('assistant-run-view').disabled, true);
  assert.match(doc.getElementById('assistant-command-status').textContent, /paused|error|unsynchronized/i);
});

test('27. Inline mirror license links hide when local-gguf is loaded and restore on unload', async () => {
  const { doc } = createFakeAssistantDom();
  const mock = createMockRuntimeModule();
  createAssistantPanel({
    document: doc,
    navigator: {},
    WebAssembly: {},
    getSnapshot: () => createAtlasExploreSnapshot(CATALOG),
    getCatalog: () => CATALOG,
    canEditView: () => true,
    loadRuntimeModule: async () => mock.mod,
  });

  const footerNotice = doc.getElementById('assistant-footer-notice');
  assert.ok(footerNotice);
  assert.equal(Boolean(footerNotice.hidden), false, 'visible while idle before download');

  // Load mirror model -> quiet pre-download footer hides (full links remain in gear Settings)
  doc.getElementById('assistant-load-mirror').click();
  await flushMicrotasks();
  assert.equal(footerNotice.hidden, true, 'hidden once mirror model is loaded/cached');
  assert.ok(doc.getElementById('assistant-license-link').href.includes('LICENSE'));

  // Unload -> remains hidden once cached; clear cache -> footer restores for next uncached download
  doc.getElementById('assistant-unload').click();
  await flushMicrotasks();
  assert.equal(footerNotice.hidden, true, 'stays hidden while model is marked cached');
  doc.getElementById('assistant-clear-cache').click();
  await flushMicrotasks();
  assert.equal(footerNotice.hidden, false, 'restored after cache clear');

  // Load local GGUF -> mirror footer links must hide
  const fileInput = doc.getElementById('assistant-local-files');
  fileInput.files = [{ name: 'test.gguf', size: 16 }];
  fileInput.dispatchEvent('change');
  await flushMicrotasks();
  assert.equal(doc.getElementById('assistant-model-status').textContent.includes('Local GGUF'), true);
  assert.equal(footerNotice.hidden, true, 'hidden while local-gguf is loaded');

  // Unload -> mirror license links return for idle mirror recommendation
  doc.getElementById('assistant-unload').click();
  await flushMicrotasks();
  assert.equal(footerNotice.hidden, false, 'restored when idle after local-gguf unload');
});

test('28. #assistant-reset-view respects resetView/canResetView, disables while busy, and resets status & chips', async () => {
  // Omitted resetView -> hidden and disabled
  const domNoReset = createFakeAssistantDom();
  createAssistantPanel({
    document: domNoReset.doc,
    navigator: {},
    WebAssembly: {},
    getSnapshot: () => createAtlasExploreSnapshot(CATALOG),
    getCatalog: () => CATALOG,
    canEditView: () => true,
  });
  const missingBtn = domNoReset.doc.getElementById('assistant-reset-view');
  assert.ok(missingBtn);
  assert.equal(missingBtn.hidden, true);
  assert.equal(missingBtn.disabled, true);

  // Wired resetView + canResetView toggle (hidden on healthy Atlas; shown for recovery when view is unconfirmed)
  const { doc } = createFakeAssistantDom();
  let canReset = true;
  let viewConfirmed = true;
  let resetCalls = 0;
  let resolveLoad;
  const mock = createMockRuntimeModule({
    onLoad: () => new Promise((resolve) => { resolveLoad = resolve; }),
  });

  const panel = createAssistantPanel({
    document: doc,
    navigator: {},
    WebAssembly: {},
    getSnapshot: () => createAtlasExploreSnapshot(CATALOG),
    getCatalog: () => CATALOG,
    isViewSynchronized: () => viewConfirmed,
    canResetView: () => canReset,
    resetView: () => {
      resetCalls += 1;
      viewConfirmed = true;
      return true;
    },
    canEditView: () => true,
    applyCommands: () => true,
    loadRuntimeModule: async () => mock.mod,
  });

  const resetBtn = doc.getElementById('assistant-reset-view');
  // Hidden on healthy synchronized Atlas (strictly 1 primary action)
  assert.equal(resetBtn.hidden, true);
  assert.equal(resetBtn.disabled, true);

  // Visible when recovery is needed (view unconfirmed) and canResetView() is true
  viewConfirmed = false;
  panel.syncAvailability();
  assert.equal(resetBtn.hidden, false);
  assert.equal(resetBtn.disabled, false);

  // Hidden when canResetView() returns false (e.g., Lesson / temporary Atlas)
  canReset = false;
  panel.syncAvailability();
  assert.equal(resetBtn.hidden, true);
  assert.equal(resetBtn.disabled, true);

  canReset = true;
  panel.syncAvailability();
  assert.equal(resetBtn.hidden, false);
  assert.equal(resetBtn.disabled, false);

  // Disabled while busy loading
  doc.getElementById('assistant-load-mirror').click();
  assert.equal(resetBtn.disabled, true);
  await flushMicrotasks();
  resolveLoad();
  await flushMicrotasks();
  assert.equal(resetBtn.disabled, false);

  // Click Reset view during recovery -> restores status and hides Reset view again
  resetBtn.click();
  assert.equal(resetCalls, 1);
  assert.equal(doc.getElementById('assistant-command-status').textContent, 'Atlas view reset to defaults.');
  assert.match(doc.getElementById('assistant-explanation-text').textContent, /Atlas view reset to defaults/);
  assert.equal(resetBtn.hidden, true);
  assert.equal(doc.getElementById('assistant-suggestions'), null, 'starter prompt chips removed');
});

test('29. Transactional submit: editing promptInput.value while model is loading still submits the originally captured text', async () => {
  const { doc } = createFakeAssistantDom();
  let resolveLoad;
  const capturedUserMessages = [];
  let currentSnapshot = createAtlasExploreSnapshot(CATALOG);
  const appliedBatches = [];

  const mock = createMockRuntimeModule({
    onLoad: () =>
      new Promise((resolve) => {
        resolveLoad = resolve;
      }),
    generateStructured: async (messages) => {
      capturedUserMessages.push(messages.at(-1).content);
      return {
        value: {
          intent: { action: 'cutaway', position: 45 },
          explanation: 'Set cutaway to 45%.',
        },
        rawText: '{}',
      };
    },
  });

  createAssistantPanel({
    document: doc,
    navigator: {},
    WebAssembly: {},
    getSnapshot: () => currentSnapshot,
    getCatalog: () => CATALOG,
    canEditView: () => true,
    applyCommands: (commands) => {
      appliedBatches.push(commands);
      currentSnapshot = applyExploreCommands(currentSnapshot, commands, currentSnapshot.camera, CATALOG);
      return true;
    },
    loadRuntimeModule: async () => mock.mod,
  });

  const promptEl = doc.getElementById('assistant-prompt');
  promptEl.value = 'Set cutaway to 45';
  doc.getElementById('assistant-run-view').click();
  await flushMicrotasks();

  // User edits the textarea while model is still downloading/loading
  promptEl.value = 'Hide V1 instead';

  resolveLoad();
  await flushMicrotasks();
  await flushMicrotasks();

  assert.deepEqual(capturedUserMessages, ['Set cutaway to 45']);
  assert.deepEqual(appliedBatches, [[{ type: 'cutaway.set', position: 45 }]]);
  assert.equal(currentSnapshot.cutaway.position, 45);
});

test('30. Transactional submit: changing workspace context (getContextKey or clearUndo) mid-load discards stale submission without mutating scene', async () => {
  // Case A: getContextKey() changes while model is loading
  {
    const { doc } = createFakeAssistantDom();
    let resolveLoad;
    let contextKey = 'atlas:global:0';
    let applyCalls = 0;

    const mock = createMockRuntimeModule({
      onLoad: () =>
        new Promise((resolve) => {
          resolveLoad = resolve;
        }),
      structuredResponse: {
        value: {
          intent: { action: 'cutaway', position: 50 },
          explanation: 'Cutaway 50.',
        },
        rawText: '{}',
      },
    });

    createAssistantPanel({
      document: doc,
      navigator: {},
      WebAssembly: {},
      getSnapshot: () => createAtlasExploreSnapshot(CATALOG),
      getCatalog: () => CATALOG,
      getContextKey: () => contextKey,
      canEditView: () => true,
      applyCommands: () => {
        applyCalls += 1;
        return true;
      },
      loadRuntimeModule: async () => mock.mod,
    });

    doc.getElementById('assistant-prompt').value = 'Set cutaway to 50';
    doc.getElementById('assistant-run-view').click();
    await flushMicrotasks();

    // Workspace switches while model is still downloading
    contextKey = 'lesson:checked:retina-to-v1:1';
    resolveLoad();
    await flushMicrotasks();
    await flushMicrotasks();

    assert.equal(mock.calls.generateStructured.length, 0);
    assert.equal(applyCalls, 0);
  }

  // Case B: clearUndo() is called mid-load
  {
    const { doc } = createFakeAssistantDom();
    let resolveLoad;
    let applyCalls = 0;

    const mock = createMockRuntimeModule({
      onLoad: () =>
        new Promise((resolve) => {
          resolveLoad = resolve;
        }),
      structuredResponse: {
        value: {
          intent: { action: 'cutaway', position: 50 },
          explanation: 'Cutaway 50.',
        },
        rawText: '{}',
      },
    });

    const panel = createAssistantPanel({
      document: doc,
      navigator: {},
      WebAssembly: {},
      getSnapshot: () => createAtlasExploreSnapshot(CATALOG),
      getCatalog: () => CATALOG,
      canEditView: () => true,
      applyCommands: () => {
        applyCalls += 1;
        return true;
      },
      loadRuntimeModule: async () => mock.mod,
    });

    doc.getElementById('assistant-prompt').value = 'Set cutaway to 50';
    doc.getElementById('assistant-run-view').click();
    await flushMicrotasks();

    panel.clearUndo();
    resolveLoad();
    await flushMicrotasks();
    await flushMicrotasks();

    assert.equal(mock.calls.generateStructured.length, 0);
    assert.equal(applyCalls, 0);
  }
});

test('31. already_satisfied and clarify display honest non-error host status and keep model explanation strictly under AI_DISCLOSURE_LABEL', async () => {
  const { doc } = createFakeAssistantDom();
  const announcements = [];
  let applyCalls = 0;
  const base = createAtlasExploreSnapshot(CATALOG);
  const eyeCompiled = compileViewIntent(
    {
      action: 'focus_concept',
      concepts: ['concept.eye-anterior'],
      hemisphere: 'both',
      camera: null,
      keepCortex: true,
    },
    { snapshot: base, catalog: CATALOG },
  );
  const eyeSnapshot = applySceneCommands(base, eyeCompiled.commands, CATALOG);
  let activeSnapshot = eyeSnapshot;
  let nextResponse = {
    value: {
      intent: {
        action: 'focus_concept',
        concepts: ['concept.eye-anterior'],
        hemisphere: 'both',
        camera: null,
        keepCortex: true,
      },
      explanation: 'The anterior eye pathway is already isolated in this view.',
    },
    rawText: '{}',
  };

  const mock = createMockRuntimeModule({
    generateStructured: async () => nextResponse,
  });

  createAssistantPanel({
    document: doc,
    navigator: {},
    WebAssembly: {},
    getSnapshot: () => activeSnapshot,
    getCatalog: () => CATALOG,
    canEditView: () => true,
    applyCommands: () => {
      applyCalls += 1;
      return true;
    },
    announce: (text) => announcements.push(text),
    loadRuntimeModule: async () => mock.mod,
  });

  doc.getElementById('assistant-load-mirror').click();
  await flushMicrotasks();

  const statusEl = doc.getElementById('assistant-command-status');
  const explainEl = doc.getElementById('assistant-explanation-text');
  const badgeEl = doc.getElementById('assistant-explanation-badge');

  // already_satisfied
  doc.getElementById('assistant-prompt').value = 'show me parts of the eye';
  doc.getElementById('assistant-run-view').click();
  await flushMicrotasks();

  assert.equal(applyCalls, 0);
  assert.equal(statusEl.textContent, 'View already shows the requested view.');
  assert.equal(announcements.at(-1), 'View already shows the requested view.');
  assert.equal(
    statusEl.textContent.includes('anterior eye pathway'),
    false,
    'raw model explanation must never leak into host status',
  );
  assert.equal(
    announcements.at(-1).includes('anterior eye pathway'),
    false,
    'raw model explanation must never leak into host announcements',
  );
  assert.equal(explainEl.textContent, 'Grounded answer.');
  assert.equal(badgeEl.textContent, AI_DISCLOSURE_LABEL);

  // clarify
  activeSnapshot = base;
  nextResponse = {
    value: {
      intent: { action: 'clarify', reason: 'Unicorn cortex is absent from catalog.' },
      explanation: 'Unicorn cortex is not in the Brain Atlas catalog; please specify a listed region.',
    },
    rawText: '{}',
  };
  doc.getElementById('assistant-prompt').value = 'show the unicorn cortex';
  doc.getElementById('assistant-run-view').click();
  await flushMicrotasks();

  assert.equal(applyCalls, 0);
  assert.equal(statusEl.textContent, 'View unchanged — clarification requested below.');
  assert.equal(announcements.at(-1), 'View unchanged — clarification requested below.');
  assert.equal(
    statusEl.textContent.includes('Unicorn cortex'),
    false,
    'raw model explanation must never leak into host status',
  );
  assert.equal(
    announcements.at(-1).includes('Unicorn cortex'),
    false,
    'raw model explanation must never leak into host announcements',
  );
  assert.match(explainEl.textContent, /^Grounded answer\./);
  assert.match(explainEl.textContent, /unicorn cortex/i);
  assert.equal(badgeEl.textContent, AI_DISCLOSURE_LABEL);
});

test('32. C10/F6 closure: Enter and direct submit are blocked while cancelling or undoing, rescue timer is generation-scoped, stale discard reports honestly, and polite explain routes via Enter', async () => {
  const { doc } = createFakeAssistantDom();
  let releaseProducer;
  let exitCalls = 0;
  let fetchCalls = 0;
  let loadCalls = 0;
  let applyCalls = 0;
  let genCalls = 0;

  class DeferredCancelWllama {
    setCompat() {}
    isModelLoaded() {
      return true;
    }
    async loadModel() {
      loadCalls += 1;
    }
    async exit() {
      exitCalls += 1;
    }
    async createChatCompletion(opts) {
      genCalls += 1;
      await new Promise((resolve) => {
        releaseProducer = resolve;
      });
      if (!opts.abortSignal?.aborted) {
        opts.onData?.({
          choices: [{ delta: { content: '{"intent":{"action":"cutaway","position":50},"explanation":"Done."}' }, finish_reason: 'stop' }],
        });
      }
    }
  }

  const panel = createAssistantPanel({
    document: doc,
    navigator: {},
    WebAssembly: {},
    getSnapshot: () => createAtlasExploreSnapshot(CATALOG),
    getCatalog: () => CATALOG,
    canEditView: () => true,
    applyCommands: () => {
      applyCalls += 1;
      return true;
    },
    stopWedgeTimeoutMs: 500,
    loadRuntimeModule: async () => ({
      createBrowserLlmRuntime: (opts) =>
        createBrowserLlmRuntime({
          ...opts,
          _WllamaClass: DeferredCancelWllama,
          fetchImpl: async () => {
            fetchCalls += 1;
            throw new Error('unexpected external fetch');
          },
        }),
    }),
  });

  // Load local GGUF
  const localInput = doc.getElementById('assistant-local-files');
  localInput.files = [new Blob([new Uint8Array([0x47, 0x47, 0x55, 0x46, 0x03, 0x00, 0x00, 0x00])])];
  localInput.dispatchEvent('change');
  await flushMicrotasks();
  assert.equal(loadCalls, 1);

  // Start generation, supersede via clearUndo(), press Enter while cancelling
  const promptEl = doc.getElementById('assistant-prompt');
  promptEl.value = 'cutaway to 50%';
  doc.getElementById('assistant-run-view').click();
  await flushMicrotasks();
  panel.clearUndo();
  assert.equal(doc.getElementById('assistant-run-view').disabled, true);
  assert.equal(panel.getModelStatus().state, 'generating');

  promptEl.value = 'cutaway to 30%';
  promptEl.dispatchEvent({ type: 'keydown', key: 'Enter', shiftKey: false, preventDefault() {} });
  await flushMicrotasks();
  assert.equal(fetchCalls, 0);
  assert.equal(loadCalls, 1);
  assert.equal(exitCalls, 0);
  assert.equal(genCalls, 1);
  assert.equal(applyCalls, 0);

  releaseProducer();
  await flushMicrotasks();
  assert.equal(panel.getModelStatus().state, 'ready');

  // Direct session.submit() during cancelling and in-flight undoLast(), plus stale discard message and polite Enter explain
  let releaseUndo;
  let undoStarted = false;
  let deferUndo = false;
  let chatCalls = 0;
  let structuredCalls = 0;
  let sessionResLoad = null;
  let sessionFetch = 0;
  let contextKey = 'ctx-1';
  const sessionMock = createMockRuntimeModule({
    onLoad: async () => {
      if (sessionResLoad) await sessionResLoad;
    },
    generateStructured: async () => {
      structuredCalls += 1;
      return { value: { intent: { action: 'cutaway', position: 40 }, explanation: 'Cutaway 40.' }, rawText: '{}' };
    },
    chat: async function* () {
      chatCalls += 1;
      yield { delta: 'V1 is primary visual cortex.', done: true };
    },
  });
  const session = createAssistantSession({
    getSnapshot: () => createAtlasExploreSnapshot(CATALOG),
    getCatalog: () => CATALOG,
    getContextKey: () => contextKey,
    canEditView: () => true,
    applyCommands: () => true,
    restoreSnapshot: () => true,
    stopWedgeTimeoutMs: 40,
    loadRuntimeModule: async () => ({
      createBrowserLlmRuntime: (opts) =>
        createBrowserLlmRuntime({
          ...opts,
          _WllamaClass: DeferredCancelWllama,
          fetchImpl: async () => {
            sessionFetch += 1;
            throw new Error('offline');
          },
        }),
    }),
  });
  await session.loadLocalFiles([new Blob([new Uint8Array([0x47, 0x47, 0x55, 0x46, 0x03, 0x00, 0x00, 0x00])])]);
  const sTask = session.submit({ text: 'cutaway to 40%' });
  await flushMicrotasks();
  session.clearUndo();
  const busyRes = await session.submit({ text: 'cutaway to 60%' });
  assert.deepEqual(busyRes, { ok: false, reason: 'busy' });
  assert.equal(sessionFetch, 0);
  // Explicit unload + reload before rescue timer fires must NOT be torn down by the stale rescue timer
  await session.unloadModel();
  await session.loadLocalFiles([new Blob([new Uint8Array([0x47, 0x47, 0x55, 0x46, 0x03, 0x00, 0x00, 0x00])])]);
  const exitsBeforeWait = exitCalls;
  await new Promise((resolve) => setTimeout(resolve, 65));
  assert.equal(exitCalls, exitsBeforeWait, 'stale wedge rescue timer must not tear down a newer generation');
  releaseProducer();
  await sTask;
  await session.unloadModel();

  // Check stale-discard status + in-flight undo busy gate + polite Enter explain with mock runtime
  let s2Snap = createAtlasExploreSnapshot(CATALOG);
  const s2 = createAssistantSession({
    getSnapshot: () => s2Snap,
    getCatalog: () => CATALOG,
    getContextKey: () => contextKey,
    canEditView: () => true,
    applyCommands: (cmds) => {
      s2Snap = applySceneCommands(s2Snap, cmds, CATALOG);
      return true;
    },
    restoreSnapshot: async (prev) => {
      undoStarted = true;
      if (deferUndo) {
        await new Promise((resolve) => {
          releaseUndo = resolve;
        });
      }
      s2Snap = prev;
      return true;
    },
    loadRuntimeModule: async () => sessionMock.mod,
  });
  let resolveDeferredLoad;
  sessionResLoad = new Promise((resolve) => {
    resolveDeferredLoad = resolve;
  });
  const pendingLoadSubmit = s2.submit({ text: 'cutaway to 40%' });
  await flushMicrotasks();
  contextKey = 'ctx-2';
  resolveDeferredLoad();
  const staleRes = await pendingLoadSubmit;
  assert.equal(staleRes.stale, true);
  assert.equal(s2.getState().commandStatusText, 'Request discarded because the view changed while the model loaded.');
  assert.equal(structuredCalls, 0);

  // Apply one edit so Undo stack is populated, then verify submit() returns busy while undoLast() is in flight
  sessionResLoad = null;
  const editRes = await s2.submit({ text: 'cutaway to 40%' });
  assert.equal(editRes.applied, true);
  assert.equal(structuredCalls, 1);
  assert.equal(s2.getState().canUndo, true);

  deferUndo = true;
  const undoPromise = s2.undoLast();
  await flushMicrotasks();
  assert.equal(undoStarted, true);
  const busyDuringUndo = await s2.submit({ text: 'cutaway to 60%' });
  assert.deepEqual(busyDuringUndo, { ok: false, reason: 'busy' });
  assert.equal(structuredCalls, 1);
  releaseUndo();
  const undoDone = await undoPromise;
  assert.equal(undoDone.ok, true);
  assert.equal(s2Snap.cutaway.position, 0);

  // Dual-phase Ask: prior Ask turns already ran Phase 1 + Phase 2; polite explain also runs dual-phase
  const chatBeforePolite = chatCalls;
  const structuredBeforePolite = structuredCalls;
  const politeRes = await s2.submit({ text: 'Can you explain V1', mode: 'ask' });
  assert.equal(politeRes.ok, true);
  assert.equal(chatCalls, chatBeforePolite + 1);
  assert.ok(structuredCalls > structuredBeforePolite, 'exploratory Ask must attempt Phase 1 planning');
  assert.equal(sessionMock.calls.load.length >= 1, true);
  assert.equal(sessionMock.calls.unload, 0);

  // Also verify DOM Enter handler runs dual-phase on exploratory queries while keeping pure meta questions read-only
  const { doc: docEnter } = createFakeAssistantDom();
  let enterApplyCalls = 0;
  createAssistantPanel({
    document: docEnter,
    navigator: {},
    WebAssembly: {},
    getSnapshot: () => createAtlasExploreSnapshot(CATALOG),
    getCatalog: () => CATALOG,
    canEditView: () => true,
    applyCommands: () => {
      enterApplyCalls += 1;
      return true;
    },
    loadRuntimeModule: async () => sessionMock.mod,
  });
  const enterPrompt = docEnter.getElementById('assistant-prompt');
  const chatBeforeEnter = chatCalls;
  const structuredBeforeEnter = structuredCalls;
  enterPrompt.value = 'Can you explain V1';
  enterPrompt.dispatchEvent({ type: 'keydown', key: 'Enter', shiftKey: false, preventDefault() {} });
  await flushMicrotasks();
  assert.equal(chatCalls, chatBeforeEnter + 1);
  assert.ok(structuredCalls > structuredBeforeEnter);

  for (const [idx, query] of [
    'Can you briefly explain V1',
    'Can you help me understand V1',
    'Please briefly explain V1',
    'Briefly explain V1',
    'Briefly can you explain V1',
    'Quickly could you describe V1',
  ].entries()) {
    const structuredBeforeQuery = structuredCalls;
    enterPrompt.value = query;
    enterPrompt.dispatchEvent({ type: 'keydown', key: 'Enter', shiftKey: false, preventDefault() {} });
    await flushMicrotasks();
    assert.equal(chatCalls, chatBeforeEnter + 2 + idx, `expected Phase 2 chat for "${query}"`);
    assert.ok(structuredCalls > structuredBeforeQuery, `expected Phase 1 plan for "${query}"`);
  }

  // Pure meta question stays read-only with zero extra generateStructured calls
  const structuredBeforeMeta = structuredCalls;
  const chatBeforeMeta = chatCalls;
  const applyBeforeMeta = enterApplyCalls;
  enterPrompt.value = 'What is real vs schematic?';
  enterPrompt.dispatchEvent({ type: 'keydown', key: 'Enter', shiftKey: false, preventDefault() {} });
  await flushMicrotasks();
  assert.equal(chatCalls, chatBeforeMeta + 1);
  assert.equal(structuredCalls, structuredBeforeMeta);
  assert.equal(enterApplyCalls, applyBeforeMeta);
});

test('33. Async capability probe on open() refines mobile/desktop profiles before opt-in with zero runtime import', async () => {
  const { doc } = createFakeAssistantDom();
  let runtimeImports = 0;
  const panel = createAssistantPanel({
    document: doc,
    navigator: {
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) Version/18.3 Mobile/15E148 Safari/604.1',
      gpu: {
        async requestAdapter() {
          return {
            info: { description: 'Apple GPU', isFallbackAdapter: false },
            limits: { maxStorageBufferBindingSize: 256 * 1024 * 1024 },
          };
        },
      },
      storage: {
        async estimate() {
          return { quota: 4_000_000_000, usage: 0 };
        },
        async getDirectory() {
          return {};
        },
      },
    },
    WebAssembly: {
      compile: async () => ({}),
      validate: (bytes) => {
        const arr = Array.from(bytes);
        if (arr.includes(0x80) && arr.includes(0x02)) return false; // no relaxed SIMD
        return true;
      },
    },
    getSnapshot: () => createAtlasExploreSnapshot(CATALOG),
    getCatalog: () => CATALOG,
    canEditView: () => true,
    loadRuntimeModule: async () => {
      runtimeImports += 1;
      return createMockRuntimeModule().mod;
    },
  });

  panel.open();
  await flushMicrotasks();

  assert.equal(runtimeImports, 0);
  const report = panel.getCapabilityReport();
  assert.equal(report.probed, true);
  assert.equal(report.platform.isIOS, true);
  assert.equal(report.runtime.wasmVariant, 'compat');
  assert.equal(panel.getRecommendedProfile().modelId, 'lfm2.5-1.2b');
  assert.equal(panel.getRecommendedProfile().executionMode, 'cpu');
  assert.equal(panel.getRecommendedProfile().contextLength, 1024);
  assert.equal(doc.getElementById('assistant-capability-note').hidden, false);
  assert.equal(doc.getElementById('assistant-instant-mode-toggle').hidden, false);
});

test('34. Hard blocker (iOS Private Browsing OPFS SecurityError) auto-answers in built-in instant mode with zero runtime import and keeps Undo + AI badge', async () => {
  const { doc } = createFakeAssistantDom();
  let runtimeImports = 0;
  let current = createAtlasExploreSnapshot(CATALOG);
  const panel = createAssistantPanel({
    document: doc,
    navigator: {
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) Version/18.3 Mobile Safari/604.1',
      storage: {
        async estimate() {
          return { quota: 2_000_000_000, usage: 0 };
        },
        async getDirectory() {
          throw new DOMException('Blocked', 'SecurityError');
        },
      },
    },
    WebAssembly: { compile: async () => ({}), validate: () => true },
    getSnapshot: () => current,
    getCatalog: () => CATALOG,
    canEditView: () => true,
    applyCommands: (cmds) => {
      current = applyExploreCommands(current, cmds, current.camera, CATALOG);
      return true;
    },
    restoreSnapshot: (snap) => {
      current = snap;
      return true;
    },
    loadRuntimeModule: async () => {
      runtimeImports += 1;
      return createMockRuntimeModule().mod;
    },
  });

  panel.open();
  await flushMicrotasks();

  assert.equal(doc.getElementById('assistant-load-mirror').disabled, true);
  assert.equal(doc.getElementById('assistant-instant-mode-toggle').disabled, true);
  assert.match(doc.getElementById('assistant-capability-note').textContent, /OPFS|Private Browsing/i);

  // Submit view command -> instant mode applies with zero downloads and Undo works
  const promptEl = doc.getElementById('assistant-prompt');
  promptEl.value = 'Set cutaway to 45%';
  doc.getElementById('assistant-run-view').click();
  await flushMicrotasks();

  assert.equal(runtimeImports, 0);
  assert.equal(current.cutaway.position, 45);
  assert.equal(doc.getElementById('assistant-undo-view').hidden, false);
  assert.equal(doc.getElementById('assistant-explanation-badge').textContent, AI_DISCLOSURE_LABEL);

  // Single prompt also produces grounded instant summary with zero runtime import
  promptEl.value = 'Explain this view';
  doc.getElementById('assistant-run-view').click();
  await flushMicrotasks();
  assert.equal(runtimeImports, 0);
  assert.match(doc.getElementById('assistant-explanation-text').textContent, /Built-in instant summary/);
});

test('35. Exhausting local LLM fallback chain (GPU -> CPU -> compact -> low-memory) falls back transparently to built-in instant mode', async () => {
  const { doc } = createFakeAssistantDom();
  const attempts = [];
  let current = createAtlasExploreSnapshot(CATALOG);
  const mock = createMockRuntimeModule();
  const origFactory = mock.mod.createBrowserLlmRuntime;
  mock.mod.createBrowserLlmRuntime = (opts) => {
    const rt = origFactory(opts);
    return {
      ...rt,
      async load(params) {
        attempts.push({
          modelId: params.modelId,
          executionMode: params.executionMode,
          contextLength: params.contextLength,
          kvCacheQuant: params.kvCacheQuant ?? null,
        });
        throw new Error('WASM memory allocation error');
      },
    };
  };

  createAssistantPanel({
    document: doc,
    navigator: {
      userAgent: 'Mozilla/5.0 Chrome/135.0',
      deviceMemory: 8,
      gpu: {
        async requestAdapter() {
          return {
            info: { description: 'Desktop GPU', isFallbackAdapter: false },
            limits: { maxStorageBufferBindingSize: 256 * 1024 * 1024 },
          };
        },
      },
      storage: {
        async estimate() {
          return { quota: 5_000_000_000, usage: 0 };
        },
        async getDirectory() {
          return {};
        },
      },
    },
    WebAssembly: { compile: async () => ({}), Suspending() {}, validate: () => true },
    getSnapshot: () => current,
    getCatalog: () => CATALOG,
    canEditView: () => true,
    applyCommands: (cmds) => {
      current = applyExploreCommands(current, cmds, current.camera, CATALOG);
      return true;
    },
    loadRuntimeModule: async () => mock.mod,
  });

  const promptEl = doc.getElementById('assistant-prompt');
  promptEl.value = 'Set cutaway to 35%';
  doc.getElementById('assistant-run-view').click();
  await flushMicrotasks();

  assert.deepEqual(attempts, [
    { modelId: 'qwen3-1.7b', executionMode: 'shared-gpu', contextLength: 2048, kvCacheQuant: null },
    { modelId: 'qwen3-1.7b', executionMode: 'cpu', contextLength: 2048, kvCacheQuant: null },
    { modelId: 'lfm2.5-1.2b', executionMode: 'cpu', contextLength: 2048, kvCacheQuant: null },
    { modelId: 'lfm2.5-1.2b', executionMode: 'cpu', contextLength: 1024, kvCacheQuant: 'q8_0' },
  ]);
  assert.equal(current.cutaway.position, 35);
  assert.match(doc.getElementById('assistant-command-status').textContent, /built-in instant mode/i);
  assert.equal(doc.getElementById('assistant-instant-mode-toggle').hidden, false);
  assert.equal(doc.getElementById('assistant-instant-mode-toggle').textContent, 'Try local AI model');

  // Clicking the toggle returns to local-llm mode
  doc.getElementById('assistant-instant-mode-toggle').click();
  assert.match(doc.getElementById('assistant-model-status').textContent, /Ready on demand/i);
});

test('36. Direct session.loadModel() before probeCapabilities() reconciles null WebGPU adapter to lfm2.5-1.2b on CPU', async () => {
  const attempts = [];
  const mock = createMockRuntimeModule();
  const origFactory = mock.mod.createBrowserLlmRuntime;
  mock.mod.createBrowserLlmRuntime = (opts) => {
    const rt = origFactory(opts);
    return {
      ...rt,
      async load(params) {
        attempts.push({
          modelId: params.modelId,
          executionMode: params.executionMode,
        });
        return rt.load(params);
      },
    };
  };

  const session = createAssistantSession({
    navigator: {
      userAgent: 'Mozilla/5.0 Chrome/135.0',
      deviceMemory: 8,
      gpu: {
        async requestAdapter() {
          return null;
        },
      },
      storage: {
        async estimate() {
          return { quota: 5_000_000_000, usage: 0 };
        },
        async getDirectory() {
          return {};
        },
      },
    },
    WebAssembly: { compile: async () => ({}), Suspending() {}, validate: () => true },
    getSnapshot: () => createAtlasExploreSnapshot(CATALOG),
    getCatalog: () => CATALOG,
    canEditView: () => true,
    loadRuntimeModule: async () => mock.mod,
  });

  // Initial sync recommendation assumes WebGPU API presence means qwen3-1.7b / shared-gpu.
  assert.equal(session.getState().selectedModelId, 'qwen3-1.7b');
  assert.equal(session.getState().selectedDeviceMode, 'shared-gpu');

  const ok = await session.loadModel();
  assert.equal(ok, true);
  assert.deepEqual(attempts, [{ modelId: 'lfm2.5-1.2b', executionMode: 'cpu' }]);
  assert.equal(session.getState().selectedModelId, 'lfm2.5-1.2b');
  assert.equal(session.getState().selectedDeviceMode, 'cpu');
});

test('37. M3 draft lesson compilation, in-browser follow-up revisions, fail-closed validation rejection, Undo lesson edit, and zero AI chat/prompt/Undo persistence', async () => {
  const { doc } = createFakeAssistantDom();
  let mode = 'atlas';
  let atlasSnap = createAtlasExploreSnapshot(CATALOG);
  let activeLesson = null;
  let rejectNextOpen = false;
  const openCalls = [];

  const panel = createAssistantPanel({
    document: doc,
    navigator: {},
    WebAssembly: {},
    getSnapshot: () => atlasSnap,
    getCatalog: () => CATALOG,
    canEditView: () => mode === 'atlas',
    getLessonContext: () =>
      mode === 'lesson' && activeLesson
        ? {
            lessonId: 'draft-1',
            title: activeLesson.title,
            sourceKind: activeLesson.sourceKind,
            isDraft: activeLesson.isDraft,
            source: activeLesson.source,
            activeSceneIndex: 0,
            sceneId: activeLesson.sceneId,
            sceneTitle: 'Scene 1',
            sceneProse: 'Active lesson prose.',
            sceneCount: activeLesson.sceneCount,
          }
        : null,
    openDraftLesson: async (markdown, opts) => {
      openCalls.push({ markdown, opts });
      if (rejectNextOpen) {
        return {
          ok: false,
          diagnostics: [{ code: 'import.invalid', message: 'Synthetic validation failure.' }],
        };
      }
      const prev =
        mode === 'atlas'
          ? { mode: 'atlas' }
          : {
              mode: 'lesson',
              sourceKind: activeLesson.sourceKind,
              candidate: { source: activeLesson.source, summary: { title: activeLesson.title } },
            };
      mode = 'lesson';
      const idMatch = /^id:\s*([a-z0-9.-]+)/m.exec(markdown.split('```atlas-scene')[1] ?? '');
      const sceneCount = (markdown.match(/^```atlas-scene\b/gm) ?? []).length;
      activeLesson = {
        title: (/^title:\s*"([^"]+)"/m.exec(markdown)?.[1]) || 'Draft lesson',
        sourceKind: 'local',
        isDraft: true,
        source: markdown,
        sceneId: idMatch?.[1] ?? 'scene-1',
        sceneCount,
      };
      return {
        ok: true,
        checkpoint: prev,
        title: activeLesson.title,
        sceneCount,
        source: markdown,
      };
    },
    restoreLessonCheckpoint: (checkpoint) => {
      if (checkpoint.mode === 'atlas') {
        mode = 'atlas';
        activeLesson = null;
        return true;
      }
      mode = 'lesson';
      activeLesson = {
        title: checkpoint.candidate.summary.title,
        sourceKind: checkpoint.sourceKind,
        isDraft: checkpoint.sourceKind === 'local',
        source: checkpoint.candidate.source,
        sceneId: 'scene-1',
        sceneCount: (checkpoint.candidate.source.match(/^```atlas-scene\b/gm) ?? []).length,
      };
      return true;
    },
    applyCommands: (cmds) => {
      atlasSnap = applySceneCommands(atlasSnap, cmds, CATALOG);
      return true;
    },
    restoreSnapshot: (prev) => {
      atlasSnap = prev;
      return true;
    },
    loadRuntimeModule: async () => createMockRuntimeModule({
      generateStructured: async (messages) => {
        const u = Array.isArray(messages) ? (messages.at(-1)?.content ?? '') : '';
        if (/40%/.test(u) || /cutaway/i.test(u)) {
          return { value: { intent: { action: 'cutaway', position: 40 }, explanation: 'Set cutaway to 40%.' }, rawText: '{}' };
        }
        return { value: { intent: { action: 'clarify', reason: 'Keep current view.' }, explanation: 'Keep current view.' }, rawText: '{}' };
      },
      chat: async function* (messages) {
        const u = messages.at(-1)?.content ?? '';
        if (/^Create a draft lesson for:/i.test(u)) {
          yield {
            delta: JSON.stringify({
              lessonTitle: 'Cutaway View',
              slides: [{ title: 'Cutaway 40%', viewPrompt: 'Set cutaway to 40%', prompt: 'Explain cutaway at 40%.' }],
            }),
            done: true,
          };
          return;
        }
        yield { delta: 'Quick check: grounded note for cutaway view.', done: true };
      },
    }).mod,
  });

  // In simplified UX, Atlas submit moves straight into an auto-saved [DRAFT] lesson
  const undoLessonBtn = doc.getElementById('assistant-undo-lesson');
  const downloadBtn = doc.getElementById('assistant-download-lesson');
  assert.equal(doc.getElementById('assistant-open-lesson'), null);
  assert.equal(undoLessonBtn.hidden, true);
  assert.equal(downloadBtn.hidden, true);

  // Local AI mode creates a draft lesson directly from Atlas submit
  doc.getElementById('assistant-prompt').value = 'Set cutaway to 40%';
  doc.getElementById('assistant-run-view').click();
  await flushMicrotasks();
  await flushMicrotasks();
  assert.equal(mode, 'lesson');
  assert.equal(activeLesson.isDraft, true);
  assert.ok(activeLesson.source.includes('status: draft'));
  assert.ok(activeLesson.source.includes('AI-generated · may contain mistakes · unreviewed'));
  assert.equal(undoLessonBtn.hidden, false);
  assert.equal(downloadBtn.hidden, false);

  // Follow-up in Lesson mode: reveal Edit slide input and add a quick check
  const prevSource = activeLesson.source;
  doc.getElementById('assistant-edit-slide-btn').click();
  doc.getElementById('assistant-prompt').value = 'Add a quick check';
  doc.getElementById('assistant-run-view').click();
  await flushMicrotasks();
  assert.equal(activeLesson.source.includes('```atlas-callout\nkind: check'), true);

  // Fail-closed rejection leaves active lesson untouched
  const beforeReject = activeLesson.source;
  rejectNextOpen = true;
  doc.getElementById('assistant-edit-slide-btn').click();
  doc.getElementById('assistant-prompt').value = 'Update this slide';
  doc.getElementById('assistant-run-view').click();
  await flushMicrotasks();
  assert.equal(activeLesson.source, beforeReject);
  assert.match(doc.getElementById('assistant-command-status').textContent, /rejected/i);
  rejectNextOpen = false;

  // Undo lesson edit restores previous draft, then Atlas mode
  undoLessonBtn.click();
  assert.equal(activeLesson.source, prevSource);
  undoLessonBtn.click();
  assert.equal(mode, 'atlas');
  assert.equal(undoLessonBtn.hidden, true);
  assert.ok(panel.getCapabilityReport());
});

test('38. Review regressions: draft busy/cancel/staleness guard, lesson-key-scoped Undo/Download, failed draft view plan, deterministic targetSnapshot prose, and visible post-turn notices', async () => {
  const { doc } = createFakeAssistantDom();
  let mode = 'atlas';
  let lessonKey = null;
  let contextKey = 'ctx-1';
  let activeSnap = createAtlasExploreSnapshot(CATALOG);
  let activeLesson = null;
  let resolveOpen = null;
  let openCount = 0;

  const session = createAssistantSession({
    navigator: {},
    WebAssembly: {},
    getSnapshot: () => activeSnap,
    getCatalog: () => CATALOG,
    getContextKey: () => contextKey,
    canEditView: () => mode === 'atlas',
    getLessonContext: () =>
      mode === 'lesson' && activeLesson
        ? {
            lessonKey,
            lessonId: activeLesson.id,
            title: activeLesson.title,
            sourceKind: activeLesson.sourceKind,
            isDraft: activeLesson.isDraft,
            source: activeLesson.source,
            activeSceneIndex: 0,
            sceneId: activeLesson.sceneId,
            sceneTitle: 'Scene 1',
            sceneProse: 'Current lesson prose.',
            sceneCount: 1,
          }
        : null,
    openDraftLesson: (markdown, opts) => {
      openCount += 1;
      return new Promise((resolve) => {
        const finish = () => {
          if (opts?.shouldActivate && !opts.shouldActivate()) {
            resolve({ ok: false, stale: true });
            return;
          }
          const nextKey = `local:${openCount}`;
          const prev = mode === 'atlas'
            ? { mode: 'atlas', snapshot: structuredClone(activeSnap) }
            : { mode: 'lesson', lessonKey, sourceKind: activeLesson.sourceKind, candidate: { source: activeLesson.source, summary: { title: activeLesson.title } } };
          mode = 'lesson';
          lessonKey = nextKey;
          activeLesson = { id: 'draft', title: 'Draft', sourceKind: 'local', isDraft: true, source: markdown, sceneId: 'scene-1' };
          resolve({ ok: true, checkpoint: prev, activeLessonKey: nextKey, title: 'Draft', sceneCount: 1, source: markdown });
        };
        if (resolveOpen) resolveOpen = finish;
        else finish();
      });
    },
    restoreLessonCheckpoint: (cp) => {
      if (cp.mode === 'atlas') {
        mode = 'atlas';
        lessonKey = null;
        activeLesson = null;
        activeSnap = cp.snapshot;
        return true;
      }
      mode = 'lesson';
      lessonKey = cp.lessonKey;
      activeLesson = { id: 'draft', title: cp.candidate.summary.title, sourceKind: cp.sourceKind, isDraft: true, source: cp.candidate.source, sceneId: 'scene-1' };
      return true;
    },
    applyCommands: (cmds) => {
      activeSnap = applySceneCommands(activeSnap, cmds, CATALOG);
      return true;
    },
    loadRuntimeModule: async () => { throw new Error('deterministic only'); },
  });
  session.setAssistantMode('deterministic');

  // 1. Concurrent openAsDraftLesson() reserves busy and rejects second call; Stop cancels pending activation
  resolveOpen = true;
  const p1 = session.openAsDraftLesson();
  const p2 = await session.openAsDraftLesson();
  assert.deepEqual(p2, { ok: false, reason: 'busy' });
  session.stop();
  resolveOpen();
  const r1 = await p1;
  assert.equal(r1.stale, true);
  assert.equal(mode, 'atlas', 'cancelled openAsDraftLesson must not activate lesson');
  resolveOpen = null;

  // 2. Open draft, then switch to unrelated local lesson B -> A's Undo and Download are cleared
  const opened = await session.openAsDraftLesson();
  assert.equal(opened.ok, true);
  assert.equal(session.getState().canUndoLesson, true);
  assert.equal(session.getState().canDownloadDraft, true);
  lessonKey = 'checked:retina-to-v1';
  activeLesson = { ...activeLesson, sourceKind: 'reference', title: 'Curated Retina' };
  assert.equal(session.getState().canUndoLesson, false, 'switching lessons must clear prior lesson Undo');
  assert.equal(session.getState().canDownloadDraft, false, 'switching lessons must clear prior lesson Download');

  // 3. Failed draft view plan ("Update this scene view to show the unicorn cortex") must NOT activate unchanged scene
  const sourceBeforeFail = activeLesson.source;
  const failRev = await session.submit({ text: 'Update this scene view to show the unicorn cortex' });
  assert.equal(failRev.applied, false);
  assert.equal(failRev.noChangeReason, 'clarify');
  assert.equal(activeLesson.source, sourceBeforeFail);

  // 4. Deterministic draft revision prose describes proposed targetSnapshot (cutaway=50%), NOT stale 0%
  const cutRev = await session.submit({ text: 'Update this scene view to cutaway 50%' });
  assert.equal(cutRev.revisedLesson, true);
  assert.match(cutRev.text, /cutaway=50%/);

  // 5. Post-turn standalone notice stays visible in #assistant-explanation-text
  const panel = createAssistantPanel({
    document: doc,
    navigator: {},
    WebAssembly: {},
    getSnapshot: () => activeSnap,
    getCatalog: () => CATALOG,
    canEditView: () => true,
    applyCommands: (cmds) => { activeSnap = applySceneCommands(activeSnap, cmds, CATALOG); return true; },
    restoreSnapshot: (prev) => { activeSnap = prev; return true; },
    loadRuntimeModule: async () => { throw new Error('deterministic only'); },
  });
  panel.open();
  doc.getElementById('assistant-instant-mode-toggle').click();
  doc.getElementById('assistant-prompt').value = 'Set cutaway to 20%';
  doc.getElementById('assistant-run-view').click();
  await flushMicrotasks();
  // Undo changes explanationText away from last turn -> must stay visible
  doc.getElementById('assistant-undo-view').click();
  await flushMicrotasks();
  assert.equal(doc.getElementById('assistant-explanation-text').hidden, false);
  assert.match(doc.getElementById('assistant-explanation-text').textContent, /View restored by Undo/);
});

test('39. Single-input Atlas create, Lesson Edit/Insert slides, rename download freshness, and resetLessonContext', async () => {
  const { doc } = createFakeAssistantDom();
  let mode = 'atlas';
  let activeSnap = createAtlasExploreSnapshot(CATALOG);
  let activeLesson = null;
  const openOptsHistory = [];

  const panel = createAssistantPanel({
    document: doc,
    navigator: {},
    WebAssembly: {},
    getSnapshot: () => activeSnap,
    getCatalog: () => CATALOG,
    canEditView: () => mode === 'atlas',
    getLessonContext: () =>
      mode === 'lesson' && activeLesson
        ? {
            lessonKey: activeLesson.lessonKey,
            lessonId: activeLesson.id,
            baseLessonId: activeLesson.baseLessonId,
            title: activeLesson.title,
            sourceKind: activeLesson.sourceKind,
            isDraft: true,
            source: activeLesson.source,
            activeSceneIndex: activeLesson.activeSceneIndex,
            sceneId: activeLesson.sceneId,
            sceneTitle: 'Scene 1',
            sceneProse: 'Prose.',
            sceneCount: activeLesson.sceneCount,
          }
        : null,
    openDraftLesson: async (markdown, opts) => {
      openOptsHistory.push(opts);
      const sceneBlocks = markdown.match(/^```atlas-scene\b/gm) ?? [];
      const prev = mode === 'atlas'
        ? { mode: 'atlas' }
        : { mode: 'lesson', sourceKind: activeLesson.sourceKind, candidate: { source: activeLesson.source, summary: { title: activeLesson.title } } };
      mode = 'lesson';
      const title = (/^title:\s*"([^"]+)"/m.exec(markdown)?.[1]) || 'Lesson';
      const isBase = Boolean(opts?.baseLessonId);
      activeLesson = {
        lessonKey: isBase ? `checked:${opts.baseLessonId}` : `custom:my-lesson`,
        id: isBase ? opts.baseLessonId : 'my-lesson',
        baseLessonId: opts?.baseLessonId ?? null,
        title,
        sourceKind: isBase ? 'override' : 'custom',
        source: markdown,
        activeSceneIndex: opts?.targetSceneIndex ?? 0,
        sceneId: opts?.targetSceneId ?? 'scene-1',
        sceneCount: sceneBlocks.length,
      };
      return {
        ok: true,
        checkpoint: prev,
        activeLessonKey: activeLesson.lessonKey,
        title,
        sceneCount: sceneBlocks.length,
        source: markdown,
      };
    },
    restoreLessonCheckpoint: () => true,
    applyCommands: (cmds) => { activeSnap = applySceneCommands(activeSnap, cmds, CATALOG); return true; },
    loadRuntimeModule: async () => createMockRuntimeModule({
      chat: async function* (messages) {
        const u = messages.at(-1)?.content ?? '';
        if (/^Create a draft lesson for:/i.test(u)) {
          yield {
            delta: JSON.stringify({
              lessonTitle: 'Retina to V1 Pathway',
              slides: [
                { title: 'Retina & Chiasm', viewPrompt: 'Show pathway.anterior', prompt: 'Explain retina.' },
                { title: 'LGN & Optic Radiation', viewPrompt: 'Show region.lgn', prompt: 'Explain LGN.' },
                { title: 'Primary Visual Cortex (V1)', viewPrompt: 'Show region.v1', prompt: 'Explain V1.' },
              ],
            }),
            done: true,
          };
          return;
        }
        if (/^Insert slide/i.test(u)) {
          yield {
            delta: JSON.stringify({
              lessonTitle: 'LGN vs V1',
              slides: [
                { title: 'LGN', viewPrompt: 'Show region.lgn', prompt: 'Explain LGN.' },
                { title: 'V1', viewPrompt: 'Show region.v1', prompt: 'Explain V1.' },
                { title: 'Comparing LGN & V1', viewPrompt: 'Show region.lgn, region.v1', prompt: 'Compare LGN and V1.' },
              ],
            }),
            done: true,
          };
          return;
        }
        yield { delta: 'Grounded atlas note.', done: true };
      },
    }).mod,
  });

  // Atlas submit in Local AI mode creates a multi-slide draft lesson directly in Edit mode
  doc.getElementById('assistant-prompt').value = 'Trace the pathway from retina to V1';
  doc.getElementById('assistant-run-view').click();
  await flushMicrotasks();
  await flushMicrotasks();
  assert.equal(mode, 'lesson');
  assert.equal(activeLesson.sceneCount >= 3, true);
  assert.equal(openOptsHistory.at(-1).aiGenerated, true);
  assert.equal(openOptsHistory[0].enterEditMode, true);
  assert.ok(openOptsHistory.slice(1).every((o) => o.enterEditMode === undefined));
  const startScenes = activeLesson.sceneCount;

  // Switch to Insert slides -> inserts multi-slide plan after active slide
  assert.equal(doc.getElementById('assistant-edit-slide-btn').textContent, 'Edit slide 1');
  assert.equal(doc.getElementById('assistant-insert-slides-btn').textContent, 'Insert after slide 1');
  assert.equal(doc.getElementById('assistant-undo-lesson').textContent, 'Undo draft lesson');
  doc.getElementById('assistant-insert-slides-btn').click();
  doc.getElementById('assistant-prompt').value = 'Compare LGN and V1';
  doc.getElementById('assistant-run-view').click();
  await flushMicrotasks();
  assert.equal(activeLesson.sceneCount, startScenes + 3);
  assert.equal(openOptsHistory.at(-1).existingLessonId, 'my-lesson');
  assert.equal(doc.getElementById('assistant-undo-lesson').textContent, 'Undo insert (3 slides)');

  // Switch to Edit slide -> keeps sceneCount and adds check callout
  doc.getElementById('assistant-edit-slide-btn').click();
  doc.getElementById('assistant-prompt').value = 'Simplify wording and add a quick check';
  doc.getElementById('assistant-run-view').click();
  await flushMicrotasks();
  assert.equal(activeLesson.sceneCount, startScenes + 3);
  assert.match(activeLesson.source, /```atlas-callout\nkind: check/);
  assert.match(doc.getElementById('assistant-undo-lesson').textContent, /^Undo slide \d+ edit$/);

  // Rename updates assistant download source & filename immediately (Codex P2-3)
  activeLesson = {
    ...activeLesson,
    title: 'Renamed Visual Study',
    source: activeLesson.source.replace(activeLesson.title, 'Renamed Visual Study'),
  };
  const dlAfterRename = panel.getDownloadableDraftSource();
  assert.equal(dlAfterRename.filename, 'renamed-visual-study.md');
  assert.match(dlAfterRename.markdown, /Renamed Visual Study/);

  // resetLessonContext clears lesson undo and hides inline prompt wrapper in Lesson mode
  assert.equal(panel.canUndoLesson(), true);
  panel.resetLessonContext();
  assert.equal(panel.canUndoLesson(), false);
  assert.equal(doc.getElementById('assistant-prompt-wrap').hidden, true);
});

test('40. Quiet pre-download footer auto-collapses after timeout, hides for OPFS cache, and ambiguous Atlas prompt enters best-effort draft', async () => {
  const { doc } = createFakeAssistantDom();
  let mode = 'atlas';
  let activeLesson = null;
  let activeSnap = createAtlasExploreSnapshot(CATALOG);
  const panel = createAssistantPanel({
    document: doc,
    navigator: {},
    WebAssembly: {},
    footerCollapseMs: 25,
    getSnapshot: () => activeSnap,
    getCatalog: () => CATALOG,
    canEditView: () => mode === 'atlas',
    getLessonContext: () => (mode === 'lesson' ? activeLesson : null),
    openDraftLesson: async (markdown) => {
      const title = (/^title:\s*"?([^"\n]+)"?/m.exec(markdown)?.[1] ?? 'Draft').trim();
      const sceneCount = (markdown.match(/^```atlas-scene$/gm) ?? []).length;
      mode = 'lesson';
      activeLesson = {
        lessonKey: 'custom:deadbeefcafe',
        sourceKind: 'custom',
        title,
        isDraft: true,
        source: markdown,
        activeSceneIndex: 0,
        sceneId: 'scene-1',
        sceneCount,
      };
      return { ok: true, checkpoint: { mode: 'atlas' }, activeLessonKey: activeLesson.lessonKey, title, sceneCount, source: markdown, saved: true };
    },
    restoreLessonCheckpoint: () => { mode = 'atlas'; activeLesson = null; return true; },
    loadRuntimeModule: async () => createMockRuntimeModule({
      chat: async function* () {
        yield {
          delta: JSON.stringify({
            lessonTitle: 'Atlas Coverage Exploration',
            slides: [{ title: 'Best-Effort View', viewPrompt: '', prompt: 'Explain honestly that this term is not in the Brain Atlas catalog.', ambiguous: true }],
          }),
          done: true,
        };
      },
    }).mod,
  });

  // Footer starts visible when open & uncached, then collapses after 25ms in-tab
  const footer = doc.getElementById('assistant-footer-notice');
  panel.open();
  await flushMicrotasks();
  assert.equal(footer.hidden, false);
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(footer.hidden, true);
  assert.ok(doc.getElementById('assistant-license-link').href.includes('LICENSE'));

  // Toggling Instant mode switches Atlas action to "Update view" and blocks multi-slide Create lesson
  doc.getElementById('assistant-instant-mode-toggle').click();
  assert.equal(doc.getElementById('assistant-run-view').textContent, 'Update view');
  const blockedRes = await panel.submitCreateLesson('Show the unicorn cortex');
  assert.equal(blockedRes.ok, false);
  assert.equal(blockedRes.requiresLocalLlm, true);

  // Switching back to Local AI mode lets an ambiguous Atlas prompt enter a best-effort [DRAFT] lesson honestly
  doc.getElementById('assistant-instant-mode-toggle').click();
  assert.equal(doc.getElementById('assistant-run-view').textContent, 'Create lesson');
  const res = await panel.submitCreateLesson('Show the unicorn cortex');
  assert.equal(res.ok, true);
  assert.equal(mode, 'lesson');
  assert.equal(activeLesson.isDraft, true);
  assert.match(activeLesson.source, /not in the Brain Atlas catalog|Best-effort draft/i);

  // OPFS cache presence hides pre-download footer ONLY when selected model has all complete shards
  const defaultSpec = MODEL_CATALOG.find((m) => m.id === 'lfm2.5-1.2b');
  const cachedEntries = await Promise.all(
    defaultSpec.manifest.shards.map(async (shard) => {
      const url = `${MODELS_BASE_URL}/${defaultSpec.id}/${shard.file}`;
      const buf = await globalThis.crypto.subtle.digest('SHA-1', new TextEncoder().encode(url));
      const hex = Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
      return [`${hex}_${shard.file}`, { kind: 'file', getFile: async () => ({ size: shard.bytes }) }];
    }),
  );
  const domCached = createFakeAssistantDom();
  const cachedNav = {
    storage: {
      getDirectory: async () => ({
        getDirectoryHandle: async () => ({
          entries: async function* () {
            for (const entry of cachedEntries) yield entry;
          },
        }),
      }),
    },
  };
  const cachedPanel = createAssistantPanel({
    document: domCached.doc,
    navigator: cachedNav,
    WebAssembly: {},
    getSnapshot: () => createAtlasExploreSnapshot(CATALOG),
    getCatalog: () => CATALOG,
    canEditView: () => true,
  });
  cachedPanel.open();
  await cachedPanel.probeCapabilities();
  await flushMicrotasks();
  assert.equal(domCached.doc.getElementById('assistant-footer-notice').hidden, true);
  // Switching to uncached Qwen3 1.7B shows its footer immediately
  const modelSel = domCached.doc.getElementById('assistant-model-select');
  modelSel.value = 'qwen3-1.7b';
  modelSel.dispatchEvent({ type: 'change' });
  await flushMicrotasks();
  assert.equal(domCached.doc.getElementById('assistant-footer-notice').hidden, false);
  assert.match(domCached.doc.getElementById('assistant-footer-notice').textContent, /Qwen3 1\.7B/);
});

test('41. Superseded multi-slide build never hijacks new view during cleanup', async () => {
  const { doc } = createFakeAssistantDom();
  let mode = 'atlas';
  let openCalls = 0;
  let restoreCalls = 0;
  let releasePlan;
  const mock = createMockRuntimeModule({
    chat: async function* () {
      await new Promise((resolve) => { releasePlan = resolve; });
      yield { delta: '{"lessonTitle":"Late","slides":[{"title":"S1","prompt":"Show V1"}]}', done: true };
    },
  });
  const panel = createAssistantPanel({
    document: doc,
    navigator: {},
    WebAssembly: {},
    getSnapshot: () => createAtlasExploreSnapshot(CATALOG),
    getCatalog: () => CATALOG,
    canEditView: () => mode === 'atlas',
    getLessonContext: () => null,
    openDraftLesson: async () => { openCalls += 1; return { ok: true }; },
    restoreLessonCheckpoint: () => { restoreCalls += 1; return true; },
    loadRuntimeModule: async () => mock.mod,
  });

  doc.getElementById('assistant-load-mirror').click();
  await flushMicrotasks();
  const pending = panel.submitCreateLesson('Show V1');
  await flushMicrotasks();
  // User navigates away / clears Undo before planner returns
  panel.clearUndo();
  releasePlan();
  const res = await pending;
  assert.equal(res.ok, false);
  assert.equal(openCalls, 0);
  assert.equal(restoreCalls, 0);
});
