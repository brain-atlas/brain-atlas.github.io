import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { createLessonCatalog } from '../src/lesson/catalog.js';
import { createAtlasExploreSnapshot } from '../src/ui/explore-session.js';
import { validateLessonImport } from '../src/ui/lesson-import.js';
import {
  AI_DRAFT_BOUNDARY_TITLE,
  CUSTOM_LESSONS_KEY,
  MAX_CUSTOM_LESSONS,
  MAX_CUSTOM_LESSONS_BYTES,
  clearStoredLessons,
  makeUniqueCustomLessonId,
  normalizeLessonTitle,
  readStoredLessons,
  removeStoredLesson,
  renameStoredLesson,
  updateLessonTitleMarkdown,
  upsertStoredLesson,
  writeStoredLessons,
} from '../src/ui/lesson-storage.js';
import { composeDraftLesson } from '../src/llm/draft-lesson.js';

const ROOT_DIR = fileURLToPath(new URL('..', import.meta.url));

function readJson(rel) {
  return JSON.parse(fs.readFileSync(path.join(ROOT_DIR, rel), 'utf8'));
}

function loadCatalog() {
  return createLessonCatalog(
    readJson('public/data/entities.json'),
    readJson('public/data/fidelity.json'),
    readJson('public/data/fibre_filter_presets.json'),
    readJson('public/data/julich_regions.json'),
  );
}

function makeMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
  };
}

function buildDraftSource(catalog, title = 'Hippocampus Overview') {
  const snap = createAtlasExploreSnapshot(catalog);
  return composeDraftLesson({
    slides: [{ title, caption: 'Overview.', snapshot: snap, prose: 'Overview.' }],
    catalog,
    title,
  }).markdown;
}

const CHECKED_BASE_IDS = new Set(['retina-to-v1', 'face-recognition']);

test('lesson-storage static import boundary imports only shared utils', () => {
  const src = fs.readFileSync(path.join(ROOT_DIR, 'src/ui/lesson-storage.js'), 'utf8');
  const imports = [...src.matchAll(/^\s*import\s+[\s\S]*?from\s+['"]([^'"]+)['"]/gm)].map((m) => m[1]);
  assert.deepEqual(imports, ['../shared/utils.js']);
  assert.equal(/\bdocument\.|\bwindow\.|\byaml\b|\bremark-/.test(
    src.replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, ''),
  ), false);
});

test('normalizeLessonTitle and makeUniqueCustomLessonId enforce safety and opaque IDs', () => {
  assert.equal(normalizeLessonTitle('  Cafe\u0301 Visual Map  '), 'Café Visual Map');
  assert.throws(() => normalizeLessonTitle('   '));
  assert.throws(() => normalizeLessonTitle('Bad\nTitle'));
  assert.throws(() => normalizeLessonTitle('a'.repeat(121)));

  const id1 = makeUniqueCustomLessonId('Patient Jane Doe Glioma Case', [], CHECKED_BASE_IDS);
  const id2 = makeUniqueCustomLessonId([], CHECKED_BASE_IDS);
  assert.match(id1, /^custom-[0-9a-f]{12}$/);
  assert.match(id2, /^custom-[0-9a-f]{12}$/);
  assert.notEqual(id1, id2);
  assert.equal(/jane|doe|glioma|patient/i.test(id1), false);
  assert.equal(CHECKED_BASE_IDS.has(id1), false);
});

