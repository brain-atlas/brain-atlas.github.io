import assert from 'node:assert/strict';
import test from 'node:test';

import { composeDraftLesson } from '../src/llm/draft-lesson.js';
import { updateLessonTitleMarkdown } from '../src/ui/lesson-storage.js';
import { createWorkspaceController } from '../src/app/workspace-controller.js';
import { ATLAS_STORAGE_KEY, readAtlasState, writeAtlasState } from '../src/ui/atlas-storage.js';
import { SAVED_VIEWS_KEY } from '../src/ui/atlas-saved-views.js';
import { createAtlasExploreSnapshot } from '../src/ui/explore-session.js';
import { validateLessonImport } from '../src/ui/lesson-import.js';
import { createLessonSceneController } from '../src/ui/lesson-scene-controller.js';
import { CUSTOM_LESSONS_KEY, readStoredLessons, upsertStoredLesson, writeStoredLessons } from '../src/ui/lesson-storage.js';
import { loadProductionCatalog } from './helpers/catalog.js';

function saveGlobals(keys) {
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

function makeFakeElement(byId, id = '') {
  const el = {
    id,
    hidden: false,
    open: false,
    inert: false,
    disabled: false,
    textContent: '',
    title: '',
    dataset: {},
    style: {},
    scrollTop: 0,
    attrs: new Map(),
    children: [],
    parentNode: null,
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    get isConnected() {
      return this.parentNode !== null || Boolean(this._root);
    },
    getBoundingClientRect() {
      return { width: 960, height: 640, top: 0, left: 0 };
    },
    setAttribute(name, value) {
      this.attrs.set(name, String(value));
    },
    getAttribute(name) {
      return this.attrs.has(name) ? this.attrs.get(name) : null;
    },
    append(...nodes) {
      for (const child of nodes) {
        if (!child || typeof child !== 'object') continue;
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
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
    focus() {},
    scrollTo() {},
    close() {
      this.open = false;
    },
  };
  if (id) byId.set(id, el);
  return el;
}

function createMemoryStorage() {
  const data = new Map();
  return {
    data,
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, val) => { data.set(key, String(val)); },
    removeItem: (key) => { data.delete(key); },
  };
}

function createNoWebGlLibraryHarness(catalog, baseCandidate) {
  const storage = createMemoryStorage();
  const byId = new Map();
  const root = makeFakeElement(byId, 'root');
  root._root = true;

  for (const id of [
    'app',
    'page-scroll',
    'atlas-workspace',
    'atlas-mount',
    'atlas-project-links',
    'atlas-storage-controls',
    'atlas-storage-note',
    'atlas-heading',
    'atlas-icon-dock',
    'stage',
    'stage-fallback',
    'fallback-message',
    'scene-skip',
    'scene-count',
    'stage-heading',
    'stage-caption',
    'stage-legend',
    'visual-selector',
    'visual-surface',
    'atlas-surface',
    'viewer-console',
    'viewer-controls-fieldset',
    'viewer-controls-context',
    'viewer-policy-note',
    'fidelity-panel',
    'mode-atlas-btn',
    'mode-lesson-btn',
    'lesson-close-btn',
    'active-lesson-pill',
    'lesson-brand-title',
    'lesson-status',
    'lesson-actions-trigger',
    'lesson-stage-header',
    'lesson-drawer',
    'scene-unlock-trigger',
    'lesson-viewer-controls-trigger',
    'lessons-trigger',
    'announcer',
  ]) {
    root.append(makeFakeElement(byId, id));
  }
  const selectors = new Map();
  for (const sel of ['.stage-shell', '.site-footer', '.stage-hint']) {
    const el = makeFakeElement(byId);
    root.append(el);
    selectors.set(sel, el);
  }

  const lessonLibrary = baseCandidate
    ? [{ id: baseCandidate.lesson.id, candidate: baseCandidate }]
    : [];

  let presenterState = {
    lesson: null,
    presentation: null,
    navigation: null,
    activeCueId: null,
    activeStepId: null,
    lessonSourceKind: 'reference',
    domMatchesCurrent: false,
  };
  let savedViewsCleared = 0;
  let drawerRenders = 0;
  let assistantResets = 0;
  const historyState = { state: null, url: '/' };

  const restoreGlobals = saveGlobals([
    'document',
    'window',
    'location',
    'history',
    'innerWidth',
    'requestAnimationFrame',
    'URL',
  ]);

  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    writable: true,
    value: {
      getElementById: (id) => byId.get(id) ?? null,
      querySelector: (sel) => selectors.get(sel) ?? null,
      createElement: (tag) => {
        const el = makeFakeElement(byId);
        el.tagName = String(tag).toUpperCase();
        return el;
      },
      createTextNode: (text) => ({ textContent: String(text) }),
    },
  });
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    writable: true,
    value: { localStorage: storage },
  });
  Object.defineProperty(globalThis, 'location', {
    configurable: true,
    writable: true,
    value: { href: 'http://localhost/', search: '' },
  });
  Object.defineProperty(globalThis, 'history', {
    configurable: true,
    writable: true,
    value: {
      get state() { return historyState.state; },
      pushState(state, _title, url) {
        historyState.state = state;
        historyState.url = String(url ?? '/');
      },
      replaceState(state, _title, url) {
        historyState.state = state;
        historyState.url = String(url ?? '/');
      },
    },
  });
  Object.defineProperty(globalThis, 'innerWidth', {
    configurable: true,
    writable: true,
    value: 1280,
  });
  Object.defineProperty(globalThis, 'requestAnimationFrame', {
    configurable: true,
    writable: true,
    value: (cb) => {
      cb(0);
      return 0;
    },
  });

  const lessonRuntime = {
    validateLessonImport,
    updateLessonTitleMarkdown,
  };

  const wc = createWorkspaceController({
    dom: {
      app: byId.get('app'),
      pageScroll: byId.get('page-scroll'),
    },
    runtime: {
      getCatalog: () => catalog,
      getLessonLibrary: () => lessonLibrary,
      getLessonRuntime: () => lessonRuntime,
      ensureLessonRuntime: async () => lessonRuntime,
      updateLessonTitleMarkdown,
      getStorage: () => storage,
    },
    renderer: {
      getAdapter: () => null,
      isUnavailable: () => true,
      getFallbackMessage: () => 'No WebGL in test harness.',
      setAvailability() {},
      refreshAdapter() {},
    },
    ui: {
      getPanels: () => ({
        resetAnatomyInspector() {},
        renderExploreFidelity() {},
        closeFidelity() {},
        closeViewerControls() {},
      }),
      getDialogs: () => ({
        closeAll() {},
        renderLessonDrawer() { drawerRenders += 1; },
        openUnsavedExitDialog() {},
      }),
      getSavedViews: () => ({
        syncAvailability() {},
        clearAll() { savedViewsCleared += 1; },
      }),
      getAssistantPanel: () => ({
        syncAvailability() {},
        resetLessonContext() { assistantResets += 1; },
      }),
      getVisuals: () => ({
        selectedVisualId: 'atlas',
        setSelectedVisualId() {},
        show() {},
      }),
      getLightbox: () => ({ close() {} }),
      setTopbarStatus() {},
      setModelStatus() {},
      showLessonError() {},
    },
    presenter: {
      getState: () => presenterState,
      restoreState(next) { presenterState = { ...presenterState, ...next }; },
      setSourceKind(kind) { presenterState = { ...presenterState, lessonSourceKind: kind }; },
      setDomMatchesCurrent(flag) { presenterState = { ...presenterState, domMatchesCurrent: flag }; },
      clearController() {},
      activatePreparedLesson(candidate, { sourceKind }) {
        presenterState = {
          lesson: candidate.lesson,
          presentation: candidate.presentation,
          navigation: { activeIndex: 0 },
          activeCueId: null,
          activeStepId: null,
          lessonSourceKind: sourceKind,
          domMatchesCurrent: true,
        };
      },
      activeScene: (idx) => presenterState.presentation?.scenes?.[idx] ?? null,
      activeCueTarget: (scene) => (scene ? { snapshot: scene.snapshot } : null),
      activeSceneWithFidelity: (idx) => presenterState.presentation?.scenes?.[idx] ?? null,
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
    },
  });

  wc.prepareInitialAtlasWorkspace();

  return {
    wc,
    storage,
    byId,
    historyState,
    getSavedViewsCleared: () => savedViewsCleared,
    getDrawerRenders: () => drawerRenders,
    getAssistantResets: () => assistantResets,
    restore: restoreGlobals,
  };
}

