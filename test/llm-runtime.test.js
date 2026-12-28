import assert from 'node:assert/strict';
import test from 'node:test';

import { MODEL_CATALOG, MODELS_BASE_URL } from '../src/llm/catalog.js';
import { sha256Hex } from '../src/llm/integrity.js';
import {
  MAX_MANIFEST_BYTES,
  createBrowserLlmRuntime,
} from '../src/llm/runtime.js';

function makeGgufBytes(payload = []) {
  return new Uint8Array([0x47, 0x47, 0x55, 0x46, ...payload]);
}

function makeDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function makeMirrorFixture(modelId = 'test-model') {
  const shard1Bytes = makeGgufBytes([1, 2, 3, 4]);
  const shard2Bytes = makeGgufBytes([5, 6, 7, 8, 9]);
  const h1 = await sha256Hex(shard1Bytes);
  const h2 = await sha256Hex(shard2Bytes);
  const manifest = {
    schemaVersion: 1,
    sourceFile: 'Test-Q4_K_M.gguf',
    arch: 'qwen3',
    ggufVersion: 3,
    totalTensors: 2,
    totalBytes: shard1Bytes.byteLength + shard2Bytes.byteLength,
    shardCount: 2,
    firstShard: 'Test-Q4_K_M-00001-of-00002.gguf',
    shards: [
      {
        index: 1,
        file: 'Test-Q4_K_M-00001-of-00002.gguf',
        bytes: shard1Bytes.byteLength,
        sha256: h1,
      },
      {
        index: 2,
        file: 'Test-Q4_K_M-00002-of-00002.gguf',
        bytes: shard2Bytes.byteLength,
        sha256: h2,
      },
    ],
  };
  const manifestRaw = JSON.stringify(manifest);
  const manifestSha256 = await sha256Hex(manifestRaw);
  const spec = {
    id: modelId,
    name: 'Test Fixture Model',
    manifestUrl: `${MODELS_BASE_URL}/${modelId}/manifest.json`,
    manifestSha256,
    manifest,
  };
  return { shard1Bytes, shard2Bytes, manifest, manifestRaw, manifestSha256, spec };
}

function makeJsonResponse(text, { status = 200, headers = {} } = {}) {
  const bytes = new TextEncoder().encode(text);
  const headerMap = new Map(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v)]));
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: {
      get: (name) => headerMap.get(String(name).toLowerCase()) ?? null,
    },
    body: new ReadableStream({
      start(controller) {
        controller.enqueue(bytes);
        controller.close();
      },
    }),
    async arrayBuffer() {
      return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    },
  };
}

test('1. createBrowserLlmRuntime rejects custom wasmUrl/compatWasmUrl overrides and locks Wllama to same-origin main + compat WASM', async () => {
  assert.throws(
    () => createBrowserLlmRuntime({ wasmUrl: 'https://d1cnhgeb5miioy.cloudfront.net/wllama.wasm' }),
    /Custom wasmUrl overrides are not allowed/,
  );
  assert.throws(
    () => createBrowserLlmRuntime({ wasmUrl: '' }),
    /Custom wasmUrl overrides are not allowed/,
  );
  assert.throws(
    () => createBrowserLlmRuntime({ compatWasmUrl: 'https://cdn.jsdelivr.net/npm/@wllama/wllama-compat@4.1.0/wasm/wllama.wasm' }),
    /Custom compatWasmUrl overrides are not allowed/,
  );

  let receivedPathConfig = null;
  let compatCalls = [];
  class FakeWllama {
    constructor(pathConfig) {
      receivedPathConfig = pathConfig;
    }
    setCompat(val) {
      compatCalls.push(val);
    }
    async loadModel() {}
    async exit() {}
  }

  const runtime = createBrowserLlmRuntime({ _WllamaClass: FakeWllama });
  await runtime.load({ localModelBlobs: [new Blob([makeGgufBytes([1, 2, 3, 4])])] });
  assert.ok(receivedPathConfig && typeof receivedPathConfig.default === 'string');
  assert.match(receivedPathConfig.default, /wllama\.wasm$/);
  assert.equal(compatCalls.length, 1);
  assert.equal(typeof compatCalls[0], 'object');
  assert.ok(compatCalls[0] && typeof compatCalls[0].wasm === 'string');
  assert.match(compatCalls[0].wasm, /@wllama\/wllama-compat\/wasm\/wllama\.wasm$|wllama\.wasm$/);
  assert.equal(/cdn\.jsdelivr\.net|huggingface\.co/i.test(compatCalls[0].wasm), false);
  await runtime.unload();
});

test('2. immediate controller.abort() and unloadForContextLoss() cancel pending load and exit initializing instance at most once', async () => {
  let fetchCalled = 0;
  let wllamaConstructed = 0;

  class NeverConstructWllama {
    constructor() {
      wllamaConstructed += 1;
    }
    setCompat() {}
    async loadModel() {}
    async exit() {}
  }

  const runtime1 = createBrowserLlmRuntime({
    _WllamaClass: NeverConstructWllama,
    fetchImpl: async () => {
      fetchCalled += 1;
      return makeJsonResponse('{}');
    },
  });

  // Immediate controller.abort() right after calling load()
  const ac = new AbortController();
  const loadPromise1 = runtime1.load({
    localModelBlobs: [new Blob([makeGgufBytes([1, 2, 3, 4])])],
    signal: ac.signal,
  });
  ac.abort();
  await assert.rejects(() => loadPromise1, { name: 'AbortError' });
  assert.equal(runtime1.getStatus().state, 'idle');
  assert.equal(wllamaConstructed, 0);
  assert.equal(fetchCalled, 0);

  // Immediate unloadForContextLoss() right after calling load()
  const loadPromise2 = runtime1.load({
    localModelBlobs: [new Blob([makeGgufBytes([1, 2, 3, 4])])],
  });
  await runtime1.unloadForContextLoss();
  await assert.rejects(() => loadPromise2, { name: 'AbortError' });
  assert.equal(runtime1.getStatus().state, 'idle');
  assert.equal(wllamaConstructed, 0);

  // unloadForContextLoss() while wllama.loadModel() is still pending
  const loadModelStarted = makeDeferred();
  const loadModelGate = makeDeferred();
  let exitCount = 0;

  class PendingLoadWllama {
    setCompat() {}
    async loadModel() {
      loadModelStarted.resolve();
      await loadModelGate.promise;
    }
    async exit() {
      exitCount += 1;
    }
  }

  const runtime2 = createBrowserLlmRuntime({ _WllamaClass: PendingLoadWllama });
  const pendingLoad = runtime2.load({
    localModelBlobs: [new Blob([makeGgufBytes([1, 2, 3, 4])])],
  });
  await loadModelStarted.promise;

  // Context loss must synchronously invoke exit() on the initializing instance
  const contextLossPromise = runtime2.unloadForContextLoss();
  assert.equal(exitCount, 1);
  assert.equal(runtime2.getStatus().state, 'idle');
  await contextLossPromise;

  // Release loadModel — load must reject with AbortError, never become ready, and never call exit() a second time
  loadModelGate.resolve();
  await assert.rejects(() => pendingLoad, { name: 'AbortError' });
  assert.equal(exitCount, 1);
  assert.equal(runtime2.getStatus().state, 'idle');

  // Pre-proxy cancellation: getWorkerResources() throws AbortError before proxy creation
  const prepStarted = makeDeferred();
  const prepGate = makeDeferred();
  let preProxyCreated = false;
  let preProxyResourcesThrew = false;

  class PreProxyCancelWllama {
    constructor() {
      this.proxy = null;
      this._loaded = false;
    }
    setCompat() {}
    getWorkerResources() {
      return { wasmPath: '/assets/wllama.wasm', compat: false };
    }
    isModelLoaded() {
      return Boolean(this.proxy) && this._loaded;
    }
    async loadModel() {
      prepStarted.resolve();
      await prepGate.promise;
      try {
        this.getWorkerResources();
      } catch (err) {
        preProxyResourcesThrew = true;
        throw err;
      }
      preProxyCreated = true;
      this.proxy = { live: true };
      this._loaded = true;
    }
    async exit() {
      this.proxy = null;
      this._loaded = false;
    }
  }

  let lastPreProxyInst = null;
  const TrackingPreProxy = class extends PreProxyCancelWllama {
    constructor(...args) {
      super(...args);
      lastPreProxyInst = this;
    }
  };
  const runtime3 = createBrowserLlmRuntime({ _WllamaClass: TrackingPreProxy });
  const pPreProxy = runtime3.load({
    localModelBlobs: [new Blob([makeGgufBytes([1, 2, 3, 4])])],
  });
  await prepStarted.promise;
  await runtime3.unloadForContextLoss();
  prepGate.resolve();
  await assert.rejects(() => pPreProxy, { name: 'AbortError' });
  assert.equal(preProxyResourcesThrew, true, 'getWorkerResources must abort before proxy creation');
  assert.equal(preProxyCreated, false, 'proxy must not be created after cancellation');
  assert.equal(lastPreProxyInst.isModelLoaded(), false);
  assert.equal(runtime3.getStatus().state, 'idle');

  // Late-proxy cleanup (no getWorkerResources): both unloadForContextLoss() and superseding load()
  const instances = [];
  let lateStarted = makeDeferred();
  let lateGate = makeDeferred();
  class LateProxyWllama {
    constructor() {
      this.proxy = null;
      this._loaded = false;
      this.exits = 0;
      instances.push(this);
    }
    setCompat() {}
    isModelLoaded() {
      return Boolean(this.proxy) && this._loaded;
    }
    async loadModel() {
      if (instances.length === 1 || instances.length === 2) {
        lateStarted.resolve();
        await lateGate.promise;
      }
      this.proxy = { live: true };
      this._loaded = true;
    }
    async exit() {
      this.exits += 1;
      this.proxy = null;
      this._loaded = false;
    }
  }

  const runtime4 = createBrowserLlmRuntime({ _WllamaClass: LateProxyWllama });
  const pLate1 = runtime4.load({ localModelBlobs: [new Blob([makeGgufBytes([1, 2, 3, 4])])] });
  await lateStarted.promise;
  await runtime4.unloadForContextLoss();
  assert.equal(instances[0].exits, 1, 'initial pre-proxy exit must run during teardown');
  lateGate.resolve();
  await assert.rejects(() => pLate1, { name: 'AbortError' });
  assert.equal(instances[0].exits, 2, 'post-settlement exit must clean up late-created proxy');
  assert.equal(instances[0].proxy, null);
  assert.equal(instances[0].isModelLoaded(), false);
  assert.equal(runtime4.getStatus().state, 'idle');

  // Superseding load() also cleans up late-created proxy on the superseded instance
  lateStarted = makeDeferred();
  lateGate = makeDeferred();
  const pLate2 = runtime4.load({ localModelBlobs: [new Blob([makeGgufBytes([1, 2, 3, 4])])] });
  await lateStarted.promise;
  const pSupersede = runtime4.load({ localModelBlobs: [new Blob([makeGgufBytes([5, 6, 7, 8])])] });
  assert.equal(instances[1].exits, 1, 'superseding load must run initial pre-proxy exit');
  lateGate.resolve();
  await assert.rejects(() => pLate2, { name: 'AbortError' });
  const supersedeStatus = await pSupersede;
  assert.equal(supersedeStatus.state, 'ready');
  assert.equal(instances[1].exits, 2, 'superseded late proxy must be exited post-settlement');
  assert.equal(instances[1].proxy, null);
  assert.equal(instances[1].isModelLoaded(), false);
  await runtime4.unload();
});

