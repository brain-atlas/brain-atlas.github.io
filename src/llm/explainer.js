/**
 * Grounded read-only Atlas state explainer.
 *
 * Summarizes the active canonical Atlas viewer snapshot and catalog fidelity
 * metadata into compact plain text, builds grounded chat prompts that preserve
 * the repository's scientific honesty invariants, and streams plain-text
 * explanations with an explicit AI disclosure label.
 *
 * Zero `eval`/`new Function`, zero DOM/Three.js, zero static runtime imports,
 * and zero persistent storage.
 */

import {
  resolveAtlasVocabulary,
  resolveConceptCaveats,
} from './atlas-assistant.js';

export const AI_DISCLOSURE_LABEL = 'AI-generated · may contain mistakes · unreviewed';

const MAX_QUESTION_CHARS = 2000;
const MAX_DETAILED_REGIONS = 20;
const REGION_GROUP_THRESHOLD = 8;
const TRACT_GROUP_THRESHOLD = 4;
const MAX_GROUPED_REGION_LABELS = 16;

function ownGet(record, key) {
  return record && typeof key === 'string' && Object.hasOwn(record, key) ? record[key] : undefined;
}

function createAbortError(message = 'Explanation streaming was aborted.') {
  const err = new Error(message);
  err.name = 'AbortError';
  return err;
}

function isAbortError(err) {
  if (!err || typeof err !== 'object') return false;
  return (
    err.name === 'AbortError' ||
    err.name === 'InferenceAbortedError' ||
    err.name === 'WllamaAbortError'
  );
}

function formatVec3(vec) {
  if (!Array.isArray(vec) || vec.length !== 3) return 'unknown';
  const nums = vec.map((n) => (typeof n === 'number' && Number.isFinite(n) ? Number(n.toFixed(1)) : '?'));
  return `[${nums.join(', ')}]`;
}

function formatHemiPair(L, R) {
  if (L && R) return 'L+R';
  if (L) return 'L only';
  if (R) return 'R only';
  return 'none (hidden by hemisphere filter)';
}

function effectiveHemispheres(entity, globalHemi, entityHemiMap) {
  const mode = entity?.hemisphereMode;
  if (mode === 'none') return 'N/A (non-hemispheric)';
  const gL = globalHemi?.L !== false;
  const gR = globalHemi?.R !== false;
  if (mode === 'global') return formatHemiPair(gL, gR);
  const per = entity?.id ? ownGet(entityHemiMap, entity.id) : undefined;
  const eL = per ? per.L !== false : true;
  const eR = per ? per.R !== false : true;
  return formatHemiPair(gL && eL, gR && eR);
}

function formatFidelityBrief(record) {
  if (!record || typeof record !== 'object') return null;
  const geom = Array.isArray(record.geometry?.statuses) ? record.geometry.statuses.join('/') : 'unspecified';
  const act = Array.isArray(record.activity?.statuses) ? record.activity.statuses.join('/') : 'none';
  const dir = record.activity?.direction ?? 'none';
  const actPart = act === 'none' ? 'activity: none' : `activity: ${act} (${dir})`;
  return `geometry: ${geom}; ${actPart}`;
}

