import assert from 'node:assert/strict';
import test from 'node:test';

import {
  MIN_GPU_STORAGE_BUFFER_BYTES,
  detectEnvironmentSync,
  detectPlatformInfo,
  detectSharedGpuSupport,
  probeLlmCapabilities,
  probeWebGpuAdapter,
} from '../src/llm/capabilities.js';
import {
  buildAssistantFallbackChain,
  recommendAssistantProfile,
} from '../src/llm/catalog.js';

function makeWasm({ simd = true, relaxedSimd = true, exceptions = true, jspi = true } = {}) {
  return {
    compile: async () => ({}),
    ...(jspi ? { Suspending() {} } : {}),
    validate(bytes) {
      // Distinguish probe byte arrays by opcode signature
      const arr = Array.from(bytes);
      if (arr.includes(0x80) && arr.includes(0x02)) return relaxedSimd; // relaxed_swizzle
      if (arr.includes(0x06) && arr.includes(0x19)) return exceptions; // try/catch
      if (arr.includes(0xfe) && arr.includes(0x10)) return false; // threads
      if (arr[8] === 0x05 && arr[11] === 0x04) return false; // memory64
      return simd;
    },
  };
}

function makeOpfsStorage({ accessible = true, error = null, quota = 4_000_000_000, usage = 100_000_000 } = {}) {
  return {
    async estimate() {
      return { quota, usage };
    },
    async getDirectory() {
      if (!accessible) {
        throw error ?? new DOMException('OPFS blocked', 'SecurityError');
      }
      return {};
    },
  };
}

function makeGpu({
  adapter = true,
  isFallbackAdapter = false,
  maxStorageBufferBindingSize = MIN_GPU_STORAGE_BUFFER_BYTES * 2,
  description = 'Mock GPU',
} = {}) {
  return {
    async requestAdapter() {
      if (!adapter) return null;
      return {
        info: { description, isFallbackAdapter },
        features: { has: (name) => name === 'shader-f16' },
        limits: { maxStorageBufferBindingSize, maxBufferSize: maxStorageBufferBindingSize },
      };
    },
  };
}

test('desktop Chrome probes distinguish usable WebGPU vs fallback adapter vs low limits vs null adapter', async () => {
  const usable = await probeLlmCapabilities({
    navigator: {
      userAgent: 'Mozilla/5.0 Chrome/135.0',
      deviceMemory: 8,
      gpu: makeGpu(),
      storage: makeOpfsStorage(),
    },
    WebAssembly: makeWasm(),
    isSecureContext: true,
    Worker: function Worker() {},
    Blob: function Blob() {},
    crypto: { subtle: { async digest() {} } },
  });
  assert.equal(usable.webgpu.usable, true);
  assert.equal(usable.localLlmEligible, true);
  assert.equal(usable.runtime.wasmVariant, 'main');
  const usableRec = recommendAssistantProfile(usable);
  assert.equal(usableRec.modelId, 'qwen3-1.7b');
  assert.equal(usableRec.executionMode, 'shared-gpu');

  for (const [label, gpu, expectedReason] of [
    ['fallback adapter', makeGpu({ isFallbackAdapter: true }), /software fallback/i],
    ['low storage buffer', makeGpu({ maxStorageBufferBindingSize: 64 * 1024 * 1024 }), /128 MB/i],
    ['null adapter', makeGpu({ adapter: false }), /No hardware WebGPU adapter/i],
  ]) {
    const report = await probeLlmCapabilities({
      navigator: {
        userAgent: 'Mozilla/5.0 Chrome/135.0',
        deviceMemory: 8,
        gpu,
        storage: makeOpfsStorage(),
      },
      WebAssembly: makeWasm(),
      isSecureContext: true,
      Worker: function Worker() {},
      Blob: function Blob() {},
      crypto: { subtle: { async digest() {} } },
    });
    assert.equal(report.webgpu.usable, false, label);
    assert.match(report.webgpu.reason, expectedReason, label);
    const rec = recommendAssistantProfile(report);
    assert.equal(rec.modelId, 'lfm2.5-1.2b', label);
    assert.equal(rec.executionMode, 'cpu', label);
  }
});

