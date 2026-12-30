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

test('cold-start ask query keeps progress visible from import through load ready, prompt prefill, think tags, streaming, and completion', async () => {
  const dom = makeFakeDom(['assistant-trigger', 'assistant-drawer', 'assistant-drawer-close', 'assistant-drawer-body', 'assistant-settings-toggle', 'assistant-mode-pill']);
  const baseSnap = createAtlasExploreSnapshot(catalog);
  const announcements = [];
  const createdIntervals = new Set();
  const clearedIntervals = new Set();
  const origSetInterval = globalThis.setInterval;
  const origClearInterval = globalThis.clearInterval;
  let nextHandle = 1;
  globalThis.setInterval = () => {
    const h = { id: nextHandle++, unref() {} };
    createdIntervals.add(h);
    return h;
  };
  globalThis.clearInterval = (h) => {
    clearedIntervals.add(h);
  };

  let resolveImport = null;
  let emitRtProgress = null;
  let resolveLoad = null;
  let pushChat = null;
  let finishChat = null;
  let modelState = 'idle';
  let progressHiddenAfterReady = null;

  try {
    const panel = createAssistantPanel({
      document: dom.doc,
      getSnapshot: () => baseSnap,
      getCatalog: () => catalog,
      canEditView: () => true,
      applyCommands: () => true,
      restoreSnapshot: () => true,
      announce: (msg) => announcements.push(msg),
      loadRuntimeModule: () => new Promise((resolve) => {
        resolveImport = () => resolve({
          createBrowserLlmRuntime({ onProgress }) {
            emitRtProgress = onProgress;
            return {
              load() {
                modelState = 'loading';
                return new Promise((res) => {
                  resolveLoad = () => {
                    modelState = 'ready';
                    onProgress({ phase: 'ready', modelId: 'qwen3-1.7b', resolvedDevice: 'cpu', progress: 100, loadMs: 1200, message: 'Ready' });
                    progressHiddenAfterReady = dom.doc.getElementById('assistant-progress').hidden;
                    res({ state: 'ready' });
                  };
                });
              },
              async *chat() {
                modelState = 'generating';
                const queue = [];
                let wake = null;
                let done = false;
                pushChat = (item) => { queue.push(item); if (wake) { const w = wake; wake = null; w(); } };
                finishChat = () => { done = true; modelState = 'ready'; if (wake) { const w = wake; wake = null; w(); } };
                while (!done || queue.length > 0) {
                  if (queue.length === 0) { await new Promise((r) => { wake = r; }); continue; }
                  yield queue.shift();
                }
              },
              abort() { finishChat?.(); },
              async unload() { modelState = 'idle'; },
              async unloadForContextLoss() { modelState = 'idle'; },
              async clearCache() { return { ok: true }; },
              getStatus: () => ({ state: modelState, modelId: modelState === 'idle' ? null : 'qwen3-1.7b', resolvedDevice: 'cpu', loadMs: 1200, lastError: null }),
            };
          },
        });
      }),
    });

    panel.open();
    const promptEl = dom.doc.getElementById('assistant-prompt');
    const runBtn = dom.doc.getElementById('assistant-run-view');
    const progressWrap = dom.doc.getElementById('assistant-progress');
    const progressBar = dom.doc.getElementById('assistant-progress-bar');
    const progressText = dom.doc.getElementById('assistant-progress-text');
    const progressLiveEl = dom.doc.getElementById('assistant-progress-live');
    const progressElapsed = dom.doc.getElementById('assistant-progress-elapsed');
    const commandStatusEl = dom.doc.getElementById('assistant-command-status');
    const explainEl = dom.doc.getElementById('assistant-explanation-text');
    const drawer = dom.doc.getElementById('assistant-drawer');
    const trigger = dom.doc.getElementById('assistant-trigger');

    // Track writes to live regions so we assert coarse-only announcements and zero redundant rewrites
    const trackWrites = (node) => {
      const writes = [];
      let cur = node.textContent;
      Object.defineProperty(node, 'textContent', {
        get() { return cur; },
        set(v) { cur = v; writes.push(v); },
        configurable: true,
      });
      return writes;
    };
    const liveWrites = trackWrites(progressLiveEl);
    const cmdWrites = trackWrites(commandStatusEl);

    assert.equal(progressText.getAttribute('role'), null);
    assert.equal(progressText.getAttribute('aria-live'), null);
    assert.equal(progressLiveEl.className, 'sr-only');
    assert.equal(progressLiveEl.getAttribute('role'), 'status');
    assert.equal(progressLiveEl.getAttribute('aria-live'), 'polite');
    assert.equal(progressLiveEl.getAttribute('aria-atomic'), 'true');

    promptEl.value = 'explain parts of the brain responsible for navigation';
    runBtn.click();

    // 1. Immediately visible during lazy import; dialog itself MUST NOT be aria-busy
    assert.equal(progressWrap.hidden, false);
    assert.equal(progressWrap.getAttribute('data-indeterminate'), 'true');
    assert.equal(progressBar.hasAttribute('value'), false);
    assert.equal(runBtn.textContent, 'Working…');
    assert.equal(drawer.getAttribute('aria-busy'), null);
    assert.equal(trigger.getAttribute('data-busy'), 'true');
    assert.equal(explainEl.getAttribute('aria-busy'), 'true');
    assert.equal(explainEl.getAttribute('data-state'), 'pending');
    assert.equal(explainEl.textContent, 'Working on your question locally…');
    assert.equal(progressElapsed.textContent, '0s');
    assert.ok(createdIntervals.size >= 1);

    // 2. Resolving import: multiple download updates announce once in #assistant-progress-live
    await Promise.resolve();
    resolveImport();
    await flush();
    emitRtProgress({ phase: 'downloading', progress: 10, indeterminate: false, message: 'Downloading: 100 / 1056 MB' });
    emitRtProgress({ phase: 'downloading', progress: 50, indeterminate: false, message: 'Downloading: 528 / 1056 MB' });
    assert.equal(liveWrites.filter((t) => t === 'Downloading local AI model.').length, 1);

    // load() emitting ready MUST keep progress visible for CPU prompt prefill (phase: 'prompt')
    resolveLoad();
    await flush();
    assert.equal(progressHiddenAfterReady, false);
    assert.equal(progressWrap.hidden, false);
    assert.equal(progressWrap.getAttribute('data-indeterminate'), 'true');
    assert.equal(progressWrap.getAttribute('data-phase'), 'prompt');
    assert.equal(explainEl.getAttribute('data-state'), 'pending');

    // Late idle event during active question MUST NOT hide progress
    emitRtProgress({ phase: 'idle', progress: 0 });
    assert.equal(progressWrap.hidden, false);

    // 3. Prompt prefill switches bar to determinate and announces phase once across multiple percentages
    emitRtProgress({ phase: 'prompt', modelId: 'qwen3-1.7b', progress: 25, indeterminate: false, promptProgress: { processed: 25, total: 100, cache: 0 }, message: 'Reading prompt on CPU: 25 / 100 tokens (25%)' });
    emitRtProgress({ phase: 'prompt', modelId: 'qwen3-1.7b', progress: 50, indeterminate: false, promptProgress: { processed: 50, total: 100, cache: 0 }, message: 'Reading prompt on CPU: 50 / 100 tokens (50%)' });
    assert.equal(progressWrap.getAttribute('data-indeterminate'), null);
    assert.equal(progressBar.value, 50);
    assert.equal(progressBar.getAttribute('value'), '50');
    assert.match(progressText.textContent, /50 \/ 100 tokens/);
    assert.equal(liveWrites.filter((t) => t === 'Processing prompt on CPU.').length, 1);

    // 4. Empty/think-only chunk does not exit pending state or clear placeholder
    pushChat({ delta: '', done: false });
    await flush();
    assert.equal(explainEl.getAttribute('data-state'), 'pending');
    assert.equal(explainEl.textContent, 'Working on your question locally…');

    // 5. First real delta transitions to streaming while keeping progress bar visible and avoiding redundant commandStatus writes
    const cmdWritesBeforeStream = cmdWrites.length;
    emitRtProgress({ phase: 'streaming', modelId: 'qwen3-1.7b', progress: null, indeterminate: true, message: 'Generating response on CPU…' });
    pushChat({ delta: 'The hippocampus', done: false });
    await flush();
    pushChat({ delta: ' supports ', done: false });
    await flush();
    assert.equal(cmdWrites.length, cmdWritesBeforeStream, 'unchanged commandStatusText must not be rewritten during streaming');
    assert.equal(explainEl.getAttribute('data-state'), 'streaming');
    assert.equal(explainEl.getAttribute('aria-busy'), 'true');
    assert.equal(explainEl.textContent, 'The hippocampus supports');
    assert.equal(progressWrap.hidden, false);
    assert.equal(progressWrap.getAttribute('data-phase'), 'streaming');

    // Late ready event during inferring must NOT flip message to "Model ready — processing prompt on CPU…"
    emitRtProgress({ phase: 'ready', progress: 100 });
    assert.doesNotMatch(progressText.textContent, /Model ready — processing prompt/);

    // 6. Completion clears progress, elapsed timer, busy attributes, restores button label, and announces Answer ready.
    pushChat({ delta: 'spatial navigation.', done: true });
    finishChat();
    await flush();
    assert.equal(progressWrap.hidden, true);
    assert.equal(progressElapsed.textContent, '');
    assert.equal(drawer.getAttribute('aria-busy'), null);
    assert.equal(trigger.getAttribute('data-busy'), null);
    assert.equal(explainEl.getAttribute('aria-busy'), null);
    assert.equal(explainEl.getAttribute('data-state'), null);
    assert.equal(runBtn.textContent, 'Ask / Update view');
    assert.equal(explainEl.textContent, 'The hippocampus supports spatial navigation.');
    assert.ok(announcements.includes('Answer ready.'));
    assert.equal(progressLiveEl.textContent, '');
    for (const h of createdIntervals) {
      assert.ok(clearedIntervals.has(h), 'every created interval handle must be cleared on completion');
    }
  } finally {
    globalThis.setInterval = origSetInterval;
    globalThis.clearInterval = origClearInterval;
  }
});

