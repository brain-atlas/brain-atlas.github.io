/**
 * OPFS model cache inspection, shard-key tracking, orphan metadata cleanup,
 * and serialized cache clearing with synchronous teardown reservation.
 *
 * Pure JS + Web APIs only: zero static imports of Wllama or runtime.js.
 */

import {
  MODEL_CATALOG,
  MODELS_BASE_URL,
  getFirstShardUrl,
} from './catalog.js';
import { formatSafeRuntimeError } from './model-source.js';
import { sanitizeUrlForDisplay } from './urls.js';

const CACHE_PREFIX_METADATA = '__metadata__';
const CACHE_PREFIX_PARTIAL = '__partial__';

export function resolveCachedModelId(rawUrl) {
  const safeUrl = sanitizeUrlForDisplay(rawUrl);
  for (const spec of MODEL_CATALOG) {
    if (getFirstShardUrl(spec) === safeUrl) {
      return spec.id;
    }
  }
  try {
    const parsed = new URL(safeUrl);
    if (parsed.pathname.startsWith('/models/')) {
      const seg = parsed.pathname.slice('/models/'.length).split('/')[0];
      if (seg) return seg;
    }
    const base = parsed.pathname.split('/').filter(Boolean).pop();
    return base || 'cached-model';
  } catch {
    return 'cached-model';
  }
}

export async function collectKnownShardKeys(
  manager,
  { knownModelShardLists = [], seenMirrorShardUrls = [] } = {},
) {
  const knownUrls = new Set();
  const knownPayloadKeys = new Set();
  const knownMetadataKeys = new Set();
  const modelByShardKey = new Map();
  const cm = manager?.cacheManager;
  const canHash = typeof cm?.getNameFromURL === 'function';

  async function registerUrl(url, owner) {
    knownUrls.add(url);
    if (!canHash) return;
    const key = await cm.getNameFromURL(url);
    if (typeof key === 'string' && key.length > 0) {
      knownPayloadKeys.add(key);
      knownMetadataKeys.add(`${CACHE_PREFIX_METADATA}${CACHE_PREFIX_PARTIAL}${key}`);
      knownMetadataKeys.add(`${CACHE_PREFIX_METADATA}${key}`);
      if (owner) {
        owner.shardKeys.add(key);
        owner.urlByKey.set(key, url);
        modelByShardKey.set(key, owner);
      }
    }
  }

  for (const { modelId, shardUrls } of knownModelShardLists) {
    const owner = {
      modelId,
      expectedShardCount: shardUrls.length,
      shardKeys: new Set(),
      urlByKey: new Map(),
    };
    for (const url of shardUrls) {
      await registerUrl(url, owner);
    }
  }

  for (const url of seenMirrorShardUrls) {
    if (!knownUrls.has(url)) {
      await registerUrl(url, null);
    }
  }

  return { knownUrls, knownPayloadKeys, knownMetadataKeys, modelByShardKey };
}

export async function cleanupKnownRawKeys(manager, knownRawKeys) {
  const sb = manager?.cacheManager?.sb;
  if (typeof sb?.delete !== 'function' || knownRawKeys.size === 0) {
    return;
  }
  if (typeof sb.list === 'function') {
    const rawEntries = await sb.list();
    for (const entry of Array.isArray(rawEntries) ? rawEntries : []) {
      if (entry && typeof entry.key === 'string' && knownRawKeys.has(entry.key)) {
        await sb.delete(entry.key);
      }
    }
    return;
  }
  for (const rawKey of knownRawKeys) {
    await sb.delete(rawKey);
  }
}