function explicitHonestyCaveatForFidelity(fidelityId, record, { hasSwmBoost = false } = {}) {
  switch (fidelityId) {
    case 'fidelity.anterior-pathway':
      return 'Anterior eye->chiasm->LGN pathway: schematic geometry with illustrative directed travel (not measured orbital anatomy or measured physiology).';
    case 'fidelity.optic-radiation':
      return 'Optic radiation: data-derived left streamlines, with the displayed right side mirrored at runtime (documented legacy mirroring exception); activity is a modeled illustrative LGN->V1 display model, not measured firing rate.';
    case 'fidelity.association-tracts':
      return 'Named association tracts: data-derived bilateral HCP-1065 streamlines; activity uses modeled stochastic events with a disclosed 50/50 direction assumption (diffusion MRI does not measure axonal polarity or firing rate).';
    case 'fidelity.superficial-white-matter':
      return 'Short-range tractography contours (legacy layer.swm): data-derived contours with undirected zero-mean vibration and no net travel (amplitude maps to local fibre length; not certified superficial white matter or U-fibres, and not measured activity).';
    case 'fidelity.cortex':
      return 'Cortical surface: population-template shell (MNI152NLin2009cAsym) for context only, not an individual brain.';
    case 'fidelity.julich-regions':
      return 'Jülich-Brain v3.0.3 regions: population maximum-probability map shells with no activity model, not individual functional borders.';
    case 'fidelity.chronometric-cascade':
      return hasSwmBoost
        ? 'Chronometric cascade overlay: display-only illustrative stage-timing wave ordering author-declared stage latencies (not measured neural timing, conduction velocity, or unidirectional axonal polarity). During this cascade, short-range contours (layer.swm) receive a temporary global temporal envelope boost while remaining strictly in-place and zero-mean with no net travel.'
        : 'Chronometric cascade overlay: display-only illustrative stage-timing wave ordering author-declared stage latencies (not measured neural timing, conduction velocity, or unidirectional axonal polarity).';
    case 'fidelity.lesson-annotations':
      return 'Lesson overlays and markers: author-placed schematic MNI teaching approximations (not patient lesion masks, subject fMRI maps, or individual parcellations) with no activity model.';
    case 'fidelity.lesson-demos':
      return 'Interactive 2D lesson demos: schematic pedagogical widgets with illustrative readouts, not measured patient or physiological recordings.';
    default: {
      if (!record) return null;
      const firstMaterial = Array.isArray(record.limitations)
        ? record.limitations.find((l) => l?.material && l?.summary)?.summary
        : null;
      const brief = formatFidelityBrief(record);
      return `${fidelityId}: ${brief}${firstMaterial ? ` — ${firstMaterial}` : ''}`;
    }
  }
}

/**
 * Produces a compact, read-only plain-text summary of the current Atlas viewer
 * state and relevant scientific fidelity caveats.
 *
 * @param {{ snapshot?: object, catalog?: object, fidelityIds?: string[] }} [context]
 * @returns {string}
 */
