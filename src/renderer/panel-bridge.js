import * as THREE from 'three';
import {
  ALL_FIBRE_FILTER,
  formatFibreFilterSummary,
} from '../fibre-endpoint-filter.js';
import { createRegionCatalogGroups } from '../ui/region-catalog.js';

const $ = (id) => document.getElementById(id);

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
  const pressed = L && R ? 'true' : (L || R ? 'mixed' : 'false');
  if (toggle.getAttribute('aria-pressed') !== pressed) {
    toggle.setAttribute('aria-pressed', pressed);
  }
}

const CAMERA_MOVE_EPSILON_SQ = 1e-12;
const programmaticSnapControls = new WeakSet();

/**
 * Drain any pending OrbitControls damping deltas before snapping cleanly to a pose.
 */
export function snapOrbitControls(controls, position, target) {
  const previousDamping = controls.enableDamping;
  controls.enableDamping = false;
  programmaticSnapControls.add(controls);
  try {
    controls.update();
    controls.object.position.fromArray(position);
    controls.target.fromArray(target);
    controls.update();
  } finally {
    programmaticSnapControls.delete(controls);
    controls.enableDamping = previousDamping;
  }
}

/**
 * Run a camera button action and notify onUserCameraEdit only after the camera
 * or target actually moved (so reconciliation sees the new pose and no-op
 * presets emit zero edits).
 */
export function runCameraButtonEdit(
  controls,
  actionFn,
  onUserCameraEdit = () => {},
  epsilonSq = CAMERA_MOVE_EPSILON_SQ,
) {
  const prevPos = controls.object.position.clone();
  const prevTarget = controls.target.clone();
  actionFn();
  const moved = (
    controls.object.position.distanceToSquared(prevPos) > epsilonSq
    || controls.target.distanceToSquared(prevTarget) > epsilonSq
  );
  if (moved) {
    onUserCameraEdit();
  }
  return moved;
}

/**
 * Fire onUserCameraEdit only after a real user-driven OrbitControls movement
 * (never on a motionless pointer down/up or a programmatic snapOrbitControls call).
 */
export function bindOrbitUserCameraEdit(
  controls,
  {
    onInteractionStart = () => {},
    onUserCameraEdit = () => {},
    epsilonSq = CAMERA_MOVE_EPSILON_SQ,
  } = {},
) {
  const startPos = new THREE.Vector3();
  const startTarget = new THREE.Vector3();
  let interactionActive = false;
  let notified = false;

  function handleStart() {
    onInteractionStart();
    interactionActive = true;
    notified = false;
    startPos.copy(controls.object.position);
    startTarget.copy(controls.target);
  }

  function handleChange() {
    if (!interactionActive || notified || programmaticSnapControls.has(controls)) return;
    if (
      controls.object.position.distanceToSquared(startPos) > epsilonSq
      || controls.target.distanceToSquared(startTarget) > epsilonSq
    ) {
      notified = true;
      onUserCameraEdit();
    }
  }

  function handleEnd() {
    interactionActive = false;
    notified = false;
  }

  controls.addEventListener('start', handleStart);
  controls.addEventListener('change', handleChange);
  controls.addEventListener('end', handleEnd);

  return {
    reset() {
      interactionActive = false;
      notified = false;
    },
    dispose() {
      controls.removeEventListener('start', handleStart);
      controls.removeEventListener('change', handleChange);
      controls.removeEventListener('end', handleEnd);
      interactionActive = false;
      notified = false;
    },
  };
}

/**
 * Build a custom non-rule fibre-filter command that clears targeted rules and
 * resets combine to 'or' so explicit mode/set edits remain schema-valid.
 */
export function buildCustomFibreFilterCommand({
  mode,
  setA = [],
  setB = [],
  display = 'isolate',
  contextOpacity = 0.14,
}) {
  return {
    type: 'fibre-filter.set',
    preset: null,
    mode,
    setA,
    setB,
    display,
    contextOpacity: Number.isFinite(contextOpacity) ? contextOpacity : 0.14,
    combine: 'or',
    rules: [],
  };
}

/**
 * Build a display-only fibre-filter command that preserves the active preset,
 * query mode/sets, combine operator, and targeted rules.
 */
