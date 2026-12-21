import remarkFrontmatter from 'remark-frontmatter';
import remarkParse from 'remark-parse';
import { unified } from 'unified';
import { LineCounter, parseDocument } from 'yaml';

import { getCatalogIndex } from './catalog.js';
import { createDiagnostic } from './diagnostics.js';
import { isAllowedMarkdownUrl } from './https-formats.js';
import { resolveGlossary } from './glossary.js';
import { deepFreeze, normalizeSceneSnapshot, splitEntityHemiRef } from './scene-state.js';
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
const ENTITY_REF_SCAN_RE = /\[\[entity:([^\[\]\n\r]*)\]\]|\[\[entity:/g;
const ENTITY_OR_HEMI_RE = /^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*(?::[LR])?$/;
const MAX_ENTITY_REF_LABEL_CODE_POINTS = 80;

function compareCodeUnit(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function sortedUnique(values = []) {
  return [...new Set(values)].sort(compareCodeUnit);
}

function ownGet(record, key) {
  return record && typeof key === 'string' && Object.hasOwn(record, key) ? record[key] : undefined;
}

function codePointLength(value) {
  let count = 0;
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < value.length) {
      const next = value.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) i++;
    }
    count++;
  }
  return count;
}

function lineAtOffset(text, offset) {
  let line = 1;
  for (let i = 0; i < offset && i < text.length; i++) {
    if (text.charCodeAt(i) === 10) line++;
  }
  return line;
}

function leadingTrimmedLine(source, startOffset, endOffset) {
  let first = startOffset;
  while (first < endOffset && /\s/.test(source[first])) first++;
  return lineAtOffset(source, first);
}

function extractUiExtensions(directive) {
  const secondary = Array.isArray(directive?.selection?.secondary)
    ? sortedUnique(directive.selection.secondary)
    : [];
  const cascade = directive?.cascade;
  const cascadeUi = cascade && typeof cascade === 'object'
    ? Object.freeze({
      mode: cascade.mode ?? 'loop',
      trigger: cascade.trigger ?? 'auto',
    })
    : null;
  return {
    selectionTiers: Object.freeze({ secondary: Object.freeze(secondary) }),
    cascadeUi,
  };
}

function normalizeVec3(vec) {
  return [vec[0] === 0 ? 0 : vec[0], vec[1] === 0 ? 0 : vec[1], vec[2] === 0 ? 0 : vec[2]];
}

function normalizeAxisVec3(vec) {
  if (!Array.isArray(vec) || vec.length !== 3) return null;
  const [nx, ny, nz] = vec;
  if (!Number.isFinite(nx) || !Number.isFinite(ny) || !Number.isFinite(nz)) return null;
  const maxAbs = Math.max(Math.abs(nx), Math.abs(ny), Math.abs(nz));
  if (!(maxAbs > 0)) return null;
  const sx = nx / maxAbs;
  const sy = ny / maxAbs;
  const sz = nz / maxAbs;
  const scaledLen = Math.hypot(sx, sy, sz);
  if (!(scaledLen > 0) || !Number.isFinite(scaledLen)) return null;
  if (maxAbs <= 1e150) {
    const lenSq = nx * nx + ny * ny + nz * nz;
    if (!(lenSq > 1e-6)) return null;
  }
  return normalizeVec3([sx / scaledLen, sy / scaledLen, sz / scaledLen]);
}

export const EMPTY_VISUAL_OVERLAYS = Object.freeze({
  labelAnchors: Object.freeze({}),
  markerSurface: Object.freeze({}),
  surfacePatches: Object.freeze([]),
  streamlineHighlights: Object.freeze([]),
});

