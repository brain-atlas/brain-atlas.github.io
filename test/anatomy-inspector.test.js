import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { createLessonCatalog } from '../src/lesson/catalog.js';
import {
  anatomyPointerNdc,
  anatomyTapIntent,
  applyAnatomySelectionIntent,
  availableInspectableIds,
  availablePickableAnatomyIds,
  createAnatomyCatalogViewModel,
  createAnatomyDetailViewModel,
  createAnatomySelectionState,
  createEntityAtlasDetailViewModel,
  indexRegionGuides,
  nearestAnatomyHit,
} from '../src/ui/anatomy-inspector.js';

const json = async (relative) => JSON.parse(await readFile(new URL(relative, import.meta.url), 'utf8'));
const catalog = Promise.all([
  json('../public/data/entities.json'),
  json('../public/data/fidelity.json'),
]).then(([entities, fidelity]) => createLessonCatalog(entities, fidelity));

function snapshot({ visible, global = { L: true, R: true }, entities = {} }) {
  return {
    visibility: { entities: visible },
    hemispheres: { global, entities },
  };
}

test('inspectable availability follows owner visibility and effective hemispheres', async () => { // Tests INV-36
  const currentCatalog = await catalog;
  const visible = snapshot({
    visible: ['pathway.anterior', 'pathway.optic-radiation', 'region.lgn', 'region.v1'],
    entities: { 'region.lgn': { L: true, R: false }, 'region.v1': { L: false, R: false } },
  });

  assert.deepEqual(availableInspectableIds(visible, currentCatalog), [
    'landmark.eye-left',
    'landmark.eye-right',
    'landmark.optic-chiasm',
    'pathway.optic-radiation',
    'region.lgn',
  ]);
  assert.deepEqual(availableInspectableIds(snapshot({
    visible: ['pathway.optic-radiation', 'region.lgn'],
    global: { L: false, R: false },
  }), currentCatalog), []);
});

test('catalog search uses inspectable names, stable IDs, and atlas terms with explicit availability', async () => { // Tests INV-36
  const currentCatalog = await catalog;
  const current = snapshot({ visible: ['region.lgn', 'region.loa'] });

  assert.deepEqual(
    createAnatomyCatalogViewModel({ query: 'lateral geniculate', snapshot: current, catalog: currentCatalog })
      .map(({ id, availability }) => ({ id, availability })),
    [{ id: 'region.lgn', availability: 'available' }],
  );
  assert.deepEqual(
    createAnatomyCatalogViewModel({ query: 'hOc4la', snapshot: current, catalog: currentCatalog })
      .map(({ id, availability }) => ({ id, availability })),
    [{ id: 'region.loa', availability: 'available' }],
  );
  assert.deepEqual(
    createAnatomyCatalogViewModel({ query: 'region.v1', snapshot: current, catalog: currentCatalog })
      .map(({ id, availabilityLabel }) => ({ id, availabilityLabel })),
    [{ id: 'region.v1', availabilityLabel: 'Hidden in current view' }],
  );
  assert.deepEqual(
    createAnatomyCatalogViewModel({ query: 'not seeded', snapshot: current, catalog: currentCatalog }),
    [],
  );
  assert.equal(Object.isFrozen(createAnatomyCatalogViewModel({ query: '', snapshot: current, catalog: currentCatalog })), true);
});

test('catalog exposes missing content, geometry state, and source atlas identifiers', async () => {
  const currentCatalog = await catalog;
  const current = snapshot({ visible: currentCatalog.entityIds });
  const search = (query, geometryIds = []) => createAnatomyCatalogViewModel({
    query, snapshot: current, catalog: currentCatalog, geometryIds,
  });
  assert.equal(search('hOc1')[0]?.id, 'region.v1');
  assert.equal(search('CGL')[0]?.id, 'region.lgn');
  assert.equal(search('region.ofc')[0]?.availabilityLabel, 'Anatomy details not yet available');
  assert.equal(search('region.v1')[0]?.geometryLabel, 'Geometry pending or unavailable');
  assert.equal(search('region.v1', ['region.v1'])[0]?.geometryLabel, 'Geometry loaded');
  assert.equal(search('region.v1', null)[0]?.geometryLabel, '3D unavailable; text details only');
});

