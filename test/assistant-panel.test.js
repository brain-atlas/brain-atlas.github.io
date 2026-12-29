import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { createLessonCatalog } from '../src/lesson/catalog.js';
import { createAtlasExploreSnapshot } from '../src/ui/explore-session.js';
import { createAssistantPanel } from '../src/ui/assistant-panel.js';
import { AI_DISCLOSURE_LABEL } from '../src/llm/explainer.js';

const ROOT_DIR = fileURLToPath(new URL('..', import.meta.url));
const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(ROOT_DIR, rel), 'utf8'));
const catalog = createLessonCatalog(
  readJson('public/data/entities.json'),
  readJson('public/data/fidelity.json'),
  readJson('public/data/fibre_filter_presets.json'),
  readJson('public/data/julich_regions.json'),
);

function makeFakeDom(ids) {
  const byId = new Map();
  const makeEl = (tag) => {
    const attrs = new Map();
    const listeners = new Map();
    const el = {
      tagName: tag.toUpperCase(),
      children: [],
      textContent: '',
      value: '',
      hidden: false,
      disabled: false,
      className: '',
      _id: '',
      get id() { return this._id; },
      set id(v) { this._id = v; byId.set(v, el); },
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.get(k) ?? null; },
      hasAttribute(k) { return attrs.has(k); },
      removeAttribute(k) { attrs.delete(k); },
      append(...nodes) { this.children.push(...nodes); },
      replaceChildren(...nodes) { this.children = [...nodes]; },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      click() {
        if (this.disabled) return;
        for (const fn of listeners.get('click') ?? []) fn({ currentTarget: this, preventDefault() {} });
      },
      focus() {},
    };
    return el;
  };
  for (const id of ids) { const e = makeEl('div'); e.id = id; }
  return {
    doc: { createElement: (t) => makeEl(t), getElementById: (id) => byId.get(id) ?? null },
    byId,
  };
}

const flush = () => new Promise((r) => setTimeout(r, 15));

