/**
 * Pinned local browser-LLM model catalog for Brain Atlas.
 *
 * Pure data module — zero Three.js, DOM, or Wllama imports.
 * Every manifest and shard digest is pinned to the verified S3/CloudFront mirror
 * (`agent-brain-atlas-models`, `d1cnhgeb5miioy.cloudfront.net`).
 */

import { deepFreeze } from '../shared/utils.js';

export const MODELS_ORIGIN = 'https://d1cnhgeb5miioy.cloudfront.net';
export const MODELS_BASE_URL = 'https://d1cnhgeb5miioy.cloudfront.net/models';
export const DEFAULT_MODEL_ID = 'qwen3-1.7b';

const RAW_MODEL_CATALOG = [
  {
    id: 'qwen3-1.7b',
    name: 'Qwen3 1.7B (Q4_K_M)',
    paramsLabel: '1.7B',
    tier: 'balanced',
    license: 'Apache-2.0',
    licenseLabel: 'Apache License 2.0',
    licenseNote:
      'Permissive open license (Copyright 2024 Alibaba Cloud). Primary recommended default.',
    licenseUrl: `${MODELS_BASE_URL}/qwen3-1.7b/LICENSE`,
    changesUrl: `${MODELS_BASE_URL}/qwen3-1.7b/CHANGES.txt`,
    manifestUrl: `${MODELS_BASE_URL}/qwen3-1.7b/manifest.json`,
    manifestSha256: '57ab97232dbc671791adca36584ebc832544f39f051f0d31eb704eb8f339889f',
    sourceSha256: 'b139949c5bd74937ad8ed8c8cf3d9ffb1e99c866c823204dc42c0d91fa181897',
    downloadMB: 1056,
    minRamGB: 6,
    supportsThinking: true,
    manifest: {
      schemaVersion: 1,
      sourceFile: 'Qwen3-1.7B-Q4_K_M.gguf',
      arch: 'qwen3',
      ggufVersion: 3,
      totalTensors: 310,
      totalBytes: 1107411424,
      shardCount: 16,
      firstShard: 'Qwen3-1.7B-Q4_K_M-00001-of-00016.gguf',
      shards: [
        {
          index: 1,
          file: 'Qwen3-1.7B-Q4_K_M-00001-of-00016.gguf',
          bytes: 5942112,
          sha256: '142412ea751280e47beae6771c0e59faa56dc49111a97610a2194012bcc2c164',
        },
        {
          index: 2,
          file: 'Qwen3-1.7B-Q4_K_M-00002-of-00016.gguf',
          bytes: 255252672,
          sha256: '6d70baa82062934be9966cd16d886179229b2a981055d69052b61be3fc04d919',
        },
        {
          index: 3,
          file: 'Qwen3-1.7B-Q4_K_M-00003-of-00016.gguf',
          bytes: 65417248,
          sha256: '9a3dd9c159fe0c05d5ecaa493a1087e24e8a57277da6c6a7513d6a67539be741',
        },
        {
          index: 4,
          file: 'Qwen3-1.7B-Q4_K_M-00004-of-00016.gguf',
          bytes: 66343008,
          sha256: '24352a744aea14a0d9178fa024855014aa103de4c68ed132b3b780d0ea26e900',
        },
        {
          index: 5,
          file: 'Qwen3-1.7B-Q4_K_M-00005-of-00016.gguf',
          bytes: 60444032,
          sha256: 'a4a79ddde4369d1f47a899ace544cfdc91ff68bc45652ba9250c3c24a153b202',
        },
        {
          index: 6,
          file: 'Qwen3-1.7B-Q4_K_M-00006-of-00016.gguf',
          bytes: 57200000,
          sha256: '6c80fbb2ffa7ebe996be026f432718d5b682bb5a8150ba51e46c1016c40dfd49',
        },
        {
          index: 7,
          file: 'Qwen3-1.7B-Q4_K_M-00007-of-00016.gguf',
          bytes: 66981312,
          sha256: 'ea40f8f6ca973e6c26b5dbec45ea230c3528741a237ab576f70c88761e26357e',
        },
        {
          index: 8,
          file: 'Qwen3-1.7B-Q4_K_M-00008-of-00016.gguf',
          bytes: 60444064,
          sha256: 'a5347e5b81dce37bc826178851ae70f80463f34cb44e5816c6297f95797a82b3',
        },
        {
          index: 9,
          file: 'Qwen3-1.7B-Q4_K_M-00009-of-00016.gguf',
          bytes: 60444064,
          sha256: 'e7ff64204cfee2822d10b06e1a3ee759789a3370913c933976af6af3a4cc193a',
        },
        {
          index: 10,
          file: 'Qwen3-1.7B-Q4_K_M-00010-of-00016.gguf',
          bytes: 63745536,
          sha256: 'fa5c40b89ee25a88c78e5b6a8c50aea074fc1586570162f46ebe52bf086241f1',
        },
        {
          index: 11,
          file: 'Qwen3-1.7B-Q4_K_M-00011-of-00016.gguf',
          bytes: 60444064,
          sha256: 'c1b03d91f841cd1536517fa31bf80fa03b2cd56f33beb1b202c09e601bee6358',
        },
        {
          index: 12,
          file: 'Qwen3-1.7B-Q4_K_M-00012-of-00016.gguf',
          bytes: 60444064,
          sha256: '55fc7c8f08418b2980eae9e04c5f78625cb93c50a5c688ed775c52d102641243',
        },
        {
          index: 13,
          file: 'Qwen3-1.7B-Q4_K_M-00013-of-00016.gguf',
          bytes: 64925824,
          sha256: 'b5c9c6dcb959e67eab1b33c257e538064b9e7a87a5521828a2a13bed3c38f72a',
        },
        {
          index: 14,
          file: 'Qwen3-1.7B-Q4_K_M-00014-of-00016.gguf',
          bytes: 66588128,
          sha256: '5985b946222751dc12b7c9ddc7df53c7a3c70989870011f9c8962473ccde8468',
        },
        {
          index: 15,
          file: 'Qwen3-1.7B-Q4_K_M-00015-of-00016.gguf',
          bytes: 66588672,
          sha256: '2264fad1cf34eac48143467387ad69b295b2df5fecaaf8ab788da437264e1c38',
        },
        {
          index: 16,
          file: 'Qwen3-1.7B-Q4_K_M-00016-of-00016.gguf',
          bytes: 26206624,
          sha256: '4522227e1a3aac3006cce2ceabad62776b779cbb38d2f63b0675a112d926a00a',
        },
      ],
    },
  },
  {
    id: 'lfm2.5-1.2b',
    name: 'LFM2.5 1.2B Instruct (Q4_K_M)',
    paramsLabel: '1.2B',
    tier: 'cpu-fast',
    license: 'LFM-1.0',
    licenseLabel: 'LFM Open License v1.0',
    licenseNote:
      'Commercial use capped at <$10M USD annual revenue across the Legal Entity as defined in §1; see LICENSE. §5(c) exempts Qualified Non-Profits for non-commercial/research use.',
    licenseUrl: `${MODELS_BASE_URL}/lfm2.5-1.2b/LICENSE`,
    changesUrl: `${MODELS_BASE_URL}/lfm2.5-1.2b/CHANGES.txt`,
    manifestUrl: `${MODELS_BASE_URL}/lfm2.5-1.2b/manifest.json`,
    manifestSha256: '57f92f3064f8f76c6f0ff78596ef797aeaa36e01d82cbb087fc7ece9ea6208d9',
    downloadMB: 697,
    minRamGB: 4,
    supportsThinking: false,
    manifest: {
      schemaVersion: 1,
      sourceFile: 'LFM2.5-1.2B-Instruct-Q4_K_M.gguf',
      arch: 'lfm2',
      ggufVersion: 3,
      totalTensors: 148,
      totalBytes: 730896448,
      shardCount: 11,
      firstShard: 'LFM2.5-1.2B-Instruct-Q4_K_M-00001-of-00011.gguf',
      shards: [
        {
          index: 1,
          file: 'LFM2.5-1.2B-Instruct-Q4_K_M-00001-of-00011.gguf',
          bytes: 112477376,
          sha256: '2e96ccf6d95d95a736323816cca0a167fe3453e3ec7569c69ae230910389e194',
        },
        {
          index: 2,
          file: 'LFM2.5-1.2B-Instruct-Q4_K_M-00002-of-00011.gguf',
          bytes: 65340288,
          sha256: '7c52a7b8b61e2737bfcae0e846852a06b0619ad2f82977768f14759d65429231',
        },
        {
          index: 3,
          file: 'LFM2.5-1.2B-Instruct-Q4_K_M-00003-of-00011.gguf',
          bytes: 62572160,
          sha256: 'ea4a60ec5409b98c810a824ea0553891ccfe49bfef61b0169bc3680dee30837c',
        },
        {
          index: 4,
          file: 'LFM2.5-1.2B-Instruct-Q4_K_M-00004-of-00011.gguf',
          bytes: 61023072,
          sha256: 'ede838d6b947e3afd7d9f8ae333e636127f12586d29959d41f3043f324cc55e2',
        },
        {
          index: 5,
          file: 'LFM2.5-1.2B-Instruct-Q4_K_M-00005-of-00011.gguf',
          bytes: 62555744,
          sha256: '9323f1a7eec8501345f53d7e54465f73c4bddd8de0803791f7c1e3e7bdd2f302',
        },
        {
          index: 6,
          file: 'LFM2.5-1.2B-Instruct-Q4_K_M-00006-of-00011.gguf',
          bytes: 66332384,
          sha256: 'a80af2dc95a498f26fbfd8d1e0e0819cfd5f5775da8d0ff503b5fdb8b6154e12',
        },
        {
          index: 7,
          file: 'LFM2.5-1.2B-Instruct-Q4_K_M-00007-of-00011.gguf',
          bytes: 66970496,
          sha256: 'f3ff52751cfbb2554b691f35d3b32ff99f6feec9ff2e875cc189abf85e321bba',
        },
        {
          index: 8,
          file: 'LFM2.5-1.2B-Instruct-Q4_K_M-00008-of-00011.gguf',
          bytes: 66905696,
          sha256: 'da798df18108efc70a28e40adacd194d79aa4c0dcba90d6f77e484f9de4509cf',
        },
        {
          index: 9,
          file: 'LFM2.5-1.2B-Instruct-Q4_K_M-00009-of-00011.gguf',
          bytes: 66881152,
          sha256: '145732cfec3715a8fa0acf4e3dd3a7a2e4b685a75f18746da638b3ad1654e804',
        },
        {
          index: 10,
          file: 'LFM2.5-1.2B-Instruct-Q4_K_M-00010-of-00011.gguf',
          bytes: 57730624,
          sha256: 'fb41cd527345706694e05b4ea29595fe4394c92794cd38d0710ea504a0d41a44',
        },
        {
          index: 11,
          file: 'LFM2.5-1.2B-Instruct-Q4_K_M-00011-of-00011.gguf',
          bytes: 42107456,
          sha256: 'cd6b0b2c4fe855d92c32da1a6e2d95a0c2820099a075c97cb81511bab3da0e74',
        },
      ],
    },
  },
];

