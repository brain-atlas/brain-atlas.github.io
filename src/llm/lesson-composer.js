/**
 * Pure, deterministic Schema v2 Markdown/YAML lesson compiler and surgical
 * draft revision helper for the Brain Atlas local assistant.
 *
 * Security & bundle boundaries:
 * - Imports ONLY `../lesson/fidelity.js` and `../shared/utils.js`.
 * - Zero `yaml`, `remark-*`, `parse-lesson.js`, `lesson-runtime.js`, DOM,
 *   storage, Three.js, or inference-engine imports.
 * - Never asks small local models to emit raw YAML. Scene geometry/controls
 *   are serialized deterministically from validated canonical v5 snapshots;
 *   prose is sanitized strictly before insertion; callers MUST still pass
 *   every emitted document through `validateLessonImport()` fail-closed and
 *   verify the post-validation AI draft contract (status: draft, intro boundary
 *   callout, and expected scene count).
 */

import { deriveFidelityIds } from '../lesson/fidelity.js';
import { ownGet, sortedUnique } from '../shared/utils.js';

export const AI_DRAFT_BOUNDARY_TITLE = 'AI-generated · may contain mistakes · unreviewed';

const AI_DRAFT_BOUNDARY_PROMPT =
  'This draft lesson was generated or revised locally in your browser from Atlas viewer state and unreviewed AI text. Verify anatomical claims, functional labels, and model assumptions against Model & sources and primary literature before teaching or sharing.';

const LEADING_FRONTMATTER_RE =
  /^(\uFEFF?---[ \t]*\r?\n)([\s\S]*?)(\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$))/;

const REPLACEABLE_SCENE_KEYS = new Set([
  'camera',
  'show',
  'hemispheres',
  'fibreFilter',
  'cutaway',
  'tissueOpacity',
  'playback',
  'selection',
  'fidelity',
]);

const CREATE_LESSON_RE =
  /\b(?:turn\s+(?:this|these|our\s+(?:session|chat|exploration|views?))\s+into\s+(?:a\s+)?(?:draft\s+)?lesson|(?:create|make|build|compile|generate|export|open)\s+(?:this\s+|these\s+|our\s+exploration\s+)?(?:as\s+)?(?:a\s+)?(?:draft\s+|yaml\s+|markdown\s+)?lesson|save\s+(?:this|these)\s+as\s+(?:a\s+)?(?:draft\s+)?lesson)\b/i;

const REVISE_INSERT_SCENE_RE =
  /\binsert\s+(?:a\s+|another\s+)?(?:new\s+|next\s+|follow[- ]?up\s+)?(?:scene|slide)\b/i;

const REVISE_ADD_SCENE_RE =
  /\b(?:add|append|insert|create)\s+(?:a\s+|another\s+)?(?:follow[- ]?up\s+|new\s+|next\s+)?(?:scene|slide)\b/i;

const REVISE_CALLOUT_RE =
  /\b(?:add|append|insert|include|create)\s+(?:a\s+)?(?:quick\s+check|check|quiz|question|callout|predict(?:ion)?(?:\s+prompt)?|retrieval(?:\s+prompt)?|active\s+recall|transfer(?:\s+prompt)?|boundary(?:\s+note)?)\b/i;

const REVISE_UPDATE_VIEW_RE =
  /\b(?:update|change|edit|modify|set)\s+(?:this|the(?:\s+current)?)\s+(?:scene|slide)(?:'s)?\s+(?:view|camera|structures?|cutaway|opacity|hemispheres?|layers?|turntable)\b|\b(?:show|hide|isolate|focus|set\s+cutaway|cutaway\s+to|sliced?\s+to|make\s+cortex)\b.*\b(?:in|for|on)\s+this\s+(?:scene|slide)\b/i;

const REVISE_PROSE_RE =
  /\b(?:simplify|rewrite|clarify|rephrase|shorten|expand|improve|revise|edit|update)\s+(?:this|the(?:\s+current)?)\s+(?:scene|slide)(?:'s)?(?:\s+(?:text|prose|explanation|copy|summary|wording))?\b|\bmake\s+this(?:\s+(?:scene|slide))?\s+(?:simpler|clearer|shorter|easier\s+to\s+read)\b/i;

const FENCED_DIRECTIVE_RE = /^[ \t]*(?:`{3,}|~{3,})atlas-(?:cue|demo|callout)\b/m;
const SCENE_BLOCK_RE =
  /^[ \t]*(`{3,}|~{3,})atlas-scene[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*\1[ \t]*(?:\r?\n|$)/gm;
const CALLOUT_BLOCK_RE =
  /^[ \t]*(`{3,}|~{3,})atlas-callout[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*\1[ \t]*(?:\r?\n|$)/gm;

function stripControlChars(str, { allowNewlines = false } = {}) {
  const src = String(str ?? '');
  return allowNewlines
    ? src.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    : src.replace(/[\u0000-\u001f\u007f]/g, ' ');
}

function clampCodePoints(str, maxLen) {
  const cps = Array.from(String(str ?? ''));
  if (cps.length <= maxLen) return cps.join('');
  return `${cps.slice(0, Math.max(0, maxLen - 1)).join('').trimEnd()}…`;
}

function yamlScalar(value) {
  const cleaned = stripControlChars(value, { allowNewlines: false }).replace(/\s+/g, ' ').trim();
  return JSON.stringify(cleaned);
}

function toStableSlug(text, fallback = 'ai-draft-lesson') {
  const slug = String(text ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-')
    .slice(0, 48)
    .replace(/-+$/g, '');
  if (!slug || !/^[a-z]/.test(slug)) {
    return fallback;
  }
  return slug;
}

function roundNum(val, decimals = 2) {
  const n = Number(val);
  if (!Number.isFinite(n)) return 0;
  const factor = 10 ** decimals;
  const rounded = Math.round(n * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function clampNum(val, min, max, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function formatVec3(vec, fallback = [210, 75, -195]) {
  const src = Array.isArray(vec) && vec.length === 3 ? vec : fallback;
  return `[${roundNum(src[0], 1)}, ${roundNum(src[1], 1)}, ${roundNum(src[2], 1)}]`;
}

function indentBlock(text, spaces = 2) {
  const pad = ' '.repeat(spaces);
  return String(text ?? '')
    .split(/\r?\n/)
    .map((line) => (line.length > 0 ? `${pad}${line}` : ''))
    .join('\n');
}

function formatFlowStringList(items) {
  return `[${items.map((item) => item).join(', ')}]`;
}

function escapeRegExp(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isAllowedComposerUrl(rawUrl) {
  const token = String(rawUrl ?? '')
    .trim()
    .split(/\s+/)[0]
    ?.replace(/^<|>$/g, '') ?? '';
  if (!token) return false;
  if (token.startsWith('#')) return true;
  try {
    const parsed = new URL(token);
    return parsed.protocol === 'https:'
      && Boolean(parsed.hostname)
      && parsed.username === ''
      && parsed.password === '';
  } catch {
    return false;
  }
}

/**
 * Strips potentially unsafe, malformed, or parser-breaking constructs from
 * model-generated prose before inserting it into Schema v2 Markdown, without
 * altering scientific comparisons (e.g. `< 5%`, `> 30%`) or ordinary prose
 * like `"The data: these show"`.
 *
 * @param {string} text
 * @param {{ maxChars?: number, fallback?: string }} [options]
 * @returns {string}
 */
export function sanitizeLessonProse(
  text,
  {
    maxChars = 1800,
    fallback = 'Draft note generated from the active Atlas viewer state. Verify details in Model & sources.',
  } = {},
) {
  let out = stripControlChars(text, { allowNewlines: true }).replace(/\r\n/g, '\n');
  // Bounded fixed-point sanitization so unwrapping entity refs or unsafe links
  // can never reassemble live fenced blocks, callouts, HTML tags, or dividers.
  let converged = false;
  for (let pass = 0; pass < 16; pass += 1) {
    const prev = out;
    // Decode numeric bracket entities before neutralizing objective/entity tags.
    out = out
      .replace(/&#0*91;|&#x0*5b;/gi, '[')
      .replace(/&#0*93;|&#x0*5d;/gi, ']');
    // Remove BOTH backtick and tilde fenced code blocks (3+ markers) and stray fences.
    out = out.replace(
      /(^|\n)[ \t]*(`{3,}|~{3,})[^\n]*\n[\s\S]*?\n[ \t]*\2[ \t]*(?=\n|$)/g,
      '$1',
    );
    out = out.replace(/(^|\n)[ \t]*(?:`{3,}|~{3,})[^\n]*/g, '$1');
    // Remove XML/HTML declarations, CDATA, processing instructions, comments, and real tags
    // (preserving scientific comparisons such as `< 5%` / `> 30%`).
    out = out
      .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<!\[CDATA\[[\s\S]*?\]\]>/gi, ' ')
      .replace(/<!DOCTYPE[^>]*>/gi, ' ')
      .replace(/<\?[\s\S]*?\?>/g, ' ')
      .replace(/<([a-zA-Z][a-zA-Z0-9+.-]*:[^>\s]+)>/g, (_, u) => (isAllowedComposerUrl(u) ? u : ''))
      .replace(/<([^\s<>@]+@[^\s<>@]+\.[^\s<>@]+)>/g, '$1')
      .replace(/<\/?[a-zA-Z][a-zA-Z0-9-]*(?:\s[^<>]*)?\/?>/g, ' ')
      .replace(/<\/?[a-zA-Z][a-zA-Z0-9-]*(?:\s[^<>]*)?$/gm, ' ')
      .replace(/<[!?]/g, '');
    // Remove undeclared inline/reference Markdown images and footnote definitions/references.
    out = out
      .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
      .replace(/!\[[^\]]*\]\[[^\]]*\]/g, ' ')
      .replace(/!\[[^\]]*\]/g, ' ')
      .replace(/^[ \t>*-]*\[\^[^\]]+\]:.*$/gm, '')
      .replace(/\[\^[^\]]+\]/g, '')
      .replace(/^[ \t>*-]*\[[^\]]+\]:[ \t]*(?:\n[ \t>*-]*)?\S.*$/gm, '');
    // Keep only validator-allowed links (credential-free https:// or #fragment);
    // unwrap every other link (including nested brackets and empty labels).
    out = out.replace(/\[((?:[^\[\]]|\[[^\]]*\])*)\]\(([^)]*)\)/g, (_, label, url) => (
      isAllowedComposerUrl(url) ? `[${label}](${url.trim().split(/\s+/)[0].replace(/^<|>$/g, '')})` : label
    ));
    // Neutralize [LO: ...] objective tags so model prose never triggers lesson.objective.unknown.
    out = out.replace(/\[LO:\s*([^\]]*)\]/gi, 'LO: $1');
    // Strip bare dangerous URI schemes (only MIME-typed data URIs so prose "the data: ..." stays intact).
    out = out.replace(/\b(?:javascript|vbscript):[^\s)]+/gi, '');
    out = out.replace(/\bdata:[a-z0-9.+-]+\/[a-z0-9.+-]+[^\s)]*/gi, '');
    // Strip inline entity ref syntax so unvalidated IDs cannot break strict lesson parsing.
    out = out.replace(/\[\[\s*entity\s*:[^|\]]+\|\s*([^\]]+)\s*\]\]/gi, '$1');
    out = out.replace(/\[\[\s*entity\s*:\s*([^\]]+)\s*\]\]/gi, '$1');
    out = out.replace(/\[\[\s*entity\s*:[^\]]*$/gim, '');
    // Strip raw fidelity IDs from prose so author text does not impersonate curated traceability keys.
    out = out.replace(/\bfidelity\.[a-z0-9-]+\b/gi, 'Model & sources');
    // Strip standalone horizontal rules including spaced variants (`---`, `- - -`, `* * *`, `_ _ _`).
    out = out.replace(/^[ \t]*(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/gm, '');
    // Also strip any backtick/tilde fence triplets left inline after unwrapping.
    out = out.replace(/(?:`{3,}|~{3,})/g, '');
    if (out === prev) {
      converged = true;
      break;
    }
  }
  if (!converged) return fallback;
  // Normalize whitespace.
  out = out
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (!out) return fallback;
  return clampCodePoints(out, maxChars).trim() || fallback;
}

