import assert from 'node:assert/strict';
import test from 'node:test';

import { StreamingThinkingParser } from '../src/llm/thinking-parser.js';

function streamAll(chunks) {
  const parser = new StreamingThinkingParser();
  let visible = '';
  let thinking = '';
  for (const chunk of chunks) {
    const out = parser.push(chunk);
    visible += out.visible;
    thinking += out.thinking;
  }
  const tail = parser.flush();
  visible += tail.visible;
  thinking += tail.thinking;
  return { visible, thinking };
}

test('StreamingThinkingParser passes plain text through untouched', () => {
  assert.deepEqual(streamAll(['Hello ', 'world!']), { visible: 'Hello world!', thinking: '' });
});

test('StreamingThinkingParser separates <think>...</think> split across arbitrary boundaries', () => {
  assert.deepEqual(
    streamAll(['Pre', '<th', 'ink>', 'step 1', '</th', 'ink>', 'Answer']),
    { visible: 'PreAnswer', thinking: 'step 1' },
  );
  assert.deepEqual(
    streamAll(['<', 't', 'h', 'i', 'n', 'k', '>', 'x', '<', '/', 't', 'h', 'i', 'n', 'k', '>', 'ok']),
    { visible: 'ok', thinking: 'x' },
  );
});

test('StreamingThinkingParser holds ambiguous partial prefixes and flushes correctly', () => {
  const parser = new StreamingThinkingParser();
  assert.deepEqual(parser.push('Hello <th'), { visible: 'Hello ', thinking: '' });
  assert.deepEqual(parser.push('at is fine'), { visible: '<that is fine', thinking: '' });
  assert.deepEqual(parser.flush(), { visible: '', thinking: '' });
});

test('StreamingThinkingParser routes unclosed <think> remainder into thinking on flush', () => {
  assert.deepEqual(
    streamAll(['Before<think>partial reasoning']),
    { visible: 'Before', thinking: 'partial reasoning' },
  );
});

test('StreamingThinkingParser supports multiple sequential thinking blocks', () => {
  assert.deepEqual(
    streamAll(['A<think>1</think>B<think>2</think>C']),
    { visible: 'ABC', thinking: '12' },
  );
});
