import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test from 'node:test';

import { checkLessons } from '../scripts/check-lessons.mjs';
import { parseCliArgs, validateLessonFile } from '../scripts/validate-lesson.mjs';
import {
  MAX_LESSON_SOURCE_BYTES,
  validateLessonImport,
} from '../src/ui/lesson-import.js';
import {
  MAX_LESSON_RASTER_BYTES,
  MAX_LESSON_SVG_BYTES,
} from '../src/ui/lesson-media-safety.js';
import { loadProductionCatalog } from './helpers/catalog.js';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));
const CLI_PATH = fileURLToPath(new URL('../scripts/validate-lesson.mjs', import.meta.url));
const VALID_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>';
// Minimal valid 1x1 PNG
const VALID_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex',
);

function runCli(args) {
  return spawnSync(process.execPath, [CLI_PATH, ...args], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  });
}

function makeLessonSource(visuals, { includeFidelity = true } = {}) {
  const visualYaml = visuals.length > 0
    ? [
      'visuals:',
      ...visuals.map((v) => [
        `  - id: ${v.id}`,
        '    type: image',
        `    asset: ${v.asset}`,
        `    alt: ${v.alt ?? `Alt for ${v.id}`}`,
        `    caption: ${v.caption ?? `Caption for ${v.id}`}`,
        `    credit: ${v.credit ?? 'Test fixture'}`,
      ].join('\n')),
    ].join('\n')
    : 'visuals: []';
  const fidelityLine = includeFidelity ? '\nfidelity: [fidelity.julich-regions]' : '';
  return `---
title: CLI validator fixture
schema: 2
status: draft
entryScene: overview
${visualYaml}
---

# CLI validator fixture

Fixture introduction.

\`\`\`atlas-scene
id: overview
visual: atlas
camera: home
show: [region.lgn]${fidelityLine}
controls: { mode: guided }
layout: dominant
\`\`\`

## Overview

Entry view.

\`\`\`atlas-scene
id: detail
visual: atlas
camera: home
show: [region.lgn]${fidelityLine}
controls: { mode: guided }
layout: split
\`\`\`

## Detail

Instructional scene.
`;
}

function lineOf(source, needle) {
  const lines = source.split('\n');
  const idx = lines.findIndex((line) => line.includes(needle));
  assert.notEqual(idx, -1, `expected needle in source: ${needle}`);
  return idx + 1;
}

