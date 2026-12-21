import assert from 'node:assert/strict';
import test from 'node:test';

import {
  DEFAULT_MODEL_ID,
  MODEL_CATALOG,
  getFirstShardUrl,
  getModelSpec,
} from '../src/llm/catalog.js';
import {
  GGUF_MAGIC_HEX,
  sha256Hex,
  verifyGgufMagic,
  verifyManifestJson,
  verifyModelShardsAgainstManifest,
} from '../src/llm/integrity.js';
import {
  DEFAULT_IDLE_UNLOAD_MS,
  createBrowserLlmRuntime,
  isWebGpuAvailable,
} from '../src/llm/runtime.js';

function makeGgufBytes(payload = []) {
  return new Uint8Array([0x47, 0x47, 0x55, 0x46, ...payload]);
}

async function makeFixtureManifest() {
  const shard1 = makeGgufBytes([1, 2, 3, 4]);
  const shard2 = makeGgufBytes([5, 6, 7, 8, 9]);
  const h1 = await sha256Hex(shard1);
  const h2 = await sha256Hex(shard2);
  const manifest = {
    schemaVersion: 1,
    sourceFile: 'Demo-Q4_K_M.gguf',
    arch: 'qwen3',
    ggufVersion: 3,
    totalTensors: 2,
    totalBytes: shard1.byteLength + shard2.byteLength,
    shardCount: 2,
    firstShard: 'Demo-Q4_K_M-00001-of-00002.gguf',
    shards: [
      { index: 1, file: 'Demo-Q4_K_M-00001-of-00002.gguf', bytes: shard1.byteLength, sha256: h1 },
      { index: 2, file: 'Demo-Q4_K_M-00002-of-00002.gguf', bytes: shard2.byteLength, sha256: h2 },
    ],
  };
  return { shard1, shard2, manifest, raw: JSON.stringify(manifest) };
}

test('verifyGgufMagic accepts GGUF header and rejects short or non-GGUF inputs', async () => {
  const okBytes = await verifyGgufMagic(makeGgufBytes([0x03, 0, 0, 0]));
  assert.equal(okBytes.ok, true);
  assert.equal(okBytes.magicHex, GGUF_MAGIC_HEX);

  const okBlob = await verifyGgufMagic(new Blob([makeGgufBytes([1])]));
  assert.equal(okBlob.ok, true);

  const badMagic = await verifyGgufMagic(new Uint8Array([0x50, 0x4b, 0x03, 0x04]));
  assert.equal(badMagic.ok, false);
  assert.match(badMagic.reason, /Invalid GGUF magic header/);

  const tooShort = await verifyGgufMagic(new Uint8Array([0x47, 0x47]));
  assert.equal(tooShort.ok, false);
  assert.match(tooShort.reason, /too short/i);

  const wrongType = await verifyGgufMagic('GGUF');
  assert.equal(wrongType.ok, false);
});

test('sha256Hex matches known NIST vector and supports custom digestFn', async () => {
  const digest = await sha256Hex('abc');
  assert.equal(digest, 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');

  const custom = await sha256Hex(new Uint8Array([1]), {
    digestFn: () => 'A'.repeat(64),
  });
  assert.equal(custom, 'a'.repeat(64));

  await assert.rejects(
    () => sha256Hex(new Uint8Array([1]), { digestFn: () => 'not-a-hash' }),
    /invalid SHA-256/,
  );
});

test('verifyManifestJson validates hash, schema, totals, and shard filenames fail-closed', async () => {
  const { manifest, raw } = await makeFixtureManifest();
  const expectedHash = await sha256Hex(raw);

  const ok = await verifyManifestJson(raw, expectedHash.toUpperCase());
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.manifest, manifest);

  const badHash = await verifyManifestJson(raw, '0'.repeat(64));
  assert.equal(badHash.ok, false);
  assert.match(badHash.error, /SHA-256 mismatch/);

  const badTotal = JSON.stringify({ ...manifest, totalBytes: 999 });
  const badTotalRes = await verifyManifestJson(badTotal, await sha256Hex(badTotal));
  assert.equal(badTotalRes.ok, false);
  assert.match(badTotalRes.error, /totalBytes/);

  const badName = JSON.stringify({
    ...manifest,
    firstShard: '../Demo-Q4_K_M-00001-of-00002.gguf',
  });
  const badNameRes = await verifyManifestJson(badName, await sha256Hex(badName));
  assert.equal(badNameRes.ok, false);
  assert.match(badNameRes.error, /firstShard/);

  const badSequence = JSON.stringify({
    ...manifest,
    shards: [
      manifest.shards[0],
      { ...manifest.shards[1], file: 'Other-Q4_K_M-00002-of-00002.gguf' },
    ],
  });
  const badSeqRes = await verifyManifestJson(badSequence, await sha256Hex(badSequence));
  assert.equal(badSeqRes.ok, false);
  assert.match(badSeqRes.error, /expected sequence/);

  const tinyShardManifest = JSON.stringify({
    ...manifest,
    totalBytes: manifest.shards[0].bytes + 3,
    shards: [
      manifest.shards[0],
      { ...manifest.shards[1], bytes: 3, sha256: await sha256Hex(new Uint8Array([1, 2, 3])) },
    ],
  });
  const tinyShardRes = await verifyManifestJson(tinyShardManifest, await sha256Hex(tinyShardManifest));
  assert.equal(tinyShardRes.ok, false);
  assert.match(tinyShardRes.error, /minimum 4 bytes/i);
});