/**
 * Classifies whether a user prompt creates a draft lesson, revises the active
 * lesson in-browser, or runs a normal Atlas/Lesson assistant turn.
 *
 * @param {string} text
 * @param {{ isLessonMode?: boolean }} [options]
 * @returns {'create-lesson' | 'revise-add-scene' | 'revise-update-view' | 'revise-prose' | 'revise-callout' | 'ask'}
 */
export function classifyLessonIntent(text, { isLessonMode = false } = {}) {
  const clean = typeof text === 'string' ? text.trim() : '';
  if (!clean) return 'ask';
  if (CREATE_LESSON_RE.test(clean)) return 'create-lesson';
  if (!isLessonMode) return 'ask';
  if (REVISE_INSERT_SCENE_RE.test(clean)) return 'revise-insert-scene';
  if (REVISE_ADD_SCENE_RE.test(clean)) return 'revise-add-scene';
  if (REVISE_CALLOUT_RE.test(clean)) return 'revise-callout';
  if (REVISE_UPDATE_VIEW_RE.test(clean)) return 'revise-update-view';
  if (REVISE_PROSE_RE.test(clean)) return 'revise-prose';
  return 'ask';
}

function humanizeEntityLabel(id, catalog = null) {
  if (typeof id !== 'string' || !id) return '';
  const meta = catalog?.entitiesById ? ownGet(catalog.entitiesById, id) : null;
  if (meta && typeof meta.label === 'string' && meta.label.trim()) {
    return meta.label.replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
  }
  const stripped = id.replace(/^(?:region|tract|pathway|layer)\./, '');
  return stripped
    .split('-')
    .filter(Boolean)
    .map((part) => (part.length <= 3 ? part.toUpperCase() : part[0].toUpperCase() + part.slice(1)))
    .join(' ');
}