function makeValidatedCandidate(catalog, title, snapshot) {
  const compiled = composeDraftLesson({
    slides: [
      {
        title: 'Visual Cortex',
        caption: 'Focused on V1.',
        prose: 'V1 sits on the calcarine sulcus.',
        snapshot,
      },
    ],
    catalog,
    title,
  });
  const res = validateLessonImport(compiled.markdown, catalog);
  assert.equal(res.ok, true, `expected valid compiled lesson: ${JSON.stringify(res.diagnostics)}`);
  return res.value;
}

test('workspace lesson library auto-saves custom lessons, reverts storage & paused lesson on Undo, renames, deletes, and respects Full Reset scope', async () => {
  const catalog = await loadProductionCatalog();
  const baseSnap = createAtlasExploreSnapshot(catalog);
  const customAtlasSnap = { ...baseSnap, cutaway: { position: 35 } };
  const baseCandidate = makeValidatedCandidate(catalog, 'Shipped Base Study', baseSnap);
  const baseId = baseCandidate.lesson.id;
  const customCandidate = makeValidatedCandidate(catalog, 'My Optic Study', customAtlasSnap);

  const harness = createNoWebGlLibraryHarness(catalog, baseCandidate);
  try {
    const { wc, storage } = harness;
    wc.setStoredAtlasState(customAtlasSnap, true);
    assert.equal(writeAtlasState(() => storage, customAtlasSnap, catalog), 'saved');
    storage.setItem(SAVED_VIEWS_KEY, JSON.stringify({ version: 1, views: [] }));

    // Open shipped base lesson, pause it by switching to Atlas, confirm Atlas Home preserved.
    wc.openBaseLesson(baseId);
    assert.equal(wc.workspace.mode, 'lesson');
    assert.equal(wc.workspace.lesson.key, `checked:${baseId}`);
    wc.switchToAtlas();
    assert.equal(wc.workspace.mode, 'atlas');
    assert.equal(wc.workspace.lesson.key, `checked:${baseId}`);
    assert.equal(wc.workspace.atlas.persistentSnapshot.cutaway.position, 35);
    assert.equal(readAtlasState(() => storage, catalog).snapshot.cutaway.position, 35);

    // Save a new AI draft lesson from Atlas while base lesson is paused in the topbar pill.
    const checkpointBeforeSave = wc.captureLessonCheckpoint();
    const savedCustom = wc.saveAndActivateDraftLesson(customCandidate, {
      baseLessonId: null,
      existingLessonId: null,
      aiGenerated: true,
    });
    assert.equal(savedCustom.ok, true);
    assert.equal(savedCustom.saved, true);
    assert.equal(wc.workspace.mode, 'lesson');
    assert.ok(savedCustom.key.startsWith('custom:'));
    const customId = savedCustom.key.slice('custom:'.length);

    const readOpts = { catalog, validateImport: validateLessonImport, checkedBaseIds: new Set([baseId]) };
    let stored = readStoredLessons(() => storage, readOpts);
    assert.equal(stored.records.length, 1);
    assert.equal(stored.records[0].id, customId);
    assert.equal(stored.records[0].kind, 'custom');

    // Undo restores BOTH storage AND the paused base lesson pill on Atlas!
    assert.equal(wc.restoreLessonCheckpoint({ ...checkpointBeforeSave, storageDelta: savedCustom.storageDelta }), true);
    assert.equal(wc.workspace.mode, 'atlas');
    assert.equal(wc.workspace.lesson.key, `checked:${baseId}`);
    assert.equal(harness.byId.get('active-lesson-pill').hidden, false);
    assert.equal(harness.byId.get('lesson-brand-title').textContent, 'Shipped Base Study');
    stored = readStoredLessons(() => storage, readOpts);
    assert.equal(stored.records.length, 0);

    // Save custom lesson again and rename it.
    const savedCustom2 = wc.saveAndActivateDraftLesson(customCandidate, { aiGenerated: true });
    assert.equal(savedCustom2.ok, true);
    const customId2 = savedCustom2.key.slice('custom:'.length);
    const renamed = wc.renameLesson(savedCustom2.key, 'Renamed Optic Study');
    assert.equal(renamed.ok, true);
    assert.equal(renamed.title, 'Renamed Optic Study');
    stored = readStoredLessons(() => storage, readOpts);
    assert.equal(stored.records.find((r) => r.id === customId2)?.title, 'Renamed Optic Study');
    assert.match(stored.records.find((r) => r.id === customId2)?.source ?? '', /title:\s*"Renamed Optic Study"/);

    // Switching from an AI draft to Atlas must announce deterministically (no draft title interpolation).
    wc.switchToAtlas();
    assert.equal(harness.byId.get('announcer').textContent, 'Switched to Atlas. Draft lesson remains ready to resume.');
    wc.openCustomLesson(customId2);

    // Close active lesson via [×] -> returns to base-case Atlas without wiping Atlas Home or saved lessons.
    assert.equal(wc.closeActiveLesson(), true);
    assert.equal(wc.workspace.mode, 'atlas');
    assert.equal(wc.workspace.lesson.candidate, null);
    assert.equal(harness.byId.get('active-lesson-pill').hidden, true);
    assert.equal(readAtlasState(() => storage, catalog).snapshot.cutaway.position, 35);
    assert.equal(readStoredLessons(() => storage, readOpts).records.length, 1);

    // Customize shipped base lesson as an override, then Reset to default.
    const overrideCandidate = makeValidatedCandidate(catalog, 'Edited Base Study', customAtlasSnap);
    const savedOverride = wc.saveAndActivateDraftLesson(overrideCandidate, {
      baseLessonId: baseId,
      aiGenerated: true,
    });
    assert.equal(savedOverride.ok, true);
    assert.equal(savedOverride.key, `checked:${baseId}`);
    assert.equal(wc.getEffectiveBaseCandidate(baseId).sourceKind, 'override');
    assert.equal(wc.resetBaseLessonOverride(baseId).ok, true);
    assert.equal(wc.getEffectiveBaseCandidate(baseId).sourceKind, 'reference');
    assert.equal(wc.workspace.lesson.candidate.lesson.title, 'Shipped Base Study');

    // Delete active custom lesson closes it back to base-case Atlas and removes it from storage.
    wc.openCustomLesson(customId2);
    assert.equal(wc.workspace.mode, 'lesson');
    assert.equal(wc.deleteCustomLesson(customId2).ok, true);
    assert.equal(wc.workspace.mode, 'atlas');
    assert.equal(wc.workspace.lesson.candidate, null);
    assert.equal(storage.getItem(CUSTOM_LESSONS_KEY), null);

    // Add both a custom lesson and a base override, then Full Reset (lessons only) keeps Atlas Home & Saved Views.
    wc.saveAndActivateDraftLesson(customCandidate, { aiGenerated: true });
    wc.saveAndActivateDraftLesson(overrideCandidate, { baseLessonId: baseId, aiGenerated: true });
    assert.equal(readStoredLessons(() => storage, readOpts).records.length, 2);
    assert.equal(wc.performFullReset({ includeAtlas: false }).ok, true);
    assert.equal(storage.getItem(CUSTOM_LESSONS_KEY), null);
    assert.equal(harness.getSavedViewsCleared(), 0);
    assert.equal(readAtlasState(() => storage, catalog).snapshot.cutaway.position, 35);
    assert.equal(storage.getItem(SAVED_VIEWS_KEY) !== null, true);

    // Full Reset with includeAtlas: true clears both lessons and saved views, and resets Atlas Home (even without WebGL).
    wc.saveAndActivateDraftLesson(customCandidate, { aiGenerated: true });
    assert.equal(wc.performFullReset({ includeAtlas: true }).ok, true);
    assert.equal(storage.getItem(CUSTOM_LESSONS_KEY), null);
    assert.equal(harness.getSavedViewsCleared(), 1);
    assert.equal(storage.getItem(ATLAS_STORAGE_KEY), null);
    assert.equal(wc.workspace.atlas.persistentSnapshot.cutaway.position, baseSnap.cutaway.position);
    assert.equal(harness.historyState.url.includes('lesson='), false);
  } finally {
    harness.restore();
  }
});

