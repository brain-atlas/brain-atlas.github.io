/**
 * Pure, fail-closed browser-local storage module for user-created, imported,
 * and base-lesson override Schema v2 lessons (`brain-atlas.custom-lessons`).
 *
 * Security & boundary invariants:
 * - Zero DOM, Three.js, YAML parser, or network imports (only `../shared/utils.js`).
 * - Enforces byte-length and count limits BEFORE `JSON.parse`.
 * - Every stored lesson re-validates fail-closed via caller-provided `validateImport()`.
 * - Records with `aiGenerated: true` must carry `status: draft` and the mandatory
 *   intro boundary callout (`AI_DRAFT_BOUNDARY_TITLE`).
 * - Storage failures never throw and never break exploration.
 */

import { codePointLength, deepFreeze, exactKeys } from '../shared/utils.js';

export const CUSTOM_LESSONS_KEY = 'brain-atlas.custom-lessons';
export const CUSTOM_LESSONS_SCHEMA_VERSION = 1;
export const MAX_CUSTOM_LESSONS = 20;
export const MAX_CUSTOM_LESSONS_BYTES = 2 * 1024 * 1024;
export const MAX_SINGLE_LESSON_BYTES = 512 * 1024;
export const MAX_LESSON_TITLE_CODE_POINTS = 120;
export const AI_DRAFT_BOUNDARY_TITLE = 'AI-generated · may contain mistakes · unreviewed';

const ENVELOPE_KEYS = ['lessons', 'schemaVersion'];
const RECORD_KEYS = ['aiGenerated', 'baseLessonId', 'id', 'kind', 'source', 'title', 'updatedAt'];
const STABLE_ID_RE = /^[a-z][a-z0-9-]{0,63}$/;
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f-\u009f]/u;
const textEncoder = new TextEncoder();

function utf8ByteLength(str) {
  return textEncoder.encode(String(str ?? '')).byteLength;
}

function toBaseIdSet(checkedBaseIds) {
  if (checkedBaseIds instanceof Set) return checkedBaseIds;
  if (Array.isArray(checkedBaseIds)) return new Set(checkedBaseIds);
  return new Set();
}

export function normalizeLessonTitle(value) {
  if (typeof value !== 'string') {
    throw new TypeError('Enter a lesson title.');
  }
  const normalized = value.trim().normalize('NFC');
  if (!normalized || codePointLength(normalized) > MAX_LESSON_TITLE_CODE_POINTS || CONTROL_CHAR_RE.test(normalized)) {
    throw new TypeError('Use a lesson title of 1–120 characters without control characters.');
  }
  return normalized;
}

