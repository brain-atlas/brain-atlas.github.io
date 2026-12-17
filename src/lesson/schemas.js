import { createDiagnostic, schemaErrorsToDiagnostics } from './diagnostics.js';
import lessonFormats from './https-formats.js';
import {
  calloutDirectiveSchema,
  commandSchemas,
  cueDirectiveSchema,
  demoDirectiveSchema,
  entityCatalogSchema,
  fidelityCatalogSchema,
  fibreFilterPresetCatalogSchema,
  lessonMetadataSchema,
  sceneDirectiveSchema,
} from './schema-definitions.js';
import { compileSchema } from './schema-validator.js';

export * from './schema-definitions.js';

const compile = (schema) => compileSchema(schema, lessonFormats);

export const lessonValidators = Object.freeze({
  lessonMetadata: compile(lessonMetadataSchema),
  sceneDirective: compile(sceneDirectiveSchema),
  calloutDirective: compile(calloutDirectiveSchema),
  cueDirective: compile(cueDirectiveSchema),
  demoDirective: compile(demoDirectiveSchema),
  entityCatalog: compile(entityCatalogSchema),
  fidelityCatalog: compile(fidelityCatalogSchema),
  fibreFilterPresetCatalog: compile(fibreFilterPresetCatalogSchema),
  commandSceneReplace: compile(commandSchemas['scene.replace']),
  commandCameraSet: compile(commandSchemas['camera.set']),
  commandVisibilitySet: compile(commandSchemas['visibility.set']),
  commandHemispheresSetGlobal: compile(commandSchemas['hemispheres.set-global']),
  commandHemispheresSetEntity: compile(commandSchemas['hemispheres.set-entity']),
  commandFibreFilterSet: compile(commandSchemas['fibre-filter.set']),
  commandCutawaySet: compile(commandSchemas['cutaway.set']),
  commandMaterialSet: compile(commandSchemas['material.set']),
  commandPlaybackSet: compile(commandSchemas['playback.set']),
  commandSelectionSet: compile(commandSchemas['selection.set']),
  commandVisualSet: compile(commandSchemas['visual.set']),
  commandControlsSet: compile(commandSchemas['controls.set']),
  commandAnnotationsSet: compile(commandSchemas['annotations.set']),
  commandTurntableSet: compile(commandSchemas['turntable.set']),
});

const commandValidators = Object.freeze(Object.assign(Object.create(null), {
  'scene.replace': lessonValidators.commandSceneReplace,
  'camera.set': lessonValidators.commandCameraSet,
  'visibility.set': lessonValidators.commandVisibilitySet,
  'hemispheres.set-global': lessonValidators.commandHemispheresSetGlobal,
  'hemispheres.set-entity': lessonValidators.commandHemispheresSetEntity,
  'fibre-filter.set': lessonValidators.commandFibreFilterSet,
  'cutaway.set': lessonValidators.commandCutawaySet,
  'material.set': lessonValidators.commandMaterialSet,
  'playback.set': lessonValidators.commandPlaybackSet,
  'selection.set': lessonValidators.commandSelectionSet,
  'visual.set': lessonValidators.commandVisualSet,
  'controls.set': lessonValidators.commandControlsSet,
  'annotations.set': lessonValidators.commandAnnotationsSet,
  'turntable.set': lessonValidators.commandTurntableSet,
}));

function validate(validator, scope, value, location) {
  if (validator(value)) return [];
  return schemaErrorsToDiagnostics(scope, validator.errors, location);
}

export function validateLessonMetadata(value, location) {
  return validate(lessonValidators.lessonMetadata, 'lesson', value, location);
}

export function validateSceneDirective(value, location) {
  return validate(lessonValidators.sceneDirective, 'scene', value, location);
}

export function validateCalloutDirective(value, location) {
  return validate(lessonValidators.calloutDirective, 'callout', value, location);
}

export function validateCueDirective(value, location) {
  return validate(lessonValidators.cueDirective, 'cue', value, location);
}

export function validateDemoDirective(value, location) {
  return validate(lessonValidators.demoDirective, 'demo', value, location);
}

export function validateEntityCatalog(value, location) {
  return validate(lessonValidators.entityCatalog, 'catalog.entities', value, location);
}

export function validateFidelityCatalog(value, location) {
  return validate(lessonValidators.fidelityCatalog, 'catalog.fidelity', value, location);
}

export function validateFibreFilterPresetCatalog(value, location) {
  return validate(lessonValidators.fibreFilterPresetCatalog, 'catalog.fibre-filter-presets', value, location);
}

export function validateSceneCommand(value, location) {
  const type = typeof value?.type === 'string' ? value.type : null;
  const validator = type && Object.hasOwn(commandValidators, type) ? commandValidators[type] : null;
  if (!validator) {
    return [createDiagnostic(
      'scene.command.unknown',
      `unknown scene command: ${value?.type ?? '(missing)'}`,
      { ...(location?.origin ?? {}), path: '/type' },
    )];
  }
  return validate(validator, 'scene.command', value, location);
}
