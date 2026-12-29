/**
 * Pure, DOM-free transactional multi-slide lesson builder for Brain Atlas.
 *
 * Orchestrates Stage 2 fresh-context slide generation (view planning + grounded
 * prose + incremental live updates) across Create lesson and Insert slides.
 *
 * Hard invariants:
 * - Zero DOM, storage, Three.js, network, or `runtime.js` imports.
 * - Every incremental save carries the last successful write's version
 *   precondition (`expectedUpdatedAt` + `expectedSource`) so concurrent edits
 *   from another tab are never overwritten.
 * - Unified exit path for success, conflict, normal Stop, superseded/forced
 *   rescue, and validation/activation errors — never leaves saved placeholders
 *   and never hijacks a workspace the user left.
 * - Never interpolates untrusted model-generated titles into host progress
 *   status text (`PRODUCT.md:47`).
 * - Never forces `enterEditMode: true` on follow-up updates so clicking Done
 *   mid-build stays respected.
 */

import { applySceneCommands } from '../lesson/commands.js';
import { isAbortError } from './abort.js';
import { createAtlasCommandAgent } from './atlas-assistant.js';
import { createDeterministicAssistantLlm } from './deterministic-assistant.js';
import { streamGroundedExplanation } from './explainer.js';
import { reviseLessonMarkdown } from './lesson-composer.js';
import { PLACEHOLDER_PROSE_PREFIX } from './lesson-planner.js';

export function mergeStorageDelta(baseDelta, nextDelta) {
  if (!nextDelta) return baseDelta ?? null;
  if (!baseDelta) return nextDelta;
  if (baseDelta.lessonId !== nextDelta.lessonId) return nextDelta;
  return {
    ...baseDelta,
    expectedUpdatedAt: nextDelta.expectedUpdatedAt,
    expectedSource: nextDelta.expectedSource,
  };
}

function slugFilename(title) {
  const slug = String(title || 'ai-draft-lesson')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'ai-draft-lesson';
  return `${slug}.md`;
}

/**
 * Plans and executes view commands off-screen against a cloned canonical
 * snapshot without mutating the live Atlas canvas.
 */
