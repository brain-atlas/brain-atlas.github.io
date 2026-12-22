import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import { fetchCachedJson } from '../src/asset-fetch.js';
import { assertTractMetadataMatches, projectTractMetadata } from '../src/tract-metadata.js';

const loadJson = async (path) => JSON.parse(await readFile(new URL(path, import.meta.url), 'utf8'));

test('checked tract metadata is the exact geometry-free projection of the association asset', async () => { // Tests INV-56
  const source = await loadJson('../public/data/tracts.json');
  const checked = await loadJson('../public/data/tracts_metadata.json');

  assert.deepEqual(checked, projectTractMetadata(source));
  assert.equal(JSON.stringify(checked).includes('"L"'), false);
  assert.equal(JSON.stringify(checked).includes('"R"'), false);
});

test('runtime metadata matching rejects source or space drift before geometry binding', async () => { // Tests FAIL-49
  const source = await loadJson('../public/data/tracts.json');
  const checked = await loadJson('../public/data/tracts_metadata.json');

  assert.throws(
    () => assertTractMetadataMatches({ ...source, source: 'different source' }, checked),
    /source differs/,
  );
  assert.throws(
    () => assertTractMetadataMatches({ ...source, space: { ...source.space, units: 'voxels' } }, checked),
    /space differs/,
  );
});

test('fetchCachedJson shares in-flight requests, caches successes, and evicts rejected or non-OK responses', async () => {
  const origFetch = globalThis.fetch;
  try {
    // 1. Concurrent requests for the same URL share a single underlying fetch call
    let concurrentCalls = 0;
    let resolveDeferred;
    const deferred = new Promise((resolve) => { resolveDeferred = resolve; });
    globalThis.fetch = () => {
      concurrentCalls += 1;
      return deferred;
    };

    const reqA = fetchCachedJson('data/test-concurrent-tracts.json');
    const reqB = fetchCachedJson('data/test-concurrent-tracts.json');
    assert.equal(concurrentCalls, 1);

    resolveDeferred({
      ok: true,
      status: 200,
      json: async () => ({ shared: true }),
    });
    const [resA, resB] = await Promise.all([reqA, reqB]);
    assert.deepEqual(resA, { shared: true });
    assert.deepEqual(resB, { shared: true });

    const reqC = await fetchCachedJson('data/test-concurrent-tracts.json');
    assert.deepEqual(reqC, { shared: true });
    assert.equal(concurrentCalls, 1);

    // 2. Rejected fetch is evicted so a subsequent retry succeeds
    let retryCalls = 0;
    globalThis.fetch = async () => {
      retryCalls += 1;
      if (retryCalls === 1) throw new Error('network down');
      return { ok: true, status: 200, json: async () => ({ retried: true }) };
    };

    await assert.rejects(() => fetchCachedJson('data/test-retry-evict.json'), /network down/);
    const recovered = await fetchCachedJson('data/test-retry-evict.json');
    assert.deepEqual(recovered, { retried: true });
    assert.equal(retryCalls, 2);

    // 3. Non-OK HTTP response rejects cleanly without poisoning the cache
    let httpCalls = 0;
    globalThis.fetch = async () => {
      httpCalls += 1;
      if (httpCalls === 1) {
        return { ok: false, status: 503, json: async () => ({ bad: true }) };
      }
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    };

    await assert.rejects(() => fetchCachedJson('data/test-http-non-ok.json'), /503/);
    const afterHttpError = await fetchCachedJson('data/test-http-non-ok.json');
    assert.deepEqual(afterHttpError, { ok: true });
    assert.equal(httpCalls, 2);
  } finally {
    globalThis.fetch = origFetch;
  }
});