test('3. concurrent load() synchronously aborts the first load signal before awaiting', async () => {
  const fixture = await makeMirrorFixture('concurrent-model');
  const fetchSignals = [];
  const firstFetchReached = makeDeferred();

  class FakeModelManager {
    async getModelOrDownload() {
      return {
        async open() {
          return [new Blob([fixture.shard1Bytes]), new Blob([fixture.shard2Bytes])];
        },
        async remove() {},
      };
    }
  }
  class FakeWllama {
    setCompat() {}
    async loadModel() {}
    async exit() {}
  }

  const runtime = createBrowserLlmRuntime({
    _WllamaClass: FakeWllama,
    _ModelManagerClass: FakeModelManager,
    _getModelSpec: () => fixture.spec,
    fetchImpl: async (_url, init) => {
      fetchSignals.push(init.signal);
      if (fetchSignals.length === 1) {
        firstFetchReached.resolve();
        // Hang until aborted
        await new Promise((resolve) => {
          if (init.signal.aborted) return resolve();
          init.signal.addEventListener('abort', resolve, { once: true });
        });
        const err = new Error('aborted');
        err.name = 'AbortError';
        throw err;
      }
      return makeJsonResponse(fixture.manifestRaw);
    },
  });

  const p1 = runtime.load({ modelId: fixture.spec.id });
  await firstFetchReached.promise;
  assert.equal(fetchSignals[0].aborted, false);

  // Calling load() a second time must abort p1's signal synchronously before returning its Promise
  const p2 = runtime.load({ modelId: fixture.spec.id });
  assert.equal(fetchSignals[0].aborted, true);

  await assert.rejects(() => p1, { name: 'AbortError' });
  const status = await p2;
  assert.equal(status.state, 'ready');
  assert.equal(status.modelId, fixture.spec.id);
  await runtime.unload();
});

test('4. failed shard download aborts sibling loadController while preserving original error and suppressing stale progress', async () => {
  const fixture = await makeMirrorFixture('fail-sibling');
  let capturedSignal = null;
  let capturedProgressCallback = null;
  const progressEvents = [];

  class FailingDownloadModelManager {
    async getModelOrDownload(_source, opts) {
      capturedSignal = opts.signal;
      capturedProgressCallback = opts.progressCallback;
      opts.progressCallback({ loaded: 10, total: 100 });
      throw new Error('Shard download failed with HTTP 503');
    }
  }
  class FakeWllama {
    setCompat() {}
    async loadModel() {}
    async exit() {}
  }

  const runtime = createBrowserLlmRuntime({
    onProgress: (evt) => progressEvents.push(evt),
    _WllamaClass: FakeWllama,
    _ModelManagerClass: FailingDownloadModelManager,
    _getModelSpec: () => fixture.spec,
    fetchImpl: async () => makeJsonResponse(fixture.manifestRaw),
  });

  await assert.rejects(
    () => runtime.load({ modelId: fixture.spec.id }),
    /HTTP 503/,
  );

  assert.ok(capturedSignal, 'download should receive loadController signal');
  assert.equal(capturedSignal.aborted, true, 'failed download must abort sibling loadController');
  assert.equal(runtime.getStatus().state, 'error');
  assert.equal(runtime.getStatus().lastError, 'HTTP 503');

  const countBeforeStale = progressEvents.length;
  // Simulate late sibling shard progress callback after failure
  capturedProgressCallback({ loaded: 80, total: 100 });
  assert.equal(progressEvents.length, countBeforeStale, 'stale progress callbacks must be suppressed');

  // Multi-peer cache-write drain test: shard 1 fails HTTP 503 while 5 peers pause mid-write
  async function runPeerDrainScenario(mode) {
    const drainFixture = await makeMirrorFixture(`peer-drain-${mode}`);
    const peerRelease = makeDeferred();
    const peersStarted = makeDeferred();
    let startedPeers = 0;
    let storedFiles = [];
    let clearCalls = 0;
    let fetchCalls = 0;
    let lastSignal = null;
    const drainProgressEvents = [];
    let lateProgressCb = null;

    class MultiPeerModelManager {
      constructor() {
        this.cacheManager = {
          download: async (url, opts) => {
            if (url.endsWith('-00001-of-00002.gguf') || url === 'shard-1') {
              await peersStarted.promise;
              throw new Error('HTTP 503');
            }
            startedPeers += 1;
            if (startedPeers === 5) peersStarted.resolve();
            await peerRelease.promise;
            storedFiles.push({ name: url, size: 8, metadata: { originalSize: 8, originalURL: url } });
          },
          list: async () => storedFiles,
          clear: async () => {
            clearCalls += 1;
            storedFiles = [];
          },
        };
      }
      async getModels() {
        return [];
      }
      async getModelOrDownload(_source, opts) {
        lastSignal = opts.signal;
        lateProgressCb = opts.progressCallback;
        const urls = ['shard-1', 'shard-2', 'shard-3', 'shard-4', 'shard-5', 'shard-6'];
        await Promise.all(urls.map((u) => this.cacheManager.download(u, opts)));
        return {
          async open() {
            return [new Blob([drainFixture.shard1Bytes]), new Blob([drainFixture.shard2Bytes])];
          },
          async remove() {},
        };
      }
      async clear() {
        clearCalls += 1;
        storedFiles = [];
      }
    }

    const drainRuntime = createBrowserLlmRuntime({
      onProgress: (evt) => drainProgressEvents.push(evt),
      _WllamaClass: FakeWllama,
      _ModelManagerClass: MultiPeerModelManager,
      _getModelSpec: () => drainFixture.spec,
      fetchImpl: async () => {
        fetchCalls += 1;
        return makeJsonResponse(drainFixture.manifestRaw);
      },
    });

    await assert.rejects(
      () => drainRuntime.load({ modelId: drainFixture.spec.id }),
      /HTTP 503/,
    );
    assert.equal(lastSignal.aborted, true, 'sibling abort signal must fire on shard 1 failure');
    assert.equal(drainRuntime.getStatus().state, 'error');
    const progCount = drainProgressEvents.length;
    lateProgressCb({ loaded: 50, total: 100 });
    assert.equal(drainProgressEvents.length, progCount);

    if (mode === 'clear') {
      const clearPromise = drainRuntime.clearCache();
      await Promise.resolve();
      await Promise.resolve();
      assert.equal(clearCalls, 0, 'clearCache must wait for all 5 in-flight peer writes');
      peerRelease.resolve();
      const afterClear = await clearPromise;
      assert.equal(clearCalls, 1, 'clearCache must clear once (no double clear)');
      assert.equal(afterClear.fileCount, 0);
      assert.equal(afterClear.totalBytes, 0);
    } else {
      const fetchCallsBeforeRetry = fetchCalls;
      const retryPromise = drainRuntime.load({ modelId: drainFixture.spec.id });
      await Promise.resolve();
      await Promise.resolve();
      assert.equal(fetchCalls, fetchCallsBeforeRetry, 'retry load must wait for all 5 peer writes before fetching manifest');
      peerRelease.resolve();
      await assert.rejects(() => retryPromise, /HTTP 503/);
      assert.equal(fetchCalls, fetchCallsBeforeRetry + 1);
    }
  }

  await runPeerDrainScenario('clear');
  await runPeerDrainScenario('retry');
});

