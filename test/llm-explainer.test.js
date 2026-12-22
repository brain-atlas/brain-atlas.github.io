import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { parseLesson } from '../src/lesson/parse-lesson.js';
import { normalizeSceneSnapshot } from '../src/lesson/scene-state.js';
import { createLessonPresentation } from '../src/ui/lesson-presentation.js';
import { createSceneExploreSnapshot } from '../src/ui/explore-session.js';
import {
  AI_DISCLOSURE_LABEL,
  buildGroundedExplainMessages,
  streamGroundedExplanation,
  summarizeGroundedAtlasState,
} from '../src/llm/explainer.js';
import { describeAtlasScene } from '../src/llm/scene-projection.js';
import { loadProductionCatalog } from './helpers/catalog.js';

test('AI_DISCLOSURE_LABEL matches the exact required disclosure string', () => {
  assert.equal(AI_DISCLOSURE_LABEL, 'AI-generated · may contain mistakes · unreviewed');
});

test('summarizeGroundedAtlasState reflects full viewer state, effective hemispheres, and scientific honesty caveats', async () => {
  const catalog = await loadProductionCatalog();
  const ventral = catalog.fibreFilterPresetsById['fibre-filter.ventral'];
  const snapshot = normalizeSceneSnapshot(
    {
      id: 'explain-test',
      visual: 'atlas',
      camera: 'posterior',
      show: [
        'layer.cortex',
        'layer.swm',
        'pathway.anterior',
        'pathway.optic-radiation',
        'region.lgn',
        'region.v1',
        'tract.ilf',
      ],
      hemispheres: {
        global: { L: true, R: false },
        entities: {
          'region.v1': { L: true, R: true },
          'tract.ilf': { L: false, R: true },
        },
      },
      fibreFilter: {
        preset: 'fibre-filter.ventral',
        mode: ventral.query.mode,
        setA: [...ventral.query.setA],
        setB: [...ventral.query.setB],
        display: 'highlight',
        contextOpacity: 0.2,
      },
      cutaway: 35,
      tissueOpacity: 0.25,
      playback: { playing: false, speed: 80, settled: true },
      selection: {
        selected: 'region.v1',
        emphasized: ['region.v1:L'],
        subparts: ['anterior.crossing'],
        strength: 0.85,
      },
      turntable: { speedDegPerSec: 5 },
      controls: { mode: 'look' },
      layout: 'dominant',
    },
    catalog,
  );

  const summary = summarizeGroundedAtlasState({ snapshot, catalog });

  // Workspace, camera, display
  assert.match(summary, /visual=atlas, layout=dominant, controls=look/);
  assert.match(summary, /Camera: position=\[0, 30, 350\], target=\[0, 0, 0\]/);
  assert.match(summary, /cutaway=35%, tissueOpacity=0\.25/);
  assert.match(summary, /paused, speed=80, settled=true/);
  assert.match(summary, /turntable=5 deg\/s/);
  assert.match(summary, /Global hemispheres: L=on, R=off/);

  // Effective hemispheres (global L=on, R=off ANDed with per-entity)
  assert.match(summary, /region\.v1 \(V1\) \| hemispheres: L only/);
  assert.match(summary, /tract\.ilf \(ILF\) \| hemispheres: none \(hidden by hemisphere filter\)/);
  assert.match(summary, /pathway\.anterior .*hemispheres: N\/A/);

  // Active fibre filter and selection
  assert.match(summary, /Fibre filter: preset=fibre-filter\.ventral/);
  assert.match(summary, /display=highlight, contextOpacity=0\.2/);
  assert.match(summary, /Selection: selected=region\.v1 \(V1\), emphasized=\[region\.v1:L\], subparts=\[anterior\.crossing\], strength=0\.85/);

  // Scientific honesty caveats preserved
  assert.match(summary, /schematic geometry with illustrative directed travel/i);
  assert.match(summary, /right side mirrored at runtime/i);
  assert.match(summary, /50\/50 direction assumption/i);
  assert.match(summary, /Short-range tractography contours.*zero-mean vibration.*no net travel/i);
  assert.match(summary, /Draft.*never a geometry or activity fidelity category/i);
});

