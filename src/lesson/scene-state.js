import { getCatalogIndex } from './catalog.js';
import { createDiagnostic, throwContractDiagnostics } from './diagnostics.js';
import { validateSceneDirective } from './schemas.js';

export const SCENE_SNAPSHOT_VERSION = 5;

const DEFAULT_TRANSITION = Object.freeze({ kind: 'instant', durationMs: 0 });
const DEFAULT_CONTEXT_OPACITY = 0.14;
const CANONICAL_SNAPSHOT_CATALOGS = new WeakMap();

export function splitEntityHemiRef(ref) {
  if (typeof ref !== 'string') return { entityId: '', hemi: null };
  if (ref.endsWith(':L') || ref.endsWith(':R')) {
    return { entityId: ref.slice(0, -2), hemi: ref.slice(-1) };
  }
  return { entityId: ref, hemi: null };
}

function brandCanonicalSnapshot(snapshot, catalog) {
  if (catalog && typeof catalog === 'object' && Object.isFrozen(catalog)) {
    let validatedCatalogs = CANONICAL_SNAPSHOT_CATALOGS.get(snapshot);
    if (!validatedCatalogs) {
      validatedCatalogs = new WeakSet();
      CANONICAL_SNAPSHOT_CATALOGS.set(snapshot, validatedCatalogs);
    }
    validatedCatalogs.add(catalog);
  }
  return snapshot;
}

export function deepFreeze(value) {
  if (value === null || typeof value !== 'object' || Object.isFrozen(value)) return value;
  for (const child of Object.values(value)) deepFreeze(child);
  return Object.freeze(value);
}