test('P0-1 / P1-1 / P2-1: cold-start Undo preserves existing library, per-record Undo preserves unrelated edits, and multi-tab writes merge', async () => {
  const catalog = await loadProductionCatalog();
  const baseSnap = createAtlasExploreSnapshot(catalog);
  const baseCandidate = makeValidatedCandidate(catalog, 'Shipped Base Study', baseSnap);
  const baseId = baseCandidate.lesson.id;
  const lessonA = makeValidatedCandidate(catalog, 'Existing Lesson A', baseSnap);
  const lessonB = makeValidatedCandidate(catalog, 'Existing Lesson B', baseSnap);
  const newDraft = makeValidatedCandidate(catalog, 'New Cold Draft', { ...baseSnap, cutaway: { position: 25 } });
  const storage = createMemoryStorage();
  const opts = { catalog, validateImport: validateLessonImport, checkedBaseIds: new Set([baseId]) };

  // Seed 2 existing saved lessons before Tab A boots with an unloaded runtime.
  let seeded = upsertStoredLesson([], {
    id: 'custom-aaaaaaaaaaaa', kind: 'custom', baseLessonId: null, title: 'Existing Lesson A', source: lessonA.source, aiGenerated: true, updatedAt: 1,
  }, opts).records;
  seeded = upsertStoredLesson(seeded, {
    id: 'custom-bbbbbbbbbbbb', kind: 'custom', baseLessonId: null, title: 'Existing Lesson B', source: lessonB.source, aiGenerated: true, updatedAt: 2,
  }, opts).records;
  assert.equal(writeStoredLessons(() => storage, seeded, opts), 'saved');

  // Create controller A starting with runtime = null (simulates plain Atlas cold start).
  let loadedRuntime = null;
  const harnessA = createNoWebGlLibraryHarness(catalog, baseCandidate);
  const byIdA = harnessA.byId;
  const wcCold = createWorkspaceController({
    dom: { app: byIdA.get('app'), pageScroll: byIdA.get('page-scroll') },
    runtime: {
      getCatalog: () => catalog,
      getLessonLibrary: () => [{ id: baseId, candidate: baseCandidate }],
      getLessonRuntime: () => loadedRuntime,
      ensureLessonRuntime: async () => {
        loadedRuntime = { validateLessonImport, updateLessonTitleMarkdown };
        return loadedRuntime;
      },
      updateLessonTitleMarkdown,
      getStorage: () => storage,
    },
    renderer: { getAdapter: () => null, isUnavailable: () => true, getFallbackMessage: () => '', setAvailability() {}, refreshAdapter() {} },
    ui: {
      getPanels: () => ({ resetAnatomyInspector() {}, renderExploreFidelity() {}, closeFidelity() {}, closeViewerControls() {} }),
      getDialogs: () => ({ closeAll() {}, renderLessonDrawer() {}, openUnsavedExitDialog() {} }),
      getSavedViews: () => ({ syncAvailability() {}, clearAll: () => ({ ok: true }) }),
      getAssistantPanel: () => ({ syncAvailability() {}, resetLessonContext() {} }),
      getVisuals: () => ({ selectedVisualId: 'atlas', setSelectedVisualId() {}, show() {} }),
      getLightbox: () => ({ close() {} }),
      setTopbarStatus() {},
      setModelStatus() {},
      showLessonError() {},
    },
    presenter: {
      getState: () => ({ lesson: null, presentation: null, navigation: null, activeCueId: null, activeStepId: null, lessonSourceKind: 'reference', domMatchesCurrent: false }),
      restoreState() {}, setSourceKind() {}, setDomMatchesCurrent() {}, clearController() {}, activatePreparedLesson() {},
      activeScene: () => null, activeCueTarget: () => null, activeSceneWithFidelity: () => null,
      renderLessonIdentity() {}, renderAtlasIdentity() {}, updateActivePresentation() {}, syncSceneTransport() {},
      renderCascadeBar() {}, clearTransientHighlights() {}, syncScrollDrivenCascade() {}, syncViewportAutoProseLabels() {},
      cancelSceneFocusSettlement() {}, cancelCueScrollSettlement() {}, cancelScrollFrame() {}, setSuppressLessonScroll() {},
    },
  });
  try {
    wcCold.prepareInitialAtlasWorkspace();
    // Simulate bootstrap loading runtime before checkpoint capture:
    await (loadedRuntime = { validateLessonImport, updateLessonTitleMarkdown });
    wcCold.ensureStoredLessonsLoaded({ forceRefresh: true });
    const cp = wcCold.captureLessonCheckpoint();
    const res = wcCold.saveAndActivateDraftLesson(newDraft, { aiGenerated: true });
    assert.equal(res.ok, true);
    assert.equal(res.saved, true);
    const cpWithDelta = { ...cp, storageDelta: res.storageDelta };

    // P1-1: Independently rename Lesson A and delete Lesson B before undoing newDraft!
    assert.equal(wcCold.renameLesson('custom:custom-aaaaaaaaaaaa', 'Lesson A Renamed').ok, true);
    assert.equal(wcCold.deleteCustomLesson('custom-bbbbbbbbbbbb').ok, true);

    // Undo newDraft -> ONLY newDraft is removed; A stays renamed and B stays deleted!
    assert.equal(wcCold.restoreLessonCheckpoint(cpWithDelta), true);
    const afterUndo = readStoredLessons(() => storage, opts);
    assert.equal(afterUndo.records.length, 1);
    assert.equal(afterUndo.records[0].id, 'custom-aaaaaaaaaaaa');
    assert.equal(afterUndo.records[0].title, 'Lesson A Renamed');

    // P2-1: Second independent controller adds Lesson C -> Tab A saves Lesson D -> BOTH survive!
    const harnessB = createNoWebGlLibraryHarness(catalog, baseCandidate);
    try {
      const wcB = createWorkspaceController({
        dom: { app: harnessB.byId.get('app'), pageScroll: harnessB.byId.get('page-scroll') },
        runtime: {
          getCatalog: () => catalog,
          getLessonLibrary: () => [{ id: baseId, candidate: baseCandidate }],
          getLessonRuntime: () => ({ validateLessonImport, updateLessonTitleMarkdown }),
          ensureLessonRuntime: async () => ({ validateLessonImport, updateLessonTitleMarkdown }),
          updateLessonTitleMarkdown,
          getStorage: () => storage,
        },
        renderer: { getAdapter: () => null, isUnavailable: () => true, getFallbackMessage: () => '', setAvailability() {}, refreshAdapter() {} },
        ui: {
          getPanels: () => ({ resetAnatomyInspector() {}, renderExploreFidelity() {}, closeFidelity() {}, closeViewerControls() {} }),
          getDialogs: () => ({ closeAll() {}, renderLessonDrawer() {}, openUnsavedExitDialog() {} }),
          getSavedViews: () => ({ syncAvailability() {}, clearAll: () => ({ ok: true }) }),
          getAssistantPanel: () => ({ syncAvailability() {}, resetLessonContext() {} }),
          getVisuals: () => ({ selectedVisualId: 'atlas', setSelectedVisualId() {}, show() {} }),
          getLightbox: () => ({ close() {} }),
          setTopbarStatus() {}, setModelStatus() {}, showLessonError() {},
        },
        presenter: {
          getState: () => ({ lesson: null, presentation: null, navigation: null, activeCueId: null, activeStepId: null, lessonSourceKind: 'reference', domMatchesCurrent: false }),
          restoreState() {}, setSourceKind() {}, setDomMatchesCurrent() {}, clearController() {}, activatePreparedLesson() {},
          activeScene: () => null, activeCueTarget: () => null, activeSceneWithFidelity: () => null,
          renderLessonIdentity() {}, renderAtlasIdentity() {}, updateActivePresentation() {}, syncSceneTransport() {},
          renderCascadeBar() {}, clearTransientHighlights() {}, syncScrollDrivenCascade() {}, syncViewportAutoProseLabels() {},
          cancelSceneFocusSettlement() {}, cancelCueScrollSettlement() {}, cancelScrollFrame() {}, setSuppressLessonScroll() {},
        },
      });
      wcB.prepareInitialAtlasWorkspace();
      assert.equal(wcB.saveAndActivateDraftLesson(makeValidatedCandidate(catalog, 'Tab B Lesson', baseSnap), { aiGenerated: true }).saved, true);
      assert.equal(wcCold.saveAndActivateDraftLesson(makeValidatedCandidate(catalog, 'Tab A Lesson', baseSnap), { aiGenerated: true }).saved, true);
      const merged = readStoredLessons(() => storage, opts);
      const titles = new Set(merged.records.map((r) => r.title));
      assert.ok(titles.has('Lesson A Renamed'));
      assert.ok(titles.has('Tab B Lesson'));
      assert.ok(titles.has('Tab A Lesson'));
    } finally {
      harnessB.restore();
    }
  } finally {
    harnessA.restore();
  }
});

