/**
 * Streamlined opt-in local browser-LLM runtime wrapping `@wllama/wllama@4.1.0`.
 *
 * Dynamically imported ONLY after explicit user opt-in; importing has zero side
 * effects (no Wllama instantiation, no WASM fetch, no workers, no OPFS writes).
 *
 * Preserves all security & WebGL-coexistence invariants:
 * - Same-origin `wllama.wasm` + `@wllama/wllama-compat/wasm/wllama.wasm` only
 *   (rejects custom `wasmUrl` / `compatWasmUrl` overrides).
 * - Pinned read-only CloudFront mirror only (`MODELS_ORIGIN`), no HF fallback.
 * - Capped `manifest.json` (`<= 65,536` B) SHA-256 verification plus per-shard
 *   byte length, `GGUF` magic, and SHA-256 on plain detached `Blob` slices.
 * - Automatic WebGPU offload (`n_gpu_layers: 999`) on eligible desktop browsers
 *   with silent native-log offload confirmation, one-shot CPU fallback
 *   (`n_gpu_layers: 0`) reusing already-verified blobs, `n_parallel: 1`,
 *   `warmup: false`, bounded idle auto-unload, abort cancellation, session CPU
 *   latch after WebGPU device loss or `webglcontextlost`, and synchronous
 *   teardown on `webglcontextlost`.
 *
 * Streaming `<think>` parsing adapted from `browser-llm-wasm@a0b2015` (MIT).
 */

import { LoggerWithoutDebug, ModelManager, Wllama } from '@wllama/wllama';
import { isPlainObject } from '../shared/utils.js';
import {
  DEFAULT_MODEL_ID,
  MODELS_BASE_URL,
  MODELS_ORIGIN,
  RETIRED_MODEL_SHARD_URLS,
  assertAllowedMirrorUrl,
  getFirstShardUrl,
  getModelSpec,
  validateSafeGgufFilename,
} from './catalog.js';

const DEFAULT_WASM_URL = new URL('@wllama/wllama/esm/wasm/wllama.wasm', import.meta.url).href;
const DEFAULT_COMPAT_WASM_URL = new URL('@wllama/wllama-compat/wasm/wllama.wasm', import.meta.url).href;

export const DEFAULT_IDLE_UNLOAD_MS = 300_000;
export const MAX_MANIFEST_BYTES = 65_536;
export const MIN_GPU_STORAGE_BUFFER_BYTES = 128 * 1024 * 1024;
export const DEFAULT_WEBGPU_PROBE_TIMEOUT_MS = 1_500;

const GGUF_MAGIC_BYTES = [0x47, 0x47, 0x55, 0x46];
const SHA256_HEX_RE = /^[0-9a-f]{64}$/i;
const SHARD_SUFFIX_RE = /-(\d{5})-of-(\d{5})\.gguf$/;
// Matches `@wllama/wllama@4.1.0` `isSupportRelaxedSIMD()` byte-for-byte.
const RELAXED_SIMD_PROBE_BYTES = new Uint8Array([
  0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 15,
  1, 13, 0, 65, 0, 253, 15, 65, 0, 253, 15, 253, 128, 2, 11,
]);
const GPU_OFFLOAD_RE = /offloaded\s+(\d+)\s*\/\s*(\d+)\s+layers\s+to\s+GPU/i;
const WEBGPU_FAILURE_RE = /ggml_webgpu:.*(?:failed\s+to\s+get|device\s+lost|device\s+error|timed\s+out|parameter\s+arena\s+exhausted|\bfailed\b)/i;
const THINK_OPEN = '<think>';
const THINK_CLOSE = '</think>';
const textDecoder = new TextDecoder('utf-8', { fatal: true });

function createAbortError(message = 'Operation aborted.') {
  const err = new Error(message);
  err.name = 'AbortError';
  return err;
}

function isAbortError(err, signal) {
  return Boolean(signal?.aborted || err?.name === 'AbortError' || err?.code === 'ABORT_ERR');
}

function bytesToHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function computeThreadCount() {
  const isolated = typeof self !== 'undefined' && typeof self.crossOriginIsolated === 'boolean'
    ? self.crossOriginIsolated : Boolean(globalThis.crossOriginIsolated);
  if (!isolated) return 1;
  const hw = typeof navigator !== 'undefined' && Number.isFinite(navigator.hardwareConcurrency) ? navigator.hardwareConcurrency : 2;
  return Math.max(1, Math.min(4, (hw || 2) - 1));
}

function longestPrefixSuffix(text, tag) {
  for (let len = Math.min(text.length, tag.length - 1); len > 0; len -= 1) {
    if (text.endsWith(tag.slice(0, len))) return len;
  }
  return 0;
}

