import { parseLesson } from '../lesson/index.js';
import { deepFreeze } from '../lesson/scene-state.js';
import { createLessonPresentation } from './lesson-presentation.js';
import {
  createLessonRuntimeCatalog,
  MAX_LESSON_SOURCE_BYTES,
} from './lesson-runtime-catalog.js';

export { createLessonRuntimeCatalog, MAX_LESSON_SOURCE_BYTES };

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

export function validateLessonImport(source, catalog) {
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
      { declared: new Set(scene.fidelityIds), snapshot: scene.snapshot },
      ...(scene.cues ?? []).map((cue) => ({
        declared: new Set(cue.fidelityIds?.length ? cue.fidelityIds : scene.fidelityIds),
        snapshot: cue.snapshot,
      })),
    ];
    const missing = [...new Set(
      cueTargets.flatMap(({ declared, snapshot }) => [
        ...snapshot.visibility.entities.map((entityId) => catalog.entitiesById[entityId]?.fidelity),
        ...(snapshot.annotations?.markers?.length ? ['fidelity.lesson-annotations'] : []),
        ...(snapshot.annotations?.cascade ? ['fidelity.chronometric-cascade'] : []),
        ...(scene.blocks?.some(({ type }) => type === 'demo') ? ['fidelity.lesson-demos'] : []),
      ].filter((fidelityId) => fidelityId && !declared.has(fidelityId))),
    )].sort((a, b) => a.localeCompare(b));
    if (missing.length > 0) {
      return failure(
        'import.presentation.invalid',
        `Scene "${scene.id}" is missing required fidelity record(s) for visible entities: ${missing.join(', ')}.`,
        { ...scene.source, path: '/fidelity' },
      );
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
