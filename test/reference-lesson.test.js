import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import test from 'node:test';

import { createFibreEndpointIndex, filterFibreEndpoints } from '../src/fibre-endpoint-filter.js';
import { createLessonCatalog, parseLesson } from '../src/lesson/index.js';
import { ANT_PATHS, EYE_ANATOMY, OPTICAL_FIELD_BARS, OPTICAL_RAYS } from '../src/pathways.js';
import { markdownToViewModel } from '../src/ui/markdown-view-model.js';

const readText = (relativePath) => readFileSync(new URL(`../${relativePath}`, import.meta.url), 'utf8');
const readJson = (relativePath) => JSON.parse(readText(relativePath));

const BANNED_META_PATTERNS = [
  /\bin this lesson\b/i,
  /\byou will learn\b/i,
  /\blet['’]s explore\b/i,
  /\bnext, we['’]ll\b/i,
  /TODO|FIXME|TBD/i,
  /\bhttp:\/\//i,
];

const BANNED_TECHNICAL_PROSE_PATTERNS = [
  /\bfidelity\.[a-z0-9-]+\b/i,
  /\b(?:touches-any|connects-within|connects-between)\b/i,
  /\b\d[\d,]*\s+(?:short-range|association|ILF|IFOF|VOF|SLF|MdLF|streamlines|contours|strands)\b/i,
  /\bunparcellated\b/i,
];

function collectProseBlocks(lesson) {
  const prose = [];
  for (const block of lesson.introductionBlocks) {
    if (block.type === 'markdown') prose.push(block.markdown);
    else if (block.type === 'callout') prose.push(block.promptMarkdown);
  }
  for (const scene of lesson.scenes) {
    for (const block of scene.blocks) {
      if (block.type === 'markdown') prose.push(block.markdown);
      else if (block.type === 'callout') prose.push(block.promptMarkdown);
    }
  }
  return prose;
}

function collectStudentFacingText(lesson) {
  const texts = [...collectProseBlocks(lesson)];
  for (const block of lesson.introductionBlocks) {
    if (block.type === 'callout' && block.answerMarkdown) texts.push(block.answerMarkdown);
  }
  for (const scene of lesson.scenes) {
    if (scene.caption) texts.push(scene.caption);
    for (const label of scene.snapshot.annotations.labels) texts.push(label.text);
    for (const note of Object.values(scene.entityNotes ?? {})) texts.push(note);
    for (const block of scene.blocks) {
      if (block.type === 'callout' && block.answerMarkdown) texts.push(block.answerMarkdown);
      if (block.type === 'cue') {
        if (block.caption) texts.push(block.caption);
        for (const label of block.snapshot.annotations.labels) texts.push(label.text);
      }
      if (block.type === 'demo') {
        if (block.caption) texts.push(block.caption);
        if (block.promptMarkdown) texts.push(block.promptMarkdown);
      }
    }
  }
  for (const note of Object.values(lesson.entityNotes ?? {})) texts.push(note);
  return texts;
}

function collectGlossaryTermsFromViewModel(node) {
  return [
    ...(node.type === 'glossaryTerm' ? [node] : []),
    ...(node.children ?? []).flatMap(collectGlossaryTermsFromViewModel),
  ];
}

function collectImagesFromViewModel(node) {
  return [
    ...(node.type === 'image' ? [node] : []),
    ...(node.children ?? []).flatMap(collectImagesFromViewModel),
  ];
}

function loadCheckedFixture() {
  const catalog = createLessonCatalog(
    readJson('public/data/entities.json'),
    readJson('public/data/fidelity.json'),
    readJson('public/data/fibre_filter_presets.json'),
    readJson('public/data/julich_regions.json'),
  );
  const parsed = parseLesson(readText('src/lessons/retina-to-v1.md'), catalog);
  assert.equal(parsed.ok, true, JSON.stringify(parsed.diagnostics));
  return { catalog, lesson: parsed.value };
}

test('retina-to-v1 lesson validates at Schema v2 with 5 objectives, 10 scenes, 18 global glossary terms, and 4 SVG plates', () => {
  const { lesson } = loadCheckedFixture();

  assert.equal(lesson.id, 'retina-to-v1');
  assert.equal(lesson.schemaVersion, 2);
  assert.equal(lesson.entrySceneId, 'orientation');
  assert.deepEqual(lesson.objectives.map(({ id }) => id), ['A', 'B', 'C', 'D', 'E']);

  const expectedScenes = [
    'orientation',
    'eye-and-retina',
    'nasal-crossing',
    'lgn-relay',
    'optic-radiation',
    'v1-arrival',
    'extrastriate-branching',
    'ventral-stream',
    'dorsal-stream',
    'conclusion',
  ];
  assert.deepEqual(lesson.scenes.map(({ id }) => id), expectedScenes);
  assert.equal(lesson.scenes[0].id, lesson.entrySceneId);
  assert.equal(lesson.scenes[0].snapshot.controlPolicy.mode, 'look');
  assert.deepEqual(lesson.scenes[0].snapshot.annotations.labels, []);
  assert.ok(lesson.scenes[0].snapshot.turntable.speedDegPerSec > 0);
  assert.equal(lesson.scenes[0].snapshot.visibility.entities.includes('layer.swm'), true);
  assert.equal(lesson.scenes.at(-1).snapshot.controlPolicy.mode, 'look');
  assert.notDeepEqual(
    lesson.scenes[0].snapshot.camera.position,
    lesson.scenes.at(-1).snapshot.camera.position,
    'conclusion closing hero should not repeat orientation camera verbatim',
  );
  for (const sceneId of ['eye-and-retina', 'nasal-crossing', 'v1-arrival', 'conclusion']) {
    assert.equal(
      lesson.scenes.find(({ id }) => id === sceneId).fidelityIds.includes('fidelity.lesson-demos'),
      true,
      `${sceneId} must declare fidelity.lesson-demos`,
    );
  }
  for (const scene of lesson.scenes) {
    if (scene.snapshot.annotations.cascade) {
      assert.equal(scene.snapshot.annotations.cascade.speedNote, null, `${scene.id} cascade uses computed slowdown`);
    }
  }

  for (const scene of lesson.scenes) {
    assert.equal(scene.snapshot.cutaway.position, 0, `${scene.id} keeps zero cutaway`);
    if (scene.id !== lesson.entrySceneId) {
      assert.ok(scene.snapshot.annotations.labels.length >= 2, `${scene.id} needs orientation labels`);
      for (const label of scene.snapshot.annotations.labels) {
        assert.ok(label.text.length <= 28, `label "${label.text}" exceeds 28 chars`);
      }
    }
  }

  // Glossary completeness across rendered prose (18 built-in global terms, zero duplicates).
  assert.equal(lesson.glossary.length, 18);
  const seen = new Set();
  const matched = [];
  const usedAssetUrls = new Set();
  for (const md of collectProseBlocks(lesson)) {
    const vm = markdownToViewModel(md, {
      glossary: lesson.glossary,
      seen,
      objectives: lesson.objectives,
    });
    matched.push(...collectGlossaryTermsFromViewModel(vm));
    for (const img of collectImagesFromViewModel(vm)) {
      usedAssetUrls.add(img.url);
    }
    for (const pattern of BANNED_META_PATTERNS) {
      assert.doesNotMatch(md, pattern, `prose violated hygiene pattern ${pattern}`);
    }
  }
  assert.equal(matched.length, 18);
  assert.deepEqual([...seen].sort(), lesson.glossary.map(({ id }) => id).sort());

  // M1 neuroscience prose hygiene across prose, captions, labels, answers, entityNotes, and demos.
  for (const text of collectStudentFacingText(lesson)) {
    for (const pattern of BANNED_META_PATTERNS) {
      assert.doesNotMatch(text, pattern, `student text violated meta pattern ${pattern}: ${text}`);
    }
    for (const pattern of BANNED_TECHNICAL_PROSE_PATTERNS) {
      assert.doesNotMatch(text, pattern, `student text violated hygiene pattern ${pattern}: ${text}`);
    }
  }

  // 4 offline packaged SVG visuals under public/media/lessons/retina-to-v1/
  assert.deepEqual(lesson.visuals.map(({ id }) => id), [
    'eye-optics-layers',
    'receptor-lgn-channels',
    'v1-retinotopy-plate',
    'early-vision-circuit',
  ]);
  for (const visual of lesson.visuals) {
    assert.equal(
      usedAssetUrls.has(`asset:${visual.asset}`),
      true,
      `inline image asset:${visual.asset} missing from lesson prose`,
    );
  }
  for (const visual of lesson.visuals) {
    const fileUrl = new URL(`../public/media/${visual.asset}`, import.meta.url);
    assert.equal(existsSync(fileUrl), true, `missing asset ${visual.asset}`);
    const size = statSync(fileUrl).size;
    assert.ok(size > 100 && size <= 200 * 1024, `${visual.asset} size ${size} out of bounds`);
    const svgText = readFileSync(fileUrl, 'utf8');
    const strippedSvg = svgText.replace(/xmlns="http:\/\/www\.w3\.org\/2000\/svg"/g, '');
    assert.match(svgText, /<svg[\s>]/);
    assert.doesNotMatch(svgText, /<script[\s>]/i);
    assert.doesNotMatch(strippedSvg, /https?:\/\//i);
  }
});

test('retina-to-v1 includes 15 cues, M2-M4 overlays & storyboards, chronometric cascades, and all 5 interactive demos', () => {
  const { lesson } = loadCheckedFixture();
  const cues = lesson.scenes.flatMap((scene) => scene.blocks.filter(({ type }) => type === 'cue'));
  assert.equal(cues.length, 15);

  const byId = Object.fromEntries(cues.map((cue) => [cue.id, cue]));
  assert.deepEqual(byId['retinal-optics-inversion'].snapshot.selection.subparts, ['anterior.left-hemifield', 'anterior.optics']);
  assert.deepEqual(byId['fovea-to-optic-disc'].snapshot.selection.subparts, ['anterior.retina']);
  assert.equal(byId['left-hemifield-sort'].group, 'hemifield-sort');
  assert.equal(byId['right-hemifield-sort'].group, 'hemifield-sort');
  assert.equal(byId['lgn-to-v1-timing'].snapshot.annotations.cascade.stages.length, 2);
  assert.equal(byId['lgn-to-v1-timing'].cascadeUi.trigger, 'click');
  assert.equal(byId['extrastriate-long-bridges'].snapshot.fibreFilter.combine, 'or');
  assert.equal(byId['extrastriate-long-bridges'].snapshot.fibreFilter.rules.length, 4);
  assert.equal(byId['extrastriate-long-bridges'].snapshot.fibreFilter.display, 'highlight');
  assert.deepEqual(byId['meyers-loop-focus'].snapshot.annotations.markers.map((m) => m.id), ['meyers-loop-locus']);
  assert.equal(byId['meyers-loop-focus'].group, 'radiation-anatomy');
  assert.equal(byId['meyers-loop-focus'].steps.length, 3);
  assert.equal(byId['meyers-loop-focus'].steps[1].visualOverlays.streamlineHighlights[0].kind, 'highlight');
  assert.equal(byId['meyers-loop-focus'].steps[2].visualOverlays.streamlineHighlights[0].kind, 'highlight');
  assert.deepEqual(byId['v1-local-outputs'].snapshot.annotations.markers.map((m) => m.id), ['calcarine-sulcus-l']);
  assert.deepEqual(byId['v1-local-outputs'].visualOverlays.surfacePatches, []);
  assert.equal(byId['lesion-optic-nerve'].snapshot.annotations.markers[0].kind, 'lesion');
  assert.equal(byId['lesion-optic-chiasm'].snapshot.annotations.markers[0].kind, 'lesion');
  assert.equal(byId['lesion-right-tract'].snapshot.annotations.markers[0].kind, 'lesion');
  assert.equal(byId['lesion-meyers-loop'].snapshot.annotations.markers[0].kind, 'lesion');
  assert.equal(byId['lesion-meyers-loop'].group, 'lesion-pathway');
  assert.equal(byId['lesion-meyers-loop'].visualOverlays.streamlineHighlights[0].kind, 'disconnection');
  assert.equal(byId['lesion-meyers-loop'].visualOverlays.streamlineHighlights[0].target, 'pathway.optic-radiation');

  // M4 surfacePatches, anchorMni, and fidelity.lesson-annotations disclosures.
  const v1Scene = lesson.scenes.find(({ id }) => id === 'v1-arrival');
  assert.equal(v1Scene.fidelityIds.includes('fidelity.lesson-annotations'), true);
  assert.equal(v1Scene.visualOverlays.surfacePatches.length, 2);
  assert.deepEqual(
    v1Scene.visualOverlays.surfacePatches.map((p) => p.id),
    ['v1-upper-bank-l', 'v1-lower-bank-l'],
  );
  assert.ok(v1Scene.visualOverlays.surfacePatches.every((p) => p.target === 'region.v1:L' && Array.isArray(p.normalAxis)));
  assert.deepEqual(v1Scene.visualOverlays.labelAnchors['region.v1:L'], [-9.4, -83.8, 1.9]);
  assert.deepEqual(v1Scene.visualOverlays.labelAnchors['calcarine-sulcus-l'], [-7, -80, 4.5]);
  const orScene = lesson.scenes.find(({ id }) => id === 'optic-radiation');
  assert.deepEqual(orScene.visualOverlays.labelAnchors['meyers-loop-locus'], [-35, -26, -6]);
  assert.ok(Object.keys(lesson.entityNotes).length >= 6);

  // All 5 interactive demos across Scenes 1, 2, 5, and 9.
  const allDemos = lesson.scenes.flatMap((scene) => scene.blocks.filter(({ type }) => type === 'demo'));
  assert.deepEqual(
    allDemos.map((d) => d.kind),
    ['receptive-field', 'eye-optics-8ch', 'retinotopic-v1-warp', 'cortical-column', 'visual-field-lesion'],
  );

  const eyeDemos = lesson.scenes.find(({ id }) => id === 'eye-and-retina').blocks.filter(({ type }) => type === 'demo');
  assert.equal(eyeDemos[0].defaultCellType, 'on-center');
  assert.match(eyeDemos[0].caption, /Kuffler 1953/);

  const chiasmDemos = lesson.scenes.find(({ id }) => id === 'nasal-crossing').blocks.filter(({ type }) => type === 'demo');
  assert.equal(chiasmDemos[0].kind, 'eye-optics-8ch');
  assert.equal(chiasmDemos[0].cueLeftHemifield, 'left-hemifield-sort');
  assert.equal(chiasmDemos[0].cueRightHemifield, 'right-hemifield-sort');

  const v1Demos = v1Scene.blocks.filter(({ type }) => type === 'demo');
  assert.deepEqual(v1Demos.map((d) => d.kind), ['retinotopic-v1-warp', 'cortical-column']);

  const lesionDemos = lesson.scenes.find(({ id }) => id === 'conclusion').blocks.filter(({ type }) => type === 'demo');
  assert.equal(lesionDemos[0].kind, 'visual-field-lesion');
  assert.deepEqual(
    lesionDemos[0].sites.map(({ id }) => id),
    ['right-optic-nerve', 'optic-chiasm', 'right-optic-tract', 'right-meyers-loop'],
  );
  const rightTractSite = lesionDemos[0].sites.find(({ id }) => id === 'right-optic-tract');
  assert.match(rightTractSite.summary, /left nasal and right temporal retinas/i);
});

test('retina-to-v1 endpoint-filter scenes, compound rules, and integrated-stream preset match audited counts in fibre_endpoints.json', () => {
  const { catalog, lesson } = loadCheckedFixture();
  const endpointIndex = createFibreEndpointIndex(readJson('public/data/fibre_endpoints.json'));
  const expectedCounts = {
    orientation: { association: 445, swm: 794 },
    'lgn-relay': { association: 0, swm: 22 },
    'v1-arrival': { association: 138, swm: 259 },
    'extrastriate-branching': { association: 10, swm: 148 },
    'ventral-stream': { association: 381, swm: 511 },
    'dorsal-stream': { association: 559, swm: 940 },
    conclusion: { association: 445, swm: 794 },
  };

  for (const [sceneId, counts] of Object.entries(expectedCounts)) {
    const scene = lesson.scenes.find(({ id }) => id === sceneId);
    assert.ok(scene, `missing scene ${sceneId}`);
    assert.equal(scene.snapshot.fibreFilter.display, 'highlight', `${sceneId} uses dual-tier highlight display`);
    const filtered = filterFibreEndpoints(endpointIndex, scene.snapshot.fibreFilter, scene.snapshot.hemispheres.global);
    assert.equal(filtered.summary.selected.association, counts.association, `${sceneId} association count`);
    assert.equal(filtered.summary.selected.swm, counts.swm, `${sceneId} swm count`);
  }

  const extrastriateScene = lesson.scenes.find(({ id }) => id === 'extrastriate-branching');
  const longBridgesCue = extrastriateScene.blocks.find((b) => b.type === 'cue' && b.id === 'extrastriate-long-bridges');
  const longFiltered = filterFibreEndpoints(endpointIndex, longBridgesCue.snapshot.fibreFilter, { L: true, R: false });
  assert.deepEqual(
    { association: longFiltered.summary.selected.association, swm: longFiltered.summary.selected.swm },
    { association: 376, swm: 148 },
  );

  const integrated = catalog.fibreFilterPresetsById['fibre-filter.integrated-stream'];
  assert.ok(integrated, 'missing fibre-filter.integrated-stream preset');
  const both = filterFibreEndpoints(endpointIndex, { preset: null, ...integrated.query }, { L: true, R: true });
  const left = filterFibreEndpoints(endpointIndex, { preset: null, ...integrated.query }, { L: true, R: false });
  assert.deepEqual(
    { association: both.summary.selected.association, swm: both.summary.selected.swm },
    { association: 168, swm: 159 },
  );
  assert.deepEqual(
    { association: left.summary.selected.association, swm: left.summary.selected.swm },
    { association: 70, swm: 53 },
  );
});

test('camera sequence stays clear of polar gimbal singularities across all adjacent transitions', () => {
  const { lesson } = loadCheckedFixture();
  const orientations = lesson.scenes.map((scene) => {
    const [px, py, pz] = scene.snapshot.camera.position;
    const [tx, ty, tz] = scene.snapshot.camera.target;
    const dx = px - tx;
    const dy = py - ty;
    const dz = pz - tz;
    return {
      id: scene.id,
      elevation: Math.atan2(dy, Math.hypot(dx, dz)),
      azimuth: Math.atan2(dx, dz),
    };
  });

  for (const view of orientations) {
    assert.ok(Math.abs(view.elevation) < Math.PI / 2 - 0.5, `${view.id} elevation too close to pole`);
  }
  for (let i = 1; i < orientations.length; i++) {
    let dAzimuth = Math.abs(orientations[i].azimuth - orientations[i - 1].azimuth);
    if (dAzimuth > Math.PI) dAzimuth = 2 * Math.PI - dAzimuth;
    assert.ok(dAzimuth < Math.PI, `${orientations[i - 1].id} -> ${orientations[i].id} crosses antipode`);
  }
});

test('OPTICAL_RAYS, EYE_ANATOMY, and ANT_PATHS obey collinear inversion, inner-retina starts, and exact LGN centroids', () => {
  const regions = readJson('public/data/regions.json').regions;
  const lgn = regions.find(({ id }) => id === 'lgn');
  assert.ok(lgn);

  assert.equal(EYE_ANATOMY.eyes.length, 2);
  const eyeBySide = Object.fromEntries(EYE_ANATOMY.eyes.map((eye) => [eye.side, eye]));
  assert.equal(eyeBySide.L.center[0], -eyeBySide.R.center[0]);
  assert.equal(eyeBySide.L.nasalSign, 1);
  assert.equal(eyeBySide.R.nasalSign, -1);

  assert.equal(OPTICAL_FIELD_BARS.length, 2);
  assert.equal(OPTICAL_RAYS.length, 8);
  for (const ray of OPTICAL_RAYS) {
    const eye = eyeBySide[ray.eye];
    const [p0, p1, p2] = ray.points;
    const v1 = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]];
    const v2 = [p2[0] - p1[0], p2[1] - p1[1], p2[2] - p1[2]];
    const dot = v1[0] * v2[0] + v1[1] * v2[1] + v1[2] * v2[2];
    const norm1 = Math.hypot(...v1);
    const norm2 = Math.hypot(...v2);
    const angleDeg = (Math.acos(Math.max(-1, Math.min(1, dot / (norm1 * norm2)))) * 180) / Math.PI;
    assert.ok(angleDeg < 1.0, `ray ${ray.id} collinearity ${angleDeg.toFixed(3)} deg`);

    // Shared midline-split hemifield object points sit on matching hemifield bar at y = 122.
    assert.equal(p0[1], 122);
    assert.equal(ray.hemifield === 'left' ? p0[0] < -4 : p0[0] > 4, true, `ray ${ray.id} starts on matching hemifield bar`);

    // Nodal point sits forward along +Y inside the lens.
    assert.ok(p1[1] > eye.center[1]);
    // Vertical rays invert across nodal point; nasal/temporal side aligns with optical path onto posterior retina (rel.y < 0).
    assert.equal(Math.sign(p2[2] - eye.center[2]), -Math.sign(p0[2] - eye.center[2]));
    assert.ok(p2[1] < eye.center[1], `ray ${ray.id} lands on posterior retinal cup`);
    const landR = Math.hypot(p2[0] - eye.center[0], p2[1] - eye.center[1], p2[2] - eye.center[2]);
    assert.ok(landR >= 9.0 && landR <= EYE_ANATOMY.radiusMm, `ray ${ray.id} landing radius ${landR}`);

    const expectedNasalSign = ray.retina === 'nasal' ? eye.nasalSign : -eye.nasalSign;
    assert.equal(Math.sign(p2[0] - eye.center[0]), expectedNasalSign);
    assert.equal(ray.crossing, ray.retina === 'nasal');
  }

  assert.equal(ANT_PATHS.length, 4);
  for (const path of ANT_PATHS) {
    const eye = eyeBySide[path.eye];
    const start = path.cp[0];
    const end = path.cp[path.cp.length - 1];
    const startDist = Math.hypot(start[0] - eye.center[0], start[1] - eye.center[1], start[2] - eye.center[2]);
    assert.ok(startDist <= EYE_ANATOMY.retinaRadiusMm, `${path.id} starts inside inner retina (${startDist})`);
    const expectedSign = path.retina === 'nasal' ? eye.nasalSign : -eye.nasalSign;
    assert.equal(Math.sign(start[0] - eye.center[0]), expectedSign);
    assert.deepEqual(end, lgn.meshes[path.targetLgn].centroid);
  }
});