export function summarizeGroundedAtlasState({ snapshot, catalog, fidelityIds } = {}) {
  const lines = [];
  const entitiesById = catalog?.entitiesById ?? {};
  const fidelityById = catalog?.fidelityById ?? {};
  const presetsById = catalog?.fibreFilterPresetsById ?? {};

  // Workspace / visual / control policy
  const visualId = snapshot?.visual?.id ?? 'atlas';
  const layout = snapshot?.visual?.layout ?? 'unknown';
  const controlMode = snapshot?.controlPolicy?.mode ?? 'unknown';
  lines.push(`Workspace: visual=${visualId}, layout=${layout}, controls=${controlMode}`);
  if (typeof snapshot?.lessonStatus === 'string' && snapshot.lessonStatus) {
    lines.push(
      `Lesson lifecycle status: ${snapshot.lessonStatus} (editorial lifecycle only; Draft is NOT a geometry or activity fidelity category)`,
    );
  }

  // Camera
  const camPos = formatVec3(snapshot?.camera?.position);
  const camTarget = formatVec3(snapshot?.camera?.target);
  lines.push(`Camera: position=${camPos}, target=${camTarget}`);

  // Cutaway, material, playback, turntable
  const cutawayPos =
    typeof snapshot?.cutaway?.position === 'number' ? `${snapshot.cutaway.position}%` : 'unknown';
  const tissueOpacity =
    typeof snapshot?.material?.tissueOpacity === 'number'
      ? Number(snapshot.material.tissueOpacity.toFixed(2))
      : 'unknown';
  const playing = snapshot?.playback?.playing;
  const speed = snapshot?.playback?.speed;
  const settled = snapshot?.playback?.settled;
  const playbackStr =
    typeof playing === 'boolean'
      ? `${playing ? 'playing' : 'paused'}${typeof speed === 'number' ? `, speed=${speed}` : ''}${typeof settled === 'boolean' ? `, settled=${settled}` : ''}`
      : 'unknown';
  const turntableSpeed =
    typeof snapshot?.turntable?.speedDegPerSec === 'number'
      ? snapshot.turntable.speedDegPerSec === 0
        ? 'off'
        : `${snapshot.turntable.speedDegPerSec} deg/s`
      : 'unknown';
  lines.push(
    `Display: cutaway=${cutawayPos}, tissueOpacity=${tissueOpacity}, playback=(${playbackStr}), turntable=${turntableSpeed}`,
  );

  // Hemispheres
  const globalHemi = snapshot?.hemispheres?.global ?? { L: true, R: true };
  const entityHemiMap = snapshot?.hemispheres?.entities ?? {};
  const globalPair = formatHemiPair(globalHemi.L !== false, globalHemi.R !== false);
  lines.push(
    `Global hemispheres: L=${globalHemi.L !== false ? 'on' : 'off'}, R=${globalHemi.R !== false ? 'on' : 'off'}`,
  );

  // Selection IDs (used to keep selected/emphasized entities expanded even in large views)
  const selectedId = snapshot?.selection?.selected ?? null;
  const emphasizedBaseSet = new Set(
    (Array.isArray(snapshot?.selection?.emphasized) ? snapshot.selection.emphasized : [])
      .map((ref) => (typeof ref === 'string' ? ref.split(':')[0] : ''))
      .filter(Boolean),
  );

  // Visible entities & effective hemispheres
  const visibleIds = Array.isArray(snapshot?.visibility?.entities)
    ? snapshot.visibility.entities
    : [];
  const referencedFidelityIds = new Set();

  if (visibleIds.length === 0) {
    lines.push('Visible entities: none');
  } else {
    const primaryLines = [];
    const tractEntries = [];
    const regionEntries = [];

    for (const id of visibleIds) {
      const entity = ownGet(entitiesById, id);
      const label = entity?.label ?? id;
      const effHemi = entity
        ? effectiveHemispheres(entity, globalHemi, entityHemiMap)
        : globalPair;
      const fidId = entity?.fidelity;
      if (fidId) referencedFidelityIds.add(fidId);
      const isFocused = id === selectedId || emphasizedBaseSet.has(id);
      const itemText = `- ${id} (${label}) | hemispheres: ${effHemi}`;
      if (entity?.type === 'region') {
        regionEntries.push({
          label,
          itemText,
          uniform: !isFocused && effHemi === globalPair && fidId === 'fidelity.julich-regions',
        });
      } else if (entity?.type === 'tract') {
        tractEntries.push({
          label,
          itemText,
          uniform: !isFocused && effHemi === globalPair && fidId === 'fidelity.association-tracts',
        });
      } else {
        primaryLines.push(itemText);
      }
    }

    lines.push(`Visible entities (${visibleIds.length} total):`);
    for (const line of primaryLines) lines.push(line);

    const uniformTracts = tractEntries.filter((entry) => entry.uniform);
    const specialTracts = tractEntries.filter((entry) => !entry.uniform);
    if (uniformTracts.length > TRACT_GROUP_THRESHOLD) {
      lines.push(
        `Visible association tracts (${uniformTracts.length} HCP-1065 bilateral, hemispheres: ${globalPair}, modeled 50/50): ${uniformTracts.map((entry) => entry.label).join(', ')}`,
      );
      for (const entry of specialTracts) lines.push(entry.itemText);
    } else {
      for (const entry of tractEntries) lines.push(entry.itemText);
    }

    const uniformRegions = regionEntries.filter((entry) => entry.uniform);
    const specialRegions = regionEntries.filter((entry) => !entry.uniform);
    if (uniformRegions.length > REGION_GROUP_THRESHOLD) {
      const shownLabels = uniformRegions
        .slice(0, MAX_GROUPED_REGION_LABELS)
        .map((entry) => entry.label)
        .join(', ');
      const rest = uniformRegions.length - MAX_GROUPED_REGION_LABELS;
      const moreSuffix = rest > 0 ? `, ... (+${rest} more)` : '';
      lines.push(
        `Visible regions (${uniformRegions.length} Jülich-Brain v3.0.3 MPM shells, hemispheres: ${globalPair}, no activity): ${shownLabels}${moreSuffix}`,
      );
      for (const entry of specialRegions.slice(0, MAX_DETAILED_REGIONS)) {
        lines.push(entry.itemText);
      }
      if (specialRegions.length > MAX_DETAILED_REGIONS) {
        lines.push(
          `- ... and ${specialRegions.length - MAX_DETAILED_REGIONS} more visible atlas regions.`,
        );
      }
    } else if (regionEntries.length <= MAX_DETAILED_REGIONS) {
      for (const entry of regionEntries) lines.push(entry.itemText);
    } else {
      for (const entry of regionEntries.slice(0, MAX_DETAILED_REGIONS)) {
        lines.push(entry.itemText);
      }
      lines.push(
        `- ... and ${regionEntries.length - MAX_DETAILED_REGIONS} more visible atlas regions (all sharing their catalog hemisphere filter and Jülich-Brain v3.0.3 MPM fidelity).`,
      );
    }
  }

  // Active fibre filter
  const ff = snapshot?.fibreFilter;
  if (ff && typeof ff === 'object') {
    const presetObj = ff.preset ? ownGet(presetsById, ff.preset) : undefined;
    const presetDesc = ff.preset
      ? `${ff.preset}${presetObj?.label ? ` (${presetObj.label})` : ''}`
      : 'none';
    const hasRules = Array.isArray(ff.rules) && ff.rules.length > 0;
    if (ff.mode === 'all' && !ff.preset && !hasRules) {
      lines.push('Fibre filter: inactive (mode=all)');
    } else {
      const parts = [
        `preset=${presetDesc}`,
        `mode=${ff.mode ?? 'all'}`,
        ...(Array.isArray(ff.setA) && ff.setA.length > 0 ? [`setA=[${ff.setA.join(', ')}]`] : []),
        ...(Array.isArray(ff.setB) && ff.setB.length > 0 ? [`setB=[${ff.setB.join(', ')}]`] : []),
        ...(ff.display ? [`display=${ff.display}`] : []),
        ...(typeof ff.contextOpacity === 'number' ? [`contextOpacity=${ff.contextOpacity}`] : []),
        ...(hasRules ? [`combine=${ff.combine ?? 'or'}`, `rules=${ff.rules.length}`] : []),
      ];
      lines.push(`Fibre filter: ${parts.join(', ')}`);
    }
  } else {
    lines.push('Fibre filter: none');
  }

  // Selection
  const sel = snapshot?.selection;
  if (sel && typeof sel === 'object') {
    const selectedId = sel.selected ?? null;
    const selectedEntity = selectedId ? ownGet(entitiesById, selectedId) : undefined;
    const selectedStr = selectedId
      ? `${selectedId}${selectedEntity?.label ? ` (${selectedEntity.label})` : ''}`
      : 'none';
    const emphasized = Array.isArray(sel.emphasized) ? sel.emphasized : [];
    const subparts = Array.isArray(sel.subparts) ? sel.subparts : [];
    const strength = typeof sel.strength === 'number' ? sel.strength : undefined;
    if (!selectedId && emphasized.length === 0 && subparts.length === 0) {
      lines.push('Selection: none');
    } else {
      const parts = [`selected=${selectedStr}`];
      if (emphasized.length > 0) parts.push(`emphasized=[${emphasized.join(', ')}]`);
      if (subparts.length > 0) parts.push(`subparts=[${subparts.join(', ')}]`);
      if (strength !== undefined) parts.push(`strength=${strength}`);
      lines.push(`Selection: ${parts.join(', ')}`);
    }
  } else {
    lines.push('Selection: none');
  }

  // Grounded scientific fidelity & honesty caveats
  const isExploreMode = snapshot?.controlPolicy?.mode === 'explore';
  const hasActiveCascade = Boolean(snapshot?.annotations?.cascade && typeof snapshot.annotations.cascade === 'object');

  if (Array.isArray(fidelityIds)) {
    for (const fidId of fidelityIds) {
      if (typeof fidId !== 'string' || !ownGet(fidelityById, fidId)) continue;
      if (fidId === 'fidelity.lesson-demos' && isExploreMode) continue;
      if (fidId === 'fidelity.chronometric-cascade' && !hasActiveCascade) continue;
      referencedFidelityIds.add(fidId);
    }
  }

  // Active structured overlays / annotations (never interpolate untrusted prose)
  const overlayParts = [];
  let hasSwmBoost = false;
  const annotations = snapshot?.annotations;
  if (annotations && typeof annotations === 'object') {
    const markers = Array.isArray(annotations.markers) ? annotations.markers : [];
    if (markers.length > 0) {
      referencedFidelityIds.add('fidelity.lesson-annotations');
      const kindCounts = new Map();
      for (const m of markers) {
        const k =
          m?.kind === 'locus' ||
          m?.kind === 'lesion' ||
          m?.kind === 'landmark' ||
          m?.kind === 'sulcus'
            ? m.kind
            : 'marker';
        kindCounts.set(k, (kindCounts.get(k) ?? 0) + 1);
      }
      const kindDesc = [...kindCounts.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, n]) => `${n} ${k}`)
        .join(', ');
      overlayParts.push(`schematic markers (${markers.length}: ${kindDesc})`);
    }
    const labels = Array.isArray(annotations.labels) ? annotations.labels : [];
    if (labels.length > 0) {
      overlayParts.push(`author label pins (${labels.length})`);
    }
    const cascade = annotations.cascade;
    if (cascade && typeof cascade === 'object') {
      referencedFidelityIds.add('fidelity.chronometric-cascade');
      const stages = Array.isArray(cascade.stages) ? cascade.stages : [];
      const latencies = stages
        .map((s) => s?.atMs)
        .filter((t) => typeof t === 'number' && Number.isFinite(t));
      const rangeStr =
        latencies.length > 0
          ? `, declared span ${Math.min(...latencies)}–${Math.max(...latencies)} ms`
          : '';
      const minMs = stages[0]?.atMs;
      const maxMs = stages[stages.length - 1]?.atMs;
      const span =
        typeof minMs === 'number' && typeof maxMs === 'number' && Number.isFinite(minMs) && Number.isFinite(maxMs)
          ? maxMs - minMs
          : 0;
      const stagePositions =
        stages.length >= 2
          ? stages.map((stage, index) => (
            span > 0 && typeof stage?.atMs === 'number' && Number.isFinite(stage.atMs)
              ? 0.08 + 0.8 * ((stage.atMs - minMs) / span)
              : 0.08 + 0.8 * (index / (stages.length - 1))
          ))
          : [];
      const targetSet = new Set();
      const effectiveBridgeSet = new Set();
      for (let i = 0; i < stages.length; i += 1) {
        const stage = stages[i];
        if (Array.isArray(stage?.targets)) {
          for (const targetId of stage.targets) {
            if (typeof targetId === 'string' && targetId) targetSet.add(targetId);
          }
        }
        const hasPositiveInterval =
          i < stages.length - 1 &&
          stagePositions.length === stages.length &&
          stagePositions[i + 1] - stagePositions[i] > 0;
        if (hasPositiveInterval && Array.isArray(stage?.bridges)) {
          for (const bridgeId of stage.bridges) {
            if (typeof bridgeId === 'string' && bridgeId) effectiveBridgeSet.add(bridgeId);
          }
        }
      }
      const effectiveBridges = [...effectiveBridgeSet];
      hasSwmBoost = targetSet.has('layer.swm') || effectiveBridgeSet.has('layer.swm');
      const bridgeStr = effectiveBridges.length > 0 ? `, active bridges: [${effectiveBridges.join(', ')}]` : '';
      const swmStr = hasSwmBoost
        ? 'modulates layer.swm with a temporary zero-mean temporal envelope boost and no net travel'
        : 'does not modulate layer.swm';
      overlayParts.push(
        `chronometric cascade overlay (${stages.length} stage${stages.length === 1 ? '' : 's'}${rangeStr}${bridgeStr}; illustrative stage ordering; ${swmStr})`,
      );
    }
  }
  if (referencedFidelityIds.has('fidelity.lesson-annotations') && !overlayParts.some((p) => p.includes('marker'))) {
    overlayParts.push('schematic lesson annotation overlays active');
  }
  if (!isExploreMode && referencedFidelityIds.has('fidelity.lesson-demos')) {
    overlayParts.push('2D interactive lesson demo widget(s)');
  }
  if (overlayParts.length > 0) {
    lines.push(`Active overlays: ${overlayParts.join('; ')}`);
  }

  const caveatLines = [];
  for (const fidId of [...referencedFidelityIds].sort()) {
    const record = ownGet(fidelityById, fidId);
    const caveat = explicitHonestyCaveatForFidelity(fidId, record, { hasSwmBoost });
    if (caveat) caveatLines.push(`- ${caveat}`);
  }
  caveatLines.push(
    '- Lifecycle vs fidelity: Draft lesson lifecycle status is editorial only and is never a geometry or activity fidelity category.',
  );

  lines.push('Fidelity & honesty caveats:');
  for (const line of caveatLines) lines.push(line);

  return lines.join('\n');
}

