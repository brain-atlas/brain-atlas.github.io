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
 * - CPU-only execution (`n_gpu_layers: 0`, `n_parallel: 1`, `warmup: false`),
 *   bounded idle auto-unload, abort cancellation, and synchronous teardown on
 *   `webglcontextlost`.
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

const GGUF_MAGIC_BYTES = [0x47, 0x47, 0x55, 0x46];
const SHA256_HEX_RE = /^[0-9a-f]{64}$/i;
const SHARD_SUFFIX_RE = /-(\d{5})-of-(\d{5})\.gguf$/;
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

export function createBrowserLlmRuntime(options = {}) {
  const { onProgress, wasmUrl, compatWasmUrl, idleUnloadMs = DEFAULT_IDLE_UNLOAD_MS, fetchImpl = globalThis.fetch, _WllamaClass = Wllama, _ModelManagerClass = ModelManager, _getModelSpec = getModelSpec, _digestFn } = options;
  if (wasmUrl !== undefined) throw new Error('Custom wasmUrl overrides are not allowed; Wllama WASM must load same-origin.');
  if (compatWasmUrl !== undefined) throw new Error('Custom compatWasmUrl overrides are not allowed; compat WASM must load same-origin.');
  if (typeof idleUnloadMs !== 'number' || !Number.isFinite(idleUnloadMs) || idleUnloadMs < 1_000) throw new RangeError('idleUnloadMs must be a finite number >= 1000.');

  let state = 'idle', activeInstance = null, initializingInstance = null, activeModelId = null, loadMs = null, lastError = null, idleTimer = null, loadToken = 0, activeLoadController = null;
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
  const getStatus = () => Object.freeze({ state, modelId: activeModelId, executionMode: 'cpu', requestedExecutionMode: 'cpu', resolvedDevice: 'cpu', loadMs, lastError });

  function abort() {
    if (activeLoadController && !activeLoadController.signal.aborted) activeLoadController.abort();
    for (const c of activeChatControllers) if (!c.signal.aborted) c.abort();
  }

  function beginTeardown() {
    loadToken += 1; abort(); activeLoadController = null; clearIdleTimer();
    const prevA = activeInstance, prevI = initializingInstance;
    activeInstance = null; initializingInstance = null; state = 'idle'; activeModelId = null; loadMs = null; lastError = null;
    return Promise.all([disposeInstance(prevA), prevI !== prevA ? disposeInstance(prevI) : null]).then(() => {});
  }
  const unload = async () => { await beginTeardown(); };
  const unloadForContextLoss = () => beginTeardown();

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
    activeInstance = null; initializingInstance = null;
    const controller = new AbortController();
    activeLoadController = controller;
    const onAbort = () => controller.abort();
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
      emitProgress({ phase: 'loading', modelId: spec.id, progress: null, indeterminate: true, message: `Initializing ${spec.name} on CPU…` });
      instance = new _WllamaClass({ default: DEFAULT_WASM_URL }, { logger: LoggerWithoutDebug, suppressNativeLog: true, allowOffline: true, parallelDownloads: 4 });
      initializingInstance = instance;
      instance.setCompat({ wasm: DEFAULT_COMPAT_WASM_URL });
      await instance.loadModel(detachedBlobs, { n_ctx: contextLength, n_batch: 64, n_ubatch: 64, n_gpu_layers: 0, n_threads: computeThreadCount(), n_parallel: 1, n_cache_reuse: 256, warmup: false });
      assertLive();

      initializingInstance = null; activeInstance = instance; instance = null;
      loadMs = Math.round(performance.now() - startTime); state = 'ready'; lastError = null; resetIdle();
      emitProgress({ phase: 'ready', modelId: spec.id, resolvedDevice: 'cpu', progress: 100, loadMs, message: `${spec.name} ready on CPU (${loadMs} ms)` });
      return getStatus();
    } catch (err) {
      const wasAborted = isAbortError(err, signal) || controller.signal.aborted;
      if (!controller.signal.aborted) controller.abort();
      if (instance) { if (initializingInstance === instance) initializingInstance = null; await disposeInstance(instance); }
      if (loadToken === myToken) {
        activeInstance = null; initializingInstance = null;
        if (wasAborted) { state = 'idle'; activeModelId = null; lastError = null; throw createAbortError('Model load aborted.'); }
        state = 'error'; lastError = formatSafeError(err);
      }
      throw new Error(formatSafeError(err));
    } finally {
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

    const controller = new AbortController();
    activeChatControllers.add(controller);
    const onAbort = () => controller.abort();
    signal?.addEventListener('abort', onAbort, { once: true });
    clearIdleTimer(); state = 'generating';
    emitProgress({ phase: 'prompt', modelId: activeModelId, progress: null, indeterminate: true, message: 'Processing prompt on CPU…' });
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
                progress: processed > 0 ? pct : null,
                indeterminate: processed <= 0,
                promptProgress: { processed, total, cache: Number.isFinite(pp.cache) ? Math.round(pp.cache) : 0 },
                message: `Reading prompt on CPU: ${processed} / ${total} tokens (${pct}%)`,
              });
            }
          } else if (!emittedStreaming && !emittedPostPrefill) {
            emittedPostPrefill = true;
            emitProgress({ phase: 'generating', modelId: activeModelId, progress: null, indeterminate: true, message: 'Generating response on CPU…' });
          }
        }
        const raw = typeof chunk?.choices?.[0]?.delta?.content === 'string' ? chunk.choices[0].delta.content : '';
        const visible = raw ? filter.push(raw) : '';
        if (visible) {
          if (!emittedStreaming) {
            emittedStreaming = true;
            emitProgress({ phase: 'streaming', modelId: activeModelId, progress: null, indeterminate: true, message: 'Generating response on CPU…' });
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
        state = 'ready';
        resetIdle();
        const spec = _getModelSpec(activeModelId);
        emitProgress({ phase: 'ready', modelId: activeModelId, resolvedDevice: 'cpu', progress: 100, loadMs, message: `${spec?.name ?? activeModelId} ready on CPU` });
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
