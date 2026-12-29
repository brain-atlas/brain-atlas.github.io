/**
 * Grounded read-only Atlas state explainer.
 *
 * Summarizes the active canonical Atlas viewer snapshot and catalog fidelity
 * metadata into compact plain text, builds grounded chat prompts that preserve
 * the repository's scientific honesty invariants, and streams plain-text
 * explanations with an explicit AI disclosure label.
 *
 * Zero dynamic code execution, zero DOM/Three.js, zero static inference-engine imports,
 * and zero persistent storage.
 */

import { ownGet } from '../shared/utils.js';
import { createAbortError, isAbortError } from './abort.js';
import {
  createAtlasGrounding,
  resolveAtlasVocabulary,
  resolveConceptCaveats,
} from './atlas-grounding.js';
import {
  describeAtlasScene,
  describeEntityVisibilityStatus,
} from './scene-projection.js';

export const AI_DISCLOSURE_LABEL = 'AI-generated · may contain mistakes · unreviewed';

const MAX_QUESTION_CHARS = 2000;
const MAX_LESSON_CONTEXT_CHARS = 400;

function formatViewOutcomeBlock(viewOutcome) {
  if (!viewOutcome || typeof viewOutcome !== 'object') return [];
  const lines = ['', '## Turn View Outcome'];
  if (viewOutcome.status === 'applied') {
    lines.push(
      `The 3D view was updated (${viewOutcome.commandCount ?? 0} command${viewOutcome.commandCount === 1 ? '' : 's'}${viewOutcome.summary ? `: ${viewOutcome.summary}` : ''}).`,
      'Describe what is now shown in the 3D view and directly answer the user\'s question concisely. Do not emit a first-step or placeholder reply.',
    );
  } else if (viewOutcome.status === 'clarify') {
    lines.push(
      'The 3D view stayed unchanged because the request could not be applied unambiguously.',
      ...(viewOutcome.clarificationReason ? [`Reason: ${viewOutcome.clarificationReason}`] : []),
      ...(Array.isArray(viewOutcome.suggestedOptions) && viewOutcome.suggestedOptions.length > 0
        ? [`Available options: ${viewOutcome.suggestedOptions.join('; ')}`]
        : []),
      'Plainly explain why the view stayed unchanged, note what related anatomy IS available, and ask ONE clear clarifying question the user can reply to directly.',
    );
  } else if (viewOutcome.status === 'ambiguous-draft') {
    lines.push(
      'The user\'s request was ambiguous or mentioned a structure outside the Brain Atlas catalog, so the closest grounded 3D view was kept as a best-effort draft.',
      ...(viewOutcome.clarificationReason ? [`Detail: ${viewOutcome.clarificationReason}`] : []),
      'Write a concise, honest draft slide explaining what IS shown in the current atlas view, clearly stating what was ambiguous or outside catalog coverage, and suggesting how the user can refine this slide with Edit slide.',
    );
  } else if (viewOutcome.status === 'already_satisfied') {
    lines.push(
      'The 3D view already matched the requested view.',
      'Briefly confirm what is currently visible and directly answer the user\'s question.',
    );
  } else if (viewOutcome.status === 'read-only' || viewOutcome.status === 'unchanged') {
    lines.push(
      'The 3D view stayed unchanged (read-only explanation of the current view).',
      'Answer the user\'s question directly using the grounded state below.',
    );
  }
  return lines;
}

function buildFallbackExplanationText({ viewOutcome, snapshot, catalog, grounding }) {
  if (viewOutcome?.status === 'clarify') {
    const base = viewOutcome.clarificationReason
      || 'I could not map that request unambiguously to the Brain Atlas catalog, so the view stayed unchanged.';
    const options = Array.isArray(viewOutcome.suggestedOptions) && viewOutcome.suggestedOptions.length > 0
      ? ` You can reply with one of: ${viewOutcome.suggestedOptions.join(', ')}.`
      : ' Which structure, hemisphere, or view would you like to inspect?';
    return base.includes('?') ? base : `${base}${options}`;
  }
  if (viewOutcome?.status === 'ambiguous-draft') {
    const base = viewOutcome.clarificationReason
      || 'The request could not be matched directly to the Brain Atlas catalog, so the closest grounded view was kept as a best-effort draft.';
    return `${base} Use Edit slide to narrow this view or focus on an atlas structure.`;
  }
  if (typeof viewOutcome?.summary === 'string' && viewOutcome.summary.trim()) {
    return viewOutcome.summary.trim();
  }
  if (snapshot) {
    const count = Array.isArray(snapshot?.visibility?.entities)
      ? snapshot.visibility.entities.length
      : 0;
    const label = catalog?.entitiesById ? `${count} visible structure(s)` : 'the current view';
    return `Showing ${label}. Ask a follow-up question to explore specific structures, hemispheres, or model assumptions.`;
  }
  return grounding ? 'Ask a follow-up question to explore the atlas.' : 'No explanation text was produced.';
}

