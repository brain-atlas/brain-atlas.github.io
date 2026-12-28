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

import { isAbortError } from './abort.js';
import {
  classifyAssistantIntent,
  createAtlasCommandAgent,
} from './atlas-assistant.js';
import {
  detectEnvironmentSync,
  detectSharedGpuSupport,
  probeLlmCapabilities,
} from './capabilities.js';
import {
  DEFAULT_MODEL_ID,
  MODELS_ORIGIN,
  buildAssistantFallbackChain,
  getModelSpec,
  recommendAssistantProfile,
} from './catalog.js';
import {
  createDeterministicAssistantLlm,
} from './deterministic-assistant.js';
import {
  AI_DISCLOSURE_LABEL,
  streamGroundedExplanation,
} from './explainer.js';

export const DEFAULT_STOP_WEDGE_TIMEOUT_MS = 3_000;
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
  let hasAppliedView = false;
  let viewRecoveryUncertain = false;
  let hasUncertainViewNotice = false;
  let hasRecoveryCommandStatus = false;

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

  function isBusy() {
    return (
      isLoading ||
      isClearingCache ||
      isUndoing ||
      cancellingOperations.size > 0 ||
      Boolean(activeOperation && !activeOperation.settled)
    );
  }

  function isRuntimeActive() {
    if (!runtime) return false;
    const state = getModelStatus().state;
    return state === 'generating' || state === 'loading';
  }

  function reconcileSynchronizedState() {
    const viewConfirmed = isCurrentViewConfirmed();
    if (viewConfirmed && hasUncertainViewNotice && !hasGeneratedExplanation) {
      explanationText =
        'View resynchronized. Click Explain view to describe the current view.';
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

  async function probeCapabilities() {
    if (capabilityReport.probed) {
      return capabilityReport;
    }
    if (!probePromise) {
      probePromise = probeLlmCapabilities(envInputs)
        .then((report) => {
          capabilityReport = report;
          const baseGpu = detectSharedGpuSupport(nav, wasm, { hasCompatWasm });
          const nextGpuAvailable = report.webgpu.probed
            ? Boolean(report.webgpu.usable)
            : baseGpu.available;
          gpuSupport = Object.freeze({
            ...baseGpu,
            available: nextGpuAvailable,
            reason: report.webgpu.reason,
          });
          recommended = Object.freeze({
            ...recommendAssistantProfile(report),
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
            if (!report.localLlmEligible) {
              assistantMode = 'deterministic';
              fallbackReason = getCapabilityBlockerSummary(report);
            } else if (!userSelectedMode && !fallbackReason && assistantMode !== 'local-llm') {
              assistantMode = 'local-llm';
            }
          }
          emitState();
          return report;
        })
        .finally(() => {
          probePromise = null;
        });
    }
    return probePromise;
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

  function buildStateSnapshot() {
    reconcileSynchronizedState();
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
    } else if (!editable) {
      viewNoteText =
        'Lesson or readable mode: Ask answers read-only questions grounded in this view without editing the 3D scene.';
      showViewNote = true;
    }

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
      cacheStatusText,
      viewNoteText,
      showViewNote,
      hideSuggestions: hasGeneratedExplanation || hasAppliedView,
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

  async function loadModel({ allowAutoFallback = !userCustomizedDevice } = {}) {
    if (isBusy() || isRuntimeActive()) {
      return false;
    }

    // Reserve loading state synchronously before any await so UI disables controls
    // immediately and concurrent clicks cannot race the capability probe.
    runtimeGeneration += 1;
    isLoading = true;
    const myController = new AbortController();
    activeLoadController = myController;
    setCommandStatus('');
    const requestedModelId = selectedModelId || initialModelId || DEFAULT_MODEL_ID;
    modelStatusOverride = `Preparing ${getModelSpec(requestedModelId)?.name ?? requestedModelId}…`;
    progressState = { phase: 'downloading', progress: 0, message: 'Checking browser compatibility…' };
    emitState();

    let report;
    try {
      report = await probeCapabilities();
    } catch (probeErr) {
      if (activeLoadController === myController) {
        progressState = null;
        modelStatusOverride = `Load failed: ${probeErr?.message || 'capability probe failed'}`;
        isLoading = false;
        activeLoadController = null;
        emitState();
      }
      return false;
    }

    if (activeLoadController !== myController) return false;
    if (myController.signal.aborted) {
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
          succeeded = true;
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
      await rt.load({
        localModelBlobs: files,
        executionMode,
        contextLength: recommended.contextLength ?? ASSISTANT_CONTEXT_LENGTH,
        ...(recommended.kvCacheQuant ? { kvCacheQuant: recommended.kvCacheQuant } : {}),
        signal: myController.signal,
      });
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

  async function ensureModelLoaded() {
    if (runtime) {
      const state = getModelStatus().state;
      if (state === 'generating' || state === 'loading') {
        return { ok: false, reason: 'busy' };
      }
      if (state === 'ready') {
        return isBusy() ? { ok: false, reason: 'busy' } : { ok: true };
      }
    }
    if (isBusy()) {
      return { ok: false, reason: 'busy' };
    }
    const loaded = await loadModel({ allowAutoFallback: !userCustomizedDevice });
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
      activeOperation.settled = true;
      activeOperation.rescued = true;
      clearOperationTimer(activeOperation);
      if (!activeOperation.controller.signal.aborted) {
        activeOperation.controller.abort();
      }
      activeOperation = null;
    }
    for (const c of cancellingOperations) {
      c.rescued = true;
      clearOperationTimer(c);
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

  async function runCreateView(captured, { useDeterministic = false } = {}) {
    if (isBusy() || (!useDeterministic && isRuntimeActive())) {
      return { ok: false, reason: 'busy' };
    }
    if (isSubmissionStale(captured)) {
      return { ok: false, stale: true };
    }
    if (!canEditView()) {
      emitState();
      return { ok: false, reason: 'not-editable' };
    }
    const activeLlm = useDeterministic ? deterministicLlm : runtime;
    if (!useDeterministic && (!runtime || getModelStatus().state !== 'ready')) {
      setCommandStatus('Load a model before creating a view.');
      emitState();
      return { ok: false, reason: 'not-ready' };
    }

    const op = {
      kind: 'view',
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
    setCommandStatus(
      useDeterministic
        ? 'Applying built-in instant view command…'
        : 'Planning allowlisted view commands…',
    );
    emitState();

    try {
      const result = await agent.plan(activeLlm, captured.text, {
        signal: op.controller.signal,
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
      if (op.rescued || op.superseded) {
        return { ok: false, stale: true };
      }
      if (result?.stale || (isSubmissionStale(captured) && !result?.applied)) {
        return { ok: false, stale: true };
      }

      if (result?.applied && Array.isArray(result.commands) && result.commands.length > 0) {
        viewRecoveryUncertain = false;
        hasAppliedView = true;
        const count = result.commands.length;
        const hostStatus = `Applied ${count} view command${count === 1 ? '' : 's'}.`;
        setCommandStatus(hostStatus);
        const sameContext = !isSubmissionStale(captured);
        if (sameContext && typeof result.explanation === 'string' && result.explanation.trim()) {
          explanationText = result.explanation.trim();
          hasGeneratedExplanation = true;
          hasUncertainViewNotice = false;
        } else if (hasGeneratedExplanation || hasUncertainViewNotice) {
          explanationText = 'View updated. Click Explain view to describe the current view.';
          hasGeneratedExplanation = false;
          hasUncertainViewNotice = false;
        }
        emitState();
        say(hostStatus);
        return result;
      }

      if (result?.ok && result.noChangeReason === 'already_satisfied') {
        const hostStatus = 'View already shows the requested view.';
        setCommandStatus(hostStatus);
        if (!isSubmissionStale(captured) && typeof result.explanation === 'string' && result.explanation.trim()) {
          explanationText = result.explanation.trim();
          hasGeneratedExplanation = true;
          hasUncertainViewNotice = false;
        }
        emitState();
        say(hostStatus);
        return result;
      }

      if (result?.ok && result.noChangeReason === 'clarify') {
        const hostStatus = 'Clarification needed — view unchanged.';
        setCommandStatus(hostStatus);
        if (!isSubmissionStale(captured) && typeof result.explanation === 'string' && result.explanation.trim()) {
          explanationText = result.explanation.trim();
          hasGeneratedExplanation = true;
          hasUncertainViewNotice = false;
        }
        emitState();
        say(hostStatus);
        return result;
      }

      if (result?.ok && (!Array.isArray(result.commands) || result.commands.length === 0)) {
        const hostStatus = 'View unchanged — no view commands were generated.';
        setCommandStatus(hostStatus);
        emitState();
        say(hostStatus);
        return result;
      }

      if (isRecoveryFailureResult(result)) {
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
      } else {
        setCommandStatus(formatPlanDiagnostics(result));
        emitState();
      }
      return result;
    } catch (err) {
      if (op.rescued || op.superseded || isSubmissionStale(captured)) {
        return { ok: false, stale: true };
      }
      if (isAbortError(err, op.controller.signal)) {
        setCommandStatus('View generation stopped.');
      } else {
        setCommandStatus(`View request failed: ${err?.message || 'unable to plan view'}`);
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

  async function runExplainView(captured, { useDeterministic = false } = {}) {
    if (isBusy() || (!useDeterministic && isRuntimeActive())) {
      return { ok: false, reason: 'busy' };
    }
    if (isSubmissionStale(captured)) {
      return { ok: false, stale: true };
    }
    const activeLlm = useDeterministic ? deterministicLlm : runtime;
    if (!useDeterministic && (!runtime || getModelStatus().state !== 'ready')) {
      setCommandStatus('Load a model before explaining the view.');
      emitState();
      return { ok: false, reason: 'not-ready' };
    }
    if (!isCurrentViewConfirmed()) {
      const hint = formatUncertainViewRecoveryHint({ includeUndoRetry: true });
      setCommandStatus(
        `Explain view is paused because the 3D view could not be confirmed after an error. To resynchronize, ${hint}.`,
        { isRecoveryWarning: true },
      );
      emitState();
      return { ok: false, reason: 'unconfirmed' };
    }
    const snapshot = getSnapshot();
    const catalog = getCatalog();
    const grounding = typeof getGrounding === 'function' ? getGrounding() : undefined;
    const fidelityIds = typeof getFidelityIds === 'function' ? getFidelityIds() : [];
    if (!snapshot) {
      setCommandStatus('No active view snapshot is available to explain.');
      emitState();
      return { ok: false, reason: 'no-snapshot' };
    }

    const op = {
      kind: 'explain',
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
    let streamedText = '';
    explanationText = useDeterministic
      ? 'Preparing built-in instant summary…'
      : 'Generating explanation…';
    setCommandStatus(
      useDeterministic
        ? 'Summarizing current view (instant mode)…'
        : 'Explaining current view…',
    );
    emitState();

    try {
      const result = await streamGroundedExplanation(activeLlm, {
        snapshot,
        catalog,
        ...(grounding !== undefined ? { grounding } : {}),
        fidelityIds,
        question: captured.text,
        signal: op.controller.signal,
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
      if (op.rescued || op.superseded || isSubmissionStale(captured)) {
        return { ok: false, stale: true };
      }
      const finalText =
        typeof result?.text === 'string' && result.text.length > 0
          ? result.text
          : streamedText;
      explanationText = finalText || 'No explanation text was produced.';
      hasGeneratedExplanation = Boolean(finalText);
      setCommandStatus('Explanation complete.');
      emitState();
      say('View explanation updated (AI-generated, unreviewed).');
      return { ok: true, text: finalText, disclosure: AI_DISCLOSURE_LABEL };
    } catch (err) {
      if (op.rescued || op.superseded || isSubmissionStale(captured)) {
        return { ok: false, stale: true };
      }
      if (isAbortError(err, op.controller.signal)) {
        if (!streamedText) {
          explanationText = 'Explanation stopped.';
        }
        setCommandStatus('Explanation stopped.');
      } else {
        explanationText = `Explanation failed: ${err?.message || 'unable to explain view'}`;
        setCommandStatus('Explanation failed.');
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
   */
  async function submit({ text = '', mode = 'ask' } = {}) {
    if (isBusy() || isRuntimeActive()) {
      return { ok: false, reason: 'busy' };
    }

    const trimmed = typeof text === 'string' ? text.trim() : '';
    const normalizedMode = mode === 'explain' || mode === 'view' ? mode : 'ask';

    if (normalizedMode !== 'explain' && !trimmed) {
      setCommandStatus(
        'Enter a view request first (for example: "Show memory regions" or "Explain this view").',
      );
      emitState();
      return { ok: false, reason: 'empty', focusPrompt: true };
    }

    const editableAtSubmit = Boolean(canEditView());
    const intent =
      normalizedMode === 'explain'
        ? 'explain'
        : normalizedMode === 'view'
          ? 'view'
          : classifyAssistantIntent(trimmed, { canEditView: editableAtSubmit });

    if (intent === 'explain') {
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
    } else if (!editableAtSubmit) {
      emitState();
      return { ok: false, reason: 'not-editable' };
    }

    const captured = Object.freeze({
      submissionId: ++submissionSeq,
      text: intent === 'explain' ? (trimmed || DEFAULT_EXPLAIN_QUESTION) : trimmed,
      mode: normalizedMode,
      intent,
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

    const outcome =
      captured.intent === 'explain'
        ? await runExplainView(captured, { useDeterministic })
        : !canEditView()
          ? (() => {
              setCommandStatus('Request discarded because the view changed while the model loaded.');
              emitState();
              return { ok: false, stale: true };
            })()
          : await runCreateView(captured, { useDeterministic });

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
      hasAppliedView = false;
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
    if (typeof isViewSynchronized !== 'function') {
      viewRecoveryUncertain = false;
    }
    const viewConfirmed = isCurrentViewConfirmed();
    const unconfirmedNotice = () =>
      `View state could not be confirmed after a viewer error; Explain view is paused until you ${formatUncertainViewRecoveryHint({ includeUndoRetry: true })}.`;

    if (activeOperation && !activeOperation.settled) {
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
            ? 'View changed since the last explanation. Click Explain view to describe the current view.'
            : unconfirmedNotice();
          hasGeneratedExplanation = false;
          hasUncertainViewNotice = !viewConfirmed;
        }
      } else if (op.kind === 'explain') {
        explanationText = viewConfirmed
          ? 'View changed while explaining; click Explain view to describe the current view.'
          : unconfirmedNotice();
        setCommandStatus('Explanation cancelled because the view changed.');
        hasGeneratedExplanation = false;
        hasUncertainViewNotice = !viewConfirmed;
      }
    } else {
      if (hasGeneratedExplanation || hasUncertainViewNotice || !viewConfirmed) {
        explanationText = viewConfirmed
          ? 'View changed since the last explanation. Click Explain view to describe the current view.'
          : unconfirmedNotice();
        hasGeneratedExplanation = false;
        hasUncertainViewNotice = !viewConfirmed;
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
      activeOperation.settled = true;
      activeOperation.rescued = true;
      clearOperationTimer(activeOperation);
      if (!activeOperation.controller.signal.aborted) {
        activeOperation.controller.abort();
      }
      activeOperation = null;
    }
    for (const c of cancellingOperations) {
      c.rescued = true;
      clearOperationTimer(c);
    }
    cancellingOperations.clear();
    const teardown = runtime
      ? Promise.resolve(runtime.unloadForContextLoss()).catch(() => {})
      : runtimePromise.then((rt) => rt?.unloadForContextLoss?.()).catch(() => {});
    return teardown.finally(() => {
      progressState = null;
      modelStatusOverride = null;
      setCommandStatus('Model unloaded because the 3D graphics context was lost.');
      emitState();
    });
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
    undoLast,
    clearUndo,
    resetView: handleResetView,
    stop,
    syncAvailability,
    unloadForContextLoss,
  });
}
