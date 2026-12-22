import {
  compareCodeUnit,
  ownGet,
  sortedUnique,
  splitEntityHemiRef,
} from '../shared/utils.js';
import { createDiagnostic } from './diagnostics.js';
import { normalizeSceneSnapshot } from './scene-state.js';
import { validateCueDirective } from './schemas.js';
import { extractVisualOverlays, validateVisualOverlays } from './visual-overlays.js';
import { parseYamlDirective, remapDiagnostics } from './yaml-locator.js';

export function extractUiExtensions(directive) {
  const secondary = Array.isArray(directive?.selection?.secondary)
    ? sortedUnique(directive.selection.secondary)
    : [];
  const cascade = directive?.cascade;
  const cascadeUi = cascade && typeof cascade === 'object'
    ? Object.freeze({
      mode: cascade.mode ?? 'loop',
      trigger: cascade.trigger ?? 'auto',
    })
    : null;
  return {
    selectionTiers: Object.freeze({ secondary: Object.freeze(secondary) }),
    cascadeUi,
  };
}

export function stripUiExtensions(directive) {
  const cleaned = { ...directive };
  delete cleaned.autoLabelProse;
  delete cleaned.entityNotes;
  delete cleaned.surfacePatches;
  delete cleaned.streamlineHighlights;
  if (Array.isArray(cleaned.labels)) {
    cleaned.labels = cleaned.labels.map((item) => {
      if (item && typeof item === 'object' && Object.hasOwn(item, 'anchorMni')) {
        const { anchorMni: _anchorMni, ...labelRest } = item;
        return labelRest;
      }
      return item;
    });
  }
  if (Array.isArray(cleaned.markers)) {
    cleaned.markers = cleaned.markers.map((item) => {
      if (item && typeof item === 'object' && Object.hasOwn(item, 'surface')) {
        const { surface: _surface, ...markerRest } = item;
        return markerRest;
      }
      return item;
    });
  }
  if (cleaned.selection && typeof cleaned.selection === 'object' && Object.hasOwn(cleaned.selection, 'secondary')) {
    const { secondary: _secondary, ...selectionRest } = cleaned.selection;
    cleaned.selection = selectionRest;
  }
  if (cleaned.cascade && typeof cleaned.cascade === 'object'
    && (Object.hasOwn(cleaned.cascade, 'mode') || Object.hasOwn(cleaned.cascade, 'trigger'))) {
    const { mode: _mode, trigger: _trigger, ...cascadeRest } = cleaned.cascade;
    cleaned.cascade = cascadeRest;
  }
  return cleaned;
}

export function applyDirectiveDelta(baseDirective, delta) {
  const removeSet = new Set(delta.showRemove ?? []);
  const mergedShow = [...new Set([
    ...(baseDirective.show ?? []).filter((id) => !removeSet.has(id)),
    ...(delta.showAdd ?? []),
  ])];
  return {
    ...structuredClone(baseDirective),
    show: mergedShow,
    ...(delta.camera !== undefined ? { camera: structuredClone(delta.camera) } : {}),
    ...(delta.hemispheres !== undefined ? { hemispheres: structuredClone(delta.hemispheres) } : {}),
    ...(delta.fibreFilter !== undefined ? { fibreFilter: structuredClone(delta.fibreFilter) } : {}),
    ...(delta.cutaway !== undefined ? { cutaway: delta.cutaway } : {}),
    ...(delta.tissueOpacity !== undefined ? { tissueOpacity: delta.tissueOpacity } : {}),
    ...(delta.playback !== undefined ? { playback: structuredClone(delta.playback) } : {}),
    ...(delta.selection !== undefined ? { selection: structuredClone(delta.selection) } : {}),
    ...(delta.labels !== undefined ? { labels: structuredClone(delta.labels) } : {}),
    ...(delta.markers !== undefined ? { markers: structuredClone(delta.markers) } : {}),
    ...(delta.surfacePatches !== undefined ? { surfacePatches: structuredClone(delta.surfacePatches) } : {}),
    ...(delta.streamlineHighlights !== undefined ? { streamlineHighlights: structuredClone(delta.streamlineHighlights) } : {}),
    ...(delta.cascade !== undefined ? { cascade: structuredClone(delta.cascade) } : {}),
    ...(delta.visual !== undefined ? { visual: delta.visual } : {}),
    ...(delta.layout !== undefined ? { layout: delta.layout } : {}),
    ...(delta.turntable !== undefined ? { turntable: structuredClone(delta.turntable) } : {}),
  };
}

