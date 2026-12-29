/**
 * Built-in zero-download deterministic fallback assistant for Brain Atlas.
 *
 * Uses the existing atlas grounding, domain analyzer, canonical scene projection,
 * and ViewIntent compiler so users on incompatible or memory-constrained mobile
 * browsers can still query views, apply allowlisted edits (with Undo), and read
 * honest fidelity-grounded summaries without downloading any LLM weights.
 *
 * Pure JS only: zero DOM, zero browser storage, zero network, zero Three.js,
 * zero static imports of `runtime.js` or `@wllama/wllama`.
 */

import { ownGet } from '../shared/utils.js';
import { createAbortError } from './abort.js';
import {
  createAtlasGrounding,
  getDefaultAtlasGrounding,
  groundAtlasRequest,
  resolveAtlasVocabulary,
  resolveConceptCaveats,
} from './atlas-grounding.js';
import {
  describeAtlasScene,
  describeEntityVisibilityStatus,
} from './scene-projection.js';
import { analyzeRequestDomains } from './view-intent.js';

export const DETERMINISTIC_MODEL_ID = 'builtin-deterministic';
export const DETERMINISTIC_VIEW_PREFIX = '[Built-in instant mode · no local AI model]';
export const DETERMINISTIC_EXPLAIN_PREFIX =
  '[Built-in instant summary · no local AI model loaded]';

const MAX_INTENT_ENTITIES = 10;
const MAX_INTENT_CONCEPTS = 4;
const MAX_COMPOUND_STEPS = 4;

const FALLBACK_EXAMPLES =
  'Try e.g. "Show memory regions", "Show left optic radiation", "Hide V1", "Set cutaway to 40%", or "Explain this view".';

function formatCaveatSuffix(caveats) {
  if (!Array.isArray(caveats) || caveats.length === 0) return '';
  return ` Note: ${caveats.join('; ')}.`;
}

function resolveGrounding(grounding, catalog) {
  if (grounding && typeof grounding === 'object') return grounding;
  if (catalog && typeof catalog === 'object') {
    return getDefaultAtlasGrounding(catalog);
  }
  return createAtlasGrounding({});
}

function parsePlaybackIntent(request, snapshot) {
  const text = String(request ?? '');
  const curPlaying = typeof snapshot?.playback?.playing === 'boolean' ? snapshot.playback.playing : true;
  const curSpeed =
    typeof snapshot?.playback?.speed === 'number' && Number.isFinite(snapshot.playback.speed)
      ? Math.round(snapshot.playback.speed)
      : 60;
  const curSettled = typeof snapshot?.playback?.settled === 'boolean' ? snapshot.playback.settled : false;

  let playing = curPlaying;
  let speed = curSpeed;
  let settled = curSettled;

  if (/\b(?:pause|paused|freeze|stop\s+(?:the\s+)?(?:animation|playback|playing|motion|activity)|(?:animation|playback|playing|motion|activity)\s+stop)\b/i.test(text)) {
    playing = false;
  } else if (/\b(?:play|resume|unfreeze|animate)\b/i.test(text)) {
    playing = true;
    if (!/\bsettle(?:d)?\b/i.test(text)) settled = false;
  }

  if (/\bunsettle(?:d)?\b/i.test(text)) {
    settled = false;
  } else if (/\bsettle(?:d)?\b/i.test(text)) {
    settled = true;
  }

  const numMatch = /\bspeed\s*(?:to|at|=)?\s*(\d{2,3})\b/i.exec(text);
  if (numMatch) {
    speed = Math.max(15, Math.min(160, Number.parseInt(numMatch[1], 10)));
  } else if (/\bfaster\b/i.test(text)) {
    speed = Math.min(160, curSpeed + 25);
  } else if (/\bslower\b/i.test(text)) {
    speed = Math.max(15, curSpeed - 25);
  }

  return { action: 'playback', playing, speed, settled };
}

