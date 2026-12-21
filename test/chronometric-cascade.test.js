import assert from 'node:assert/strict';
import test from 'node:test';

import { sampleChronometricCascade } from '../src/ui/chronometric-cascade.js';

const CASCADE = {
  cycleMs: 4000,
  speedNote: null,
  stages: [
    { label: 'V1 & V2 onset', atMs: 60, targets: ['region.v1:R'], bridges: ['layer.swm'] },
    { label: 'OFA part encoding', atMs: 90, targets: ['region.loa:R'], bridges: ['tract.vof:R'] },
    { label: 'FFA holistic integration', atMs: 170, targets: ['region.fg4:R'], bridges: [] },
  ],
};

test('chronometric cascade settles cleanly when null, paused, or reduced-motion', () => {
  assert.equal(sampleChronometricCascade(null, 500).active, false);
  assert.equal(sampleChronometricCascade({ cycleMs: 2000, stages: [] }, 500).summaryText, '');

  const paused = sampleChronometricCascade(CASCADE, 1200, { active: false });
  assert.equal(paused.active, false);
  assert.deepEqual(paused.targetFactors, {});
  assert.deepEqual(paused.bridgeTransits, []);
  assert.deepEqual(paused.regionWaves, []);
  assert.equal(Object.isFrozen(paused.bridgeTransits), true);
  assert.equal(Object.isFrozen(paused.regionWaves), true);
  assert.match(paused.summaryText, /illustrative order, settled.*~60–170 ms/);

  const reduced = sampleChronometricCascade(CASCADE, 1200, { active: true, reducedMotion: true });
  assert.equal(reduced.active, false);
  assert.deepEqual(reduced.targetFactors, {});
  assert.deepEqual(reduced.bridgeTransits, []);
  assert.deepEqual(reduced.regionWaves, []);
  assert.equal(Object.isFrozen(reduced.bridgeTransits), true);
  assert.equal(Object.isFrozen(reduced.regionWaves), true);
});

test('chronometric cascade computes actual slowdown multiplier, respects speedScale, and handles zero span', () => {
  // 0.8 * 4000 ms / (170 - 60 ms) = 29.09 -> ~29× slowed
  const defaultSpeed = sampleChronometricCascade(CASCADE, 320);
  assert.match(defaultSpeed.summaryText, /~29× slowed/);

  const fasterPlayback = sampleChronometricCascade(CASCADE, 320, { speedScale: 2 });
  assert.match(fasterPlayback.summaryText, /~15× slowed/);

  const coincident = sampleChronometricCascade({
    cycleMs: 3600,
    speedNote: null,
    stages: [
      { label: 'A', atMs: 100, targets: ['region.v1:R'] },
      { label: 'B', atMs: 100, targets: ['region.loa:R'] },
    ],
  }, 500);
  assert.match(coincident.summaryText, /order only · not to scale/);

  const customNote = sampleChronometricCascade({ ...CASCADE, speedNote: 'custom note' }, 320);
  assert.match(customNote.summaryText, /custom note/);
});

