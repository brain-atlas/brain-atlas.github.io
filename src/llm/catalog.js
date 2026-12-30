/**
 * Single pinned Apache-2.0 local browser-LLM catalog and strict mirror URL guard.
 *
 * Pure data + validation module — zero Three.js, DOM, or Wllama imports.
 * Every digest is pinned to the verified read-only S3/CloudFront mirror
 * (`agent-brain-atlas-models`, `d1cnhgeb5miioy.cloudfront.net`).
 */

import { deepFreeze } from '../shared/utils.js';

export const MODELS_ORIGIN = 'https://d1cnhgeb5miioy.cloudfront.net';
export const MODELS_BASE_URL = `${MODELS_ORIGIN}/models`;
export const DEFAULT_MODEL_ID = 'qwen3-1.7b';
export const RETIRED_MODEL_SHARD_URLS = Object.freeze(Array.from({ length: 11 }, (_, i) => `${MODELS_BASE_URL}/lfm2.5-1.2b/LFM2.5-1.2B-Instruct-Q4_K_M-${String(i + 1).padStart(5, '0')}-of-00011.gguf`));

const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/;
const ENCODED_TRAVERSAL_RE = /%(?:2e|2f|5c)/i;
const SAFE_MODEL_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const SAFE_GGUF_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*\.gguf$/;

const QWEN3_SPEC = {
  id: 'qwen3-1.7b',
  name: 'Qwen3 1.7B (Q4_K_M)',
  paramsLabel: '1.7B',
  license: 'Apache-2.0',
  licenseLabel: 'Apache License 2.0',
  licenseNote: 'Permissive open license (Copyright 2024 Alibaba Cloud).',
  licenseUrl: `${MODELS_BASE_URL}/qwen3-1.7b/LICENSE`,
  changesUrl: `${MODELS_BASE_URL}/qwen3-1.7b/CHANGES.txt`,
  manifestUrl: `${MODELS_BASE_URL}/qwen3-1.7b/manifest.json`,
  manifestSha256: '57ab97232dbc671791adca36584ebc832544f39f051f0d31eb704eb8f339889f',
  sourceSha256: 'b139949c5bd74937ad8ed8c8cf3d9ffb1e99c866c823204dc42c0d91fa181897',
  downloadMB: 1056,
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
      { index: 1, file: 'Qwen3-1.7B-Q4_K_M-00001-of-00016.gguf', bytes: 5942112, sha256: '142412ea751280e47beae6771c0e59faa56dc49111a97610a2194012bcc2c164' },
      { index: 2, file: 'Qwen3-1.7B-Q4_K_M-00002-of-00016.gguf', bytes: 255252672, sha256: '6d70baa82062934be9966cd16d886179229b2a981055d69052b61be3fc04d919' },
      { index: 3, file: 'Qwen3-1.7B-Q4_K_M-00003-of-00016.gguf', bytes: 65417248, sha256: '9a3dd9c159fe0c05d5ecaa493a1087e24e8a57277da6c6a7513d6a67539be741' },
      { index: 4, file: 'Qwen3-1.7B-Q4_K_M-00004-of-00016.gguf', bytes: 66343008, sha256: '24352a744aea14a0d9178fa024855014aa103de4c68ed132b3b780d0ea26e900' },
      { index: 5, file: 'Qwen3-1.7B-Q4_K_M-00005-of-00016.gguf', bytes: 60444032, sha256: 'a4a79ddde4369d1f47a899ace544cfdc91ff68bc45652ba9250c3c24a153b202' },
      { index: 6, file: 'Qwen3-1.7B-Q4_K_M-00006-of-00016.gguf', bytes: 57200000, sha256: '6c80fbb2ffa7ebe996be026f432718d5b682bb5a8150ba51e46c1016c40dfd49' },
      { index: 7, file: 'Qwen3-1.7B-Q4_K_M-00007-of-00016.gguf', bytes: 66981312, sha256: 'ea40f8f6ca973e6c26b5dbec45ea230c3528741a237ab576f70c88761e26357e' },
      { index: 8, file: 'Qwen3-1.7B-Q4_K_M-00008-of-00016.gguf', bytes: 60444064, sha256: 'a5347e5b81dce37bc826178851ae70f80463f34cb44e5816c6297f95797a82b3' },
      { index: 9, file: 'Qwen3-1.7B-Q4_K_M-00009-of-00016.gguf', bytes: 60444064, sha256: 'e7ff64204cfee2822d10b06e1a3ee759789a3370913c933976af6af3a4cc193a' },
      { index: 10, file: 'Qwen3-1.7B-Q4_K_M-00010-of-00016.gguf', bytes: 63745536, sha256: 'fa5c40b89ee25a88c78e5b6a8c50aea074fc1586570162f46ebe52bf086241f1' },
      { index: 11, file: 'Qwen3-1.7B-Q4_K_M-00011-of-00016.gguf', bytes: 60444064, sha256: 'c1b03d91f841cd1536517fa31bf80fa03b2cd56f33beb1b202c09e601bee6358' },
      { index: 12, file: 'Qwen3-1.7B-Q4_K_M-00012-of-00016.gguf', bytes: 60444064, sha256: '55fc7c8f08418b2980eae9e04c5f78625cb93c50a5c688ed775c52d102641243' },
      { index: 13, file: 'Qwen3-1.7B-Q4_K_M-00013-of-00016.gguf', bytes: 64925824, sha256: 'b5c9c6dcb959e67eab1b33c257e538064b9e7a87a5521828a2a13bed3c38f72a' },
      { index: 14, file: 'Qwen3-1.7B-Q4_K_M-00014-of-00016.gguf', bytes: 66588128, sha256: '5985b946222751dc12b7c9ddc7df53c7a3c70989870011f9c8962473ccde8468' },
      { index: 15, file: 'Qwen3-1.7B-Q4_K_M-00015-of-00016.gguf', bytes: 66588672, sha256: '2264fad1cf34eac48143467387ad69b295b2df5fecaaf8ab788da437264e1c38' },
      { index: 16, file: 'Qwen3-1.7B-Q4_K_M-00016-of-00016.gguf', bytes: 26206624, sha256: '4522227e1a3aac3006cce2ceabad62776b779cbb38d2f63b0675a112d926a00a' },
    ],
  },
};

