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
  assert.equal(omitted.value.scenes[0].snapshot.schemaVersion, 5);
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

test('M2 schema v2 parses autoLabelProse, selectionTiers, cascadeUi, and strips them from canonical v4 snapshots', () => {
  const source = `---
title: M2 UI extensions
schema: 2
autoLabelProse: true
---

Intro prose.

\`\`\`atlas-scene
id: s1
visual: atlas
camera: home
show: [region.lgn, tract.ilf, pathway.anterior]
fidelity: [fidelity.julich-regions, fidelity.association-tracts, fidelity.anterior-pathway]
selection:
  emphasized: [region.lgn:R]
  secondary: [tract.ilf:L, region.lgn:L]
cascade:
  cycleMs: 4000
  mode: once
  trigger: click
  stages:
    - label: LGN onset
      atMs: 40
      targets: [region.lgn:R]
    - label: ILF follow
      atMs: 120
      targets: [tract.ilf:L]
controls: { mode: look }
layout: dominant
\`\`\`

Scene prose.
`;
  const parsed = parseLesson(source, TEST_CATALOG);
  assert.equal(parsed.ok, true, JSON.stringify(parsed.diagnostics));
  assert.equal(parsed.value.autoLabelProse, true);
  assert.equal(parsed.value.scenes[0].autoLabelProse, true);
  assert.deepEqual(parsed.value.scenes[0].selectionTiers, { secondary: ['region.lgn:L', 'tract.ilf:L'] });
  assert.deepEqual(parsed.value.scenes[0].cascadeUi, { mode: 'once', trigger: 'click' });
  assert.equal(Object.isFrozen(parsed.value.scenes[0].selectionTiers), true);
  assert.equal(Object.isFrozen(parsed.value.scenes[0].cascadeUi), true);

  // Canonical snapshot keeps its 13 top-level keys without UI-only extensions
  const snap = parsed.value.scenes[0].snapshot;
  assert.equal(snap.schemaVersion, 5);
  assert.equal(Object.keys(snap).length, 13);
  assert.equal('autoLabelProse' in snap, false);
  assert.equal('secondary' in snap.selection, false);
  assert.equal('mode' in snap.annotations.cascade, false);
  assert.equal('trigger' in snap.annotations.cascade, false);

  // Scene override autoLabelProse: false wins over frontmatter true
  const overridden = parseLesson(
    source.replace('controls: { mode: look }', 'autoLabelProse: false\ncontrols: { mode: look }'),
    TEST_CATALOG,
  );
  assert.equal(overridden.ok, true, JSON.stringify(overridden.diagnostics));
  assert.equal(overridden.value.autoLabelProse, true);
  assert.equal(overridden.value.scenes[0].autoLabelProse, false);

  // Reject overlap between emphasized and secondary
  const overlap = parseLesson(
    source.replace('secondary: [tract.ilf:L, region.lgn:L]', 'secondary: [region.lgn:R]'),
    TEST_CATALOG,
  );
  assert.equal(overlap.ok, false);
  assert.equal(overlap.diagnostics.some(({ code }) => code === 'scene.semantic.duplicate-selection-tier'), true);

  // Reject hemisphere qualifier on non-bilateral entity in secondary
  const nonBilateral = parseLesson(
    source.replace('secondary: [tract.ilf:L, region.lgn:L]', 'secondary: [pathway.anterior:L]'),
    TEST_CATALOG,
  );
  assert.equal(nonBilateral.ok, false);
  assert.equal(nonBilateral.diagnostics.some(({ code }) => code === 'scene.semantic.unsupported-hemisphere-filter'), true);

  // Reject unknown entity in secondary
  const unknownSecondary = parseLesson(
    source.replace('secondary: [tract.ilf:L, region.lgn:L]', 'secondary: [region.missing]'),
    TEST_CATALOG,
  );
  assert.equal(unknownSecondary.ok, false);
  assert.equal(unknownSecondary.diagnostics.some(({ code }) => code === 'scene.semantic.unknown-entity'), true);
});