function parseTurntableIntent(request) {
  const text = String(request ?? '');
  if (/\b(?:stop|turn\s+off|switch\s+off|disable|reset|clear)\s+(?:the\s+)?(?:turntable|spin|spinning|auto[- ]?rotate)\b/i.test(text)) {
    return { action: 'turntable', speedDegPerSec: 0 };
  }
  const numMatch = /(-?\d+(?:\.\d+)?)\s*(?:deg(?:rees?)?(?:\s*(?:\/|per)\s*s(?:ec(?:ond)?)?)?)/i.exec(text);
  if (numMatch) {
    const val = Math.max(-20, Math.min(20, Number.parseFloat(numMatch[1])));
    return { action: 'turntable', speedDegPerSec: val };
  }
  if (/\bslow(?:er|ly)?\b/i.test(text)) return { action: 'turntable', speedDegPerSec: 3 };
  if (/\bfast(?:er)?\b/i.test(text)) return { action: 'turntable', speedDegPerSec: 12 };
  return { action: 'turntable', speedDegPerSec: 6 };
}

function normalizeCameraPreset(domains, grounded, catalog) {
  const presets = catalog?.cameraPresets ?? {};
  const candidate =
    domains?.requestedCameraPresets?.[0] ??
    grounded?.matchedCameraPresets?.[0] ??
    null;
  return candidate && ownGet(presets, candidate) ? candidate : null;
}

/**
 * Translates a natural-language Atlas view request directly into a canonical
 * `ViewIntent` + honest plain-text explanation without running any LLM.
 *
 * @param {string} request
 * @param {{ snapshot?: object, catalog?: object, grounding?: object }} [context]
 * @returns {{ intent: object, explanation: string }}
 */