/**
 * Produces a compact, read-only plain-text summary of the current Atlas viewer
 * state and relevant scientific fidelity caveats.
 *
 * @param {{ snapshot?: object, catalog?: object, grounding?: object, fidelityIds?: string[] }} [context]
 * @returns {string}
 */
export function summarizeGroundedAtlasState({ snapshot, catalog, grounding, fidelityIds } = {}) {
  return describeAtlasScene(snapshot, grounding ?? catalog, {
    fidelityIds,
    compact: false,
  });
}

/**
 * Builds grounded system + user messages for answering a read-only question
 * about the current Atlas state.
 *
 * @param {{
 *   snapshot?: object,
 *   catalog?: object,
 *   grounding?: object,
 *   fidelityIds?: string[],
 *   question: string,
 *   history?: Array<{ role: 'user' | 'assistant', content: string }>,
 *   viewOutcome?: object | null,
 *   lessonContext?: object | null,
 *   compact?: boolean,
 * }} params
 * @returns {Array<{ role: 'system' | 'user' | 'assistant', content: string }>}
 */
export function buildGroundedExplainMessages({
  snapshot,
  catalog,
  grounding,
  fidelityIds,
  question,
  history = [],
  viewOutcome = null,
  lessonContext = null,
  outlineNote = '',
  compact = false,
} = {}) {
  if (typeof question !== 'string') {
    throw new TypeError('question must be a non-empty string.');
  }
  const trimmed = question.trim();
  if (!trimmed) {
    throw new TypeError('question must be a non-empty string.');
  }
  const boundedQuestion =
    trimmed.length > MAX_QUESTION_CHARS ? trimmed.slice(0, MAX_QUESTION_CHARS) : trimmed;

  const activeCatalog = catalog ?? grounding?.catalog ?? null;
  const activeGrounding =
    grounding ?? (activeCatalog ? createAtlasGrounding({ catalog: activeCatalog }) : null);

  const stateSummary = describeAtlasScene(snapshot, activeGrounding ?? activeCatalog, {
    fidelityIds,
    compact: Boolean(compact),
  });

  const systemParts = [
    'You are the Brain Atlas viewer assistant.',
    'Answer concisely in plain text using ONLY the grounded viewer state and fidelity metadata provided below.',
    'Rules you must always follow:',
    '- Describe only what is supported by the provided viewer state and fidelity caveats; if asked about something absent or unverified, say so plainly.',
    '- When asked about a functional name (such as FFA), cite any matching cytoarchitectonic atlas equivalent listed under Matching Atlas Catalog Structures and note whether it is currently visible or hidden.',
    '- Keep real vs schematic distinctions explicit: the anterior eye->chiasm->LGN pathway is schematic geometry with illustrative directed travel; posterior structures use MNI/ICBM RAS template data, except the right optic radiation which is mirrored from left streamlines at runtime.',
    '- Never present animations as measured firing rates, axonal conduction velocities, or measured axonal polarity. Association tracts use a disclosed modeled 50/50 direction assumption; short-range tractography contours (layer.swm) show undirected zero-mean vibration with no net travel and are not certified U-fibres.',
    '- Never treat lesson Draft lifecycle status as a geometry or activity fidelity category.',
    '- Never give medical, diagnostic, or clinical advice.',
    '- Always respond completely to the user\'s question now (never emit a "first step" or "I will check next" stub).',
    '',
    '## Grounded Viewer State',
    stateSummary,
  ];

  if (lessonContext && typeof lessonContext === 'object') {
    const lessonLines = [];
    if (lessonContext.title) lessonLines.push(`Lesson: ${lessonContext.title}`);
    if (lessonContext.sceneTitle) {
      const pos = Number.isInteger(lessonContext.activeSceneIndex) && lessonContext.activeSceneIndex >= 0
        ? `Scene ${lessonContext.activeSceneIndex + 1}`
        : 'Overview';
      lessonLines.push(`Current section: ${pos} — ${lessonContext.sceneTitle}`);
    }
    if (typeof lessonContext.sceneProse === 'string' && lessonContext.sceneProse.trim()) {
      const excerpt = lessonContext.sceneProse.trim().replace(/\s+/g, ' ');
      const cap = compact ? 180 : MAX_LESSON_CONTEXT_CHARS;
      lessonLines.push(`Excerpt: ${excerpt.length > cap ? `${excerpt.slice(0, cap - 1)}…` : excerpt}`);
    }
    if (lessonLines.length > 0) {
      systemParts.push('', '## Active Lesson Context', ...lessonLines);
    }
  }

  const outcomeLines = formatViewOutcomeBlock(viewOutcome);
  if (outcomeLines.length > 0) {
    systemParts.push(...outcomeLines);
  }
  if (typeof outlineNote === 'string' && outlineNote.trim()) {
    systemParts.push('', '## Slide Goal', outlineNote.trim().slice(0, 320));
  }

  if (activeCatalog && typeof activeCatalog === 'object') {
    const entitiesById = activeCatalog.entitiesById ?? {};
    const matchedEntities = resolveAtlasVocabulary(boundedQuestion, {
      snapshot,
      catalog: activeCatalog,
      grounding: activeGrounding,
      includeDefaultFallback: false,
    })
      .filter((entry) => ownGet(entitiesById, entry.id))
      .slice(0, compact ? 4 : 6);
    const caveats = resolveConceptCaveats(boundedQuestion, activeGrounding);
    if (matchedEntities.length > 0 || caveats.length > 0) {
      systemParts.push('', '## Matching Atlas Catalog Structures');
      for (const entry of matchedEntities) {
        const aliases = Array.isArray(entry.aliases) ? entry.aliases.slice(0, 3) : [];
        const aliasText = aliases.length > 0 ? ` (aliases: ${aliases.join(', ')})` : '';
        const statusText = describeEntityVisibilityStatus(entry.id, snapshot, activeCatalog);
        systemParts.push(`- ${entry.id}: ${entry.label}${aliasText} — ${statusText}`);
      }
      for (const caveat of caveats) {
        systemParts.push(`Note: ${caveat}.`);
      }
    }
  }

  const safeHistory = Array.isArray(history)
    ? history
      .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
      .map((m) => ({ role: m.role, content: m.content.trim() }))
    : [];

  const systemContent = systemParts.join('\n');

  return [
    { role: 'system', content: systemContent },
    ...safeHistory,
    { role: 'user', content: boundedQuestion },
  ];
}

