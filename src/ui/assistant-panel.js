/**
 * Opt-in local browser-LLM Assistant drawer UI.
 *
 * Security & lazy-loading invariants:
 * - Zero static imports of `src/llm/runtime.js` or `@wllama/wllama`.
 *   `../llm/runtime.js` is dynamically imported ONLY inside explicit user opt-in actions
 *   (Download & enable model, Load local .gguf file(s), Check cache, Clear cached models).
 * - Zero `innerHTML`, `outerHTML`, or `insertAdjacentHTML`; all DOM is built and updated
 *   via `createElement`, `textContent`, and `setAttribute`.
 * - Zero persistence: never writes prompts, explanations, model choices, or Undo history
 *   to `localStorage` or `sessionStorage`.
 * - Scientific honesty: explanation output sits permanently under `#assistant-explanation-badge`
 *   displaying `AI_DISCLOSURE_LABEL` and reports `status.resolvedDevice` honestly.
 */

import {
  DEFAULT_MODEL_ID,
  MODEL_CATALOG,
  MODELS_ORIGIN,
  getModelSpec,
} from '../llm/catalog.js';
import { createAtlasCommandAgent } from '../llm/atlas-assistant.js';
import {
  AI_DISCLOSURE_LABEL,
  streamGroundedExplanation,
} from '../llm/explainer.js';

const DEFAULT_STOP_WEDGE_TIMEOUT_MS = 3_000;
const ASSISTANT_CONTEXT_LENGTH = 4096;
const DEFAULT_EXPLAIN_QUESTION =
  'Briefly explain the visible structures, active pathways, and model fidelity status in this view.';

// Minimal WASM module using i8x16.relaxed_swizzle so we can probe shared-GPU
// browser prerequisites before opt-in without importing `../llm/runtime.js`.
const RELAXED_SIMD_PROBE_BYTES = new Uint8Array([
  0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 15,
  1, 13, 0, 65, 0, 253, 15, 65, 0, 253, 15, 253, 128, 2, 11,
]);

function detectLocalSharedGpuSupport(nav, wasm) {
  const hasWebGpu = Boolean(nav?.gpu);
  const hasJspi = typeof wasm?.Suspending === 'function';
  let hasRelaxedSimd = false;
  try {
    hasRelaxedSimd =
      typeof wasm?.validate === 'function' && wasm.validate(RELAXED_SIMD_PROBE_BYTES);
  } catch {
    hasRelaxedSimd = false;
  }
  const missing = [];
  if (!hasWebGpu) missing.push('WebGPU');
  if (!hasJspi) missing.push('WebAssembly JSPI');
  if (!hasRelaxedSimd) missing.push('WebAssembly relaxed SIMD');
  return {
    available: hasWebGpu && hasJspi && hasRelaxedSimd,
    missing,
  };
}

function defaultLoadRuntimeModule() {
  return import('../llm/runtime.js');
}

function formatMegabytes(bytes) {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return '0.0 MB';
  return `${(bytes / 1_048_576).toFixed(1)} MB`;
}

