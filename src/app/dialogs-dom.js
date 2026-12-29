import authorPackUrl from '../../docs/LLM_LESSON_AUTHOR_PACK.md?url';
import { MAX_LESSON_SOURCE_BYTES } from '../ui/lesson-runtime-catalog.js';
import { buildLlmLessonPrompt } from '../ui/lesson-author-prompt.js';
import {
  MAX_LESSON_SVG_BYTES,
  decodeUtf8Strict,
  matchAttachedAssets,
  validateMediaFile,
} from '../ui/lesson-media-safety.js';
import { byId, copyTextWithFallback, createExternalLink, node } from './dom.js';

function createIconButtonSvg(pathD) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', pathD);
  svg.append(path);
  return svg;
}

function makeIconButton(className, label, pathD) {
  const btn = node('button', className);
  btn.type = 'button';
  btn.setAttribute('aria-label', label);
  btn.title = label;
  btn.append(createIconButtonSvg(pathD));
  return btn;
}

function triggerMarkdownDownload(source, title) {
  const slug = String(title || 'lesson')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'lesson';
  let url = null;
  let link = null;
  try {
    url = URL.createObjectURL(new Blob([source], { type: 'text/markdown;charset=utf-8' }));
    link = document.createElement('a');
    link.href = url;
    link.download = `${slug}.md`;
    document.body.append(link);
    link.click();
    return true;
  } catch {
    return false;
  } finally {
    link?.remove();
    if (url) setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
}

export function createDialogsController({
  getWorkspace,
  getCatalog,
  getLessonLibrary,
  getStoredLessons = () => ({ status: 'empty', records: [], candidatesById: new Map(), discardedCount: 0 }),
  getBundledAssets = null,
  getLessonSourceUrls,
  ensureLessonRuntime,
  onOpenBaseLesson,
  onOpenCustomLesson,
  onOpenLocalCandidate,
  onRenameLesson,
  onResetBaseLesson,
  onDeleteCustomLesson,
  onFullReset,
  onCloseActiveLesson,
  onUndoLessonEdit,
  canUndoLessonEdit = () => false,
  getLessonUndoLabel = null,
  getActiveLessonDownload = () => null,
  onCloseFidelity,
  onCloseAnatomy,
  onCloseViewerControls,
  onBeforeOpenDialog = () => {},
  onLessonError,
}) {
  let lessonImportCandidate = null;
  let lessonImportAttachedMap = null;
  let attachedAssetFiles = [];
  let importCloseFocus = 'trigger';
  let exitDialogCloseFocus = 'close';
  let importFileSerial = 0;
  let pendingFileReadSerial = 0;
  let importValidateSerial = 0;
  let cachedAuthorPackText = null;
  let authorPackPromise = null;
  let authorCopySerial = 0;
  let pendingActionConfirm = null;
  let pendingDrawerConfirmKey = null;
  let drawerRenameId = null;

  function ensureAuthorPack() {
    if (cachedAuthorPackText !== null) return Promise.resolve(cachedAuthorPackText);
    if (!authorPackPromise) {
      authorPackPromise = fetch(authorPackUrl)
        .then((res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return res.text();
        })
        .then((text) => {
          cachedAuthorPackText = text;
          return text;
        })
        .catch((error) => {
          authorPackPromise = null;
          throw error;
        });
    }
    return authorPackPromise;
  }

  function clearAuthorPromptStatus() {
    authorCopySerial++;
    const status = byId('lesson-author-status');
    if (!status) return;
    status.replaceChildren();
    status.hidden = true;
  }

  async function copyAuthorPrompt() {
    const status = byId('lesson-author-status');
    if (!status) return;
    const serial = ++authorCopySerial;
    let packText = cachedAuthorPackText;
    if (packText === null) {
      try {
        packText = await ensureAuthorPack();
      } catch {
        if (serial !== authorCopySerial) return;
        status.replaceChildren(document.createTextNode('Starter prompt could not be loaded. Retry or use Download pack (.md).'));
        status.hidden = false;
        return;
      }
      if (serial !== authorCopySerial) return;
    }
    const promptText = buildLlmLessonPrompt(packText);
    const sizeKb = Math.max(1, Math.round(new TextEncoder().encode(promptText).byteLength / 1024));
    const showFallback = () => {
      const textarea = document.createElement('textarea');
      textarea.className = 'make-lesson-fallback';
      textarea.rows = 5;
      textarea.readOnly = true;
      textarea.setAttribute('aria-label', 'Starter LLM lesson prompt');
      textarea.value = promptText;
      textarea.addEventListener('focus', () => textarea.select());
      status.replaceChildren(
        document.createTextNode('Clipboard unavailable — select and copy the prompt below, or use Download pack (.md).'),
        textarea,
      );
      status.hidden = false;
    };
    await copyTextWithFallback(promptText, {
      isStale: () => serial !== authorCopySerial,
      onCopied: () => {
        status.replaceChildren(document.createTextNode(`Starter prompt and live anatomy catalog copied (${sizeKb} KB). Paste into your LLM, then paste the Markdown into Import .md.`));
        status.hidden = false;
      },
      onFallback: showFallback,
    });
  }

  async function openLessonDrawer({ focusTarget = 'first-lesson' } = {}) {
    const drawer = byId('lesson-drawer');
    const workspace = getWorkspace();
    if (workspace.phase === 'switching' || workspace.phase === 'booting') return;
    onBeforeOpenDialog?.();
    try {
      await ensureLessonRuntime();
    } catch (error) {
      onLessonError(error);
      return;
    }
    if (getWorkspace().phase === 'switching' || getWorkspace().phase === 'booting') return;
    onBeforeOpenDialog?.();
    if (!byId('fidelity-panel')?.hidden) onCloseFidelity?.();
    if (!byId('anatomy-inspector')?.hidden) onCloseAnatomy?.();
    if (byId('viewer-controls-dialog') && !byId('viewer-controls-dialog').hidden) onCloseViewerControls?.();
    pendingDrawerConfirmKey = null;
    drawerRenameId = null;
    renderLessonDrawer();
    void ensureAuthorPack().catch(() => {});
    if (!drawer.open) drawer.showModal();
    requestAnimationFrame(() => {
      if (focusTarget === 'make-lesson') {
        const details = byId('make-lesson-details');
        if (details) details.open = true;
        byId('lesson-author-copy')?.scrollIntoView({ block: 'nearest' });
        byId('lesson-author-copy')?.focus();
      } else {
        drawer.querySelector('[data-start-lesson]')?.focus();
      }
    });
  }

  function resolveBundledAssets() {
    return new Set(getBundledAssets ? getBundledAssets() : []);
  }

  function syncAttachedAssetsUi() {
    const clearButton = byId('lesson-import-assets-clear');
    const status = byId('lesson-import-assets-status');
    const count = attachedAssetFiles.length;
    if (clearButton) clearButton.hidden = count === 0;
    if (status) {
      if (count === 0) {
        status.hidden = true;
        status.textContent = '';
      } else {
        status.hidden = false;
        status.textContent = `${count} companion image${count === 1 ? '' : 's'} attached (validate to check matching and safety).`;
      }
    }
  }

  function renderStorageNote(stored, errorOverride = '') {
    const noteEl = byId('lesson-library-storage-note');
    if (!noteEl) return;
    let msg = '';
    if (errorOverride) {
      msg = errorOverride;
    } else if (stored.status === 'unavailable') {
      msg = 'Browser storage is unavailable. New and edited lessons stay in this tab only until you download .md.';
    } else if (stored.status === 'partial') {
      msg = `${stored.discardedCount} stored lesson${stored.discardedCount === 1 ? '' : 's'} failed validation and ${stored.discardedCount === 1 ? 'was' : 'were'} preserved inertly. Auto-saving is paused until you run Full reset.`;
    } else if (stored.status === 'discarded') {
      msg = 'Unrecognized or newer stored lesson data was preserved and is not active. Auto-saving is paused until you run Full reset.';
    }
    noteEl.textContent = msg;
    noteEl.hidden = !msg;
  }

  function renderInlineRenameForm(currentTitle, onSave, onCancel) {
    const form = document.createElement('form');
    form.className = 'lesson-inline-rename';
    const input = document.createElement('input');
    input.type = 'text';
    input.maxLength = 120;
    input.value = currentTitle;
    input.setAttribute('aria-label', 'Edit lesson title');
    const saveBtn = node('button', '', 'Save');
    saveBtn.type = 'submit';
    const cancelBtn = node('button', 'secondary', 'Cancel');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', onCancel);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      onSave(input.value);
    });
    const status = node('p', 'control-help', '');
    form.append(input, saveBtn, cancelBtn, status);
    requestAnimationFrame(() => input.focus());
    return { form, status };
  }

  function renderLessonDrawer(focusKey = null, errorOverride = '') {
    const workspace = getWorkspace();
    const lessonSourceUrls = getLessonSourceUrls();
    const stored = getStoredLessons();
    renderStorageNote(stored, errorOverride);
    const storedById = new Map((stored.records ?? []).map((r) => [r.id, r]));

    // 1. Base lessons (always kept)
    const baseCards = getLessonLibrary().map((record) => {
      const { entry } = record;
      const override = storedById.get(entry.id);
      const effectiveCandidate = override ? (stored.candidatesById.get(entry.id) ?? record.candidate) : record.candidate;
      const displayTitle = override?.title ?? entry.title;
      const sceneCount = effectiveCandidate?.summary?.sceneCount ?? entry.sceneCount;
      const card = node('article', 'lesson-entry-card');
      card.dataset.lessonId = entry.id;
      const heading = node('h4', '', displayTitle);
      const description = node('p', '', override ? 'Customized local copy of this base lesson. Default version can be restored anytime.' : entry.summary);
      const meta = node('div', 'lesson-entry-meta');
      if (override) {
        const label = effectiveCandidate?.lesson?.status === 'draft' ? 'Edited · [DRAFT]' : 'Edited';
        meta.append(node('span', 'lesson-status', label));
      } else if (entry.statusLabel) {
        meta.append(node('span', 'lesson-status', entry.statusLabel));
      }
      meta.append(node('span', '', `${sceneCount} scenes`));
      const resume = workspace.lesson.key === `checked:${entry.id}` && Boolean(workspace.lesson.token || workspace.mode === 'lesson');
      const actions = node('div', 'lesson-entry-actions');
      const action = node('button', '', resume ? 'Resume' : 'Start');
      action.type = 'button';
      action.dataset.startLesson = entry.id;
      action.dataset.focusKey = `start:checked:${entry.id}`;
      action.addEventListener('click', () => onOpenBaseLesson(entry.id, { resume }));
      actions.append(action);
      if (resume) {
        const restart = node('button', 'secondary', 'Start over');
        restart.type = 'button';
        restart.dataset.restartLesson = entry.id;
        restart.addEventListener('click', () => onOpenBaseLesson(entry.id, { resume: false }));
        actions.append(restart);
      }

      const renameBtn = makeIconButton(
        'lesson-row-icon-btn',
        `Rename ${displayTitle}`,
        'M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z',
      );
      renameBtn.dataset.focusKey = `rename:checked:${entry.id}`;
      renameBtn.addEventListener('click', () => {
        drawerRenameId = `checked:${entry.id}`;
        renderLessonDrawer();
      });
      actions.append(renameBtn);

      const dlBtn = makeIconButton(
        'lesson-row-icon-btn',
        `Download ${displayTitle} as Markdown`,
        'M12 3v12M7 10l5 5 5-5M5 20h14',
      );
      dlBtn.addEventListener('click', () => {
        const ok = triggerMarkdownDownload(override?.source ?? effectiveCandidate?.source ?? '', displayTitle);
        if (!ok) {
          const msg = 'Could not start Markdown download. Try again.';
          renderStorageNote(getStoredLessons(), msg);
          byId('announcer').textContent = msg;
        }
      });
      actions.append(dlBtn);

      if (override) {
        const resetBtn = makeIconButton(
          'lesson-row-icon-btn warn',
          `Reset ${displayTitle} to shipped default`,
          'M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5',
        );
        resetBtn.dataset.focusKey = `reset:${entry.id}`;
        resetBtn.addEventListener('click', () => {
          pendingDrawerConfirmKey = `reset:${entry.id}`;
          renderLessonDrawer(`confirm-cancel:reset:${entry.id}`);
        });
        actions.append(resetBtn);
      }

      card.append(heading, description, meta, actions);

      if (drawerRenameId === `checked:${entry.id}`) {
        const { form, status } = renderInlineRenameForm(
          displayTitle,
          (nextTitle) => {
            const res = onRenameLesson?.(`checked:${entry.id}`, nextTitle);
            if (res?.ok) {
              drawerRenameId = null;
              renderLessonDrawer(`start:checked:${entry.id}`);
            } else {
              status.textContent = res?.message || 'Could not rename lesson.';
            }
          },
          () => {
            drawerRenameId = null;
            renderLessonDrawer(`rename:checked:${entry.id}`);
          },
        );
        card.append(form);
      }

      if (pendingDrawerConfirmKey === `reset:${entry.id}`) {
        const confirmRow = node('div', 'lesson-inline-confirm');
        confirmRow.append(node('p', 'control-help', `Restore “${entry.title}” to its shipped default?`));
        const cancelBtn = node('button', 'secondary', 'Cancel');
        cancelBtn.type = 'button';
        cancelBtn.dataset.focusKey = `confirm-cancel:reset:${entry.id}`;
        cancelBtn.addEventListener('click', () => {
          pendingDrawerConfirmKey = null;
          renderLessonDrawer(`reset:${entry.id}`);
        });
        const okBtn = node('button', 'danger-action', 'Reset');
        okBtn.type = 'button';
        okBtn.addEventListener('click', () => {
          pendingDrawerConfirmKey = null;
          const res = onResetBaseLesson?.(entry.id);
          if (res && typeof res === 'object' && res.ok === false) {
            renderLessonDrawer(
              `reset:${entry.id}`,
              res.message || 'Could not reset this lesson in browser storage.',
            );
            return;
          }
          renderLessonDrawer(`start:checked:${entry.id}`);
        });
        confirmRow.append(cancelBtn, okBtn);
        card.append(confirmRow);
      }

      const links = node('div', 'lesson-entry-links');
      for (const [label, href] of [
        ['Original Markdown', lessonSourceUrls[`./lessons/${entry.id}.md`]],
        [`Prose: ${record.license}`, './LICENSE'],
        ['Review & citations', `https://github.com/brain-atlas/brain-atlas.github.io/blob/main/${record.review}`],
      ]) {
        links.append(createExternalLink(label, href));
      }
      card.append(links);
      const effectiveHosts = effectiveCandidate?.summary?.externalHosts ?? [];
      if (effectiveHosts.length) {
        card.append(node('p', '', `Opening permits image requests to ${effectiveHosts.join(', ')}. No referrer is sent.`));
        if (!override) {
          for (const image of record.media) card.append(node('p', '', `${image.id}: ${image.license}`));
        }
      }
      return card;
    });
    byId('premade-lessons')?.replaceChildren(...baseCards);

    // 2. Your lessons (auto-saved custom & AI lessons)
    const customContainer = byId('custom-lessons');
    if (customContainer) {
      const customRecords = (stored.records ?? []).filter((r) => r.kind === 'custom');
      if (customRecords.length === 0) {
        customContainer.replaceChildren(
          node('p', 'lesson-empty-note', 'No custom lessons yet. Save an AI exploration from Atlas or import a .md file below.'),
        );
      } else {
        const customCards = customRecords
          .slice()
          .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
          .map((record) => {
            const candidate = stored.candidatesById.get(record.id);
            const sceneCount = candidate?.summary?.sceneCount ?? 0;
            const card = node('article', 'lesson-entry-card');
            card.dataset.customLessonId = record.id;
            const heading = node('h4', '', record.title);
            const meta = node('div', 'lesson-entry-meta');
            meta.append(node('span', 'lesson-status', record.aiGenerated ? 'AI · [DRAFT]' : 'Custom'));
            meta.append(node('span', '', `${sceneCount} scene${sceneCount === 1 ? '' : 's'}`));
            const resume = workspace.lesson.key === `custom:${record.id}` && Boolean(workspace.lesson.token || workspace.mode === 'lesson');
            const actions = node('div', 'lesson-entry-actions');
            const startBtn = node('button', '', resume ? 'Resume' : 'Start');
            startBtn.type = 'button';
            startBtn.dataset.startCustomLesson = record.id;
            startBtn.dataset.focusKey = `start:custom:${record.id}`;
            startBtn.addEventListener('click', () => onOpenCustomLesson?.(record.id, { resume }));
            actions.append(startBtn);

            const renameBtn = makeIconButton(
              'lesson-row-icon-btn',
              `Rename ${record.title}`,
              'M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z',
            );
            renameBtn.dataset.focusKey = `rename:custom:${record.id}`;
            renameBtn.addEventListener('click', () => {
              drawerRenameId = `custom:${record.id}`;
              renderLessonDrawer();
            });
            actions.append(renameBtn);

            const dlBtn = makeIconButton(
              'lesson-row-icon-btn',
              `Download ${record.title} as Markdown`,
              'M12 3v12M7 10l5 5 5-5M5 20h14',
            );
            dlBtn.addEventListener('click', () => {
              const ok = triggerMarkdownDownload(record.source, record.title);
              if (!ok) {
                const msg = 'Could not start Markdown download. Try again.';
                renderStorageNote(getStoredLessons(), msg);
                byId('announcer').textContent = msg;
              }
            });
            actions.append(dlBtn);

            const delBtn = makeIconButton(
              'lesson-row-icon-btn danger',
              `Delete ${record.title}`,
              'M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14',
            );
            delBtn.dataset.focusKey = `delete:${record.id}`;
            delBtn.addEventListener('click', () => {
              pendingDrawerConfirmKey = `delete:${record.id}`;
              renderLessonDrawer(`confirm-cancel:delete:${record.id}`);
            });
            actions.append(delBtn);

            card.append(heading, meta, actions);
            const customHosts = candidate?.summary?.externalHosts ?? [];
            if (customHosts.length) {
              card.append(node('p', '', `Opening permits image requests to ${customHosts.join(', ')}. No referrer is sent.`));
            }

            if (drawerRenameId === `custom:${record.id}`) {
              const { form, status } = renderInlineRenameForm(
                record.title,
                (nextTitle) => {
                  const res = onRenameLesson?.(`custom:${record.id}`, nextTitle);
                  if (res?.ok) {
                    drawerRenameId = null;
                    renderLessonDrawer(`start:custom:${record.id}`);
                  } else {
                    status.textContent = res?.message || 'Could not rename lesson.';
                  }
                },
                () => {
                  drawerRenameId = null;
                  renderLessonDrawer(`rename:custom:${record.id}`);
                },
              );
              card.append(form);
            }

            if (pendingDrawerConfirmKey === `delete:${record.id}`) {
              const confirmRow = node('div', 'lesson-inline-confirm');
              confirmRow.append(node('p', 'control-help', `Delete “${record.title}” from this browser?`));
              const cancelBtn = node('button', 'secondary', 'Cancel');
              cancelBtn.type = 'button';
              cancelBtn.dataset.focusKey = `confirm-cancel:delete:${record.id}`;
              cancelBtn.addEventListener('click', () => {
                pendingDrawerConfirmKey = null;
                renderLessonDrawer(`delete:${record.id}`);
              });
              const okBtn = node('button', 'danger-action', 'Delete');
              okBtn.type = 'button';
              okBtn.addEventListener('click', () => {
                pendingDrawerConfirmKey = null;
                const res = onDeleteCustomLesson?.(record.id);
                if (res && typeof res === 'object' && res.ok === false) {
                  renderLessonDrawer(
                    `delete:${record.id}`,
                    res.message || 'Could not delete this lesson from browser storage.',
                  );
                  return;
                }
                renderLessonDrawer('__first_lesson__');
              });
              confirmRow.append(cancelBtn, okBtn);
              card.append(confirmRow);
            }
            return card;
          });
        customContainer.replaceChildren(...customCards);
      }
    }

    if (focusKey) {
      requestAnimationFrame(() => {
        const drawer = byId('lesson-drawer');
        if (!drawer?.open) return;
        const target = focusKey === '__first_lesson__'
          ? (drawer.querySelector('[data-start-lesson]') ?? byId('lesson-drawer-close'))
          : drawer.querySelector(`[data-focus-key="${focusKey}"]`);
        target?.focus?.({ preventScroll: true });
      });
    }
  }

  function openLessonActionsDialog() {
    const workspace = getWorkspace();
    if (!workspace.lesson?.candidate) return;
    const dialog = byId('lesson-actions-dialog');
    if (!dialog) return;
    onBeforeOpenDialog?.();
    if (!byId('fidelity-panel')?.hidden) onCloseFidelity?.();
    if (!byId('anatomy-inspector')?.hidden) onCloseAnatomy?.();
    if (byId('viewer-controls-dialog') && !byId('viewer-controls-dialog').hidden) onCloseViewerControls?.();

    const key = workspace.lesson.key ?? '';
    const isCustom = key.startsWith('custom:');
    const isBase = key.startsWith('checked:');
    const baseId = isBase ? key.slice('checked:'.length) : null;
    const customId = isCustom ? key.slice('custom:'.length) : null;
    const stored = getStoredLessons();
    const hasOverride = Boolean(baseId && (stored.records ?? []).some((r) => r.id === baseId && r.kind === 'override'));
    const currentTitle = workspace.lesson.candidate.lesson?.title ?? 'Lesson';

    byId('lesson-actions-context').textContent = isCustom
      ? (stored.records.find((r) => r.id === customId)?.aiGenerated ? 'AI draft lesson' : 'Custom lesson')
      : (hasOverride ? 'Edited base lesson' : 'Base lesson');
    byId('lesson-rename-input').value = currentTitle;
    byId('lesson-actions-status').textContent = '';

    const undoBtn = byId('lesson-actions-undo');
    if (undoBtn) {
      const canUndo = Boolean(canUndoLessonEdit?.());
      undoBtn.hidden = !canUndo;
      undoBtn.disabled = !canUndo;
      undoBtn.textContent = (typeof getLessonUndoLabel === 'function' ? getLessonUndoLabel() : '') || 'Undo last AI edit';
    }
    const resetBaseBtn = byId('lesson-actions-reset-base');
    if (resetBaseBtn) resetBaseBtn.hidden = !hasOverride;
    const deleteBtn = byId('lesson-actions-delete');
    if (deleteBtn) deleteBtn.hidden = !isCustom;
    pendingActionConfirm = null;
    byId('lesson-actions-confirm').hidden = true;

    dialog.hidden = false;
    if (!dialog.open) dialog.showModal();
    byId('lesson-rename-input').focus();
  }

  function closeLessonActionsDialog() {
    const dialog = byId('lesson-actions-dialog');
    if (!dialog) return;
    pendingActionConfirm = null;
    byId('lesson-actions-confirm').hidden = true;
    dialog.hidden = true;
    if (dialog.open) dialog.close();
  }

  function openImportDialog() {
    const phase = getWorkspace().phase;
    if (phase === 'switching' || phase === 'booting') return;
    const importDialog = byId('lesson-import-dialog');
    onBeforeOpenDialog?.();
    if (!byId('fidelity-panel')?.hidden) onCloseFidelity?.();
    if (!byId('anatomy-inspector')?.hidden) onCloseAnatomy?.();
    if (byId('viewer-controls-dialog') && !byId('viewer-controls-dialog').hidden) onCloseViewerControls?.();
    importCloseFocus = 'trigger';
    void ensureLessonRuntime().catch((error) => console.error('Lesson runtime load failed:', error));
    if (!importDialog.open) importDialog.showModal();
    byId('lesson-import-source').focus();
  }

  function setImportResultState(kind) {
    const result = byId('lesson-import-result');
    result.classList.toggle('is-error', kind === 'error');
    result.classList.toggle('is-valid', kind === 'valid');
    if (kind === 'error') result.setAttribute('role', 'alert');
    else result.removeAttribute('role');
    return result;
  }

  function renderImportMessage(message) {
    const result = setImportResultState('idle');
    if (result.dataset.message === message) return;
    result.dataset.message = message;
    result.replaceChildren(node('p', '', message));
  }

  function renderImportDiagnostics(diagnostics) {
    const result = setImportResultState('error');
    delete result.dataset.message;
    const heading = node('h3', '', diagnostics.length === 1 ? 'Lesson needs one correction' : `Lesson needs ${diagnostics.length} corrections`);
    const list = document.createElement('ol');
    list.className = 'import-diagnostics';
    for (const diagnostic of diagnostics) {
      const item = document.createElement('li');
      const location = diagnostic.line > 0
        ? `Line ${diagnostic.line}, column ${diagnostic.column}`
        : 'Lesson source';
      item.append(node('strong', '', `${location}: `), document.createTextNode(diagnostic.message));
      if (diagnostic.path) item.append(document.createTextNode(' '), node('code', '', diagnostic.path));
      list.append(item);
    }
    result.replaceChildren(heading, list);
  }

  function renderImportSummary(summary, attachedCount = lessonImportAttachedMap?.size ?? 0) {
    const result = setImportResultState('valid');
    delete result.dataset.message;
    const heading = node('h3', '', 'Lesson is ready to open & save');
    const details = document.createElement('dl');
    details.className = 'import-summary';
    const rows = [
      ['Title', summary.title],
      ['Status', summary.statusLabel ?? 'No lifecycle claim'],
      ['Scenes', String(summary.sceneCount)],
      ['Images', String(summary.imageCount)],
      ['Image hosts', summary.externalHosts.length ? summary.externalHosts.join(', ') : 'None'],
    ];
    for (const [label, value] of rows) details.append(node('dt', '', label), node('dd', '', value));
    const message = summary.externalHosts.length
      ? `Opening this lesson permits image requests to ${summary.externalHosts.join(', ')}. No referrer is sent.`
      : 'Opening this lesson makes no external image requests.';
    const children = [heading, details, node('p', '', message)];
    if (attachedCount > 0) {
      children.push(node(
        'p',
        'import-attached-note',
        `${attachedCount} local companion image${attachedCount === 1 ? '' : 's'} stay${attachedCount === 1 ? 's' : ''} memory-only in this tab; the lesson Markdown auto-saves without the image files.`,
      ));
    }
    result.replaceChildren(...children);
  }

  function invalidateImport(message = 'Changes have not been validated.') {
    importValidateSerial++;
    lessonImportCandidate = null;
    lessonImportAttachedMap = null;
    byId('lesson-import-open').disabled = true;
    byId('lesson-import-download').disabled = true;
    renderImportMessage(message);
  }

  function onAttachedAssetsChange() {
    const input = byId('lesson-import-assets');
    attachedAssetFiles = input?.files ? Array.from(input.files) : [];
    syncAttachedAssetsUi();
    invalidateImport('Validate the lesson before opening or downloading it.');
  }

  function clearAttachedAssets() {
    const input = byId('lesson-import-assets');
    if (input) input.value = '';
    attachedAssetFiles = [];
    syncAttachedAssetsUi();
    invalidateImport('Validate the lesson before opening or downloading it.');
  }

  async function loadImportFile() {
    const serial = ++importFileSerial;
    const file = byId('lesson-import-file').files?.[0];
    pendingFileReadSerial = 0;
    byId('lesson-import-validate').disabled = false;
    invalidateImport('Validate the lesson before opening or downloading it.');
    if (!file) return;
    if (!/\.md$/i.test(file.name)) {
      lessonImportCandidate = null;
      byId('lesson-import-open').disabled = true;
      byId('lesson-import-download').disabled = true;
      renderImportDiagnostics([{
        code: 'import.file.type',
        message: 'Choose a .md file. Other local file types are not opened.',
        line: 1,
        column: 1,
        path: '',
      }]);
      return;
    }
    if (file.size > MAX_LESSON_SOURCE_BYTES) {
      lessonImportCandidate = null;
      byId('lesson-import-open').disabled = true;
      byId('lesson-import-download').disabled = true;
      renderImportDiagnostics([{
        code: 'import.file.too-large',
        message: 'The selected file exceeds the 512 KiB local import limit and was not read.',
        line: 1,
        column: 1,
        path: '',
      }]);
      return;
    }
    pendingFileReadSerial = serial;
    byId('lesson-import-validate').disabled = true;
    invalidateImport(`Loading ${file.name}…`);
    try {
      const text = await file.text();
      if (serial !== importFileSerial) return;
      pendingFileReadSerial = 0;
      byId('lesson-import-validate').disabled = false;
      byId('lesson-import-source').value = text;
      invalidateImport(`${file.name} loaded. Validate the lesson before opening it.`);
    } catch (error) {
      if (serial !== importFileSerial) return;
      pendingFileReadSerial = 0;
      byId('lesson-import-validate').disabled = false;
      invalidateImport();
      renderImportDiagnostics([{
        code: 'import.file.read',
        message: `The selected file could not be read: ${error.message}`,
        line: 1,
        column: 1,
        path: '',
      }]);
    }
  }

  async function validateImportSource() {
    if (pendingFileReadSerial !== 0) {
      lessonImportCandidate = null;
      lessonImportAttachedMap = null;
      byId('lesson-import-open').disabled = true;
      byId('lesson-import-download').disabled = true;
      return;
    }
    const serial = ++importValidateSerial;
    let runtime;
    try {
      runtime = await ensureLessonRuntime();
    } catch (error) {
      if (serial !== importValidateSerial || pendingFileReadSerial !== 0) return;
      lessonImportCandidate = null;
      lessonImportAttachedMap = null;
      byId('lesson-import-open').disabled = true;
      byId('lesson-import-download').disabled = true;
      renderImportDiagnostics([{
        code: 'import.runtime.load',
        message: `Lesson validation could not be initialized: ${error.message}`,
        line: 0,
        column: 0,
        path: '',
      }]);
      return;
    }
    if (serial !== importValidateSerial || pendingFileReadSerial !== 0) return;

    const source = byId('lesson-import-source').value;
    const catalog = getCatalog();
    const assetDiagnostics = [];
    const validEntries = [];
    const filesSnapshot = [...attachedAssetFiles];

    for (const file of filesSnapshot) {
      const isSvg = /\.svg$/i.test(file.name);
      let svgText;
      let checkedSize = file.size;
      let entryKey = file;
      if (isSvg && file.size > 0 && file.size <= MAX_LESSON_SVG_BYTES) {
        try {
          const buffer = await file.arrayBuffer();
          if (serial !== importValidateSerial || pendingFileReadSerial !== 0) return;
          checkedSize = buffer.byteLength;
          svgText = decodeUtf8Strict(buffer);
        } catch (error) {
          if (serial !== importValidateSerial || pendingFileReadSerial !== 0) return;
          assetDiagnostics.push({
            code: 'import.asset.read',
            message: `Companion image "${file.name}" could not be read: ${error.message}`,
            line: 1,
            column: 1,
            path: '/visuals',
          });
          continue;
        }
        if (svgText === null) {
          assetDiagnostics.push({
            code: 'import.asset.unsafe-svg',
            message: `SVG image "${file.name}" must be valid UTF-8 without NUL bytes or UTF-16/UTF-32 encodings.`,
            line: 1,
            column: 1,
            path: '/visuals',
          });
          continue;
        }
      }
      const check = validateMediaFile({ name: file.name, size: checkedSize, svgText });
      if (!check.ok) {
        assetDiagnostics.push({
          code: check.code,
          message: check.message,
          line: 1,
          column: 1,
          path: '/visuals',
        });
        continue;
      }
      if (isSvg) {
        entryKey = new Blob([svgText], { type: 'image/svg+xml;charset=utf-8' });
      }
      validEntries.push({
        key: entryKey,
        name: file.name,
        relativePath: file.webkitRelativePath || '',
      });
    }

    const pre = runtime.validateLessonImport(source, catalog);
    if (!pre.ok) {
      lessonImportCandidate = null;
      lessonImportAttachedMap = null;
      byId('lesson-import-open').disabled = true;
      byId('lesson-import-download').disabled = true;
      renderImportDiagnostics([...pre.diagnostics, ...assetDiagnostics]);
      return;
    }

    const declaredAssets = pre.value.lesson.visuals
      .filter((visual) => typeof visual.asset === 'string')
      .map((visual) => visual.asset);
    const bundledAssets = resolveBundledAssets();
    const match = matchAttachedAssets(declaredAssets, validEntries);
    const ambiguousPaths = new Set();
    for (const item of match.ambiguous) {
      ambiguousPaths.add(item.assetPath);
      assetDiagnostics.push({
        code: 'import.asset.ambiguous',
        message: `Multiple attached files match "${item.assetPath}": ${item.candidates.map((c) => c.name).join(', ')}. Keep only the intended file.`,
        line: 1,
        column: 1,
        path: '/visuals',
      });
    }

    const availableAssets = new Set([...bundledAssets, ...match.matched.keys(), ...ambiguousPaths]);
    const result = runtime.validateLessonImport(source, catalog, {
      availableAssets,
      assetDiagnostics,
    });
    if (serial !== importValidateSerial || pendingFileReadSerial !== 0) return;
    if (result.ok) {
      lessonImportCandidate = result.value;
      lessonImportAttachedMap = new Map([...match.matched.entries()].map(([assetPath, entry]) => [assetPath, entry.key]));
      byId('lesson-import-open').disabled = false;
      byId('lesson-import-download').disabled = false;
      renderImportSummary(result.value.summary, lessonImportAttachedMap.size);
    } else {
      lessonImportCandidate = null;
      lessonImportAttachedMap = null;
      byId('lesson-import-open').disabled = true;
      byId('lesson-import-download').disabled = true;
      renderImportDiagnostics(result.diagnostics);
    }
  }

  function downloadValidatedImport() {
    if (!lessonImportCandidate) return;
    renderImportSummary(lessonImportCandidate.summary, lessonImportAttachedMap?.size ?? 0);
    const ok = triggerMarkdownDownload(lessonImportCandidate.source, lessonImportCandidate.summary.title);
    byId('lesson-import-result').append(
      node(
        'p',
        '',
        ok
          ? 'Download requested. Check your browser downloads; if no file appears, copy the Markdown and save it as lesson.md.'
          : 'Download could not start. Copy the Markdown and save it as lesson.md, or retry Download lesson.',
      ),
    );
  }

  function openValidatedImport() {
    if (!lessonImportCandidate || pendingFileReadSerial !== 0 || getWorkspace().phase === 'switching') return;
    const candidate = lessonImportCandidate;
    const attachedFiles = lessonImportAttachedMap ? new Map(lessonImportAttachedMap) : null;
    const outcome = onOpenLocalCandidate(candidate, attachedFiles);
    if (outcome === true || outcome?.ok === true) {
      importCloseFocus = 'none';
      byId('lesson-import-dialog').close();
      if (outcome && typeof outcome === 'object' && outcome.saved === false) {
        const msg = outcome.saveReason === 'limit'
          ? 'Lesson opened in this tab only: 20-lesson limit reached. Delete a saved lesson or download .md.'
          : outcome.saveReason === 'quota' || outcome.saveReason === 'size'
            ? 'Lesson opened in this tab only: browser storage limit reached. Download .md to keep a copy.'
            : outcome.saveReason === 'quarantined'
              ? 'Lesson opened in this tab only: unrecognized stored lesson data was preserved.'
              : 'Lesson opened in this tab only: browser storage is unavailable. Download .md to keep a copy.';
        byId('announcer').textContent = msg;
      }
      return;
    }
    byId('lesson-import-open').disabled = false;
    renderImportDiagnostics([{
      code: 'import.open.failed',
      message: outcome?.message || 'The lesson could not be opened. Retry opening or review the source and companion images.',
      line: 0,
      column: 0,
      path: '',
    }]);
  }

  function openUnsavedExitDialog() {
    exitDialogCloseFocus = 'close';
    onBeforeOpenDialog?.();
    const statusEl = byId('lesson-exit-status');
    if (statusEl) {
      statusEl.textContent = '';
      statusEl.hidden = true;
    }
    const dialog = byId('lesson-exit-dialog');
    if (!dialog.open) dialog.showModal();
    byId('lesson-exit-keep').focus();
  }

  function openFullResetDialog() {
    const dialog = byId('full-reset-dialog');
    if (!dialog) return;
    onBeforeOpenDialog?.();
    const checkbox = byId('full-reset-atlas-checkbox');
    if (checkbox) checkbox.checked = false;
    const confirmBtn = byId('full-reset-confirm');
    if (confirmBtn) confirmBtn.textContent = 'Reset lessons';
    const statusEl = byId('full-reset-status');
    if (statusEl) {
      statusEl.textContent = '';
      statusEl.hidden = true;
    }
    if (!dialog.open) dialog.showModal();
    byId('full-reset-cancel')?.focus();
  }

  function bind() {
    const importDialog = byId('lesson-import-dialog');
    byId('lesson-import-close').addEventListener('click', () => importDialog.close());
    byId('lesson-import-cancel').addEventListener('click', () => importDialog.close());
    byId('lesson-import-source').addEventListener('input', () => {
      importFileSerial++;
      pendingFileReadSerial = 0;
      byId('lesson-import-validate').disabled = false;
      invalidateImport();
    });
    byId('lesson-import-file').addEventListener('change', loadImportFile);
    byId('lesson-import-assets')?.addEventListener('change', onAttachedAssetsChange);
    byId('lesson-import-assets-clear')?.addEventListener('click', clearAttachedAssets);
    byId('lesson-import-validate').addEventListener('click', validateImportSource);
    byId('lesson-import-open').addEventListener('click', openValidatedImport);
    byId('lesson-import-download').addEventListener('click', downloadValidatedImport);
    importDialog.addEventListener('close', () => {
      const destination = importCloseFocus;
      importCloseFocus = 'trigger';
      if (destination === 'trigger') {
        byId('lessons-trigger')?.focus({ preventScroll: true });
      }
    });

    const drawer = byId('lesson-drawer');
    const drawerTrigger = byId('lessons-trigger');
    const downloadLink = byId('lesson-author-download');
    if (downloadLink) downloadLink.href = authorPackUrl;
    drawerTrigger.addEventListener('click', () => openLessonDrawer({ focusTarget: 'first-lesson' }));
    byId('lesson-author-copy')?.addEventListener('click', copyAuthorPrompt);
    byId('lesson-drawer-close').addEventListener('click', () => drawer.close());
    byId('lesson-drawer-open-local').addEventListener('click', () => {
      drawer.close();
      requestAnimationFrame(openImportDialog);
    });
    byId('lessons-full-reset-trigger')?.addEventListener('click', openFullResetDialog);
    drawer.addEventListener('close', () => {
      clearAuthorPromptStatus();
      pendingDrawerConfirmKey = null;
      drawerRenameId = null;
      if (document.activeElement === document.body) {
        drawerTrigger.focus({ preventScroll: true });
      }
    });

    // Lesson options dialog (⋯)
    byId('lesson-actions-trigger')?.addEventListener('click', openLessonActionsDialog);
    byId('lesson-actions-close')?.addEventListener('click', closeLessonActionsDialog);
    byId('lesson-actions-dialog')?.addEventListener('cancel', (event) => {
      event.preventDefault();
      closeLessonActionsDialog();
    });
    byId('lesson-rename-form')?.addEventListener('submit', (event) => {
      event.preventDefault();
      const key = getWorkspace().lesson.key;
      if (!key) return;
      const res = onRenameLesson?.(key, byId('lesson-rename-input').value);
      if (res?.ok) {
        byId('lesson-actions-status').textContent = `Title saved: “${res.title}”.`;
        renderLessonDrawer();
      } else {
        byId('lesson-actions-status').textContent = res?.message || 'Could not save title.';
      }
    });
    byId('lesson-actions-undo')?.addEventListener('click', () => {
      const res = onUndoLessonEdit?.();
      if (res?.ok) {
        closeLessonActionsDialog();
      } else {
        byId('lesson-actions-status').textContent = res?.message || 'Nothing to undo.';
      }
    });
    byId('lesson-actions-download')?.addEventListener('click', () => {
      const payload = getActiveLessonDownload?.();
      if (!payload?.source) return;
      const ok = triggerMarkdownDownload(payload.source, payload.title);
      byId('lesson-actions-status').textContent = ok
        ? 'Download requested.'
        : 'Could not start Markdown download. Try again.';
    });
    byId('lesson-actions-reset-base')?.addEventListener('click', () => {
      const key = getWorkspace().lesson.key ?? '';
      if (!key.startsWith('checked:')) return;
      pendingActionConfirm = 'reset-base';
      byId('lesson-actions-confirm-text').textContent = 'Restore this base lesson to its shipped default? Your edits will be removed.';
      byId('lesson-actions-confirm').hidden = false;
      byId('lesson-actions-confirm-cancel').focus();
    });
    byId('lesson-actions-delete')?.addEventListener('click', () => {
      const key = getWorkspace().lesson.key ?? '';
      if (!key.startsWith('custom:')) return;
      pendingActionConfirm = 'delete-custom';
      byId('lesson-actions-confirm-text').textContent = 'Delete this custom lesson from this browser?';
      byId('lesson-actions-confirm').hidden = false;
      byId('lesson-actions-confirm-cancel').focus();
    });
    byId('lesson-actions-confirm-cancel')?.addEventListener('click', () => {
      pendingActionConfirm = null;
      byId('lesson-actions-confirm').hidden = true;
    });
    byId('lesson-actions-confirm-ok')?.addEventListener('click', () => {
      const key = getWorkspace().lesson.key ?? '';
      const mode = pendingActionConfirm;
      pendingActionConfirm = null;
      byId('lesson-actions-confirm').hidden = true;
      let res = null;
      if (mode === 'reset-base' && key.startsWith('checked:')) {
        res = onResetBaseLesson?.(key.slice('checked:'.length));
      } else if (mode === 'delete-custom' && key.startsWith('custom:')) {
        res = onDeleteCustomLesson?.(key.slice('custom:'.length));
      }
      if (res && typeof res === 'object' && res.ok === false) {
        byId('lesson-actions-status').textContent = res.message || 'Could not update browser storage.';
        return;
      }
      closeLessonActionsDialog();
    });

    // Full reset confirmation dialog
    const fullResetDialog = byId('full-reset-dialog');
    const fullResetCheckbox = byId('full-reset-atlas-checkbox');
    const fullResetConfirm = byId('full-reset-confirm');
    fullResetCheckbox?.addEventListener('change', () => {
      if (fullResetConfirm) {
        fullResetConfirm.textContent = fullResetCheckbox.checked ? 'Reset lessons & Atlas' : 'Reset lessons';
      }
    });
    byId('full-reset-cancel')?.addEventListener('click', () => fullResetDialog?.close());
    fullResetConfirm?.addEventListener('click', () => {
      const includeAtlas = Boolean(fullResetCheckbox?.checked);
      const res = onFullReset?.({ includeAtlas });
      if (res && typeof res === 'object' && res.ok === false) {
        const statusEl = byId('full-reset-status');
        if (statusEl) {
          statusEl.textContent = res.message || 'Could not reset browser storage.';
          statusEl.hidden = false;
        }
        return;
      }
      fullResetDialog?.close();
      if (drawer.open) drawer.close();
    });

    // Safety fallback dialog when localStorage is unavailable
    const exitDialog = byId('lesson-exit-dialog');
    byId('lesson-exit-keep').addEventListener('click', () => exitDialog.close());
    byId('lesson-exit-download')?.addEventListener('click', () => {
      const payload = getActiveLessonDownload?.();
      if (!payload?.source) return;
      const ok = triggerMarkdownDownload(payload.source, payload.title);
      const statusEl = byId('lesson-exit-status');
      if (statusEl) {
        statusEl.textContent = ok
          ? 'Download requested.'
          : 'Could not start Markdown download. Keep the lesson open and try again.';
        statusEl.hidden = false;
      }
    });
    byId('lesson-exit-confirm').addEventListener('click', () => {
      exitDialogCloseFocus = 'none';
      exitDialog.close();
      onCloseActiveLesson?.({ force: true });
    });
    exitDialog.addEventListener('close', () => {
      const destination = exitDialogCloseFocus;
      exitDialogCloseFocus = 'close';
      if (destination === 'close') {
        requestAnimationFrame(() => byId('lesson-close-btn')?.focus({ preventScroll: true }));
      }
    });
  }

  return {
    bind,
    openLessonDrawer,
    openImportDialog,
    openUnsavedExitDialog,
    renderLessonDrawer,
    closeAll({ restoreFocus = false } = {}) {
      if (byId('lesson-drawer').open) byId('lesson-drawer').close();
      closeLessonActionsDialog();
      if (byId('full-reset-dialog')?.open) byId('full-reset-dialog').close();
      if (byId('lesson-import-dialog').open) {
        if (!restoreFocus) importCloseFocus = 'none';
        byId('lesson-import-dialog').close();
      }
      if (byId('lesson-exit-dialog').open) {
        if (!restoreFocus) exitDialogCloseFocus = 'none';
        byId('lesson-exit-dialog').close();
      }
    },
  };
}