test('multi-step cues inherit parent directives, expose defaults, and reject duplicates or bad refs', () => {
  const source = `---
title: Storyboard cues
schema: 2
---

\`\`\`atlas-scene
id: s1
visual: atlas
camera: home
show: [region.lgn, tract.ilf, pathway.anterior]
fidelity: [fidelity.julich-regions, fidelity.association-tracts]
caption: Scene caption
selection:
  emphasized: [region.lgn:R]
  secondary: [tract.ilf:R]
controls: { mode: look }
layout: dominant
\`\`\`

\`\`\`atlas-cue
id: plain-cue
label: Plain cue
\`\`\`

\`\`\`atlas-cue
id: multi-cue
label: Two-stage relay
trigger: click
group: relay-group
showAdd: [region.dlpfc]
caption: Cue caption
cascade:
  cycleMs: 3600
  mode: manual
  trigger: click
  stages:
    - label: LGN
      atMs: 40
      targets: [region.lgn:R]
    - label: DLPFC
      atMs: 140
      targets: [region.dlpfc:R]
steps:
  - id: step-one
    label: Focus LGN
    selection:
      emphasized: [region.lgn:R]
      secondary: [region.dlpfc:R]
  - id: step-two
    label: Focus DLPFC
    showRemove: [tract.ilf]
    caption: Step two caption
    legend: [region.lgn, region.dlpfc]
    fidelity: [fidelity.anterior-pathway]
    cascade: null
\`\`\`
`;
  const parsed = parseLesson(source, TEST_CATALOG);
  assert.equal(parsed.ok, true, JSON.stringify(parsed.diagnostics));
  const [plainCue, multiCue] = parsed.value.scenes[0].cues;

  assert.equal(plainCue.trigger, 'both');
  assert.equal(plainCue.group, null);
  assert.deepEqual(plainCue.steps, []);
  assert.equal(Object.isFrozen(plainCue.steps), true);
  assert.deepEqual(plainCue.selectionTiers, { secondary: ['tract.ilf:R'] });
  assert.equal(plainCue.cascadeUi, null);

  assert.equal(multiCue.trigger, 'click');
  assert.equal(multiCue.group, 'relay-group');
  assert.deepEqual(multiCue.cascadeUi, { mode: 'manual', trigger: 'click' });
  assert.equal(multiCue.steps.length, 2);

  const [stepOne, stepTwo] = multiCue.steps;
  assert.equal(stepOne.caption, 'Cue caption');
  assert.deepEqual(stepOne.selectionTiers, { secondary: ['region.dlpfc:R'] });
  assert.deepEqual(stepOne.cascadeUi, { mode: 'manual', trigger: 'click' });
  assert.equal(stepOne.snapshot.visibility.entities.includes('region.dlpfc'), true);
  assert.equal(stepOne.snapshot.visibility.entities.includes('tract.ilf'), true);

  assert.equal(stepTwo.caption, 'Step two caption');
  assert.deepEqual(stepTwo.legend, ['region.lgn', 'region.dlpfc']);
  assert.equal(stepTwo.cascadeUi, null);
  assert.equal(stepTwo.snapshot.visibility.entities.includes('tract.ilf'), false);
  assert.equal(stepTwo.fidelityIds.includes('fidelity.anterior-pathway'), true);

  // Duplicate step ID
  const dupStep = parseLesson(source.replace('id: step-two', 'id: step-one'), TEST_CATALOG);
  assert.equal(dupStep.ok, false);
  assert.equal(
    dupStep.diagnostics.some(({ code, path }) => code === 'cue.step.duplicate' && path === '/steps/1/id'),
    true,
    JSON.stringify(dupStep.diagnostics),
  );

  // Step unknown fidelity
  const badFidelity = parseLesson(
    source.replace('fidelity: [fidelity.anterior-pathway]', 'fidelity: [fidelity.nope]'),
    TEST_CATALOG,
  );
  assert.equal(badFidelity.ok, false);
  assert.equal(
    badFidelity.diagnostics.some(({ code, path }) => code === 'cue.semantic.unknown-fidelity' && path === '/steps/1/fidelity/0'),
    true,
  );

  // Step duplicate selection tier
  const badTier = parseLesson(
    source.replace('secondary: [region.dlpfc:R]', 'secondary: [region.lgn:R]'),
    TEST_CATALOG,
  );
  assert.equal(badTier.ok, false);
  assert.equal(
    badTier.diagnostics.some(({ code, path }) => code === 'scene.semantic.duplicate-selection-tier' && path === '/steps/0/selection/secondary/0'),
    true,
  );
});

