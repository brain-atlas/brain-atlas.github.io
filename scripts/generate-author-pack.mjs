import { lstatSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { DIRECTED_TRAVEL_SPEED_MNI_MM_PER_DISPLAY_SECOND } from '../src/activity/physical-contour-travel.js';
import {
  ANTERIOR_SUBPART_IDS,
  createLessonCatalog,
  LESSON_SCHEMA_VERSION,
} from '../src/lesson/index.js';
import { SCENE_SNAPSHOT_VERSION } from '../src/lesson/scene-state.js';
import {
  ALLOWED_MEDIA_EXTENSIONS,
  MAX_LESSON_RASTER_BYTES,
  MAX_LESSON_SVG_BYTES,
} from '../src/ui/lesson-media-safety.js';
import { MAX_LESSON_SOURCE_BYTES } from '../src/ui/lesson-runtime-catalog.js';

export const MAX_AUTHOR_PACK_BYTES = 50 * 1024;
const OUTPUT_REL_PATH = 'docs/LLM_LESSON_AUTHOR_PACK.md';

function cmp(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function mdCell(value) {
  return String(value ?? '')
    .replaceAll('\r\n', ' ')
    .replaceAll('\n', ' ')
    .replaceAll('\r', ' ')
    .replaceAll('|', '\\|')
    .trim();
}

function formatVec3(vec) {
  return `[${vec.join(', ')}]`;
}

function formatKiB(bytes) {
  return `${Math.round(bytes / 1024)} KiB`;
}

function summarizeFidelity(record) {
  const geomStatuses = [...record.geometry.statuses].sort(cmp).join(', ');
  const actStatuses = [...record.activity.statuses].sort(cmp).join(', ');
  const geom = mdCell(record.geometry.summary);
  const act = mdCell(record.activity.summary);
  return {
    id: record.id,
    geomLabel: geomStatuses,
    actLabel: `${actStatuses}; direction: ${record.activity.direction}`,
    summary: `${geom} Activity: ${act}`,
  };
}

function isMainModule(metaUrl) {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(fileURLToPath(metaUrl)) === realpathSync(process.argv[1]);
  } catch {
    return metaUrl === pathToFileURL(path.resolve(process.argv[1])).href;
  }
}

function resolveSafeOutputPath(root, { mustExist = false } = {}) {
  const rootPath = root instanceof URL ? fileURLToPath(root) : path.resolve(root);
  const rootReal = realpathSync(rootPath);
  const docsPath = path.join(rootReal, 'docs');
  const docsStat = lstatSync(docsPath);
  if (docsStat.isSymbolicLink() || !docsStat.isDirectory()) {
    throw new Error('Output directory docs/ must be a real directory, not a symbolic link.');
  }
  const docsReal = realpathSync(docsPath);
  if (!docsReal.startsWith(rootReal + path.sep)) {
    throw new Error('Output directory docs/ resolves outside the repository root.');
  }
  const targetPath = path.join(docsReal, path.basename(OUTPUT_REL_PATH));
  const publicDir = path.join(rootReal, 'public');
  const relFromPublic = path.relative(publicDir, targetPath);
  if (relFromPublic !== '..' && !relFromPublic.startsWith(`..${path.sep}`)) {
    throw new Error(`Output path ${OUTPUT_REL_PATH} must not reside inside public/.`);
  }
  let targetStat = null;
  try {
    targetStat = lstatSync(targetPath);
  } catch (error) {
    if (error.code !== 'ENOENT' || mustExist) {
      throw error;
    }
  }
  if (targetStat) {
    if (targetStat.isSymbolicLink()) {
      throw new Error(`Output path ${OUTPUT_REL_PATH} must not be a symbolic link.`);
    }
    if (!targetStat.isFile()) {
      throw new Error(`Output path ${OUTPUT_REL_PATH} must be a regular file.`);
    }
  }
  return targetPath;
}

function normalizeNewlines(text) {
  return text.replaceAll('\r\n', '\n').replaceAll('\r', '\n');
}

export function renderAuthorPack(root = new URL('../', import.meta.url)) {
  const readJson = (relPath) => JSON.parse(readFileSync(new URL(relPath, root), 'utf8'));

  const entityManifest = readJson('public/data/entities.json');
  const fidelityManifest = readJson('public/data/fidelity.json');
  const fibreFilterManifest = readJson('public/data/fibre_filter_presets.json');
  const julichManifest = readJson('public/data/julich_regions.json');
  const glossaryEntries = readJson('src/lesson/glossary.json');

  const catalog = createLessonCatalog(
    entityManifest,
    fidelityManifest,
    fibreFilterManifest,
    julichManifest,
  );

  const baseEntities = [...entityManifest.entities].sort((a, b) => cmp(a.id, b.id));
  const baseEntityIds = new Set(baseEntities.map((entity) => entity.id));
  const globalEntityIds = baseEntities
    .filter((entity) => entity.hemisphereMode === 'global')
    .map((entity) => `\`${entity.id}\``)
    .join(', ');
  const noneEntityIds = baseEntities
    .filter((entity) => entity.hemisphereMode === 'none')
    .map((entity) => `\`${entity.id}\``)
    .join(', ');
  const optionalRegions = [...julichManifest.regions]
    .filter((region) => region.catalogStatus === 'atlas-available')
    .sort((a, b) => cmp(a.entityId, b.entityId));
  const defaultRegionCount = julichManifest.regions
    .filter((region) => region.catalogStatus === 'lesson-current').length;
  const layerPathwayCount = baseEntities.filter(
    (entity) => entity.type === 'layer' || entity.type === 'pathway',
  ).length;
  const tractCount = baseEntities.filter((entity) => entity.type === 'tract').length;

  const cameraEntries = Object.entries(catalog.cameraPresets).sort(([a], [b]) => cmp(a, b));
  const anteriorSubparts = [...ANTERIOR_SUBPART_IDS].sort(cmp);
  const specialSelectors = [...fibreFilterManifest.specialSelectors].sort((a, b) => cmp(a.id, b.id));
  const presets = [...fibreFilterManifest.presets].sort((a, b) => cmp(a.id, b.id));
  const fidelityRecords = [...fidelityManifest.records].sort((a, b) => cmp(a.id, b.id));
  const glossary = [...glossaryEntries].sort((a, b) => cmp(a.id, b.id));

  // Verify catalog invariants before emitting claims about counts.
  const optionalOverlap = optionalRegions.some((r) => baseEntityIds.has(r.entityId));
  if (optionalOverlap) {
    throw new Error('Optional Jülich region collided with base entity catalog');
  }

  const extList = ALLOWED_MEDIA_EXTENSIONS.map((ext) => ext.slice(1)).join('|');
  const svgKiB = formatKiB(MAX_LESSON_SVG_BYTES);
  const rasterKiB = formatKiB(MAX_LESSON_RASTER_BYTES);
  const sourceKiB = formatKiB(MAX_LESSON_SOURCE_BYTES);

  const lines = [];
  const push = (...items) => {
    for (const item of items) lines.push(item);
  };

  push(
    '# Brain Atlas — LLM Lesson Author Pack',
    '',
    '> **Auto-generated artifact.** Generated from live `public/data/*.json` catalogs and `src/lesson/glossary.json` via `npm run generate:author-pack`. Do not hand-edit; regenerate and verify with `node scripts/generate-author-pack.mjs --check`.',
    `> **Targets:** Lesson Schema **v${LESSON_SCHEMA_VERSION}** · Scene Snapshot **v${SCENE_SNAPSHOT_VERSION}** · Zero repository code edits required (Workflow 1).`,
    '',
    'Attach this single file to any LLM session—no repository checkout needed—to author a complete, validator-ready Brain Atlas lesson in Markdown.',
    '',
    '---',
    '',
    '## 1. Copy-Paste LLM Prompt Starter & Workflow 1 Loop',
    '',
    '### Prompt starter',
    '',
    '```text',
    'You are authoring a Brain Atlas interactive 3D lesson using the attached LLM Lesson Author Pack.',
    `Write ONE self-contained Markdown file targeting Schema v${LESSON_SCHEMA_VERSION} (Snapshot v${SCENE_SNAPSHOT_VERSION}) with status: draft.`,
    'Topic & audience: [INSERT TOPIC, LEVEL, AND LEARNING GOALS]',
    'Strict rules:',
    '- Use ONLY entity IDs, camera preset IDs, anterior subparts, fibreFilter presets/selectors, fidelity IDs, and glossary IDs listed in this pack.',
    '- Set status: draft (curriculum lifecycle only, never scientific fidelity).',
    '- Declare every scene\'s complete show list and complete fidelity list (every visible entity\'s fidelity ID + fidelity.lesson-annotations if markers are used + fidelity.chronometric-cascade if cascade is non-null + fidelity.lesson-demos if any atlas-demo appears in the scene).',
    '- Use :L/:R qualifiers and hemispheres.entities ONLY on bilateral entities.',
    `- For custom fibreFilter, use ONLY the ${defaultRegionCount} default endpoint-filterable regions plus endpoint.unknown and endpoint.ambiguous (never the ${optionalRegions.length} optional visualization-only Jülich regions).`,
    '- Visuals must be credential-free https:// URLs with src + source, OR local companion asset: lessons/<slug>/<file>.(' + extList + ') matching inline ![alt](url) byte-for-byte.',
    '- No raw HTML, no YAML anchors/aliases, and quote any YAML string containing ": ".',
    '- Keep science honest: distinguish atlas-derived geometry, mirrored optic radiation (R mirrored from L), modeled 50/50 association-tract polarity, undirected zero-mean short-range contours, and schematic anterior optics/eye/chiasm markers.',
    '- Output the complete lesson.md in a single fenced markdown block, followed by a brief list of any companion image files or https:// sources required.',
    '```',
    '',
    '### Workflow 1 author loop (zero code edits)',
    '',
    '1. Open the Brain Atlas viewer (`Lessons → Open lesson Markdown`).',
    '2. Paste the generated Markdown or choose your local `.md` file.',
    '3. If the lesson references local `asset:` visuals, select those files under **Companion images (optional, for local `asset:` visuals)** (memory-only; never uploaded).',
    '4. Click **Validate lesson**. Fix any reported diagnostics (exact line/column/code) until validation passes.',
    '5. Click **Download lesson** to save the validated `lesson.md` before opening or reloading (companion image files are not bundled in the downloaded `.md`; opening closes the import dialog and `?no-webgl=1` reloads the page, discarding memory-only local state).',
    '6. Click **Open lesson** and inspect across:',
    '   - **Desktop** viewport (framing, prose-to-stage balance, legend/caption honesty, cues, demos).',
    '   - **Compact / narrow** viewport (drawer disclosure, single vertical `#page-scroll`, zero horizontal scroll).',
    '   - **Reduced motion** (`prefers-reduced-motion: reduce` — camera cuts settle, turntable pauses, activity settles cleanly).',
    '   - **No-WebGL fallback** (`?no-webgl=1` — full readable lesson, navigation, lifecycle badge, images, and demos without WebGL).',
    '7. *(Optional local CLI check inside a checkout)*:',
    '   ```bash',
    '   npm run validate:lesson -- <path/to/lesson.md> [--assets-dir <dir>] [--json]',
    '   ```',
    '   *(`--assets-dir` rejects symlinks and private repo source paths such as `data-local`, `.pi`, `.t3`, and `.workbench`.)*',
    '',
    '> **Honesty reminder:** Passing schema/presentation validation confirms contract compliance only—not scientific approval, clinical accuracy, or publication clearance.',
    '',
    '---',
    '',
    '## 2. Hard Constraints & Parser Traps',
    '',
    `- **Schema & lifecycle:** Frontmatter must set \`schema: ${LESSON_SCHEMA_VERSION}\` (v1 is rejected) and should set \`status: draft\`. \`Draft\` is a curriculum review lifecycle marker, **never** a geometry/activity fidelity rating.`,
    `- **Source size limit:** Lesson Markdown must be non-empty and \`<= ${sourceKiB}\` (\`${MAX_LESSON_SOURCE_BYTES}\` UTF-8 bytes).`,
    '- **YAML strictness:** Exactly one leading YAML frontmatter block (`--- ... ---`). Strict unique keys; **no YAML aliases/anchors** (`&anchor` / `*alias`, `maxAliasCount: 0`). Quote any YAML string containing `: `, leading special characters (`@`, `#`, `[`, `{`, `!`, `*`, `&`), or trailing whitespace.',
    '- **No raw HTML & safe URLs:** Raw HTML blocks/tags fail `markdown.raw-html`. Links and external visuals must use credential-free `https://` URLs (no `http:`, `javascript:`, `data:`, `user:pass@`, or `file:`); in-page `#fragment` links are allowed.',
    `- **Visuals (two allowed forms):**`,
    '  - **External HTTPS:** Requires `id`, `type: image`, `src` (credential-free `https://`), `alt`, `caption`, `credit`, and `source` (credential-free `https://`). Optional `aspectRatio` (`> 0`). External hosts are disclosed before activation and fetched with `no-referrer` only after opening.',
    `  - **Local companion asset:** Requires \`id\`, \`type: image\`, \`asset: lessons/<slug>/<file>.(${extList})\` (lowercase \`a-z0-9-\` segments, no \`..\`), \`alt\`, \`caption\`, \`credit\`. Optional \`source\` (\`https://\`) and \`aspectRatio\` (\`> 0\`). Attach files in **Open lesson → Companion images** (memory-only; never persisted). Limits: **\`<= ${svgKiB}\`** (\`${MAX_LESSON_SVG_BYTES}\` bytes) strict static UTF-8 SVG (no \`<script>\`, \`on*\`, \`href\`/\`xlink:href\`/\`src\`, external/\`data:\` URIs, or \`<!DOCTYPE>\`) or **\`<= ${rasterKiB}\`** (\`${MAX_LESSON_RASTER_BYTES}\` bytes) PNG/WebP/JPG/JPEG. An unbundled and unattached \`asset:\` fails with \`import.visual.unbundled-asset\`.`,
    '- **Exact inline image matching:** Every Markdown image `![alt](url)` (or reference image) must match a frontmatter `visuals[]` entry **byte-for-byte** on both `alt` and URL (`visual.src` for HTTPS, or `asset:<visual.asset>` for local companion assets).',
    '- **Complete `show` per scene:** Each `atlas-scene` declares its complete visible entity list (`show: [...]`). Scenes never inherit `show` from earlier scenes; `atlas-cue` adjusts its parent scene via `showAdd` and `showRemove`.',
    '- **Mandatory `fidelity` completeness:** Every scene must declare at least one curated `fidelity` ID, and the declared set (for the scene and every cue) **must** cover:',
    '  - Every visible entity\'s `fidelity` ID (from Section 5.3 below).',
    '  - `fidelity.lesson-annotations` whenever `markers` is non-empty.',
    '  - `fidelity.chronometric-cascade` whenever `cascade` is non-null.',
    '  - `fidelity.lesson-demos` whenever the scene contains any `atlas-demo` block.',
    `- **Hemisphere qualifiers (\`:L\` / \`:R\`) & \`hemispheres.entities\`:** Allowed **ONLY** on entities with \`hemisphereMode: bilateral\` (regions and association tracts). **Never** qualify \`global\` (${globalEntityIds}) or \`none\` (${noneEntityIds}) entities with \`:L\`/\`:R\` or list them in \`hemispheres.entities\`.`,
    `- **Custom \`fibreFilter\` selector scope:** \`setA\` / \`setB\` may use **ONLY** the **${defaultRegionCount} default endpoint-filterable Jülich regions** (Section 5.3) plus \`endpoint.unknown\` and \`endpoint.ambiguous\`. The **${optionalRegions.length} optional visualization-only Jülich regions** (Section 5.4) are NOT \`fibreFilter\`-eligible.`,
    '- **Coordinate spaces (critical!):**',
    '  - `markers[].mni` and `markers[].pointsMni` use **MNI/ICBM RAS millimetres** `[R, A, S]` (`+R` right, `+A` anterior, `+S` superior).',
    '  - `camera.position` and `camera.target` use **Three.js scene millimetres** under the single runtime transform `sceneFromMni`: `scene_x = mni_x`, `scene_y = mni_z - 5`, `scene_z = -(mni_y + 17.5)` (`+x` right, `+y` superior, **`+z` posterior**).',
    `  - To capture an exact camera pose in production without debug hooks, use **Copy camera pose** (\`#copy-camera-pose\` under Atlas **Viewer controls → Camera**) and paste the emitted Schema v${LESSON_SCHEMA_VERSION} YAML.`,
    '- **Turntable & control policy:** `turntable.speedDegPerSec` (range `-20` to `20`) auto-zeroes when `controls.mode` is `explore`. It also pauses automatically on `prefers-reduced-motion: reduce`, user pointer drag (`turntableYielded`), camera transitions, or suspended/lost WebGL context.',
    '- **Directives must be top-level:** `atlas-scene`, `atlas-cue`, `atlas-callout`, and `atlas-demo` fenced YAML blocks must appear at the Markdown root level (never nested inside blockquotes or lists). `atlas-cue` and `atlas-demo` must appear inside (after) an `atlas-scene`.',
    '- **Honesty of representation (core project rule):**',
    '  - **Anterior eye→chiasm→LGN** is schematic geometry with directed illustrative travel.',
    '  - **Optic radiation** is LGN→V1 data-derived (left tracked, **right sagittally mirrored at runtime**) with directed stochastic refractory display firing.',
    '  - **Named association tracts** are bilateral HCP-1065 samples (ICBM 2009a RAS+, no 2009a→2009c warp) with **modeled 50/50 direction** per accepted event; streamline order is **never** measured polarity.',
    '  - **Short-range tractography contours** (`layer.swm`, legacy SWM) have **static tangent grain and zero-mean undirected vibration** with no net travel; historical whole-volume GM/WM selection does not certify U-fibre or superficial white-matter identity.',
    `  - **Activity speeds/rates** (${DIRECTED_TRAVEL_SPEED_MNI_MM_PER_DISPLAY_SECOND} MNI mm/display-s at speed 70) are illustrative display scaling, never measured firing rates or axonal conduction velocities.`,
    '',
    '---',
    '',
    `## 3. Schema v${LESSON_SCHEMA_VERSION} Directive Reference`,
    '',
    'Stable ID pattern: `^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*$`. Learning objective ID: single uppercase letter `^[A-Z]$` (reference in prose as `[LO: A]` or `[LO: A, B]`).',
    '',
    '### 3.1 YAML Frontmatter',
    '',
    '| Key | Required | Notes |',
    '|---|---|---|',
    '| `title` | yes | Non-empty lesson title string |',
    `| \`schema\` | yes | Must be \`${LESSON_SCHEMA_VERSION}\` |`,
    '| `id` | no | Stable ID |',
    '| `status` | no | Only allowed value: `draft` (curriculum lifecycle, not scientific fidelity) |',
    '| `summary` | no | Non-empty short description |',
    '| `entryScene` | no | Scene ID shown before scrolling (excluded from progress numbering; at least one instructional scene must remain alongside `entryScene`, so a 1-scene lesson cannot set `entryScene` to its only scene) |',
    '| `objectives` | no | 1–12 items: `{ id: "A", text: "..." }` (`text` ≤ 300 chars) |',
    '| `glossary` | no | `{ use: [globalId...], terms: [{ id, term, aliases?, definition }] }` (≤ 64 effective terms; `term`/alias ≤ 80 chars; `definition` ≤ 600 chars) |',
    '| `visuals` | no | Array of HTTPS (`id, type: image, src, alt, caption, credit, source, aspectRatio?`) or companion asset (`id, type: image, asset, alt, caption, credit, source?, aspectRatio?`) records |',
    '',
    '### 3.2 `atlas-scene` (required, ≥ 1 top-level block)',
    '',
    '| Key | Required | Type / Constraints |',
    '|---|---|---|',
    '| `id` | yes | Unique stable ID |',
    '| `visual` | yes | `atlas` or a declared `visuals[].id` |',
    '| `camera` | yes | Preset ID (Section 5.1) OR `{ position: [x,y,z], target: [x,y,z], transition?: { kind: instant\\|ease, durationMs?: 0..30000 } }` (scene mm) |',
    '| `show` | yes | Complete unique list of entity IDs (Sections 5.3–5.4) |',
    '| `controls` | yes | `{ mode: guided \\| look \\| explore }` |',
    '| `layout` | yes | `dominant` \\| `split` \\| `detail` |',
    '| `fidelity` | yes* | Unique list of fidelity IDs (Section 5.6). *Required by import validator for every scene.* |',
    '| `title`, `caption` | no | `title` non-empty; `caption` ≤ 280 chars |',
    '| `legend` | no | `off` (default) \\| `auto` \\| array of 1–16 entity IDs |',
    '| `hemispheres` | no | `{ global?: { L: bool, R: bool }, entities?: { "<bilateralId>": { L: bool, R: bool } } }` |',
    '| `fibreFilter` | no | Preset ID (Section 5.5) OR `{ preset: id\\|null, mode: all\\|touches-any\\|connects-within\\|connects-between, setA: [...], setB: [...] }` (set `preset: null` for custom queries; a non-null `preset` must match its catalog `mode`, `setA`, and `setB` exactly; `all`: both empty; `touches-any`/`connects-within`: `setA` non-empty, `setB` empty; `connects-between`: both non-empty) |',
    '| `cutaway` | no | Number `0..100` (`0` = full translucent cortex with automatic midsagittal clip in single-hemisphere views; `100` = cortical shell removed) |',
    '| `tissueOpacity` | no | Number `0..1` (default `0.16`) |',
    '| `playback` | no | `{ playing?: bool, speed?: 15..160, settled?: bool }` (default `{ true, 70, false }`) |',
    '| `selection` | no | `{ selected?: id\\|null, emphasized?: [id\\|id:L\\|id:R], subparts?: [...], strength?: 0..1 }` (`subparts` from Section 5.2) |',
    '| `labels` | no | 0–8 items: `id` / `id:L` / `id:R` OR `{ target, text? }` (`text` ≤ 48 chars; target may be entity, inspectable, or scene marker ID) |',
    '| `markers` | no | 0–6 items (MNI RAS mm; unique IDs not colliding with catalog IDs). Point: `{ id, kind: lesion\\|locus\\|landmark, label (≤64), mni: [R,A,S], radiusMm?: 3..24, note? (≤240) }`. Sulcus: `{ id, kind: sulcus, label, pointsMni: [[R,A,S], ...] (2–8 pts), note? }` |',
    '| `cascade` | no | `null` OR `{ cycleMs: 1000..15000, speedNote? (≤64), stages: 2–8 items }` where each stage has `{ label (≤64), atMs: 0..2000 (non-decreasing), targets: 1–12 refs, bridges?: 0–8 refs }` |',
    '| `turntable` | no | `{ speedDegPerSec: -20..20 }` (auto-zeroed in `explore` mode) |',
    '',
    '### 3.3 `atlas-cue` (optional progressive step inside a scene)',
    '',
    'Required: `id` (unique within parent scene), `label` (≤ 120 chars).',
    'Optional overrides merged over the parent scene: `caption`, `legend`, `camera`, `showAdd`, `showRemove`, `hemispheres`, `fibreFilter`, `cutaway`, `tissueOpacity`, `playback`, `selection`, `labels`, `markers`, `cascade`, `visual`, `layout`, `turntable`, `fidelity`.',
    '(`fidelity` in a cue is merged with parent scene fidelity; keep cue-added entities/markers/cascades covered.)',
    '',
    '### 3.4 `atlas-callout` (optional learning prompt block)',
    '',
    '| Key | Required | Constraints |',
    '|---|---|---|',
    '| `kind` | yes | `predict` \\| `check` \\| `transfer` \\| `retrieval` \\| `boundary` \\| `note` |',
    '| `title` | yes | 1–120 chars |',
    '| `prompt` | yes | Non-empty Markdown (no raw HTML or unsafe URLs) |',
    '| `objectives` | no | Unique array (≤ 12) of declared objective IDs (`A`–`Z`) |',
    '| `answer` | no | Optional collapsible reveal Markdown |',
    '',
    '### 3.5 `atlas-demo` (optional 2D interactive widget inside a scene)',
    '',
    'Remember: **any** `atlas-demo` in a scene requires `fidelity.lesson-demos` in that scene\'s `fidelity` list. All four variants share `kind`, `title` (≤ 120 chars), `caption` (≤ 280 chars), and optional `prompt` (Markdown).',
    '',
    '1. **`receptive-field`** — Center-surround retinal ganglion cell playground.',
    '   - Required: `kind: receptive-field`, `title`, `caption`.',
    '   - Optional: `prompt`, `defaultCellType` (`on-center` | `off-center`, default `on-center`).',
    '2. **`visual-field-lesion`** — Interactive binocular scotoma/quadrant localizer.',
    '   - Required: `kind: visual-field-lesion`, `title`, `caption`, `sites` (2–6 unique-ID items).',
    '   - Each site: `id`, `label` (≤ 64), `syndrome` (≤ 96), `leftEyeLoss`, `rightEyeLoss`, `summary` (≤ 240), optional `cue` (must match a cue ID in the same scene).',
    '   - Allowed loss patterns: `none`, `full`, `nasal`, `temporal`, `left-half`, `right-half`, `upper-left`, `upper-right`, `lower-left`, `lower-right`.',
    '3. **`image-flip`** — Upright vs 180° inverted image comparison.',
    '   - Required: `kind: image-flip`, `title`, `visual` (declared `visuals[].id`), `caption`.',
    '   - Optional: `prompt`, `uprightLabel` (≤ 96), `invertedLabel` (≤ 96), `cueUpright` (cue ID in same scene), `cueInverted` (cue ID in same scene).',
    '4. **`composite-face`** — Aligned vs offset top/bottom face halves comparison.',
    '   - Required: `kind: composite-face`, `title`, `topVisual`, `bottomVisual` (declared `visuals[].id`), `caption`.',
    '   - Optional: `prompt`, `alignedLabel` (≤ 96), `offsetLabel` (≤ 96).',
    '',
    '---',
    '',
    '## 4. Minimal Valid Lesson Template',
    '',
    'Copy this skeleton to verify structure quickly (passes `validateLessonImport` as-is):',
    '',
    '````markdown',
    '---',
    'id: minimal-example',
    'title: "Minimal Visual Pathway Example"',
    'status: draft',
    `schema: ${LESSON_SCHEMA_VERSION}`,
    'summary: "A minimal valid lesson template showing V1 and optic radiation."',
    'objectives:',
    '  - id: A',
    '    text: "Identify the optic radiation carrying signals from LGN to V1."',
    'glossary:',
    '  use:',
    '    - lgn',
    '    - v1',
    '    - optic-radiation',
    '---',
    '',
    '```atlas-scene',
    'id: overview',
    'title: "Retina to V1 Overview"',
    'caption: "Schematic anterior optics with real-atlas LGN, optic radiation (R mirrored from L), and V1."',
    'legend: auto',
    'visual: atlas',
    'camera: home',
    'show:',
    '  - layer.cortex',
    '  - pathway.anterior',
    '  - region.lgn',
    '  - pathway.optic-radiation',
    '  - region.v1',
    'fidelity:',
    '  - fidelity.cortex',
    '  - fidelity.anterior-pathway',
    '  - fidelity.julich-regions',
    '  - fidelity.optic-radiation',
    'controls:',
    '  mode: look',
    'layout: dominant',
    '```',
    '',
    'The retina converts light into neural signals. The LGN relays visual signals through the optic radiation to V1 [LO: A].',
    '````',
    '',
    '---',
    '',
    '## 5. Complete Live Catalog Reference',
    '',
    'All tables below are deterministically sorted and generated directly from the repository JSON catalogs.',
    '',
    `### 5.1 Camera Presets (${cameraEntries.length})`,
    '',
    'Positions and targets are in **Three.js scene mm** (`scene_x = mni_x`, `scene_y = mni_z - 5`, `scene_z = -(mni_y + 17.5)`).',
    '',
    '| ID | Position `[x, y, z]` | Target `[x, y, z]` |',
    '|---|---|---|',
  );

  for (const [id, pose] of cameraEntries) {
    push(`| \`${id}\` | \`${formatVec3(pose.position)}\` | \`${formatVec3(pose.target)}\` |`);
  }

  push(
    '',
    `### 5.2 Anterior Subpart IDs (${anteriorSubparts.length})`,
    '',
    'Valid values for `selection.subparts` (targeting schematic segments of `pathway.anterior`).',
    '',
    anteriorSubparts.map((id) => `\`${id}\``).join(', '),
    '',
    `### 5.3 Base Entities (${baseEntities.length}: ${layerPathwayCount} layers/pathways, ${tractCount} association tracts, ${defaultRegionCount} default endpoint-filterable Jülich regions)`,
    '',
    `Only the **${defaultRegionCount} \`region.*\` entities in this table** are eligible for custom \`fibreFilter\` queries. Only \`bilateral\` entities accept \`:L\`/\`:R\` qualifiers or \`hemispheres.entities\`.`,
    '',
    '| ID | Label | Hemisphere | Fidelity |',
    '|---|---|---|---|',
  );

  for (const entity of baseEntities) {
    push(`| \`${entity.id}\` | ${mdCell(entity.label)} | \`${entity.hemisphereMode}\` | \`${entity.fidelity}\` |`);
  }

  push(
    '',
    `### 5.4 Optional Visualization-Only Jülich Regions (${optionalRegions.length})`,
    '',
    `All ${optionalRegions.length} optional Jülich-Brain v3.0.3 regions below are \`hemisphereMode: bilateral\`, use \`fidelity.julich-regions\`, and may appear in \`show\`, \`labels\`, \`selection\`, \`cascade\`, and \`hemispheres.entities\`. **They are NOT \`fibreFilter\`-eligible** (endpoints whose unambiguous nearest MPM label is an optional region classify as \`endpoint.unknown\`; ties within the ambiguity margin classify as \`endpoint.ambiguous\`).`,
    '',
    '| ID | Label |',
    '|---|---|',
  );

  for (const region of optionalRegions) {
    push(`| \`${region.entityId}\` | ${mdCell(region.name)} |`);
  }

  push(
    '',
    `### 5.5 Fibre Filter Presets (${presets.length}) & Special Selectors (${specialSelectors.length})`,
    '',
    `**Special selectors** (allowed in custom \`fibreFilter.setA\` / \`setB\` alongside the ${defaultRegionCount} default regions in Section 5.3):`,
    '',
    '| ID | Label | Description |',
    '|---|---|---|',
  );

  for (const sel of specialSelectors) {
    push(`| \`${sel.id}\` | ${mdCell(sel.label)} | ${mdCell(sel.description)} |`);
  }

  push(
    '',
    '**Presets** (pass preset ID directly to `fibreFilter:`):',
    '',
    '| ID | Label | Mode | `setA` | `setB` |',
    '|---|---|---|---|---|',
  );

  for (const preset of presets) {
    const setA = preset.query.setA.length ? [...preset.query.setA].sort(cmp).map((id) => `\`${id}\``).join(', ') : '—';
    const setB = preset.query.setB.length ? [...preset.query.setB].sort(cmp).map((id) => `\`${id}\``).join(', ') : '—';
    push(`| \`${preset.id}\` | ${mdCell(preset.label)} | \`${preset.query.mode}\` | ${setA} | ${setB} |`);
  }

  push(
    '',
    `### 5.6 Curated Fidelity Records (${fidelityRecords.length})`,
    '',
    'Declare every required fidelity ID in each scene\'s `fidelity: [...]` list (and cover any cue additions).',
    '',
    '| ID | Geometry | Activity | Summary |',
    '|---|---|---|---|',
  );

  for (const record of fidelityRecords) {
    const row = summarizeFidelity(record);
    push(`| \`${row.id}\` | ${row.geomLabel} | ${row.actLabel} | ${row.summary} |`);
  }

  push(
    '',
    `### 5.7 Built-In Global Glossary Entries (${glossary.length})`,
    '',
    'Reference by ID under frontmatter `glossary.use: [...]`.',
    '',
    '| ID | Term | Aliases | Definition |',
    '|---|---|---|---|',
  );

  for (const entry of glossary) {
    const aliases = (entry.aliases ?? []).length ? entry.aliases.map((a) => mdCell(a)).join(', ') : '—';
    push(`| \`${entry.id}\` | ${mdCell(entry.term)} | ${aliases} | ${mdCell(entry.definition)} |`);
  }

  push('');

  const output = normalizeNewlines(lines.join('\n'));
  const byteLength = Buffer.byteLength(output, 'utf8');
  if (byteLength > MAX_AUTHOR_PACK_BYTES) {
    throw new Error(
      `Generated author pack exceeds ${MAX_AUTHOR_PACK_BYTES} bytes (${byteLength} bytes)`,
    );
  }
  return output;
}

export function runAuthorPackCli(argv, root = new URL('../', import.meta.url)) {
  const args = argv.slice(2);
  let checkMode = false;
  for (const arg of args) {
    if (arg === '--check') {
      checkMode = true;
    } else {
      console.error(`Unknown argument: ${arg}. Usage: node scripts/generate-author-pack.mjs [--check]`);
      process.exitCode = 1;
      return 1;
    }
  }

  const outputPath = resolveSafeOutputPath(root, { mustExist: checkMode });
  const generated = renderAuthorPack(root);
  const generatedBytes = Buffer.from(generated, 'utf8');

  if (generatedBytes.byteLength > MAX_AUTHOR_PACK_BYTES) {
    console.error(
      `Author pack exceeds limit: ${generatedBytes.byteLength} > ${MAX_AUTHOR_PACK_BYTES} bytes.`,
    );
    process.exitCode = 1;
    return 1;
  }

  if (checkMode) {
    let existingBytes;
    try {
      existingBytes = readFileSync(outputPath);
    } catch (error) {
      console.error(
        `Author pack check failed: could not read ${OUTPUT_REL_PATH} (${error.message}). Run node scripts/generate-author-pack.mjs to regenerate.`,
      );
      process.exitCode = 1;
      return 1;
    }
    if (existingBytes.byteLength > MAX_AUTHOR_PACK_BYTES) {
      console.error(
        `Author pack check failed: ${OUTPUT_REL_PATH} exceeds ${MAX_AUTHOR_PACK_BYTES} bytes (${existingBytes.byteLength} bytes).`,
      );
      process.exitCode = 1;
      return 1;
    }
    if (!existingBytes.equals(generatedBytes)) {
      console.error(
        `Author pack drift detected: ${OUTPUT_REL_PATH} (${existingBytes.byteLength} bytes) does not match generated output (${generatedBytes.byteLength} bytes). Run node scripts/generate-author-pack.mjs to regenerate.`,
      );
      process.exitCode = 1;
      return 1;
    }
    console.log(`Author pack check passed: ${OUTPUT_REL_PATH} (${generatedBytes.byteLength} bytes <= ${MAX_AUTHOR_PACK_BYTES} bytes).`);
    return 0;
  }

  writeFileSync(outputPath, generatedBytes);
  console.log(`Wrote ${OUTPUT_REL_PATH} (${generatedBytes.byteLength} bytes <= ${MAX_AUTHOR_PACK_BYTES} bytes).`);
  return 0;
}

if (isMainModule(import.meta.url)) {
  try {
    runAuthorPackCli(process.argv);
  } catch (error) {
    console.error(`Author pack generation failed: ${error.message}`);
    process.exitCode = 1;
  }
}
