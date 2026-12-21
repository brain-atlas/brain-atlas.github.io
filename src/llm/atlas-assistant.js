/**
 * Brain Atlas natural-language command assistant built on `CommandAgent`.
 *
 * Enforces a strict 10-command allowlist (explicitly banning `scene.replace`,
 * `visual.set`, `controls.set`, and `annotations.set`), dry-runs every command
 * batch against the pure canonical scene engine before applying, and maintains
 * a bounded in-memory-only Undo stack (zero `localStorage`/`sessionStorage`,
 * zero DOM/Three.js, zero static runtime imports).
 */

import { applySceneCommands } from '../lesson/commands.js';
import { commandSchemas } from '../lesson/schema-definitions.js';
import { validateSceneCommand } from '../lesson/schemas.js';
import { validateAtlasSnapshot } from '../ui/atlas-storage.js';
import { CommandAgent } from './command-agent.js';

function deepFreeze(value) {
  if (value === null || typeof value !== 'object' || Object.isFrozen(value)) return value;
  for (const child of Object.values(value)) deepFreeze(child);
  return Object.freeze(value);
}

function ownGet(record, key) {
  return record && typeof key === 'string' && Object.hasOwn(record, key) ? record[key] : undefined;
}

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
 * Validated cleanly by `compileSchema` without `eval`/`new Function`.
 */
export const ASSISTANT_COMMAND_SCHEMA = deepFreeze({
  oneOf: ALLOWED_ASSISTANT_COMMANDS.map((type) => structuredClone(commandSchemas[type])),
});

const MAX_VOCAB_ITEMS = 16;
const MAX_ASSISTANT_CAMERA_COORD = 1e5;
const MIN_ASSISTANT_CAMERA_DISTANCE = 30;
const MAX_ASSISTANT_CAMERA_DISTANCE = 900;

const ATLAS_COMMAND_SCHEMA_SUMMARY = [
  'Emit JSON {"commands":[...],"explanation":"..."} using ONLY these 10 command shapes:',
  '- {"type":"camera.set","camera":"<presetId>"} (or {"position":[x,y,z],"target":[x,y,z]})',
  '- {"type":"visibility.set","entity":"<entityId>","visible":true|false}',
  '- {"type":"hemispheres.set-global","L":true|false,"R":true|false}',
  '- {"type":"hemispheres.set-entity","entity":"<bilateralEntityId>","L":true|false,"R":true|false}',
  '- {"type":"fibre-filter.set","preset":"<presetId>|null","mode":"all|touches-any|connects-within|connects-between","setA":[...],"setB":[...]}',
  '- {"type":"cutaway.set","position":0..100}',
  '- {"type":"material.set","tissueOpacity":0..1}',
  '- {"type":"playback.set","playing":true|false,"speed":15..160,"settled":true|false}',
  '- {"type":"selection.set","selected":"<entityId>|null","emphasized":["<entityId>"],"strength":0..1}',
  '- {"type":"turntable.set","speedDegPerSec":-20..20}',
].join('\n');

const DOMAIN_ALIASES = Object.freeze({
  'layer.cortex': ['brain', 'cortex', 'cortical shell', 'cortical surface', 'pial surface'],
  'layer.labels': ['labels', 'annotations', 'text labels'],
  'layer.swm': ['swm', 'short-range contours', 'short-range tractography contours', 'short range'],
  'pathway.anterior': ['eyes', 'retina', 'optic nerve', 'optic chiasm', 'chiasm', 'optic tract', 'anterior pathway'],
  'pathway.optic-radiation': ['optic radiation', 'meyer loop', "meyer's loop", 'or', 'geniculocalcarine'],
  'region.lgn': ['lateral geniculate nucleus', 'thalamus', 'cgl'],
  'region.v1': ['primary visual cortex', 'striate cortex', 'calcarine', 'hoc1'],
  'region.v2': ['secondary visual cortex', 'extrastriate', 'hoc2'],
  'region.mt': ['v5', 'motion area', 'middle temporal', 'hoc5'],
  'tract.ilf': ['inferior longitudinal fasciculus', 'ventral tract'],
  'tract.ifof': ['inferior fronto-occipital fasciculus', 'fronto-occipital'],
  'tract.vof': ['vertical occipital fasciculus'],
  'tract.af': ['arcuate fasciculus'],
  'tract.mdlf': ['middle longitudinal fasciculus'],
  'tract.slf1': ['superior longitudinal fasciculus 1', 'slf i'],
  'tract.slf2': ['superior longitudinal fasciculus 2', 'slf ii'],
  'tract.slf3': ['superior longitudinal fasciculus 3', 'slf iii'],
});