test('inline [[entity:...]] prose refs validate across intro, scene prose, callouts, skip code, and expose deduplicated lists', () => {
  const catalogWithInspectable = {
    ...TEST_CATALOG,
    fidelityIds: [...TEST_CATALOG.fidelityIds, 'fidelity.lesson-annotations'],
    inspectableIds: ['landmark.optic-chiasm'],
    inspectablesById: {
      'landmark.optic-chiasm': { id: 'landmark.optic-chiasm', entity: 'pathway.anterior' },
    },
  };
  const source = `---
title: Inline entity refs
schema: 2
---

Intro mentions [[entity:region.lgn|LGN]] and [[entity:region.lgn]]. Ignore \`[[entity:bad code ref]]\`.

\`\`\`text
[[entity:also.ignored]]
\`\`\`

\`\`\`atlas-scene
id: s1
visual: atlas
camera: home
show: [pathway.anterior, region.lgn, tract.ilf]
markers:
  - id: focus-locus
    kind: locus
    label: Focus locus
    mni: [20, -20, 0]
controls: { mode: look }
layout: dominant
\`\`\`

Scene references [[entity:region.lgn:R|right LGN]], [[entity:landmark.optic-chiasm]], and [[entity:focus-locus]].

\`\`\`atlas-callout
kind: note
title: Note
prompt: Trace from [[entity:focus-locus|locus]] to [[entity:tract.ilf]].
\`\`\`
`;
  const parsed = parseLesson(source, catalogWithInspectable);
  assert.equal(parsed.ok, true, JSON.stringify(parsed.diagnostics));
  assert.deepEqual(parsed.value.introEntityRefs, [{ target: 'region.lgn', label: 'LGN' }]);
  assert.deepEqual(parsed.value.scenes[0].proseEntityRefs, [
    { target: 'region.lgn:R', label: 'right LGN' },
    { target: 'landmark.optic-chiasm', label: null },
    { target: 'focus-locus', label: 'locus' },
    { target: 'tract.ilf', label: null },
  ]);
  assert.equal(Object.isFrozen(parsed.value.introEntityRefs), true);
  assert.equal(Object.isFrozen(parsed.value.scenes[0].proseEntityRefs), true);

  const negativeCases = [
    ['[[entity:region.lgn:R|right LGN]]', '[[entity:region.missing]]', 'lesson.semantic.unknown-entity-ref'],
    ['[[entity:region.lgn:R|right LGN]]', '[[entity:pathway.anterior:L]]', 'lesson.semantic.unsupported-hemisphere-ref'],
    ['[[entity:region.lgn:R|right LGN]]', '[[entity:landmark.optic-chiasm:R]]', 'lesson.semantic.unsupported-hemisphere-ref'],
    ['[[entity:region.lgn:R|right LGN]]', '[[entity:focus-locus:L]]', 'lesson.semantic.unsupported-hemisphere-ref'],
    ['[[entity:region.lgn:R|right LGN]]', '[[entity:]]', 'lesson.semantic.invalid-entity-ref'],
    ['[[entity:region.lgn:R|right LGN]]', '[[entity:region.lgn|   ]]', 'lesson.semantic.invalid-entity-ref'],
    ['[[entity:region.lgn:R|right LGN]]', `[[entity:region.lgn|${'a'.repeat(81)}]]`, 'lesson.semantic.invalid-entity-ref'],
    ['[[entity:region.lgn:R|right LGN]]', '[[entity:region.lgn|a|b]]', 'lesson.semantic.invalid-entity-ref'],
    ['[[entity:region.lgn:R|right LGN]]', '[[entity:Bad Target]]', 'lesson.semantic.invalid-entity-ref'],
    ['[[entity:region.lgn:R|right LGN]]', '[[entity:region.lgn', 'lesson.semantic.invalid-entity-ref'],
    ['[[entity:region.lgn:R|right LGN]]', '[[entity:region.lgn|abc\u202edef]]', 'lesson.semantic.invalid-entity-ref'],
    ['[[entity:region.lgn:R|right LGN]]', '[[entity:region.lgn|abc\u00addef]]', 'lesson.semantic.invalid-entity-ref'],
    ['[[entity:region.lgn:R|right LGN]]', '[[entity:region.lgn|abc\u061cdef]]', 'lesson.semantic.invalid-entity-ref'],
    ['[[entity:region.lgn:R|right LGN]]', '[[entity:region.lgn|abc\u200bdef]]', 'lesson.semantic.invalid-entity-ref'],
    ['[[entity:region.lgn:R|right LGN]]', '[[entity:region.lgn|abc\u2028def]]', 'lesson.semantic.invalid-entity-ref'],
    ['[[entity:region.lgn:R|right LGN]]', '[[entity:region.lgn|abc\u2029def]]', 'lesson.semantic.invalid-entity-ref'],
    ['[[entity:region.lgn:R|right LGN]]', '[[entity:region.lgn|abc\u2060def]]', 'lesson.semantic.invalid-entity-ref'],
    ['[[entity:region.lgn:R|right LGN]]', '[[entity:region.lgn|abc\ufeffdef]]', 'lesson.semantic.invalid-entity-ref'],
  ];
  for (const [from, to, expectedCode] of negativeCases) {
    const res = parseLesson(source.replace(from, to), catalogWithInspectable);
    assert.equal(res.ok, false, `expected failure for ${to}`);
    assert.equal(
      res.diagnostics.some(({ code }) => code === expectedCode),
      true,
      `expected ${expectedCode} for ${to}, got ${JSON.stringify(res.diagnostics)}`,
    );
  }
});

