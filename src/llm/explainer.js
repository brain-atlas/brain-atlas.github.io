/**
 * Grounded canonical scene summary, fidelity caveats (sourced directly from
 * `catalog.fidelityById` / `public/data/fidelity.json`), and streaming explainer
 * for the Brain Atlas local AI assistant.
 *
 * Pure JS only: zero DOM, storage, Three.js, or inference-engine imports.
 */

import { deriveFidelityIds } from '../lesson/fidelity.js';
import { entityEffectiveHemispheres, ownGet } from '../shared/utils.js';

export const AI_DISCLOSURE_LABEL = 'AI-generated · may contain mistakes · unreviewed';

const MAX_QUESTION_CHARS = 1600;
const MAX_LISTED_ENTITIES = 24;

function formatVec3(vec) {
  if (!Array.isArray(vec) || vec.length !== 3) return 'unknown';
  return `[${vec.map((n) => (typeof n === 'number' && Number.isFinite(n) ? Number(n.toFixed(1)) : '?')).join(', ')}]`;
}

function getEffectiveHemis(snapshot, entity) {
  const g = snapshot?.hemispheres?.global;
  if (entity && typeof g?.L === 'boolean' && typeof g?.R === 'boolean') {
    return entityEffectiveHemispheres(snapshot, entity);
  }
  if (entity?.hemisphereMode === 'none') return { L: true, R: true, any: true };
  const gL = g?.L !== false;
  const gR = g?.R !== false;
  if (!entity || entity.hemisphereMode === 'global') return { L: gL, R: gR, any: gL || gR };
  const local = entity.id ? ownGet(snapshot?.hemispheres?.entities, entity.id) : null;
  const L = gL && (local ? local.L !== false : true);
  const R = gR && (local ? local.R !== false : true);
  return { L, R, any: L || R };
}

function formatHemiLabel(eff) {
  if (eff.L && eff.R) return 'L+R';
  if (eff.L) return 'L';
  if (eff.R) return 'R';
  return 'hidden';
}

function resolveCatalog(groundingOrCatalog) {
  if (!groundingOrCatalog || typeof groundingOrCatalog !== 'object') return null;
  return groundingOrCatalog.catalog && typeof groundingOrCatalog.catalog === 'object'
    ? groundingOrCatalog.catalog
    : groundingOrCatalog;
}

function summarizeFidelityLine(id, record) {
  if (!record || typeof record !== 'object') return id;
  const geom = Array.isArray(record.geometry?.statuses) ? record.geometry.statuses.join('/') : 'unspecified';
  const act = Array.isArray(record.activity?.statuses) ? record.activity.statuses.join('/') : 'none';
  const dir = record.activity?.direction && record.activity.direction !== 'none' ? ` (${record.activity.direction})` : '';
  const limits = Array.isArray(record.limitations) ? record.limitations.filter((l) => l?.material && typeof l?.summary === 'string').map((l) => l.summary.trim()).filter(Boolean) : [];
  return `${id} [geometry: ${geom}; activity: ${act}${dir}]${limits.length ? ` — ${limits.join(' ')}` : ''}`;
}

function resolveFidelityList(snapshot, catalog, fidelityIds) {
  if (Array.isArray(fidelityIds) && fidelityIds.length > 0) return fidelityIds;
  if (!snapshot || !catalog) return [];
  try {
    return deriveFidelityIds({ snapshot, catalog, validate: false });
  } catch {
    return [];
  }
}

/**
 * Projects a canonical scene snapshot into grounded plain text for LLM prompts
 * and deterministic summaries. Always includes cutaway `%` and rounded camera
 * coordinates `[x, y, z]`.
 */