test('P1-2 / P2-3 / P2-4 / P2-6 / paused-rename / Unlock 3D reversibility', async () => {
  const catalog = await loadProductionCatalog();
  const baseSnap = createAtlasExploreSnapshot(catalog);
  const baseCandidate = makeValidatedCandidate(catalog, 'Shipped Base Study', baseSnap);
  const baseId = baseCandidate.lesson.id;
  const altCandidate = makeValidatedCandidate(catalog, 'Edited Override', { ...baseSnap, cutaway: { position: 42 } });
  const opts = { catalog, validateImport: validateLessonImport, checkedBaseIds: new Set([baseId]) };

  const harness = createNoWebGlLibraryHarness(catalog, baseCandidate);
  try {
    const { wc, storage } = harness;
    // Save one custom + one base override.
    const cRes = wc.saveAndActivateDraftLesson(makeValidatedCandidate(catalog, 'Custom One', baseSnap), { aiGenerated: true });
    assert.equal(cRes.saved, true);
    const customId = cRes.key.slice('custom:'.length);
    const oRes = wc.saveAndActivateDraftLesson(altCandidate, { baseLessonId: baseId, aiGenerated: true });
    assert.equal(oRes.saved, true);

    // P1-2: Throwing setItem / removeItem returns { ok: false } and keeps records intact.
    const origSet = storage.setItem;
    const origRemove = storage.removeItem;
    storage.setItem = () => { throw new Error('SecurityError'); };
    storage.removeItem = () => { throw new Error('SecurityError'); };
    assert.equal(wc.deleteCustomLesson(customId).ok, false);
    assert.equal(wc.resetBaseLessonOverride(baseId).ok, false);
    assert.equal(wc.performFullReset({ includeAtlas: false }).ok, false);
    assert.equal(readStoredLessons(() => storage, opts).records.length, 2);

    // P2-4: Quota/storage failure revising a base lesson allocates opaque local:<n> key (NOT checked:<id>).
    const unsavedBase = wc.saveAndActivateDraftLesson(altCandidate, { baseLessonId: baseId, aiGenerated: true });
    assert.equal(unsavedBase.ok, true);
    assert.equal(unsavedBase.saved, false);
    assert.ok(unsavedBase.key.startsWith('local:'), `expected local:<n>, got ${unsavedBase.key}`);
    assert.equal(wc.workspace.lesson.sourceKind, 'local');
    storage.setItem = origSet;
    storage.removeItem = origRemove;

    // P2-6: Fresh external-image custom route returns image-consent recovery.
    const imgSource = baseCandidate.source.replace(
      'status: draft',
      'status: draft\nvisuals:\n  - id: ext-fig\n    type: image\n    src: https://example.org/fig.png\n    source: https://example.org/page\n    alt: Remote figure\n    caption: External diagram\n    credit: Example',
    );
    const imgValidated = validateLessonImport(imgSource, catalog);
    assert.equal(imgValidated.ok, true);
    const savedImg = wc.saveAndActivateDraftLesson(imgValidated.value, { aiGenerated: true });
    assert.equal(savedImg.saved, true);
    const imgId = savedImg.key.slice('custom:'.length);
    wc.closeActiveLesson({ force: true });
    harness.historyState.state = null;
    globalThis.location.search = `?lesson=${imgId}`;
    assert.deepEqual(wc.workspaceLocationIntent(), { mode: 'atlas', recovery: 'image-consent' });
    globalThis.location.search = '';

    // Paused rename keeps Atlas document.title intact while updating topbar pill.
    wc.openBaseLesson(baseId);
    wc.switchToAtlas();
    globalThis.document.title = 'Brain Atlas — Explore the human visual system';
    assert.equal(wc.renameLesson(`checked:${baseId}`, 'Paused Base Renamed').ok, true);
    assert.equal(globalThis.document.title, 'Brain Atlas — Explore the human visual system');
    assert.equal(harness.byId.get('lesson-brand-title').textContent, 'Paused Base Renamed');
  } finally {
    harness.restore();
  }
});

