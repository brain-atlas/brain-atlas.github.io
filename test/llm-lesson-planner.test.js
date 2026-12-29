import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { createLessonCatalog } from '../src/lesson/catalog.js';
import { createAtlasGrounding } from '../src/llm/atlas-grounding.js';
import {
  MAX_PLANNED_SLIDES,
  buildLessonOutlineContext,
  detectLessonSynthesisRequest,
  parseSlidePlanJson,
  planSlidesDeterministically,
  planSlidesWithLlm,
} from '../src/llm/lesson-planner.js';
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

test('minimal 1-slide safety fallback handles empty, explicit unsupported, generic unclear, and insert anchoring', () => {
  const empty = planSlidesDeterministically({ userPrompt: '', catalog: CATALOG });
  assert.equal(empty.slides.length, 1);
  assert.equal(empty.ambiguous, false);

  const unicorn = planSlidesDeterministically({ userPrompt: 'Show the unicorn cortex', catalog: CATALOG });
  assert.equal(unicorn.ambiguous, true);
  assert.equal(unicorn.explicitUnsupported, true);
  assert.equal(unicorn.slides.length, 1);
  assert.match(unicorn.slides[0].prompt, /not in the Brain Atlas catalog/i);
  assert.doesNotMatch(unicorn.lessonTitle, /unicorn/i);

  const unclear = planSlidesDeterministically({ userPrompt: 'Walk me through the spleen', catalog: CATALOG });
  assert.equal(unclear.ambiguous, true);
  assert.equal(unclear.slides.length, 1);

  assert.equal(detectLessonSynthesisRequest('show it all together'), true);
  const outline = buildLessonOutlineContext(BROCA_LESSON_CONTEXT, { catalog: CATALOG });
  assert.ok(outline.coveredEntityIds.includes('region.broca'));
  assert.equal(outline.isVisualPathwayLesson, false);

  const synth = planSlidesDeterministically({
    userPrompt: 'show it all together',
    mode: 'insert-slides',
    catalog: CATALOG,
    lessonContext: BROCA_LESSON_CONTEXT,
  });
  assert.equal(synth.slides.length, 1);
  assert.equal(synth.isSynthesis, true);
  for (const id of ['region.broca', 'region.julich-001', 'tract.af', 'tract.slf3']) {
    assert.ok(synth.slides[0].targetEntityIds.includes(id), `expected ${id} in synthesis fallback`);
  }

  const followUp = planSlidesDeterministically({
    userPrompt: 'Add a clinical example',
    mode: 'insert-slides',
    catalog: CATALOG,
    lessonContext: BROCA_LESSON_CONTEXT,
  });
  assert.equal(followUp.ambiguous, false);
  assert.equal(followUp.slides.length, 1);
  assert.ok(followUp.slides[0].targetEntityIds.includes('region.broca'));
});

