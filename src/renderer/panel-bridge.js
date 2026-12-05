import * as THREE from 'three';
import {
  ALL_FIBRE_FILTER,
  formatFibreFilterSummary,
} from '../fibre-endpoint-filter.js';
import { createRegionCatalogGroups } from '../ui/region-catalog.js';

const $ = (id) => document.getElementById(id);
export const setSliderFill = (el) => el.style.setProperty('--fill', ((el.value - el.min) / (el.max - el.min) * 100) + '%');

const STREAM_ORDER = [
  ['subcortical', 'Subcortical'],
  ['early', 'Early / shared'],
  ['ventral', 'Ventral — “what”'],
  ['dorsal', 'Dorsal — “where / how”'],
  ['temporal', 'Temporal targets'],
  ['parietal', 'Inferior parietal'],
  ['frontal', 'Frontal targets'],
  ['gap', 'Unparcellated (GapMap)'],
];

const VIEWS = {
  lateral: [300, 15, 0],
  top: [0, 350, 0.01],
  post: [0, 30, 350],
  ant: [0, 30, -350],
};

function selectedOptionValues(select) {
  return [...select.selectedOptions].map(({ value }) => value);
}

function firstRegionOption(select, exclude = new Set()) {
  return [...select.options].find(({ value }) => value.startsWith('region.') && !exclude.has(value)) ?? null;
}

function syncStreamParent(cb, syncers, hemiMap) {
  let allOn = true;
  let allOff = true;
  for (const s of syncers) {
    const rh = hemiMap[s.id];
    if (!(rh.L && rh.R)) allOn = false;
    if (rh.L || rh.R) allOff = false;
  }
  cb.checked = allOn;
  cb.indeterminate = !allOn && !allOff;
}

function syncEntityHemisphereToggle(toggle, { L, R }) {
  toggle.setAttribute('aria-pressed', L && R ? 'true' : (L || R ? 'mixed' : 'false'));
}

