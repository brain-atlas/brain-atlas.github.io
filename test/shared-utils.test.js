import assert from 'node:assert/strict';
import test from 'node:test';

import {
  codePointLength,
  compareCodeUnit,
  deepFreeze,
  entityEffectiveHemispheres,
  escapePointer,
  exactKeys,
  isPlainObject,
  ownGet,
  sortedUnique,
  splitEntityHemiRef,
} from '../src/shared/utils.js';

test('deepFreeze freezes nested plain structures and terminates cleanly on cycles', () => {
  assert.equal(deepFreeze(null), null);
  assert.equal(deepFreeze(undefined), undefined);
  assert.equal(deepFreeze(42), 42);
  assert.equal(deepFreeze('abc'), 'abc');

  const preFrozen = Object.freeze({ nested: { mutable: true } });
  const cyclic = { name: 'root', items: [], preFrozen };
  cyclic.self = cyclic;
  cyclic.items.push(cyclic);

  assert.equal(deepFreeze(cyclic), cyclic);
  assert.equal(Object.isFrozen(cyclic), true);
  assert.equal(Object.isFrozen(cyclic.items), true);
  // Already-frozen objects short-circuit cleanly without recursing.
  assert.equal(Object.isFrozen(preFrozen.nested), false);
});

test('ownGet blocks inherited prototype keys and preserves falsy own values', () => {
  assert.equal(ownGet({}, 'constructor'), undefined);
  assert.equal(ownGet({}, '__proto__'), undefined);
  assert.equal(ownGet({}, 'toString'), undefined);
  assert.equal(ownGet({ a: false, b: 0, c: '' }, 'a'), false);
  assert.equal(ownGet({ a: false, b: 0, c: '' }, 'b'), 0);
  assert.equal(ownGet({ a: false, b: 0, c: '' }, 'c'), '');
  assert.equal(ownGet(Object.assign(Object.create(null), { k: 'ok' }), 'k'), 'ok');
  assert.equal(ownGet(null, 'k'), undefined);
  assert.equal(ownGet({ k: 1 }, 123), undefined);
});

test('compareCodeUnit and sortedUnique sort deterministically by UTF-16 code unit', () => {
  assert.equal(compareCodeUnit('a', 'b'), -1);
  assert.equal(compareCodeUnit('b', 'a'), 1);
  assert.equal(compareCodeUnit('a', 'a'), 0);
  assert.deepEqual(sortedUnique(['z', 'a', 'A', 'z', 'ä']), ['A', 'a', 'z', 'ä']);
  assert.deepEqual(sortedUnique(), []);
});

test('escapePointer escapes RFC 6901 tilde and slash tokens', () => {
  assert.equal(escapePointer('~/~'), '~0~1~0');
  assert.equal(escapePointer('plain'), 'plain');
  assert.equal(escapePointer(42), '42');
});

test('codePointLength counts surrogate pairs as one and lone surrogates individually', () => {
  assert.equal(codePointLength(''), 0);
  assert.equal(codePointLength('abc'), 3);
  assert.equal(codePointLength('😀'), 1);
  assert.equal(codePointLength('\ud800'), 1);
  assert.equal(codePointLength('\udc00'), 1);
  assert.equal(codePointLength('a\ud800\ud800\udc00\udc00'), 4);
  assert.equal(codePointLength('\udc00\ud800'), 2);
});

test('isPlainObject accepts plain and null-prototype objects only', () => {
  assert.equal(isPlainObject({}), true);
  assert.equal(isPlainObject(Object.create(null)), true);
  assert.equal(isPlainObject(null), false);
  assert.equal(isPlainObject([]), false);
  assert.equal(isPlainObject(new Date()), false);
  assert.equal(isPlainObject(new (class Foo {})()), false);
});

test('exactKeys enforces plain objects, rejects delimiter collisions, and rejects duplicates', () => {
  assert.equal(exactKeys({ b: 2, a: 1 }, ['a', 'b']), true);
  assert.equal(exactKeys(Object.assign(Object.create(null), { a: 1, b: 2 }), ['b', 'a']), true);
  assert.equal(exactKeys({ 'a,b': 1 }, ['a', 'b']), false);
  assert.equal(exactKeys({ 'a\0b': 1 }, ['a', 'b']), false);
  assert.equal(exactKeys({ a: 1, b: 1 }, ['a', 'a']), false);
  assert.equal(exactKeys({ a: 1 }, ['a', 'b']), false);
  assert.equal(exactKeys(new Date(), []), false);
  assert.equal(exactKeys(new (class Bar { a = 1; })(), ['a']), false);
  assert.equal(exactKeys([], []), false);
});

test('splitEntityHemiRef parses :L and :R suffixes accurately', () => {
  assert.deepEqual(splitEntityHemiRef('region.v1:L'), { entityId: 'region.v1', hemi: 'L' });
  assert.deepEqual(splitEntityHemiRef('region.v1:R'), { entityId: 'region.v1', hemi: 'R' });
  assert.deepEqual(splitEntityHemiRef('region.v1'), { entityId: 'region.v1', hemi: null });
  assert.deepEqual(splitEntityHemiRef(':L'), { entityId: '', hemi: 'L' });
  assert.deepEqual(splitEntityHemiRef(':R'), { entityId: '', hemi: 'R' });
  assert.deepEqual(splitEntityHemiRef('region.v1:X'), { entityId: 'region.v1:X', hemi: null });
  assert.deepEqual(splitEntityHemiRef(null), { entityId: '', hemi: null });
});

test('entityEffectiveHemispheres computes exact truth table and throws on malformed global state', () => {
  assert.deepEqual(
    entityEffectiveHemispheres({}, { id: 'layer.cortex', hemisphereMode: 'none' }),
    { L: true, R: true, any: true },
  );

  for (const mode of ['global', 'bilateral']) {
    for (const badGlobal of [undefined, null, {}, { L: true, R: 0 }, { L: 'true', R: false }]) {
      assert.throws(
        () => entityEffectiveHemispheres(
          { hemispheres: { global: badGlobal } },
          { id: 'region.v1', hemisphereMode: mode },
        ),
        TypeError,
      );
    }
  }

  // Global mode ignores per-entity overrides.
  assert.deepEqual(
    entityEffectiveHemispheres(
      { hemispheres: { global: { L: true, R: false }, entities: { 'tract.ilf': { L: false, R: true } } } },
      { id: 'tract.ilf', hemisphereMode: 'global' },
    ),
    { L: true, R: false, any: true },
  );

  // Bilateral mode ANDs global with own-key per-entity entry (missing defaults to L+R true).
  assert.deepEqual(
    entityEffectiveHemispheres(
      { hemispheres: { global: { L: true, R: true } } },
      { id: 'constructor', hemisphereMode: 'bilateral' },
    ),
    { L: true, R: true, any: true },
  );
  assert.deepEqual(
    entityEffectiveHemispheres(
      { hemispheres: { global: { L: true, R: false }, entities: { 'region.v1': { L: false, R: true } } } },
      { id: 'region.v1', hemisphereMode: 'bilateral' },
    ),
    { L: false, R: false, any: false },
  );
  assert.deepEqual(
    entityEffectiveHemispheres(
      { hemispheres: { global: { L: true, R: true }, entities: { 'region.v1': { L: false, R: true } } } },
      { id: 'region.v1', hemisphereMode: 'bilateral' },
    ),
    { L: false, R: true, any: true },
  );
});
