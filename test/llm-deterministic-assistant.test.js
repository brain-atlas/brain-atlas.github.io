import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { createLessonCatalog } from '../src/lesson/catalog.js';
import { applyExploreCommands, createAtlasExploreSnapshot } from '../src/ui/explore-session.js';
import { createAtlasCommandAgent } from '../src/llm/atlas-assistant.js';
import {
  DETERMINISTIC_EXPLAIN_PREFIX,
  DETERMINISTIC_MODEL_ID,
  DETERMINISTIC_VIEW_PREFIX,
  buildDeterministicExplanation,
  createDeterministicAssistantLlm,
  planDeterministicViewIntent,
} from '../src/llm/deterministic-assistant.js';
import { AI_DISCLOSURE_LABEL, streamGroundedExplanation } from '../src/llm/explainer.js';

const ROOT_DIR = fileURLToPath(new URL('..', import.meta.url));

function loadRealCatalog() {
  const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(ROOT_DIR, rel), 'utf8'));
  return createLessonCatalog(
    readJson('public/data/entities.json'),
    readJson('public/data/fidelity.json'),
    readJson('public/data/fibre_filter_presets.json'),
    readJson('public/data/julich_regions.json'),
  );
}

const CATALOG = loadRealCatalog();

test('deterministic assistant plans common Atlas view commands and applies safely with Undo', async () => {
  let current = createAtlasExploreSnapshot(CATALOG);
  const llm = createDeterministicAssistantLlm({
    getSnapshot: () => current,
    getCatalog: () => CATALOG,
  });
  const agent = createAtlasCommandAgent({
    getSnapshot: () => current,
    getCatalog: () => CATALOG,
    applyCommands: (cmds) => {
      current = applyExploreCommands(current, cmds, current.camera, CATALOG);
      return true;
    },
    restoreSnapshot: (snap) => {
      current = snap;
      return true;
    },
    canEditView: () => true,
  });

  // Concept focus: memory regions
  const memRes = await agent.plan(llm, 'Show memory regions');
  assert.equal(memRes.ok, true);
  assert.equal(memRes.applied, true);
  assert.equal(memRes.metrics?.modelId, DETERMINISTIC_MODEL_ID);
  assert.ok(memRes.explanation.startsWith(DETERMINISTIC_VIEW_PREFIX));
  assert.ok(current.visibility.entities.includes('layer.cortex'));

  // Cutaway
  const cutRes = await agent.plan(llm, 'Set cutaway to 40%');
  assert.equal(cutRes.ok, true);
  assert.equal(current.cutaway.position, 40);

  // Material transparency
  const matRes = await agent.plan(llm, 'Make the cortex more transparent');
  assert.equal(matRes.ok, true);
  assert.ok(current.material.tissueOpacity <= 0.25);

  // Undo restores cutaway=40
  const undoRes = await agent.undoLast();
  assert.equal(undoRes.ok, true);
  assert.equal(current.cutaway.position, 40);

  // Hide
  const hideRes = await agent.plan(llm, 'Hide optic radiation');
  assert.equal(hideRes.ok, true);
  assert.equal(current.visibility.entities.includes('pathway.optic-radiation'), false);

  // Camera
  const camRes = await agent.plan(llm, 'Show anterior view');
  assert.equal(camRes.ok, true);
  assert.equal(camRes.applied, true);

  // Playback pause
  const pauseRes = await agent.plan(llm, 'Pause animation');
  assert.equal(pauseRes.ok, true);
  assert.equal(current.playback.playing, false);

  // Left hemisphere focus (optic radiation uses global hemisphere mode)
  const hemiRes = await agent.plan(llm, 'Show left optic radiation');
  assert.equal(hemiRes.ok, true);
  assert.equal(current.hemispheres.global.L, true);
  assert.equal(current.hemispheres.global.R, false);

  // Already satisfied / no-op
  const noopRes = await agent.plan(llm, 'leave the view unchanged');
  assert.equal(noopRes.ok, true);
  assert.equal(noopRes.applied, false);
  assert.equal(noopRes.noChangeReason, 'already_satisfied');

  // Unrecognized request clarifies honestly without mutating scene
  const snapBefore = structuredClone(current);
  const clarifyRes = await agent.plan(llm, 'show the imaginary blorfaloon nucleus');
  assert.equal(clarifyRes.ok, true);
  assert.equal(clarifyRes.applied, false);
  assert.equal(clarifyRes.noChangeReason, 'clarify');
  assert.deepEqual(current, snapBefore);
});

test('planDeterministicViewIntent handles direct compound requests and never emits banned commands', () => {
  const snap = createAtlasExploreSnapshot(CATALOG);
  const res = planDeterministicViewIntent('Show V1 and set cutaway to 55%', {
    snapshot: snap,
    catalog: CATALOG,
  });
  assert.equal(res.intent.action, 'compound');
  assert.ok(res.intent.steps.some((s) => s.action === 'focus'));
  assert.ok(res.intent.steps.some((s) => s.action === 'cutaway' && s.position === 55));
  assert.equal(/scene\.replace|visual\.set|controls\.set|annotations\.set/.test(JSON.stringify(res)), false);
});

test('deterministic explanation streams grounded summary with fidelity caveats and AI disclosure', async () => {
  const snap = createAtlasExploreSnapshot(CATALOG);
  const llm = createDeterministicAssistantLlm({
    getSnapshot: () => snap,
    getCatalog: () => CATALOG,
  });

  const text = buildDeterministicExplanation({
    snapshot: snap,
    catalog: CATALOG,
    question: 'What about FFA?',
  });
  assert.ok(text.startsWith(DETERMINISTIC_EXPLAIN_PREFIX));
  assert.match(text, /FG4|FG2/i);
  assert.match(text, /schematic/i);
  assert.match(text, /mirrored/i);

  const streamed = await streamGroundedExplanation(llm, {
    snapshot: snap,
    catalog: CATALOG,
    question: 'Explain this view',
  });
  assert.equal(streamed.disclosure, AI_DISCLOSURE_LABEL);
  assert.equal(streamed.metrics?.modelId, DETERMINISTIC_MODEL_ID);
  assert.ok(streamed.text.startsWith(DETERMINISTIC_EXPLAIN_PREFIX));
});
