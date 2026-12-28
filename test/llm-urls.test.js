import assert from 'node:assert/strict';
import test from 'node:test';
import { ModelManager } from '@wllama/wllama';

import {
  MODEL_CATALOG,
  MODELS_BASE_URL,
  MODELS_ORIGIN,
  getFirstShardUrl,
} from '../src/llm/catalog.js';
import {
  assertAllowedMirrorUrl,
  parseShardUrl,
  preloadWasmAsset,
  sanitizeUrlForDisplay,
  validateSafeRelativeGgufFilename,
} from '../src/llm/urls.js';

test('parseShardUrl expands sharded GGUF filenames and normalizes to shard 00001', () => {
  const res = parseShardUrl(`${MODELS_ORIGIN}/models/qwen3-1.7b/Qwen3-1.7B-Q4_K_M-00002-of-00003.gguf#frag`);
  assert.equal(res.isSharded, true);
  assert.equal(res.shardIndex, 2);
  assert.equal(res.shardCount, 3);
  assert.equal(res.firstShardUrl, `${MODELS_ORIGIN}/models/qwen3-1.7b/Qwen3-1.7B-Q4_K_M-00001-of-00003.gguf`);
  assert.deepEqual(res.shardUrls, [
    `${MODELS_ORIGIN}/models/qwen3-1.7b/Qwen3-1.7B-Q4_K_M-00001-of-00003.gguf`,
    `${MODELS_ORIGIN}/models/qwen3-1.7b/Qwen3-1.7B-Q4_K_M-00002-of-00003.gguf`,
    `${MODELS_ORIGIN}/models/qwen3-1.7b/Qwen3-1.7B-Q4_K_M-00003-of-00003.gguf`,
  ]);
});

test('parseShardUrl handles unsharded GGUF files and rejects invalid inputs', () => {
  const single = parseShardUrl(`${MODELS_ORIGIN}/models/demo/model.gguf`);
  assert.equal(single.isSharded, false);
  assert.equal(single.shardCount, 1);
  assert.equal(single.shardUrls.length, 1);

  for (const bad of [
    '',
    '  https://example.com/model.gguf',
    'ftp://example.com/model.gguf',
    'https://user:pass@example.com/model.gguf',
    '//example.com/model.gguf',
    'https://example.com/model.GGUF',
    'https://example.com/model\\evil.gguf',
    'https://example.com/model.gguf?next=a-00001-of-00002.gguf',
    'https://example.com/model-00003-of-00002.gguf',
    'https://example.com/model-00000-of-00002.gguf',
    '\uFEFFhttps://example.com/model.gguf',
    'https://example.com/model.gguf\u00A0',
  ]) {
    assert.throws(() => parseShardUrl(bad), `expected rejection for ${bad}`);
  }
});

test('sanitizeUrlForDisplay strips userinfo, query strings, and fragments', () => {
  assert.equal(
    sanitizeUrlForDisplay('https://alice:secret@example.com/models/m.gguf?hfToken=tok123#top'),
    'https://example.com/models/m.gguf',
  );
  assert.equal(sanitizeUrlForDisplay('//cdn.example.com/a/b.gguf?sig=1'), '//cdn.example.com/a/b.gguf');
  assert.equal(sanitizeUrlForDisplay('relative/a.gguf?x=1#y'), 'relative/a.gguf');
});

test('validateSafeRelativeGgufFilename accepts plain ASCII names and rejects traversal', () => {
  assert.equal(
    validateSafeRelativeGgufFilename('Qwen3-1.7B-Q4_K_M-00001-of-00016.gguf'),
    'Qwen3-1.7B-Q4_K_M-00001-of-00016.gguf',
  );
  for (const bad of [
    '../secret.gguf',
    'dir/model.gguf',
    'dir\\model.gguf',
    'model%20a.gguf',
    'model.GGUF',
    'model.gguf?x=1',
    '.hidden.gguf',
    'a..b.gguf',
  ]) {
    assert.throws(() => validateSafeRelativeGgufFilename(bad), `expected rejection for ${bad}`);
  }
});