export function planDeterministicViewIntent(request, { snapshot, catalog, grounding } = {}) {
  const text = typeof request === 'string' ? request.trim() : '';
  if (!text) {
    return {
      intent: { action: 'clarify', reason: `Please enter a view request. ${FALLBACK_EXAMPLES}` },
      explanation: `${DETERMINISTIC_VIEW_PREFIX} Please enter a view request. ${FALLBACK_EXAMPLES}`,
    };
  }

  const activeGrounding = resolveGrounding(grounding, catalog);
  const grounded = groundAtlasRequest(activeGrounding, text, { snapshot });
  const domains = analyzeRequestDomains(text, grounded, snapshot);
  const caveatSuffix = formatCaveatSuffix(grounded?.caveats);

  if (domains.explicitNoOp) {
    return {
      intent: { action: 'already_satisfied', reason: 'Leaving the current view unchanged.' },
      explanation: `${DETERMINISTIC_VIEW_PREFIX} Leaving the current view unchanged.`,
    };
  }

  if (domains.forceClarify) {
    const reason =
      `Built-in instant mode could not unambiguously map that request to the current Atlas catalog. ${FALLBACK_EXAMPLES}`;
    return {
      intent: { action: 'clarify', reason },
      explanation: `${DETERMINISTIC_VIEW_PREFIX} ${reason}${caveatSuffix}`,
    };
  }

  const entitiesById = catalog?.entitiesById ?? {};
  const hasValidEntity = (id) => typeof id === 'string' && (!catalog || Boolean(ownGet(entitiesById, id)));
  const clampEntities = (ids) => [...new Set((ids ?? []).filter(hasValidEntity))].slice(0, MAX_INTENT_ENTITIES);

  const steps = [];
  const summaryParts = [];
  const matchedCamera = domains.camera ? normalizeCameraPreset(domains, grounded, catalog) : null;

  // 1. Primary focus / focus_concept
  const focusConcepts = Array.isArray(domains.focusConcepts) ? domains.focusConcepts : [];
  const conceptEntitySet = new Set(focusConcepts.flatMap((c) => c.entities ?? []));
  const hasOutsideSpecific = (domains.focusSpecificEntityIds ?? []).some(
    (id) => !conceptEntitySet.has(id),
  );
  const useFocusConcept =
    domains.focus &&
    focusConcepts.length > 0 &&
    !domains.hasMixedHemispheres &&
    (domains.excludedEntityIds?.length ?? 0) === 0 &&
    !hasOutsideSpecific;

  if (useFocusConcept) {
    const concepts = focusConcepts.slice(0, MAX_INTENT_CONCEPTS).map((c) => c.id);
    const hemi =
      domains.requestedHemisphere === 'L' || domains.requestedHemisphere === 'R'
        ? domains.requestedHemisphere
        : 'both';
    steps.push({
      action: 'focus_concept',
      concepts,
      hemisphere: hemi,
      camera: matchedCamera,
      keepCortex: true,
    });
    const labels = focusConcepts.slice(0, MAX_INTENT_CONCEPTS).map((c) => c.label).join(', ');
    summaryParts.push(`Focused ${labels}${hemi !== 'both' ? ` (${hemi} hemisphere)` : ''}`);
  } else if (domains.focus) {
    const excl = new Set(domains.excludedEntityIds ?? []);
    const baseEntities =
      domains.focusSpecificEntityIds?.length > 0
        ? domains.focusSpecificEntityIds
        : domains.focusCandidateEntityIds;
    const entities = clampEntities(baseEntities.filter((id) => !excl.has(id)));
    if (entities.length > 0) {
      const hemi =
        !domains.hasMixedHemispheres &&
        (domains.requestedHemisphere === 'L' || domains.requestedHemisphere === 'R')
          ? domains.requestedHemisphere
          : 'both';
      steps.push({
        action: 'focus',
        entities,
        hemisphere: hemi,
        camera: matchedCamera,
        keepCortex: !entities.every((id) => id === 'layer.cortex') || true,
      });
      summaryParts.push(`Focused ${entities.join(', ')}${hemi !== 'both' ? ` (${hemi} only)` : ''}`);
    }
  }

  // 2. Add
  if (domains.add) {
    const entities = clampEntities(domains.addEntityIds);
    if (entities.length > 0) {
      const hemi =
        !domains.hasMixedHemispheres &&
        (domains.requestedHemisphere === 'L' || domains.requestedHemisphere === 'R')
          ? domains.requestedHemisphere
          : 'keep';
      steps.push({ action: 'add', entities, hemisphere: hemi });
      summaryParts.push(`Added ${entities.join(', ')}`);
    }
  }

  // 3. Hide
  if (domains.hide) {
    const entities = clampEntities(domains.hideEntityIds);
    if (entities.length > 0) {
      steps.push({ action: 'hide', entities });
      summaryParts.push(`Hid ${entities.join(', ')}`);
    }
  }

  // 4. Hemisphere adjustments (global, entity, mixed, or side-hide)
  if (domains.hemisphere) {
    if (Array.isArray(domains.sideHideAsHemisphere) && domains.sideHideAsHemisphere.length > 0) {
      for (const item of domains.sideHideAsHemisphere) {
        if (!hasValidEntity(item?.entityId)) continue;
        steps.push({
          action: 'hemisphere',
          scope: 'entity',
          entities: [item.entityId],
          side: item.keepSide,
        });
        summaryParts.push(`Kept ${item.keepSide} hemisphere for ${item.entityId}`);
      }
    } else if (domains.hasMixedHemispheres) {
      const bySide = { L: [], R: [], both: [] };
      for (const [id, side] of Object.entries(domains.perEntityHemispheres ?? {})) {
        if (hasValidEntity(id) && bySide[side]) bySide[side].push(id);
      }
      for (const side of ['L', 'R', 'both']) {
        const list = clampEntities(bySide[side]);
        if (list.length > 0) {
          steps.push({ action: 'hemisphere', scope: 'entity', entities: list, side });
          summaryParts.push(`Set ${list.join(', ')} to ${side === 'both' ? 'L+R' : side}`);
        }
      }
    } else if (domains.globalHemisphereSide && !domains.focus && !domains.add) {
      steps.push({
        action: 'hemisphere',
        scope: 'global',
        entities: [],
        side: domains.globalHemisphereSide,
      });
      summaryParts.push(
        `Set global hemispheres to ${domains.globalHemisphereSide === 'both' ? 'L+R' : domains.globalHemisphereSide}`,
      );
    } else if (domains.hemisphereEntityIds?.length > 0 && domains.requestedHemisphere) {
      const entities = clampEntities(domains.hemisphereEntityIds);
      if (entities.length > 0) {
        steps.push({
          action: 'hemisphere',
          scope: 'entity',
          entities,
          side: domains.requestedHemisphere,
        });
        summaryParts.push(
          `Set ${entities.join(', ')} to ${domains.requestedHemisphere === 'both' ? 'L+R' : domains.requestedHemisphere}`,
        );
      }
    }
  }

  // 5. Camera (when not already folded into focus/focus_concept)
  if (matchedCamera && !steps.some((s) => (s.action === 'focus' || s.action === 'focus_concept') && s.camera === matchedCamera)) {
    steps.push({ action: 'camera', preset: matchedCamera });
    summaryParts.push(`Moved camera to ${matchedCamera}`);
  }

  // 6. Cutaway
  if (domains.cutaway && domains.cutawayTarget && typeof domains.cutawayTarget.value === 'number') {
    const position = Math.max(0, Math.min(100, Math.round(domains.cutawayTarget.value)));
    steps.push({ action: 'cutaway', position });
    summaryParts.push(`Set cutaway to ${position}%`);
  }

  // 7. Material opacity
  if (domains.material && domains.materialTarget) {
    const rawOpacity =
      domains.materialTarget.kind === 'exact'
        ? domains.materialTarget.value
        : domains.materialTarget.suggested;
    if (typeof rawOpacity === 'number' && Number.isFinite(rawOpacity)) {
      const tissueOpacity = Number(Math.max(0, Math.min(1, rawOpacity)).toFixed(4));
      steps.push({ action: 'material', tissueOpacity });
      summaryParts.push(`Set cortical opacity to ${tissueOpacity}`);
    }
  }

  // 8. Playback
  if (domains.playback) {
    const pb = parsePlaybackIntent(text, snapshot);
    steps.push(pb);
    summaryParts.push(
      `Playback ${pb.playing ? 'playing' : 'paused'} at speed ${pb.speed}${pb.settled ? ' (settled)' : ''}`,
    );
  }

  // 9. Fibre filter
  if (domains.filter) {
    if (domains.wantsResetFilter) {
      steps.push({ action: 'filter_custom', mode: 'all', setA: [], setB: [] });
      summaryParts.push('Cleared fibre filter (all fibres)');
    } else if (domains.explicitFilterPresets?.length > 0 && !domains.wantsCustomFilter) {
      const preset = domains.explicitFilterPresets[0];
      steps.push({ action: 'filter_preset', preset });
      summaryParts.push(`Applied fibre filter preset ${preset}`);
    } else if (domains.wantsCustomFilter && domains.filterEndpointIds?.length > 0) {
      const endpoints = clampEntities(domains.filterEndpointIds);
      const mode = domains.filterModeHint || 'touches-any';
      steps.push({
        action: 'filter_custom',
        mode,
        setA: endpoints,
        setB: mode === 'connects-between' && endpoints.length >= 2 ? [endpoints[1]] : [],
      });
      summaryParts.push(`Filtered fibres (${mode})`);
    } else if (domains.explicitFilterPresets?.length > 0) {
      const preset = domains.explicitFilterPresets[0];
      steps.push({ action: 'filter_preset', preset });
      summaryParts.push(`Applied fibre filter preset ${preset}`);
    }
  }

  // 10. Selection
  if (domains.select) {
    if (domains.wantsClearSelection) {
      steps.push({ action: 'select', selected: null, emphasized: [], strength: 0 });
      summaryParts.push('Cleared selection');
    } else {
      const selEntities = clampEntities(domains.selectEntityIds);
      if (selEntities.length > 0) {
        steps.push({
          action: 'select',
          selected: selEntities[0],
          emphasized: selEntities.slice(1),
          strength: 1,
        });
        summaryParts.push(`Selected ${selEntities[0]}`);
      }
    }
  }

  // 11. Turntable (only outside Atlas explore mode)
  if (domains.turntable && snapshot?.controlPolicy?.mode !== 'explore') {
    const tt = parseTurntableIntent(text);
    steps.push(tt);
    summaryParts.push(`Set turntable speed to ${tt.speedDegPerSec} deg/s`);
  }

  if (steps.length === 0) {
    const reason =
      `Built-in instant mode could not match a supported view action for "${text.slice(0, 80)}". ${FALLBACK_EXAMPLES}`;
    return {
      intent: { action: 'clarify', reason },
      explanation: `${DETERMINISTIC_VIEW_PREFIX} ${reason}${caveatSuffix}`,
    };
  }

  const intent =
    steps.length === 1
      ? steps[0]
      : { action: 'compound', steps: steps.slice(0, MAX_COMPOUND_STEPS) };
  const explanation = `${DETERMINISTIC_VIEW_PREFIX} ${summaryParts.slice(0, MAX_COMPOUND_STEPS).join('; ')}.${caveatSuffix}`;
  return { intent, explanation };
}