test('warm follow-up preserves prior answer on Stop and createDraftLesson keeps progress visible across ready, planning, and drafting', async () => {
  const dom = makeFakeDom(['assistant-trigger', 'assistant-drawer', 'assistant-drawer-close', 'assistant-drawer-body', 'assistant-settings-toggle', 'assistant-mode-pill']);
  const baseSnap = createAtlasExploreSnapshot(catalog);
  let emitRtProgress = null;
  let chatCall = 0;
  let openCalls = 0;
  let modelState = 'idle';
  let releaseDraft = null;
  let progressHiddenAfterReady = null;

  const panel = createAssistantPanel({
    document: dom.doc,
    getSnapshot: () => baseSnap,
    getCatalog: () => catalog,
    canEditView: () => true,
    applyCommands: () => true,
    restoreSnapshot: () => true,
    openDraftLesson: async () => {
      openCalls += 1;
      return { ok: true, checkpoint: { mode: 'atlas' }, source: '# Draft', title: 'Draft', activeLessonKey: 'custom:1', saved: true };
    },
    loadRuntimeModule: async () => ({
      createBrowserLlmRuntime({ onProgress }) {
        emitRtProgress = onProgress;
        return {
          async load() {
            modelState = 'ready';
            onProgress({ phase: 'ready', modelId: 'qwen3-1.7b', resolvedDevice: 'cpu', progress: 100, loadMs: 5, message: 'Ready' });
            progressHiddenAfterReady = dom.doc.getElementById('assistant-progress').hidden;
            return { state: 'ready' };
          },
          async *chat(_msgs, opts = {}) {
            chatCall += 1;
            if (chatCall === 1) {
              yield { delta: 'Prior grounded answer.', done: true };
              return;
            }
            if (chatCall === 2) {
              await new Promise((_resolve, reject) => {
                const onAbort = () => reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
                if (opts.signal?.aborted) { onAbort(); return; }
                opts.signal?.addEventListener('abort', onAbort, { once: true });
              });
              return;
            }
            if (chatCall === 3) {
              onProgress({ phase: 'prompt', progress: 40, indeterminate: false, message: 'Reading prompt on CPU: 40 / 100 tokens (40%)' });
              await new Promise((r) => { releaseDraft = r; });
              yield { delta: JSON.stringify({ lessonTitle: 'Navigation Paths', slides: [{ title: 'Medial Temporal', viewPrompt: 'Show memory regions', prompt: 'Explain hippocampus' }] }), done: true };
              return;
            }
            onProgress({ phase: 'prompt', progress: 75, indeterminate: false, message: 'Reading prompt on CPU: 75 / 100 tokens (75%)' });
            await new Promise((r) => { releaseDraft = r; });
            yield { delta: 'Slide prose.', done: true };
          },
          abort() {},
          async unload() { modelState = 'idle'; },
          async unloadForContextLoss() { modelState = 'idle'; },
          async clearCache() { return { ok: true }; },
          getStatus: () => ({ state: modelState, modelId: modelState === 'ready' ? 'qwen3-1.7b' : null, resolvedDevice: 'cpu', loadMs: 5, lastError: null }),
        };
      },
    }),
  });

  panel.open();
  const promptEl = dom.doc.getElementById('assistant-prompt');
  const runBtn = dom.doc.getElementById('assistant-run-view');
  const draftBtn = dom.doc.getElementById('assistant-create-draft');
  const progressWrap = dom.doc.getElementById('assistant-progress');
  const progressText = dom.doc.getElementById('assistant-progress-text');
  const progressBar = dom.doc.getElementById('assistant-progress-bar');
  const explainEl = dom.doc.getElementById('assistant-explanation-text');
  const stopBtn = dom.doc.getElementById('assistant-stop');

  // Seed a prior grounded answer via a warm explain turn
  promptEl.value = 'Explain this view';
  runBtn.click();
  await flush();
  assert.equal(explainEl.textContent, 'Prior grounded answer.');
  assert.equal(progressHiddenAfterReady, false);

  // Warm follow-up shows progress immediately and keeps prior answer visible until stopped
  promptEl.value = 'Explain more about V1';
  runBtn.click();
  assert.equal(progressWrap.hidden, false);
  assert.equal(explainEl.getAttribute('data-state'), 'pending');
  assert.equal(explainEl.textContent, 'Prior grounded answer.');
  await flush();
  stopBtn.click();
  await flush();
  assert.equal(progressWrap.hidden, true);
  assert.equal(explainEl.getAttribute('data-state'), null);
  assert.equal(explainEl.getAttribute('aria-busy'), null);
  assert.equal(dom.doc.getElementById('assistant-drawer').getAttribute('aria-busy'), null);
  assert.equal(dom.doc.getElementById('assistant-trigger').getAttribute('data-busy'), null);
  assert.equal(explainEl.textContent, 'Prior grounded answer.');

  // Draft lesson keeps progress visible across planning and drafting, announcing each stage once in #assistant-progress-live only
  const commandStatusEl = dom.doc.getElementById('assistant-command-status');
  const progressLiveEl = dom.doc.getElementById('assistant-progress-live');
  const track = (node) => {
    const writes = [];
    let cur = node.textContent;
    Object.defineProperty(node, 'textContent', {
      get() { return cur; },
      set(v) { cur = v; writes.push(v); },
      configurable: true,
    });
    return writes;
  };
  const draftCmdWrites = track(commandStatusEl);
  const draftLiveWrites = track(progressLiveEl);

  promptEl.value = 'Navigation lesson';
  draftBtn.click();
  await flush();
  assert.equal(draftBtn.textContent, 'Creating draft…');
  assert.equal(progressWrap.hidden, false);
  assert.equal(progressWrap.getAttribute('data-phase'), 'planning');
  assert.equal(progressBar.value, 40);
  assert.match(progressText.textContent, /Planning draft slides — reading prompt \(40%\)/);
  assert.equal(commandStatusEl.textContent, '');
  assert.equal(draftLiveWrites.filter((t) => t === 'Planning draft slides on CPU.').length, 1);

  emitRtProgress({ phase: 'ready', progress: 100 });
  assert.equal(progressWrap.hidden, false);
  releaseDraft();
  await flush();
  assert.equal(progressWrap.hidden, false);
  assert.equal(progressWrap.getAttribute('data-phase'), 'drafting');
  assert.equal(progressBar.value, 75);
  assert.match(progressText.textContent, /Drafting slide 1 of 1 — reading prompt \(75%\)/);
  assert.equal(commandStatusEl.textContent, '');
  assert.equal(draftCmdWrites.filter((t) => /Planning|Drafting/.test(t)).length, 0);
  assert.equal(draftLiveWrites.filter((t) => t === 'Drafting slide 1 of 1.').length, 1);

  releaseDraft();
  await flush();
  assert.equal(openCalls, 1);
  assert.equal(progressWrap.hidden, true);
  assert.equal(draftBtn.textContent, 'Create draft lesson');
});

