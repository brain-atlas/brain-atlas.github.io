/**
 * Pure, DOM-free multi-slide lesson planner for Brain Atlas.
 *
 * Breaks a user's lesson creation or slide insertion request into 1–5 focused
 * slides so small local models can build each slide in a fresh LLM context
 * without exceeding mobile/CPU token budgets.
 *
 * Security & honesty invariants:
 * - Zero DOM, storage, Three.js, network, or `runtime.js` imports.
 * - Never embeds raw user prompt text verbatim in generated lesson titles.
 * - Handles ambiguous or unsupported requests honestly as a 1-slide best-effort
 *   draft (`ambiguous: true`) so users never hit a dead end.
 */

import { ownGet } from '../shared/utils.js';
import { isAbortError } from './abort.js';
import { resolveAtlasVocabulary } from './atlas-grounding.js';

export const MAX_PLANNED_SLIDES = 5;
export const PLACEHOLDER_PROSE_PREFIX = 'Drafting this slide locally…';

const NUMBER_WORDS = new Map([
  ['one', 1],
  ['two', 2],
  ['three', 3],
  ['four', 4],
  ['five', 5],
  ['six', 6],
  ['seven', 7],
  ['eight', 8],
  ['nine', 9],
  ['ten', 10],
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
]);

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'into', 'over', 'about', 'how', 'what',
  'when', 'where', 'why', 'who', 'which', 'are', 'was', 'were', 'has', 'have', 'had', 'not',
  'but', 'you', 'your', 'our', 'their', 'can', 'will', 'show', 'explain', 'make', 'create',
  'lesson', 'slide', 'slides', 'add', 'insert', 'please', 'tell', 'give', 'walk', 'through',
  'vs', 'versus',
]);

