import { ownGet, sortedUnique } from '../shared/utils.js';

const LESSON_ANNOTATIONS_FIDELITY_ID = 'fidelity.lesson-annotations';
const CHRONOMETRIC_CASCADE_FIDELITY_ID = 'fidelity.chronometric-cascade';
const LESSON_DEMOS_FIDELITY_ID = 'fidelity.lesson-demos';

export function hasVisualOverlays(overlays) {
  if (!overlays || typeof overlays !== 'object') return false;
  return Boolean(
    (Array.isArray(overlays.surfacePatches) && overlays.surfacePatches.length > 0)
    || (Array.isArray(overlays.streamlineHighlights) && overlays.streamlineHighlights.length > 0)
    || (
      overlays.labelAnchors
      && typeof overlays.labelAnchors === 'object'
      && Object.keys(overlays.labelAnchors).length > 0
    ),
  );
}

function anyVisualOverlays(visualOverlays) {
  if (Array.isArray(visualOverlays)) return visualOverlays.some(hasVisualOverlays);
  return hasVisualOverlays(visualOverlays);
}

export function deriveFidelityIds({
  snapshot = null,
  catalog = null,
  included = [],
  visualOverlays = null,
  hasDemos = false,
  validate = true,
} = {}) {
  const ids = new Set();
  for (const id of included ?? []) {
    if (validate) {
      ids.add(id);
    } else if (typeof id === 'string' && id) {
      ids.add(id);
    }
  }

  const entities = Array.isArray(snapshot?.visibility?.entities)
    ? snapshot.visibility.entities
    : [];
  const entitiesById = catalog?.entitiesById;
  for (const entityId of entities) {
    const fidelity = ownGet(entitiesById, entityId)?.fidelity;
    if (fidelity) ids.add(fidelity);
  }

  const annotations = snapshot?.annotations;
  if (
    (Array.isArray(annotations?.markers) && annotations.markers.length > 0)
    || anyVisualOverlays(visualOverlays)
  ) {
    ids.add(LESSON_ANNOTATIONS_FIDELITY_ID);
  }
  if (annotations?.cascade && typeof annotations.cascade === 'object') {
    ids.add(CHRONOMETRIC_CASCADE_FIDELITY_ID);
  }
  if (hasDemos) {
    ids.add(LESSON_DEMOS_FIDELITY_ID);
  }

  if (validate) {
    const allowedIds = Array.isArray(catalog?.fidelityIds) ? catalog.fidelityIds : null;
    const fidelityById = catalog?.fidelityById;
    for (const id of ids) {
      const known = allowedIds
        ? allowedIds.includes(id)
        : Boolean(typeof id === 'string' && ownGet(fidelityById, id));
      if (typeof id !== 'string' || !known) {
        throw new RangeError(`unknown fidelity record: ${id}`);
      }
    }
  }

  return Object.freeze(sortedUnique(ids));
}
