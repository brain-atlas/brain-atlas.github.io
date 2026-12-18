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
  assert.match(paused.summaryText, /illustrative order, settled.*~60–170 ms/);

  const reduced = sampleChronometricCascade(CASCADE, 1200, { active: true, reducedMotion: true });
  assert.equal(reduced.active, false);
  assert.deepEqual(reduced.targetFactors, {});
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

  // Midpoint between stage 1 (0.30) and stage 2 (0.88) = phase 0.59 -> t = 2360 ms: VOF bridge swells
  const bridgeMid = sampleChronometricCascade(CASCADE, 2360);
  assert.ok(bridgeMid.targetFactors['tract.vof:R'] > 1.7);

  // Stage 2 (~170 ms) sits at phase 0.88 -> t = 3520 ms; wraps across cycles identically
  const late = sampleChronometricCascade(CASCADE, 3520);
  const wrapped = sampleChronometricCascade(CASCADE, 3520 + CASCADE.cycleMs * 2);
  assert.equal(late.activeStageIndex, 2);
  assert.match(late.summaryText, /~170 ms · FFA holistic integration/);
  assert.ok(late.targetFactors['region.fg4:R'] > late.targetFactors['region.v1:R']);
  assert.deepEqual(wrapped, late);

  // Brief cycle reset beat at phase 0.97 -> t = 3880 ms
  const reset = sampleChronometricCascade(CASCADE, 3880);
  assert.equal(reset.activeStageIndex, -1);
  assert.match(reset.summaryText, /cycle reset/);
});
