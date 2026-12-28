/**
 * Brain Atlas natural-language command assistant built on `CommandAgent` and
 * typed `ViewIntent` compilation.
 *
 * Enforces a strict 10-command allowlist (explicitly banning `scene.replace`,
 * `visual.set`, `controls.set`, and `annotations.set`), dry-runs every command
 * batch against the pure canonical scene engine before applying, and maintains
 * a bounded in-memory-only Undo stack (zero browser storage,
 * zero DOM/Three.js, zero static inference-engine imports).
 */

import { deepFreeze, ownGet } from '../shared/utils.js';
import { applySceneCommands } from '../lesson/commands.js';
import {
  normalizeCanonicalSnapshot,
  serializeSceneSnapshot,
} from '../lesson/scene-state.js';
import { commandSchemas } from '../lesson/schema-definitions.js';
import { validateSceneCommand } from '../lesson/schemas.js';
import { validateAtlasSnapshot } from '../ui/atlas-storage.js';
import {
  createAtlasGrounding,
  groundAtlasRequest,
  resolveAtlasVocabulary,
  resolveConceptCaveats,
} from './atlas-grounding.js';
import { CommandAgent } from './command-agent.js';
import { describeAtlasScene } from './scene-projection.js';
import {
  VIEW_INTENT_SCHEMA,
  analyzeRequestDomains,
  buildIntentGenerationSchema,
  compileViewIntent,
  formatIntentSchemaSummary,
} from './view-intent.js';

export { resolveAtlasVocabulary, resolveConceptCaveats };

/**
 * Strictly allowlisted scene commands the LLM Atlas assistant may emit.
 * Explicitly excludes `scene.replace`, `visual.set`, `controls.set`, and `annotations.set`.
 */
export const ALLOWED_ASSISTANT_COMMANDS = deepFreeze([
  'camera.set',
  'visibility.set',
  'hemispheres.set-global',
  'hemispheres.set-entity',
  'fibre-filter.set',
  'cutaway.set',
  'material.set',
  'playback.set',
  'selection.set',
  'turntable.set',
]);

const ALLOWED_COMMAND_SET = new Set(ALLOWED_ASSISTANT_COMMANDS);
const BANNED_COMMAND_SET = new Set([
  'scene.replace',
  'visual.set',
  'controls.set',
  'annotations.set',
]);

/**
 * Union JSON Schema covering only the 10 allowlisted Atlas assistant commands.
 * Validated cleanly by `compileSchema` without dynamic code execution.
 */
export const ASSISTANT_COMMAND_SCHEMA = deepFreeze({
  oneOf: ALLOWED_ASSISTANT_COMMANDS.map((type) => structuredClone(commandSchemas[type])),
});

const MAX_ASSISTANT_CAMERA_COORD = 1e5;
const MIN_ASSISTANT_CAMERA_DISTANCE = 30;
const MAX_ASSISTANT_CAMERA_DISTANCE = 900;
const MAX_UNKNOWN_TYPE_ECHO_CHARS = 40;

const GROUNDING_BY_CATALOG = new WeakMap();

function getDefaultGroundingForCatalog(catalog) {
  if (!catalog || typeof catalog !== 'object') {
    return createAtlasGrounding({});
  }
  let cached = GROUNDING_BY_CATALOG.get(catalog);
  if (!cached) {
    cached = createAtlasGrounding({ catalog });
    GROUNDING_BY_CATALOG.set(catalog, cached);
  }
  return cached;
}

const LEADING_POLITE_PREFIX_RE =
  /^(?:please[\s,]+)?(?:(?:can|could|would|will)\s+you\s+(?:please[\s,]+)?)?/i;

const MODAL_QUESTION_PREFIX_RE = /^(?:please[\s,]+)?(?:can|could|would|will)\s+you\b/i;

const LEADING_MODIFIER_RE = /^(?:please|just|briefly|quickly|kindly|simply|shortly|now)[\s,]+/i;