const CAMERA_ALIASES = Object.freeze({
  home: ['default', 'reset view', 'overview'],
  anterior: ['front', 'frontal', 'face', 'eyes'],
  posterior: ['back', 'occipital', 'rear'],
  lateral: ['side', 'profile'],
  dorsal: ['top', 'superior', 'above'],
  top: ['dorsal', 'superior', 'above'],
});

function summarizeFidelityCaveat(fidelityRecord) {
  if (!fidelityRecord || typeof fidelityRecord !== 'object') return undefined;
  const id = fidelityRecord.id;
  if (id === 'fidelity.anterior-pathway') {
    return 'schematic geometry; illustrative directed travel (eye->chiasm->LGN)';
  }
  if (id === 'fidelity.optic-radiation') {
    return 'data-derived left hemisphere, right side mirrored at runtime; illustrative directed LGN->V1 model';
  }
  if (id === 'fidelity.association-tracts') {
    return 'data-derived bilateral streamlines; modeled 50/50 stochastic direction (not measured polarity)';
  }
  if (id === 'fidelity.superficial-white-matter') {
    return 'short-range tractography contours; undirected zero-mean vibration with no net travel (not certified U-fibres)';
  }
  const geomStatuses = Array.isArray(fidelityRecord.geometry?.statuses)
    ? fidelityRecord.geometry.statuses.join('/')
    : '';
  const actStatuses = Array.isArray(fidelityRecord.activity?.statuses)
    ? fidelityRecord.activity.statuses.join('/')
    : '';
  const dir = fidelityRecord.activity?.direction;
  const parts = [];
  if (geomStatuses) parts.push(`${geomStatuses} geometry`);
  if (actStatuses && actStatuses !== 'none') {
    parts.push(`${actStatuses} activity${dir && dir !== 'none' ? ` (${dir})` : ''}`);
  }
  return parts.length > 0 ? parts.join('; ') : undefined;
}

function tokenizeQuery(text) {
  if (typeof text !== 'string') return [];
  const lower = text.toLowerCase().trim();
  if (!lower) return [];
  const rawTokens = lower.split(/[^a-z0-9.-]+/).filter(Boolean);
  const tokens = new Set();
  for (const tok of rawTokens) {
    tokens.add(tok);
    if (tok.includes('.') || tok.includes('-')) {
      for (const part of tok.split(/[.-]+/)) {
        if (part.length >= 2) tokens.add(part);
      }
    }
  }
  return [...tokens];
}

function scoreEntry(entry, queryLower, tokens) {
  if (!queryLower) return 0;
  const idLower = entry.id.toLowerCase();
  const labelLower = (entry.label ?? '').toLowerCase();
  const aliasesLower = (entry.aliases ?? []).map((a) => a.toLowerCase());
  const suffix = idLower.includes('.') ? idLower.slice(idLower.indexOf('.') + 1) : idLower;

  let score = 0;
  if (queryLower.includes(idLower)) score += 100;
  if (suffix.length >= 2 && tokens.includes(suffix)) score += 60;
  for (const alias of aliasesLower) {
    if (alias.length >= 2 && queryLower.includes(alias)) score += 45;
  }
  for (const tok of tokens) {
    if (tok.length < 2) continue;
    if (idLower === tok || suffix === tok) score += 40;
    else if (idLower.includes(tok)) score += 18;
    if (labelLower.includes(tok)) score += 16;
    if (aliasesLower.some((a) => a === tok)) score += 28;
    else if (aliasesLower.some((a) => a.includes(tok))) score += 12;
  }
  return score;
}

