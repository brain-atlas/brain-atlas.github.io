import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  DEFAULT_BLOOD_WASM_URL,
  encodeJson,
  loadBloodCore,
} from '../src/llm/blood-core/bridge.js';
import {
  MODEL_CATALOG,
  MODELS_BASE_URL,
  getFirstShardUrl,
} from '../src/llm/catalog.js';
import {
  createDiagnosticEnvelope,
  diagnosticFingerprint,
  formatDiagnosticsCompact,
} from '../src/llm/command-agent.js';
import { createBrowserLlmRuntime } from '../src/llm/runtime.js';
import { StreamingThinkingParser } from '../src/llm/thinking-parser.js';
import { parseShardUrl } from '../src/llm/urls.js';

const ROOT_DIR = fileURLToPath(new URL('..', import.meta.url));
const BLOOD_WASM_PATH = path.join(ROOT_DIR, 'src/llm/blood-core/browser_llm_core.wasm');

function readBloodWasmBytes() {
  return fs.readFileSync(BLOOD_WASM_PATH);
}

function makeSyntheticGguf({ version = 3, arch = 'qwen3', tensorCount = 1 } = {}) {
  const parts = [];
  const pushU32 = (v) => {
    const b = Buffer.alloc(4);
    b.writeUInt32LE(v, 0);
    parts.push(b);
  };
  const pushU64 = (v) => {
    const b = Buffer.alloc(8);
    b.writeBigUInt64LE(BigInt(v), 0);
    parts.push(b);
  };
  const pushStr = (s) => {
    const raw = Buffer.from(s, 'utf8');
    pushU64(raw.length);
    parts.push(raw);
  };

  parts.push(Buffer.from('GGUF', 'ascii'));
  pushU32(version);
  pushU64(tensorCount);
  pushU64(1); // 1 KV entry: general.architecture
  pushStr('general.architecture');
  pushU32(8); // STRING
  pushStr(arch);

  for (let i = 0; i < tensorCount; i += 1) {
    pushStr(`blk.${i}.weight`);
    pushU32(1); // n_dims
    pushU64(8); // dim[0] (8 * 4B F32 = 32B aligned)
    pushU32(0); // F32
    pushU64(i * 32); // offset aligned to default general.alignment (32)
  }

  const header = Buffer.concat(parts);
  const align = 32;
  const padLen = (align - (header.length % align)) % align;
  const data = Buffer.alloc(tensorCount * 32);
  return new Uint8Array(Buffer.concat([header, Buffer.alloc(padLen), data]));
}

test('Blood WASM core loads with ABI v1 and exactly 3 pure-JS env.bllm_host_* imports', async () => {
  assert.match(DEFAULT_BLOOD_WASM_URL, /browser_llm_core\.wasm$/);
  const bytes = readBloodWasmBytes();
  assert.equal(bytes.byteLength, 725_053);

  const core = await loadBloodCore(bytes);
  assert.equal(core.abiVersion(), 1);
  const imports = WebAssembly.Module.imports(core.module);
  assert.equal(imports.length, 3);
  assert.deepEqual(
    imports.map((i) => `${i.module}.${i.name}`).sort(),
    [
      'env.bllm_host_parse_url',
      'env.bllm_host_regex_compile',
      'env.bllm_host_regex_test',
    ],
  );
  for (const imp of imports) {
    assert.equal(imp.kind, 'function');
  }
});

test('Blood WASM parseShardUrl matches JS parseShardUrl across MODEL_CATALOG and rejects hostile inputs', async () => {
  const core = await loadBloodCore(readBloodWasmBytes());
  for (const spec of MODEL_CATALOG) {
    const firstUrl = getFirstShardUrl(spec);
    assert.deepEqual(core.parseShardUrl(firstUrl), parseShardUrl(firstUrl));
  }
  const secondShard = `${MODELS_BASE_URL}/qwen3-1.7b/Qwen3-1.7B-Q4_K_M-00002-of-00016.gguf#frag`;
  assert.deepEqual(core.parseShardUrl(secondShard), parseShardUrl(secondShard));

  for (const bad of [
    '',
    '  https://example.com/model.gguf',
    '\uFEFFhttps://example.com/model.gguf',
    'https://example.com/model.gguf\u00A0',
    'https://user:pass@example.com/model.gguf',
    'ftp://example.com/model.gguf',
    'https://example.com/model.GGUF',
    'https://example.com/model-00003-of-00002.gguf',
  ]) {
    assert.throws(() => parseShardUrl(bad), `JS expected rejection for ${JSON.stringify(bad)}`);
    assert.throws(() => core.parseShardUrl(bad), `Blood expected rejection for ${JSON.stringify(bad)}`);
  }
});