test('5. mirror download strips OPFS WeakMap identity, evicts on mismatch, and surfaces remove() errors', async () => {
  const fixture = await makeMirrorFixture('opfs-strip');
  const opfsFilePaths = new WeakMap();
  const rawBlob1 = new Blob([fixture.shard1Bytes]);
  const rawBlob2 = new Blob([fixture.shard2Bytes]);
  opfsFilePaths.set(rawBlob1, ['cache', 'shard1-key']);
  opfsFilePaths.set(rawBlob2, ['cache', 'shard2-key']);

  let loadedBlobs = null;
  class InspectingWllama {
    setCompat() {}
    async loadModel(blobs) {
      loadedBlobs = blobs;
    }
    async exit() {}
  }
  class OpfsModelManager {
    async getModelOrDownload() {
      return {
        async open() {
          return [rawBlob1, rawBlob2];
        },
        async remove() {},
      };
    }
  }

  const runtime = createBrowserLlmRuntime({
    _WllamaClass: InspectingWllama,
    _ModelManagerClass: OpfsModelManager,
    _getModelSpec: () => fixture.spec,
    fetchImpl: async () => makeJsonResponse(fixture.manifestRaw),
  });

  const status = await runtime.load({ modelId: fixture.spec.id });
  assert.equal(status.state, 'ready');
  assert.equal(loadedBlobs.length, 2);
  assert.notEqual(loadedBlobs[0], rawBlob1);
  assert.notEqual(loadedBlobs[1], rawBlob2);
  assert.equal(opfsFilePaths.get(loadedBlobs[0]), undefined);
  assert.equal(opfsFilePaths.get(loadedBlobs[1]), undefined);
  assert.deepEqual(new Uint8Array(await loadedBlobs[0].arrayBuffer()), fixture.shard1Bytes);
  assert.deepEqual(new Uint8Array(await loadedBlobs[1].arrayBuffer()), fixture.shard2Bytes);
  await runtime.unload();

  // Mismatch evicts via model.remove() and surfaces remove() error in thrown message
  let removeCalls = 0;
  const corruptShard2 = makeGgufBytes([9, 9, 9, 9, 9]);
  class CorruptModelManager {
    async getModelOrDownload() {
      return {
        async open() {
          return [new Blob([fixture.shard1Bytes]), new Blob([corruptShard2])];
        },
        async remove() {
          removeCalls += 1;
          throw new Error('OPFS remove locked');
        },
      };
    }
  }

  const runtime2 = createBrowserLlmRuntime({
    _WllamaClass: InspectingWllama,
    _ModelManagerClass: CorruptModelManager,
    _getModelSpec: () => fixture.spec,
    fetchImpl: async () => makeJsonResponse(fixture.manifestRaw),
  });

  await assert.rejects(
    () => runtime2.load({ modelId: fixture.spec.id }),
    /SHA-256 mismatch.*failed to evict corrupt cache: OPFS remove locked/,
  );
  assert.equal(removeCalls, 1);

  // Delayed open() failure after unloadForContextLoss() must NOT call remove()
  const openStarted = makeDeferred();
  const openRejectGate = makeDeferred();
  let canceledRemoveCalls = 0;
  class DelayedOpenFailManager {
    async getModelOrDownload() {
      return {
        async open() {
          openStarted.resolve();
          await openRejectGate.promise;
          throw new Error('late OPFS read error');
        },
        async remove() {
          canceledRemoveCalls += 1;
        },
      };
    }
  }
  const runtime3 = createBrowserLlmRuntime({
    _WllamaClass: InspectingWllama,
    _ModelManagerClass: DelayedOpenFailManager,
    _getModelSpec: () => fixture.spec,
    fetchImpl: async () => makeJsonResponse(fixture.manifestRaw),
  });
  const pCanceledOpen = runtime3.load({ modelId: fixture.spec.id });
  await openStarted.promise;
  await runtime3.unloadForContextLoss();
  openRejectGate.resolve();
  await assert.rejects(() => pCanceledOpen, { name: 'AbortError' });
  assert.equal(canceledRemoveCalls, 0, 'cancelled load must not evict replacement cache files');
});

test('6. localModelBlobs snapshots input array synchronously and rejects bad GGUF magic on shard 2', async () => {
  let loadedBlobs = null;
  class FakeWllama {
    setCompat() {}
    async loadModel(blobs) {
      loadedBlobs = blobs;
    }
    async exit() {}
  }

  const runtime = createBrowserLlmRuntime({ _WllamaClass: FakeWllama });
  const good1 = new Blob([makeGgufBytes([1, 2, 3, 4])]);
  const good2 = new Blob([makeGgufBytes([5, 6, 7, 8])]);
  const inputBlobs = [good1, good2];

  const loadPromise = runtime.load({ localModelBlobs: inputBlobs });
  // Mutate caller's array synchronously right after invoking load()
  inputBlobs[0] = new Blob([new Uint8Array([0, 0, 0, 0])]);
  inputBlobs.length = 0;

  const status = await loadPromise;
  assert.equal(status.state, 'ready');
  assert.equal(loadedBlobs.length, 2);
  assert.notEqual(loadedBlobs[0], good1);
  assert.notEqual(loadedBlobs[1], good2);
  await runtime.unload();

  // Reject bad GGUF magic on shard 2
  const badShard2 = new Blob([new Uint8Array([0x46, 0x41, 0x49, 0x4c, 1, 2])]);
  await assert.rejects(
    () => runtime.load({ localModelBlobs: [good1, badShard2] }),
    /Local GGUF header validation failed on shard 2/,
  );
  assert.equal(runtime.getStatus().state, 'error');

  // Out-of-order local split File objects must be sorted ascending before slicing
  const shard1Bytes = makeGgufBytes([11, 22, 33, 44]);
  const shard2Bytes = makeGgufBytes([55, 66, 77, 88]);
  const shardFile1 = new File([shard1Bytes], 'demo-00001-of-00002.gguf');
  const shardFile2 = new File([shard2Bytes], 'demo-00002-of-00002.gguf');
  const sortedStatus = await runtime.load({ localModelBlobs: [shardFile2, shardFile1] });
  assert.equal(sortedStatus.state, 'ready');
  assert.equal(loadedBlobs.length, 2);
  assert.deepEqual(new Uint8Array(await loadedBlobs[0].arrayBuffer()), shard1Bytes);
  assert.deepEqual(new Uint8Array(await loadedBlobs[1].arrayBuffer()), shard2Bytes);
  assert.equal(loadedBlobs[0].name, undefined, 'detached slice must be a plain Blob');
  await runtime.unload();

  // Reject incomplete split set, mismatched prefixes, duplicate indices, and mixed inputs
  await assert.rejects(
    () => runtime.load({ localModelBlobs: [shardFile1] }),
    /Incomplete or mismatched local split GGUF set/,
  );
  await assert.rejects(
    () =>
      runtime.load({
        localModelBlobs: [shardFile1, new File([shard2Bytes], 'other-00002-of-00002.gguf')],
      }),
    /same model prefix and shard total/,
  );
  await assert.rejects(
    () =>
      runtime.load({
        localModelBlobs: [shardFile1, new File([shard2Bytes], 'demo-00001-of-00002.gguf')],
      }),
    /duplicate local split GGUF shard index/,
  );
  await assert.rejects(
    () => runtime.load({ localModelBlobs: [shardFile1, good2] }),
    /cannot mix split shard files/,
  );

  // Unnamed Blobs preserve exact caller order
  const unnamedA = new Blob([shard2Bytes]);
  const unnamedB = new Blob([shard1Bytes]);
  await runtime.load({ localModelBlobs: [unnamedA, unnamedB] });
  assert.deepEqual(new Uint8Array(await loadedBlobs[0].arrayBuffer()), shard2Bytes);
  assert.deepEqual(new Uint8Array(await loadedBlobs[1].arrayBuffer()), shard1Bytes);
  await runtime.unload();
});

