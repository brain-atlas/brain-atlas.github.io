import assert from 'node:assert/strict';
import test from 'node:test';

import { applySceneCommands } from '../src/lesson/commands.js';
import { entityEffectiveHemispheres } from '../src/shared/utils.js';
import { classifyAssistantIntent } from '../src/llm/atlas-assistant.js';
import { createAtlasGrounding, groundAtlasRequest } from '../src/llm/atlas-grounding.js';
import {
  VIEW_INTENT_SCHEMA,
  analyzeRequestDomains,
  buildIntentGenerationSchema,
  compileViewIntent,
  validateViewEffect,
} from '../src/llm/view-intent.js';
import { createAtlasExploreSnapshot } from '../src/ui/explore-session.js';
import { loadProductionCatalog, readRepoJson } from './helpers/catalog.js';

async function buildFullGrounding() {
  const catalog = await loadProductionCatalog();
  const julichRegions = readRepoJson('public/data/julich_regions.json');
  const tractsMeta = readRepoJson('public/data/tracts_metadata.json');
  const regionGuides = readRepoJson('public/data/region_guides.json');
  const grounding = createAtlasGrounding({
    catalog,
    julichRegions,
    tractsMeta,
    regionGuides,
  });
  return { catalog, grounding };
}

function collectActionConsts(schema) {
  const actions = [];
  const branches = schema?.properties?.intent?.oneOf ?? [];
  for (const branch of branches) {
    const act = branch?.properties?.action?.const;
    if (act) actions.push(act);
  }
  return actions;
}

function assertNoMaxLengthAnywhere(node, pathLabel = 'root') {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i += 1) {
      assertNoMaxLengthAnywhere(node[i], `${pathLabel}[${i}]`);
    }
    return;
  }
  assert.equal(
    Object.prototype.hasOwnProperty.call(node, 'maxLength'),
    false,
    `Unexpected maxLength property at ${pathLabel}`,
  );
  for (const [k, v] of Object.entries(node)) {
    assertNoMaxLengthAnywhere(v, `${pathLabel}.${k}`);
  }
}

test('domain-scoped GBNF schemas gate unrequested controls, avoid maxLength, bound filter selectors, and lock unmatched anatomy to clarify', async () => {
  const { catalog, grounding } = await buildFullGrounding();
  const snapshot = createAtlasExploreSnapshot(catalog);

  assertNoMaxLengthAnywhere(VIEW_INTENT_SCHEMA, 'VIEW_INTENT_SCHEMA');

  const gatedControls = ['cutaway', 'material', 'playback', 'turntable', 'filter_preset', 'filter_custom'];
  const expectedConcepts = new Map([
    ['show me parts of the eye', 'concept.eye-anterior'],
    ['show me the face area', 'concept.face-network'],
    ['show me the dorsal stream', 'concept.dorsal-stream'],
    ['show dorsal and ventral streams', 'concept.dual-streams'],
  ]);
  for (const [query, conceptId] of expectedConcepts) {
    const schema = buildIntentGenerationSchema(query, grounding, snapshot);
    assertNoMaxLengthAnywhere(schema, `schema(${query})`);
    const actions = collectActionConsts(schema);
    assert.deepEqual(actions, ['focus_concept'], `expected focus_concept only for "${query}"`);
    const conceptEnum = schema.properties.intent.oneOf[0].properties.concepts.items.enum;
    assert.deepEqual(conceptEnum, [conceptId]);
    for (const control of gatedControls) {
      assert.equal(
        actions.includes(control),
        false,
        `pure anatomy query "${query}" must omit "${control}" branch`,
      );
    }
  }

  // Direct entity queries still use entity-level focus with locked hemisphere enums
  const leftV1Schema = buildIntentGenerationSchema('show left V1', grounding, snapshot);
  assert.deepEqual(collectActionConsts(leftV1Schema), ['focus', 'hemisphere']);
  assert.deepEqual(leftV1Schema.properties.intent.oneOf[0].properties.hemisphere.enum, ['L']);
  assert.deepEqual(leftV1Schema.properties.intent.oneOf[1].properties.side.enum, ['L']);

  // Preset-first filter gating: "filter fibres to dorsal stream" omits filter_custom
  const dorsalFilterSchema = buildIntentGenerationSchema('filter fibres to dorsal stream', grounding, snapshot);
  assert.deepEqual(collectActionConsts(dorsalFilterSchema), ['filter_preset']);
  assert.deepEqual(
    dorsalFilterSchema.properties.intent.oneOf[0].properties.preset.enum,
    ['fibre-filter.dorsal'],
  );

  // "dorsal stream" must NOT trigger camera domain or camera action
  const dorsalDomains = analyzeRequestDomains('show me the dorsal stream', grounding, snapshot);
  assert.equal(dorsalDomains.camera, false);
  const dorsalSchema = buildIntentGenerationSchema('show me the dorsal stream', grounding, snapshot);
  assert.equal(collectActionConsts(dorsalSchema).includes('camera'), false);

  // filter_custom setA/setB enums must be strictly a subset of catalog.fibreFilterSelectorsById
  const filterQuery = 'filter fibres connecting V1 and FG4';
  const filterSchema = buildIntentGenerationSchema(filterQuery, grounding, snapshot);
  assertNoMaxLengthAnywhere(filterSchema, `schema(${filterQuery})`);
  const filterCustomBranch = filterSchema.properties.intent.oneOf.find(
    (b) => b.properties?.action?.const === 'filter_custom',
  );
  assert.ok(filterCustomBranch, 'expected filter_custom branch for fibre filter query');
  const validSelectors = new Set(Object.keys(catalog.fibreFilterSelectorsById));
  for (const field of ['setA', 'setB']) {
    const enumList = filterCustomBranch.properties[field].items.enum;
    assert.ok(Array.isArray(enumList) && enumList.length > 0);
    for (const id of enumList) {
      assert.ok(
        validSelectors.has(id),
        `filter_custom.${field} selector "${id}" must belong to catalog.fibreFilterSelectorsById`,
      );
    }
  }

  // Unmatched anatomy ("show the unicorn cortex") locks schema strictly to [clarify]
  const unicornSchema = buildIntentGenerationSchema('show the unicorn cortex', grounding, snapshot);
  assertNoMaxLengthAnywhere(unicornSchema, 'schema(unicorn)');
  assert.deepEqual(collectActionConsts(unicornSchema), ['clarify']);
});

test('compileViewIntent deterministically compiles focus, add, hide, hemisphere reconciliation, filter_preset, idempotency, clarify, and compound', async () => {
  const { catalog, grounding } = await buildFullGrounding();
  const base = createAtlasExploreSnapshot(catalog);

  // 1. focus: eye -> pathway.anterior + layer.cortex
  const eyeCompiled = compileViewIntent(
    {
      action: 'focus',
      entities: ['pathway.anterior'],
      hemisphere: 'both',
      camera: null,
      keepCortex: true,
    },
    { snapshot: base, catalog, grounding, isGlobalAtlas: true, request: 'show me parts of the eye' },
  );
  assert.deepEqual(eyeCompiled.diagnostics, []);
  assert.equal(eyeCompiled.noChangeReason, null);
  assert.ok(eyeCompiled.commands.length > 0);
  const eyeSnap = applySceneCommands(base, eyeCompiled.commands, catalog);
  assert.deepEqual([...eyeSnap.visibility.entities].sort(), ['layer.cortex', 'pathway.anterior']);

  // 2. Idempotent repeated "show me parts of the eye" returns noChangeReason: 'already_satisfied'
  const eyeRepeat = compileViewIntent(
    {
      action: 'focus',
      entities: ['pathway.anterior'],
      hemisphere: 'both',
      camera: null,
      keepCortex: true,
    },
    { snapshot: eyeSnap, catalog, grounding, isGlobalAtlas: true, request: 'show me parts of the eye' },
  );
  assert.deepEqual(eyeRepeat.diagnostics, []);
  assert.deepEqual(eyeRepeat.commands, []);
  assert.equal(eyeRepeat.noChangeReason, 'already_satisfied');

  // 3. focus: face (FG4 + FG2) & dorsal stream
  const faceCompiled = compileViewIntent(
    {
      action: 'focus',
      entities: ['region.fg4', 'region.fg2'],
      hemisphere: 'both',
      camera: null,
      keepCortex: true,
    },
    { snapshot: base, catalog, grounding, isGlobalAtlas: true, request: 'show me the fusiform face areas' },
  );
  assert.deepEqual(faceCompiled.diagnostics, []);
  const faceSnap = applySceneCommands(base, faceCompiled.commands, catalog);
  assert.deepEqual([...faceSnap.visibility.entities].sort(), ['layer.cortex', 'region.fg2', 'region.fg4']);

  const dorsalGrounded = groundAtlasRequest(grounding, 'show me the dorsal stream', { snapshot: base });
  const dorsalTargets = dorsalGrounded.candidateEntityIds.slice(0, 5);
  const dorsalCompiled = compileViewIntent(
    {
      action: 'focus',
      entities: dorsalTargets,
      hemisphere: 'both',
      camera: null,
      keepCortex: true,
    },
    { snapshot: base, catalog, grounding, isGlobalAtlas: true, request: 'show me the dorsal stream' },
  );
  assert.deepEqual(dorsalCompiled.diagnostics, []);
  const dorsalSnap = applySceneCommands(base, dorsalCompiled.commands, catalog);
  assert.deepEqual(
    [...dorsalSnap.visibility.entities].sort(),
    [...new Set(['layer.cortex', ...dorsalTargets])].sort(),
  );

  // 4. add: "also show amygdala" preserves prior visible entities & adds only amygdala
  const addAmygdala = compileViewIntent(
    { action: 'add', entities: ['region.julich-066'], hemisphere: 'keep' },
    { snapshot: faceSnap, catalog, grounding, isGlobalAtlas: true, request: 'also show amygdala' },
  );
  assert.deepEqual(addAmygdala.diagnostics, []);
  const facePlusAmyg = applySceneCommands(faceSnap, addAmygdala.commands, catalog);
  assert.deepEqual(
    [...facePlusAmyg.visibility.entities].sort(),
    ['layer.cortex', 'region.fg2', 'region.fg4', 'region.julich-066'],
  );

  // 5. hide: "hide V1" hides only V1
  const hideV1 = compileViewIntent(
    { action: 'hide', entities: ['region.v1'] },
    { snapshot: base, catalog, grounding, isGlobalAtlas: true, request: 'hide V1' },
  );
  assert.deepEqual(hideV1.diagnostics, []);
  assert.deepEqual(hideV1.commands, [{ type: 'visibility.set', entity: 'region.v1', visible: false }]);
  const noV1Snap = applySceneCommands(base, hideV1.commands, catalog);
  assert.equal(noV1Snap.visibility.entities.includes('region.v1'), false);
  assert.equal(noV1Snap.visibility.entities.length, base.visibility.entities.length - 1);

  // 6. Hemisphere reconciliation: "show left V1" starting from global { L: false, R: true }
  const rightOnlyGlobal = applySceneCommands(
    base,
    [{ type: 'hemispheres.set-global', L: false, R: true }],
    catalog,
  );
  const leftV1Compiled = compileViewIntent(
    {
      action: 'focus',
      entities: ['region.v1'],
      hemisphere: 'L',
      camera: null,
      keepCortex: true,
    },
    { snapshot: rightOnlyGlobal, catalog, grounding, isGlobalAtlas: true, request: 'show left V1' },
  );
  assert.deepEqual(leftV1Compiled.diagnostics, []);
  const leftV1After = applySceneCommands(rightOnlyGlobal, leftV1Compiled.commands, catalog);
  const v1Entity = catalog.entitiesById['region.v1'];
  assert.equal(entityEffectiveHemispheres(leftV1After, v1Entity).L, true);
  assert.equal(entityEffectiveHemispheres(leftV1After, v1Entity).R, false);

  // Also test entity-scope hemisphere intent starting from global { L: false, R: true }
  // on an isolated [layer.cortex, region.v1] view (no unrelated hemispheric entities altered).
  const isolatedV1RightOnly = applySceneCommands(
    rightOnlyGlobal,
    base.visibility.entities
      .filter((id) => id !== 'layer.cortex' && id !== 'region.v1')
      .map((entity) => ({ type: 'visibility.set', entity, visible: false })),
    catalog,
  );
  const entityLeftV1 = compileViewIntent(
    { action: 'hemisphere', scope: 'entity', entities: ['region.v1'], side: 'L' },
    { snapshot: isolatedV1RightOnly, catalog, grounding, isGlobalAtlas: true, request: 'set left V1 hemisphere' },
  );
  assert.deepEqual(entityLeftV1.diagnostics, []);
  const entityLeftV1After = applySceneCommands(isolatedV1RightOnly, entityLeftV1.commands, catalog);
  assert.deepEqual([...entityLeftV1After.visibility.entities].sort(), ['layer.cortex', 'region.v1']);
  assert.equal(entityEffectiveHemispheres(entityLeftV1After, v1Entity).L, true);
  assert.equal(entityEffectiveHemispheres(entityLeftV1After, v1Entity).R, false);

  // 7. filter_preset enables layer.swm when hidden
  assert.equal(faceSnap.visibility.entities.includes('layer.swm'), false);
  const filterPresetCompiled = compileViewIntent(
    { action: 'filter_preset', preset: 'fibre-filter.ventral' },
    { snapshot: faceSnap, catalog, grounding, isGlobalAtlas: true, request: 'apply ventral fibre filter' },
  );
  assert.deepEqual(filterPresetCompiled.diagnostics, []);
  const filteredSnap = applySceneCommands(faceSnap, filterPresetCompiled.commands, catalog);
  assert.equal(filteredSnap.visibility.entities.includes('layer.swm'), true);
  assert.equal(filteredSnap.fibreFilter.preset, 'fibre-filter.ventral');

  // 8. clarify returns commands: [] & noChangeReason: 'clarify'
  const clarifyRes = compileViewIntent(
    { action: 'clarify', reason: 'Unicorn cortex is not in the catalog.' },
    { snapshot: base, catalog, grounding, isGlobalAtlas: true, request: 'show the unicorn cortex' },
  );
  assert.deepEqual(clarifyRes.diagnostics, []);
  assert.deepEqual(clarifyRes.commands, []);
  assert.equal(clarifyRes.noChangeReason, 'clarify');

  // 9. compound threads snapshot sequentially
  const compoundCompiled = compileViewIntent(
    {
      action: 'compound',
      steps: [
        {
          action: 'focus',
          entities: ['region.fg4'],
          hemisphere: 'both',
          camera: null,
          keepCortex: true,
        },
        { action: 'add', entities: ['region.julich-066'], hemisphere: 'keep' },
        { action: 'cutaway', position: 45 },
      ],
    },
    {
      snapshot: base,
      catalog,
      grounding,
      isGlobalAtlas: true,
      request: 'show FG4 and also add amygdala with cutaway 45%',
    },
  );
  assert.deepEqual(compoundCompiled.diagnostics, []);
  const compoundSnap = applySceneCommands(base, compoundCompiled.commands, catalog);
  assert.deepEqual(
    [...compoundSnap.visibility.entities].sort(),
    ['layer.cortex', 'region.fg4', 'region.julich-066'],
  );
  assert.equal(compoundSnap.cutaway.position, 45);
});

