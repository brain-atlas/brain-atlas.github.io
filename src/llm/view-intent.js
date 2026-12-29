/**
 * Typed ViewIntent schema, unified clause-scoped request-domain analyzer,
 * deterministic canonical command compiler, and request-grounded post-condition
 * effect validator for the Atlas assistant.
 *
 * CRITICAL WLLAMA 4.1.0 GBNF RULE:
 * Never place string-length caps on ANY string property in generated JSON Schemas.
 * Use `maxItems` on arrays (`entities` maxItems: 10, `concepts` maxItems: 4, `steps` maxItems: 4).
 *
 * Pure JS only: zero dynamic code execution, zero DOM/browser globals,
 * zero browser storage, zero 3D or inference-engine imports.
 */

import {
  deepFreeze,
  entityEffectiveHemispheres,
  isPlainObject,
  ownGet,
  splitEntityHemiRef,
} from '../shared/utils.js';
import { applySceneCommands } from '../lesson/commands.js';
import {
  normalizeCanonicalSnapshot,
  serializeSceneSnapshot,
} from '../lesson/scene-state.js';
import { validateAtlasSnapshot } from '../ui/atlas-storage.js';
import {
  createAtlasGrounding,
  getDefaultAtlasGrounding,
  groundAtlasRequest,
  hasCameraFromSidePhrase,
  stripCameraFromSidePhrases,
} from './atlas-grounding.js';

const MAX_INTENT_ENTITIES = 10;
const MAX_INTENT_CONCEPTS = 4;
const MAX_COMPOUND_STEPS = 4;

const CUTAWAY_RE = /\b(?:cut\s*away|cutaway|sliced?|cross[- ]?section|slab)\b/i;
const CUTAWAY_RESET_RE =
  /\b(?:turn\s+off|switch\s+off|remove|clear|disable|reset|no)\s+(?:the\s+)?(?:cut\s*away|cutaway|sliced?|cross[- ]?section|slab)\b|\b(?:cut\s*away|cutaway|sliced?|cross[- ]?section|slab)\s+(?:off|none|disabled|removed|reset|clear)\b|\buncut\b/i;
const MATERIAL_RE =
  /\b(?:opacity|transparent|transparency|translucent|translucency|opaque|glass|see[- ]?through|ghost|fade|faded)\b/i;
const PLAYBACK_RE =
  /\b(?:play|pause|resume|speed|faster|slower|animate|animation|settle|settled|freeze|unfreeze)\b|\bstop\s+(?:the\s+)?(?:animation|playback|playing|spin|spinning|turntable|motion|activity)\b|\b(?:animation|playback|playing|spin|spinning|turntable|motion|activity)\s+stop\b/i;
const FILTER_RE =
  /\b(?:filter|filters|fib(?:re|er)s?|connects?|connecting|touches?|touching|endpoint|endpoints)\b/i;
const FILTER_ID_RE = /\b(?:fibre-filter|endpoint)\.[a-z0-9-]+/i;
const FILTER_RESET_RE =
  /\b(?:all\s+fib(?:re|er)s?|(?:reset|clear|remove|disable|turn\s+off|switch\s+off)\s+(?:the\s+)?(?:(?:fibre|fiber)s?\s+)?filter|(?:(?:fibre|fiber)s?\s+)?filter\s+(?:off|none|all|reset|clear))\b/i;
const CUSTOM_FILTER_CUE_RE =
  /\b(?:connects?|connecting|between|touches?|touching|within|all\s+fib(?:re|er)s?|(?:reset|clear|remove|disable|turn\s+off|switch\s+off)\s+(?:the\s+)?(?:(?:fibre|fiber)s?\s+)?filter|endpoint\.(?:unknown|ambiguous))\b/i;
const BETWEEN_FILTER_CUE_RE = /\b(?:connects?|connecting|between)\b/i;
const WITHIN_FILTER_CUE_RE = /\bwithin\b/i;
const TOUCHES_FILTER_CUE_RE = /\b(?:touches?|touching)\b/i;
const HEMISPHERE_RE =
  /\b(?:left|right|bilateral|hemisphere|hemispheres|both\s+sides|l\s*only|r\s*only)\b/i;
const ADD_VERB_RE =
  /\b(?:also|add|include|plus|along\s+with|in\s+addition|together\s+with)\b/i;
