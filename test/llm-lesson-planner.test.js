import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { createLessonCatalog } from '../src/lesson/catalog.js';
import { createAtlasGrounding } from '../src/llm/atlas-grounding.js';
import {
  MAX_PLANNED_SLIDES,
  parseSlidePlanJson,
  planSlidesDeterministically,
  planSlidesWithLlm,
} from '../src/llm/lesson-planner.js';
import { applySceneCommands } from '../src/lesson/commands.js';
import { createAtlasCommandAgent } from '../src/llm/atlas-assistant.js';
import { createDeterministicAssistantLlm } from '../src/llm/deterministic-assistant.js';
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

test('deterministic planner decomposes pathway journeys into ordered multi-slide plans', () => {
  const plan = planSlidesDeterministically({
    userPrompt: 'Trace the pathway from retina to V1 and cortical streams',
    mode: 'new-lesson',
    snapshot: BASE_SNAPSHOT,
    catalog: CATALOG,
    grounding: GROUNDING,
  });
  assert.equal(plan.ambiguous, false);
  assert.equal(plan.source, 'deterministic');
  assert.ok(plan.slides.length >= 3 && plan.slides.length <= MAX_PLANNED_SLIDES);
  assert.match(plan.slides[0].title, /retina|chiasm/i);
  assert.match(plan.slides[1].title, /lgn|optic radiation/i);
  assert.match(plan.slides[2].title, /v1/i);
});

test('deterministic planner handles comparisons and clamps explicit slide counts to 1..5', () => {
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
});

test('deterministic planner turns unsupported or ambiguous requests into a 1-slide best-effort draft', () => {
  const plan = planSlidesDeterministically({
    userPrompt: 'Show the unicorn cortex',
    snapshot: BASE_SNAPSHOT,
    catalog: CATALOG,
    grounding: GROUNDING,
  });
  assert.equal(plan.ambiguous, true);
  assert.equal(plan.slides.length, 1);
  assert.equal(plan.slides[0].ambiguous, true);
  assert.match(plan.slides[0].prompt, /not in the Brain Atlas catalog/i);
  assert.doesNotMatch(plan.lessonTitle, /unicorn/i);
});

test('parseSlidePlanJson validates fenced JSON, clamps slide count, and falls back on malformed output', () => {
  const fallback = {
    lessonTitle: 'Fallback Title',
    slides: [{ title: 'Fallback Slide', prompt: 'Show V1', ambiguous: false }],
    ambiguous: false,
    source: 'deterministic',
  };

  const valid = parseSlidePlanJson(
    '```json\n{"lessonTitle":"Optic Relay","slides":[{"title":"LGN","prompt":"Show LGN"},{"title":"V1","prompt":"Show V1"}]}\n```',
    { fallback },
  );
  assert.equal(valid.source, 'llm');
  assert.equal(valid.lessonTitle, 'Optic Relay');
  assert.equal(valid.slides.length, 2);

  const tooMany = parseSlidePlanJson(
    JSON.stringify({
      lessonTitle: 'Many',
      slides: Array.from({ length: 8 }, (_, i) => ({ title: `S${i + 1}`, prompt: `Show step ${i + 1}` })),
    }),
    { fallback },
  );
  assert.equal(tooMany.slides.length, MAX_PLANNED_SLIDES);

  assert.deepEqual(parseSlidePlanJson('not json at all', { fallback }), fallback);
  assert.deepEqual(parseSlidePlanJson('{"lessonTitle":"Empty","slides":[]}', { fallback }), fallback);
});

