import assert from 'node:assert/strict';
import test from 'node:test';

import {
  DEFAULT_MODEL_ID,
  MODELS_BASE_URL,
  MODEL_CATALOG,
  RETIRED_MODEL_SHARD_URLS,
  assertAllowedMirrorUrl,
  getFirstShardUrl,
  getModelSpec,
  validateSafeGgufFilename,
} from '../src/llm/catalog.js';
import {
  DEFAULT_IDLE_UNLOAD_MS,
  MAX_MANIFEST_BYTES,
  createBrowserLlmRuntime,
  createThinkingFilter,
  sha256Hex,
  verifyGgufMagic,
} from '../src/llm/runtime.js';

const GGUF_BYTES = new Uint8Array([0x47, 0x47, 0x55, 0x46, 0x03, 0x00, 0x00, 0x00]);
const fakeDigest = () => 'a'.repeat(64);

function makeManifestSpec(shards = [{ index: 1, file: 'Model-00001-of-00001.gguf', bytes: 8, sha256: fakeDigest() }]) {
  const manifest = {
    schemaVersion: 1,
    totalBytes: shards.reduce((s, x) => s + x.bytes, 0),
    shardCount: shards.length,
    firstShard: shards[0].file,
    shards,
  };
  return {
    id: DEFAULT_MODEL_ID,
    name: 'Test Qwen3',
    manifestUrl: `${MODELS_BASE_URL}/${DEFAULT_MODEL_ID}/manifest.json`,
    manifestSha256: fakeDigest(),
    manifest,
  };
}

function makeStreamResponse(bytes, { ok = true, status = 200, contentLength } = {}) {
  return {
    ok,
    status,
    headers: { get: (k) => (k.toLowerCase() === 'content-length' && contentLength !== undefined ? String(contentLength) : null) },
    body: {
      cancelled: false,
      getReader() {
        let done = false;
        return {
          async read() {
            if (done) return { done: true, value: undefined };
            done = true;
            return { done: false, value: bytes };
          },
          async cancel() {},
          releaseLock() {},
        };
      },
      async cancel() { this.cancelled = true; },
    },
  };
}

test('catalog pins single Apache-2.0 qwen3-1.7b spec and enforces strict mirror URLs', () => {
  assert.equal(MODEL_CATALOG.length, 1);
  assert.equal(MODEL_CATALOG[0].id, 'qwen3-1.7b');
  assert.equal(MODEL_CATALOG[0].license, 'Apache-2.0');
  assert.equal(getModelSpec('lfm2.5-1.2b'), null);
  assert.equal(getModelSpec('qwen3-1.7b').manifest.shardCount, 16);
  for (const shard of MODEL_CATALOG[0].manifest.shards) {
    assert.match(shard.sha256, /^[0-9a-f]{64}$/, `shard ${shard.index} sha256`);
  }
  assert.equal(RETIRED_MODEL_SHARD_URLS.length, 11);
  assert.equal(assertAllowedMirrorUrl(getFirstShardUrl()), `${MODELS_BASE_URL}/qwen3-1.7b/Qwen3-1.7B-Q4_K_M-00001-of-00016.gguf`);
  assert.equal(assertAllowedMirrorUrl(MODEL_CATALOG[0].manifestUrl), MODEL_CATALOG[0].manifestUrl);

  for (const bad of [
    'https://huggingface.co/models/qwen3-1.7b/manifest.json',
    `http://d1cnhgeb5miioy.cloudfront.net/models/qwen3-1.7b/manifest.json`,
    `${MODELS_BASE_URL}/qwen3-1.7b/manifest.json?token=secret`,
    `${MODELS_BASE_URL}/qwen3-1.7b/manifest.json#frag`,
    `${MODELS_BASE_URL}/qwen3-1.7b/../other/manifest.json`,
    `${MODELS_BASE_URL}/qwen3-1.7b/%2e%2e/manifest.json`,
    `https://user:pass@d1cnhgeb5miioy.cloudfront.net/models/qwen3-1.7b/manifest.json`,
    `${MODELS_BASE_URL}/qwen3-1.7b/not-a-model.bin`,
  ]) {
    assert.throws(() => assertAllowedMirrorUrl(bad), `expected rejection for ${bad}`);
  }
  assert.throws(() => validateSafeGgufFilename('../bad.gguf'));
});

