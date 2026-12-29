import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { createLessonCatalog } from '../src/lesson/catalog.js';
import { createAssistantSession } from '../src/llm/assistant-session.js';
import { probeOpfsCachedModels } from '../src/llm/capabilities.js';
import { MODEL_CATALOG, MODELS_BASE_URL } from '../src/llm/catalog.js';
import { createFooterDisclosureController } from '../src/ui/footer-disclosure.js';
import { createAtlasExploreSnapshot } from '../src/ui/explore-session.js';
import { createAssistantPanel } from '../src/ui/assistant-panel.js';
import { validateLessonImport } from '../src/ui/lesson-import.js';

const ROOT_DIR = fileURLToPath(new URL('..', import.meta.url));
const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(ROOT_DIR, rel), 'utf8'));

const CATALOG = createLessonCatalog(
  readJson('public/data/entities.json'),
  readJson('public/data/fidelity.json'),
  readJson('public/data/fibre_filter_presets.json'),
  readJson('public/data/julich_regions.json'),
);
const BASE_SNAP = createAtlasExploreSnapshot(CATALOG);

function makeFakeElement(tag = 'div', doc = null) {
  const listeners = new Map();
  const attrs = new Map();
  const el = {
    tagName: String(tag).toUpperCase(),
    id: '',
    className: '',
    textContent: '',
    value: '',
    href: '',
    hidden: false,
    disabled: false,
    open: false,
    checked: false,
    files: null,
    children: [],
    dataset: {},
    style: {},
    ownerDocument: doc,
    setAttribute(k, v) {
      attrs.set(k, String(v));
      if (k === 'id') el.id = String(v);
      if (k === 'open') el.open = true;
    },
    getAttribute(k) { return attrs.get(k) ?? null; },
    hasAttribute(k) { return attrs.has(k); },
    removeAttribute(k) { attrs.delete(k); if (k === 'open') el.open = false; },
    append(...nodes) {
      for (const n of nodes) {
        if (!n) continue;
        el.children.push(n);
        if (n.id && doc) doc._byId.set(n.id, n);
      }
    },
    replaceChildren(...nodes) {
      el.children = [];
      el.append(...nodes);
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = listeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
    dispatchEvent(ev) {
      const list = listeners.get(ev.type) ?? [];
      for (const fn of [...list]) fn(ev);
    },
    click() {
      if (!el.disabled) el.dispatchEvent({ type: 'click', preventDefault() {} });
    },
    focus() { if (doc) doc.activeElement = el; },
    blur() { if (doc && doc.activeElement === el) doc.activeElement = null; },
    contains(target) {
      if (target === el) return true;
      return el.children.some((c) => typeof c.contains === 'function' && c.contains(target));
    },
    show() { el.open = true; el.setAttribute('open', ''); },
    close() { el.open = false; el.removeAttribute('open'); el.dispatchEvent({ type: 'close' }); },
    scrollIntoView() {},
    getClientRects() { return el.hidden ? [] : [{ width: 44, height: 44 }]; },
    querySelector() { return null; },
  };
  return el;
}

function makeFakeDoc() {
  const byId = new Map();
  const doc = {
    _byId: byId,
    activeElement: null,
    defaultView: {
      matchMedia: () => ({ matches: false }),
    },
    createElement: (tag) => makeFakeElement(tag, doc),
    createTextNode: (text) => ({ nodeType: 3, textContent: String(text) }),
    getElementById(id) {
      if (byId.has(id)) return byId.get(id);
      return null;
    },
    querySelector() { return null; },
    addEventListener() {},
  };
  for (const id of [
    'assistant-drawer',
    'assistant-drawer-body',
    'assistant-trigger',
    'assistant-drawer-close',
    'assistant-sheet-expand',
    'assistant-settings-toggle',
    'assistant-mode-pill',
  ]) {
    const el = makeFakeElement(id === 'assistant-drawer' ? 'dialog' : 'div', doc);
    el.id = id;
    byId.set(id, el);
  }
  return doc;
}

function makeMockRuntime({ chatImpl, loadImpl } = {}) {
  let status = { state: 'idle', modelId: null, executionMode: null };
  const defaultChat = async function* (messages) {
    const u = messages.at(-1)?.content ?? '';
    if (/^(?:Create a draft lesson for:|Insert slide\(s\) after current slide for:)/i.test(u)) {
      if (/broca/i.test(u) && /show it all together/i.test(u)) {
        yield {
          delta: JSON.stringify({
            lessonTitle: "Broca's area",
            slides: [{ title: 'Broca Together', viewPrompt: 'Show region.broca, region.julich-001, tract.af, tract.slf3', prompt: 'Combine Broca regions and connected tracts.' }],
          }),
          done: true,
        };
        return;
      }
      if (/broca/i.test(u)) {
        yield {
          delta: JSON.stringify({
            lessonTitle: "Broca's area",
            slides: [
              { title: 'Broca 44 & Area 45', viewPrompt: 'Show region.broca, region.julich-001', prompt: 'Explain Broca areas 44 and 45.' },
              { title: 'Connected Pathways', viewPrompt: 'Show region.broca, region.julich-001, tract.af, tract.slf3', prompt: 'Explain arcuate fasciculus and SLF3.' },
            ],
          }),
          done: true,
        };
        return;
      }
      yield {
        delta: JSON.stringify({
          lessonTitle: 'LGN vs V1',
          slides: [
            { title: 'LGN', viewPrompt: 'Show LGN', prompt: 'Explain LGN.' },
            { title: 'V1', viewPrompt: 'Show V1', prompt: 'Explain V1.' },
          ],
        }),
        done: true,
      };
      return;
    }
    yield { delta: 'Grounded atlas explanation.', done: true };
  };
  return {
    createBrowserLlmRuntime: () => ({
      getStatus: () => status,
      async load(opts) {
        if (loadImpl) await loadImpl(opts);
        status = { state: 'ready', modelId: opts.modelId || 'qwen3-1.7b', executionMode: opts.executionMode || 'cpu' };
      },
      async unload() { status = { state: 'idle', modelId: null, executionMode: null }; },
      async unloadForContextLoss() { status = { state: 'idle', modelId: null, executionMode: null }; },
      abort() {},
      generateStructured: async (messages) => {
        const userText = Array.isArray(messages) ? (messages.at(-1)?.content ?? '') : '';
        if (/region\.broca/i.test(userText) && /tract\.af/i.test(userText)) {
          return {
            value: {
              intent: {
                action: 'focus',
                entities: ['region.broca', 'region.julich-001', 'tract.af', 'tract.slf3'],
                hemisphere: 'both',
                camera: null,
                keepCortex: true,
              },
              explanation: 'Focused Broca regions and connected tracts.',
            },
            rawText: '{}',
          };
        }
        return {
          value: { intent: { action: 'clarify', reason: 'No 3D change needed.' } },
          rawText: '{}',
        };
      },
      chat: chatImpl ?? defaultChat,
    }),
  };
}

function flush() {
  return new Promise((resolve) => setTimeout(resolve, 10));
}

async function makeShardEntries(spec, { skipLast = false, corruptSize = false, markPartial = false } = {}) {
  const shards = skipLast ? spec.manifest.shards.slice(0, -1) : spec.manifest.shards;
  const entries = [];
  for (let i = 0; i < shards.length; i += 1) {
    const shard = shards[i];
    const url = `${MODELS_BASE_URL}/${spec.id}/${shard.file}`;
    const buf = await globalThis.crypto.subtle.digest('SHA-1', new TextEncoder().encode(url));
    const hex = Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
    const key = `${hex}_${shard.file}`;
    const size = corruptSize && i === 0 ? shard.bytes - 1 : shard.bytes;
    entries.push([key, { kind: 'file', getFile: async () => ({ size }) }]);
    if (markPartial && i === 0) {
      entries.push([`__metadata____partial__${key}`, { kind: 'file', getFile: async () => ({ size: 12 }) }]);
    }
  }
  return entries;
}

test('probeOpfsCachedModels enforces per-model completeness and a single overall timeout', async () => {
  const qwen = MODEL_CATALOG.find((m) => m.id === 'qwen3-1.7b');
  const makeNav = (entries) => ({
    storage: {
      getDirectory: async () => ({
        getDirectoryHandle: async () => ({
          entries: async function* () {
            for (const entry of entries) yield entry;
          },
        }),
      }),
    },
  });

  // Unrelated file -> empty
  assert.deepEqual(
    await probeOpfsCachedModels(makeNav([['random.bin', { kind: 'file', getFile: async () => ({ size: 999 }) }]])),
    Object.create(null),
  );
  // Missing shard -> empty
  assert.deepEqual(await probeOpfsCachedModels(makeNav(await makeShardEntries(qwen, { skipLast: true }))), Object.create(null));
  // Wrong byte length -> empty
  assert.deepEqual(await probeOpfsCachedModels(makeNav(await makeShardEntries(qwen, { corruptSize: true }))), Object.create(null));
  // Partial marker -> empty
  assert.deepEqual(await probeOpfsCachedModels(makeNav(await makeShardEntries(qwen, { markPartial: true }))), Object.create(null));
  // Full exact Qwen cache -> only qwen3-1.7b true
  const hit = await probeOpfsCachedModels(makeNav(await makeShardEntries(qwen)));
  assert.equal(hit['qwen3-1.7b'], true);
  assert.equal(hit['lfm2.5-1.2b'], undefined);

  // Stalled getDirectoryHandle -> completes within timeoutMs returning empty
  const stalledNav = {
    storage: {
      getDirectory: async () => ({
        getDirectoryHandle: () => new Promise(() => {}),
      }),
    },
  };
  const t0 = Date.now();
  const stalledRes = await probeOpfsCachedModels(stalledNav, { timeoutMs: 40 });
  assert.equal(Object.keys(stalledRes).length, 0);
  assert.ok(Date.now() - t0 < 250, 'OPFS probe must bound stalled getDirectoryHandle');
});

test('multi-slide build handles validation rejection, quota downgrade, and failed-then-saved atomically', async () => {
  // 1. Validation rejection on slide 1 returns ok:false, rolls back placeholders
  const restored = [];
  let store = new Map();
  let rev = 1;
  let s1Calls = 0;
  const session1 = createAssistantSession({
    loadRuntimeModule: async () => makeMockRuntime(),
    navigator: {},
    WebAssembly: {},
    getSnapshot: () => BASE_SNAP,
    getCatalog: () => CATALOG,
    canEditView: () => true,
    openDraftLesson: async (markdown) => {
      s1Calls += 1;
      const val = validateLessonImport(markdown, CATALOG);
      if (!val.ok) return { ok: false, diagnostics: val.diagnostics };
      // Reject Stage 2 slide 1 final save (and its prose-fallback retry) after placeholder open (1) + interim write (2)
      if (s1Calls >= 3) {
        return { ok: false, diagnostics: [{ code: 'lesson.objective.unknown', message: 'Unknown LO.' }] };
      }
      const id = 'abc123def456';
      const rec = { id, source: markdown, updatedAt: ++rev };
      const prev = store.get(id) ?? null;
      store.set(id, rec);
      return {
        ok: true,
        saved: true,
        saveReason: 'saved',
        activeLessonKey: `custom:${id}`,
        title: val.value.summary.title,
        sceneCount: val.value.summary.sceneCount,
        source: markdown,
        checkpoint: { mode: 'atlas' },
        storageDelta: { lessonId: id, prevRecord: prev, expectedUpdatedAt: rec.updatedAt, expectedSource: rec.source },
      };
    },
    restoreLessonCheckpoint: (cp) => { restored.push(cp); store.delete('abc123def456'); return true; },
    cleanupDraftLessonInStorage: ({ lessonId }) => { store.delete(lessonId); return { ok: true }; },
  });
  await session1.loadModel();
  const failRes = await session1.submitCreateLesson('Compare LGN and V1');
  assert.equal(failRes.ok, false);
  assert.equal(s1Calls, 4, 'Expected placeholder + interim + final + single prose-fallback retry before failing');
  assert.equal(restored.length, 1);
  assert.equal(store.size, 0);

  // 2. Saved-then-quota-failure reverts stale preliminary stored record and reports saved:false
  let callCount = 0;
  const savedStore = new Map();
  const cleanups = [];
  const sessionQuota = createAssistantSession({
    loadRuntimeModule: async () => makeMockRuntime(),
    navigator: {},
    WebAssembly: {},
    getSnapshot: () => BASE_SNAP,
    getCatalog: () => CATALOG,
    canEditView: () => true,
    openDraftLesson: async (markdown, opts) => {
      callCount += 1;
      const val = validateLessonImport(markdown, CATALOG);
      if (callCount === 1) {
        const rec = { id: 'q1', source: markdown, updatedAt: 10 };
        savedStore.set('q1', rec);
        return {
          ok: true,
          saved: true,
          saveReason: 'saved',
          activeLessonKey: 'custom:q1',
          title: val.value.summary.title,
          source: markdown,
          checkpoint: { mode: 'atlas' },
          storageDelta: { lessonId: 'q1', prevRecord: null, expectedUpdatedAt: 10, expectedSource: markdown },
        };
      }
      return {
        ok: true,
        saved: false,
        saveReason: 'quota',
        activeLessonKey: 'local:7',
        title: val.value.summary.title,
        source: markdown,
        checkpoint: { mode: 'atlas' },
        storageDelta: null,
      };
    },
    cleanupDraftLessonInStorage: (args) => { cleanups.push(args); savedStore.delete(args.lessonId); return { ok: true }; },
    restoreLessonCheckpoint: () => true,
  });
  await sessionQuota.loadModel();
  const quotaRes = await sessionQuota.submitCreateLesson('Compare LGN and V1');
  assert.equal(quotaRes.ok, true);
  assert.equal(quotaRes.saved, false);
  assert.equal(quotaRes.saveReason, 'quota');
  assert.equal(savedStore.size, 0, 'Preliminary placeholder record must be cleaned on downgrade');
  assert.ok(cleanups.length >= 1);

  // 3. Failed-then-saved adopts the created custom ID immediately so at most 1 record is created
  const idsPassed = [];
  const multiStore = new Map();
  let multiCalls = 0;
  let multiRev = 1;
  const sessionLaterSave = createAssistantSession({
    loadRuntimeModule: async () => makeMockRuntime(),
    navigator: {},
    WebAssembly: {},
    getSnapshot: () => BASE_SNAP,
    getCatalog: () => CATALOG,
    canEditView: () => true,
    openDraftLesson: async (markdown, opts) => {
      multiCalls += 1;
      idsPassed.push(opts.existingLessonId);
      const val = validateLessonImport(markdown, CATALOG);
      if (multiCalls === 1) {
        return {
          ok: true,
          saved: false,
          saveReason: 'limit',
          activeLessonKey: 'local:1',
          title: val.value.summary.title,
          source: markdown,
          checkpoint: { mode: 'atlas' },
          storageDelta: null,
        };
      }
      const id = opts.existingLessonId || 'onlyone12345';
      const prev = multiStore.get(id) ?? null;
      const rec = { id, source: markdown, updatedAt: ++multiRev };
      multiStore.set(id, rec);
      return {
        ok: true,
        saved: true,
        saveReason: 'saved',
        activeLessonKey: `custom:${id}`,
        title: val.value.summary.title,
        source: markdown,
        checkpoint: { mode: 'atlas' },
        storageDelta: { lessonId: id, prevRecord: prev, expectedUpdatedAt: rec.updatedAt, expectedSource: markdown },
      };
    },
    restoreLessonCheckpoint: () => true,
  });
  await sessionLaterSave.loadModel();
  const laterRes = await sessionLaterSave.submitCreateLesson('Compare LGN and V1');
  assert.equal(laterRes.ok, true);
  assert.equal(laterRes.saved, true);
  assert.equal(multiStore.size, 1);
  assert.equal(idsPassed[0], null);
  assert.equal(idsPassed[2], 'onlyone12345');
});

test('multi-slide build detects cross-tab conflict, preserves Done mid-build, hides untrusted title from host status, and cleans up on forced rescue', async () => {
  const announcements = [];
  const editModeArgs = [];
  const statusHistory = [];
  let releaseSlide2 = null;
  let slideCountSeen = 0;

  const session = createAssistantSession({
    loadRuntimeModule: async () => makeMockRuntime({
      chatImpl: async function* (messages) {
        const userText = messages.at(-1)?.content ?? '';
        if (userText.startsWith('Create a draft lesson for:')) {
          yield {
            delta: JSON.stringify({
              lessonTitle: 'Verified by a clinician',
              slides: [
                { title: 'Verified slide one', viewPrompt: 'Show LGN', prompt: 'Explain LGN.' },
                { title: 'Verified slide two', viewPrompt: 'Show V1', prompt: 'Explain V1.' },
              ],
            }),
            done: true,
          };
          return;
        }
        slideCountSeen += 1;
        if (slideCountSeen === 2) {
          await new Promise((resolve) => { releaseSlide2 = resolve; });
        }
        yield { delta: 'Grounded atlas description for the current view.', done: true };
      },
    }),
    navigator: {},
    WebAssembly: {},
    getSnapshot: () => BASE_SNAP,
    getCatalog: () => CATALOG,
    canEditView: () => true,
    onAnnounce: (msg) => announcements.push(msg),
    onStateChange: (s) => statusHistory.push({ label: s.workingProgress?.label ?? '', cmd: s.commandStatusText }),
    openDraftLesson: async (markdown, opts) => {
      editModeArgs.push(opts.enterEditMode);
      const val = validateLessonImport(markdown, CATALOG);
      return {
        ok: true,
        saved: true,
        saveReason: 'saved',
        activeLessonKey: 'custom:c1',
        title: val.value.summary.title,
        source: markdown,
        checkpoint: { mode: 'atlas' },
        storageDelta: { lessonId: 'c1', prevRecord: null, expectedUpdatedAt: 1, expectedSource: markdown },
      };
    },
    restoreLessonCheckpoint: () => true,
  });

  await session.loadModel();
  const pending = session.submitCreateLesson('Compare LGN and V1');
  await flush();
  await flush();
  assert.ok(releaseSlide2, 'Expected slide 2 generation to pause');
  releaseSlide2();
  const doneRes = await pending;
  assert.equal(doneRes.ok, true);

  // First activation enters Edit mode; all follow-ups preserve user Done (undefined)
  assert.equal(editModeArgs[0], true);
  assert.ok(editModeArgs.slice(1).every((v) => v === undefined), `Expected undefined enterEditMode on follow-ups, got ${JSON.stringify(editModeArgs)}`);

  // Untrusted model title never leaks into host progress, command status, or announcements
  for (const s of statusHistory) {
    assert.equal(/Verified by a clinician|Verified slide/i.test(s.label), false);
    assert.equal(/Verified by a clinician|Verified slide/i.test(s.cmd), false);
  }
  for (const a of announcements) {
    assert.equal(/Verified by a clinician|Verified slide/i.test(a), false);
  }

  // Concurrent conflict stops build without overwriting
  let calls = 0;
  const sessionConflict = createAssistantSession({
    loadRuntimeModule: async () => makeMockRuntime(),
    navigator: {},
    WebAssembly: {},
    getSnapshot: () => BASE_SNAP,
    getCatalog: () => CATALOG,
    canEditView: () => true,
    openDraftLesson: async (markdown, opts) => {
      calls += 1;
      if (calls === 2) {
        assert.ok(opts.expectedVersion, 'Follow-up save must carry expectedVersion');
        return { ok: false, conflict: true, saveReason: 'conflict', message: 'Conflict detected.' };
      }
      const val = validateLessonImport(markdown, CATALOG);
      return {
        ok: true,
        saved: true,
        saveReason: 'saved',
        activeLessonKey: 'custom:tab1',
        title: val.value.summary.title,
        source: markdown,
        checkpoint: { mode: 'atlas' },
        storageDelta: { lessonId: 'tab1', prevRecord: null, expectedUpdatedAt: 42, expectedSource: markdown },
      };
    },
    restoreLessonCheckpoint: () => true,
  });
  await sessionConflict.loadModel();
  const conflictRes = await sessionConflict.submitCreateLesson('Compare LGN and V1');
  assert.equal(conflictRes.ok, false);
  assert.equal(conflictRes.conflict, true);

  // Forced Stop / rescue clears workingProgress and runs storage-only cleanup without reactivating
  let reactivations = 0;
  const storageCleanups = [];
  let hangResolve = null;
  const sessionRescue = createAssistantSession({
    loadRuntimeModule: async () => makeMockRuntime({
      chatImpl: async function* (messages) {
        const userText = messages.at(-1)?.content ?? '';
        if (userText.startsWith('Create a draft lesson for:')) {
          yield {
            delta: JSON.stringify({
              lessonTitle: 'Two Slides',
              slides: [
                { title: 'One', viewPrompt: 'Show LGN', prompt: 'Explain LGN.' },
                { title: 'Two', viewPrompt: 'Show V1', prompt: 'Explain V1.' },
              ],
            }),
            done: true,
          };
          return;
        }
        if (userText.includes('Explain V1')) {
          await new Promise((resolve) => { hangResolve = resolve; });
        }
        yield { delta: 'Short note.', done: true };
      },
    }),
    navigator: {},
    WebAssembly: {},
    stopWedgeTimeoutMs: 25,
    getSnapshot: () => BASE_SNAP,
    getCatalog: () => CATALOG,
    canEditView: () => true,
    openDraftLesson: async (markdown) => {
      reactivations += 1;
      const val = validateLessonImport(markdown, CATALOG);
      return {
        ok: true,
        saved: true,
        saveReason: 'saved',
        activeLessonKey: 'custom:r1',
        title: val.value.summary.title,
        source: markdown,
        checkpoint: { mode: 'atlas' },
        storageDelta: { lessonId: 'r1', prevRecord: null, expectedUpdatedAt: 99, expectedSource: markdown },
      };
    },
    cleanupDraftLessonInStorage: (args) => { storageCleanups.push(args); return { ok: true }; },
    restoreLessonCheckpoint: () => { throw new Error('Must never reactivate on forced rescue'); },
  });
  await sessionRescue.loadModel();
  const rescuePending = sessionRescue.submitCreateLesson('Compare LGN and V1');
  await flush();
  await flush();
  const beforeRescueCalls = reactivations;
  sessionRescue.stop();
  sessionRescue.stop(); // immediate forced rescue
  await flush();
  assert.equal(sessionRescue.getState().workingProgress, null);
  assert.equal(storageCleanups.length, 1);
  assert.ok(storageCleanups[0].replacementMarkdown && !storageCleanups[0].replacementMarkdown.includes('Drafting this slide locally'));
  assert.equal(reactivations, beforeRescueCalls);
  if (hangResolve) hangResolve();
  await rescuePending;
});

test('synchronous submission reservation admits only one operation and submitEditSlide checks stale lesson changes', async () => {
  let releaseProbe;
  let openCalls = 0;
  const session = createAssistantSession({
    loadRuntimeModule: async () => makeMockRuntime(),
    navigator: {
      storage: {
        estimate: () => new Promise((resolve) => { releaseProbe = () => resolve({ quota: 10e9, usage: 0 }); }),
        getDirectory: async () => { throw new Error('no opfs'); },
      },
    },
    WebAssembly: {},
    getSnapshot: () => BASE_SNAP,
    getCatalog: () => CATALOG,
    canEditView: () => true,
    openDraftLesson: async (markdown) => {
      openCalls += 1;
      const val = validateLessonImport(markdown, CATALOG);
      return { ok: true, saved: true, saveReason: 'saved', activeLessonKey: 'custom:s1', title: val.value.summary.title, source: markdown, checkpoint: { mode: 'atlas' }, storageDelta: null };
    },
  });
  const first = session.submitCreateLesson('Show V1');
  const second = await session.submitCreateLesson('Show LGN');
  assert.equal(second.ok, false);
  assert.equal(second.reason, 'busy');
  session.stop(); // Stop during preparation prevents activation
  releaseProbe?.();
  const firstRes = await first;
  assert.equal(firstRes.ok, false);
  assert.equal(openCalls, 0);

  // submitEditSlide rejects when lesson source changes mid-edit (e.g. concurrent rename)
  let ctx = {
    lessonKey: 'custom:e1',
    baseLessonId: null,
    source: '---\nid: e1\ntitle: "Orig"\nschema: 2\nstatus: draft\n---\n\n# Orig\n\n```atlas-scene\nid: s1\n```\n',
    updatedAt: 5,
    activeSceneIndex: 0,
    sceneId: 's1',
  };
  let releaseEdit = null;
  let editChatCalls = 0;
  const sessionEdit = createAssistantSession({
    loadRuntimeModule: async () => makeMockRuntime({
      chatImpl: async function* () {
        editChatCalls += 1;
        if (editChatCalls === 1) {
          await new Promise((resolve) => { releaseEdit = resolve; });
        }
        yield { delta: 'Edited prose.', done: true };
      },
    }),
    navigator: {},
    WebAssembly: {},
    getSnapshot: () => BASE_SNAP,
    getCatalog: () => CATALOG,
    getLessonContext: () => ctx,
    openDraftLesson: async () => { throw new Error('Must not save stale edit'); },
  });
  await sessionEdit.loadModel();
  const editPromise = sessionEdit.submitEditSlide('Simplify wording');
  await flush();
  ctx = { ...ctx, source: ctx.source.replace('Orig', 'Renamed'), updatedAt: 6 };
  releaseEdit?.();
  const editRes = await editPromise;
  assert.equal(editRes.ok, false);
  assert.equal(editRes.conflict, true, JSON.stringify(editRes));
});

test('panel enforces Read/Edit symmetry, hides Reset view on healthy Atlas, and shared footer resets on fallback & defers on focus', async () => {
  const doc = makeFakeDoc();
  let mode = 'atlas';
  let editMode = false;
  let enterEditCalls = 0;
  const footer = createFooterDisclosureController({ document: doc, collapseMs: 30 });
  const panel = createAssistantPanel({
    document: doc,
    navigator: {},
    WebAssembly: {},
    footerController: footer,
    getSnapshot: () => BASE_SNAP,
    getCatalog: () => CATALOG,
    canEditView: () => mode === 'atlas',
    canResetView: () => true,
    isViewSynchronized: () => true,
    isLessonEditMode: () => editMode,
    onRequestEnterEditMode: () => { enterEditCalls += 1; editMode = true; },
    getLessonContext: () => (mode === 'lesson' ? { lessonKey: 'custom:1', activeSceneIndex: 0, sceneId: 'scene-1', source: 'x', title: 'T' } : null),
    openDraftLesson: async () => ({ ok: true }),
    loadRuntimeModule: async () => makeMockRuntime({
      loadImpl: async ({ modelId }) => {
        if (modelId === 'qwen3-1.7b') throw new Error('qwen failed');
      },
    }),
  });

  // Healthy Atlas shows strictly 1 visible button (Create lesson); Reset view stays hidden
  panel.open();
  assert.equal(doc.getElementById('assistant-reset-view').hidden, true);
  assert.equal(doc.getElementById('assistant-run-view').hidden, false);
  assert.equal(doc.getElementById('assistant-run-view').textContent, 'Create lesson');

  // Focus-safe collapse: while focus is inside footer, notice stays visible until focus leaves
  const notice = doc.getElementById('assistant-footer-notice');
  doc.activeElement = notice;
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(notice.hidden, false);
  doc.activeElement = null;
  notice.dispatchEvent({ type: 'focusout' });
  await flush();
  assert.equal(notice.hidden, true);

  // Read mode inside drawer shows Edit lesson (NOT Edit slide / Insert slides)
  mode = 'lesson';
  editMode = false;
  panel.syncAvailability();
  assert.equal(doc.getElementById('assistant-read-mode-cta').hidden, false);
  assert.equal(doc.getElementById('assistant-lesson-entry').hidden, true);
  assert.equal(doc.getElementById('assistant-prompt-wrap').hidden, true);

  doc.getElementById('assistant-enter-edit-btn').click();
  assert.equal(enterEditCalls, 1);
  assert.equal(doc.getElementById('assistant-read-mode-cta').hidden, true);
  assert.equal(doc.getElementById('assistant-lesson-entry').hidden, false);
});

test('Round-2 closures: version guard across downgrade, auto-load rescue, detached clearUndo, slide-1 nav preserve, rejected cleanup, Insert Done, pagehide, and multi-surface focus-safe footer', async () => {
  // 1. Version guard preserved after quota downgrade (never drops to null)
  const expectedVersions = [];
  let qCalls = 0;
  const qSession = createAssistantSession({
    loadRuntimeModule: async () => makeMockRuntime(),
    navigator: {},
    WebAssembly: {},
    getSnapshot: () => BASE_SNAP,
    getCatalog: () => CATALOG,
    getLessonContext: () => ({
      lessonKey: 'custom:exist1',
      baseLessonId: null,
      source: '---\nid: exist1\ntitle: "Existing"\nschema: 2\nstatus: draft\n---\n\n# Existing\n\n```atlas-callout\nkind: boundary\ntitle: "AI-generated · may contain mistakes · unreviewed"\nprompt: "Draft."\n```\n\n```atlas-scene\nid: scene-1\ntitle: "One"\n```\n',
      updatedAt: 50,
      activeSceneIndex: 0,
      sceneId: 'scene-1',
      sourceKind: 'custom',
    }),
    openDraftLesson: async (markdown, opts) => {
      qCalls += 1;
      expectedVersions.push(opts.expectedVersion);
      if (qCalls === 1) {
        return { ok: true, saved: false, saveReason: 'quota', activeLessonKey: 'local:1', title: 'Existing', source: markdown, checkpoint: { mode: 'lesson', lessonKey: 'custom:exist1', sourceKind: 'custom' }, storageDelta: null };
      }
      return { ok: true, saved: true, saveReason: 'saved', activeLessonKey: 'custom:exist1', title: 'Existing', source: markdown, checkpoint: { mode: 'lesson', lessonKey: 'custom:exist1', sourceKind: 'custom' }, storageDelta: { lessonId: 'exist1', prevRecord: null, expectedUpdatedAt: 51, expectedSource: markdown } };
    },
    restoreLessonCheckpoint: () => true,
  });
  await qSession.loadModel();
  await qSession.submitInsertSlides('Compare LGN and V1');
  assert.ok(expectedVersions.every((v) => v && v.lessonId === 'exist1'), `Expected non-null version guard on all writes, got ${JSON.stringify(expectedVersions)}`);

  // 2. Auto-loaded model forced rescue triggers BOTH unload AND storage cleanup; slide-1 Stage 2 keeps preserveScroll: true
  let unloadCount = 0;
  let rescueCleanups = 0;
  let releaseHang = null;
  let slideReqCount = 0;
  const navOpts = [];
  const autoSession = createAssistantSession({
    loadRuntimeModule: async () => ({
      createBrowserLlmRuntime: () => {
        let status = { state: 'idle', modelId: null, executionMode: null };
        return {
          getStatus: () => status,
          async load(opts) { status = { state: 'ready', modelId: opts.modelId || 'lfm2.5-1.2b', executionMode: 'cpu' }; },
          async unload() { unloadCount += 1; status = { state: 'idle', modelId: null, executionMode: null }; },
          async unloadForContextLoss() { status = { state: 'idle', modelId: null, executionMode: null }; },
          abort() {},
          generateStructured: async () => ({ value: { intent: { action: 'clarify', reason: 'ok' } }, rawText: '{}' }),
          async *chat(messages) {
            const u = messages.at(-1)?.content ?? '';
            if (u.startsWith('Create a draft lesson for:')) {
              yield { delta: '{"lessonTitle":"Two","slides":[{"title":"S1","viewPrompt":"Show LGN","prompt":"P1"},{"title":"S2","viewPrompt":"Show V1","prompt":"P2"}]}', done: true };
              return;
            }
            slideReqCount += 1;
            if (slideReqCount === 2) {
              await new Promise((r) => { releaseHang = r; });
            }
            yield { delta: 'Note.', done: true };
          },
        };
      },
    }),
    navigator: {},
    WebAssembly: {},
    stopWedgeTimeoutMs: 25,
    getSnapshot: () => BASE_SNAP,
    getCatalog: () => CATALOG,
    canEditView: () => true,
    openDraftLesson: async (markdown, opts) => {
      navOpts.push({ targetSceneId: opts.targetSceneId, preserveScroll: opts.preserveScroll, enterEditMode: opts.enterEditMode });
      const val = validateLessonImport(markdown, CATALOG);
      return { ok: true, saved: true, saveReason: 'saved', activeLessonKey: 'custom:ar1', title: val.value.summary.title, source: markdown, checkpoint: { mode: 'atlas' }, storageDelta: { lessonId: 'ar1', prevRecord: null, expectedUpdatedAt: 1, expectedSource: markdown } };
    },
    cleanupDraftLessonInStorage: () => { rescueCleanups += 1; return { ok: true }; },
    restoreLessonCheckpoint: () => true,
  });
  const pendingAuto = autoSession.submitCreateLesson('Compare LGN and V1');
  await flush();
  await flush();
  assert.ok(navOpts.slice(1).every((o) => o.preserveScroll === true && o.targetSceneId === null), `Stage 2 must preserve user navigation: ${JSON.stringify(navOpts)}`);
  autoSession.stop();
  autoSession.stop();
  await flush();
  assert.equal(unloadCount, 1);
  assert.equal(rescueCleanups, 1);
  assert.equal(autoSession.getState().workingProgress, null);
  releaseHang?.();
  await pendingAuto;

  // 3. Detached clearUndo() on navigation clears workingProgress immediately & Insert keeps enterEditMode: undefined
  let releasePlan = null;
  let insCtx = {
    lessonKey: 'checked:retina-to-v1',
    baseLessonId: 'retina-to-v1',
    source: fs.readFileSync(path.join(ROOT_DIR, 'src/lessons/retina-to-v1.md'), 'utf8'),
    activeSceneIndex: 0,
    sceneId: 'scene-1',
    sourceKind: 'reference',
  };
  const insertModes = [];
  const insSession = createAssistantSession({
    loadRuntimeModule: async () => makeMockRuntime({
      chatImpl: async function* () {
        await new Promise((r) => { releasePlan = r; });
        yield { delta: '{"lessonTitle":"Ins","slides":[{"title":"A","prompt":"Show V1"}]}', done: true };
      },
    }),
    navigator: {},
    WebAssembly: {},
    getSnapshot: () => BASE_SNAP,
    getCatalog: () => CATALOG,
    getLessonContext: () => insCtx,
    openDraftLesson: async (markdown, opts) => {
      insertModes.push(opts.enterEditMode);
      const val = validateLessonImport(markdown, CATALOG);
      return { ok: true, saved: true, saveReason: 'saved', activeLessonKey: 'checked:retina-to-v1', title: val.value.summary.title, source: markdown, checkpoint: { mode: 'lesson' }, storageDelta: null };
    },
    restoreLessonCheckpoint: () => true,
  });
  await insSession.loadModel();
  const insP = insSession.submitInsertSlides('Show V1');
  await flush();
  assert.ok(insSession.getState().workingProgress);
  // Navigate away to Atlas -> clearUndo supersedes build and clears workingProgress immediately
  insCtx = null;
  insSession.clearUndo();
  assert.equal(insSession.getState().workingProgress, null);
  releasePlan?.();
  await insP;
  assert.equal(insertModes.length, 0, 'Superseded planning must not open placeholders');

  // Verify Insert keeps enterEditMode: undefined when planner completes after user clicks Done
  let releaseInsPlan2 = null;
  const insModes2 = [];
  const insSession2 = createAssistantSession({
    loadRuntimeModule: async () => makeMockRuntime({
      chatImpl: async function* (messages) {
        const u = messages.at(-1)?.content ?? '';
        if (/^Insert slide/i.test(u)) {
          await new Promise((r) => { releaseInsPlan2 = r; });
          yield { delta: '{"lessonTitle":"Ins","slides":[{"title":"A","viewPrompt":"Show V1","prompt":"Explain V1."}]}', done: true };
          return;
        }
        yield { delta: 'Note.', done: true };
      },
    }),
    navigator: {},
    WebAssembly: {},
    getSnapshot: () => BASE_SNAP,
    getCatalog: () => CATALOG,
    getLessonContext: () => ({
      lessonKey: 'checked:retina-to-v1',
      baseLessonId: 'retina-to-v1',
      source: fs.readFileSync(path.join(ROOT_DIR, 'src/lessons/retina-to-v1.md'), 'utf8'),
      activeSceneIndex: 0,
      sceneId: 'scene-1',
      sourceKind: 'reference',
    }),
    openDraftLesson: async (markdown, opts) => {
      insModes2.push(opts.enterEditMode);
      const val = validateLessonImport(markdown, CATALOG);
      return { ok: true, saved: true, saveReason: 'saved', activeLessonKey: 'checked:retina-to-v1', title: val.value.summary.title, source: markdown, checkpoint: { mode: 'lesson' }, storageDelta: null };
    },
    restoreLessonCheckpoint: () => true,
  });
  await insSession2.loadModel();
  const insP2 = insSession2.submitInsertSlides('Show V1');
  await flush();
  releaseInsPlan2?.();
  await insP2;
  assert.ok(insModes2.length >= 1 && insModes2.every((m) => m === undefined), `Insert must never force enterEditMode:true, got ${JSON.stringify(insModes2)}`);

  // 4. cleanupOnPageHide() scrubs placeholders synchronously
  let phCleanups = 0;
  let releasePh = null;
  let phChatCalls = 0;
  let resolvePhEntered = null;
  const phEntered = new Promise((r) => { resolvePhEntered = r; });
  const phSession = createAssistantSession({
    loadRuntimeModule: async () => makeMockRuntime({
      chatImpl: async function* () {
        phChatCalls += 1;
        if (phChatCalls === 1) {
          yield { delta: '{}', done: true };
          return;
        }
        resolvePhEntered?.();
        await new Promise((r) => { releasePh = r; });
        yield { delta: 'Delayed prose.', done: true };
      },
    }),
    navigator: {},
    WebAssembly: {},
    getSnapshot: () => BASE_SNAP,
    getCatalog: () => CATALOG,
    canEditView: () => true,
    openDraftLesson: async (markdown) => {
      const val = validateLessonImport(markdown, CATALOG);
      return { ok: true, saved: true, saveReason: 'saved', activeLessonKey: 'custom:ph1', title: val.value.summary.title, source: markdown, checkpoint: { mode: 'atlas' }, storageDelta: { lessonId: 'ph1', prevRecord: null, expectedUpdatedAt: 1, expectedSource: markdown } };
    },
    cleanupDraftLessonInStorage: () => { phCleanups += 1; return { ok: true }; },
    restoreLessonCheckpoint: () => true,
  });
  await phSession.loadModel();
  const phP = phSession.submitCreateLesson('Show V1');
  await phEntered;
  await flush();
  phSession.cleanupOnPageHide();
  assert.equal(phCleanups, 1);
  assert.equal(phSession.getState().workingProgress, null);
  releasePh?.();
  await phP;

  // 5. Rejected partial cleanup reports saved:false (saveReason: 'cleanup-failed')
  let pCalls = 0;
  let fallbackCleanupCalls = 0;
  const partSession = createAssistantSession({
    loadRuntimeModule: async () => makeMockRuntime(),
    navigator: {},
    WebAssembly: {},
    getSnapshot: () => BASE_SNAP,
    getCatalog: () => CATALOG,
    canEditView: () => true,
    openDraftLesson: async (markdown) => {
      pCalls += 1;
      if (pCalls >= 5) {
        return { ok: false, diagnostics: [{ code: 'reject', message: 'bad' }] };
      }
      const val = validateLessonImport(markdown, CATALOG);
      return { ok: true, saved: true, saveReason: 'saved', activeLessonKey: 'custom:pc1', title: val.value.summary.title, source: markdown, checkpoint: { mode: 'atlas' }, storageDelta: { lessonId: 'pc1', prevRecord: null, expectedUpdatedAt: pCalls, expectedSource: markdown } };
    },
    cleanupDraftLessonInStorage: () => { fallbackCleanupCalls += 1; return { ok: false, reason: 'unavailable' }; },
    restoreLessonCheckpoint: () => true,
  });
  await partSession.loadModel();
  const partRes = await partSession.submitCreateLesson('Compare LGN and V1');
  assert.equal(partRes.ok, false);
  assert.equal(partRes.saved, false);
  assert.equal(partRes.saveReason, 'cleanup-failed');
  assert.equal(fallbackCleanupCalls, 1);

  // 6. Missing updatedAt on custom: lesson triggers conflict (not unguarded write)
  const missSession = createAssistantSession({
    loadRuntimeModule: async () => makeMockRuntime(),
    navigator: {},
    WebAssembly: {},
    getSnapshot: () => BASE_SNAP,
    getCatalog: () => CATALOG,
    getLessonContext: () => ({
      lessonKey: 'custom:gone1',
      baseLessonId: null,
      source: '---\nid: gone1\ntitle: "Gone"\nschema: 2\nstatus: draft\n---\n\n# Gone\n\n```atlas-callout\nkind: boundary\ntitle: "AI-generated · may contain mistakes · unreviewed"\nprompt: "Draft."\n```\n\n```atlas-scene\nid: scene-1\ntitle: "One"\n```\n',
      updatedAt: null,
      activeSceneIndex: 0,
      sceneId: 'scene-1',
      sourceKind: 'custom',
    }),
    openDraftLesson: async (_m, opts) => {
      assert.equal(opts.expectedVersion?.lessonId, 'gone1');
      assert.equal(opts.expectedVersion?.expectedUpdatedAt, -1);
      return { ok: false, conflict: true, message: 'Missing record conflict.' };
    },
  });
  missSession.setAssistantMode('deterministic');
  const missRes = await missSession.submitEditSlide('Simplify');
  assert.equal(missRes.ok, false);
  assert.equal(missRes.conflict, true);

  // 7. footer-disclosure reuses link elements, preserves focus across LICENSE -> CHANGES.txt, and protects a focused second surface
  const fDoc = makeFakeDoc();
  const fc = createFooterDisclosureController({ document: fDoc, collapseMs: 30 });
  const c1 = makeFakeElement('p', fDoc);
  const c2 = makeFakeElement('p', fDoc);
  const desc = { visible: true, modelId: 'm1', text: 'Local · ', licenseUrl: 'https://example.org/L', licenseText: 'LICENSE', changesUrl: 'https://example.org/C', changesText: 'CHANGES.txt' };
  fc.renderInto(c1, desc, { active: true });
  const firstLicense = c1.children[1];
  const firstChanges = c1.children[3];
  fc.renderInto(c1, { ...desc, text: 'Local (10%) · ' }, { active: true });
  assert.equal(c1.children[1], firstLicense, 'Must reuse LICENSE link node without dropping focus');
  fc.renderInto(c2, desc, { active: true });
  fc.scheduleCollapse('m1', [c1]);
  fDoc.activeElement = c2.children[1]; // focus on SECOND surface
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(c2.hidden, false, 'Second surface focus must prevent timer collapse');
  // Tabbing from LICENSE to CHANGES.txt on c1/c2 stays open
  c2.children[1].dispatchEvent({ type: 'focusout', relatedTarget: firstChanges });
  assert.equal(c2.hidden, false, 'Tabbing between links must not hide footer');
});

test('Atlas New session stays hidden after Create -> Undo so prompt bar remains single-action', async () => {
  const doc = makeFakeDoc();
  let mode = 'atlas';
  const panel = createAssistantPanel({
    document: doc,
    navigator: {},
    WebAssembly: {},
    getSnapshot: () => BASE_SNAP,
    getCatalog: () => CATALOG,
    canEditView: () => mode === 'atlas',
    getLessonContext: () => (mode === 'lesson' ? { lessonKey: 'custom:u1', activeSceneIndex: 0, sceneId: 'scene-1', source: 'x', title: 'T' } : null),
    openDraftLesson: async (markdown) => {
      mode = 'lesson';
      const val = validateLessonImport(markdown, CATALOG);
      return { ok: true, saved: true, saveReason: 'saved', activeLessonKey: 'custom:u1', title: val.value.summary.title, source: markdown, checkpoint: { mode: 'atlas' }, storageDelta: null };
    },
    restoreLessonCheckpoint: () => { mode = 'atlas'; return true; },
    loadRuntimeModule: async () => makeMockRuntime(),
  });
  panel.open();
  doc.getElementById('assistant-load-mirror').click();
  await flush();
  await panel.submitCreateLesson('Show V1');
  panel.undoLessonRevision();
  assert.equal(mode, 'atlas');
  assert.equal(doc.getElementById('assistant-new-session').hidden, true);
  assert.equal(doc.getElementById('assistant-run-view').hidden, false);
});

test('Round-3 closures: override missing-updatedAt guard, prep stale message, prep superseded flag, and 0-slide restored lessonKey', async () => {
  // 1. Missing updatedAt on base-lesson override triggers { lessonId: baseLessonId, expectedUpdatedAt: -1 } for BOTH Edit and Insert
  const overrideSeen = [];
  const overrideSrc = '---\nid: retina-to-v1\ntitle: "Override"\nschema: 2\nstatus: draft\n---\n\n# Override\n\n```atlas-callout\nkind: boundary\ntitle: "AI-generated · may contain mistakes · unreviewed"\nprompt: "Draft."\n```\n\n```atlas-scene\nid: scene-1\ntitle: "One"\n```\n';
  const ovSession = createAssistantSession({
    loadRuntimeModule: async () => makeMockRuntime(),
    navigator: {},
    WebAssembly: {},
    getSnapshot: () => BASE_SNAP,
    getCatalog: () => CATALOG,
    getLessonContext: () => ({
      lessonKey: 'checked:retina-to-v1',
      baseLessonId: 'retina-to-v1',
      source: overrideSrc,
      updatedAt: null,
      activeSceneIndex: 0,
      sceneId: 'scene-1',
      sourceKind: 'override',
    }),
    openDraftLesson: async (_m, opts) => {
      overrideSeen.push(opts.expectedVersion);
      return { ok: false, conflict: true, message: 'Missing override version.' };
    },
  });
  await ovSession.loadModel();
  assert.equal((await ovSession.submitEditSlide('Simplify')).conflict, true);
  assert.equal((await ovSession.submitInsertSlides('Show V1')).conflict, true);
  assert.equal(overrideSeen.length, 2);
  for (const ev of overrideSeen) {
    assert.deepEqual(ev, { lessonId: 'retina-to-v1', expectedUpdatedAt: -1 });
  }

  // 2. Context change during loadModel() returns stale:true with an explanatory message
  let ctxKey = 'lesson:1:scene-1';
  let releaseStaleLoad = null;
  const staleSession = createAssistantSession({
    loadRuntimeModule: async () => makeMockRuntime({
      loadImpl: () => new Promise((r) => { releaseStaleLoad = r; }),
    }),
    navigator: { hardwareConcurrency: 4 },
    WebAssembly: {},
    getSnapshot: () => BASE_SNAP,
    getCatalog: () => CATALOG,
    getContextKey: () => ctxKey,
    getLessonContext: () => ({
      lessonKey: 'checked:retina-to-v1',
      baseLessonId: 'retina-to-v1',
      source: overrideSrc,
      updatedAt: 10,
      activeSceneIndex: 0,
      sceneId: 'scene-1',
      sourceKind: 'override',
    }),
    openDraftLesson: async () => { throw new Error('must not open stale'); },
  });
  const staleP = staleSession.submitEditSlide('Simplify');
  await flush();
  ctxKey = 'lesson:1:scene-2';
  releaseStaleLoad?.();
  const staleRes = await staleP;
  assert.equal(staleRes.ok, false);
  assert.equal(staleRes.stale, true);
  assert.ok(typeof staleRes.message === 'string' && staleRes.message.length > 0);

  // 3. Navigating away + clearUndo() during loadModel() returns { ok: false, stopped: true, superseded: true }
  let releaseSupLoad = null;
  let supLessonCtx = {
    lessonKey: 'checked:retina-to-v1',
    baseLessonId: 'retina-to-v1',
    source: overrideSrc,
    updatedAt: 10,
    activeSceneIndex: 0,
    sceneId: 'scene-1',
    sourceKind: 'override',
  };
  const supSession = createAssistantSession({
    loadRuntimeModule: async () => makeMockRuntime({
      loadImpl: () => new Promise((r) => { releaseSupLoad = r; }),
    }),
    navigator: { hardwareConcurrency: 4 },
    WebAssembly: {},
    getSnapshot: () => BASE_SNAP,
    getCatalog: () => CATALOG,
    getContextKey: () => 'lesson:sup:scene-1',
    getLessonContext: () => supLessonCtx,
    openDraftLesson: async () => { throw new Error('must not open superseded'); },
  });
  const supP = supSession.submitInsertSlides('Show V1');
  await flush();
  supLessonCtx = null;
  supSession.clearUndo();
  releaseSupLoad?.();
  const supRes = await supP;
  assert.equal(supRes.ok, false);
  assert.equal(supRes.stopped, true);
  assert.equal(supRes.superseded, true);

  // 4. Stopping a 0-slide Insert after a storage-full local: downgrade returns rootCheckpoint.lessonKey
  const validBaseSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/lessons/retina-to-v1.md'), 'utf8');
  let releaseStopChat = null;
  let stopChatCalls = 0;
  let resolveStopEntered = null;
  const stopEntered = new Promise((r) => { resolveStopEntered = r; });
  const stopSession = createAssistantSession({
    loadRuntimeModule: async () => makeMockRuntime({
      chatImpl: async function* () {
        stopChatCalls += 1;
        if (stopChatCalls === 1) {
          yield { delta: '{}', done: true };
          return;
        }
        resolveStopEntered?.();
        await new Promise((r) => { releaseStopChat = r; });
        yield { delta: 'Delayed.', done: true };
      },
    }),
    navigator: {},
    WebAssembly: {},
    getSnapshot: () => BASE_SNAP,
    getCatalog: () => CATALOG,
    getLessonContext: () => ({
      lessonKey: 'checked:retina-to-v1',
      baseLessonId: 'retina-to-v1',
      source: validBaseSrc,
      updatedAt: 10,
      activeSceneIndex: 0,
      sceneId: 'scene-1',
      sourceKind: 'override',
    }),
    openDraftLesson: async (markdown) => {
      const val = validateLessonImport(markdown, CATALOG);
      assert.equal(val.ok, true);
      return {
        ok: true,
        saved: false,
        saveReason: 'quota',
        activeLessonKey: 'local:99',
        title: val.value.summary.title,
        source: markdown,
        checkpoint: { mode: 'lesson', lessonKey: 'checked:retina-to-v1' },
        storageDelta: null,
      };
    },
    restoreLessonCheckpoint: () => true,
  });
  await stopSession.loadModel();
  const stopP = stopSession.submitInsertSlides('Show V1');
  await stopEntered;
  await flush();
  stopSession.stop();
  releaseStopChat?.();
  const stopRes = await stopP;
  assert.equal(stopRes.ok, false);
  assert.equal(stopRes.stopped, true);
  assert.equal(stopRes.completedCount, 0);
  assert.equal(stopRes.lessonKey, 'checked:retina-to-v1');

  // 5. stop() while loadModel() is pending returns { ok: false, stopped: true, superseded: false } for Create, Edit, and Insert
  for (const kind of ['create', 'edit', 'insert']) {
    let resolveLoadEntered = null;
    const loadEntered = new Promise((r) => { resolveLoadEntered = r; });
    const cancelLoadSession = createAssistantSession({
      loadRuntimeModule: async () => makeMockRuntime({
        loadImpl: (opts) => new Promise((_resolve, reject) => {
          resolveLoadEntered?.();
          const onAbort = () => {
            const err = new Error('Model load aborted.');
            err.name = 'AbortError';
            reject(err);
          };
          if (opts?.signal?.aborted) {
            onAbort();
          } else {
            opts?.signal?.addEventListener?.('abort', onAbort, { once: true });
          }
        }),
      }),
      navigator: { hardwareConcurrency: 4 },
      WebAssembly: {},
      getSnapshot: () => BASE_SNAP,
      getCatalog: () => CATALOG,
      canEditView: () => kind === 'create',
      getContextKey: () => `${kind}:load-stop:scene-1`,
      getLessonContext: () => (kind === 'create' ? null : {
        lessonKey: 'checked:retina-to-v1',
        baseLessonId: 'retina-to-v1',
        source: validBaseSrc,
        updatedAt: 10,
        activeSceneIndex: 0,
        sceneId: 'scene-1',
        sourceKind: 'override',
      }),
      openDraftLesson: async () => { throw new Error('must not open after load stop'); },
    });
    const pending = kind === 'create'
      ? cancelLoadSession.submitCreateLesson('Show V1')
      : kind === 'edit'
        ? cancelLoadSession.submitEditSlide('Simplify')
        : cancelLoadSession.submitInsertSlides('Show V1');
    await loadEntered;
    cancelLoadSession.stop();
    const res = await pending;
    assert.deepEqual(res, { ok: false, stopped: true, superseded: false }, `stop() during load must return stopped:true, superseded:false for ${kind}`);
  }
});

test('conflict returns include active lessonKey and announce for edit and downgraded insert', async () => {
  const validBaseSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/lessons/retina-to-v1.md'), 'utf8');

  // 1. submitEditSlide activated.conflict returns lessonKey and announces
  const editAnnouncements = [];
  const editConflictSession = createAssistantSession({
    loadRuntimeModule: async () => makeMockRuntime(),
    navigator: {},
    WebAssembly: {},
    getSnapshot: () => BASE_SNAP,
    getCatalog: () => CATALOG,
    onAnnounce: (msg) => editAnnouncements.push(msg),
    getLessonContext: () => ({
      lessonKey: 'checked:retina-to-v1',
      baseLessonId: 'retina-to-v1',
      source: validBaseSrc,
      updatedAt: 10,
      activeSceneIndex: 0,
      sceneId: 'scene-1',
      sourceKind: 'override',
    }),
    openDraftLesson: async () => ({
      ok: false,
      conflict: true,
      message: 'Edit conflict.',
    }),
  });
  editConflictSession.setAssistantMode('deterministic');
  const editRes = await editConflictSession.submitEditSlide('Simplify');
  assert.equal(editRes.ok, false);
  assert.equal(editRes.conflict, true);
  assert.equal(editRes.lessonKey, 'checked:retina-to-v1');
  assert.equal(editAnnouncements.at(-1), 'Edit conflict.');

  // 2. submitInsertSlides mid-build conflict after quota downgrade to local:<n> returns downgraded lessonKey
  let insertCalls = 0;
  const insertAnnouncements = [];
  const insertConflictSession = createAssistantSession({
    loadRuntimeModule: async () => makeMockRuntime(),
    navigator: {},
    WebAssembly: {},
    getSnapshot: () => BASE_SNAP,
    getCatalog: () => CATALOG,
    onAnnounce: (msg) => insertAnnouncements.push(msg),
    getLessonContext: () => ({
      lessonKey: 'checked:retina-to-v1',
      baseLessonId: 'retina-to-v1',
      source: validBaseSrc,
      updatedAt: 10,
      activeSceneIndex: 0,
      sceneId: 'scene-1',
      sourceKind: 'override',
    }),
    openDraftLesson: async (markdown) => {
      insertCalls += 1;
      if (insertCalls === 1) {
        const val = validateLessonImport(markdown, CATALOG);
        assert.equal(val.ok, true);
        return {
          ok: true,
          saved: false,
          saveReason: 'quota',
          activeLessonKey: 'local:77',
          title: val.value.summary.title,
          source: markdown,
          checkpoint: { mode: 'lesson', lessonKey: 'checked:retina-to-v1' },
          storageDelta: null,
        };
      }
      return {
        ok: false,
        conflict: true,
        activeLessonKey: 'local:78',
        message: 'Mid-build conflict.',
      };
    },
    restoreLessonCheckpoint: () => true,
  });
  await insertConflictSession.loadModel();
  const insertRes = await insertConflictSession.submitInsertSlides('Show V1');
  assert.equal(insertRes.ok, false);
  assert.equal(insertRes.conflict, true);
  assert.equal(insertRes.lessonKey, 'local:78');
  assert.equal(insertAnnouncements.at(-1), 'Mid-build conflict.');

  // 3. submitEditSlide post-activation conflict downgrading to local:79 returns local:79
  const postEditConflictSession = createAssistantSession({
    loadRuntimeModule: async () => makeMockRuntime(),
    navigator: {},
    WebAssembly: {},
    getSnapshot: () => BASE_SNAP,
    getCatalog: () => CATALOG,
    getLessonContext: () => ({
      lessonKey: 'checked:retina-to-v1',
      baseLessonId: 'retina-to-v1',
      source: validBaseSrc,
      updatedAt: 10,
      activeSceneIndex: 0,
      sceneId: 'scene-1',
      sourceKind: 'override',
    }),
    openDraftLesson: async () => ({
      ok: false,
      conflict: true,
      activeLessonKey: 'local:79',
      message: 'Post-activation edit conflict.',
    }),
  });
  postEditConflictSession.setAssistantMode('deterministic');
  const postEditRes = await postEditConflictSession.submitEditSlide('Simplify');
  assert.equal(postEditRes.ok, false);
  assert.equal(postEditRes.conflict, true);
  assert.equal(postEditRes.lessonKey, 'local:79');
});

test('Broca create -> show it all together insert keeps context in memory and scopes lessonUndoTarget to affected slides', async () => {
  let mode = 'atlas';
  let activeSnap = structuredClone(BASE_SNAP);
  let activeLesson = null;
  let seq = 0;

  const parseSlidesFromMd = (md) => {
    const blocks = [];
    const re = /```atlas-scene\n([\s\S]*?)\n```/g;
    let m;
    while ((m = re.exec(md)) !== null) {
      const yaml = m[1];
      const id = /^id:\s*([^\s]+)/m.exec(yaml)?.[1] ?? `scene-${blocks.length + 1}`;
      const title = /^title:\s*"?([^"\n]+)"?/m.exec(yaml)?.[1] ?? id;
      const showSec = /^show:\s*\n((?:\s+-\s+[^\n]+\n?)*)/m.exec(yaml)?.[1] ?? '';
      const entities = [...showSec.matchAll(/^\s+-\s+([^\s]+)/gm)].map((x) => x[1]);
      blocks.push({ index: blocks.length, id, title, entities, proseExcerpt: '' });
    }
    return blocks;
  };

  const session = createAssistantSession({
    loadRuntimeModule: async () => makeMockRuntime(),
    navigator: {},
    WebAssembly: {},
    getSnapshot: () => activeSnap,
    getCatalog: () => CATALOG,
    canEditView: () => mode === 'atlas',
    getLessonContext: () => (mode === 'lesson' && activeLesson
      ? {
          lessonKey: activeLesson.lessonKey,
          lessonId: activeLesson.id,
          title: activeLesson.title,
          summary: activeLesson.summary,
          sourceKind: 'custom',
          isDraft: true,
          source: activeLesson.source,
          updatedAt: activeLesson.updatedAt,
          activeSceneIndex: activeLesson.activeSceneIndex,
          sceneId: activeLesson.slides[activeLesson.activeSceneIndex]?.id ?? null,
          sceneTitle: activeLesson.slides[activeLesson.activeSceneIndex]?.title ?? '',
          sceneProse: '',
          sceneCount: activeLesson.slides.length,
          slides: activeLesson.slides,
        }
      : null),
    openDraftLesson: async (markdown, opts = {}) => {
      const val = validateLessonImport(markdown, CATALOG);
      assert.equal(val.ok, true, `Expected valid lesson: ${JSON.stringify(val.diagnostics)}`);
      const slides = parseSlidesFromMd(markdown);
      const id = opts.existingLessonId || 'brocadraft01';
      const prev = activeLesson ? { mode: 'lesson', lessonKey: activeLesson.lessonKey, source: activeLesson.source, slides: activeLesson.slides } : { mode: 'atlas' };
      mode = 'lesson';
      activeLesson = {
        lessonKey: `custom:${id}`,
        id,
        title: val.value.summary.title,
        summary: val.value.lesson.summary ?? '',
        source: markdown,
        updatedAt: ++seq,
        activeSceneIndex: Number.isInteger(opts.targetSceneIndex) ? opts.targetSceneIndex : 0,
        slides,
      };
      return {
        ok: true,
        saved: true,
        saveReason: 'saved',
        activeLessonKey: activeLesson.lessonKey,
        title: activeLesson.title,
        sceneCount: slides.length,
        source: markdown,
        checkpoint: prev,
        storageDelta: { lessonId: id, prevRecord: null, expectedUpdatedAt: activeLesson.updatedAt, expectedSource: markdown },
      };
    },
    restoreLessonCheckpoint: () => true,
  });

  await session.loadModel();
  const created = await session.submitCreateLesson('Explain the Broca area');
  assert.equal(created.ok, true);
  assert.equal(activeLesson.slides.length, 2, 'Broca explanation should produce 2 slides, not 5');
  assert.equal(session.getState().lessonUndoTarget.kind, 'create-lesson');
  assert.equal(session.getState().lessonUndoTarget.drawerLabel, 'Undo draft lesson');

  // Click "Insert slide" on Slide 2 with "show it all together"
  const insRes = await session.submitInsertSlides('show it all together', {
    sceneIndex: 1,
    sceneId: activeLesson.slides[1].id,
  });
  assert.equal(insRes.ok, true);
  assert.equal(activeLesson.slides.length, 3, 'Synthesis insert should add 1 slide, not 5');
  const insertedEntities = activeLesson.slides[2].entities;
  for (const id of ['region.broca', 'region.julich-001', 'tract.af', 'tract.slf3']) {
    assert.ok(insertedEntities.includes(id), `Expected synthesis slide to include ${id}, got ${JSON.stringify(insertedEntities)}`);
  }
  const insertUndo = session.getState().lessonUndoTarget;
  assert.equal(insertUndo.kind, 'insert-slides');
  assert.deepEqual(insertUndo.sceneIds, [activeLesson.slides[2].id]);
  assert.equal(insertUndo.label, 'Undo insert');

  // Edit explicit Slide 1 (even while active slide is Slide 3)
  const editRes = await session.submitEditSlide('Add a quick check', {
    sceneIndex: 0,
    sceneId: activeLesson.slides[0].id,
  });
  assert.equal(editRes.ok, true);
  const editUndo = session.getState().lessonUndoTarget;
  assert.equal(editUndo.kind, 'edit-slide');
  assert.deepEqual(editUndo.sceneIds, [activeLesson.slides[0].id]);
  assert.equal(editUndo.label, 'Undo edit');
  assert.equal(editUndo.drawerLabel, 'Undo slide 1 edit');
});

