/**
 * Pure, zero-DOM multi-turn conversation, follow-up resolution, exploratory
 * view-query extraction, token-budgeted history formatting, and contextual
 * suggestion chips for the Brain Atlas local assistant.
 *
 * Pure JS only: zero DOM/browser globals, zero browser storage, zero Three.js,
 * zero static inference-engine or YAML/parser imports.
 */

import { ownGet } from '../shared/utils.js';
import {
  createAtlasGrounding,
  getDefaultAtlasGrounding,
  groundAtlasRequest,
} from './atlas-grounding.js';
import { analyzeRequestDomains } from './view-intent.js';

export const MAX_CONVERSATION_TURNS = 12;

const NEW_SESSION_RE =
  /^(?:please\s+)?(?:start\s+(?:a\s+)?new\s+(?:session|chat|conversation)|new\s+(?:session|chat|conversation)|start\s+(?:over|fresh)|fresh\s+(?:session|start|chat)|clear\s+(?:the\s+)?(?:chat|conversation|history|session|thread)|reset\s+(?:the\s+)?(?:chat|conversation|history|session|thread))[.!?\s]*$/i;

const META_ONLY_QUESTION_RE =
  /\b(?:real\s+(?:vs\.?|versus|or)\s+(?:schematic|modeled|modelled|illustrative)|schematic\s+(?:vs\.?|versus|or)\s+real|what\s+(?:is|are)\s+(?:currently\s+)?(?:visible|shown|displayed|on\s+screen)|what\s+am\s+i\s+looking\s+at|explain\s+(?:this|the\s+current)\s+(?:view|scene|image)|summarize\s+(?:this|the\s+current)\s+(?:view|scene)|summarise\s+(?:this|the\s+current)\s+(?:view|scene)|describe\s+(?:this|the\s+current)\s+(?:view|scene)|what\s+does\s+(?:the\s+)?(?:cutaway|cut\s*away|opacity|tissue\s+opacity|fibre\s+filter|fiber\s+filter|turntable|playback|draft|mirrored|schematic|undirected|50\/50)\b|is\s+(?:the\s+)?(?:optic\s+radiation|or|anterior\s+pathway|swm|short[- ]?range)\s+(?:mirrored|real|schematic|directed|undirected)|are\s+(?:the\s+)?(?:association\s+tracts?|short[- ]?range\s+contours?|swm)\s+(?:real|schematic|directed|undirected|mirrored)|how\s+(?:is|are)\s+(?:the\s+)?(?:layer\.swm|swm|short[- ]?range|optic\s+radiation|association\s+tracts?|anterior\s+pathway)\s+(?:modeled|modelled|derived|represented|animated)|how\s+accurate\s+is\s+(?:this|the\s+atlas)|what\s+(?:is|are)\s+the\s+(?:limitations?|fidelity|provenance|sources?|caveats?))\b/i;

const EXPLICIT_VIEW_EDIT_VERB_RE =
  /\b(?:show|hide|isolate|focus|display|visualize|set|make|turn|switch|apply|add|remove|enable|disable|cutaway|cut\s*away|sliced?|rotate|zoom|pause|play|resume|filter|select|deselect|unselect)\b/i;

const CONVERSATIONAL_WORDS_RE =
  /\b(?:explain|describe|tell|how|why|what|walk|teach|learn|understand|about|work|works|function|functions|role|roles|does|do|did|is|are|was|were|compare|difference|differences|mean|meaning|real|schematic|mirrored|summary|summarize|summarise|overview|briefly|please|can|could|would|will|me|us|i|we|you|it|its|that|this|they|them|their|the|a|an|of|for|in|on|to|with|and|or|which|where|when|who)\b/gi;

const AFFIRMATIVE_REPLY_RE =
  /^(?:(?:yes|yeah|yep|yup|sure|ok|okay)(?:\s+please)?|please(?:\s+do)?|go\s+ahead|sounds?\s+good|do\s+(?:it|that)|that\s+one|first\s+one|option\s*1|1)[.!?\s]*$/i;

