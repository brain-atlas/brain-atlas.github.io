import { unified } from 'unified';
import remarkParse from 'remark-parse';

import { isCredentialFreeHttps, isSafeLessonAssetPath } from '../lesson/https-formats.js';
import { deepFreeze } from '../lesson/scene-state.js';

const markdownParser = unified().use(remarkParse);

function allowedUrl(value, { image = false } = {}) {
  const normalized = value.trim();
  if (!image && normalized.startsWith('#')) return normalized;
  if (image && normalized.startsWith('asset:')) {
    return isSafeLessonAssetPath(normalized.slice('asset:'.length)) ? normalized : null;
  }
  return isCredentialFreeHttps(normalized) ? normalized : null;
}

function childModels(node, context) {
  return (node.children ?? []).map((child) => nodeModel(child, context)).filter(Boolean);
}

function safeLink(node, context, image = false) {
  const url = allowedUrl(node.url, { image });
  if (!url) throw new Error(`unsafe URL in Markdown: ${node.url}`);
  if (image) return { type: 'image', url, alt: node.alt ?? '', title: node.title ?? null };
  return { type: 'link', url, title: node.title ?? null, children: childModels(node, context) };
}

function nodeModel(node, context) {
  switch (node.type) {
    case 'root':
      return { type: 'root', children: childModels(node, context) };
    case 'text':
      return { type: 'text', value: node.value };
    case 'paragraph':
      return { type: 'paragraph', children: childModels(node, context) };
    case 'heading':
      return { type: 'heading', depth: node.depth, children: childModels(node, context) };
    case 'strong':
    case 'emphasis':
    case 'blockquote':
    case 'listItem':
      return { type: node.type, children: childModels(node, context) };
    case 'list':
      return {
        type: 'list',
        ordered: Boolean(node.ordered),
        start: node.ordered ? (node.start ?? 1) : null,
        children: childModels(node, context),
      };
    case 'inlineCode':
      return { type: 'inlineCode', value: node.value };
    case 'code':
      return { type: 'code', lang: node.lang ?? null, value: node.value };
    case 'break':
      return { type: 'break' };
    case 'thematicBreak':
      return { type: 'thematicBreak' };
    case 'link':
      return safeLink(node, context);
    case 'image':
      return safeLink(node, context, true);
    case 'linkReference': {
      const definition = context.definitions.get(node.identifier);
      if (!definition) return { type: 'text', value: node.label ?? '' };
      return safeLink({ ...definition, children: node.children }, context);
    }
    case 'imageReference': {
      const definition = context.definitions.get(node.identifier);
      if (!definition) return { type: 'text', value: node.alt ?? '' };
      return safeLink({ ...definition, alt: node.alt }, context, true);
    }
    case 'definition':
      return null;
    case 'html':
      throw new Error('raw HTML is not allowed in lesson presentation');
    default:
      throw new Error(`unsupported Markdown node: ${node.type}`);
  }
}

function annotateObjectives(model, objectives) {
  if (!Array.isArray(objectives) || objectives.length === 0) return model;
  const byId = new Map(objectives.map((objective) => [objective.id, objective]));
  const pattern = /\[LO:\s*([A-Z](?:\s*,\s*[A-Z])*)\]/g;
  function visit(node) {
    if (['heading', 'link', 'image', 'inlineCode', 'code', 'glossaryTerm', 'objectiveRef'].includes(node.type)) return node;
    if (node.type === 'text') {
      const children = [];
      let offset = 0;
      for (const match of node.value.matchAll(pattern)) {
        const ids = match[1].split(',').map((item) => item.trim());
        const items = ids.map((id) => byId.get(id)).filter(Boolean);
        if (items.length !== ids.length || items.length === 0) continue;
        if (match.index > offset) children.push({ type: 'text', value: node.value.slice(offset, match.index) });
        children.push({
          type: 'objectiveRef',
          ids,
          items: items.map(({ id, text }) => ({ id, text })),
        });
        offset = match.index + match[0].length;
      }
      if (offset === 0) return node;
      if (offset < node.value.length) children.push({ type: 'text', value: node.value.slice(offset) });
      return children;
    }
    if (!node.children) return node;
    return { ...node, children: node.children.flatMap((child) => visit(child)) };
  }
  return visit(model);
}