export function describeAtlasScene(snapshot, groundingOrCatalog, { compact = false, fidelityIds = [] } = {}) {
  if (!snapshot || typeof snapshot !== 'object') return 'No active scene snapshot.';
  const catalog = resolveCatalog(groundingOrCatalog);
  const entitiesById = catalog?.entitiesById ?? {};
  const visibleIds = Array.isArray(snapshot.visibility?.entities) ? snapshot.visibility.entities : [];

  const rendered = [];
  const filteredOut = [];
  for (const id of visibleIds) {
    const entity = ownGet(entitiesById, id);
    const eff = getEffectiveHemis(snapshot, entity);
    if (!eff.any) {
      filteredOut.push(id);
      continue;
    }
    const label = entity?.label ? `${entity.label} (${id})` : id;
    const hemi = entity && entity.hemisphereMode !== 'none' ? ` [${formatHemiLabel(eff)}]` : '';
    rendered.push(compact ? id : `${label}${hemi}`);
  }

  const cutaway = typeof snapshot.cutaway?.position === 'number' && Number.isFinite(snapshot.cutaway.position)
    ? Math.round(snapshot.cutaway.position)
    : 0;
  const opacity = typeof snapshot.material?.tissueOpacity === 'number' && Number.isFinite(snapshot.material.tissueOpacity)
    ? Number(snapshot.material.tissueOpacity.toFixed(2))
    : 0.16;
  const gL = snapshot.hemispheres?.global?.L !== false ? 'on' : 'off';
  const gR = snapshot.hemispheres?.global?.R !== false ? 'on' : 'off';
  const camPos = formatVec3(snapshot.camera?.position);
  const camTgt = formatVec3(snapshot.camera?.target);
  const ff = snapshot.fibreFilter;
  const rules = Array.isArray(ff?.rules) ? ff.rules : [];
  const ruleText = rules.length ? `rules(${ff.combine ?? 'or'}: ${rules.map((r) => r.target || r.mode).join(', ')})` : '';
  const filterText = ff && (ff.preset || ff.mode !== 'all' || rules.length > 0)
    ? [ff.preset ?? (ff.mode !== 'all' ? ff.mode : null), ruleText].filter(Boolean).join(' + ')
    : 'none';
  const playing = snapshot.playback?.playing === false ? 'paused' : 'playing';
  const speed = typeof snapshot.playback?.speed === 'number' ? Math.round(snapshot.playback.speed) : 70;

  const lines = [
    `camera: ${camPos} -> ${camTgt}`,
    `cutaway: ${cutaway}%, tissueOpacity: ${opacity}, hemispheres: L=${gL} R=${gR}, playback: ${playing}@${speed}, filter: ${filterText}`,
  ];

  const cap = compact ? 12 : MAX_LISTED_ENTITIES;
  if (rendered.length > 0) {
    const extra = rendered.length > cap ? `, +${rendered.length - cap} more` : '';
    lines.push(`visible (${rendered.length}): ${rendered.slice(0, cap).join(', ')}${extra}`);
  } else {
    lines.push('visible (0): none');
  }
  if (filteredOut.length > 0) {
    const extra = filteredOut.length > 8 ? `, +${filteredOut.length - 8} more` : '';
    lines.push(`hidden by hemisphere filter (${filteredOut.length}): ${filteredOut.slice(0, 8).join(', ')}${extra}`);
  }

  if (!compact) {
    const activeFids = resolveFidelityList(snapshot, catalog, fidelityIds);
    const byId = catalog?.fidelityById ?? {};
    if (activeFids.length > 0) {
      lines.push('fidelity:');
      for (const fid of activeFids) lines.push(`- ${summarizeFidelityLine(fid, ownGet(byId, fid))}`);
    }
  }

  return lines.join('\n');
}

const MAX_DRAFT_LISTED_ENTITIES = 16;
const CORE_VISUAL_ORDER = [
  'pathway.anterior',
  'pathway.optic-radiation',
  'region.lgn',
  'region.v1',
  'region.v2',
  'region.v3v',
  'region.v3d',
  'region.v3a',
  'region.v4v',
  'region.mt',
  'region.v6',
];
const CORE_VISUAL_RANK = new Map(CORE_VISUAL_ORDER.map((id, idx) => [id, idx]));
const FACE_STREAM_IDS = new Set(['region.fg2', 'region.fg4', 'region.loa', 'region.lop', 'region.sts2']);

function draftEntityPriority(id) {
  if (CORE_VISUAL_RANK.has(id)) return 0;
  if (FACE_STREAM_IDS.has(id) || id.startsWith('tract.')) return 1;
  if (id.startsWith('region.gap-')) return 4;
  if (id.startsWith('region.')) return 2;
  return 3;
}

