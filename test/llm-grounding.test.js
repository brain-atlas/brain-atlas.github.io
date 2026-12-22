import assert from 'node:assert/strict';
import test from 'node:test';

import {
  FACE_ATLAS_CAVEAT,
  createAtlasGrounding,
  groundAtlasRequest,
  normalizeWord,
  resolveAtlasVocabulary,
  resolveConceptCaveats,
} from '../src/llm/atlas-grounding.js';
import { createAtlasExploreSnapshot } from '../src/ui/explore-session.js';
import { loadProductionCatalog, readRepoJson } from './helpers/catalog.js';

const CEREBELLAR_IDS = [
  'region.julich-090',
  'region.julich-072',
  'region.julich-080',
  'region.julich-081',
];

async function buildFullGrounding() {
  const catalog = await loadProductionCatalog();
  const julichRegions = readRepoJson('public/data/julich_regions.json');
  const tractsMeta = readRepoJson('public/data/tracts_metadata.json');
  const regionGuides = readRepoJson('public/data/region_guides.json');
  const grounding = createAtlasGrounding({
    catalog,
    julichRegions,
    tractsMeta,
    regionGuides,
  });
  return { catalog, grounding, julichRegions, tractsMeta };
}

test('normalizeWord singularizes plurals cleanly while preserving anatomical suffixes', () => {
  assert.equal(normalizeWord('areas'), 'area');
  assert.equal(normalizeWord('faces'), 'face');
  assert.equal(normalizeWord('eyes'), 'eye');
  assert.equal(normalizeWord('streams'), 'stream');
  assert.equal(normalizeWord('hippocampus'), 'hippocampus');
  assert.equal(normalizeWord('fusiform'), 'fusiform');
  assert.equal(normalizeWord('chiasm'), 'chiasm');
});

test('eye, retina, optic chiasm, and parts of the eye resolve strictly to pathway.anterior with explicit schematic caveat', async () => {
  const { catalog, grounding } = await buildFullGrounding();
  const snapshot = createAtlasExploreSnapshot(catalog);

  for (const query of [
    'show me the eye',
    'show me parts of the eye',
    'show the retina',
    'show the optic chiasm',
  ]) {
    const res = groundAtlasRequest(grounding, query, { snapshot });
    assert.equal(res.unmatched, false, `expected match for "${query}"`);
    assert.deepEqual(
      res.candidateEntityIds,
      ['pathway.anterior'],
      `expected pathway.anterior only for "${query}", got ${JSON.stringify(res.candidateEntityIds)}`,
    );
    assert.equal(res.candidateEntityIds.includes('pathway.optic-radiation'), false);
    assert.equal(res.candidateEntityIds.includes('region.v1'), false);
    assert.ok(
      res.caveats.some((c) => /schematic/i.test(c) && /anterior/i.test(c)),
      `expected explicit anterior schematic caveat for "${query}"`,
    );
  }
});

test('dorsal/ventral stream queries resolve manifest stream entities with zero cerebellar/metencephalon nuclei', async () => {
  const { catalog, grounding } = await buildFullGrounding();
  const snapshot = createAtlasExploreSnapshot(catalog);

  for (const query of [
    'show me the dorsal stream',
    'show dorsal areas',
    'show me the ventral stream',
    'show dorsal and ventral streams',
  ]) {
    const res = groundAtlasRequest(grounding, query, { snapshot });
    assert.equal(res.unmatched, false, `expected match for "${query}"`);
    assert.ok(res.candidateEntityIds.length > 0, `expected stream entities for "${query}"`);
    for (const badId of CEREBELLAR_IDS) {
      assert.equal(
        res.candidateEntityIds.includes(badId),
        false,
        `query "${query}" must never include cerebellar/metencephalon nucleus ${badId}`,
      );
    }
  }

  const dorsal = groundAtlasRequest(grounding, 'show me the dorsal stream', { snapshot });
  assert.ok(dorsal.candidateEntityIds.includes('region.mt'));
  assert.ok(dorsal.candidateEntityIds.includes('tract.slf2'));

  const ventral = groundAtlasRequest(grounding, 'show me the ventral stream', { snapshot });
  assert.ok(ventral.candidateEntityIds.includes('region.fg4'));
  assert.ok(ventral.candidateEntityIds.includes('tract.ilf'));

  const dual = groundAtlasRequest(grounding, 'show dorsal and ventral streams', { snapshot });
  assert.ok(dual.candidateEntityIds.includes('region.mt'));
  assert.ok(dual.candidateEntityIds.includes('region.fg4'));
  assert.ok(dual.candidateEntityIds.includes('tract.ilf'));
});