test('Stop shows Stopping… while slow producer unwinds, context loss/reset reject late events, and load failure fallback avoids streaming copy', async () => {
  const dom = makeFakeDom(['assistant-trigger', 'assistant-drawer', 'assistant-drawer-close', 'assistant-drawer-body', 'assistant-settings-toggle', 'assistant-mode-pill']);
  const baseSnap = createAtlasExploreSnapshot(catalog);
  const createdIntervals = new Set();
  const clearedIntervals = new Set();
  const origSetInterval = globalThis.setInterval;
  const origClearInterval = globalThis.clearInterval;
  let nextHandle = 1;
  globalThis.setInterval = () => {
    const h = { id: nextHandle++, unref() {} };
    createdIntervals.add(h);
    return h;
  };
  globalThis.clearInterval = (h) => { clearedIntervals.add(h); };
  const assertAllIntervalsCleared = (label) => {
    assert.ok(createdIntervals.size >= 1, `${label}: expected timer to have started`);
    for (const h of createdIntervals) {
      assert.ok(clearedIntervals.has(h), `${label}: interval ${h.id} must be cleared`);
    }
    createdIntervals.clear();
    clearedIntervals.clear();
  };

  let emitRtProgress = null;
  let releaseProducer = null;
  let releaseClearCache = null;
  let modelState = 'idle';
  let loadShouldFail = false;
  let chatShouldThrow = false;
  const liveSeen = [];

  try {
    const panel = createAssistantPanel({
      document: dom.doc,
      getSnapshot: () => baseSnap,
      getCatalog: () => catalog,
      canEditView: () => true,
      applyCommands: () => true,
      restoreSnapshot: () => true,
      loadRuntimeModule: async () => ({
        createBrowserLlmRuntime({ onProgress }) {
          emitRtProgress = onProgress;
          return {
            async load() {
              if (loadShouldFail) throw new Error('mirror offline');
              modelState = 'ready';
              return { state: 'ready' };
            },
            async *chat() {
              if (chatShouldThrow) throw new Error('inference boom');
              await new Promise((_res, rej) => {
                releaseProducer = () => rej(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
              });
              yield { delta: 'never', done: true };
            },
            abort() {},
            async unload() { modelState = 'idle'; },
            async unloadForContextLoss() { modelState = 'idle'; },
            clearCache() {
              return new Promise((res) => { releaseClearCache = () => res({ ok: true }); });
            },
            getStatus: () => ({ state: modelState, modelId: modelState === 'ready' ? 'qwen3-1.7b' : null, resolvedDevice: 'cpu', loadMs: 5, lastError: null }),
          };
        },
      }),
    });

    panel.open();
    const promptEl = dom.doc.getElementById('assistant-prompt');
    const runBtn = dom.doc.getElementById('assistant-run-view');
    const stopBtn = dom.doc.getElementById('assistant-stop');
    const clearCacheBtn = dom.doc.getElementById('assistant-clear-cache');
    const progressWrap = dom.doc.getElementById('assistant-progress');
    const progressText = dom.doc.getElementById('assistant-progress-text');
    const progressLiveEl = dom.doc.getElementById('assistant-progress-live');
    const commandStatusEl = dom.doc.getElementById('assistant-command-status');
    const explainEl = dom.doc.getElementById('assistant-explanation-text');
    const origDesc = Object.getOwnPropertyDescriptor(progressLiveEl, 'textContent');
    let curLive = progressLiveEl.textContent;
    Object.defineProperty(progressLiveEl, 'textContent', {
      get() { return curLive; },
      set(v) { curLive = v; liveSeen.push(v); },
      configurable: true,
    });

    // 1. Load failure falls back to deterministic summary WITHOUT ever saying "Streaming response"
    loadShouldFail = true;
    promptEl.value = 'Explain this view';
    runBtn.click();
    await flush();
    assert.equal(commandStatusEl.textContent, 'Local AI model unavailable — showing grounded summary.');
    assert.match(explainEl.textContent, /Honesty note:/);
    assert.equal(progressWrap.hidden, true);
    assert.equal(liveSeen.some((t) => /Streaming/i.test(t)), false);
    assertAllIntervalsCleared('after load failure fallback');

    // 2. Stop during slow prefill shows "Stopping…" until producer settles, ignoring late events, and clears timer
    loadShouldFail = false;
    promptEl.value = 'Explain navigation';
    runBtn.click();
    await flush();
    stopBtn.click();
    assert.equal(progressWrap.hidden, false);
    assert.equal(progressWrap.getAttribute('data-phase'), 'stopping');
    assert.equal(progressText.textContent, 'Stopping…');
    assert.equal(stopBtn.hidden, false);
    assert.equal(stopBtn.disabled, true);
    assert.equal(stopBtn.textContent, 'Stopping…');

    emitRtProgress({ phase: 'prompt', progress: 80, indeterminate: false, message: 'Reading prompt on CPU: 80 / 100 tokens (80%)' });
    emitRtProgress({ phase: 'ready', progress: 100 });
    assert.equal(progressText.textContent, 'Stopping…', 'late events during stopping must be ignored');

    releaseProducer();
    await flush();
    assert.equal(progressWrap.hidden, true);
    assert.equal(stopBtn.hidden, true);
    assert.equal(stopBtn.textContent, 'Stop');
    assertAllIntervalsCleared('after Stop');

    // 3. resetLessonContext during explanation shows "Stopping…" while busy unwinds, ignores late events, and clears timer
    promptEl.value = 'Explain navigation again';
    runBtn.click();
    await flush();
    panel.resetLessonContext();
    assert.equal(progressWrap.hidden, false);
    assert.equal(progressText.textContent, 'Stopping…');
    emitRtProgress({ phase: 'verifying', progress: 96, indeterminate: false, message: 'Verifying shard' });
    emitRtProgress({ phase: 'ready', progress: 100 });
    assert.equal(progressText.textContent, 'Stopping…');
    releaseProducer();
    await flush();
    assert.equal(progressWrap.hidden, true);
    assertAllIntervalsCleared('after resetLessonContext');

    // 4. unloadForContextLoss during explanation drops progress, ignores late events, preserves status, and clears timer
    promptEl.value = 'Explain V1';
    runBtn.click();
    await flush();
    const lossPromise = panel.unloadForContextLoss();
    assert.equal(progressWrap.hidden, true);
    emitRtProgress({ phase: 'verifying', progress: 97, indeterminate: false, message: 'Verifying late shard' });
    emitRtProgress({ phase: 'prompt', progress: 50, indeterminate: false, message: 'Late prompt' });
    assert.equal(progressWrap.hidden, true);
    releaseProducer();
    await lossPromise;
    await flush();
    assert.equal(progressWrap.hidden, true);
    assert.equal(commandStatusEl.textContent, '3D context was lost; local AI model unloaded.');
    assertAllIntervalsCleared('after unloadForContextLoss');

    // 5. clearCache hides Stop button and never leaves "Stopping…" stuck after stop/reset/context-loss
    clearCacheBtn.click();
    await flush();
    assert.equal(panel.isBusy(), true);
    assert.equal(stopBtn.hidden, true);
    panel.stop();
    panel.resetLessonContext();
    assert.equal(progressWrap.hidden, true);
    releaseClearCache();
    await flush();
    assert.equal(panel.isBusy(), false);
    assert.equal(progressWrap.hidden, true);
    assert.equal(stopBtn.hidden, true);

    clearCacheBtn.click();
    await flush();
    const lossCachePromise = panel.unloadForContextLoss();
    releaseClearCache();
    await lossCachePromise;
    await flush();
    assert.equal(panel.isBusy(), false);
    assert.equal(progressWrap.hidden, true);

    // 6. Mid-chat error fallback (model loaded, chat throws) never announces "Streaming response."
    liveSeen.length = 0;
    chatShouldThrow = true;
    promptEl.value = 'Explain fallback after chat error';
    runBtn.click();
    await flush();
    assert.match(explainEl.textContent, /Honesty note:/);
    assert.equal(liveSeen.some((t) => /Streaming/i.test(t)), false);
    assert.equal(progressWrap.hidden, true);

    // 7. Stop during lazy import leaves clean cancelled status for both explain and draft (fresh panel each)
    chatShouldThrow = false;
    for (const [buttonId, promptText, expectedStatus] of [
      ['assistant-run-view', 'Explain during import', 'Stopped.'],
      ['assistant-create-draft', 'Draft during import', 'Draft lesson cancelled — nothing saved.'],
    ]) {
      let releaseLazy = null;
      const lazyDom = makeFakeDom(['assistant-trigger', 'assistant-drawer', 'assistant-drawer-close', 'assistant-drawer-body', 'assistant-settings-toggle', 'assistant-mode-pill']);
      const lazyPanel = createAssistantPanel({
        document: lazyDom.doc,
        getSnapshot: () => baseSnap,
        getCatalog: () => catalog,
        canEditView: () => true,
        applyCommands: () => true,
        restoreSnapshot: () => true,
        openDraftLesson: async () => ({ ok: true }),
        loadRuntimeModule: () => new Promise((res) => {
          releaseLazy = () => res({ createBrowserLlmRuntime: () => ({ async load() { return { state: 'ready' }; }, async *chat() {}, abort() {}, async unload() {}, async unloadForContextLoss() {}, async clearCache() { return { ok: true }; }, getStatus: () => ({ state: 'idle' }) }) });
        }),
      });
      lazyPanel.open();
      lazyDom.doc.getElementById('assistant-prompt').value = promptText;
      lazyDom.doc.getElementById(buttonId).click();
      await Promise.resolve();
      lazyPanel.stop();
      assert.equal(typeof releaseLazy, 'function', `${buttonId}: Stop must run while import is still pending`);
      releaseLazy();
      await flush();
      assert.equal(lazyDom.doc.getElementById('assistant-command-status').textContent, expectedStatus);
      assert.equal(lazyDom.doc.getElementById('assistant-progress').hidden, true);
      assert.equal(lazyPanel.isBusy(), false);
      assertAllIntervalsCleared(`after ${buttonId} lazy-import Stop`);
    }

    if (origDesc) Object.defineProperty(progressLiveEl, 'textContent', origDesc);
  } finally {
    globalThis.setInterval = origSetInterval;
    globalThis.clearInterval = origClearInterval;
  }
});

test('assistant-panel reports confirmed WebGPU (with layer count) and unconfirmed WebGPU honestly without adding settings controls', async () => {
  const baseSnap = createAtlasExploreSnapshot(catalog);
  const hasSelect = (node) => {
    if (!node) return false;
    if (node.tagName === 'SELECT') return true;
    return Array.isArray(node.children) && node.children.some(hasSelect);
  };

  for (const mode of [
    {
      resolvedDevice: 'webgpu',
      gpuOffloadedLayers: 29,
      gpuTotalLayers: 29,
      expectedReady: /^Ready on WebGPU \(29\/29 layers\)/,
      expectedPrompt: /Processing prompt on WebGPU\./,
      expectedPlan: /Planning draft slides on WebGPU\./,
    },
    {
      resolvedDevice: 'webgpu-unconfirmed',
      gpuOffloadedLayers: null,
      gpuTotalLayers: null,
      expectedReady: /^Ready \(WebGPU requested, unconfirmed\)/,
      expectedPrompt: /Processing prompt locally\./,
      expectedPlan: /Planning draft slides locally\./,
    },
  ]) {
    const dom = makeFakeDom(['assistant-trigger', 'assistant-drawer', 'assistant-drawer-close', 'assistant-drawer-body', 'assistant-settings-toggle', 'assistant-mode-pill']);
    let modelState = 'idle';
    let releaseChat = null;
    let chatCall = 0;

    const panel = createAssistantPanel({
      document: dom.doc,
      getSnapshot: () => baseSnap,
      getCatalog: () => catalog,
      canEditView: () => true,
      applyCommands: () => true,
      restoreSnapshot: () => true,
      openDraftLesson: async () => ({ ok: true, checkpoint: { mode: 'atlas' }, source: '# Draft', title: 'Draft', activeLessonKey: 'custom:1', saved: true }),
      loadRuntimeModule: async () => ({
        createBrowserLlmRuntime: ({ onProgress }) => ({
          async load() {
            modelState = 'ready';
            onProgress({ phase: 'ready', modelId: 'qwen3-1.7b', resolvedDevice: mode.resolvedDevice, progress: 100, loadMs: 12, message: 'Ready' });
            return { state: 'ready' };
          },
          async *chat() {
            chatCall += 1;
            modelState = 'generating';
            onProgress({ phase: 'prompt', modelId: 'qwen3-1.7b', resolvedDevice: mode.resolvedDevice, progress: null, indeterminate: true, message: 'Prompt' });
            await new Promise((r) => { releaseChat = r; });
            modelState = 'ready';
            yield {
              delta: chatCall === 1 ? 'Grounded.' : JSON.stringify({ lessonTitle: 'T', slides: [{ title: 'S', viewPrompt: '', prompt: 'P' }] }),
              done: true,
            };
          },
          abort() { releaseChat?.(); },
          async unload() { modelState = 'idle'; },
          async unloadForContextLoss() { modelState = 'idle'; },
          async clearCache() { return { ok: true }; },
          getStatus: () => ({
            state: modelState,
            modelId: modelState === 'idle' ? null : 'qwen3-1.7b',
            resolvedDevice: mode.resolvedDevice,
            gpuOffloadedLayers: mode.gpuOffloadedLayers,
            gpuTotalLayers: mode.gpuTotalLayers,
            loadMs: 12,
            lastError: null,
          }),
        }),
      }),
    });

    panel.open();
    assert.equal(hasSelect(dom.doc.getElementById('assistant-settings')), false, 'settings must not include an execution-mode <select>');
    assert.equal(dom.doc.getElementById('assistant-device-select'), null);
    assert.match(dom.doc.getElementById('assistant-model-status').textContent, /uses WebGPU when supported, otherwise CPU/);

    dom.doc.getElementById('assistant-load-mirror').click();
    await flush();
    assert.match(dom.doc.getElementById('assistant-model-status').textContent, mode.expectedReady);

    dom.doc.getElementById('assistant-prompt').value = 'Explain this view';
    dom.doc.getElementById('assistant-run-view').click();
    await flush();
    assert.match(dom.doc.getElementById('assistant-progress-live').textContent, mode.expectedPrompt);
    assert.match(
      dom.doc.getElementById('assistant-model-status').textContent,
      mode.resolvedDevice === 'webgpu' ? /\(WebGPU\)/ : /^Generating locally with/,
    );
    releaseChat();
    await flush();

    dom.doc.getElementById('assistant-prompt').value = 'Overview';
    dom.doc.getElementById('assistant-create-draft').click();
    await flush();
    assert.match(dom.doc.getElementById('assistant-progress-live').textContent, mode.expectedPlan);
    releaseChat();
    await flush();
    releaseChat?.();
    await flush();
  }
});

test('assistant-panel displays OPFS cache status, dot indicator, and Clear cache disabled state without importing runtime.js', async () => {
  const dom = makeFakeDom(['assistant-trigger', 'assistant-drawer', 'assistant-drawer-close', 'assistant-drawer-body', 'assistant-settings-toggle', 'assistant-mode-pill']);
  const baseSnap = createAtlasExploreSnapshot(catalog);
  let runtimeLoads = 0;
  let cacheState = { supported: true, bytes: 1107411424, shardCount: 16, hasCache: true };

  const panel = createAssistantPanel({
    document: dom.doc,
    getSnapshot: () => baseSnap,
    getCatalog: () => catalog,
    canEditView: () => true,
    applyCommands: () => true,
    restoreSnapshot: () => true,
    inspectCache: async () => cacheState,
    loadRuntimeModule: async () => {
      runtimeLoads += 1;
      return {
        createBrowserLlmRuntime: () => ({
          async load() { return { state: 'ready' }; },
          async *chat() {},
          abort() {},
          async unload() {},
          async unloadForContextLoss() {},
          async clearCache() {
            cacheState = { supported: true, bytes: 0, shardCount: 0, hasCache: false };
            return { ok: true };
          },
          getStatus: () => ({ state: 'idle', modelId: null, resolvedDevice: 'cpu', loadMs: null, lastError: null }),
        }),
      };
    },
  });

  const settingsToggle = dom.doc.getElementById('assistant-settings-toggle');
  const cacheStatus = dom.doc.getElementById('assistant-cache-status');
  const clearCacheBtn = dom.doc.getElementById('assistant-clear-cache');

  panel.open();
  await flush();
  assert.equal(runtimeLoads, 0);
  assert.equal(cacheStatus.textContent, 'Cached on this device: 1.03 GB (16 shards).');
  assert.equal(settingsToggle.getAttribute('data-has-cache'), 'true');
  assert.equal(clearCacheBtn.disabled, false);

  settingsToggle.click();
  await flush();
  assert.equal(runtimeLoads, 0, 'opening Settings must not import runtime.js');
  assert.equal(dom.doc.getElementById('assistant-settings').hidden, false);

  clearCacheBtn.click();
  await flush();
  assert.equal(runtimeLoads, 1);
  assert.equal(cacheStatus.textContent, 'Model cache cleared.');
  assert.equal(settingsToggle.getAttribute('data-has-cache'), null);
  assert.equal(clearCacheBtn.disabled, true);

  // Empty cache refresh on reopen reports empty state and keeps Clear cache disabled
  panel.close();
  panel.open();
  await flush();
  assert.equal(cacheStatus.textContent, 'No model cached on this device.');
  assert.equal(settingsToggle.getAttribute('data-has-cache'), null);
  assert.equal(clearCacheBtn.disabled, true);
});

test('failed or cancelled loads refresh OPFS cache immediately, and draft planning shows first-turn WebGPU hint', async () => {
  const dom = makeFakeDom(['assistant-trigger', 'assistant-drawer', 'assistant-drawer-close', 'assistant-drawer-body', 'assistant-settings-toggle', 'assistant-mode-pill']);
  const baseSnap = createAtlasExploreSnapshot(catalog);
  let cacheState = { supported: true, bytes: 0, shardCount: 0, hasCache: false };
  let loadMode = 'fail';
  let releaseDraft = null;
  let chatCall = 0;

  const panel = createAssistantPanel({
    document: dom.doc,
    getSnapshot: () => baseSnap,
    getCatalog: () => catalog,
    canEditView: () => true,
    applyCommands: () => true,
    restoreSnapshot: () => true,
    inspectCache: async () => cacheState,
    openDraftLesson: async () => ({ ok: true, checkpoint: { mode: 'atlas' }, source: '# Draft', title: 'Draft', activeLessonKey: 'custom:1', saved: true }),
    loadRuntimeModule: async () => ({
      createBrowserLlmRuntime: ({ onProgress }) => ({
        async load() {
          if (loadMode === 'fail') {
            cacheState = { supported: true, bytes: 500 * 1024 * 1024, shardCount: 4, hasCache: true };
            throw new Error('network failed mid-download');
          }
          if (loadMode === 'cancel') {
            cacheState = { supported: true, bytes: 600 * 1024 * 1024, shardCount: 5, hasCache: true };
            throw Object.assign(new Error('Aborted'), { name: 'AbortError' });
          }
          return { state: 'ready', resolvedDevice: 'webgpu' };
        },
        async *chat() {
          chatCall += 1;
          if (chatCall === 1) {
            onProgress({ phase: 'prompt', resolvedDevice: 'webgpu', firstGpuTurn: true, progress: 20, indeterminate: false, message: 'Reading prompt' });
            await new Promise((r) => { releaseDraft = r; });
            yield { delta: JSON.stringify({ lessonTitle: 'T', slides: [{ title: 'S', viewPrompt: '', prompt: 'P' }] }), done: true };
            return;
          }
          yield { delta: 'Prose.', done: true };
        },
        abort() {},
        async unload() {},
        async unloadForContextLoss() {},
        async clearCache() {
          cacheState = { supported: true, bytes: 0, shardCount: 0, hasCache: false };
          return { ok: true };
        },
        getStatus: () => ({ state: loadMode === 'ok' ? 'ready' : 'idle', modelId: loadMode === 'ok' ? 'qwen3-1.7b' : null, resolvedDevice: loadMode === 'ok' ? 'webgpu' : 'cpu', loadMs: null, lastError: null }),
      }),
    }),
  });

  const settingsToggle = dom.doc.getElementById('assistant-settings-toggle');
  const cacheStatus = dom.doc.getElementById('assistant-cache-status');
  const clearCacheBtn = dom.doc.getElementById('assistant-clear-cache');
  const progressText = dom.doc.getElementById('assistant-progress-text');

  panel.open();
  await flush();
  assert.equal(clearCacheBtn.disabled, true);

  // 1. Failed loadModel() leaving 500 MB cached immediately updates readout & enables Clear cache without reopening
  dom.doc.getElementById('assistant-load-mirror').click();
  await flush();
  assert.equal(cacheStatus.textContent, 'Cached on this device: 500 MB (4 shards).');
  assert.equal(settingsToggle.getAttribute('data-has-cache'), 'true');
  assert.equal(clearCacheBtn.disabled, false);

  // Reset cache to empty, then cancel during ensureReadyLlm() via submit() leaving 600 MB cached
  cacheState = { supported: true, bytes: 0, shardCount: 0, hasCache: false };
  clearCacheBtn.click();
  await flush();
  panel.close();
  panel.open();
  await flush();
  assert.equal(clearCacheBtn.disabled, true);

  loadMode = 'cancel';
  dom.doc.getElementById('assistant-prompt').value = 'Explain this view';
  dom.doc.getElementById('assistant-run-view').click();
  await flush();
  assert.equal(cacheStatus.textContent, 'Cached on this device: 600 MB (5 shards).');
  assert.equal(settingsToggle.getAttribute('data-has-cache'), 'true');
  assert.equal(clearCacheBtn.disabled, false);

  // 2. First-turn draft planning shows first-answer hint when runtime emits firstGpuTurn: true
  loadMode = 'ok';
  dom.doc.getElementById('assistant-prompt').value = 'Overview';
  dom.doc.getElementById('assistant-create-draft').click();
  await flush();
  assert.match(progressText.textContent, /\(first answer takes a moment\)/);
  releaseDraft();
  await flush();
});

test('createDraftLesson passes slideContext per slide and compiles planned caption into Markdown', async () => {
  const dom = makeFakeDom(['assistant-trigger', 'assistant-drawer', 'assistant-drawer-close', 'assistant-drawer-body', 'assistant-settings-toggle', 'assistant-mode-pill']);
  const baseSnap = createAtlasExploreSnapshot(catalog);
  const seenUserPrompts = [];
  let openedMarkdown = '';
  let chatCall = 0;

  const panel = createAssistantPanel({
    document: dom.doc,
    getSnapshot: () => baseSnap,
    getCatalog: () => catalog,
    canEditView: () => true,
    applyCommands: () => true,
    restoreSnapshot: () => true,
    openDraftLesson: async (markdown) => {
      openedMarkdown = markdown;
      return { ok: true, checkpoint: { mode: 'atlas' }, source: markdown, title: 'Early Visual Relay', activeLessonKey: 'custom:2', saved: true };
    },
    loadRuntimeModule: async () => ({
      createBrowserLlmRuntime: () => ({
        async load() { return { state: 'ready', resolvedDevice: 'cpu' }; },
        async *chat(msgs) {
          chatCall += 1;
          if (chatCall === 1) {
            yield {
              delta: JSON.stringify({
                lessonTitle: 'Early Visual Relay',
                slides: [
                  { title: 'Retinal Sorting', caption: 'Nasal fibers cross at the optic chiasm', viewPrompt: 'Show anterior pathway', prompt: 'Explain crossing at the chiasm.' },
                  { title: 'Cortical Arrival', caption: 'Geniculocalcarine relay reaches V1', viewPrompt: 'Show V1', prompt: 'Explain V1 organization.' },
                ],
              }),
              done: true,
            };
            return;
          }
          seenUserPrompts.push(msgs[1]?.content ?? '');
          yield { delta: 'Nasal retinal fibers cross before reaching LGN and V1.', done: true };
        },
        abort() {},
        async unload() {},
        async unloadForContextLoss() {},
        async clearCache() { return { ok: true }; },
        getStatus: () => ({ state: 'ready', modelId: 'qwen3-1.7b', resolvedDevice: 'cpu', loadMs: 5, lastError: null }),
      }),
    }),
  });

  panel.open();
  dom.doc.getElementById('assistant-prompt').value = 'Visual relay lesson';
  dom.doc.getElementById('assistant-create-draft').click();
  await flush();

  assert.equal(seenUserPrompts.length, 2);
  assert.match(seenUserPrompts[0], /Lesson: Early Visual Relay — Slide 1 of 2: Retinal Sorting/);
  assert.match(seenUserPrompts[0], /Opening slide:/);
  assert.match(seenUserPrompts[1], /Lesson: Early Visual Relay — Slide 2 of 2: Cortical Arrival/);
  assert.match(seenUserPrompts[1], /Closing slide:/);
  assert.match(seenUserPrompts[1], /Previous slide: Retinal Sorting/);
  assert.match(openedMarkdown, /caption: "Nasal fibers cross at the optic chiasm"/);
  assert.match(openedMarkdown, /caption: "Geniculocalcarine relay reaches V1"/);
  assert.match(openedMarkdown, /glossary:\n  use:\n    - lgn\n    - v1/);

  // Unmatched viewPrompt replaces planned caption/title with neutral fallback and propagates Previous slide: Closest Atlas View
  chatCall = 0;
  const seenUnmatchedPrompts = [];
  const unmatchedPanel = createAssistantPanel({
    document: dom.doc,
    getSnapshot: () => baseSnap,
    getCatalog: () => catalog,
    canEditView: () => true,
    applyCommands: () => true,
    restoreSnapshot: () => true,
    openDraftLesson: async (markdown) => {
      openedMarkdown = markdown;
      return { ok: true, checkpoint: { mode: 'atlas' }, source: markdown, title: 'Interhemispheric Links', activeLessonKey: 'custom:3', saved: true };
    },
    loadRuntimeModule: async () => ({
      createBrowserLlmRuntime: () => ({
        async load() { return { state: 'ready', resolvedDevice: 'cpu' }; },
        async *chat(msgs) {
          chatCall += 1;
          if (chatCall === 1) {
            yield {
              delta: JSON.stringify({
                lessonTitle: 'Interhemispheric Links',
                slides: [
                  { title: 'Midline Bundle', caption: 'Corpus callosum connects both hemispheres', viewPrompt: 'Show corpus callosum', prompt: 'Explain midline connections.' },
                  { title: 'V1 Overview', caption: 'Primary visual cortex', viewPrompt: 'Show V1', prompt: 'Explain V1.' },
                ],
              }),
              done: true,
            };
            return;
          }
          seenUnmatchedPrompts.push(msgs[1]?.content ?? '');
          yield { delta: 'That midline bundle is outside the current catalog.', done: true };
        },
        abort() {},
        async unload() {},
        async unloadForContextLoss() {},
        async clearCache() { return { ok: true }; },
        getStatus: () => ({ state: 'ready', modelId: 'qwen3-1.7b', resolvedDevice: 'cpu', loadMs: 5, lastError: null }),
      }),
    }),
  });
  unmatchedPanel.open();
  dom.doc.getElementById('assistant-prompt').value = 'Midline lesson';
  dom.doc.getElementById('assistant-create-draft').click();
  await flush();
  assert.equal(seenUnmatchedPrompts.length, 2);
  assert.match(seenUnmatchedPrompts[1], /Previous slide: Closest Atlas View/);
  assert.equal(seenUnmatchedPrompts[1].includes('Midline Bundle'), false);
  assert.match(openedMarkdown, /title: "Closest Atlas View"/);
  assert.match(openedMarkdown, /## Closest Atlas View/);
  assert.match(openedMarkdown, /caption: "Closest available Atlas view"/);
  assert.equal(openedMarkdown.includes('Midline Bundle'), false);
  assert.equal(openedMarkdown.includes('caption: "Corpus callosum connects both hemispheres"'), false);

  // Partial OPFS cache renders honest "Partial cache" wording while keeping Clear cache enabled
  const partialCachePanel = createAssistantPanel({
    document: dom.doc,
    getSnapshot: () => baseSnap,
    getCatalog: () => catalog,
    canEditView: () => true,
    applyCommands: () => true,
    restoreSnapshot: () => true,
    inspectCache: async () => ({ supported: true, bytes: 500 * 1024 * 1024, shardCount: 4, hasCache: true, complete: false }),
    loadRuntimeModule: async () => { throw new Error('must not load runtime'); },
  });
  partialCachePanel.open();
  await flush();
  assert.equal(dom.doc.getElementById('assistant-cache-status').textContent, 'Partial cache on this device: 500 MB (4 shards).');
  assert.equal(dom.doc.getElementById('assistant-clear-cache').disabled, false);
});
