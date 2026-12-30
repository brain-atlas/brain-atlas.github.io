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
  buildDraftSlideSnapshot,
  composeDraftLesson,
  planDraftSlides,
  sanitizeLessonProse,
} from '../src/llm/draft-lesson.js';
import { createAtlasGrounding } from '../src/llm/view-commands.js';

const ROOT_DIR = fileURLToPath(new URL('..', import.meta.url));
const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(ROOT_DIR, rel), 'utf8'));
const catalog = createLessonCatalog(
  readJson('public/data/entities.json'),
  readJson('public/data/fidelity.json'),
  readJson('public/data/fibre_filter_presets.json'),
  readJson('public/data/julich_regions.json'),
);
const grounding = createAtlasGrounding({ catalog });

test('sanitizeLessonProse removes unsafe markup/tokens while preserving scientific comparisons', () => {
  const dirty = [
    '<script>alert(1)</script>',
    'Difference is < 5% and > 30% in the data: these show fidelity.optic-radiation.',
    '```atlas-scene\nhacked: true\n```',
    '![evil](https://evil.test/x.png) [Click](javascript:alert(1)) [[entity:region.v1|V1]]',
    '---',
    '[LO: fake]',
    'Uses touches-any, connects-within, and connects-between operators.',
  ].join('\n');
  const clean = sanitizeLessonProse(dirty);
  assert.equal(/<script|javascript:|fidelity\.optic-radiation|atlas-scene|\[\[entity|\[LO:|touches-any|connects-within|connects-between/i.test(clean), false);
  assert.match(clean, /endpoint-filtered/);
  assert.match(clean, /< 5%/);
  assert.match(clean, /> 30%/);
  assert.match(clean, /the data: these show/);
  assert.match(clean, /V1/);
});

test('composeDraftLesson emits valid Schema v2 status:draft Markdown with mandatory boundary callout', () => {
  const base = createAtlasExploreSnapshot(catalog);
  const { snapshot: memSnap } = buildDraftSlideSnapshot({ baseSnapshot: base, viewPrompt: 'Show memory regions', catalog, grounding });
  const compiled = composeDraftLesson({
    title: 'Memory & Visual Pathways',
    catalog,
    slides: [
      { title: 'Overview', caption: 'Full atlas', snapshot: base, prose: 'Overview of the default scene.' },
      { title: 'Memory Regions', caption: 'Medial temporal', snapshot: memSnap, prose: 'Hippocampal template shells (no live activity).' },
    ],
  });
  const validated = validateLessonImport(compiled.markdown, catalog);
  assert.equal(validated.ok, true, JSON.stringify(validated.diagnostics));
  assert.equal(validated.value.lesson.status, 'draft');
  assert.equal(validated.value.presentation.scenes.length, 2);
  assert.ok(
    validated.value.lesson.introductionBlocks.some(
      (b) => b.type === 'callout' && b.kind === 'boundary' && b.title === AI_DRAFT_BOUNDARY_TITLE,
    ),
  );
});

test('planDraftSlides parses valid LLM JSON, clamps to 3 slides, and falls back safely on bad JSON or unsupported terms', async () => {
  const goodLlm = {
    async *chat() {
      yield {
        delta: JSON.stringify({
          lessonTitle: 'Visual Relay Overview',
          slides: [
            { title: 'Slide 1', viewPrompt: 'Show V1', prompt: 'Explain V1' },
            { title: 'Slide 2', viewPrompt: 'Show LGN', prompt: 'Explain LGN' },
            { title: 'Slide 3', viewPrompt: 'Show optic radiation', prompt: 'Explain OR' },
            { title: 'Slide 4', viewPrompt: 'Show V2', prompt: 'Clamped' },
          ],
        }),
        done: true,
      };
    },
  };
  const plan = await planDraftSlides({ llm: goodLlm, userPrompt: 'Trace V1', catalog, grounding });
  assert.equal(plan.lessonTitle, 'Visual Relay Overview');
  assert.equal(plan.slides.length, 3);

  const badPlan = await planDraftSlides({ llm: { async *chat() { yield { delta: 'not json', done: true }; } }, userPrompt: 'Trace V1', catalog, grounding });
  assert.equal(badPlan.slides.length, 1);

  const unicorn = await planDraftSlides({ llm: goodLlm, userPrompt: 'Show unicorns and chakras', catalog, grounding });
  assert.equal(unicorn.slides.length, 1);
  assert.equal(unicorn.unsupported, true);
  assert.match(unicorn.lessonTitle, /Coverage/i);
});

test('draft compilation blocks prompt echoes across all fields, preserves targeted fibreFilter rules, and handles planner errors', async () => {
  const base = createAtlasExploreSnapshot(catalog);
  const secretPrompt = 'Trace purple hippocampus mystery route please';
  const echoingLlm = {
    async *chat() {
      yield {
        delta: JSON.stringify({
          lessonTitle: secretPrompt,
          slides: [{ title: secretPrompt, viewPrompt: 'Show V1', prompt: 'Explain V1' }],
        }),
        done: true,
      };
    },
  };
  const plan = await planDraftSlides({ llm: echoingLlm, userPrompt: secretPrompt, catalog, grounding });
  assert.equal(plan.lessonTitle.includes(secretPrompt), false);
  assert.equal(plan.slides[0].title.includes(secretPrompt), false);

  const targetedSnap = {
    ...base,
    fibreFilter: {
      preset: null, mode: 'all', setA: [], setB: [], display: 'isolate', contextOpacity: 0.14, combine: 'and',
      rules: [{ target: 'tract.ilf', mode: 'touches-any', setA: ['region.v1'], setB: [] }],
    },
  };
  const compiled = composeDraftLesson({
    title: secretPrompt,
    userPrompt: secretPrompt,
    catalog,
    slides: [{ title: secretPrompt, caption: secretPrompt, snapshot: targetedSnap, prose: `About: ${secretPrompt}` }],
  });
  assert.equal(compiled.markdown.includes(secretPrompt), false, 'raw prompt must not persist in markdown');
  const validated = validateLessonImport(compiled.markdown, catalog);
  assert.equal(validated.ok, true, JSON.stringify(validated.diagnostics));
  assert.equal(validated.value.presentation.scenes[0].snapshot.fibreFilter.combine, 'and');
  assert.equal(validated.value.presentation.scenes[0].snapshot.fibreFilter.rules.length, 1);
  assert.equal(validated.value.presentation.scenes[0].snapshot.fibreFilter.rules[0].target, 'tract.ilf');

  const errorPlan = await planDraftSlides({ llm: { async *chat() { throw new Error('boom'); } }, userPrompt: 'Trace V1', catalog, grounding });
  assert.equal(errorPlan.slides.length, 1);

  const unicornCompiled = composeDraftLesson({
    title: 'Atlas Coverage Overview',
    userPrompt: 'Show unicorns',
    catalog,
    slides: [{ title: 'Closest Atlas View', caption: 'Fallback', snapshot: base, prose: 'Honesty note: schematic anterior. The requested topic is not in the Brain Atlas catalog.' }],
  });
  assert.match(unicornCompiled.markdown, /not in the Brain Atlas catalog/i);
  assert.match(unicornCompiled.markdown, /Honesty note:/);
});

test('Unicode & short prompt echoes are blocked in storage envelope while valid atlas prose is preserved and unmatched topics flag matched=false', () => {
  const base = createAtlasExploreSnapshot(catalog);
  for (const secret of ['Case 414', '患者山田の視覚経路', '李小明']) {
    const compiled = composeDraftLesson({
      title: `Report ${secret}`,
      userPrompt: secret,
      catalog,
      grounding,
      slides: [{ title: secret, caption: secret, snapshot: base, prose: `Notes for ${secret} appear here.` }],
    });
    assert.equal(compiled.markdown.includes(secret), false, `echo leaked for ${secret}`);
    const val = validateLessonImport(compiled.markdown, catalog);
    assert.equal(val.ok, true, JSON.stringify(val.diagnostics));
  }

  for (const [prompt, prose] of [
    ['optic radiation', 'Signals travel along the optic radiation to V1.'],
    ['visual cortex', 'The visual cortex sits at the back of the brain.'],
    ['the hippocampus', 'Here the hippocampus is shown as a template shell.'],
    ['Compare dorsal and ventral streams', 'The dorsal and ventral streams both begin in V1.'],
    ['V1 and V2', 'Both V1 and V2 sit in the occipital lobe as population templates.'],
    ['SLF2', 'SLF2 is a dorsal association tract with modeled 50/50 flow.'],
    ['FFA-1', 'FFA-1 approximates cytoarchitectonic area FG2 in this atlas.'],
    ['Area V4', 'Only ventral Area V4 (V4v) is included in this dataset.'],
    ['Optic radiation to V1', 'Signals travel through the optic radiation to V1 bilaterally.'],
    ['lateral geniculate nucleus', 'The lateral geniculate nucleus relays retinal input toward V1.'],
    ['superior longitudinal fasciculus', 'The superior longitudinal fasciculus spans three dorsal bundles.'],
    ["Meyer's loop", "Meyer's loop sweeps anteriorly in the temporal lobe before reaching V1."],
  ]) {
    const compiled = composeDraftLesson({
      title: 'Overview Slide',
      userPrompt: prompt,
      catalog,
      grounding,
      slides: [{ title: 'Anatomy Overview', caption: 'Scene', snapshot: base, prose }],
    });
    assert.ok(compiled.markdown.includes(prose), `valid prose dropped for "${prompt}"`);
  }

  for (const unmatched of ['Create a lesson about the kidney', 'Teach the corpus callosum', 'Quantum entanglement']) {
    const built = buildDraftSlideSnapshot({ baseSnapshot: base, viewPrompt: unmatched, catalog, grounding });
    assert.equal(built.matched, false, unmatched);
  }
  assert.equal(buildDraftSlideSnapshot({ baseSnapshot: base, viewPrompt: 'Compare V1 and V2 but not V3', catalog, grounding }).matched, true);
});

test('planDraftSlides sends compact editorial planner prompt, preserves optional caption, and blocks echoed captions', async () => {
  const secretPrompt = 'Build custom secret pathway alpha beta gamma';
  let capturedSystem = '';
  let capturedOpts = null;
  const goodLlm = {
    async *chat(msgs, opts) {
      capturedSystem = msgs[0].content;
      capturedOpts = opts;
      yield {
        delta: JSON.stringify({
          lessonTitle: 'Early Visual Relay',
          slides: [
            { title: 'Baseline Hemifields', caption: 'Segregated visual inputs from eye to LGN', viewPrompt: 'Show anterior pathway and LGN', prompt: 'Explain how left and right hemifields separate.' },
            { title: 'Cortical Synthesis', caption: secretPrompt, viewPrompt: 'Focus on V1 and optic radiation from posterior view', prompt: 'Synthesize how LGN signals reach V1.' },
          ],
        }),
        done: true,
      };
    },
  };
  const plan = await planDraftSlides({ llm: goodLlm, userPrompt: secretPrompt, catalog, grounding });
  assert.ok(capturedSystem.length < 1600, `planner system prompt too large (${capturedSystem.length} chars)`);
  assert.match(capturedSystem, /Prefer 2-3 slides/);
  assert.match(capturedSystem, /never viewer narration or filter syntax/i);
  assert.match(capturedSystem, /Show whole visual system, cutaway off/);
  assert.equal(/Reset view|Show left hemisphere only/.test(capturedSystem), false);
  assert.equal(capturedOpts.maxTokens, 400);
  assert.equal(plan.slides[0].caption, 'Segregated visual inputs from eye to LGN');
  assert.equal(plan.slides[1].caption, '', 'echoed caption must be cleared');

  // Chained cutaway -> "Show whole visual system, cutaway off" clears cutaway cleanly
  const baseSnap = createAtlasExploreSnapshot(catalog);
  const cutSnap = buildDraftSlideSnapshot({ baseSnapshot: baseSnap, viewPrompt: 'Set cutaway to 40%', catalog, grounding }).snapshot;
  assert.equal(cutSnap.cutaway.position, 40);
  const resetWhole = buildDraftSlideSnapshot({ baseSnapshot: cutSnap, viewPrompt: 'Show whole visual system, cutaway off', catalog, grounding });
  assert.equal(resetWhole.matched, true);
  assert.equal(resetWhole.snapshot.cutaway.position, 0);
  assert.ok(resetWhole.snapshot.visibility.entities.includes('region.v1'));

  // Non-atlas near-copy caption is blocked in both planDraftSlides and composeDraftLesson
  const patientPrompt = 'Explain amblyopia for my patient John Smith age seven';
  const nearEchoCaption = 'Amblyopia for my patient John Smith age seven';
  const nearEchoLlm = {
    async *chat() {
      yield {
        delta: JSON.stringify({
          lessonTitle: 'Visual Development',
          slides: [
            { title: 'Binocular Input', caption: nearEchoCaption, viewPrompt: 'Show whole visual system, cutaway off', prompt: 'Explain amblyopia.' },
          ],
        }),
        done: true,
      };
    },
  };
  const nearEchoPlan = await planDraftSlides({ llm: nearEchoLlm, userPrompt: patientPrompt, catalog, grounding });
  assert.equal(nearEchoPlan.slides[0].caption, '', 'near-copy non-atlas caption must be cleared in planner');
  const nearEchoCompiled = composeDraftLesson({
    title: 'Visual Development',
    userPrompt: patientPrompt,
    catalog,
    grounding,
    slides: [{ title: 'Binocular Input', caption: nearEchoCaption, snapshot: baseSnap, prose: 'Balanced early input supports binocular vision.' }],
  });
  assert.equal(nearEchoCompiled.markdown.includes(nearEchoCaption), false, 'near-copy non-atlas caption must be cleared in compiler');

  // Pure atlas prompt keeps descriptive neuroscience caption while blocking bare echo
  const atlasLlm = {
    async *chat() {
      yield {
        delta: JSON.stringify({
          lessonTitle: 'Midline Sorting',
          slides: [
            { title: 'Crossing Fibers', caption: 'Nasal retinal axons cross at the optic chiasm', viewPrompt: 'Show anterior pathway', prompt: 'Explain crossing.' },
          ],
        }),
        done: true,
      };
    },
  };
  const atlasPlan = await planDraftSlides({ llm: atlasLlm, userPrompt: 'optic chiasm', catalog, grounding });
  assert.equal(atlasPlan.slides[0].caption, 'Nasal retinal axons cross at the optic chiasm');
});

test('composeDraftLesson auto-attaches valid glossary.use for matched terms only without substring false positives', () => {
  const base = createAtlasExploreSnapshot(catalog);
  const withTerms = composeDraftLesson({
    title: 'Early Visual Relay',
    catalog,
    slides: [
      {
        title: 'Relay Overview',
        caption: 'Retinal relay to V1',
        snapshot: base,
        prose: "Light strikes the fovea before signals pass through the LGN and travel along Meyer’s loop in the optic\nradiation to V1.",
      },
    ],
  });
  const validated = validateLessonImport(withTerms.markdown, catalog);
  assert.equal(validated.ok, true, JSON.stringify(validated.diagnostics));
  const usedIds = validated.value.lesson.glossary.map((t) => t.id).sort();
  assert.deepEqual(usedIds, ['fovea', 'lgn', 'meyers-loop', 'optic-radiation', 'v1']);

  const withoutTerms = composeDraftLesson({
    title: 'Template Note',
    catalog,
    slides: [
      {
        title: 'Neutral Slide',
        caption: 'No glossary match',
        snapshot: base,
        prose: 'A perpendicular label mentioning version v10 stays plain text without matching unrelated abbreviations.',
      },
    ],
  });
  assert.equal(/^glossary:/m.test(withoutTerms.markdown), false);
  assert.equal(validateLessonImport(withoutTerms.markdown, catalog).ok, true);
});
