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
 * @param {{ snapshot?: object, catalog?: object, grounding?: object, fidelityIds?: string[], question: string }} params
 * @returns {Array<{ role: 'system' | 'user', content: string }>}
 */
export function buildGroundedExplainMessages({
  snapshot,
  catalog,
  grounding,
  fidelityIds,
  question,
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

  const stateSummary = summarizeGroundedAtlasState({
    snapshot,
    catalog: activeCatalog,
    grounding: activeGrounding,
    fidelityIds,
  });

  const systemParts = [
    'You are the Brain Atlas read-only viewer explainer.',
    'Answer concisely in plain text using ONLY the grounded viewer state and fidelity metadata provided below.',
    'Rules you must always follow:',
    '- Describe only what is supported by the provided viewer state and fidelity caveats; if asked about something absent or unverified, say so plainly.',
    '- When asked about a functional name (such as FFA), cite any matching cytoarchitectonic atlas equivalent listed under Matching Atlas Catalog Structures and note whether it is currently visible or hidden.',
    '- Keep real vs schematic distinctions explicit: the anterior eye->chiasm->LGN pathway is schematic geometry with illustrative directed travel; posterior structures use MNI/ICBM RAS template data, except the right optic radiation which is mirrored from left streamlines at runtime.',
    '- Never present animations as measured firing rates, axonal conduction velocities, or measured axonal polarity. Association tracts use a disclosed modeled 50/50 direction assumption; short-range tractography contours (layer.swm) show undirected zero-mean vibration with no net travel and are not certified U-fibres.',
    '- Never treat lesson Draft lifecycle status as a geometry or activity fidelity category.',
    '- Never give medical, diagnostic, or clinical advice.',
    '',
    '## Grounded Viewer State',
    stateSummary,
  ];

  if (activeCatalog && typeof activeCatalog === 'object') {
    const entitiesById = activeCatalog.entitiesById ?? {};
    const matchedEntities = resolveAtlasVocabulary(boundedQuestion, {
      snapshot,
      catalog: activeCatalog,
      grounding: activeGrounding,
      includeDefaultFallback: false,
    })
      .filter((entry) => ownGet(entitiesById, entry.id))
      .slice(0, 6);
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

  const systemContent = systemParts.join('\n');

  return [
    { role: 'system', content: systemContent },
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
 *   signal?: AbortSignal,
 *   onChunk?: (chunk: object) => void,
 *   maxTokens?: number,
 * }} params
 * @returns {Promise<{ text: string, disclosure: string, metrics: object | undefined }>}
 */
export async function streamGroundedExplanation(
  llm,
  { snapshot, catalog, grounding, fidelityIds, question, signal, onChunk, maxTokens = 256 } = {},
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

  return {
    text,
    disclosure: AI_DISCLOSURE_LABEL,
    metrics,
  };
}
