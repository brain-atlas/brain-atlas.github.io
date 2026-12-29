import { deriveFidelityIds } from '../lesson/fidelity.js';
import { EMPTY_VISUAL_OVERLAYS } from '../lesson/visual-overlays.js';
import { sampleChronometricCascade } from '../ui/chronometric-cascade.js';
import { createExplorePanelModel } from '../ui/explore-session.js';
import { createLessonRuntimeCatalog } from '../ui/lesson-runtime-catalog.js';
import { createLessonSceneController, resolveCueTarget } from '../ui/lesson-scene-controller.js';
import {
  createSceneNavigationState,
  moveScene,
  updateSceneFromScroll,
} from '../ui/scene-navigation.js';
import {
  cueActivationLine,
  cueTargetScrollTop,
  pageScrollKeyAction,
  relativeAnchorTops,
  targetScrollTop,
} from '../ui/scroll-surface.js';
import { createDemoBlockRenderer } from './demos-dom.js';
import { byId, node, settleAfterScroll } from './dom.js';
import { renderMarkdownNode, resolveDeclaredVisualUrl } from './markdown-dom.js';

const CALLOUT_LABELS = {
  predict: 'Predict before you begin',
  check: 'Quick check',
  transfer: 'Clinical & real-world transfer',
  retrieval: 'Active recall',
  boundary: 'Model boundary',
  note: 'Note',
};

function lookupEntityNote(notes, key) {
  if (!notes || typeof notes !== 'object' || !key || !Object.hasOwn(notes, key)) return null;
  const value = notes[key];
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed || null;
}

function collectSceneMarkers(scene) {
  if (!scene) return [];
  const markersById = new Map();
  const addList = (list) => {
    for (const marker of list ?? []) {
      if (marker?.id && !markersById.has(marker.id)) markersById.set(marker.id, marker);
    }
  };
  addList(scene.snapshot?.annotations?.markers);
  for (const cue of scene.cues ?? []) {
    addList(cue.snapshot?.annotations?.markers);
    for (const step of cue.steps ?? []) {
      addList(step.snapshot?.annotations?.markers);
    }
  }
  return [...markersById.values()];
}

function keyboardTargetKind(target) {
  if (typeof Element === 'undefined' || !(target instanceof Element)) return 'page';
  if (target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])')) return 'editable';
  if (target.closest('button, summary')) return 'interactive';
  return 'page';
}