export const MODEL_CATALOG = deepFreeze(RAW_MODEL_CATALOG);

const MODEL_BY_ID = new Map(MODEL_CATALOG.map((spec) => [spec.id, spec]));

/**
 * Look up a pinned model specification by ID.
 * @param {string} id
 * @returns {Readonly<object> | null}
 */
export function getModelSpec(id) {
  if (typeof id !== 'string') return null;
  return MODEL_BY_ID.get(id) ?? null;
}

/**
 * Build the pinned first-shard HTTPS URL for a model specification.
 * @param {Readonly<{ id: string, manifest: { firstShard: string } }>} spec
 * @returns {string}
 */
export function getFirstShardUrl(spec) {
  if (!spec || typeof spec.id !== 'string' || !spec.manifest || typeof spec.manifest.firstShard !== 'string') {
    throw new TypeError('getFirstShardUrl requires a valid model spec with id and manifest.firstShard.');
  }
  return `${MODELS_BASE_URL}/${spec.id}/${spec.manifest.firstShard}`;
}

/**
 * Recommend the best default model and execution mode for the current browser environment.
 * Accepts either a full `CapabilityReport` (from `probeLlmCapabilities` / `detectEnvironmentSync`)
 * or a legacy flat `{ hasWebGpu, hasJspi, hasRelaxedSimd, userAgent, deviceMemory, ... }` object.
 * Pure helper — zero DOM, navigator, or Wllama side effects.
 *
 * @param {object} [env]
 * @returns {Readonly<{
 *   modelId: string,
 *   executionMode: 'cpu' | 'shared-gpu',
 *   sharedGpuAvailable: boolean,
 *   contextLength: number,
 *   kvCacheQuant: 'q8_0' | null,
 *   parallelDownloads: number,
 *   downloadConnections: number,
 *   reason: string,
 * }>}
 */