test('desktop Firefox with vs without JSPI gates WebGPU properly', async () => {
  const withJspi = await probeLlmCapabilities({
    navigator: {
      userAgent: 'Mozilla/5.0 Gecko/20100101 Firefox/138.0',
      deviceMemory: 16,
      gpu: makeGpu(),
      storage: makeOpfsStorage(),
    },
    WebAssembly: makeWasm({ jspi: true, relaxedSimd: true }),
    isSecureContext: true,
    Worker: function Worker() {},
    Blob: function Blob() {},
    crypto: { subtle: { async digest() {} } },
  });
  assert.equal(withJspi.webgpu.usable, true);
  assert.equal(recommendAssistantProfile(withJspi).modelId, 'lfm2.5-1.2b');
  assert.equal(recommendAssistantProfile(withJspi).executionMode, 'shared-gpu');

  const withoutJspi = await probeLlmCapabilities({
    navigator: {
      userAgent: 'Mozilla/5.0 Gecko/20100101 Firefox/130.0',
      deviceMemory: 16,
      gpu: makeGpu(),
      storage: makeOpfsStorage(),
    },
    WebAssembly: makeWasm({ jspi: false, relaxedSimd: true }),
    isSecureContext: true,
    Worker: function Worker() {},
    Blob: function Blob() {},
    crypto: { subtle: { async digest() {} } },
  });
  assert.equal(withoutJspi.webgpu.usable, false);
  assert.match(withoutJspi.webgpu.reason, /JSPI/i);
  assert.equal(recommendAssistantProfile(withoutJspi).executionMode, 'cpu');
});

test('iPhone iOS Safari selects compat WASM and conservative mobile CPU profile', async () => {
  const report = await probeLlmCapabilities({
    navigator: {
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) AppleWebKit/605.1.15 Version/18.3 Mobile/15E148 Safari/604.1',
      gpu: makeGpu(),
      storage: makeOpfsStorage(),
    },
    WebAssembly: makeWasm({ jspi: false, relaxedSimd: false, simd: true, exceptions: true }),
    hasCompatWasm: true,
    isSecureContext: true,
    Worker: function Worker() {},
    Blob: function Blob() {},
    crypto: { subtle: { async digest() {} } },
  });
  assert.equal(report.platform.isIOS, true);
  assert.equal(report.platform.isMobile, true);
  assert.equal(report.platform.isSafari, true);
  assert.equal(report.runtime.wasmVariant, 'compat');
  assert.equal(report.localLlmEligible, true);

  const rec = recommendAssistantProfile(report);
  assert.equal(rec.modelId, 'lfm2.5-1.2b');
  assert.equal(rec.executionMode, 'cpu');
  assert.equal(rec.contextLength, 1024);
  assert.equal(rec.kvCacheQuant, 'q8_0');
  assert.equal(rec.parallelDownloads, 2);
  assert.equal(rec.downloadConnections, 1);
  assert.match(rec.reason, /Safari\/iOS/i);

  // Also test iPadOS desktop-class UA (MacIntel + maxTouchPoints > 1)
  assert.equal(
    detectPlatformInfo({ userAgent: 'Mozilla/5.0 Macintosh', platform: 'MacIntel', maxTouchPoints: 5 }).isIOS,
    true,
  );
  // Without compat WASM, iOS Safari is blocked upfront
  const noCompat = detectEnvironmentSync({
    navigator: {
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) Version/18.3 Mobile Safari/604.1',
    },
    WebAssembly: makeWasm({ jspi: false, relaxedSimd: false }),
    hasCompatWasm: false,
  });
  assert.equal(noCompat.runtime.wasmVariant, 'unsupported');
  assert.equal(noCompat.localLlmEligible, false);
  assert.equal(noCompat.recommendedAssistantMode, 'deterministic');
});

