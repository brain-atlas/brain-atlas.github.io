import { createDiagnostic, throwContractDiagnostics } from './diagnostics.js';
import { deepFreeze } from './scene-state.js';
import {
  validateEntityCatalog,
  validateFidelityCatalog,
  validateFibreFilterPresetCatalog,
} from './schemas.js';

const CATALOG_INDEX_CACHE = new WeakMap();

function canCacheCatalogIndex(catalog) {
  return Object.isFrozen(catalog)
    && (!catalog.entityIds || Object.isFrozen(catalog.entityIds))
    && (!catalog.fidelityIds || Object.isFrozen(catalog.fidelityIds))
    && (!catalog.visualIds || Object.isFrozen(catalog.visualIds))
    && (!catalog.cameraPresets || Object.isFrozen(catalog.cameraPresets))
    && (!catalog.inspectableIds || Object.isFrozen(catalog.inspectableIds))
    && (!catalog.fibreFilterPresetIds || Object.isFrozen(catalog.fibreFilterPresetIds))
    && (!catalog.fibreFilterSelectorIds || Object.isFrozen(catalog.fibreFilterSelectorIds));
}

function buildCatalogIndex(catalog) {
  return Object.freeze({
    entityIds: new Set(catalog?.entityIds ?? []),
    fidelityIds: new Set(catalog?.fidelityIds ?? []),
    visualIds: new Set(catalog?.visualIds ?? []),
    cameraIds: new Set(catalog?.cameraPresets ? Object.keys(catalog.cameraPresets) : []),
    inspectableIds: new Set(catalog?.inspectableIds ?? []),
    fibreFilterPresetIds: new Set(catalog?.fibreFilterPresetIds ?? []),
    fibreFilterSelectorIds: new Set(catalog?.fibreFilterSelectorIds ?? []),
  });
}

export function getCatalogIndex(catalog) {
  if (!catalog || typeof catalog !== 'object') return buildCatalogIndex(null);
  if (canCacheCatalogIndex(catalog)) {
    let index = CATALOG_INDEX_CACHE.get(catalog);
    if (!index) {
      index = buildCatalogIndex(catalog);
      CATALOG_INDEX_CACHE.set(catalog, index);
    }
    return index;
  }
  return buildCatalogIndex(catalog);
}

const EMPTY_FIBRE_FILTER_PRESETS = Object.freeze({
  schemaVersion: 1,
  specialSelectors: Object.freeze([
    Object.freeze({
      id: 'endpoint.unknown',
      label: 'Unknown endpoint',
      description: 'Endpoint without a supported region assignment.',
    }),
    Object.freeze({
      id: 'endpoint.ambiguous',
      label: 'Ambiguous endpoint',
      description: 'Endpoint with an ambiguous region assignment.',
    }),
  ]),
  presets: Object.freeze([]),
});

function duplicateDiagnostics(records, scope) {
  const diagnostics = [];
  const seen = new Set();
  const roots = { entity: 'entities', fidelity: 'records', inspectable: 'inspectables' };
  records.forEach((record, index) => {
    if (seen.has(record.id)) {
      diagnostics.push(createDiagnostic(
        `catalog.semantic.duplicate-${scope}`,
        `duplicate ${scope} ID: ${record.id}`,
        { path: `/${roots[scope]}/${index}/id` },
      ));
    }
    seen.add(record.id);
  });
  return diagnostics;
}

