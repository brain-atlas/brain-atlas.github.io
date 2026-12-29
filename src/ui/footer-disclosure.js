/**
 * Shared, model-aware, memory-only pre-download disclosure controller.
 *
 * Pure DOM + timer helper with zero `src/llm/*`, storage, or cookie imports
 * so both the slim entry bundle (`bootstrap.js` inline lesson bar) and the
 * lazy-loaded `#assistant-drawer` share identical 10-second collapse,
 * focus-safety, and model-switch/fallback reset semantics.
 *
 * Invariants:
 * - Zero cookies, zero `localStorage`/`sessionStorage` writes.
 * - Stays visible during uncached model downloads and automatic fallback
 *   (e.g. Qwen3 -> LFM2.5 `<$10M` cap) until 10s elapse after display.
 * - Never collapses while focus is inside a disclosure link; defers until
 *   focus leaves the container.
 */

export const FOOTER_AUTO_COLLAPSE_MS = 10_000;

export function createFooterDisclosureController({
  document: doc = globalThis.document,
  collapseMs = FOOTER_AUTO_COLLAPSE_MS,
} = {}) {
  const dismissedModelIds = new Set();
  const timersByModelId = new Map();
  const activeElementsByModelId = new Map();
  const containerNodes = new WeakMap();
  const listeners = new Set();
  let lastActiveModelId = null;

  function getActiveElements(modelId) {
    const set = activeElementsByModelId.get(modelId);
    return set ? [...set].filter((el) => el && el.isConnected !== false) : [];
  }

  function trackElement(modelId, el, active) {
    if (!modelId || !el) return;
    if (!activeElementsByModelId.has(modelId)) {
      activeElementsByModelId.set(modelId, new Set());
    }
    const set = activeElementsByModelId.get(modelId);
    if (active) set.add(el);
    else set.delete(el);
  }

  function clearTimer(modelId) {
    const timer = timersByModelId.get(modelId);
    if (timer !== undefined) {
      clearTimeout(timer);
      timersByModelId.delete(modelId);
    }
  }

  function clearAllTimers() {
    for (const timer of timersByModelId.values()) {
      clearTimeout(timer);
    }
    timersByModelId.clear();
  }

  function notify() {
    for (const cb of listeners) {
      try {
        cb();
      } catch {
        // Never break other surfaces on listener error.
      }
    }
  }

  function isNodeInsideAny(target, elements) {
    if (!target) return false;
    return elements.some((el) => el && typeof el.contains === 'function' && el.contains(target));
  }

  function isElementFocused(elements) {
    return isNodeInsideAny(doc?.activeElement, elements);
  }

  function isEligible(state) {
    if (!state) return false;
    if (state.assistantMode === 'deterministic') return false;
    const modelId = state.selectedModelId || '';
    if (!modelId) return false;
    if (state.selectedModelCached ?? state.hasCachedModel) return false;
    if (state.modelStatus?.state === 'ready') return false;
    if (state.modelStatus?.modelId === 'local-gguf' && state.modelStatus?.state !== 'idle') {
      return false;
    }
    return !dismissedModelIds.has(modelId);
  }

  function scheduleCollapse(modelId, elements = []) {
    if (!modelId) return;
    for (const el of elements) trackElement(modelId, el, true);
    if (dismissedModelIds.has(modelId) || timersByModelId.has(modelId)) {
      return;
    }
    const timer = setTimeout(() => {
      timersByModelId.delete(modelId);
      const currentEls = getActiveElements(modelId);
      if (isElementFocused(currentEls)) {
        const attached = new Set();
        const onFocusOut = (event) => {
          const liveEls = getActiveElements(modelId);
          const nextTarget = event?.relatedTarget ?? null;
          if (isNodeInsideAny(nextTarget, liveEls) || (!nextTarget && isElementFocused(liveEls))) {
            return;
          }
          for (const node of attached) {
            node?.removeEventListener?.('focusout', onFocusOut);
          }
          dismissedModelIds.add(modelId);
          notify();
        };
        for (const el of currentEls) {
          if (el && typeof el.addEventListener === 'function') {
            el.addEventListener('focusout', onFocusOut);
            attached.add(el);
          }
        }
        return;
      }
      dismissedModelIds.add(modelId);
      notify();
    }, Math.max(0, collapseMs));
    if (typeof timer?.unref === 'function') {
      timer.unref();
    }
    timersByModelId.set(modelId, timer);
  }

  function syncModelChange(modelId) {
    if (!modelId) return;
    if (lastActiveModelId && lastActiveModelId !== modelId) {
      dismissedModelIds.delete(modelId);
      clearTimer(modelId);
    }
    lastActiveModelId = modelId;
  }

  function resetModel(modelId) {
    if (!modelId) {
      dismissedModelIds.clear();
      clearAllTimers();
      notify();
      return;
    }
    dismissedModelIds.delete(modelId);
    clearTimer(modelId);
    notify();
  }

  function renderInto(containerEl, footer, { active = true } = {}) {
    if (!containerEl) return false;
    const modelId = footer?.modelId || lastActiveModelId || '';
    if (!active || !footer?.visible) {
      if (modelId) trackElement(modelId, containerEl, false);
      containerEl.hidden = true;
      return false;
    }
    if (footer.modelId) trackElement(footer.modelId, containerEl, true);
    let nodes = containerNodes.get(containerEl);
    if (!nodes) {
      const textNode = doc.createTextNode('');
      const licenseA = doc.createElement('a');
      licenseA.target = '_blank';
      licenseA.rel = 'noopener noreferrer';
      const sepSpan = doc.createElement('span');
      sepSpan.setAttribute('aria-hidden', 'true');
      sepSpan.append(doc.createTextNode('·'));
      const changesA = doc.createElement('a');
      changesA.target = '_blank';
      changesA.rel = 'noopener noreferrer';
      containerEl.replaceChildren(textNode, licenseA, sepSpan, changesA);
      nodes = { textNode, licenseA, changesA };
      containerNodes.set(containerEl, nodes);
    }
    if (nodes.textNode.textContent !== footer.text) nodes.textNode.textContent = footer.text;
    if (nodes.licenseA.href !== footer.licenseUrl) nodes.licenseA.href = footer.licenseUrl;
    if (nodes.licenseA.textContent !== footer.licenseText) nodes.licenseA.textContent = footer.licenseText;
    if (nodes.changesA.href !== footer.changesUrl) nodes.changesA.href = footer.changesUrl;
    if (nodes.changesA.textContent !== footer.changesText) nodes.changesA.textContent = footer.changesText;
    containerEl.hidden = false;
    return true;
  }

  function subscribe(cb) {
    if (typeof cb !== 'function') return () => {};
    listeners.add(cb);
    return () => listeners.delete(cb);
  }

  return Object.freeze({
    isEligible,
    syncModelChange,
    scheduleCollapse,
    resetModel,
    clearAllTimers,
    renderInto,
    subscribe,
  });
}