test('iOS Private Browsing OPFS SecurityError, Android low storage quota, insecure context, and missing SIMD/Exceptions fail closed to deterministic mode', async () => {
  const privateBrowsing = await probeLlmCapabilities({
    navigator: {
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) Version/18.3 Mobile Safari/604.1',
      storage: makeOpfsStorage({ accessible: false }),
    },
    WebAssembly: makeWasm({ jspi: false, relaxedSimd: false }),
    isSecureContext: true,
    Worker: function Worker() {},
    Blob: function Blob() {},
    crypto: { subtle: { async digest() {} } },
  });
  assert.equal(privateBrowsing.storage.opfsAccessible, false);
  assert.equal(privateBrowsing.localLlmEligible, false);
  assert.equal(privateBrowsing.recommendedAssistantMode, 'deterministic');

  const lowQuota = await probeLlmCapabilities({
    navigator: {
      userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/135.0 Mobile',
      deviceMemory: 6,
      storage: makeOpfsStorage({ accessible: true, quota: 400_000_000, usage: 100_000_000 }),
    },
    WebAssembly: makeWasm(),
    isSecureContext: true,
    Worker: function Worker() {},
    Blob: function Blob() {},
    crypto: { subtle: { async digest() {} } },
  });
  assert.equal(lowQuota.models['lfm2.5-1.2b'].fitsStorage, false);
  assert.equal(lowQuota.models['qwen3-1.7b'].fitsStorage, false);
  assert.equal(lowQuota.localLlmEligible, false);
  assert.equal(lowQuota.recommendedAssistantMode, 'deterministic');

  const insecure = await probeLlmCapabilities({
    navigator: {
      userAgent: 'Mozilla/5.0 Chrome/135.0',
      storage: makeOpfsStorage(),
    },
    WebAssembly: makeWasm(),
    isSecureContext: false,
    Worker: function Worker() {},
    Blob: function Blob() {},
    crypto: undefined,
  });
  assert.equal(insecure.localLlmEligible, false);
  assert.equal(insecure.recommendedAssistantMode, 'deterministic');

  const noSimd = await probeLlmCapabilities({
    navigator: {
      userAgent: 'Mozilla/5.0 (Linux; Android 12) Mobile Chrome/110.0',
      storage: makeOpfsStorage(),
    },
    WebAssembly: makeWasm({ simd: false }),
    isSecureContext: true,
    Worker: function Worker() {},
    Blob: function Blob() {},
    crypto: { subtle: { async digest() {} } },
  });
  assert.equal(noSimd.runtime.wllamaSupported, false);
  assert.equal(noSimd.localLlmEligible, false);

  const noExceptions = await probeLlmCapabilities({
    navigator: {
      userAgent: 'Mozilla/5.0 Chrome/100.0',
      storage: makeOpfsStorage(),
    },
    WebAssembly: makeWasm({ exceptions: false }),
    isSecureContext: true,
    Worker: function Worker() {},
    Blob: function Blob() {},
    crypto: { subtle: { async digest() {} } },
  });
  assert.equal(noExceptions.runtime.wllamaSupported, false);
  assert.equal(noExceptions.localLlmEligible, false);
});

