/**
 * Shared browser/Node-portable JS host builtins for the vendored Blood WASM core.
 * Plain ESM JS (zero TypeScript syntax, zero Node-only APIs, zero DOM/storage/network).
 *
 * Adapted from `browser-llm-wasm@a0b2015` (`wasm-bridge/host-builtins.js`, MIT License).
 * Copyright (c) 2026 Steve Hay.
 */

export function createHostRegexTable() {
  const byPattern = new Map();
  const compiled = [];
  let lastError = '';

  return {
    compile(pattern) {
      const existing = byPattern.get(pattern);
      if (existing !== undefined) return existing;
      try {
        const re = new RegExp(pattern);
        const id = compiled.length + 1;
        compiled.push(re);
        byPattern.set(pattern, id);
        lastError = '';
        return id;
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
        return 0;
      }
    },
    lastError() {
      return lastError;
    },
    test(id, text) {
      const re = compiled[id - 1];
      return re ? re.test(text) : false;
    },
    maybeTrim(maxSize = 512) {
      if (compiled.length > maxSize) {
        byPattern.clear();
        compiled.length = 0;
        lastError = '';
      }
    },
    reset() {
      byPattern.clear();
      compiled.length = 0;
      lastError = '';
    },
  };
}

const defaultRegexTable = createHostRegexTable();

export function bllm_host_regex_compile(pattern) {
  return defaultRegexTable.compile(pattern);
}

export function bllm_host_regex_last_error() {
  return defaultRegexTable.lastError();
}

export function bllm_host_regex_test(id, text) {
  return defaultRegexTable.test(id, text);
}

export function bllm_host_regex_maybe_trim(maxSize = 512) {
  defaultRegexTable.maybeTrim(maxSize);
}

export function bllm_host_regex_reset() {
  defaultRegexTable.reset();
}

/**
 * Parses `raw` (optionally resolved against `base`) with WHATWG `URL`.
 * Returns 6 NUL-separated fields: scheme, hasCreds ("0"|"1"), hostname, port, pathname, href.
 * Returns null on invalid URL.
 */
export function bllm_host_parse_url(raw, base) {
  let u;
  try {
    u = base ? new URL(raw, base) : new URL(raw);
  } catch {
    return null;
  }
  const scheme = u.protocol.endsWith(':') ? u.protocol.slice(0, -1) : u.protocol;
  const hasCreds = u.username.length > 0 || u.password.length > 0 ? '1' : '0';
  return `${scheme}\0${hasCreds}\0${u.hostname}\0${u.port}\0${u.pathname}\0${u.href}`;
}