/** Buffers partial `<think>` / `</think>` tag boundaries across streamed chunks. */
export function createThinkingFilter() {
  let buffer = '', inThinking = false;
  return {
    push(chunk) {
      if (!chunk) return '';
      buffer += chunk;
      let visible = '';
      while (buffer.length > 0) {
        const tag = inThinking ? THINK_CLOSE : THINK_OPEN;
        const idx = buffer.indexOf(tag);
        if (idx !== -1) {
          if (!inThinking) visible += buffer.slice(0, idx);
          buffer = buffer.slice(idx + tag.length);
          inThinking = !inThinking;
          continue;
        }
        const hold = longestPrefixSuffix(buffer, tag);
        if (!inThinking) visible += buffer.slice(0, buffer.length - hold);
        buffer = buffer.slice(buffer.length - hold);
        break;
      }
      return visible;
    },
    flush() {
      const rest = inThinking ? '' : buffer;
      buffer = ''; inThinking = false;
      return rest;
    },
  };
}

export async function verifyGgufMagic(input) {
  try {
    let head;
    if (input instanceof Uint8Array) head = input.subarray(0, 4);
    else if (input instanceof ArrayBuffer) head = new Uint8Array(input, 0, Math.min(4, input.byteLength));
    else if (ArrayBuffer.isView(input)) head = new Uint8Array(input.buffer, input.byteOffset, Math.min(4, input.byteLength));
    else if (input?.slice && input?.arrayBuffer) head = new Uint8Array(await input.slice(0, 4).arrayBuffer());
    else return { ok: false, reason: 'Unsupported shard input.' };
    if (head.byteLength < 4 || GGUF_MAGIC_BYTES.some((b, i) => head[i] !== b)) {
      return { ok: false, reason: 'Invalid GGUF magic header.' };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, reason: err?.message || 'Could not read GGUF header.' };
  }
}

export async function sha256Hex(input, { digestFn } = {}) {
  const bytes = input instanceof Uint8Array ? input
    : input instanceof ArrayBuffer ? new Uint8Array(input)
      : ArrayBuffer.isView(input) ? new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
        : new Uint8Array(await input.arrayBuffer());
  if (typeof digestFn === 'function') {
    const res = await digestFn(bytes);
    if (typeof res === 'string' && SHA256_HEX_RE.test(res)) return res.toLowerCase();
    if (res instanceof ArrayBuffer) return bytesToHex(new Uint8Array(res));
    if (ArrayBuffer.isView(res)) return bytesToHex(new Uint8Array(res.buffer, res.byteOffset, res.byteLength));
    throw new Error('Invalid digestFn output.');
  }
  const subtle = globalThis.crypto?.subtle;
  if (!subtle?.digest) throw new Error('Web Crypto SHA-256 is unavailable in this browser.');
  const buf = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength ? bytes : bytes.slice();
  return bytesToHex(new Uint8Array(await subtle.digest('SHA-256', buf)));
}

