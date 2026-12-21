import { LineCounter, parseDocument } from 'yaml';

import { parseLesson } from '../lesson/index.js';
import { deepFreeze } from '../lesson/scene-state.js';
import { createLessonPresentation } from './lesson-presentation.js';
import {
  createLessonRuntimeCatalog,
  MAX_LESSON_SOURCE_BYTES,
} from './lesson-runtime-catalog.js';

export { createLessonRuntimeCatalog, MAX_LESSON_SOURCE_BYTES };

const LEADING_FRONTMATTER_RE = /^(?:\uFEFF)?---[ \t]*\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/;

export function createFrontmatterLocator(source) {
  const match = LEADING_FRONTMATTER_RE.exec(source);
  if (!match) return () => null;
  const lineCounter = new LineCounter();
  const doc = parseDocument(match[1], {
    lineCounter,
    prettyErrors: false,
    strict: true,
    uniqueKeys: true,
  });
  if (doc.errors.length > 0) return () => null;
  const originLine = 2;
  return (segments) => {
    const node = doc.getIn(segments, true);
    if (!node?.range) return null;
    const local = lineCounter.linePos(node.range[0]);
    return { line: originLine + local.line - 1, column: local.col };
  };
}

function failure(code, message, location = {}) {
  return deepFreeze({
    ok: false,
    diagnostics: [{
      code,
      message,
      line: location.line ?? 1,
      column: location.column ?? 1,
      path: location.path ?? '',
    }],
  });
}

function freezeFailure(diagnostics) {
  return deepFreeze({ ok: false, diagnostics: structuredClone(diagnostics) });
}

export function validateLessonImport(source, catalog, options = {}) {
  if (typeof source !== 'string') throw new TypeError('lesson source must be a string');
  if (source.trim() === '') {
    return failure(
      'import.source.empty',
      'Paste lesson Markdown or choose a local Markdown file.',
    );
  }
  if (
    source.length > MAX_LESSON_SOURCE_BYTES
    || new TextEncoder().encode(source).byteLength > MAX_LESSON_SOURCE_BYTES
  ) {
    return failure(
      'import.source.too-large',
      'Lesson source exceeds the 512 KiB local import limit.',
    );
  }

  const parsed = parseLesson(source, catalog);
  if (!parsed.ok) return freezeFailure(parsed.diagnostics);

  let presentation;
  try {
    presentation = createLessonPresentation(parsed.value);
  } catch (error) {
    return failure(
      'import.presentation.invalid',
      `Lesson cannot be presented: ${error.message}`,
      { path: '/entryScene' },
    );
  }

  const presentedScenes = [presentation.entryScene, ...presentation.scenes].filter(Boolean);
  const missingFidelity = presentedScenes.find(({ fidelityIds }) => fidelityIds.length === 0);
  if (missingFidelity) {
    return failure(
      'import.presentation.invalid',
      `Scene "${missingFidelity.id}" must reference at least one curated fidelity record.`,
      { ...missingFidelity.source, path: '/fidelity' },
    );
  }

  for (const scene of presentedScenes) {
    const cueTargets = [
      { declared: new Set(scene.fidelityIds), snapshot: scene.snapshot, visualOverlays: scene.visualOverlays },
      ...(scene.cues ?? []).flatMap((cue) => {
        const cueFidelityIds = cue.fidelityIds?.length ? cue.fidelityIds : scene.fidelityIds;
        return [
          { declared: new Set(cueFidelityIds), snapshot: cue.snapshot, visualOverlays: cue.visualOverlays },
          ...(cue.steps ?? []).map((step) => ({
            declared: new Set(step.fidelityIds?.length ? step.fidelityIds : cueFidelityIds),
            snapshot: step.snapshot,
            visualOverlays: step.visualOverlays,
          })),
        ];
      }),
    ];
    const missing = [...new Set(
      cueTargets.flatMap(({ declared, snapshot, visualOverlays }) => [
        ...snapshot.visibility.entities.map((entityId) => catalog.entitiesById[entityId]?.fidelity),
        ...(snapshot.annotations?.markers?.length
          || visualOverlays?.surfacePatches?.length
          || visualOverlays?.streamlineHighlights?.length
          || (visualOverlays?.labelAnchors && Object.keys(visualOverlays.labelAnchors).length > 0)
          ? ['fidelity.lesson-annotations']
          : []),
        ...(snapshot.annotations?.cascade ? ['fidelity.chronometric-cascade'] : []),
        ...(scene.blocks?.some(({ type }) => type === 'demo') ? ['fidelity.lesson-demos'] : []),
      ].filter((fidelityId) => fidelityId && !declared.has(fidelityId))),
    )].sort((a, b) => a.localeCompare(b));
    if (missing.length > 0) {
      return failure(
        'import.presentation.invalid',
        `Scene "${scene.id}" is missing required fidelity record(s) for its displayed content: ${missing.join(', ')}.`,
        { ...scene.source, path: '/fidelity' },
      );
    }
  }

  const hasAssetDiagnostics = Array.isArray(options?.assetDiagnostics) && options.assetDiagnostics.length > 0;
  const hasAvailableAssets = options?.availableAssets !== undefined;
  if (hasAssetDiagnostics || hasAvailableAssets) {
    const extraDiagnostics = hasAssetDiagnostics
      ? options.assetDiagnostics.map((diagnostic) => ({
        code: diagnostic.code,
        message: diagnostic.message,
        line: diagnostic.line ?? 1,
        column: diagnostic.column ?? 1,
        path: diagnostic.path ?? '',
      }))
      : [];
    if (hasAvailableAssets) {
      const availableSet = new Set(options.availableAssets);
      let locateFrontmatter = null;
      parsed.value.visuals.forEach((visual, idx) => {
        if (typeof visual.asset === 'string' && !availableSet.has(visual.asset)) {
          if (!locateFrontmatter) locateFrontmatter = createFrontmatterLocator(source);
          const loc = locateFrontmatter(['visuals', idx, 'asset']);
          extraDiagnostics.push({
            code: 'import.visual.unbundled-asset',
            message: `Packaged image "${visual.asset}" is not bundled in this viewer. Attach the matching local image file in Companion images, replace it with a credential-free https:// image (with source attribution), or add it under public/media/${visual.asset} in a repository contribution.`,
            line: loc?.line ?? 1,
            column: loc?.column ?? 1,
            path: `/visuals/${idx}/asset`,
          });
        }
      });
    }
    if (extraDiagnostics.length > 0) {
      return freezeFailure(extraDiagnostics);
    }
  }

  const externalHosts = [...new Set(
    parsed.value.visuals
      .filter(({ src }) => typeof src === 'string')
      .map(({ src }) => new URL(src).hostname),
  )]
    .sort((a, b) => a.localeCompare(b));
  return deepFreeze({
    ok: true,
    value: {
      source,
      lesson: parsed.value,
      presentation,
      summary: {
        title: parsed.value.title,
        status: parsed.value.status,
        statusLabel: presentation.statusLabel,
        sceneCount: presentation.scenes.length,
        imageCount: parsed.value.visuals.length,
        externalHosts,
      },
    },
  });
}
