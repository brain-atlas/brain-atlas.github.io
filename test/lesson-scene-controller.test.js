import assert from 'node:assert/strict';
import test from 'node:test';

import { normalizeSceneSnapshot } from '../src/lesson/index.js';
import { createLessonSceneController } from '../src/ui/lesson-scene-controller.js';
import { MINIMAL_SCENE, TEST_CATALOG } from '../test-fixtures/lesson-context.js';

const scene = (id, camera, playback = { playing: true, speed: 70, settled: false }) => ({
  id,
  title: id,
  snapshot: normalizeSceneSnapshot({ ...MINIMAL_SCENE, id, camera, playback }, TEST_CATALOG),
});
const scenes = [
  scene('one', {
    position: [0, 0, 10],
    target: [0, 0, 0],
    transition: { kind: 'ease', durationMs: 900 },
  }),
  scene('two', 'lateral'),
];

function fakeAdapter() {
  const applied = [];
  return {
    applied,
    adapter: {
      apply(snapshot) { applied.push(snapshot); return snapshot; },
      capture() { return applied.at(-1); },
    },
  };
}

test('controller waits for renderer readiness, then applies exactly one complete scene', () => {
  const fake = fakeAdapter();
  const controller = createLessonSceneController({ scenes, adapter: fake.adapter });

  assert.equal(controller.state.status, 'loading');
  assert.equal(fake.applied.length, 0);
  controller.setReady();
  assert.equal(controller.state.status, 'ready');
  assert.equal(fake.applied.length, 1);
  assert.deepEqual(fake.applied[0], scenes[0].snapshot);
  assert.equal(Object.isFrozen(controller.state), true);
});

test('an entry scene is ready before numbered navigation and can be restored', () => {
  const fake = fakeAdapter();
  const entryScene = scene('overview', 'home');
  const controller = createLessonSceneController({ scenes, entryScene, adapter: fake.adapter });

  assert.equal(controller.state.activeIndex, -1);
  assert.equal(controller.activeScene.id, 'overview');
  controller.setReady();
  assert.deepEqual(fake.applied[0], entryScene.snapshot);

  controller.activate(0, { reason: 'scroll-forward' });
  assert.deepEqual(fake.applied[1], scenes[0].snapshot);
  controller.activate(-1, { reason: 'scroll-backward' });
  assert.deepEqual(fake.applied[2], entryScene.snapshot);
});

test('initial index synchronizes navigation that advanced before renderer readiness', () => {
  const fake = fakeAdapter();
  const controller = createLessonSceneController({
    scenes,
    entryScene: scene('overview', 'home'),
    initialIndex: 1,
    adapter: fake.adapter,
  });

  assert.equal(controller.state.activeIndex, 1);
  assert.equal(controller.state.activeSceneId, 'two');
  controller.setReady();
  assert.deepEqual(fake.applied, [scenes[1].snapshot]);
});

test('activation and re-entry are deterministic without restarting an unchanged scene', () => {
  const fake = fakeAdapter();
  const controller = createLessonSceneController({ scenes, adapter: fake.adapter });
  controller.setReady();
  controller.activate(1, { reason: 'scroll-forward' });
  const afterActivation = controller.state;
  controller.activate(1, { reason: 'scroll-forward' });
  controller.activate(0, { reason: 'explicit-previous' });
  controller.activate(1, { reason: 'explicit-next' });

  assert.equal(fake.applied.length, 4);
  assert.equal(afterActivation.activeIndex, 1);
  assert.equal(afterActivation.activationCount, 2);
  assert.deepEqual(fake.applied[1], fake.applied[3]);
  assert.equal(controller.state.lastReason, 'explicit-next');
});

test('reduced motion replaces camera animation and activity with a settled scene', () => {
  const fake = fakeAdapter();
  const controller = createLessonSceneController({
    scenes,
    adapter: fake.adapter,
    reducedMotion: true,
  });
  controller.setReady();
  const applied = fake.applied[0];

  assert.deepEqual(applied.camera.transition, { kind: 'instant', durationMs: 0 });
  assert.deepEqual(applied.playback, { playing: false, speed: 70, settled: true });
  assert.equal(controller.state.reducedMotion, true);
  assert.equal(controller.restart(), controller.state);
  assert.equal(fake.applied.length, 1);
});