export const MODEL_CATALOG = deepFreeze([QWEN3_SPEC]);

export function getModelSpec(id = DEFAULT_MODEL_ID) {
  return id === DEFAULT_MODEL_ID ? MODEL_CATALOG[0] : null;
}

export function getFirstShardUrl(spec = MODEL_CATALOG[0]) {
  if (!spec || typeof spec.id !== 'string' || typeof spec.manifest?.firstShard !== 'string') {
    throw new TypeError('getFirstShardUrl requires a valid model spec.');
  }
  return `${MODELS_BASE_URL}/${spec.id}/${spec.manifest.firstShard}`;
}

export function validateSafeGgufFilename(filename) {
  if (
    typeof filename !== 'string'
    || filename !== filename.trim()
    || filename.includes('..')
    || !SAFE_GGUF_NAME_RE.test(filename)
  ) {
    throw new Error('Unsafe GGUF filename rejected.');
  }
  return filename;
}

/**
 * Enforces that a remote URL belongs strictly to the pinned HTTPS mirror origin,
 * carries no credentials, query, fragment, traversal, or non-canonical syntax,
 * and matches `/models/<id>/(manifest.json|<safe>.gguf)`.
 */
export function assertAllowedMirrorUrl(rawUrl, allowedOrigin = MODELS_ORIGIN) {
  let expectedOriginUrl;
  try {
    expectedOriginUrl = new URL(allowedOrigin);
  } catch {
    throw new Error('Invalid allowed mirror origin.');
  }
  if (expectedOriginUrl.protocol !== 'https:' || expectedOriginUrl.origin !== allowedOrigin) {
    throw new Error('Allowed mirror origin must be a normalized https:// origin.');
  }
  if (
    typeof rawUrl !== 'string'
    || !rawUrl
    || rawUrl !== rawUrl.trim()
    || CONTROL_CHAR_RE.test(rawUrl)
    || /\s/.test(rawUrl)
    || rawUrl.includes('\\')
    || rawUrl.includes('?')
    || rawUrl.includes('#')
    || rawUrl.includes('..')
    || ENCODED_TRAVERSAL_RE.test(rawUrl)
  ) {
    throw new Error('Invalid or unsafe mirror URL rejected.');
  }
  const parsed = new URL(rawUrl);
  const authority = rawUrl.startsWith('https://')
    ? rawUrl.slice('https://'.length).split('/', 1)[0]
    : '';
  const canonicalPrefix = `${expectedOriginUrl.origin}/models/`;
  if (
    parsed.protocol !== 'https:'
    || parsed.username
    || parsed.password
    || authority.includes('@')
    || parsed.origin !== expectedOriginUrl.origin
    || !rawUrl.startsWith(canonicalPrefix)
    || rawUrl !== parsed.toString()
    || parsed.pathname.includes('//')
  ) {
    throw new Error('Mirror URL must match the pinned HTTPS origin in canonical form.');
  }
  const segments = parsed.pathname.slice('/models/'.length).split('/');
  if (segments.length !== 2 || !SAFE_MODEL_ID_RE.test(segments[0]) || segments[0].includes('..')) {
    throw new Error('Mirror URL path must match /models/<id>/<file>.');
  }
  if (segments[1] === 'manifest.json') return parsed.toString();
  validateSafeGgufFilename(segments[1]);
  return parsed.toString();
}