function compareCodeUnit(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function ownGet(record, key) {
  return record && typeof key === 'string' && Object.hasOwn(record, key) ? record[key] : undefined;
}

function escapePointer(segment) {
  return String(segment).replaceAll('~', '~0').replaceAll('/', '~1');
}

function sortedUnique(values = []) {
  return [...new Set(values)].sort(compareCodeUnit);
}

function compareFibreFilterRule(a, b) {
  if (a.target !== b.target) {
    if (a.target === null) return -1;
    if (b.target === null) return 1;
    return compareCodeUnit(a.target, b.target);
  }
  return compareCodeUnit(a.mode, b.mode)
    || compareCodeUnit(JSON.stringify(a.setA), JSON.stringify(b.setA))
    || compareCodeUnit(JSON.stringify(a.setB), JSON.stringify(b.setB));
}

function normalizeFibreFilterRules(rules = []) {
  return rules
    .map((rule) => ({
      target: rule.target ?? null,
      mode: rule.mode,
      setA: sortedUnique(rule.setA),
      setB: sortedUnique(rule.setB),
    }))
    .sort(compareFibreFilterRule);
}

function normalizedContextOpacity(value) {
  if (value === undefined) return DEFAULT_CONTEXT_OPACITY;
  return value === 0 ? 0 : value;
}

function hasInvalidFibreFilterSets(mode, setA, setB) {
  return mode === 'all'
    ? setA.length > 0 || setB.length > 0
    : mode === 'touches-any' || mode === 'connects-within'
      ? !setA.length || setB.length > 0
      : !setA.length || !setB.length;
}

function isValidFibreFilterTarget(target, catalog) {
  return target === null
    || target === 'layer.swm'
    || (target.startsWith('tract.') && Boolean(ownGet(catalog.entitiesById, target)));
}

function normalizedFibreFilterState(value, catalog) {
  if (value === undefined) return {
    preset: null,
    mode: 'all',
    setA: [],
    setB: [],
    display: 'isolate',
    contextOpacity: DEFAULT_CONTEXT_OPACITY,
    combine: 'or',
    rules: [],
  };
  if (typeof value === 'string') {
    const preset = ownGet(catalog.fibreFilterPresetsById, value);
    return preset ? {
      preset: value,
      mode: preset.query.mode,
      setA: sortedUnique(preset.query.setA),
      setB: sortedUnique(preset.query.setB),
      display: 'isolate',
      contextOpacity: DEFAULT_CONTEXT_OPACITY,
      combine: 'or',
      rules: [],
    } : null;
  }
  return {
    preset: value.preset,
    mode: value.mode,
    setA: sortedUnique(value.setA),
    setB: sortedUnique(value.setB),
    display: value.display ?? 'isolate',
    contextOpacity: normalizedContextOpacity(value.contextOpacity),
    combine: value.combine ?? 'or',
    rules: normalizeFibreFilterRules(value.rules),
  };
}

function normalizeCascade(cascade = null) {
  if (!cascade) return null;
  return {
    cycleMs: cascade.cycleMs,
    speedNote: cascade.speedNote ?? null,
    stages: cascade.stages.map((stage) => ({
      label: stage.label,
      atMs: stage.atMs,
      targets: sortedUnique(stage.targets),
      bridges: sortedUnique(stage.bridges ?? []),
    })),
  };
}

function normalizeAnnotations(labels = [], markers = [], cascade = null) {
  const normalizedMarkers = markers
    .map((marker) => (
      marker.kind === 'sulcus'
        ? {
          id: marker.id,
          kind: 'sulcus',
          label: marker.label,
          mni: null,
          radiusMm: null,
          pointsMni: marker.pointsMni.map((pt) => [...pt]),
          note: marker.note ?? null,
        }
        : {
          id: marker.id,
          kind: marker.kind,
          label: marker.label,
          mni: [...marker.mni],
          radiusMm: marker.radiusMm ?? (marker.kind === 'landmark' ? 5 : 10),
          pointsMni: null,
          note: marker.note ?? null,
        }
    ))
    .sort((a, b) => compareCodeUnit(a.id, b.id));

  const normalizedLabels = labels
    .map((item) => (
      typeof item === 'string'
        ? { target: item, text: null }
        : { target: item.target, text: item.text ?? null }
    ))
    .sort((a, b) => compareCodeUnit(a.target, b.target));

  return {
    labels: normalizedLabels,
    markers: normalizedMarkers,
    cascade: normalizeCascade(cascade),
  };
}

function semanticDiagnostics(scene, catalog) {
  const diagnostics = [];
  const catalogIndex = getCatalogIndex(catalog);
  const unknownEntity = (id, path) => {
    if (!catalogIndex.entityIds.has(id)) {
      diagnostics.push(createDiagnostic(
        'scene.semantic.unknown-entity',
        `unknown entity ID: ${id}`,
        { path },
      ));
    }
  };

  scene.show.forEach((id, index) => unknownEntity(id, `/show/${index}`));
  for (const id of Object.keys(scene.hemispheres?.entities ?? {})) {
    const path = `/hemispheres/entities/${escapePointer(id)}`;
    unknownEntity(id, path);
    const entity = ownGet(catalog.entitiesById, id);
    if (entity && entity.hemisphereMode !== 'bilateral') {
      diagnostics.push(createDiagnostic(
        'scene.semantic.unsupported-hemisphere-filter',
        `entity does not support independent hemisphere filtering: ${id}`,
        { path },
      ));
    }
  }
  if (scene.selection?.selected) unknownEntity(scene.selection.selected, '/selection/selected');
  scene.selection?.emphasized?.forEach((ref, index) => {
    const path = `/selection/emphasized/${index}`;
    const { entityId, hemi } = splitEntityHemiRef(ref);
    if (!catalogIndex.entityIds.has(entityId)) {
      unknownEntity(entityId, path);
    } else if (hemi) {
      const entity = ownGet(catalog.entitiesById, entityId);
      if (entity && entity.hemisphereMode !== 'bilateral') {
        diagnostics.push(createDiagnostic(
          'scene.semantic.unsupported-hemisphere-filter',
          `entity does not support hemisphere-qualified selection: ${ref}`,
          { path },
        ));
      }
    }
  });

  const markerIds = new Set();
  (scene.markers ?? []).forEach((marker, index) => {
    const path = `/markers/${index}/id`;
    if (markerIds.has(marker.id)) {
      diagnostics.push(createDiagnostic(
        'scene.semantic.duplicate-marker-id',
        `duplicate marker ID: ${marker.id}`,
        { path },
      ));
    } else if (catalogIndex.entityIds.has(marker.id) || catalogIndex.inspectableIds.has(marker.id)) {
      diagnostics.push(createDiagnostic(
        'scene.semantic.marker-id-collision',
        `marker ID collides with catalog entity or inspectable: ${marker.id}`,
        { path },
      ));
    }
    markerIds.add(marker.id);
  });

  const labelTargets = new Set();
  (scene.labels ?? []).forEach((item, index) => {
    const target = typeof item === 'string' ? item : item.target;
    const path = typeof item === 'string' ? `/labels/${index}` : `/labels/${index}/target`;
    if (labelTargets.has(target)) {
      diagnostics.push(createDiagnostic(
        'scene.semantic.duplicate-label-target',
        `duplicate label target: ${target}`,
        { path },
      ));
    }
    labelTargets.add(target);
    const { entityId, hemi } = splitEntityHemiRef(target);
    if (hemi) {
      if (!catalogIndex.entityIds.has(entityId)) {
        diagnostics.push(createDiagnostic(
          'scene.semantic.unknown-label-target',
          `unknown label target: ${target}`,
          { path },
        ));
      } else if (ownGet(catalog.entitiesById, entityId)?.hemisphereMode !== 'bilateral') {
        diagnostics.push(createDiagnostic(
          'scene.semantic.unsupported-hemisphere-filter',
          `label target does not support hemisphere qualification: ${target}`,
          { path },
        ));
      }
    } else if (
      !catalogIndex.entityIds.has(target)
      && !catalogIndex.inspectableIds.has(target)
      && !markerIds.has(target)
    ) {
      diagnostics.push(createDiagnostic(
        'scene.semantic.unknown-label-target',
        `unknown label target: ${target}`,
        { path },
      ));
    }
  });

  if (scene.cascade) {
    scene.cascade.stages.forEach((stage, stageIndex) => {
      if (stageIndex > 0 && stage.atMs < scene.cascade.stages[stageIndex - 1].atMs) {
        diagnostics.push(createDiagnostic(
          'scene.semantic.cascade-order',
          `cascade stage latency (${stage.atMs} ms) must not precede previous stage (${scene.cascade.stages[stageIndex - 1].atMs} ms)`,
          { path: `/cascade/stages/${stageIndex}/atMs` },
        ));
      }
      for (const [listKey, refs] of [['targets', stage.targets], ['bridges', stage.bridges ?? []]]) {
        refs.forEach((ref, refIndex) => {
          const path = `/cascade/stages/${stageIndex}/${listKey}/${refIndex}`;
          const { entityId, hemi } = splitEntityHemiRef(ref);
          if (hemi) {
            if (!catalogIndex.entityIds.has(entityId)) {
              diagnostics.push(createDiagnostic(
                'scene.semantic.unknown-cascade-target',
                `unknown cascade target: ${ref}`,
                { path },
              ));
            } else if (ownGet(catalog.entitiesById, entityId)?.hemisphereMode !== 'bilateral') {
              diagnostics.push(createDiagnostic(
                'scene.semantic.unsupported-hemisphere-filter',
                `cascade target does not support hemisphere qualification: ${ref}`,
                { path },
              ));
            }
          } else if (
            !catalogIndex.entityIds.has(ref)
            && !catalogIndex.inspectableIds.has(ref)
            && !markerIds.has(ref)
          ) {
            diagnostics.push(createDiagnostic(
              'scene.semantic.unknown-cascade-target',
              `unknown cascade target: ${ref}`,
              { path },
            ));
          }
        });
      }
    });
  }

  const fibreFilter = scene.fibreFilter;
  const presetId = typeof fibreFilter === 'string' ? fibreFilter : fibreFilter?.preset;
  if (presetId && !catalogIndex.fibreFilterPresetIds.has(presetId)) {
    diagnostics.push(createDiagnostic(
      'scene.semantic.unknown-fibre-filter-preset',
      `unknown fibre filter preset: ${presetId}`,
      { path: '/fibreFilter' },
    ));
  }
  if (fibreFilter && typeof fibreFilter === 'object') {
    for (const setName of ['setA', 'setB']) {
      fibreFilter[setName].forEach((selector, index) => {
        if (!catalogIndex.fibreFilterSelectorIds.has(selector)) {
          diagnostics.push(createDiagnostic(
            'scene.semantic.unknown-fibre-filter-selector',
            `unknown fibre filter selector: ${selector}`,
            { path: `/fibreFilter/${setName}/${index}` },
          ));
        }
      });
    }
    const invalidSets = hasInvalidFibreFilterSets(fibreFilter.mode, fibreFilter.setA, fibreFilter.setB);
    if (invalidSets) {
      diagnostics.push(createDiagnostic(
        'scene.semantic.invalid-fibre-filter-query',
        `invalid selector sets for fibre filter mode: ${fibreFilter.mode}`,
        { path: '/fibreFilter' },
      ));
    }
    const rules = Array.isArray(fibreFilter.rules) ? fibreFilter.rules : [];
    rules.forEach((rule, ruleIndex) => {
      const rulePath = `/fibreFilter/rules/${ruleIndex}`;
      const target = rule.target ?? null;
      if (!isValidFibreFilterTarget(target, catalog)) {
        diagnostics.push(createDiagnostic(
          'scene.semantic.invalid-fibre-filter-target',
          `invalid fibre filter rule target: ${target}`,
          { path: `${rulePath}/target` },
        ));
      }
      for (const setName of ['setA', 'setB']) {
        rule[setName].forEach((selector, index) => {
          if (!catalogIndex.fibreFilterSelectorIds.has(selector)) {
            diagnostics.push(createDiagnostic(
              'scene.semantic.unknown-fibre-filter-selector',
              `unknown fibre filter selector: ${selector}`,
              { path: `${rulePath}/${setName}/${index}` },
            ));
          }
        });
      }
      if (hasInvalidFibreFilterSets(rule.mode, rule.setA, rule.setB)) {
        diagnostics.push(createDiagnostic(
          'scene.semantic.invalid-fibre-filter-query',
          `invalid selector sets for fibre filter mode: ${rule.mode}`,
          { path: rulePath },
        ));
      }
    });
    if (rules.length > 0) {
      if (presetId) {
        diagnostics.push(createDiagnostic(
          'scene.semantic.fibre-filter-preset-mismatch',
          `fibre filter state with rules cannot specify preset: ${presetId}`,
          { path: '/fibreFilter' },
        ));
      }
      if (!invalidSets && (fibreFilter.mode !== 'all' || fibreFilter.setA.length > 0 || fibreFilter.setB.length > 0)) {
        diagnostics.push(createDiagnostic(
          'scene.semantic.invalid-fibre-filter-query',
          'fibre filter state with rules requires top-level mode "all" with empty setA and setB',
          { path: '/fibreFilter' },
        ));
      }
    } else if (presetId && ownGet(catalog.fibreFilterPresetsById, presetId)) {
      const preset = ownGet(catalog.fibreFilterPresetsById, presetId);
      const queryMatches = fibreFilter.mode === preset.query.mode
        && JSON.stringify(sortedUnique(fibreFilter.setA)) === JSON.stringify(sortedUnique(preset.query.setA))
        && JSON.stringify(sortedUnique(fibreFilter.setB)) === JSON.stringify(sortedUnique(preset.query.setB));
      if (!queryMatches) {
        diagnostics.push(createDiagnostic(
          'scene.semantic.fibre-filter-preset-mismatch',
          `fibre filter state differs from preset: ${presetId}`,
          { path: '/fibreFilter' },
        ));
      }
    }
  }

  if (!catalogIndex.visualIds.has(scene.visual)) {
    diagnostics.push(createDiagnostic(
      'scene.semantic.unknown-visual',
      `unknown visual ID: ${scene.visual}`,
      { path: '/visual' },
    ));
  }
  if (typeof scene.camera === 'string' && !ownGet(catalog.cameraPresets, scene.camera)) {
    diagnostics.push(createDiagnostic(
      'scene.semantic.unknown-camera',
      `unknown camera preset: ${scene.camera}`,
      { path: '/camera' },
    ));
  }
  return diagnostics;
}

function normalizeCamera(camera, catalog) {
  const source = typeof camera === 'string' ? ownGet(catalog.cameraPresets, camera) : camera;
  return {
    position: [...source.position],
    target: [...source.target],
    transition: {
      ...DEFAULT_TRANSITION,
      ...(source.transition ?? {}),
    },
  };
}

function normalizeEntityHemispheres(entities = {}) {
  return Object.fromEntries(
    Object.entries(entities)
      .sort(([a], [b]) => compareCodeUnit(a, b))
      .map(([id, state]) => [id, { L: state.L, R: state.R }]),
  );
}

export function normalizeSceneSnapshot(scene, catalog) {
  const schemaDiagnostics = validateSceneDirective(scene);
  throwContractDiagnostics('scene directive is invalid', schemaDiagnostics);
  throwContractDiagnostics('scene directive contains unknown references', semanticDiagnostics(scene, catalog));

  const rawTurntableSpeed = scene.turntable?.speedDegPerSec ?? 0;
  const turntableSpeed = scene.controls.mode === 'explore' ? 0 : rawTurntableSpeed;

  const snapshot = {
    schemaVersion: SCENE_SNAPSHOT_VERSION,
    camera: normalizeCamera(scene.camera, catalog),
    visibility: {
      entities: sortedUnique(scene.show),
    },
    hemispheres: {
      global: {
        L: scene.hemispheres?.global?.L ?? true,
        R: scene.hemispheres?.global?.R ?? true,
      },
      entities: normalizeEntityHemispheres(scene.hemispheres?.entities),
    },
    fibreFilter: normalizedFibreFilterState(scene.fibreFilter, catalog),
    cutaway: { position: scene.cutaway ?? 0 },
    material: { tissueOpacity: scene.tissueOpacity ?? 0.16 },
    playback: {
      playing: scene.playback?.playing ?? true,
      speed: scene.playback?.speed ?? 70,
      settled: scene.playback?.settled ?? false,
    },
    selection: {
      selected: scene.selection?.selected ?? null,
      emphasized: sortedUnique(scene.selection?.emphasized),
      subparts: sortedUnique(scene.selection?.subparts),
      strength: scene.selection?.strength ?? 1,
    },
    visual: {
      id: scene.visual,
      layout: scene.layout,
    },
    controlPolicy: {
      mode: scene.controls.mode,
    },
    annotations: normalizeAnnotations(scene.labels, scene.markers, scene.cascade),
    turntable: {
      speedDegPerSec: turntableSpeed === 0 ? 0 : turntableSpeed,
    },
  };
  return brandCanonicalSnapshot(deepFreeze(snapshot), catalog);
}

const CANONICAL_KEYS = [
  'schemaVersion', 'camera', 'visibility', 'hemispheres', 'fibreFilter', 'cutaway', 'material',
  'playback', 'selection', 'visual', 'controlPolicy', 'annotations', 'turntable',
];

function exactKeys(value, expected) {
  return value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).sort().join('\0') === [...expected].sort().join('\0');
}

