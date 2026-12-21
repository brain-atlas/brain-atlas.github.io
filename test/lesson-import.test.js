import assert from 'node:assert/strict';
import test from 'node:test';

import { TEST_CATALOG } from '../test-fixtures/lesson-context.js';
import { normalizeCanonicalSnapshot } from '../src/lesson/scene-state.js';

const importModule = await import('../src/ui/lesson-import.js').catch(() => ({}));
const {
  createLessonRuntimeCatalog,
  validateLessonImport,
  MAX_LESSON_SOURCE_BYTES,
} = importModule;

function importedSource() {
  return `---
title: Imported visual lesson
schema: 2
status: draft
entryScene: overview
visuals:
  - id: diagram.one
    type: image
    src: https://cdn.example.org/one.png
    alt: First visual field diagram
    caption: First diagram
    credit: Example author
    source: https://source.example.org/one
  - id: diagram.two
    type: image
    src: https://cdn.example.org/two.png
    alt: Second visual field diagram
    caption: Second diagram
    credit: Example author
    source: https://source.example.org/two
---

# Imported visual lesson

Local introduction.

\`\`\`atlas-scene
id: overview
visual: atlas
camera: home
show: [region.lgn]
fidelity: [fidelity.julich-regions]
controls: { mode: guided }
layout: dominant
\`\`\`

## Overview

Entry view.

\`\`\`atlas-scene
id: compare
visual: diagram.one
camera: home
show: [region.lgn]
fidelity: [fidelity.julich-regions]
controls: { mode: guided }
layout: split
\`\`\`

## Compare

Visual comparison.
`;
}

test('lesson import exposes a bounded pure validation contract', () => { // Tests INV-17
  assert.equal(typeof validateLessonImport, 'function');
  assert.equal(MAX_LESSON_SOURCE_BYTES, 512 * 1024);
});

test('valid local source produces a frozen preview without changing its text', () => { // Tests INV-17
  const source = importedSource();
  const result = validateLessonImport(source, TEST_CATALOG);

  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  assert.equal(result.value.lesson.title, 'Imported visual lesson');
  assert.equal(result.value.presentation.entryScene.id, 'overview');
  assert.deepEqual(result.value.summary, {
    title: 'Imported visual lesson',
    status: 'draft',
    statusLabel: '[DRAFT]',
    sceneCount: 1,
    imageCount: 2,
    externalHosts: ['cdn.example.org'],
  });
  assert.equal(source, importedSource());
  assert.equal(Object.isFrozen(result), true);
  assert.equal(Object.isFrozen(result.value), true);
  assert.equal(Object.isFrozen(result.value.summary.externalHosts), true);
});

test('validated export source preserves comments, Unicode, credits and line endings', () => { // Tests INV-18
  const source = importedSource().replace('schema: 2', 'schema: 2 # keep author comment')
    .replace('Local introduction.', 'Local introduction: café 🧠. [Citation](https://example.org/paper)')
    .replaceAll('\n', '\r\n');
  const result = validateLessonImport(source, TEST_CATALOG);
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  assert.equal(result.value.source, source);
  const exported = new TextDecoder().decode(new TextEncoder().encode(result.value.source));
  assert.equal(exported, source);
  assert.deepEqual(validateLessonImport(exported, TEST_CATALOG), result);
});

test('runtime catalog extends visual IDs without mutating or freezing the base catalog', () => { // Tests INV-17
  const result = validateLessonImport(importedSource(), TEST_CATALOG);
  assert.equal(result.ok, true);
  assert.equal(typeof createLessonRuntimeCatalog, 'function');
  const mutableCatalog = {
    ...TEST_CATALOG,
    visualIds: [...TEST_CATALOG.visualIds],
    consumerMetadata: { untouched: true },
  };
  const runtimeCatalog = createLessonRuntimeCatalog(mutableCatalog, result.value.lesson);
  const imageScene = result.value.presentation.scenes[0];

  assert.deepEqual(runtimeCatalog.visualIds, [
    'atlas', 'diagram.one', 'diagram.two', 'retinotopy-diagram',
  ]);
  assert.deepEqual(mutableCatalog.visualIds, ['atlas', 'retinotopy-diagram']);
  assert.equal(Object.isFrozen(mutableCatalog.visualIds), false);
  assert.equal(Object.isFrozen(mutableCatalog.entityIds), false);
  assert.equal(Object.isFrozen(mutableCatalog.consumerMetadata), false);
  assert.equal(Object.isFrozen(runtimeCatalog), true);
  assert.equal(Object.isFrozen(runtimeCatalog.visualIds), true);
  assert.equal(Object.isFrozen(runtimeCatalog.entityIds), true);
  assert.equal(Object.isFrozen(runtimeCatalog.consumerMetadata), true);
  assert.doesNotThrow(() => normalizeCanonicalSnapshot(imageScene.snapshot, runtimeCatalog));
  assert.throws(
    () => normalizeCanonicalSnapshot(imageScene.snapshot, TEST_CATALOG),
    (error) => error.diagnostics?.some(({ message }) => message === 'unknown visual ID: diagram.one'),
  );
});