test('planSlidesWithLlm runs in fresh context and rethrows abort errors', async () => {
  let capturedMessages = null;
  const fakeLlm = {
    async *chat(messages) {
      capturedMessages = messages;
      yield {
        delta: '{"lessonTitle":"Visual Relay","slides":[{"title":"LGN","prompt":"Show LGN"},{"title":"V1","prompt":"Show V1"}]}',
        done: true,
      };
    },
  };
  const plan = await planSlidesWithLlm({
    llm: fakeLlm,
    userPrompt: 'Walk through LGN to V1',
    mode: 'new-lesson',
    snapshot: BASE_SNAPSHOT,
    catalog: CATALOG,
    grounding: GROUNDING,
  });
  assert.equal(plan.source, 'llm');
  assert.equal(plan.slides.length, 2);
  assert.equal(capturedMessages.length, 2);
  assert.equal(capturedMessages[0].role, 'system');
  assert.equal(capturedMessages[1].role, 'user');

  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    () => planSlidesWithLlm({
      llm: fakeLlm,
      userPrompt: 'Show V1',
      snapshot: BASE_SNAPSHOT,
      catalog: CATALOG,
      grounding: GROUNDING,
      signal: controller.signal,
    }),
    (err) => err?.name === 'AbortError',
  );
});

test('non-visual walkthroughs stay grounded in catalog or flag out-of-catalog requests ambiguous', () => {
  // Hippocampus IS in the 157-region Jülich-Brain catalog -> grounded hippocampus slides, NEVER Retina-to-V1
  const hippo = planSlidesDeterministically({
    userPrompt: 'Walk me through the hippocampus',
    snapshot: BASE_SNAPSHOT,
    catalog: CATALOG,
    grounding: GROUNDING,
  });
  assert.doesNotMatch(hippo.lessonTitle, /retina to v1/i);
  assert.ok(hippo.slides.some((s) => /ca1|dg|subiculum|hippocampus/i.test(s.title) || /ca1|dg|subiculum|hippocampus/i.test(s.prompt)));

  // Truly out-of-catalog organ walkthrough -> 1 ambiguous best-effort draft slide
  const spleen = planSlidesDeterministically({
    userPrompt: 'Walk me through the spleen',
    snapshot: BASE_SNAPSHOT,
    catalog: CATALOG,
    grounding: GROUNDING,
  });
  assert.equal(spleen.ambiguous, true);
  assert.equal(spleen.slides.length, 1);
  assert.doesNotMatch(spleen.lessonTitle, /retina to v1/i);
  assert.match(spleen.slides[0].prompt, /outside the Brain Atlas visual-system catalog/i);
});