test('7. chat() uses onData callback overload, joins delayed producer cancellation before ready, and emits zero unhandled rejections', async () => {
  let capturedSignals = [];
  let cancelCalls = 0;
  let secondChunkGate = makeDeferred();
  let abortSeen = makeDeferred();
  const unhandledRejections = [];
  const onUnhandled = (reason) => unhandledRejections.push(reason);
  process.on('unhandledRejection', onUnhandled);

  class StreamingWllama {
    setCompat() {}
    async loadModel() {}
    async exit() {}
    async createChatCompletion(opts) {
      assert.equal(opts.stream, true);
      assert.equal(typeof opts.onData, 'function', 'runtime must use Wllama callback overload');
      capturedSignals.push(opts.abortSignal);
      opts.abortSignal.addEventListener('abort', () => abortSeen.resolve(), { once: true });
      opts.onData({ choices: [{ delta: { content: 'hello ' } }] });
      await secondChunkGate.promise;
      if (opts.abortSignal.aborted) {
        cancelCalls += 1;
        const err = new Error('aborted');
        err.name = 'AbortError';
        throw err;
      }
      opts.onData({ choices: [{ delta: { content: 'world' }, finish_reason: 'stop' }] });
    }
  }

  try {
    const runtime = createBrowserLlmRuntime({ _WllamaClass: StreamingWllama });
    await runtime.load({ localModelBlobs: [new Blob([makeGgufBytes([1, 2, 3, 4])])] });

    // Early break after first chunk — wait for abortSignal while holding secondChunkGate
    const earlyBreakPromise = (async () => {
      for await (const chunk of runtime.chat([{ role: 'user', content: 'hi' }])) {
        assert.equal(chunk.delta, 'hello ');
        break;
      }
    })();

    await abortSeen.promise;
    assert.equal(capturedSignals[0].aborted, true, 'early break must abort producer signal');
    assert.equal(cancelCalls, 0, 'cancel must not have completed while gate is held');
    assert.equal(
      runtime.getStatus().state,
      'generating',
      'slot must remain generating until delayed producer cancellation settles',
    );

    secondChunkGate.resolve();
    await earlyBreakPromise;
    assert.equal(cancelCalls, 1);
    assert.equal(runtime.getStatus().state, 'ready');

    // onChunk throw — same delayed cancellation check
    secondChunkGate = makeDeferred();
    abortSeen = makeDeferred();
    const onChunkThrowPromise = (async () => {
      await assert.rejects(async () => {
        for await (const _chunk of runtime.chat([{ role: 'user', content: 'hi' }], {
          onChunk: () => {
            throw new Error('UI callback failure');
          },
        })) {
          // unreachable
        }
      }, /UI callback failure/);
    })();

    await abortSeen.promise;
    assert.equal(capturedSignals[1].aborted, true, 'onChunk throw must abort producer signal');
    assert.equal(cancelCalls, 1, 'second cancel must still be pending while gate is held');
    assert.equal(
      runtime.getStatus().state,
      'generating',
      'slot must remain generating until throwing consumer producer settles',
    );

    secondChunkGate.resolve();
    await onChunkThrowPromise;
    assert.equal(cancelCalls, 2);
    assert.equal(runtime.getStatus().state, 'ready');
    await runtime.unload();

    // Flush microtasks/turn to confirm zero unhandled rejections
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(unhandledRejections.length, 0, `unexpected unhandled rejections: ${unhandledRejections}`);
  } finally {
    process.off('unhandledRejection', onUnhandled);
  }
});

test('8. generateStructured() parses valid JSON (stripping <think>, capturing reasoning_content & finishReason) and rejects invalid JSON', async () => {
  let chunksToEmit = [];

  class StructuredWllama {
    setCompat() {}
    async loadModel() {}
    async exit() {}
    async createChatCompletion(opts) {
      assert.equal(opts.stream, true);
      assert.equal(typeof opts.onData, 'function');
      for (const chunk of chunksToEmit) {
        opts.onData(chunk);
      }
    }
  }

  const runtime = createBrowserLlmRuntime({ _WllamaClass: StructuredWllama });
  await runtime.load({ localModelBlobs: [new Blob([makeGgufBytes([1, 2, 3, 4])])] });

  chunksToEmit = [
    { choices: [{ delta: { reasoning_content: 'step 1 ' } }] },
    { choices: [{ delta: { content: '<think>reasoning</think>' } }] },
    { choices: [{ delta: { content: '{"action":"focus",' } }] },
    { choices: [{ delta: { content: '"region":"V1"}' }, finish_reason: 'stop' }] },
  ];
  const ok = await runtime.generateStructured(
    [{ role: 'user', content: 'focus V1' }],
    { type: 'object' },
  );
  assert.deepEqual(ok.value, { action: 'focus', region: 'V1' });
  assert.equal(ok.rawText, '{"action":"focus","region":"V1"}');
  assert.equal(ok.metrics.modelId, 'local-gguf');
  assert.equal(ok.metrics.finishReason, 'stop');

  chunksToEmit = [{ choices: [{ delta: { content: 'not valid json {' } }] }];
  await assert.rejects(
    () => runtime.generateStructured([{ role: 'user', content: 'bad' }], { type: 'object' }),
    /Structured output was not valid JSON/,
  );
  await runtime.unload();
});

test('9. idleUnloadMs bounds, auto-unload timer, and honest shared-gpu unconfirmed reporting', async (t) => {
  for (const bad of [0, -100, 999, 3_600_001, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NaN, '5000']) {
    assert.throws(
      () => createBrowserLlmRuntime({ idleUnloadMs: bad }),
      RangeError,
      `expected RangeError for idleUnloadMs=${String(bad)}`,
    );
  }

  // Test idle auto-unload using mocked timers
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let exits = 0;
  class TimerWllama {
    setCompat() {}
    isSupportWebGPU() {
      return true;
    }
    async loadModel() {}
    async exit() {
      exits += 1;
    }
    async createChatCompletion(opts) {
      opts.onData({ choices: [{ delta: { content: 'ok' }, finish_reason: 'stop' }] });
    }
  }

  const timerRuntime = createBrowserLlmRuntime({
    idleUnloadMs: 1000,
    _WllamaClass: TimerWllama,
  });
  await timerRuntime.load({ localModelBlobs: [new Blob([makeGgufBytes([1, 2, 3, 4])])] });
  assert.equal(timerRuntime.getStatus().state, 'ready');
  assert.equal(exits, 0);

  t.mock.timers.tick(1000);
  // Allow async unload microtask to flush
  await Promise.resolve();
  assert.equal(timerRuntime.getStatus().state, 'idle');
  assert.equal(exits, 1);
  t.mock.timers.reset();

  // shared-gpu rejected independently when compat is disabled and WebGPU, JSPI, or relaxed SIMD is unavailable
  for (const [label, flags, pattern] of [
    ['WebGPU', { _checkWebGpuSupport: () => false, _checkJspiSupport: () => true, _checkRelaxedSimdSupport: () => true }, /WebGPU/i],
    ['JSPI', { _checkWebGpuSupport: () => true, _checkJspiSupport: () => false, _checkRelaxedSimdSupport: () => true }, /JSPI/i],
    ['relaxed SIMD', { _checkWebGpuSupport: () => true, _checkJspiSupport: () => true, _checkRelaxedSimdSupport: () => false }, /relaxed SIMD/i],
  ]) {
    const gatedRuntime = createBrowserLlmRuntime({
      _WllamaClass: TimerWllama,
      _compatWasmUrl: null,
      ...flags,
    });
    await assert.rejects(
      () =>
        gatedRuntime.load({
          executionMode: 'shared-gpu',
          localModelBlobs: [new Blob([makeGgufBytes([1, 2, 3, 4])])],
        }),
      pattern,
      `expected shared-gpu rejection without ${label}`,
    );
  }

  // CPU mode reports cpu across status, progress, and chat metrics
  const cpuEvents = [];
  const cpuRuntime = createBrowserLlmRuntime({
    onProgress: (evt) => cpuEvents.push(evt),
    _WllamaClass: TimerWllama,
  });
  const cpuStatus = await cpuRuntime.load({
    executionMode: 'cpu',
    localModelBlobs: [new Blob([makeGgufBytes([1, 2, 3, 4])])],
  });
  assert.equal(cpuStatus.requestedExecutionMode, 'cpu');
  assert.equal(cpuStatus.resolvedDevice, 'cpu');
  const cpuReadyEvent = cpuEvents.find((e) => e.phase === 'ready');
  assert.equal(cpuReadyEvent.resolvedDevice, 'cpu');
  assert.match(cpuReadyEvent.message, /CPU/);
  let cpuMetrics;
  for await (const c of cpuRuntime.chat([{ role: 'user', content: 'hi' }])) {
    if (c.done) cpuMetrics = c.metrics;
  }
  assert.equal(cpuMetrics.requestedExecutionMode, 'cpu');
  assert.equal(cpuMetrics.resolvedDevice, 'cpu');
  await cpuRuntime.unload();

  // shared-gpu honestly reports resolvedDevice: 'unconfirmed' across status, progress, and metrics
  const gpuEvents = [];
  const gpuRuntime = createBrowserLlmRuntime({
    onProgress: (evt) => gpuEvents.push(evt),
    _WllamaClass: TimerWllama,
    _checkWebGpuSupport: () => true,
    _checkJspiSupport: () => true,
    _checkRelaxedSimdSupport: () => true,
  });
  const gpuStatus = await gpuRuntime.load({
    executionMode: 'shared-gpu',
    localModelBlobs: [new Blob([makeGgufBytes([1, 2, 3, 4])])],
  });
  assert.equal(gpuStatus.requestedExecutionMode, 'shared-gpu');
  assert.equal(gpuStatus.resolvedDevice, 'unconfirmed');
  const gpuReadyEvent = gpuEvents.find((e) => e.phase === 'ready');
  assert.equal(gpuReadyEvent.resolvedDevice, 'unconfirmed');
  assert.match(gpuReadyEvent.message, /backend unconfirmed/);
  let gpuMetrics;
  for await (const c of gpuRuntime.chat([{ role: 'user', content: 'hi' }])) {
    if (c.done) gpuMetrics = c.metrics;
  }
  assert.equal(gpuMetrics.requestedExecutionMode, 'shared-gpu');
  assert.equal(gpuMetrics.resolvedDevice, 'unconfirmed');
  await gpuRuntime.unload();
});

