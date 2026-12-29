/**
 * Non-modal opt-in local browser-LLM Assistant drawer UI.
 *
 * Simplified single-input UX:
 * - Atlas mode: one textarea + one primary button ("Create lesson") that moves
 *   straight into a planned, auto-saved `[DRAFT]` lesson in Lesson Edit mode.
 * - Lesson mode: two buttons ("Edit slide" and "Insert slides"), each revealing
 *   a single focused input + submit action for that operation.
 * - Header gear icon (`#assistant-settings-toggle`) solely controls the hidden
 *   model/status/privacy/cache Settings panel (no duplicate summary bar).
 * - Quiet 1-line pre-download footer with model size, `<$10M` cap where applicable,
 *   `LICENSE`, and `CHANGES.txt` auto-collapses after 10 seconds in-memory for the
 *   tab session (zero cookies, zero new storage keys) and stays hidden when a model
 *   is already loaded, cached in OPFS, or in instant mode.
 *
 * Security & lazy-loading invariants:
 * - Zero static imports of `src/llm/runtime.js` or `@wllama/wllama`.
 * - Zero `innerHTML`, `outerHTML`, or `insertAdjacentHTML`.
 * - Zero persistence: never writes cookies, prompts, explanations, model choices,
 *   or Undo history to `localStorage` or `sessionStorage`.
 * - Permanent `AI_DISCLOSURE_LABEL` heading over AI explanation/response output.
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
import {
  FOOTER_AUTO_COLLAPSE_MS,
  createFooterDisclosureController,
} from './footer-disclosure.js';

export { FOOTER_AUTO_COLLAPSE_MS };

function defaultLoadRuntimeModule() {
  return import('../llm/runtime.js');
}

/**
 * Create and mount the non-modal opt-in AI Assistant drawer controller.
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
    cleanupDraftLessonInStorage = null,
    isLessonEditMode = null,
    onRequestEnterEditMode = null,
    footerController: injectedFooterController = null,
    canResetView = null,
    resetView = null,
    canEditView = () => false,
    applyCommands = () => false,
    restoreSnapshot = () => false,
    onBeforeOpen = null,
    onSessionStateChange = null,
    announce = null,
    loadRuntimeModule = defaultLoadRuntimeModule,
    stopWedgeTimeoutMs = DEFAULT_STOP_WEDGE_TIMEOUT_MS,
    footerCollapseMs = FOOTER_AUTO_COLLAPSE_MS,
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
  let settingsOpen = false;
  const footerController = injectedFooterController
    ?? createFooterDisclosureController({ document: doc, collapseMs: footerCollapseMs });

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
  let lastTurnsKey = null;
  let lastRenderedExplanationText = null;
  let lastRenderedModelId = null;
  let lastRenderedDeviceMode = null;

  function el(tag, className, text) {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function buildFooterDescriptor(state) {
    const spec = getModelSpec(state.selectedModelId) ?? getModelSpec(DEFAULT_MODEL_ID);
    const eligible = footerController.isEligible(state);
    if (!spec || !eligible) {
      return { visible: false, modelId: spec?.id ?? '', text: '', licenseUrl: '', licenseText: '', changesUrl: '', changesText: '' };
    }
    const sizeText = spec.downloadMB >= 1024
      ? `~${(spec.downloadMB / 1024).toFixed(1)} GB`
      : `~${spec.downloadMB} MB`;
    const capNote = spec.id === 'lfm2.5-1.2b' ? ', <$10M cap' : '';
    const shortName = spec.id === 'qwen3-1.7b'
      ? 'Qwen3 1.7B'
      : spec.id === 'lfm2.5-1.2b'
        ? 'LFM2.5 1.2B'
        : spec.name;
    return {
      visible: true,
      modelId: spec.id,
      text: `Local · ${shortName} (${sizeText}${capNote}) · `,
      licenseUrl: spec.licenseUrl,
      licenseText: 'LICENSE',
      changesUrl: spec.changesUrl,
      changesText: 'CHANGES.txt',
    };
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
    cleanupDraftLessonInStorage,
    isLessonEditMode,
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

  // --- Minimal, quiet DOM inside #assistant-drawer-body (text-only, zero innerHTML) ---

  // 1. Primary action area (Atlas: single input + Create lesson; Lesson: Edit slide + Insert slides)
  const promptSection = el('section', 'assistant-section');
  promptSection.setAttribute('aria-labelledby', 'assistant-prompt-heading');
  const promptHeading = el('h3', 'sr-only', 'Ask the local assistant');
  promptHeading.id = 'assistant-prompt-heading';

  // Read-mode lesson CTA (single Edit lesson button when Lesson is in Read mode)
  const readModeCta = el('div', 'assistant-read-mode-cta');
  readModeCta.id = 'assistant-read-mode-cta';
  readModeCta.hidden = true;
  const enterEditBtn = el('button', 'assistant-primary', 'Edit lesson');
  enterEditBtn.id = 'assistant-enter-edit-btn';
  enterEditBtn.type = 'button';
  readModeCta.append(enterEditBtn);

  // Lesson-mode 2-button entry bar (hidden in Atlas mode or Read mode)
  const lessonEntryRow = el('div', 'assistant-lesson-entry');
  lessonEntryRow.id = 'assistant-lesson-entry';
  lessonEntryRow.setAttribute('role', 'group');
  lessonEntryRow.setAttribute('aria-label', 'Lesson editing actions');
  lessonEntryRow.hidden = true;

  const editSlideBtn = el('button', '', 'Edit slide');
  editSlideBtn.id = 'assistant-edit-slide-btn';
  editSlideBtn.type = 'button';
  editSlideBtn.setAttribute('aria-pressed', 'false');

  const insertSlidesBtn = el('button', '', 'Insert slides');
  insertSlidesBtn.id = 'assistant-insert-slides-btn';
  insertSlidesBtn.type = 'button';
  insertSlidesBtn.setAttribute('aria-pressed', 'false');

  lessonEntryRow.append(editSlideBtn, insertSlidesBtn);

  // Collapsible prompt wrapper (always visible in Atlas; revealed on Edit/Insert in Lesson)
  const promptWrap = el('div', 'assistant-prompt-wrap');
  promptWrap.id = 'assistant-prompt-wrap';

  const promptField = el('div', 'assistant-field');
  const promptLabel = el('label', '', 'What would you like to explore?');
  promptLabel.id = 'assistant-prompt-label';
  promptLabel.setAttribute('for', 'assistant-prompt');
  const promptInput = el('textarea');
  promptInput.id = 'assistant-prompt';
  promptInput.setAttribute('rows', '2');
  promptInput.setAttribute('placeholder', 'e.g. Trace the pathway from retina to V1…');
  promptField.append(promptLabel, promptInput);

  const promptActions = el('div', 'assistant-actions');
  const runViewBtn = el('button', 'assistant-primary', 'Create lesson');
  runViewBtn.id = 'assistant-run-view';
  runViewBtn.type = 'button';

  const stopBtn = el('button', 'assistant-danger', 'Stop');
  stopBtn.id = 'assistant-stop';
  stopBtn.type = 'button';
  stopBtn.hidden = true;
  stopBtn.disabled = true;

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

  promptActions.append(runViewBtn, stopBtn, undoViewBtn, resetViewBtn, newSessionBtn);
  promptWrap.append(promptField, promptActions);

  const lessonActionsRow = el('div', 'assistant-actions assistant-lesson-actions');
  lessonActionsRow.id = 'assistant-lesson-actions';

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

  lessonActionsRow.append(undoLessonBtn, downloadLessonBtn);
  lessonActionsRow.hidden = true;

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

  const commandStatusEl = el('p', 'assistant-status', '');
  commandStatusEl.id = 'assistant-command-status';
  commandStatusEl.setAttribute('role', 'status');
  commandStatusEl.setAttribute('aria-live', 'polite');

  promptSection.append(
    promptHeading,
    readModeCta,
    lessonEntryRow,
    promptWrap,
    lessonActionsRow,
    progressBar,
    progressTextEl,
    commandStatusEl,
  );

  // 2. Grounded response section (permanent disclosure badge; hidden only when completely idle)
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

  // 3. Quiet 1-line pre-download footer (auto-collapses after 10s in-tab; zero cookies)
  const footerNoticeEl = el('p', 'assistant-footer-notice');
  footerNoticeEl.id = 'assistant-footer-notice';
  const footerTextEl = el('span', '', '');
  const statusLicenseLink = el('a', '', 'LICENSE');
  statusLicenseLink.id = 'assistant-status-license-link';
  statusLicenseLink.target = '_blank';
  statusLicenseLink.rel = 'noopener noreferrer';
  const footerSepEl = el('span', '', '·');
  footerSepEl.setAttribute('aria-hidden', 'true');
  const statusChangesLink = el('a', '', 'CHANGES.txt');
  statusChangesLink.id = 'assistant-status-changes-link';
  statusChangesLink.target = '_blank';
  statusChangesLink.rel = 'noopener noreferrer';
  footerNoticeEl.append(footerTextEl, statusLicenseLink, footerSepEl, statusChangesLink);
  footerNoticeEl.hidden = true;

  // 4. Settings section (hidden by default, toggled solely by header gear button)
  const settingsSection = el('section', 'assistant-settings');
  settingsSection.id = 'assistant-settings';
  settingsSection.setAttribute('aria-labelledby', 'assistant-settings-heading');
  settingsSection.hidden = true;

  const settingsBody = el('div', 'assistant-settings-body');
  const settingsHeading = el('h3', '', 'Model & storage settings');
  settingsHeading.id = 'assistant-settings-heading';

  const statusSection = el('div', 'assistant-status-bar');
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

  statusSection.append(modelStatusEl, capabilityNoteEl, modeToggleBtn);

  const disclosureSection = el('section', 'assistant-disclosure-section');
  disclosureSection.setAttribute('aria-labelledby', 'assistant-privacy-heading');
  const privacyHeading = el('h3', '', 'Local, opt-in only');
  privacyHeading.id = 'assistant-privacy-heading';
  const privacyCopy = el(
    'p',
    'assistant-note',
    `No external model weights download until you submit a prompt or click Download & enable model. Checking or clearing the cache or loading local .gguf files loads the same-origin local runtime JS/WASM without fetching external weights. Downloading a mirror model requests that model path from read-only ${MODELS_ORIGIN}/models/* and caches shards in OPFS until cleared. Prompts, explanations, model preferences, and Undo history stay in memory in this tab and are never persisted or sent to any server (auto-saved lessons live only in browser-local storage).`,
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
    if (spec.id === initialState.selectedModelId) opt.selected = true;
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
  if (!initialGpu.available) gpuOption.disabled = true;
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
    settingsHeading,
    statusSection,
    disclosureSection,
    modelField,
    modelDetails,
    deviceField,
    lifecycleActions,
    cacheActions,
    cacheStatusEl,
  );
  settingsSection.append(settingsBody);

  body.replaceChildren(promptSection, explanationSection, footerNoticeEl, settingsSection);

  // --- DOM projection from pure session state ---

  function syncSettingsVisibility() {
    settingsSection.hidden = !settingsOpen;
    settingsToggleBtn?.setAttribute?.('aria-expanded', String(settingsOpen));
  }

  function syncFooterVisibility(state) {
    const footer = buildFooterDescriptor(state);
    footerNoticeEl.hidden = !footer.visible;
    if (footer.visible) {
      footerTextEl.textContent = footer.text;
      statusLicenseLink.href = footer.licenseUrl;
      statusLicenseLink.textContent = footer.licenseText;
      statusChangesLink.href = footer.changesUrl;
      statusChangesLink.textContent = footer.changesText;
      if (isOpen()) {
        footerController.scheduleCollapse(footer.modelId, [footerNoticeEl]);
      }
    }
    return footer;
  }

  footerController.subscribe(() => {
    if (renderReady) {
      const state = session.getState();
      const footer = syncFooterVisibility(state);
      if (typeof onSessionStateChange === 'function') {
        onSessionStateChange(state, footer);
      }
    }
  });

  function renderSelectedModelDetails(modelId) {
    const spec = getModelSpec(modelId) ?? getModelSpec(DEFAULT_MODEL_ID);
    if (!spec) return;
    modelMetaEl.textContent = `Download: ~${spec.downloadMB} MB · Parameters: ${spec.paramsLabel} · Recommended RAM: ${spec.minRamGB}+ GB · License: ${spec.licenseLabel}`;
    modelLicenseNoteEl.textContent = spec.licenseNote;
    licenseLink.href = spec.licenseUrl;
    licenseLink.textContent = `${spec.license} LICENSE`;
    changesLink.href = spec.changesUrl;
    changesLink.textContent = 'Mirror CHANGES.txt';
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
              ? 'Best-effort draft'
              : turn.viewStatus === 'already_satisfied'
                ? 'View matched'
                : 'Response';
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
    const trimmedExplain = String(explanationText ?? '').trim();
    const matchesLastTurn =
      showThread && trimmedExplain.length > 0 && trimmedExplain === String(list.at(-1)?.assistantText ?? '').trim();
    explanationTextEl.hidden = showThread && !isGenerating && (!trimmedExplain || matchesLastTurn);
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
      const reason = gpu.reason || `missing ${gpu.missing.join(', ')}`;
      deviceNoteEl.textContent = compat
        ? `Compatibility WASM active (Safari / no relaxed SIMD). Shared GPU is unavailable (${reason}). Using CPU mode.`
        : `Shared GPU is unavailable in this browser (${reason}). Using CPU mode.`;
    }
  }

  function renderState(state) {
    recommended = state.recommended;
    if (state.selectedModelId !== lastRenderedModelId) {
      footerController.syncModelChange(state.selectedModelId);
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

    renderProgress(state.progress);
    commandStatusEl.textContent =
      state.commandStatusText || (!state.viewConfirmed ? state.viewNoteText : '');
    cacheStatusEl.textContent = state.cacheStatusText;

    explanationBadgeEl.textContent = AI_DISCLOSURE_LABEL;
    if (state.explanationText !== lastRenderedExplanationText) {
      lastRenderedExplanationText = state.explanationText;
      explanationTextEl.textContent = state.explanationText;
    }
    renderThread(state.turns, state.isGenerating, state.explanationText);

    const isIdleDefault =
      (!state.turns || state.turns.length === 0)
      && !state.busy
      && !state.workingProgress
      && !state.commandStatusText;
    explanationSection.hidden = isIdleDefault && String(state.explanationText ?? '').startsWith('Ask a question');

    modelSelect.disabled = state.busy;
    deviceSelect.disabled = state.busy;
    loadMirrorBtn.disabled = state.busy || !state.canUseLocalLlm;
    loadLocalBtn.disabled = state.busy;
    localFilesInput.disabled = state.busy;
    checkCacheBtn.disabled = state.busy || state.isCheckingCache;
    clearCacheBtn.disabled = state.busy || state.isCheckingCache;
    unloadBtn.disabled = !state.canUnload;

    const inLesson = Boolean(state.canReviseLesson);
    const editingLesson = inLesson && Boolean(state.lessonEditMode);
    const inputMode = state.lessonInputMode;
    readModeCta.hidden = !(inLesson && !editingLesson);
    enterEditBtn.disabled = state.busy;
    lessonEntryRow.hidden = !editingLesson;
    editSlideBtn.setAttribute('aria-pressed', String(editingLesson && inputMode === 'edit'));
    insertSlidesBtn.setAttribute('aria-pressed', String(editingLesson && inputMode === 'insert'));
    editSlideBtn.textContent = state.activeLessonSceneNumber
      ? `Edit slide ${state.activeLessonSceneNumber}`
      : 'Edit overview';
    insertSlidesBtn.textContent = state.activeLessonSceneNumber
      ? `Insert after slide ${state.activeLessonSceneNumber}`
      : 'Insert slide';
    editSlideBtn.disabled = state.busy;
    insertSlidesBtn.disabled = state.busy;

    promptWrap.hidden = inLesson && (!editingLesson || (inputMode === null && !state.busy));
    if (inLesson) {
      if (inputMode === 'insert') {
        promptLabel.textContent = state.activeLessonSceneNumber
          ? `Insert slide(s) after slide ${state.activeLessonSceneNumber}`
          : 'Insert slide(s) after overview';
        promptInput.setAttribute('placeholder', 'Describe the slide(s) to insert…');
        runViewBtn.textContent = 'Insert';
      } else {
        promptLabel.textContent = state.activeLessonSceneNumber
          ? `Edit slide ${state.activeLessonSceneNumber}`
          : 'Edit overview';
        promptInput.setAttribute('placeholder', 'Describe how to update this slide…');
        runViewBtn.textContent = 'Apply edit';
      }
    } else if (inDeterministic) {
      promptLabel.textContent = 'Ask or update the 3D view (instant mode)';
      promptInput.setAttribute('placeholder', 'e.g. Show memory regions or Explain this view…');
      runViewBtn.textContent = 'Update view';
    } else {
      promptLabel.textContent = 'What would you like to explore?';
      promptInput.setAttribute('placeholder', 'e.g. Trace the pathway from retina to V1…');
      runViewBtn.textContent = 'Create lesson';
    }

    runViewBtn.disabled = !state.canSubmit;
    stopBtn.hidden = !state.canStop;
    stopBtn.disabled = !state.canStop;
    undoViewBtn.hidden = !state.canUndo;
    undoViewBtn.disabled = !state.canUndo || !state.editable || state.busy;
    resetViewBtn.hidden = !(state.canReset && !state.viewConfirmed);
    resetViewBtn.disabled = !(state.canReset && !state.viewConfirmed) || state.busy;
    newSessionBtn.hidden = !state.turns?.length || (!inLesson && typeof openDraftLesson === 'function' && !inDeterministic);
    newSessionBtn.disabled = !state.canStartNewSession;

    undoLessonBtn.hidden = !state.canUndoLesson;
    undoLessonBtn.disabled = !state.canUndoLesson || state.busy;
    undoLessonBtn.textContent = state.lessonUndoTarget?.drawerLabel || 'Undo lesson edit';
    downloadLessonBtn.hidden = !state.canDownloadDraft;
    downloadLessonBtn.disabled = !state.canDownloadDraft || state.busy;
    lessonActionsRow.hidden = undoLessonBtn.hidden && downloadLessonBtn.hidden;

    if (modePillEl) {
      modePillEl.textContent = inLesson
        ? (state.activeLessonSceneNumber ? `Lesson · Slide ${state.activeLessonSceneNumber}` : 'Lesson · Overview')
        : 'Atlas';
    }

    const footer = syncFooterVisibility(state);
    if (typeof onSessionStateChange === 'function') {
      onSessionStateChange(state, footer);
    }
  }

  async function submitPrimaryFromDom() {
    session.syncSelections({
      modelId: modelSelect.value,
      deviceMode: deviceSelect.value,
    });
    const text = String(promptInput.value ?? '');
    if (isCoarsePointer()) promptInput.blur?.();
    const state = session.getState();
    let outcome;
    if (state.canReviseLesson) {
      if (state.lessonInputMode === 'insert') {
        outcome = await session.submitInsertSlides(text);
      } else {
        outcome = await session.submitEditSlide(text);
      }
    } else if (typeof openDraftLesson === 'function' && state.assistantMode !== 'deterministic') {
      outcome = await session.submitCreateLesson(text);
    } else {
      outcome = await session.submit({ text, mode: 'ask' });
    }
    if (outcome?.focusPrompt) {
      promptInput.focus?.();
    } else if (outcome && !outcome.stale && !outcome.requiresLocalLlm && outcome.reason !== 'busy' && outcome.reason !== 'empty' && String(promptInput.value ?? '').trim() === text.trim()) {
      promptInput.value = '';
    }
    return outcome;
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
    syncSettingsVisibility();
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
    const openFooter = syncFooterVisibility(session.getState());
    if (openFooter.visible) {
      footerController.scheduleCollapse(openFooter.modelId, [footerNoticeEl]);
    }
    if (!promptWrap.hidden) {
      promptInput.focus?.({ preventScroll: true });
    } else if (!lessonEntryRow.hidden) {
      editSlideBtn.focus?.({ preventScroll: true });
    } else if (!readModeCta.hidden) {
      enterEditBtn.focus?.({ preventScroll: true });
    }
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
      void submitPrimaryFromDom();
    }
  });

  runViewBtn.addEventListener('click', () => {
    void submitPrimaryFromDom();
  });

  enterEditBtn.addEventListener('click', () => {
    if (typeof onRequestEnterEditMode === 'function') {
      onRequestEnterEditMode();
    }
    session.syncAvailability();
    editSlideBtn.focus?.({ preventScroll: true });
  });

  editSlideBtn.addEventListener('click', () => {
    session.setLessonInputMode('edit');
    promptInput.focus?.({ preventScroll: true });
  });

  insertSlidesBtn.addEventListener('click', () => {
    session.setLessonInputMode('insert');
    promptInput.focus?.({ preventScroll: true });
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
      promptInput.focus?.({ preventScroll: true });
    }
  });

  settingsToggleBtn?.addEventListener('click', () => {
    settingsOpen = !settingsOpen;
    syncSettingsVisibility();
    if (settingsOpen) settingsSection.scrollIntoView?.({ block: 'nearest' });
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
    cleanupOnPageHide: () => session.cleanupOnPageHide?.(),
    clearUndo: () => {
      session.clearUndo();
    },
    submitCreateLesson: (text) => session.submitCreateLesson(text),
    submitEditSlide: (text, target) => session.submitEditSlide(text, target),
    submitInsertSlides: (text, target) => session.submitInsertSlides(text, target),
    setLessonInputMode: (mode) => session.setLessonInputMode(mode),
    stop: () => session.stop(),
    undoLessonRevision: () => session.undoLessonRevision(),
    canUndoLesson: () => Boolean(session.getState().canUndoLesson),
    getLessonUndoTarget: () => session.getState().lessonUndoTarget ?? null,
    canExplain: () => Boolean(session.getState().canExplain),
    getDownloadableDraftSource: () => session.getDownloadableDraftSource(),
    getFooterNotice: () => buildFooterDescriptor(session.getState()),
    resetLessonContext: () => {
      session.resetLessonContext();
    },
    isOpen,
    getModelStatus: () => session.getModelStatus(),
    getRecommendedProfile: () => recommended,
    getCapabilityReport: () => session.getCapabilityReport(),
    probeCapabilities: () => session.probeCapabilities(),
  });
}
