import remarkFrontmatter from 'remark-frontmatter';
import remarkParse from 'remark-parse';
import { unified } from 'unified';

import {
  codePointLength,
  ownGet,
  splitEntityHemiRef,
} from '../shared/utils.js';
import { createDiagnostic } from './diagnostics.js';
import { isAllowedMarkdownUrl } from './https-formats.js';

export const markdownParser = unified().use(remarkParse).use(remarkFrontmatter, ['yaml']);
export const LESSON_DIRECTIVE_LANGS = new Set(['atlas-scene', 'atlas-callout', 'atlas-cue', 'atlas-demo']);
export const OBJECTIVE_REF_RE = /\[LO:\s*([^\]]*)\]/g;
export const ENTITY_REF_SCAN_RE = /\[\[entity:([^\[\]\n\r]*)\]\]|\[\[entity:/g;
export const ENTITY_OR_HEMI_RE = /^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*(?::[LR])?$/;
export const MAX_ENTITY_REF_LABEL_CODE_POINTS = 80;

export function walkWithAncestors(node, ancestors, visit) {
  visit(node, ancestors);
  const nextAncestors = [...ancestors, node];
  for (const child of node.children ?? []) walkWithAncestors(child, nextAncestors, visit);
}

export function isAllowedUrl(url, { image = false, definition = false } = {}) {
  return Boolean(isAllowedMarkdownUrl(url, { image, definition }));
}

export function declaredImageSets(visuals) {
  const httpsImages = new Set();
  const assetImages = new Set();
  for (const visual of visuals) {
    if (!visual || typeof visual !== 'object' || typeof visual.alt !== 'string') continue;
    if (typeof visual.src === 'string') httpsImages.add(`${visual.src}\0${visual.alt}`);
    if (typeof visual.asset === 'string') assetImages.add(`asset:${visual.asset}\0${visual.alt}`);
  }
  return { httpsImages, assetImages };
}

export function isDeclaredImage(url, alt, { httpsImages, assetImages }) {
  if (!alt) return false;
  return httpsImages.has(`${url}\0${alt}`) || assetImages.has(`${url}\0${alt}`);
}

export function objectiveRefDiagnostics(textValue, objectiveIds, at) {
  const diagnostics = [];
  for (const match of textValue.matchAll(OBJECTIVE_REF_RE)) {
    const tokens = match[1].split(',').map((part) => part.trim());
    const invalid = tokens.length === 0 || tokens.some((id) => !/^[A-Z]$/.test(id) || !objectiveIds.has(id));
    if (invalid) {
      diagnostics.push(createDiagnostic(
        'lesson.objective.unknown',
        `unknown or invalid learning objective reference: ${match[0]}`,
        { ...at, path: '' },
      ));
    }
  }
  return diagnostics;
}

export function markdownDiagnostics(tree, visuals, {
  objectiveIds = new Set(),
  externalDefinitions = null,
  lineOffset = 0,
  skipDirectiveNestedCheck = false,
} = {}) {
  const diagnostics = [];
  const imageSets = declaredImageSets(visuals);
  const definitions = new Map(externalDefinitions ?? []);
  walkWithAncestors(tree, [], (node) => {
    if (node.type === 'definition' && !definitions.has(node.identifier)) {
      definitions.set(node.identifier, node);
    }
  });

  walkWithAncestors(tree, [], (node, ancestors) => {
    const parent = ancestors.at(-1) ?? null;
    const at = {
      line: (node.position?.start.line ?? 1) + lineOffset,
      column: node.position?.start.column ?? 1,
    };
    if (node.type === 'html') {
      diagnostics.push(createDiagnostic(
        'markdown.raw-html',
        'raw HTML is not allowed in lessons',
        { ...at, path: '' },
      ));
    }
    if ((node.type === 'link' || node.type === 'image' || node.type === 'definition')
      && !isAllowedUrl(node.url, { image: node.type === 'image', definition: node.type === 'definition' })) {
      diagnostics.push(createDiagnostic(
        'markdown.unsafe-url',
        `URL scheme is not allowed: ${node.url}`,
        { ...at, path: '' },
      ));
    }
    if (node.type === 'image' && isAllowedUrl(node.url, { image: true })) {
      if (!isDeclaredImage(node.url, node.alt, imageSets)) {
        diagnostics.push(createDiagnostic(
          'markdown.undeclared-image',
          'Markdown images must match a declared visual source and alt text',
          { ...at, path: '' },
        ));
      }
    }
    if (node.type === 'imageReference') {
      const definition = definitions.get(node.identifier);
      if (!definition || !isDeclaredImage(definition.url, node.alt, imageSets)) {
        diagnostics.push(createDiagnostic(
          'markdown.undeclared-image',
          'Markdown images must match a declared visual source and alt text',
          { ...at, path: '' },
        ));
      }
    }
    if (!skipDirectiveNestedCheck
      && node.type === 'code'
      && LESSON_DIRECTIVE_LANGS.has(node.lang)
      && parent?.type !== 'root') {
      diagnostics.push(createDiagnostic(
        'scene.directive.nested',
        `${node.lang} directives must be top-level fenced blocks`,
        { ...at, path: '' },
      ));
    }
    if (node.type === 'text'
      && !ancestors.some((ancestor) => (
        ['heading', 'link', 'linkReference', 'image', 'imageReference'].includes(ancestor.type)
      ))) {
      diagnostics.push(...objectiveRefDiagnostics(node.value, objectiveIds, at));
    }
  });
  return diagnostics;
}

export function validateMarkdownFragment(markdown, path, yaml, validVisuals, {
  objectiveIds,
  externalDefinitions,
}) {
  try {
    const fragmentTree = markdownParser.parse(markdown);
    const loc = yaml.locate(path) ?? yaml.origin;
    return markdownDiagnostics(fragmentTree, validVisuals, {
      objectiveIds,
      externalDefinitions,
      lineOffset: Math.max(0, loc.line - 1),
      skipDirectiveNestedCheck: false,
    });
  } catch (error) {
    return [createDiagnostic('markdown.parse', error.message, {
      ...(yaml.locate(path) ?? yaml.origin),
      path,
    })];
  }
}

export function validateAndCollectEntityRefs(fragments, catalog, catalogIndex, sceneMarkerIds = new Set()) {
  const diagnostics = [];
  const refs = [];
  const seenByTarget = new Map();

  for (const fragment of fragments) {
    if (!fragment?.markdown) continue;
    let tree;
    try {
      tree = markdownParser.parse(fragment.markdown);
    } catch {
      continue;
    }
    const lineOffset = Math.max(0, (fragment.line ?? 1) - 1);
    walkWithAncestors(tree, [], (node, ancestors) => {
      if (node.type !== 'text') return;
      if (ancestors.some((ancestor) => (
        ['heading', 'link', 'linkReference', 'image', 'imageReference', 'inlineCode', 'code'].includes(ancestor.type)
      ))) {
        return;
      }
      const at = {
        line: (node.position?.start.line ?? 1) + lineOffset,
        column: node.position?.start.column ?? 1,
        path: fragment.path ?? '',
      };
      for (const match of node.value.matchAll(ENTITY_REF_SCAN_RE)) {
        const inner = match[1];
        if (inner === undefined) {
          diagnostics.push(createDiagnostic(
            'lesson.semantic.invalid-entity-ref',
            `malformed inline entity reference: ${match[0]}`,
            at,
          ));
          continue;
        }
        const pipeIndex = inner.indexOf('|');
        const rawTarget = pipeIndex === -1 ? inner : inner.slice(0, pipeIndex);
        const rawLabel = pipeIndex === -1 ? null : inner.slice(pipeIndex + 1);
        if (rawLabel !== null && rawLabel.includes('|')) {
          diagnostics.push(createDiagnostic(
            'lesson.semantic.invalid-entity-ref',
            `malformed inline entity reference (unexpected "|"): ${match[0]}`,
            at,
          ));
          continue;
        }
        if (!ENTITY_OR_HEMI_RE.test(rawTarget)) {
          diagnostics.push(createDiagnostic(
            'lesson.semantic.invalid-entity-ref',
            `invalid inline entity reference target: ${match[0]}`,
            at,
          ));
          continue;
        }
        let label = null;
        if (rawLabel !== null) {
          const trimmed = rawLabel.trim();
          if (!trimmed || codePointLength(trimmed) > MAX_ENTITY_REF_LABEL_CODE_POINTS || /[\u0000-\u001f\u007f\u00ad\u061c\u200b\u200e\u200f\u2028\u2029\u202a-\u202e\u2060\u2066-\u2069\ufeff]/.test(rawLabel)) {
            diagnostics.push(createDiagnostic(
              'lesson.semantic.invalid-entity-ref',
              `inline entity reference label must be non-blank and at most ${MAX_ENTITY_REF_LABEL_CODE_POINTS} code points: ${match[0]}`,
              at,
            ));
            continue;
          }
          label = trimmed;
        }

        const { entityId, hemi } = splitEntityHemiRef(rawTarget);
        if (hemi) {
          if (catalogIndex.entityIds.has(entityId)) {
            const entity = ownGet(catalog.entitiesById, entityId);
            if (entity && entity.hemisphereMode !== 'bilateral') {
              diagnostics.push(createDiagnostic(
                'lesson.semantic.unsupported-hemisphere-ref',
                `entity reference does not support hemisphere qualification: ${rawTarget}`,
                at,
              ));
              continue;
            }
          } else if (catalogIndex.inspectableIds.has(entityId) || sceneMarkerIds.has(entityId)) {
            diagnostics.push(createDiagnostic(
              'lesson.semantic.unsupported-hemisphere-ref',
              `entity reference does not support hemisphere qualification: ${rawTarget}`,
              at,
            ));
            continue;
          } else {
            diagnostics.push(createDiagnostic(
              'lesson.semantic.unknown-entity-ref',
              `unknown inline entity reference target: ${rawTarget}`,
              at,
            ));
            continue;
          }
        } else if (
          !catalogIndex.entityIds.has(rawTarget)
          && !catalogIndex.inspectableIds.has(rawTarget)
          && !sceneMarkerIds.has(rawTarget)
        ) {
          diagnostics.push(createDiagnostic(
            'lesson.semantic.unknown-entity-ref',
            `unknown inline entity reference target: ${rawTarget}`,
            at,
          ));
          continue;
        }

        if (seenByTarget.has(rawTarget)) {
          const existingIndex = seenByTarget.get(rawTarget);
          if (refs[existingIndex].label === null && label !== null) {
            refs[existingIndex] = { target: rawTarget, label };
          }
        } else {
          seenByTarget.set(rawTarget, refs.length);
          refs.push({ target: rawTarget, label });
        }
      }
    });
  }

  return { diagnostics, refs };
}

export function blocksToMarkdown(blocks) {
  return blocks
    .flatMap((block) => {
      if (block.type === 'markdown') return [block.markdown];
      if (block.type === 'callout') {
        return [
          block.title,
          block.promptMarkdown,
          ...(block.answerMarkdown ? [block.answerMarkdown] : []),
        ];
      }
      if (block.type === 'demo') {
        return [
          block.title,
          ...(block.promptMarkdown ? [block.promptMarkdown] : []),
        ];
      }
      return [];
    })
    .filter(Boolean)
    .join('\n\n');
}