function semanticDiagnostics(entityManifest, fidelityManifest, fibreFilterManifest, filterRegionEntityIds) {
  const diagnostics = [
    ...duplicateDiagnostics(entityManifest.entities, 'entity'),
    ...duplicateDiagnostics(entityManifest.inspectables, 'inspectable'),
    ...duplicateDiagnostics(fidelityManifest.records, 'fidelity'),
  ];
  const fidelityIds = new Set(fidelityManifest.records.map(({ id }) => id));
  const entityById = new Map(entityManifest.entities.map((entity) => [entity.id, entity]));
  const inspectableIds = new Set(entityManifest.inspectables.map(({ id }) => id));
  const rendererBindings = new Set();
  const inspectableBindings = new Set();
  const undirectedPairs = new Set();
  const regionEntityIds = filterRegionEntityIds ?? new Set(
    entityManifest.entities.filter(({ type }) => type === 'region').map(({ id }) => id),
  );
  const expectedSpecialSelectors = ['endpoint.unknown', 'endpoint.ambiguous'];
  const specialSelectorIds = fibreFilterManifest.specialSelectors.map(({ id }) => id);
  if (specialSelectorIds.join('\0') !== expectedSpecialSelectors.join('\0')) {
    diagnostics.push(createDiagnostic(
      'catalog.semantic.fibre-filter-special-selectors',
      'fibre endpoint special selectors must be endpoint.unknown then endpoint.ambiguous',
      { path: '/specialSelectors' },
    ));
  }
  const allowedFibreSelectors = new Set([...regionEntityIds, ...expectedSpecialSelectors]);
  const presetIds = new Set();
  fibreFilterManifest.presets.forEach((preset, presetIndex) => {
    const presetPath = `/presets/${presetIndex}`;
    if (presetIds.has(preset.id)) {
      diagnostics.push(createDiagnostic(
        'catalog.semantic.duplicate-fibre-filter-preset',
        `duplicate fibre filter preset ID: ${preset.id}`,
        { path: `${presetPath}/id` },
      ));
    }
    presetIds.add(preset.id);
    for (const setName of ['setA', 'setB']) {
      preset.query[setName].forEach((selector, selectorIndex) => {
        if (!allowedFibreSelectors.has(selector)) {
          diagnostics.push(createDiagnostic(
            'catalog.semantic.unknown-fibre-filter-selector',
            `unknown fibre filter selector: ${selector}`,
            { path: `${presetPath}/query/${setName}/${selectorIndex}` },
          ));
        }
      });
    }
    const { mode, setA, setB } = preset.query;
    const invalidSets = mode === 'all' ? setA.length || setB.length
      : mode === 'touches-any' || mode === 'connects-within' ? !setA.length || setB.length
        : !setA.length || !setB.length;
    if (invalidSets) {
      diagnostics.push(createDiagnostic(
        'catalog.semantic.invalid-fibre-filter-query',
        `fibre filter preset ${preset.id} has invalid selector sets for ${mode}`,
        { path: `${presetPath}/query` },
      ));
    }
  });

  entityManifest.entities.forEach((entity, index) => {
    if (!fidelityIds.has(entity.fidelity)) {
      diagnostics.push(createDiagnostic(
        'catalog.semantic.unknown-fidelity',
        `unknown fidelity ID: ${entity.fidelity}`,
        { path: `/entities/${index}/fidelity` },
      ));
    }
    const expectedKind = ['region', 'tract'].includes(entity.type) ? entity.type : 'layer';
    if (entity.renderer.kind !== expectedKind) {
      diagnostics.push(createDiagnostic(
        'catalog.semantic.renderer-kind',
        `${entity.type} entities require renderer kind ${expectedKind}`,
        { path: `/entities/${index}/renderer/kind` },
      ));
    }
    const binding = `${entity.renderer.kind}:${entity.renderer.id}`;
    if (rendererBindings.has(binding)) {
      diagnostics.push(createDiagnostic(
        'catalog.semantic.duplicate-renderer-binding',
        `duplicate renderer binding: ${binding}`,
        { path: `/entities/${index}/renderer` },
      ));
    }
    rendererBindings.add(binding);
  });

  entityManifest.inspectables.forEach((inspectable, index) => {
    const owner = entityById.get(inspectable.entity);
    if (!owner) {
      diagnostics.push(createDiagnostic(
        'catalog.semantic.unknown-inspectable-owner',
        `unknown inspectable owner entity: ${inspectable.entity}`,
        { path: `/inspectables/${index}/entity` },
      ));
    }
    if (inspectable.id === inspectable.entity && owner && (
      inspectable.renderer.kind !== owner.renderer.kind || inspectable.renderer.id !== owner.renderer.id
    )) {
      diagnostics.push(createDiagnostic(
        'catalog.semantic.inspectable-renderer-drift',
        `inspectable ${inspectable.id} must reuse its entity renderer binding`,
        { path: `/inspectables/${index}/renderer` },
      ));
    }
    if (inspectable.id !== inspectable.entity && inspectable.renderer.kind !== 'landmark') {
      diagnostics.push(createDiagnostic(
        'catalog.semantic.inspectable-child-kind',
        `selection-only inspectable ${inspectable.id} requires renderer kind landmark`,
        { path: `/inspectables/${index}/renderer/kind` },
      ));
    }
    const binding = `${inspectable.renderer.kind}:${inspectable.renderer.id}`;
    if (inspectableBindings.has(binding)) {
      diagnostics.push(createDiagnostic(
        'catalog.semantic.duplicate-inspectable-binding',
        `duplicate inspectable renderer binding: ${binding}`,
        { path: `/inspectables/${index}/renderer` },
      ));
    }
    inspectableBindings.add(binding);
    const localTargets = new Set();
    inspectable.relationships.forEach((relationship, relationshipIndex) => {
      const path = `/inspectables/${index}/relationships/${relationshipIndex}/target`;
      if (relationship.target === inspectable.id) {
        diagnostics.push(createDiagnostic(
          'catalog.semantic.inspectable-self-relationship',
          `inspectable relationship cannot target itself: ${inspectable.id}`,
          { path },
        ));
      } else if (!inspectableIds.has(relationship.target)) {
        diagnostics.push(createDiagnostic(
          'catalog.semantic.unknown-inspectable-target',
          `unknown inspectable relationship target: ${relationship.target}`,
          { path },
        ));
      }
      if (localTargets.has(relationship.target)) {
        diagnostics.push(createDiagnostic(
          'catalog.semantic.duplicate-inspectable-relationship',
          `duplicate inspectable relationship: ${inspectable.id} -> ${relationship.target}`,
          { path },
        ));
      }
      localTargets.add(relationship.target);
      if (relationship.direction === 'undirected' && inspectableIds.has(relationship.target)) {
        const pair = [inspectable.id, relationship.target].sort().join('\u0000');
        if (undirectedPairs.has(pair)) {
          diagnostics.push(createDiagnostic(
            'catalog.semantic.duplicate-undirected-relationship',
            `undirected relationship must be authored once: ${inspectable.id} / ${relationship.target}`,
            { path },
          ));
        }
        undirectedPairs.add(pair);
      }
    });
  });
  return diagnostics;
}