/**
 * Projects a canonical scene snapshot into compact, neuroscience-only context
 * for local draft-lesson prose generation (no camera coordinates, cutaway %,
 * playback/filter syntax, or raw fidelity IDs).
 */
export function describeDraftSlideContext(snapshot, groundingOrCatalog) {
  if (!snapshot || typeof snapshot !== 'object') return 'None listed.';
  const catalog = resolveCatalog(groundingOrCatalog);
  const entitiesById = catalog?.entitiesById ?? {};
  const visibleIds = Array.isArray(snapshot.visibility?.entities) ? snapshot.visibility.entities : [];

  const items = [];
  let hasAnterior = false;
  let hasOr = false;
  let hasTract = false;
  let hasSwm = false;
  let hasRegion = false;

  for (const id of visibleIds) {
    if (id === 'layer.labels') continue;
    const entity = ownGet(entitiesById, id);
    const eff = getEffectiveHemis(snapshot, entity);
    if (!eff.any) continue;
    if (id === 'pathway.anterior') hasAnterior = true;
    else if (id === 'pathway.optic-radiation' && eff.R) hasOr = true;
    else if (id === 'layer.swm') hasSwm = true;
    else if (id.startsWith('tract.')) hasTract = true;
    else if (id.startsWith('region.')) hasRegion = true;

    const baseLabel = entity?.label || id;
    const hemiSuffix = entity?.hemisphereMode === 'bilateral' && eff.L !== eff.R
      ? (eff.L ? ' (L only)' : ' (R only)')
      : '';
    items.push({
      id,
      priority: draftEntityPriority(id),
      coreRank: CORE_VISUAL_RANK.get(id) ?? Number.MAX_SAFE_INTEGER,
      label: `${baseLabel}${hemiSuffix}`,
    });
  }

  const nonGapItems = items.filter((item) => !item.id.startsWith('region.gap-'));
  const listedItems = nonGapItems.length > 0 ? nonGapItems : items;
  listedItems.sort((a, b) => (
    a.priority - b.priority
    || a.coreRank - b.coreRank
    || a.label.localeCompare(b.label)
  ));
  const labels = listedItems.map((item) => item.label);

  const lines = [];
  if (labels.length > 0) {
    const extra = labels.length > MAX_DRAFT_LISTED_ENTITIES ? `, +${labels.length - MAX_DRAFT_LISTED_ENTITIES} more` : '';
    lines.push(`${labels.slice(0, MAX_DRAFT_LISTED_ENTITIES).join(', ')}${extra}`);
  } else {
    lines.push('none');
  }

  const limits = [];
  if (hasAnterior) limits.push('- Anterior eye-to-LGN pathway is schematic teaching geometry.');
  if (hasOr) limits.push('- Right optic radiation is mirrored from left data.');
  if (hasTract) limits.push('- Association-tract animation illustrates modeled 50/50 bidirectional flow, not measured axonal direction.');
  if (hasSwm) limits.push('- Short-range tractography contours vibrate in place with zero net travel.');
  if (hasRegion) limits.push('- Cortical and subcortical regions are population templates without live activity.');

  if (limits.length > 0) {
    lines.push('');
    lines.push('Model limits (mention briefly in plain language only if needed to prevent misconception; technical caveats live in Model & sources):');
    lines.push(...limits);
  }
  return lines.join('\n');
}

const cleanInlineText = (value, maxLen = 120) => String(value ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, maxLen);

const HONESTY_NOTE = 'Honesty note: Anterior eye->chiasm->LGN is schematic; right optic radiation is mirrored from left data; association tracts use modeled 50/50 direction; short-range tractography contours vibrate with zero net travel; region shells are population templates with no activity model.';

