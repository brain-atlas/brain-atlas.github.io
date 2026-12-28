/**
 * Non-modal opt-in local browser-LLM Assistant drawer UI.
 *
 * Thin DOM/dialog/focus/status binder over `createAssistantSession`.
 *
 * Security & lazy-loading invariants:
 * - Zero static imports of `src/llm/runtime.js` or `@wllama/wllama`.
 *   `../llm/runtime.js` is dynamically imported ONLY after explicit user action
 *   (submitting a prompt, clicking Explain view / a starter chip, or clicking a
 *   control inside Model & storage settings).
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
import {
  DEFAULT_STOP_WEDGE_TIMEOUT_MS,
  createAssistantSession,
} from '../llm/assistant-session.js';
import { AI_DISCLOSURE_LABEL } from '../llm/explainer.js';

function defaultLoadRuntimeModule() {
  return import('../llm/runtime.js');
}

/**
 * Create and mount the non-modal opt-in AI Assistant drawer controller.
 *
 * @param {object} options
 * @returns {Readonly<{
 *   open: (invoker?: Element | null) => void,
 *   close: (opts?: { restoreFocus?: boolean }) => void,
 *   syncAvailability: () => void,
 *   unloadForContextLoss: () => Promise<void>,
 *   clearUndo: () => void,
 *   isOpen: () => boolean,
 *   getModelStatus: () => Readonly<object>,
 *   getRecommendedProfile: () => Readonly<object>,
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

  const expandButton = doc?.getElementById('assistant-sheet-expand');
  const settingsToggleBtn = doc?.getElementById('assistant-settings-toggle');
  const modePillEl = doc?.getElementById('assistant-mode-pill');
  const win = doc?.defaultView ?? globalThis;
  const isCoarsePointer = () => Boolean(win?.matchMedia?.('(pointer: coarse)')?.matches);
  let sheetExpanded = false;
  function syncSheetSize() {
    dialog.setAttribute?.('data-sheet-size', sheetExpanded ? 'expanded' : 'peek');
    if (expandButton) {
      expandButton.textContent = sheetExpanded ? 'Compact' : 'Expand';
      expandButton.setAttribute?.('aria-expanded', String(sheetExpanded));
      expandButton.setAttribute?.(
        'aria-label',
        sheetExpanded ? 'Compact AI Assistant panel' : 'Expand AI Assistant panel',
      );
    }
  }
  syncSheetSize();

  const triggerCandidates = Array.isArray(triggers)
    ? triggers.filter(Boolean)
    : [trigger].filter(Boolean);
  let lastInvoker = null;
  let suppressCloseRestore = false;
  let lastSuggestionsKey = null;
  let lastTurnsKey = null;
  let lastRenderedExplanationText = null;
  let lastRenderedModelId = null;
  let lastRenderedDeviceMode = null;
  let lastAutoSuggestedTitle = '';

  function el(tag, className, text) {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  let renderReady = false;
  const session = createAssistantSession({
    loadRuntimeModule,
    navigator: nav,
    WebAssembly: wasm,
    crossOriginIsolated: Boolean(globalThis.crossOriginIsolated),
    getSnapshot,
    getCatalog,
    ...(typeof getGrounding === 'function' ? { getGrounding } : {}),
    ...(typeof getContextKey === 'function' ? { getContextKey } : {}),
    ...(typeof isGlobalAtlas === 'function' ? { isGlobalAtlas } : {}),
    ...(typeof isViewSynchronized === 'function' ? { isViewSynchronized } : {}),
    getFidelityIds,
    getLessonContext,
    openDraftLesson,
    restoreLessonCheckpoint,
    ...(typeof canResetView === 'function' ? { canResetView } : {}),
    ...(typeof resetView === 'function' ? { resetView } : {}),
    canEditView,
    applyCommands,
    restoreSnapshot,
    stopWedgeTimeoutMs,
    ...(maxUndo !== undefined ? { maxUndo } : {}),
    ...(maxRepairTurns !== undefined ? { maxRepairTurns } : {}),
    onAnnounce: (text) => {
      if (typeof announce === 'function' && text) {
        announce(text);
      }
    },
    onStateChange: (state) => {
      if (renderReady) {
        renderState(state);
      }
    },
  });

  const initialState = session.getState();
  let recommended = session.getRecommendedProfile();

  // --- Build prompt-first DOM inside #assistant-drawer-body (text-only, zero innerHTML) ---

  // 1. Compact top status bar with inline license links visible before opt-in download
  const statusSection = el('section', 'assistant-status-bar');
  statusSection.setAttribute('aria-label', 'Model status');

  const modelStatusEl = el('p', 'assistant-status');
  modelStatusEl.id = 'assistant-model-status';
  modelStatusEl.setAttribute('role', 'status');
  modelStatusEl.setAttribute('aria-live', 'polite');

  const capabilityNoteEl = el('p', 'assistant-note assistant-capability-note', '');
  capabilityNoteEl.id = 'assistant-capability-note';
  capabilityNoteEl.hidden = true;

  const modeToggleBtn = el('button', 'assistant-mode-toggle', 'Use instant mode (no download)');
  modeToggleBtn.id = 'assistant-instant-mode-toggle';
  modeToggleBtn.type = 'button';
  modeToggleBtn.hidden = true;

  const inlineLinksRow = el('div', 'assistant-inline-links');
  inlineLinksRow.id = 'assistant-inline-links';
  const statusLicenseLink = el('a', '', 'LICENSE');
  statusLicenseLink.id = 'assistant-status-license-link';
  statusLicenseLink.target = '_blank';
  statusLicenseLink.rel = 'noopener noreferrer';
  const statusChangesLink = el('a', '', 'CHANGES.txt');
  statusChangesLink.id = 'assistant-status-changes-link';
  statusChangesLink.target = '_blank';
  statusChangesLink.rel = 'noopener noreferrer';
  inlineLinksRow.append(statusLicenseLink, statusChangesLink);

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

  statusSection.append(
    modelStatusEl,
    capabilityNoteEl,
    modeToggleBtn,
    inlineLinksRow,
    progressBar,
    progressTextEl,
  );

  // 2. Prompt & primary actions right at the top
  const promptSection = el('section', 'assistant-section');
  promptSection.setAttribute('aria-labelledby', 'assistant-prompt-heading');
  const promptHeading = el('h3', 'sr-only', 'Ask the local assistant');
  promptHeading.id = 'assistant-prompt-heading';

  const promptField = el('div', 'assistant-field');
  const promptLabel = el('label', '', 'Show a structure or ask about this view');
  promptLabel.setAttribute('for', 'assistant-prompt');
  const promptInput = el('textarea');
  promptInput.id = 'assistant-prompt';
  promptInput.setAttribute('rows', '2');
  promptInput.setAttribute('placeholder', 'Show memory regions, hide V1, or ask a question…');
  promptField.append(promptLabel, promptInput);

  // Explicit 3-way Lesson AI target selector (hidden outside Lesson mode).
  const lessonModeRow = el('div', 'assistant-lesson-mode');
  lessonModeRow.id = 'assistant-lesson-mode';
  lessonModeRow.setAttribute('role', 'group');
  lessonModeRow.setAttribute('aria-label', 'Lesson AI action mode');
  lessonModeRow.hidden = true;

  const modeAskBtn = el('button', 'assistant-mode-tab', 'Ask');
  modeAskBtn.id = 'assistant-mode-ask';
  modeAskBtn.type = 'button';
  modeAskBtn.setAttribute('aria-pressed', 'true');

  const modeRefineBtn = el('button', 'assistant-mode-tab', 'Refine slide');
  modeRefineBtn.id = 'assistant-mode-refine';
  modeRefineBtn.type = 'button';
  modeRefineBtn.setAttribute('aria-pressed', 'false');

  const modeInsertBtn = el('button', 'assistant-mode-tab', 'Insert slide');
  modeInsertBtn.id = 'assistant-mode-insert';
  modeInsertBtn.type = 'button';
  modeInsertBtn.setAttribute('aria-pressed', 'false');

  lessonModeRow.append(modeAskBtn, modeRefineBtn, modeInsertBtn);

  const promptActions = el('div', 'assistant-actions');
  const runViewBtn = el('button', 'assistant-primary', 'Ask');
  runViewBtn.id = 'assistant-run-view';
  runViewBtn.type = 'button';

  const runExplainBtn = el('button', '', 'Explain view');
  runExplainBtn.id = 'assistant-run-explain';
  runExplainBtn.type = 'button';

  const undoViewBtn = el('button', '', 'Undo AI view');
  undoViewBtn.id = 'assistant-undo-view';
  undoViewBtn.type = 'button';
  undoViewBtn.hidden = true;
  undoViewBtn.disabled = true;

  const resetViewBtn = el('button', '', 'Reset view');
  resetViewBtn.id = 'assistant-reset-view';
  resetViewBtn.type = 'button';
  resetViewBtn.hidden = true;
  resetViewBtn.disabled = true;

  const newSessionBtn = el('button', '', 'New session');
  newSessionBtn.id = 'assistant-new-session';
  newSessionBtn.type = 'button';
  newSessionBtn.hidden = true;
  newSessionBtn.disabled = true;

  const stopBtn = el('button', 'assistant-danger', 'Stop');
  stopBtn.id = 'assistant-stop';
  stopBtn.type = 'button';
  stopBtn.hidden = true;
  stopBtn.disabled = true;

  promptActions.append(runViewBtn, runExplainBtn, undoViewBtn, resetViewBtn, newSessionBtn, stopBtn);

  const saveTitleWrap = el('div', 'assistant-save-title-wrap');
  saveTitleWrap.id = 'assistant-save-lesson-title-wrap';
  saveTitleWrap.hidden = true;
  const saveTitleInput = el('input', 'assistant-lesson-title-input');
  saveTitleInput.id = 'assistant-lesson-title-input';
  saveTitleInput.type = 'text';
  saveTitleInput.maxLength = 120;
  saveTitleInput.setAttribute('aria-label', 'Lesson title (optional, auto-generated if blank)');
  saveTitleInput.setAttribute('placeholder', 'Auto-generated title…');
  saveTitleWrap.append(saveTitleInput);

  const lessonActionsRow = el('div', 'assistant-actions assistant-lesson-actions');
  lessonActionsRow.id = 'assistant-lesson-actions';

  const openLessonBtn = el('button', '', 'Save as lesson');
  openLessonBtn.id = 'assistant-open-lesson';
  openLessonBtn.type = 'button';
  openLessonBtn.hidden = true;
  openLessonBtn.disabled = true;

  const undoLessonBtn = el('button', '', 'Undo lesson edit');
  undoLessonBtn.id = 'assistant-undo-lesson';
  undoLessonBtn.type = 'button';
  undoLessonBtn.hidden = true;
  undoLessonBtn.disabled = true;

  const downloadLessonBtn = el('button', '', 'Download draft .md');
  downloadLessonBtn.id = 'assistant-download-lesson';
  downloadLessonBtn.type = 'button';
  downloadLessonBtn.hidden = true;
  downloadLessonBtn.disabled = true;

  lessonActionsRow.append(openLessonBtn, undoLessonBtn, downloadLessonBtn);
  lessonActionsRow.hidden = true;

  const suggestionsRow = el('div', 'assistant-suggestions');
  suggestionsRow.id = 'assistant-suggestions';
  suggestionsRow.setAttribute('role', 'group');
  suggestionsRow.setAttribute('aria-label', 'Suggested prompts');

  const viewNoteEl = el('p', 'assistant-note', '');
  viewNoteEl.id = 'assistant-view-note';
  viewNoteEl.hidden = true;

  const commandStatusEl = el('p', 'assistant-status', '');
  commandStatusEl.id = 'assistant-command-status';
  commandStatusEl.setAttribute('role', 'status');
  commandStatusEl.setAttribute('aria-live', 'polite');

  promptSection.append(
    promptHeading,
    lessonModeRow,
    promptField,
    promptActions,
    saveTitleWrap,
    lessonActionsRow,
    suggestionsRow,
    viewNoteEl,
    commandStatusEl,
  );

  // 3. Grounded response section
  const explanationSection = el('section', 'assistant-section assistant-explanation');
  explanationSection.id = 'assistant-explanation-section';
  explanationSection.setAttribute('aria-labelledby', 'assistant-explanation-heading');
  const explanationHeading = el('h3', '', 'Response');
  explanationHeading.id = 'assistant-explanation-heading';

  const explanationBadgeEl = el('p', 'assistant-disclosure-badge', AI_DISCLOSURE_LABEL);
  explanationBadgeEl.id = 'assistant-explanation-badge';
  explanationBadgeEl.setAttribute('role', 'note');

  const threadListEl = el('ol', 'assistant-thread');
  threadListEl.id = 'assistant-thread';
  threadListEl.setAttribute('role', 'log');
  threadListEl.setAttribute('aria-label', 'Assistant conversation');
  threadListEl.hidden = true;

  const explanationTextEl = el(
    'div',
    'assistant-explanation-text',
    initialState.explanationText,
  );
  explanationTextEl.id = 'assistant-explanation-text';
  explanationTextEl.setAttribute('role', 'status');
  explanationTextEl.setAttribute('aria-live', 'polite');
  explanationTextEl.setAttribute('aria-describedby', 'assistant-explanation-badge');

  explanationSection.append(explanationHeading, explanationBadgeEl, threadListEl, explanationTextEl);

  // 4. Collapsed advanced model & storage settings
  const settingsDetails = el('details', 'assistant-settings');
  settingsDetails.id = 'assistant-settings';
  const settingsSummary = el('summary', 'assistant-settings-summary', 'Model & storage settings');
  const settingsBody = el('div', 'assistant-settings-body');

  const disclosureSection = el('section', 'assistant-disclosure-section');
  disclosureSection.setAttribute('aria-labelledby', 'assistant-privacy-heading');
  const privacyHeading = el('h3', '', 'Local, opt-in only');
  privacyHeading.id = 'assistant-privacy-heading';
  const privacyCopy = el(
    'p',
    'assistant-note',
    `No external model weights download until you submit a prompt, click Explain view, or click Download & enable model. Checking or clearing the cache or loading local .gguf files loads the same-origin local runtime JS/WASM without fetching external weights. Downloading a mirror model requests that model path from read-only ${MODELS_ORIGIN}/models/* and caches shards in OPFS until cleared. Prompts, explanations, model preferences, and Undo history stay in memory in this tab and are never persisted or sent to any server (accepted view edits in the global Atlas follow the viewer's existing local Atlas autosave like manual edits; temporary lesson views are never saved).`,
  );
  const standaloneNote = el(
    'p',
    'assistant-note',
    'Standalone desktop binary: the default -addr 127.0.0.1:0 usually picks an unused ephemeral port on each launch, typically giving each run a separate origin and OPFS model cache. Use a fixed address such as -addr 127.0.0.1:<port> for persistent OPFS caching (127.0.0.1 and localhost are distinct origins, and any other local server later bound to that port shares the OPFS cache), or use Load local .gguf file(s) below for zero external weight traffic.',
  );
  disclosureSection.append(privacyHeading, privacyCopy, standaloneNote);

  const modelField = el('div', 'assistant-field');
  const modelLabel = el('label', '', 'Model');
  modelLabel.setAttribute('for', 'assistant-model-select');
  const modelSelect = el('select');
  modelSelect.id = 'assistant-model-select';
  for (const spec of MODEL_CATALOG) {
    const opt = el('option', '', `${spec.name} · ~${spec.downloadMB} MB · ${spec.license}`);
    opt.value = spec.id;
    if (spec.id === initialState.selectedModelId) {
      opt.selected = true;
    }
    modelSelect.append(opt);
  }
  modelSelect.value = initialState.selectedModelId;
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
  const initialGpu = initialState.gpuSupport;
  const gpuOption = el(
    'option',
    '',
    initialGpu.available
      ? 'Shared GPU (experimental)'
      : `Shared GPU (experimental — unavailable: missing ${initialGpu.missing.join(', ')})`,
  );
  gpuOption.value = 'shared-gpu';
  if (!initialGpu.available) {
    gpuOption.disabled = true;
  }
  cpuOption.selected = initialState.selectedDeviceMode === 'cpu';
  gpuOption.selected = initialState.selectedDeviceMode === 'shared-gpu';
  deviceSelect.append(cpuOption, gpuOption);
  deviceSelect.value = initialState.selectedDeviceMode;

  const deviceNoteEl = el('p', 'assistant-note', '');
  deviceNoteEl.id = 'assistant-device-note';
  deviceField.append(deviceLabel, deviceSelect, deviceNoteEl);

  const lifecycleActions = el('div', 'assistant-actions');
  const loadMirrorBtn = el('button', '', 'Download & enable model');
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

  const cacheStatusEl = el('p', 'assistant-note', initialState.cacheStatusText);
  cacheStatusEl.id = 'assistant-cache-status';
  cacheStatusEl.setAttribute('role', 'status');
  cacheStatusEl.setAttribute('aria-live', 'polite');

  settingsBody.append(
    disclosureSection,
    modelField,
    modelDetails,
    deviceField,
    lifecycleActions,
    cacheActions,
    cacheStatusEl,
  );
  settingsDetails.append(settingsSummary, settingsBody);

  body.replaceChildren(statusSection, promptSection, explanationSection, settingsDetails);

  // --- DOM projection from pure session state ---

  function renderSelectedModelDetails(modelId) {
    const spec = getModelSpec(modelId) ?? getModelSpec(DEFAULT_MODEL_ID);
    if (!spec) return;
    modelMetaEl.textContent = `Download: ~${spec.downloadMB} MB · Parameters: ${spec.paramsLabel} · Recommended RAM: ${spec.minRamGB}+ GB · License: ${spec.licenseLabel}`;
    modelLicenseNoteEl.textContent = spec.licenseNote;
    licenseLink.href = spec.licenseUrl;
    licenseLink.textContent = `${spec.license} LICENSE`;
    changesLink.href = spec.changesUrl;
    changesLink.textContent = 'Mirror CHANGES.txt';
    statusLicenseLink.href = spec.licenseUrl;
    statusLicenseLink.textContent = `${spec.license} LICENSE`;
    statusChangesLink.href = spec.changesUrl;
    statusChangesLink.textContent = 'CHANGES.txt';
  }

  function renderProgress(event) {
    if (!event) {
      progressBar.hidden = true;
      progressBar.value = 0;
      progressTextEl.hidden = true;
      progressTextEl.textContent = '';
      return;
    }
    const pct = event.progress;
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
    progressTextEl.hidden = event.phase === 'ready';
  }

  function renderThread(turns, isGenerating, explanationText = '') {
    const list = Array.isArray(turns) ? turns : [];
    const key = JSON.stringify(
      list.map((t) => [t.id, t.viewStatus, t.userText, t.assistantText]),
    );
    if (key !== lastTurnsKey) {
      lastTurnsKey = key;
      const items = list.map((turn) => {
        const li = el('li', 'assistant-turn');
        const userRow = el('p', 'assistant-turn-user', turn.userText);
        const metaRow = el('div', 'assistant-turn-meta');
        const statusLabel =
          turn.viewStatus === 'applied'
            ? 'View updated'
            : turn.viewStatus === 'clarify'
              ? 'Clarification needed'
              : turn.viewStatus === 'already_satisfied'
                ? 'View matched'
                : 'Read-only answer';
        const statusKind =
          turn.viewStatus === 'applied'
            ? 'view-updated'
            : turn.viewStatus === 'clarify'
              ? 'clarify'
              : 'read-only';
        const badge = el('span', 'assistant-turn-badge', statusLabel);
        badge.setAttribute('data-kind', statusKind);
        metaRow.append(badge);
        const bodyEl = el('p', 'assistant-turn-body', turn.assistantText);
        li.append(userRow, metaRow, bodyEl);
        return li;
      });
      threadListEl.replaceChildren(...items);
    }
    const showThread = list.length > 0;
    threadListEl.hidden = !showThread;
    // Keep #assistant-explanation-text visible while idle before turns, while streaming,
    // OR when it carries newer standalone text (error, rejection, abort, Undo/reset notice).
    const trimmedExplain = String(explanationText ?? '').trim();
    const matchesLastTurn =
      showThread && trimmedExplain.length > 0 && trimmedExplain === String(list.at(-1)?.assistantText ?? '').trim();
    explanationTextEl.hidden = showThread && !isGenerating && (!trimmedExplain || matchesLastTurn);
  }

  function syncSuggestionChips(suggestions, busy, hideChips) {
    const list = Array.isArray(suggestions) ? suggestions : [];
    const key = JSON.stringify(list);
    if (lastSuggestionsKey !== key) {
      lastSuggestionsKey = key;
      const chips = list.map((text) => {
        const chip = el('button', 'assistant-chip', text);
        chip.type = 'button';
        chip.addEventListener('click', () => {
          promptInput.value = text;
          void submitFromDom(text === 'Explain this view' ? 'explain' : 'ask', text, {
            fromChip: true,
          });
        });
        return chip;
      });
      suggestionsRow.replaceChildren(...chips);
    }
    suggestionsRow.hidden = Boolean(hideChips) || list.length === 0;
    for (const child of suggestionsRow.children ?? []) {
      child.disabled = Boolean(busy);
    }
  }

  function renderDeviceSupport(state) {
    const gpu = state.gpuSupport;
    const compat = state.capabilityReport?.runtime?.wasmVariant === 'compat';
    gpuOption.disabled = !gpu.available;
    gpuOption.textContent = gpu.available
      ? compat
        ? 'Shared GPU (experimental, compat WASM)'
        : 'Shared GPU (experimental)'
      : `Shared GPU (experimental — unavailable: ${gpu.reason || `missing ${gpu.missing.join(', ')}`})`;

    if (gpu.available) {
      deviceNoteEl.textContent = compat
        ? 'Compatibility WASM active (Safari / no relaxed SIMD). Shared GPU is experimental and falls back to CPU automatically if unavailable. Wllama does not confirm whether GPU offload succeeded or fell back to CPU.'
        : 'Shared GPU is auto-selected when supported and falls back to CPU automatically if unavailable. Wllama does not confirm whether GPU offload succeeded or fell back to CPU.';
    } else {
      const reason =
        gpu.reason || `missing ${gpu.missing.join(', ')}`;
      deviceNoteEl.textContent = compat
        ? `Compatibility WASM active (Safari / no relaxed SIMD). Shared GPU is unavailable (${reason}). Using CPU mode.`
        : `Shared GPU is unavailable in this browser (${reason}). Using CPU mode.`;
    }
  }

  function renderState(state) {
    recommended = state.recommended;
    if (state.selectedModelId !== lastRenderedModelId) {
      lastRenderedModelId = state.selectedModelId;
      modelSelect.value = state.selectedModelId;
      renderSelectedModelDetails(state.selectedModelId);
    }
    if (state.selectedDeviceMode !== lastRenderedDeviceMode) {
      lastRenderedDeviceMode = state.selectedDeviceMode;
      deviceSelect.value = state.selectedDeviceMode;
    }

    renderDeviceSupport(state);

    modelStatusEl.textContent = state.modelStatusText;
    statusSection.setAttribute?.(
      'data-ready',
      String(state.modelStatus.state === 'ready' || state.assistantMode === 'deterministic'),
    );
    capabilityNoteEl.textContent = state.capabilitySummaryText;
    capabilityNoteEl.hidden = !state.showCapabilityNotice;

    const inDeterministic = state.assistantMode === 'deterministic';
    modeToggleBtn.hidden = !state.showModeToggle;
    modeToggleBtn.textContent = inDeterministic
      ? 'Try local AI model'
      : 'Use instant mode (no download)';
    modeToggleBtn.disabled = state.busy || (inDeterministic && !state.canUseLocalLlm);

    inlineLinksRow.hidden = state.hideInlineLicenseLinks;
    renderProgress(state.progress);

    commandStatusEl.textContent = state.commandStatusText;
    cacheStatusEl.textContent = state.cacheStatusText;

    // Permanent mistake disclosure invariant.
    explanationBadgeEl.textContent = AI_DISCLOSURE_LABEL;
    if (state.explanationText !== lastRenderedExplanationText) {
      lastRenderedExplanationText = state.explanationText;
      explanationTextEl.textContent = state.explanationText;
    }
    renderThread(state.turns, state.isGenerating, state.explanationText);

    viewNoteEl.textContent = state.viewNoteText;
    viewNoteEl.hidden = !state.showViewNote;

    modelSelect.disabled = state.busy;
    deviceSelect.disabled = state.busy;
    loadMirrorBtn.disabled = state.busy || !state.canUseLocalLlm;
    loadLocalBtn.disabled = state.busy;
    localFilesInput.disabled = state.busy;
    checkCacheBtn.disabled = state.busy || state.isCheckingCache;
    clearCacheBtn.disabled = state.busy || state.isCheckingCache;
    unloadBtn.disabled = !state.canUnload;

    runViewBtn.disabled = !state.canSubmit;
    runExplainBtn.disabled = !state.canExplain;
    undoViewBtn.hidden = !state.canUndo;
    undoViewBtn.disabled = !state.canUndo || !state.editable || state.busy;
    resetViewBtn.hidden = !state.canReset;
    resetViewBtn.disabled = !state.canReset || state.busy;
    newSessionBtn.hidden = !state.turns?.length;
    newSessionBtn.disabled = !state.canStartNewSession;
    openLessonBtn.hidden = !state.canOpenAsLesson;
    openLessonBtn.disabled = !state.canOpenAsLesson || state.busy;
    saveTitleWrap.hidden = !state.canOpenAsLesson;
    saveTitleInput.disabled = !state.canOpenAsLesson || state.busy;
    if (state.canOpenAsLesson) {
      const suggested = session.suggestLessonTitle();
      saveTitleInput.setAttribute('placeholder', suggested);
      if (doc?.activeElement !== saveTitleInput && (!saveTitleInput.value || saveTitleInput.value === lastAutoSuggestedTitle)) {
        saveTitleInput.value = suggested;
        lastAutoSuggestedTitle = suggested;
      }
    }
    undoLessonBtn.hidden = !state.canUndoLesson;
    undoLessonBtn.disabled = !state.canUndoLesson || state.busy;
    downloadLessonBtn.hidden = !state.canDownloadDraft;
    downloadLessonBtn.disabled = !state.canDownloadDraft || state.busy;
    lessonActionsRow.hidden = openLessonBtn.hidden && undoLessonBtn.hidden && downloadLessonBtn.hidden;
    lessonModeRow.hidden = !state.canReviseLesson;
    const actionMode = state.lessonActionMode || 'ask';
    modeAskBtn.setAttribute('aria-pressed', String(actionMode === 'ask'));
    modeRefineBtn.setAttribute('aria-pressed', String(actionMode === 'refine'));
    modeInsertBtn.setAttribute('aria-pressed', String(actionMode === 'insert'));
    modeAskBtn.disabled = state.busy;
    modeRefineBtn.disabled = state.busy;
    modeInsertBtn.disabled = state.busy;
    if (modePillEl) {
      modePillEl.textContent = state.canReviseLesson
        ? (state.activeLessonSceneNumber ? `Lesson · Slide ${state.activeLessonSceneNumber}` : 'Lesson · Overview')
        : 'Atlas';
    }
    if (state.canReviseLesson) {
      promptInput.setAttribute(
        'placeholder',
        actionMode === 'insert'
          ? 'Describe the new slide to insert after this one…'
          : actionMode === 'refine'
            ? 'Describe how to refine this slide…'
            : 'Ask a question about this slide…',
      );
      runViewBtn.textContent =
        actionMode === 'insert'
          ? 'Insert slide'
          : actionMode === 'refine'
            ? 'Refine slide'
            : 'Ask';
    } else {
      promptInput.setAttribute('placeholder', 'Show memory regions, hide V1, or ask a question…');
      runViewBtn.textContent = 'Ask';
    }
    stopBtn.hidden = !state.canStop;
    stopBtn.disabled = !state.canStop;

    syncSuggestionChips(state.suggestedFollowUps, state.busy, state.hideSuggestions);
  }

  async function submitFromDom(mode, explicitText = undefined, { fromChip = false } = {}) {
    session.syncSelections({
      modelId: modelSelect.value,
      deviceMode: deviceSelect.value,
    });
    if (fromChip && isCoarsePointer()) {
      promptInput.blur?.();
    }
    const text = explicitText !== undefined ? explicitText : String(promptInput.value ?? '');
    const outcome = await session.submit({ text, mode });
    if (outcome?.focusPrompt && !(fromChip && isCoarsePointer())) {
      promptInput.focus?.();
    } else if (outcome && !outcome.stale && outcome.reason !== 'busy' && outcome.reason !== 'empty' && explicitText === undefined && String(promptInput.value ?? '').trim() === text.trim()) {
      promptInput.value = '';
    }
  }

  // --- Non-modal dialog & focus lifecycle ---

  function isOpen() {
    return Boolean(!dialog.hidden && (dialog.open || dialog.hasAttribute?.('open')));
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
    renderSelectedModelDetails(modelSelect.value);
    session.syncAvailability();
    void session.probeCapabilities();
    dialog.hidden = false;
    dialog.removeAttribute?.('aria-modal');
    dialog.removeAttribute?.('role');
    if (!dialog.open && !dialog.hasAttribute?.('open')) {
      if (typeof dialog.show === 'function') {
        dialog.show();
      } else {
        dialog.open = true;
        dialog.setAttribute?.('open', '');
      }
    }
    promptInput.focus?.({ preventScroll: true });
  }

  function close({ restoreFocus = true } = {}) {
    const wasOpen = isOpen() || Boolean(dialog.open || dialog.hasAttribute?.('open'));
    if (!wasOpen && dialog.hidden) return;
    dialog.hidden = true;
    if (typeof dialog.close === 'function' && (dialog.open || dialog.hasAttribute?.('open'))) {
      suppressCloseRestore = !restoreFocus;
      dialog.close();
      suppressCloseRestore = false;
    } else {
      dialog.open = false;
      dialog.removeAttribute?.('open');
      if (restoreFocus) {
        restoreTriggerFocus();
      }
    }
  }

  // --- Wire DOM event listeners ---

  modeToggleBtn.addEventListener('click', () => {
    const next =
      session.getState().assistantMode === 'deterministic' ? 'local-llm' : 'deterministic';
    session.setAssistantMode(next);
  });

  modelSelect.addEventListener('change', () => {
    session.setSelectedModel(modelSelect.value);
  });

  deviceSelect.addEventListener('change', () => {
    session.setSelectedDevice(deviceSelect.value);
  });

  loadMirrorBtn.addEventListener('click', () => {
    session.syncSelections({
      modelId: modelSelect.value,
      deviceMode: deviceSelect.value,
    });
    void session.loadModel();
  });

  loadLocalBtn.addEventListener('click', () => {
    const preselected = localFilesInput.files ? Array.from(localFilesInput.files) : [];
    if (preselected.length > 0) {
      localFilesInput.value = '';
      session.syncSelections({
        modelId: modelSelect.value,
        deviceMode: deviceSelect.value,
      });
      void session.loadLocalFiles(preselected);
      return;
    }
    localFilesInput.click?.();
  });

  localFilesInput.addEventListener('change', () => {
    const selected = localFilesInput.files ? Array.from(localFilesInput.files) : [];
    localFilesInput.value = '';
    if (selected.length > 0) {
      session.syncSelections({
        modelId: modelSelect.value,
        deviceMode: deviceSelect.value,
      });
      void session.loadLocalFiles(selected);
    }
  });

  unloadBtn.addEventListener('click', () => {
    void session.unloadModel();
  });

  checkCacheBtn.addEventListener('click', () => {
    void session.checkCache();
  });

  clearCacheBtn.addEventListener('click', () => {
    void session.clearCache();
  });

  promptInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault?.();
      if (!session.getState().canSubmit) return;
      void submitFromDom('ask');
    }
  });

  runViewBtn.addEventListener('click', () => {
    void submitFromDom('ask');
  });

  runExplainBtn.addEventListener('click', () => {
    void submitFromDom('explain');
  });

  undoViewBtn.addEventListener('click', () => {
    void session.undoLast();
  });

  resetViewBtn.addEventListener('click', () => {
    session.resetView();
  });

  newSessionBtn.addEventListener('click', () => {
    if (session.startNewSession()) {
      promptInput.value = '';
      saveTitleInput.value = '';
      lastAutoSuggestedTitle = '';
      promptInput.focus?.({ preventScroll: true });
    }
  });

  openLessonBtn.addEventListener('click', () => {
    const customTitle = String(saveTitleInput.value ?? '').trim();
    void session.openAsDraftLesson({ title: customTitle }).then((res) => {
      if (res?.ok) {
        saveTitleInput.value = '';
        lastAutoSuggestedTitle = '';
      }
    });
  });

  modeAskBtn.addEventListener('click', () => {
    session.setLessonActionMode('ask');
  });

  modeRefineBtn.addEventListener('click', () => {
    session.setLessonActionMode('refine');
  });

  modeInsertBtn.addEventListener('click', () => {
    session.setLessonActionMode('insert');
  });

  settingsToggleBtn?.addEventListener('click', () => {
    const nextOpen = !settingsDetails.open;
    settingsDetails.open = nextOpen;
    settingsToggleBtn.setAttribute?.('aria-expanded', String(nextOpen));
    if (nextOpen) settingsDetails.scrollIntoView?.({ block: 'nearest' });
  });

  settingsDetails.addEventListener?.('toggle', () => {
    settingsToggleBtn?.setAttribute?.('aria-expanded', String(Boolean(settingsDetails.open)));
  });

  undoLessonBtn.addEventListener('click', () => {
    session.undoLessonRevision();
  });

  downloadLessonBtn.addEventListener('click', () => {
    const draft = session.getDownloadableDraftSource();
    if (!draft) return;
    const BlobCtor = win?.Blob ?? globalThis.Blob;
    const UrlApi = win?.URL ?? globalThis.URL;
    if (typeof BlobCtor !== 'function' || typeof UrlApi?.createObjectURL !== 'function') return;
    const blob = new BlobCtor([draft.markdown], { type: 'text/markdown;charset=utf-8' });
    const objectUrl = UrlApi.createObjectURL(blob);
    const link = doc.createElement('a');
    link.href = objectUrl;
    link.download = draft.filename;
    link.click?.();
    setTimeout(() => UrlApi.revokeObjectURL?.(objectUrl), 60_000);
  });

  stopBtn.addEventListener('click', () => {
    session.stop();
  });

  expandButton?.addEventListener('click', () => {
    sheetExpanded = !sheetExpanded;
    syncSheetSize();
  });

  closeButton?.addEventListener('click', () => close());

  dialog.addEventListener('close', () => {
    dialog.hidden = true;
    if (!suppressCloseRestore) {
      restoreTriggerFocus();
    }
  });

  dialog.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && isOpen()) {
      event.preventDefault?.();
      close();
    }
  });

  doc.addEventListener?.('keydown', (event) => {
    if (event.key !== 'Escape' || !isOpen()) return;
    if (doc.querySelector?.('dialog:modal')) return;
    event.preventDefault?.();
    close();
  });

  // Initial render (pure, zero runtime import)
  renderReady = true;
  renderState(session.getState());

  return Object.freeze({
    open,
    close,
    syncAvailability: () => {
      session.syncAvailability();
    },
    unloadForContextLoss: () => session.unloadForContextLoss(),
    clearUndo: () => {
      session.clearUndo();
    },
    undoLessonRevision: () => session.undoLessonRevision(),
    canUndoLesson: () => Boolean(session.getState().canUndoLesson),
    getDownloadableDraftSource: () => session.getDownloadableDraftSource(),
    resetLessonContext: () => {
      saveTitleInput.value = '';
      lastAutoSuggestedTitle = '';
      session.resetLessonContext();
    },
    isOpen,
    getModelStatus: () => session.getModelStatus(),
    getRecommendedProfile: () => recommended,
    getCapabilityReport: () => session.getCapabilityReport(),
    probeCapabilities: () => session.probeCapabilities(),
  });
}
