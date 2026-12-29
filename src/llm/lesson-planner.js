/**
 * Pure, DOM-free multi-slide lesson planner for Brain Atlas.
 *
 * Breaks a user's lesson creation or slide insertion request into 1–5 focused
 * slides so small local models build each slide in a fresh LLM context while
 * staying anchored to earlier slides.
 *
 * Design:
 * - When a local LLM is loaded, `planSlidesWithLlm` passes lesson context and
 *   matched atlas concepts so the model chooses the slide count (1–5) itself.
 * - `parseSlidePlanJson` keeps only hard safety/honesty guards (valid JSON,
 *   prompt-echo rejection, explicit-unsupported / drift checks, synthesis
 *   anchoring, and stripping non-hemispheric entities from one-sided slides).
 * - `planSlidesDeterministically` provides a compact bilateral-by-default
 *   fallback for Built-in instant mode (no LLM weights loaded).
 * - Zero DOM, storage, Three.js, network, or `runtime.js` imports.
 */

import { ownGet } from '../shared/utils.js';
import { isAbortError } from './abort.js';
import {
  expandPluralVisualAreas,
  getDefaultAtlasGrounding,
  groundAtlasRequest,
  resolveAtlasVocabulary,
  stripCameraFromSidePhrases,
} from './atlas-grounding.js';

export const MAX_PLANNED_SLIDES = 5;
export const PLACEHOLDER_PROSE_PREFIX = 'Drafting this slide locally…';

const NUMBER_WORDS = new Map([
  ['one', 1], ['two', 2], ['three', 3], ['four', 4], ['five', 5],
  ['six', 6], ['seven', 7], ['eight', 8], ['nine', 9], ['ten', 10],
]);

const PATHWAY_STAGES = Object.freeze([
  {
    title: 'Retina & Optic Chiasm',
    viewPrompt: 'Show anterior eye, optic nerve, and optic chiasm',
    prompt: 'Explain how left and right visual fields cross at the optic chiasm, noting that anterior eye-to-LGN geometry is schematic.',
  },
  {
    title: 'LGN & Optic Radiation',
    viewPrompt: 'Show bilateral LGN and optic radiation',
    prompt: 'Explain the thalamic relay in bilateral lateral geniculate nucleus (LGN) and optic radiation projecting toward V1, noting right optic radiation mirroring.',
  },
  {
    title: 'Primary Visual Cortex (V1)',
    viewPrompt: 'Show bilateral V1',
    prompt: 'Explain arrival of visual signals in primary visual cortex (V1) and surrounding occipital context, noting what the atlas shows vs omits.',
  },
  {
    title: 'Extrastriate & Ventral/Dorsal Streams',
    viewPrompt: 'Show V2, V3, ventral and dorsal regions and association tracts',
    prompt: 'Explain the ventral and dorsal visual streams and major association tracts, noting the modeled 50/50 tract direction assumption.',
  },
]);

const ALLOWED_TITLE_WORDS = new Set([
  'visual', 'system', 'pathway', 'pathways', 'cortex', 'cortical', 'hemisphere', 'hemispheres',
  'left', 'right', 'bilateral', 'overview', 'compare', 'comparing', 'comparison', 'slide',
  'slides', 'exploration', 'draft', 'atlas', 'retina', 'optic', 'nerve', 'chiasm', 'lgn',
  'radiation', 'ventral', 'dorsal', 'stream', 'streams', 'tract', 'tracts', 'cutaway', 'depth',
  'summary', 'primary', 'extrastriate', 'occipital', 'relay', 'field', 'fields', 'coverage',
  'note', 'notes', 'flow', 'network', 'contours', 'short', 'range', 'association', 'schematic',
  'real', 'model', 'spatial', 'surrounding', 'together', 'view', 'closest', 'best', 'effort',
  'current', 'study', 'scene', 'anterior', 'posterior', 'lateral', 'medial', 'superior',
  'inferior', 'tractography', 'thalamic', 'signal', 'signals', 'processing', 'anatomy', 'stage',
  'connected', 'connections', 'synthesis', 'recap', 'combined', 'language', 'memory', 'motor',
  'auditory', 'speech', 'region', 'regions', 'structure', 'structures', 'key', 'broca', 'v3', 'v4',
]);

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'into', 'over', 'about', 'how', 'what',
  'when', 'where', 'why', 'who', 'which', 'are', 'was', 'were', 'has', 'have', 'had', 'not',
  'but', 'you', 'your', 'our', 'their', 'can', 'will', 'show', 'explain', 'make', 'create',
  'lesson', 'slide', 'slides', 'add', 'insert', 'please', 'tell', 'give', 'walk', 'through',
  'vs', 'versus',
]);

const VISUAL_PATHWAY_ENTITY_SET = new Set([
  'pathway.anterior', 'pathway.optic-radiation', 'region.lgn', 'region.v1',
]);

const UNSUPPORTED_STRUCTURE_RE =
  /\b(?:unicorn|dragon|telepathy|chakra|soul|aura|magic|zodiac|third\s+eye|midi-?chlorian|flubber|krypton)\b/i;

const SYNTHESIS_REQUEST_RE =
  /\b(?:(?:show|put|bring|tie|view|see)\s+(?:it\s+|them\s+|everything\s+)?(?:all\s+)?together|all\s+together|combined\s+(?:view|slide|overview)|big\s+picture|full\s+picture|recap|summary\s+(?:slide|scene)|summari[sz]e\s+(?:everything|the\s+lesson|previous\s+slides|all(?:\s+of\s+(?:it|them))?)|combine\s+(?:them|everything|all|previous\s+slides))\b/i;

const HOLISTIC_SYNTHESIS_RE =
  /\b(?:(?:show|put|bring|tie|view|see)\s+(?:it\s+|them\s+|everything\s+)?(?:all\s+)?together|all\s+together|combined\s+(?:view|slide|overview)|big\s+picture|full\s+picture|whole\s+lesson|entire\s+lesson)\b/i;

const PARTIAL_SYNTHESIS_RE = /\b(?:so\s+far|previous\s+slides?|up\s+to\s+here)\b/i;

const EXPLANATORY_VERB_RE =
  /\b(?:explain|describe|tell\s+me\s+about|how\s+does|how\s+do|what\s+is|what\s+does|walk\s*(?:me\s*)?through|teach|overview)\b/i;

const CONTROL_TWEAK_RE =
  /\b(?:cutaway|cut\s*away|opacity|transparent|translucent|opaque|camera|front|back|rear|side|top|above|left|right|pause|play|rotate|spin|turntable|slice|sliced|cross[- ]?section)\b/i;

const SINGULAR_SLIDE_RE =
  /\b(?:a|an|single|one\s+more)\s+(?:new\s+|summary\s+|overview\s+|recap\s+|combined\s+|follow[- ]?up\s+)?(?:slide|scene)\b/i;

const DISTRIBUTIVE_SLIDE_RE =
  /\b(?:for\s+each|each\s+of|every|per\s+(?:region|structure|area|tract|pathway|stage|hemisphere))\b/i;

const DIRECT_SHOW_SIDE_RE =
  /^(?:please\s+)?(?:show|display|isolate|focus(?:\s+on)?)\s+(?:the\s+)?(left|right)\s+(?!visual\s+field|hemifield|hemianop|neglect|side\s+of\s+(?:the\s+)?(?:space|vision|body|screen|image|face)|eye|retina|hand|arm|leg|foot|calf|body)/i;

const CROSS_DOMAIN_TOPIC_HINT =
  'Visual pathways, Face perception, Memory/Hippocampus, Language/Broca, Auditory, Motor, Somatosensory, Emotion/Limbic, Executive, Cerebellum';

