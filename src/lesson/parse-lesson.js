import remarkFrontmatter from 'remark-frontmatter';
import remarkParse from 'remark-parse';
import { unified } from 'unified';
import { LineCounter, parseDocument } from 'yaml';

import { getCatalogIndex } from './catalog.js';
import { createDiagnostic } from './diagnostics.js';
import { isAllowedMarkdownUrl } from './https-formats.js';
import { resolveGlossary } from './glossary.js';
import { deepFreeze, normalizeSceneSnapshot } from './scene-state.js';
import {
  validateCalloutDirective,
  validateCueDirective,
  validateDemoDirective,
  validateLessonMetadata,
  validateSceneDirective,
} from './schemas.js';

const markdownParser = unified().use(remarkParse).use(remarkFrontmatter, ['yaml']);
const LESSON_DIRECTIVE_LANGS = new Set(['atlas-scene', 'atlas-callout', 'atlas-cue', 'atlas-demo']);
const OBJECTIVE_REF_RE = /\[LO:\s*([^\]]*)\]/g;

function trimMarkdown(source, start, end) {
  return source.slice(start, end).trim();
}

function pointerSegments(path) {
  return path.split('/').slice(1).map((segment) =>
    segment.replace(/~1/g, '/').replace(/~0/g, '~'),
  ).map((segment) => (/^(0|[1-9]\d*)$/.test(segment) ? Number(segment) : segment));
}

function yamlLocation(document, lineCounter, originLine, path) {
  const node = document.getIn(pointerSegments(path), true);
  if (!node?.range) return null;
  const local = lineCounter.linePos(node.range[0]);
  return { line: originLine + local.line - 1, column: local.col };
}

function yamlErrorLocation(error, lineCounter, originLine) {
  const offset = error.pos?.[0] ?? 0;
  const local = lineCounter.linePos(offset);
  return { line: originLine + local.line - 1, column: local.col };
}