export async function planAndApplyOffscreenSnapshot({
  activeLlm,
  useDeterministic,
  baseSnapshot,
  slidePrompt,
  catalog,
  grounding,
  fidelityIds,
  lessonContext = null,
  targetEntityIds = null,
  signal,
}) {
  const cleanViewPrompt = typeof slidePrompt === 'string' ? slidePrompt.trim() : '';
  const validTargets = Array.isArray(targetEntityIds)
    ? targetEntityIds.filter((id) => typeof id === 'string' && id && id !== 'layer.cortex' && id !== 'layer.labels').slice(0, 10)
    : [];
  if (!cleanViewPrompt && validTargets.length === 0) {
    return {
      snapshot: baseSnapshot,
      applied: false,
      ambiguous: false,
      clarificationReason: '',
      summary: '',
    };
  }
  const conversationHistory = [];
  if (lessonContext && typeof lessonContext === 'object') {
    const parts = [];
    if (lessonContext.lessonTitle) parts.push(`Lesson: ${lessonContext.lessonTitle}`);
    if (lessonContext.originalIntent && lessonContext.originalIntent !== lessonContext.lessonTitle) {
      parts.push(`Goal: ${lessonContext.originalIntent}`);
    }
    if (Array.isArray(lessonContext.coveredEntityLabels) && lessonContext.coveredEntityLabels.length > 0) {
      parts.push(`Covered structures: ${lessonContext.coveredEntityLabels.slice(0, 8).join(', ')}`);
    }
    if (parts.length > 0) {
      conversationHistory.push(
        { role: 'user', content: parts.join(' | ').slice(0, 320) },
        { role: 'assistant', content: 'Keeping this slide grounded in the active lesson context.' },
      );
    }
  }
  let draftSnap = structuredClone(baseSnapshot);
  const localLlm = useDeterministic
    ? createDeterministicAssistantLlm({
        getSnapshot: () => draftSnap,
        getCatalog: () => catalog,
        ...(grounding !== undefined ? { getGrounding: () => grounding } : {}),
        getFidelityIds: () => fidelityIds,
      })
    : activeLlm;
  const draftAgent = createAtlasCommandAgent({
    getSnapshot: () => draftSnap,
    getCatalog: () => catalog,
    ...(grounding !== undefined ? { getGrounding: () => grounding } : {}),
    canEditView: () => true,
    isGlobalAtlas: () => false,
    applyCommands: (cmds) => {
      draftSnap = applySceneCommands(draftSnap, cmds, catalog);
      return true;
    },
    restoreSnapshot: () => true,
  });
  let plan = null;
  if (cleanViewPrompt) {
    plan = await draftAgent.plan(localLlm, cleanViewPrompt, {
      signal,
      ...(conversationHistory.length > 0 ? { conversationHistory } : {}),
    });
    if (plan?.applied) {
      return {
        snapshot: draftSnap,
        applied: true,
        ambiguous: false,
        clarificationReason: '',
        summary: typeof plan.explanation === 'string' ? plan.explanation.trim() : '',
      };
    }
    if (plan?.noChangeReason === 'already_satisfied') {
      return {
        snapshot: baseSnapshot,
        applied: false,
        ambiguous: false,
        clarificationReason: '',
        summary: typeof plan.explanation === 'string' ? plan.explanation.trim() : '',
      };
    }
  }
  // Deterministic synthesis / coverage fallback when targetEntityIds are known.
  if (validTargets.length > 0) {
    let retrySnap = structuredClone(baseSnapshot);
    const detLlm = createDeterministicAssistantLlm({
      getSnapshot: () => retrySnap,
      getCatalog: () => catalog,
      ...(grounding !== undefined ? { getGrounding: () => grounding } : {}),
      getFidelityIds: () => fidelityIds,
    });
    const retryAgent = createAtlasCommandAgent({
      getSnapshot: () => retrySnap,
      getCatalog: () => catalog,
      ...(grounding !== undefined ? { getGrounding: () => grounding } : {}),
      canEditView: () => true,
      isGlobalAtlas: () => false,
      applyCommands: (cmds) => {
        retrySnap = applySceneCommands(retrySnap, cmds, catalog);
        return true;
      },
      restoreSnapshot: () => true,
    });
    const retrySideMatch = /^Show\s+(left|right)\b/i.exec(cleanViewPrompt);
    const retrySide = retrySideMatch ? retrySideMatch[1].toLowerCase() : 'bilateral';
    const retryTargets = retrySide !== 'bilateral'
      ? (() => {
          const hemiOnly = validTargets.filter(
            (id) => !catalog?.entitiesById?.[id] || catalog.entitiesById[id].hemisphereMode !== 'none',
          );
          return hemiOnly.length > 0 ? hemiOnly : validTargets;
        })()
      : validTargets;
    const retryPlan = await retryAgent.plan(
      detLlm,
      `Show ${retrySide} ${retryTargets.join(', ')}`,
      { signal },
    );
    if (retryPlan?.applied) {
      return {
        snapshot: retrySnap,
        applied: true,
        ambiguous: false,
        clarificationReason: '',
        summary: typeof retryPlan.explanation === 'string' ? retryPlan.explanation.trim() : '',
      };
    }
    if (retryPlan?.noChangeReason === 'already_satisfied') {
      return {
        snapshot: baseSnapshot,
        applied: false,
        ambiguous: false,
        clarificationReason: '',
        summary: typeof retryPlan.explanation === 'string' ? retryPlan.explanation.trim() : '',
      };
    }
  }
  return {
    snapshot: baseSnapshot,
    applied: false,
    ambiguous: true,
    clarificationReason:
      (typeof plan?.clarificationReason === 'string' && plan.clarificationReason.trim())
      || (typeof plan?.explanation === 'string' && plan.explanation.trim())
      || 'The request could not be mapped unambiguously to a 3D view change.',
    summary: '',
  };
}

/**
 * Runs Stage 2 fresh-context generation for every planned slide with one
 * shared transactional exit path.
 */