async function readBoundedBytes(response, maxBytes, signal) {
  const declared = Number(response.headers?.get?.('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await Promise.resolve(response.body?.cancel?.()).catch(() => {});
    throw new Error(`Manifest exceeds ${maxBytes} bytes.`);
  }
  if (!response.body?.getReader) throw new Error('Manifest response is not streamable.');
  const reader = response.body.getReader(), chunks = [];
  let total = 0;
  try {
    while (true) {
      if (signal?.aborted) { await Promise.resolve(reader.cancel?.()).catch(() => {}); throw createAbortError('Manifest fetch aborted.'); }
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = value instanceof Uint8Array ? value : new Uint8Array(value);
      total += chunk.byteLength;
      if (total > maxBytes) { await Promise.resolve(reader.cancel?.()).catch(() => {}); throw new Error(`Manifest stream exceeded ${maxBytes} bytes.`); }
      chunks.push(chunk);
    }
  } finally {
    try { reader.releaseLock?.(); } catch { /* ignore */ }
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { out.set(chunk, offset); offset += chunk.byteLength; }
  return out;
}

function validateManifest(manifest) {
  if (!isPlainObject(manifest) || manifest.schemaVersion !== 1) return 'Invalid manifest schemaVersion.';
  if (!Number.isSafeInteger(manifest.shardCount) || manifest.shardCount < 1) return 'Invalid shardCount.';
  if (!Array.isArray(manifest.shards) || manifest.shards.length !== manifest.shardCount) return 'Shard count mismatch.';
  if (typeof manifest.firstShard !== 'string') return 'Missing firstShard.';
  validateSafeGgufFilename(manifest.firstShard);
  const firstMatch = SHARD_SUFFIX_RE.exec(manifest.firstShard);
  if (!firstMatch || Number(firstMatch[1]) !== 1 || Number(firstMatch[2]) !== manifest.shardCount) return 'Invalid firstShard pattern.';
  const prefix = manifest.firstShard.slice(0, manifest.firstShard.length - firstMatch[0].length);
  const padTotal = String(manifest.shardCount).padStart(5, '0');
  let sum = 0;
  for (let i = 0; i < manifest.shards.length; i += 1) {
    const s = manifest.shards[i];
    if (!isPlainObject(s)) return `Invalid shard entry ${i + 1}.`;
    validateSafeGgufFilename(s.file);
    if (s.file !== `${prefix}-${String(i + 1).padStart(5, '0')}-of-${padTotal}.gguf`) return `Unexpected shard filename at ${i + 1}.`;
    if (!Number.isSafeInteger(s.bytes) || s.bytes < 4) return `Invalid byte length at shard ${i + 1}.`;
    if (typeof s.sha256 !== 'string' || !SHA256_HEX_RE.test(s.sha256)) return `Invalid SHA-256 at shard ${i + 1}.`;
    sum += s.bytes;
  }
  return sum === manifest.totalBytes ? null : 'Manifest totalBytes mismatch.';
}

function formatSafeError(err) {
  if (isAbortError(err)) return 'request aborted';
  const raw = err instanceof Error ? err.message : String(err ?? 'Unknown runtime error');
  const lower = raw.toLowerCase();
  if (err?.name === 'QuotaExceededError' || lower.includes('quotaexceeded')) return 'OPFS storage quota exceeded';
  if (lower.includes('out of memory') || lower.includes('webassembly.memory')) return 'WASM memory allocation error';
  if (lower.includes('failed to fetch') || lower.includes('networkerror')) return 'network error';
  return raw.replace(/https?:\/\/[^\s"'<>)]+/gi, (u) => {
    try { const p = new URL(u); return `${p.origin}${p.pathname}`; } catch { return '[url]'; }
  });
}

function checkBrowserPrerequisites() {
  if (typeof WebAssembly !== 'object' || typeof WebAssembly.compile !== 'function') throw new Error('WebAssembly is unavailable in this browser.');
  if (typeof Worker !== 'function' || typeof Blob !== 'function') throw new Error('Web Workers or Blob API are unavailable in this browser.');
  if (!globalThis.crypto?.subtle?.digest) throw new Error('Web Crypto SHA-256 verification is unavailable in this browser.');
}

function deviceProgressTag(device) {
  if (device === 'webgpu') return 'on WebGPU';
  if (device === 'webgpu-unconfirmed') return 'locally';
  return 'on CPU';
}

function formatReadyMessage(name, device, loadMs = null) {
  const ms = typeof loadMs === 'number' ? ` (${loadMs} ms)` : '';
  if (device === 'webgpu') return `${name} ready on WebGPU${ms}`;
  if (device === 'webgpu-unconfirmed') return `${name} ready (WebGPU requested, unconfirmed)${ms}`;
  return `${name} ready on CPU${ms}`;
}

function isRelaxedSimdSupported(wasm) {
  try {
    return typeof wasm?.validate === 'function' && Boolean(wasm.validate(RELAXED_SIMD_PROBE_BYTES));
  } catch {
    return false;
  }
}

/**
 * Fail-safe probe checking whether automatic desktop WebGPU offload is eligible.
 * Gates out mobile/iOS/Android, browsers lacking JSPI or relaxed SIMD,
 * fallback/software adapters, and adapters below 128 MiB
 * `maxStorageBufferBindingSize`.
 */
export async function probeWebGpuSupport({
  navigator: nav = globalThis.navigator,
  wasm = globalThis.WebAssembly,
  timeoutMs = DEFAULT_WEBGPU_PROBE_TIMEOUT_MS,
  signal,
} = {}) {
  if (signal?.aborted) return { supported: false, reason: 'aborted' };
  if (typeof nav?.gpu?.requestAdapter !== 'function') return { supported: false, reason: 'no-webgpu-api' };
  const ua = typeof nav?.userAgent === 'string' ? nav.userAgent : '';
  const isMobile = Boolean(nav?.userAgentData?.mobile)
    || /Android|iPhone|iPad|iPod|Mobile/i.test(ua)
    || (nav?.platform === 'MacIntel' && (nav?.maxTouchPoints ?? 0) > 1);
  if (isMobile) return { supported: false, reason: 'mobile' };
  if (typeof wasm?.Suspending !== 'function') return { supported: false, reason: 'no-jspi' };
  if (!isRelaxedSimdSupported(wasm)) return { supported: false, reason: 'no-relaxed-simd' };

  const effectiveTimeout = typeof timeoutMs === 'number' && Number.isFinite(timeoutMs) && timeoutMs > 0
    ? timeoutMs
    : DEFAULT_WEBGPU_PROBE_TIMEOUT_MS;

  let timer = null;
  let onAbort = null;
  let raced;
  try {
    raced = await Promise.race([
      Promise.resolve().then(() => nav.gpu.requestAdapter({ powerPreference: 'high-performance' })).then(
        (adapter) => ({ kind: 'ok', adapter }),
        () => ({ kind: 'error' }),
      ),
      new Promise((resolve) => {
        timer = setTimeout(() => resolve({ kind: 'timeout' }), effectiveTimeout);
      }),
      ...(signal ? [new Promise((resolve) => {
        onAbort = () => resolve({ kind: 'abort' });
        signal.addEventListener('abort', onAbort, { once: true });
      })] : []),
    ]);
  } finally {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    if (signal && onAbort) {
      signal.removeEventListener('abort', onAbort);
      onAbort = null;
    }
  }

  if (raced.kind === 'timeout') return { supported: false, reason: 'timeout' };
  if (raced.kind === 'abort' || signal?.aborted) return { supported: false, reason: 'aborted' };
  if (raced.kind === 'error') return { supported: false, reason: 'adapter-error' };
  const adapter = raced.adapter;
  if (!adapter) return { supported: false, reason: 'no-adapter' };
  if (Boolean(adapter.info?.isFallbackAdapter ?? adapter.isFallbackAdapter)) {
    return { supported: false, reason: 'fallback-adapter' };
  }
  const maxStorage = adapter.limits?.maxStorageBufferBindingSize;
  if (typeof maxStorage !== 'number' || !Number.isFinite(maxStorage) || maxStorage < MIN_GPU_STORAGE_BUFFER_BYTES) {
    return { supported: false, reason: 'insufficient-storage-buffer' };
  }
  return { supported: true, reason: 'webgpu' };
}

/**
 * Silent Wllama logger observing llama.cpp native GPU offload and device-loss
 * lines without forwarding native logs to the page console.
 */
function createGpuLogObserver({ onDeviceLost } = {}) {
  let capturingLoad = true;
  let offloadedLayers = null;
  let totalLayers = null;
  let gpuFailed = false;

  const onLog = (...args) => {
    for (const arg of args) {
      if (typeof arg !== 'string') continue;
      if (!arg.includes('GPU') && !arg.includes('webgpu')) continue;
      if (capturingLoad) {
        const match = GPU_OFFLOAD_RE.exec(arg);
        if (match) {
          offloadedLayers = Number(match[1]);
          totalLayers = Number(match[2]);
        }
      }
      if (WEBGPU_FAILURE_RE.test(arg)) {
        gpuFailed = true;
        onDeviceLost?.();
      }
    }
  };

  return {
    logger: { debug: onLog, log: onLog, warn: onLog, error: onLog },
    stopLoadCapture() { capturingLoad = false; },
    readState() { return { offloadedLayers, totalLayers, gpuFailed }; },
  };
}

export function createBrowserLlmRuntime(options = {}) {
  const {
    onProgress,
    wasmUrl,
    compatWasmUrl,
    idleUnloadMs = DEFAULT_IDLE_UNLOAD_MS,
    fetchImpl = globalThis.fetch,
    _WllamaClass = Wllama,
    _ModelManagerClass = ModelManager,
    _getModelSpec = getModelSpec,
    _digestFn,
    _navigator = globalThis.navigator,
    _wasm = globalThis.WebAssembly,
    _webGpuTimeoutMs = DEFAULT_WEBGPU_PROBE_TIMEOUT_MS,
  } = options;
  if (wasmUrl !== undefined) throw new Error('Custom wasmUrl overrides are not allowed; Wllama WASM must load same-origin.');
  if (compatWasmUrl !== undefined) throw new Error('Custom compatWasmUrl overrides are not allowed; compat WASM must load same-origin.');
  if (typeof idleUnloadMs !== 'number' || !Number.isFinite(idleUnloadMs) || idleUnloadMs < 1_000) throw new RangeError('idleUnloadMs must be a finite number >= 1000.');

  let state = 'idle';
  let activeInstance = null;
  let activeGpuObserver = null;
  let initializingInstance = null;
  let activeModelId = null;
  let executionMode = 'cpu';
  let resolvedDevice = 'cpu';
  let gpuOffloadedLayers = null;
  let gpuTotalLayers = null;
  let gpuDisabledForSession = false;
  let attemptingGpu = false;
  let hasCompletedGpuChat = false;
  let loadMs = null;
  let lastError = null;
  let idleTimer = null;
  let loadToken = 0;
  let activeLoadController = null;
  const activeChatControllers = new Set();
  const emitProgress = (evt) => { try { onProgress?.(evt); } catch { /* isolate observer errors */ } };
  const clearIdleTimer = () => { if (idleTimer !== null) { clearTimeout(idleTimer); idleTimer = null; } };
  const disposeInstance = (inst) => (!inst ? Promise.resolve() : Promise.resolve().then(() => inst.exit?.()).catch(() => {}));
  const resetIdle = () => {
    clearIdleTimer();
    if (!activeInstance) return;
    idleTimer = setTimeout(() => {
      idleTimer = null;
      void unload().then(() => {
        if (state === 'idle') {
          emitProgress({ phase: 'idle', modelId: null, progress: 0, message: 'Model unloaded after inactivity.' });
        }
      });
    }, idleUnloadMs);
    idleTimer?.unref?.();
  };
  const getStatus = () => Object.freeze({
    state,
    modelId: activeModelId,
    executionMode,
    requestedExecutionMode: executionMode,
    resolvedDevice,
    gpuOffloadedLayers,
    gpuTotalLayers,
    loadMs,
    lastError,
  });

  function abort() {
    if (activeLoadController && !activeLoadController.signal.aborted) activeLoadController.abort();
    if (initializingInstance) {
      const initInst = initializingInstance;
      initializingInstance = null;
      void disposeInstance(initInst);
    }
    for (const c of activeChatControllers) if (!c.signal.aborted) c.abort();
  }

  function beginTeardown() {
    loadToken += 1; abort(); activeLoadController = null; clearIdleTimer();
    const prevA = activeInstance, prevI = initializingInstance;
    activeInstance = null; activeGpuObserver = null; initializingInstance = null; state = 'idle'; activeModelId = null;
    executionMode = 'cpu'; resolvedDevice = 'cpu'; gpuOffloadedLayers = null; gpuTotalLayers = null;
    attemptingGpu = false; hasCompletedGpuChat = false; loadMs = null; lastError = null;
    return Promise.all([disposeInstance(prevA), prevI !== prevA ? disposeInstance(prevI) : null]).then(() => {});
  }
  const unload = async () => { await beginTeardown(); };
  const unloadForContextLoss = () => {
    if (attemptingGpu || resolvedDevice === 'webgpu' || resolvedDevice === 'webgpu-unconfirmed') {
      gpuDisabledForSession = true;
    }
    return beginTeardown();
  };

  async function load({ modelId = DEFAULT_MODEL_ID, contextLength = 2048, signal } = {}) {
    if (signal?.aborted) throw createAbortError('Model load aborted.');
    if (!Number.isInteger(contextLength) || contextLength < 256 || contextLength > 32768) throw new Error(`Invalid contextLength (${String(contextLength)}).`);
    const spec = _getModelSpec(modelId);
    if (!spec) throw new Error(`Unknown model ID "${String(modelId)}".`);
    if (!_digestFn && _WllamaClass === Wllama) checkBrowserPrerequisites();

    const manifestUrl = assertAllowedMirrorUrl(spec.manifestUrl, MODELS_ORIGIN);
    const firstShardUrl = assertAllowedMirrorUrl(getFirstShardUrl(spec), MODELS_ORIGIN);
    const expectedShardUrls = spec.manifest.shards.map((s) => assertAllowedMirrorUrl(`${MODELS_BASE_URL}/${spec.id}/${s.file}`, MODELS_ORIGIN));

    const myToken = ++loadToken;
    abort(); clearIdleTimer();
    const prev = [activeInstance, initializingInstance].filter(Boolean);
    activeInstance = null; activeGpuObserver = null; initializingInstance = null; hasCompletedGpuChat = false;
    const controller = new AbortController();
    activeLoadController = controller;
    const onLoadAbort = () => {
      if (loadToken === myToken && initializingInstance) {
        const initInst = initializingInstance;
        initializingInstance = null;
        void disposeInstance(initInst);
      }
    };
    const onAbort = () => controller.abort();
    controller.signal.addEventListener('abort', onLoadAbort, { once: true });
    signal?.addEventListener('abort', onAbort, { once: true });
    state = 'loading'; activeModelId = spec.id; lastError = null;
    const assertLive = () => { if (loadToken !== myToken || controller.signal.aborted || signal?.aborted) throw createAbortError('Model load aborted.'); };

    const startTime = performance.now();
    let instance = null;
    try {
      await Promise.all(prev.map(disposeInstance)); assertLive();
      emitProgress({ phase: 'downloading', modelId: spec.id, progress: null, indeterminate: true, message: `Verifying manifest for ${spec.name}…` });
      const resp = await fetchImpl(manifestUrl, { credentials: 'omit', mode: 'cors', signal: controller.signal }); assertLive();
      if (!resp?.ok) throw new Error(`Manifest fetch failed (HTTP ${resp?.status ?? 'error'}).`);
      const rawManifest = await readBoundedBytes(resp, MAX_MANIFEST_BYTES, controller.signal); assertLive();
      if ((await sha256Hex(rawManifest, { digestFn: _digestFn })) !== spec.manifestSha256.toLowerCase()) throw new Error('Manifest SHA-256 mismatch.');
      const manifest = JSON.parse(textDecoder.decode(rawManifest));
      const schemaErr = validateManifest(manifest);
      if (schemaErr) throw new Error(`Invalid manifest: ${schemaErr}`);
      if (manifest.shards.length !== expectedShardUrls.length) throw new Error('Manifest shard count differs from pinned catalog.');

      const manager = new _ModelManagerClass({ logger: LoggerWithoutDebug, parallelDownloads: 4, allowOffline: true });
      const cachedModel = await manager.getModelOrDownload({ url: firstShardUrl }, {
        signal: controller.signal, connections: 2,
        progressCallback: ({ loaded, total }) => {
          if (loadToken !== myToken || activeLoadController !== controller || controller.signal.aborted) return;
          emitProgress({
            phase: 'downloading',
            modelId: spec.id,
            progress: total > 0 ? Math.min(94, Math.floor((loaded / total) * 94)) : null,
            indeterminate: !(total > 0),
            message: total > 0
              ? `Downloading ${spec.name}: ${(loaded / 1048576).toFixed(0)} / ${(total / 1048576).toFixed(0)} MB`
              : `Downloading ${spec.name}: ${(loaded / 1048576).toFixed(0)} MB…`,
          });
        },
      });
      assertLive();
      const rawBlobs = await cachedModel.open(); assertLive();
      if (!Array.isArray(rawBlobs) || rawBlobs.length !== manifest.shards.length) {
        await Promise.resolve(cachedModel.remove?.()).catch(() => {});
        throw new Error('Cached model shard count mismatch.');
      }
      // Detach every shard into a plain Blob slice to strip Wllama's OPFS WeakMap.
      const detachedBlobs = rawBlobs.map((b, i) => {
        if (!b || typeof b.slice !== 'function' || typeof b.size !== 'number') throw new Error(`Shard ${i + 1} is not a valid Blob.`);
        return b.slice(0, b.size, 'application/octet-stream');
      });

      emitProgress({ phase: 'verifying', modelId: spec.id, progress: 95, indeterminate: false, message: `Verifying ${manifest.shardCount} shards (SHA-256)…` });
      for (let i = 0; i < detachedBlobs.length; i += 1) {
        assertLive();
        const expected = manifest.shards[i], shard = detachedBlobs[i];
        const fail = async (msg) => { await Promise.resolve(cachedModel.remove?.()).catch(() => {}); throw new Error(msg); };
        if (shard.size !== expected.bytes) await fail(`Shard ${i + 1} byte length mismatch.`);
        if (!(await verifyGgufMagic(shard)).ok) await fail(`Shard ${i + 1} failed GGUF header check.`);
        if ((await sha256Hex(shard, { digestFn: _digestFn })) !== expected.sha256.toLowerCase()) await fail(`Shard ${i + 1} SHA-256 mismatch.`);
        assertLive();
        emitProgress({ phase: 'verifying', modelId: spec.id, progress: 95 + Math.min(3, Math.floor(((i + 1) / detachedBlobs.length) * 3)), indeterminate: false, message: `Verifying ${spec.name}: shard ${i + 1}/${detachedBlobs.length}` });
      }
      assertLive();
      const gpuProbe = gpuDisabledForSession
        ? { supported: false, reason: 'disabled-for-session' }
        : await probeWebGpuSupport({ navigator: _navigator, wasm: _wasm, timeoutMs: _webGpuTimeoutMs, signal: controller.signal });
      assertLive();

      const initInstance = async ({ useGpu, isFallback = false }) => {
        const observer = useGpu
          ? createGpuLogObserver({
            onDeviceLost: () => {
              if (loadToken === myToken) gpuDisabledForSession = true;
            },
          })
          : null;
        attemptingGpu = useGpu;
        executionMode = useGpu ? 'webgpu' : 'cpu';
        const message = useGpu
          ? `Initializing ${spec.name} on WebGPU…`
          : (isFallback ? `WebGPU unavailable — initializing ${spec.name} on CPU…` : `Initializing ${spec.name} on CPU…`);
        emitProgress({ phase: 'loading', modelId: spec.id, progress: null, indeterminate: true, message });
        const nextInstance = new _WllamaClass(
          { default: DEFAULT_WASM_URL },
          {
            logger: observer ? observer.logger : LoggerWithoutDebug,
            suppressNativeLog: !useGpu,
            allowOffline: true,
            parallelDownloads: 4,
          },
        );
        instance = nextInstance;
        initializingInstance = nextInstance;
        nextInstance.setCompat({ wasm: DEFAULT_COMPAT_WASM_URL });
        const batchSize = useGpu ? 256 : 64;
        await nextInstance.loadModel(detachedBlobs, {
          n_ctx: contextLength,
          n_batch: batchSize,
          n_ubatch: batchSize,
          n_gpu_layers: useGpu ? 999 : 0,
          n_threads: computeThreadCount(),
          n_parallel: 1,
          n_cache_reuse: 256,
          warmup: false,
        });
        assertLive();
        return { instance: nextInstance, observer };
      };

      let initialized = null;
      let gpuObsState = null;
      if (gpuProbe.supported) {
        try {
          initialized = await initInstance({ useGpu: true });
          initialized.observer.stopLoadCapture();
          gpuObsState = initialized.observer.readState();
          if (gpuObsState.gpuFailed) {
            throw new Error('WebGPU failed during model initialization.');
          }
        } catch (gpuErr) {
          const aborted = isAbortError(gpuErr, signal) || controller.signal.aborted || loadToken !== myToken;
          if (aborted) throw gpuErr;
          gpuDisabledForSession = true;
          if (instance) {
            if (initializingInstance === instance) initializingInstance = null;
            await disposeInstance(instance);
            instance = null;
          }
          assertLive();
          attemptingGpu = false;
          gpuObsState = null;
          initialized = await initInstance({ useGpu: false, isFallback: true });
        }
      } else {
        initialized = await initInstance({ useGpu: false, isFallback: false });
      }

      assertLive();
      if (initialized.observer) {
        const obs = gpuObsState ?? initialized.observer.readState();
        if (obs.offloadedLayers !== null && obs.offloadedLayers > 0 && !obs.gpuFailed) {
          resolvedDevice = 'webgpu';
          executionMode = 'webgpu';
          gpuOffloadedLayers = obs.offloadedLayers;
          gpuTotalLayers = obs.totalLayers;
        } else if (obs.offloadedLayers === 0 || obs.gpuFailed) {
          resolvedDevice = 'cpu';
          executionMode = 'cpu';
          gpuOffloadedLayers = obs.offloadedLayers;
          gpuTotalLayers = obs.totalLayers;
          gpuDisabledForSession = true;
        } else {
          resolvedDevice = 'webgpu-unconfirmed';
          executionMode = 'webgpu';
          gpuOffloadedLayers = null;
          gpuTotalLayers = null;
        }
      } else {
        resolvedDevice = 'cpu';
        executionMode = 'cpu';
        gpuOffloadedLayers = null;
        gpuTotalLayers = null;
      }

      attemptingGpu = false;
      initializingInstance = null; activeInstance = initialized.instance; activeGpuObserver = initialized.observer; instance = null;
      loadMs = Math.round(performance.now() - startTime); state = 'ready'; lastError = null; resetIdle();
      emitProgress({
        phase: 'ready',
        modelId: spec.id,
        resolvedDevice,
        progress: 100,
        loadMs,
        message: formatReadyMessage(spec.name, resolvedDevice, loadMs),
      });
      return getStatus();
    } catch (err) {
      const wasAborted = isAbortError(err, signal) || controller.signal.aborted;
      if (!controller.signal.aborted) controller.abort();
      if (instance) { if (initializingInstance === instance) initializingInstance = null; await disposeInstance(instance); }
      if (loadToken === myToken) {
        activeInstance = null; activeGpuObserver = null; initializingInstance = null; attemptingGpu = false;
        executionMode = 'cpu'; resolvedDevice = 'cpu'; gpuOffloadedLayers = null; gpuTotalLayers = null;
        if (wasAborted) { state = 'idle'; activeModelId = null; lastError = null; throw createAbortError('Model load aborted.'); }
        state = 'error'; lastError = formatSafeError(err);
      }
      throw new Error(formatSafeError(err));
    } finally {
      controller.signal.removeEventListener('abort', onLoadAbort);
      signal?.removeEventListener('abort', onAbort);
      if (activeLoadController === controller) activeLoadController = null;
    }
  }

  async function* chat(messages, { maxTokens = 320, temperature = 0.2, enableThinking = false, signal } = {}) {
    if (signal?.aborted) throw createAbortError('Generation aborted.');
    const inst = activeInstance;
    if (!inst || state === 'loading') throw new Error('No local model is currently loaded.');
    if (state === 'generating') throw new Error('A generation is already in progress.');
    if (!Array.isArray(messages) || messages.length === 0) throw new Error('messages must be a non-empty array.');

    const activeDevice = resolvedDevice;
    const isGpuDevice = activeDevice === 'webgpu' || activeDevice === 'webgpu-unconfirmed';
    const isConfirmedGpu = activeDevice === 'webgpu';
    const isFirstGpuTurn = isGpuDevice && !hasCompletedGpuChat;
    const chatObserver = activeGpuObserver;
    const tag = deviceProgressTag(activeDevice);
    const controller = new AbortController();
    activeChatControllers.add(controller);
    const onAbort = () => controller.abort();
    signal?.addEventListener('abort', onAbort, { once: true });
    clearIdleTimer(); state = 'generating';
    emitProgress({
      phase: 'prompt',
      modelId: activeModelId,
      resolvedDevice: activeDevice,
      firstGpuTurn: isFirstGpuTurn,
      progress: null,
      indeterminate: true,
      message: isFirstGpuTurn
        ? (isConfirmedGpu
          ? 'Compiling WebGPU shaders & reading prompt… (first answer takes a moment)'
          : 'Preparing model & reading prompt locally… (first answer takes a moment)')
        : `Processing prompt ${tag}…`,
    });
    const queue = []; let wake = null, done = false, producerErr = null;
    let emittedStreaming = false, emittedPostPrefill = false, lastPromptProcessed = -1, lastPromptPct = -1;
    const notify = () => { if (wake) { const fn = wake; wake = null; fn(); } };
    controller.signal.addEventListener('abort', notify, { once: true });
    const producer = Promise.resolve().then(() => inst.createChatCompletion({
      messages: messages.map((m) => ({ role: m.role, content: String(m.content ?? '') })),
      stream: true, max_tokens: maxTokens, temperature, top_p: 0.9, abortSignal: controller.signal,
      cache_prompt: true, return_progress: true,
      chat_template_kwargs: { enable_thinking: Boolean(enableThinking) },
      onData: (chunk) => { if (!controller.signal.aborted && activeInstance === inst) { queue.push(chunk); notify(); } },
    })).then(() => { done = true; notify(); }, (err) => { producerErr = err; done = true; notify(); });
    const filter = createThinkingFilter();
    try {
      while (true) {
        if (controller.signal.aborted || activeInstance !== inst) throw createAbortError('Generation aborted.');
        if (queue.length === 0) { if (done) break; await new Promise((resolve) => { wake = resolve; }); continue; }
        const chunk = queue.shift();
        const pp = chunk?.prompt_progress;
        if (pp && typeof pp === 'object' && Number.isFinite(pp.total) && pp.total > 0) {
          const total = Math.round(pp.total);
          const processed = Math.max(0, Math.min(total, Math.round(Number(pp.processed ?? 0))));
          if (processed < total) {
            const pct = Math.max(0, Math.min(100, Math.round((processed / total) * 100)));
            if (processed !== lastPromptProcessed || pct !== lastPromptPct) {
              lastPromptProcessed = processed;
              lastPromptPct = pct;
              emitProgress({
                phase: 'prompt',
                modelId: activeModelId,
                resolvedDevice: activeDevice,
                firstGpuTurn: isFirstGpuTurn,
                progress: processed > 0 ? pct : null,
                indeterminate: processed <= 0,
                promptProgress: { processed, total, cache: Number.isFinite(pp.cache) ? Math.round(pp.cache) : 0 },
                message: isFirstGpuTurn
                  ? (isConfirmedGpu
                    ? (processed === 0
                      ? `Compiling WebGPU shaders & reading prompt (0 / ${total} tokens)…`
                      : `Reading prompt ${tag}: ${processed} / ${total} tokens (${pct}%) — compiling shaders…`)
                    : (processed === 0
                      ? `Preparing model & reading prompt locally (0 / ${total} tokens)…`
                      : `Reading prompt ${tag}: ${processed} / ${total} tokens (${pct}%) — first run…`))
                  : `Reading prompt ${tag}: ${processed} / ${total} tokens (${pct}%)`,
              });
            }
          } else if (!emittedStreaming && !emittedPostPrefill) {
            emittedPostPrefill = true;
            emitProgress({ phase: 'generating', modelId: activeModelId, resolvedDevice: activeDevice, progress: null, indeterminate: true, message: `Generating response ${tag}…` });
          }
        }
        const raw = typeof chunk?.choices?.[0]?.delta?.content === 'string' ? chunk.choices[0].delta.content : '';
        const visible = raw ? filter.push(raw) : '';
        if (visible) {
          if (isGpuDevice) hasCompletedGpuChat = true;
          if (!emittedStreaming) {
            emittedStreaming = true;
            emitProgress({ phase: 'streaming', modelId: activeModelId, resolvedDevice: activeDevice, progress: null, indeterminate: true, message: `Generating response ${tag}…` });
          }
          yield { delta: visible, done: false };
        }
      }
      if (producerErr) throw producerErr;
      yield { delta: filter.flush(), done: true };
    } finally {
      signal?.removeEventListener('abort', onAbort);
      controller.signal.removeEventListener('abort', notify);
      activeChatControllers.delete(controller);
      await producer;
      if (activeInstance === inst && state === 'generating') {
        const gpuChatFailed = isGpuDevice && (
          Boolean(producerErr && !isAbortError(producerErr, controller.signal) && !signal?.aborted)
          || Boolean(chatObserver?.readState().gpuFailed)
        );
        if (gpuChatFailed) {
          gpuDisabledForSession = true;
          activeInstance = null;
          activeGpuObserver = null;
          state = 'idle';
          activeModelId = null;
          executionMode = 'cpu';
          resolvedDevice = 'cpu';
          gpuOffloadedLayers = null;
          gpuTotalLayers = null;
          loadMs = null;
          lastError = null;
          await disposeInstance(inst);
        } else {
          if (isGpuDevice && !producerErr && !controller.signal.aborted && !signal?.aborted) {
            hasCompletedGpuChat = true;
          }
          state = 'ready';
          resetIdle();
          const spec = _getModelSpec(activeModelId);
          emitProgress({ phase: 'ready', modelId: activeModelId, resolvedDevice: activeDevice, progress: 100, loadMs, message: formatReadyMessage(spec?.name ?? activeModelId, activeDevice) });
        }
      }
    }
  }

  async function clearCache() {
    await beginTeardown();
    const manager = new _ModelManagerClass({ logger: LoggerWithoutDebug, allowOffline: true });
    const cm = manager?.cacheManager;
    if (cm && typeof cm.getNameFromURL === 'function' && typeof cm.deleteMany === 'function') {
      const spec = _getModelSpec(DEFAULT_MODEL_ID);
      const keys = new Set();
      for (const s of spec?.manifest?.shards ?? []) keys.add(await cm.getNameFromURL(`${MODELS_BASE_URL}/${spec.id}/${s.file}`));
      for (const url of RETIRED_MODEL_SHARD_URLS) keys.add(await cm.getNameFromURL(url));
      await cm.deleteMany((entry) => Boolean(entry?.name && keys.has(entry.name)));
      if (typeof cm.sb?.delete === 'function') {
        for (const k of keys) {
          await Promise.resolve(cm.sb.delete(k)).catch(() => {});
          await Promise.resolve(cm.sb.delete(`__metadata__${k}`)).catch(() => {});
          await Promise.resolve(cm.sb.delete(`__metadata____partial__${k}`)).catch(() => {});
        }
      }
    } else if (typeof manager.clear === 'function') {
      await manager.clear();
    } else if (typeof cm?.clear === 'function') {
      await cm.clear();
    }
    return { ok: true };
  }

  return Object.freeze({ load, chat, abort, unload, unloadForContextLoss, clearCache, getStatus });
}
