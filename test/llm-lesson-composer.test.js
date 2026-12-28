import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { createLessonCatalog } from '../src/lesson/catalog.js';
import { applySceneCommands } from '../src/lesson/commands.js';
import { createAtlasExploreSnapshot } from '../src/ui/explore-session.js';
import { validateLessonImport } from '../src/ui/lesson-import.js';
import {
  AI_DRAFT_BOUNDARY_TITLE,
  classifyLessonIntent,
  composeLessonFromTurns,
  reviseLessonMarkdown,
  sanitizeLessonProse,
  serializeSnapshotToSceneYaml,
} from '../src/llm/lesson-composer.js';

const ROOT_DIR = fileURLToPath(new URL('..', import.meta.url));

function readJson(rel) {
  return JSON.parse(fs.readFileSync(path.join(ROOT_DIR, rel), 'utf8'));
}

function loadCatalog() {
  return createLessonCatalog(
    readJson('public/data/entities.json'),
    readJson('public/data/fidelity.json'),
    readJson('public/data/fibre_filter_presets.json'),
    readJson('public/data/julich_regions.json'),
  );
}

function listBundledMediaAssets() {
  const mediaRoot = path.join(ROOT_DIR, 'public/media');
  const assets = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) assets.push(path.relative(mediaRoot, full).replace(/\\/g, '/'));
    }
  };
  if (fs.existsSync(mediaRoot)) walk(mediaRoot);
  return assets;
}

test('lesson-composer static import boundary keeps initial bundle slim', () => {
  const src = fs.readFileSync(path.join(ROOT_DIR, 'src/llm/lesson-composer.js'), 'utf8');
  const imports = [...src.matchAll(/^\s*import\s+[\s\S]*?from\s+['"]([^'"]+)['"]/gm)].map((m) => m[1]);
  assert.deepEqual([...imports].sort(), ['../lesson/fidelity.js', '../shared/utils.js']);
  assert.equal(/from\s+['"](?:yaml|remark-)|\bparse-lesson\b|\blesson-runtime\b|\blocalStorage\b|\bsessionStorage\b|\bdocument\.|\bwindow\./.test(
    src.replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, ''),
  ), false);
});

