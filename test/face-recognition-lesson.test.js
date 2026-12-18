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
  return { source, catalog, result: validateLessonImport(source, catalog) };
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
  assert.equal(lesson.glossary.length, 14);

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
});

test('lesson library check registers retina-to-v1 and face-recognition in order', () => {
  const { library } = checkLessons();
  assert.deepEqual(
    library.map(({ id }) => id),
    ['retina-to-v1', 'face-recognition'],
  );
});

test('Scene 2, Scene 3, and Scene 4 real endpoint filters match audited streamline counts', async () => {
  const [{ catalog, result }, endpointArtifact] = await Promise.all([
    loadFaceLesson(),
    json('public/data/fibre_endpoints.json'),
  ]);
  const endpointIndex = createFibreEndpointIndex(endpointArtifact, catalog);
  const scene2 = result.value.presentation.scenes[1];
  assert.equal(scene2.id, 'early-extrastriate-ofa');
  const localCue = scene2.cues.find(({ id }) => id === 'v1-v2-to-ofa');
  assert.ok(localCue);
  const localFiltered = filterFibreEndpoints(
    endpointIndex,
    localCue.snapshot.fibreFilter,
    localCue.snapshot.hemispheres.global,
  );
  assert.equal(localFiltered.summary.selected.swm, 62);
  assert.equal(localFiltered.summary.selected.association, 7);

  const vofCue = scene2.cues.find(({ id }) => id === 'vof-target-hand-off');
  assert.ok(vofCue);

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
    known: 626,
    unknown: 50,
    ambiguous: 223,
  });

  const rightVof = filtered.association.find(({ id }) => id === 'vof');
  assert.ok(rightVof);
  assert.equal(rightVof.R.reduce((sum, flag) => sum + flag, 0), 153);

  const scene3 = result.value.presentation.scenes[2];
  assert.equal(scene3.id, 'fusiform-ffa');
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
  const s4Filtered = filterFibreEndpoints(
    endpointIndex,
    scene4.snapshot.fibreFilter,
    scene4.snapshot.hemispheres.global,
  );
  assert.equal(s4Filtered.summary.selected.swm, 67);
  assert.equal(s4Filtered.summary.selected.association, 88);

  const pstsCue = scene4.cues.find(({ id }) => id === 'psts-to-tpj');
  assert.ok(pstsCue);
  const pstsFiltered = filterFibreEndpoints(
    endpointIndex,
    pstsCue.snapshot.fibreFilter,
    pstsCue.snapshot.hemispheres.global,
  );
  assert.equal(pstsFiltered.summary.selected.swm, 115);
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

test('face-recognition lesson maintains prose hygiene without URLs, internal IDs, or UI narration', async () => {
  const { source, result } = await loadFaceLesson();
  assert.doesNotMatch(source, /brain-atlas-[a-z0-9.]+/i);
  assert.doesNotMatch(source, /https?:\/\//i);
  assert.doesNotMatch(source, /REVIEWER NOTE|TODO|FIXME/);
  assert.doesNotMatch(source, /Previous and Next|Skip moves|camera transition|viewer controls|\bin this view\b/i);
  assert.equal(
    result.value.lesson.scenes.every(({ title }) => typeof title === 'string' && title.length > 0),
    true,
  );
});

test('face-recognition lesson uses schema v2 primitives honestly across scenes and cues', async () => {
  const { result } = await loadFaceLesson();
  assert.equal(result.ok, true);
  const { lesson, presentation } = result.value;
  assert.equal(lesson.introductionBlocks.some(({ type }) => type === 'callout'), true);
  const allCues = presentation.scenes.flatMap((s) => s.cues);
  assert.ok(allCues.length >= 10);
  assert.equal(presentation.entryScene.snapshot.controlPolicy.mode, 'look');
  assert.equal(presentation.entryScene.snapshot.turntable.speedDegPerSec > 0, true);
  assert.equal(presentation.scenes.at(-1).snapshot.controlPolicy.mode, 'look');
  const fusiformScene = presentation.scenes.find(({ id }) => id === 'fusiform-ffa');
  assert.equal(fusiformScene.snapshot.turntable.speedDegPerSec, 0);
  assert.equal(fusiformScene.snapshot.annotations.markers.length, 2);
  assert.equal(fusiformScene.fidelityIds.includes('fidelity.lesson-demos'), true);
  const fusiformDemos = fusiformScene.blocks.filter(({ type }) => type === 'demo');
  assert.deepEqual(fusiformDemos.map(({ kind }) => kind), ['image-flip', 'composite-face']);
  assert.equal(fusiformDemos[0].cueInverted, 'inverted-part-fallback');

  let cascadeCount = 0;
  for (const scene of [presentation.entryScene, ...presentation.scenes]) {
    assert.equal(scene.snapshot.cutaway.position, 0, `${scene.id} should show intact hemisphere-clipped cortex`);
    if (scene.snapshot.annotations.markers.length > 0) {
      assert.equal(scene.fidelityIds.includes('fidelity.lesson-annotations'), true);
    }
    if (scene.snapshot.annotations.cascade) {
      cascadeCount++;
      assert.equal(scene.snapshot.annotations.cascade.speedNote, null);
      assert.equal(scene.fidelityIds.includes('fidelity.chronometric-cascade'), true);
    }
    for (const cue of scene.cues ?? []) {
      const mergedFidelity = [...scene.fidelityIds, ...(cue.fidelityIds ?? [])];
      if (cue.snapshot.annotations.cascade) {
        cascadeCount++;
        assert.equal(cue.snapshot.annotations.cascade.speedNote, null);
        assert.equal(mergedFidelity.includes('fidelity.chronometric-cascade'), true);
      }
    }
  }
  assert.ok(cascadeCount >= 6);
  const inlineAssets = [...lesson.scenes, ...lesson.entryScene ? [lesson.entryScene] : []]
    .flatMap((s) => s.proseMarkdown.match(/\(asset:[^)]+\)/g) ?? []);
  assert.equal(inlineAssets.length, 3);
});