test('validateViewEffect catches unrequested cutaway/tissueOpacity/playback drift and missing postconditions', async () => {
  const { catalog, grounding } = await buildFullGrounding();
  const base = createAtlasExploreSnapshot(catalog);

  // Unrequested cutaway drift
  const cutawayDriftSnap = applySceneCommands(base, [{ type: 'cutaway.set', position: 50 }], catalog);
  const cutawayDiags = validateViewEffect({
    request: 'show V1',
    intent: { action: 'cutaway', position: 50 },
    beforeSnapshot: base,
    afterSnapshot: cutawayDriftSnap,
    grounding,
    catalog,
  });
  assert.ok(cutawayDiags.some((d) => d.code === 'ASSISTANT_UNREQUESTED_CUTAWAY_DRIFT'));

  // Unrequested tissueOpacity drift
  const matDriftSnap = applySceneCommands(base, [{ type: 'material.set', tissueOpacity: 0.05 }], catalog);
  const matDiags = validateViewEffect({
    request: 'show V1',
    intent: { action: 'material', tissueOpacity: 0.05 },
    beforeSnapshot: base,
    afterSnapshot: matDriftSnap,
    grounding,
    catalog,
  });
  assert.ok(matDiags.some((d) => d.code === 'ASSISTANT_UNREQUESTED_MATERIAL_DRIFT'));

  // Unrequested playback drift
  const playDriftSnap = applySceneCommands(
    base,
    [{ type: 'playback.set', playing: false, speed: 60, settled: true }],
    catalog,
  );
  const playDiags = validateViewEffect({
    request: 'show V1',
    intent: { action: 'playback', playing: false, speed: 60, settled: true },
    beforeSnapshot: base,
    afterSnapshot: playDriftSnap,
    grounding,
    catalog,
  });
  assert.ok(playDiags.some((d) => d.code === 'ASSISTANT_UNREQUESTED_PLAYBACK_DRIFT'));

  // Missing postconditions: focus target hidden + unrelated entity still visible
  const v1HiddenSnap = applySceneCommands(
    base,
    [{ type: 'visibility.set', entity: 'region.v1', visible: false }],
    catalog,
  );
  const focusPostDiags = validateViewEffect({
    request: 'show V1',
    intent: { action: 'focus', entities: ['region.v1'], hemisphere: 'both', camera: null, keepCortex: true },
    beforeSnapshot: base,
    afterSnapshot: v1HiddenSnap,
    grounding,
    catalog,
  });
  assert.ok(focusPostDiags.some((d) => d.code === 'EFFECT_FOCUS_TARGET_HIDDEN'));
  assert.ok(focusPostDiags.some((d) => d.code === 'EFFECT_FOCUS_UNRELATED_VISIBLE'));

  // Missing postcondition: hide target remained visible
  const hidePostDiags = validateViewEffect({
    request: 'hide V1',
    intent: { action: 'hide', entities: ['region.v1'] },
    beforeSnapshot: base,
    afterSnapshot: base,
    grounding,
    catalog,
  });
  assert.ok(hidePostDiags.some((d) => d.code === 'EFFECT_HIDE_TARGET_STILL_VISIBLE'));
});

test('focus_concept expands dual streams deterministically and is idempotent; echoed wrong cutaway/material trigger repair', async () => {
  const { catalog, grounding } = await buildFullGrounding();
  const base = createAtlasExploreSnapshot(catalog);

  // focus_concept dual streams expands BOTH dorsal and ventral with zero cerebellar nuclei
  const dualGrounded = groundAtlasRequest(grounding, 'show dorsal and ventral streams', { snapshot: base });
  const dualRes = compileViewIntent(
    { action: 'focus_concept', concept: 'concept.dual-streams', hemisphere: 'both', camera: null, keepCortex: true },
    { snapshot: base, catalog, grounding: dualGrounded, request: 'show dorsal and ventral streams' },
  );
  assert.deepEqual(dualRes.diagnostics, []);
  const dualAfter = applySceneCommands(base, dualRes.commands, catalog);
  assert.ok(dualAfter.visibility.entities.includes('region.mt'));
  assert.ok(dualAfter.visibility.entities.includes('region.fg4'));
  assert.ok(dualAfter.visibility.entities.includes('tract.ilf'));
  assert.ok(dualAfter.visibility.entities.includes('tract.slf2'));
  assert.equal(dualAfter.visibility.entities.includes('region.julich-090'), false);

  // Repeating identical focus_concept returns already_satisfied
  const repeatRes = compileViewIntent(
    { action: 'focus_concept', concept: 'concept.dual-streams', hemisphere: 'both', camera: null, keepCortex: true },
    { snapshot: dualAfter, catalog, grounding: dualGrounded, request: 'show dorsal and ventral streams' },
  );
  assert.equal(repeatRes.noChangeReason, 'already_satisfied');
  assert.deepEqual(repeatRes.commands, []);
  assert.deepEqual(repeatRes.diagnostics, []);

  // Echoed cutaway=0 on "cutaway to 50%" MUST fail with EFFECT_CUTAWAY_TARGET_MISMATCH (not already_satisfied)
  const badCutaway = compileViewIntent(
    { action: 'cutaway', position: 0 },
    { snapshot: base, catalog, grounding, request: 'cutaway to 50%' },
  );
  assert.equal(badCutaway.noChangeReason, null);
  assert.ok(badCutaway.diagnostics.some((d) => d.code === 'EFFECT_CUTAWAY_TARGET_MISMATCH'));

  // Genuine cutaway=50 when already 50 returns already_satisfied
  const cut50Snap = applySceneCommands(base, [{ type: 'cutaway.set', position: 50 }], catalog);
  const okCutaway = compileViewIntent(
    { action: 'cutaway', position: 50 },
    { snapshot: cut50Snap, catalog, grounding, request: 'cutaway to 50%' },
  );
  assert.equal(okCutaway.noChangeReason, 'already_satisfied');
  assert.deepEqual(okCutaway.diagnostics, []);

  // Echoed tissueOpacity=0.7 on "make the cortex transparent" MUST fail with EFFECT_MATERIAL_TARGET_MISMATCH
  const opaqueSnap = applySceneCommands(base, [{ type: 'material.set', tissueOpacity: 0.7 }], catalog);
  const badMat = compileViewIntent(
    { action: 'material', tissueOpacity: 0.7 },
    { snapshot: opaqueSnap, catalog, grounding, request: 'make the cortex transparent' },
  );
  assert.equal(badMat.noChangeReason, null);
  assert.ok(badMat.diagnostics.some((d) => d.code === 'EFFECT_MATERIAL_TARGET_MISMATCH'));
});

test('classifyAssistantIntent routes read-only questions to explain and imperative/polite view edits to view', () => {
  const explainQueries = [
    'What does cutaway do?',
    'What does the left hemisphere show?',
    'Which areas are in the dorsal stream?',
    'Is optic radiation mirrored?',
  ];
  for (const q of explainQueries) {
    assert.equal(classifyAssistantIntent(q), 'explain', `expected explain for "${q}"`);
  }

  const viewQueries = [
    'Can you show me the dorsal stream?',
    'show me parts of the eye',
    'also show amygdala',
    'cutaway to 50%',
    'hide V1',
  ];
  for (const q of viewQueries) {
    assert.equal(classifyAssistantIntent(q), 'view', `expected view for "${q}"`);
  }
});

test('C3 closure: control-only requests preserve visibility and unknown hide locks to clarify', async () => {
  const { catalog, grounding } = await buildFullGrounding();
  const base = createAtlasExploreSnapshot(catalog);
  const allCount = base.visibility.entities.length;

  // Unknown anatomy hide -> clarify only
  const unknownHide = buildIntentGenerationSchema('hide the unicorn cortex', grounding, base);
  assert.deepEqual(collectActionConsts(unknownHide), ['clarify']);

  // Turn off cutaway at 0 and 50 preserves entities and never offers hide
  for (const startPos of [0, 50]) {
    const snap = startPos === 0 ? base : applySceneCommands(base, [{ type: 'cutaway.set', position: startPos }], catalog);
    const schema = buildIntentGenerationSchema('turn off cutaway', grounding, snap);
    assert.equal(collectActionConsts(schema).includes('hide'), false);
    const bad = compileViewIntent(
      { action: 'hide', entities: ['region.broca'] },
      { snapshot: snap, catalog, grounding, request: 'turn off cutaway' },
    );
    assert.ok(bad.diagnostics.length > 0, 'turn off cutaway must reject hiding unrelated anatomy');
    const ok = compileViewIntent(
      { action: 'cutaway', position: 0 },
      { snapshot: snap, catalog, grounding, request: 'turn off cutaway' },
    );
    assert.deepEqual(ok.diagnostics, []);
    const after = ok.commands.length ? applySceneCommands(snap, ok.commands, catalog) : snap;
    assert.equal(after.visibility.entities.length, allCount);
    assert.equal(after.cutaway.position, 0);
  }

  // "make cortex transparent" must not offer focus on cortex alone
  const transSchema = buildIntentGenerationSchema('make cortex transparent', grounding, base);
  assert.equal(collectActionConsts(transSchema).includes('focus'), false);
  const badFocus = compileViewIntent(
    { action: 'focus', entities: ['layer.cortex'], hemisphere: 'both', camera: null, keepCortex: true },
    { snapshot: base, catalog, grounding, request: 'make cortex transparent' },
  );
  assert.ok(badFocus.diagnostics.length > 0);

  // Explicit isolate + material works together
  const opaqueSnap = applySceneCommands(base, [{ type: 'material.set', tissueOpacity: 0.7 }], catalog);
  const isoMat = compileViewIntent(
    {
      action: 'compound',
      steps: [
        { action: 'focus', entities: ['region.v1'], hemisphere: 'both', camera: null, keepCortex: true },
        { action: 'material', tissueOpacity: 0.1 },
      ],
    },
    { snapshot: opaqueSnap, catalog, grounding, request: 'isolate V1 and make cortex transparent' },
  );
  assert.deepEqual(isoMat.diagnostics, []);
  const afterIso = applySceneCommands(opaqueSnap, isoMat.commands, catalog);
  assert.deepEqual([...afterIso.visibility.entities].sort(), ['layer.cortex', 'region.v1']);
  assert.equal(afterIso.material.tissueOpacity, 0.1);
});

test('C4/F1 closure: clause-scoped numeric parsing, transparency complement, and preservation guards', async () => {
  const { catalog, grounding } = await buildFullGrounding();
  const base = createAtlasExploreSnapshot(catalog);

  // Cutaway 50% + opacity 0.2 (correct accepted, swapped 0.5 rejected)
  const okAB = compileViewIntent(
    { action: 'compound', steps: [{ action: 'cutaway', position: 50 }, { action: 'material', tissueOpacity: 0.2 }] },
    { snapshot: base, catalog, grounding, request: 'cutaway to 50% and opacity to 0.2' },
  );
  assert.deepEqual(okAB.diagnostics, []);

  const badAB = compileViewIntent(
    { action: 'compound', steps: [{ action: 'cutaway', position: 50 }, { action: 'material', tissueOpacity: 0.5 }] },
    { snapshot: base, catalog, grounding, request: 'cutaway to 50% and opacity to 0.2' },
  );
  assert.ok(badAB.diagnostics.some((d) => d.code === 'EFFECT_MATERIAL_TARGET_MISMATCH'));

  // Reversed order: opacity 20% + cutaway 60%
  const okBA = compileViewIntent(
    { action: 'compound', steps: [{ action: 'material', tissueOpacity: 0.2 }, { action: 'cutaway', position: 60 }] },
    { snapshot: base, catalog, grounding, request: 'set opacity to 20% and cutaway to 60%' },
  );
  assert.deepEqual(okBA.diagnostics, []);

  // Cutaway 30% + qualitative transparent cortex
  const okCutTrans = compileViewIntent(
    { action: 'compound', steps: [{ action: 'cutaway', position: 30 }, { action: 'material', tissueOpacity: 0.05 }] },
    { snapshot: base, catalog, grounding, request: 'cutaway to 30% and make the cortex transparent' },
  );
  assert.deepEqual(okCutTrans.diagnostics, []);

  // "remove V1" must NOT reset cutaway to 0
  const okCutHide = compileViewIntent(
    { action: 'compound', steps: [{ action: 'cutaway', position: 50 }, { action: 'hide', entities: ['region.v1'] }] },
    { snapshot: base, catalog, grounding, request: 'cutaway the brain and remove V1' },
  );
  assert.deepEqual(okCutHide.diagnostics, []);

  // "cutaway 0.5" must NOT be parsed as target 0
  const ambCut = compileViewIntent(
    { action: 'cutaway', position: 50 },
    { snapshot: base, catalog, grounding, request: 'cutaway 0.5' },
  );
  assert.deepEqual(ambCut.diagnostics, []);

  // "80% transparent" => opacity 0.2 (reject 0.8)
  const badPctTrans = compileViewIntent(
    { action: 'material', tissueOpacity: 0.8 },
    { snapshot: base, catalog, grounding, request: 'make the cortex 80% transparent' },
  );
  assert.ok(badPctTrans.diagnostics.some((d) => d.code === 'EFFECT_MATERIAL_TARGET_MISMATCH'));
  const okPctTrans = compileViewIntent(
    { action: 'material', tissueOpacity: 0.2 },
    { snapshot: base, catalog, grounding, request: 'make the cortex 80% transparent' },
  );
  assert.deepEqual(okPctTrans.diagnostics, []);

  // Preservation guards reject drift
  const badLeaveCut = compileViewIntent(
    {
      action: 'compound',
      steps: [
        { action: 'focus', entities: ['region.v1'], hemisphere: 'both', camera: null, keepCortex: true },
        { action: 'cutaway', position: 50 },
      ],
    },
    { snapshot: base, catalog, grounding, request: 'show V1 and leave cutaway unchanged' },
  );
  assert.ok(badLeaveCut.diagnostics.length > 0);

  const badKeepOp = compileViewIntent(
    {
      action: 'compound',
      steps: [
        { action: 'focus', entities: ['region.v1'], hemisphere: 'both', camera: null, keepCortex: true },
        { action: 'material', tissueOpacity: 0.9 },
      ],
    },
    { snapshot: base, catalog, grounding, request: 'show V1 without changing the opacity' },
  );
  assert.ok(badKeepOp.diagnostics.length > 0);
});