function extractVisualOverlays(directive) {
  const anchorEntries = new Map();
  for (const item of directive?.labels ?? []) {
    if (item && typeof item === 'object' && Array.isArray(item.anchorMni)) {
      anchorEntries.set(item.target, normalizeVec3(item.anchorMni));
    }
  }
  const labelAnchors = {};
  for (const key of [...anchorEntries.keys()].sort(compareCodeUnit)) {
    Object.defineProperty(labelAnchors, key, {
      value: anchorEntries.get(key),
      enumerable: true,
      configurable: true,
      writable: true,
    });
  }

  const markerSurfaceEntries = new Map();
  for (const marker of directive?.markers ?? []) {
    if (
      marker
      && typeof marker === 'object'
      && (marker.kind === 'lesion' || marker.kind === 'locus')
      && marker.surface === true
    ) {
      markerSurfaceEntries.set(marker.id, true);
    }
  }
  const markerSurface = {};
  for (const key of [...markerSurfaceEntries.keys()].sort(compareCodeUnit)) {
    Object.defineProperty(markerSurface, key, {
      value: true,
      enumerable: true,
      configurable: true,
      writable: true,
    });
  }

  const surfacePatches = (directive?.surfacePatches ?? []).map((patch) => {
    const { entityId, hemi } = splitEntityHemiRef(patch.target);
    const normalAxis = Array.isArray(patch.normalAxis) ? normalizeAxisVec3(patch.normalAxis) : null;
    const normalMinDot = patch.normalMinDot !== undefined
      ? (patch.normalMinDot === 0 ? 0 : patch.normalMinDot)
      : (normalAxis ? 0.15 : -1);
    const intensity = patch.intensity !== undefined ? patch.intensity : 0.85;
    return {
      id: patch.id,
      target: patch.target,
      entityId,
      hemi,
      centerMni: normalizeVec3(patch.centerMni),
      radiusMm: patch.radiusMm === 0 ? 0 : patch.radiusMm,
      normalAxis,
      normalMinDot,
      color: patch.color ?? null,
      intensity,
    };
  });

  const streamlineHighlights = (directive?.streamlineHighlights ?? []).map((highlight) => {
    const { entityId, hemi } = splitEntityHemiRef(highlight.target);
    return {
      id: highlight.id,
      target: highlight.target,
      entityId,
      hemi,
      centerMni: normalizeVec3(highlight.centerMni),
      radiusMm: highlight.radiusMm === 0 ? 0 : highlight.radiusMm,
      color: highlight.color ?? null,
      kind: highlight.kind ?? 'highlight',
    };
  });

  return deepFreeze({
    labelAnchors,
    markerSurface,
    surfacePatches,
    streamlineHighlights,
  });
}

