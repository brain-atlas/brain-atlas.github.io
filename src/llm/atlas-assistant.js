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
import {
  normalizeCanonicalSnapshot,
  serializeSceneSnapshot,
} from '../lesson/scene-state.js';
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
const MAX_UNKNOWN_TYPE_ECHO_CHARS = 40;

const ATLAS_COMMAND_SCHEMA_SUMMARY = [
  'Return JSON: {"commands":[...],"isolate":bool,"explanation":"brief honest text"}.',
  'Rules:',
  '- To hide/remove an entity: emit visibility.set with visible:false and isolate=false.',
  '- For "show/focus/visualize" a structure or brain function: emit visibility.set (visible:true) for the relevant vocab IDs (up to 6) and set isolate=true so unrelated structures are hidden.',
  '- If the user asks for left or right side only: emit one hemispheres.set-entity or hemispheres.set-global with only the requested side true and the other false.',
  '- For single edits (hide X, cutaway, opacity, hemisphere, camera-only, playback): emit ONLY that requested command with isolate=false; never add unrequested visibility, hemisphere, or selection commands.',
  '- Mention any Note/vocab caveat briefly in explanation.',
  'Allowed command shapes ONLY (exact vocab IDs):',
  '- {"type":"camera.set","camera":"home|anterior|posterior|lateral|dorsal|top"}',
  '- {"type":"visibility.set","entity":"<id>","visible":true|false}',
  '- {"type":"hemispheres.set-global","L":bool,"R":bool}',
  '- {"type":"hemispheres.set-entity","entity":"<id>","L":bool,"R":bool}',
  '- {"type":"fibre-filter.set","preset":"<id>"|null,"mode":"all|touches-any|connects-within|connects-between","setA":["<id>"],"setB":["<id>"]}',
  '- {"type":"cutaway.set","position":0..100} (integer 0-100, e.g. 50 for 50%)',
  '- {"type":"material.set","tissueOpacity":0..1} (0=fully transparent, 0.04=very translucent, 1=opaque)',
  '- {"type":"playback.set","playing":bool,"speed":15..160,"settled":bool}',
  '- {"type":"selection.set","selected":"<id>"|null,"emphasized":["<id>"],"strength":0..1}',
  '- {"type":"turntable.set","speedDegPerSec":-20..20}',
].join('\n');

const STOPWORDS = new Set([
  'a', 'an', 'and', 'are', 'area', 'areas', 'as', 'at', 'be', 'brain', 'by',
  'can', 'could', 'do', 'does', 'encode', 'encodes', 'encoding', 'for', 'from',
  'function', 'functions', 'get', 'give', 'how', 'i', 'in', 'into', 'is', 'it',
  'make', 'me', 'my', 'of', 'on', 'only', 'or', 'our', 'part', 'parts', 'please',
  'process', 'processes', 'processing', 'region', 'regions', 'see', 'set', 'show',
  'some', 'structure', 'structures', 'system', 'tell', 'that', 'the', 'their',
  'them', 'there', 'these', 'they', 'this', 'to', 'turn', 'up', 'us', 'use',
  'view', 'visualize', 'want', 'what', 'where', 'which', 'who', 'why', 'with',
  'work', 'works', 'would', 'you', 'your',
]);