test('plural "fusiform face areas" resolves to region.fg4 and region.fg2 with FACE_ATLAS_CAVEAT', async () => {
  const { catalog, grounding } = await buildFullGrounding();
  const snapshot = createAtlasExploreSnapshot(catalog);

  const res = groundAtlasRequest(grounding, 'show the fusiform face areas', { snapshot });
  assert.equal(res.unmatched, false);
  assert.deepEqual([...res.candidateEntityIds].sort(), ['region.fg2', 'region.fg4']);
  assert.deepEqual([...res.specificEntityIds].sort(), ['region.fg2', 'region.fg4']);
  assert.ok(res.caveats.includes(FACE_ATLAS_CAVEAT));
  assert.ok(resolveConceptCaveats('show the fusiform face areas', grounding).includes(FACE_ATLAS_CAVEAT));
});

test('"also show amygdala" gives specific-entity precedence to region.julich-066 over the 10-entity emotion concept', async () => {
  const { catalog, grounding } = await buildFullGrounding();
  const snapshot = createAtlasExploreSnapshot(catalog);

  const res = groundAtlasRequest(grounding, 'also show amygdala', { snapshot });
  assert.equal(res.unmatched, false);
  assert.ok(res.specificEntityIds.includes('region.julich-066'));
  assert.deepEqual(res.specificEntityIds, ['region.julich-066']);
  assert.equal(res.matchedConcepts.some((c) => c.id === 'concept.emotion'), false);
});

test('"show the unicorn cortex" returns unmatched: true with empty candidateEntityIds (zero blind fallback)', async () => {
  const { catalog, grounding } = await buildFullGrounding();
  const snapshot = createAtlasExploreSnapshot(catalog);

  const res = groundAtlasRequest(grounding, 'show the unicorn cortex', { snapshot });
  assert.equal(res.unmatched, true);
  assert.deepEqual(res.candidateEntityIds, []);
  assert.deepEqual(res.specificEntityIds, []);
  assert.deepEqual(res.matchedEntities, []);

  const vocab = resolveAtlasVocabulary('show the unicorn cortex', {
    snapshot,
    catalog,
    grounding,
    includeDefaultFallback: false,
  });
  assert.deepEqual(vocab, []);
});

test('catalog-only fallback createAtlasGrounding({ catalog }) resolves dorsal and ventral streams cleanly with zero cerebellar nuclei', async () => {
  const catalog = await loadProductionCatalog();
  const snapshot = createAtlasExploreSnapshot(catalog);
  const catalogOnlyGrounding = createAtlasGrounding({ catalog });

  const dorsal = groundAtlasRequest(catalogOnlyGrounding, 'show the dorsal stream', { snapshot });
  assert.equal(dorsal.unmatched, false);
  assert.ok(dorsal.candidateEntityIds.length > 0);
  assert.ok(dorsal.candidateEntityIds.includes('region.mt'));
  assert.ok(dorsal.candidateEntityIds.includes('tract.slf2'));
  for (const badId of CEREBELLAR_IDS) {
    assert.equal(dorsal.candidateEntityIds.includes(badId), false);
  }

  const ventral = groundAtlasRequest(catalogOnlyGrounding, 'show the ventral stream', { snapshot });
  assert.equal(ventral.unmatched, false);
  assert.ok(ventral.candidateEntityIds.length > 0);
  assert.ok(ventral.candidateEntityIds.includes('region.fg4'));
  assert.ok(ventral.candidateEntityIds.includes('tract.ilf'));
  for (const badId of CEREBELLAR_IDS) {
    assert.equal(ventral.candidateEntityIds.includes(badId), false);
  }
});

