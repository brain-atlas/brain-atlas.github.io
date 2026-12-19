import assert from 'node:assert/strict';
import test from 'node:test';
import { parseDocument } from 'yaml';

import { formatCameraPoseYaml } from '../src/ui/camera-pose.js';

test('formatCameraPoseYaml emits canonical Schema v2 YAML rounded to 1 decimal and normalizes -0', () => {
  const yamlText = formatCameraPoseYaml({
    position: [-0.04, 12.36, -145.67],
    target: [0, -0.01, 42.14],
  });
  assert.equal(
    yamlText,
    'camera:\n  position: [0, 12.4, -145.7]\n  target: [0, 0, 42.1]',
  );

  const doc = parseDocument(yamlText);
  assert.deepEqual(doc.errors, []);
  const parsed = doc.toJS();
  assert.deepEqual(parsed, {
    camera: {
      position: [0, 12.4, -145.7],
      target: [0, 0, 42.1],
    },
  });
  assert.equal(Array.isArray(parsed.camera.position), true);
  assert.equal(parsed.camera.position.length, 3);
  assert.equal(Array.isArray(parsed.camera.target), true);
  assert.equal(parsed.camera.target.length, 3);
  for (const n of [...parsed.camera.position, ...parsed.camera.target]) {
    assert.equal(typeof n, 'number');
    assert.equal(Number.isFinite(n), true);
    assert.equal(Object.is(n, -0), false);
  }
});

test('formatCameraPoseYaml throws TypeError for invalid vectors or non-finite components', () => {
  assert.throws(() => formatCameraPoseYaml(), TypeError);
  assert.throws(() => formatCameraPoseYaml({ position: [1, 2], target: [0, 0, 0] }), TypeError);
  assert.throws(() => formatCameraPoseYaml({ position: [1, 2, 3], target: [0, 0, 0, 0] }), TypeError);
  assert.throws(() => formatCameraPoseYaml({ position: [1, Number.NaN, 3], target: [0, 0, 0] }), TypeError);
  assert.throws(() => formatCameraPoseYaml({ position: [1, 2, 3], target: [Number.POSITIVE_INFINITY, 0, 0] }), TypeError);
  assert.throws(() => formatCameraPoseYaml({ position: ['1', 2, 3], target: [0, 0, 0] }), TypeError);
  assert.throws(() => formatCameraPoseYaml({ position: 'home', target: [0, 0, 0] }), TypeError);
  // Sparse arrays and rounding overflow
  // eslint-disable-next-line no-sparse-arrays
  assert.throws(() => formatCameraPoseYaml({ position: [1, , 3], target: [0, 0, 0] }), TypeError);
  // eslint-disable-next-line no-sparse-arrays
  assert.throws(() => formatCameraPoseYaml({ position: [1, 2, 3], target: [, 0, 0] }), TypeError);
  assert.throws(() => formatCameraPoseYaml({ position: [Number.MAX_VALUE, 0, 0], target: [0, 0, 0] }), TypeError);
  assert.throws(() => formatCameraPoseYaml({ position: [0, 0, 0], target: [0, -Number.MAX_VALUE, 0] }), TypeError);
});