test('restart explicitly replays authored activity once, while skip settles in place', () => { // Tests INV-6
  const fake = fakeAdapter();
  const controller = createLessonSceneController({ scenes, adapter: fake.adapter });
  controller.setReady();
  controller.restart();

  assert.equal(fake.applied.length, 2);
  assert.deepEqual(fake.applied[1].playback, scenes[0].snapshot.playback);
  assert.equal(controller.state.replayCount, 1);
  assert.equal(controller.state.lastReason, 'restart');

  controller.skip();
  assert.equal(fake.applied.length, 3);
  assert.deepEqual(fake.applied[2].playback, { playing: false, speed: 70, settled: true });
  assert.deepEqual(fake.applied[2].camera.transition, { kind: 'instant', durationMs: 0 });
  assert.equal(controller.state.manualSettled, true);
  assert.equal(controller.state.lastReason, 'skip');
});

test('workspace resume becomes the transient base until authored navigation resumes', () => { // Tests INV-27
  const fake = fakeAdapter();
  const controller = createLessonSceneController({ scenes, adapter: fake.adapter });
  controller.setReady();
  const resumed = normalizeSceneSnapshot({
    ...MINIMAL_SCENE,
    id: 'resume-one',
    visual: 'atlas',
    camera: {
      position: [7, 8, 9],
      target: [1, 2, 3],
      transition: { kind: 'instant', durationMs: 0 },
    },
    show: ['region.lgn'],
    tissueOpacity: 0.42,
    playback: { playing: true, speed: 55, settled: false },
    controls: { mode: 'look' },
  }, TEST_CATALOG);

  assert.equal(typeof controller.restore, 'function');
  controller.restore(resumed, { reason: 'workspace-resume' });
  assert.equal(controller.state.resumed, true);
  assert.equal(controller.state.lastReason, 'workspace-resume');
  assert.deepEqual(fake.applied.at(-1), resumed);

  controller.setReducedMotion(true);
  assert.deepEqual(fake.applied.at(-1).camera, resumed.camera);
  assert.deepEqual(fake.applied.at(-1).visibility, resumed.visibility);
  assert.deepEqual(fake.applied.at(-1).material, resumed.material);
  assert.deepEqual(fake.applied.at(-1).playback, { playing: false, speed: 55, settled: true });
  controller.setReducedMotion(false);
  assert.deepEqual(fake.applied.at(-1), resumed);

  controller.activate(1, { reason: 'explicit-next' });
  assert.equal(controller.state.resumed, false);
  assert.deepEqual(fake.applied.at(-1), scenes[1].snapshot);
});

test('workspace resume validates readiness and restart returns to authored state', () => { // Tests FAIL-28
  const fake = fakeAdapter();
  const controller = createLessonSceneController({ scenes, adapter: fake.adapter });
  assert.throws(() => controller.restore(scenes[0].snapshot), /ready/i);
  controller.setReady();
  controller.restore(scenes[1].snapshot);
  controller.restart();
  assert.equal(controller.state.resumed, false);
  assert.deepEqual(fake.applied.at(-1), scenes[0].snapshot);
});

test('adapter failures become explicit controller error state and remain observable', () => {
  const controller = createLessonSceneController({
    scenes,
    adapter: { apply() { throw new Error('renderer unavailable'); }, capture() {} },
  });

  assert.throws(() => controller.setReady(), /renderer unavailable/);
  assert.equal(controller.state.status, 'error');
  assert.equal(controller.state.error, 'renderer unavailable');
});


test('only authored activation and Restart request activity replay', () => { // Tests INV-5/6/27
  const intents = [];
  const controller = createLessonSceneController({
    scenes,
    adapter: { apply(snapshot, intent) { intents.push(intent); return snapshot; } },
  });
  controller.setReady();
  controller.activate(1);
  controller.restart();
  controller.skip();
  controller.restore(scenes[1].snapshot);
  controller.setReducedMotion(true);
  assert.deepEqual(intents, [
    { restartActivity: true }, { restartActivity: true }, { restartActivity: true },
    { restartActivity: false }, { restartActivity: false }, { restartActivity: false },
  ]);
});