function compareCodeUnit(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function sortedObject(entries) {
  return Object.fromEntries([...entries].sort(([a], [b]) => a.localeCompare(b)));
}

function completeJulichEntities(entityManifest, julichManifest) {
  const baseRegionIds = new Set(
    entityManifest.entities.filter(({ type }) => type === 'region').map(({ id }) => id),
  );
  if (julichManifest === undefined) {
    return {
      manifest: entityManifest,
      baseRegionIds,
      atlasDefaultEntityIds: entityManifest.entities
        .map(({ id }) => id)
        .filter((id) => id !== 'layer.labels'),
    };
  }
  const topKeys = ['schemaVersion', 'space', 'source', 'coverage', 'hierarchy', 'streams', 'regions'];
  if (!julichManifest || typeof julichManifest !== 'object' || Array.isArray(julichManifest)
    || Object.keys(julichManifest).sort().join('\0') !== topKeys.sort().join('\0')
    || julichManifest.schemaVersion !== 1
    || julichManifest.space !== 'MNI152NLin2009cAsym'
    || julichManifest.source?.atlas !== 'Jülich-Brain'
    || julichManifest.source?.version !== '3.0.3'
    || !Array.isArray(julichManifest.regions)
    || julichManifest.regions.length !== 157) {
    throw new TypeError('complete Jülich region catalog has an invalid shape or identity');
  }
  const baseByRenderer = new Map(entityManifest.entities
    .filter(({ renderer }) => renderer.kind === 'region')
    .map((entity) => [entity.renderer.id, entity]));
  const additions = [];
  const seenEntities = new Set();
  const seenRenderers = new Set();
  let currentCount = 0;
  for (const region of julichManifest.regions) {
    const valid = region && typeof region.id === 'string' && typeof region.entityId === 'string'
      && region.entityId.startsWith('region.') && typeof region.name === 'string' && region.name.length > 0
      && typeof region.atlasId === 'string' && region.atlasId.length > 0
      && Number.isSafeInteger(region.leftLabel) && region.rightLabel === region.leftLabel + 1000
      && ['lesson-current', 'atlas-available'].includes(region.catalogStatus)
      && typeof region.gapMap === 'boolean'
      && ['mapped', 'unresolved'].includes(region.hierarchyStatus)
      && Array.isArray(region.hierarchyPaths)
      && region.hierarchyPaths.every((path) => Array.isArray(path) && path.every((part) => typeof part === 'string' && part))
      && region.meshes && ['L', 'R'].every((hemisphere) => typeof region.meshes[hemisphere]?.file === 'string');
    if (!valid || seenEntities.has(region.entityId) || seenRenderers.has(region.id)) {
      throw new TypeError(`complete Jülich region record is invalid or duplicate: ${region?.entityId ?? 'unknown'}`);
    }
    seenEntities.add(region.entityId);
    seenRenderers.add(region.id);
    const base = baseByRenderer.get(region.id);
    if (region.catalogStatus === 'lesson-current') {
      currentCount++;
      if (!base || base.id !== region.entityId || base.atlasId !== region.atlasId) {
        throw new TypeError(`current Jülich entity binding drift: ${region.entityId}`);
      }
    } else {
      if (base || baseRegionIds.has(region.entityId)) {
        throw new TypeError(`additional Jülich entity collides with current catalog: ${region.entityId}`);
      }
      additions.push({
        id: region.entityId,
        type: 'region',
        atlasId: region.atlasId,
        label: region.name,
        renderer: { kind: 'region', id: region.id },
        hemisphereMode: 'bilateral',
        fidelity: 'fidelity.julich-regions',
      });
    }
  }
  if (currentCount !== baseRegionIds.size || currentCount !== 45 || additions.length !== 112) {
    throw new TypeError('complete Jülich catalog must preserve 45 current and add 112 available regions');
  }
  const manifest = { ...entityManifest, entities: [...entityManifest.entities, ...additions] };
  throwContractDiagnostics('extended entity catalog schema is invalid', validateEntityCatalog(manifest));
  return {
    manifest,
    baseRegionIds,
    atlasDefaultEntityIds: entityManifest.entities
      .map(({ id }) => id)
      .filter((id) => id !== 'layer.labels'),
  };
}

export function createLessonCatalog(
  entityManifest,
  fidelityManifest,
  fibreFilterManifest = EMPTY_FIBRE_FILTER_PRESETS,
  julichManifest,
) {
  throwContractDiagnostics('entity catalog schema is invalid', validateEntityCatalog(entityManifest));
  const completed = completeJulichEntities(entityManifest, julichManifest);
  entityManifest = completed.manifest;
  const allRegionIds = new Set(
    entityManifest.entities.filter(({ type }) => type === 'region').map(({ id }) => id),
  );
  throwContractDiagnostics('fidelity catalog schema is invalid', validateFidelityCatalog(fidelityManifest));
  throwContractDiagnostics(
    'fibre filter preset catalog schema is invalid',
    validateFibreFilterPresetCatalog(fibreFilterManifest),
  );
  throwContractDiagnostics(
    'lesson catalog references are invalid',
    semanticDiagnostics(entityManifest, fidelityManifest, fibreFilterManifest, allRegionIds),
  );

  const entities = [...entityManifest.entities]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((entity) => structuredClone(entity));
  const fidelityRecords = [...fidelityManifest.records]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((record) => structuredClone(record));
  const entitiesById = sortedObject(entities.map((entity) => [entity.id, entity]));
  const fibreFilterPresets = [...fibreFilterManifest.presets]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((preset) => ({
      ...structuredClone(preset),
      query: {
        ...structuredClone(preset.query),
        setA: [...preset.query.setA].sort(compareCodeUnit),
        setB: [...preset.query.setB].sort(compareCodeUnit),
      },
    }));
  const fibreFilterSelectors = [
    ...fibreFilterManifest.specialSelectors.map((selector) => structuredClone(selector)),
    ...entities.filter(({ type }) => type === 'region').map(({ id, label }) => ({
      id,
      label,
      description: completed.baseRegionIds.has(id)
        ? `Displayed atlas region: ${label}.`
        : `Jülich atlas region: ${label}.`,
    })),
  ].sort((a, b) => a.id.localeCompare(b.id));
  const mutableInspectables = [...entityManifest.inspectables]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((inspectable) => ({
      ...structuredClone(inspectable),
      fidelity: entitiesById[inspectable.entity].fidelity,
    }));
  const mutableById = Object.fromEntries(
    mutableInspectables.map((inspectable) => [inspectable.id, inspectable]),
  );
  for (const inspectable of entityManifest.inspectables) {
    for (const relationship of inspectable.relationships) {
      if (relationship.direction !== 'undirected') continue;
      mutableById[relationship.target].relationships.push({
        ...structuredClone(relationship),
        target: inspectable.id,
      });
    }
  }
  const inspectables = mutableInspectables.map((inspectable) => ({
    ...inspectable,
    relationships: [...inspectable.relationships].sort((a, b) => (
      a.target.localeCompare(b.target)
      || a.evidence.localeCompare(b.evidence)
      || a.method.localeCompare(b.method)
    )),
  }));

  return deepFreeze({
    schemaVersion: entityManifest.schemaVersion,
    entityIds: entities.map(({ id }) => id),
    atlasDefaultEntityIds: [...completed.atlasDefaultEntityIds].sort((a, b) => a.localeCompare(b)),
    inspectableIds: inspectables.map(({ id }) => id),
    fidelityIds: fidelityRecords.map(({ id }) => id),
    fibreFilterPresetIds: fibreFilterPresets.map(({ id }) => id),
    fibreFilterSelectorIds: fibreFilterSelectors.map(({ id }) => id),
    visualIds: ['atlas'],
    cameraPresets: sortedObject(
      Object.entries(entityManifest.cameraPresets)
        .map(([id, camera]) => [id, structuredClone(camera)]),
    ),
    entitiesById,
    fibreFilterPresetsById: sortedObject(
      fibreFilterPresets.map((preset) => [preset.id, preset]),
    ),
    fibreFilterSelectorsById: sortedObject(
      fibreFilterSelectors.map((selector) => [selector.id, selector]),
    ),
    inspectablesById: sortedObject(inspectables.map((inspectable) => [inspectable.id, inspectable])),
    fidelityById: sortedObject(fidelityRecords.map((record) => [record.id, record])),
  });
}
