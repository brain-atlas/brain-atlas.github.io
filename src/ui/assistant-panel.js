/**
 * Slim non-modal opt-in local browser-LLM Assistant drawer UI (T3).
 *
 * Security & lazy-loading invariants:
 * - Zero static imports of `src/llm/runtime.js` or `@wllama/wllama`.
 * - Zero `innerHTML`, `outerHTML`, or `insertAdjacentHTML`.
 * - Zero cookies and zero persistence of prompts, explanations, model choices,
 *   or Undo history.
 * - Permanent `AI_DISCLOSURE_LABEL` heading over AI output.
 */

import { DEFAULT_MODEL_ID, MODELS_ORIGIN, getModelSpec } from '../llm/catalog.js';
import { createAssistantSession } from '../llm/assistant-session.js';
import { AI_DISCLOSURE_LABEL } from '../llm/explainer.js';

function defaultLoadRuntimeModule() {
  return import('../llm/runtime.js');
}

export function createAssistantPanel(options = {}) {
  const {
    document: doc = globalThis.document,
    dialog = doc?.getElementById('assistant-drawer') ?? null,
    body = doc?.getElementById('assistant-drawer-body') ?? null,
    trigger = doc?.getElementById('assistant-trigger') ?? null,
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
    inspectCache,
    maxUndo,
  } = options;

  if (!doc || !dialog || !body) {
    throw new Error('createAssistantPanel requires document, #assistant-drawer, and #assistant-drawer-body.');
  }

  const expandBtn = doc.getElementById?.('assistant-sheet-expand') ?? null;
  const settingsToggleBtn = doc.getElementById?.('assistant-settings-toggle') ?? null;
  const modePillEl = doc.getElementById?.('assistant-mode-pill') ?? null;
  const spec = getModelSpec(DEFAULT_MODEL_ID);
  let sheetExpanded = false;
  let settingsOpen = false;
  let lastInvoker = null;

  const el = (tag, className, text) => {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };

  const session = createAssistantSession({
    loadRuntimeModule,
    ...(typeof inspectCache === 'function' ? { inspectCache } : {}),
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
    ...(maxUndo !== undefined ? { maxUndo } : {}),
    onAnnounce: (msg) => announce?.(msg),
    onStateChange: (state) => { if (ready) render(state); },
  });

  // --- Text-only DOM inside #assistant-drawer-body ---
  const promptSection = el('section', 'assistant-section');
  const promptLabel = el('label', '', 'Ask a question or enter a view command');
  promptLabel.setAttribute('for', 'assistant-prompt');
  const promptInput = el('textarea');
  promptInput.id = 'assistant-prompt';
  promptInput.setAttribute('rows', '2');
  promptInput.setAttribute('placeholder', 'e.g. Show memory regions, Set cutaway to 40%, or Explain this view…');

  const actionsRow = el('div', 'assistant-actions');
  const runBtn = el('button', 'assistant-primary', 'Ask / Update view');
  runBtn.id = 'assistant-run-view';
  runBtn.type = 'button';
  const createDraftBtn = el('button', '', 'Create draft lesson');
  createDraftBtn.id = 'assistant-create-draft';
  createDraftBtn.type = 'button';
  const stopBtn = el('button', 'assistant-danger', 'Stop');
  stopBtn.id = 'assistant-stop';
  stopBtn.type = 'button';
  stopBtn.hidden = true;
  const undoBtn = el('button', '', 'Undo AI view');
  undoBtn.id = 'assistant-undo-view';
  undoBtn.type = 'button';
  undoBtn.hidden = true;
  const resetViewBtn = el('button', '', 'Reset view');
  resetViewBtn.id = 'assistant-reset-view';
  resetViewBtn.type = 'button';
  resetViewBtn.hidden = true;
  actionsRow.append(runBtn, createDraftBtn, stopBtn, undoBtn, resetViewBtn);

  const downloadNoticeEl = el('p', 'assistant-note', `View commands run locally with zero download. Asking or creating drafts downloads ${spec.name} (~${spec.downloadMB} MB, ${spec.license}) once from ${MODELS_ORIGIN}.`);
  downloadNoticeEl.id = 'assistant-download-notice';
  const commandStatusEl = el('p', 'assistant-status', '');
  commandStatusEl.id = 'assistant-command-status';
  commandStatusEl.setAttribute('role', 'status');
  commandStatusEl.setAttribute('aria-live', 'polite');
  promptSection.append(promptLabel, promptInput, actionsRow, downloadNoticeEl, commandStatusEl);

  const progressWrap = el('div', 'assistant-progress');
  progressWrap.id = 'assistant-progress';
  progressWrap.hidden = true;
  const progressHeader = el('div', 'assistant-progress-header');
  const progressSpinner = el('span', 'assistant-spinner');
  progressSpinner.setAttribute('aria-hidden', 'true');
  const progressText = el('p', 'assistant-progress-text', '');
  progressText.id = 'assistant-progress-text';
  const progressElapsed = el('span', 'assistant-progress-elapsed', '');
  progressElapsed.id = 'assistant-progress-elapsed';
  progressElapsed.setAttribute('aria-hidden', 'true');
  progressHeader.append(progressSpinner, progressText, progressElapsed);
  const progressBar = el('progress', 'assistant-progress-bar');
  progressBar.id = 'assistant-progress-bar';
  progressBar.setAttribute('max', '100');
  progressBar.setAttribute('aria-label', 'Local AI progress');
  progressBar.setAttribute('aria-describedby', 'assistant-progress-text');
  progressWrap.append(progressHeader, progressBar);
  const progressLiveEl = el('p', 'sr-only', '');
  progressLiveEl.id = 'assistant-progress-live';
  progressLiveEl.setAttribute('role', 'status');
  progressLiveEl.setAttribute('aria-live', 'polite');
  progressLiveEl.setAttribute('aria-atomic', 'true');

  const explanationSection = el('section', 'assistant-section');
  explanationSection.id = 'assistant-explanation-section';
  const badgeEl = el('p', 'assistant-disclosure-badge', AI_DISCLOSURE_LABEL);
  badgeEl.id = 'assistant-explanation-badge';
  badgeEl.setAttribute('role', 'note');
  const explanationTextEl = el('p', 'assistant-explanation-text', '');
  explanationTextEl.id = 'assistant-explanation-text';
  const draftActionsRow = el('div', 'assistant-actions');
  const undoLessonBtn = el('button', '', 'Undo draft lesson');
  undoLessonBtn.id = 'assistant-undo-lesson';
  undoLessonBtn.type = 'button';
  undoLessonBtn.hidden = true;
  const downloadLessonBtn = el('button', '', 'Download .md');
  downloadLessonBtn.id = 'assistant-download-lesson';
  downloadLessonBtn.type = 'button';
  downloadLessonBtn.hidden = true;
  draftActionsRow.append(undoLessonBtn, downloadLessonBtn);
  explanationSection.append(badgeEl, explanationTextEl, draftActionsRow);

  const settingsSection = el('section', 'assistant-section assistant-settings');
  settingsSection.id = 'assistant-settings';
  settingsSection.hidden = true;
  const settingsHeading = el('h3', '', 'Model & storage');
  const modelStatusEl = el('p', 'assistant-status', '');
  modelStatusEl.id = 'assistant-model-status';
  modelStatusEl.setAttribute('role', 'status');
  modelStatusEl.setAttribute('aria-live', 'polite');

  const licenseRow = el('p', 'assistant-note');
  const licA = el('a', '', 'LICENSE');
  licA.href = spec.licenseUrl;
  licA.target = '_blank';
  licA.rel = 'noopener noreferrer';
  const chgA = el('a', '', 'CHANGES.txt');
  chgA.href = spec.changesUrl;
  chgA.target = '_blank';
  chgA.rel = 'noopener noreferrer';
  licenseRow.append(el('span', '', `${spec.name} · ${spec.license} · `), licA, el('span', '', ' · '), chgA);

  const settingsBtns = el('div', 'assistant-actions');
  const loadMirrorBtn = el('button', '', 'Download & load model');
  loadMirrorBtn.id = 'assistant-load-mirror';
  loadMirrorBtn.type = 'button';
  const unloadBtn = el('button', '', 'Unload');
  unloadBtn.id = 'assistant-unload';
  unloadBtn.type = 'button';
  const clearCacheBtn = el('button', '', 'Clear cache');
  clearCacheBtn.id = 'assistant-clear-cache';
  clearCacheBtn.type = 'button';
  settingsBtns.append(loadMirrorBtn, unloadBtn, clearCacheBtn);

  const cacheStatusEl = el('p', 'assistant-status', '');
  cacheStatusEl.id = 'assistant-cache-status';
  settingsSection.append(settingsHeading, modelStatusEl, licenseRow, settingsBtns, cacheStatusEl);

  body.replaceChildren(promptSection, progressWrap, progressLiveEl, explanationSection, settingsSection);

  let elapsedTimer = null;
  let activeBusyStartMs = null;
  let lastLivePhaseKey = null;

  function setTextIfChanged(node, value) {
    const next = String(value ?? '');
    if (node.textContent !== next) node.textContent = next;
  }

  function mapLiveProgress(progress, resolvedDevice) {
    if (!progress || !progress.phase) return null;
    const phase = String(progress.phase);
    const suffix = resolvedDevice === 'webgpu'
      ? 'on WebGPU'
      : (resolvedDevice === 'webgpu-unconfirmed' ? 'locally' : 'on CPU');
    if (phase === 'downloading') return { key: 'downloading', text: 'Downloading local AI model.' };
    if (phase === 'verifying') return { key: 'verifying', text: 'Verifying local AI model.' };
    if (phase === 'loading') return { key: 'loading', text: 'Loading local AI model.' };
    if (phase === 'prompt') return { key: 'prompt', text: `Processing prompt ${suffix}.` };
    if (phase === 'generating') return { key: 'generating', text: `Generating response ${suffix}.` };
    if (phase === 'streaming') return { key: 'streaming', text: 'Streaming response.' };
    if (phase === 'stopping') return { key: 'stopping', text: 'Stopping local AI.' };
    if (phase === 'planning') return { key: 'planning', text: `Planning draft slides ${suffix}.` };
    if (phase === 'drafting') {
      const match = /^Drafting slide \d+ of \d+/.exec(String(progress.message ?? ''));
      const label = match ? match[0] : 'Drafting slide';
      return { key: label, text: `${label}.` };
    }
    return { key: phase, text: 'Working.' };
  }

  function formatElapsed(ms) {
    const totalSec = Math.max(0, Math.floor(ms / 1000));
    if (totalSec < 60) return `${totalSec}s`;
    const mins = Math.floor(totalSec / 60);
    const secs = String(totalSec % 60).padStart(2, '0');
    return `${mins}m ${secs}s`;
  }

  function updateElapsedText() {
    if (activeBusyStartMs === null) {
      progressElapsed.textContent = '';
      return;
    }
    progressElapsed.textContent = formatElapsed(Date.now() - activeBusyStartMs);
  }

  function clearElapsedTimer() {
    if (elapsedTimer !== null) {
      clearInterval(elapsedTimer);
      elapsedTimer = null;
    }
  }

  function syncElapsedTimer(active, startedAt) {
    if (!active || typeof startedAt !== 'number' || !Number.isFinite(startedAt)) {
      activeBusyStartMs = null;
      clearElapsedTimer();
      progressElapsed.textContent = '';
      return;
    }
    activeBusyStartMs = startedAt;
    updateElapsedText();
    if (elapsedTimer === null) {
      elapsedTimer = setInterval(updateElapsedText, 1000);
      elapsedTimer?.unref?.();
    }
  }

  let ready = true;
  function render(state) {
    promptLabel.textContent = state.inLesson
      ? 'Ask about this lesson slide'
      : 'Ask a question or enter a view command';
    runBtn.textContent = state.activeTask === 'explain'
      ? 'Working…'
      : (state.inLesson ? 'Ask' : 'Ask / Update view');
    runBtn.disabled = !state.canSubmit;
    createDraftBtn.hidden = state.inLesson || typeof openDraftLesson !== 'function';
    createDraftBtn.textContent = state.activeTask === 'draft' ? 'Creating draft…' : 'Create draft lesson';
    createDraftBtn.disabled = !state.canCreateDraft;
    stopBtn.hidden = !(state.canStop || state.isStopping);
    stopBtn.disabled = !state.canStop;
    stopBtn.textContent = state.isStopping ? 'Stopping…' : 'Stop';
    undoBtn.hidden = !state.canUndo;
    undoBtn.disabled = !state.canUndo;
    resetViewBtn.hidden = !state.canReset;
    resetViewBtn.disabled = !state.canReset || state.busy;
    if (state.busy) {
      trigger?.setAttribute?.('data-busy', 'true');
    } else {
      trigger?.removeAttribute?.('data-busy');
    }
    downloadNoticeEl.hidden = Boolean(state.modelStatus?.state && state.modelStatus.state !== 'idle');
    setTextIfChanged(commandStatusEl, state.commandStatusText);
    const nextExplainText = (state.isAwaitingExplanation && state.isInitialExplanation)
      ? 'Working on your question locally…'
      : state.explanationText;
    setTextIfChanged(explanationTextEl, nextExplainText);
    if (state.isAwaitingExplanation) {
      explanationTextEl.setAttribute('aria-busy', 'true');
      explanationTextEl.setAttribute('data-state', 'pending');
    } else if (state.isStreamingExplanation) {
      explanationTextEl.setAttribute('aria-busy', 'true');
      explanationTextEl.setAttribute('data-state', 'streaming');
    } else {
      explanationTextEl.removeAttribute('aria-busy');
      explanationTextEl.removeAttribute('data-state');
    }
    setTextIfChanged(modelStatusEl, state.modelStatusText);
    setTextIfChanged(cacheStatusEl, state.cacheStatusText);
    loadMirrorBtn.textContent = state.activeTask === 'load' ? 'Loading…' : 'Download & load model';
    loadMirrorBtn.disabled = state.busy;
    unloadBtn.disabled = !state.canUnload;
    clearCacheBtn.disabled = !state.canClearCache;
    if (state.hasCachedModel) settingsToggleBtn?.setAttribute?.('data-has-cache', 'true');
    else settingsToggleBtn?.removeAttribute?.('data-has-cache');

    undoLessonBtn.hidden = !state.canUndoLesson;
    undoLessonBtn.disabled = !state.canUndoLesson;
    downloadLessonBtn.hidden = !state.canDownloadDraft;
    downloadLessonBtn.disabled = !state.canDownloadDraft || state.busy;
    draftActionsRow.hidden = undoLessonBtn.hidden && downloadLessonBtn.hidden;

    if (state.progress) {
      progressWrap.hidden = false;
      const isIndeterminate = Boolean(state.progress.indeterminate)
        || typeof state.progress.progress !== 'number'
        || !Number.isFinite(state.progress.progress);
      if (isIndeterminate) {
        progressWrap.setAttribute('data-indeterminate', 'true');
        progressBar.removeAttribute('value');
      } else {
        const clamped = Math.max(0, Math.min(100, state.progress.progress));
        progressWrap.removeAttribute('data-indeterminate');
        progressBar.setAttribute('value', String(clamped));
        progressBar.value = clamped;
      }
      if (state.progress.phase) progressWrap.setAttribute('data-phase', String(state.progress.phase));
      else progressWrap.removeAttribute('data-phase');
      setTextIfChanged(progressText, state.progress.message || 'Working…');
    } else {
      progressWrap.hidden = true;
      progressWrap.removeAttribute('data-indeterminate');
      progressWrap.removeAttribute('data-phase');
      setTextIfChanged(progressText, '');
    }
    const liveInfo = mapLiveProgress(state.progress, state.progress?.resolvedDevice ?? state.modelStatus?.resolvedDevice);
    if (liveInfo) {
      if (liveInfo.key !== lastLivePhaseKey) {
        lastLivePhaseKey = liveInfo.key;
        setTextIfChanged(progressLiveEl, liveInfo.text);
      }
    } else {
      lastLivePhaseKey = null;
      setTextIfChanged(progressLiveEl, '');
    }
    syncElapsedTimer(Boolean(state.busy && state.progress), state.busyStartedAt);
    if (modePillEl) modePillEl.textContent = state.inLesson ? 'Lesson' : 'Atlas';
  }

  function syncSheet() {
    dialog.setAttribute?.('data-sheet-size', sheetExpanded ? 'expanded' : 'peek');
    if (expandBtn) {
      expandBtn.textContent = sheetExpanded ? 'Compact' : 'Expand';
      expandBtn.setAttribute?.('aria-expanded', String(sheetExpanded));
    }
  }
  syncSheet();

  function isOpen() {
    return Boolean(!dialog.hidden && (dialog.open || dialog.hasAttribute?.('open')));
  }

  function open(invoker = null) {
    if (invoker) lastInvoker = invoker;
    else if (!lastInvoker) lastInvoker = trigger;
    onBeforeOpen?.();
    session.syncAvailability();
    dialog.hidden = false;
    dialog.setAttribute?.('open', '');
    trigger?.setAttribute?.('aria-expanded', 'true');
    void session.refreshCacheStatus({ overwriteMessage: true });
    promptInput.focus?.({ preventScroll: true });
  }

  function close({ restoreFocus = true } = {}) {
    if (!isOpen()) return;
    dialog.removeAttribute?.('open');
    dialog.hidden = true;
    trigger?.setAttribute?.('aria-expanded', 'false');
    if (restoreFocus) (lastInvoker ?? trigger)?.focus?.({ preventScroll: true });
  }

  async function handleSubmit() {
    const text = String(promptInput.value ?? '');
    const res = await session.submit({ text, mode: 'ask' });
    if (res?.ok && !res.stale && String(promptInput.value ?? '').trim() === text.trim()) {
      promptInput.value = '';
    } else if (res?.focusPrompt) {
      promptInput.focus?.();
    }
  }

  runBtn.addEventListener('click', () => { void handleSubmit(); });
  createDraftBtn.addEventListener('click', () => {
    const text = String(promptInput.value ?? '');
    void session.createDraftLesson(text).then((res) => {
      if (res?.ok && String(promptInput.value ?? '').trim() === text.trim()) {
        promptInput.value = '';
      }
    });
  });
  promptInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      if (!event.repeat) void handleSubmit();
    }
  });
  stopBtn.addEventListener('click', () => session.stop());
  undoBtn.addEventListener('click', () => { void session.undoLast(); });
  resetViewBtn.addEventListener('click', () => session.resetView());
  undoLessonBtn.addEventListener('click', () => session.undoLessonDraft());
  downloadLessonBtn.addEventListener('click', () => {
    const draft = session.getDownloadableDraftSource();
    if (!draft?.markdown || typeof Blob !== 'function' || typeof URL?.createObjectURL !== 'function') return;
    const url = URL.createObjectURL(new Blob([draft.markdown], { type: 'text/markdown;charset=utf-8' }));
    const a = doc.createElement('a');
    a.href = url;
    a.download = draft.filename || 'ai-draft-lesson.md';
    a.click?.();
    setTimeout(() => URL.revokeObjectURL?.(url), 1000);
  });
  loadMirrorBtn.addEventListener('click', () => { void session.loadModel(); });
  unloadBtn.addEventListener('click', () => { void session.unloadModel(); });
  clearCacheBtn.addEventListener('click', () => { void session.clearCache(); });
  settingsToggleBtn?.addEventListener('click', () => {
    settingsOpen = !settingsOpen;
    settingsSection.hidden = !settingsOpen;
    settingsToggleBtn.setAttribute?.('aria-expanded', String(settingsOpen));
    if (settingsOpen) void session.refreshCacheStatus({ overwriteMessage: true });
  });
  expandBtn?.addEventListener('click', () => {
    sheetExpanded = !sheetExpanded;
    syncSheet();
  });
  closeButton?.addEventListener('click', () => close());
  dialog.addEventListener?.('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
    }
  });

  render(session.getState());

  return Object.freeze({
    open,
    close,
    isOpen,
    syncAvailability: () => session.syncAvailability(),
    canExplain: () => Boolean(session.getState().canExplain),
    clearUndo: () => session.clearUndo(),
    unloadForContextLoss: () => session.unloadForContextLoss(),
    undoLessonDraft: () => session.undoLessonDraft(),
    canUndoLesson: () => Boolean(session.getState().canUndoLesson),
    getDownloadableDraftSource: () => session.getDownloadableDraftSource(),
    resetLessonContext: () => session.resetLessonContext(),
    stop: () => session.stop(),
    isBusy: () => Boolean(session.getState().busy),
    getModelStatus: () => session.getModelStatus(),
  });
}
