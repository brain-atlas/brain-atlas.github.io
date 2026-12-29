/**
 * Pure, DOM-free stateful session controller for the opt-in Brain Atlas local
 * browser-LLM assistant.
 *
 * Owns lazy runtime loading (via injected `loadRuntimeModule`), model load/
 * fallback/cancellation, OPFS cache inspection/clearing, stop & wedge-rescue
 * lifecycle, Undo/Reset coordination, and transactional prompt submission.
 *
 * Hard security & honesty invariants:
 * - Zero DOM (`window`, `document`), zero `localStorage`/`sessionStorage`,
 *   zero `eval`/`new Function`, zero `'three'`.
 * - Zero static imports of `runtime.js` or `@wllama/wllama`, and zero private
 *   runtime test option names.
 * - Transactional `submit({ text, mode })` captures immutable prompt & context
 *   before awaiting model download/load and discards stale submissions cleanly.
 * - Keeps raw model explanations strictly in `explanationText` under
 *   `AI_DISCLOSURE_LABEL`; host status and announcements stay deterministic.
 */

import { applySceneCommands } from '../lesson/commands.js';
import { isAbortError } from './abort.js';
import {
  createAtlasCommandAgent,
} from './atlas-assistant.js';
import {
  AI_DRAFT_BOUNDARY_TITLE,
  buildGroundedSceneTitle,
  classifyLessonIntent,
  composeDraftLessonFromSlides,
  composeLessonFromTurns,
  generateDraftLessonTitle,
  reviseLessonMarkdown,
} from './lesson-composer.js';
import {
  PLACEHOLDER_PROSE_PREFIX,
  buildLessonOutlineContext,
  planSlidesWithLlm,
} from './lesson-planner.js';
import {
  detectEnvironmentSync,
  detectSharedGpuSupport,
  probeLlmCapabilities,
  probeOpfsCachedModels,
} from './capabilities.js';
import {
  planAndApplyOffscreenSnapshot,
  runMultiSlideTransaction,
} from './slide-builder.js';
import {
  DEFAULT_MODEL_ID,
  MODELS_ORIGIN,
  buildAssistantFallbackChain,
  getModelSpec,
  recommendAssistantProfile,
} from './catalog.js';
import {
  MAX_CONVERSATION_TURNS,
  buildFollowUpSuggestions,
  extractExploratoryViewQuery,
  formatConversationHistory,
  isNewSessionRequest,
  resolveFollowUpRequest,
} from './conversation.js';
import {
  createDeterministicAssistantLlm,
} from './deterministic-assistant.js';
import {
  AI_DISCLOSURE_LABEL,
  streamGroundedExplanation,
} from './explainer.js';

export const DEFAULT_STOP_WEDGE_TIMEOUT_MS = 3_000;
export const MAX_LESSON_UNDO = 15;
export const ASSISTANT_CONTEXT_LENGTH = 2048;
export const DEFAULT_EXPLAIN_QUESTION =
  'Briefly explain the visible structures, active pathways, and model fidelity status in this view.';

export const ATLAS_SUGGESTIONS = Object.freeze([
  'Show memory regions',
  'Show left optic radiation',
  'Explain this view',
]);

export const LESSON_SUGGESTIONS = Object.freeze([
  'Explain this view',
  'What is real vs schematic?',
]);

const INITIAL_EXPLANATION_TEXT =
  'Ask a question or choose a suggestion above to load the local model on demand.';

function formatMegabytes(bytes) {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return '0.0 MB';
  return `${(bytes / 1_048_576).toFixed(1)} MB`;
}

function formatIdleModelStatus(spec, executionMode, reason) {
  if (!spec) {
    return 'No model loaded. No external weights download until you ask or load.';
  }
  const modeLabel = executionMode === 'shared-gpu' ? 'shared-GPU' : 'CPU';
  const licenseShort =
    spec.id === 'lfm2.5-1.2b'
      ? `${spec.license}, <$10M commercial cap`
      : spec.license;
  const reasonSuffix = reason ? ` — ${reason}` : '';
  return `No model loaded. Ready on demand: ${spec.name} (~${spec.downloadMB} MB, ${modeLabel}, ${licenseShort})${reasonSuffix}. Weights download from ${MODELS_ORIGIN}/models/* only when you ask or load.`;
}

export function formatModelStatus(status, idleContext = null) {
  if (!status || status.state === 'idle') {
    return formatIdleModelStatus(
      idleContext?.spec ?? null,
      idleContext?.executionMode ?? 'cpu',
      idleContext?.reason ?? '',
    );
  }
  const spec = status.modelId ? getModelSpec(status.modelId) : null;
  const label = spec
    ? spec.name
    : status.modelId === 'local-gguf'
      ? 'Local GGUF'
      : status.modelId || 'Model';

  if (status.state === 'loading') {
    return `Loading ${label}…`;
  }
  if (status.state === 'error') {
    return `Model error: ${status.lastError || 'unable to initialize model'}`;
  }

  const deviceLabel =
    status.resolvedDevice === 'cpu'
      ? 'CPU'
      : status.requestedExecutionMode === 'shared-gpu'
        ? 'shared-GPU requested; backend unconfirmed'
        : status.resolvedDevice || 'backend unconfirmed';
  const compatSuffix = status.wasmVariant === 'compat' ? ', compat WASM' : '';

  if (status.state === 'generating') {
    return `Generating with ${label} (${deviceLabel}${compatSuffix})…`;
  }
  if (status.state === 'ready') {
    const timing = typeof status.loadMs === 'number' ? ` (${status.loadMs} ms)` : '';
    if (status.resolvedDevice === 'cpu') {
      return `Ready on CPU${compatSuffix ? ' (compat WASM)' : ''} — ${label}${timing}`;
    }
    return `Ready (${deviceLabel}${compatSuffix}) — ${label}${timing}`;
  }
  return `${label}: ${status.state}`;
}

export function formatCacheSummary(summary) {
  if (!summary || summary.available === false) {
    const reason = summary?.error ? ` (${summary.error})` : '';
    return `OPFS model cache unavailable${reason}. You can still load local .gguf file(s) from disk with zero external weight traffic (same-origin runtime JS/WASM still loads locally).`;
  }
  const quotaNote =
    typeof summary.quotaBytes === 'number' && typeof summary.usageBytes === 'number'
      ? ` Browser origin storage: ${formatMegabytes(summary.usageBytes)} / ${formatMegabytes(summary.quotaBytes)}.`
      : '';
  if (summary.modelCount === 0 && summary.fileCount === 0) {
    return `Cache is empty (0 cached models).${quotaNote}`;
  }
  const details = Array.isArray(summary.models) && summary.models.length > 0
    ? ` [${summary.models
        .map((m) => `${m.modelId}: ${formatMegabytes(m.totalBytes)}, ${m.shardCount} shard${m.shardCount === 1 ? '' : 's'}${m.valid ? '' : ', incomplete'}`)
        .join('; ')}]`
    : '';
  return `${summary.modelCount} cached model${summary.modelCount === 1 ? '' : 's'} (${summary.fileCount} shard${summary.fileCount === 1 ? '' : 's'}, ${formatMegabytes(summary.totalBytes)}).${details}${quotaNote}`;
}

function isRecoveryFailureResult(result) {
  return Boolean(
    Array.isArray(result?.diagnostics) &&
      result.diagnostics.some((d) => d?.code === 'ASSISTANT_APPLY_RECOVERY_FAILED'),
  );
}

function formatPlanDiagnostics(result) {
  if (isRecoveryFailureResult(result)) {
    return 'View update failed and complete rollback could not be confirmed; the view may have changed.';
  }
  if (!result || typeof result !== 'object') {
    return 'View request could not be applied; the scene was left unchanged.';
  }
  const parts = [];
  if (typeof result.error === 'string' && result.error.trim()) {
    parts.push(result.error.trim());
  } else if (typeof result.message === 'string' && result.message.trim()) {
    parts.push(result.message.trim());
  }
  const list = Array.isArray(result.diagnostics)
    ? result.diagnostics
    : Array.isArray(result.errors)
      ? result.errors
      : [];
  for (const item of list.slice(0, 3)) {
    if (typeof item === 'string' && item.trim()) {
      parts.push(item.trim());
    } else if (item && typeof item === 'object' && typeof item.message === 'string') {
      const prefix = item.path ? `${item.path}: ` : '';
      parts.push(`${prefix}${item.message}`);
    }
  }
  if (parts.length === 0) {
    return 'No valid allowlisted view commands were produced; the scene was left unchanged.';
  }
  return `View unchanged — ${parts.join(' · ')}`;
}

/**
 * Create a pure stateful session controller for the local Brain Atlas assistant.
 *
 * @param {object} options
 */