function makeTempDir(t, prefix = 'brain-atlas-validate-') {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('parseCliArgs parses flags, --assets-dir=, --help, and rejects invalid arguments', () => {
  assert.deepEqual(parseCliArgs(['--help']), {
    ok: true, help: true, json: false, lessonPath: null, assetsDir: null,
  });
  assert.deepEqual(parseCliArgs(['-h']), {
    ok: true, help: true, json: false, lessonPath: null, assetsDir: null,
  });
  assert.deepEqual(parseCliArgs(['lesson.md', '--assets-dir', 'media', '--json']), {
    ok: true, help: false, json: true, lessonPath: 'lesson.md', assetsDir: 'media',
  });
  assert.deepEqual(parseCliArgs(['lesson.md', '--assets-dir=media/sub']), {
    ok: true, help: false, json: false, lessonPath: 'lesson.md', assetsDir: 'media/sub',
  });

  assert.equal(parseCliArgs([]).ok, false);
  assert.equal(parseCliArgs(['--unknown', 'lesson.md', '--json']).ok, false);
  assert.equal(parseCliArgs(['--unknown', 'lesson.md', '--json']).json, true);
  assert.equal(parseCliArgs(['lesson.md', '--assets-dir']).ok, false);
  assert.equal(parseCliArgs(['lesson.md', '--assets-dir=']).ok, false);
  assert.equal(parseCliArgs(['lesson.md', '--assets-dir', '--json']).ok, false);
  assert.equal(parseCliArgs(['a.md', 'b.md']).ok, false);
  assert.equal(parseCliArgs(['a.md', '--assets-dir', 'd1', '--assets-dir', 'd2']).ok, false);
});

test('1. valid checked-in lessons pass via CLI and --json', () => {
  for (const rel of ['src/lessons/retina-to-v1.md', 'src/lessons/face-recognition.md']) {
    const human = runCli([rel]);
    assert.equal(human.status, 0, human.stderr);
    assert.match(human.stdout, /^Lesson valid: "/);
    assert.equal(human.stderr, '');

    const jsonRes = runCli([rel, '--json']);
    assert.equal(jsonRes.status, 0, jsonRes.stdout + jsonRes.stderr);
    const payload = JSON.parse(jsonRes.stdout);
    assert.equal(payload.ok, true);
    assert.equal(payload.file, rel);
    assert.ok(payload.summary.title.length > 0);
    assert.ok(payload.assets.bundled.length > 0);
    assert.deepEqual(payload.assets.attached, []);
    assert.deepEqual(payload.diagnostics, []);
  }

  const help = runCli(['--help']);
  assert.equal(help.status, 0);
  assert.match(help.stdout, /Usage:/);
});

test('2. valid custom lesson with unbundled asset: passes with --assets-dir (exact path and unique basename)', (t) => {
  const dir = makeTempDir(t);
  const assetsDir = join(dir, 'assets');
  mkdirSync(join(assetsDir, 'lessons', 'custom'), { recursive: true });
  mkdirSync(join(assetsDir, 'misc'), { recursive: true });
  writeFileSync(join(assetsDir, 'lessons', 'custom', 'exact.svg'), VALID_SVG);
  writeFileSync(join(assetsDir, 'misc', 'by-base.png'), VALID_PNG);

  const lessonPath = join(dir, 'lesson.md');
  writeFileSync(lessonPath, makeLessonSource([
    { id: 'fig-exact', asset: 'lessons/custom/exact.svg' },
    { id: 'fig-base', asset: 'lessons/other/by-base.png' },
  ]));

  const res = runCli([lessonPath, `--assets-dir=${assetsDir}`, '--json']);
  assert.equal(res.status, 0, res.stdout + res.stderr);
  const payload = JSON.parse(res.stdout);
  assert.equal(payload.ok, true);
  assert.deepEqual(payload.assets.attached, [
    'lessons/custom/exact.svg',
    'lessons/other/by-base.png',
  ]);
  assert.deepEqual(payload.assets.bundled, []);
});

test('3. unbundled asset: without --assets-dir fails with import.visual.unbundled-asset and exact line', (t) => {
  const dir = makeTempDir(t);
  const source = makeLessonSource([
    { id: 'fig-missing', asset: 'lessons/custom/missing.svg' },
  ]);
  const lessonPath = join(dir, 'lesson.md');
  writeFileSync(lessonPath, source);

  const expectedLine = lineOf(source, 'lessons/custom/missing.svg');
  assert.ok(expectedLine > 1);

  const res = runCli([lessonPath, '--json']);
  assert.equal(res.status, 1);
  const payload = JSON.parse(res.stdout);
  assert.equal(payload.ok, false);
  assert.equal(payload.diagnostics.length, 1);
  assert.equal(payload.diagnostics[0].code, 'import.visual.unbundled-asset');
  assert.equal(payload.diagnostics[0].path, '/visuals/0/asset');
  assert.equal(payload.diagnostics[0].line, expectedLine);

  const human = runCli([lessonPath]);
  assert.equal(human.status, 1);
  assert.match(human.stderr, new RegExp(`:${expectedLine}:\\d+ import\\.visual\\.unbundled-asset /visuals/0/asset:`));
});

test('4. malicious SVGs in --assets-dir fail with import.asset.unsafe-svg and exact line', (t) => {
  const samples = [
    ['script.svg', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')],
    ['image-set.svg', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><rect mask="image-set(\'da&#9;ta:image/png;base64,AA==\' 1x)"/></svg>')],
    ['utf16.svg', Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(VALID_SVG, 'utf16le')])],
  ];

  for (const [name, content] of samples) {
    const dir = makeTempDir(t);
    const assetsDir = join(dir, 'assets');
    mkdirSync(assetsDir, { recursive: true });
    writeFileSync(join(assetsDir, name), content);

    const source = makeLessonSource([{ id: 'bad-fig', asset: `lessons/custom/${name}` }]);
    const lessonPath = join(dir, 'lesson.md');
    writeFileSync(lessonPath, source);
    const expectedLine = lineOf(source, `lessons/custom/${name}`);

    const res = runCli([lessonPath, '--assets-dir', assetsDir, '--json']);
    assert.equal(res.status, 1, `expected failure for ${name}`);
    const payload = JSON.parse(res.stdout);
    assert.equal(payload.ok, false);
    assert.equal(payload.diagnostics[0].code, 'import.asset.unsafe-svg', name);
    assert.equal(payload.diagnostics[0].path, '/visuals/0/asset', name);
    assert.equal(payload.diagnostics[0].line, expectedLine, name);
  }
});

test('5. oversized SVG, oversized PNG, and 0-byte file fail with expected codes and exact line', (t) => {
  const cases = [
    {
      name: 'huge.svg',
      data: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg"><!--${'a'.repeat(MAX_LESSON_SVG_BYTES + 16)}--></svg>`),
      code: 'import.asset.too-large',
    },
    {
      name: 'huge.png',
      data: Buffer.alloc(MAX_LESSON_RASTER_BYTES + 1, 0x42),
      code: 'import.asset.too-large',
    },
    {
      name: 'empty.png',
      data: Buffer.alloc(0),
      code: 'import.asset.empty',
    },
  ];

  for (const { name, data, code } of cases) {
    const dir = makeTempDir(t);
    const assetsDir = join(dir, 'assets');
    mkdirSync(assetsDir, { recursive: true });
    writeFileSync(join(assetsDir, name), data);

    const source = makeLessonSource([{ id: 'bad-size', asset: `lessons/custom/${name}` }]);
    const lessonPath = join(dir, 'lesson.md');
    writeFileSync(lessonPath, source);
    const expectedLine = lineOf(source, `lessons/custom/${name}`);

    const res = runCli([lessonPath, '--assets-dir', assetsDir, '--json']);
    assert.equal(res.status, 1, name);
    const payload = JSON.parse(res.stdout);
    assert.equal(payload.ok, false);
    assert.equal(payload.diagnostics[0].code, code, name);
    assert.equal(payload.diagnostics[0].path, '/visuals/0/asset', name);
    assert.equal(payload.diagnostics[0].line, expectedLine, name);
  }
});

test('6. symlink attacks (--assets-dir, file inside dir, subdir escape) fail with import.asset.symlink', (t) => {
  const dir = makeTempDir(t);
  const outside = makeTempDir(t, 'brain-atlas-outside-');
  writeFileSync(join(outside, 'escape.svg'), VALID_SVG);

  const source = makeLessonSource([{ id: 'sym', asset: 'lessons/custom/escape.svg' }]);
  const lessonPath = join(dir, 'lesson.md');
  writeFileSync(lessonPath, source);
  const expectedLine = lineOf(source, 'lessons/custom/escape.svg');

  // 6a. Symlinked --assets-dir itself
  const linkDir = join(dir, 'assets-link');
  symlinkSync(outside, linkDir);
  const resDir = runCli([lessonPath, '--assets-dir', linkDir, '--json']);
  assert.equal(resDir.status, 1);
  assert.equal(JSON.parse(resDir.stdout).diagnostics[0].code, 'import.asset.symlink');

  // 6b. Symlinked file inside --assets-dir
  const assetsWithFileLink = join(dir, 'assets-file-link');
  mkdirSync(join(assetsWithFileLink, 'lessons', 'custom'), { recursive: true });
  symlinkSync(join(outside, 'escape.svg'), join(assetsWithFileLink, 'lessons', 'custom', 'escape.svg'));
  const resFile = runCli([lessonPath, '--assets-dir', assetsWithFileLink, '--json']);
  assert.equal(resFile.status, 1);
  const fileDiag = JSON.parse(resFile.stdout).diagnostics[0];
  assert.equal(fileDiag.code, 'import.asset.symlink');
  assert.equal(fileDiag.line, expectedLine);
  assert.equal(fileDiag.path, '/visuals/0/asset');

  // 6c. Symlinked subdirectory (lessons -> /outside)
  const assetsWithSubdirLink = join(dir, 'assets-subdir-link');
  mkdirSync(assetsWithSubdirLink, { recursive: true });
  symlinkSync(outside, join(assetsWithSubdirLink, 'lessons'));
  const resSubdir = runCli([lessonPath, '--assets-dir', assetsWithSubdirLink, '--json']);
  assert.equal(resSubdir.status, 1);
  const subdirDiag = JSON.parse(resSubdir.stdout).diagnostics[0];
  assert.equal(subdirDiag.code, 'import.asset.symlink');
  assert.equal(subdirDiag.line, expectedLine);
  assert.equal(subdirDiag.path, '/visuals/0/asset');
});

test('7. ambiguous basename collision emits import.asset.ambiguous with NO duplicate unbundled-asset', (t) => {
  const dir = makeTempDir(t);
  const assetsDir = join(dir, 'assets');
  mkdirSync(join(assetsDir, 'a'), { recursive: true });
  mkdirSync(join(assetsDir, 'b'), { recursive: true });
  writeFileSync(join(assetsDir, 'a', 'fig.svg'), VALID_SVG);
  writeFileSync(join(assetsDir, 'b', 'fig.svg'), VALID_SVG);

  const source = makeLessonSource([{ id: 'ambig', asset: 'lessons/custom/fig.svg' }]);
  const lessonPath = join(dir, 'lesson.md');
  writeFileSync(lessonPath, source);
  const expectedLine = lineOf(source, 'lessons/custom/fig.svg');

  const res = runCli([lessonPath, '--assets-dir', assetsDir, '--json']);
  assert.equal(res.status, 1);
  const payload = JSON.parse(res.stdout);
  assert.equal(payload.ok, false);
  assert.deepEqual(payload.diagnostics.map((d) => d.code), ['import.asset.ambiguous']);
  assert.equal(payload.diagnostics[0].path, '/visuals/0/asset');
  assert.equal(payload.diagnostics[0].line, expectedLine);
});

test('8. invalid lesson markdown, missing/oversized/UTF-16 lesson file, and invalid CLI flag return valid --json errors', (t) => {
  const dir = makeTempDir(t);

  // Missing required fidelity
  const noFidelity = join(dir, 'no-fidelity.md');
  writeFileSync(noFidelity, makeLessonSource([], { includeFidelity: false }));
  const resNoFid = runCli([noFidelity, '--json']);
  assert.equal(resNoFid.status, 1);
  const payloadNoFid = JSON.parse(resNoFid.stdout);
  assert.equal(payloadNoFid.ok, false);
  assert.equal(payloadNoFid.diagnostics[0].code, 'import.presentation.invalid');

  // Invalid CLI flag (also verifies 1-based line/column)
  const resFlag = runCli(['--bogus', '--json']);
  assert.equal(resFlag.status, 1);
  const payloadFlag = JSON.parse(resFlag.stdout);
  assert.equal(payloadFlag.ok, false);
  assert.equal(payloadFlag.diagnostics[0].code, 'cli.args.invalid');
  assert.equal(payloadFlag.diagnostics[0].line, 1);
  assert.equal(payloadFlag.diagnostics[0].column, 1);

  // Directory instead of file
  const resDir = validateLessonFile(dir);
  assert.equal(resDir.ok, false);
  assert.equal(resDir.diagnostics[0].code, 'import.file.read');

  // Oversized lesson source
  const bigLesson = join(dir, 'big.md');
  writeFileSync(bigLesson, 'a'.repeat(MAX_LESSON_SOURCE_BYTES + 1));
  const resBig = validateLessonFile(bigLesson);
  assert.equal(resBig.ok, false);
  assert.equal(resBig.diagnostics[0].code, 'import.source.too-large');

  // UTF-16 lesson source
  const utf16Lesson = join(dir, 'utf16.md');
  writeFileSync(utf16Lesson, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('# Hi', 'utf16le')]));
  const resUtf16 = validateLessonFile(utf16Lesson);
  assert.equal(resUtf16.ok, false);
  assert.equal(resUtf16.diagnostics[0].code, 'import.file.encoding');
});

