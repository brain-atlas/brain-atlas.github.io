import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { parseLesson } from '../src/lesson/index.js';
import { markdownToViewModel } from '../src/ui/markdown-view-model.js';
import { TEST_CATALOG } from '../test-fixtures/lesson-context.js';

const fixture = (name) => readFile(new URL(`./fixtures/lessons/${name}`, import.meta.url), 'utf8');

function minimalSource(sceneOverrides = '') {
  return `---
title: Test lesson
schema: 2
---

# Introduction

Ordinary prose.

\`\`\`atlas-scene
id: test-scene
visual: atlas
camera: home
show: [region.lgn]
controls:
  mode: guided
layout: dominant
${sceneOverrides}\`\`\`

## Scene prose

Content remains Markdown.
`;
}

test('draft lifecycle metadata is preserved as immutable lesson data', () => { // Tests INV-13
  const source = minimalSource().replace('schema: 2', 'schema: 2\nstatus: draft');
  const result = parseLesson(source, TEST_CATALOG);

  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  assert.equal(result.value.status, 'draft');
  assert.equal(Object.isFrozen(result.value), true);
});

test('reference Markdown parses into an immutable ordered lesson with complete snapshots', async () => {
  const result = parseLesson(await fixture('visual-field-crossing.md'), TEST_CATALOG);

  assert.equal(result.ok, true);
  assert.equal(result.value.schemaVersion, 2);
  assert.equal(result.value.id, null);
  assert.equal(result.value.title, 'How visual fields cross');
  assert.equal(result.value.visuals[0].id, 'retinotopy-diagram');
  assert.match(result.value.introductionMarkdown, /Headings and lists remain ordinary prose/);
  assert.equal(result.value.scenes.length, 2);
  assert.deepEqual(result.value.scenes.map(({ id }) => id), ['chiasm', 'relay']);
  assert.equal(result.value.scenes[0].source.line, 22);
  assert.deepEqual(result.value.scenes[0].fidelityIds, [
    'fidelity.anterior-pathway',
    'fidelity.julich-regions',
  ]);
  assert.match(result.value.scenes[0].proseMarkdown, /^## Crossing at the chiasm/);
  assert.doesNotMatch(result.value.scenes[0].proseMarkdown, /atlas-scene/);
  assert.equal(result.value.scenes[1].snapshot.playback.playing, false);
  assert.equal(result.value.scenes[1].snapshot.visual.id, 'retinotopy-diagram');
  assert.equal(Object.isFrozen(result.value), true);
  assert.deepEqual(JSON.parse(JSON.stringify(result.value)), result.value);
});

test('a second entity fixture parses without vision-specific rules and keeps inert code prose', async () => {
  const result = parseLesson(await fixture('frontoparietal-orientation.md'), TEST_CATALOG);

  assert.equal(result.ok, true);
  assert.equal(result.value.id, 'frontoparietal-orientation');
  assert.deepEqual(result.value.scenes[0].snapshot.visibility.entities, [
    'region.dlpfc', 'region.spl7a', 'tract.slf1',
  ]);
  assert.deepEqual(result.value.scenes[0].snapshot.hemispheres.entities['tract.slf1'], {
    L: true,
    R: false,
  });
  assert.match(result.value.scenes[0].proseMarkdown, /```js/);
  assert.match(result.value.scenes[0].proseMarkdown, /console\.log/);
});

test('declared reference-style images retain their required source and alt text', async () => {
  const source = (await fixture('visual-field-crossing.md')).replace(
    'The declared image is learner-facing content with complete alternative metadata.',
    '![Diagram showing nasal and temporal retinal fields][retinotopy]\n\n[retinotopy]: https://example.org/retinotopy.png\n\nThe declared image is learner-facing content with complete alternative metadata.',
  );
  const result = parseLesson(source, TEST_CATALOG);
  assert.equal(result.ok, true);
  assert.match(result.value.scenes[1].proseMarkdown, /!\[Diagram showing nasal and temporal retinal fields\]\[retinotopy\]/);
  assert.deepEqual(result.value.markdownDefinitions.retinotopy, {
    url: 'https://example.org/retinotopy.png',
    title: null,
  });
});

test('document-level reference link definitions are retained for earlier scenes', () => {
  const source = `${minimalSource()}\nSee [chiasm][jeffery].\n\n\`\`\`atlas-scene\nid: second-scene\nvisual: atlas\ncamera: home\nshow: [region.lgn]\ncontrols: { mode: guided }\nlayout: dominant\n\`\`\`\n\n## Second\n\n[jeffery]: https://doi.org/10.1152/physrev.2001.81.4.1393 "Jeffery 2001"\n`;
  const result = parseLesson(source, TEST_CATALOG);
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  assert.deepEqual(result.value.markdownDefinitions.jeffery, {
    url: 'https://doi.org/10.1152/physrev.2001.81.4.1393',
    title: 'Jeffery 2001',
  });
});

test('multiple declared alt texts may safely share one HTTPS visual source', () => {
  const source = minimalSource()
    .replace(
      'schema: 2',
      'schema: 2\nvisuals:\n  - { id: shared-first, type: image, alt: First view, caption: First, credit: Author, src: https://example.org/shared.png, source: https://example.org/source }\n  - { id: shared-second, type: image, alt: Second view, caption: Second, credit: Author, src: https://example.org/shared.png, source: https://example.org/source }',
    )
    .replace('Ordinary prose.', '![First view](https://example.org/shared.png)');
  const result = parseLesson(source, TEST_CATALOG);
  assert.equal(result.ok, true);
});

test('ordinary headings and lists do not create scenes without explicit directives', () => {
  const source = `---\ntitle: Prose only\nschema: 2\n---\n\n# Heading\n\n- one\n- two\n`;
  const result = parseLesson(source, TEST_CATALOG);

  assert.equal(result.ok, false);
  assert.equal(result.diagnostics[0].code, 'lesson.scene.missing');
});

test('unsafe Markdown and undeclared images are rejected without a partial lesson', () => {
  const cases = [
    [minimalSource().replace('Ordinary prose.', '<script>alert(1)</script>'), 'markdown.raw-html'],
    [minimalSource().replace('Ordinary prose.', '[run](javascript:alert(1))'), 'markdown.unsafe-url'],
    [minimalSource().replace('Ordinary prose.', '[data](data:text/html,unsafe)'), 'markdown.unsafe-url'],
    [minimalSource().replace('Ordinary prose.', '[credentials](https://user:secret@example.org/)'), 'markdown.unsafe-url'],
    [minimalSource().replace('Ordinary prose.', '[run][unsafe]\n\n[unsafe]: javascript:alert(1)'), 'markdown.unsafe-url'],
    [minimalSource().replace('Ordinary prose.', '![unknown](https://example.org/x.png)'), 'markdown.undeclared-image'],
    [minimalSource().replace('Ordinary prose.', '![unknown][asset]\n\n[asset]: https://example.org/x.png'), 'markdown.undeclared-image'],
  ];

  for (const [source, code] of cases) {
    const result = parseLesson(source, TEST_CATALOG);
    assert.equal(result.ok, false);
    assert.equal('value' in result, false);
    assert.equal(result.diagnostics.some((diagnostic) => diagnostic.code === code), true);
  }
});

test('entry scene metadata must reference an authored scene', () => {
  const source = minimalSource().replace('schema: 2', 'schema: 2\nentryScene: missing');
  const result = parseLesson(source, TEST_CATALOG);
  assert.equal(result.ok, false);
  assert.equal(result.diagnostics.some(({ code, path }) =>
    code === 'lesson.semantic.unknown-entry-scene' && path === '/entryScene'), true);
});

test('unknown fidelity references fail with positioned diagnostics', () => {
  const source = minimalSource().replace(
    'show: [region.lgn]',
    'show: [region.lgn]\nfidelity: [fidelity.unknown]',
  );
  const result = parseLesson(source, TEST_CATALOG);

  assert.equal(result.ok, false);
  const diagnostic = result.diagnostics.find(({ code }) => code === 'scene.semantic.unknown-fidelity');
  assert.equal(diagnostic.path, '/fidelity/0');
  assert.equal(diagnostic.line, 15);
});

test('malformed YAML and unknown fields or IDs include line and field diagnostics', () => {
  const malformed = parseLesson(minimalSource('selection: [unterminated\n'), TEST_CATALOG);
  assert.equal(malformed.ok, false);
  assert.equal(malformed.diagnostics[0].code, 'scene.yaml.parse');
  assert.ok(malformed.diagnostics[0].line >= 18);

  const unknown = parseLesson(
    minimalSource().replace('show: [region.lgn]', 'show: [region.unknown]'),
    TEST_CATALOG,
  );
  assert.equal(unknown.ok, false);
  const diagnostic = unknown.diagnostics.find(({ code }) => code === 'scene.semantic.unknown-entity');
  assert.equal(diagnostic.path, '/show/0');
  assert.equal(diagnostic.line, 14);
  assert.equal(diagnostic.column, 8);
});

test('duplicate declared visual IDs are rejected before scene activation', () => {
  const source = minimalSource().replace(
    'schema: 2',
    `schema: 2
visuals:
  - id: duplicate
    type: image
    src: https://example.org/a.png
    alt: First
    caption: First
    credit: Author
    source: https://example.org/a
  - id: duplicate
    type: image
    src: https://example.org/b.png
    alt: Second
    caption: Second
    credit: Author
    source: https://example.org/b`,
  );
  const result = parseLesson(source, TEST_CATALOG);

  assert.equal(result.ok, false);
  assert.equal(result.diagnostics.some(({ code }) => code === 'lesson.visual.duplicate'), true);
});

test('duplicate scene IDs and nested scene directives are rejected', () => {
  const duplicate = `${minimalSource()}\n\`\`\`atlas-scene\nid: test-scene\nvisual: atlas\ncamera: home\nshow: []\ncontrols: { mode: guided }\nlayout: dominant\n\`\`\``;
  const duplicateResult = parseLesson(duplicate, TEST_CATALOG);
  assert.equal(duplicateResult.ok, false);
  assert.equal(duplicateResult.diagnostics.some(({ code }) => code === 'lesson.scene.duplicate'), true);

  const nested = minimalSource().replace(
    'Ordinary prose.',
    '> ```atlas-scene\n> id: hidden\n> ```',
  );
  const nestedResult = parseLesson(nested, TEST_CATALOG);
  assert.equal(nestedResult.ok, false);
  assert.equal(nestedResult.diagnostics.some(({ code }) => code === 'scene.directive.nested'), true);
});

test('schema v2 parses objectives, callouts, cues, [LO: X] refs, and rejects invalid references', () => {
  const source = `---
title: V2 lesson
schema: 2
objectives:
  - id: A
    text: Understand chiasmatic sorting.
  - id: B
    text: Differentiate ventral pathways.
---

# V2 lesson

\`\`\`atlas-callout
kind: predict
title: Predict first
objectives: [A]
prompt: "What crosses at the chiasm [LO: A]?"
answer: "Nasal axons cross [LO: A, B]."
\`\`\`

\`\`\`atlas-scene
id: s1
visual: atlas
camera: home
show: [pathway.anterior, region.lgn]
fidelity: [fidelity.anterior-pathway, fidelity.julich-regions]
caption: Opening chiasm scene
legend: [pathway.anterior, region.lgn]
controls: { mode: look }
layout: dominant
\`\`\`

## Chiasm

Crossing occurs here [LO: A].

\`\`\`atlas-cue
id: cue-cross
label: Crossed fibers
selection:
  selected: null
  emphasized: [region.lgn:R]
  subparts: [anterior.crossing]
  strength: 0.8
labels:
  - target: region.lgn:R
    text: Right LGN
markers:
  - id: lgn-locus
    kind: locus
    label: Focus locus
    mni: [24, -23, -8]
    radiusMm: 8
fidelity: [fidelity.anterior-pathway, fidelity.julich-regions]
\`\`\`

Posteriorly, signals split [LO: B].
`;
  const parsed = parseLesson(source, {
    ...TEST_CATALOG,
    fidelityIds: [...TEST_CATALOG.fidelityIds, 'fidelity.lesson-annotations'],
  });
  assert.equal(parsed.ok, true, JSON.stringify(parsed.diagnostics));
  assert.equal(parsed.value.objectives.length, 2);
  assert.equal(parsed.value.introductionBlocks[0].type, 'markdown');
  assert.equal(parsed.value.introductionBlocks[1].type, 'callout');
  assert.equal(parsed.value.scenes[0].cues.length, 1);
  assert.deepEqual(parsed.value.scenes[0].cues[0].snapshot.selection.subparts, ['anterior.crossing']);
  assert.deepEqual(parsed.value.scenes[0].cues[0].snapshot.annotations.markers.length, 1);

  const badLo = parseLesson(source.replace('[LO: B]', '[LO: Z]'), TEST_CATALOG);
  assert.equal(badLo.ok, false);
  assert.equal(badLo.diagnostics.some(({ code }) => code === 'lesson.objective.unknown'), true);

  const badCalloutObj = parseLesson(source.replace('objectives: [A]', 'objectives: [Z]'), TEST_CATALOG);
  assert.equal(badCalloutObj.ok, false);
  assert.equal(badCalloutObj.diagnostics.some(({ code }) => code === 'callout.semantic.unknown-objective'), true);

  const cueBeforeScene = parseLesson(source.replace('# V2 lesson', '# V2 lesson\n\n```atlas-cue\nid: early\nlabel: Too early\n```'), TEST_CATALOG);
  assert.equal(cueBeforeScene.ok, false);
  assert.equal(cueBeforeScene.diagnostics.some(({ code }) => code === 'cue.semantic.before-scene'), true);
});

test('atlas-demo directives validate declared visuals, optional cues, and inline prompt text', () => {
  const demoSource = `---
title: Demo lesson
schema: 2
visuals:
  - id: up-img
    type: image
    asset: lessons/face-recognition/face-upright-a.png
    alt: Upright face
    caption: Upright caption
    credit: Contributors
  - id: top-img
    type: image
    asset: lessons/face-recognition/composite-top-a.png
    alt: Top half
    caption: Top caption
    credit: Contributors
  - id: bot-img
    type: image
    asset: lessons/face-recognition/composite-bottom-b.png
    alt: Bottom half
    caption: Bot caption
    credit: Contributors
---

# Demo lesson

\`\`\`atlas-scene
id: s1
visual: atlas
camera: home
show: [region.lgn]
fidelity: [fidelity.julich-regions]
controls: { mode: look }
layout: dominant
\`\`\`

## Scene 1

\`\`\`atlas-cue
id: cue-up
label: Upright cue
\`\`\`

\`\`\`atlas-cue
id: cue-inv
label: Inverted cue
\`\`\`

\`\`\`atlas-demo
kind: image-flip
title: Inversion flip
visual: up-img
cueUpright: cue-up
cueInverted: cue-inv
caption: Flip demonstration.
\`\`\`

\`\`\`atlas-demo
kind: composite-face
title: Composite align
topVisual: top-img
bottomVisual: bot-img
caption: Composite demonstration.
\`\`\`
`;

  const parsed = parseLesson(demoSource, TEST_CATALOG);
  assert.equal(parsed.ok, true, JSON.stringify(parsed.diagnostics));
  const demos = parsed.value.scenes[0].blocks.filter(({ type }) => type === 'demo');
  assert.equal(demos.length, 2);
  assert.equal(demos[0].cueInverted, 'cue-inv');

  const badVisual = parseLesson(demoSource.replace('visual: up-img', 'visual: missing-img'), TEST_CATALOG);
  assert.equal(badVisual.ok, false);
  assert.equal(badVisual.diagnostics.some(({ code }) => code === 'demo.semantic.unknown-visual'), true);

  const badCue = parseLesson(demoSource.replace('cueInverted: cue-inv', 'cueInverted: missing-cue'), TEST_CATALOG);
  assert.equal(badCue.ok, false);
  assert.equal(badCue.diagnostics.some(({ code }) => code === 'demo.semantic.unknown-cue'), true);
});

test('parses receptive-field and visual-field-lesion demos and validates lesion cues and duplicate sites', () => {
  const newDemoSource = `---
title: Eye and lesion demos
schema: 2
---

# Intro

\`\`\`atlas-scene
id: opt-scene
visual: atlas
camera: home
show: [pathway.anterior, region.lgn]
controls:
  mode: guided
layout: dominant
\`\`\`

\`\`\`atlas-cue
id: cue-spot
label: Spot center
selection:
  subparts: [anterior.optics, anterior.retina]
\`\`\`

\`\`\`atlas-cue
id: cue-edge
label: Edge contrast
selection:
  subparts: [anterior.retina]
\`\`\`

\`\`\`atlas-cue
id: cue-nerve
label: Optic nerve
selection:
  subparts: [anterior.right-nasal-to-left-lgn, anterior.right-temporal-to-right-lgn]
\`\`\`

\`\`\`atlas-cue
id: cue-chiasm
label: Chiasm
selection:
  subparts: [anterior.crossing]
\`\`\`

\`\`\`atlas-demo
kind: receptive-field
title: Center-surround antagonism
defaultCellType: off-center
caption: Small centered spots match the excitatory center.
\`\`\`

\`\`\`atlas-demo
kind: visual-field-lesion
title: Chiasm vs nerve lesion
caption: Select a lesion locus along the anterior visual pathway.
sites:
  - id: optic-nerve
    label: Left optic nerve
    syndrome: Left monocular blindness
    leftEyeLoss: full
    rightEyeLoss: none
    cue: cue-nerve
    summary: Cuts all nasal and temporal fibres from the left retina.
  - id: optic-chiasm
    label: Optic chiasm
    syndrome: Bitemporal hemianopia
    leftEyeLoss: temporal
    rightEyeLoss: temporal
    cue: cue-chiasm
    summary: Interrupts crossing nasal fibres from both retinas.
\`\`\`
`;

  const parsed = parseLesson(newDemoSource, TEST_CATALOG);
  assert.equal(parsed.ok, true, JSON.stringify(parsed.diagnostics));
  const demos = parsed.value.scenes[0].blocks.filter(({ type }) => type === 'demo');
  assert.equal(demos.length, 2);
  assert.equal(demos[0].kind, 'receptive-field');
  assert.equal(demos[0].defaultCellType, 'off-center');
  assert.equal(demos[1].kind, 'visual-field-lesion');
  assert.deepEqual(demos[1].sites.map((s) => s.id), ['optic-nerve', 'optic-chiasm']);
  assert.equal(Object.isFrozen(demos[1].sites), true);

  const missingLesionCue = parseLesson(newDemoSource.replace('cue: cue-chiasm', 'cue: missing-cue'), TEST_CATALOG);
  assert.equal(missingLesionCue.ok, false);
  assert.equal(missingLesionCue.diagnostics.some(({ code }) => code === 'demo.semantic.unknown-cue'), true);

  const duplicateSite = parseLesson(newDemoSource.replace('id: optic-chiasm', 'id: optic-nerve'), TEST_CATALOG);
  assert.equal(duplicateSite.ok, false);
  assert.equal(duplicateSite.diagnostics.some(({ code }) => code === 'demo.semantic.duplicate-site'), true);
});

test('parseLesson reports schema-v1 migration guidance and rejects unknown scene or cue legend IDs', () => {
  const schemaV1 = minimalSource().replace('schema: 2', 'schema: 1') + '\n# Scene\n\n```atlas-scene\nid: s1\nvisual: atlas\ncamera: home\nshow: [region.lgn]\ncontrols: { mode: look }\nlayout: dominant\n```\n';
  const v1Result = parseLesson(schemaV1, TEST_CATALOG);
  assert.equal(v1Result.ok, false);
  const schemaDiag = v1Result.diagnostics.find(({ code, path }) => code.startsWith('lesson.schema.') && path === '/schema');
  assert.ok(schemaDiag);
  assert.match(schemaDiag.message, /schema:\s*2/);

  const unknownSceneLegend = `${minimalSource()}
# Scene

\`\`\`atlas-scene
id: s1
visual: atlas
camera: home
show: [region.lgn]
legend: [region.missing]
controls: { mode: look }
layout: dominant
\`\`\`
`;
  const sceneLegendResult = parseLesson(unknownSceneLegend, TEST_CATALOG);
  assert.equal(sceneLegendResult.ok, false);
  assert.equal(sceneLegendResult.diagnostics.some(({ code }) => code === 'scene.semantic.unknown-legend'), true);

  const unknownCueLegend = `${minimalSource()}
# Scene

\`\`\`atlas-scene
id: s1
visual: atlas
camera: home
show: [region.lgn]
controls: { mode: look }
layout: dominant
\`\`\`

\`\`\`atlas-cue
id: c1
label: Bad cue legend
legend: [region.missing]
\`\`\`
`;
  const cueLegendResult = parseLesson(unknownCueLegend, TEST_CATALOG);
  assert.equal(cueLegendResult.ok, false);
  assert.equal(cueLegendResult.diagnostics.some(({ code }) => code === 'cue.semantic.unknown-legend'), true);
});

test('parseLesson and markdownToViewModel round-trip #fragment and asset: reference definitions uniformly', () => {
  const source = `${minimalSource().replace(
    'schema: 2',
    `schema: 2
visuals:
  - id: fig
    type: image
    asset: lessons/face-recognition/face-upright-a.png
    alt: Split figure
    caption: Figure caption
    credit: Author`,
  )}
Jump [to the opening section][top] and inspect ![Split figure][fig].

[top]: #lesson-start
[fig]: asset:lessons/face-recognition/face-upright-a.png
`;
  const parsed = parseLesson(source, TEST_CATALOG);
  assert.equal(parsed.ok, true, JSON.stringify(parsed.diagnostics));
  const vm = markdownToViewModel(parsed.value.scenes[0].proseMarkdown, {
    definitions: parsed.value.markdownDefinitions,
  });
  const paras = vm.children.filter(({ type }) => type === 'paragraph');
  assert.equal(paras.some((p) => p.children.some((n) => n.type === 'link' && n.url === '#lesson-start')), true);
  assert.equal(paras.some((p) => p.children.some((n) => n.type === 'image' && n.url === 'asset:lessons/face-recognition/face-upright-a.png')), true);

  assert.throws(
    () => markdownToViewModel('Disallowed [link to image][fig].', { definitions: parsed.value.markdownDefinitions }),
    /unsafe URL/,
  );
  assert.throws(
    () => markdownToViewModel('Disallowed ![image to fragment][top].', { definitions: parsed.value.markdownDefinitions }),
    /unsafe URL/,
  );
});

test('entityNotes resolve sorted frozen lesson/scene maps outside canonical snapshot v4', () => {
  const catalogWithInspectable = {
    ...TEST_CATALOG,
    inspectableIds: ['landmark.optic-chiasm'],
    inspectablesById: {
      'landmark.optic-chiasm': { id: 'landmark.optic-chiasm', entity: 'pathway.anterior' },
    },
  };

  const omitted = parseLesson(minimalSource(), catalogWithInspectable);
  assert.equal(omitted.ok, true, JSON.stringify(omitted.diagnostics));
  assert.deepEqual(omitted.value.entityNotes, {});
  assert.deepEqual(omitted.value.scenes[0].entityNotes, {});
  assert.equal(Object.isFrozen(omitted.value.entityNotes), true);
  assert.equal(Object.isFrozen(omitted.value.scenes[0].entityNotes), true);
  assert.equal('entityNotes' in omitted.value.scenes[0].snapshot, false);
  assert.equal(omitted.value.scenes[0].snapshot.schemaVersion, 4);
  assert.equal(Object.keys(omitted.value.scenes[0].snapshot).length, 13);

  const rawNote = '<b>Inert</b> [text](javascript:alert(1)) relayed here.';
  const withNotes = `---
title: Notes lesson
schema: 2
entityNotes:
  - entity: tract.ilf
    note: Lesson note for ILF.
  - entity: landmark.optic-chiasm
    note: "${rawNote}"
---

Intro.

\`\`\`atlas-scene
id: first-scene
visual: atlas
camera: home
show: [region.lgn, tract.ilf]
controls: { mode: guided }
layout: dominant
entityNotes:
  - entity: tract.ilf
    note: Scene override for ILF.
  - entity: region.lgn
    note: Scene note for LGN.
\`\`\`

First prose.

\`\`\`atlas-cue
id: cue-one
label: Cue one
\`\`\`

\`\`\`atlas-scene
id: second-scene
visual: atlas
camera: home
show: [region.lgn]
controls: { mode: guided }
layout: dominant
\`\`\`

Second prose.
`;
  const parsed = parseLesson(withNotes, catalogWithInspectable);
  assert.equal(parsed.ok, true, JSON.stringify(parsed.diagnostics));
  assert.deepEqual(Object.keys(parsed.value.entityNotes), ['landmark.optic-chiasm', 'tract.ilf']);
  assert.equal(parsed.value.entityNotes['landmark.optic-chiasm'], rawNote);
  assert.equal(Object.isFrozen(parsed.value.entityNotes), true);

  assert.deepEqual(
    Object.keys(parsed.value.scenes[0].entityNotes),
    ['landmark.optic-chiasm', 'region.lgn', 'tract.ilf'],
  );
  assert.equal(parsed.value.scenes[0].entityNotes['tract.ilf'], 'Scene override for ILF.');
  assert.equal(parsed.value.scenes[0].entityNotes['region.lgn'], 'Scene note for LGN.');
  assert.equal(parsed.value.scenes[0].entityNotes['landmark.optic-chiasm'], rawNote);
  assert.equal(Object.isFrozen(parsed.value.scenes[0].entityNotes), true);
  assert.equal('entityNotes' in parsed.value.scenes[0].snapshot, false);
  assert.equal('entityNotes' in parsed.value.scenes[0].cues[0].snapshot, false);

  assert.deepEqual(parsed.value.scenes[1].entityNotes, parsed.value.entityNotes);
  assert.deepEqual(JSON.parse(JSON.stringify(parsed.value)), parsed.value);

  const dupLesson = parseLesson(
    minimalSource().replace(
      'schema: 2',
      'schema: 2\nentityNotes:\n  - { entity: region.lgn, note: One }\n  - { entity: region.lgn, note: Two }',
    ),
    catalogWithInspectable,
  );
  assert.equal(dupLesson.ok, false);
  assert.equal('value' in dupLesson, false);
  assert.equal(
    dupLesson.diagnostics.some(({ code, path, line }) => (
      code === 'lesson.semantic.duplicate-entity-note' && path === '/entityNotes/1/entity' && line > 1
    )),
    true,
    JSON.stringify(dupLesson.diagnostics),
  );

  const unknownLesson = parseLesson(
    minimalSource().replace(
      'schema: 2',
      'schema: 2\nentityNotes:\n  - { entity: region.missing, note: Missing target }',
    ),
    catalogWithInspectable,
  );
  assert.equal(unknownLesson.ok, false);
  assert.equal(
    unknownLesson.diagnostics.some(({ code, path, line }) => (
      code === 'lesson.semantic.unknown-entity-note-target' && path === '/entityNotes/0/entity' && line > 1
    )),
    true,
    JSON.stringify(unknownLesson.diagnostics),
  );

  const dupScene = parseLesson(
    minimalSource('entityNotes:\n  - { entity: region.lgn, note: One }\n  - { entity: region.lgn, note: Two }\n'),
    catalogWithInspectable,
  );
  assert.equal(dupScene.ok, false);
  assert.equal(
    dupScene.diagnostics.some(({ code, path, line }) => (
      code === 'scene.semantic.duplicate-entity-note' && path === '/entityNotes/1/entity' && line > 1
    )),
    true,
    JSON.stringify(dupScene.diagnostics),
  );

  const unknownScene = parseLesson(
    minimalSource('entityNotes:\n  - { entity: region.missing, note: Missing target }\n'),
    catalogWithInspectable,
  );
  assert.equal(unknownScene.ok, false);
  assert.equal(
    unknownScene.diagnostics.some(({ code, path, line }) => (
      code === 'scene.semantic.unknown-entity-note-target' && path === '/entityNotes/0/entity' && line > 1
    )),
    true,
    JSON.stringify(unknownScene.diagnostics),
  );
});
