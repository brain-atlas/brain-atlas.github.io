import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const bootstrapSource = readFileSync(new URL('../src/bootstrap.js', import.meta.url), 'utf8');
const workspaceControllerSource = readFileSync(
  new URL('../src/app/workspace-controller.js', import.meta.url),
  'utf8',
);

test('the WebGL2 capability probe does not deliberately trigger context loss', () => {
  assert.match(bootstrapSource, /getContext\('webgl2'\)/);
  assert.equal(/WEBGL_lose_context|\.loseContext\(\)/.test(bootstrapSource), false);
});

test('prepareExploreChrome restores the recorded fallback message instead of hardcoding WebGL2', () => {
  const match = workspaceControllerSource.match(/function prepareExploreChrome\([^)]*\)\s*\{[\s\S]*?\n  \}/);
  assert.ok(match, 'prepareExploreChrome function should exist in src/app/workspace-controller.js');
  const body = match[0];
  assert.match(body, /resolveAtlasFallbackMessage\(rendererFallbackMessage\)/);
  assert.equal(body.includes('WebGL2 is unavailable'), false);
});
