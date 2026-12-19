import {
  lstatSync,
  readFileSync,
  readdirSync,
  realpathSync,
  statSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { LineCounter, parseDocument } from 'yaml';

import { createLessonCatalog } from '../src/lesson/index.js';
import {
  MAX_LESSON_SOURCE_BYTES,
  validateLessonImport,
} from '../src/ui/lesson-import.js';
import {
  MAX_LESSON_SVG_BYTES,
  decodeUtf8Strict,
  matchAttachedAssets,
  validateMediaFile,
} from '../src/ui/lesson-media-safety.js';
import { isPrivateSource } from './check-publish.mjs';

const CATALOG_FILES = Object.freeze([
  'entities',
  'fidelity',
  'fibre_filter_presets',
  'julich_regions',
]);

const LEADING_FRONTMATTER_RE = /^(?:\uFEFF)?---[ \t]*\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/;

const USAGE_TEXT = [
  'Usage: node scripts/validate-lesson.mjs <lesson.md> [--assets-dir <dir>] [--json] [--help|-h]',
  '',
  'Options:',
  '  --assets-dir <dir>  Directory of local companion image files for unbundled asset: visuals',
  '                      (rejects symlinks and private repo source paths such as data-local, .pi, .workbench)',
  '  --json              Emit a single JSON result object on stdout',
  '  --help, -h          Show this help message and exit',
].join('\n');

function isMainModule(metaUrl) {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(fileURLToPath(metaUrl)) === realpathSync(process.argv[1]);
  } catch {
    return metaUrl === pathToFileURL(path.resolve(process.argv[1])).href;
  }
}

function createFrontmatterLocator(source) {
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

function splitSafeSegments(relPath) {
  if (typeof relPath !== 'string' || relPath.trim() === '') return null;
  const parts = relPath.replaceAll('\\', '/').split('/').filter(Boolean);
  if (parts.length === 0) return null;
  if (parts.some((seg) => seg === '.' || seg === '..')) return null;
  return parts;
}

function failureResult(file, diagnostics) {
  return {
    ok: false,
    file,
    diagnostics,
  };
}

function makeDiagnostic(code, message, loc = {}, diagPath = '') {
  return {
    code,
    message,
    line: loc.line ?? 1,
    column: loc.column ?? 1,
    path: diagPath,
  };
}

function loadCatalog(rootReal) {
  const datasets = [];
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
  }
  return { ok: true, catalog: createLessonCatalog(...datasets) };
}

function validateDiskAsset(absPath, assetLabel, size) {
  const isSvg = /\.svg$/i.test(assetLabel);
  if (!isSvg || size <= 0 || size > MAX_LESSON_SVG_BYTES) {
    return validateMediaFile({ name: assetLabel, size });
  }
  let rawBytes;
  try {
    rawBytes = readFileSync(absPath);
  } catch (error) {
    return {
      ok: false,
      code: 'import.asset.read',
      message: `SVG image "${assetLabel}" could not be read: ${error.message}`,
    };
  }
  if (rawBytes.byteLength > MAX_LESSON_SVG_BYTES) {
    return validateMediaFile({ name: assetLabel, size: rawBytes.byteLength });
  }
  const svgText = decodeUtf8Strict(rawBytes);
  if (svgText === null) {
    return {
      ok: false,
      code: 'import.asset.unsafe-svg',
      message: `SVG image "${assetLabel}" must be valid UTF-8 without NUL bytes or UTF-16/UTF-32 encodings.`,
    };
  }
  return validateMediaFile({ name: assetLabel, size: rawBytes.byteLength, svgText });
}

