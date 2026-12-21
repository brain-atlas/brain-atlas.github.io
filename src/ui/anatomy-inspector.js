import { deepFreeze } from '../lesson/scene-state.js';

const INPUTS = new Set(['pointer', 'focus', 'keyboard', 'touch']);
const RELATIONSHIP_LABELS = Object.freeze({
  direction: Object.freeze({
    directed: 'Directed',
    undirected: 'Undirected',
    unknown: 'Unknown direction',
  }),
  evidence: Object.freeze({
    'literature-curated': 'Literature curated',
    'displayed-dataset': 'Displayed dataset',
    'schematic-teaching': 'Schematic teaching',
  }),
  method: Object.freeze({
    'literature-review': 'Literature review',
    'displayed-endpoint-proximity': 'Displayed endpoint proximity',
    'schematic-teaching': 'Schematic teaching',
  }),
  status: Object.freeze({
    supported: 'Supported',
    qualified: 'Qualified',
    illustrative: 'Illustrative',
  }),
  confidence: Object.freeze({
    high: 'High confidence',
    moderate: 'Moderate confidence',
    low: 'Low confidence',
    'not-applicable': 'Confidence not applicable',
  }),
});

function ownGet(record, key) {
  return record && typeof key === 'string' && Object.hasOwn(record, key) ? record[key] : undefined;
}

function selectionState({
  previewedId = null,
  previewInput = null,
  detailsId = null,
  sticky = false,
} = {}) {
  return Object.freeze({ previewedId, previewInput, detailsId, sticky });
}

function requireCatalog(catalog) {
  if (!catalog?.entitiesById || !catalog?.inspectablesById || !Array.isArray(catalog.inspectableIds)) {
    throw new TypeError('anatomy inspector requires a complete inspectable catalog');
  }
}

function ownerHasVisibleHemisphere(snapshot, entity) {
  if (entity.hemisphereMode === 'none') return true;
  const global = snapshot.hemispheres?.global;
  if (typeof global?.L !== 'boolean' || typeof global?.R !== 'boolean') {
    throw new TypeError('anatomy inspector requires complete global hemisphere state');
  }
  if (entity.hemisphereMode === 'global') return global.L || global.R;
  const local = ownGet(snapshot.hemispheres?.entities, entity.id) ?? { L: true, R: true };
  return (global.L && local.L) || (global.R && local.R);
}

export function availableInspectableIds(snapshot, catalog) {
  requireCatalog(catalog);
  if (!Array.isArray(snapshot?.visibility?.entities)) {
    throw new TypeError('anatomy inspector requires complete visibility state');
  }
  const visible = new Set(snapshot.visibility.entities);
  return catalog.inspectableIds.filter((id) => {
    const inspectable = ownGet(catalog.inspectablesById, id);
    if (!inspectable) return false;
    const owner = ownGet(catalog.entitiesById, inspectable.entity);
    if (!owner) throw new RangeError(`unknown inspectable owner entity: ${inspectable.entity}`);
    return visible.has(owner.id) && ownerHasVisibleHemisphere(snapshot, owner);
  });
}

export function availablePickableAnatomyIds(snapshot, catalog) {
  const curated = availableInspectableIds(snapshot, catalog);
  const visible = new Set(snapshot.visibility.entities);
  const extraRegions = (catalog.entityIds ?? []).filter((id) => {
    if (ownGet(catalog.inspectablesById, id)) return false;
    const entity = ownGet(catalog.entitiesById, id);
    return entity?.type === 'region' && visible.has(id) && ownerHasVisibleHemisphere(snapshot, entity);
  });
  return [...curated, ...extraRegions];
}

const CONTROL_CHAR_RE = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isValidHttpsUrl(url) {
  if (typeof url !== 'string' || !url) return false;
  try {
    return new URL(url).protocol === 'https:';
  } catch {
    return false;
  }
}

