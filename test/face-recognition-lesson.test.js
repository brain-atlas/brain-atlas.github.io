import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { checkLessons } from '../scripts/check-lessons.mjs';
import { createFibreEndpointIndex, filterFibreEndpoints } from '../src/fibre-endpoint-filter.js';
import { createLessonCatalog } from '../src/lesson/index.js';
import { createCameraTransition, sampleCameraTransition } from '../src/ui/camera-transition.js';
import { validateLessonImport } from '../src/ui/lesson-import.js';
import { markdownToViewModel } from '../src/ui/markdown-view-model.js';

const rootFile = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');
const json = async (path) => JSON.parse(await rootFile(path));

async function loadFaceLesson() {
  const [source, entities, fidelity, fibreFilterPresets, julichRegions] = await Promise.all([
    rootFile('src/lessons/face-recognition.md'),
    json('public/data/entities.json'),
    json('public/data/fidelity.json'),
    json('public/data/fibre_filter_presets.json'),
    json('public/data/julich_regions.json'),
  ]);
  const catalog = createLessonCatalog(entities, fidelity, fibreFilterPresets, julichRegions);
  return { source, catalog, julichRegions, result: validateLessonImport(source, catalog) };
}

test('face-recognition lesson validates with complete glossary coverage across prose', async () => {
  const { catalog, result } = await loadFaceLesson();
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));

  const { lesson, presentation, summary } = result.value;
  assert.equal(lesson.schemaVersion, 2);
  assert.equal(lesson.status, null);
  assert.equal(summary.statusLabel, null);
  assert.equal(lesson.entrySceneId, 'orientation');
  assert.equal(lesson.objectives.length, 5);
  assert.equal(presentation.scenes.length, 9);
  assert.equal(summary.imageCount, 6);
  assert.deepEqual(summary.externalHosts, []);
  assert.equal(lesson.glossary.length, 31);
  assert.equal(lesson.glossary.some(({ id }) => id === 'evoked-potential'), true);
  assert.equal(lesson.glossary.some(({ id }) => id === 'n170'), true);
  assert.equal(lesson.glossary.some(({ id }) => id === 'm170'), true);
  assert.equal(lesson.glossary.some(({ id }) => id === 'n250'), true);

  const seen = new Set();
  const sections = [
    ['introduction', lesson.introductionMarkdown],
    ...presentation.scenes.map((scene) => [scene.id, scene.proseMarkdown]),
  ];
  for (const [label, markdown] of sections) {
    const viewModel = markdownToViewModel(markdown, {
      glossary: lesson.glossary,
      seen,
      definitions: lesson.markdownDefinitions,
      objectives: lesson.objectives,
    });
    assert.equal(viewModel.type, 'root', `expected root view model for ${label}`);
  }
  assert.deepEqual(
    [...seen].sort(),
    lesson.glossary.map(({ id }) => id).sort(),
  );
  assert.equal(Object.isFrozen(result.value), true);
  assert.ok(catalog.entityIds.length >= 170);
  assert.ok(Object.keys(lesson.entityNotes).length >= 25);
});

test('lesson library check registers retina-to-v1 and face-recognition in order', () => {
  const { library } = checkLessons();
  assert.deepEqual(
    library.map(({ id }) => id),
    ['retina-to-v1', 'face-recognition'],
  );
});