function parseYamlNode(node, scope) {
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

function walkWithAncestors(node, ancestors, visit) {
  visit(node, ancestors);
  const nextAncestors = [...ancestors, node];
  for (const child of node.children ?? []) walkWithAncestors(child, nextAncestors, visit);
}

function isAllowedUrl(url, { image = false, definition = false } = {}) {
  return Boolean(isAllowedMarkdownUrl(url, { image, definition }));
}

function declaredImageSets(visuals) {
  const httpsImages = new Set();
  const assetImages = new Set();
  for (const visual of visuals) {
    if (!visual || typeof visual !== 'object' || typeof visual.alt !== 'string') continue;
    if (typeof visual.src === 'string') httpsImages.add(`${visual.src}\0${visual.alt}`);
    if (typeof visual.asset === 'string') assetImages.add(`asset:${visual.asset}\0${visual.alt}`);
  }
  return { httpsImages, assetImages };
}

function isDeclaredImage(url, alt, { httpsImages, assetImages }) {
  if (!alt) return false;
  return httpsImages.has(`${url}\0${alt}`) || assetImages.has(`${url}\0${alt}`);
}

function objectiveRefDiagnostics(textValue, objectiveIds, at) {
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

function markdownDiagnostics(tree, visuals, {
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

function remapDiagnostics(diagnostics, yaml) {
  return diagnostics.map((diagnostic) => ({
    ...diagnostic,
    ...(yaml.locate(diagnostic.path) ?? yaml.origin),
  }));
}

function sortedDiagnostics(diagnostics) {
  return diagnostics.sort((a, b) =>
    a.line - b.line || a.column - b.column || a.code.localeCompare(b.code),
  );
}

function normalizeLegend(value) {
  if (value === undefined) return 'off';
  if (Array.isArray(value)) return [...value];
  return value;
}

function compareCodeUnit(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function resolveEntityNotes(entries, yaml, scope, catalog, catalogIndex, baseNotes = {}) {
  const diagnostics = [];
  const merged = { ...baseNotes };
  const seen = new Set();
  (entries ?? []).forEach((item, index) => {
    const path = `/entityNotes/${index}/entity`;
    const loc = yaml.locate(path) ?? yaml.origin;
    if (seen.has(item.entity)) {
      diagnostics.push(createDiagnostic(
        `${scope}.semantic.duplicate-entity-note`,
        `duplicate entity note target: ${item.entity}`,
        { ...loc, path },
      ));
      return;
    }
    seen.add(item.entity);
    const knownEntity = (catalog?.entitiesById != null && Object.hasOwn(catalog.entitiesById, item.entity))
      || catalogIndex.entityIds.has(item.entity);
    const knownInspectable = (catalog?.inspectablesById != null && Object.hasOwn(catalog.inspectablesById, item.entity))
      || catalogIndex.inspectableIds.has(item.entity);
    if (!knownEntity && !knownInspectable) {
      diagnostics.push(createDiagnostic(
        `${scope}.semantic.unknown-entity-note-target`,
        `unknown entity note target: ${item.entity}`,
        { ...loc, path },
      ));
      return;
    }
    merged[item.entity] = item.note;
  });
  const sorted = {};
  for (const key of Object.keys(merged).sort(compareCodeUnit)) {
    sorted[key] = merged[key];
  }
  return { diagnostics, notes: sorted };
}

function blocksToMarkdown(blocks) {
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

export function parseLesson(source, catalog) {
  const diagnostics = [];
  let tree;
  try {
    tree = markdownParser.parse(source);
  } catch (error) {
    return {
      ok: false,
      diagnostics: [createDiagnostic('markdown.parse', error.message)],
    };
  }

  const frontmatterNodes = tree.children.filter((node) => node.type === 'yaml');
  if (frontmatterNodes.length !== 1 || tree.children[0]?.type !== 'yaml') {
    diagnostics.push(createDiagnostic(
      'lesson.frontmatter.invalid',
      'lesson must begin with exactly one YAML frontmatter block',
    ));
  }

  const metadataYaml = frontmatterNodes[0] ? parseYamlNode(frontmatterNodes[0], 'lesson') : null;
  diagnostics.push(...(metadataYaml?.diagnostics ?? []));
  const metadata = metadataYaml?.value;
  let glossary = [];
  let lessonEntityNotes = {};
  const objectives = [];
  const objectiveIds = new Set();
  const baseCatalogIndex = getCatalogIndex(catalog);

  if (metadata !== undefined) {
    const metadataDiagnostics = validateLessonMetadata(metadata, metadataYaml).map((diagnostic) => (
      diagnostic.code.startsWith('lesson.schema.') && diagnostic.path === '/schema' && metadata?.schema === 1
        ? {
          ...diagnostic,
          message: 'Schema v1 lessons are no longer supported directly; update frontmatter `schema: 2` (existing atlas-scene directives remain compatible).',
        }
        : diagnostic
    ));
    diagnostics.push(...metadataDiagnostics);
    if (metadataDiagnostics.length === 0) {
      const resolved = resolveGlossary(metadata.glossary);
      diagnostics.push(...remapDiagnostics(resolved.diagnostics, metadataYaml));
      glossary = resolved.terms;
      const resolvedNotes = resolveEntityNotes(
        metadata.entityNotes,
        metadataYaml,
        'lesson',
        catalog,
        baseCatalogIndex,
      );
      diagnostics.push(...resolvedNotes.diagnostics);
      lessonEntityNotes = resolvedNotes.notes;
      (metadata.objectives ?? []).forEach((objective, index) => {
        if (objectiveIds.has(objective.id)) {
          const path = `/objectives/${index}/id`;
          diagnostics.push(createDiagnostic(
            'lesson.objective.duplicate',
            `duplicate learning objective ID: ${objective.id}`,
            { ...(metadataYaml.locate(path) ?? metadataYaml.origin), path },
          ));
          return;
        }
        objectiveIds.add(objective.id);
        objectives.push({ id: objective.id, text: objective.text });
      });
    }
  }

  const visuals = Array.isArray(metadata?.visuals) ? metadata.visuals : [];
  const validVisuals = visuals.filter((visual) => visual && typeof visual === 'object');
  const visualIds = new Set();
  visuals.forEach((visual, index) => {
    if (!visual || typeof visual !== 'object' || typeof visual.id !== 'string') return;
    if (visualIds.has(visual.id)) {
      const path = `/visuals/${index}/id`;
      diagnostics.push(createDiagnostic(
        'lesson.visual.duplicate',
        `duplicate visual ID: ${visual.id}`,
        {
          ...(metadataYaml.locate(path) ?? metadataYaml.origin),
          path,
        },
      ));
    }
    visualIds.add(visual.id);
  });

  const globalDefinitions = new Map();
  walkWithAncestors(tree, [], (node) => {
    if (node.type === 'definition' && !globalDefinitions.has(node.identifier)) {
      globalDefinitions.set(node.identifier, node);
    }
  });

  diagnostics.push(...markdownDiagnostics(tree, validVisuals, { objectiveIds }));

  const sceneNodes = tree.children.filter((node) => node.type === 'code' && node.lang === 'atlas-scene');
  if (sceneNodes.length === 0) {
    diagnostics.push(createDiagnostic(
      'lesson.scene.missing',
      'lesson must contain at least one top-level atlas-scene directive',
    ));
  }

  const firstSceneOffset = sceneNodes[0]?.position.start.offset ?? Infinity;
  for (const node of tree.children) {
    if (node.type === 'code' && node.lang === 'atlas-cue' && node.position.start.offset < firstSceneOffset) {
      diagnostics.push(createDiagnostic(
        'cue.semantic.before-scene',
        'atlas-cue directives must appear after an atlas-scene directive',
        { line: node.position.start.line, column: node.position.start.column, path: '' },
      ));
    }
  }

  const sceneContext = {
    ...catalog,
    visualIds: [...new Set([
      ...(catalog.visualIds ?? []),
      ...validVisuals.filter((visual) => typeof visual.id === 'string').map(({ id }) => id),
    ])],
  };
  const catalogIndex = getCatalogIndex(sceneContext);

  function parseCalloutNode(node) {
    const yaml = parseYamlNode(node, 'callout');
    diagnostics.push(...yaml.diagnostics);
    if (yaml.value === undefined) return null;

    const schemaDiagnostics = validateCalloutDirective(yaml.value, yaml);
    diagnostics.push(...schemaDiagnostics);
    if (schemaDiagnostics.length > 0) return null;

    const calloutObjectives = [];
    (yaml.value.objectives ?? []).forEach((id, index) => {
      if (!objectiveIds.has(id)) {
        const path = `/objectives/${index}`;
        diagnostics.push(createDiagnostic(
          'callout.semantic.unknown-objective',
          `unknown learning objective ID: ${id}`,
          { ...(yaml.locate(path) ?? yaml.origin), path },
        ));
      } else {
        calloutObjectives.push(id);
      }
    });

    const validateFragment = (markdown, path) => {
      try {
        const fragmentTree = markdownParser.parse(markdown);
        const loc = yaml.locate(path) ?? yaml.origin;
        diagnostics.push(...markdownDiagnostics(fragmentTree, validVisuals, {
          objectiveIds,
          externalDefinitions: globalDefinitions,
          lineOffset: Math.max(0, loc.line - 1),
          skipDirectiveNestedCheck: false,
        }));
      } catch (error) {
        diagnostics.push(createDiagnostic('markdown.parse', error.message, {
          ...(yaml.locate(path) ?? yaml.origin),
          path,
        }));
      }
    };
    validateFragment(yaml.value.prompt, '/prompt');
    if (yaml.value.answer !== undefined) validateFragment(yaml.value.answer, '/answer');

    return {
      type: 'callout',
      kind: yaml.value.kind,
      title: yaml.value.title,
      objectives: calloutObjectives,
      promptMarkdown: yaml.value.prompt.trim(),
      answerMarkdown: yaml.value.answer ? yaml.value.answer.trim() : null,
    };
  }

  function parseCueNode(node, parentDirective, seenCueIds) {
    const yaml = parseYamlNode(node, 'cue');
    diagnostics.push(...yaml.diagnostics);
    if (yaml.value === undefined) return null;

    const schemaDiagnostics = validateCueDirective(yaml.value, yaml);
    diagnostics.push(...schemaDiagnostics);
    if (schemaDiagnostics.length > 0) return null;

    if (seenCueIds.has(yaml.value.id)) {
      diagnostics.push(createDiagnostic(
        'scene.cue.duplicate',
        `duplicate cue ID in scene: ${yaml.value.id}`,
        { ...(yaml.locate('/id') ?? yaml.origin), path: '/id' },
      ));
      return null;
    }
    seenCueIds.add(yaml.value.id);

    let hasSemanticError = false;
    (yaml.value.showAdd ?? []).forEach((id, idx) => {
      if (!catalogIndex.entityIds.has(id)) {
        hasSemanticError = true;
        const path = `/showAdd/${idx}`;
        diagnostics.push(createDiagnostic(
          'scene.semantic.unknown-entity',
          `unknown entity ID: ${id}`,
          { ...(yaml.locate(path) ?? yaml.origin), path },
        ));
      }
    });
    (yaml.value.showRemove ?? []).forEach((id, idx) => {
      if (!catalogIndex.entityIds.has(id)) {
        hasSemanticError = true;
        const path = `/showRemove/${idx}`;
        diagnostics.push(createDiagnostic(
          'scene.semantic.unknown-entity',
          `unknown entity ID: ${id}`,
          { ...(yaml.locate(path) ?? yaml.origin), path },
        ));
      }
    });
    (yaml.value.fidelity ?? []).forEach((id, idx) => {
      if (!sceneContext.fidelityIds?.includes(id)) {
        hasSemanticError = true;
        const path = `/fidelity/${idx}`;
        diagnostics.push(createDiagnostic(
          'cue.semantic.unknown-fidelity',
          `unknown fidelity ID: ${id}`,
          { ...(yaml.locate(path) ?? yaml.origin), path },
        ));
      }
    });
    if (Array.isArray(yaml.value.legend)) {
      yaml.value.legend.forEach((id, idx) => {
        if (!catalogIndex.entityIds.has(id)) {
          hasSemanticError = true;
          const path = `/legend/${idx}`;
          diagnostics.push(createDiagnostic(
            'cue.semantic.unknown-legend',
            `unknown legend entity ID: ${id}`,
            { ...(yaml.locate(path) ?? yaml.origin), path },
          ));
        }
      });
    }

    if (!parentDirective || hasSemanticError) return null;

    const removeSet = new Set(yaml.value.showRemove ?? []);
    const mergedShow = [...new Set([
      ...(parentDirective.show ?? []).filter((id) => !removeSet.has(id)),
      ...(yaml.value.showAdd ?? []),
    ])];
    const mergedDirective = {
      ...structuredClone(parentDirective),
      show: mergedShow,
      ...(yaml.value.camera !== undefined ? { camera: structuredClone(yaml.value.camera) } : {}),
      ...(yaml.value.hemispheres !== undefined ? { hemispheres: structuredClone(yaml.value.hemispheres) } : {}),
      ...(yaml.value.fibreFilter !== undefined ? { fibreFilter: structuredClone(yaml.value.fibreFilter) } : {}),
      ...(yaml.value.cutaway !== undefined ? { cutaway: yaml.value.cutaway } : {}),
      ...(yaml.value.tissueOpacity !== undefined ? { tissueOpacity: yaml.value.tissueOpacity } : {}),
      ...(yaml.value.playback !== undefined ? { playback: structuredClone(yaml.value.playback) } : {}),
      ...(yaml.value.selection !== undefined ? { selection: structuredClone(yaml.value.selection) } : {}),
      ...(yaml.value.labels !== undefined ? { labels: structuredClone(yaml.value.labels) } : {}),
      ...(yaml.value.markers !== undefined ? { markers: structuredClone(yaml.value.markers) } : {}),
      ...(yaml.value.cascade !== undefined ? { cascade: structuredClone(yaml.value.cascade) } : {}),
      ...(yaml.value.visual !== undefined ? { visual: yaml.value.visual } : {}),
      ...(yaml.value.layout !== undefined ? { layout: yaml.value.layout } : {}),
      ...(yaml.value.turntable !== undefined ? { turntable: structuredClone(yaml.value.turntable) } : {}),
    };

    try {
      const snapshot = normalizeSceneSnapshot(mergedDirective, sceneContext);
      const fidelityIds = [...new Set([
        ...(parentDirective.fidelity ?? []),
        ...(yaml.value.fidelity ?? []),
      ])].sort();
      return {
        type: 'cue',
        id: yaml.value.id,
        label: yaml.value.label,
        caption: yaml.value.caption ?? parentDirective.caption ?? null,
        legend: normalizeLegend(yaml.value.legend ?? parentDirective.legend),
        fidelityIds,
        snapshot,
        source: {
          line: node.position.start.line,
          column: node.position.start.column,
        },
      };
    } catch (error) {
      if (Array.isArray(error.diagnostics)) {
        diagnostics.push(...remapDiagnostics(error.diagnostics, yaml));
        return null;
      }
      throw error;
    }
  }

  function parseDemoNode(node, parentDirective) {
    const yaml = parseYamlNode(node, 'demo');
    diagnostics.push(...yaml.diagnostics);
    if (yaml.value === undefined) return null;

    const schemaDiagnostics = validateDemoDirective(yaml.value, yaml);
    diagnostics.push(...schemaDiagnostics);
    if (schemaDiagnostics.length > 0) return null;

    if (!parentDirective) {
      diagnostics.push(createDiagnostic(
        'lesson.directive.order',
        'atlas-demo directives must appear inside a scene section',
        { ...yaml.origin, path: '' },
      ));
      return null;
    }

    const visualKeys = yaml.value.kind === 'image-flip'
      ? [['visual', yaml.value.visual]]
      : yaml.value.kind === 'composite-face'
        ? [['topVisual', yaml.value.topVisual], ['bottomVisual', yaml.value.bottomVisual]]
        : [];
    let missingVisual = false;
    for (const [key, visualId] of visualKeys) {
      if (!visualIds.has(visualId)) {
        missingVisual = true;
        const path = `/${key}`;
        diagnostics.push(createDiagnostic(
          'demo.semantic.unknown-visual',
          `unknown demo visual ID: ${visualId}`,
          { ...(yaml.locate(path) ?? yaml.origin), path },
        ));
      }
    }
    if (missingVisual) return null;

    if (yaml.value.kind === 'visual-field-lesion') {
      const seenSiteIds = new Set();
      let duplicateSite = false;
      yaml.value.sites.forEach((site, idx) => {
        if (seenSiteIds.has(site.id)) {
          duplicateSite = true;
          const path = `/sites/${idx}/id`;
          diagnostics.push(createDiagnostic(
            'demo.semantic.duplicate-site',
            `duplicate visual-field lesion site ID: ${site.id}`,
            { ...(yaml.locate(path) ?? yaml.origin), path },
          ));
        }
        seenSiteIds.add(site.id);
      });
      if (duplicateSite) return null;
    }

    if (yaml.value.prompt !== undefined) {
      try {
        diagnostics.push(...markdownDiagnostics(markdownParser.parse(yaml.value.prompt), validVisuals, {
          objectiveIds,
          externalDefinitions: globalDefinitions,
          lineOffset: (yaml.locate('/prompt')?.line ?? yaml.origin.line) - 1,
          skipDirectiveNestedCheck: false,
        }));
      } catch (error) {
        diagnostics.push(createDiagnostic('markdown.parse', error.message, {
          ...(yaml.locate('/prompt') ?? yaml.origin),
          path: '/prompt',
        }));
      }
    }

    const demoVariant = yaml.value.kind === 'image-flip'
      ? {
        visual: yaml.value.visual,
        uprightLabel: yaml.value.uprightLabel ?? 'Upright (holistic face configuration)',
        invertedLabel: yaml.value.invertedLabel ?? '180° Inverted (serial part inspection)',
        cueUpright: yaml.value.cueUpright ?? null,
        cueInverted: yaml.value.cueInverted ?? null,
      }
      : yaml.value.kind === 'composite-face'
        ? {
          topVisual: yaml.value.topVisual,
          bottomVisual: yaml.value.bottomVisual,
          alignedLabel: yaml.value.alignedLabel ?? 'Aligned halves — fused chimeric identity',
          offsetLabel: yaml.value.offsetLabel ?? 'Offset halves — holistic fusion broken',
        }
        : yaml.value.kind === 'receptive-field'
          ? {
            defaultCellType: yaml.value.defaultCellType ?? 'on-center',
          }
          : {
            sites: yaml.value.sites.map((site) => ({
              id: site.id,
              label: site.label,
              syndrome: site.syndrome,
              leftEyeLoss: site.leftEyeLoss,
              rightEyeLoss: site.rightEyeLoss,
              summary: site.summary,
              cue: site.cue ?? null,
            })),
          };

    return {
      type: 'demo',
      kind: yaml.value.kind,
      title: yaml.value.title,
      caption: yaml.value.caption,
      promptMarkdown: yaml.value.prompt ? yaml.value.prompt.trim() : null,
      ...demoVariant,
      source: {
        line: node.position.start.line,
        column: node.position.start.column,
      },
    };
  }

  function parseRegionBlocks(startOffset, endOffset, parentDirective = null) {
    const blocks = [];
    const seenCueIds = new Set();
    let cursor = startOffset;
    const regionSpecialNodes = tree.children.filter((node) => (
      node.position.start.offset >= startOffset
      && node.position.end.offset <= endOffset
      && node.type === 'code'
      && (node.lang === 'atlas-callout' || node.lang === 'atlas-cue' || node.lang === 'atlas-demo')
    ));
    for (const special of regionSpecialNodes) {
      const leading = trimMarkdown(source, cursor, special.position.start.offset);
      if (leading) blocks.push({ type: 'markdown', markdown: leading });
      if (special.lang === 'atlas-callout') {
        const callout = parseCalloutNode(special);
        if (callout) blocks.push(callout);
      } else if (special.lang === 'atlas-cue' && parentDirective) {
        const cue = parseCueNode(special, parentDirective, seenCueIds);
        if (cue) blocks.push(cue);
      } else if (special.lang === 'atlas-demo') {
        const demo = parseDemoNode(special, parentDirective);
        if (demo) blocks.push(demo);
      }
      cursor = special.position.end.offset;
    }
    for (const block of blocks) {
      if (block.type !== 'demo') continue;
      if (block.kind === 'image-flip') {
        for (const [field, cueRef] of [['cueUpright', block.cueUpright], ['cueInverted', block.cueInverted]]) {
          if (cueRef && !seenCueIds.has(cueRef)) {
            diagnostics.push(createDiagnostic(
              'demo.semantic.unknown-cue',
              `unknown demo cue ID in scene: ${cueRef}`,
              { ...block.source, path: `/${field}` },
            ));
          }
        }
      } else if (block.kind === 'visual-field-lesion') {
        block.sites.forEach((site, idx) => {
          if (site.cue && !seenCueIds.has(site.cue)) {
            diagnostics.push(createDiagnostic(
              'demo.semantic.unknown-cue',
              `unknown demo cue ID in scene: ${site.cue}`,
              { ...block.source, path: `/sites/${idx}/cue` },
            ));
          }
        });
      }
    }
    const trailing = trimMarkdown(source, cursor, endOffset);
    if (trailing) blocks.push({ type: 'markdown', markdown: trailing });
    return blocks;
  }

  const scenes = [];
  const sceneIds = new Map();
  for (let index = 0; index < sceneNodes.length; index++) {
    const node = sceneNodes[index];
    const yaml = parseYamlNode(node, 'scene');
    diagnostics.push(...yaml.diagnostics);
    const nextOffset = sceneNodes[index + 1]?.position.start.offset ?? source.length;
    if (yaml.value === undefined) {
      parseRegionBlocks(node.position.end.offset, nextOffset, null);
      continue;
    }

    const schemaDiagnostics = validateSceneDirective(yaml.value, yaml);
    diagnostics.push(...schemaDiagnostics);
    if (schemaDiagnostics.length > 0) {
      parseRegionBlocks(node.position.end.offset, nextOffset, null);
      continue;
    }

    const fidelityDiagnostics = (yaml.value.fidelity ?? []).flatMap((id, fidelityIndex) => {
      if (sceneContext.fidelityIds?.includes(id)) return [];
      const path = `/fidelity/${fidelityIndex}`;
      return [createDiagnostic(
        'scene.semantic.unknown-fidelity',
        `unknown fidelity ID: ${id}`,
        {
          ...(yaml.locate(path) ?? yaml.origin),
          path,
        },
      )];
    });
    diagnostics.push(...fidelityDiagnostics);

    if (Array.isArray(yaml.value.legend)) {
      yaml.value.legend.forEach((id, legendIndex) => {
        if (catalogIndex.entityIds.has(id)) return;
        const path = `/legend/${legendIndex}`;
        diagnostics.push(createDiagnostic(
          'scene.semantic.unknown-legend',
          `unknown legend entity ID: ${id}`,
          {
            ...(yaml.locate(path) ?? yaml.origin),
            path,
          },
        ));
      });
    }

    if (sceneIds.has(yaml.value.id)) {
      diagnostics.push(createDiagnostic(
        'lesson.scene.duplicate',
        `duplicate scene ID: ${yaml.value.id}`,
        {
          ...(yaml.locate('/id') ?? yaml.origin),
          path: '/id',
        },
      ));
      parseRegionBlocks(node.position.end.offset, nextOffset, null);
      continue;
    }
    sceneIds.set(yaml.value.id, node.position.start.line);

    const resolvedSceneNotes = resolveEntityNotes(
      yaml.value.entityNotes,
      yaml,
      'scene',
      sceneContext,
      catalogIndex,
      lessonEntityNotes,
    );
    diagnostics.push(...resolvedSceneNotes.diagnostics);

    const { entityNotes: _sceneEntityNotes, ...sceneDirectiveForSnapshot } = yaml.value;
    let snapshot = null;
    try {
      snapshot = normalizeSceneSnapshot(sceneDirectiveForSnapshot, sceneContext);
    } catch (error) {
      if (Array.isArray(error.diagnostics)) {
        diagnostics.push(...remapDiagnostics(error.diagnostics, yaml));
      } else {
        throw error;
      }
    }

    const blocks = parseRegionBlocks(
      node.position.end.offset,
      nextOffset,
      snapshot ? sceneDirectiveForSnapshot : null,
    );
    if (!snapshot) continue;

    const cues = blocks.filter((block) => block.type === 'cue');
    scenes.push({
      id: yaml.value.id,
      title: yaml.value.title ?? null,
      caption: yaml.value.caption ?? null,
      legend: normalizeLegend(yaml.value.legend),
      fidelityIds: [...(yaml.value.fidelity ?? [])].sort(),
      entityNotes: resolvedSceneNotes.notes,
      proseMarkdown: blocksToMarkdown(blocks),
      blocks,
      cues,
      snapshot,
      source: {
        line: node.position.start.line,
        column: node.position.start.column,
      },
    });
  }

  if (metadata?.entryScene && !sceneIds.has(metadata.entryScene)) {
    diagnostics.push(createDiagnostic(
      'lesson.semantic.unknown-entry-scene',
      `unknown entry scene ID: ${metadata.entryScene}`,
      {
        ...(metadataYaml.locate('/entryScene') ?? metadataYaml.origin),
        path: '/entryScene',
      },
    ));
  }

  const introductionStart = frontmatterNodes[0]?.position.end.offset ?? 0;
  const introductionEnd = sceneNodes[0]?.position.start.offset ?? source.length;
  const introductionBlocks = parseRegionBlocks(introductionStart, introductionEnd, null);

  if (diagnostics.length > 0 || metadata === undefined) {
    return { ok: false, diagnostics: sortedDiagnostics(diagnostics) };
  }

  const markdownDefinitions = {};
  for (const [identifier, node] of globalDefinitions.entries()) {
    Object.defineProperty(markdownDefinitions, identifier, {
      value: {
        url: node.url,
        title: node.title ?? null,
      },
      enumerable: true,
      configurable: true,
      writable: true,
    });
  }

  return {
    ok: true,
    value: deepFreeze({
      schemaVersion: metadata.schema,
      id: metadata.id ?? null,
      title: metadata.title,
      summary: metadata.summary ?? null,
      status: metadata.status ?? null,
      entrySceneId: metadata.entryScene ?? null,
      objectives,
      visuals: structuredClone(visuals),
      glossary,
      entityNotes: lessonEntityNotes,
      markdownDefinitions,
      introductionMarkdown: blocksToMarkdown(introductionBlocks),
      introductionBlocks,
      scenes,
    }),
  };
}
