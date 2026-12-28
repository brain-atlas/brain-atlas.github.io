import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import {
  DEFAULT_RENDERER_FALLBACK_MESSAGE,
  resolveAtlasFallbackMessage,
} from '../src/ui/workspace-session.js';
import { createWorkspaceController } from '../src/app/workspace-controller.js';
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
    dataset: {},
    style: {},
    scrollTop: 0,
    children: [],
    parentNode: null,
    get isConnected() {
      return this.parentNode !== null || Boolean(this._root);
    },
    getBoundingClientRect() {
      return { width: 800, height: 600, top: 0, left: 0 };
    },
    setAttribute() {},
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
    focus() {},
    scrollTo() {},
  };
  if (id) byId.set(id, el);
  return el;
}

const bootstrapSource = readFileSync(new URL('../src/bootstrap.js', import.meta.url), 'utf8');

test('the WebGL2 capability probe does not deliberately trigger context loss', () => {
  assert.match(bootstrapSource, /getContext\('webgl2'\)/);
  assert.equal(/WEBGL_lose_context|\.loseContext\(\)/.test(bootstrapSource), false);
});

test('resolveAtlasFallbackMessage preserves recorded reasons verbatim and avoids misattributing WebGL2', () => {
  assert.equal(resolveAtlasFallbackMessage('GPU driver crashed.'), 'GPU driver crashed.');
  assert.equal(resolveAtlasFallbackMessage('Shader compilation failed.'), 'Shader compilation failed.');

  for (const empty of [undefined, null, '', '   ', 42, {}]) {
    const resolved = resolveAtlasFallbackMessage(empty);
    assert.equal(resolved, DEFAULT_RENDERER_FALLBACK_MESSAGE);
    assert.equal(/webgl2/i.test(resolved), false);
  }
});