test('anatomy details separate explanation from displayed fidelity and citations', async () => { // Tests INV-37
  const currentCatalog = await catalog;
  const model = createAnatomyDetailViewModel('pathway.optic-radiation', currentCatalog);

  assert.equal(model.id, 'pathway.optic-radiation');
  assert.equal(model.entity, 'pathway.optic-radiation');
  assert.match(model.description, /thalamocortical projection/i);
  assert.deepEqual(model.geometry.statuses, ['data-derived', 'derived', 'mirrored']);
  assert.deepEqual(model.activity.statuses, ['modeled', 'illustrative']);
  assert.equal(model.relationships[0].targetLabel, 'Primary visual cortex (V1)');
  assert.equal(model.relationships[0].direction, 'directed');
  assert.ok(model.limitations.every(({ material }) => material));
  assert.ok(model.anatomySources.some(({ url }) => url.includes('10.1148/rg.230081')));
  assert.ok(model.dataSources.some(({ label }) => /HCP-1065/i.test(label)));
  assert.ok(model.licenses.length > 0);
  assert.equal(Object.isFrozen(model), true);
  assert.equal(Object.isFrozen(model.relationships[0]), true);
  assert.equal(model.lessonNote, null);
});

test('anatomy detail view model normalizes optional lessonNote while remaining 2-arg compatible', async () => { // Tests INV-37
  const currentCatalog = await catalog;
  const baseline = createAnatomyDetailViewModel('region.lgn', currentCatalog);
  assert.equal(baseline.lessonNote, null);
  assert.equal(Object.isFrozen(baseline), true);

  const blank = createAnatomyDetailViewModel('region.lgn', currentCatalog, { lessonNote: '   \n\t  ' });
  assert.equal(blank.lessonNote, null);
  assert.equal(createAnatomyDetailViewModel('region.lgn', currentCatalog, { lessonNote: null }).lessonNote, null);
  assert.equal(createAnatomyDetailViewModel('region.lgn', currentCatalog, { lessonNote: undefined }).lessonNote, null);
  assert.equal(createAnatomyDetailViewModel('region.lgn', currentCatalog, { lessonNote: 42 }).lessonNote, null);

  const withNote = createAnatomyDetailViewModel('region.lgn', currentCatalog, {
    lessonNote: '  Relay checkpoint between retina and V1.  ',
  });
  assert.equal(withNote.lessonNote, 'Relay checkpoint between retina and V1.');
  assert.equal(Object.isFrozen(withNote), true);
});

test('relationship details expose readable source class, method, status, confidence, and sources', async () => { // Tests INV-37
  const currentCatalog = await catalog;
  const model = createAnatomyDetailViewModel('tract.ilf', currentCatalog);
  const relationship = model.relationships.find(({ target }) => target === 'region.sts2');

  assert.deepEqual(relationship.labels, {
    direction: 'Undirected',
    evidence: 'Displayed dataset',
    method: 'Displayed endpoint proximity',
    status: 'Qualified',
    confidence: 'Low confidence',
  });
  assert.ok(relationship.sources.some(({ url }) => url.includes('PMC7615246')));
  assert.match(relationship.summary, /not a measured termination or connection strength/i);
  assert.equal(Object.isFrozen(relationship.labels), true);
  assert.equal(Object.isFrozen(relationship.sources), true);
});