test('selectionTiers.secondary arrays are frozen, hemisphere-disjoint, and emit one diagnostic on inherited cues/steps', () => {
  const base = `---
title: Tier hardening
schema: 2
---

# Tier hardening

\`\`\`atlas-scene
id: s1
visual: atlas
camera: home
show: [region.lgn]
fidelity: [fidelity.julich-regions]
selection:
  emphasized: [region.lgn:R]
  secondary: [region.lgn:L]
controls: { mode: look }
layout: dominant
\`\`\`

## S1

\`\`\`atlas-cue
id: c1
label: Cue
steps:
  - id: a
    label: Step A
  - id: b
    label: Step B
\`\`\`
`;
  const ok = parseLesson(base, TEST_CATALOG);
  assert.equal(ok.ok, true, JSON.stringify(ok.diagnostics));
  const s = ok.value.scenes[0];
  const c = s.cues[0];
  assert.equal(Object.isFrozen(s.selectionTiers.secondary), true);
  assert.equal(Object.isFrozen(c.selectionTiers.secondary), true);
  assert.equal(Object.isFrozen(c.steps[0].selectionTiers.secondary), true);
  assert.equal(Object.isFrozen(c.steps[1].selectionTiers.secondary), true);

  // Empty default secondary array is also frozen.
  const emptySec = parseLesson(base.replace('  secondary: [region.lgn:L]\n', ''), TEST_CATALOG);
  assert.equal(emptySec.ok, true);
  assert.equal(Object.isFrozen(emptySec.value.scenes[0].selectionTiers.secondary), true);

  // Whole primary + hemisphere secondary overlaps and emits ONE diagnostic (not repeated on inherited cue/steps).
  const overlapWhole = parseLesson(base.replace('emphasized: [region.lgn:R]', 'emphasized: [region.lgn]'), TEST_CATALOG);
  assert.equal(overlapWhole.ok, false);
  const dupDiags = overlapWhole.diagnostics.filter((d) => d.code === 'scene.semantic.duplicate-selection-tier');
  assert.equal(dupDiags.length, 1, JSON.stringify(dupDiags));

  // Hemisphere primary + whole secondary also overlaps.
  const overlapRev = parseLesson(base.replace('secondary: [region.lgn:L]', 'secondary: [region.lgn]'), TEST_CATALOG);
  assert.equal(overlapRev.ok, false);
  assert.equal(
    overlapRev.diagnostics.filter((d) => d.code === 'scene.semantic.duplicate-selection-tier').length,
    1,
  );

  // Legacy selected-only snapshot without secondary remains valid.
  const legacySelected = parseLesson(
    base.replace('  emphasized: [region.lgn:R]\n  secondary: [region.lgn:L]\n', '  selected: region.lgn\n'),
    TEST_CATALOG,
  );
  assert.equal(legacySelected.ok, true, JSON.stringify(legacySelected.diagnostics));

  // selection.selected is treated as bilateral primary when checking selection.secondary overlap.
  const selectedCases = [
    '  selected: region.lgn\n  emphasized: [region.lgn:R]\n  secondary: [region.lgn:L]\n',
    '  selected: region.lgn\n  secondary: [region.lgn:R]\n',
    '  selected: region.lgn\n  secondary: [region.lgn]\n',
  ];
  for (const selectionBlock of selectedCases) {
    const res = parseLesson(
      base.replace('  emphasized: [region.lgn:R]\n  secondary: [region.lgn:L]\n', selectionBlock),
      TEST_CATALOG,
    );
    assert.equal(res.ok, false, `expected overlap rejection for:\n${selectionBlock}`);
    assert.equal(
      res.diagnostics.filter((d) => d.code === 'scene.semantic.duplicate-selection-tier').length,
      1,
      JSON.stringify(res.diagnostics),
    );
  }

  // Cue explicitly authoring both selected and overlapping secondary rejects once.
  const cueSelectedOverlap = parseLesson(
    base
      .replace('  emphasized: [region.lgn:R]\n  secondary: [region.lgn:L]\n', '  selected: region.lgn\n')
      .replace(
        'steps:\n',
        'selection:\n  selected: region.lgn\n  secondary: [region.lgn:L]\nsteps:\n',
      ),
    TEST_CATALOG,
  );
  assert.equal(cueSelectedOverlap.ok, false);
  assert.equal(
    cueSelectedOverlap.diagnostics.filter((d) => d.code === 'scene.semantic.duplicate-selection-tier').length,
    1,
    JSON.stringify(cueSelectedOverlap.diagnostics),
  );

  // Step explicitly authoring both selected and overlapping secondary rejects once.
  const stepSelectedOverlap = parseLesson(
    base
      .replace('  emphasized: [region.lgn:R]\n  secondary: [region.lgn:L]\n', '  selected: region.lgn\n')
      .replace(
        '  - id: b\n    label: Step B\n',
        '  - id: b\n    label: Step B\n    selection:\n      selected: region.lgn\n      secondary: [region.lgn:R]\n',
      ),
    TEST_CATALOG,
  );
  assert.equal(stepSelectedOverlap.ok, false);
  assert.equal(
    stepSelectedOverlap.diagnostics.filter((d) => d.code === 'scene.semantic.duplicate-selection-tier').length,
    1,
    JSON.stringify(stepSelectedOverlap.diagnostics),
  );

  // Omitting selection on a cue/step inherits the scene's selection axis cleanly.
  const inheritedSelected = parseLesson(
    base.replace('  emphasized: [region.lgn:R]\n  secondary: [region.lgn:L]\n', '  selected: region.lgn\n'),
    TEST_CATALOG,
  );
  assert.equal(inheritedSelected.ok, true, JSON.stringify(inheritedSelected.diagnostics));
  assert.equal(inheritedSelected.value.scenes[0].cues[0].snapshot.selection.selected, 'region.lgn');
  assert.equal(inheritedSelected.value.scenes[0].cues[0].steps[0].snapshot.selection.selected, 'region.lgn');

  // Authoring selection with secondary alone replaces the whole selection axis (selected resets to null).
  const secondaryReplacement = parseLesson(
    base
      .replace('  emphasized: [region.lgn:R]\n  secondary: [region.lgn:L]\n', '  selected: region.lgn\n')
      .replace(
        'steps:\n',
        'selection:\n  secondary: [region.lgn:L]\nsteps:\n',
      )
      .replace(
        '  - id: b\n    label: Step B\n',
        '  - id: b\n    label: Step B\n    selection:\n      secondary: [region.lgn:R]\n',
      ),
    TEST_CATALOG,
  );
  assert.equal(secondaryReplacement.ok, true, JSON.stringify(secondaryReplacement.diagnostics));
  assert.equal(secondaryReplacement.value.scenes[0].cues[0].snapshot.selection.selected, null);
  assert.deepEqual(secondaryReplacement.value.scenes[0].cues[0].selectionTiers.secondary, ['region.lgn:L']);
  assert.equal(secondaryReplacement.value.scenes[0].cues[0].steps[1].snapshot.selection.selected, null);
  assert.deepEqual(secondaryReplacement.value.scenes[0].cues[0].steps[1].selectionTiers.secondary, ['region.lgn:R']);
});