test('assistant-panel uses text-only DOM, zero static runtime imports, and lazy-loads runtime only on explicit action', async () => {
  const src = fs.readFileSync(path.join(ROOT_DIR, 'src/ui/assistant-panel.js'), 'utf8');
  const code = src.replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '');
  assert.equal(/innerHTML|outerHTML|insertAdjacentHTML/.test(code), false);
  assert.equal(/^import\s+.*['"]\.\.\/llm\/runtime\.js['"]/m.test(src), false);

  const dom = makeFakeDom(['assistant-trigger', 'assistant-drawer', 'assistant-drawer-close', 'assistant-drawer-body', 'assistant-settings-toggle', 'assistant-mode-pill']);
  let runtimeLoads = 0;
  let openedMarkdown = null;
  let restoredCheckpoint = null;
  let activeLessonKey = null;
  const baseSnap = createAtlasExploreSnapshot(catalog);

  const panel = createAssistantPanel({
    document: dom.doc,
    getSnapshot: () => baseSnap,
    getCatalog: () => catalog,
    getLessonContext: () => (activeLessonKey ? { lessonKey: activeLessonKey, title: 'Renamed Draft', source: '# Renamed Draft' } : null),
    canEditView: () => true,
    applyCommands: () => true,
    restoreSnapshot: () => true,
    openDraftLesson: async (markdown) => {
      openedMarkdown = markdown;
      activeLessonKey = 'custom:1';
      return { ok: true, checkpoint: { mode: 'atlas' }, source: markdown, title: 'Draft', activeLessonKey, saved: true };
    },
    restoreLessonCheckpoint: (cp) => { restoredCheckpoint = cp; return true; },
    loadRuntimeModule: async () => {
      runtimeLoads += 1;
      return {
        createBrowserLlmRuntime() {
          let state = 'idle';
          return {
            async load() { state = 'ready'; return { state }; },
            async *chat() { yield { delta: 'Concise grounded reply.', done: true }; },
            abort() {},
            async unload() { state = 'idle'; },
            async unloadForContextLoss() { state = 'idle'; },
            async clearCache() { return { ok: true }; },
            getStatus: () => ({ state, modelId: state === 'ready' ? 'qwen3-1.7b' : null, resolvedDevice: 'cpu', loadMs: 5, lastError: null }),
          };
        },
      };
    },
  });

  panel.open();
  assert.equal(runtimeLoads, 0, 'opening drawer must not load runtime');
  assert.equal(dom.doc.getElementById('assistant-explanation-badge').textContent, AI_DISCLOSURE_LABEL);

  // Deterministic view command applies without loading LLM runtime
  dom.doc.getElementById('assistant-prompt').value = 'Set cutaway to 40%';
  dom.doc.getElementById('assistant-run-view').click();
  await flush();
  assert.equal(runtimeLoads, 0);
  assert.equal(dom.doc.getElementById('assistant-command-status').textContent, 'Applied 1 view command.');

  // Draft lesson compiles atomically in memory and calls openDraftLesson ONCE
  dom.doc.getElementById('assistant-prompt').value = 'Overview of visual cortex';
  dom.doc.getElementById('assistant-create-draft').click();
  await flush();
  assert.equal(runtimeLoads, 1);
  assert.ok(openedMarkdown && openedMarkdown.includes('status: draft'));
  assert.equal(panel.canUndoLesson(), true);
  assert.equal(panel.undoLessonDraft().ok, true);
  assert.deepEqual(restoredCheckpoint, { mode: 'atlas' });
});

test('unloadForContextLoss updates status and disables unload; Stop cancels in-flight draft with zero openDraftLesson calls', async () => {
  const dom = makeFakeDom(['assistant-trigger', 'assistant-drawer', 'assistant-drawer-close', 'assistant-drawer-body', 'assistant-settings-toggle', 'assistant-mode-pill']);
  const baseSnap = createAtlasExploreSnapshot(catalog);
  let openCalls = 0;
  let modelState = 'idle';
  let abortSeen = false;

  const panel = createAssistantPanel({
    document: dom.doc,
    getSnapshot: () => baseSnap,
    getCatalog: () => catalog,
    canEditView: () => true,
    applyCommands: () => true,
    restoreSnapshot: () => true,
    openDraftLesson: async () => {
      openCalls += 1;
      return { ok: true };
    },
    restoreLessonCheckpoint: () => true,
    loadRuntimeModule: async () => ({
      createBrowserLlmRuntime() {
        return {
          async load() { modelState = 'ready'; return { state: modelState }; },
          async *chat(_messages, opts = {}) {
            await new Promise((resolve, reject) => {
              let timer;
              const onAbort = () => { clearTimeout(timer); abortSeen = true; reject(Object.assign(new Error('Aborted'), { name: 'AbortError' })); };
              if (opts.signal?.aborted) { onAbort(); return; }
              opts.signal?.addEventListener('abort', onAbort, { once: true });
              timer = setTimeout(resolve, 5000);
            });
            yield { delta: 'unused', done: true };
          },
          abort() { abortSeen = true; },
          async unload() { modelState = 'idle'; },
          async unloadForContextLoss() { modelState = 'idle'; },
          async clearCache() { return { ok: true }; },
          getStatus: () => ({ state: modelState, modelId: modelState === 'ready' ? 'qwen3-1.7b' : null, resolvedDevice: 'cpu', loadMs: 5, lastError: null }),
        };
      },
    }),
  });

  panel.open();
  dom.doc.getElementById('assistant-load-mirror').click();
  await flush();
  assert.equal(dom.doc.getElementById('assistant-unload').disabled, false);

  await panel.unloadForContextLoss();
  assert.equal(dom.doc.getElementById('assistant-command-status').textContent, '3D context was lost; local AI model unloaded.');
  assert.equal(dom.doc.getElementById('assistant-unload').disabled, true);
  assert.match(dom.doc.getElementById('assistant-model-status').textContent, /^No model loaded\./);

  // Re-load model, start draft lesson, and cancel via Stop
  dom.doc.getElementById('assistant-load-mirror').click();
  await flush();
  dom.doc.getElementById('assistant-prompt').value = 'Visual cortex overview';
  dom.doc.getElementById('assistant-create-draft').click();
  await flush();
  assert.equal(panel.isBusy(), true);

  dom.doc.getElementById('assistant-stop').click();
  await flush();
  assert.equal(abortSeen, true);
  assert.equal(panel.isBusy(), false);
  assert.equal(openCalls, 0);
  assert.match(dom.doc.getElementById('assistant-command-status').textContent, /cancelled/i);
});

test('download notice, draft ownership invalidation, Undo conflict preservation, resetLessonContext abort, and Stop during import', async () => {
  const dom = makeFakeDom(['assistant-trigger', 'assistant-drawer', 'assistant-drawer-close', 'assistant-drawer-body', 'assistant-settings-toggle', 'assistant-mode-pill']);
  const baseSnap = createAtlasExploreSnapshot(catalog);
  let activeLessonKey = null;
  let openCalls = 0;
  let restoreResult = { ok: false, conflict: true, message: 'Conflict: lesson changed in another tab.' };
  let releaseImport = null;

  const panel = createAssistantPanel({
    document: dom.doc,
    getSnapshot: () => baseSnap,
    getCatalog: () => catalog,
    getLessonContext: () => (activeLessonKey ? { lessonKey: activeLessonKey, title: 'Renamed Draft', source: '# Renamed Draft' } : null),
    canEditView: () => true,
    applyCommands: () => true,
    restoreSnapshot: () => true,
    openDraftLesson: async (markdown) => {
      openCalls += 1;
      activeLessonKey = 'custom:A';
      return { ok: true, checkpoint: { mode: 'atlas' }, source: markdown, title: 'Draft A', activeLessonKey, saved: true };
    },
    restoreLessonCheckpoint: () => restoreResult,
    loadRuntimeModule: () => new Promise((resolve) => {
      const make = () => ({
        createBrowserLlmRuntime: () => ({
          async load() { return { state: 'ready' }; },
          async *chat() {
            await new Promise((r) => setTimeout(r, 80));
            yield { delta: 'Done', done: true };
          },
          abort() {}, async unload() {}, async unloadForContextLoss() {}, async clearCache() { return { ok: true }; },
          getStatus: () => ({ state: 'ready', modelId: 'qwen3-1.7b', resolvedDevice: 'cpu', loadMs: 1, lastError: null }),
        }),
      });
      if (releaseImport === 'wait') releaseImport = () => resolve(make());
      else resolve(make());
    }),
  });

  panel.open();
  assert.match(dom.doc.getElementById('assistant-download-notice').textContent, /~1056 MB/);

  // Stop during initial runtime import clears progress and resets state
  releaseImport = 'wait';
  dom.doc.getElementById('assistant-load-mirror').click();
  await Promise.resolve();
  assert.equal(dom.doc.getElementById('assistant-progress').hidden, false);
  dom.doc.getElementById('assistant-stop').click();
  assert.equal(typeof releaseImport, 'function');
  releaseImport();
  await flush();
  assert.equal(dom.doc.getElementById('assistant-progress').hidden, true);
  assert.equal(panel.isBusy(), false);
  releaseImport = null;

  // Create Draft A, verify Undo conflict preserves checkpoint and surfaces conflict message
  dom.doc.getElementById('assistant-prompt').value = 'Visual cortex overview';
  dom.doc.getElementById('assistant-create-draft').click();
  await new Promise((r) => setTimeout(r, 250));
  assert.equal(panel.canUndoLesson(), true);
  const failed = panel.undoLessonDraft();
  assert.equal(failed.ok, false);
  assert.equal(failed.conflict, true);
  assert.equal(panel.canUndoLesson(), true);
  assert.match(dom.doc.getElementById('assistant-command-status').textContent, /Conflict/);
  assert.equal(panel.getDownloadableDraftSource().markdown, '# Renamed Draft');
  assert.equal(panel.getDownloadableDraftSource().filename, 'renamed-draft.md');

  // Switching to Lesson B invalidates Draft A Undo & Download
  activeLessonKey = 'checked:retina-to-v1';
  panel.syncAvailability();
  assert.equal(panel.canUndoLesson(), false);
  assert.equal(panel.getDownloadableDraftSource(), null);

  // resetLessonContext aborts in-flight draft creation before openDraftLesson
  activeLessonKey = null;
  panel.syncAvailability();
  const prevCalls = openCalls;
  dom.doc.getElementById('assistant-prompt').value = 'Another draft';
  dom.doc.getElementById('assistant-create-draft').click();
  await flush();
  panel.resetLessonContext();
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(openCalls, prevCalls);
});