function annotateGlossary(model, glossary, seen) {
  if (glossary.length === 0) return model;
  const spellings = glossary.flatMap((term) => [term.term, ...(term.aliases ?? [])]
    .map((spelling) => ({ term, spelling })))
    .sort((a, b) => b.spelling.length - a.spelling.length);
  const alternatives = spellings.map(({ spelling }) => `(${spelling.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`);
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}\\p{M}_])(?:${alternatives.join('|')})(?![\\p{L}\\p{N}\\p{M}_])`, 'giu');
  function displayedText(node) {
    if (['image', 'break'].includes(node.type)) return '\n';
    if (node.type === 'objectiveRef') return `LO ${node.ids.join(' ')}`;
    return node.value ?? (node.children ?? []).map(displayedText).join('');
  }
  function visit(node, before = '', after = '') {
    if (['heading', 'link', 'image', 'inlineCode', 'code', 'glossaryTerm', 'objectiveRef'].includes(node.type)) return node;
    if (node.type === 'text') {
      const children = [];
      let offset = 0;
      for (const match of node.value.matchAll(pattern)) {
        if (match.index === 0 && /[\p{L}\p{N}\p{M}_]$/u.test(before)) continue;
        if (match.index + match[0].length === node.value.length && /^[\p{L}\p{N}\p{M}_]/u.test(after)) continue;
        const term = spellings[match.slice(1).findIndex((value) => value !== undefined)].term;
        if (seen.has(term.id)) continue;
        if (match.index > offset) children.push({ type: 'text', value: node.value.slice(offset, match.index) });
        children.push({ type: 'glossaryTerm', id: term.id, value: match[0], definition: term.definition });
        seen.add(term.id);
        offset = match.index + match[0].length;
      }
      if (offset === 0) return node;
      if (offset < node.value.length) children.push({ type: 'text', value: node.value.slice(offset) });
      return children;
    }
    if (!node.children) return node;
    if (!['paragraph', 'strong', 'emphasis'].includes(node.type)) {
      return { ...node, children: node.children.flatMap((child) => visit(child)) };
    }
    const values = node.children.map(displayedText);
    const content = values.join('');
    let offset = 0;
    return { ...node, children: node.children.flatMap((child, index) => {
      const start = offset;
      offset += values[index].length;
      return visit(child, content.slice(Math.max(0, start - 2), start) || before, content.slice(offset, offset + 2) || after);
    }) };
  }
  return visit(model);
}

function walkTree(node, visit) {
  visit(node);
  for (const child of node.children ?? []) walkTree(child, visit);
}

export function markdownToViewModel(markdown, {
  glossary = [], seen = new Set(), definitions: externalDefinitions = null, objectives = [],
} = {}) {
  if (typeof markdown !== 'string') throw new TypeError('Markdown source must be a string');
  const definitions = new Map();
  const prependedLines = [];
  if (externalDefinitions && typeof externalDefinitions === 'object') {
    for (const [identifier, definition] of Object.entries(externalDefinitions)) {
      if (!definition || typeof definition.url !== 'string') continue;
      const url = allowedUrl(definition.url);
      if (!url) throw new Error(`unsafe URL in Markdown: ${definition.url}`);
      const normalizedId = identifier.trim().replace(/\s+/g, ' ').toLowerCase();
      if (!normalizedId || definitions.has(normalizedId)) continue;
      definitions.set(normalizedId, {
        url,
        title: typeof definition.title === 'string' ? definition.title : null,
      });
      const safeId = normalizedId.replace(/([\\[\]])/g, '\\$1');
      prependedLines.push(`[${safeId}]: https://example.invalid`);
    }
  }
  const source = prependedLines.length > 0 ? `${prependedLines.join('\n')}\n\n${markdown}` : markdown;
  const tree = markdownParser.parse(source);
  const syntheticDefinitions = new Set();
  for (let i = 0; i < prependedLines.length && i < tree.children.length; i++) {
    if (tree.children[i].type === 'definition') syntheticDefinitions.add(tree.children[i]);
  }
  walkTree(tree, (node) => {
    if (node.type !== 'definition' || syntheticDefinitions.has(node)) return;
    if (!allowedUrl(node.url, { image: true })) throw new Error(`unsafe URL in Markdown: ${node.url}`);
    if (!definitions.has(node.identifier)) definitions.set(node.identifier, node);
  });
  return deepFreeze(annotateGlossary(annotateObjectives(nodeModel(tree, { definitions }), objectives), glossary, seen));
}