const BARE_HEMI_REPLY_RE =
  /^(?:please\s+)?(?:(?:show|view|use|keep|switch\s+to|try|just|only|the|now)\s+)*(left|right|both|bilateral)(?:\s+(?:side|sides|hemisphere|hemispheres|only))?[.!?\s]*$/i;

const PRONOUN_HIDE_RE =
  /^(?:please\s+)?(?:now\s+|also\s+)?(?:hide|remove|turn\s+off|switch\s+off|disable|drop)\s+(?:it|them|that|those|this)[.!?\s]*$/i;

const ELLIPTICAL_FOLLOWUP_RE =
  /^(?:what\s+about|how\s+about|and|also|now|compare(?:\s+it)?\s+with)\s+(.+?)[.!?\s]*$/i;

const LEADING_CONVERSATION_CLAUSE_RE =
  /\b(?:explain|describe|tell\s+me\s+about|walk\s+me\s+through|teach\s+me\s+about|help\s+me\s+understand|how\s+does|how\s+do|how\s+is|why\s+does|why\s+do|why\s+is|what\s+is|what\s+are|what\s+does|what\s+do|where\s+is|where\s+are|which\s+areas?|compare)\b/i;

const DEFAULT_CLARIFY_OPTIONS = Object.freeze([
  'Show memory regions',
  'Show dorsal stream',
  'Show face network',
]);

function normalizeText(text) {
  return typeof text === 'string'
    ? text.replace(/[\u2018\u2019\u2032]/g, "'").trim().replace(/\s+/g, ' ')
    : '';
}

function resolveGroundingIndex(grounding, catalog) {
  if (grounding && grounding.entityRecords) return grounding;
  if (grounding && grounding.catalog) return getDefaultAtlasGrounding(grounding.catalog);
  if (catalog && typeof catalog === 'object') return getDefaultAtlasGrounding(catalog);
  return createAtlasGrounding({});
}

