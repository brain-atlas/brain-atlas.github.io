import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import configFactory from '../vite.config.js';

const EXPECTED_CSP = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; connect-src 'self' https://d1cnhgeb5miioy.cloudfront.net; object-src 'none'; base-uri 'none'; form-action 'none'";
const EXPECTED_STANDALONE_CSP = `${EXPECTED_CSP}; frame-ancestors 'none'`;

function extractMetaCsp(html) {
  const match = html.match(/<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]*)"\s*\/?>/i);
  assert.ok(match, 'index.html must declare a Content-Security-Policy meta tag');
  return match[1];
}

function parseDirectives(csp) {
  const directives = new Map();
  for (const part of csp.split(';')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const [name, ...values] = trimmed.split(/\s+/);
    assert.equal(directives.has(name), false, `duplicate CSP directive: ${name}`);
    directives.set(name, values.join(' '));
  }
  return directives;
}

function extractGoCsp(source) {
  const match = source.match(/contentSecurityPolicy\s*=\s*"([^"]*)"/);
  assert.ok(match, 'internal/standalone/handler.go must define contentSecurityPolicy');
  return match[1];
}

function findStaticImports(source) {
  const withoutComments = source.replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '');
  const imports = [];
  const fromPattern = /(?:^|[;\n])\s*(?:import|export)\s+(?:type\s+)?(?:\*\s*(?:as\s+[\w$]+\s*)?|\{[^}]*\}|[\w$]+(?:\s*,\s*(?:\{[^}]*\}|\*\s+as\s+[\w$]+))?)\s+from\s*['"]([^'"]+)['"]/g;
  const sideEffectPattern = /(?:^|[;\n])\s*import\s*['"]([^'"]+)['"]/g;
  for (const match of withoutComments.matchAll(fromPattern)) {
    imports.push(match[1]);
  }
  for (const match of withoutComments.matchAll(sideEffectPattern)) {
    imports.push(match[1]);
  }
  return imports;
}

test('index.html declares the pinned LLM-safe CSP without unsafe escapes', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const csp = extractMetaCsp(html);
  assert.equal(csp, EXPECTED_CSP);

  const directives = parseDirectives(csp);
  assert.equal(directives.get('default-src'), "'self'");
  assert.equal(directives.get('script-src'), "'self' 'wasm-unsafe-eval'");
  assert.equal(directives.get('worker-src'), "'self' blob:");
  assert.equal(directives.get('connect-src'), "'self' https://d1cnhgeb5miioy.cloudfront.net");
  assert.equal(directives.get('object-src'), "'none'");
  assert.equal(directives.get('base-uri'), "'none'");
  assert.equal(directives.get('form-action'), "'none'");

  assert.equal(csp.includes("'unsafe-eval'"), false, "CSP must not include 'unsafe-eval'");
  assert.equal(directives.get('script-src').includes('blob:'), false, 'script-src must not include blob:');
  assert.equal(directives.get('connect-src').includes('*'), false, 'connect-src must not include wildcard *');
  assert.equal(/huggingface\.co/i.test(csp), false, 'CSP must not allow huggingface.co');
});

test('standalone Go handler CSP matches index.html with frame-ancestors none', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const goSource = readFileSync(new URL('../internal/standalone/handler.go', import.meta.url), 'utf8');
  const htmlCsp = extractMetaCsp(html);
  const goCsp = extractGoCsp(goSource);

  assert.equal(goCsp, EXPECTED_STANDALONE_CSP);
  assert.equal(goCsp, `${htmlCsp}; frame-ancestors 'none'`);
});

test('entry modules do not statically import @wllama/wllama, @wllama/wllama-compat, blood-core, or the LLM runtime', () => {
  const forbidden = new Set([
    '@wllama/wllama',
    '@wllama/wllama-compat',
    './llm/runtime.js',
    '../llm/runtime.js',
  ]);
  for (const relPath of ['../src/bootstrap.js', '../src/main.js']) {
    const source = readFileSync(new URL(relPath, import.meta.url), 'utf8');
    const staticImports = findStaticImports(source);
    const bad = staticImports.filter((specifier) => (
      forbidden.has(specifier) ||
      specifier.startsWith('@wllama/wllama/') ||
      specifier.startsWith('@wllama/wllama-compat/') ||
      /(?:^|\/)blood-core\//.test(specifier)
    ));
    assert.deepEqual(bad, [], `${relPath} must not statically import LLM runtime modules`);
  }
});

test('vite.config.js excludes @wllama/wllama and @wllama/wllama-compat from optimizeDeps', () => {
  const previous = process.env.BRAIN_ATLAS_STANDALONE;
  try {
    for (const standalone of [false, true]) {
      if (standalone) process.env.BRAIN_ATLAS_STANDALONE = '1';
      else delete process.env.BRAIN_ATLAS_STANDALONE;
      const config = configFactory({ mode: 'production', command: 'build' });
      assert.ok(Array.isArray(config.optimizeDeps?.exclude), 'optimizeDeps.exclude must be an array');
      assert.equal(
        config.optimizeDeps.exclude.includes('@wllama/wllama'),
        true,
        `optimizeDeps.exclude must include '@wllama/wllama' (standalone=${standalone})`,
      );
      assert.equal(
        config.optimizeDeps.exclude.includes('@wllama/wllama-compat'),
        true,
        `optimizeDeps.exclude must include '@wllama/wllama-compat' (standalone=${standalone})`,
      );
    }
  } finally {
    if (previous === undefined) delete process.env.BRAIN_ATLAS_STANDALONE;
    else process.env.BRAIN_ATLAS_STANDALONE = previous;
  }
});