export function buildDeterministicSummary({ snapshot, catalog, fidelityIds = [], viewSummary = '', draftProse = false, unsupportedTopic = false } = {}) {
  if (draftProse) {
    const entitiesById = resolveCatalog(catalog)?.entitiesById ?? {};
    const names = (Array.isArray(snapshot?.visibility?.entities) ? snapshot.visibility.entities : [])
      .filter((id) => getEffectiveHemis(snapshot, ownGet(entitiesById, id)).any)
      .map((id) => ownGet(entitiesById, id)?.label || id);
    const shown = names.length > 0 ? `Visible structures include ${names.slice(0, 8).join(', ')}${names.length > 8 ? `, and ${names.length - 8} more` : ''}.` : 'No anatomical structures are currently visible in this view.';
    const parts = [HONESTY_NOTE];
    if (unsupportedTopic) parts.push('The requested topic is not in the Brain Atlas catalog, so this slide shows the closest available Atlas view instead.');
    if (viewSummary) parts.push(viewSummary);
    parts.push(shown);
    return parts.join('\n\n');
  }
  const scene = describeAtlasScene(snapshot, catalog, { compact: false, fidelityIds });
  return [HONESTY_NOTE, ...(viewSummary ? [viewSummary] : []), scene].join('\n\n');
}

export function buildGroundedExplainMessages({
  snapshot,
  catalog,
  grounding,
  fidelityIds = [],
  question = '',
  viewSummary = '',
  lessonContext = null,
  draftProse = false,
  slideContext = null,
  unsupportedTopic = false,
} = {}) {
  if (draftProse) {
    const cleanQuestion = String(question ?? '').trim().slice(0, MAX_QUESTION_CHARS)
      || 'Teach the core visual-neuroscience role of the visible structures in plain language.';
    const systemLines = [
      'You are writing teaching prose for a short Brain Atlas neuroscience lesson.',
      'Teach visual neuroscience directly (anatomy, signal flow, computation, or clinical relevance) in 3–5 clear, plain-language sentences.',
      'Never narrate the viewer: avoid phrases like "in this view", "as shown on the right", camera angles, cutaway percentages, or filter settings.',
      'Never include raw fidelity IDs, filter operators (touches-any, connects-within, connects-between), streamline counts, dataset gaps, or technical caveats — Model & sources owns provenance.',
      'Unpack specialist terms and abbreviations briefly in plain English on first use.',
      'Mention a listed model limit in one short plain phrase only when needed to avoid a false anatomical or clinical takeaway.',
      'Stay strictly grounded in the listed visible anatomy; never invent structures, firing rates, or measured single-axon direction.',
    ];

    const userParts = [];
    if (slideContext && typeof slideContext === 'object') {
      const lessonTitle = cleanInlineText(slideContext.lessonTitle, 100) || 'Draft Lesson';
      const slideTitle = cleanInlineText(slideContext.slideTitle, 100) || 'Overview';
      const count = Number.isInteger(slideContext.slideCount) && slideContext.slideCount >= 1 ? slideContext.slideCount : 1;
      const idx = Number.isInteger(slideContext.slideIndex) && slideContext.slideIndex >= 1 ? Math.min(count, slideContext.slideIndex) : 1;
      let roleCue = 'Single-slide overview: introduce the visible anatomy and its core role.';
      if (count > 1 && idx === 1) roleCue = 'Opening slide: establish baseline or segregated anatomy before explaining integration.';
      else if (count > 1 && idx === count) roleCue = 'Closing slide: synthesize the whole-system takeaway connecting back to the opening question.';
      else if (count > 1) roleCue = 'Middle slide: build on the previous slide by explaining pathway logic, computation, or functional linkage.';
      const prevTitle = cleanInlineText(slideContext.previousSlideTitle, 100);
      const prevSuffix = count > 1 && idx > 1 && prevTitle ? ` (Previous slide: ${prevTitle})` : '';
      userParts.push(`Lesson: ${lessonTitle} — Slide ${idx} of ${count}: ${slideTitle}\n${roleCue}${prevSuffix}`);
    }
    if (unsupportedTopic) {
      userParts.push('Scope note: The requested topic is outside the Brain Atlas catalog. State that honestly in one plain sentence, then teach the visible reference anatomy.');
    }
    userParts.push(`Visible anatomy:\n${describeDraftSlideContext(snapshot, grounding ?? catalog)}`);
    userParts.push(`Teaching focus: ${cleanQuestion}`);

    return [
      { role: 'system', content: systemLines.join('\n') },
      { role: 'user', content: userParts.join('\n\n') },
    ];
  }

  const cleanQuestion = String(question ?? '').trim().slice(0, MAX_QUESTION_CHARS)
    || 'Briefly explain the visible structures, active pathways, and real vs schematic status in this view.';
  const sceneBlock = describeAtlasScene(snapshot, grounding ?? catalog, { compact: false, fidelityIds });

  const systemLines = [
    'You are a concise neuroscience tutor inside Brain Atlas.',
    'Answer strictly from the provided scene state and fidelity records. Never invent structures, firing rates, or directional polarity.',
    'Keep these honesty rules explicit when relevant:',
    '- Anterior eye->chiasm->LGN is schematic geometry with illustrative directed travel.',
    '- Right optic radiation is mirrored from left data (legacy exception).',
    '- Named association tracts use modeled 50/50 bidirectional events (not axonal polarity).',
    '- Short-range tractography contours (layer.swm) vibrate in place with zero net travel.',
    '- Jülich-Brain region shells are population templates with no activity model.',
    '- Keep responses to 3–5 clear sentences in plain language.',
  ];

  const userParts = [];
  if (lessonContext?.title) {
    userParts.push(`Active lesson: ${String(lessonContext.title).slice(0, 100)}${lessonContext.sceneTitle ? ` / ${String(lessonContext.sceneTitle).slice(0, 80)}` : ''}`);
  }
  if (viewSummary) userParts.push(`View change applied: ${viewSummary}`);
  userParts.push(`Scene state:\n${sceneBlock}`);
  userParts.push(`Question: ${cleanQuestion}`);

  return [
    { role: 'system', content: systemLines.join('\n') },
    { role: 'user', content: userParts.join('\n\n') },
  ];
}