test('buildAssistantFallbackChain steps down GPU -> CPU -> compact -> low-memory and filters storage-blocked models', async () => {
  const report = await probeLlmCapabilities({
    navigator: {
      userAgent: 'Mozilla/5.0 Chrome/135.0',
      deviceMemory: 8,
      gpu: makeGpu(),
      storage: makeOpfsStorage({ quota: 5_000_000_000, usage: 0 }),
    },
    WebAssembly: makeWasm(),
    isSecureContext: true,
    Worker: function Worker() {},
    Blob: function Blob() {},
    crypto: { subtle: { async digest() {} } },
  });

  const chain = buildAssistantFallbackChain({
    selectedModelId: 'qwen3-1.7b',
    selectedDeviceMode: 'shared-gpu',
    capabilityReport: report,
  });
  assert.equal(chain.length, 4);
  assert.equal(chain[0].modelId, 'qwen3-1.7b');
  assert.equal(chain[0].executionMode, 'shared-gpu');
  assert.equal(chain[1].modelId, 'qwen3-1.7b');
  assert.equal(chain[1].executionMode, 'cpu');
  assert.equal(chain[2].modelId, 'lfm2.5-1.2b');
  assert.equal(chain[2].contextLength, 2048);
  assert.equal(chain[3].modelId, 'lfm2.5-1.2b');
  assert.equal(chain[3].contextLength, 1024);
  assert.equal(chain[3].kvCacheQuant, 'q8_0');

  // When storage fits only lfm2.5-1.2b (~840 MB needed) and not qwen3-1.7b (~1.27 GB needed)
  const tightReport = await probeLlmCapabilities({
    navigator: {
      userAgent: 'Mozilla/5.0 Chrome/135.0',
      deviceMemory: 8,
      gpu: makeGpu(),
      storage: makeOpfsStorage({ quota: 1_000_000_000, usage: 0 }),
    },
    WebAssembly: makeWasm(),
    isSecureContext: true,
    Worker: function Worker() {},
    Blob: function Blob() {},
    crypto: { subtle: { async digest() {} } },
  });
  assert.equal(tightReport.models['qwen3-1.7b'].fitsStorage, false);
  assert.equal(tightReport.models['lfm2.5-1.2b'].fitsStorage, true);
  assert.equal(tightReport.localLlmEligible, true);

  const tightChain = buildAssistantFallbackChain({
    selectedModelId: 'qwen3-1.7b',
    selectedDeviceMode: 'shared-gpu',
    capabilityReport: tightReport,
  });
  assert.ok(tightChain.every((s) => s.modelId === 'lfm2.5-1.2b'));

  // detectSharedGpuSupport honors hasCompatWasm on non-Firefox only
  const iosGpu = detectSharedGpuSupport(
    { userAgent: 'Mozilla/5.0 iPhone Safari/604.1', gpu: {} },
    makeWasm({ jspi: false, relaxedSimd: false }),
    { hasCompatWasm: true },
  );
  assert.equal(iosGpu.available, true);
  assert.equal(iosGpu.viaCompat, true);
  const ffGpu = detectSharedGpuSupport(
    { userAgent: 'Mozilla/5.0 Firefox/130.0', gpu: {} },
    makeWasm({ jspi: false, relaxedSimd: true }),
    { hasCompatWasm: true },
  );
  assert.equal(ffGpu.available, false);
});

test('stalled WebGPU and OPFS probes resolve cleanly within timeoutMs', async () => {
  const t0 = Date.now();
  const gpuRes = await probeWebGpuAdapter(
    { gpu: { requestAdapter: () => new Promise(() => {}) } },
    { timeoutMs: 30 },
  );
  assert.equal(gpuRes.probed, true);
  assert.equal(gpuRes.available, false);
  assert.equal(gpuRes.usable, false);
  assert.match(gpuRes.reason, /timed out/i);

  const report = await probeLlmCapabilities({
    navigator: {
      userAgent: 'Mozilla/5.0 Chrome/135.0',
      gpu: { requestAdapter: () => new Promise(() => {}) },
      storage: {
        estimate: () => new Promise(() => {}),
        getDirectory: () => new Promise(() => {}),
      },
    },
    WebAssembly: makeWasm(),
    isSecureContext: true,
    Worker: function Worker() {},
    Blob: function Blob() {},
    crypto: { subtle: { async digest() {} } },
    timeoutMs: 30,
  });
  assert.equal(report.webgpu.usable, false);
  assert.match(report.webgpu.reason, /timed out/i);
  assert.equal(report.storage.opfsAccessible, false);
  assert.match(report.storage.error, /timed out/i);
  assert.equal(report.storage.quotaBytes, null);
  assert.equal(report.localLlmEligible, false);
  assert.equal(report.recommendedAssistantMode, 'deterministic');
  assert.ok(Date.now() - t0 < 1000, 'stalled capability probes must resolve within timeoutMs');
});