test('9. checkLessons rejects encoded/foreignObject malicious SVG via shared lesson-media-safety.js', (t) => {
  const root = makeTempDir(t, 'brain-atlas-check-lessons-');
  for (const dir of ['src/lessons', 'public/data', 'public/media/lessons', 'docs/lessons']) {
    mkdirSync(join(root, dir), { recursive: true });
  }
  const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
  for (const name of ['entities', 'fidelity', 'fibre_filter_presets', 'julich_regions']) {
    writeFileSync(join(root, `public/data/${name}.json`), read(`public/data/${name}.json`));
  }
  cpSync(new URL('../public/media/lessons/retina-to-v1', import.meta.url), join(root, 'public/media/lessons/retina-to-v1'), { recursive: true });
  cpSync(new URL('../LICENSE', import.meta.url), join(root, 'LICENSE'));
  const retinaMedia = JSON.parse(read('src/lessons/library.json')).find((entry) => entry.id === 'retina-to-v1').media;
  writeFileSync(join(root, 'src/lessons/library.json'), JSON.stringify([
    { id: 'one', license: 'AGPL-3.0-only', review: 'docs/lessons/retina-to-v1-validation.md', media: retinaMedia },
  ]));
  writeFileSync(join(root, 'src/lessons/one.md'), read('src/lessons/retina-to-v1.md'));
  writeFileSync(join(root, 'docs/lessons/retina-to-v1-validation.md'), 'Fixture review evidence.');

  const url = pathToFileURL(`${root}/`);
  assert.equal(checkLessons(url).library.length, 1);

  // Inject an SVG bypass that the old regex missed (<foreignObject> + entity-encoded URI)
  const targetSvg = join(root, 'public/media/lessons/retina-to-v1/early-vision-architecture.svg');
  writeFileSync(
    targetSvg,
    '<svg xmlns="http://www.w3.org/2000/svg"><foreignObject><div>hi</div></foreignObject><rect fill="&#x64;ata:image/png;base64,AA=="/></svg>',
  );
  assert.throws(() => checkLessons(url), /forbidden scripts|unsafe|SVG/i);

  // Inject UTF-16 BOM SVG
  writeFileSync(
    targetSvg,
    Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(VALID_SVG, 'utf16le')]),
  );
  assert.throws(() => checkLessons(url), /UTF-8/);
});

