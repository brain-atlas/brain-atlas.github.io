/**
 * Pure, DOM-free session controller for the T3 opt-in local Brain Atlas AI.
 *
 * Guarantees:
 * - Zero DOM, zero storage/cookies, zero `eval`/`new Function`, zero Three.js.
 * - Zero static imports of `runtime.js` or `@wllama/wllama`.
 * - Deterministic 3D view commands (no LLM command emission); local LLM is
 *   loaded lazily only for grounded prose explanations and draft lesson creation.
 * - Draft lessons compile atomically in memory and call `openDraftLesson()` ONCE
 *   at completion — zero placeholders, zero `pagehide` orphan scrubs, zero
 *   cross-tab version preconditions.
 */

import { DEFAULT_MODEL_ID, MODELS_ORIGIN, formatCacheBytes, getModelSpec, inspectModelCache } from './catalog.js';
import { buildDraftSlideSnapshot, composeDraftLesson, planDraftSlides } from './draft-lesson.js';
import { AI_DISCLOSURE_LABEL, buildDeterministicSummary, streamGroundedExplanation } from './explainer.js';
import { classifyPrompt, resolveViewCommands } from './view-commands.js';

const INITIAL_EXPLANATION = 'Ask a question or enter a view command. The local model downloads only when you ask for an explanation, create a draft, or load it in Settings.';

function isAbortError(err, signal) {
  return Boolean(signal?.aborted || err?.name === 'AbortError' || err?.code === 'ABORT_ERR');
}

function devicePhrase(resolvedDevice) {
  if (resolvedDevice === 'webgpu') return 'on WebGPU';
  if (resolvedDevice === 'webgpu-unconfirmed') return 'locally';
  return 'on CPU';
}

export function formatModelStatus(status) {
  const spec = getModelSpec(DEFAULT_MODEL_ID);
  if (!status || status.state === 'idle') {
    return `No model loaded. Ready on demand: ${spec.name} (~${spec.downloadMB} MB, ${spec.license}; uses WebGPU when supported, otherwise CPU). Downloads from ${MODELS_ORIGIN}/models/* only when you ask or load.`;
  }
  if (status.state === 'loading') return `Loading ${spec.name}…`;
  if (status.state === 'generating') {
    if (status.resolvedDevice === 'webgpu') return `Generating with ${spec.name} (WebGPU)…`;
    if (status.resolvedDevice === 'webgpu-unconfirmed') return `Generating locally with ${spec.name}…`;
    return `Generating with ${spec.name} (CPU)…`;
  }
  if (status.state === 'error') return `Model error: ${status.lastError || 'unable to initialize model'}`;
  if (status.state === 'ready') {
    const ms = typeof status.loadMs === 'number' ? ` (${status.loadMs} ms)` : '';
    if (status.resolvedDevice === 'webgpu') {
      const hasLayers = Number.isInteger(status.gpuOffloadedLayers) && status.gpuOffloadedLayers > 0
        && Number.isInteger(status.gpuTotalLayers) && status.gpuTotalLayers > 0;
      const layers = hasLayers ? ` (${status.gpuOffloadedLayers}/${status.gpuTotalLayers} layers)` : '';
      return `Ready on WebGPU${layers} — ${spec.name}${ms}`;
    }
    if (status.resolvedDevice === 'webgpu-unconfirmed') {
      return `Ready (WebGPU requested, unconfirmed) — ${spec.name}${ms}`;
    }
    return `Ready on CPU — ${spec.name}${ms}`;
  }
  return `${spec.name}: ${status.state}`;
}