function tokenizeTitleWords(text) {
  return String(text ?? '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(/\s+/)
    .filter((tok) => {
      if (!tok || STOP_WORDS.has(tok)) return false;
      if (/[^\x00-\x7f]/.test(tok)) return true;
      return tok.length >= 2;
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
  if (titleTokens.length === 0) return false;
  // Reject if ANY non-catalog prompt token (including single names or 2-letter tokens) is echoed.
  return titleTokens.some((tok) => promptTokens.has(tok) && !allowedWords.has(tok));
}

const UNSUPPORTED_STRUCTURE_RE =
  /\b(?:unicorn|dragon|telepathy|chakra|soul|aura|magic|zodiac|third\s+eye|midi-?chlorian|flubber|krypton)\b/i;

function cleanText(raw, maxLen = 200) {
  const cleaned = String(raw ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const cps = Array.from(cleaned);
  if (cps.length <= maxLen) return cleaned;
  return `${cps.slice(0, Math.max(0, maxLen - 1)).join('').trimEnd()}…`;
}

function humanizeEntityLabel(id, catalog = null) {
  const meta = catalog?.entitiesById ? ownGet(catalog.entitiesById, id) : null;
  if (meta && typeof meta.label === 'string' && meta.label.trim()) {
    return cleanText(meta.label.replace(/\s*\([^)]*\)\s*/g, ' '), 48);
  }
  const stripped = String(id ?? '').replace(/^(?:region|tract|pathway|layer)\./, '');
  return stripped
    .split('-')
    .filter(Boolean)
    .map((part) => (part.length <= 3 ? part.toUpperCase() : part[0].toUpperCase() + part.slice(1)))
    .join(' ');
}

function parseRequestedSlideCount(prompt) {
  const text = String(prompt ?? '').toLowerCase();
  const digitMatch = /\b(\d{1,2})\s*[- ]?\s*(?:slides?|scenes?|steps?|parts?)\b/.exec(text);
  if (digitMatch) {
    const parsed = Number.parseInt(digitMatch[1], 10);
    if (Number.isFinite(parsed) && parsed >= 1) {
      return Math.min(MAX_PLANNED_SLIDES, parsed);
    }
  }
  for (const [word, value] of NUMBER_WORDS.entries()) {
    const re = new RegExp(`\\b${word}\\s*[- ]?\\s*(?:slides?|scenes?|steps?|parts?)\\b`);
    if (re.test(text)) {
      return Math.min(MAX_PLANNED_SLIDES, value);
    }
  }
  return null;
}

function fitSlidesToCount(slides, requestedCount, { fallbackLabel = 'Visual system overview' } = {}) {
  const bounded = slides.slice(0, MAX_PLANNED_SLIDES);
  if (!requestedCount) return bounded;
  if (bounded.length >= requestedCount) {
    return bounded.slice(0, requestedCount);
  }
  const padded = [...bounded];
  const extras = [
    {
      title: 'Hemisphere & Pathway Overview',
      viewPrompt: `Show both hemispheres for ${fallbackLabel}`,
      prompt: `Explain left vs right visibility and atlas coverage for ${fallbackLabel}.`,
    },
    {
      title: 'Surrounding Tracts & Contours',
      viewPrompt: 'Show major visual association tracts and short-range tractography contours',
      prompt: `Describe visual association tracts and short-range tractography contours around ${fallbackLabel}, noting the modeled 50/50 tract direction assumption.`,
    },
    {
      title: 'Real vs Schematic Summary',
      viewPrompt: `Show ${fallbackLabel}`,
      prompt: `Summarize which displayed components for ${fallbackLabel} come from atlas/template data vs schematic geometry, and note key limitations.`,
    },
    {
      title: 'Cutaway & Spatial Depth',
      viewPrompt: 'Set cutaway to 45',
      prompt: `Describe what surrounding structures become clearer when inspecting internal depth around ${fallbackLabel}.`,
    },
  ];
  for (const extra of extras) {
    if (padded.length >= requestedCount) break;
    padded.push(extra);
  }
  return padded.slice(0, requestedCount);
}

function buildMatchedConceptsAndEntities(text, { snapshot, catalog, grounding }) {
  const entitiesById = catalog?.entitiesById ?? null;
  const vocab = resolveAtlasVocabulary(text, {
    snapshot,
    catalog,
    grounding,
    includeDefaultFallback: false,
  });
  const entities = [];
  const seen = new Set();
  for (const item of vocab) {
    const id = item?.id;
    if (!id || id === 'layer.cortex' || id === 'layer.labels' || seen.has(id)) continue;
    if (entitiesById && !ownGet(entitiesById, id)) continue;
    seen.add(id);
    entities.push({ id, label: humanizeEntityLabel(id, catalog) });
    if (entities.length >= MAX_PLANNED_SLIDES) break;
  }
  return entities;
}

function detectHemisphereComparison(text) {
  return /\b(?:left\s+(?:vs\.?|versus|and|or|compared\s+(?:to|with))\s+right|both\s+hemispheres?|compare\s+hemispheres?)\b/i.test(text);
}

function detectPathwayJourney(text) {
  if (/\b(?:retina\s*(?:to|→|->)\s*v1|eye\s*(?:to|→|->)\s*(?:v1|cortex|brain)|visual\s+pathway|signal\s+flow|from\s+the\s+eye|visual\s+system\s+overview|ventral\s+and\s+dorsal|two[- ]stream)\b/i.test(text)) {
    return true;
  }
  return /\bwalk\s*(?:me\s*)?through\b/i.test(text)
    && /\b(?:visual\s+(?:pathway|system|stream|cortex)|eye|retina|optic|chiasm|lgn|radiation|v1|v2|v3)\b/i.test(text);
}

function detectLikelyOutOfCatalogWalkthrough(text, matchedEntities) {
  if (matchedEntities.length > 0) return false;
  return /\b(?:walk\s*(?:me\s*)?through|explain|explore|show|compare|tell\s+me\s+about)\b/i.test(text)
    && !/\b(?:visual|overview|summary|cutaway|opacity|pause|play|reset|zoom|orbit|left|right|ventral|dorsal|retina|optic|chiasm|lgn|v1|v2|v3|ilf|ifof|swm|cortex|memory|face|pathway|hemisphere|brain|tract|contour)\b/i.test(text);
}

function detectComparisonPair(text) {
  return /\b(?:compare|versus|vs\.?|difference\s+between|contrast)\b/i.test(text);
}

/**
 * Deterministically decomposes a prompt into 1–5 focused slides grounded in
 * the real Brain Atlas catalog and active snapshot.
 */
export function planSlidesDeterministically({
  userPrompt,
  mode = 'new-lesson',
  snapshot = null,
  catalog = null,
  grounding = null,
  existingSceneTitles = [],
} = {}) {
  const cleanPrompt = cleanText(userPrompt, 400);
  const requestedCount = parseRequestedSlideCount(cleanPrompt);
  const isInsert = mode === 'insert-slides';

  if (!cleanPrompt) {
    return {
      lessonTitle: 'Visual System Exploration',
      slides: [{
        title: 'Current Atlas View',
        viewPrompt: '',
        prompt: 'Describe the structures currently visible in the 3D atlas and note real vs schematic assumptions.',
        ambiguous: false,
      }],
      ambiguous: false,
      source: 'deterministic',
    };
  }

  // Explicitly unsupported / ambiguous term -> 1 best-effort honest draft slide.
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
      source: 'deterministic',
    };
  }

  const matchedEntities = buildMatchedConceptsAndEntities(cleanPrompt, {
    snapshot,
    catalog,
    grounding,
  });

  // 1. Pathway / journey walkthroughs -> ordered neuroanatomical sequence.
  if (detectPathwayJourney(cleanPrompt)) {
    const wantsVentralDorsal = /\b(?:ventral|dorsal|stream|cortex|overview|full)\b/i.test(cleanPrompt);
    const baseStages = wantsVentralDorsal ? PATHWAY_STAGES : PATHWAY_STAGES.slice(0, 3);
    const chosen = fitSlidesToCount(baseStages, requestedCount, { fallbackLabel: 'the visual pathway' })
      .map((s) => ({ title: s.title, viewPrompt: s.viewPrompt, prompt: s.prompt, ambiguous: false }));
    return {
      lessonTitle: wantsVentralDorsal ? 'Retina to Cortical Visual Streams' : 'Retina to V1 Pathway',
      slides: chosen,
      ambiguous: false,
      source: 'deterministic',
    };
  }

  // 2. Left vs Right hemisphere comparison.
  if (detectHemisphereComparison(cleanPrompt)) {
    const focusLabel = matchedEntities[0]?.label ?? 'Visual System';
    const focusPhrase = matchedEntities[0]?.label ?? '';
    const slides = fitSlidesToCount([
      {
        title: `Left Hemisphere: ${focusLabel}`,
        viewPrompt: focusPhrase ? `Show left ${focusPhrase}` : 'Show left hemisphere',
        prompt: `Explain what is visible on the left side for ${focusLabel}.`,
        ambiguous: false,
      },
      {
        title: `Right Hemisphere: ${focusLabel}`,
        viewPrompt: focusPhrase ? `Show right ${focusPhrase}` : 'Show right hemisphere',
        prompt: `Explain what is visible on the right side for ${focusLabel} (noting OR mirroring if shown).`,
        ambiguous: false,
      },
      {
        title: `Left & Right Together`,
        viewPrompt: focusPhrase ? `Show bilateral ${focusPhrase}` : 'Show both hemispheres',
        prompt: `Compare left and right symmetry and atlas representation limits for ${focusLabel}.`,
        ambiguous: false,
      },
    ], requestedCount ?? 3, { fallbackLabel: focusLabel });
    return {
      lessonTitle: `Left vs Right: ${focusLabel}`,
      slides,
      ambiguous: false,
      source: 'deterministic',
    };
  }

  // 3. Explicit comparison across 2+ matched structures.
  if (detectComparisonPair(cleanPrompt) && matchedEntities.length >= 2) {
    const [a, b] = matchedEntities;
    const rawSlides = [
      {
        title: a.label,
        viewPrompt: `Show bilateral ${a.label}`,
        prompt: `Explain the role and displayed representation of ${a.label} (${a.id}).`,
        ambiguous: false,
      },
      {
        title: b.label,
        viewPrompt: `Show bilateral ${b.label}`,
        prompt: `Explain the role and displayed representation of ${b.label} (${b.id}).`,
        ambiguous: false,
      },
      {
        title: `Comparing ${a.label} & ${b.label}`,
        viewPrompt: `Show bilateral ${a.label} and ${b.label}`,
        prompt: `Compare the positions, pathways, and model assumptions of ${a.label} (${a.id}) and ${b.label} (${b.id}).`,
        ambiguous: false,
      },
    ];
    return {
      lessonTitle: cleanText(`${a.label} vs ${b.label}`, 72),
      slides: fitSlidesToCount(rawSlides, requestedCount ?? 3, { fallbackLabel: `${a.label} and ${b.label}` }),
      ambiguous: false,
      source: 'deterministic',
    };
  }

  // 4. Multiple distinct matched structures (2–5) -> one focused slide each.
  if (matchedEntities.length >= 2) {
    const rawSlides = matchedEntities.map((ent) => ({
      title: cleanText(ent.label, 80),
      viewPrompt: `Show bilateral ${ent.label}`,
      prompt: `Explain the role of ${ent.label} (${ent.id}) in the visual system and its fidelity status.`,
      ambiguous: false,
    }));
    const targetCount = requestedCount ?? Math.min(MAX_PLANNED_SLIDES, rawSlides.length);
    const titleBase = `${matchedEntities[0].label} & ${matchedEntities[1].label}`;
    return {
      lessonTitle: cleanText(matchedEntities.length > 2 ? `${titleBase} Network` : titleBase, 72),
      slides: fitSlidesToCount(rawSlides, targetCount, { fallbackLabel: titleBase }),
      ambiguous: false,
      source: 'deterministic',
    };
  }

  // 5. Single matched structure (with optional explicit multi-slide count).
  if (matchedEntities.length === 1) {
    const ent = matchedEntities[0];
    const baseSlide = {
      title: cleanText(ent.label, 80),
      viewPrompt: `Show ${ent.label}`,
      prompt: cleanText(cleanPrompt, 300),
      ambiguous: false,
    };
    const count = requestedCount ?? 1;
    const slides = fitSlidesToCount([baseSlide], count, { fallbackLabel: ent.label });
    const titleSuffix = isInsert ? 'Slide' : 'Exploration';
    return {
      lessonTitle: cleanText(`${ent.label} ${titleSuffix}`, 72),
      slides,
      ambiguous: false,
      source: 'deterministic',
    };
  }

  // 6. General, out-of-catalog, or unclear request -> best-effort grounded draft (never dead-end).
  const isOutOfCatalog = detectLikelyOutOfCatalogWalkthrough(cleanPrompt, matchedEntities);
  const isVeryShortUnclear = isOutOfCatalog || (
    cleanPrompt.split(/\s+/).length <= 3
    && !/\b(?:overview|summary|cutaway|opacity|pause|play|reset|zoom|orbit|left|right|ventral|dorsal|retina|optic|chiasm|lgn|v1|v2|v3|ilf|ifof|swm|cortex|memory|face)\b/i.test(cleanPrompt)
  );
  const existingNote = existingSceneTitles.length > 0
    ? ` Existing slides include: ${existingSceneTitles.slice(0, 4).join(', ')}.`
    : '';
  const slides = fitSlidesToCount([{
    title: isVeryShortUnclear ? 'Best-Effort Atlas View' : 'Visual System View',
    viewPrompt: isVeryShortUnclear ? '' : cleanText(cleanPrompt, 200),
    prompt: isVeryShortUnclear
      ? `Keep the closest grounded Atlas view for "${cleanText(cleanPrompt, 140)}". Explain honestly that this request is outside the Brain Atlas visual-system catalog or ambiguous, summarize what is currently shown, and note real vs schematic assumptions.${existingNote}`
      : `${cleanText(cleanPrompt, 260)}${existingNote}`,
    ambiguous: isVeryShortUnclear,
  }], requestedCount ?? 1, { fallbackLabel: 'the visual system' });

  return {
    lessonTitle: isVeryShortUnclear ? 'Atlas Coverage Exploration' : 'Atlas Visual Exploration',
    slides,
    ambiguous: isVeryShortUnclear,
    source: 'deterministic',
  };
}

function extractBalancedJsonObject(raw) {
  let text = String(raw ?? '').trim();
  const fenceMatch = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  if (fenceMatch) {
    text = fenceMatch[1].trim();
  }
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
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        return text.slice(start, i + 1);
      }
    }
  }
  return null;
}