function validCanonicalCascade(cascade) {
  if (cascade === null) return true;
  if (!exactKeys(cascade, ['cycleMs', 'speedNote', 'stages'])) return false;
  if (typeof cascade.cycleMs !== 'number' || (cascade.speedNote !== null && typeof cascade.speedNote !== 'string')) {
    return false;
  }
  if (!Array.isArray(cascade.stages) || cascade.stages.length < 2) return false;
  for (const stage of cascade.stages) {
    if (!exactKeys(stage, ['label', 'atMs', 'targets', 'bridges'])) return false;
    if (typeof stage.label !== 'string' || typeof stage.atMs !== 'number') return false;
    if (!Array.isArray(stage.targets) || stage.targets.length < 1 || !Array.isArray(stage.bridges)) return false;
    if (stage.targets.some((id) => typeof id !== 'string') || stage.bridges.some((id) => typeof id !== 'string')) {
      return false;
    }
  }
  return true;
}

function validCanonicalAnnotations(annotations) {
  if (!exactKeys(annotations, ['labels', 'markers', 'cascade'])) return false;
  if (!Array.isArray(annotations.labels) || !Array.isArray(annotations.markers)) return false;
  if (!validCanonicalCascade(annotations.cascade)) return false;
  for (const label of annotations.labels) {
    if (!exactKeys(label, ['target', 'text'])) return false;
    if (typeof label.target !== 'string') return false;
    if (label.text !== null && typeof label.text !== 'string') return false;
  }
  for (const marker of annotations.markers) {
    if (!exactKeys(marker, ['id', 'kind', 'label', 'mni', 'radiusMm', 'pointsMni', 'note'])) return false;
    if (marker.note !== null && typeof marker.note !== 'string') return false;
    if (marker.kind === 'sulcus') {
      if (marker.mni !== null || marker.radiusMm !== null || !Array.isArray(marker.pointsMni)) return false;
    } else if (['lesion', 'locus', 'landmark'].includes(marker.kind)) {
      if (marker.pointsMni !== null || !Array.isArray(marker.mni) || typeof marker.radiusMm !== 'number') return false;
    } else {
      return false;
    }
  }
  return true;
}