test('audited region.julich-* bug fixes stay corrected in Scenes 6 and 7', async () => {
  const { source, julichRegions, result } = await loadFaceLesson();
  assert.equal(result.ok, true);
  const byEntityId = new Map(julichRegions.regions.map((region) => [region.entityId, region]));

  const julichRefs = [...new Set([...source.matchAll(/region\.julich-\d+/g)].map((m) => m[0]))];
  assert.ok(julichRefs.length >= 25);
  for (const id of julichRefs) {
    assert.equal(byEntityId.has(id), true, `missing catalog entry for ${id}`);
  }

  const scene6 = result.value.presentation.scenes.find(({ id }) => id === 'emotion-salience-valuation');
  assert.ok(scene6);
  assert.equal(scene6.snapshot.visibility.entities.includes('region.julich-062'), true);
  assert.equal(scene6.snapshot.visibility.entities.includes('region.julich-141'), true);
  assert.equal(scene6.snapshot.visibility.entities.includes('region.julich-067'), false);
  const s6InsulaLabel = scene6.snapshot.annotations.labels.find(({ text }) => /insula|id7/i.test(text ?? ''));
  assert.equal(s6InsulaLabel?.target, 'region.julich-062:R');
  const s6CmLabel = scene6.snapshot.annotations.labels.find(({ target }) => target?.startsWith('region.julich-101'));
  assert.equal(s6CmLabel, undefined);

  const s6Storyboard = scene6.cues.find(({ id }) => id === 'affect-pathway-storyboard');
  assert.ok(s6Storyboard);
  const s6InsulaStep = s6Storyboard.steps.find(({ id }) => id === 'anterior-insula-disgust');
  assert.ok(s6InsulaStep);
  assert.equal(s6InsulaStep.snapshot.selection.emphasized.includes('region.julich-062:R'), true);
  assert.equal(s6InsulaStep.snapshot.selection.emphasized.includes('region.julich-101:R'), false);

  const scene7 = result.value.presentation.scenes.find(({ id }) => id === 'biographical-semantic-episodic');
  assert.ok(scene7);
  assert.equal(scene7.snapshot.visibility.entities.includes('region.julich-067'), true);
  assert.equal(scene7.snapshot.visibility.entities.includes('region.julich-026'), true);
  assert.equal(scene7.snapshot.visibility.entities.includes('region.julich-141'), false);

  const conceptCue = scene7.cues.find(({ id }) => id === 'atl-concept-neurons');
  assert.ok(conceptCue);
  assert.equal(conceptCue.snapshot.selection.emphasized.includes('region.julich-026:L'), true);
  assert.equal(conceptCue.snapshot.selection.emphasized.includes('region.julich-067:L'), true);
  assert.equal(conceptCue.snapshot.selection.emphasized.includes('region.julich-023:L'), false);
  assert.equal(conceptCue.snapshot.selection.emphasized.includes('region.julich-141:L'), false);
  const dgLabel = conceptCue.snapshot.annotations.labels.find(({ text }) => /dentate/i.test(text ?? ''));
  assert.equal(dgLabel?.target, 'region.julich-026:L');
});