test('empty and oversized sources fail before parsing with actionable diagnostics', () => { // Tests FAIL-16
  const empty = validateLessonImport('  \n', TEST_CATALOG);
  assert.deepEqual(empty, {
    ok: false,
    diagnostics: [{
      code: 'import.source.empty',
      message: 'Paste lesson Markdown or choose a local Markdown file.',
      line: 1,
      column: 1,
      path: '',
    }],
  });
  assert.equal(Object.isFrozen(empty), true);

  const oversized = validateLessonImport('x'.repeat(MAX_LESSON_SOURCE_BYTES + 1), TEST_CATALOG);
  assert.equal(oversized.ok, false);
  assert.equal(oversized.diagnostics[0].code, 'import.source.too-large');
  assert.match(oversized.diagnostics[0].message, /512 KiB/);

  const oversizedUnicode = validateLessonImport('🙂'.repeat(140_000), TEST_CATALOG);
  assert.equal(oversizedUnicode.diagnostics[0].code, 'import.source.too-large');
});

test('parser diagnostics pass through without exposing partial lesson data', () => { // Tests FAIL-16
  const result = validateLessonImport(
    importedSource().replace('show: [region.lgn]', 'show: [region.unknown]'),
    TEST_CATALOG,
  );

  assert.equal(result.ok, false);
  assert.equal('value' in result, false);
  const diagnostic = result.diagnostics.find(({ code }) => code === 'scene.semantic.unknown-entity');
  assert.ok(diagnostic.line > 1);
  assert.equal(diagnostic.path, '/show/0');
  assert.equal(Object.isFrozen(result.diagnostics), true);
});

test('a lesson without scene fidelity records fails presentation validation', () => { // Tests FAIL-17
  const source = importedSource().replaceAll('fidelity: [fidelity.julich-regions]\n', '');
  const result = validateLessonImport(source, TEST_CATALOG);

  assert.equal(result.ok, false);
  assert.equal(result.diagnostics[0].code, 'import.presentation.invalid');
  assert.match(result.diagnostics[0].message, /fidelity record/i);
  assert.ok(result.diagnostics[0].line > 1);
});

test('a lesson with only its entry scene fails presentation validation', () => { // Tests FAIL-17
  const source = importedSource().slice(0, importedSource().indexOf('```atlas-scene\nid: compare'));
  const result = validateLessonImport(source, TEST_CATALOG);

  assert.equal(result.ok, false);
  assert.equal(result.diagnostics[0].code, 'import.presentation.invalid');
  assert.match(result.diagnostics[0].message, /instructional scene/i);
  assert.equal('value' in result, false);
});