export async function runMultiSlideTransaction({
  op,
  activeLlm,
  useDeterministic,
  plan,
  baseSnapshot,
  initialMarkdown,
  sceneIds,
  initialLessonKey = null,
  initialDraftLessonId = null,
  initialSaved = false,
  initialSaveReason = 'unavailable',
  initialTitle = '',
  initialStorageDelta = null,
  initialExpectedVersion = null,
  initialCheckpoint = null,
  baseLessonId = null,
  isNewLesson = false,
  startSceneIndex = 0,
  catalog = null,
  grounding = undefined,
  fidelityIds = [],
  lessonOutline = null,
  originalIntent = '',
  openDraftLesson,
  restoreLessonCheckpoint = null,
  cleanupDraftLessonInStorage = null,
  pushLessonCheckpoint = () => {},
  onActiveKeyChange = () => {},
  onDraftInfo = () => {},
  onProgress = () => {},
}) {
  let currentMarkdown = initialMarkdown;
  let runningSnapshot = structuredClone(baseSnapshot);
  const completedSceneIds = [];
  const builtSlideSummaries = [];
  const total = sceneIds.length;

  let activeLessonKey = initialLessonKey;
  let draftLessonId = initialDraftLessonId;
  let lastSaved = Boolean(initialSaved);
  let lastSaveReason = initialSaveReason ?? (lastSaved ? 'saved' : 'unavailable');
  let lastTitle = initialTitle || plan.lessonTitle;
  let lastPersistedDelta = initialStorageDelta ? { ...initialStorageDelta } : null;
  let baselinePrecondition = initialCheckpoint?.storageDelta?.prevRecord
    ? {
        lessonId: initialCheckpoint.storageDelta.prevRecord.id,
        expectedUpdatedAt: initialCheckpoint.storageDelta.prevRecord.updatedAt,
        expectedSource: initialCheckpoint.storageDelta.prevRecord.source,
      }
    : (initialExpectedVersion
        ? { ...initialExpectedVersion }
        : (initialDraftLessonId || baseLessonId
            ? { lessonId: initialDraftLessonId || baseLessonId, expectedAbsent: true }
            : null));
  let versionPrecondition = lastPersistedDelta
    ? {
        lessonId: lastPersistedDelta.lessonId,
        expectedUpdatedAt: lastPersistedDelta.expectedUpdatedAt,
        expectedSource: lastPersistedDelta.expectedSource,
      }
    : (baselinePrecondition ? { ...baselinePrecondition } : null);
  const rootCheckpoint = initialCheckpoint
    ? { ...initialCheckpoint, storageDelta: lastPersistedDelta }
    : null;
  let storageCleaned = false;

  const shouldActivate = () =>
    !op.rescued && !op.superseded && !op.controller.signal.aborted;

  const publishDraftInfo = () => {
    onDraftInfo({
      filename: slugFilename(lastTitle || plan.lessonTitle),
      markdown: currentMarkdown,
      title: lastTitle || plan.lessonTitle,
      lessonKey: activeLessonKey,
    });
  };

  async function revertStalePreliminaryRecord(precondition) {
    if (!precondition || typeof cleanupDraftLessonInStorage !== 'function') {
      return { ok: false, reason: 'unavailable' };
    }
    try {
      const res = await cleanupDraftLessonInStorage({
        lessonId: precondition.lessonId,
        expectedUpdatedAt: precondition.expectedUpdatedAt,
        expectedSource: precondition.expectedSource,
        expectedAbsent: precondition.expectedAbsent,
        prevRecord: rootCheckpoint?.storageDelta?.prevRecord ?? null,
        baseLessonId,
        aiGenerated: true,
      });
      return res && typeof res === 'object' ? res : { ok: false, reason: 'cleanup-failed' };
    } catch {
      return { ok: false, reason: 'cleanup-failed' };
    }
  }

  async function adoptSaveResult(res, fallbackMarkdown) {
    currentMarkdown = res.source ?? fallbackMarkdown;
    lastSaved = res.saved !== false;
    lastSaveReason = res.saveReason ?? (lastSaved ? 'saved' : 'unavailable');
    lastTitle = res.title || lastTitle;
    if (res.activeLessonKey) {
      activeLessonKey = res.activeLessonKey;
      onActiveKeyChange(activeLessonKey);
    }
    if (!draftLessonId && !baseLessonId && res.activeLessonKey?.startsWith('custom:')) {
      draftLessonId = res.activeLessonKey.slice('custom:'.length);
      if (!baselinePrecondition) {
        baselinePrecondition = { lessonId: draftLessonId, expectedAbsent: true };
      }
    }
    if (lastSaved && res.storageDelta) {
      lastPersistedDelta = mergeStorageDelta(lastPersistedDelta, res.storageDelta);
      if (rootCheckpoint) rootCheckpoint.storageDelta = lastPersistedDelta;
      versionPrecondition = {
        lessonId: res.storageDelta.lessonId,
        expectedUpdatedAt: res.storageDelta.expectedUpdatedAt,
        expectedSource: res.storageDelta.expectedSource,
      };
    } else if (!lastSaved && versionPrecondition) {
      if (lastPersistedDelta) {
        const revertRes = await revertStalePreliminaryRecord(versionPrecondition);
        if (revertRes?.conflict) {
          return {
            conflict: true,
            message: revertRes.message || 'This lesson was edited or removed in another tab. Build stopped to keep the newer version.',
          };
        }
        if (revertRes?.ok) {
          versionPrecondition = baselinePrecondition ? { ...baselinePrecondition } : null;
          lastPersistedDelta = null;
          if (rootCheckpoint) rootCheckpoint.storageDelta = null;
        }
        // If revert failed without conflict, KEEP versionPrecondition intact so later writes remain guarded.
      } else {
        // Initial save failed; retain baselinePrecondition (existing record or expectedAbsent) for subsequent saves.
        versionPrecondition = baselinePrecondition ? { ...baselinePrecondition } : null;
      }
    }
    publishDraftInfo();
    return { conflict: false };
  }

  async function runStorageOnlyCleanup() {
    if (storageCleaned) return { ok: true, skipped: true };
    if (!lastPersistedDelta || !versionPrecondition || typeof cleanupDraftLessonInStorage !== 'function') {
      return { ok: false, reason: 'unavailable' };
    }
    const precondition = versionPrecondition;
    try {
      let res;
      if (completedSceneIds.length === 0) {
        res = await cleanupDraftLessonInStorage({
          lessonId: precondition.lessonId,
          expectedUpdatedAt: precondition.expectedUpdatedAt,
          expectedSource: precondition.expectedSource,
          expectedAbsent: precondition.expectedAbsent,
          prevRecord: rootCheckpoint?.storageDelta?.prevRecord ?? null,
          baseLessonId,
          aiGenerated: true,
        });
      } else {
        const unbuiltIds = sceneIds.slice(completedSceneIds.length);
        if (unbuiltIds.length === 0) {
          storageCleaned = true;
          return { ok: true };
        }
        const trimmed = reviseLessonMarkdown(
          currentMarkdown,
          { kind: 'remove-scenes-by-id', sceneIds: unbuiltIds },
          { catalog },
        );
        res = await cleanupDraftLessonInStorage({
          lessonId: precondition.lessonId,
          expectedUpdatedAt: precondition.expectedUpdatedAt,
          expectedSource: precondition.expectedSource,
          expectedAbsent: precondition.expectedAbsent,
          replacementMarkdown: trimmed.markdown,
          expectedSceneCount: trimmed.expectedSceneCount,
          baseLessonId,
          aiGenerated: true,
        });
      }
      if (res?.ok) {
        storageCleaned = true;
        return { ok: true, storageDelta: res.storageDelta ?? null };
      }
      return res && typeof res === 'object' ? res : { ok: false, reason: 'cleanup-failed' };
    } catch {
      return { ok: false, reason: 'cleanup-failed' };
    }
  }

  op.onForceRescue = () => {
    void runStorageOnlyCleanup();
  };

  async function exitTransaction({
    reason,
    errorDiagnostics = [],
    message = '',
    conflictLessonKey = null,
  }) {
    if (reason === 'conflict') {
      if (conflictLessonKey) {
        activeLessonKey = conflictLessonKey;
        onActiveKeyChange(activeLessonKey);
      }
      return {
        ok: false,
        conflict: true,
        stopped: false,
        completedCount: completedSceneIds.length,
        activeLessonKey,
        saved: false,
        saveReason: 'conflict',
        markdown: currentMarkdown,
        title: lastTitle,
        message: message || 'This lesson was edited or removed in another tab. Build stopped to keep the newer version.',
      };
    }

    if (reason === 'superseded' || op.superseded || op.rescued) {
      await runStorageOnlyCleanup();
      return {
        ok: false,
        stopped: true,
        superseded: true,
        completedCount: completedSceneIds.length,
        activeLessonKey,
        saved: lastSaved,
        saveReason: lastSaveReason,
        markdown: currentMarkdown,
        title: lastTitle,
      };
    }

    if (completedSceneIds.length === 0) {
      let restoredKey = activeLessonKey;
      if (rootCheckpoint && typeof restoreLessonCheckpoint === 'function') {
        restoreLessonCheckpoint(rootCheckpoint);
        if (rootCheckpoint.mode === 'lesson' && rootCheckpoint.lessonKey) {
          restoredKey = rootCheckpoint.lessonKey;
        } else if (rootCheckpoint.mode === 'atlas') {
          restoredKey = null;
        }
      }
      return {
        ok: false,
        stopped: reason === 'stopped',
        completedCount: 0,
        activeLessonKey: restoredKey,
        saved: false,
        saveReason: lastSaveReason,
        errorDiagnostics,
        markdown: currentMarkdown,
        title: lastTitle,
      };
    }

    const unbuiltIds = sceneIds.slice(completedSceneIds.length);
    if (unbuiltIds.length > 0) {
      const trimmed = reviseLessonMarkdown(
        currentMarkdown,
        { kind: 'remove-scenes-by-id', sceneIds: unbuiltIds },
        { catalog },
      );
      const res = await openDraftLesson(trimmed.markdown, {
        targetSceneId: null,
        preserveScroll: true,
        expectedSceneCount: trimmed.expectedSceneCount,
        baseLessonId,
        existingLessonId: draftLessonId,
        expectedVersion: versionPrecondition,
        aiGenerated: true,
        enterEditMode: undefined,
        preserveAssistantSession: true,
        shouldActivate: () => !op.rescued && !op.superseded,
      });
      if (op.rescued || op.superseded || res?.stale) {
        await runStorageOnlyCleanup();
        return {
          ok: false,
          stopped: true,
          superseded: true,
          completedCount: completedSceneIds.length,
          activeLessonKey,
          saved: lastSaved,
          saveReason: lastSaveReason,
          markdown: currentMarkdown,
          title: lastTitle,
        };
      }
      if (res?.conflict) {
        if (res.activeLessonKey) {
          activeLessonKey = res.activeLessonKey;
          onActiveKeyChange(activeLessonKey);
        }
        return {
          ok: false,
          conflict: true,
          stopped: false,
          completedCount: completedSceneIds.length,
          activeLessonKey,
          saved: false,
          saveReason: 'conflict',
          markdown: currentMarkdown,
          title: lastTitle,
          message: res.message || 'This lesson was edited or removed in another tab. Build stopped to keep the newer version.',
        };
      }
      if (res?.ok) {
        const adopted = await adoptSaveResult(res, trimmed.markdown);
        if (adopted?.conflict) {
          return {
            ok: false,
            conflict: true,
            stopped: false,
            completedCount: completedSceneIds.length,
            activeLessonKey,
            saved: false,
            saveReason: 'conflict',
            markdown: currentMarkdown,
            title: lastTitle,
            message: adopted.message,
          };
        }
      } else {
        // Explicit fallback when trimmed activation is rejected: attempt guarded storage-only cleanup.
        const cleanupRes = await runStorageOnlyCleanup();
        if (cleanupRes?.conflict) {
          return {
            ok: false,
            conflict: true,
            stopped: false,
            completedCount: completedSceneIds.length,
            activeLessonKey,
            saved: false,
            saveReason: 'conflict',
            markdown: currentMarkdown,
            title: lastTitle,
            message: cleanupRes.message || 'This lesson was edited or removed in another tab. Build stopped to keep the newer version.',
          };
        }
        if (cleanupRes?.ok) {
          lastSaved = true;
          lastSaveReason = 'saved';
          if (cleanupRes.storageDelta) {
            lastPersistedDelta = mergeStorageDelta(lastPersistedDelta, cleanupRes.storageDelta);
            if (rootCheckpoint) rootCheckpoint.storageDelta = lastPersistedDelta;
          }
        } else {
          lastSaved = false;
          lastSaveReason = 'cleanup-failed';
          return {
            ok: false,
            stopped: reason === 'stopped',
            partial: reason === 'error',
            completedCount: completedSceneIds.length,
            activeLessonKey,
            saved: false,
            saveReason: 'cleanup-failed',
            errorDiagnostics,
            markdown: currentMarkdown,
            title: lastTitle,
          };
        }
      }
    }

    if (rootCheckpoint) {
      if (!lastSaved) rootCheckpoint.storageDelta = null;
      pushLessonCheckpoint(rootCheckpoint, activeLessonKey, [...completedSceneIds]);
    }

    return {
      ok: false,
      stopped: reason === 'stopped',
      partial: reason === 'error',
      completedCount: completedSceneIds.length,
      activeLessonKey,
      saved: lastSaved,
      saveReason: lastSaveReason,
      errorDiagnostics,
      markdown: currentMarkdown,
      title: lastTitle,
    };
  }

  for (let i = 0; i < total; i += 1) {
    if (op.rescued || op.superseded) {
      return exitTransaction({ reason: 'superseded' });
    }
    if (op.controller.signal.aborted) {
      return exitTransaction({ reason: 'stopped' });
    }

    const slide = plan.slides[i];
    const sceneId = sceneIds[i];
    // Deterministic host status only (never interpolate model-generated titles).
    onProgress({
      phase: 'building',
      label: `Building slide ${i + 1} of ${total}…`,
      current: i + 1,
      total,
    });

    let slidePlan;
    try {
      slidePlan = await planAndApplyOffscreenSnapshot({
        activeLlm,
        useDeterministic,
        baseSnapshot: runningSnapshot,
        slidePrompt: typeof slide.viewPrompt === 'string' ? slide.viewPrompt : slide.prompt,
        catalog,
        grounding,
        fidelityIds,
        lessonContext: lessonOutline,
        targetEntityIds: slide.targetEntityIds ?? null,
        signal: op.controller.signal,
      });
    } catch (err) {
      if (op.rescued || op.superseded) return exitTransaction({ reason: 'superseded' });
      if (isAbortError(err, op.controller.signal)) return exitTransaction({ reason: 'stopped' });
      slidePlan = {
        snapshot: runningSnapshot,
        applied: false,
        ambiguous: Boolean(slide.ambiguous),
        clarificationReason: 'View update could not be planned; kept the current grounded view.',
        summary: '',
      };
    }

    if (op.rescued || op.superseded) return exitTransaction({ reason: 'superseded' });
    if (op.controller.signal.aborted) return exitTransaction({ reason: 'stopped' });

    // Preliminary live view update while LLM prose streams in a fresh context.
    if (!useDeterministic) {
      const interim = reviseLessonMarkdown(
        currentMarkdown,
        {
          kind: 'replace-scene-by-id',
          sceneId,
          title: slide.title,
          caption: `Drafting slide ${i + 1} of ${total}…`,
          snapshot: slidePlan.snapshot,
          prose: `${PLACEHOLDER_PROSE_PREFIX} Drafting explanation for slide ${i + 1} of ${total}…`,
        },
        { catalog },
      );
      const interimRes = await openDraftLesson(interim.markdown, {
        targetSceneId: null,
        preserveScroll: true,
        expectedSceneCount: interim.expectedSceneCount,
        baseLessonId,
        existingLessonId: draftLessonId,
        expectedVersion: versionPrecondition,
        aiGenerated: true,
        enterEditMode: undefined,
        preserveAssistantSession: true,
        shouldActivate,
      });
      if (op.rescued || op.superseded || interimRes?.stale) {
        return exitTransaction({ reason: op.controller.signal.aborted && !op.superseded && !op.rescued ? 'stopped' : 'superseded' });
      }
      if (interimRes?.conflict) {
        return exitTransaction({
          reason: 'conflict',
          message: interimRes.message,
          conflictLessonKey: interimRes.activeLessonKey ?? null,
        });
      }
      if (!interimRes?.ok) {
        return exitTransaction({
          reason: 'error',
          errorDiagnostics: interimRes?.diagnostics ?? [],
        });
      }
      const interimAdopted = await adoptSaveResult(interimRes, interim.markdown);
      if (interimAdopted?.conflict) {
        return exitTransaction({ reason: 'conflict', message: interimAdopted.message });
      }
    }

    const isAmbiguous = Boolean(slide.ambiguous || slidePlan.ambiguous);
    const explainLlm = useDeterministic
      ? createDeterministicAssistantLlm({
          getSnapshot: () => slidePlan.snapshot,
          getCatalog: () => catalog,
          ...(grounding !== undefined ? { getGrounding: () => grounding } : {}),
          getFidelityIds: () => fidelityIds,
        })
      : activeLlm;
    const viewOutcome = isAmbiguous
      ? { status: 'ambiguous-draft', clarificationReason: slidePlan.clarificationReason }
      : { status: slidePlan.applied ? 'applied' : 'unchanged', summary: slidePlan.summary };

    let slideProse = '';
    const lessonDisplayTitle = lastTitle || lessonOutline?.lessonTitle || plan.lessonTitle;
    const priorBits = [];
    if (lessonOutline?.previousSlides?.length > 0) {
      priorBits.push(
        `Earlier slides: ${lessonOutline.previousSlides.slice(-4).map((s) => s.title).join('; ')}`,
      );
    }
    if (builtSlideSummaries.length > 0) {
      priorBits.push(`Built in this batch: ${builtSlideSummaries.slice(-4).join('; ')}`);
    }
    if (lessonOutline?.coveredEntityLabels?.length > 0) {
      priorBits.push(`Covered structures: ${lessonOutline.coveredEntityLabels.slice(0, 8).join(', ')}`);
    }
    const compactPriorContext = priorBits.join('. ').slice(0, 360);
    const goalText = String(originalIntent || lessonOutline?.originalIntent || '').trim();
    const outlineNoteParts = [`Slide ${i + 1} of ${total} in "${lessonDisplayTitle}": ${slide.title}`];
    if (goalText && goalText.toLowerCase() !== lessonDisplayTitle.toLowerCase()) {
      outlineNoteParts.push(`Goal: ${goalText.slice(0, 100)}`);
    }
    if (builtSlideSummaries.length > 0) {
      outlineNoteParts.push(`Prior: ${builtSlideSummaries.slice(-3).join(', ').slice(0, 90)}`);
    }
    const compactOutlineNote = outlineNoteParts.join(' | ').slice(0, 315);
    try {
      const explained = await streamGroundedExplanation(explainLlm, {
        snapshot: slidePlan.snapshot,
        catalog,
        grounding,
        fidelityIds,
        question: slide.prompt,
        history: [],
        lessonContext: {
          title: lessonDisplayTitle,
          activeSceneIndex: Math.max(0, startSceneIndex + i),
          sceneTitle: slide.title,
          ...(compactPriorContext ? { sceneProse: compactPriorContext } : {}),
        },
        outlineNote: compactOutlineNote,
        viewOutcome,
        signal: op.controller.signal,
        maxTokens: 256,
      });
      slideProse = explained.text;
    } catch (err) {
      if (op.rescued || op.superseded) return exitTransaction({ reason: 'superseded' });
      if (isAbortError(err, op.controller.signal)) return exitTransaction({ reason: 'stopped' });
      slideProse = slidePlan.clarificationReason
        || 'Draft note generated from the active Atlas view. Use Edit slide to refine this explanation.';
    }

    if (op.rescued || op.superseded) return exitTransaction({ reason: 'superseded' });
    if (op.controller.signal.aborted) return exitTransaction({ reason: 'stopped' });

    const finalCaption = slidePlan.summary
      ? slidePlan.summary.replace(/^\[Built-in instant mode[^\]]*\]\s*/i, '').slice(0, 220)
      : slide.title;
    let replaced = reviseLessonMarkdown(
      currentMarkdown,
      {
        kind: 'replace-scene-by-id',
        sceneId,
        title: slide.title,
        caption: finalCaption,
        snapshot: slidePlan.snapshot,
        prose: slideProse,
      },
      { catalog },
    );
    let savedRes = await openDraftLesson(replaced.markdown, {
      targetSceneId: null,
      preserveScroll: true,
      expectedSceneCount: replaced.expectedSceneCount,
      baseLessonId,
      existingLessonId: draftLessonId,
      expectedVersion: versionPrecondition,
      aiGenerated: true,
      enterEditMode: undefined,
      preserveAssistantSession: true,
      shouldActivate,
    });
    // Retry once with plain deterministic fallback prose if the validator rejected model prose.
    if (
      !savedRes?.ok
      && !savedRes?.stale
      && !savedRes?.conflict
      && !op.rescued
      && !op.superseded
      && !op.controller.signal.aborted
    ) {
      const safeFallbackProse = 'Draft note generated from the active Atlas viewer state. Verify details in Model & sources.';
      const retryReplaced = reviseLessonMarkdown(
        currentMarkdown,
        {
          kind: 'replace-scene-by-id',
          sceneId,
          title: slide.title,
          caption: slide.title,
          snapshot: slidePlan.snapshot,
          prose: safeFallbackProse,
        },
        { catalog },
      );
      const retryRes = await openDraftLesson(retryReplaced.markdown, {
        targetSceneId: null,
        preserveScroll: true,
        expectedSceneCount: retryReplaced.expectedSceneCount,
        baseLessonId,
        existingLessonId: draftLessonId,
        expectedVersion: versionPrecondition,
        aiGenerated: true,
        enterEditMode: undefined,
        preserveAssistantSession: true,
        shouldActivate,
      });
      if (retryRes?.ok || retryRes?.conflict || retryRes?.stale) {
        replaced = retryReplaced;
        savedRes = retryRes;
      }
    }
    if (op.rescued || op.superseded || savedRes?.stale) {
      return exitTransaction({ reason: op.controller.signal.aborted && !op.superseded && !op.rescued ? 'stopped' : 'superseded' });
    }
    if (savedRes?.conflict) {
      return exitTransaction({
        reason: 'conflict',
        message: savedRes.message,
        conflictLessonKey: savedRes.activeLessonKey ?? null,
      });
    }
    if (!savedRes?.ok) {
      return exitTransaction({
        reason: 'error',
        errorDiagnostics: savedRes?.diagnostics ?? [],
      });
    }
    const adoptedFinal = await adoptSaveResult(savedRes, replaced.markdown);
    if (adoptedFinal?.conflict) {
      return exitTransaction({ reason: 'conflict', message: adoptedFinal.message });
    }
    runningSnapshot = slidePlan.snapshot;
    completedSceneIds.push(sceneId);
    builtSlideSummaries.push(slide.title);
  }

  if (rootCheckpoint) {
    if (!lastSaved) rootCheckpoint.storageDelta = null;
    pushLessonCheckpoint(rootCheckpoint, activeLessonKey, [...completedSceneIds]);
  }

  return {
    ok: true,
    stopped: false,
    completedCount: completedSceneIds.length,
    activeLessonKey,
    saved: lastSaved,
    saveReason: lastSaveReason,
    markdown: currentMarkdown,
    title: lastTitle,
  };
}