test('Blood WASM thinkingParseChunks and formatDiagnostics match JS helpers', async () => {
  const core = await loadBloodCore(readBloodWasmBytes());

  const chunks = ['Pre', '<th', 'ink>', 'reason ', 'step', '</th', 'ink>', 'Post<think>tail'];
  const parser = new StreamingThinkingParser();
  let visible = '';
  let thinking = '';
  for (const ch of chunks) {
    const p = parser.push(ch);
    visible += p.visible;
    thinking += p.thinking;
  }
  const tail = parser.flush();
  visible += tail.visible;
  thinking += tail.thinking;

  const bloodThink = core.thinkingParseChunks({ chunks });
  assert.equal(bloodThink.visible, visible);
  assert.equal(bloodThink.thinking, thinking);

  const diagnostics = [
    { code: 'E2', severity: 'error', path: '/b', message: ' second error ' },
    { code: 'W1', severity: 'warning', target: 'region.v1', message: 'heads up' },
    { code: 'E1', severity: 'error', path: '/a', measured: 12, limit: 10, hint: 'shrink it', message: 'too big' },
  ];
  const meta = { tool: 'atlas', strictFailed: true, elapsedMs: 42.7 };
  const jsEnv = createDiagnosticEnvelope(diagnostics, meta);
  const bloodDiag = core.formatDiagnostics({ diagnostics, ...meta });

  assert.equal(bloodDiag.ok, jsEnv.ok);
  assert.equal(bloodDiag.compact, formatDiagnosticsCompact(jsEnv));
  assert.equal(bloodDiag.fingerprint, diagnosticFingerprint(diagnostics));
  assert.equal(bloodDiag.envelope.summary.elapsedMs, 42.7);
  assert.equal(bloodDiag.envelope.strictFailed, true);
});

test('Blood WASM schema regex, extractJson, routePlan, webUrl, assemblePrompt, and inlineRefs succeed', async () => {
  const core = await loadBloodCore(readBloodWasmBytes());

  const schemaOk = core.validateSchema({
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['id'],
      properties: { id: { type: 'string', pattern: '^[a-z]+\\.[0-9]+$' } },
    },
    value: { id: 'region.1' },
  });
  assert.equal(schemaOk.ok, true);

  const schemaBad = core.validateSchema({
    schema: {
      type: 'object',
      properties: { id: { type: 'string', pattern: '^\\w+$' } },
    },
    value: { id: 'café' },
  });
  assert.equal(schemaBad.ok, false);

  assert.equal(core.extractJson('prefix {"ok":true} suffix'), '{"ok":true}');

  const plan = core.routePlan({
    hardware: {
      webgpu: { available: false, maxStorageBufferBindingSize: 0, maxBufferSize: 0, hasF16: false, isFallbackAdapter: false },
      wasm: { supported: true, simd: true, relaxedSimd: false, threads: false, jspi: false, memory64: false },
      crossOriginIsolated: false,
      hardwareConcurrency: 4,
      storage: { opfs: true },
    },
    request: { mode: 'auto' },
  });
  assert.equal(plan.primary.mode, 'cpu');
  assert.equal(plan.primary.modelId, 'lfm2.5-1.2b');

  assert.equal(
    core.validateWebUrl({
      url: 'https://example.org/info',
      policy: { mode: 'cors-direct', allowedDomains: ['example.org'] },
    }).ok,
    true,
  );
  assert.equal(
    core.validateWebUrl({
      url: 'http://127.0.0.1/secret',
      policy: { mode: 'cors-direct', allowedDomains: ['example.org'] },
    }).ok,
    false,
  );

  const prompt = core.assemblePrompt({
    options: { maxContextTokens: 100.5, pinnedInvariants: ['One MNI frame.'] },
    input: {
      liveView: { summary: 'V1 visible' },
      knowledgeHits: [{ id: 'h1', docId: 'd1', title: 'Doc', source: 's', text: 'Note', tokensApprox: 1, score: 1, bm25Score: 1 }],
    },
  });
  assert.equal(typeof prompt.systemPrompt, 'string');
  assert.match(prompt.systemPrompt, /One MNI frame\./);

  const refs = core.validateInlineRefs({
    markdown: 'See [[region:v1|V1]] and [[region:missing|Missing]].',
    validKeys: ['region:v1'],
    onInvalid: 'strip-to-label',
  });
  assert.equal(refs.text, 'See [[region:v1|V1]] and Missing.');
  assert.equal(refs.validRefs.length, 1);
  assert.equal(refs.rejectedRefs.length, 1);

  assert.equal(encodeJson({ a: 1, b: undefined }), '{"a":1}');
});

