/**
 * Pure, DOM-free multi-slide lesson planner for Brain Atlas Local AI mode.
 *
 * Passes compact lesson context and matched atlas concepts to the loaded local
 * LLM so the model estimates the slide count (1–5) and drafts each slide plan
 * in a fresh context. Keeps only hard safety/honesty checks and a minimal
 * 1-slide fallback for invalid JSON, explicit unsupported terms, or drift.
 *
 * Zero DOM, storage, Three.js, network, or `runtime.js` imports.
 */

import { ownGet } from '../shared/utils.js';
import { isAbortError } from './abort.js';
import { getDefaultAtlasGrounding, groundAtlasRequest } from './atlas-grounding.js';

export const MAX_PLANNED_SLIDES = 5;
export const PLACEHOLDER_PROSE_PREFIX = 'Drafting this slide locally…';

const NUMBER_WORDS = new Map([
  ['one', 1], ['two', 2], ['three', 3], ['four', 4], ['five', 5],
  ['six', 6], ['seven', 7], ['eight', 8], ['nine', 9], ['ten', 10],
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
const VISUAL_PATHWAY_ENTITY_SET = new Set(['pathway.anterior', 'pathway.optic-radiation', 'region.lgn', 'region.v1']);
const UNSUPPORTED_STRUCTURE_RE = /\b(?:unicorn|dragon|telepathy|chakra|soul|aura|magic|zodiac|third\s+eye|midi-?chlorian|flubber|krypton)\b/i;
const SYNTHESIS_REQUEST_RE = /\b(?:(?:show|put|bring|tie|view|see)\s+(?:it\s+|them\s+|everything\s+)?(?:all\s+)?together|all\s+together|combined\s+(?:view|slide|overview)|big\s+picture|full\s+picture|recap|summary\s+(?:slide|scene)|summari[sz]e\s+(?:everything|the\s+lesson|previous\s+slides|all(?:\s+of\s+(?:it|them))?)|combine\s+(?:them|everything|all|previous\s+slides))\b/i;
const SINGULAR_SLIDE_RE = /\b(?:a|an|single|one\s+more)\s+(?:new\s+|summary\s+|overview\s+|recap\s+|combined\s+|follow[- ]?up\s+)?(?:slide|scene)\b/i;
const DISTRIBUTIVE_SLIDE_RE = /\b(?:for\s+each|each\s+of|every|per\s+(?:region|structure|area|tract|pathway|stage|hemisphere))\b/i;
const CROSS_DOMAIN_TOPIC_HINT = 'Visual pathways, Face perception, Memory/Hippocampus, Language/Broca, Auditory, Motor, Somatosensory, Emotion/Limbic, Executive, Cerebellum';

function cleanText(raw, maxLen = 200) {
  const cleaned = String(raw ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  const cps = Array.from(cleaned);
  return cps.length <= maxLen ? cleaned : `${cps.slice(0, Math.max(0, maxLen - 1)).join('').trimEnd()}…`;
}

function tokenizeTitleWords(text) {
  return String(text ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(/\s+/)
    .filter((tok) => tok && !STOP_WORDS.has(tok) && (/[^\x00-\x7f]/.test(tok) || tok.length >= 2));
}

function buildAllowedTitleWordSet(catalog) {
  const allowed = new Set(ALLOWED_TITLE_WORDS);
  for (const [id, meta] of Object.entries(catalog?.entitiesById ?? {})) {
    for (const tok of tokenizeTitleWords(id)) allowed.add(tok);
    if (typeof meta?.label === 'string') for (const tok of tokenizeTitleWords(meta.label)) allowed.add(tok);
  }
  return allowed;
}

function titleEchoesUserPrompt(candidateTitle, userPrompt, catalog) {
  const cleanPrompt = String(userPrompt ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const cleanTitle = String(candidateTitle ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  if (!cleanPrompt || !cleanTitle) return false;
  const candRuns = String(candidateTitle ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '').replace(/[\x00-\x7f]+/g, ' ').trim().split(/\s+/).filter(Boolean);
  const promptCompact = String(userPrompt ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
  if (promptCompact && candRuns.some((run) => (run.length === 1 ? promptCompact.includes(run) : Array.from({ length: run.length - 1 }, (_, i) => promptCompact.includes(run.slice(i, i + 2))).some(Boolean)))) {
    return true;
  }
  const allowedWords = buildAllowedTitleWordSet(catalog);
  const promptTokens = new Set(tokenizeTitleWords(cleanPrompt));
  return tokenizeTitleWords(cleanTitle).some((tok) => promptTokens.has(tok) && !allowedWords.has(tok));
}

function humanizeEntityLabel(id, catalog = null) {
  const meta = catalog?.entitiesById ? ownGet(catalog.entitiesById, id) : null;
  if (meta && typeof meta.label === 'string' && meta.label.trim()) return cleanText(meta.label.replace(/\s*\([^)]*\)\s*/g, ' '), 48);
  return String(id ?? '').replace(/^(?:region|tract|pathway|layer)\./, '').split('-').filter(Boolean)
    .map((part) => (part.length <= 3 ? part.toUpperCase() : part[0].toUpperCase() + part.slice(1))).join(' ');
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

function parseRequestedSlideCount(prompt) {
  const text = String(prompt ?? '').toLowerCase();
  const isDistributive = DISTRIBUTIVE_SLIDE_RE.test(text);
  const digitMatch = /\b(\d{1,2})\s*[- ]?\s*(?:slides?|scenes?|steps?|parts?)\b/.exec(text);
  if (digitMatch) {
    const parsed = Number.parseInt(digitMatch[1], 10);
    if (Number.isFinite(parsed) && parsed >= 1) return parsed === 1 && isDistributive ? null : Math.min(MAX_PLANNED_SLIDES, parsed);
  }
  for (const [word, value] of NUMBER_WORDS.entries()) {
    if (new RegExp(`\\b${word}\\s*[- ]?\\s*(?:slides?|scenes?|steps?|parts?)\\b`).test(text)) {
      return value === 1 && isDistributive ? null : Math.min(MAX_PLANNED_SLIDES, value);
    }
  }
  return !isDistributive && SINGULAR_SLIDE_RE.test(text) ? 1 : null;
}

export function detectLessonSynthesisRequest(text) {
  return SYNTHESIS_REQUEST_RE.test(String(text ?? ''));
}

export function buildLessonOutlineContext(lessonContext, { upToSceneIndex, originalIntent = '', catalog = null, existingSceneTitles = [] } = {}) {
  if (!lessonContext || typeof lessonContext !== 'object') return null;
  const lessonTitle = cleanText(lessonContext.title, 80);
  const rawIntent = cleanText(originalIntent || lessonContext.summary || lessonContext.title, 200);
  const slides = Array.isArray(lessonContext.slides) ? lessonContext.slides : [];
  const upTo = Number.isInteger(upToSceneIndex)
    ? upToSceneIndex
    : (Number.isInteger(lessonContext.activeSceneIndex) ? lessonContext.activeSceneIndex : slides.length - 1);
  const prevRaw = slides.length > 0 ? (upTo === -1 ? slides.slice(0, 6) : slides.slice(0, Math.min(slides.length, Math.max(0, upTo + 1)))) : [];
  const followRaw = slides.length > 0 && upTo !== -1 ? slides.slice(Math.max(0, upTo + 1), Math.max(0, upTo + 1) + 4) : [];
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
    return out.length === 0 && Array.isArray(lessonContext.entities) ? filterValidAnatomyIds(lessonContext.entities, catalog, 10) : out;
  };
  const coveredEntityIds = previousSlides.some((s) => s.entities.length > 0) ? collectEntityIds([previousSlides]) : collectEntityIds([slides]);
  const coveredEntityLabels = coveredEntityIds.map((id) => humanizeEntityLabel(id, catalog));
  const allLessonEntityIds = collectEntityIds([previousSlides, slides]);
  const allLessonEntityLabels = allLessonEntityIds.map((id) => humanizeEntityLabel(id, catalog));
  const lines = [];
  if (lessonTitle) lines.push(`Lesson title: ${lessonTitle}`);
  if (rawIntent && rawIntent.toLowerCase() !== lessonTitle.toLowerCase()) lines.push(`Initial lesson intent: ${rawIntent}`);
  if (previousSlides.length > 0) {
    lines.push('Previous slides:');
    for (const s of previousSlides.slice(-6)) {
      lines.push(`- ${s.number}. ${s.title}${s.entityLabels.length > 0 ? ` [${s.entityLabels.slice(0, 4).join(', ')}]` : ''}`);
    }
  } else if (Array.isArray(existingSceneTitles) && existingSceneTitles.length > 0) {
    lines.push(`Existing lesson slides: ${existingSceneTitles.slice(0, 6).map((t) => cleanText(t, 48)).join(' | ')}`);
  }
  if (coveredEntityIds.length > 0) lines.push(`Structures covered so far: ${coveredEntityIds.map((id, i) => `${coveredEntityLabels[i]} (${id})`).join(', ')}`);
  if (followingSlideTitles.length > 0) lines.push(`Following slides: ${followingSlideTitles.join(' | ')}`);
  const joined = lines.join('\n');
  const cps = Array.from(joined);
  const promptSummary = cps.length <= 750 ? joined : `${cps.slice(0, 749).join('').trimEnd()}…`;
  const isVisualPathwayLesson = coveredEntityIds.some((id) => VISUAL_PATHWAY_ENTITY_SET.has(id))
    || /\b(?:retina|optic\s+chiasm|optic\s+radiation|visual\s+(?:pathway|system|cortex)|\bv1\b)\b/i.test(lessonTitle);
  return { lessonTitle, originalIntent: rawIntent, previousSlides, followingSlideTitles, coveredEntityIds, coveredEntityLabels, allLessonEntityIds, allLessonEntityLabels, isVisualPathwayLesson, promptSummary };
}

function sanitizeOneSidedPlanSlides(plan, catalog) {
  if (!plan || !Array.isArray(plan.slides)) return plan;
  const ENTITY_ID_RE = /\b(?:layer|region|tract|pathway)\.[a-z0-9-]+\b/gi;
  const slides = plan.slides.map((slide) => {
    const vp = String(slide?.viewPrompt ?? '');
    if (!/^Show\s+(left|right)\b/i.test(vp)) return slide;
    const vpIds = [...new Set([...vp.matchAll(ENTITY_ID_RE)].map((m) => m[0].toLowerCase()))];
    const targetIds = Array.isArray(slide.targetEntityIds) ? slide.targetEntityIds : null;
    const removeIds = vpIds.some((id) => isHemisphericEntity(id, catalog)) ? vpIds.filter((id) => !isHemisphericEntity(id, catalog)) : [];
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
    const nextTargets = targetIds && targetIds.some((id) => isHemisphericEntity(id, catalog)) ? targetIds.filter((id) => isHemisphericEntity(id, catalog)) : targetIds;
    const targetsChanged = Boolean(nextTargets && targetIds && nextTargets.length !== targetIds.length);
    return nextVp === vp && !targetsChanged ? slide : { ...slide, viewPrompt: nextVp, ...(targetsChanged ? { targetEntityIds: nextTargets } : {}) };
  });
  return { ...plan, slides };
}

/**
 * Minimal 1-slide safety fallback used when a loaded local LLM returns invalid
 * JSON, drifts off topic, or encounters an explicit unsupported structure.
 */
export function planSlidesDeterministically({
  userPrompt,
  mode = 'new-lesson',
  catalog = null,
  existingSceneTitles = [],
  lessonContext = null,
  originalIntent = '',
} = {}) {
  const cleanPrompt = cleanText(userPrompt, 400);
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
  const lessonOutline = buildLessonOutlineContext(lessonContext, { originalIntent, catalog, existingSceneTitles });
  if (mode === 'insert-slides' && lessonOutline?.coveredEntityIds?.length > 0) {
    const isSynthesis = detectLessonSynthesisRequest(cleanPrompt);
    const targetIds = (isSynthesis ? lessonOutline.allLessonEntityIds : lessonOutline.coveredEntityIds).slice(0, 8);
    const labels = targetIds.map((id) => humanizeEntityLabel(id, catalog));
    const titleLabel = labels.length >= 2 ? `${labels[0]} & ${labels[1]}` : (labels[0] || 'Lesson Structures');
    return {
      lessonTitle: cleanText(lessonOutline.lessonTitle || titleLabel, 72),
      slides: [{
        title: cleanText(isSynthesis ? `${titleLabel} Together` : `${titleLabel} View`, 80),
        viewPrompt: `Show bilateral ${targetIds.join(', ')}`,
        targetEntityIds: targetIds,
        prompt: cleanText(`${cleanPrompt} Focus on the structures covered in "${lessonOutline.lessonTitle || 'this lesson'}": ${labels.join(', ')}.`, 300),
        ambiguous: false,
      }],
      ambiguous: false,
      isSynthesis,
      source: 'deterministic',
    };
  }
  const existingNote = existingSceneTitles.length > 0 ? ` Existing slides include: ${existingSceneTitles.slice(0, 4).join(', ')}.` : '';
  return {
    lessonTitle: 'Atlas Coverage Exploration',
    slides: [{
      title: 'Best-Effort Atlas View',
      viewPrompt: '',
      prompt: `Keep the closest grounded Atlas view for "${cleanText(cleanPrompt, 140)}". Explain honestly what the current Brain Atlas catalog actually shows and note real vs schematic assumptions.${existingNote}`,
      ambiguous: true,
    }],
    ambiguous: true,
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
  const lessonTitle = (!rawLessonTitle || titleEchoesUserPrompt(rawLessonTitle, userPrompt, catalog)) ? fallback.lessonTitle : rawLessonTitle;
  const ambiguous = cleanedSlides.some((s) => s.ambiguous);

  const modelCombined = `${rawLessonTitle} ${cleanedSlides.map((s) => `${s.title} ${s.viewPrompt} ${s.prompt}`).join(' ')}`.toLowerCase();
  const modelIntroducesVisualPathway = /\b(?:retina|optic\s+chiasm|optic\s+radiation|visual\s+(?:system|pathway)|\bv1\b)\b/.test(modelCombined);
  const promptMentionsVisualPathway = /\b(?:retina|optic\s+chiasm|optic\s+radiation|visual\s+(?:system|pathway)|\bv1\b)\b/.test(String(userPrompt ?? '').toLowerCase());

  if (fallback?.explicitUnsupported === true && !ambiguous) return fallback;
  if (fallback?.ambiguous === true && !ambiguous && modelIntroducesVisualPathway && !promptMentionsVisualPathway) return fallback;
  if (
    mode === 'insert-slides' && lessonOutline && lessonOutline.coveredEntityIds.length > 0
    && !lessonOutline.isVisualPathwayLesson && !promptMentionsVisualPathway
    && modelIntroducesVisualPathway && !referencesLessonCoverage(modelCombined, lessonOutline)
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
  if (fallback?.isSynthesis && lessonOutline?.coveredEntityIds?.length > 0) {
    const anchored = fallback.slides?.[0];
    if (anchored?.viewPrompt && cleanedSlides.length >= 1) {
      if (!referencesLessonCoverage(cleanedSlides[0].viewPrompt, lessonOutline)) cleanedSlides[0].viewPrompt = anchored.viewPrompt;
      if (Array.isArray(anchored.targetEntityIds)) cleanedSlides[0].targetEntityIds = anchored.targetEntityIds;
    }
  }
  return sanitizeOneSidedPlanSlides({ lessonTitle, slides: cleanedSlides, ambiguous, source: 'llm', isSynthesis: Boolean(fallback?.isSynthesis) }, catalog);
}

/**
 * Asks the loaded local LLM (in a fresh, compact context) to estimate how many
 * slides (1–5, or capped to the user's explicit count) a request needs and what
 * prompt builds each slide. Falls back to `planSlidesDeterministically` on error.
 */
export async function planSlidesWithLlm({
  llm, userPrompt, mode = 'new-lesson', snapshot = null, catalog = null,
  grounding = null, existingSceneTitles = [], lessonContext = null, originalIntent = '', signal,
} = {}) {
  const lessonOutline = buildLessonOutlineContext(lessonContext, { originalIntent, catalog, existingSceneTitles });
  const fallback = planSlidesDeterministically({ userPrompt, mode, catalog, existingSceneTitles, lessonContext, originalIntent });
  if (!llm || typeof llm.chat !== 'function' || llm.isDeterministic) return fallback;
  if (signal?.aborted) throw Object.assign(new Error('Slide planning aborted.'), { name: 'AbortError' });

  const maxSlides = parseRequestedSlideCount(cleanText(userPrompt, 400)) ?? MAX_PLANNED_SLIDES;
  const isInsert = mode === 'insert-slides';
  let domainLine = '';
  if (!isInsert || !lessonOutline) {
    const activeGrounding = grounding && typeof grounding === 'object' ? grounding : (catalog && typeof catalog === 'object' ? getDefaultAtlasGrounding(catalog) : null);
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
    ...(isInsert && lessonOutline ? ['Stay strictly on the existing lesson topic and structures unless the user explicitly asks to switch topics. For "show it all together" or recap requests, emit 1 synthesis slide combining the structures from previous slides.'] : []),
    ...(domainLine ? [domainLine] : []),
  ];
  const contextSuffix = lessonOutline?.promptSummary
    ? `\n${lessonOutline.promptSummary}`
    : (existingSceneTitles.length > 0 ? `\nExisting lesson slides: ${existingSceneTitles.slice(0, 6).map((t) => cleanText(t, 48)).join(' | ')}` : '');
  const userMsg = `${isInsert ? 'Insert slide(s) after current slide for' : 'Create a draft lesson for'}: ${cleanText(userPrompt, 350)}${contextSuffix}`;

  try {
    let raw = '';
    const stream = llm.chat([{ role: 'system', content: systemLines.join('\n') }, { role: 'user', content: userMsg }], { maxTokens: 280, temperature: 0.1, enableThinking: false, signal });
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
