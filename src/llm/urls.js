/**
 * GGUF shard URL validation, sanitization, and pinned mirror URL enforcement.
 *
 * Adapted from `browser-llm-wasm@a0b2015` (`packages/sdk/src/gguf/urls.ts`)
 * Licensed under the MIT License.
 * Copyright (c) 2026 browser-llm-wasm contributors.
 */

import { MODELS_ORIGIN } from './catalog.js';

const SHARD_SUFFIX_RE = /-(\d{5})-of-(\d{5})\.gguf$/;
const QUERY_SHARD_AMBIGUOUS_RE = /-\d{5}-of-\d{5}\.gguf(?:$|[^a-zA-Z0-9])/i;
const SCHEME_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;
const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/;
const SAFE_RELATIVE_GGUF_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*\.gguf$/;
const SAFE_MODEL_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const ENCODED_TRAVERSAL_RE = /%(?:2e|2f|5c)/i;
const MULTI_SLASH_OR_BACKSLASH_PREFIX_RE = /^[/\\]{2}/;
const MAX_SHARDS = 65535;

/**
 * Strips userinfo, query parameters, and fragments from a URL before returning it
 * in telemetry or error diagnostics so tokens and signed URLs are never exposed.
 * @param {string} url
 * @returns {string}
 */
export function sanitizeUrlForDisplay(url) {
  if (typeof url !== 'string') return '';
  const withoutFrag = url.split('#', 1)[0] ?? '';
  const withoutQuery = withoutFrag.split('?', 1)[0] ?? '';
  if (withoutQuery.length === 0) return '';

  if (SCHEME_RE.test(withoutQuery)) {
    try {
      const parsed = new URL(withoutQuery);
      parsed.username = '';
      parsed.password = '';
      parsed.search = '';
      parsed.hash = '';
      return parsed.toString();
    } catch {
      return '[invalid-url]';
    }
  }

  if (MULTI_SLASH_OR_BACKSLASH_PREFIX_RE.test(withoutQuery)) {
    try {
      const parsed = new URL(withoutQuery, 'https://relative.invalid/');
      if (parsed.origin !== 'https://relative.invalid') {
        return `//${parsed.host}${parsed.pathname}`;
      }
      return parsed.pathname;
    } catch {
      return '[invalid-url]';
    }
  }

  if (withoutQuery.includes('\\')) {
    return '[invalid-url]';
  }

  try {
    const parsed = new URL(withoutQuery, 'https://relative.invalid/');
    if (parsed.origin !== 'https://relative.invalid' || parsed.username || parsed.password) {
      return parsed.origin !== 'https://relative.invalid'
        ? `//${parsed.host}${parsed.pathname}`
        : parsed.pathname;
    }
    return withoutQuery;
  } catch {
    return '[invalid-url]';
  }
}

/**
 * Validates and parses a GGUF URL with strict parity to `@wllama/wllama`'s
 * `ModelManager.parseModelUrl` and `isValidGgufFile`:
 * - Strips `#fragment` from transport/cache URLs.
 * - Requires lowercase `.gguf` extension (no silent lowercasing).
 * - Rejects embedded credentials, non-http(s) schemes, protocol-relative/backslash authorities,
 *   and shard-like query strings without echoing unsafe inputs.
 * - Expands `-00001-of-0000N.gguf` shard sequences and normalizes `firstShardUrl` to `00001`.
 * @param {string} url
 * @returns {{ isSharded: boolean, shardIndex: number, shardCount: number, firstShardUrl: string, shardUrls: string[] }}
 */