test('F2 closure: negated directives route to hide or opposite polarity, never contradicting the request', async () => {
  const { catalog, grounding } = await buildFullGrounding();
  const base = createAtlasExploreSnapshot(catalog);

  for (const [query, targetId] of [
    ["don't show optic radiation", 'pathway.optic-radiation'],
    ['stop showing V1', 'region.v1'],
  ]) {
    const schema = buildIntentGenerationSchema(query, grounding, base);
    assert.deepEqual(collectActionConsts(schema), ['hide'], `expected hide-only for "${query}"`);
    const badFocus = compileViewIntent(
      { action: 'focus', entities: [targetId], hemisphere: 'both', camera: null, keepCortex: true },
      { snapshot: base, catalog, grounding, request: query },
    );
    assert.ok(badFocus.diagnostics.length > 0, `focus must be rejected for "${query}"`);
  }

  // Negated material polarity
  const badNegMat = compileViewIntent(
    { action: 'material', tissueOpacity: 0.04 },
    { snapshot: base, catalog, grounding, request: 'make cortex not transparent' },
  );
  assert.ok(badNegMat.diagnostics.length > 0);
  const okNegMat = compileViewIntent(
    { action: 'material', tissueOpacity: 0.8 },
    { snapshot: base, catalog, grounding, request: 'make cortex not transparent' },
  );
  assert.deepEqual(okNegMat.diagnostics, []);

  // "show V1, not V2" focuses V1 only
  const v1NotV2 = compileViewIntent(
    { action: 'focus', entities: ['region.v1'], hemisphere: 'both', camera: null, keepCortex: true },
    { snapshot: base, catalog, grounding, request: 'show V1, not V2' },
  );
  assert.deepEqual(v1NotV2.diagnostics, []);
  const afterV1 = applySceneCommands(base, v1NotV2.commands, catalog);
  assert.ok(afterV1.visibility.entities.includes('region.v1'));
  assert.equal(afterV1.visibility.entities.includes('region.v2'), false);

  // "do not cutaway" rejects cutaway mutation
  const badDoNotCut = compileViewIntent(
    { action: 'cutaway', position: 40 },
    { snapshot: base, catalog, grounding, request: 'do not cutaway' },
  );
  assert.ok(badDoNotCut.diagnostics.length > 0);

  // "stop the animation" retains playback
  const stopAnimSchema = buildIntentGenerationSchema('stop the animation', grounding, base);
  assert.deepEqual(collectActionConsts(stopAnimSchema), ['playback']);
});

test('C5/F5 closure: mixed hemispheres, side-scoped hide, hidden OR, additive conflict, and lateral camera cue', async () => {
  const { catalog, grounding } = await buildFullGrounding();
  const base = createAtlasExploreSnapshot(catalog);

  // Mixed hemispheres: V1=L, FG4=R via compound
  const mixedSchema = buildIntentGenerationSchema('show left V1 and right FG4', grounding, base);
  assert.ok(collectActionConsts(mixedSchema).includes('compound'));

  const okMixed = compileViewIntent(
    {
      action: 'compound',
      steps: [
        { action: 'focus', entities: ['region.v1', 'region.fg4'], hemisphere: 'both', camera: null, keepCortex: true },
        { action: 'hemisphere', scope: 'entity', entities: ['region.v1'], side: 'L' },
        { action: 'hemisphere', scope: 'entity', entities: ['region.fg4'], side: 'R' },
      ],
    },
    { snapshot: base, catalog, grounding, request: 'show left V1 and right FG4' },
  );
  assert.deepEqual(okMixed.diagnostics, []);
  const afterMixed = applySceneCommands(base, okMixed.commands, catalog);
  assert.deepEqual(entityEffectiveHemispheres(afterMixed, catalog.entitiesById['region.v1']), { L: true, R: false, any: true });
  assert.deepEqual(entityEffectiveHemispheres(afterMixed, catalog.entitiesById['region.fg4']), { L: false, R: true, any: true });

  const badMixed = compileViewIntent(
    { action: 'focus', entities: ['region.v1', 'region.fg4'], hemisphere: 'L', camera: null, keepCortex: true },
    { snapshot: base, catalog, grounding, request: 'show left V1 and right FG4' },
  );
  assert.ok(badMixed.diagnostics.some((d) => d.code === 'EFFECT_HEMISPHERE_MISMATCH'));

  // "hide left V1" keeps right V1 visible and rejects hiding both sides
  const badHideV1 = compileViewIntent(
    { action: 'hide', entities: ['region.v1'] },
    { snapshot: base, catalog, grounding, request: 'hide left V1' },
  );
  assert.ok(badHideV1.diagnostics.length > 0);
  const okHideLeftV1 = compileViewIntent(
    { action: 'hemisphere', scope: 'entity', entities: ['region.v1'], side: 'R' },
    { snapshot: base, catalog, grounding, request: 'hide left V1' },
  );
  assert.deepEqual(okHideLeftV1.diagnostics, []);
  const afterHideLeft = applySceneCommands(base, okHideLeftV1.commands, catalog);
  assert.deepEqual(entityEffectiveHemispheres(afterHideLeft, catalog.entitiesById['region.v1']), { L: false, R: true, any: true });

  // Hidden OR: "show left optic radiation" rejects global-only hemisphere leaving OR hidden
  const orHidden = applySceneCommands(base, [{ type: 'visibility.set', entity: 'pathway.optic-radiation', visible: false }], catalog);
  const badHiddenOr = compileViewIntent(
    { action: 'hemisphere', scope: 'global', entities: [], side: 'L' },
    { snapshot: orHidden, catalog, grounding, request: 'show left optic radiation' },
  );
  assert.ok(badHiddenOr.diagnostics.length > 0);

  // Additive global-only side conflict: "also show left optic radiation" rejects adding both sides
  const badAddOr = compileViewIntent(
    { action: 'add', entities: ['pathway.optic-radiation'], hemisphere: 'L' },
    { snapshot: orHidden, catalog, grounding, request: 'also show left optic radiation' },
  );
  assert.ok(badAddOr.diagnostics.length > 0);

  // "show the left hemisphere" rejects isolating non-hemispheric anterior pathway while both global sides stay on
  const badLeftHemi = compileViewIntent(
    { action: 'focus', entities: ['pathway.anterior'], hemisphere: 'L', camera: null, keepCortex: true },
    { snapshot: base, catalog, grounding, request: 'show the left hemisphere' },
  );
  assert.ok(badLeftHemi.diagnostics.length > 0);

  // "show V1 from the left" is treated as lateral camera cue, not hemisphere L filter
  const latDomains = analyzeRequestDomains('show V1 from the left', grounding, base);
  assert.equal(latDomains.camera, true);
  assert.equal(latDomains.requestedHemisphere, null);
});

test('C6/F3/C7 closure: co-requested anatomy+preset, custom filter postconditions, plural fibres, and multi-target composition', async () => {
  const { catalog, grounding } = await buildFullGrounding();
  const base = createAtlasExploreSnapshot(catalog);

  // Co-requested anatomy + explicit preset allows compound
  for (const [query, expectedPreset] of [
    ['show the dorsal stream and filter fibres to extrastriate', 'fibre-filter.extrastriate'],
    ['show face areas and apply the ventral fibre filter', 'fibre-filter.ventral'],
  ]) {
    const schema = buildIntentGenerationSchema(query, grounding, base);
    assert.ok(collectActionConsts(schema).includes('compound'), `expected compound for "${query}"`);
    const compoundBranch = schema.properties.intent.oneOf.find((b) => b.properties?.action?.const === 'compound');
    const stepBranches = compoundBranch.properties.steps.items.oneOf;
    const presetBranch = stepBranches.find((b) => b.properties?.action?.const === 'filter_preset');
    assert.ok(presetBranch, `expected filter_preset inside compound for "${query}"`);
    assert.deepEqual(presetBranch.properties.preset.enum, [expectedPreset]);
  }

  // Custom connects-between filter (British/American plural)
  for (const query of ['filter fibres connecting V1 and FG4', 'show fibres connecting V1 and FG4']) {
    const badFocus = compileViewIntent(
      { action: 'focus', entities: ['region.v1', 'region.fg4'], hemisphere: 'both', camera: null, keepCortex: true },
      { snapshot: base, catalog, grounding, request: query },
    );
    assert.ok(badFocus.diagnostics.length > 0, `focus-only must fail for "${query}"`);

    const badPreset = compileViewIntent(
      { action: 'filter_preset', preset: 'fibre-filter.dorsal' },
      { snapshot: base, catalog, grounding, request: query },
    );
    assert.ok(badPreset.diagnostics.length > 0, `unrelated preset must fail for "${query}"`);

    const badAll = compileViewIntent(
      { action: 'filter_custom', mode: 'all', setA: [], setB: [] },
      { snapshot: base, catalog, grounding, request: query },
    );
    assert.ok(badAll.diagnostics.length > 0, `mode=all must fail for "${query}"`);

    const badOverwrite = compileViewIntent(
      {
        action: 'compound',
        steps: [
          { action: 'filter_custom', mode: 'connects-between', setA: ['region.v1'], setB: ['region.fg4'] },
          { action: 'filter_custom', mode: 'touches-any', setA: ['region.v1'], setB: [] },
        ],
      },
      { snapshot: base, catalog, grounding, request: query },
    );
    assert.ok(badOverwrite.diagnostics.length > 0, `conflicting second filter must fail for "${query}"`);

    const okCustom = compileViewIntent(
      { action: 'filter_custom', mode: 'connects-between', setA: ['region.v1'], setB: ['region.fg4'] },
      { snapshot: base, catalog, grounding, request: query },
    );
    assert.deepEqual(okCustom.diagnostics, []);
    const afterCustom = applySceneCommands(base, okCustom.commands, catalog);
    assert.equal(afterCustom.fibreFilter.mode, 'connects-between');
    assert.ok(afterCustom.visibility.entities.includes('layer.swm'));
  }

  // "show all fibres" unlocks mode=all
  const allFibres = compileViewIntent(
    { action: 'filter_custom', mode: 'all', setA: [], setB: [] },
    {
      snapshot: applySceneCommands(base, [{ type: 'fibre-filter.set', preset: null, mode: 'touches-any', setA: ['region.v1'], setB: [] }], catalog),
      catalog,
      grounding,
      request: 'show all fibres',
    },
  );
  assert.deepEqual(allFibres.diagnostics, []);

  // Multi-concept & focus+add+cutaway composition (C7)
  const dualSchema = buildIntentGenerationSchema('show the dorsal stream and the ventral stream', grounding, base);
  assert.ok(collectActionConsts(dualSchema).includes('focus_concept'));
  const eyeFace = compileViewIntent(
    { action: 'focus_concept', concepts: ['concept.eye-anterior'], hemisphere: 'both', camera: null, keepCortex: true },
    { snapshot: base, catalog, grounding, request: 'show me the eye and face' },
  );
  assert.ok(eyeFace.diagnostics.length > 0, 'eye-only proposal must fail for "eye and face"');
  const eyeFaceOk = compileViewIntent(
    {
      action: 'focus_concept',
      concepts: ['concept.eye-anterior', 'concept.face-network'],
      hemisphere: 'both',
      camera: null,
      keepCortex: true,
    },
    { snapshot: base, catalog, grounding, request: 'show me the eye and face' },
  );
  assert.deepEqual(eyeFaceOk.diagnostics, []);

  const facSchema = buildIntentGenerationSchema('show FG4 and also add amygdala with cutaway 45%', grounding, base);
  const facCompound = facSchema.properties.intent.oneOf.find((b) => b.properties?.action?.const === 'compound');
  assert.ok(facCompound, 'expected compound branch for focus+add+cutaway');
  const facActions = facCompound.properties.steps.items.oneOf.map((b) => b.properties.action.const);
  assert.ok(facActions.includes('focus'));
  assert.ok(facActions.includes('add'));
  assert.ok(facActions.includes('cutaway'));
});