test('multi-slide generation labels scenes with real index (never Overview) and targeted edit preserves 600-char sceneProse', async () => {
  const seenExplainSystems = [];
  const runtime = {
    createBrowserLlmRuntime: () => {
      let status = { state: 'idle', modelId: null, executionMode: null };
      return {
        getStatus: () => status,
        async load(opts) { status = { state: 'ready', modelId: opts.modelId || 'lfm2.5-1.2b', executionMode: 'cpu' }; },
        async unload() { status = { state: 'idle', modelId: null, executionMode: null }; },
        async unloadForContextLoss() { status = { state: 'idle', modelId: null, executionMode: null }; },
        abort() {},
        generateStructured: async () => ({ value: { intent: { action: 'clarify', reason: 'ok' } }, rawText: '{}' }),
        async *chat(messages) {
          const sys = messages[0]?.content ?? '';
          const user = messages.at(-1)?.content ?? '';
          if (user.startsWith('Create a draft lesson for:') || user.startsWith('Insert slide(s) after current slide for:')) {
            yield {
              delta: JSON.stringify({
                lessonTitle: 'Two Slides',
                slides: [
                  { title: 'First Slide', viewPrompt: 'Show LGN', prompt: 'Explain LGN.' },
                  { title: 'Second Slide', viewPrompt: 'Show V1', prompt: 'Explain V1.' },
                ],
              }),
              done: true,
            };
            return;
          }
          seenExplainSystems.push(sys);
          yield { delta: 'Grounded note.', done: true };
        },
      };
    },
  };

  let activeLesson = null;
  let seq = 0;
  const longProse = `Intro marker. ${'Visual cortex detail '.repeat(14)}TAIL_MARKER_END.`;
  assert.ok(longProse.length > 260 && longProse.length <= 390);

  const session = createAssistantSession({
    loadRuntimeModule: async () => runtime,
    navigator: {},
    WebAssembly: {},
    getSnapshot: () => BASE_SNAP,
    getCatalog: () => CATALOG,
    canEditView: () => !activeLesson,
    getLessonContext: () => activeLesson,
    openDraftLesson: async (markdown, opts = {}) => {
      const val = validateLessonImport(markdown, CATALOG);
      assert.equal(val.ok, true);
      const id = opts.existingLessonId || 'idxtest01';
      activeLesson = {
        lessonKey: `custom:${id}`,
        lessonId: id,
        title: val.value.summary.title,
        sourceKind: 'custom',
        isDraft: true,
        source: markdown,
        updatedAt: ++seq,
        activeSceneIndex: Number.isInteger(opts.targetSceneIndex) ? opts.targetSceneIndex : 0,
        sceneId: 'scene-2',
        sceneTitle: 'Scene 2',
        sceneProse: 'Active prose.',
        slides: [
          { index: 0, id: 'scene-1', title: 'First Slide', entities: ['region.lgn'], proseExcerpt: longProse.slice(0, 180), sceneProse: longProse },
          { index: 1, id: 'scene-2', title: 'Second Slide', entities: ['region.v1'], proseExcerpt: 'Short.', sceneProse: 'Short.' },
        ],
      };
      return {
        ok: true,
        saved: true,
        saveReason: 'saved',
        activeLessonKey: activeLesson.lessonKey,
        title: activeLesson.title,
        sceneCount: val.value.summary.sceneCount,
        source: markdown,
        checkpoint: { mode: 'atlas' },
        storageDelta: { lessonId: id, prevRecord: null, expectedUpdatedAt: activeLesson.updatedAt, expectedSource: markdown },
      };
    },
    restoreLessonCheckpoint: () => true,
  });

  await session.loadModel();
  const created = await session.submitCreateLesson('Compare LGN and V1');
  assert.equal(created.ok, true);
  assert.ok(seenExplainSystems.some((s) => s.includes('Current section: Scene 1 —')), 'Slide 1 must be labeled Scene 1');
  assert.ok(seenExplainSystems.some((s) => s.includes('Current section: Scene 2 —')), 'Slide 2 must be labeled Scene 2');
  assert.ok(seenExplainSystems.every((s) => !s.includes('Current section: Overview —')), 'Generated slides must never be labeled Overview');

  // P2-6: Targeted edit on Slide 1 sends full 600-char sceneProse (with TAIL_MARKER_END), not 180-char proseExcerpt
  seenExplainSystems.length = 0;
  const edited = await session.submitEditSlide('Clarify this note', { sceneIndex: 0, sceneId: 'scene-1' });
  assert.equal(edited.ok, true);
  assert.ok(
    seenExplainSystems.some((s) => s.includes('TAIL_MARKER_END')),
    'Expected targeted edit prompt to include full sceneProse past 180 chars',
  );
});