export function createModelCacheController({
  ModelManagerClass,
  logger,
  beginTeardown,
  formatSafeRuntimeError: formatErr = formatSafeRuntimeError,
}) {
  let pendingDownloadPromise = null;
  const inFlightCacheOps = new Set();
  const seenMirrorShardUrls = new Set();
  const seenMirrorModelsById = new Map();
  let clearQueueTail = Promise.resolve();

  function recordMirrorShards(modelId, shardUrls) {
    for (const url of shardUrls) {
      seenMirrorShardUrls.add(url);
    }
    seenMirrorModelsById.set(modelId, [...shardUrls]);
  }

  function trackCacheOp(promise) {
    let tracked;
    tracked = Promise.resolve(promise).finally(() => {
      inFlightCacheOps.delete(tracked);
    });
    tracked.catch(() => {});
    inFlightCacheOps.add(tracked);
    return promise;
  }

  function registerPendingDownload(downloadPromise) {
    const trackedDownload = downloadPromise.finally(() => {
      if (pendingDownloadPromise === trackedDownload) {
        pendingDownloadPromise = null;
      }
    });
    trackedDownload.catch(() => {});
    pendingDownloadPromise = trackedDownload;
    return trackedDownload;
  }

  function evictCachedModel(model) {
    return trackCacheOp(Promise.resolve().then(() => model.remove()));
  }

  async function drainNonClearCacheOps() {
    while (pendingDownloadPromise || inFlightCacheOps.size > 0) {
      const snapshot = [];
      if (pendingDownloadPromise) snapshot.push(pendingDownloadPromise);
      for (const p of inFlightCacheOps) snapshot.push(p);
      if (snapshot.length === 0) break;
      await Promise.allSettled(snapshot);
    }
  }

  async function drainPendingCacheOps() {
    while (true) {
      const tail = clearQueueTail;
      await tail;
      const snapshot = [];
      if (pendingDownloadPromise) snapshot.push(pendingDownloadPromise);
      for (const p of inFlightCacheOps) snapshot.push(p);
      if (snapshot.length === 0 && clearQueueTail === tail) break;
      if (snapshot.length > 0) {
        await Promise.allSettled(snapshot);
      }
    }
  }

  function collectKnownModelShardLists() {
    const lists = [];
    const seenIds = new Set();
    for (const spec of MODEL_CATALOG) {
      seenIds.add(spec.id);
      lists.push({
        modelId: spec.id,
        shardUrls: spec.manifest.shards.map(
          (shard) => `${MODELS_BASE_URL}/${spec.id}/${shard.file}`,
        ),
      });
    }
    for (const [modelId, shardUrls] of seenMirrorModelsById.entries()) {
      if (!seenIds.has(modelId)) {
        seenIds.add(modelId);
        lists.push({ modelId, shardUrls });
      }
    }
    return lists;
  }

  async function getCacheSummary() {
    let quotaBytes = null;
    let usageBytes = null;
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.storage?.estimate === 'function') {
        const estimate = await navigator.storage.estimate();
        if (typeof estimate?.quota === 'number') quotaBytes = estimate.quota;
        if (typeof estimate?.usage === 'number') usageBytes = estimate.usage;
      }
    } catch {
      // Storage estimate unavailable; keep nulls.
    }

    try {
      const manager = new ModelManagerClass({
        logger,
        allowOffline: true,
      });

      let cachedModels = await manager.getModels({ includeInvalid: true });
      let cacheEntries = null;
      if (manager.cacheManager && typeof manager.cacheManager.list === 'function') {
        cacheEntries = await manager.cacheManager.list();
      }

      let models;
      if (manager.cacheManager && typeof manager.cacheManager.getNameFromURL === 'function') {
        const { knownPayloadKeys, modelByShardKey } = await collectKnownShardKeys(manager, {
          knownModelShardLists: collectKnownModelShardLists(),
          seenMirrorShardUrls,
        });
        if (Array.isArray(cacheEntries)) {
          cacheEntries = cacheEntries.filter(
            (entry) => entry && typeof entry.name === 'string' && knownPayloadKeys.has(entry.name),
          );
        }
        const ownedEntryByName = new Map();
        if (Array.isArray(cacheEntries)) {
          for (const entry of cacheEntries) {
            if (entry && typeof entry.name === 'string') {
              ownedEntryByName.set(entry.name, entry);
            }
          }
        }
        const ownedByModelId = new Map();
        for (const model of Array.isArray(cachedModels) ? cachedModels : []) {
          const rawFiles = Array.isArray(model?.files) ? model.files : [];
          for (const f of rawFiles) {
            const key = typeof f?.name === 'string' ? f.name : '';
            if (!key || !knownPayloadKeys.has(key)) continue;
            const entry = ownedEntryByName.get(key);
            if (!entry) continue;
            const keyOwner = modelByShardKey.get(key);
            if (!keyOwner) continue;
            let bucket = ownedByModelId.get(keyOwner.modelId);
            if (!bucket) {
              bucket = { owner: keyOwner, entryByKey: new Map() };
              ownedByModelId.set(keyOwner.modelId, bucket);
            }
            bucket.entryByKey.set(key, entry);
          }
        }
        models = [];
        for (const { owner, entryByKey } of ownedByModelId.values()) {
          const ownedEntries = Array.from(entryByKey.values());
          if (ownedEntries.length === 0) continue;
          const modelBytes = ownedEntries.reduce(
            (sum, entry) =>
              sum + (typeof entry.size === 'number' && entry.size >= 0 ? entry.size : 0),
            0,
          );
          const valid =
            ownedEntries.length === owner.expectedShardCount &&
            modelBytes >= 16 &&
            ownedEntries.every((entry) => {
              const expectedUrl = owner.urlByKey.get(entry.name);
              return Boolean(
                entry.metadata &&
                  entry.metadata.originalURL === expectedUrl &&
                  entry.metadata.originalSize === entry.size,
              );
            });
          models.push({
            modelId: owner.modelId,
            totalBytes: modelBytes,
            shardCount: ownedEntries.length,
            valid,
          });
        }
      } else {
        const entrySizeByName = new Map();
        if (Array.isArray(cacheEntries)) {
          for (const entry of cacheEntries) {
            if (
              entry &&
              typeof entry.name === 'string' &&
              typeof entry.size === 'number' &&
              entry.size >= 0
            ) {
              entrySizeByName.set(entry.name, entry.size);
            }
          }
        }

        models = (Array.isArray(cachedModels) ? cachedModels : []).map((model) => {
          const shardFiles = Array.isArray(model.files) ? model.files : [];
          let modelBytes = 0;
          if (shardFiles.length > 0) {
            for (const f of shardFiles) {
              const actualSize =
                typeof f?.name === 'string' && entrySizeByName.has(f.name)
                  ? entrySizeByName.get(f.name)
                  : typeof f?.size === 'number' && f.size >= 0
                    ? f.size
                    : 0;
              modelBytes += actualSize;
            }
          } else if (typeof model.size === 'number' && model.size >= 0) {
            modelBytes = model.size;
          }
          return {
            modelId: resolveCachedModelId(model.url),
            totalBytes: modelBytes,
            shardCount: shardFiles.length,
            valid: typeof model.validate === 'function' ? model.validate() === 'valid' : false,
          };
        });
      }

      const fileCount = Array.isArray(cacheEntries)
        ? cacheEntries.length
        : models.reduce((sum, m) => sum + m.shardCount, 0);
      const totalBytes = Array.isArray(cacheEntries)
        ? cacheEntries.reduce(
            (sum, entry) =>
              sum + (typeof entry?.size === 'number' && entry.size >= 0 ? entry.size : 0),
            0,
          )
        : models.reduce((sum, m) => sum + m.totalBytes, 0);

      return {
        available: true,
        modelCount: models.length,
        fileCount,
        totalBytes,
        models,
        quotaBytes,
        usageBytes,
      };
    } catch (err) {
      return {
        available: false,
        error: formatErr(err),
        modelCount: 0,
        fileCount: 0,
        totalBytes: 0,
        models: [],
        quotaBytes,
        usageBytes,
      };
    }
  }

  async function clearCache() {
    const priorClear = clearQueueTail;
    let releaseClear;
    const clearBarrier = new Promise((resolve) => {
      releaseClear = resolve;
    });
    clearQueueTail = clearBarrier;

    // Reserve teardown synchronously at clear invocation BEFORE any await,
    // so loads submitted after this clearCache() call are never cancelled or unloaded.
    const teardownPromise = beginTeardown();

    let summary;
    try {
      await teardownPromise;
      await priorClear;
      await drainNonClearCacheOps();
      const manager = new ModelManagerClass({
        logger,
        allowOffline: true,
      });
      const cm = manager?.cacheManager;
      if (cm && typeof cm.getNameFromURL === 'function') {
        const { knownPayloadKeys, knownMetadataKeys } = await collectKnownShardKeys(manager, {
          knownModelShardLists: collectKnownModelShardLists(),
          seenMirrorShardUrls,
        });
        if (typeof cm.deleteMany === 'function') {
          await cm.deleteMany((entry) =>
            Boolean(entry && typeof entry.name === 'string' && knownPayloadKeys.has(entry.name)),
          );
        }
        const knownRawKeys = new Set([...knownPayloadKeys, ...knownMetadataKeys]);
        await cleanupKnownRawKeys(manager, knownRawKeys);
      } else if (typeof manager.clear === 'function') {
        await manager.clear();
      } else if (cm && typeof cm.clear === 'function') {
        await cm.clear();
      }
      summary = await getCacheSummary();
    } catch (err) {
      throw new Error(`Failed to clear model cache: ${formatErr(err)}`);
    } finally {
      releaseClear();
    }
    return summary;
  }

  return Object.freeze({
    recordMirrorShards,
    trackCacheOp,
    registerPendingDownload,
    evictCachedModel,
    drainNonClearCacheOps,
    drainPendingCacheOps,
    getCacheSummary,
    clearCache,
  });
}