/**
 * Generates an instant, grounded plain-text summary of the active canonical
 * Atlas view without running any LLM.
 *
 * @param {{ snapshot?: object, catalog?: object, grounding?: object, fidelityIds?: string[], question?: string }} [context]
 * @returns {string}
 */
export function buildDeterministicExplanation({
  snapshot,
  catalog,
  grounding,
  fidelityIds,
  question = '',
  viewOutcome = null,
  lessonContext = null,
} = {}) {
  if (!snapshot) {
    return `${DETERMINISTIC_EXPLAIN_PREFIX} No active view snapshot is currently available.`;
  }

  const activeCatalog = catalog ?? grounding?.catalog ?? null;
  const activeGrounding = resolveGrounding(grounding, activeCatalog);
  const lines = [DETERMINISTIC_EXPLAIN_PREFIX];

  if (viewOutcome && typeof viewOutcome === 'object') {
    if (viewOutcome.status === 'clarify') {
      const reason =
        viewOutcome.clarificationReason ||
        'I could not unambiguously match that request to the current Atlas catalog, so the view stayed unchanged.';
      const suggestions = Array.isArray(viewOutcome.suggestedOptions) && viewOutcome.suggestedOptions.length > 0
        ? viewOutcome.suggestedOptions
        : [];
      lines.push('', reason);
      if (suggestions.length > 0) {
        lines.push(`Which would you like to view next? You can reply with: ${suggestions.join(' · ')}.`);
      } else {
        lines.push('Which structure, hemisphere, or view would you like to inspect next?');
      }
    } else if (viewOutcome.status === 'applied') {
      const summary =
        typeof viewOutcome.summary === 'string' && viewOutcome.summary.trim()
          ? viewOutcome.summary.trim().replace(/^\[Built-in instant mode · no local AI model\]\s*/i, '')
          : `Updated the 3D view (${viewOutcome.commandCount ?? 0} command${viewOutcome.commandCount === 1 ? '' : 's'}).`;
      lines.push('', `View updated: ${summary}`);
    } else if (viewOutcome.status === 'ambiguous-draft') {
      const reason =
        viewOutcome.clarificationReason ||
        'This request could not be matched directly to the current Atlas catalog, so the closest grounded view was kept as a best-effort draft.';
      lines.push('', `Best-effort draft note: ${reason}`);
      lines.push('Use Edit slide to focus on a supported visual-system structure, hemisphere, or pathway.');
    } else if (viewOutcome.status === 'already_satisfied') {
      lines.push('', 'The 3D view already matches your request.');
    }
  }

  if (lessonContext && typeof lessonContext === 'object' && lessonContext.sceneTitle) {
    const pos = Number.isInteger(lessonContext.activeSceneIndex) && lessonContext.activeSceneIndex >= 0
      ? `Scene ${lessonContext.activeSceneIndex + 1}`
      : 'Overview';
    lines.push('', `Active lesson: ${lessonContext.title || 'Lesson'} (${pos} — ${lessonContext.sceneTitle}).`);
  }

  const trimmedQuestion = typeof question === 'string' ? question.trim() : '';
  if (trimmedQuestion && activeCatalog && typeof activeCatalog === 'object') {
    const entitiesById = activeCatalog.entitiesById ?? {};
    const matchedEntities = resolveAtlasVocabulary(trimmedQuestion, {
      snapshot,
      catalog: activeCatalog,
      grounding: activeGrounding,
      includeDefaultFallback: false,
    })
      .filter((entry) => ownGet(entitiesById, entry.id))
      .slice(0, 6);
    const caveats = resolveConceptCaveats(trimmedQuestion, activeGrounding);
    if (matchedEntities.length > 0 || caveats.length > 0) {
      lines.push('', 'Matching atlas catalog structures:');
      for (const entry of matchedEntities) {
        const aliases = Array.isArray(entry.aliases) ? entry.aliases.slice(0, 3) : [];
        const aliasText = aliases.length > 0 ? ` (aliases: ${aliases.join(', ')})` : '';
        const statusText = describeEntityVisibilityStatus(entry.id, snapshot, activeCatalog);
        lines.push(`- ${entry.id}: ${entry.label}${aliasText} — ${statusText}`);
      }
      for (const caveat of caveats) {
        lines.push(`Note: ${caveat}.`);
      }
    }
  }

  const stateSummary = describeAtlasScene(snapshot, activeGrounding ?? activeCatalog, {
    fidelityIds,
    compact: false,
  });
  if (stateSummary) {
    lines.push('', stateSummary);
  }

  return lines.join('\n');
}

