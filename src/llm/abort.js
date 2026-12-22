/**
 * Shared abort-error construction and classification helpers for LLM modules.
 *
 * Pure JS only: zero DOM/storage/Three/Wllama/runtime imports.
 */

export function createAbortError(message = 'The operation was aborted.') {
  const err = new Error(message);
  err.name = 'AbortError';
  return err;
}

export function isAbortError(err, signal = null) {
  if (signal?.aborted) return true;
  if (!err || typeof err !== 'object') return false;
  return (
    err.name === 'AbortError' ||
    err.name === 'InferenceAbortedError' ||
    err.name === 'WllamaAbortError'
  );
}