test('10. --assets-dir malicious SVG or symlink overriding a bundled asset fails closed', (t) => {
  const dir = makeTempDir(t);
  const outside = makeTempDir(t, 'brain-atlas-outside-');
  const retinaPath = fileURLToPath(new URL('../src/lessons/retina-to-v1.md', import.meta.url));
  const retinaSource = readFileSync(retinaPath, 'utf8');
  const expectedLine = lineOf(retinaSource, 'lessons/retina-to-v1/early-vision-architecture.svg');

  // 10a. Malicious SVG overriding bundled early-vision-architecture.svg
  const badAssetsDir = join(dir, 'bad-override');
  mkdirSync(join(badAssetsDir, 'lessons', 'retina-to-v1'), { recursive: true });
  writeFileSync(
    join(badAssetsDir, 'lessons', 'retina-to-v1', 'early-vision-architecture.svg'),
    '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
  );
  const resBad = runCli([retinaPath, '--assets-dir', badAssetsDir, '--json']);
  assert.equal(resBad.status, 1);
  const badPayload = JSON.parse(resBad.stdout);
  assert.equal(badPayload.ok, false);
  assert.equal(badPayload.diagnostics[0].code, 'import.asset.unsafe-svg');
  assert.equal(badPayload.diagnostics[0].line, expectedLine);
  assert.equal(badPayload.diagnostics[0].path, '/visuals/3/asset');

  // 10b. Symlink overriding bundled early-vision-architecture.svg
  writeFileSync(join(outside, 'early-vision-architecture.svg'), VALID_SVG);
  const symAssetsDir = join(dir, 'sym-override');
  mkdirSync(join(symAssetsDir, 'lessons', 'retina-to-v1'), { recursive: true });
  symlinkSync(
    join(outside, 'early-vision-architecture.svg'),
    join(symAssetsDir, 'lessons', 'retina-to-v1', 'early-vision-architecture.svg'),
  );
  const resSym = runCli([retinaPath, '--assets-dir', symAssetsDir, '--json']);
  assert.equal(resSym.status, 1);
  const symPayload = JSON.parse(resSym.stdout);
  assert.equal(symPayload.ok, false);
  assert.equal(symPayload.diagnostics[0].code, 'import.asset.symlink');
  assert.equal(symPayload.diagnostics[0].line, expectedLine);
  assert.equal(symPayload.diagnostics[0].path, '/visuals/3/asset');
  assert.equal(symPayload.diagnostics[0].column, 12);
});

