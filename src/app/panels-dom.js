import {
  applyAnatomySelectionIntent,
  availableInspectableIds,
  availablePickableAnatomyIds,
  createAnatomyCatalogViewModel,
  createAnatomyDetailViewModel,
  createAnatomySelectionState,
  createEntityAtlasDetailViewModel,
} from '../ui/anatomy-inspector.js';
import { exploreFidelityIds } from '../ui/explore-session.js';
import { createFidelityViewModel } from '../ui/fidelity-view-model.js';
import { byId, createExternalLink, node } from './dom.js';

function addLabeledStatus(container, label, values, kind) {
  const group = node('div', `fidelity-status fidelity-status-${kind}`);
  group.append(node('span', 'fidelity-status-label', label));
  for (const value of values) group.append(node('span', 'status-chip', value));
  container.append(group);
}

function appendTextList(container, heading, values) {
  if (!values.length) return;
  const section = node('section', 'fidelity-list');
  section.append(node('h4', '', heading));
  const list = document.createElement('ul');
  for (const value of values) list.append(node('li', '', typeof value === 'string' ? value : value.summary));
  section.append(list);
  container.append(section);
}

function appendLinks(container, heading, links) {
  if (!links.length) return;
  const section = node('section', 'fidelity-list');
  section.append(node('h4', '', heading));
  const list = document.createElement('ul');
  for (const link of links) {
    const item = document.createElement('li');
    item.append(createExternalLink(link.label, link.url));
    list.append(item);
  }
  section.append(list);
  container.append(section);
}

