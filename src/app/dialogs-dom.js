import authorPackUrl from '../../docs/LLM_LESSON_AUTHOR_PACK.md?url';
import { MAX_LESSON_SOURCE_BYTES } from '../ui/lesson-runtime-catalog.js';
import { buildLlmLessonPrompt } from '../ui/lesson-author-prompt.js';
import {
  MAX_LESSON_SVG_BYTES,
  decodeUtf8Strict,
  matchAttachedAssets,
  validateMediaFile,
} from '../ui/lesson-media-safety.js';
import { byId, createExternalLink, node } from './dom.js';

export function createDialogsController({
  getWorkspace,
  getCatalog,
  getLessonLibrary,
  getBundledAssets = null,
  getLessonSourceUrls,
  ensureLessonRuntime,
  onOpenCheckedLesson,
  onOpenLocalCandidate,
  onExitLessonSession,
  onCloseFidelity,
  onCloseAnatomy,
  onLessonError,
}) {
  let lessonImportCandidate = null;
  let lessonImportAttachedMap = null;
  let attachedAssetFiles = [];
  let importCloseFocus = 'trigger';
  let exitDialogCloseFocus = 'exit';
  let importFileSerial = 0;
  let pendingFileReadSerial = 0;
  let importValidateSerial = 0;
  let cachedAuthorPackText = null;
  let authorPackPromise = null;
  let authorCopySerial = 0;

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
      if (serial !== authorCopySerial) return;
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
    if (!navigator.clipboard?.writeText) {
      showFallback();
      return;
    }
    try {
      await navigator.clipboard.writeText(promptText);
      if (serial !== authorCopySerial) return;
      status.replaceChildren(document.createTextNode(`Starter prompt and live anatomy catalog copied (${sizeKb} KB). Paste into your LLM, then paste the Markdown into Open lesson.`));
      status.hidden = false;
    } catch {
      showFallback();
    }
  }

  async function openLessonDrawer({ focusTarget = 'first-lesson' } = {}) {
    const drawer = byId('lesson-drawer');
    const workspace = getWorkspace();
    if (workspace.mode !== 'atlas' || workspace.phase === 'switching' || workspace.phase === 'booting') return;
    try {
      await ensureLessonRuntime();
    } catch (error) {
      onLessonError(error);
      return;
    }
    if (getWorkspace().mode !== 'atlas' || getWorkspace().phase === 'switching' || getWorkspace().phase === 'booting') return;
    if (!byId('fidelity-panel').hidden) onCloseFidelity();
    if (!byId('anatomy-inspector').hidden) onCloseAnatomy?.();
    renderLessonDrawer();
    void ensureAuthorPack().catch(() => {});
    if (!drawer.open) drawer.showModal();
    requestAnimationFrame(() => {
      if (focusTarget === 'make-lesson') {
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

  function renderLessonDrawer() {
    const workspace = getWorkspace();
    const lessonSourceUrls = getLessonSourceUrls();
    const cards = getLessonLibrary().map((record) => {
      const { entry } = record;
      const card = node('article', 'lesson-entry-card');
      card.dataset.lessonId = entry.id;
      const heading = node('h4', '', entry.title);
      const description = node('p', '', entry.summary);
      const meta = node('div', 'lesson-entry-meta');
      if (entry.statusLabel) meta.append(node('span', 'lesson-status', entry.statusLabel));
      meta.append(node('span', '', `${entry.sceneCount} scenes`));
      const resume = workspace.lesson.key === `checked:${entry.id}` && workspace.lesson.token;
      const actions = node('div', 'lesson-entry-actions');
      const action = node('button', '', resume ? 'Resume lesson' : 'Start lesson');
      action.type = 'button';
      action.dataset.startLesson = entry.id;
      action.addEventListener('click', () => onOpenCheckedLesson(entry.id, { resume: Boolean(resume) }));
      actions.append(action);
      if (resume) {
        const restart = node('button', 'secondary', 'Start over');
        restart.type = 'button';
        restart.dataset.restartLesson = entry.id;
        restart.addEventListener('click', () => onOpenCheckedLesson(entry.id, { resume: false }));
        actions.append(restart);
      }
      const links = node('div', 'lesson-entry-links');
      for (const [label, href] of [
        ['Lesson Markdown', lessonSourceUrls[`./lessons/${entry.id}.md`]],
        [`Prose: ${record.license}`, './LICENSE'],
        ['Review & citations', `https://github.com/brain-atlas/brain-atlas.github.io/blob/main/${record.review}`],
      ]) {
        links.append(createExternalLink(label, href));
      }
      card.append(heading, description, meta, actions, links);
      if (record.candidate.summary.externalHosts.length) {
        card.append(node('p', '', `Opening permits image requests to ${record.candidate.summary.externalHosts.join(', ')}. No referrer is sent.`));
        for (const image of record.media) card.append(node('p', '', `${image.id}: ${image.license}`));
      }
      return card;
    });
    byId('premade-lessons').replaceChildren(...cards);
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
    const heading = node('h3', '', 'Lesson is ready to open');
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
        `${attachedCount} local companion image${attachedCount === 1 ? '' : 's'} stay${attachedCount === 1 ? 's' : ''} memory-only in this tab; Download lesson saves lesson.md only and reload discards attached files.`,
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
    const link = document.createElement('a');
    let url;
    renderImportSummary(lessonImportCandidate.summary, lessonImportAttachedMap?.size ?? 0);
    try {
      url = URL.createObjectURL(new Blob([lessonImportCandidate.source], { type: 'text/markdown;charset=utf-8' }));
      link.href = url;
      link.download = 'lesson.md';
      document.body.append(link);
      link.click();
      byId('lesson-import-result').append(node('p', '', 'Download requested. Check your browser downloads; if no file appears, copy the Markdown and save it as lesson.md.'));
    } catch {
      byId('lesson-import-result').append(node('p', '', 'Download could not start. Copy the Markdown and save it as lesson.md, or retry Download lesson.'));
    } finally {
      link.remove();
      if (url) setTimeout(() => URL.revokeObjectURL(url), 60_000);
    }
  }

  function openValidatedImport() {
    if (!lessonImportCandidate || pendingFileReadSerial !== 0 || getWorkspace().phase === 'switching') return;
    const candidate = lessonImportCandidate;
    const attachedFiles = lessonImportAttachedMap ? new Map(lessonImportAttachedMap) : null;
    const outcome = onOpenLocalCandidate(candidate, attachedFiles);
    if (outcome === true || outcome?.ok === true) {
      importCloseFocus = 'none';
      byId('lesson-import-dialog').close();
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

  function requestLessonExit() {
    if (getWorkspace().lesson.sourceKind !== 'local') {
      onExitLessonSession();
      return;
    }
    exitDialogCloseFocus = 'exit';
    const dialog = byId('lesson-exit-dialog');
    if (!dialog.open) dialog.showModal();
    byId('lesson-exit-keep').focus();
  }

  function bind() {
    const importDialog = byId('lesson-import-dialog');
    const importTrigger = byId('lesson-import-trigger');
    importTrigger.addEventListener('click', () => {
      const phase = getWorkspace().phase;
      if (phase === 'switching' || phase === 'booting') return;
      if (!byId('fidelity-panel').hidden) onCloseFidelity();
      if (!byId('anatomy-inspector').hidden) onCloseAnatomy?.();
      importCloseFocus = 'trigger';
      void ensureLessonRuntime().catch((error) => console.error('Lesson runtime load failed:', error));
      if (!importDialog.open) importDialog.showModal();
      byId('lesson-import-source').focus();
    });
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
        const target = importTrigger.getClientRects().length
          ? importTrigger
          : (byId('lessons-trigger').getClientRects().length ? byId('lessons-trigger') : byId('back-to-atlas'));
        target?.focus({ preventScroll: true });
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
      requestAnimationFrame(() => byId('lesson-import-trigger').click());
    });
    drawer.addEventListener('close', () => {
      clearAuthorPromptStatus();
      if (getWorkspace().mode === 'atlas' && document.activeElement === document.body) {
        drawerTrigger.focus({ preventScroll: true });
      }
    });

    const exitDialog = byId('lesson-exit-dialog');
    byId('exit-lesson').addEventListener('click', requestLessonExit);
    byId('lesson-exit-keep').addEventListener('click', () => exitDialog.close());
    byId('lesson-exit-confirm').addEventListener('click', () => {
      exitDialogCloseFocus = 'none';
      exitDialog.close();
      onExitLessonSession();
    });
    exitDialog.addEventListener('close', () => {
      const destination = exitDialogCloseFocus;
      exitDialogCloseFocus = 'exit';
      if (destination === 'exit' && !byId('lesson-session-actions').hidden) {
        requestAnimationFrame(() => byId('exit-lesson').focus({ preventScroll: true }));
      }
    });
  }

  return {
    bind,
    openLessonDrawer,
    renderLessonDrawer,
    closeAll({ restoreFocus = false } = {}) {
      if (byId('lesson-drawer').open) byId('lesson-drawer').close();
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
