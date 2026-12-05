import { deepFreeze } from '../lesson/scene-state.js';

export const MAX_LESSON_SOURCE_BYTES = 512 * 1024;

export function createLessonRuntimeCatalog(catalog, lesson) {
  if (!catalog || typeof catalog !== 'object') throw new TypeError('catalog must be an object');
  if (!lesson || !Array.isArray(lesson.visuals)) throw new TypeError('lesson visuals must be an array');
  return deepFreeze({
    ...structuredClone(catalog),
    visualIds: [...new Set([
      ...(catalog.visualIds ?? []),
      ...lesson.visuals.map(({ id }) => id),
    ])].sort((a, b) => a.localeCompare(b)),
  });
}