test('a scene omitting a visible entity fidelity record fails presentation validation', () => {
  const catalogWithFidelity = {
    ...TEST_CATALOG,
    entitiesById: {
      ...TEST_CATALOG.entitiesById,
      'pathway.anterior': { hemisphereMode: 'none', fidelity: 'fidelity.anterior-pathway' },
      'region.lgn': { hemisphereMode: 'bilateral', fidelity: 'fidelity.julich-regions' },
    },
  };
  const source = importedSource().replace(
    'id: compare\nvisual: diagram.one\ncamera: home\nshow: [region.lgn]',
    'id: compare\nvisual: diagram.one\ncamera: home\nshow: [region.lgn, pathway.anterior]',
  );
  const result = validateLessonImport(source, catalogWithFidelity);

  assert.equal(result.ok, false);
  assert.equal(result.diagnostics[0].code, 'import.presentation.invalid');
  assert.equal(result.diagnostics[0].path, '/fidelity');
  assert.match(result.diagnostics[0].message, /compare/);
  assert.match(result.diagnostics[0].message, /fidelity\.anterior-pathway/);
  assert.ok(result.diagnostics[0].line > 1);
  assert.equal('value' in result, false);

  const covered = source.replace(
    'show: [region.lgn, pathway.anterior]\nfidelity: [fidelity.julich-regions]',
    'show: [region.lgn, pathway.anterior]\nfidelity: [fidelity.julich-regions, fidelity.anterior-pathway]',
  );
  assert.equal(validateLessonImport(covered, catalogWithFidelity).ok, true);
});

test('packaged lesson assets require zero external hosts and markers require lesson-annotations fidelity', () => {
  const assetSource = `---
title: Local asset lesson
schema: 2
visuals:
  - id: fig-local
    type: image
    asset: lessons/face-recognition/hemifield-split-v1.png
    alt: Local split diagram
    caption: Local split caption
    credit: Brain Atlas contributors
---

# Local asset lesson

\`\`\`atlas-scene
id: intro-scene
visual: fig-local
camera: home
show: [region.lgn]
fidelity: [fidelity.julich-regions]
markers:
  - id: locus-1
    kind: locus
    label: Sample locus
    mni: [20, -20, 0]
controls: { mode: guided }
layout: split
\`\`\`

## Intro
Sample text.
`;
  const missingAnnot = validateLessonImport(assetSource, TEST_CATALOG);
  assert.equal(missingAnnot.ok, false);

  const validSource = assetSource.replace(
    'fidelity: [fidelity.julich-regions]',
    'fidelity: [fidelity.julich-regions, fidelity.lesson-annotations]',
  );
  const catalogWithAnnotations = {
    ...TEST_CATALOG,
    entityIds: [...TEST_CATALOG.entityIds, 'layer.cortex', 'pathway.optic-radiation'],
    entitiesById: {
      ...TEST_CATALOG.entitiesById,
      'layer.cortex': { hemisphereMode: 'global', fidelity: 'fidelity.cortex' },
      'pathway.optic-radiation': { hemisphereMode: 'global', fidelity: 'fidelity.optic-radiation' },
    },
    fidelityIds: [...TEST_CATALOG.fidelityIds, 'fidelity.lesson-annotations'],
  };
  const valid = validateLessonImport(validSource, catalogWithAnnotations);
  assert.equal(valid.ok, true, JSON.stringify(valid.diagnostics));
  assert.deepEqual(valid.value.summary.externalHosts, []);
  assert.equal(valid.value.summary.imageCount, 1);

  const cascadeMissing = assetSource.replace(
    'fidelity: [fidelity.julich-regions]',
    'fidelity: [fidelity.julich-regions, fidelity.lesson-annotations]\ncascade:\n  cycleMs: 4000\n  stages:\n    - label: LGN\n      atMs: 40\n      targets: [region.lgn]\n    - label: Locus\n      atMs: 140\n      targets: [locus-1]',
  );
  assert.equal(validateLessonImport(cascadeMissing, catalogWithAnnotations).ok, false);

  const catalogWithCascade = {
    ...catalogWithAnnotations,
    fidelityIds: [...catalogWithAnnotations.fidelityIds, 'fidelity.chronometric-cascade'],
  };
  const cascadeCovered = cascadeMissing.replace(
    'fidelity: [fidelity.julich-regions, fidelity.lesson-annotations]',
    'fidelity: [fidelity.julich-regions, fidelity.lesson-annotations, fidelity.chronometric-cascade]',
  );
  assert.equal(validateLessonImport(cascadeCovered, catalogWithCascade).ok, true);

  const demoMissing = validSource.replace(
    '## Intro\nSample text.',
    '## Intro\n\n\`\`\`atlas-demo\nkind: receptive-field\ntitle: RF demo\ncaption: Illustrative RGC model.\n\`\`\`',
  );
  const demoMissingResult = validateLessonImport(demoMissing, catalogWithAnnotations);
  assert.equal(demoMissingResult.ok, false);
  assert.match(demoMissingResult.diagnostics[0].message, /fidelity\.lesson-demos/);

  const catalogWithDemos = {
    ...catalogWithAnnotations,
    fidelityIds: [...catalogWithAnnotations.fidelityIds, 'fidelity.lesson-demos'],
  };
  const demoCovered = demoMissing.replace(
    'fidelity: [fidelity.julich-regions, fidelity.lesson-annotations]',
    'fidelity: [fidelity.julich-regions, fidelity.lesson-annotations, fidelity.lesson-demos]',
  );
  assert.equal(validateLessonImport(demoCovered, catalogWithDemos).ok, true);
});