export function cascadeToDirective(cascade = null) {
  if (!cascade) return null;
  return {
    cycleMs: cascade.cycleMs,
    ...(cascade.speedNote !== null ? { speedNote: cascade.speedNote } : {}),
    stages: cascade.stages.map((stage) => ({
      label: stage.label,
      atMs: stage.atMs,
      targets: [...stage.targets],
      bridges: [...stage.bridges],
    })),
  };
}

export function markersToDirective(markers = []) {
  return markers.map((marker) => (
    marker.kind === 'sulcus'
      ? {
        id: marker.id,
        kind: 'sulcus',
        label: marker.label,
        pointsMni: structuredClone(marker.pointsMni),
        ...(marker.note !== null ? { note: marker.note } : {}),
      }
      : {
        id: marker.id,
        kind: marker.kind,
        label: marker.label,
        mni: structuredClone(marker.mni),
        radiusMm: marker.radiusMm,
        ...(marker.note !== null ? { note: marker.note } : {}),
      }
  ));
}

export function labelsToDirective(labels = []) {
  return labels.map((label) => (
    label.text === null
      ? label.target
      : { target: label.target, text: label.text }
  ));
}

function validCanonicalFibreFilter(fibreFilter) {
  if (!exactKeys(fibreFilter, ['preset', 'mode', 'setA', 'setB', 'display', 'contextOpacity', 'combine', 'rules'])) {
    return false;
  }
  if (!Array.isArray(fibreFilter.rules)) return false;
  return fibreFilter.rules.every((rule) => exactKeys(rule, ['target', 'mode', 'setA', 'setB']));
}

