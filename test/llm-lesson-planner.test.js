import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { createLessonCatalog } from '../src/lesson/catalog.js';
import { applySceneCommands } from '../src/lesson/commands.js';
import { entityEffectiveHemispheres } from '../src/shared/utils.js';
import { createAtlasCommandAgent } from '../src/llm/atlas-assistant.js';
import { createAtlasGrounding } from '../src/llm/atlas-grounding.js';
import { createDeterministicAssistantLlm } from '../src/llm/deterministic-assistant.js';
import {
  MAX_PLANNED_SLIDES,
  buildLessonOutlineContext,
  detectLessonSynthesisRequest,
  parseSlidePlanJson,
  planSlidesDeterministically,
  planSlidesWithLlm,
} from '../src/llm/lesson-planner.js';
import { planAndApplyOffscreenSnapshot } from '../src/llm/slide-builder.js';
import { createAtlasExploreSnapshot } from '../src/ui/explore-session.js';

const ROOT_DIR = fileURLToPath(new URL('..', import.meta.url));
const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(ROOT_DIR, rel), 'utf8'));

const CATALOG = createLessonCatalog(
  readJson('public/data/entities.json'),
  readJson('public/data/fidelity.json'),
  readJson('public/data/fibre_filter_presets.json'),
  readJson('public/data/julich_regions.json'),
);
const GROUNDING = createAtlasGrounding({ catalog: CATALOG });
const BASE_SNAPSHOT = createAtlasExploreSnapshot(CATALOG);

const BROCA_LESSON_CONTEXT = {
  title: "Broca's area (Areas 44 & 45)",
  summary: "Explain Broca's area and its neighboring tracts.",
  activeSceneIndex: 1,
  slides: [
    {
      index: 0,
      id: 'scene-1',
      title: 'Broca 44 & Area 45',
      entities: ['region.broca', 'region.julich-001'],
      proseExcerpt: "Broca's area spans Areas 44 and 45.",
    },
    {
      index: 1,
      id: 'scene-2',
      title: 'Connected Pathways',
      entities: ['region.broca', 'region.julich-001', 'tract.af', 'tract.slf3'],
      proseExcerpt: 'Arcuate fasciculus and SLF3 sit adjacent to Broca.',
    },
  ],
};

function effSides(snap, entityId) {
  return entityEffectiveHemispheres(snap, CATALOG.entitiesById[entityId]);
}

async function applyViewPrompt(slidePrompt, targetEntityIds = null) {
  return planAndApplyOffscreenSnapshot({
    activeLlm: null,
    useDeterministic: true,
    baseSnapshot: BASE_SNAPSHOT,
    slidePrompt,
    catalog: CATALOG,
    grounding: GROUNDING,
    fidelityIds: [],
    targetEntityIds,
  });
}

test('deterministic planner decomposes pathway journeys, comparisons, and clamps explicit counts to 1..5', () => {
  const pathway = planSlidesDeterministically({
    userPrompt: 'Trace the pathway from retina to V1 and cortical streams',
    mode: 'new-lesson',
    snapshot: BASE_SNAPSHOT,
    catalog: CATALOG,
    grounding: GROUNDING,
  });
  assert.equal(pathway.ambiguous, false);
  assert.equal(pathway.source, 'deterministic');
  assert.ok(pathway.slides.length >= 3 && pathway.slides.length <= MAX_PLANNED_SLIDES);
  assert.match(pathway.slides[0].title, /retina|chiasm/i);
  assert.match(pathway.slides[1].title, /lgn|optic radiation/i);
  assert.match(pathway.slides[2].title, /v1/i);

  const cmp = planSlidesDeterministically({
    userPrompt: 'Compare LGN and V1',
    snapshot: BASE_SNAPSHOT,
    catalog: CATALOG,
    grounding: GROUNDING,
  });
  assert.equal(cmp.slides.length, 3);
  assert.equal(cmp.ambiguous, false);

  const clamped = planSlidesDeterministically({
    userPrompt: 'Create 10 slides showing V1',
    snapshot: BASE_SNAPSHOT,
    catalog: CATALOG,
    grounding: GROUNDING,
  });
  assert.equal(clamped.slides.length, MAX_PLANNED_SLIDES);

  const single = planSlidesDeterministically({
    userPrompt: 'Show left V1',
    snapshot: BASE_SNAPSHOT,
    catalog: CATALOG,
    grounding: GROUNDING,
  });
  assert.equal(single.slides.length, 1);
  assert.match(single.slides[0].viewPrompt, /^Show left\b/i);

  const unicorn = planSlidesDeterministically({
    userPrompt: 'Show the unicorn cortex',
    snapshot: BASE_SNAPSHOT,
    catalog: CATALOG,
    grounding: GROUNDING,
  });
  assert.equal(unicorn.ambiguous, true);
  assert.equal(unicorn.explicitUnsupported, true);
  assert.equal(unicorn.slides.length, 1);
  assert.match(unicorn.slides[0].prompt, /not in the Brain Atlas catalog/i);
  assert.doesNotMatch(unicorn.lessonTitle, /unicorn/i);
});