export function createPanelBridge({
  stage,
  camera,
  controls,
  homePosition,
  hemiState,
  regionHemi,
  tractHemi,
  regionsById,
  labelGroup,
  regionMeshFailures,
  loadRegionMeshes,
  applyHemi,
  isReducedMotion,
  getPlaybackState,
}) {
  let exploreCommandHandler = null;
  let explorePanelModel = null;
  let exploreResetCamera = null;
  let rendererEntityIds = new Map();
  let fibreFilterControlCatalog = null;
  let fibreFilterControlsConfigured = false;
  let panelInitialized = false;
  let regionsCache = null;
  let tractsCache = null;

  function dispatchExploreCommands(commands) {
    if (!exploreCommandHandler) return false;
    exploreCommandHandler(commands);
    return true;
  }

  function entityIdForRenderer(kind, id) {
    return rendererEntityIds.get(`${kind}:${id}`) ?? null;
  }

  function syncFibreFilterControls(query) {
    if (!fibreFilterControlCatalog) return;
    const preset = $('fibre-filter-preset');
    const mode = $('fibre-filter-mode');
    const setA = $('fibre-filter-set-a');
    const setB = $('fibre-filter-set-b');
    preset.value = query.preset ?? (query.mode === 'all' ? 'all' : 'custom');
    mode.value = query.mode;
    const selectedA = new Set(query.setA);
    const selectedB = new Set(query.setB);
    for (const option of setA.options) option.selected = selectedA.has(option.value);
    for (const option of setB.options) option.selected = selectedB.has(option.value);
    const needsSets = query.mode !== 'all';
    $('fibre-filter-set-a-wrap').hidden = !needsSets;
    $('fibre-filter-set-b-wrap').hidden = query.mode !== 'connects-between';
    $('fibre-filter-selection-help').hidden = !needsSets;
  }

  function dispatchCustomFibreFilter() {
    const mode = $('fibre-filter-mode').value;
    const setA = mode === 'all' ? [] : selectedOptionValues($('fibre-filter-set-a'));
    const setB = mode === 'connects-between' ? selectedOptionValues($('fibre-filter-set-b')) : [];
    if (mode !== 'all' && setA.length === 0) {
      $('fibre-filter-summary').textContent = 'Select at least one endpoint region in set A.';
      return;
    }
    if (mode === 'connects-between' && setB.length === 0) {
      $('fibre-filter-summary').textContent = 'Select at least one endpoint region in set B.';
      return;
    }
    $('fibre-filter-preset').value = mode === 'all' ? 'all' : 'custom';
    dispatchExploreCommands([{ type: 'fibre-filter.set', preset: null, mode, setA, setB }]);
  }

  function configureFibreFilterControls(catalog) {
    fibreFilterControlCatalog = catalog;
    const preset = $('fibre-filter-preset');
    preset.replaceChildren(
      new Option('All classified fibres', 'all'),
      ...catalog.fibreFilterPresetIds.map((id) => new Option(catalog.fibreFilterPresetsById[id].label, id)),
      new Option('Custom query', 'custom'),
    );
    const selectors = catalog.fibreFilterSelectorIds
      .map((id) => catalog.fibreFilterSelectorsById[id])
      .sort((a, b) => {
        const aSpecial = a.id.startsWith('endpoint.');
        const bSpecial = b.id.startsWith('endpoint.');
        return aSpecial === bSpecial ? a.label.localeCompare(b.label) : (aSpecial ? 1 : -1);
      });
    for (const id of ['fibre-filter-set-a', 'fibre-filter-set-b']) {
      $(id).replaceChildren(...selectors.map((selector) => new Option(selector.label, selector.id)));
    }
    if (fibreFilterControlsConfigured) return;
    fibreFilterControlsConfigured = true;
    preset.addEventListener('change', () => {
      if (preset.value === 'custom') {
        $('viewer-full-controls').open = true;
        requestAnimationFrame(() => $('fibre-filter-mode').focus());
        return;
      }
      if (preset.value === 'all') {
        dispatchExploreCommands([{ type: 'fibre-filter.set', ...ALL_FIBRE_FILTER }]);
        return;
      }
      const authored = fibreFilterControlCatalog.fibreFilterPresetsById[preset.value];
      dispatchExploreCommands([{
        type: 'fibre-filter.set',
        preset: authored.id,
        mode: authored.query.mode,
        setA: authored.query.setA,
        setB: authored.query.setB,
      }]);
    });
    $('fibre-filter-mode').addEventListener('change', () => {
      const mode = $('fibre-filter-mode').value;
      if (mode !== 'all' && selectedOptionValues($('fibre-filter-set-a')).length === 0) {
        const option = firstRegionOption($('fibre-filter-set-a'));
        if (option) option.selected = true;
      }
      if (mode === 'connects-between' && selectedOptionValues($('fibre-filter-set-b')).length === 0) {
        const option = firstRegionOption($('fibre-filter-set-b'), new Set(selectedOptionValues($('fibre-filter-set-a'))));
        if (option) option.selected = true;
      }
      $('fibre-filter-set-a-wrap').hidden = mode === 'all';
      $('fibre-filter-set-b-wrap').hidden = mode !== 'connects-between';
      $('fibre-filter-selection-help').hidden = mode === 'all';
      dispatchCustomFibreFilter();
    });
    $('fibre-filter-set-a').addEventListener('change', dispatchCustomFibreFilter);
    $('fibre-filter-set-b').addEventListener('change', dispatchCustomFibreFilter);
  }

  function updateFibreFilterStatus(fibreFilterResult) {
    const status = $('fibre-filter-summary');
    if (!status) return;
    status.textContent = fibreFilterResult
      ? formatFibreFilterSummary(fibreFilterResult)
      : 'Endpoint filter data are loading.';
  }

  function refreshRegionFailureControls(reg) {
    const recovery = $('region-load-failures');
    for (const hemi of ['L', 'R']) {
      const key = `${reg.id}:${hemi}`;
      const existing = recovery.querySelector(`[data-retry-key="${key}"]`);
      if (!regionMeshFailures.has(key)) {
        existing?.remove();
        continue;
      }
      if (existing) continue;
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.className = 'region-load-retry';
      retry.dataset.retryKey = key;
      retry.textContent = `Retry ${reg.name} ${hemi} mesh`;
      retry.addEventListener('click', () => loadRegionMeshes(reg));
      recovery.appendChild(retry);
    }
    recovery.hidden = !recovery.childElementCount;
  }

  function syncPlaybackControls() {
    const { flow, settled, speed } = getPlaybackState();
    const reduce = isReducedMotion();
    const playing = flow && !settled;
    $('play').disabled = reduce;
    $('play').classList.toggle('on', playing);
    $('playGlyph').textContent = playing ? '❚❚' : '▶';
    $('playTxt').textContent = reduce
      ? 'Activity paused — reduced motion'
      : (playing ? 'Pause activity' : 'Play activity');
    $('speed').value = speed;
    $('speedV').textContent = speed;
    setSliderFill($('speed'));
  }

  function syncPanelControls(model) {
    const root = $('layers');
    for (const input of $('hemisphere-controls').querySelectorAll('.hemi-chip input[data-hemisphere]')) {
      input.checked = model.globalHemispheres[input.dataset.hemisphere];
    }
    for (const row of root.querySelectorAll('.lyr-child[data-entity-id]')) {
      const entity = model.entities[row.dataset.entityId];
      if (!entity) continue;
      for (const pill of row.querySelectorAll('.pill[data-hemisphere]')) {
        const on = entity[pill.dataset.hemisphere];
        pill.classList.toggle('on', on);
        pill.setAttribute('aria-pressed', String(on));
      }
      const entityToggle = row.querySelector('.layer-entity-toggle');
      if (entityToggle) syncEntityHemisphereToggle(entityToggle, entity);
    }
    for (const group of root.querySelectorAll('.lyr-grpwrap')) {
      const states = [...group.querySelectorAll('.lyr-child[data-entity-id]')]
        .filter((row) => !row.hidden)
        .map((row) => model.entities[row.dataset.entityId])
        .filter(Boolean);
      const checkbox = group.querySelector('.lyr-group input[type="checkbox"]');
      if (!checkbox) continue;
      const allOn = states.length > 0 && states.every(({ L, R }) => L && R);
      const allOff = states.every(({ L, R }) => !L && !R);
      checkbox.checked = allOn;
      checkbox.indeterminate = !allOn && !allOff;
    }
    for (const input of root.querySelectorAll('label.lyr > input[data-id]')) {
      const entityId = entityIdForRenderer('layer', input.dataset.id);
      if (entityId) input.checked = model.entities[entityId].visible;
    }
  }

  function buildPanel(regions, tracts, { initialize = !panelInitialized } = {}) {
    regionsCache = regions;
    tractsCache = tracts;
    if (initialize) {
      for (const reg of regions.filter(({ catalogStatus }) => catalogStatus === 'atlas-available')) {
        regionHemi[reg.id] = { L: false, R: false };
        regionsById[reg.id].visible = false;
      }
      labelGroup.visible = false;
      panelInitialized = true;
    }
    if (!tracts || rendererEntityIds.size === 0) {
      applyHemi();
      return;
    }
    const root = $('layers');
    const hemisphereRoot = $('hemisphere-controls');
    if (!root || !hemisphereRoot) return;
    root.replaceChildren();
    hemisphereRoot.replaceChildren();
    const sec = (title) => {
      const h = document.createElement('div');
      h.className = 'lyr-sec';
      h.textContent = title;
      root.appendChild(h);
    };
    const leafRow = (id, label, o = {}) => {
      const row = document.createElement('label');
      row.className = 'lyr' + (o.child ? ' lyr-child' : '');
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = id !== 'labels';
      cb.dataset.id = id;
      const sw = document.createElement('span');
      sw.className = 'swatch';
      if (o.color) {
        sw.style.background = o.color;
        sw.style.color = o.color;
      } else {
        sw.style.visibility = 'hidden';
      }
      const t = document.createElement('span');
      t.className = 'lyr-t' + (o.dim ? ' dim' : '');
      t.textContent = label;
      row.append(cb, sw, t);
      return { row, cb };
    };
    const streamBlock = (stream, label, items, hemiMap, rendererKind, allowBulk = true) => {
      const wrap = document.createElement('div');
      wrap.className = 'lyr-grpwrap collapsed';
      wrap.dataset.groupId = `${rendererKind}-${stream}`;
      const head = document.createElement('div');
      head.className = 'lyr lyr-group';
      const checkboxTarget = document.createElement('label');
      checkboxTarget.className = 'layer-checkbox-target';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.setAttribute('aria-label', `Show all ${label}`);
      checkboxTarget.append(cb);
      checkboxTarget.hidden = !allowBulk;
      const disclosure = document.createElement('button');
      disclosure.type = 'button';
      disclosure.className = 'lyr-disclosure';
      const kidsId = `layer-group-${rendererKind}-${stream}`;
      disclosure.setAttribute('aria-expanded', 'false');
      disclosure.setAttribute('aria-controls', kidsId);
      const caret = document.createElement('span');
      caret.className = 'caret';
      caret.textContent = '▸';
      caret.setAttribute('aria-hidden', 'true');
      const t = document.createElement('span');
      t.className = 'lyr-t';
      t.textContent = label;
      disclosure.append(caret, t);
      head.append(checkboxTarget, disclosure);
      const kids = document.createElement('div');
      kids.className = 'lyr-kids';
      kids.id = kidsId;
      const syncers = [];
      for (const it of items) {
        hemiMap[it.id] = hemiMap[it.id] || { L: true, R: true };
        const row = document.createElement('div');
        row.className = 'lyr lyr-child';
        const sw = document.createElement('span');
        sw.className = 'swatch';
        sw.style.background = it.color;
        sw.style.color = it.color;
        const nm = document.createElement('button');
        nm.type = 'button';
        nm.className = 'lyr-t layer-entity-toggle';
        nm.textContent = it.catalogStatus === 'atlas-available'
          ? `${it.name} · ${it.parent}${it.gapMap ? ' · GapMap' : ''}`
          : it.name;
        nm.setAttribute('aria-label', `Show ${it.name} in both hemispheres`);
        const pills = document.createElement('span');
        pills.className = 'hemi-pills';
        const pill = {};
        const entityId = entityIdForRenderer(rendererKind, it.id);
        row.dataset.rendererId = it.id;
        if (rendererKind === 'region') {
          row.dataset.regionLoadId = it.id;
          row.dataset.searchText = [
            it.name,
            it.atlasId,
            it.sourceName,
            it.parent,
            ...(it.hierarchyPaths?.flat() ?? []),
          ].join(' ').toLocaleLowerCase();
        }
        if (entityId) row.dataset.entityId = entityId;
        const entityState = () => explorePanelModel?.entities[entityId] ?? hemiMap[it.id];
        const applyEntityState = (state) => {
          if (!entityId) return;
          dispatchExploreCommands([
            { type: 'visibility.set', entity: entityId, visible: state.L || state.R },
            { type: 'hemispheres.set-entity', entity: entityId, L: state.L, R: state.R },
          ]);
        };
        for (const h of ['L', 'R']) {
          const p = document.createElement('button');
          p.type = 'button';
          p.className = 'pill';
          p.textContent = h;
          p.dataset.hemisphere = h;
          p.setAttribute('aria-label', `Show ${h === 'L' ? 'left' : 'right'} hemisphere for ${it.name}`);
          p.classList.toggle('on', hemiMap[it.id][h]);
          p.setAttribute('aria-pressed', String(hemiMap[it.id][h]));
          p.addEventListener('click', () => {
            const state = entityState();
            applyEntityState({ L: state.L, R: state.R, [h]: !state[h] });
          });
          pills.append(p);
          pill[h] = p;
        }
        syncEntityHemisphereToggle(nm, hemiMap[it.id]);
        nm.addEventListener('click', () => {
          const state = entityState();
          const on = !(state.L || state.R);
          applyEntityState({ L: on, R: on });
        });
        row.append(sw, nm, pills);
        kids.appendChild(row);
        if (rendererKind === 'region') refreshRegionFailureControls(it);
        syncers.push({ id: it.id, row, pill, entityToggle: nm });
      }
      if (allowBulk) {
        cb.addEventListener('change', () => {
          const on = cb.checked;
          const commands = [];
          for (const s of syncers) {
            if (s.row.hidden) continue;
            const entityId = entityIdForRenderer(rendererKind, s.id);
            if (entityId) {
              commands.push(
                { type: 'visibility.set', entity: entityId, visible: on },
                { type: 'hemispheres.set-entity', entity: entityId, L: on, R: on },
              );
            }
          }
          dispatchExploreCommands(commands);
          cb.indeterminate = false;
        });
      }
      disclosure.addEventListener('click', () => {
        const expanded = wrap.classList.contains('collapsed');
        wrap.classList.toggle('collapsed', !expanded);
        disclosure.setAttribute('aria-expanded', String(expanded));
        caret.textContent = expanded ? '▾' : '▸';
      });
      syncStreamParent(cb, syncers, hemiMap);
      wrap.append(head, kids);
      return wrap;
    };

    const byStreamOf = (arr) => {
      const map = {};
      for (const item of arr) (map[item.stream] ||= []).push(item);
      return map;
    };
    const streamSection = (title, arr, hemiMap, rendererKind) => {
      const bs = byStreamOf(arr);
      sec(title);
      for (const [stream, label] of STREAM_ORDER) {
        if (bs[stream]) root.appendChild(streamBlock(stream, label, bs[stream], hemiMap, rendererKind));
      }
    };

    const hrow = document.createElement('div');
    hrow.className = 'hemi-row';
    for (const h of ['L', 'R']) {
      const chip = document.createElement('label');
      chip.className = 'hemi-chip';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = hemiState[h];
      cb.dataset.hemisphere = h;
      cb.addEventListener('change', () => {
        if (!explorePanelModel) return;
        dispatchExploreCommands([{
          type: 'hemispheres.set-global',
          L: h === 'L' ? cb.checked : explorePanelModel.globalHemispheres.L,
          R: h === 'R' ? cb.checked : explorePanelModel.globalHemispheres.R,
        }]);
      });
      const t = document.createElement('span');
      t.textContent = h === 'L' ? 'Left' : 'Right';
      chip.append(cb, t);
      hrow.appendChild(chip);
    }
    hemisphereRoot.appendChild(hrow);

    sec('Structures');
    const searchLabel = document.createElement('label');
    searchLabel.className = 'region-search';
    const searchText = document.createElement('span');
    searchText.textContent = 'Search Jülich regions';
    const searchInput = document.createElement('input');
    searchInput.type = 'search';
    searchInput.placeholder = 'Name, atlas ID, or hierarchy';
    searchInput.autocomplete = 'off';
    const searchStatus = document.createElement('span');
    searchStatus.className = 'region-search-status';
    searchStatus.setAttribute('aria-live', 'polite');
    const regionGroups = document.createElement('div');
    regionGroups.className = 'region-catalog-groups';
    searchLabel.append(searchText, searchInput);
    root.append(searchLabel, searchStatus, regionGroups);
    const streamLabels = Object.fromEntries(STREAM_ORDER);
    const allGroups = createRegionCatalogGroups(regions, streamLabels, '');
    const groupWraps = allGroups.map((group) => streamBlock(
      group.id,
      group.kind === 'atlas-available' ? `Optional atlas · ${group.label}` : group.label,
      group.regions,
      regionHemi,
      'region',
      group.kind === 'lesson-current',
    ));
    regionGroups.replaceChildren(...groupWraps);
    const filterRegionGroups = () => {
      const needle = searchInput.value.trim().toLocaleLowerCase();
      let matchCount = 0;
      for (const wrap of groupWraps) {
        let groupMatches = 0;
        for (const row of wrap.querySelectorAll('.lyr-child[data-region-load-id]')) {
          const matched = !needle || (row.dataset.searchText ?? '').includes(needle);
          row.hidden = !matched;
          if (matched) groupMatches++;
        }
        wrap.hidden = groupMatches === 0;
        matchCount += groupMatches;
      }
      searchStatus.textContent = `${matchCount} region${matchCount === 1 ? '' : 's'}`;
      if (explorePanelModel) syncPanelControls(explorePanelModel);
    };
    searchInput.addEventListener('input', filterRegionGroups);
    filterRegionGroups();
    if (tracts && tracts.length) streamSection('White-matter tracts', tracts, tractHemi, 'tract');

    const leafSec = (title, leaves) => {
      sec(title);
      for (const lf of leaves) {
        const lr = leafRow(lf.id, lf.label, { color: lf.color, dim: lf.dim });
        lr.cb.addEventListener('change', () => {
          const entityId = entityIdForRenderer('layer', lf.id);
          if (entityId) dispatchExploreCommands([{ type: 'visibility.set', entity: entityId, visible: lr.cb.checked }]);
        });
        root.appendChild(lr.row);
      }
    };
    leafSec('Pathways', [
      { id: 'or', label: 'Optic radiation', color: '#ffb060' },
      { id: 'swm', label: 'Short-range contours', color: '#9a90c0', dim: true },
      { id: 'anterior', label: 'Anterior pathway', dim: true },
    ]);
    leafSec('Scene', [{ id: 'brain', label: 'Cortical surface' }, { id: 'labels', label: 'Labels' }]);
    applyHemi();
  }

  function applyExploreCameraAction(action) {
    if (!exploreCommandHandler) return;
    const offset = camera.position.clone().sub(controls.target);
    const distance = offset.length();
    if (action === 'zoom-in' || action === 'zoom-out') {
      const factor = action === 'zoom-in' ? 0.82 : 1.22;
      offset.setLength(THREE.MathUtils.clamp(distance * factor, controls.minDistance, controls.maxDistance));
      camera.position.copy(controls.target).add(offset);
    } else {
      camera.updateMatrixWorld();
      const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0).normalize();
      const up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1).normalize();
      const amount = Math.max(4, distance * 0.08);
      const delta = action === 'pan-left' ? right.multiplyScalar(-amount)
        : action === 'pan-right' ? right.multiplyScalar(amount)
          : action === 'pan-up' ? up.multiplyScalar(amount)
            : up.multiplyScalar(-amount);
      camera.position.add(delta);
      controls.target.add(delta);
    }
    controls.update();
  }

  // Bind static DOM controls once
  $('play').addEventListener('click', () => {
    if (isReducedMotion() || !explorePanelModel) return;
    const playback = explorePanelModel.playback;
    dispatchExploreCommands([{
      type: 'playback.set',
      playing: !playback.playing || playback.settled,
      speed: playback.speed,
      settled: false,
    }]);
  });
  if (isReducedMotion()) {
    $('play').disabled = true;
    $('play').classList.remove('on');
    $('playGlyph').textContent = '▶';
    $('playTxt').textContent = 'Activity paused — reduced motion';
  }
  $('speed').addEventListener('input', (event) => {
    if (!explorePanelModel) return;
    dispatchExploreCommands([{
      type: 'playback.set',
      playing: explorePanelModel.playback.playing,
      speed: +event.target.value,
      settled: explorePanelModel.playback.settled,
    }]);
  });
  $('clip').addEventListener('input', (event) => {
    if (!explorePanelModel) return;
    dispatchExploreCommands([{ type: 'cutaway.set', position: +event.target.value }]);
  });
  $('tissue').addEventListener('input', (event) => {
    if (!explorePanelModel) return;
    dispatchExploreCommands([{ type: 'material.set', tissueOpacity: +event.target.value / 100 }]);
  });
  $('spin').hidden = true;
  document.querySelectorAll('[data-view]').forEach((button) => button.addEventListener('click', () => {
    camera.position.set(...VIEWS[button.dataset.view]);
    controls.target.set(0, 0, 0);
    controls.update();
  }));
  document.querySelectorAll('[data-explore-camera]').forEach((button) => {
    button.addEventListener('click', () => applyExploreCameraAction(button.dataset.exploreCamera));
  });
  $('reset').addEventListener('click', () => {
    if (exploreResetCamera) {
      camera.position.fromArray(exploreResetCamera.position);
      controls.target.fromArray(exploreResetCamera.target);
    } else {
      camera.position.copy(homePosition);
      controls.target.set(0, 0, 0);
    }
    controls.update();
  });
  [$('speed'), $('clip'), $('tissue')].forEach(setSliderFill);

  return {
    configureCatalog(catalog) {
      configureFibreFilterControls(catalog);
      rendererEntityIds = new Map(Object.values(catalog.entitiesById).map((entity) => [
        `${entity.renderer.kind}:${entity.renderer.id}`,
        entity.id,
      ]));
      if (regionsCache && tractsCache && !$('layers')?.querySelector('[data-entity-id]')) {
        buildPanel(regionsCache, tractsCache, { initialize: false });
      }
    },
    buildPanel,
    refreshRegionFailureControls,
    syncFibreFilterControls,
    updateFibreFilterStatus,
    syncPlaybackControls,
    setCutawayControl(position) {
      $('clip').value = position;
      $('clipV').textContent = `${position}%`;
      setSliderFill($('clip'));
    },
    setTissueControl(opacity) {
      $('tissue').value = Math.round(opacity * 100);
      $('tissueV').textContent = $('tissue').value;
      setSliderFill($('tissue'));
    },
    setExploreCommandHandler(handler) {
      if (handler !== null && typeof handler !== 'function') {
        throw new TypeError('Explore command handler must be a function or null');
      }
      exploreCommandHandler = handler;
    },
    projectExplorePanel(model) {
      explorePanelModel = model;
      $('viewer-empty-state').hidden = Object.values(model.entities).some(({ visible }) => visible);
      syncFibreFilterControls(model.fibreFilter);
      $('clip').value = model.cutaway.position;
      $('clipV').textContent = `${model.cutaway.position}%`;
      setSliderFill($('clip'));
      $('tissue').value = Math.round(model.material.tissueOpacity * 100);
      $('tissueV').textContent = $('tissue').value;
      setSliderFill($('tissue'));
      syncPlaybackControls();
      if (regionsCache) {
        if (!$('layers').querySelector('[data-entity-id]')) buildPanel(regionsCache, tractsCache, { initialize: false });
        syncPanelControls(model);
      }
    },
    beginExploreCamera(resetCamera, { fitToStage = false } = {}) {
      const framed = structuredClone(resetCamera);
      if (fitToStage) {
        const rect = stage.getBoundingClientRect();
        const aspect = rect.height > 0 ? rect.width / rect.height : 1;
        const distanceFactor = THREE.MathUtils.clamp(0.78 / aspect, 1, 1.55);
        if (distanceFactor > 1) {
          const target = new THREE.Vector3().fromArray(framed.target);
          const offset = new THREE.Vector3().fromArray(framed.position).sub(target);
          framed.position = target.add(offset.multiplyScalar(distanceFactor)).toArray();
          camera.position.fromArray(framed.position);
          controls.target.fromArray(framed.target);
          controls.update();
        }
      }
      exploreResetCamera = framed;
      controls.autoRotate = false;
      $('spin').classList.remove('on');
      $('spin').hidden = true;
      $('explore-camera-controls').hidden = false;
    },
    clearExplorePanel() {
      exploreCommandHandler = null;
      explorePanelModel = null;
      exploreResetCamera = null;
      $('explore-camera-controls').hidden = true;
    },
  };
}