test('parseSlidePlanJson validates JSON, clamps counts, rejects echoes and drift, anchors synthesis, and strips pathway.anterior on one-sided slides', () => {
  const fallback = {
    lessonTitle: 'Visual System Exploration',
    slides: [{ title: 'Visual System View', viewPrompt: '', prompt: 'Explain visible atlas structures.', ambiguous: true }],
    ambiguous: true,
    source: 'deterministic',
  };

  const valid = parseSlidePlanJson(
    '```json\n{"lessonTitle":"Optic Relay","slides":[{"title":"LGN","prompt":"Show LGN"},{"title":"V1","prompt":"Show V1"}]}\n```',
    { fallback: { ...fallback, ambiguous: false }, catalog: CATALOG },
  );
  assert.equal(valid.source, 'llm');
  assert.equal(valid.lessonTitle, 'Optic Relay');
  assert.equal(valid.slides.length, 2);

  const tooMany = parseSlidePlanJson(
    JSON.stringify({
      lessonTitle: 'Many',
      slides: Array.from({ length: 8 }, (_, i) => ({ title: `S${i + 1}`, prompt: `Show step ${i + 1}` })),
    }),
    { fallback: { ...fallback, ambiguous: false }, catalog: CATALOG },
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

  // Explicit unsupported and pathway hallucinations fall back honestly.
  const hallucinated = JSON.stringify({
    lessonTitle: 'Retina to V1',
    slides: [
      { title: 'Retina & Optic Chiasm', prompt: 'Show retina.' },
      { title: 'V1 Cortex', prompt: 'Show V1.' },
    ],
  });
  const unicornFb = planSlidesDeterministically({ userPrompt: 'Show the unicorn cortex', catalog: CATALOG });
  assert.deepEqual(parseSlidePlanJson(hallucinated, { fallback: unicornFb, userPrompt: 'Show the unicorn cortex', catalog: CATALOG }), unicornFb);

  const spleenFb = planSlidesDeterministically({ userPrompt: 'Walk me through the spleen', catalog: CATALOG });
  assert.deepEqual(parseSlidePlanJson(hallucinated, { fallback: spleenFb, userPrompt: 'Walk me through the spleen', catalog: CATALOG }), spleenFb);

  const brocaOutline = buildLessonOutlineContext(BROCA_LESSON_CONTEXT, { catalog: CATALOG });
  const brocaFb = planSlidesDeterministically({
    userPrompt: 'Add a clinical example',
    mode: 'insert-slides',
    catalog: CATALOG,
    lessonContext: BROCA_LESSON_CONTEXT,
  });
  assert.deepEqual(
    parseSlidePlanJson(hallucinated, { fallback: brocaFb, userPrompt: 'Add a clinical example', catalog: CATALOG, lessonOutline: brocaOutline, mode: 'insert-slides' }),
    brocaFb,
  );

  // Synthesis viewPrompt & targetEntityIds stay anchored to Broca even if model omits entity names.
  const synthFb = planSlidesDeterministically({
    userPrompt: 'show it all together',
    mode: 'insert-slides',
    catalog: CATALOG,
    lessonContext: BROCA_LESSON_CONTEXT,
  });
  const synthParsed = parseSlidePlanJson(
    JSON.stringify({ lessonTitle: 'Combined View', slides: [{ title: 'All Together', viewPrompt: 'Show everything', prompt: 'Recap all slides.' }] }),
    { fallback: synthFb, userPrompt: 'show it all together', catalog: CATALOG, lessonOutline: brocaOutline, mode: 'insert-slides' },
  );
  assert.equal(synthParsed.source, 'llm');
  assert.equal(synthParsed.slides[0].viewPrompt, synthFb.slides[0].viewPrompt);
  assert.deepEqual(synthParsed.slides[0].targetEntityIds, synthFb.slides[0].targetEntityIds);

  // One-sided LLM slides strip non-hemispheric pathway.anterior.
  const stripped = parseSlidePlanJson(
    JSON.stringify({ lessonTitle: 'Left Visual', slides: [{ title: 'Left V1', viewPrompt: 'Show left pathway.anterior, region.v1', prompt: 'Show left V1.' }] }),
    { fallback: { ...fallback, ambiguous: false }, catalog: CATALOG },
  );
  assert.equal(stripped.slides[0].viewPrompt, 'Show left region.v1');
});

test('planSlidesWithLlm lets the LLM choose 1..5 slides using context, caps explicit user counts, falls back on malformed JSON, and rethrows abort', async () => {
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

  const cappedPlan = await planSlidesWithLlm({
    llm: threeSlideLlm,
    userPrompt: 'Create 2 slides about LGN and V1',
    snapshot: BASE_SNAPSHOT,
    catalog: CATALOG,
    grounding: GROUNDING,
  });
  assert.equal(cappedPlan.source, 'llm');
  assert.equal(cappedPlan.slides.length, 2);

  const badJsonPlan = await planSlidesWithLlm({
    llm: { async *chat() { yield { delta: 'not json', done: true }; } },
    userPrompt: 'Compare LGN and V1',
    snapshot: BASE_SNAPSHOT,
    catalog: CATALOG,
    grounding: GROUNDING,
  });
  assert.equal(badJsonPlan.source, 'deterministic');
  assert.equal(badJsonPlan.slides.length, 1);

  const ac = new AbortController();
  ac.abort();
  await assert.rejects(
    planSlidesWithLlm({ llm: threeSlideLlm, userPrompt: 'Compare LGN and V1', signal: ac.signal }),
    (err) => err?.name === 'AbortError',
  );
});