const DOMAIN_ALIASES = Object.freeze({
  'layer.cortex': ['cortex', 'cortical shell', 'cortical surface', 'pial surface', 'skull'],
  'layer.labels': ['labels', 'annotations', 'text labels'],
  'layer.swm': ['swm', 'short-range contours', 'short-range tractography contours', 'short range'],
  'pathway.anterior': ['eyes', 'retina', 'optic nerve', 'optic chiasm', 'chiasm', 'optic tract', 'anterior pathway'],
  'pathway.optic-radiation': ['optic radiation', 'meyer loop', "meyer's loop", 'geniculocalcarine'],
  'region.lgn': ['lateral geniculate nucleus', 'thalamus', 'cgl'],
  'region.v1': ['primary visual cortex', 'striate cortex', 'calcarine', 'hoc1'],
  'region.v2': ['secondary visual cortex', 'extrastriate', 'hoc2'],
  'region.mt': ['v5', 'motion area', 'middle temporal', 'hoc5'],
  'region.fg4': ['FFA-2 / mFus-faces', 'fusiform face area', 'FFA', 'fusiform gyrus'],
  'region.fg2': ['FFA-1 / pFus-faces', 'fusiform face area', 'FFA', 'fusiform gyrus'],
  'region.loa': ['OFA neighborhood', 'occipital face area', 'lateral occipital cortex'],
  'region.sts2': ['pSTS-faces', 'posterior superior temporal sulcus', 'superior temporal sulcus'],
  'region.julich-013': ['TPJ', 'temporoparietal junction'],
  'region.julich-066': ['laterobasal amygdala', 'amygdala'],
  'region.ofc': ['orbitofrontal cortex', 'Area Fo4'],
  'region.broca': ["Broca's area (44)", 'inferior frontal gyrus', 'Area 44'],
  'region.julich-001': ["Broca's area (45)", 'inferior frontal gyrus', 'Area 45'],
  'region.julich-011': ['A1 (primary auditory)', 'Heschl gyrus', 'Area TE 1.0'],
  'region.julich-015': ['auditory association', 'Wernicke-adjacent STG', 'Area TE 3'],
  'region.julich-048': ['M1 (posterior)', 'primary motor cortex', 'Area 4p'],
  'region.julich-049': ['M1 (anterior)', 'primary motor cortex', 'Area 4a'],
  'region.julich-051': ['S1 (Area 3a)', 'primary somatosensory cortex', 'Area 3a'],
  'region.julich-052': ['S1 (Area 3b)', 'primary somatosensory cortex', 'Area 3b'],
  'region.julich-109': ['SMA', 'supplementary motor area', 'Area 6mp'],
  'region.julich-138': ['NAc (medial)', 'nucleus accumbens'],
  'region.julich-141': ['NAc (lateral)', 'nucleus accumbens'],
  'region.julich-144': ['MGN', 'medial geniculate body', 'auditory thalamus'],
  'region.julich-145': ['STN', 'subthalamic nucleus'],
  'region.julich-151': ['BNST', 'bed nucleus of the stria terminalis'],
  'tract.ilf': ['inferior longitudinal fasciculus', 'ventral tract'],
  'tract.ifof': ['inferior fronto-occipital fasciculus', 'fronto-occipital'],
  'tract.vof': ['vertical occipital fasciculus'],
  'tract.af': ['arcuate fasciculus'],
  'tract.mdlf': ['middle longitudinal fasciculus'],
  'tract.slf1': ['superior longitudinal fasciculus 1', 'slf i'],
  'tract.slf2': ['superior longitudinal fasciculus 2', 'slf ii'],
  'tract.slf3': ['superior longitudinal fasciculus 3', 'slf iii'],
});

const FACE_ATLAS_CAVEAT =
  'Jülich-Brain v3.0.3 maps population cytoarchitectonic areas rather than individual fMRI face localizers (FG4 ≈ mFus-faces/FFA-2, FG2 ≈ pFus-faces/FFA-1, LOC-a ≈ OFA neighborhood, STS2 ≈ pSTS-faces)';