export function normalizeCanonicalSnapshot(snapshot, catalog) {
  if (snapshot && typeof snapshot === 'object' && Object.isFrozen(snapshot)
    && catalog && typeof catalog === 'object' && Object.isFrozen(catalog)
    && CANONICAL_SNAPSHOT_CATALOGS.get(snapshot)?.has(catalog)) {
    return snapshot;
  }
  const validShape = exactKeys(snapshot, CANONICAL_KEYS) &&
    snapshot.schemaVersion === SCENE_SNAPSHOT_VERSION &&
    exactKeys(snapshot.camera, ['position', 'target', 'transition']) &&
    exactKeys(snapshot.camera.transition, ['kind', 'durationMs']) &&
    exactKeys(snapshot.visibility, ['entities']) &&
    exactKeys(snapshot.hemispheres, ['global', 'entities']) &&
    exactKeys(snapshot.hemispheres.global, ['L', 'R']) &&
    validCanonicalFibreFilter(snapshot.fibreFilter) &&
    exactKeys(snapshot.cutaway, ['position']) &&
    exactKeys(snapshot.material, ['tissueOpacity']) &&
    exactKeys(snapshot.playback, ['playing', 'speed', 'settled']) &&
    exactKeys(snapshot.selection, ['selected', 'emphasized', 'subparts', 'strength']) &&
    exactKeys(snapshot.visual, ['id', 'layout']) &&
    exactKeys(snapshot.controlPolicy, ['mode']) &&
    validCanonicalAnnotations(snapshot.annotations) &&
    exactKeys(snapshot.turntable, ['speedDegPerSec']) &&
    (snapshot.controlPolicy.mode !== 'explore' || snapshot.turntable.speedDegPerSec === 0);

  throwContractDiagnostics('canonical scene snapshot is invalid', validShape ? [] : [
    createDiagnostic(
      'scene.snapshot.invalid-shape',
      'snapshot must contain exactly the canonical scene-state fields',
    ),
  ]);

  return normalizeSceneSnapshot({
    id: 'snapshot',
    visual: snapshot.visual.id,
    camera: structuredClone(snapshot.camera),
    show: structuredClone(snapshot.visibility.entities),
    hemispheres: structuredClone(snapshot.hemispheres),
    fibreFilter: structuredClone(snapshot.fibreFilter),
    cutaway: snapshot.cutaway.position,
    tissueOpacity: snapshot.material.tissueOpacity,
    playback: structuredClone(snapshot.playback),
    selection: structuredClone(snapshot.selection),
    labels: labelsToDirective(snapshot.annotations.labels),
    markers: markersToDirective(snapshot.annotations.markers),
    cascade: cascadeToDirective(snapshot.annotations.cascade),
    turntable: structuredClone(snapshot.turntable),
    controls: { mode: snapshot.controlPolicy.mode },
    layout: snapshot.visual.layout,
  }, catalog);
}

export function serializeSceneSnapshot(snapshot) {
  return JSON.stringify(snapshot);
}
