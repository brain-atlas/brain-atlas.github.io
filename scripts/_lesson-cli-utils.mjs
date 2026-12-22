import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { createLessonCatalog } from '../src/lesson/index.js';

export const CATALOG_FILES = Object.freeze([
  'entities',
  'fidelity',
  'fibre_filter_presets',
  'julich_regions',
]);

export function isMainModule(metaUrl) {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(fileURLToPath(metaUrl)) === realpathSync(process.argv[1]);
  } catch {
    return metaUrl === pathToFileURL(path.resolve(process.argv[1])).href;
  }
}

export function splitSafeSegments(relPath) {
  if (typeof relPath !== 'string' || relPath.trim() === '') return null;
  const parts = relPath.replaceAll('\\', '/').split('/').filter(Boolean);
  if (parts.length === 0) return null;
  if (parts.some((seg) => seg === '.' || seg === '..')) return null;
  return parts;
}

export function inspectSegmentChain(rootReal, segments) {
  let current = rootReal;
  let lastStat = null;
  for (let i = 0; i < segments.length; i++) {
    const segment = segments[i];
    current = path.join(current, segment);
    let lst;
    try {
      lst = lstatSync(current);
    } catch (error) {
      if (error.code === 'ENOENT' || error.code === 'ENOTDIR') {
        return { status: 'missing', path: current, segment };
      }
      return { status: 'error', path: current, segment, error };
    }
    if (lst.isSymbolicLink()) {
      return { status: 'symlink', path: current, segment, stat: lst };
    }
    lastStat = lst;
    if (i < segments.length - 1 && !lst.isDirectory()) {
      return { status: 'missing', path: current, segment };
    }
  }
  return { status: 'found', path: current, stat: lastStat };
}

export function assertNoSymlinkPath(rootReal, relPosix) {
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

export function loadCatalogFromDisk(rootReal, { makeDiagnostic } = {}) {
  const datasets = [];
  const files = [];

  if (typeof makeDiagnostic === 'function') {
    for (const name of CATALOG_FILES) {
      const relPath = `public/data/${name}.json`;
      const segments = ['public', 'data', `${name}.json`];
      const probe = inspectSegmentChain(rootReal, segments);
      if (probe.status === 'symlink') {
        return {
          ok: false,
          diagnostics: [
            makeDiagnostic(
              'import.asset.symlink',
              `Catalog path "${relPath}" contains symbolic link segment "${probe.segment}" and is not allowed.`,
            ),
          ],
        };
      }
      if (probe.status === 'error') {
        return {
          ok: false,
          diagnostics: [
            makeDiagnostic(
              'import.file.read',
              `Catalog path "${relPath}" could not be inspected: ${probe.error.message}`,
            ),
          ],
        };
      }
      if (probe.status === 'missing' || !probe.stat?.isFile()) {
        return {
          ok: false,
          diagnostics: [
            makeDiagnostic('import.file.read', `Catalog path "${relPath}" could not be read.`),
          ],
        };
      }
      let realFull;
      try {
        realFull = realpathSync(probe.path);
      } catch (error) {
        return {
          ok: false,
          diagnostics: [
            makeDiagnostic('import.file.read', `Catalog path "${relPath}" could not be resolved: ${error.message}`),
          ],
        };
      }
      if (!realFull.startsWith(rootReal + path.sep)) {
        return {
          ok: false,
          diagnostics: [
            makeDiagnostic('import.asset.symlink', `Catalog path "${relPath}" resolves outside repository root.`),
          ],
        };
      }
      datasets.push(JSON.parse(readFileSync(realFull, 'utf8')));
      files.push(relPath);
    }
  } else {
    for (const name of CATALOG_FILES) {
      const relPath = `public/data/${name}.json`;
      const absPath = assertNoSymlinkPath(rootReal, relPath);
      datasets.push(JSON.parse(readFileSync(absPath, 'utf8')));
      files.push(relPath);
    }
  }

  const [entities, fidelity, fibreFilterPresets, julichRegions] = datasets;
  return {
    ok: true,
    catalog: createLessonCatalog(...datasets),
    manifests: {
      entities,
      fidelity,
      fibreFilterPresets,
      julichRegions,
    },
    files,
  };
}