function cleanText(raw, maxLen = 200) {
  const cleaned = String(raw ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  const cps = Array.from(cleaned);
  return cps.length <= maxLen ? cleaned : `${cps.slice(0, Math.max(0, maxLen - 1)).join('').trimEnd()}…`;
}

function tokenizeTitleWords(text) {
  return String(text ?? '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(/\s+/)
    .filter((tok) => {
      if (!tok || STOP_WORDS.has(tok)) return false;
      return /[^\x00-\x7f]/.test(tok) ? true : tok.length >= 2;
    });
}

function extractNonAsciiChars(text) {
  return String(text ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '').replace(/[\x00-\x7f]+/g, ' ').trim();
}

function buildAllowedTitleWordSet(catalog) {
  const allowed = new Set(ALLOWED_TITLE_WORDS);
  const entitiesById = catalog?.entitiesById;
  if (entitiesById && typeof entitiesById === 'object') {
    for (const [id, meta] of Object.entries(entitiesById)) {
      for (const tok of tokenizeTitleWords(id)) allowed.add(tok);
      if (typeof meta?.label === 'string') {
        for (const tok of tokenizeTitleWords(meta.label)) allowed.add(tok);
      }
    }
  }
  return allowed;
}

function hasNonAsciiOverlap(candidateTitle, userPrompt) {
  const candRuns = extractNonAsciiChars(candidateTitle).split(/\s+/).filter(Boolean);
  const promptCompact = String(userPrompt ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
  if (!promptCompact) return false;
  for (const run of candRuns) {
    if (run.length === 1 && promptCompact.includes(run)) return true;
    for (let i = 0; i <= run.length - 2; i += 1) {
      if (promptCompact.includes(run.slice(i, i + 2))) return true;
    }
  }
  return false;
}

function titleEchoesUserPrompt(candidateTitle, userPrompt, catalog) {
  const cleanPrompt = String(userPrompt ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const cleanTitle = String(candidateTitle ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  if (!cleanPrompt || !cleanTitle) return false;
  if (hasNonAsciiOverlap(candidateTitle, userPrompt)) return true;
  const allowedWords = buildAllowedTitleWordSet(catalog);
  const promptTokens = new Set(tokenizeTitleWords(cleanPrompt));
  const titleTokens = tokenizeTitleWords(cleanTitle);
  return titleTokens.length > 0 && titleTokens.some((tok) => promptTokens.has(tok) && !allowedWords.has(tok));
}

function humanizeEntityLabel(id, catalog = null) {
  const meta = catalog?.entitiesById ? ownGet(catalog.entitiesById, id) : null;
  if (meta && typeof meta.label === 'string' && meta.label.trim()) {
    return cleanText(meta.label.replace(/\s*\([^)]*\)\s*/g, ' '), 48);
  }
  return String(id ?? '')
    .replace(/^(?:region|tract|pathway|layer)\./, '')
    .split('-')
    .filter(Boolean)
    .map((part) => (part.length <= 3 ? part.toUpperCase() : part[0].toUpperCase() + part.slice(1)))
    .join(' ');
}

function shortenTopicTitle(label) {
  const stripped = String(label ?? '').replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
  return cleanText(stripped.split(/[\/,]/)[0].trim() || stripped || label, 32);
}

function formatPairLabel(entities, fallback = 'Atlas Structures') {
  if (!Array.isArray(entities) || entities.length === 0) return fallback;
  return entities.length === 1 ? entities[0].label : `${entities[0].label} & ${entities[1].label}`;
}

function isHemisphericEntity(id, catalog) {
  const ent = catalog?.entitiesById?.[id];
  return !ent || ent.hemisphereMode !== 'none';
}

function filterValidAnatomyIds(rawIds, catalog = null, maxCount = 10) {
  const entitiesById = catalog?.entitiesById ?? null;
  const out = [];
  const seen = new Set();
  for (const id of Array.isArray(rawIds) ? rawIds : []) {
    if (typeof id !== 'string' || !id || id === 'layer.cortex' || id === 'layer.labels' || seen.has(id)) continue;
    if (entitiesById && !ownGet(entitiesById, id)) continue;
    seen.add(id);
    out.push(id);
    if (out.length >= maxCount) break;
  }
  return out;
}

function mergeTopicIds(groups, maxTotal = 8) {
  const combined = [];
  const seen = new Set();
  const perGroup = Math.max(1, Math.floor(maxTotal / Math.max(1, groups.length)));
  for (const ids of groups) {
    for (const id of ids.slice(0, perGroup)) {
      if (!seen.has(id) && combined.length < maxTotal) {
        seen.add(id);
        combined.push(id);
      }
    }
  }
  for (const ids of groups) {
    for (const id of ids) {
      if (!seen.has(id) && combined.length < maxTotal) {
        seen.add(id);
        combined.push(id);
      }
    }
  }
  return combined;
}

function parseRequestedSlideCount(prompt) {
  const text = String(prompt ?? '').toLowerCase();
  const isDistributive = DISTRIBUTIVE_SLIDE_RE.test(text);
  const digitMatch = /\b(\d{1,2})\s*[- ]?\s*(?:slides?|scenes?|steps?|parts?)\b/.exec(text);
  if (digitMatch) {
    const parsed = Number.parseInt(digitMatch[1], 10);
    if (Number.isFinite(parsed) && parsed >= 1) {
      return parsed === 1 && isDistributive ? null : Math.min(MAX_PLANNED_SLIDES, parsed);
    }
  }
  for (const [word, value] of NUMBER_WORDS.entries()) {
    if (new RegExp(`\\b${word}\\s*[- ]?\\s*(?:slides?|scenes?|steps?|parts?)\\b`).test(text)) {
      return value === 1 && isDistributive ? null : Math.min(MAX_PLANNED_SLIDES, value);
    }
  }
  return !isDistributive && SINGULAR_SLIDE_RE.test(text) ? 1 : null;
}

function extractDirectShowSide(prompt) {
  const clean = stripCameraFromSidePhrases(String(prompt ?? ''));
  if (/\b(?:bilateral|both\s+(?:sides|hemispheres))\b/i.test(clean)) return 'bilateral';
  if (/\bleft\b/i.test(clean) && /\bright\b/i.test(clean)) return 'bilateral';
  const match = DIRECT_SHOW_SIDE_RE.exec(clean);
  return match ? match[1].toLowerCase() : 'bilateral';
}

export function detectLessonSynthesisRequest(text) {
  return SYNTHESIS_REQUEST_RE.test(String(text ?? ''));
}

export function buildLessonOutlineContext(
  lessonContext,
  { upToSceneIndex, originalIntent = '', catalog = null, existingSceneTitles = [] } = {},
) {
  if (!lessonContext || typeof lessonContext !== 'object') return null;
  const lessonTitle = cleanText(lessonContext.title, 80);
  const rawIntent = cleanText(originalIntent || lessonContext.summary || lessonContext.title, 200);
  const slides = Array.isArray(lessonContext.slides) ? lessonContext.slides : [];
  const upTo = Number.isInteger(upToSceneIndex)
    ? upToSceneIndex
    : (Number.isInteger(lessonContext.activeSceneIndex) ? lessonContext.activeSceneIndex : slides.length - 1);

  const prevRaw = slides.length > 0
    ? (upTo === -1 ? slides.slice(0, 6) : slides.slice(0, Math.min(slides.length, Math.max(0, upTo + 1))))
    : [];
  const followRaw = slides.length > 0 && upTo !== -1
    ? slides.slice(Math.max(0, upTo + 1), Math.max(0, upTo + 1) + 4)
    : [];

  const previousSlides = prevRaw.map((slide, idx) => {
    const entities = filterValidAnatomyIds(slide?.entities, catalog, 10);
    const number = Number.isInteger(slide?.index) && slide.index >= 0 ? slide.index + 1 : idx + 1;
    return {
      number,
      id: typeof slide?.id === 'string' ? slide.id : `scene-${number}`,
      title: cleanText(slide?.title || `Slide ${number}`, 64),
      entities,
      entityLabels: entities.map((id) => humanizeEntityLabel(id, catalog)),
      excerpt: cleanText(slide?.proseExcerpt || slide?.caption || '', 140),
    };
  });
  const followingSlideTitles = followRaw.map((slide) => cleanText(slide?.title, 60)).filter(Boolean);

  const collectEntityIds = (lists) => {
    const out = [];
    const seen = new Set();
    for (const list of lists) {
      for (const item of list) {
        for (const id of filterValidAnatomyIds(item?.entities, catalog, 12)) {
          if (seen.has(id)) continue;
          seen.add(id);
          out.push(id);
          if (out.length >= 10) return out;
        }
      }
    }
    if (out.length === 0 && Array.isArray(lessonContext.entities)) {
      return filterValidAnatomyIds(lessonContext.entities, catalog, 10);
    }
    return out;
  };
  const coveredEntityIds = previousSlides.some((s) => s.entities.length > 0)
    ? collectEntityIds([previousSlides])
    : collectEntityIds([slides]);
  const coveredEntityLabels = coveredEntityIds.map((id) => humanizeEntityLabel(id, catalog));
  const allLessonEntityIds = collectEntityIds([previousSlides, slides]);
  const allLessonEntityLabels = allLessonEntityIds.map((id) => humanizeEntityLabel(id, catalog));

  const lines = [];
  if (lessonTitle) lines.push(`Lesson title: ${lessonTitle}`);
  if (rawIntent && rawIntent.toLowerCase() !== lessonTitle.toLowerCase()) {
    lines.push(`Initial lesson intent: ${rawIntent}`);
  }
  if (previousSlides.length > 0) {
    lines.push('Previous slides:');
    for (const s of previousSlides.slice(-6)) {
      const entTag = s.entityLabels.length > 0 ? ` [${s.entityLabels.slice(0, 4).join(', ')}]` : '';
      lines.push(`- ${s.number}. ${s.title}${entTag}`);
    }
  } else if (Array.isArray(existingSceneTitles) && existingSceneTitles.length > 0) {
    lines.push(`Existing lesson slides: ${existingSceneTitles.slice(0, 6).map((t) => cleanText(t, 48)).join(' | ')}`);
  }
  if (coveredEntityIds.length > 0) {
    lines.push(`Structures covered so far: ${coveredEntityIds.map((id, i) => `${coveredEntityLabels[i]} (${id})`).join(', ')}`);
  }
  if (followingSlideTitles.length > 0) lines.push(`Following slides: ${followingSlideTitles.join(' | ')}`);

  const joined = lines.join('\n');
  const cps = Array.from(joined);
  const promptSummary = cps.length <= 750 ? joined : `${cps.slice(0, 749).join('').trimEnd()}…`;
  const isVisualPathwayLesson = coveredEntityIds.some((id) => VISUAL_PATHWAY_ENTITY_SET.has(id))
    || /\b(?:retina|optic\s+chiasm|optic\s+radiation|visual\s+(?:pathway|system|cortex)|\bv1\b)\b/i.test(lessonTitle);

  return {
    lessonTitle,
    originalIntent: rawIntent,
    previousSlides,
    followingSlideTitles,
    coveredEntityIds,
    coveredEntityLabels,
    allLessonEntityIds,
    allLessonEntityLabels,
    isVisualPathwayLesson,
    promptSummary,
  };
}

function resolveGroundingSafe(grounding, catalog) {
  if (grounding && typeof grounding === 'object') return grounding;
  return catalog && typeof catalog === 'object' ? getDefaultAtlasGrounding(catalog) : null;
}

function findEarliestMentionIndex(textLower, phrases) {
  let best = Number.POSITIVE_INFINITY;
  const haystack = String(textLower ?? '');
  for (const raw of Array.isArray(phrases) ? phrases : []) {
    const p = String(raw ?? '').toLowerCase().trim();
    if (!p) continue;
    const escaped = p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const m = new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`).exec(haystack);
    if (m) {
      const idx = m.index + (m[0].startsWith(p[0]) ? 0 : 1);
      if (idx < best) best = idx;
    }
  }
  return best;
}

function resolveGroundedTargets(text, { snapshot, catalog, grounding }) {
  const activeGrounding = resolveGroundingSafe(grounding, catalog);
  const entitiesById = catalog?.entitiesById ?? null;
  const textLower = expandPluralVisualAreas(text).toLowerCase();
  const toEnt = (id) => ({ id, label: humanizeEntityLabel(id, catalog) });
  if (!activeGrounding) {
    const list = [];
    const seen = new Set();
    for (const item of resolveAtlasVocabulary(text, { snapshot, catalog, grounding, includeDefaultFallback: false })) {
      const id = item?.id;
      if (!id || id === 'layer.cortex' || id === 'layer.labels' || seen.has(id)) continue;
      if (entitiesById && !ownGet(entitiesById, id)) continue;
      seen.add(id);
      list.push(toEnt(id));
      if (list.length >= MAX_PLANNED_SLIDES) break;
    }
    return {
      specificEntities: list,
      specificUnits: list.map((ent, idx) => ({ label: ent.label, ids: [ent.id], sortPos: idx })),
      broadConcepts: [],
    };
  }

  const grounded = groundAtlasRequest(activeGrounding, text, { snapshot });
  const conceptById = new Map((activeGrounding.concepts ?? []).map((c) => [c.id, c]));
  const withKeywords = (c) => ({
    ...c,
    keywords: Array.isArray(c?.keywords) ? c.keywords : (conceptById.get(c?.id)?.keywords ?? []),
  });
  const rawSpecificIds = filterValidAnatomyIds(grounded?.specificEntityIds, catalog, 10);
  const matchedConcepts = (Array.isArray(grounded?.matchedConcepts) ? grounded.matchedConcepts : []).map(withKeywords);
  const matchedSpecificConcepts = matchedConcepts.filter((c) => Boolean(c?.isSpecific));
  const broadConcepts = matchedConcepts.filter((c) => !c?.isSpecific);

  const specificIds = [...new Set([
    ...rawSpecificIds,
    ...matchedSpecificConcepts.flatMap((c) => filterValidAnatomyIds(c?.entities, catalog, 10)),
  ])];

  const isCompare = detectComparisonPair(text);
  const specificUnits = [];
  const coveredByConcept = new Set();
  let order = 0;
  for (const concept of matchedSpecificConcepts) {
    const ids = filterValidAnatomyIds(concept?.entities, catalog, 6);
    if (ids.length === 0) continue;
    for (const id of ids) coveredByConcept.add(id);
    specificUnits.push({
      label: cleanText(concept.label || formatPairLabel(ids.map(toEnt)), 64),
      ids,
      sortPos: findEarliestMentionIndex(textLower, [...(concept.keywords ?? []), concept.label]),
      tieOrder: order++,
    });
  }
  for (const id of rawSpecificIds) {
    const label = humanizeEntityLabel(id, catalog);
    const shortId = id.replace(/^(?:region|tract|pathway|layer)\./, '');
    const gRec = activeGrounding.entityRecordById?.get?.(id);
    const aliases = gRec ? [...(gRec.strongAliasPhrases ?? []), ...(gRec.aliasPhrases ?? [])] : [];
    const mentionPos = findEarliestMentionIndex(textLower, [label, shortId, ...aliases]);
    if (coveredByConcept.has(id)) {
      const parentMulti = matchedSpecificConcepts.find((c) => Array.isArray(c?.entities) && c.entities.length > 1 && c.entities.includes(id));
      const parentKws = new Set((parentMulti?.keywords ?? []).map((kw) => String(kw ?? '').toLowerCase().trim()));
      const splitTokens = [label, shortId, ...aliases].filter((tok) => tok && !parentKws.has(String(tok).toLowerCase().trim()));
      if (!(isCompare && parentMulti && Number.isFinite(findEarliestMentionIndex(textLower, splitTokens)))) continue;
    }
    specificUnits.push({ label, ids: [id], sortPos: mentionPos, tieOrder: order++ });
  }
  specificUnits.sort((a, b) => (a.sortPos !== b.sortPos ? a.sortPos - b.sortPos : a.tieOrder - b.tieOrder));

  return {
    specificEntities: specificIds.slice(0, 10).map(toEnt),
    specificUnits: specificUnits.map(({ label, ids, sortPos }) => ({ label, ids, sortPos })),
    broadConcepts,
  };
}

function collectConnectedPathways(entityIds, catalog, maxCount = 3) {
  const inspectablesById = catalog?.inspectablesById;
  const entitiesById = catalog?.entitiesById;
  if (!inspectablesById || !entitiesById) return [];
  const baseSet = new Set(entityIds);
  const out = [];
  const seen = new Set();
  for (const id of entityIds) {
    const rec = ownGet(inspectablesById, id);
    if (!rec || !Array.isArray(rec.relationships)) continue;
    for (const rel of rec.relationships) {
      const target = rel?.target;
      if (typeof target !== 'string' || (!target.startsWith('tract.') && !target.startsWith('pathway.'))) continue;
      if (baseSet.has(target) || seen.has(target) || !ownGet(entitiesById, target)) continue;
      seen.add(target);
      out.push({ id: target, label: humanizeEntityLabel(target, catalog) });
      if (out.length >= maxCount) return out;
    }
  }
  return out;
}

function fitSlidesToCount(slides, requestedCount, { fallbackLabel = 'this topic', targetEntityIds = [], isVisualLesson = false, preferCombined = false } = {}) {
  const bounded = slides.slice(0, MAX_PLANNED_SLIDES);
  if (!requestedCount) return bounded;
  if (bounded.length >= requestedCount) {
    return requestedCount === 1 && preferCombined && bounded.length > 1
      ? [bounded[bounded.length - 1]]
      : bounded.slice(0, requestedCount);
  }
  const validTargets = Array.isArray(targetEntityIds) ? targetEntityIds.filter(Boolean).slice(0, 8) : [];
  const view = validTargets.length > 0 ? `Show bilateral ${validTargets.join(', ')}` : `Show ${fallbackLabel}`;
  const targetProp = validTargets.length > 0 ? { targetEntityIds: validTargets } : {};
  const extras = [
    {
      title: 'Hemisphere & Pathway Overview',
      viewPrompt: validTargets.length > 0 ? `Show both hemispheres for ${validTargets.join(', ')}` : `Show both hemispheres for ${fallbackLabel}`,
      ...targetProp,
      prompt: `Explain left vs right visibility and atlas coverage for ${fallbackLabel}.`,
      ambiguous: false,
    },
    isVisualLesson && validTargets.length === 0
      ? {
          title: 'Surrounding Tracts & Contours',
          viewPrompt: 'Show major visual association tracts and short-range tractography contours',
          prompt: `Describe visual association tracts and short-range tractography contours around ${fallbackLabel}, noting the modeled 50/50 tract direction assumption.`,
          ambiguous: false,
        }
      : {
          title: 'Spatial Context & Boundaries',
          viewPrompt: validTargets.length > 0 ? `${view} with cutaway` : view,
          ...targetProp,
          prompt: `Describe surrounding anatomical relationships and atlas template limits for ${fallbackLabel}.`,
          ambiguous: false,
        },
    {
      title: 'Real vs Schematic Summary',
      viewPrompt: view,
      ...targetProp,
      prompt: `Summarize which displayed components for ${fallbackLabel} come from atlas/template data vs schematic geometry, and note key limitations.`,
      ambiguous: false,
    },
    {
      title: 'Cutaway & Spatial Depth',
      viewPrompt: 'Set cutaway to 45',
      ...targetProp,
      prompt: `Describe what surrounding structures become clearer when inspecting internal depth around ${fallbackLabel}.`,
      ambiguous: false,
    },
  ];
  const padded = [...bounded];
  for (const extra of extras) {
    if (padded.length >= requestedCount) break;
    padded.push(extra);
  }
  return padded.slice(0, requestedCount);
}

function buildNetworkGroupSlides(concept, catalog, fallbackPrompt = '') {
  const validIds = filterValidAnatomyIds(concept?.entities, catalog, 10);
  const regions = validIds.filter((id) => id.startsWith('region.'));
  const tracts = validIds.filter((id) => id.startsWith('tract.') || id.startsWith('pathway.'));
  const name = cleanText(concept?.label || 'Network', 52);
  if (regions.length > 0 && tracts.length > 0) {
    const core = regions.slice(0, 4);
    const tractIds = tracts.slice(0, 4);
    const combined = [...core, ...tractIds.slice(0, 3)].slice(0, 8);
    return [
      { title: cleanText(`${name}: Key Regions`, 80), viewPrompt: `Show bilateral ${core.join(', ')}`, targetEntityIds: core, prompt: `Explain the core atlas regions in ${name}: ${core.map((id) => humanizeEntityLabel(id, catalog)).join(', ')}.`, ambiguous: false },
      { title: cleanText(`${name}: Connected Tracts`, 80), viewPrompt: `Show bilateral ${tractIds.join(', ')}`, targetEntityIds: tractIds, prompt: `Explain the tractography bundles in ${name}: ${tractIds.map((id) => humanizeEntityLabel(id, catalog)).join(', ')}, noting the modeled 50/50 direction assumption.`, ambiguous: false },
      { title: cleanText(`${name} Together`, 80), viewPrompt: `Show bilateral ${combined.join(', ')}`, targetEntityIds: combined, prompt: `Summarize how these regions and tracts sit together in ${name}.`, ambiguous: false },
    ];
  }
  const ordered = validIds.slice(0, 8);
  if (ordered.length <= 2) {
    return [{ title: cleanText(name, 80), viewPrompt: `Show bilateral ${ordered.join(', ')}`, targetEntityIds: ordered, prompt: fallbackPrompt || `Explain ${ordered.map((id) => humanizeEntityLabel(id, catalog)).join(', ')} in ${name}.`, ambiguous: false }];
  }
  const mid = Math.ceil(ordered.length / 2);
  const groupA = ordered.slice(0, mid).slice(0, 4);
  const groupB = ordered.slice(mid).slice(0, 4);
  return [
    { title: cleanText(`${name}: Core Regions`, 80), viewPrompt: `Show bilateral ${groupA.join(', ')}`, targetEntityIds: groupA, prompt: `Explain ${groupA.map((id) => humanizeEntityLabel(id, catalog)).join(', ')} within ${name}.`, ambiguous: false },
    { title: cleanText(`${name}: Neighboring Structures`, 80), viewPrompt: `Show bilateral ${groupB.join(', ')}`, targetEntityIds: groupB, prompt: `Explain ${groupB.map((id) => humanizeEntityLabel(id, catalog)).join(', ')} within ${name}.`, ambiguous: false },
    { title: cleanText(`${name} Together`, 80), viewPrompt: `Show bilateral ${ordered.join(', ')}`, targetEntityIds: ordered, prompt: `Summarize how these structures relate spatially in ${name}.`, ambiguous: false },
  ];
}

function buildHemisphereSlidesPlan({ focusLabel, focusIds, requestedCount, catalog, isVisualLesson }) {
  const hemiIdsRaw = focusIds.filter((id) => isHemisphericEntity(id, catalog));
  const hemiIds = hemiIdsRaw.length > 0 ? hemiIdsRaw : focusIds;
  const targetProp = (ids) => (ids.length > 0 ? { targetEntityIds: ids } : {});
  const slides = fitSlidesToCount([
    {
      title: cleanText(`Left Hemisphere: ${focusLabel}`, 80),
      viewPrompt: hemiIds.length > 0 ? `Show left ${hemiIds.join(', ')}` : 'Show left hemisphere',
      ...targetProp(hemiIds),
      prompt: `Explain what is visible on the left side for ${focusLabel}.`,
      ambiguous: false,
    },
    {
      title: cleanText(`Right Hemisphere: ${focusLabel}`, 80),
      viewPrompt: hemiIds.length > 0 ? `Show right ${hemiIds.join(', ')}` : 'Show right hemisphere',
      ...targetProp(hemiIds),
      prompt: `Explain what is visible on the right side for ${focusLabel}${hemiIds.includes('pathway.optic-radiation') ? ' (noting optic-radiation right-hemisphere mirroring)' : ''}.`,
      ambiguous: false,
    },
    {
      title: 'Left & Right Together',
      viewPrompt: focusIds.length > 0 ? `Show bilateral ${focusIds.join(', ')}` : 'Show both hemispheres',
      ...targetProp(focusIds),
      prompt: `Compare left and right symmetry and atlas representation limits for ${focusLabel}.`,
      ambiguous: false,
    },
  ], requestedCount ?? 3, { fallbackLabel: focusLabel, targetEntityIds: focusIds, isVisualLesson, preferCombined: true });
  return { lessonTitle: cleanText(`Left vs Right: ${focusLabel}`, 72), slides, ambiguous: false, source: 'deterministic' };
}

export function inferSlideScopeBudget({
  requestedCount = null,
  isSynthesis = false,
  isPathway = false,
  wantsVentralDorsal = false,
  isHemiComparison = false,
  isComparison = false,
  isInsert = false,
  specificEntities = [],
  isSingleSpecificUnit = false,
  broadConcepts = [],
  hasExplanatoryVerb = false,
  hasConnectedPathways = false,
  isAmbiguous = false,
} = {}) {
  if (requestedCount) return { idealSlides: requestedCount, maxSlides: requestedCount };
  if (isSynthesis) return { idealSlides: 1, maxSlides: 1 };
  if (isPathway) return { idealSlides: wantsVentralDorsal ? 4 : 3, maxSlides: wantsVentralDorsal ? 4 : 3 };
  if (isHemiComparison || (isComparison && specificEntities.length >= 2)) return { idealSlides: 3, maxSlides: 3 };
  if (isInsert) {
    if (specificEntities.length >= 2 && !isSingleSpecificUnit) {
      const count = Math.min(4, specificEntities.length);
      return { idealSlides: count, maxSlides: count };
    }
    return { idealSlides: 1, maxSlides: 2 };
  }
  if (isAmbiguous) return { idealSlides: 1, maxSlides: 1 };
  if (specificEntities.length >= 2 && !isSingleSpecificUnit) {
    const count = Math.min(MAX_PLANNED_SLIDES, specificEntities.length);
    return { idealSlides: count, maxSlides: count };
  }
  if (specificEntities.length > 0 && isSingleSpecificUnit) {
    if (hasExplanatoryVerb && hasConnectedPathways) return { idealSlides: 2, maxSlides: 3 };
    return { idealSlides: 1, maxSlides: hasExplanatoryVerb ? 2 : 1 };
  }
  if (broadConcepts.length > 0) return { idealSlides: 3, maxSlides: 3 };
  return { idealSlides: 1, maxSlides: 1 };
}

function detectHemisphereComparison(text) {
  const clean = stripCameraFromSidePhrases(String(text ?? ''));
  if (/\b(?:visual\s+fields?|hemifields?|hemianop(?:ia|sia)|quadrantanop(?:ia|sia)|neglect|weakness|paralysis|blindness|vision\s+loss|field\s+loss|maps?\s+to|projects?\s+to)\b/i.test(clean)) {
    return false;
  }
  return /\b(?:left(?:\s+(?:hemisphere|side))?\s+(?:vs\.?|versus|and|or|with|to|compared\s+(?:to|with))\s+(?:the\s+)?right|right(?:\s+(?:hemisphere|side))?\s+(?:vs\.?|versus|and|or|with|to|compared\s+(?:to|with))\s+(?:the\s+)?left|(?:both|the\s+two)\s+hemispheres?|compare\s+hemispheres?)\b/i.test(clean);
}

function detectPathwayJourney(text, { allowBareSignalFlow = true } = {}) {
  const clean = String(text ?? '');
  if (/\b(?:retina\s*(?:to|→|->)\s*v1|eye\s*(?:to|→|->)\s*(?:v1|cortex|brain)|visual\s+pathway|from\s+the\s+eye|visual\s+system\s+overview|ventral\s+and\s+dorsal|two[- ]stream)\b/i.test(clean)) {
    return true;
  }
  if (allowBareSignalFlow && /\bsignal\s+flow\b/i.test(clean)) return true;
  return /\bwalk\s*(?:me\s*)?through\b/i.test(clean)
    && /\b(?:visual\s+(?:pathway|system|stream|cortex)|eye|retina|optic|chiasm|lgn|radiation|v1|v2|v3)\b/i.test(clean);
}

function detectComparisonPair(text) {
  return /\b(?:compare|comparing|compared|contrast|versus|vs\.?|differences?\s+between|similarit(?:y|ies)\s+between)\b/i.test(String(text ?? ''));
}

function detectLikelyOutOfCatalogWalkthrough(text, hasMatchedTargets) {
  if (hasMatchedTargets) return false;
  return /\b(?:walk\s*(?:me\s*)?through|explain|explore|show|compare|tell\s+me\s+about)\b/i.test(text)
    && !/\b(?:visual|overview|summary|cutaway|opacity|pause|play|reset|zoom|orbit|left|right|ventral|dorsal|retina|optic|chiasm|lgn|v1|v2|v3|ilf|ifof|swm|cortex|memory|face|pathway|hemisphere|brain|tract|contour|broca|language|motor|auditory)\b/i.test(text);
}

function sanitizeOneSidedPlanSlides(plan, catalog) {
  if (!plan || !Array.isArray(plan.slides)) return plan;
  const ENTITY_ID_RE = /\b(?:layer|region|tract|pathway)\.[a-z0-9-]+\b/gi;
  const slides = plan.slides.map((slide) => {
    const vp = String(slide?.viewPrompt ?? '');
    if (!/^Show\s+(left|right)\b/i.test(vp)) return slide;
    const vpIds = [...new Set([...vp.matchAll(ENTITY_ID_RE)].map((m) => m[0].toLowerCase()))];
    const targetIds = Array.isArray(slide.targetEntityIds) ? slide.targetEntityIds : null;
    const removeIds = vpIds.some((id) => isHemisphericEntity(id, catalog))
      ? vpIds.filter((id) => !isHemisphericEntity(id, catalog))
      : [];
    let nextVp = vp;
    for (const badId of removeIds) {
      const esc = badId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      nextVp = nextVp
        .replace(new RegExp(`\\b${esc}\\s*(?:,\\s*(?:and\\s+)?|\\s+\\band\\b\\s+)`, 'gi'), '')
        .replace(new RegExp(`\\s*,\\s*${esc}(?=\\s*(?:,|\\band\\b|$))`, 'gi'), '')
        .replace(new RegExp(`\\s+\\band\\b\\s+${esc}\\b`, 'gi'), '')
        .replace(new RegExp(`\\b${esc}\\b`, 'gi'), '');
    }
    nextVp = nextVp.replace(/\s+,/g, ',').replace(/,\s*,+/g, ', ').replace(/,\s*$/g, '').replace(/\s{2,}/g, ' ').trim();
    const nextTargets = targetIds && targetIds.some((id) => isHemisphericEntity(id, catalog))
      ? targetIds.filter((id) => isHemisphericEntity(id, catalog))
      : targetIds;
    const targetsChanged = Boolean(nextTargets && targetIds && nextTargets.length !== targetIds.length);
    return nextVp === vp && !targetsChanged
      ? slide
      : { ...slide, viewPrompt: nextVp, ...(targetsChanged ? { targetEntityIds: nextTargets } : {}) };
  });
  return { ...plan, slides };
}

/**
 * Deterministically decomposes a prompt into 1–5 focused, bilateral-by-default
 * slides for Built-in instant mode (no LLM weights loaded).
 */
export function planSlidesDeterministically(args = {}) {
  return sanitizeOneSidedPlanSlides(planSlidesDeterministicallyCore(args), args.catalog ?? null);
}

function planSlidesDeterministicallyCore({
  userPrompt,
  mode = 'new-lesson',
  snapshot = null,
  catalog = null,
  grounding = null,
  existingSceneTitles = [],
  lessonContext = null,
  originalIntent = '',
} = {}) {
  const cleanPrompt = cleanText(userPrompt, 400);
  const requestedCount = parseRequestedSlideCount(cleanPrompt);
  const isInsert = mode === 'insert-slides';
  const lessonOutline = buildLessonOutlineContext(lessonContext, { originalIntent, catalog, existingSceneTitles });

  if (!cleanPrompt) {
    return {
      lessonTitle: 'Visual System Exploration',
      slides: [{ title: 'Current Atlas View', viewPrompt: '', prompt: 'Describe the structures currently visible in the 3D atlas and note real vs schematic assumptions.', ambiguous: false }],
      ambiguous: false,
      source: 'deterministic',
    };
  }

  if (UNSUPPORTED_STRUCTURE_RE.test(cleanPrompt)) {
    return {
      lessonTitle: 'Atlas Coverage Exploration',
      slides: [{
        title: 'Atlas Coverage & Closest View',
        viewPrompt: '',
        prompt: `Keep the closest grounded Atlas view for: "${cleanText(cleanPrompt, 140)}". Explain honestly that this term is not in the Brain Atlas catalog, describe what visual-system structures are actually shown, and suggest related atlas structures.`,
        ambiguous: true,
      }],
      ambiguous: true,
      explicitUnsupported: true,
      source: 'deterministic',
    };
  }

  const { specificEntities, specificUnits, broadConcepts } = resolveGroundedTargets(cleanPrompt, {
    snapshot, catalog, grounding,
  });
  const hasCoveredLessonEntities = Boolean(isInsert && lessonOutline && lessonOutline.coveredEntityIds.length > 0);
  const isSynthesis = detectLessonSynthesisRequest(cleanPrompt);

  // 0. Insert-mode synthesis ("show it all together", "recap", "big picture").
  if (hasCoveredLessonEntities && isSynthesis) {
    const useAll = HOLISTIC_SYNTHESIS_RE.test(cleanPrompt) && !PARTIAL_SYNTHESIS_RE.test(cleanPrompt) && lessonOutline.allLessonEntityIds.length > 0;
    const lessonIds = (useAll ? lessonOutline.allLessonEntityIds : lessonOutline.coveredEntityIds).slice(0, 8);
    const lessonSet = new Set(lessonIds);
    const extraGroups = [
      ...specificUnits.map((u) => u.ids.filter((id) => !lessonSet.has(id))).filter((ids) => ids.length > 0),
      ...broadConcepts.map((c) => filterValidAnatomyIds(c?.entities, catalog, 6).filter((id) => !lessonSet.has(id)).slice(0, 4)).filter((ids) => ids.length > 0),
    ];
    const targetIds = extraGroups.length > 0 ? mergeTopicIds([lessonIds, ...extraGroups], 8) : lessonIds;
    const labels = targetIds.map((id) => humanizeEntityLabel(id, catalog));
    const titleBase = labels.length >= 2 ? `${labels[0]} & ${labels[1]} Together` : `${labels[0] || 'Lesson'} Together`;
    const slide = {
      title: cleanText(titleBase, 80),
      viewPrompt: `Show bilateral ${targetIds.join(', ')}`,
      targetEntityIds: targetIds,
      prompt: cleanText(`Combine and summarize the structures in "${lessonOutline.lessonTitle || 'this lesson'}": ${labels.join(', ')}. Explain how they sit together anatomically and note real template vs modeled tract assumptions.`, 300),
      ambiguous: false,
    };
    return {
      lessonTitle: cleanText(lessonOutline.lessonTitle || slide.title, 72),
      slides: fitSlidesToCount([slide], requestedCount ?? 1, {
        fallbackLabel: labels.slice(0, 2).join(' and ') || 'this lesson',
        targetEntityIds: targetIds,
        isVisualLesson: lessonOutline.isVisualPathwayLesson,
      }),
      ambiguous: false,
      isSynthesis: true,
      source: 'deterministic',
    };
  }

  const isHemiComparison = detectHemisphereComparison(cleanPrompt);

  // 0b. Insert-mode active-lesson anchoring when no new catalog structure is named.
  if (
    hasCoveredLessonEntities
    && specificEntities.length === 0
    && broadConcepts.length === 0
    && !detectPathwayJourney(cleanPrompt, { allowBareSignalFlow: false })
  ) {
    const targetIds = lessonOutline.coveredEntityIds.slice(0, 8);
    const labels = lessonOutline.coveredEntityLabels.slice(0, 8);
    if (isHemiComparison) {
      return buildHemisphereSlidesPlan({
        focusLabel: labels.length >= 2 ? `${labels[0]} & ${labels[1]}` : (labels[0] || lessonOutline.lessonTitle || 'Lesson Structures'),
        focusIds: targetIds,
        requestedCount,
        catalog,
        isVisualLesson: lessonOutline.isVisualPathwayLesson,
      });
    }
    const titleLabel = labels.length >= 2 ? `${labels[0]} & ${labels[1]} View` : (labels[0] ? `${labels[0]} View` : 'Follow-Up View');
    const slide = {
      title: cleanText(titleLabel, 80),
      viewPrompt: CONTROL_TWEAK_RE.test(cleanPrompt) ? cleanText(cleanPrompt, 200) : `Show bilateral ${targetIds.join(', ')}`,
      targetEntityIds: targetIds,
      prompt: cleanText(`${cleanPrompt} Focus on the structures covered in "${lessonOutline.lessonTitle || 'this lesson'}": ${labels.join(', ')}.`, 300),
      ambiguous: false,
    };
    return {
      lessonTitle: cleanText(lessonOutline.lessonTitle || titleLabel, 72),
      slides: fitSlidesToCount([slide], requestedCount ?? 1, {
        fallbackLabel: labels.slice(0, 2).join(' and ') || 'this lesson',
        targetEntityIds: targetIds,
        isVisualLesson: lessonOutline.isVisualPathwayLesson,
      }),
      ambiguous: false,
      source: 'deterministic',
    };
  }

  // 1. Pathway / journey walkthroughs.
  if (detectPathwayJourney(cleanPrompt, { allowBareSignalFlow: !(hasCoveredLessonEntities && !lessonOutline.isVisualPathwayLesson) })) {
    const wantsVentralDorsal = /\b(?:ventral|dorsal|stream|cortex|overview|full)\b/i.test(cleanPrompt);
    const baseStages = wantsVentralDorsal ? PATHWAY_STAGES : PATHWAY_STAGES.slice(0, 3);
    return {
      lessonTitle: wantsVentralDorsal ? 'Retina to Cortical Visual Streams' : 'Retina to V1 Pathway',
      slides: fitSlidesToCount(baseStages, requestedCount ?? baseStages.length, { fallbackLabel: 'the visual pathway', isVisualLesson: true })
        .map((s) => ({ title: s.title, viewPrompt: s.viewPrompt, prompt: s.prompt, ambiguous: false })),
      ambiguous: false,
      source: 'deterministic',
    };
  }

  // 2. Explicit Left vs Right hemisphere comparison.
  if (isHemiComparison) {
    const focusIds = specificEntities.length > 0
      ? specificEntities.map((e) => e.id).slice(0, 8)
      : filterValidAnatomyIds(broadConcepts[0]?.entities, catalog, 8);
    const focusLabel = specificEntities.length > 0
      ? formatPairLabel(specificEntities)
      : cleanText(broadConcepts[0]?.label || 'Visual System', 52);
    return buildHemisphereSlidesPlan({
      focusLabel,
      focusIds,
      requestedCount,
      catalog,
      isVisualLesson: focusIds.length === 0 || focusIds.some((id) => VISUAL_PATHWAY_ENTITY_SET.has(id)),
    });
  }

  const isComparison = detectComparisonPair(cleanPrompt);
  const lowerPrompt = cleanPrompt.toLowerCase();
  const usedSpecIds = new Set(specificUnits.flatMap((u) => u.ids));
  const topics = [
    ...specificUnits.map((u, idx) => ({ label: u.label, ids: u.ids, sortPos: u.sortPos, tie: idx })),
    ...broadConcepts.map((c, idx) => {
      const fresh = filterValidAnatomyIds(c?.entities, catalog, 8).filter((id) => !usedSpecIds.has(id)).slice(0, 4);
      const ids = fresh.length > 0 ? fresh : filterValidAnatomyIds(c?.entities, catalog, 4);
      return {
        label: cleanText(c?.label || 'Atlas Network', 52),
        ids,
        sortPos: findEarliestMentionIndex(lowerPrompt, [...(c?.keywords ?? []), c?.label]),
        tie: specificUnits.length + idx,
      };
    }).filter((t) => t.ids.length > 0),
  ].sort((a, b) => (a.sortPos !== b.sortPos ? a.sortPos - b.sortPos : a.tie - b.tie));

  // 3. Explicit comparison or multi-topic request (2+ topics).
  if (topics.length >= 2) {
    const shortA = shortenTopicTitle(topics[0].label);
    const shortB = shortenTopicTitle(topics[1].label);
    const makeSingle = (t) => ({
      title: cleanText(t.label, 80),
      viewPrompt: `Show bilateral ${t.ids.join(', ')}`,
      targetEntityIds: t.ids,
      prompt: `Explain the role and atlas fidelity limits of ${t.label} (${t.ids.join(', ')}).`,
      ambiguous: false,
    });
    const combinedIds = mergeTopicIds(topics.map((t) => t.ids), 8);
    const summary = topics.length <= 2
      ? `${shortA} & ${shortB}`
      : `${topics.slice(0, -1).map((t) => shortenTopicTitle(t.label)).join(', ')} & ${shortenTopicTitle(topics[topics.length - 1].label)}`;
    const combinedSlide = {
      title: cleanText(isComparison ? `Comparing ${summary}` : `${summary} Together`, 80),
      viewPrompt: `Show bilateral ${combinedIds.join(', ')}`,
      targetEntityIds: combinedIds,
      prompt: `${isComparison ? 'Compare' : 'Summarize'} the positions, roles, and atlas fidelity limits of ${topics.map((t) => t.label).join(', ')}.`,
      ambiguous: false,
    };
    const shouldAddCombined = isComparison || (topics.length === 2 && broadConcepts.length > 0);
    const baseSlides = requestedCount === 1
      ? [combinedSlide]
      : (shouldAddCombined && topics.length < MAX_PLANNED_SLIDES
          ? [...topics.map(makeSingle), combinedSlide]
          : topics.slice(0, MAX_PLANNED_SLIDES).map(makeSingle));
    const count = requestedCount ?? Math.min(MAX_PLANNED_SLIDES, baseSlides.length);
    return {
      lessonTitle: cleanText(topics.length > 2 ? `${shortA} & ${shortB} Networks` : (isComparison ? `${shortA} vs ${shortB}` : `${shortA} & ${shortB}`), 72),
      slides: fitSlidesToCount(baseSlides, count, {
        fallbackLabel: `${shortA} and ${shortB}`,
        targetEntityIds: combinedIds,
        isVisualLesson: combinedIds.some((id) => VISUAL_PATHWAY_ENTITY_SET.has(id)),
        preferCombined: true,
      }),
      ambiguous: false,
      source: 'deterministic',
    };
  }

  // 4. Single specific structure or specific concept (e.g. Broca's area = Areas 44 & 45).
  if (specificEntities.length > 0 && broadConcepts.length === 0 && specificUnits.length === 1) {
    const unitIds = specificEntities.map((e) => e.id);
    const unitLabel = formatPairLabel(specificEntities);
    const sideWord = extractDirectShowSide(cleanPrompt);
    const connectedPathways = collectConnectedPathways(unitIds, catalog, 2);
    const slide1 = {
      title: cleanText(unitLabel, 80),
      viewPrompt: `Show ${sideWord} ${unitIds.join(', ')}`,
      targetEntityIds: unitIds,
      prompt: cleanText(`Explain ${unitLabel} (${unitIds.join(', ')}), its anatomical location, and atlas template fidelity limits.`, 300),
      ambiguous: false,
    };
    if (!isInsert && !requestedCount && EXPLANATORY_VERB_RE.test(cleanPrompt) && connectedPathways.length > 0) {
      const connIds = [...unitIds, ...connectedPathways.map((p) => p.id)];
      const connLabel = connectedPathways.map((p) => p.label).join(' & ');
      return {
        lessonTitle: cleanText(unitLabel, 72),
        slides: [slide1, {
          title: cleanText(`Connected Pathways: ${connLabel}`, 80),
          viewPrompt: `Show ${sideWord} ${connIds.join(', ')}`,
          targetEntityIds: connIds,
          prompt: cleanText(`Explain how ${connLabel} relate spatially to ${unitLabel}, noting qualified endpoint proximity and modeled 50/50 tract direction.`, 300),
          ambiguous: false,
        }],
        ambiguous: false,
        source: 'deterministic',
      };
    }
    return {
      lessonTitle: cleanText(isInsert ? `${unitLabel} Slide` : `${unitLabel} Exploration`, 72),
      slides: fitSlidesToCount([slide1], requestedCount ?? 1, {
        fallbackLabel: unitLabel,
        targetEntityIds: unitIds,
        isVisualLesson: unitIds.some((id) => VISUAL_PATHWAY_ENTITY_SET.has(id)),
      }),
      ambiguous: false,
      source: 'deterministic',
    };
  }

  // 5. Single broad network concept.
  if (broadConcepts.length > 0) {
    const primary = broadConcepts[0];
    const conceptIds = filterValidAnatomyIds(primary?.entities, catalog, 8);
    const grouped = buildNetworkGroupSlides(primary, catalog, cleanPrompt);
    return {
      lessonTitle: cleanText(primary.label || 'Atlas Network Exploration', 72),
      slides: fitSlidesToCount(grouped, requestedCount ?? grouped.length, {
        fallbackLabel: primary.label || 'this network',
        targetEntityIds: conceptIds,
        isVisualLesson: conceptIds.some((id) => VISUAL_PATHWAY_ENTITY_SET.has(id)),
      }),
      ambiguous: false,
      source: 'deterministic',
    };
  }

  // 6. General, out-of-catalog, or short unclear request -> honest best-effort draft.
  const isOutOfCatalog = detectLikelyOutOfCatalogWalkthrough(cleanPrompt, false);
  const isVeryShortUnclear = isOutOfCatalog || (
    cleanPrompt.split(/\s+/).length <= 3
    && !/\b(?:overview|summary|cutaway|opacity|pause|play|reset|zoom|orbit|left|right|ventral|dorsal|retina|optic|chiasm|lgn|v1|v2|v3|ilf|ifof|swm|cortex|memory|face|broca|language)\b/i.test(cleanPrompt)
  );
  const existingNote = existingSceneTitles.length > 0 ? ` Existing slides include: ${existingSceneTitles.slice(0, 4).join(', ')}.` : '';
  return {
    lessonTitle: isVeryShortUnclear ? 'Atlas Coverage Exploration' : 'Atlas Visual Exploration',
    slides: fitSlidesToCount([{
      title: isVeryShortUnclear ? 'Best-Effort Atlas View' : 'Visual System View',
      viewPrompt: isVeryShortUnclear ? '' : cleanText(cleanPrompt, 200),
      prompt: isVeryShortUnclear
        ? `Keep the closest grounded Atlas view for "${cleanText(cleanPrompt, 140)}". Explain honestly that this request is outside the Brain Atlas visual-system catalog or ambiguous, summarize what is currently shown, and note real vs schematic assumptions.${existingNote}`
        : `${cleanText(cleanPrompt, 260)}${existingNote}`,
      ambiguous: isVeryShortUnclear,
    }], requestedCount ?? 1, { fallbackLabel: 'the visual system', isVisualLesson: !isVeryShortUnclear }),
    ambiguous: isVeryShortUnclear,
    source: 'deterministic',
  };
}

function extractBalancedJsonObject(raw) {
  let text = String(raw ?? '').trim();
  const fenceMatch = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  if (fenceMatch) text = fenceMatch[1].trim();
  const start = text.indexOf('{');
  if (start === -1) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{') depth += 1;
    else if (ch === '}' && --depth === 0) return text.slice(start, i + 1);
  }
  return null;
}

function referencesLessonCoverage(text, lessonOutline) {
  if (!lessonOutline) return false;
  const lower = String(text ?? '').toLowerCase();
  for (const id of lessonOutline.coveredEntityIds ?? []) if (lower.includes(id.toLowerCase())) return true;
  for (const label of lessonOutline.coveredEntityLabels ?? []) {
    const clean = label.toLowerCase().trim();
    if (clean.length >= 2 && lower.includes(clean)) return true;
    if (tokenizeTitleWords(label).some((tok) => tok.length >= 3 && !ALLOWED_TITLE_WORDS.has(tok) && lower.includes(tok))) return true;
  }
  return tokenizeTitleWords(lessonOutline.lessonTitle).some((tok) => tok.length >= 3 && !ALLOWED_TITLE_WORDS.has(tok) && lower.includes(tok));
}

/**
 * Parses and validates an LLM-emitted slide plan JSON string with minimal
 * hard safety/honesty guards, falling back to `fallback` on invalid output.
 */
export function parseSlidePlanJson(
  rawText,
  { fallback, userPrompt = '', catalog = null, maxSlides = MAX_PLANNED_SLIDES, lessonOutline = null, mode = 'new-lesson' } = {},
) {
  const jsonSlice = extractBalancedJsonObject(rawText);
  if (!jsonSlice) return fallback;
  let parsed;
  try {
    parsed = JSON.parse(jsonSlice);
  } catch {
    return fallback;
  }
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.slides)) return fallback;

  const effectiveMaxSlides = Math.max(1, Math.min(MAX_PLANNED_SLIDES, maxSlides));
  const cleanedSlides = [];
  for (const item of parsed.slides) {
    if (!item || typeof item !== 'object') continue;
    const rawTitle = cleanText(item.title, 80);
    const prompt = cleanText(item.prompt, 300);
    if (!rawTitle || !prompt) continue;
    const title = titleEchoesUserPrompt(rawTitle, userPrompt, catalog)
      ? (fallback?.slides?.[cleanedSlides.length]?.title || `Visual System Slide ${cleanedSlides.length + 1}`)
      : rawTitle;
    const viewPrompt = typeof item.viewPrompt === 'string' && item.viewPrompt.trim() ? cleanText(item.viewPrompt, 200) : prompt;
    cleanedSlides.push({ title, viewPrompt, prompt, ambiguous: Boolean(item.ambiguous) });
    if (cleanedSlides.length >= effectiveMaxSlides) break;
  }
  if (cleanedSlides.length === 0) return fallback;

  const rawLessonTitle = cleanText(parsed.lessonTitle, 72);
  const lessonTitle = (!rawLessonTitle || titleEchoesUserPrompt(rawLessonTitle, userPrompt, catalog))
    ? fallback.lessonTitle
    : rawLessonTitle;
  const ambiguous = cleanedSlides.some((s) => s.ambiguous);

  const modelCombined = `${rawLessonTitle} ${cleanedSlides.map((s) => `${s.title} ${s.viewPrompt} ${s.prompt}`).join(' ')}`.toLowerCase();
  const modelIntroducesVisualPathway = /\b(?:retina|optic\s+chiasm|optic\s+radiation|visual\s+(?:system|pathway)|\bv1\b)\b/.test(modelCombined);
  const promptMentionsVisualPathway = /\b(?:retina|optic\s+chiasm|optic\s+radiation|visual\s+(?:system|pathway)|\bv1\b)\b/.test(String(userPrompt ?? '').toLowerCase());

  // 1. Preserve explicit unsupported terms and block pathway hallucinations on ambiguous fallbacks.
  if (fallback?.explicitUnsupported === true && !ambiguous) return fallback;
  if (fallback?.ambiguous === true && !ambiguous && modelIntroducesVisualPathway) return fallback;

  // 2. Block visual-pathway drift on non-visual lesson inserts and non-pathway fallbacks.
  if (
    mode === 'insert-slides'
    && lessonOutline
    && lessonOutline.coveredEntityIds.length > 0
    && !lessonOutline.isVisualPathwayLesson
    && !promptMentionsVisualPathway
    && modelIntroducesVisualPathway
    && !referencesLessonCoverage(modelCombined, lessonOutline)
  ) {
    return fallback;
  }
  if (fallback?.source === 'deterministic' && Array.isArray(fallback.slides) && fallback.slides.length > 0) {
    const fbCombined = `${fallback.lessonTitle} ${fallback.slides.map((s) => `${s.title} ${s.prompt}`).join(' ')}`.toLowerCase();
    const fbTargetsVisual = /\b(?:retina|optic\s+chiasm|optic\s+radiation|primary\s+visual|\bv1\b)\b/.test(fbCombined);
    if (!fbTargetsVisual && modelIntroducesVisualPathway) {
      const fbEntityTokens = new Set(fallback.slides.flatMap((s) => tokenizeTitleWords(s.title)).filter((tok) => !ALLOWED_TITLE_WORDS.has(tok)));
      const mentionsTarget = [...fbEntityTokens].some((tok) => modelCombined.includes(tok)) || referencesLessonCoverage(modelCombined, lessonOutline);
      if (fbEntityTokens.size > 0 && !mentionsTarget) return fallback;
    }
  }

  // 3. Anchor synthesis viewPrompt & targetEntityIds to covered lesson entities.
  if (fallback?.isSynthesis && lessonOutline?.coveredEntityIds?.length > 0) {
    const anchored = fallback.slides?.[0];
    if (anchored?.viewPrompt && cleanedSlides.length >= 1) {
      if (!referencesLessonCoverage(cleanedSlides[0].viewPrompt, lessonOutline)) {
        cleanedSlides[0].viewPrompt = anchored.viewPrompt;
      }
      if (Array.isArray(anchored.targetEntityIds)) {
        cleanedSlides[0].targetEntityIds = anchored.targetEntityIds;
      }
    }
  }

  return sanitizeOneSidedPlanSlides({
    lessonTitle,
    slides: cleanedSlides,
    ambiguous,
    source: 'llm',
    isSynthesis: Boolean(fallback?.isSynthesis),
  }, catalog);
}

/**
 * Asks the loaded local LLM (in a fresh, compact context) to estimate how many
 * slides (1–5, or capped to the user's explicit count) a request needs and what
 * prompt builds each slide. Falls back to `planSlidesDeterministically` on error.
 */
export async function planSlidesWithLlm({
  llm,
  userPrompt,
  mode = 'new-lesson',
  snapshot = null,
  catalog = null,
  grounding = null,
  existingSceneTitles = [],
  lessonContext = null,
  originalIntent = '',
  signal,
} = {}) {
  const lessonOutline = buildLessonOutlineContext(lessonContext, { originalIntent, catalog, existingSceneTitles });
  const fallback = planSlidesDeterministically({
    userPrompt, mode, snapshot, catalog, grounding, existingSceneTitles, lessonContext, originalIntent,
  });
  if (!llm || typeof llm.chat !== 'function' || llm.isDeterministic) return fallback;
  if (signal?.aborted) throw Object.assign(new Error('Slide planning aborted.'), { name: 'AbortError' });

  const requestedCount = parseRequestedSlideCount(cleanText(userPrompt, 400));
  const maxSlides = requestedCount ?? MAX_PLANNED_SLIDES;
  const isInsert = mode === 'insert-slides';

  let domainLine = '';
  if (!isInsert || !lessonOutline) {
    const activeGrounding = resolveGroundingSafe(grounding, catalog);
    const matched = activeGrounding ? groundAtlasRequest(activeGrounding, cleanText(userPrompt, 350), { snapshot })?.matchedConcepts ?? [] : [];
    const conceptNames = matched.slice(0, 6).map((c) => c.label).filter(Boolean);
    domainLine = conceptNames.length > 0 ? `Matched atlas concepts: ${conceptNames.join(', ')}.` : `Available atlas domains: ${CROSS_DOMAIN_TOPIC_HINT}.`;
  }

  const systemLines = [
    'You plan short interactive 3D Brain Atlas lesson slides.',
    'Return ONLY valid JSON with keys: {"lessonTitle": string, "slides": [{"title": string, "viewPrompt": string, "prompt": string}]}.',
    `Choose 1 to ${maxSlides} slide${maxSlides === 1 ? '' : 's'} matching the request scope. Use the fewest slides needed (never pad to 5).`,
    'Scope guide: 1 slide for a single view/summary/synthesis; 2 slides for one region + its connected pathways or 2 structures; 3 slides for a comparison, network, or 3-stage pathway; 4-5 only for full multi-stage pathways or explicit user slide counts.',
    'Do not invent non-atlas structures; if a request is ambiguous or outside the Brain Atlas catalog, emit 1 honest best-effort slide explaining what the atlas actually covers.',
  ];
  if (isInsert && lessonOutline) {
    systemLines.push('Stay strictly on the existing lesson topic and structures unless the user explicitly asks to switch topics. For "show it all together" or recap requests, emit 1 synthesis slide combining the structures from previous slides.');
  }
  if (domainLine) systemLines.push(domainLine);

  const contextSuffix = lessonOutline?.promptSummary
    ? `\n${lessonOutline.promptSummary}`
    : (existingSceneTitles.length > 0 ? `\nExisting lesson slides: ${existingSceneTitles.slice(0, 6).map((t) => cleanText(t, 48)).join(' | ')}` : '');
  const userMsg = `${isInsert ? 'Insert slide(s) after current slide for' : 'Create a draft lesson for'}: ${cleanText(userPrompt, 350)}${contextSuffix}`;

  try {
    let raw = '';
    const stream = llm.chat(
      [{ role: 'system', content: systemLines.join('\n') }, { role: 'user', content: userMsg }],
      { maxTokens: 280, temperature: 0.1, enableThinking: false, signal },
    );
    for await (const chunk of stream) {
      if (signal?.aborted) throw Object.assign(new Error('Slide planning aborted.'), { name: 'AbortError' });
      if (typeof chunk?.delta === 'string' && chunk.delta) raw += chunk.delta;
    }
    return parseSlidePlanJson(raw, { fallback, userPrompt, catalog, maxSlides, lessonOutline, mode });
  } catch (err) {
    if (isAbortError(err, signal)) throw err;
    return fallback;
  }
}
