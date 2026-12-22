import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test from 'node:test';

import { ANTERIOR_SUBPART_IDS } from '../src/lesson/index.js';
import { validateLessonImport } from '../src/ui/lesson-import.js';
import {
  MAX_AUTHOR_PACK_BYTES,
  renderAuthorPack,
  runAuthorPackCli,
} from '../scripts/generate-author-pack.mjs';
import { loadProductionCatalog, readRepoJson } from './helpers/catalog.js';

const ROOT = new URL('../', import.meta.url);
const PACK_URL = new URL('docs/LLM_LESSON_AUTHOR_PACK.md', ROOT);
const SCRIPT_PATH = fileURLToPath(new URL('scripts/generate-author-pack.mjs', ROOT));
const PRODUCTION_CATALOG = await loadProductionCatalog();

test('docs/LLM_LESSON_AUTHOR_PACK.md matches renderAuthorPack() byte-for-byte and stays within size limit', () => {
  assert.equal(MAX_AUTHOR_PACK_BYTES, 50 * 1024);
  const generated = renderAuthorPack(ROOT);
  const secondRun = renderAuthorPack(ROOT);
  assert.equal(generated, secondRun, 'renderAuthorPack() must be deterministic');
  assert.equal(generated.includes('\r'), false, 'author pack must use LF line endings only');

  const generatedBytes = Buffer.from(generated, 'utf8');
  const existingBytes = readFileSync(PACK_URL);
  assert.ok(
    existingBytes.byteLength <= MAX_AUTHOR_PACK_BYTES,
    `author pack exceeds ${MAX_AUTHOR_PACK_BYTES} bytes (${existingBytes.byteLength} bytes)`,
  );
  assert.equal(
    existingBytes.equals(generatedBytes),
    true,
    'docs/LLM_LESSON_AUTHOR_PACK.md drifted; run node scripts/generate-author-pack.mjs',
  );
  assert.equal(
    fileURLToPath(PACK_URL).includes('/public/'),
    false,
    'author pack must remain strictly outside public/',
  );
  const rootReal = realpathSync(fileURLToPath(ROOT));
  const docsPath = join(rootReal, 'docs');
  const packPath = join(docsPath, 'LLM_LESSON_AUTHOR_PACK.md');
  assert.equal(lstatSync(docsPath).isSymbolicLink(), false, 'docs/ must not be a symlink');
  assert.equal(lstatSync(packPath).isSymbolicLink(), false, 'author pack must not be a symlink');
  assert.equal(
    realpathSync(packPath).startsWith(join(rootReal, 'docs') + sep),
    true,
    'author pack must resolve inside docs/',
  );
});