test('workspace controller showRendererFallback displays the recorded reason or neutral default without hardcoding WebGL2', () => {
  const byId = new Map();
  const makeEl = (id = '') => {
    const el = {
      id,
      hidden: false,
      disabled: false,
      textContent: '',
      dataset: {},
      setAttribute() {},
    };
    if (id) byId.set(id, el);
    return el;
  };
  for (const id of [
    'app',
    'page-scroll',
    'stage',
    'stage-fallback',
    'fallback-message',
    'scene-skip',
    'viewer-controls-fieldset',
    'viewer-console',
    'viewer-controls-context',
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
  ]) {
    makeEl(id);
  }
  const stageHint = makeEl();

  let recordedFallback = '';
  let unavailable = false;
  const restoreGlobals = saveGlobals(['document', 'window', 'innerWidth']);
  try {
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      writable: true,
      value: {
        getElementById: (id) => byId.get(id) ?? null,
        querySelector: (sel) => (sel === '.stage-hint' ? stageHint : null),
      },
    });
    const wc = createWorkspaceController({
      dom: {
        app: byId.get('app'),
        pageScroll: byId.get('page-scroll'),
      },
      runtime: {
        getCatalog: () => null,
        getLessonLibrary: () => [],
        getLessonRuntime: () => null,
        ensureLessonRuntime: async () => null,
      },
      renderer: {
        getAdapter: () => null,
        isUnavailable: () => unavailable,
        getFallbackMessage: () => recordedFallback,
        setAvailability: ({ unavailable: nextUnavailable, fallbackMessage } = {}) => {
          if (nextUnavailable !== undefined) unavailable = Boolean(nextUnavailable);
          if (fallbackMessage !== undefined) recordedFallback = String(fallbackMessage ?? '');
        },
        refreshAdapter() {},
      },
      ui: {
        getPanels: () => ({}),
        getDialogs: () => ({}),
        getSavedViews: () => ({ syncAvailability() {} }),
        getAssistantPanel: () => ({ syncAvailability() {} }),
        getVisuals: () => ({ show() {} }),
        getLightbox: () => ({ close() {} }),
        setTopbarStatus() {},
        setModelStatus() {},
        showLessonError() {},
      },
      presenter: {
        getState: () => ({ navigation: null, lessonSourceKind: 'reference' }),
        restoreState() {},
        setSourceKind() {},
        setDomMatchesCurrent() {},
        clearController() {},
        activatePreparedLesson() {},
        activeScene: () => null,
        activeCueTarget: () => null,
        activeSceneWithFidelity: () => null,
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

    wc.showRendererFallback('Scene graph initialization failed.');
    assert.equal(unavailable, true);
    assert.equal(recordedFallback, 'Scene graph initialization failed.');
    assert.equal(byId.get('fallback-message').textContent, 'Scene graph initialization failed.');
    assert.equal(byId.get('stage').hidden, true);
    assert.equal(byId.get('stage-fallback').hidden, false);

    wc.showRendererFallback('   ');
    assert.equal(recordedFallback, DEFAULT_RENDERER_FALLBACK_MESSAGE);
    assert.equal(byId.get('fallback-message').textContent, DEFAULT_RENDERER_FALLBACK_MESSAGE);
    assert.equal(/webgl2/i.test(byId.get('fallback-message').textContent), false);
  } finally {
    restoreGlobals();
  }
});

test('prepareInitialAtlasWorkspace preserves recorded fallback reason through prepareExploreChrome when renderer is unavailable', async () => {
  const catalog = await loadProductionCatalog();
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
    'stage',
    'stage-fallback',
    'fallback-message',
    'scene-skip',
    'scene-count',
    'stage-heading',
    'stage-caption',
    'stage-legend',
    'visual-selector',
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
    'atlas-icon-dock',
    'lesson-stage-header',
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

  const restoreGlobals = saveGlobals(['document', 'window', 'innerWidth']);
  try {
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      writable: true,
      value: {
        getElementById: (id) => byId.get(id) ?? null,
        querySelector: (sel) => selectors.get(sel) ?? null,
        createElement: (tag) => {
          const el = makeFakeElement(byId);
          el.tagName = tag.toUpperCase();
          return el;
        },
        createTextNode: (text) => ({ textContent: String(text) }),
      },
    });
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      writable: true,
      value: { localStorage: { getItem: () => null, setItem() {}, removeItem() {} } },
    });
    Object.defineProperty(globalThis, 'innerWidth', {
      configurable: true,
      writable: true,
      value: 1200,
    });

    let recordedFallback = 'GPU driver crashed.';
    const wc = createWorkspaceController({
      dom: {
        app: byId.get('app'),
        pageScroll: byId.get('page-scroll'),
      },
      runtime: {
        getCatalog: () => catalog,
        getLessonLibrary: () => [],
        getLessonRuntime: () => null,
        ensureLessonRuntime: async () => null,
      },
      renderer: {
        getAdapter: () => null,
        isUnavailable: () => true,
        getFallbackMessage: () => recordedFallback,
        setAvailability: ({ fallbackMessage } = {}) => {
          if (fallbackMessage !== undefined) recordedFallback = String(fallbackMessage ?? '');
        },
        refreshAdapter() {},
      },
      ui: {
        getPanels: () => ({
          resetAnatomyInspector() {},
          renderExploreFidelity() {},
          closeFidelity() {},
        }),
        getDialogs: () => ({}),
        getSavedViews: () => ({ syncAvailability() {} }),
        getAssistantPanel: () => ({ syncAvailability() {} }),
        getVisuals: () => ({ show() {} }),
        getLightbox: () => ({ close() {} }),
        setTopbarStatus() {},
        setModelStatus() {},
        showLessonError() {},
      },
      presenter: {
        getState: () => ({ navigation: null, lessonSourceKind: 'reference' }),
        restoreState() {},
        setSourceKind() {},
        setDomMatchesCurrent() {},
        clearController() {},
        activatePreparedLesson() {},
        activeScene: () => null,
        activeCueTarget: () => null,
        activeSceneWithFidelity: () => null,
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
    assert.equal(byId.get('fallback-message').textContent, 'GPU driver crashed.');
    assert.equal(/webgl2/i.test(byId.get('fallback-message').textContent), false);

    recordedFallback = '   ';
    wc.prepareInitialAtlasWorkspace();
    assert.equal(byId.get('fallback-message').textContent, DEFAULT_RENDERER_FALLBACK_MESSAGE);
    assert.equal(/webgl2/i.test(byId.get('fallback-message').textContent), false);
  } finally {
    restoreGlobals();
  }
});