/**
 * Resolves a bounded list of relevant valid Atlas vocabulary entries (entities,
 * camera presets, and fibre-filter presets/selectors) for a user query.
 *
 * @param {string} userQuery
 * @param {{ snapshot?: object, catalog?: object }} [context]
 * @returns {Array<{ id: string, label: string, aliases?: string[], caveat?: string }>}
 */
export function resolveAtlasVocabulary(userQuery, { snapshot, catalog } = {}) {
  if (!catalog || typeof catalog !== 'object') return [];

  const queryLower = typeof userQuery === 'string' ? userQuery.toLowerCase().trim() : '';
  const tokens = tokenizeQuery(queryLower);
  const visibleSet = new Set(
    Array.isArray(snapshot?.visibility?.entities) ? snapshot.visibility.entities : [],
  );

  const candidates = [];

  // 1. Entities (layers, pathways, regions, tracts)
  const entitiesById = catalog.entitiesById ?? {};
  const fidelityById = catalog.fidelityById ?? {};
  const inspectablesById = catalog.inspectablesById ?? {};
  const entityIds = Array.isArray(catalog.entityIds)
    ? catalog.entityIds
    : Object.keys(entitiesById).sort();

  for (const id of entityIds) {
    const entity = ownGet(entitiesById, id);
    if (!entity) continue;
    const aliases = new Set();
    if (entity.atlasId) aliases.add(entity.atlasId);
    if (entity.renderer?.id && entity.renderer.id !== id) aliases.add(entity.renderer.id);
    const suffix = id.includes('.') ? id.slice(id.indexOf('.') + 1) : '';
    if (suffix) aliases.add(suffix);
    const inspectable = ownGet(inspectablesById, id);
    if (inspectable?.shortLabel && inspectable.shortLabel !== entity.label) {
      aliases.add(inspectable.shortLabel);
    }
    if (inspectable?.label && inspectable.label !== entity.label) {
      aliases.add(inspectable.label);
    }
    for (const extra of ownGet(DOMAIN_ALIASES, id) ?? []) {
      aliases.add(extra);
    }
    const fidelityRecord = ownGet(fidelityById, entity.fidelity);
    const caveat = summarizeFidelityCaveat(fidelityRecord);
    const entry = {
      id,
      label: `${entity.label} (${entity.type}, hemispheres: ${entity.hemisphereMode})`,
      ...(aliases.size > 0 ? { aliases: [...aliases] } : {}),
      ...(caveat ? { caveat } : {}),
    };
    const matchScore = scoreEntry(entry, queryLower, tokens);
    const priority =
      entity.type === 'layer' || entity.type === 'pathway' || entity.type === 'tract'
        ? 3
        : visibleSet.has(id)
          ? 2
          : 1;
    candidates.push({ entry, score: matchScore, priority, visible: visibleSet.has(id) });
  }

  // 2. Camera presets
  const cameraPresets = catalog.cameraPresets ?? {};
  for (const presetId of Object.keys(cameraPresets).sort()) {
    const aliases = ['camera', 'view', ...(ownGet(CAMERA_ALIASES, presetId) ?? [])];
    const entry = {
      id: presetId,
      label: `Camera preset: ${presetId}`,
      aliases,
    };
    const matchScore = scoreEntry(entry, queryLower, tokens);
    candidates.push({ entry, score: matchScore, priority: 4, visible: false });
  }

  // 3. Fibre-filter presets
  const presetsById = catalog.fibreFilterPresetsById ?? {};
  const presetIds = Array.isArray(catalog.fibreFilterPresetIds)
    ? catalog.fibreFilterPresetIds
    : Object.keys(presetsById).sort();
  for (const presetId of presetIds) {
    const preset = ownGet(presetsById, presetId);
    if (!preset) continue;
    const entry = {
      id: presetId,
      label: `Fibre filter preset: ${preset.label} (${preset.query?.mode ?? 'query'})`,
      aliases: ['fibre filter', 'fiber filter', 'filter', 'preset', preset.label],
    };
    const matchScore = scoreEntry(entry, queryLower, tokens);
    candidates.push({ entry, score: matchScore, priority: 3, visible: false });
  }

  // 4. Special fibre-filter selectors (non-region endpoint selectors)
  const selectorsById = catalog.fibreFilterSelectorsById ?? {};
  const selectorIds = Array.isArray(catalog.fibreFilterSelectorIds)
    ? catalog.fibreFilterSelectorIds
    : Object.keys(selectorsById).sort();
  for (const selectorId of selectorIds) {
    if (ownGet(entitiesById, selectorId)) continue; // Already listed as a region entity
    const selector = ownGet(selectorsById, selectorId);
    if (!selector) continue;
    const entry = {
      id: selectorId,
      label: `Fibre filter selector: ${selector.label}`,
      aliases: ['fibre filter', 'fiber filter', 'endpoint', 'selector'],
    };
    const matchScore = scoreEntry(entry, queryLower, tokens);
    candidates.push({ entry, score: matchScore, priority: 2, visible: false });
  }

  const matched = candidates
    .filter((c) => c.score > 0)
    .sort((a, b) => b.score - a.score || b.priority - a.priority || a.entry.id.localeCompare(b.entry.id));

  const selected = [];
  const seen = new Set();

  for (const item of matched) {
    if (selected.length >= MAX_VOCAB_ITEMS) break;
    if (seen.has(item.entry.id)) continue;
    seen.add(item.entry.id);
    selected.push(item.entry);
  }

  // Supplement with core visible / common entries if query is broad or has few direct matches
  if (selected.length < MAX_VOCAB_ITEMS) {
    const defaults = candidates
      .filter((c) => !seen.has(c.entry.id))
      .sort(
        (a, b) =>
          b.priority - a.priority ||
          Number(b.visible) - Number(a.visible) ||
          a.entry.id.localeCompare(b.entry.id),
      );
    const targetCount = Math.min(MAX_VOCAB_ITEMS, Math.max(selected.length + 12, 20));
    for (const item of defaults) {
      if (selected.length >= targetCount) break;
      if (seen.has(item.entry.id)) continue;
      seen.add(item.entry.id);
      selected.push(item.entry);
    }
  }

  return selected;
}

