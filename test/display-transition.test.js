import assert from 'node:assert/strict';
import test from 'node:test';

import {
  createDisplayTransition,
  sampleDisplayTransition,
} from '../src/ui/display-transition.js';

test('display transition interpolates cutaway, tissue opacity, markers, and selection smoothly', () => {
  const transition = createDisplayTransition({
    from: {
      cutawayPosition: 0,
      tissueOpacity: 0.1,
      markerOpacity: 0,
      selectionFactors: { 'region.fg4:R': 1, 'region.fg2:R': 0.45 },
    },
    to: {
      cutawayPosition: 40,
      tissueOpacity: 0.2,
      markerOpacity: 1,
      selectionFactors: { 'region.fg4:R': 1.6, 'region.fg2:R': 1.2 },
    },
    startTime: 100,
    durationMs: 400,
  });

  const start = sampleDisplayTransition(transition, 100);
  assert.equal(start.cutawayPosition, 0);
  assert.equal(start.markerOpacity, 0);
  assert.equal(start.done, false);

  const mid = sampleDisplayTransition(transition, 300);
  assert.equal(mid.cutawayPosition, 20);
  assert.ok(Math.abs(mid.tissueOpacity - 0.15) < 1e-6);
  assert.equal(mid.markerOpacity, 0.5);
  assert.ok(Math.abs(mid.selectionFactors['region.fg4:R'] - 1.3) < 1e-6);
  assert.equal(mid.done, false);

  const end = sampleDisplayTransition(transition, 500);
  assert.equal(end.cutawayPosition, 40);
  assert.equal(end.tissueOpacity, 0.2);
  assert.equal(end.markerOpacity, 1);
  assert.equal(end.selectionFactors['region.fg4:R'], 1.6);
  assert.equal(end.selectionFactors['region.fg2:R'], 1.2);
  assert.equal(end.done, true);
});

test('display transition respects reduced motion and unchanged no-op shortcuts', () => {
  const reduced = createDisplayTransition({
    from: { cutawayPosition: 0, tissueOpacity: 0.1, markerOpacity: 0, selectionFactors: {} },
    to: { cutawayPosition: 50, tissueOpacity: 0.2, markerOpacity: 1, selectionFactors: {} },
    startTime: 0,
    durationMs: 500,
    reducedMotion: true,
  });
  assert.equal(reduced.durationMs, 0);
  assert.equal(sampleDisplayTransition(reduced, 0).cutawayPosition, 50);

  const unchanged = createDisplayTransition({
    from: { cutawayPosition: 10, tissueOpacity: 0.14, markerOpacity: 1, selectionFactors: { 'region.v1:R': 1 } },
    to: { cutawayPosition: 10, tissueOpacity: 0.14, markerOpacity: 1, selectionFactors: {} },
    startTime: 0,
    durationMs: 500,
  });
  assert.equal(unchanged.durationMs, 0);
  assert.equal(sampleDisplayTransition(unchanged, 0).done, true);
});