export function parseShardUrl(url) {
  if (typeof url !== 'string' || url.length === 0 || url !== url.trim()) {
    throw new Error('GGUF URL must be a non-empty string without leading or trailing whitespace.');
  }
  if (CONTROL_CHAR_RE.test(url) || /\s/.test(url)) {
    throw new Error('Invalid GGUF URL: contains whitespace or control characters.');
  }
  if (MULTI_SLASH_OR_BACKSLASH_PREFIX_RE.test(url) || url.includes('\\')) {
    throw new Error('Protocol-relative or backslash-delimited GGUF URLs are not allowed.');
  }
  if (SCHEME_RE.test(url)) {
    if (!/^https?:\/\//i.test(url)) {
      throw new Error('Unsupported GGUF URL scheme: only http:// and https:// are allowed.');
    }
    let parsedUrl;
    try {
      parsedUrl = new URL(url);
    } catch {
      throw new Error('Invalid GGUF URL.');
    }
    if (parsedUrl.username || parsedUrl.password) {
      throw new Error('Embedded credentials are not allowed in GGUF URL.');
    }
  } else {
    let resolved;
    try {
      resolved = new URL(url, 'https://relative.invalid/');
    } catch {
      throw new Error('Invalid relative GGUF URL.');
    }
    if (resolved.origin !== 'https://relative.invalid' || resolved.username || resolved.password) {
      throw new Error('Ambiguous authority or embedded credentials are not allowed in GGUF URL.');
    }
  }

  const safe = sanitizeUrlForDisplay(url);
  const hashIdx = url.indexOf('#');
  const withoutHash = hashIdx >= 0 ? url.slice(0, hashIdx) : url;

  const queryIdx = withoutHash.indexOf('?');
  const pathPart = queryIdx >= 0 ? withoutHash.slice(0, queryIdx) : withoutHash;
  const query = queryIdx >= 0 ? withoutHash.slice(queryIdx) : '';

  if (!pathPart.endsWith('.gguf')) {
    throw new Error(`Invalid GGUF URL (path must end with lowercase ".gguf" for Wllama parity): ${safe}`);
  }
  if (query && QUERY_SHARD_AMBIGUOUS_RE.test(query)) {
    throw new Error(`Ambiguous GGUF query string matches shard suffix pattern: ${safe}`);
  }

  const transportUrl = `${pathPart}${query}`;
  const match = pathPart.match(SHARD_SUFFIX_RE);
  if (!match) {
    return {
      isSharded: false,
      shardIndex: 1,
      shardCount: 1,
      firstShardUrl: transportUrl,
      shardUrls: [transportUrl],
    };
  }

  const shardIndex = Number.parseInt(match[1], 10);
  const shardCount = Number.parseInt(match[2], 10);

  if (
    !Number.isInteger(shardCount) ||
    !Number.isInteger(shardIndex) ||
    shardCount < 1 ||
    shardCount > MAX_SHARDS ||
    shardIndex < 1 ||
    shardIndex > shardCount
  ) {
    throw new Error(
      `Invalid GGUF shard bounds in URL (index=${match[1]}, count=${match[2]}): ${safe}`,
    );
  }

  const basePath = pathPart.slice(0, pathPart.length - match[0].length);
  const countStr = String(shardCount).padStart(5, '0');
  const shardUrls = [];
  for (let i = 1; i <= shardCount; i += 1) {
    const idxStr = String(i).padStart(5, '0');
    shardUrls.push(`${basePath}-${idxStr}-of-${countStr}.gguf${query}`);
  }

  return {
    isSharded: true,
    shardIndex,
    shardCount,
    firstShardUrl: shardUrls[0],
    shardUrls,
  };
}

/**
 * Ensures a manifest-supplied GGUF filename is a strict plain ASCII path segment
 * ending in lowercase `.gguf` with no percent-encoding, traversal, separators, or URL delimiters.
 * @param {string} filename
 * @returns {string}
 */
export function validateSafeRelativeGgufFilename(filename) {
  if (
    typeof filename !== 'string' ||
    filename.length === 0 ||
    filename !== filename.trim() ||
    filename.includes('..') ||
    !SAFE_RELATIVE_GGUF_RE.test(filename)
  ) {
    throw new Error(
      'Unsafe GGUF filename rejected: must be a plain ASCII filename ending in lowercase ".gguf" with no paths, encoding, or URL delimiters.',
    );
  }
  return filename;
}

/**
 * Enforces that a remote model/manifest URL belongs strictly to the pinned HTTPS mirror origin,
 * carries no credentials, query string, fragment, or path traversal, and addresses either
 * `/models/<id>/manifest.json` or `/models/<id>/<safe-gguf-filename>`.
 * @param {string} rawUrl
 * @param {string} [allowedOrigin=MODELS_ORIGIN]
 * @returns {string}
 */