test('C8/F4/F3 closure: plural optic terms, FFA subdivisions, skull, cerebellar nuclei, dual-stream phrasings, and explicit preset precedence', async () => {
  const { catalog, grounding } = await buildFullGrounding();
  const snapshot = createAtlasExploreSnapshot(catalog);

  // Plural optic nerves / optic tracts -> anterior pathway + schematic caveat (not optic radiation or unrelated tracts)
  for (const query of ['show the optic nerves', 'show the optic tracts']) {
    const res = groundAtlasRequest(grounding, query, { snapshot });
    assert.equal(res.unmatched, false, `expected match for "${query}"`);
    assert.ok(res.matchedConcepts.some((c) => c.id === 'concept.eye-anterior'), `expected concept.eye-anterior for "${query}"`);
    assert.deepEqual(res.candidateEntityIds, ['pathway.anterior'], `unexpected entities for "${query}": ${JSON.stringify(res.candidateEntityIds)}`);
    assert.ok(res.caveats.some((c) => /schematic/i.test(c) && /anterior/i.test(c)));
  }

  // FFA-1 -> region.fg2, FFA-2 -> region.fg4, generic FFA -> both
  const ffa1 = groundAtlasRequest(grounding, 'show FFA-1', { snapshot });
  assert.equal(ffa1.candidateEntityIds.includes('region.fg2'), true);
  assert.equal(ffa1.candidateEntityIds.includes('region.fg4'), false);
  assert.ok(ffa1.caveats.includes(FACE_ATLAS_CAVEAT));

  const ffa2 = groundAtlasRequest(grounding, 'show FFA-2', { snapshot });
  assert.equal(ffa2.candidateEntityIds.includes('region.fg4'), true);
  assert.equal(ffa2.candidateEntityIds.includes('region.fg2'), false);
  assert.ok(ffa2.caveats.includes(FACE_ATLAS_CAVEAT));

  // Skull is absent from catalog (must NOT map to layer.cortex), while cortex still maps
  const skull = groundAtlasRequest(grounding, 'show the skull', { snapshot });
  assert.equal(skull.unmatched, true);
  assert.equal(skull.candidateEntityIds.includes('layer.cortex'), false);
  const cortex = groundAtlasRequest(grounding, 'show the cortex', { snapshot });
  assert.equal(cortex.unmatched, false);
  assert.ok(cortex.candidateEntityIds.includes('layer.cortex'));

  // Cerebellar nuclei & dentate nucleus (NOT memory or motor concepts)
  const dentate = groundAtlasRequest(grounding, 'show dentate nucleus', { snapshot });
  assert.equal(dentate.unmatched, false);
  assert.equal(dentate.matchedConcepts.some((c) => c.id === 'concept.memory'), false);
  assert.deepEqual([...dentate.candidateEntityIds].sort(), ['region.julich-080', 'region.julich-081']);

  const dorsalDentate = groundAtlasRequest(grounding, 'show dorsal dentate nucleus', { snapshot });
  assert.ok(dorsalDentate.specificEntityIds.includes('region.julich-080'));

  for (const query of ['show the cerebellum', 'show the cerebellar nuclei']) {
    const res = groundAtlasRequest(grounding, query, { snapshot });
    assert.equal(res.unmatched, false, `expected match for "${query}"`);
    assert.ok(res.matchedConcepts.some((c) => c.id === 'concept.cerebellar-nuclei'));
    assert.equal(res.matchedConcepts.some((c) => c.id === 'concept.motor'), false);
    assert.deepEqual([...res.candidateEntityIds].sort(), [...CEREBELLAR_IDS].sort());
  }

  const dentateGyrus = groundAtlasRequest(grounding, 'show dentate gyrus', { snapshot });
  assert.ok(dentateGyrus.candidateEntityIds.includes('region.julich-026'));
  assert.ok(dentateGyrus.matchedConcepts.some((c) => c.id === 'concept.memory'));

  // Explicit preset takes precedence over concept-derived preset
  const extPreset = groundAtlasRequest(
    grounding,
    'show the dorsal stream and filter fibres to extrastriate',
    { snapshot },
  );
  assert.ok(extPreset.matchedPresets.some((p) => p.id === 'fibre-filter.extrastriate'));
  assert.equal(extPreset.matchedPresets.some((p) => p.id === 'fibre-filter.dorsal'), false);

  // Dual-stream phrased with "and the" in either order
  for (const query of [
    'show the dorsal stream and the ventral stream',
    'show the ventral stream and the dorsal stream',
  ]) {
    const res = groundAtlasRequest(grounding, query, { snapshot });
    assert.ok(res.matchedConcepts.some((c) => c.id === 'concept.dual-streams'), `expected dual-streams for "${query}"`);
  }
});