test('10. getCacheSummary counts partial cache files and reports storage errors; clearCache waits for pending download', async () => {
  const fixture = await makeMirrorFixture('cache-test');
  const order = [];
  const downloadStarted = makeDeferred();
  const downloadRelease = makeDeferred();
  let storedEntries = [
    { name: 'partial-shard-2', size: 12_345, metadata: { originalSize: 99_999, originalURL: '' } },
    { name: 'partial-shard-3', size: 6_789, metadata: { originalSize: 99_999, originalURL: '' } },
  ];

  class PartialCacheModelManager {
    constructor() {
      this.cacheManager = {
        async list() {
          return storedEntries;
        },
        async clear() {
          order.push('cacheManager.clear');
          storedEntries = [];
        },
      };
    }
    async getModels() {
      // Simulate Wllama omitting incomplete models missing shard 1
      return [];
    }
    async getModelOrDownload(_source, opts) {
      downloadStarted.resolve();
      await new Promise((resolve) => {
        if (opts.signal.aborted) return resolve();
        opts.signal.addEventListener('abort', resolve, { once: true });
      });
      await downloadRelease.promise;
      order.push('download-settled');
      const err = new Error('aborted');
      err.name = 'AbortError';
      throw err;
    }
    async clear() {
      order.push('manager.clear');
      await this.cacheManager.clear();
    }
  }

  class FakeWllama {
    setCompat() {}
    async loadModel() {}
    async exit() {}
  }

  const runtime = createBrowserLlmRuntime({
    _WllamaClass: FakeWllama,
    _ModelManagerClass: PartialCacheModelManager,
    _getModelSpec: () => fixture.spec,
    fetchImpl: async () => makeJsonResponse(fixture.manifestRaw),
  });

  // Partial files must be counted accurately even when getModels() returns []
  const summary = await runtime.getCacheSummary();
  assert.equal(summary.available, true);
  assert.equal(summary.modelCount, 0);
  assert.equal(summary.fileCount, 2);
  assert.equal(summary.totalBytes, 12_345 + 6_789);

  // clearCache() must wait for an in-flight download to settle before clearing
  const loadPromise = runtime.load({ modelId: fixture.spec.id });
  await downloadStarted.promise;

  const clearPromise = runtime.clearCache();
  await Promise.resolve();
  assert.deepEqual(order, [], 'clear must not run before pending download settles');

  downloadRelease.resolve();
  await assert.rejects(() => loadPromise, { name: 'AbortError' });
  const afterClear = await clearPromise;

  assert.deepEqual(order, ['download-settled', 'manager.clear', 'cacheManager.clear']);
  assert.equal(afterClear.available, true);
  assert.equal(afterClear.fileCount, 0);
  assert.equal(afterClear.totalBytes, 0);

  // Storage failure must report available: false with sanitized error (never empty cache)
  class BrokenStorageModelManager {
    async getModels() {
      throw new Error('OPFS failed at https://user:secret@example.com/a?token=xyz');
    }
  }
  const brokenRuntime = createBrowserLlmRuntime({
    _ModelManagerClass: BrokenStorageModelManager,
  });
  const brokenSummary = await brokenRuntime.getCacheSummary();
  assert.equal(brokenSummary.available, false);
  assert.equal(brokenSummary.totalBytes, 0);
  assert.equal(brokenSummary.fileCount, 0);
  assert.ok(brokenSummary.error);
  assert.equal(brokenSummary.error.includes('secret'), false);
  assert.equal(brokenSummary.error.includes('token=xyz'), false);
});

test('11. manifest streaming cap rejects payloads exceeding 65_536 bytes even without Content-Length', async () => {
  const fixture = await makeMirrorFixture('oversized-manifest');
  let readerCanceled = false;
  let pulledChunks = 0;

  const runtime = createBrowserLlmRuntime({
    _getModelSpec: () => fixture.spec,
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      headers: {
        // Deliberately omit Content-Length
        get: () => null,
      },
      body: new ReadableStream({
        pull(controller) {
          pulledChunks += 1;
          // Emit 30_000-byte chunks lazily; chunk 3 crosses 65_536 bytes while stream is still open
          controller.enqueue(new Uint8Array(30_000));
        },
        cancel() {
          readerCanceled = true;
        },
      }),
    }),
  });

  await assert.rejects(
    () => runtime.load({ modelId: fixture.spec.id }),
    new RegExp(`exceeded maximum allowed size \\(${MAX_MANIFEST_BYTES} bytes\\)`),
  );
  assert.equal(readerCanceled, true, 'oversized manifest stream reader must be canceled');
  assert.ok(pulledChunks <= 4, `stream must stop pulling once cap exceeded (pulled ${pulledChunks})`);

  // Non-streamable manifest response must be rejected without calling arrayBuffer()
  let arrayBufferCalled = false;
  const nonStreamRuntime = createBrowserLlmRuntime({
    _getModelSpec: () => fixture.spec,
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      headers: { get: () => null },
      body: null,
      async arrayBuffer() {
        arrayBufferCalled = true;
        return new Uint8Array(100_000).buffer;
      },
    }),
  });
  await assert.rejects(
    () => nonStreamRuntime.load({ modelId: fixture.spec.id }),
    /not streamable/,
  );
  assert.equal(arrayBufferCalled, false, 'non-streamable response must not call arrayBuffer()');
});

test('12. throwing ready onProgress observer is isolated and does not leak the loaded instance', async () => {
  let exitCount = 0;
  class ObserverTestWllama {
    setCompat() {}
    async loadModel() {}
    async exit() {
      exitCount += 1;
    }
  }
  const runtime = createBrowserLlmRuntime({
    _WllamaClass: ObserverTestWllama,
    onProgress: (evt) => {
      if (evt.phase === 'ready') {
        throw new Error('ready observer exploded');
      }
    },
  });
  const status = await runtime.load({
    localModelBlobs: [new Blob([makeGgufBytes([1, 2, 3, 4])])],
  });
  assert.equal(status.state, 'ready');
  assert.equal(exitCount, 0);
  await runtime.unload();
  assert.equal(exitCount, 1);
  assert.equal(runtime.getStatus().state, 'idle');
});