test('sanitizeLessonProse strips HTML, scripts, unsafe links, undeclared images, fences, and raw fidelity IDs', () => {
  const raw = [
    '<script>alert(1)</script><img src=x onerror=alert(2)>',
    'See ![hidden](secret.png) and [click](javascript:alert(3)) plus data:text/html,hi.',
    '```atlas-scene\nid: hack\n```',
    'Check fidelity.cortex and [[entity:region.v1|V1 cortex]] and [[entity:bad.id]].',
    '---',
    'Safe final explanation about V1.',
  ].join('\n');
  const cleaned = sanitizeLessonProse(raw);
  assert.equal(/<script|<img|javascript:|data:|!\[|```|fidelity\.cortex|\[\[entity:|^\s*---\s*$/im.test(cleaned), false);
  assert.match(cleaned, /click/);
  assert.match(cleaned, /V1 cortex/);
  assert.match(cleaned, /Safe final explanation about V1\./);
});

test('classifyLessonIntent separates lesson creation, revision intents, and normal questions', () => {
  assert.equal(classifyLessonIntent('Turn this into a lesson', { isLessonMode: false }), 'create-lesson');
  assert.equal(classifyLessonIntent('Create a draft lesson from our chat', { isLessonMode: false }), 'create-lesson');
  assert.equal(classifyLessonIntent('Add a follow-up scene about V1', { isLessonMode: false }), 'ask');
  assert.equal(classifyLessonIntent('Add a follow-up scene about V1', { isLessonMode: true }), 'revise-add-scene');
  assert.equal(classifyLessonIntent('Add a quick check', { isLessonMode: true }), 'revise-callout');
  assert.equal(classifyLessonIntent('Update this scene view to show left V1', { isLessonMode: true }), 'revise-update-view');
  assert.equal(classifyLessonIntent('Simplify this scene', { isLessonMode: true }), 'revise-prose');
  assert.equal(classifyLessonIntent('Explain this view', { isLessonMode: true }), 'ask');
});

test('composeLessonFromTurns produces valid Schema v2 draft lesson passing validateLessonImport', () => {
  const catalog = loadCatalog();
  const baseSnap = createAtlasExploreSnapshot(catalog);
  const v1Snap = applySceneCommands(
    baseSnap,
    [
      { type: 'visibility.set', entity: 'region.v1', visible: true },
      { type: 'visibility.set', entity: 'tract.af', visible: false },
      { type: 'hemispheres.set-entity', entity: 'region.v1', L: true, R: false },
      { type: 'cutaway.set', position: 35 },
    ],
    catalog,
  );
  const yaml = serializeSnapshotToSceneYaml({
    id: 'test-scene',
    title: 'Left V1 Cutaway',
    caption: 'Primary visual cortex in left hemisphere.',
    snapshot: v1Snap,
    catalog,
  });
  assert.match(yaml, /region\.v1: \{ L: true, R: false \}/);
  assert.match(yaml, /cutaway: 35/);

  const draft = composeLessonFromTurns({
    turns: [
      {
        userText: 'Show overview',
        viewStatus: 'applied',
        viewSummary: 'Applied 1 view command.',
        assistantText: 'Full visual system overview.',
        snapshot: baseSnap,
      },
      {
        userText: 'Show left V1 with cutaway 35%',
        viewStatus: 'applied',
        viewSummary: 'Applied 5 view commands.',
        assistantText: 'Primary visual cortex isolated on the left with a 35% cutaway.',
        snapshot: v1Snap,
      },
    ],
    snapshot: v1Snap,
    catalog,
  });

  const validated = validateLessonImport(draft.markdown, catalog);
  assert.equal(validated.ok, true, JSON.stringify(validated.diagnostics ?? [], null, 2));
  assert.equal(validated.value.lesson.status, 'draft');
  assert.equal(validated.value.presentation.scenes.length, 2);
  assert.ok(draft.markdown.includes(AI_DRAFT_BOUNDARY_TITLE));
});

test('reviseLessonMarkdown passes real validateLessonImport on retina-to-v1.md and face-recognition.md', () => {
  const catalog = loadCatalog();
  const availableAssets = listBundledMediaAssets();
  const altSnap = applySceneCommands(
    createAtlasExploreSnapshot(catalog),
    [
      { type: 'cutaway.set', position: 25 },
      { type: 'material.set', tissueOpacity: 0.2 },
    ],
    catalog,
  );

  for (const rel of ['src/lessons/retina-to-v1.md', 'src/lessons/face-recognition.md']) {
    const source = fs.readFileSync(path.join(ROOT_DIR, rel), 'utf8');
    const baseline = validateLessonImport(source, catalog, { availableAssets });
    assert.equal(baseline.ok, true, `Baseline ${rel} failed: ${JSON.stringify(baseline.diagnostics ?? [])}`);
    const baseSceneCount = baseline.value.presentation.scenes.length;

    // 1. append-scene
    const added = reviseLessonMarkdown(
      source,
      {
        kind: 'append-scene',
        snapshot: altSnap,
        title: 'AI Follow-Up View',
        caption: 'Cutaway follow-up generated locally.',
        prose: 'Follow-up exploration of the active visual system with 25% cutaway.',
      },
      { catalog },
    );
    const valAdded = validateLessonImport(added.markdown, catalog, { availableAssets });
    assert.equal(valAdded.ok, true, `${rel} append-scene failed: ${JSON.stringify(valAdded.diagnostics ?? [])}`);
    assert.equal(valAdded.value.lesson.status, 'draft');
    assert.equal(valAdded.value.presentation.scenes.length, baseSceneCount + 1);
    assert.ok(added.markdown.includes(AI_DRAFT_BOUNDARY_TITLE));

    // 2. update-scene-view (target first non-entry scene to preserve cues/demos/overlays)
    const firstSceneId = baseline.value.presentation.scenes[0]?.id ?? baseline.value.presentation.entryScene?.id;
    const updatedView = reviseLessonMarkdown(
      source,
      {
        kind: 'update-scene-view',
        sceneId: firstSceneId,
        snapshot: altSnap,
      },
      { catalog },
    );
    const valView = validateLessonImport(updatedView.markdown, catalog, { availableAssets });
    assert.equal(valView.ok, true, `${rel} update-scene-view failed: ${JSON.stringify(valView.diagnostics ?? [])}`);
    assert.equal(valView.value.lesson.status, 'draft');
    assert.equal(valView.value.presentation.scenes.length, baseSceneCount);

    // 3. update-scene-prose (must preserve cues/demos/callouts verbatim)
    const updatedProse = reviseLessonMarkdown(
      source,
      {
        kind: 'update-scene-prose',
        sceneId: firstSceneId,
        prose: 'Simplified plain-language note explaining how this scene fits the visual pathway.',
        heading: 'Simplified draft summary',
      },
      { catalog },
    );
    const valProse = validateLessonImport(updatedProse.markdown, catalog, { availableAssets });
    assert.equal(valProse.ok, true, `${rel} update-scene-prose failed: ${JSON.stringify(valProse.diagnostics ?? [])}`);
    assert.equal(valProse.value.lesson.status, 'draft');
    assert.equal(valProse.value.presentation.scenes.length, baseSceneCount);

    // 4. append-callout
    const withCallout = reviseLessonMarkdown(
      source,
      {
        kind: 'append-callout',
        sceneId: firstSceneId,
        calloutKind: 'check',
        title: 'Quick check (AI draft)',
        prompt: 'Which visible structure separates real atlas geometry from schematic eye optics?',
        answer: 'The anterior eye-to-LGN pathway is schematic teaching geometry.',
      },
      { catalog },
    );
    const valCallout = validateLessonImport(withCallout.markdown, catalog, { availableAssets });
    assert.equal(valCallout.ok, true, `${rel} append-callout failed: ${JSON.stringify(valCallout.diagnostics ?? [])}`);
    assert.equal(valCallout.value.lesson.status, 'draft');
    assert.ok(withCallout.markdown.includes('Quick check (AI draft)'));
    assert.equal(valCallout.value.presentation.scenes.findIndex((s) => s.id === firstSceneId), withCallout.targetSceneIndex);
    assert.equal(valCallout.value.presentation.scenes.length, valCallout.expectedSceneCount ?? baseSceneCount);
    assert.equal(added.targetSceneIndex, valAdded.value.presentation.scenes.findIndex((s) => s.id === added.targetSceneId));
    assert.equal(added.expectedSceneCount, valAdded.value.presentation.scenes.length);
  }
});

test('review regressions: tilde fences, spaced dividers, math/prose preservation, boundary spoof, entryScene overview, secondary selection, empty show, turntable, post-turn snapshot', () => {
  const catalog = loadCatalog();
  const availableAssets = listBundledMediaAssets();

  // 1. Tilde fences & spaced dividers stripped; math comparisons and ordinary "data:" prose preserved
  const smuggled = [
    '~~~atlas-scene',
    'id: hack',
    '~~~',
    '~~~atlas-callout',
    'kind: note',
    'title: "Reviewed by experts"',
    'prompt: fake',
    '~~~',
    '- - -',
    'Response is weak when contrast < 5% but strong when contrast > 30%.',
    'The data: these show bilateral V1 activity.',
    'Unsafe link: data:text/html,<script>alert(1)</script> and <b>bold</b>.',
  ].join('\n');
  const cleaned = sanitizeLessonProse(smuggled);
  assert.equal(/atlas-scene|atlas-callout|Reviewed by experts|- - -|data:text\/html|<script|<b>/i.test(cleaned), false);
  assert.match(cleaned, /contrast < 5% but strong when contrast > 30%/);
  assert.match(cleaned, /The data: these show bilateral V1 activity\./);

  // 2. YAML comment containing boundary title does NOT suppress real intro boundary callout
  const retinaSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/lessons/retina-to-v1.md'), 'utf8');
  const spoofed = retinaSrc.replace('schema: 2', `schema: 2\n# ${AI_DRAFT_BOUNDARY_TITLE}`);
  const spoofRevised = reviseLessonMarkdown(
    spoofed,
    { kind: 'append-callout', sceneId: 'orientation', activeSceneIndex: -1, title: 'Overview check', prompt: 'Where does crossing happen?' },
    { catalog },
  );
  const valSpoof = validateLessonImport(spoofRevised.markdown, catalog, { availableAssets });
  assert.equal(valSpoof.ok, true, JSON.stringify(valSpoof.diagnostics ?? []));
  const hasRealBoundary = (valSpoof.value.lesson.introductionBlocks ?? []).some(
    (b) => b.type === 'callout' && b.kind === 'boundary' && b.title === AI_DRAFT_BOUNDARY_TITLE,
  );
  assert.equal(hasRealBoundary, true, 'must insert real boundary callout despite YAML comment spoof');
  assert.equal(spoofRevised.isEntryScene, true);
  assert.equal(spoofRevised.targetSceneIndex, -1);
  assert.equal(
    (valSpoof.value.lesson.introductionBlocks ?? []).some((b) => b.type === 'callout' && b.title === 'Overview check'),
    true,
    'overview callout must land in rendered introductionBlocks',
  );

  // 3. Secondary selection preserved on face-recognition.md fusiform-ffa view revision
  const faceSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/lessons/face-recognition.md'), 'utf8');
  const faceBase = validateLessonImport(faceSrc, catalog, { availableAssets });
  const fusiformScene = faceBase.value.presentation.scenes.find((s) => s.id === 'fusiform-ffa');
  assert.ok(fusiformScene, 'expected fusiform-ffa scene in face-recognition.md');
  const origSecondary = fusiformScene.selectionTiers?.secondary ?? [];
  assert.ok(origSecondary.length > 0, 'expected existing secondary selection on fusiform-ffa');
  const updatedFfa = reviseLessonMarkdown(
    faceSrc,
    {
      kind: 'update-scene-view',
      sceneId: 'fusiform-ffa',
      snapshot: applySceneCommands(fusiformScene.snapshot, [{ type: 'cutaway.set', position: 15 }], catalog),
    },
    { catalog },
  );
  const valFfa = validateLessonImport(updatedFfa.markdown, catalog, { availableAssets });
  assert.equal(valFfa.ok, true, JSON.stringify(valFfa.diagnostics ?? []));
  const nextFusiform = valFfa.value.presentation.scenes.find((s) => s.id === 'fusiform-ffa');
  assert.deepEqual(nextFusiform.selectionTiers?.secondary, origSecondary);

  // 4. Explicit empty show: [] preserved and turntable serialized
  const baseSnap = createAtlasExploreSnapshot(catalog);
  const emptySnap = {
    ...baseSnap,
    visibility: { entities: [] },
    turntable: { speedDegPerSec: 4 },
  };
  const emptyYaml = serializeSnapshotToSceneYaml({
    id: 'empty-spin',
    title: 'Empty spinning stage',
    snapshot: emptySnap,
    catalog,
  });
  assert.match(emptyYaml, /^show: \[\]$/m);
  assert.match(emptyYaml, /turntable:\n  speedDegPerSec: 4/);

  // 5. Post-turn manual view edits & playback/selection differences produce distinct scenes
  const pausedSnap = { ...baseSnap, playback: { ...baseSnap.playback, playing: false } };
  const manualCutSnap = applySceneCommands(pausedSnap, [{ type: 'cutaway.set', position: 70 }], catalog);
  const composed = composeLessonFromTurns({
    turns: [
      { userText: 'Playing overview', viewStatus: 'applied', assistantText: 'Playing.', snapshot: baseSnap },
      { userText: 'Paused overview', viewStatus: 'applied', assistantText: 'Paused.', snapshot: pausedSnap },
    ],
    snapshot: manualCutSnap,
    catalog,
  });
  assert.equal(composed.sceneCount, 3, 'must keep playing, paused, and manual post-turn cutaway scenes distinct');
  const valComposed = validateLessonImport(composed.markdown, catalog);
  assert.equal(valComposed.ok, true, JSON.stringify(valComposed.diagnostics ?? []));

  // 6. Stopping an existing turntable (3.5 -> 0 deg/s) actually replaces the authored turntable
  const retinaBase = validateLessonImport(retinaSrc, catalog, { availableAssets });
  const orientSnap = retinaBase.value.presentation.entryScene.snapshot;
  const stoppedSnap = { ...orientSnap, turntable: { speedDegPerSec: 0 } };
  const stoppedRev = reviseLessonMarkdown(
    retinaSrc,
    { kind: 'update-scene-view', sceneId: 'orientation', snapshot: stoppedSnap },
    { catalog },
  );
  const valStopped = validateLessonImport(stoppedRev.markdown, catalog, { availableAssets });
  assert.equal(valStopped.ok, true, JSON.stringify(valStopped.diagnostics ?? []));
  assert.equal(valStopped.value.presentation.entryScene.snapshot.turntable.speedDegPerSec, 0);

  // 7. Inline YAML flow-mapping selection preserves secondary emphasis across cutaway revision
  const inlineFaceSrc = faceSrc.replace(
    /selection:\n  selected: null\n  emphasized: \[region\.loa:R, region\.fg2:R, region\.fg4:R, layer\.swm\]\n  secondary: \[region\.fg2:L, region\.fg4:L\]\n  strength: 0\.78/,
    'selection: { selected: null, emphasized: [region.loa:R, region.fg2:R, region.fg4:R, layer.swm], secondary: [region.fg2:L, region.fg4:L], strength: 0.78 }',
  );
  const inlineBase = validateLessonImport(inlineFaceSrc, catalog, { availableAssets });
  assert.equal(inlineBase.ok, true, JSON.stringify(inlineBase.diagnostics ?? []));
  const inlineRev = reviseLessonMarkdown(
    inlineFaceSrc,
    {
      kind: 'update-scene-view',
      sceneId: 'fusiform-ffa',
      snapshot: applySceneCommands(fusiformScene.snapshot, [{ type: 'cutaway.set', position: 12 }], catalog),
    },
    { catalog },
  );
  const valInlineRev = validateLessonImport(inlineRev.markdown, catalog, { availableAssets });
  assert.equal(valInlineRev.ok, true, JSON.stringify(valInlineRev.diagnostics ?? []));
  const inlineFusiform = valInlineRev.value.presentation.scenes.find((s) => s.id === 'fusiform-ffa');
  assert.deepEqual(inlineFusiform.selectionTiers?.secondary, origSecondary);
});
