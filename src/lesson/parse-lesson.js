import { deepFreeze } from '../shared/utils.js';
import { getCatalogIndex } from './catalog.js';
import {
  extractUiExtensions,
  normalizeLegend,
  parseCueNode,
  resolveEntityNotes,
  stripUiExtensions,
  validateSelectionSecondary,
} from './cue-parser.js';
import {
  MAX_DEMOS_PER_LESSON,
  MAX_DEMOS_PER_SCENE,
  parseCalloutNode,
  parseDemoNode,
  validateDemoCueRefs,
} from './demo-parser.js';
import { createDiagnostic } from './diagnostics.js';
import { resolveGlossary } from './glossary.js';
import {
  blocksToMarkdown,
  markdownDiagnostics,
  markdownParser,
  validateAndCollectEntityRefs,
  walkWithAncestors,
} from './markdown-checks.js';
import { normalizeSceneSnapshot } from './scene-state.js';
import {
  validateLessonMetadata,
  validateSceneDirective,
} from './schemas.js';
import {
  EMPTY_VISUAL_OVERLAYS,
  extractVisualOverlays,
  validateVisualOverlays,
} from './visual-overlays.js';
import {
  leadingTrimmedLine,
  parseYamlDirective,
  parseYamlNode,
  remapDiagnostics,
  sortedDiagnostics,
  trimMarkdown,
} from './yaml-locator.js';