export function formatCacheBytes(bytes) {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  if (bytes >= 1024 ** 3) return `${(bytes / (1024 ** 3)).toFixed(2)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / (1024 ** 2)).toFixed(bytes >= 10 * 1024 ** 2 ? 0 : 1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${Math.round(bytes)} B`;
}

async function urlToOpfsCacheKey(url, cryptoSubtle) {
  const digest = await cryptoSubtle.digest('SHA-1', new TextEncoder().encode(url));
  const hash = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  // Matches `@wllama/wllama@4.1.0` `urlToFileName(url, '')`.
  return `${hash}_${url.split('/').pop()}`;
}

/**
 * Read-only OPFS inspection for pinned current and retired model shard payloads
 * using Wllama 4.1.0's exact SHA-1 cache key format, without importing Wllama.
 */
export async function inspectModelCache({
  storage = globalThis.navigator?.storage,
  cryptoSubtle = globalThis.crypto?.subtle,
} = {}) {
  if (typeof storage?.getDirectory !== 'function' || typeof cryptoSubtle?.digest !== 'function') {
    return { supported: false, bytes: 0, shardCount: 0, hasCache: false, complete: false };
  }
  try {
    const spec = MODEL_CATALOG[0];
    const currentEntries = await Promise.all(spec.manifest.shards.map(async (s) => [
      await urlToOpfsCacheKey(`${MODELS_BASE_URL}/${spec.id}/${s.file}`, cryptoSubtle),
      s.bytes,
    ]));
    const currentExpectedBytesByKey = new Map(currentEntries);
    const retiredKeys = new Set(await Promise.all(RETIRED_MODEL_SHARD_URLS.map((url) => urlToOpfsCacheKey(url, cryptoSubtle))));
    const root = await storage.getDirectory();
    let cacheDir;
    try {
      cacheDir = await root.getDirectoryHandle('cache', { create: false });
    } catch (err) {
      if (err?.name === 'NotFoundError') return { supported: true, bytes: 0, shardCount: 0, hasCache: false, complete: false };
      throw err;
    }
    let bytes = 0;
    let shardCount = 0;
    let exactCurrentShards = 0;
    for await (const [name, handle] of cacheDir.entries()) {
      const expectedBytes = currentExpectedBytesByKey.get(name);
      const isCurrent = expectedBytes !== undefined;
      if (handle?.kind !== 'file' || (!isCurrent && !retiredKeys.has(name))) continue;
      const file = await handle.getFile();
      if (typeof file?.size === 'number' && Number.isFinite(file.size) && file.size > 0) {
        bytes += file.size;
        shardCount += 1;
        if (isCurrent && file.size === expectedBytes) {
          exactCurrentShards += 1;
        }
      }
    }
    const complete = exactCurrentShards === spec.manifest.shardCount;
    return { supported: true, bytes, shardCount, hasCache: bytes > 0, complete };
  } catch {
    return { supported: false, bytes: 0, shardCount: 0, hasCache: false, complete: false };
  }
}