test('unknown inspector records fail instead of receiving reassuring defaults', async () => { // Tests FAIL-35
  const currentCatalog = await catalog;
  assert.throws(
    () => createAnatomyDetailViewModel('region.missing', currentCatalog),
    /unknown inspectable/i,
  );
  assert.throws(
    () => availableInspectableIds(snapshot({ visible: ['region.lgn'] }), {
      ...currentCatalog,
      inspectablesById: {
        ...currentCatalog.inspectablesById,
        'region.lgn': { ...currentCatalog.inspectablesById['region.lgn'], entity: 'region.missing' },
      },
    }),
    /unknown inspectable owner/i,
  );
});

test('hover and focus preview while explicit activation alone opens details', () => { // Tests INV-38
  const initial = createAnatomySelectionState();
  const hover = applyAnatomySelectionIntent(initial, {
    type: 'preview', id: 'region.lgn', input: 'pointer',
  });
  assert.deepEqual(hover, {
    previewedId: 'region.lgn', previewInput: 'pointer', detailsId: null, sticky: false,
  });
  const cleared = applyAnatomySelectionIntent(hover, { type: 'clear', input: 'pointer' });
  assert.deepEqual(cleared, initial);

  const focused = applyAnatomySelectionIntent(initial, {
    type: 'preview', id: 'region.v1', input: 'focus',
  });
  const opened = applyAnatomySelectionIntent(focused, {
    type: 'activate', id: 'region.v1', input: 'keyboard',
  });
  assert.deepEqual(opened, {
    previewedId: 'region.v1', previewInput: 'keyboard', detailsId: 'region.v1', sticky: true,
  });
  assert.equal(Object.isFrozen(opened), true);
});

test('touch uses first-tap preview and second-tap activation', () => { // Tests INV-39
  const initial = createAnatomySelectionState();
  const first = applyAnatomySelectionIntent(initial, {
    type: 'touch', id: 'landmark.optic-chiasm',
  });
  assert.deepEqual(first, {
    previewedId: 'landmark.optic-chiasm', previewInput: 'touch', detailsId: null, sticky: true,
  });
  const second = applyAnatomySelectionIntent(first, {
    type: 'touch', id: 'landmark.optic-chiasm',
  });
  assert.equal(second.detailsId, 'landmark.optic-chiasm');
  const changed = applyAnatomySelectionIntent(second, { type: 'close-details' });
  assert.equal(changed.detailsId, null);
  assert.equal(changed.previewedId, 'landmark.optic-chiasm');
  const another = applyAnatomySelectionIntent(changed, { type: 'touch', id: 'region.lgn' });
  assert.equal(another.detailsId, null);
  assert.equal(another.previewedId, 'region.lgn');
});

test('pointer coordinates use the exact canvas rectangle and nearest rendered hit', () => { // Tests INV-40
  assert.deepEqual(anatomyPointerNdc({
    clientX: 110,
    clientY: 70,
    rect: { left: 10, top: 20, width: 200, height: 100 },
  }), { x: 0, y: 0 });
  assert.deepEqual(anatomyPointerNdc({
    clientX: 10,
    clientY: 20,
    rect: { left: 10, top: 20, width: 200, height: 100 },
  }), { x: -1, y: 1 });
  assert.deepEqual(nearestAnatomyHit([
    { id: 'region.v1', distance: 14 },
    { id: 'region.lgn', distance: 8 },
    { id: 'pathway.optic-radiation', distance: 8 },
  ]), { id: 'pathway.optic-radiation', distance: 8 });
  assert.equal(nearestAnatomyHit([]), null);
});

test('availability changes clear hidden selections and tap intent rejects drags', () => { // Tests FAIL-36
  const selected = applyAnatomySelectionIntent(createAnatomySelectionState(), {
    type: 'activate', id: 'region.lgn', input: 'pointer',
  });
  assert.deepEqual(
    applyAnatomySelectionIntent(selected, { type: 'availability', ids: ['region.v1'] }),
    createAnatomySelectionState(),
  );
  assert.equal(anatomyTapIntent({ startX: 10, startY: 10, endX: 14, endY: 13 }), true);
  assert.equal(anatomyTapIntent({ startX: 10, startY: 10, endX: 25, endY: 10 }), false);
  assert.equal(anatomyTapIntent({ startX: 0, startY: 0, endX: 6, endY: 0, maxDistance: 5 }), false);
});

