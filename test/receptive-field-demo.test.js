import test from 'node:test';
import assert from 'node:assert/strict';

import { evaluateReceptiveField } from '../src/ui/receptive-field-demo.js';

test('evaluateReceptiveField models darkness tonic baseline and freezes returned state', () => {
  const onDark = evaluateReceptiveField({ cellType: 'on-center', stimulus: 'spot', levelPct: 0 });
  const offDark = evaluateReceptiveField({ cellType: 'off-center', stimulus: 'spot', levelPct: 0 });
  assert.equal(onDark.ratePct, 35);
  assert.equal(offDark.ratePct, 35);
  assert.equal(onDark.centerLit, 0);
  assert.equal(onDark.surroundLit, 0);
  assert.equal(Object.isFrozen(onDark), true);
  assert.equal(Object.isFrozen(onDark.spikeTicks), true);
});

test('evaluateReceptiveField peaks on-center and suppresses off-center on a spot inside the center', () => {
  const onSpot = evaluateReceptiveField({ cellType: 'on-center', stimulus: 'spot', levelPct: 38 });
  const offSpot = evaluateReceptiveField({ cellType: 'off-center', stimulus: 'spot', levelPct: 38 });
  assert.equal(onSpot.ratePct >= 95, true);
  assert.equal(offSpot.ratePct <= 5, true);
  assert.ok(onSpot.centerLit > onSpot.surroundLit);
});

test('evaluateReceptiveField cancels uniform full-field illumination via surround antagonism', () => {
  const onFull = evaluateReceptiveField({ cellType: 'on-center', stimulus: 'spot', levelPct: 100 });
  const offFull = evaluateReceptiveField({ cellType: 'off-center', stimulus: 'spot', levelPct: 100 });
  assert.ok(onFull.ratePct < 50 && onFull.ratePct > 30);
  assert.ok(offFull.ratePct < 35);
  assert.ok(Math.abs(onFull.netDrive) < 0.2);
  assert.ok(Math.abs(offFull.netDrive) < 0.2);
});

test('evaluateReceptiveField responds strongly to an edge crossing center without flooding surround', () => {
  const onEdge = evaluateReceptiveField({ cellType: 'on-center', stimulus: 'edge', levelPct: 69 });
  const offEdge = evaluateReceptiveField({ cellType: 'off-center', stimulus: 'edge', levelPct: 69 });
  assert.ok(onEdge.ratePct > evaluateReceptiveField({ cellType: 'on-center', stimulus: 'spot', levelPct: 100 }).ratePct);
  assert.notEqual(onEdge.ratePct, offEdge.ratePct);
});

test('evaluateReceptiveField distinguishes center dominance from surround dominance under ON- and OFF-center polarity', () => {
  const onCenterSpot = evaluateReceptiveField({ cellType: 'on-center', stimulus: 'spot', levelPct: 25 });
  assert.ok(onCenterSpot.centerLit > 0.4 && onCenterSpot.surroundLit === 0);
  assert.equal(onCenterSpot.stateLabel, 'Center dominant · elevated firing');

  const offCenterSpot = evaluateReceptiveField({ cellType: 'off-center', stimulus: 'spot', levelPct: 25 });
  assert.ok(offCenterSpot.centerLit > 0.4 && offCenterSpot.surroundLit === 0);
  assert.equal(offCenterSpot.stateLabel, 'Center dominant · suppressed firing');

  const onSurroundEdge = evaluateReceptiveField({ cellType: 'on-center', stimulus: 'edge', levelPct: 31 });
  assert.equal(onSurroundEdge.centerLit, 0);
  assert.ok(onSurroundEdge.netDrive <= -0.25);
  assert.equal(onSurroundEdge.stateLabel, 'Edge contrast · asymmetric inhibition');

  const offSurroundEdge = evaluateReceptiveField({ cellType: 'off-center', stimulus: 'edge', levelPct: 31 });
  assert.equal(offSurroundEdge.centerLit, 0);
  assert.ok(offSurroundEdge.netDrive >= 0.25);
  assert.equal(offSurroundEdge.stateLabel, 'Edge contrast · asymmetric excitation');
});

test('evaluateReceptiveField throws RangeError on invalid cellType or stimulus', () => {
  assert.throws(() => evaluateReceptiveField({ cellType: 'bipolar', stimulus: 'spot', levelPct: 38 }), RangeError);
  assert.throws(() => evaluateReceptiveField({ cellType: 'on-center', stimulus: 'grating', levelPct: 38 }), RangeError);
});