test('summarizeGroundedAtlasState gracefully handles minimal or missing snapshot/catalog fields', () => {
  const emptySummary = summarizeGroundedAtlasState({});
  assert.equal(typeof emptySummary, 'string');
  assert.match(emptySummary, /Visible entities: none/);
  assert.match(emptySummary, /Fibre filter: none/);
  assert.match(emptySummary, /Selection: none/);

  const partialSummary = summarizeGroundedAtlasState({
    snapshot: {
      lessonStatus: 'draft',
      visibility: { entities: ['region.custom'] },
    },
  });
  assert.match(partialSummary, /Lesson lifecycle status: draft/);
  assert.match(partialSummary, /region\.custom/);
});

test('buildGroundedExplainMessages validates, trims, bounds question, and embeds honesty rules', async () => {
  const catalog = await loadProductionCatalog();
  const snapshot = normalizeSceneSnapshot(
    {
      id: 'default',
      visual: 'atlas',
      camera: 'home',
      show: ['layer.cortex', 'layer.swm', 'pathway.anterior', 'pathway.optic-radiation', 'tract.ilf'],
      controls: { mode: 'explore' },
      layout: 'dominant',
    },
    catalog,
  );

  // Invalid questions throw TypeError
  for (const bad of ['', '   \n\t  ', null, undefined, 42]) {
    assert.throws(
      () => buildGroundedExplainMessages({ snapshot, catalog, question: bad }),
      TypeError,
    );
  }

  // Whitespace trimmed & length bounded to 2000 chars
  const longQuestion = `   ${'a'.repeat(2500)}   `;
  const messages = buildGroundedExplainMessages({ snapshot, catalog, question: longQuestion });
  assert.equal(messages.length, 2);
  assert.equal(messages[0].role, 'system');
  assert.equal(messages[1].role, 'user');
  assert.equal(messages[1].content.length, 2000);
  assert.equal(messages[1].content, 'a'.repeat(2000));

  // Grounding & honesty instructions in system prompt
  const sys = messages[0].content;
  assert.match(sys, /schematic geometry/i);
  assert.match(sys, /mirrored/i);
  assert.match(sys, /50\/50/i);
  assert.match(sys, /zero-mean vibration.*no net travel/i);
  assert.match(sys, /never present animations as measured firing rates/i);
  assert.match(sys, /Draft lifecycle status/i);
  assert.match(sys, /medical, diagnostic, or clinical advice/i);
});

test('streamGroundedExplanation collects visible deltas, ignores thinkingDelta, forwards options, and returns disclosure + metrics', async () => {
  const catalog = await loadProductionCatalog();
  const snapshot = normalizeSceneSnapshot(
    {
      id: 'stream-test',
      visual: 'atlas',
      camera: 'home',
      show: ['layer.cortex', 'pathway.anterior', 'region.v1'],
      controls: { mode: 'explore' },
      layout: 'dominant',
    },
    catalog,
  );

  // Case A: mock llm.chat behaves like real runtime.js (calls opts.onChunk AND yields chunk)
  let capturedMessages;
  let capturedOpts;
  const mockRuntimeLikeLlm = {
    async *chat(messages, opts) {
      capturedMessages = messages;
      capturedOpts = opts;
      const chunks = [
        { delta: '', thinkingDelta: 'internal reasoning should not appear', done: false },
        { delta: 'The anterior pathway ', done: false },
        { delta: 'is schematic.', done: false },
        {
          delta: '',
          done: true,
          metrics: { completionTokens: 8, decodeTokPerSec: 22.5, finishReason: 'stop' },
        },
      ];
      for (const chunk of chunks) {
        opts.onChunk?.(chunk);
        yield chunk;
      }
    },
  };

  const receivedChunksA = [];
  const resA = await streamGroundedExplanation(mockRuntimeLikeLlm, {
    snapshot,
    catalog,
    question: '  What am I looking at?  ',
    onChunk: (chunk) => receivedChunksA.push(chunk),
    maxTokens: 256,
  });

  assert.equal(resA.text, 'The anterior pathway is schematic.');
  assert.equal(resA.disclosure, AI_DISCLOSURE_LABEL);
  assert.deepEqual(resA.metrics, {
    completionTokens: 8,
    decodeTokPerSec: 22.5,
    finishReason: 'stop',
  });
  // onChunk must be called exactly once per chunk (not doubled!)
  assert.equal(receivedChunksA.length, 4);
  assert.equal(capturedMessages[1].content, 'What am I looking at?');
  assert.equal(capturedOpts.maxTokens, 256);
  assert.equal(capturedOpts.temperature, 0.2);
  assert.equal(capturedOpts.enableThinking, false);

  // Case B: mock llm.chat only yields chunks without calling opts.onChunk
  const mockYieldOnlyLlm = {
    async *chat() {
      yield { delta: 'Short-range contours ', done: false };
      yield { delta: 'vibrate with zero net travel.', done: false };
      yield { delta: '', done: true, metrics: { completionTokens: 9, finishReason: 'stop' } };
    },
  };

  const receivedChunksB = [];
  const resB = await streamGroundedExplanation(mockYieldOnlyLlm, {
    snapshot,
    catalog,
    question: 'Explain SWM',
    onChunk: (chunk) => receivedChunksB.push(chunk),
  });
  assert.equal(resB.text, 'Short-range contours vibrate with zero net travel.');
  assert.equal(resB.disclosure, AI_DISCLOSURE_LABEL);
  assert.equal(receivedChunksB.length, 3);
  assert.equal(resB.metrics.completionTokens, 9);
});