test('validateLessonImport keeps 2-arg asset acceptance and supports availableAssets and assetDiagnostics options', () => {
  const assetPath = 'lessons/custom-topic/my-diagram.svg';
  const source = `---
title: Companion asset lesson
schema: 2
status: draft
visuals:
  - id: fig-custom
    type: image
    asset: ${assetPath}
    alt: Custom diagram
    caption: Custom diagram caption
    credit: Local author
---

# Companion asset lesson

\`\`\`atlas-scene
id: scene-one
visual: fig-custom
camera: home
show: [region.lgn]
fidelity: [fidelity.julich-regions]
controls: { mode: guided }
layout: split
\`\`\`

## Scene one
Body text.
`;

  // (a) 2-arg call still allows asset: paths unchanged.
  const twoArg = validateLessonImport(source, TEST_CATALOG);
  assert.equal(twoArg.ok, true, JSON.stringify(twoArg.diagnostics));
  assert.deepEqual(Object.keys(twoArg.value.summary), [
    'title',
    'status',
    'statusLabel',
    'sceneCount',
    'imageCount',
    'externalHosts',
  ]);

  // (b) availableAssets rejects unbundled asset with import.visual.unbundled-asset at /visuals/0/asset.
  const missing = validateLessonImport(source, TEST_CATALOG, { availableAssets: new Set() });
  assert.equal(missing.ok, false);
  assert.equal('value' in missing, false);
  assert.equal(missing.diagnostics.length, 1);
  assert.equal(missing.diagnostics[0].code, 'import.visual.unbundled-asset');
  assert.equal(missing.diagnostics[0].path, '/visuals/0/asset');
  assert.match(missing.diagnostics[0].message, new RegExp(assetPath));
  assert.equal(Object.isFrozen(missing), true);

  // (c) availableAssets containing the asset returns ok: true with unchanged summary shape.
  const present = validateLessonImport(source, TEST_CATALOG, {
    availableAssets: [assetPath],
  });
  assert.equal(present.ok, true, JSON.stringify(present.diagnostics));
  assert.deepEqual(present.value.summary, twoArg.value.summary);

  // (d) non-empty assetDiagnostics fails closed.
  const withDiag = validateLessonImport(source, TEST_CATALOG, {
    availableAssets: new Set([assetPath]),
    assetDiagnostics: [{
      code: 'import.asset.unsafe-svg',
      message: 'Unsafe SVG rejected.',
      line: 1,
      column: 1,
      path: '/visuals/0/asset',
    }],
  });
  assert.equal(withDiag.ok, false);
  assert.equal('value' in withDiag, false);
  assert.deepEqual(withDiag.diagnostics, [{
    code: 'import.asset.unsafe-svg',
    message: 'Unsafe SVG rejected.',
    line: 1,
    column: 1,
    path: '/visuals/0/asset',
  }]);
  assert.equal(Object.isFrozen(withDiag), true);

  // Empty assetDiagnostics with undefined availableAssets remains identical to 2-arg call.
  const emptyOpts = validateLessonImport(source, TEST_CATALOG, { assetDiagnostics: [] });
  assert.equal(emptyOpts.ok, true);
  assert.deepEqual(emptyOpts.value.summary, twoArg.value.summary);
});