export function indexRegionGuides(guidesManifest, catalog) {
  requireCatalog(catalog);
  if (!guidesManifest || typeof guidesManifest !== 'object' || Array.isArray(guidesManifest)) {
    throw new TypeError('region guides manifest must be a plain object');
  }
  if (guidesManifest.schemaVersion !== 1) {
    throw new TypeError(`unsupported region guides schemaVersion: ${guidesManifest.schemaVersion}`);
  }
  if (typeof guidesManifest.reviewed !== 'string' || !ISO_DATE_RE.test(guidesManifest.reviewed)) {
    throw new TypeError('region guides manifest requires an ISO YYYY-MM-DD reviewed date');
  }
  if (typeof guidesManifest.footnote !== 'string' || !guidesManifest.footnote.trim()
      || CONTROL_CHAR_RE.test(guidesManifest.footnote) || /<[^>]*>/.test(guidesManifest.footnote)) {
    throw new TypeError('region guides manifest requires a plain-text footnote');
  }
  if (!Array.isArray(guidesManifest.guides)) {
    throw new TypeError('region guides manifest requires a guides array');
  }

  const seen = new Set();
  const byId = Object.create(null);
  const ids = [];

  for (let i = 0; i < guidesManifest.guides.length; i++) {
    const entry = guidesManifest.guides[i];
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new TypeError(`region guide at index ${i} must be an object`);
    }
    const { id, description, sources } = entry;
    if (typeof id !== 'string' || !id) {
      throw new TypeError(`region guide at index ${i} requires a string id`);
    }
    if (seen.has(id)) {
      throw new RangeError(`duplicate region guide id: ${id}`);
    }
    const entity = ownGet(catalog.entitiesById, id);
    if (!entity || entity.type !== 'region') {
      throw new RangeError(`region guide id is not a catalog region entity: ${id}`);
    }
    if (ownGet(catalog.inspectablesById, id)) {
      throw new RangeError(`region guide collides with curated inspectable: ${id}`);
    }
    if (typeof description !== 'string' || !description.trim()
        || CONTROL_CHAR_RE.test(description) || /[<>]/.test(description)) {
      throw new TypeError(`region guide ${id} requires a plain-text description without HTML tags`);
    }
    if (!Array.isArray(sources) || sources.length === 0) {
      throw new TypeError(`region guide ${id} requires at least one source`);
    }
    const cleanSources = sources.map((source, sIdx) => {
      if (!source || typeof source !== 'object' || Array.isArray(source)) {
        throw new TypeError(`region guide ${id} source ${sIdx} must be an object`);
      }
      if (typeof source.label !== 'string' || !source.label.trim()
          || CONTROL_CHAR_RE.test(source.label) || /[<>]/.test(source.label)) {
        throw new TypeError(`region guide ${id} source ${sIdx} requires a plain-text label`);
      }
      if (!isValidHttpsUrl(source.url)) {
        throw new TypeError(`region guide ${id} source ${sIdx} requires an https:// URL`);
      }
      return { label: source.label.trim(), url: source.url };
    });
    seen.add(id);
    ids.push(id);
    byId[id] = { id, description: description.trim(), sources: cleanSources };
  }

  ids.sort((a, b) => a.localeCompare(b));
  const sortedById = Object.fromEntries(ids.map((id) => [id, byId[id]]));
  return deepFreeze({
    schemaVersion: 1,
    reviewed: guidesManifest.reviewed,
    footnote: guidesManifest.footnote.trim(),
    ids,
    byId: sortedById,
  });
}

export function createEntityAtlasDetailViewModel(id, catalog, options = {}) {
  requireCatalog(catalog);
  const entity = ownGet(catalog.entitiesById, id);
  if (!entity || entity.type !== 'region') throw new RangeError(`unknown atlas region: ${id}`);
  const fidelity = ownGet(catalog.fidelityById, entity.fidelity);
  if (!fidelity) throw new RangeError(`unknown atlas region fidelity record: ${entity.fidelity}`);
  const rawLessonNote = options?.lessonNote;
  const lessonNote = typeof rawLessonNote === 'string' && rawLessonNote.trim()
    ? rawLessonNote.trim()
    : null;
  const guide = ownGet(options?.regionGuides?.byId, id);
  if (guide) {
    return deepFreeze({
      id: entity.id,
      entity: entity.id,
      curated: false,
      hasGuide: true,
      label: entity.label,
      shortLabel: entity.label,
      atlasId: entity.atlasId ?? null,
      lessonNote,
      description: guide.description,
      footnote: options.regionGuides.footnote,
      relationships: [],
      geometry: structuredClone(fidelity.geometry),
      activity: structuredClone(fidelity.activity),
      limitations: structuredClone(fidelity.limitations.filter(({ material }) => material)),
      anatomySources: structuredClone(guide.sources),
      dataSources: structuredClone(fidelity.sources),
      licenses: structuredClone(fidelity.licenses),
      reviewed: options.regionGuides.reviewed || fidelity.reviewed,
    });
  }
  const description = entity.atlasId
    ? `Jülich-Brain v3.0.3 atlas region (${entity.atlasId}). Curated functional description and relationships have not been authored for this region yet.`
    : 'Atlas region. Curated functional description and relationships have not been authored for this region yet.';

  return deepFreeze({
    id: entity.id,
    entity: entity.id,
    curated: false,
    hasGuide: false,
    label: entity.label,
    shortLabel: entity.label,
    atlasId: entity.atlasId ?? null,
    lessonNote,
    description,
    footnote: null,
    relationships: [],
    geometry: structuredClone(fidelity.geometry),
    activity: structuredClone(fidelity.activity),
    limitations: structuredClone(fidelity.limitations.filter(({ material }) => material)),
    anatomySources: [],
    dataSources: structuredClone(fidelity.sources),
    licenses: structuredClone(fidelity.licenses),
    reviewed: fidelity.reviewed,
  });
}