function stripResidualThinkTags(text) {
  return String(text ?? '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<think>[\s\S]*$/gi, '')
    .trim();
}

export async function streamGroundedExplanation(
  llm,
  { snapshot, catalog, grounding, fidelityIds = [], question = '', viewSummary = '', lessonContext = null, maxTokens = 280, draftProse = false, slideContext = null, unsupportedTopic = false, signal, onChunk } = {},
) {
  if (signal?.aborted) throw Object.assign(new Error('Explanation aborted.'), { name: 'AbortError' });
  const fallbackText = buildDeterministicSummary({ snapshot, catalog: resolveCatalog(grounding ?? catalog), fidelityIds, viewSummary, draftProse, unsupportedTopic });
  if (!llm || typeof llm.chat !== 'function') {
    onChunk?.(fallbackText, { isFallback: true });
    return { text: fallbackText, disclosure: AI_DISCLOSURE_LABEL, usedFallback: true };
  }
  const messages = buildGroundedExplainMessages({ snapshot, catalog, grounding, fidelityIds, question, viewSummary, lessonContext, draftProse, slideContext, unsupportedTopic });
  let raw = '';
  try {
    for await (const chunk of llm.chat(messages, { maxTokens, temperature: 0.2, enableThinking: false, signal })) {
      if (signal?.aborted) throw Object.assign(new Error('Explanation aborted.'), { name: 'AbortError' });
      const delta = typeof chunk?.delta === 'string' ? chunk.delta : '';
      if (delta) { raw += delta; onChunk?.(stripResidualThinkTags(raw)); }
    }
  } catch (err) {
    if (signal?.aborted || err?.name === 'AbortError' || err?.code === 'ABORT_ERR') throw err;
    onChunk?.(fallbackText, { isFallback: true });
    return { text: fallbackText, disclosure: AI_DISCLOSURE_LABEL, usedFallback: true };
  }
  const finalText = stripResidualThinkTags(raw);
  if (!finalText) { onChunk?.(fallbackText, { isFallback: true }); return { text: fallbackText, disclosure: AI_DISCLOSURE_LABEL, usedFallback: true }; }
  return { text: finalText, disclosure: AI_DISCLOSURE_LABEL, usedFallback: false };
}