test('Scene 2, Scene 3, and Scene 4 real endpoint filters match audited streamline counts with highlight display', async () => {
  const [{ catalog, result }, endpointArtifact] = await Promise.all([
    loadFaceLesson(),
    json('public/data/fibre_endpoints.json'),
  ]);
  const endpointIndex = createFibreEndpointIndex(endpointArtifact, catalog);
  const scene2 = result.value.presentation.scenes[1];
  assert.equal(scene2.id, 'early-extrastriate-ofa');
  const localCue = scene2.cues.find(({ id }) => id === 'v1-v2-to-ofa');
  assert.ok(localCue);
  assert.equal(localCue.snapshot.fibreFilter.display, 'highlight');
  const localFiltered = filterFibreEndpoints(
    endpointIndex,
    localCue.snapshot.fibreFilter,
    localCue.snapshot.hemispheres.global,
  );
  assert.equal(localFiltered.summary.selected.swm, 62);
  assert.equal(localFiltered.summary.selected.association, 7);

  const vofCue = scene2.cues.find(({ id }) => id === 'vof-target-hand-off');
  assert.ok(vofCue);
  assert.equal(vofCue.snapshot.fibreFilter.display, 'highlight');
  const filtered = filterFibreEndpoints(
    endpointIndex,
    vofCue.snapshot.fibreFilter,
    vofCue.snapshot.hemispheres.global,
  );
  assert.deepEqual(filtered.summary.selected, {
    association: 309,
    swm: 590,
    total: 899,
    L: 0,
    R: 899,
  });
  assert.deepEqual(filtered.summary.selectedQuality, {
    known: 670,
    unknown: 6,
    ambiguous: 223,
  });

  const rightVof = filtered.association.find(({ id }) => id === 'vof');
  assert.ok(rightVof);
  assert.equal(rightVof.R.reduce((sum, flag) => sum + flag, 0), 153);

  const scene3 = result.value.presentation.scenes[2];
  assert.equal(scene3.id, 'fusiform-ffa');
  assert.equal(scene3.snapshot.fibreFilter.display, 'highlight');
  const s3Handoff = filterFibreEndpoints(
    endpointIndex,
    scene3.snapshot.fibreFilter,
    scene3.snapshot.hemispheres.global,
  );
  assert.deepEqual(s3Handoff.summary.selected, {
    association: 0,
    swm: 50,
    total: 50,
    L: 20,
    R: 30,
  });

  const scene4 = result.value.presentation.scenes[3];
  assert.equal(scene4.id, 'sts-dynamic-route');
  assert.equal(scene4.snapshot.fibreFilter.display, 'highlight');
  const s4Filtered = filterFibreEndpoints(
    endpointIndex,
    scene4.snapshot.fibreFilter,
    scene4.snapshot.hemispheres.global,
  );
  assert.equal(s4Filtered.summary.selected.swm, 67);
  assert.equal(s4Filtered.summary.selected.association, 88);

  const pstsCue = scene4.cues.find(({ id }) => id === 'psts-to-tpj');
  assert.ok(pstsCue);
  assert.equal(pstsCue.snapshot.fibreFilter.display, 'highlight');
  const pstsFiltered = filterFibreEndpoints(
    endpointIndex,
    pstsCue.snapshot.fibreFilter,
    pstsCue.snapshot.hemispheres.global,
  );
  assert.equal(pstsFiltered.summary.selected.swm, 115);

  // Decode selected unordered endpoint pairs for vof-target-hand-off against fibre_endpoints.json.
  const decodeEndpointLabel = (tuple) => {
    const status = endpointArtifact.statuses[tuple[0]];
    return status.class === 'known' ? endpointArtifact.entities[tuple[1]] : `endpoint.${status.class}`;
  };
  const vofPairCounts = new Map();
  const vofKnownCounts = new Map();
  const rawVofR = endpointArtifact.association.find(({ id }) => id === 'vof').R;
  for (let i = 0; i < rightVof.R.length; i++) {
    if (!rightVof.R[i]) continue;
    const [a, b] = rawVofR[i].map(decodeEndpointLabel);
    const pairKey = [a, b].sort().join('--');
    vofPairCounts.set(pairKey, (vofPairCounts.get(pairKey) ?? 0) + 1);
    for (const end of [a, b]) {
      if (!end.startsWith('endpoint.')) vofKnownCounts.set(end, (vofKnownCounts.get(end) ?? 0) + 1);
    }
  }
  assert.equal(vofPairCounts.get('region.v3a--region.v4v'), 43);
  assert.equal(vofPairCounts.get('region.lop--region.v3a'), 25);
  assert.equal(vofKnownCounts.get('region.fg2') ?? 0, 0);
  assert.equal(vofKnownCounts.get('region.mt') ?? 0, 0);

  const swmKnownCounts = new Map();
  for (let i = 0; i < filtered.swm.length; i++) {
    if (!filtered.swm[i]) continue;
    for (const end of endpointArtifact.swm.endpoints[i].map(decodeEndpointLabel)) {
      if (!end.startsWith('endpoint.')) swmKnownCounts.set(end, (swmKnownCounts.get(end) ?? 0) + 1);
    }
  }
  assert.equal(swmKnownCounts.get('region.fg2') ?? 0, 0);
  assert.equal(swmKnownCounts.get('region.mt') ?? 0, 0);

  // Caption & prose honesty: one-end qualification, nearby MT/FG2 landmarks, and ECoG trade-offs.
  assert.match(vofCue.caption, /at least one endpoint/i);
  assert.match(vofCue.caption, /nearby FG2 and MT\/V5 landmarks/i);
  assert.match(scene2.proseMarkdown, /at least one endpoint/i);
  assert.match(scene2.proseMarkdown, /nearby processing landmarks/i);
  assert.doesNotMatch(vofCue.caption, /\blink\b.*\b(FG2|MT)\b/i);
  assert.doesNotMatch(scene3.caption, /\bbridging\b.*\bFG2\/FG4\b/i);
  assert.doesNotMatch(scene4.caption, /\bbridged\b.*\b(MT|pSTS|STS1|TPJ)\b/i);
  assert.doesNotMatch(result.value.lesson.entityNotes['tract.vof'], /\blinking\b.*\bMT\/V5\b/i);
  assert.doesNotMatch(scene4.proseMarkdown, /through the \*\*`VOF`\*\* between ventral `V4v`\/`LOC-p` and dorsal `V3A`\/`MT\/V5`/i);
  assert.match(scene2.proseMarkdown, /iEEG\/ECoG achieves both locally only through neurosurgical electrodes/i);
  assert.doesNotMatch(scene2.proseMarkdown, /no single recording method can capture both/i);
});

