import { MAX_LESSON_SOURCE_BYTES } from '../ui/lesson-runtime-catalog.js';
import { byId, createExternalLink, node } from './dom.js';

export function createDialogsController({
  getWorkspace,
  getCatalog,
  getLessonLibrary,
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
  let importCloseFocus = 'trigger';
  let exitDialogCloseFocus = 'exit';
  let importFileSerial = 0;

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

  function renderImportSummary(summary) {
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
    result.replaceChildren(heading, details, node('p', '', message));
  }

  function invalidateImport(message = 'Changes have not been validated.') {
    lessonImportCandidate = null;
    byId('lesson-import-open').disabled = true;
    byId('lesson-import-download').disabled = true;
    renderImportMessage(message);
  }

  async function loadImportFile() {
    const serial = ++importFileSerial;
    const file = byId('lesson-import-file').files?.[0];
    invalidateImport('Validate the lesson before opening or downloading it.');
    if (!file) return;
    if (!/\.md$/i.test(file.name)) {
      lessonImportCandidate = null;
      byId('lesson-import-open').disabled = true;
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
      renderImportDiagnostics([{
        code: 'import.file.too-large',
        message: 'The selected file exceeds the 512 KiB local import limit and was not read.',
        line: 1,
        column: 1,
        path: '',
      }]);
      return;
    }
    try {
      const text = await file.text();
      if (serial !== importFileSerial) return;
      byId('lesson-import-source').value = text;
      invalidateImport(`${file.name} loaded. Validate the lesson before opening it.`);
    } catch (error) {
      if (serial !== importFileSerial) return;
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
    let runtime;
    try {
      runtime = await ensureLessonRuntime();
    } catch (error) {
      lessonImportCandidate = null;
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
    const result = runtime.validateLessonImport(byId('lesson-import-source').value, getCatalog());
    lessonImportCandidate = result.ok ? result.value : null;
    byId('lesson-import-open').disabled = !result.ok;
    byId('lesson-import-download').disabled = !result.ok;
    if (result.ok) renderImportSummary(result.value.summary);
    else renderImportDiagnostics(result.diagnostics);
  }

  function downloadValidatedImport() {
    if (!lessonImportCandidate) return;
    const link = document.createElement('a');
    let url;
    renderImportSummary(lessonImportCandidate.summary);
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
    if (!lessonImportCandidate || getWorkspace().phase === 'switching') return;
    const candidate = lessonImportCandidate;
    importCloseFocus = 'none';
    byId('lesson-import-dialog').close();
    onOpenLocalCandidate(candidate);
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
      invalidateImport();
    });
    byId('lesson-import-file').addEventListener('change', loadImportFile);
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
    drawerTrigger.addEventListener('click', async () => {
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
      if (!drawer.open) drawer.showModal();
      requestAnimationFrame(() => {
        drawer.querySelector('[data-start-lesson]')?.focus();
      });
    });
    byId('lesson-drawer-close').addEventListener('click', () => drawer.close());
    byId('lesson-drawer-open-local').addEventListener('click', () => {
      drawer.close();
      requestAnimationFrame(() => byId('lesson-import-trigger').click());
    });
    drawer.addEventListener('close', () => {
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