test('instant mode picks scope-matched slide counts, preserves visual-area order, and merges 1-slide comparisons', () => {
  assert.equal(planSlidesDeterministically({ userPrompt: 'Explain Broca area', snapshot: BASE_SNAPSHOT, catalog: CATALOG, grounding: GROUNDING }).slides.length, 2);
  assert.equal(planSlidesDeterministically({ userPrompt: 'Show V1', snapshot: BASE_SNAPSHOT, catalog: CATALOG, grounding: GROUNDING }).slides.length, 1);
  assert.equal(planSlidesDeterministically({ userPrompt: 'Show memory regions', snapshot: BASE_SNAPSHOT, catalog: CATALOG, grounding: GROUNDING }).slides.length, 3);

  const v1ToV5 = planSlidesDeterministically({
    userPrompt: 'Compare V1 to V5',
    snapshot: BASE_SNAPSHOT,
    catalog: CATALOG,
    grounding: GROUNDING,
  });
  assert.equal(v1ToV5.slides.length, 3);
  assert.match(v1ToV5.slides[2].title, /Comparing/i);

  const range13 = planSlidesDeterministically({
    userPrompt: 'Explain visual areas 1-3',
    snapshot: BASE_SNAPSHOT,
    catalog: CATALOG,
    grounding: GROUNDING,
  });
  assert.equal(range13.slides.length, 3);
  assert.match(range13.slides[0].title, /\bV1\b/);
  assert.match(range13.slides[1].title, /\bV2\b/);
  assert.match(range13.slides[2].title, /\bV3\b/);

  const merged = planSlidesDeterministically({
    userPrompt: 'Compare V1, V2 and MT in one slide',
    snapshot: BASE_SNAPSHOT,
    catalog: CATALOG,
    grounding: GROUNDING,
  });
  assert.equal(merged.slides.length, 1);
  assert.ok(merged.slides[0].targetEntityIds.includes('region.v1'));
  assert.ok(merged.slides[0].targetEntityIds.includes('region.v2'));
  assert.ok(merged.slides[0].targetEntityIds.includes('region.mt'));
  assert.ok(merged.slides[0].targetEntityIds.length <= 8);
});