test('13. in-progress eviction and clearCache serialize against replacement mirror loads while local loads stay unblocked', async () => {
  const fixture = await makeMirrorFixture('eviction-drain');
  const damagedShard1 = new Uint8Array(fixture.shard1Bytes);
  damagedShard1[damagedShard1.length - 1] ^= 0xff;

  const store = new Map([
    ['shard-1', damagedShard1],
    ['shard-2', fixture.shard2Bytes],
  ]);

  const evictionStarted = makeDeferred();
  const evictionGate = makeDeferred();
  let clearGate = null;
  let clearStarted = null;
  let fetchCalls = 0;
  let downloadCalls = 0;
  let clearCalls = 0;
  let loadCount = 0;

  class SerializedCacheModelManager {
    constructor() {
      this.cacheManager = {
        list: async () =>
          Array.from(store.entries()).map(([name, bytes]) => ({
            name,
            size: bytes.byteLength,
            metadata: { originalSize: bytes.byteLength, originalURL: name },
          })),
        clear: async () => {
          clearCalls += 1;
          if (clearStarted) clearStarted.resolve();
          if (clearGate) await clearGate.promise;
          store.clear();
        },
      };
    }
    async getModels() {
      return [];
    }
    async getModelOrDownload() {
      loadCount += 1;
      const attempt = loadCount;
      if (attempt >= 2) {
        downloadCalls += 1;
        store.set('shard-1', fixture.shard1Bytes);
        store.set('shard-2', fixture.shard2Bytes);
      }
      return {
        async open() {
          return [
            new Blob([store.get('shard-1') ?? fixture.shard1Bytes]),
            new Blob([store.get('shard-2') ?? fixture.shard2Bytes]),
          ];
        },
        async remove() {
          store.delete('shard-1');
          evictionStarted.resolve();
          await evictionGate.promise;
          store.delete('shard-2');
        },
      };
    }
    async clear() {
      await this.cacheManager.clear();
    }
  }

  class FakeWllama {
    setCompat() {}
    async loadModel() {}
    async exit() {}
  }

  const runtime = createBrowserLlmRuntime({
    _WllamaClass: FakeWllama,
    _ModelManagerClass: SerializedCacheModelManager,
    _getModelSpec: () => fixture.spec,
    fetchImpl: async () => {
      fetchCalls += 1;
      return makeJsonResponse(fixture.manifestRaw);
    },
  });

  // Load 1 triggers integrity eviction: deletes shard-1 and pauses on evictionGate before shard-2
  const load1 = runtime.load({ modelId: fixture.spec.id });
  await evictionStarted.promise;

  // Replacement mirror Load 2 must wait until evictionGate releases before fetching/downloading
  const fetchesBeforeLoad2 = fetchCalls;
  const load2 = runtime.load({ modelId: fixture.spec.id });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(fetchCalls, fetchesBeforeLoad2, 'replacement mirror load must wait for in-progress eviction');
  assert.equal(downloadCalls, 0);

  // Release evictionGate: Load 1 rejects AbortError, Load 2 completes with both shards intact
  evictionGate.resolve();
  await assert.rejects(() => load1, { name: 'AbortError' });
  const load2Status = await load2;
  assert.equal(load2Status.state, 'ready');
  assert.equal(store.size, 2);
  const summaryAfterLoad2 = await runtime.getCacheSummary();
  assert.equal(summaryAfterLoad2.fileCount, 2);
  assert.equal(summaryAfterLoad2.totalBytes, fixture.manifest.totalBytes);
  await runtime.unload();

  // clearCache() serializes against a concurrent mirror load while local loads stay unblocked
  clearGate = makeDeferred();
  clearStarted = makeDeferred();
  const clear1 = runtime.clearCache();
  await clearStarted.promise;

  const fetchesBeforeLoad3 = fetchCalls;
  const load3 = runtime.load({ modelId: fixture.spec.id });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(fetchCalls, fetchesBeforeLoad3, 'mirror load must wait for in-flight clearCache()');

  // Local GGUF load must NOT wait on OPFS clearGate
  const localDuringClear = await runtime.load({
    localModelBlobs: [new Blob([makeGgufBytes([9, 8, 7, 6])])],
  });
  assert.equal(localDuringClear.state, 'ready');

  // Release clearGate: clear1 finishes, load3 was superseded by local load so aborts cleanly
  clearGate.resolve();
  const clearedSummary = await clear1;
  assert.equal(clearedSummary.fileCount, 0);
  await assert.rejects(() => load3, { name: 'AbortError' });
  await runtime.unload();

  // Now verify un-superseded mirror load waits for clearGate then finishes with both shards intact
  clearGate = makeDeferred();
  clearStarted = makeDeferred();
  const clear2 = runtime.clearCache();
  await clearStarted.promise;
  const mirrorAfterClear = runtime.load({ modelId: fixture.spec.id });
  await new Promise((resolve) => setImmediate(resolve));
  clearGate.resolve();
  await clear2;
  const mirrorStatus = await mirrorAfterClear;
  assert.equal(mirrorStatus.state, 'ready');
  assert.equal(store.size, 2);
  assert.equal(clearCalls, 2);

  // Two concurrent clearCache() calls serialize FIFO without deadlock
  clearGate = makeDeferred();
  clearStarted = makeDeferred();
  const concurrentClearA = runtime.clearCache();
  await clearStarted.promise;
  const concurrentClearB = runtime.clearCache();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(clearCalls, 3);
  clearGate.resolve();
  const [resA, resB] = await Promise.all([concurrentClearA, concurrentClearB]);
  assert.equal(clearCalls, 4);
  assert.equal(resA.fileCount, 0);
  assert.equal(resB.fileCount, 0);
});

