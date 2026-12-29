/**
 * Pure browser capability probes shared by the opt-in Assistant UI and runtime.
 *
 * Zero DOM/storage-write/Three/Wllama/runtime imports and zero network requests.
 * Calling `probeLlmCapabilities()` inspects WebAssembly features, platform/RAM
 * hints, WebGPU adapter limits, and read-only OPFS availability before any model
 * download or WASM fetch begins.
 */

import { deepFreeze } from '../shared/utils.js';
import { MODEL_CATALOG, MODELS_BASE_URL } from './catalog.js';

// Minimal valid WASM feature probes (matching `@wllama/wllama@4.1.0` utils.ts & browser-llm-wasm).
export const WASM_SIMD_PROBE_BYTES = new Uint8Array([
  0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10,
  1, 8, 0, 65, 0, 253, 15, 253, 98, 11,
]);

// Minimal WASM module using i8x16.relaxed_swizzle, matching Wllama's relaxed SIMD probe.
export const RELAXED_SIMD_PROBE_BYTES = new Uint8Array([
  0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 15,
  1, 13, 0, 65, 0, 253, 15, 65, 0, 253, 15, 253, 128, 2, 11,
]);

// Minimal WASM module using legacy exception handling (matching Wllama's checkEnvironmentCompatible).
export const WASM_EXCEPTIONS_PROBE_BYTES = new Uint8Array([
  0, 97, 115, 109, 1, 0, 0, 0, 1, 4, 1, 96, 0, 0, 3, 2, 1, 0, 10, 8, 1, 6,
  0, 6, 64, 25, 11, 11,
]);

export const WASM_THREADS_PROBE_BYTES = new Uint8Array([
  0, 97, 115, 109, 1, 0, 0, 0, 1, 4, 1, 96, 0, 0, 3, 2, 1, 0, 5, 4, 1, 3, 1,
  1, 10, 11, 1, 9, 0, 65, 0, 254, 16, 2, 0, 26, 11,
]);

export const WASM_MEMORY64_PROBE_BYTES = new Uint8Array([
  0, 97, 115, 109, 1, 0, 0, 0, 5, 3, 1, 4, 0,
]);

export const MIN_GPU_STORAGE_BUFFER_BYTES = 128 * 1024 * 1024; // 128 MiB
export const STORAGE_HEADROOM_FACTOR = 1.15;
const DEFAULT_PROBE_TIMEOUT_MS = 1_500;

function validateWasmBytes(wasm, bytes) {
  try {
    return typeof wasm?.validate === 'function' && Boolean(wasm.validate(bytes));
  } catch {
    return false;
  }
}

export function isWebGpuAvailable(
  nav = typeof navigator !== 'undefined' ? navigator : undefined,
) {
  return Boolean(nav?.gpu);
}

export function isJspiAvailable(
  wasm = typeof WebAssembly !== 'undefined' ? WebAssembly : undefined,
) {
  return typeof wasm?.Suspending === 'function';
}

export function isRelaxedSimdAvailable(
  wasm = typeof WebAssembly !== 'undefined' ? WebAssembly : undefined,
) {
  return validateWasmBytes(wasm, RELAXED_SIMD_PROBE_BYTES);
}

export function isWasmSupported(
  wasm = typeof WebAssembly !== 'undefined' ? WebAssembly : undefined,
) {
  return Boolean(
    wasm &&
      typeof wasm === 'object' &&
      (typeof wasm.compile === 'function' || typeof wasm.validate === 'function'),
  );
}

export function isSimdAvailable(
  wasm = typeof WebAssembly !== 'undefined' ? WebAssembly : undefined,
) {
  return validateWasmBytes(wasm, WASM_SIMD_PROBE_BYTES);
}

export function isExceptionsAvailable(
  wasm = typeof WebAssembly !== 'undefined' ? WebAssembly : undefined,
) {
  return validateWasmBytes(wasm, WASM_EXCEPTIONS_PROBE_BYTES);
}

export function isWasmThreadsAvailable(
  crossOriginIsolated = Boolean(globalThis.crossOriginIsolated),
  wasm = typeof WebAssembly !== 'undefined' ? WebAssembly : undefined,
) {
  if (!crossOriginIsolated || typeof SharedArrayBuffer === 'undefined' || !wasm) {
    return false;
  }
  if (!validateWasmBytes(wasm, WASM_THREADS_PROBE_BYTES)) {
    return false;
  }
  try {
    const memory = new wasm.Memory({ initial: 1, maximum: 1, shared: true });
    return memory.buffer instanceof SharedArrayBuffer;
  } catch {
    return false;
  }
}

