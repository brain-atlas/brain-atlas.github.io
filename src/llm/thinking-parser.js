/**
 * Streaming `<think>...</think>` tag parser for local LLM token streams.
 *
 * Adapted from `browser-llm-wasm@25fd058` (`packages/sdk/src/thinking-parser.ts`)
 * Licensed under the MIT License.
 * Copyright (c) 2026 browser-llm-wasm contributors.
 */

const OPEN_TAG = '<think>';
const CLOSE_TAG = '</think>';

function longestPrefixSuffix(text, tag) {
  const maxLen = Math.min(text.length, tag.length - 1);
  for (let len = maxLen; len > 0; len -= 1) {
    if (text.endsWith(tag.slice(0, len))) {
      return len;
    }
  }
  return 0;
}

/**
 * Splits streamed text chunks into visible assistant output and `<think>...</think>` blocks,
 * buffering partial tag prefixes across arbitrary token boundaries.
 */
export class StreamingThinkingParser {
  #buffer = '';
  #inThinking = false;

  /**
   * @param {string} chunk
   * @returns {{ visible: string, thinking: string }}
   */
  push(chunk) {
    if (!chunk) return { visible: '', thinking: '' };
    this.#buffer += chunk;

    let visible = '';
    let thinking = '';

    while (this.#buffer.length > 0) {
      if (!this.#inThinking) {
        const idx = this.#buffer.indexOf(OPEN_TAG);
        if (idx !== -1) {
          visible += this.#buffer.slice(0, idx);
          this.#buffer = this.#buffer.slice(idx + OPEN_TAG.length);
          this.#inThinking = true;
          continue;
        }
        const hold = longestPrefixSuffix(this.#buffer, OPEN_TAG);
        visible += this.#buffer.slice(0, this.#buffer.length - hold);
        this.#buffer = this.#buffer.slice(this.#buffer.length - hold);
        break;
      } else {
        const idx = this.#buffer.indexOf(CLOSE_TAG);
        if (idx !== -1) {
          thinking += this.#buffer.slice(0, idx);
          this.#buffer = this.#buffer.slice(idx + CLOSE_TAG.length);
          this.#inThinking = false;
          continue;
        }
        const hold = longestPrefixSuffix(this.#buffer, CLOSE_TAG);
        thinking += this.#buffer.slice(0, this.#buffer.length - hold);
        this.#buffer = this.#buffer.slice(this.#buffer.length - hold);
        break;
      }
    }

    return { visible, thinking };
  }

  /**
   * Flushes any held partial prefix at stream end.
   * @returns {{ visible: string, thinking: string }}
   */
  flush() {
    const rest = this.#buffer;
    this.#buffer = '';
    if (!rest) return { visible: '', thinking: '' };
    return this.#inThinking
      ? { visible: '', thinking: rest }
      : { visible: rest, thinking: '' };
  }
}