function formatModelStatus(status) {
  if (!status || status.state === 'idle') {
    return 'No model loaded. No external weights download until you choose Download & enable model.';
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

  if (status.state === 'generating') {
    return `Generating with ${label} (${deviceLabel})…`;
  }
  if (status.state === 'ready') {
    const timing = typeof status.loadMs === 'number' ? ` (${status.loadMs} ms)` : '';
    if (status.resolvedDevice === 'cpu') {
      return `Ready on CPU — ${label}${timing}`;
    }
    return `Ready (${deviceLabel}) — ${label}${timing}`;
  }
  return `${label}: ${status.state}`;
}

function formatCacheSummary(summary) {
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

function isAbortLikeError(err, signal) {
  return Boolean(
    signal?.aborted ||
      (err && typeof err === 'object' && (err.name === 'AbortError' || err.name === 'WllamaAbortError')),
  );
}

/**
 * Create and mount the opt-in AI Assistant drawer controller.
 *
 * @param {object} options
 * @returns {Readonly<{
 *   open: () => void,
 *   close: () => void,
 *   syncAvailability: () => void,
 *   unloadForContextLoss: () => Promise<void>,
 *   clearUndo: () => void,
 *   isOpen: () => boolean,
 *   getModelStatus: () => Readonly<object>,
 * }>}
 */
export function createAssistantPanel(options = {}) {
  const {
    document: doc = globalThis.document,
    navigator: nav = globalThis.navigator,
    WebAssembly: wasm = globalThis.WebAssembly,
    dialog = doc?.getElementById('assistant-drawer') ?? null,
    body = doc?.getElementById('assistant-drawer-body') ?? null,
    trigger = doc?.getElementById('assistant-trigger') ?? null,
    triggers = null,
    closeButton = doc?.getElementById('assistant-drawer-close') ?? null,
    getSnapshot = () => null,
    getCatalog = () => null,
    getContextKey = null,
    isGlobalAtlas = null,
    isViewSynchronized = null,
    getFidelityIds = () => [],
    canEditView = () => false,
    applyCommands = () => false,
    restoreSnapshot = () => false,
    onBeforeOpen = null,
    announce = null,
    loadRuntimeModule = defaultLoadRuntimeModule,
    stopWedgeTimeoutMs = DEFAULT_STOP_WEDGE_TIMEOUT_MS,
    maxUndo,
    maxRepairTurns,
  } = options;

  if (!doc || !dialog || !body) {
    throw new Error('createAssistantPanel requires document, #assistant-drawer, and #assistant-drawer-body.');
  }

  const agent = createAtlasCommandAgent({
    getSnapshot,
    getCatalog,
    applyCommands,
    restoreSnapshot,
    canEditView,
    ...(typeof getContextKey === 'function' ? { getContextKey } : {}),
    ...(typeof isGlobalAtlas === 'function' ? { isGlobalAtlas } : {}),
    ...(maxUndo !== undefined ? { maxUndo } : {}),
    ...(maxRepairTurns !== undefined ? { maxRepairTurns } : {}),
  });

  const gpuSupport = detectLocalSharedGpuSupport(nav, wasm);
  const opfsSupported = typeof nav?.storage?.getDirectory === 'function';
  const triggerCandidates = Array.isArray(triggers)
    ? triggers.filter(Boolean)
    : [trigger, doc?.getElementById('stage-assistant-trigger')].filter(Boolean);
  let lastInvoker = null;

  let runtime = null;
  let runtimePromise = null;
  let isLoading = false;
  let isClearingCache = false;
  let isCheckingCache = false;
  let isUndoing = false;
  let activeLoadController = null;
  let activeOperation = null;
  const cancellingOperations = new Set();
  let hasGeneratedExplanation = false;
  let viewRecoveryUncertain = false;
  let hasUncertainViewNotice = false;
  let hasRecoveryCommandStatus = false;

  function setCommandStatus(text, { isRecoveryWarning = false } = {}) {
    commandStatusEl.textContent = text;
    hasRecoveryCommandStatus = Boolean(isRecoveryWarning);
  }

  function isCurrentViewConfirmed() {
    if (typeof isViewSynchronized === 'function') {
      return Boolean(isViewSynchronized());
    }
    return !viewRecoveryUncertain;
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

  function el(tag, className, text) {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function say(text) {
    if (typeof announce === 'function' && text) {
      announce(text);
    }
  }

  // --- Build DOM inside #assistant-drawer-body (text-only, zero innerHTML) ---
  const disclosureSection = el('section', 'assistant-section assistant-disclosure-section');
  disclosureSection.setAttribute('aria-labelledby', 'assistant-privacy-heading');
  const privacyHeading = el('h3', '', 'Local, opt-in only');
  privacyHeading.id = 'assistant-privacy-heading';
  const privacyCopy = el(
    'p',
    'assistant-note',
    `No external model weights download until you click Download & enable model. Checking or clearing the cache or loading local .gguf files loads the same-origin local runtime JS/WASM without fetching external weights. Downloading a mirror model requests that model path from read-only ${MODELS_ORIGIN}/models/* and caches shards in OPFS until cleared. Prompts, explanations, model preferences, and Undo history stay in memory in this tab and are never persisted or sent to any server (accepted view edits in the global Atlas follow the viewer's existing local Atlas autosave like manual edits; temporary lesson views are never saved).`,
  );
  const standaloneNote = el(
    'p',
    'assistant-note',
    'Standalone desktop binary: the default -addr 127.0.0.1:0 usually picks an unused ephemeral port on each launch, typically giving each run a separate origin and OPFS model cache. Use a fixed address such as -addr 127.0.0.1:<port> for persistent OPFS caching (127.0.0.1 and localhost are distinct origins, and any other local server later bound to that port shares the OPFS cache), or use Load local .gguf file(s) below for zero external weight traffic.',
  );
  disclosureSection.append(privacyHeading, privacyCopy, standaloneNote);

  const modelSection = el('section', 'assistant-section');
  modelSection.setAttribute('aria-labelledby', 'assistant-model-heading');
  const modelHeading = el('h3', '', 'Model & runtime');
  modelHeading.id = 'assistant-model-heading';

  const modelField = el('div', 'assistant-field');
  const modelLabel = el('label', '', 'Model');
  modelLabel.setAttribute('for', 'assistant-model-select');
  const modelSelect = el('select');
  modelSelect.id = 'assistant-model-select';
  for (const spec of MODEL_CATALOG) {
    const opt = el('option', '', `${spec.name} · ~${spec.downloadMB} MB · ${spec.license}`);
    opt.value = spec.id;
    if (spec.id === DEFAULT_MODEL_ID) {
      opt.selected = true;
    }
    modelSelect.append(opt);
  }
  modelSelect.value = DEFAULT_MODEL_ID;
  modelField.append(modelLabel, modelSelect);

  const modelDetails = el('div', 'assistant-model-details');
  const modelMetaEl = el('p', 'assistant-note');
  modelMetaEl.id = 'assistant-model-meta';
  const modelLicenseNoteEl = el('p', 'assistant-note assistant-license-note');
  modelLicenseNoteEl.id = 'assistant-model-license-note';
  const modelLinksRow = el('div', 'assistant-links');
  const licenseLink = el('a', '', 'Model LICENSE');
  licenseLink.id = 'assistant-license-link';
  licenseLink.target = '_blank';
  licenseLink.rel = 'noopener noreferrer';
  const changesLink = el('a', '', 'Mirror CHANGES.txt');
  changesLink.id = 'assistant-changes-link';
  changesLink.target = '_blank';
  changesLink.rel = 'noopener noreferrer';
  modelLinksRow.append(licenseLink, changesLink);
  modelDetails.append(modelMetaEl, modelLicenseNoteEl, modelLinksRow);

  const deviceField = el('div', 'assistant-field');
  const deviceLabel = el('label', '', 'Execution mode');
  deviceLabel.setAttribute('for', 'assistant-device-select');
  const deviceSelect = el('select');
  deviceSelect.id = 'assistant-device-select';
  const cpuOption = el('option', '', 'CPU');
  cpuOption.value = 'cpu';
  cpuOption.selected = true;
  const gpuOption = el(
    'option',
    '',
    gpuSupport.available
      ? 'Shared GPU (experimental)'
      : `Shared GPU (experimental — unavailable: missing ${gpuSupport.missing.join(', ')})`,
  );
  gpuOption.value = 'shared-gpu';
  if (!gpuSupport.available) {
    gpuOption.disabled = true;
  }
  deviceSelect.append(cpuOption, gpuOption);
  deviceSelect.value = 'cpu';

  const deviceNoteEl = el(
    'p',
    'assistant-note',
    gpuSupport.available
      ? 'CPU is the reliable default. Shared GPU is experimental and Wllama does not confirm whether GPU offload succeeded or fell back to CPU.'
      : `Shared GPU is unavailable in this browser (missing ${gpuSupport.missing.join(', ')}). Using CPU mode.`,
  );
  deviceNoteEl.id = 'assistant-device-note';
  deviceField.append(deviceLabel, deviceSelect, deviceNoteEl);

  const lifecycleActions = el('div', 'assistant-actions');
  const loadMirrorBtn = el('button', 'assistant-primary', 'Download & enable model');
  loadMirrorBtn.id = 'assistant-load-mirror';
  loadMirrorBtn.type = 'button';

  const localFilesInput = el('input', 'sr-only');
  localFilesInput.id = 'assistant-local-files';
  localFilesInput.type = 'file';
  localFilesInput.multiple = true;
  localFilesInput.setAttribute('accept', '.gguf');
  localFilesInput.setAttribute('aria-label', 'Choose local GGUF model file or shards');

  const loadLocalBtn = el('button', '', 'Load local .gguf file(s)…');
  loadLocalBtn.id = 'assistant-load-local';
  loadLocalBtn.type = 'button';

  const unloadBtn = el('button', '', 'Unload model');
  unloadBtn.id = 'assistant-unload';
  unloadBtn.type = 'button';
  unloadBtn.disabled = true;

  lifecycleActions.append(loadMirrorBtn, localFilesInput, loadLocalBtn, unloadBtn);

  const cacheActions = el('div', 'assistant-actions');
  const checkCacheBtn = el('button', '', 'Check cache');
  checkCacheBtn.id = 'assistant-check-cache';
  checkCacheBtn.type = 'button';

  const clearCacheBtn = el('button', '', 'Clear cached models');
  clearCacheBtn.id = 'assistant-clear-cache';
  clearCacheBtn.type = 'button';

  cacheActions.append(checkCacheBtn, clearCacheBtn);

  const modelStatusEl = el('p', 'assistant-status', formatModelStatus(null));
  modelStatusEl.id = 'assistant-model-status';
  modelStatusEl.setAttribute('role', 'status');
  modelStatusEl.setAttribute('aria-live', 'polite');

  const progressBar = el('progress', 'assistant-progress-bar');
  progressBar.id = 'assistant-progress-bar';
  progressBar.setAttribute('max', '100');
  progressBar.value = 0;
  progressBar.hidden = true;

  const progressTextEl = el('p', 'assistant-note', '');
  progressTextEl.id = 'assistant-progress-text';
  progressTextEl.setAttribute('role', 'status');
  progressTextEl.setAttribute('aria-live', 'polite');
  progressTextEl.hidden = true;

  const cacheStatusEl = el(
    'p',
    'assistant-note',
    opfsSupported
      ? 'Cache not checked yet. Mirror downloads verify SHA-256 digests before loading.'
      : 'Browser OPFS storage is unavailable in this context (for example private browsing or a restricted origin). Mirror caching may not persist; loading local .gguf file(s) works directly from memory with zero external weight traffic.',
  );
  cacheStatusEl.id = 'assistant-cache-status';
  cacheStatusEl.setAttribute('role', 'status');
  cacheStatusEl.setAttribute('aria-live', 'polite');

  modelSection.append(
    modelHeading,
    modelField,
    modelDetails,
    deviceField,
    lifecycleActions,
    cacheActions,
    modelStatusEl,
    progressBar,
    progressTextEl,
    cacheStatusEl,
  );

  // --- Prompt & visualization controls ---
  const promptSection = el('section', 'assistant-section');
  promptSection.setAttribute('aria-labelledby', 'assistant-prompt-heading');
  const promptHeading = el('h3', '', 'Ad-hoc views & questions');
  promptHeading.id = 'assistant-prompt-heading';

  const promptField = el('div', 'assistant-field');
  const promptLabel = el('label', '', 'Describe a view change or ask about this view');
  promptLabel.setAttribute('for', 'assistant-prompt');
  const promptInput = el('textarea');
  promptInput.id = 'assistant-prompt';
  promptInput.setAttribute('rows', '3');
  promptInput.setAttribute('placeholder', 'Show the left optic radiation and hide V1');
  promptField.append(promptLabel, promptInput);

  const promptActions = el('div', 'assistant-actions');
  const runViewBtn = el('button', 'assistant-primary', 'Create view');
  runViewBtn.id = 'assistant-run-view';
  runViewBtn.type = 'button';
  runViewBtn.disabled = true;

  const runExplainBtn = el('button', '', 'Explain view');
  runExplainBtn.id = 'assistant-run-explain';
  runExplainBtn.type = 'button';
  runExplainBtn.disabled = true;

  const undoViewBtn = el('button', '', 'Undo AI view');
  undoViewBtn.id = 'assistant-undo-view';
  undoViewBtn.type = 'button';
  undoViewBtn.disabled = true;

  const stopBtn = el('button', 'assistant-danger', 'Stop');
  stopBtn.id = 'assistant-stop';
  stopBtn.type = 'button';
  stopBtn.disabled = true;

  promptActions.append(runViewBtn, runExplainBtn, undoViewBtn, stopBtn);

  const viewNoteEl = el('p', 'assistant-note', '');
  viewNoteEl.id = 'assistant-view-note';
  viewNoteEl.hidden = true;

  const commandStatusEl = el('p', 'assistant-status', '');
  commandStatusEl.id = 'assistant-command-status';
  commandStatusEl.setAttribute('role', 'status');
  commandStatusEl.setAttribute('aria-live', 'polite');

  promptSection.append(promptHeading, promptField, promptActions, viewNoteEl, commandStatusEl);

  // --- Grounded explanation section ---
  const explanationSection = el('section', 'assistant-section assistant-explanation');
  explanationSection.id = 'assistant-explanation-section';
  explanationSection.setAttribute('aria-labelledby', 'assistant-explanation-heading');
  const explanationHeading = el('h3', '', 'View explanation');
  explanationHeading.id = 'assistant-explanation-heading';

  const explanationBadgeEl = el('p', 'assistant-disclosure-badge', AI_DISCLOSURE_LABEL);
  explanationBadgeEl.id = 'assistant-explanation-badge';
  explanationBadgeEl.setAttribute('role', 'note');

  const explanationTextEl = el(
    'div',
    'assistant-explanation-text',
    'Load a model and click Explain view for a short orientation grounded in the active scene metadata.',
  );
  explanationTextEl.id = 'assistant-explanation-text';
  explanationTextEl.setAttribute('role', 'status');
  explanationTextEl.setAttribute('aria-live', 'polite');
  explanationTextEl.setAttribute('aria-describedby', 'assistant-explanation-badge');

  explanationSection.append(explanationHeading, explanationBadgeEl, explanationTextEl);

  body.replaceChildren(disclosureSection, modelSection, promptSection, explanationSection);

  // --- Helpers & state synchronization ---

  function renderSelectedModelDetails() {
    const spec = getModelSpec(modelSelect.value) ?? getModelSpec(DEFAULT_MODEL_ID);
    if (!spec) return;
    modelMetaEl.textContent = `Download: ~${spec.downloadMB} MB · Parameters: ${spec.paramsLabel} · Recommended RAM: ${spec.minRamGB}+ GB · License: ${spec.licenseLabel}`;
    modelLicenseNoteEl.textContent = spec.licenseNote;
    licenseLink.href = spec.licenseUrl;
    licenseLink.textContent = `${spec.license} LICENSE`;
    changesLink.href = spec.changesUrl;
    changesLink.textContent = 'Mirror CHANGES.txt';
  }

  function setProgressState(event) {
    if (!event) {
      progressBar.hidden = true;
      progressBar.value = 0;
      progressTextEl.hidden = true;
      progressTextEl.textContent = '';
      return;
    }
    const pct =
      typeof event.progress === 'number' && Number.isFinite(event.progress)
        ? Math.max(0, Math.min(100, Math.round(event.progress)))
        : 0;
    progressBar.value = pct;
    progressBar.hidden = event.phase === 'ready';
    const phaseLabel =
      event.phase === 'downloading'
        ? 'Downloading'
        : event.phase === 'verifying'
          ? 'Verifying'
          : event.phase === 'loading'
            ? 'Loading'
            : event.phase === 'ready'
              ? 'Ready'
              : 'Working';
    progressTextEl.textContent = event.message
      ? `${phaseLabel} (${pct}%) — ${event.message}`
      : `${phaseLabel} (${pct}%)`;
    progressTextEl.hidden = false;
  }

  function handleRuntimeProgress(event) {
    if (event?.phase === 'idle') {
      setProgressState(null);
      syncModelStatus();
      if (event.reason === 'idle-timeout') {
        modelStatusEl.textContent = 'Model unloaded after inactivity. Click Load to use it again.';
      }
      syncControls();
      return;
    }
    setProgressState(event);
    if (event?.phase === 'ready') {
      syncModelStatus();
    }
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

  function syncModelStatus() {
    modelStatusEl.textContent = formatModelStatus(getModelStatus());
  }

  function syncControls() {
    const status = getModelStatus();
    const modelReady = status.state === 'ready';
    const generating = Boolean(activeOperation && !activeOperation.settled);
    const cancelling = cancellingOperations.size > 0;
    const busy = isLoading || generating || cancelling || isClearingCache || isUndoing;
    const editable = Boolean(canEditView());
    const hasSnapshot = Boolean(getSnapshot());
    const viewConfirmed = isCurrentViewConfirmed();

    modelSelect.disabled = busy;
    deviceSelect.disabled = busy;
    loadMirrorBtn.disabled = busy;
    loadLocalBtn.disabled = busy;
    localFilesInput.disabled = busy;
    checkCacheBtn.disabled = busy || isCheckingCache;
    clearCacheBtn.disabled = busy || isCheckingCache;
    unloadBtn.disabled =
      isClearingCache || (!isLoading && !generating && !cancelling && status.state !== 'ready' && status.state !== 'error');

    runViewBtn.disabled = !modelReady || !editable || busy;
    runExplainBtn.disabled = !modelReady || !hasSnapshot || !viewConfirmed || busy;
    undoViewBtn.disabled = !agent.canUndo() || !editable || busy;
    stopBtn.disabled = !isLoading && !generating && !cancelling;

    if (!editable) {
      viewNoteEl.textContent =
        'Create view and Undo AI view are available in Atlas mode when the 3D viewer is active. In Lesson or readable mode, Explain view remains available.';
      viewNoteEl.hidden = false;
    } else if (!viewConfirmed) {
      viewNoteEl.textContent =
        `View state could not be confirmed after a viewer error, so Explain view is paused until you ${formatUncertainViewRecoveryHint({ includeUndoRetry: true })}.`;
      viewNoteEl.hidden = false;
    } else {
      viewNoteEl.textContent = '';
      viewNoteEl.hidden = true;
    }

    if (viewConfirmed && hasUncertainViewNotice && !hasGeneratedExplanation) {
      explanationTextEl.textContent =
        'View resynchronized. Click Explain view to describe the current view.';
      hasUncertainViewNotice = false;
    }

    if (viewConfirmed && hasRecoveryCommandStatus) {
      setCommandStatus('View resynchronized.');
    }

    // Permanent mistake disclosure invariant.
    explanationBadgeEl.textContent = AI_DISCLOSURE_LABEL;
  }

  function clearOperationTimer(op) {
    if (op?.stopTimer != null) {
      clearTimeout(op.stopTimer);
      op.stopTimer = null;
    }
  }

  async function forceRescueUnload(op) {
    if (!op || op.rescued || (op.settled && !cancellingOperations.has(op))) return;
    op.rescued = true;
    op.settled = true;
    clearOperationTimer(op);
    cancellingOperations.delete(op);
    if (activeOperation === op) {
      activeOperation = null;
    }
    setCommandStatus('Generation did not stop in time — unloading model to recover worker…');
    syncControls();
    try {
      await runtime?.unload?.();
    } catch {
      // Ignore teardown errors during rescue unload.
    }
    syncModelStatus();
    setProgressState(null);
    setCommandStatus('Model unloaded after unresponsive generation.');
    syncControls();
    say('Model unloaded after unresponsive generation.');
  }

  // --- Explicit user opt-in actions ---

  async function loadMirrorModel() {
    if (isLoading || isClearingCache || (activeOperation && !activeOperation.settled)) return;
    const modelId = modelSelect.value || DEFAULT_MODEL_ID;
    const executionMode = deviceSelect.value === 'shared-gpu' && gpuSupport.available ? 'shared-gpu' : 'cpu';

    isLoading = true;
    const myController = new AbortController();
    activeLoadController = myController;
    setCommandStatus('');
    modelStatusEl.textContent = `Preparing ${getModelSpec(modelId)?.name ?? modelId}…`;
    setProgressState({ phase: 'downloading', progress: 0, message: 'Starting model load…' });
    syncControls();

    try {
      const rt = await ensureRuntime();
      if (activeLoadController !== myController) return;
      if (myController.signal.aborted) {
        setProgressState(null);
        modelStatusEl.textContent = 'Model load cancelled.';
        return;
      }
      await rt.load({
        modelId,
        executionMode,
        contextLength: ASSISTANT_CONTEXT_LENGTH,
        signal: myController.signal,
      });
      if (activeLoadController !== myController) return;
      syncModelStatus();
      say(modelStatusEl.textContent);
    } catch (err) {
      if (activeLoadController !== myController) return;
      if (isAbortLikeError(err, myController.signal)) {
        setProgressState(null);
        modelStatusEl.textContent = 'Model load cancelled.';
      } else {
        setProgressState(null);
        modelStatusEl.textContent = `Load failed: ${err?.message || 'unable to load model'}`;
      }
    } finally {
      if (activeLoadController === myController) {
        isLoading = false;
        activeLoadController = null;
        syncControls();
      }
    }
  }

  async function loadLocalFiles(files) {
    if (isLoading || isClearingCache || (activeOperation && !activeOperation.settled)) return;
    if (!Array.isArray(files) || files.length === 0) return;

    const executionMode = deviceSelect.value === 'shared-gpu' && gpuSupport.available ? 'shared-gpu' : 'cpu';

    isLoading = true;
    const myController = new AbortController();
    activeLoadController = myController;
    setCommandStatus('');
    modelStatusEl.textContent = `Loading ${files.length} local GGUF file${files.length === 1 ? '' : 's'}…`;
    setProgressState({ phase: 'loading', progress: 10, message: 'Validating local GGUF header…' });
    syncControls();

    try {
      const rt = await ensureRuntime();
      if (activeLoadController !== myController) return;
      if (myController.signal.aborted) {
        setProgressState(null);
        modelStatusEl.textContent = 'Local model load cancelled.';
        return;
      }
      await rt.load({
        localModelBlobs: files,
        executionMode,
        contextLength: ASSISTANT_CONTEXT_LENGTH,
        signal: myController.signal,
      });
      if (activeLoadController !== myController) return;
      syncModelStatus();
      say(modelStatusEl.textContent);
    } catch (err) {
      if (activeLoadController !== myController) return;
      if (isAbortLikeError(err, myController.signal)) {
        setProgressState(null);
        modelStatusEl.textContent = 'Local model load cancelled.';
      } else {
        setProgressState(null);
        modelStatusEl.textContent = `Local GGUF load failed: ${err?.message || 'unable to load local file(s)'}`;
      }
    } finally {
      if (activeLoadController === myController) {
        isLoading = false;
        activeLoadController = null;
        syncControls();
      }
    }
  }

  async function unloadModel() {
    if (isClearingCache) return;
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
    setProgressState(null);
    syncModelStatus();
    setCommandStatus('Model unloaded.');
    syncControls();
    say('Local model unloaded.');
  }

  async function checkCache() {
    if (isClearingCache || isCheckingCache || isLoading || (activeOperation && !activeOperation.settled)) return;
    isCheckingCache = true;
    cacheStatusEl.textContent = 'Checking browser OPFS model cache…';
    syncControls();
    try {
      const rt = await ensureRuntime();
      const summary = await rt.getCacheSummary();
      cacheStatusEl.textContent = formatCacheSummary(summary);
    } catch (err) {
      cacheStatusEl.textContent = `Could not inspect cache: ${err?.message || 'OPFS check failed'}`;
    } finally {
      isCheckingCache = false;
      syncControls();
    }
  }

  async function clearCache() {
    if (isClearingCache || isLoading || (activeOperation && !activeOperation.settled)) return;
    isClearingCache = true;
    cacheStatusEl.textContent = 'Clearing cached models…';
    syncControls();
    try {
      const rt = await ensureRuntime();
      const summary = await rt.clearCache();
      setProgressState(null);
      syncModelStatus();
      cacheStatusEl.textContent = formatCacheSummary(summary);
      say('Cached models cleared.');
    } catch (err) {
      cacheStatusEl.textContent = `Failed to clear cache: ${err?.message || 'OPFS clear failed'}`;
    } finally {
      isClearingCache = false;
      syncControls();
    }
  }

  async function runCreateView() {
    if (isLoading || isClearingCache || (activeOperation && !activeOperation.settled)) return;
    if (!canEditView()) {
      syncControls();
      return;
    }
    if (!runtime || getModelStatus().state !== 'ready') {
      setCommandStatus('Load a model before creating a view.');
      return;
    }
    const request = String(promptInput.value ?? '').trim();
    if (!request) {
      setCommandStatus('Enter a view request first (for example: "Show the left optic radiation and hide V1").');
      promptInput.focus?.();
      return;
    }

    const startOpKey = typeof getContextKey === 'function' ? getContextKey() : null;
    const op = {
      kind: 'view',
      controller: new AbortController(),
      stopping: false,
      stopTimer: null,
      settled: false,
      rescued: false,
      superseded: false,
    };
    activeOperation = op;
    setCommandStatus('Planning allowlisted view commands…');
    syncControls();

    try {
      const result = await agent.plan(runtime, request, {
        signal: op.controller.signal,
      });
      if (op.rescued || op.superseded) return;
      if (result?.applied && Array.isArray(result.commands) && result.commands.length > 0) {
        viewRecoveryUncertain = false;
        const count = result.commands.length;
        const hostStatus = `Applied ${count} view command${count === 1 ? '' : 's'}.`;
        setCommandStatus(hostStatus);
        say(hostStatus);
        const sameContext = typeof getContextKey !== 'function' || getContextKey() === startOpKey;
        if (sameContext && typeof result.explanation === 'string' && result.explanation.trim()) {
          explanationBadgeEl.textContent = AI_DISCLOSURE_LABEL;
          explanationTextEl.textContent = result.explanation.trim();
          hasGeneratedExplanation = true;
          hasUncertainViewNotice = false;
        } else if (hasGeneratedExplanation || hasUncertainViewNotice) {
          explanationTextEl.textContent =
            'View updated. Click Explain view to describe the current view.';
          hasGeneratedExplanation = false;
          hasUncertainViewNotice = false;
        }
      } else if (result?.ok && (!Array.isArray(result.commands) || result.commands.length === 0)) {
        const hostStatus = 'View unchanged — no view commands were generated.';
        setCommandStatus(hostStatus);
        say(hostStatus);
      } else {
        if (isRecoveryFailureResult(result)) {
          viewRecoveryUncertain = true;
          const hint = formatUncertainViewRecoveryHint({ includeUndoRetry: true });
          const message =
            `View update failed and complete rollback could not be confirmed; the view may have changed. To resynchronize, ${hint}.`;
          setCommandStatus(message, { isRecoveryWarning: true });
          say(message);
          explanationTextEl.textContent =
            `View state could not be confirmed after a viewer error; Explain view is paused until you ${hint}.`;
          hasGeneratedExplanation = false;
          hasUncertainViewNotice = true;
        } else {
          const message = formatPlanDiagnostics(result);
          setCommandStatus(message);
        }
      }
    } catch (err) {
      if (op.rescued || op.superseded) return;
      if (isAbortLikeError(err, op.controller.signal)) {
        setCommandStatus('View generation stopped.');
      } else {
        setCommandStatus(`View request failed: ${err?.message || 'unable to plan view'}`);
      }
    } finally {
      op.settled = true;
      clearOperationTimer(op);
      cancellingOperations.delete(op);
      if (activeOperation === op) {
        activeOperation = null;
      }
      if (!activeOperation) {
        syncModelStatus();
        syncControls();
      }
    }
  }

  async function runExplainView() {
    if (isLoading || isClearingCache || (activeOperation && !activeOperation.settled)) return;
    if (!runtime || getModelStatus().state !== 'ready') {
      setCommandStatus('Load a model before explaining the view.');
      return;
    }
    if (!isCurrentViewConfirmed()) {
      const hint = formatUncertainViewRecoveryHint({ includeUndoRetry: true });
      setCommandStatus(
        `Explain view is paused because the 3D view could not be confirmed after an error. To resynchronize, ${hint}.`,
        { isRecoveryWarning: true },
      );
      syncControls();
      return;
    }
    const snapshot = getSnapshot();
    const catalog = getCatalog();
    const fidelityIds = typeof getFidelityIds === 'function' ? getFidelityIds() : [];
    if (!snapshot) {
      setCommandStatus('No active view snapshot is available to explain.');
      return;
    }

    const question = String(promptInput.value ?? '').trim() || DEFAULT_EXPLAIN_QUESTION;
    const op = {
      kind: 'explain',
      controller: new AbortController(),
      stopping: false,
      stopTimer: null,
      settled: false,
      rescued: false,
      superseded: false,
    };
    activeOperation = op;
    let streamedText = '';
    explanationBadgeEl.textContent = AI_DISCLOSURE_LABEL;
    explanationTextEl.textContent = 'Generating explanation…';
    setCommandStatus('Explaining current view…');
    syncControls();

    try {
      const result = await streamGroundedExplanation(runtime, {
        snapshot,
        catalog,
        fidelityIds,
        question,
        signal: op.controller.signal,
        onChunk: (chunk) => {
          if (op.rescued || op.superseded || op.controller.signal.aborted) return;
          const delta =
            typeof chunk === 'string'
              ? chunk
              : typeof chunk?.delta === 'string'
                ? chunk.delta
                : '';
          if (delta) {
            streamedText += delta;
            explanationTextEl.textContent = streamedText;
            hasGeneratedExplanation = true;
          }
        },
      });
      if (op.rescued || op.superseded) return;
      explanationBadgeEl.textContent =
        typeof result?.disclosure === 'string' && result.disclosure.trim()
          ? result.disclosure
          : AI_DISCLOSURE_LABEL;
      const finalText =
        typeof result?.text === 'string' && result.text.length > 0
          ? result.text
          : streamedText;
      explanationTextEl.textContent = finalText || 'No explanation text was produced.';
      hasGeneratedExplanation = Boolean(finalText);
      setCommandStatus('Explanation complete.');
      say('View explanation updated (AI-generated, unreviewed).');
    } catch (err) {
      if (op.rescued || op.superseded) return;
      if (isAbortLikeError(err, op.controller.signal)) {
        if (!streamedText) {
          explanationTextEl.textContent = 'Explanation stopped.';
        }
        setCommandStatus('Explanation stopped.');
      } else {
        explanationTextEl.textContent = `Explanation failed: ${err?.message || 'unable to explain view'}`;
        setCommandStatus('Explanation failed.');
      }
    } finally {
      op.settled = true;
      clearOperationTimer(op);
      cancellingOperations.delete(op);
      if (activeOperation === op) {
        activeOperation = null;
      }
      if (!activeOperation) {
        syncModelStatus();
        syncControls();
      }
    }
  }

  async function handleUndoView() {
    if (isUndoing || isLoading || isClearingCache || (activeOperation && !activeOperation.settled)) return;
    if (!canEditView() || !agent.canUndo()) {
      syncControls();
      return;
    }
    isUndoing = true;
    syncControls();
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
          explanationTextEl.textContent =
            'View restored by Undo. Click Explain view to describe the current view.';
          hasGeneratedExplanation = false;
          hasUncertainViewNotice = false;
        }
        say('Undid last AI view.');
      } else if (undone?.recoveryFailed) {
        viewRecoveryUncertain = true;
        const hint = formatUncertainViewRecoveryHint({ includeUndoRetry: true });
        const message =
          `Undo failed and the viewer could not confirm full rollback. To resynchronize, ${hint}.`;
        setCommandStatus(message, { isRecoveryWarning: true });
        explanationTextEl.textContent =
          `View state could not be confirmed after an Undo error; Explain view is paused until you ${hint}.`;
        hasGeneratedExplanation = false;
        hasUncertainViewNotice = true;
        say(message);
      } else {
        setCommandStatus('Could not restore the previous view.');
      }
    } catch (err) {
      setCommandStatus(`Undo failed: ${err?.message || 'could not restore previous view'}`);
    } finally {
      isUndoing = false;
      syncControls();
    }
  }

  function handleStop() {
    if (isLoading) {
      activeLoadController?.abort();
      runtime?.abort?.();
      modelStatusEl.textContent = 'Cancelling model load…';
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
          return;
        }
        for (const c of [...cancellingOperations]) {
          clearOperationTimer(c);
          void forceRescueUnload(c);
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
      op.stopTimer = setTimeout(() => {
        void forceRescueUnload(op);
      }, stopWedgeTimeoutMs);
      if (typeof op.stopTimer?.unref === 'function') {
        op.stopTimer.unref();
      }
      return;
    }

    clearOperationTimer(op);
    void forceRescueUnload(op);
  }

  // --- Dialog lifecycle ---

  function isOpen() {
    return Boolean(dialog.open || dialog.hasAttribute?.('open'));
  }

  function isVisibleTrigger(candidate) {
    if (!candidate || candidate.isConnected === false || candidate.hidden || candidate.disabled) {
      return false;
    }
    if (typeof candidate.getClientRects === 'function') {
      return candidate.getClientRects().length > 0;
    }
    return true;
  }

  function restoreTriggerFocus() {
    const ordered = [lastInvoker, ...triggerCandidates].filter(Boolean);
    const target = ordered.find((candidate) => isVisibleTrigger(candidate)) ?? lastInvoker ?? trigger;
    target?.focus?.({ preventScroll: true });
  }

  function open(invoker = null) {
    if (invoker) {
      lastInvoker = invoker;
    } else if (!lastInvoker) {
      lastInvoker = trigger;
    }
    onBeforeOpen?.();
    renderSelectedModelDetails();
    syncModelStatus();
    syncControls();
    if (!isOpen()) {
      if (typeof dialog.showModal === 'function') {
        dialog.showModal();
      } else {
        dialog.open = true;
        dialog.setAttribute('open', '');
      }
    }
    modelSelect.focus?.({ preventScroll: true });
  }

  function close() {
    if (!isOpen()) return;
    if (typeof dialog.close === 'function') {
      dialog.close();
    } else {
      dialog.open = false;
      dialog.removeAttribute('open');
      restoreTriggerFocus();
    }
  }

  function syncAvailability() {
    syncControls();
  }

  function clearUndo() {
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
      op.stopTimer = setTimeout(() => {
        void forceRescueUnload(op);
      }, stopWedgeTimeoutMs);
      if (typeof op.stopTimer?.unref === 'function') {
        op.stopTimer.unref();
      }
      if (op.kind === 'view') {
        setCommandStatus('View changed before AI plan finished; pending view request was cancelled.');
        if (hasGeneratedExplanation || hasUncertainViewNotice || !viewConfirmed) {
          explanationTextEl.textContent = viewConfirmed
            ? 'View changed since the last explanation. Click Explain view to describe the current view.'
            : unconfirmedNotice();
          hasGeneratedExplanation = false;
          hasUncertainViewNotice = !viewConfirmed;
        }
      } else if (op.kind === 'explain') {
        explanationTextEl.textContent = viewConfirmed
          ? 'View changed while explaining; click Explain view to describe the current view.'
          : unconfirmedNotice();
        setCommandStatus('Explanation cancelled because the view changed.');
        hasGeneratedExplanation = false;
        hasUncertainViewNotice = !viewConfirmed;
      }
    } else {
      if (hasGeneratedExplanation || hasUncertainViewNotice || !viewConfirmed) {
        explanationTextEl.textContent = viewConfirmed
          ? 'View changed since the last explanation. Click Explain view to describe the current view.'
          : unconfirmedNotice();
        hasGeneratedExplanation = false;
        hasUncertainViewNotice = !viewConfirmed;
      }
      if (viewConfirmed && hasRecoveryCommandStatus) {
        setCommandStatus('View resynchronized.');
      }
    }
    syncControls();
  }

  function unloadForContextLoss() {
    // Zero-cost, zero-import no-op if the user never opted in.
    if (!runtime && !runtimePromise) return Promise.resolve();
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
      setProgressState(null);
      syncModelStatus();
      setCommandStatus('Model unloaded because the 3D graphics context was lost.');
      syncControls();
    });
  }

  // --- Wire event listeners ---

  modelSelect.addEventListener('change', () => {
    renderSelectedModelDetails();
  });

  loadMirrorBtn.addEventListener('click', () => {
    void loadMirrorModel();
  });

  loadLocalBtn.addEventListener('click', () => {
    const preselected = localFilesInput.files ? Array.from(localFilesInput.files) : [];
    if (preselected.length > 0) {
      localFilesInput.value = '';
      void loadLocalFiles(preselected);
      return;
    }
    localFilesInput.click?.();
  });

  localFilesInput.addEventListener('change', () => {
    const selected = localFilesInput.files ? Array.from(localFilesInput.files) : [];
    localFilesInput.value = '';
    if (selected.length > 0) {
      void loadLocalFiles(selected);
    }
  });

  unloadBtn.addEventListener('click', () => {
    void unloadModel();
  });

  checkCacheBtn.addEventListener('click', () => {
    void checkCache();
  });

  clearCacheBtn.addEventListener('click', () => {
    void clearCache();
  });

  runViewBtn.addEventListener('click', () => {
    void runCreateView();
  });

  runExplainBtn.addEventListener('click', () => {
    void runExplainView();
  });

  undoViewBtn.addEventListener('click', () => {
    void handleUndoView();
  });
  stopBtn.addEventListener('click', handleStop);

  closeButton?.addEventListener('click', close);

  dialog.addEventListener('close', () => {
    restoreTriggerFocus();
  });

  dialog.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && isOpen()) {
      event.preventDefault?.();
      close();
    }
  });

  // Initial render (pure, zero runtime import)
  renderSelectedModelDetails();
  syncModelStatus();
  syncControls();

  return Object.freeze({
    open,
    close,
    syncAvailability,
    unloadForContextLoss,
    clearUndo,
    isOpen,
    getModelStatus,
  });
}