test('11. CLI entry guards execute through direct symlinks and symlinked parent dirs', (t) => {
  const dir = makeTempDir(t, 'brain-atlas-cli-entry-');
  const linkScripts = join(dir, 'linked-scripts');
  symlinkSync(join(REPO_ROOT, 'scripts'), linkScripts);

  // validate-lesson.mjs via symlinked parent dir
  const resValParent = spawnSync(process.execPath, [join(linkScripts, 'validate-lesson.mjs'), join(dir, 'missing.md'), '--json'], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  });
  assert.equal(resValParent.status, 1);
  assert.equal(JSON.parse(resValParent.stdout).diagnostics[0].code, 'import.file.read');

  // validate-lesson.mjs via direct symlink
  const directLink = join(dir, 'validate-link.mjs');
  symlinkSync(CLI_PATH, directLink);
  const resValDirect = spawnSync(process.execPath, [directLink, join(dir, 'missing.md'), '--json'], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  });
  assert.equal(resValDirect.status, 1);
  assert.equal(JSON.parse(resValDirect.stdout).diagnostics[0].code, 'import.file.read');

  // check-lessons.mjs via symlinked parent dir against real repo check (must emit pass message, not empty stdout)
  const resCheckParent = spawnSync(process.execPath, [join(linkScripts, 'check-lessons.mjs')], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  });
  assert.equal(resCheckParent.status, 0);
  assert.match(resCheckParent.stdout, /Lesson check passed:/);
});