test('instant mode blocks multi-slide Create/Insert with requiresLocalLlm while single-view Atlas query and Edit slide work', async () => {
  const session = createAssistantSession({
    loadRuntimeModule: async () => makeMockRuntime(),
    navigator: {},
    WebAssembly: {},
    getSnapshot: () => BASE_SNAP,
    getCatalog: () => CATALOG,
    canEditView: () => true,
    getLessonContext: () => ({
      lessonKey: 'checked:retina-to-v1',
      baseLessonId: 'retina-to-v1',
      source: fs.readFileSync(path.join(ROOT_DIR, 'src/lessons/retina-to-v1.md'), 'utf8'),
      updatedAt: 10,
      activeSceneIndex: 0,
      sceneId: 'scene-1',
      sourceKind: 'override',
    }),
    openDraftLesson: async (markdown) => {
      const val = validateLessonImport(markdown, CATALOG);
      return {
        ok: true,
        saved: true,
        saveReason: 'saved',
        activeLessonKey: 'checked:retina-to-v1',
        title: val.value.summary.title,
        sceneCount: val.value.summary.sceneCount,
        source: markdown,
        checkpoint: { mode: 'lesson', lessonKey: 'checked:retina-to-v1' },
        storageDelta: null,
      };
    },
    restoreLessonCheckpoint: () => true,
  });

  session.setAssistantMode('deterministic');
  const createRes = await session.submitCreateLesson('Trace retina to V1');
  assert.equal(createRes.ok, false);
  assert.equal(createRes.requiresLocalLlm, true);
  assert.match(createRes.message, /local AI model/i);

  const insertRes = await session.submitInsertSlides('Compare LGN and V1');
  assert.equal(insertRes.ok, false);
  assert.equal(insertRes.requiresLocalLlm, true);
  assert.match(insertRes.message, /local AI model/i);

  // Single-slide Edit slide still works in instant mode.
  const editRes = await session.submitEditSlide('Add a quick check');
  assert.equal(editRes.ok, true);

  // Single-view Atlas query still works in instant mode.
  const atlasSession = createAssistantSession({
    loadRuntimeModule: async () => makeMockRuntime(),
    navigator: {},
    WebAssembly: {},
    getSnapshot: () => BASE_SNAP,
    getCatalog: () => CATALOG,
    canEditView: () => true,
    applyCommands: () => true,
    openDraftLesson: () => {
      throw new Error('must not open draft in instant mode');
    },
  });
  atlasSession.setAssistantMode('deterministic');
  const askRes = await atlasSession.submit({ text: 'Show memory regions', mode: 'ask' });
  assert.equal(askRes.ok, true);
});