test('P2-3: transactional activation failure leaves localStorage bytes untouched', async () => {
  const catalog = await loadProductionCatalog();
  const baseSnap = createAtlasExploreSnapshot(catalog);
  const baseCandidate = makeValidatedCandidate(catalog, 'Shipped Base Study', baseSnap);
  const storage = createMemoryStorage();
  const byId = new Map();
  const root = makeFakeElement(byId, 'root');
  root._root = true;
  for (const id of [
    'app', 'page-scroll', 'atlas-workspace', 'atlas-mount', 'atlas-project-links', 'atlas-storage-controls', 'atlas-storage-note',
    'atlas-heading', 'atlas-icon-dock', 'stage', 'stage-fallback', 'fallback-message', 'scene-skip', 'scene-count', 'stage-heading',
    'stage-caption', 'stage-legend', 'visual-selector', 'visual-surface', 'atlas-surface', 'viewer-console', 'viewer-controls-fieldset',
    'viewer-controls-context', 'viewer-policy-note', 'fidelity-panel', 'mode-atlas-btn', 'mode-lesson-btn', 'lesson-close-btn',
    'active-lesson-pill', 'lesson-brand-title', 'lesson-status', 'lesson-actions-trigger', 'lesson-stage-header', 'lesson-drawer',
    'scene-unlock-trigger', 'lesson-viewer-controls-trigger', 'lessons-trigger', 'announcer',
  ]) {
    root.append(makeFakeElement(byId, id));
  }
  const selectors = new Map();
  for (const sel of ['.stage-shell', '.site-footer', '.stage-hint']) {
    const el = makeFakeElement(byId);
    root.append(el);
    selectors.set(sel, el);
  }
  const restore = saveGlobals(['document', 'window', 'location', 'history', 'innerWidth', 'requestAnimationFrame']);
  Object.defineProperty(globalThis, 'document', {
    configurable: true, writable: true,
    value: {
      getElementById: (id) => byId.get(id) ?? null,
      querySelector: (sel) => selectors.get(sel) ?? null,
      createElement: (tag) => Object.assign(makeFakeElement(byId), { tagName: tag.toUpperCase() }),
      createTextNode: (t) => ({ textContent: String(t) }),
    },
  });
  Object.defineProperty(globalThis, 'window', { configurable: true, writable: true, value: { localStorage: storage } });
  Object.defineProperty(globalThis, 'location', { configurable: true, writable: true, value: { href: 'http://localhost/', search: '' } });
  Object.defineProperty(globalThis, 'history', { configurable: true, writable: true, value: { state: null, pushState() {}, replaceState() {} } });
  Object.defineProperty(globalThis, 'innerWidth', { configurable: true, writable: true, value: 1280 });
  Object.defineProperty(globalThis, 'requestAnimationFrame', { configurable: true, writable: true, value: (cb) => { cb(0); return 0; } });

  const prevErr = console.error;
  console.error = () => {};
  try {
    const wc = createWorkspaceController({
      dom: { app: byId.get('app'), pageScroll: byId.get('page-scroll') },
      runtime: {
        getCatalog: () => catalog,
        getLessonLibrary: () => [{ id: baseCandidate.lesson.id, candidate: baseCandidate }],
        getLessonRuntime: () => ({ validateLessonImport, updateLessonTitleMarkdown }),
        ensureLessonRuntime: async () => ({ validateLessonImport, updateLessonTitleMarkdown }),
        updateLessonTitleMarkdown,
        getStorage: () => storage,
      },
      renderer: { getAdapter: () => null, isUnavailable: () => true, getFallbackMessage: () => '', setAvailability() {}, refreshAdapter() {} },
      ui: {
        getPanels: () => ({ resetAnatomyInspector() {}, renderExploreFidelity() {}, closeFidelity() {}, closeViewerControls() {} }),
        getDialogs: () => ({ closeAll() {}, renderLessonDrawer() {}, openUnsavedExitDialog() {} }),
        getSavedViews: () => ({ syncAvailability() {}, clearAll: () => ({ ok: true }) }),
        getAssistantPanel: () => ({ syncAvailability() {}, resetLessonContext() {} }),
        getVisuals: () => ({ selectedVisualId: 'atlas', setSelectedVisualId() {}, show() {} }),
        getLightbox: () => ({ close() {} }),
        setTopbarStatus() {}, setModelStatus() {}, showLessonError() {},
      },
      presenter: {
        getState: () => ({ lesson: null, presentation: null, navigation: null, activeCueId: null, activeStepId: null, lessonSourceKind: 'reference', domMatchesCurrent: false }),
        restoreState() {}, setSourceKind() {}, setDomMatchesCurrent() {}, clearController() {},
        activatePreparedLesson() { throw new Error('forced activation error'); },
        activeScene: () => null, activeCueTarget: () => null, activeSceneWithFidelity: () => null,
        renderLessonIdentity() {}, renderAtlasIdentity() {}, updateActivePresentation() {}, syncSceneTransport() {},
        renderCascadeBar() {}, clearTransientHighlights() {}, syncScrollDrivenCascade() {}, syncViewportAutoProseLabels() {},
        cancelSceneFocusSettlement() {}, cancelCueScrollSettlement() {}, cancelScrollFrame() {}, setSuppressLessonScroll() {},
      },
    });
    wc.prepareInitialAtlasWorkspace();
    const before = storage.getItem(CUSTOM_LESSONS_KEY);
    const res = wc.saveAndActivateDraftLesson(makeValidatedCandidate(catalog, 'Throws On Open', baseSnap), { aiGenerated: true });
    assert.equal(res.ok, false);
    assert.equal(storage.getItem(CUSTOM_LESSONS_KEY), before);
  } finally {
    console.error = prevErr;
    restore();
  }
});