function parseLesson(source, catalog) {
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
  const calloutContext = { objectiveIds, validVisuals, globalDefinitions };
  const cueContext = { sceneContext, catalogIndex };
  const demoContext = { visualIds, validVisuals, objectiveIds, globalDefinitions };

  let totalDemoCount = 0;

  function parseRegion(startOffset, endOffset, parentDirective = null) {
    const blocks = [];
    const fragments = [];
    const seenCueIds = new Set();
    let sceneDemoCount = 0;
    let cursor = startOffset;
    const regionSpecialNodes = tree.children.filter((node) => (
      node.position.start.offset >= startOffset
      && node.position.end.offset <= endOffset
      && node.type === 'code'
      && (node.lang === 'atlas-callout' || node.lang === 'atlas-cue' || node.lang === 'atlas-demo')
    ));
    for (const special of regionSpecialNodes) {
      const leading = trimMarkdown(source, cursor, special.position.start.offset);
      if (leading) {
        blocks.push({ type: 'markdown', markdown: leading });
        fragments.push({
          markdown: leading,
          line: leadingTrimmedLine(source, cursor, special.position.start.offset),
          path: '',
        });
      }
      if (special.lang === 'atlas-callout') {
        const parsedCallout = parseCalloutNode(special, calloutContext);
        diagnostics.push(...parsedCallout.diagnostics);
        if (parsedCallout.callout) {
          blocks.push(parsedCallout.callout);
          fragments.push(...parsedCallout.fragments);
        }
      } else if (special.lang === 'atlas-cue' && parentDirective) {
        const parsedCue = parseCueNode(special, parentDirective, seenCueIds, cueContext);
        diagnostics.push(...parsedCue.diagnostics);
        if (parsedCue.cue) blocks.push(parsedCue.cue);
      } else if (special.lang === 'atlas-demo') {
        sceneDemoCount += 1;
        totalDemoCount += 1;
        const exceedsScene = sceneDemoCount > MAX_DEMOS_PER_SCENE;
        const exceedsLesson = totalDemoCount > MAX_DEMOS_PER_LESSON;
        if (sceneDemoCount === MAX_DEMOS_PER_SCENE + 1) {
          diagnostics.push(createDiagnostic(
            'demo.semantic.too-many-demos',
            `scene exceeds maximum of ${MAX_DEMOS_PER_SCENE} interactive demos`,
            {
              line: special.position.start.line,
              column: special.position.start.column,
              path: '',
            },
          ));
        }
        if (totalDemoCount === MAX_DEMOS_PER_LESSON + 1) {
          diagnostics.push(createDiagnostic(
            'demo.semantic.too-many-demos',
            `lesson exceeds maximum of ${MAX_DEMOS_PER_LESSON} interactive demos`,
            {
              line: special.position.start.line,
              column: special.position.start.column,
              path: '',
            },
          ));
        }
        if (!exceedsScene && !exceedsLesson) {
          const parsedDemo = parseDemoNode(special, parentDirective, demoContext);
          diagnostics.push(...parsedDemo.diagnostics);
          if (parsedDemo.demo) {
            blocks.push(parsedDemo.demo);
            fragments.push(...parsedDemo.fragments);
          }
        }
      }
      cursor = special.position.end.offset;
    }
    diagnostics.push(...validateDemoCueRefs(blocks, seenCueIds));
    const trailing = trimMarkdown(source, cursor, endOffset);
    if (trailing) {
      blocks.push({ type: 'markdown', markdown: trailing });
      fragments.push({
        markdown: trailing,
        line: leadingTrimmedLine(source, cursor, endOffset),
        path: '',
      });
    }
    return { blocks, fragments };
  }

  const scenes = [];
  const sceneIds = new Map();
  for (let index = 0; index < sceneNodes.length; index++) {
    const node = sceneNodes[index];
    const parsedScene = parseYamlDirective(node, 'scene', validateSceneDirective);
    diagnostics.push(...parsedScene.diagnostics);
    const nextOffset = sceneNodes[index + 1]?.position.start.offset ?? source.length;
    if (!parsedScene.ok) {
      parseRegion(node.position.end.offset, nextOffset, null);
      continue;
    }
    const { yaml } = parsedScene;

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
      parseRegion(node.position.end.offset, nextOffset, null);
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

    const sceneSecondaryDiagnostics = validateSelectionSecondary(
      yaml.value,
      yaml,
      sceneContext,
      catalogIndex,
      '/selection',
    );
    diagnostics.push(...sceneSecondaryDiagnostics);
    const sceneOverlayDiagnostics = validateVisualOverlays(
      yaml.value,
      yaml,
      sceneContext,
      catalogIndex,
      '',
    );
    diagnostics.push(...sceneOverlayDiagnostics);

    const sceneUi = extractUiExtensions(yaml.value);
    const { entityNotes: _sceneEntityNotes, autoLabelProse: sceneAutoLabelProse, ...sceneDirectiveWithUi } = yaml.value;
    let snapshot = null;
    try {
      snapshot = normalizeSceneSnapshot(stripUiExtensions(yaml.value), sceneContext);
    } catch (error) {
      if (Array.isArray(error.diagnostics)) {
        diagnostics.push(...remapDiagnostics(error.diagnostics, yaml));
      } else {
        throw error;
      }
    }

    const { blocks, fragments: sceneFragments } = parseRegion(
      node.position.end.offset,
      nextOffset,
      snapshot ? sceneDirectiveWithUi : null,
    );
    const cues = blocks.filter((block) => block.type === 'cue');
    const sceneMarkerIds = new Set();
    if (snapshot) {
      for (const marker of snapshot.annotations?.markers ?? []) sceneMarkerIds.add(marker.id);
    }
    for (const cue of cues) {
      for (const marker of cue.snapshot?.annotations?.markers ?? []) sceneMarkerIds.add(marker.id);
      for (const step of cue.steps ?? []) {
        for (const marker of step.snapshot?.annotations?.markers ?? []) sceneMarkerIds.add(marker.id);
      }
    }
    const entityRefResult = validateAndCollectEntityRefs(
      sceneFragments,
      sceneContext,
      catalogIndex,
      sceneMarkerIds,
    );
    diagnostics.push(...entityRefResult.diagnostics);

    if (!snapshot || sceneSecondaryDiagnostics.length > 0 || sceneOverlayDiagnostics.length > 0) continue;

    scenes.push({
      id: yaml.value.id,
      title: yaml.value.title ?? null,
      caption: yaml.value.caption ?? null,
      legend: normalizeLegend(yaml.value.legend),
      fidelityIds: [...(yaml.value.fidelity ?? [])].sort(),
      entityNotes: resolvedSceneNotes.notes,
      autoLabelProse: Boolean(sceneAutoLabelProse ?? metadata?.autoLabelProse ?? false),
      selectionTiers: sceneUi.selectionTiers,
      cascadeUi: sceneUi.cascadeUi,
      visualOverlays: extractVisualOverlays(yaml.value),
      proseEntityRefs: entityRefResult.refs,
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
  const { blocks: introductionBlocks, fragments: introductionFragments } = parseRegion(
    introductionStart,
    introductionEnd,
    null,
  );
  const introEntityRefResult = validateAndCollectEntityRefs(
    introductionFragments,
    sceneContext,
    catalogIndex,
    new Set(),
  );
  diagnostics.push(...introEntityRefResult.diagnostics);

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
      autoLabelProse: Boolean(metadata.autoLabelProse ?? false),
      objectives,
      visuals: structuredClone(visuals),
      glossary,
      entityNotes: lessonEntityNotes,
      introEntityRefs: introEntityRefResult.refs,
      markdownDefinitions,
      introductionMarkdown: blocksToMarkdown(introductionBlocks),
      introductionBlocks,
      scenes,
    }),
  };
}

export { EMPTY_VISUAL_OVERLAYS, parseLesson };