const NEGATED_VIEW_START_RE =
  /^(?:(?:don'?t|do\s+not|never)\s+(?:also\s+)?(?:show|hide|focus|isolate|set|display|filter|highlight|switch|make|turn|zoom|rotate|pause|play|resume|reset|add|remove|enable|disable|open|cut|cutaway|slice|visualize|select|deselect|unselect)|stop\s+(?:showing|displaying|the\s+animation|animation|playback|playing|spin|spinning|turntable|motion|activity))\b/i;

const GOVERNING_VIEW_VERB_RE =
  /^(?:also\s+)?(?:show|hide|focus|isolate|set|display|filter|highlight|switch|make|turn|zoom|rotate|pause|play|resume|reset|add|remove|enable|disable|open|cut|cutaway|slice|visualize|select|deselect|unselect)\b/i;

const GOVERNING_EXPLAIN_VERB_RE =
  /^(?:what|why|how|which|where|who|when|is|are|was|were|does|do|did|explain|describe|compare|summarize|summarise|tell|list|define)\b/i;

/**
 * Classifies a unified Assistant prompt as a view command or a read-only explanation.
 *
 * Strips leading polite framing (`please`, `can/could/would/will you [please]`)
 * and leading modifiers (`briefly`, `just`, `quickly`, `kindly`, ...) before
 * checking the governing verb: read-only verbs (`explain`, `describe`,
 * `summarize`, `compare`, `tell`, `what`, `why`, `how`, `which`, `where`, `is`,
 * `are`, `does`, `do`, ...) route to `'explain'` even without `?`, while
 * polite/imperative view verbs (including negated view directives like
 * `"do not show ..."` / `"stop showing ..."`) route to `'view'`.
 *
 * Ambiguous modal questions without an explicit edit verb (e.g.
 * `"Can you help me understand V1"`) also route to `'explain'`.
 *
 * @param {string} prompt
 * @param {{ canEditView?: boolean }} [options]
 * @returns {'view' | 'explain'}
 */
export function classifyAssistantIntent(prompt, { canEditView = true } = {}) {
  if (!canEditView) return 'explain';
  const normalized =
    typeof prompt === 'string'
      ? prompt.replace(/[\u2018\u2019\u2032]/g, "'").trim()
      : '';
  if (!normalized) return 'explain';
  let isModalQuestion = false;
  let core = normalized;
  while (core) {
    if (MODAL_QUESTION_PREFIX_RE.test(core)) {
      isModalQuestion = true;
    }
    const next = core
      .replace(LEADING_POLITE_PREFIX_RE, '')
      .trim()
      .replace(LEADING_MODIFIER_RE, '')
      .trim();
    if (next === core) break;
    core = next;
  }
  if (!core) return 'explain';
  if (NEGATED_VIEW_START_RE.test(core)) return 'view';
  if (GOVERNING_EXPLAIN_VERB_RE.test(core)) return 'explain';
  if (GOVERNING_VIEW_VERB_RE.test(core)) return 'view';
  if (isModalQuestion) return 'explain';
  if (normalized.endsWith('?')) return 'explain';
  return 'view';
}

/**
 * Validates a proposed batch of Atlas assistant commands without mutating `snapshot`.
 *
 * Returns an empty array when valid, or an array of structured `Diagnostic` items
 * on any allowlist violation, schema error, count limit breach, or dry-run semantic error.
 *
 * @param {unknown} commands
 * @param {{ snapshot: object, catalog: object, maxCommands?: number, isGlobalAtlas?: boolean }} context
 * @returns {Array<object>}
 */
export function validateAtlasAssistantCommands(
  commands,
  { snapshot, catalog, maxCommands = 20, isGlobalAtlas } = {},
) {
  if (!Array.isArray(commands)) {
    return [
      {
        code: 'ASSISTANT_COMMANDS_NOT_ARRAY',
        severity: 'error',
        path: '/commands',
        message: 'commands must be an array.',
      },
    ];
  }

  if (!Number.isInteger(maxCommands) || maxCommands < 0) {
    return [
      {
        code: 'ASSISTANT_INVALID_LIMIT',
        severity: 'error',
        path: '/commands',
        message: `maxCommands must be a non-negative integer (got ${maxCommands}).`,
      },
    ];
  }

  if (commands.length > maxCommands) {
    return [
      {
        code: 'ASSISTANT_COMMAND_LIMIT_EXCEEDED',
        severity: 'error',
        path: '/commands',
        measured: commands.length,
        limit: maxCommands,
        message: `Command batch contains ${commands.length} commands, exceeding the maximum of ${maxCommands}.`,
        hint: `Emit at most ${maxCommands} commands per plan.`,
      },
    ];
  }

  if (!snapshot || typeof snapshot !== 'object') {
    return [
      {
        code: 'ASSISTANT_MISSING_SNAPSHOT',
        severity: 'error',
        message: 'Cannot validate commands without a current canonical scene snapshot.',
      },
    ];
  }

  if (!catalog || typeof catalog !== 'object') {
    return [
      {
        code: 'ASSISTANT_MISSING_CATALOG',
        severity: 'error',
        message: 'Cannot validate commands without a validated atlas catalog.',
      },
    ];
  }

  const diagnostics = [];
  let globalHemiCount = 0;

  for (let i = 0; i < commands.length; i += 1) {
    const cmd = commands[i];
    const basePath = `/commands/${i}`;

    if (!cmd || typeof cmd !== 'object' || Array.isArray(cmd)) {
      diagnostics.push({
        code: 'ASSISTANT_COMMAND_INVALID_ITEM',
        severity: 'error',
        path: basePath,
        message: `Command at index ${i} must be a plain object.`,
      });
      continue;
    }

    const type = cmd.type;
    if (typeof type !== 'string' || !type) {
      diagnostics.push({
        code: 'ASSISTANT_COMMAND_MISSING_TYPE',
        severity: 'error',
        path: `${basePath}/type`,
        message: `Command at index ${i} is missing a string "type".`,
      });
      continue;
    }

    if (BANNED_COMMAND_SET.has(type)) {
      diagnostics.push({
        code: 'ASSISTANT_COMMAND_DISALLOWED',
        severity: 'error',
        path: `${basePath}/type`,
        target: type,
        message: `Command "${type}" is disallowed for the Atlas assistant.`,
        hint: `Use only allowlisted commands: ${ALLOWED_ASSISTANT_COMMANDS.join(', ')}`,
      });
      continue;
    }

    if (!ALLOWED_COMMAND_SET.has(type)) {
      const safeType =
        type.length > MAX_UNKNOWN_TYPE_ECHO_CHARS
          ? `${type.slice(0, MAX_UNKNOWN_TYPE_ECHO_CHARS)}…`
          : type;
      diagnostics.push({
        code: 'ASSISTANT_COMMAND_UNKNOWN',
        severity: 'error',
        path: `${basePath}/type`,
        target: safeType,
        message: `Unknown or unsupported Atlas assistant command "${safeType}".`,
        hint: `Use only allowlisted commands: ${ALLOWED_ASSISTANT_COMMANDS.join(', ')}`,
      });
      continue;
    }

    const schemaDiagnostics = validateSceneCommand(cmd);
    for (const d of schemaDiagnostics) {
      diagnostics.push({
        code: d.code || 'ASSISTANT_COMMAND_SCHEMA_ERROR',
        severity: 'error',
        path: `${basePath}${d.path ?? ''}`,
        target: type,
        message: d.message,
      });
    }
    if (schemaDiagnostics.length > 0) continue;

    if (
      type === 'camera.set' &&
      cmd.camera &&
      typeof cmd.camera === 'object' &&
      Array.isArray(cmd.camera.position) &&
      Array.isArray(cmd.camera.target)
    ) {
      const { position, target } = cmd.camera;
      const outOfBounds = [...position, ...target].some(
        (coord) => !Number.isFinite(coord) || Math.abs(coord) > MAX_ASSISTANT_CAMERA_COORD,
      );
      const distance = Math.hypot(
        position[0] - target[0],
        position[1] - target[1],
        position[2] - target[2],
      );
      if (
        outOfBounds ||
        !Number.isFinite(distance) ||
        distance < MIN_ASSISTANT_CAMERA_DISTANCE ||
        distance > MAX_ASSISTANT_CAMERA_DISTANCE
      ) {
        diagnostics.push({
          code: 'ASSISTANT_CAMERA_OUT_OF_BOUNDS',
          severity: 'error',
          path: `${basePath}/camera`,
          target: 'camera.set',
          message:
            `Camera position and target must have finite coordinates within ±${MAX_ASSISTANT_CAMERA_COORD} and a separation between ${MIN_ASSISTANT_CAMERA_DISTANCE} and ${MAX_ASSISTANT_CAMERA_DISTANCE}.`,
        });
      }
    }

    if (
      type === 'turntable.set' &&
      snapshot.controlPolicy?.mode === 'explore' &&
      cmd.speedDegPerSec !== 0
    ) {
      diagnostics.push({
        code: 'ASSISTANT_TURNTABLE_UNSUPPORTED_IN_EXPLORE',
        severity: 'error',
        path: `${basePath}/speedDegPerSec`,
        target: 'turntable.set',
        message: 'Turntable rotation is unavailable in Atlas explore mode (turntable speed remains 0).',
        hint: 'Omit turntable.set or set speedDegPerSec to 0.',
      });
    }

    if (type === 'hemispheres.set-global') {
      globalHemiCount += 1;
      if (globalHemiCount > 1) {
        diagnostics.push({
          code: 'ASSISTANT_DUPLICATE_GLOBAL_HEMISPHERE',
          severity: 'error',
          path: basePath,
          target: 'hemispheres.set-global',
          message: 'Emit at most one hemispheres.set-global command per plan.',
          hint: 'Keep only the single requested hemisphere setting.',
        });
      }
      if (cmd.L === false && cmd.R === false) {
        diagnostics.push({
          code: 'ASSISTANT_EMPTY_HEMISPHERES',
          severity: 'error',
          path: basePath,
          target: 'hemispheres.set-global',
          message: 'Cannot disable both L and R hemispheres globally.',
          hint: 'Keep at least one hemisphere enabled (L:true or R:true).',
        });
      }
    }
  }

  if (diagnostics.length > 0) {
    return diagnostics;
  }

  if (commands.length === 0) {
    return [];
  }

  let dryRunSnapshot;
  try {
    dryRunSnapshot = applySceneCommands(snapshot, commands, catalog);
  } catch (err) {
    if (err && typeof err === 'object' && Array.isArray(err.diagnostics) && err.diagnostics.length > 0) {
      return err.diagnostics.map((d) => ({
        code: d.code || 'ASSISTANT_SEMANTIC_ERROR',
        severity: 'error',
        ...(d.path ? { path: d.path } : {}),
        ...(d.line !== undefined ? { line: d.line } : {}),
        ...(d.column !== undefined ? { column: d.column } : {}),
        message: d.message || 'Scene command failed semantic validation.',
      }));
    }
    return [
      {
        code: 'ASSISTANT_DRY_RUN_ERROR',
        severity: 'error',
        message: err instanceof Error ? err.message : String(err),
      },
    ];
  }

  const checkGlobalPersistence =
    isGlobalAtlas === true ||
    (isGlobalAtlas === undefined &&
      snapshot.controlPolicy?.mode === 'explore' &&
      snapshot.visual?.id === 'atlas' &&
      (snapshot.annotations?.labels?.length ?? 0) === 0 &&
      (snapshot.annotations?.markers?.length ?? 0) === 0 &&
      snapshot.annotations?.cascade == null &&
      (snapshot.selection?.subparts?.length ?? 0) === 0);

  if (checkGlobalPersistence) {
    if ((dryRunSnapshot.selection?.subparts?.length ?? 0) > 0) {
      return [
        {
          code: 'ASSISTANT_SUBPARTS_UNSUPPORTED_IN_GLOBAL_ATLAS',
          severity: 'error',
          path: '/commands',
          target: 'selection.set',
          message: 'Subpart selection is not supported in persisted global Atlas views; omit selection.subparts.',
        },
      ];
    }
    try {
      validateAtlasSnapshot(dryRunSnapshot, catalog);
    } catch (err) {
      return [
        {
          code: 'ASSISTANT_UNPERSISTABLE_ATLAS_STATE',
          severity: 'error',
          path: '/commands',
          message:
            err instanceof Error
              ? err.message
              : 'Resulting state cannot be persisted as a global Atlas view.',
        },
      ];
    }
  }

  return [];
}

/**
 * Legacy direct-command generation schema helper retained for backwards
 * compatibility with direct-mode callers and tests.
 *
 * @param {Array<{ id: string }>} vocab
 * @param {{ snapshot?: object, catalog?: object }} [state]
 * @param {string} [userRequest]
 */
export function buildAtlasGenerationSchema(vocab, state = {}, userRequest = '') {
  const catalog = state?.catalog;
  const snapshot = state?.snapshot;
  const entitiesById = catalog?.entitiesById ?? {};
  const visibleEntities = Array.isArray(snapshot?.visibility?.entities)
    ? snapshot.visibility.entities
    : [];

  const entityIdSet = new Set();
  for (const item of Array.isArray(vocab) ? vocab : []) {
    if (item?.id && ownGet(entitiesById, item.id)) {
      entityIdSet.add(item.id);
    }
  }
  if (ownGet(entitiesById, 'layer.cortex')) {
    entityIdSet.add('layer.cortex');
  }
  for (const id of visibleEntities.slice(0, 4)) {
    if (ownGet(entitiesById, id)) {
      entityIdSet.add(id);
    }
  }
  const resolvedEntityIds = [...entityIdSet];
  const bilateralEntityIds = resolvedEntityIds.filter(
    (id) => ownGet(entitiesById, id)?.hemisphereMode === 'bilateral',
  );
  const cameraPresetIds = Object.keys(catalog?.cameraPresets ?? {}).sort();

  const filterPresetIds = Object.keys(catalog?.fibreFilterPresetsById ?? {}).sort();
  const filterSelectorIds = Object.keys(catalog?.fibreFilterSelectorsById ?? {}).sort();
  const mentionsFilter =
    /\b(?:filter|fibre|fiber|connects|touches|endpoint|ventral|dorsal|extrastriate|integrated stream)\b/i.test(
      String(userRequest ?? ''),
    ) || /\b(?:fibre-filter|endpoint)\.[a-z0-9-]+/i.test(String(userRequest ?? ''));

  const branches = [];

  if (cameraPresetIds.length > 0) {
    branches.push({
      type: 'object',
      additionalProperties: false,
      required: ['type', 'camera'],
      properties: {
        type: { const: 'camera.set' },
        camera: { enum: cameraPresetIds },
      },
    });
  }

  if (resolvedEntityIds.length > 0) {
    branches.push({
      type: 'object',
      additionalProperties: false,
      required: ['type', 'entity', 'visible'],
      properties: {
        type: { const: 'visibility.set' },
        entity: { enum: resolvedEntityIds },
        visible: { type: 'boolean' },
      },
    });
  }

  branches.push({
    type: 'object',
    additionalProperties: false,
    required: ['type', 'L', 'R'],
    properties: {
      type: { const: 'hemispheres.set-global' },
      L: { type: 'boolean' },
      R: { type: 'boolean' },
    },
  });

  if (bilateralEntityIds.length > 0) {
    branches.push({
      type: 'object',
      additionalProperties: false,
      required: ['type', 'entity', 'L', 'R'],
      properties: {
        type: { const: 'hemispheres.set-entity' },
        entity: { enum: bilateralEntityIds },
        L: { type: 'boolean' },
        R: { type: 'boolean' },
      },
    });
  }

  if (mentionsFilter && (filterPresetIds.length > 0 || filterSelectorIds.length > 0)) {
    const selectorSet = new Set(filterSelectorIds);
    const specialSelectorIds = filterSelectorIds.filter((id) => !ownGet(entitiesById, id));
    const endpointEnum = [
      ...new Set([...resolvedEntityIds.filter((id) => selectorSet.has(id)), ...specialSelectorIds]),
    ];
    if (endpointEnum.length > 0) {
      branches.push({
        type: 'object',
        additionalProperties: false,
        required: ['type', 'preset', 'mode', 'setA', 'setB'],
        properties: {
          type: { const: 'fibre-filter.set' },
          preset: {
            anyOf: [
              ...(filterPresetIds.length > 0 ? [{ enum: filterPresetIds }] : []),
              { type: 'null' },
            ],
          },
          mode: { enum: ['all', 'touches-any', 'connects-within', 'connects-between'] },
          setA: { type: 'array', items: { enum: endpointEnum } },
          setB: { type: 'array', items: { enum: endpointEnum } },
        },
      });
    }
  }

  branches.push(
    {
      type: 'object',
      additionalProperties: false,
      required: ['type', 'position'],
      properties: {
        type: { const: 'cutaway.set' },
        position: { type: 'integer', minimum: 0, maximum: 100 },
      },
    },
    {
      type: 'object',
      additionalProperties: false,
      required: ['type', 'tissueOpacity'],
      properties: {
        type: { const: 'material.set' },
        tissueOpacity: { type: 'number', minimum: 0, maximum: 1 },
      },
    },
    {
      type: 'object',
      additionalProperties: false,
      required: ['type', 'playing', 'speed', 'settled'],
      properties: {
        type: { const: 'playback.set' },
        playing: { type: 'boolean' },
        speed: { type: 'integer', minimum: 15, maximum: 160 },
        settled: { type: 'boolean' },
      },
    },
  );

  if (resolvedEntityIds.length > 0) {
    branches.push({
      type: 'object',
      additionalProperties: false,
      required: ['type', 'selected', 'emphasized', 'strength'],
      properties: {
        type: { const: 'selection.set' },
        selected: { anyOf: [{ enum: resolvedEntityIds }, { type: 'null' }] },
        emphasized: { type: 'array', items: { enum: resolvedEntityIds } },
        strength: { type: 'number', minimum: 0, maximum: 1 },
      },
    });
  }

  if (snapshot?.controlPolicy?.mode !== 'explore') {
    branches.push({
      type: 'object',
      additionalProperties: false,
      required: ['type', 'speedDegPerSec'],
      properties: {
        type: { const: 'turntable.set' },
        speedDegPerSec: { type: 'number', minimum: -20, maximum: 20 },
      },
    });
  }

  return {
    type: 'object',
    additionalProperties: false,
    required: ['commands', 'isolate', 'explanation'],
    properties: {
      commands: {
        type: 'array',
        ...(branches.length > 0 ? { minItems: 1 } : {}),
        items: { oneOf: branches },
      },
      isolate: { type: 'boolean' },
      explanation: { type: 'string' },
    },
  };
}

function checkPlanHasEffect(rawCommands, finalCommands, snapshot, catalog) {
  if (!rawCommands.length || !snapshot || !catalog) return null;
  try {
    const beforeSerialized = serializeSceneSnapshot(normalizeCanonicalSnapshot(snapshot, catalog));
    const afterSerialized = serializeSceneSnapshot(applySceneCommands(snapshot, finalCommands, catalog));
    if (afterSerialized === beforeSerialized) {
      let hint;
      if (rawCommands.every((c) => c?.type === 'material.set')) {
        hint =
          'tissueOpacity already equals the current value; emit a different number in 0..1 (for example 0.04 for transparent or 0.5 for opaque) and keep isolate=false.';
      } else if (rawCommands.some((c) => c?.type === 'visibility.set' && c.visible === true)) {
        hint =
          'That entity is already visible. To hide it, set visible:false with isolate=false; to isolate only it, set isolate=true.';
      } else if (rawCommands.some((c) => c?.type === 'visibility.set' && c.visible === false)) {
        hint =
          'That entity is already hidden; choose a visible entity or another requested change.';
      } else {
        hint =
          'Emit a command that changes the current view (for example a different camera, cutaway position, hemisphere setting, tissueOpacity, or entity visibility).';
      }
      return {
        code: 'ASSISTANT_PLAN_NO_EFFECT',
        severity: 'error',
        path: '/commands',
        message: 'Commands did not change the current view.',
        hint,
      };
    }
  } catch {
    // Let downstream validation surface semantic errors.
  }
  return null;
}

/**
 * Expands a legacy plan with `isolate: true` into canonical allowlisted
 * `visibility.set` commands that hide unrelated visible entities while
 * retaining `layer.cortex` (unless explicitly hidden) and every shown/selected entity.
 *
 * Fails closed without mutating the scene if no non-cortex entity is kept.
 *
 * @param {{ isolate?: boolean, commands: object[] }} parsed
 * @param {{ snapshot: object, catalog: object, isGlobalAtlas?: boolean }} state
 * @returns {{ commands: object[], diagnostics: object[] }}
 */
export function expandIsolatedPlanCommands(parsed, state = {}) {
  const rawCommands = Array.isArray(parsed?.commands) ? parsed.commands : [];
  const snapshot = state?.snapshot;
  const catalog = state?.catalog;
  if (parsed?.isolate !== true) {
    const noOpDiag = checkPlanHasEffect(rawCommands, rawCommands, snapshot, catalog);
    if (noOpDiag) {
      return { commands: [], diagnostics: [noOpDiag] };
    }
    return { commands: rawCommands, diagnostics: [] };
  }

  if (!snapshot || !catalog) {
    return {
      commands: [],
      diagnostics: [
        {
          code: 'ASSISTANT_ISOLATE_MISSING_STATE',
          severity: 'error',
          message: 'Cannot isolate entities without a current snapshot and catalog.',
        },
      ],
    };
  }

  const entitiesById = catalog.entitiesById ?? {};
  const visibleNow = Array.isArray(snapshot.visibility?.entities)
    ? snapshot.visibility.entities
    : [];
  const visibleNowSet = new Set(visibleNow);

  const keepSet = new Set();
  let explicitlyHidesCortex = false;
  let hasSelectionCommand = false;

  for (const cmd of rawCommands) {
    if (!cmd || typeof cmd !== 'object') continue;
    if (cmd.type === 'visibility.set' && typeof cmd.entity === 'string') {
      if (cmd.visible === true) {
        keepSet.add(cmd.entity);
      } else if (cmd.entity === 'layer.cortex' && cmd.visible === false) {
        explicitlyHidesCortex = true;
      }
    } else if (cmd.type === 'hemispheres.set-entity' && typeof cmd.entity === 'string') {
      if (cmd.L || cmd.R) {
        keepSet.add(cmd.entity);
      }
    } else if (cmd.type === 'selection.set') {
      hasSelectionCommand = true;
      if (typeof cmd.selected === 'string' && ownGet(entitiesById, cmd.selected)) {
        keepSet.add(cmd.selected);
      }
      if (Array.isArray(cmd.emphasized)) {
        for (const ref of cmd.emphasized) {
          if (typeof ref !== 'string') continue;
          const baseId = ref.split(':')[0];
          if (ownGet(entitiesById, baseId)) {
            keepSet.add(baseId);
          }
        }
      }
    }
  }

  const hasNonCortexKeep = [...keepSet].some((id) => id !== 'layer.cortex');
  if (!hasNonCortexKeep) {
    return {
      commands: [],
      diagnostics: [
        {
          code: 'ASSISTANT_ISOLATE_EMPTY_TARGET',
          severity: 'error',
          path: '/isolate',
          message: 'isolate=true requires at least one non-cortex entity to show or select.',
          hint: 'Show or select the target structure(s), or set isolate to false.',
        },
      ],
    };
  }

  if (!explicitlyHidesCortex && ownGet(entitiesById, 'layer.cortex')) {
    keepSet.add('layer.cortex');
  }

  const expanded = [];
  for (const id of visibleNow) {
    if (!keepSet.has(id)) {
      expanded.push({ type: 'visibility.set', entity: id, visible: false });
    }
  }
  const explicitlyShown = new Set(
    rawCommands
      .filter((cmd) => cmd?.type === 'visibility.set' && cmd.visible === true)
      .map((cmd) => cmd.entity),
  );
  for (const id of keepSet) {
    if (!visibleNowSet.has(id) && !explicitlyShown.has(id)) {
      expanded.push({ type: 'visibility.set', entity: id, visible: true });
    }
  }

  expanded.push(...rawCommands);

  const hadPriorSelection = Boolean(
    snapshot.selection?.selected ||
    (Array.isArray(snapshot.selection?.emphasized) && snapshot.selection.emphasized.length > 0),
  );
  if (!hasSelectionCommand && hadPriorSelection) {
    expanded.push({ type: 'selection.set', selected: null, emphasized: [], strength: 0 });
  }

  const dryRunDiagnostics = validateAtlasAssistantCommands(expanded, {
    snapshot,
    catalog,
    maxCommands: Math.max(20, expanded.length),
    isGlobalAtlas: state.isGlobalAtlas,
  });
  if (dryRunDiagnostics.length > 0) {
    return { commands: [], diagnostics: dryRunDiagnostics };
  }

  const noOpDiag = checkPlanHasEffect(rawCommands, expanded, snapshot, catalog);
  if (noOpDiag) {
    return { commands: [], diagnostics: [noOpDiag] };
  }

  return { commands: expanded, diagnostics: [] };
}

/**
 * Creates a fail-closed Atlas assistant wrapping `CommandAgent` in typed
 * `ViewIntent` mode with an in-memory-only bounded Undo stack.
 *
 * @param {{
 *   getSnapshot: () => object,
 *   getCatalog: () => object,
 *   getGrounding?: () => object,
 *   applyCommands: (commands: object[]) => Promise<boolean | void> | boolean | void,
 *   restoreSnapshot?: (snapshot: object) => Promise<boolean | void> | boolean | void,
 *   getContextKey?: () => string | null,
 *   canEditView?: () => boolean,
 *   isGlobalAtlas?: () => boolean,
 *   maxUndo?: number,
 *   maxRepairTurns?: number,
 * }} config
 */
export function createAtlasCommandAgent({
  getSnapshot,
  getCatalog,
  getGrounding,
  applyCommands,
  restoreSnapshot,
  getContextKey,
  canEditView,
  isGlobalAtlas,
  maxUndo = 20,
  maxRepairTurns = 1,
} = {}) {
  if (typeof getSnapshot !== 'function') {
    throw new TypeError('createAtlasCommandAgent requires a getSnapshot() function.');
  }
  if (typeof getCatalog !== 'function') {
    throw new TypeError('createAtlasCommandAgent requires a getCatalog() function.');
  }
  if (getGrounding !== undefined && typeof getGrounding !== 'function') {
    throw new TypeError('getGrounding must be a function when provided.');
  }
  if (typeof applyCommands !== 'function') {
    throw new TypeError('createAtlasCommandAgent requires an applyCommands(commands) function.');
  }
  if (restoreSnapshot !== undefined && typeof restoreSnapshot !== 'function') {
    throw new TypeError('restoreSnapshot must be a function when provided.');
  }
  if (getContextKey !== undefined && typeof getContextKey !== 'function') {
    throw new TypeError('getContextKey must be a function when provided.');
  }
  if (canEditView !== undefined && typeof canEditView !== 'function') {
    throw new TypeError('canEditView must be a function when provided.');
  }
  if (isGlobalAtlas !== undefined && typeof isGlobalAtlas !== 'function') {
    throw new TypeError('isGlobalAtlas must be a function when provided.');
  }
  if (!Number.isFinite(maxUndo) || !Number.isInteger(maxUndo) || maxUndo < 0) {
    throw new RangeError(`maxUndo must be a finite non-negative integer (got ${maxUndo}).`);
  }

  const undoStack = [];
  let contextVersion = 0;
  const activePlanControllers = new Set();

  function snapshotContext() {
    return {
      version: contextVersion,
      key: typeof getContextKey === 'function' ? getContextKey() : null,
    };
  }

  function isContextStale(ctx) {
    if (!ctx) return true;
    if (contextVersion !== ctx.version) return true;
    if (typeof getContextKey === 'function' && getContextKey() !== ctx.key) return true;
    return false;
  }

  const agent = new CommandAgent({
    name: 'brain-atlas-assistant',
    description: 'Translates natural-language view requests into typed Brain Atlas ViewIntents.',
    intentSchema: VIEW_INTENT_SCHEMA,
    maxTokens: 512,
    maxRepairTurns,
    shouldContinue: (state) => !isContextStale(state?.startCtx),
    systemInstructions: [
      'Never invent structures absent from the vocabulary; emit clarify when a requested structure is not in the catalog.',
      'Be concise and honest: anterior pathway is schematic, right optic radiation is mirrored at runtime, association tracts use modeled 50/50 direction, short-range contours vibrate with zero net travel, and region.* are template shells with no activity.',
    ].join('\n'),
    formatIntentSummary: (_vocab, state, userRequest) => {
      const grounded = state?.groundedRequest;
      const domains = analyzeRequestDomains(userRequest, grounded ?? state?.grounding, state?.snapshot);
      return formatIntentSchemaSummary(domains, grounded);
    },
    buildStateSummary: (state) => {
      if (!state?.snapshot) return '';
      return describeAtlasScene(state.snapshot, state.grounding ?? state.catalog, {
        compact: true,
      });
    },
    buildGenerationSchema: (_vocab, state, userRequest) =>
      buildIntentGenerationSchema(
        userRequest,
        state?.groundedRequest ?? state?.grounding ?? state?.catalog,
        state?.snapshot,
      ),
    resolveVocabulary: (userQuery, state) =>
      resolveAtlasVocabulary(userQuery, {
        snapshot: state?.snapshot,
        catalog: state?.catalog,
        grounding: state?.grounding,
        includeDefaultFallback: false,
      }),
    compileIntent: (intent, state, userRequest) =>
      compileViewIntent(intent, {
        snapshot: state?.snapshot,
        catalog: state?.catalog,
        grounding: state?.groundedRequest ?? state?.grounding,
        isGlobalAtlas: state?.isGlobalAtlas,
        request: userRequest,
      }),
    validate: (commands, state) =>
      validateAtlasAssistantCommands(commands, {
        snapshot: state?.snapshot,
        catalog: state?.catalog,
        maxCommands: Math.max(20, Array.isArray(commands) ? commands.length : 20),
        isGlobalAtlas: state?.isGlobalAtlas,
      }),
    apply: async (commands, state) => {
      if (commands.length === 0) {
        return { applied: false };
      }
      if (isContextStale(state?.startCtx)) {
        return {
          applied: false,
          stale: true,
          code: 'ASSISTANT_CONTEXT_CHANGED',
          message: 'The active view or workspace changed before the AI plan finished; no changes were applied.',
        };
      }
      if (typeof canEditView === 'function' && !canEditView()) {
        return {
          applied: false,
          code: 'ASSISTANT_VIEW_NOT_EDITABLE',
          message: 'The current view is not editable right now; no changes were applied.',
        };
      }
      const outcome = await applyCommands(commands);
      if (outcome && typeof outcome === 'object' && outcome.applied === false) {
        return outcome;
      }
      if (outcome === false) {
        return {
          applied: false,
          code: 'ASSISTANT_APPLY_FAILED',
          message: 'The viewer could not apply the command batch; the scene was left unchanged.',
        };
      }
      return { applied: true };
    },
  });

  async function plan(llm, request, options = {}) {
    const startCtx = snapshotContext();
    const snapshot = getSnapshot();
    const catalog = getCatalog();
    const grounding =
      typeof getGrounding === 'function'
        ? (getGrounding() ?? getDefaultGroundingForCatalog(catalog))
        : getDefaultGroundingForCatalog(catalog);
    const groundedRequest = groundAtlasRequest(grounding, request, { snapshot });
    const beforeSnapshot =
      snapshot !== undefined && snapshot !== null ? structuredClone(snapshot) : snapshot;

    const planController = new AbortController();
    let contextInvalidated = false;
    const externalSignal = options?.signal;
    const onExternalAbort = () => {
      if (!planController.signal.aborted) {
        planController.abort();
      }
    };
    if (externalSignal) {
      if (externalSignal.aborted) {
        planController.abort();
      } else {
        externalSignal.addEventListener('abort', onExternalAbort, { once: true });
      }
    }
    const entry = {
      markInvalidated: () => {
        contextInvalidated = true;
        if (!planController.signal.aborted) {
          planController.abort();
        }
      },
    };
    activePlanControllers.add(entry);

    const staleResult = () => ({
      ok: false,
      applied: false,
      stale: true,
      commands: [],
      explanation: '',
      diagnostics: [
        {
          code: 'ASSISTANT_CONTEXT_CHANGED',
          severity: 'error',
          message: 'The active view or workspace changed before the AI plan finished; no changes were applied.',
        },
      ],
      turnsUsed: 1,
      rawText: '',
    });

    try {
      let result;
      try {
        result = await agent.plan(
          llm,
          request,
          {
            snapshot,
            catalog,
            grounding,
            groundedRequest,
            isGlobalAtlas: typeof isGlobalAtlas === 'function' ? Boolean(isGlobalAtlas()) : undefined,
            startCtx,
          },
          {
            autoApply: options?.autoApply ?? true,
            signal: planController.signal,
            ...(Array.isArray(options?.conversationHistory)
              ? { conversationHistory: options.conversationHistory }
              : {}),
            ...(Number.isInteger(options?.maxTokens)
              ? { maxTokens: options.maxTokens }
              : {}),
            ...(typeof options?.onProgress === 'function' ? { onProgress: options.onProgress } : {}),
          },
        );
      } catch (err) {
        if (contextInvalidated && !externalSignal?.aborted) {
          return staleResult();
        }
        throw err;
      }

      if (isContextStale(startCtx) && !result.applied) {
        return {
          ...result,
          ok: false,
          applied: false,
          stale: true,
          commands: [],
          explanation: '',
          diagnostics: [
            {
              code: 'ASSISTANT_CONTEXT_CHANGED',
              severity: 'error',
              message: 'The active view or workspace changed before the AI plan finished; no changes were applied.',
            },
          ],
        };
      }

      if (
        result.ok &&
        result.applied &&
        result.commands.length > 0 &&
        maxUndo > 0 &&
        !isContextStale(startCtx)
      ) {
        undoStack.push(beforeSnapshot);
        while (undoStack.length > maxUndo) {
          undoStack.shift();
        }
      }

      return result;
    } finally {
      activePlanControllers.delete(entry);
      externalSignal?.removeEventListener('abort', onExternalAbort);
    }
  }

  async function undoLast() {
    if (undoStack.length === 0) {
      return { ok: false };
    }
    if (typeof canEditView === 'function' && !canEditView()) {
      return { ok: false, reason: 'not-editable' };
    }
    const startCtx = snapshotContext();
    const prev = undoStack.pop();
    try {
      const outcome = restoreSnapshot
        ? await restoreSnapshot(prev)
        : await applyCommands([{ type: 'scene.replace', snapshot: prev }]);
      if (
        outcome === false ||
        (outcome && typeof outcome === 'object' && (outcome.ok === false || outcome.applied === false))
      ) {
        if (!isContextStale(startCtx) && undoStack.length < maxUndo) {
          undoStack.push(prev);
        }
        return {
          ok: false,
          ...(outcome &&
          typeof outcome === 'object' &&
          (outcome.recoveryFailed || outcome.code === 'ASSISTANT_APPLY_RECOVERY_FAILED')
            ? { recoveryFailed: true }
            : {}),
        };
      }
      return { ok: true, restored: prev };
    } catch (err) {
      if (!isContextStale(startCtx) && undoStack.length < maxUndo) {
        undoStack.push(prev);
      }
      throw err;
    }
  }

  function canUndo() {
    return undoStack.length > 0;
  }

  function clearUndo() {
    contextVersion += 1;
    undoStack.length = 0;
    for (const entry of activePlanControllers) {
      entry.markInvalidated();
    }
  }

  function getUndoDepth() {
    return undoStack.length;
  }

  return Object.freeze({
    plan,
    undoLast,
    canUndo,
    clearUndo,
    getUndoDepth,
  });
}