test('Codex P1-1: Unlock 3D lock/reset forces authored snapshot reapply and isolates resume token', async () => {
  const catalog = await loadProductionCatalog();
  const authoredSnap = createAtlasExploreSnapshot(catalog);
  const scene = {
    id: 'scene-unlock',
    title: 'Unlock scene',
    snapshot: authoredSnap,
    fidelityIds: ['fidelity.julich-regions'],
    visualOverlays: { labels: [], markers: [], surfacePatches: [], streamlineHighlights: [] },
    cues: [],
  };
  const applied = [];
  const adapter = {
    resizeToStage() {},
    capture: () => ({ ...authoredSnap, cutaway: { position: 60 } }),
    captureRenderedCamera: () => ({ position: [999, 0, 0], target: [0, 0, 0] }),
    apply: (s) => { applied.push(s); },
    beginExploreCamera() {},
    setExploreCommandHandler() {},
    syncExplorePanel() {},
    endExplore() {},
    setVisualOverlays() {},
    setSelectionTiers() {},
  };
  const controller = createLessonSceneController({
    scenes: [scene],
    entryScene: null,
    initialIndex: 0,
    adapter,
    reducedMotion: true,
  });
  controller.setReady();
  assert.equal(applied.at(-1).cutaway.position, 0);

  const storage = createMemoryStorage();
  const byId = new Map();
  const root = makeFakeElement(byId, 'root');
  root._root = true;
  for (const id of [
    'app', 'page-scroll', 'atlas-workspace', 'atlas-mount', 'atlas-project-links', 'atlas-storage-controls', 'atlas-storage-note',
    'atlas-heading', 'atlas-icon-dock', 'stage', 'stage-fallback', 'fallback-message', 'scene-skip', 'scene-count', 'stage-heading',
    'stage-caption', 'stage-legend', 'visual-selector', 'visual-surface', 'atlas-surface', 'viewer-console', 'viewer-controls-fieldset',
    'viewer-controls-context', 'viewer-policy-note', 'fidelity-panel', 'mode-atlas-btn', 'mode-lesson-btn', 'lesson-close-btn',
    'active-lesson-pill', 'lesson-brand-title', 'lesson-status', 'lesson-actions-trigger', 'lesson-stage-header', 'lesson-drawer',
    'scene-unlock-trigger', 'lesson-viewer-controls-trigger', 'lessons-trigger', 'announcer',
  ]) {
    root.append(makeFakeElement(byId, id));
  }
  const selectors = new Map();
  for (const sel of ['.stage-shell', '.site-footer', '.stage-hint']) {
    const el = makeFakeElement(byId);
    root.append(el);
    selectors.set(sel, el);
  }
  const restore = saveGlobals(['document', 'window', 'location', 'history', 'innerWidth', 'requestAnimationFrame']);
  Object.defineProperty(globalThis, 'document', {
    configurable: true, writable: true,
    value: {
      getElementById: (id) => byId.get(id) ?? null,
      querySelector: (sel) => selectors.get(sel) ?? null,
      createElement: (tag) => Object.assign(makeFakeElement(byId), { tagName: tag.toUpperCase() }),
      createTextNode: (t) => ({ textContent: String(t) }),
    },
  });
  Object.defineProperty(globalThis, 'window', { configurable: true, writable: true, value: { localStorage: storage } });
  Object.defineProperty(globalThis, 'location', { configurable: true, writable: true, value: { href: 'http://localhost/', search: '' } });
  Object.defineProperty(globalThis, 'history', { configurable: true, writable: true, value: { state: null, pushState() {}, replaceState() {} } });
  Object.defineProperty(globalThis, 'innerWidth', { configurable: true, writable: true, value: 1280 });
  Object.defineProperty(globalThis, 'requestAnimationFrame', { configurable: true, writable: true, value: (cb) => { cb(0); return 0; } });

  try {
    const wc = createWorkspaceController({
      dom: { app: byId.get('app'), pageScroll: byId.get('page-scroll') },
      runtime: {
        getCatalog: () => catalog, getLessonLibrary: () => [], getLessonRuntime: () => null, ensureLessonRuntime: async () => null, getStorage: () => storage,
      },
      renderer: { getAdapter: () => adapter, isUnavailable: () => false, getFallbackMessage: () => '', setAvailability() {}, refreshAdapter() {} },
      ui: {
        getPanels: () => ({ resetAnatomyInspector() {}, renderExploreFidelity() {}, closeFidelity() {}, closeViewerControls() {} }),
        getDialogs: () => ({ closeAll() {}, renderLessonDrawer() {}, openUnsavedExitDialog() {} }),
        getSavedViews: () => ({ syncAvailability() {}, clearAll: () => ({ ok: true }) }),
        getAssistantPanel: () => ({ syncAvailability() {}, resetLessonContext() {} }),
        getVisuals: () => ({ selectedVisualId: 'atlas', setSelectedVisualId() {}, show() {} }),
        getLightbox: () => ({ close() {} }),
        setTopbarStatus() {}, setModelStatus() {}, showLessonError() {},
      },
      presenter: {
        getState: () => ({
          lesson: { id: 'unlock-test', title: 'Unlock Test', visuals: [] },
          presentation: { scenes: [scene], entryScene: null },
          navigation: { activeIndex: 0 },
          activeCueId: null, activeStepId: null, lessonSourceKind: 'reference',
        }),
        getController: () => controller,
        restoreState() {}, setSourceKind() {}, setDomMatchesCurrent() {}, clearController() {}, activatePreparedLesson() {},
        activeScene: () => scene, activeCueTarget: () => ({ snapshot: authoredSnap }), activeSceneWithFidelity: () => scene,
        renderLessonIdentity() {}, renderAtlasIdentity() {}, updateActivePresentation() {}, syncSceneTransport() {},
        renderCascadeBar() {}, clearTransientHighlights() {}, syncScrollDrivenCascade() {}, syncViewportAutoProseLabels() {},
        cancelSceneFocusSettlement() {}, cancelCueScrollSettlement() {}, cancelScrollFrame() {}, setSuppressLessonScroll() {},
      },
    });
    wc.workspace.mode = 'lesson';
    wc.workspace.phase = 'lesson';
    wc.workspace.lesson = { key: 'checked:unlock-test', sourceKind: 'reference', candidate: { lesson: { title: 'Unlock Test' } }, token: null };
    wc.setActiveLessonKey('checked:unlock-test');

    assert.equal(wc.toggleLessonSceneUnlock(), true);
    assert.equal(wc.applyExploreCommandBatch([{ type: 'cutaway.set', position: 60 }]), true);
    assert.equal(applied.at(-1).cutaway.position, 60);

    // Second toggle locks and MUST force authored cutaway 0 back onto the renderer!
    assert.equal(wc.toggleLessonSceneUnlock(), true);
    assert.equal(wc.isLessonSceneUnlocked(), false);
    assert.equal(applied.at(-1).cutaway.position, 0);

    // Switching to Atlas while unlocked captures the AUTHORED snapshot (cutaway 0), not temporary 60!
    assert.equal(wc.toggleLessonSceneUnlock(), true);
    wc.switchToAtlas();
    assert.equal(wc.workspace.lesson.token.snapshot.cutaway.position, 0);
  } finally {
    restore();
  }
});