export function validateSelectionSecondary(directive, yaml, catalog, catalogIndex, basePath = '/selection') {
  const secondary = directive?.selection?.secondary;
  if (!Array.isArray(secondary) || secondary.length === 0) return [];
  const diagnostics = [];
  const primaryByEntity = new Map();
  const recordPrimary = (ref) => {
    if (typeof ref !== 'string' || !ref) return;
    const { entityId, hemi } = splitEntityHemiRef(ref);
    const entry = primaryByEntity.get(entityId) ?? { whole: false, L: false, R: false };
    if (hemi === 'L') entry.L = true;
    else if (hemi === 'R') entry.R = true;
    else { entry.whole = true; entry.L = true; entry.R = true; }
    primaryByEntity.set(entityId, entry);
  };
  for (const ref of directive?.selection?.emphasized ?? []) recordPrimary(ref);
  recordPrimary(directive?.selection?.selected);
  secondary.forEach((ref, index) => {
    const path = `${basePath}/secondary/${index}`;
    const loc = yaml.locate(path) ?? yaml.origin;
    const { entityId, hemi } = splitEntityHemiRef(ref);
    if (!catalogIndex.entityIds.has(entityId)) {
      diagnostics.push(createDiagnostic(
        'scene.semantic.unknown-entity',
        `unknown entity ID: ${entityId}`,
        { ...loc, path },
      ));
    } else if (hemi) {
      const entity = ownGet(catalog.entitiesById, entityId);
      if (entity && entity.hemisphereMode !== 'bilateral') {
        diagnostics.push(createDiagnostic(
          'scene.semantic.unsupported-hemisphere-filter',
          `entity does not support hemisphere-qualified selection: ${ref}`,
          { ...loc, path },
        ));
      }
    }
    const primary = primaryByEntity.get(entityId);
    const overlaps = Boolean(primary) && (
      hemi === 'L' ? primary.L : (hemi === 'R' ? primary.R : (primary.whole || primary.L || primary.R))
    );
    if (overlaps) {
      diagnostics.push(createDiagnostic(
        'scene.semantic.duplicate-selection-tier',
        `entity overlaps between primary selection (selected/emphasized) and selection.secondary: ${ref}`,
        { ...loc, path },
      ));
    }
  });
  return diagnostics;
}

export function normalizeLegend(value) {
  if (value === undefined) return 'off';
  if (Array.isArray(value)) return [...value];
  return value;
}

export function resolveEntityNotes(entries, yaml, scope, catalog, catalogIndex, baseNotes = {}) {
  const diagnostics = [];
  const merged = { ...baseNotes };
  const seen = new Set();
  (entries ?? []).forEach((item, index) => {
    const path = `/entityNotes/${index}/entity`;
    const loc = yaml.locate(path) ?? yaml.origin;
    if (seen.has(item.entity)) {
      diagnostics.push(createDiagnostic(
        `${scope}.semantic.duplicate-entity-note`,
        `duplicate entity note target: ${item.entity}`,
        { ...loc, path },
      ));
      return;
    }
    seen.add(item.entity);
    const knownEntity = (catalog?.entitiesById != null && Object.hasOwn(catalog.entitiesById, item.entity))
      || catalogIndex.entityIds.has(item.entity);
    const knownInspectable = (catalog?.inspectablesById != null && Object.hasOwn(catalog.inspectablesById, item.entity))
      || catalogIndex.inspectableIds.has(item.entity);
    if (!knownEntity && !knownInspectable) {
      diagnostics.push(createDiagnostic(
        `${scope}.semantic.unknown-entity-note-target`,
        `unknown entity note target: ${item.entity}`,
        { ...loc, path },
      ));
      return;
    }
    merged[item.entity] = item.note;
  });
  const sorted = {};
  for (const key of Object.keys(merged).sort(compareCodeUnit)) {
    sorted[key] = merged[key];
  }
  return { diagnostics, notes: sorted };
}

