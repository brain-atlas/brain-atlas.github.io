import { createDiagnostic, throwContractDiagnostics } from './diagnostics.js';
import {
  normalizeCanonicalSnapshot,
  serializeSceneSnapshot,
} from './scene-state.js';

export const RENDERER_BINDING_ORDER = Object.freeze([
  'setCamera',
  'setVisibility',
  'setHemispheres',
  'setFibreFilter',
  'setCutaway',
  'setMaterial',
  'setPlayback',
  'setSelection',
  'setVisual',
  'setControlPolicy',
  'setAnnotations',
  'setTurntable',
]);

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function samePrimitiveArray(raw, canonical) {
  if (!Array.isArray(raw) || raw.length !== canonical.length) return false;
  for (let i = 0; i < canonical.length; i++) {
    if (raw[i] !== canonical[i]) return false;
  }
  return true;
}

function sameHemisphereEntities(raw, canonical) {
  if (!isPlainObject(raw)) return false;
  const keys = Object.keys(canonical);
  if (Object.keys(raw).length !== keys.length) return false;
  for (const key of keys) {
    if (!Object.hasOwn(raw, key)) return false;
    const rawEntry = raw[key];
    const canEntry = canonical[key];
    if (!isPlainObject(rawEntry) || Object.keys(rawEntry).length !== 2) return false;
    if (rawEntry.L !== canEntry.L || rawEntry.R !== canEntry.R) return false;
  }
  return true;
}

function sameCascade(raw, canonical) {
  if (canonical === null) return raw === null;
  if (!isPlainObject(raw) || Object.keys(raw).length !== 3) return false;
  if (raw.cycleMs !== canonical.cycleMs || raw.speedNote !== canonical.speedNote) return false;
  if (!Array.isArray(raw.stages) || raw.stages.length !== canonical.stages.length) return false;
  for (let i = 0; i < canonical.stages.length; i++) {
    const a = raw.stages[i];
    const b = canonical.stages[i];
    if (!isPlainObject(a) || Object.keys(a).length !== 4) return false;
    if (a.label !== b.label || a.atMs !== b.atMs) return false;
    if (!samePrimitiveArray(a.targets, b.targets) || !samePrimitiveArray(a.bridges, b.bridges)) return false;
  }
  return true;
}

function sameAnnotations(raw, canonical) {
  if (!isPlainObject(raw) || Object.keys(raw).length !== 3) return false;
  if (!Array.isArray(raw.labels) || raw.labels.length !== canonical.labels.length) return false;
  if (!Array.isArray(raw.markers) || raw.markers.length !== canonical.markers.length) return false;
  if (!sameCascade(raw.cascade, canonical.cascade)) return false;
  for (let i = 0; i < canonical.labels.length; i++) {
    const a = raw.labels[i];
    const b = canonical.labels[i];
    if (!isPlainObject(a) || Object.keys(a).length !== 2) return false;
    if (a.target !== b.target || a.text !== b.text) return false;
  }
  for (let i = 0; i < canonical.markers.length; i++) {
    const a = raw.markers[i];
    const b = canonical.markers[i];
    if (!isPlainObject(a) || Object.keys(a).length !== 7) return false;
    if (a.id !== b.id || a.kind !== b.kind || a.label !== b.label
      || a.radiusMm !== b.radiusMm || a.note !== b.note) return false;
    if (b.mni === null ? a.mni !== null : !samePrimitiveArray(a.mni, b.mni)) return false;
    if (b.pointsMni === null) {
      if (a.pointsMni !== null) return false;
    } else {
      if (!Array.isArray(a.pointsMni) || a.pointsMni.length !== b.pointsMni.length) return false;
      for (let j = 0; j < b.pointsMni.length; j++) {
        if (!samePrimitiveArray(a.pointsMni[j], b.pointsMni[j])) return false;
      }
    }
  }
  return true;
}

function sameFibreFilterRules(raw, canonical) {
  if (!Array.isArray(raw) || raw.length !== canonical.length) return false;
  for (let i = 0; i < canonical.length; i++) {
    const a = raw[i];
    const b = canonical[i];
    if (!isPlainObject(a) || Object.keys(a).length !== 4) return false;
    if (a.target !== b.target || a.mode !== b.mode) return false;
    if (!samePrimitiveArray(a.setA, b.setA) || !samePrimitiveArray(a.setB, b.setB)) return false;
  }
  return true;
}