test('adjacent face-recognition scene cameras do not cross the OrbitControls vertical-pole seam', async () => {
  const { result } = await loadFaceLesson();
  const scenes = result.value.lesson.scenes;
  for (let index = 1; index < scenes.length; index++) {
    const from = scenes[index - 1].snapshot.camera;
    const to = scenes[index].snapshot.camera;
    const transition = createCameraTransition({ from, to, startTime: 0, durationMs: 900 });
    let priorAzimuth = Math.atan2(from.position[0], from.position[2]);
    for (let time = 9; time <= 900; time += 9) {
      const { position } = sampleCameraTransition(transition, time);
      const azimuth = Math.atan2(position[0], position[2]);
      const delta = Math.atan2(Math.sin(azimuth - priorAzimuth), Math.cos(azimuth - priorAzimuth));
      assert.ok(
        Math.abs(delta) < Math.PI / 2,
        `scene ${scenes[index - 1].id}→${scenes[index].id} flips at ${time} ms`,
      );
      priorAzimuth = azimuth;
    }
  }
});

test('face-recognition lesson maintains prose hygiene without URLs, internal IDs, counts, or UI narration', async () => {
  const { source, result } = await loadFaceLesson();
  assert.doesNotMatch(source, /brain-atlas-[a-z0-9.]+/i);
  assert.doesNotMatch(source, /https?:\/\//i);
  assert.doesNotMatch(source, /REVIEWER NOTE|TODO|FIXME|\bTBD\b/);
  assert.doesNotMatch(source, /Previous and Next|Skip moves|camera transition|viewer controls|\bin this view\b/i);

  const { lesson, presentation } = result.value;
  const studentCopy = [
    lesson.introductionMarkdown,
    ...Object.values(lesson.entityNotes ?? {}),
    ...[presentation.entryScene, ...presentation.scenes].flatMap((scene) => [
      scene.proseMarkdown ?? '',
      scene.caption ?? '',
      ...(scene.blocks ?? []).flatMap((b) => [
        b.prompt ?? '',
        b.promptMarkdown ?? '',
        b.answer ?? '',
        b.answerMarkdown ?? '',
        b.caption ?? '',
      ]),
      ...(scene.snapshot.annotations.markers ?? []).map((m) => m.note ?? ''),
      ...(scene.cues ?? []).flatMap((cue) => [
        cue.caption ?? '',
        ...(cue.steps ?? []).map((step) => step.caption ?? ''),
      ]),
    ]),
  ];
  for (const text of studentCopy) {
    assert.doesNotMatch(text, /\bfidelity\.[a-z0-9-]+/i);
    assert.doesNotMatch(text, /\b(touches-any|connects-within|connects-between)\b/i);
    assert.doesNotMatch(text, /\b\d+\s+(right\s+)?(short-range\s+)?(contours|streamlines)\b/i);
    assert.doesNotMatch(text, /unparcellated|jülich|julich\s+v?3/i);
    assert.doesNotMatch(text, /local occipital contours carry signals/i);
    assert.doesNotMatch(text, /parts such as eye spacing/i);
  }
  assert.match(source, /Quiroga et al\. 2005, 2009/);
  assert.equal(
    lesson.scenes.every(({ title }) => typeof title === 'string' && title.length > 0),
    true,
  );
});

test('face-recognition lesson showcases M1-M5 schema v2 primitives honestly across scenes and cues', async () => {
  const { result } = await loadFaceLesson();
  assert.equal(result.ok, true);
  const { lesson, presentation } = result.value;
  assert.equal(lesson.introductionBlocks.some(({ type }) => type === 'callout'), true);

  const allCues = presentation.scenes.flatMap((s) => s.cues);
  assert.ok(allCues.length >= 11);
  assert.equal(presentation.entryScene.snapshot.controlPolicy.mode, 'look');
  assert.equal(presentation.entryScene.snapshot.turntable.speedDegPerSec > 0, true);
  assert.equal(presentation.scenes.at(-1).snapshot.controlPolicy.mode, 'look');

  // Verify all 5 interactive demos and fidelity.lesson-demos disclosures.
  const allDemos = presentation.scenes.flatMap((scene) =>
    scene.blocks
      .filter(({ type }) => type === 'demo')
      .map((demo) => ({ scene, demo })),
  );
  assert.deepEqual(
    allDemos.map(({ demo }) => demo.kind),
    ['retinotopic-v1-warp', 'gabor-filter', 'methods-explorer', 'image-flip', 'composite-face'],
  );
  const warpDemo = allDemos.find(({ demo }) => demo.kind === 'retinotopic-v1-warp').demo;
  assert.equal(warpDemo.cueLeftHemifield, null);
  assert.equal(warpDemo.cueRightHemifield, null);
  const gaborDemo = allDemos.find(({ demo }) => demo.kind === 'gabor-filter').demo;
  assert.equal(gaborDemo.cueLsf, null);
  assert.equal(gaborDemo.cueHsf, null);
  for (const { scene } of allDemos) {
    assert.equal(scene.fidelityIds.includes('fidelity.lesson-demos'), true, `${scene.id} missing fidelity.lesson-demos`);
  }
  assert.equal(
    presentation.scenes.find(({ id }) => id === 'sts-dynamic-route').fidelityIds.includes('fidelity.lesson-demos'),
    false,
  );
  assert.equal(
    presentation.scenes.find(({ id }) => id === 'ventral-highways-to-extended').fidelityIds.includes('fidelity.lesson-demos'),
    false,
  );

  // M2 bilateral secondary asymmetry & storyboard groups/steps & autoLabelProse.
  const fusiformScene = presentation.scenes.find(({ id }) => id === 'fusiform-ffa');
  assert.equal(fusiformScene.snapshot.turntable.speedDegPerSec, 0);
  assert.equal(fusiformScene.snapshot.annotations.markers.length, 2);
  assert.deepEqual(fusiformScene.selectionTiers.secondary, ['region.fg2:L', 'region.fg4:L']);
  assert.equal(fusiformScene.visualOverlays.surfacePatches.length, 1);
  assert.equal(fusiformScene.visualOverlays.surfacePatches[0].target, 'region.fg4:R');
  assert.deepEqual(fusiformScene.visualOverlays.labelAnchors['region.fg4:R'], [41, -48, -19]);

  const s6 = presentation.scenes.find(({ id }) => id === 'emotion-salience-valuation');
  assert.equal(s6.cues.find(({ id }) => id === 'affect-pathway-storyboard').steps.length, 3);
  assert.equal(s6.cues.find(({ id }) => id === 'capgras-dissociation-spotlight').steps.length, 2);
  assert.equal(s6.autoLabelProse, true);

  const s7 = presentation.scenes.find(({ id }) => id === 'biographical-semantic-episodic');
  assert.equal(s7.autoLabelProse, true);
  assert.ok(s7.proseEntityRefs.length >= 6);

  const s8 = presentation.scenes.find(({ id }) => id === 'person-knowledge-naming-social');
  assert.deepEqual(s8.snapshot.hemispheres.global, { L: true, R: true });
  assert.ok(s8.selectionTiers.secondary.length >= 2);
  assert.ok(s8.cues.find(({ id }) => id === 'left-lexical-naming').selectionTiers.secondary.length >= 2);

  // M4 streamline highlight on right ILF disconnection cue.
  const s9 = presentation.scenes.find(({ id }) => id === 'synthesis-network');
  const compareCue = s9.cues.find(({ id }) => id === 'compare-clinical-loci');
  assert.equal(compareCue.visualOverlays.streamlineHighlights.length, 1);
  assert.equal(compareCue.visualOverlays.streamlineHighlights[0].target, 'tract.ilf:R');
  assert.equal(compareCue.visualOverlays.streamlineHighlights[0].kind, 'disconnection');

  // Verify cutaway, label lengths, annotations, and cascade disclosures.
  let cascadeCount = 0;
  for (const scene of [presentation.entryScene, ...presentation.scenes]) {
    assert.equal(scene.snapshot.cutaway.position, 0, `${scene.id} should show intact hemisphere-clipped cortex`);
    const hasOverlays = scene.snapshot.annotations.markers.length > 0
      || scene.visualOverlays.surfacePatches.length > 0
      || scene.visualOverlays.streamlineHighlights.length > 0
      || Object.keys(scene.visualOverlays.labelAnchors).length > 0;
    if (hasOverlays) {
      assert.equal(scene.fidelityIds.includes('fidelity.lesson-annotations'), true);
    }
    if (scene.snapshot.annotations.cascade) {
      cascadeCount++;
      assert.equal(scene.snapshot.annotations.cascade.speedNote, null);
      assert.equal(scene.fidelityIds.includes('fidelity.chronometric-cascade'), true);
    }
    for (const label of scene.snapshot.annotations.labels ?? []) {
      assert.ok((label.text?.length ?? 0) <= 28, `label too long in ${scene.id}: ${label.text}`);
    }
    for (const cue of scene.cues ?? []) {
      const mergedFidelity = [...scene.fidelityIds, ...(cue.fidelityIds ?? [])];
      if (cue.snapshot.annotations.cascade) {
        cascadeCount++;
        assert.equal(cue.snapshot.annotations.cascade.speedNote, null);
        assert.equal(mergedFidelity.includes('fidelity.chronometric-cascade'), true);
      }
      for (const label of cue.snapshot.annotations.labels ?? []) {
        assert.ok((label.text?.length ?? 0) <= 28, `label too long in ${scene.id}/${cue.id}: ${label.text}`);
      }
      for (const step of cue.steps ?? []) {
        for (const label of step.snapshot.annotations.labels ?? []) {
          assert.ok((label.text?.length ?? 0) <= 28, `label too long in ${scene.id}/${cue.id}/${step.id}: ${label.text}`);
        }
      }
    }
  }
  assert.ok(cascadeCount >= 7);

  const inlineAssets = [...lesson.scenes, ...(lesson.entryScene ? [lesson.entryScene] : [])]
    .flatMap((s) => s.proseMarkdown.match(/\(asset:[^)]+\)/g) ?? []);
  assert.equal(inlineAssets.length, 3);
});