function randomHexSuffix(byteLength = 6) {
  const bytes = new Uint8Array(byteLength);
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Generates an opaque, collision-free custom lesson ID matching `STABLE_ID_RE`
 * without embedding any lesson title or user prompt text (keeps URLs and
 * `history.state` free of user content).
 *
 * Accepts either `(existingIds, checkedBaseIds)` or the legacy 3-arg shape
 * `(_ignoredTitle, existingIds, checkedBaseIds)`.
 */
export function makeUniqueCustomLessonId(arg1 = [], arg2 = [], arg3 = []) {
  const legacyCall = typeof arg1 === 'string';
  const existingIds = legacyCall ? arg2 : arg1;
  const checkedBaseIds = legacyCall ? arg3 : arg2;
  const used = new Set([
    ...(existingIds instanceof Set ? existingIds : Array.isArray(existingIds) ? existingIds : []),
    ...toBaseIdSet(checkedBaseIds),
    'local',
  ]);
  for (let attempt = 0; attempt < 128; attempt += 1) {
    const candidate = `custom-${randomHexSuffix(6)}`;
    if (STABLE_ID_RE.test(candidate) && !used.has(candidate)) {
      return candidate;
    }
  }
  throw new Error('Could not allocate a unique opaque lesson ID.');
}

function hasAiBoundaryCallout(validatedValue) {
  const blocks = validatedValue?.lesson?.introductionBlocks ?? [];
  return blocks.some(
    (b) =>
      b?.type === 'callout'
      && b?.kind === 'boundary'
      && b?.title === AI_DRAFT_BOUNDARY_TITLE,
  );
}

function validateSingleRecord(entry, {
  catalog,
  checkedBaseIds,
  validateImport,
  availableAssets = new Set(),
  seenIds = new Set(),
} = {}) {
  if (typeof validateImport !== 'function') {
    throw new TypeError('validateImport function is required.');
  }
  const baseSet = toBaseIdSet(checkedBaseIds);
  if (!exactKeys(entry, RECORD_KEYS)) {
    throw new TypeError('Stored lesson record has unexpected or missing fields.');
  }
  const { id, kind, baseLessonId, title, source, aiGenerated, updatedAt } = entry;
  if (typeof id !== 'string' || !STABLE_ID_RE.test(id) || id === 'local') {
    throw new TypeError(`Invalid lesson ID: ${String(id)}`);
  }
  if (seenIds.has(id)) {
    throw new TypeError(`Duplicate lesson ID: ${id}`);
  }
  if (kind !== 'custom' && kind !== 'override') {
    throw new TypeError(`Invalid lesson kind: ${String(kind)}`);
  }
  if (kind === 'override') {
    if (typeof baseLessonId !== 'string' || !baseSet.has(baseLessonId) || id !== baseLessonId) {
      throw new TypeError(`Override lesson "${id}" must match a known baseLessonId.`);
    }
  } else {
    if (baseLessonId !== null) {
      throw new TypeError(`Custom lesson "${id}" must have baseLessonId: null.`);
    }
    if (baseSet.has(id)) {
      throw new TypeError(`Custom lesson "${id}" cannot collide with a base lesson ID.`);
    }
  }
  const normalizedTitle = normalizeLessonTitle(title);
  if (title !== normalizedTitle) {
    throw new TypeError('Stored lesson title must be trimmed NFC plain text.');
  }
  if (typeof source !== 'string' || !source.trim() || utf8ByteLength(source) > MAX_SINGLE_LESSON_BYTES) {
    throw new TypeError('Stored lesson source must be non-empty and within 512 KiB.');
  }
  if (typeof aiGenerated !== 'boolean') {
    throw new TypeError('aiGenerated must be a boolean.');
  }
  if (!Number.isInteger(updatedAt) || updatedAt < 0 || !Number.isFinite(updatedAt)) {
    throw new TypeError('updatedAt must be a finite non-negative integer.');
  }

  const validated = validateImport(source, catalog, {
    availableAssets,
    allowDeferredLocalAssets: true,
  });
  if (!validated?.ok || !validated.value) {
    const firstMsg = validated?.diagnostics?.[0]?.message || 'Lesson failed validation.';
    throw new TypeError(firstMsg);
  }
  if (aiGenerated) {
    if (validated.value.lesson?.status !== 'draft') {
      throw new TypeError('AI-generated lesson must carry status: draft.');
    }
    if (!hasAiBoundaryCallout(validated.value)) {
      throw new TypeError('AI-generated lesson must include the AI-generated boundary callout.');
    }
  }

  const record = deepFreeze({
    id,
    kind,
    baseLessonId,
    title: normalizedTitle,
    source: validated.value.source ?? source,
    aiGenerated,
    updatedAt,
  });
  return { record, candidate: validated.value };
}

function serializeEnvelope(records) {
  return JSON.stringify({
    schemaVersion: CUSTOM_LESSONS_SCHEMA_VERSION,
    lessons: records,
  });
}

function isQuotaError(err) {
  if (!err || typeof err !== 'object') return false;
  return (
    err.name === 'QuotaExceededError'
    || err.name === 'NS_ERROR_DOM_QUOTA_REACHED'
    || err.code === 22
    || err.code === 1014
  );
}

export function readStoredLessons(getStorage, opts = {}) {
  const emptyResult = (status, discardedCount = 0, hasQuarantinedData = false) => ({
    status,
    records: deepFreeze([]),
    candidatesById: new Map(),
    discardedCount,
    hasQuarantinedData,
  });
  let storage;
  let rawText;
  try {
    storage = getStorage();
    rawText = storage.getItem(CUSTOM_LESSONS_KEY);
  } catch {
    return emptyResult('unavailable');
  }
  if (rawText === null) {
    return emptyResult('empty');
  }
  let parsed;
  try {
    if (typeof rawText !== 'string' || utf8ByteLength(rawText) > MAX_CUSTOM_LESSONS_BYTES) {
      throw new TypeError('Stored lessons record exceeds size limit.');
    }
    parsed = JSON.parse(rawText);
    if (
      !exactKeys(parsed, ENVELOPE_KEYS)
      || parsed.schemaVersion !== CUSTOM_LESSONS_SCHEMA_VERSION
      || !Array.isArray(parsed.lessons)
      || parsed.lessons.length > MAX_CUSTOM_LESSONS
    ) {
      throw new TypeError('Unsupported custom lessons envelope.');
    }
  } catch {
    // Non-destructive read-only quarantine: never delete or overwrite unreadable
    // or newer-version envelopes during read.
    return emptyResult('discarded', 1, true);
  }

  const validRecords = [];
  const candidatesById = new Map();
  const seenIds = new Set();
  let discardedCount = 0;

  for (const item of parsed.lessons) {
    try {
      const { record, candidate } = validateSingleRecord(item, { ...opts, seenIds });
      seenIds.add(record.id);
      validRecords.push(record);
      candidatesById.set(record.id, candidate);
    } catch {
      discardedCount += 1;
    }
  }

  const frozenRecords = deepFreeze(validRecords);
  if (discardedCount > 0) {
    // Non-destructive read-only quarantine: keep invalid entries untouched in
    // storage so valid lessons still load without destroying unmigrated data.
    return {
      status: frozenRecords.length === 0 ? 'discarded' : 'partial',
      records: frozenRecords,
      candidatesById,
      discardedCount,
      hasQuarantinedData: true,
    };
  }

  return {
    status: frozenRecords.length === 0 ? 'empty' : 'restored',
    records: frozenRecords,
    candidatesById,
    discardedCount: 0,
    hasQuarantinedData: false,
  };
}

export function writeStoredLessons(getStorage, records, opts = {}) {
  if (!Array.isArray(records) || records.length > MAX_CUSTOM_LESSONS) {
    return 'invalid';
  }
  const seenIds = new Set();
  const validatedRecords = [];
  for (const item of records) {
    try {
      const { record } = validateSingleRecord(item, { ...opts, seenIds });
      seenIds.add(record.id);
      validatedRecords.push(record);
    } catch {
      return 'invalid';
    }
  }
  let text;
  try {
    text = serializeEnvelope(validatedRecords);
    if (utf8ByteLength(text) > MAX_CUSTOM_LESSONS_BYTES) {
      return 'quota';
    }
  } catch {
    return 'invalid';
  }
  try {
    getStorage().setItem(CUSTOM_LESSONS_KEY, text);
    return 'saved';
  } catch (err) {
    return isQuotaError(err) ? 'quota' : 'unavailable';
  }
}

export function upsertStoredLesson(records, entry, opts = {}) {
  const list = Array.isArray(records) ? records : [];
  const remaining = list.filter((item) => item?.id !== entry?.id);
  const existingIds = new Set(remaining.map((item) => item.id));
  const { record, candidate } = validateSingleRecord(
    {
      ...entry,
      title: normalizeLessonTitle(entry?.title),
    },
    { ...opts, seenIds: existingIds },
  );
  const next = [...remaining, record];
  if (next.length > MAX_CUSTOM_LESSONS) {
    const err = new RangeError(`Keep at most ${MAX_CUSTOM_LESSONS} custom and edited lessons. Delete a lesson first.`);
    err.code = 'limit';
    throw err;
  }
  if (utf8ByteLength(serializeEnvelope(next)) > MAX_CUSTOM_LESSONS_BYTES) {
    const err = new RangeError('Local lesson library exceeds the 2 MiB storage limit. Delete a lesson first.');
    err.code = 'size';
    throw err;
  }
  return { records: deepFreeze(next), record, candidate };
}

export function renameStoredLesson(records, id, nextTitle, opts = {}) {
  const { rewriteTitle } = opts;
  if (typeof rewriteTitle !== 'function') {
    throw new TypeError('renameStoredLesson requires a rewriteTitle function.');
  }
  const list = Array.isArray(records) ? records : [];
  const existing = list.find((item) => item?.id === id);
  if (!existing) {
    throw new Error('Lesson not found.');
  }
  const normalizedTitle = normalizeLessonTitle(nextTitle);
  const updatedSource = rewriteTitle(existing.source, normalizedTitle);
  return upsertStoredLesson(
    list,
    {
      ...existing,
      title: normalizedTitle,
      source: updatedSource,
      updatedAt: Number.isInteger(opts.updatedAt) ? opts.updatedAt : Date.now(),
    },
    opts,
  );
}

export function removeStoredLesson(records, id) {
  const list = Array.isArray(records) ? records : [];
  return deepFreeze(list.filter((item) => item?.id !== id));
}

export function clearStoredLessons(getStorage) {
  try {
    getStorage().removeItem(CUSTOM_LESSONS_KEY);
    return 'cleared';
  } catch {
    return 'unavailable';
  }
}

const LEADING_FRONTMATTER_RE =
  /^(\uFEFF?---[ \t]*\r?\n)([\s\S]*?)(\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$))/;

