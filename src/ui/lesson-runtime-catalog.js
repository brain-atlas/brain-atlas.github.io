import { deepFreeze } from '../lesson/scene-state.js';

export const MAX_LESSON_SOURCE_BYTES = 512 * 1024;

const RUNTIME_CATALOG_CACHE = new WeakMap();

export function createLessonRuntimeCatalog(catalog, lesson) {
  if (!catalog || typeof catalog !== 'object') throw new TypeError('catalog must be an object');
  if (!lesson || !Array.isArray(lesson.visuals)) throw new TypeError('lesson visuals must be an array');
  const cacheable = Object.isFrozen(catalog)
    && (!catalog.visualIds || Object.isFrozen(catalog.visualIds))
    && Object.isFrozen(lesson)
    && Object.isFrozen(lesson.visuals);
  if (cacheable) {
    const cached = RUNTIME_CATALOG_CACHE.get(catalog)?.get(lesson);
    if (cached) return cached;
  }
  const visualIds = Object.freeze([...new Set([
    ...(catalog.visualIds ?? []),
    ...lesson.visuals.map(({ id }) => id),
  ])].sort((a, b) => a.localeCompare(b)));
  const runtimeCatalog = Object.isFrozen(catalog)
    ? Object.freeze({
      ...catalog,
      visualIds,
    })
    : deepFreeze({
      ...structuredClone(catalog),
      visualIds,
    });
  if (cacheable) {
    let byLesson = RUNTIME_CATALOG_CACHE.get(catalog);
    if (!byLesson) {
      byLesson = new WeakMap();
      RUNTIME_CATALOG_CACHE.set(catalog, byLesson);
    }
    byLesson.set(lesson, runtimeCatalog);
  }
  return runtimeCatalog;
}