test('author pack contains every live catalog, preset, subpart, fidelity, and glossary ID', () => {
  const packText = readFileSync(PACK_URL, 'utf8');
  const entityManifest = readRepoJson('public/data/entities.json');
  const fidelityManifest = readRepoJson('public/data/fidelity.json');
  const fibreFilterManifest = readRepoJson('public/data/fibre_filter_presets.json');
  const julichManifest = readRepoJson('public/data/julich_regions.json');
  const glossaryEntries = readRepoJson('src/lesson/glossary.json');

  const cameraPresetCount = Object.keys(entityManifest.cameraPresets).length;
  const optionalRegionCount = julichManifest.regions
    .filter((region) => region.catalogStatus === 'atlas-available').length;
  const inspectableOnlyCount = PRODUCTION_CATALOG.inspectableIds
    .filter((id) => !Object.hasOwn(PRODUCTION_CATALOG.entitiesById, id)).length;

  assert.ok(entityManifest.entities.length > 0);
  assert.ok(cameraPresetCount > 0);
  assert.ok(julichManifest.regions.length > 0);
  assert.ok(fibreFilterManifest.presets.length > 0);
  assert.ok(fibreFilterManifest.specialSelectors.length > 0);
  assert.ok(fidelityManifest.records.length > 0);
  assert.ok(glossaryEntries.length > 0);
  assert.ok(ANTERIOR_SUBPART_IDS.length > 0);

  assert.ok(packText.includes(`### 5.1 Camera Presets (${cameraPresetCount})`));
  assert.ok(packText.includes(`### 5.2 Anterior Subpart IDs (${ANTERIOR_SUBPART_IDS.length}) & Inspectable-Only Landmarks (${inspectableOnlyCount})`));
  assert.ok(packText.includes(`### 5.3 Base Entities (${entityManifest.entities.length}:`));
  assert.ok(packText.includes(`### 5.4 Optional Jülich Regions (${optionalRegionCount}, loaded on request)`));
  assert.ok(packText.includes(`### 5.5 Fibre Filter Presets (${fibreFilterManifest.presets.length}) & Special Selectors (${fibreFilterManifest.specialSelectors.length})`));
  assert.ok(packText.includes(`### 5.6 Curated Fidelity Records (${fidelityManifest.records.length})`));
  assert.ok(packText.includes(`### 5.7 Built-In Global Glossary Entries (${glossaryEntries.length})`));

  for (const entity of entityManifest.entities) {
    assert.ok(packText.includes(`\`${entity.id}\``), `missing base entity ID: ${entity.id}`);
  }
  for (const presetId of Object.keys(entityManifest.cameraPresets)) {
    assert.ok(packText.includes(`\`${presetId}\``), `missing camera preset ID: ${presetId}`);
  }
  for (const region of julichManifest.regions) {
    assert.ok(packText.includes(`\`${region.entityId}\``), `missing Jülich region ID: ${region.entityId}`);
  }
  for (const preset of fibreFilterManifest.presets) {
    assert.ok(packText.includes(`\`${preset.id}\``), `missing fibreFilter preset ID: ${preset.id}`);
  }
  for (const selector of fibreFilterManifest.specialSelectors) {
    assert.ok(packText.includes(`\`${selector.id}\``), `missing fibreFilter selector ID: ${selector.id}`);
  }
  for (const record of fidelityManifest.records) {
    assert.ok(packText.includes(`\`${record.id}\``), `missing fidelity ID: ${record.id}`);
  }
  for (const entry of glossaryEntries) {
    assert.ok(packText.includes(`\`${entry.id}\``), `missing glossary ID: ${entry.id}`);
  }
  const catalog = PRODUCTION_CATALOG;
  for (const inspectableId of catalog.inspectableIds) {
    assert.ok(packText.includes(`\`${inspectableId}\``), `missing inspectable ID: ${inspectableId}`);
  }
  assert.ok(
    packText.includes(`${catalog.inspectableIds.length} inspectables`),
    `expected dynamic inspectable count (${catalog.inspectableIds.length}) in author pack`,
  );
  const section53Match = packText.match(/### 5\.3 Base Entities[\s\S]*?(?=\n### 5\.4)/);
  assert.ok(section53Match, 'expected Section 5.3 Base Entities table');
  const inspectSet = new Set(catalog.inspectableIds);
  const landmarkOwners = new Set(
    catalog.inspectableIds
      .filter((id) => !Object.hasOwn(catalog.entitiesById, id))
      .map((id) => catalog.inspectablesById[id].entity),
  );
  const cardByEntity = new Map();
  for (const line of section53Match[0].split('\n')) {
    const row = line.match(/^\| `([^`]+)` \| [^|]+ \| `[^`]+` \| `(yes|landmarks|no)` \| `[^`]+` \|$/);
    if (row) cardByEntity.set(row[1], row[2]);
  }
  assert.equal(cardByEntity.size, entityManifest.entities.length, 'every base entity must appear once in Section 5.3 with a Card column');
  const noCardIds = [];
  const landmarkOwnerIds = [];
  for (const entity of entityManifest.entities) {
    const expected = inspectSet.has(entity.id)
      ? 'yes'
      : landmarkOwners.has(entity.id)
        ? 'landmarks'
        : 'no';
    assert.equal(cardByEntity.get(entity.id), expected, `unexpected Card status for ${entity.id}`);
    if (expected === 'no') noCardIds.push(entity.id);
    if (expected === 'landmarks') landmarkOwnerIds.push(entity.id);
  }
  const expectedLandmarkOwners = [...landmarkOwners].sort();
  const expectedNoCardIds = entityManifest.entities
    .filter((entity) => !inspectSet.has(entity.id) && !landmarkOwners.has(entity.id))
    .map((entity) => entity.id)
    .sort();
  assert.deepEqual(landmarkOwnerIds.sort(), expectedLandmarkOwners);
  assert.deepEqual(noCardIds.sort(), expectedNoCardIds);
  for (const subpartId of ANTERIOR_SUBPART_IDS) {
    assert.ok(packText.includes(`\`${subpartId}\``), `missing anterior subpart ID: ${subpartId}`);
  }
});

test('embedded minimal valid lesson template passes validateLessonImport()', () => {
  const packText = readFileSync(PACK_URL, 'utf8');
  const match = packText.match(/````markdown\n([\s\S]*?)\n````/);
  assert.ok(match, 'expected embedded minimal lesson template fenced block');

  const result = validateLessonImport(match[1], PRODUCTION_CATALOG);
  assert.equal(result.ok, true, `template failed validation: ${JSON.stringify(result.diagnostics)}`);
});