test('retained controller restores current motion preference in one application', () => { // Tests INV-27/32
  const fake = fakeAdapter();
  const controller = createLessonSceneController({ scenes, adapter: fake.adapter });
  controller.setReady();
  controller.restore(scenes[0].snapshot, { reducedMotion: true });
  assert.equal(fake.applied.length, 2);
  assert.equal(controller.state.reducedMotion, true);
  assert.deepEqual(fake.applied.at(-1).camera.transition, { kind: 'instant', durationMs: 0 });
  assert.deepEqual(fake.applied.at(-1).playback, { playing: false, speed: 70, settled: true });
  controller.setReducedMotion(false);
  assert.deepEqual(fake.applied.at(-1), scenes[0].snapshot);
});


test('retained resume restores token index atomically and rejects invalid positions', () => { // Tests INV-27; FAIL-23
  const fake = fakeAdapter();
  const controller = createLessonSceneController({ scenes, adapter: fake.adapter });
  controller.setReady();
  controller.restore(scenes[1].snapshot, { activeIndex: 1, reducedMotion: true });
  assert.equal(controller.state.activeIndex, 1);
  assert.equal(controller.activeScene.id, 'two');
  assert.equal(fake.applied.length, 2);
  assert.throws(() => controller.restore(scenes[0].snapshot, { activeIndex: 9 }), /bounds/);
  assert.equal(controller.state.activeIndex, 1);
  assert.equal(fake.applied.length, 2);
});

test('controller switches mid-scene cues without restarting activity and settles turntable', () => {
  const intents = [];
  const cueScene = {
    id: 'cue-scene',
    title: 'Cue Scene',
    snapshot: normalizeSceneSnapshot({
      ...MINIMAL_SCENE,
      id: 'cue-scene',
      turntable: { speedDegPerSec: 6 },
    }, TEST_CATALOG),
    cues: [
      {
        id: 'focus-lgn',
        label: 'Focus LGN',
        snapshot: normalizeSceneSnapshot({
          ...MINIMAL_SCENE,
          id: 'cue-scene',
          selection: { selected: null, emphasized: ['region.lgn:R'], strength: 0.9 },
          turntable: { speedDegPerSec: 0 },
        }, TEST_CATALOG),
      },
    ],
  };
  const controller = createLessonSceneController({
    scenes: [cueScene, scenes[1]],
    adapter: { apply(snapshot, intent) { intents.push({ snapshot, intent }); return snapshot; } },
  });
  controller.setReady();
  assert.equal(controller.state.activeCueId, null);
  assert.equal(intents[0].intent.restartActivity, true);
  assert.equal(intents[0].snapshot.turntable.speedDegPerSec, 6);

  controller.activate(0, { cueId: 'focus-lgn', reason: 'cue' });
  assert.equal(controller.state.activeCueId, 'focus-lgn');
  assert.equal(controller.state.activationCount, 1);
  assert.equal(intents[1].intent.restartActivity, false);
  assert.deepEqual(intents[1].snapshot.selection.emphasized, ['region.lgn:R']);

  controller.activate(0, { cueId: null, reason: 'cue' });
  assert.equal(controller.state.activeCueId, null);
  controller.skip();
  assert.equal(intents.at(-1).snapshot.turntable.speedDegPerSec, 0);

  const preCueController = createLessonSceneController({
    scenes: [cueScene, scenes[1]],
    initialIndex: 0,
    initialCueId: 'focus-lgn',
    adapter: { apply(snapshot, intent) { intents.push({ snapshot, intent }); return snapshot; } },
  });
  const priorLength = intents.length;
  preCueController.setReady();
  assert.equal(preCueController.state.activeCueId, 'focus-lgn');
  assert.deepEqual(intents[priorLength].snapshot.selection.emphasized, ['region.lgn:R']);
  assert.throws(
    () => createLessonSceneController({ scenes: [cueScene, scenes[1]], initialIndex: 0, initialCueId: 'missing', adapter: fakeAdapter().adapter }),
    RangeError,
  );
});