/**
 * Streams a grounded plain-text explanation using `llm.chat(...)`, collecting
 * only visible `delta` text and returning the text, mandatory AI disclosure
 * label, and inference metrics.
 *
 * @param {{ chat: Function }} llm
 * @param {{
 *   snapshot?: object,
 *   catalog?: object,
 *   grounding?: object,
 *   fidelityIds?: string[],
 *   question: string,
 *   history?: Array<{ role: 'user' | 'assistant', content: string }>,
 *   viewOutcome?: object | null,
 *   lessonContext?: object | null,
 *   compact?: boolean,
 *   signal?: AbortSignal,
 *   onChunk?: (chunk: object) => void,
 *   maxTokens?: number,
 * }} params
 * @returns {Promise<{ text: string, disclosure: string, metrics: object | undefined }>}
 */
export async function streamGroundedExplanation(
  llm,
  {
    snapshot,
    catalog,
    grounding,
    fidelityIds,
    question,
    history,
    viewOutcome,
    lessonContext,
    outlineNote = '',
    compact = false,
    signal,
    onChunk,
    maxTokens = 256,
  } = {},
) {
  if (signal?.aborted) {
    throw createAbortError('Explanation streaming was aborted.');
  }
  if (!llm || typeof llm.chat !== 'function') {
    throw new TypeError('llm must provide a chat(messages, options) async iterable method.');
  }

  const messages = buildGroundedExplainMessages({
    snapshot,
    catalog,
    grounding,
    fidelityIds,
    question,
    history,
    viewOutcome,
    lessonContext,
    outlineNote,
    compact,
  });

  const deliveredChunks = new WeakSet();
  const wrappedOnChunk =
    typeof onChunk === 'function'
      ? (chunk) => {
        if (chunk && typeof chunk === 'object') {
          deliveredChunks.add(chunk);
        }
        onChunk(chunk);
      }
      : undefined;

  let text = '';
  let metrics;

  try {
    const stream = llm.chat(messages, {
      maxTokens,
      temperature: 0.2,
      enableThinking: false,
      signal,
      ...(snapshot ? { snapshot } : {}),
      ...(viewOutcome ? { viewOutcome } : {}),
      ...(lessonContext ? { lessonContext } : {}),
      ...(compact ? { compact: true } : {}),
      ...(wrappedOnChunk ? { onChunk: wrappedOnChunk } : {}),
    });

    for await (const chunk of stream) {
      if (signal?.aborted) {
        throw createAbortError('Explanation streaming was aborted.');
      }
      if (
        typeof onChunk === 'function' &&
        (!chunk || typeof chunk !== 'object' || !deliveredChunks.has(chunk))
      ) {
        onChunk(chunk);
      }
      if (typeof chunk?.delta === 'string' && chunk.delta) {
        text += chunk.delta;
      }
      if (chunk?.done && chunk.metrics !== undefined) {
        metrics = chunk.metrics;
      }
    }
  } catch (err) {
    if (isAbortError(err, signal)) {
      throw createAbortError(
        err instanceof Error && err.message ? err.message : 'Explanation streaming was aborted.',
      );
    }
    throw err;
  }

  const finalText = text.trim()
    ? text
    : buildFallbackExplanationText({ viewOutcome, snapshot, catalog, grounding });

  return {
    text: finalText,
    disclosure: AI_DISCLOSURE_LABEL,
    metrics,
  };
}