test('validateLessonImport reports distinct real frontmatter line and column positions for missing assets', () => {
  const source = [
    '---',
    'title: Two missing assets',
    'schema: 2',
    'status: draft',
    'visuals:',
    '  - id: fig-first',
    '    type: image',
    '    asset: lessons/custom/first.svg',
    '    alt: First custom diagram',
    '    caption: First caption',
    '    credit: Local author',
    '  - id: fig-second',
    '    type: image',
    '    asset: lessons/custom/second.png',
    '    alt: Second custom diagram',
    '    caption: Second caption',
    '    credit: Local author',
    '---',
    '',
    '# Two missing assets',
    '',
    '```atlas-scene',
    'id: scene-one',
    'visual: fig-first',
    'camera: home',
    'show: [region.lgn]',
    'fidelity: [fidelity.julich-regions]',
    'controls: { mode: guided }',
    'layout: split',
    '```',
    '',
    '## Scene one',
    'Body text.',
    '',
  ].join('\n');

  const twoArg = validateLessonImport(source, TEST_CATALOG);
  assert.equal(twoArg.ok, true, JSON.stringify(twoArg.diagnostics));
  assert.deepEqual(Object.keys(twoArg.value.summary), [
    'title',
    'status',
    'statusLabel',
    'sceneCount',
    'imageCount',
    'externalHosts',
  ]);

  const res = validateLessonImport(source, TEST_CATALOG, { availableAssets: new Set() });
  assert.equal(res.ok, false);
  assert.equal(res.diagnostics.length, 2);

  const [first, second] = res.diagnostics;
  assert.equal(first.code, 'import.visual.unbundled-asset');
  assert.equal(first.path, '/visuals/0/asset');
  assert.equal(first.line, 8);
  assert.equal(first.column, 12);

  assert.equal(second.code, 'import.visual.unbundled-asset');
  assert.equal(second.path, '/visuals/1/asset');
  assert.equal(second.line, 14);
  assert.equal(second.column, 12);
  assert.notEqual(first.line, second.line);
});

test('validateLessonImport enforces fidelity completeness on cue steps', () => {
  const catalogWithExtras = {
    ...TEST_CATALOG,
    fidelityIds: [...TEST_CATALOG.fidelityIds, 'fidelity.lesson-annotations', 'fidelity.chronometric-cascade'],
  };
  const base = `---
title: Cue step fidelity check
schema: 2
status: draft
---

# Cue step fidelity check

\`\`\`atlas-scene
id: scene-one
visual: atlas
camera: home
show: [region.lgn]
fidelity: [fidelity.julich-regions]
controls: { mode: look }
layout: dominant
\`\`\`

## Scene one

\`\`\`atlas-cue
id: cue-steps
label: Explore steps
steps:
  - id: step-one
    label: First step
  - id: step-two
    label: Second step with marker
    markers:
      - id: m-step
        kind: locus
        label: Locus
        mni: [10, -20, 5]
\`\`\`

Body text.
`;

  const missingStepFidelity = validateLessonImport(base, catalogWithExtras);
  assert.equal(missingStepFidelity.ok, false);
  assert.match(missingStepFidelity.diagnostics[0].message, /fidelity\.lesson-annotations/);

  const coveredOnStep = base.replace(
    '    markers:',
    '    fidelity: [fidelity.lesson-annotations]\n    markers:',
  );
  const okStep = validateLessonImport(coveredOnStep, catalogWithExtras);
  assert.equal(okStep.ok, true, JSON.stringify(okStep.diagnostics));
});