function validateVisualOverlays(directive, yaml, catalog, catalogIndex, basePath = '') {
  const diagnostics = [];

  if (Array.isArray(directive?.surfacePatches)) {
    const seenIds = new Set();
    const regionPatchCounts = new Map();
    directive.surfacePatches.forEach((patch, index) => {
      const itemPath = `${basePath}/surfacePatches/${index}`;
      if (seenIds.has(patch.id)) {
        const idPath = `${itemPath}/id`;
        diagnostics.push(createDiagnostic(
          'scene.semantic.duplicate-surface-patch-id',
          `duplicate surface patch ID: ${patch.id}`,
          { ...(yaml.locate(idPath) ?? yaml.origin), path: idPath },
        ));
      } else {
        seenIds.add(patch.id);
      }

      const targetPath = `${itemPath}/target`;
      const { entityId, hemi } = splitEntityHemiRef(patch.target);
      if (entityId === 'layer.cortex') {
        if (!catalogIndex.entityIds.has('layer.cortex')) {
          diagnostics.push(createDiagnostic(
            'scene.semantic.invalid-surface-patch-target',
            `surface patch target must be layer.cortex or a catalog region.* entity: ${patch.target}`,
            { ...(yaml.locate(targetPath) ?? yaml.origin), path: targetPath },
          ));
        } else if (hemi) {
          diagnostics.push(createDiagnostic(
            'scene.semantic.unsupported-hemisphere-filter',
            `surface patch target does not support hemisphere qualification: ${patch.target}`,
            { ...(yaml.locate(targetPath) ?? yaml.origin), path: targetPath },
          ));
        }
      } else if (entityId.startsWith('region.') && catalogIndex.entityIds.has(entityId)) {
        if (hemi) {
          const entity = ownGet(catalog.entitiesById, entityId);
          if (!entity || entity.hemisphereMode !== 'bilateral') {
            diagnostics.push(createDiagnostic(
              'scene.semantic.unsupported-hemisphere-filter',
              `entity does not support hemisphere-qualified surface patch: ${patch.target}`,
              { ...(yaml.locate(targetPath) ?? yaml.origin), path: targetPath },
            ));
          }
        }
        const hemiKeys = hemi ? [`${entityId}:${hemi}`] : [`${entityId}:L`, `${entityId}:R`];
        let exceeded = false;
        for (const key of hemiKeys) {
          const nextCount = (regionPatchCounts.get(key) ?? 0) + 1;
          regionPatchCounts.set(key, nextCount);
          if (nextCount > 4) exceeded = true;
        }
        if (exceeded) {
          diagnostics.push(createDiagnostic(
            'scene.semantic.too-many-region-patches',
            `at most 4 surface patches are supported per region hemisphere: ${patch.target}`,
            { ...(yaml.locate(targetPath) ?? yaml.origin), path: targetPath },
          ));
        }
      } else {
        diagnostics.push(createDiagnostic(
          'scene.semantic.invalid-surface-patch-target',
          `surface patch target must be layer.cortex or a catalog region.* entity: ${patch.target}`,
          { ...(yaml.locate(targetPath) ?? yaml.origin), path: targetPath },
        ));
      }

      if (Array.isArray(patch.normalAxis)) {
        if (!normalizeAxisVec3(patch.normalAxis)) {
          const normalPath = `${itemPath}/normalAxis`;
          diagnostics.push(createDiagnostic(
            'scene.semantic.invalid-surface-patch-normal',
            'surface patch normalAxis must be a non-zero vector',
            { ...(yaml.locate(normalPath) ?? yaml.origin), path: normalPath },
          ));
        }
      }
    });
  }

  if (Array.isArray(directive?.streamlineHighlights)) {
    const seenIds = new Set();
    directive.streamlineHighlights.forEach((highlight, index) => {
      const itemPath = `${basePath}/streamlineHighlights/${index}`;
      if (seenIds.has(highlight.id)) {
        const idPath = `${itemPath}/id`;
        diagnostics.push(createDiagnostic(
          'scene.semantic.duplicate-streamline-highlight-id',
          `duplicate streamline highlight ID: ${highlight.id}`,
          { ...(yaml.locate(idPath) ?? yaml.origin), path: idPath },
        ));
      } else {
        seenIds.add(highlight.id);
      }

      const targetPath = `${itemPath}/target`;
      const { entityId, hemi } = splitEntityHemiRef(highlight.target);
      if (entityId === 'pathway.optic-radiation') {
        if (!catalogIndex.entityIds.has('pathway.optic-radiation')) {
          diagnostics.push(createDiagnostic(
            'scene.semantic.invalid-streamline-highlight-target',
            `streamline highlight target must be pathway.optic-radiation or a catalog tract.* entity: ${highlight.target}`,
            { ...(yaml.locate(targetPath) ?? yaml.origin), path: targetPath },
          ));
        } else if (hemi) {
          diagnostics.push(createDiagnostic(
            'scene.semantic.unsupported-hemisphere-filter',
            `streamline highlight target does not support hemisphere qualification: ${highlight.target}`,
            { ...(yaml.locate(targetPath) ?? yaml.origin), path: targetPath },
          ));
        }
      } else if (entityId.startsWith('tract.') && catalogIndex.entityIds.has(entityId)) {
        if (hemi) {
          const entity = ownGet(catalog.entitiesById, entityId);
          if (!entity || entity.hemisphereMode !== 'bilateral') {
            diagnostics.push(createDiagnostic(
              'scene.semantic.unsupported-hemisphere-filter',
              `entity does not support hemisphere-qualified streamline highlight: ${highlight.target}`,
              { ...(yaml.locate(targetPath) ?? yaml.origin), path: targetPath },
            ));
          }
        }
      } else {
        diagnostics.push(createDiagnostic(
          'scene.semantic.invalid-streamline-highlight-target',
          `streamline highlight target must be pathway.optic-radiation or a catalog tract.* entity: ${highlight.target}`,
          { ...(yaml.locate(targetPath) ?? yaml.origin), path: targetPath },
        ));
      }
    });
  }

  return diagnostics;
}