function uniqueStrings(values) {
  const out = [];
  const seen = new Set();
  for (const v of values ?? []) {
    if (typeof v !== 'string') continue;
    const trimmed = v.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

function formatEntityNames(entityIds, catalog, limit = 3) {
  const entitiesById = catalog?.entitiesById ?? {};
  const names = [];
  for (const id of entityIds ?? []) {
    const ent = ownGet(entitiesById, id);
    names.push(ent?.label || id);
    if (names.length >= limit) break;
  }
  return names;
}

/**
 * Returns true when the user explicitly requests starting a fresh conversation
 * thread (never matching view-only resets like "reset view" or "reset cutaway").
 *
 * @param {string} prompt
 * @returns {boolean}
 */
export function isNewSessionRequest(prompt) {
  const text = normalizeText(prompt);
  if (!text) return false;
  return NEW_SESSION_RE.test(text);
}

/**
 * Resolves pending clarification replies and elliptical/pronoun follow-up
 * turns into a concrete view-planning query while preserving existing context.
 *
 * @param {string} rawPrompt
 * @param {{
 *   turns?: readonly object[],
 *   pendingClarification?: object | null,
 *   activeTopicEntities?: readonly string[],
 *   activeTopicConcepts?: readonly string[],
 * }} [sessionContext]
 * @param {{ grounding?: object, snapshot?: object, catalog?: object }} [deps]
 */
export function resolveFollowUpRequest(
  rawPrompt,
  sessionContext = {},
  { grounding, snapshot, catalog } = {},
) {
  const text = normalizeText(rawPrompt);
  const index = resolveGroundingIndex(grounding, catalog);
  const activeCatalog = catalog ?? index?.catalog ?? null;
  const pending = sessionContext?.pendingClarification ?? null;
  const activeEntities = uniqueStrings(sessionContext?.activeTopicEntities ?? []);
  const activeConcepts = uniqueStrings(sessionContext?.activeTopicConcepts ?? []);

  if (!text) {
    return {
      resolvedViewQuery: '',
      isFollowUp: false,
      consumedClarification: false,
      keepCurrentView: true,
    };
  }

  // 1. Bare hemisphere reply (e.g. "left", "just the right side", "both hemispheres")
  const hemiMatch = BARE_HEMI_REPLY_RE.exec(text);
  if (hemiMatch) {
    const rawSide = hemiMatch[1].toLowerCase();
    const sideWord = rawSide === 'left' ? 'left' : rawSide === 'right' ? 'right' : 'both';
    const sidePhrase = sideWord === 'both' ? 'both hemispheres' : `${sideWord} hemisphere`;

    const targetEntities =
      pending?.topicEntities?.length > 0
        ? pending.topicEntities
        : activeEntities.filter((id) => id !== 'layer.cortex');

    if (targetEntities.length > 0 && targetEntities.length <= 6) {
      return {
        resolvedViewQuery: `Show ${targetEntities.join(', ')} ${sidePhrase}`,
        isFollowUp: true,
        consumedClarification: Boolean(pending),
        keepCurrentView: false,
      };
    }

    if (pending?.topicConcepts?.length > 0) {
      const conceptLabels = pending.topicConcepts
        .map((cid) => ownGet(index?.conceptById, cid)?.label)
        .filter(Boolean);
      if (conceptLabels.length > 0) {
        return {
          resolvedViewQuery: `Show ${conceptLabels.join(' and ')} ${sidePhrase}`,
          isFollowUp: true,
          consumedClarification: true,
          keepCurrentView: false,
        };
      }
    }

    return {
      resolvedViewQuery: `${sidePhrase}`,
      isFollowUp: Boolean(pending || (sessionContext?.turns?.length ?? 0) > 0),
      consumedClarification: Boolean(pending),
      keepCurrentView: false,
    };
  }

  // 2. Affirmative reply to a pending clarification ("yes", "ok", "option 1")
  if (pending && AFFIRMATIVE_REPLY_RE.test(text)) {
    const options = Array.isArray(pending.suggestedOptions) ? pending.suggestedOptions : [];
    const firstViewOption = options.find(
      (opt) => typeof opt === 'string' && !/explain this view|what is real/i.test(opt),
    );
    if (firstViewOption) {
      return {
        resolvedViewQuery: firstViewOption,
        isFollowUp: true,
        consumedClarification: true,
        keepCurrentView: false,
      };
    }
    return {
      resolvedViewQuery: text,
      isFollowUp: true,
      consumedClarification: true,
      keepCurrentView: true,
    };
  }

  // 3. Pending clarification followed by a short direct answer (e.g. "V1", "hippocampus", "optic radiation")
  if (pending) {
    const grounded = groundAtlasRequest(index, text, { snapshot });
    const domains = analyzeRequestDomains(text, grounded, snapshot);
    if (!domains.forceClarify && (domains.activeDomainCount >= 1 || domains.resetOrAll)) {
      const bareEntityOrConcept =
        !EXPLICIT_VIEW_EDIT_VERB_RE.test(text) &&
        !domains.cutaway &&
        !domains.material &&
        !domains.playback &&
        !domains.filter &&
        !domains.camera &&
        !domains.turntable &&
        !domains.resetOrAll &&
        ((grounded.matchedConcepts?.length ?? 0) > 0 ||
          (grounded.specificEntityIds?.length ?? 0) > 0);
      return {
        resolvedViewQuery: bareEntityOrConcept ? `Show ${text}` : text,
        isFollowUp: true,
        consumedClarification: true,
        keepCurrentView: false,
      };
    }
    const hasMatch =
      (grounded.matchedConcepts?.length ?? 0) > 0 ||
      (grounded.specificEntityIds?.length ?? 0) > 0;
    const hasConflictOrMixed =
      Boolean(domains.hasMixedHemispheres) ||
      Object.keys(domains.perEntityHemispheres ?? {}).length > 1 ||
      (/\bleft\b/i.test(text) && /\bright\b/i.test(text));
    if (
      hasMatch &&
      !hasConflictOrMixed &&
      isConversationalResidueOnly(text, grounded, index, activeCatalog)
    ) {
      const entityHint =
        grounded.specificEntityIds.length > 0
          ? grounded.specificEntityIds.join(', ')
          : grounded.matchedConcepts.map((c) => c.label).join(' and ');
      return {
        resolvedViewQuery: `Show ${entityHint}`,
        isFollowUp: true,
        consumedClarification: true,
        keepCurrentView: false,
      };
    }
    return {
      resolvedViewQuery: text,
      isFollowUp: true,
      consumedClarification: true,
      keepCurrentView: false,
    };
  }

  // 4. Pronoun hide ("now hide it", "remove it")
  if (PRONOUN_HIDE_RE.test(text)) {
    const nonCortex = activeEntities.filter((id) => id !== 'layer.cortex');
    const targets = nonCortex.length > 0 ? nonCortex : activeEntities;
    if (targets.length > 0 && targets.length <= 6) {
      return {
        resolvedViewQuery: `Hide ${targets.join(', ')}`,
        isFollowUp: true,
        consumedClarification: false,
        keepCurrentView: false,
      };
    }
  }

  // 5. Elliptical follow-up ("what about FG4?", "and V2?", "compare with dorsal stream")
  const hasPriorTurns = (sessionContext?.turns?.length ?? 0) > 0;
  const ellipMatch = ELLIPTICAL_FOLLOWUP_RE.exec(text);
  if (hasPriorTurns && ellipMatch) {
    const tail = ellipMatch[1].trim();
    const isAdditive = /^(?:and|also|compare(?:\s+it)?\s+with)\b/i.test(text);
    const tailGrounded = groundAtlasRequest(index, tail, { snapshot });
    const tailDomains = analyzeRequestDomains(tail, tailGrounded, snapshot);
    if (
      !tailDomains.forceClarify &&
      (tailDomains.activeDomainCount >= 1 || tailDomains.resetOrAll)
    ) {
      const prefix = isAdditive ? 'Also show ' : '';
      const alreadyHasVerb = EXPLICIT_VIEW_EDIT_VERB_RE.test(tail);
      const rewritten = !alreadyHasVerb && prefix ? `${prefix}${tail}` : tail;
      return {
        resolvedViewQuery: rewritten,
        isFollowUp: true,
        consumedClarification: false,
        keepCurrentView: false,
      };
    }
    if (
      (tailGrounded.matchedConcepts?.length ?? 0) > 0 ||
      (tailGrounded.specificEntityIds?.length ?? 0) > 0
    ) {
      const label =
        tailGrounded.specificEntityIds.length > 0
          ? formatEntityNames(tailGrounded.specificEntityIds, activeCatalog).join(', ')
          : tailGrounded.matchedConcepts.map((c) => c.label).join(' and ');
      return {
        resolvedViewQuery: `${isAdditive ? 'Also show' : 'Show'} ${label}`,
        isFollowUp: true,
        consumedClarification: false,
        keepCurrentView: false,
      };
    }
  }

  return {
    resolvedViewQuery: text,
    isFollowUp: Boolean(
      hasPriorTurns &&
        (activeEntities.length > 0 || activeConcepts.length > 0) &&
        /\b(?:it|them|this|that|those|same|again)\b/i.test(text),
    ),
    consumedClarification: false,
    keepCurrentView: false,
  };
}

function buildSuggestedOptions(grounded, index, catalog) {
  const options = [];
  const concepts = Array.isArray(grounded?.matchedConcepts) ? grounded.matchedConcepts : [];
  for (const c of concepts) {
    if (c?.label) options.push(`Show ${c.label}`);
  }
  const entities = Array.isArray(grounded?.specificEntityIds) ? grounded.specificEntityIds : [];
  for (const id of entities) {
    const ent = ownGet(catalog?.entitiesById ?? index?.catalog?.entitiesById, id);
    if (ent?.label) options.push(`Show ${ent.label}`);
  }
  for (const fallback of DEFAULT_CLARIFY_OPTIONS) {
    options.push(fallback);
  }
  return uniqueStrings(options).slice(0, 3);
}

function isConversationalResidueOnly(text, grounded, index, catalog) {
  let stripped = normalizeText(text).toLowerCase();
  const entitiesById = catalog?.entitiesById ?? index?.catalog?.entitiesById ?? {};
  const phrasesToRemove = [];
  for (const c of grounded?.matchedConcepts ?? []) {
    if (c?.label) phrasesToRemove.push(c.label.toLowerCase());
    const full = c?.id ? ownGet(index?.conceptById, c.id) : null;
    for (const kw of full?.keywords ?? []) phrasesToRemove.push(kw.toLowerCase());
  }
  for (const id of [...(grounded?.specificEntityIds ?? []), ...(grounded?.candidateEntityIds ?? [])]) {
    phrasesToRemove.push(id.toLowerCase());
    const ent = ownGet(entitiesById, id);
    if (ent?.label) phrasesToRemove.push(ent.label.toLowerCase());
    const rec = index?.entityRecordById?.get?.(id);
    for (const alias of rec?.aliasPhrases ?? []) phrasesToRemove.push(alias.toLowerCase());
  }
  for (const cam of grounded?.matchedCameraPresets ?? []) {
    phrasesToRemove.push(`${cam} view`, `from the ${cam}`, `from ${cam}`, cam);
  }
  phrasesToRemove.push(
    'left hemisphere', 'right hemisphere', 'both hemispheres',
    'left side', 'right side', 'both sides', 'left', 'right', 'both', 'bilateral',
    'show', 'hide', 'focus', 'isolate', 'display', 'visualize', 'view',
    'also', 'add', 'include', 'cutaway', 'cut away', 'slice', 'sliced',
    'transparent', 'transparency', 'opaque', 'opacity', 'play', 'pause', 'resume',
    'back', 'front', 'top', 'side', 'above', 'posterior', 'anterior', 'lateral', 'dorsal', 'home',
  );
  phrasesToRemove.sort((a, b) => b.length - a.length);
  for (const phrase of phrasesToRemove) {
    if (!phrase) continue;
    const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    stripped = stripped.replace(new RegExp(`(?:^|[^a-z0-9])${escaped}(?=$|[^a-z0-9])`, 'gi'), ' ');
  }
  stripped = stripped.replace(CONVERSATIONAL_WORDS_RE, ' ').replace(/[^a-z0-9]+/g, ' ').trim();
  return stripped.length === 0;
}

/**
 * Extracts a safe, planner-ready view sub-query from exploratory or mixed
 * conversational prompts while keeping `analyzeRequestDomains()` strict for
 * direct callers and failing safely to `clarify` on genuinely absent/conflicting requests.
 *
 * @param {string} prompt
 * @param {{ grounding?: object, snapshot?: object, catalog?: object }} [deps]
 * @returns {{
 *   kind: 'plan' | 'unchanged' | 'clarify',
 *   viewQuery?: string,
 *   domains?: object,
 *   reason?: string,
 *   suggestedOptions?: readonly string[],
 * }}
 */
export function extractExploratoryViewQuery(
  prompt,
  { grounding, snapshot, catalog } = {},
) {
  const text = normalizeText(prompt);
  if (!text) {
    return { kind: 'unchanged', reason: 'empty' };
  }

  const index = resolveGroundingIndex(grounding, catalog);
  const activeCatalog = catalog ?? index?.catalog ?? null;
  const grounded = groundAtlasRequest(index, text, { snapshot });
  const domains = analyzeRequestDomains(text, grounded, snapshot);

  // Pure meta/read-only questions about the viewer or model assumptions leave the view unchanged
  // unless paired with an explicit view-editing imperative.
  const hasExplicitShowHideEdit =
    /\b(?:show|hide|isolate|focus|also\s+show|add|remove|set\s+(?:the\s+)?(?:cutaway|opacity)|cutaway\s+(?:to|at)|sliced?\s+(?:to|at)|make\s+(?:the\s+)?(?:cortex|brain)|pause|play|resume|zoom|rotate)\b/i.test(
      text,
    );
  if (META_ONLY_QUESTION_RE.test(text) && !hasExplicitShowHideEdit) {
    return { kind: 'unchanged', reason: 'read-only-question' };
  }

  if (domains.explicitNoOp && domains.activeDomainCount === 0) {
    return { kind: 'unchanged', reason: 'explicit-no-op' };
  }

  if (!domains.forceClarify && (domains.activeDomainCount >= 1 || domains.resetOrAll)) {
    return { kind: 'plan', viewQuery: text, domains };
  }

  // Attempt conversational extraction ONLY when the prompt carries valid grounded
  // concepts/entities AND no unknown anatomical noun or hemisphere conflict.
  const matchedConcepts = Array.isArray(grounded?.matchedConcepts)
    ? grounded.matchedConcepts.filter((c) => c?.id && Array.isArray(c.entities) && c.entities.length > 0)
    : [];
  const specificIds = Array.isArray(grounded?.specificEntityIds)
    ? grounded.specificEntityIds.filter((id) => !activeCatalog || ownGet(activeCatalog.entitiesById, id))
    : [];
  const hasValidTarget = matchedConcepts.length > 0 || specificIds.length > 0;
  const hasHemisphereConflict =
    Boolean(domains.hasMixedHemispheres) ||
    Object.keys(domains.perEntityHemispheres ?? {}).length > 0 ||
    (domains.sideHideTargets?.length ?? 0) > 0 ||
    (/\bleft\b/i.test(text) && /\bright\b/i.test(text));

  if (
    hasValidTarget &&
    !hasHemisphereConflict &&
    LEADING_CONVERSATION_CLAUSE_RE.test(text) &&
    isConversationalResidueOnly(text, grounded, index, activeCatalog)
  ) {
    const parts = [];
    if (specificIds.length > 0) {
      parts.push(specificIds.join(', '));
    } else if (matchedConcepts.length > 0) {
      parts.push(matchedConcepts.map((c) => c.label).join(' and '));
    }
    const side = domains.requestedHemisphere;
    const sideSuffix =
      side === 'L' ? ' left hemisphere' : side === 'R' ? ' right hemisphere' : '';
    const camSuffix =
      domains.requestedCameraPresets?.length === 1
        ? ` from ${domains.requestedCameraPresets[0]} view`
        : '';
    const synthesized = `Show ${parts.join(' and ')}${sideSuffix}${camSuffix}`.trim();
    const synthGrounded = groundAtlasRequest(index, synthesized, { snapshot });
    const synthDomains = analyzeRequestDomains(synthesized, synthGrounded, snapshot);
    if (!synthDomains.forceClarify && synthDomains.activeDomainCount >= 1) {
      return { kind: 'plan', viewQuery: synthesized, domains: synthDomains };
    }
  }

  // Genuine ambiguity, absent structure, or unsupported hemisphere conflict
  const suggestedOptions = buildSuggestedOptions(grounded, index, activeCatalog);
  const optionHint = suggestedOptions.length > 0
    ? ` Try one of these instead: ${suggestedOptions.join(', ')}.`
    : '';
  const reason = hasValidTarget
    ? `I could not apply that exact combination of views or hemispheres safely, so the view stayed unchanged.${optionHint}`
    : `I could not match "${text.slice(0, 80)}" to a structure or control in the Brain Atlas catalog, so the view stayed unchanged.${optionHint}`;

  return {
    kind: 'clarify',
    reason,
    suggestedOptions,
    mentionedEntityIds: hasHemisphereConflict ? [] : specificIds,
  };
}

/**
 * Formats recent conversation turns within a strict character/turn budget
 * calibrated to the active model's context length so mobile `1024`-ctx models
 * never overflow.
 *
 * @param {readonly object[]} turns
 * @param {{ contextLength?: number }} [options]
 * @returns {Array<{ role: 'user' | 'assistant', content: string }>}
 */
export function formatConversationHistory(turns, { contextLength = 2048 } = {}) {
  const list = Array.isArray(turns) ? turns : [];
  if (list.length === 0) return [];

  const maxTurns = contextLength <= 1024 ? 2 : contextLength <= 1536 ? 3 : 4;
  const maxChars = contextLength <= 1024 ? 450 : contextLength <= 1536 ? 800 : 1300;
  const perMsgCap = contextLength <= 1024 ? 180 : contextLength <= 1536 ? 240 : 320;

  const clip = (str, limit) => {
    const clean = typeof str === 'string' ? str.trim().replace(/\s+/g, ' ') : '';
    if (!clean) return '';
    return clean.length > limit ? `${clean.slice(0, Math.max(0, limit - 1))}…` : clean;
  };

  const selected = [];
  let usedChars = 0;
  const slice = list.slice(-maxTurns);

  for (let i = slice.length - 1; i >= 0; i -= 1) {
    const turn = slice[i];
    const userText = clip(turn?.userText ?? '', perMsgCap);
    const assistantText = clip(turn?.assistantText ?? '', perMsgCap);
    if (!userText && !assistantText) continue;
    const cost = userText.length + assistantText.length;
    if (selected.length > 0 && usedChars + cost > maxChars) break;
    const pair = [];
    if (userText) pair.push({ role: 'user', content: userText });
    if (assistantText) pair.push({ role: 'assistant', content: assistantText });
    selected.unshift(...pair);
    usedChars += cost;
  }

  return selected;
}

/**
 * Generates 2–3 concise clickable follow-up chips tailored to the most recent
 * turn outcome, workspace editability, and lesson capabilities.
 *
 * @param {object} [params]
 * @returns {ReadonlyArray<string>}
 */
export function buildFollowUpSuggestions({
  turn = null,
  editable = true,
  isLessonMode = false,
  canReviseLesson = false,
  canOpenAsLesson = false,
  catalog = null,
} = {}) {
  if (!turn) {
    if (isLessonMode) {
      return Object.freeze(
        canReviseLesson
          ? ['Explain this view', 'Add a follow-up scene', 'Add a quick check']
          : ['Explain this view', 'What is real vs schematic?'],
      );
    }
    return Object.freeze(['Show memory regions', 'Show left optic radiation', 'Explain this view']);
  }

  if (turn.viewStatus === 'clarify') {
    const options = Array.isArray(turn.suggestedOptions) ? turn.suggestedOptions : [];
    const chips = uniqueStrings([...options, 'Explain this view']).slice(0, 3);
    return Object.freeze(chips.length > 0 ? chips : DEFAULT_CLARIFY_OPTIONS);
  }

  if (isLessonMode) {
    const chips = canReviseLesson
      ? ['Simplify this scene', 'Add a follow-up scene', 'Add a quick check']
      : ['What is real vs schematic?', 'Explain this view', 'Compare left and right'];
    return Object.freeze(chips);
  }

  const chips = [];
  const activeEntities = uniqueStrings(turn.activeEntities ?? []);
  const firstBilateral = activeEntities.find(
    (id) => ownGet(catalog?.entitiesById, id)?.hemisphereMode === 'bilateral',
  );
  if (firstBilateral && editable) {
    const label = ownGet(catalog?.entitiesById, firstBilateral)?.label ?? firstBilateral;
    chips.push(turn.hemisphere === 'L' ? `Show right ${label}` : `Show left ${label}`);
  } else if (activeEntities.includes('pathway.anterior')) {
    chips.push('Show optic radiation');
  } else if (activeEntities.includes('pathway.optic-radiation')) {
    chips.push('Show V1 and ventral stream');
  } else if (editable) {
    chips.push('Show from the back');
  }

  if (canOpenAsLesson) {
    chips.push('Turn this into a lesson');
  } else if (editable) {
    chips.push('Make cortex transparent');
  }

  chips.push('What is real vs schematic?');
  return Object.freeze(uniqueStrings(chips).slice(0, 3));
}