test('insert mode anchors synthesis, follow-ups, and hemisphere comparisons to the active lesson', () => {
  assert.equal(detectLessonSynthesisRequest('show it all together'), true);

  const outline = buildLessonOutlineContext(BROCA_LESSON_CONTEXT, { catalog: CATALOG });
  assert.ok(outline.coveredEntityIds.includes('region.broca'));
  assert.equal(outline.isVisualPathwayLesson, false);

  const synth = planSlidesDeterministically({
    userPrompt: 'show it all together',
    mode: 'insert-slides',
    snapshot: BASE_SNAPSHOT,
    catalog: CATALOG,
    grounding: GROUNDING,
    lessonContext: BROCA_LESSON_CONTEXT,
  });
  assert.equal(synth.slides.length, 1);
  assert.equal(synth.isSynthesis, true);
  for (const id of ['region.broca', 'region.julich-001', 'tract.af', 'tract.slf3']) {
    assert.ok(synth.slides[0].targetEntityIds.includes(id), `expected ${id} in synthesis slide`);
  }

  for (const followUp of ['Explain the signal flow', 'Add a clinical example', 'What about grammar?']) {
    const plan = planSlidesDeterministically({
      userPrompt: followUp,
      mode: 'insert-slides',
      snapshot: BASE_SNAPSHOT,
      catalog: CATALOG,
      grounding: GROUNDING,
      lessonContext: BROCA_LESSON_CONTEXT,
    });
    assert.equal(plan.ambiguous, false, `follow-up "${followUp}" must stay anchored`);
    assert.ok(plan.slides[0].targetEntityIds.includes('region.broca'), `follow-up "${followUp}" must keep Broca context`);
  }

  const brocaLR = planSlidesDeterministically({
    userPrompt: 'Compare left and right',
    mode: 'insert-slides',
    snapshot: BASE_SNAPSHOT,
    catalog: CATALOG,
    grounding: GROUNDING,
    lessonContext: BROCA_LESSON_CONTEXT,
  });
  assert.equal(brocaLR.slides.length, 3);
  assert.ok(brocaLR.slides[0].targetEntityIds.includes('region.broca'));
  assert.match(brocaLR.slides[0].viewPrompt, /^Show left\b/i);
});

test('bilateral-by-default keeps contralateral prompts safe and strips pathway.anterior on one-sided slides', async () => {
  for (const prompt of [
    'How does the left visual field reach V1?',
    'Explain left hemianopia from occipital stroke',
    'Explain how the left side of the body maps to M1',
    'Show Broca right next to Wernicke',
  ]) {
    const plan = planSlidesDeterministically({
      userPrompt: prompt,
      snapshot: BASE_SNAPSHOT,
      catalog: CATALOG,
      grounding: GROUNDING,
    });
    for (const slide of plan.slides) {
      assert.doesNotMatch(slide.viewPrompt || '', /^Show (?:left|right)\b/i, `unexpected side isolation for "${prompt}"`);
    }
  }

  const lrVisual = planSlidesDeterministically({
    userPrompt: 'Compare left and right visual cortex',
    snapshot: BASE_SNAPSHOT,
    catalog: CATALOG,
    grounding: GROUNDING,
  });
  assert.equal(lrVisual.slides.length, 3);
  assert.equal(lrVisual.slides[0].targetEntityIds.includes('pathway.anterior'), false);
  const leftSnap = await applyViewPrompt(lrVisual.slides[0].viewPrompt, lrVisual.slides[0].targetEntityIds);
  const rightSnap = await applyViewPrompt(lrVisual.slides[1].viewPrompt, lrVisual.slides[1].targetEntityIds);
  assert.equal(effSides(leftSnap.snapshot, 'region.v1').L, true);
  assert.equal(effSides(leftSnap.snapshot, 'region.v1').R, false);
  assert.equal(effSides(rightSnap.snapshot, 'region.v1').L, false);
  assert.equal(effSides(rightSnap.snapshot, 'region.v1').R, true);
});