test('controller tracks activeStepId for storyboarded cues without restarting activity', () => {
  const intents = [];
  const stepScene = {
    id: 'step-scene',
    title: 'Step Scene',
    snapshot: normalizeSceneSnapshot({ ...MINIMAL_SCENE, id: 'step-scene' }, TEST_CATALOG),
    cues: [
      {
        id: 'tour',
        label: 'Two-step tour',
        snapshot: normalizeSceneSnapshot({
          ...MINIMAL_SCENE,
          id: 'step-scene',
          selection: { selected: null, emphasized: ['pathway.anterior'], strength: 1 },
        }, TEST_CATALOG),
        steps: [
          {
            id: 'step-1',
            label: 'Step 1',
            snapshot: normalizeSceneSnapshot({
              ...MINIMAL_SCENE,
              id: 'step-scene',
              selection: { selected: null, emphasized: ['region.lgn:L'], strength: 0.9 },
            }, TEST_CATALOG),
          },
          {
            id: 'step-2',
            label: 'Step 2',
            snapshot: normalizeSceneSnapshot({
              ...MINIMAL_SCENE,
              id: 'step-scene',
              selection: { selected: null, emphasized: ['region.lgn:R'], strength: 0.9 },
            }, TEST_CATALOG),
          },
        ],
      },
      {
        id: 'flat',
        label: 'Flat cue',
        snapshot: normalizeSceneSnapshot({
          ...MINIMAL_SCENE,
          id: 'step-scene',
          selection: { selected: null, emphasized: ['tract.ilf:R'], strength: 0.8 },
        }, TEST_CATALOG),
      },
    ],
  };

  const controller = createLessonSceneController({
    scenes: [stepScene, scenes[1]],
    adapter: { apply(snapshot, intent) { intents.push({ snapshot, intent }); return snapshot; } },
  });
  controller.setReady();
  assert.equal(controller.state.activeStepId, null);

  // Activating a cue with steps and stepId=null defaults to steps[0].id
  controller.activate(0, { cueId: 'tour', reason: 'cue' });
  assert.equal(controller.state.activeCueId, 'tour');
  assert.equal(controller.state.activeStepId, 'step-1');
  assert.deepEqual(intents.at(-1).snapshot.selection.emphasized, ['region.lgn:L']);
  assert.equal(intents.at(-1).intent.restartActivity, false);

  // Switching to step-2 updates snapshot without restarting activity or bumping activationCount
  controller.activate(0, { cueId: 'tour', stepId: 'step-2', reason: 'step' });
  assert.equal(controller.state.activeStepId, 'step-2');
  assert.equal(controller.state.activationCount, 1);
  assert.deepEqual(intents.at(-1).snapshot.selection.emphasized, ['region.lgn:R']);
  assert.equal(intents.at(-1).intent.restartActivity, false);

  // Switching to a flat cue clears activeStepId
  controller.activate(0, { cueId: 'flat', reason: 'cue' });
  assert.equal(controller.state.activeCueId, 'flat');
  assert.equal(controller.state.activeStepId, null);
  assert.deepEqual(intents.at(-1).snapshot.selection.emphasized, ['tract.ilf:R']);

  // Invalid stepId / step without cue reject with RangeError
  assert.throws(() => controller.activate(0, { cueId: 'tour', stepId: 'missing' }), RangeError);
  assert.throws(() => controller.activate(0, { cueId: null, stepId: 'step-1' }), RangeError);
  assert.throws(() => controller.activate(0, { cueId: 'flat', stepId: 'step-1' }), RangeError);

  // initialStepId and restore with activeStepId work
  const preStep = createLessonSceneController({
    scenes: [stepScene, scenes[1]],
    initialIndex: 0,
    initialCueId: 'tour',
    initialStepId: 'step-2',
    adapter: fakeAdapter().adapter,
  });
  assert.equal(preStep.state.activeStepId, 'step-2');
  preStep.setReady();
  preStep.restore(stepScene.cues[0].steps[0].snapshot, {
    activeIndex: 0,
    activeCueId: 'tour',
    activeStepId: 'step-1',
  });
  assert.equal(preStep.state.activeStepId, 'step-1');
});

test('setReducedMotion with apply=false updates state without calling adapter.apply', () => {
  const fake = fakeAdapter();
  const controller = createLessonSceneController({
    scenes,
    adapter: fake.adapter,
    reducedMotion: false,
  });
  controller.setReady();
  assert.equal(fake.applied.length, 1);

  controller.setReducedMotion(true, { apply: false });
  assert.equal(controller.state.reducedMotion, true);
  assert.equal(controller.state.lastReason, 'motion-preference');
  assert.equal(fake.applied.length, 1);

  controller.setReducedMotion(false, { apply: false });
  assert.equal(controller.state.reducedMotion, false);
  assert.equal(fake.applied.length, 1);
});