export function assertAllowedMirrorUrl(rawUrl, allowedOrigin = MODELS_ORIGIN) {
  if (typeof allowedOrigin !== 'string' || allowedOrigin.length === 0) {
    throw new Error('Allowed mirror origin must be a non-empty https:// origin.');
  }
  let expectedOriginUrl;
  try {
    expectedOriginUrl = new URL(allowedOrigin);
  } catch {
    throw new Error('Invalid allowed mirror origin.');
  }
  if (expectedOriginUrl.protocol !== 'https:' || expectedOriginUrl.origin !== allowedOrigin) {
    throw new Error('Allowed mirror origin must be a normalized https:// origin without path or query.');
  }

  if (typeof rawUrl !== 'string' || rawUrl.length === 0 || rawUrl !== rawUrl.trim()) {
    throw new Error('Mirror URL must be a non-empty string without leading or trailing whitespace.');
  }
  if (CONTROL_CHAR_RE.test(rawUrl) || /\s/.test(rawUrl)) {
    throw new Error('Invalid mirror URL: contains whitespace or control characters.');
  }
  if (rawUrl.includes('\\')) {
    throw new Error('Invalid mirror URL: backslashes are not allowed.');
  }
  if (rawUrl.includes('?') || rawUrl.includes('#')) {
    throw new Error(
      `Mirror URL must not contain query parameters or fragments: ${sanitizeUrlForDisplay(rawUrl)}`,
    );
  }
  if (rawUrl.includes('..') || ENCODED_TRAVERSAL_RE.test(rawUrl)) {
    throw new Error(
      `Mirror URL path traversal or encoded path separators are not allowed: ${sanitizeUrlForDisplay(rawUrl)}`,
    );
  }

  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Invalid mirror URL: must be a strict absolute https:// URL.');
  }

  if (parsed.protocol !== 'https:') {
    throw new Error(`Mirror URL must use https: scheme (${sanitizeUrlForDisplay(rawUrl)}).`);
  }

  // Reject any embedded userinfo, including empty `https://@host/...` or `https:/@host/...`.
  const hasCanonicalScheme = rawUrl.startsWith('https://');
  const afterScheme = hasCanonicalScheme ? rawUrl.slice('https://'.length) : rawUrl.slice('https:'.length);
  const firstSlashIdx = afterScheme.indexOf('/');
  const rawAuthority = firstSlashIdx >= 0 ? afterScheme.slice(0, firstSlashIdx) : afterScheme;
  if (parsed.username || parsed.password || rawAuthority.includes('@')) {
    throw new Error('Embedded credentials are not allowed in mirror URL.');
  }

  if (parsed.search || parsed.hash) {
    throw new Error(
      `Mirror URL must not contain query parameters or fragments: ${sanitizeUrlForDisplay(rawUrl)}`,
    );
  }

  if (parsed.origin !== expectedOriginUrl.origin) {
    throw new Error(
      `Mirror URL origin "${parsed.origin}" is not allowed (expected "${expectedOriginUrl.origin}").`,
    );
  }

  // Require the exact canonical origin + /models/ prefix and strict raw/serialized equality
  // so noncanonical schemes (`https:/@...`), percent-encoded hosts (`%64`), dot-segments,
  // default ports, or uppercase hostnames cannot be normalized away silently.
  const canonicalPrefix = `${expectedOriginUrl.origin}/models/`;
  if (!rawUrl.startsWith(canonicalPrefix) || rawUrl !== parsed.toString()) {
    throw new Error(
      `Mirror URL must be in canonical form starting with "${canonicalPrefix}": ${sanitizeUrlForDisplay(rawUrl)}`,
    );
  }

  // Reject empty path segments (e.g. `//`).
  if (parsed.pathname.includes('//')) {
    throw new Error(
      `Mirror URL path must already be normalized without dot segments or empty segments: ${sanitizeUrlForDisplay(rawUrl)}`,
    );
  }

  const rest = parsed.pathname.slice('/models/'.length);
  const segments = rest.split('/');
  if (segments.length !== 2) {
    throw new Error(
      `Mirror URL path must match "/models/<id>/<file>": ${sanitizeUrlForDisplay(rawUrl)}`,
    );
  }

  const [modelId, filename] = segments;
  if (!modelId || modelId.includes('..') || !SAFE_MODEL_ID_RE.test(modelId)) {
    throw new Error(
      `Invalid model identifier in mirror URL: ${sanitizeUrlForDisplay(rawUrl)}`,
    );
  }

  if (filename === 'manifest.json') {
    return parsed.toString();
  }

  if (filename.endsWith('.gguf')) {
    validateSafeRelativeGgufFilename(filename);
    return parsed.toString();
  }

  throw new Error(
    `Unsupported mirror artifact filename in URL (expected manifest.json or .gguf): ${sanitizeUrlForDisplay(rawUrl)}`,
  );
}

/**
 * Idempotently injects `<link rel="preload" as="fetch" type="application/wasm" crossorigin="anonymous">`
 * into `document.head` so Wllama's `fetch(url, { credentials: "same-origin" })` reuses the preloaded response.
 * Returns `false` in non-DOM environments or when the preload link is already present.
 * Call only after explicit user opt-in.
 *
 * Adapted from `browser-llm-wasm@a0b2015` (`packages/sdk/src/gguf/urls.ts`, MIT License).
 * @param {string} wasmUrl
 * @param {{ document?: Document }} [options]
 * @returns {boolean}
 */
export function preloadWasmAsset(wasmUrl, { document: doc = globalThis.document } = {}) {
  if (!wasmUrl || typeof wasmUrl !== 'string' || !doc || !doc.head) {
    return false;
  }

  const baseUri = doc.baseURI || undefined;
  let targetHref = wasmUrl;
  try {
    targetHref = baseUri ? new URL(wasmUrl, baseUri).href : wasmUrl;
  } catch {
    targetHref = wasmUrl;
  }

  const existing = doc.head.querySelectorAll('link[rel="preload"]');
  for (let i = 0; i < existing.length; i += 1) {
    const link = existing[i];
    if (link.as && link.as !== 'fetch') continue;
    const rawHref = link.getAttribute?.('href');
    if (!rawHref) continue;
    if (rawHref === wasmUrl || link.href === targetHref) {
      return false;
    }
  }

  const link = doc.createElement('link');
  link.rel = 'preload';
  link.href = wasmUrl;
  link.as = 'fetch';
  link.type = 'application/wasm';
  link.crossOrigin = 'anonymous';
  doc.head.appendChild(link);
  return true;
}