test('parseSlidePlanJson validates JSON, blocks prompt echoes & pathway hallucinations, and anchors synthesis', () => {
  const fallback = {
    lessonTitle: 'Visual System Exploration',
    slides: [{ title: 'Visual System View', viewPrompt: '', prompt: 'Explain visible atlas structures.', ambiguous: true }],
    ambiguous: true,
    source: 'deterministic',
  };

  const valid = parseSlidePlanJson(
    '```json\n{"lessonTitle":"Optic Relay","slides":[{"title":"LGN","prompt":"Show LGN"},{"title":"V1","prompt":"Show V1"}]}\n```',
    { fallback: { ...fallback, ambiguous: false } },
  );
  assert.equal(valid.source, 'llm');
  assert.equal(valid.lessonTitle, 'Optic Relay');
  assert.equal(valid.slides.length, 2);

  const tooMany = parseSlidePlanJson(
    JSON.stringify({
      lessonTitle: 'Many',
      slides: Array.from({ length: 8 }, (_, i) => ({ title: `S${i + 1}`, prompt: `Show step ${i + 1}` })),
    }),
    { fallback: { ...fallback, ambiguous: false } },
  );
  assert.equal(tooMany.slides.length, MAX_PLANNED_SLIDES);
  assert.deepEqual(parseSlidePlanJson('not json at all', { fallback }), fallback);
  assert.deepEqual(parseSlidePlanJson('{"lessonTitle":"Empty","slides":[]}', { fallback }), fallback);

  // Prompt echoes (ASCII and Unicode) are rejected.
  for (const tc of [
    { prompt: 'my patient Jane Doe has zorblax syndrome', title: 'Jane Doe Zorblax' },
    { prompt: 'アリスの視覚野を見せて', title: 'アリスの視覚野を見せて' },
    { prompt: 'Покажи зрительную кору Алисы', title: 'Покажи зрительную кору Алисы' },
    { prompt: 'Show visual cortex for Jo in ER', title: 'Jo in ER' },
  ]) {
    const parsed = parseSlidePlanJson(
      JSON.stringify({ lessonTitle: tc.title, slides: [{ title: tc.title, prompt: 'Describe the visible visual system.' }] }),
      { fallback, userPrompt: tc.prompt, catalog: CATALOG },
    );
    assert.equal(parsed.lessonTitle, fallback.lessonTitle);
    assert.equal(parsed.slides[0].title, fallback.slides[0].title);
  }

  // Hallucinated Retina-to-V1 plans are rejected for spleen, hippocampus, and Broca insert.
  const hallucinated = JSON.stringify({
    lessonTitle: 'Retina to V1',
    slides: [
      { title: 'Retina & Optic Chiasm', prompt: 'Show retina.' },
      { title: 'V1 Cortex', prompt: 'Show V1.' },
    ],
  });
  const spleenFb = planSlidesDeterministically({ userPrompt: 'Walk me through the spleen', snapshot: BASE_SNAPSHOT, catalog: CATALOG, grounding: GROUNDING });
  assert.deepEqual(parseSlidePlanJson(hallucinated, { fallback: spleenFb, userPrompt: 'Walk me through the spleen', catalog: CATALOG }), spleenFb);

  const hippoFb = planSlidesDeterministically({ userPrompt: 'Walk me through the hippocampus', snapshot: BASE_SNAPSHOT, catalog: CATALOG, grounding: GROUNDING });
  assert.deepEqual(parseSlidePlanJson(hallucinated, { fallback: hippoFb, userPrompt: 'Walk me through the hippocampus', catalog: CATALOG }), hippoFb);

  const brocaOutline = buildLessonOutlineContext(BROCA_LESSON_CONTEXT, { catalog: CATALOG });
  const brocaFb = planSlidesDeterministically({
    userPrompt: 'Add a clinical example',
    mode: 'insert-slides',
    snapshot: BASE_SNAPSHOT,
    catalog: CATALOG,
    grounding: GROUNDING,
    lessonContext: BROCA_LESSON_CONTEXT,
  });
  assert.deepEqual(
    parseSlidePlanJson(hallucinated, { fallback: brocaFb, userPrompt: 'Add a clinical example', catalog: CATALOG, lessonOutline: brocaOutline, mode: 'insert-slides' }),
    brocaFb,
  );

  // LLM synthesis keeps Broca viewPrompt & targetEntityIds anchored even if the model omits entity names.
  const synthFb = planSlidesDeterministically({
    userPrompt: 'show it all together',
    mode: 'insert-slides',
    snapshot: BASE_SNAPSHOT,
    catalog: CATALOG,
    grounding: GROUNDING,
    lessonContext: BROCA_LESSON_CONTEXT,
  });
  const synthParsed = parseSlidePlanJson(
    JSON.stringify({ lessonTitle: 'Combined View', slides: [{ title: 'All Together', viewPrompt: 'Show everything', prompt: 'Recap all slides.' }] }),
    { fallback: synthFb, userPrompt: 'show it all together', catalog: CATALOG, lessonOutline: brocaOutline, mode: 'insert-slides' },
  );
  assert.equal(synthParsed.source, 'llm');
  assert.equal(synthParsed.slides[0].viewPrompt, synthFb.slides[0].viewPrompt);
  assert.deepEqual(synthParsed.slides[0].targetEntityIds, synthFb.slides[0].targetEntityIds);
});