function searchText(record, guide = null) {
  return [
    record.id,
    record.label,
    record.shortLabel,
    record.description,
    guide?.description,
    record.atlasId,
    record.renderer?.id,
  ].join(' ').normalize('NFKC').toLowerCase();
}

export function createAnatomyCatalogViewModel({
  query = '',
  snapshot,
  catalog,
  geometryIds = [],
  regionGuides = null,
}) {
  requireCatalog(catalog);
  const available = new Set(availableInspectableIds(snapshot, catalog));
  const pickable = regionGuides ? new Set(availablePickableAnatomyIds(snapshot, catalog)) : available;
  const geometry = new Set(geometryIds ?? []);
  const needle = query.trim().normalize('NFKC').toLowerCase();
  const ids = new Set([...catalog.entityIds, ...catalog.inspectableIds]);
  return deepFreeze([...ids]
    .map((id) => ({ ...ownGet(catalog.entitiesById, id), ...ownGet(catalog.inspectablesById, id) }))
    .filter((record) => !needle || searchText(record, ownGet(regionGuides?.byId, record.id)).includes(needle))
    .sort((a, b) => a.label.localeCompare(b.label) || a.id.localeCompare(b.id))
    .map((record) => {
      const isCurated = Boolean(ownGet(catalog.inspectablesById, record.id));
      const hasGuide = Boolean(ownGet(regionGuides?.byId, record.id));
      const hasDetails = isCurated || hasGuide;
      const isAvailable = isCurated ? available.has(record.id) : (hasGuide && pickable.has(record.id));
      return {
        id: record.id,
        label: record.label,
        catalogId: record.atlasId ? `${record.id} · ${record.atlasId}` : record.id,
        hasGuide,
        availability: !hasDetails ? 'no-content'
          : isAvailable ? 'available' : 'hidden',
        availabilityLabel: !hasDetails ? 'Anatomy details not yet available'
          : isAvailable ? 'Available in current view' : 'Hidden in current view',
        geometryLabel: !hasDetails ? null
          : geometryIds === null ? '3D unavailable; text details only'
            : geometry.has(record.id) ? 'Geometry loaded' : 'Geometry pending or unavailable',
      };
    }));
}

export function createAnatomyDetailViewModel(id, catalog, options = {}) {
  requireCatalog(catalog);
  const inspectable = ownGet(catalog.inspectablesById, id);
  if (!inspectable) throw new RangeError(`unknown inspectable: ${id}`);
  const owner = ownGet(catalog.entitiesById, inspectable.entity);
  if (!owner) throw new RangeError(`unknown inspectable owner entity: ${inspectable.entity}`);
  const fidelity = ownGet(catalog.fidelityById, inspectable.fidelity);
  if (!fidelity) throw new RangeError(`unknown inspectable fidelity record: ${inspectable.fidelity}`);
  const rawLessonNote = options?.lessonNote;
  const lessonNote = typeof rawLessonNote === 'string' && rawLessonNote.trim()
    ? rawLessonNote.trim()
    : null;

  const relationships = inspectable.relationships.map((relationship) => {
    const target = ownGet(catalog.inspectablesById, relationship.target);
    if (!target) throw new RangeError(`unknown inspectable relationship target: ${relationship.target}`);
    return {
      ...structuredClone(relationship),
      targetLabel: target.label,
      labels: {
        direction: RELATIONSHIP_LABELS.direction[relationship.direction],
        evidence: RELATIONSHIP_LABELS.evidence[relationship.evidence],
        method: RELATIONSHIP_LABELS.method[relationship.method],
        status: RELATIONSHIP_LABELS.status[relationship.status],
        confidence: RELATIONSHIP_LABELS.confidence[relationship.confidence],
      },
    };
  });

  return deepFreeze({
    id: inspectable.id,
    entity: owner.id,
    label: inspectable.label,
    shortLabel: inspectable.shortLabel,
    lessonNote,
    description: inspectable.description,
    relationships,
    geometry: structuredClone(fidelity.geometry),
    activity: structuredClone(fidelity.activity),
    limitations: structuredClone(fidelity.limitations.filter(({ material }) => material)),
    anatomySources: structuredClone(inspectable.sources),
    dataSources: structuredClone(fidelity.sources),
    licenses: structuredClone(fidelity.licenses),
    reviewed: fidelity.reviewed,
  });
}