export function isMemory64Available(
  wasm = typeof WebAssembly !== 'undefined' ? WebAssembly : undefined,
) {
  return validateWasmBytes(wasm, WASM_MEMORY64_PROBE_BYTES);
}

export function isSharedGpuAvailable(
  nav = typeof navigator !== 'undefined' ? navigator : undefined,
  wasm = typeof WebAssembly !== 'undefined' ? WebAssembly : undefined,
) {
  return isWebGpuAvailable(nav) && isJspiAvailable(wasm) && isRelaxedSimdAvailable(wasm);
}

export function detectSharedGpuSupport(
  nav = typeof navigator !== 'undefined' ? navigator : undefined,
  wasm = typeof WebAssembly !== 'undefined' ? WebAssembly : undefined,
  { hasCompatWasm = false } = {},
) {
  const hasWebGpu = isWebGpuAvailable(nav);
  const hasJspi = isJspiAvailable(wasm);
  const hasRelaxedSimd = isRelaxedSimdAvailable(wasm);
  const platform = detectPlatformInfo(nav);
  const missing = [];
  if (!hasWebGpu) missing.push('WebGPU');
  if (!hasJspi) missing.push('WebAssembly JSPI');
  if (!hasRelaxedSimd) missing.push('WebAssembly relaxed SIMD');
  const compatSupported = Boolean(hasCompatWasm && hasWebGpu && !platform.isFirefox);
  const available = (hasWebGpu && hasJspi && hasRelaxedSimd) || compatSupported;
  return {
    available,
    missing,
    hasWebGpu,
    hasJspi,
    hasRelaxedSimd,
    viaCompat: Boolean(!hasJspi || !hasRelaxedSimd) && compatSupported,
  };
}

/**
 * Classifies platform, browser engine, and approximate memory tier from navigator hints.
 * @param {object} [nav]
 */
export function detectPlatformInfo(
  nav = typeof navigator !== 'undefined' ? navigator : undefined,
) {
  const ua = typeof nav?.userAgent === 'string' ? nav.userAgent : '';
  const platformStr = typeof nav?.platform === 'string' ? nav.platform : '';
  const maxTouchPoints =
    typeof nav?.maxTouchPoints === 'number' && Number.isFinite(nav.maxTouchPoints)
      ? nav.maxTouchPoints
      : 0;
  const isIOS =
    /\b(?:iPhone|iPad|iPod)\b/i.test(ua) ||
    (platformStr === 'MacIntel' && maxTouchPoints > 1);
  const isAndroid = /\bAndroid\b/i.test(ua);
  const isMobile =
    Boolean(nav?.userAgentData?.mobile) ||
    isIOS ||
    isAndroid ||
    /\b(?:Mobile|Tablet|IEMobile|Opera Mini)\b/i.test(ua);
  const isFirefox = /\bFirefox\//i.test(ua);
  const isSafari =
    isIOS ||
    (/Version\/[\d._]+.*Safari/i.test(ua) &&
      !/Chrome|Chromium|Edg|OPR|Firefox|FxiOS/i.test(ua));
  const deviceMemoryGB =
    typeof nav?.deviceMemory === 'number' &&
    Number.isFinite(nav.deviceMemory) &&
    nav.deviceMemory > 0
      ? nav.deviceMemory
      : null;
  const hardwareConcurrency =
    typeof nav?.hardwareConcurrency === 'number' &&
    Number.isFinite(nav.hardwareConcurrency) &&
    nav.hardwareConcurrency > 0
      ? nav.hardwareConcurrency
      : null;

  let memoryTier = 'standard';
  if (isMobile || (deviceMemoryGB !== null && deviceMemoryGB <= 4)) {
    memoryTier = 'low';
  } else if (
    !isMobile &&
    (deviceMemoryGB !== null ? deviceMemoryGB >= 8 : (hardwareConcurrency ?? 0) >= 6)
  ) {
    memoryTier = 'high';
  }

  return Object.freeze({
    userAgent: ua,
    isIOS,
    isAndroid,
    isMobile,
    isSafari,
    isFirefox,
    deviceMemoryGB,
    hardwareConcurrency,
    memoryTier,
  });
}

