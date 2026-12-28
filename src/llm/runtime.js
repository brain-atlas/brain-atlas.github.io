/**
 * Opt-in local browser-LLM runtime wrapping `@wllama/wllama@4.1.0`.
 *
 * Dynamically imported ONLY after explicit user opt-in.
 * Importing this module performs zero side effects (no Wllama instantiation,
 * no WASM fetch, no worker creation, and no OPFS access).
 *
 * Security & coexistence guarantees:
 * - Same-origin `wllama.wasm` and `@wllama/wllama-compat/wasm/wllama.wasm` only (never loads
 *   remote compat WASM from any CDN, and custom `wasmUrl`, `compatWasmUrl`, or `bloodWasmUrl`
 *   overrides are rejected).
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
 * `browser-llm-wasm@a0b2015` (`packages/sdk/src/providers/wllama-adapter.ts`, MIT License).
 */

import { LoggerWithoutDebug, ModelManager, Wllama } from '@wllama/wllama';
import { createAbortError } from './abort.js';
import {
  DEFAULT_BLOOD_WASM_URL,
  loadBloodCore,
  loadBloodCoreFromUrl,
} from './blood-core/bridge.js';
import {
  isExceptionsAvailable,
  isJspiAvailable,
  isRelaxedSimdAvailable,
  isSharedGpuAvailable,
  isSimdAvailable,
  isWasmSupported,
  isWebGpuAvailable,
  detectPlatformInfo,
  probeWebGpuAdapter,
} from './capabilities.js';
import { DEFAULT_MODEL_ID, getModelSpec } from './catalog.js';
import {
  DEFAULT_IDLE_UNLOAD_MS,
  createInferenceSessionController,
} from './inference-session.js';
import { createModelCacheController } from './model-cache.js';
import {
  MAX_MANIFEST_BYTES,
  formatSafeRuntimeError,
  prepareLocalModelBlobs,
  prepareMirrorModelBlobs,
  snapshotAndDetachLocalBlobs,
  validateMirrorSpec,
} from './model-source.js';

const DEFAULT_WASM_URL = new URL('@wllama/wllama/esm/wasm/wllama.wasm', import.meta.url).href;
const DEFAULT_COMPAT_WASM_URL = new URL('@wllama/wllama-compat/wasm/wllama.wasm', import.meta.url).href;

export {
  DEFAULT_IDLE_UNLOAD_MS,
  MAX_MANIFEST_BYTES,
  isExceptionsAvailable,
  isJspiAvailable,
  isRelaxedSimdAvailable,
  isSharedGpuAvailable,
  isSimdAvailable,
  isWasmSupported,
  isWebGpuAvailable,
};

