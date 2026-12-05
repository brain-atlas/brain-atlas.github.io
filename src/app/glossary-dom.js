import { targetScrollTop } from '../ui/scroll-surface.js';
import { node } from './dom.js';

export function createGlossaryController({ app, pageScroll, surfaceClearance }) {
  let activeGlossary = null;
  let glossaryPinned = false;
  let openedViaFocus = false;
  const glossaryDefinitions = node('div');
  glossaryDefinitions.id = 'lesson-glossary-definitions';
  app.append(glossaryDefinitions);

  function close() {
    if (activeGlossary) {
      const { button, definition } = activeGlossary;
      try {
        if (typeof definition.hidePopover === 'function' && definition.matches(':popover-open')) {
          definition.hidePopover();
        }
      } catch {
        // Fallback when Popover API is unavailable.
      }
      definition.hidden = true;
      button.setAttribute('aria-expanded', 'false');
    }
    activeGlossary = null;
    glossaryPinned = false;
    openedViaFocus = false;
  }

  function position() {
    if (!activeGlossary) return;
    const { button, definition } = activeGlossary;
    const anchor = button.getBoundingClientRect();
    const viewport = window.visualViewport;
    const left = (viewport?.offsetLeft ?? 0) + 8;
    const top = Math.max(viewport?.offsetTop ?? 0, document.querySelector('.topbar').getBoundingClientRect().bottom) + 8;
    const right = left + (viewport?.width ?? innerWidth) - 16;
    const transport = document.querySelector('.scene-transport');
    const bottom = Math.min(
      (viewport?.offsetTop ?? 0) + (viewport?.height ?? innerHeight),
      getComputedStyle(transport).position === 'fixed' ? transport.getBoundingClientRect().top : Infinity,
    ) - 8;
    const isVisible = typeof button.checkVisibility === 'function'
      ? button.checkVisibility()
      : button.getClientRects().length > 0;
    if (!isVisible || anchor.bottom < top || anchor.top > bottom) {
      close();
      return;
    }
    definition.style.maxWidth = `${right - left}px`;
    definition.style.maxHeight = `${bottom - top}px`;
    const above = Math.max(0, anchor.top - top);
    const below = Math.max(0, bottom - anchor.bottom);
    const placeBelow = definition.getBoundingClientRect().height <= below || below >= above;
    definition.style.maxHeight = `${placeBelow ? below : above}px`;
    const box = definition.getBoundingClientRect();
    definition.style.left = `${Math.max(left, Math.min(anchor.left, right - box.width))}px`;
    const y = placeBelow ? anchor.bottom : anchor.top - box.height;
    definition.style.top = `${Math.max(top, Math.min(y, bottom - box.height))}px`;
  }

  function renderTerm(model) {
    const button = node('button', 'glossary-term', model.value);
    button.type = 'button';
    const definition = node('div', 'glossary-definition', model.definition);
    definition.id = `glossary-definition-${model.id}`;
    definition.setAttribute('role', 'tooltip');
    definition.setAttribute('popover', 'manual');
    definition.hidden = true;
    glossaryDefinitions.append(definition);
    button.setAttribute('aria-describedby', definition.id);
    button.setAttribute('aria-controls', definition.id);
    button.setAttribute('aria-expanded', 'false');

    function show() {
      if (activeGlossary?.button === button) return;
      close();
      activeGlossary = { button, definition };
      definition.hidden = false;
      try {
        if (typeof definition.showPopover === 'function') definition.showPopover();
      } catch {
        // Fallback to fixed positioning when Popover API is unsupported.
      }
      definition.scrollTop = 0;
      button.setAttribute('aria-expanded', 'true');
      position();
    }

    button.addEventListener('focus', () => {
      const rect = button.getBoundingClientRect();
      const transport = document.querySelector('.scene-transport');
      const bottom = getComputedStyle(transport).position === 'fixed' ? transport.getBoundingClientRect().top : innerHeight;
      if (rect.top < surfaceClearance() || rect.bottom > bottom - 8) {
        pageScroll.scrollTo({
          top: targetScrollTop({
            scrollTop: pageScroll.scrollTop,
            targetTop: rect.top,
            clearanceTop: surfaceClearance(),
            maxScrollTop: pageScroll.scrollHeight - pageScroll.clientHeight,
          }),
          behavior: 'instant',
        });
      }
      const wasOpen = activeGlossary?.button === button;
      show();
      if (!wasOpen) openedViaFocus = true;
    });
    button.addEventListener('blur', (event) => {
      if (glossaryPinned) return;
      if (event.relatedTarget || !definition.matches(':hover')) close();
    });
    button.addEventListener('pointerenter', (event) => {
      if (event.pointerType !== 'touch') {
        openedViaFocus = false;
        show();
      }
    });
    button.addEventListener('click', (event) => {
      if (activeGlossary?.button === button && (glossaryPinned || (openedViaFocus && event.detail === 0))) {
        close();
      } else {
        show();
        glossaryPinned = true;
        openedViaFocus = false;
      }
    });
    function leave(event) {
      if (activeGlossary?.button !== button || glossaryPinned || document.activeElement === button) return;
      if (button.contains(event.relatedTarget) || definition.contains(event.relatedTarget)) return;
      close();
    }
    button.addEventListener('pointerleave', leave);
    definition.addEventListener('pointerleave', leave);
    return button;
  }

  document.addEventListener('pointerdown', (event) => {
    if (activeGlossary && !activeGlossary.button.contains(event.target) && !activeGlossary.definition.contains(event.target)) {
      close();
    }
  });
  document.addEventListener('keydown', (event) => {
    if (!activeGlossary) return;
    if (event.key === 'Tab') { close(); return; }
    if (event.key === 'Escape') {
      close();
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    const { button, definition } = activeGlossary;
    if (event.target !== button || definition.scrollHeight <= definition.clientHeight) return;
    const deltas = {
      ArrowDown: 40,
      ArrowUp: -40,
      PageDown: definition.clientHeight,
      PageUp: -definition.clientHeight,
      Home: -definition.scrollHeight,
      End: definition.scrollHeight,
    };
    if (Object.hasOwn(deltas, event.key)) {
      definition.scrollTop += deltas[event.key];
      event.preventDefault();
      event.stopPropagation();
    }
  }, true);
  pageScroll.addEventListener('scroll', position, { passive: true });
  window.addEventListener('resize', position);
  window.visualViewport?.addEventListener('resize', position);
  window.visualViewport?.addEventListener('scroll', position);

  return {
    close,
    clear() {
      close();
      glossaryDefinitions.replaceChildren();
    },
    renderTerm,
  };
}