test('Round-2 regressions: Undo conflict, deleted paused lesson, local revision images, downgrade intro badge, active-renderer Full Reset failure', async () => {
  const catalog = await loadProductionCatalog();
  const baseSnap = createAtlasExploreSnapshot(catalog);
  const baseCandidate = makeValidatedCandidate(catalog, 'Shipped Base Study', baseSnap);
  const baseId = baseCandidate.lesson.id;
  const lessonA = makeValidatedCandidate(catalog, 'Lesson A', baseSnap);
  const lessonB = makeValidatedCandidate(catalog, 'Lesson B', { ...baseSnap, cutaway: { position: 15 } });
  const opts = { catalog, validateImport: validateLessonImport, checkedBaseIds: new Set([baseId]) };

  const harness = createNoWebGlLibraryHarness(catalog, baseCandidate);
  try {
    const { wc, storage } = harness;

    // R1: AI edit -> rename same lesson -> Undo refuses to overwrite rename; AI edit -> delete -> Undo refuses to resurrect!
    const cp0 = wc.captureLessonCheckpoint();
    const savedA = wc.saveAndActivateDraftLesson(lessonA, { aiGenerated: true });
    const deltaA = { ...cp0, storageDelta: savedA.storageDelta };
    assert.equal(wc.renameLesson(savedA.key, 'Lesson A Newer Title').ok, true);
    const conflictRename = wc.restoreLessonCheckpoint(deltaA);
    assert.equal(conflictRename.ok, false);
    assert.equal(conflictRename.conflict, true);
    assert.equal(wc.workspace.mode, 'lesson');
    assert.equal(readStoredLessons(() => storage, opts).records[0].title, 'Lesson A Newer Title');

    const cp1 = wc.captureLessonCheckpoint();
    const savedB = wc.saveAndActivateDraftLesson(lessonB, { aiGenerated: true });
    const deltaB = { ...cp1, storageDelta: savedB.storageDelta };
    const idB = savedB.key.slice('custom:'.length);
    assert.equal(wc.deleteCustomLesson(idB).ok, true);
    const conflictDel = wc.restoreLessonCheckpoint(deltaB);
    assert.equal(conflictDel.ok, false);
    assert.equal(conflictDel.conflict, true);
    assert.equal(readStoredLessons(() => storage, opts).records.some((r) => r.id === idB), false);

    // R3: Pause Lesson A -> create draft B -> delete A -> Undo B -> NO phantom paused Lesson A!
    const idA = savedA.key.slice('custom:'.length);
    wc.openCustomLesson(idA);
    wc.switchToAtlas();
    const cpAtlasWithA = wc.captureLessonCheckpoint();
    const savedB2 = wc.saveAndActivateDraftLesson(lessonB, { aiGenerated: true });
    assert.equal(wc.deleteCustomLesson(idA).ok, true);
    const undoB2 = wc.restoreLessonCheckpoint({ ...cpAtlasWithA, storageDelta: savedB2.storageDelta });
    assert.equal(undoB2, true);
    assert.equal(wc.workspace.lesson.candidate, null);
    assert.equal(harness.byId.get('active-lesson-pill').hidden, true);
  } finally {
    harness.restore();
  }

  // R4 & R5: Revising active local:<n> keeps companion images; failed post-activation setItem calls refreshSourceMetadata('local').
  const storage2 = createMemoryStorage();
  const byId = new Map();
  const root = makeFakeElement(byId, 'root');
  root._root = true;
  for (const id of [
    'app', 'page-scroll', 'atlas-workspace', 'atlas-mount', 'atlas-project-links', 'atlas-storage-controls', 'atlas-storage-note',
    'atlas-heading', 'atlas-icon-dock', 'stage', 'stage-fallback', 'fallback-message', 'scene-skip', 'scene-count', 'stage-heading',
    'stage-caption', 'stage-legend', 'visual-selector', 'visual-surface', 'atlas-surface', 'viewer-console', 'viewer-controls-fieldset',
    'viewer-controls-context', 'viewer-policy-note', 'fidelity-panel', 'mode-atlas-btn', 'mode-lesson-btn', 'lesson-close-btn',
    'active-lesson-pill', 'lesson-brand-title', 'lesson-status', 'lesson-actions-trigger', 'lesson-stage-header', 'lesson-drawer',
    'scene-unlock-trigger', 'lesson-viewer-controls-trigger', 'lessons-trigger', 'announcer',
  ]) {
    root.append(makeFakeElement(byId, id));
  }
  const selectors = new Map();
  for (const sel of ['.stage-shell', '.site-footer', '.stage-hint']) {
    const el = makeFakeElement(byId);
    root.append(el);
    selectors.set(sel, el);
  }
  const origCreateObj = URL.createObjectURL;
  const origRevokeObj = URL.revokeObjectURL;
  let urlSeq = 0;
  const createdUrls = [];
  const revokedUrls = [];
  URL.createObjectURL = () => {
    const url = `blob:mock-local-${++urlSeq}`;
    createdUrls.push(url);
    return url;
  };
  URL.revokeObjectURL = (url) => {
    revokedUrls.push(url);
  };
  const restore2 = saveGlobals(['document', 'window', 'location', 'history', 'innerWidth', 'requestAnimationFrame']);
  Object.defineProperty(globalThis, 'document', {
    configurable: true, writable: true,
    value: {
      getElementById: (id) => byId.get(id) ?? null,
      querySelector: (sel) => selectors.get(sel) ?? null,
      createElement: (tag) => Object.assign(makeFakeElement(byId), { tagName: tag.toUpperCase() }),
      createTextNode: (t) => ({ textContent: String(t) }),
    },
  });
  Object.defineProperty(globalThis, 'window', { configurable: true, writable: true, value: { localStorage: storage2 } });
  Object.defineProperty(globalThis, 'location', { configurable: true, writable: true, value: { href: 'http://localhost/', search: '' } });
  Object.defineProperty(globalThis, 'history', { configurable: true, writable: true, value: { state: null, pushState() {}, replaceState() {} } });
  Object.defineProperty(globalThis, 'innerWidth', { configurable: true, writable: true, value: 1280 });
  Object.defineProperty(globalThis, 'requestAnimationFrame', { configurable: true, writable: true, value: (cb) => { cb(0); return 0; } });

  const refreshedKinds = [];
  let closeAllCount = 0;
  let presenterState2 = {
    lesson: null, presentation: null, navigation: null, activeCueId: null, activeStepId: null, lessonSourceKind: 'reference', domMatchesCurrent: false,
  };
  const liveAdapter = {
    resizeToStage() {},
    apply() {},
    beginExploreCamera() {},
    setExploreCommandHandler() {},
    syncExplorePanel() {},
    endExplore() {},
    capture: () => baseSnap,
    captureRenderedCamera: () => ({ position: [...baseSnap.camera.position], target: [...baseSnap.camera.target] }),
    setVisualOverlays() {},
    setSelectionTiers() {},
    clearOptionalRegionCache() {},
  };

  try {
    const wc2 = createWorkspaceController({
      dom: { app: byId.get('app'), pageScroll: byId.get('page-scroll') },
      runtime: {
        getCatalog: () => catalog,
        getLessonLibrary: () => [{ id: baseId, candidate: baseCandidate }],
        getLessonRuntime: () => ({ validateLessonImport, updateLessonTitleMarkdown }),
        ensureLessonRuntime: async () => ({ validateLessonImport, updateLessonTitleMarkdown }),
        updateLessonTitleMarkdown,
        getStorage: () => storage2,
      },
      renderer: { getAdapter: () => liveAdapter, isUnavailable: () => false, getFallbackMessage: () => '', setAvailability() {}, refreshAdapter() {} },
      ui: {
        getPanels: () => ({ resetAnatomyInspector() {}, renderExploreFidelity() {}, closeFidelity() {}, closeViewerControls() {} }),
        getDialogs: () => ({ closeAll() { closeAllCount += 1; }, renderLessonDrawer() {}, openUnsavedExitDialog() {} }),
        getSavedViews: () => ({ syncAvailability() {}, clearAll: () => ({ ok: true }) }),
        getAssistantPanel: () => ({ syncAvailability() {}, resetLessonContext() {} }),
        getVisuals: () => ({ selectedVisualId: 'atlas', setSelectedVisualId() {}, show() {} }),
        getLightbox: () => ({ close() {} }),
        setTopbarStatus() {}, setModelStatus() {}, showLessonError() {},
      },
      presenter: {
        getState: () => presenterState2,
        restoreState(n) { presenterState2 = { ...presenterState2, ...n }; },
        setSourceKind(k) { presenterState2 = { ...presenterState2, lessonSourceKind: k }; },
        refreshSourceMetadata(k) { refreshedKinds.push(k); },
        setDomMatchesCurrent(f) { presenterState2 = { ...presenterState2, domMatchesCurrent: f }; },
        clearController() {},
        activatePreparedLesson(c, { sourceKind }) {
          presenterState2 = {
            lesson: c.lesson, presentation: c.presentation, navigation: { activeIndex: 0 }, activeCueId: null, activeStepId: null, lessonSourceKind: sourceKind, domMatchesCurrent: true,
          };
        },
        activeScene: (i) => presenterState2.presentation?.scenes?.[i] ?? null,
        activeCueTarget: (s) => (s ? { snapshot: s.snapshot } : null),
        activeSceneWithFidelity: (i) => presenterState2.presentation?.scenes?.[i] ?? null,
        renderLessonIdentity() {}, renderAtlasIdentity() {}, updateActivePresentation() {}, syncSceneTransport() {},
        renderCascadeBar() {}, clearTransientHighlights() {}, syncScrollDrivenCascade() {}, syncViewportAutoProseLabels() {},
        cancelSceneFocusSettlement() {}, cancelCueScrollSettlement() {}, cancelScrollFrame() {}, setSuppressLessonScroll() {},
      },
    });
    wc2.prepareInitialAtlasWorkspace();
    wc2.activateInitialAtlasRenderer();

    // Force setItem to throw after read succeeds -> R5 downgrade calls refreshSourceMetadata('local')!
    storage2.setItem = () => { throw new Error('QuotaExceededError'); };
    const attached = new Map([['lessons/custom/diagram.png', new Blob(['png'], { type: 'image/png' })]]);
    const r5 = wc2.saveAndActivateDraftLesson(lessonA, { aiGenerated: true, attachedFiles: attached });
    assert.equal(r5.saved, false);
    assert.ok(r5.key.startsWith('local:'));
    assert.ok(refreshedKinds.includes('local'));
    assert.deepEqual(wc2.getActiveLocalAssetNames(), ['lessons/custom/diagram.png']);
    assert.deepEqual(createdUrls, ['blob:mock-local-1']);
    assert.equal(wc2.getLocalAssetUrls().get('lessons/custom/diagram.png'), 'blob:mock-local-1');
    assert.deepEqual(revokedUrls, []);

    // M8: pagehide revokes active object URL; pageshow recreates a fresh URL and refreshes assets once.
    wc2.revokeLocalAssetUrls();
    assert.deepEqual(revokedUrls, ['blob:mock-local-1']);
    assert.equal(wc2.getLocalAssetUrls().size, 0);
    let refreshCalls = 0;
    const refreshSpy = () => { refreshCalls += 1; };
    wc2.restoreLocalAssetsOnPageShow(refreshSpy);
    assert.equal(refreshCalls, 1);
    assert.deepEqual(createdUrls, ['blob:mock-local-1', 'blob:mock-local-2']);
    assert.equal(wc2.getLocalAssetUrls().get('lessons/custom/diagram.png'), 'blob:mock-local-2');
    // Repeated pageshow with live URLs is a no-op.
    wc2.restoreLocalAssetsOnPageShow(refreshSpy);
    assert.equal(refreshCalls, 1);
    assert.equal(createdUrls.length, 2);

    // R4: Revising that active local:<n> lesson retains companion images, stages a fresh URL, and revokes the superseded URL!
    const r4 = wc2.saveAndActivateDraftLesson(lessonB, { aiGenerated: true });
    assert.equal(r4.saved, false);
    assert.deepEqual(wc2.getActiveLocalAssetNames(), ['lessons/custom/diagram.png']);
    assert.deepEqual(createdUrls, ['blob:mock-local-1', 'blob:mock-local-2', 'blob:mock-local-3']);
    assert.deepEqual(revokedUrls, ['blob:mock-local-1', 'blob:mock-local-2']);
    assert.equal(wc2.getLocalAssetUrls().get('lessons/custom/diagram.png'), 'blob:mock-local-3');

    // Second pagehide/pageshow cycle recreates a fourth URL, then Full Reset revokes it cleanly.
    wc2.revokeLocalAssetUrls();
    assert.deepEqual(revokedUrls, ['blob:mock-local-1', 'blob:mock-local-2', 'blob:mock-local-3']);
    wc2.restoreLocalAssetsOnPageShow(refreshSpy);
    assert.equal(refreshCalls, 2);
    assert.deepEqual(createdUrls, ['blob:mock-local-1', 'blob:mock-local-2', 'blob:mock-local-3', 'blob:mock-local-4']);
    assert.equal(wc2.getLocalAssetUrls().get('lessons/custom/diagram.png'), 'blob:mock-local-4');

    // Codex P1-2: Active-renderer Full Reset with throwing Atlas writeAtlasState returns { ok: false, partial: true } and keeps dialogs open!
    closeAllCount = 0;
    const fr = wc2.performFullReset({ includeAtlas: true });
    assert.equal(fr.ok, false);
    assert.equal(fr.partial, true);
    assert.equal(closeAllCount, 0);
    assert.deepEqual(revokedUrls, createdUrls);
  } finally {
    URL.createObjectURL = origCreateObj;
    URL.revokeObjectURL = origRevokeObj;
    restore2();
  }
});
