import { updateLessonTitleMarkdown } from '../llm/lesson-composer.js';
import libraryRecords from '../lessons/library.json';
import { createLessonLibrary } from './lesson-library.js';
import { validateLessonImport } from './lesson-import.js';
import { markdownToViewModel } from './markdown-view-model.js';

const lessonSources = Object.fromEntries(Object.entries(
  import.meta.glob('../lessons/*.md', { eager: true, query: '?raw', import: 'default' }),
).map(([path, source]) => [path.split('/').at(-1), source]));

const lessonSourceUrls = Object.fromEntries(Object.entries(
  import.meta.glob('../lessons/*.md', { eager: true, query: '?url', import: 'default' }),
).map(([path, url]) => [path.replace(/^\.\.\//, './'), url]));

export function loadLessonLibrary(catalog) {
  return createLessonLibrary(libraryRecords, lessonSources, catalog);
}

export { lessonSourceUrls, markdownToViewModel, updateLessonTitleMarkdown, validateLessonImport };