test('verifyModelShardsAgainstManifest enforces count, size, GGUF magic, and per-shard SHA-256', async () => {
  const { shard1, shard2, manifest } = await makeFixtureManifest();
  const progressEvents = [];

  const ok = await verifyModelShardsAgainstManifest(
    [new Blob([shard1]), new Blob([shard2])],
    manifest,
    { onProgress: (evt) => progressEvents.push(evt) },
  );
  assert.equal(ok.ok, true);
  assert.equal(ok.checkedShards, 2);
  assert.equal(ok.totalBytes, shard1.byteLength + shard2.byteLength);
  assert.equal(progressEvents.length, 2);

  const wrongCount = await verifyModelShardsAgainstManifest([shard1], manifest);
  assert.equal(wrongCount.ok, false);
  assert.match(wrongCount.error, /count mismatch/i);

  const wrongSize = await verifyModelShardsAgainstManifest([shard1, new Uint8Array([1])], manifest);
  assert.equal(wrongSize.ok, false);
  assert.equal(wrongSize.failedShardIndex, 1);
  assert.match(wrongSize.error, /byte length mismatch/i);

  const corruptedShard2 = new Uint8Array(shard2);
  corruptedShard2[4] ^= 0xff;
  const wrongHash = await verifyModelShardsAgainstManifest([shard1, corruptedShard2], manifest);
  assert.equal(wrongHash.ok, false);
  assert.equal(wrongHash.failedShardIndex, 1);
  assert.match(wrongHash.error, /SHA-256 mismatch/i);

  const badMagicBytes = new Uint8Array([0, 0, 0, 0, 1, 2, 3, 4]);
  const badMagicManifest = {
    ...manifest,
    shards: [
      { ...manifest.shards[0], sha256: await sha256Hex(badMagicBytes) },
      manifest.shards[1],
    ],
  };
  const badMagicRes = await verifyModelShardsAgainstManifest([badMagicBytes, shard2], badMagicManifest);
  assert.equal(badMagicRes.ok, false);
  assert.equal(badMagicRes.failedShardIndex, 0);
  assert.match(badMagicRes.error, /GGUF magic/);

  const badShard2Bytes = new Uint8Array([0x46, 0x41, 0x49, 0x4c, 5, 6, 7, 8, 9]);
  const badShard2Manifest = {
    ...manifest,
    shards: [
      manifest.shards[0],
      { ...manifest.shards[1], bytes: badShard2Bytes.byteLength, sha256: await sha256Hex(badShard2Bytes) },
    ],
  };
  const badShard2Res = await verifyModelShardsAgainstManifest([shard1, badShard2Bytes], badShard2Manifest);
  assert.equal(badShard2Res.ok, false);
  assert.equal(badShard2Res.failedShardIndex, 1);
  assert.match(badShard2Res.error, /Shard 2 failed GGUF magic check/);

  const preAborted = new AbortController();
  preAborted.abort();
  const preAbortedRes = await verifyModelShardsAgainstManifest([shard1, shard2], manifest, {
    signal: preAborted.signal,
  });
  assert.equal(preAbortedRes.ok, false);
  assert.equal(preAbortedRes.aborted, true);
  assert.equal(preAbortedRes.checkedShards, 0);

  const midAbort = new AbortController();
  let digestCalls = 0;
  const midAbortRes = await verifyModelShardsAgainstManifest([shard1, shard2], manifest, {
    signal: midAbort.signal,
    digestFn: async (bytes) => {
      digestCalls += 1;
      const hex = await sha256Hex(bytes);
      if (digestCalls === 1) midAbort.abort();
      return hex;
    },
  });
  assert.equal(midAbortRes.ok, false);
  assert.equal(midAbortRes.aborted, true);
  assert.equal(midAbortRes.checkedShards, 0);
  assert.equal(digestCalls, 1);
});

test('catalog specs are deeply frozen and runtime enforces mutual exclusion and clean idle state', async () => {
  assert.equal(DEFAULT_MODEL_ID, 'qwen3-1.7b');
  assert.equal(Object.isFrozen(MODEL_CATALOG), true);
  assert.equal(MODEL_CATALOG.length, 2);

  const qwen = getModelSpec('qwen3-1.7b');
  const lfm = getModelSpec('lfm2.5-1.2b');
  assert.ok(qwen && Object.isFrozen(qwen) && Object.isFrozen(qwen.manifest));
  assert.ok(lfm && Object.isFrozen(lfm) && Object.isFrozen(lfm.manifest));
  assert.match(lfm.licenseNote, /across the Legal Entity as defined in §1; see LICENSE/);
  assert.equal(lfm.licenseNote.includes('≥50% control'), false);
  assert.equal(getModelSpec('unknown'), null);
  assert.match(getFirstShardUrl(qwen), /Qwen3-1\.7B-Q4_K_M-00001-of-00016\.gguf$/);
  assert.match(getFirstShardUrl(lfm), /LFM2\.5-1\.2B-Instruct-Q4_K_M-00001-of-00011\.gguf$/);

  assert.equal(DEFAULT_IDLE_UNLOAD_MS, 300_000);
  assert.equal(typeof isWebGpuAvailable(), 'boolean');

  const runtime = createBrowserLlmRuntime();
  assert.equal(Object.isFrozen(runtime), true);
  assert.equal(runtime.getStatus().state, 'idle');

  await assert.rejects(
    () =>
      runtime.load({
        modelId: 'qwen3-1.7b',
        localModelBlobs: [new Blob([makeGgufBytes([1, 2, 3, 4])])],
      }),
    /Cannot combine localModelBlobs with modelId/,
  );

  await runtime.unloadForContextLoss();
  assert.equal(runtime.getStatus().state, 'idle');
});