test('14. clearCache and getCacheSummary scope strictly to known shards and preserve unrelated OPFS cache files, URL variants, and sidecars', async () => {
  const fixture = await makeMirrorFixture('orphan-meta');
  const shard1Url = `${MODELS_BASE_URL}/${fixture.spec.id}/${fixture.manifest.shards[0].file}`;
  const shard2Url = `${MODELS_BASE_URL}/${fixture.spec.id}/${fixture.manifest.shards[1].file}`;
  const qwenSpec = MODEL_CATALOG.find((m) => m.id === 'qwen3-1.7b');
  const qwenShardUrls = qwenSpec.manifest.shards.map(
    (s) => `${MODELS_BASE_URL}/${qwenSpec.id}/${s.file}`,
  );
  const qwenShard1Url = qwenShardUrls[0];
  const qwenShard2Url = qwenShardUrls[1];
  const keyFor = (url) => `key:${url.split('/').pop()}`;
  const shard1Key = keyFor(shard1Url);
  const shard2Key = keyFor(shard2Url);
  const qwenShard1Key = keyFor(qwenShard1Url);
  const qwenShard2Key = keyFor(qwenShard2Url);

  function makeRealisticManagerClass(rawStore, metadataByKey, getModelsFn) {
    return class RealisticCacheModelManager {
      constructor() {
        this.cacheManager = {
          sb: {
            async list() {
              return Array.from(rawStore.entries()).map(([key, bytes]) => ({
                key,
                size: bytes.byteLength,
              }));
            },
            async delete(key) {
              rawStore.delete(key);
              metadataByKey.delete(key);
            },
          },
          async getNameFromURL(url) {
            return keyFor(url);
          },
          async list() {
            // Match real Wllama: return every non-__metadata__ file in cache/, including unrelated files
            const entries = [];
            for (const [key, bytes] of rawStore.entries()) {
              if (!key.startsWith('__metadata__')) {
                entries.push({
                  name: key,
                  size: bytes.byteLength,
                  metadata: metadataByKey.get(key) ?? {
                    originalSize: bytes.byteLength,
                    originalURL: '',
                    etag: '',
                  },
                });
              }
            }
            return entries;
          },
          async deleteMany(predicate) {
            for (const entry of await this.list()) {
              if (predicate(entry)) {
                rawStore.delete(entry.name);
                rawStore.delete(`__metadata__${entry.name}`);
                rawStore.delete(`__metadata____partial__${entry.name}`);
                metadataByKey.delete(entry.name);
              }
            }
          },
          async clear() {
            // Unconditional clear would wipe unrelated files and other models
            await this.deleteMany(() => true);
          },
        };
      }
      async getModels() {
        return getModelsFn();
      }
      async getModelOrDownload() {
        throw new Error('HTTP 503');
      }
      async clear() {
        await this.cacheManager.clear();
      }
    };
  }

  // Case A: unrelated files, other model + metadata, partial + ordinary standalone orphans
  const unrelatedCopy = new Uint8Array([1, 2, 3, 4]);
  const otherModelCopy = new Uint8Array(12).fill(0x5a);
  const otherMetaCopy = new Uint8Array(48).fill(0x3c);
  const rawStore = new Map([
    ['unrelated-app-entry', new Uint8Array(unrelatedCopy)],
    ['other-model-key', new Uint8Array(otherModelCopy)],
    ['__metadata__other-model-key', new Uint8Array(otherMetaCopy)],
    // Unseen pinned MODEL_CATALOG shards: partial payload + partial orphan + ordinary standalone orphan
    [qwenShard1Key, new Uint8Array(16)],
    [`__metadata____partial__${qwenShard1Key}`, new Uint8Array(148)],
    [`__metadata__${qwenShard2Key}`, new Uint8Array(64)],
    // Fixture shards (registered via seenMirrorShardUrls)
    [shard1Key, new Uint8Array(8)],
    [`__metadata____partial__${shard1Key}`, new Uint8Array(148)],
    [`__metadata__${shard1Key}`, new Uint8Array(64)],
    [`__metadata____partial__${shard2Key}`, new Uint8Array(148)],
  ]);
  const metaMap = new Map();
  const runtime = createBrowserLlmRuntime({
    _ModelManagerClass: makeRealisticManagerClass(rawStore, metaMap, () => [
      {
        url: 'https://other.example/other.gguf',
        files: [{ name: 'other-model-key', size: otherModelCopy.byteLength }],
        size: otherModelCopy.byteLength,
        validate: () => 'valid',
      },
    ]),
    _getModelSpec: () => fixture.spec,
    fetchImpl: async () => makeJsonResponse(fixture.manifestRaw),
  });

  await assert.rejects(() => runtime.load({ modelId: fixture.spec.id }), /HTTP 503/);

  const beforeSummary = await runtime.getCacheSummary();
  assert.equal(beforeSummary.available, true);
  assert.equal(beforeSummary.modelCount, 0);
  assert.deepEqual(beforeSummary.models, []);
  assert.equal(beforeSummary.fileCount, 2);
  assert.equal(beforeSummary.totalBytes, 16 + 8);

  const afterSummary = await runtime.clearCache();
  assert.equal(afterSummary.available, true);
  assert.equal(afterSummary.modelCount, 0);
  assert.deepEqual(afterSummary.models, []);
  assert.equal(afterSummary.fileCount, 0);
  assert.equal(afterSummary.totalBytes, 0);
  assert.deepEqual(
    Array.from(rawStore.keys()).sort(),
    ['__metadata__other-model-key', 'other-model-key', 'unrelated-app-entry'],
  );
  assert.deepEqual(rawStore.get('unrelated-app-entry'), unrelatedCopy);
  assert.deepEqual(rawStore.get('other-model-key'), otherModelCopy);
  assert.deepEqual(rawStore.get('__metadata__other-model-key'), otherMetaCopy);

  // Case B: URL-variant (?variant=other) on pinned Qwen shard URLs must be excluded from summaries and preserved
  const variantStore = new Map();
  const variantExpected = new Map();
  const variantMeta = new Map();
  const variantFiles = [];
  const variantUrls = qwenShardUrls.map((u) => `${u}?variant=other`);
  for (let i = 0; i < variantUrls.length; i += 1) {
    const url = variantUrls[i];
    const key = keyFor(url);
    const payload = new Uint8Array(8).fill(i + 1);
    const metaBytes = new Uint8Array(32).fill(0x80 + i);
    variantStore.set(key, payload);
    variantStore.set(`__metadata__${key}`, metaBytes);
    variantExpected.set(key, new Uint8Array(payload));
    variantExpected.set(`__metadata__${key}`, new Uint8Array(metaBytes));
    variantMeta.set(key, { originalURL: url, originalSize: 8, etag: 'v' });
    variantFiles.push({ name: key, size: 8, metadata: variantMeta.get(key) });
  }
  const variantRuntime = createBrowserLlmRuntime({
    _ModelManagerClass: makeRealisticManagerClass(variantStore, variantMeta, () => [
      {
        url: variantUrls[0],
        files: variantFiles,
        size: 128,
        validate: () => 'valid',
      },
    ]),
  });
  const varBefore = await variantRuntime.getCacheSummary();
  assert.equal(varBefore.fileCount, 0);
  assert.equal(varBefore.totalBytes, 0);
  assert.equal(varBefore.modelCount, 0);
  assert.deepEqual(varBefore.models, []);

  const varAfter = await variantRuntime.clearCache();
  assert.equal(varAfter.fileCount, 0);
  assert.equal(varAfter.totalBytes, 0);
  assert.equal(varAfter.modelCount, 0);
  assert.deepEqual(varAfter.models, []);
  assert.equal(variantStore.size, 32);
  for (const [k, expectedBytes] of variantExpected.entries()) {
    assert.deepEqual(variantStore.get(k), expectedBytes);
  }

  // Case C: Exact Qwen shards plus unrelated 45-byte mmproj sidecar
  const sidecarStore = new Map();
  const sidecarMeta = new Map();
  const sidecarFiles = [];
  for (let i = 0; i < qwenShardUrls.length; i += 1) {
    const url = qwenShardUrls[i];
    const key = keyFor(url);
    sidecarStore.set(key, new Uint8Array(8).fill(i + 10));
    sidecarStore.set(`__metadata__${key}`, new Uint8Array(32).fill(i));
    sidecarMeta.set(key, { originalURL: url, originalSize: 8, etag: 'q' });
    sidecarFiles.push({ name: key, size: 8, metadata: sidecarMeta.get(key) });
  }
  const mmprojExpected = new Uint8Array(45).fill(0x77);
  const mmprojMetaExpected = new Uint8Array(24).fill(0x55);
  sidecarStore.set('mmproj-sidecar-key', new Uint8Array(mmprojExpected));
  sidecarStore.set('__metadata__mmproj-sidecar-key', new Uint8Array(mmprojMetaExpected));
  sidecarMeta.set('mmproj-sidecar-key', {
    originalURL: 'https://other.example/mmproj.gguf',
    originalSize: 45,
    etag: 'm',
  });
  sidecarFiles.push({
    name: 'mmproj-sidecar-key',
    size: 45,
    metadata: sidecarMeta.get('mmproj-sidecar-key'),
  });

  const sidecarRuntime = createBrowserLlmRuntime({
    _ModelManagerClass: makeRealisticManagerClass(sidecarStore, sidecarMeta, () => [
      {
        url: qwenShard1Url,
        mmprojUrl: 'https://other.example/mmproj.gguf',
        files: sidecarFiles,
        size: 173,
        validate: () => 'valid',
      },
    ]),
  });
  const sideBefore = await sidecarRuntime.getCacheSummary();
  assert.equal(sideBefore.fileCount, 16);
  assert.equal(sideBefore.totalBytes, 128);
  assert.equal(sideBefore.modelCount, 1);
  assert.deepEqual(sideBefore.models, [
    { modelId: 'qwen3-1.7b', totalBytes: 128, shardCount: 16, valid: true },
  ]);

  const sideAfter = await sidecarRuntime.clearCache();
  assert.equal(sideAfter.fileCount, 0);
  assert.equal(sideAfter.totalBytes, 0);
  assert.equal(sideAfter.modelCount, 0);
  assert.deepEqual(sideAfter.models, []);
  assert.deepEqual(
    Array.from(sidecarStore.keys()).sort(),
    ['__metadata__mmproj-sidecar-key', 'mmproj-sidecar-key'],
  );
  assert.deepEqual(sidecarStore.get('mmproj-sidecar-key'), mmprojExpected);
  assert.deepEqual(sidecarStore.get('__metadata__mmproj-sidecar-key'), mmprojMetaExpected);

  // Case D: Shared-origin split/overlapping cachedModels entries aggregate all deduplicated owned shards
  const splitStore = new Map();
  const splitMeta = new Map();
  const splitFiles = [];
  for (let i = 0; i < qwenShardUrls.length; i += 1) {
    const url = qwenShardUrls[i];
    const key = keyFor(url);
    splitStore.set(key, new Uint8Array(8).fill(i + 20));
    splitStore.set(`__metadata__${key}`, new Uint8Array(32).fill(i));
    splitMeta.set(key, { originalURL: url, originalSize: 8, etag: 's' });
    splitFiles.push({ name: key, size: 8, metadata: splitMeta.get(key) });
  }
  const foreignFile = {
    name: 'foreign-shared-origin-key',
    size: 64,
    metadata: { originalURL: 'https://other.example/foreign.gguf', originalSize: 64, etag: 'f' },
  };
  splitStore.set(foreignFile.name, new Uint8Array(64).fill(0x22));
  const splitRuntime = createBrowserLlmRuntime({
    _ModelManagerClass: makeRealisticManagerClass(splitStore, splitMeta, () => [
      {
        url: qwenShard1Url,
        files: [splitFiles[0], foreignFile],
        size: 72,
        validate: () => 'invalid',
      },
      {
        url: qwenShardUrls[1],
        files: [splitFiles[0], ...splitFiles.slice(1)],
        size: 128,
        validate: () => 'valid',
      },
    ]),
  });
  const splitSummary = await splitRuntime.getCacheSummary();
  assert.equal(splitSummary.available, true);
  assert.equal(splitSummary.fileCount, 16);
  assert.equal(splitSummary.totalBytes, 128);
  assert.equal(splitSummary.modelCount, 1);
  assert.deepEqual(splitSummary.models, [
    { modelId: 'qwen3-1.7b', totalBytes: 128, shardCount: 16, valid: true },
  ]);
});

