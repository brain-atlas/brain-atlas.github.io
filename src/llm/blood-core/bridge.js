/**
 * Freestanding browser- & Node-compatible loader for the vendored Blood
 * `wasm32-unknown-unknown` core (`browser_llm_core.wasm`).
 *
 * Zero WASI/Node imports; supplies only 3 pure-JS `env.bllm_host_*` builtins
 * (RegExp + WHATWG URL) from `./host-builtins.js`.
 *
 * Adapted from `browser-llm-wasm@a0b2015` (MIT License):
 * - `wasm-bridge/core-contract.ts`
 * - `blood/wasm/bridge.ts`
 * Includes the FU-017 fix trimming trailing incomplete UTF-8 sequences when
 * error messages exceed the 1 MiB cap.
 *
 * Copyright (c) 2026 Steve Hay.
 */

import { bllm_host_parse_url, createHostRegexTable } from './host-builtins.js';

export const DEFAULT_BLOOD_WASM_URL = new URL('./browser_llm_core.wasm', import.meta.url).href;

export class CoreError extends Error {
  constructor(message, code, cause) {
    super(message, cause !== undefined ? { cause } : undefined);
    this.name = 'CoreError';
    this.code = code;
  }
}

export class BloodCoreError extends CoreError {
  constructor(message, trapCode, cause) {
    super(message, trapCode, cause);
    this.name = 'BloodCoreError';
    this.trapCode = trapCode;
  }
}

export function toBytes(input) {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
}

function sanitizeSurrogates(value) {
  if (typeof value === 'string') {
    return typeof value.toWellFormed === 'function' ? value.toWellFormed() : value;
  }
  if (Array.isArray(value)) {
    return value.map(sanitizeSurrogates);
  }
  if (value !== null && typeof value === 'object') {
    const out = Object.create(null);
    for (const [k, v] of Object.entries(value)) {
      if (v === undefined) continue;
      const sk = typeof k.toWellFormed === 'function' ? k.toWellFormed() : k;
      out[sk] = sanitizeSurrogates(v);
    }
    return out;
  }
  return value;
}

/**
 * Canonical JSON serialization matching the Blood/Rust WASM core contract so
 * `undefined` object keys, `undefined` optional fields, and lone UTF-16
 * surrogates behave consistently.
 */
export function encodeJson(payload) {
  const raw = JSON.stringify(payload);
  if (raw === undefined || !raw.includes('\\ud')) return raw;
  return JSON.stringify(sanitizeSurrogates(JSON.parse(raw)));
}

const DEFAULT_OUT_CAP = 64 * 1024;
const ERR_CAP = 4096;
const MAX_ERR_CAP = 1024 * 1024;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8', { ignoreBOM: true });

/**
 * Trims a byte slice length down to a valid UTF-8 code-point boundary so a
 * truncated prefix never ends mid-sequence and produces trailing `U+FFFD`.
 */
function utf8FloorBoundary(bytes, limit) {
  let end = Math.max(0, Math.min(limit, bytes.byteLength));
  if (end === 0 || end >= bytes.byteLength) {
    // Even at `bytes.byteLength`, if the slice itself was truncated from a
    // larger source buffer, walk back over any incomplete trailing sequence.
    if (end === 0) return 0;
    let lead = end - 1;
    let cont = 0;
    while (lead > 0 && (bytes[lead] & 0xc0) === 0x80 && cont < 3) {
      lead -= 1;
      cont += 1;
    }
    const b = bytes[lead];
    let expectedLen = 1;
    if ((b & 0xe0) === 0xc0) expectedLen = 2;
    else if ((b & 0xf0) === 0xe0) expectedLen = 3;
    else if ((b & 0xf8) === 0xf0) expectedLen = 4;
    else if ((b & 0x80) !== 0) return lead;
    return lead + expectedLen <= end ? end : lead;
  }
  while (end > 0 && (bytes[end] & 0xc0) === 0x80) {
    end -= 1;
  }
  return end;
}