test('round-trips custom lessons and base overrides with rename, delete, reset, and clear', () => {
  const catalog = loadCatalog();
  const storage = makeMemoryStorage();
  const opts = { catalog, checkedBaseIds: CHECKED_BASE_IDS, validateImport: validateLessonImport };

  const customSource = buildDraftSource(catalog, 'Hippocampus Map');
  const overrideSource = buildDraftSource(catalog, 'Retina to V1 Custom');

  let { records } = upsertStoredLesson([], {
    id: 'hippocampus-map',
    kind: 'custom',
    baseLessonId: null,
    title: 'Hippocampus Map',
    source: customSource,
    aiGenerated: true,
    updatedAt: 1000,
  }, opts);

  ({ records } = upsertStoredLesson(records, {
    id: 'retina-to-v1',
    kind: 'override',
    baseLessonId: 'retina-to-v1',
    title: 'Retina to V1 Custom',
    source: overrideSource,
    aiGenerated: true,
    updatedAt: 2000,
  }, opts));

  assert.equal(writeStoredLessons(() => storage, records, opts), 'saved');

  const restored = readStoredLessons(() => storage, opts);
  assert.equal(restored.status, 'restored');
  assert.equal(restored.records.length, 2);
  assert.equal(restored.candidatesById.get('hippocampus-map').lesson.status, 'draft');
  assert.equal(restored.candidatesById.get('retina-to-v1').lesson.title, 'Retina to V1 Custom');

  const renamed = renameStoredLesson(restored.records, 'hippocampus-map', 'Memory Regions Study', {
    ...opts,
    rewriteTitle: updateLessonTitleMarkdown,
    updatedAt: 3000,
  });
  assert.equal(renamed.record.title, 'Memory Regions Study');
  assert.equal(renamed.candidate.lesson.title, 'Memory Regions Study');
  assert.match(renamed.record.source, /# Memory Regions Study/);

  const afterRemove = removeStoredLesson(renamed.records, 'retina-to-v1');
  assert.equal(afterRemove.length, 1);
  assert.equal(afterRemove[0].id, 'hippocampus-map');

  assert.equal(clearStoredLessons(() => storage), 'cleared');
  assert.equal(readStoredLessons(() => storage, opts).status, 'empty');
});

test('readStoredLessons quarantines corrupt, newer-version, oversized, and invalid entries non-destructively', () => {
  const catalog = loadCatalog();
  const opts = { catalog, checkedBaseIds: CHECKED_BASE_IDS, validateImport: validateLessonImport };

  // Corrupt JSON is NOT deleted during read
  const s1 = makeMemoryStorage({ [CUSTOM_LESSONS_KEY]: '{not-json' });
  const r1 = readStoredLessons(() => s1, opts);
  assert.equal(r1.status, 'discarded');
  assert.equal(r1.hasQuarantinedData, true);
  assert.equal(s1.getItem(CUSTOM_LESSONS_KEY), '{not-json');

  // Future schemaVersion: 2 envelope survives read untouched
  const v2Raw = JSON.stringify({ schemaVersion: 2, lessons: [] });
  const sFuture = makeMemoryStorage({ [CUSTOM_LESSONS_KEY]: v2Raw });
  const rFuture = readStoredLessons(() => sFuture, opts);
  assert.equal(rFuture.status, 'discarded');
  assert.equal(rFuture.hasQuarantinedData, true);
  assert.equal(sFuture.getItem(CUSTOM_LESSONS_KEY), v2Raw);

  // Oversized payload (> 2 MiB) rejected before JSON.parse and left untouched
  const bigRaw = 'x'.repeat(MAX_CUSTOM_LESSONS_BYTES + 10);
  const s2 = makeMemoryStorage({ [CUSTOM_LESSONS_KEY]: bigRaw });
  const r2 = readStoredLessons(() => s2, opts);
  assert.equal(r2.status, 'discarded');
  assert.equal(r2.hasQuarantinedData, true);
  assert.equal(s2.getItem(CUSTOM_LESSONS_KEY), bigRaw);

  // Partial quarantine: one valid AI draft, invalid entries skipped without deleting raw storage
  const validSource = buildDraftSource(catalog, 'Valid Draft');
  const noBoundary = validSource.replace(AI_DRAFT_BOUNDARY_TITLE, 'Fake title');
  const xssSource = `${validSource}\n\n<script>alert(1)</script>\n`;
  const partialRaw = JSON.stringify({
    schemaVersion: 1,
    lessons: [
      { id: 'valid-one', kind: 'custom', baseLessonId: null, title: 'Valid Draft', source: validSource, aiGenerated: true, updatedAt: 1 },
      { id: 'missing-boundary', kind: 'custom', baseLessonId: null, title: 'No Boundary', source: noBoundary, aiGenerated: true, updatedAt: 2 },
      { id: 'xss-one', kind: 'custom', baseLessonId: null, title: 'XSS', source: xssSource, aiGenerated: true, updatedAt: 3 },
      { id: 'valid-one', kind: 'custom', baseLessonId: null, title: 'Duplicate', source: validSource, aiGenerated: true, updatedAt: 4 },
      { id: 'local', kind: 'custom', baseLessonId: null, title: 'Reserved', source: validSource, aiGenerated: true, updatedAt: 5 },
    ],
  });
  const s3 = makeMemoryStorage({ [CUSTOM_LESSONS_KEY]: partialRaw });
  const r3 = readStoredLessons(() => s3, opts);
  assert.equal(r3.status, 'partial');
  assert.equal(r3.hasQuarantinedData, true);
  assert.equal(r3.records.length, 1);
  assert.equal(r3.records[0].id, 'valid-one');
  assert.equal(r3.discardedCount, 4);
  assert.equal(s3.getItem(CUSTOM_LESSONS_KEY), partialRaw);

  // Deferred local asset: visuals persist safely across reload, while default validateLessonImport still rejects them
  const assetSource = validSource.replace(
    'status: draft',
    'status: draft\nvisuals:\n  - id: fig-local\n    type: image\n    asset: lessons/custom/local-diagram.svg\n    alt: Local diagram\n    caption: Local companion figure\n    credit: Author',
  );
  assert.equal(validateLessonImport(assetSource, catalog, { availableAssets: [] }).ok, false);
  assert.equal(validateLessonImport(assetSource, catalog, { availableAssets: [], allowDeferredLocalAssets: true }).ok, true);
  const sAsset = makeMemoryStorage();
  const up = upsertStoredLesson([], {
    id: 'custom-abcdef012345',
    kind: 'custom',
    baseLessonId: null,
    title: 'Asset Lesson',
    source: assetSource,
    aiGenerated: true,
    updatedAt: 9,
  }, opts);
  assert.equal(writeStoredLessons(() => sAsset, up.records, opts), 'saved');
  const rAsset = readStoredLessons(() => sAsset, opts);
  assert.equal(rAsset.status, 'restored');
  assert.equal(rAsset.records.length, 1);
});

test('writeStoredLessons enforces count limits and contains storage exceptions cleanly', () => {
  const catalog = loadCatalog();
  const opts = { catalog, checkedBaseIds: CHECKED_BASE_IDS, validateImport: validateLessonImport };
  const source = buildDraftSource(catalog, 'Draft');

  const tooMany = Array.from({ length: MAX_CUSTOM_LESSONS + 1 }, (_, i) => ({
    id: `lesson-${i}`,
    kind: 'custom',
    baseLessonId: null,
    title: `Lesson ${i}`,
    source,
    aiGenerated: true,
    updatedAt: i,
  }));
  assert.equal(writeStoredLessons(() => makeMemoryStorage(), tooMany, opts), 'invalid');

  const throwingGetter = () => {
    throw new Error('storage blocked');
  };
  assert.equal(readStoredLessons(throwingGetter, opts).status, 'unavailable');
  assert.equal(writeStoredLessons(throwingGetter, [], opts), 'unavailable');
  assert.equal(clearStoredLessons(throwingGetter), 'unavailable');
});

test('updateLessonTitleMarkdown escapes active Markdown in heading while preserving scientific < 5%', async () => {
  const { updateLessonTitleMarkdown } = await import('../src/ui/lesson-storage.js');
  const catalog = loadCatalog();
  const base = buildDraftSource(catalog, 'Base Title');

  const imgMd = updateLessonTitleMarkdown(base, '![evil](https://x.test/a.png)');
  const imgCheck = validateLessonImport(imgMd, catalog);
  assert.equal(imgCheck.ok, true, JSON.stringify(imgCheck.diagnostics));

  const ltMd = updateLessonTitleMarkdown(base, 'Value < 5% difference');
  const ltCheck = validateLessonImport(ltMd, catalog);
  assert.equal(ltCheck.ok, true, JSON.stringify(ltCheck.diagnostics));
  assert.match(ltMd, /# Value < 5% difference/);
});
