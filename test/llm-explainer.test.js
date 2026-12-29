import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { createLessonCatalog } from '../src/lesson/catalog.js';
import { createAtlasExploreSnapshot } from '../src/ui/explore-session.js';
import {
  AI_DISCLOSURE_LABEL,
  buildDeterministicSummary,
  buildGroundedExplainMessages,
  describeAtlasScene,
  streamGroundedExplanation,
} from '../src/llm/explainer.js';

const ROOT_DIR = fileURLToPath(new URL('..', import.meta.url));
const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(ROOT_DIR, rel), 'utf8'));
const catalog = createLessonCatalog(
  readJson('public/data/entities.json'),
  readJson('public/data/fidelity.json'),
  readJson('public/data/fibre_filter_presets.json'),
  readJson('public/data/julich_regions.json'),
);

test('describeAtlasScene emits cutaway %, rounded camera coordinates, effective hemispheres, and fidelity.json caveats', () => {
  const base = createAtlasExploreSnapshot(catalog);
  const snap = {
    ...base,
    camera: { ...base.camera, position: [70.04, 80.19, 90], target: [0, 0, 0] },
    cutaway: { position: 29 },
    hemispheres: { global: { L: true, R: false }, entities: {} },
  };
  const text = describeAtlasScene(snap, catalog);
  assert.match(text, /cutaway: 29%/);
  assert.match(text, /camera: \[70, 80\.2, 90\] -> \[0, 0, 0\]/);
  assert.match(text, /L=on R=off/);
  assert.match(text, /fidelity:/);
});

test('buildGroundedExplainMessages includes honesty rules and active lesson context', () => {
  const snap = createAtlasExploreSnapshot(catalog);
  const msgs = buildGroundedExplainMessages({
    snapshot: snap,
    catalog,
    question: 'What is schematic?',
    lessonContext: { title: 'Retina to V1', sceneTitle: 'Crossing at chiasm' },
  });
  assert.equal(msgs.length, 2);
  assert.match(msgs[0].content, /50\/50/);
  assert.match(msgs[0].content, /zero net travel/i);
  assert.match(msgs[1].content, /Retina to V1/);
});

test('streamGroundedExplanation strips residual think tags and falls back to deterministic summary when empty', async () => {
  const snap = createAtlasExploreSnapshot(catalog);
  const llm = {
    async *chat() {
      yield { delta: '<think>plan</think>Visible ', done: false };
      yield { delta: 'structures look clear.', done: true };
    },
  };
  const res = await streamGroundedExplanation(llm, { snapshot: snap, catalog });
  assert.equal(res.disclosure, AI_DISCLOSURE_LABEL);
  assert.equal(res.usedFallback, false);
  assert.equal(res.text, 'Visible structures look clear.');

  const emptyRes = await streamGroundedExplanation(null, { snapshot: snap, catalog });
  assert.equal(emptyRes.usedFallback, true);
  assert.ok(emptyRes.text.includes('cutaway:'));
  assert.ok(buildDeterministicSummary({ snapshot: snap, catalog }).includes('mirrored'));
});

test('describeAtlasScene emits all material fidelity limitations untruncated, and chat errors fall back while AbortError propagates', async () => {
  const snap = createAtlasExploreSnapshot(catalog);
  const fidelityJson = readJson('public/data/fidelity.json');
  for (const rec of fidelityJson.records) {
    const out = describeAtlasScene(snap, catalog, { fidelityIds: [rec.id] });
    for (const lim of (rec.limitations || []).filter((l) => l?.material && typeof l.summary === 'string')) {
      assert.ok(out.includes(lim.summary.trim()), `missing full caveat for ${rec.id}`);
    }
  }

  const failingLlm = { async *chat() { throw new Error('inference boom'); } };
  const fb = await streamGroundedExplanation(failingLlm, { snapshot: snap, catalog, draftProse: true, unsupportedTopic: true });
  assert.equal(fb.usedFallback, true);
  assert.ok(fb.text.startsWith('Honesty note:'));
  assert.match(fb.text, /not in the Brain Atlas catalog/i);

  const abortingLlm = { async *chat() { throw Object.assign(new Error('Aborted'), { name: 'AbortError' }); } };
  await assert.rejects(() => streamGroundedExplanation(abortingLlm, { snapshot: snap, catalog }), { name: 'AbortError' });

  // Targeted mode:all rule is reported (never filter:none), hidden V1 excluded from draftProse, and all 10 fidelity IDs emitted
  const ruledSnap = {
    ...snap,
    visibility: { entities: ['layer.cortex', 'region.v1'] },
    hemispheres: { global: { L: false, R: true }, entities: { 'region.v1': { L: true, R: false } } },
    fibreFilter: { preset: null, mode: 'all', setA: [], setB: [], display: 'isolate', contextOpacity: 0.14, combine: 'and', rules: [{ target: 'tract.ilf', mode: 'touches-any', setA: ['region.v1'], setB: [] }] },
  };
  const allFids = fidelityJson.records.map((r) => r.id);
  const desc = describeAtlasScene(ruledSnap, catalog, { fidelityIds: allFids });
  assert.match(desc, /filter: rules\(and: tract\.ilf\)/);
  for (const fid of allFids) assert.ok(desc.includes(`- ${fid} `), `missing fidelity record ${fid}`);

  const draft = buildDeterministicSummary({ snapshot: ruledSnap, catalog, draftProse: true });
  assert.equal(/Primary visual cortex|\bV1\b/i.test(draft), false, 'hidden V1 must not appear in draft summary');
});
