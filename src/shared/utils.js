/**
 * Shared zero-dependency pure utility helpers used across lesson, UI, and LLM modules.
 *
 * Pure JS only: no eval/new Function, no DOM/window/document, no web storage,
 * and no Three.js or Wllama imports.
 */

export function deepFreeze(value) {
  if (value === null || typeof value !== 'object' || Object.isFrozen(value)) return value;
  Object.freeze(value);
  for (const child of Object.values(value)) deepFreeze(child);
  return value;
}

export function ownGet(record, key) {
  return record && typeof key === 'string' && Object.hasOwn(record, key) ? record[key] : undefined;
}

export function compareCodeUnit(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function sortedUnique(values = []) {
  return [...new Set(values)].sort(compareCodeUnit);
}

export function escapePointer(segment) {
  return String(segment).replaceAll('~', '~0').replaceAll('/', '~1');
}

export function codePointLength(value) {
  let count = 0;
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < value.length) {
      const next = value.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) i++;
    }
    count++;
  }
  return count;
}

export function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function exactKeys(value, expected) {
  if (!isPlainObject(value)) return false;
  const actual = Object.keys(value).sort(compareCodeUnit);
  const target = [...expected].sort(compareCodeUnit);
  if (actual.length !== target.length) return false;
  for (let i = 0; i < actual.length; i++) {
    if (actual[i] !== target[i]) return false;
  }
  return true;
}

export function splitEntityHemiRef(ref) {
  if (typeof ref !== 'string') return { entityId: '', hemi: null };
  if (ref.endsWith(':L') || ref.endsWith(':R')) {
    return { entityId: ref.slice(0, -2), hemi: ref.slice(-1) };
  }
  return { entityId: ref, hemi: null };
}

export function entityEffectiveHemispheres(snapshot, entity) {
  if (entity.hemisphereMode === 'none') return { L: true, R: true, any: true };
  const global = snapshot?.hemispheres?.global;
  if (typeof global?.L !== 'boolean' || typeof global?.R !== 'boolean') {
    throw new TypeError('complete global hemisphere state (boolean L/R) is required');
  }
  if (entity.hemisphereMode === 'global') {
    return { L: global.L, R: global.R, any: global.L || global.R };
  }
  const local = ownGet(snapshot.hemispheres?.entities, entity.id) ?? { L: true, R: true };
  const L = Boolean(global.L && local.L);
  const R = Boolean(global.R && local.R);
  return { L, R, any: L || R };
}