test('Blood WASM inspectGgufHeader parses synthetic GGUF v3, flags truncation, and rejects bad magic', async () => {
  const core = await loadBloodCore(readBloodWasmBytes());
  const valid = makeSyntheticGguf({ version: 3, arch: 'qwen3', tensorCount: 2 });
  const parsed = core.inspectGgufHeader(valid, valid.byteLength);
  assert.equal(parsed.version, 3);
  assert.equal(parsed.arch, 'qwen3');
  assert.equal(parsed.tensorCount, 2);
  assert.equal(parsed.splitCount, 0);

  assert.throws(() => core.inspectGgufHeader(valid.subarray(0, 12), valid.byteLength), /NeedMoreData/);
  assert.throws(() => core.inspectGgufHeader(new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7])), /GGUF|magic/i);
});

test('runtime rejects bloodWasmUrl override, exposes getBloodCoreInfo, and inspects local GGUF headers via Blood WASM before Wllama construction', async () => {
  assert.throws(
    () => createBrowserLlmRuntime({ bloodWasmUrl: 'https://d1cnhgeb5miioy.cloudfront.net/core.wasm' }),
    /bloodWasmUrl overrides are not allowed/,
  );

  let constructed = 0;
  class TrackingWllama {
    constructor() {
      constructed += 1;
    }
    setCompat() {}
    async loadModel() {}
    async exit() {}
  }

  const bloodBytes = readBloodWasmBytes();
  const events = [];
  const runtime = createBrowserLlmRuntime({
    _WllamaClass: TrackingWllama,
    _bloodCoreBytes: bloodBytes,
    onProgress: (evt) => events.push(evt),
  });
  assert.deepEqual(runtime.getBloodCoreInfo(), { loaded: false, abiVersion: null });

  // Unsupported GGUF v1 fails fast before constructing Wllama
  const badV1 = makeSyntheticGguf({ version: 1, arch: 'qwen3', tensorCount: 1 });
  await assert.rejects(
    () => runtime.load({ localModelBlobs: [new Blob([badV1])] }),
    /header inspection failed|unsupported|version/i,
  );
  assert.equal(constructed, 0);
  assert.deepEqual(runtime.getBloodCoreInfo(), { loaded: true, abiVersion: 1 });

  // Valid GGUF v3 passes inspection and emits ggufInfo metadata on progress
  const goodV3 = makeSyntheticGguf({ version: 3, arch: 'lfm2', tensorCount: 3 });
  await runtime.load({ localModelBlobs: [new Blob([goodV3])] });
  assert.equal(constructed, 1);
  const loadingEvent = events.find((e) => e.ggufInfo);
  assert.deepEqual(loadingEvent?.ggufInfo, {
    arch: 'lfm2',
    version: 3,
    splitCount: 0,
    tensorCount: 3,
  });
  await runtime.unload();
});