const HIDE_VERB_RE = /\b(?:hide|remove|turn\s+off|switch\s+off|disable|conceal|drop)\b/i;
const NEGATED_SHOW_RE =
  /\b(?:don'?t|do\s+not|never|stop|no\s+longer)\s+(?:show|display|showing|displaying)\b/i;
const SHOW_VERB_RE = /\b(?:show|focus|isolate|display|visualize|see)\b|^view\s+(?!from\b)/i;
const TURNTABLE_SPEED_PHRASE_RE =
  /\b(?:turntable|orbit|spin|spinning|rotation|auto[- ]?rotate)\s+speed\b/gi;
const TURNTABLE_RE =
  /\b(?:turntable|auto[- ]?rotate|spin|spinning|orbit\s+speed|rotate\s+continuously)\b/i;
const TURNTABLE_RESET_RE =
  /\b(?:stop|turn\s+off|switch\s+off|disable|reset|clear)\s+(?:the\s+)?(?:turntable|spin|spinning|auto[- ]?rotate)\b/i;
const SELECT_RE =
  /\b(?:select|highlight|emphasize|focus\s+selection|unselect|deselect|clear\s+selection)\b/i;
const SELECT_RESET_RE =
  /\b(?:unselect|deselect|(?:clear|remove|reset|turn\s+off)\s+(?:the\s+)?(?:selection|highlight|emphasis))\b/i;
const CAMERA_EXPLICIT_RE =
  /\b(?:camera|angle|front\s+view|back\s+view|rear\s+view|top\s+view|side\s+view|profile|lateral\s+view|anterior\s+view|posterior\s+view|dorsal\s+view|superior\s+view|from\s+above|from\s+(?:the\s+)?(?:front|back|rear|side|top)|overview|reset\s+(?:view|camera)|home\s+(?:view|camera)|look\s+from|view\s+from|camera\s+preset)\b/i;
const hasExplicitCameraCue = (text) => CAMERA_EXPLICIT_RE.test(text) || hasCameraFromSidePhrase(text);
const RESET_OR_ALL_RE =
  /\b(?:show\s+(?:all|everything)|hide\s+(?:all|everything)|reset\s+(?:all|view|atlas|everything)|restore\s+default|clear\s+(?:all|filter|selection))\b/i;
const HIDE_ALL_RE = /\bhide\s+(?:all|everything)\b/i;
const SHOW_ALL_RE = /\bshow\s+(?:all|everything)\b/i;
const EXPLICIT_NO_OP_RE =
  /^(?:no[- ]?op|do\s+nothing|nothing|leave\s+(?:it|everything|the\s+view|view)\s+(?:as\s+is|unchanged|alone))$/i;

const PRESERVE_SPAN_PATTERNS = [
  /\b(?:leave|keep)\s+(?:the\s+)?([^,;]+?)\s+(?:unchanged|as\s+is|the\s+same|untouched|alone)\b/i,
  /\bwithout\s+(?:changing|altering|modifying|touching|adjusting)\s+(?:the\s+)?([^,;]+)/i,
  /\b(?:don'?t|do\s+not|never)\s+(?:change|alter|modify|touch|adjust|use|apply|enable|disable|turn\s+on|turn\s+off|switch\s+on|switch\s+off|set|make|reset|clear|remove)\s+(?:the\s+)?([^,;]+)/i,
  /\b(?:don'?t|do\s+not|never)\s+(?:turn|switch)\s+(?:the\s+)?([^,;]+?)\s+(?:off|on)\b/i,
  /\bno\s+change\s+to\s+(?:the\s+)?([^,;]+)/i,
];
const NEGATED_HIDE_RE =
  /\b(?:don'?t|do\s+not|never)\s+(?:(?:hide|remove|disable|conceal|drop|turn\s+off|switch\s+off|reset|clear)\b|(?:turn|switch)\s+[^,;]+?\s+off\b)/i;
const DO_NOT_CUTAWAY_RE = /\b(?:don'?t|do\s+not|never)\s+(?:cut\s*away|cutaway|slice|slab)\b/i;
const NEGATIVE_EXCLUSION_CLAUSE_RE = /^(?:not|except(?:\s+for)?|excluding|without)\s+(.+)$/i;

const STANDALONE_HEMI_WORDS = new Set([
  'show', 'display', 'view', 'focus', 'isolate', 'set', 'switch', 'use', 'keep',
  'only', 'just', 'me', 'the', 'a', 'an', 'to', 'on', 'for', 'of', 'in', 'please',
  'can', 'could', 'would', 'will', 'you',
  'left', 'right', 'both', 'bilateral', 'side', 'sides', 'hemisphere', 'hemispheres',
  'half', 'brain', 'global', 'globally', 'l', 'r', 'turn', 'off', 'enable', 'disable',
]);

const CONTROL_CLAUSE_ALLOWED_WORDS = new Set([
  ...STANDALONE_HEMI_WORDS,
  'it', 'at', 'by', 'as', 'from', 'into', 'around', 'this', 'that', 'us', 'give',
  'make', 'change', 'move', 'adjust', 'leave', 'put', 'go', 'apply', 'reset', 'clear',
  'remove', 'disabled', 'removed', 'increase', 'decrease', 'raise', 'lower', 'reduce',
  'all', 'none', 'not', 'no', 'longer', 'less', 'more', 'very', 'slightly',
  'mostly', 'fully', 'completely', 'full', 'whole', 'entire', 'outer', 'pial',
  'cerebral', 'cortex', 'cortical', 'surface', 'tissue', 'shell', 'layer', 'position',
  'value', 'level', 'amount', 'degree', 'degrees', 'per', 'percent', 'pct', 'speed',
  'rate', 'fast', 'faster', 'slow', 'slower', 'slowly', 'normal', 'default', 'play',
  'playing', 'playback', 'pause', 'paused', 'resume', 'stop', 'stopped', 'animate',
  'animation', 'motion', 'activity', 'settle', 'settled', 'freeze', 'unfreeze', 'spin',
  'spinning', 'rotate', 'rotation', 'rotating', 'auto', 'turntable', 'orbit',
  'continuously', 'cutaway', 'cut', 'away', 'slice', 'sliced', 'cross', 'section', 'slab',
  'uncut', 'opacity', 'opaque', 'solid', 'transparent', 'transparency', 'translucent',
  'translucency', 'see', 'through', 'glass', 'ghost', 'fade', 'faded', 'tissueopacity',
  'material', 'camera', 'angle', 'views', 'scene', 'overview', 'home', 'front', 'back',
  'rear', 'top', 'above', 'below', 'profile', 'look', 'anterior', 'posterior', 'lateral',
  'medial', 'superior', 'inferior', 'dorsal', 'ventral', 'first', 'second', 'seconds',
  'third', 'edit', 'step', 'preview', 'and', 'with', 'plus', 'but', 'then', 'or', 'be', 'become',
  'is', 'are', 'up', 'down', 'bit', 'little', 'zoom', 'closer', 'out', 'preset',
]);

function hasUnresolvedControlOperand(clauseText) {
  const cleaned = stripCameraFromSidePhrases(normalizeRequestText(clauseText))
    .replace(/\b\d+(?:\.\d+)?%?\b/g, ' ');
  const words = cleaned.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  return words.some((w) => w.length >= 2 && !CONTROL_CLAUSE_ALLOWED_WORDS.has(w));
}

function normalizeRequestText(text) {
  return typeof text === 'string'
    ? text.replace(/[\u2018\u2019\u2032]/g, "'").trim().replace(/\s+/g, ' ')
    : '';
}

function isStandaloneGlobalHemisphereClause(clauseText) {
  const cleaned = stripCameraFromSidePhrases(normalizeRequestText(clauseText));
  const words = cleaned.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  if (words.length === 0) return false;
  return words.every((w) => STANDALONE_HEMI_WORDS.has(w) || w.length < 2);
}

const CLAUSE_BOUNDARY_RE =
  /[,;]+|\s+\b(?:while|but)\b\s+|\s+(?=without\s+(?:changing|altering|modifying|touching|adjusting)\b)|\s+(?=with\s+(?:a\s+|the\s+)?(?:cut\s*away|cutaway|slice|cross[- ]?section|slab|opacity|transparent|transparency|translucent|translucency|opaque|glass|see[- ]?through|ghost|fade|faded|ventral\s+(?:fibre|fiber)|dorsal\s+(?:fibre|fiber)|extrastriate\s+(?:fibre|fiber)|(?:fibre|fiber)s?\s+filter|filter|(?:anterior|posterior|lateral|dorsal|top|home|front|back|rear|side)\s+view|camera|playback|turntable)\b)|\s+\band\s+(?=(?:also|add|include|show|display|visualize|focus|isolate|hide|remove|disable|enable|conceal|drop|turn\s+off|turn\s+on|switch|set|make|apply|filter|pause|play|resume|stop|select|deselect|unselect|leave|keep|don'?t|do\s+not|never|reset|clear|restore|use|change|cut\s*away|cutaway|slice|cross[- ]?section|slab|opacity|transparent|transparency|translucent|translucency|opaque|playback|animation|speed|turntable|camera|(?:anterior|posterior|lateral|dorsal|top|home|front|back|rear|side)\s+view|(?:ventral|dorsal|extrastriate|integrated)\s+(?:fibre|fiber)|(?:fibre|fiber)s?\s+filter)\b)|(?<!\b(?:left|right))\s+\band\s+(?=(?:left|right|bilateral)\s+)/gi;

function classifyBoundarySeparator(matchText, afterText) {
  const trimmed = matchText.trim().toLowerCase();
  if (/^[,;]+$/.test(trimmed)) return 'hard';
  if (trimmed === 'but') return 'but';
  if (trimmed === 'while') return 'while';
  if (trimmed === 'and') return 'and';
  if (/^without\b/i.test(afterText)) return 'without';
  if (/^with\b/i.test(afterText)) return 'with';
  return 'hard';
}

function splitRequestClausesWithMeta(text) {
  const cleaned = normalizeRequestText(text);
  if (!cleaned) return [];

  const entries = [];
  let lastIndex = 0;
  let pendingSep = null;
  CLAUSE_BOUNDARY_RE.lastIndex = 0;
  let match;
  while ((match = CLAUSE_BOUNDARY_RE.exec(cleaned)) !== null) {
    const chunk = cleaned.slice(lastIndex, match.index).trim().replace(/^and\s+/i, '').trim();
    const afterStart = match.index + match[0].length;
    const nextSep = classifyBoundarySeparator(match[0], cleaned.slice(afterStart));
    if (chunk) {
      entries.push({ text: chunk, separatorBefore: pendingSep });
      pendingSep = nextSep;
    } else if (pendingSep !== null) {
      pendingSep = nextSep;
    }
    lastIndex = afterStart;
    if (match[0].length === 0) {
      CLAUSE_BOUNDARY_RE.lastIndex += 1;
    }
  }
  const tail = cleaned.slice(lastIndex).trim().replace(/^and\s+/i, '').trim();
  if (tail) entries.push({ text: tail, separatorBefore: pendingSep });
  return entries;
}

function splitRequestClauses(text) {
  return splitRequestClausesWithMeta(text).map((entry) => entry.text);
}

function resolveConceptForId(conceptId, grounding, catalog) {
  if (typeof conceptId !== 'string' || !conceptId) return null;
  if (Array.isArray(grounding?.matchedConcepts)) {
    const found = grounding.matchedConcepts.find((c) => c?.id === conceptId);
    if (found && Array.isArray(found.entities) && found.entities.length > 0) return found;
  }
  const byId = grounding?.conceptById;
  if (byId && ownGet(byId, conceptId)) return ownGet(byId, conceptId);
  if (catalog) {
    const fallback = getDefaultAtlasGrounding(catalog);
    return ownGet(fallback.conceptById, conceptId) ?? null;
  }
  return null;
}

function expandIntentForExecution(intent, grounding, catalog) {
  if (!isPlainObject(intent) || intent.action !== 'focus_concept') {
    return { intent, error: null };
  }
  const rawConceptIds = Array.isArray(intent.concepts)
    ? intent.concepts
    : typeof intent.concept === 'string' && intent.concept
      ? [intent.concept]
      : [];
  if (rawConceptIds.length === 0) {
    return {
      intent: null,
      error: {
        code: 'INTENT_UNKNOWN_CONCEPT',
        severity: 'error',
        path: '/intent/concepts',
        message: 'focus_concept requires at least one valid concept ID.',
      },
    };
  }
  const mergedEntities = [];
  const seen = new Set();
  for (let i = 0; i < rawConceptIds.length; i += 1) {
    const cid = rawConceptIds[i];
    const concept = resolveConceptForId(cid, grounding, catalog);
    if (!concept || !Array.isArray(concept.entities) || concept.entities.length === 0) {
      return {
        intent: null,
        error: {
          code: 'INTENT_UNKNOWN_CONCEPT',
          severity: 'error',
          path: Array.isArray(intent.concepts) ? `/intent/concepts/${i}` : '/intent/concept',
          target: typeof cid === 'string' ? cid : undefined,
          message: `Unknown concept ID "${String(cid ?? '')}".`,
        },
      };
    }
    for (const entityId of concept.entities) {
      if (!seen.has(entityId)) {
        seen.add(entityId);
        mergedEntities.push(entityId);
      }
    }
  }
  return {
    intent: {
      action: 'focus',
      entities: mergedEntities,
      hemisphere: intent.hemisphere ?? 'both',
      camera: intent.camera ?? null,
      keepCortex: intent.keepCortex !== false,
    },
    error: null,
  };
}

const QUALITATIVE_TRANSPARENT_TARGET = Object.freeze({ kind: 'max', value: 0.25, suggested: 0.04 });
const QUALITATIVE_OPAQUE_TARGET = Object.freeze({ kind: 'min', value: 0.5, suggested: 0.65 });
const TRANSPARENT_POLARITY_SRC =
  '(?:transparent|translucent|see[- ]?through|glass|ghost|faded|fade|transparency|translucency)';
const OPAQUE_POLARITY_SRC = '(?:opaque|solid)';
const INSUFFICIENT_PREFIX_SRC =
  "(?:not(?:\\s+(?:nearly|quite|very|so))?|isn't|aren't|is\\s+not|are\\s+not)";
const NOT_ENOUGH_TRANSPARENT_RE = new RegExp(
  `(?<![a-z-])\\b${INSUFFICIENT_PREFIX_SRC}\\s+(?:semi[- ]?)?${TRANSPARENT_POLARITY_SRC}\\s+enough\\b(?![-])`,
  'i',
);
const NOT_ENOUGH_OPAQUE_RE = new RegExp(
  `(?<![a-z-])\\b${INSUFFICIENT_PREFIX_SRC}\\s+${OPAQUE_POLARITY_SRC}\\s+enough\\b(?![-])`,
  'i',
);
const SYMMETRIC_NEG_OR_EXCESS_PREFIX_SRC =
  '(?:not(?:\\s+(?:so|too|that|very|as))?|no\\s+(?:longer|more)|never|less|stop\\s+(?:being|making\\s+(?:it|this|(?:the\\s+)?(?:cortex|brain|tissue)))|(?:(?:way|far|much)\\s+)?too)';
const NEGATED_TRANSPARENT_RE = new RegExp(
  `(?<![a-z-])\\b${SYMMETRIC_NEG_OR_EXCESS_PREFIX_SRC}\\s+(?:be\\s+)?(?:semi[- ]?)?${TRANSPARENT_POLARITY_SRC}\\b(?![-])(?!\\s+enough\\b)`,
  'i',
);
const NEGATED_OPAQUE_RE = new RegExp(
  `(?<![a-z-])\\b${SYMMETRIC_NEG_OR_EXCESS_PREFIX_SRC}\\s+(?:be\\s+)?${OPAQUE_POLARITY_SRC}\\b(?![-])(?!\\s+enough\\b)`,
  'i',
);
const POLARITY_STEM_RE =
  /(?:transparent|translucent|see[- ]?through|glass|ghost|fade|faded|transparency|translucency|opaque|solid)/i;
const TRANSPARENCY_NOUN_TOKENS = new Set(['transparency', 'translucency']);
const NOUN_DECREASE_VERBS = new Set(['decrease', 'reduce', 'lower', 'diminish', 'cut', 'remove', 'less']);
const NOUN_INCREASE_VERBS = new Set(['increase', 'raise', 'boost', 'add', 'more']);
const POSITIVE_TRANSPARENT_TOKENS = new Set([
  'transparent', 'transparency', 'translucent', 'translucency',
  'see-through', 'glass', 'ghost', 'fade', 'faded',
  'semi-transparent', 'semi-translucent',
]);
const POSITIVE_OPAQUE_TOKENS = new Set(['opaque', 'solid']);
const POSITIVE_FRAME_WORDS = new Set([
  'make', 'set', 'turn', 'render', 'go', 'look', 'be', 'become', 'keep',
  'show', 'display', 'view', 'use', 'give', 'get', 'change', 'switch', 'put',
  'it', 'its', 'this', 'that', 'the', 'a', 'an',
  'brain', 'cortex', 'cortical', 'surface', 'tissue', 'shell', 'layer',
  'outer', 'pial', 'whole', 'entire', 'cerebral', 'material', 'opacity',
  'left', 'right', 'both', 'bilateral', 'side', 'sides', 'half', 'hemisphere', 'hemispheres',
  'more', 'very', 'so', 'really', 'fully', 'completely', 'totally', 'entirely',
  'mostly', 'slightly', 'lightly', 'mildly', 'somewhat', 'partially', 'partly',
  'semi', 'super', 'extra', 'pretty', 'quite', 'bit', 'little', 'much', 'even',
  'with', 'to', 'as', 'of', 'in', 'for', 'at', 'into', 'on', 'and', 'also', 'plus',
  'please', 'now', 'again', 'just', 'me', 'us', 'i', 'we', 'you',
  'can', 'could', 'would', 'will', 'want', 'need', 'like',
  "cortex's", "brain's",
]);
const HANDLED_RESIDUE_EXTRA_WORDS = new Set(["it's", "that's", 'is', 'are', 'getting']);
const EXCESS_TOO_MATCH_RE = /^(?:(?:way|far|much)\s+)?too\b/i;

function isAllowedResidue(text, agreeingPolarityTokens = null, { allowCopula = false } = {}) {
  const tokens = text.match(/[a-z0-9]+(?:['-][a-z0-9]+)*/g) ?? [];
  return tokens.every(
    (w) =>
      POSITIVE_FRAME_WORDS.has(w) ||
      (allowCopula && HANDLED_RESIDUE_EXTRA_WORDS.has(w)) ||
      (agreeingPolarityTokens?.has(w) ?? false),
  );
}

function resolveQualitativeMaterialPolarity(norm) {
  const cleaned = norm
    .replace(/[\u2018\u2019\u2032]/g, "'")
    .toLowerCase()
    .replace(/\bsee\s+through\b/g, 'see-through');
  const rawWords = cleaned.match(/[a-z0-9]+(?:['-][a-z0-9]+)*/g) ?? [];

  // Step 1: insufficient polarity ("isn't opaque enough") -> wants MORE of that polarity (residue-gated; copula allowed)
  const notEnoughTransparentMatch = NOT_ENOUGH_TRANSPARENT_RE.exec(cleaned);
  const notEnoughOpaqueMatch = NOT_ENOUGH_OPAQUE_RE.exec(cleaned);
  const negatedTransparentMatch = NEGATED_TRANSPARENT_RE.exec(cleaned);
  const negatedOpaqueMatch = NEGATED_OPAQUE_RE.exec(cleaned);

  if (notEnoughOpaqueMatch || notEnoughTransparentMatch) {
    if (
      (notEnoughOpaqueMatch && notEnoughTransparentMatch) ||
      (notEnoughOpaqueMatch && negatedOpaqueMatch) ||
      (notEnoughTransparentMatch && negatedTransparentMatch)
    ) {
      return { materialTarget: null, ambiguous: true };
    }
    const match = notEnoughOpaqueMatch ?? notEnoughTransparentMatch;
    const residue = `${cleaned.slice(0, match.index)} ${cleaned.slice(match.index + match[0].length)}`;
    const agreeing = notEnoughOpaqueMatch ? POSITIVE_OPAQUE_TOKENS : POSITIVE_TRANSPARENT_TOKENS;
    if (!isAllowedResidue(residue, agreeing, { allowCopula: true })) {
      return { materialTarget: null, ambiguous: true };
    }
    return {
      materialTarget: notEnoughOpaqueMatch ? QUALITATIVE_OPAQUE_TARGET : QUALITATIVE_TRANSPARENT_TARGET,
      ambiguous: false,
    };
  }

  // Step 2a: symmetric transparency/translucency noun-direction table
  const hasTransparencyNoun = rawWords.some((w) => TRANSPARENCY_NOUN_TOKENS.has(w));
  if (hasTransparencyNoun) {
    const hasDec = rawWords.some((w) => NOUN_DECREASE_VERBS.has(w));
    const hasInc = rawWords.some((w) => NOUN_INCREASE_VERBS.has(w));
    if (hasDec || hasInc) {
      const remaining = rawWords.filter(
        (w) =>
          !TRANSPARENCY_NOUN_TOKENS.has(w) &&
          !NOUN_DECREASE_VERBS.has(w) &&
          !NOUN_INCREASE_VERBS.has(w),
      );
      if ((hasDec && hasInc) || !remaining.every((w) => POSITIVE_FRAME_WORDS.has(w))) {
        return { materialTarget: null, ambiguous: true };
      }
      return {
        materialTarget: hasDec ? QUALITATIVE_OPAQUE_TARGET : QUALITATIVE_TRANSPARENT_TARGET,
        ambiguous: false,
      };
    }
  }

  // Step 2b: symmetric explicit negation/excess (form-aware copula residue gate: copula only for `too`)
  if (negatedTransparentMatch || negatedOpaqueMatch) {
    if (negatedTransparentMatch && negatedOpaqueMatch) {
      return { materialTarget: null, ambiguous: true };
    }
    const match = negatedTransparentMatch ?? negatedOpaqueMatch;
    const residue = `${cleaned.slice(0, match.index)} ${cleaned.slice(match.index + match[0].length)}`;
    const agreeing = negatedTransparentMatch ? POSITIVE_OPAQUE_TOKENS : POSITIVE_TRANSPARENT_TOKENS;
    const isExcessToo = EXCESS_TOO_MATCH_RE.test(match[0]);
    if (!isAllowedResidue(residue, agreeing, { allowCopula: isExcessToo })) {
      return { materialTarget: null, ambiguous: true };
    }
    return {
      materialTarget: negatedTransparentMatch ? QUALITATIVE_OPAQUE_TARGET : QUALITATIVE_TRANSPARENT_TARGET,
      ambiguous: false,
    };
  }

  // Step 3: neutral opacity passthrough (e.g. "increase the opacity", "decrease the opacity")
  if (!POLARITY_STEM_RE.test(cleaned)) {
    return { materialTarget: null, ambiguous: false };
  }

  // Step 4: strict positive-frame allow-list gate (fail closed to clarify)
  const transTokens = [];
  const opaqueTokens = [];
  const otherTokens = [];
  for (const w of rawWords) {
    if (POSITIVE_TRANSPARENT_TOKENS.has(w)) transTokens.push(w);
    else if (POSITIVE_OPAQUE_TOKENS.has(w)) opaqueTokens.push(w);
    else otherTokens.push(w);
  }
  if (
    (transTokens.length > 0) !== (opaqueTokens.length > 0) &&
    otherTokens.every((w) => POSITIVE_FRAME_WORDS.has(w))
  ) {
    return {
      materialTarget:
        transTokens.length > 0 ? QUALITATIVE_TRANSPARENT_TARGET : QUALITATIVE_OPAQUE_TARGET,
      ambiguous: false,
    };
  }
  return { materialTarget: null, ambiguous: true };
}

function mergeCutawayTargets(existing, incoming) {
  if (!existing) return { target: incoming, ambiguous: false };
  if (!incoming) return { target: existing, ambiguous: false };
  if (Math.abs(existing.value - incoming.value) <= 1e-6) {
    return { target: existing, ambiguous: false };
  }
  return { target: null, ambiguous: true };
}

function mergeMaterialTargets(existing, incoming) {
  if (!existing) return { target: incoming, ambiguous: false };
  if (!incoming) return { target: existing, ambiguous: false };
  if (existing.kind === 'exact' && incoming.kind === 'exact') {
    if (Math.abs(existing.value - incoming.value) <= 1e-6) {
      return { target: existing, ambiguous: false };
    }
    return { target: null, ambiguous: true };
  }
  if (existing.kind === 'min' && incoming.kind === 'min') {
    return { target: incoming.value > existing.value ? incoming : existing, ambiguous: false };
  }
  if (existing.kind === 'max' && incoming.kind === 'max') {
    return { target: incoming.value < existing.value ? incoming : existing, ambiguous: false };
  }
  if (existing.kind === 'min' && incoming.kind === 'max') {
    return { target: null, ambiguous: true };
  }
  if (existing.kind === 'max' && incoming.kind === 'min') {
    return { target: null, ambiguous: true };
  }
  const exact = existing.kind === 'exact' ? existing : incoming;
  const bound = existing.kind === 'exact' ? incoming : existing;
  if (bound.kind === 'min' && exact.value >= bound.value - 1e-6) {
    return { target: exact, ambiguous: false };
  }
  if (bound.kind === 'max' && exact.value <= bound.value + 1e-6) {
    return { target: exact, ambiguous: false };
  }
  return { target: null, ambiguous: true };
}

function extractControlTargetsFromClause(clause) {
  if (!clause) return { cutawayTarget: null, materialTarget: null, hasAmbiguousControlTarget: false };
  const norm = clause
    .replace(/\bfrom\s+\d{1,3}(?:\.\d+)?\s*(?:%|percent\b)?\s+to\s+(?=\d)/gi, 'to ')
    .replace(/(?<![a-zA-Z0-9.])(\d{1,3})\s+percent\b/gi, '$1%');
  const cutawayReset = CUTAWAY_RESET_RE.test(norm);

  const rawTokens = [];
  const collect = (re, makeToken) => {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(norm)) !== null) {
      rawTokens.push(makeToken(m));
      if (m[0].length === 0) re.lastIndex += 1;
    }
  };

  // Priority 1: domain tokens
  collect(/\b(?:cut\s*away|cutaway|sliced?|cross[- ]?section|slab)\b/gi, (m) => ({
    kind: 'dom',
    priority: 1,
    domain: 'cutaway',
    sub: 'cutaway',
    start: m.index,
    end: m.index + m[0].length,
  }));
  collect(/\b(?:transparent|transparency|translucent|translucency|see[- ]?through|glass|ghost|fade|faded)\b/gi, (m) => ({
    kind: 'dom',
    priority: 1,
    domain: 'material',
    sub: 'transparent',
    start: m.index,
    end: m.index + m[0].length,
  }));
  collect(/\b(?:opacity|opaque|solid|tissueOpacity|material)\b/gi, (m) => ({
    kind: 'dom',
    priority: 1,
    domain: 'material',
    sub: 'opacity',
    start: m.index,
    end: m.index + m[0].length,
  }));

  // Priority 2: numeric tokens (percent > decimal > bare integer; never read digits from anatomy IDs)
  collect(/(?<![a-zA-Z0-9.])(\d{1,3})(?!\.\d)\s*%/g, (m) => {
    const rawNum = Number.parseInt(m[1], 10);
    return {
      kind: 'num',
      priority: 2,
      isPct: true,
      isDec: false,
      rawNum,
      valid: Number.isInteger(rawNum) && rawNum >= 0 && rawNum <= 100,
      start: m.index,
      end: m.index + m[0].length,
    };
  });
  collect(/(?<![a-zA-Z0-9.])(\d+\.\d+)(?!\s*%|[a-zA-Z0-9]|\.\d)/g, (m) => {
    const rawNum = Number.parseFloat(m[1]);
    return {
      kind: 'num',
      priority: 3,
      isPct: false,
      isDec: true,
      rawNum,
      valid: Number.isFinite(rawNum),
      start: m.index,
      end: m.index + m[0].length,
    };
  });
  collect(/(?<![a-zA-Z0-9.])(\d{1,3})(?!\s*%|[a-zA-Z0-9]|\.\d)/g, (m) => {
    const rawNum = Number.parseInt(m[1], 10);
    return {
      kind: 'num',
      priority: 4,
      isPct: false,
      isDec: false,
      rawNum,
      valid: Number.isInteger(rawNum) && rawNum >= 0 && rawNum <= 100,
      start: m.index,
      end: m.index + m[0].length,
    };
  });

  // Priority 5: separators
  collect(/[,;]+|\b(?:and|with|plus|but|then)\b|&/gi, (m) => ({
    kind: 'sep',
    priority: 5,
    start: m.index,
    end: m.index + m[0].length,
  }));

  // Resolve overlaps strictly by priority (then longer span)
  rawTokens.sort((a, b) => a.priority - b.priority || (b.end - b.start) - (a.end - a.start) || a.start - b.start);
  const tokens = [];
  for (const tok of rawTokens) {
    if (tok.kind === 'num' && !tok.valid) continue;
    const overlaps = tokens.some((kept) => tok.start < kept.end && tok.end > kept.start);
    if (!overlaps) tokens.push(tok);
  }
  tokens.sort((a, b) => a.start - b.start);

  // Build candidate adjacency edges (never crossing sep, another num, or another dom)
  const candidates = new Map();
  let cutawayDecimalAmbiguous = false;
  const domIndices = [];
  const numIndices = [];

  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i];
    if (tok.kind === 'dom') {
      domIndices.push(i);
      continue;
    }
    if (tok.kind !== 'num') continue;
    numIndices.push(i);
    const set = new Set();

    const left = i > 0 ? tokens[i - 1] : null;
    if (left?.kind === 'dom') {
      const gap = norm.slice(left.end, tok.start);
      if (left.domain === 'cutaway') {
        if (tok.isPct && gap.length <= 28) {
          set.add(i - 1);
        } else if (!tok.isPct && !tok.isDec && /^\s*(?:to|at|position|=)?\s*$/i.test(gap)) {
          set.add(i - 1);
        } else if (tok.isDec && /^\s*(?:to|at|position|=)?\s*$/i.test(gap)) {
          const right = i + 1 < tokens.length ? tokens[i + 1] : null;
          if (right?.kind !== 'dom' || right.domain !== 'material') {
            cutawayDecimalAmbiguous = true;
          }
        }
      } else if (left.domain === 'material') {
        if (tok.isPct && gap.length <= 28) {
          set.add(i - 1);
        } else if (tok.isDec && tok.rawNum >= 0 && tok.rawNum <= 1 && gap.length <= 28) {
          set.add(i - 1);
        } else if (!tok.isPct && !tok.isDec && (tok.rawNum === 0 || tok.rawNum === 1) && /^\s*(?:to|at|of|by|=)?\s*$/i.test(gap)) {
          set.add(i - 1);
        }
      }
    }

    const right = i + 1 < tokens.length ? tokens[i + 1] : null;
    if (right?.kind === 'dom') {
      const gap = norm.slice(tok.end, right.start);
      if (right.domain === 'cutaway') {
        if (tok.isPct && gap.length <= 20) {
          set.add(i + 1);
        }
      } else if (right.domain === 'material') {
        if (tok.isPct && gap.length <= 20) {
          set.add(i + 1);
        } else if (tok.isDec && tok.rawNum >= 0 && tok.rawNum <= 1 && gap.length <= 20) {
          set.add(i + 1);
        }
      }
    }

    if (set.size > 0) {
      candidates.set(i, set);
    }
  }

  // Exclusive iterative bipartite assignment
  const claimedDom = new Map();
  const ambiguousDom = new Set();
  const claimedNum = new Set();

  while (true) {
    for (const [nIdx, domSet] of candidates.entries()) {
      if (claimedNum.has(nIdx)) continue;
      for (const dIdx of [...domSet]) {
        if (claimedDom.has(dIdx) || ambiguousDom.has(dIdx)) {
          domSet.delete(dIdx);
        }
      }
    }
    const byUniqueDom = new Map();
    for (const [nIdx, domSet] of candidates.entries()) {
      if (claimedNum.has(nIdx) || domSet.size !== 1) continue;
      const [onlyDom] = domSet;
      if (!byUniqueDom.has(onlyDom)) byUniqueDom.set(onlyDom, []);
      byUniqueDom.get(onlyDom).push(nIdx);
    }
    if (byUniqueDom.size === 0) break;
    for (const [dIdx, nums] of byUniqueDom.entries()) {
      if (nums.length === 1) {
        claimedDom.set(dIdx, nums[0]);
        claimedNum.add(nums[0]);
      } else {
        ambiguousDom.add(dIdx);
      }
    }
  }

  // Any remaining unclaimed number with >=2 candidate domains makes all of them ambiguous
  for (const [nIdx, domSet] of candidates.entries()) {
    if (claimedNum.has(nIdx) || domSet.size < 2) continue;
    for (const dIdx of domSet) {
      ambiguousDom.add(dIdx);
    }
  }

  // Pure single-domain fallback (e.g. "cutaway the brain 50%" or "cortex opacity 0.2")
  const distinctDomains = new Set(domIndices.map((idx) => tokens[idx].domain));
  if (distinctDomains.size === 1 && claimedDom.size === 0 && ambiguousDom.size === 0) {
    const [onlyDomain] = distinctDomains;
    if (onlyDomain === 'cutaway' && !cutawayDecimalAmbiguous) {
      const pctNums = numIndices.filter((idx) => tokens[idx].isPct);
      if (pctNums.length === 1) {
        claimedDom.set(domIndices[0], pctNums[0]);
        claimedNum.add(pctNums[0]);
      }
    } else if (onlyDomain === 'material') {
      const pctNums = numIndices.filter((idx) => tokens[idx].isPct);
      const decNums = numIndices.filter(
        (idx) => tokens[idx].isDec && tokens[idx].rawNum >= 0 && tokens[idx].rawNum <= 1,
      );
      if (pctNums.length === 1 && decNums.length === 0) {
        claimedDom.set(domIndices[0], pctNums[0]);
        claimedNum.add(pctNums[0]);
      } else if (decNums.length === 1 && pctNums.length === 0) {
        claimedDom.set(domIndices[0], decNums[0]);
        claimedNum.add(decNums[0]);
      }
    }
  }

  // Convert claimed cutaway token
  let cutawayTarget = null;
  if (cutawayReset) {
    cutawayTarget = { kind: 'exact', value: 0 };
  } else if (!cutawayDecimalAmbiguous) {
    const cutawayClaims = [...claimedDom.entries()]
      .filter(([dIdx]) => tokens[dIdx].domain === 'cutaway')
      .map(([, nIdx]) => tokens[nIdx].rawNum);
    const uniqueCut = [...new Set(cutawayClaims)];
    if (uniqueCut.length === 1) {
      cutawayTarget = { kind: 'exact', value: uniqueCut[0] };
    }
  }

  // Convert claimed material token
  let materialTarget = null;
  let qualitativeAmbiguous = false;
  const materialDomIndices = domIndices.filter((dIdx) => tokens[dIdx].domain === 'material');
  const materialAmbiguous = materialDomIndices.some((dIdx) => ambiguousDom.has(dIdx));
  const materialClaims = [...claimedDom.entries()].filter(([dIdx]) => tokens[dIdx].domain === 'material');

  if (materialClaims.length > 0 && !materialAmbiguous) {
    const values = materialClaims.map(([dIdx, nIdx]) => {
      const dom = tokens[dIdx];
      const num = tokens[nIdx];
      const val = num.isPct
        ? (dom.sub === 'transparent' ? (100 - num.rawNum) / 100 : num.rawNum / 100)
        : (dom.sub === 'transparent' ? 1 - num.rawNum : num.rawNum);
      return Number(val.toFixed(4));
    });
    const uniqueMat = [...new Set(values)];
    if (uniqueMat.length === 1) {
      materialTarget = { kind: 'exact', value: uniqueMat[0] };
    }
  } else if (materialDomIndices.length > 0 && !materialAmbiguous && !cutawayDecimalAmbiguous) {
    const resolvedPolarity = resolveQualitativeMaterialPolarity(norm);
    materialTarget = resolvedPolarity.materialTarget;
    qualitativeAmbiguous = resolvedPolarity.ambiguous;
  }

  return {
    cutawayTarget,
    materialTarget,
    hasAmbiguousControlTarget: ambiguousDom.size > 0 || qualitativeAmbiguous,
  };
}

function extractControlTargetsFromClauses(cutawayClauses, materialClauses) {
  const seen = new Set();
  let cutawayTarget = null;
  let materialTarget = null;
  let hasAmbiguousControlTarget = false;
  let cutawayConflicted = false;
  let materialConflicted = false;
  for (const clause of [...(cutawayClauses ?? []), ...(materialClauses ?? [])]) {
    if (!clause || seen.has(clause)) continue;
    seen.add(clause);
    const parsed = extractControlTargetsFromClause(clause);
    if (parsed.hasAmbiguousControlTarget) {
      hasAmbiguousControlTarget = true;
    }
    if (!cutawayConflicted && parsed.cutawayTarget && cutawayClauses?.includes(clause)) {
      const mergedCut = mergeCutawayTargets(cutawayTarget, parsed.cutawayTarget);
      cutawayTarget = mergedCut.target;
      if (mergedCut.ambiguous) {
        cutawayConflicted = true;
        hasAmbiguousControlTarget = true;
      }
    }
    if (!materialConflicted && parsed.materialTarget && materialClauses?.includes(clause)) {
      const mergedMat = mergeMaterialTargets(materialTarget, parsed.materialTarget);
      materialTarget = mergedMat.target;
      if (mergedMat.ambiguous) {
        materialConflicted = true;
        hasAmbiguousControlTarget = true;
      }
    }
  }
  return { cutawayTarget, materialTarget, hasAmbiguousControlTarget };
}

const ATOMIC_VIEW_INTENT_BRANCHES = deepFreeze([
  {
    type: 'object',
    additionalProperties: false,
    required: ['action', 'concepts', 'hemisphere', 'camera', 'keepCortex'],
    properties: {
      action: { const: 'focus_concept' },
      concepts: {
        type: 'array',
        minItems: 1,
        maxItems: MAX_INTENT_CONCEPTS,
        items: { type: 'string', minLength: 1 },
      },
      hemisphere: { enum: ['both', 'L', 'R', 'keep'] },
      camera: { anyOf: [{ type: 'string', minLength: 1 }, { type: 'null' }] },
      keepCortex: { type: 'boolean' },
    },
  },
  // Legacy single-concept compatibility branch (mutually exclusive under oneOf via additionalProperties:false)
  {
    type: 'object',
    additionalProperties: false,
    required: ['action', 'concept', 'hemisphere', 'camera', 'keepCortex'],
    properties: {
      action: { const: 'focus_concept' },
      concept: { type: 'string', minLength: 1 },
      hemisphere: { enum: ['both', 'L', 'R', 'keep'] },
      camera: { anyOf: [{ type: 'string', minLength: 1 }, { type: 'null' }] },
      keepCortex: { type: 'boolean' },
    },
  },
  {
    type: 'object',
    additionalProperties: false,
    required: ['action', 'entities', 'hemisphere', 'camera', 'keepCortex'],
    properties: {
      action: { const: 'focus' },
      entities: {
        type: 'array',
        minItems: 1,
        maxItems: MAX_INTENT_ENTITIES,
        items: { type: 'string', minLength: 1 },
      },
      hemisphere: { enum: ['both', 'L', 'R', 'keep'] },
      camera: { anyOf: [{ type: 'string', minLength: 1 }, { type: 'null' }] },
      keepCortex: { type: 'boolean' },
    },
  },
  {
    type: 'object',
    additionalProperties: false,
    required: ['action', 'entities', 'hemisphere'],
    properties: {
      action: { const: 'add' },
      entities: {
        type: 'array',
        minItems: 1,
        maxItems: MAX_INTENT_ENTITIES,
        items: { type: 'string', minLength: 1 },
      },
      hemisphere: { enum: ['both', 'L', 'R', 'keep'] },
    },
  },
  {
    type: 'object',
    additionalProperties: false,
    required: ['action', 'entities'],
    properties: {
      action: { const: 'hide' },
      entities: {
        type: 'array',
        minItems: 1,
        maxItems: MAX_INTENT_ENTITIES,
        items: { type: 'string', minLength: 1 },
      },
    },
  },
  {
    type: 'object',
    additionalProperties: false,
    required: ['action', 'scope', 'entities', 'side'],
    properties: {
      action: { const: 'hemisphere' },
      scope: { enum: ['global', 'entity'] },
      entities: {
        type: 'array',
        maxItems: MAX_INTENT_ENTITIES,
        items: { type: 'string', minLength: 1 },
      },
      side: { enum: ['L', 'R', 'both'] },
    },
  },
  {
    type: 'object',
    additionalProperties: false,
    required: ['action', 'preset'],
    properties: {
      action: { const: 'camera' },
      preset: { type: 'string', minLength: 1 },
    },
  },
  {
    type: 'object',
    additionalProperties: false,
    required: ['action', 'position'],
    properties: {
      action: { const: 'cutaway' },
      position: { type: 'integer', minimum: 0, maximum: 100 },
    },
  },
  {
    type: 'object',
    additionalProperties: false,
    required: ['action', 'tissueOpacity'],
    properties: {
      action: { const: 'material' },
      tissueOpacity: { type: 'number', minimum: 0, maximum: 1 },
    },
  },
  {
    type: 'object',
    additionalProperties: false,
    required: ['action', 'playing', 'speed', 'settled'],
    properties: {
      action: { const: 'playback' },
      playing: { type: 'boolean' },
      speed: { type: 'integer', minimum: 15, maximum: 160 },
      settled: { type: 'boolean' },
    },
  },
  {
    type: 'object',
    additionalProperties: false,
    required: ['action', 'preset'],
    properties: {
      action: { const: 'filter_preset' },
      preset: { type: 'string', minLength: 1 },
    },
  },
  {
    type: 'object',
    additionalProperties: false,
    required: ['action', 'mode', 'setA', 'setB'],
    properties: {
      action: { const: 'filter_custom' },
      mode: { enum: ['all', 'touches-any', 'connects-within', 'connects-between'] },
      setA: {
        type: 'array',
        maxItems: MAX_INTENT_ENTITIES,
        items: { type: 'string', minLength: 1 },
      },
      setB: {
        type: 'array',
        maxItems: MAX_INTENT_ENTITIES,
        items: { type: 'string', minLength: 1 },
      },
    },
  },
  {
    type: 'object',
    additionalProperties: false,
    required: ['action', 'selected', 'emphasized', 'strength'],
    properties: {
      action: { const: 'select' },
      selected: { anyOf: [{ type: 'string', minLength: 1 }, { type: 'null' }] },
      emphasized: {
        type: 'array',
        maxItems: MAX_INTENT_ENTITIES,
        items: { type: 'string', minLength: 1 },
      },
      strength: { type: 'number', minimum: 0, maximum: 1 },
    },
  },
  {
    type: 'object',
    additionalProperties: false,
    required: ['action', 'speedDegPerSec'],
    properties: {
      action: { const: 'turntable' },
      speedDegPerSec: { type: 'number', minimum: -20, maximum: 20 },
    },
  },
  {
    type: 'object',
    additionalProperties: false,
    required: ['action', 'reason'],
    properties: {
      action: { const: 'already_satisfied' },
      reason: { type: 'string' },
    },
  },
  {
    type: 'object',
    additionalProperties: false,
    required: ['action', 'reason'],
    properties: {
      action: { const: 'clarify' },
      reason: { type: 'string' },
    },
  },
]);

/**
 * Full canonical ViewIntent JSON Schema (validated CSP-safely via `compileSchema`).
 * Contains ZERO string-length caps on strings.
 */
export const VIEW_INTENT_SCHEMA = deepFreeze({
  oneOf: [
    ...ATOMIC_VIEW_INTENT_BRANCHES,
    {
      type: 'object',
      additionalProperties: false,
      required: ['action', 'steps'],
      properties: {
        action: { const: 'compound' },
        steps: {
          type: 'array',
          minItems: 1,
          maxItems: MAX_COMPOUND_STEPS,
          items: { oneOf: ATOMIC_VIEW_INTENT_BRANCHES },
        },
      },
    },
  ],
});

function resolveGroundingIndex(groundingOrCatalog) {
  if (!groundingOrCatalog || typeof groundingOrCatalog !== 'object') return null;
  if (groundingOrCatalog.entityRecords) return groundingOrCatalog;
  if (groundingOrCatalog.index?.entityRecords) return groundingOrCatalog.index;
  if (groundingOrCatalog.catalog) return getDefaultAtlasGrounding(groundingOrCatalog.catalog);
  if (groundingOrCatalog.entitiesById) return getDefaultAtlasGrounding(groundingOrCatalog);
  return null;
}

function resolveGrounding(groundingOrCatalog, request, snapshot) {
  if (groundingOrCatalog && Array.isArray(groundingOrCatalog.candidateEntityIds)) {
    return groundingOrCatalog;
  }
  const index = resolveGroundingIndex(groundingOrCatalog) ?? createAtlasGrounding({});
  return groundAtlasRequest(index, request, { snapshot });
}

function resolveCatalogFromArgs(grounding, catalog) {
  if (catalog && typeof catalog === 'object') return catalog;
  if (grounding?.catalog && typeof grounding.catalog === 'object') return grounding.catalog;
  if (grounding?.index?.catalog && typeof grounding.index.catalog === 'object') {
    return grounding.index.catalog;
  }
  return null;
}

function uniquePush(target, values) {
  for (const v of values) {
    if (typeof v === 'string' && v && !target.includes(v)) {
      target.push(v);
    }
  }
}

function extractClauseSide(clauseText) {
  const cleaned = stripCameraFromSidePhrases(clauseText);
  const mentionsBoth =
    /\bbilateral\b|\bboth\s+(?:sides|hemispheres)\b|\bleft(?:\s+side)?\s+(?:and|or|as\s+well\s+as)\s+(?:on\s+|in\s+)?(?:the\s+)?right\b|\bright(?:\s+side)?\s+(?:and|or|as\s+well\s+as)\s+(?:on\s+|in\s+)?(?:the\s+)?left\b/i.test(
      cleaned,
    );
  const mentionsLeft = /\bleft\b|\bl\s+only\b/i.test(cleaned);
  const mentionsRight = /\bright\b|\br\s+only\b/i.test(cleaned);
  const hasHemiCue = HEMISPHERE_RE.test(cleaned);
  const side = mentionsBoth
    ? 'both'
    : mentionsLeft && !mentionsRight
      ? 'L'
      : mentionsRight && !mentionsLeft
        ? 'R'
        : null;
  return { hasHemiCue, mentionsLeft, mentionsRight, mentionsBoth, side };
}

function detectPreservedDomains(clause) {
  const preserved = [];
  if (DO_NOT_CUTAWAY_RE.test(clause)) {
    preserved.push('cutaway');
  }
  for (const re of PRESERVE_SPAN_PATTERNS) {
    const m = re.exec(clause);
    if (!m) continue;
    const span = m[1] ?? '';
    if (CUTAWAY_RE.test(span)) preserved.push('cutaway');
    if (MATERIAL_RE.test(span)) preserved.push('material');
    if (PLAYBACK_RE.test(span)) preserved.push('playback');
    if (FILTER_RE.test(span) || FILTER_ID_RE.test(span)) preserved.push('filter');
    if (hasExplicitCameraCue(span) || /\b(?:camera|view|angle)\b/i.test(span)) {
      preserved.push('camera');
    }
    if (HEMISPHERE_RE.test(span)) preserved.push('hemisphere');
    if (TURNTABLE_RE.test(span)) preserved.push('turntable');
    if (SELECT_RE.test(span)) preserved.push('select');
  }
  return [...new Set(preserved)];
}

const SOFT_BOUNDARY_TAIL_ALLOW = new Set([
  'the', 'a', 'an', 'in', 'on', 'of', 'for', 'at', 'to', 'from',
  'left', 'right', 'both', 'bilateral', 'hemisphere', 'hemispheres', 'side', 'sides', 'half', 'only',
  'area', 'areas', 'region', 'regions', 'tract', 'tracts', 'pathway', 'pathways',
  'stream', 'streams', 'layer', 'layers', 'surface', 'cortex', 'brain',
  'view', 'camera', 'front', 'back', 'rear', 'top', 'above', 'lateral',
  'anterior', 'posterior', 'dorsal', 'superior', 'home', 'overview', 'please',
]);
const DANGLING_TAIL_END_WORDS = new Set(['the', 'a', 'an', 'in', 'on', 'of', 'for', 'at', 'to', 'from']);
const CONTROL_ANCHOR_WORDS = new Set([
  'cutaway', 'slice', 'slab', 'cross-section', 'filter', 'fibres', 'fibers',
  'playback', 'animation', 'speed', 'turntable', 'selection',
  'cortex', 'brain', 'surface', 'hemisphere', 'hemispheres', 'left', 'right',
  'both', 'bilateral', 'side', 'sides', 'view', 'camera', 'front', 'back',
  'rear', 'top', 'above', 'lateral', 'anterior', 'posterior', 'dorsal', 'superior',
  'home', 'overview', 'nuclei', 'nucleus', 'areas', 'area', 'regions', 'region',
  'tracts', 'tract', 'pathways', 'pathway', 'streams', 'stream', 'eyes', 'eye',
]);
const PREV_CLAUSE_NEGATOR_RE =
  /\b(?:not|never|no|none|nothing|neither|nor|rather|instead|except|minus|without|avoid|quit|cease|stop|nope|anything|enough|[a-z]+n't)\b/i;
const EXPLICIT_BUT_MATERIAL_RE =
  /\b(?:make|set|turn|render|keep|leave|change|switch|decrease|reduce|lower|diminish|cut|remove|increase|raise|boost|add|stop|not|never|less|too|no\s+longer|no\s+more|isn't|aren't)\b/i;

function addTokenFragments(target, text) {
  if (typeof text !== 'string' || !text) return;
  const lower = text.replace(/[\u2018\u2019\u2032]/g, "'").toLowerCase();
  for (const tok of lower.split(/[^a-z0-9'-]+/)) {
    if (tok) target.add(tok);
  }
  for (const tok of lower.split(/[^a-z0-9]+/)) {
    if (tok) target.add(tok);
  }
}

function collectGroundedTokens(prevGrounding, index, catalog) {
  const tokens = new Set();
  const entitiesById = catalog?.entitiesById ?? {};
  for (const ent of prevGrounding?.matchedEntities ?? []) {
    addTokenFragments(tokens, ent?.id);
    addTokenFragments(tokens, ent?.label);
    const fullEnt = ent?.id ? ownGet(entitiesById, ent.id) : null;
    if (fullEnt) {
      addTokenFragments(tokens, fullEnt.label);
      addTokenFragments(tokens, fullEnt.shortLabel);
      addTokenFragments(tokens, fullEnt.atlasId);
      for (const alias of fullEnt.aliases ?? []) addTokenFragments(tokens, alias);
    }
  }
  const conceptById = index?.conceptById ?? {};
  for (const concept of prevGrounding?.matchedConcepts ?? []) {
    addTokenFragments(tokens, concept?.id);
    addTokenFragments(tokens, concept?.label);
    const fullConcept = concept?.id ? ownGet(conceptById, concept.id) : null;
    for (const kw of fullConcept?.keywords ?? []) addTokenFragments(tokens, kw);
  }
  for (const preset of prevGrounding?.matchedPresets ?? []) {
    addTokenFragments(tokens, preset?.id);
    addTokenFragments(tokens, preset?.label);
  }
  for (const cam of prevGrounding?.matchedCameraPresets ?? []) {
    addTokenFragments(tokens, typeof cam === 'string' ? cam : cam?.id);
  }
  return tokens;
}

const INDEPENDENT_MATERIAL_CLAUSE_START_RE =
  /^(?:(?:please|also|then|now)\s+)*(?:make|set|turn|render|keep|leave|change|switch|adjust|increase|decrease|raise|lower|reduce|diminish|cut|remove|boost|add|stop|not|never|less|too|no\s+longer|no\s+more|isn't|aren't)\b/i;
const LEADING_ACTION_VERB_RE =
  /^(?:(?:please|also|then|now)\s+)*(?:show|display|visualize|view|focus|isolate|add|include|hide|remove|disable|enable|select|highlight|emphasize|keep|make|set|turn|switch|apply|filter|play|pause|resume|reset|clear|restore|use|change|move|adjust|increase|decrease|raise|lower|reduce|start|stop|spin|rotate|look)\b/i;

function isCleanSoftBoundaryPrevChunk(prevChunk, prevGrounding, index, catalog) {
  if (typeof prevChunk !== 'string') return false;
  const cleaned = prevChunk.replace(/[\u2018\u2019\u2032]/g, "'").toLowerCase();
  const prevWords = cleaned.match(/[a-z0-9]+(?:['-][a-z0-9]+)*/g) ?? [];
  if (prevWords.length === 0) return false;
  const isPureReset =
    !NEGATED_HIDE_RE.test(cleaned) &&
    detectPreservedDomains(cleaned).length === 0 &&
    (CUTAWAY_RESET_RE.test(cleaned) ||
      FILTER_RESET_RE.test(cleaned) ||
      TURNTABLE_RESET_RE.test(cleaned) ||
      SELECT_RESET_RE.test(cleaned));
  if (!isPureReset && PREV_CLAUSE_NEGATOR_RE.test(cleaned)) {
    return false;
  }
  const groundedTokens = collectGroundedTokens(prevGrounding, index, catalog);
  let lastAnchorIdx = -1;
  for (let k = 0; k < prevWords.length; k += 1) {
    const w = prevWords[k];
    if (
      groundedTokens.has(w) ||
      (w.endsWith('s') && groundedTokens.has(w.slice(0, -1))) ||
      /^\d+(?:\.\d+)?$/.test(w) ||
      CONTROL_ANCHOR_WORDS.has(w)
    ) {
      lastAnchorIdx = k;
    }
  }
  const tail = prevWords.slice(lastAnchorIdx + 1);
  if (
    tail.length > 0 &&
    (!tail.every((w) => SOFT_BOUNDARY_TAIL_ALLOW.has(w)) ||
      DANGLING_TAIL_END_WORDS.has(tail[tail.length - 1]))
  ) {
    return false;
  }
  return true;
}

function createLeftContextCleaner(clauseEntries, groundClause, index, catalog) {
  const memo = new Array(clauseEntries.length);
  return (ci) => {
    if (ci <= 0) return false;
    const start = ci - 1;
    if (memo[start] !== undefined) return memo[start];
    const stack = [];
    let k = start;
    let resolved = false;
    while (k >= 0) {
      if (memo[k] !== undefined) {
        resolved = memo[k];
        break;
      }
      const prevText = clauseEntries[k].text;
      if (!isCleanSoftBoundaryPrevChunk(prevText, groundClause(prevText), index, catalog)) {
        memo[k] = false;
        resolved = false;
        break;
      }
      const normPrev = prevText.replace(/[\u2018\u2019\u2032]/g, "'");
      if (k === 0 || LEADING_ACTION_VERB_RE.test(normPrev)) {
        memo[k] = true;
        resolved = true;
        break;
      }
      stack.push(k);
      k -= 1;
    }
    for (let i = stack.length - 1; i >= 0; i -= 1) {
      memo[stack[i]] = resolved;
    }
    return memo[start];
  };
}

/**
 * Unified clause-scoped request-domain analyzer consumed identically by
 * `formatIntentSchemaSummary`, `buildIntentGenerationSchema`, `compileViewIntent`,
 * and `validateViewEffect`.
 *
 * @param {string} request
 * @param {object} [grounding]
 * @param {object} [snapshot]
 */
export function analyzeRequestDomains(request, grounding, snapshot) {
  const text = normalizeRequestText(request);
  const grounded =
    grounding && Array.isArray(grounding.candidateEntityIds)
      ? grounding
      : grounding
        ? resolveGrounding(grounding, text, snapshot)
        : null;
  const index = resolveGroundingIndex(grounding);
  const catalog = resolveCatalogFromArgs(grounded ?? grounding, null);
  const entitiesById = catalog?.entitiesById ?? {};
  const visibleEntities = Array.isArray(snapshot?.visibility?.entities)
    ? snapshot.visibility.entities
    : [];
  const visibleSet = new Set(visibleEntities);
  const filterSelectorsById = catalog?.fibreFilterSelectorsById ?? {};

  const clauseEntries = splitRequestClausesWithMeta(text);
  const clauses = clauseEntries.map((entry) => entry.text);
  const preserved = {
    cutaway: false,
    material: false,
    playback: false,
    filter: false,
    camera: false,
    hemisphere: false,
    turntable: false,
  };

  let cutaway = false;
  let material = false;
  let playback = false;
  let filter = false;
  let camera = false;
  let hemisphere = false;
  let turntable = false;
  let select = false;
  let wantsClearSelection = false;
  let wantsResetFilter = false;
  let wantsCustomFilter = false;
  let filterModeHint = null;
  let resetOrAll = RESET_OR_ALL_RE.test(text);
  let explicitNoOp = EXPLICIT_NO_OP_RE.test(text);
  let hasUnmatchedAnatomyAction = false;
  let hasUnsupportedHemisphereConflict = false;
  let hasOrphanedSoftBoundaryMaterial = false;

  const cutawayClauses = [];
  const materialClauses = [];
  const filterClauses = [];

  const focusConceptList = [];
  const focusConceptSeen = new Set();
  const focusSpecificEntityIds = [];
  const focusCandidateEntityIds = [];
  const addEntityIds = [];
  const hideEntityIds = [];
  const sideHideTargets = [];
  const excludedEntityIds = [];
  const hemisphereEntityIds = [];
  const selectEntityIds = [];
  const filterEndpointIds = [];
  const explicitFilterPresets = [];
  const requestedCameraPresets = [];
  const perEntityHemispheres = Object.create(null);
  const assignEntityHemisphere = (id, side) => {
    const prev = ownGet(perEntityHemispheres, id);
    if (prev && prev !== side) {
      hasUnsupportedHemisphereConflict = true;
      return;
    }
    perEntityHemispheres[id] = side;
  };
  let globalHemisphereSide = null;
  let hasFocusClause = false;
  let hasAddClause = false;
  let hasHideClause = false;
  let prevClauseAction = null;
  let prevWasKeepEntity = false;

  const clauseGroundingCache = new Map();
  const groundClause = (clauseText) => {
    if (clauses.length === 1 && grounded) return grounded;
    if (!index) return grounded;
    if (!clauseGroundingCache.has(clauseText)) {
      clauseGroundingCache.set(clauseText, groundAtlasRequest(index, clauseText, { snapshot }));
    }
    return clauseGroundingCache.get(clauseText);
  };
  const isLeftContextClean = createLeftContextCleaner(clauseEntries, groundClause, index, catalog);

  for (let ci = 0; ci < clauseEntries.length; ci += 1) {
    const { text: clause, separatorBefore } = clauseEntries[ci];
    if (EXPLICIT_NO_OP_RE.test(clause)) {
      explicitNoOp = true;
      continue;
    }

    // 1. Preservation & negated-hide polarity gate (runs before every positive reset/filter/control/hide branch!)
    const isNegatedHideClause = NEGATED_HIDE_RE.test(clause);
    if (isNegatedHideClause) {
      const hasExplicitControlNoun =
        CUTAWAY_RE.test(clause) ||
        MATERIAL_RE.test(clause) ||
        PLAYBACK_RE.test(clause) ||
        FILTER_RE.test(clause) ||
        FILTER_ID_RE.test(clause) ||
        hasExplicitCameraCue(clause) ||
        TURNTABLE_RE.test(clause) ||
        SELECT_RE.test(clause) ||
        /\bhemispheres?\b/i.test(clause);
      if (!hasExplicitControlNoun) {
        const ng = groundClause(clause);
        const hasNonCortexEntity =
          (ng?.specificEntityIds?.length ?? 0) > 0 ||
          (ng?.candidateEntityIds ?? []).some((id) => id !== 'layer.cortex');
        if (hasNonCortexEntity) {
          hasUnmatchedAnatomyAction = true;
          prevWasKeepEntity = false;
          continue;
        }
      }
    }
    const preservedHere = detectPreservedDomains(clause);
    if (preservedHere.length > 0) {
      for (const dom of preservedHere) preserved[dom] = true;
      continue;
    }
    if (isNegatedHideClause) {
      hasUnmatchedAnatomyAction = true;
      prevWasKeepEntity = false;
      continue;
    }

    // 2. Negative exclusion clause following a positive focus clause ("show V1, not V2")
    const negExclMatch = NEGATIVE_EXCLUSION_CLAUSE_RE.exec(clause);
    if (
      negExclMatch &&
      (prevClauseAction === 'focus' || prevClauseAction === 'add') &&
      !CUTAWAY_RE.test(clause) &&
      !MATERIAL_RE.test(clause) &&
      !FILTER_RE.test(clause)
    ) {
      const exclG = index ? groundAtlasRequest(index, negExclMatch[1], { snapshot }) : null;
      const exclIds =
        exclG && exclG.specificEntityIds.length > 0
          ? exclG.specificEntityIds
          : exclG?.candidateEntityIds ?? [];
      uniquePush(excludedEntityIds, exclIds);
      continue;
    }

    const cg = groundClause(clause);
    const clauseSpecific = (cg?.specificEntityIds ?? []).filter(
      (id) => !catalog || Boolean(ownGet(entitiesById, id)),
    );
    const clauseCandidates = (cg?.candidateEntityIds ?? []).filter(
      (id) => !catalog || Boolean(ownGet(entitiesById, id)),
    );
    const clauseConcepts = Array.isArray(cg?.matchedConcepts)
      ? cg.matchedConcepts.filter((c) => c?.id && Array.isArray(c.entities) && c.entities.length > 0)
      : [];

    // 3. Control-reset cues (must precede generic HIDE_VERB_RE!)
    const isCutawayReset = CUTAWAY_RESET_RE.test(clause);
    const isFilterReset = FILTER_RESET_RE.test(clause);
    const isSelectReset = SELECT_RESET_RE.test(clause);
    const isTurntableReset = TURNTABLE_RESET_RE.test(clause);

    const cCutaway = (CUTAWAY_RE.test(clause) || isCutawayReset) && !preserved.cutaway;
    const cMaterial = MATERIAL_RE.test(clause) && !preserved.material;
    const cTurntable =
      (TURNTABLE_RE.test(clause) || isTurntableReset) &&
      snapshot?.controlPolicy?.mode !== 'explore' &&
      !preserved.turntable;
    const clauseForPlayback = clause.replace(TURNTABLE_SPEED_PHRASE_RE, ' ');
    const cPlayback = PLAYBACK_RE.test(clauseForPlayback) && !preserved.playback;
    const cFilter = (FILTER_RE.test(clause) || FILTER_ID_RE.test(clause) || isFilterReset) && !preserved.filter;
    const cSelect = (SELECT_RE.test(clause) || isSelectReset) && !preserved.select;
    const cCamera =
      !preserved.camera &&
      !cFilter &&
      (hasExplicitCameraCue(clause) || (cg?.matchedCameraPresets?.length ?? 0) > 0);

    if (cCutaway) {
      cutaway = true;
      cutawayClauses.push(clause);
    }
    if (cMaterial) {
      material = true;
      materialClauses.push(clause);
      if (ci > 0) {
        const normClauseForGate = clause.replace(/[\u2018\u2019\u2032]/g, "'");
        const isSubordinatingSep =
          separatorBefore === 'with' || separatorBefore === 'but' || separatorBefore === 'while';
        const isIndependentMaterialClause =
          (separatorBefore === 'and' || separatorBefore === 'hard') &&
          (INDEPENDENT_MATERIAL_CLAUSE_START_RE.test(normClauseForGate) || /\d/.test(normClauseForGate));
        if (isSubordinatingSep || !isIndependentMaterialClause) {
          const prevClean = isLeftContextClean(ci);
          if (
            !prevClean ||
            (separatorBefore === 'but' && !EXPLICIT_BUT_MATERIAL_RE.test(normClauseForGate))
          ) {
            hasOrphanedSoftBoundaryMaterial = true;
          }
        }
      }
    }
    if (cPlayback) playback = true;
    if (cTurntable) turntable = true;
    if (cCamera) {
      camera = true;
      uniquePush(requestedCameraPresets, cg?.matchedCameraPresets ?? []);
    }
    if (cSelect) {
      select = true;
      if (isSelectReset) {
        wantsClearSelection = true;
      } else {
        const selTargets = clauseSpecific.length > 0 ? clauseSpecific : clauseCandidates;
        if (selTargets.length === 0) {
          hasUnmatchedAnatomyAction = true;
        } else {
          uniquePush(selectEntityIds, selTargets);
        }
      }
    }

    // 4. Filter clause handling (keep filter endpoints out of focus!)
    if (cFilter) {
      filter = true;
      filterClauses.push(clause);
      const clausePresets = (cg?.matchedPresets ?? [])
        .map((p) => p?.id)
        .filter((id) => typeof id === 'string' && (!catalog || ownGet(catalog.fibreFilterPresetsById, id)));
      const hasBetweenCue = BETWEEN_FILTER_CUE_RE.test(clause);
      const hasWithinCue = WITHIN_FILTER_CUE_RE.test(clause);
      const hasTouchesCue = TOUCHES_FILTER_CUE_RE.test(clause);
      const hasRelationCue = hasBetweenCue || hasWithinCue || hasTouchesCue;
      const clauseSelectorEndpoints = [
        ...(clauseSpecific.length > 0 ? clauseSpecific : clauseCandidates).filter(
          (id) => !catalog || Boolean(ownGet(filterSelectorsById, id)),
        ),
        ...(cg?.matchedSpecialSelectors ?? [])
          .map((s) => s.id)
          .filter((id) => !catalog || Boolean(ownGet(filterSelectorsById, id))),
      ];
      const hasCustomCue =
        CUSTOM_FILTER_CUE_RE.test(clause) ||
        (cg?.matchedSpecialSelectors?.length ?? 0) > 0;
      const isPureReset =
        isFilterReset &&
        !hasRelationCue &&
        clauseSelectorEndpoints.length === 0 &&
        (cg?.matchedSpecialSelectors?.length ?? 0) === 0;
      if (isPureReset) {
        wantsResetFilter = true;
        wantsCustomFilter = true;
      } else if (hasCustomCue || hasRelationCue || (clausePresets.length === 0 && clauseSelectorEndpoints.length >= 2)) {
        wantsCustomFilter = true;
        uniquePush(filterEndpointIds, clauseSelectorEndpoints);
        if (hasBetweenCue && !hasWithinCue) {
          filterModeHint = 'connects-between';
        } else if (hasWithinCue && !hasBetweenCue) {
          filterModeHint = 'connects-within';
        } else if (hasBetweenCue && hasWithinCue) {
          filterModeHint = 'connects';
        } else if (hasTouchesCue) {
          filterModeHint = 'touches';
        }
      } else if (clausePresets.length > 0) {
        uniquePush(explicitFilterPresets, clausePresets);
      } else if (clauseSelectorEndpoints.length > 0) {
        wantsCustomFilter = true;
        uniquePush(filterEndpointIds, clauseSelectorEndpoints);
      }
      prevClauseAction = 'filter';
      prevWasKeepEntity = false;
      continue;
    }

    // 5. Hemisphere parsing for this clause
    const hemiInfo = extractClauseSide(clause);
    const hasHemisphericCandidate = clauseCandidates.some((id) => {
      const ent = ownGet(entitiesById, id);
      return !ent || ent.hemisphereMode !== 'none';
    });
    const allCandidatesNonHemispheric =
      clauseCandidates.length > 0 && !hasHemisphericCandidate && !/\bhemisphere/i.test(clause);
    const cHemi = hemiInfo.hasHemiCue && !allCandidatesNonHemispheric && !preserved.hemisphere;
    const cSide = cHemi ? hemiInfo.side : null;

    // 6. Action verbs for anatomy
    const cNegatedShow = NEGATED_SHOW_RE.test(clause);
    const cNegatedHide = NEGATED_HIDE_RE.test(clause);
    const cHideVerb =
      !cNegatedHide &&
      !isCutawayReset &&
      !isFilterReset &&
      !isSelectReset &&
      !isTurntableReset &&
      HIDE_VERB_RE.test(clause);
    const cKeepEntityClause =
      /^keep\b/i.test(clause) &&
      clauseCandidates.length > 0 &&
      !cMaterial &&
      !cCutaway;
    const isControlPlusJoin =
      clauseCandidates.length === 0 &&
      (cCutaway || cMaterial || cPlayback || cTurntable || cCamera || cFilter) &&
      !/\b(?:also|add|include|along\s+with|in\s+addition|together\s+with)\b/i.test(clause);
    const cAddVerb =
      (!isControlPlusJoin && ADD_VERB_RE.test(clause)) ||
      (prevWasKeepEntity && SHOW_VERB_RE.test(clause));
    const cShowVerb = SHOW_VERB_RE.test(clause);

    if (cNegatedHide) {
      hasUnmatchedAnatomyAction = true;
      prevWasKeepEntity = false;
      continue;
    }

    // Control-only operand guard: "make cortex transparent" / "cutaway the brain"
    const onlyCortexCandidate =
      clauseCandidates.length === 1 && clauseCandidates[0] === 'layer.cortex';
    const isControlOnlyCortex =
      onlyCortexCandidate &&
      (cMaterial || cCutaway) &&
      !cHideVerb &&
      !cNegatedShow &&
      !cAddVerb &&
      !/\b(?:isolate|focus|only\s+show)\s+(?:the\s+)?(?:cortex|brain)\b/i.test(clause);

    const isSelectOnlyClause =
      cSelect && !cShowVerb && !cHideVerb && !cNegatedShow && !cAddVerb;
    const isControlOnlyClause =
      (cCutaway || cMaterial || cPlayback || cTurntable || cCamera) &&
      !cShowVerb &&
      !cHideVerb &&
      !cNegatedShow &&
      !cAddVerb &&
      (clauseCandidates.length === 0 || isControlOnlyCortex);
    const isPureCameraShowClause =
      cCamera &&
      (cg?.matchedCameraPresets?.length ?? 0) > 0 &&
      cShowVerb &&
      !cHideVerb &&
      !cNegatedShow &&
      !cAddVerb &&
      !cSelect &&
      !cCutaway &&
      !cMaterial &&
      !cPlayback &&
      !cTurntable &&
      clauseCandidates.length === 0 &&
      clauseConcepts.length === 0 &&
      !hemiInfo.hasHemiCue &&
      !/\b(?:focus|isolate)\b/i.test(clause) &&
      !hasUnresolvedControlOperand(clause);

    if (isControlOnlyCortex || isSelectOnlyClause || isControlOnlyClause || isPureCameraShowClause) {
      if (
        hemiInfo.hasHemiCue &&
        !cCamera &&
        !isSelectOnlyClause &&
        (clauseCandidates.length === 0 || isControlOnlyCortex) &&
        hasUnresolvedControlOperand(clause)
      ) {
        hasUnmatchedAnatomyAction = true;
        prevWasKeepEntity = false;
        continue;
      }
      if (cHemi && !cCamera) {
        if (
          clauseCandidates.length === 0 &&
          /\b(?:hemisphere|hemispheres|side|sides|half)\b/i.test(clause) &&
          !hasUnresolvedControlOperand(clause)
        ) {
          hemisphere = true;
          if (cSide) {
            globalHemisphereSide = cSide;
          }
        } else if (clauseCandidates.length > 0 && !isControlOnlyCortex) {
          hemisphere = true;
        }
      }
      prevWasKeepEntity = false;
      continue;
    }

    if (cKeepEntityClause) {
      prevWasKeepEntity = true;
      prevClauseAction = 'keep';
      continue;
    }

    // 7. Negated-show or Hide clause
    if (cNegatedShow || cHideVerb) {
      const targets = clauseSpecific.length > 0 ? clauseSpecific : clauseCandidates;
      if (targets.length === 0) {
        if (!HIDE_ALL_RE.test(clause)) {
          hasUnmatchedAnatomyAction = true;
        } else {
          hasHideClause = true;
        }
      } else if (cSide === 'L' || cSide === 'R') {
        hemisphere = true;
        for (const id of targets) {
          sideHideTargets.push({ entityId: id, hideSide: cSide });
        }
      } else {
        hasHideClause = true;
        uniquePush(hideEntityIds, targets);
      }
      prevClauseAction = 'hide';
      prevWasKeepEntity = false;
      continue;
    }

    // 8. Add clause
    if (cAddVerb) {
      const targets = clauseSpecific.length > 0 ? clauseSpecific : clauseCandidates;
      if (targets.length === 0) {
        hasUnmatchedAnatomyAction = true;
      } else {
        hasAddClause = true;
        uniquePush(addEntityIds, targets);
        if (cHemi) {
          hemisphere = true;
          if (cSide) {
            for (const id of targets) {
              const ent = ownGet(entitiesById, id);
              if (!ent || ent.hemisphereMode !== 'none') {
                assignEntityHemisphere(id, cSide);
              }
            }
          }
        }
      }
      prevClauseAction = 'add';
      prevWasKeepEntity = false;
      continue;
    }

    // 8.5 Carry add/hide across coordinated verbless clauses ("also show left V1 and right FG4")
    if (
      !cShowVerb &&
      !cHideVerb &&
      !cNegatedShow &&
      !cAddVerb &&
      (prevClauseAction === 'add' || prevClauseAction === 'hide') &&
      clauseCandidates.length > 0
    ) {
      const targets = clauseSpecific.length > 0 ? clauseSpecific : clauseCandidates;
      if (prevClauseAction === 'add') {
        hasAddClause = true;
        uniquePush(addEntityIds, targets);
        if (cHemi) {
          hemisphere = true;
          if (cSide) {
            for (const id of targets) {
              const ent = ownGet(entitiesById, id);
              if (!ent || ent.hemisphereMode !== 'none') {
                assignEntityHemisphere(id, cSide);
              }
            }
          }
        }
      } else if (cSide === 'L' || cSide === 'R') {
        hemisphere = true;
        for (const id of targets) {
          sideHideTargets.push({ entityId: id, hideSide: cSide });
        }
      } else {
        hasHideClause = true;
        uniquePush(hideEntityIds, targets);
      }
      prevWasKeepEntity = false;
      continue;
    }

    // 9. Explicit hemisphere-only clause (e.g. "left hemisphere globally", "Set left ILF hemisphere")
    const isBareHemiClause =
      cHemi &&
      !cShowVerb &&
      prevClauseAction !== 'focus' &&
      (clauseCandidates.length === 0 || /\bhemisphere\b/i.test(clause));
    if (isBareHemiClause) {
      hemisphere = true;
      const targets = (clauseSpecific.length > 0 ? clauseSpecific : clauseCandidates).filter(
        (id) => {
          const ent = ownGet(entitiesById, id);
          return !ent || ent.hemisphereMode !== 'none';
        },
      );
      if (targets.length === 0) {
        if (isStandaloneGlobalHemisphereClause(clause) && cSide) {
          globalHemisphereSide = cSide;
        } else {
          hasUnmatchedAnatomyAction = true;
        }
      } else {
        uniquePush(hemisphereEntityIds, targets);
        if (cSide) {
          for (const id of targets) assignEntityHemisphere(id, cSide);
        }
      }
      prevClauseAction = 'hemisphere';
      prevWasKeepEntity = false;
      continue;
    }

    // 10. Focus / Show clause (including bare-verb-less continuation after focus, e.g. "right FG4")
    const hasAnatomyMatches = clauseCandidates.length > 0 || clauseConcepts.length > 0;
    if (hasAnatomyMatches) {
      hasFocusClause = true;
      for (const c of clauseConcepts) {
        if (!focusConceptSeen.has(c.id)) {
          focusConceptSeen.add(c.id);
          focusConceptList.push(c);
        }
      }
      uniquePush(focusSpecificEntityIds, clauseSpecific);
      uniquePush(focusCandidateEntityIds, clauseCandidates);

      if (cHemi) {
        hemisphere = true;
        const isHemiEntity = (id) => {
          const ent = ownGet(entitiesById, id);
          return !ent || ent.hemisphereMode !== 'none';
        };
        if (hemiInfo.mentionsLeft && hemiInfo.mentionsRight && !hemiInfo.mentionsBoth) {
          // Mixed sides inside a single unsplit clause: attribute per coordinated segment
          // for both "left X ... right Y" and "X on the left ... Y on the right".
          const assigned = Object.create(null);
          let attributedGroups = 0;
          let conflict = false;
          if (index) {
            const rawSegments = stripCameraFromSidePhrases(clause)
              .split(/\s*(?:,|;|\band\b|\bwith\b|\bvs\.?\b|\bversus\b)\s*/i)
              .map((s) => s.trim())
              .filter(Boolean);
            const segments = [];
            for (const seg of rawSegments) {
              const sh = extractClauseSide(seg);
              if (sh.mentionsLeft && sh.mentionsRight && !sh.mentionsBoth) {
                const postChunks = [];
                const postRe = /\b(?:on|in)\s+(?:the\s+)?(?:left|right)(?:\s+(?:side|hemisphere))?\b/gi;
                let lastIdx = 0;
                let pm;
                while ((pm = postRe.exec(seg)) !== null) {
                  const endIdx = pm.index + pm[0].length;
                  const piece = seg.slice(lastIdx, endIdx).trim();
                  if (piece) postChunks.push(piece);
                  lastIdx = endIdx;
                }
                const tail = seg.slice(lastIdx).trim();
                if (tail) postChunks.push(tail);
                const chunks = postChunks.length >= 2
                  ? postChunks
                  : seg.split(/\s+(?=(?:left|right)\b)/i).map((s) => s.trim()).filter(Boolean);
                segments.push(...chunks);
              } else {
                segments.push(seg);
              }
            }
            for (const seg of segments) {
              const segHemi = extractClauseSide(seg);
              const sg = groundAtlasRequest(index, seg, { snapshot });
              const rawTargets = sg.specificEntityIds.length > 0 ? sg.specificEntityIds : sg.candidateEntityIds;
              const segTargets = rawTargets.filter(isHemiEntity);
              if (segTargets.length === 0) {
                if (segHemi.mentionsLeft || segHemi.mentionsRight) {
                  conflict = true;
                  break;
                }
                continue;
              }
              if (segHemi.side !== 'L' && segHemi.side !== 'R') {
                conflict = true;
                break;
              }
              attributedGroups += 1;
              for (const id of segTargets) {
                if (ownGet(assigned, id) && assigned[id] !== segHemi.side) {
                  conflict = true;
                  break;
                }
                assigned[id] = segHemi.side;
              }
              if (conflict) break;
            }
          }
          const clauseHemiTargets = (clauseSpecific.length > 0 ? clauseSpecific : clauseCandidates).filter(isHemiEntity);
          const allTargetsAssigned = clauseHemiTargets.every((id) => Boolean(ownGet(assigned, id)));
          const assignedSides = Object.values(assigned);
          if (
            !conflict
            && attributedGroups >= 2
            && allTargetsAssigned
            && assignedSides.includes('L')
            && assignedSides.includes('R')
          ) {
            for (const [id, side] of Object.entries(assigned)) {
              assignEntityHemisphere(id, side);
            }
          } else {
            hasUnsupportedHemisphereConflict = true;
          }
        } else if (cSide) {
          const hemiTargets = (clauseSpecific.length > 0 ? clauseSpecific : clauseCandidates).filter(isHemiEntity);
          for (const id of hemiTargets) {
            assignEntityHemisphere(id, cSide);
          }
        }
      }
      prevClauseAction = 'focus';
      prevWasKeepEntity = false;
      continue;
    }

    // 11. No grounded entities in this clause: allow global hemisphere ONLY if standalone
    if (cHemi) {
      if (isStandaloneGlobalHemisphereClause(clause)) {
        hemisphere = true;
        if (cSide) {
          globalHemisphereSide = cSide;
        } else if (hemiInfo.mentionsLeft && hemiInfo.mentionsRight && !hemiInfo.mentionsBoth) {
          hasUnsupportedHemisphereConflict = true;
        }
        prevClauseAction = 'hemisphere';
      } else {
        hasUnmatchedAnatomyAction = true;
      }
      prevWasKeepEntity = false;
      continue;
    }

    if (SHOW_ALL_RE.test(clause) || RESET_OR_ALL_RE.test(clause)) {
      resetOrAll = true;
      prevWasKeepEntity = false;
      continue;
    }

    if (cShowVerb || clause.length > 0) {
      hasUnmatchedAnatomyAction = true;
      prevWasKeepEntity = false;
    }
  }

  // Apply negative exclusions ("show V1, not V2")
  const excludedSet = new Set(excludedEntityIds);
  const filteredFocusSpecific = focusSpecificEntityIds.filter((id) => !excludedSet.has(id));
  const filteredFocusCandidates = focusCandidateEntityIds.filter((id) => !excludedSet.has(id));
  for (const exId of excludedSet) {
    delete perEntityHemispheres[exId];
  }

  // Resolve side-scoped hides against current snapshot
  const sideHideAsHemisphere = [];
  const effectiveHideEntityIds = [...hideEntityIds];
  for (const { entityId, hideSide } of sideHideTargets) {
    const entity = ownGet(entitiesById, entityId);
    const isVisNow = visibleSet.has(entityId);
    const beforeEff =
      isVisNow && entity && snapshot?.hemispheres?.global
        ? entityEffectiveHemispheres(snapshot, entity)
        : { L: false, R: false, any: false };
    const oppositeSide = hideSide === 'L' ? 'R' : 'L';
    const keepOpposite = Boolean(beforeEff[oppositeSide]);

    if (!entity || entity.hemisphereMode === 'bilateral') {
      if (keepOpposite) {
        sideHideAsHemisphere.push({ entityId, side: oppositeSide, hideSide });
        uniquePush(hemisphereEntityIds, [entityId]);
      } else {
        hasHideClause = true;
        uniquePush(effectiveHideEntityIds, [entityId]);
      }
    } else if (entity.hemisphereMode === 'global') {
      if (!keepOpposite) {
        hasHideClause = true;
        uniquePush(effectiveHideEntityIds, [entityId]);
      } else {
        // Check if dropping hideSide globally would alter any other visible entity
        const conflictsOther = visibleEntities.some((otherId) => {
          if (otherId === entityId) return false;
          const otherEnt = ownGet(entitiesById, otherId);
          if (!otherEnt || otherEnt.hemisphereMode === 'none') return false;
          const otherEff = entityEffectiveHemispheres(snapshot, otherEnt);
          return Boolean(otherEff[hideSide]);
        });
        if (conflictsOther) {
          hasUnsupportedHemisphereConflict = true;
        } else {
          globalHemisphereSide = oppositeSide;
        }
      }
    } else {
      hasUnsupportedHemisphereConflict = true;
    }
  }

  // Check scoped entity hemisphere conflicts (both dropping AND widening unrelated entity masks!)
  if (!hasFocusClause && !globalHemisphereSide && snapshot?.hemispheres?.global) {
    const g = snapshot.hemispheres.global;
    const targetedIds = new Set([
      ...addEntityIds,
      ...hideEntityIds,
      ...hemisphereEntityIds,
      ...sideHideTargets.map((s) => s.entityId),
    ]);
    for (const id of [...new Set([...addEntityIds, ...hemisphereEntityIds])]) {
      const wantSide = ownGet(perEntityHemispheres, id);
      const ent = ownGet(entitiesById, id);
      if (!ent || ent.hemisphereMode === 'none') continue;
      if (ent.hemisphereMode === 'global' && (wantSide === 'L' || wantSide === 'R')) {
        const dropSide = wantSide === 'L' ? 'R' : 'L';
        const conflictsOther = visibleEntities.some((otherId) => {
          if (otherId === id || targetedIds.has(otherId)) return false;
          const otherEnt = ownGet(entitiesById, otherId);
          if (!otherEnt || otherEnt.hemisphereMode === 'none') return false;
          const otherEff = entityEffectiveHemispheres(snapshot, otherEnt);
          return Boolean(otherEff[dropSide]) || (!g[wantSide] && !otherEff[wantSide]);
        });
        if (conflictsOther) {
          hasUnsupportedHemisphereConflict = true;
        }
      } else if (ent.hemisphereMode === 'bilateral') {
        const needL = wantSide === 'L' || wantSide === 'both';
        const needR = wantSide === 'R' || wantSide === 'both';
        const isAddTarget = addEntityIds.includes(id);
        if ((needL && !g.L) || (needR && !g.R) || (isAddTarget && !wantSide && !g.L && !g.R)) {
          const conflictsOther = visibleEntities.some((otherId) => {
            if (otherId === id || targetedIds.has(otherId)) return false;
            const otherEnt = ownGet(entitiesById, otherId);
            if (!otherEnt || otherEnt.hemisphereMode === 'none') return false;
            const otherEff = entityEffectiveHemispheres(snapshot, otherEnt);
            return (needL && !g.L && !otherEff.L) || (needR && !g.R && !otherEff.R);
          });
          if (conflictsOther || (isAddTarget && !wantSide && !g.L && !g.R)) {
            hasUnsupportedHemisphereConflict = true;
          }
        }
      }
    }
  }

  // Check mixed-hemisphere states across perEntityHemispheres
  const perEntitySides = Object.values(perEntityHemispheres);
  const distinctPerEntitySides = [...new Set(perEntitySides)];
  const hasMixedHemispheres = distinctPerEntitySides.length >= 2;
  if (hasMixedHemispheres && hasFocusClause) {
    const focusHemiTargets = (filteredFocusSpecific.length > 0 ? filteredFocusSpecific : filteredFocusCandidates).filter(
      (id) => {
        if (id === 'layer.cortex' || id === 'layer.labels') return false;
        const ent = ownGet(entitiesById, id);
        return !ent || ent.hemisphereMode !== 'none';
      },
    );
    if (focusHemiTargets.some((id) => !ownGet(perEntityHemispheres, id))) {
      hasUnsupportedHemisphereConflict = true;
    }
  }
  if (hasMixedHemispheres) {
    // Global-only entity with a single side conflicts with any entity needing the opposite side
    for (const [id, wantSide] of Object.entries(perEntityHemispheres)) {
      if (wantSide !== 'L' && wantSide !== 'R') continue;
      const ent = ownGet(entitiesById, id);
      if (ent?.hemisphereMode === 'global') {
        const dropSide = wantSide === 'L' ? 'R' : 'L';
        const needsDropSide = Object.entries(perEntityHemispheres).some(
          ([otherId, otherSide]) =>
            otherId !== id && (otherSide === dropSide || otherSide === 'both'),
        );
        if (needsDropSide) {
          hasUnsupportedHemisphereConflict = true;
        }
      }
    }
  }

  // Determine unified requestedHemisphere (null when mixed or unrequested)
  const requestedHemisphere = hasMixedHemispheres
    ? null
    : distinctPerEntitySides.length === 1
      ? distinctPerEntitySides[0]
      : globalHemisphereSide;

  const focus =
    hasFocusClause && (filteredFocusCandidates.length > 0 || focusConceptList.length > 0);
  const add = hasAddClause && addEntityIds.length > 0;
  const hide = hasHideClause && effectiveHideEntityIds.length > 0;

  const { cutawayTarget, materialTarget, hasAmbiguousControlTarget } =
    cutaway || material
      ? extractControlTargetsFromClauses(cutaway ? cutawayClauses : [], material ? materialClauses : [])
      : { cutawayTarget: null, materialTarget: null, hasAmbiguousControlTarget: false };
  const finalAmbiguousControlTarget = hasAmbiguousControlTarget || hasOrphanedSoftBoundaryMaterial;

  const nonEntityDomain =
    cutaway || material || playback || filter || camera || hemisphere || turntable || select;

  const unmatched = grounded ? Boolean(grounded.unmatched) : false;

  const hasAnyConcreteDomain =
    focus ||
    add ||
    hide ||
    cutaway ||
    material ||
    playback ||
    filter ||
    camera ||
    hemisphere ||
    turntable ||
    select;

  const forceClarify =
    hasUnsupportedHemisphereConflict ||
    hasUnmatchedAnatomyAction ||
    finalAmbiguousControlTarget ||
    (unmatched && !hasAnyConcreteDomain && !resetOrAll && !explicitNoOp && !Object.values(preserved).some(Boolean));

  // Count distinct active domains for compound eligibility
  let activeDomainCount = 0;
  if (focus) activeDomainCount += 1;
  if (add) activeDomainCount += 1;
  if (hide) activeDomainCount += 1;
  if (cutaway) activeDomainCount += 1;
  if (material) activeDomainCount += 1;
  if (playback) activeDomainCount += 1;
  if (filter) activeDomainCount += 1;
  if (camera) activeDomainCount += 1;
  if (
    hemisphere &&
    (hasMixedHemispheres ||
      sideHideAsHemisphere.length > 0 ||
      Boolean(globalHemisphereSide) ||
      (!focus && !add))
  ) {
    activeDomainCount += 1;
  }
  if (turntable) activeDomainCount += 1;
  if (select) activeDomainCount += 1;

  const allowCompound = !forceClarify && (activeDomainCount >= 2 || hasMixedHemispheres);

  return {
    cutaway,
    material,
    playback,
    filter,
    camera,
    hemisphere,
    requestedHemisphere,
    globalHemisphereSide,
    perEntityHemispheres,
    hasMixedHemispheres,
    add,
    hide,
    turntable,
    select,
    wantsClearSelection,
    focus,
    resetOrAll,
    explicitNoOp,
    nonEntityDomain,
    unmatched,
    forceClarify,
    preserved,
    cutawayTarget,
    materialTarget,
    wantsResetFilter,
    wantsCustomFilter,
    filterModeHint,
    explicitFilterPresets,
    filterEndpointIds,
    requestedCameraPresets,
    focusConcepts: focusConceptList,
    focusSpecificEntityIds: filteredFocusSpecific,
    focusCandidateEntityIds: filteredFocusCandidates,
    addEntityIds,
    hideEntityIds: effectiveHideEntityIds,
    sideHideTargets,
    sideHideAsHemisphere,
    excludedEntityIds,
    hemisphereEntityIds,
    selectEntityIds,
    activeDomainCount,
    allowCompound,
  };
}

/**
 * Builds a tightly gated, regex-free JSON Schema (no string-length caps) for Wllama
 * GBNF structured decoding of `{ intent, explanation }`.
 *
 * @param {string} request
 * @param {object} grounding
 * @param {object} snapshot
 */
export function buildIntentGenerationSchema(request, grounding, snapshot) {
  const normalizedRequest = normalizeRequestText(request);
  const catalog = resolveCatalogFromArgs(grounding, null);
  const grounded =
    grounding && Array.isArray(grounding.candidateEntityIds)
      ? grounding
      : resolveGrounding(grounding, normalizedRequest, snapshot);
  const domains = analyzeRequestDomains(normalizedRequest, grounded, snapshot);

  const clarifyBranch = {
    type: 'object',
    additionalProperties: false,
    required: ['action', 'reason'],
    properties: {
      action: { const: 'clarify' },
      reason: { type: 'string' },
    },
  };

  const alreadySatisfiedBranch = {
    type: 'object',
    additionalProperties: false,
    required: ['action', 'reason'],
    properties: {
      action: { const: 'already_satisfied' },
      reason: { type: 'string' },
    },
  };

  if (domains.forceClarify) {
    return {
      type: 'object',
      additionalProperties: false,
      required: ['intent', 'explanation'],
      properties: {
        intent: { oneOf: [clarifyBranch] },
        explanation: { type: 'string' },
      },
    };
  }

  const entitiesById = catalog?.entitiesById ?? {};
  const visibleEntities = Array.isArray(snapshot?.visibility?.entities)
    ? snapshot.visibility.entities
    : [];

  const cameraPresetIds = catalog
    ? Object.keys(catalog.cameraPresets ?? {}).sort()
    : domains.requestedCameraPresets;
  const filterPresetIds = catalog
    ? Object.keys(catalog.fibreFilterPresetsById ?? {}).sort()
    : domains.explicitFilterPresets;
  const filterSelectorIds = catalog
    ? Object.keys(catalog.fibreFilterSelectorsById ?? {}).sort()
    : [];

  const branches = [];

  // 1. focus_concept (preferred when curated concept(s) cover the focus clause)
  const focusConcepts = domains.focusConcepts;
  const focusConceptIds = focusConcepts.map((c) => c.id);
  const conceptEntitySet = new Set(focusConcepts.flatMap((c) => c.entities));
  const hasOutsideSpecificEntity = domains.focusSpecificEntityIds.some(
    (id) => !conceptEntitySet.has(id),
  );
  const canUseFocusConcept =
    domains.focus &&
    focusConceptIds.length > 0 &&
    !domains.hasMixedHemispheres &&
    domains.excludedEntityIds.length === 0;
  const preferFocusConceptOnly = canUseFocusConcept && !hasOutsideSpecificEntity;

  if (canUseFocusConcept) {
    const conceptCount = Math.min(MAX_INTENT_CONCEPTS, focusConceptIds.length);
    branches.push({
      type: 'object',
      additionalProperties: false,
      required: ['action', 'concepts', 'hemisphere', 'camera', 'keepCortex'],
      properties: {
        action: { const: 'focus_concept' },
        concepts: {
          type: 'array',
          minItems: conceptCount,
          maxItems: conceptCount,
          items: { enum: focusConceptIds },
        },
        hemisphere: domains.requestedHemisphere
          ? { enum: [domains.requestedHemisphere] }
          : domains.hemisphere
            ? { enum: ['both', 'L', 'R', 'keep'] }
            : { enum: ['both', 'keep'] },
        camera:
          domains.camera && cameraPresetIds.length > 0
            ? { anyOf: [{ enum: cameraPresetIds }, { type: 'null' }] }
            : { type: 'null' },
        keepCortex: { type: 'boolean' },
      },
    });
  }

  // 2. focus (entity-level when not fully covered by focus_concept, or mixed hemispheres)
  const focusEntities =
    domains.focusCandidateEntityIds.length > 0
      ? domains.focusCandidateEntityIds
      : domains.resetOrAll && SHOW_ALL_RE.test(String(request ?? ''))
        ? visibleEntities.slice(0, 12)
        : [];
  if (!preferFocusConceptOnly && domains.focus && focusEntities.length > 0) {
    branches.push({
      type: 'object',
      additionalProperties: false,
      required: ['action', 'entities', 'hemisphere', 'camera', 'keepCortex'],
      properties: {
        action: { const: 'focus' },
        entities: {
          type: 'array',
          minItems: 1,
          maxItems: MAX_INTENT_ENTITIES,
          items: { enum: focusEntities },
        },
        hemisphere: domains.hasMixedHemispheres
          ? { enum: ['both', 'keep'] }
          : domains.requestedHemisphere
            ? { enum: [domains.requestedHemisphere] }
            : domains.hemisphere
              ? { enum: ['both', 'L', 'R', 'keep'] }
              : { enum: ['both', 'keep'] },
        camera:
          domains.camera && cameraPresetIds.length > 0
            ? { anyOf: [{ enum: cameraPresetIds }, { type: 'null' }] }
            : { type: 'null' },
        keepCortex: { type: 'boolean' },
      },
    });
  }

  // 3. add (strictly grounded add targets)
  if (domains.add && domains.addEntityIds.length > 0) {
    const addSides = domains.addEntityIds
      .map((id) => ownGet(domains.perEntityHemispheres, id))
      .filter(Boolean);
    const uniqueAddSides = [...new Set(addSides)];
    branches.push({
      type: 'object',
      additionalProperties: false,
      required: ['action', 'entities', 'hemisphere'],
      properties: {
        action: { const: 'add' },
        entities: {
          type: 'array',
          minItems: 1,
          maxItems: MAX_INTENT_ENTITIES,
          items: { enum: domains.addEntityIds },
        },
        hemisphere: domains.hasMixedHemispheres
          ? { enum: ['L', 'R', 'keep', 'both'] }
          : uniqueAddSides.length === 1
            ? { enum: [uniqueAddSides[0]] }
            : domains.requestedHemisphere
              ? { enum: [domains.requestedHemisphere] }
              : snapshot?.hemispheres?.global && (!snapshot.hemispheres.global.L || !snapshot.hemispheres.global.R)
                ? { enum: ['keep'] }
                : { enum: ['keep', 'both'] },
      },
    });
  }

  // 4. hide (strictly grounded hide targets; no display-order fallback!)
  if (domains.hide) {
    const hidePool =
      domains.hideEntityIds.length > 0
        ? domains.hideEntityIds
        : HIDE_ALL_RE.test(String(request ?? ''))
          ? visibleEntities.slice(0, 16)
          : [];
    if (hidePool.length > 0) {
      branches.push({
        type: 'object',
        additionalProperties: false,
        required: ['action', 'entities'],
        properties: {
          action: { const: 'hide' },
          entities: {
            type: 'array',
            minItems: 1,
            maxItems: MAX_INTENT_ENTITIES,
            items: { enum: hidePool },
          },
        },
      });
    }
  }

  // 5. hemisphere (strictly scoped to global vs entity based on the request!)
  if (domains.hemisphere) {
    const entityHemiPool = [
      ...new Set([
        ...Object.keys(domains.perEntityHemispheres),
        ...domains.hemisphereEntityIds,
        ...domains.sideHideAsHemisphere.map((s) => s.entityId),
      ]),
    ].filter((id) => {
      if (!catalog) return true;
      const ent = ownGet(entitiesById, id);
      return ent && ent.hemisphereMode !== 'none';
    });

    const allowGlobal =
      Boolean(domains.globalHemisphereSide) ||
      (entityHemiPool.length === 0 && !domains.focus && !domains.add);
    const allowEntity = entityHemiPool.length > 0;

    const sideValues = new Set();
    if (domains.globalHemisphereSide) sideValues.add(domains.globalHemisphereSide);
    for (const s of Object.values(domains.perEntityHemispheres)) sideValues.add(s);
    for (const sh of domains.sideHideAsHemisphere) sideValues.add(sh.side);
    const sideEnum = sideValues.size > 0 ? [...sideValues] : ['L', 'R', 'both'];

    if (allowGlobal && !allowEntity) {
      branches.push({
        type: 'object',
        additionalProperties: false,
        required: ['action', 'scope', 'entities', 'side'],
        properties: {
          action: { const: 'hemisphere' },
          scope: { enum: ['global'] },
          entities: { type: 'array', maxItems: 0 },
          side: { enum: sideEnum },
        },
      });
    } else if (allowEntity && !allowGlobal) {
      branches.push({
        type: 'object',
        additionalProperties: false,
        required: ['action', 'scope', 'entities', 'side'],
        properties: {
          action: { const: 'hemisphere' },
          scope: { enum: ['entity'] },
          entities: {
            type: 'array',
            minItems: 1,
            maxItems: MAX_INTENT_ENTITIES,
            items: { enum: entityHemiPool },
          },
          side: { enum: sideEnum },
        },
      });
    } else if (allowGlobal && allowEntity) {
      branches.push({
        type: 'object',
        additionalProperties: false,
        required: ['action', 'scope', 'entities', 'side'],
        properties: {
          action: { const: 'hemisphere' },
          scope: { enum: ['global', 'entity'] },
          entities: {
            type: 'array',
            maxItems: MAX_INTENT_ENTITIES,
            items: { enum: entityHemiPool },
          },
          side: { enum: sideEnum },
        },
      });
    }
  }

  // 6. camera
  if (domains.camera && cameraPresetIds.length > 0) {
    const camEnum =
      domains.requestedCameraPresets.length > 0 ? domains.requestedCameraPresets : cameraPresetIds;
    branches.push({
      type: 'object',
      additionalProperties: false,
      required: ['action', 'preset'],
      properties: {
        action: { const: 'camera' },
        preset: { enum: camEnum },
      },
    });
  }

  // 7. cutaway
  if (domains.cutaway) {
    branches.push({
      type: 'object',
      additionalProperties: false,
      required: ['action', 'position'],
      properties: {
        action: { const: 'cutaway' },
        position: { type: 'integer', minimum: 0, maximum: 100 },
      },
    });
  }

  // 8. material
  if (domains.material) {
    branches.push({
      type: 'object',
      additionalProperties: false,
      required: ['action', 'tissueOpacity'],
      properties: {
        action: { const: 'material' },
        tissueOpacity: { type: 'number', minimum: 0, maximum: 1 },
      },
    });
  }

  // 9. playback
  if (domains.playback) {
    branches.push({
      type: 'object',
      additionalProperties: false,
      required: ['action', 'playing', 'speed', 'settled'],
      properties: {
        action: { const: 'playback' },
        playing: { type: 'boolean' },
        speed: { type: 'integer', minimum: 15, maximum: 160 },
        settled: { type: 'boolean' },
      },
    });
  }

  // 10. filter_preset & filter_custom
  if (domains.filter) {
    if (domains.wantsResetFilter) {
      branches.push({
        type: 'object',
        additionalProperties: false,
        required: ['action', 'mode', 'setA', 'setB'],
        properties: {
          action: { const: 'filter_custom' },
          mode: { enum: ['all'] },
          setA: { type: 'array', maxItems: 0 },
          setB: { type: 'array', maxItems: 0 },
        },
      });
    } else if (domains.explicitFilterPresets.length > 0 && !domains.wantsCustomFilter) {
      branches.push({
        type: 'object',
        additionalProperties: false,
        required: ['action', 'preset'],
        properties: {
          action: { const: 'filter_preset' },
          preset: { enum: domains.explicitFilterPresets },
        },
      });
    } else if (domains.wantsCustomFilter) {
      const selectorSet = new Set(filterSelectorIds);
      const customSelectors = domains.filterEndpointIds.filter(
        (id) => !catalog || selectorSet.has(id),
      );
      const allowedModes =
        domains.filterModeHint === 'connects-between'
          ? ['connects-between']
          : domains.filterModeHint === 'connects-within'
            ? ['connects-within']
            : domains.filterModeHint === 'connects'
              ? ['connects-between', 'connects-within']
              : domains.filterModeHint === 'touches'
                ? ['touches-any']
                : ['touches-any', 'connects-within', 'connects-between'];
      if (customSelectors.length > 0) {
        branches.push({
          type: 'object',
          additionalProperties: false,
          required: ['action', 'mode', 'setA', 'setB'],
          properties: {
            action: { const: 'filter_custom' },
            mode: { enum: allowedModes },
            setA: {
              type: 'array',
              minItems: 1,
              maxItems: MAX_INTENT_ENTITIES,
              items: { enum: customSelectors },
            },
            setB: {
              type: 'array',
              maxItems: MAX_INTENT_ENTITIES,
              items: { enum: customSelectors },
            },
          },
        });
      }
    } else if (filterPresetIds.length > 0) {
      branches.push({
        type: 'object',
        additionalProperties: false,
        required: ['action', 'preset'],
        properties: {
          action: { const: 'filter_preset' },
          preset: { enum: filterPresetIds },
        },
      });
    }
  }

  // 11. select (strictly grounded select pool, plus bilateral :L/:R emphasis refs)
  if (domains.select) {
    const selectPool = domains.wantsClearSelection ? [] : domains.selectEntityIds;
    const emphasizedPool = [];
    for (const id of selectPool) {
      emphasizedPool.push(id);
      const ent = ownGet(entitiesById, id);
      if (ent?.hemisphereMode === 'bilateral') {
        emphasizedPool.push(`${id}:L`, `${id}:R`);
      }
    }
    branches.push({
      type: 'object',
      additionalProperties: false,
      required: ['action', 'selected', 'emphasized', 'strength'],
      properties: {
        action: { const: 'select' },
        selected:
          selectPool.length > 0
            ? { anyOf: [{ enum: selectPool }, { type: 'null' }] }
            : { type: 'null' },
        emphasized:
          emphasizedPool.length > 0
            ? {
              type: 'array',
              maxItems: MAX_INTENT_ENTITIES,
              items: { enum: emphasizedPool },
            }
            : { type: 'array', maxItems: 0 },
        strength: { type: 'number', minimum: 0, maximum: 1 },
      },
    });
  }

  // 12. turntable (omitted in explore mode)
  if (domains.turntable) {
    branches.push({
      type: 'object',
      additionalProperties: false,
      required: ['action', 'speedDegPerSec'],
      properties: {
        action: { const: 'turntable' },
        speedDegPerSec: { type: 'number', minimum: -20, maximum: 20 },
      },
    });
  }

  const compoundStepBranches = [...branches];
  let allBranches;
  if (branches.length === 0) {
    allBranches = [clarifyBranch, alreadySatisfiedBranch];
  } else if (domains.hasMixedHemispheres && compoundStepBranches.length >= 2) {
    // Mixed-hemisphere requests require compound (focus/add + per-entity hemisphere steps)
    allBranches = [
      {
        type: 'object',
        additionalProperties: false,
        required: ['action', 'steps'],
        properties: {
          action: { const: 'compound' },
          steps: {
            type: 'array',
            minItems: 2,
            maxItems: MAX_COMPOUND_STEPS,
            items: { oneOf: compoundStepBranches },
          },
        },
      },
    ];
  } else {
    allBranches = [...branches];
    if (domains.allowCompound && compoundStepBranches.length >= 2) {
      allBranches.push({
        type: 'object',
        additionalProperties: false,
        required: ['action', 'steps'],
        properties: {
          action: { const: 'compound' },
          steps: {
            type: 'array',
            minItems: 1,
            maxItems: MAX_COMPOUND_STEPS,
            items: { oneOf: compoundStepBranches },
          },
        },
      });
    }
  }

  return {
    type: 'object',
    additionalProperties: false,
    required: ['intent', 'explanation'],
    properties: {
      intent: { oneOf: allBranches },
      explanation: { type: 'string' },
    },
  };
}

/**
 * Formats a concise schema & rule summary tailored to the active request domains.
 *
 * @param {ReturnType<typeof analyzeRequestDomains>} domains
 * @param {object} [grounding]
 * @returns {string}
 */
export function formatIntentSchemaSummary(domains, grounding) {
  const lines = [
    'Return JSON: {"intent":{...},"explanation":"brief honest text"}.',
  ];

  if (domains?.forceClarify) {
    lines.push(
      'The requested structure or hemisphere combination is not supported in this catalog/view. Emit {"action":"clarify","reason":"..."} and explain plainly.',
    );
    return lines.join('\n');
  }

  const actions = [];
  const focusConcepts = Array.isArray(domains?.focusConcepts) ? domains.focusConcepts : [];
  const conceptEntitySet = new Set(focusConcepts.flatMap((c) => c.entities ?? []));
  const hasOutsideSpecific = (domains?.focusSpecificEntityIds ?? []).some(
    (id) => !conceptEntitySet.has(id),
  );
  const canUseFocusConcept =
    Boolean(domains?.focus) &&
    focusConcepts.length > 0 &&
    !domains?.hasMixedHemispheres &&
    (domains?.excludedEntityIds?.length ?? 0) === 0;
  const preferFocusConceptOnly = canUseFocusConcept && !hasOutsideSpecific;

  if (canUseFocusConcept) {
    actions.push(
      '- focus_concept: {"action":"focus_concept","concepts":["<conceptId>",...],"hemisphere":"both|L|R|keep","camera":null|"<preset>","keepCortex":true} (expands all listed concepts deterministically)',
    );
  }
  if (!preferFocusConceptOnly && domains?.focus) {
    actions.push(
      '- focus: {"action":"focus","entities":["<id>",...],"hemisphere":"both|L|R|keep","camera":null|"<preset>","keepCortex":true|false} (isolates requested entities; keepCortex=true keeps cortical shell)',
    );
  }
  if (domains?.add) {
    actions.push(
      '- add: {"action":"add","entities":["<id>",...],"hemisphere":"keep|both|L|R"} (adds entities while preserving current visible ones)',
    );
  }
  if (domains?.hide) {
    actions.push(
      '- hide: {"action":"hide","entities":["<id>",...]} (hides only the listed entities)',
    );
  }
  if (domains?.hemisphere) {
    if (domains.sideHideAsHemisphere?.length > 0) {
      actions.push(
        `- hemisphere: {"action":"hemisphere","scope":"entity","entities":["<id>"],"side":"L|R"} (hide only the requested hemisphere while keeping the opposite side visible)`,
      );
    } else {
      actions.push(
        '- hemisphere: {"action":"hemisphere","scope":"global|entity","entities":["<id>",...],"side":"L|R|both"}',
      );
    }
  }
  if (domains?.camera) {
    actions.push('- camera: {"action":"camera","preset":"home|anterior|posterior|lateral|dorsal|top"}');
  }
  if (domains?.cutaway) {
    actions.push('- cutaway: {"action":"cutaway","position":0..100} (set the NEW requested integer value; do not echo the current value)');
  }
  if (domains?.material) {
    actions.push('- material: {"action":"material","tissueOpacity":0..1} (0.04=transparent, 0.65=opaque; X% transparent => tissueOpacity = 1 - X/100; do not echo the current value)');
  }
  if (domains?.playback) {
    actions.push('- playback: {"action":"playback","playing":bool,"speed":15..160,"settled":bool}');
  }
  if (domains?.filter) {
    if (domains.wantsResetFilter) {
      actions.push('- filter_custom: {"action":"filter_custom","mode":"all","setA":[],"setB":[]} (clears/resets fibre filter to show all fibres)');
    } else if (domains.explicitFilterPresets?.length > 0 && !domains.wantsCustomFilter) {
      actions.push('- filter_preset: {"action":"filter_preset","preset":"<presetId>"}');
    } else if (domains.wantsCustomFilter) {
      actions.push(
        '- filter_custom: {"action":"filter_custom","mode":"touches-any|connects-within|connects-between","setA":[...],"setB":[...]}',
      );
    } else {
      actions.push('- filter_preset: {"action":"filter_preset","preset":"<presetId>"}');
    }
  }
  if (domains?.select) {
    actions.push('- select: {"action":"select","selected":"<id>"|null,"emphasized":[...],"strength":0..1}');
  }
  if (domains?.turntable) {
    actions.push('- turntable: {"action":"turntable","speedDegPerSec":-20..20}');
  }
  if (domains?.allowCompound) {
    actions.push('- compound: {"action":"compound","steps":[...]} (combine up to 4 requested actions)');
  }

  if (actions.length === 0) {
    actions.push(
      '- already_satisfied: {"action":"already_satisfied","reason":"..."} (if the current view already matches)',
      '- clarify: {"action":"clarify","reason":"..."} (if ambiguous or absent from catalog)',
    );
  }

  lines.push('Allowed intents:', ...actions);
  lines.push(
    'Rules: choose only actions matching the request; use exact vocab IDs; never invent unrequested edits; note caveats honestly in explanation.',
  );

  if (canUseFocusConcept) {
    lines.push(
      `Matched concepts: ${focusConcepts.map((c) => `${c.id} (${c.label})`).join('; ')}.`,
    );
  }

  if (Array.isArray(grounding?.caveats) && grounding.caveats.length > 0) {
    for (const caveat of grounding.caveats) {
      lines.push(`Note: ${caveat}.`);
    }
  }

  return lines.join('\n');
}

function cameraMatchesPreset(snapshot, presetObj) {
  if (!snapshot?.camera || !presetObj) return false;
  const pos = snapshot.camera.position;
  const target = snapshot.camera.target;
  if (!Array.isArray(pos) || !Array.isArray(target)) return false;
  for (let i = 0; i < 3; i += 1) {
    if (Math.abs(pos[i] - presetObj.position[i]) > 1e-3) return false;
    if (Math.abs(target[i] - presetObj.target[i]) > 1e-3) return false;
  }
  return true;
}

function camerasEqual(a, b) {
  if (!a || !b) return a === b;
  const pA = a.position ?? [];
  const pB = b.position ?? [];
  const tA = a.target ?? [];
  const tB = b.target ?? [];
  if (pA.length !== 3 || pB.length !== 3 || tA.length !== 3 || tB.length !== 3) return false;
  for (let i = 0; i < 3; i += 1) {
    if (Math.abs(pA[i] - pB[i]) > 1e-3 || Math.abs(tA[i] - tB[i]) > 1e-3) return false;
  }
  return true;
}

function sortedArraysEqual(a, b) {
  const arrA = Array.isArray(a) ? [...new Set(a)].sort() : [];
  const arrB = Array.isArray(b) ? [...new Set(b)].sort() : [];
  return arrA.length === arrB.length && arrA.every((v, i) => v === arrB[i]);
}

function fibreFiltersEqual(a, b) {
  if (!a || !b) return a === b;
  return (
    (a.preset ?? null) === (b.preset ?? null) &&
    (a.mode ?? 'all') === (b.mode ?? 'all') &&
    sortedArraysEqual(a.setA, b.setA) &&
    sortedArraysEqual(a.setB, b.setB)
  );
}

function effectiveMaskMatchesSide(eff, side) {
  if (side === 'L') return eff.L === true && eff.R === false;
  if (side === 'R') return eff.L === false && eff.R === true;
  if (side === 'both') return eff.L === true && eff.R === true;
  return eff.any === true;
}

function isIntentAlreadySatisfied(intent, snapshot, catalog, grounding = null) {
  if (!isPlainObject(intent) || !snapshot || !catalog) return false;
  if (intent.action === 'focus_concept') {
    const expanded = expandIntentForExecution(intent, grounding, catalog);
    if (expanded.error || !expanded.intent) return false;
    return isIntentAlreadySatisfied(expanded.intent, snapshot, catalog, grounding);
  }
  const activeGrounding = grounding ?? (catalog ? getDefaultAtlasGrounding(catalog) : null);
  const entitiesById = catalog.entitiesById ?? {};
  const visibleSet = new Set(snapshot.visibility?.entities ?? []);

  switch (intent.action) {
    case 'already_satisfied':
      return true;
    case 'focus': {
      const keepSet = new Set(intent.entities ?? []);
      if (intent.keepCortex !== false && ownGet(entitiesById, 'layer.cortex')) {
        keepSet.add('layer.cortex');
      }
      if (visibleSet.size !== keepSet.size) return false;
      for (const id of keepSet) {
        if (!visibleSet.has(id)) return false;
        const entity = ownGet(entitiesById, id);
        if (!entity) return false;
        const eff = entityEffectiveHemispheres(snapshot, entity);
        if (!eff.any) return false;
        if (id !== 'layer.cortex' && entity.hemisphereMode !== 'none') {
          if (intent.hemisphere === 'L' && (!eff.L || eff.R)) return false;
          if (intent.hemisphere === 'R' && (eff.L || !eff.R)) return false;
          if (intent.hemisphere === 'both' && (!eff.L || !eff.R)) return false;
        }
      }
      if (intent.camera) {
        const preset = ownGet(catalog.cameraPresets, intent.camera);
        if (!cameraMatchesPreset(snapshot, preset)) return false;
      }
      return true;
    }
    case 'add': {
      for (const id of intent.entities ?? []) {
        if (!visibleSet.has(id)) return false;
        const entity = ownGet(entitiesById, id);
        if (!entity) return false;
        const eff = entityEffectiveHemispheres(snapshot, entity);
        if (!eff.any) return false;
        if (entity.hemisphereMode !== 'none') {
          if (intent.hemisphere === 'L' && (!eff.L || eff.R)) return false;
          if (intent.hemisphere === 'R' && (eff.L || !eff.R)) return false;
          if (intent.hemisphere === 'both' && (!eff.L || !eff.R)) return false;
        }
      }
      return true;
    }
    case 'hide':
      return (intent.entities ?? []).every((id) => !visibleSet.has(id));
    case 'hemisphere': {
      const wantL = intent.side === 'L' || intent.side === 'both';
      const wantR = intent.side === 'R' || intent.side === 'both';
      if (intent.scope === 'global') {
        return snapshot.hemispheres.global.L === wantL && snapshot.hemispheres.global.R === wantR;
      }
      return (intent.entities ?? []).every((id) => {
        if (!visibleSet.has(id)) return false;
        const entity = ownGet(entitiesById, id);
        if (!entity) return false;
        if (entity.hemisphereMode === 'none') return true;
        const eff = entityEffectiveHemispheres(snapshot, entity);
        return eff.L === wantL && eff.R === wantR;
      });
    }
    case 'camera': {
      const preset = ownGet(catalog.cameraPresets, intent.preset);
      return Boolean(preset && cameraMatchesPreset(snapshot, preset));
    }
    case 'cutaway':
      return snapshot.cutaway?.position === intent.position;
    case 'material':
      return Math.abs((snapshot.material?.tissueOpacity ?? -1) - intent.tissueOpacity) <= 1e-6;
    case 'playback':
      return (
        snapshot.playback?.playing === intent.playing &&
        snapshot.playback?.speed === intent.speed &&
        snapshot.playback?.settled === intent.settled
      );
    case 'filter_preset': {
      const swmOk = !ownGet(entitiesById, 'layer.swm') || visibleSet.has('layer.swm');
      return snapshot.fibreFilter?.preset === intent.preset && swmOk;
    }
    case 'filter_custom': {
      const ff = snapshot.fibreFilter;
      if (!ff || ff.preset !== null || ff.mode !== intent.mode) return false;
      const swmOk =
        intent.mode === 'all' || !ownGet(entitiesById, 'layer.swm') || visibleSet.has('layer.swm');
      return (
        sortedArraysEqual(ff.setA ?? [], intent.setA ?? []) &&
        sortedArraysEqual(ff.setB ?? [], intent.setB ?? []) &&
        swmOk
      );
    }
    case 'select': {
      const sel = snapshot.selection;
      if (!sel) return false;
      return (
        (sel.selected ?? null) === (intent.selected ?? null) &&
        sortedArraysEqual(sel.emphasized ?? [], intent.emphasized ?? []) &&
        Math.abs((sel.strength ?? 0) - intent.strength) <= 1e-6
      );
    }
    case 'turntable':
      return Math.abs((snapshot.turntable?.speedDegPerSec ?? 0) - intent.speedDegPerSec) <= 1e-6;
    case 'compound': {
      if (!Array.isArray(intent.steps) || intent.steps.length === 0) return false;
      const entityOverridden = new Set();
      for (const step of intent.steps) {
        if (step?.action === 'hemisphere' && step.scope === 'entity') {
          for (const id of step.entities ?? []) entityOverridden.add(id);
        }
      }
      const hasAdd = intent.steps.some((s) => s?.action === 'add');
      const hasActiveFilter = intent.steps.some(
        (s) => s?.action === 'filter_preset' || (s?.action === 'filter_custom' && s.mode !== 'all'),
      );
      return intent.steps.every((step) => {
        if ((step?.action === 'focus' || step?.action === 'focus_concept') && (entityOverridden.size > 0 || hasAdd || hasActiveFilter)) {
          const expanded = expandIntentForExecution(step, grounding, catalog);
          if (expanded.error || !expanded.intent) return false;
          const keepSet = new Set(expanded.intent.entities ?? []);
          if (expanded.intent.keepCortex !== false && ownGet(entitiesById, 'layer.cortex')) {
            keepSet.add('layer.cortex');
          }
          for (const s of intent.steps) {
            if (s?.action === 'add') {
              for (const id of s.entities ?? []) keepSet.add(id);
            }
          }
          if (hasActiveFilter && ownGet(entitiesById, 'layer.swm')) keepSet.add('layer.swm');
          if (visibleSet.size !== keepSet.size) return false;
          for (const id of keepSet) {
            if (!visibleSet.has(id)) return false;
            const ent = ownGet(entitiesById, id);
            if (!ent) return false;
            const eff = entityEffectiveHemispheres(snapshot, ent);
            if (!eff.any) return false;
            if (!entityOverridden.has(id) && id !== 'layer.cortex' && id !== 'layer.swm' && ent.hemisphereMode !== 'none') {
              if (expanded.intent.hemisphere === 'L' && (!eff.L || eff.R)) return false;
              if (expanded.intent.hemisphere === 'R' && (eff.L || !eff.R)) return false;
              if (expanded.intent.hemisphere === 'both' && (!eff.L || !eff.R)) return false;
            }
          }
          return true;
        }
        return isIntentAlreadySatisfied(step, snapshot, catalog, grounding);
      });
    }
    default:
      return false;
  }
}

function compileSingleIntent(
  intent,
  snapshot,
  catalog,
  { preserveSelection = false, preserveSwm = false, grounding = null } = {},
) {
  if (intent?.action === 'focus_concept') {
    const expanded = expandIntentForExecution(intent, grounding, catalog);
    if (expanded.error || !expanded.intent) {
      return { commands: [], diagnostics: [expanded.error] };
    }
    return compileSingleIntent(expanded.intent, snapshot, catalog, {
      preserveSelection,
      preserveSwm,
      grounding,
    });
  }
  const activeGrounding = grounding ?? (catalog ? getDefaultAtlasGrounding(catalog) : null);
  const entitiesById = catalog.entitiesById ?? {};
  const visibleNow = Array.isArray(snapshot.visibility?.entities)
    ? snapshot.visibility.entities
    : [];
  const visibleNowSet = new Set(visibleNow);
  const curGlobal = {
    L: snapshot.hemispheres.global.L,
    R: snapshot.hemispheres.global.R,
  };
  const entityHemiMap = snapshot.hemispheres?.entities ?? {};

  const getLocalHemi = (id) => ownGet(entityHemiMap, id) ?? { L: true, R: true };

  switch (intent.action) {
    case 'already_satisfied':
    case 'clarify':
      return { commands: [], noChangeReason: intent.action, diagnostics: [] };

    case 'focus': {
      if (!Array.isArray(intent.entities) || intent.entities.length === 0) {
        return {
          commands: [],
          diagnostics: [
            {
              code: 'INTENT_FOCUS_EMPTY',
              severity: 'error',
              path: '/intent/entities',
              message: 'focus requires at least one valid entity ID.',
            },
          ],
        };
      }
      const unknown = intent.entities.filter((id) => !ownGet(entitiesById, id));
      if (unknown.length > 0) {
        return {
          commands: [],
          diagnostics: [
            {
              code: 'INTENT_UNKNOWN_ENTITY',
              severity: 'error',
              path: '/intent/entities',
              target: unknown[0],
              message: `Unknown entity ID(s): ${unknown.join(', ')}.`,
            },
          ],
        };
      }

      const keepSet = new Set(intent.entities);
      if (intent.keepCortex !== false && ownGet(entitiesById, 'layer.cortex')) {
        keepSet.add('layer.cortex');
      }
      if (preserveSwm && ownGet(entitiesById, 'layer.swm')) {
        keepSet.add('layer.swm');
      }

      const commands = [];
      for (const id of visibleNow) {
        if (!keepSet.has(id)) {
          commands.push({ type: 'visibility.set', entity: id, visible: false });
        }
      }
      for (const id of keepSet) {
        if (!visibleNowSet.has(id)) {
          commands.push({ type: 'visibility.set', entity: id, visible: true });
        }
      }

      // Hemisphere reconciliation
      const targetIds = intent.entities.filter((id) => id !== 'layer.cortex');
      const globalTargets = targetIds.filter(
        (id) => ownGet(entitiesById, id)?.hemisphereMode === 'global',
      );
      const bilateralTargets = targetIds.filter(
        (id) => ownGet(entitiesById, id)?.hemisphereMode === 'bilateral',
      );

      let nextGlobal = { ...curGlobal };
      if (intent.hemisphere === 'L' || intent.hemisphere === 'R') {
        const wantL = intent.hemisphere === 'L';
        const wantR = intent.hemisphere === 'R';
        if (globalTargets.length > 0) {
          if (curGlobal.L !== wantL || curGlobal.R !== wantR) {
            nextGlobal = { L: wantL, R: wantR };
            commands.push({ type: 'hemispheres.set-global', L: wantL, R: wantR });
          }
          for (const id of bilateralTargets) {
            const loc = getLocalHemi(id);
            if (loc.L !== wantL || loc.R !== wantR) {
              commands.push({ type: 'hemispheres.set-entity', entity: id, L: wantL, R: wantR });
            }
          }
        } else if (bilateralTargets.length > 0) {
          if ((wantL && !curGlobal.L) || (wantR && !curGlobal.R)) {
            nextGlobal = { L: true, R: true };
            commands.push({ type: 'hemispheres.set-global', L: true, R: true });
          }
          for (const id of bilateralTargets) {
            const loc = getLocalHemi(id);
            if (loc.L !== wantL || loc.R !== wantR) {
              commands.push({ type: 'hemispheres.set-entity', entity: id, L: wantL, R: wantR });
            }
          }
        }
      } else if (intent.hemisphere === 'both') {
        if ((globalTargets.length > 0 || bilateralTargets.length > 0) && (!curGlobal.L || !curGlobal.R)) {
          nextGlobal = { L: true, R: true };
          commands.push({ type: 'hemispheres.set-global', L: true, R: true });
        }
        for (const id of bilateralTargets) {
          const loc = getLocalHemi(id);
          if (!loc.L || !loc.R) {
            commands.push({ type: 'hemispheres.set-entity', entity: id, L: true, R: true });
          }
        }
      } else {
        // hemisphere === 'keep': guarantee every hemispheric target actually renders
        if (globalTargets.length > 0 && !curGlobal.L && !curGlobal.R) {
          nextGlobal = { L: true, R: true };
          commands.push({ type: 'hemispheres.set-global', L: true, R: true });
        }
        for (const id of bilateralTargets) {
          const loc = getLocalHemi(id);
          const effL = nextGlobal.L && loc.L;
          const effR = nextGlobal.R && loc.R;
          if (!effL && !effR) {
            if (!nextGlobal.L && !nextGlobal.R) {
              nextGlobal = { L: true, R: true };
              commands.push({ type: 'hemispheres.set-global', L: true, R: true });
            }
            if (!loc.L || !loc.R) {
              commands.push({ type: 'hemispheres.set-entity', entity: id, L: true, R: true });
            }
          }
        }
      }

      if (intent.camera !== null && intent.camera !== undefined) {
        const preset = ownGet(catalog.cameraPresets, intent.camera);
        if (!preset) {
          return {
            commands: [],
            diagnostics: [
              {
                code: 'INTENT_UNKNOWN_CAMERA',
                severity: 'error',
                path: '/intent/camera',
                target: String(intent.camera),
                message: `Unknown camera preset "${intent.camera}".`,
              },
            ],
          };
        }
        if (!cameraMatchesPreset(snapshot, preset)) {
          commands.push({ type: 'camera.set', camera: intent.camera });
        }
      }

      const hadSelection = Boolean(
        snapshot.selection?.selected ||
        (Array.isArray(snapshot.selection?.emphasized) && snapshot.selection.emphasized.length > 0) ||
        (Array.isArray(snapshot.selection?.subparts) && snapshot.selection.subparts.length > 0),
      );
      if (!preserveSelection && hadSelection) {
        commands.push({ type: 'selection.set', selected: null, emphasized: [], strength: 0 });
      }

      return { commands, noChangeReason: null, diagnostics: [] };
    }

    case 'add': {
      if (!Array.isArray(intent.entities) || intent.entities.length === 0) {
        return {
          commands: [],
          diagnostics: [
            {
              code: 'INTENT_ADD_EMPTY',
              severity: 'error',
              path: '/intent/entities',
              message: 'add requires at least one valid entity ID.',
            },
          ],
        };
      }
      const unknown = intent.entities.filter((id) => !ownGet(entitiesById, id));
      if (unknown.length > 0) {
        return {
          commands: [],
          diagnostics: [
            {
              code: 'INTENT_UNKNOWN_ENTITY',
              severity: 'error',
              path: '/intent/entities',
              target: unknown[0],
              message: `Unknown entity ID(s): ${unknown.join(', ')}.`,
            },
          ],
        };
      }

      const commands = [];
      for (const id of intent.entities) {
        if (!visibleNowSet.has(id)) {
          commands.push({ type: 'visibility.set', entity: id, visible: true });
        }
      }

      const globalTargets = intent.entities.filter(
        (id) => ownGet(entitiesById, id)?.hemisphereMode === 'global',
      );
      const bilateralTargets = intent.entities.filter(
        (id) => ownGet(entitiesById, id)?.hemisphereMode === 'bilateral',
      );

      let nextGlobal = { ...curGlobal };
      const ensureGlobalSide = (needL, needR) => {
        const gL = nextGlobal.L || needL;
        const gR = nextGlobal.R || needR;
        if (gL !== nextGlobal.L || gR !== nextGlobal.R) {
          nextGlobal = { L: gL, R: gR };
          commands.push({ type: 'hemispheres.set-global', L: gL, R: gR });
        }
      };

      if (intent.hemisphere === 'L' || intent.hemisphere === 'R') {
        const wantL = intent.hemisphere === 'L';
        const wantR = intent.hemisphere === 'R';
        if (globalTargets.length > 0) {
          if (nextGlobal.L !== wantL || nextGlobal.R !== wantR) {
            nextGlobal = { L: wantL, R: wantR };
            commands.push({ type: 'hemispheres.set-global', L: wantL, R: wantR });
          }
          for (const id of bilateralTargets) {
            const loc = getLocalHemi(id);
            if (loc.L !== wantL || loc.R !== wantR) {
              commands.push({ type: 'hemispheres.set-entity', entity: id, L: wantL, R: wantR });
            }
          }
        } else if (bilateralTargets.length > 0) {
          ensureGlobalSide(wantL, wantR);
          for (const id of bilateralTargets) {
            const loc = getLocalHemi(id);
            if (loc.L !== wantL || loc.R !== wantR) {
              commands.push({ type: 'hemispheres.set-entity', entity: id, L: wantL, R: wantR });
            }
          }
        }
      } else if (intent.hemisphere === 'both') {
        if (globalTargets.length > 0 || bilateralTargets.length > 0) {
          ensureGlobalSide(true, true);
        }
        for (const id of bilateralTargets) {
          const loc = getLocalHemi(id);
          if (!loc.L || !loc.R) {
            commands.push({ type: 'hemispheres.set-entity', entity: id, L: true, R: true });
          }
        }
      } else {
        if (globalTargets.length > 0 && !nextGlobal.L && !nextGlobal.R) {
          ensureGlobalSide(true, true);
        }
        for (const id of bilateralTargets) {
          const loc = getLocalHemi(id);
          if (!(nextGlobal.L && loc.L) && !(nextGlobal.R && loc.R)) {
            if (!nextGlobal.L && !nextGlobal.R) {
              ensureGlobalSide(true, true);
            }
            if (!loc.L || !loc.R) {
              commands.push({ type: 'hemispheres.set-entity', entity: id, L: true, R: true });
            }
          }
        }
      }

      return { commands, noChangeReason: null, diagnostics: [] };
    }

    case 'hide': {
      if (!Array.isArray(intent.entities) || intent.entities.length === 0) {
        return {
          commands: [],
          diagnostics: [
            {
              code: 'INTENT_HIDE_EMPTY',
              severity: 'error',
              path: '/intent/entities',
              message: 'hide requires at least one valid entity ID.',
            },
          ],
        };
      }
      const unknown = intent.entities.filter((id) => !ownGet(entitiesById, id));
      if (unknown.length > 0) {
        return {
          commands: [],
          diagnostics: [
            {
              code: 'INTENT_UNKNOWN_ENTITY',
              severity: 'error',
              path: '/intent/entities',
              target: unknown[0],
              message: `Unknown entity ID(s): ${unknown.join(', ')}.`,
            },
          ],
        };
      }

      const commands = [];
      for (const id of intent.entities) {
        if (visibleNowSet.has(id)) {
          commands.push({ type: 'visibility.set', entity: id, visible: false });
        }
      }
      return { commands, noChangeReason: null, diagnostics: [] };
    }

    case 'hemisphere': {
      const wantL = intent.side === 'L' || intent.side === 'both';
      const wantR = intent.side === 'R' || intent.side === 'both';
      const commands = [];

      if (intent.scope === 'global') {
        if (curGlobal.L !== wantL || curGlobal.R !== wantR) {
          commands.push({ type: 'hemispheres.set-global', L: wantL, R: wantR });
        }
        return { commands, noChangeReason: null, diagnostics: [] };
      }

      if (!Array.isArray(intent.entities) || intent.entities.length === 0) {
        return {
          commands: [],
          diagnostics: [
            {
              code: 'INTENT_HEMISPHERE_EMPTY_ENTITIES',
              severity: 'error',
              path: '/intent/entities',
              message: 'scope="entity" requires at least one entity ID.',
            },
          ],
        };
      }
      const unknown = intent.entities.filter((id) => !ownGet(entitiesById, id));
      if (unknown.length > 0) {
        return {
          commands: [],
          diagnostics: [
            {
              code: 'INTENT_UNKNOWN_ENTITY',
              severity: 'error',
              path: '/intent/entities',
              target: unknown[0],
              message: `Unknown entity ID(s): ${unknown.join(', ')}.`,
            },
          ],
        };
      }

      const nonHemi = intent.entities.filter(
        (id) => ownGet(entitiesById, id)?.hemisphereMode === 'none',
      );
      if (nonHemi.length > 0) {
        return {
          commands: [],
          diagnostics: [
            {
              code: 'INTENT_NON_HEMISPHERIC_ENTITY',
              severity: 'error',
              path: '/intent/entities',
              target: nonHemi[0],
              message: `Entity "${nonHemi[0]}" does not support per-hemisphere filtering.`,
            },
          ],
        };
      }

      const globalTargets = intent.entities.filter(
        (id) => ownGet(entitiesById, id)?.hemisphereMode === 'global',
      );
      const bilateralTargets = intent.entities.filter(
        (id) => ownGet(entitiesById, id)?.hemisphereMode === 'bilateral',
      );

      for (const id of intent.entities) {
        if (!visibleNowSet.has(id)) {
          commands.push({ type: 'visibility.set', entity: id, visible: true });
        }
      }

      if (globalTargets.length > 0) {
        if (curGlobal.L !== wantL || curGlobal.R !== wantR) {
          commands.push({ type: 'hemispheres.set-global', L: wantL, R: wantR });
        }
      } else if (bilateralTargets.length > 0) {
        const gL = curGlobal.L || wantL;
        const gR = curGlobal.R || wantR;
        if (gL !== curGlobal.L || gR !== curGlobal.R) {
          commands.push({ type: 'hemispheres.set-global', L: gL, R: gR });
        }
      }

      for (const id of bilateralTargets) {
        const loc = getLocalHemi(id);
        if (loc.L !== wantL || loc.R !== wantR) {
          commands.push({ type: 'hemispheres.set-entity', entity: id, L: wantL, R: wantR });
        }
      }

      return { commands, noChangeReason: null, diagnostics: [] };
    }

    case 'camera': {
      const preset = ownGet(catalog.cameraPresets, intent.preset);
      if (!preset) {
        return {
          commands: [],
          diagnostics: [
            {
              code: 'INTENT_UNKNOWN_CAMERA',
              severity: 'error',
              path: '/intent/preset',
              target: String(intent.preset),
              message: `Unknown camera preset "${intent.preset}".`,
            },
          ],
        };
      }
      const commands = cameraMatchesPreset(snapshot, preset)
        ? []
        : [{ type: 'camera.set', camera: intent.preset }];
      return { commands, noChangeReason: null, diagnostics: [] };
    }

    case 'cutaway': {
      if (!Number.isInteger(intent.position) || intent.position < 0 || intent.position > 100) {
        return {
          commands: [],
          diagnostics: [
            {
              code: 'INTENT_INVALID_CUTAWAY',
              severity: 'error',
              path: '/intent/position',
              message: 'Cutaway position must be an integer between 0 and 100.',
            },
          ],
        };
      }
      const commands =
        snapshot.cutaway?.position === intent.position
          ? []
          : [{ type: 'cutaway.set', position: intent.position }];
      return { commands, noChangeReason: null, diagnostics: [] };
    }

    case 'material': {
      if (
        typeof intent.tissueOpacity !== 'number' ||
        !Number.isFinite(intent.tissueOpacity) ||
        intent.tissueOpacity < 0 ||
        intent.tissueOpacity > 1
      ) {
        return {
          commands: [],
          diagnostics: [
            {
              code: 'INTENT_INVALID_MATERIAL',
              severity: 'error',
              path: '/intent/tissueOpacity',
              message: 'tissueOpacity must be a finite number between 0 and 1.',
            },
          ],
        };
      }
      const commands =
        Math.abs((snapshot.material?.tissueOpacity ?? -1) - intent.tissueOpacity) <= 1e-6
          ? []
          : [{ type: 'material.set', tissueOpacity: intent.tissueOpacity }];
      return { commands, noChangeReason: null, diagnostics: [] };
    }

    case 'playback': {
      if (
        typeof intent.playing !== 'boolean' ||
        !Number.isInteger(intent.speed) ||
        intent.speed < 15 ||
        intent.speed > 160 ||
        typeof intent.settled !== 'boolean'
      ) {
        return {
          commands: [],
          diagnostics: [
            {
              code: 'INTENT_INVALID_PLAYBACK',
              severity: 'error',
              path: '/intent',
              message: 'playback requires boolean playing/settled and integer speed in 15..160.',
            },
          ],
        };
      }
      const unchanged =
        snapshot.playback?.playing === intent.playing &&
        snapshot.playback?.speed === intent.speed &&
        snapshot.playback?.settled === intent.settled;
      const commands = unchanged
        ? []
        : [{ type: 'playback.set', playing: intent.playing, speed: intent.speed, settled: intent.settled }];
      return { commands, noChangeReason: null, diagnostics: [] };
    }

    case 'filter_preset': {
      const preset = ownGet(catalog.fibreFilterPresetsById, intent.preset);
      if (!preset) {
        return {
          commands: [],
          diagnostics: [
            {
              code: 'INTENT_UNKNOWN_FILTER_PRESET',
              severity: 'error',
              path: '/intent/preset',
              target: String(intent.preset),
              message: `Unknown fibre filter preset "${intent.preset}".`,
            },
          ],
        };
      }
      const commands = [];
      if (ownGet(entitiesById, 'layer.swm') && !visibleNowSet.has('layer.swm')) {
        commands.push({ type: 'visibility.set', entity: 'layer.swm', visible: true });
      }
      commands.push({
        type: 'fibre-filter.set',
        preset: preset.id,
        mode: preset.query.mode,
        setA: [...preset.query.setA],
        setB: [...preset.query.setB],
      });
      return { commands, noChangeReason: null, diagnostics: [] };
    }

    case 'filter_custom': {
      const selectorsById = catalog.fibreFilterSelectorsById ?? {};
      const setA = Array.isArray(intent.setA) ? [...new Set(intent.setA)] : [];
      const setB = Array.isArray(intent.setB) ? [...new Set(intent.setB)] : [];
      for (const s of [...setA, ...setB]) {
        if (!ownGet(selectorsById, s)) {
          return {
            commands: [],
            diagnostics: [
              {
                code: 'INTENT_INVALID_FILTER_SELECTOR',
                severity: 'error',
                path: '/intent',
                target: String(s),
                message: `Invalid fibre filter endpoint selector "${s}".`,
              },
            ],
          };
        }
      }
      const mode = intent.mode;
      const invalidSets =
        mode === 'all'
          ? setA.length > 0 || setB.length > 0
          : mode === 'touches-any' || mode === 'connects-within'
            ? setA.length === 0 || setB.length > 0
            : mode === 'connects-between'
              ? setA.length === 0 || setB.length === 0
              : true;
      if (invalidSets) {
        return {
          commands: [],
          diagnostics: [
            {
              code: 'INTENT_INVALID_FILTER_SETS',
              severity: 'error',
              path: '/intent',
              message: `Invalid selector sets for fibre filter mode "${mode}".`,
            },
          ],
        };
      }
      const commands = [];
      if (mode !== 'all' && ownGet(entitiesById, 'layer.swm') && !visibleNowSet.has('layer.swm')) {
        commands.push({ type: 'visibility.set', entity: 'layer.swm', visible: true });
      }
      commands.push({
        type: 'fibre-filter.set',
        preset: null,
        mode,
        setA,
        setB,
      });
      return { commands, noChangeReason: null, diagnostics: [] };
    }

    case 'select': {
      if (intent.selected !== null && !ownGet(entitiesById, intent.selected)) {
        return {
          commands: [],
          diagnostics: [
            {
              code: 'INTENT_UNKNOWN_ENTITY',
              severity: 'error',
              path: '/intent/selected',
              target: String(intent.selected),
              message: `Unknown selected entity "${intent.selected}".`,
            },
          ],
        };
      }
      const emphasized = Array.isArray(intent.emphasized) ? [...new Set(intent.emphasized)] : [];
      for (const ref of emphasized) {
        const { entityId, hemi } = splitEntityHemiRef(ref);
        const ent = ownGet(entitiesById, entityId);
        if (!ent || (hemi && ent.hemisphereMode !== 'bilateral')) {
          return {
            commands: [],
            diagnostics: [
              {
                code: 'INTENT_INVALID_EMPHASIZED',
                severity: 'error',
                path: '/intent/emphasized',
                target: String(ref),
                message: `Invalid emphasized entity reference "${ref}".`,
              },
            ],
          };
        }
      }
      return {
        commands: [
          {
            type: 'selection.set',
            selected: intent.selected ?? null,
            emphasized,
            strength: intent.strength,
          },
        ],
        noChangeReason: null,
        diagnostics: [],
      };
    }

    case 'turntable': {
      if (snapshot.controlPolicy?.mode === 'explore' && intent.speedDegPerSec !== 0) {
        return {
          commands: [],
          diagnostics: [
            {
              code: 'ASSISTANT_TURNTABLE_UNSUPPORTED_IN_EXPLORE',
              severity: 'error',
              path: '/intent/speedDegPerSec',
              target: 'turntable',
              message: 'Turntable rotation is unavailable in Atlas explore mode.',
            },
          ],
        };
      }
      const commands =
        Math.abs((snapshot.turntable?.speedDegPerSec ?? 0) - intent.speedDegPerSec) <= 1e-6
          ? []
          : [{ type: 'turntable.set', speedDegPerSec: intent.speedDegPerSec }];
      return { commands, noChangeReason: null, diagnostics: [] };
    }

    default:
      return {
        commands: [],
        diagnostics: [
          {
            code: 'INTENT_UNKNOWN_ACTION',
            severity: 'error',
            path: '/intent/action',
            message: `Unsupported ViewIntent action "${String(intent.action)}".`,
          },
        ],
      };
  }
}

/**
 * Verifies semantic post-conditions, compound consistency, request-grounded target
 * coverage, and unrequested-domain drift on `afterSnapshot`.
 *
 * @param {{
 *   request?: string,
 *   intent: object,
 *   beforeSnapshot: object,
 *   afterSnapshot: object,
 *   commands?: object[],
 *   grounding?: object,
 *   catalog: object,
 * }} params
 * @returns {Array<object>}
 */
export function validateViewEffect({
  request,
  intent,
  beforeSnapshot,
  afterSnapshot,
  grounding,
  catalog,
} = {}) {
  const diagnostics = [];
  if (!isPlainObject(intent) || !beforeSnapshot || !afterSnapshot || !catalog) {
    return diagnostics;
  }

  const activeGrounding = grounding ?? (catalog ? getDefaultAtlasGrounding(catalog) : null);
  const entitiesById = catalog.entitiesById ?? {};
  const beforeVisible = new Set(beforeSnapshot.visibility?.entities ?? []);
  const afterVisible = new Set(afterSnapshot.visibility?.entities ?? []);

  // Track entity-level hemisphere overrides inside a compound so a focus step with
  // hemisphere:'both' followed by hemisphere(entity, L/R) is not falsely flagged.
  const compoundEntityHemiOverrides = new Set();
  if (intent.action === 'compound' && Array.isArray(intent.steps)) {
    const domainCounts = {
      focus: 0,
      cutaway: 0,
      material: 0,
      camera: 0,
      playback: 0,
      turntable: 0,
      filter: 0,
      globalHemisphere: 0,
    };
    for (let i = 0; i < intent.steps.length; i += 1) {
      const step = intent.steps[i];
      if (!isPlainObject(step)) continue;
      if (step.action === 'already_satisfied' || step.action === 'clarify') {
        diagnostics.push({
          code: 'INTENT_INVALID_COMPOUND_STEP',
          severity: 'error',
          path: `/intent/steps/${i}`,
          message: `Compound step "${step.action}" is not allowed inside compound.`,
        });
      }
      if (step.action === 'focus' || step.action === 'focus_concept') domainCounts.focus += 1;
      else if (step.action === 'cutaway') domainCounts.cutaway += 1;
      else if (step.action === 'material') domainCounts.material += 1;
      else if (step.action === 'camera') domainCounts.camera += 1;
      else if (step.action === 'playback') domainCounts.playback += 1;
      else if (step.action === 'turntable') domainCounts.turntable += 1;
      else if (step.action === 'filter_preset' || step.action === 'filter_custom') {
        domainCounts.filter += 1;
      } else if (step.action === 'hemisphere') {
        if (step.scope === 'global') domainCounts.globalHemisphere += 1;
        else if (step.scope === 'entity') {
          for (const id of step.entities ?? []) compoundEntityHemiOverrides.add(id);
        }
      }
    }
    for (const [dom, count] of Object.entries(domainCounts)) {
      if (count > 1) {
        diagnostics.push({
          code: 'EFFECT_CONFLICTING_COMPOUND_STEPS',
          severity: 'error',
          path: '/intent/steps',
          target: dom,
          message: `Compound intent contains ${count} conflicting "${dom}" steps.`,
          hint: `Emit at most one "${dom}" step per compound plan.`,
        });
      }
    }
  }

  const checkSingleEffect = (rawSingleIntent, { inCompound = false } = {}) => {
    const expanded = expandIntentForExecution(rawSingleIntent, grounding, catalog);
    if (expanded.error || !expanded.intent) {
      diagnostics.push(expanded.error);
      return;
    }
    const singleIntent = expanded.intent;
    switch (singleIntent.action) {
      case 'focus': {
        for (const id of singleIntent.entities ?? []) {
          if (!afterVisible.has(id)) {
            diagnostics.push({
              code: 'EFFECT_FOCUS_TARGET_HIDDEN',
              severity: 'error',
              target: id,
              message: `Focused entity "${id}" is not visible after applying commands.`,
            });
            continue;
          }
          const entity = ownGet(entitiesById, id);
          if (!entity) continue;
          const eff = entityEffectiveHemispheres(afterSnapshot, entity);
          if (!eff.any) {
            diagnostics.push({
              code: 'EFFECT_FOCUS_TARGET_HEMI_HIDDEN',
              severity: 'error',
              target: id,
              message: `Focused entity "${id}" is hidden by the active hemisphere filter.`,
            });
          } else if (
            id !== 'layer.cortex' &&
            entity.hemisphereMode !== 'none' &&
            !(inCompound && compoundEntityHemiOverrides.has(id))
          ) {
            if (singleIntent.hemisphere === 'L' && (!eff.L || eff.R)) {
              diagnostics.push({
                code: 'EFFECT_HEMISPHERE_MISMATCH',
                severity: 'error',
                target: id,
                message: `Expected "${id}" to show left hemisphere only.`,
              });
            } else if (singleIntent.hemisphere === 'R' && (eff.L || !eff.R)) {
              diagnostics.push({
                code: 'EFFECT_HEMISPHERE_MISMATCH',
                severity: 'error',
                target: id,
                message: `Expected "${id}" to show right hemisphere only.`,
              });
            } else if (singleIntent.hemisphere === 'both' && (!eff.L || !eff.R)) {
              diagnostics.push({
                code: 'EFFECT_HEMISPHERE_MISMATCH',
                severity: 'error',
                target: id,
                message: `Expected "${id}" to show both hemispheres.`,
              });
            }
          }
        }
        if (!inCompound) {
          const allowed = new Set(singleIntent.entities ?? []);
          if (singleIntent.keepCortex !== false) allowed.add('layer.cortex');
          for (const id of afterVisible) {
            if (!allowed.has(id)) {
              diagnostics.push({
                code: 'EFFECT_FOCUS_UNRELATED_VISIBLE',
                severity: 'error',
                target: id,
                message: `Unrelated entity "${id}" remained visible after focus.`,
              });
            }
          }
        }
        break;
      }

      case 'add': {
        const addedSet = new Set(singleIntent.entities ?? []);
        for (const id of addedSet) {
          if (!afterVisible.has(id)) {
            diagnostics.push({
              code: 'EFFECT_ADD_TARGET_HIDDEN',
              severity: 'error',
              target: id,
              message: `Added entity "${id}" is not visible after applying commands.`,
            });
            continue;
          }
          const entity = ownGet(entitiesById, id);
          if (!entity) continue;
          const eff = entityEffectiveHemispheres(afterSnapshot, entity);
          if (!eff.any) {
            diagnostics.push({
              code: 'EFFECT_ADD_TARGET_HEMI_HIDDEN',
              severity: 'error',
              target: id,
              message: `Added entity "${id}" is hidden by the active hemisphere filter.`,
            });
          } else if (
            entity.hemisphereMode !== 'none' &&
            !(inCompound && compoundEntityHemiOverrides.has(id)) &&
            (singleIntent.hemisphere === 'L' ||
              singleIntent.hemisphere === 'R' ||
              singleIntent.hemisphere === 'both') &&
            !effectiveMaskMatchesSide(eff, singleIntent.hemisphere)
          ) {
            diagnostics.push({
              code: 'EFFECT_HEMISPHERE_MISMATCH',
              severity: 'error',
              target: id,
              message: `Added entity "${id}" did not match requested hemisphere "${singleIntent.hemisphere}".`,
            });
          }
        }
        if (!inCompound) {
          for (const id of beforeVisible) {
            if (!afterVisible.has(id)) {
              diagnostics.push({
                code: 'EFFECT_ADD_DROPPED_EXISTING',
                severity: 'error',
                target: id,
                message: `Previously visible entity "${id}" was unexpectedly hidden during add.`,
              });
              continue;
            }
            if (addedSet.has(id)) continue;
            const ent = ownGet(entitiesById, id);
            if (!ent || ent.hemisphereMode === 'none') continue;
            const bEff = entityEffectiveHemispheres(beforeSnapshot, ent);
            const aEff = entityEffectiveHemispheres(afterSnapshot, ent);
            if (bEff.L !== aEff.L || bEff.R !== aEff.R) {
              diagnostics.push({
                code: 'EFFECT_ADD_CHANGED_EXISTING_HEMISPHERE',
                severity: 'error',
                target: id,
                message: `Adding entities unexpectedly altered the effective hemisphere of previously visible "${id}".`,
              });
            }
          }
        }
        break;
      }

      case 'hide': {
        const hideSet = new Set(singleIntent.entities ?? []);
        for (const id of hideSet) {
          if (afterVisible.has(id)) {
            diagnostics.push({
              code: 'EFFECT_HIDE_TARGET_STILL_VISIBLE',
              severity: 'error',
              target: id,
              message: `Entity "${id}" remained visible after hide.`,
            });
          }
        }
        if (!inCompound) {
          for (const id of beforeVisible) {
            if (!hideSet.has(id) && !afterVisible.has(id)) {
              diagnostics.push({
                code: 'EFFECT_HIDE_DROPPED_UNRELATED',
                severity: 'error',
                target: id,
                message: `Unrelated entity "${id}" was unexpectedly hidden.`,
              });
            }
          }
        }
        break;
      }

      case 'hemisphere': {
        const wantSide = singleIntent.side;
        if (singleIntent.scope === 'global') {
          const g = afterSnapshot.hemispheres.global;
          if (!effectiveMaskMatchesSide({ L: g.L, R: g.R, any: g.L || g.R }, wantSide)) {
            diagnostics.push({
              code: 'EFFECT_HEMISPHERE_MISMATCH',
              severity: 'error',
              message: `Expected global hemisphere "${wantSide}".`,
            });
          }
        } else {
          for (const id of singleIntent.entities ?? []) {
            if (!afterVisible.has(id)) {
              diagnostics.push({
                code: 'EFFECT_HEMISPHERE_TARGET_HIDDEN',
                severity: 'error',
                target: id,
                message: `Entity "${id}" is not visible after hemisphere update.`,
              });
              continue;
            }
            const ent = ownGet(entitiesById, id);
            if (ent && ent.hemisphereMode !== 'none') {
              const eff = entityEffectiveHemispheres(afterSnapshot, ent);
              if (!effectiveMaskMatchesSide(eff, wantSide)) {
                diagnostics.push({
                  code: 'EFFECT_HEMISPHERE_MISMATCH',
                  severity: 'error',
                  target: id,
                  message: `Expected "${id}" effective hemisphere to be "${wantSide}".`,
                });
              }
            }
          }
        }
        break;
      }

      case 'filter_preset': {
        if (afterSnapshot.fibreFilter?.preset !== singleIntent.preset) {
          diagnostics.push({
            code: 'EFFECT_FILTER_PRESET_MISMATCH',
            severity: 'error',
            target: singleIntent.preset,
            message: `Fibre filter preset "${singleIntent.preset}" was not applied.`,
          });
        }
        if (ownGet(entitiesById, 'layer.swm') && !afterVisible.has('layer.swm')) {
          diagnostics.push({
            code: 'EFFECT_FILTER_SWM_HIDDEN',
            severity: 'error',
            target: 'layer.swm',
            message: 'Short-range contours (layer.swm) must be visible when applying a fibre filter preset.',
          });
        }
        break;
      }

      case 'filter_custom': {
        const ff = afterSnapshot.fibreFilter;
        if (
          !ff ||
          ff.preset !== null ||
          ff.mode !== singleIntent.mode ||
          !sortedArraysEqual(ff.setA, singleIntent.setA) ||
          !sortedArraysEqual(ff.setB, singleIntent.setB)
        ) {
          diagnostics.push({
            code: 'EFFECT_FILTER_CUSTOM_MISMATCH',
            severity: 'error',
            message: `Custom fibre filter "${singleIntent.mode}" was not preserved in the final state.`,
          });
        }
        if (
          singleIntent.mode !== 'all' &&
          ownGet(entitiesById, 'layer.swm') &&
          !afterVisible.has('layer.swm')
        ) {
          diagnostics.push({
            code: 'EFFECT_FILTER_SWM_HIDDEN',
            severity: 'error',
            target: 'layer.swm',
            message: 'Short-range contours (layer.swm) must be visible for a non-all fibre filter.',
          });
        }
        break;
      }

      default:
        break;
    }
  };

  if (intent.action === 'compound' && Array.isArray(intent.steps)) {
    for (const step of intent.steps) {
      if (step?.action === 'already_satisfied' || step?.action === 'clarify') continue;
      checkSingleEffect(step, { inCompound: true });
    }
  } else if (intent.action !== 'already_satisfied' && intent.action !== 'clarify') {
    checkSingleEffect(intent, { inCompound: false });
  }

  // Request-grounded verification (independent of what the model proposed)
  if (typeof request === 'string' && request.trim()) {
    const domains = analyzeRequestDomains(request, activeGrounding, beforeSnapshot);

    if (domains.forceClarify && intent.action !== 'clarify') {
      diagnostics.push({
        code: 'EFFECT_REQUEST_REQUIRES_CLARIFY',
        severity: 'error',
        path: '/intent',
        message: 'This request references absent anatomy or an unsupported hemisphere conflict and requires clarify.',
        hint: 'Return {"action":"clarify","reason":"..."} without modifying the scene.',
      });
      return diagnostics;
    }

    // 1. Cutaway drift & target check
    if (!domains.cutaway && afterSnapshot.cutaway.position !== beforeSnapshot.cutaway.position) {
      diagnostics.push({
        code: 'ASSISTANT_UNREQUESTED_CUTAWAY_DRIFT',
        severity: 'error',
        path: '/intent',
        message: 'Cutaway position changed even though cutaway was not requested (or was asked to remain unchanged).',
      });
    } else if (domains.cutaway) {
      const target = domains.cutawayTarget;
      if (target?.kind === 'exact' && afterSnapshot.cutaway.position !== target.value) {
        diagnostics.push({
          code: 'EFFECT_CUTAWAY_TARGET_MISMATCH',
          severity: 'error',
          path: '/intent/position',
          message: `Expected cutaway position ${target.value}, got ${afterSnapshot.cutaway.position}.`,
          hint:
            target.value !== beforeSnapshot.cutaway.position
              ? `Set cutaway position to ${target.value} (do not copy the current value ${beforeSnapshot.cutaway.position}).`
              : `Set cutaway position to ${target.value}.`,
        });
      } else if (!target && beforeSnapshot.cutaway.position === 0 && afterSnapshot.cutaway.position === 0) {
        diagnostics.push({
          code: 'EFFECT_CUTAWAY_TARGET_MISMATCH',
          severity: 'error',
          path: '/intent/position',
          message: 'Cutaway remained at 0 even though cutaway was requested.',
          hint: 'Set cutaway position to a positive integer in 1..100 (for example 50).',
        });
      }
    }

    // 2. Material drift & target check
    if (
      !domains.material &&
      Math.abs(afterSnapshot.material.tissueOpacity - beforeSnapshot.material.tissueOpacity) > 1e-6
    ) {
      diagnostics.push({
        code: 'ASSISTANT_UNREQUESTED_MATERIAL_DRIFT',
        severity: 'error',
        path: '/intent',
        message: 'Tissue opacity changed even though opacity/transparency was not requested (or was asked to remain unchanged).',
      });
    } else if (domains.material) {
      const target = domains.materialTarget;
      if (target?.kind === 'exact' && Math.abs(afterSnapshot.material.tissueOpacity - target.value) > 0.02) {
        diagnostics.push({
          code: 'EFFECT_MATERIAL_TARGET_MISMATCH',
          severity: 'error',
          path: '/intent/tissueOpacity',
          message: `Expected tissueOpacity near ${target.value}, got ${afterSnapshot.material.tissueOpacity}.`,
          hint:
            Math.abs(target.value - beforeSnapshot.material.tissueOpacity) > 1e-6
              ? `Set tissueOpacity to ${target.value} (do not copy ${beforeSnapshot.material.tissueOpacity}).`
              : `Set tissueOpacity to ${target.value}.`,
        });
      } else if (target?.kind === 'max' && afterSnapshot.material.tissueOpacity >= target.value) {
        diagnostics.push({
          code: 'EFFECT_MATERIAL_TARGET_MISMATCH',
          severity: 'error',
          path: '/intent/tissueOpacity',
          message: `Expected transparent tissueOpacity < ${target.value}, got ${afterSnapshot.material.tissueOpacity}.`,
          hint:
            Math.abs(target.suggested - beforeSnapshot.material.tissueOpacity) > 1e-6
              ? `Set tissueOpacity to ${target.suggested} for transparent cortex (do not copy ${beforeSnapshot.material.tissueOpacity}).`
              : `Set tissueOpacity to ${target.suggested} for transparent cortex.`,
        });
      } else if (target?.kind === 'min' && afterSnapshot.material.tissueOpacity < target.value) {
        diagnostics.push({
          code: 'EFFECT_MATERIAL_TARGET_MISMATCH',
          severity: 'error',
          path: '/intent/tissueOpacity',
          message: `Expected opaque tissueOpacity >= ${target.value}, got ${afterSnapshot.material.tissueOpacity}.`,
          hint:
            Math.abs(target.suggested - beforeSnapshot.material.tissueOpacity) > 1e-6
              ? `Set tissueOpacity to ${target.suggested} for opaque cortex (do not copy ${beforeSnapshot.material.tissueOpacity}).`
              : `Set tissueOpacity to ${target.suggested} for opaque cortex.`,
        });
      }
    }

    // 3. Playback drift
    if (
      !domains.playback &&
      (afterSnapshot.playback.playing !== beforeSnapshot.playback.playing ||
        afterSnapshot.playback.speed !== beforeSnapshot.playback.speed ||
        afterSnapshot.playback.settled !== beforeSnapshot.playback.settled)
    ) {
      diagnostics.push({
        code: 'ASSISTANT_UNREQUESTED_PLAYBACK_DRIFT',
        severity: 'error',
        path: '/intent',
        message: 'Playback state changed even though playback was not requested.',
      });
    }

    // 4. Turntable drift
    if (
      !domains.turntable &&
      Math.abs((afterSnapshot.turntable?.speedDegPerSec ?? 0) - (beforeSnapshot.turntable?.speedDegPerSec ?? 0)) > 1e-6
    ) {
      diagnostics.push({
        code: 'ASSISTANT_UNREQUESTED_TURNTABLE_DRIFT',
        severity: 'error',
        path: '/intent',
        message: 'Turntable speed changed even though turntable rotation was not requested.',
      });
    }

    // 5. Camera drift & target check
    if (!domains.camera && !camerasEqual(beforeSnapshot.camera, afterSnapshot.camera)) {
      diagnostics.push({
        code: 'ASSISTANT_UNREQUESTED_CAMERA_DRIFT',
        severity: 'error',
        path: '/intent',
        message: 'Camera pose changed even though a camera change was not requested.',
      });
    } else if (domains.camera && domains.requestedCameraPresets.length === 1) {
      const wantPreset = ownGet(catalog.cameraPresets, domains.requestedCameraPresets[0]);
      if (wantPreset && !cameraMatchesPreset(afterSnapshot, wantPreset)) {
        diagnostics.push({
          code: 'EFFECT_CAMERA_TARGET_MISMATCH',
          severity: 'error',
          path: '/intent',
          target: domains.requestedCameraPresets[0],
          message: `Expected camera preset "${domains.requestedCameraPresets[0]}".`,
        });
      }
    }

    // 6. Fibre filter drift & request-grounded verification
    if (!domains.filter && !fibreFiltersEqual(beforeSnapshot.fibreFilter, afterSnapshot.fibreFilter)) {
      diagnostics.push({
        code: 'ASSISTANT_UNREQUESTED_FILTER_DRIFT',
        severity: 'error',
        path: '/intent',
        message: 'Fibre filter changed even though no fibre filter was requested.',
      });
    } else if (domains.filter) {
      const ff = afterSnapshot.fibreFilter;
      if (domains.wantsResetFilter) {
        if (
          !ff ||
          ff.preset !== null ||
          ff.mode !== 'all' ||
          (ff.setA?.length ?? 0) > 0 ||
          (ff.setB?.length ?? 0) > 0
        ) {
          diagnostics.push({
            code: 'EFFECT_FILTER_TARGET_MISMATCH',
            severity: 'error',
            message: 'Expected fibre filter to be reset to mode="all" with empty sets.',
            hint: 'Emit filter_custom with mode="all", setA=[], setB=[].',
          });
        }
      } else if (domains.explicitFilterPresets.length > 0 && !domains.wantsCustomFilter) {
        if (!ff || !domains.explicitFilterPresets.includes(ff.preset)) {
          diagnostics.push({
            code: 'EFFECT_FILTER_PRESET_MISMATCH',
            severity: 'error',
            target: domains.explicitFilterPresets[0],
            message: `Expected fibre filter preset ${domains.explicitFilterPresets.join(' or ')}, got "${String(ff?.preset ?? 'none')}".`,
            hint: `Use filter_preset with preset "${domains.explicitFilterPresets[0]}".`,
          });
        }
        if (ownGet(entitiesById, 'layer.swm') && !afterVisible.has('layer.swm')) {
          diagnostics.push({
            code: 'EFFECT_FILTER_SWM_HIDDEN',
            severity: 'error',
            target: 'layer.swm',
            message: 'Short-range contours (layer.swm) must be visible when applying a fibre filter.',
          });
        }
      } else if (domains.wantsCustomFilter) {
        if (!ff || ff.mode === 'all') {
          diagnostics.push({
            code: 'EFFECT_FILTER_MODE_MISMATCH',
            severity: 'error',
            message: 'Custom fibre filter request cannot leave fibreFilter.mode as "all".',
            hint: 'Emit filter_custom with connects-between, connects-within, or touches-any and the requested endpoints.',
          });
        } else {
          if (ownGet(entitiesById, 'layer.swm') && !afterVisible.has('layer.swm')) {
            diagnostics.push({
              code: 'EFFECT_FILTER_SWM_HIDDEN',
              severity: 'error',
              target: 'layer.swm',
              message: 'Short-range contours (layer.swm) must be visible for a custom fibre filter.',
            });
          }
          const combinedSet = new Set([...(ff.setA ?? []), ...(ff.setB ?? [])]);
          for (const ep of domains.filterEndpointIds) {
            if (!combinedSet.has(ep)) {
              diagnostics.push({
                code: 'EFFECT_FILTER_ENDPOINT_MISSING',
                severity: 'error',
                target: ep,
                message: `Requested fibre filter endpoint "${ep}" is missing from setA/setB.`,
              });
            }
          }
          if (domains.filterModeHint === 'connects-between') {
            if (ff.mode !== 'connects-between') {
              diagnostics.push({
                code: 'EFFECT_FILTER_MODE_MISMATCH',
                severity: 'error',
                message: `Expected connects-between for connecting/between query, got "${ff.mode}".`,
              });
            } else if ((ff.setA?.length ?? 0) === 0 || (ff.setB?.length ?? 0) === 0) {
              diagnostics.push({
                code: 'EFFECT_FILTER_PAIR_MISMATCH',
                severity: 'error',
                message: 'connects-between filter requires non-empty setA and setB.',
              });
            } else if (domains.filterEndpointIds.length === 2) {
              const [e1, e2] = domains.filterEndpointIds;
              const matchesOrder1 = sortedArraysEqual(ff.setA, [e1]) && sortedArraysEqual(ff.setB, [e2]);
              const matchesOrder2 = sortedArraysEqual(ff.setA, [e2]) && sortedArraysEqual(ff.setB, [e1]);
              if (!matchesOrder1 && !matchesOrder2) {
                diagnostics.push({
                  code: 'EFFECT_FILTER_PAIR_MISMATCH',
                  severity: 'error',
                  message: `Expected connects-between pair {${e1}} x {${e2}}, got {${(ff.setA ?? []).join(',')}} x {${(ff.setB ?? []).join(',')}}.`,
                });
              }
            } else if (domains.filterEndpointIds.length > 2) {
              const setAIds = new Set(ff.setA ?? []);
              const hasOverlap = (ff.setB ?? []).some((id) => setAIds.has(id));
              if (hasOverlap) {
                diagnostics.push({
                  code: 'EFFECT_FILTER_PAIR_MISMATCH',
                  severity: 'error',
                  message: 'connects-between endpoint sets must be disjoint.',
                });
              }
            }
          } else if (domains.filterModeHint === 'connects-within') {
            if (ff.mode !== 'connects-within' || (ff.setB?.length ?? 0) > 0) {
              diagnostics.push({
                code: 'EFFECT_FILTER_MODE_MISMATCH',
                severity: 'error',
                message: `Expected connects-within with empty setB, got "${ff.mode}".`,
              });
            }
          } else if (domains.filterModeHint === 'connects' && domains.filterEndpointIds.length >= 2) {
            if (ff.mode !== 'connects-between' && ff.mode !== 'connects-within') {
              diagnostics.push({
                code: 'EFFECT_FILTER_MODE_MISMATCH',
                severity: 'error',
                message: `Expected connects-between or connects-within for connecting query, got "${ff.mode}".`,
              });
            }
          } else if (domains.filterModeHint === 'touches' && ff.mode !== 'touches-any') {
            diagnostics.push({
              code: 'EFFECT_FILTER_MODE_MISMATCH',
              severity: 'error',
              message: `Expected touches-any for touching query, got "${ff.mode}".`,
            });
          }
        }
      } else if (
        fibreFiltersEqual(beforeSnapshot.fibreFilter, afterSnapshot.fibreFilter) &&
        (!ff || ff.mode === 'all')
      ) {
        diagnostics.push({
          code: 'EFFECT_FILTER_TARGET_MISMATCH',
          severity: 'error',
          message: 'Fibre filter was requested but remained unchanged at mode="all".',
        });
      }
    }

    // 7. Visibility drift & request-grounded target coverage
    const allowsVisibilityEdit =
      domains.focus ||
      domains.add ||
      domains.hide ||
      domains.filter ||
      (domains.hemisphere && domains.hemisphereEntityIds.length > 0);
    if (!allowsVisibilityEdit) {
      if (!sortedArraysEqual([...beforeVisible], [...afterVisible])) {
        diagnostics.push({
          code: 'ASSISTANT_UNREQUESTED_VISIBILITY_DRIFT',
          severity: 'error',
          path: '/intent',
          message: 'Entity visibility changed even though no anatomy show/hide/focus/add change was requested.',
        });
      }
    } else if (domains.filter && !domains.focus && !domains.add && !domains.hide) {
      for (const id of beforeVisible) {
        if (!afterVisible.has(id)) {
          diagnostics.push({
            code: 'ASSISTANT_UNREQUESTED_VISIBILITY_DRIFT',
            severity: 'error',
            target: id,
            message: `Filter-only request unexpectedly hid "${id}".`,
          });
        }
      }
      for (const id of afterVisible) {
        if (!beforeVisible.has(id) && id !== 'layer.swm') {
          diagnostics.push({
            code: 'ASSISTANT_UNREQUESTED_VISIBILITY_DRIFT',
            severity: 'error',
            target: id,
            message: `Filter-only request unexpectedly showed unrelated "${id}".`,
          });
        }
      }
    }

    // 8. Required visible targets (specific entities, specific concepts, multi-concept coverage, add targets)
    if (domains.focus) {
      const allowedFocusPool = new Set([
        ...domains.focusCandidateEntityIds,
        ...domains.focusConcepts.flatMap((c) => c.entities),
        ...domains.addEntityIds,
        'layer.cortex',
        ...(domains.filter ? ['layer.swm'] : []),
      ]);
      for (const id of domains.focusSpecificEntityIds) {
        if (!afterVisible.has(id)) {
          diagnostics.push({
            code: 'EFFECT_MISSING_REQUESTED_TARGET',
            severity: 'error',
            target: id,
            message: `Requested entity "${id}" is not visible in the resulting view.`,
          });
        }
      }
      for (const concept of domains.focusConcepts) {
        if (concept.isSpecific) {
          for (const id of concept.entities) {
            if (!domains.excludedEntityIds.includes(id) && !afterVisible.has(id)) {
              diagnostics.push({
                code: 'EFFECT_MISSING_REQUESTED_TARGET',
                severity: 'error',
                target: id,
                message: `Requested concept "${concept.id}" entity "${id}" is missing from the resulting view.`,
              });
            }
          }
        } else {
          const otherConceptEntities = new Set(
            domains.focusConcepts
              .filter((c) => c.id !== concept.id)
              .flatMap((c) => c.entities),
          );
          const uniquePool = concept.entities.filter(
            (id) => !domains.excludedEntityIds.includes(id) && !otherConceptEntities.has(id),
          );
          const checkPool =
            uniquePool.length > 0
              ? uniquePool
              : concept.entities.filter((id) => !domains.excludedEntityIds.includes(id));
          const covered = checkPool.some((id) => afterVisible.has(id));
          if (!covered) {
            diagnostics.push({
              code: 'EFFECT_MISSING_REQUESTED_TARGET',
              severity: 'error',
              target: concept.id,
              message: `Requested concept "${concept.id}" is not represented in the resulting view.`,
            });
          }
        }
      }
      // Require distinct requested concept IDs when focus_concept steps are used for multi-concept requests
      if (domains.focusConcepts.length >= 2) {
        const steps =
          intent.action === 'compound' && Array.isArray(intent.steps) ? intent.steps : [intent];
        const conceptSteps = steps.filter((s) => s?.action === 'focus_concept');
        if (conceptSteps.length > 0) {
          const usedConceptIds = new Set(
            conceptSteps.flatMap((s) =>
              Array.isArray(s.concepts)
                ? s.concepts
                : typeof s.concept === 'string' && s.concept
                  ? [s.concept]
                  : [],
            ),
          );
          for (const concept of domains.focusConcepts) {
            if (!usedConceptIds.has(concept.id)) {
              diagnostics.push({
                code: 'EFFECT_MISSING_REQUESTED_TARGET',
                severity: 'error',
                target: concept.id,
                message: `Requested concept "${concept.id}" was omitted from focus_concept.concepts.`,
              });
            }
          }
        }
      }
      // Reject unrelated visible entities whenever focus isolation was requested (no hemisphere bypass!)
      if (intent.action !== 'clarify') {
        for (const id of afterVisible) {
          if (!allowedFocusPool.has(id)) {
            diagnostics.push({
              code: 'EFFECT_UNREQUESTED_TARGET',
              severity: 'error',
              target: id,
              message: `Entity "${id}" was not requested by the focus query.`,
            });
          }
        }
      }
    }

    // Bidirectional preservation of unrelated entities & effective masks on ALL scoped non-focus, non-global edits
    if (!domains.focus && !domains.globalHemisphereSide && (domains.add || domains.hide || domains.hemisphere)) {
      const hiddenTargets = new Set([...domains.hideEntityIds, ...domains.excludedEntityIds]);
      const modifiedMaskTargets = new Set([
        ...domains.addEntityIds,
        ...domains.hideEntityIds,
        ...domains.hemisphereEntityIds,
        ...domains.sideHideTargets.map((s) => s.entityId),
        ...domains.excludedEntityIds,
        ...(domains.filter ? ['layer.swm'] : []),
      ]);
      for (const id of beforeVisible) {
        if (hiddenTargets.has(id)) continue;
        if (!afterVisible.has(id)) {
          diagnostics.push({
            code: 'EFFECT_ADD_DROPPED_EXISTING',
            severity: 'error',
            target: id,
            message: `Previously visible entity "${id}" was unexpectedly hidden during scoped edit.`,
          });
          continue;
        }
        if (modifiedMaskTargets.has(id)) continue;
        const ent = ownGet(entitiesById, id);
        if (!ent || ent.hemisphereMode === 'none') continue;
        const bEff = entityEffectiveHemispheres(beforeSnapshot, ent);
        const aEff = entityEffectiveHemispheres(afterSnapshot, ent);
        if (bEff.L !== aEff.L || bEff.R !== aEff.R) {
          diagnostics.push({
            code: 'EFFECT_ADD_CHANGED_EXISTING_HEMISPHERE',
            severity: 'error',
            target: id,
            message: `Scoped edit unexpectedly altered effective hemisphere of "${id}".`,
          });
        }
      }
    }

    for (const id of domains.addEntityIds) {
      if (!afterVisible.has(id)) {
        diagnostics.push({
          code: 'EFFECT_MISSING_REQUESTED_TARGET',
          severity: 'error',
          target: id,
          message: `Requested added entity "${id}" is not visible in the resulting view.`,
        });
      }
    }

    for (const id of domains.excludedEntityIds) {
      if (afterVisible.has(id)) {
        diagnostics.push({
          code: 'EFFECT_EXCLUDED_TARGET_VISIBLE',
          severity: 'error',
          target: id,
          message: `Excluded entity "${id}" must not remain visible.`,
        });
      }
    }

    // 9. Required hidden targets & side-scoped hides
    for (const id of domains.hideEntityIds) {
      if (afterVisible.has(id)) {
        diagnostics.push({
          code: 'EFFECT_HIDE_TARGET_STILL_VISIBLE',
          severity: 'error',
          target: id,
          message: `Requested hidden entity "${id}" remained visible.`,
        });
      }
    }

    for (const { entityId, hideSide } of domains.sideHideTargets) {
      const ent = ownGet(entitiesById, entityId);
      if (!ent) continue;
      const beforeEff = beforeVisible.has(entityId)
        ? entityEffectiveHemispheres(beforeSnapshot, ent)
        : { L: false, R: false, any: false };
      const afterEff = afterVisible.has(entityId)
        ? entityEffectiveHemispheres(afterSnapshot, ent)
        : { L: false, R: false, any: false };
      const oppositeSide = hideSide === 'L' ? 'R' : 'L';
      if (afterEff[hideSide]) {
        diagnostics.push({
          code: 'EFFECT_HEMISPHERE_MISMATCH',
          severity: 'error',
          target: entityId,
          message: `Requested hiding ${hideSide} hemisphere of "${entityId}", but ${hideSide} remained visible.`,
        });
      }
      if (beforeEff[oppositeSide] && !afterEff[oppositeSide]) {
        diagnostics.push({
          code: 'EFFECT_HIDE_DROPPED_OPPOSITE_HEMISPHERE',
          severity: 'error',
          target: entityId,
          message: `Hiding ${hideSide} side of "${entityId}" unexpectedly dropped its ${oppositeSide} hemisphere.`,
          hint: `Keep "${entityId}" visible and set its hemisphere to "${oppositeSide}" instead of hiding both sides.`,
        });
      }
    }

    // 10. Request-grounded per-entity and global hemisphere checks
    for (const [id, wantSide] of Object.entries(domains.perEntityHemispheres)) {
      const ent = ownGet(entitiesById, id);
      if (!ent || ent.hemisphereMode === 'none') continue;
      if (!afterVisible.has(id)) {
        diagnostics.push({
          code: 'EFFECT_REQUIRED_TARGET_HIDDEN',
          severity: 'error',
          target: id,
          message: `Requested entity "${id}" (${wantSide}) is not visible in the resulting view.`,
        });
        continue;
      }
      const eff = entityEffectiveHemispheres(afterSnapshot, ent);
      if (!effectiveMaskMatchesSide(eff, wantSide)) {
        diagnostics.push({
          code: 'EFFECT_HEMISPHERE_MISMATCH',
          severity: 'error',
          target: id,
          message: `Expected "${id}" to show hemisphere "${wantSide}", got L=${eff.L}, R=${eff.R}.`,
        });
      }
    }

    if (domains.globalHemisphereSide) {
      const g = afterSnapshot.hemispheres.global;
      if (!effectiveMaskMatchesSide({ L: g.L, R: g.R, any: g.L || g.R }, domains.globalHemisphereSide)) {
        diagnostics.push({
          code: 'EFFECT_HEMISPHERE_MISMATCH',
          severity: 'error',
          message: `Expected global hemisphere "${domains.globalHemisphereSide}", got L=${g.L}, R=${g.R}.`,
        });
      }
    }
  }

  return diagnostics;
}

/**
 * Deterministically compiles a typed `ViewIntent` into allowlisted canonical
 * scene commands, dry-runs them against `applySceneCommands`, checks idempotency
 * and global-Atlas persistability, and verifies post-conditions via `validateViewEffect`.
 *
 * @param {object} intent
 * @param {{
 *   snapshot: object,
 *   catalog: object,
 *   grounding?: object,
 *   isGlobalAtlas?: boolean,
 *   request?: string,
 * }} [context]
 * @returns {{ commands: object[], noChangeReason: 'already_satisfied' | 'clarify' | null, diagnostics: object[] }}
 */
export function compileViewIntent(
  intent,
  { snapshot, catalog, grounding, isGlobalAtlas, request } = {},
) {
  if (!isPlainObject(intent) || typeof intent.action !== 'string') {
    return {
      commands: [],
      noChangeReason: null,
      diagnostics: [
        {
          code: 'INTENT_INVALID',
          severity: 'error',
          path: '/intent',
          message: 'intent must be a plain object with a string action.',
        },
      ],
    };
  }

  if (intent.action === 'clarify') {
    return { commands: [], noChangeReason: 'clarify', diagnostics: [] };
  }

  if (intent.action === 'already_satisfied') {
    if (snapshot && catalog && typeof request === 'string' && request.trim()) {
      const normalizedBefore = normalizeCanonicalSnapshot(snapshot, catalog);
      const activeGrounding = grounding ?? getDefaultAtlasGrounding(catalog);
      const effectDiags = validateViewEffect({
        request,
        intent,
        beforeSnapshot: normalizedBefore,
        afterSnapshot: normalizedBefore,
        commands: [],
        grounding: activeGrounding,
        catalog,
      });
      if (effectDiags.length > 0) {
        return { commands: [], noChangeReason: null, diagnostics: effectDiags };
      }
    }
    return { commands: [], noChangeReason: 'already_satisfied', diagnostics: [] };
  }

  if (!snapshot || !catalog) {
    return {
      commands: [],
      noChangeReason: null,
      diagnostics: [
        {
          code: 'INTENT_MISSING_STATE',
          severity: 'error',
          message: 'Cannot compile ViewIntent without a current snapshot and catalog.',
        },
      ],
    };
  }

  const normalizedBefore = normalizeCanonicalSnapshot(snapshot, catalog);
  let compiledCommands = [];

  if (intent.action === 'compound') {
    if (!Array.isArray(intent.steps) || intent.steps.length === 0 || intent.steps.length > MAX_COMPOUND_STEPS) {
      return {
        commands: [],
        noChangeReason: null,
        diagnostics: [
          {
            code: 'INTENT_INVALID_COMPOUND',
            severity: 'error',
            path: '/intent/steps',
            message: `compound requires between 1 and ${MAX_COMPOUND_STEPS} steps.`,
          },
        ],
      };
    }

    const hasSelectStep = intent.steps.some((s) => s?.action === 'select');
    const hasActiveFilterStep = intent.steps.some(
      (s) =>
        s?.action === 'filter_preset' ||
        (s?.action === 'filter_custom' && s.mode !== 'all'),
    );
    let simSnapshot = normalizedBefore;
    for (let i = 0; i < intent.steps.length; i += 1) {
      const step = intent.steps[i];
      if (!isPlainObject(step) || step.action === 'compound') {
        return {
          commands: [],
          noChangeReason: null,
          diagnostics: [
            {
              code: 'ASSISTANT_NESTED_COMPOUND',
              severity: 'error',
              path: `/intent/steps/${i}`,
              message: 'Nested compound intents are not permitted.',
            },
          ],
        };
      }
      if (step.action === 'already_satisfied' || step.action === 'clarify') {
        return {
          commands: [],
          noChangeReason: null,
          diagnostics: [
            {
              code: 'INTENT_INVALID_COMPOUND_STEP',
              severity: 'error',
              path: `/intent/steps/${i}`,
              message: `Compound step "${step.action}" is not allowed inside compound.`,
            },
          ],
        };
      }
      const stepResult = compileSingleIntent(step, simSnapshot, catalog, {
        preserveSelection: hasSelectStep,
        preserveSwm: hasActiveFilterStep,
        grounding,
      });
      if (stepResult.diagnostics.length > 0) {
        return { commands: [], noChangeReason: null, diagnostics: stepResult.diagnostics };
      }
      if (stepResult.commands.length > 0) {
        try {
          simSnapshot = applySceneCommands(simSnapshot, stepResult.commands, catalog);
        } catch (err) {
          return {
            commands: [],
            noChangeReason: null,
            diagnostics: [
              {
                code: 'INTENT_COMPOUND_DRY_RUN_ERROR',
                severity: 'error',
                path: `/intent/steps/${i}`,
                message: err instanceof Error ? err.message : String(err),
              },
            ],
          };
        }
        compiledCommands.push(...stepResult.commands);
      }
    }
  } else {
    const single = compileSingleIntent(intent, normalizedBefore, catalog, { grounding });
    if (single.diagnostics.length > 0) {
      return { commands: [], noChangeReason: null, diagnostics: single.diagnostics };
    }
    compiledCommands = single.commands;
  }

  // Dry-run and idempotency check
  const beforeSerialized = serializeSceneSnapshot(normalizedBefore);
  let afterSnapshot = normalizedBefore;
  if (compiledCommands.length > 0) {
    try {
      afterSnapshot = applySceneCommands(normalizedBefore, compiledCommands, catalog);
    } catch (err) {
      if (err && typeof err === 'object' && Array.isArray(err.diagnostics) && err.diagnostics.length > 0) {
        return {
          commands: [],
          noChangeReason: null,
          diagnostics: err.diagnostics.map((d) => ({
            code: d.code || 'ASSISTANT_SEMANTIC_ERROR',
            severity: 'error',
            ...(d.path ? { path: d.path } : {}),
            message: d.message || 'Compiled command failed semantic validation.',
          })),
        };
      }
      return {
        commands: [],
        noChangeReason: null,
        diagnostics: [
          {
            code: 'ASSISTANT_DRY_RUN_ERROR',
            severity: 'error',
            message: err instanceof Error ? err.message : String(err),
          },
        ],
      };
    }
  }

  const activeGrounding = grounding ?? getDefaultAtlasGrounding(catalog);
  // Run effect verification BEFORE idempotent already_satisfied downgrade so an
  // echoed wrong value (e.g. cutaway=0 on "cutaway to 50%") triggers repair instead
  // of being silently accepted as already_satisfied.
  const effectDiagnostics = validateViewEffect({
    request,
    intent,
    beforeSnapshot: normalizedBefore,
    afterSnapshot,
    commands: compiledCommands,
    grounding: activeGrounding,
    catalog,
  });
  if (effectDiagnostics.length > 0) {
    return {
      commands: [],
      noChangeReason: null,
      diagnostics: effectDiagnostics,
    };
  }

  const afterSerialized = serializeSceneSnapshot(afterSnapshot);
  if (compiledCommands.length === 0 || afterSerialized === beforeSerialized) {
    if (isIntentAlreadySatisfied(intent, normalizedBefore, catalog, activeGrounding)) {
      return {
        commands: [],
        noChangeReason: 'already_satisfied',
        diagnostics: [],
      };
    }
    return {
      commands: [],
      noChangeReason: null,
      diagnostics: [
        {
          code: 'ASSISTANT_PLAN_NO_EFFECT',
          severity: 'error',
          path: '/intent',
          message: 'Intent did not change the current view.',
          hint: 'Emit an action that changes the current view, or return already_satisfied/clarify.',
        },
      ],
    };
  }

  // Check global-Atlas persistability when applicable
  const checkGlobalPersistence =
    isGlobalAtlas === true ||
    (isGlobalAtlas === undefined &&
      normalizedBefore.controlPolicy?.mode === 'explore' &&
      normalizedBefore.visual?.id === 'atlas' &&
      (normalizedBefore.annotations?.labels?.length ?? 0) === 0 &&
      (normalizedBefore.annotations?.markers?.length ?? 0) === 0 &&
      normalizedBefore.annotations?.cascade == null &&
      (normalizedBefore.selection?.subparts?.length ?? 0) === 0);

  if (checkGlobalPersistence) {
    try {
      validateAtlasSnapshot(afterSnapshot, catalog);
    } catch (err) {
      return {
        commands: [],
        noChangeReason: null,
        diagnostics: [
          {
            code: 'ASSISTANT_UNPERSISTABLE_ATLAS_STATE',
            severity: 'error',
            path: '/intent',
            message:
              err instanceof Error
                ? err.message
                : 'Resulting state cannot be persisted as a global Atlas view.',
          },
        ],
      };
    }
  }

  return {
    commands: compiledCommands,
    noChangeReason: null,
    diagnostics: [],
  };
}