test('planSlidesWithLlm lets the LLM choose 1..5 slides using lesson context, caps explicit user counts, and rethrows abort', async () => {
  let capturedMessages = null;
  const threeSlideLlm = {
    async *chat(messages) {
      capturedMessages = messages;
      yield {
        delta: JSON.stringify({
          lessonTitle: 'Visual Relay',
          slides: [
            { title: 'LGN', viewPrompt: 'Show LGN', prompt: 'Explain LGN.' },
            { title: 'Optic Radiation', viewPrompt: 'Show optic radiation', prompt: 'Explain optic radiation.' },
            { title: 'V1', viewPrompt: 'Show V1', prompt: 'Explain V1.' },
          ],
        }),
        done: true,
      };
    },
  };

  // Even when deterministic fallback returns 1 slide ("Show V1"), the LLM can choose 3 slides.
  const freePlan = await planSlidesWithLlm({
    llm: threeSlideLlm,
    userPrompt: 'Show V1',
    mode: 'insert-slides',
    snapshot: BASE_SNAPSHOT,
    catalog: CATALOG,
    grounding: GROUNDING,
    lessonContext: BROCA_LESSON_CONTEXT,
  });
  assert.equal(freePlan.source, 'llm');
  assert.equal(freePlan.slides.length, 3);
  assert.equal(capturedMessages.length, 2);
  assert.match(capturedMessages[1].content, /Broca/);

  // Explicit user slide count DOES cap parseSlidePlanJson.
  const cappedPlan = await planSlidesWithLlm({
    llm: threeSlideLlm,
    userPrompt: 'Create 2 slides about LGN and V1',
    snapshot: BASE_SNAPSHOT,
    catalog: CATALOG,
    grounding: GROUNDING,
  });
  assert.equal(cappedPlan.source, 'llm');
  assert.equal(cappedPlan.slides.length, 2);

  // Abort propagates.
  const ac = new AbortController();
  ac.abort();
  await assert.rejects(
    planSlidesWithLlm({ llm: threeSlideLlm, userPrompt: 'Compare LGN and V1', signal: ac.signal }),
    (err) => err?.name === 'AbortError',
  );

  // Generated viewPrompts execute cleanly via the real Atlas command agent.
  let snap = structuredClone(BASE_SNAPSHOT);
  const detLlm = createDeterministicAssistantLlm({
    getSnapshot: () => snap,
    getCatalog: () => CATALOG,
    getGrounding: () => GROUNDING,
    getFidelityIds: () => [],
  });
  const agent = createAtlasCommandAgent({
    getSnapshot: () => snap,
    getCatalog: () => CATALOG,
    getGrounding: () => GROUNDING,
    canEditView: () => true,
    isGlobalAtlas: () => false,
    applyCommands: (cmds) => {
      snap = applySceneCommands(snap, cmds, CATALOG);
      return true;
    },
    restoreSnapshot: () => true,
  });
  const lgnV1 = planSlidesDeterministically({ userPrompt: 'Show LGN and V1', snapshot: BASE_SNAPSHOT, catalog: CATALOG, grounding: GROUNDING });
  await agent.plan(detLlm, lgnV1.slides[0].viewPrompt, { conversationHistory: '' });
  assert.ok(snap.visibility.entities.includes('region.lgn'));
});