test('12. symlinked public/media, symlinked public, and invalid UTF-8 markdown fail closed', (t) => {
  const makeFixtureRoot = () => {
    const root = makeTempDir(t, 'brain-atlas-root-sym-');
    for (const dir of ['src/lessons', 'public/data', 'public/media/lessons', 'docs/lessons']) {
      mkdirSync(join(root, dir), { recursive: true });
    }
    const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
    for (const name of ['entities', 'fidelity', 'fibre_filter_presets', 'julich_regions']) {
      writeFileSync(join(root, `public/data/${name}.json`), read(`public/data/${name}.json`));
    }
    cpSync(new URL('../public/media/lessons/retina-to-v1', import.meta.url), join(root, 'public/media/lessons/retina-to-v1'), { recursive: true });
    cpSync(new URL('../LICENSE', import.meta.url), join(root, 'LICENSE'));
    const retinaMedia = JSON.parse(read('src/lessons/library.json')).find((entry) => entry.id === 'retina-to-v1').media;
    writeFileSync(join(root, 'src/lessons/library.json'), JSON.stringify([
      { id: 'one', license: 'AGPL-3.0-only', review: 'docs/lessons/retina-to-v1-validation.md', media: retinaMedia },
    ]));
    writeFileSync(join(root, 'src/lessons/one.md'), read('src/lessons/retina-to-v1.md'));
    writeFileSync(join(root, 'docs/lessons/retina-to-v1-validation.md'), 'Fixture review evidence.');
    return root;
  };

  // 12a. Symlinked public/media
  const rootMediaLink = makeFixtureRoot();
  const realMediaSibling = makeTempDir(t, 'brain-atlas-media-sibling-');
  cpSync(join(rootMediaLink, 'public/media'), realMediaSibling, { recursive: true });
  rmSync(join(rootMediaLink, 'public/media'), { recursive: true, force: true });
  symlinkSync(realMediaSibling, join(rootMediaLink, 'public/media'));
  const urlMediaLink = pathToFileURL(`${rootMediaLink}/`);
  assert.throws(() => checkLessons(urlMediaLink), /symlink/i);
  const valMediaLink = validateLessonFile(join(rootMediaLink, 'src/lessons/one.md'), { root: urlMediaLink });
  assert.equal(valMediaLink.ok, false);
  assert.equal(valMediaLink.diagnostics.every((d) => d.code === 'import.asset.symlink'), true);

  // 12b. Symlinked public root
  const rootPubLink = makeFixtureRoot();
  const realPubSibling = makeTempDir(t, 'brain-atlas-pub-sibling-');
  cpSync(join(rootPubLink, 'public'), realPubSibling, { recursive: true });
  rmSync(join(rootPubLink, 'public'), { recursive: true, force: true });
  symlinkSync(realPubSibling, join(rootPubLink, 'public'));
  const urlPubLink = pathToFileURL(`${rootPubLink}/`);
  assert.throws(() => checkLessons(urlPubLink), /symlink/i);
  const valPubLink = validateLessonFile(join(rootPubLink, 'src/lessons/one.md'), { root: urlPubLink });
  assert.equal(valPubLink.ok, false);
  assert.equal(valPubLink.diagnostics[0].code, 'import.asset.symlink');

  // 12c. checkLessons rejects NUL and invalid UTF-8 bytes in packaged Markdown
  const rootBadMd = makeFixtureRoot();
  const mdPath = join(rootBadMd, 'src/lessons/one.md');
  const origMd = readFileSync(mdPath);
  writeFileSync(mdPath, Buffer.concat([origMd, Buffer.from([0x00])]));
  assert.throws(() => checkLessons(pathToFileURL(`${rootBadMd}/`)), /UTF-8/);
  writeFileSync(mdPath, Buffer.concat([origMd, Buffer.from([0xff])]));
  assert.throws(() => checkLessons(pathToFileURL(`${rootBadMd}/`)), /UTF-8/);

  // 12d. Symlinked src/lessons directory fails closed in both checkLessons and validateLessonFile
  const rootLessonsLink = makeFixtureRoot();
  const realLessonsDir = join(rootLessonsLink, 'src/lessons-real');
  cpSync(join(rootLessonsLink, 'src/lessons'), realLessonsDir, { recursive: true });
  rmSync(join(rootLessonsLink, 'src/lessons'), { recursive: true, force: true });
  symlinkSync(realLessonsDir, join(rootLessonsLink, 'src/lessons'));
  const urlLessonsLink = pathToFileURL(`${rootLessonsLink}/`);
  assert.throws(() => checkLessons(urlLessonsLink), /symlink/i);
  const valLessonsLink = validateLessonFile(join(rootLessonsLink, 'src/lessons/one.md'), { root: urlLessonsLink });
  assert.equal(valLessonsLink.ok, false);
  assert.equal(valLessonsLink.diagnostics[0].code, 'import.asset.symlink');

  // 12e. External lesson file (including via symlink outside repo) remains supported
  const extDir = makeTempDir(t, 'brain-atlas-ext-lesson-');
  const extReal = join(extDir, 'real-lesson.md');
  const extLink = join(extDir, 'linked-lesson.md');
  writeFileSync(extReal, makeLessonSource([]));
  symlinkSync(extReal, extLink);
  const valExt = validateLessonFile(extLink);
  assert.equal(valExt.ok, true);

  // 12f. Symlinked ..draft.md under src/lessons/ fails closed (not treated as parent escape)
  const rootDotDot = makeFixtureRoot();
  const extRetinaCopy = join(extDir, 'retina-copy.md');
  writeFileSync(extRetinaCopy, readFileSync(new URL('../src/lessons/retina-to-v1.md', import.meta.url)));
  const dotDotLink = join(rootDotDot, 'src/lessons/..draft.md');
  symlinkSync(extRetinaCopy, dotDotLink);
  const valDotDot = validateLessonFile(dotDotLink, { root: pathToFileURL(`${rootDotDot}/`) });
  assert.equal(valDotDot.ok, false);
  assert.equal(valDotDot.diagnostics[0].code, 'import.asset.symlink');

  // 12g. file:// URL pointing to symlinked src/lessons/one.md fails closed before read
  const rootFileUrl = makeFixtureRoot();
  const onePath = join(rootFileUrl, 'src/lessons/one.md');
  rmSync(onePath, { force: true });
  symlinkSync(extRetinaCopy, onePath);
  const valFileUrl = validateLessonFile(pathToFileURL(onePath), { root: pathToFileURL(`${rootFileUrl}/`) });
  assert.equal(valFileUrl.ok, false);
  assert.equal(valFileUrl.diagnostics[0].code, 'import.asset.symlink');
});