test('chronometric cascade waves through cortical stages and inter-stage bridges in latency order', () => {
  // Stage 0 (~60 ms) sits at phase 0.08 -> t = 320 ms
  const early = sampleChronometricCascade(CASCADE, 320);
  assert.equal(early.active, true);
  assert.equal(early.activeStageIndex, 0);
  assert.match(early.summaryText, /~60 ms · V1 & V2 onset/);
  assert.ok(early.targetFactors['region.v1:R'] > early.targetFactors['region.fg4:R']);
  // Gentler cortical Fresnel rim swell (0.84 + 0.72 * env) peaks around 1.56
  assert.ok(early.targetFactors['region.v1:R'] > 1.5 && early.targetFactors['region.v1:R'] <= 1.561);
  assert.equal(Object.isFrozen(early.bridgeTransits), true);
  assert.equal(Object.isFrozen(early.regionWaves), true);
  assert.equal(early.regionWaves.length, 3);
  assert.equal(early.bridgeTransits.length, 2);
  assert.equal(Object.isFrozen(early.bridgeTransits[0]), true);
  assert.equal(Object.isFrozen(early.regionWaves[0]), true);
  const v1Wave = early.regionWaves.find((w) => w.targetRef === 'region.v1:R');
  assert.ok(v1Wave);
  assert.ok(Math.abs(v1Wave.progress - 0.5) < 1e-6);
  assert.ok(v1Wave.intensity > 0.99);

  // Midpoint between stage 1 (≈0.2982) and stage 2 (0.88) = phase ≈0.5891 (t = 2360 ms -> progress ≈0.5016)
  const bridgeMid = sampleChronometricCascade(CASCADE, 2360);
  assert.ok(bridgeMid.targetFactors['tract.vof:R'] > 1.7);
  const vofTransit = bridgeMid.bridgeTransits.find((b) => b.bridgeRef === 'tract.vof:R');
  assert.ok(vofTransit);
  assert.equal(vofTransit.fromStageIndex, 1);
  assert.equal(vofTransit.toStageIndex, 2);
  assert.ok(Math.abs(vofTransit.progress - 0.5) < 0.005);
  assert.ok(vofTransit.intensity > 0.99);
  const swmTransitAtVof = bridgeMid.bridgeTransits.find((b) => b.bridgeRef === 'layer.swm');
  assert.equal(swmTransitAtVof.progress, 1);
  assert.equal(swmTransitAtVof.intensity, 0);

  // Stage 2 (~170 ms) sits at phase 0.88 -> t = 3520 ms; wraps across cycles identically
  const late = sampleChronometricCascade(CASCADE, 3520);
  const wrapped = sampleChronometricCascade(CASCADE, 3520 + CASCADE.cycleMs * 2);
  assert.equal(late.activeStageIndex, 2);
  assert.match(late.summaryText, /~170 ms · FFA holistic integration/);
  assert.ok(late.targetFactors['region.fg4:R'] > late.targetFactors['region.v1:R']);
  assert.deepEqual(wrapped, late);

  // Wrap tail at phase 0.97 -> t = 3880 ms holds final stage cleanly (no "cycle reset" flash)
  const tail = sampleChronometricCascade(CASCADE, 3880);
  assert.equal(tail.activeStageIndex, 2);
  assert.equal(tail.completed, false);
  assert.match(tail.summaryText, /~170 ms · FFA holistic integration/);
  assert.doesNotMatch(tail.summaryText, /cycle reset/i);
  assert.deepEqual(tail.activeTargets, ['region.fg4:R']);
  assert.deepEqual(tail.activeBridges, []);
  assert.equal(Object.isFrozen(tail.stagePositions), true);
  assert.equal(Object.isFrozen(tail.activeTargets), true);
  assert.equal(Object.isFrozen(tail.activeBridges), true);
  assert.equal(tail.stagePositions.length, 3);

  // Sweep full cycle to confirm "cycle reset" never appears and wave/transit bounds hold
  for (let t = 0; t <= CASCADE.cycleMs; t += 100) {
    const sample = sampleChronometricCascade(CASCADE, t);
    assert.doesNotMatch(sample.summaryText, /cycle reset/i);
    assert.ok(sample.activeStageIndex >= 0 && sample.activeStageIndex < CASCADE.stages.length);
    for (const transit of sample.bridgeTransits) {
      assert.ok(transit.progress >= 0 && transit.progress <= 1);
      assert.ok(transit.intensity >= 0 && transit.intensity <= 1);
    }
    for (const wave of sample.regionWaves) {
      assert.ok(wave.progress >= 0 && wave.progress <= 1);
      assert.ok(wave.intensity >= 0 && wave.intensity <= 1);
    }
  }
});

test('chronometric cascade supports once, manual, and stageIndexOverride modes', () => {
  // once mode mid-run
  const onceMid = sampleChronometricCascade(CASCADE, 320, { mode: 'once' });
  assert.equal(onceMid.active, true);
  assert.equal(onceMid.activeStageIndex, 0);
  assert.equal(onceMid.completed, false);
  assert.deepEqual(onceMid.activeTargets, ['region.v1:R']);
  assert.deepEqual(onceMid.activeBridges, ['layer.swm']);
  assert.doesNotMatch(onceMid.summaryText, /· complete/);

  // once mode clamps at final stage with completed: true and suffix
  const onceDone = sampleChronometricCascade(CASCADE, CASCADE.cycleMs + 500, { mode: 'once' });
  assert.equal(onceDone.active, true);
  assert.equal(onceDone.activeStageIndex, 2);
  assert.equal(onceDone.completed, true);
  assert.match(onceDone.summaryText, /~170 ms · FFA holistic integration · complete$/);
  assert.equal(onceDone.phase, onceDone.stagePositions[2]);

  // manual mode holds stage 0 cleanly without auto-advancing
  const manualDefault = sampleChronometricCascade(CASCADE, 3500, { mode: 'manual' });
  assert.equal(manualDefault.active, true);
  assert.equal(manualDefault.activeStageIndex, 0);
  assert.equal(manualDefault.phase, manualDefault.stagePositions[0]);
  assert.equal(manualDefault.completed, false);
  assert.ok(manualDefault.targetFactors['region.v1:R'] > manualDefault.targetFactors['region.fg4:R']);

  // stageIndexOverride holds the requested stage even if reducedMotion/paused
  const overridden = sampleChronometricCascade(CASCADE, 0, {
    mode: 'manual',
    active: false,
    reducedMotion: true,
    stageIndexOverride: 1,
  });
  assert.equal(overridden.active, true);
  assert.equal(overridden.activeStageIndex, 1);
  assert.equal(overridden.phase, overridden.stagePositions[1]);
  assert.deepEqual(overridden.activeTargets, ['region.loa:R']);
  assert.deepEqual(overridden.activeBridges, ['tract.vof:R']);
  assert.ok(overridden.targetFactors['region.loa:R'] > overridden.targetFactors['region.v1:R']);
  assert.equal(overridden.regionWaves.length, 3);
  assert.equal(overridden.bridgeTransits.length, 2);
  const loaWave = overridden.regionWaves.find((w) => w.targetRef === 'region.loa:R');
  assert.ok(Math.abs(loaWave.progress - 0.5) < 1e-6);
  assert.ok(loaWave.intensity > 0.99);
});