function validateCueDeltaReferences(delta, pathPrefix, yaml, sceneContext, catalogIndex) {
  const diagnostics = [];
  (delta.showAdd ?? []).forEach((id, idx) => {
    if (!catalogIndex.entityIds.has(id)) {
      const path = `${pathPrefix}/showAdd/${idx}`;
      diagnostics.push(createDiagnostic(
        'scene.semantic.unknown-entity',
        `unknown entity ID: ${id}`,
        { ...(yaml.locate(path) ?? yaml.origin), path },
      ));
    }
  });
  (delta.showRemove ?? []).forEach((id, idx) => {
    if (!catalogIndex.entityIds.has(id)) {
      const path = `${pathPrefix}/showRemove/${idx}`;
      diagnostics.push(createDiagnostic(
        'scene.semantic.unknown-entity',
        `unknown entity ID: ${id}`,
        { ...(yaml.locate(path) ?? yaml.origin), path },
      ));
    }
  });
  (delta.fidelity ?? []).forEach((id, idx) => {
    if (!sceneContext.fidelityIds?.includes(id)) {
      const path = `${pathPrefix}/fidelity/${idx}`;
      diagnostics.push(createDiagnostic(
        'cue.semantic.unknown-fidelity',
        `unknown fidelity ID: ${id}`,
        { ...(yaml.locate(path) ?? yaml.origin), path },
      ));
    }
  });
  if (Array.isArray(delta.legend)) {
    delta.legend.forEach((id, idx) => {
      if (!catalogIndex.entityIds.has(id)) {
        const path = `${pathPrefix}/legend/${idx}`;
        diagnostics.push(createDiagnostic(
          'cue.semantic.unknown-legend',
          `unknown legend entity ID: ${id}`,
          { ...(yaml.locate(path) ?? yaml.origin), path },
        ));
      }
    });
  }
  return diagnostics;
}