export function createLessonPresenter({
  dom: { app, pageScroll, sceneContainer, skipLink } = {},
  media: { reducedMotionQuery = { matches: false } } = {},
  runtime: {
    getCatalog = () => null,
    getLessonRuntime = () => null,
    getBundledAssets = () => new Set(),
  } = {},
  renderer: {
    getAdapter = () => null,
    isUnavailable = () => false,
    refreshAdapter = () => {},
  } = {},
  workspace: {
    getWorkspace = () => ({ mode: 'lesson' }),
    getExploreState = () => null,
    getLocalAssetUrls = () => null,
    invalidateAssistantView = () => {},
    leaveLessonForAtlas = () => {},
    showRendererFallback = () => {},
    onBeforeSceneNavigate = () => {},
    isLessonSceneUnlocked = () => false,
    isAssistantLessonBusy = () => false,
  } = {},
  ui: {
    getGlossary = () => null,
    getPanels = () => null,
    getVisuals = () => null,
    getLightbox = () => null,
    getAssistantPanel = () => null,
    setTopbarStatus = () => {},
    onBeforeRenderLesson = () => {},
    onAfterRenderLesson = () => {},
  } = {},
  surfaceClearance = () => 0,
  onDebugStateChanged = () => {},
} = {}) {
  let lesson = null;
  let presentation = null;
  let navigation = null;
  let controller = null;
  let lessonSourceKind = 'reference';
  let activeCueId = null;
  let activeStepId = null;
  let activeCueSource = 'scroll';
  let activeDemoElement = null;
  let activeProseHighlight = null;
  let pinnedProseHighlightTarget = null;
  let pinnedProseHighlightLabel = null;
  let scrollCascadeOverridePlayed = false;
  let lastCascadeState = null;
  let lastCascadeStageKey = '';
  let fallbackCascadeStageIndex = 0;
  let sceneCards = [];
  let cueTriggers = [];
  let stepControls = [];
  let demoCueSyncers = [];
  const entityColorById = new Map();
  let scrollFrame = 0;
  let suppressLessonScroll = false;
  let cancelSceneFocusSettlementFn = () => {};
  let cancelCueScrollSettlementFn = () => {};
  let lastLessonPresentationKey = '';
  let lessonDomMatchesCurrent = false;

  function resolveVisualUrl(visual) {
    return resolveDeclaredVisualUrl(visual, getLocalAssetUrls(), {
      isLocalLesson: lessonSourceKind !== 'reference',
      bundledAssets: getBundledAssets(),
    });
  }

  function refreshRenderedDeclaredAssets() {
    const localUrls = getLocalAssetUrls();
    const isLocalLesson = lessonSourceKind !== 'reference';
    const bundledAssets = getBundledAssets();
    for (const img of document.querySelectorAll?.('img[data-declared-asset]') ?? []) {
      const asset = img.dataset.declaredAsset;
      if (!asset) continue;
      const nextUrl = resolveDeclaredVisualUrl({ asset }, localUrls, {
        isLocalLesson,
        bundledAssets,
      });
      if (!nextUrl) continue;
      if (img.id === 'supplementary-image') {
        img.dataset.src = nextUrl;
      }
      const figure = img.closest('figure');
      const failure = figure?.querySelector('.lesson-inline-image-failure, #supplementary-image-failure');
      if (failure) failure.hidden = true;
      img.hidden = false;
      img.src = nextUrl;
    }
  }

  function activeScene(index) {
    if (!presentation) return null;
    return index === -1 ? presentation.entryScene : presentation.scenes[index];
  }

  function activeCueTarget(scene, cueId = activeCueId, stepId = activeStepId) {
    return resolveCueTarget(scene, cueId, stepId);
  }

  function activeSceneWithFidelity(index, cueId = activeCueId, stepId = activeStepId) {
    const scene = activeScene(index);
    const catalog = getCatalog();
    if (!scene || !catalog) return scene;
    const target = activeCueTarget(scene, cueId, stepId);
    const parentCueFidelity = target?.isStep ? (target.parentCue?.fidelityIds ?? []) : [];
    const snapshot = target?.snapshot ?? scene.snapshot;
    const resolvedOverlays = target?.visualOverlays ?? scene.visualOverlays ?? EMPTY_VISUAL_OVERLAYS;
    const existingIds = scene.fidelityIds ?? [];
    const derived = deriveFidelityIds({
      snapshot,
      catalog,
      included: [...existingIds, ...parentCueFidelity, ...(target?.fidelityIds ?? [])],
      visualOverlays: [target?.visualOverlays, scene.visualOverlays],
      hasDemos: Boolean(scene.blocks?.some(({ type }) => type === 'demo')),
      validate: false,
    });
    const existingSet = new Set(existingIds);
    const added = derived.some((id) => !existingSet.has(id));
    if (!added && target === scene) return scene;
    return {
      ...scene,
      fidelityIds: [...derived],
      snapshot,
      visualOverlays: resolvedOverlays,
    };
  }

  function getActiveEntityNote(id, ownerEntityId) {
    if (getExploreState() || !lesson || !presentation || !navigation) return null;
    const notes = activeScene(navigation.activeIndex)?.entityNotes ?? lesson?.entityNotes;
    return lookupEntityNote(notes, id)
      ?? lookupEntityNote(notes, ownerEntityId)
      ?? null;
  }

  function setProseEntityHighlight(target, labelText = null) {
    activeProseHighlight = target ?? null;
    getAdapter()?.setProseHighlight?.(target ?? null, labelText ?? null);
    for (const el of document.querySelectorAll?.('.prose-entity-ref[data-active="true"]') ?? []) {
      if (el.dataset.entityTarget !== target) delete el.dataset.active;
    }
  }

  function isEntityRefVisibleInSnapshot(target, snapshot) {
    const catalog = getCatalog();
    if (!target || !snapshot || !catalog) return false;
    if (snapshot.annotations?.markers?.some((marker) => marker.id === target)) return true;
    const inspectable = catalog.inspectablesById?.[target];
    const rawEntityId = inspectable ? inspectable.entity : target.replace(/:[LR]$/, '');
    const hemi = inspectable ? null : (target.endsWith(':L') ? 'L' : (target.endsWith(':R') ? 'R' : null));
    if (!snapshot.visibility?.entities?.includes(rawEntityId)) return false;
    const globalHemi = snapshot.hemispheres?.global ?? { L: true, R: true };
    const entHemi = snapshot.hemispheres?.entities?.[rawEntityId] ?? { L: true, R: true };
    if (hemi === 'L') return Boolean(globalHemi.L && entHemi.L);
    if (hemi === 'R') return Boolean(globalHemi.R && entHemi.R);
    return Boolean((globalHemi.L && entHemi.L) || (globalHemi.R && entHemi.R));
  }

  function syncProseEntityRefStates(snapshot) {
    const rendererUnavailable = isUnavailable();
    const buttons = document.querySelectorAll?.('.prose-entity-ref') ?? [];
    for (const button of buttons) {
      const target = button.dataset.entityTarget;
      const label = button.dataset.entityLabel || button.textContent?.trim() || target;
      const hasInspectable = Boolean(button.dataset.inspectableId);
      const inView = isEntityRefVisibleInSnapshot(target, snapshot);
      const disabled = !inView || (rendererUnavailable && !hasInspectable);
      button.disabled = disabled;
      if (disabled) {
        delete button.dataset.active;
        if (pinnedProseHighlightTarget === target) {
          pinnedProseHighlightTarget = null;
          pinnedProseHighlightLabel = null;
        }
        if (activeProseHighlight === target) {
          setProseEntityHighlight(null);
        }
        button.setAttribute('aria-label', !inView
          ? `${label} (not shown in current view)`
          : `${label} (3D highlight unavailable without WebGL)`);
      } else {
        button.setAttribute('aria-label', hasInspectable
          ? `${label} — inspect anatomy`
          : `${label} — highlight in 3D view`);
      }
    }
  }

  function renderProseEntityRef(model) {
    const button = node('button', 'prose-entity-ref', model.label);
    button.type = 'button';
    button.dataset.entityTarget = model.target;
    button.dataset.entityLabel = model.label;
    if (model.inspectableId) button.dataset.inspectableId = model.inspectableId;
    button.setAttribute('aria-label', model.inspectableId
      ? `${model.label} — inspect anatomy`
      : `${model.label} — highlight in 3D view`);
    const enter = () => {
      if (button.disabled) return;
      button.dataset.active = 'true';
      setProseEntityHighlight(model.target, model.label);
    };
    const leave = () => {
      if (pinnedProseHighlightTarget === model.target) return;
      delete button.dataset.active;
      if (pinnedProseHighlightTarget) {
        setProseEntityHighlight(pinnedProseHighlightTarget, pinnedProseHighlightLabel);
      } else if (activeProseHighlight === model.target) {
        setProseEntityHighlight(null);
      }
    };
    button.addEventListener('pointerenter', enter);
    button.addEventListener('focus', enter);
    button.addEventListener('pointerleave', leave);
    button.addEventListener('blur', leave);
    button.addEventListener('click', (event) => {
      if (button.disabled) return;
      if (model.inspectableId) {
        getPanels()?.applyAnatomyIntent({
          type: 'activate',
          id: model.inspectableId,
          input: event.detail === 0 ? 'keyboard' : 'pointer',
        }, { invoker: button });
      } else if (pinnedProseHighlightTarget === model.target) {
        pinnedProseHighlightTarget = null;
        pinnedProseHighlightLabel = null;
        delete button.dataset.active;
        setProseEntityHighlight(null);
      } else {
        pinnedProseHighlightTarget = model.target;
        pinnedProseHighlightLabel = model.label;
        button.dataset.active = 'true';
        setProseEntityHighlight(model.target, model.label);
      }
    });
    return button;
  }

  function syncViewportAutoProseLabels() {
    const rendererAdapter = getAdapter();
    if (!rendererAdapter?.setAutoProseLabels) return;
    if (getWorkspace()?.mode !== 'lesson' || getExploreState() || !navigation) {
      rendererAdapter.setAutoProseLabels([]);
      return;
    }
    const scene = activeScene(navigation.activeIndex);
    if (!scene?.autoLabelProse) {
      rendererAdapter.setAutoProseLabels([]);
      return;
    }
    const card = navigation.activeIndex >= 0 ? sceneCards[navigation.activeIndex] : byId('lesson-intro');
    if (!card) {
      rendererAdapter.setAutoProseLabels([]);
      return;
    }
    const surfaceRect = pageScroll.getBoundingClientRect();
    const topBound = Math.max(surfaceRect.top, surfaceClearance() - 16);
    const seen = new Set();
    const specs = [];
    for (const el of card.querySelectorAll?.('.prose-entity-ref') ?? []) {
      if (el.disabled || el.closest?.('details:not([open])')) continue;
      const target = el.dataset.entityTarget;
      if (!target || seen.has(target)) continue;
      const rect = el.getBoundingClientRect();
      if (rect.height <= 0 || rect.bottom < topBound || rect.top > surfaceRect.bottom) continue;
      seen.add(target);
      specs.push({ target, text: el.textContent?.trim() || target });
      if (specs.length >= 4) break;
    }
    rendererAdapter.setAutoProseLabels(specs);
  }

  function clearTransientHighlights() {
    activeProseHighlight = null;
    pinnedProseHighlightTarget = null;
    pinnedProseHighlightLabel = null;
    for (const el of document.querySelectorAll?.('.prose-entity-ref[data-active="true"]') ?? []) {
      delete el.dataset.active;
    }
    const rendererAdapter = getAdapter();
    rendererAdapter?.setProseHighlight?.(null);
    rendererAdapter?.setAutoProseLabels?.([]);
    rendererAdapter?.setSelectionTiers?.([]);
  }

  function scrollCascadeStageForScene(sceneIndex, cascade) {
    const stages = cascade?.stages ?? [];
    if (stages.length < 2) return 0;
    const card = sceneIndex >= 0 ? sceneCards[sceneIndex] : byId('lesson-intro');
    if (!card) return 0;
    const surfaceRect = pageScroll.getBoundingClientRect();
    const cardRect = card.getBoundingClientRect();
    const clearance = surfaceClearance();
    const span = Math.max(1, cardRect.height - Math.max(120, surfaceRect.bottom - clearance));
    const raw = (clearance - cardRect.top) / span;
    const progress = Math.max(0, Math.min(1, raw));
    return Math.min(stages.length - 1, Math.floor(progress * stages.length));
  }

  function syncScrollDrivenCascade() {
    if (getWorkspace()?.mode !== 'lesson' || getExploreState() || !navigation || scrollCascadeOverridePlayed) return;
    const target = activeCueTarget(activeScene(navigation.activeIndex), activeCueId, activeStepId);
    const cascade = target?.snapshot?.annotations?.cascade ?? null;
    if (!cascade || cascade.stages?.length < 2 || target?.cascadeUi?.trigger !== 'scroll') return;
    const stageIdx = scrollCascadeStageForScene(navigation.activeIndex, cascade);
    if (isUnavailable()) {
      if (fallbackCascadeStageIndex !== stageIdx) {
        fallbackCascadeStageIndex = stageIdx;
        updateFallbackCascadeBar();
      }
    } else if (lastCascadeState?.stageIndex !== stageIdx || !lastCascadeState?.paused) {
      getAdapter()?.setCascadeControl?.({ paused: true, stageIndex: stageIdx });
    }
  }

  function applyCascadeUiPolicy(target, { restart = false } = {}) {
    const cascade = target?.snapshot?.annotations?.cascade ?? null;
    if (!cascade) {
      scrollCascadeOverridePlayed = false;
      lastCascadeState = null;
      lastCascadeStageKey = '';
      fallbackCascadeStageIndex = 0;
      renderCascadeBar(null);
      return;
    }
    const ui = target?.cascadeUi ?? { mode: 'loop', trigger: 'auto' };
    const isManual = ui.mode === 'manual' || ui.trigger === 'click';
    const isScroll = ui.trigger === 'scroll';
    if (restart) scrollCascadeOverridePlayed = false;
    const rendererAdapter = getAdapter();
    if (rendererAdapter?.setCascadeControl) {
      const initialScrollStage = isScroll
        ? scrollCascadeStageForScene(navigation?.activeIndex ?? 0, cascade)
        : 0;
      rendererAdapter.setCascadeControl({
        mode: ui.mode,
        paused: isManual || isScroll || reducedMotionQuery.matches,
        stageIndex: isManual ? 0 : (isScroll ? initialScrollStage : null),
        restart,
      });
    } else if (isScroll && isUnavailable()) {
      fallbackCascadeStageIndex = scrollCascadeStageForScene(navigation?.activeIndex ?? 0, cascade);
      updateFallbackCascadeBar();
    }
  }

  function renderCascadeBar(state) {
    const cascadeEl = byId('stage-cascade');
    const track = byId('cascade-track');
    const readout = byId('cascade-readout');
    const playBtn = byId('cascade-play-toggle');
    const prevBtn = byId('cascade-prev');
    const nextBtn = byId('cascade-next');
    if (!cascadeEl || !track || !readout || !playBtn || !prevBtn || !nextBtn) return;

    lastCascadeState = state;
    if (!state || !state.stages?.length || getWorkspace()?.mode !== 'lesson') {
      cascadeEl.hidden = true;
      readout.textContent = '';
      return;
    }

    const rendererUnavailable = isUnavailable();
    const stageKey = state.stages.map((s) => `${s.atMs}:${s.label}`).join('|');
    if (stageKey !== lastCascadeStageKey) {
      lastCascadeStageKey = stageKey;
      const buttons = state.stages.map((stage, idx) => {
        const btn = node('button', 'stage-cascade-dot', String(idx + 1));
        btn.type = 'button';
        btn.dataset.stageIndex = String(idx);
        btn.title = `~${stage.atMs} ms · ${stage.label}`;
        btn.setAttribute('aria-label', `Stage ${idx + 1}: ${stage.label} (~${stage.atMs} ms)`);
        btn.setAttribute('aria-pressed', 'false');
        btn.addEventListener('click', () => {
          if (isUnavailable()) {
            fallbackCascadeStageIndex = idx;
            updateFallbackCascadeBar();
          } else {
            getAdapter()?.setCascadeControl?.({ paused: true, stageIndex: idx });
          }
        });
        return btn;
      });
      track.replaceChildren(...buttons);
    }

    const activeIdx = Number.isInteger(state.stageIndex) && state.stageIndex >= 0
      ? state.stageIndex
      : 0;
    for (const btn of track.querySelectorAll?.('.stage-cascade-dot') ?? []) {
      btn.setAttribute('aria-pressed', String(Number(btn.dataset.stageIndex) === activeIdx));
    }
    const stageCount = state.stages.length;
    prevBtn.disabled = stageCount < 2 || activeIdx <= 0;
    nextBtn.disabled = stageCount < 2 || activeIdx >= stageCount - 1;
    const activeTarget = navigation
      ? activeCueTarget(activeScene(navigation.activeIndex), activeCueId, activeStepId)
      : null;
    const settledTarget = Boolean(activeTarget?.snapshot?.playback?.settled);
    playBtn.hidden = rendererUnavailable || state.mode === 'manual';
    if (!playBtn.hidden) {
      const canReplay = Boolean(state.completed) && state.mode === 'once';
      const effectiveCanPlay = state.canPlay !== undefined ? Boolean(state.canPlay) : !settledTarget;
      const isPaused = Boolean(state.paused) || !effectiveCanPlay;
      const label = canReplay ? 'Replay' : (isPaused ? 'Play' : 'Pause');
      playBtn.textContent = label;
      playBtn.setAttribute('aria-label', `${label} sequence`);
      playBtn.disabled = reducedMotionQuery.matches || !effectiveCanPlay;
    }
    readout.textContent = state.summaryText ?? '';
    cascadeEl.hidden = false;
  }

  function updateFallbackCascadeBar() {
    if (!isUnavailable() || getWorkspace()?.mode !== 'lesson' || !navigation) return;
    const scene = activeScene(navigation.activeIndex);
    const target = activeCueTarget(scene, activeCueId, activeStepId);
    const cascade = target?.snapshot?.annotations?.cascade ?? null;
    if (!cascade) {
      renderCascadeBar(null);
      return;
    }
    const clamped = Math.max(0, Math.min(cascade.stages.length - 1, fallbackCascadeStageIndex));
    fallbackCascadeStageIndex = clamped;
    const sampled = sampleChronometricCascade(cascade, 0, {
      active: true,
      reducedMotion: false,
      mode: 'manual',
      stageIndexOverride: clamped,
    });
    renderCascadeBar({
      active: true,
      mode: 'manual',
      paused: true,
      completed: false,
      stageIndex: sampled.activeStageIndex,
      stageCount: cascade.stages.length,
      activeStage: sampled.activeStage,
      stages: cascade.stages,
      summaryText: sampled.summaryText,
      phase: sampled.phase,
    });
  }

  function bindCascadeControls() {
    byId('cascade-play-toggle')?.addEventListener('click', () => {
      if (!lastCascadeState || isUnavailable() || lastCascadeState.mode === 'manual') return;
      if (reducedMotionQuery.matches || lastCascadeState.canPlay === false) return;
      if (lastCascadeState.completed && lastCascadeState.mode === 'once') {
        scrollCascadeOverridePlayed = true;
        getAdapter()?.setCascadeControl?.({ paused: false, stageIndex: null, restart: true });
      } else if (lastCascadeState.paused) {
        scrollCascadeOverridePlayed = true;
        getAdapter()?.setCascadeControl?.({ paused: false, stageIndex: null });
      } else {
        getAdapter()?.setCascadeControl?.({ paused: true });
      }
    });
    byId('cascade-prev')?.addEventListener('click', () => {
      if (!lastCascadeState?.stages?.length) return;
      const cur = Math.max(0, lastCascadeState.stageIndex ?? 0);
      const nextIdx = Math.max(0, cur - 1);
      if (isUnavailable()) {
        fallbackCascadeStageIndex = nextIdx;
        updateFallbackCascadeBar();
      } else {
        getAdapter()?.setCascadeControl?.({ paused: true, stageIndex: nextIdx });
      }
    });
    byId('cascade-next')?.addEventListener('click', () => {
      if (!lastCascadeState?.stages?.length) return;
      const cur = Math.max(0, lastCascadeState.stageIndex ?? 0);
      const nextIdx = Math.min(lastCascadeState.stages.length - 1, cur + 1);
      if (isUnavailable()) {
        fallbackCascadeStageIndex = nextIdx;
        updateFallbackCascadeBar();
      } else {
        getAdapter()?.setCascadeControl?.({ paused: true, stageIndex: nextIdx });
      }
    });
  }

  function markdownFragment(markdown, seen, { markers = [] } = {}) {
    const glossary = getGlossary();
    const lightbox = getLightbox();
    return renderMarkdownNode(
      getLessonRuntime().markdownToViewModel(markdown, {
        glossary: lesson.glossary,
        seen,
        definitions: lesson.markdownDefinitions,
        objectives: lesson?.objectives ?? [],
        entityCatalog: getCatalog(),
        markers,
      }),
      {
        renderGlossaryTerm: glossary?.renderTerm,
        renderObjectiveRef: glossary?.renderObjectiveRef,
        renderEntityRef: renderProseEntityRef,
        getLesson: () => lesson,
        isLessonMode: () => getWorkspace()?.mode === 'lesson',
        onExpandImage: (visual, trigger) => lightbox?.open(visual, trigger),
        getLocalAssetUrls,
        getIsLocalLesson: () => lessonSourceKind !== 'reference',
        getBundledAssets,
      },
    );
  }

  function renderCalloutBlock(callout, seen, { markers = [] } = {}) {
    const box = node('aside', 'lesson-callout');
    box.dataset.kind = callout.kind;
    const header = node('div', 'lesson-callout-header');
    header.append(node('span', 'lesson-callout-kicker', CALLOUT_LABELS[callout.kind] ?? callout.kind));
    if (callout.objectives?.length) {
      const refs = node('span', 'lesson-callout-refs');
      for (const objId of callout.objectives) {
        refs.append(node('span', 'lesson-callout-ref', `LO ${objId}`));
      }
      header.append(refs);
    }
    box.append(header);
    box.append(node('h3', 'lesson-callout-title', callout.title));
    const body = node('div', 'lesson-callout-body');
    body.append(markdownFragment(callout.promptMarkdown, seen, { markers }));
    box.append(body);
    if (callout.answerMarkdown) {
      const details = document.createElement('details');
      details.className = 'lesson-callout-answer';
      details.append(node('summary', '', 'Reveal explanation'));
      const answerBody = node('div', 'lesson-callout-answer-body');
      answerBody.append(markdownFragment(callout.answerMarkdown, seen, { markers }));
      details.append(answerBody);
      details.addEventListener('toggle', () => {
        syncScrollDrivenCascade();
        syncViewportAutoProseLabels();
      });
      box.append(details);
    }
    return box;
  }

  function renderObjectivesBlock(objectives) {
    const box = node('section', 'lesson-callout');
    box.dataset.kind = 'objectives';
    box.setAttribute('aria-label', 'Lesson objectives');
    const header = node('div', 'lesson-callout-header');
    header.append(node('span', 'lesson-callout-kicker', 'Lesson objectives'));
    box.append(header);
    const list = node('ol', 'lesson-objectives-list');
    for (const objective of objectives) {
      const item = node('li', 'lesson-objectives-item');
      item.append(node('span', 'lesson-objective-badge', objective.id), node('span', '', objective.text));
      list.append(item);
    }
    box.append(list);
    return box;
  }

  function cancelSceneFocusSettlement() {
    cancelSceneFocusSettlementFn();
    cancelSceneFocusSettlementFn = () => {};
  }

  function cancelCueScrollSettlement() {
    cancelCueScrollSettlementFn();
    cancelCueScrollSettlementFn = () => {};
  }

  function cancelScrollFrame() {
    if (scrollFrame) cancelAnimationFrame(scrollFrame);
    scrollFrame = 0;
  }

  function cancelSettlements() {
    cancelSceneFocusSettlement();
    cancelCueScrollSettlement();
    cancelScrollFrame();
  }

  function scrollCueIntoReadingBand(triggerElement) {
    cancelCueScrollSettlement();
    const destTop = cueTargetScrollTop({
      scrollTop: pageScroll.scrollTop,
      cueTop: triggerElement.getBoundingClientRect().top,
      clearanceTop: surfaceClearance(),
      viewportHeight: pageScroll.clientHeight,
      maxScrollTop: pageScroll.scrollHeight - pageScroll.clientHeight,
    });
    if (reducedMotionQuery.matches || Math.abs(destTop - pageScroll.scrollTop) < 1) {
      suppressLessonScroll = true;
      pageScroll.scrollTo({ top: destTop, behavior: 'instant' });
      suppressLessonScroll = false;
      navigation = Object.freeze({ ...navigation, lastScrollY: pageScroll.scrollTop });
      syncScrollDrivenCascade();
      syncViewportAutoProseLabels();
      return;
    }
    suppressLessonScroll = true;
    const cancel = settleAfterScroll(
      pageScroll,
      () => {
        if (cancelCueScrollSettlementFn === cancel) cancelCueScrollSettlementFn = () => {};
        suppressLessonScroll = false;
        navigation = Object.freeze({ ...navigation, lastScrollY: pageScroll.scrollTop });
        syncScrollDrivenCascade();
        syncViewportAutoProseLabels();
      },
      {
        timeoutMs: 750,
        onCancel: () => {
          suppressLessonScroll = false;
          if (cancelCueScrollSettlementFn === cancel) cancelCueScrollSettlementFn = () => {};
        },
      },
    );
    cancelCueScrollSettlementFn = cancel;
    pageScroll.scrollTo({ top: destTop, behavior: 'smooth' });
  }

  function activateSceneCue(sceneIndex, cueId, {
    stepId = null,
    reason = 'cue',
    triggerElement = null,
    demoElement = null,
  } = {}) {
    if (getExploreState() || !presentation) return;
    const wasUnlocked = Boolean(onBeforeSceneNavigate?.());
    const targetScene = activeScene(sceneIndex);
    if (!targetScene) return;
    cancelSceneFocusSettlement();
    const cue = cueId ? targetScene.cues?.find((entry) => entry.id === cueId) : null;
    const resolvedStepId = cue?.steps?.length
      ? (stepId && cue.steps.some((entry) => entry.id === stepId) ? stepId : cue.steps[0].id)
      : null;
    const target = activeCueTarget(targetScene, cueId, resolvedStepId);
    const changedScene = navigation.activeIndex !== sceneIndex;
    const changedCueOrStep = changedScene || activeCueId !== cueId || activeStepId !== resolvedStepId;
    activeCueId = cueId;
    activeStepId = resolvedStepId;
    activeCueSource = reason === 'demo' ? 'demo' : 'cue';
    activeDemoElement = reason === 'demo' ? demoElement : null;
    if (changedScene) {
      navigation = Object.freeze({ ...navigation, activeIndex: sceneIndex, lastReason: reason });
      fallbackCascadeStageIndex = 0;
    } else if (changedCueOrStep) {
      fallbackCascadeStageIndex = 0;
    }
    updateActivePresentation(sceneIndex, reason, { cueId, stepId: resolvedStepId });
    controller?.activate(sceneIndex, { cueId, stepId: resolvedStepId, reason, force: wasUnlocked });
    applyCascadeUiPolicy(target, { restart: changedCueOrStep });
    if (reason === 'cue-click' && triggerElement) {
      scrollCueIntoReadingBand(triggerElement);
    }
  }

  function findLessonVisual(id) {
    return lesson?.visuals?.find((item) => item.id === id) ?? null;
  }

  const renderDemoBlock = createDemoBlockRenderer({
    markdownFragment,
    findLessonVisual,
    resolveVisualUrl,
    isLessonInteractive: () => getWorkspace()?.mode === 'lesson' && !getExploreState(),
    activateSceneCue,
    registerDemoCueSyncer: (syncer) => { demoCueSyncers.push(syncer); },
    onExpandDemo: (payload, trigger) => getLightbox()?.openDemo(payload, trigger),
  });

  function renderBlockSequence(blocks, seen, { sceneIndex = null, markers = [] } = {}) {
    const fragment = document.createDocumentFragment();
    let currentGroup = null;
    let currentGroupId = null;

    const flushGroup = () => {
      currentGroup = null;
      currentGroupId = null;
    };

    for (const block of blocks) {
      if (block.type !== 'cue' || !block.group || block.group !== currentGroupId) {
        flushGroup();
      }
      if (block.type === 'markdown') {
        fragment.append(markdownFragment(block.markdown, seen, { markers }));
      } else if (block.type === 'callout') {
        fragment.append(renderCalloutBlock(block, seen, { markers }));
      } else if (block.type === 'demo') {
        fragment.append(renderDemoBlock(block, seen, { sceneIndex, markers }));
      } else if (block.type === 'cue' && sceneIndex !== null) {
        const triggerMode = block.trigger ?? 'both';
        const wrap = node('div', 'lesson-cue');
        wrap.dataset.sceneIndex = String(sceneIndex);
        wrap.dataset.cueId = block.id;
        wrap.dataset.cueTrigger = triggerMode;
        const button = node('button', 'lesson-cue-trigger');
        button.type = 'button';
        button.dataset.sceneIndex = String(sceneIndex);
        button.dataset.cueId = block.id;
        button.setAttribute('aria-pressed', 'false');
        button.append(node('span', 'lesson-cue-dot'), node('span', '', block.label));
        if (triggerMode === 'click') {
          button.append(node('span', 'lesson-cue-trigger-badge', 'Click'));
        }
        button.addEventListener('click', () => activateSceneCue(sceneIndex, block.id, {
          reason: 'cue-click',
          triggerElement: wrap,
        }));
        wrap.append(button);
        if (block.steps?.length) {
          const stepsRail = node('div', 'lesson-cue-steps');
          stepsRail.setAttribute('role', 'group');
          stepsRail.setAttribute('aria-label', `${block.label} steps`);
          const prevBtn = node('button', 'lesson-cue-step-nav', '←');
          prevBtn.type = 'button';
          prevBtn.setAttribute('aria-label', 'Previous step');
          prevBtn.addEventListener('click', () => {
            const curIdx = Math.max(0, block.steps.findIndex((s) => s.id === activeStepId));
            const nextStep = block.steps[Math.max(0, curIdx - 1)];
            if (nextStep) activateSceneCue(sceneIndex, block.id, { stepId: nextStep.id, reason: 'cue-click' });
          });
          stepsRail.append(prevBtn);
          const stepButtons = block.steps.map((step, idx) => {
            const sBtn = node('button', 'lesson-cue-step-btn', `${idx + 1}. ${step.label}`);
            sBtn.type = 'button';
            sBtn.dataset.stepId = step.id;
            sBtn.dataset.cueId = block.id;
            sBtn.setAttribute('aria-pressed', 'false');
            sBtn.addEventListener('click', () => activateSceneCue(sceneIndex, block.id, {
              stepId: step.id,
              reason: 'cue-click',
            }));
            stepsRail.append(sBtn);
            return { stepId: step.id, button: sBtn, stepIndex: idx };
          });
          const nextBtn = node('button', 'lesson-cue-step-nav', '→');
          nextBtn.type = 'button';
          nextBtn.setAttribute('aria-label', 'Next step');
          nextBtn.addEventListener('click', () => {
            const curIdx = Math.max(0, block.steps.findIndex((s) => s.id === activeStepId));
            const nextStep = block.steps[Math.min(block.steps.length - 1, curIdx + 1)];
            if (nextStep) activateSceneCue(sceneIndex, block.id, { stepId: nextStep.id, reason: 'cue-click' });
          });
          stepsRail.append(nextBtn);
          stepControls.push({
            sceneIndex,
            cueId: block.id,
            prevButton: prevBtn,
            nextButton: nextBtn,
            stepButtons,
          });
          wrap.append(stepsRail);
        }
        cueTriggers.push({ element: wrap, button, sceneIndex, cueId: block.id, trigger: triggerMode });
        if (block.group) {
          if (!currentGroup) {
            currentGroup = node('div', 'lesson-cue-group');
            currentGroup.setAttribute('role', 'group');
            currentGroup.dataset.cueGroup = block.group;
            currentGroupId = block.group;
            fragment.append(currentGroup);
          }
          currentGroup.append(wrap);
        } else {
          fragment.append(wrap);
        }
      }
    }
    return fragment;
  }

  function syncStageLegendAndCaption(scene, target, snapshot) {
    const captionEl = byId('stage-caption');
    const legendEl = byId('stage-legend');
    if (captionEl) {
      const captionText = target?.caption ?? scene?.caption ?? '';
      captionEl.textContent = captionText;
      captionEl.hidden = !captionText;
    }
    if (!legendEl) return;

    const legendMode = target?.legend ?? scene?.legend ?? 'off';
    if (!legendMode || legendMode === 'off') {
      legendEl.replaceChildren();
      legendEl.hidden = true;
      return;
    }

    const catalog = getCatalog();
    const selectedId = snapshot.selection?.selected ?? null;
    const emphasizedSet = new Set(snapshot.selection?.emphasized ?? []);
    const secondarySet = new Set(target?.selectionTiers?.secondary ?? []);
    const stripHemi = (ref) => ref.replace(/:[LR]$/, '');
    const rawIds = Array.isArray(legendMode)
      ? legendMode
      : snapshot.visibility.entities.filter((id) => id !== 'layer.cortex' && id !== 'layer.labels');
    const items = [];
    for (const rawId of rawIds) {
      const entity = catalog?.entitiesById?.[rawId];
      if (!entity) continue;
      const hasSelected = selectedId === rawId;
      const hasPrimary = hasSelected || emphasizedSet.has(rawId);
      const hasR = emphasizedSet.has(`${rawId}:R`);
      const hasL = emphasizedSet.has(`${rawId}:L`);
      const hasSec = secondarySet.has(rawId);
      const secR = secondarySet.has(`${rawId}:R`);
      const secL = secondarySet.has(`${rawId}:L`);
      const primR = hasPrimary || hasR;
      const primL = hasPrimary || hasL;
      const isFocused = hasPrimary || hasR || hasL;
      const hemiTag = primR && !primL ? 'R' : (primL && !primR ? 'L' : null);
      const li = node('li', 'stage-legend-item');
      const swatch = node('span', 'stage-legend-swatch');
      const color = entityColorById.get(rawId) ?? entityColorById.get(stripHemi(rawId));
      if (color) swatch.style.color = color;
      li.append(swatch, node('span', '', entity.label));
      if (primR && !primL && (secL || hasSec)) {
        li.append(node('span', 'stage-legend-role', '(R > L)'));
      } else if (primL && !primR && (secR || hasSec)) {
        li.append(node('span', 'stage-legend-role', '(L > R)'));
      } else if (!isFocused && (hasSec || secL || secR)) {
        const secHemi = secR && !secL ? 'R' : (secL && !secR ? 'L' : null);
        const roleParts = [secHemi, 'secondary'].filter(Boolean);
        li.append(node('span', 'stage-legend-role', `(${roleParts.join(' · ')})`));
      } else if (hemiTag || isFocused) {
        const roleParts = [hemiTag, isFocused ? 'focus' : null].filter(Boolean);
        li.append(node('span', 'stage-legend-role', `(${roleParts.join(' · ')})`));
      }
      items.push(li);
    }
    legendEl.replaceChildren(...items);
    legendEl.hidden = items.length === 0;
  }

  function renderLessonIdentity() {
    const statusLabel = presentation.statusLabel;
    byId('lesson-brand-title').textContent = lesson.title;
    const modeLessonBtn = byId('mode-lesson-btn');
    if (modeLessonBtn) {
      modeLessonBtn.setAttribute(
        'aria-label',
        `Lesson: ${lesson.title}${statusLabel ? ', Draft' : ''}`,
      );
      modeLessonBtn.title = lesson.title;
    }
    const headerStatus = byId('lesson-status');
    headerStatus.textContent = statusLabel ?? '';
    headerStatus.hidden = !statusLabel;
    document.title = `Brain Atlas — ${lesson.title}${statusLabel ? ` ${statusLabel}` : ''}`;
    if (skipLink) {
      skipLink.textContent = 'Skip to lesson';
      skipLink.href = '#lesson-reader';
    }
  }

  function renderAtlasIdentity() {
    getGlossary()?.close?.();
    document.querySelector('.brand')?.setAttribute('aria-label', 'Brain Atlas home');
    document.title = 'Brain Atlas — Explore the human visual system';
    if (skipLink) {
      skipLink.textContent = 'Skip to atlas';
      skipLink.href = '#stage';
    }
  }

  function createSlideEditFooter({ sceneIndex, sceneId, isOverview = false }) {
    const footer = node('div', 'scene-edit-footer');
    footer.dataset.sceneIndex = String(sceneIndex);
    footer.dataset.sceneId = String(sceneId ?? '');
    footer.setAttribute('role', 'group');
    footer.setAttribute(
      'aria-label',
      isOverview ? 'Overview editing actions' : `Slide ${sceneIndex + 1} editing actions`,
    );
    const row = node('div', 'scene-edit-footer-row');
    row.append(node('span', 'scene-edit-label', isOverview ? 'Overview' : `Slide ${sceneIndex + 1}`));
    const buttons = node('div', 'scene-edit-buttons');

    const editBtn = node('button', 'scene-edit-btn', isOverview ? 'Edit overview' : 'Edit slide');
    editBtn.type = 'button';
    editBtn.dataset.slideAction = 'edit';
    editBtn.dataset.sceneIndex = String(sceneIndex);
    editBtn.dataset.sceneId = String(sceneId ?? '');
    editBtn.setAttribute('aria-expanded', 'false');
    editBtn.setAttribute('aria-controls', 'lesson-inline-composer');
    editBtn.setAttribute('aria-label', isOverview ? 'Edit overview' : `Edit slide ${sceneIndex + 1}`);

    const insertBtn = node('button', 'scene-edit-btn', 'Insert slide');
    insertBtn.type = 'button';
    insertBtn.dataset.slideAction = 'insert';
    insertBtn.dataset.sceneIndex = String(sceneIndex);
    insertBtn.dataset.sceneId = String(sceneId ?? '');
    insertBtn.setAttribute('aria-expanded', 'false');
    insertBtn.setAttribute('aria-controls', 'lesson-inline-composer');
    insertBtn.setAttribute(
      'aria-label',
      isOverview ? 'Insert slide after overview' : `Insert slide after slide ${sceneIndex + 1}`,
    );

    const undoBtn = node('button', 'scene-edit-btn scene-edit-undo-btn', 'Undo');
    undoBtn.type = 'button';
    undoBtn.dataset.slideAction = 'undo';
    undoBtn.dataset.sceneIndex = String(sceneIndex);
    undoBtn.dataset.sceneId = String(sceneId ?? '');
    undoBtn.hidden = true;
    undoBtn.disabled = true;

    buttons.append(editBtn, insertBtn, undoBtn);
    row.append(buttons);
    const slot = node('div', 'scene-edit-composer-slot');
    footer.append(row, slot);
    return footer;
  }

  function renderLesson() {
    onBeforeRenderLesson?.();
    getGlossary()?.clear?.();
    activeCueId = null;
    activeStepId = null;
    activeCueSource = 'scroll';
    activeDemoElement = null;
    activeProseHighlight = null;
    lastCascadeState = null;
    lastCascadeStageKey = '';
    fallbackCascadeStageIndex = 0;
    cueTriggers = [];
    stepControls = [];
    demoCueSyncers = [];
    const seen = new Set();
    const statusLabel = presentation.statusLabel;
    renderLessonIdentity();
    const intro = byId('lesson-intro');
    const introMarkers = collectSceneMarkers(presentation.entryScene);
    intro.replaceChildren(
      lesson.introductionBlocks?.length
        ? renderBlockSequence(lesson.introductionBlocks, seen, { markers: introMarkers })
        : markdownFragment(lesson.introductionMarkdown, seen, { markers: introMarkers }),
    );
    const title = intro.querySelector('h1');
    if (title) {
      title.id = 'lesson-title';
      title.tabIndex = -1;
    }
    if (lesson.objectives?.length) {
      intro.append(renderObjectivesBlock(lesson.objectives));
    }
    const meta = node('div', 'lesson-meta');
    if (statusLabel) {
      const status = node('span', 'lesson-status', statusLabel);
      status.setAttribute('aria-label', 'Lesson status: Draft');
      meta.append(status);
    }
    const sourceBadge = node('span', '', '');
    sourceBadge.dataset.lessonSourceBadge = 'true';
    meta.append(sourceBadge);
    meta.append(node('span', '', `${presentation.scenes.length} scenes`), node('span', '', 'Data, models & limitations disclosed'));
    intro.append(meta);
    if (presentation.entryScene) {
      intro.append(createSlideEditFooter({
        sceneIndex: -1,
        sceneId: presentation.entryScene.id,
        isOverview: true,
      }));
    }
    refreshSourceMetadata(lessonSourceKind);

    const fragment = document.createDocumentFragment();
    sceneCards = presentation.scenes.map((scene, index) => {
      const card = node('section', 'lesson-scene');
      card.id = `scene-${scene.id}`;
      card.dataset.sceneIndex = index;
      card.setAttribute('aria-label', `Scene ${index + 1}: ${scene.title}`);
      const rail = node('div', 'scene-rail');
      rail.append(node('span', 'scene-number', String(index + 1).padStart(2, '0')));
      const content = node('div', 'scene-copy');
      const sceneMarkers = collectSceneMarkers(scene);
      content.append(
        scene.blocks?.length
          ? renderBlockSequence(scene.blocks, seen, { sceneIndex: index, markers: sceneMarkers })
          : markdownFragment(scene.proseMarkdown, seen, { markers: sceneMarkers }),
      );
      const heading = content.querySelector('h1, h2, h3, h4, h5, h6');
      if (heading) heading.tabIndex = -1;
      content.append(createSlideEditFooter({
        sceneIndex: index,
        sceneId: scene.id,
        isOverview: false,
      }));
      card.append(rail, content);
      fragment.append(card);
      return card;
    });
    sceneContainer.replaceChildren(fragment);
    onAfterRenderLesson?.();
    getVisuals()?.renderSelector?.();
  }

  function syncSceneTransport(index) {
    const isEntry = index === -1;
    const isComplete = index === presentation.scenes.length - 1;
    const previous = byId('scene-previous');
    const next = byId('scene-next');
    const rendererUnavailable = isUnavailable();
    app.dataset.lessonCompletion = String(isComplete);
    byId('scene-position').textContent = isEntry
      ? 'Scroll to begin'
      : (isComplete ? 'Lesson complete' : `Scene ${index + 1} of ${presentation.scenes.length}`);
    previous.disabled = isEntry;
    const hasPredictIntro = Boolean(
      lesson?.introductionBlocks?.some((b) => b.type === 'callout' && b.kind === 'predict'),
    );
    previous.textContent = isComplete
      ? (hasPredictIntro ? '← Review prediction' : '← Review opening')
      : '← Previous';
    next.disabled = isComplete && rendererUnavailable;
    next.textContent = isComplete
      ? (rendererUnavailable ? 'Atlas unavailable' : 'Go to Atlas →')
      : 'Next →';
  }

  function updateActivePresentation(index, reason = 'initial', {
    cueId = activeCueId,
    stepId = activeStepId,
    snapshot,
    visualId,
    suppressAssistantInvalidation = false,
  } = {}) {
    const scene = activeScene(index);
    const target = activeCueTarget(scene, cueId, stepId);
    const resolvedSnapshot = snapshot ?? target.snapshot;
    const resolvedVisualId = visualId ?? resolvedSnapshot.visual.id;
    sceneCards.forEach((card, cardIndex) => {
      const active = cardIndex === index;
      card.classList.toggle('is-active', active);
      if (active) card.setAttribute('aria-current', 'step'); else card.removeAttribute('aria-current');
    });
    let activeCueOrder = -1;
    if (cueId) {
      activeCueOrder = cueTriggers.findIndex((t) => t.sceneIndex === index && t.cueId === cueId);
    }
    cueTriggers.forEach((trigger, triggerIdx) => {
      const pressed = trigger.sceneIndex === index && trigger.cueId === cueId;
      trigger.button.setAttribute('aria-pressed', String(pressed));
      let state = 'upcoming';
      if (pressed) state = 'active';
      else if (trigger.sceneIndex < index) state = 'passed';
      else if (trigger.sceneIndex === index && activeCueOrder !== -1 && triggerIdx < activeCueOrder) state = 'passed';
      trigger.element.dataset.cueState = state;
    });
    for (const ctrl of stepControls) {
      const cueActive = ctrl.sceneIndex === index && ctrl.cueId === cueId;
      const currentStepIdx = cueActive
        ? Math.max(0, ctrl.stepButtons.findIndex((b) => b.stepId === (target?.stepId ?? stepId)))
        : -1;
      ctrl.stepButtons.forEach(({ stepId: btnStepId, button }) => {
        button.setAttribute('aria-pressed', String(cueActive && btnStepId === (target?.stepId ?? stepId)));
      });
      ctrl.prevButton.disabled = !cueActive || currentStepIdx <= 0;
      ctrl.nextButton.disabled = !cueActive || currentStepIdx >= ctrl.stepButtons.length - 1;
    }
    for (const syncer of demoCueSyncers) {
      if (syncer.sceneIndex === index) syncer.sync(cueId ?? null);
    }
    const rendererAdapter = getAdapter();
    rendererAdapter?.setSelectionTiers?.(target?.selectionTiers?.secondary ?? []);
    rendererAdapter?.setVisualOverlays?.(target?.visualOverlays ?? EMPTY_VISUAL_OVERLAYS);
    const panels = getPanels();
    panels?.syncAnatomyAvailability?.(resolvedSnapshot);
    getVisuals()?.show?.(resolvedVisualId, resolvedSnapshot.visual.layout);
    syncStageLegendAndCaption(scene, target, resolvedSnapshot);
    if (isUnavailable()) {
      updateFallbackCascadeBar();
    }
    syncProseEntityRefStates(resolvedSnapshot);
    syncViewportAutoProseLabels();
    const isEntry = index === -1;
    const count = presentation.scenes.length;
    byId('scene-count').textContent = isEntry ? 'Topic overview' : `Scene ${index + 1} of ${count}`;
    byId('stage-heading').textContent = isEntry ? lesson.title : scene.title;
    const isComplete = index === count - 1;
    syncSceneTransport(index);
    const stageFallbackMsg = byId('stage-fallback')?.querySelector('#fallback-message');
    if (stageFallbackMsg) {
      stageFallbackMsg.textContent = isEntry
        ? `Topic overview: ${lesson.title}. Scroll to begin the first scene; Model & sources describes the displayed pathway.`
        : `Current scene: ${scene.title}. Refer to the active lesson section and Model & sources for its anatomy and limitations.`;
    }
    panels?.renderFidelity?.(index);
    const isAiDraft = lesson?.status === 'draft'
      && (lesson.introductionBlocks ?? []).some(
        (b) => b?.type === 'callout'
          && b?.kind === 'boundary'
          && b?.title === 'AI-generated · may contain mistakes · unreviewed',
      );
    const cueAnnouncement = reason === 'cue' || reason === 'cue-click' || reason === 'demo' ? `: ${target.label}` : '';
    byId('announcer').textContent = reason === 'initial'
      ? ''
      : (isAiDraft
        ? (isEntry
          ? 'Draft lesson overview.'
          : (isComplete
            ? `Draft lesson complete. Scene ${index + 1} of ${count}.`
            : `Scene ${index + 1} of ${count}.`))
        : (isEntry
          ? `Topic overview: ${lesson.title}`
          : (isComplete
            ? `Lesson complete. Scene ${index + 1}: ${scene.title}${cueAnnouncement}`
            : `Scene ${index + 1}: ${scene.title}${cueAnnouncement}`)));
    const fieldset = byId('viewer-controls-fieldset');
    const unlocked = Boolean(isLessonSceneUnlocked());
    if (fieldset) fieldset.disabled = !unlocked;
    const policyNote = byId('viewer-policy-note');
    if (policyNote && !unlocked) {
      policyNote.textContent = 'This lesson scene controls the display. Use the Unlock 3D icon on the stage to explore freely.';
    }
    // Heading/visual reflow can trigger scroll anchoring. That is not reading input.
    if (navigation) {
      navigation = Object.freeze({ ...navigation, lastScrollY: pageScroll.scrollTop });
    }
    const lessonViewKey = `${index}:${cueId ?? ''}:${stepId ?? ''}`;
    if (!suppressAssistantInvalidation && lastLessonPresentationKey && lastLessonPresentationKey !== lessonViewKey) {
      invalidateAssistantView();
    } else {
      getAssistantPanel()?.syncAvailability?.();
    }
    lastLessonPresentationKey = lessonViewKey;
  }

  function focusSceneAfterScroll(target) {
    cancelSceneFocusSettlement();
    if (reducedMotionQuery.matches) {
      target.focus({ preventScroll: true });
      return;
    }
    const cancel = settleAfterScroll(
      pageScroll,
      () => {
        if (cancelSceneFocusSettlementFn === cancel) cancelSceneFocusSettlementFn = () => {};
        target.focus({ preventScroll: true });
        syncScrollDrivenCascade();
        syncViewportAutoProseLabels();
      },
      {
        timeoutMs: 700,
        onCancel: () => {
          if (cancelSceneFocusSettlementFn === cancel) cancelSceneFocusSettlementFn = () => {};
        },
      },
    );
    cancelSceneFocusSettlementFn = cancel;
  }

  function scrollToSurfaceTarget(target) {
    pageScroll.scrollTo({
      top: targetScrollTop({
        scrollTop: pageScroll.scrollTop,
        targetTop: target.getBoundingClientRect().top,
        clearanceTop: surfaceClearance(),
        maxScrollTop: pageScroll.scrollHeight - pageScroll.clientHeight,
      }),
      behavior: reducedMotionQuery.matches ? 'instant' : 'smooth',
    });
  }

  function activateSceneInPlace(sceneIndex) {
    if (getExploreState() || !presentation || !navigation) return false;
    const targetScene = activeScene(sceneIndex);
    if (!targetScene) return false;
    if (navigation.activeIndex === sceneIndex) return true;
    const wasUnlocked = Boolean(onBeforeSceneNavigate?.());
    cancelCueScrollSettlement();
    cancelSceneFocusSettlement();
    activeCueId = null;
    activeStepId = null;
    activeCueSource = 'scroll';
    activeDemoElement = null;
    fallbackCascadeStageIndex = 0;
    navigation = Object.freeze({ ...navigation, activeIndex: sceneIndex, lastReason: 'edit' });
    updateActivePresentation(sceneIndex, 'edit', { cueId: null, stepId: null });
    controller?.activate(sceneIndex, { cueId: null, stepId: null, reason: 'edit', force: wasUnlocked });
    applyCascadeUiPolicy(activeCueTarget(targetScene, null, null), { restart: true });
    return true;
  }

  function applyExplicitNavigation(next) {
    if (next === navigation) return;
    onBeforeSceneNavigate?.();
    cancelCueScrollSettlement();
    navigation = next;
    activeCueId = null;
    activeStepId = null;
    activeCueSource = 'scroll';
    activeDemoElement = null;
    fallbackCascadeStageIndex = 0;
    const target = activeCueTarget(activeScene(next.activeIndex), null, null);
    updateActivePresentation(next.activeIndex, next.lastReason, { cueId: null, stepId: null });
    if (controller) controller.activate(next.activeIndex, { cueId: null, stepId: null, reason: next.lastReason });
    applyCascadeUiPolicy(target, { restart: true });
    const destination = next.activeIndex === -1 ? byId('lesson-intro') : sceneCards[next.activeIndex];
    if (destination) {
      const focusTarget = destination.querySelector?.('h1, h2, h3, h4, h5, h6') ?? destination;
      scrollToSurfaceTarget(focusTarget);
      focusSceneAfterScroll(focusTarget);
    }
  }

  function moveExplicit(delta) {
    if (getExploreState()) return;
    applyExplicitNavigation(moveScene(navigation, delta));
  }

  function reviewLessonOpening() {
    if (getExploreState()) return;
    const firstIndex = navigation.hasEntryScene ? -1 : 0;
    let next = navigation;
    while (next.activeIndex > firstIndex) next = moveScene(next, -1);
    applyExplicitNavigation(next);
  }

  function scrollCueForScene(sceneIndex) {
    const cueLine = cueActivationLine({
      clearanceTop: surfaceClearance(),
      viewportHeight: pageScroll.clientHeight,
    });
    let matched = null;
    for (const trigger of cueTriggers) {
      if (trigger.sceneIndex !== sceneIndex) continue;
      if (trigger.trigger === 'click') continue;
      if (trigger.element.getBoundingClientRect().top <= cueLine) matched = trigger.cueId;
    }
    return matched;
  }

  function onScroll() {
    if (getExploreState() || suppressLessonScroll || scrollFrame) return;
    scrollFrame = requestAnimationFrame(() => {
      scrollFrame = 0;
      if (getExploreState()) return;
      const surfaceRect = pageScroll.getBoundingClientRect();
      const surfaceTop = surfaceRect.top;
      const next = updateSceneFromScroll(navigation, {
        anchorTops: relativeAnchorTops(
          sceneCards.map((card) => card.getBoundingClientRect().top),
          surfaceTop,
        ),
        viewportHeight: pageScroll.clientHeight,
        scrollY: pageScroll.scrollTop,
      });
      const sceneChanged = next.activeIndex !== navigation.activeIndex;
      let keepDemoCue = false;
      if (!sceneChanged && activeCueSource === 'demo' && activeDemoElement) {
        const demoRect = activeDemoElement.getBoundingClientRect();
        keepDemoCue = demoRect.bottom > surfaceTop + 32 && demoRect.top < surfaceRect.bottom - 32;
      }
      const scrollMatchedCueId = keepDemoCue ? activeCueId : scrollCueForScene(next.activeIndex);
      const activeTriggerIdx = !sceneChanged && activeCueId
        ? cueTriggers.findIndex((t) => t.sceneIndex === next.activeIndex && t.cueId === activeCueId)
        : -1;
      const activeTrigger = activeTriggerIdx >= 0 ? cueTriggers[activeTriggerIdx] : null;
      const scrollMatchedIdx = scrollMatchedCueId
        ? cueTriggers.findIndex((t) => t.sceneIndex === next.activeIndex && t.cueId === scrollMatchedCueId)
        : -1;
      const keepClickCue = !sceneChanged
        && activeTrigger?.trigger === 'click'
        && (scrollMatchedCueId === null || scrollMatchedIdx < activeTriggerIdx);
      const nextCueId = (keepDemoCue || keepClickCue) ? activeCueId : scrollMatchedCueId;
      const cueChanged = nextCueId !== activeCueId;
      if (!sceneChanged && cueChanged && isAssistantLessonBusy?.()) {
        syncScrollDrivenCascade();
        syncViewportAutoProseLabels();
        return;
      }
      navigation = next;
      if (sceneChanged || cueChanged) {
        const wasUnlocked = Boolean(onBeforeSceneNavigate?.());
        const cue = nextCueId
          ? activeScene(next.activeIndex)?.cues?.find((entry) => entry.id === nextCueId)
          : null;
        activeCueId = nextCueId;
        activeStepId = cue?.steps?.length ? cue.steps[0].id : null;
        fallbackCascadeStageIndex = 0;
        if (sceneChanged || (!keepDemoCue && !keepClickCue)) {
          activeCueSource = 'scroll';
          activeDemoElement = null;
        }
        const target = activeCueTarget(activeScene(next.activeIndex), activeCueId, activeStepId);
        const reason = sceneChanged ? next.lastReason : 'cue';
        updateActivePresentation(next.activeIndex, reason, { cueId: activeCueId, stepId: activeStepId });
        if (controller) controller.activate(next.activeIndex, { cueId: activeCueId, stepId: activeStepId, reason, force: wasUnlocked });
        applyCascadeUiPolicy(target, { restart: true });
      } else {
        syncScrollDrivenCascade();
        syncViewportAutoProseLabels();
      }
    });
  }

  function onPageScrollKey(event) {
    const target = event.target;
    const targetInDialog = typeof Element !== 'undefined' && target instanceof Element && Boolean(target.closest('dialog'));
    const action = pageScrollKeyAction({
      key: event.key,
      code: event.code,
      shiftKey: event.shiftKey,
      altKey: event.altKey,
      ctrlKey: event.ctrlKey,
      metaKey: event.metaKey,
      targetHasScrollContext: pageScroll.contains(target)
        || byId('fidelity-panel').contains(target)
        || byId('anatomy-inspector').contains(target)
        || targetInDialog,
      targetKind: keyboardTargetKind(target),
      blocked: Boolean(getPanels()?.isDisclosureLocked)
        || Boolean(getExploreState())
        || Boolean(document.querySelector('dialog:modal')),
    });
    if (!action) return;

    event.preventDefault();
    const pageStep = pageScroll.clientHeight * 0.9;
    if (action === 'start') pageScroll.scrollTo({ top: 0, behavior: 'auto' });
    else if (action === 'end') pageScroll.scrollTo({ top: pageScroll.scrollHeight, behavior: 'auto' });
    else pageScroll.scrollBy({
      top: action === 'page-forward' ? pageStep : -pageStep,
      behavior: 'auto',
    });
  }

  function bindNavigation() {
    byId('scene-previous').addEventListener('click', () => {
      if (app.dataset.lessonCompletion === 'true') reviewLessonOpening();
      else moveExplicit(-1);
    });
    byId('scene-next').addEventListener('click', (event) => {
      if (app.dataset.lessonCompletion === 'true') {
        if (!isUnavailable()) leaveLessonForAtlas(event.currentTarget);
      } else moveExplicit(1);
    });
    byId('scene-skip').addEventListener('click', () => controller?.skip());
    bindCascadeControls();
    skipLink?.addEventListener('click', (event) => {
      event.preventDefault();
      if (getWorkspace()?.mode === 'atlas') {
        byId(isUnavailable() ? 'stage-fallback' : 'stage').focus({ preventScroll: true });
        return;
      }
      const target = byId('lesson-title') ?? byId('lesson-reader');
      scrollToSurfaceTarget(target);
      focusSceneAfterScroll(target);
    });
    document.querySelector('.brand')?.addEventListener('click', (event) => {
      if (event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      event.preventDefault();
      if (getWorkspace()?.mode === 'lesson') {
        leaveLessonForAtlas(event.currentTarget);
      } else {
        byId('atlas-heading').focus({ preventScroll: true });
      }
    });
    pageScroll.addEventListener('scroll', onScroll, { passive: true });
    addEventListener('resize', () => {
      if (getWorkspace()?.mode === 'lesson' && !getExploreState()) {
        syncScrollDrivenCascade();
        syncViewportAutoProseLabels();
      }
    });
    addEventListener('keydown', onPageScrollKey);
  }

  function createCurrentController() {
    const rendererAdapter = getAdapter();
    if (!rendererAdapter) {
      controller = null;
      return;
    }
    controller = createLessonSceneController({
      scenes: presentation.scenes,
      entryScene: presentation.entryScene,
      initialIndex: navigation.activeIndex,
      initialCueId: activeCueId,
      initialStepId: activeStepId,
      adapter: rendererAdapter,
      reducedMotion: reducedMotionQuery.matches,
      onChange(state) {
        if (state.status === 'error') {
          showRendererFallback('The current 3D scene could not be displayed. The lesson and Model & sources remain available.');
        }
      },
    });
    controller.setReady();
  }

  function activatePreparedLesson(candidate, {
    sourceKind = 'reference',
    initialIndex = null,
    resumeToken = null,
    refreshDeclaredAssets = false,
  } = {}) {
    const rendererAdapter = getAdapter();
    const visuals = getVisuals();
    const retainLesson = lessonDomMatchesCurrent && resumeToken && lesson === candidate.lesson
      && (!rendererAdapter || controller?.state.status === 'ready');
    getPanels()?.resetAnatomyInspector?.();
    lessonSourceKind = sourceKind;
    lesson = candidate.lesson;
    presentation = candidate.presentation;
    const startIndex = initialIndex ?? (presentation.entryScene ? -1 : 0);
    const resumeVisualId = resumeToken?.selectedVisualId ?? null;
    navigation = createSceneNavigationState(presentation.scenes.length, startIndex, {
      hasEntryScene: Boolean(presentation.entryScene),
      initialScrollY: resumeToken ? resumeToken.scrollTop : null,
    });
    visuals?.setSelectedVisualId?.(
      resumeVisualId ?? activeScene(navigation.activeIndex).snapshot.visual.id,
    );
    const scrollTop = resumeToken?.scrollTop ?? 0;
    if (retainLesson) {
      activeCueId = resumeToken?.activeCueId ?? null;
      activeStepId = resumeToken?.activeStepId ?? null;
      renderLessonIdentity();
      if (refreshDeclaredAssets) refreshRenderedDeclaredAssets();
    } else {
      visuals?.reset?.();
      lessonDomMatchesCurrent = false;
      renderLesson();
      lessonDomMatchesCurrent = true;
      activeCueId = resumeToken?.activeCueId ?? null;
      activeStepId = resumeToken?.activeStepId ?? null;
      refreshAdapter();
      createCurrentController();
    }
    if (resumeToken && controller) {
      controller.restore(resumeToken.snapshot, {
        activeIndex: navigation.activeIndex,
        activeCueId,
        activeStepId,
        reducedMotion: reducedMotionQuery.matches,
      });
    }
    const activeTarget = activeCueTarget(activeScene(navigation.activeIndex), activeCueId, activeStepId);
    updateActivePresentation(navigation.activeIndex, resumeToken ? 'workspace-resume' : 'initial', {
      cueId: activeCueId,
      stepId: activeStepId,
      snapshot: resumeToken?.snapshot ?? activeTarget.snapshot,
      visualId: visuals?.selectedVisualId,
      suppressAssistantInvalidation: true,
    });
    applyCascadeUiPolicy(activeTarget, { restart: !resumeToken });
    const currentAdapter = getAdapter();
    if (currentAdapter) {
      currentAdapter.resizeToStage?.();
      const panelSnapshot = resumeToken?.snapshot ?? activeTarget.snapshot;
      const runtimeCatalog = createLessonRuntimeCatalog(getCatalog(), lesson);
      currentAdapter.syncExplorePanel(createExplorePanelModel(panelSnapshot, runtimeCatalog));
      currentAdapter.endExplore();
    }
    pageScroll.scrollTo({ top: scrollTop, behavior: 'instant' });
    if (['ready', 'fallback'].includes(app.dataset.state)) {
      setTopbarStatus(sourceKind === 'local' ? 'Not saved' : '');
    }
    onDebugStateChanged();
  }

  function getState() {
    return {
      lesson,
      presentation,
      navigation,
      controller,
      lessonSourceKind,
      activeCueId,
      activeStepId,
      lessonDomMatchesCurrent,
    };
  }

  function restoreState(prev) {
    if (!prev) return;
    if ('lesson' in prev) lesson = prev.lesson;
    if ('presentation' in prev) presentation = prev.presentation;
    if ('navigation' in prev) navigation = prev.navigation;
    if ('activeCueId' in prev) activeCueId = prev.activeCueId;
    if ('activeStepId' in prev) activeStepId = prev.activeStepId;
    if ('lessonSourceKind' in prev) lessonSourceKind = prev.lessonSourceKind;
  }

  function setEntityColors(entries) {
    entityColorById.clear();
    if (!entries) return;
    for (const [id, color] of entries) {
      if (id && color) entityColorById.set(id, color);
    }
  }

  function getDebugState() {
    return {
      lesson,
      presentation,
      navigation,
      controllerState: controller?.state ?? null,
      activeCueId: controller?.state?.activeCueId ?? activeCueId,
      activeStepId: controller?.state?.activeStepId ?? activeStepId,
      sourceKind: lessonSourceKind,
    };
  }

  function refreshSourceMetadata(nextKind = lessonSourceKind) {
    lessonSourceKind = nextKind;
    const badge = byId('lesson-intro')?.querySelector?.('[data-lesson-source-badge="true"]');
    if (!badge) return;
    if (nextKind === 'local') {
      badge.textContent = 'Session only · not saved';
      badge.hidden = false;
    } else if (nextKind === 'override') {
      badge.textContent = 'Customized local copy';
      badge.hidden = false;
    } else if (nextKind === 'custom') {
      badge.textContent = 'Saved in this browser';
      badge.hidden = false;
    } else {
      badge.textContent = '';
      badge.hidden = true;
    }
  }

  return {
    getState,
    restoreState,
    setSourceKind: (kind) => { lessonSourceKind = kind; },
    refreshSourceMetadata,
    setDomMatchesCurrent: (val) => { lessonDomMatchesCurrent = Boolean(val); },
    clearController: () => { controller = null; },
    createCurrentController,
    getController: () => controller,
    setEntityColors,
    activeScene,
    activeCueTarget,
    activeSceneWithFidelity,
    getActiveEntityNote,
    refreshRenderedDeclaredAssets,
    renderLessonIdentity,
    renderAtlasIdentity,
    renderLesson,
    syncSceneTransport,
    updateActivePresentation,
    applyCascadeUiPolicy,
    renderCascadeBar,
    updateFallbackCascadeBar,
    syncScrollDrivenCascade,
    syncViewportAutoProseLabels,
    clearTransientHighlights,
    cancelSettlements,
    cancelSceneFocusSettlement,
    cancelCueScrollSettlement,
    cancelScrollFrame,
    setSuppressLessonScroll: (val) => { suppressLessonScroll = Boolean(val); },
    activatePreparedLesson,
    bindNavigation,
    getDebugState,
    applyExplicitNavigation,
    activateSceneInPlace,
    activateSceneCue,
  };
}