test('runtime rejects custom wasmUrl and compatWasmUrl overrides', () => {
  assert.throws(() => createBrowserLlmRuntime({ wasmUrl: 'https://cdn.example/wllama.wasm' }));
  assert.throws(() => createBrowserLlmRuntime({ compatWasmUrl: 'https://cdn.example/compat.wasm' }));
  assert.throws(() => createBrowserLlmRuntime({ idleUnloadMs: 100 }));
  assert.equal(DEFAULT_IDLE_UNLOAD_MS, 300_000);
});

test('thinking filter strips <think>...</think> across split chunks and flushes tail safely', () => {
  const f = createThinkingFilter();
  let out = '';
  for (const part of ['Hello ', '<thi', 'nk>secret ', 'thought</th', 'ink>world', '!']) out += f.push(part);
  out += f.flush();
  assert.equal(out, 'Hello world!');

  const f2 = createThinkingFilter();
  assert.equal(f2.push('<think>unclosed') + f2.flush(), '');
});

test('verifyGgufMagic and sha256Hex validate magic bytes and digests', async () => {
  assert.equal((await verifyGgufMagic(GGUF_BYTES)).ok, true);
  assert.equal((await verifyGgufMagic(new Uint8Array([1, 2, 3, 4]))).ok, false);
  assert.equal((await verifyGgufMagic(new Uint8Array([0x47, 0x47]))).ok, false);
  assert.equal(await sha256Hex(GGUF_BYTES, { digestFn: fakeDigest }), fakeDigest());
  await assert.rejects(() => sha256Hex(GGUF_BYTES, { digestFn: () => 'not-hex' }));
});

test('runtime load enforces manifest cap, verifies detached shards, wires same-origin compat WASM, streams chat, and unloads on context loss', async () => {
  const spec = makeManifestSpec();
  const manifestBytes = new TextEncoder().encode(JSON.stringify(spec.manifest));
  let compatConfigured = null;
  let loadedBlobs = null;
  let loadedParams = null;
  let exitCount = 0;
  let removedCount = 0;
  const origBlob = new Blob([GGUF_BYTES]);

  class MockManager {
    constructor() {
      this.cacheManager = {
        getNameFromURL: async (u) => `k:${u}`,
        deleteMany: async () => {},
        sb: { delete: async () => {} },
      };
    }
    async getModelOrDownload() {
      return {
        async open() { return [origBlob]; },
        async remove() { removedCount += 1; },
      };
    }
  }
  class MockWllama {
    setCompat(cfg) { compatConfigured = cfg; }
    async loadModel(blobs, params) { loadedBlobs = blobs; loadedParams = params; }
    async createChatCompletion({ onData }) {
      onData({ choices: [{ delta: { content: '<think>hmm</think>Hi ' } }] });
      onData({ choices: [{ delta: { content: 'there' } }] });
    }
    async exit() { exitCount += 1; }
  }

  // Oversized manifest rejected before hashing
  const rtBig = createBrowserLlmRuntime({
    _getModelSpec: () => spec,
    _ModelManagerClass: MockManager,
    _WllamaClass: MockWllama,
    _digestFn: fakeDigest,
    fetchImpl: async () => makeStreamResponse(new Uint8Array(10), { contentLength: MAX_MANIFEST_BYTES + 1 }),
  });
  await assert.rejects(() => rtBig.load(), /exceeds/i);

  // Valid load + chat + context-loss teardown
  const rt = createBrowserLlmRuntime({
    _getModelSpec: () => spec,
    _ModelManagerClass: MockManager,
    _WllamaClass: MockWllama,
    _digestFn: fakeDigest,
    fetchImpl: async () => makeStreamResponse(manifestBytes),
  });
  const status = await rt.load();
  assert.equal(status.state, 'ready');
  assert.equal(status.resolvedDevice, 'cpu');
  assert.equal(loadedParams.n_gpu_layers, 0);
  assert.equal(loadedParams.n_parallel, 1);
  assert.equal(loadedParams.warmup, false);
  assert.ok(compatConfigured?.wasm && !compatConfigured.wasm.startsWith('https://'));
  assert.notEqual(loadedBlobs[0], origBlob, 'shards must be detached Blob slices');

  let text = '';
  for await (const chunk of rt.chat([{ role: 'user', content: 'Hello' }])) text += chunk.delta;
  assert.equal(text, 'Hi there');

  await rt.unloadForContextLoss();
  assert.equal(exitCount, 1);
  assert.equal(rt.getStatus().state, 'idle');

  await rt.clearCache();

  // Bad shard SHA-256 evicts cached model and fails closed
  let calls = 0;
  const rtBad = createBrowserLlmRuntime({
    _getModelSpec: () => spec,
    _ModelManagerClass: MockManager,
    _WllamaClass: MockWllama,
    _digestFn: () => (++calls === 1 ? fakeDigest() : 'b'.repeat(64)),
    fetchImpl: async () => makeStreamResponse(manifestBytes),
  });
  await assert.rejects(() => rtBad.load(), /SHA-256 mismatch/);
  assert.equal(removedCount, 1);
});