test('R2 closure (F1, C3-C7, N3): pre-noun cutaway/opacity pairs, unresolved side clarify, apostrophe/hide negations, additive preservation, exact filter pairs, and distinct concepts', async () => {
  const { catalog, grounding } = await buildFullGrounding();
  const base = createAtlasExploreSnapshot(catalog);

  // F1 + N3: percentage before cutaway noun paired with material percentage
  const f1Cases = [
    ['50% cutaway and 20% opacity', 50, 0.2],
    ['50% cutaway and 80% transparent', 50, 0.2],
    ['a 50% slice with 30% opacity', 50, 0.3],
    ['give me a 60% cutaway and 10% opacity', 60, 0.1],
    ['70% cross-section and 25% opacity', 70, 0.25],
    ['50% cutaway plus 20% opacity', 50, 0.2],
  ];
  for (const [query, cut, op] of f1Cases) {
    const ok = compileViewIntent(
      { action: 'compound', steps: [{ action: 'cutaway', position: cut }, { action: 'material', tissueOpacity: op }] },
      { snapshot: base, catalog, grounding, request: query },
    );
    assert.deepEqual(ok.diagnostics, [], `expected clean compile for "${query}", got ${JSON.stringify(ok.diagnostics)}`);
  }
  const f1Swapped1 = compileViewIntent(
    { action: 'compound', steps: [{ action: 'cutaway', position: 20 }, { action: 'material', tissueOpacity: 0.2 }] },
    { snapshot: base, catalog, grounding, request: '50% cutaway and 20% opacity' },
  );
  assert.ok(f1Swapped1.diagnostics.some((d) => d.code === 'EFFECT_CUTAWAY_TARGET_MISMATCH'));
  const f1Swapped2 = compileViewIntent(
    { action: 'compound', steps: [{ action: 'cutaway', position: 80 }, { action: 'material', tissueOpacity: 0.2 }] },
    { snapshot: base, catalog, grounding, request: '50% cutaway and 80% transparent' },
  );
  assert.ok(f1Swapped2.diagnostics.some((d) => d.code === 'EFFECT_CUTAWAY_TARGET_MISMATCH'));

  // C3: unresolved anatomy with side cue must clarify (never flip global hemisphere)
  for (const query of ['show left skull', 'show left unicorn cortex', 'show right skull']) {
    const schema = buildIntentGenerationSchema(query, grounding, base);
    assert.deepEqual(collectActionConsts(schema), ['clarify'], `expected clarify-only for "${query}"`);
    const badGlobal = compileViewIntent(
      { action: 'hemisphere', scope: 'global', entities: [], side: 'L' },
      { snapshot: base, catalog, grounding, request: query },
    );
    assert.ok(badGlobal.diagnostics.length > 0, `must reject global hemisphere on "${query}"`);
  }
  const validGlobal = buildIntentGenerationSchema('show the left hemisphere', grounding, base);
  assert.deepEqual(collectActionConsts(validGlobal), ['hemisphere']);

  // C4: negated controls, curly apostrophe preservation, negated hide, decimal transparency complement
  const badDoNotSet = compileViewIntent(
    {
      action: 'compound',
      steps: [
        { action: 'focus', entities: ['region.v1'], hemisphere: 'both', camera: null, keepCortex: true },
        { action: 'cutaway', position: 50 },
      ],
    },
    { snapshot: base, catalog, grounding, request: 'show V1 and do not set cutaway to 50%' },
  );
  assert.ok(badDoNotSet.diagnostics.length > 0);

  for (const badOp of [1, 0.9]) {
    const badCurly = compileViewIntent(
      {
        action: 'compound',
        steps: [
          { action: 'focus', entities: ['region.v1'], hemisphere: 'both', camera: null, keepCortex: true },
          { action: 'material', tissueOpacity: badOp },
        ],
      },
      { snapshot: base, catalog, grounding, request: 'show V1 and don\u2019t change opacity' },
    );
    assert.ok(badCurly.diagnostics.length > 0, `curly apostrophe preservation must reject opacity ${badOp}`);
  }

  const doNotHideSchema = buildIntentGenerationSchema('do not hide V1', grounding, base);
  assert.deepEqual(collectActionConsts(doNotHideSchema), ['clarify']);
  const badDoNotHide = compileViewIntent(
    { action: 'hide', entities: ['region.v1'] },
    { snapshot: base, catalog, grounding, request: 'do not hide V1' },
  );
  assert.ok(badDoNotHide.diagnostics.length > 0);

  const badDecTrans = compileViewIntent(
    { action: 'material', tissueOpacity: 0.8 },
    { snapshot: base, catalog, grounding, request: 'make cortex 0.8 transparent' },
  );
  assert.ok(badDecTrans.diagnostics.some((d) => d.code === 'EFFECT_MATERIAL_TARGET_MISMATCH'));
  const okDecTrans = compileViewIntent(
    { action: 'material', tissueOpacity: 0.2 },
    { snapshot: base, catalog, grounding, request: 'make cortex 0.8 transparent' },
  );
  assert.deepEqual(okDecTrans.diagnostics, []);

  const badDontTrans = compileViewIntent(
    { action: 'material', tissueOpacity: 0.04 },
    { snapshot: base, catalog, grounding, request: "don't make the cortex transparent" },
  );
  assert.ok(badDontTrans.diagnostics.length > 0);

  // C5: additive coordinated objects keep existing entities & effective masks; standalone hemisphere cannot bypass focus isolation
  const bothHidden = applySceneCommands(
    base,
    [
      { type: 'visibility.set', entity: 'region.v1', visible: false },
      { type: 'visibility.set', entity: 'region.fg4', visible: false },
    ],
    catalog,
  );
  const coordSchema = buildIntentGenerationSchema('also show left V1 and right FG4', grounding, bothHidden);
  assert.equal(collectActionConsts(coordSchema).includes('focus'), false);
  const badCoordFocus = compileViewIntent(
    {
      action: 'compound',
      steps: [
        { action: 'focus', entities: ['region.fg4'], hemisphere: 'both', camera: null, keepCortex: true },
        { action: 'add', entities: ['region.v1'], hemisphere: 'L' },
        { action: 'hemisphere', scope: 'entity', entities: ['region.fg4'], side: 'R' },
      ],
    },
    { snapshot: bothHidden, catalog, grounding, request: 'also show left V1 and right FG4' },
  );
  assert.ok(badCoordFocus.diagnostics.some((d) => d.code === 'EFFECT_ADD_DROPPED_EXISTING'));

  const okCoordAdd = compileViewIntent(
    {
      action: 'compound',
      steps: [
        { action: 'add', entities: ['region.v1'], hemisphere: 'L' },
        { action: 'add', entities: ['region.fg4'], hemisphere: 'R' },
      ],
    },
    { snapshot: bothHidden, catalog, grounding, request: 'also show left V1 and right FG4' },
  );
  assert.deepEqual(okCoordAdd.diagnostics, []);
  const afterCoord = applySceneCommands(bothHidden, okCoordAdd.commands, catalog);
  assert.equal(afterCoord.visibility.entities.length, base.visibility.entities.length);
  assert.deepEqual(entityEffectiveHemispheres(afterCoord, catalog.entitiesById['region.v1']), { L: true, R: false, any: true });
  assert.deepEqual(entityEffectiveHemispheres(afterCoord, catalog.entitiesById['region.fg4']), { L: false, R: true, any: true });

  const globalROnlyV1Hidden = applySceneCommands(
    base,
    [
      { type: 'visibility.set', entity: 'region.v1', visible: false },
      { type: 'hemispheres.set-global', L: false, R: true },
    ],
    catalog,
  );
  const widenSchema = buildIntentGenerationSchema('also show left V1', grounding, globalROnlyV1Hidden);
  assert.deepEqual(collectActionConsts(widenSchema), ['clarify']);

  const badHemiBypass = compileViewIntent(
    { action: 'hemisphere', scope: 'entity', entities: ['pathway.optic-radiation'], side: 'L' },
    { snapshot: base, catalog, grounding, request: 'show left optic radiation' },
  );
  assert.ok(badHemiBypass.diagnostics.some((d) => d.code === 'EFFECT_UNREQUESTED_TARGET'));

  // C6: qualified "all fibres connecting", plain "clear filter", and exact connects-between pair
  const badResetOnPair = compileViewIntent(
    { action: 'filter_custom', mode: 'all', setA: [], setB: [] },
    { snapshot: base, catalog, grounding, request: 'show all fibres connecting V1 and FG4' },
  );
  assert.ok(badResetOnPair.diagnostics.length > 0);
  const okPairAll = compileViewIntent(
    { action: 'filter_custom', mode: 'connects-between', setA: ['region.v1'], setB: ['region.fg4'] },
    { snapshot: base, catalog, grounding, request: 'show all fibres connecting V1 and FG4' },
  );
  assert.deepEqual(okPairAll.diagnostics, []);

  const badPresetClear = compileViewIntent(
    { action: 'filter_preset', preset: 'fibre-filter.dorsal' },
    { snapshot: base, catalog, grounding, request: 'clear filter' },
  );
  assert.ok(badPresetClear.diagnostics.length > 0);
  const okClear = compileViewIntent(
    { action: 'filter_custom', mode: 'all', setA: [], setB: [] },
    { snapshot: base, catalog, grounding, request: 'clear filter' },
  );
  assert.deepEqual(okClear.diagnostics, []);

  const badWithin = compileViewIntent(
    { action: 'filter_custom', mode: 'connects-within', setA: ['region.v1', 'region.fg4'], setB: [] },
    { snapshot: base, catalog, grounding, request: 'show fibres between V1 and FG4' },
  );
  assert.ok(badWithin.diagnostics.some((d) => d.code === 'EFFECT_FILTER_MODE_MISMATCH'));
  const badSelfPair = compileViewIntent(
    { action: 'filter_custom', mode: 'connects-between', setA: ['region.fg4'], setB: ['region.fg4'] },
    { snapshot: base, catalog, grounding, request: 'show fibres between V1 and FG4' },
  );
  assert.ok(badSelfPair.diagnostics.length > 0);
  const badOverlapPair = compileViewIntent(
    { action: 'filter_custom', mode: 'connects-between', setA: ['region.v1', 'region.fg4'], setB: ['region.fg4'] },
    { snapshot: base, catalog, grounding, request: 'show fibres between V1 and FG4' },
  );
  assert.ok(badOverlapPair.diagnostics.some((d) => d.code === 'EFFECT_FILTER_PAIR_MISMATCH'));
  const okExactReversed = compileViewIntent(
    { action: 'filter_custom', mode: 'connects-between', setA: ['region.fg4'], setB: ['region.v1'] },
    { snapshot: base, catalog, grounding, request: 'show fibres between V1 and FG4' },
  );
  assert.deepEqual(okExactReversed.diagnostics, []);

  // C7: duplicate concepts rejected for multi-concept request
  const badDupConcept = compileViewIntent(
    {
      action: 'focus_concept',
      concepts: ['concept.face-network', 'concept.face-network'],
      hemisphere: 'both',
      camera: null,
      keepCortex: true,
    },
    { snapshot: base, catalog, grounding, request: 'show face and memory' },
  );
  assert.ok(badDupConcept.diagnostics.some((d) => d.code === 'EFFECT_MISSING_REQUESTED_TARGET'));
  const okDistinctConcepts = compileViewIntent(
    {
      action: 'focus_concept',
      concepts: ['concept.face-network', 'concept.memory'],
      hemisphere: 'both',
      camera: null,
      keepCortex: true,
    },
    { snapshot: base, catalog, grounding, request: 'show face and memory' },
  );
  assert.deepEqual(okDistinctConcepts.diagnostics, []);
});