function titleCaseStatus(value) {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function appendInspectorLinks(container, heading, links, className) {
  if (!links.length) return;
  const section = node('section', `anatomy-inspector-section ${className}`);
  section.append(node('h3', '', heading));
  const list = document.createElement('ul');
  for (const link of links) {
    const item = document.createElement('li');
    item.append(createExternalLink(link.label, link.url));
    list.append(item);
  }
  section.append(list);
  container.append(section);
}

function openDialogSurface(dialog, modal) {
  dialog.hidden = false;
  if (modal) {
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    if (dialog.open) dialog.close();
    dialog.showModal();
  } else {
    dialog.removeAttribute('role');
    dialog.removeAttribute('aria-modal');
    if (dialog.open) dialog.close();
    dialog.show();
  }
}

function closeDialogSurface(dialog) {
  dialog.hidden = true;
  if (dialog.open) dialog.close();
  dialog.removeAttribute('role');
  dialog.removeAttribute('aria-modal');
}

export function createPanelsController({
  pageScroll,
  compactDisclosureQuery,
  getCatalog,
  getRegionGuides = () => null,
  getRendererAdapter,
  isRendererUnavailable,
  isExploreActive,
  getActivePresentationScene,
  getActiveEntityNote = () => null,
  onBeforeOpenPanel = null,
}) {
  const pageLockOwners = new Map();
  let pageLockScrollTop = null;
  let anatomySelection = createAnatomySelectionState();
  let anatomyAvailableIds = [];
  let anatomyPickableIds = [];
  let anatomySnapshot = null;
  let anatomyAvailabilityKey = '';
  let anatomyInvoker = null;
  let anatomyPoolEntities = null;
  let anatomyPoolInspectables = null;
  let anatomyPoolGuides = null;
  let anatomyRenderedIds = [];
  const anatomyOptionNodes = new Map();
  let exploreFidelityKey = null;

  const isCompactDisclosure = () => compactDisclosureQuery.matches;

  function lockPageScroll(owner, { skipIfExplore = false } = {}) {
    if (pageLockOwners.has(owner)) return;
    if (skipIfExplore && isExploreActive()) return;
    const savedScrollTop = pageScroll.scrollTop;
    if (pageLockOwners.size === 0) {
      pageLockScrollTop = savedScrollTop;
      pageScroll.style.overflowY = 'hidden';
    }
    pageLockOwners.set(owner, savedScrollTop);
  }

  function unlockPageScroll(owner) {
    if (!pageLockOwners.has(owner)) return;
    const ownerScrollTop = pageLockOwners.get(owner);
    pageLockOwners.delete(owner);
    let restored = false;
    if (pageLockOwners.size === 0 && pageLockScrollTop !== null) {
      const restoreTop = pageLockScrollTop;
      pageLockScrollTop = null;
      pageScroll.style.removeProperty('overflow-y');
      pageScroll.scrollTo({ top: restoreTop, behavior: 'instant' });
      restored = restoreTop === ownerScrollTop;
    }
    if (!restored && ownerScrollTop !== null && !isExploreActive()) {
      pageScroll.scrollTo({ top: ownerScrollTop, behavior: 'instant' });
    }
  }

  // ---- Anatomy inspector ---------------------------------------------------
  function provenanceSummaryLabel(model) {
    const hints = ['schematic', 'mirrored'].filter((status) => model.geometry.statuses.includes(status));
    return hints.length
      ? `Representation (${hints.join(', ')}), limits & sources`
      : 'Representation, limits & sources';
  }

  function createLessonNoteSection(note) {
    const noteSection = node('section', 'anatomy-inspector-section anatomy-inspector-lesson-note');
    noteSection.append(node('h3', '', 'In this lesson'), node('p', '', note));
    return noteSection;
  }

  function resolveActiveLessonNote(id) {
    const catalog = getCatalog();
    const ownerEntityId = Object.hasOwn(catalog.inspectablesById, id)
      ? catalog.inspectablesById[id]?.entity ?? null
      : (Object.hasOwn(catalog.entitiesById, id) ? id : null);
    const raw = getActiveEntityNote?.(id, ownerEntityId) ?? null;
    return typeof raw === 'string' && raw.trim() ? raw.trim() : null;
  }

  function syncOpenAnatomyNote() {
    const id = anatomySelection.detailsId;
    const panel = byId('anatomy-inspector');
    if (!id || panel.hidden) return;
    const content = byId('anatomy-inspector-content');
    const nextNote = resolveActiveLessonNote(id);
    const existing = content.querySelector('.anatomy-inspector-lesson-note');
    const currentText = existing?.querySelector('p')?.textContent ?? null;
    if (nextNote === currentText) return;
    if (!nextNote) {
      existing?.remove();
    } else if (existing) {
      existing.querySelector('p').textContent = nextNote;
    } else {
      content.prepend(createLessonNoteSection(nextNote));
    }
  }

  function renderAnatomyDetail(id) {
    const catalog = getCatalog();
    const regionGuides = getRegionGuides();
    const lessonNote = resolveActiveLessonNote(id);
    const isCurated = Object.hasOwn(catalog.inspectablesById, id);
    const model = isCurated
      ? createAnatomyDetailViewModel(id, catalog, { lessonNote })
      : createEntityAtlasDetailViewModel(id, catalog, { lessonNote, regionGuides });
    const hasWriteup = isCurated || model.hasGuide;
    const content = byId('anatomy-inspector-content');
    const fragment = document.createDocumentFragment();

    if (model.lessonNote) {
      fragment.append(createLessonNoteSection(model.lessonNote));
    }

    const anatomy = node('section', 'anatomy-inspector-section anatomy-inspector-anatomy');
    anatomy.append(node('h3', '', hasWriteup ? 'What it does' : 'Atlas record'), node('p', '', model.description));
    if (hasWriteup && model.entity.startsWith('region.')) {
      const footnoteText = model.footnote
        ?? regionGuides?.footnote
        ?? 'Jülich-Brain v3.0.3 population atlas · group boundaries; see Representation, limits & sources below.';
      anatomy.append(node('p', 'anatomy-atlas-footnote', footnoteText));
    }
    fragment.append(anatomy);

    const provenance = document.createElement('details');
    provenance.className = 'anatomy-inspector-provenance';
    if (!hasWriteup) provenance.open = true;
    provenance.append(node('summary', 'anatomy-inspector-provenance-summary', provenanceSummaryLabel(model)));
    const provenanceBody = node('div', 'anatomy-inspector-provenance-body');

    const shown = node('section', 'anatomy-inspector-section anatomy-inspector-shown');
    shown.append(node('h3', '', 'Shown here'));
    const statuses = node('div', 'fidelity-statuses');
    addLabeledStatus(statuses, 'Geometry', model.geometry.statuses.map(titleCaseStatus), 'geometry');
    addLabeledStatus(statuses, 'Activity', model.activity.statuses.map(titleCaseStatus), 'activity');
    shown.append(statuses, node('p', '', model.geometry.summary), node('p', '', model.activity.summary));
    provenanceBody.append(shown);

    if (model.limitations.length) {
      const limitations = node('section', 'anatomy-inspector-section anatomy-inspector-limitations');
      limitations.append(node('h3', '', 'What not to infer'));
      const list = document.createElement('ul');
      for (const limitation of model.limitations) list.append(node('li', '', limitation.summary));
      limitations.append(list);
      provenanceBody.append(limitations);
    }

    if (model.relationships.length) {
      const relationships = node('section', 'anatomy-inspector-section anatomy-inspector-relationships');
      relationships.append(node('h3', '', 'Relationship evidence'));
      const list = document.createElement('ul');
      for (const relationship of model.relationships) {
        const item = document.createElement('li');
        item.append(node('p', '', relationship.summary));
        item.append(node(
          'span',
          'anatomy-relationship-meta',
          `${relationship.labels.direction} · ${relationship.labels.evidence} · ${relationship.labels.status} · ${relationship.labels.confidence} · ${relationship.targetLabel}`,
        ));
        item.append(node('span', 'anatomy-relationship-method', `Method: ${relationship.labels.method}`));
        const sourceList = node('ul', 'anatomy-relationship-sources');
        for (const source of relationship.sources) {
          const sourceItem = document.createElement('li');
          sourceItem.append(createExternalLink(source.label, source.url));
          sourceList.append(sourceItem);
        }
        item.append(sourceList);
        list.append(item);
      }
      relationships.append(list);
      provenanceBody.append(relationships);
    }

    appendInspectorLinks(provenanceBody, 'Anatomy sources', model.anatomySources, 'anatomy-inspector-anatomy-sources');
    appendInspectorLinks(provenanceBody, 'Data and method sources', model.dataSources, 'anatomy-inspector-data-sources');
    appendInspectorLinks(provenanceBody, 'Licenses', model.licenses, 'anatomy-inspector-licenses');
    provenanceBody.append(node('p', 'review-date', `Representation record reviewed ${model.reviewed}`));
    provenance.append(provenanceBody);
    fragment.append(provenance);

    const entityType = catalog.entitiesById[model.entity].type;
    byId('anatomy-inspector-context').textContent = id.startsWith('landmark.')
      ? 'Schematic landmark'
      : ({ region: 'Atlas region', tract: 'Association bundle', layer: 'Atlas layer' }[entityType]
        ?? 'Visual pathway');
    byId('anatomy-inspector-title').textContent = model.label;
    content.replaceChildren(fragment);
  }

  function syncAnatomyMode() {
    const panel = byId('anatomy-inspector');
    if (panel.hidden) return;
    if (isCompactDisclosure()) {
      const wasModal = panel.getAttribute('aria-modal') === 'true';
      if (!wasModal || !panel.open) openDialogSurface(panel, true);
      lockPageScroll('anatomy-inspector');
      if (!panel.contains(document.activeElement)) byId('anatomy-inspector-close').focus();
    } else {
      const wasModal = panel.getAttribute('aria-modal') === 'true';
      if (wasModal || !panel.open) openDialogSurface(panel, false);
      unlockPageScroll('anatomy-inspector');
    }
  }

  function anatomyFallbackInvoker() {
    const preview = byId('anatomy-preview');
    if (!preview.hidden && preview.isConnected) return preview;
    const summary = byId('anatomy-browser').querySelector(':scope > summary');
    return summary.getClientRects().length ? summary : null;
  }

  function hideAnatomyInspector({ restoreFocus = true } = {}) {
    const panel = byId('anatomy-inspector');
    if (panel.hidden && !panel.open) return;
    closeDialogSurface(panel);
    unlockPageScroll('anatomy-inspector');
    if (restoreFocus && anatomyInvoker?.closest('#anatomy-browser')) {
      byId('anatomy-browser').open = true;
    }
    const invoker = anatomyInvoker?.isConnected && anatomyInvoker.getClientRects().length
      ? anatomyInvoker
      : anatomyFallbackInvoker();
    anatomyInvoker = null;
    if (restoreFocus) invoker?.focus({ preventScroll: true });
  }

  function resolveAnatomyPreviewTarget(id, catalog) {
    if (!id) return null;
    if (Object.hasOwn(catalog.inspectablesById, id)) {
      return catalog.inspectablesById[id];
    }
    if (Object.hasOwn(catalog.entitiesById, id) && catalog.entitiesById[id]?.type === 'region') {
      return catalog.entitiesById[id];
    }
    return null;
  }

  function renderAnatomySelection() {
    const catalog = getCatalog();
    const preview = byId('anatomy-preview');
    const target = resolveAnatomyPreviewTarget(anatomySelection.previewedId, catalog);
    preview.hidden = !target;
    preview.textContent = target?.shortLabel ?? target?.label ?? '';
    if (target) {
      preview.dataset.inspectableId = target.id;
      preview.setAttribute('aria-label', `Open details about ${target.label}`);
    } else {
      delete preview.dataset.inspectableId;
      preview.removeAttribute('aria-label');
    }
    getRendererAdapter()?.setInspectableHighlight(target?.id ?? null);
  }

  function openAnatomyInspector(id, invoker) {
    byId('anatomy-browser').open = false;
    if (!byId('fidelity-panel').hidden) closeFidelity({ restoreFocus: false });
    if (byId('viewer-controls-dialog') && !byId('viewer-controls-dialog').hidden) {
      closeViewerControls({ restoreFocus: false });
    }
    onBeforeOpenPanel?.();
    anatomyInvoker = invoker?.isConnected ? invoker : byId('anatomy-preview');
    renderAnatomyDetail(id);
    const panel = byId('anatomy-inspector');
    openDialogSurface(panel, isCompactDisclosure());
    if (isCompactDisclosure()) lockPageScroll('anatomy-inspector');
    else unlockPageScroll('anatomy-inspector');
    byId('anatomy-inspector-close').focus();
  }

  function applyAnatomyIntent(intent, { invoker = null, restoreFocusOnClose = false } = {}) {
    if (intent.id && !anatomyPickableIds.includes(intent.id)) return;
    const previousDetailsId = anatomySelection.detailsId;
    anatomySelection = applyAnatomySelectionIntent(anatomySelection, intent);
    renderAnatomySelection();
    if (anatomySelection.detailsId && anatomySelection.detailsId !== previousDetailsId) {
      openAnatomyInspector(anatomySelection.detailsId, invoker ?? byId('anatomy-preview'));
    } else if (previousDetailsId && !anatomySelection.detailsId) {
      hideAnatomyInspector({ restoreFocus: restoreFocusOnClose });
    }
  }

  function closeAnatomyInspector({ restoreFocus = true, clear = false } = {}) {
    anatomySelection = applyAnatomySelectionIntent(
      anatomySelection,
      clear ? { type: 'reset' } : { type: 'close-details' },
    );
    renderAnatomySelection();
    hideAnatomyInspector({ restoreFocus });
  }

  function resetAnatomyInspector() {
    anatomySelection = applyAnatomySelectionIntent(anatomySelection, { type: 'reset' });
    byId('anatomy-search').value = '';
    anatomyAvailabilityKey = '';
    renderAnatomySelection();
    hideAnatomyInspector({ restoreFocus: false });
  }

  function sameIdOrder(previousIds, records) {
    if (previousIds.length !== records.length) return false;
    for (let i = 0; i < records.length; i++) {
      if (previousIds[i] !== records[i].id) return false;
    }
    return true;
  }

  function ensureAnatomyOptionPool(catalog, controls, regionGuides) {
    anatomyPoolEntities = catalog.entitiesById;
    anatomyPoolInspectables = catalog.inspectablesById;
    anatomyPoolGuides = regionGuides;
    anatomyOptionNodes.clear();
    anatomyRenderedIds = [];
    const allIds = new Set([...catalog.entityIds, ...catalog.inspectableIds]);
    for (const id of allIds) {
      const entity = Object.hasOwn(catalog.entitiesById, id) ? catalog.entitiesById[id] : null;
      const inspectable = Object.hasOwn(catalog.inspectablesById, id) ? catalog.inspectablesById[id] : null;
      const hasGuide = Boolean(!inspectable && regionGuides && Object.hasOwn(regionGuides.byId, id));
      const label = inspectable?.label ?? entity?.label ?? id;
      const atlasId = inspectable?.atlasId ?? entity?.atlasId;
      const catalogId = atlasId ? `${id} · ${atlasId}` : id;
      const button = node('button', 'anatomy-result');
      button.type = 'button';
      button.dataset.catalogId = id;
      if (inspectable) button.dataset.inspectableId = id;
      else if (hasGuide) button.dataset.regionGuideId = id;
      button.setAttribute('aria-disabled', 'true');
      const availabilityEl = node('span', 'anatomy-result-status', '');
      const geometryEl = node('span', 'anatomy-result-status', '');
      button.append(
        node('span', 'anatomy-result-name', label),
        node('code', 'anatomy-result-id', catalogId),
        availabilityEl,
      );
      const entry = {
        button,
        availabilityEl,
        geometryEl,
        hasGeometryEl: false,
        available: false,
        availabilityLabel: '',
        geometryLabel: null,
      };
      if (inspectable || hasGuide) {
        button.addEventListener('focus', () => {
          if (!entry.available) return;
          applyAnatomyIntent({ type: 'preview', id, input: 'focus' });
        });
        button.addEventListener('blur', () => {
          if (!entry.available) return;
          requestAnimationFrame(() => {
            const active = document.activeElement;
            if (!controls.contains(active) && !byId('anatomy-inspector').contains(active)) {
              applyAnatomyIntent({ type: 'clear', input: 'focus' });
            }
          });
        });
        button.addEventListener('click', (event) => {
          if (!entry.available) return;
          applyAnatomyIntent({
            type: 'activate',
            id,
            input: event.detail === 0 ? 'keyboard' : 'pointer',
          }, { invoker: button });
        });
      }
      anatomyOptionNodes.set(id, entry);
    }
  }

  function renderAnatomyOptions() {
    const query = byId('anatomy-search').value;
    if (!anatomySnapshot) return;
    const catalog = getCatalog();
    const regionGuides = getRegionGuides();
    const geometryIds = isRendererUnavailable() ? null : getRendererAdapter()?.getInspectableGeometryIds() ?? [];
    const poolRebuilt = anatomyPoolEntities !== catalog.entitiesById
      || anatomyPoolInspectables !== catalog.inspectablesById
      || anatomyPoolGuides !== regionGuides;
    const key = JSON.stringify([anatomyPickableIds, query, geometryIds]);
    if (!poolRebuilt && key === anatomyAvailabilityKey) return;
    anatomyAvailabilityKey = key;
    const controls = byId('anatomy-controls');
    const browser = byId('anatomy-browser');
    const options = byId('anatomy-options');
    const invokerId = poolRebuilt && anatomyInvoker?.closest('#anatomy-options')
      ? anatomyInvoker.dataset.catalogId
      : null;
    if (poolRebuilt) ensureAnatomyOptionPool(catalog, controls, regionGuides);
    const records = createAnatomyCatalogViewModel({ query, snapshot: anatomySnapshot, catalog, geometryIds, regionGuides });
    for (const record of records) {
      const entry = anatomyOptionNodes.get(record.id);
      if (!entry) continue;
      const available = record.availability === 'available';
      if (entry.available !== available) {
        entry.available = available;
        entry.button.setAttribute('aria-disabled', String(!available));
      }
      if (entry.availabilityLabel !== record.availabilityLabel) {
        entry.availabilityLabel = record.availabilityLabel;
        entry.availabilityEl.textContent = record.availabilityLabel;
      }
      if (entry.geometryLabel !== record.geometryLabel) {
        entry.geometryLabel = record.geometryLabel;
        if (record.geometryLabel) {
          entry.geometryEl.textContent = record.geometryLabel;
          if (!entry.hasGeometryEl) {
            entry.button.append(entry.geometryEl);
            entry.hasGeometryEl = true;
          }
        } else if (entry.hasGeometryEl) {
          entry.geometryEl.remove();
          entry.hasGeometryEl = false;
        }
      }
    }
    if (!sameIdOrder(anatomyRenderedIds, records)) {
      const focusedId = options.contains(document.activeElement) ? document.activeElement.dataset.catalogId : null;
      const scrollTop = options.scrollTop;
      const fragment = document.createDocumentFragment();
      for (const record of records) {
        const entry = anatomyOptionNodes.get(record.id);
        if (entry) fragment.append(entry.button);
      }
      options.replaceChildren(fragment);
      anatomyRenderedIds = records.map(({ id }) => id);
      if (focusedId) {
        const focusedButton = anatomyOptionNodes.get(focusedId)?.button;
        if (focusedButton?.isConnected && document.activeElement !== focusedButton) {
          focusedButton.focus({ preventScroll: true });
        }
      }
      options.scrollTop = scrollTop;
    }
    if (invokerId) {
      anatomyInvoker = anatomyOptionNodes.get(invokerId)?.button ?? anatomyInvoker;
    }
    const countText = records.length
      ? `${records.length} ${records.length === 1 ? 'result' : 'results'}`
      : 'No matching anatomy';
    const countEl = byId('anatomy-result-count');
    if (countEl.textContent !== countText) countEl.textContent = countText;
    browser.hidden = catalog.inspectableIds.length === 0;
    if (browser.hidden) browser.open = false;
  }

  function syncAnatomyAvailability(snapshot) {
    anatomySnapshot = snapshot;
    const catalog = getCatalog();
    anatomyAvailableIds = availableInspectableIds(snapshot, catalog);
    anatomyPickableIds = availablePickableAnatomyIds(snapshot, catalog);
    const previousDetailsId = anatomySelection.detailsId;
    anatomySelection = applyAnatomySelectionIntent(anatomySelection, {
      type: 'availability',
      ids: anatomyPickableIds,
    });
    if (previousDetailsId && !anatomySelection.detailsId) {
      hideAnatomyInspector({ restoreFocus: false });
    } else if (anatomySelection.detailsId && !byId('anatomy-inspector').hidden) {
      syncOpenAnatomyNote();
    }
    renderAnatomyOptions();
    renderAnatomySelection();
  }

  // ---- Fidelity / Model & sources -----------------------------------------
  function renderFidelityModel(model) {
    exploreFidelityKey = null;
    const content = byId('fidelity-content');
    const fragment = document.createDocumentFragment();
    const statuses = node('section', 'fidelity-statuses');
    addLabeledStatus(statuses, 'Geometry', model.geometryStatuses, 'geometry');
    addLabeledStatus(statuses, 'Activity', model.activityStatuses, 'activity');
    fragment.append(statuses);

    for (const record of model.records) {
      const details = document.createElement('details');
      details.className = 'fidelity-record';
      const summary = document.createElement('summary');
      summary.append(node('span', 'fidelity-record-title', record.subjects.join(', ') || record.id));
      summary.append(node('span', 'fidelity-record-status', `${record.geometry.statuses.join(' + ')} · ${record.activity.statuses.join(' + ')}`));
      details.append(summary);
      const body = node('div', 'fidelity-record-body');
      body.append(node('p', '', record.geometry.summary), node('p', '', record.activity.summary));
      appendTextList(body, 'What this supports', record.supports);
      appendTextList(body, 'Assumptions', record.assumptions);
      appendTextList(body, 'Uncertainty', record.uncertainties);
      appendTextList(body, 'Material limitations', record.limitations);
      appendLinks(body, 'Sources', record.sources);
      appendLinks(body, 'Licenses', record.licenses);
      body.append(node('p', 'review-date', `Record reviewed ${record.reviewed}`));
      details.append(body);
      fragment.append(details);
    }
    content.replaceChildren(fragment);
  }

  function renderFidelity(index) {
    const scene = getActivePresentationScene(index);
    byId('fidelity-context').textContent = 'Current scene';
    renderFidelityModel(createFidelityViewModel({
      fidelityIds: scene.fidelityIds,
      entityIds: scene.snapshot.visibility.entities,
    }, getCatalog()));
  }

  function renderExploreFidelity(snapshot, includedFidelityIds, { visualOverlays = null } = {}) {
    syncAnatomyAvailability(snapshot);
    const catalog = getCatalog();
    const fidelityIds = exploreFidelityIds(snapshot, catalog, includedFidelityIds, { visualOverlays });
    const isEmpty = snapshot.visibility.entities.length === 0;
    byId('fidelity-context').textContent = 'Visible in Atlas';
    const key = JSON.stringify([snapshot.visibility.entities, fidelityIds]);
    if (exploreFidelityKey?.catalog === catalog && exploreFidelityKey.key === key) return;
    if (fidelityIds.length === 0) {
      byId('fidelity-content').replaceChildren(
        node('p', 'fidelity-empty-state', 'No visualizations selected. Turn on a layer in Viewer controls to restore the atlas.'),
      );
      exploreFidelityKey = { catalog, key };
      return;
    }
    renderFidelityModel(createFidelityViewModel({
      fidelityIds,
      entityIds: snapshot.visibility.entities,
    }, catalog));
    if (isEmpty) {
      byId('fidelity-content').prepend(
        node('p', 'fidelity-empty-state', 'No visualizations selected. The records below retain the originating lesson context; turn on a layer in Viewer controls to restore the atlas.'),
      );
    }
    exploreFidelityKey = { catalog, key };
  }

  function syncFidelityMode() {
    const panel = byId('fidelity-panel');
    if (panel.hidden) return;
    const modal = isCompactDisclosure() && !isExploreActive();
    const wasModal = panel.getAttribute('aria-modal') === 'true';
    if (modal) {
      if (!wasModal || !panel.open) openDialogSurface(panel, true);
      lockPageScroll('disclosure', { skipIfExplore: true });
      if (!panel.contains(document.activeElement)) byId('fidelity-close').focus();
    } else {
      if (wasModal || !panel.open) openDialogSurface(panel, false);
      unlockPageScroll('disclosure');
    }
  }

  function closeFidelity({ restoreFocus = true } = {}) {
    const panel = byId('fidelity-panel');
    if (panel.hidden && !panel.open) return;
    closeDialogSurface(panel);
    unlockPageScroll('disclosure');
    for (const id of ['model-sources-trigger', 'lesson-model-sources-trigger']) {
      byId(id)?.setAttribute('aria-expanded', 'false');
    }
    if (restoreFocus) {
      const target = [byId('lesson-model-sources-trigger'), byId('model-sources-trigger')].find(
        (el) => el && !el.hidden && el.getClientRects().length > 0,
      );
      target?.focus();
    }
  }

  function openFidelity() {
    if (!byId('anatomy-inspector').hidden) closeAnatomyInspector({ restoreFocus: false });
    if (byId('viewer-controls-dialog') && !byId('viewer-controls-dialog').hidden) {
      closeViewerControls({ restoreFocus: false });
    }
    onBeforeOpenPanel?.();
    const panel = byId('fidelity-panel');
    const modal = isCompactDisclosure() && !isExploreActive();
    openDialogSurface(panel, modal);
    for (const id of ['model-sources-trigger', 'lesson-model-sources-trigger']) {
      byId(id)?.setAttribute('aria-expanded', 'true');
    }
    if (modal) lockPageScroll('disclosure', { skipIfExplore: true });
    else unlockPageScroll('disclosure');
    byId('fidelity-close').focus();
  }

  function syncViewerControlsMode() {
    const panel = byId('viewer-controls-dialog');
    if (!panel || panel.hidden) return;
    const modal = isCompactDisclosure();
    const wasModal = panel.getAttribute('aria-modal') === 'true';
    if (modal) {
      if (!wasModal || !panel.open) openDialogSurface(panel, true);
      lockPageScroll('viewer-controls', { skipIfExplore: true });
      if (!panel.contains(document.activeElement)) byId('viewer-controls-close')?.focus();
    } else {
      if (wasModal || !panel.open) openDialogSurface(panel, false);
      unlockPageScroll('viewer-controls');
    }
  }

  function closeViewerControls({ restoreFocus = true } = {}) {
    const panel = byId('viewer-controls-dialog');
    if (!panel || (panel.hidden && !panel.open)) return;
    closeDialogSurface(panel);
    unlockPageScroll('viewer-controls');
    for (const id of ['viewer-controls-trigger', 'lesson-viewer-controls-trigger']) {
      byId(id)?.setAttribute('aria-expanded', 'false');
    }
    if (restoreFocus) {
      const target = [byId('lesson-viewer-controls-trigger'), byId('viewer-controls-trigger')].find(
        (el) => el && !el.hidden && el.getClientRects().length > 0,
      );
      target?.focus();
    }
  }

  function openViewerControls() {
    const panel = byId('viewer-controls-dialog');
    if (!panel) return;
    if (!byId('anatomy-inspector').hidden) closeAnatomyInspector({ restoreFocus: false });
    if (!byId('fidelity-panel').hidden) closeFidelity({ restoreFocus: false });
    onBeforeOpenPanel?.();
    const modal = isCompactDisclosure();
    openDialogSurface(panel, modal);
    for (const id of ['viewer-controls-trigger', 'lesson-viewer-controls-trigger']) {
      byId(id)?.setAttribute('aria-expanded', 'true');
    }
    if (modal) lockPageScroll('viewer-controls', { skipIfExplore: true });
    else unlockPageScroll('viewer-controls');
    byId('viewer-controls-close')?.focus();
  }

  function bind() {
    const anatomyPanel = byId('anatomy-inspector');
    const fidelityPanel = byId('fidelity-panel');

    byId('anatomy-search').addEventListener('input', () => {
      applyAnatomyIntent({ type: 'clear', input: 'focus' });
      renderAnatomyOptions();
    });
    byId('anatomy-browser').addEventListener('toggle', renderAnatomyOptions);
    byId('anatomy-catalog-close')?.addEventListener('click', () => {
      const browser = byId('anatomy-browser');
      browser.open = false;
      browser.querySelector(':scope > summary')?.focus?.({ preventScroll: true });
    });
    byId('anatomy-preview').addEventListener('click', () => {
      if (!anatomySelection.previewedId) return;
      applyAnatomyIntent({
        type: 'activate',
        id: anatomySelection.previewedId,
        input: 'keyboard',
      }, { invoker: byId('anatomy-preview') });
    });
    byId('anatomy-inspector-close').addEventListener('click', () => closeAnatomyInspector());
    anatomyPanel.addEventListener('cancel', (event) => {
      event.preventDefault();
      closeAnatomyInspector();
    });
    anatomyPanel.addEventListener('close', () => {
      if (!anatomyPanel.hidden) closeAnatomyInspector({ restoreFocus: false });
    });

    for (const id of ['model-sources-trigger', 'lesson-model-sources-trigger']) {
      byId(id)?.addEventListener('click', () => {
        if (fidelityPanel.hidden) openFidelity(); else closeFidelity();
      });
    }
    byId('fidelity-close').addEventListener('click', () => closeFidelity());
    fidelityPanel.addEventListener('cancel', (event) => {
      event.preventDefault();
      closeFidelity();
    });
    fidelityPanel.addEventListener('close', () => {
      if (!fidelityPanel.hidden) closeFidelity({ restoreFocus: false });
    });

    const viewerControlsPanel = byId('viewer-controls-dialog');
    for (const id of ['viewer-controls-trigger', 'lesson-viewer-controls-trigger']) {
      byId(id)?.addEventListener('click', () => {
        if (!viewerControlsPanel) return;
        if (viewerControlsPanel.hidden) openViewerControls(); else closeViewerControls();
      });
    }
    byId('viewer-controls-close')?.addEventListener('click', () => closeViewerControls());
    viewerControlsPanel?.addEventListener('cancel', (event) => {
      event.preventDefault();
      closeViewerControls();
    });
    viewerControlsPanel?.addEventListener('close', () => {
      if (!viewerControlsPanel.hidden) closeViewerControls({ restoreFocus: false });
    });

    // Keep Shift+Tab / Tab strictly wrapped inside modal #fidelity-panel across browsers.
    fidelityPanel?.addEventListener('keydown', (event) => {
      if (event.key !== 'Tab' || fidelityPanel.getAttribute('aria-modal') !== 'true') return;
      const focusables = [...fidelityPanel.querySelectorAll('a[href], button:not([disabled]), summary, input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')]
        .filter((el) => {
          if (el.getClientRects().length === 0 || getComputedStyle(el).visibility === 'hidden') return false;
          const closedParent = el.closest('details:not([open])');
          if (!closedParent) return true;
          return el.tagName === 'SUMMARY' && el.parentElement === closedParent;
        });
      if (!focusables.length) return;
      const first = focusables[0];
      const last = focusables.at(-1);
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    });

    compactDisclosureQuery.addEventListener('change', () => {
      syncAnatomyMode();
      syncFidelityMode();
      syncViewerControlsMode();
    });

    // Nonmodal Escape handling (modal Escape is natively routed through the dialog `cancel` event).
    document.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      if (document.querySelector('dialog:modal')) return;
      if (!anatomyPanel.hidden && anatomyPanel.getAttribute('aria-modal') !== 'true') {
        event.preventDefault();
        closeAnatomyInspector();
        return;
      }
      if (!fidelityPanel.hidden && fidelityPanel.getAttribute('aria-modal') !== 'true') {
        event.preventDefault();
        closeFidelity();
        return;
      }
      if (viewerControlsPanel && !viewerControlsPanel.hidden && viewerControlsPanel.getAttribute('aria-modal') !== 'true') {
        event.preventDefault();
        closeViewerControls();
      }
    });
  }

  return {
    get previewedId() { return anatomySelection.previewedId; },
    get isDisclosureLocked() { return pageLockOwners.size > 0; },
    bind,
    renderFidelity,
    renderExploreFidelity,
    openFidelity,
    closeFidelity,
    openViewerControls,
    closeViewerControls,
    renderAnatomyOptions,
    syncAnatomyAvailability,
    applyAnatomyIntent,
    closeAnatomyInspector,
    resetAnatomyInspector,
  };
}
