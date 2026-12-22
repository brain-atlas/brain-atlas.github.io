import {
  compareCodeUnit,
  deepFreeze,
  ownGet,
  splitEntityHemiRef,
} from '../shared/utils.js';
import { createDiagnostic } from './diagnostics.js';

export const EMPTY_VISUAL_OVERLAYS = Object.freeze({
  labelAnchors: Object.freeze({}),
  markerSurface: Object.freeze({}),
  surfacePatches: Object.freeze([]),
  streamlineHighlights: Object.freeze([]),
});

export function normalizeVec3(vec) {
  return [vec[0] === 0 ? 0 : vec[0], vec[1] === 0 ? 0 : vec[1], vec[2] === 0 ? 0 : vec[2]];
}

export function normalizeAxisVec3(vec) {
  if (!Array.isArray(vec) || vec.length !== 3) return null;
  const [nx, ny, nz] = vec;
  if (!Number.isFinite(nx) || !Number.isFinite(ny) || !Number.isFinite(nz)) return null;
  const maxAbs = Math.max(Math.abs(nx), Math.abs(ny), Math.abs(nz));
  if (!(maxAbs > 0)) return null;
  const sx = nx / maxAbs;
  const sy = ny / maxAbs;
  const sz = nz / maxAbs;
  const scaledLen = Math.hypot(sx, sy, sz);
  if (!(scaledLen > 0) || !Number.isFinite(scaledLen)) return null;
  if (maxAbs <= 1e150) {
    const lenSq = nx * nx + ny * ny + nz * nz;
    if (!(lenSq > 1e-6)) return null;
  }
  return normalizeVec3([sx / scaledLen, sy / scaledLen, sz / scaledLen]);
}

export function extractVisualOverlays(directive) {
  const anchorEntries = new Map();
  for (const item of directive?.labels ?? []) {
    if (item && typeof item === 'object' && Array.isArray(item.anchorMni)) {
      anchorEntries.set(item.target, normalizeVec3(item.anchorMni));
    }
  }
  const labelAnchors = {};
  for (const key of [...anchorEntries.keys()].sort(compareCodeUnit)) {
    Object.defineProperty(labelAnchors, key, {
      value: anchorEntries.get(key),
      enumerable: true,
      configurable: true,
      writable: true,
    });
  }

  const markerSurfaceEntries = new Map();
  for (const marker of directive?.markers ?? []) {
    if (
      marker
      && typeof marker === 'object'
      && (marker.kind === 'lesion' || marker.kind === 'locus')
      && marker.surface === true
    ) {
      markerSurfaceEntries.set(marker.id, true);
    }
  }
  const markerSurface = {};
  for (const key of [...markerSurfaceEntries.keys()].sort(compareCodeUnit)) {
    Object.defineProperty(markerSurface, key, {
      value: true,
      enumerable: true,
      configurable: true,
      writable: true,
    });
  }

  const surfacePatches = (directive?.surfacePatches ?? []).map((patch) => {
    const { entityId, hemi } = splitEntityHemiRef(patch.target);
    const normalAxis = Array.isArray(patch.normalAxis) ? normalizeAxisVec3(patch.normalAxis) : null;
    const normalMinDot = patch.normalMinDot !== undefined
      ? (patch.normalMinDot === 0 ? 0 : patch.normalMinDot)
      : (normalAxis ? 0.15 : -1);
    const intensity = patch.intensity !== undefined ? patch.intensity : 0.85;
    return {
      id: patch.id,
      target: patch.target,
      entityId,
      hemi,
      centerMni: normalizeVec3(patch.centerMni),
      radiusMm: patch.radiusMm === 0 ? 0 : patch.radiusMm,
      normalAxis,
      normalMinDot,
      color: patch.color ?? null,
      intensity,
    };
  });

  const streamlineHighlights = (directive?.streamlineHighlights ?? []).map((highlight) => {
    const { entityId, hemi } = splitEntityHemiRef(highlight.target);
    return {
      id: highlight.id,
      target: highlight.target,
      entityId,
      hemi,
      centerMni: normalizeVec3(highlight.centerMni),
      radiusMm: highlight.radiusMm === 0 ? 0 : highlight.radiusMm,
      color: highlight.color ?? null,
      kind: highlight.kind ?? 'highlight',
    };
  });

  return deepFreeze({
    labelAnchors,
    markerSurface,
    surfacePatches,
    streamlineHighlights,
  });
}