test('13. mode-0111 searchable non-listable dir surfaces unsafe override and walk error', (t) => {
  const dir = makeTempDir(t, 'brain-atlas-mode0111-');
  const retinaPath = fileURLToPath(new URL('../src/lessons/retina-to-v1.md', import.meta.url));
  const retinaSource = readFileSync(retinaPath, 'utf8');
  const expectedLine = lineOf(retinaSource, 'lessons/retina-to-v1/early-vision-architecture.svg');

  const assetsDir = join(dir, 'assets');
  const lockedSubdir = join(assetsDir, 'lessons', 'retina-to-v1');
  mkdirSync(lockedSubdir, { recursive: true });
  writeFileSync(
    join(lockedSubdir, 'early-vision-architecture.svg'),
    '<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>',
  );
  chmodSync(lockedSubdir, 0o111);
  let res;
  try {
    res = runCli([retinaPath, '--assets-dir', assetsDir, '--json']);
  } finally {
    chmodSync(lockedSubdir, 0o755);
  }
  assert.equal(res.status, 1);
  const payload = JSON.parse(res.stdout);
  assert.equal(payload.ok, false);
  const unsafeDiag = payload.diagnostics.find((d) => d.code === 'import.asset.unsafe-svg');
  assert.ok(unsafeDiag, `expected import.asset.unsafe-svg, got ${JSON.stringify(payload.diagnostics)}`);
  assert.equal(unsafeDiag.line, expectedLine);
  assert.equal(unsafeDiag.column, 12);
  assert.equal(unsafeDiag.path, '/visuals/3/asset');

  // Unrelated mode-0111 directory still surfaces import.assets-dir.read instead of silent pass
  const dir2 = makeTempDir(t, 'brain-atlas-mode0111-other-');
  const lockedOther = join(dir2, 'hidden');
  mkdirSync(lockedOther, { recursive: true });
  chmodSync(lockedOther, 0o111);
  let resOther;
  try {
    resOther = runCli([retinaPath, '--assets-dir', dir2, '--json']);
  } finally {
    chmodSync(lockedOther, 0o755);
  }
  assert.equal(resOther.status, 1);
  const otherPayload = JSON.parse(resOther.stdout);
  assert.equal(otherPayload.ok, false);
  assert.ok(
    otherPayload.diagnostics.some((d) => d.code === 'import.assets-dir.read'),
    `expected import.assets-dir.read, got ${JSON.stringify(otherPayload.diagnostics)}`,
  );
});

test('14. trailing-space and backslash broken symlinks match shared normalization and fail closed', (t) => {
  const dir = makeTempDir(t, 'brain-atlas-symlink-norm-');
  const retinaPath = fileURLToPath(new URL('../src/lessons/retina-to-v1.md', import.meta.url));
  const retinaSource = readFileSync(retinaPath, 'utf8');
  const expectedLine = lineOf(retinaSource, 'lessons/retina-to-v1/early-vision-architecture.svg');

  // 14a. Trailing space in POSIX filename
  const assetsSpace = join(dir, 'space');
  mkdirSync(join(assetsSpace, 'x'), { recursive: true });
  symlinkSync('/nonexistent/target.svg', join(assetsSpace, 'x', 'early-vision-architecture.svg '));
  const resSpace = runCli([retinaPath, '--assets-dir', assetsSpace, '--json']);
  assert.equal(resSpace.status, 1);
  const spaceDiag = JSON.parse(resSpace.stdout).diagnostics[0];
  assert.equal(spaceDiag.code, 'import.asset.symlink');
  assert.equal(spaceDiag.line, expectedLine);
  assert.equal(spaceDiag.column, 12);
  assert.equal(spaceDiag.path, '/visuals/3/asset');

  // 14b. Literal backslash in POSIX filename
  const assetsBackslash = join(dir, 'backslash');
  mkdirSync(join(assetsBackslash, 'x'), { recursive: true });
  symlinkSync('/nonexistent/target.svg', join(assetsBackslash, 'x', 'sub\\early-vision-architecture.svg'));
  const resBs = runCli([retinaPath, '--assets-dir', assetsBackslash, '--json']);
  assert.equal(resBs.status, 1);
  const bsDiag = JSON.parse(resBs.stdout).diagnostics[0];
  assert.equal(bsDiag.code, 'import.asset.symlink');
  assert.equal(bsDiag.line, expectedLine);
  assert.equal(bsDiag.column, 12);
  assert.equal(bsDiag.path, '/visuals/3/asset');
});