test('deterministic viewPrompt produces distinct LGN/V1 views and bilateral pathway LGN/OR view', async () => {
  const planView = async (viewPrompt, baseSnap = BASE_SNAPSHOT) => {
    let snap = structuredClone(baseSnap);
    const llm = createDeterministicAssistantLlm({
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
    await agent.plan(llm, viewPrompt, { conversationHistory: '' });
    return snap;
  };

  const lgnV1Plan = planSlidesDeterministically({
    userPrompt: 'Show LGN and V1',
    snapshot: BASE_SNAPSHOT,
    catalog: CATALOG,
    grounding: GROUNDING,
  });
  assert.equal(lgnV1Plan.slides.length, 2);
  assert.ok(lgnV1Plan.slides[0].viewPrompt && lgnV1Plan.slides[1].viewPrompt);
  const snap0 = await planView(lgnV1Plan.slides[0].viewPrompt);
  const snap1 = await planView(lgnV1Plan.slides[1].viewPrompt);
  assert.notDeepEqual(snap0.visibility.entities, snap1.visibility.entities);

  const pathwayPlan = planSlidesDeterministically({
    userPrompt: 'Trace the pathway from retina to V1',
    snapshot: BASE_SNAPSHOT,
    catalog: CATALOG,
    grounding: GROUNDING,
  });
  const lgnOrSnap = await planView(pathwayPlan.slides[1].viewPrompt);
  assert.equal(lgnOrSnap.hemispheres.global.L, true);
  assert.equal(lgnOrSnap.hemispheres.global.R, true);
});

test('parseSlidePlanJson rejects raw prompt echoes in titles while allowing grounded titles', () => {
  const fallback = {
    lessonTitle: 'Visual System Exploration',
    slides: [{ title: 'Visual System View', viewPrompt: '', prompt: 'Explain visible atlas structures.', ambiguous: true }],
    ambiguous: true,
    source: 'deterministic',
  };
  const secretPrompt = 'my patient Jane Doe has zorblax syndrome';
  const variants = [
    secretPrompt,
    'MY PATIENT JANE DOE HAS ZORBLAX SYNDROME',
    'Jane Doe Zorblax',
  ];
  for (const echo of variants) {
    const parsed = parseSlidePlanJson(
      JSON.stringify({
        lessonTitle: echo,
        slides: [{ title: echo, prompt: 'Describe the visible visual system.' }],
      }),
      { fallback, userPrompt: secretPrompt, catalog: CATALOG },
    );
    assert.equal(parsed.lessonTitle, fallback.lessonTitle, `lessonTitle leaked for ${echo}`);
    assert.equal(parsed.slides[0].title, fallback.slides[0].title, `slide title leaked for ${echo}`);
  }

  const groundedFallback = {
    lessonTitle: 'LGN vs V1',
    slides: [{ title: 'LGN', viewPrompt: 'Show LGN', prompt: 'Explain LGN.', ambiguous: false }],
    ambiguous: false,
    source: 'deterministic',
  };
  const grounded = parseSlidePlanJson(
    JSON.stringify({
      lessonTitle: 'LGN & V1',
      slides: [{ title: 'Primary Visual Cortex (V1)', prompt: 'Explain V1.' }],
    }),
    { fallback: groundedFallback, userPrompt: 'Compare LGN and V1', catalog: CATALOG },
  );
  assert.equal(grounded.lessonTitle, 'LGN & V1');
  assert.equal(grounded.slides[0].title, 'Primary Visual Cortex (V1)');

  // Unicode & single-token / 2-letter prompt echoes are rejected
  const unicodeCases = [
    { prompt: 'アリスの視覚野を見せて', title: 'アリスの視覚野を見せて' },
    { prompt: 'Покажи зрительную кору Алисы', title: 'Покажи зрительную кору Алисы' },
    { prompt: 'Show visual cortex for Alice', title: 'Visual Cortex for Alice' },
    { prompt: 'Show visual cortex for Jo in ER', title: 'Jo in ER' },
  ];
  for (const tc of unicodeCases) {
    const parsed = parseSlidePlanJson(
      JSON.stringify({
        lessonTitle: tc.title,
        slides: [{ title: tc.title, prompt: 'Describe the visible visual system.' }],
      }),
      { fallback, userPrompt: tc.prompt, catalog: CATALOG },
    );
    assert.equal(parsed.lessonTitle, fallback.lessonTitle, `lessonTitle leaked for ${tc.prompt}`);
    assert.equal(parsed.slides[0].title, fallback.slides[0].title, `slide title leaked for ${tc.prompt}`);
  }

  // Real-model hallucinated Retina-to-V1 plan is rejected for spleen (ambiguous) and hippocampus (non-pathway entities)
  const spleenFb = planSlidesDeterministically({
    userPrompt: 'Walk me through the spleen',
    snapshot: BASE_SNAPSHOT,
    catalog: CATALOG,
    grounding: GROUNDING,
  });
  const hallucinated = JSON.stringify({
    lessonTitle: 'Retina to V1',
    slides: [
      { title: 'Retina & Optic Chiasm', prompt: 'Show retina.' },
      { title: 'V1 Cortex', prompt: 'Show V1.' },
    ],
  });
  assert.deepEqual(
    parseSlidePlanJson(hallucinated, { fallback: spleenFb, userPrompt: 'Walk me through the spleen', catalog: CATALOG }),
    spleenFb,
  );
  const hippoFb = planSlidesDeterministically({
    userPrompt: 'Walk me through the hippocampus',
    snapshot: BASE_SNAPSHOT,
    catalog: CATALOG,
    grounding: GROUNDING,
  });
  assert.deepEqual(
    parseSlidePlanJson(hallucinated, { fallback: hippoFb, userPrompt: 'Walk me through the hippocampus', catalog: CATALOG }),
    hippoFb,
  );
});
