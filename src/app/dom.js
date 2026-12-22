export const byId = (id) => document.getElementById(id);

export function node(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

export function createExternalLink(label, url) {
  const anchor = node('a', '', label);
  anchor.href = url;
  anchor.target = '_blank';
  anchor.rel = 'noopener noreferrer';
  return anchor;
}

export async function copyTextWithFallback(text, { onCopied, onFallback, isStale } = {}) {
  const clipboard = globalThis.navigator?.clipboard;
  const writeText = clipboard?.writeText;
  if (typeof writeText !== 'function') {
    if (!isStale?.()) onFallback?.();
    return false;
  }
  try {
    await writeText.call(clipboard, text);
    if (isStale?.()) return false;
    onCopied?.();
    return true;
  } catch {
    if (!isStale?.()) onFallback?.();
    return false;
  }
}

export function settleAfterScroll(scrollEl, onSettle, { timeoutMs = 750, onCancel } = {}) {
  let settled = false;
  let timer = 0;
  const cleanup = () => {
    scrollEl.removeEventListener('scrollend', finish);
    clearTimeout(timer);
  };
  const cancel = () => {
    if (settled) return;
    settled = true;
    cleanup();
    onCancel?.();
  };
  const finish = () => {
    if (settled) return;
    settled = true;
    cleanup();
    onSettle?.();
  };
  scrollEl.addEventListener('scrollend', finish, { once: true });
  timer = setTimeout(finish, timeoutMs);
  return cancel;
}