/**
 * Parses and validates an LLM-emitted slide plan JSON string, falling back
 * cleanly to `fallback` on any malformed, empty, or invalid response.
 */
export function parseSlidePlanJson(rawText, { fallback, userPrompt = '', catalog = null }) {
  const jsonSlice = extractBalancedJsonObject(rawText);
  if (!jsonSlice) return fallback;
  let parsed;
  try {
    parsed = JSON.parse(jsonSlice);
  } catch {
    return fallback;
  }
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.slides)) {
    return fallback;
  }
  const cleanedSlides = [];
  for (let i = 0; i < parsed.slides.length; i += 1) {
    const item = parsed.slides[i];
    if (!item || typeof item !== 'object') continue;
    const rawTitle = cleanText(item.title, 80);
    const prompt = cleanText(item.prompt, 300);
    if (!rawTitle || !prompt) continue;
    const title = titleEchoesUserPrompt(rawTitle, userPrompt, catalog)
      ? (fallback.slides?.[cleanedSlides.length]?.title || `Visual System Slide ${cleanedSlides.length + 1}`)
      : rawTitle;
    const viewPrompt = typeof item.viewPrompt === 'string' && item.viewPrompt.trim()
      ? cleanText(item.viewPrompt, 200)
      : prompt;
    cleanedSlides.push({
      title,
      viewPrompt,
      prompt,
      ambiguous: Boolean(item.ambiguous),
    });
    if (cleanedSlides.length >= MAX_PLANNED_SLIDES) break;
  }
  if (cleanedSlides.length === 0) return fallback;
  const rawLessonTitle = cleanText(parsed.lessonTitle, 72);
  const lessonTitle = (!rawLessonTitle || titleEchoesUserPrompt(rawLessonTitle, userPrompt, catalog))
    ? fallback.lessonTitle
    : rawLessonTitle;
  const ambiguous = cleanedSlides.some((s) => s.ambiguous);
  // Preserve grounded ambiguity decisions when the model tries to hallucinate an unrelated pathway.
  if (fallback?.ambiguous === true && !ambiguous) {
    return fallback;
  }
  if (fallback?.source === 'deterministic' && Array.isArray(fallback.slides) && fallback.slides.length > 0) {
    const fbCombined = `${fallback.lessonTitle} ${fallback.slides.map((s) => `${s.title} ${s.prompt}`).join(' ')}`.toLowerCase();
    const fallbackTargetsVisualPathway = /\b(?:retina|optic\s+chiasm|optic\s+radiation|primary\s+visual|\bv1\b)\b/.test(fbCombined);
    const modelCombined = `${rawLessonTitle} ${cleanedSlides.map((s) => `${s.title} ${s.prompt}`).join(' ')}`.toLowerCase();
    const modelHallucinatesPathway = /\b(?:retina|optic\s+chiasm|\bv1\b)\b/.test(modelCombined);
    if (!fallbackTargetsVisualPathway && modelHallucinatesPathway) {
      const fbEntityTokens = new Set(
        fallback.slides.flatMap((s) => tokenizeTitleWords(s.title)).filter((tok) => !ALLOWED_TITLE_WORDS.has(tok)),
      );
      const modelMentionsTarget = [...fbEntityTokens].some((tok) => modelCombined.includes(tok));
      if (fbEntityTokens.size > 0 && !modelMentionsTarget) {
        return fallback;
      }
    }
  }
  return {
    lessonTitle,
    slides: cleanedSlides,
    ambiguous,
    source: 'llm',
  };
}