export function buildDisplayOnlyFibreFilterCommand(currentFilter, display, fallback = {}) {
  const contextOpacity = Number.isFinite(currentFilter?.contextOpacity)
    ? currentFilter.contextOpacity
    : (Number.isFinite(fallback.contextOpacity) ? fallback.contextOpacity : 0.14);
  const rules = Array.isArray(currentFilter?.rules)
    ? currentFilter.rules
    : (Array.isArray(fallback.rules) ? fallback.rules : []);
  return {
    type: 'fibre-filter.set',
    preset: currentFilter?.preset ?? null,
    mode: currentFilter?.mode ?? 'all',
    setA: currentFilter?.setA ?? [],
    setB: currentFilter?.setB ?? [],
    display,
    contextOpacity,
    combine: currentFilter?.combine ?? fallback.combine ?? 'or',
    rules,
  };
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
  onUserCameraEdit = () => {},
}) {
  let exploreCommandHandler = null;
  let explorePanelModel = null;
  let exploreResetCamera = null;
  let rendererEntityIds = new Map();
  let fibreFilterControlCatalog = null;
  let fibreFilterControlsConfigured = false;
  let currentFibreContextOpacity = 0.14;
  let currentFibreCombine = 'or';
  let currentFibreRules = [];
  let panelInitialized = false;
  let regionsCache = null;
  let tractsCache = null;
  let panelDom = { hemiInputs: [], entityRows: [], groups: [], leafInputs: [] };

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
    const display = $('fibre-filter-display');
    const setA = $('fibre-filter-set-a');
    const setB = $('fibre-filter-set-b');
    preset.value = query.preset ?? (query.mode === 'all' && !(query.rules?.length) ? 'all' : 'custom');
    mode.value = query.mode;
    if (display) display.value = query.display ?? 'isolate';
    currentFibreContextOpacity = Number.isFinite(query.contextOpacity) ? query.contextOpacity : 0.14;
    currentFibreCombine = query.combine ?? 'or';
    currentFibreRules = Array.isArray(query.rules) ? query.rules : [];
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
    const display = $('fibre-filter-display')?.value ?? 'isolate';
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
    dispatchExploreCommands([buildCustomFibreFilterCommand({
      mode,
      setA,
      setB,
      display,
      contextOpacity: currentFibreContextOpacity,
    })]);
  }

  function configureFibreFilterControls(catalog) {
    fibreFilterControlCatalog = catalog;
    const preset = $('fibre-filter-preset');
    preset.replaceChildren(
      new Option('All classified fibres', 'all'),
      ...catalog.fibreFilterPresetIds.map((id) => {
        const authored = catalog.fibreFilterPresetsById[id];
        const option = new Option(authored.label, id);
        if (authored.description) option.title = authored.description;
        return option;
      }),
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
        const display = $('fibre-filter-display')?.value ?? 'isolate';
        dispatchExploreCommands([{
          type: 'fibre-filter.set',
          ...ALL_FIBRE_FILTER,
          display,
          contextOpacity: currentFibreContextOpacity,
          combine: 'or',
          rules: [],
        }]);
        return;
      }
      const authored = fibreFilterControlCatalog.fibreFilterPresetsById[preset.value];
      const display = $('fibre-filter-display')?.value ?? 'isolate';
      dispatchExploreCommands([{
        type: 'fibre-filter.set',
        preset: authored.id,
        mode: authored.query.mode,
        setA: authored.query.setA,
        setB: authored.query.setB,
        display,
        contextOpacity: authored.query.contextOpacity ?? currentFibreContextOpacity,
        combine: authored.query.combine ?? 'or',
        rules: authored.query.rules ?? [],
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
    $('fibre-filter-display')?.addEventListener('change', () => {
      const display = $('fibre-filter-display').value;
      if (explorePanelModel?.fibreFilter) {
        dispatchExploreCommands([buildDisplayOnlyFibreFilterCommand(
          explorePanelModel.fibreFilter,
          display,
          {
            contextOpacity: currentFibreContextOpacity,
            combine: currentFibreCombine,
            rules: currentFibreRules,
          },
        )]);
      } else if (currentFibreRules.length > 0) {
        dispatchExploreCommands([buildDisplayOnlyFibreFilterCommand({
          preset: null,
          mode: 'all',
          setA: [],
          setB: [],
          contextOpacity: currentFibreContextOpacity,
          combine: currentFibreCombine,
          rules: currentFibreRules,
        }, display)]);
      } else {
        dispatchCustomFibreFilter();
      }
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
  }

  function syncPanelControls(model) {
    for (const { input, hemi } of panelDom.hemiInputs) {
      const checked = Boolean(model.globalHemispheres[hemi]);
      if (input.checked !== checked) input.checked = checked;
    }
    for (const { entityId, pills, entityToggle } of panelDom.entityRows) {
      const entity = model.entities[entityId];
      if (!entity) continue;
      for (const { el, hemi } of pills) {
        const on = Boolean(entity[hemi]);
        const pressed = String(on);
        if (el.getAttribute('aria-pressed') !== pressed) {
          el.classList.toggle('on', on);
          el.setAttribute('aria-pressed', pressed);
        }
      }
      if (entityToggle) syncEntityHemisphereToggle(entityToggle, entity);
    }
    for (const { checkbox, rows } of panelDom.groups) {
      let count = 0;
      let allOn = true;
      let allOff = true;
      for (const { row, entityId } of rows) {
        if (row.hidden) continue;
        const entity = model.entities[entityId];
        if (!entity) continue;
        count++;
        if (!(entity.L && entity.R)) allOn = false;
        if (entity.L || entity.R) allOff = false;
      }
      const checked = count > 0 && allOn;
      const indeterminate = count > 0 && !allOn && !allOff;
      if (checkbox.checked !== checked) checkbox.checked = checked;
      if (checkbox.indeterminate !== indeterminate) checkbox.indeterminate = indeterminate;
    }
    for (const { input, entityId } of panelDom.leafInputs) {
      const checked = Boolean(model.entities[entityId].visible);
      if (input.checked !== checked) input.checked = checked;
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
    panelDom = { hemiInputs: [], entityRows: [], groups: [], leafInputs: [] };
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
      const groupRows = [];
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
        if (entityId) {
          panelDom.entityRows.push({
            entityId,
            pills: [{ el: pill.L, hemi: 'L' }, { el: pill.R, hemi: 'R' }],
            entityToggle: nm,
          });
          groupRows.push({ row, entityId, searchText: row.dataset.searchText ?? '' });
        }
        syncers.push({ id: it.id, row, pill, entityToggle: nm });
      }
      panelDom.groups.push({ checkbox: cb, wrap, rows: groupRows, isRegion: rendererKind === 'region' });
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
      panelDom.hemiInputs.push({ input: cb, hemi: h });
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
    const regionGroupEntries = panelDom.groups.filter((entry) => entry.isRegion);
    const filterRegionGroups = () => {
      const needle = searchInput.value.trim().toLocaleLowerCase();
      let matchCount = 0;
      for (const entry of regionGroupEntries) {
        let groupMatches = 0;
        for (const item of entry.rows) {
          const matched = !needle || item.searchText.includes(needle);
          if (item.row.hidden !== !matched) item.row.hidden = !matched;
          if (matched) groupMatches++;
        }
        const wrapHidden = groupMatches === 0;
        if (entry.wrap.hidden !== wrapHidden) entry.wrap.hidden = wrapHidden;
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
        const entityId = entityIdForRenderer('layer', lf.id);
        lr.cb.addEventListener('change', () => {
          if (entityId) dispatchExploreCommands([{ type: 'visibility.set', entity: entityId, visible: lr.cb.checked }]);
        });
        if (entityId) panelDom.leafInputs.push({ input: lr.cb, entityId });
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
    const previousDamping = controls.enableDamping;
    controls.enableDamping = false;
    programmaticSnapControls.add(controls);
    try {
      controls.update();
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
    } finally {
      programmaticSnapControls.delete(controls);
      controls.enableDamping = previousDamping;
    }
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
    runCameraButtonEdit(
      controls,
      () => snapOrbitControls(controls, VIEWS[button.dataset.view], [0, 0, 0]),
      onUserCameraEdit,
    );
  }));
  document.querySelectorAll('[data-explore-camera]').forEach((button) => {
    button.addEventListener('click', () => {
      runCameraButtonEdit(
        controls,
        () => applyExploreCameraAction(button.dataset.exploreCamera),
        onUserCameraEdit,
      );
    });
  });
  $('reset').addEventListener('click', () => {
    runCameraButtonEdit(
      controls,
      () => {
        if (exploreResetCamera) {
          snapOrbitControls(controls, exploreResetCamera.position, exploreResetCamera.target);
        } else {
          snapOrbitControls(controls, homePosition.toArray(), [0, 0, 0]);
        }
      },
      onUserCameraEdit,
    );
  });

  return {
    configureCatalog(catalog) {
      configureFibreFilterControls(catalog);
      rendererEntityIds = new Map(Object.values(catalog.entitiesById).map((entity) => [
        `${entity.renderer.kind}:${entity.renderer.id}`,
        entity.id,
      ]));
      if (regionsCache && tractsCache && panelDom.entityRows.length === 0) {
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
    },
    setTissueControl(opacity) {
      $('tissue').value = Math.round(opacity * 100);
      $('tissueV').textContent = $('tissue').value;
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
      $('tissue').value = Math.round(model.material.tissueOpacity * 100);
      $('tissueV').textContent = $('tissue').value;
      syncPlaybackControls();
      if (regionsCache) {
        if (panelDom.entityRows.length === 0) buildPanel(regionsCache, tractsCache, { initialize: false });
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
          snapOrbitControls(controls, framed.position, framed.target);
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
      const poseStatus = $('camera-pose-status');
      if (poseStatus) {
        poseStatus.replaceChildren();
        poseStatus.hidden = true;
      }
    },
  };
}