function stripUiExtensions(directive) {
  const cleaned = { ...directive };
  delete cleaned.autoLabelProse;
  delete cleaned.entityNotes;
  delete cleaned.surfacePatches;
  delete cleaned.streamlineHighlights;
  if (Array.isArray(cleaned.labels)) {
    cleaned.labels = cleaned.labels.map((item) => {
      if (item && typeof item === 'object' && Object.hasOwn(item, 'anchorMni')) {
        const { anchorMni: _anchorMni, ...labelRest } = item;
        return labelRest;
      }
      return item;
    });
  }
  if (Array.isArray(cleaned.markers)) {
    cleaned.markers = cleaned.markers.map((item) => {
      if (item && typeof item === 'object' && Object.hasOwn(item, 'surface')) {
        const { surface: _surface, ...markerRest } = item;
        return markerRest;
      }
      return item;
    });
  }
  if (cleaned.selection && typeof cleaned.selection === 'object' && Object.hasOwn(cleaned.selection, 'secondary')) {
    const { secondary: _secondary, ...selectionRest } = cleaned.selection;
    cleaned.selection = selectionRest;
  }
  if (cleaned.cascade && typeof cleaned.cascade === 'object'
    && (Object.hasOwn(cleaned.cascade, 'mode') || Object.hasOwn(cleaned.cascade, 'trigger'))) {
    const { mode: _mode, trigger: _trigger, ...cascadeRest } = cleaned.cascade;
    cleaned.cascade = cascadeRest;
  }
  return cleaned;
}

function applyDirectiveDelta(baseDirective, delta) {
  const removeSet = new Set(delta.showRemove ?? []);
  const mergedShow = [...new Set([
    ...(baseDirective.show ?? []).filter((id) => !removeSet.has(id)),
    ...(delta.showAdd ?? []),
  ])];
  return {
    ...structuredClone(baseDirective),
    show: mergedShow,
    ...(delta.camera !== undefined ? { camera: structuredClone(delta.camera) } : {}),
    ...(delta.hemispheres !== undefined ? { hemispheres: structuredClone(delta.hemispheres) } : {}),
    ...(delta.fibreFilter !== undefined ? { fibreFilter: structuredClone(delta.fibreFilter) } : {}),
    ...(delta.cutaway !== undefined ? { cutaway: delta.cutaway } : {}),
    ...(delta.tissueOpacity !== undefined ? { tissueOpacity: delta.tissueOpacity } : {}),
    ...(delta.playback !== undefined ? { playback: structuredClone(delta.playback) } : {}),
    ...(delta.selection !== undefined ? { selection: structuredClone(delta.selection) } : {}),
    ...(delta.labels !== undefined ? { labels: structuredClone(delta.labels) } : {}),
    ...(delta.markers !== undefined ? { markers: structuredClone(delta.markers) } : {}),
    ...(delta.surfacePatches !== undefined ? { surfacePatches: structuredClone(delta.surfacePatches) } : {}),
    ...(delta.streamlineHighlights !== undefined ? { streamlineHighlights: structuredClone(delta.streamlineHighlights) } : {}),
    ...(delta.cascade !== undefined ? { cascade: structuredClone(delta.cascade) } : {}),
    ...(delta.visual !== undefined ? { visual: delta.visual } : {}),
    ...(delta.layout !== undefined ? { layout: delta.layout } : {}),
    ...(delta.turntable !== undefined ? { turntable: structuredClone(delta.turntable) } : {}),
  };
}

