import assert from 'node:assert/strict';
import test from 'node:test';

import { createVisualReferenceImg } from '../src/app/demos/shared.js';
import { createDeclaredImage, createDeclaredImageFigure } from '../src/app/markdown-dom.js';

function createTrackedElement(tag) {
  const assignments = [];
  const state = {
    loading: '',
    decoding: '',
    referrerPolicy: '',
    alt: '',
    src: '',
    className: '',
    id: '',
    hidden: false,
    type: '',
    textContent: '',
  };
  const attributes = new Map();
  const children = [];
  const dataset = {};
  const style = {};
  const listeners = new Map();

  const el = {
    tagName: tag.toUpperCase(),
    assignments,
    attributes,
    children,
    dataset,
    style,
    append(...nodes) {
      children.push(...nodes);
    },
    setAttribute(k, v) {
      attributes.set(k, String(v));
    },
    getAttribute(k) {
      return attributes.has(k) ? attributes.get(k) : null;
    },
    removeAttribute(k) {
      if (k === 'src') {
        state.src = '';
        assignments.push('removeAttribute:src');
      }
      attributes.delete(k);
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    closest() {
      return null;
    },
  };

  for (const prop of Object.keys(state)) {
    Object.defineProperty(el, prop, {
      configurable: true,
      enumerable: true,
      get() {
        return state[prop];
      },
      set(val) {
        assignments.push(prop);
        state[prop] = val;
      },
    });
  }

  return el;
}

function installFakeDocument(t) {
  const prevDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const prevKeys = new Set(Object.getOwnPropertyNames(globalThis));
  const created = [];
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    writable: true,
    value: {
      createElement(tag) {
        const el = createTrackedElement(tag);
        created.push(el);
        return el;
      },
      createTextNode(text) {
        return { textContent: String(text) };
      },
    },
  });
  t.after(() => {
    if (prevDescriptor) Object.defineProperty(globalThis, 'document', prevDescriptor);
    else delete globalThis.document;
    for (const key of Object.getOwnPropertyNames(globalThis)) {
      if (!prevKeys.has(key)) delete globalThis[key];
    }
  });
  return created;
}

function assertDeclaredImagePolicy(img, { asset = null, src = null, alt = null } = {}) {
  assert.equal(img.loading, 'lazy');
  assert.equal(img.decoding, 'async');
  assert.equal(img.referrerPolicy, 'no-referrer');
  if (asset !== null) {
    assert.equal(img.dataset.declaredAsset, asset);
  }
  if (alt !== null) {
    assert.equal(img.alt, alt);
  }
  const refIdx = img.assignments.indexOf('referrerPolicy');
  const srcIdx = img.assignments.indexOf('src');
  assert.ok(refIdx >= 0, 'referrerPolicy must be assigned explicitly');
  if (src !== null) {
    assert.equal(img.src, src);
    assert.ok(srcIdx >= 0, 'src must be assigned');
    assert.ok(refIdx < srcIdx, `referrerPolicy (at ${refIdx}) must be assigned before src (at ${srcIdx})`);
  } else {
    assert.equal(srcIdx, -1, 'src must not be assigned when empty');
  }
}

test('createDeclaredImage enforces lazy, async, no-referrer before src, and dataset.declaredAsset', (t) => {
  installFakeDocument(t);
  const visual = {
    asset: 'lessons/retina-to-v1/early-vision-architecture.svg',
    alt: 'Early vision circuit',
  };
  const img = createDeclaredImage(visual, {
    className: 'inline-fig',
    id: 'fig-1',
    src: 'https://images.example.test/fig.svg',
  });
  assert.equal(img.className, 'inline-fig');
  assert.equal(img.id, 'fig-1');
  assertDeclaredImagePolicy(img, {
    asset: visual.asset,
    src: 'https://images.example.test/fig.svg',
    alt: visual.alt,
  });

  const emptyImg = createDeclaredImage(null, { altFallback: 'Fallback alt', src: '' });
  assertDeclaredImagePolicy(emptyImg, { alt: 'Fallback alt' });
  assert.equal(emptyImg.dataset.declaredAsset, undefined);
});

test('createDeclaredImageFigure and createVisualReferenceImg enforce policy with referrerPolicy before src', (t) => {
  const created = installFakeDocument(t);
  const figVisual = {
    id: 'plate-1',
    asset: 'lessons/face-recognition/core-to-extended-architecture.svg',
    alt: 'Core to extended face architecture',
    caption: 'Face architecture schematic',
    credit: 'Brain Atlas contributors',
    src: 'https://images.example.test/face.svg',
  };
  createDeclaredImageFigure(figVisual, 'lesson-inline-visual', {
    localAssetUrls: new Map([[figVisual.asset, 'blob:local-face']]),
  });
  const figImg = created.find((el) => el.tagName === 'IMG');
  assert.ok(figImg, 'figure must create an img element');
  assertDeclaredImagePolicy(figImg, {
    asset: figVisual.asset,
    src: 'blob:local-face',
    alt: figVisual.alt,
  });

  created.length = 0;
  const demoVisual = {
    asset: 'lessons/face-recognition/upright-face.jpg',
    alt: 'Upright portrait',
  };
  const demoImg = createVisualReferenceImg(
    demoVisual,
    'Demo fallback alt',
    (v) => `https://images.example.test/${v.asset}`,
    'lesson-demo-img',
  );
  assert.equal(demoImg.className, 'lesson-demo-img');
  assertDeclaredImagePolicy(demoImg, {
    asset: demoVisual.asset,
    src: `https://images.example.test/${demoVisual.asset}`,
    alt: demoVisual.alt,
  });
});
