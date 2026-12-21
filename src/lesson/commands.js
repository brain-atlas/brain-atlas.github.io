import { getCatalogIndex } from './catalog.js';
import { createDiagnostic, throwContractDiagnostics } from './diagnostics.js';
import {
  cascadeToDirective,
  labelsToDirective,
  markersToDirective,
  normalizeCanonicalSnapshot,
  normalizeSceneSnapshot,
  splitEntityHemiRef,
} from './scene-state.js';
import { validateSceneCommand } from './schemas.js';

function ownGet(record, key) {
  return record && typeof key === 'string' && Object.hasOwn(record, key) ? record[key] : undefined;
}

function directiveFromSnapshot(snapshot) {
  return {
    id: 'command',
    visual: snapshot.visual.id,
    camera: structuredClone(snapshot.camera),
    show: [...snapshot.visibility.entities],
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
  };
}

function commandNeedsSemanticNormalization(command, catalog, catalogIndex) {
  switch (command.type) {
    case 'camera.set':
      return typeof command.camera === 'string' && !ownGet(catalog.cameraPresets, command.camera);
    case 'hemispheres.set-entity': {
      const entity = ownGet(catalog.entitiesById, command.entity);
      return Boolean(entity && entity.hemisphereMode !== 'bilateral');
    }
    case 'fibre-filter.set': {
      if (command.preset && !catalogIndex.fibreFilterPresetIds.has(command.preset)) return true;
      for (const selector of command.setA) {
        if (!catalogIndex.fibreFilterSelectorIds.has(selector)) return true;
      }
      for (const selector of command.setB) {
        if (!catalogIndex.fibreFilterSelectorIds.has(selector)) return true;
      }
      const invalidSets = command.mode === 'all'
        ? command.setA.length || command.setB.length
        : command.mode === 'touches-any' || command.mode === 'connects-within'
          ? !command.setA.length || command.setB.length
          : !command.setA.length || !command.setB.length;
      if (invalidSets) return true;
      if (command.rules?.length) return true;
      return Boolean(command.preset);
    }
    case 'selection.set':
      return Boolean(command.selected && !catalogIndex.entityIds.has(command.selected))
        || command.emphasized.some((ref) => {
          const { entityId, hemi } = splitEntityHemiRef(ref);
          if (!catalogIndex.entityIds.has(entityId)) return true;
          return Boolean(hemi && ownGet(catalog.entitiesById, entityId)?.hemisphereMode !== 'bilateral');
        });
    case 'annotations.set':
      return command.labels.length > 0 || command.markers.length > 0 || Boolean(command.cascade);
    case 'visual.set':
      return !catalogIndex.visualIds.has(command.visual);
    default:
      return false;
  }
}