function validateSelectionSecondary(directive, yaml, catalog, catalogIndex, basePath = '/selection') {
  const secondary = directive?.selection?.secondary;
  if (!Array.isArray(secondary) || secondary.length === 0) return [];
  const diagnostics = [];
  const primaryByEntity = new Map();
  const recordPrimary = (ref) => {
    if (typeof ref !== 'string' || !ref) return;
    const { entityId, hemi } = splitEntityHemiRef(ref);
    const entry = primaryByEntity.get(entityId) ?? { whole: false, L: false, R: false };
    if (hemi === 'L') entry.L = true;
    else if (hemi === 'R') entry.R = true;
    else { entry.whole = true; entry.L = true; entry.R = true; }
    primaryByEntity.set(entityId, entry);
  };
  for (const ref of directive?.selection?.emphasized ?? []) recordPrimary(ref);
  recordPrimary(directive?.selection?.selected);
  secondary.forEach((ref, index) => {
    const path = `${basePath}/secondary/${index}`;
    const loc = yaml.locate(path) ?? yaml.origin;
    const { entityId, hemi } = splitEntityHemiRef(ref);
    if (!catalogIndex.entityIds.has(entityId)) {
      diagnostics.push(createDiagnostic(
        'scene.semantic.unknown-entity',
        `unknown entity ID: ${entityId}`,
        { ...loc, path },
      ));
    } else if (hemi) {
      const entity = ownGet(catalog.entitiesById, entityId);
      if (entity && entity.hemisphereMode !== 'bilateral') {
        diagnostics.push(createDiagnostic(
          'scene.semantic.unsupported-hemisphere-filter',
          `entity does not support hemisphere-qualified selection: ${ref}`,
          { ...loc, path },
        ));
      }
    }
    const primary = primaryByEntity.get(entityId);
    const overlaps = Boolean(primary) && (
      hemi === 'L' ? primary.L : (hemi === 'R' ? primary.R : (primary.whole || primary.L || primary.R))
    );
    if (overlaps) {
      diagnostics.push(createDiagnostic(
        'scene.semantic.duplicate-selection-tier',
        `entity overlaps between primary selection (selected/emphasized) and selection.secondary: ${ref}`,
        { ...loc, path },
      ));
    }
  });
  return diagnostics;
}

