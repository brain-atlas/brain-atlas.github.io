/**
 * Opt-in local browser-LLM runtime wrapping `@wllama/wllama@4.1.0`.
 *
 * Dynamically imported ONLY after explicit user opt-in.
 * Importing this module performs zero side effects (no Wllama instantiation,
 * no WASM fetch, no worker creation, and no OPFS access).
 *
 * Security & coexistence guarantees:
 * - Same-origin `wllama.wasm` only (`wllama.setCompat(null)` — never loads remote compat WASM,
 *   and custom `wasmUrl` overrides are rejected).
 * - Pinned read-only CloudFront mirror only (`MODELS_ORIGIN`), never falls back to Hugging Face.
 * - Caps `manifest.json` streaming to 64 KiB before authentication and verifies `manifest.json`
 *   SHA-256 plus every shard's byte length, GGUF magic header, and SHA-256 digest on plain
 *   detached `Blob` slices (stripping Wllama's OPFS `WeakMap` path association) before calling
 *   `wllama.loadModel(verifiedBlobs, ...)`.
 * - Supports zero-network `localModelBlobs` loading with synchronous snapshotting and `GGUF`
 *   magic verification on every shard.
 * - Enforces `n_parallel: 1`, `warmup: false`, bounded idle auto-unload, synchronous load
 *   cancellation, and synchronous `unloadForContextLoss()` (including initializing workers)
 *   for WebGL coexistence.
 *
 * Transport sanitization and streaming adapter patterns adapted from
 * `browser-llm-wasm@25fd058` (`packages/sdk/src/providers/wllama-adapter.ts`, MIT License).
 */

import { LoggerWithoutDebug, ModelManager, Wllama } from '@wllama/wllama';
import {
  DEFAULT_MODEL_ID,
  MODEL_CATALOG,
  MODELS_BASE_URL,
  MODELS_ORIGIN,
  getFirstShardUrl,
  getModelSpec,
} from './catalog.js';
import {
  verifyGgufMagic,
  verifyManifestJson,
  verifyModelShardsAgainstManifest,
} from './integrity.js';
import { StreamingThinkingParser } from './thinking-parser.js';
import {
  assertAllowedMirrorUrl,
  parseShardUrl,
  sanitizeUrlForDisplay,
} from './urls.js';

const DEFAULT_WASM_URL = new URL('@wllama/wllama/esm/wasm/wllama.wasm', import.meta.url).href;

export const DEFAULT_IDLE_UNLOAD_MS = 300_000;
export const MAX_MANIFEST_BYTES = 65_536;

const MIN_IDLE_UNLOAD_MS = 1_000;
const MAX_IDLE_UNLOAD_MS = 3_600_000;
const MIN_CONTEXT_LENGTH = 256;
const MAX_CONTEXT_LENGTH = 32768;
const URL_IN_TEXT_RE = /https?:\/\/[^\s"'<>)]+/gi;
const LOCAL_SPLIT_SHARD_RE = /^(.+)-(\d{5})-of-(\d{5})\.gguf$/;
const WLLAMA_PREFIX_METADATA = '__metadata__';
const WLLAMA_PREFIX_PARTIAL = '__partial__';

// Minimal WASM module using i8x16.relaxed_swizzle, matching Wllama's relaxed SIMD probe.
const RELAXED_SIMD_PROBE_BYTES = new Uint8Array([
  0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 15,
  1, 13, 0, 65, 0, 253, 15, 65, 0, 253, 15, 253, 128, 2, 11,
]);

/**
 * Safely checks whether WebGPU (`navigator.gpu`) is exposed in the current environment.
 * @returns {boolean}
 */
export function isWebGpuAvailable() {
  return typeof navigator !== 'undefined' && Boolean(navigator?.gpu);
}

/**
 * Safely checks whether WebAssembly JSPI (`WebAssembly.Suspending`) is exposed.
 * Required by Wllama 4.1.0 for WebGPU when remote compat mode is disabled.
 * @returns {boolean}
 */
export function isJspiAvailable() {
  return typeof WebAssembly !== 'undefined' && typeof WebAssembly.Suspending === 'function';
}

/**
 * Safely checks whether WebAssembly relaxed SIMD is supported.
 * @returns {boolean}
 */
export function isRelaxedSimdAvailable() {
  try {
    return (
      typeof WebAssembly !== 'undefined' &&
      typeof WebAssembly.validate === 'function' &&
      WebAssembly.validate(RELAXED_SIMD_PROBE_BYTES)
    );
  } catch {
    return false;
  }
}

/**
 * Checks whether all browser prerequisites for Wllama shared-GPU execution without compat mode hold.
 * @returns {boolean}
 */
export function isSharedGpuAvailable() {
  return isWebGpuAvailable() && isJspiAvailable() && isRelaxedSimdAvailable();
}

function isCrossOriginIsolatedEnv() {
  if (typeof self !== 'undefined' && typeof self.crossOriginIsolated === 'boolean') {
    return self.crossOriginIsolated;
  }
  return Boolean(globalThis.crossOriginIsolated);
}

function computeThreadCount() {
  if (!isCrossOriginIsolatedEnv()) return 1;
  const hw =
    typeof navigator !== 'undefined' && Number.isFinite(navigator.hardwareConcurrency)
      ? navigator.hardwareConcurrency
      : 2;
  return Math.max(1, Math.min(4, (hw || 2) - 1));
}

function createAbortError(message = 'The operation was aborted.') {
  const err = new Error(message);
  err.name = 'AbortError';
  return err;
}

function isAbortError(err) {
  if (!err || typeof err !== 'object') return false;
  return err.name === 'AbortError' || err.name === 'WllamaAbortError';
}

function sanitizeErrorText(text) {
  return String(text).replace(URL_IN_TEXT_RE, (match) => sanitizeUrlForDisplay(match));
}

function formatSafeRuntimeError(err) {
  if (isAbortError(err)) return 'request aborted';
  if (err && typeof err === 'object' && err.name === 'QuotaExceededError') {
    return 'OPFS storage quota exceeded';
  }
  const raw =
    err instanceof Error
      ? err.message
      : err && typeof err === 'object' && typeof err.message === 'string'
        ? err.message
        : String(err);

  const statusMatch =
    raw.match(/\bHTTP\s+(\d{3})\b/i) ?? raw.match(/\bstatus(?:\s+code)?[:\s]+(\d{3})\b/i);
  if (statusMatch) return `HTTP ${statusMatch[1]}`;

  const lower = raw.toLowerCase();
  if (lower.includes('offline') || lower.includes('networkerror') || lower.includes('failed to fetch')) {
    return 'network error';
  }
  if (lower.includes('quotaexceeded') || lower.includes('no space available')) {
    return 'OPFS storage quota exceeded';
  }
  if (lower.includes('cannot allocate webassembly.memory') || lower.includes('out of memory')) {
    return 'WASM memory allocation error';
  }
  if (lower.includes('fetch wasm')) {
    return 'failed to fetch wasm runtime';
  }
  return sanitizeErrorText(raw);
}

function snapshotAndDetachLocalBlobs(blobs) {
  if (!Array.isArray(blobs) || blobs.length === 0) {
    throw new Error('localModelBlobs must be a non-empty array of Blob or File objects.');
  }
  const snapshot = Array.from(blobs);
  const shardMeta = [];
  let splitCount = 0;

  for (let i = 0; i < snapshot.length; i += 1) {
    const item = snapshot[i];
    if (
      !item ||
      typeof item !== 'object' ||
      typeof item.size !== 'number' ||
      !Number.isSafeInteger(item.size) ||
      item.size < 4 ||
      typeof item.arrayBuffer !== 'function' ||
      typeof item.slice !== 'function'
    ) {
      throw new Error(
        `localModelBlobs[${i}] must be a valid Blob or File of at least 4 bytes.`,
      );
    }
    const name = typeof item.name === 'string' ? item.name.trim() : '';
    const match = name ? LOCAL_SPLIT_SHARD_RE.exec(name) : null;
    if (match) {
      splitCount += 1;
      shardMeta.push({
        item,
        base: match[1],
        current: Number.parseInt(match[2], 10),
        total: Number.parseInt(match[3], 10),
      });
    } else {
      shardMeta.push({ item, base: null, current: null, total: null });
    }
  }

  let ordered = snapshot;
  if (splitCount > 0) {
    if (splitCount !== snapshot.length) {
      throw new Error(
        'Ambiguous local GGUF file set: cannot mix split shard files with non-split or unnamed inputs.',
      );
    }
    const expectedBase = shardMeta[0].base;
    const expectedTotal = shardMeta[0].total;
    if (!Number.isInteger(expectedTotal) || expectedTotal < 1) {
      throw new Error('Invalid local split GGUF shard total.');
    }
    if (expectedTotal !== snapshot.length) {
      throw new Error(
        `Incomplete or mismatched local split GGUF set: expected ${expectedTotal} shards, received ${snapshot.length}.`,
      );
    }
    const seen = new Set();
    for (const meta of shardMeta) {
      if (meta.base !== expectedBase || meta.total !== expectedTotal) {
        throw new Error(
          'Ambiguous local split GGUF set: shards do not belong to the same model prefix and shard total.',
        );
      }
      if (meta.current < 1 || meta.current > expectedTotal || seen.has(meta.current)) {
        throw new Error(
          `Invalid or duplicate local split GGUF shard index (${meta.current} of ${expectedTotal}).`,
        );
      }
      seen.add(meta.current);
    }
    ordered = [...shardMeta]
      .sort((a, b) => a.current - b.current)
      .map((meta) => meta.item);
  }

  const detached = [];
  for (let i = 0; i < ordered.length; i += 1) {
    const item = ordered[i];
    detached.push(item.slice(0, item.size, 'application/octet-stream'));
  }
  return detached;
}

async function readBoundedResponseBytes(response, maxBytes, signal) {
  if (signal?.aborted) {
    throw createAbortError('Manifest fetch was aborted.');
  }

  const contentLengthHeader = response.headers?.get?.('content-length');
  if (
    contentLengthHeader !== null &&
    contentLengthHeader !== undefined &&
    contentLengthHeader !== ''
  ) {
    const declaredLength = Number(contentLengthHeader);
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      await Promise.resolve(response.body?.cancel?.()).catch(() => {});
      throw new Error(
        `Mirror manifest exceeds maximum allowed size (${declaredLength} > ${maxBytes} bytes).`,
      );
    }
  }

  if (!response.body || typeof response.body.getReader !== 'function') {
    throw new Error(
      'Mirror manifest response body is not streamable; refusing unbounded read.',
    );
  }

  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      if (signal?.aborted) {
        await Promise.resolve(reader.cancel?.()).catch(() => {});
        throw createAbortError('Manifest read was aborted.');
      }
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        const chunk =
          value instanceof Uint8Array
            ? value
            : ArrayBuffer.isView(value)
              ? new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
              : new Uint8Array(value);
        total += chunk.byteLength;
        if (total > maxBytes) {
          await Promise.resolve(reader.cancel?.()).catch(() => {});
          throw new Error(
            `Mirror manifest stream exceeded maximum allowed size (${maxBytes} bytes).`,
          );
        }
        chunks.push(chunk);
      }
    }
  } finally {
    try {
      reader.releaseLock?.();
    } catch {
      // Ignore if reader lock was already released.
    }
  }

  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return combined;
}