function applyCommandToDirective(next, command, catalog, catalogIndex, visibleSet = null) {
  throwContractDiagnostics('scene command is invalid', validateSceneCommand(command));
  if ('entity' in command && !catalogIndex.entityIds.has(command.entity)) {
    throwContractDiagnostics('scene command contains an unknown entity', [
      createDiagnostic(
        'scene.semantic.unknown-entity',
        `unknown entity ID: ${command.entity}`,
        { path: '/entity' },
      ),
    ]);
  }
  if (command.type === 'scene.replace') {
    return directiveFromSnapshot(normalizeCanonicalSnapshot(command.snapshot, catalog));
  }

  switch (command.type) {
    case 'camera.set':
      next.camera = structuredClone(command.camera);
      break;
    case 'visibility.set': {
      if (visibleSet) {
        if (command.visible) visibleSet.add(command.entity);
        else visibleSet.delete(command.entity);
      } else {
        const visible = new Set(next.show);
        if (command.visible) visible.add(command.entity);
        else visible.delete(command.entity);
        next.show = [...visible];
      }
      break;
    }
    case 'hemispheres.set-global':
      next.hemispheres.global = { L: command.L, R: command.R };
      break;
    case 'hemispheres.set-entity':
      next.hemispheres.entities[command.entity] = { L: command.L, R: command.R };
      break;
    case 'fibre-filter.set':
      next.fibreFilter = {
        preset: command.preset,
        mode: command.mode,
        setA: [...command.setA],
        setB: [...command.setB],
        display: command.display ?? 'isolate',
        contextOpacity: command.contextOpacity === undefined
          ? 0.14
          : (command.contextOpacity === 0 ? 0 : command.contextOpacity),
        combine: command.combine ?? 'or',
        rules: (command.rules ?? []).map((rule) => ({
          target: rule.target ?? null,
          mode: rule.mode,
          setA: [...rule.setA],
          setB: [...rule.setB],
        })),
      };
      break;
    case 'cutaway.set':
      next.cutaway = command.position;
      break;
    case 'material.set':
      next.tissueOpacity = command.tissueOpacity;
      break;
    case 'playback.set':
      next.playback = {
        playing: command.playing,
        speed: command.speed,
        settled: command.settled,
      };
      break;
    case 'selection.set':
      next.selection = {
        selected: command.selected,
        emphasized: [...command.emphasized],
        subparts: command.subparts ? [...command.subparts] : [],
        strength: command.strength,
      };
      break;
    case 'visual.set':
      next.visual = command.visual;
      next.layout = command.layout;
      break;
    case 'controls.set':
      next.controls.mode = command.mode;
      break;
    case 'annotations.set':
      next.labels = structuredClone(command.labels);
      next.markers = structuredClone(command.markers);
      if ('cascade' in command) next.cascade = structuredClone(command.cascade);
      break;
    case 'turntable.set':
      next.turntable = {
        speedDegPerSec: command.speedDegPerSec === 0 ? 0 : command.speedDegPerSec,
      };
      break;
  }
  return next;
}

export function applySceneCommand(snapshot, command, catalog) {
  const validSnapshot = normalizeCanonicalSnapshot(snapshot, catalog);
  if (command?.type === 'scene.replace') {
    throwContractDiagnostics('scene command is invalid', validateSceneCommand(command));
    return normalizeCanonicalSnapshot(command.snapshot, catalog);
  }
  const next = applyCommandToDirective(directiveFromSnapshot(validSnapshot), command, catalog, getCatalogIndex(catalog));
  return normalizeSceneSnapshot(next, catalog);
}

export function applySceneCommands(snapshot, commands, catalog) {
  if (!Array.isArray(commands)) throw new TypeError('scene commands must be an array');
  let current = normalizeCanonicalSnapshot(snapshot, catalog);
  if (commands.length === 0) return current;
  const catalogIndex = getCatalogIndex(catalog);
  let next = null;
  let visibleSet = null;
  for (const command of commands) {
    if (command?.type === 'scene.replace') {
      throwContractDiagnostics('scene command is invalid', validateSceneCommand(command));
      if (next !== null) {
        if (visibleSet !== null) {
          next.show = [...visibleSet];
          visibleSet = null;
        }
        normalizeSceneSnapshot(next, catalog);
        next = null;
      }
      current = normalizeCanonicalSnapshot(command.snapshot, catalog);
      continue;
    }
    if (next === null) next = directiveFromSnapshot(current);
    if (command?.type === 'visibility.set') {
      if (visibleSet === null) visibleSet = new Set(next.show);
      applyCommandToDirective(next, command, catalog, catalogIndex, visibleSet);
    } else {
      applyCommandToDirective(next, command, catalog, catalogIndex, null);
    }
    if (commandNeedsSemanticNormalization(command, catalog, catalogIndex)) {
      if (visibleSet !== null) {
        next.show = [...visibleSet];
        visibleSet = null;
      }
      normalizeSceneSnapshot(next, catalog);
    }
  }
  if (next !== null) {
    if (visibleSet !== null) next.show = [...visibleSet];
    return normalizeSceneSnapshot(next, catalog);
  }
  return current;
}