test('availablePickableAnatomyIds includes visible non-curated Jülich regions while preserving curated inspectables', async () => {
  const [entities, fidelity, presets, julichRegions] = await Promise.all([
    json('../public/data/entities.json'),
    json('../public/data/fidelity.json'),
    json('../public/data/fibre_filter_presets.json'),
    json('../public/data/julich_regions.json'),
  ]);
  const fullCatalog = createLessonCatalog(entities, fidelity, presets, julichRegions);

  const memorySnap = snapshot({
    visible: ['layer.cortex', 'region.julich-027', 'region.ofc'],
    entities: { 'region.julich-027': { L: true, R: false } },
  });
  assert.deepEqual(availableInspectableIds(memorySnap, fullCatalog), []);
  assert.deepEqual(availablePickableAnatomyIds(memorySnap, fullCatalog), [
    'region.julich-027',
    'region.ofc',
  ]);

  const hiddenByHemi = snapshot({
    visible: ['layer.cortex', 'region.julich-027'],
    global: { L: false, R: true },
    entities: { 'region.julich-027': { L: true, R: false } },
  });
  assert.deepEqual(availablePickableAnatomyIds(hiddenByHemi, fullCatalog), []);
});

test('createEntityAtlasDetailViewModel returns honest atlas-only Jülich details and rejects non-regions', async () => {
  const [entities, fidelity, presets, julichRegions] = await Promise.all([
    json('../public/data/entities.json'),
    json('../public/data/fidelity.json'),
    json('../public/data/fibre_filter_presets.json'),
    json('../public/data/julich_regions.json'),
  ]);
  const fullCatalog = createLessonCatalog(entities, fidelity, presets, julichRegions);

  const detail = createEntityAtlasDetailViewModel('region.julich-027', fullCatalog, {
    lessonNote: '  Hippocampal subfield CA1.  ',
  });
  assert.equal(detail.id, 'region.julich-027');
  assert.equal(detail.entity, 'region.julich-027');
  assert.equal(detail.curated, false);
  assert.equal(detail.label, 'CA1 (Hippocampus)');
  assert.equal(detail.shortLabel, 'CA1 (Hippocampus)');
  assert.equal(detail.atlasId, 'CA1');
  assert.equal(detail.lessonNote, 'Hippocampal subfield CA1.');
  assert.match(detail.description, /Jülich-Brain v3\.0\.3 atlas region \(CA1\)/);
  assert.match(detail.description, /not been authored/i);
  assert.deepEqual(detail.relationships, []);
  assert.deepEqual(detail.anatomySources, []);
  assert.ok(detail.dataSources.length > 0);
  assert.ok(detail.licenses.length > 0);
  assert.equal(Object.isFrozen(detail), true);

  assert.throws(() => createEntityAtlasDetailViewModel('layer.cortex', fullCatalog), /unknown atlas region/i);
  assert.throws(() => createEntityAtlasDetailViewModel('region.missing', fullCatalog), /unknown atlas region/i);
});