/**
 * Asks the loaded local LLM (in a fresh, compact context) how many slides
 * (1–5) a request needs and what self-prompt should build each slide.
 * Always falls back cleanly to `planSlidesDeterministically` on error/malformed JSON.
 */
export async function planSlidesWithLlm({
  llm,
  userPrompt,
  mode = 'new-lesson',
  snapshot = null,
  catalog = null,
  grounding = null,
  existingSceneTitles = [],
  signal,
} = {}) {
  const fallback = planSlidesDeterministically({
    userPrompt,
    mode,
    snapshot,
    catalog,
    grounding,
    existingSceneTitles,
  });

  if (!llm || typeof llm.chat !== 'function' || llm.isDeterministic) {
    return fallback;
  }
  if (signal?.aborted) {
    throw Object.assign(new Error('Slide planning aborted.'), { name: 'AbortError' });
  }

  const conceptNames = Array.isArray(grounding?.concepts)
    ? grounding.concepts.slice(0, 10).map((c) => c.label).filter(Boolean)
    : [];
  const existingNote = existingSceneTitles.length > 0
    ? `\nExisting lesson slides: ${existingSceneTitles.slice(0, 6).map((t) => cleanText(t, 48)).join(' | ')}`
    : '';
  const systemPrompt = [
    'You plan short interactive 3D Brain Atlas lesson slides.',
    `Return ONLY valid JSON with keys: {"lessonTitle": string, "slides": [{"title": string, "prompt": string}]}.`,
    `Choose 1 to ${MAX_PLANNED_SLIDES} slides matching the request scope. Each slide prompt will run in a fresh context to pick a 3D view and write concise grounded text.`,
    'Do not invent non-atlas structures; if a request is ambiguous, emit 1 honest best-effort slide explaining what the atlas actually covers.',
    ...(conceptNames.length > 0 ? [`Available atlas concepts: ${conceptNames.join(', ')}.`] : []),
  ].join('\n');
  const userMsg = `${mode === 'insert-slides' ? 'Insert slides after current slide for' : 'Create a draft lesson for'}: ${cleanText(userPrompt, 350)}${existingNote}`;

  try {
    let raw = '';
    const stream = llm.chat(
      [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userMsg },
      ],
      {
        maxTokens: 280,
        temperature: 0.1,
        enableThinking: false,
        signal,
      },
    );
    for await (const chunk of stream) {
      if (signal?.aborted) {
        throw Object.assign(new Error('Slide planning aborted.'), { name: 'AbortError' });
      }
      if (typeof chunk?.delta === 'string' && chunk.delta) {
        raw += chunk.delta;
      }
    }
    return parseSlidePlanJson(raw, { fallback, userPrompt, catalog });
  } catch (err) {
    if (isAbortError(err, signal)) throw err;
    return fallback;
  }
}
