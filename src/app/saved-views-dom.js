import { SAVED_VIEWS_KEY, changeSavedViews, readSavedViews, writeSavedViews } from '../ui/atlas-saved-views.js';
import { captureAtlasSnapshot } from '../ui/workspace-session.js';
import { byId, node } from './dom.js';

export function createSavedViewsController({
  getCatalog,
  canUseSavedViews,
  getExploreSnapshot,
  getRendererAdapter,
  applyGlobalAtlasSnapshot,
  isViewSynchronized = () => true,
  captureCurrentSnapshot = null,
}) {
  let savedViews = [];
  let savedViewsUnsaved = false;
  let pendingViewDeletion = null;
  let showingUncertainSaveNotice = false;

  function notice(message) {
    byId('saved-views-status').textContent = `${message}${savedViewsUnsaved
      ? ' Changes are available in this session only; this browser could not save them. Reload may restore older views.'
      : ''}`;
  }

  function cancelDeletion(restoreFocus = true) {
    const wasPending = pendingViewDeletion !== null;
    pendingViewDeletion = null;
    byId('saved-view-confirmation').hidden = true;
    if (wasPending && restoreFocus) byId('saved-view-delete').focus();
  }

  function render(selected = byId('saved-view-select').value) {
    const select = byId('saved-view-select');
    select.replaceChildren();
    if (savedViews.length === 0) {
      const option = node('option', '', 'No saved views');
      option.value = '';
      select.append(option);
    }
    for (const view of savedViews) {
      const option = node('option', '', view.name);
      option.value = view.name;
      select.append(option);
    }
    select.value = savedViews.some((view) => view.name === selected) ? selected : savedViews[0]?.name ?? '';
    select.disabled = savedViews.length === 0;
    for (const id of ['saved-view-restore', 'saved-view-rename', 'saved-view-delete']) {
      byId(id).disabled = savedViews.length === 0;
    }
  }

  function mutate(action) {
    if (!canUseSavedViews()) return;
    const catalog = getCatalog();
    try {
      const next = changeSavedViews(savedViews, action, catalog);
      savedViewsUnsaved = writeSavedViews(() => window.localStorage, next, catalog) !== 'saved';
      savedViews = next;
      cancelDeletion(false);
      const selected = action.type === 'rename' ? action.nextName.trim().normalize('NFC') : action.name.trim().normalize('NFC');
      render(selected);
      byId('saved-view-name').removeAttribute('aria-invalid');
      byId('saved-view-name').value = byId('saved-view-select').value;
      const verb = action.type === 'save' ? 'Saved' : action.type === 'rename' ? 'Renamed to' : 'Deleted';
      showingUncertainSaveNotice = false;
      notice(`${verb} “${selected}”.`);
      if (action.type === 'delete') {
        byId(savedViews.length ? 'saved-view-select' : 'saved-view-name').focus();
      }
    } catch (error) {
      notice(error.message);
      byId('saved-view-name').setAttribute('aria-invalid', 'true');
      byId('saved-view-name').focus();
    }
  }

  function bind() {
    const stored = readSavedViews(() => window.localStorage, getCatalog());
    savedViews = stored.views;
    savedViewsUnsaved = stored.status === 'unavailable';
    render();
    notice(stored.status === 'discarded'
      ? 'Saved views could not be restored. Incompatible or invalid views were discarded.'
      : 'Named views stay unchanged until you rename or delete them.');

    byId('saved-view-name').addEventListener('input', () => {
      byId('saved-view-name').removeAttribute('aria-invalid');
      cancelDeletion(false);
    });
    byId('saved-view-select').addEventListener('change', () => {
      cancelDeletion(false);
      byId('saved-view-name').value = byId('saved-view-select').value;
      byId('saved-view-name').removeAttribute('aria-invalid');
    });
    byId('saved-view-save').addEventListener('click', () => {
      if (!canUseSavedViews()) return;
      if (!isViewSynchronized()) {
        notice('Saving a new named view is paused because the 3D view could not be confirmed after an error. Existing saved views are unchanged. Restore a saved view, adjust a Viewer control, or use Reset Atlas to resynchronize.');
        showingUncertainSaveNotice = true;
        return;
      }
      try {
        const snapshot = typeof captureCurrentSnapshot === 'function'
          ? captureCurrentSnapshot()
          : captureAtlasSnapshot(
            getExploreSnapshot(),
            getRendererAdapter().captureRenderedCamera(),
            getCatalog(),
          );
        mutate({ type: 'save', name: byId('saved-view-name').value, snapshot });
      } catch {
        notice('The current Atlas view could not be captured. Existing saved views are unchanged.');
      }
    });
    byId('saved-view-restore').addEventListener('click', () => {
      if (!canUseSavedViews()) return;
      const view = savedViews.find((candidate) => candidate.name === byId('saved-view-select').value);
      if (!view) return;
      cancelDeletion(false);
      if (applyGlobalAtlasSnapshot(view.snapshot, false, `Restored “${view.name}”.`)) {
        notice(`Restored “${view.name}”. Current Atlas settings now use this view.`);
      }
    });
    byId('saved-view-rename').addEventListener('click', () => mutate({
      type: 'rename',
      name: byId('saved-view-select').value,
      nextName: byId('saved-view-name').value,
    }));
    byId('saved-view-delete').addEventListener('click', () => {
      if (!canUseSavedViews() || !byId('saved-view-select').value) return;
      pendingViewDeletion = byId('saved-view-select').value;
      byId('saved-view-delete-question').textContent = `Delete “${pendingViewDeletion}”? This removes the named view, not the current Atlas settings.`;
      byId('saved-view-confirmation').hidden = false;
      byId('saved-view-cancel').focus();
    });
    byId('saved-view-cancel').addEventListener('click', () => cancelDeletion());
    byId('saved-view-confirm').addEventListener('click', () => {
      if (pendingViewDeletion !== null) mutate({ type: 'delete', name: pendingViewDeletion });
    });
    byId('saved-view-confirmation').addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        cancelDeletion();
      }
    });
  }

  function syncAvailability(available, { preservePendingDeletion = false } = {}) {
    const synchronized = Boolean(isViewSynchronized());
    byId('saved-views-controls').hidden = !available;
    byId('saved-view-save').disabled = !available || !synchronized;
    for (const id of ['saved-view-restore', 'saved-view-rename', 'saved-view-delete']) {
      byId(id).disabled = !available || savedViews.length === 0;
    }
    if (available && !synchronized) {
      notice('Saving a new named view is paused because the 3D view could not be confirmed after an error. Restore a saved view, adjust a Viewer control, or use Reset Atlas to resynchronize.');
      showingUncertainSaveNotice = true;
    } else if (available && synchronized && showingUncertainSaveNotice) {
      notice('Named views stay unchanged until you rename or delete them.');
      showingUncertainSaveNotice = false;
    }
    if (!available || !preservePendingDeletion) {
      cancelDeletion(false);
    }
  }

  function clearAll() {
    try {
      window.localStorage.removeItem(SAVED_VIEWS_KEY);
      savedViewsUnsaved = false;
    } catch {
      savedViewsUnsaved = true;
      notice('Could not clear saved views in browser storage. Existing saved views were kept.');
      return { ok: false, reason: 'unavailable' };
    }
    savedViews = [];
    pendingViewDeletion = null;
    showingUncertainSaveNotice = false;
    byId('saved-view-confirmation').hidden = true;
    render('');
    notice('Saved views cleared.');
    return { ok: true };
  }

  return { bind, syncAvailability, clearAll };
}
