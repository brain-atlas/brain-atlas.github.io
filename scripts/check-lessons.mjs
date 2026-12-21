import { lstatSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createLessonCatalog } from '../src/lesson/index.js';
import { createLessonLibrary } from '../src/ui/lesson-library.js';
import {
  MAX_LESSON_RASTER_BYTES,
  MAX_LESSON_SVG_BYTES,
  decodeUtf8Strict,
  validateMediaFile,
} from '../src/ui/lesson-media-safety.js';
import { isPrivateSource } from './check-publish.mjs';

function isMainModule(metaUrl) {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(fileURLToPath(metaUrl)) === realpathSync(process.argv[1]);
  } catch {
    return metaUrl === pathToFileURL(path.resolve(process.argv[1])).href;
  }
}

function assertNoSymlinkPath(rootReal, relPosix) {
  const parts = relPosix.split('/').filter(Boolean);
  let current = rootReal;
  let prefix = '';
  for (const segment of parts) {
    current = path.join(current, segment);
    prefix = prefix ? `${prefix}/${segment}` : segment;
    const lst = lstatSync(current);
    if (lst.isSymbolicLink()) {
      throw new Error(`${relPosix}: symlink segment ${prefix} is not allowed`);
    }
  }
  const resolved = realpathSync(current);
  if (resolved !== rootReal && !resolved.startsWith(rootReal + path.sep)) {
    throw new Error(`${relPosix}: path resolves outside repository root`);
  }
  return resolved;
}

export function checkLessons(root = new URL('../', import.meta.url)) {
  const rootPath = root instanceof URL ? fileURLToPath(root) : path.resolve(root);
  const rootReal = realpathSync(rootPath);
  const files = ['src/lessons/library.json', 'LICENSE', ...[
    'entities', 'fidelity', 'fibre_filter_presets', 'julich_regions',
  ].map((name) => `public/data/${name}.json`)];
  const readUtf8 = (relPath) => {
    const absPath = assertNoSymlinkPath(rootReal, relPath);
    const raw = readFileSync(absPath);
    const text = decodeUtf8Strict(raw);
    if (text === null) {
      throw new Error(`${relPath}: file must be valid UTF-8 without NUL bytes or UTF-16/UTF-32 BOM`);
    }
    return text;
  };
  const read = (relPath) => {
    const absPath = assertNoSymlinkPath(rootReal, relPath);
    return readFileSync(absPath, 'utf8');
  };
  const records = JSON.parse(read(files[0]));
  const catalog = createLessonCatalog(...files.slice(2).map((relPath) => JSON.parse(read(relPath))));
  const lessonsDir = assertNoSymlinkPath(rootReal, 'src/lessons');
  const sources = Object.fromEntries(readdirSync(lessonsDir)
    .filter((name) => name.endsWith('.md'))
    .map((name) => {
      const relPath = `src/lessons/${name}`;
      files.push(relPath);
      return [name, readUtf8(relPath)];
    }));
  const library = createLessonLibrary(records, sources, catalog);
  for (const entry of library) {
    for (const visual of entry.candidate.lesson.visuals) {
      if (!visual.asset) continue;
      const assetPath = `public/media/${visual.asset}`;
      const absPath = assertNoSymlinkPath(rootReal, assetPath);
      const relAssetPath = path.relative(rootReal, absPath).split(path.sep).join('/');
      if (isPrivateSource(relAssetPath, { checkRealpath: false })) throw new Error(`${assetPath}: private source asset not allowed`);
      const st = statSync(absPath);
      if (!st.isFile() || st.size <= 0) throw new Error(`${assetPath}: packaged visual asset must be a non-empty file`);
      if (/\.svg$/i.test(assetPath)) {
        if (st.size > MAX_LESSON_SVG_BYTES) {
          throw new Error(`${assetPath}: exceeds packaged asset limit (${st.size} > ${MAX_LESSON_SVG_BYTES} bytes)`);
        }
        const rawBytes = readFileSync(absPath);
        const svgText = decodeUtf8Strict(rawBytes);
        if (svgText === null) {
          throw new Error(`${assetPath}: SVG asset must be valid UTF-8 without NUL bytes or UTF-16/UTF-32 BOM`);
        }
        const check = validateMediaFile({ name: visual.asset, size: rawBytes.byteLength, svgText });
        if (!check.ok) throw new Error(`${assetPath}: ${check.message}`);
      } else {
        if (st.size > MAX_LESSON_RASTER_BYTES) {
          throw new Error(`${assetPath}: exceeds packaged asset limit (${st.size} > ${MAX_LESSON_RASTER_BYTES} bytes)`);
        }
        const check = validateMediaFile({ name: visual.asset, size: st.size });
        if (!check.ok) throw new Error(`${assetPath}: ${check.message}`);
      }
      files.push(assetPath);
    }
  }
  for (const relPath of new Set(['LICENSE', ...library.map(({ review }) => review)])) {
    if (!read(relPath).trim()) throw new Error(`${relPath}: empty license or review record`);
    files.push(relPath);
  }
  return { library, files: [...new Set(files)].map((relPath) => path.join(rootPath, relPath)) };
}

if (isMainModule(import.meta.url)) {
  try {
    const { library } = checkLessons();
    console.log(`Lesson check passed: ${library.length} registered lesson(s); schema, presentation, licensing metadata and review files checked. Scientific approval is not inferred.`);
  } catch (error) {
    console.error(`Lesson check failed: ${error.message}`);
    process.exitCode = 1;
  }
}