test('15. clearCache reserves teardown synchronously and never cancels or unloads newer mirror or local loads', async () => {
  const fixture = await makeMirrorFixture('clear-ordering');
  const store = new Map();
  let clearGate = null;
  let clearStarted = null;
  let clearCalls = 0;
  const instances = [];

  class OrderedCacheModelManager {
    constructor() {
      this.cacheManager = {
        list: async () =>
          Array.from(store.entries()).map(([name, bytes]) => ({
            name,
            size: bytes.byteLength,
            metadata: { originalSize: bytes.byteLength, originalURL: name },
          })),
        clear: async () => {
          clearCalls += 1;
          if (clearStarted) clearStarted.resolve();
          if (clearGate) await clearGate.promise;
          store.clear();
        },
      };
    }
    async getModels() {
      return [];
    }
    async getModelOrDownload() {
      store.set('shard-1', fixture.shard1Bytes);
      store.set('shard-2', fixture.shard2Bytes);
      return {
        async open() {
          return [new Blob([store.get('shard-1')]), new Blob([store.get('shard-2')])];
        },
        async remove() {
          store.clear();
        },
      };
    }
    async clear() {
      await this.cacheManager.clear();
    }
  }

  class TrackingWllama {
    constructor() {
      this.exits = 0;
      instances.push(this);
    }
    setCompat() {}
    async loadModel() {}
    async exit() {
      this.exits += 1;
    }
  }

  const runtime = createBrowserLlmRuntime({
    _WllamaClass: TrackingWllama,
    _ModelManagerClass: OrderedCacheModelManager,
    _getModelSpec: () => fixture.spec,
    fetchImpl: async () => makeJsonResponse(fixture.manifestRaw),
  });

  // Scenario 1: same-turn clearCache() then mirror load()
  const c1 = runtime.clearCache();
  const m1 = runtime.load({ modelId: fixture.spec.id });
  const [c1Res, m1Res] = await Promise.all([c1, m1]);
  assert.equal(c1Res.fileCount, 0);
  assert.equal(m1Res.state, 'ready');
  assert.equal(runtime.getStatus().state, 'ready');
  assert.equal(store.size, 2);

  // Scenario 2: same-turn clearCache() then local load()
  const c2 = runtime.clearCache();
  const l2 = runtime.load({ localModelBlobs: [new Blob([makeGgufBytes([1, 2, 3, 4])])] });
  const [, l2Res] = await Promise.all([c2, l2]);
  const localInst2 = instances.at(-1);
  assert.equal(l2Res.state, 'ready');
  assert.equal(runtime.getStatus().state, 'ready');
  assert.equal(localInst2.exits, 0);

  // Scenario 3: pause clear A, enqueue clear B, start mirror load, then release A
  clearGate = makeDeferred();
  clearStarted = makeDeferred();
  const clearA = runtime.clearCache();
  await clearStarted.promise;
  const clearB = runtime.clearCache();
  const mirrorDuringQueuedB = runtime.load({ modelId: fixture.spec.id });
  await new Promise((resolve) => setImmediate(resolve));
  clearGate.resolve();
  const [resA, resB, mirrorRes] = await Promise.all([clearA, clearB, mirrorDuringQueuedB]);
  assert.equal(resA.fileCount, 0);
  assert.equal(resB.fileCount, 0);
  assert.equal(mirrorRes.state, 'ready');
  assert.equal(runtime.getStatus().state, 'ready');
  assert.equal(store.size, 2);

  // Scenario 4: pause clear A, enqueue clear B, await local load (ready while A held), then release A
  clearGate = makeDeferred();
  clearStarted = makeDeferred();
  const clearsBeforeS4 = clearCalls;
  const clearA4 = runtime.clearCache();
  await clearStarted.promise;
  const clearB4 = runtime.clearCache();
  const localWhileHeld = await runtime.load({
    localModelBlobs: [new Blob([makeGgufBytes([5, 6, 7, 8])])],
  });
  const localInst4 = instances.at(-1);
  assert.equal(localWhileHeld.state, 'ready');
  clearGate.resolve();
  await Promise.all([clearA4, clearB4]);
  assert.equal(clearCalls, clearsBeforeS4 + 2);
  assert.equal(runtime.getStatus().state, 'ready');
  assert.equal(localInst4.exits, 0, 'queued clear B must never unload a newer local load');
  await runtime.unload();
  assert.equal(localInst4.exits, 1);
});

test('runtime sets n_cache_reuse=256, forwards generateStructured onProgress, and filters only informational Firefox WebGPU warn', async () => {
  let capturedLoadParams = null;
  let capturedLogger = null;
  const warnedArgs = [];
  const origWarn = console.warn;
  console.warn = (...args) => warnedArgs.push(args.join(' '));

  class FakeWllama {
    constructor(_paths, cfg) {
      capturedLogger = cfg?.logger;
    }
    setCompat() {}
    isModelLoaded() {
      return true;
    }
    async loadModel(_blobs, params) {
      capturedLoadParams = params;
    }
    async createChatCompletion(opts) {
      opts.onData?.({ choices: [{ delta: { content: '{"ok":' } }] });
      opts.onData?.({ choices: [{ delta: { content: 'true}' }, finish_reason: 'stop' }] });
    }
    async exit() {}
  }

  try {
    const runtime = createBrowserLlmRuntime({ _WllamaClass: FakeWllama });
    await runtime.load({ localModelBlobs: [new Blob([makeGgufBytes([1, 2, 3, 4])])] });
    assert.equal(capturedLoadParams?.n_cache_reuse, 256);

    capturedLogger?.warn('WebGPU on Firefox is slower than on other browsers, due to a Firefox bug');
    capturedLogger?.warn('Genuine runtime warning');
    assert.deepEqual(warnedArgs, ['Genuine runtime warning']);

    const progressEvents = [];
    const res = await runtime.generateStructured(
      [{ role: 'user', content: 'test' }],
      { type: 'object' },
      { onProgress: (evt) => progressEvents.push(evt) },
    );
    assert.deepEqual(res.value, { ok: true });
    assert.equal(progressEvents.length, 2);
    assert.equal(progressEvents[0].tokens, 1);
    assert.equal(progressEvents[1].tokens, 2);
    assert.equal(typeof progressEvents[1].elapsedMs, 'number');

    await runtime.unload();
  } finally {
    console.warn = origWarn;
  }
});

test('runtime gates SIMD/exceptions upfront, reports compat wasmVariant, and forwards kvCacheQuant & download concurrency', async () => {
  let constructed = 0;
  let capturedWllamaCfg = null;
  let capturedLoadParams = null;
  const events = [];

  class CompatWllama {
    constructor(_paths, cfg) {
      constructed += 1;
      capturedWllamaCfg = cfg;
    }
    setCompat() {}
    isModelLoaded() {
      return true;
    }
    async loadModel(_blobs, params) {
      capturedLoadParams = params;
    }
    async createChatCompletion(opts) {
      opts.onData?.({ choices: [{ delta: { content: 'ok' }, finish_reason: 'stop' }] });
    }
    async exit() {}
  }

  for (const [label, opts, re] of [
    ['no SIMD', { _checkSimdSupport: () => false }, /SIMD/i],
    ['no exceptions', { _checkExceptionsSupport: () => false }, /exception handling/i],
    ['probeWebGpuAdapter false', { _checkWebGpuSupport: () => true, _probeWebGpuAdapter: async () => false }, /hardware adapter/i],
  ]) {
    const rt = createBrowserLlmRuntime({ _WllamaClass: CompatWllama, ...opts });
    await assert.rejects(
      () =>
        rt.load({
          executionMode: label.includes('WebGpu') ? 'shared-gpu' : 'cpu',
          localModelBlobs: [new Blob([makeGgufBytes([1, 2, 3, 4])])],
        }),
      re,
      label,
    );
  }
  assert.equal(constructed, 0);

  // Compat WASM kicks in when JSPI or relaxed SIMD is missing
  const compatRt = createBrowserLlmRuntime({
    _WllamaClass: CompatWllama,
    _checkJspiSupport: () => false,
    _checkRelaxedSimdSupport: () => false,
    _checkSimdSupport: () => true,
    _checkExceptionsSupport: () => true,
    onProgress: (evt) => events.push(evt),
  });
  const status = await compatRt.load({
    executionMode: 'cpu',
    contextLength: 1024,
    kvCacheQuant: 'q8_0',
    parallelDownloads: 2,
    downloadConnections: 1,
    localModelBlobs: [new Blob([makeGgufBytes([1, 2, 3, 4])])],
  });
  assert.equal(status.wasmVariant, 'compat');
  assert.equal(capturedWllamaCfg.parallelDownloads, 2);
  assert.equal(capturedLoadParams.n_ctx, 1024);
  assert.equal(capturedLoadParams.cache_type_k, 'q8_0');
  assert.equal(capturedLoadParams.cache_type_v, 'q8_0');
  const readyEvt = events.find((e) => e.phase === 'ready');
  assert.equal(readyEvt.wasmVariant, 'compat');
  assert.match(readyEvt.message, /compat WASM/);
  let metrics;
  for await (const c of compatRt.chat([{ role: 'user', content: 'hi' }])) {
    if (c.done) metrics = c.metrics;
  }
  assert.equal(metrics.wasmVariant, 'compat');
  await compatRt.unload();

  // Invalid kvCacheQuant / parallelDownloads / downloadConnections rejected upfront
  await assert.rejects(
    () => compatRt.load({ kvCacheQuant: 'q4_0', localModelBlobs: [new Blob([makeGgufBytes([1, 2, 3, 4])])] }),
    /kvCacheQuant/,
  );
  await assert.rejects(
    () => compatRt.load({ parallelDownloads: 99, localModelBlobs: [new Blob([makeGgufBytes([1, 2, 3, 4])])] }),
    /parallelDownloads/,
  );
  await assert.rejects(
    () => compatRt.load({ downloadConnections: 0, localModelBlobs: [new Blob([makeGgufBytes([1, 2, 3, 4])])] }),
    /downloadConnections/,
  );
});