export function parseCueNode(node, parentDirective, seenCueIds, { sceneContext, catalogIndex }) {
  const parsed = parseYamlDirective(node, 'cue', validateCueDirective);
  const diagnostics = [...parsed.diagnostics];
  if (!parsed.ok) return { cue: null, diagnostics };
  const { yaml } = parsed;

  if (seenCueIds.has(yaml.value.id)) {
    diagnostics.push(createDiagnostic(
      'scene.cue.duplicate',
      `duplicate cue ID in scene: ${yaml.value.id}`,
      { ...(yaml.locate('/id') ?? yaml.origin), path: '/id' },
    ));
    return { cue: null, diagnostics };
  }
  seenCueIds.add(yaml.value.id);

  const deltaRefDiagnostics = validateCueDeltaReferences(yaml.value, '', yaml, sceneContext, catalogIndex);
  diagnostics.push(...deltaRefDiagnostics);
  if (!parentDirective || deltaRefDiagnostics.length > 0) return { cue: null, diagnostics };

  const mergedDirective = applyDirectiveDelta(parentDirective, yaml.value);
  const secondaryDiagnostics = yaml.value.selection !== undefined
    ? validateSelectionSecondary(mergedDirective, yaml, sceneContext, catalogIndex, '/selection')
    : [];
  diagnostics.push(...secondaryDiagnostics);
  const cueOverlayDiagnostics = (yaml.value.surfacePatches !== undefined || yaml.value.streamlineHighlights !== undefined)
    ? validateVisualOverlays(yaml.value, yaml, sceneContext, catalogIndex, '')
    : [];
  diagnostics.push(...cueOverlayDiagnostics);

  let cueSnapshot = null;
  try {
    cueSnapshot = normalizeSceneSnapshot(stripUiExtensions(mergedDirective), sceneContext);
  } catch (error) {
    if (Array.isArray(error.diagnostics)) {
      diagnostics.push(...remapDiagnostics(error.diagnostics, yaml));
    } else {
      throw error;
    }
  }

  const cueFidelityIds = [...new Set([
    ...(parentDirective.fidelity ?? []),
    ...(yaml.value.fidelity ?? []),
  ])].sort();
  const cueUi = extractUiExtensions(mergedDirective);
  const cueCaption = yaml.value.caption ?? parentDirective.caption ?? null;
  const cueLegendRaw = yaml.value.legend ?? parentDirective.legend;

  const steps = [];
  const seenStepIds = new Set();
  if (Array.isArray(yaml.value.steps)) {
    yaml.value.steps.forEach((step, stepIndex) => {
      const stepPath = `/steps/${stepIndex}`;
      if (seenStepIds.has(step.id)) {
        diagnostics.push(createDiagnostic(
          'cue.step.duplicate',
          `duplicate step ID in cue: ${step.id}`,
          { ...(yaml.locate(`${stepPath}/id`) ?? yaml.origin), path: `${stepPath}/id` },
        ));
        return;
      }
      seenStepIds.add(step.id);

      const stepRefDiagnostics = validateCueDeltaReferences(step, stepPath, yaml, sceneContext, catalogIndex);
      diagnostics.push(...stepRefDiagnostics);
      if (stepRefDiagnostics.length > 0) return;

      const stepMergedDirective = applyDirectiveDelta(mergedDirective, step);
      const stepSecondaryDiagnostics = step.selection !== undefined
        ? validateSelectionSecondary(stepMergedDirective, yaml, sceneContext, catalogIndex, `${stepPath}/selection`)
        : [];
      diagnostics.push(...stepSecondaryDiagnostics);
      const stepOverlayDiagnostics = (step.surfacePatches !== undefined || step.streamlineHighlights !== undefined)
        ? validateVisualOverlays(step, yaml, sceneContext, catalogIndex, stepPath)
        : [];
      diagnostics.push(...stepOverlayDiagnostics);

      let stepSnapshot = null;
      try {
        stepSnapshot = normalizeSceneSnapshot(stripUiExtensions(stepMergedDirective), sceneContext);
      } catch (error) {
        if (Array.isArray(error.diagnostics)) {
          const prefixed = error.diagnostics.map((diag) => ({
            ...diag,
            path: diag.path ? `${stepPath}${diag.path}` : stepPath,
          }));
          diagnostics.push(...remapDiagnostics(prefixed, yaml));
          return;
        }
        throw error;
      }
      if (stepSecondaryDiagnostics.length > 0 || stepOverlayDiagnostics.length > 0) return;

      const stepFidelityIds = [...new Set([
        ...cueFidelityIds,
        ...(step.fidelity ?? []),
      ])].sort();
      const stepUi = extractUiExtensions(stepMergedDirective);
      steps.push({
        id: step.id,
        label: step.label,
        caption: step.caption ?? cueCaption,
        legend: normalizeLegend(step.legend ?? cueLegendRaw),
        fidelityIds: stepFidelityIds,
        selectionTiers: stepUi.selectionTiers,
        cascadeUi: stepUi.cascadeUi,
        visualOverlays: extractVisualOverlays(stepMergedDirective),
        snapshot: stepSnapshot,
      });
    });
  }

  if (!cueSnapshot || secondaryDiagnostics.length > 0 || cueOverlayDiagnostics.length > 0) {
    return { cue: null, diagnostics };
  }

  return {
    cue: {
      type: 'cue',
      id: yaml.value.id,
      label: yaml.value.label,
      trigger: yaml.value.trigger ?? 'both',
      group: yaml.value.group ?? null,
      caption: cueCaption,
      legend: normalizeLegend(cueLegendRaw),
      fidelityIds: cueFidelityIds,
      selectionTiers: cueUi.selectionTiers,
      cascadeUi: cueUi.cascadeUi,
      visualOverlays: extractVisualOverlays(mergedDirective),
      snapshot: cueSnapshot,
      steps,
      source: {
        line: node.position.start.line,
        column: node.position.start.column,
      },
    },
    diagnostics,
  };
}