export function createAssistantSession(options = {}) {
  const {
    loadRuntimeModule,
    navigator: nav = globalThis.navigator,
    WebAssembly: wasm = globalThis.WebAssembly,
    crossOriginIsolated = Boolean(globalThis.crossOriginIsolated),
    isSecureContext,
    Worker,
    Blob,
    crypto,
    hasCompatWasm = true,
    getSnapshot = () => null,
    getCatalog = () => null,
    getGrounding = null,
    getContextKey = null,
    isGlobalAtlas = null,
    isViewSynchronized = null,
    getFidelityIds = () => [],
    getLessonContext = () => null,
    openDraftLesson = null,
    restoreLessonCheckpoint = null,
    cleanupDraftLessonInStorage = null,
    isLessonEditMode = null,
    canResetView = null,
    resetView = null,
    canEditView = () => false,
    applyCommands = () => false,
    restoreSnapshot = () => false,
    onStateChange = null,
    onAnnounce = null,
    stopWedgeTimeoutMs = DEFAULT_STOP_WEDGE_TIMEOUT_MS,
    maxUndo,
    maxRepairTurns,
  } = options;

  if (typeof loadRuntimeModule !== 'function') {
    throw new TypeError('createAssistantSession requires a loadRuntimeModule() function.');
  }

  const agent = createAtlasCommandAgent({
    getSnapshot,
    getCatalog,
    ...(typeof getGrounding === 'function' ? { getGrounding } : {}),
    applyCommands,
    restoreSnapshot,
    canEditView,
    ...(typeof getContextKey === 'function' ? { getContextKey } : {}),
    ...(typeof isGlobalAtlas === 'function' ? { isGlobalAtlas } : {}),
    ...(maxUndo !== undefined ? { maxUndo } : {}),
    ...(maxRepairTurns !== undefined ? { maxRepairTurns } : {}),
  });

  const envInputs = {
    navigator: nav,
    WebAssembly: wasm,
    crossOriginIsolated: Boolean(crossOriginIsolated),
    hasCompatWasm: Boolean(hasCompatWasm),
    ...(isSecureContext !== undefined ? { isSecureContext } : {}),
    ...(Worker !== undefined ? { Worker } : {}),
    ...(Blob !== undefined ? { Blob } : {}),
    ...(crypto !== undefined ? { crypto } : {}),
  };

  let capabilityReport = detectEnvironmentSync(envInputs);
  let probePromise = null;
  let gpuSupport = Object.freeze({
    ...detectSharedGpuSupport(nav, wasm, { hasCompatWasm }),
  });
  let recommended = Object.freeze({
    ...recommendAssistantProfile(capabilityReport),
  });
  const opfsSupported = typeof nav?.storage?.getDirectory === 'function';

  const initialModelId = getModelSpec(recommended.modelId)
    ? recommended.modelId
    : DEFAULT_MODEL_ID;
  const initialDeviceMode =
    recommended.executionMode === 'shared-gpu' && gpuSupport.available
      ? 'shared-gpu'
      : 'cpu';

  let assistantMode =
    capabilityReport.recommendedAssistantMode === 'deterministic'
      ? 'deterministic'
      : 'local-llm';
  let userSelectedMode = false;
  let fallbackReason = null;

  let selectedModelId = initialModelId;
  let selectedDeviceMode = initialDeviceMode;
  let userCustomizedModel = false;
  let userCustomizedDevice = false;

  const deterministicLlm = createDeterministicAssistantLlm({
    getSnapshot,
    getCatalog,
    ...(typeof getGrounding === 'function' ? { getGrounding } : {}),
    getFidelityIds,
  });

  let runtime = null;
  let runtimePromise = null;
  let isLoading = false;
  let isClearingCache = false;
  let isCheckingCache = false;
  let isUndoing = false;
  let activeLoadController = null;
  let activeOperation = null;
  const cancellingOperations = new Set();

  let contextVersion = 0;
  let submissionSeq = 0;
  let runtimeGeneration = 0;

  let hasGeneratedExplanation = false;
  let viewRecoveryUncertain = false;
  let hasUncertainViewNotice = false;
  let hasRecoveryCommandStatus = false;

  let turns = [];
  let turnSeq = 0;
  let pendingClarification = null;
  let activeTopicEntities = [];
  let lessonUndoStack = [];
  const lessonIntentByKey = new Map();
  let latestDraftInfo = null;
  let lessonActionMode = 'ask';
  let lessonInputMode = null;
  let workingProgress = null;
  let cachedModels = Object.create(null);
  let cacheProbeDone = false;
  let cacheProbePromise = null;
  let activeBuildKey = null;
  let activeTopicConcepts = [];
  let suggestedFollowUps = [];
  let manualViewAdjusted = false;
  let activeContextLength = recommended.contextLength ?? ASSISTANT_CONTEXT_LENGTH;

  let modelStatusOverride = null;
  let progressState = null;
  let commandStatusText = '';
  let explanationText = INITIAL_EXPLANATION_TEXT;
  let cacheStatusText = opfsSupported
    ? 'Cache not checked yet. Mirror downloads verify SHA-256 digests before loading.'
    : 'Browser OPFS storage is unavailable in this context (for example private browsing or a restricted origin). Mirror caching may not persist; loading local .gguf file(s) works directly from memory with zero external weight traffic.';

  function say(text) {
    if (typeof onAnnounce === 'function' && text) {
      onAnnounce(text);
    }
  }

  function readContextKey() {
    return typeof getContextKey === 'function' ? getContextKey() : null;
  }

  function isSubmissionStale(captured) {
    if (!captured) return true;
    if (contextVersion !== captured.contextVersion) return true;
    if (typeof getContextKey === 'function' && getContextKey() !== captured.contextKey) {
      return true;
    }
    return false;
  }

  function isCurrentViewConfirmed() {
    if (typeof isViewSynchronized === 'function') {
      return Boolean(isViewSynchronized());
    }
    return !viewRecoveryUncertain;
  }

  function canResetAtlasView() {
    if (typeof resetView !== 'function') return false;
    if (typeof canResetView === 'function') return Boolean(canResetView());
    return Boolean(canEditView());
  }

  function formatUncertainViewRecoveryHint({ includeUndoRetry = false } = {}) {
    const steps = [];
    if (includeUndoRetry && agent.canUndo()) {
      steps.push('retry Undo AI view');
    }
    steps.push('adjust a Viewer control');
    steps.push(
      typeof isGlobalAtlas === 'function'
        ? (isGlobalAtlas() ? 'use Reset Atlas' : 'use Return to lesson or Exit lesson')
        : 'reset or switch workspaces',
    );
    if (steps.length === 2) {
      return `${steps[0]} or ${steps[1]}`;
    }
    return `${steps.slice(0, -1).join(', ')}, or ${steps.at(-1)}`;
  }

  function getCurrentIdleContext() {
    const spec =
      getModelSpec(selectedModelId) ??
      getModelSpec(initialModelId) ??
      getModelSpec(DEFAULT_MODEL_ID);
    const executionMode =
      selectedDeviceMode === 'shared-gpu' && gpuSupport.available ? 'shared-gpu' : 'cpu';
    const reason =
      userCustomizedModel || userCustomizedDevice ? 'Custom selection' : recommended.reason;
    return { spec, executionMode, reason };
  }

  function getModelStatus() {
    if (!runtime) {
      return Object.freeze({
        state: 'idle',
        modelId: null,
        executionMode: null,
        requestedExecutionMode: null,
        resolvedDevice: null,
        loadMs: null,
        lastError: null,
      });
    }
    return runtime.getStatus();
  }

  function setCommandStatus(text, { isRecoveryWarning = false } = {}) {
    commandStatusText = text;
    hasRecoveryCommandStatus = Boolean(isRecoveryWarning);
  }

  function isBusyExcluding(ownerOp = null) {
    return (
      isLoading ||
      isClearingCache ||
      isUndoing ||
      cancellingOperations.size > 0 ||
      Boolean(activeOperation && activeOperation !== ownerOp && !activeOperation.settled)
    );
  }

  function isBusy() {
    return isBusyExcluding(null);
  }

  function isRuntimeActive() {
    if (!runtime) return false;
    const state = getModelStatus().state;
    return state === 'generating' || state === 'loading';
  }

  function reconcileSynchronizedState() {
    const viewConfirmed = isCurrentViewConfirmed();
    if (viewConfirmed && hasUncertainViewNotice && !hasGeneratedExplanation) {
      explanationText = 'View resynchronized. You can continue exploring or creating slides.';
      hasUncertainViewNotice = false;
    }
    if (viewConfirmed && hasRecoveryCommandStatus) {
      setCommandStatus('View resynchronized.');
    }
  }

  function getCapabilityBlockerSummary(report = capabilityReport) {
    if (!report) return '';
    const blockers = [...(report.runtime?.blockers ?? [])];
    if (blockers.length > 0) return blockers[0];
    const compactModel = report.models?.['lfm2.5-1.2b'];
    if (compactModel && compactModel.mirrorBlockedReasons?.length > 0) {
      return compactModel.mirrorBlockedReasons[0];
    }
    const anyReasons = Object.values(report.models ?? {}).flatMap(
      (m) => m.mirrorBlockedReasons ?? [],
    );
    return anyReasons[0] ?? 'Local AI model is unavailable on this device.';
  }

  function buildCapabilityNotice() {
    if (assistantMode === 'deterministic') {
      if (fallbackReason) {
        return {
          show: true,
          text: `Instant mode active (no download): ${fallbackReason}`,
        };
      }
      if (!capabilityReport.localLlmEligible) {
        return {
          show: true,
          text: `Instant mode active (no download): ${getCapabilityBlockerSummary()}`,
        };
      }
      return {
        show: true,
        text: 'Instant mode active (no download): answers commands and view summaries using built-in atlas grounding.',
      };
    }
    const warnings = capabilityReport.runtime?.warnings ?? [];
    if (warnings.length > 0) {
      return {
        show: true,
        text: warnings.join(' '),
      };
    }
    return { show: false, text: '' };
  }

  function startCacheProbe() {
    if (cacheProbeDone) return Promise.resolve(cachedModels);
    if (!cacheProbePromise) {
      cacheProbePromise = probeOpfsCachedModels(nav)
        .then((models) => {
          if (models && typeof models === 'object') {
            cachedModels = { ...models };
          }
          cacheProbeDone = true;
          emitState();
          return cachedModels;
        })
        .catch(() => {
          cacheProbeDone = true;
          return cachedModels;
        })
        .finally(() => {
          cacheProbePromise = null;
        });
    }
    return cacheProbePromise;
  }

  async function probeCapabilities({ includeCacheProbe = true } = {}) {
    const cachePromise = startCacheProbe();
    let report = capabilityReport;
    if (!capabilityReport.probed) {
      if (!probePromise) {
        probePromise = probeLlmCapabilities(envInputs)
          .then((nextReport) => {
            capabilityReport = nextReport;
            const baseGpu = detectSharedGpuSupport(nav, wasm, { hasCompatWasm });
            const nextGpuAvailable = nextReport.webgpu.probed
              ? Boolean(nextReport.webgpu.usable)
              : baseGpu.available;
            gpuSupport = Object.freeze({
              ...baseGpu,
              available: nextGpuAvailable,
              reason: nextReport.webgpu.reason,
            });
            recommended = Object.freeze({
              ...recommendAssistantProfile(nextReport),
            });
            if (getModelStatus().state === 'idle' && !isLoading) {
              if (!userCustomizedModel && getModelSpec(recommended.modelId)) {
                selectedModelId = recommended.modelId;
              }
              if (!userCustomizedDevice) {
                selectedDeviceMode =
                  recommended.executionMode === 'shared-gpu' && gpuSupport.available
                    ? 'shared-gpu'
                    : 'cpu';
              } else if (selectedDeviceMode === 'shared-gpu' && !gpuSupport.available) {
                selectedDeviceMode = 'cpu';
              }
              if (!nextReport.localLlmEligible) {
                assistantMode = 'deterministic';
                fallbackReason = getCapabilityBlockerSummary(nextReport);
              } else if (!userSelectedMode && !fallbackReason && assistantMode !== 'local-llm') {
                assistantMode = 'local-llm';
              }
            }
            emitState();
            return nextReport;
          })
          .finally(() => {
            probePromise = null;
          });
      }
      report = await probePromise;
    }
    if (includeCacheProbe) {
      await cachePromise;
    }
    return report;
  }

  function setAssistantMode(mode) {
    if (mode !== 'local-llm' && mode !== 'deterministic') return;
    if (mode === 'local-llm' && !capabilityReport.localLlmEligible) {
      assistantMode = 'deterministic';
      fallbackReason = getCapabilityBlockerSummary();
      emitState();
      return;
    }
    userSelectedMode = true;
    assistantMode = mode;
    if (mode === 'local-llm') {
      fallbackReason = null;
    }
    modelStatusOverride = null;
    emitState();
  }

  function readLessonContext() {
    try {
      const ctx = typeof getLessonContext === 'function' ? getLessonContext() : null;
      return ctx && typeof ctx === 'object' ? ctx : null;
    } catch {
      return null;
    }
  }

  function refreshActiveContextEntities(snapshot, domains) {
    const catalog = getCatalog();
    const entitiesById = catalog?.entitiesById ?? {};
    if (Array.isArray(domains?.focusConcepts) && domains.focusConcepts.length > 0) {
      activeTopicConcepts = domains.focusConcepts.map((c) => c.id).filter(Boolean).slice(0, 4);
    } else if (domains?.focus) {
      activeTopicConcepts = [];
    }
    if (domains?.clearTopicOnEmpty) {
      activeTopicEntities = [...new Set(
        (domains.focusSpecificEntityIds ?? []).filter(
          (id) => id !== 'layer.cortex' && (!catalog || Object.hasOwn(entitiesById, id)),
        ),
      )].slice(0, 8);
      if (activeTopicEntities.length === 0) activeTopicConcepts = [];
      return;
    }
    const candidateIds = [];
    if (Array.isArray(domains?.focusSpecificEntityIds) && domains.focusSpecificEntityIds.length > 0) {
      candidateIds.push(...domains.focusSpecificEntityIds);
    } else if (Array.isArray(domains?.addEntityIds) && domains.addEntityIds.length > 0) {
      candidateIds.push(...domains.addEntityIds);
    } else if (Array.isArray(domains?.focusCandidateEntityIds) && domains.focusCandidateEntityIds.length > 0) {
      candidateIds.push(...domains.focusCandidateEntityIds);
    } else if (Array.isArray(domains?.hemisphereEntityIds) && domains.hemisphereEntityIds.length > 0) {
      candidateIds.push(...domains.hemisphereEntityIds);
    }
    if (candidateIds.length > 0) {
      activeTopicEntities = [...new Set(
        candidateIds.filter((id) => id !== 'layer.cortex' && (!catalog || Object.hasOwn(entitiesById, id))),
      )].slice(0, 8);
    } else if (Array.isArray(snapshot?.visibility?.entities)) {
      const nonCortex = snapshot.visibility.entities.filter((id) => id !== 'layer.cortex');
      if (nonCortex.length > 0 && nonCortex.length <= 12) {
        activeTopicEntities = nonCortex;
      }
    }
  }

  function recordTurn({
    userText,
    resolvedViewQuery = '',
    viewStatus = 'unchanged',
    viewSummary = '',
    clarificationReason = '',
    suggestedOptions = [],
    assistantText = '',
    hemisphere = null,
    domains = null,
    snapshot = null,
  }) {
    if (domains || viewStatus === 'applied') {
      refreshActiveContextEntities(snapshot ?? getSnapshot(), domains);
    }
    const effectiveHemi =
      hemisphere ??
      domains?.requestedHemisphere ??
      (snapshot?.hemispheres?.global
        ? snapshot.hemispheres.global.L && !snapshot.hemispheres.global.R
          ? 'L'
          : !snapshot.hemispheres.global.L && snapshot.hemispheres.global.R
            ? 'R'
            : 'both'
        : null);
    const frozenTurn = Object.freeze({
      id: ++turnSeq,
      userText: String(userText ?? '').trim(),
      viewStatus,
      viewSummary: String(viewSummary ?? '').trim(),
      assistantText: String(assistantText ?? '').trim(),
      disclosure: AI_DISCLOSURE_LABEL,
      activeEntities: Object.freeze([...activeTopicEntities]),
      hemisphere: effectiveHemi,
      suggestedOptions: Object.freeze([...(suggestedOptions ?? [])]),
      snapshot: snapshot ? structuredClone(snapshot) : null,
    });
    turns.push(frozenTurn);
    while (turns.length > MAX_CONVERSATION_TURNS) {
      turns.shift();
    }
    if (viewStatus === 'clarify') {
      pendingClarification = {
        topicQuery: resolvedViewQuery || frozenTurn.userText,
        topicEntities: [...activeTopicEntities],
        topicConcepts: [...activeTopicConcepts],
        suggestedOptions: [...(suggestedOptions ?? [])],
        reason: clarificationReason || frozenTurn.assistantText,
      };
    } else {
      pendingClarification = null;
    }
    manualViewAdjusted = false;
    suggestedFollowUps = [
      ...buildFollowUpSuggestions({
        turn: frozenTurn,
        editable: Boolean(canEditView()),
        isLessonMode: Boolean(readLessonContext()),
        canReviseLesson: Boolean(readLessonContext() && typeof openDraftLesson === 'function'),
        canOpenAsLesson: Boolean(!readLessonContext() && typeof openDraftLesson === 'function'),
        catalog: getCatalog(),
      }),
    ];
    return frozenTurn;
  }

  function reconcileLessonLineage() {
    if (activeOperation?.kind === 'lesson') return;
    if (lessonUndoStack.length === 0 && !latestDraftInfo) return;
    const ctx = readLessonContext();
    if (!ctx) {
      lessonUndoStack = [];
      latestDraftInfo = null;
      return;
    }
    const activeKey = ctx.lessonKey;
    if (activeKey === undefined || activeKey === null) return;
    const topEntry = lessonUndoStack.at(-1);
    if (topEntry?.producedLessonKey && topEntry.producedLessonKey !== activeKey) {
      lessonUndoStack = [];
    }
    if (latestDraftInfo?.lessonKey && latestDraftInfo.lessonKey !== activeKey) {
      latestDraftInfo = null;
    }
  }

  function recordLessonIntent(key, intent) {
    if (!key || typeof key !== 'string') return;
    const clean = typeof intent === 'string' ? intent.trim() : '';
    if (!clean) return;
    if (lessonIntentByKey.has(key)) lessonIntentByKey.delete(key);
    lessonIntentByKey.set(key, clean.slice(0, 300));
    while (lessonIntentByKey.size > 20) {
      const oldest = lessonIntentByKey.keys().next().value;
      lessonIntentByKey.delete(oldest);
    }
  }

  function normalizeUndoMeta(rawMeta) {
    if (!rawMeta || typeof rawMeta !== 'object') return null;
    const kind = rawMeta.kind === 'create-lesson' || rawMeta.kind === 'edit-slide' || rawMeta.kind === 'insert-slides'
      ? rawMeta.kind
      : 'edit-slide';
    const rawIds = Array.isArray(rawMeta.sceneIds) ? rawMeta.sceneIds.filter((id) => typeof id === 'string' && id) : [];
    const sceneId = typeof rawMeta.sceneId === 'string' && rawMeta.sceneId
      ? rawMeta.sceneId
      : (rawIds[0] ?? null);
    const sceneIds = rawIds.length > 0 ? [...new Set(rawIds)] : (sceneId ? [sceneId] : []);
    const sceneIndex = Number.isInteger(rawMeta.sceneIndex) ? rawMeta.sceneIndex : null;
    const count = Number.isInteger(rawMeta.count) && rawMeta.count >= 0
      ? rawMeta.count
      : sceneIds.length;
    let label = typeof rawMeta.label === 'string' ? rawMeta.label.trim() : '';
    let drawerLabel = typeof rawMeta.drawerLabel === 'string' ? rawMeta.drawerLabel.trim() : '';
    if (kind === 'create-lesson') {
      if (!label) label = 'Undo draft lesson';
      if (!drawerLabel) drawerLabel = 'Undo draft lesson';
    } else if (kind === 'insert-slides') {
      if (!label) label = count > 1 ? `Undo insert (${count} slides)` : 'Undo insert';
      if (!drawerLabel) drawerLabel = count > 1 ? `Undo insert (${count} slides)` : 'Undo inserted slide';
    } else {
      if (!label) label = 'Undo edit';
      if (!drawerLabel) {
        drawerLabel = sceneIndex === -1
          ? 'Undo overview edit'
          : (sceneIndex !== null && sceneIndex >= 0 ? `Undo slide ${sceneIndex + 1} edit` : 'Undo slide edit');
      }
    }
    return Object.freeze({
      kind,
      sceneId: kind === 'create-lesson' ? null : sceneId,
      sceneIds: Object.freeze(kind === 'create-lesson' ? [] : sceneIds),
      sceneIndex: kind === 'create-lesson' ? null : sceneIndex,
      count,
      label,
      drawerLabel,
    });
  }

  function resolveTargetedLessonContext(lessonContext, target) {
    if (!lessonContext || !target || typeof target !== 'object') return lessonContext;
    const slides = Array.isArray(lessonContext.slides) ? lessonContext.slides : [];
    const targetId = typeof target.sceneId === 'string' && target.sceneId ? target.sceneId : null;
    const targetIndex = Number.isInteger(target.sceneIndex) ? target.sceneIndex : null;
    let matched = targetId ? slides.find((s) => s?.id === targetId) : null;
    if (!matched && targetIndex !== null && targetIndex >= 0) {
      matched = slides.find((s) => s?.index === targetIndex) ?? slides[targetIndex] ?? null;
    }
    if (matched) {
      return {
        ...lessonContext,
        activeSceneIndex: Number.isInteger(matched.index) ? matched.index : (targetIndex ?? lessonContext.activeSceneIndex),
        sceneId: matched.id ?? targetId ?? lessonContext.sceneId,
        sceneTitle: matched.title ?? lessonContext.sceneTitle,
        sceneProse: matched.sceneProse || matched.proseExcerpt || lessonContext.sceneProse,
      };
    }
    if (targetIndex === -1) {
      return {
        ...lessonContext,
        activeSceneIndex: -1,
        ...(targetId ? { sceneId: targetId } : {}),
      };
    }
    return lessonContext;
  }

  function pushLessonCheckpoint(checkpoint, producedLessonKey = null, meta = null) {
    if (!checkpoint) return;
    lessonUndoStack.push({
      checkpoint,
      producedLessonKey,
      meta: normalizeUndoMeta(meta),
    });
    while (lessonUndoStack.length > MAX_LESSON_UNDO) {
      lessonUndoStack.shift();
    }
  }

  function slugFilename(title) {
    const slug = String(title || 'ai-draft-lesson')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'ai-draft-lesson';
    return `${slug}.md`;
  }

  function formatSaveOutcomeNote(result) {
    if (result?.saved === false) {
      const reason = result.saveReason;
      if (reason === 'limit') {
        return 'Kept in this tab only (20-lesson limit reached — delete a saved lesson or download .md).';
      }
      if (reason === 'quota' || reason === 'size') {
        return 'Kept in this tab only (browser storage limit reached — delete a saved lesson or download .md).';
      }
      if (reason === 'quarantined') {
        return 'Kept in this tab only (unrecognized stored lesson data was preserved — auto-saving is paused until you run Full reset in Lessons, or download .md).';
      }
      return 'Kept in this tab only (browser storage is unavailable — download .md to keep a copy).';
    }
    return 'Auto-saved in Lessons in this browser.';
  }

  function getDownloadableDraftSource() {
    const ctx = readLessonContext();
    if (!ctx) return null;
    if (
      (ctx.sourceKind === 'local' || ctx.sourceKind === 'custom' || ctx.sourceKind === 'override')
      && typeof ctx.source === 'string'
      && ctx.source.trim()
    ) {
      return Object.freeze({
        filename: slugFilename(ctx.title),
        markdown: ctx.source,
      });
    }
    if (latestDraftInfo?.markdown) {
      if (ctx.lessonKey && latestDraftInfo.lessonKey && ctx.lessonKey !== latestDraftInfo.lessonKey) {
        return null;
      }
      return Object.freeze({
        filename: latestDraftInfo.filename,
        markdown: latestDraftInfo.markdown,
      });
    }
    return null;
  }

  function setLessonActionMode(mode) {
    if (mode !== 'ask' && mode !== 'refine' && mode !== 'insert') return;
    lessonActionMode = mode;
    emitState();
  }

  function setLessonInputMode(mode) {
    if (mode !== null && mode !== 'edit' && mode !== 'insert') return;
    lessonInputMode = mode;
    if (mode === 'edit') lessonActionMode = 'refine';
    else if (mode === 'insert') lessonActionMode = 'insert';
    else lessonActionMode = 'ask';
    emitState();
  }

  function suggestLessonTitle() {
    const grounding = typeof getGrounding === 'function' ? getGrounding() : null;
    return generateDraftLessonTitle({
      turns,
      snapshot: getSnapshot(),
      catalog: getCatalog(),
      grounding,
    });
  }

  function resetLessonContext() {
    lessonActionMode = 'ask';
    lessonInputMode = null;
    workingProgress = null;
    activeBuildKey = null;
    lessonUndoStack = [];
    lessonIntentByKey.clear();
    latestDraftInfo = null;
    suggestedFollowUps = [];
    emitState();
  }

  async function openAsDraftLesson({ title = '' } = {}) {
    if (isBusy() || isRuntimeActive()) return { ok: false, reason: 'busy' };
    if (typeof openDraftLesson !== 'function') {
      return { ok: false, reason: 'unsupported' };
    }
    const snap = getSnapshot();
    if (!snap) {
      setCommandStatus('No active view snapshot is available to save as a draft lesson.');
      emitState();
      return { ok: false, reason: 'no-snapshot' };
    }
    const captured = Object.freeze({
      submissionId: ++submissionSeq,
      contextKey: readContextKey(),
      contextVersion,
    });
    const op = {
      kind: 'lesson',
      submissionId: captured.submissionId,
      runtimeGeneration,
      controller: new AbortController(),
      stopping: false,
      stopTimer: null,
      settled: false,
      rescued: false,
      superseded: false,
    };
    activeOperation = op;
    setCommandStatus('Validating draft lesson…');
    emitState();
    const shouldActivate = () =>
      !op.rescued && !op.superseded && !op.controller.signal.aborted && !isSubmissionStale(captured);
    try {
      const grounding = typeof getGrounding === 'function' ? getGrounding() : null;
      const resolvedTitle = String(title || '').trim() || generateDraftLessonTitle({
        turns,
        snapshot: snap,
        catalog: getCatalog(),
        grounding,
      });
      const compiled = composeLessonFromTurns({
        turns,
        snapshot: snap,
        catalog: getCatalog(),
        title: resolvedTitle,
      });
      const result = await openDraftLesson(compiled.markdown, {
        targetSceneIndex: 0,
        expectedSceneCount: compiled.expectedSceneCount,
        baseLessonId: null,
        existingLessonId: null,
        aiGenerated: true,
        preserveAssistantSession: true,
        shouldActivate,
      });
      if (result?.stale || op.rescued || op.superseded || op.controller.signal.aborted) {
        if (op.controller.signal.aborted && !op.superseded) {
          setCommandStatus('Draft lesson creation stopped.');
          emitState();
        }
        return { ok: false, stale: true };
      }
      if (!result?.ok) {
        const diag = Array.isArray(result?.diagnostics)
          ? result.diagnostics.map((d) => d.message || d.code).join(' · ')
          : 'Draft lesson failed validation.';
        setCommandStatus('Draft lesson rejected by validator — current view unchanged.');
        explanationText = `Could not open draft lesson: ${diag}`;
        hasGeneratedExplanation = true;
        emitState();
        return { ok: false, diagnostics: result?.diagnostics ?? [] };
      }
      pushLessonCheckpoint(result.checkpoint, result.activeLessonKey ?? null, {
        kind: 'create-lesson',
        count: result.sceneCount ?? compiled.sceneCount,
      });
      latestDraftInfo = {
        filename: compiled.filename,
        markdown: result.source ?? compiled.markdown,
        title: result.title ?? compiled.title,
        lessonKey: result.activeLessonKey ?? null,
      };
      const saveNote = formatSaveOutcomeNote(result);
      const msg = `Opened draft lesson "${latestDraftInfo.title}" (${result.sceneCount ?? compiled.sceneCount} scene${(result.sceneCount ?? compiled.sceneCount) === 1 ? '' : 's'}).`;
      setCommandStatus(result.saved === false ? `${msg} Not saved to storage.` : msg);
      explanationText = `${msg} Marked [DRAFT] (${AI_DRAFT_BOUNDARY_TITLE}). ${saveNote} Use follow-ups like "Add a quick check" or "Insert slide" to revise, or download the Markdown.`;
      hasGeneratedExplanation = true;
      emitState();
      say(result.saved === false ? `${msg} ${saveNote}` : msg);
      return {
        ok: true,
        saved: result.saved !== false,
        saveReason: result.saveReason ?? (result.saved === false ? 'unavailable' : 'saved'),
        title: latestDraftInfo.title,
        sceneCount: result.sceneCount ?? compiled.sceneCount,
        filename: latestDraftInfo.filename,
        markdown: latestDraftInfo.markdown,
      };
    } catch (err) {
      if (op.rescued || op.superseded || isSubmissionStale(captured)) {
        return { ok: false, stale: true };
      }
      if (isAbortError(err, op.controller.signal)) {
        setCommandStatus('Draft lesson creation stopped.');
        explanationText = 'Draft lesson creation stopped.';
      } else {
        setCommandStatus('Draft lesson creation failed — current view unchanged.');
        explanationText = `Could not open draft lesson: ${err?.message || 'unexpected error'}`;
      }
      hasGeneratedExplanation = true;
      emitState();
      return { ok: false, error: err };
    } finally {
      op.settled = true;
      clearOperationTimer(op);
      cancellingOperations.delete(op);
      if (activeOperation === op) activeOperation = null;
      emitState();
    }
  }

  function undoLessonRevision() {
    if (isBusy()) return { ok: false, reason: 'busy' };
    reconcileLessonLineage();
    if (lessonUndoStack.length === 0 || typeof restoreLessonCheckpoint !== 'function') {
      emitState();
      return { ok: false };
    }
    const entry = lessonUndoStack.pop();
    const checkpoint = entry.checkpoint;
    const restored = restoreLessonCheckpoint(checkpoint);
    const restoreOk = restored === true || Boolean(restored?.ok);
    if (!restoreOk) {
      lessonUndoStack.push(entry);
      const errMsg = restored && typeof restored === 'object' && restored.message
        ? restored.message
        : 'Could not undo the last lesson edit.';
      setCommandStatus(errMsg);
      explanationText = errMsg;
      emitState();
      say(errMsg);
      return { ok: false, ...(restored && typeof restored === 'object' ? restored : {}) };
    }
    if (checkpoint.mode === 'lesson' && checkpoint.sourceKind === 'local' && checkpoint.candidate?.source) {
      latestDraftInfo = {
        filename: slugFilename(checkpoint.candidate.summary?.title || checkpoint.candidate.lesson?.title),
        markdown: checkpoint.candidate.source,
        title: checkpoint.candidate.summary?.title || checkpoint.candidate.lesson?.title || 'Draft lesson',
        lessonKey: checkpoint.lessonKey ?? null,
      };
    } else {
      latestDraftInfo = null;
    }
    if (checkpoint.mode === 'atlas') {
      setCommandStatus('Undid draft lesson — restored previous Atlas view.');
      explanationText = 'Restored the previous Atlas view.';
    } else {
      setCommandStatus('Undid last AI lesson edit.');
      explanationText = 'Restored the previous lesson version.';
    }
    hasGeneratedExplanation = false;
    emitState();
    say(checkpoint.mode === 'atlas' ? 'Undid draft lesson and restored previous Atlas view.' : 'Undid last AI lesson edit.');
    return { ok: true };
  }

  function startNewSession() {
    if (isBusy()) return false;
    agent.clearUndo();
    turns = [];
    pendingClarification = null;
    activeTopicEntities = [];
    activeTopicConcepts = [];
    suggestedFollowUps = [];
    lessonUndoStack = [];
    lessonIntentByKey.clear();
    latestDraftInfo = null;
    manualViewAdjusted = false;
    hasGeneratedExplanation = false;
    hasUncertainViewNotice = false;
    explanationText = INITIAL_EXPLANATION_TEXT;
    setCommandStatus('Started a new session.');
    emitState();
    say('Started a new assistant session.');
    return true;
  }

  function buildStateSnapshot() {
    reconcileSynchronizedState();
    reconcileLessonLineage();
    const modelStatus = getModelStatus();
    const generating = Boolean(activeOperation && !activeOperation.settled);
    const cancelling = cancellingOperations.size > 0;
    const busy = isBusy();
    const editable = Boolean(canEditView());
    const canReset = canResetAtlasView();
    const hasSnapshot = Boolean(getSnapshot());
    const viewConfirmed = isCurrentViewConfirmed();
    const canStop = isLoading || generating || cancelling;
    const hasUndo = agent.canUndo();
    const capabilityNotice = buildCapabilityNotice();
    const activeLessonCtx = readLessonContext();
    const inLessonMode = Boolean(activeLessonCtx);
    const canDraftLessons = typeof openDraftLesson === 'function';
    const canReviseLesson = Boolean(inLessonMode && canDraftLessons);
    const canOpenAsLesson = Boolean(!inLessonMode && canDraftLessons && hasSnapshot);
    const canUndoLesson = Boolean(lessonUndoStack.length > 0 && typeof restoreLessonCheckpoint === 'function' && !busy);
    const lessonUndoTarget = canUndoLesson ? (lessonUndoStack.at(-1)?.meta ?? null) : null;
    const canDownloadDraft = Boolean(getDownloadableDraftSource() && !busy);

    const modelStatusText =
      modelStatusOverride !== null
        ? modelStatusOverride
        : assistantMode === 'deterministic'
          ? 'Built-in instant mode active — no local AI model downloaded.'
          : formatModelStatus(modelStatus, getCurrentIdleContext());

    let viewNoteText = '';
    let showViewNote = false;
    if (!viewConfirmed) {
      viewNoteText =
        `View state could not be confirmed after a viewer error, so Explain view is paused until you ${formatUncertainViewRecoveryHint({ includeUndoRetry: true })}.`;
      showViewNote = true;
    } else if (canReviseLesson) {
      viewNoteText = lessonActionMode === 'insert'
        ? 'Insert slide mode: adds a new slide immediately after the current slide and auto-saves locally as [DRAFT].'
        : lessonActionMode === 'refine'
          ? 'Refine slide mode: updates the active slide in place and auto-saves locally as [DRAFT].'
          : 'Ask mode: answers questions about this slide (or switches automatically when you ask to refine or insert).';
      showViewNote = true;
    } else if (!editable) {
      viewNoteText =
        'Lesson or readable mode: Ask answers read-only questions grounded in this view without editing the 3D scene.';
      showViewNote = true;
    } else if (manualViewAdjusted && turns.length > 0) {
      viewNoteText = 'View adjusted manually — follow-ups continue from the current 3D view.';
      showViewNote = true;
    }

    const defaultSuggestions = inLessonMode || !editable
      ? (canReviseLesson
          ? ['Explain this view', 'Add a follow-up scene', 'Add a quick check']
          : LESSON_SUGGESTIONS)
      : ATLAS_SUGGESTIONS;
    const activeSuggestions =
      suggestedFollowUps.length > 0 ? suggestedFollowUps : defaultSuggestions;

    return Object.freeze({
      assistantMode,
      capabilityReport,
      capabilitySummaryText: capabilityNotice.text,
      showCapabilityNotice: capabilityNotice.show,
      canUseLocalLlm: Boolean(capabilityReport.localLlmEligible),
      showModeToggle: Boolean(
        assistantMode === 'deterministic' ||
          !capabilityReport.localLlmEligible ||
          capabilityReport.platform.isMobile ||
          capabilityReport.runtime.wasmVariant === 'compat' ||
          Boolean(fallbackReason),
      ),
      fallbackReason,
      selectedModelId,
      selectedDeviceMode,
      gpuSupport,
      recommended,
      opfsSupported,
      modelStatus,
      modelStatusText,
      hideInlineLicenseLinks:
        assistantMode === 'deterministic' ||
        (modelStatus.modelId === 'local-gguf' && modelStatus.state !== 'idle'),
      progress: progressState ? Object.freeze({ ...progressState }) : null,
      commandStatusText,
      explanationBadge: AI_DISCLOSURE_LABEL,
      explanationText,
      turns: Object.freeze([...turns]),
      suggestedFollowUps: Object.freeze([...activeSuggestions]),
      canStartNewSession: turns.length > 0 && !busy,
      canOpenAsLesson,
      canReviseLesson,
      canUndoLesson,
      lessonUndoTarget,
      canDownloadDraft,
      lessonActionMode,
      lessonInputMode,
      lessonEditMode: typeof isLessonEditMode === 'function' ? Boolean(isLessonEditMode()) : true,
      workingProgress: workingProgress ? Object.freeze({ ...workingProgress }) : null,
      cachedModels: Object.freeze({ ...cachedModels }),
      selectedModelCached: Boolean(cachedModels[selectedModelId]),
      hasCachedModel: Boolean(cachedModels[selectedModelId]),
      activeLessonSceneNumber: activeLessonCtx && Number.isInteger(activeLessonCtx.activeSceneIndex) && activeLessonCtx.activeSceneIndex >= 0
        ? activeLessonCtx.activeSceneIndex + 1
        : null,
      activeLessonTitle: activeLessonCtx?.title ?? '',
      hasPendingClarification: Boolean(pendingClarification),
      manualViewAdjusted,
      cacheStatusText,
      viewNoteText,
      showViewNote,
      hideSuggestions: false,
      isLoading,
      isGenerating: generating,
      isCancelling: cancelling,
      isClearingCache,
      isCheckingCache,
      isUndoing,
      busy,
      editable,
      canReset,
      hasSnapshot,
      viewConfirmed,
      canStop,
      canUndo: hasUndo,
      canUnload:
        !isClearingCache &&
        (isLoading ||
          generating ||
          cancelling ||
          modelStatus.state === 'ready' ||
          modelStatus.state === 'error'),
      canSubmit: !busy && (editable || (hasSnapshot && viewConfirmed)),
      canExplain: hasSnapshot && viewConfirmed && !busy,
    });
  }

  function emitState() {
    const snap = buildStateSnapshot();
    if (typeof onStateChange === 'function') {
      onStateChange(snap);
    }
    return snap;
  }

  function clearOperationTimer(op) {
    if (op?.stopTimer != null) {
      clearTimeout(op.stopTimer);
      op.stopTimer = null;
    }
  }

  async function forceRescueUnload(op, expectedGeneration = op?.runtimeGeneration) {
    if (!op || op.rescued || (op.settled && !cancellingOperations.has(op))) return;
    if (expectedGeneration !== runtimeGeneration) {
      clearOperationTimer(op);
      cancellingOperations.delete(op);
      if (activeOperation === op) {
        activeOperation = null;
      }
      emitState();
      return;
    }
    op.rescued = true;
    op.settled = true;
    clearOperationTimer(op);
    cancellingOperations.delete(op);
    if (activeOperation === op) {
      activeOperation = null;
      workingProgress = null;
      activeBuildKey = null;
    }
    if (typeof op.onForceRescue === 'function') {
      try {
        op.onForceRescue();
      } catch {
        // Ignore cleanup errors during forced rescue.
      }
    }
    const rescueGeneration = ++runtimeGeneration;
    setCommandStatus('Generation did not stop in time — unloading model to recover worker…');
    emitState();
    try {
      if (rescueGeneration === runtimeGeneration) {
        await runtime?.unload?.();
      }
    } catch {
      // Ignore teardown errors during rescue unload.
    }
    if (rescueGeneration === runtimeGeneration) {
      modelStatusOverride = null;
      progressState = null;
      setCommandStatus('Model unloaded after unresponsive generation.');
      emitState();
      say('Model unloaded after unresponsive generation.');
    }
  }

  function handleRuntimeProgress(event) {
    if (event?.phase === 'idle') {
      progressState = null;
      modelStatusOverride =
        event.reason === 'idle-timeout'
          ? 'Model unloaded after inactivity. Ask another question to reload it.'
          : null;
      emitState();
      return;
    }
    progressState = event
      ? {
          phase: event.phase ?? 'working',
          progress:
            typeof event.progress === 'number' && Number.isFinite(event.progress)
              ? Math.max(0, Math.min(100, Math.round(event.progress)))
              : 0,
          message: typeof event.message === 'string' ? event.message : '',
        }
      : null;
    if (event?.phase === 'ready') {
      modelStatusOverride = null;
    }
    emitState();
  }

  async function ensureRuntime() {
    if (runtime) return runtime;
    if (!runtimePromise) {
      runtimePromise = Promise.resolve()
        .then(() => loadRuntimeModule())
        .then((mod) => {
          if (!mod || typeof mod.createBrowserLlmRuntime !== 'function') {
            throw new Error('Local LLM runtime module could not be initialized.');
          }
          const created = mod.createBrowserLlmRuntime({
            onProgress: handleRuntimeProgress,
          });
          runtime = created;
          return created;
        })
        .catch((err) => {
          runtimePromise = null;
          throw err;
        });
    }
    return runtimePromise;
  }

  function setSelectedModel(modelId, { markCustomized = true } = {}) {
    if (typeof modelId === 'string' && modelId) {
      selectedModelId = modelId;
    }
    if (markCustomized) {
      userCustomizedModel = true;
    }
    if (getModelStatus().state === 'idle') {
      modelStatusOverride = null;
    }
    emitState();
  }

  function setSelectedDevice(deviceMode, { markCustomized = true } = {}) {
    if (deviceMode === 'shared-gpu' || deviceMode === 'cpu') {
      selectedDeviceMode = deviceMode;
    }
    if (markCustomized) {
      userCustomizedDevice = true;
    }
    if (getModelStatus().state === 'idle') {
      modelStatusOverride = null;
    }
    emitState();
  }

  function syncSelections({ modelId, deviceMode } = {}) {
    if (typeof modelId === 'string' && modelId) {
      selectedModelId = modelId;
    }
    if (deviceMode === 'shared-gpu' || deviceMode === 'cpu') {
      selectedDeviceMode = deviceMode;
    }
  }

  async function loadModel({ allowAutoFallback = !userCustomizedDevice, ownerOp = null } = {}) {
    if (isBusyExcluding(ownerOp) || isRuntimeActive()) {
      return false;
    }

    // Reserve loading state synchronously before any await so UI disables controls
    // immediately and concurrent clicks cannot race the capability probe.
    runtimeGeneration += 1;
    if (ownerOp) {
      ownerOp.runtimeGeneration = runtimeGeneration;
    }
    isLoading = true;
    const myController = new AbortController();
    const onOwnerAbort = () => {
      if (!myController.signal.aborted) myController.abort();
    };
    if (ownerOp?.controller?.signal) {
      if (ownerOp.controller.signal.aborted) {
        isLoading = false;
        return false;
      }
      ownerOp.controller.signal.addEventListener('abort', onOwnerAbort, { once: true });
    }
    activeLoadController = myController;
    setCommandStatus('');
    const requestedModelId = selectedModelId || initialModelId || DEFAULT_MODEL_ID;
    modelStatusOverride = `Preparing ${getModelSpec(requestedModelId)?.name ?? requestedModelId}…`;
    progressState = { phase: 'downloading', progress: 0, message: 'Checking browser compatibility…' };
    emitState();

    let report;
    try {
      report = await probeCapabilities({ includeCacheProbe: false });
    } catch (probeErr) {
      ownerOp?.controller?.signal?.removeEventListener('abort', onOwnerAbort);
      if (activeLoadController === myController) {
        progressState = null;
        modelStatusOverride = `Load failed: ${probeErr?.message || 'capability probe failed'}`;
        isLoading = false;
        activeLoadController = null;
        emitState();
      }
      return false;
    }

    if (activeLoadController !== myController) {
      ownerOp?.controller?.signal?.removeEventListener('abort', onOwnerAbort);
      return false;
    }
    if (myController.signal.aborted) {
      ownerOp?.controller?.signal?.removeEventListener('abort', onOwnerAbort);
      progressState = null;
      modelStatusOverride = 'Model load cancelled.';
      isLoading = false;
      activeLoadController = null;
      emitState();
      return false;
    }

    if (!report.localLlmEligible) {
      const reason = getCapabilityBlockerSummary(report);
      assistantMode = 'deterministic';
      fallbackReason = reason;
      progressState = null;
      modelStatusOverride = `Local model unavailable on this device: ${reason}`;
      setCommandStatus('Switched to built-in instant mode (no download required).');
      isLoading = false;
      activeLoadController = null;
      emitState();
      return false;
    }

    if (!userCustomizedModel && getModelSpec(recommended.modelId)) {
      selectedModelId = recommended.modelId;
    }
    if (!userCustomizedDevice) {
      selectedDeviceMode =
        recommended.executionMode === 'shared-gpu' && gpuSupport.available
          ? 'shared-gpu'
          : 'cpu';
    } else if (selectedDeviceMode === 'shared-gpu' && !gpuSupport.available) {
      selectedDeviceMode = 'cpu';
    }

    const modelId = selectedModelId || initialModelId || DEFAULT_MODEL_ID;
    const executionMode =
      selectedDeviceMode === 'shared-gpu' && gpuSupport.available ? 'shared-gpu' : 'cpu';
    const fallbackChain = allowAutoFallback
      ? buildAssistantFallbackChain({
          selectedModelId: modelId,
          selectedDeviceMode: executionMode,
          userCustomizedModel,
          userCustomizedDevice,
          capabilityReport: report,
        })
      : [
          {
            modelId,
            executionMode,
            contextLength: recommended.contextLength ?? ASSISTANT_CONTEXT_LENGTH,
            kvCacheQuant: recommended.kvCacheQuant ?? null,
            parallelDownloads: recommended.parallelDownloads ?? 6,
            downloadConnections: recommended.downloadConnections ?? 2,
            label: `${getModelSpec(modelId)?.name ?? modelId} (${executionMode})`,
            reason: 'primary',
          },
        ];

    if (fallbackChain.length === 0) {
      const reason = getCapabilityBlockerSummary(report);
      assistantMode = 'deterministic';
      fallbackReason = reason;
      progressState = null;
      modelStatusOverride = `Local model unavailable on this device: ${reason}`;
      isLoading = false;
      activeLoadController = null;
      emitState();
      return false;
    }

    const firstStep = fallbackChain[0];
    modelStatusOverride = `Preparing ${getModelSpec(firstStep.modelId)?.name ?? firstStep.modelId}…`;
    progressState = { phase: 'downloading', progress: 0, message: 'Starting model load…' };
    emitState();

    try {
      const rt = await ensureRuntime();
      if (activeLoadController !== myController) return false;
      if (myController.signal.aborted) {
        progressState = null;
        modelStatusOverride = 'Model load cancelled.';
        return false;
      }

      let lastErr = null;
      let succeeded = false;
      let loadedStepModelId = null;
      for (let i = 0; i < fallbackChain.length; i += 1) {
        const step = fallbackChain[i];
        if (activeLoadController !== myController) return false;
        if (i > 0) {
          selectedModelId = step.modelId;
          selectedDeviceMode = step.executionMode;
          const retryNote =
            step.reason === 'gpu-fallback'
              ? 'Shared GPU unavailable — switching to CPU…'
              : step.reason === 'compact-model-fallback'
                ? 'Retrying with compact LFM2.5 1.2B on CPU…'
                : 'Retrying with reduced memory settings (LFM2.5 1.2B, ctx 1024, q8_0)…';
          modelStatusOverride = retryNote;
          progressState = { phase: 'loading', progress: 0, message: retryNote };
          emitState();
        }
        try {
          await rt.load({
            modelId: step.modelId,
            executionMode: step.executionMode,
            contextLength: step.contextLength,
            ...(step.kvCacheQuant ? { kvCacheQuant: step.kvCacheQuant } : {}),
            parallelDownloads: step.parallelDownloads,
            downloadConnections: step.downloadConnections,
            signal: myController.signal,
          });
          activeContextLength = step.contextLength ?? ASSISTANT_CONTEXT_LENGTH;
          succeeded = true;
          loadedStepModelId = step.modelId;
          fallbackReason = null;
          assistantMode = 'local-llm';
          break;
        } catch (stepErr) {
          if (isAbortError(stepErr, myController.signal)) {
            throw stepErr;
          }
          lastErr = stepErr;
        }
      }

      if (!succeeded) {
        throw lastErr ?? new Error('Unable to load any compatible local model.');
      }
      if (activeLoadController !== myController) return false;
      assistantMode = 'local-llm';
      fallbackReason = null;
      modelStatusOverride = null;
      if (loadedStepModelId && loadedStepModelId !== 'local-gguf') {
        cachedModels[loadedStepModelId] = true;
      }
      const snap = emitState();
      say(snap.modelStatusText);
      return true;
    } catch (err) {
      if (activeLoadController !== myController) return false;
      progressState = null;
      if (isAbortError(err, myController.signal)) {
        modelStatusOverride = 'Model load cancelled.';
      } else {
        const msg = err?.message || 'unable to load model';
        fallbackReason = msg;
        modelStatusOverride = `Load failed: ${msg}`;
      }
      return false;
    } finally {
      ownerOp?.controller?.signal?.removeEventListener('abort', onOwnerAbort);
      if (activeLoadController === myController) {
        isLoading = false;
        activeLoadController = null;
        emitState();
      }
    }
  }

  async function loadLocalFiles(files) {
    if (isBusy() || isRuntimeActive()) {
      return false;
    }
    if (!Array.isArray(files) || files.length === 0) return false;

    const executionMode =
      selectedDeviceMode === 'shared-gpu' && gpuSupport.available ? 'shared-gpu' : 'cpu';

    runtimeGeneration += 1;
    isLoading = true;
    const myController = new AbortController();
    activeLoadController = myController;
    setCommandStatus('');
    modelStatusOverride = `Loading ${files.length} local GGUF file${files.length === 1 ? '' : 's'}…`;
    progressState = { phase: 'loading', progress: 10, message: 'Validating local GGUF header…' };
    emitState();

    try {
      const rt = await ensureRuntime();
      if (activeLoadController !== myController) return false;
      if (myController.signal.aborted) {
        progressState = null;
        modelStatusOverride = 'Local model load cancelled.';
        return false;
      }
      const localCtx = recommended.contextLength ?? ASSISTANT_CONTEXT_LENGTH;
      await rt.load({
        localModelBlobs: files,
        executionMode,
        contextLength: localCtx,
        ...(recommended.kvCacheQuant ? { kvCacheQuant: recommended.kvCacheQuant } : {}),
        signal: myController.signal,
      });
      activeContextLength = localCtx;
      if (activeLoadController !== myController) return false;
      assistantMode = 'local-llm';
      fallbackReason = null;
      modelStatusOverride = null;
      const snap = emitState();
      say(snap.modelStatusText);
      return true;
    } catch (err) {
      if (activeLoadController !== myController) return false;
      progressState = null;
      if (isAbortError(err, myController.signal)) {
        modelStatusOverride = 'Local model load cancelled.';
      } else {
        modelStatusOverride = `Local GGUF load failed: ${err?.message || 'unable to load local file(s)'}`;
      }
      return false;
    } finally {
      if (activeLoadController === myController) {
        isLoading = false;
        activeLoadController = null;
        emitState();
      }
    }
  }

  async function ensureModelLoaded({ ownerOp = null } = {}) {
    if (runtime) {
      const state = getModelStatus().state;
      if (state === 'generating' || state === 'loading') {
        return { ok: false, reason: 'busy' };
      }
      if (state === 'ready') {
        const readyId = getModelStatus().modelId;
        if (readyId && readyId !== 'local-gguf') cachedModels[readyId] = true;
        return isBusyExcluding(ownerOp) ? { ok: false, reason: 'busy' } : { ok: true };
      }
    }
    if (isBusyExcluding(ownerOp)) {
      return { ok: false, reason: 'busy' };
    }
    const loaded = await loadModel({ allowAutoFallback: !userCustomizedDevice, ownerOp });
    return loaded ? { ok: true } : { ok: false, reason: 'load-failed' };
  }

  async function unloadModel() {
    if (isClearingCache) return;
    runtimeGeneration += 1;
    const prevController = activeLoadController;
    activeLoadController = null;
    isLoading = false;
    if (prevController && !prevController.signal.aborted) {
      prevController.abort();
    }
    if (activeOperation && !activeOperation.settled) {
      const prevOp = activeOperation;
      prevOp.settled = true;
      prevOp.rescued = true;
      clearOperationTimer(prevOp);
      if (!prevOp.controller.signal.aborted) {
        prevOp.controller.abort();
      }
      activeOperation = null;
      workingProgress = null;
      activeBuildKey = null;
      prevOp.onForceRescue?.();
    }
    for (const c of cancellingOperations) {
      c.rescued = true;
      clearOperationTimer(c);
      c.onForceRescue?.();
    }
    cancellingOperations.clear();
    try {
      await runtime?.unload?.();
    } catch {
      // Ignore teardown errors on explicit unload.
    }
    progressState = null;
    modelStatusOverride = null;
    setCommandStatus('Model unloaded.');
    emitState();
    say('Local model unloaded.');
  }

  async function checkCache() {
    if (isCheckingCache || isBusy()) {
      return null;
    }
    isCheckingCache = true;
    cacheStatusText = 'Checking browser OPFS model cache…';
    emitState();
    try {
      const rt = await ensureRuntime();
      const summary = await rt.getCacheSummary();
      const nextCached = Object.create(null);
      for (const m of Array.isArray(summary?.models) ? summary.models : []) {
        if (m?.modelId && m.valid === true) {
          nextCached[m.modelId] = true;
        }
      }
      cachedModels = nextCached;
      cacheProbeDone = true;
      cacheStatusText = formatCacheSummary(summary);
      return summary;
    } catch (err) {
      cacheStatusText = `Could not inspect cache: ${err?.message || 'OPFS check failed'}`;
      return null;
    } finally {
      isCheckingCache = false;
      emitState();
    }
  }

  async function clearCache() {
    if (isBusy()) {
      return null;
    }
    runtimeGeneration += 1;
    isClearingCache = true;
    cacheStatusText = 'Clearing cached models…';
    emitState();
    try {
      const rt = await ensureRuntime();
      const summary = await rt.clearCache();
      cachedModels = Object.create(null);
      cacheProbeDone = true;
      progressState = null;
      modelStatusOverride = null;
      cacheStatusText = formatCacheSummary(summary);
      emitState();
      say('Cached models cleared.');
      return summary;
    } catch (err) {
      cacheStatusText = `Failed to clear cache: ${err?.message || 'OPFS clear failed'}`;
      return null;
    } finally {
      isClearingCache = false;
      emitState();
    }
  }

  function isContextOverflowErr(err) {
    return Boolean(
      err &&
        typeof err === 'object' &&
        (err.code === 'CONTEXT_OVERFLOW' || err.type === 'exceed_context_size_error'),
    );
  }

  async function runDualTurn(captured, { useDeterministic = false, mode = 'ask' } = {}) {
    if (isBusy() || (!useDeterministic && isRuntimeActive())) {
      return { ok: false, reason: 'busy' };
    }
    if (isSubmissionStale(captured)) {
      return { ok: false, stale: true };
    }
    const activeLlm = useDeterministic ? deterministicLlm : runtime;
    if (!useDeterministic && (!runtime || getModelStatus().state !== 'ready')) {
      setCommandStatus('Load a model before asking the assistant.');
      emitState();
      return { ok: false, reason: 'not-ready' };
    }

    const canAttemptView = mode !== 'explain' && Boolean(canEditView());
    const op = {
      kind: canAttemptView ? 'view' : 'explain',
      submissionId: captured.submissionId,
      runtimeGeneration,
      controller: new AbortController(),
      stopping: false,
      stopTimer: null,
      settled: false,
      rescued: false,
      superseded: false,
    };
    activeOperation = op;

    const grounding = typeof getGrounding === 'function' ? getGrounding() : undefined;
    const catalog = getCatalog();
    const history = formatConversationHistory(turns, {
      contextLength: useDeterministic ? 2048 : activeContextLength,
    });
    const lessonContext = readLessonContext();
    const detectedIntent = mode !== 'explain'
      ? classifyLessonIntent(captured.text, { isLessonMode: Boolean(lessonContext) })
      : 'ask';
    const lessonIntent = mode !== 'explain' && lessonContext && detectedIntent !== 'create-lesson'
      ? (lessonActionMode === 'insert'
          ? 'revise-insert-scene'
          : lessonActionMode === 'refine'
            ? 'revise-refine-scene'
            : detectedIntent)
      : detectedIntent;

    // --- Draft lesson creation or in-browser follow-up revision ---
    if (
      mode !== 'explain'
      && typeof openDraftLesson === 'function'
      && (lessonIntent === 'create-lesson' || (lessonContext && lessonIntent !== 'ask'))
    ) {
      op.kind = 'lesson';
      const shouldActivate = () =>
        !op.rescued && !op.superseded && !op.controller.signal.aborted && !isSubmissionStale(captured);
      try {
        if (lessonIntent === 'create-lesson') {
          const snap = getSnapshot();
          if (!snap) {
            setCommandStatus('No active view snapshot is available to create a draft lesson.');
            emitState();
            return { ok: false, reason: 'no-snapshot' };
          }
          const resolvedTitle = generateDraftLessonTitle({
            turns,
            snapshot: snap,
            catalog,
            grounding,
          });
          const compiled = composeLessonFromTurns({
            turns,
            snapshot: snap,
            catalog,
            title: resolvedTitle,
          });
          const activated = await openDraftLesson(compiled.markdown, {
            targetSceneIndex: 0,
            expectedSceneCount: compiled.expectedSceneCount,
            baseLessonId: null,
            existingLessonId: null,
            aiGenerated: true,
            preserveAssistantSession: true,
            shouldActivate,
          });
          if (activated?.stale || op.rescued || op.superseded || op.controller.signal.aborted) {
            if (op.controller.signal.aborted && !op.superseded) {
              setCommandStatus('Draft lesson creation stopped.');
              explanationText = 'Draft lesson creation stopped.';
              emitState();
            }
            return { ok: false, stale: true };
          }
          if (!activated?.ok) {
            const diag = Array.isArray(activated?.diagnostics)
              ? activated.diagnostics.map((d) => d.message || d.code).join(' · ')
              : 'Draft lesson failed validation.';
            const statusMsg = 'Draft lesson rejected by validator — current view unchanged.';
            setCommandStatus(statusMsg);
            explanationText = `Could not open draft lesson: ${diag}`;
            hasGeneratedExplanation = true;
            recordTurn({
              userText: captured.text,
              viewStatus: 'clarify',
              viewSummary: statusMsg,
              clarificationReason: diag,
              assistantText: explanationText,
              snapshot: snap,
            });
            emitState();
            return { ok: false, diagnostics: activated?.diagnostics ?? [] };
          }
          pushLessonCheckpoint(activated.checkpoint, activated.activeLessonKey ?? null, {
            kind: 'create-lesson',
            count: activated.sceneCount ?? compiled.sceneCount,
          });
          latestDraftInfo = {
            filename: compiled.filename,
            markdown: activated.source ?? compiled.markdown,
            title: activated.title ?? compiled.title,
            lessonKey: activated.activeLessonKey ?? null,
          };
          const saveNote = formatSaveOutcomeNote(activated);
          const statusMsg = `Opened draft lesson "${latestDraftInfo.title}" (${activated.sceneCount ?? compiled.sceneCount} scene${(activated.sceneCount ?? compiled.sceneCount) === 1 ? '' : 's'}).${activated.saved === false ? ' Not saved to storage.' : ''}`;
          const replyText = `${statusMsg} Marked [DRAFT] (${AI_DRAFT_BOUNDARY_TITLE}). ${saveNote} Use follow-ups to revise or add checks.`;
          setCommandStatus(statusMsg);
          explanationText = replyText;
          hasGeneratedExplanation = true;
          recordTurn({
            userText: captured.text,
            viewStatus: 'applied',
            viewSummary: statusMsg,
            assistantText: replyText,
            snapshot: snap,
          });
          emitState();
          say(statusMsg);
          return {
            ok: true,
            applied: true,
            draftLesson: true,
            saved: activated.saved !== false,
            saveReason: activated.saveReason ?? (activated.saved === false ? 'unavailable' : 'saved'),
            viewStatus: 'applied',
            text: replyText,
            disclosure: AI_DISCLOSURE_LABEL,
          };
        }

        // In-browser revision of the active lesson into an unsaved [DRAFT] copy.
        if (typeof lessonContext.source !== 'string' || !lessonContext.source.trim()) {
          const msg = 'Active lesson source is unavailable for draft revision.';
          setCommandStatus(msg);
          emitState();
          return { ok: false, reason: 'no-source' };
        }
        const activeSnap = getSnapshot();
        let targetSnapshot = activeSnap;
        let viewPlannedApplied = false;
        let viewSummaryNote = '';
        const wantsCallout =
          lessonIntent === 'revise-callout'
          || (lessonIntent === 'revise-refine-scene'
            && /\b(?:quick\s+check|check|quiz|question|callout|predict(?:ion)?|retrieval|active\s+recall|transfer|boundary)\b/i.test(captured.text));
        const wantsViewPlan =
          lessonIntent === 'revise-add-scene'
          || lessonIntent === 'revise-insert-scene'
          || lessonIntent === 'revise-update-view'
          || lessonIntent === 'revise-refine-scene';
        if (activeSnap && wantsViewPlan) {
          const rawPlanQuery = captured.text
            .replace(/\b(?:add|append|insert|create)\s+(?:a\s+|another\s+)?(?:follow[- ]?up\s+|new\s+|next\s+)?(?:scene|slide)(?:\s+(?:after\s+this(?:\s+one)?|for|about|showing|with))?\s*/i, '')
            .replace(/\b(?:update|change|edit|modify|refine)\s+(?:this|the(?:\s+current)?)\s+(?:scene|slide)(?:'s)?\s+(?:view|camera|structures?|cutaway|opacity|hemispheres?|layers?|turntable)?\s*(?:to\s+(?:show\s+)?)?/i, '')
            .replace(/\s+\b(?:in|for|on)\s+this\s+(?:scene|slide)\b/i, '')
            .replace(/\b(?:and\s+)?(?:add|include|append)\s+(?:a\s+)?(?:quick\s+check|check|quiz|question|callout|predict(?:ion)?(?:\s+prompt)?|retrieval(?:\s+prompt)?|transfer(?:\s+prompt)?|boundary(?:\s+note)?)\b.*$/i, '')
            .trim();
          const probeQuery = rawPlanQuery || captured.text;
          const EXPLICIT_3D_EDIT_RE = /\b(?:show|hide|isolate|focus|cutaway|cut\s+away|sliced?|opacity|transparent|opaque|hemisphere|camera|rotate|zoom|turntable|pause|play|resume|posterior|anterior|lateral|dorsal|ventral|left|right)\b/i;
          const refineProbe = lessonIntent === 'revise-refine-scene' || lessonIntent === 'revise-insert-scene'
            ? extractExploratoryViewQuery(probeQuery, {
                grounding,
                snapshot: activeSnap,
                catalog,
              })
            : null;
          const shouldAttemptPlan = lessonIntent === 'revise-refine-scene' || lessonIntent === 'revise-insert-scene'
            ? (refineProbe?.kind === 'plan'
              || (refineProbe?.kind === 'clarify' && !wantsCallout && EXPLICIT_3D_EDIT_RE.test(probeQuery)))
            : (rawPlanQuery.length > 0 || lessonIntent === 'revise-update-view');
          if (shouldAttemptPlan) {
            const planQuery = refineProbe?.viewQuery || probeQuery;
            let draftSnap = structuredClone(activeSnap);
            const draftAgent = createAtlasCommandAgent({
              getSnapshot: () => draftSnap,
              getCatalog: () => catalog,
              ...(grounding !== undefined ? { getGrounding: () => grounding } : {}),
              canEditView: () => true,
              applyCommands: (cmds) => {
                draftSnap = applySceneCommands(draftSnap, cmds, catalog);
                return true;
              },
            });
            setCommandStatus(
              lessonIntent === 'revise-insert-scene'
                ? 'Planning inserted slide view…'
                : 'Planning draft lesson scene…',
            );
            emitState();
            const draftPlan = await draftAgent.plan(activeLlm, planQuery, {
              signal: op.controller.signal,
              conversationHistory: history,
            });
            if (op.rescued || op.superseded || op.controller.signal.aborted || isSubmissionStale(captured)) {
              if (op.controller.signal.aborted && !op.superseded) {
                setCommandStatus('Draft lesson update stopped.');
                explanationText = 'Draft lesson update stopped.';
                emitState();
              }
              return { ok: false, stale: true };
            }
            if (draftPlan?.applied) {
              targetSnapshot = draftSnap;
              viewPlannedApplied = true;
              viewSummaryNote = typeof draftPlan.explanation === 'string' ? draftPlan.explanation.trim() : '';
            } else if (draftPlan?.noChangeReason === 'already_satisfied' && lessonIntent === 'revise-update-view') {
              const statusMsg = 'Scene already matches that view — draft unchanged.';
              const replyText = (typeof draftPlan.explanation === 'string' && draftPlan.explanation.trim())
                || 'This scene already displays the requested view, so no new draft revision was created.';
              setCommandStatus(statusMsg);
              explanationText = replyText;
              hasGeneratedExplanation = true;
              recordTurn({
                userText: captured.text,
                viewStatus: 'already_satisfied',
                viewSummary: statusMsg,
                assistantText: replyText,
                snapshot: activeSnap,
              });
              emitState();
              return {
                ok: true,
                applied: false,
                noChangeReason: 'already_satisfied',
                viewStatus: 'already_satisfied',
                text: replyText,
                disclosure: AI_DISCLOSURE_LABEL,
              };
            } else if (
              lessonIntent === 'revise-update-view'
              || ((lessonIntent === 'revise-add-scene' || lessonIntent === 'revise-insert-scene' || lessonIntent === 'revise-refine-scene')
                && draftPlan?.noChangeReason !== 'already_satisfied')
            ) {
              const reason =
                (typeof draftPlan?.intentReason === 'string' && draftPlan.intentReason.trim())
                || (typeof draftPlan?.explanation === 'string' && draftPlan.explanation.trim())
                || formatPlanDiagnostics(draftPlan).replace(/^View unchanged —\s*/, '');
              const clarifyRes = await streamGroundedExplanation(activeLlm, {
                snapshot: activeSnap,
                catalog,
                ...(grounding !== undefined ? { grounding } : {}),
                fidelityIds: typeof getFidelityIds === 'function' ? getFidelityIds() : [],
                question: captured.text,
                history,
                viewOutcome: {
                  status: 'clarify',
                  clarificationReason: reason,
                  suggestedOptions: ['Simplify this scene', 'Add a quick check', 'Explain this view'],
                },
                lessonContext,
                signal: op.controller.signal,
              });
              if (op.rescued || op.superseded || op.controller.signal.aborted || isSubmissionStale(captured)) {
                return { ok: false, stale: true };
              }
              const statusMsg = 'Draft unchanged — clarification requested below.';
              let replyText = String(clarifyRes?.text ?? '').trim() || reason;
              if (!replyText.includes('?') && reason && !replyText.includes(reason)) {
                replyText = `${replyText}\n\n${reason}`;
              }
              setCommandStatus(statusMsg);
              explanationText = replyText;
              hasGeneratedExplanation = true;
              recordTurn({
                userText: captured.text,
                viewStatus: 'clarify',
                viewSummary: statusMsg,
                clarificationReason: reason,
                suggestedOptions: ['Simplify this scene', 'Add a quick check', 'Explain this view'],
                assistantText: replyText,
                snapshot: activeSnap,
              });
              emitState();
              say(statusMsg);
              return {
                ok: true,
                applied: false,
                noChangeReason: 'clarify',
                viewStatus: 'clarify',
                text: replyText,
                disclosure: AI_DISCLOSURE_LABEL,
              };
            }
          }
        }

        setCommandStatus('Drafting lesson text…');
        emitState();
        const explainRes = await streamGroundedExplanation(activeLlm, {
          snapshot: targetSnapshot,
          catalog,
          ...(grounding !== undefined ? { grounding } : {}),
          fidelityIds: typeof getFidelityIds === 'function' ? getFidelityIds() : [],
          question: captured.text,
          history,
          viewOutcome: {
            status: 'applied',
            commandCount: 0,
            summary: viewSummaryNote || `Drafting ${lessonIntent.replace('revise-', '')} for lesson`,
          },
          lessonContext,
          signal: op.controller.signal,
        });
        if (op.rescued || op.superseded || op.controller.signal.aborted || isSubmissionStale(captured)) {
          if (op.controller.signal.aborted && !op.superseded) {
            setCommandStatus('Draft lesson update stopped.');
            explanationText = 'Draft lesson update stopped.';
            emitState();
          }
          return { ok: false, stale: true };
        }
        const generatedText = String(explainRes?.text ?? '').trim();

        let revisionOp;
        const resolvedCalloutKind = /\bpredict/i.test(captured.text)
          ? 'predict'
          : /\bretrieval|active\s+recall/i.test(captured.text)
            ? 'retrieval'
            : /\btransfer/i.test(captured.text)
              ? 'transfer'
              : /\bboundary/i.test(captured.text)
                ? 'boundary'
                : 'check';
        if (lessonIntent === 'revise-insert-scene') {
          revisionOp = {
            kind: 'insert-scene-after',
            sceneId: lessonContext.sceneId,
            sceneIndex: lessonContext.activeSceneIndex ?? 0,
            activeSceneIndex: lessonContext.activeSceneIndex ?? 0,
            snapshot: targetSnapshot,
            title: buildGroundedSceneTitle({
              snapshot: targetSnapshot,
              viewSummary: viewSummaryNote,
              catalog,
              fallback: 'Inserted exploration slide',
            }),
            caption: viewSummaryNote || 'Slide inserted locally.',
            prose: generatedText || 'Inserted note drafted from the active viewer state.',
          };
        } else if (lessonIntent === 'revise-add-scene') {
          revisionOp = {
            kind: 'append-scene',
            snapshot: targetSnapshot,
            title: buildGroundedSceneTitle({
              snapshot: targetSnapshot,
              viewSummary: viewSummaryNote,
              catalog,
              fallback: 'Follow-up exploration',
            }),
            caption: viewSummaryNote || 'Follow-up view drafted locally.',
            prose: generatedText || 'Follow-up note drafted from the active viewer state.',
          };
        } else if (lessonIntent === 'revise-refine-scene') {
          revisionOp = {
            kind: 'refine-scene',
            sceneId: lessonContext.sceneId,
            sceneIndex: lessonContext.activeSceneIndex ?? 0,
            activeSceneIndex: lessonContext.activeSceneIndex ?? 0,
            ...(viewPlannedApplied ? { snapshot: targetSnapshot, ...(viewSummaryNote ? { caption: viewSummaryNote } : {}) } : {}),
            ...(wantsCallout
              ? {
                  callout: {
                    kind: resolvedCalloutKind,
                    title: `${resolvedCalloutKind === 'check' ? 'Quick check' : resolvedCalloutKind[0].toUpperCase() + resolvedCalloutKind.slice(1)} (AI draft)`,
                    prompt: generatedText || 'Which visible structure in this scene is schematic versus derived from atlas template data?',
                  },
                }
              : {
                  heading: 'AI draft summary',
                  prose: generatedText || 'Refined explanation drafted locally from the active scene.',
                }),
          };
        } else if (lessonIntent === 'revise-update-view') {
          revisionOp = {
            kind: 'update-scene-view',
            sceneId: lessonContext.sceneId,
            sceneIndex: lessonContext.activeSceneIndex ?? 0,
            activeSceneIndex: lessonContext.activeSceneIndex ?? 0,
            snapshot: targetSnapshot,
            ...(viewSummaryNote ? { caption: viewSummaryNote } : {}),
          };
        } else if (lessonIntent === 'revise-callout') {
          revisionOp = {
            kind: 'append-callout',
            sceneId: lessonContext.sceneId,
            sceneIndex: lessonContext.activeSceneIndex ?? 0,
            activeSceneIndex: lessonContext.activeSceneIndex ?? 0,
            calloutKind: resolvedCalloutKind,
            title: `${resolvedCalloutKind === 'check' ? 'Quick check' : resolvedCalloutKind[0].toUpperCase() + resolvedCalloutKind.slice(1)} (AI draft)`,
            prompt: generatedText || 'Which visible structure in this scene is schematic versus derived from atlas template data?',
          };
        } else {
          revisionOp = {
            kind: 'update-scene-prose',
            sceneId: lessonContext.sceneId,
            sceneIndex: lessonContext.activeSceneIndex ?? 0,
            activeSceneIndex: lessonContext.activeSceneIndex ?? 0,
            heading: 'AI draft summary',
            prose: generatedText || 'Simplified summary drafted locally from the current scene.',
          };
        }

        const revised = reviseLessonMarkdown(lessonContext.source, revisionOp, { catalog });
        const baseLessonId =
          lessonContext.baseLessonId
          ?? (lessonContext.sourceKind === 'reference' || lessonContext.sourceKind === 'override'
            ? lessonContext.lessonId
            : null);
        const existingLessonId = lessonContext.sourceKind === 'custom' ? lessonContext.lessonId : null;
        const activated = await openDraftLesson(revised.markdown, {
          targetSceneId: revised.targetSceneId,
          targetSceneIndex: revised.targetSceneIndex,
          expectedSceneCount: revised.expectedSceneCount,
          baseLessonId,
          existingLessonId,
          aiGenerated: true,
          preserveAssistantSession: true,
          shouldActivate,
        });
        if (activated?.stale || op.rescued || op.superseded || op.controller.signal.aborted) {
          if (op.controller.signal.aborted && !op.superseded) {
            setCommandStatus('Draft lesson update stopped.');
            explanationText = 'Draft lesson update stopped.';
            emitState();
          }
          return { ok: false, stale: true };
        }
        if (!activated?.ok) {
          const diag = Array.isArray(activated?.diagnostics)
            ? activated.diagnostics.map((d) => d.message || d.code).join(' · ')
            : 'Draft revision failed validation.';
          const statusMsg = 'Draft revision rejected by lesson validator — current lesson unchanged.';
          setCommandStatus(statusMsg);
          explanationText = `Revision rejected: ${diag}`;
          hasGeneratedExplanation = true;
          recordTurn({
            userText: captured.text,
            viewStatus: 'clarify',
            viewSummary: statusMsg,
            clarificationReason: diag,
            assistantText: explanationText,
            snapshot: activeSnap,
          });
          emitState();
          return { ok: false, diagnostics: activated?.diagnostics ?? [] };
        }
        pushLessonCheckpoint(activated.checkpoint, activated.activeLessonKey ?? null, {
          kind: lessonIntent === 'revise-insert-scene' || lessonIntent === 'revise-add-scene'
            ? 'insert-slides'
            : 'edit-slide',
          sceneId: revised.targetSceneId ?? lessonContext.sceneId ?? null,
          sceneIds: [revised.targetSceneId ?? lessonContext.sceneId].filter(Boolean),
          sceneIndex: Number.isInteger(revised.targetSceneIndex) ? revised.targetSceneIndex : lessonContext.activeSceneIndex,
          count: 1,
        });
        latestDraftInfo = {
          filename: slugFilename(activated.title || lessonContext.title),
          markdown: activated.source ?? revised.markdown,
          title: activated.title || lessonContext.title,
          lessonKey: activated.activeLessonKey ?? null,
        };
        const saveNote = activated.saved === false ? ` ${formatSaveOutcomeNote(activated)}` : '';
        const statusMsg =
          (lessonIntent === 'revise-insert-scene'
            ? `Inserted slide ${revised.targetSceneIndex + 1} into [DRAFT] lesson.`
            : lessonIntent === 'revise-add-scene'
              ? 'Added scene to [DRAFT] lesson.'
              : lessonIntent === 'revise-refine-scene'
                ? 'Refined slide in [DRAFT] lesson.'
                : lessonIntent === 'revise-update-view'
                  ? 'Updated [DRAFT] lesson scene view.'
                  : lessonIntent === 'revise-callout'
                    ? 'Added check callout to [DRAFT] lesson.'
                    : 'Updated [DRAFT] lesson prose.')
          + (activated.saved === false ? ' Not saved to storage.' : '');
        const replyText = `${generatedText || statusMsg}${saveNote}`;
        setCommandStatus(statusMsg);
        explanationText = replyText;
        hasGeneratedExplanation = true;
        recordTurn({
          userText: captured.text,
          viewStatus: 'applied',
          viewSummary: statusMsg,
          assistantText: replyText,
          snapshot: targetSnapshot,
        });
        emitState();
        say(statusMsg);
        return {
          ok: true,
          applied: true,
          revisedLesson: true,
          saved: activated.saved !== false,
          saveReason: activated.saveReason ?? (activated.saved === false ? 'unavailable' : 'saved'),
          viewStatus: 'applied',
          text: replyText,
          disclosure: AI_DISCLOSURE_LABEL,
        };
      } catch (err) {
        if (op.rescued || op.superseded || isSubmissionStale(captured)) {
          return { ok: false, stale: true };
        }
        if (isAbortError(err, op.controller.signal)) {
          setCommandStatus('Draft lesson update stopped.');
          explanationText = 'Draft lesson update stopped.';
        } else {
          const msg = err?.message || 'unable to revise draft lesson';
          setCommandStatus('Draft lesson update failed — current lesson unchanged.');
          explanationText = `Lesson revision failed: ${msg}`;
        }
        hasGeneratedExplanation = true;
        emitState();
        return { ok: false, error: err };
      } finally {
        op.settled = true;
        clearOperationTimer(op);
        cancellingOperations.delete(op);
        if (activeOperation === op) activeOperation = null;
        emitState();
      }
    }

    let viewResult = null;
    let viewOutcome = { status: canAttemptView ? 'unchanged' : 'read-only' };
    let hostStatus = '';
    let hostAnnouncement = '';
    let phase1Explanation = '';
    let streamedText = '';
    let resolvedViewQuery = captured.text;
    let extractionDomains = null;
    let suggestedOptions = [];

    try {
      // --- Phase 1: Attempt safe 3D view update (skipped on explicit read-only Explain or Lesson mode) ---
      if (canAttemptView) {
        const currentSnapshot = getSnapshot();
        const followUp = resolveFollowUpRequest(
          captured.text,
          { turns, pendingClarification, activeTopicEntities, activeTopicConcepts },
          { grounding, snapshot: currentSnapshot, catalog },
        );
        resolvedViewQuery = followUp.resolvedViewQuery || captured.text;
        const extraction = followUp.keepCurrentView
          ? { kind: 'unchanged', reason: 'keep-current-view' }
          : extractExploratoryViewQuery(resolvedViewQuery, {
              grounding,
              snapshot: currentSnapshot,
              catalog,
            });

        if (extraction.kind === 'unchanged') {
          viewOutcome = { status: 'unchanged' };
          hostStatus = 'Explaining current view…';
          setCommandStatus(hostStatus);
          emitState();
        } else if (extraction.kind === 'clarify') {
          extractionDomains = {
            focusSpecificEntityIds: [...(extraction.mentionedEntityIds ?? [])],
            clearTopicOnEmpty: true,
          };
          suggestedOptions = [...(extraction.suggestedOptions ?? [])];
          viewOutcome = {
            status: 'clarify',
            clarificationReason: extraction.reason,
            suggestedOptions,
          };
          phase1Explanation = extraction.reason;
          hostStatus = 'View unchanged — clarification requested below.';
          hostAnnouncement = hostStatus;
          setCommandStatus(hostStatus);
          emitState();
        } else {
          extractionDomains = extraction.domains ?? null;
          setCommandStatus(
            useDeterministic
              ? 'Applying built-in instant view command…'
              : 'Planning allowlisted view commands…',
          );
          emitState();

          const planMaxTokens = !useDeterministic && activeContextLength <= 1024 ? 220 : undefined;
          viewResult = await agent.plan(activeLlm, extraction.viewQuery, {
            signal: op.controller.signal,
            conversationHistory: history,
            ...(planMaxTokens !== undefined ? { maxTokens: planMaxTokens } : {}),
            onProgress: ({ turn, tokens, elapsedMs }) => {
              if (op.rescued || op.superseded || op.controller.signal.aborted || isSubmissionStale(captured)) {
                return;
              }
              const sec = (elapsedMs / 1000).toFixed(1);
              setCommandStatus(
                turn > 1
                  ? `Refining view (pass ${turn})… ${tokens} tokens (${sec}s)`
                  : `Planning view… ${tokens} tokens (${sec}s)`,
              );
              emitState();
            },
          });

          // Retry Phase 1 once without conversation history on COMMAND_CONTEXT_OVERFLOW.
          const isPlanOverflow = (r) =>
            Boolean(r?.diagnostics?.some((d) => d?.code === 'COMMAND_CONTEXT_OVERFLOW'));
          if (
            !op.rescued
            && !op.superseded
            && !op.controller.signal.aborted
            && !isSubmissionStale(captured)
            && isPlanOverflow(viewResult)
            && history.length > 0
          ) {
            setCommandStatus('Retrying view plan with shorter context…');
            emitState();
            viewResult = await agent.plan(activeLlm, extraction.viewQuery, {
              signal: op.controller.signal,
              conversationHistory: [],
              ...(planMaxTokens !== undefined ? { maxTokens: planMaxTokens } : {}),
            });
          }

          if (op.rescued || op.superseded) {
            return { ok: false, stale: true };
          }
          if (viewResult?.stale || (isSubmissionStale(captured) && !viewResult?.applied)) {
            return { ok: false, stale: true };
          }

          if (isRecoveryFailureResult(viewResult)) {
            viewRecoveryUncertain = true;
            const hint = formatUncertainViewRecoveryHint({ includeUndoRetry: true });
            const message =
              `View update failed and complete rollback could not be confirmed; the view may have changed. To resynchronize, ${hint}.`;
            setCommandStatus(message, { isRecoveryWarning: true });
            explanationText =
              `View state could not be confirmed after a viewer error; Explain view is paused until you ${hint}.`;
            hasGeneratedExplanation = false;
            hasUncertainViewNotice = true;
            emitState();
            say(message);
            return viewResult;
          }

          if (viewResult?.applied && Array.isArray(viewResult.commands) && viewResult.commands.length > 0) {
            viewRecoveryUncertain = false;
            const count = viewResult.commands.length;
            phase1Explanation = typeof viewResult.explanation === 'string' ? viewResult.explanation.trim() : '';
            viewOutcome = {
              status: 'applied',
              commandCount: count,
              summary: phase1Explanation,
            };
            hostStatus = `Applied ${count} view command${count === 1 ? '' : 's'}.`;
            hostAnnouncement = hostStatus;
            setCommandStatus(hostStatus);
            if (phase1Explanation) {
              explanationText = phase1Explanation;
              hasGeneratedExplanation = true;
              hasUncertainViewNotice = false;
            }
            emitState();
          } else if (viewResult?.ok && viewResult.noChangeReason === 'already_satisfied') {
            phase1Explanation = typeof viewResult.explanation === 'string' ? viewResult.explanation.trim() : '';
            viewOutcome = { status: 'already_satisfied', summary: phase1Explanation };
            hostStatus = 'View already shows the requested view.';
            hostAnnouncement = hostStatus;
            setCommandStatus(hostStatus);
            if (phase1Explanation) {
              explanationText = phase1Explanation;
              hasGeneratedExplanation = true;
              hasUncertainViewNotice = false;
            }
            emitState();
          } else if (viewResult?.ok && viewResult.noChangeReason === 'clarify') {
            const rawReason =
              (typeof viewResult.intentReason === 'string' && viewResult.intentReason.trim()) ||
              (typeof viewResult.explanation === 'string' && viewResult.explanation.trim()) ||
              'Could you clarify which structure, hemisphere, or view you would like?';
            suggestedOptions = ['Show memory regions', 'Show dorsal stream', 'Explain this view'];
            phase1Explanation =
              typeof viewResult.explanation === 'string' && viewResult.explanation.trim()
                ? viewResult.explanation.trim()
                : rawReason;
            viewOutcome = {
              status: 'clarify',
              clarificationReason: rawReason,
              suggestedOptions,
            };
            hostStatus = 'View unchanged — clarification requested below.';
            hostAnnouncement = hostStatus;
            setCommandStatus(hostStatus);
            explanationText = phase1Explanation;
            hasGeneratedExplanation = true;
            hasUncertainViewNotice = false;
            emitState();
          } else if (viewResult?.diagnostics?.some((d) => d?.code === 'COMMAND_CONTEXT_OVERFLOW')) {
            const overflowReason =
              'The local model context limit was reached while planning this view. Try a shorter request or start a new session.';
            suggestedOptions = ['Explain this view'];
            phase1Explanation = overflowReason;
            viewOutcome = {
              status: 'clarify',
              clarificationReason: overflowReason,
              suggestedOptions,
            };
            hostStatus = 'View unchanged — context limit reached.';
            hostAnnouncement = hostStatus;
            setCommandStatus(hostStatus);
            emitState();
          } else {
            const diagSummary = formatPlanDiagnostics(viewResult).replace(/^View unchanged —\s*/, '');
            suggestedOptions = ['Show memory regions', 'Show dorsal stream', 'Explain this view'];
            phase1Explanation = diagSummary;
            viewOutcome = {
              status: 'clarify',
              clarificationReason: diagSummary,
              suggestedOptions,
            };
            hostStatus = 'View unchanged — clarification requested below.';
            hostAnnouncement = hostStatus;
            setCommandStatus(hostStatus);
            emitState();
          }
        }
      }

      // --- Phase 2: Always stream grounded textual response (against post-Phase-1 canonical snapshot) ---
      if (!isCurrentViewConfirmed()) {
        const hint = formatUncertainViewRecoveryHint({ includeUndoRetry: true });
        setCommandStatus(
          `Explain view is paused because the 3D view could not be confirmed after an error. To resynchronize, ${hint}.`,
          { isRecoveryWarning: true },
        );
        emitState();
        return viewResult ?? { ok: false, reason: 'unconfirmed' };
      }

      const postSnapshot = getSnapshot();
      const fidelityIds = typeof getFidelityIds === 'function' ? getFidelityIds() : [];
      if (!postSnapshot) {
        setCommandStatus(hostStatus || 'No active view snapshot is available to explain.');
        emitState();
        return viewResult ?? { ok: false, reason: 'no-snapshot' };
      }

      op.kind = 'explain';
      streamedText = '';
      if (!phase1Explanation) {
        explanationText = useDeterministic
          ? 'Preparing built-in instant summary…'
          : 'Generating explanation…';
      }
      if (!hostStatus) {
        setCommandStatus(
          useDeterministic
            ? 'Summarizing current view (instant mode)…'
            : 'Explaining current view…',
        );
      }
      emitState();

      const runExplainPass = (passOpts) =>
        streamGroundedExplanation(activeLlm, {
          snapshot: postSnapshot,
          catalog,
          ...(grounding !== undefined ? { grounding } : {}),
          fidelityIds,
          question: captured.text,
          viewOutcome,
          ...(lessonContext ? { lessonContext } : {}),
          signal: op.controller.signal,
          ...passOpts,
          onChunk: (chunk) => {
            if (op.rescued || op.superseded || op.controller.signal.aborted || isSubmissionStale(captured)) {
              return;
            }
            const delta =
              typeof chunk === 'string'
                ? chunk
                : typeof chunk?.delta === 'string'
                  ? chunk.delta
                  : '';
            if (delta) {
              streamedText += delta;
              explanationText = streamedText;
              hasGeneratedExplanation = true;
              emitState();
            }
          },
        });

      const preservePhase1Outcome = () => {
        const partial = streamedText.trim();
        let kept;
        if (viewOutcome.status === 'clarify' && viewOutcome.clarificationReason) {
          kept = !partial
            ? viewOutcome.clarificationReason
            : partial.includes(viewOutcome.clarificationReason)
              ? partial
              : `${partial}\n\n${viewOutcome.clarificationReason}`;
        } else {
          kept =
            partial
            || phase1Explanation
            || viewOutcome.clarificationReason
            || 'View updated.';
        }
        explanationText = kept;
        hasGeneratedExplanation = true;
        const finalStatus = hostStatus || 'Applied view update (explanation stopped).';
        setCommandStatus(finalStatus);
        recordTurn({
          userText: captured.text,
          resolvedViewQuery,
          viewStatus: viewOutcome.status,
          viewSummary: hostStatus,
          clarificationReason: viewOutcome.clarificationReason ?? '',
          suggestedOptions,
          assistantText: kept,
          domains: extractionDomains,
          snapshot: postSnapshot,
        });
        emitState();
        if (hostAnnouncement) say(hostAnnouncement);
        return {
          ...(viewResult ?? { ok: true }),
          text: kept,
          disclosure: AI_DISCLOSURE_LABEL,
        };
      };

      const canPreservePhase1 =
        viewOutcome.status === 'applied'
        || viewOutcome.status === 'already_satisfied'
        || viewOutcome.status === 'clarify';

      let explainResult;
      try {
        explainResult = await runExplainPass({ history, compact: false });
      } catch (phase2Err) {
        if (op.rescued || op.superseded || isSubmissionStale(captured)) {
          return { ok: false, stale: true };
        }
        if (isContextOverflowErr(phase2Err)) {
          streamedText = '';
          try {
            explainResult = await runExplainPass({ history: [], compact: true });
          } catch (retryErr) {
            if (op.rescued || op.superseded || isSubmissionStale(captured)) {
              return { ok: false, stale: true };
            }
            if (canPreservePhase1) {
              return preservePhase1Outcome();
            }
            throw retryErr;
          }
        } else if (canPreservePhase1) {
          return preservePhase1Outcome();
        } else {
          throw phase2Err;
        }
      }

      if (op.rescued || op.superseded || isSubmissionStale(captured)) {
        return { ok: false, stale: true };
      }

      let finalText =
        typeof explainResult?.text === 'string' && explainResult.text.trim().length > 0
          ? explainResult.text.trim()
          : streamedText.trim() || phase1Explanation || 'No explanation text was produced.';
      const isGenericClarifyStub = (text) => {
        const t = text.trim();
        return (
          !t.includes('?')
          || /^(?:can|could|would)\s+you\s+(?:please\s+)?clarify\??$|^please\s+clarify\??$/i.test(t)
          || t.length < 36
        );
      };
      if (
        viewOutcome.status === 'clarify'
        && viewOutcome.clarificationReason
        && !finalText.includes(viewOutcome.clarificationReason)
        && isGenericClarifyStub(finalText)
      ) {
        finalText = `${finalText}\n\n${viewOutcome.clarificationReason}`;
      }
      explanationText = finalText;
      hasGeneratedExplanation = true;
      hasUncertainViewNotice = false;

      const finalHostStatus =
        viewOutcome.status === 'applied' || viewOutcome.status === 'already_satisfied' || viewOutcome.status === 'clarify'
          ? hostStatus
          : 'Explanation complete.';
      setCommandStatus(finalHostStatus);

      recordTurn({
        userText: captured.text,
        resolvedViewQuery,
        viewStatus: viewOutcome.status,
        viewSummary: finalHostStatus,
        clarificationReason: viewOutcome.clarificationReason ?? '',
        suggestedOptions,
        assistantText: finalText,
        domains: extractionDomains,
        snapshot: postSnapshot,
      });

      emitState();
      say(hostAnnouncement || 'View explanation updated (AI-generated, unreviewed).');
      return {
        ...(viewResult ?? { ok: true }),
        ok: viewOutcome.status === 'applied' || viewOutcome.status === 'already_satisfied' || viewOutcome.status === 'unchanged' || viewOutcome.status === 'read-only' || viewOutcome.status === 'clarify',
        applied: Boolean(viewResult?.applied),
        ...(viewResult?.noChangeReason
          ? { noChangeReason: viewResult.noChangeReason }
          : viewOutcome.status === 'clarify'
            ? { noChangeReason: 'clarify' }
            : {}),
        text: finalText,
        viewStatus: viewOutcome.status,
        disclosure: AI_DISCLOSURE_LABEL,
      };
    } catch (err) {
      if (op.rescued || op.superseded || isSubmissionStale(captured)) {
        return { ok: false, stale: true };
      }
      if (isAbortError(err, op.controller.signal)) {
        if (viewOutcome.status === 'applied') {
          explanationText =
            streamedText.trim() || phase1Explanation || 'View updated. Explanation stopped.';
          hasGeneratedExplanation = true;
          setCommandStatus(hostStatus || 'Explanation stopped.');
        } else {
          if (op.kind === 'explain') {
            if (streamedText.trim().length > 0) {
              explanationText = streamedText;
              hasGeneratedExplanation = true;
            } else if (!phase1Explanation) {
              explanationText = 'Explanation stopped.';
            }
          }
          setCommandStatus(op.kind === 'explain' ? 'Explanation stopped.' : 'View generation stopped.');
        }
      } else {
        const msg = err?.message || 'unable to complete request';
        explanationText = `Explanation failed: ${msg}`;
        setCommandStatus(op.kind === 'explain' ? 'Explanation failed.' : `View request failed: ${msg}`);
      }
      emitState();
      return { ok: false, error: err };
    } finally {
      op.settled = true;
      clearOperationTimer(op);
      cancellingOperations.delete(op);
      if (activeOperation === op) {
        activeOperation = null;
      }
      if (!activeOperation) {
        if (op.runtimeGeneration === runtimeGeneration && getModelStatus().state !== 'idle') {
          modelStatusOverride = null;
        }
        emitState();
      }
    }
  }

  /**
   * Transactionally submits a prompt (`mode`: `'ask' | 'explain' | 'view'`).
   * Synchronously captures immutable prompt text and workspace context BEFORE
   * awaiting model load, never re-reads live UI input after `await`, and
   * discards stale submissions cleanly without mutating the scene.
   *
   * Across all model variants (`qwen3-1.7b`, `lfm2.5-1.2b`, `local-gguf`,
   * `builtin-deterministic`), `'ask'` and `'view'` in editable Atlas views
   * always attempt BOTH Phase 1 (3D view) and Phase 2 (grounded text).
   * `'explain'` remains strictly read-only.
   */
  async function ensureModelOrFallbackForAction(
    captured,
    ownerOp = null,
    { requireLocalLlm = false, localLlmRequiredMessage = '' } = {},
  ) {
    const hasReadyLocalModel = Boolean(runtime && getModelStatus().state === 'ready');
    let report = capabilityReport;
    if (!hasReadyLocalModel) {
      report = await probeCapabilities({ includeCacheProbe: false });
      if (ownerOp && (ownerOp.rescued || ownerOp.superseded || ownerOp.controller.signal.aborted)) {
        return { cancelled: true, stopped: true, superseded: Boolean(ownerOp.superseded) };
      }
      if (isSubmissionStale(captured)) {
        return {
          cancelled: true,
          stale: true,
          message: 'The active view or slide changed before generation started. Your text was kept so you can retry.',
        };
      }
    }
    let useDeterministic =
      assistantMode === 'deterministic' || (!hasReadyLocalModel && !report.localLlmEligible);
    if (requireLocalLlm && useDeterministic) {
      return {
        cancelled: true,
        requiresLocalLlm: true,
        message: localLlmRequiredMessage
          || 'Multi-slide lessons require a downloaded local AI model. Switch to Local AI mode in Settings to download a model, or use instant mode for single-view Atlas queries.',
      };
    }
    let fellBackAfterLoadFailure = false;
    if (!useDeterministic) {
      const readiness = await ensureModelLoaded({ ownerOp });
      if (!readiness.ok) {
        if (
          readiness.reason === 'busy'
          || modelStatusOverride === 'Model load cancelled.'
          || ownerOp?.controller?.signal?.aborted
          || ownerOp?.rescued
          || ownerOp?.superseded
        ) {
          return {
            cancelled: true,
            stopped: Boolean(
              modelStatusOverride === 'Model load cancelled.'
              || ownerOp?.controller?.signal?.aborted
              || ownerOp?.rescued
              || ownerOp?.superseded
            ),
            superseded: Boolean(ownerOp?.superseded),
            readiness,
          };
        }
        useDeterministic = true;
        fellBackAfterLoadFailure = true;
        assistantMode = 'deterministic';
        fallbackReason = fallbackReason || 'Local AI model failed to load on this device.';
        modelStatusOverride = null;
        emitState();
        if (requireLocalLlm) {
          return {
            cancelled: true,
            requiresLocalLlm: true,
            message: 'Local AI model could not be loaded on this device. Multi-slide lessons require a local AI model; single-view Atlas queries remain available in instant mode.',
          };
        }
      }
    }
    if (ownerOp && (ownerOp.rescued || ownerOp.superseded || ownerOp.controller.signal.aborted)) {
      return { cancelled: true, stopped: true, superseded: Boolean(ownerOp.superseded) };
    }
    if (isSubmissionStale(captured)) {
      return {
        cancelled: true,
        stale: true,
        message: 'The active view or slide changed before generation started. Your text was kept so you can retry.',
      };
    }
    return { cancelled: false, useDeterministic, fellBackAfterLoadFailure };
  }

  function formatValidatorDiagnostics(diagnostics, fallback = 'Draft lesson failed validation.') {
    if (!Array.isArray(diagnostics) || diagnostics.length === 0) return fallback;
    const text = diagnostics.map((d) => (typeof d === 'string' ? d : d?.message || d?.code)).filter(Boolean).join(' · ');
    return text || fallback;
  }

  async function submitCreateLesson(text) {
    if (isBusy() || isRuntimeActive()) return { ok: false, reason: 'busy' };
    const trimmed = typeof text === 'string' ? text.trim() : '';
    if (!trimmed) {
      setCommandStatus('Enter what you want to explore or learn first.');
      emitState();
      return { ok: false, reason: 'empty', focusPrompt: true };
    }
    if (typeof openDraftLesson !== 'function') {
      return { ok: false, reason: 'unsupported' };
    }
    const baseSnap = getSnapshot();
    if (!baseSnap) {
      setCommandStatus('No active view snapshot is available to create a draft lesson.');
      emitState();
      return { ok: false, reason: 'no-snapshot' };
    }

    const captured = Object.freeze({
      submissionId: ++submissionSeq,
      text: trimmed,
      contextKey: readContextKey(),
      contextVersion,
    });
    const op = {
      kind: 'lesson',
      submissionId: captured.submissionId,
      runtimeGeneration,
      controller: new AbortController(),
      stopping: false,
      stopTimer: null,
      settled: false,
      rescued: false,
      superseded: false,
      onForceRescue: null,
    };
    activeOperation = op;
    workingProgress = { phase: 'planning', label: 'Preparing lesson…', current: 0, total: 0 };
    setCommandStatus('Preparing lesson…');
    emitState();

    try {
      const prep = await ensureModelOrFallbackForAction(captured, op, {
        requireLocalLlm: true,
        localLlmRequiredMessage: 'Creating a multi-slide lesson requires a downloaded local AI model. Switch to Local AI mode in Settings, or use instant mode for single-view Atlas queries.',
      });
      if (prep.cancelled) {
        if (prep.requiresLocalLlm) {
          setCommandStatus(prep.message);
          explanationText = prep.message;
          hasGeneratedExplanation = true;
          emitState();
          say(prep.message);
          return { ok: false, requiresLocalLlm: true, message: prep.message };
        }
        if (prep.stopped) {
          setCommandStatus('Draft lesson creation stopped.');
          emitState();
          return { ok: false, stopped: true, superseded: Boolean(prep.superseded || op.superseded) };
        }
        if (prep.stale) {
          const msg = prep.message || 'The active view or slide changed before generation started. Your text was kept so you can retry.';
          setCommandStatus(msg);
          emitState();
          return { ok: false, stale: true, message: msg };
        }
        return prep.readiness ?? { ok: false, stale: Boolean(prep.stale) };
      }
      const activeLlm = runtime;
      const catalog = getCatalog();
      const grounding = typeof getGrounding === 'function' ? getGrounding() : undefined;

      workingProgress = { phase: 'planning', label: 'Planning slides…', current: 0, total: 0 };
      setCommandStatus('Planning slides…');
      emitState();

      const plan = await planSlidesWithLlm({
        llm: activeLlm,
        userPrompt: trimmed,
        mode: 'new-lesson',
        snapshot: baseSnap,
        catalog,
        grounding,
        signal: op.controller.signal,
      });

      if (op.rescued || op.superseded || op.controller.signal.aborted) {
        return { ok: false, stopped: true, superseded: Boolean(op.superseded) };
      }

      // Compute fast preliminary snapshot for slide 1 so the user sees immediate movement.
      const firstViewPrompt = typeof plan.slides[0].viewPrompt === 'string'
        ? plan.slides[0].viewPrompt
        : plan.slides[0].prompt;
      const prelimSlide1 = await planAndApplyOffscreenSnapshot({
        activeLlm: deterministicLlm,
        useDeterministic: true,
        baseSnapshot: baseSnap,
        slidePrompt: firstViewPrompt,
        catalog,
        grounding,
        fidelityIds: [],
        signal: op.controller.signal,
      }).catch(() => ({ snapshot: baseSnap }));

      if (op.rescued || op.superseded || op.controller.signal.aborted) {
        return { ok: false, stopped: true, superseded: Boolean(op.superseded) };
      }

      const placeholderSlides = plan.slides.map((s, idx) => ({
        id: `scene-${idx + 1}`,
        title: s.title,
        caption: `Drafting slide ${idx + 1} of ${plan.slides.length}…`,
        snapshot: idx === 0 ? prelimSlide1.snapshot : baseSnap,
        prose: `${PLACEHOLDER_PROSE_PREFIX} Drafting slide ${idx + 1} of ${plan.slides.length} — the local AI assistant is preparing this view and explanation.`,
      }));
      const compiled = composeDraftLessonFromSlides({
        slides: placeholderSlides,
        title: plan.lessonTitle,
        catalog,
      });

      const opened = await openDraftLesson(compiled.markdown, {
        targetSceneIndex: 0,
        expectedSceneCount: compiled.expectedSceneCount,
        baseLessonId: null,
        existingLessonId: null,
        aiGenerated: true,
        enterEditMode: true,
        preserveAssistantSession: true,
        shouldActivate: () => !op.rescued && !op.superseded && !op.controller.signal.aborted,
      });
      if (opened?.stale || op.rescued || op.superseded || op.controller.signal.aborted) {
        return { ok: false, stopped: true, stale: Boolean(opened?.stale), superseded: Boolean(op.superseded) };
      }
      if (!opened?.ok) {
        const diag = formatValidatorDiagnostics(opened?.diagnostics);
        setCommandStatus('Could not open draft lesson.');
        explanationText = `Could not open draft lesson: ${diag}`;
        hasGeneratedExplanation = true;
        emitState();
        return { ok: false, diagnostics: opened?.diagnostics ?? [], message: explanationText };
      }

      activeBuildKey = opened.activeLessonKey ?? null;
      const draftLessonId = opened.activeLessonKey?.startsWith('custom:')
        ? opened.activeLessonKey.slice('custom:'.length)
        : null;

      const buildOutcome = await runMultiSlideTransaction({
        op,
        activeLlm,
        useDeterministic: false,
        plan,
        baseSnapshot: baseSnap,
        initialMarkdown: opened.source ?? compiled.markdown,
        sceneIds: compiled.sceneIds,
        initialLessonKey: opened.activeLessonKey ?? null,
        initialDraftLessonId: draftLessonId,
        initialSaved: opened.saved !== false,
        initialSaveReason: opened.saveReason ?? (opened.saved === false ? 'unavailable' : 'saved'),
        initialTitle: opened.title || plan.lessonTitle,
        initialStorageDelta: opened.storageDelta ?? opened.checkpoint?.storageDelta ?? null,
        initialExpectedVersion: draftLessonId ? { lessonId: draftLessonId, expectedAbsent: true } : null,
        initialCheckpoint: opened.checkpoint,
        baseLessonId: null,
        isNewLesson: true,
        startSceneIndex: 0,
        catalog,
        grounding,
        fidelityIds: Array.isArray(getFidelityIds?.()) ? getFidelityIds() : [],
        originalIntent: trimmed,
        openDraftLesson,
        restoreLessonCheckpoint,
        cleanupDraftLessonInStorage,
        pushLessonCheckpoint: (cp, key, completedIds = []) => pushLessonCheckpoint(cp, key, {
          kind: 'create-lesson',
          sceneIds: Array.isArray(completedIds) ? completedIds : [],
          count: Array.isArray(completedIds) ? completedIds.length : 0,
        }),
        onActiveKeyChange: (nextKey) => {
          activeBuildKey = nextKey;
        },
        onDraftInfo: (info) => {
          latestDraftInfo = info;
        },
        onProgress: (prog) => {
          workingProgress = prog;
          setCommandStatus(prog.label);
          emitState();
        },
      });

      if (buildOutcome.conflict) {
        const msg = buildOutcome.message || 'This lesson was edited or removed in another tab. Build stopped to keep the newer version.';
        setCommandStatus(msg);
        explanationText = msg;
        hasGeneratedExplanation = true;
        emitState();
        say(msg);
        return {
          ok: false,
          conflict: true,
          completedCount: buildOutcome.completedCount,
          message: msg,
          lessonKey: buildOutcome.activeLessonKey ?? activeBuildKey,
        };
      }

      if (buildOutcome.stopped) {
        if (buildOutcome.completedCount > 0 && (buildOutcome.activeLessonKey ?? activeBuildKey)) {
          recordLessonIntent(buildOutcome.activeLessonKey ?? activeBuildKey, trimmed);
        }
        const stopMsg = buildOutcome.completedCount > 0
          ? `Stopped after ${buildOutcome.completedCount} slide${buildOutcome.completedCount === 1 ? '' : 's'}.`
          : 'Draft lesson creation stopped.';
        setCommandStatus(stopMsg);
        explanationText = stopMsg;
        hasGeneratedExplanation = true;
        emitState();
        say(stopMsg);
        return {
          ok: false,
          stopped: true,
          superseded: Boolean(buildOutcome.superseded),
          completedCount: buildOutcome.completedCount,
          saved: buildOutcome.saved,
          saveReason: buildOutcome.saveReason,
          lessonKey: buildOutcome.activeLessonKey ?? null,
        };
      }

      if (!buildOutcome.ok) {
        const diag = formatValidatorDiagnostics(buildOutcome.errorDiagnostics, 'Draft slide failed validation.');
        const errMsg = buildOutcome.completedCount > 0
          ? `Stopped after ${buildOutcome.completedCount} slide${buildOutcome.completedCount === 1 ? '' : 's'} — a generated slide failed validation.`
          : 'Could not create draft lesson — generated content failed validation.';
        setCommandStatus(errMsg);
        explanationText = `${errMsg} ${diag}`;
        hasGeneratedExplanation = true;
        emitState();
        say(errMsg);
        return {
          ok: false,
          partial: Boolean(buildOutcome.partial),
          completedCount: buildOutcome.completedCount,
          diagnostics: buildOutcome.errorDiagnostics ?? [],
          saved: buildOutcome.saved,
          saveReason: buildOutcome.saveReason,
          lessonKey: buildOutcome.activeLessonKey ?? null,
          message: explanationText,
        };
      }

      const saveNote = formatSaveOutcomeNote({
        saved: buildOutcome.saved,
        saveReason: buildOutcome.saveReason,
      });
      const count = buildOutcome.completedCount;
      recordLessonIntent(buildOutcome.activeLessonKey ?? activeBuildKey, trimmed);
      // Deterministic host status only (never interpolate untrusted model titles).
      const doneMsg = `Draft lesson ready (${count} slide${count === 1 ? '' : 's'}).${buildOutcome.saved === false ? ' Not saved to storage.' : ''}`;
      setCommandStatus(doneMsg);
      explanationText = `${doneMsg} ${saveNote}`;
      hasGeneratedExplanation = true;
      recordTurn({
        userText: trimmed,
        viewStatus: plan.ambiguous ? 'clarify' : 'applied',
        viewSummary: doneMsg,
        assistantText: explanationText,
        snapshot: baseSnap,
      });
      emitState();
      say(doneMsg);
      return {
        ok: true,
        applied: true,
        draftLesson: true,
        saved: buildOutcome.saved !== false,
        saveReason: buildOutcome.saveReason ?? (buildOutcome.saved === false ? 'unavailable' : 'saved'),
        title: buildOutcome.title,
        sceneCount: count,
        lessonKey: buildOutcome.activeLessonKey ?? activeBuildKey,
      };
    } catch (err) {
      if (isAbortError(err, op.controller.signal) || op.rescued || op.superseded) {
        setCommandStatus('Draft lesson creation stopped.');
        emitState();
        return { ok: false, stopped: true, superseded: Boolean(op.superseded) };
      }
      setCommandStatus('Could not create draft lesson.');
      explanationText = `Could not create draft lesson: ${err?.message || 'unexpected error'}`;
      hasGeneratedExplanation = true;
      emitState();
      return { ok: false, error: err };
    } finally {
      op.settled = true;
      clearOperationTimer(op);
      cancellingOperations.delete(op);
      if (activeOperation === op) {
        activeOperation = null;
        workingProgress = null;
        activeBuildKey = null;
      }
      emitState();
    }
  }

  async function submitEditSlide(text, target = null) {
    if (isBusy() || isRuntimeActive()) return { ok: false, reason: 'busy' };
    const trimmed = typeof text === 'string' ? text.trim() : '';
    if (!trimmed) {
      setCommandStatus('Describe how you want to edit this slide.');
      emitState();
      return { ok: false, reason: 'empty', focusPrompt: true };
    }
    const rawLessonContext = readLessonContext();
    if (!rawLessonContext || typeof openDraftLesson !== 'function') {
      return { ok: false, reason: 'unsupported' };
    }
    const lessonContext = resolveTargetedLessonContext(rawLessonContext, target);
    if (typeof lessonContext.source !== 'string' || !lessonContext.source.trim()) {
      setCommandStatus('Active lesson source is unavailable for editing.');
      emitState();
      return { ok: false, reason: 'no-source' };
    }

    const captured = Object.freeze({
      submissionId: ++submissionSeq,
      text: trimmed,
      contextKey: readContextKey(),
      contextVersion,
    });
    const op = {
      kind: 'lesson',
      submissionId: captured.submissionId,
      runtimeGeneration,
      controller: new AbortController(),
      stopping: false,
      stopTimer: null,
      settled: false,
      rescued: false,
      superseded: false,
      onForceRescue: null,
    };
    activeOperation = op;
    activeBuildKey = lessonContext.lessonKey ?? null;
    workingProgress = { phase: 'editing', label: 'Updating slide…', current: 1, total: 1 };
    setCommandStatus('Updating slide…');
    emitState();

    try {
      const prep = await ensureModelOrFallbackForAction(captured, op);
      if (prep.cancelled) {
        if (prep.stopped) {
          setCommandStatus('Slide edit stopped.');
          emitState();
          return { ok: false, stopped: true, superseded: Boolean(prep.superseded || op.superseded) };
        }
        if (prep.stale) {
          const msg = prep.message || 'The active view or slide changed before generation started. Your text was kept so you can retry.';
          setCommandStatus(msg);
          emitState();
          return { ok: false, stale: true, message: msg };
        }
        return prep.readiness ?? { ok: false, stale: Boolean(prep.stale) };
      }
      const activeLlm = prep.useDeterministic ? deterministicLlm : runtime;
      const catalog = getCatalog();
      const grounding = typeof getGrounding === 'function' ? getGrounding() : undefined;
      const activeSnap = getSnapshot();
      const fidelityIds = Array.isArray(getFidelityIds?.()) ? getFidelityIds() : [];
      const originalIntent = lessonIntentByKey.get(lessonContext.lessonKey) ?? '';
      const existingSceneTitles = Array.isArray(lessonContext.slides)
        ? lessonContext.slides.map((s) => s?.title).filter(Boolean)
        : (lessonContext.sceneTitle ? [lessonContext.sceneTitle] : []);
      const lessonOutline = buildLessonOutlineContext(lessonContext, {
        originalIntent,
        catalog,
        existingSceneTitles,
      });

      const wantsCallout =
        /\b(?:quick\s+check|check|quiz|question|callout|predict(?:ion)?|retrieval|active\s+recall|transfer|boundary)\b/i.test(trimmed);
      let slidePlan = {
        snapshot: activeSnap,
        applied: false,
        ambiguous: false,
        clarificationReason: '',
        summary: '',
      };
      if (activeSnap) {
        try {
          slidePlan = await planAndApplyOffscreenSnapshot({
            activeLlm,
            useDeterministic: prep.useDeterministic,
            baseSnapshot: activeSnap,
            slidePrompt: trimmed,
            catalog,
            grounding,
            fidelityIds,
            lessonContext: lessonOutline,
            signal: op.controller.signal,
          });
        } catch (planErr) {
          if (isAbortError(planErr, op.controller.signal) || op.rescued || op.superseded) {
            throw planErr;
          }
        }
      }
      if (op.rescued || op.superseded || op.controller.signal.aborted) {
        return { ok: false, stopped: true, superseded: Boolean(op.superseded) };
      }

      const explainLlm = prep.useDeterministic
        ? createDeterministicAssistantLlm({
            getSnapshot: () => slidePlan.snapshot ?? activeSnap,
            getCatalog: () => catalog,
            ...(grounding !== undefined ? { getGrounding: () => grounding } : {}),
            getFidelityIds: () => fidelityIds,
          })
        : activeLlm;
      const editNoteParts = [];
      if (originalIntent && originalIntent.toLowerCase() !== String(lessonContext.title ?? '').toLowerCase()) {
        editNoteParts.push(`Lesson goal: ${originalIntent.slice(0, 110)}`);
      }
      if (existingSceneTitles.length > 0) {
        editNoteParts.push(`Slides: ${existingSceneTitles.slice(0, 5).join(', ').slice(0, 160)}`);
      }
      const explained = await streamGroundedExplanation(explainLlm, {
        snapshot: slidePlan.snapshot ?? activeSnap,
        catalog,
        grounding,
        fidelityIds,
        question: trimmed,
        history: [],
        lessonContext,
        ...(editNoteParts.length > 0 ? { outlineNote: editNoteParts.join(' | ').slice(0, 315) } : {}),
        viewOutcome: slidePlan.ambiguous
          ? { status: 'ambiguous-draft', clarificationReason: slidePlan.clarificationReason }
          : { status: slidePlan.applied ? 'applied' : 'unchanged', summary: slidePlan.summary },
        signal: op.controller.signal,
        maxTokens: 256,
      });

      if (op.rescued || op.superseded || op.controller.signal.aborted) {
        return { ok: false, stopped: true, superseded: Boolean(op.superseded) };
      }

      const latestCtx = readLessonContext();
      if (
        isSubmissionStale(captured)
        || !latestCtx
        || latestCtx.lessonKey !== lessonContext.lessonKey
        || latestCtx.source !== lessonContext.source
      ) {
        const msg = 'This lesson changed while the edit was running. Re-apply your edit to the updated version.';
        setCommandStatus(msg);
        explanationText = msg;
        emitState();
        say(msg);
        return { ok: false, stale: true, conflict: true, message: msg, lessonKey: lessonContext.lessonKey ?? null };
      }

      const reviseOp = {
        kind: 'refine-scene',
        sceneId: lessonContext.sceneId,
        sceneIndex: lessonContext.activeSceneIndex,
        activeSceneIndex: lessonContext.activeSceneIndex,
        ...(slidePlan.applied && slidePlan.snapshot ? { snapshot: slidePlan.snapshot } : {}),
        ...(slidePlan.summary ? { caption: slidePlan.summary.replace(/^\[Built-in instant mode[^\]]*\]\s*/i, '').slice(0, 220) } : {}),
        ...(wantsCallout
          ? {
              callout: {
                kind: 'check',
                title: 'Quick check (AI draft)',
                prompt: explained.text,
              },
            }
          : {
              heading: 'Updated slide note',
              prose: explained.text,
            }),
      };

      const revised = reviseLessonMarkdown(lessonContext.source, reviseOp, { catalog });
      const baseLessonId = lessonContext.baseLessonId || null;
      const existingLessonId = !baseLessonId && lessonContext.lessonKey?.startsWith('custom:')
        ? lessonContext.lessonKey.slice('custom:'.length)
        : null;
      const expectedTargetId = baseLessonId || existingLessonId;
      const expectedVersion = expectedTargetId
        ? (lessonContext.sourceKind === 'reference'
            ? { lessonId: expectedTargetId, expectedAbsent: true }
            : (Number.isFinite(lessonContext.updatedAt)
                ? {
                    lessonId: expectedTargetId,
                    expectedUpdatedAt: lessonContext.updatedAt,
                    expectedSource: lessonContext.source,
                  }
                : { lessonId: expectedTargetId, expectedUpdatedAt: -1 }))
        : null;

      const activated = await openDraftLesson(revised.markdown, {
        targetSceneId: revised.targetSceneId,
        targetSceneIndex: revised.targetSceneIndex,
        preserveScroll: true,
        expectedSceneCount: revised.expectedSceneCount,
        baseLessonId,
        existingLessonId,
        expectedVersion,
        aiGenerated: true,
        enterEditMode: undefined,
        preserveAssistantSession: true,
        shouldActivate: () => !op.rescued && !op.superseded && !op.controller.signal.aborted,
      });
      if (activated?.stale || op.rescued || op.superseded || op.controller.signal.aborted) {
        return { ok: false, stopped: true, stale: Boolean(activated?.stale), superseded: Boolean(op.superseded) };
      }
      if (activated?.conflict) {
        const msg = activated.message || 'This lesson was edited or removed in another tab. Re-apply your edit to the updated version.';
        setCommandStatus(msg);
        explanationText = msg;
        hasGeneratedExplanation = true;
        emitState();
        say(msg);
        return {
          ok: false,
          conflict: true,
          message: msg,
          lessonKey: activated.activeLessonKey ?? lessonContext.lessonKey ?? null,
        };
      }
      if (!activated?.ok) {
        const diag = formatValidatorDiagnostics(activated?.diagnostics, 'Updated slide failed validation.');
        setCommandStatus('Slide edit rejected by validator — current lesson unchanged.');
        explanationText = `Could not update slide: ${diag}`;
        hasGeneratedExplanation = true;
        emitState();
        return { ok: false, diagnostics: activated?.diagnostics ?? [], message: explanationText };
      }
      const targetIdForUndo = revised.targetSceneId ?? lessonContext.sceneId ?? null;
      const targetIdxForUndo = Number.isInteger(revised.targetSceneIndex)
        ? revised.targetSceneIndex
        : (Number.isInteger(lessonContext.activeSceneIndex) ? lessonContext.activeSceneIndex : null);
      pushLessonCheckpoint(activated.checkpoint, activated.activeLessonKey ?? null, {
        kind: 'edit-slide',
        sceneId: targetIdForUndo,
        sceneIds: targetIdForUndo ? [targetIdForUndo] : [],
        sceneIndex: targetIdxForUndo,
        count: 1,
      });
      if (originalIntent && activated.activeLessonKey && activated.activeLessonKey !== lessonContext.lessonKey) {
        recordLessonIntent(activated.activeLessonKey, originalIntent);
      }
      lessonInputMode = null;
      const saveNote = formatSaveOutcomeNote(activated);
      const statusMsg = `Slide updated.${activated.saved === false ? ' Not saved to storage.' : ''}`;
      setCommandStatus(statusMsg);
      explanationText = `${statusMsg} ${saveNote}`;
      hasGeneratedExplanation = true;
      recordTurn({
        userText: trimmed,
        viewStatus: 'applied',
        viewSummary: statusMsg,
        assistantText: explained.text,
        snapshot: slidePlan.snapshot ?? activeSnap,
      });
      emitState();
      say(statusMsg);
      return { ok: true, applied: true, draftLesson: true, saved: activated.saved !== false, lessonKey: activated.activeLessonKey ?? null };
    } catch (err) {
      if (isAbortError(err, op.controller.signal) || op.rescued || op.superseded) {
        setCommandStatus('Slide edit stopped.');
        emitState();
        return { ok: false, stopped: true, superseded: Boolean(op.superseded) };
      }
      setCommandStatus('Could not edit slide.');
      explanationText = `Could not edit slide: ${err?.message || 'unexpected error'}`;
      hasGeneratedExplanation = true;
      emitState();
      return { ok: false, error: err };
    } finally {
      op.settled = true;
      clearOperationTimer(op);
      cancellingOperations.delete(op);
      if (activeOperation === op) {
        activeOperation = null;
        workingProgress = null;
        activeBuildKey = null;
      }
      emitState();
    }
  }

  async function submitInsertSlides(text, target = null) {
    if (isBusy() || isRuntimeActive()) return { ok: false, reason: 'busy' };
    const trimmed = typeof text === 'string' ? text.trim() : '';
    if (!trimmed) {
      setCommandStatus('Describe the slide or slides to insert.');
      emitState();
      return { ok: false, reason: 'empty', focusPrompt: true };
    }
    const rawLessonContext = readLessonContext();
    if (!rawLessonContext || typeof openDraftLesson !== 'function') {
      return { ok: false, reason: 'unsupported' };
    }
    const lessonContext = resolveTargetedLessonContext(rawLessonContext, target);
    if (typeof lessonContext.source !== 'string' || !lessonContext.source.trim()) {
      setCommandStatus('Active lesson source is unavailable for inserting slides.');
      emitState();
      return { ok: false, reason: 'no-source' };
    }
    const baseSnap = getSnapshot();
    if (!baseSnap) {
      setCommandStatus('No active view snapshot is available.');
      emitState();
      return { ok: false, reason: 'no-snapshot' };
    }

    const captured = Object.freeze({
      submissionId: ++submissionSeq,
      text: trimmed,
      contextKey: readContextKey(),
      contextVersion,
    });
    const op = {
      kind: 'lesson',
      submissionId: captured.submissionId,
      runtimeGeneration,
      controller: new AbortController(),
      stopping: false,
      stopTimer: null,
      settled: false,
      rescued: false,
      superseded: false,
      onForceRescue: null,
    };
    activeOperation = op;
    activeBuildKey = lessonContext.lessonKey ?? null;
    workingProgress = { phase: 'planning', label: 'Planning new slides…', current: 0, total: 0 };
    setCommandStatus('Planning new slides…');
    emitState();

    try {
      const prep = await ensureModelOrFallbackForAction(captured, op, {
        requireLocalLlm: true,
        localLlmRequiredMessage: 'Inserting slides requires a downloaded local AI model. Switch to Local AI mode in Settings to download a model.',
      });
      if (prep.cancelled) {
        if (prep.requiresLocalLlm) {
          setCommandStatus(prep.message);
          explanationText = prep.message;
          hasGeneratedExplanation = true;
          emitState();
          say(prep.message);
          return { ok: false, requiresLocalLlm: true, message: prep.message };
        }
        if (prep.stopped) {
          setCommandStatus('Slide insertion stopped.');
          emitState();
          return { ok: false, stopped: true, superseded: Boolean(prep.superseded || op.superseded) };
        }
        if (prep.stale) {
          const msg = prep.message || 'The active view or slide changed before generation started. Your text was kept so you can retry.';
          setCommandStatus(msg);
          emitState();
          return { ok: false, stale: true, message: msg };
        }
        return prep.readiness ?? { ok: false, stale: Boolean(prep.stale) };
      }
      const activeLlm = runtime;
      const catalog = getCatalog();
      const grounding = typeof getGrounding === 'function' ? getGrounding() : undefined;

      const originalIntent = lessonIntentByKey.get(lessonContext.lessonKey) ?? '';
      const existingSceneTitles = Array.isArray(lessonContext.slides)
        ? lessonContext.slides.map((s) => s?.title).filter(Boolean)
        : (lessonContext.sceneTitle ? [lessonContext.sceneTitle] : []);
      const lessonOutline = buildLessonOutlineContext(lessonContext, {
        originalIntent,
        catalog,
        existingSceneTitles,
      });

      const plan = await planSlidesWithLlm({
        llm: activeLlm,
        userPrompt: trimmed,
        mode: 'insert-slides',
        snapshot: baseSnap,
        catalog,
        grounding,
        existingSceneTitles,
        lessonContext,
        originalIntent,
        signal: op.controller.signal,
      });

      if (op.rescued || op.superseded || op.controller.signal.aborted) {
        return { ok: false, stopped: true, superseded: Boolean(op.superseded) };
      }

      const placeholderScenes = plan.slides.map((s, idx) => ({
        title: s.title,
        caption: `Drafting slide ${idx + 1} of ${plan.slides.length}…`,
        snapshot: baseSnap,
        prose: `${PLACEHOLDER_PROSE_PREFIX} Drafting slide ${idx + 1} of ${plan.slides.length} — the local AI assistant is preparing this view and explanation.`,
      }));
      const inserted = reviseLessonMarkdown(
        lessonContext.source,
        {
          kind: 'insert-scenes-after',
          sceneId: lessonContext.sceneId,
          sceneIndex: lessonContext.activeSceneIndex,
          activeSceneIndex: lessonContext.activeSceneIndex,
          scenes: placeholderScenes,
        },
        { catalog },
      );

      const baseLessonId = lessonContext.baseLessonId || null;
      const existingLessonId = !baseLessonId && lessonContext.lessonKey?.startsWith('custom:')
        ? lessonContext.lessonKey.slice('custom:'.length)
        : null;
      const expectedTargetId = baseLessonId || existingLessonId;
      const expectedVersion = expectedTargetId
        ? (lessonContext.sourceKind === 'reference'
            ? { lessonId: expectedTargetId, expectedAbsent: true }
            : (Number.isFinite(lessonContext.updatedAt)
                ? {
                    lessonId: expectedTargetId,
                    expectedUpdatedAt: lessonContext.updatedAt,
                    expectedSource: lessonContext.source,
                  }
                : { lessonId: expectedTargetId, expectedUpdatedAt: -1 }))
        : null;

      const opened = await openDraftLesson(inserted.markdown, {
        targetSceneId: inserted.targetSceneId,
        targetSceneIndex: inserted.targetSceneIndex,
        expectedSceneCount: inserted.expectedSceneCount,
        baseLessonId,
        existingLessonId,
        expectedVersion,
        aiGenerated: true,
        enterEditMode: undefined,
        preserveAssistantSession: true,
        shouldActivate: () => !op.rescued && !op.superseded && !op.controller.signal.aborted,
      });
      if (opened?.stale || op.rescued || op.superseded || op.controller.signal.aborted) {
        return { ok: false, stopped: true, stale: Boolean(opened?.stale), superseded: Boolean(op.superseded) };
      }
      if (opened?.conflict) {
        const msg = opened.message || 'This lesson was edited or removed in another tab. Build stopped to keep the newer version.';
        setCommandStatus(msg);
        explanationText = msg;
        hasGeneratedExplanation = true;
        emitState();
        say(msg);
        return {
          ok: false,
          conflict: true,
          message: msg,
          lessonKey: opened.activeLessonKey ?? lessonContext.lessonKey ?? null,
        };
      }
      if (!opened?.ok) {
        const diag = formatValidatorDiagnostics(opened?.diagnostics, 'Inserted slides failed validation.');
        setCommandStatus('Could not insert slides.');
        explanationText = `Could not insert slides: ${diag}`;
        hasGeneratedExplanation = true;
        emitState();
        return { ok: false, diagnostics: opened?.diagnostics ?? [], message: explanationText };
      }

      activeBuildKey = opened.activeLessonKey ?? activeBuildKey;
      const adoptedDraftId = existingLessonId
        ?? (opened.activeLessonKey?.startsWith('custom:') ? opened.activeLessonKey.slice('custom:'.length) : null);

      const buildOutcome = await runMultiSlideTransaction({
        op,
        activeLlm,
        useDeterministic: false,
        plan,
        baseSnapshot: baseSnap,
        initialMarkdown: opened.source ?? inserted.markdown,
        sceneIds: inserted.insertedSceneIds,
        initialLessonKey: opened.activeLessonKey ?? activeBuildKey,
        initialDraftLessonId: adoptedDraftId,
        initialSaved: opened.saved !== false,
        initialSaveReason: opened.saveReason ?? (opened.saved === false ? 'unavailable' : 'saved'),
        initialTitle: opened.title || plan.lessonTitle,
        initialStorageDelta: opened.storageDelta ?? opened.checkpoint?.storageDelta ?? null,
        initialExpectedVersion: expectedVersion,
        initialCheckpoint: opened.checkpoint,
        baseLessonId,
        isNewLesson: false,
        startSceneIndex: Number.isInteger(inserted.targetSceneIndex) ? inserted.targetSceneIndex : 0,
        catalog,
        grounding,
        fidelityIds: Array.isArray(getFidelityIds?.()) ? getFidelityIds() : [],
        lessonOutline,
        originalIntent,
        openDraftLesson,
        restoreLessonCheckpoint,
        cleanupDraftLessonInStorage,
        pushLessonCheckpoint: (cp, key, completedIds = []) => pushLessonCheckpoint(cp, key, {
          kind: 'insert-slides',
          sceneId: Array.isArray(completedIds) ? (completedIds[0] ?? null) : null,
          sceneIds: Array.isArray(completedIds) ? completedIds : [],
          sceneIndex: inserted.targetSceneIndex,
          count: Array.isArray(completedIds) ? completedIds.length : 0,
        }),
        onActiveKeyChange: (nextKey) => {
          activeBuildKey = nextKey;
        },
        onDraftInfo: (info) => {
          latestDraftInfo = info;
        },
        onProgress: (prog) => {
          workingProgress = prog;
          setCommandStatus(prog.label);
          emitState();
        },
      });

      if (buildOutcome.conflict) {
        const msg = buildOutcome.message || 'This lesson was edited or removed in another tab. Build stopped to keep the newer version.';
        setCommandStatus(msg);
        explanationText = msg;
        hasGeneratedExplanation = true;
        emitState();
        say(msg);
        return {
          ok: false,
          conflict: true,
          completedCount: buildOutcome.completedCount,
          message: msg,
          lessonKey: buildOutcome.activeLessonKey ?? activeBuildKey,
        };
      }

      if (buildOutcome.stopped) {
        if (buildOutcome.completedCount > 0 && originalIntent && (buildOutcome.activeLessonKey ?? activeBuildKey) && (buildOutcome.activeLessonKey ?? activeBuildKey) !== lessonContext.lessonKey) {
          recordLessonIntent(buildOutcome.activeLessonKey ?? activeBuildKey, originalIntent);
        }
        const stopMsg = buildOutcome.completedCount > 0
          ? `Stopped after inserting ${buildOutcome.completedCount} slide${buildOutcome.completedCount === 1 ? '' : 's'}.`
          : 'Slide insertion stopped.';
        setCommandStatus(stopMsg);
        explanationText = stopMsg;
        hasGeneratedExplanation = true;
        emitState();
        say(stopMsg);
        return {
          ok: false,
          stopped: true,
          superseded: Boolean(buildOutcome.superseded),
          completedCount: buildOutcome.completedCount,
          saved: buildOutcome.saved,
          saveReason: buildOutcome.saveReason,
          lessonKey: buildOutcome.activeLessonKey ?? null,
        };
      }

      if (!buildOutcome.ok) {
        const diag = formatValidatorDiagnostics(buildOutcome.errorDiagnostics, 'Inserted slide failed validation.');
        const errMsg = buildOutcome.completedCount > 0
          ? `Stopped after inserting ${buildOutcome.completedCount} slide${buildOutcome.completedCount === 1 ? '' : 's'} — a generated slide failed validation.`
          : 'Could not insert slides — generated content failed validation.';
        setCommandStatus(errMsg);
        explanationText = `${errMsg} ${diag}`;
        hasGeneratedExplanation = true;
        emitState();
        say(errMsg);
        return {
          ok: false,
          partial: Boolean(buildOutcome.partial),
          completedCount: buildOutcome.completedCount,
          diagnostics: buildOutcome.errorDiagnostics ?? [],
          saved: buildOutcome.saved,
          saveReason: buildOutcome.saveReason,
          lessonKey: buildOutcome.activeLessonKey ?? null,
          message: explanationText,
        };
      }

      if (originalIntent && (buildOutcome.activeLessonKey ?? activeBuildKey) && (buildOutcome.activeLessonKey ?? activeBuildKey) !== lessonContext.lessonKey) {
        recordLessonIntent(buildOutcome.activeLessonKey ?? activeBuildKey, originalIntent);
      }
      lessonInputMode = null;
      const saveNote = formatSaveOutcomeNote({
        saved: buildOutcome.saved,
        saveReason: buildOutcome.saveReason,
      });
      const count = buildOutcome.completedCount;
      const doneMsg = `Inserted ${count} slide${count === 1 ? '' : 's'}.${buildOutcome.saved === false ? ' Not saved to storage.' : ''}`;
      setCommandStatus(doneMsg);
      explanationText = `${doneMsg} ${saveNote}`;
      hasGeneratedExplanation = true;
      recordTurn({
        userText: trimmed,
        viewStatus: 'applied',
        viewSummary: doneMsg,
        assistantText: explanationText,
        snapshot: baseSnap,
      });
      emitState();
      say(doneMsg);
      return {
        ok: true,
        applied: true,
        draftLesson: true,
        insertedCount: count,
        saved: buildOutcome.saved !== false,
        saveReason: buildOutcome.saveReason ?? (buildOutcome.saved === false ? 'unavailable' : 'saved'),
        lessonKey: buildOutcome.activeLessonKey ?? activeBuildKey,
      };
    } catch (err) {
      if (isAbortError(err, op.controller.signal) || op.rescued || op.superseded) {
        setCommandStatus('Slide insertion stopped.');
        emitState();
        return { ok: false, stopped: true, superseded: Boolean(op.superseded) };
      }
      setCommandStatus('Could not insert slides.');
      explanationText = `Could not insert slides: ${err?.message || 'unexpected error'}`;
      hasGeneratedExplanation = true;
      emitState();
      return { ok: false, error: err };
    } finally {
      op.settled = true;
      clearOperationTimer(op);
      cancellingOperations.delete(op);
      if (activeOperation === op) {
        activeOperation = null;
        workingProgress = null;
        activeBuildKey = null;
      }
      emitState();
    }
  }

  async function submit({ text = '', mode = 'ask' } = {}) {
    if (isBusy() || isRuntimeActive()) {
      return { ok: false, reason: 'busy' };
    }

    const trimmed = typeof text === 'string' ? text.trim() : '';
    const normalizedMode = mode === 'explain' || mode === 'view' ? mode : 'ask';

    if (normalizedMode !== 'explain' && !trimmed) {
      setCommandStatus('Enter what you want to explore or change first.');
      emitState();
      return { ok: false, reason: 'empty', focusPrompt: true };
    }

    if (normalizedMode !== 'explain' && isNewSessionRequest(trimmed)) {
      startNewSession();
      return { ok: true, newSession: true };
    }

    // Primary UX flow:
    // - Atlas submit -> create multi-slide [DRAFT] lesson in Edit mode immediately.
    // - Lesson submit -> Insert slides or Edit slide based on active lessonInputMode.
    if (normalizedMode === 'ask' && typeof openDraftLesson === 'function') {
      const lessonCtx = readLessonContext();
      if (!lessonCtx) {
        if (assistantMode !== 'deterministic') {
          return submitCreateLesson(trimmed);
        }
      } else {
        if (lessonInputMode === 'insert' || lessonActionMode === 'insert') {
          return submitInsertSlides(trimmed);
        }
        if (lessonInputMode === 'edit' || lessonActionMode === 'refine') {
          return submitEditSlide(trimmed);
        }
      }
    }

    const editableAtSubmit = Boolean(canEditView());
    const willRunReadOnly = normalizedMode === 'explain' || !editableAtSubmit;

    if (willRunReadOnly) {
      if (!isCurrentViewConfirmed()) {
        const hint = formatUncertainViewRecoveryHint({ includeUndoRetry: true });
        setCommandStatus(
          `Explain view is paused because the 3D view could not be confirmed after an error. To resynchronize, ${hint}.`,
          { isRecoveryWarning: true },
        );
        emitState();
        return { ok: false, reason: 'unconfirmed' };
      }
      if (!getSnapshot()) {
        setCommandStatus('No active view snapshot is available to explain.');
        emitState();
        return { ok: false, reason: 'no-snapshot' };
      }
    }

    const captured = Object.freeze({
      submissionId: ++submissionSeq,
      text: normalizedMode === 'explain' ? (trimmed || DEFAULT_EXPLAIN_QUESTION) : trimmed,
      mode: normalizedMode,
      contextKey: readContextKey(),
      contextVersion,
    });

    const hasReadyLocalModel = Boolean(runtime && getModelStatus().state === 'ready');
    let report = capabilityReport;
    if (!hasReadyLocalModel) {
      report = await probeCapabilities();
      if (isSubmissionStale(captured)) {
        setCommandStatus('Request discarded because the view changed while checking compatibility.');
        emitState();
        return { ok: false, stale: true };
      }
    }

    let useDeterministic =
      assistantMode === 'deterministic' || (!hasReadyLocalModel && !report.localLlmEligible);
    let fellBackAfterLoadFailure = false;

    if (!useDeterministic) {
      const readiness = await ensureModelLoaded();
      if (!readiness.ok) {
        if (readiness.reason === 'busy' || modelStatusOverride === 'Model load cancelled.') {
          return readiness;
        }
        // Exhausted local LLM fallback chain — serve immediately via built-in instant mode.
        useDeterministic = true;
        fellBackAfterLoadFailure = true;
        assistantMode = 'deterministic';
        fallbackReason = fallbackReason || 'Local AI model failed to load on this device.';
        modelStatusOverride = null;
        emitState();
      }
    }

    if (isSubmissionStale(captured)) {
      setCommandStatus('Request discarded because the view changed while the model loaded.');
      emitState();
      return { ok: false, stale: true };
    }

    const outcome = await runDualTurn(captured, {
      useDeterministic,
      mode:
        canEditView() || (Boolean(readLessonContext()) && typeof openDraftLesson === 'function')
          ? normalizedMode
          : 'explain',
    });

    if (fellBackAfterLoadFailure && outcome && typeof outcome === 'object' && !outcome.stale) {
      const note = `Local AI model could not run on this device (${fallbackReason}) — answered using built-in instant mode.`;
      setCommandStatus(commandStatusText ? `${note} ${commandStatusText}` : note);
      emitState();
    }
    return outcome;
  }

  async function undoLast() {
    if (isBusy()) {
      return { ok: false, reason: 'busy' };
    }
    if (!canEditView() || !agent.canUndo()) {
      emitState();
      return { ok: false };
    }
    isUndoing = true;
    emitState();
    try {
      const undone = await agent.undoLast();
      const ok =
        typeof undone === 'object' && undone !== null
          ? undone.ok === true
          : Boolean(undone);
      if (ok) {
        viewRecoveryUncertain = false;
        setCommandStatus('Undid last AI view.');
        if (hasGeneratedExplanation || hasUncertainViewNotice) {
          explanationText =
            'View restored by Undo. Click Explain view to describe the current view.';
          hasGeneratedExplanation = false;
          hasUncertainViewNotice = false;
        }
        emitState();
        say('Undid last AI view.');
        return { ok: true };
      }
      if (undone?.recoveryFailed) {
        viewRecoveryUncertain = true;
        const hint = formatUncertainViewRecoveryHint({ includeUndoRetry: true });
        const message =
          `Undo failed and the viewer could not confirm full rollback. To resynchronize, ${hint}.`;
        setCommandStatus(message, { isRecoveryWarning: true });
        explanationText =
          `View state could not be confirmed after an Undo error; Explain view is paused until you ${hint}.`;
        hasGeneratedExplanation = false;
        hasUncertainViewNotice = true;
        emitState();
        say(message);
        return { ok: false, recoveryFailed: true };
      }
      setCommandStatus('Could not restore the previous view.');
      emitState();
      return { ok: false };
    } catch (err) {
      setCommandStatus(`Undo failed: ${err?.message || 'could not restore previous view'}`);
      emitState();
      return { ok: false, error: err };
    } finally {
      isUndoing = false;
      emitState();
    }
  }

  function handleResetView() {
    if (isBusy()) {
      return false;
    }
    if (!canResetAtlasView()) {
      emitState();
      return false;
    }
    const outcome = resetView();
    if (outcome !== false) {
      contextVersion += 1;
      viewRecoveryUncertain = false;
      pendingClarification = null;
      activeTopicEntities = [];
      activeTopicConcepts = [];
      suggestedFollowUps = [];
      manualViewAdjusted = false;
      hasGeneratedExplanation = false;
      hasUncertainViewNotice = false;
      setCommandStatus('Atlas view reset to defaults.');
      explanationText =
        'Atlas view reset to defaults. Ask a question or choose a suggestion above.';
      emitState();
      say('Atlas view reset to defaults.');
      return true;
    }
    return false;
  }

  function stop() {
    if (isLoading) {
      activeLoadController?.abort();
      runtime?.abort?.();
      modelStatusOverride = 'Cancelling model load…';
      emitState();
      return;
    }
    const op = activeOperation;
    if (!op || op.settled) {
      if (cancellingOperations.size > 0) {
        const confirmed = [...cancellingOperations].some((c) => c.stopConfirmed);
        if (!confirmed) {
          for (const c of cancellingOperations) {
            c.stopConfirmed = true;
          }
          setCommandStatus(
            'Stopping cancelled request… Click Stop again to unload the model if unresponsive.',
          );
          emitState();
          return;
        }
        for (const c of [...cancellingOperations]) {
          clearOperationTimer(c);
          void forceRescueUnload(c, c.runtimeGeneration);
        }
      }
      return;
    }

    if (!op.stopping) {
      op.stopping = true;
      op.controller.abort();
      runtime?.abort?.();
      setCommandStatus(
        'Stopping generation… Click Stop again to unload the model if unresponsive.',
      );
      const timerGeneration = op.runtimeGeneration;
      op.stopTimer = setTimeout(() => {
        void forceRescueUnload(op, timerGeneration);
      }, stopWedgeTimeoutMs);
      if (typeof op.stopTimer?.unref === 'function') {
        op.stopTimer.unref();
      }
      emitState();
      return;
    }

    clearOperationTimer(op);
    void forceRescueUnload(op, op.runtimeGeneration);
  }

  function clearUndo() {
    contextVersion += 1;
    agent.clearUndo();
    reconcileLessonLineage();
    if (typeof isViewSynchronized !== 'function') {
      viewRecoveryUncertain = false;
    }
    const viewConfirmed = isCurrentViewConfirmed();
    const unconfirmedNotice = () =>
      `View state could not be confirmed after a viewer error; Explain view is paused until you ${formatUncertainViewRecoveryHint({ includeUndoRetry: true })}.`;

    if (activeOperation && !activeOperation.settled) {
      // Do not cancel an active multi-slide lesson build for intra-lesson scroll/camera sync.
      if (
        activeOperation.kind === 'lesson'
        && activeBuildKey
        && readLessonContext()?.lessonKey === activeBuildKey
      ) {
        emitState();
        return;
      }
      const op = activeOperation;
      op.superseded = true;
      op.settled = true;
      clearOperationTimer(op);
      cancellingOperations.add(op);
      if (!op.controller.signal.aborted) {
        op.controller.abort();
      }
      runtime?.abort?.();
      activeOperation = null;
      if (op.kind === 'lesson') {
        workingProgress = null;
        activeBuildKey = null;
      }
      const timerGeneration = op.runtimeGeneration;
      op.stopTimer = setTimeout(() => {
        void forceRescueUnload(op, timerGeneration);
      }, stopWedgeTimeoutMs);
      if (typeof op.stopTimer?.unref === 'function') {
        op.stopTimer.unref();
      }
      if (op.kind === 'view') {
        setCommandStatus(
          'View changed before AI plan finished; pending view request was cancelled.',
        );
        if (hasGeneratedExplanation || hasUncertainViewNotice || !viewConfirmed) {
          explanationText = viewConfirmed
            ? 'View changed since the last reply. Ask a question to continue.'
            : unconfirmedNotice();
          hasGeneratedExplanation = false;
          hasUncertainViewNotice = !viewConfirmed;
        }
      } else if (op.kind === 'lesson') {
        explanationText = 'View changed before the draft lesson update finished; pending update was cancelled.';
        setCommandStatus('Draft lesson update cancelled because the view changed.');
        hasGeneratedExplanation = false;
      } else if (op.kind === 'explain') {
        explanationText = viewConfirmed
          ? 'View changed while replying; ask again to describe the current view.'
          : unconfirmedNotice();
        setCommandStatus('Explanation cancelled because the view changed.');
        hasGeneratedExplanation = false;
        hasUncertainViewNotice = !viewConfirmed;
      }
    } else {
      if (!viewConfirmed) {
        explanationText = unconfirmedNotice();
        hasGeneratedExplanation = false;
        hasUncertainViewNotice = true;
      } else if (turns.length > 0) {
        manualViewAdjusted = true;
        if (hasUncertainViewNotice) {
          explanationText = 'View resynchronized. Follow-ups continue from the current 3D view.';
          hasUncertainViewNotice = false;
        } else if (hasGeneratedExplanation && explanationText !== turns.at(-1)?.assistantText) {
          explanationText = 'View changed since the last reply. Ask a question to continue.';
          hasGeneratedExplanation = false;
        }
      } else if (hasGeneratedExplanation || hasUncertainViewNotice) {
        explanationText = 'View changed since the last reply. Ask a question to continue.';
        hasGeneratedExplanation = false;
        hasUncertainViewNotice = false;
      }
      if (viewConfirmed && hasRecoveryCommandStatus) {
        setCommandStatus('View resynchronized.');
      }
    }
    emitState();
  }

  function unloadForContextLoss() {
    // Zero-cost, zero-import no-op if the user never opted in.
    if (!runtime && !runtimePromise) return Promise.resolve();
    runtimeGeneration += 1;
    const prevController = activeLoadController;
    activeLoadController = null;
    isLoading = false;
    if (prevController && !prevController.signal.aborted) {
      prevController.abort();
    }
    if (activeOperation && !activeOperation.settled) {
      const prevOp = activeOperation;
      prevOp.settled = true;
      prevOp.rescued = true;
      clearOperationTimer(prevOp);
      if (!prevOp.controller.signal.aborted) {
        prevOp.controller.abort();
      }
      activeOperation = null;
      workingProgress = null;
      activeBuildKey = null;
      prevOp.onForceRescue?.();
    }
    for (const c of cancellingOperations) {
      c.rescued = true;
      clearOperationTimer(c);
      c.onForceRescue?.();
    }
    cancellingOperations.clear();
    const teardown = runtime
      ? Promise.resolve(runtime.unloadForContextLoss()).catch(() => {})
      : runtimePromise.then((rt) => rt?.unloadForContextLoss?.()).catch(() => {});
    return teardown.finally(() => {
      lessonUndoStack = [];
      latestDraftInfo = null;
      progressState = null;
      modelStatusOverride = null;
      setCommandStatus('Model unloaded because the 3D graphics context was lost.');
      emitState();
    });
  }

  function cleanupOnPageHide() {
    if (activeOperation && !activeOperation.settled && activeOperation.kind === 'lesson') {
      const op = activeOperation;
      op.superseded = true;
      op.settled = true;
      clearOperationTimer(op);
      if (!op.controller.signal.aborted) {
        op.controller.abort();
      }
      activeOperation = null;
      workingProgress = null;
      activeBuildKey = null;
      op.onForceRescue?.();
    }
    for (const c of cancellingOperations) {
      if (c.kind === 'lesson') {
        c.superseded = true;
        clearOperationTimer(c);
        c.onForceRescue?.();
      }
    }
    workingProgress = null;
    activeBuildKey = null;
  }

  function syncAvailability() {
    return emitState();
  }

  return Object.freeze({
    getState: buildStateSnapshot,
    getModelStatus,
    getRecommendedProfile: () => recommended,
    getGpuSupport: () => gpuSupport,
    getCapabilityReport: () => capabilityReport,
    probeCapabilities,
    setAssistantMode,
    canUndo: () => agent.canUndo(),
    setSelectedModel,
    setSelectedDevice,
    syncSelections,
    loadModel,
    loadLocalFiles,
    unloadModel,
    checkCache,
    clearCache,
    submit,
    startNewSession,
    setLessonActionMode,
    setLessonInputMode,
    suggestLessonTitle,
    resetLessonContext,
    submitCreateLesson,
    submitEditSlide,
    submitInsertSlides,
    openAsDraftLesson,
    undoLessonRevision,
    getDownloadableDraftSource,
    undoLast,
    clearUndo,
    resetView: handleResetView,
    stop,
    syncAvailability,
    cleanupOnPageHide,
    unloadForContextLoss,
  });
}