export function recommendAssistantProfile(env = {}) {
  const safe = env ?? {};
  const isReport = Boolean(safe.platform && safe.wasm && safe.webgpu);

  const userAgent = isReport
    ? (safe.platform.userAgent ?? '')
    : (typeof safe.userAgent === 'string' ? safe.userAgent : '');
  const isIOS = isReport
    ? Boolean(safe.platform.isIOS)
    : /\b(?:iPhone|iPad|iPod)\b/i.test(userAgent);
  const isAndroid = isReport
    ? Boolean(safe.platform.isAndroid)
    : /\bAndroid\b/i.test(userAgent);
  const isMobile = isReport
    ? Boolean(safe.platform.isMobile)
    : Boolean(safe.isMobile || isIOS || isAndroid || /\b(?:Mobile|Tablet|IEMobile|Opera Mini)\b/i.test(userAgent));
  const isFirefox = isReport
    ? Boolean(safe.platform.isFirefox)
    : /\bFirefox\//i.test(userAgent);
  const isSafari = isReport
    ? Boolean(safe.platform.isSafari)
    : Boolean(isIOS || (/Version\/[\d._]+.*Safari/i.test(userAgent) && !/Chrome|Chromium|Edg|OPR|Firefox|FxiOS/i.test(userAgent)));
  const deviceMemory = isReport ? safe.platform.deviceMemoryGB : safe.deviceMemory;
  const crossOriginIsolated = Boolean(safe.crossOriginIsolated);
  const wasmVariant = isReport ? (safe.runtime?.wasmVariant ?? 'main') : (safe.wasmVariant ?? 'main');

  const sharedGpuAvailable = isReport
    ? Boolean(safe.webgpu.usable)
    : Boolean(safe.hasWebGpu && safe.hasJspi && safe.hasRelaxedSimd);
  const lowMemory =
    typeof deviceMemory === 'number' &&
    Number.isFinite(deviceMemory) &&
    deviceMemory > 0 &&
    deviceMemory <= 4;

  // Never default to qwen3-1.7b or shared-GPU on mobile phones: WebGL Three.js shares unified RAM.
  if (isMobile) {
    const mobileReason =
      wasmVariant === 'compat'
        ? isIOS || isSafari
          ? 'Compact CPU model via compatibility WASM for mobile Safari/iOS'
          : 'Compact CPU model via compatibility WASM for mobile memory stability'
        : 'Compact CPU model with reduced context for mobile memory stability';
    return Object.freeze({
      modelId: 'lfm2.5-1.2b',
      executionMode: 'cpu',
      sharedGpuAvailable,
      contextLength: 1024,
      kvCacheQuant: 'q8_0',
      parallelDownloads: 2,
      downloadConnections: 1,
      reason: mobileReason,
    });
  }

  if (sharedGpuAvailable && !isFirefox && !lowMemory) {
    return Object.freeze({
      modelId: 'qwen3-1.7b',
      executionMode: 'shared-gpu',
      sharedGpuAvailable: true,
      contextLength: 2048,
      kvCacheQuant: null,
      parallelDownloads: 6,
      downloadConnections: 2,
      reason:
        wasmVariant === 'compat'
          ? 'WebGPU acceleration available (compat WASM)'
          : 'WebGPU acceleration available',
    });
  }

  if (sharedGpuAvailable) {
    return Object.freeze({
      modelId: 'lfm2.5-1.2b',
      executionMode: 'shared-gpu',
      sharedGpuAvailable: true,
      contextLength: lowMemory ? 1536 : 2048,
      kvCacheQuant: lowMemory ? 'q8_0' : null,
      parallelDownloads: lowMemory ? 3 : 6,
      downloadConnections: lowMemory ? 1 : 2,
      reason: isFirefox
        ? 'Compact fast model with Firefox WebGPU'
        : 'Compact model for available memory with WebGPU',
    });
  }

  return Object.freeze({
    modelId: 'lfm2.5-1.2b',
    executionMode: 'cpu',
    sharedGpuAvailable: false,
    contextLength: wasmVariant === 'compat' ? 1536 : 2048,
    kvCacheQuant: wasmVariant === 'compat' ? 'q8_0' : null,
    parallelDownloads: lowMemory ? 3 : 6,
    downloadConnections: lowMemory ? 1 : 2,
    reason:
      wasmVariant === 'compat'
        ? isSafari
          ? 'Compact CPU model via compatibility WASM for Safari'
          : 'Compact CPU model via compatibility WASM'
        : crossOriginIsolated
          ? 'Fast multi-thread CPU model'
          : 'Fast compact model for single-thread browser CPU',
  });
}

