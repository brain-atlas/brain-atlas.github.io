import { normalizeCanonicalSnapshot, SCENE_SNAPSHOT_VERSION } from '../lesson/scene-state.js';

export const ATLAS_STORAGE_KEY = 'brain-atlas.atlas-state';
const MAX_RECORD_LENGTH = 128 * 1024;

const LEGACY_FIBRE_FILTER_KEYS = ['preset', 'mode', 'setA', 'setB'];

function exactKeySet(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join(',') === [...keys].sort().join(',');
}

function upgradeLegacyFibreFilter(fibreFilter, label) {
  if (!exactKeySet(fibreFilter, LEGACY_FIBRE_FILTER_KEYS)) {
    throw new TypeError(`Malformed ${label} fibreFilter`);
  }
  return {
    ...fibreFilter,
    display: 'isolate',
    contextOpacity: 0.14,
    combine: 'or',
    rules: [],
  };
}

export function upgradeStoredAtlasSnapshot(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError('Stored snapshot must be an object');
  }
  if (value.schemaVersion === SCENE_SNAPSHOT_VERSION) return value;

  if (value.schemaVersion === 2) {
    const v2Keys = [
      'schemaVersion', 'camera', 'visibility', 'hemispheres', 'fibreFilter',
      'cutaway', 'material', 'playback', 'selection', 'visual', 'controlPolicy',
    ];
    if (!exactKeySet(value, v2Keys) || !exactKeySet(value.selection, ['emphasized', 'selected', 'strength'])) {
      throw new TypeError('Malformed legacy v2 snapshot');
    }
    return {
      ...value,
      schemaVersion: SCENE_SNAPSHOT_VERSION,
      fibreFilter: upgradeLegacyFibreFilter(value.fibreFilter, 'legacy v2'),
      selection: { ...value.selection, subparts: [] },
      annotations: { labels: [], markers: [], cascade: null },
      turntable: { speedDegPerSec: 0 },
    };
  }

  if (value.schemaVersion === 3) {
    const v3Keys = [
      'schemaVersion', 'camera', 'visibility', 'hemispheres', 'fibreFilter',
      'cutaway', 'material', 'playback', 'selection', 'visual', 'controlPolicy',
      'annotations', 'turntable',
    ];
    if (!exactKeySet(value, v3Keys)) {
      throw new TypeError('Malformed legacy v3 snapshot');
    }
    const annotations = value.annotations;
    const isEarlyV3 = exactKeySet(annotations, ['labels', 'markers']);
    const isLateV3 = exactKeySet(annotations, ['cascade', 'labels', 'markers']);
    if (!isEarlyV3 && !isLateV3) {
      throw new TypeError('Malformed legacy v3 annotations');
    }
    return {
      ...value,
      schemaVersion: SCENE_SNAPSHOT_VERSION,
      fibreFilter: upgradeLegacyFibreFilter(value.fibreFilter, 'legacy v3'),
      annotations: {
        ...annotations,
        cascade: annotations.cascade ?? null,
      },
    };
  }

  if (value.schemaVersion === 4) {
    const v4Keys = [
      'schemaVersion', 'camera', 'visibility', 'hemispheres', 'fibreFilter',
      'cutaway', 'material', 'playback', 'selection', 'visual', 'controlPolicy',
      'annotations', 'turntable',
    ];
    if (!exactKeySet(value, v4Keys) || !exactKeySet(value.annotations, ['cascade', 'labels', 'markers'])) {
      throw new TypeError('Malformed legacy v4 snapshot');
    }
    return {
      ...value,
      schemaVersion: SCENE_SNAPSHOT_VERSION,
      fibreFilter: upgradeLegacyFibreFilter(value.fibreFilter, 'legacy v4'),
    };
  }

  throw new TypeError(`Unsupported stored snapshot schemaVersion: ${value.schemaVersion}`);
}

export function validateAtlasSnapshot(value, catalog) {
  const snapshot = normalizeCanonicalSnapshot(upgradeStoredAtlasSnapshot(value), catalog);
  const { camera, visual, controlPolicy, selection, annotations, turntable } = snapshot;
  const distance = Math.hypot(...camera.position.map((coord, index) => coord - camera.target[index]));
  if (visual.id !== 'atlas' || visual.layout !== 'dominant' || controlPolicy.mode !== 'explore'
    || camera.transition.kind !== 'instant' || camera.transition.durationMs !== 0
    || annotations.labels.length > 0 || annotations.markers.length > 0 || annotations.cascade !== null
    || turntable.speedDegPerSec !== 0 || selection.subparts.length > 0
    || [...camera.position, ...camera.target].some((coord) => !Number.isFinite(coord) || Math.abs(coord) > 1e6)
    || distance < 1 || distance > 1e6) {
    throw new TypeError('Stored state must be a bounded, instant global Atlas view');
  }
  return snapshot;
}

export function readAtlasState(getStorage, catalog) {
  try {
    const storage = getStorage();
    const text = storage.getItem(ATLAS_STORAGE_KEY);
    if (text === null) return { status: 'empty', snapshot: null };
    try {
      if (typeof text !== 'string' || text.length > MAX_RECORD_LENGTH) throw new TypeError('Atlas record too large');
      const record = JSON.parse(text);
      if (!record || Array.isArray(record) || record.schemaVersion !== 1
        || Object.keys(record).sort().join(',') !== 'schemaVersion,snapshot') {
        throw new TypeError('Unsupported Atlas storage record');
      }
      return { status: 'restored', snapshot: validateAtlasSnapshot(record.snapshot, catalog) };
    } catch {
      storage.removeItem(ATLAS_STORAGE_KEY);
      return { status: 'discarded', snapshot: null };
    }
  } catch {
    return { status: 'unavailable', snapshot: null };
  }
}

export function writeAtlasState(getStorage, snapshot, catalog) {
  let text;
  try {
    text = JSON.stringify({ schemaVersion: 1, snapshot: validateAtlasSnapshot(snapshot, catalog) });
    if (text.length > MAX_RECORD_LENGTH) return 'invalid';
  } catch {
    return 'invalid';
  }
  try {
    getStorage().setItem(ATLAS_STORAGE_KEY, text);
    return 'saved';
  } catch {
    return 'unavailable';
  }
}