test('15. checkLessons evaluates isPrivateSource on repo-relative paths inside .t3/worktrees checkouts', (t) => {
  const base = makeTempDir(t, 'brain-atlas-wt-check-');
  const root = join(base, '.t3', 'worktrees', 'check-lessons-rel');
  for (const dir of ['src/lessons', 'public/data', 'public/media/lessons', 'docs/lessons']) {
    mkdirSync(join(root, dir), { recursive: true });
  }
  const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
  for (const name of ['entities', 'fidelity', 'fibre_filter_presets', 'julich_regions']) {
    writeFileSync(join(root, `public/data/${name}.json`), read(`public/data/${name}.json`));
  }
  cpSync(new URL('../public/media/lessons/retina-to-v1', import.meta.url), join(root, 'public/media/lessons/retina-to-v1'), { recursive: true });
  cpSync(new URL('../LICENSE', import.meta.url), join(root, 'LICENSE'));
  const retinaMedia = JSON.parse(read('src/lessons/library.json')).find((entry) => entry.id === 'retina-to-v1').media;
  writeFileSync(join(root, 'src/lessons/library.json'), JSON.stringify([
    { id: 'one', license: 'AGPL-3.0-only', review: 'docs/lessons/retina-to-v1-validation.md', media: retinaMedia },
  ]));
  writeFileSync(join(root, 'src/lessons/one.md'), read('src/lessons/retina-to-v1.md'));
  writeFileSync(join(root, 'docs/lessons/retina-to-v1-validation.md'), 'Fixture review evidence.');

  assert.equal(checkLessons(pathToFileURL(`${root}/`)).library.length, 1);

  // A private filename/segment inside public/media/lessons/... must still fail closed.
  const privDir = join(root, 'public/media/lessons/retina-to-v1/data-local');
  mkdirSync(privDir, { recursive: true });
  writeFileSync(join(privDir, 'secret.svg'), VALID_SVG);
  const privLesson = read('src/lessons/retina-to-v1.md').replaceAll(
    'lessons/retina-to-v1/early-vision-architecture.svg',
    'lessons/retina-to-v1/data-local/secret.svg',
  );
  writeFileSync(join(root, 'src/lessons/one.md'), privLesson);
  assert.throws(() => checkLessons(pathToFileURL(`${root}/`)), /private source asset not allowed/i);
});

test('16. single-pass validateLessonFile matches validateLessonImport parity for missing and mixed assets', async (t) => {
  const catalog = await loadProductionCatalog();
  const dir = makeTempDir(t, 'brain-atlas-single-pass-');

  // 16a. Multiple missing assets (including duplicate asset path) match validateLessonImport diagnostics exactly
  const missingSource = makeLessonSource([
    { id: 'fig-a', asset: 'lessons/custom/missing-a.svg' },
    { id: 'fig-b', asset: 'lessons/custom/missing-a.svg' },
    { id: 'fig-c', asset: 'lessons/custom/missing-b.png' },
  ]);
  const missingPath = join(dir, 'missing-multi.md');
  writeFileSync(missingPath, missingSource);

  const cliMissing = validateLessonFile(missingPath);
  const directMissing = validateLessonImport(missingSource, catalog, { availableAssets: [] });
  assert.equal(cliMissing.ok, false);
  assert.equal(directMissing.ok, false);
  assert.deepEqual(cliMissing.diagnostics, directMissing.diagnostics);

  // 16b. Mixed valid lesson (bundled + attached + external HTTPS) matches validateLessonImport summary and asset lists
  const assetsDir = join(dir, 'assets');
  mkdirSync(join(assetsDir, 'lessons', 'custom'), { recursive: true });
  writeFileSync(join(assetsDir, 'lessons', 'custom', 'attached.svg'), VALID_SVG);

  const mixedSource = `---
title: Single-pass mixed visuals
schema: 2
status: draft
entryScene: overview
visuals:
  - id: fig-bundled
    type: image
    asset: lessons/retina-to-v1/early-vision-architecture.svg
    alt: Bundled SVG
    caption: Bundled caption
    credit: Brain Atlas
  - id: fig-attached
    type: image
    asset: lessons/custom/attached.svg
    alt: Attached SVG
    caption: Attached caption
    credit: Fixture
  - id: fig-external
    type: image
    src: https://example.org/visual.png
    alt: External PNG
    caption: External caption
    credit: External author
    source: https://example.org/reference
---

# Single-pass mixed visuals

Introduction.

\`\`\`atlas-scene
id: overview
visual: atlas
camera: home
show: [region.lgn]
fidelity: [fidelity.julich-regions]
controls: { mode: guided }
layout: dominant
\`\`\`

## Overview

Entry view.

\`\`\`atlas-scene
id: detail
visual: atlas
camera: home
show: [region.lgn]
fidelity: [fidelity.julich-regions]
controls: { mode: guided }
layout: split
\`\`\`

## Detail

Instructional scene.
`;
  const mixedPath = join(dir, 'mixed.md');
  writeFileSync(mixedPath, mixedSource);

  const cliMixed = validateLessonFile(mixedPath, { assetsDir });
  const directMixed = validateLessonImport(mixedSource, catalog, {
    availableAssets: [
      'lessons/retina-to-v1/early-vision-architecture.svg',
      'lessons/custom/attached.svg',
    ],
  });
  assert.equal(cliMixed.ok, true, JSON.stringify(cliMixed.diagnostics));
  assert.equal(directMixed.ok, true, JSON.stringify(directMixed.diagnostics));
  assert.deepEqual(cliMixed.summary, directMixed.value.summary);
  assert.deepEqual(cliMixed.assets, {
    bundled: ['lessons/retina-to-v1/early-vision-architecture.svg'],
    attached: ['lessons/custom/attached.svg'],
    externalHosts: ['example.org'],
  });
  assert.deepEqual(cliMixed.diagnostics, []);
});