export function createAnatomySelectionState() {
  return selectionState();
}

function requireId(intent) {
  if (typeof intent.id !== 'string' || !intent.id) throw new TypeError('anatomy selection intent requires an ID');
}

function requireInput(intent) {
  if (!INPUTS.has(intent.input)) throw new TypeError(`unknown anatomy selection input: ${intent.input}`);
}

export function applyAnatomySelectionIntent(state, intent) {
  if (!state || typeof state !== 'object') throw new TypeError('anatomy selection state is required');
  if (!intent || typeof intent !== 'object') throw new TypeError('anatomy selection intent is required');
  switch (intent.type) {
    case 'preview':
      requireId(intent);
      requireInput(intent);
      if (state.detailsId) return state;
      return selectionState({ previewedId: intent.id, previewInput: intent.input });
    case 'clear':
      requireInput(intent);
      if (state.detailsId || state.sticky || state.previewInput !== intent.input) return state;
      return selectionState();
    case 'activate':
      requireId(intent);
      requireInput(intent);
      return selectionState({
        previewedId: intent.id,
        previewInput: intent.input,
        detailsId: intent.id,
        sticky: true,
      });
    case 'touch':
      requireId(intent);
      if (state.previewedId === intent.id && state.previewInput === 'touch' && state.sticky) {
        return selectionState({
          previewedId: intent.id,
          previewInput: 'touch',
          detailsId: intent.id,
          sticky: true,
        });
      }
      return selectionState({ previewedId: intent.id, previewInput: 'touch', sticky: true });
    case 'close-details':
      if (!state.detailsId) return state;
      return selectionState({
        previewedId: state.previewedId,
        previewInput: state.previewInput,
        sticky: state.sticky,
      });
    case 'availability': {
      if (!Array.isArray(intent.ids) || intent.ids.some((id) => typeof id !== 'string')) {
        throw new TypeError('anatomy availability intent requires an ID array');
      }
      return state.previewedId && !intent.ids.includes(state.previewedId) ? selectionState() : state;
    }
    case 'reset':
      return selectionState();
    default:
      throw new RangeError(`unknown anatomy selection intent: ${intent.type}`);
  }
}

export function anatomyPointerNdc({ clientX, clientY, rect }) {
  if (![clientX, clientY, rect?.left, rect?.top, rect?.width, rect?.height].every(Number.isFinite)
      || !(rect.width > 0) || !(rect.height > 0)) {
    throw new TypeError('pointer NDC requires finite coordinates and a positive rectangle');
  }
  return Object.freeze({
    x: ((clientX - rect.left) / rect.width) * 2 - 1,
    y: -((clientY - rect.top) / rect.height) * 2 + 1,
  });
}

export function nearestAnatomyHit(hits) {
  if (!Array.isArray(hits)) throw new TypeError('anatomy hits must be an array');
  if (hits.length === 0) return null;
  const valid = hits.map((hit) => {
    if (typeof hit?.id !== 'string' || !hit.id || !Number.isFinite(hit.distance) || hit.distance < 0) {
      throw new TypeError('anatomy hits require an ID and nonnegative distance');
    }
    return hit;
  });
  const nearest = [...valid].sort((a, b) => a.distance - b.distance || a.id.localeCompare(b.id))[0];
  return Object.freeze({ id: nearest.id, distance: nearest.distance });
}

export function anatomyTapIntent({
  startX,
  startY,
  endX,
  endY,
  maxDistance = 8,
}) {
  const values = [startX, startY, endX, endY, maxDistance];
  if (!values.every(Number.isFinite) || maxDistance < 0) {
    throw new TypeError('tap intent requires finite coordinates and a nonnegative threshold');
  }
  return Math.hypot(endX - startX, endY - startY) <= maxDistance;
}