const FUNCTIONAL_CONCEPTS = Object.freeze([
  {
    keywords: [
      'face', 'faces', 'facial', 'face recognition', 'face perception', 'face processing',
      'prosopagnosia', 'capgras', 'expression', 'expressions', 'gaze',
    ],
    excludeIf: ['fusiform face', 'occipital face'],
    entities: [
      'region.fg4',
      'region.fg2',
      'region.loa',
      'region.sts2',
      'region.julich-066',
      'region.ofc',
      'region.julich-013',
      'tract.ilf',
      'tract.ifof',
    ],
    caveat: FACE_ATLAS_CAVEAT,
  },
  {
    keywords: [
      'ffa', 'ffa-1', 'ffa-2', 'fusiform face', 'fusiform face area',
      'mfus-faces', 'pfus-faces', 'ofa', 'occipital face', 'occipital face area',
      'psts', 'psts-faces',
    ],
    entities: [],
    caveat: FACE_ATLAS_CAVEAT,
  },
  {
    keywords: ['memory', 'memories', 'episodic', 'hippocampal', 'hippocampus', 'medial temporal', 'consolidation', 'recall', 'spatial', 'navigation', 'amnesia', 'mtl', 'entorhinal', 'subiculum', 'dentate'],
    entities: [
      'region.julich-027',
      'region.julich-025',
      'region.julich-026',
      'region.julich-067',
      'region.julich-023',
      'region.julich-024',
      'region.julich-134',
      'region.julich-135',
      'region.julich-066',
      'tract.ilf',
    ],
    caveat: 'population-template medial temporal/hippocampal regions (Jülich-Brain v3.0.3); does not model live memory-encoding activity or unmodeled subcortical tracts such as the fornix',
  },
  {
    keywords: ['emotion', 'emotional', 'limbic', 'fear', 'threat', 'amygdala', 'anxiety', 'salience', 'disgust', 'affect', 'mood'],
    entities: [
      'region.julich-066',
      'region.julich-065',
      'region.julich-101',
      'region.julich-062',
      'region.julich-018',
      'region.julich-019',
      'region.julich-020',
      'region.ofc',
      'region.julich-151',
      'region.julich-138',
    ],
    caveat: 'population-template limbic/affective regions (Jülich-Brain v3.0.3); static shells with no activity model',
  },
  {
    keywords: ['reward', 'motivation', 'striatum', 'accumbens', 'basal ganglia', 'dopamine', 'putamen', 'caudate'],
    entities: [
      'region.julich-138',
      'region.julich-141',
      'region.julich-139',
      'region.julich-140',
      'region.ofc',
      'region.julich-003',
    ],
    caveat: 'population-template ventral striatal/orbitofrontal regions; no dopamine or reward activity modeled',
  },
  {
    keywords: ['language', 'speech', 'reading', 'broca', 'wernicke', 'naming', 'semantic', 'words', 'aphasia'],
    entities: [
      'region.broca',
      'region.julich-001',
      'tract.af',
      'tract.slf3',
      'tract.ifof',
      'tract.ilf',
      'region.julich-012',
      'region.julich-015',
      'region.julich-013',
      'region.fg2',
      'region.fg4',
    ],
  },
  {
    keywords: ['auditory', 'hearing', 'sound', 'music', 'acoustic', 'heschl'],
    entities: [
      'region.julich-011',
      'region.julich-014',
      'region.julich-016',
      'region.julich-012',
      'region.julich-015',
      'region.julich-144',
      'tract.mdlf',
      'tract.af',
    ],
  },
  {
    keywords: ['vision', 'visual', 'sight', 'eye', 'eyes', 'retina', 'optic pathway', 'visual pathway', 'visual system', 'motion', 'color', 'ventral stream', 'dorsal stream'],
    entities: [
      'pathway.anterior',
      'pathway.optic-radiation',
      'region.lgn',
      'region.v1',
      'region.v2',
      'region.v3d',
      'region.v3v',
      'region.v4v',
      'region.mt',
      'region.fg2',
      'region.fg4',
      'tract.ilf',
      'tract.ifof',
      'tract.vof',
    ],
  },
  {
    keywords: ['motor', 'movement', 'premotor', 'sma', 'cerebellum', 'cerebellar', 'coordination'],
    entities: [
      'region.julich-048',
      'region.julich-049',
      'region.pcg6',
      'region.presma',
      'region.julich-109',
      'region.julich-080',
      'region.julich-081',
      'region.julich-072',
    ],
  },
  {
    keywords: ['somatosensory', 'touch', 'tactile', 'body', 'pain', 'insula', 'interoception'],
    entities: [
      'region.julich-050',
      'region.julich-051',
      'region.julich-052',
      'region.julich-091',
      'region.julich-029',
      'region.julich-030',
      'region.julich-062',
      'region.julich-041',
    ],
  },
  {
    keywords: ['executive', 'working memory', 'attention', 'decision', 'planning', 'prefrontal', 'cognitive'],
    entities: [
      'region.dlpfc',
      'region.fp1',
      'region.julich-070',
      'region.ofc',
      'region.sfg8',
      'region.hip1',
      'region.hip2',
      'region.spl7a',
      'tract.slf1',
      'tract.slf2',
      'tract.ifof',
    ],
  },
  {
    keywords: ['cholinergic', 'arousal', 'basal forebrain', 'acetylcholine'],
    entities: ['region.julich-092', 'region.julich-097'],
  },
]);

const CAMERA_ALIASES = Object.freeze({
  home: ['default', 'reset view', 'overview'],
  anterior: ['front', 'frontal'],
  posterior: ['back', 'occipital', 'rear'],
  lateral: ['side', 'profile'],
  dorsal: ['top', 'superior', 'above'],
  top: ['dorsal', 'superior', 'above'],
});