function matchesCanonicalSnapshot(raw, canonical) {
  if (raw === canonical) return true;
  if (!isPlainObject(raw) || Object.keys(raw).length !== 13) return false;
  if (raw.schemaVersion !== canonical.schemaVersion) return false;
  const {
    camera,
    visibility,
    hemispheres,
    fibreFilter,
    cutaway,
    material,
    playback,
    selection,
    visual,
    controlPolicy,
    annotations,
    turntable,
  } = raw;
  if (!isPlainObject(camera) || Object.keys(camera).length !== 3) return false;
  if (!samePrimitiveArray(camera.position, canonical.camera.position)) return false;
  if (!samePrimitiveArray(camera.target, canonical.camera.target)) return false;
  if (!isPlainObject(camera.transition) || Object.keys(camera.transition).length !== 2) return false;
  if (camera.transition.kind !== canonical.camera.transition.kind
    || camera.transition.durationMs !== canonical.camera.transition.durationMs) return false;
  if (!isPlainObject(visibility) || Object.keys(visibility).length !== 1) return false;
  if (!samePrimitiveArray(visibility.entities, canonical.visibility.entities)) return false;
  if (!isPlainObject(hemispheres) || Object.keys(hemispheres).length !== 2) return false;
  if (!isPlainObject(hemispheres.global) || Object.keys(hemispheres.global).length !== 2) return false;
  if (hemispheres.global.L !== canonical.hemispheres.global.L
    || hemispheres.global.R !== canonical.hemispheres.global.R) return false;
  if (!sameHemisphereEntities(hemispheres.entities, canonical.hemispheres.entities)) return false;
  if (!isPlainObject(fibreFilter) || Object.keys(fibreFilter).length !== 8) return false;
  if (fibreFilter.preset !== canonical.fibreFilter.preset
    || fibreFilter.mode !== canonical.fibreFilter.mode
    || fibreFilter.display !== canonical.fibreFilter.display
    || fibreFilter.contextOpacity !== canonical.fibreFilter.contextOpacity
    || fibreFilter.combine !== canonical.fibreFilter.combine
    || !samePrimitiveArray(fibreFilter.setA, canonical.fibreFilter.setA)
    || !samePrimitiveArray(fibreFilter.setB, canonical.fibreFilter.setB)
    || !sameFibreFilterRules(fibreFilter.rules, canonical.fibreFilter.rules)) return false;
  if (!isPlainObject(cutaway) || Object.keys(cutaway).length !== 1
    || cutaway.position !== canonical.cutaway.position) return false;
  if (!isPlainObject(material) || Object.keys(material).length !== 1
    || material.tissueOpacity !== canonical.material.tissueOpacity) return false;
  if (!isPlainObject(playback) || Object.keys(playback).length !== 3
    || playback.playing !== canonical.playback.playing
    || playback.speed !== canonical.playback.speed
    || playback.settled !== canonical.playback.settled) return false;
  if (!isPlainObject(selection) || Object.keys(selection).length !== 4
    || selection.selected !== canonical.selection.selected
    || selection.strength !== canonical.selection.strength
    || !samePrimitiveArray(selection.emphasized, canonical.selection.emphasized)
    || !samePrimitiveArray(selection.subparts, canonical.selection.subparts)) return false;
  if (!isPlainObject(visual) || Object.keys(visual).length !== 2
    || visual.id !== canonical.visual.id
    || visual.layout !== canonical.visual.layout) return false;
  if (!isPlainObject(controlPolicy) || Object.keys(controlPolicy).length !== 1
    || controlPolicy.mode !== canonical.controlPolicy.mode) return false;
  if (!sameAnnotations(annotations, canonical.annotations)) return false;
  if (!isPlainObject(turntable) || Object.keys(turntable).length !== 1
    || turntable.speedDegPerSec !== canonical.turntable.speedDegPerSec) return false;
  return true;
}

export function createRendererAdapter(bindings, catalog) {
  const required = [...RENDERER_BINDING_ORDER, 'capture'];
  const diagnostics = required
    .filter((name) => typeof bindings?.[name] !== 'function')
    .map((name) => createDiagnostic(
      'renderer.adapter.missing-binding',
      `renderer adapter requires binding: ${name}`,
      { path: `/${name}` },
    ));
  throwContractDiagnostics('renderer adapter bindings are incomplete', diagnostics);

  let lastApplied = null;

  function capture() {
    const raw = bindings.capture();
    if (lastApplied && Object.isFrozen(catalog) && matchesCanonicalSnapshot(raw, lastApplied)) {
      return lastApplied;
    }
    return normalizeCanonicalSnapshot(raw, catalog);
  }

  function apply(snapshot) {
    const next = normalizeCanonicalSnapshot(snapshot, catalog);
    bindings.setCamera(next.camera);
    bindings.setVisibility(next.visibility);
    bindings.setHemispheres(next.hemispheres);
    bindings.setFibreFilter(next.fibreFilter);
    bindings.setCutaway(next.cutaway);
    bindings.setMaterial(next.material);
    bindings.setPlayback(next.playback);
    bindings.setSelection(next.selection);
    bindings.setVisual(next.visual);
    bindings.setControlPolicy(next.controlPolicy);
    bindings.setAnnotations(next.annotations);
    bindings.setTurntable(next.turntable);

    const rawCaptured = bindings.capture();
    if (matchesCanonicalSnapshot(rawCaptured, next)) {
      lastApplied = next;
      return next;
    }
    const captured = normalizeCanonicalSnapshot(rawCaptured, catalog);
    if (serializeSceneSnapshot(captured) !== serializeSceneSnapshot(next)) {
      throwContractDiagnostics('renderer did not apply the complete scene snapshot', [
        createDiagnostic(
          'renderer.adapter.capture-mismatch',
          'captured renderer state differs from the requested snapshot',
        ),
      ]);
    }
    lastApplied = captured;
    return captured;
  }

  return Object.freeze({ apply, capture });
}
