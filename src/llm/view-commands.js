/**
 * Deterministic Brain Atlas grounding, allowlisted 10-command validator, and
 * single-pass natural-language view-command resolver.
 *
 * Replaces the legacy double-engine LLM-to-GBNF pipeline: 3D mutations run
 * strictly through deterministic matching + the fail-closed 10-command
 * allowlist + `applySceneCommands` dry-run, reserving the local LLM for
 * grounded prose explanations and draft lesson outlines.
 *
 * Pure JS only: zero DOM, storage, Three.js, network, or runtime imports.
 */

import { ownGet } from '../shared/utils.js';
import { applySceneCommands } from '../lesson/commands.js';
import { normalizeCanonicalSnapshot, serializeSceneSnapshot } from '../lesson/scene-state.js';
import { validateSceneCommand } from '../lesson/schemas.js';
import { validateAtlasSnapshot } from '../ui/atlas-storage.js';

export const ALLOWED_ASSISTANT_COMMANDS = Object.freeze([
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

const ALLOWED_SET = new Set(ALLOWED_ASSISTANT_COMMANDS);
const BANNED_SET = new Set(['scene.replace', 'visual.set', 'controls.set', 'annotations.set']);
const MAX_CAMERA_COORD = 1e5;
const MIN_CAMERA_DIST = 30;
const MAX_CAMERA_DIST = 900;

const FACE_CAVEAT = 'Jülich-Brain v3.0.3 maps population cytoarchitectonic areas rather than individual fMRI face localizers (FG4 ≈ FFA-2, FG2 ≈ FFA-1, LOC-a ≈ OFA, STS2 ≈ pSTS).';
const ANTERIOR_CAVEAT = 'Anterior eye->chiasm->LGN pathway uses schematic geometry with illustrative directed travel.';

const CONCEPT_DEFS = [
  ['concept.eye-anterior', 'Anterior eye-to-LGN pathway', ['eye', 'eyes', 'retina', 'retinal', 'optic nerve', 'optic chiasm', 'chiasm', 'optic tract', 'anterior pathway', 'anterior visual pathway'], ['pathway.anterior'], ANTERIOR_CAVEAT],
  ['concept.optic-radiation', 'Optic radiation', ['optic radiation', 'meyer loop', "meyer's loop", 'geniculocalcarine'], ['pathway.optic-radiation'], 'Right optic radiation is mirrored from left data (legacy exception).'],
  ['concept.dual-streams', 'Dorsal and ventral streams', ['dual stream', 'dual streams', 'both streams', 'dorsal and ventral', 'ventral and dorsal', 'integrated stream'], ['tract.slf1', 'tract.slf2', 'tract.slf3', 'tract.vof', 'tract.af', 'tract.mdlf', 'tract.ilf', 'tract.ifof', 'region.v1', 'region.v2', 'region.mt', 'region.fg2', 'region.fg4'], null],
  ['concept.dorsal-stream', 'Dorsal visual stream', ['dorsal stream', 'dorsal visual', 'dorsal pathway', 'where pathway', 'how pathway'], ['tract.slf1', 'tract.slf2', 'tract.slf3', 'tract.vof', 'tract.af', 'tract.mdlf', 'region.v3d', 'region.v3a', 'region.mt', 'region.v6'], null],
  ['concept.ventral-stream', 'Ventral visual stream', ['ventral stream', 'ventral visual', 'ventral pathway', 'what pathway'], ['tract.ilf', 'tract.ifof', 'region.v2', 'region.v3v', 'region.v4v', 'region.fg2', 'region.fg4'], null],
  ['concept.ffa-1', 'FFA-1 / pFus (FG2)', ['ffa-1', 'ffa1', 'pfus-faces', 'pfus'], ['region.fg2'], FACE_CAVEAT],
  ['concept.ffa-2', 'FFA-2 / mFus (FG4)', ['ffa-2', 'ffa2', 'mfus-faces', 'mfus'], ['region.fg4'], FACE_CAVEAT],
  ['concept.ffa', 'Fusiform face area', ['fusiform face area', 'fusiform face', 'ffa'], ['region.fg4', 'region.fg2'], FACE_CAVEAT],
  ['concept.ofa', 'Occipital face area', ['occipital face area', 'occipital face', 'ofa'], ['region.loa'], FACE_CAVEAT],
  ['concept.psts', 'pSTS face area', ['psts-faces', 'psts'], ['region.sts2'], FACE_CAVEAT],
  ['concept.face-network', 'Face perception network', ['face network', 'face perception', 'face recognition', 'face processing', 'face areas', 'faces', 'face', 'prosopagnosia'], ['region.fg4', 'region.fg2', 'region.loa', 'region.sts2', 'region.julich-066', 'region.ofc', 'tract.ilf', 'tract.ifof'], FACE_CAVEAT],
  ['concept.memory', 'Hippocampal memory network', ['memory', 'memories', 'hippocampus', 'hippocampal', 'episodic', 'medial temporal', 'mtl', 'subiculum', 'entorhinal'], ['region.julich-027', 'region.julich-025', 'region.julich-026', 'region.julich-067', 'region.julich-023', 'region.julich-024', 'region.julich-134', 'region.julich-135', 'region.julich-066', 'tract.ilf'], 'Population-template medial temporal shells; no live memory activity or fornix modeled.'],
  ['concept.cerebellum', 'Deep cerebellar nuclei', ['cerebellum', 'cerebellar', 'dentate nucleus', 'dentate nuclei', 'fastigial', 'interposed'], ['region.julich-072', 'region.julich-080', 'region.julich-081', 'region.julich-090'], 'Includes deep cerebellar nuclei shells only, not cerebellar cortex.'],
  ['concept.emotion', 'Limbic & affective regions', ['emotion', 'emotional', 'limbic', 'amygdala', 'fear', 'salience'], ['region.julich-066', 'region.julich-065', 'region.julich-101', 'region.julich-062', 'region.ofc', 'region.julich-151', 'region.julich-138'], null],
  ['concept.reward', 'Reward & ventral striatum', ['reward', 'striatum', 'accumbens', 'basal ganglia', 'dopamine', 'putamen', 'caudate'], ['region.julich-138', 'region.julich-141', 'region.julich-139', 'region.julich-140', 'region.ofc'], null],
  ['concept.broca', "Broca's area (44 & 45)", ["broca's area", 'broca area', "broca's", 'broca'], ['region.broca', 'region.julich-001'], null],
  ['concept.language', 'Language network', ['language', 'speech', 'wernicke', 'reading', 'aphasia'], ['region.broca', 'region.julich-001', 'tract.af', 'tract.slf3', 'tract.ifof', 'tract.ilf', 'region.julich-012', 'region.julich-015', 'region.julich-013'], null],
  ['concept.auditory', 'Auditory pathway & cortex', ['auditory', 'hearing', 'sound', 'heschl', 'a1'], ['region.julich-011', 'region.julich-014', 'region.julich-016', 'region.julich-012', 'region.julich-015', 'region.julich-144', 'tract.mdlf', 'tract.af'], null],
  ['concept.v3', 'V3 (V3v & V3d)', ['area v3', 'visual area 3', 'v3'], ['region.v3v', 'region.v3d'], null],
  ['concept.v4', 'V4 (ventral V4v)', ['area v4', 'visual area 4', 'v4'], ['region.v4v'], 'Jülich-Brain v3.0.3 includes ventral V4v only.'],
  ['concept.visual-pathway', 'Visual system & pathway', ['visual system', 'visual pathway', 'optic pathway', 'visual cortex', 'vision'], ['pathway.anterior', 'pathway.optic-radiation', 'region.lgn', 'region.v1', 'region.v2', 'region.v3d', 'region.v3v', 'region.v4v', 'region.mt', 'tract.ilf', 'tract.ifof', 'tract.vof'], null],
  ['concept.slf', 'Superior longitudinal fasciculus', ['superior longitudinal fasciculus', 'slf'], ['tract.slf1', 'tract.slf2', 'tract.slf3'], null],
  ['concept.tracts', 'White matter pathways & tracts', ['white matter tracts', 'association tracts', 'all tracts', 'tracts'], ['tract.slf1', 'tract.slf2', 'tract.slf3', 'tract.vof', 'tract.af', 'tract.mdlf', 'tract.ilf', 'tract.ifof', 'pathway.optic-radiation', 'pathway.anterior'], null],
  ['concept.m1', 'Primary motor cortex (M1)', ['primary motor cortex', 'primary motor', 'm1', 'ba4'], ['region.julich-048', 'region.julich-049'], null],
  ['concept.s1', 'Primary somatosensory cortex (S1)', ['primary somatosensory cortex', 'primary somatosensory', 's1'], ['region.julich-050', 'region.julich-051', 'region.julich-052', 'region.julich-091'], null],
  ['concept.motor', 'Motor system', ['motor system', 'motor', 'premotor', 'sma', 'movement'], ['region.julich-048', 'region.julich-049', 'region.pcg6', 'region.presma', 'region.julich-109'], null],
  ['concept.somatosensory', 'Somatosensory system', ['somatosensory', 'tactile', 'insula', 'interoception'], ['region.julich-050', 'region.julich-051', 'region.julich-052', 'region.julich-091', 'region.julich-029', 'region.julich-030'], null],
  ['concept.executive', 'Executive & prefrontal network', ['executive', 'prefrontal', 'working memory', 'attention', 'frontal pole'], ['region.dlpfc', 'region.fp1', 'region.julich-070', 'region.ofc', 'region.sfg8', 'tract.slf1', 'tract.slf2', 'tract.ifof'], null],
];

const EXTRA_ALIASES = {
  'layer.cortex': ['cortical surface', 'cortical shell', 'pial surface', 'brain shell', 'outer cortex', 'whole cortex'],
  'layer.labels': ['labels', 'text labels', 'annotations'],
  'layer.swm': ['swm', 'short-range contours', 'short-range tractography contours', 'short range'],
  'region.lgn': ['lgn', 'lateral geniculate nucleus', 'lateral geniculate', 'thalamus', 'cgl'],
  'region.v1': ['v1', 'primary visual cortex', 'striate cortex', 'calcarine', 'hoc1', 'ba17'],
  'region.v2': ['v2', 'secondary visual cortex', 'extrastriate', 'hoc2', 'ba18'],
  'region.v3v': ['v3v'],
  'region.v3d': ['v3d'],
  'region.v3a': ['v3a'],
  'region.v4v': ['v4v'],
  'region.v6': ['v6'],
  'region.mt': ['mt', 'v5', 'motion area', 'hoc5'],
  'region.fg4': ['fg4', 'mfus', 'ffa-2', 'ffa2'],
  'region.fg2': ['fg2', 'pfus', 'ffa-1', 'ffa1'],
  'region.loa': ['loa', 'loc-a', 'ofa'],
  'region.sts2': ['sts2', 'psts'],
  'tract.ilf': ['ilf', 'inferior longitudinal fasciculus'],
  'tract.ifof': ['ifof', 'inferior fronto-occipital fasciculus'],
  'tract.vof': ['vof', 'vertical occipital fasciculus'],
  'tract.af': ['af', 'arcuate fasciculus'],
  'tract.mdlf': ['mdlf', 'middle longitudinal fasciculus'],
  'tract.slf1': ['slf1', 'slf 1', 'slf i'],
  'tract.slf2': ['slf2', 'slf 2', 'slf ii'],
  'tract.slf3': ['slf3', 'slf 3', 'slf iii'],
};

const CAMERA_KEYWORDS = [
  ['anterior', /\b(?:(?:front|anterior)\s+(?:view|camera|angle)|(?:view|camera|look)\s+from\s+(?:the\s+)?(?:front|anterior)|from\s+(?:the\s+)?(?:front|anterior))\b/i],
  ['posterior', /\b(?:(?:back|rear|posterior)\s+(?:view|camera|angle)|(?:view|camera|look)\s+from\s+(?:the\s+)?(?:back|rear|posterior)|from\s+(?:the\s+)?(?:back|rear|posterior|behind))\b/i],
  ['dorsal', /\b(?:dorsal\s+(?:view|camera|angle)|(?:view|camera|look)\s+from\s+(?:the\s+)?dorsal|from\s+(?:the\s+)?dorsal)\b/i],
  ['top', /\b(?:(?:top|superior)\s+(?:view|camera|angle)|(?:view|camera|look)\s+from\s+(?:above|the\s+top)|from\s+(?:above|the\s+top))\b/i],
  ['lateral', /\b(?:(?:side|lateral|profile)\s+(?:view|camera|angle)|(?:view|camera|look)\s+from\s+(?:the\s+)?(?:side|lateral|profile)|from\s+(?:the\s+)?(?:side|lateral|profile))\b/i],
  ['home', /\b(?:home|overview|default)\s+(?:view|camera)\b|\breset\s+(?:view|camera)\b/i],
];

const EXPLAIN_START_RE = /^(?:(?:please|can|could|would|will)\s+(?:you\s+)?)?(?:what|why|how|which|where|who|when|is|are|was|were|does|do|did|explain|describe|compare|summarize|summarise|tell|list|define)\b/i;
const VIEW_START_RE = /^(?:(?:please|can|could|would|will)\s+(?:you\s+)?)?(?:show|hide|focus|isolate|set|display|filter|highlight|switch|make|turn|zoom|rotate|pause|play|resume|reset|add|also|remove|enable|disable|cut|cutaway|slice|select|deselect|unselect)\b/i;

const normalizePunct = (s) => String(s ?? '').replace(/[\u2018\u2019\u2032]/g, "'").replace(/[\u201C\u201D]/g, '"');
const normalize = (s) => normalizePunct(s).toLowerCase().replace(/[^a-z0-9._+'-]+/g, ' ').trim();
const NEGATED_CMD_RE = /\b(?:don't|do\s+not|never|stop\s+showing|avoid\s+showing)\b|\b(?:show|display|add|focus|isolate|turn\s+on|enable)\s+no\b/i;
const EXCLUSION_CMD_RE = /\b(?:except|excluding|other\s+than|not|apart\s+from|besides|aside\s+from|minus|instead\s+of|rather\s+than|but\s+keep|save\s+for)\b|\b(?:everything|all|the\s+rest|the\s+others)\s+but\b|,\s*no\b|\b(?:with|and)\s+no\b|\b(?:hide|remove|show|display)\b.*\b(?:but|save|sans)\b|\b(?:hide|remove)\b.*\b(?:keep|leave)\b|^\s*(?:please\s+)?no\s+(?!(?:the\s+)?(?:cut\s*away|slice|slab)\b)/i;
const BARE_CORTEX_RE = /(?:^|\b(?:the|a|an|whole|outer|show|hide|isolate|display|focus|remove|disable|enable|add|also|without|with|and|or|make|transparent|opaque|solid|translucent|glass|on|off)\s+)cortex(?=$|[^a-z0-9])/i;

function escapeRe(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function matchesPhrase(text, phrase) {
  const clean = normalize(phrase);
  if (!clean || clean.length < 2) return false;
  return new RegExp(`(?:^|[^a-z0-9])${escapeRe(clean)}(?:$|[^a-z0-9])`, 'i').test(text);
}

/**
 * Validates a proposed batch of Atlas assistant commands fail-closed.
 * Returns `[]` when valid or structured diagnostics on any violation.
 */
export function validateAtlasAssistantCommands(
  commands,
  { snapshot, catalog, maxCommands = 20, isGlobalAtlas } = {},
) {
  if (!Array.isArray(commands)) {
    return [{ code: 'ASSISTANT_COMMANDS_NOT_ARRAY', severity: 'error', path: '/commands', message: 'commands must be an array.' }];
  }
  if (!Number.isInteger(maxCommands) || maxCommands < 0 || commands.length > maxCommands) {
    return [{ code: 'ASSISTANT_COMMAND_LIMIT_EXCEEDED', severity: 'error', path: '/commands', message: `Command batch exceeds limit ${maxCommands}.` }];
  }
  if (!snapshot || !catalog) {
    return [{ code: 'ASSISTANT_MISSING_CONTEXT', severity: 'error', message: 'Missing snapshot or catalog.' }];
  }
  const diagnostics = [];
  let globalHemiCount = 0;

  for (let i = 0; i < commands.length; i += 1) {
    const cmd = commands[i];
    const path = `/commands/${i}`;
    if (!cmd || typeof cmd !== 'object' || Array.isArray(cmd) || typeof cmd.type !== 'string') {
      diagnostics.push({ code: 'ASSISTANT_COMMAND_INVALID', severity: 'error', path, message: 'Invalid command item.' });
      continue;
    }
    if (BANNED_SET.has(cmd.type)) {
      diagnostics.push({ code: 'ASSISTANT_COMMAND_DISALLOWED', severity: 'error', path: `${path}/type`, target: cmd.type, message: `Command "${cmd.type}" is disallowed.` });
      continue;
    }
    if (!ALLOWED_SET.has(cmd.type)) {
      diagnostics.push({ code: 'ASSISTANT_COMMAND_UNKNOWN', severity: 'error', path: `${path}/type`, target: cmd.type.slice(0, 40), message: `Unknown command "${cmd.type.slice(0, 40)}".` });
      continue;
    }
    const schemaErrors = validateSceneCommand(cmd);
    if (schemaErrors.length > 0) {
      for (const e of schemaErrors) diagnostics.push({ code: e.code || 'ASSISTANT_COMMAND_SCHEMA_ERROR', severity: 'error', path: `${path}${e.path ?? ''}`, message: e.message });
      continue;
    }
    if (cmd.type === 'camera.set' && Array.isArray(cmd.camera?.position) && Array.isArray(cmd.camera?.target)) {
      const { position: p, target: t } = cmd.camera;
      const dist = Math.hypot(p[0] - t[0], p[1] - t[1], p[2] - t[2]);
      if ([...p, ...t].some((n) => !Number.isFinite(n) || Math.abs(n) > MAX_CAMERA_COORD) || !Number.isFinite(dist) || dist < MIN_CAMERA_DIST || dist > MAX_CAMERA_DIST) {
        diagnostics.push({ code: 'ASSISTANT_CAMERA_OUT_OF_BOUNDS', severity: 'error', path: `${path}/camera`, message: 'Camera coordinates or separation out of bounds.' });
      }
    }
    if (cmd.type === 'turntable.set' && snapshot.controlPolicy?.mode === 'explore' && cmd.speedDegPerSec !== 0) {
      diagnostics.push({ code: 'ASSISTANT_TURNTABLE_UNSUPPORTED_IN_EXPLORE', severity: 'error', path: `${path}/speedDegPerSec`, message: 'Turntable is unavailable in explore mode.' });
    }
    if (cmd.type === 'hemispheres.set-global' && ++globalHemiCount > 1) {
      diagnostics.push({ code: 'ASSISTANT_DUPLICATE_GLOBAL_HEMISPHERE', severity: 'error', path, message: 'Emit at most one hemispheres.set-global.' });
    }
  }
  if (diagnostics.length > 0) return diagnostics;

  try {
    const next = applySceneCommands(snapshot, commands, catalog);
    const mode = next.controlPolicy?.mode;
    if (isGlobalAtlas === true || mode === 'atlas' || mode === 'dominant' || mode === 'explore') {
      const snapCheck = validateAtlasSnapshot(next, catalog);
      if (snapCheck && snapCheck.ok === false) {
        diagnostics.push({ code: 'ASSISTANT_SNAPSHOT_INVALID', severity: 'error', message: snapCheck.message || 'Resulting snapshot failed validation.' });
      }
    } else {
      normalizeCanonicalSnapshot(next, catalog);
    }
  } catch (err) {
    diagnostics.push({ code: 'ASSISTANT_DRY_RUN_FAILED', severity: 'error', message: err?.message || 'Command dry-run failed.' });
  }
  return diagnostics;
}

/**
 * Builds a compact immutable lookup index from the catalog and optional metadata.
 */
export function createAtlasGrounding({ catalog, julichRegions, tractsMeta } = {}) {
  const entitiesById = catalog?.entitiesById ?? {};
  const aliasMap = [];
  const addAliases = (id, phrases) => {
    if (!ownGet(entitiesById, id)) return;
    for (const p of phrases) {
      const clean = normalize(p);
      if (clean.length >= 2) aliasMap.push({ id, phrase: clean, len: clean.length });
    }
  };

  for (const [id, ent] of Object.entries(entitiesById)) {
    const phrases = [id, ent?.label, ...(EXTRA_ALIASES[id] ?? [])].filter(Boolean);
    const stripped = String(ent?.label ?? '').replace(/\s*\([^)]*\)\s*/g, ' ').trim();
    if (stripped) phrases.push(stripped);
    addAliases(id, phrases);
  }
  for (const r of Array.isArray(julichRegions?.regions) ? julichRegions.regions : []) {
    const eid = r?.entityId ?? (r?.id ? (r.id.startsWith('region.') ? r.id : `region.${r.id}`) : null);
    if (eid) addAliases(eid, [r.name, r.atlasId, r.sourceName, r.shortName, r.abbreviation].filter(Boolean));
  }
  for (const t of Array.isArray(tractsMeta?.tracts) ? tractsMeta.tracts : []) {
    const eid = t?.entityId ?? (t?.id ? (t.id.startsWith('tract.') ? t.id : `tract.${t.id}`) : null);
    if (eid) addAliases(eid, [t.name, t.shortName, t.fullName].filter(Boolean));
  }
  aliasMap.sort((a, b) => b.len - a.len);

  const concepts = CONCEPT_DEFS
    .map(([id, label, keywords, entities, caveat]) => ({
      id,
      label,
      keywords: keywords.map(normalize).filter(Boolean).sort((a, b) => b.length - a.length),
      entities: entities.filter((eid) => Boolean(ownGet(entitiesById, eid))),
      caveat: caveat || null,
    }))
    .filter((c) => c.entities.length > 0);

  return Object.freeze({ catalog: catalog ?? null, aliasMap, concepts });
}

export function classifyPrompt(text, { canEditView = true } = {}) {
  if (!canEditView) return 'explain';
  const clean = normalizePunct(text).trim();
  if (!clean) return 'explain';
  if (/^(?:please\s+)?(?:don't|do\s+not|never|stop\s+showing|avoid\s+showing)\b/i.test(clean)) return 'view';
  if (EXPLAIN_START_RE.test(clean)) return 'explain';
  if (VIEW_START_RE.test(clean)) return 'view';
  return clean.endsWith('?') ? 'explain' : 'view';
}

export function matchEntitiesAndConcepts(normText, grounding) {
  const concepts = [], entityIds = [], caveats = [];
  const seenEntities = new Set(), seenConcepts = new Set(), seenCaveats = new Set();
  const candidates = [];
  for (const c of grounding?.concepts ?? []) for (const kw of c.keywords) candidates.push({ kind: 'concept', phrase: kw, len: kw.length, concept: c });
  for (const a of grounding?.aliasMap ?? []) candidates.push({ kind: 'alias', phrase: a.phrase, len: a.len, id: a.id });
  candidates.sort((a, b) => b.len - a.len || (a.kind === 'concept' ? -1 : 1) - (b.kind === 'concept' ? -1 : 1));
  let consumed = ` ${normText} `;
  for (const item of candidates) {
    if (!matchesPhrase(consumed, item.phrase)) continue;
    consumed = consumed.replace(new RegExp(`(^|[^a-z0-9])${escapeRe(item.phrase)}($|[^a-z0-9])`, 'gi'), '$1 $2');
    if (item.kind === 'concept') {
      if (!seenConcepts.has(item.concept.id)) { seenConcepts.add(item.concept.id); concepts.push(item.concept); }
      for (const id of item.concept.entities) if (!seenEntities.has(id)) { seenEntities.add(id); entityIds.push(id); }
      if (item.concept.caveat && !seenCaveats.has(item.concept.caveat)) { seenCaveats.add(item.concept.caveat); caveats.push(item.concept.caveat); }
    } else if (!seenEntities.has(item.id) && entityIds.length < 16) { seenEntities.add(item.id); entityIds.push(item.id); }
  }
  if (!seenEntities.has('layer.cortex') && matchesPhrase(consumed, 'cortex') && BARE_CORTEX_RE.test(normText) && ownGet(grounding?.catalog?.entitiesById ?? {}, 'layer.cortex')) {
    seenEntities.add('layer.cortex'); entityIds.push('layer.cortex');
  }
  return { concepts, entityIds, caveats };
}
function clearEntityHemiOverrides(commands, snapshot, entitiesById) {
  for (const [eid, h] of Object.entries(snapshot?.hemispheres?.entities ?? {})) {
    if (ownGet(entitiesById, eid)?.hemisphereMode === 'bilateral' && h && (h.L === false || h.R === false)) {
      commands.push({ type: 'hemispheres.set-entity', entity: eid, L: true, R: true });
    }
  }
}

function resolveCameraPreset(text, catalog) {
  const presets = catalog?.cameraPresets ?? {};
  for (const [presetKey, re] of CAMERA_KEYWORDS) {
    if (!re.test(text)) continue;
    if (ownGet(presets, presetKey)) return { key: presetKey, camera: presets[presetKey] };
    if (presetKey === 'home' && ownGet(presets, 'lateral')) return { key: 'lateral', camera: presets.lateral };
  }
  return null;
}

function parseSide(text) {
  const hasL = /\b(?:left|l\s+only)\b/i.test(text);
  const hasR = /\b(?:right|r\s+only)\b/i.test(text);
  const hasBoth = /\b(?:both|bilateral|l\s*\+\s*r)\b/i.test(text);
  if (hasBoth || (hasL && hasR)) return { L: true, R: true, label: 'L+R' };
  if (hasL) return { L: true, R: false, label: 'L' };
  if (hasR) return { L: false, R: true, label: 'R' };
  return null;
}

/**
 * Resolves a single-pass user request into validated allowlisted scene commands.
 */
export function resolveViewCommands(text, { snapshot, catalog, grounding, isGlobalAtlas } = {}) {
  const raw = normalizePunct(text).trim();
  if (!raw || !snapshot || !catalog) return { ok: false, commands: [], summary: 'No active view available.', caveats: [] };
  if (NEGATED_CMD_RE.test(raw) || EXCLUSION_CMD_RE.test(raw)) {
    return { ok: false, commands: [], summary: 'Negated or exclusion view commands are not supported — state directly what to show or hide.', caveats: [] };
  }
  const controlHideStripped = raw.replace(/\b(?:hide|remove|turn\s+off|disable|drop)\s+(?:the\s+)?(?:cut\s*away|cutaway|slice|slab|filter|fibre\s+filter|fiber\s+filter|selection|highlight|turntable|spin|spinning|auto[- ]?rotate)\b/gi, ' ');
  const hasEntityHideVerb = /\b(?:hide|remove|turn\s+off|disable|drop)\b/i.test(controlHideStripped);
  const hasShowVerb = /\b(?:show|focus|isolate|display|visualize|add|also|include|plus)\b/i.test(raw);
  if (hasEntityHideVerb && hasShowVerb) {
    return { ok: false, commands: [], summary: 'Mixed show and hide commands are not supported together — run one step at a time.', caveats: [] };
  }
  const activeGrounding = grounding?.aliasMap ? grounding : createAtlasGrounding({ catalog });
  const excludedIds = new Set();
  const positiveRaw = raw.replace(/\bwithout\s+([^,.;]+)/gi, (_, clause) => {
    for (const id of matchEntitiesAndConcepts(normalize(clause), activeGrounding).entityIds) excludedIds.add(id);
    return ' ';
  });
  const norm = normalize(positiveRaw);
  const entitiesById = catalog.entitiesById ?? {};
  const visible = Array.isArray(snapshot.visibility?.entities) ? snapshot.visibility.entities : [];
  const commands = [];
  const notes = [];

  if (/\b(?:reset\s+(?:the\s+)?(?:view|atlas|all|everything)|restore\s+defaults?)\b/i.test(raw)) {
    commands.push({ type: 'cutaway.set', position: 0 }, { type: 'material.set', tissueOpacity: 0.16 }, { type: 'hemispheres.set-global', L: true, R: true }, { type: 'fibre-filter.set', preset: null, mode: 'all', setA: [], setB: [] });
    clearEntityHemiOverrides(commands, snapshot, entitiesById);
    const cam = resolveCameraPreset('home view', catalog);
    if (cam) commands.push({ type: 'camera.set', camera: structuredClone(cam.camera) });
    notes.push('Reset view controls');
  }

  // Cutaway (e.g. "cutaway to 50%", "set cutaway to 50", "slice 40%", "cutaway off")
  if (/\b(?:hide|turn\s+off|clear|remove|reset|disable|no)\s+(?:the\s+)?(?:cut\s*away|cutaway|slice|slab)\b|\b(?:cut\s*away|cutaway|slice|slab)\s+(?:off|none|disabled|reset|clear)\b|\buncut\b/i.test(raw)) {
    commands.push({ type: 'cutaway.set', position: 0 });
    notes.push('Cleared cutaway');
  } else {
    const cutMatch = /\b(?:cut\s*away|cutaway|sliced?|slab)\b(?:\s+(?:to|at|=))?\s*(\d{1,3})\s*%?/i.exec(raw);
    if (cutMatch) {
      const pos = Math.max(0, Math.min(100, Number.parseInt(cutMatch[1], 10)));
      commands.push({ type: 'cutaway.set', position: pos });
      notes.push(`Set cutaway to ${pos}%`);
    }
  }

  // Material / opacity
  const opMatch = /\b(?:opacity|tissue(?:\s+opacity)?)\b(?:\s+(?:to|at|=))?\s*(\d+(?:\.\d+)?)\s*(%)?/i.exec(raw);
  if (opMatch) {
    const num = Number.parseFloat(opMatch[1]);
    const opacity = opMatch[2] || num > 1 ? Math.max(0, Math.min(1, num / 100)) : Math.max(0, Math.min(1, num));
    commands.push({ type: 'material.set', tissueOpacity: Number(opacity.toFixed(2)) });
    notes.push(`Set cortical opacity to ${opacity.toFixed(2)}`);
  } else if (/\b(?:transparent|translucent|glass|see[- ]?through)\b/i.test(raw)) {
    commands.push({ type: 'material.set', tissueOpacity: 0.04 });
    notes.push('Made cortex transparent');
  } else if (/\b(?:opaque|solid)\b/i.test(raw)) {
    commands.push({ type: 'material.set', tissueOpacity: 0.65 });
    notes.push('Made cortex opaque');
  }

  // Playback
  if (/\b(?:pause|paused|freeze|stop\s+(?:the\s+)?(?:animation|playback|motion))\b/i.test(raw)) {
    commands.push({ type: 'playback.set', playing: false, speed: Math.round(snapshot.playback?.speed ?? 70), settled: Boolean(snapshot.playback?.settled) });
    notes.push('Paused activity');
  } else if (/\b(?:play|resume|unfreeze|faster|slower|speed\s*\d{2,3})\b/i.test(raw)) {
    const curSpeed = Math.round(snapshot.playback?.speed ?? 70);
    const spdMatch = /\bspeed\s*(?:to|at|=)?\s*(\d{2,3})\b/i.exec(raw);
    const speed = spdMatch
      ? Math.max(15, Math.min(160, Number.parseInt(spdMatch[1], 10)))
      : /\bfaster\b/i.test(raw) ? Math.min(160, curSpeed + 25) : /\bslower\b/i.test(raw) ? Math.max(15, curSpeed - 25) : curSpeed;
    commands.push({ type: 'playback.set', playing: true, speed, settled: false });
    notes.push(`Playback playing at speed ${speed}`);
  }

  // Turntable (only outside explore mode)
  if (snapshot.controlPolicy?.mode !== 'explore') {
    if (/\b(?:stop|turn\s+off|disable)\s+(?:the\s+)?(?:turntable|spin|spinning|auto[- ]?rotate)\b/i.test(raw)) {
      commands.push({ type: 'turntable.set', speedDegPerSec: 0 });
      notes.push('Stopped turntable');
    } else if (/\b(?:turntable|spin|auto[- ]?rotate)\b/i.test(raw)) {
      commands.push({ type: 'turntable.set', speedDegPerSec: 6 });
      notes.push('Started turntable');
    }
  }

  // Fibre filter
  if (/\b(?:all\s+fib(?:re|er)s?|(?:clear|reset|remove)\s+(?:the\s+)?(?:fibre|fiber)?\s*filter)\b/i.test(raw)) {
    commands.push({ type: 'fibre-filter.set', preset: null, mode: 'all', setA: [], setB: [] });
    notes.push('Cleared fibre filter');
  } else if (/\bfilter\b/i.test(raw)) {
    const presetIds = Object.keys(catalog.fibreFilterPresetsById ?? {});
    const matched = presetIds.find((pid) => {
      const slug = pid.replace(/^fibre-filter\./, '').replace(/-/g, ' ');
      return matchesPhrase(norm, slug) || matchesPhrase(norm, pid);
    });
    if (matched) {
      const p = catalog.fibreFilterPresetsById[matched].query;
      commands.push({ type: 'fibre-filter.set', preset: matched, mode: p.mode, setA: [...p.setA], setB: [...p.setB] });
      notes.push(`Applied filter ${matched}`);
    }
  }

  // Camera presets
  if (!notes.some((n) => n === 'Reset view controls')) {
    const cam = resolveCameraPreset(raw, catalog);
    if (cam) {
      commands.push({ type: 'camera.set', camera: structuredClone(cam.camera) });
      notes.push(`Moved camera to ${cam.key}`);
    }
  }

  // Selection
  const { concepts, entityIds, caveats } = matchEntitiesAndConcepts(norm, activeGrounding);
  if (/\b(?:clear|remove|reset)\s+(?:the\s+)?(?:selection|highlight)|deselect|unselect\b/i.test(raw)) {
    commands.push({ type: 'selection.set', selected: null, emphasized: [], strength: 0.65 });
    notes.push('Cleared selection');
  } else if (/^\s*(?:please\s+)?(?:select|highlight|emphasize)\b/i.test(raw) && entityIds.length > 0) {
    commands.push({ type: 'selection.set', selected: entityIds[0], emphasized: entityIds.slice(0, 6), strength: 0.65 });
    notes.push(`Highlighted ${entityIds[0]}`);
  }

  // Entity visibility & hemispheres
  const side = parseSide(positiveRaw);
  const isHide = hasEntityHideVerb || (!hasShowVerb && /\b(?:hide|remove|turn\s+off|disable|drop)\b/i.test(raw));
  const isAdd = /\b(?:also|add|include|plus|turn\s+on|enable)\b/i.test(positiveRaw);
  const isShowAll = /^\s*(?:please\s+)?show\s+(?:all(?:\s+(?:entities|structures))?|everything)\s*$/i.test(positiveRaw);
  const isHideAll = /^\s*(?:please\s+)?hide\s+(?:all(?:\s+(?:entities|structures))?|everything)\s*$/i.test(positiveRaw);
  const isShow = /\b(?:show|focus|isolate|display|visualize)\b/i.test(positiveRaw);
  const filteredIds = entityIds.filter((id) => !excludedIds.has(id));
  if (filteredIds.length > 0 && /\b(?:everything|the\s+others|the\s+rest)\b/i.test(positiveRaw)) {
    return { ok: false, commands: [], summary: 'Combining "everything" with specific structures is only supported using "without".', caveats };
  }
  const hasSideWord = /\b(?:left|right|l\s+only|r\s+only)\b/i.test(positiveRaw);
  if (isHide && hasSideWord) {
    return { ok: false, commands: [], summary: 'Side-specific hide is not supported — use e.g. "Show right optic radiation" to isolate one side.', caveats };
  }
  const nonCutOff = positiveRaw.replace(/\b(?:cut\s*away|slice|slab)\s+off\b/gi, ' ');
  if (!isHide && filteredIds.length > 0 && /\boff\b/i.test(nonCutOff)) return { ok: false, commands: [], summary: 'Use "Hide <structure>" or "Turn off <structure>" to hide items.', caveats };
  if (isShowAll) {
    for (const id of Object.keys(entitiesById)) commands.push({ type: 'visibility.set', entity: id, visible: !excludedIds.has(id) });
    notes.push('Showed all entities');
  } else if (isHideAll) {
    for (const id of visible) if (!excludedIds.has(id)) commands.push({ type: 'visibility.set', entity: id, visible: false });
    notes.push('Hid all entities');
  } else if (filteredIds.length > 0 && isHide) {
    for (const id of filteredIds) commands.push({ type: 'visibility.set', entity: id, visible: false });
    notes.push(`Hid ${filteredIds.join(', ')}`);
  } else if (filteredIds.length > 0 && isAdd) {
    const gL = snapshot.hemispheres?.global?.L !== false, gR = snapshot.hemispheres?.global?.R !== false;
    const effOf = (id) => { const loc = ownGet(snapshot.hemispheres?.entities, id); return { L: gL && loc?.L !== false, R: gR && loc?.R !== false }; };
    if (side) {
      const tGL = gL || side.L, tGR = gR || side.R;
      if (tGL !== gL || tGR !== gR) {
        commands.push({ type: 'hemispheres.set-global', L: tGL, R: tGR });
        for (const id of visible) {
          if (id === 'layer.cortex' || filteredIds.includes(id) || ownGet(entitiesById, id)?.hemisphereMode !== 'bilateral') continue;
          const cur = effOf(id);
          if (cur.L !== tGL || cur.R !== tGR) commands.push({ type: 'hemispheres.set-entity', entity: id, L: cur.L, R: cur.R });
        }
      }
      for (const id of filteredIds) {
        commands.push({ type: 'visibility.set', entity: id, visible: true });
        if (ownGet(entitiesById, id)?.hemisphereMode !== 'bilateral') continue;
        const cur = visible.includes(id) ? effOf(id) : { L: false, R: false };
        commands.push({ type: 'hemispheres.set-entity', entity: id, L: cur.L || side.L, R: cur.R || side.R });
      }
    } else for (const id of filteredIds) commands.push({ type: 'visibility.set', entity: id, visible: true });
    notes.push(`Added ${filteredIds.join(', ')}`);
  } else if (filteredIds.length > 0 && (isShow || commands.length === 0)) {
    const keep = new Set(filteredIds);
    if (ownGet(entitiesById, 'layer.cortex') && !excludedIds.has('layer.cortex')) keep.add('layer.cortex');
    for (const id of visible) if (!keep.has(id)) commands.push({ type: 'visibility.set', entity: id, visible: false });
    for (const id of keep) commands.push({ type: 'visibility.set', entity: id, visible: true });
    if (side) {
      commands.push({ type: 'hemispheres.set-global', L: side.L, R: side.R });
      clearEntityHemiOverrides(commands, snapshot, entitiesById);
    }
    const label = concepts.length > 0 ? concepts.map((c) => c.label).join(', ') : filteredIds.join(', ');
    notes.push(`Focused ${label}${side ? ` (${side.label})` : ''}`);
  } else if (side && filteredIds.length === 0 && !commands.some((c) => c.type === 'hemispheres.set-global')) {
    commands.push({ type: 'hemispheres.set-global', L: side.L, R: side.R });
    clearEntityHemiOverrides(commands, snapshot, entitiesById);
    notes.push(`Set hemispheres to ${side.label}`);
  }

  if (commands.length === 0) {
    return {
      ok: false,
      commands: [],
      summary: 'No matching atlas command found. Try e.g. "Show memory regions", "Show left optic radiation", "Set cutaway to 40%", or "Reset view".',
      caveats,
    };
  }

  const bounded = commands.slice(0, Math.max(20, commands.length));
  const diagnostics = validateAtlasAssistantCommands(bounded, { snapshot, catalog, maxCommands: bounded.length, isGlobalAtlas });
  if (diagnostics.length > 0) {
    return { ok: false, commands: [], diagnostics, summary: diagnostics[0].message, caveats };
  }
  const beforeKey = serializeSceneSnapshot(snapshot);
  const afterKey = serializeSceneSnapshot(applySceneCommands(snapshot, bounded, catalog));
  if (beforeKey === afterKey) {
    return { ok: true, alreadySatisfied: true, commands: [], summary: 'View already matches that request.', caveats };
  }
  const summary = notes.length > 0
    ? `${notes.join('. ')}.`
    : (bounded.length === 1 ? 'Applied 1 view command.' : `Applied ${bounded.length} view commands.`);
  return { ok: true, alreadySatisfied: false, commands: bounded, summary, caveats };
}