function inspectSegmentChain(baseReal, segments) {
  let current = baseReal;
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

export function parseCliArgs(argv) {
  const args = Array.isArray(argv) ? argv : [];
  let json = false;
  let help = false;
  let lessonPath = null;
  let assetsDir = null;
  const wantJson = args.includes('--json');

  const fail = (message) => ({
    ok: false,
    help: false,
    json: wantJson,
    lessonPath,
    assetsDir,
    message,
  });

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--help' || arg === '-h') {
      help = true;
    } else if (arg === '--json') {
      json = true;
    } else if (arg === '--assets-dir') {
      const next = args[i + 1];
      if (next === undefined || next === '' || next.startsWith('-')) {
        return fail('Missing value for --assets-dir.');
      }
      if (assetsDir !== null) {
        return fail('Option --assets-dir may only be specified once.');
      }
      assetsDir = next;
      i += 1;
    } else if (arg.startsWith('--assets-dir=')) {
      const value = arg.slice('--assets-dir='.length);
      if (value === '') {
        return fail('Missing value for --assets-dir.');
      }
      if (assetsDir !== null) {
        return fail('Option --assets-dir may only be specified once.');
      }
      assetsDir = value;
    } else if (arg.startsWith('-')) {
      return fail(`Unknown option: ${arg}`);
    } else if (lessonPath === null) {
      lessonPath = arg;
    } else {
      return fail(`Unexpected extra positional argument: ${arg}`);
    }
  }

  if (help) {
    return {
      ok: true,
      help: true,
      json,
      lessonPath,
      assetsDir,
    };
  }

  if (lessonPath === null) {
    return fail('Missing required <lesson.md> argument.');
  }

  return {
    ok: true,
    help: false,
    json,
    lessonPath,
    assetsDir,
  };
}