export function validateVisualOverlays(directive, yaml, catalog, catalogIndex, basePath = '') {
  const diagnostics = [];

  if (Array.isArray(directive?.surfacePatches)) {
    const seenIds = new Set();
    const regionPatchCounts = new Map();
    directive.surfacePatches.forEach((patch, index) => {
      const itemPath = `${basePath}/surfacePatches/${index}`;
      if (seenIds.has(patch.id)) {
        const idPath = `${itemPath}/id`;
        diagnostics.push(createDiagnostic(
          'scene.semantic.duplicate-surface-patch-id',
          `duplicate surface patch ID: ${patch.id}`,
          { ...(yaml.locate(idPath) ?? yaml.origin), path: idPath },
        ));
      } else {
        seenIds.add(patch.id);
      }

      const targetPath = `${itemPath}/target`;
      const { entityId, hemi } = splitEntityHemiRef(patch.target);
      if (entityId === 'layer.cortex') {
        if (!catalogIndex.entityIds.has('layer.cortex')) {
          diagnostics.push(createDiagnostic(
            'scene.semantic.invalid-surface-patch-target',
            `surface patch target must be layer.cortex or a catalog region.* entity: ${patch.target}`,
            { ...(yaml.locate(targetPath) ?? yaml.origin), path: targetPath },
          ));
        } else if (hemi) {
          diagnostics.push(createDiagnostic(
            'scene.semantic.unsupported-hemisphere-filter',
            `surface patch target does not support hemisphere qualification: ${patch.target}`,
            { ...(yaml.locate(targetPath) ?? yaml.origin), path: targetPath },
          ));
        }
      } else if (entityId.startsWith('region.') && catalogIndex.entityIds.has(entityId)) {
        if (hemi) {
          const entity = ownGet(catalog.entitiesById, entityId);
          if (!entity || entity.hemisphereMode !== 'bilateral') {
            diagnostics.push(createDiagnostic(
              'scene.semantic.unsupported-hemisphere-filter',
              `entity does not support hemisphere-qualified surface patch: ${patch.target}`,
              { ...(yaml.locate(targetPath) ?? yaml.origin), path: targetPath },
            ));
          }
        }
        const hemiKeys = hemi ? [`${entityId}:${hemi}`] : [`${entityId}:L`, `${entityId}:R`];
        let exceeded = false;
        for (const key of hemiKeys) {
          const nextCount = (regionPatchCounts.get(key) ?? 0) + 1;
          regionPatchCounts.set(key, nextCount);
          if (nextCount > 4) exceeded = true;
        }
        if (exceeded) {
          diagnostics.push(createDiagnostic(
            'scene.semantic.too-many-region-patches',
            `at most 4 surface patches are supported per region hemisphere: ${patch.target}`,
            { ...(yaml.locate(targetPath) ?? yaml.origin), path: targetPath },
          ));
        }
      } else {
        diagnostics.push(createDiagnostic(
          'scene.semantic.invalid-surface-patch-target',
          `surface patch target must be layer.cortex or a catalog region.* entity: ${patch.target}`,
          { ...(yaml.locate(targetPath) ?? yaml.origin), path: targetPath },
        ));
      }

      if (Array.isArray(patch.normalAxis)) {
        if (!normalizeAxisVec3(patch.normalAxis)) {
          const normalPath = `${itemPath}/normalAxis`;
          diagnostics.push(createDiagnostic(
            'scene.semantic.invalid-surface-patch-normal',
            'surface patch normalAxis must be a non-zero vector',
            { ...(yaml.locate(normalPath) ?? yaml.origin), path: normalPath },
          ));
        }
      }
    });
  }

  if (Array.isArray(directive?.streamlineHighlights)) {
    const seenIds = new Set();
    directive.streamlineHighlights.forEach((highlight, index) => {
      const itemPath = `${basePath}/streamlineHighlights/${index}`;
      if (seenIds.has(highlight.id)) {
        const idPath = `${itemPath}/id`;
        diagnostics.push(createDiagnostic(
          'scene.semantic.duplicate-streamline-highlight-id',
          `duplicate streamline highlight ID: ${highlight.id}`,
          { ...(yaml.locate(idPath) ?? yaml.origin), path: idPath },
        ));
      } else {
        seenIds.add(highlight.id);
      }

      const targetPath = `${itemPath}/target`;
      const { entityId, hemi } = splitEntityHemiRef(highlight.target);
      if (entityId === 'pathway.optic-radiation') {
        if (!catalogIndex.entityIds.has('pathway.optic-radiation')) {
          diagnostics.push(createDiagnostic(
            'scene.semantic.invalid-streamline-highlight-target',
            `streamline highlight target must be pathway.optic-radiation or a catalog tract.* entity: ${highlight.target}`,
            { ...(yaml.locate(targetPath) ?? yaml.origin), path: targetPath },
          ));
        } else if (hemi) {
          diagnostics.push(createDiagnostic(
            'scene.semantic.unsupported-hemisphere-filter',
            `streamline highlight target does not support hemisphere qualification: ${highlight.target}`,
            { ...(yaml.locate(targetPath) ?? yaml.origin), path: targetPath },
          ));
        }
      } else if (entityId.startsWith('tract.') && catalogIndex.entityIds.has(entityId)) {
        if (hemi) {
          const entity = ownGet(catalog.entitiesById, entityId);
          if (!entity || entity.hemisphereMode !== 'bilateral') {
            diagnostics.push(createDiagnostic(
              'scene.semantic.unsupported-hemisphere-filter',
              `entity does not support hemisphere-qualified streamline highlight: ${highlight.target}`,
              { ...(yaml.locate(targetPath) ?? yaml.origin), path: targetPath },
            ));
          }
        }
      } else {
        diagnostics.push(createDiagnostic(
          'scene.semantic.invalid-streamline-highlight-target',
          `streamline highlight target must be pathway.optic-radiation or a catalog tract.* entity: ${highlight.target}`,
          { ...(yaml.locate(targetPath) ?? yaml.origin), path: targetPath },
        ));
      }
    });
  }

  return diagnostics;
}