test('validateLessonImport requires fidelity.lesson-annotations for non-empty surfacePatches or streamlineHighlights', () => {
  const catalogWithAnnotations = {
    ...TEST_CATALOG,
    entityIds: [...TEST_CATALOG.entityIds, 'layer.cortex', 'pathway.optic-radiation'],
    entitiesById: {
      ...TEST_CATALOG.entitiesById,
      'layer.cortex': { hemisphereMode: 'global', fidelity: 'fidelity.cortex' },
      'pathway.optic-radiation': { hemisphereMode: 'global', fidelity: 'fidelity.optic-radiation' },
    },
    fidelityIds: [...TEST_CATALOG.fidelityIds, 'fidelity.lesson-annotations'],
  };
  const base = `---
title: Overlay fidelity check
schema: 2
status: draft
---

# Overlay fidelity check

\`\`\`atlas-scene
id: scene-one
visual: atlas
camera: home
show: [region.lgn, tract.ilf]
fidelity: [fidelity.julich-regions, fidelity.association-tracts]
controls: { mode: look }
layout: dominant
\`\`\`

## Scene one

Body text.
`;

  // Empty overlay arrays without anchorMni do not require fidelity.lesson-annotations
  const emptyOverlays = base.replace(
    'controls: { mode: look }',
    'labels:\n  - target: region.lgn\nsurfacePatches: []\nstreamlineHighlights: []\ncontrols: { mode: look }',
  );
  assert.equal(validateLessonImport(emptyOverlays, catalogWithAnnotations).ok, true);

  // anchorMni pin alone requires fidelity.lesson-annotations (S3)
  const anchorOnly = base.replace(
    'controls: { mode: look }',
    'labels:\n  - target: region.lgn\n    anchorMni: [24, -23, -8]\ncontrols: { mode: look }',
  );
  const anchorMissing = validateLessonImport(anchorOnly, catalogWithAnnotations);
  assert.equal(anchorMissing.ok, false);
  assert.match(anchorMissing.diagnostics[0].message, /fidelity\.lesson-annotations/);
  assert.equal(
    validateLessonImport(
      anchorOnly.replace(
        'fidelity: [fidelity.julich-regions, fidelity.association-tracts]',
        'fidelity: [fidelity.julich-regions, fidelity.association-tracts, fidelity.lesson-annotations]',
      ),
      catalogWithAnnotations,
    ).ok,
    true,
  );

  // Scene surfacePatches requires fidelity.lesson-annotations
  const scenePatch = base.replace(
    'controls: { mode: look }',
    'surfacePatches:\n  - id: p1\n    target: layer.cortex\n    centerMni: [0, -80, 10]\n    radiusMm: 12\ncontrols: { mode: look }',
  );
  const scenePatchMissing = validateLessonImport(scenePatch, catalogWithAnnotations);
  assert.equal(scenePatchMissing.ok, false);
  assert.match(scenePatchMissing.diagnostics[0].message, /fidelity\.lesson-annotations/);
  assert.equal(
    validateLessonImport(
      scenePatch.replace(
        'fidelity: [fidelity.julich-regions, fidelity.association-tracts]',
        'fidelity: [fidelity.julich-regions, fidelity.association-tracts, fidelity.lesson-annotations]',
      ),
      catalogWithAnnotations,
    ).ok,
    true,
  );

  // Scene streamlineHighlights requires fidelity.lesson-annotations
  const sceneHighlight = base.replace(
    'controls: { mode: look }',
    'streamlineHighlights:\n  - id: h1\n    target: tract.ilf\n    centerMni: [40, -52, -16]\n    radiusMm: 15\ncontrols: { mode: look }',
  );
  const sceneHlMissing = validateLessonImport(sceneHighlight, catalogWithAnnotations);
  assert.equal(sceneHlMissing.ok, false);
  assert.match(sceneHlMissing.diagnostics[0].message, /fidelity\.lesson-annotations/);
  assert.equal(
    validateLessonImport(
      sceneHighlight.replace(
        'fidelity: [fidelity.julich-regions, fidelity.association-tracts]',
        'fidelity: [fidelity.julich-regions, fidelity.association-tracts, fidelity.lesson-annotations]',
      ),
      catalogWithAnnotations,
    ).ok,
    true,
  );

  // Cue step surfacePatches and streamlineHighlights require fidelity.lesson-annotations
  const stepOverlay = `${base}
\`\`\`atlas-cue
id: cue-step-overlay
label: Step overlay
steps:
  - id: step-one
    label: First
  - id: step-two
    label: Second
    streamlineHighlights:
      - id: h-step
        target: pathway.optic-radiation
        centerMni: [20, -60, 0]
        radiusMm: 12
\`\`\`
`;
  const stepMissing = validateLessonImport(stepOverlay, catalogWithAnnotations);
  assert.equal(stepMissing.ok, false);
  assert.match(stepMissing.diagnostics[0].message, /fidelity\.lesson-annotations/);
  assert.equal(
    validateLessonImport(
      stepOverlay.replace(
        '    streamlineHighlights:',
        '    fidelity: [fidelity.lesson-annotations]\n    streamlineHighlights:',
      ),
      catalogWithAnnotations,
    ).ok,
    true,
  );
});