test('R3 closure (F1-R3, R3-N1, C1, C3, C4, C5): joint exclusive target assigner, control-clause operand guard, negated resets, and scoped mask preservation', async () => {
  const { catalog, grounding } = await buildFullGrounding();
  const base = createAtlasExploreSnapshot(catalog);

  // F1-R3 + R3-N1: material-first terse pairs and "from X to Y"
  const f1R3Cases = [
    ['opacity 20% cutaway 50%', 50, 0.2, 20],
    ['transparency 20% cutaway 50%', 50, 0.8, 20],
    ['set transparency 20% cutaway 50%', 50, 0.8, 20],
    ['opacity 30% slice 60%', 60, 0.3, 30],
    ['opacity at 30% slice at 60%', 60, 0.3, 30],
    ['make it transparent 40% cross-section 70%', 70, 0.6, 40],
    ['cutaway 50% opacity 20%', 50, 0.2, 20],
  ];
  for (const [query, cut, op, badCut] of f1R3Cases) {
    const ok = compileViewIntent(
      { action: 'compound', steps: [{ action: 'cutaway', position: cut }, { action: 'material', tissueOpacity: op }] },
      { snapshot: base, catalog, grounding, request: query },
    );
    assert.deepEqual(ok.diagnostics, [], `expected clean compile for "${query}", got ${JSON.stringify(ok.diagnostics)}`);
    const bad = compileViewIntent(
      { action: 'compound', steps: [{ action: 'cutaway', position: badCut }, { action: 'material', tissueOpacity: op }] },
      { snapshot: base, catalog, grounding, request: query },
    );
    assert.ok(
      bad.diagnostics.some((d) => d.code === 'EFFECT_CUTAWAY_TARGET_MISMATCH'),
      `expected EFFECT_CUTAWAY_TARGET_MISMATCH for swapped "${query}"`,
    );
  }
  const rangeOk = compileViewIntent(
    { action: 'cutaway', position: 60 },
    { snapshot: base, catalog, grounding, request: 'change the cutaway from 30% to 60%' },
  );
  assert.deepEqual(rangeOk.diagnostics, []);
  const rangeBad = compileViewIntent(
    { action: 'cutaway', position: 30 },
    { snapshot: base, catalog, grounding, request: 'change the cutaway from 30% to 60%' },
  );
  assert.ok(rangeBad.diagnostics.some((d) => d.code === 'EFFECT_CUTAWAY_TARGET_MISMATCH'));

  // Ambiguous single number between two domains belongs to NEITHER domain
  for (const ambig of ['cutaway 20% opacity', 'slice 30% transparent']) {
    const d = analyzeRequestDomains(ambig, grounding, base);
    assert.equal(d.cutawayTarget, null, `expected null cutawayTarget for ambiguous "${ambig}"`);
    assert.equal(d.materialTarget, null, `expected null materialTarget for ambiguous "${ambig}"`);
  }

  // C3: control clause with unresolved operand clarifies the entire request (both full and restricted scenes)
  const rightOnly = applySceneCommands(base, [{ type: 'hemispheres.set-global', L: false, R: true }], catalog);
  for (const startSnap of [base, rightOnly]) {
    for (const q of ['make the left skull transparent', 'set left skull opacity to 20%']) {
      const schema = buildIntentGenerationSchema(q, grounding, startSnap);
      assert.deepEqual(collectActionConsts(schema), ['clarify'], `expected clarify-only for "${q}"`);
      const badComp = compileViewIntent(
        {
          action: 'compound',
          steps: [
            { action: 'material', tissueOpacity: 0.04 },
            { action: 'hemisphere', scope: 'global', entities: [], side: 'L' },
          ],
        },
        { snapshot: startSnap, catalog, grounding, request: q },
      );
      assert.ok(badComp.diagnostics.length > 0);
      const badMat = compileViewIntent(
        { action: 'material', tissueOpacity: 0.2 },
        { snapshot: startSnap, catalog, grounding, request: q },
      );
      assert.ok(badMat.diagnostics.length > 0);
    }
  }
  const canLeftHemi = buildIntentGenerationSchema('Can you show the left hemisphere?', grounding, base);
  assert.deepEqual(collectActionConsts(canLeftHemi), ['hemisphere']);

  // C4: negated reset / turn-off / clear filter
  const halfCut = applySceneCommands(base, [{ type: 'cutaway.set', position: 50 }], catalog);
  for (const q of [
    'do not turn off cutaway',
    "don't reset cutaway",
    'do not remove cutaway',
    'never clear the cutaway',
    'do not disable the cutaway',
    "don't switch off the cutaway",
  ]) {
    const bad = compileViewIntent(
      { action: 'cutaway', position: 0 },
      { snapshot: halfCut, catalog, grounding, request: q },
    );
    assert.ok(bad.diagnostics.length > 0, `negated reset "${q}" must reject cutaway=0`);
  }
  const badFocusReset = compileViewIntent(
    {
      action: 'compound',
      steps: [
        { action: 'focus', entities: ['region.v1'], hemisphere: 'both', camera: null, keepCortex: true },
        { action: 'cutaway', position: 0 },
      ],
    },
    { snapshot: halfCut, catalog, grounding, request: 'show V1 and do not turn off cutaway' },
  );
  assert.ok(badFocusReset.diagnostics.length > 0);
  const okFocusKeepCut = compileViewIntent(
    { action: 'focus', entities: ['region.v1'], hemisphere: 'both', camera: null, keepCortex: true },
    { snapshot: halfCut, catalog, grounding, request: 'show V1 and do not turn off cutaway' },
  );
  assert.deepEqual(okFocusKeepCut.diagnostics, []);

  assert.deepEqual(collectActionConsts(buildIntentGenerationSchema('do not turn off V1', grounding, base)), ['clarify']);
  assert.ok(
    compileViewIntent(
      { action: 'hide', entities: ['region.v1'] },
      { snapshot: base, catalog, grounding, request: 'do not turn off V1' },
    ).diagnostics.length > 0,
  );

  const filtered = applySceneCommands(
    base,
    [{ type: 'fibre-filter.set', preset: null, mode: 'connects-between', setA: ['region.v1'], setB: ['region.fg4'] }],
    catalog,
  );
  assert.ok(
    compileViewIntent(
      { action: 'filter_custom', mode: 'all', setA: [], setB: [] },
      { snapshot: filtered, catalog, grounding, request: "don't clear filter" },
    ).diagnostics.length > 0,
  );

  // Affirmative controls still pass
  assert.deepEqual(
    compileViewIntent(
      { action: 'cutaway', position: 0 },
      { snapshot: halfCut, catalog, grounding, request: 'turn off cutaway' },
    ).diagnostics,
    [],
  );

  // C5: add+hide under global R rejects widening 53 unrelated masks; entity hemisphere on 57-entity R-only clarifies
  const globalRV1Hidden = applySceneCommands(
    rightOnly,
    [{ type: 'visibility.set', entity: 'region.v1', visible: false }],
    catalog,
  );
  const badWidenAddHide = compileViewIntent(
    {
      action: 'compound',
      steps: [
        { action: 'add', entities: ['region.v1'], hemisphere: 'both' },
        { action: 'hide', entities: ['region.fg4'] },
      ],
    },
    { snapshot: globalRV1Hidden, catalog, grounding, request: 'also show V1 and hide FG4' },
  );
  assert.ok(
    badWidenAddHide.diagnostics.some((d) => d.code === 'EFFECT_ADD_CHANGED_EXISTING_HEMISPHERE'),
    `expected EFFECT_ADD_CHANGED_EXISTING_HEMISPHERE, got ${JSON.stringify(badWidenAddHide.diagnostics.map((d) => d.code))}`,
  );
  const okKeepAddHide = compileViewIntent(
    {
      action: 'compound',
      steps: [
        { action: 'add', entities: ['region.v1'], hemisphere: 'keep' },
        { action: 'hide', entities: ['region.fg4'] },
      ],
    },
    { snapshot: globalRV1Hidden, catalog, grounding, request: 'also show V1 and hide FG4' },
  );
  assert.deepEqual(okKeepAddHide.diagnostics, []);
  const afterKeep = applySceneCommands(globalRV1Hidden, okKeepAddHide.commands, catalog);
  assert.deepEqual(afterKeep.hemispheres.global, { L: false, R: true });
  assert.equal(afterKeep.visibility.entities.includes('region.v1'), true);
  assert.equal(afterKeep.visibility.entities.includes('region.fg4'), false);

  for (const q of ['set left V1 hemisphere', 'set left optic radiation hemisphere']) {
    assert.deepEqual(
      collectActionConsts(buildIntentGenerationSchema(q, grounding, rightOnly)),
      ['clarify'],
      `expected clarify-only on 57-entity right-only Atlas for "${q}"`,
    );
  }
});

test('R4 closure (R4-C3, R4-NUM, C3, C4, R4-N4): ordinary control phrasings restored, left-skull surface clarified, sentence-period/percent pairs enforced, and split-particle/entity negations blocked', async () => {
  const { catalog, grounding } = await buildFullGrounding();
  const base = createAtlasExploreSnapshot(catalog);
  const opaqueSnap = applySceneCommands(base, [{ type: 'material.set', tissueOpacity: 0.7 }], catalog);
  const rightOnly = applySceneCommands(base, [{ type: 'hemispheres.set-global', L: false, R: true }], catalog);
  const filtered = applySceneCommands(
    base,
    [{ type: 'fibre-filter.set', preset: null, mode: 'connects-between', setA: ['region.v1'], setB: ['region.fg4'] }],
    catalog,
  );

  // R4-C3: all 18 ordinary side-free control phrasings are unblocked (not clarify-only) and accept valid intent
  const ordinaryControls = [
    ['lower the opacity to 20%', { action: 'material', tissueOpacity: 0.2 }, base, { action: 'material', tissueOpacity: 0.8 }],
    ['increase opacity to 50%', { action: 'material', tissueOpacity: 0.5 }, base, { action: 'material', tissueOpacity: 0.2 }],
    ['raise the opacity to 80%', { action: 'material', tissueOpacity: 0.8 }, base, { action: 'material', tissueOpacity: 0.2 }],
    ['reduce opacity to 0.2', { action: 'material', tissueOpacity: 0.2 }, base, { action: 'material', tissueOpacity: 0.8 }],
    ['increase the opacity', { action: 'material', tissueOpacity: 0.5 }, base, null],
    ['decrease the opacity', { action: 'material', tissueOpacity: 0.2 }, opaqueSnap, null],
    ['increase the cutaway to 60%', { action: 'cutaway', position: 60 }, base, { action: 'cutaway', position: 20 }],
    ['lower the cutaway to 20%', { action: 'cutaway', position: 20 }, base, { action: 'cutaway', position: 60 }],
    ['I want a 50% cutaway', { action: 'cutaway', position: 50 }, base, { action: 'cutaway', position: 20 }],
    ['now cutaway 50%', { action: 'cutaway', position: 50 }, base, { action: 'cutaway', position: 20 }],
    ['cutaway 50% again', { action: 'cutaway', position: 50 }, base, { action: 'cutaway', position: 20 }],
    ['cutaway 50% now', { action: 'cutaway', position: 50 }, base, { action: 'cutaway', position: 20 }],
    ['slice it halfway', { action: 'cutaway', position: 50 }, base, null],
    ['make the brain semi-transparent', { action: 'material', tissueOpacity: 0.1 }, opaqueSnap, { action: 'material', tissueOpacity: 0.8 }],
    ['not so transparent', { action: 'material', tissueOpacity: 0.8 }, base, { action: 'material', tissueOpacity: 0.04 }],
    ['start the animation', { action: 'playback', playing: true, speed: 60, settled: false }, base, null],
    ['double the speed', { action: 'playback', playing: true, speed: 120, settled: false }, base, null],
    ['speed 2x', { action: 'playback', playing: true, speed: 120, settled: false }, base, null],
  ];
  for (const [query, goodIntent, snap, badIntent] of ordinaryControls) {
    const actions = collectActionConsts(buildIntentGenerationSchema(query, grounding, snap));
    assert.notDeepEqual(actions, ['clarify'], `ordinary control "${query}" must not be forced to clarify`);
    const ok = compileViewIntent(goodIntent, { snapshot: snap, catalog, grounding, request: query });
    assert.deepEqual(ok.diagnostics, [], `expected clean compile for "${query}", got ${JSON.stringify(ok.diagnostics)}`);
    if (badIntent) {
      const bad = compileViewIntent(badIntent, { snapshot: snap, catalog, grounding, request: query });
      assert.ok(bad.diagnostics.length > 0, `expected mismatched value rejected for "${query}"`);
    }
  }

  // C3: side-qualified unresolved cortex-alias operands still clarify on full and restricted scenes
  for (const startSnap of [base, rightOnly]) {
    for (const q of [
      'make the left skull surface transparent',
      'make the left skull shell transparent',
      'set left skull surface opacity to 20%',
    ]) {
      assert.deepEqual(collectActionConsts(buildIntentGenerationSchema(q, grounding, startSnap)), ['clarify']);
      assert.ok(
        compileViewIntent(
          { action: 'material', tissueOpacity: 0.04 },
          { snapshot: startSnap, catalog, grounding, request: q },
        ).diagnostics.length > 0,
      );
    }
  }
  assert.deepEqual(
    compileViewIntent(
      { action: 'material', tissueOpacity: 0.04 },
      { snapshot: opaqueSnap, catalog, grounding, request: 'make the cortical surface transparent' },
    ).diagnostics,
    [],
  );

  // R4-NUM: sentence-ending periods, written "percent", and ambiguous control targets -> clarify
  const punctuatedPairs = [
    ['set cutaway to 50% and opacity to 0.2.', 50, 0.2, 50, 0.9],
    ['set opacity to 0.2 and cutaway to 50.', 50, 0.2, 90, 0.2],
    ['cutaway 50% opacity 0.2.', 50, 0.2, 90, 0.9],
    ['set cutaway to 50 and opacity to 20 percent', 50, 0.2, 50, 0.9],
  ];
  for (const [q, cOk, mOk, cBad, mBad] of punctuatedPairs) {
    assert.deepEqual(
      compileViewIntent(
        { action: 'compound', steps: [{ action: 'cutaway', position: cOk }, { action: 'material', tissueOpacity: mOk }] },
        { snapshot: base, catalog, grounding, request: q },
      ).diagnostics,
      [],
      `expected clean compile for "${q}"`,
    );
    assert.ok(
      compileViewIntent(
        { action: 'compound', steps: [{ action: 'cutaway', position: cBad }, { action: 'material', tissueOpacity: mBad }] },
        { snapshot: base, catalog, grounding, request: q },
      ).diagnostics.length > 0,
      `expected wrong pair rejected for "${q}"`,
    );
  }
  for (const ambig of ['cutaway 20% opacity', 'slice 30% transparent']) {
    assert.deepEqual(collectActionConsts(buildIntentGenerationSchema(ambig, grounding, base)), ['clarify']);
    assert.ok(
      compileViewIntent(
        { action: 'compound', steps: [{ action: 'cutaway', position: 90 }, { action: 'material', tissueOpacity: 0.9 }] },
        { snapshot: base, catalog, grounding, request: ambig },
      ).diagnostics.length > 0,
    );
  }

  // C4: split-particle negated filter resets and entity-object negated hides with side words
  for (const q of [
    'do not turn the filter off',
    'don\u2019t turn the filter off',
    'never switch the fibre filter off',
  ]) {
    assert.ok(
      compileViewIntent(
        { action: 'filter_custom', mode: 'all', setA: [], setB: [] },
        { snapshot: filtered, catalog, grounding, request: q },
      ).diagnostics.length > 0,
      `negated reset "${q}" must reject clearing filter`,
    );
  }
  for (const q of [
    'show V1 and do not turn off left FG4',
    'do not remove left FG4',
    'do not disable left FG4',
  ]) {
    assert.deepEqual(collectActionConsts(buildIntentGenerationSchema(q, grounding, base)), ['clarify']);
    assert.ok(
      compileViewIntent(
        { action: 'focus', entities: ['region.v1'], hemisphere: 'both', camera: null, keepCortex: true },
        { snapshot: base, catalog, grounding, request: q },
      ).diagnostics.length > 0,
      `must not hide protected FG4 on "${q}"`,
    );
  }
});

