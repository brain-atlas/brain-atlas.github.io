import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';

const PYTHON_ASSET_TESTS = new Set([
  'asset-pipeline.test.js',
  'fibre-endpoint-assets.test.js',
  'swm-bundle-assets.test.js',
  'swm-domain-assets.test.js',
]);

const testDir = new URL('../test', import.meta.url);
const files = readdirSync(testDir)
  .filter((name) => name.endsWith('.test.js') && !PYTHON_ASSET_TESTS.has(name))
  .sort()
  .map((name) => join('test', name));

const result = spawnSync(process.execPath, ['--test', ...files], {
  stdio: 'inherit',
});
process.exit(result.status ?? 1);