test('assertAllowedMirrorUrl pins strictly to HTTPS mirror origin and /models/<id>/<file>', () => {
  assert.equal(
    assertAllowedMirrorUrl(`${MODELS_ORIGIN}/models/qwen3-1.7b/manifest.json`),
    `${MODELS_ORIGIN}/models/qwen3-1.7b/manifest.json`,
  );
  assert.equal(
    assertAllowedMirrorUrl(`${MODELS_ORIGIN}/models/qwen3-1.7b/Qwen3-1.7B-Q4_K_M-00001-of-00016.gguf`),
    `${MODELS_ORIGIN}/models/qwen3-1.7b/Qwen3-1.7B-Q4_K_M-00001-of-00016.gguf`,
  );

  for (const bad of [
    `http://d1cnhgeb5miioy.cloudfront.net/models/qwen3-1.7b/manifest.json`,
    'https://huggingface.co/unsloth/Qwen3-1.7B-GGUF/resolve/main/Qwen3-1.7B-Q4_K_M.gguf',
    `https://@d1cnhgeb5miioy.cloudfront.net/models/qwen3-1.7b/manifest.json`,
    `https:/@d1cnhgeb5miioy.cloudfront.net/models/abc/manifest.json`,
    `https://%641cnhgeb5miioy.cloudfront.net/models/abc/manifest.json`,
    `https://D1CNHGEB5MIIOY.cloudfront.net/models/abc/manifest.json`,
    `https://d1cnhgeb5miioy.cloudfront.net:443/models/abc/manifest.json`,
    `https://u:p@d1cnhgeb5miioy.cloudfront.net/models/qwen3-1.7b/manifest.json`,
    `${MODELS_ORIGIN}/assets/wllama.wasm`,
    `${MODELS_ORIGIN}/models/qwen3-1.7b/manifest.json?foo=bar`,
    `${MODELS_ORIGIN}/models/qwen3-1.7b/manifest.json#frag`,
    `${MODELS_ORIGIN}/models/qwen3-1.7b/../other/manifest.json`,
    `${MODELS_ORIGIN}/models/qwen3-1.7b/%2e%2e/other/manifest.json`,
    `${MODELS_ORIGIN}/models/qwen3-1.7b/sub/model.gguf`,
    `${MODELS_ORIGIN}/models/qwen3-1.7b//manifest.json`,
    `${MODELS_ORIGIN}/models/qwen3-1.7b/LICENSE`,
    `${MODELS_ORIGIN}/models/qwen3-1.7b/model.wasm`,
  ]) {
    assert.throws(() => assertAllowedMirrorUrl(bad), `expected rejection for ${bad}`);
  }
});

test('parseShardUrl matches Wllama ModelManager.parseModelUrl for all pinned catalog models', () => {
  for (const spec of MODEL_CATALOG) {
    const firstUrl = getFirstShardUrl(spec);
    const parsed = parseShardUrl(firstUrl);
    const wllamaUrls = ModelManager.parseModelUrl(firstUrl);
    const expectedUrls = spec.manifest.shards.map(
      (shard) => `${MODELS_BASE_URL}/${spec.id}/${shard.file}`,
    );
    assert.deepEqual(parsed.shardUrls, expectedUrls);
    assert.deepEqual(wllamaUrls, expectedUrls);
  }
});

test('preloadWasmAsset is idempotent and returns false without DOM head', () => {
  assert.equal(preloadWasmAsset('./assets/wllama.wasm', { document: null }), false);
  const appended = [];
  const fakeDoc = {
    baseURI: 'https://brain-atlas.github.io/',
    head: {
      querySelectorAll() {
        return appended;
      },
      appendChild(node) {
        appended.push({
          ...node,
          getAttribute: (name) => (name === 'href' ? node.href : null),
          href: new URL(node.href, fakeDoc.baseURI).href,
        });
      },
    },
    createElement(tag) {
      return { tagName: tag.toUpperCase() };
    },
  };
  assert.equal(preloadWasmAsset('./assets/wllama.wasm', { document: fakeDoc }), true);
  assert.equal(appended.length, 1);
  assert.equal(appended[0].rel, 'preload');
  assert.equal(appended[0].as, 'fetch');
  assert.equal(appended[0].type, 'application/wasm');
  assert.equal(appended[0].crossOrigin, 'anonymous');
  // Duplicate relative or resolved URL is skipped
  assert.equal(preloadWasmAsset('./assets/wllama.wasm', { document: fakeDoc }), false);
  assert.equal(preloadWasmAsset('https://brain-atlas.github.io/assets/wllama.wasm', { document: fakeDoc }), false);
  assert.equal(appended.length, 1);
});