const READ_ONLY_QUESTION_START_RE =
  /^(?:what|why|where|is|are|does|do|can|explain|describe|summarize|tell me about|how does|how do|how is)\b/i;

const VIEW_MUTATION_CUE_RE =
  /\b(?:show|hide|isolate|focus|highlight|visualize|display|zoom|rotate|pan|cutaway|cut away|slice|opacity|tissue|camera|view from|look from|look at|turn on|turn off|enable|disable|remove|add|pause|play|resume|speed|reset|hemisphere|left only|right only|filter|set)\b/i;

/**
 * Classifies a unified Assistant prompt as a view command or a read-only explanation.
 *
 * @param {string} prompt
 * @param {{ canEditView?: boolean }} [options]
 * @returns {'view' | 'explain'}
 */
export function classifyAssistantIntent(prompt, { canEditView = true } = {}) {
  if (!canEditView) return 'explain';
  const trimmed = typeof prompt === 'string' ? prompt.trim() : '';
  if (!trimmed) return 'explain';
  if (READ_ONLY_QUESTION_START_RE.test(trimmed) && !VIEW_MUTATION_CUE_RE.test(trimmed)) {
    return 'explain';
  }
  return 'view';
}

function summarizeFidelityCaveat(fidelityRecord, entityType) {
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
  if (entityType === 'region' && id === 'fidelity.julich-regions') {
    return undefined;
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

function splitWords(text) {
  if (typeof text !== 'string') return [];
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

function tokenizeQuery(text) {
  if (typeof text !== 'string') return [];
  const lower = text.toLowerCase().trim();
  if (!lower) return [];
  const rawTokens = lower.split(/[^a-z0-9.-]+/).filter(Boolean);
  const tokens = new Set();
  for (const tok of rawTokens) {
    if (tok.length >= 2 && !STOPWORDS.has(tok)) {
      tokens.add(tok);
    }
    if (tok.includes('.') || tok.includes('-')) {
      for (const part of tok.split(/[.-]+/)) {
        if (part.length >= 2 && !STOPWORDS.has(part)) {
          tokens.add(part);
        }
      }
    }
  }
  return [...tokens];
}

function containsWholePhrase(haystack, phrase) {
  if (!haystack || !phrase) return false;
  const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`).test(haystack);
}

function scoreEntry(entry, queryLower, tokens, { isCamera = false } = {}) {
  if (!queryLower) return 0;
  const idLower = entry.id.toLowerCase();
  const suffix = idLower.includes('.') ? idLower.slice(idLower.indexOf('.') + 1) : idLower;
  const labelWords = new Set(splitWords(entry.label));
  const idWords = new Set(splitWords(idLower));
  const aliasPhrases = (entry.aliases ?? []).map((a) => a.toLowerCase().trim()).filter(Boolean);
  const aliasWords = new Set();
  for (const phrase of aliasPhrases) {
    for (const w of splitWords(phrase)) {
      if (w.length >= 2) aliasWords.add(w);
    }
  }

  let score = 0;
  if (idLower.length >= 2 && containsWholePhrase(queryLower, idLower)) {
    score += 100;
  }
  if (!isCamera && suffix.length >= 2 && !STOPWORDS.has(suffix) && tokens.includes(suffix)) {
    score += 60;
  }
  for (const phrase of aliasPhrases) {
    if (phrase.length < 2) continue;
    if (STOPWORDS.has(phrase)) continue;
    if (containsWholePhrase(queryLower, phrase)) {
      score += phrase.includes(' ') || phrase.includes('-') ? 55 : 35;
    }
  }
  for (const tok of tokens) {
    if (tok.length < 2) continue;
    const singular = tok.length >= 4 && tok.endsWith('s') ? tok.slice(0, -1) : null;
    const matchesWord = (set) => {
      if (set.has(tok) || (singular && set.has(singular))) return 'exact';
      if (tok.length >= 4) {
        for (const word of set) {
          if (word.startsWith(tok)) return 'prefix';
        }
      }
      return null;
    };
    const idHit = matchesWord(idWords);
    const labelHit = matchesWord(labelWords);
    const aliasHit = matchesWord(aliasWords);
    if (idHit === 'exact') score += 40;
    else if (idHit === 'prefix') score += 20;
    if (labelHit === 'exact') score += 35;
    else if (labelHit === 'prefix') score += 20;
    if (aliasHit === 'exact') score += 30;
    else if (aliasHit === 'prefix') score += 16;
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
export function resolveAtlasVocabulary(
  userQuery,
  { snapshot, catalog, includeDefaultFallback = true } = {},
) {
  if (!catalog || typeof catalog !== 'object') return [];

  const rawQuery = typeof userQuery === 'string' ? userQuery.trim() : '';
  const queryLower = rawQuery.toLowerCase();
  const tokens = tokenizeQuery(queryLower);
  const specificFaceArea =
    containsWholePhrase(queryLower, 'fusiform face') ||
    containsWholePhrase(queryLower, 'occipital face');
  const scoringTokens = specificFaceArea ? tokens.filter((t) => t !== 'face') : tokens;
  const visibleSet = new Set(
    Array.isArray(snapshot?.visibility?.entities) ? snapshot.visibility.entities : [],
  );

  // Match curated functional neuroanatomy concepts (filtered to real catalog IDs).
  const conceptBoostByEntityId = new Map();
  const conceptCaveatByEntityId = new Map();
  for (const concept of FUNCTIONAL_CONCEPTS) {
    const matchedConcept = concept.keywords.some((kw) => containsWholePhrase(queryLower, kw));
    if (!matchedConcept) continue;
    const excluded =
      Array.isArray(concept.excludeIf) &&
      concept.excludeIf.some((kw) => containsWholePhrase(queryLower, kw));
    if (excluded) continue;
    concept.entities.forEach((entityId, idx) => {
      const rankBoost = Math.max(12, 24 - idx);
      const prev = conceptBoostByEntityId.get(entityId) ?? 0;
      if (rankBoost > prev) conceptBoostByEntityId.set(entityId, rankBoost);
      if (concept.caveat && !conceptCaveatByEntityId.has(entityId)) {
        conceptCaveatByEntityId.set(entityId, concept.caveat);
      }
    });
  }

  // Standalone uppercase "OR" explicitly refers to optic radiation.
  const uppercaseOrMatch = /\bOR\b/.test(rawQuery);
  const explicitBrainToggle =
    /\b(?:hide|show|transparent|opaque|fade|cutaway|cut away)\s+(?:the\s+)?brain\b/i.test(rawQuery);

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
    for (const extra of ownGet(DOMAIN_ALIASES, id) ?? []) {
      aliases.add(extra);
    }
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
    const fidelityRecord = ownGet(fidelityById, entity.fidelity);
    const caveat = summarizeFidelityCaveat(fidelityRecord, entity.type);
    const labelLower = String(entity.label ?? '').toLowerCase();
    const compactAliases = [];
    const seenAliases = new Set();
    for (const a of aliases) {
      const aLower = a.toLowerCase().trim();
      if (!aLower || aLower === suffix.toLowerCase() || aLower === labelLower) continue;
      if (labelLower.includes(aLower.replaceAll('-', ' '))) continue;
      if (seenAliases.has(aLower)) continue;
      seenAliases.add(aLower);
      compactAliases.push(a);
    }
    const scoreEntryObj = {
      id,
      label: `${entity.label}`,
      ...(aliases.size > 0 ? { aliases: [...aliases] } : {}),
    };
    const entry = {
      id,
      label: `${entity.label}`,
      ...(compactAliases.length > 0 ? { aliases: compactAliases } : {}),
      ...(caveat ? { caveat } : {}),
    };
    let matchScore = scoreEntry(scoreEntryObj, queryLower, scoringTokens);
    matchScore += conceptBoostByEntityId.get(id) ?? 0;
    if (id === 'pathway.optic-radiation' && uppercaseOrMatch) {
      matchScore += 60;
    }
    if (id === 'layer.cortex' && explicitBrainToggle) {
      matchScore += 45;
    }
    const priority =
      entity.type === 'layer' || entity.type === 'pathway' || entity.type === 'tract'
        ? 3
        : visibleSet.has(id)
          ? 2
          : 1;
    candidates.push({ entry, score: matchScore, priority, visible: visibleSet.has(id) });
  }

  // 2. Camera presets (include ONLY when explicitly matched by the query)
  const cameraPresets = catalog.cameraPresets ?? {};
  for (const presetId of Object.keys(cameraPresets).sort()) {
    const aliases = ownGet(CAMERA_ALIASES, presetId) ?? [];
    const entry = {
      id: presetId,
      label: `Camera preset: ${presetId}`,
      aliases: [...aliases],
    };
    const matchScore = scoreEntry(entry, queryLower, tokens, { isCamera: true });
    if (matchScore > 0) {
      candidates.push({ entry, score: matchScore, priority: 4, visible: false, isCamera: true });
    }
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
    if (ownGet(entitiesById, selectorId)) continue;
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

  // Supplement only with a small core set when the query matched nothing directly (never dilute exact matches or dump camera presets).
  if (selected.length === 0 && includeDefaultFallback) {
    const defaults = candidates
      .filter((c) => !seen.has(c.entry.id) && !c.isCamera)
      .sort(
        (a, b) =>
          b.priority - a.priority ||
          Number(b.visible) - Number(a.visible) ||
          a.entry.id.localeCompare(b.entry.id),
      );
    for (const item of defaults) {
      if (selected.length >= 4) break;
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

export function resolveConceptCaveats(userQuery) {
  const queryLower = typeof userQuery === 'string' ? userQuery.toLowerCase().trim() : '';
  if (!queryLower) return [];
  const seen = new Set();
  const caveats = [];
  for (const concept of FUNCTIONAL_CONCEPTS) {
    if (!concept.caveat || seen.has(concept.caveat)) continue;
    if (concept.keywords.some((kw) => containsWholePhrase(queryLower, kw))) {
      seen.add(concept.caveat);
      caveats.push(concept.caveat);
    }
  }
  return caveats;
}

const FOCUS_SHOW_VERB_RE = /\b(?:show|focus|isolate|visualize|highlight|display)\b/i;
const ADDITIVE_SHOW_RE = /\b(?:also|add|include|along with|together with|plus|keep)\b/i;
const INCREMENTAL_EDIT_RE =
  /\b(?:hide|remove|turn off|disable|cutaway|cut away|slice|opacity|transparent|opaque|pause|play|resume|speed|reset)\b/i;
const EXPLICIT_ISOLATE_RE = /\b(?:isolate|focus|only|just)\b/i;
const CAMERA_OR_GLOBAL_HEMI_ONLY_RE =
  /^(?:show|view|display)\s+(?:me\s+)?(?:from\s+)?(?:the\s+)?(?:(?:top|dorsal|side|lateral|front|anterior|back|posterior|home)(?:\s+(?:view|angle|side))?|(?:only\s+)?(?:the\s+)?(?:left|right)\s+hemisphere(?:\s+only)?)\s*[.?!]*$/i;

function isFocusShowRequest(userRequest) {
  const trimmed = typeof userRequest === 'string' ? userRequest.trim() : '';
  if (!trimmed || !FOCUS_SHOW_VERB_RE.test(trimmed)) return false;
  if (CAMERA_OR_GLOBAL_HEMI_ONLY_RE.test(trimmed)) return false;
  if (INCREMENTAL_EDIT_RE.test(trimmed) && !EXPLICIT_ISOLATE_RE.test(trimmed)) return false;
  return true;
}

function buildCompactStateSummary(state, userRequest = '') {
  const snapshot = state?.snapshot;
  if (!snapshot || typeof snapshot !== 'object') return '';
  const visibleCount = Array.isArray(snapshot.visibility?.entities)
    ? snapshot.visibility.entities.length
    : 0;
  const cutawayPos =
    typeof snapshot.cutaway?.position === 'number' ? snapshot.cutaway.position : 0;
  const tissue =
    typeof snapshot.material?.tissueOpacity === 'number'
      ? Number(snapshot.material.tissueOpacity.toFixed(2))
      : 0.16;
  const gL = snapshot.hemispheres?.global?.L !== false ? 'on' : 'off';
  const gR = snapshot.hemispheres?.global?.R !== false ? 'on' : 'off';
  const mode = snapshot.controlPolicy?.mode ?? 'explore';
  const reqText = String(userRequest ?? '');
  let goalLine;
  if (
    /\b(?:hide|remove|turn off|disable)\b/i.test(reqText) &&
    !/\b(?:isolate|focus)\b/i.test(reqText)
  ) {
    goalLine =
      'Goal: emit visibility.set with visible:false for the named vocabulary entity and set isolate=false.';
  } else if (
    /\b(?:transparent|translucent|opacity|opaque|fade)\b/i.test(reqText) &&
    !/\b(?:isolate|focus)\b/i.test(reqText)
  ) {
    goalLine =
      'Goal: emit ONLY material.set with a new tissueOpacity in 0..1 different from Current view (e.g. 0.04 for transparent, 0.5 for opaque) and set isolate=false.';
  } else if (ADDITIVE_SHOW_RE.test(reqText) && !EXPLICIT_ISOLATE_RE.test(reqText)) {
    goalLine =
      'Goal: add the requested vocabulary entity with visibility.set (visible:true) while keeping existing structures, and set isolate=false.';
  } else if (isFocusShowRequest(reqText)) {
    const wantsLeft = /\bleft\b/i.test(reqText);
    const wantsRight = /\bright\b/i.test(reqText);
    if (wantsLeft && !wantsRight) {
      goalLine =
        'Goal: focus the view by emitting visibility.set (visible:true) for the relevant vocabulary ID(s), one hemispheres.set-entity with L:true and R:false, and isolate=true.';
    } else if (wantsRight && !wantsLeft) {
      goalLine =
        'Goal: focus the view by emitting visibility.set (visible:true) for the relevant vocabulary ID(s), one hemispheres.set-entity with L:false and R:true, and isolate=true.';
    } else {
      goalLine =
        'Goal: focus the view by emitting visibility.set (visible:true) for the relevant vocabulary ID(s), optional camera.set / material.set, and isolate=true.';
    }
  } else {
    goalLine =
      'Goal: emit ONLY the requested edit command(s) with a new value different from Current view, and set isolate=false.';
  }
  const lines = [
    `Current view: ${visibleCount} visible, cutaway=${cutawayPos} (0..100), tissueOpacity=${tissue}, L=${gL}, R=${gR}, mode=${mode}.`,
    goalLine,
  ];
  for (const caveat of resolveConceptCaveats(userRequest)) {
    lines.push(`Note: ${caveat}.`);
  }
  return lines.join('\n');
}

/**
 * Builds a compact, regex-free generation JSON Schema tailored to the resolved
 * vocabulary for faster, hallucination-free GBNF decoding.
 *
 * Host validation still checks strictly against `ASSISTANT_COMMAND_SCHEMA` and
 * `applySceneCommands`.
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
    const specialSelectorIds = filterSelectorIds.filter((id) => !ownGet(entitiesById, id));
    const endpointEnum = [...new Set([...resolvedEntityIds, ...specialSelectorIds])];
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

/**
 * Expands a plan with `isolate: true` into canonical allowlisted `visibility.set`
 * commands that hide unrelated visible entities while retaining `layer.cortex`
 * (unless explicitly hidden) and every shown/selected entity.
 *
 * Fails closed without mutating the scene if no non-cortex entity is kept.
 *
 * @param {{ isolate?: boolean, commands: object[] }} parsed
 * @param {{ snapshot: object, catalog: object, isGlobalAtlas?: boolean }} state
 * @returns {{ commands: object[], diagnostics: object[] }}
 */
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
    description: 'Translates requests into Brain Atlas view commands.',
    commandSchema: ASSISTANT_COMMAND_SCHEMA,
    extraWrapperProperties: { isolate: { type: 'boolean' } },
    schemaPromptSummary: ATLAS_COMMAND_SCHEMA_SUMMARY,
    systemInstructions: [
      'No scene.replace/visual.set/controls.set/annotations.set. No non-zero turntable.set in explore mode or subparts in global Atlas.',
      'Be concise and honest; region.* are template shells with no activity.',
    ].join('\n'),
    buildStateSummary: (state, userRequest) => buildCompactStateSummary(state, userRequest),
    buildGenerationSchema: (vocab, state, userRequest) =>
      buildAtlasGenerationSchema(vocab, state, userRequest),
    resolveVocabulary: (userQuery, state) => resolveAtlasVocabulary(userQuery, state),
    validate: (commands, state) => validateAtlasAssistantCommands(commands, state),
    transformPlan: (parsed, state) => expandIsolatedPlanCommands(parsed, state),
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