function resolveCachedModelId(rawUrl) {
  const safeUrl = sanitizeUrlForDisplay(rawUrl);
  for (const spec of MODEL_CATALOG) {
    if (getFirstShardUrl(spec) === safeUrl) {
      return spec.id;
    }
  }
  try {
    const parsed = new URL(safeUrl);
    if (parsed.pathname.startsWith('/models/')) {
      const seg = parsed.pathname.slice('/models/'.length).split('/')[0];
      if (seg) return seg;
    }
    const base = parsed.pathname.split('/').filter(Boolean).pop();
    return base || 'cached-model';
  } catch {
    return 'cached-model';
  }
}

function mapChatMessages(messages) {
  if (!Array.isArray(messages) || messages.length === 0) {
    throw new Error('chat() requires a non-empty messages array.');
  }
  const normalized = [];
  for (let i = 0; i < messages.length; i += 1) {
    const msg = messages[i];
    if (!msg || typeof msg !== 'object') {
      throw new Error(`messages[${i}] must be an object with role and content.`);
    }
    const { role, content } = msg;
    if (role !== 'system' && role !== 'user' && role !== 'assistant') {
      throw new Error(`Unsupported message role at messages[${i}]: "${String(role)}".`);
    }
    if (typeof content !== 'string') {
      throw new Error(`messages[${i}].content must be a string.`);
    }
    normalized.push({ role, content });
  }
  return normalized;
}

const FIREFOX_WEBGPU_SLOW_WARNING_RE = /WebGPU on Firefox is slower than on other browsers/i;

function createFilteredWllamaLogger() {
  const base = LoggerWithoutDebug;
  return {
    ...base,
    warn(...args) {
      const first = typeof args[0] === 'string' ? args[0] : '';
      if (FIREFOX_WEBGPU_SLOW_WARNING_RE.test(first)) {
        base.debug?.(...args);
        return;
      }
      console.warn(...args);
    },
  };
}

const FILTERED_WLLAMA_LOGGER = createFilteredWllamaLogger();

/**
 * Creates a stateful local browser-LLM runtime instance backed by `@wllama/wllama`.
 * @param {object} [options]
 * @param {(event: object) => void} [options.onProgress]
 * @param {number} [options.idleUnloadMs]
 * @param {typeof fetch} [options.fetchImpl]
 */