export async function loadBloodCore(wasmBytes) {
  const bytes = toBytes(wasmBytes);
  const hostRegex = createHostRegexTable();
  let exports;
  let poisoned = false;
  let instanceEpoch = 0;
  let nextHandleId = 1;
  const liveHandles = new Map();

  function u8() {
    return new Uint8Array(exports.memory.buffer);
  }

  function dv() {
    return new DataView(exports.memory.buffer);
  }

  const envImports = {
    env: {
      bllm_host_regex_compile(patPtr, patLen, errPtr, errLen, errLenOutPtr) {
        const pat = textDecoder.decode(u8().subarray(patPtr >>> 0, (patPtr >>> 0) + (patLen >>> 0)));
        const id = hostRegex.compile(pat);
        if (id <= 0) {
          const errBytes = textEncoder.encode(hostRegex.lastError());
          const copyLen = utf8FloorBoundary(errBytes, errLen >>> 0);
          u8().set(errBytes.subarray(0, copyLen), errPtr >>> 0);
          dv().setBigUint64(errLenOutPtr >>> 0, BigInt(errBytes.byteLength), true);
        } else {
          dv().setBigUint64(errLenOutPtr >>> 0, 0n, true);
        }
        return id;
      },
      bllm_host_regex_test(id, textPtr, textLen) {
        const text = textDecoder.decode(u8().subarray(textPtr >>> 0, (textPtr >>> 0) + (textLen >>> 0)));
        return hostRegex.test(id, text) ? 1 : 0;
      },
      bllm_host_parse_url(rawPtr, rawLen, basePtr, baseLen, outPtr, outLen, neededPtr) {
        const raw = textDecoder.decode(u8().subarray(rawPtr >>> 0, (rawPtr >>> 0) + (rawLen >>> 0)));
        const base =
          (baseLen >>> 0) > 0
            ? textDecoder.decode(u8().subarray(basePtr >>> 0, (basePtr >>> 0) + (baseLen >>> 0)))
            : '';
        const encoded = bllm_host_parse_url(raw, base);
        if (encoded === null) {
          dv().setBigUint64(neededPtr >>> 0, 0n, true);
          return -2;
        }
        const encBytes = textEncoder.encode(encoded);
        dv().setBigUint64(neededPtr >>> 0, BigInt(encBytes.byteLength), true);
        if (encBytes.byteLength > (outLen >>> 0)) {
          return -1;
        }
        u8().set(encBytes, outPtr >>> 0);
        return encBytes.byteLength;
      },
    },
  };

  let { module, instance } = await WebAssembly.instantiate(bytes, envImports);
  exports = instance.exports;
  if (typeof exports.__wasm_call_ctors === 'function') {
    exports.__wasm_call_ctors();
  }

  const outCapByKey = new Map();

  function reinstantiate() {
    instance = new WebAssembly.Instance(module, envImports);
    exports = instance.exports;
    if (typeof exports.__wasm_call_ctors === 'function') {
      exports.__wasm_call_ctors();
    }
    hostRegex.reset();
    outCapByKey.clear();
    liveHandles.clear();
    instanceEpoch += 1;
    poisoned = false;
  }

  function ensureAlive() {
    if (poisoned) {
      reinstantiate();
    }
  }

  function alloc(size, align = 16) {
    const ptr = exports.blood_alloc(size, align) >>> 0;
    if (ptr === 0) {
      throw new BloodCoreError(`blood_alloc(${size}, ${align}) returned NULL`);
    }
    return ptr;
  }

  function free(ptr, size) {
    if (ptr !== 0 && size > 0) {
      exports.blood_free(ptr, size);
    }
  }

  function checkTrap() {
    if (typeof exports.__blood_last_trap_ptr !== 'function') return;
    const trapPtr = exports.__blood_last_trap_ptr() >>> 0;
    if (trapPtr === 0) return;
    const trapCode = dv().getUint32(trapPtr, true);
    if (trapCode !== 0) {
      poisoned = true;
      throw new BloodCoreError(`Blood WASM trap code ${trapCode}`, trapCode);
    }
  }

  function writeBytes(data, align = 1) {
    if (data.byteLength === 0) return { ptr: 0, len: 0 };
    const ptr = alloc(data.byteLength, align);
    u8().set(data, ptr);
    return { ptr, len: data.byteLength };
  }

  function writeF32(data) {
    if (data.length === 0) return { ptr: 0, len: 0, bytes: 0 };
    const bytes = data.length * 4;
    const ptr = alloc(bytes, 4);
    new Uint8Array(exports.memory.buffer, ptr, bytes).set(
      new Uint8Array(data.buffer, data.byteOffset, bytes),
    );
    return { ptr, len: data.length, bytes };
  }

  function callWithOut(key, invoke, initialCap = DEFAULT_OUT_CAP) {
    ensureAlive();
    const startCap = Math.max(16, outCapByKey.get(key) ?? initialCap);
    const neededPtr = alloc(8, 8);
    let errCap = ERR_CAP;
    let errPtr = alloc(errCap, 1);
    let outCap = startCap;
    let outPtr = alloc(outCap, 16);
    let outResized = false;
    let errResized = false;
    try {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        dv().setBigUint64(neededPtr, 0n, true);
        let rc;
        try {
          rc = invoke(outPtr, outCap, neededPtr, errPtr, errCap);
        } catch (err) {
          poisoned = true;
          throw new BloodCoreError(
            err instanceof Error ? err.message : String(err),
            undefined,
            err,
          );
        }
        checkTrap();
        const needed = Number(dv().getBigUint64(neededPtr, true));
        if (rc >= 0) {
          return u8().slice(outPtr, outPtr + rc);
        }
        if (rc === -1) {
          outCapByKey.set(key, Math.max(needed, outCap * 2));
          if (outResized) {
            throw new BloodCoreError(`Output buffer still too small after resize to ${needed} bytes`);
          }
          outResized = true;
          free(outPtr, outCap);
          outCap = Math.max(needed, 16);
          outPtr = alloc(outCap, 16);
          continue;
        }
        if (rc === -2) {
          if (needed > errCap && !errResized) {
            errResized = true;
            const nextErrCap = Math.min(needed, MAX_ERR_CAP);
            if (nextErrCap > errCap) {
              free(errPtr, errCap);
              errCap = nextErrCap;
              errPtr = alloc(errCap, 1);
              continue;
            }
          }
          const copyLen = Math.min(needed, errCap);
          const rawErr = u8().slice(errPtr, errPtr + copyLen);
          // FU-017 fix: trim trailing incomplete UTF-8 multi-byte sequence when truncated.
          const safeLen =
            needed > errCap
              ? utf8FloorBoundary(rawErr, rawErr.byteLength)
              : rawErr.byteLength;
          const msg = textDecoder.decode(rawErr.subarray(0, safeLen));
          throw new BloodCoreError(msg || 'Blood core error');
        }
        throw new BloodCoreError(`Unexpected return code ${rc} from Blood export`);
      }
      throw new BloodCoreError('Unreachable retry state');
    } finally {
      if (!poisoned) {
        free(outPtr, outCap);
        free(errPtr, errCap);
        free(neededPtr, 8);
      }
    }
  }

  function callJson(key, fnName, payload, initialCap = DEFAULT_OUT_CAP) {
    ensureAlive();
    const encoded = textEncoder.encode(encodeJson(payload));
    const inp = writeBytes(encoded, 1);
    try {
      const out = callWithOut(
        key,
        (outPtr, outLen, neededPtr, errPtr, errLen) =>
          exports[fnName](inp.ptr, inp.len, outPtr, outLen, neededPtr, errPtr, errLen),
        initialCap,
      );
      return JSON.parse(textDecoder.decode(out));
    } finally {
      if (!poisoned) free(inp.ptr, inp.len);
    }
  }

  function callText(key, fnName, text, initialCap = DEFAULT_OUT_CAP) {
    ensureAlive();
    const encoded = textEncoder.encode(text);
    const inp = writeBytes(encoded, 1);
    try {
      const out = callWithOut(
        key,
        (outPtr, outLen, neededPtr, errPtr, errLen) =>
          exports[fnName](inp.ptr, inp.len, outPtr, outLen, neededPtr, errPtr, errLen),
        Math.max(initialCap, encoded.byteLength + 64),
      );
      return textDecoder.decode(out);
    } finally {
      if (!poisoned) free(inp.ptr, inp.len);
    }
  }

  return Object.freeze({
    module,
    get exports() {
      ensureAlive();
      return exports;
    },
    abiVersion() {
      ensureAlive();
      return exports.bllm_abi_version() >>> 0;
    },
    catalogJson() {
      const out = callWithOut(
        'catalogJson',
        (outPtr, outLen, neededPtr, errPtr, errLen) =>
          exports.bllm_catalog_json(outPtr, outLen, neededPtr, errPtr, errLen),
        32 * 1024,
      );
      return JSON.parse(textDecoder.decode(out));
    },
    routePlan(payload) {
      return callJson('routePlan', 'bllm_route_plan', payload, 16 * 1024);
    },
    extractJson(raw) {
      return callText('extractJson', 'bllm_extract_json', raw);
    },
    validateSchema(payload) {
      hostRegex.maybeTrim(512);
      return callJson('validateSchema', 'bllm_validate_schema', payload, 16 * 1024);
    },
    parseShardUrl(url) {
      return JSON.parse(callText('parseShardUrl', 'bllm_parse_shard_url', url, 8 * 1024));
    },
    validateWebUrl(payload) {
      return callJson('validateWebUrl', 'bllm_validate_web_url', payload, 8 * 1024);
    },
    assemblePrompt(payload) {
      return callJson('assemblePrompt', 'bllm_assemble_prompt', payload, 64 * 1024);
    },
    validateInlineRefs(payload) {
      return callJson('validateInlineRefs', 'bllm_validate_inline_refs', payload, 32 * 1024);
    },
    thinkingParseChunks(payload) {
      return callJson('thinkingParseChunks', 'bllm_thinking_parse_chunks', payload, 32 * 1024);
    },
    formatDiagnostics(payload) {
      return callJson('formatDiagnostics', 'bllm_format_diagnostics', payload, 32 * 1024);
    },
    kbSearchPack(packBytes, query) {
      ensureAlive();
      const qBytes = textEncoder.encode(encodeJson(query));
      const pBuf = writeBytes(toBytes(packBytes), 1);
      const qBuf = writeBytes(qBytes, 1);
      try {
        const out = callWithOut(
          'kbSearchPack',
          (outPtr, outLen, neededPtr, errPtr, errLen) =>
            exports.bllm_kb_search_pack(
              pBuf.ptr,
              pBuf.len,
              qBuf.ptr,
              qBuf.len,
              outPtr,
              outLen,
              neededPtr,
              errPtr,
              errLen,
            ),
          64 * 1024,
        );
        return JSON.parse(textDecoder.decode(out));
      } finally {
        if (!poisoned) {
          free(qBuf.ptr, qBuf.len);
          free(pBuf.ptr, pBuf.len);
        }
      }
    },
    kbOpenPack(packBytes) {
      ensureAlive();
      const pBuf = writeBytes(toBytes(packBytes), 1);
      const errPtr = alloc(ERR_CAP, 1);
      const neededPtr = alloc(8, 8);
      try {
        dv().setBigUint64(neededPtr, 0n, true);
        let raw;
        try {
          raw = exports.bllm_kb_open_pack(pBuf.ptr, pBuf.len, errPtr, ERR_CAP, neededPtr);
        } catch (err) {
          poisoned = true;
          throw new BloodCoreError(err instanceof Error ? err.message : String(err), undefined, err);
        }
        checkTrap();
        if (raw === 0n) {
          const rawNeeded = Number(dv().getBigUint64(neededPtr, true));
          const errLen = Math.min(rawNeeded, ERR_CAP);
          const rawErr = u8().slice(errPtr, errPtr + errLen);
          const safeLen =
            rawNeeded > ERR_CAP
              ? utf8FloorBoundary(rawErr, rawErr.byteLength)
              : rawErr.byteLength;
          const msg = textDecoder.decode(rawErr.subarray(0, safeLen));
          throw new BloodCoreError(msg || 'Failed to open knowledge pack');
        }
        const id = nextHandleId++;
        liveHandles.set(id, { epoch: instanceEpoch, raw });
        return id;
      } finally {
        if (!poisoned) {
          free(neededPtr, 8);
          free(errPtr, ERR_CAP);
          free(pBuf.ptr, pBuf.len);
        }
      }
    },
    kbSearchHandle(handle, query) {
      ensureAlive();
      const entry = liveHandles.get(handle);
      if (!entry) {
        throw new BloodCoreError(
          handle > 0 && handle < nextHandleId
            ? 'KB handle invalidated or closed; reopen the pack'
            : `Invalid KB handle ${handle}`,
        );
      }
      if (entry.epoch !== instanceEpoch) {
        liveHandles.delete(handle);
        throw new BloodCoreError('KB handle invalidated after WASM trap recovery; reopen the pack');
      }
      const qBytes = textEncoder.encode(encodeJson(query));
      const qBuf = writeBytes(qBytes, 1);
      try {
        const out = callWithOut(
          'kbSearchHandle',
          (outPtr, outLen, neededPtr, errPtr, errLen) =>
            exports.bllm_kb_search_handle(
              entry.raw,
              qBuf.ptr,
              qBuf.len,
              outPtr,
              outLen,
              neededPtr,
              errPtr,
              errLen,
            ),
          64 * 1024,
        );
        return JSON.parse(textDecoder.decode(out));
      } finally {
        if (!poisoned) {
          free(qBuf.ptr, qBuf.len);
        }
      }
    },
    kbClosePack(handle) {
      const entry = liveHandles.get(handle);
      if (!entry) return false;
      liveHandles.delete(handle);
      if (poisoned || entry.epoch !== instanceEpoch) return false;
      try {
        const rc = exports.bllm_kb_close_pack(entry.raw) >>> 0;
        checkTrap();
        return rc !== 0;
      } catch (err) {
        poisoned = true;
        throw new BloodCoreError(err instanceof Error ? err.message : String(err), undefined, err);
      }
    },
    entityGraphQuery(payload) {
      return callJson('entityGraphQuery', 'bllm_entity_graph_query', payload, 32 * 1024);
    },
    encodeWavPcm16(samples, sampleRate) {
      ensureAlive();
      const sBuf = writeF32(samples);
      try {
        return callWithOut(
          'encodeWavPcm16',
          (outPtr, outLen, neededPtr, errPtr, errLen) =>
            exports.bllm_encode_wav_pcm16(
              sBuf.ptr,
              sBuf.len,
              sampleRate >>> 0,
              outPtr,
              outLen,
              neededPtr,
              errPtr,
              errLen,
            ),
          44 + samples.length * 2,
        );
      } finally {
        if (!poisoned) free(sBuf.ptr, sBuf.bytes);
      }
    },
    inspectGgufHeader(inputBytes, fileSize) {
      ensureAlive();
      const view = toBytes(inputBytes);
      const effectiveSize = fileSize !== undefined ? fileSize : view.byteLength;
      const bBuf = writeBytes(view, 1);
      const fs64 = typeof effectiveSize === 'bigint' ? effectiveSize : BigInt(effectiveSize);
      try {
        const out = callWithOut(
          'inspectGgufHeader',
          (outPtr, outLen, neededPtr, errPtr, errLen) =>
            exports.bllm_inspect_gguf_header(
              bBuf.ptr,
              bBuf.len,
              fs64,
              outPtr,
              outLen,
              neededPtr,
              errPtr,
              errLen,
            ),
          32 * 1024,
        );
        return JSON.parse(textDecoder.decode(out));
      } finally {
        if (!poisoned) free(bBuf.ptr, bBuf.len);
      }
    },
    gradeBenchmark(payload) {
      return callJson('gradeBenchmark', 'bllm_grade_benchmark', payload, 4096);
    },
    scultaDispatch(payload) {
      return callJson('scultaDispatch', 'bllm_sculta_dispatch', payload, 32 * 1024);
    },
  });
}

export async function loadBloodCoreFromUrl(
  wasmUrl = DEFAULT_BLOOD_WASM_URL,
  { fetchImpl = globalThis.fetch } = {},
) {
  if (typeof fetchImpl !== 'function') {
    throw new BloodCoreError('Fetch API is unavailable to load Blood WASM core.');
  }
  const response = await fetchImpl(wasmUrl, { credentials: 'same-origin' });
  if (!response || !response.ok) {
    throw new BloodCoreError(
      `Failed to fetch Blood WASM core (HTTP ${response?.status ?? 'unknown'}).`,
    );
  }
  const buffer = await response.arrayBuffer();
  return loadBloodCore(buffer);
}