test('R5 closure (R5-C1): symmetric qualitative material polarity, fail-closed backstop, cross-clause conflict, and guardrails', async () => {
  const { catalog, grounding } = await buildFullGrounding();
  const base = createAtlasExploreSnapshot(catalog);
  const opaqueSnap = applySceneCommands(base, [{ type: 'material.set', tissueOpacity: 0.7 }], catalog);

  // R5 §3 Table 1 (13 rows) + Table 2 sibling forms (12 rows)
  const expectedPolarityRows = [
    // Table 1: wants more transparent (max 0.25)
    ['too opaque', 'max'],
    ["it's too opaque", 'max'],
    ['not so opaque', 'max'],
    ['not too opaque', 'max'],
    ['never opaque', 'max'],
    ['stop making it opaque', 'max'],
    // Table 1: wants more opaque (min 0.5)
    ['too transparent', 'min'],
    ['it is too transparent', 'min'],
    ['not too transparent', 'min'],
    ['not too translucent', 'min'],
    ['never transparent', 'min'],
    ['never translucent', 'min'],
    ['stop making it transparent', 'min'],
    // Table 2: symmetric sibling forms
    ...['not that', 'not very', 'not as', 'no more'].flatMap((prefix) => [
      [`${prefix} transparent`, 'min'],
      [`${prefix} translucent`, 'min'],
      [`${prefix} opaque`, 'max'],
    ]),
  ];

  for (const [query, polarity] of expectedPolarityRows) {
    const goodOpacity = polarity === 'min' ? 0.65 : 0.04;
    const badOpacity = polarity === 'min' ? 0.04 : 0.65;
    for (const snap of [base, opaqueSnap]) {
      const actions = collectActionConsts(buildIntentGenerationSchema(query, grounding, snap));
      assert.deepEqual(actions, ['material'], `expected material schema for "${query}"`);
      const ok = compileViewIntent(
        { action: 'material', tissueOpacity: goodOpacity },
        { snapshot: snap, catalog, grounding, request: query },
      );
      assert.deepEqual(ok.diagnostics, [], `expected clean compile for "${query}" on ${snap.material.tissueOpacity}`);
      const bad = compileViewIntent(
        { action: 'material', tissueOpacity: badOpacity },
        { snapshot: snap, catalog, grounding, request: query },
      );
      assert.ok(
        bad.diagnostics.some((d) => d.code === 'EFFECT_MATERIAL_TARGET_MISMATCH'),
        `expected EFFECT_MATERIAL_TARGET_MISMATCH for inverted "${query}" on ${snap.material.tissueOpacity}, got ${JSON.stringify(bad.diagnostics)}`,
      );
    }
  }

  // Fail-closed backstop & cross-clause contradictions -> clarify-only
  const failClosedRows = [
    'not completely transparent',
    'not quite opaque',
    'barely transparent',
    'hardly opaque',
    'avoid making it opaque',
    "don't leave it transparent",
    "shouldn't be transparent",
    "it isn't opaque",
    "it isn't transparent",
    'not so transparent, opacity 20%',
  ];
  for (const query of failClosedRows) {
    for (const snap of [base, opaqueSnap]) {
      assert.deepEqual(
        collectActionConsts(buildIntentGenerationSchema(query, grounding, snap)),
        ['clarify'],
        `expected clarify-only schema for "${query}"`,
      );
      const rejected = compileViewIntent(
        { action: 'material', tissueOpacity: 0.04 },
        { snapshot: snap, catalog, grounding, request: query },
      );
      assert.ok(
        rejected.diagnostics.some((d) => d.code === 'EFFECT_REQUEST_REQUIRES_CLARIFY'),
        `expected EFFECT_REQUEST_REQUIRES_CLARIFY for "${query}", got ${JSON.stringify(rejected.diagnostics)}`,
      );
    }
  }

  // Guardrails: insufficient polarity, contrastive pairs, semi-transparent, and existing negations
  const guardrails = [
    ["isn't opaque enough", 'min'],
    ["isn't transparent enough", 'max'],
    ['make it opaque, not transparent', 'min'],
    ['make it transparent, not opaque', 'max'],
    ['make the brain semi-transparent', 'max'],
    ['less opaque', 'max'],
    ['not opaque', 'max'],
    ['less transparent', 'min'],
    ['not transparent', 'min'],
    ['no longer transparent', 'min'],
  ];
  for (const [query, polarity] of guardrails) {
    const goodOpacity = polarity === 'min' ? 0.65 : 0.04;
    const badOpacity = polarity === 'min' ? 0.04 : 0.65;
    assert.deepEqual(
      collectActionConsts(buildIntentGenerationSchema(query, grounding, base)),
      ['material'],
      `expected material schema for guardrail "${query}"`,
    );
    assert.deepEqual(
      compileViewIntent(
        { action: 'material', tissueOpacity: goodOpacity },
        { snapshot: base, catalog, grounding, request: query },
      ).diagnostics,
      [],
      `expected clean compile for guardrail "${query}"`,
    );
    assert.ok(
      compileViewIntent(
        { action: 'material', tissueOpacity: badOpacity },
        { snapshot: base, catalog, grounding, request: query },
      ).diagnostics.some((d) => d.code === 'EFFECT_MATERIAL_TARGET_MISMATCH'),
      `expected inverted guardrail "${query}" rejected`,
    );
  }
});

test('R6 closure (R6-C1): positive-frame allow-list, symmetric transparency noun direction, and unlisted-modifier property check', async () => {
  const { catalog, grounding } = await buildFullGrounding();
  const base = createAtlasExploreSnapshot(catalog);
  const opaqueSnap = applySceneCommands(base, [{ type: 'material.set', tissueOpacity: 0.7 }], catalog);

  // 1. Symmetric noun-direction table
  const nounDirectionRows = [
    ['decrease the transparency', 'min'],
    ['reduce the transparency', 'min'],
    ['lower the transparency', 'min'],
    ['reduce translucency', 'min'],
    ['decrease the translucency', 'min'],
    ['less transparency', 'min'],
    ['less translucency', 'min'],
    ['increase transparency', 'max'],
    ['raise the transparency', 'max'],
    ['more transparency', 'max'],
    ['increase the translucency', 'max'],
  ];
  for (const [query, polarity] of nounDirectionRows) {
    const goodOpacity = polarity === 'min' ? 0.65 : 0.04;
    const badOpacity = polarity === 'min' ? 0.04 : 0.65;
    for (const snap of [base, opaqueSnap]) {
      assert.deepEqual(
        collectActionConsts(buildIntentGenerationSchema(query, grounding, snap)),
        ['material'],
        `expected material schema for "${query}"`,
      );
      assert.deepEqual(
        compileViewIntent(
          { action: 'material', tissueOpacity: goodOpacity },
          { snapshot: snap, catalog, grounding, request: query },
        ).diagnostics,
        [],
        `expected clean compile for "${query}" on ${snap.material.tissueOpacity}`,
      );
      assert.ok(
        compileViewIntent(
          { action: 'material', tissueOpacity: badOpacity },
          { snapshot: snap, catalog, grounding, request: query },
        ).diagnostics.some((d) => d.code === 'EFFECT_MATERIAL_TARGET_MISMATCH'),
        `expected inverted value rejected for "${query}" on ${snap.material.tissueOpacity}`,
      );
    }
  }

  // 2. Remaining R6-C1 rows -> clarify-only and reject material edits on both snapshots
  const failClosedRows = [
    'I do not want the cortex to be transparent',
    'never ever make the cortex transparent',
    "I wouldn't want the cortex surface to look transparent",
    'I do not want the cortex to be opaque',
    "I don't really want the brain to be opaque",
    'make it non-transparent',
    "it's overly opaque",
    'excessively opaque',
    'the brain is overly transparent',
    'quit making it opaque',
    'nothing opaque',
    'far from transparent',
    'rather than opaque',
    'instead of opaque',
    'opaque no more',
    'un-opaque',
    'neither opaque',
    'nor transparent',
    "don't decrease the transparency",
    'do not increase transparency',
    'not less transparent',
  ];
  for (const query of failClosedRows) {
    for (const snap of [base, opaqueSnap]) {
      assert.deepEqual(
        collectActionConsts(buildIntentGenerationSchema(query, grounding, snap)),
        ['clarify'],
        `expected clarify-only schema for "${query}"`,
      );
      const rejected = compileViewIntent(
        { action: 'material', tissueOpacity: 0.04 },
        { snapshot: snap, catalog, grounding, request: query },
      );
      assert.ok(
        rejected.diagnostics.some((d) => d.code === 'EFFECT_REQUEST_REQUIRES_CLARIFY'),
        `expected EFFECT_REQUEST_REQUIRES_CLARIFY for "${query}", got ${JSON.stringify(rejected.diagnostics)}`,
      );
    }
  }

  // 3. Property-style invariant: unlisted modifiers in preserving frames never derive bare polarity
  const prefixes = ['', 'make it', 'make the cortex', 'please make the brain'];
  const modifiers = [
    'overly', 'excessively', 'barely', 'hardly', 'quit', 'cease',
    'avoid', 'without', 'nothing', 'neither', 'nor',
    'far from', 'rather than', 'instead of', 'never ever', 'do not really', 'foobar',
  ];
  const polarities = [
    ['transparent', 0.04],
    ['translucent', 0.04],
    ['opaque', 0.65],
  ];
  for (const [word, bareOpacity] of polarities) {
    for (const prefix of prefixes) {
      for (const mod of modifiers) {
        const query = `${prefix} ${mod} ${word}`.trim();
        const actions = collectActionConsts(buildIntentGenerationSchema(query, grounding, base));
        const res = compileViewIntent(
          { action: 'material', tissueOpacity: bareOpacity },
          { snapshot: base, catalog, grounding, request: query },
        );
        assert.ok(
          (actions.length === 1 && actions[0] === 'clarify') ||
          res.diagnostics.length > 0,
          `unlisted modifier must never derive bare polarity for "${query}" (actions=${actions}, diag=${JSON.stringify(res.diagnostics)})`,
        );
      }
      for (const variant of [
        `${prefix} non-${word}`.trim(),
        `${prefix} un-${word}`.trim(),
        `${prefix} ${word} no more`.trim(),
        `${prefix} ${word} foobar`.trim(),
      ]) {
        const actions = collectActionConsts(buildIntentGenerationSchema(variant, grounding, base));
        assert.deepEqual(actions, ['clarify'], `expected clarify-only schema for "${variant}"`);
      }
    }
  }

  // 4. Positive-frame guardrails
  const positiveGuardrails = [
    ['make it transparent', 0.04, 0.65, ['material']],
    ['make it opaque', 0.65, 0.04, ['material']],
    ['make the cortex see-through', 0.04, 0.65, ['material']],
    ['make the brain semi-transparent', 0.1, 0.8, ['material']],
  ];
  for (const [query, goodOpacity, badOpacity, expectedActions] of positiveGuardrails) {
    assert.deepEqual(
      collectActionConsts(buildIntentGenerationSchema(query, grounding, base)),
      expectedActions,
      `expected ${expectedActions} for "${query}"`,
    );
    assert.deepEqual(
      compileViewIntent(
        { action: 'material', tissueOpacity: goodOpacity },
        { snapshot: opaqueSnap, catalog, grounding, request: query },
      ).diagnostics,
      [],
      `expected clean compile for "${query}"`,
    );
    assert.ok(
      compileViewIntent(
        { action: 'material', tissueOpacity: badOpacity },
        { snapshot: base, catalog, grounding, request: query },
      ).diagnostics.some((d) => d.code === 'EFFECT_MATERIAL_TARGET_MISMATCH'),
      `expected inverted value rejected for "${query}"`,
    );
  }
  const leftSideActions = collectActionConsts(buildIntentGenerationSchema('make the left side transparent', grounding, base));
  assert.ok(leftSideActions.includes('hemisphere') && leftSideActions.includes('material'));
  assert.deepEqual(
    compileViewIntent(
      {
        action: 'compound',
        steps: [
          { action: 'focus', entities: ['region.julich-027', 'region.julich-025'], hemisphere: 'both', camera: null, keepCortex: true },
          { action: 'material', tissueOpacity: 0.04 },
        ],
      },
      { snapshot: opaqueSnap, catalog, grounding, request: 'Show me region.julich-027 and region.julich-025 with transparent cortex' },
    ).diagnostics,
    [],
  );
});