test('region_guides.json validates cleanly, achieves 157/157 Jülich coverage without boilerplate disclaimers, and powers search + details', async () => {
  const [entities, fidelity, presets, julichRegions, guidesManifest] = await Promise.all([
    json('../public/data/entities.json'),
    json('../public/data/fidelity.json'),
    json('../public/data/fibre_filter_presets.json'),
    json('../public/data/julich_regions.json'),
    json('../public/data/region_guides.json'),
  ]);
  const fullCatalog = createLessonCatalog(entities, fidelity, presets, julichRegions);
  const guides = indexRegionGuides(guidesManifest, fullCatalog);

  assert.equal(Object.isFrozen(guides), true);
  assert.equal(guides.ids.length, 119);

  const curatedRegionIds = julichRegions.regions
    .map((r) => r.entityId)
    .filter((id) => Object.hasOwn(fullCatalog.inspectablesById, id));
  assert.equal(curatedRegionIds.length, 38);
  assert.equal(curatedRegionIds.length + guides.ids.length, 157);
  for (const r of julichRegions.regions) {
    assert.ok(
      Object.hasOwn(fullCatalog.inspectablesById, r.entityId) || Object.hasOwn(guides.byId, r.entityId),
      `missing writeup for ${r.entityId}`,
    );
  }

  // Zero boilerplate disclaimer spam across all 157 regions (non-GapMap)
  const boilerplateRe = /population shell marks|approximate anatomical extent|not been authored/i;
  for (const entry of guidesManifest.guides) {
    assert.equal(boilerplateRe.test(entry.description), false, `boilerplate prose in ${entry.id}`);
  }
  for (const insp of entities.inspectables) {
    if (!insp.id.startsWith('region.') || insp.id.startsWith('region.gap-')) continue;
    assert.equal(boilerplateRe.test(insp.description), false, `boilerplate prose in ${insp.id}`);
  }

  // Detail model with guide exposes warm teaching prose + quiet footnote + verified sources
  const ca1 = createEntityAtlasDetailViewModel('region.julich-027', fullCatalog, { regionGuides: guides });
  assert.equal(ca1.hasGuide, true);
  assert.match(ca1.description, /CA1/);
  assert.equal(ca1.footnote, guides.footnote);
  assert.ok(ca1.anatomySources.length >= 1);
  assert.ok(ca1.anatomySources.every((s) => s.url.startsWith('https://')));

  // Functional search works across guided regions and marks visible guided regions Available
  const snap = snapshot({ visible: ['layer.cortex', 'region.julich-027', 'region.ofc'] });
  const episodicHits = createAnatomyCatalogViewModel({
    query: 'episodic',
    snapshot: snap,
    catalog: fullCatalog,
    geometryIds: ['region.julich-027'],
    regionGuides: guides,
  });
  assert.ok(episodicHits.some((r) => r.id === 'region.julich-027' && r.availability === 'available' && r.geometryLabel === 'Geometry loaded'));

  const ofcHits = createAnatomyCatalogViewModel({
    query: 'region.ofc',
    snapshot: snap,
    catalog: fullCatalog,
    geometryIds: ['region.ofc'],
    regionGuides: guides,
  });
  assert.equal(ofcHits[0]?.availability, 'available');
  assert.equal(ofcHits[0]?.availabilityLabel, 'Available in current view');

  // Fail-closed validation checks
  assert.throws(() => indexRegionGuides({ ...guidesManifest, schemaVersion: 2 }, fullCatalog), /schemaVersion/i);
  assert.throws(() => indexRegionGuides({ ...guidesManifest, guides: [guidesManifest.guides[0], guidesManifest.guides[0]] }, fullCatalog), /duplicate/i);
  assert.throws(() => indexRegionGuides({ ...guidesManifest, guides: [{ id: 'layer.cortex', description: 'Test.', sources: [{ label: 'S', url: 'https://example.org' }] }] }, fullCatalog), /not a catalog region/i);
  assert.throws(() => indexRegionGuides({ ...guidesManifest, guides: [{ id: 'region.v1', description: 'Test.', sources: [{ label: 'S', url: 'https://example.org' }] }] }, fullCatalog), /collides/i);
  assert.throws(() => indexRegionGuides({ ...guidesManifest, guides: [{ id: 'region.ofc', description: '<b>Bad</b>', sources: [{ label: 'S', url: 'https://example.org' }] }] }, fullCatalog), /HTML/i);
  assert.throws(() => indexRegionGuides({ ...guidesManifest, guides: [{ id: 'region.ofc', description: 'Ok.', sources: [{ label: 'S', url: 'http://example.org' }] }] }, fullCatalog), /https/i);
});