test('CLI --check exits 0 and rejects unknown flags', () => {
  const stdout = execFileSync(process.execPath, [SCRIPT_PATH, '--check'], {
    cwd: fileURLToPath(ROOT),
    encoding: 'utf8',
  });
  assert.match(stdout, /Author pack check passed/);

  assert.throws(
    () => execFileSync(process.execPath, [SCRIPT_PATH, '--bogus'], {
      cwd: fileURLToPath(ROOT),
      encoding: 'utf8',
      stdio: 'pipe',
    }),
    (error) => error.status === 1 && /Unknown argument: --bogus/.test(error.stderr),
  );
});

test('generator refuses symlinked output file and symlinked docs/ directory', (t) => {
  const makeTempRepo = () => {
    const root = mkdtempSync(join(tmpdir(), 'brain-atlas-pack-sym-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    mkdirSync(join(root, 'docs'), { recursive: true });
    mkdirSync(join(root, 'public', 'data'), { recursive: true });
    mkdirSync(join(root, 'src', 'lesson'), { recursive: true });
    for (const name of ['entities', 'fidelity', 'fibre_filter_presets', 'julich_regions']) {
      cpSync(new URL(`../public/data/${name}.json`, import.meta.url), join(root, `public/data/${name}.json`));
    }
    cpSync(new URL('../src/lesson/glossary.json', import.meta.url), join(root, 'src/lesson/glossary.json'));
    return root;
  };

  // Symlinked output file pointing into public/
  const rootFileLink = makeTempRepo();
  const sentinelPublic = join(rootFileLink, 'public', 'temp.md');
  symlinkSync(sentinelPublic, join(rootFileLink, 'docs', 'LLM_LESSON_AUTHOR_PACK.md'));
  assert.throws(
    () => runAuthorPackCli(['node', 'generate-author-pack.mjs'], pathToFileURL(`${rootFileLink}/`)),
    /symbolic link/i,
  );
  assert.equal(existsSync(sentinelPublic), false, 'must not create file through symlink into public/');
  assert.throws(
    () => runAuthorPackCli(['node', 'generate-author-pack.mjs', '--check'], pathToFileURL(`${rootFileLink}/`)),
    /symbolic link/i,
  );

  // Symlinked docs/ directory pointing to public/
  const rootDocsLink = makeTempRepo();
  rmSync(join(rootDocsLink, 'docs'), { recursive: true, force: true });
  symlinkSync(join(rootDocsLink, 'public'), join(rootDocsLink, 'docs'));
  assert.throws(
    () => runAuthorPackCli(['node', 'generate-author-pack.mjs'], pathToFileURL(`${rootDocsLink}/`)),
    /symbolic link/i,
  );
  assert.equal(
    existsSync(join(rootDocsLink, 'public', 'LLM_LESSON_AUTHOR_PACK.md')),
    false,
    'must not create pack inside symlinked docs/ pointing to public/',
  );
});

test('CLI executes --check via symlinked script path and reports drift', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'brain-atlas-pack-entry-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const linkedScripts = join(dir, 'linked-scripts');
  symlinkSync(join(fileURLToPath(ROOT), 'scripts'), linkedScripts);

  const res = spawnSync(process.execPath, [join(linkedScripts, 'generate-author-pack.mjs'), '--check'], {
    cwd: fileURLToPath(ROOT),
    encoding: 'utf8',
  });
  assert.equal(res.status, 0);
  assert.match(res.stdout, /Author pack check passed/);
});

test('every catalog-like ID token cited in docs/LLM_LESSON_AUTHOR_PACK.md exists in live catalogs', () => {
  const packText = readFileSync(PACK_URL, 'utf8');
  const catalog = PRODUCTION_CATALOG;
  const validIds = new Set([
    ...catalog.entityIds,
    ...catalog.inspectableIds,
    ...catalog.fidelityIds,
    ...catalog.fibreFilterPresetIds,
    ...catalog.fibreFilterSelectorIds,
    ...ANTERIOR_SUBPART_IDS,
  ]);
  const tokenRe = /`((?:region|tract|layer|pathway|landmark|fidelity|fibre-filter|endpoint|anterior)\.[a-z0-9][a-z0-9._:-]*)`/gi;
  const unknown = [];
  for (const match of packText.matchAll(tokenRe)) {
    const id = match[1].replace(/[.:]+$/, '').replace(/:[LR]$/, '');
    if (!validIds.has(id)) unknown.push(id);
  }
  assert.deepEqual(
    [...new Set(unknown)],
    [],
    `author pack cites unknown catalog ID(s): ${[...new Set(unknown)].join(', ')}`,
  );
});
