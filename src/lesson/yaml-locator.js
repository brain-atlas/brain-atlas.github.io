import { LineCounter, parseDocument } from 'yaml';

import { createDiagnostic } from './diagnostics.js';

export function lineAtOffset(text, offset) {
  let line = 1;
  for (let i = 0; i < offset && i < text.length; i++) {
    if (text.charCodeAt(i) === 10) line++;
  }
  return line;
}

export function leadingTrimmedLine(source, startOffset, endOffset) {
  let first = startOffset;
  while (first < endOffset && /\s/.test(source[first])) first++;
  return lineAtOffset(source, first);
}

export function trimMarkdown(source, start, end) {
  return source.slice(start, end).trim();
}

export function pointerSegments(path) {
  return path.split('/').slice(1).map((segment) =>
    segment.replace(/~1/g, '/').replace(/~0/g, '~'),
  ).map((segment) => (/^(0|[1-9]\d*)$/.test(segment) ? Number(segment) : segment));
}

export function yamlLocation(document, lineCounter, originLine, path) {
  const node = document.getIn(pointerSegments(path), true);
  if (!node?.range) return null;
  const local = lineCounter.linePos(node.range[0]);
  return { line: originLine + local.line - 1, column: local.col };
}

export function yamlErrorLocation(error, lineCounter, originLine) {
  const offset = error.pos?.[0] ?? 0;
  const local = lineCounter.linePos(offset);
  return { line: originLine + local.line - 1, column: local.col };
}

export function parseYamlNode(node, scope) {
  const originLine = node.position.start.line + 1;
  const lineCounter = new LineCounter();
  const document = parseDocument(node.value, {
    lineCounter,
    prettyErrors: false,
    strict: true,
    uniqueKeys: true,
  });
  if (document.errors.length > 0) {
    return {
      diagnostics: document.errors.map((error) => createDiagnostic(
        `${scope}.yaml.parse`,
        error.message,
        {
          ...yamlErrorLocation(error, lineCounter, originLine),
          path: '',
        },
      )),
    };
  }

  try {
    const value = document.toJS({ maxAliasCount: 0, mapAsMap: false });
    return {
      value,
      origin: { line: originLine, column: 1 },
      locate: (path) => yamlLocation(document, lineCounter, originLine, path),
      diagnostics: [],
    };
  } catch (error) {
    return {
      diagnostics: [createDiagnostic(
        `${scope}.yaml.alias`,
        error.message,
        { line: originLine, column: 1, path: '' },
      )],
    };
  }
}

export function parseYamlDirective(node, scope, validate) {
  const yaml = parseYamlNode(node, scope);
  if (yaml.value === undefined) {
    return { ok: false, yaml, diagnostics: yaml.diagnostics };
  }
  const schemaDiagnostics = validate(yaml.value, yaml);
  if (schemaDiagnostics.length > 0) {
    return { ok: false, yaml, diagnostics: [...yaml.diagnostics, ...schemaDiagnostics] };
  }
  return { ok: true, yaml, diagnostics: yaml.diagnostics };
}

export function remapDiagnostics(diagnostics, yaml) {
  return diagnostics.map((diagnostic) => ({
    ...diagnostic,
    ...(yaml.locate(diagnostic.path) ?? yaml.origin),
  }));
}

export function sortedDiagnostics(diagnostics) {
  return diagnostics.sort((a, b) =>
    a.line - b.line || a.column - b.column || a.code.localeCompare(b.code),
  );
}
