/**
 * Grounded canonical scene projection for both the read-only explainer and
 * compact CommandAgent state summaries.
 *
 * Uses `entityEffectiveHemispheres` from `../shared/utils.js` and
 * `sampleChronometricCascade` from `../ui/chronometric-cascade.js` as the
 * single sources of truth for hemisphere ANDing and cascade stage positions.
 *
 * Pure JS only: zero dynamic code execution, zero DOM/browser globals,
 * zero browser storage, zero 3D or inference-engine imports.
 */

import { entityEffectiveHemispheres, ownGet } from '../shared/utils.js';
import { sampleChronometricCascade } from '../ui/chronometric-cascade.js';

const MAX_DETAILED_REGIONS = 20;
const REGION_GROUP_THRESHOLD = 8;
const TRACT_GROUP_THRESHOLD = 4;
const MAX_GROUPED_REGION_LABELS = 16;

function resolveCatalog(groundingOrCatalog) {
  if (!groundingOrCatalog || typeof groundingOrCatalog !== 'object') return null;
  if (groundingOrCatalog.catalog && typeof groundingOrCatalog.catalog === 'object') {
    return groundingOrCatalog.catalog;
  }
  return groundingOrCatalog;
}

function formatVec3(vec) {
  if (!Array.isArray(vec) || vec.length !== 3) return 'unknown';
  const nums = vec.map((n) =>
    typeof n === 'number' && Number.isFinite(n) ? Number(n.toFixed(1)) : '?',
  );
  return `[${nums.join(', ')}]`;
}

function formatHemiPair(L, R) {
  if (L && R) return 'L+R';
  if (L) return 'L only';
  if (R) return 'R only';
  return 'none (hidden by hemisphere filter)';
}

function computeEffectiveHemispheres(snapshot, entity) {
  if (!entity || typeof entity !== 'object') {
    const gL = snapshot?.hemispheres?.global?.L !== false;
    const gR = snapshot?.hemispheres?.global?.R !== false;
    return { L: gL, R: gR, any: gL || gR };
  }
  const g = snapshot?.hemispheres?.global;
  if (typeof g?.L === 'boolean' && typeof g?.R === 'boolean') {
    return entityEffectiveHemispheres(snapshot, entity);
  }
  if (entity.hemisphereMode === 'none') {
    return { L: true, R: true, any: true };
  }
  const gL = g?.L !== false;
  const gR = g?.R !== false;
  if (entity.hemisphereMode === 'global') {
    return { L: gL, R: gR, any: gL || gR };
  }
  const local = entity.id ? ownGet(snapshot?.hemispheres?.entities, entity.id) : undefined;
  const L = gL && (local ? local.L !== false : true);
  const R = gR && (local ? local.R !== false : true);
  return { L, R, any: L || R };
}

function formatEntityEffectiveHemisphereLabel(snapshot, entity) {
  if (entity?.hemisphereMode === 'none') return 'N/A (non-hemispheric)';
  const eff = computeEffectiveHemispheres(snapshot, entity);
  return formatHemiPair(eff.L, eff.R);
}

function formatFidelityBrief(record) {
  if (!record || typeof record !== 'object') return null;
  const geom = Array.isArray(record.geometry?.statuses)
    ? record.geometry.statuses.join('/')
    : 'unspecified';
  const act = Array.isArray(record.activity?.statuses)
    ? record.activity.statuses.join('/')
    : 'none';
  const dir = record.activity?.direction ?? 'none';
  const actPart = act === 'none' ? 'activity: none' : `activity: ${act} (${dir})`;
  return `geometry: ${geom}; ${actPart}`;
}

/**
 * Formats the authoritative repository honesty disclosure for a fidelity record.
 *
 * @param {string} fidelityId
 * @param {object | undefined} record
 * @param {{ hasSwmBoost?: boolean }} [options]
 * @returns {string | null}
 */
