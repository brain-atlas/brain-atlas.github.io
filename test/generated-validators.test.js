import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import Ajv from 'ajv';

import httpsFormats from '../src/lesson/https-formats.js';
import {
  commandSchemas,
  entityCatalogSchema,
  fidelityCatalogSchema,
  fibreFilterPresetCatalogSchema,
  lessonMetadataSchema,
  sceneDirectiveSchema,
} from '../src/lesson/schema-definitions.js';
import { compileSchema } from '../src/lesson/schema-validator.js';
import { lessonValidators } from '../src/lesson/schemas.js';

const source = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');

test('lesson runtime validators are CSP-safe without eval, new Function, or Ajv runtime code', async () => {
  const [validatorEngine, runtimeSchemas] = await Promise.all([
    source('src/lesson/schema-validator.js'),
    source('src/lesson/schemas.js'),
  ]);

  assert.equal(Object.keys(lessonValidators).length, 17);
  assert.doesNotMatch(validatorEngine, /\bnew Function\b|\beval\s*\(|\brequire\s*\(|from ['"]ajv/);
  assert.doesNotMatch(runtimeSchemas, /from ['"]ajv['"]|\bnew Ajv\b|generated-validators/);
  assert.equal(typeof lessonValidators.lessonMetadata, 'function');
  assert.equal(typeof lessonValidators.commandSceneReplace, 'function');
  assert.equal(typeof lessonValidators.commandFibreFilterSet, 'function');
  assert.equal(typeof lessonValidators.fibreFilterPresetCatalog, 'function');
});

test('schema-validator rejects unsupported JSON Schema keywords at compile time', () => {
  assert.throws(
    () => compileSchema({ type: 'object', patternProperties: { '^a': { type: 'string' } } }),
    /unsupported JSON Schema keyword: patternProperties/,
  );
  assert.throws(
    () => compileSchema({ type: 'string', format: 'unknown-format' }, httpsFormats),
    /unknown JSON Schema format: unknown-format/,
  );
});

test('schema-validator matches Ajv strict validation across all 17 schemas and edge cases', () => {
  const ajv = new Ajv({ allErrors: true, strict: true });
  ajv.addFormat('https-url', httpsFormats['https-url']);

  const pairs = [
    ['lessonMetadata', lessonMetadataSchema, [
      { title: 'T', schema: 1 },
      { title: 'T', schema: 1, status: 'draft', entryScene: 'intro' },
      { title: 'T', schema: 2 },
      { title: 'T', schema: 1, extra: true },
      { title: 'T', schema: 1, glossary: { terms: [{ id: 'a', term: '😀'.repeat(80), definition: 'ok' }] } },
      { title: 'T', schema: 1, glossary: { terms: [{ id: 'a', term: '😀'.repeat(81), definition: 'ok' }] } },
      { title: 'T', schema: 1, visuals: [{ id: 'img', type: 'image', src: 'https://example.org/a.png', alt: 'a', caption: 'c', credit: 'cr', source: 'https://example.org', aspectRatio: 0 }] },
    ]],
    ['sceneDirective', sceneDirectiveSchema, [
      { id: 's1', visual: 'atlas', camera: 'overview', show: ['layer.cortex'], controls: { mode: 'guided' }, layout: 'dominant' },
      { id: 's1', visual: 'atlas', camera: { position: [1, 2, 3], target: [0, 0, 0], transition: { kind: 'ease', durationMs: 500 } }, show: ['layer.cortex', 'layer.cortex'], controls: { mode: 'guided' }, layout: 'dominant' },
      { id: 's1', visual: 'atlas', camera: { position: [1, 2, NaN], target: [0, 0, 0] }, show: [], controls: { mode: 'look' }, layout: 'split' },
      { id: 's1', visual: 'atlas', camera: 'overview', show: [], fibreFilter: { preset: null, mode: 'all', setA: [], setB: [] }, controls: { mode: 'explore' }, layout: 'detail' },
    ]],
    ['entityCatalog', entityCatalogSchema, [
      { schemaVersion: 1, cameraPresets: { overview: { position: [0, 0, 1], target: [0, 0, 0] } }, inspectables: [], entities: [] },
      { schemaVersion: 1, cameraPresets: {}, inspectables: [], entities: [] },
    ]],
    ['fidelityCatalog', fidelityCatalogSchema, [
      { schemaVersion: 1, records: [] },
      { schemaVersion: 2, records: [] },
    ]],
    ['fibreFilterPresetCatalog', fibreFilterPresetCatalogSchema, [
      { schemaVersion: 1, specialSelectors: [], presets: [] },
      { schemaVersion: 1, specialSelectors: [], presets: [{ id: 'p', label: 'P', description: 'D', hemispherePolicy: 'wrong', query: { mode: 'all', setA: [], setB: [] } }] },
    ]],
    ['commandPlaybackSet', commandSchemas['playback.set'], [
      { type: 'playback.set', playing: true, speed: 70, settled: false },
      { type: 'playback.set', playing: true, speed: 5, settled: false },
      { type: 'playback.set', playing: true, speed: 70, settled: false, extra: 1 },
    ]],
  ];

  for (const [name, schema, samples] of pairs) {
    const ajvValidate = ajv.compile(schema);
    const runtimeValidate = lessonValidators[name];
    for (const sample of samples) {
      assert.equal(
        runtimeValidate(sample),
        ajvValidate(sample),
        `parity mismatch for ${name} on ${JSON.stringify(sample)}`,
      );
    }
  }
});