export function validateLessonFile(lessonPath, options = {}) {
  const lessonFsPath = lessonPath instanceof URL ? fileURLToPath(lessonPath) : String(lessonPath);
  const fileLabel = lessonFsPath;
  const rootOpt = options.root ?? new URL('../', import.meta.url);
  const rootPath = rootOpt instanceof URL ? fileURLToPath(rootOpt) : path.resolve(rootOpt);
  const assetsDir = options.assetsDir instanceof URL
    ? fileURLToPath(options.assetsDir)
    : (options.assetsDir ?? null);

  let rootReal;
  try {
    rootReal = realpathSync(rootPath);
  } catch (error) {
    return failureResult(fileLabel, [
      makeDiagnostic('import.file.read', `Repository root "${rootPath}" could not be resolved: ${error.message}`),
    ]);
  }

  const isParentEscape = (rel) => rel === '..' || rel.startsWith(`..${path.sep}`);
  const lessonAbs = path.resolve(lessonFsPath);
  const packagedLessonSegments = (baseDir) => {
    const rel = path.relative(path.join(baseDir, 'src', 'lessons'), lessonAbs);
    if (rel === '' || isParentEscape(rel) || path.isAbsolute(rel)) return null;
    return rel.split(path.sep).filter(Boolean);
  };
  const packagedSegments = packagedLessonSegments(rootPath) ?? packagedLessonSegments(rootReal);
  if (packagedSegments) {
    const probe = inspectSegmentChain(rootReal, ['src', 'lessons', ...packagedSegments]);
    if (probe.status === 'symlink') {
      return failureResult(fileLabel, [
        makeDiagnostic(
          'import.asset.symlink',
          `Packaged lesson path "${fileLabel}" contains symbolic link segment "${probe.segment}" and is not allowed.`,
        ),
      ]);
    }
    if (probe.status === 'error') {
      return failureResult(fileLabel, [
        makeDiagnostic(
          'import.file.read',
          `Packaged lesson path "${fileLabel}" could not be inspected: ${probe.error.message}`,
        ),
      ]);
    }
    if (probe.status === 'found') {
      let realLesson;
      try {
        realLesson = realpathSync(probe.path);
      } catch (error) {
        return failureResult(fileLabel, [
          makeDiagnostic('import.file.read', `Packaged lesson path "${fileLabel}" could not be resolved: ${error.message}`),
        ]);
      }
      if (!realLesson.startsWith(rootReal + path.sep)) {
        return failureResult(fileLabel, [
          makeDiagnostic('import.asset.symlink', `Packaged lesson path "${fileLabel}" resolves outside repository root.`),
        ]);
      }
    }
  }

  let lessonStat;
  try {
    lessonStat = statSync(lessonAbs);
  } catch (error) {
    return failureResult(fileLabel, [
      makeDiagnostic('import.file.read', `Lesson file "${fileLabel}" could not be read: ${error.message}`),
    ]);
  }
  if (!lessonStat.isFile()) {
    return failureResult(fileLabel, [
      makeDiagnostic('import.file.read', `Lesson path "${fileLabel}" is not a regular file.`),
    ]);
  }
  if (lessonStat.size > MAX_LESSON_SOURCE_BYTES) {
    return failureResult(fileLabel, [
      makeDiagnostic(
        'import.source.too-large',
        `Lesson source exceeds the ${MAX_LESSON_SOURCE_BYTES / 1024} KiB local import limit (${lessonStat.size} > ${MAX_LESSON_SOURCE_BYTES} bytes).`,
      ),
    ]);
  }

  let rawBytes;
  try {
    rawBytes = readFileSync(lessonAbs);
  } catch (error) {
    return failureResult(fileLabel, [
      makeDiagnostic('import.file.read', `Lesson file "${fileLabel}" could not be read: ${error.message}`),
    ]);
  }
  if (rawBytes.byteLength > MAX_LESSON_SOURCE_BYTES) {
    return failureResult(fileLabel, [
      makeDiagnostic(
        'import.source.too-large',
        `Lesson source exceeds the ${MAX_LESSON_SOURCE_BYTES / 1024} KiB local import limit (${rawBytes.byteLength} > ${MAX_LESSON_SOURCE_BYTES} bytes).`,
      ),
    ]);
  }

  const source = decodeUtf8Strict(rawBytes);
  if (source === null) {
    return failureResult(fileLabel, [
      makeDiagnostic(
        'import.file.encoding',
        `Lesson file "${fileLabel}" must be valid UTF-8 without NUL bytes or UTF-16/UTF-32 BOMs.`,
      ),
    ]);
  }

  const catalogResult = loadCatalog(rootReal);
  if (!catalogResult.ok) {
    return failureResult(fileLabel, catalogResult.diagnostics);
  }
  const { catalog } = catalogResult;
  const pre = validateLessonImport(source, catalog);
  if (!pre.ok) {
    return failureResult(fileLabel, [...pre.diagnostics]);
  }

  const locateFrontmatter = createFrontmatterLocator(source);
  const indicesByAsset = new Map();
  pre.value.lesson.visuals.forEach((visual, idx) => {
    if (typeof visual.asset !== 'string') return;
    const loc = locateFrontmatter(['visuals', idx, 'asset']) ?? { line: 1, column: 1 };
    let list = indicesByAsset.get(visual.asset);
    if (!list) {
      list = [];
      indicesByAsset.set(visual.asset, list);
    }
    list.push({ idx, loc });
  });

  const declaredAssets = [...indicesByAsset.keys()];
  const bundledAssets = new Set();
  const attachedAssets = new Set();
  const handledPaths = new Set();
  const assetDiagnostics = [];

  const pushAssetDiagnostic = (assetPath, code, message) => {
    const targets = indicesByAsset.get(assetPath) ?? [{ idx: 0, loc: { line: 1, column: 1 } }];
    for (const { idx, loc } of targets) {
      assetDiagnostics.push(makeDiagnostic(code, message, loc, `/visuals/${idx}/asset`));
    }
  };

  // Validate bundled assets under public/media/ starting from rootReal
  const publicMediaAbs = path.join(rootReal, 'public', 'media');
  const publicRootProbe = inspectSegmentChain(rootReal, ['public', 'media']);
  if (publicRootProbe.status === 'symlink') {
    for (const assetPath of declaredAssets) {
      handledPaths.add(assetPath);
      pushAssetDiagnostic(
        assetPath,
        'import.asset.symlink',
        `Packaged media path "public/media" contains symbolic link segment "${publicRootProbe.segment}" and is not allowed.`,
      );
    }
  } else if (publicRootProbe.status === 'error') {
    return failureResult(fileLabel, [
      makeDiagnostic('import.asset.read', `Packaged media directory could not be inspected: ${publicRootProbe.error.message}`),
    ]);
  } else if (publicRootProbe.status === 'found' && publicRootProbe.stat?.isDirectory()) {
    const publicMediaReal = realpathSync(publicMediaAbs);
    for (const assetPath of declaredAssets) {
      const segments = splitSafeSegments(assetPath);
      if (!segments) continue;
      const probe = inspectSegmentChain(rootReal, ['public', 'media', ...segments]);
      if (probe.status === 'missing') continue;
      if (probe.status === 'error') {
        handledPaths.add(assetPath);
        pushAssetDiagnostic(
          assetPath,
          'import.asset.read',
          `Packaged image "${assetPath}" could not be inspected: ${probe.error.message}`,
        );
        continue;
      }
      if (probe.status === 'symlink') {
        handledPaths.add(assetPath);
        pushAssetDiagnostic(
          assetPath,
          'import.asset.symlink',
          `Packaged image "${assetPath}" contains symbolic link segment "${probe.segment}" and is not allowed.`,
        );
        continue;
      }
      if (!probe.stat.isFile()) {
        handledPaths.add(assetPath);
        pushAssetDiagnostic(
          assetPath,
          'import.asset.read',
          `Packaged image "${assetPath}" is not a regular file.`,
        );
        continue;
      }
      if (isPrivateSource(probe.path)) {
        handledPaths.add(assetPath);
        pushAssetDiagnostic(
          assetPath,
          'import.asset.private',
          `Packaged image "${assetPath}" is inside a private source path and is not allowed.`,
        );
        continue;
      }
      let realFull;
      try {
        realFull = realpathSync(probe.path);
      } catch (error) {
        handledPaths.add(assetPath);
        pushAssetDiagnostic(
          assetPath,
          'import.asset.read',
          `Packaged image "${assetPath}" could not be resolved: ${error.message}`,
        );
        continue;
      }
      if (!realFull.startsWith(publicMediaReal + path.sep)) {
        handledPaths.add(assetPath);
        pushAssetDiagnostic(
          assetPath,
          'import.asset.symlink',
          `Packaged image "${assetPath}" resolves outside public/media/.`,
        );
        continue;
      }
      const check = validateDiskAsset(probe.path, assetPath, probe.stat.size);
      if (!check.ok) {
        handledPaths.add(assetPath);
        pushAssetDiagnostic(assetPath, check.code, check.message);
        continue;
      }
      bundledAssets.add(assetPath);
    }
  }

  // Validate optional --assets-dir for unbundled assets
  if (assetsDir !== null) {
    const assetsDirAbs = path.resolve(assetsDir);
    let assetsDirStat;
    try {
      assetsDirStat = lstatSync(assetsDirAbs);
    } catch (error) {
      return failureResult(fileLabel, [
        makeDiagnostic(
          'import.assets-dir.invalid',
          `Assets directory "${assetsDir}" could not be accessed: ${error.message}`,
        ),
      ]);
    }
    if (assetsDirStat.isSymbolicLink()) {
      return failureResult(fileLabel, [
        makeDiagnostic(
          'import.asset.symlink',
          `Assets directory "${assetsDir}" must not be a symbolic link.`,
        ),
      ]);
    }
    if (!assetsDirStat.isDirectory()) {
      return failureResult(fileLabel, [
        makeDiagnostic(
          'import.assets-dir.invalid',
          `Assets directory "${assetsDir}" is not a directory.`,
        ),
      ]);
    }

    const assetsRootReal = realpathSync(assetsDirAbs);
    const candidateAssets = declaredAssets.filter((assetPath) => !handledPaths.has(assetPath));
    const entryByRealPath = new Map();
    const symlinkEntries = [];
    const walkErrors = [];

    // Direct candidate segment-by-segment checks inside assetsRootReal
    // (catches symlinked ancestor dirs, inspection errors, and direct files in mode-0111 dirs)
    for (const assetPath of candidateAssets) {
      const normalized = assetPath.replaceAll('\\', '/');
      const candidates = [...new Set([
        normalized,
        `media/${normalized}`,
        `public/media/${normalized}`,
        path.posix.basename(normalized),
      ])];
      for (const candidate of candidates) {
        const segments = splitSafeSegments(candidate);
        if (!segments) continue;
        const probe = inspectSegmentChain(assetsRootReal, segments);
        if (probe.status === 'symlink') {
          bundledAssets.delete(assetPath);
          handledPaths.add(assetPath);
          pushAssetDiagnostic(
            assetPath,
            'import.asset.symlink',
            `Assets path "${candidate}" for "${assetPath}" contains symbolic link segment "${probe.segment}" and is not allowed.`,
          );
          break;
        }
        if (probe.status === 'error') {
          bundledAssets.delete(assetPath);
          handledPaths.add(assetPath);
          pushAssetDiagnostic(
            assetPath,
            'import.asset.read',
            `Assets path "${candidate}" for "${assetPath}" could not be inspected: ${probe.error.message}`,
          );
          break;
        }
        if (probe.status === 'found' && probe.stat?.isFile()) {
          let realFull;
          try {
            realFull = realpathSync(probe.path);
          } catch (error) {
            bundledAssets.delete(assetPath);
            handledPaths.add(assetPath);
            pushAssetDiagnostic(
              assetPath,
              'import.asset.read',
              `Assets path "${candidate}" for "${assetPath}" could not be resolved: ${error.message}`,
            );
            break;
          }
          if (!realFull.startsWith(assetsRootReal + path.sep)) {
            bundledAssets.delete(assetPath);
            handledPaths.add(assetPath);
            pushAssetDiagnostic(
              assetPath,
              'import.asset.symlink',
              `Assets path "${candidate}" for "${assetPath}" resolves outside the assets directory.`,
            );
            break;
          }
          if (!entryByRealPath.has(realFull)) {
            entryByRealPath.set(realFull, {
              key: probe.path,
              name: path.posix.basename(candidate),
              relativePath: candidate,
              size: probe.stat.size,
              isSymlink: false,
            });
          }
        }
      }
    }

    // Recursive walk without following symlinks; collect errors and all symlinks for shared matching
    const walkAssetsDir = (dirAbs, relPrefix) => {
      let dirEntries;
      try {
        dirEntries = readdirSync(dirAbs, { withFileTypes: true });
      } catch (error) {
        walkErrors.push({ relPosix: relPrefix || '.', message: error.message });
        return;
      }
      dirEntries.sort((a, b) => a.name.localeCompare(b.name));
      for (const entry of dirEntries) {
        const full = path.join(dirAbs, entry.name);
        const relPosix = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
        let st;
        try {
          st = lstatSync(full);
        } catch (error) {
          walkErrors.push({ relPosix, message: error.message });
          continue;
        }
        if (st.isSymbolicLink()) {
          symlinkEntries.push({
            key: full,
            name: entry.name,
            relativePath: relPosix,
            size: 0,
            isSymlink: true,
          });
          continue;
        }
        if (st.isDirectory()) {
          walkAssetsDir(full, relPosix);
        } else if (st.isFile()) {
          let realFull;
          try {
            realFull = realpathSync(full);
          } catch (error) {
            walkErrors.push({ relPosix, message: error.message });
            continue;
          }
          if (!realFull.startsWith(assetsRootReal + path.sep)) {
            walkErrors.push({ relPosix, message: 'Resolves outside the assets directory.' });
            continue;
          }
          if (!entryByRealPath.has(realFull)) {
            entryByRealPath.set(realFull, {
              key: full,
              name: entry.name,
              relativePath: relPosix,
              size: st.size,
              isSymlink: false,
            });
          }
        }
      }
    };
    walkAssetsDir(assetsRootReal, '');

    const allEntries = [...entryByRealPath.values(), ...symlinkEntries];
    const remainingCandidates = candidateAssets.filter((assetPath) => !handledPaths.has(assetPath));
    const match = matchAttachedAssets(remainingCandidates, allEntries);

    for (const item of match.ambiguous) {
      bundledAssets.delete(item.assetPath);
      handledPaths.add(item.assetPath);
      const candidates = item.candidates.map((c) => c.relativePath || c.name).join(', ');
      if (item.candidates.some((c) => c.isSymlink)) {
        pushAssetDiagnostic(
          item.assetPath,
          'import.asset.symlink',
          `Symbolic link in assets directory matches "${item.assetPath}" (${candidates}) and is not allowed.`,
        );
      } else {
        pushAssetDiagnostic(
          item.assetPath,
          'import.asset.ambiguous',
          `Multiple files in assets directory match "${item.assetPath}": ${candidates}. Keep only the intended file.`,
        );
      }
    }

    for (const [assetPath, entry] of match.matched.entries()) {
      if (entry.isSymlink) {
        bundledAssets.delete(assetPath);
        handledPaths.add(assetPath);
        pushAssetDiagnostic(
          assetPath,
          'import.asset.symlink',
          `Symbolic link "${entry.relativePath}" in assets directory matches "${assetPath}" and is not allowed.`,
        );
        continue;
      }
      if (isPrivateSource(entry.key)) {
        bundledAssets.delete(assetPath);
        handledPaths.add(assetPath);
        pushAssetDiagnostic(
          assetPath,
          'import.asset.private',
          `Asset "${entry.relativePath}" for "${assetPath}" is inside a private source path and is not allowed.`,
        );
        continue;
      }
      let realFull;
      try {
        realFull = realpathSync(entry.key);
      } catch (error) {
        bundledAssets.delete(assetPath);
        handledPaths.add(assetPath);
        pushAssetDiagnostic(
          assetPath,
          'import.asset.read',
          `Asset "${entry.relativePath}" for "${assetPath}" could not be resolved: ${error.message}`,
        );
        continue;
      }
      if (!realFull.startsWith(assetsRootReal + path.sep)) {
        bundledAssets.delete(assetPath);
        handledPaths.add(assetPath);
        pushAssetDiagnostic(
          assetPath,
          'import.asset.symlink',
          `Asset "${entry.relativePath}" for "${assetPath}" resolves outside the assets directory.`,
        );
        continue;
      }
      const check = validateDiskAsset(entry.key, assetPath, entry.size);
      if (!check.ok) {
        bundledAssets.delete(assetPath);
        handledPaths.add(assetPath);
        pushAssetDiagnostic(assetPath, check.code, check.message);
        continue;
      }
      bundledAssets.delete(assetPath);
      attachedAssets.add(assetPath);
    }

    for (const err of walkErrors) {
      assetDiagnostics.push(makeDiagnostic(
        'import.assets-dir.read',
        `Assets directory "${err.relPosix}" could not be inspected: ${err.message}`,
      ));
    }
  }

  const availableAssets = new Set([...bundledAssets, ...attachedAssets, ...handledPaths]);
  const result = validateLessonImport(source, catalog, {
    availableAssets,
    assetDiagnostics,
  });

  if (!result.ok) {
    return failureResult(fileLabel, [...result.diagnostics]);
  }

  return {
    ok: true,
    file: fileLabel,
    summary: result.value.summary,
    assets: {
      bundled: [...bundledAssets].sort((a, b) => a.localeCompare(b)),
      attached: [...attachedAssets].sort((a, b) => a.localeCompare(b)),
      externalHosts: [...result.value.summary.externalHosts],
    },
    diagnostics: [],
  };
}