export function createBrowserLlmRuntime(options = {}) {
  const {
    onProgress,
    wasmUrl,
    idleUnloadMs = DEFAULT_IDLE_UNLOAD_MS,
    fetchImpl = globalThis.fetch,
    _WllamaClass = Wllama,
    _ModelManagerClass = ModelManager,
    _getModelSpec = getModelSpec,
    _checkWebGpuSupport,
    _checkJspiSupport,
    _checkRelaxedSimdSupport,
  } = options;

  if (wasmUrl !== undefined) {
    throw new Error(
      'Custom wasmUrl overrides are not allowed; Wllama WASM must load same-origin.',
    );
  }

  if (
    typeof idleUnloadMs !== 'number' ||
    !Number.isFinite(idleUnloadMs) ||
    idleUnloadMs < MIN_IDLE_UNLOAD_MS ||
    idleUnloadMs > MAX_IDLE_UNLOAD_MS
  ) {
    throw new RangeError(
      `Invalid idleUnloadMs (${String(idleUnloadMs)}): expected a finite number between ${MIN_IDLE_UNLOAD_MS} and ${MAX_IDLE_UNLOAD_MS}.`,
    );
  }

  let state = 'idle';
  let activeInstance = null;
  let initializingInstance = null;
  let activeModelId = null;
  let requestedExecutionMode = null;
  let resolvedDevice = null;
  let loadMs = null;
  let lastError = null;
  let idleTimer = null;
  let loadToken = 0;
  let activeLoadController = null;
  let activeLoadAbort = null;
  let pendingDownloadPromise = null;
  const inFlightCacheOps = new Set();
  const seenMirrorShardUrls = new Set();
  const seenMirrorModelsById = new Map();
  let clearQueueTail = Promise.resolve();
  const activeChatControllers = new Set();
  const exitedInstances = new WeakSet();

  function emitProgress(event) {
    if (typeof onProgress === 'function') {
      try {
        onProgress(event);
      } catch {
        // Isolate observer exceptions so progress callbacks cannot break teardown or leak workers.
      }
    }
  }

  function trackCacheOp(promise) {
    let tracked;
    tracked = Promise.resolve(promise).finally(() => {
      inFlightCacheOps.delete(tracked);
    });
    tracked.catch(() => {});
    inFlightCacheOps.add(tracked);
    return promise;
  }

  function evictCachedModel(model) {
    return trackCacheOp(Promise.resolve().then(() => model.remove()));
  }

  async function drainNonClearCacheOps() {
    while (pendingDownloadPromise || inFlightCacheOps.size > 0) {
      const snapshot = [];
      if (pendingDownloadPromise) snapshot.push(pendingDownloadPromise);
      for (const p of inFlightCacheOps) snapshot.push(p);
      if (snapshot.length === 0) break;
      await Promise.allSettled(snapshot);
    }
  }

  async function drainPendingCacheOps() {
    while (true) {
      const tail = clearQueueTail;
      await tail;
      const snapshot = [];
      if (pendingDownloadPromise) snapshot.push(pendingDownloadPromise);
      for (const p of inFlightCacheOps) snapshot.push(p);
      if (snapshot.length === 0 && clearQueueTail === tail) break;
      if (snapshot.length > 0) {
        await Promise.allSettled(snapshot);
      }
    }
  }

  function collectKnownModelShardLists() {
    const lists = [];
    const seenIds = new Set();
    for (const spec of MODEL_CATALOG) {
      seenIds.add(spec.id);
      lists.push({
        modelId: spec.id,
        shardUrls: spec.manifest.shards.map(
          (shard) => `${MODELS_BASE_URL}/${spec.id}/${shard.file}`,
        ),
      });
    }
    for (const [modelId, shardUrls] of seenMirrorModelsById.entries()) {
      if (!seenIds.has(modelId)) {
        seenIds.add(modelId);
        lists.push({ modelId, shardUrls });
      }
    }
    return lists;
  }

  function collectKnownShardUrls() {
    const urls = new Set();
    for (const { shardUrls } of collectKnownModelShardLists()) {
      for (const url of shardUrls) {
        urls.add(url);
      }
    }
    for (const url of seenMirrorShardUrls) {
      urls.add(url);
    }
    return urls;
  }

  async function collectKnownShardKeys(manager) {
    const knownUrls = new Set();
    const knownPayloadKeys = new Set();
    const knownMetadataKeys = new Set();
    const modelByShardKey = new Map();
    const cm = manager?.cacheManager;
    const canHash = typeof cm?.getNameFromURL === 'function';

    async function registerUrl(url, owner) {
      knownUrls.add(url);
      if (!canHash) return;
      const key = await cm.getNameFromURL(url);
      if (typeof key === 'string' && key.length > 0) {
        knownPayloadKeys.add(key);
        knownMetadataKeys.add(`${WLLAMA_PREFIX_METADATA}${WLLAMA_PREFIX_PARTIAL}${key}`);
        knownMetadataKeys.add(`${WLLAMA_PREFIX_METADATA}${key}`);
        if (owner) {
          owner.shardKeys.add(key);
          owner.urlByKey.set(key, url);
          modelByShardKey.set(key, owner);
        }
      }
    }

    for (const { modelId, shardUrls } of collectKnownModelShardLists()) {
      const owner = {
        modelId,
        expectedShardCount: shardUrls.length,
        shardKeys: new Set(),
        urlByKey: new Map(),
      };
      for (const url of shardUrls) {
        await registerUrl(url, owner);
      }
    }

    for (const url of seenMirrorShardUrls) {
      if (!knownUrls.has(url)) {
        await registerUrl(url, null);
      }
    }

    return { knownUrls, knownPayloadKeys, knownMetadataKeys, modelByShardKey };
  }

  async function cleanupKnownRawKeys(manager, knownRawKeys) {
    const sb = manager?.cacheManager?.sb;
    if (typeof sb?.delete !== 'function' || knownRawKeys.size === 0) {
      return;
    }
    if (typeof sb.list === 'function') {
      const rawEntries = await sb.list();
      for (const entry of Array.isArray(rawEntries) ? rawEntries : []) {
        if (entry && typeof entry.key === 'string' && knownRawKeys.has(entry.key)) {
          await sb.delete(entry.key);
        }
      }
      return;
    }
    for (const rawKey of knownRawKeys) {
      await sb.delete(rawKey);
    }
  }

  function clearIdleTimer() {
    if (idleTimer !== null) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
  }

  function isContextOverflowRuntimeError(err) {
    if (!err || typeof err !== 'object') {
      return /exceed_context_size_error|exceeds the available context size/i.test(String(err ?? ''));
    }
    return (
      err.type === 'exceed_context_size_error' ||
      err.code === 'CONTEXT_OVERFLOW' ||
      /exceed_context_size_error|exceeds the available context size/i.test(String(err.message ?? ''))
    );
  }

  function resetIdleTimer() {
    clearIdleTimer();
    if (!activeInstance) return;
    idleTimer = setTimeout(() => {
      idleTimer = null;
      void unload().then(() => {
        if (state === 'idle' && !activeInstance && !initializingInstance) {
          emitProgress({
            phase: 'idle',
            reason: 'idle-timeout',
            progress: 0,
            message: 'Model unloaded after inactivity.',
          });
        }
      });
    }, idleUnloadMs);
    if (typeof idleTimer?.unref === 'function') {
      idleTimer.unref();
    }
  }

  function resetStateToIdle() {
    activeInstance = null;
    initializingInstance = null;
    state = 'idle';
    activeModelId = null;
    requestedExecutionMode = null;
    resolvedDevice = null;
    loadMs = null;
    lastError = null;
  }

  function hasLiveWllamaResource(inst) {
    if (!inst || typeof inst !== 'object') return false;
    try {
      if (typeof inst.isModelLoaded === 'function' && inst.isModelLoaded()) {
        return true;
      }
    } catch {
      // Ignore probe errors; fall through to proxy check.
    }
    return Boolean(inst.proxy);
  }

  function disposeInstance(inst, { force = false } = {}) {
    if (!inst) {
      return Promise.resolve();
    }
    if (!force && exitedInstances.has(inst) && !hasLiveWllamaResource(inst)) {
      return Promise.resolve();
    }
    exitedInstances.add(inst);
    try {
      return Promise.resolve(inst.exit?.()).catch(() => {});
    } catch {
      return Promise.resolve();
    }
  }

  function abort() {
    if (activeLoadAbort) {
      activeLoadAbort();
    } else if (activeLoadController && !activeLoadController.signal.aborted) {
      activeLoadController.abort();
    }
    for (const controller of activeChatControllers) {
      if (!controller.signal.aborted) {
        controller.abort();
      }
    }
  }

  function beginTeardown() {
    loadToken += 1;
    abort();
    activeLoadController = null;
    activeLoadAbort = null;
    clearIdleTimer();
    const prevActive = activeInstance;
    const prevInit = initializingInstance;
    resetStateToIdle();
    const exits = [];
    if (prevActive) exits.push(disposeInstance(prevActive));
    if (prevInit && prevInit !== prevActive) exits.push(disposeInstance(prevInit));
    return exits.length > 0 ? Promise.all(exits).then(() => {}) : Promise.resolve();
  }

  async function unload() {
    await beginTeardown();
  }

  function unloadForContextLoss() {
    return beginTeardown();
  }

  function getStatus() {
    return Object.freeze({
      state,
      modelId: activeModelId,
      executionMode: requestedExecutionMode,
      requestedExecutionMode,
      resolvedDevice,
      loadMs,
      lastError,
      crossOriginIsolated: isCrossOriginIsolatedEnv(),
    });
  }

  function checkSharedGpuPrereqs() {
    const hasWebGpu =
      typeof _checkWebGpuSupport === 'function'
        ? Boolean(_checkWebGpuSupport())
        : isWebGpuAvailable();
    const hasJspi =
      typeof _checkJspiSupport === 'function'
        ? Boolean(_checkJspiSupport())
        : isJspiAvailable();
    const hasRelaxedSimd =
      typeof _checkRelaxedSimdSupport === 'function'
        ? Boolean(_checkRelaxedSimdSupport())
        : isRelaxedSimdAvailable();
    return { hasWebGpu, hasJspi, hasRelaxedSimd };
  }

  async function load(loadOptions = {}) {
    const {
      executionMode = 'cpu',
      localModelBlobs = null,
      contextLength = 2048,
      signal,
    } = loadOptions;

    const hasExplicitModelId = loadOptions.modelId !== undefined && loadOptions.modelId !== null;
    const hasLocalBlobs = localModelBlobs !== undefined && localModelBlobs !== null;

    if (hasLocalBlobs && hasExplicitModelId) {
      throw new Error(
        'Cannot combine localModelBlobs with modelId; choose either local GGUF blobs or a pinned mirror model.',
      );
    }
    if (executionMode !== 'cpu' && executionMode !== 'shared-gpu') {
      throw new Error(
        `Unsupported executionMode "${String(executionMode)}"; expected "cpu" or "shared-gpu".`,
      );
    }
    if (
      !Number.isInteger(contextLength) ||
      contextLength < MIN_CONTEXT_LENGTH ||
      contextLength > MAX_CONTEXT_LENGTH
    ) {
      throw new Error(
        `Invalid contextLength (${String(contextLength)}): expected integer between ${MIN_CONTEXT_LENGTH} and ${MAX_CONTEXT_LENGTH}.`,
      );
    }
    if (signal?.aborted) {
      throw createAbortError('Model load was aborted.');
    }

    const resolvedModelId = hasLocalBlobs ? 'local-gguf' : (loadOptions.modelId ?? DEFAULT_MODEL_ID);

    let spec = null;
    let verifiedManifestUrl = null;
    let firstShardUrl = null;
    let localBlobs = null;

    if (hasLocalBlobs) {
      localBlobs = snapshotAndDetachLocalBlobs(localModelBlobs);
    } else {
      spec = _getModelSpec(resolvedModelId);
      if (!spec) {
        throw new Error(`Unknown model ID "${String(resolvedModelId)}".`);
      }
      verifiedManifestUrl = assertAllowedMirrorUrl(spec.manifestUrl, MODELS_ORIGIN);
      firstShardUrl = assertAllowedMirrorUrl(getFirstShardUrl(spec), MODELS_ORIGIN);
      const parsedShards = parseShardUrl(firstShardUrl);
      const parseModelUrlFn =
        typeof _ModelManagerClass.parseModelUrl === 'function'
          ? _ModelManagerClass.parseModelUrl
          : ModelManager.parseModelUrl;
      const wllamaShards = parseModelUrlFn(firstShardUrl);
      const expectedShardUrls = spec.manifest.shards.map((shard) =>
        assertAllowedMirrorUrl(`${MODELS_BASE_URL}/${spec.id}/${shard.file}`, MODELS_ORIGIN),
      );
      if (
        parsedShards.shardUrls.length !== expectedShardUrls.length ||
        wllamaShards.length !== expectedShardUrls.length ||
        expectedShardUrls.some((url, i) => parsedShards.shardUrls[i] !== url || wllamaShards[i] !== url)
      ) {
        throw new Error(`Shard URL expansion parity check failed for "${spec.id}".`);
      }
      for (const url of expectedShardUrls) {
        seenMirrorShardUrls.add(url);
      }
      seenMirrorModelsById.set(spec.id, [...expectedShardUrls]);
    }

    // Reserve this load attempt synchronously BEFORE any await.
    const myToken = ++loadToken;
    abort();
    clearIdleTimer();
    const prevActive = activeInstance;
    const prevInit = initializingInstance;
    activeInstance = null;
    initializingInstance = null;

    const prevExits = [];
    if (prevActive) prevExits.push(disposeInstance(prevActive));
    if (prevInit && prevInit !== prevActive) prevExits.push(disposeInstance(prevInit));
    const prevExitPromise =
      prevExits.length > 0 ? Promise.all(prevExits).then(() => {}) : Promise.resolve();

    let explicitAbort = false;
    let internalFailureAbort = false;
    const loadController = new AbortController();
    const thisLoadAbort = () => {
      explicitAbort = true;
      if (!loadController.signal.aborted) {
        loadController.abort();
      }
    };
    activeLoadController = loadController;
    activeLoadAbort = thisLoadAbort;
    const onExternalAbort = () => {
      explicitAbort = true;
      if (!loadController.signal.aborted) {
        loadController.abort();
      }
    };
    signal?.addEventListener('abort', onExternalAbort, { once: true });
    if (signal?.aborted) {
      onExternalAbort();
    }

    const onLoadAbort = () => {
      if (loadToken === myToken && initializingInstance) {
        const inst = initializingInstance;
        initializingInstance = null;
        void disposeInstance(inst);
      }
    };
    loadController.signal.addEventListener('abort', onLoadAbort, { once: true });

    state = 'loading';
    activeModelId = resolvedModelId;
    requestedExecutionMode = executionMode;
    resolvedDevice = null;
    loadMs = null;
    lastError = null;

    const isCancelled = () => loadToken !== myToken || loadController.signal.aborted;
    const assertNotCancelled = (message = 'Model load was aborted.') => {
      if (isCancelled()) {
        throw createAbortError(message);
      }
    };
    const emitLoadProgress = (event) => {
      if (isCancelled()) return;
      emitProgress(event);
    };

    let wllama = null;
    let ownedInstance = null;
    const loadStart = performance.now();

    try {
      await prevExitPromise;
      assertNotCancelled();

      if (!hasLocalBlobs) {
        await drainPendingCacheOps();
        assertNotCancelled();
      }

      if (executionMode === 'shared-gpu') {
        const prereqs = checkSharedGpuPrereqs();
        if (!prereqs.hasWebGpu) {
          throw new Error(
            'WebGPU is not available in this browser; switch execution mode to CPU.',
          );
        }
        if (!prereqs.hasJspi) {
          throw new Error(
            'WebAssembly JSPI (WebAssembly.Suspending) is required for shared-GPU execution without compat mode; switch execution mode to CPU.',
          );
        }
        if (!prereqs.hasRelaxedSimd) {
          throw new Error(
            'WebAssembly relaxed SIMD is required for shared-GPU execution without compat mode; switch execution mode to CPU.',
          );
        }
      }

      const nGpuLayers = executionMode === 'shared-gpu' ? 999 : 0;
      const nThreads = computeThreadCount();
      const commonParams = {
        n_ctx: contextLength,
        n_gpu_layers: nGpuLayers,
        n_threads: nThreads,
        n_parallel: 1,
        n_cache_reuse: 256,
        warmup: false,
      };

      let blobsToLoad;

      if (hasLocalBlobs) {
        for (let i = 0; i < localBlobs.length; i += 1) {
          assertNotCancelled('Local GGUF load was aborted.');
          const magic = await verifyGgufMagic(localBlobs[i]);
          assertNotCancelled('Local GGUF load was aborted.');
          if (!magic.ok) {
            throw new Error(
              `Local GGUF header validation failed on shard ${i + 1}: ${magic.reason}`,
            );
          }
        }
        emitLoadProgress({
          phase: 'loading',
          modelId: resolvedModelId,
          executionMode,
          requestedExecutionMode: executionMode,
          progress: 50,
          message: 'Loading local GGUF weights…',
        });
        blobsToLoad = localBlobs;
      } else {
        if (typeof fetchImpl !== 'function') {
          throw new Error('Fetch API is unavailable for mirror manifest verification.');
        }

        emitLoadProgress({
          phase: 'downloading',
          modelId: spec.id,
          executionMode,
          requestedExecutionMode: executionMode,
          progress: 0,
          message: `Verifying manifest for ${spec.name}…`,
        });

        const manifestResponse = await fetchImpl(verifiedManifestUrl, {
          credentials: 'omit',
          mode: 'cors',
          signal: loadController.signal,
        });
        assertNotCancelled();
        if (!manifestResponse.ok) {
          throw new Error(
            `Mirror manifest fetch failed (HTTP ${manifestResponse.status}) for ${sanitizeUrlForDisplay(verifiedManifestUrl)}.`,
          );
        }

        const rawManifestBytes = await readBoundedResponseBytes(
          manifestResponse,
          MAX_MANIFEST_BYTES,
          loadController.signal,
        );
        assertNotCancelled();

        const manifestCheck = await verifyManifestJson(rawManifestBytes, spec.manifestSha256);
        assertNotCancelled();
        if (!manifestCheck.ok) {
          throw new Error(
            `Mirror manifest integrity check failed for "${spec.id}": ${manifestCheck.error}`,
          );
        }
        const verifiedManifest = manifestCheck.manifest;

        const manager = new _ModelManagerClass({
          logger: FILTERED_WLLAMA_LOGGER,
          parallelDownloads: 6,
          allowOffline: true,
        });

        if (manager.cacheManager && typeof manager.cacheManager.download === 'function') {
          const originalCacheDownload = manager.cacheManager.download.bind(manager.cacheManager);
          manager.cacheManager.download = function trackedCacheDownload(...args) {
            const p = Promise.resolve().then(() => originalCacheDownload(...args));
            p.catch(() => {
              if (!loadController.signal.aborted) {
                internalFailureAbort = true;
                loadController.abort();
              }
            });
            return trackCacheOp(p);
          };
        }

        const downloadPromise = Promise.resolve().then(() =>
          manager.getModelOrDownload(
            { url: firstShardUrl },
            {
              signal: loadController.signal,
              connections: 2,
              progressCallback: ({ loaded, total }) => {
                if (isCancelled()) return;
                const pct = total > 0 ? Math.min(95, Math.floor((loaded / total) * 95)) : 0;
                emitLoadProgress({
                  phase: 'downloading',
                  modelId: spec.id,
                  executionMode,
                  requestedExecutionMode: executionMode,
                  progress: pct,
                  loadedBytes: loaded,
                  totalBytes: total,
                  message: `Downloading ${spec.name}: ${(loaded / 1048576).toFixed(0)} / ${(total / 1048576).toFixed(0)} MB`,
                });
              },
            },
          ),
        );

        const trackedDownload = downloadPromise.finally(() => {
          if (pendingDownloadPromise === trackedDownload) {
            pendingDownloadPromise = null;
          }
        });
        trackedDownload.catch(() => {});
        pendingDownloadPromise = trackedDownload;

        const cachedOrDownloadedModel = await downloadPromise;
        assertNotCancelled('Model download was aborted.');

        let rawBlobs;
        try {
          rawBlobs = await cachedOrDownloadedModel.open();
        } catch (openErr) {
          assertNotCancelled('Model load was aborted.');
          let evictionNote = '';
          try {
            await evictCachedModel(cachedOrDownloadedModel);
          } catch (removeErr) {
            evictionNote = ` (failed to evict corrupt cache: ${formatSafeRuntimeError(removeErr)})`;
          }
          throw new Error(
            `Failed to open cached shards for "${spec.id}": ${formatSafeRuntimeError(openErr)}${evictionNote}`,
          );
        }
        assertNotCancelled();

        if (!Array.isArray(rawBlobs)) {
          assertNotCancelled('Model load was aborted.');
          let evictionNote = '';
          try {
            await evictCachedModel(cachedOrDownloadedModel);
          } catch (removeErr) {
            evictionNote = ` (failed to evict corrupt cache: ${formatSafeRuntimeError(removeErr)})`;
          }
          throw new Error(
            `Cached model open() did not return a shard array for "${spec.id}"${evictionNote}.`,
          );
        }

        // Strip Wllama's OPFS WeakMap (`filePaths`) association by slicing every shard in
        // manifest order into a plain Blob before hashing and loading.
        const detachedBlobs = rawBlobs.map((blob, idx) => {
          if (
            !blob ||
            typeof blob !== 'object' ||
            typeof blob.slice !== 'function' ||
            typeof blob.size !== 'number'
          ) {
            throw new Error(`Cached shard ${idx + 1} for "${spec.id}" is not a valid Blob.`);
          }
          return blob.slice(0, blob.size, 'application/octet-stream');
        });

        emitLoadProgress({
          phase: 'verifying',
          modelId: spec.id,
          executionMode,
          requestedExecutionMode: executionMode,
          progress: 96,
          loadedBytes: verifiedManifest.totalBytes,
          totalBytes: verifiedManifest.totalBytes,
          message: `Verifying ${verifiedManifest.shardCount} shards (SHA-256)…`,
        });

        const integrity = await verifyModelShardsAgainstManifest(detachedBlobs, verifiedManifest, {
          signal: loadController.signal,
          onProgress: ({ checkedShards, shardCount, verifiedBytes, totalBytes }) => {
            if (isCancelled()) return;
            const pct = 96 + Math.min(3, Math.floor((checkedShards / shardCount) * 3));
            emitLoadProgress({
              phase: 'verifying',
              modelId: spec.id,
              executionMode,
              requestedExecutionMode: executionMode,
              progress: pct,
              loadedBytes: verifiedBytes,
              totalBytes,
              message: `Verifying ${spec.name}: shard ${checkedShards}/${shardCount}`,
            });
          },
        });

        if (integrity.aborted || isCancelled()) {
          throw createAbortError('Model verification was aborted.');
        }

        if (!integrity.ok) {
          assertNotCancelled('Model load was aborted.');
          let evictionNote = '';
          try {
            await evictCachedModel(cachedOrDownloadedModel);
          } catch (removeErr) {
            evictionNote = ` (failed to evict corrupt cache: ${formatSafeRuntimeError(removeErr)})`;
          }
          throw new Error(
            `Model integrity verification failed for "${spec.id}": ${integrity.error}${evictionNote}`,
          );
        }

        emitLoadProgress({
          phase: 'loading',
          modelId: spec.id,
          executionMode,
          requestedExecutionMode: executionMode,
          progress: 99,
          loadedBytes: verifiedManifest.totalBytes,
          totalBytes: verifiedManifest.totalBytes,
          message: `Initializing ${spec.name} (${executionMode === 'shared-gpu' ? 'shared-GPU' : 'CPU'})…`,
        });

        blobsToLoad = detachedBlobs;
      }

      assertNotCancelled();

      wllama = new _WllamaClass(
        { default: DEFAULT_WASM_URL },
        {
          logger: FILTERED_WLLAMA_LOGGER,
          suppressNativeLog: true,
          allowOffline: true,
          parallelDownloads: 6,
        },
      );
      // Track immediately so unload() / unloadForContextLoss() / abort() can exit it.
      initializingInstance = wllama;
      // Never load remote compatibility WASM from any CDN.
      wllama.setCompat(null);

      // Abort before Wllama creates ProxyToWorker or fetches WASM if cancelled during prepareBlobs().
      if (typeof wllama.getWorkerResources === 'function') {
        const originalGetWorkerResources = wllama.getWorkerResources.bind(wllama);
        wllama.getWorkerResources = () => {
          if (isCancelled()) {
            throw createAbortError('Model load was aborted.');
          }
          return originalGetWorkerResources();
        };
      }

      if (
        executionMode === 'shared-gpu' &&
        typeof wllama.isSupportWebGPU === 'function' &&
        !wllama.isSupportWebGPU()
      ) {
        throw new Error(
          'WebGPU is not available in this browser; switch execution mode to CPU.',
        );
      }

      assertNotCancelled();

      // Load verified plain Blob slices directly so Wllama never performs a second fetch
      // and never reopens OPFS paths by name after verification.
      await wllama.loadModel(blobsToLoad, commonParams);

      if (isCancelled()) {
        if (initializingInstance === wllama) {
          initializingInstance = null;
        }
        await disposeInstance(wllama);
        wllama = null;
        throw createAbortError('Model load was aborted.');
      }

      // Wllama 4.1.0 enforces CPU-only via n_gpu_layers: 0 (noWebGPU: true), but LoadedContextInfo
      // does not expose whether shared-GPU offload actually succeeded or fell back to CPU.
      const effectiveDevice = executionMode === 'shared-gpu' ? 'unconfirmed' : 'cpu';

      if (initializingInstance === wllama) {
        initializingInstance = null;
      }
      activeInstance = wllama;
      ownedInstance = wllama;
      wllama = null;
      resolvedDevice = effectiveDevice;
      loadMs = Math.round(performance.now() - loadStart);
      state = 'ready';
      lastError = null;
      resetIdleTimer();

      const readyLabel = spec ? spec.name : 'Local GGUF';
      const readyMessage =
        effectiveDevice === 'cpu'
          ? `${readyLabel} ready on CPU (${loadMs} ms)`
          : `${readyLabel} ready (shared-GPU requested; backend unconfirmed, ${loadMs} ms)`;

      emitLoadProgress({
        phase: 'ready',
        modelId: resolvedModelId,
        executionMode,
        requestedExecutionMode: executionMode,
        resolvedDevice,
        progress: 100,
        loadMs,
        message: readyMessage,
      });

      return getStatus();
    } catch (err) {
      const wasExternallyAborted =
        loadToken !== myToken ||
        explicitAbort ||
        Boolean(signal?.aborted) ||
        (isAbortError(err) && !internalFailureAbort);

      // Abort any sibling shard downloads or pending operations on failure while preserving err.
      if (!loadController.signal.aborted) {
        internalFailureAbort = true;
        loadController.abort();
      }

      if (wllama) {
        if (initializingInstance === wllama) {
          initializingInstance = null;
        }
        await disposeInstance(wllama);
        wllama = null;
      }

      if (ownedInstance) {
        if (activeInstance === ownedInstance) {
          activeInstance = null;
          clearIdleTimer();
        }
        await disposeInstance(ownedInstance);
        ownedInstance = null;
      }

      if (wasExternallyAborted) {
        if (loadToken === myToken) {
          resetStateToIdle();
        }
        throw createAbortError('Model load was aborted.');
      }

      const safeMessage = formatSafeRuntimeError(err);
      if (loadToken === myToken) {
        activeInstance = null;
        initializingInstance = null;
        state = 'error';
        lastError = safeMessage;
      }
      throw new Error(safeMessage);
    } finally {
      signal?.removeEventListener('abort', onExternalAbort);
      loadController.signal.removeEventListener('abort', onLoadAbort);
      if (activeLoadController === loadController) {
        activeLoadController = null;
      }
      if (activeLoadAbort === thisLoadAbort) {
        activeLoadAbort = null;
      }
    }
  }

  async function* chat(
    messages,
    {
      maxTokens = 512,
      temperature = 0.2,
      topP = 0.9,
      enableThinking = false,
      responseFormat,
      signal,
      onChunk,
    } = {},
  ) {
    if (signal?.aborted) {
      throw createAbortError('Chat generation was aborted.');
    }
    const inst = activeInstance;
    if (!inst || state === 'loading') {
      throw new Error('No local model is currently loaded.');
    }
    if (state === 'generating') {
      throw new Error('A generation is already in progress on the single inference slot.');
    }

    const normalizedMessages = mapChatMessages(messages);
    const controller = new AbortController();
    activeChatControllers.add(controller);
    const onExternalAbort = () => controller.abort();
    signal?.addEventListener('abort', onExternalAbort, { once: true });

    clearIdleTimer();
    state = 'generating';

    const queue = [];
    let wakeConsumer = null;
    let producerDone = false;
    let producerError = null;
    let consumerClosed = false;
    let producerPromise = null;

    function wake() {
      if (wakeConsumer) {
        const fn = wakeConsumer;
        wakeConsumer = null;
        fn();
      }
    }

    const onAbortWake = () => wake();
    controller.signal.addEventListener('abort', onAbortWake, { once: true });

    try {
      const parser = new StreamingThinkingParser();
      const startMs = performance.now();
      let ttftMs;
      let completionTokens = 0;
      let promptTokens;
      let prefillTokPerSec;
      let decodeTokPerSec;
      let finishReason;

      let response_format;
      let grammar;
      if (responseFormat) {
        if (responseFormat.type === 'json_schema') {
          response_format = {
            type: 'json_schema',
            json_schema: {
              name: responseFormat.name ?? 'response',
              schema: responseFormat.schema,
              strict: responseFormat.strict ?? true,
            },
          };
        } else if (responseFormat.type === 'json_object') {
          response_format = { type: 'json_object' };
        } else if (responseFormat.type === 'text') {
          response_format = { type: 'text' };
        } else if (responseFormat.type === 'grammar') {
          grammar = responseFormat.grammar;
        }
      }

      // Use Wllama's callback streaming overload so we observe and join the producer promise
      // directly before releasing the single inference slot, avoiding unhandled rejections.
      producerPromise = Promise.resolve()
        .then(() =>
          inst.createChatCompletion({
            messages: normalizedMessages,
            stream: true,
            max_tokens: maxTokens,
            temperature,
            top_p: topP,
            abortSignal: controller.signal,
            timings_per_token: true,
            ...(response_format ? { response_format } : {}),
            ...(grammar !== undefined ? { grammar } : {}),
            chat_template_kwargs: {
              enable_thinking: Boolean(enableThinking),
            },
            onData: (chunk) => {
              if (consumerClosed || controller.signal.aborted || activeInstance !== inst) {
                return;
              }
              queue.push(chunk);
              wake();
            },
          }),
        )
        .then(
          () => {
            producerDone = true;
            wake();
          },
          (err) => {
            producerError = err;
            producerDone = true;
            wake();
          },
        );

      while (true) {
        if (controller.signal.aborted || activeInstance !== inst) {
          throw createAbortError('Chat generation was aborted.');
        }

        if (queue.length === 0) {
          if (producerDone) break;
          await new Promise((resolve) => {
            wakeConsumer = resolve;
          });
          continue;
        }

        const chunk = queue.shift();
        if (controller.signal.aborted || activeInstance !== inst) {
          throw createAbortError('Chat generation was aborted.');
        }

        const choice = chunk?.choices?.[0];
        if (typeof choice?.finish_reason === 'string') {
          finishReason = choice.finish_reason;
        }
        const deltaObj = choice?.delta;
        const rawDelta = typeof deltaObj?.content === 'string' ? deltaObj.content : '';
        const rawReasoning =
          typeof deltaObj?.reasoning_content === 'string' ? deltaObj.reasoning_content : '';

        if (rawDelta || rawReasoning) {
          if (ttftMs === undefined) {
            ttftMs = Math.round(performance.now() - startMs);
          }
          completionTokens += 1;
          const parsed = rawDelta ? parser.push(rawDelta) : { visible: '', thinking: '' };
          const combinedThinking = `${rawReasoning}${parsed.thinking}`;
          if (parsed.visible || combinedThinking) {
            const outChunk = {
              delta: parsed.visible,
              ...(combinedThinking ? { thinkingDelta: combinedThinking } : {}),
              done: false,
            };
            if (typeof onChunk === 'function') onChunk(outChunk);
            yield outChunk;
          }
        }

        if (chunk?.usage) {
          if (typeof chunk.usage.prompt_tokens === 'number') {
            promptTokens = chunk.usage.prompt_tokens;
          }
          if (
            typeof chunk.usage.completion_tokens === 'number' &&
            chunk.usage.completion_tokens > 0
          ) {
            completionTokens = chunk.usage.completion_tokens;
          }
        }
        if (chunk?.timings) {
          if (chunk.timings.prompt_n > 0) promptTokens = chunk.timings.prompt_n;
          if (chunk.timings.predicted_n > 0) completionTokens = chunk.timings.predicted_n;
          if (chunk.timings.prompt_per_second > 0) prefillTokPerSec = chunk.timings.prompt_per_second;
          if (chunk.timings.predicted_per_second > 0) decodeTokPerSec = chunk.timings.predicted_per_second;
        }
      }

      if (controller.signal.aborted || signal?.aborted || activeInstance !== inst) {
        throw createAbortError('Chat generation was aborted.');
      }

      if (producerError) {
        throw producerError;
      }

      const tail = parser.flush();
      const totalMs = Math.max(1, Math.round(performance.now() - startMs));
      const finalTtft = ttftMs ?? totalMs;
      const decodeWindowSec = Math.max(0.001, (totalMs - finalTtft) / 1000);
      const computedDecodeTps =
        decodeTokPerSec ??
        (completionTokens > 0 ? completionTokens / Math.max(0.001, decodeWindowSec) : 0);

      const finalChunk = {
        delta: tail.visible,
        ...(tail.thinking ? { thinkingDelta: tail.thinking } : {}),
        done: true,
        metrics: {
          modelId: activeModelId,
          requestedExecutionMode,
          resolvedDevice,
          loadMs,
          ttftMs: finalTtft,
          totalMs,
          promptTokens,
          completionTokens,
          prefillTokPerSec,
          decodeTokPerSec: Number(computedDecodeTps.toFixed(2)),
          ...(finishReason !== undefined ? { finishReason } : {}),
        },
      };
      if (typeof onChunk === 'function') onChunk(finalChunk);
      yield finalChunk;
    } catch (err) {
      if (controller.signal.aborted || isAbortError(err)) {
        throw createAbortError('Chat generation was aborted.');
      }
      const wrapped = new Error(formatSafeRuntimeError(err));
      if (isContextOverflowRuntimeError(err)) {
        wrapped.type = 'exceed_context_size_error';
        wrapped.code = 'CONTEXT_OVERFLOW';
      }
      throw wrapped;
    } finally {
      consumerClosed = true;
      if (!producerDone && !controller.signal.aborted) {
        controller.abort();
      }
      if (producerPromise) {
        await producerPromise;
      }
      signal?.removeEventListener('abort', onExternalAbort);
      controller.signal.removeEventListener('abort', onAbortWake);
      activeChatControllers.delete(controller);
      if (activeInstance === inst && state === 'generating') {
        state = 'ready';
        resetIdleTimer();
      }
    }
  }

  async function generateStructured(
    messages,
    schema,
    {
      schemaName = 'plan',
      strict = true,
      maxTokens = 512,
      temperature = 0,
      enableThinking = false,
      signal,
      onProgress,
    } = {},
  ) {
    const startMs = performance.now();
    let tokens = 0;
    let rawText = '';
    let metrics;
    for await (const chunk of chat(messages, {
      maxTokens,
      temperature,
      enableThinking,
      responseFormat: {
        type: 'json_schema',
        name: schemaName,
        schema,
        strict,
      },
      signal,
    })) {
      if (chunk.delta) {
        rawText += chunk.delta;
        tokens += 1;
        if (typeof onProgress === 'function') {
          try {
            onProgress({ tokens, elapsedMs: Math.max(0, Math.round(performance.now() - startMs)) });
          } catch {
            // Isolate observer exceptions so progress callbacks cannot abort inference.
          }
        }
      }
      if (chunk.done) metrics = chunk.metrics;
    }

    let value;
    try {
      value = JSON.parse(rawText);
    } catch {
      const truncated = metrics?.finishReason === 'length';
      const err = new Error(
        truncated
          ? 'Structured output was truncated at max tokens before completing valid JSON.'
          : 'Structured output was not valid JSON.',
      );
      if (truncated) {
        err.code = 'OUTPUT_TRUNCATED';
        err.finishReason = 'length';
      }
      if (metrics !== undefined) {
        err.metrics = metrics;
      }
      err.rawText = rawText;
      throw err;
    }

    return { value, rawText, metrics };
  }

  async function getCacheSummary() {
    let quotaBytes = null;
    let usageBytes = null;
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.storage?.estimate === 'function') {
        const estimate = await navigator.storage.estimate();
        if (typeof estimate?.quota === 'number') quotaBytes = estimate.quota;
        if (typeof estimate?.usage === 'number') usageBytes = estimate.usage;
      }
    } catch {
      // Storage estimate unavailable; keep nulls.
    }

    try {
      const manager = new _ModelManagerClass({
        logger: FILTERED_WLLAMA_LOGGER,
        allowOffline: true,
      });

      let cachedModels = await manager.getModels({ includeInvalid: true });
      let cacheEntries = null;
      if (manager.cacheManager && typeof manager.cacheManager.list === 'function') {
        cacheEntries = await manager.cacheManager.list();
      }

      let models;
      if (manager.cacheManager && typeof manager.cacheManager.getNameFromURL === 'function') {
        const { knownPayloadKeys, modelByShardKey } = await collectKnownShardKeys(manager);
        if (Array.isArray(cacheEntries)) {
          cacheEntries = cacheEntries.filter(
            (entry) => entry && typeof entry.name === 'string' && knownPayloadKeys.has(entry.name),
          );
        }
        const ownedEntryByName = new Map();
        if (Array.isArray(cacheEntries)) {
          for (const entry of cacheEntries) {
            if (entry && typeof entry.name === 'string') {
              ownedEntryByName.set(entry.name, entry);
            }
          }
        }
        models = [];
        const seenModelIds = new Set();
        for (const model of Array.isArray(cachedModels) ? cachedModels : []) {
          const rawFiles = Array.isArray(model?.files) ? model.files : [];
          const ownedEntries = [];
          const seenKeys = new Set();
          let owner = null;
          for (const f of rawFiles) {
            const key = typeof f?.name === 'string' ? f.name : '';
            if (!key || seenKeys.has(key) || !knownPayloadKeys.has(key)) continue;
            const entry = ownedEntryByName.get(key);
            if (!entry) continue;
            const keyOwner = modelByShardKey.get(key);
            if (!keyOwner) continue;
            if (!owner) {
              owner = keyOwner;
            } else if (keyOwner.modelId !== owner.modelId) {
              continue;
            }
            seenKeys.add(key);
            ownedEntries.push(entry);
          }
          if (!owner || ownedEntries.length === 0 || seenModelIds.has(owner.modelId)) {
            continue;
          }
          seenModelIds.add(owner.modelId);
          const modelBytes = ownedEntries.reduce(
            (sum, entry) =>
              sum + (typeof entry.size === 'number' && entry.size >= 0 ? entry.size : 0),
            0,
          );
          const valid =
            ownedEntries.length === owner.expectedShardCount &&
            modelBytes >= 16 &&
            ownedEntries.every((entry) => {
              const expectedUrl = owner.urlByKey.get(entry.name);
              return Boolean(
                entry.metadata &&
                  entry.metadata.originalURL === expectedUrl &&
                  entry.metadata.originalSize === entry.size,
              );
            });
          models.push({
            modelId: owner.modelId,
            totalBytes: modelBytes,
            shardCount: ownedEntries.length,
            valid,
          });
        }
      } else {
        const entrySizeByName = new Map();
        if (Array.isArray(cacheEntries)) {
          for (const entry of cacheEntries) {
            if (
              entry &&
              typeof entry.name === 'string' &&
              typeof entry.size === 'number' &&
              entry.size >= 0
            ) {
              entrySizeByName.set(entry.name, entry.size);
            }
          }
        }

        models = (Array.isArray(cachedModels) ? cachedModels : []).map((model) => {
          const shardFiles = Array.isArray(model.files) ? model.files : [];
          let modelBytes = 0;
          if (shardFiles.length > 0) {
            for (const f of shardFiles) {
              const actualSize =
                typeof f?.name === 'string' && entrySizeByName.has(f.name)
                  ? entrySizeByName.get(f.name)
                  : typeof f?.size === 'number' && f.size >= 0
                    ? f.size
                    : 0;
              modelBytes += actualSize;
            }
          } else if (typeof model.size === 'number' && model.size >= 0) {
            modelBytes = model.size;
          }
          return {
            modelId: resolveCachedModelId(model.url),
            totalBytes: modelBytes,
            shardCount: shardFiles.length,
            valid: typeof model.validate === 'function' ? model.validate() === 'valid' : false,
          };
        });
      }

      const fileCount = Array.isArray(cacheEntries)
        ? cacheEntries.length
        : models.reduce((sum, m) => sum + m.shardCount, 0);
      const totalBytes = Array.isArray(cacheEntries)
        ? cacheEntries.reduce(
            (sum, entry) =>
              sum + (typeof entry?.size === 'number' && entry.size >= 0 ? entry.size : 0),
            0,
          )
        : models.reduce((sum, m) => sum + m.totalBytes, 0);

      return {
        available: true,
        modelCount: models.length,
        fileCount,
        totalBytes,
        models,
        quotaBytes,
        usageBytes,
      };
    } catch (err) {
      return {
        available: false,
        error: formatSafeRuntimeError(err),
        modelCount: 0,
        fileCount: 0,
        totalBytes: 0,
        models: [],
        quotaBytes,
        usageBytes,
      };
    }
  }

  async function clearCache() {
    const priorClear = clearQueueTail;
    let releaseClear;
    const clearBarrier = new Promise((resolve) => {
      releaseClear = resolve;
    });
    clearQueueTail = clearBarrier;

    // Reserve teardown synchronously at clear invocation BEFORE any await,
    // so loads submitted after this clearCache() call are never cancelled or unloaded.
    const teardownPromise = beginTeardown();

    let summary;
    try {
      await teardownPromise;
      await priorClear;
      await drainNonClearCacheOps();
      const manager = new _ModelManagerClass({
        logger: FILTERED_WLLAMA_LOGGER,
        allowOffline: true,
      });
      const cm = manager?.cacheManager;
      if (cm && typeof cm.getNameFromURL === 'function') {
        const { knownPayloadKeys, knownMetadataKeys } = await collectKnownShardKeys(manager);
        if (typeof cm.deleteMany === 'function') {
          await cm.deleteMany((entry) =>
            Boolean(entry && typeof entry.name === 'string' && knownPayloadKeys.has(entry.name)),
          );
        }
        const knownRawKeys = new Set([...knownPayloadKeys, ...knownMetadataKeys]);
        await cleanupKnownRawKeys(manager, knownRawKeys);
      } else if (typeof manager.clear === 'function') {
        await manager.clear();
      } else if (cm && typeof cm.clear === 'function') {
        await cm.clear();
      }
      summary = await getCacheSummary();
    } catch (err) {
      throw new Error(`Failed to clear model cache: ${formatSafeRuntimeError(err)}`);
    } finally {
      releaseClear();
    }
    return summary;
  }

  return Object.freeze({
    load,
    chat,
    generateStructured,
    abort,
    unload,
    unloadForContextLoss,
    getStatus,
    getCacheSummary,
    clearCache,
  });
}