/**
 * Builds an ordered, deduplicated local-LLM load fallback chain before falling
 * back terminally to deterministic instant mode.
 *
 * @param {{
 *   selectedModelId?: string,
 *   selectedDeviceMode?: 'cpu' | 'shared-gpu',
 *   userCustomizedModel?: boolean,
 *   userCustomizedDevice?: boolean,
 *   capabilityReport?: object | null,
 * }} [options]
 * @returns {ReadonlyArray<Readonly<{
 *   modelId: string,
 *   executionMode: 'cpu' | 'shared-gpu',
 *   contextLength: number,
 *   kvCacheQuant: 'q8_0' | null,
 *   parallelDownloads: number,
 *   downloadConnections: number,
 *   label: string,
 *   reason: string,
 * }>>}
 */
export function buildAssistantFallbackChain({
  selectedModelId = DEFAULT_MODEL_ID,
  selectedDeviceMode = 'cpu',
  userCustomizedModel = false,
  userCustomizedDevice = false,
  capabilityReport = null,
} = {}) {
  const recommended = recommendAssistantProfile(capabilityReport ?? {});
  const primaryModelId = getModelSpec(selectedModelId) ? selectedModelId : recommended.modelId;
  const gpuUsable = capabilityReport?.webgpu ? Boolean(capabilityReport.webgpu.usable) : true;
  const primaryMode =
    selectedDeviceMode === 'shared-gpu' && gpuUsable ? 'shared-gpu' : 'cpu';

  const isMobile = Boolean(capabilityReport?.platform?.isMobile);
  const lowMem = capabilityReport?.platform?.memoryTier === 'low';
  const compat = capabilityReport?.runtime?.wasmVariant === 'compat';

  const baseCtx = isMobile ? 1024 : lowMem || compat ? 1536 : 2048;
  const baseKv = isMobile || lowMem || compat ? 'q8_0' : null;
  const baseParallel = isMobile ? 2 : lowMem ? 3 : 6;
  const baseConnections = isMobile || lowMem ? 1 : 2;

  const rawSteps = [];
  const seen = new Set();

  const pushStep = (step) => {
    const spec = getModelSpec(step.modelId);
    if (!spec) return;
    if (capabilityReport?.models?.[step.modelId]?.fitsStorage === false) return;
    const key = `${step.modelId}|${step.executionMode}|${step.contextLength}|${step.kvCacheQuant ?? 'f16'}`;
    if (seen.has(key)) return;
    seen.add(key);
    rawSteps.push(
      Object.freeze({
        modelId: step.modelId,
        executionMode: step.executionMode,
        contextLength: step.contextLength,
        kvCacheQuant: step.kvCacheQuant ?? null,
        parallelDownloads: step.parallelDownloads,
        downloadConnections: step.downloadConnections,
        label: `${spec.name} (${step.executionMode === 'shared-gpu' ? 'shared-GPU' : 'CPU'}, ctx ${step.contextLength}${step.kvCacheQuant ? `, ${step.kvCacheQuant}` : ''})`,
        reason: step.reason,
      }),
    );
  };

  // Attempt 1: selected model & execution mode tuned for device memory/download stability
  pushStep({
    modelId: primaryModelId,
    executionMode: primaryMode,
    contextLength: baseCtx,
    kvCacheQuant: baseKv,
    parallelDownloads: baseParallel,
    downloadConnections: baseConnections,
    reason: 'primary',
  });

  // Step 2: if shared-GPU fails and the user did not pin the device mode, step down to CPU.
  if (primaryMode === 'shared-gpu' && !userCustomizedDevice) {
    pushStep({
      modelId: primaryModelId,
      executionMode: 'cpu',
      contextLength: baseCtx,
      kvCacheQuant: baseKv,
      parallelDownloads: baseParallel,
      downloadConnections: baseConnections,
      reason: 'gpu-fallback',
    });
  }

  // Step 3: if not already using the compact model and user did not pin it, step down to LFM2.5 1.2B CPU.
  if (primaryModelId !== 'lfm2.5-1.2b' && !userCustomizedModel) {
    pushStep({
      modelId: 'lfm2.5-1.2b',
      executionMode: 'cpu',
      contextLength: isMobile ? 1024 : 2048,
      kvCacheQuant: baseKv,
      parallelDownloads: Math.min(baseParallel, 3),
      downloadConnections: 1,
      reason: 'compact-model-fallback',
    });
  }

  // Step 4: reduced-memory safety net (LFM2.5 1.2B CPU, ctx 1024, q8_0 KV cache)
  if (!userCustomizedModel || primaryModelId === 'lfm2.5-1.2b') {
    pushStep({
      modelId: 'lfm2.5-1.2b',
      executionMode: 'cpu',
      contextLength: 1024,
      kvCacheQuant: 'q8_0',
      parallelDownloads: 2,
      downloadConnections: 1,
      reason: 'low-memory-fallback',
    });
  }

  return Object.freeze(rawSteps);
}