test('summarizeGroundedAtlasState accurately reflects real cascade cues (atMs, bridges, SWM gating) and temporary exploration', async () => {
  const catalog = await loadProductionCatalog();
  const faceLessonSource = await readFile(
    new URL('../src/lessons/face-recognition.md', import.meta.url),
    'utf8',
  );
  const parsed = parseLesson(faceLessonSource, catalog);
  assert.equal(parsed.ok, true);
  const presentation = createLessonPresentation(parsed.value);
  const allCues = presentation.scenes.flatMap((scene) => scene.cues ?? []);

  // Cue with SWM + right VOF bridge (v1-v2-to-ofa)
  const ofaCue = allCues.find((cue) => cue.id === 'v1-v2-to-ofa');
  assert.ok(ofaCue?.snapshot?.annotations?.cascade, 'Expected v1-v2-to-ofa cascade cue');
  const ofaSummary = summarizeGroundedAtlasState({
    snapshot: ofaCue.snapshot,
    catalog,
    fidelityIds: ['fidelity.chronometric-cascade', 'fidelity.lesson-annotations', 'fidelity.lesson-demos'],
  });
  assert.match(ofaSummary, /declared span 60–90 ms/);
  assert.match(ofaSummary, /active bridges: \[.*tract\.vof:R.*\]/);
  assert.match(ofaSummary, /modulates layer\.swm with a temporary zero-mean temporal envelope boost/i);
  assert.match(ofaSummary, /Lesson overlays and markers:/i);
  assert.match(ofaSummary, /Interactive 2D lesson demos:/i);
  const ofaStageLabel = ofaCue.snapshot.annotations.cascade.stages?.[0]?.label;
  if (ofaStageLabel) {
    assert.equal(ofaSummary.includes(ofaStageLabel), false, 'Must not interpolate lesson stage prose');
  }

  // Cue with optic-radiation bridge only and no SWM targets/bridges (lgn-to-v1-timing in retina-to-v1.md)
  const retinaLessonSource = await readFile(
    new URL('../src/lessons/retina-to-v1.md', import.meta.url),
    'utf8',
  );
  const retinaParsed = parseLesson(retinaLessonSource, catalog);
  assert.equal(retinaParsed.ok, true);
  const retinaPresentation = createLessonPresentation(retinaParsed.value);
  const retinaCues = retinaPresentation.scenes.flatMap((scene) => scene.cues ?? []);
  const lgnCue = retinaCues.find((cue) => cue.id === 'lgn-to-v1-timing');
  assert.ok(lgnCue?.snapshot?.annotations?.cascade, 'Expected lgn-to-v1-timing cascade cue');
  const lgnSummary = summarizeGroundedAtlasState({
    snapshot: lgnCue.snapshot,
    catalog,
    fidelityIds: ['fidelity.chronometric-cascade'],
  });
  assert.match(lgnSummary, /pathway\.optic-radiation/);
  assert.match(lgnSummary, /does not modulate layer\.swm/i);
  assert.equal(/receive a temporary global temporal envelope boost/i.test(lgnSummary), false);
  assert.equal(/modulates layer\.swm/i.test(lgnSummary), false);

  // Scene whose layer.swm bridge appears ONLY on its terminal stage (v1-arrival in retina-to-v1.md)
  const v1ArrivalScene = retinaPresentation.scenes.find((scene) => scene.id === 'v1-arrival');
  assert.ok(v1ArrivalScene?.snapshot?.annotations?.cascade, 'Expected v1-arrival cascade scene');
  const v1ArrivalSummary = summarizeGroundedAtlasState({
    snapshot: v1ArrivalScene.snapshot,
    catalog,
    fidelityIds: ['fidelity.chronometric-cascade'],
  });
  assert.match(v1ArrivalSummary, /does not modulate layer\.swm/i);
  assert.equal(/receive a temporary global temporal envelope boost/i.test(v1ArrivalSummary), false);
  assert.equal(/modulates layer\.swm/i.test(v1ArrivalSummary), false);

  // Temporary explore snapshot drops cascade and hides lesson demos even when inherited fidelityIds are passed
  const exploreFromCascade = createSceneExploreSnapshot(
    ofaCue.snapshot,
    ofaCue.snapshot.camera,
    catalog,
  );
  const exploreSummary = summarizeGroundedAtlasState({
    snapshot: exploreFromCascade,
    catalog,
    fidelityIds: ['fidelity.chronometric-cascade', 'fidelity.lesson-demos', 'fidelity.lesson-annotations'],
  });
  assert.equal(/chronometric cascade overlay/i.test(exploreSummary), false);
  assert.equal(/2D interactive lesson demo widget/i.test(exploreSummary), false);
});