function toTitleCasePhrase(text) {
  const cleaned = stripControlChars(text, { allowNewlines: false })
    .replace(/^(?:please\s+)?(?:show|display|focus\s+on|highlight|isolate|hide|explain|tell\s+me\s+about|what\s+is|compare|walk\s+me\s+through)\s+/i, '')
    .replace(/[?.!,;:]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  const words = cleaned.split(' ').slice(0, 7);
  const small = new Set(['a', 'an', 'and', 'at', 'by', 'for', 'from', 'in', 'of', 'on', 'or', 'the', 'to', 'vs', 'with']);
  return words
    .map((word, idx) => {
      if (/[A-Z0-9]{2,}/.test(word)) return word;
      const lower = word.toLowerCase();
      if (idx > 0 && small.has(lower)) return lower;
      return lower[0].toUpperCase() + lower.slice(1);
    })
    .join(' ');
}

/**
 * Generates a concise descriptive title (2–7 words, <= 72 code points) from
 * focused entities in applied turns or visible non-cortex anatomy — never
 * echoing raw prompt prefixes like "Draft Exploration: Show ...".
 */
export function generateDraftLessonTitle({
  turns = [],
  snapshot = null,
  catalog = null,
  grounding = null,
} = {}) {
  const list = Array.isArray(turns) ? turns : [];
  const entityIds = [];
  const seen = new Set();
  const pushEntity = (id) => {
    if (typeof id !== 'string' || !id || id === 'layer.cortex' || id === 'layer.labels') return;
    if (seen.has(id)) return;
    seen.add(id);
    entityIds.push(id);
  };

  for (let i = list.length - 1; i >= 0; i -= 1) {
    const turn = list[i];
    if (turn?.viewStatus === 'clarify') continue;
    for (const id of Array.isArray(turn?.activeEntities) ? turn.activeEntities : []) {
      pushEntity(id);
    }
    if (entityIds.length >= 3) break;
  }

  let hemiPrefix = '';
  const gHemi = snapshot?.hemispheres?.global;
  if (gHemi && gHemi.L && !gHemi.R) hemiPrefix = 'Left ';
  else if (gHemi && !gHemi.L && gHemi.R) hemiPrefix = 'Right ';

  if (entityIds.length === 0 && Array.isArray(snapshot?.visibility?.entities)) {
    const visible = snapshot.visibility.entities.filter(
      (id) => id !== 'layer.cortex' && id !== 'layer.labels',
    );
    if (visible.length > 0 && visible.length <= 6) {
      for (const id of visible) pushEntity(id);
    }
  }

  if (entityIds.length > 0) {
    const labels = entityIds
      .slice(0, 3)
      .map((id) => humanizeEntityLabel(id, catalog))
      .filter(Boolean);
    if (labels.length === 1) {
      return clampCodePoints(`${hemiPrefix}${labels[0]} Exploration`, 72);
    }
    if (labels.length === 2) {
      return clampCodePoints(`${hemiPrefix}${labels[0]} & ${labels[1]}`, 72);
    }
    if (labels.length >= 3) {
      return clampCodePoints(`${hemiPrefix}${labels[0]} & ${labels[1]} Network`, 72);
    }
  }

  if (grounding?.concepts && list.length > 0) {
    const combinedText = list
      .filter((t) => t?.viewStatus !== 'clarify')
      .map((t) => t?.userText || '')
      .join(' ')
      .toLowerCase();
    for (const concept of Array.isArray(grounding.concepts) ? grounding.concepts : []) {
      const terms = [concept?.label, ...(concept?.aliases ?? [])].filter((s) => typeof s === 'string' && s.length > 2);
      if (terms.some((t) => combinedText.includes(t.toLowerCase()))) {
        const phrase = toTitleCasePhrase(concept.label);
        if (phrase) return clampCodePoints(`${hemiPrefix}${phrase} Network`, 72);
      }
    }
  }

  return `${hemiPrefix}Visual System Exploration`;
}

/**
 * Builds a grounded scene title from active/visible anatomy, hemisphere
 * state, and host view summaries — never echoing raw user prompt text into
 * durable stored lesson metadata.
 */
export function buildGroundedSceneTitle({
  activeEntities = [],
  snapshot = null,
  viewSummary = '',
  catalog = null,
  fallback = 'Atlas exploration view',
} = {}) {
  const entityIds = [];
  const seen = new Set();
  const push = (id) => {
    if (typeof id !== 'string' || !id || id === 'layer.cortex' || id === 'layer.labels') return;
    if (seen.has(id)) return;
    seen.add(id);
    entityIds.push(id);
  };
  for (const id of Array.isArray(activeEntities) ? activeEntities : []) push(id);
  if (entityIds.length === 0 && Array.isArray(snapshot?.visibility?.entities)) {
    const visible = snapshot.visibility.entities.filter(
      (id) => id !== 'layer.cortex' && id !== 'layer.labels',
    );
    if (visible.length > 0 && visible.length <= 6) {
      for (const id of visible) push(id);
    }
  }
  let hemiPrefix = '';
  const gHemi = snapshot?.hemispheres?.global;
  if (gHemi && gHemi.L && !gHemi.R) hemiPrefix = 'Left ';
  else if (gHemi && !gHemi.L && gHemi.R) hemiPrefix = 'Right ';

  if (entityIds.length > 0) {
    const labels = entityIds
      .slice(0, 2)
      .map((id) => humanizeEntityLabel(id, catalog))
      .filter(Boolean);
    if (labels.length === 1) {
      return clampCodePoints(`${hemiPrefix}${labels[0]} View`, 80);
    }
    if (labels.length >= 2) {
      return clampCodePoints(`${hemiPrefix}${labels[0]} & ${labels[1]}`, 80);
    }
  }

  const cleanSummary = sanitizeLessonProse(viewSummary, { maxChars: 80, fallback: '' }).replace(/\n+/g, ' ').trim();
  if (cleanSummary && !/^(?:View unchanged|Draft unchanged|Opened draft)/i.test(cleanSummary)) {
    return clampCodePoints(cleanSummary.replace(/[.]+$/, ''), 80);
  }
  return clampCodePoints(`${hemiPrefix}${fallback}`.trim(), 80);
}

/**
 * Updates frontmatter `title:` and the first `# Heading` before the first
 * `atlas-scene` block, preserving `id:`, `schema: 2`, `status`, scenes, cues,
 * demos, and callouts intact.
 */
export function updateLessonTitleMarkdown(sourceMarkdown, nextTitle) {
  if (typeof sourceMarkdown !== 'string' || !sourceMarkdown.trim()) {
    throw new TypeError('sourceMarkdown must be a non-empty string.');
  }
  const cleanTitle = clampCodePoints(
    stripControlChars(nextTitle, { allowNewlines: false }).replace(/\s+/g, ' ').trim(),
    120,
  );
  if (!cleanTitle) {
    throw new TypeError('Lesson title cannot be empty.');
  }
  const fmMatch = LEADING_FRONTMATTER_RE.exec(sourceMarkdown);
  if (!fmMatch) {
    throw new Error('Lesson Markdown is missing leading YAML frontmatter.');
  }
  let fm = fmMatch[2];
  const encoded = yamlScalar(cleanTitle);
  if (/^title[ \t]*:/m.test(fm)) {
    fm = fm.replace(/^title[ \t]*:.*$/m, () => `title: ${encoded}`);
  } else {
    fm = `title: ${encoded}\n${fm}`;
  }
  const rest = sourceMarkdown.slice(fmMatch[0].length);
  const firstSceneRel = rest.search(/^[ \t]*(?:`{3,}|~{3,})atlas-scene[ \t]*$/m);
  const intro = firstSceneRel === -1 ? rest : rest.slice(0, firstSceneRel);
  const afterIntro = firstSceneRel === -1 ? '' : rest.slice(firstSceneRel);
  const headingTitle = sanitizeLessonProse(cleanTitle, { maxChars: 120, fallback: cleanTitle }).replace(/\n+/g, ' ');
  const updatedIntro = intro.replace(
    /(^|\r?\n)#[ \t]+[^\r\n]+/,
    (_match, nl) => `${nl}# ${headingTitle}`,
  );
  return `${fmMatch[1]}${fm}${fmMatch[3]}${updatedIntro}${afterIntro}`;
}

function buildValidatedFidelityIds(snapshot, catalog, extraFidelityIds = []) {
  const knownSet = Array.isArray(catalog?.fidelityIds) ? new Set(catalog.fidelityIds) : null;
  const derived = deriveFidelityIds({
    snapshot,
    catalog,
    included: Array.isArray(extraFidelityIds) ? extraFidelityIds : [],
    validate: false,
  });
  const filtered = knownSet ? derived.filter((id) => knownSet.has(id)) : derived;
  if (filtered.length > 0) return filtered;
  if (knownSet?.has('fidelity.cortex')) return ['fidelity.cortex'];
  if (Array.isArray(catalog?.fidelityIds) && catalog.fidelityIds.length > 0) {
    return [catalog.fidelityIds[0]];
  }
  return ['fidelity.cortex'];
}

function serializeSnapshotCoreFields(
  snapshot,
  catalog,
  extraFidelityIds = [],
  { extraSelectionSecondary = [], preserveTurntable = false } = {},
) {
  const entitiesById = catalog?.entitiesById ?? null;
  const isValidEntity = (id) =>
    typeof id === 'string' && (!entitiesById || Boolean(ownGet(entitiesById, id)));

  // Preserve explicit empty `show: []`; fall back to cortex only when entities array is absent.
  const hasExplicitEntities = Array.isArray(snapshot?.visibility?.entities);
  const show = hasExplicitEntities
    ? sortedUnique(snapshot.visibility.entities.filter(isValidEntity))
    : (isValidEntity('layer.cortex') ? ['layer.cortex'] : []);
  const showSet = new Set(show);

  const lines = [];
  const camPos = formatVec3(snapshot?.camera?.position, [210, 75, -195]);
  const camTarget = formatVec3(snapshot?.camera?.target, [0, 0, 0]);
  lines.push(
    'camera:',
    `  position: ${camPos}`,
    `  target: ${camTarget}`,
    '  transition: { kind: ease, durationMs: 800 }',
  );

  if (show.length === 0) {
    lines.push('show: []');
  } else {
    lines.push('show:');
    for (const id of show) {
      lines.push(`  - ${id}`);
    }
  }

  // Hemispheres: emit global + ONLY bilateral overrides differing from global.
  const globalL = snapshot?.hemispheres?.global?.L !== false;
  const globalR = snapshot?.hemispheres?.global?.R !== false;
  const entityHemis = [];
  const rawEntHemis = snapshot?.hemispheres?.entities ?? {};
  for (const id of Object.keys(rawEntHemis).sort()) {
    if (!isValidEntity(id)) continue;
    const entMeta = entitiesById ? ownGet(entitiesById, id) : null;
    if (entMeta && entMeta.hemisphereMode !== 'bilateral') continue;
    const val = ownGet(rawEntHemis, id);
    if (!val || typeof val.L !== 'boolean' || typeof val.R !== 'boolean') continue;
    if (val.L !== globalL || val.R !== globalR) {
      entityHemis.push({ id, L: val.L, R: val.R });
    }
  }
  lines.push('hemispheres:');
  lines.push(`  global: { L: ${globalL}, R: ${globalR} }`);
  if (entityHemis.length > 0) {
    lines.push('  entities:');
    for (const item of entityHemis) {
      lines.push(`    ${item.id}: { L: ${item.L}, R: ${item.R} }`);
    }
  }

  // Fibre filter: emit only when active and strictly matching fibreFilterStateSchema.
  const ff = snapshot?.fibreFilter;
  if (ff && typeof ff === 'object') {
    const preset = typeof ff.preset === 'string' && ff.preset ? ff.preset : null;
    const rules = Array.isArray(ff.rules) ? ff.rules : [];
    const mode =
      ff.mode === 'touches-any' || ff.mode === 'connects-within' || ff.mode === 'connects-between'
        ? ff.mode
        : 'all';
    const display = ff.display === 'highlight' ? 'highlight' : 'isolate';
    const contextOpacity = roundNum(clampNum(ff.contextOpacity, 0, 0.5, 0.14), 3);
    const combine = ff.combine === 'and' ? 'and' : 'or';

    if (preset) {
      lines.push(
        'fibreFilter:',
        `  preset: ${preset}`,
        `  mode: ${mode}`,
        `  setA: ${formatFlowStringList(Array.isArray(ff.setA) ? ff.setA : [])}`,
        `  setB: ${formatFlowStringList(Array.isArray(ff.setB) ? ff.setB : [])}`,
        `  display: ${display}`,
        `  contextOpacity: ${contextOpacity}`,
      );
    } else if (rules.length > 0) {
      lines.push(
        'fibreFilter:',
        '  preset: null',
        '  mode: all',
        '  setA: []',
        '  setB: []',
        `  display: ${display}`,
        `  contextOpacity: ${contextOpacity}`,
        `  combine: ${combine}`,
        '  rules:',
      );
      for (const rule of rules.slice(0, 12)) {
        const target = typeof rule?.target === 'string' && rule.target ? rule.target : 'null';
        const rMode =
          rule?.mode === 'touches-any' ||
          rule?.mode === 'connects-within' ||
          rule?.mode === 'connects-between'
            ? rule.mode
            : 'touches-any';
        lines.push(
          `    - target: ${target}`,
          `      mode: ${rMode}`,
          `      setA: ${formatFlowStringList(Array.isArray(rule?.setA) ? rule.setA : [])}`,
          `      setB: ${formatFlowStringList(Array.isArray(rule?.setB) ? rule.setB : [])}`,
        );
      }
    } else if (mode !== 'all') {
      lines.push(
        'fibreFilter:',
        '  preset: null',
        `  mode: ${mode}`,
        `  setA: ${formatFlowStringList(Array.isArray(ff.setA) ? ff.setA : [])}`,
        `  setB: ${formatFlowStringList(Array.isArray(ff.setB) ? ff.setB : [])}`,
        `  display: ${display}`,
        `  contextOpacity: ${contextOpacity}`,
      );
    }
  }

  const cutaway = roundNum(clampNum(snapshot?.cutaway?.position, 0, 100, 0), 1);
  const tissueOpacity = roundNum(clampNum(snapshot?.material?.tissueOpacity, 0, 1, 0.16), 3);
  const playing = snapshot?.playback?.playing !== false;
  const speed = Math.round(clampNum(snapshot?.playback?.speed, 15, 160, 70));
  const settled = Boolean(snapshot?.playback?.settled);
  lines.push(
    `cutaway: ${cutaway}`,
    `tissueOpacity: ${tissueOpacity}`,
    'playback:',
    `  playing: ${playing}`,
    `  speed: ${speed}`,
    `  settled: ${settled}`,
  );

  // Turntable: emit when non-zero (unless caller preserved existing scene turntable verbatim).
  const ttSpeed = Number(snapshot?.turntable?.speedDegPerSec);
  if (!preserveTurntable && Number.isFinite(ttSpeed) && ttSpeed !== 0) {
    const clampedTt = roundNum(clampNum(ttSpeed, -20, 20, 0), 2);
    if (clampedTt !== 0) {
      lines.push('turntable:', `  speedDegPerSec: ${clampedTt}`);
    }
  }

  // Selection: emit only valid entity refs (never inspectables), preserving disjoint `secondary` refs.
  const rawSel = snapshot?.selection;
  const selected = rawSel && isValidEntity(rawSel.selected) && showSet.has(rawSel.selected)
    ? rawSel.selected
    : null;
  const emphasized = sortedUnique(
    (Array.isArray(rawSel?.emphasized) ? rawSel.emphasized : []).filter((ref) => {
      const base = typeof ref === 'string' ? ref.split(':')[0] : '';
      return isValidEntity(base) && showSet.has(base);
    }),
  );
  const primarySet = new Set();
  if (selected) {
    primarySet.add(selected);
    primarySet.add(`${selected}:L`);
    primarySet.add(`${selected}:R`);
  }
  for (const ref of emphasized) {
    if (ref.endsWith(':L') || ref.endsWith(':R')) {
      primarySet.add(ref);
    } else {
      primarySet.add(ref);
      primarySet.add(`${ref}:L`);
      primarySet.add(`${ref}:R`);
    }
  }
  const secondary = sortedUnique(
    (Array.isArray(extraSelectionSecondary) ? extraSelectionSecondary : []).filter((ref) => {
      if (typeof ref !== 'string') return false;
      const base = ref.split(':')[0];
      if (!isValidEntity(base) || !showSet.has(base)) return false;
      if (primarySet.has(ref)) return false;
      if (!ref.includes(':') && (primarySet.has(`${base}:L`) || primarySet.has(`${base}:R`))) return false;
      if (ref.includes(':')) {
        const entMeta = entitiesById ? ownGet(entitiesById, base) : null;
        if (entMeta && entMeta.hemisphereMode !== 'bilateral') return false;
      }
      return true;
    }),
  );
  const subparts = sortedUnique(
    (Array.isArray(rawSel?.subparts) ? rawSel.subparts : []).filter(
      (s) => typeof s === 'string' && s.startsWith('anterior.'),
    ),
  );
  if (selected || emphasized.length > 0 || secondary.length > 0 || subparts.length > 0) {
    const strength = roundNum(clampNum(rawSel?.strength, 0, 1, 0.65), 2);
    lines.push('selection:');
    lines.push(`  selected: ${selected ?? 'null'}`);
    if (emphasized.length > 0) {
      lines.push(`  emphasized: ${formatFlowStringList(emphasized)}`);
    }
    if (secondary.length > 0) {
      lines.push(`  secondary: ${formatFlowStringList(secondary)}`);
    }
    if (subparts.length > 0) {
      lines.push(`  subparts: ${formatFlowStringList(subparts)}`);
    }
    lines.push(`  strength: ${strength}`);
  }

  const fidelityIds = buildValidatedFidelityIds(snapshot, catalog, extraFidelityIds);
  lines.push('fidelity:');
  for (const id of fidelityIds) {
    lines.push(`  - ${id}`);
  }

  return lines;
}

/**
 * Serializes a canonical v5 snapshot into a complete, deterministic Schema v2
 * `atlas-scene` YAML block string.
 */
export function serializeSnapshotToSceneYaml({
  id,
  title = '',
  caption = '',
  snapshot,
  catalog = null,
  extraFidelityIds = [],
  extraSelectionSecondary = [],
  preserveLines = [],
  preserveTurntable = false,
} = {}) {
  const safeId = toStableSlug(id, 'scene-1');
  const lines = [];
  if (Array.isArray(preserveLines) && preserveLines.length > 0) {
    lines.push(...preserveLines);
  } else {
    lines.push(`id: ${safeId}`);
    if (title) {
      lines.push(`title: ${yamlScalar(clampCodePoints(title, 120))}`);
    }
    if (caption) {
      lines.push(`caption: ${yamlScalar(clampCodePoints(caption, 280))}`);
    }
    lines.push('visual: atlas');
    lines.push('legend: auto');
    lines.push('controls:', '  mode: look');
    lines.push('layout: dominant');
  }
  lines.push(
    ...serializeSnapshotCoreFields(snapshot, catalog, extraFidelityIds, {
      extraSelectionSecondary,
      preserveTurntable,
    }),
  );
  return lines.join('\n');
}

function buildBoundaryCalloutBlock() {
  return [
    '```atlas-callout',
    'kind: boundary',
    `title: ${yamlScalar(AI_DRAFT_BOUNDARY_TITLE)}`,
    'prompt: |',
    indentBlock(AI_DRAFT_BOUNDARY_PROMPT, 2),
    '```',
  ].join('\n');
}

function snapshotsRoughlyEqual(a, b) {
  if (!a || !b) return false;
  const entA = sortedUnique(a.visibility?.entities ?? []).join(',');
  const entB = sortedUnique(b.visibility?.entities ?? []).join(',');
  const cutA = roundNum(a.cutaway?.position, 0);
  const cutB = roundNum(b.cutaway?.position, 0);
  const opA = roundNum(a.material?.tissueOpacity, 2);
  const opB = roundNum(b.material?.tissueOpacity, 2);
  const camPosA = formatVec3(a.camera?.position);
  const camPosB = formatVec3(b.camera?.position);
  const camTgtA = formatVec3(a.camera?.target);
  const camTgtB = formatVec3(b.camera?.target);
  const hA = JSON.stringify(a.hemispheres ?? {});
  const hB = JSON.stringify(b.hemispheres ?? {});
  const fA = JSON.stringify(a.fibreFilter ?? {});
  const fB = JSON.stringify(b.fibreFilter ?? {});
  const pbA = JSON.stringify({
    playing: a.playback?.playing !== false,
    speed: Math.round(clampNum(a.playback?.speed, 15, 160, 70)),
    settled: Boolean(a.playback?.settled),
  });
  const pbB = JSON.stringify({
    playing: b.playback?.playing !== false,
    speed: Math.round(clampNum(b.playback?.speed, 15, 160, 70)),
    settled: Boolean(b.playback?.settled),
  });
  const selA = JSON.stringify({
    selected: a.selection?.selected ?? null,
    emphasized: sortedUnique(a.selection?.emphasized ?? []),
    subparts: sortedUnique(a.selection?.subparts ?? []),
    strength: roundNum(clampNum(a.selection?.strength, 0, 1, 0), 2),
  });
  const selB = JSON.stringify({
    selected: b.selection?.selected ?? null,
    emphasized: sortedUnique(b.selection?.emphasized ?? []),
    subparts: sortedUnique(b.selection?.subparts ?? []),
    strength: roundNum(clampNum(b.selection?.strength, 0, 1, 0), 2),
  });
  const ttA = roundNum(clampNum(a.turntable?.speedDegPerSec, -20, 20, 0), 2);
  const ttB = roundNum(clampNum(b.turntable?.speedDegPerSec, -20, 20, 0), 2);
  return (
    entA === entB
    && cutA === cutB
    && opA === opB
    && camPosA === camPosB
    && camTgtA === camTgtB
    && hA === hB
    && fA === fB
    && pbA === pbB
    && selA === selB
    && ttA === ttB
  );
}

/**
 * Compiles an exploration session (conversation turns + current canonical v5
 * snapshot) into a complete Schema v2 `status: draft` Markdown lesson.
 */
export function composeLessonFromTurns({
  turns = [],
  snapshot,
  catalog = null,
  title = '',
} = {}) {
  const list = Array.isArray(turns) ? turns : [];
  const appliedScenes = [];
  for (const turn of list) {
    if (!turn?.snapshot || turn.viewStatus === 'clarify') continue;
    const prev = appliedScenes.at(-1);
    if (prev && snapshotsRoughlyEqual(prev.snapshot, turn.snapshot)) {
      if (turn.assistantText) {
        prev.proseParts.push(sanitizeLessonProse(turn.assistantText, { maxChars: 900 }));
      }
      continue;
    }
    const groundedTitle = buildGroundedSceneTitle({
      activeEntities: turn.activeEntities,
      snapshot: turn.snapshot,
      viewSummary: turn.viewSummary,
      catalog,
      fallback: `Exploration view ${appliedScenes.length + 1}`,
    });
    appliedScenes.push({
      title: groundedTitle,
      caption: clampCodePoints(
        sanitizeLessonProse(turn.viewSummary || 'Captured Atlas view.', {
          maxChars: 240,
          fallback: 'Captured Atlas exploration view.',
        }).replace(/\n+/g, ' '),
        240,
      ),
      snapshot: turn.snapshot,
      proseParts: [
        sanitizeLessonProse(turn.assistantText || 'Explored view captured from the Atlas.', {
          maxChars: 1200,
        }),
      ],
    });
  }

  // Always include the live `snapshot` when no turns exist OR when it differs from the last applied turn
  // (e.g., manual camera/cutaway/filter edits made after the last AI turn).
  if (snapshot && (appliedScenes.length === 0 || !snapshotsRoughlyEqual(appliedScenes.at(-1).snapshot, snapshot))) {
    const lastTurn = list.at(-1);
    appliedScenes.push({
      title: 'Current Atlas View',
      caption: 'Snapshot captured from the interactive 3D Atlas.',
      snapshot,
      proseParts: [
        sanitizeLessonProse(
          appliedScenes.length === 0
            ? (lastTurn?.assistantText
              || 'This draft captures the current 3D Brain Atlas view for interactive review.')
            : 'Current 3D Atlas view reflecting manual adjustments made after the previous assistant turn.',
          { maxChars: 1200 },
        ),
      ],
    });
  }

  const lessonTitle = clampCodePoints(
    String(title || '').trim()
      || generateDraftLessonTitle({ turns, snapshot, catalog }),
    120,
  );
  const lessonId = 'ai-draft-exploration';
  const summary = clampCodePoints(
    `Draft compiled from ${appliedScenes.length} interactive Atlas view${appliedScenes.length === 1 ? '' : 's'}. Generated locally and unreviewed.`,
    240,
  );

  const chunks = [
    '---',
    `id: ${lessonId}`,
    `title: ${yamlScalar(lessonTitle)}`,
    'schema: 2',
    'status: draft',
    `summary: ${yamlScalar(summary)}`,
    '---',
    '',
    `# ${sanitizeLessonProse(lessonTitle, { maxChars: 120, fallback: 'Draft Atlas Exploration' }).replace(/\n+/g, ' ')}`,
    '',
    summary,
    '',
    buildBoundaryCalloutBlock(),
  ];

  appliedScenes.forEach((scene, idx) => {
    const sceneId = `scene-${idx + 1}`;
    const yaml = serializeSnapshotToSceneYaml({
      id: sceneId,
      title: scene.title,
      caption: scene.caption,
      snapshot: scene.snapshot,
      catalog,
    });
    const heading = sanitizeLessonProse(scene.title, {
      maxChars: 100,
      fallback: `Scene ${idx + 1}`,
    }).replace(/\n+/g, ' ');
    chunks.push(
      '',
      '---',
      '',
      '```atlas-scene',
      yaml,
      '```',
      '',
      `## ${heading}`,
      '',
      scene.proseParts.join('\n\n'),
    );
  });

  chunks.push('');
  return {
    markdown: chunks.join('\n'),
    title: lessonTitle,
    sceneCount: appliedScenes.length,
    expectedSceneCount: appliedScenes.length,
    filename: `${lessonId}.md`,
  };
}

/**
 * Compiles 1..N planned slide objects directly into a Schema v2 `status: draft`
 * Markdown lesson with the mandatory AI-generated boundary callout.
 */
export function composeDraftLessonFromSlides({
  slides = [],
  title = '',
  catalog = null,
  summary = '',
} = {}) {
  const list = Array.isArray(slides) ? slides.filter((s) => s && s.snapshot) : [];
  if (list.length === 0) {
    throw new TypeError('composeDraftLessonFromSlides requires at least one slide with a snapshot.');
  }

  const lessonTitle = clampCodePoints(
    sanitizeLessonProse(title || 'Visual System Exploration', {
      maxChars: 120,
      fallback: 'Visual System Exploration',
    }).replace(/\n+/g, ' '),
    120,
  );
  const lessonId = 'ai-draft-exploration';
  const lessonSummary = clampCodePoints(
    sanitizeLessonProse(
      summary || `Draft compiled from ${list.length} planned Atlas slide${list.length === 1 ? '' : 's'}. Generated locally and unreviewed.`,
      { maxChars: 240, fallback: 'Draft generated locally and unreviewed.' },
    ).replace(/\n+/g, ' '),
    240,
  );

  const chunks = [
    '---',
    `id: ${lessonId}`,
    `title: ${yamlScalar(lessonTitle)}`,
    'schema: 2',
    'status: draft',
    `summary: ${yamlScalar(lessonSummary)}`,
    '---',
    '',
    `# ${sanitizeLessonProse(lessonTitle, { maxChars: 120, fallback: 'Draft Atlas Exploration' }).replace(/\n+/g, ' ')}`,
    '',
    lessonSummary,
    '',
    buildBoundaryCalloutBlock(),
  ];

  const sceneIds = [];
  const usedIds = new Set();
  list.forEach((slide, idx) => {
    let sceneId = typeof slide.id === 'string' && /^[a-z][a-z0-9-]{0,48}$/.test(slide.id)
      ? slide.id
      : `scene-${idx + 1}`;
    const baseSceneId = sceneId;
    let suffix = 2;
    while (usedIds.has(sceneId)) {
      sceneId = `${baseSceneId}-${suffix}`;
      suffix += 1;
    }
    usedIds.add(sceneId);
    sceneIds.push(sceneId);

    const sceneTitle = clampCodePoints(
      sanitizeLessonProse(slide.title || `Slide ${idx + 1}`, {
        maxChars: 100,
        fallback: `Slide ${idx + 1}`,
      }).replace(/\n+/g, ' '),
      100,
    );
    const caption = clampCodePoints(
      sanitizeLessonProse(slide.caption || sceneTitle, {
        maxChars: 240,
        fallback: sceneTitle,
      }).replace(/\n+/g, ' '),
      240,
    );
    const prose = sanitizeLessonProse(
      slide.prose || 'Draft slide generated from the active Atlas viewer state. Verify details in Model & sources.',
      { maxChars: 1800 },
    );
    const yaml = serializeSnapshotToSceneYaml({
      id: sceneId,
      title: sceneTitle,
      caption,
      snapshot: slide.snapshot,
      catalog,
    });
    chunks.push(
      '',
      '---',
      '',
      '```atlas-scene',
      yaml,
      '```',
      '',
      `## ${sceneTitle}`,
      '',
      prose,
    );
  });

  chunks.push('');
  return {
    markdown: chunks.join('\n'),
    title: lessonTitle,
    sceneCount: list.length,
    expectedSceneCount: list.length,
    sceneIds,
    filename: `${toStableSlug(lessonTitle, lessonId)}.md`,
  };
}

function getEntrySceneId(source) {
  const match = LEADING_FRONTMATTER_RE.exec(source);
  if (!match) return null;
  const entryMatch = /^entryScene[ \t]*:[ \t]*["']?([a-z][a-z0-9]*(?:[.-][a-z0-9]+)*)["']?[ \t]*$/m.exec(
    match[2],
  );
  return entryMatch ? entryMatch[1] : null;
}

function ensureDraftFrontmatter(source) {
  const match = LEADING_FRONTMATTER_RE.exec(source);
  if (!match) return source;
  let fm = match[2];
  if (/^status[ \t]*:/m.test(fm)) {
    fm = fm.replace(/^status[ \t]*:.*$/m, 'status: draft');
  } else {
    fm = `${fm}\nstatus: draft`;
  }
  return `${match[1]}${fm}${match[3]}${source.slice(match[0].length)}`;
}

function hasRealBoundaryCalloutInIntro(source) {
  const fmMatch = LEADING_FRONTMATTER_RE.exec(source);
  const body = fmMatch ? source.slice(fmMatch[0].length) : source;
  const firstSceneIdx = body.search(/^[ \t]*(?:`{3,}|~{3,})atlas-scene[ \t]*$/m);
  const intro = firstSceneIdx === -1 ? body : body.slice(0, firstSceneIdx);
  const titlePattern = new RegExp(
    `^title[ \\t]*:[ \\t]*["']?${escapeRegExp(AI_DRAFT_BOUNDARY_TITLE)}["']?[ \\t]*$`,
    'm',
  );
  CALLOUT_BLOCK_RE.lastIndex = 0;
  let m;
  while ((m = CALLOUT_BLOCK_RE.exec(intro)) !== null) {
    const yamlBody = m[2];
    if (/^kind[ \t]*:[ \t]*["']?boundary["']?[ \t]*$/m.test(yamlBody) && titlePattern.test(yamlBody)) {
      return true;
    }
  }
  return false;
}

function ensureBoundaryCallout(source) {
  if (hasRealBoundaryCalloutInIntro(source)) return source;
  const block = `\n\n${buildBoundaryCalloutBlock()}\n`;
  const fmMatch = LEADING_FRONTMATTER_RE.exec(source);
  const bodyStart = fmMatch ? fmMatch[0].length : 0;
  const body = source.slice(bodyStart);
  const firstSceneRel = body.search(/^[ \t]*(?:`{3,}|~{3,})atlas-scene[ \t]*$/m);
  if (firstSceneRel === -1) {
    return `${source.trimEnd()}${block}`;
  }
  const splitAt = bodyStart + firstSceneRel;
  const before = source.slice(0, splitAt).trimEnd();
  const after = source.slice(splitAt);
  return `${before}${block}\n${after}`;
}

function findSceneBlocks(source) {
  const blocks = [];
  SCENE_BLOCK_RE.lastIndex = 0;
  let m;
  while ((m = SCENE_BLOCK_RE.exec(source)) !== null) {
    const yamlBody = m[2];
    const idMatch = /^id[ \t]*:[ \t]*["']?([a-z][a-z0-9]*(?:[.-][a-z0-9]+)*)["']?[ \t]*$/m.exec(yamlBody);
    const id = idMatch ? idMatch[1] : null;
    blocks.push({
      id,
      yamlBody,
      start: m.index,
      end: m.index + m[0].length,
      fullMatch: m[0],
    });
  }
  return blocks;
}

function parseTopLevelYamlSections(yamlBody) {
  const lines = yamlBody.split(/\r?\n/);
  const sections = [];
  let current = null;
  for (const line of lines) {
    const topMatch = /^([a-zA-Z][a-zA-Z0-9]*)[ \t]*:/.exec(line);
    if (topMatch) {
      current = { key: topMatch[1], lines: [line] };
      sections.push(current);
    } else if (current) {
      current.lines.push(line);
    } else if (line.trim()) {
      current = { key: '', lines: [line] };
      sections.push(current);
    }
  }
  return sections;
}

function extractYamlStringArray(section, keyName) {
  if (!section) return [];
  const joined = section.lines.join('\n');
  const ids = [];
  const flowRe = new RegExp(`(?:^|[\\n,{])[ \\t]*${escapeRegExp(keyName)}[ \\t]*:[ \\t]*\\[([^\\]]*)\\]`);
  const flowMatch = flowRe.exec(joined);
  if (flowMatch) {
    for (const part of flowMatch[1].split(',')) {
      const cleaned = part.trim().replace(/^["']|["']$/g, '');
      if (cleaned) ids.push(cleaned);
    }
  }
  const blockRe = new RegExp(
    `(?:^|\\n)([ \\t]*)${escapeRegExp(keyName)}[ \\t]*:[ \\t]*\\r?\\n([\\s\\S]*?)(?=\\n\\1[a-zA-Z]|$)`,
  );
  const blockMatch = blockRe.exec(joined);
  if (blockMatch) {
    for (const line of blockMatch[2].split(/\r?\n/)) {
      const itemMatch = /^[ \t]+-[ \t]+["']?([a-z][a-z0-9]*(?:[.-][a-z0-9]+)*(?::[LR])?)["']?[ \t]*$/.exec(
        line,
      );
      if (itemMatch) ids.push(itemMatch[1]);
    }
  }
  return sortedUnique(ids);
}

function findSceneProseBounds(source, blocks, targetIdx) {
  const block = blocks[targetIdx];
  const afterFence = block.end;
  const nextFenceStart = targetIdx + 1 < blocks.length ? blocks[targetIdx + 1].start : source.length;
  const segment = source.slice(afterFence, nextFenceStart);
  const trailingDividerMatch = /\r?\n(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})[ \t]*\r?\n[ \t]*$/.exec(
    segment,
  );
  const proseEnd = trailingDividerMatch
    ? afterFence + trailingDividerMatch.index
    : nextFenceStart;
  return { proseStart: afterFence, proseEnd };
}

function findIntroInsertPoint(source, blocks) {
  if (blocks.length > 0) {
    const firstSceneStart = blocks[0].start;
    const beforeScene = source.slice(0, firstSceneStart);
    const trailingDividerMatch = /\r?\n(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})[ \t]*\r?\n[ \t]*$/.exec(
      beforeScene,
    );
    return trailingDividerMatch ? trailingDividerMatch.index : firstSceneStart;
  }
  return source.length;
}

function pickTargetBlockIndex(blocks, { sceneId = null, sceneIndex = -1 } = {}, entrySceneId = null) {
  if (sceneId) {
    const byId = blocks.findIndex((b) => b.id === sceneId);
    if (byId >= 0) return byId;
  }
  const nonEntry = blocks
    .map((b, i) => ({ b, i }))
    .filter(({ b }) => !entrySceneId || b.id !== entrySceneId);
  if (Number.isInteger(sceneIndex) && sceneIndex >= 0 && sceneIndex < nonEntry.length) {
    return nonEntry[sceneIndex].i;
  }
  return nonEntry.length > 0 ? nonEntry[0].i : (blocks.length > 0 ? 0 : -1);
}

function makeUniqueSceneId(blocks, desiredBase = 'ai-scene') {
  const used = new Set(blocks.map((b) => b.id).filter(Boolean));
  let n = blocks.length + 1;
  let candidate = `${desiredBase}-${n}`;
  while (used.has(candidate)) {
    n += 1;
    candidate = `${desiredBase}-${n}`;
  }
  return candidate;
}

function countInstructionalScenes(blocks, entrySceneId) {
  return blocks.filter((b) => !entrySceneId || b.id !== entrySceneId).length;
}

/**
 * Surgically revises a Schema v2 Markdown lesson into an unsaved `[DRAFT]` copy
 * without mutating unrelated scenes, cues, demos, callouts, secondary selection
 * tiers, overlays, or curated frontmatter metadata.
 */
export function reviseLessonMarkdown(sourceMarkdown, operation, { catalog = null } = {}) {
  if (typeof sourceMarkdown !== 'string' || !sourceMarkdown.trim()) {
    throw new TypeError('sourceMarkdown must be a non-empty string.');
  }
  if (!operation || typeof operation !== 'object') {
    throw new TypeError('operation must be an object.');
  }

  let working = ensureDraftFrontmatter(sourceMarkdown);
  working = ensureBoundaryCallout(working);
  const entrySceneId = getEntrySceneId(working);
  const blocks = findSceneBlocks(working);
  const baseExpectedCount = countInstructionalScenes(blocks, entrySceneId);

  if (operation.kind === 'insert-scenes-after') {
    const rawScenes = Array.isArray(operation.scenes)
      ? operation.scenes.filter((s) => s && s.snapshot).slice(0, 5)
      : [];
    if (rawScenes.length === 0) {
      throw new TypeError('insert-scenes-after requires at least one scene with a snapshot.');
    }
    const usedIds = new Set(blocks.map((b) => b.id).filter(Boolean));
    const insertedSceneIds = [];
    const sectionParts = [];
    let seq = blocks.length + 1;

    for (const s of rawScenes) {
      let newId = `ai-slide-${seq}`;
      while (usedIds.has(newId)) {
        seq += 1;
        newId = `ai-slide-${seq}`;
      }
      usedIds.add(newId);
      insertedSceneIds.push(newId);
      const sceneTitle = clampCodePoints(
        sanitizeLessonProse(s.title || 'Inserted exploration slide', {
          maxChars: 100,
          fallback: 'Inserted exploration slide',
        }).replace(/\n+/g, ' '),
        100,
      );
      const caption = clampCodePoints(
        sanitizeLessonProse(s.caption || sceneTitle, {
          maxChars: 240,
          fallback: sceneTitle,
        }).replace(/\n+/g, ' '),
        240,
      );
      const prose = sanitizeLessonProse(
        s.prose || 'Drafting this slide locally… The local AI assistant is preparing this view and explanation.',
        { maxChars: 1800 },
      );
      const yaml = serializeSnapshotToSceneYaml({
        id: newId,
        title: sceneTitle,
        caption,
        snapshot: s.snapshot,
        catalog,
      });
      sectionParts.push(
        [
          '',
          '',
          '---',
          '',
          '```atlas-scene',
          yaml,
          '```',
          '',
          `## ${sceneTitle}`,
          '',
          prose,
          '',
        ].join('\n'),
      );
    }

    const insertion = sectionParts.join('');
    const atOverview =
      operation.activeSceneIndex === -1
      || (Boolean(entrySceneId) && operation.sceneId === entrySceneId);
    const nonEntryBlocks = blocks
      .map((b, i) => ({ b, i }))
      .filter(({ b }) => !entrySceneId || b.id !== entrySceneId);

    if (atOverview || nonEntryBlocks.length === 0) {
      const insertAt = nonEntryBlocks.length > 0
        ? nonEntryBlocks[0].b.start
        : working.length;
      const before = working.slice(0, insertAt).trimEnd();
      const after = working.slice(insertAt);
      const afterBlock = after.trim().length > 0 ? `\n---\n\n${after.replace(/^\s+/, '')}` : '';
      return {
        markdown: `${before}${insertion}${afterBlock}`,
        targetSceneId: insertedSceneIds[0],
        targetSceneIndex: 0,
        insertedSceneIds,
        expectedSceneCount: baseExpectedCount + insertedSceneIds.length,
        isEntryScene: false,
      };
    }

    const targetIdx = pickTargetBlockIndex(blocks, operation, entrySceneId);
    const { proseEnd } = findSceneProseBounds(working, blocks, targetIdx);
    const targetNonEntryIdx = blocks
      .slice(0, targetIdx)
      .filter((b) => !entrySceneId || b.id !== entrySceneId).length;
    const before = working.slice(0, proseEnd).trimEnd();
    const after = working.slice(proseEnd);
    return {
      markdown: `${before}${insertion}${after.startsWith('\n') ? '' : '\n'}${after}`,
      targetSceneId: insertedSceneIds[0],
      targetSceneIndex: targetNonEntryIdx + 1,
      insertedSceneIds,
      expectedSceneCount: baseExpectedCount + insertedSceneIds.length,
      isEntryScene: false,
    };
  }

  if (operation.kind === 'replace-scene-by-id') {
    const targetIdx = blocks.findIndex((b) => b.id === operation.sceneId);
    if (targetIdx < 0) {
      throw new Error(`Scene "${String(operation.sceneId)}" not found in lesson.`);
    }
    const targetBlock = blocks[targetIdx];
    const isEntryScene = Boolean(entrySceneId && targetBlock.id === entrySceneId);
    const nonEntryIndex = isEntryScene
      ? -1
      : blocks.slice(0, targetIdx).filter((b) => !entrySceneId || b.id !== entrySceneId).length;

    const sceneTitle = clampCodePoints(
      sanitizeLessonProse(operation.title || `Scene ${nonEntryIndex + 1}`, {
        maxChars: 100,
        fallback: `Scene ${nonEntryIndex + 1}`,
      }).replace(/\n+/g, ' '),
      100,
    );
    const caption = clampCodePoints(
      sanitizeLessonProse(operation.caption || sceneTitle, {
        maxChars: 240,
        fallback: sceneTitle,
      }).replace(/\n+/g, ' '),
      240,
    );
    const prose = sanitizeLessonProse(
      operation.prose || 'Draft note generated from the active Atlas viewer state. Verify details in Model & sources.',
      { maxChars: 1800 },
    );

    const sections = parseTopLevelYamlSections(targetBlock.yamlBody);
    const fidelitySec = sections.find((s) => s.key === 'fidelity');
    const selectionSec = sections.find((s) => s.key === 'selection');
    const existingFidelity = extractYamlStringArray(fidelitySec, 'fidelity');
    const existingSecondary = extractYamlStringArray(selectionSec, 'secondary');
    const nextYaml = serializeSnapshotToSceneYaml({
      id: targetBlock.id,
      title: sceneTitle,
      caption,
      snapshot: operation.snapshot,
      catalog,
      extraFidelityIds: existingFidelity,
      extraSelectionSecondary: existingSecondary,
    });
    const nextFence = `\`\`\`atlas-scene\n${nextYaml}\n\`\`\`\n`;

    if (isEntryScene) {
      return {
        markdown: `${working.slice(0, targetBlock.start)}${nextFence}${working.slice(targetBlock.end)}`,
        targetSceneId: targetBlock.id,
        targetSceneIndex: -1,
        expectedSceneCount: baseExpectedCount,
        isEntryScene: true,
      };
    }

    const { proseEnd } = findSceneProseBounds(working, blocks, targetIdx);
    const slice = working.slice(targetBlock.end, proseEnd);
    const after = working.slice(proseEnd);
    if (FENCED_DIRECTIVE_RE.test(slice)) {
      return {
        markdown: `${working.slice(0, targetBlock.start)}${nextFence}${slice.trimEnd()}\n\n### ${sceneTitle}\n\n${prose}\n\n${after.replace(/^\r?\n/, '')}`,
        targetSceneId: targetBlock.id,
        targetSceneIndex: nonEntryIndex,
        expectedSceneCount: baseExpectedCount,
        isEntryScene: false,
      };
    }

    return {
      markdown: `${working.slice(0, targetBlock.start)}${nextFence}\n## ${sceneTitle}\n\n${prose}\n\n${after.replace(/^\r?\n/, '')}`,
      targetSceneId: targetBlock.id,
      targetSceneIndex: nonEntryIndex,
      expectedSceneCount: baseExpectedCount,
      isEntryScene: false,
    };
  }

  if (operation.kind === 'remove-scenes-by-id') {
    const removeSet = new Set(Array.isArray(operation.sceneIds) ? operation.sceneIds.filter(Boolean) : []);
    if (removeSet.size === 0) {
      return { markdown: working, expectedSceneCount: baseExpectedCount };
    }
    const ranges = [];
    for (let i = 0; i < blocks.length; i += 1) {
      const block = blocks[i];
      if (!removeSet.has(block.id)) continue;
      if (entrySceneId && block.id === entrySceneId) continue;
      let start = block.start;
      const before = working.slice(0, start);
      const prevDivider = /\r?\n(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})[ \t]*\r?\n[ \t]*$/.exec(before);
      if (prevDivider) {
        start = prevDivider.index;
      }
      const { proseEnd } = findSceneProseBounds(working, blocks, i);
      ranges.push({ start, end: proseEnd });
    }
    ranges.sort((a, b) => b.start - a.start);
    let nextWorking = working;
    for (const r of ranges) {
      nextWorking = `${nextWorking.slice(0, r.start).trimEnd()}\n\n${nextWorking.slice(r.end).replace(/^\s+/, '')}`;
    }
    // Collapse redundant consecutive or trailing standalone dividers in the body only
    // (never touching the YAML frontmatter closing `---`).
    const fmMatch = LEADING_FRONTMATTER_RE.exec(nextWorking);
    const fmPrefix = fmMatch ? fmMatch[0] : '';
    let bodyPart = fmMatch ? nextWorking.slice(fmMatch[0].length) : nextWorking;
    let prevBody = null;
    while (bodyPart !== prevBody) {
      prevBody = bodyPart;
      bodyPart = bodyPart.replace(
        /(^|\n)([ \t]*(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})[ \t]*\n)(?:[ \t]*\n)*[ \t]*(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})[ \t]*(?=\n|$)/g,
        '$1$2',
      );
    }
    bodyPart = bodyPart.replace(/\n+[ \t]*(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})[ \t]*$/g, '');
    nextWorking = `${fmPrefix}${bodyPart.trimEnd()}\n`;
    const remainingBlocks = findSceneBlocks(nextWorking);
    return {
      markdown: nextWorking,
      expectedSceneCount: countInstructionalScenes(remainingBlocks, entrySceneId),
    };
  }

  if (operation.kind === 'insert-scene-after') {
    const newId = makeUniqueSceneId(blocks, 'ai-slide');
    const sceneTitle = clampCodePoints(
      sanitizeLessonProse(operation.title || 'Inserted exploration slide', {
        maxChars: 100,
        fallback: 'Inserted exploration slide',
      }).replace(/\n+/g, ' '),
      100,
    );
    const caption = clampCodePoints(
      sanitizeLessonProse(operation.caption || sceneTitle, {
        maxChars: 240,
        fallback: sceneTitle,
      }).replace(/\n+/g, ' '),
      240,
    );
    const prose = sanitizeLessonProse(operation.prose || 'Inserted from your follow-up request.');
    const yaml = serializeSnapshotToSceneYaml({
      id: newId,
      title: sceneTitle,
      caption,
      snapshot: operation.snapshot,
      catalog,
    });
    const insertion = [
      '',
      '',
      '---',
      '',
      '```atlas-scene',
      yaml,
      '```',
      '',
      `## ${sceneTitle}`,
      '',
      prose,
      '',
    ].join('\n');

    const atOverview =
      operation.activeSceneIndex === -1
      || (Boolean(entrySceneId) && operation.sceneId === entrySceneId);
    const nonEntryBlocks = blocks
      .map((b, i) => ({ b, i }))
      .filter(({ b }) => !entrySceneId || b.id !== entrySceneId);

    if (atOverview || nonEntryBlocks.length === 0) {
      const insertAt = nonEntryBlocks.length > 0
        ? nonEntryBlocks[0].b.start
        : working.length;
      const before = working.slice(0, insertAt).trimEnd();
      const after = working.slice(insertAt);
      const afterBlock = after.trim().length > 0 ? `\n---\n\n${after.replace(/^\s+/, '')}` : '';
      return {
        markdown: `${before}${insertion}${afterBlock}`,
        targetSceneId: newId,
        targetSceneIndex: 0,
        expectedSceneCount: baseExpectedCount + 1,
        isEntryScene: false,
      };
    }

    const targetIdx = pickTargetBlockIndex(blocks, operation, entrySceneId);
    const { proseEnd } = findSceneProseBounds(working, blocks, targetIdx);
    const targetNonEntryIdx = blocks
      .slice(0, targetIdx)
      .filter((b) => !entrySceneId || b.id !== entrySceneId).length;
    const before = working.slice(0, proseEnd).trimEnd();
    const after = working.slice(proseEnd);
    return {
      markdown: `${before}${insertion}${after.startsWith('\n') ? '' : '\n'}${after}`,
      targetSceneId: newId,
      targetSceneIndex: targetNonEntryIdx + 1,
      expectedSceneCount: baseExpectedCount + 1,
      isEntryScene: false,
    };
  }

  if (operation.kind === 'refine-scene') {
    let nextWorking = working;
    let targetSceneId = operation.sceneId ?? null;
    let targetSceneIndex = Number.isInteger(operation.activeSceneIndex) ? operation.activeSceneIndex : 0;
    let isEntryScene = false;

    if (operation.snapshot) {
      const viewRes = reviseLessonMarkdown(
        nextWorking,
        {
          kind: 'update-scene-view',
          sceneId: operation.sceneId,
          sceneIndex: operation.sceneIndex,
          activeSceneIndex: operation.activeSceneIndex,
          snapshot: operation.snapshot,
          ...(operation.caption ? { caption: operation.caption } : {}),
        },
        { catalog },
      );
      nextWorking = viewRes.markdown;
      targetSceneId = viewRes.targetSceneId;
      targetSceneIndex = viewRes.targetSceneIndex;
      isEntryScene = viewRes.isEntryScene;
    }

    if (typeof operation.prose === 'string' && operation.prose.trim()) {
      const proseRes = reviseLessonMarkdown(
        nextWorking,
        {
          kind: 'update-scene-prose',
          sceneId: targetSceneId ?? operation.sceneId,
          sceneIndex: targetSceneIndex,
          activeSceneIndex: targetSceneIndex,
          heading: operation.heading || 'AI draft update',
          prose: operation.prose,
        },
        { catalog },
      );
      nextWorking = proseRes.markdown;
      targetSceneId = proseRes.targetSceneId;
      targetSceneIndex = proseRes.targetSceneIndex;
      isEntryScene = proseRes.isEntryScene;
    }

    if (operation.callout && typeof operation.callout === 'object') {
      const calloutRes = reviseLessonMarkdown(
        nextWorking,
        {
          kind: 'append-callout',
          sceneId: targetSceneId ?? operation.sceneId,
          sceneIndex: targetSceneIndex,
          activeSceneIndex: targetSceneIndex,
          calloutKind: operation.callout.kind || 'check',
          title: operation.callout.title || 'Quick check (AI draft)',
          prompt: operation.callout.prompt || '',
          answer: operation.callout.answer,
        },
        { catalog },
      );
      nextWorking = calloutRes.markdown;
      targetSceneId = calloutRes.targetSceneId;
      targetSceneIndex = calloutRes.targetSceneIndex;
      isEntryScene = calloutRes.isEntryScene;
    }

    return {
      markdown: nextWorking,
      targetSceneId,
      targetSceneIndex,
      expectedSceneCount: baseExpectedCount,
      isEntryScene,
    };
  }

  if (operation.kind === 'append-scene') {
    const newId = makeUniqueSceneId(blocks, 'ai-followup');
    const sceneTitle = clampCodePoints(
      sanitizeLessonProse(operation.title || 'Follow-up exploration', {
        maxChars: 100,
        fallback: 'Follow-up exploration',
      }).replace(/\n+/g, ' '),
      100,
    );
    const caption = clampCodePoints(
      sanitizeLessonProse(operation.caption || sceneTitle, {
        maxChars: 240,
        fallback: sceneTitle,
      }).replace(/\n+/g, ' '),
      240,
    );
    const prose = sanitizeLessonProse(operation.prose || 'Added from your follow-up request.');
    const yaml = serializeSnapshotToSceneYaml({
      id: newId,
      title: sceneTitle,
      caption,
      snapshot: operation.snapshot,
      catalog,
    });
    const addition = [
      '',
      '---',
      '',
      '```atlas-scene',
      yaml,
      '```',
      '',
      `## ${sceneTitle}`,
      '',
      prose,
      '',
    ].join('\n');
    return {
      markdown: `${working.trimEnd()}\n${addition}`,
      targetSceneId: newId,
      targetSceneIndex: baseExpectedCount,
      expectedSceneCount: baseExpectedCount + 1,
      isEntryScene: false,
    };
  }

  // Overview / entryScene prose & callouts belong in the rendered introduction,
  // because entryScene's post-fence prose is never rendered.
  const targetsOverview =
    operation.activeSceneIndex === -1
    || (Boolean(entrySceneId) && operation.sceneId === entrySceneId);

  if ((operation.kind === 'append-callout' || operation.kind === 'update-scene-prose') && targetsOverview) {
    const insertAt = findIntroInsertPoint(working, blocks);
    const before = working.slice(0, insertAt).trimEnd();
    const after = working.slice(insertAt);
    if (operation.kind === 'append-callout') {
      const allowedKinds = new Set(['predict', 'check', 'transfer', 'retrieval', 'boundary', 'note']);
      const calloutKind = allowedKinds.has(operation.calloutKind) ? operation.calloutKind : 'check';
      const title = clampCodePoints(
        sanitizeLessonProse(operation.title || 'Quick check (AI draft)', {
          maxChars: 110,
          fallback: 'Quick check (AI draft)',
        }).replace(/\n+/g, ' '),
        110,
      );
      const prompt = sanitizeLessonProse(
        operation.prompt || 'Which visible structure or assumption best explains the current view?',
        { maxChars: 1000 },
      );
      const answerLines =
        typeof operation.answer === 'string' && operation.answer.trim()
          ? ['answer: |', indentBlock(sanitizeLessonProse(operation.answer, { maxChars: 900 }), 2)]
          : [];
      const block = [
        '',
        '',
        '```atlas-callout',
        `kind: ${calloutKind}`,
        `title: ${yamlScalar(title)}`,
        'prompt: |',
        indentBlock(prompt, 2),
        ...answerLines,
        '```',
        '',
      ].join('\n');
      return {
        markdown: `${before}${block}${after.startsWith('\n') ? '' : '\n'}${after}`,
        targetSceneId: entrySceneId || null,
        targetSceneIndex: -1,
        expectedSceneCount: baseExpectedCount,
        isEntryScene: true,
      };
    }

    const prose = sanitizeLessonProse(operation.prose || 'Updated overview drafted from the active view.');
    const heading = clampCodePoints(
      sanitizeLessonProse(operation.heading || 'AI draft summary', {
        maxChars: 80,
        fallback: 'AI draft summary',
      }).replace(/\n+/g, ' '),
      80,
    );
    const addition = `\n\n### ${heading}\n\n${prose}\n`;
    return {
      markdown: `${before}${addition}${after.startsWith('\n') ? '' : '\n'}${after}`,
      targetSceneId: entrySceneId || null,
      targetSceneIndex: -1,
      expectedSceneCount: baseExpectedCount,
      isEntryScene: true,
    };
  }

  const targetIdx = pickTargetBlockIndex(blocks, operation, entrySceneId);
  if (targetIdx < 0) {
    throw new Error('Lesson contains no atlas-scene block to revise.');
  }
  const targetBlock = blocks[targetIdx];
  const isEntryScene = Boolean(entrySceneId && targetBlock.id === entrySceneId);
  const nonEntryIndex = isEntryScene
    ? -1
    : blocks.slice(0, targetIdx).filter((b) => !entrySceneId || b.id !== entrySceneId).length;

  if (operation.kind === 'update-scene-view') {
    const sections = parseTopLevelYamlSections(targetBlock.yamlBody);
    const fidelitySec = sections.find((s) => s.key === 'fidelity');
    const selectionSec = sections.find((s) => s.key === 'selection');
    const existingFidelity = extractYamlStringArray(fidelitySec, 'fidelity');
    const existingSecondary = extractYamlStringArray(selectionSec, 'secondary');
    const hasExistingTurntable = sections.some((s) => s.key === 'turntable');
    const snapshotHasTurntable = Boolean(
      operation.snapshot && Object.hasOwn(operation.snapshot, 'turntable'),
    );
    const replaceTurntable = snapshotHasTurntable;

    const hasCaptionOverride = typeof operation.caption === 'string' && operation.caption.trim().length > 0;
    const preserveLines = [];
    for (const sec of sections) {
      if (REPLACEABLE_SCENE_KEYS.has(sec.key)) continue;
      if (sec.key === 'turntable' && replaceTurntable) continue;
      if (hasCaptionOverride && sec.key === 'caption') continue;
      preserveLines.push(...sec.lines);
    }
    if (hasCaptionOverride) {
      preserveLines.push(
        `caption: ${yamlScalar(clampCodePoints(sanitizeLessonProse(operation.caption, { maxChars: 240 }).replace(/\n+/g, ' '), 240))}`,
      );
    }
    const nextYaml = serializeSnapshotToSceneYaml({
      id: targetBlock.id || `scene-${targetIdx + 1}`,
      snapshot: operation.snapshot,
      catalog,
      extraFidelityIds: existingFidelity,
      extraSelectionSecondary: existingSecondary,
      preserveLines,
      preserveTurntable: hasExistingTurntable && !replaceTurntable,
    });
    const replacement = `\`\`\`atlas-scene\n${nextYaml}\n\`\`\`\n`;
    return {
      markdown: `${working.slice(0, targetBlock.start)}${replacement}${working.slice(targetBlock.end)}`,
      targetSceneId: targetBlock.id,
      targetSceneIndex: nonEntryIndex,
      expectedSceneCount: baseExpectedCount,
      isEntryScene,
    };
  }

  if (operation.kind === 'append-callout') {
    const { proseEnd } = findSceneProseBounds(working, blocks, targetIdx);
    const allowedKinds = new Set(['predict', 'check', 'transfer', 'retrieval', 'boundary', 'note']);
    const calloutKind = allowedKinds.has(operation.calloutKind) ? operation.calloutKind : 'check';
    const title = clampCodePoints(
      sanitizeLessonProse(operation.title || 'Quick check (AI draft)', {
        maxChars: 110,
        fallback: 'Quick check (AI draft)',
      }).replace(/\n+/g, ' '),
      110,
    );
    const prompt = sanitizeLessonProse(
      operation.prompt || 'Which visible structure or assumption best explains the current view?',
      { maxChars: 1000 },
    );
    const answerLines =
      typeof operation.answer === 'string' && operation.answer.trim()
        ? ['answer: |', indentBlock(sanitizeLessonProse(operation.answer, { maxChars: 900 }), 2)]
        : [];
    const block = [
      '',
      '',
      '```atlas-callout',
      `kind: ${calloutKind}`,
      `title: ${yamlScalar(title)}`,
      'prompt: |',
      indentBlock(prompt, 2),
      ...answerLines,
      '```',
      '',
    ].join('\n');
    const before = working.slice(0, proseEnd).trimEnd();
    const after = working.slice(proseEnd);
    return {
      markdown: `${before}${block}${after.startsWith('\n') ? '' : '\n'}${after}`,
      targetSceneId: targetBlock.id,
      targetSceneIndex: nonEntryIndex,
      expectedSceneCount: baseExpectedCount,
      isEntryScene,
    };
  }

  if (operation.kind === 'update-scene-prose') {
    const { proseStart, proseEnd } = findSceneProseBounds(working, blocks, targetIdx);
    const slice = working.slice(proseStart, proseEnd);
    const prose = sanitizeLessonProse(operation.prose || 'Updated explanation drafted from the active view.');
    const heading = clampCodePoints(
      sanitizeLessonProse(operation.heading || 'AI draft summary', {
        maxChars: 80,
        fallback: 'AI draft summary',
      }).replace(/\n+/g, ' '),
      80,
    );

    if (FENCED_DIRECTIVE_RE.test(slice)) {
      // Preserve every cue, demo, and callout (backtick or tilde fenced) verbatim.
      const before = working.slice(0, proseEnd).trimEnd();
      const after = working.slice(proseEnd);
      const addition = `\n\n### ${heading}\n\n${prose}\n`;
      return {
        markdown: `${before}${addition}${after.startsWith('\n') ? '' : '\n'}${after}`,
        targetSceneId: targetBlock.id,
        targetSceneIndex: nonEntryIndex,
        expectedSceneCount: baseExpectedCount,
        isEntryScene,
      };
    }

    const existingHeadingMatch = /^\s*(##[ \t]+[^\n]+)\r?\n/.exec(slice);
    const keptHeading = existingHeadingMatch ? `${existingHeadingMatch[1]}\n\n` : '';
    const nextProse = `\n${keptHeading}${prose}\n\n`;
    return {
      markdown: `${working.slice(0, proseStart)}${nextProse}${working.slice(proseEnd).replace(/^\r?\n/, '')}`,
      targetSceneId: targetBlock.id,
      targetSceneIndex: nonEntryIndex,
      expectedSceneCount: baseExpectedCount,
      isEntryScene,
    };
  }

  throw new RangeError(`Unsupported lesson revision operation: ${String(operation.kind)}`);
}