test('R7 closure (R7-C1): uniform residue gating on Steps 1/2b, soft-boundary left-context gating, and extended property sweeps', async () => {
  const { catalog, grounding } = await buildFullGrounding();
  const base = createAtlasExploreSnapshot(catalog);
  const opaqueSnap = applySceneCommands(base, [{ type: 'material.set', tissueOpacity: 0.7 }], catalog);

  // 1. R7-C1a: soft-boundary orphaned negator/modifier rows -> clarify-only and reject compound/material intents
  const boundaryRows = [
    'show V1 not with a transparent cortex',
    'show V1 never with transparent cortex',
    'show V1 no longer with transparent cortex',
    'focus on V1 and not with opaque cortex',
    'show V1 not with opaque cortex',
    'show V1 with anything but a transparent cortex',
    'show V1 anything but transparent',
    'show V1 anything but opaque',
    'make the cortex anything but transparent',
    'make the cortex anything but opaque',
    'show V1 but transparent',
    'make the cortex enough with transparent',
    'show V1 rather than with transparent cortex',
    'show V1 instead of with transparent cortex',
    "I don't want V1 with a transparent cortex",
  ];
  for (const query of boundaryRows) {
    for (const snap of [base, opaqueSnap]) {
      assert.deepEqual(
        collectActionConsts(buildIntentGenerationSchema(query, grounding, snap)),
        ['clarify'],
        `expected clarify-only schema for boundary case "${query}"`,
      );
      const matReject = compileViewIntent(
        { action: 'material', tissueOpacity: 0.04 },
        { snapshot: snap, catalog, grounding, request: query },
      );
      assert.ok(
        matReject.diagnostics.some((d) => d.code === 'EFFECT_REQUEST_REQUIRES_CLARIFY'),
        `expected EFFECT_REQUEST_REQUIRES_CLARIFY for "${query}", got ${JSON.stringify(matReject.diagnostics)}`,
      );
      const compReject = compileViewIntent(
        {
          action: 'compound',
          steps: [
            { action: 'focus', entities: ['region.v1'], hemisphere: 'both', camera: null, keepCortex: true },
            { action: 'material', tissueOpacity: 0.04 },
          ],
        },
        { snapshot: snap, catalog, grounding, request: query },
      );
      assert.ok(
        compReject.diagnostics.some((d) => d.code === 'EFFECT_REQUEST_REQUIRES_CLARIFY'),
        `expected compound EFFECT_REQUEST_REQUIRES_CLARIFY for "${query}"`,
      );
    }
  }

  // 2. R7-C1b: handled-span residue bypass rows -> clarify-only and reject material edits
  const handledBypassRows = [
    "I don't want it less transparent",
    "it shouldn't get less transparent",
    "it doesn't need to be less opaque",
    'it should be no less opaque',
    "I don't want it not opaque",
    'the opposite of too opaque',
    "I don't think it isn't opaque enough",
    'rather than too transparent',
    'instead of less opaque',
  ];
  for (const query of handledBypassRows) {
    for (const snap of [base, opaqueSnap]) {
      assert.deepEqual(
        collectActionConsts(buildIntentGenerationSchema(query, grounding, snap)),
        ['clarify'],
        `expected clarify-only schema for handled bypass "${query}"`,
      );
      for (const opacity of [0.04, 0.65]) {
        const rej = compileViewIntent(
          { action: 'material', tissueOpacity: opacity },
          { snapshot: snap, catalog, grounding, request: query },
        );
        assert.ok(
          rej.diagnostics.some((d) => d.code === 'EFFECT_REQUEST_REQUIRES_CLARIFY'),
          `expected EFFECT_REQUEST_REQUIRES_CLARIFY for "${query}" @${opacity}`,
        );
      }
    }
  }

  // 3. Extended property sweep A: entity prefixes x soft-boundary negator/unlisted tails x polarity
  const entityPrefixes = ['show V1', 'make the cortex', 'focus on the LGN', 'show the dorsal stream'];
  const badTails = [
    'not with', 'never with', 'no longer with', 'rather than with',
    'instead of with', 'except with', 'anything but', 'barring with', 'foobar with',
  ];
  const polVariants = [
    ['transparent', 0.04],
    ['a transparent cortex', 0.04],
    ['opaque', 0.65],
    ['opaque cortex', 0.65],
  ];
  for (const prefix of entityPrefixes) {
    for (const tail of badTails) {
      for (const [polPhrase, bareOpacity] of polVariants) {
        const query = `${prefix} ${tail} ${polPhrase}`;
        const actions = collectActionConsts(buildIntentGenerationSchema(query, grounding, base));
        const res = compileViewIntent(
          {
            action: 'compound',
            steps: [
              { action: 'focus', entities: ['region.v1'], hemisphere: 'both', camera: null, keepCortex: true },
              { action: 'material', tissueOpacity: bareOpacity },
            ],
          },
          { snapshot: base, catalog, grounding, request: query },
        );
        assert.ok(
          (actions.length === 1 && actions[0] === 'clarify') || res.diagnostics.length > 0,
          `soft-boundary tail must never enforce bare polarity for "${query}" (actions=${actions})`,
        );
      }
    }
  }

  // 4. Extended property sweep B: unlisted wrappers x handled forms
  const badWrappers = [
    "I don't want it",
    "it shouldn't get",
    "it doesn't need to be",
    'it should be no',
    'the opposite of',
    'instead of',
    'rather than',
    'I never said',
    "please don't render it",
  ];
  const handledForms = [
    ['less transparent', 0.65],
    ['less opaque', 0.04],
    ['not opaque', 0.04],
    ['not transparent', 0.65],
    ['too opaque', 0.04],
    ['too transparent', 0.65],
    ['no longer transparent', 0.65],
    ['not opaque enough', 0.65],
    ["isn't transparent enough", 0.04],
  ];
  for (const wrapper of badWrappers) {
    for (const [form, handledOpacity] of handledForms) {
      const query = `${wrapper} ${form}`;
      const actions = collectActionConsts(buildIntentGenerationSchema(query, grounding, base));
      const res = compileViewIntent(
        { action: 'material', tissueOpacity: handledOpacity },
        { snapshot: base, catalog, grounding, request: query },
      );
      assert.ok(
        (actions.length === 1 && actions[0] === 'clarify') || res.diagnostics.length > 0,
        `wrapper must never enforce handled polarity for "${query}" (actions=${actions})`,
      );
    }
  }

  // 5. Guardrails: clean soft-boundary compounds, handled polarity, and excess intensifiers
  const cleanMaterialOnly = [
    ["it's too opaque", 0.04, 0.65],
    ['it is too transparent', 0.65, 0.04],
    ['way too opaque', 0.04, 0.65],
    ['far too transparent', 0.65, 0.04],
    ['make it opaque not transparent', 0.65, 0.04],
    ['make it transparent not opaque', 0.04, 0.65],
  ];
  for (const [query, goodOpacity, badOpacity] of cleanMaterialOnly) {
    assert.deepEqual(
      collectActionConsts(buildIntentGenerationSchema(query, grounding, opaqueSnap)),
      ['material'],
      `expected material schema for "${query}"`,
    );
    assert.deepEqual(
      compileViewIntent(
        { action: 'material', tissueOpacity: goodOpacity },
        { snapshot: opaqueSnap, catalog, grounding, request: query },
      ).diagnostics,
      [],
      `expected clean compile for "${query}"`,
    );
    assert.ok(
      compileViewIntent(
        { action: 'material', tissueOpacity: badOpacity },
        { snapshot: base, catalog, grounding, request: query },
      ).diagnostics.some((d) => d.code === 'EFFECT_MATERIAL_TARGET_MISMATCH'),
      `expected inverted value rejected for "${query}"`,
    );
  }

  const cleanCompounds = [
    ['show V1 with a transparent cortex', { action: 'focus', entities: ['region.v1'], hemisphere: 'both', camera: null, keepCortex: true }, 0.04, 0.65],
    ['show V1 with opaque cortex', { action: 'focus', entities: ['region.v1'], hemisphere: 'both', camera: null, keepCortex: true }, 0.65, 0.04],
    ['show V1 and make the cortex transparent', { action: 'focus', entities: ['region.v1'], hemisphere: 'both', camera: null, keepCortex: true }, 0.04, 0.65],
    ['show V1 but make the cortex transparent', { action: 'focus', entities: ['region.v1'], hemisphere: 'both', camera: null, keepCortex: true }, 0.04, 0.65],
    ['show V1 but not transparent', { action: 'focus', entities: ['region.v1'], hemisphere: 'both', camera: null, keepCortex: true }, 0.65, 0.04],
    ['show V1 in the left hemisphere with transparent cortex', { action: 'focus', entities: ['region.v1'], hemisphere: 'L', camera: null, keepCortex: true }, 0.04, 0.65],
  ];
  for (const [query, focusStep, goodOpacity, badOpacity] of cleanCompounds) {
    const actions = collectActionConsts(buildIntentGenerationSchema(query, grounding, opaqueSnap));
    assert.ok(actions.includes('material') && actions.includes('compound'), `expected compound schema for "${query}", got ${actions}`);
    assert.deepEqual(
      compileViewIntent(
        { action: 'compound', steps: [focusStep, { action: 'material', tissueOpacity: goodOpacity }] },
        { snapshot: opaqueSnap, catalog, grounding, request: query },
      ).diagnostics,
      [],
      `expected clean compound compile for "${query}"`,
    );
    assert.ok(
      compileViewIntent(
        { action: 'compound', steps: [focusStep, { action: 'material', tissueOpacity: badOpacity }] },
        { snapshot: opaqueSnap, catalog, grounding, request: query },
      ).diagnostics.some((d) => d.code === 'EFFECT_MATERIAL_TARGET_MISMATCH'),
      `expected inverted opacity rejected for "${query}"`,
    );
  }
  assert.deepEqual(
    compileViewIntent(
      { action: 'compound', steps: [{ action: 'material', tissueOpacity: 0.04 }, { action: 'cutaway', position: 50 }] },
      { snapshot: opaqueSnap, catalog, grounding, request: 'make it transparent and cut away 50%' },
    ).diagnostics,
    [],
  );
  const memSchema = collectActionConsts(
    buildIntentGenerationSchema('Show me how the brain encodes memory with transparent cortex', grounding, opaqueSnap),
  );
  assert.ok(memSchema.includes('material') && memSchema.includes('compound'), `expected memory compound schema, got ${memSchema}`);
});

test('R8 closure (R8-C1, R8-C2): default-soft left-context gating across and/comma clauses and form-aware copula residue scoping', async () => {
  const { catalog, grounding } = await buildFullGrounding();
  const base = createAtlasExploreSnapshot(catalog);
  const opaqueSnap = applySceneCommands(base, [{ type: 'material.set', tissueOpacity: 0.7 }], catalog);

  // 1. R8-C1: negated and-coordination + comma-list rows -> clarify-only on both snapshots
  const andCoordRows = [
    "I don't want V1 and transparent cortex",
    "I don't want V1 and opaque cortex",
    'do not show V1 and transparent cortex',
    'do not show V1 and opaque cortex',
    'never show V1 and transparent cortex',
    "I don't want V1 and transparency",
    "I don't want the LGN and opaque cortex",
    "don't show V1 and transparent",
    "I don't want V1 and left transparent",
    'show V1 but not V2 and transparent cortex',
    'hide V1 rather than show it and transparent cortex',
    "I don't want V1, transparent cortex",
    "I don't want V1, V2 and transparent cortex",
  ];
  for (const query of andCoordRows) {
    for (const snap of [base, opaqueSnap]) {
      assert.deepEqual(
        collectActionConsts(buildIntentGenerationSchema(query, grounding, snap)),
        ['clarify'],
        `expected clarify-only schema for "${query}"`,
      );
      for (const opacity of [0.04, 0.65]) {
        const matRej = compileViewIntent(
          { action: 'material', tissueOpacity: opacity },
          { snapshot: snap, catalog, grounding, request: query },
        );
        assert.ok(
          matRej.diagnostics.some((d) => d.code === 'EFFECT_REQUEST_REQUIRES_CLARIFY'),
          `expected material clarify reject for "${query}" @${opacity}`,
        );
        const compRej = compileViewIntent(
          {
            action: 'compound',
            steps: [
              { action: 'focus', entities: ['region.v1'], hemisphere: 'both', camera: null, keepCortex: true },
              { action: 'material', tissueOpacity: opacity },
            ],
          },
          { snapshot: snap, catalog, grounding, request: query },
        );
        assert.ok(
          compRej.diagnostics.some((d) => d.code === 'EFFECT_REQUEST_REQUIRES_CLARIFY'),
          `expected compound clarify reject for "${query}" @${opacity}`,
        );
      }
    }
  }

  // 2. Extended and-coord sweep
  for (const prefix of ["I don't want V1", 'do not show V1', 'never show V1', "don't show V1"]) {
    for (const [phrase, bareOpacity] of [
      ['transparent', 0.04],
      ['opaque', 0.65],
      ['transparency', 0.04],
      ['transparent cortex', 0.04],
      ['opaque cortex', 0.65],
    ]) {
      const query = `${prefix} and ${phrase}`;
      const actions = collectActionConsts(buildIntentGenerationSchema(query, grounding, base));
      const res = compileViewIntent(
        { action: 'material', tissueOpacity: bareOpacity },
        { snapshot: base, catalog, grounding, request: query },
      );
      assert.ok(
        (actions.length === 1 && actions[0] === 'clarify') || res.diagnostics.length > 0,
        `and-coord under negation must not enforce bare polarity for "${query}"`,
      );
    }
  }

  // 3. R8-C2: copula negation/less/no-longer/never/not-so matrix -> clarify-only on both snapshots
  const copulaSubjects = ["it's", "that's", 'it is', 'the cortex is', 'the hemispheres are', "it's getting"];
  const copulaForms = ['not', 'no longer', 'never', 'less', 'not so'];
  for (const subj of copulaSubjects) {
    for (const form of copulaForms) {
      for (const word of ['transparent', 'opaque']) {
        const query = `${subj} ${form} ${word}`;
        for (const snap of [base, opaqueSnap]) {
          assert.deepEqual(
            collectActionConsts(buildIntentGenerationSchema(query, grounding, snap)),
            ['clarify'],
            `expected clarify-only schema for copula negation "${query}"`,
          );
          for (const opacity of [0.04, 0.65]) {
            const rej = compileViewIntent(
              { action: 'material', tissueOpacity: opacity },
              { snapshot: snap, catalog, grounding, request: query },
            );
            assert.ok(
              rej.diagnostics.some((d) => d.code === 'EFFECT_REQUEST_REQUIRES_CLARIFY'),
              `expected EFFECT_REQUEST_REQUIRES_CLARIFY for "${query}" @${opacity}`,
            );
          }
        }
      }
    }
  }

  // 4. Positive guardrails (and-coord, cutaway+material, copula too/enough, bare handled forms)
  const cleanCompounds = [
    ['show V1 and transparent cortex', 0.04, 0.65],
    ['show V1 and opaque cortex', 0.65, 0.04],
    ['show the LGN and transparent cortex', 0.04, 0.65],
    ['show V1 and make the cortex transparent', 0.04, 0.65],
  ];
  for (const [query, goodOpacity, badOpacity] of cleanCompounds) {
    const actions = collectActionConsts(buildIntentGenerationSchema(query, grounding, opaqueSnap));
    assert.ok(actions.includes('material') && actions.includes('compound'), `expected compound schema for "${query}", got ${actions}`);
    const entity = query.includes('LGN') ? 'region.lgn' : 'region.v1';
    assert.deepEqual(
      compileViewIntent(
        {
          action: 'compound',
          steps: [
            { action: 'focus', entities: [entity], hemisphere: 'both', camera: null, keepCortex: true },
            { action: 'material', tissueOpacity: goodOpacity },
          ],
        },
        { snapshot: opaqueSnap, catalog, grounding, request: query },
      ).diagnostics,
      [],
      `expected clean compound compile for "${query}"`,
    );
    assert.ok(
      compileViewIntent(
        {
          action: 'compound',
          steps: [
            { action: 'focus', entities: [entity], hemisphere: 'both', camera: null, keepCortex: true },
            { action: 'material', tissueOpacity: badOpacity },
          ],
        },
        { snapshot: opaqueSnap, catalog, grounding, request: query },
      ).diagnostics.some((d) => d.code === 'EFFECT_MATERIAL_TARGET_MISMATCH'),
      `expected inverted opacity rejected for "${query}"`,
    );
  }
  assert.deepEqual(
    compileViewIntent(
      {
        action: 'compound',
        steps: [
          { action: 'focus', entities: ['region.v1'], hemisphere: 'both', camera: null, keepCortex: true },
          { action: 'cutaway', position: 50 },
          { action: 'material', tissueOpacity: 0.04 },
        ],
      },
      { snapshot: opaqueSnap, catalog, grounding, request: 'show V1 with a 50% cutaway and transparent cortex' },
    ).diagnostics,
    [],
  );
  assert.deepEqual(
    compileViewIntent(
      { action: 'compound', steps: [{ action: 'material', tissueOpacity: 0.04 }, { action: 'cutaway', position: 50 }] },
      { snapshot: opaqueSnap, catalog, grounding, request: 'make it transparent and cut away 50%' },
    ).diagnostics,
    [],
  );

  const cleanMaterialGuardrails = [
    ["it's too opaque", 0.04, 0.65],
    ['it is too transparent', 0.65, 0.04],
    ["that's too transparent", 0.65, 0.04],
    ["it's getting too opaque", 0.04, 0.65],
    ["it's not opaque enough", 0.65, 0.04],
    ['way too opaque', 0.04, 0.65],
    ['far too transparent', 0.65, 0.04],
    ['make it opaque, not transparent', 0.65, 0.04],
    ['make it transparent, not opaque', 0.04, 0.65],
    ['not opaque', 0.04, 0.65],
    ['less transparent', 0.65, 0.04],
    ['no longer transparent', 0.65, 0.04],
    ['make it not transparent', 0.65, 0.04],
    ['not so transparent', 0.65, 0.04],
  ];
  for (const [query, goodOpacity, badOpacity] of cleanMaterialGuardrails) {
    assert.deepEqual(
      collectActionConsts(buildIntentGenerationSchema(query, grounding, opaqueSnap)),
      ['material'],
      `expected material schema for guardrail "${query}"`,
    );
    assert.deepEqual(
      compileViewIntent(
        { action: 'material', tissueOpacity: goodOpacity },
        { snapshot: opaqueSnap, catalog, grounding, request: query },
      ).diagnostics,
      [],
      `expected clean compile for guardrail "${query}"`,
    );
    assert.ok(
      compileViewIntent(
        { action: 'material', tissueOpacity: badOpacity },
        { snapshot: base, catalog, grounding, request: query },
      ).diagnostics.some((d) => d.code === 'EFFECT_MATERIAL_TARGET_MISMATCH'),
      `expected inverted value rejected for guardrail "${query}"`,
    );
  }
});