function resolveWithTimeout(promise, timeoutMs, fallbackValue) {
  let timer = null;
  const timeoutPromise = new Promise((resolve) => {
    // Keep the timer ref'd until `.finally()` clears it so Node's event loop does
    // not drain before the deadline fires when the raced promise stalls.
    timer = setTimeout(() => resolve({ timedOut: true, value: fallbackValue }), timeoutMs);
  });
  return Promise.race([
    Promise.resolve(promise).then(
      (value) => ({ timedOut: false, value }),
      (error) => ({ timedOut: false, error }),
    ),
    timeoutPromise,
  ]).finally(() => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  });
}

function formatGiBOrMiB(bytes) {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return '0 MB';
  const mb = bytes / 1_048_576;
  return mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${Math.round(mb)} MB`;
}

function evaluateRuntimeSupport({
  platform,
  secureContext,
  hasWorker,
  hasBlob,
  hasWebCrypto,
  wasm,
  storage,
  hasCompatWasm,
}) {
  const blockers = [];
  const warnings = [];

  if (!hasWorker || !hasBlob) {
    blockers.push('Web Workers or Blob APIs are unavailable in this browser.');
  }

  let wasmVariant = 'main';
  if (wasm.probed) {
    if (!wasm.supported) {
      wasmVariant = 'unsupported';
      blockers.push('WebAssembly is unavailable in this browser.');
    } else {
      if (!wasm.simd) {
        wasmVariant = 'unsupported';
        blockers.push('WebAssembly SIMD is required to run local models in this browser.');
      }
      if (!wasm.exceptions) {
        wasmVariant = 'unsupported';
        blockers.push('WebAssembly exception handling is required to run local models in this browser.');
      }
      if (wasmVariant !== 'unsupported') {
        const needsCompat = platform.isFirefox
          ? !wasm.relaxedSimd
          : (!wasm.jspi || !wasm.relaxedSimd);
        if (needsCompat) {
          if (hasCompatWasm) {
            wasmVariant = 'compat';
            warnings.push(
              platform.isSafari || platform.isIOS
                ? 'Using compatibility WASM build for Safari/iOS (slower than native JSPI/relaxed SIMD).'
                : 'Using compatibility WASM build because WebAssembly JSPI or relaxed SIMD is unavailable.',
            );
          } else {
            wasmVariant = 'unsupported';
            blockers.push(
              'WebAssembly JSPI or relaxed SIMD is unavailable and compatibility WASM is disabled.',
            );
          }
        }
      }
    }
  }

  const mirrorBlockers = [];
  if (!secureContext || !hasWebCrypto) {
    mirrorBlockers.push(
      'HTTPS secure context with Web Crypto (SHA-256) is required to download and verify mirror models.',
    );
  }
  if (storage.probed && storage.opfsAccessible === false) {
    mirrorBlockers.push(
      storage.error
        ? `Browser OPFS storage is blocked (${storage.error}), such as in Private Browsing.`
        : 'Browser OPFS storage is unavailable in this context (for example Private Browsing).',
    );
  }

  if (platform.isMobile) {
    warnings.push(
      'Mobile device detected: using compact CPU model with reduced context to protect memory alongside 3D WebGL.',
    );
  }

  return Object.freeze({
    wasmVariant,
    wllamaSupported: blockers.length === 0,
    mirrorSupported: blockers.length === 0 && mirrorBlockers.length === 0,
    blockers: Object.freeze(blockers),
    mirrorBlockers: Object.freeze(mirrorBlockers),
    warnings: Object.freeze(warnings),
  });
}

/**
 * Evaluates per-model storage and memory feasibility against a capability report.
 * @param {object} report
 * @param {readonly object[]} [catalog]
 */
export function evaluateModelSupport(report, catalog = MODEL_CATALOG) {
  const availableBytes =
    typeof report?.storage?.availableBytes === 'number' &&
    Number.isFinite(report.storage.availableBytes)
      ? report.storage.availableBytes
      : null;
  const isMobile = Boolean(report?.platform?.isMobile);
  const lowMem = report?.platform?.memoryTier === 'low';
  const baseBlockers = Array.isArray(report?.runtime?.blockers) ? report.runtime.blockers : [];
  const baseMirrorBlockers = Array.isArray(report?.runtime?.mirrorBlockers)
    ? report.runtime.mirrorBlockers
    : [];

  const result = {};
  for (const spec of catalog) {
    const totalBytes = spec?.manifest?.totalBytes ?? 0;
    const requiredStorageBytes = Math.ceil(totalBytes * STORAGE_HEADROOM_FACTOR);
    const fitsStorage = availableBytes === null ? true : availableBytes >= requiredStorageBytes;

    let memoryRisk = 'low';
    if (isMobile || lowMem) {
      memoryRisk = totalBytes >= 900 * 1024 * 1024 ? 'high' : 'moderate';
    } else if (
      report?.platform?.deviceMemoryGB !== null &&
      report?.platform?.deviceMemoryGB !== undefined &&
      report.platform.deviceMemoryGB < spec.minRamGB
    ) {
      memoryRisk = 'high';
    }

    const mirrorBlockedReasons = [...baseBlockers, ...baseMirrorBlockers];
    if (!fitsStorage) {
      mirrorBlockedReasons.push(
        `Insufficient browser storage for ${spec.name} (need ~${formatGiBOrMiB(requiredStorageBytes)}, ~${formatGiBOrMiB(availableBytes)} available).`,
      );
    }

    result[spec.id] = Object.freeze({
      id: spec.id,
      totalBytes,
      requiredStorageBytes,
      fitsStorage,
      memoryRisk,
      mirrorEligible: mirrorBlockedReasons.length === 0,
      mirrorBlockedReasons: Object.freeze(mirrorBlockedReasons),
    });
  }
  return Object.freeze(result);
}

function finalizeCapabilityReport(base) {
  const runtime = evaluateRuntimeSupport({
    platform: base.platform,
    secureContext: base.secureContext,
    hasWorker: base.hasWorker,
    hasBlob: base.hasBlob,
    hasWebCrypto: base.hasWebCrypto,
    wasm: base.wasm,
    storage: base.storage,
    hasCompatWasm: base.hasCompatWasm,
  });
  const models = evaluateModelSupport({ ...base, runtime }, MODEL_CATALOG);
  const anyMirrorModelEligible = Object.values(models).some((m) => m.mirrorEligible);
  const localLlmEligible = Boolean(runtime.wllamaSupported && anyMirrorModelEligible);
  const recommendedAssistantMode = localLlmEligible ? 'local-llm' : 'deterministic';

  return deepFreeze({
    probed: Boolean(base.probed),
    platform: base.platform,
    secureContext: base.secureContext,
    crossOriginIsolated: base.crossOriginIsolated,
    hasWorker: base.hasWorker,
    hasBlob: base.hasBlob,
    hasWebCrypto: base.hasWebCrypto,
    hasCompatWasm: base.hasCompatWasm,
    wasm: base.wasm,
    webgpu: base.webgpu,
    storage: base.storage,
    runtime,
    models,
    localLlmEligible,
    recommendedAssistantMode,
  });
}

function inspectWasmSync(wasm, crossOriginIsolated) {
  // Distinguish an explicit null/absent WebAssembly runtime from a minimal legacy test stub `{}`.
  if (wasm === null || wasm === undefined) {
    return Object.freeze({
      probed: true,
      supported: false,
      simd: false,
      relaxedSimd: false,
      exceptions: false,
      jspi: false,
      threads: false,
      memory64: false,
    });
  }
  const hasValidate = typeof wasm.validate === 'function';
  const hasCompile = typeof wasm.compile === 'function';
  if (!hasValidate && !hasCompile) {
    return Object.freeze({
      probed: false,
      supported: true,
      simd: false,
      relaxedSimd: false,
      exceptions: false,
      jspi: isJspiAvailable(wasm),
      threads: false,
      memory64: false,
    });
  }
  const supported = hasCompile || hasValidate;
  return Object.freeze({
    probed: hasValidate,
    supported,
    simd: supported && isSimdAvailable(wasm),
    relaxedSimd: supported && isRelaxedSimdAvailable(wasm),
    exceptions: supported && isExceptionsAvailable(wasm),
    jspi: supported && isJspiAvailable(wasm),
    threads: supported && isWasmThreadsAvailable(crossOriginIsolated, wasm),
    memory64: supported && isMemory64Available(wasm),
  });
}

function resolveDefaultGlobal(key, override, hasOwnOverride) {
  if (hasOwnOverride) return override;
  return globalThis[key];
}

/**
 * Synchronous, zero-network environment snapshot used during initial drawer render.
 * @param {object} [env]
 */
export function detectEnvironmentSync(env = {}) {
  const safeEnv = env ?? {};
  const nav = Object.hasOwn(safeEnv, 'navigator') ? safeEnv.navigator : globalThis.navigator;
  const wasm = Object.hasOwn(safeEnv, 'WebAssembly') ? safeEnv.WebAssembly : globalThis.WebAssembly;
  const crossOriginIsolated = Boolean(
    Object.hasOwn(safeEnv, 'crossOriginIsolated')
      ? safeEnv.crossOriginIsolated
      : globalThis.crossOriginIsolated,
  );
  const secureContext = Object.hasOwn(safeEnv, 'isSecureContext')
    ? Boolean(safeEnv.isSecureContext)
    : typeof globalThis.isSecureContext === 'boolean'
      ? globalThis.isSecureContext
      : true;
  const workerCtor = resolveDefaultGlobal('Worker', safeEnv.Worker, Object.hasOwn(safeEnv, 'Worker'));
  const blobCtor = resolveDefaultGlobal('Blob', safeEnv.Blob, Object.hasOwn(safeEnv, 'Blob'));
  const cryptoObj = resolveDefaultGlobal('crypto', safeEnv.crypto, Object.hasOwn(safeEnv, 'crypto'));
  const hasCompatWasm =
    Object.hasOwn(safeEnv, 'hasCompatWasm') ? Boolean(safeEnv.hasCompatWasm) : true;

  const platform = detectPlatformInfo(nav);
  const wasmInfo = inspectWasmSync(wasm, crossOriginIsolated);
  const hasWebGpuApi = isWebGpuAvailable(nav);
  const canGpuViaWasm =
    wasmInfo.probed
      ? Boolean(
          (wasmInfo.jspi && wasmInfo.relaxedSimd) ||
            (hasCompatWasm && !platform.isFirefox && wasmInfo.simd && wasmInfo.exceptions),
        )
      : Boolean(wasmInfo.jspi && isRelaxedSimdAvailable(wasm));

  return finalizeCapabilityReport({
    probed: false,
    platform,
    secureContext,
    crossOriginIsolated,
    hasWorker: typeof workerCtor === 'function' || workerCtor === undefined,
    hasBlob: typeof blobCtor === 'function' || blobCtor === undefined,
    hasWebCrypto: Boolean(
      typeof cryptoObj?.subtle?.digest === 'function' || cryptoObj === undefined,
    ),
    hasCompatWasm,
    wasm: wasmInfo,
    webgpu: {
      apiPresent: hasWebGpuApi,
      probed: false,
      available: hasWebGpuApi,
      usable: hasWebGpuApi && canGpuViaWasm,
      reason: hasWebGpuApi
        ? canGpuViaWasm
          ? 'WebGPU API detected (adapter not yet probed)'
          : platform.isFirefox && !wasmInfo.jspi
            ? 'Firefox requires WebAssembly JSPI for WebGPU execution'
            : 'WebAssembly features required for WebGPU are unavailable'
        : 'WebGPU is not exposed by this browser',
      adapterName: null,
      vendor: null,
      architecture: null,
      hasF16: false,
      maxStorageBufferBindingSize: 0,
      maxBufferSize: 0,
      isFallbackAdapter: false,
    },
    storage: {
      opfsApiPresent: typeof nav?.storage?.getDirectory === 'function',
      probed: false,
      opfsAccessible: null,
      quotaBytes: null,
      usageBytes: null,
      availableBytes: null,
      error: null,
    },
  });
}

/**
 * Read-only WebGPU adapter probe with bounded timeout checking hardware
 * fallback status and minimum storage-buffer binding size (128 MiB).
 * @param {object} [nav]
 * @param {{ timeoutMs?: number, wasmAllowsGpu?: boolean, platform?: object | null, wasmInfo?: object | null }} [options]
 */
export async function probeWebGpuAdapter(
  nav = typeof navigator !== 'undefined' ? navigator : undefined,
  { timeoutMs = DEFAULT_PROBE_TIMEOUT_MS, wasmAllowsGpu = true, platform = null, wasmInfo = null } = {},
) {
  const hasWebGpuApi = isWebGpuAvailable(nav);
  const resolvedPlatform = platform ?? detectPlatformInfo(nav);
  const jspiMissingOnFirefox =
    resolvedPlatform.isFirefox && (wasmInfo ? !wasmInfo.jspi : false);
  const wasmBlockReason = jspiMissingOnFirefox
    ? 'Firefox requires WebAssembly JSPI for WebGPU execution'
    : 'WebAssembly features required for WebGPU are unavailable';

  if (!hasWebGpuApi) {
    return {
      apiPresent: false,
      probed: true,
      available: false,
      usable: false,
      reason: 'WebGPU is not exposed by this browser',
      adapterName: null,
      vendor: null,
      architecture: null,
      hasF16: false,
      maxStorageBufferBindingSize: 0,
      maxBufferSize: 0,
      isFallbackAdapter: false,
    };
  }
  if (typeof nav?.gpu?.requestAdapter !== 'function') {
    return {
      apiPresent: true,
      probed: false,
      available: true,
      usable: wasmAllowsGpu,
      reason: wasmAllowsGpu
        ? 'WebGPU API detected (adapter request unavailable to probe)'
        : wasmBlockReason,
      adapterName: null,
      vendor: null,
      architecture: null,
      hasF16: false,
      maxStorageBufferBindingSize: 0,
      maxBufferSize: 0,
      isFallbackAdapter: false,
    };
  }

  const effectiveTimeout =
    typeof timeoutMs === 'number' && Number.isFinite(timeoutMs) && timeoutMs > 0
      ? timeoutMs
      : DEFAULT_PROBE_TIMEOUT_MS;
  const res = await resolveWithTimeout(
    nav.gpu.requestAdapter({ powerPreference: 'high-performance' }),
    effectiveTimeout,
    null,
  );
  if (res.timedOut) {
    return {
      apiPresent: true,
      probed: true,
      available: false,
      usable: false,
      reason: 'WebGPU adapter probe timed out',
      adapterName: null,
      vendor: null,
      architecture: null,
      hasF16: false,
      maxStorageBufferBindingSize: 0,
      maxBufferSize: 0,
      isFallbackAdapter: false,
    };
  }
  if (res.error || !res.value) {
    return {
      apiPresent: true,
      probed: true,
      available: false,
      usable: false,
      reason: res.error
        ? 'WebGPU adapter request failed'
        : 'No hardware WebGPU adapter was returned by this browser',
      adapterName: null,
      vendor: null,
      architecture: null,
      hasF16: false,
      maxStorageBufferBindingSize: 0,
      maxBufferSize: 0,
      isFallbackAdapter: false,
    };
  }

  const adapter = res.value;
  const info = adapter.info ?? {};
  const adapterName = info.description || info.device || null;
  const vendor = info.vendor || null;
  const architecture = info.architecture || null;
  const isFallbackAdapter = Boolean(info.isFallbackAdapter ?? adapter.isFallbackAdapter);
  const hasF16 = Boolean(adapter.features?.has?.('shader-f16'));
  const maxStorageBufferBindingSize =
    typeof adapter.limits?.maxStorageBufferBindingSize === 'number' &&
    Number.isFinite(adapter.limits.maxStorageBufferBindingSize)
      ? adapter.limits.maxStorageBufferBindingSize
      : 0;
  const maxBufferSize =
    typeof adapter.limits?.maxBufferSize === 'number' &&
    Number.isFinite(adapter.limits.maxBufferSize)
      ? adapter.limits.maxBufferSize
      : 0;

  let usable = true;
  let reason = `WebGPU ready${adapterName ? ` (${adapterName})` : ''}`;
  if (!wasmAllowsGpu) {
    usable = false;
    reason = wasmBlockReason;
  } else if (isFallbackAdapter) {
    usable = false;
    reason = 'Only a software fallback WebGPU adapter is available';
  } else if (maxStorageBufferBindingSize < MIN_GPU_STORAGE_BUFFER_BYTES) {
    usable = false;
    reason = 'WebGPU maxStorageBufferBindingSize is below 128 MB';
  }

  return {
    apiPresent: true,
    probed: true,
    available: true,
    usable,
    reason,
    adapterName,
    vendor,
    architecture,
    hasF16,
    maxStorageBufferBindingSize,
    maxBufferSize,
    isFallbackAdapter,
  };
}

/**
 * Asynchronous, zero-network, read-only deep capability probe covering WASM,
 * WebGPU adapter limits, and OPFS accessibility/quota with bounded timeouts.
 * Never downloads weights, never fetches WASM, and never writes to OPFS.
 * @param {object} [env]
 */
export async function probeLlmCapabilities(env = {}) {
  const safeEnv = env ?? {};
  const nav = Object.hasOwn(safeEnv, 'navigator') ? safeEnv.navigator : globalThis.navigator;
  const wasm = Object.hasOwn(safeEnv, 'WebAssembly') ? safeEnv.WebAssembly : globalThis.WebAssembly;
  const crossOriginIsolated = Boolean(
    Object.hasOwn(safeEnv, 'crossOriginIsolated')
      ? safeEnv.crossOriginIsolated
      : globalThis.crossOriginIsolated,
  );
  const secureContext = Object.hasOwn(safeEnv, 'isSecureContext')
    ? Boolean(safeEnv.isSecureContext)
    : typeof globalThis.isSecureContext === 'boolean'
      ? globalThis.isSecureContext
      : true;
  const workerCtor = resolveDefaultGlobal('Worker', safeEnv.Worker, Object.hasOwn(safeEnv, 'Worker'));
  const blobCtor = resolveDefaultGlobal('Blob', safeEnv.Blob, Object.hasOwn(safeEnv, 'Blob'));
  const cryptoObj = resolveDefaultGlobal('crypto', safeEnv.crypto, Object.hasOwn(safeEnv, 'crypto'));
  const hasCompatWasm =
    Object.hasOwn(safeEnv, 'hasCompatWasm') ? Boolean(safeEnv.hasCompatWasm) : true;
  const timeoutMs =
    typeof safeEnv.timeoutMs === 'number' &&
    Number.isFinite(safeEnv.timeoutMs) &&
    safeEnv.timeoutMs > 0
      ? safeEnv.timeoutMs
      : DEFAULT_PROBE_TIMEOUT_MS;

  const platform = detectPlatformInfo(nav);
  const wasmInfo = inspectWasmSync(wasm, crossOriginIsolated);
  const wasmAllowsGpu = wasmInfo.probed
    ? Boolean(
        wasmInfo.simd &&
          wasmInfo.exceptions &&
          ((wasmInfo.jspi && wasmInfo.relaxedSimd) ||
            (hasCompatWasm && !platform.isFirefox)),
      )
    : Boolean(wasmInfo.jspi && isRelaxedSimdAvailable(wasm));

  const gpuProbePromise = probeWebGpuAdapter(nav, {
    timeoutMs,
    wasmAllowsGpu,
    platform,
    wasmInfo,
  });

  const storageProbePromise = (async () => {
    const opfsApiPresent = typeof nav?.storage?.getDirectory === 'function';
    const isNodeRuntime = /^Node\.js\//i.test(platform.userAgent);
    const isRealNavigator =
      typeof globalThis.navigator === 'object' &&
      nav === globalThis.navigator &&
      !isNodeRuntime;
    const hasExplicitStorageProp = Boolean(nav && Object.hasOwn(nav, 'storage'));
    let quotaBytes = null;
    let usageBytes = null;
    let availableBytes = null;
    let opfsAccessible = null;
    let storageProbed = false;
    let error = opfsApiPresent ? null : 'OPFS API unavailable';

    if (!opfsApiPresent && (hasExplicitStorageProp || isRealNavigator)) {
      opfsAccessible = false;
      storageProbed = true;
    }

    if (typeof nav?.storage?.estimate === 'function') {
      const estRes = await resolveWithTimeout(nav.storage.estimate(), timeoutMs, null);
      if (!estRes.timedOut && !estRes.error && estRes.value && typeof estRes.value === 'object') {
        if (typeof estRes.value.quota === 'number' && Number.isFinite(estRes.value.quota)) {
          quotaBytes = estRes.value.quota;
        }
        if (typeof estRes.value.usage === 'number' && Number.isFinite(estRes.value.usage)) {
          usageBytes = estRes.value.usage;
        }
        if (quotaBytes !== null && usageBytes !== null) {
          availableBytes = Math.max(0, quotaBytes - usageBytes);
        }
      }
    }

    if (opfsApiPresent) {
      storageProbed = true;
      const dirRes = await resolveWithTimeout(nav.storage.getDirectory(), timeoutMs, null);
      if (dirRes.timedOut) {
        opfsAccessible = false;
        error = 'OPFS probe timed out';
      } else if (dirRes.error) {
        opfsAccessible = false;
        error = dirRes.error?.name || dirRes.error?.message || 'OPFS access denied';
      } else if (dirRes.value) {
        opfsAccessible = true;
        error = null;
      } else {
        opfsAccessible = false;
        error = 'OPFS root directory unavailable';
      }
    }

    return {
      opfsApiPresent,
      probed: storageProbed,
      opfsAccessible,
      quotaBytes,
      usageBytes,
      availableBytes,
      error,
    };
  })();

  const [webgpu, storage] = await Promise.all([gpuProbePromise, storageProbePromise]);

  return finalizeCapabilityReport({
    probed: true,
    platform,
    secureContext,
    crossOriginIsolated,
    hasWorker: typeof workerCtor === 'function' || workerCtor === undefined,
    hasBlob: typeof blobCtor === 'function' || blobCtor === undefined,
    hasWebCrypto: Boolean(
      typeof cryptoObj?.subtle?.digest === 'function' || cryptoObj === undefined,
    ),
    hasCompatWasm,
    wasm: wasmInfo,
    webgpu,
    storage,
  });
}

async function computeWllamaCacheKey(url, cryptoObj) {
  if (typeof cryptoObj?.subtle?.digest !== 'function') return null;
  const hashBuffer = await cryptoObj.subtle.digest('SHA-1', new TextEncoder().encode(url));
  const hex = Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  const file = url.split('/').pop();
  return `${hex}_${file}`;
}

/**
 * Zero-import, read-only, single-deadline OPFS check that detects per-model
 * completeness for pinned catalog models without initializing Wllama, fetching
 * weights, or writing to storage.
 *
 * Returns a plain object mapping `modelId -> true` only for models whose full
 * shard set exists with exact expected byte sizes and no `__partial__` marker.
 */
export async function probeOpfsCachedModels(
  nav = typeof navigator !== 'undefined' ? navigator : undefined,
  { timeoutMs = 800, cryptoObj = globalThis.crypto } = {},
) {
  if (
    typeof nav?.storage?.getDirectory !== 'function'
    || typeof cryptoObj?.subtle?.digest !== 'function'
  ) {
    return Object.create(null);
  }
  const run = async () => {
    const root = await nav.storage.getDirectory();
    if (!root || typeof root.getDirectoryHandle !== 'function') {
      return Object.create(null);
    }
    let cacheDir = null;
    try {
      cacheDir = await root.getDirectoryHandle('cache', { create: false });
    } catch {
      return Object.create(null);
    }
    if (!cacheDir || typeof cacheDir.entries !== 'function') {
      return Object.create(null);
    }
    const fileSizes = new Map();
    const partialKeys = new Set();
    for await (const [name, handle] of cacheDir.entries()) {
      if (!name) continue;
      if (name.startsWith('__metadata____partial__')) {
        partialKeys.add(name.slice('__metadata____partial__'.length));
        continue;
      }
      if (name.startsWith('__metadata__')) continue;
      if (handle?.kind === 'file') {
        const file = await handle.getFile?.();
        if (file && typeof file.size === 'number') {
          fileSizes.set(name, file.size);
        }
      }
    }
    const result = Object.create(null);
    for (const spec of MODEL_CATALOG) {
      const shards = spec.manifest?.shards;
      if (!Array.isArray(shards) || shards.length === 0) continue;
      let complete = true;
      for (const shard of shards) {
        const url = `${MODELS_BASE_URL}/${spec.id}/${shard.file}`;
        const key = await computeWllamaCacheKey(url, cryptoObj);
        if (!key || partialKeys.has(key) || fileSizes.get(key) !== shard.bytes) {
          complete = false;
          break;
        }
      }
      if (complete) result[spec.id] = true;
    }
    return result;
  };
  const res = await resolveWithTimeout(run(), timeoutMs, Object.create(null));
  if (res.timedOut || res.error || !res.value || typeof res.value !== 'object') {
    return Object.create(null);
  }
  return res.value;
}

/**
 * Compatibility wrapper returning true only when at least one pinned catalog
 * model is completely cached in OPFS.
 */
export async function probeOpfsCachePresence(
  nav = typeof navigator !== 'undefined' ? navigator : undefined,
  opts = {},
) {
  const models = await probeOpfsCachedModels(nav, opts);
  return Object.keys(models).length > 0;
}