test('streamGroundedExplanation handles pre-aborted and mid-stream AbortSignal cleanly', async () => {
  const catalog = await loadProductionCatalog();
  const snapshot = normalizeSceneSnapshot(
    {
      id: 'abort-test',
      visual: 'atlas',
      camera: 'home',
      show: ['layer.cortex'],
      controls: { mode: 'explore' },
      layout: 'dominant',
    },
    catalog,
  );

  // Pre-aborted
  const preAbort = new AbortController();
  preAbort.abort();
  let chatCalled = false;
  await assert.rejects(
    () =>
      streamGroundedExplanation(
        {
          async *chat() {
            chatCalled = true;
            yield { delta: 'x', done: true };
          },
        },
        { snapshot, catalog, question: 'Explain', signal: preAbort.signal },
      ),
    (err) => err && err.name === 'AbortError',
  );
  assert.equal(chatCalled, false);

  // Mid-stream abort
  const midAbort = new AbortController();
  await assert.rejects(
    () =>
      streamGroundedExplanation(
        {
          async *chat() {
            yield { delta: 'Part 1 ', done: false };
            midAbort.abort();
            yield { delta: 'Part 2', done: false };
          },
        },
        { snapshot, catalog, question: 'Explain', signal: midAbort.signal },
      ),
    (err) => err && err.name === 'AbortError',
  );
});

