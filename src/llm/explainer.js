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
} = {}) {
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
  { snapshot, catalog, grounding, fidelityIds = [], question = '', viewSummary = '', lessonContext = null, maxTokens = 280, draftProse = false, unsupportedTopic = false, signal, onChunk } = {},
) {
  if (signal?.aborted) throw Object.assign(new Error('Explanation aborted.'), { name: 'AbortError' });
  const fallbackText = buildDeterministicSummary({ snapshot, catalog: resolveCatalog(grounding ?? catalog), fidelityIds, viewSummary, draftProse, unsupportedTopic });
  if (!llm || typeof llm.chat !== 'function') {
    onChunk?.(fallbackText, { isFallback: true });
    return { text: fallbackText, disclosure: AI_DISCLOSURE_LABEL, usedFallback: true };
  }
  const messages = buildGroundedExplainMessages({ snapshot, catalog, grounding, fidelityIds, question, viewSummary, lessonContext });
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