function formatHumanDiagnostic(file, d) {
  const location = `${file}:${d.line}:${d.column}`;
  const target = d.path ? ` ${d.path}` : '';
  return `${location} ${d.code}${target}: ${d.message}`;
}

function runCli(argv) {
  const parsed = parseCliArgs(argv);
  if (parsed.help) {
    console.log(USAGE_TEXT);
    return 0;
  }
  if (!parsed.ok) {
    if (parsed.json) {
      console.log(JSON.stringify(
        failureResult(parsed.lessonPath, [
          makeDiagnostic('cli.args.invalid', parsed.message, { line: 1, column: 1 }, ''),
        ]),
        null,
        2,
      ));
    } else {
      console.error(`${parsed.message}\n\n${USAGE_TEXT}`);
    }
    return 1;
  }

  const result = validateLessonFile(parsed.lessonPath, {
    assetsDir: parsed.assetsDir,
  });

  if (parsed.json) {
    console.log(JSON.stringify(result, null, 2));
    return result.ok ? 0 : 1;
  }

  if (result.ok) {
    const { summary, assets } = result;
    console.log(
      `Lesson valid: "${summary.title}" (${summary.sceneCount} scene(s), ${assets.bundled.length} bundled / ${assets.attached.length} attached / ${assets.externalHosts.length} external host(s)).`,
    );
    return 0;
  }

  for (const diagnostic of result.diagnostics) {
    console.error(formatHumanDiagnostic(result.file, diagnostic));
  }
  return 1;
}

if (isMainModule(import.meta.url)) {
  process.exitCode = runCli(process.argv.slice(2));
}