function validateAndCollectEntityRefs(fragments, catalog, catalogIndex, sceneMarkerIds = new Set()) {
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

    const promptLine = (yaml.locate('/prompt') ?? yaml.origin).line;
    const answerLine = yaml.value.answer !== undefined ? (yaml.locate('/answer') ?? yaml.origin).line : null;
    return {
      callout: {
        type: 'callout',
        kind: yaml.value.kind,
        title: yaml.value.title,
        objectives: calloutObjectives,
        promptMarkdown: yaml.value.prompt.trim(),
        answerMarkdown: yaml.value.answer ? yaml.value.answer.trim() : null,
      },
      fragments: [
        { markdown: yaml.value.prompt, line: promptLine, path: '/prompt' },
        ...(yaml.value.answer !== undefined
          ? [{ markdown: yaml.value.answer, line: answerLine, path: '/answer' }]
          : []),
      ],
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

    const mergedDirective = applyDirectiveDelta(parentDirective, yaml.value);
    const secondaryDiagnostics = yaml.value.selection !== undefined
      ? validateSelectionSecondary(mergedDirective, yaml, sceneContext, catalogIndex, '/selection')
      : [];
    diagnostics.push(...secondaryDiagnostics);
    const cueOverlayDiagnostics = (yaml.value.surfacePatches !== undefined || yaml.value.streamlineHighlights !== undefined)
      ? validateVisualOverlays(yaml.value, yaml, sceneContext, catalogIndex, '')
      : [];
    diagnostics.push(...cueOverlayDiagnostics);

    let cueSnapshot = null;
    try {
      cueSnapshot = normalizeSceneSnapshot(stripUiExtensions(mergedDirective), sceneContext);
    } catch (error) {
      if (Array.isArray(error.diagnostics)) {
        diagnostics.push(...remapDiagnostics(error.diagnostics, yaml));
      } else {
        throw error;
      }
    }

    const cueFidelityIds = [...new Set([
      ...(parentDirective.fidelity ?? []),
      ...(yaml.value.fidelity ?? []),
    ])].sort();
    const cueUi = extractUiExtensions(mergedDirective);
    const cueCaption = yaml.value.caption ?? parentDirective.caption ?? null;
    const cueLegendRaw = yaml.value.legend ?? parentDirective.legend;

    const steps = [];
    const seenStepIds = new Set();
    if (Array.isArray(yaml.value.steps)) {
      yaml.value.steps.forEach((step, stepIndex) => {
        const stepPath = `/steps/${stepIndex}`;
        if (seenStepIds.has(step.id)) {
          diagnostics.push(createDiagnostic(
            'cue.step.duplicate',
            `duplicate step ID in cue: ${step.id}`,
            { ...(yaml.locate(`${stepPath}/id`) ?? yaml.origin), path: `${stepPath}/id` },
          ));
          return;
        }
        seenStepIds.add(step.id);

        let stepSemanticError = false;
        (step.showAdd ?? []).forEach((id, idx) => {
          if (!catalogIndex.entityIds.has(id)) {
            stepSemanticError = true;
            const path = `${stepPath}/showAdd/${idx}`;
            diagnostics.push(createDiagnostic(
              'scene.semantic.unknown-entity',
              `unknown entity ID: ${id}`,
              { ...(yaml.locate(path) ?? yaml.origin), path },
            ));
          }
        });
        (step.showRemove ?? []).forEach((id, idx) => {
          if (!catalogIndex.entityIds.has(id)) {
            stepSemanticError = true;
            const path = `${stepPath}/showRemove/${idx}`;
            diagnostics.push(createDiagnostic(
              'scene.semantic.unknown-entity',
              `unknown entity ID: ${id}`,
              { ...(yaml.locate(path) ?? yaml.origin), path },
            ));
          }
        });
        (step.fidelity ?? []).forEach((id, idx) => {
          if (!sceneContext.fidelityIds?.includes(id)) {
            stepSemanticError = true;
            const path = `${stepPath}/fidelity/${idx}`;
            diagnostics.push(createDiagnostic(
              'cue.semantic.unknown-fidelity',
              `unknown fidelity ID: ${id}`,
              { ...(yaml.locate(path) ?? yaml.origin), path },
            ));
          }
        });
        if (Array.isArray(step.legend)) {
          step.legend.forEach((id, idx) => {
            if (!catalogIndex.entityIds.has(id)) {
              stepSemanticError = true;
              const path = `${stepPath}/legend/${idx}`;
              diagnostics.push(createDiagnostic(
                'cue.semantic.unknown-legend',
                `unknown legend entity ID: ${id}`,
                { ...(yaml.locate(path) ?? yaml.origin), path },
              ));
            }
          });
        }
        if (stepSemanticError) return;

        const stepMergedDirective = applyDirectiveDelta(mergedDirective, step);
        const stepSecondaryDiagnostics = step.selection !== undefined
          ? validateSelectionSecondary(stepMergedDirective, yaml, sceneContext, catalogIndex, `${stepPath}/selection`)
          : [];
        diagnostics.push(...stepSecondaryDiagnostics);
        const stepOverlayDiagnostics = (step.surfacePatches !== undefined || step.streamlineHighlights !== undefined)
          ? validateVisualOverlays(step, yaml, sceneContext, catalogIndex, stepPath)
          : [];
        diagnostics.push(...stepOverlayDiagnostics);

        let stepSnapshot = null;
        try {
          stepSnapshot = normalizeSceneSnapshot(stripUiExtensions(stepMergedDirective), sceneContext);
        } catch (error) {
          if (Array.isArray(error.diagnostics)) {
            const prefixed = error.diagnostics.map((diag) => ({
              ...diag,
              path: diag.path ? `${stepPath}${diag.path}` : stepPath,
            }));
            diagnostics.push(...remapDiagnostics(prefixed, yaml));
            return;
          }
          throw error;
        }
        if (stepSecondaryDiagnostics.length > 0 || stepOverlayDiagnostics.length > 0) return;

        const stepFidelityIds = [...new Set([
          ...cueFidelityIds,
          ...(step.fidelity ?? []),
        ])].sort();
        const stepUi = extractUiExtensions(stepMergedDirective);
        steps.push({
          id: step.id,
          label: step.label,
          caption: step.caption ?? cueCaption,
          legend: normalizeLegend(step.legend ?? cueLegendRaw),
          fidelityIds: stepFidelityIds,
          selectionTiers: stepUi.selectionTiers,
          cascadeUi: stepUi.cascadeUi,
          visualOverlays: extractVisualOverlays(stepMergedDirective),
          snapshot: stepSnapshot,
        });
      });
    }

    if (!cueSnapshot || secondaryDiagnostics.length > 0 || cueOverlayDiagnostics.length > 0) return null;

    return {
      type: 'cue',
      id: yaml.value.id,
      label: yaml.value.label,
      trigger: yaml.value.trigger ?? 'both',
      group: yaml.value.group ?? null,
      caption: cueCaption,
      legend: normalizeLegend(cueLegendRaw),
      fidelityIds: cueFidelityIds,
      selectionTiers: cueUi.selectionTiers,
      cascadeUi: cueUi.cascadeUi,
      visualOverlays: extractVisualOverlays(mergedDirective),
      snapshot: cueSnapshot,
      steps,
      source: {
        line: node.position.start.line,
        column: node.position.start.column,
      },
    };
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
        : (yaml.value.kind === 'retinotopic-v1-warp' || yaml.value.kind === 'gabor-filter')
          && yaml.value.visual !== undefined
          ? [['visual', yaml.value.visual]]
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

    const normalizeZero = (value) => (value === 0 ? 0 : value);
    let demoVariant;
    if (yaml.value.kind === 'image-flip') {
      demoVariant = {
        visual: yaml.value.visual,
        uprightLabel: yaml.value.uprightLabel ?? 'Upright (holistic face configuration)',
        invertedLabel: yaml.value.invertedLabel ?? '180° Inverted (serial part inspection)',
        cueUpright: yaml.value.cueUpright ?? null,
        cueInverted: yaml.value.cueInverted ?? null,
      };
    } else if (yaml.value.kind === 'composite-face') {
      demoVariant = {
        topVisual: yaml.value.topVisual,
        bottomVisual: yaml.value.bottomVisual,
        alignedLabel: yaml.value.alignedLabel ?? 'Aligned halves — fused chimeric identity',
        offsetLabel: yaml.value.offsetLabel ?? 'Offset halves — holistic fusion broken',
      };
    } else if (yaml.value.kind === 'receptive-field') {
      demoVariant = {
        defaultCellType: yaml.value.defaultCellType ?? 'on-center',
      };
    } else if (yaml.value.kind === 'methods-explorer') {
      demoVariant = {
        defaultMethod: yaml.value.defaultMethod ?? 'fmri',
        highlightUniversalBrain: yaml.value.highlightUniversalBrain ?? false,
      };
    } else if (yaml.value.kind === 'cortical-column') {
      demoVariant = {
        defaultChannel: yaml.value.defaultChannel ?? 'all',
        defaultLayer: yaml.value.defaultLayer ?? 'all',
        cueMagnocellular: yaml.value.cueMagnocellular ?? null,
        cueParvocellular: yaml.value.cueParvocellular ?? null,
        cueKoniocellular: yaml.value.cueKoniocellular ?? null,
      };
    } else if (yaml.value.kind === 'eye-optics-8ch') {
      demoVariant = {
        defaultEye: yaml.value.defaultEye ?? 'both',
        defaultQuadrant: yaml.value.defaultQuadrant ?? 'UL',
        cueLeftHemifield: yaml.value.cueLeftHemifield ?? null,
        cueRightHemifield: yaml.value.cueRightHemifield ?? null,
        cueMeyersLoop: yaml.value.cueMeyersLoop ?? null,
      };
    } else if (yaml.value.kind === 'retinotopic-v1-warp') {
      demoVariant = {
        visual: yaml.value.visual ?? null,
        defaultFixationX: normalizeZero(yaml.value.defaultFixationX ?? 0),
        defaultFixationY: normalizeZero(yaml.value.defaultFixationY ?? 0),
        cueLeftHemifield: yaml.value.cueLeftHemifield ?? null,
        cueRightHemifield: yaml.value.cueRightHemifield ?? null,
      };
    } else if (yaml.value.kind === 'gabor-filter') {
      demoVariant = {
        visual: yaml.value.visual ?? null,
        defaultBand: yaml.value.defaultBand ?? 'lsf',
        defaultOrientationDeg: normalizeZero(yaml.value.defaultOrientationDeg ?? 90),
        cueLsf: yaml.value.cueLsf ?? null,
        cueHsf: yaml.value.cueHsf ?? null,
      };
    } else {
      demoVariant = {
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
    }

    return {
      demo: {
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
      },
      fragments: yaml.value.prompt !== undefined
        ? [{ markdown: yaml.value.prompt, line: (yaml.locate('/prompt') ?? yaml.origin).line, path: '/prompt' }]
        : [],
    };
  }

  const MAX_DEMOS_PER_SCENE = 8;
  const MAX_DEMOS_PER_LESSON = 32;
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
        const parsedCallout = parseCalloutNode(special);
        if (parsedCallout) {
          blocks.push(parsedCallout.callout);
          fragments.push(...parsedCallout.fragments);
        }
      } else if (special.lang === 'atlas-cue' && parentDirective) {
        const cue = parseCueNode(special, parentDirective, seenCueIds);
        if (cue) blocks.push(cue);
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
          const parsedDemo = parseDemoNode(special, parentDirective);
          if (parsedDemo) {
            blocks.push(parsedDemo.demo);
            fragments.push(...parsedDemo.fragments);
          }
        }
      }
      cursor = special.position.end.offset;
    }
    const DEMO_CUE_FIELDS_BY_KIND = {
      'image-flip': ['cueUpright', 'cueInverted'],
      'cortical-column': ['cueMagnocellular', 'cueParvocellular', 'cueKoniocellular'],
      'eye-optics-8ch': ['cueLeftHemifield', 'cueRightHemifield', 'cueMeyersLoop'],
      'retinotopic-v1-warp': ['cueLeftHemifield', 'cueRightHemifield'],
      'gabor-filter': ['cueLsf', 'cueHsf'],
    };
    for (const block of blocks) {
      if (block.type !== 'demo') continue;
      const cueFields = ownGet(DEMO_CUE_FIELDS_BY_KIND, block.kind);
      if (cueFields) {
        for (const field of cueFields) {
          const cueRef = block[field];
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
    const yaml = parseYamlNode(node, 'scene');
    diagnostics.push(...yaml.diagnostics);
    const nextOffset = sceneNodes[index + 1]?.position.start.offset ?? source.length;
    if (yaml.value === undefined) {
      parseRegion(node.position.end.offset, nextOffset, null);
      continue;
    }

    const schemaDiagnostics = validateSceneDirective(yaml.value, yaml);
    diagnostics.push(...schemaDiagnostics);
    if (schemaDiagnostics.length > 0) {
      parseRegion(node.position.end.offset, nextOffset, null);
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