test('non-anatomy control and ordinal English tokens never spuriously match entities', async () => {
  const { catalog, grounding } = await buildFullGrounding();
  const snapshot = createAtlasExploreSnapshot(catalog);

  for (const query of [
    'Set cutaway to 40 (second edit)',
    'Set turntable speed to 6 degrees per second',
    'Pause playback for a second',
    'fast playback',
    'set playback fast',
    'keep it long enough',
    'slice through the middle',
  ]) {
    const res = groundAtlasRequest(grounding, query, { snapshot });
    assert.deepEqual(
      res.matchedEntities,
      [],
      `unexpected entity matches for control prompt "${query}": ${JSON.stringify(res.matchedEntities.map((e) => e.id))}`,
    );
  }
});

test('N1/N4 closure: bare "anterior" and "frontal eye field" do not ground pathway.anterior, and CA1 marks julich-027 specific', async () => {
  const { catalog, grounding } = await buildFullGrounding();
  const snapshot = createAtlasExploreSnapshot(catalog);

  // N1: generic single-word suffix "anterior" must not hijack unrelated anatomy
  const antCing = groundAtlasRequest(grounding, 'show anterior cingulate', { snapshot });
  assert.equal(antCing.unmatched, true);
  assert.equal(antCing.candidateEntityIds.includes('pathway.anterior'), false);

  const antV1 = groundAtlasRequest(grounding, 'show me the anterior part of V1', { snapshot });
  assert.deepEqual(antV1.specificEntityIds, ['region.v1']);
  assert.equal(antV1.candidateEntityIds.includes('pathway.anterior'), false);

  const fef = groundAtlasRequest(grounding, 'show the frontal eye field', { snapshot });
  assert.equal(fef.candidateEntityIds.includes('pathway.anterior'), false);
  assert.equal(fef.matchedConcepts.some((c) => c.id === 'concept.eye-anterior'), false);

  // Multi-word anterior visual pathway and parts of the eye still ground pathway.anterior
  for (const q of ['show me parts of the eye', 'show anterior visual pathway']) {
    const ok = groundAtlasRequest(grounding, q, { snapshot });
    assert.ok(ok.candidateEntityIds.includes('pathway.anterior'), `expected pathway.anterior for "${q}"`);
  }

  // N4: 3-char alphanumeric atlasId (CA1) counts as specific alongside Entorhinal Cortex
  const ca1Ec = groundAtlasRequest(grounding, 'Show me CA1 and Entorhinal Cortex', { snapshot });
  assert.ok(ca1Ec.specificEntityIds.includes('region.julich-027'), `expected julich-027 specific, got ${JSON.stringify(ca1Ec.specificEntityIds)}`);
  assert.ok(ca1Ec.specificEntityIds.includes('region.julich-025'), `expected julich-025 specific, got ${JSON.stringify(ca1Ec.specificEntityIds)}`);
});