/**
 * Builds grounded system + user messages for answering a read-only question
 * about the current Atlas state.
 *
 * @param {{ snapshot?: object, catalog?: object, fidelityIds?: string[], question: string }} params
 * @returns {Array<{ role: 'system' | 'user', content: string }>}
 */
export function buildGroundedExplainMessages({ snapshot, catalog, fidelityIds, question } = {}) {
  if (typeof question !== 'string') {
    throw new TypeError('question must be a non-empty string.');
  }
  const trimmed = question.trim();
  if (!trimmed) {
    throw new TypeError('question must be a non-empty string.');
  }
  const boundedQuestion =
    trimmed.length > MAX_QUESTION_CHARS ? trimmed.slice(0, MAX_QUESTION_CHARS) : trimmed;

  const stateSummary = summarizeGroundedAtlasState({ snapshot, catalog, fidelityIds });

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

  if (catalog && typeof catalog === 'object') {
    const entitiesById = catalog.entitiesById ?? {};
    const visibleSet = new Set(
      Array.isArray(snapshot?.visibility?.entities) ? snapshot.visibility.entities : [],
    );
    const matchedEntities = resolveAtlasVocabulary(boundedQuestion, {
      snapshot,
      catalog,
      includeDefaultFallback: false,
    })
      .filter((entry) => ownGet(entitiesById, entry.id))
      .slice(0, 6);
    const caveats = resolveConceptCaveats(boundedQuestion);
    if (matchedEntities.length > 0 || caveats.length > 0) {
      systemParts.push('', '## Matching Atlas Catalog Structures');
      for (const entry of matchedEntities) {
        const aliases = Array.isArray(entry.aliases) ? entry.aliases.slice(0, 3) : [];
        const aliasText = aliases.length > 0 ? ` (aliases: ${aliases.join(', ')})` : '';
        const statusText = visibleSet.has(entry.id)
          ? 'currently visible'
          : 'currently hidden in this view';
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
  { snapshot, catalog, fidelityIds, question, signal, onChunk, maxTokens = 256 } = {},
) {
  if (signal?.aborted) {
    throw createAbortError();
  }
  if (!llm || typeof llm.chat !== 'function') {
    throw new TypeError('llm must provide a chat(messages, options) async iterable method.');
  }

  const messages = buildGroundedExplainMessages({ snapshot, catalog, fidelityIds, question });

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
        throw createAbortError();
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
    if (isAbortError(err) || signal?.aborted) {
      throw createAbortError(err instanceof Error && err.message ? err.message : undefined);
    }
    throw err;
  }

  return {
    text,
    disclosure: AI_DISCLOSURE_LABEL,
    metrics,
  };
}