export function formatFidelityCaveat(fidelityId, record, { hasSwmBoost = false } = {}) {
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
 * Describes whether a specific entity is truly visible in `snapshot`, accounting
 * for both `snapshot.visibility.entities` and effective hemisphere filtering.
 *
 * @param {string} entityId
 * @param {object} snapshot
 * @param {object} catalogOrGrounding
 * @returns {string}
 */
export function describeEntityVisibilityStatus(entityId, snapshot, catalogOrGrounding) {
  const visibleIds = Array.isArray(snapshot?.visibility?.entities)
    ? snapshot.visibility.entities
    : [];
  if (!visibleIds.includes(entityId)) {
    return 'currently hidden in this view';
  }
  const catalog = resolveCatalog(catalogOrGrounding);
  const entity = ownGet(catalog?.entitiesById, entityId);
  if (!entity || entity.hemisphereMode === 'none') {
    return 'currently visible';
  }
  const eff = computeEffectiveHemispheres(snapshot, entity);
  if (!eff.any) {
    return 'enabled in visibility list, but currently hidden by hemisphere filter';
  }
  if (eff.L && eff.R) return 'currently visible (L+R)';
  if (eff.L) return 'currently visible (L only)';
  return 'currently visible (R only)';
}

function partitionVisibilityByEffectiveHemisphere(snapshot, catalog) {
  const visibleIds = Array.isArray(snapshot?.visibility?.entities)
    ? snapshot.visibility.entities
    : [];
  const entitiesById = catalog?.entitiesById ?? {};
  const rendered = [];
  const hemiFilteredOut = [];

  for (const id of visibleIds) {
    const entity = ownGet(entitiesById, id);
    if (entity && entity.hemisphereMode !== 'none') {
      const eff = computeEffectiveHemispheres(snapshot, entity);
      if (!eff.any) {
        hemiFilteredOut.push({ id, entity, eff });
        continue;
      }
      rendered.push({ id, entity, eff });
    } else {
      const eff = entity
        ? { L: true, R: true, any: true }
        : computeEffectiveHemispheres(snapshot, null);
      if (!entity && !eff.any) {
        hemiFilteredOut.push({ id, entity: null, eff });
        continue;
      }
      rendered.push({ id, entity: entity ?? null, eff });
    }
  }

  return { visibleIds, rendered, hemiFilteredOut };
}

function describeCompactAtlasScene(snapshot, catalog) {
  if (!snapshot || typeof snapshot !== 'object') return '';
  const { rendered, hemiFilteredOut } = partitionVisibilityByEffectiveHemisphere(snapshot, catalog);
  const renderedIds = rendered.map((entry) => entry.id);
  const hiddenIds = hemiFilteredOut.map((entry) => entry.id);
  const cutawayPos =
    typeof snapshot.cutaway?.position === 'number' ? snapshot.cutaway.position : 0;
  const tissue =
    typeof snapshot.material?.tissueOpacity === 'number'
      ? Number(snapshot.material.tissueOpacity.toFixed(2))
      : 0.16;
  const gL = snapshot.hemispheres?.global?.L !== false ? 'on' : 'off';
  const gR = snapshot.hemispheres?.global?.R !== false ? 'on' : 'off';
  const mode = snapshot.controlPolicy?.mode ?? 'explore';
  const playing = snapshot.playback?.playing;
  const speed = snapshot.playback?.speed;
  const settled = snapshot.playback?.settled;
  const playbackBrief =
    typeof playing === 'boolean'
      ? `${playing ? 'playing' : 'paused'}${typeof speed === 'number' ? `@${speed}` : ''}${settled ? '/settled' : ''}`
      : 'unknown';

  const ff = snapshot.fibreFilter;
  const filterBrief =
    ff && (ff.preset || ff.mode !== 'all')
      ? `filter=${ff.preset ?? ff.mode}`
      : 'filter=none';

  const lines = [
    `Current view: ${renderedIds.length} visible, cutaway=${cutawayPos} (0..100), tissueOpacity=${tissue}, playback=${playbackBrief}, L=${gL}, R=${gR}, ${filterBrief}, mode=${mode}.`,
  ];

  if (renderedIds.length > 0 && renderedIds.length <= 12) {
    lines.push(`Visible IDs: ${renderedIds.join(', ')}.`);
  }

  if (hiddenIds.length > 0) {
    const shownHidden = hiddenIds.slice(0, 8);
    const hiddenMore = hiddenIds.length > 8 ? `, +${hiddenIds.length - 8} more` : '';
    lines.push(
      `Enabled but hidden by hemisphere filter (${hiddenIds.length}): ${shownHidden.join(', ')}${hiddenMore}.`,
    );
  }

  const renderedById = new Map(rendered.map((entry) => [entry.id, entry]));
  const overrides = [];
  for (const [id, hemi] of Object.entries(snapshot.hemispheres?.entities ?? {})) {
    const entry = renderedById.get(id);
    if (!entry || !entry.entity || entry.entity.hemisphereMode !== 'bilateral') continue;
    if (hemi?.L === false || hemi?.R === false) {
      overrides.push(`${id}=${formatHemiPair(entry.eff.L, entry.eff.R)}`);
    }
  }
  if (overrides.length > 0) {
    const shownOverrides = overrides.slice(0, 8);
    const overrideMore = overrides.length > 8 ? `, +${overrides.length - 8} more` : '';
    lines.push(`Entity hemisphere overrides: ${shownOverrides.join(', ')}${overrideMore}.`);
  }

  return lines.join('\n');
}

/**
 * Projects a canonical Atlas viewer snapshot + catalog/grounding metadata into
 * plain text for either the grounded explainer (`compact: false`) or the
 * CommandAgent planner (`compact: true`).
 *
 * @param {object} snapshot
 * @param {object} groundingOrCatalog
 * @param {{ fidelityIds?: string[], compact?: boolean }} [options]
 * @returns {string}
 */
export function describeAtlasScene(
  snapshot,
  groundingOrCatalog,
  { fidelityIds, compact = false } = {},
) {
  const catalog = resolveCatalog(groundingOrCatalog);
  if (compact) {
    return describeCompactAtlasScene(snapshot, catalog);
  }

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
  const globalPair = formatHemiPair(globalHemi.L !== false, globalHemi.R !== false);
  lines.push(
    `Global hemispheres: L=${globalHemi.L !== false ? 'on' : 'off'}, R=${globalHemi.R !== false ? 'on' : 'off'}`,
  );

  // Selection IDs (keep selected/emphasized entities expanded even in large views)
  const selectedId = snapshot?.selection?.selected ?? null;
  const emphasizedBaseSet = new Set(
    (Array.isArray(snapshot?.selection?.emphasized) ? snapshot.selection.emphasized : [])
      .map((ref) => (typeof ref === 'string' ? ref.split(':')[0] : ''))
      .filter(Boolean),
  );

  // Visible entities & effective hemispheres (partitioned before counting/listing/grouping)
  const { visibleIds, rendered, hemiFilteredOut } = partitionVisibilityByEffectiveHemisphere(
    snapshot,
    catalog,
  );
  const referencedFidelityIds = new Set();

  if (visibleIds.length === 0) {
    lines.push('Visible entities: none');
  } else {
    const primaryLines = [];
    const tractEntries = [];
    const regionEntries = [];

    for (const { id, entity } of rendered) {
      const label = entity?.label ?? id;
      const effHemi = entity
        ? formatEntityEffectiveHemisphereLabel(snapshot, entity)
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

    if (rendered.length === 0) {
      lines.push('Visible entities (0 total): none');
    } else {
      lines.push(`Visible entities (${rendered.length} total):`);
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

    if (hemiFilteredOut.length > 0) {
      lines.push(`Enabled but hidden by hemisphere filter (${hemiFilteredOut.length}):`);
      for (const { id, entity } of hemiFilteredOut) {
        const fidId = entity?.fidelity;
        if (fidId) referencedFidelityIds.add(fidId);
      }
      for (const { id, entity } of hemiFilteredOut.slice(0, MAX_DETAILED_REGIONS)) {
        const label = entity?.label ?? id;
        lines.push(`- ${id} (${label}) | hemispheres: none (hidden by hemisphere filter)`);
      }
      if (hemiFilteredOut.length > MAX_DETAILED_REGIONS) {
        lines.push(
          `- ... and ${hemiFilteredOut.length - MAX_DETAILED_REGIONS} more enabled entities hidden by hemisphere filter.`,
        );
      }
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
    const selId = sel.selected ?? null;
    const selectedEntity = selId ? ownGet(entitiesById, selId) : undefined;
    const selectedStr = selId
      ? `${selId}${selectedEntity?.label ? ` (${selectedEntity.label})` : ''}`
      : 'none';
    const emphasized = Array.isArray(sel.emphasized) ? sel.emphasized : [];
    const subparts = Array.isArray(sel.subparts) ? sel.subparts : [];
    const strength = typeof sel.strength === 'number' ? sel.strength : undefined;
    if (!selId && emphasized.length === 0 && subparts.length === 0) {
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
  const hasActiveCascade = Boolean(
    snapshot?.annotations?.cascade && typeof snapshot.annotations.cascade === 'object',
  );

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
      const sampledCascade = sampleChronometricCascade(cascade, 0, { active: false });
      const stagePositions = sampledCascade.stagePositions;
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
      const bridgeStr =
        effectiveBridges.length > 0 ? `, active bridges: [${effectiveBridges.join(', ')}]` : '';
      const swmStr = hasSwmBoost
        ? 'modulates layer.swm with a temporary zero-mean temporal envelope boost and no net travel'
        : 'does not modulate layer.swm';
      overlayParts.push(
        `chronometric cascade overlay (${stages.length} stage${stages.length === 1 ? '' : 's'}${rangeStr}${bridgeStr}; illustrative stage ordering; ${swmStr})`,
      );
    }
  }
  if (
    referencedFidelityIds.has('fidelity.lesson-annotations') &&
    !overlayParts.some((p) => p.includes('marker'))
  ) {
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
    const caveat = formatFidelityCaveat(fidId, record, { hasSwmBoost });
    if (caveat) caveatLines.push(`- ${caveat}`);
  }
  caveatLines.push(
    '- Lifecycle vs fidelity: Draft lesson lifecycle status is editorial only and is never a geometry or activity fidelity category.',
  );

  lines.push('Fidelity & honesty caveats:');
  for (const line of caveatLines) lines.push(line);

  return lines.join('\n');
}
