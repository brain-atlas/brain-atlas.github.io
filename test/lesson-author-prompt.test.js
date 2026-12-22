import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { ANTERIOR_SUBPART_IDS, LESSON_SCHEMA_VERSION } from '../src/lesson/index.js';
import { SCENE_SNAPSHOT_VERSION } from '../src/lesson/scene-state.js';
import { buildLlmLessonPrompt } from '../src/ui/lesson-author-prompt.js';
import { loadProductionCatalog, readRepoJson } from './helpers/catalog.js';

const PACK_TEXT = readFileSync(new URL('../docs/LLM_LESSON_AUTHOR_PACK.md', import.meta.url), 'utf8');
const PRODUCTION_CATALOG = await loadProductionCatalog();
const JULICH_MANIFEST = readRepoJson('public/data/julich_regions.json');

const SUPPORTED_DEMO_KINDS = Object.freeze([
  'receptive-field',
  'visual-field-lesion',
  'image-flip',
  'composite-face',
  'methods-explorer',
  'cortical-column',
  'eye-optics-8ch',
  'retinotopic-v1-warp',
  'gabor-filter',
]);

test('buildLlmLessonPrompt preserves schema/snapshot contracts, authoring invariants, and embeds normalized pack', () => {
  const prompt = buildLlmLessonPrompt(PACK_TEXT);
  const separator = '\n---\n\n';
  const sepIndex = prompt.indexOf(separator);
  assert.ok(sepIndex > 0, 'prompt must prepend a non-empty preamble separated by ---');

  const preamble = prompt.slice(0, sepIndex);
  const embeddedPack = prompt.slice(sepIndex + separator.length);

  // Version, lifecycle, and normalized pack embedding invariants
  assert.ok(preamble.includes(`Schema v${LESSON_SCHEMA_VERSION}`));
  assert.ok(preamble.includes(`Snapshot v${SCENE_SNAPSHOT_VERSION}`));
  assert.ok(preamble.includes('status: draft'));
  assert.equal(embeddedPack, `${PACK_TEXT.trimEnd()}\n`);
  assert.equal(prompt.includes('\r'), false);

  // Dynamic live-catalog region count (no hardcoded magic count)
  assert.ok(
    preamble.includes(String(JULICH_MANIFEST.regions.length)),
    `preamble must reflect live Jülich region count (${JULICH_MANIFEST.regions.length})`,
  );

  // Core Schema v2 authoring surfaces and all supported demo kinds
  for (const featureToken of [
    'entityNotes',
    'autoLabelProse',
    'atlas-cue',
    'cascade',
    'selection.secondary',
    'fibreFilter',
    'surfacePatches',
    'streamlineHighlights',
    'visualOverlays',
    'atlas-demo',
  ]) {
    assert.ok(preamble.includes(featureToken), `preamble missing authoring surface: ${featureToken}`);
  }
  for (const demoKind of SUPPORTED_DEMO_KINDS) {
    assert.ok(preamble.includes(demoKind), `preamble missing supported demo kind: ${demoKind}`);
  }

  // Scientific honesty, separation of prose vs Model & sources, and required fidelity disclosures
  assert.ok(preamble.includes('Model & sources'));
  assert.ok(preamble.includes('layer.swm') && /zero-mean/i.test(preamble));
  assert.match(
    preamble,
    /\bmirror(?:ed|ing)?\b[^.\n]*\b(?:right(?:\s+side)?\s+optic[- ]radiation|r\s+or)\b|\b(?:right(?:\s+side)?\s+optic[- ]radiation|r\s+or)\b[^.\n]*\bmirror(?:ed|ing)?\b/i,
    'preamble must associate mirroring with the right optic radiation',
  );
  assert.doesNotMatch(
    preamble,
    /\bmirror(?:ed|ing)?\b[^.\n]*\b(?:left(?:\s+side)?\s+optic[- ]radiation|l\s+or)\b|\b(?:left(?:\s+side)?\s+optic[- ]radiation|l\s+or)\b[^.\n]*\bmirror(?:ed|ing)?\b/i,
    'preamble must not associate mirroring with the left optic radiation',
  );
  const associationLines = preamble
    .split('\n')
    .filter((line) => /\bassociation[- ]?(?:tract|impulse)s?\b/i.test(line));
  assert.ok(associationLines.length > 0, 'preamble must describe association-tract direction');
  assert.ok(
    associationLines.some((line) => /\b50\/50\b/.test(line)),
    'preamble must state 50/50 association-tract polarity',
  );
  for (const line of associationLines) {
    for (const ratioMatch of line.matchAll(/\b(\d+\/\d+)\b/g)) {
      assert.equal(
        ratioMatch[1],
        '50/50',
        `association-tract guidance must not contradict 50/50 polarity (found ${ratioMatch[1]} in: ${line})`,
      );
    }
  }
  for (const fidelityId of [
    'fidelity.lesson-annotations',
    'fidelity.chronometric-cascade',
    'fidelity.lesson-demos',
  ]) {
    assert.ok(preamble.includes(fidelityId), `preamble missing fidelity requirement: ${fidelityId}`);
  }

  // Security guardrails: no raw HTML/YAML anchors, no eval/unsafe advice, no internal debug/lifecycle hooks
  assert.match(
    preamble,
    /\b(?:do not|don't|never|avoid|no)\b(?:(?!\bbut\b)[^.\n,;])*\braw\s+html\b/i,
    'preamble must prohibit raw HTML',
  );
  assert.match(
    preamble,
    /\b(?:do not|don't|never|avoid|no)\b(?:(?!\bbut\b)[^.\n,;])*\byaml\s+anchors?(?:\/aliases)?\b/i,
    'preamble must prohibit YAML anchors/aliases',
  );
  assert.doesNotMatch(
    preamble,
    /\b(?:always|must|should)\s+use\b[^.\n]*\b(?:raw\s+html|yaml\s+anchors?(?:\/aliases)?)\b/i,
    'preamble must not recommend raw HTML or YAML anchors/aliases',
  );
  assert.equal(/\beval\s*\(|new Function\b|innerHTML\b/i.test(preamble), false);
  for (const forbiddenHook of ['__view', '__lesson', '_brain-atlas/lifecycle']) {
    assert.equal(prompt.includes(forbiddenHook), false, `prompt must not leak internal hook: ${forbiddenHook}`);
  }

  // No hallucinated catalog-like IDs in the preamble (full dotted IDs, strip only valid terminal :L/:R)
  const validIds = new Set([
    ...PRODUCTION_CATALOG.entityIds,
    ...PRODUCTION_CATALOG.inspectableIds,
    ...PRODUCTION_CATALOG.fidelityIds,
    ...PRODUCTION_CATALOG.fibreFilterPresetIds,
    ...PRODUCTION_CATALOG.fibreFilterSelectorIds,
    ...ANTERIOR_SUBPART_IDS,
  ]);
  const tokenRe = /(?<![a-z0-9_.-])((?:region|tract|layer|pathway|landmark|fidelity|fibre-filter|endpoint|anterior)\.[a-z0-9][a-z0-9._:-]*)/gi;
  const unknown = [];
  for (const match of preamble.matchAll(tokenRe)) {
    const id = match[1].replace(/[.:]+$/, '').replace(/:[LR]$/, '');
    if (!validIds.has(id)) unknown.push(id);
  }
  assert.deepEqual(
    [...new Set(unknown)],
    [],
    `prompt preamble cites unknown catalog ID(s): ${[...new Set(unknown)].join(', ')}`,
  );
});

test('buildLlmLessonPrompt normalizes CRLF and CR line endings', () => {
  const prompt = buildLlmLessonPrompt('Line 1\r\nLine 2\rLine 3   \r\n\r\n');

  assert.equal(prompt.includes('\r'), false);
  assert.ok(prompt.endsWith('\n---\n\nLine 1\nLine 2\nLine 3\n'));
});

test('buildLlmLessonPrompt rejects empty or non-string input', () => {
  for (const invalid of ['', '   \n\t  ', null, undefined, 42, {}]) {
    assert.throws(() => buildLlmLessonPrompt(invalid), TypeError);
  }
});
