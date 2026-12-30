import assert from 'node:assert/strict';
import test from 'node:test';

import {
  DEFAULT_MODEL_ID,
  MODELS_BASE_URL,
  MODEL_CATALOG,
  RETIRED_MODEL_SHARD_URLS,
  assertAllowedMirrorUrl,
  formatCacheBytes,
  getFirstShardUrl,
  getModelSpec,
  inspectModelCache,
  validateSafeGgufFilename,
} from '../src/llm/catalog.js';
import {
  DEFAULT_IDLE_UNLOAD_MS,
  MAX_MANIFEST_BYTES,
  MIN_GPU_STORAGE_BUFFER_BYTES,
  createBrowserLlmRuntime,
  createThinkingFilter,
  probeWebGpuSupport,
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
  assert.equal(loadedParams.n_batch, 64);
  assert.equal(loadedParams.n_ubatch, 64);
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

test('load emits indeterminate manifest/init progress and chat streams prompt_progress, generating, streaming, and ready', async () => {
  const spec = makeManifestSpec();
  const manifestBytes = new TextEncoder().encode(JSON.stringify(spec.manifest));
  const events = [];
  let capturedChatOpts = null;

  class ProgressManager {
    async getModelOrDownload(_arg, opts) {
      opts.progressCallback({ loaded: 4, total: 8 });
      opts.progressCallback({ loaded: 4, total: 0 });
      return { async open() { return [new Blob([GGUF_BYTES])]; } };
    }
  }
  class ProgressWllama {
    setCompat() {}
    async loadModel() {}
    async createChatCompletion(opts) {
      capturedChatOpts = opts;
      opts.onData({ prompt_progress: { processed: 0, total: 100, cache: 0 } });
      opts.onData({ prompt_progress: { processed: 50, total: 100, cache: 10 } });
      opts.onData({ prompt_progress: { processed: 50, total: 100, cache: 10 } });
      opts.onData({ prompt_progress: { processed: 100, total: 100, cache: 10 } });
      opts.onData({ choices: [{ delta: { content: '<think>reasoning</think>' } }] });
      opts.onData({ choices: [{ delta: { content: 'Nav ' } }] });
      opts.onData({ choices: [{ delta: { content: 'reply' } }] });
    }
    async exit() {}
  }

  const rt = createBrowserLlmRuntime({
    _getModelSpec: () => spec,
    _ModelManagerClass: ProgressManager,
    _WllamaClass: ProgressWllama,
    _digestFn: fakeDigest,
    onProgress: (e) => events.push(e),
    fetchImpl: async () => makeStreamResponse(manifestBytes),
  });

  await rt.load();
  assert.equal(events[0].phase, 'downloading');
  assert.equal(events[0].progress, null);
  assert.equal(events[0].indeterminate, true);

  const detDownload = events.find((e) => e.phase === 'downloading' && e.progress === 47);
  assert.ok(detDownload);
  assert.equal(detDownload.indeterminate, false);

  const unknownDownload = events.find((e) => e.phase === 'downloading' && /MB…$/.test(e.message));
  assert.ok(unknownDownload);
  assert.equal(unknownDownload.progress, null);
  assert.equal(unknownDownload.indeterminate, true);

  const verifyEvt = events.find((e) => e.phase === 'verifying');
  assert.ok(verifyEvt);
  assert.equal(verifyEvt.indeterminate, false);
  assert.ok(verifyEvt.progress >= 95 && verifyEvt.progress <= 98);

  const initEvt = events.find((e) => e.phase === 'loading');
  assert.ok(initEvt);
  assert.equal(initEvt.progress, null);
  assert.equal(initEvt.indeterminate, true);
  assert.equal(events.at(-1).phase, 'ready');
  assert.equal(events.at(-1).progress, 100);

  events.length = 0;
  let text = '';
  for await (const chunk of rt.chat([{ role: 'user', content: 'explain navigation' }])) {
    text += chunk.delta;
  }
  assert.equal(text, 'Nav reply');
  assert.equal(capturedChatOpts.return_progress, true);
  assert.equal(capturedChatOpts.cache_prompt, true);

  assert.equal(events[0].phase, 'prompt');
  assert.equal(events[0].indeterminate, true);
  assert.match(events[0].message, /Processing prompt on CPU/);

  const promptZero = events.find((e) => e.phase === 'prompt' && e.promptProgress?.processed === 0);
  assert.ok(promptZero);
  assert.equal(promptZero.progress, null);
  assert.equal(promptZero.indeterminate, true);

  const promptHalf = events.filter((e) => e.phase === 'prompt' && e.promptProgress?.processed === 50);
  assert.equal(promptHalf.length, 1, 'duplicate prompt_progress updates must be deduped');
  assert.equal(promptHalf[0].progress, 50);
  assert.equal(promptHalf[0].indeterminate, false);
  assert.equal(promptHalf[0].promptProgress.cache, 10);
  assert.match(promptHalf[0].message, /50 \/ 100 tokens \(50%\)/);

  const postPrefill = events.find((e) => e.phase === 'generating' && /Generating response on CPU/.test(e.message));
  assert.ok(postPrefill);
  assert.equal(postPrefill.indeterminate, true);

  const streaming = events.filter((e) => e.phase === 'streaming');
  assert.equal(streaming.length, 1);
  assert.equal(streaming[0].indeterminate, true);

  const readyIdx = events.findIndex((e) => e.phase === 'ready');
  assert.equal(readyIdx, events.length - 1);
  assert.equal(events[readyIdx].progress, 100);
});

test('abort during shard verification suppresses late verifying event and stale idle unload suppresses idle event', async () => {
  const spec = makeManifestSpec();
  const manifestBytes = new TextEncoder().encode(JSON.stringify(spec.manifest));

  // Abort during shard SHA-256 verification must not emit post-abort shard verifying progress
  const abortEvents = [];
  const abortCtrl = new AbortController();
  let digestCalls = 0;
  class VerifyManager {
    async getModelOrDownload() {
      return { async open() { return [new Blob([GGUF_BYTES])]; }, async remove() {} };
    }
  }
  const rtAbort = createBrowserLlmRuntime({
    _getModelSpec: () => spec,
    _ModelManagerClass: VerifyManager,
    _digestFn: async () => {
      digestCalls += 1;
      if (digestCalls === 2) abortCtrl.abort();
      return fakeDigest();
    },
    onProgress: (e) => abortEvents.push(e),
    fetchImpl: async () => makeStreamResponse(manifestBytes),
  });
  await assert.rejects(() => rtAbort.load({ signal: abortCtrl.signal }), { name: 'AbortError' });
  assert.equal(abortEvents.some((e) => e.phase === 'verifying' && /shard 1\/1/.test(e.message)), false);

  // Idle unload whose exit() finishes after a new load() started must not emit a late idle event
  const idleEvents = [];
  let wllamaCount = 0;
  let releaseFirstExit = null;
  let firstExitStarted = null;
  const exitStarted = new Promise((r) => { firstExitStarted = r; });
  class SlowExitWllama {
    constructor() { this.id = ++wllamaCount; }
    setCompat() {}
    async loadModel() {}
    async exit() {
      if (this.id === 1) {
        firstExitStarted();
        await new Promise((r) => { releaseFirstExit = r; });
      }
    }
  }
  const rtIdleRace = createBrowserLlmRuntime({
    idleUnloadMs: 1_000,
    _getModelSpec: () => spec,
    _ModelManagerClass: VerifyManager,
    _WllamaClass: SlowExitWllama,
    _digestFn: fakeDigest,
    onProgress: (e) => idleEvents.push(e),
    fetchImpl: async () => makeStreamResponse(manifestBytes),
  });
  await rtIdleRace.load();
  let keepAlive = null;
  try {
    await Promise.race([
      exitStarted,
      new Promise((_, reject) => {
        keepAlive = setTimeout(() => reject(new Error('idle unload timed out')), 3_000);
      }),
    ]);
  } finally {
    if (keepAlive !== null) clearTimeout(keepAlive);
  }
  const secondLoad = rtIdleRace.load();
  await Promise.resolve();
  releaseFirstExit();
  await secondLoad;
  assert.equal(rtIdleRace.getStatus().state, 'ready');
  assert.equal(idleEvents.some((e) => e.phase === 'idle'), false);
});

const DESKTOP_CHROME_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const makeDesktopNav = (adapter = { limits: { maxStorageBufferBindingSize: MIN_GPU_STORAGE_BUFFER_BYTES }, info: { isFallbackAdapter: false } }, overrides = {}) => ({
  userAgent: DESKTOP_CHROME_UA,
  platform: 'MacIntel',
  maxTouchPoints: 0,
  gpu: { requestAdapter: async () => adapter },
  ...overrides,
});
const makeGpuWasm = (overrides = {}) => ({
  Suspending: function Suspending() {},
  validate: () => true,
  ...overrides,
});

test('probeWebGpuSupport eligibility matrix fails closed on ineligible browsers, adapters, errors, timeouts, and aborts', async () => {
  assert.deepEqual(
    await probeWebGpuSupport({ navigator: makeDesktopNav(), wasm: makeGpuWasm() }),
    { supported: true, reason: 'webgpu' },
  );
  assert.equal((await probeWebGpuSupport({ navigator: { userAgent: DESKTOP_CHROME_UA }, wasm: makeGpuWasm() })).supported, false);
  assert.equal((await probeWebGpuSupport({ navigator: makeDesktopNav(undefined, { userAgentData: { mobile: true } }), wasm: makeGpuWasm() })).reason, 'mobile');
  assert.equal((await probeWebGpuSupport({ navigator: makeDesktopNav(undefined, { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile' }), wasm: makeGpuWasm() })).reason, 'mobile');
  assert.equal((await probeWebGpuSupport({ navigator: makeDesktopNav(undefined, { platform: 'MacIntel', maxTouchPoints: 5 }), wasm: makeGpuWasm() })).reason, 'mobile');
  assert.deepEqual(
    await probeWebGpuSupport({ navigator: makeDesktopNav(undefined, { userAgent: 'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0' }), wasm: makeGpuWasm() }),
    { supported: true, reason: 'webgpu' },
  );
  assert.equal((await probeWebGpuSupport({ navigator: makeDesktopNav(undefined, { userAgent: 'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0' }), wasm: makeGpuWasm({ Suspending: undefined }) })).reason, 'no-jspi');
  assert.equal((await probeWebGpuSupport({ navigator: makeDesktopNav(), wasm: makeGpuWasm({ Suspending: undefined }) })).reason, 'no-jspi');
  assert.equal((await probeWebGpuSupport({ navigator: makeDesktopNav(), wasm: makeGpuWasm({ validate: () => false }) })).reason, 'no-relaxed-simd');
  assert.equal((await probeWebGpuSupport({ navigator: makeDesktopNav(), wasm: makeGpuWasm({ validate: () => { throw new Error('boom'); } }) })).reason, 'no-relaxed-simd');
  assert.equal((await probeWebGpuSupport({ navigator: makeDesktopNav(null), wasm: makeGpuWasm() })).reason, 'no-adapter');
  assert.equal((await probeWebGpuSupport({ navigator: makeDesktopNav({ info: { isFallbackAdapter: true }, limits: { maxStorageBufferBindingSize: MIN_GPU_STORAGE_BUFFER_BYTES } }), wasm: makeGpuWasm() })).reason, 'fallback-adapter');
  assert.equal((await probeWebGpuSupport({ navigator: makeDesktopNav({ isFallbackAdapter: true, limits: { maxStorageBufferBindingSize: MIN_GPU_STORAGE_BUFFER_BYTES } }), wasm: makeGpuWasm() })).reason, 'fallback-adapter');
  assert.equal((await probeWebGpuSupport({ navigator: makeDesktopNav({ limits: { maxStorageBufferBindingSize: MIN_GPU_STORAGE_BUFFER_BYTES - 1 } }), wasm: makeGpuWasm() })).reason, 'insufficient-storage-buffer');
  assert.equal((await probeWebGpuSupport({ navigator: makeDesktopNav({ limits: {} }), wasm: makeGpuWasm() })).reason, 'insufficient-storage-buffer');
  assert.equal((await probeWebGpuSupport({ navigator: makeDesktopNav({ limits: { maxStorageBufferBindingSize: Number.NaN } }), wasm: makeGpuWasm() })).reason, 'insufficient-storage-buffer');
  assert.equal((await probeWebGpuSupport({ navigator: makeDesktopNav(undefined, { gpu: { requestAdapter: async () => { throw new Error('denied'); } } }), wasm: makeGpuWasm() })).reason, 'adapter-error');

  // Timeout clears timer cleanly
  const clearedTimers = [];
  const origClear = globalThis.clearTimeout;
  globalThis.clearTimeout = (id) => { clearedTimers.push(id); return origClear(id); };
  try {
    const timedOut = await probeWebGpuSupport({
      navigator: makeDesktopNav(undefined, { gpu: { requestAdapter: () => new Promise(() => {}) } }),
      wasm: makeGpuWasm(),
      timeoutMs: 25,
    });
    assert.deepEqual(timedOut, { supported: false, reason: 'timeout' });
    assert.ok(clearedTimers.length >= 1, 'probe timeout timer must be cleared');
  } finally {
    globalThis.clearTimeout = origClear;
  }

  // Pre-aborted and in-flight abort both return aborted
  const preAborted = new AbortController();
  preAborted.abort();
  assert.deepEqual(
    await probeWebGpuSupport({ navigator: makeDesktopNav(), wasm: makeGpuWasm(), signal: preAborted.signal }),
    { supported: false, reason: 'aborted' },
  );
  const inFlight = new AbortController();
  const pending = probeWebGpuSupport({
    navigator: makeDesktopNav(undefined, { gpu: { requestAdapter: () => new Promise(() => {}) } }),
    wasm: makeGpuWasm(),
    timeoutMs: 5_000,
    signal: inFlight.signal,
  });
  inFlight.abort();
  assert.deepEqual(await pending, { supported: false, reason: 'aborted' });
});

test('runtime confirms WebGPU offload silently via native logs, detects internal CPU fallback, and handles unconfirmed GPU honestly', async () => {
  const spec = makeManifestSpec();
  const manifestBytes = new TextEncoder().encode(JSON.stringify(spec.manifest));
  class OkManager {
    async getModelOrDownload() { return { async open() { return [new Blob([GGUF_BYTES])]; } }; }
  }

  // 1. Confirmed WebGPU offload with zero console output
  const consoleCalls = [];
  const origDebug = console.debug;
  const origLog = console.log;
  const origWarn = console.warn;
  const origError = console.error;
  console.debug = (...a) => consoleCalls.push(a);
  console.log = (...a) => consoleCalls.push(a);
  console.warn = (...a) => consoleCalls.push(a);
  console.error = (...a) => consoleCalls.push(a);
  const gpuEvents = [];
  const seenOpts = [];
  const seenParams = [];
  class ConfirmedGpuWllama {
    constructor(_paths, cfg) { this.cfg = cfg; seenOpts.push(cfg); }
    setCompat() {}
    async loadModel(_blobs, params) {
      seenParams.push(params);
      this.cfg.logger.debug('load_tensors: offloaded 29/29 layers to GPU');
    }
    async createChatCompletion({ onData }) {
      onData({ prompt_progress: { processed: 5, total: 10, cache: 0 } });
      onData({ prompt_progress: { processed: 10, total: 10, cache: 0 } });
      onData({ choices: [{ delta: { content: 'GPU ok' } }] });
    }
    async exit() {}
  }

  try {
    const rt = createBrowserLlmRuntime({
      _getModelSpec: () => spec,
      _ModelManagerClass: OkManager,
      _WllamaClass: ConfirmedGpuWllama,
      _digestFn: fakeDigest,
      _navigator: makeDesktopNav(),
      _wasm: makeGpuWasm(),
      onProgress: (e) => gpuEvents.push(e),
      fetchImpl: async () => makeStreamResponse(manifestBytes),
    });
    const status = await rt.load();
    assert.equal(status.resolvedDevice, 'webgpu');
    assert.equal(status.executionMode, 'webgpu');
    assert.equal(status.gpuOffloadedLayers, 29);
    assert.equal(status.gpuTotalLayers, 29);
    assert.equal(seenParams[0].n_gpu_layers, 999);
    assert.equal(seenParams[0].n_batch, 256);
    assert.equal(seenParams[0].n_ubatch, 256);
    assert.equal(seenOpts[0].suppressNativeLog, false);
    assert.match(gpuEvents.at(-1).message, /ready on WebGPU/);
    assert.equal(gpuEvents.at(-1).resolvedDevice, 'webgpu');

    gpuEvents.length = 0;
    let out = '';
    for await (const chunk of rt.chat([{ role: 'user', content: 'Hi' }])) out += chunk.delta;
    assert.equal(out, 'GPU ok');
    assert.match(gpuEvents[0].message, /Compiling WebGPU shaders & reading prompt…/);
    assert.equal(gpuEvents[0].firstGpuTurn, true);
    assert.equal(gpuEvents[0].resolvedDevice, 'webgpu');
    assert.ok(gpuEvents.some((e) => e.phase === 'prompt' && e.firstGpuTurn === true && /Reading prompt on WebGPU: 5 \/ 10 tokens \(50%\) — compiling shaders…/.test(e.message)));
    assert.ok(gpuEvents.some((e) => e.phase === 'generating' && /Generating response on WebGPU/.test(e.message)));
    assert.ok(gpuEvents.some((e) => e.phase === 'streaming' && /Generating response on WebGPU/.test(e.message)));
    assert.match(gpuEvents.at(-1).message, /ready on WebGPU/);

    gpuEvents.length = 0;
    for await (const _chunk of rt.chat([{ role: 'user', content: 'Again' }])) { /* drain */ }
    assert.match(gpuEvents[0].message, /Processing prompt on WebGPU…/);
    assert.equal(gpuEvents[0].firstGpuTurn, false);
    assert.ok(gpuEvents.some((e) => e.phase === 'prompt' && e.firstGpuTurn === false && /^Reading prompt on WebGPU: 5 \/ 10 tokens \(50%\)$/.test(e.message)));

    // Unload + reload resets first-turn shader hint
    await rt.unload();
    await rt.load();
    gpuEvents.length = 0;
    for await (const _chunk of rt.chat([{ role: 'user', content: 'Reloaded' }])) { /* drain */ }
    assert.equal(gpuEvents[0].firstGpuTurn, true);
    assert.match(gpuEvents[0].message, /Compiling WebGPU shaders & reading prompt…/);
    assert.equal(consoleCalls.length, 0, 'silent GPU log observer must never write to console');
  } finally {
    console.debug = origDebug;
    console.log = origLog;
    console.warn = origWarn;
    console.error = origError;
  }

  // 2. Clean 0/29 offload stays on CPU without retry; ggml_webgpu failures retry cleanly on CPU; both latch CPU
  for (const { logLine, expectRetry } of [
    { logLine: 'load_tensors: offloaded 0/29 layers to GPU', expectRetry: false },
    { logLine: 'ggml_webgpu: Failed to get a device: adapter lost', expectRetry: true },
    { logLine: 'ggml_webgpu: Device lost! Reason: 1, Message: OOM', expectRetry: true },
  ]) {
    const calls = [];
    let exits = 0;
    class InternalFallbackWllama {
      constructor(_paths, cfg) { this.cfg = cfg; }
      setCompat() {}
      async loadModel(_blobs, params) {
        calls.push(params.n_gpu_layers);
        if (params.n_gpu_layers > 0) this.cfg.logger.warn(logLine);
      }
      async exit() { exits += 1; }
    }
    const rt = createBrowserLlmRuntime({
      _getModelSpec: () => spec,
      _ModelManagerClass: OkManager,
      _WllamaClass: InternalFallbackWllama,
      _digestFn: fakeDigest,
      _navigator: makeDesktopNav(),
      _wasm: makeGpuWasm(),
      fetchImpl: async () => makeStreamResponse(manifestBytes),
    });
    const first = await rt.load();
    assert.equal(first.resolvedDevice, 'cpu');
    assert.equal(first.executionMode, 'cpu');
    if (expectRetry) assert.equal(exits, 1, `expected GPU worker disposal before retry for "${logLine}"`);
    await rt.unload();
    const second = await rt.load();
    assert.equal(second.resolvedDevice, 'cpu');
    assert.deepEqual(
      calls,
      expectRetry ? [999, 0, 0] : [999, 0],
      `expected CPU latch after "${logLine}"`,
    );
  }

  // 3. Unconfirmed WebGPU offload (no offload line emitted) reports honestly as webgpu-unconfirmed
  const unconfEvents = [];
  class SilentGpuWllama {
    setCompat() {}
    async loadModel() {}
    async createChatCompletion({ onData }) { onData({ choices: [{ delta: { content: 'ok' } }] }); }
    async exit() {}
  }
  const rtUnconf = createBrowserLlmRuntime({
    _getModelSpec: () => spec,
    _ModelManagerClass: OkManager,
    _WllamaClass: SilentGpuWllama,
    _digestFn: fakeDigest,
    _navigator: makeDesktopNav(),
    _wasm: makeGpuWasm(),
    onProgress: (e) => unconfEvents.push(e),
    fetchImpl: async () => makeStreamResponse(manifestBytes),
  });
  const unconfStatus = await rtUnconf.load();
  assert.equal(unconfStatus.resolvedDevice, 'webgpu-unconfirmed');
  assert.equal(unconfStatus.executionMode, 'webgpu');
  assert.equal(unconfStatus.gpuOffloadedLayers, null);
  assert.match(unconfEvents.at(-1).message, /WebGPU requested, unconfirmed/);
  unconfEvents.length = 0;
  for await (const _chunk of rtUnconf.chat([{ role: 'user', content: 'Hi' }])) { /* drain */ }
  assert.match(unconfEvents[0].message, /Preparing model & reading prompt locally…/);
  assert.equal(unconfEvents[0].firstGpuTurn, true);
  assert.equal(unconfEvents[0].resolvedDevice, 'webgpu-unconfirmed');

  unconfEvents.length = 0;
  for await (const _chunk of rtUnconf.chat([{ role: 'user', content: 'Warm' }])) { /* drain */ }
  assert.match(unconfEvents[0].message, /Processing prompt locally/);
  assert.equal(unconfEvents[0].firstGpuTurn, false);
  assert.equal(unconfEvents[0].resolvedDevice, 'webgpu-unconfirmed');

  // Aborting a first GPU turn before any visible token keeps the next turn marked firstGpuTurn: true
  const abortBeforeTokenEvents = [];
  let activeAbortCtrl = new AbortController();
  class AbortBeforeTokenWllama {
    constructor(_paths, cfg) { this.cfg = cfg; }
    setCompat() {}
    async loadModel(_blobs, params) {
      if (params.n_gpu_layers > 0) this.cfg.logger.debug('load_tensors: offloaded 29/29 layers to GPU');
    }
    async createChatCompletion({ onData, abortSignal }) {
      onData({ prompt_progress: { processed: 0, total: 10, cache: 0 } });
      activeAbortCtrl.abort();
      if (abortSignal?.aborted) throw Object.assign(new Error('Aborted'), { name: 'AbortError' });
    }
    async exit() {}
  }
  const rtAbortFirst = createBrowserLlmRuntime({
    _getModelSpec: () => spec,
    _ModelManagerClass: OkManager,
    _WllamaClass: AbortBeforeTokenWllama,
    _digestFn: fakeDigest,
    _navigator: makeDesktopNav(),
    _wasm: makeGpuWasm(),
    onProgress: (e) => abortBeforeTokenEvents.push(e),
    fetchImpl: async () => makeStreamResponse(manifestBytes),
  });
  await rtAbortFirst.load();
  abortBeforeTokenEvents.length = 0;
  await assert.rejects(async () => {
    for await (const _chunk of rtAbortFirst.chat([{ role: 'user', content: 'Hi' }], { signal: activeAbortCtrl.signal })) { /* drain */ }
  }, { name: 'AbortError' });
  assert.equal(abortBeforeTokenEvents[0].firstGpuTurn, true);
  abortBeforeTokenEvents.length = 0;
  activeAbortCtrl = new AbortController();
  await assert.rejects(async () => {
    for await (const _chunk of rtAbortFirst.chat([{ role: 'user', content: 'Retry' }], { signal: activeAbortCtrl.signal })) { /* drain */ }
  }, { name: 'AbortError' });
  assert.equal(abortBeforeTokenEvents[0].firstGpuTurn, true, 'aborted first GPU turn without visible tokens must not mark warm');
});

test('runtime retries once on CPU reusing verified blobs after GPU load failure, does not retry on abort, and latches CPU on GPU context/device loss', async () => {
  const spec = makeManifestSpec();
  const manifestBytes = new TextEncoder().encode(JSON.stringify(spec.manifest));

  // 1. GPU loadModel throws non-abort error -> disposes failed instance, retries ONCE on CPU reusing same blobs, no re-fetch, latches CPU
  let fetchCount = 0;
  let downloadCount = 0;
  let exits = 0;
  const loadCalls = [];
  class ReuseManager {
    async getModelOrDownload() {
      downloadCount += 1;
      return { async open() { return [new Blob([GGUF_BYTES])]; } };
    }
  }
  class RetryWllama {
    constructor(_paths, cfg) { this.cfg = cfg; }
    setCompat() {}
    async loadModel(blobs, params) {
      loadCalls.push({ nGpuLayers: params.n_gpu_layers, nBatch: params.n_batch, nUbatch: params.n_ubatch, suppressNativeLog: this.cfg.suppressNativeLog, blobRef: blobs[0] });
      if (params.n_gpu_layers > 0) throw new Error('WebGPU pipeline compile failed');
    }
    async exit() { exits += 1; }
  }
  const rtRetry = createBrowserLlmRuntime({
    _getModelSpec: () => spec,
    _ModelManagerClass: ReuseManager,
    _WllamaClass: RetryWllama,
    _digestFn: fakeDigest,
    _navigator: makeDesktopNav(),
    _wasm: makeGpuWasm(),
    fetchImpl: async () => { fetchCount += 1; return makeStreamResponse(manifestBytes); },
  });
  const status1 = await rtRetry.load();
  assert.equal(status1.resolvedDevice, 'cpu');
  assert.equal(fetchCount, 1);
  assert.equal(downloadCount, 1);
  assert.equal(exits, 1, 'failed GPU instance must be disposed before CPU retry');
  assert.equal(loadCalls.length, 2);
  assert.equal(loadCalls[0].nGpuLayers, 999);
  assert.equal(loadCalls[0].nBatch, 256);
  assert.equal(loadCalls[0].nUbatch, 256);
  assert.equal(loadCalls[0].suppressNativeLog, false);
  assert.equal(loadCalls[1].nGpuLayers, 0);
  assert.equal(loadCalls[1].nBatch, 64);
  assert.equal(loadCalls[1].nUbatch, 64);
  assert.equal(loadCalls[1].suppressNativeLog, true);
  assert.equal(loadCalls[0].blobRef, loadCalls[1].blobRef, 'CPU fallback must reuse the verified detached blobs');
  await rtRetry.unload();
  await rtRetry.load();
  assert.equal(loadCalls[2].nGpuLayers, 0, 'subsequent loads must stay latched on CPU');

  // 2. Abort during GPU loadModel throws AbortError without retrying on CPU
  const abortCtrl = new AbortController();
  const abortCalls = [];
  class AbortGpuWllama {
    setCompat() {}
    async loadModel(_blobs, params) {
      abortCalls.push(params.n_gpu_layers);
      abortCtrl.abort();
      throw Object.assign(new Error('Aborted'), { name: 'AbortError' });
    }
    async exit() {}
  }
  const rtAbort = createBrowserLlmRuntime({
    _getModelSpec: () => spec,
    _ModelManagerClass: ReuseManager,
    _WllamaClass: AbortGpuWllama,
    _digestFn: fakeDigest,
    _navigator: makeDesktopNav(),
    _wasm: makeGpuWasm(),
    fetchImpl: async () => makeStreamResponse(manifestBytes),
  });
  await assert.rejects(() => rtAbort.load({ signal: abortCtrl.signal }), { name: 'AbortError' });
  assert.deepEqual(abortCalls, [999]);

  // 3. unloadForContextLoss() on WebGPU latches CPU; on CPU does NOT disable GPU
  const ctxCalls = [];
  class ContextLossWllama {
    constructor(_paths, cfg) { this.cfg = cfg; }
    setCompat() {}
    async loadModel(_blobs, params) {
      ctxCalls.push(params.n_gpu_layers);
      if (params.n_gpu_layers > 0) this.cfg.logger.debug('load_tensors: offloaded 29/29 layers to GPU');
    }
    async exit() {}
  }
  const rtCtxGpu = createBrowserLlmRuntime({
    _getModelSpec: () => spec,
    _ModelManagerClass: ReuseManager,
    _WllamaClass: ContextLossWllama,
    _digestFn: fakeDigest,
    _navigator: makeDesktopNav(),
    _wasm: makeGpuWasm(),
    fetchImpl: async () => makeStreamResponse(manifestBytes),
  });
  await rtCtxGpu.load();
  await rtCtxGpu.unloadForContextLoss();
  await rtCtxGpu.load();
  assert.deepEqual(ctxCalls, [999, 0], 'context loss on WebGPU must latch CPU');

  let cpuCtxLoads = 0;
  let useGpuNow = false;
  const cpuCtxCalls = [];
  class CpuThenGpuWllama {
    constructor(_paths, cfg) { this.cfg = cfg; }
    setCompat() {}
    async loadModel(_blobs, params) {
      cpuCtxLoads += 1;
      cpuCtxCalls.push(params.n_gpu_layers);
      if (params.n_gpu_layers > 0) this.cfg.logger.debug('load_tensors: offloaded 29/29 layers to GPU');
    }
    async exit() {}
  }
  const rtCtxCpu = createBrowserLlmRuntime({
    _getModelSpec: () => spec,
    _ModelManagerClass: ReuseManager,
    _WllamaClass: CpuThenGpuWllama,
    _digestFn: fakeDigest,
    _navigator: {
      userAgent: DESKTOP_CHROME_UA,
      platform: 'MacIntel',
      maxTouchPoints: 0,
      get gpu() {
        return useGpuNow ? { requestAdapter: async () => ({ limits: { maxStorageBufferBindingSize: MIN_GPU_STORAGE_BUFFER_BYTES } }) } : undefined;
      },
    },
    _wasm: makeGpuWasm(),
    fetchImpl: async () => makeStreamResponse(manifestBytes),
  });
  assert.equal((await rtCtxCpu.load()).resolvedDevice, 'cpu');
  await rtCtxCpu.unloadForContextLoss();
  useGpuNow = true;
  assert.equal((await rtCtxCpu.load()).resolvedDevice, 'webgpu');
  assert.equal(cpuCtxLoads, 2);
  assert.deepEqual(cpuCtxCalls, [0, 999], 'context loss while on CPU must not disable WebGPU');

  // 4. Mid-chat WebGPU device loss or timeout tears down dead GPU instance to idle without emitting ready, and next load uses CPU without manual unload
  for (const fatalLog of [
    'ggml_webgpu: Device lost! Reason: 1, Message: OOM',
    'ggml_webgpu: event_synchronize timed out after 5000 ms',
  ]) {
    const midChatCalls = [];
    const midEvents = [];
    let midExits = 0;
    class MidChatLossWllama {
      constructor(_paths, cfg) { this.cfg = cfg; }
      setCompat() {}
      async loadModel(_blobs, params) {
        midChatCalls.push(params.n_gpu_layers);
        if (params.n_gpu_layers > 0) this.cfg.logger.debug('load_tensors: offloaded 29/29 layers to GPU');
      }
      async createChatCompletion({ onData }) {
        this.cfg.logger.error(fatalLog);
        onData({ choices: [{ delta: { content: 'hi' } }] });
      }
      async exit() { midExits += 1; }
    }
    const rtMid = createBrowserLlmRuntime({
      _getModelSpec: () => spec,
      _ModelManagerClass: ReuseManager,
      _WllamaClass: MidChatLossWllama,
      _digestFn: fakeDigest,
      _navigator: makeDesktopNav(),
      _wasm: makeGpuWasm(),
      onProgress: (e) => midEvents.push(e),
      fetchImpl: async () => makeStreamResponse(manifestBytes),
    });
    assert.equal((await rtMid.load()).resolvedDevice, 'webgpu');
    midEvents.length = 0;
    for await (const _chunk of rtMid.chat([{ role: 'user', content: 'Hi' }])) { /* drain */ }
    assert.equal(rtMid.getStatus().state, 'idle', `dead GPU instance must reset to idle after "${fatalLog}"`);
    assert.equal(midExits, 1);
    assert.equal(midEvents.some((e) => e.phase === 'ready'), false, 'must not emit ready after fatal GPU log');
    assert.equal((await rtMid.load()).resolvedDevice, 'cpu');
    assert.deepEqual(midChatCalls, [999, 0], `next load after "${fatalLog}" must use CPU without manual unload`);
  }

  // 5. Fatal non-abort GPU chat exception tears down dead GPU instance to idle without emitting ready, and next load uses CPU without manual unload
  const throwCalls = [];
  const throwEvents = [];
  let throwExits = 0;
  class ThrowChatGpuWllama {
    constructor(_paths, cfg) { this.cfg = cfg; }
    setCompat() {}
    async loadModel(_blobs, params) {
      throwCalls.push(params.n_gpu_layers);
      if (params.n_gpu_layers > 0) this.cfg.logger.debug('load_tensors: offloaded 29/29 layers to GPU');
    }
    async createChatCompletion() { throw new Error('(ABORT) dead'); }
    async exit() { throwExits += 1; }
  }
  const rtThrow = createBrowserLlmRuntime({
    _getModelSpec: () => spec,
    _ModelManagerClass: ReuseManager,
    _WllamaClass: ThrowChatGpuWllama,
    _digestFn: fakeDigest,
    _navigator: makeDesktopNav(),
    _wasm: makeGpuWasm(),
    onProgress: (e) => throwEvents.push(e),
    fetchImpl: async () => makeStreamResponse(manifestBytes),
  });
  assert.equal((await rtThrow.load()).resolvedDevice, 'webgpu');
  throwEvents.length = 0;
  await assert.rejects(async () => {
    for await (const _chunk of rtThrow.chat([{ role: 'user', content: 'Hi' }])) { /* drain */ }
  }, /dead/);
  assert.equal(rtThrow.getStatus().state, 'idle');
  assert.equal(throwExits, 1);
  assert.equal(throwEvents.some((e) => e.phase === 'ready'), false);
  assert.equal((await rtThrow.load()).resolvedDevice, 'cpu');
  assert.deepEqual(throwCalls, [999, 0]);

  // 6. Load emitting both layer offload and ggml_webgpu Device error disposes GPU instance and retries cleanly on CPU
  const mixedCalls = [];
  let mixedExits = 0;
  class MixedLoadWllama {
    constructor(_paths, cfg) { this.cfg = cfg; }
    setCompat() {}
    async loadModel(_blobs, params) {
      mixedCalls.push(params.n_gpu_layers);
      if (params.n_gpu_layers > 0) {
        this.cfg.logger.debug('load_tensors: offloaded 29/29 layers to GPU');
        this.cfg.logger.error('ggml_webgpu: Device error! Reason: 1, Message: fault');
      }
    }
    async exit() { mixedExits += 1; }
  }
  const rtMixed = createBrowserLlmRuntime({
    _getModelSpec: () => spec,
    _ModelManagerClass: ReuseManager,
    _WllamaClass: MixedLoadWllama,
    _digestFn: fakeDigest,
    _navigator: makeDesktopNav(),
    _wasm: makeGpuWasm(),
    fetchImpl: async () => makeStreamResponse(manifestBytes),
  });
  const mixedStatus = await rtMixed.load();
  assert.equal(mixedStatus.resolvedDevice, 'cpu');
  assert.equal(mixedExits, 1);
  assert.deepEqual(mixedCalls, [999, 0]);

  // 7. rt.abort() while GPU loadModel is hung disposes initializingInstance immediately
  let hungExits = 0;
  let hungWorkerAlive = true;
  let markLoadStarted = null;
  const loadStarted = new Promise((r) => { markLoadStarted = r; });
  class HungGpuWllama {
    setCompat() {}
    loadModel() {
      markLoadStarted();
      return new Promise((_res, rej) => { this._reject = rej; });
    }
    async exit() {
      hungExits += 1;
      hungWorkerAlive = false;
      this._reject?.(new Error('terminated'));
    }
  }
  const rtHung = createBrowserLlmRuntime({
    _getModelSpec: () => spec,
    _ModelManagerClass: ReuseManager,
    _WllamaClass: HungGpuWllama,
    _digestFn: fakeDigest,
    _navigator: makeDesktopNav(),
    _wasm: makeGpuWasm(),
    fetchImpl: async () => makeStreamResponse(manifestBytes),
  });
  const hungPromise = rtHung.load();
  await loadStarted;
  rtHung.abort();
  await assert.rejects(() => hungPromise, { name: 'AbortError' });
  assert.ok(hungExits >= 1);
  assert.equal(hungWorkerAlive, false);

  // 8. Early stop/unload/context-loss/signal before Wllama creates its worker proxy must still terminate the worker once created
  for (const trigger of ['abort', 'unload', 'context-loss', 'signal']) {
    let workerAlive = false;
    let releaseCreateProxy = null;
    let markEarlyEntered = null;
    const earlyEntered = new Promise((r) => { markEarlyEntered = r; });
    class DelayedProxyWllama {
      setCompat() {}
      async loadModel() {
        markEarlyEntered();
        await new Promise((r) => { releaseCreateProxy = r; });
        workerAlive = true;
      }
      async exit() {
        if (workerAlive) workerAlive = false;
      }
    }
    const callerCtrl = new AbortController();
    const rtEarly = createBrowserLlmRuntime({
      _getModelSpec: () => spec,
      _ModelManagerClass: ReuseManager,
      _WllamaClass: DelayedProxyWllama,
      _digestFn: fakeDigest,
      _navigator: makeDesktopNav(),
      _wasm: makeGpuWasm(),
      fetchImpl: async () => makeStreamResponse(manifestBytes),
    });
    const loadPromise = rtEarly.load({ signal: callerCtrl.signal });
    await earlyEntered;
    if (trigger === 'abort') rtEarly.abort();
    else if (trigger === 'unload') void rtEarly.unload();
    else if (trigger === 'context-loss') void rtEarly.unloadForContextLoss();
    else callerCtrl.abort();
    releaseCreateProxy();
    if (trigger === 'abort' || trigger === 'signal') {
      await assert.rejects(() => loadPromise, { name: 'AbortError' });
    } else {
      await assert.rejects(() => loadPromise, /request aborted/i);
    }
    assert.equal(workerAlive, false, `early ${trigger} must not leak Wllama worker created after abort`);
  }
});

test('formatCacheBytes and inspectModelCache match Wllama SHA-1 OPFS keys safely without creating directories', async () => {
  assert.equal(formatCacheBytes(0), '0 MB');
  assert.equal(formatCacheBytes(512), '512 B');
  assert.equal(formatCacheBytes(2048), '2 KB');
  assert.equal(formatCacheBytes(5 * 1024 * 1024), '5.0 MB');
  assert.equal(formatCacheBytes(50 * 1024 * 1024), '50 MB');
  assert.equal(formatCacheBytes(1107411424), '1.03 GB');

  // Missing APIs fail safe
  assert.deepEqual(
    await inspectModelCache({ storage: null, cryptoSubtle: null }),
    { supported: false, bytes: 0, shardCount: 0, hasCache: false, complete: false },
  );

  // Missing OPFS cache dir returns supported/empty without requesting creation
  let requestedCreate = null;
  const noCacheStorage = {
    async getDirectory() {
      return {
        async getDirectoryHandle(name, opts) {
          assert.equal(name, 'cache');
          requestedCreate = opts?.create;
          throw Object.assign(new Error('missing'), { name: 'NotFoundError' });
        },
      };
    },
  };
  const sha1 = async (algo, data) => {
    assert.equal(algo, 'SHA-1');
    const { createHash } = await import('node:crypto');
    const buf = createHash('sha1').update(new Uint8Array(data)).digest();
    return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  };
  assert.deepEqual(
    await inspectModelCache({ storage: noCacheStorage, cryptoSubtle: { digest: sha1 } }),
    { supported: true, bytes: 0, shardCount: 0, hasCache: false, complete: false },
  );
  assert.equal(requestedCreate, false);

  // Populated cache counts only current Qwen3 + retired LFM shard files
  const keyFor = async (url) => {
    const digest = await sha1('SHA-1', new TextEncoder().encode(url));
    const hex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
    return `${hex}_${url.split('/').pop()}`;
  };
  const qwenShard1 = `${MODELS_BASE_URL}/${DEFAULT_MODEL_ID}/${MODEL_CATALOG[0].manifest.shards[0].file}`;
  const retiredShard1 = RETIRED_MODEL_SHARD_URLS[0];
  const k1 = await keyFor(qwenShard1);
  const k2 = await keyFor(retiredShard1);
  const entries = [
    [k1, { kind: 'file', getFile: async () => ({ size: 1000 }) }],
    [k2, { kind: 'file', getFile: async () => ({ size: 2500 }) }],
    [`__metadata__${k1}`, { kind: 'file', getFile: async () => ({ size: 999 }) }],
    ['unrelated_file.bin', { kind: 'file', getFile: async () => ({ size: 9999 }) }],
    [k1, { kind: 'directory', getFile: async () => ({ size: 8888 }) }],
  ];
  const populatedStorage = {
    async getDirectory() {
      return {
        async getDirectoryHandle() {
          return { async *entries() { for (const pair of entries) yield pair; } };
        },
      };
    },
  };
  assert.deepEqual(
    await inspectModelCache({ storage: populatedStorage, cryptoSubtle: { digest: sha1 } }),
    { supported: true, bytes: 3500, shardCount: 2, hasCache: true, complete: false },
  );

  // Retired-only shards report complete: false while still counting toward bytes/shardCount
  const retiredOnlyEntries = [[k2, { kind: 'file', getFile: async () => ({ size: 2500 }) }]];
  const retiredOnlyStorage = {
    async getDirectory() {
      return { async getDirectoryHandle() { return { async *entries() { for (const pair of retiredOnlyEntries) yield pair; } }; } };
    },
  };
  assert.deepEqual(
    await inspectModelCache({ storage: retiredOnlyStorage, cryptoSubtle: { digest: sha1 } }),
    { supported: true, bytes: 2500, shardCount: 1, hasCache: true, complete: false },
  );

  // All 16 current shards meeting manifest totalBytes report complete: true
  const spec = MODEL_CATALOG[0];
  const fullEntries = [];
  for (const s of spec.manifest.shards) {
    const key = await keyFor(`${MODELS_BASE_URL}/${DEFAULT_MODEL_ID}/${s.file}`);
    fullEntries.push([key, { kind: 'file', getFile: async () => ({ size: s.bytes }) }]);
  }
  const fullStorage = {
    async getDirectory() {
      return { async getDirectoryHandle() { return { async *entries() { for (const pair of fullEntries) yield pair; } }; } };
    },
  };
  assert.deepEqual(
    await inspectModelCache({ storage: fullStorage, cryptoSubtle: { digest: sha1 } }),
    { supported: true, bytes: spec.manifest.totalBytes, shardCount: spec.manifest.shardCount, hasCache: true, complete: true },
  );

  // Unexpected storage errors return unsupported
  const errorStorage = {
    async getDirectory() { throw new Error('permission denied'); },
  };
  assert.deepEqual(
    await inspectModelCache({ storage: errorStorage, cryptoSubtle: { digest: sha1 } }),
    { supported: false, bytes: 0, shardCount: 0, hasCache: false, complete: false },
  );
});