test('failed parallel download aborts signal, suppresses stale progress, clearCache removes retired LFM keys only, and idle unload notifies', async () => {
  const spec = makeManifestSpec();
  const manifestBytes = new TextEncoder().encode(JSON.stringify(spec.manifest));
  let downloadSignal = null;
  const progressEvents = [];
  const deletedKeys = new Set();
  const sbDeleted = [];
  const keptEntries = [];

  class FailDownloadManager {
    constructor() {
      this.cacheManager = {
        getNameFromURL: async (u) => `k:${u}`,
        deleteMany: async (pred) => {
          const all = [
            { name: `k:${MODELS_BASE_URL}/${DEFAULT_MODEL_ID}/${spec.manifest.shards[0].file}` },
            { name: `k:${RETIRED_MODEL_SHARD_URLS[0]}` },
            { name: 'k:https://other.example/keep.bin' },
          ];
          for (const e of all) {
            if (pred(e)) deletedKeys.add(e.name);
            else keptEntries.push(e.name);
          }
        },
        sb: { delete: async (k) => { sbDeleted.push(k); } },
      };
    }
    async getModelOrDownload(_arg, opts) {
      downloadSignal = opts.signal;
      setTimeout(() => opts.progressCallback({ loaded: 50, total: 100 }), 10);
      throw new Error('network shard failed');
    }
  }
  const rtFail = createBrowserLlmRuntime({
    _getModelSpec: () => spec,
    _ModelManagerClass: FailDownloadManager,
    _digestFn: fakeDigest,
    onProgress: (e) => progressEvents.push(e),
    fetchImpl: async () => makeStreamResponse(manifestBytes),
  });
  await assert.rejects(() => rtFail.load(), /network shard failed/);
  assert.equal(downloadSignal.aborted, true);
  assert.equal(rtFail.getStatus().state, 'error');
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(progressEvents.some((e) => e.phase === 'downloading' && e.progress > 0), false);

  await rtFail.clearCache();
  assert.ok(deletedKeys.has(`k:${MODELS_BASE_URL}/${DEFAULT_MODEL_ID}/${spec.manifest.shards[0].file}`));
  assert.ok(deletedKeys.has(`k:${RETIRED_MODEL_SHARD_URLS[0]}`));
  assert.deepEqual(keptEntries, ['k:https://other.example/keep.bin']);
  assert.ok(sbDeleted.includes(`__metadata__k:${RETIRED_MODEL_SHARD_URLS[0]}`));

  // Idle unload emits idle notification
  const idleEvents = [];
  class OkManager { async getModelOrDownload() { return { async open() { return [new Blob([GGUF_BYTES])]; } }; } }
  class OkWllama { setCompat() {} async loadModel() {} async exit() {} }
  const rtIdle = createBrowserLlmRuntime({
    idleUnloadMs: 1_000,
    _getModelSpec: () => spec,
    _ModelManagerClass: OkManager,
    _WllamaClass: OkWllama,
    _digestFn: fakeDigest,
    onProgress: (e) => idleEvents.push(e),
    fetchImpl: async () => makeStreamResponse(manifestBytes),
  });
  await rtIdle.load();
  await new Promise((r) => setTimeout(r, 1_100));
  assert.equal(rtIdle.getStatus().state, 'idle');
  assert.equal(idleEvents.some((e) => e.phase === 'idle'), true);
});