export function createAssistantSession(options = {}) {
  const {
    loadRuntimeModule,
    inspectCache = inspectModelCache,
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
    canResetView = null,
    resetView = null,
    canEditView = () => false,
    applyCommands = () => false,
    restoreSnapshot = () => false,
    onStateChange = null,
    onAnnounce = null,
    maxUndo = 10,
  } = options;

  if (typeof loadRuntimeModule !== 'function') {
    throw new TypeError('createAssistantSession requires loadRuntimeModule().');
  }

  let runtime = null;
  let runtimePromise = null;
  let progress = null;
  let commandStatusText = '';
  let explanationText = INITIAL_EXPLANATION;
  let cacheStatusText = '';
  let cacheInfo = null;
  let cacheRefreshSeq = 0;
  let recoveryWarningActive = false;
  let localUnconfirmed = false;
  let wasUnconfirmed = false;
  let busy = false;
  let stopping = false;
  let abortedForContextLoss = false;
  let activeTask = null;
  let explainStage = null;
  let busyStartedAt = null;
  let hasExplanationChunk = false;
  let draftStage = null;
  let activeController = null;
  let submissionSeq = 0;
  let contextVersion = 0;
  let loadOverrideStatus = null;
  let lessonCheckpoint = null;
  let latestDraftInfo = null;
  let activeDraftKey = null;
  const undoStack = [];
  const draftMatchesContext = () => !activeDraftKey || (getLessonContext()?.lessonKey ?? null) === activeDraftKey;
  const reconcileDraftOwnership = () => { if (activeDraftKey && !draftMatchesContext()) { lessonCheckpoint = null; latestDraftInfo = null; activeDraftKey = null; } };

  const readContextKey = () => (typeof getContextKey === 'function' ? getContextKey() : '');
  const isViewConfirmed = () => (typeof isViewSynchronized === 'function' ? Boolean(isViewSynchronized()) : true) && !localUnconfirmed;
  const say = (msg) => { if (msg) onAnnounce?.(msg); };
  const getRuntimeStatus = () => (runtime?.getStatus?.() ?? loadOverrideStatus ?? { state: 'idle', modelId: null, resolvedDevice: 'cpu', loadMs: null, lastError: null });

  function formatCacheStatus(info) {
    if (!info || !info.supported) return 'Browser cache size unavailable in this browser.';
    if (!info.hasCache) return 'No model cached on this device.';
    const label = info.shardCount === 1 ? '1 shard' : `${info.shardCount} shards`;
    if (info.complete === false) return `Partial cache on this device: ${formatCacheBytes(info.bytes)} (${label}).`;
    return `Cached on this device: ${formatCacheBytes(info.bytes)} (${label}).`;
  }

  async function refreshCacheStatus({ overwriteMessage = true } = {}) {
    const seq = ++cacheRefreshSeq;
    const info = typeof inspectCache === 'function'
      ? await Promise.resolve().then(() => inspectCache()).catch(() => ({ supported: false, bytes: 0, shardCount: 0, hasCache: false }))
      : { supported: false, bytes: 0, shardCount: 0, hasCache: false };
    if (seq !== cacheRefreshSeq) return cacheInfo;
    cacheInfo = info;
    if (overwriteMessage) cacheStatusText = formatCacheStatus(info);
    emitState();
    return info;
  }

  function formatRecoveryHint({ includeUndo = false } = {}) {
    const parts = [];
    if (includeUndo && undoStack.length > 0 && canEditView()) parts.push('retry Undo AI view');
    if (typeof canResetView === 'function' && canResetView()) parts.push('reset the view');
    return parts.length > 0 ? parts.join(' or ') : 'use Viewer controls or reload';
  }

  function buildState() {
    const modelStatus = getRuntimeStatus();
    const viewConfirmed = isViewConfirmed();
    const editable = Boolean(canEditView());
    const inLesson = Boolean(getLessonContext());
    const snap = getSnapshot();
    const canExplainNow = viewConfirmed && Boolean(snap) && !busy;
    return Object.freeze({
      busy,
      isStopping: stopping,
      activeTask,
      busyStartedAt,
      isLoading: modelStatus.state === 'loading',
      isGenerating: modelStatus.state === 'generating'
        || Boolean(activeTask === 'explain' && progress && ['prompt', 'generating', 'streaming'].includes(progress.phase)),
      isInitialExplanation: explanationText === INITIAL_EXPLANATION,
      isAwaitingExplanation: activeTask === 'explain' && !hasExplanationChunk,
      isStreamingExplanation: activeTask === 'explain' && hasExplanationChunk,
      modelStatus,
      modelStatusText: formatModelStatus(modelStatus),
      progress,
      commandStatusText,
      explanationText,
      cacheStatusText,
      hasCachedModel: Boolean(cacheInfo?.hasCache),
      canClearCache: !busy && (cacheInfo === null || !cacheInfo.supported || cacheInfo.hasCache),
      disclosureLabel: AI_DISCLOSURE_LABEL,
      viewConfirmed,
      editable,
      inLesson,
      canSubmit: !busy && (editable || canExplainNow),
      canCreateDraft: !busy && !inLesson && typeof openDraftLesson === 'function' && Boolean(snap),
      canStop: busy && !stopping && Boolean(activeController),
      canUndo: !busy && editable && undoStack.length > 0,
      canReset: Boolean(typeof canResetView === 'function' && canResetView() && !viewConfirmed),
      canUnload: Boolean(runtime && modelStatus.state !== 'idle' && !busy),
      canExplain: canExplainNow,
      canUndoLesson: !busy && Boolean(lessonCheckpoint && draftMatchesContext() && typeof restoreLessonCheckpoint === 'function'),
      canDownloadDraft: Boolean(latestDraftInfo?.markdown && draftMatchesContext()),
    });
  }

  function emitState() {
    const snap = buildState();
    onStateChange?.(snap);
    return snap;
  }

  function handleRuntimeProgress(evt) {
    if (stopping || activeController?.signal?.aborted) return;
    if (!evt || evt.phase === 'idle') {
      if (activeTask) return;
      progress = null;
      emitState();
      return;
    }
    if (evt.phase === 'ready') {
      const tag = devicePhrase(evt?.resolvedDevice ?? getRuntimeStatus().resolvedDevice);
      if (activeTask === 'explain') {
        if (explainStage === 'loading') {
          progress = { phase: 'prompt', resolvedDevice: evt?.resolvedDevice ?? getRuntimeStatus().resolvedDevice, progress: null, indeterminate: true, message: `Model ready — processing prompt ${tag}…` };
          emitState();
        }
        return;
      }
      if (activeTask === 'draft') {
        if (draftStage?.step === 'loading') {
          progress = { phase: 'planning', resolvedDevice: evt?.resolvedDevice ?? getRuntimeStatus().resolvedDevice, progress: null, indeterminate: true, message: `Model ready — planning draft slides ${tag}…` };
          emitState();
        }
        return;
      }
      progress = null;
      emitState();
      return;
    }
    if (activeTask === 'draft' && ['prompt', 'generating', 'streaming'].includes(evt.phase)) {
      const resolvedDevice = evt?.resolvedDevice ?? getRuntimeStatus().resolvedDevice;
      const tag = devicePhrase(resolvedDevice);
      if (draftStage?.step === 'planning') {
        const firstNote = evt.phase === 'prompt' && evt.firstGpuTurn ? ' (first answer takes a moment)' : '';
        progress = evt.phase === 'prompt' && typeof evt.progress === 'number'
          ? { phase: 'planning', resolvedDevice, progress: evt.progress, indeterminate: false, message: `Planning draft slides — reading prompt (${evt.progress}%)…${firstNote}` }
          : {
            phase: 'planning',
            resolvedDevice,
            progress: null,
            indeterminate: true,
            message: evt.phase === 'prompt' && evt.firstGpuTurn
              ? `Planning draft slides ${tag} — first answer takes a moment…`
              : `Planning draft slides ${tag}…`,
          };
        emitState();
        return;
      }
      if (draftStage?.step === 'drafting') {
        const { index, total } = draftStage;
        if (evt.phase === 'prompt' && typeof evt.progress === 'number') {
          progress = { phase: 'drafting', resolvedDevice, progress: evt.progress, indeterminate: false, message: `Drafting slide ${index} of ${total} — reading prompt (${evt.progress}%)…` };
        } else if (evt.phase === 'streaming') {
          progress = { phase: 'drafting', resolvedDevice, progress: null, indeterminate: true, message: `Drafting slide ${index} of ${total} — writing ${tag}…` };
        } else {
          progress = { phase: 'drafting', resolvedDevice, progress: null, indeterminate: true, message: `Drafting slide ${index} of ${total} — generating ${tag}…` };
        }
        emitState();
        return;
      }
    }
    progress = evt;
    emitState();
  }

  async function ensureRuntime() {
    if (runtime) return runtime;
    if (!runtimePromise) {
      runtimePromise = Promise.resolve().then(() => loadRuntimeModule()).then((mod) => {
        if (typeof mod?.createBrowserLlmRuntime !== 'function') throw new Error('Runtime module missing createBrowserLlmRuntime.');
        runtime = mod.createBrowserLlmRuntime({
          onProgress: handleRuntimeProgress,
        });
        return runtime;
      }).catch((err) => { runtimePromise = null; throw err; });
    }
    return runtimePromise;
  }

  async function loadModel() {
    if (busy) return { ok: false, reason: 'busy' };
    busy = true;
    stopping = false;
    abortedForContextLoss = false;
    activeTask = 'load';
    busyStartedAt = Date.now();
    loadOverrideStatus = { state: 'loading', modelId: DEFAULT_MODEL_ID, resolvedDevice: 'cpu', loadMs: null, lastError: null };
    const controller = new AbortController();
    activeController = controller;
    progress = { phase: 'loading', progress: null, indeterminate: true, message: `Loading ${getModelSpec(DEFAULT_MODEL_ID).name}…` };
    emitState();
    let loadStarted = false;
    try {
      const rt = await ensureRuntime();
      if (controller.signal.aborted) { loadOverrideStatus = null; if (!abortedForContextLoss) commandStatusText = 'Model load cancelled.'; return { ok: false, stopped: true }; }
      loadStarted = true;
      const status = await rt.load({ modelId: DEFAULT_MODEL_ID, contextLength: 2048, signal: controller.signal });
      loadOverrideStatus = null; progress = null;
      if (status?.state === 'ready' && isViewConfirmed()) commandStatusText = '';
      say('Local AI model ready.');
      return { ok: true, status };
    } catch (err) {
      progress = null;
      if (isAbortError(err, controller.signal)) { loadOverrideStatus = null; if (!abortedForContextLoss) commandStatusText = 'Model load cancelled.'; return { ok: false, stopped: true }; }
      loadOverrideStatus = { state: 'error', modelId: DEFAULT_MODEL_ID, resolvedDevice: 'cpu', loadMs: null, lastError: err?.message || 'load failed' };
      commandStatusText = `Model load failed: ${loadOverrideStatus.lastError}`;
      return { ok: false, error: loadOverrideStatus.lastError };
    } finally {
      if (activeController === controller) activeController = null;
      stopping = false; abortedForContextLoss = false; activeTask = null; busyStartedAt = null; progress = null; busy = false; emitState();
      if (loadStarted) void refreshCacheStatus({ overwriteMessage: true });
    }
  }

  async function unloadModel() {
    if (runtime) await runtime.unload?.();
    loadOverrideStatus = null; progress = null; commandStatusText = 'Model unloaded.'; emitState();
    return { ok: true };
  }

  async function clearCache() {
    if (busy) return { ok: false, reason: 'busy' };
    cacheRefreshSeq += 1;
    busy = true; cacheStatusText = 'Clearing cached model…'; emitState();
    try {
      await (await ensureRuntime()).clearCache?.();
      cacheInfo = { supported: true, bytes: 0, shardCount: 0, hasCache: false };
      cacheStatusText = 'Model cache cleared.';
      return { ok: true };
    } catch (err) {
      cacheStatusText = `Could not clear cache: ${err?.message || 'unknown error'}`;
      return { ok: false, error: err?.message };
    } finally {
      stopping = false; abortedForContextLoss = false; progress = null; busy = false; emitState();
      void refreshCacheStatus({ overwriteMessage: false });
    }
  }

  async function ensureReadyLlm(controller, isStale) {
    if (runtime?.getStatus?.().state === 'ready') return runtime;
    const rt = await ensureRuntime();
    if (isStale() || controller.signal.aborted) return null;
    if (rt.getStatus?.().state !== 'ready') {
      try {
        await rt.load({ modelId: DEFAULT_MODEL_ID, contextLength: 2048, signal: controller.signal });
      } finally {
        void refreshCacheStatus({ overwriteMessage: true });
      }
    }
    return rt.getStatus?.().state === 'ready' ? rt : null;
  }

  function startOp() {
    const capturedId = ++submissionSeq, capturedVersion = contextVersion, capturedKey = readContextKey();
    const controller = new AbortController();
    activeController = controller; busy = true; abortedForContextLoss = false;
    return { controller, isStale: () => submissionSeq !== capturedId || contextVersion !== capturedVersion || readContextKey() !== capturedKey };
  }

  async function submit({ text = '', mode = 'ask' } = {}) {
    if (busy) return { ok: false, reason: 'busy' };
    const trimmed = String(text ?? '').trim();
    if (!trimmed && mode !== 'explain') { commandStatusText = 'Enter a question or view command first.'; emitState(); return { ok: false, reason: 'empty', focusPrompt: true }; }
    const editable = Boolean(canEditView());
    const intentKind = mode === 'explain' ? 'explain' : classifyPrompt(trimmed, { canEditView: editable });

    if (intentKind === 'explain') {
      if (!isViewConfirmed()) {
        explanationText = `Explain view is paused because the 3D view could not be confirmed. To resynchronize, ${formatRecoveryHint({ includeUndo: true })}.`;
        wasUnconfirmed = true; emitState();
        return { ok: false, reason: 'unconfirmed' };
      }
      const snapshot = getSnapshot();
      if (!snapshot) { commandStatusText = 'No active view snapshot is available to explain.'; emitState(); return { ok: false, reason: 'no-snapshot' }; }
      const { controller, isStale } = startOp();
      stopping = false;
      activeTask = 'explain';
      explainStage = runtime?.getStatus?.().state === 'ready' ? 'inferring' : 'loading';
      hasExplanationChunk = false;
      busyStartedAt = Date.now();
      commandStatusText = '';
      const readyDevice = getRuntimeStatus().resolvedDevice;
      progress = explainStage === 'inferring'
        ? { phase: 'prompt', resolvedDevice: readyDevice, progress: null, indeterminate: true, message: `Processing prompt ${devicePhrase(readyDevice)}…` }
        : { phase: 'loading', progress: null, indeterminate: true, message: `Starting ${getModelSpec(DEFAULT_MODEL_ID).name}…` };
      emitState();
      try {
        let activeLlm = null;
        try { activeLlm = await ensureReadyLlm(controller, isStale); } catch (loadErr) {
          if (isAbortError(loadErr, controller.signal)) {
            if (!abortedForContextLoss) commandStatusText = 'Stopped.';
            return { ok: false, stopped: true };
          }
          commandStatusText = 'Local AI model unavailable — showing grounded summary.';
        }
        if (isStale() || controller.signal.aborted) {
          if (controller.signal.aborted && !abortedForContextLoss && !commandStatusText) commandStatusText = 'Stopped.';
          return { ok: false, stale: true };
        }
        explainStage = 'inferring';
        if (activeLlm) {
          const activeDevice = activeLlm.getStatus?.().resolvedDevice ?? getRuntimeStatus().resolvedDevice;
          progress = { phase: 'prompt', resolvedDevice: activeDevice, progress: null, indeterminate: true, message: `Processing prompt ${devicePhrase(activeDevice)}…` };
        } else {
          progress = null;
        }
        emitState();
        const result = await streamGroundedExplanation(activeLlm, {
          snapshot, catalog: getCatalog(), grounding: typeof getGrounding === 'function' ? getGrounding() : undefined,
          fidelityIds: typeof getFidelityIds === 'function' ? getFidelityIds() : [],
          question: trimmed || 'Briefly explain the visible structures and real vs schematic status.',
          lessonContext: getLessonContext(), signal: controller.signal,
          onChunk: (partial, meta) => {
            if (!isStale() && !controller.signal.aborted && !stopping && partial) {
              hasExplanationChunk = true;
              explanationText = partial;
              if (activeLlm && !meta?.isFallback) {
                progress = { phase: 'streaming', progress: null, indeterminate: true, message: 'Streaming response…' };
              }
              emitState();
            }
          },
        });
        if (isStale() || controller.signal.aborted) {
          if (controller.signal.aborted && !abortedForContextLoss && !commandStatusText) commandStatusText = 'Stopped.';
          return { ok: false, stale: true };
        }
        explanationText = result.text;
        say('Answer ready.');
        return { ok: true, text: result.text, disclosure: result.disclosure, usedFallback: result.usedFallback };
      } catch (err) {
        if (isAbortError(err, controller.signal)) {
          if (!abortedForContextLoss) commandStatusText = 'Stopped.';
          return { ok: false, stopped: true };
        }
        commandStatusText = `Explanation failed: ${err?.message || 'unknown error'}`;
        return { ok: false, error: err?.message };
      } finally {
        if (activeController === controller) activeController = null;
        stopping = false; abortedForContextLoss = false; explainStage = null; activeTask = null; hasExplanationChunk = false; busyStartedAt = null; progress = null; busy = false; emitState();
      }
    }

    const snapshot = getSnapshot(), catalog = getCatalog(), grounding = typeof getGrounding === 'function' ? getGrounding() : undefined;
    const beforeSnap = snapshot ? structuredClone(snapshot) : null;
    const resolved = resolveViewCommands(trimmed, { snapshot, catalog, grounding, isGlobalAtlas: typeof isGlobalAtlas === 'function' ? Boolean(isGlobalAtlas()) : undefined });
    if (!resolved.ok) { commandStatusText = resolved.summary; emitState(); return { ok: false, summary: resolved.summary }; }
    if (resolved.alreadySatisfied) { commandStatusText = resolved.summary; explanationText = resolved.summary; emitState(); return { ok: true, alreadySatisfied: true, summary: resolved.summary }; }

    const applyResult = await applyCommands(resolved.commands);
    if (applyResult === false || (applyResult && typeof applyResult === 'object' && applyResult.applied === false)) {
      if (applyResult?.code === 'ASSISTANT_APPLY_RECOVERY_FAILED') {
        localUnconfirmed = true; wasUnconfirmed = true; recoveryWarningActive = true;
        commandStatusText = 'View update failed and complete rollback could not be confirmed; the view may have changed.';
        explanationText = `Explain view is paused because the 3D view may have changed. To resynchronize, ${formatRecoveryHint({ includeUndo: true })}.`;
      } else commandStatusText = applyResult?.message || 'Could not apply view command.';
      emitState(); return { ok: false, code: applyResult?.code };
    }

    if (beforeSnap && maxUndo > 0) { undoStack.push(beforeSnap); while (undoStack.length > maxUndo) undoStack.shift(); }
    localUnconfirmed = false; recoveryWarningActive = false; wasUnconfirmed = false;
    commandStatusText = resolved.commands.length === 1 ? 'Applied 1 view command.' : `Applied ${resolved.commands.length} view commands.`;
    const caveatLine = resolved.caveats?.length ? `\n\nNote: ${resolved.caveats.join(' ')}` : '';
    explanationText = `${resolved.summary}${caveatLine}\n\n${buildDeterministicSummary({ snapshot: getSnapshot() ?? snapshot, catalog, fidelityIds: typeof getFidelityIds === 'function' ? getFidelityIds() : [] })}`;
    say(commandStatusText); emitState();
    return { ok: true, applied: true, commands: resolved.commands, summary: resolved.summary };
  }

  async function createDraftLesson(text = '') {
    if (busy) return { ok: false, reason: 'busy' };
    if (typeof openDraftLesson !== 'function') return { ok: false, reason: 'unsupported' };
    const trimmed = String(text ?? '').trim(), baseSnapshot = getSnapshot(), catalog = getCatalog();
    if (!baseSnapshot || !catalog) { commandStatusText = 'No active view available to create a draft lesson.'; emitState(); return { ok: false, reason: 'no-snapshot' }; }
    const { controller, isStale } = startOp();
    stopping = false;
    activeTask = 'draft';
    draftStage = { step: 'loading' };
    busyStartedAt = Date.now();
    progress = { phase: 'loading', progress: null, indeterminate: true, message: 'Preparing draft lesson…' };
    commandStatusText = ''; emitState();
    try {
      let activeLlm = null;
      try { activeLlm = await ensureReadyLlm(controller, isStale); } catch (err) {
        if (isAbortError(err, controller.signal)) { if (!abortedForContextLoss) commandStatusText = 'Draft lesson cancelled — nothing saved.'; return { ok: false, stopped: true }; }
      }
      if (isStale() || controller.signal.aborted) {
        if (controller.signal.aborted && !abortedForContextLoss) commandStatusText = 'Draft lesson cancelled — nothing saved.';
        return { ok: false, stopped: true };
      }
      const grounding = typeof getGrounding === 'function' ? getGrounding() : undefined;
      const draftDevice = activeLlm?.getStatus?.().resolvedDevice ?? getRuntimeStatus().resolvedDevice;
      const draftTag = devicePhrase(draftDevice);
      draftStage = { step: 'planning' };
      progress = { phase: 'planning', resolvedDevice: draftDevice, progress: null, indeterminate: true, message: `Planning draft slides ${draftTag}…` };
      emitState();
      const plan = await planDraftSlides({ llm: activeLlm, userPrompt: trimmed, catalog, grounding, signal: controller.signal });
      if (isStale() || controller.signal.aborted) {
        if (controller.signal.aborted && !abortedForContextLoss) commandStatusText = 'Draft lesson cancelled — nothing saved.';
        return { ok: false, stopped: true };
      }

      const builtSlides = [];
      let runningSnap = structuredClone(baseSnapshot);
      for (let i = 0; i < plan.slides.length; i += 1) {
        const s = plan.slides[i];
        const curStatus = activeLlm?.getStatus?.();
        const slideDevice = curStatus?.state === 'ready' ? curStatus.resolvedDevice : 'cpu';
        const slideTag = devicePhrase(slideDevice);
        draftStage = { step: 'drafting', index: i + 1, total: plan.slides.length };
        progress = { phase: 'drafting', resolvedDevice: slideDevice, progress: Math.round(((i + 0.5) / plan.slides.length) * 90), indeterminate: true, message: `Drafting slide ${i + 1} of ${plan.slides.length} ${slideTag}…` };
        emitState();
        const built = buildDraftSlideSnapshot({ baseSnapshot: runningSnap, viewPrompt: s.viewPrompt, catalog, grounding });
        runningSnap = built.snapshot;
        const isUnmatched = Boolean(plan.unsupported || (s.viewPrompt && !built.matched && !/^(?:overview|visual\s+system|atlas|default|home)$/i.test(s.viewPrompt.trim())));
        const slideTitle = isUnmatched ? 'Closest Atlas View' : s.title;
        const slideContext = {
          lessonTitle: plan.lessonTitle,
          slideIndex: i + 1,
          slideCount: plan.slides.length,
          slideTitle,
          previousSlideTitle: i > 0 ? (builtSlides[i - 1]?.title ?? null) : null,
        };
        const explained = await streamGroundedExplanation(activeLlm, { snapshot: runningSnap, catalog, grounding, question: s.prompt, viewSummary: built.summary, maxTokens: 240, draftProse: true, slideContext, unsupportedTopic: isUnmatched, signal: controller.signal });
        if (isStale() || controller.signal.aborted) { if (!abortedForContextLoss) commandStatusText = 'Draft lesson cancelled — nothing saved.'; return { ok: false, stopped: true }; }
        const caption = isUnmatched ? 'Closest available Atlas view' : (s.caption || built.summary || slideTitle);
        builtSlides.push({ title: slideTitle, caption, snapshot: runningSnap, prose: explained.text });
      }
      const compiled = composeDraftLesson({ slides: builtSlides, title: plan.lessonTitle, catalog, grounding, userPrompt: trimmed });
      if (isStale() || controller.signal.aborted) {
        if (controller.signal.aborted && !abortedForContextLoss) commandStatusText = 'Draft lesson cancelled — nothing saved.';
        return { ok: false, stopped: true };
      }
      const opened = await openDraftLesson(compiled.markdown, {
        targetSceneIndex: 0, expectedSceneCount: compiled.expectedSceneCount, baseLessonId: null, existingLessonId: null,
        aiGenerated: true, preserveAssistantSession: true, shouldActivate: () => !isStale() && !controller.signal.aborted,
      });
      if (!opened?.ok) {
        commandStatusText = opened?.stale ? 'Draft discarded because the view changed.' : 'Draft lesson failed validation — current view unchanged.';
        return { ok: false, stale: Boolean(opened?.stale), diagnostics: opened?.diagnostics ?? [] };
      }
      lessonCheckpoint = opened.checkpoint ?? null;
      activeDraftKey = opened.activeLessonKey ?? null;
      latestDraftInfo = { filename: compiled.filename, markdown: opened.source ?? compiled.markdown, title: opened.title ?? compiled.title, lessonKey: activeDraftKey };
      commandStatusText = `Opened draft lesson (${compiled.sceneCount} slide${compiled.sceneCount === 1 ? '' : 's'}).`;
      explanationText = `${commandStatusText} Marked [DRAFT] (${AI_DISCLOSURE_LABEL}).`;
      say(commandStatusText);
      return { ok: true, title: latestDraftInfo.title, sceneCount: compiled.sceneCount, saved: opened.saved !== false };
    } catch (err) {
      if (isAbortError(err, controller.signal)) {
        if (!abortedForContextLoss) commandStatusText = 'Draft lesson cancelled — nothing saved.';
        return { ok: false, stopped: true };
      }
      commandStatusText = `Draft creation failed: ${err?.message || 'unknown error'}`;
      return { ok: false, error: err?.message };
    } finally {
      if (activeController === controller) activeController = null;
      stopping = false; abortedForContextLoss = false; activeTask = null; draftStage = null; busyStartedAt = null; progress = null; busy = false; emitState();
    }
  }

  async function undoLast() {
    if (busy || undoStack.length === 0 || !canEditView()) return { ok: false };
    const prev = undoStack.pop();
    const res = await restoreSnapshot(prev);
    if (res === false || (res && typeof res === 'object' && res.ok === false)) {
      if (undoStack.length < maxUndo) undoStack.push(prev);
      if (res?.recoveryFailed) {
        localUnconfirmed = true;
        wasUnconfirmed = true;
        recoveryWarningActive = true;
        commandStatusText = 'Undo failed — the view may have changed. You can retry Undo AI view or reset the view.';
        explanationText = 'Explain view is paused because the previous view could not be restored. To resynchronize, retry Undo AI view or reset the view.';
      } else {
        commandStatusText = 'Undo failed; the previous view was kept on the stack.';
      }
      emitState();
      return { ok: false };
    }
    localUnconfirmed = false;
    recoveryWarningActive = false;
    wasUnconfirmed = false;
    commandStatusText = 'Undid last AI view change.';
    emitState();
    return { ok: true };
  }

  function undoLessonDraft() {
    reconcileDraftOwnership();
    if (busy || !lessonCheckpoint || typeof restoreLessonCheckpoint !== 'function') return { ok: false };
    const res = restoreLessonCheckpoint(lessonCheckpoint);
    const ok = res === true || (Boolean(res) && typeof res === 'object' && res.ok === true);
    if (ok) {
      lessonCheckpoint = null; latestDraftInfo = null; activeDraftKey = null;
      commandStatusText = 'Undid AI draft lesson.'; emitState();
      return { ok: true };
    }
    commandStatusText = (res && typeof res === 'object' && res.message) || 'Could not undo draft lesson.';
    emitState();
    return { ok: false, conflict: Boolean(res?.conflict), message: commandStatusText };
  }

  function reconcileSyncState({ isClearUndo = false } = {}) {
    const confirmed = isViewConfirmed();
    if (!confirmed) {
      wasUnconfirmed = true;
      if (!recoveryWarningActive && (isClearUndo || explanationText === INITIAL_EXPLANATION || !explanationText.startsWith('Explain view is paused'))) {
        explanationText = `Explain view is paused until the 3D view is resynchronized. To resynchronize, ${formatRecoveryHint({ includeUndo: true })}.`;
      }
    } else if (wasUnconfirmed || recoveryWarningActive || explanationText.startsWith('Explain view is paused')) {
      wasUnconfirmed = false;
      recoveryWarningActive = false;
      commandStatusText = 'View resynchronized.';
      explanationText = 'View resynchronized. Ask a question about this view.';
    }
  }

  function clearUndo() {
    contextVersion += 1;
    undoStack.length = 0;
    reconcileDraftOwnership();
    if (activeController && !activeController.signal.aborted) {
      activeController.abort();
      runtime?.abort?.();
      if (busy) {
        stopping = true;
        progress = { phase: 'stopping', progress: null, indeterminate: true, message: 'Stopping…' };
      }
    }
    const hostSynced = typeof isViewSynchronized === 'function' ? Boolean(isViewSynchronized()) : true;
    if (hostSynced) localUnconfirmed = false;
    reconcileSyncState({ isClearUndo: true });
    emitState();
  }

  function syncAvailability() {
    reconcileDraftOwnership();
    const hostSynced = typeof isViewSynchronized === 'function' ? Boolean(isViewSynchronized()) : true;
    if (hostSynced) localUnconfirmed = false;
    reconcileSyncState({ isClearUndo: false });
    return emitState();
  }

  function stop() {
    if (activeController && !activeController.signal.aborted) activeController.abort();
    runtime?.abort?.();
    if (busy && activeController && !stopping) {
      stopping = true;
      progress = { phase: 'stopping', progress: null, indeterminate: true, message: 'Stopping…' };
      emitState();
    }
  }

  function unloadForContextLoss() {
    const hadAbortable = Boolean(busy && activeController);
    if (activeController && !activeController.signal.aborted) activeController.abort();
    loadOverrideStatus = null;
    activeTask = null;
    draftStage = null;
    explainStage = null;
    hasExplanationChunk = false;
    busyStartedAt = null;
    progress = null;
    stopping = hadAbortable;
    abortedForContextLoss = hadAbortable;
    commandStatusText = '3D context was lost; local AI model unloaded.';
    emitState();
    if (runtime?.unloadForContextLoss) {
      return Promise.resolve(runtime.unloadForContextLoss()).finally(() => emitState());
    }
    return Promise.resolve();
  }

  function resetLessonContext() {
    contextVersion += 1;
    const hadAbortable = Boolean(busy && activeController);
    if (activeController && !activeController.signal.aborted) activeController.abort();
    runtime?.abort?.();
    lessonCheckpoint = null; latestDraftInfo = null; activeDraftKey = null;
    if (hadAbortable) {
      stopping = true;
      progress = { phase: 'stopping', progress: null, indeterminate: true, message: 'Stopping…' };
    } else {
      activeTask = null; draftStage = null; explainStage = null; hasExplanationChunk = false; busyStartedAt = null; progress = null; stopping = false;
    }
    emitState();
  }

  return Object.freeze({
    getState: buildState,
    getModelStatus: getRuntimeStatus,
    loadModel,
    unloadModel,
    clearCache,
    refreshCacheStatus,
    submit,
    createDraftLesson,
    undoLast,
    undoLessonDraft,
    getDownloadableDraftSource: () => {
      reconcileDraftOwnership();
      if (!latestDraftInfo) return null;
      const ctx = getLessonContext();
      if (!ctx?.source) return latestDraftInfo;
      const title = ctx.title || latestDraftInfo.title;
      const filename = `${String(title).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'ai-draft-lesson'}.md`;
      return { ...latestDraftInfo, markdown: ctx.source, title, filename };
    },
    clearUndo,
    syncAvailability,
    stop,
    unloadForContextLoss,
    resetLessonContext,
    resetView: () => (typeof resetView === 'function' ? resetView() : false),
  });
}