test('R9 closure (R9-C1): strict walk-back through every dependent chunk before non-independent material clauses', async () => {
  const { catalog, grounding } = await buildFullGrounding();
  const base = createAtlasExploreSnapshot(catalog);
  const opaqueSnap = applySceneCommands(base, [{ type: 'material.set', tissueOpacity: 0.7 }], catalog);

  const clarifyRows = [
    // 9 R9-C1 repro rows
    'do not show V1 with a cutaway and transparent cortex',
    "don't show V1 with a slice, opaque cortex",
    "I don't want V1 with a cutaway and transparent cortex",
    'never show V1 with the front view and opaque cortex',
    "don't show V1 and left hemisphere and transparent cortex",
    "don't show V1 with a cutaway, transparent cortex",
    'do not show V1 with the front view and transparent cortex',
    "I don't want V1 with a slice and transparent cortex",
    'do not show V1 with a cutaway and transparency',
    // Strict-variant confirmation (no 'but' relaxation)
    'not V1 but the LGN with a cutaway and transparent cortex',
    'show V1 but not V2 with a cutaway and transparent cortex',
  ];
  for (const query of clarifyRows) {
    for (const snap of [base, opaqueSnap]) {
      assert.deepEqual(
        collectActionConsts(buildIntentGenerationSchema(query, grounding, snap)),
        ['clarify'],
        `expected clarify-only schema for "${query}"`,
      );
      for (const opacity of [0.04, 0.65]) {
        const matRej = compileViewIntent(
          { action: 'material', tissueOpacity: opacity },
          { snapshot: snap, catalog, grounding, request: query },
        );
        assert.ok(
          matRej.diagnostics.some((d) => d.code === 'EFFECT_REQUEST_REQUIRES_CLARIFY'),
          `expected material clarify reject for "${query}" @${opacity}`,
        );
        const compRej = compileViewIntent(
          {
            action: 'compound',
            steps: [
              { action: 'hide', entities: ['region.v1'] },
              { action: 'cutaway', position: 50 },
              { action: 'material', tissueOpacity: opacity },
            ],
          },
          { snapshot: snap, catalog, grounding, request: query },
        );
        assert.ok(
          compRej.diagnostics.some((d) => d.code === 'EFFECT_REQUEST_REQUIRES_CLARIFY'),
          `expected compound clarify reject for "${query}" @${opacity}`,
        );
      }
    }
  }

  // SWEEP-W property sweep
  for (const prefix of ["I don't want V1", 'do not show V1', 'never show V1']) {
    for (const mid of ['with a cutaway', 'with the front view', 'and left hemisphere']) {
      for (const sep of [' and ', ', ']) {
        for (const pol of ['transparent', 'opaque', 'transparency']) {
          const query = `${prefix} ${mid}${sep}${pol}`;
          assert.deepEqual(
            collectActionConsts(buildIntentGenerationSchema(query, grounding, base)),
            ['clarify'],
            `SWEEP-W must force clarify for "${query}"`,
          );
        }
      }
    }
  }

  // Matching positive-prefix controls
  const positiveControls = [
    [
      'show V1 with a cutaway and transparent cortex',
      [
        { action: 'focus', entities: ['region.v1'], hemisphere: 'both', camera: null, keepCortex: true },
        { action: 'cutaway', position: 50 },
        { action: 'material', tissueOpacity: 0.04 },
      ],
      [
        { action: 'focus', entities: ['region.v1'], hemisphere: 'both', camera: null, keepCortex: true },
        { action: 'cutaway', position: 50 },
        { action: 'material', tissueOpacity: 0.65 },
      ],
    ],
    [
      'show V1 with the front view and opaque cortex',
      [
        { action: 'focus', entities: ['region.v1'], hemisphere: 'both', camera: 'anterior', keepCortex: true },
        { action: 'material', tissueOpacity: 0.65 },
      ],
      [
        { action: 'focus', entities: ['region.v1'], hemisphere: 'both', camera: 'anterior', keepCortex: true },
        { action: 'material', tissueOpacity: 0.04 },
      ],
    ],
    [
      'show V1 and left hemisphere and transparent cortex',
      [
        { action: 'focus', entities: ['region.v1'], hemisphere: 'L', camera: null, keepCortex: true },
        { action: 'hemisphere', scope: 'global', entities: [], side: 'L' },
        { action: 'material', tissueOpacity: 0.04 },
      ],
      [
        { action: 'focus', entities: ['region.v1'], hemisphere: 'L', camera: null, keepCortex: true },
        { action: 'hemisphere', scope: 'global', entities: [], side: 'L' },
        { action: 'material', tissueOpacity: 0.65 },
      ],
    ],
  ];
  for (const [query, goodSteps, badSteps] of positiveControls) {
    const actions = collectActionConsts(buildIntentGenerationSchema(query, grounding, opaqueSnap));
    assert.ok(actions.includes('compound') && actions.includes('material'), `expected compound schema for "${query}", got ${actions}`);
    assert.deepEqual(
      compileViewIntent({ action: 'compound', steps: goodSteps }, { snapshot: opaqueSnap, catalog, grounding, request: query }).diagnostics,
      [],
      `expected clean compound compile for "${query}"`,
    );
    assert.ok(
      compileViewIntent({ action: 'compound', steps: badSteps }, { snapshot: opaqueSnap, catalog, grounding, request: query }).diagnostics.some(
        (d) => d.code === 'EFFECT_MATERIAL_TARGET_MISMATCH',
      ),
      `expected inverted opacity rejected for "${query}"`,
    );
  }
});

test('R10 closure (R10-R1): memoized left-context walk stays linear on 64k-char repeated clauses and preserves SWEEP-W on opaque snapshot', async () => {
  const { catalog, grounding } = await buildFullGrounding();
  const base = createAtlasExploreSnapshot(catalog);
  const opaqueSnap = applySceneCommands(base, [{ type: 'material.set', tissueOpacity: 0.7 }], catalog);

  const unit = 'V1 with a cutaway, transparent cortex, ';
  const longReq = unit.repeat(1700);
  assert.ok(longReq.length >= 64_000, `expected >= 64k chars, got ${longReq.length}`);
  const t0 = performance.now();
  const cleanDomains = analyzeRequestDomains(longReq, grounding, base);
  const cleanMs = performance.now() - t0;
  assert.ok(cleanMs < 1000, `expected 64k analysis < 1000 ms, took ${cleanMs.toFixed(1)} ms`);
  assert.equal(cleanDomains.material, true);

  const longNegated = `do not show ${longReq}`;
  const t1 = performance.now();
  const negDomains = analyzeRequestDomains(longNegated, grounding, base);
  const negMs = performance.now() - t1;
  assert.ok(negMs < 1000, `expected 64k negated analysis < 1000 ms, took ${negMs.toFixed(1)} ms`);
  assert.equal(negDomains.forceClarify, true);
  assert.deepEqual(collectActionConsts(buildIntentGenerationSchema(longNegated, grounding, base)), ['clarify']);

  // Verify SWEEP-W closure rows also hold on opaqueSnap
  for (const prefix of ["I don't want V1", 'do not show V1', 'never show V1']) {
    for (const mid of ['with a cutaway', 'with the front view', 'and left hemisphere']) {
      for (const sep of [' and ', ', ']) {
        for (const pol of ['transparent', 'opaque', 'transparency']) {
          const query = `${prefix} ${mid}${sep}${pol}`;
          assert.deepEqual(
            collectActionConsts(buildIntentGenerationSchema(query, grounding, opaqueSnap)),
            ['clarify'],
            `SWEEP-W must force clarify on opaque snapshot for "${query}"`,
          );
        }
      }
    }
  }
});

test('pure camera show phrases allow camera without triggering forceClarify while unmatched/hemisphere camera phrases still clarify', async () => {
  const { catalog, grounding } = await buildFullGrounding();
  const base = createAtlasExploreSnapshot(catalog);

  for (const query of ['Show anterior view', 'Show from the front']) {
    const grounded = groundAtlasRequest(grounding, query, { snapshot: base });
    const domains = analyzeRequestDomains(query, grounded, base);
    assert.equal(domains.camera, true, `${query} should match camera`);
    assert.equal(domains.forceClarify, false, `${query} should not force clarify`);
  }

  for (const query of ['Show the blorfaloon from the anterior view', 'Show left anterior view']) {
    const grounded = groundAtlasRequest(grounding, query, { snapshot: base });
    const domains = analyzeRequestDomains(query, grounded, base);
    assert.equal(domains.forceClarify, true, `${query} should still force clarify`);
  }
});

test('P1-1 mixed-side single-clause attribution handles post-nominal sides, conflicts, and coordinated bilateral phrases', async () => {
  const { catalog, grounding } = await buildFullGrounding();
  const base = createAtlasExploreSnapshot(catalog);

  const mixedCases = [
    {
      query: 'Show V1 on the left and M1 on the right',
      leftIds: ['region.v1'],
      rightIds: ['region.julich-048', 'region.julich-049'],
    },
    {
      query: 'Show V1 on the right and M1 on the left',
      leftIds: ['region.julich-048', 'region.julich-049'],
      rightIds: ['region.v1'],
    },
    {
      query: 'Show V1 on the left side and M1 on the right side',
      leftIds: ['region.v1'],
      rightIds: ['region.julich-048', 'region.julich-049'],
    },
    {
      query: 'Compare V1 on the left and M1 on the right',
      leftIds: ['region.v1'],
      rightIds: ['region.julich-048', 'region.julich-049'],
    },
    {
      query: 'Show M1 on the left and S1 on the right',
      leftIds: ['region.julich-048', 'region.julich-049'],
      rightIds: ['region.julich-050', 'region.julich-051', 'region.julich-052', 'region.julich-091'],
    },
    {
      query: 'Show left V1 and right FG4',
      leftIds: ['region.v1'],
      rightIds: ['region.fg4'],
    },
  ];
  for (const tc of mixedCases) {
    const domains = analyzeRequestDomains(tc.query, grounding, base);
    assert.equal(domains.forceClarify, false, `expected valid mixed-side parse for "${tc.query}"`);
    for (const id of tc.leftIds) {
      assert.equal(domains.perEntityHemispheres[id], 'L', `expected ${id}=L for "${tc.query}"`);
    }
    for (const id of tc.rightIds) {
      assert.equal(domains.perEntityHemispheres[id], 'R', `expected ${id}=R for "${tc.query}"`);
    }
  }

  for (const conflictQuery of [
    'Show left V1 and right V1',
    'Show V1 on the left, M1 on the right, and S1',
  ]) {
    const domains = analyzeRequestDomains(conflictQuery, grounding, base);
    assert.equal(domains.forceClarify, true, `expected conflict clarify for "${conflictQuery}"`);
    assert.deepEqual(
      collectActionConsts(buildIntentGenerationSchema(conflictQuery, grounding, base)),
      ['clarify'],
      `expected clarify-only schema for "${conflictQuery}"`,
    );
  }

  for (const bilateralQuery of [
    'Show Broca on the left and on the right',
    'Show Broca on the left as well as the right',
  ]) {
    const domains = analyzeRequestDomains(bilateralQuery, grounding, base);
    assert.equal(domains.forceClarify, false, `expected bilateral parse for "${bilateralQuery}"`);
    assert.equal(domains.requestedHemisphere, 'both', `expected both hemispheres for "${bilateralQuery}"`);
  }
});