/**
 * Updates frontmatter `title:` and the first `# Heading` before the first
 * `atlas-scene` block while preserving `id:`, `schema: 2`, `status`, and scenes.
 */
export function updateLessonTitleMarkdown(sourceMarkdown, nextTitle) {
  if (typeof sourceMarkdown !== 'string' || !sourceMarkdown.trim()) {
    throw new TypeError('sourceMarkdown must be a non-empty string.');
  }
  const cleaned = Array.from(
    String(nextTitle ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim(),
  ).slice(0, MAX_LESSON_TITLE_CODE_POINTS).join('').trim();
  if (!cleaned) {
    throw new TypeError('Lesson title cannot be empty.');
  }
  const fmMatch = LEADING_FRONTMATTER_RE.exec(sourceMarkdown);
  if (!fmMatch) {
    throw new Error('Lesson Markdown is missing leading YAML frontmatter.');
  }
  const encoded = JSON.stringify(cleaned);
  const fm = /^title[ \t]*:/m.test(fmMatch[2])
    ? fmMatch[2].replace(/^title[ \t]*:.*$/m, () => `title: ${encoded}`)
    : `title: ${encoded}\n${fmMatch[2]}`;
  const rest = sourceMarkdown.slice(fmMatch[0].length);
  const firstSceneRel = rest.search(/^[ \t]*(?:`{3,}|~{3,})atlas-scene[ \t]*$/m);
  const intro = firstSceneRel === -1 ? rest : rest.slice(0, firstSceneRel);
  const afterIntro = firstSceneRel === -1 ? '' : rest.slice(firstSceneRel);
  const heading = cleaned
    .replace(/\\/g, '\\\\')
    .replace(/([!\[\]`~])/g, '\\$1')
    .replace(/<(?=[a-zA-Z/!?])/g, '&lt;')
    .trim() || cleaned;
  const updatedIntro = intro.replace(/(^|\r?\n)#[ \t]+[^\r\n]+/, (_m, nl) => `${nl}# ${heading}`);
  return `${fmMatch[1]}${fm}${fmMatch[3]}${updatedIntro}${afterIntro}`;
}
