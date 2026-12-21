import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { SCENE_SNAPSHOT_VERSION } from '../src/lesson/scene-state.js';
import { buildLlmLessonPrompt } from '../src/ui/lesson-author-prompt.js';

const PACK_TEXT = readFileSync(new URL('../docs/LLM_LESSON_AUTHOR_PACK.md', import.meta.url), 'utf8');

test('buildLlmLessonPrompt prepends Schema v2 bootstrapping preamble and appends full normalized pack', () => {
  const prompt = buildLlmLessonPrompt(PACK_TEXT);

  assert.match(prompt, /Schema v2 reference pack below/);
  assert.match(prompt, new RegExp(`Snapshot v${SCENE_SNAPSHOT_VERSION}`));
  assert.match(prompt, /ask me for my topic, audience, and learning goals/i);
  assert.match(prompt, /status: draft/);
  assert.match(prompt, /Teach neuroscience in lesson prose/);
  assert.match(prompt, /\*\*Model & sources\*\*/);
  assert.match(prompt, /entityNotes/);
  assert.match(prompt, /In this lesson/);
  assert.match(prompt, /\[\[entity:region\.fg4\|FG4\]\]/);
  assert.match(prompt, /\[\[entity:region\.fg4:R\]\]/);
  assert.match(prompt, /autoLabelProse: true \| false/);
  assert.match(prompt, /priority: 1/);
  assert.match(prompt, /trigger: scroll \| click \| both/);
  assert.match(prompt, /group: <stableId>/);
  assert.match(prompt, /steps: \[\{ id, label, \.\.\.delta \}\]/);
  assert.match(prompt, /mode: loop \| once \| manual/);
  assert.match(prompt, /trigger: auto \| scroll \| click/);
  assert.match(prompt, /\.is-cascade-active/);
  assert.match(prompt, /no "cycle reset" flash/);
  assert.match(prompt, /selection\.secondary/);
  assert.match(prompt, /on visible bilateral hemispheres/);
  assert.match(prompt, /disjoint from primary selection \(selected\/emphasized\)/);
  assert.match(prompt, new RegExp(`outside canonical snapshot v${SCENE_SNAPSHOT_VERSION}`));
  assert.match(prompt, /all 157 Jülich-Brain v3\.0\.3 MPM regions/);
  assert.match(prompt, /display: isolate \| highlight/);
  assert.match(prompt, /contextOpacity/);
  assert.match(prompt, /combine: or \| and/);
  assert.match(prompt, /rules: \[\{ target, mode, setA, setB \}\]/);
  assert.match(prompt, /layer\.swm/);
  assert.match(prompt, /traveling-dot wavefront/);
  assert.match(prompt, /50\/50/);
  assert.match(prompt, /anchorMni/);
  assert.match(prompt, /surfacePatches/);
  assert.match(prompt, /streamlineHighlights/);
  assert.match(prompt, /normalAxis/);
  assert.match(prompt, /normalMinDot/);
  assert.match(prompt, /highlight \| disconnection/);
  assert.match(prompt, /visualOverlays/);
  assert.match(prompt, /surface: true/);
  assert.match(prompt, /1\.68×/);
  assert.match(prompt, /facing-direction filter/);
  assert.match(prompt, /mirrored R OR exception/);
  assert.match(prompt, /fidelity\.lesson-annotations/);
  assert.match(prompt, /src\/ui\/demos\//);
  assert.match(prompt, /methods-explorer/);
  assert.match(prompt, /cortical-column/);
  assert.match(prompt, /eye-optics-8ch/);
  assert.match(prompt, /retinotopic-v1-warp/);
  assert.match(prompt, /gabor-filter/);
  assert.match(prompt, /npm run validate:lesson -- <lesson\.md>/);
  assert.ok(prompt.includes('\n---\n\n# Brain Atlas — LLM Lesson Author Pack\n'));
  assert.ok(prompt.endsWith(`${PACK_TEXT.trimEnd()}\n`));
  assert.equal(prompt.includes('\r'), false);
  assert.equal(prompt.includes('__view'), false);
  assert.equal(prompt.includes('_brain-atlas/lifecycle'), false);
  assert.equal(prompt.includes('__lesson'), false);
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
