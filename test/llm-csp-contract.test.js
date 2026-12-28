import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseAst } from 'vite';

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

function findStaticImportsAndEagerGlobs(source) {
  const ast = parseAst(source);
  const imports = [];
  const eagerGlobs = [];

  const visit = (node) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const item of node) visit(item);
      return;
    }
    if (node.type === 'ImportDeclaration' && typeof node.source?.value === 'string') {
      imports.push(node.source.value);
    } else if (
      (node.type === 'ExportNamedDeclaration' || node.type === 'ExportAllDeclaration')
      && typeof node.source?.value === 'string'
    ) {
      imports.push(node.source.value);
    } else if (
      node.type === 'CallExpression'
      && node.callee?.type === 'MemberExpression'
      && !node.callee.computed
      && node.callee.object?.type === 'MetaProperty'
      && node.callee.object.meta?.name === 'import'
      && node.callee.object.property?.name === 'meta'
      && node.callee.property?.name === 'glob'
    ) {
      const opts = node.arguments?.[1];
      if (opts?.type === 'ObjectExpression') {
        const isEager = opts.properties?.some((prop) => (
          prop?.type === 'Property'
          && !prop.computed
          && ((prop.key?.type === 'Identifier' && prop.key.name === 'eager')
            || (prop.key?.type === 'Literal' && prop.key.value === 'eager'))
          && prop.value?.type === 'Literal'
          && prop.value.value === true
        ));
        if (isEager) {
          const pattern = node.arguments?.[0]?.value ?? '<dynamic>';
          eagerGlobs.push(String(pattern));
        }
      }
    }
    for (const key of Object.keys(node)) {
      if (key === 'start' || key === 'end' || key === 'loc' || key === 'range') continue;
      visit(node[key]);
    }
  };

  visit(ast);
  return { imports, eagerGlobs };
}

test('AST import scanner catches comments, compact syntax, glob-like strings, and eager import.meta.glob', () => {
  const sample = `
    import {
      a, // {a}
      b,
    } from './multi.js';
    import {c}from'./compact.js';
    export*from'./star.js';
    const globLike = '../lessons/*.md';
    /* trailing comment close */
    import './side-effect.js';
    const lazyMods = import.meta.glob('./lazy/*.md', { query: '?raw' });
    const eagerMods = import.meta.glob('./lessons/*.md', { eager: true });
    void globLike; void lazyMods; void eagerMods;
  `;
  const result = findStaticImportsAndEagerGlobs(sample);
  assert.deepEqual(result.imports, ['./multi.js', './compact.js', './star.js', './side-effect.js']);
  assert.deepEqual(result.eagerGlobs, ['./lessons/*.md']);
});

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

test('src/bootstrap.js static import graph excludes assistant-panel, lesson-runtime, src/llm/*, three, wllama, and yaml/remark', () => {
  const srcRoot = fileURLToPath(new URL('../src/', import.meta.url));
  const entryFile = path.join(srcRoot, 'bootstrap.js');
  const visited = new Set();
  const queue = [entryFile];
  const forbiddenBare = /^(?:three|@wllama\/wllama|@wllama\/wllama-compat|remark-|unified$|yaml$)/;
  const violations = [];

  const resolveRelative = (fromFile, specifier) => {
    const base = path.resolve(path.dirname(fromFile), specifier);
    for (const candidate of [base, `${base}.js`, path.join(base, 'index.js')]) {
      if (existsSync(candidate)) return candidate;
    }
    return base;
  };

  while (queue.length > 0) {
    const file = queue.pop();
    if (visited.has(file)) continue;
    visited.add(file);
    const rel = path.relative(srcRoot, file).replace(/\\/g, '/');
    if (
      rel === 'ui/assistant-panel.js' ||
      rel === 'ui/lesson-runtime.js' ||
      rel.startsWith('llm/')
    ) {
      violations.push(rel);
      continue;
    }
    if (!existsSync(file) || !file.endsWith('.js')) continue;
    const source = readFileSync(file, 'utf8');
    const { imports, eagerGlobs } = findStaticImportsAndEagerGlobs(source);
    for (const pattern of eagerGlobs) {
      violations.push(`${rel} -> eager import.meta.glob(${pattern})`);
    }
    for (const specifier of imports) {
      if (specifier.startsWith('.')) {
        queue.push(resolveRelative(file, specifier));
      } else if (forbiddenBare.test(specifier)) {
        violations.push(`${rel} -> ${specifier}`);
      }
    }
  }

  assert.deepEqual(
    violations,
    [],
    `src/bootstrap.js must not statically reach lazy AI/lesson/3D modules: ${violations.join(', ')}`,
  );
  assert.ok(visited.size >= 10, `expected to traverse bootstrap static graph, visited=${visited.size}`);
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
    const { imports: staticImports } = findStaticImportsAndEagerGlobs(source);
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