const MIN_IDLE_UNLOAD_MS = 1_000;
const MAX_IDLE_UNLOAD_MS = 3_600_000;
const MIN_CONTEXT_LENGTH = 256;
const MAX_CONTEXT_LENGTH = 32768;
const MIN_PARALLEL_DOWNLOADS = 1;
const MAX_PARALLEL_DOWNLOADS = 6;
const MIN_DOWNLOAD_CONNECTIONS = 1;
const MAX_DOWNLOAD_CONNECTIONS = 4;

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
    compatWasmUrl,
    bloodWasmUrl,
    idleUnloadMs = DEFAULT_IDLE_UNLOAD_MS,
    fetchImpl = globalThis.fetch,
    _WllamaClass = Wllama,
    _ModelManagerClass = ModelManager,
    _getModelSpec = getModelSpec,
    _compatWasmUrl = DEFAULT_COMPAT_WASM_URL,
    _bloodCore,
    _bloodCoreBytes,
    _checkWebGpuSupport,
    _checkJspiSupport,
    _checkRelaxedSimdSupport,
    _checkSimdSupport,
    _checkExceptionsSupport,
    _probeWebGpuAdapter,
  } = options;

  if (wasmUrl !== undefined) {
    throw new Error(
      'Custom wasmUrl overrides are not allowed; Wllama WASM must load same-origin.',
    );
  }
  if (compatWasmUrl !== undefined) {
    throw new Error(
      'Custom compatWasmUrl overrides are not allowed; Wllama compatibility WASM must load same-origin.',
    );
  }
  if (bloodWasmUrl !== undefined) {
    throw new Error(
      'Custom bloodWasmUrl overrides are not allowed; Blood WASM core must load same-origin.',
    );
  }

  let bloodCoreInstance = _bloodCore === undefined ? undefined : _bloodCore;
  let bloodCorePromise = null;
  let bloodCoreAbiVersion =
    bloodCoreInstance && typeof bloodCoreInstance.abiVersion === 'function'
      ? bloodCoreInstance.abiVersion()
      : null;

  async function ensureBloodCore() {
    if (bloodCoreInstance !== undefined) {
      return bloodCoreInstance;
    }
    if (!bloodCorePromise) {
      bloodCorePromise = (async () => {
        try {
          const core =
            _bloodCoreBytes !== undefined
              ? await loadBloodCore(_bloodCoreBytes)
              : await loadBloodCoreFromUrl(DEFAULT_BLOOD_WASM_URL);
          bloodCoreInstance = core;
          bloodCoreAbiVersion =
            core && typeof core.abiVersion === 'function' ? core.abiVersion() : null;
          return core;
        } catch {
          // Isolate optional Blood core load failure so JS verification remains available.
          bloodCoreInstance = null;
          bloodCoreAbiVersion = null;
          return null;
        }
      })();
    }
    return bloodCorePromise;
  }

  function getBloodCoreInfo() {
    return Object.freeze({
      loaded: Boolean(bloodCoreInstance),
      abiVersion: bloodCoreAbiVersion,
    });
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

  function checkCapabilities() {
    const hasWasm = isWasmSupported();
    const hasSimd =
      typeof _checkSimdSupport === 'function'
        ? Boolean(_checkSimdSupport())
        : isSimdAvailable();
    const hasExceptions =
      typeof _checkExceptionsSupport === 'function'
        ? Boolean(_checkExceptionsSupport())
        : isExceptionsAvailable();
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
    const platform = detectPlatformInfo();
    return {
      hasWasm,
      hasSimd,
      hasExceptions,
      hasWebGpu,
      hasJspi,
      hasRelaxedSimd,
      isFirefox: platform.isFirefox,
      probeWebGpuAdapter:
        typeof _probeWebGpuAdapter === 'function'
          ? _probeWebGpuAdapter
          : typeof _checkWebGpuSupport !== 'function' &&
              typeof globalThis.navigator?.gpu?.requestAdapter === 'function'
            ? async () => (await probeWebGpuAdapter()).usable
            : null,
    };
  }

  const session = createInferenceSessionController({
    WllamaClass: _WllamaClass,
    wasmUrl: DEFAULT_WASM_URL,
    compatWasmUrl: _compatWasmUrl || null,
    logger: FILTERED_WLLAMA_LOGGER,
    idleUnloadMs,
    onProgress,
    checkCapabilities,
    formatSafeRuntimeError,
  });

  const cache = createModelCacheController({
    ModelManagerClass: _ModelManagerClass,
    logger: FILTERED_WLLAMA_LOGGER,
    beginTeardown: session.beginTeardown,
    formatSafeRuntimeError,
  });

  const parseModelUrl =
    typeof _ModelManagerClass.parseModelUrl === 'function'
      ? _ModelManagerClass.parseModelUrl
      : ModelManager.parseModelUrl;

  async function load(loadOptions = {}) {
    const {
      executionMode = 'cpu',
      localModelBlobs = null,
      contextLength = 2048,
      kvCacheQuant = null,
      parallelDownloads = 6,
      downloadConnections = 2,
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
    if (kvCacheQuant !== null && kvCacheQuant !== undefined && kvCacheQuant !== 'q8_0') {
      throw new Error(
        `Unsupported kvCacheQuant "${String(kvCacheQuant)}"; expected "q8_0" or null.`,
      );
    }
    if (
      !Number.isInteger(parallelDownloads) ||
      parallelDownloads < MIN_PARALLEL_DOWNLOADS ||
      parallelDownloads > MAX_PARALLEL_DOWNLOADS
    ) {
      throw new Error(
        `Invalid parallelDownloads (${String(parallelDownloads)}): expected integer between ${MIN_PARALLEL_DOWNLOADS} and ${MAX_PARALLEL_DOWNLOADS}.`,
      );
    }
    if (
      !Number.isInteger(downloadConnections) ||
      downloadConnections < MIN_DOWNLOAD_CONNECTIONS ||
      downloadConnections > MAX_DOWNLOAD_CONNECTIONS
    ) {
      throw new Error(
        `Invalid downloadConnections (${String(downloadConnections)}): expected integer between ${MIN_DOWNLOAD_CONNECTIONS} and ${MAX_DOWNLOAD_CONNECTIONS}.`,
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
      const validated = validateMirrorSpec({
        modelId: resolvedModelId,
        getModelSpec: _getModelSpec,
        parseModelUrl,
      });
      spec = validated.spec;
      verifiedManifestUrl = validated.verifiedManifestUrl;
      firstShardUrl = validated.firstShardUrl;
      cache.recordMirrorShards(spec.id, validated.expectedShardUrls);
    }

    return session.loadWithSource({
      resolvedModelId,
      executionMode,
      contextLength,
      kvCacheQuant: kvCacheQuant ?? null,
      parallelDownloads,
      downloadConnections,
      signal,
      spec,
      hasLocalBlobs,
      waitForCache: hasLocalBlobs ? null : () => cache.drainPendingCacheOps(),
      prepareBlobs: hasLocalBlobs
        ? ({ assertNotCancelled, emitLoadProgress }) =>
            prepareLocalModelBlobs({
              localBlobs,
              resolvedModelId,
              executionMode,
              assertNotCancelled,
              emitLoadProgress,
              getBloodCore: ensureBloodCore,
            })
        : ({
            loadController,
            isCancelled,
            assertNotCancelled,
            emitLoadProgress,
            onInternalFailureAbort,
          }) =>
            prepareMirrorModelBlobs({
              spec,
              verifiedManifestUrl,
              firstShardUrl,
              executionMode,
              fetchImpl,
              loadController,
              isCancelled,
              assertNotCancelled,
              emitLoadProgress,
              ModelManagerClass: _ModelManagerClass,
              logger: FILTERED_WLLAMA_LOGGER,
              trackCacheOp: cache.trackCacheOp,
              registerPendingDownload: cache.registerPendingDownload,
              evictCachedModel: cache.evictCachedModel,
              onInternalFailureAbort,
              formatSafeRuntimeError,
              getBloodCore: ensureBloodCore,
              parallelDownloads,
              downloadConnections,
            }),
    });
  }

  return Object.freeze({
    load,
    chat: session.chat,
    generateStructured: session.generateStructured,
    abort: session.abort,
    unload: session.unload,
    unloadForContextLoss: session.unloadForContextLoss,
    getStatus: session.getStatus,
    getCacheSummary: cache.getCacheSummary,
    clearCache: cache.clearCache,
    getBloodCoreInfo,
  });
}
