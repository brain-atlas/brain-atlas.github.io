/**
 * Model source validation, bounded manifest fetching, shard detachment,
 * integrity verification, and safe runtime error formatting.
 *
 * Pure JS + Web APIs only: zero static imports of Wllama or runtime.js.
 */

import { createAbortError, isAbortError } from './abort.js';
import {
  MODELS_BASE_URL,
  MODELS_ORIGIN,
  getFirstShardUrl,
} from './catalog.js';
import {
  verifyGgufMagic,
  verifyManifestJson,
  verifyModelShardsAgainstManifest,
} from './integrity.js';
import {
  assertAllowedMirrorUrl,
  parseShardUrl,
  sanitizeUrlForDisplay,
} from './urls.js';

export const MAX_MANIFEST_BYTES = 65_536;

const URL_IN_TEXT_RE = /https?:\/\/[^\s"'<>)]+/gi;
const LOCAL_SPLIT_SHARD_RE = /^(.+)-(\d{5})-of-(\d{5})\.gguf$/;

export function sanitizeErrorText(text) {
  return String(text).replace(URL_IN_TEXT_RE, (match) => sanitizeUrlForDisplay(match));
}

export function formatSafeRuntimeError(err) {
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
  if (
    lower.includes('wrong range') ||
    lower.includes('partial response') ||
    lower.includes('changed on the server')
  ) {
    return 'HTTP range or ETag mismatch';
  }
  if (lower.includes('incomplete download') || lower.includes('incomplete part')) {
    return 'incomplete download';
  }
  if (lower.includes('quotaexceeded') || lower.includes('no space available')) {
    return 'OPFS storage quota exceeded';
  }
  if (lower.includes('no supported storage backend')) {
    return 'storage backend error';
  }
  if (lower.includes('model file not found')) {
    return 'cached model file missing';
  }
  if (lower.includes('cannot allocate webassembly.memory') || lower.includes('out of memory')) {
    return 'WASM memory allocation error';
  }
  if (lower.includes('fetch wasm')) {
    return 'failed to fetch wasm runtime';
  }
  if (lower.includes('webgpu') && !lower.includes('switch execution mode')) {
    return 'WebGPU initialization error';
  }
  if (lower.includes('not a gguf') || lower.includes('unsupported gguf')) {
    return 'invalid GGUF file';
  }
  if (err && typeof err === 'object' && err.name === 'CompileError') {
    return 'WebAssembly compatibility error in this browser';
  }
  return sanitizeErrorText(raw);
}

export function snapshotAndDetachLocalBlobs(blobs) {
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

export async function readBoundedResponseBytes(response, maxBytes, signal) {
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

export function validateMirrorSpec({ modelId, getModelSpec, parseModelUrl, bloodCore = null }) {
  const spec = getModelSpec(modelId);
  if (!spec) {
    throw new Error(`Unknown model ID "${String(modelId)}".`);
  }
  const verifiedManifestUrl = assertAllowedMirrorUrl(spec.manifestUrl, MODELS_ORIGIN);
  const firstShardUrl = assertAllowedMirrorUrl(getFirstShardUrl(spec), MODELS_ORIGIN);
  const parsedShards = parseShardUrl(firstShardUrl);
  const modelUrlShards = parseModelUrl(firstShardUrl);
  const bloodShards =
    bloodCore && typeof bloodCore.parseShardUrl === 'function'
      ? bloodCore.parseShardUrl(firstShardUrl)
      : null;
  const expectedShardUrls = spec.manifest.shards.map((shard) =>
    assertAllowedMirrorUrl(`${MODELS_BASE_URL}/${spec.id}/${shard.file}`, MODELS_ORIGIN),
  );
  if (
    parsedShards.shardUrls.length !== expectedShardUrls.length ||
    modelUrlShards.length !== expectedShardUrls.length ||
    (bloodShards && bloodShards.shardUrls.length !== expectedShardUrls.length) ||
    expectedShardUrls.some(
      (url, i) =>
        parsedShards.shardUrls[i] !== url ||
        modelUrlShards[i] !== url ||
        (bloodShards && bloodShards.shardUrls[i] !== url),
    )
  ) {
    throw new Error(`Shard URL expansion parity check failed for "${spec.id}".`);
  }
  return {
    spec,
    verifiedManifestUrl,
    firstShardUrl,
    expectedShardUrls,
  };
}

const GGUF_HEADER_PROBE_BYTES = 65_536;
const GGUF_HEADER_RETRY_BYTES = 1_048_576;

async function inspectFirstLocalGgufHeader(blob, bloodCore, assertNotCancelled) {
  if (!bloodCore || typeof bloodCore.inspectGgufHeader !== 'function') {
    return null;
  }
  for (const limit of [GGUF_HEADER_PROBE_BYTES, GGUF_HEADER_RETRY_BYTES]) {
    assertNotCancelled('Local GGUF load was aborted.');
    const sliceLen = Math.min(blob.size, limit);
    const bytes = new Uint8Array(await blob.slice(0, sliceLen).arrayBuffer());
    assertNotCancelled('Local GGUF load was aborted.');
    try {
      const info = bloodCore.inspectGgufHeader(bytes, blob.size);
      if (info && typeof info === 'object') {
        return {
          arch: info.arch,
          version: info.version,
          splitCount: info.splitCount,
          tensorCount: info.tensorCount,
        };
      }
      return null;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg === 'NeedMoreData') {
        if (sliceLen >= blob.size || limit === GGUF_HEADER_RETRY_BYTES) {
          return null;
        }
        continue;
      }
      throw new Error(`Local GGUF header inspection failed: ${formatSafeRuntimeError(err)}`);
    }
  }
  return null;
}

export async function prepareLocalModelBlobs({
  localBlobs,
  resolvedModelId,
  executionMode,
  assertNotCancelled,
  emitLoadProgress,
  bloodCore = null,
  getBloodCore = null,
}) {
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
  const activeCore =
    bloodCore ?? (typeof getBloodCore === 'function' ? await getBloodCore() : null);
  assertNotCancelled('Local GGUF load was aborted.');
  const ggufInfo = await inspectFirstLocalGgufHeader(localBlobs[0], activeCore, assertNotCancelled);
  emitLoadProgress({
    phase: 'loading',
    modelId: resolvedModelId,
    executionMode,
    requestedExecutionMode: executionMode,
    progress: 50,
    ...(ggufInfo ? { ggufInfo } : {}),
    message: ggufInfo?.arch
      ? `Loading local GGUF weights (${ggufInfo.arch}, v${ggufInfo.version})…`
      : 'Loading local GGUF weights…',
  });
  return localBlobs;
}

export async function prepareMirrorModelBlobs({
  spec,
  verifiedManifestUrl,
  firstShardUrl,
  executionMode,
  fetchImpl,
  loadController,
  isCancelled,
  assertNotCancelled,
  emitLoadProgress,
  ModelManagerClass,
  logger,
  trackCacheOp,
  registerPendingDownload,
  evictCachedModel,
  onInternalFailureAbort,
  formatSafeRuntimeError: formatErr = formatSafeRuntimeError,
  bloodCore = null,
  getBloodCore = null,
  parallelDownloads = 6,
  downloadConnections = 2,
}) {
  if (typeof fetchImpl !== 'function') {
    throw new Error('Fetch API is unavailable for mirror manifest verification.');
  }

  const activeCore =
    bloodCore ?? (typeof getBloodCore === 'function' ? await getBloodCore() : null);
  assertNotCancelled();
  if (activeCore && typeof activeCore.parseShardUrl === 'function') {
    const bloodShards = activeCore.parseShardUrl(firstShardUrl);
    const expectedShardUrls = spec.manifest.shards.map(
      (shard) => `${MODELS_BASE_URL}/${spec.id}/${shard.file}`,
    );
    if (
      !bloodShards ||
      !Array.isArray(bloodShards.shardUrls) ||
      bloodShards.shardUrls.length !== expectedShardUrls.length ||
      expectedShardUrls.some((url, i) => bloodShards.shardUrls[i] !== url)
    ) {
      throw new Error(`Blood WASM shard URL parity check failed for "${spec.id}".`);
    }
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

  const manager = new ModelManagerClass({
    logger,
    parallelDownloads,
    allowOffline: true,
  });

  if (manager.cacheManager && typeof manager.cacheManager.download === 'function') {
    const originalCacheDownload = manager.cacheManager.download.bind(manager.cacheManager);
    manager.cacheManager.download = function trackedCacheDownload(...args) {
      const p = Promise.resolve().then(() => originalCacheDownload(...args));
      p.catch(() => {
        onInternalFailureAbort();
      });
      return trackCacheOp(p);
    };
  }

  const downloadPromise = Promise.resolve().then(() =>
    manager.getModelOrDownload(
      { url: firstShardUrl },
      {
        signal: loadController.signal,
        connections: downloadConnections,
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

  registerPendingDownload(downloadPromise);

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
      evictionNote = ` (failed to evict corrupt cache: ${formatErr(removeErr)})`;
    }
    throw new Error(
      `Failed to open cached shards for "${spec.id}": ${formatErr(openErr)}${evictionNote}`,
    );
  }
  assertNotCancelled();

  if (!Array.isArray(rawBlobs)) {
    assertNotCancelled('Model load was aborted.');
    let evictionNote = '';
    try {
      await evictCachedModel(cachedOrDownloadedModel);
    } catch (removeErr) {
      evictionNote = ` (failed to evict corrupt cache: ${formatErr(removeErr)})`;
    }
    throw new Error(
      `Cached model open() did not return a shard array for "${spec.id}"${evictionNote}.`,
    );
  }

  // Strip the OPFS WeakMap (`filePaths`) association by slicing every shard in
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
      evictionNote = ` (failed to evict corrupt cache: ${formatErr(removeErr)})`;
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

  return detachedBlobs;
}
