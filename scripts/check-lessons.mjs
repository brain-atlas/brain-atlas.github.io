import { lstatSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createLessonCatalog } from '../src/lesson/index.js';
import { createLessonLibrary } from '../src/ui/lesson-library.js';
import { isPrivateSource } from './check-publish.mjs';

export function checkLessons(root = new URL('../', import.meta.url)) {
  const files = ['src/lessons/library.json', 'LICENSE', ...[
    'entities', 'fidelity', 'fibre_filter_presets', 'julich_regions',
  ].map((name) => `public/data/${name}.json`)];
  const read = (path) => readFileSync(new URL(path, root), 'utf8');
  const records = JSON.parse(read(files[0]));
  const catalog = createLessonCatalog(...files.slice(2).map((path) => JSON.parse(read(path))));
  const sources = Object.fromEntries(readdirSync(new URL('src/lessons/', root))
    .filter((name) => name.endsWith('.md'))
    .map((name) => {
      const path = `src/lessons/${name}`;
      files.push(path);
      return [name, read(path)];
    }));
  const library = createLessonLibrary(records, sources, catalog);
  for (const entry of library) {
    for (const visual of entry.candidate.lesson.visuals) {
      if (!visual.asset) continue;
      const assetPath = `public/media/${visual.asset}`;
      const absPath = fileURLToPath(new URL(assetPath, root));
      if (isPrivateSource(absPath)) throw new Error(`${assetPath}: private source asset not allowed`);
      const parts = visual.asset.split('/');
      let probe = 'public/media';
      for (const segment of parts) {
        probe = `${probe}/${segment}`;
        const lst = lstatSync(fileURLToPath(new URL(probe, root)));
        if (lst.isSymbolicLink()) throw new Error(`${assetPath}: symlink segment ${probe} is not allowed`);
      }
      const st = statSync(absPath);
      if (!st.isFile() || st.size <= 0) throw new Error(`${assetPath}: packaged visual asset must be a non-empty file`);
      const maxBytes = assetPath.endsWith('.svg') ? 200 * 1024 : 750 * 1024;
      if (st.size > maxBytes) {
        throw new Error(`${assetPath}: exceeds packaged asset limit (${st.size} > ${maxBytes} bytes)`);
      }
      if (assetPath.endsWith('.svg')) {
        const svgText = read(assetPath).replace(/xmlns="http:\/\/www\.w3\.org\/2000\/svg"/g, '');
        if (/(?:<script\b|\bon[a-z]+\s*=|https?:|javascript:|data:)/i.test(svgText)) {
          throw new Error(`${assetPath}: SVG asset contains forbidden script, event handler, or external/data URI`);
        }
      }
      files.push(assetPath);
    }
  }
  for (const path of new Set(['LICENSE', ...library.map(({ review }) => review)])) {
    if (!read(path).trim()) throw new Error(`${path}: empty license or review record`);
    files.push(path);
  }
  return { library, files: [...new Set(files)].map((path) => fileURLToPath(new URL(path, root))) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { library } = checkLessons();
    console.log(`Lesson check passed: ${library.length} registered lesson(s); schema, presentation, licensing metadata and review files checked. Scientific approval is not inferred.`);
  } catch (error) {
    console.error(`Lesson check failed: ${error.message}`);
    process.exitCode = 1;
  }
}
