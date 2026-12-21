import assert from 'node:assert/strict';
import test from 'node:test';

import {
  resolveSnappedMeshAnchorMni,
  snapAnchorToPositionArray,
} from '../src/renderer/anchor-snap.js';

test('C-shaped concave ring snaps empty-space centroid onto an actual ring vertex', () => {
  // Semi-circle / C-shaped arc in the XY plane of radius 10 centered at (0, 0, 0).
  // Mean centroid lies in empty space near (6.37, 0, 0), far from the shell at radius 10.
  const vertices = [];
  const steps = 12;
  for (let i = 0; i <= steps; i++) {
    const theta = -Math.PI * 0.45 + (Math.PI * 0.9 * i) / steps;
    vertices.push(10 * Math.cos(theta), 10 * Math.sin(theta), 2);
  }
  const centroid = [6.37, 0, 2];
  const snapped = snapAnchorToPositionArray(vertices, centroid);

  // Must match one of the actual ring vertices exactly.
  let matched = false;
  for (let i = 0; i < vertices.length; i += 3) {
    if (
      snapped[0] === vertices[i]
      && snapped[1] === vertices[i + 1]
      && snapped[2] === vertices[i + 2]
    ) {
      matched = true;
      break;
    }
  }
  assert.equal(matched, true);
  // Closest point on the arc to (6.37, 0, 2) is at theta = 0 -> (10, 0, 2).
  assert.ok(Math.abs(snapped[0] - 10) < 1e-9);
  assert.ok(Math.abs(snapped[1]) < 1e-9);
  assert.equal(snapped[2], 2);
});

test('Float32Array positions are supported and preserve exact Float32 vertex values', () => {
  const positions = new Float32Array([
    10.25, -4.5, 1.75,
    2.1, 3.2, 4.3,
    -8.0, 12.0, -3.5,
  ]);
  const snapped = snapAnchorToPositionArray(positions, [2.0, 3.0, 4.0]);
  assert.deepEqual(snapped, [positions[3], positions[4], positions[5]]);
});

test('non-finite vertices are skipped during snapping', () => {
  const positions = [
    NaN, 0, 0,
    Infinity, 0, 0,
    0, -Infinity, 0,
    5, 5, 5,
  ];
  assert.deepEqual(snapAnchorToPositionArray(positions, [0, 0, 0]), [5, 5, 5]);
});

test('all non-finite or empty/invalid inputs fall back to a copy of targetPoint', () => {
  const target = [1, 2, 3];
  const empty = snapAnchorToPositionArray([], target);
  assert.deepEqual(empty, target);
  assert.notEqual(empty, target);

  assert.deepEqual(snapAnchorToPositionArray(null, target), target);
  assert.deepEqual(snapAnchorToPositionArray([1, 2], target), target);
  assert.deepEqual(snapAnchorToPositionArray([NaN, Infinity, -Infinity], target), target);
  assert.deepEqual(snapAnchorToPositionArray([1, 2, 3], [NaN, 2, 3]), [NaN, 2, 3]);
});

test('resolveSnappedMeshAnchorMni falls back cleanly for null or unloaded meshes', () => {
  const fallback = [14, -72, 8];
  const nullResult = resolveSnappedMeshAnchorMni(null, fallback, new WeakMap());
  assert.deepEqual(nullResult, fallback);
  assert.notEqual(nullResult, fallback);

  assert.deepEqual(resolveSnappedMeshAnchorMni({}, fallback, new WeakMap()), fallback);
  assert.deepEqual(resolveSnappedMeshAnchorMni({ children: [] }, fallback, new WeakMap()), fallback);
  assert.deepEqual(resolveSnappedMeshAnchorMni({ geometry: { attributes: {} } }, fallback, new WeakMap()), fallback);
});

test('resolveSnappedMeshAnchorMni traverses Groups and selects the closest vertex across children', () => {
  const farMesh = {
    geometry: {
      attributes: {
        position: { array: new Float32Array([40, 40, 40, 50, 50, 50]), version: 1 },
      },
    },
  };
  const nearMesh = {
    geometry: {
      attributes: {
        position: { array: new Float32Array([10, 0, 0, 2, 1, 0]), version: 1 },
      },
    },
  };
  const group = { children: [{ children: [farMesh] }, nearMesh] };
  const snapped = resolveSnappedMeshAnchorMni(group, [0, 0, 0], new WeakMap());
  assert.deepEqual(snapped, [2, 1, 0]);
});

test('resolveSnappedMeshAnchorMni reuses WeakMap cache per geometry and invalidates on version or target change', () => {
  const array = new Float32Array([10, 0, 0, 20, 0, 0]);
  const geometry = {
    attributes: {
      position: { array, version: 1 },
    },
  };
  const mesh = { geometry };
  const cache = new WeakMap();

  const first = resolveSnappedMeshAnchorMni(mesh, [9, 0, 0], cache);
  assert.deepEqual(first, [10, 0, 0]);
  const cachedEntry = cache.get(geometry);
  assert.ok(cachedEntry);
  assert.deepEqual(cachedEntry.point, [10, 0, 0]);

  // Mutate buffer WITHOUT bumping version: cached value should be reused.
  array[0] = 99;
  const reused = resolveSnappedMeshAnchorMni(mesh, [9, 0, 0], cache);
  assert.deepEqual(reused, [10, 0, 0]);
  // Returned array must be a copy so callers cannot corrupt the cache.
  reused[0] = -123;
  assert.deepEqual(resolveSnappedMeshAnchorMni(mesh, [9, 0, 0], cache), [10, 0, 0]);

  // Bump version: cache invalidates and picks the new nearest vertex.
  geometry.attributes.position.version = 2;
  const refreshed = resolveSnappedMeshAnchorMni(mesh, [9, 0, 0], cache);
  assert.deepEqual(refreshed, [20, 0, 0]);

  // Different target centroid also invalidates the cached key.
  array[0] = 1;
  geometry.attributes.position.version = 3;
  assert.deepEqual(resolveSnappedMeshAnchorMni(mesh, [0, 0, 0], cache), [1, 0, 0]);
});

test('resolveSnappedMeshAnchorMni skips empty/non-finite sibling meshes and invalidates on attribute replacement', () => {
  const emptyMesh = { geometry: { attributes: { position: { array: new Float32Array([]), version: 0 } } } };
  const nanMesh = { geometry: { attributes: { position: { array: new Float32Array([NaN, NaN, NaN]), version: 0 } } } };
  const validMesh = { geometry: { attributes: { position: { array: new Float32Array([3, 4, 0]), version: 0 } } } };
  const cache = new WeakMap();

  assert.deepEqual(
    resolveSnappedMeshAnchorMni({ children: [emptyMesh, nanMesh, validMesh] }, [0, 0, 0], cache),
    [3, 4, 0],
  );

  // Replacing geometry.attributes.position at version 0 invalidates cache entry.
  validMesh.geometry.attributes.position = { array: new Float32Array([1, 2, 0]), version: 0 };
  assert.deepEqual(resolveSnappedMeshAnchorMni(validMesh, [0, 0, 0], cache), [1, 2, 0]);
});
