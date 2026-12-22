/**
 * Client-side GGUF magic header and SHA-256 integrity verifier.
 *
 * Works in both browsers and Node 22+ via `globalThis.crypto.subtle` or an
 * injectable `digestFn`. Fails closed on every malformed input or mismatch.
 */

// Same-realm plain-object assumption: manifest inputs come from same-realm JSON.parse or catalog literals.
import { isPlainObject } from '../shared/utils.js';
import { parseShardUrl, validateSafeRelativeGgufFilename } from './urls.js';

export const GGUF_MAGIC_HEX = '47475546';

const SHA256_HEX_RE = /^[0-9a-f]{64}$/i;
const MAX_SHARDS = 65535;
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8', { fatal: true });

function bytesToHex(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function isBlobLike(value) {
  return (
    value !== null &&
    typeof value === 'object' &&
    typeof value.size === 'number' &&
    typeof value.arrayBuffer === 'function'
  );
}

async function toUint8Array(input) {
  if (input instanceof Uint8Array) {
    return input;
  }
  if (ArrayBuffer.isView(input)) {
    return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  }
  if (input instanceof ArrayBuffer) {
    return new Uint8Array(input);
  }
  if (isBlobLike(input)) {
    const buf = await input.arrayBuffer();
    return new Uint8Array(buf);
  }
  if (typeof input === 'string') {
    return textEncoder.encode(input);
  }
  throw new TypeError('Expected Blob, Uint8Array, ArrayBuffer, ArrayBufferView, or string.');
}

async function readLeadingBytes(input, count) {
  if (input instanceof Uint8Array) {
    return input.subarray(0, Math.min(count, input.byteLength));
  }
  if (ArrayBuffer.isView(input)) {
    const view = new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
    return view.subarray(0, Math.min(count, view.byteLength));
  }
  if (input instanceof ArrayBuffer) {
    return new Uint8Array(input, 0, Math.min(count, input.byteLength));
  }
  if (isBlobLike(input)) {
    const slice = typeof input.slice === 'function' ? input.slice(0, count) : input;
    const buf = await slice.arrayBuffer();
    return new Uint8Array(buf, 0, Math.min(count, buf.byteLength));
  }
  return null;
}

function getInputByteLength(input) {
  if (input instanceof Uint8Array || ArrayBuffer.isView(input)) {
    return input.byteLength;
  }
  if (input instanceof ArrayBuffer) {
    return input.byteLength;
  }
  if (isBlobLike(input)) {
    return Number.isSafeInteger(input.size) && input.size >= 0 ? input.size : null;
  }
  return null;
}

/**
 * Verifies that the first 4 bytes equal ASCII `GGUF` (`0x47 0x47 0x55 0x46`).
 * Reads only the leading 4 bytes when given a `Blob`. Fails closed on any error.
 * @param {Blob | Uint8Array | ArrayBuffer | ArrayBufferView} blobOrBytes
 * @returns {Promise<{ ok: boolean, magicHex: string, reason?: string }>}
 */
export async function verifyGgufMagic(blobOrBytes) {
  try {
    const head = await readLeadingBytes(blobOrBytes, 4);
    if (!head) {
      return {
        ok: false,
        magicHex: '',
        reason: 'Unsupported input type; expected Blob, Uint8Array, or ArrayBuffer.',
      };
    }
    const magicHex = bytesToHex(head);
    if (head.byteLength < 4) {
      return {
        ok: false,
        magicHex,
        reason: `Input is too short (${head.byteLength} bytes); expected at least 4 bytes for GGUF header.`,
      };
    }
    if (
      head[0] === 0x47 &&
      head[1] === 0x47 &&
      head[2] === 0x55 &&
      head[3] === 0x46
    ) {
      return { ok: true, magicHex: GGUF_MAGIC_HEX };
    }
    return {
      ok: false,
      magicHex,
      reason: `Invalid GGUF magic header: expected ${GGUF_MAGIC_HEX}, got ${magicHex}.`,
    };
  } catch (err) {
    return {
      ok: false,
      magicHex: '',
      reason: `Failed to read GGUF header: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

/**
 * Computes lowercase 64-character hex SHA-256 digest of a Blob, typed array, ArrayBuffer, or string.
 * @param {Blob | Uint8Array | ArrayBuffer | ArrayBufferView | string} blobOrBytes
 * @param {{ digestFn?: (bytes: Uint8Array) => Promise<string | ArrayBuffer | Uint8Array> | string | ArrayBuffer | Uint8Array }} [options]
 * @returns {Promise<string>}
 */
export async function sha256Hex(blobOrBytes, { digestFn } = {}) {
  const bytes = await toUint8Array(blobOrBytes);
  if (typeof digestFn === 'function') {
    const result = await digestFn(bytes);
    if (typeof result === 'string') {
      if (!SHA256_HEX_RE.test(result)) {
        throw new Error('Custom digestFn returned an invalid SHA-256 hex string.');
      }
      return result.toLowerCase();
    }
    if (result instanceof ArrayBuffer) {
      const hex = bytesToHex(new Uint8Array(result));
      if (hex.length !== 64) {
        throw new Error('Custom digestFn returned a buffer of unexpected byte length.');
      }
      return hex;
    }
    if (ArrayBuffer.isView(result)) {
      const hex = bytesToHex(new Uint8Array(result.buffer, result.byteOffset, result.byteLength));
      if (hex.length !== 64) {
        throw new Error('Custom digestFn returned a view of unexpected byte length.');
      }
      return hex;
    }
    throw new Error('Custom digestFn returned an unsupported digest type.');
  }

  const subtle = globalThis.crypto?.subtle;
  if (!subtle || typeof subtle.digest !== 'function') {
    throw new Error('Web Crypto subtle.digest is unavailable for SHA-256 verification.');
  }
  const digestInput =
    bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
      ? bytes
      : bytes.slice();
  const digestBuffer = await subtle.digest('SHA-256', digestInput);
  return bytesToHex(new Uint8Array(digestBuffer));
}

function validateManifestObject(manifest) {
  if (!isPlainObject(manifest)) {
    return 'Manifest JSON root must be a plain object.';
  }
  if (manifest.schemaVersion !== 1) {
    return `Unsupported manifest schemaVersion: ${String(manifest.schemaVersion)} (expected 1).`;
  }
  if (
    !Number.isSafeInteger(manifest.shardCount) ||
    manifest.shardCount < 1 ||
    manifest.shardCount > MAX_SHARDS
  ) {
    return `Invalid manifest shardCount: ${String(manifest.shardCount)}.`;
  }
  if (!Array.isArray(manifest.shards) || manifest.shards.length !== manifest.shardCount) {
    return `Manifest shards length (${Array.isArray(manifest.shards) ? manifest.shards.length : 'non-array'}) does not match shardCount (${manifest.shardCount}).`;
  }
  if (typeof manifest.firstShard !== 'string') {
    return 'Manifest is missing a string "firstShard" field.';
  }
  let parsedFirstShard;
  try {
    validateSafeRelativeGgufFilename(manifest.firstShard);
    parsedFirstShard = parseShardUrl(manifest.firstShard);
  } catch (err) {
    return `Invalid manifest firstShard: ${err instanceof Error ? err.message : String(err)}`;
  }
  if (parsedFirstShard.shardCount !== manifest.shardCount) {
    return `Manifest shardCount (${manifest.shardCount}) does not match firstShard pattern (${parsedFirstShard.shardCount}).`;
  }
  if (parsedFirstShard.shardIndex !== 1) {
    return `Manifest firstShard must reference shard 1 (got shard ${parsedFirstShard.shardIndex}).`;
  }
  if (!Number.isSafeInteger(manifest.totalBytes) || manifest.totalBytes < 4) {
    return `Invalid manifest totalBytes: ${String(manifest.totalBytes)}.`;
  }

  let sumBytes = 0;
  for (let i = 0; i < manifest.shards.length; i += 1) {
    const shard = manifest.shards[i];
    if (!isPlainObject(shard)) {
      return `Manifest shard entry at index ${i} must be an object.`;
    }
    if (shard.index !== undefined && shard.index !== i + 1) {
      return `Manifest shard entry at index ${i} has mismatched index ${String(shard.index)} (expected ${i + 1}).`;
    }
    if (typeof shard.file !== 'string') {
      return `Manifest shard ${i + 1} is missing a string "file" field.`;
    }
    try {
      validateSafeRelativeGgufFilename(shard.file);
    } catch (err) {
      return `Manifest shard ${i + 1} has unsafe filename: ${err instanceof Error ? err.message : String(err)}`;
    }
    if (i === 0 && shard.file !== manifest.firstShard) {
      return `Manifest shard 1 file "${shard.file}" does not match firstShard "${manifest.firstShard}".`;
    }
    if (parsedFirstShard.shardUrls[i] !== shard.file) {
      return `Manifest shard ${i + 1} file "${shard.file}" does not match expected sequence "${parsedFirstShard.shardUrls[i]}".`;
    }
    if (!Number.isSafeInteger(shard.bytes) || shard.bytes < 4) {
      return `Manifest shard ${i + 1} has invalid byte length: ${String(shard.bytes)} (minimum 4 bytes required for GGUF header).`;
    }
    if (typeof shard.sha256 !== 'string' || !SHA256_HEX_RE.test(shard.sha256)) {
      return `Manifest shard ${i + 1} has invalid SHA-256 digest.`;
    }
    sumBytes += shard.bytes;
    if (!Number.isSafeInteger(sumBytes)) {
      return 'Manifest shard byte sum overflowed safe integer range.';
    }
  }

  if (sumBytes !== manifest.totalBytes) {
    return `Manifest shard byte sum (${sumBytes}) does not equal totalBytes (${manifest.totalBytes}).`;
  }

  return null;
}

/**
 * Verifies raw manifest bytes or text against an expected SHA-256 hex digest,
 * parses JSON, and strictly validates schema v1 shard structure and totals.
 * Fails closed and never throws silently.
 * @param {string | Uint8Array | ArrayBuffer | ArrayBufferView | Blob} rawBytesOrString
 * @param {string} expectedSha256
 * @param {{ digestFn?: Function }} [options]
 * @returns {Promise<{ ok: boolean, manifest?: object, error?: string }>}
 */
export async function verifyManifestJson(rawBytesOrString, expectedSha256, { digestFn } = {}) {
  try {
    if (typeof expectedSha256 !== 'string' || !SHA256_HEX_RE.test(expectedSha256)) {
      return { ok: false, error: 'Expected manifest SHA-256 must be a 64-character hex string.' };
    }
    if (rawBytesOrString === null || rawBytesOrString === undefined) {
      return { ok: false, error: 'Manifest payload is empty.' };
    }

    const bytes = await toUint8Array(rawBytesOrString);
    if (bytes.byteLength === 0) {
      return { ok: false, error: 'Manifest payload is empty.' };
    }

    const actualSha256 = await sha256Hex(bytes, { digestFn });
    const expectedLower = expectedSha256.toLowerCase();
    if (actualSha256 !== expectedLower) {
      return {
        ok: false,
        error: `Manifest SHA-256 mismatch: expected ${expectedLower}, got ${actualSha256}.`,
      };
    }

    let text;
    try {
      text = textDecoder.decode(bytes);
    } catch {
      return { ok: false, error: 'Manifest payload is not valid UTF-8.' };
    }

    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      return { ok: false, error: 'Manifest payload is not valid JSON.' };
    }

    const schemaError = validateManifestObject(parsed);
    if (schemaError) {
      return { ok: false, error: schemaError };
    }

    return { ok: true, manifest: parsed };
  } catch (err) {
    return {
      ok: false,
      error: `Manifest verification failed: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

/**
 * Verifies downloaded or cached shard blobs against a validated manifest:
 * - exact shard count match
 * - per-shard byte length match (minimum 4 bytes)
 * - `GGUF` magic header check on every shard
 * - per-shard SHA-256 digest match
 * - cooperative AbortSignal checks between shards and digests
 * Fails closed on any mismatch or malformed input.
 * @param {Array<Blob | Uint8Array | ArrayBuffer | ArrayBufferView>} blobs
 * @param {object} manifest
 * @param {{ digestFn?: Function, onProgress?: Function, signal?: AbortSignal }} [options]
 * @returns {Promise<{ ok: boolean, aborted?: boolean, totalBytes: number, checkedShards: number, error?: string, failedShardIndex?: number }>}
 */
export async function verifyModelShardsAgainstManifest(
  blobs,
  manifest,
  { digestFn, onProgress, signal } = {},
) {
  let verifiedBytes = 0;
  let checkedShards = 0;

  const abortedResult = () => ({
    ok: false,
    aborted: true,
    totalBytes: verifiedBytes,
    checkedShards,
    error: 'Shard integrity verification aborted.',
  });

  try {
    if (signal?.aborted) {
      return abortedResult();
    }

    const manifestError = validateManifestObject(manifest);
    if (manifestError) {
      return {
        ok: false,
        totalBytes: 0,
        checkedShards: 0,
        error: `Invalid manifest: ${manifestError}`,
      };
    }

    if (!Array.isArray(blobs)) {
      return {
        ok: false,
        totalBytes: 0,
        checkedShards: 0,
        error: 'Shards input must be an array of Blob or byte buffers.',
      };
    }

    if (blobs.length !== manifest.shards.length) {
      return {
        ok: false,
        totalBytes: 0,
        checkedShards: 0,
        error: `Shard count mismatch: expected ${manifest.shards.length}, got ${blobs.length}.`,
      };
    }

    for (let i = 0; i < blobs.length; i += 1) {
      if (signal?.aborted) {
        return abortedResult();
      }

      const shardBlob = blobs[i];
      const expected = manifest.shards[i];
      const actualSize = getInputByteLength(shardBlob);

      if (actualSize === null) {
        return {
          ok: false,
          totalBytes: verifiedBytes,
          checkedShards,
          failedShardIndex: i,
          error: `Shard ${i + 1} is not a valid Blob or byte buffer.`,
        };
      }

      if (actualSize !== expected.bytes) {
        return {
          ok: false,
          totalBytes: verifiedBytes,
          checkedShards,
          failedShardIndex: i,
          error: `Shard ${i + 1} byte length mismatch: expected ${expected.bytes}, got ${actualSize}.`,
        };
      }

      const magic = await verifyGgufMagic(shardBlob);
      if (signal?.aborted) {
        return abortedResult();
      }
      if (!magic.ok) {
        return {
          ok: false,
          totalBytes: verifiedBytes,
          checkedShards,
          failedShardIndex: i,
          error: `Shard ${i + 1} failed GGUF magic check: ${magic.reason}`,
        };
      }

      if (signal?.aborted) {
        return abortedResult();
      }
      const actualHash = await sha256Hex(shardBlob, { digestFn });
      if (signal?.aborted) {
        return abortedResult();
      }
      const expectedHash = expected.sha256.toLowerCase();
      if (actualHash !== expectedHash) {
        return {
          ok: false,
          totalBytes: verifiedBytes,
          checkedShards,
          failedShardIndex: i,
          error: `Shard ${i + 1} SHA-256 mismatch: expected ${expectedHash}, got ${actualHash}.`,
        };
      }

      checkedShards += 1;
      verifiedBytes += actualSize;
      if (typeof onProgress === 'function' && !signal?.aborted) {
        onProgress({
          shardIndex: i,
          checkedShards,
          shardCount: blobs.length,
          verifiedBytes,
          totalBytes: manifest.totalBytes,
        });
      }
    }

    if (signal?.aborted) {
      return abortedResult();
    }

    if (verifiedBytes !== manifest.totalBytes) {
      return {
        ok: false,
        totalBytes: verifiedBytes,
        checkedShards,
        error: `Verified total bytes (${verifiedBytes}) does not match manifest totalBytes (${manifest.totalBytes}).`,
      };
    }

    return {
      ok: true,
      totalBytes: verifiedBytes,
      checkedShards,
    };
  } catch (err) {
    if (signal?.aborted) {
      return abortedResult();
    }
    return {
      ok: false,
      totalBytes: verifiedBytes,
      checkedShards,
      error: `Shard integrity verification failed: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}