/**
 * Validates a proposed batch of Atlas assistant commands without mutating `snapshot`.
 *
 * Returns an empty array when valid, or an array of structured `Diagnostic` items
 * on any allowlist violation, schema error, count limit breach, or dry-run semantic error.
 *
 * @param {unknown} commands
 * @param {{ snapshot: object, catalog: object, maxCommands?: number }} context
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
      diagnostics.push({
        code: 'ASSISTANT_COMMAND_UNKNOWN',
        severity: 'error',
        path: `${basePath}/type`,
        target: type,
        message: `Unknown or unsupported Atlas assistant command "${type}".`,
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
 * Creates a fail-closed Atlas assistant wrapping `CommandAgent` with an
 * in-memory-only bounded Undo stack.
 *
 * @param {{
 *   getSnapshot: () => object,
 *   getCatalog: () => object,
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
    description:
      'Translates natural-language viewer requests into canonical, validated 3D Brain Atlas commands.',
    commandSchema: ASSISTANT_COMMAND_SCHEMA,
    schemaPromptSummary: ATLAS_COMMAND_SCHEMA_SUMMARY,
    systemInstructions: [
      `Allowlisted types only: ${ALLOWED_ASSISTANT_COMMANDS.join(', ')}.`,
      'Never emit scene.replace, visual.set, controls.set, or annotations.set.',
      'Use only exact vocabulary IDs. Explore mode forbids non-zero turntable.set; global Atlas forbids selection.subparts.',
      'Keep explanations concise and honest; never claim measured firing rates or unlabelled directionality.',
    ].join('\n'),
    resolveVocabulary: (userQuery, state) => resolveAtlasVocabulary(userQuery, state),
    validate: (commands, state) => validateAtlasAssistantCommands(commands, state),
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
    maxRepairTurns,
  });

  async function plan(llm, request, options = {}) {
    const startCtx = snapshotContext();
    const snapshot = getSnapshot();
    const catalog = getCatalog();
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
            isGlobalAtlas: typeof isGlobalAtlas === 'function' ? Boolean(isGlobalAtlas()) : undefined,
            startCtx,
          },
          {
            autoApply: options?.autoApply ?? true,
            signal: planController.signal,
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