test('summarizeGroundedAtlasState keeps default 57-entity Atlas summary compact while preserving honesty caveats and hemisphere exceptions', async () => {
  const { createAtlasExploreSnapshot } = await import('../src/ui/explore-session.js');
  const catalog = await loadProductionCatalog();
  const home = createAtlasExploreSnapshot(catalog);
  const summary = summarizeGroundedAtlasState({ snapshot: home, catalog });
  assert.ok(summary.length < 2600, `expected compact summary (<2600 chars), got ${summary.length}`);
  assert.match(summary, /Visible association tracts \(8 HCP-1065 bilateral/);
  assert.match(summary, /Visible regions \(45 Jülich-Brain v3\.0\.3 MPM shells/);
  assert.match(summary, /right side mirrored at runtime/i);
  assert.match(summary, /50\/50 direction assumption/i);
  assert.match(summary, /zero-mean vibration.*no net travel/i);
  assert.match(summary, /Draft.*never a geometry or activity fidelity category/i);

  const exceptionSnap = {
    ...home,
    hemispheres: {
      global: { L: true, R: true },
      entities: {
        'region.v1': { L: true, R: false },
      },
    },
  };
  const exceptionSummary = summarizeGroundedAtlasState({ snapshot: exceptionSnap, catalog });
  assert.match(exceptionSummary, /region\.v1 \(V1\) \| hemispheres: L only/);
});

test('buildGroundedExplainMessages includes cytoarchitectonic catalog equivalents for FFA without bloating generic questions', async () => {
  const catalog = await loadProductionCatalog();
  const snapshot = normalizeSceneSnapshot(
    {
      id: 'ffa-explain',
      visual: 'atlas',
      camera: 'home',
      show: ['layer.cortex', 'region.fg4'],
      controls: { mode: 'explore' },
      layout: 'dominant',
    },
    catalog,
  );

  const ffaMessages = buildGroundedExplainMessages({
    snapshot,
    catalog,
    question: 'What about the FFA?',
  });
  const ffaSys = ffaMessages[0].content;
  assert.match(ffaSys, /## Matching Atlas Catalog Structures/);
  assert.match(ffaSys, /region\.fg4: FG4.*FFA-2 \/ mFus-faces.*currently visible/);
  assert.match(ffaSys, /region\.fg2: FG2.*FFA-1 \/ pFus-faces.*currently hidden in this view/);
  assert.match(ffaSys, /FG4 ≈ mFus-faces\/FFA-2/);

  const genericMessages = buildGroundedExplainMessages({
    snapshot,
    catalog,
    question: 'What am I looking at?',
  });
  assert.equal(genericMessages[0].content.includes('## Matching Atlas Catalog Structures'), false);
});

test('buildGroundedExplainMessages never describes a hemisphere-filtered entity as currently visible', async () => {
  const catalog = await loadProductionCatalog();
  const snapshot = normalizeSceneSnapshot(
    {
      id: 'hemi-filtered-explain',
      visual: 'atlas',
      camera: 'home',
      show: ['layer.cortex', 'region.fg4'],
      hemispheres: {
        global: { L: false, R: true },
        entities: {
          'region.fg4': { L: true, R: false },
        },
      },
      controls: { mode: 'explore' },
      layout: 'dominant',
    },
    catalog,
  );

  const messages = buildGroundedExplainMessages({
    snapshot,
    catalog,
    question: 'Is FG4 visible right now?',
  });
  const sys = messages[0].content;
  const stateStart = sys.indexOf('## Grounded Viewer State');
  assert.ok(stateStart >= 0, 'expected ## Grounded Viewer State section');
  const groundedSections = sys.slice(stateStart);
  assert.match(groundedSections, /hidden by hemisphere filter/i);
  assert.equal(
    /region\.fg4[^\n]*currently visible/i.test(groundedSections),
    false,
    'region.fg4 with global {L:false,R:true} and entity {L:true,R:false} must never be described as currently visible',
  );
  assert.equal(
    groundedSections.toLowerCase().includes('currently visible'),
    false,
    'no entity in this hemisphere-filtered grounded state or catalog match section should be described as currently visible',
  );
});

test('C9 closure: compact and full describeAtlasScene partition visible vs hemisphere-filtered counts accurately', async () => {
  const catalog = await loadProductionCatalog();
  const allHidden = normalizeSceneSnapshot(
    {
      id: 'c9-all-hidden',
      visual: 'atlas',
      camera: 'home',
      show: ['region.fg4'],
      hemispheres: {
        global: { L: true, R: false },
        entities: {
          'region.fg4': { L: false, R: true },
        },
      },
      controls: { mode: 'explore' },
      layout: 'dominant',
    },
    catalog,
  );

  const compact = describeAtlasScene(allHidden, catalog, { compact: true });
  assert.match(compact, /Current view: 0 visible/);
  assert.equal(compact.includes('Visible IDs: region.fg4'), false);
  assert.match(compact, /Enabled but hidden by hemisphere filter \(1\): region\.fg4/);

  const full = describeAtlasScene(allHidden, catalog, { compact: false });
  assert.match(full, /Visible entities \(0 total\): none/);
  assert.equal(full.includes('Visible entities (1 total)'), false);
  assert.match(full, /Enabled but hidden by hemisphere filter \(1\):/);
  assert.match(full, /region\.fg4/);

  const mixed = normalizeSceneSnapshot(
    {
      id: 'c9-mixed',
      visual: 'atlas',
      camera: 'home',
      show: ['layer.cortex', 'region.v1', 'region.fg4'],
      hemispheres: {
        global: { L: true, R: false },
        entities: {
          'region.fg4': { L: false, R: true },
        },
      },
      controls: { mode: 'explore' },
      layout: 'dominant',
    },
    catalog,
  );
  const mixedCompact = describeAtlasScene(mixed, catalog, { compact: true });
  assert.match(mixedCompact, /Current view: 2 visible/);
  assert.match(mixedCompact, /Visible IDs: layer\.cortex, region\.v1\./);
  assert.match(mixedCompact, /Enabled but hidden by hemisphere filter \(1\): region\.fg4/);
  const mixedFull = describeAtlasScene(mixed, catalog, { compact: false });
  assert.match(mixedFull, /Visible entities \(2 total\):/);
  assert.match(mixedFull, /Enabled but hidden by hemisphere filter \(1\):/);
});