/**
 * Returns an LLM-shaped adapter (`{ generateStructured, chat }`) backed purely
 * by `planDeterministicViewIntent` and `buildDeterministicExplanation`.
 */
export function createDeterministicAssistantLlm({
  getSnapshot = () => null,
  getCatalog = () => null,
  getGrounding = null,
  getFidelityIds = () => [],
} = {}) {
  return Object.freeze({
    isDeterministic: true,
    async generateStructured(messages, _schema, options = {}) {
      if (options?.signal?.aborted) {
        throw createAbortError('Deterministic planning was aborted.');
      }
      const list = Array.isArray(messages) ? messages : [];
      const isRetryFeedback = (content) =>
        /^(?:Your previous output|Validation rejected your command plan)|ASSISTANT_PLAN_NO_EFFECT|did not change the current view/i.test(
          String(content ?? '').trim(),
        );
      const userMessages = list.filter((m) => m?.role === 'user');
      const lastUser = userMessages.at(-1);
      const requestUser =
        [...userMessages].reverse().find((m) => !isRetryFeedback(m?.content)) ?? lastUser;
      const isNoEffectRetry = Boolean(
        lastUser &&
          lastUser !== requestUser &&
          /ASSISTANT_PLAN_NO_EFFECT|did not change the current view/i.test(
            String(lastUser.content ?? ''),
          ),
      );

      const payload = isNoEffectRetry
        ? {
            intent: { action: 'already_satisfied', reason: 'The view already matches your request.' },
            explanation: `${DETERMINISTIC_VIEW_PREFIX} The view already matches your request.`,
          }
        : planDeterministicViewIntent(String(requestUser?.content ?? ''), {
            snapshot: getSnapshot(),
            catalog: getCatalog(),
            grounding: typeof getGrounding === 'function' ? getGrounding() : undefined,
          });

      return {
        value: payload,
        rawText: JSON.stringify(payload),
        metrics: {
          modelId: DETERMINISTIC_MODEL_ID,
          requestedExecutionMode: 'deterministic',
          resolvedDevice: 'deterministic',
          wasmVariant: null,
          totalMs: 0,
        },
      };
    },

    async *chat(messages, options = {}) {
      if (options?.signal?.aborted) {
        throw createAbortError('Deterministic explanation was aborted.');
      }
      const list = Array.isArray(messages) ? messages : [];
      const lastUser = [...list].reverse().find((m) => m?.role === 'user');
      const text = buildDeterministicExplanation({
        snapshot: options?.snapshot ?? getSnapshot(),
        catalog: getCatalog(),
        grounding: typeof getGrounding === 'function' ? getGrounding() : undefined,
        fidelityIds: typeof getFidelityIds === 'function' ? getFidelityIds() : [],
        question: String(lastUser?.content ?? ''),
        viewOutcome: options?.viewOutcome ?? null,
        lessonContext: options?.lessonContext ?? null,
      });
      const outChunk = { delta: text, done: false };
      if (typeof options?.onChunk === 'function') options.onChunk(outChunk);
      yield outChunk;
      const doneChunk = {
        delta: '',
        done: true,
        metrics: {
          modelId: DETERMINISTIC_MODEL_ID,
          requestedExecutionMode: 'deterministic',
          resolvedDevice: 'deterministic',
          wasmVariant: null,
          totalMs: 0,
        },
      };
      if (typeof options?.onChunk === 'function') options.onChunk(doneChunk);
      yield doneChunk;
    },
  });
}
