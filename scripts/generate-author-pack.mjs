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
  const totalRegionCount = defaultRegionCount + optionalRegions.length;
  const layerPathwayCount = baseEntities.filter(
    (entity) => entity.type === 'layer' || entity.type === 'pathway',
  ).length;
  const tractCount = baseEntities.filter((entity) => entity.type === 'tract').length;

  const cameraEntries = Object.entries(catalog.cameraPresets).sort(([a], [b]) => cmp(a, b));
  const anteriorSubparts = [...ANTERIOR_SUBPART_IDS].sort(cmp);
  const inspectableIdSet = new Set(catalog.inspectableIds);
  const inspectableCount = catalog.inspectableIds.length;
  const inspectableOnly = catalog.inspectableIds
    .filter((id) => !Object.hasOwn(catalog.entitiesById, id))
    .map((id) => catalog.inspectablesById[id])
    .sort((a, b) => cmp(a.id, b.id));
  const landmarkOwners = new Set(inspectableOnly.map((item) => item.entity));
  const landmarkOwnerList = [...landmarkOwners].sort(cmp).map((id) => `\`${id}\``).join(', ');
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
    `> **Auto-generated.** Schema **v${LESSON_SCHEMA_VERSION}** · Snapshot **v${SCENE_SNAPSHOT_VERSION}** · Regenerate with \`npm run generate:author-pack\` (do not hand-edit).`,
    '',
    'Attach this file to any LLM session to author a validator-ready Brain Atlas lesson (Workflow 1, zero code edits).',
    '',
    '**Contents:** [1. Prompt Starter & Loop](#1-copy-paste-llm-prompt-starter--workflow-1-loop) · [2. Hard Constraints](#2-hard-constraints--parser-traps) · [3. Directive Reference](#3-schema-v2-directive-reference) · [4. Minimal Template](#4-minimal-valid-lesson-template) · [5. Live Catalogs](#5-complete-live-catalog-reference)',
    '',
    '---',
    '',
    '## 1. Copy-Paste LLM Prompt Starter & Workflow 1 Loop',
    '',
    '```text',
    `Author ONE self-contained Brain Atlas lesson.md (Schema v${LESSON_SCHEMA_VERSION}, Snapshot v${SCENE_SNAPSHOT_VERSION}, status: draft).`,
    'Topic & audience: [INSERT TOPIC, LEVEL, AND LEARNING GOALS]',
    'Rules:',
    '- Prose, captions, and check answers teach neuroscience ONLY; Model & sources owns provenance, dataset gaps, streamline counts, filter syntax, and model assumptions.',
    '- No raw fidelity IDs, filter operators (touches-any/connects-within/connects-between), streamline counts, or atlas-gap excuses in student-facing prose.',
    '- Unpack specialist terms/abbreviations (e.g., N170, TMS, Gabor, decussation, saccades, hemifield) on first use or via glossary.use / glossary.terms.',
    '- Scaffold segregated baseline anatomy before integration; keep entry/closing hero scenes uncluttered with a clear whole-system takeaway.',
    `- Optional entityNotes ([{ entity, note }] for "In this lesson" cards), inline prose refs ([[entity:region.fg4|FG4]], [[entity:region.fg4:R]]; autoLabelProse: true|false, max 4 priority-1 pills), atlas-cue trigger/group/steps, cascade mode/trigger, selection.secondary, and visualOverlays (labels anchorMni, surfacePatches, streamlineHighlights) stay outside snapshot v${SCENE_SNAPSHOT_VERSION}.`,
    '- Use ONLY IDs listed in Section 5; declare complete show and fidelity lists per scene (add fidelity.lesson-annotations for markers, surfacePatches, streamlineHighlights, or labels[].anchorMni; fidelity.chronometric-cascade for cascade traveling-dot wavefronts; fidelity.lesson-demos for atlas-demo). Keep layer.swm strictly zero-mean in place; Atlas/non-cascade association impulses stay 50/50.',
    '- Qualify :L/:R and hemispheres.entities ONLY on bilateral entities; quote YAML strings containing ": "; no raw HTML or YAML anchors/aliases.',
    `- Custom fibreFilter allows ALL ${totalRegionCount} Jülich regions (${defaultRegionCount} default in 5.3 + ${optionalRegions.length} optional in 5.4) plus endpoint.unknown and endpoint.ambiguous; optional v5 fields add display: isolate|highlight, contextOpacity (0..0.5, default 0.14), combine: or|and, and rules: [{ target, mode, setA, setB }] (target: null, layer.swm, or tract.*; preset: null and mode: all when rules is non-empty).`,
    '- Output the full lesson.md in one fenced markdown block, plus any required companion images or https:// sources.',
    '```',
    '',
    '### Workflow 1 loop',
    '1. Open **Lessons → Open lesson Markdown** in Brain Atlas, paste or select `lesson.md`, and attach any local `asset:` files under **Companion images** (memory-only).',
    '2. Click **Validate lesson**, fix any line/column diagnostics, **Download lesson** to keep a copy, then click **Open lesson**.',
    '3. Inspect on desktop, compact (`390×844`, single `#page-scroll`), reduced-motion, and `?no-webgl=1` fallback.',
    '4. *(CLI check in a checkout)*: `npm run validate:lesson -- <lesson.md> [--assets-dir <dir>] [--json]`',
    '',
    '> Passing validation confirms contract compliance only—not scientific approval or publication clearance.',
    '',
    '---',
    '',
    '## 2. Hard Constraints & Parser Traps',
    '',
    `- **Prose vs. Model & sources:** Student-facing prose, captions, \`check\` answers, and \`entityNotes\` teach neuroscience. Never cite raw fidelity IDs, filter operators, streamline counts, or atlas-gap excuses in teaching prose; disclose limits in plain conceptual language only when needed to prevent misconception, keeping technical caveats in **Model & sources**.`,
    `- **Schema, lifecycle & size:** Require \`schema: ${LESSON_SCHEMA_VERSION}\` (v1 rejected); set \`status: draft\` (lifecycle only, never fidelity). File must be non-empty and \`<= ${sourceKiB}\` (\`${MAX_LESSON_SOURCE_BYTES}\` UTF-8 bytes).`,
    '- **YAML & HTML safety:** Exactly one leading `--- ... ---` block, unique keys, **no anchors/aliases**, quote strings with `: ` or leading `@ # [ { ! * &`. No raw HTML; external links/images must be credential-free `https://` (`#fragment` allowed).',
    `- **Visuals:** External HTTPS needs \`id, type: image, src, alt, caption, credit, source\` (\`aspectRatio?\`). Local companion asset needs \`id, type: image, asset: lessons/<slug>/<file>.(${extList})\` (lowercase, no \`..\`), \`alt, caption, credit\` (\`source?, aspectRatio?\`). Limits: \`<= ${svgKiB}\` strict static UTF-8 SVG (no scripts/\`on*\`/external or \`data:\` URIs/\`<!DOCTYPE>\`), \`<= ${rasterKiB}\` raster. Inline \`![alt](url)\` must match \`visuals[]\` byte-for-byte.`,
    '- **Complete `show` & `fidelity`:** Each `atlas-scene` declares full `show` and non-empty `fidelity`. Each `atlas-cue` uses `showAdd`/`showRemove`, inherits parent scene `fidelity`, and only needs extra `fidelity` IDs when adding new entities, `markers`, `cascade`, or `atlas-demo` coverage.',
    `- **Hemispheres & filter scope:** \`:L\`/\`:R\` and \`hemispheres.entities\` apply ONLY to \`bilateral\` entities—never \`global\` (${globalEntityIds}) or \`none\` (${noneEntityIds}). Custom \`fibreFilter\` accepts **all ${totalRegionCount} Jülich regions** (${defaultRegionCount} default in Section 5.3 + ${optionalRegions.length} optional in Section 5.4) + \`endpoint.unknown\` / \`endpoint.ambiguous\`. Dual-tier \`display: isolate|highlight\` dims non-matching fibres at \`contextOpacity\` (\`0..0.5\`, default \`0.14\`); compound \`combine: or|and\` + \`rules: [{ target, mode, setA, setB }]\` (\`target\`: \`null\`, \`layer.swm\`, or \`tract.*\`) require \`preset: null\` and top-level \`mode: all\` when \`rules\` is non-empty.`,
    '- **Coordinates:** `markers[].mni` / `pointsMni`, `labels[].anchorMni`, and overlay `centerMni` use **MNI RAS mm** `[R, A, S]`. `camera.position` / `target` use **Three.js scene mm**: `scene_x = mni_x`, `scene_y = mni_z - 5`, `scene_z = -(mni_y + 17.5)` (`+z` posterior). Capture poses via **Copy camera pose** (`#copy-camera-pose`).',
    '- **Directives & turntable:** `atlas-scene`, `atlas-cue`, `atlas-callout`, `atlas-demo` must be root-level (`atlas-cue`/`atlas-demo` inside a scene). `turntable.speedDegPerSec` (`-20..20`) auto-zeroes in `explore` mode and pauses on reduced-motion, drag, transitions, or lost WebGL.',
    `- **Honesty rules:** Anterior eye→chiasm→LGN is schematic. Optic radiation is data-derived on L with **R mirrored at runtime**. Association tracts (ICBM 2009a RAS+) use **modeled 50/50 direction** (streamline order ≠ measured polarity). \`layer.swm\` (short-range tractography contours) uses **zero-mean undirected vibration** with no U-fibre certification. Display speeds (${DIRECTED_TRAVEL_SPEED_MNI_MM_PER_DISPLAY_SECOND} MNI mm/s at speed 70) are illustrative, not firing rates.`,
    '',
    '---',
    '',
    `## 3. Schema v${LESSON_SCHEMA_VERSION} Directive Reference`,
    '',
    'Stable ID: `^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*$`. LO ID: `^[A-Z]$` (cite as `[LO: A]` or `[LO: A, B]`).',
    '',
    '### 3.1 YAML Frontmatter',
    '',
    '| Key | Req | Notes |',
    '|---|---|---|',
    `| \`title\`, \`schema\` | yes | Non-empty title; \`schema: ${LESSON_SCHEMA_VERSION}\` |`,
    '| `id`, `status`, `summary` | no | Stable ID; `status` only `draft`; short summary |',
    '| `entryScene` | no | Scene ID shown pre-scroll (requires `>= 1` remaining scene) |',
    '| `objectives` | no | `1..12` items: `{ id: "A", text }` (`<= 300` chars) |',
    '| `glossary` | no | `{ use: [globalId...], terms: [{ id, term, aliases?, definition }] }` (`<= 64` effective; term/alias `<= 80`; def `<= 600` plain text) |',
    `| \`entityNotes\` | no | \`<= 64\` items: \`{ entity, note }\` (\`1..600\` plain text) for "In this lesson" cards (5.2–5.4); scene overrides frontmatter; outside snapshot v${SCENE_SNAPSHOT_VERSION} |`,
    `| \`autoLabelProse\` | no | \`true\\|false\` (default \`false\`); up to 4 viewport-aware \`priority: 1\` pills from prose refs (outside snapshot v${SCENE_SNAPSHOT_VERSION}) |`,
    '| `visuals` | no | Recommended `<= 16` HTTPS or companion `asset:` image records (not schema-capped) |',
    '',
    '### 3.2 `atlas-scene` (required, `>= 1` block)',
    '',
    '| Key | Req | Type / Constraints |',
    '|---|---|---|',
    '| `id`, `visual`, `controls`, `layout` | yes | Unique ID; `atlas` or visual ID; `{ mode: guided\\|look\\|explore }`; `dominant\\|split\\|detail` |',
    '| `camera` | yes | Preset ID (5.1) OR `{ position: [x,y,z], target: [x,y,z], transition?: { kind: instant\\|ease, durationMs?: 0..30000 } }` (scene mm) |',
    '| `show`, `fidelity` | yes | Complete entity ID list (5.3–5.4); unique fidelity IDs (5.6) |',
    '| `title`, `caption`, `legend` | no | Non-empty title; caption `<= 280`; legend `off\\|auto\\|[1..16 ids]` |',
    '| `hemispheres` | no | `{ global?: { L, R }, entities?: { "<bilateralId>": { L, R } } }` |',
    `| \`fibreFilter\` | no | Preset ID (5.5) OR \`{ preset: id\\|null, mode: all\\|touches-any\\|connects-within\\|connects-between, setA, setB, display?: isolate\\|highlight, contextOpacity?: 0..0.5, combine?: or\\|and, rules?: [{ target, mode, setA, setB }] }\` (\`preset: null\` for custom; \`contextOpacity\` default \`0.14\`; \`target\`: \`null\`, \`layer.swm\`, or \`tract.*\`, with \`mode: all\` when \`rules\` is non-empty) |`,
    '| `cutaway`, `tissueOpacity` | no | `0..100` (`0` = intact hemisphere-clipped cortex); `0..1` (default `0.16`) |',
    '| `playback`, `turntable` | no | `{ playing?, speed?: 15..160, settled? }`; `{ speedDegPerSec: -20..20 }` |',
    `| \`selection\` | no | \`{ selected?, emphasized?, secondary?, subparts?, strength?: 0..1 }\` (\`secondary\`: bilateral \`:L\`/\`:R\` emphasis tier on visible bilateral hemispheres, disjoint from primary \`selected\`/\`emphasized\` per effective hemisphere; does not override visibility/hemispheres; outside snapshot v${SCENE_SNAPSHOT_VERSION}) |`,
    '| `labels` | no | `0..8` items: `id`/`:L`/`:R` or `{ target, text?, anchorMni?: [x,y,z] }` (`<= 48` chars; exact MNI pin in `[-250, 250]`, requires `fidelity.lesson-annotations`) |',
    '| `markers` | no | `0..6` MNI RAS mm items (requires `fidelity.lesson-annotations`). `lesion\\|locus`: `{ id, kind, label (<=64), mni, radiusMm?: 3..24, surface?: bool, note? (<=240) }` (default in-place halo/3D rings/pinpoint; `surface: true` projects a soft-edged cortical patch ~1.68× nominal radius when cortex is visible and within `max(20, 1.5*r)` mm). `landmark`: `{ id, kind: landmark, label (<=64), mni, radiusMm?: 3..24, note? (<=240) }` (no `surface`). `sulcus`: `{ id, kind: sulcus, label, pointsMni (2..8), note? }` (tapered sulcal trough ribbon) |',
    `| \`surfacePatches\` | no | \`0..8\` patches, max \`4\` per \`(region.*, hemi)\` (requires \`fidelity.lesson-annotations\`; frozen \`visualOverlays\` outside snapshot v${SCENE_SNAPSHOT_VERSION}): \`{ id, target, centerMni, radiusMm: 2..40, normalAxis?, normalMinDot?: -1..1, color?, intensity?: 0.1..1 }\` (\`target\`: \`layer.cortex\` [no \`:L\`/\`:R\`, snap gate \`max(24, 1.6*r)\` mm, hidden when cortex is excluded] or \`region.*[:L/R]\`; \`centerMni\` in \`[-250, 250]\`; \`normalAxis\` facing-direction filter, \`normalMinDot\` default \`0.15\`, \`intensity\` default \`0.85\`) |`,
    `| \`streamlineHighlights\` | no | \`0..6\` local radial neighborhoods (requires \`fidelity.lesson-annotations\`; frozen \`visualOverlays\` outside snapshot v${SCENE_SNAPSHOT_VERSION}): \`{ id, target, centerMni, radiusMm: 4..50, color?, kind?: highlight\\|disconnection }\` (\`centerMni\` in \`[-250, 250]\`; \`target\`: \`pathway.optic-radiation\` [no \`:L\`/\`:R\`, mirrored R OR exception] or \`tract.*[:L/R]\`) |`,
    `| \`cascade\` | no | \`null\` OR \`{ cycleMs: 1000..15000, mode?: loop\\|once\\|manual, trigger?: auto\\|scroll\\|click, speedNote? (<=64), stages (2..8): [{ label, atMs: 0..2000, targets (1..12), bridges? (0..8) }] }\` (traveling-dot wavefront; \`layer.swm\` zero-mean in place only; Atlas/non-cascade 50/50; \`manual\`: stepped only, Play hidden; \`scroll\`: scroll-synced; Play disabled when playback forbids motion; \`.is-cascade-active\`; no \`"cycle reset"\` flash; \`mode\`/\`trigger\` outside snapshot v${SCENE_SNAPSHOT_VERSION}) |`,
    `| \`autoLabelProse\` | no | Optional scene override (\`true\\|false\`); max 4 viewport-aware \`priority: 1\` pills (outside snapshot v${SCENE_SNAPSHOT_VERSION}) |`,
    `| \`entityNotes\` | no | Optional scene-level \`{ entity, note }\` overrides (\`<= 64\`, \`1..600\` plain text; outside snapshot v${SCENE_SNAPSHOT_VERSION}) |`,
    '',
    '### 3.3 `atlas-cue`, Inline Prose Refs, `atlas-callout`, & `atlas-demo`',
    '',
    `- **\`atlas-cue\`:** required \`id\` (unique in scene), \`label\` (\`<= 120\`). Optional: \`trigger\` (\`scroll|click|both\`, default \`both\`; \`scroll\` activates on scroll with accessible pill jump-to-checkpoint override; active \`click\` cue yields once scrolling past a later scroll-eligible cue), \`group\` (\`<stableId>\` segmented controls), \`steps\` (\`2..8\` \`{ id (unique in cue), label (<=96), ...delta }\` inheriting parent cue), plus deltas \`caption\`, \`legend\`, \`camera\`, \`showAdd\`, \`showRemove\`, \`hemispheres\`, \`fibreFilter\`, \`cutaway\`, \`tissueOpacity\`, \`playback\`, \`selection\` (\`secondary?\`), \`labels\` (\`anchorMni?\`), \`markers\`, \`surfacePatches\`, \`streamlineHighlights\` (all three overlays live in frozen \`visualOverlays\` outside snapshot v${SCENE_SNAPSHOT_VERSION}), \`cascade\` (\`null\` clears), \`visual\`, \`layout\`, \`turntable\`, \`fidelity\`.`,
    `- **Inline prose refs:** \`[[entity:region.fg4|FG4]]\` or \`[[entity:region.fg4:R]]\` (validated in intro, scenes, callouts, demo prompts; skipped in code, headings, links, images; rejects bidi/control chars; hidden/no-WebGL-only refs disable honestly; hover/focus/pin reveals transient 3D highlight + pill outside snapshot v${SCENE_SNAPSHOT_VERSION}).`,
    '- **`atlas-callout`:** required `kind` (`predict|check|transfer|retrieval|boundary|note`), `title` (`1..120`), `prompt` (Markdown). Optional `objectives` (`<= 12` LO IDs), `answer` (collapsible Markdown).',
    '- **`atlas-demo`** *(requires `fidelity.lesson-demos`, 9 kinds)*: shared `kind`, `title` (`1..120`), `caption` (`1..280`), `prompt?`. Expand/Zoom 2× inside `#visual-lightbox-demo-host`.',
    '  - `receptive-field`: optional `defaultCellType` (`on-center|off-center`).',
    '  - `visual-field-lesion`: `sites` (`2..6`): `{ id, label, syndrome, leftEyeLoss, rightEyeLoss, summary, cue? }`; loss patterns: `none|full|nasal|temporal|left-half|right-half|upper-left|upper-right|lower-left|lower-right`.',
    '  - `image-flip`: `visual`, optional `uprightLabel`, `invertedLabel`, `cueUpright`, `cueInverted`.',
    '  - `composite-face`: `topVisual`, `bottomVisual`, optional `alignedLabel`, `offsetLabel`.',
    '  - `methods-explorer`: optional `defaultMethod` (`single-unit|two-photon|ecog|meg|eeg|fnirs|fmri|dmri|lesion-tms`), `highlightUniversalBrain` (`bool`). Highlights 5 `universal-brain`-aligned modalities (`iEEG/ECoG`, `MEG`, `EEG`, `fNIRS`, `fMRI`).',
    '  - `cortical-column`: optional `defaultChannel` (`all|magnocellular|parvocellular|koniocellular`), `defaultLayer` (`all|L1|L2-3|L4A|L4B|L4Ca|L4Cb|L5|L6`), `cueMagnocellular`, `cueParvocellular`, `cueKoniocellular`.',
    '  - `eye-optics-8ch`: optional `defaultEye` (`both|left|right`), `defaultQuadrant` (`UL|UR|LL|LR`), `cueLeftHemifield`, `cueRightHemifield`, `cueMeyersLoop`. 8-channel eye×quadrant optics to calcarine banks.',
    '  - `retinotopic-v1-warp`: optional `visual`, `defaultFixationX` (`-1..1`), `defaultFixationY` (`-1..1`), `cueLeftHemifield`, `cueRightHemifield`. Schwartz complex-log warp.',
    '  - `gabor-filter`: optional `visual` (unfiltered reference thumbnail only), `defaultBand` (`lsf|msf|hsf`), `defaultOrientationDeg` (`0|45|90|135`), `cueLsf`, `cueHsf`. 2D Gabor kernel, 1D slice, procedural face luminance response.',
    '',
    '---',
    '',
    '## 4. Minimal Valid Lesson Template',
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
    'caption: "Schematic anterior optics with atlas-derived LGN, optic radiation, and V1."',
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
    `### 5.1 Camera Presets (${cameraEntries.length})`,
    '',
    'Scene mm (`scene_x = mni_x`, `scene_y = mni_z - 5`, `scene_z = -(mni_y + 17.5)`).',
    '',
    '| ID | Position `[x, y, z]` | Target `[x, y, z]` |',
    '|---|---|---|',
  );

  for (const [id, pose] of cameraEntries) {
    push(`| \`${id}\` | \`${formatVec3(pose.position)}\` | \`${formatVec3(pose.target)}\` |`);
  }

  push(
    '',
    `### 5.2 Anterior Subpart IDs (${anteriorSubparts.length}) & Inspectable-Only Landmarks (${inspectableOnly.length})`,
    '',
    `Subparts (\`selection.subparts\`): ${anteriorSubparts.map((id) => `\`${id}\``).join(', ')}`,
    '',
    'Inspectable-only landmarks (valid in `labels` and `entityNotes`, **not** `show` or `selection`; inherit visibility/fidelity from canonical owner):',
    '',
    '| ID | Label | Canonical Owner | Fidelity |',
    '|---|---|---|---|',
    ...inspectableOnly.map((item) => `| \`${item.id}\` | ${mdCell(item.label)} | \`${item.entity}\` | \`${item.fidelity}\` |`),
    '',
    `### 5.3 Base Entities (${baseEntities.length}: ${layerPathwayCount} layers/pathways, ${tractCount} tracts, ${defaultRegionCount} default Atlas regions)`,
    '',
    `All **${totalRegionCount}** Jülich regions (**${defaultRegionCount}** default here + **${optionalRegions.length}** optional in Section 5.4) plus \`endpoint.unknown\`/\`endpoint.ambiguous\` are custom \`fibreFilter\`-eligible. Only \`bilateral\` accepts \`:L\`/\`:R\`. \`Card\`: \`yes\` = own inspector card, \`landmarks\` = supplies fallback notes to the ${inspectableOnly.length} inspectable-only landmarks in 5.2 (${landmarkOwnerList}), \`no\` = no inspector card (notes validate cleanly without card display).`,
    '',
    '| ID | Label | Hemi | Card | Fidelity |',
    '|---|---|---|---|---|',
  );

  for (const entity of baseEntities) {
    const cardStatus = inspectableIdSet.has(entity.id)
      ? 'yes'
      : landmarkOwners.has(entity.id)
        ? 'landmarks'
        : 'no';
    push(`| \`${entity.id}\` | ${mdCell(entity.label)} | \`${entity.hemisphereMode}\` | \`${cardStatus}\` | \`${entity.fidelity}\` |`);
  }

  push(
    '',
    `### 5.4 Optional Jülich Regions (${optionalRegions.length}, loaded on request)`,
    '',
    `All \`bilateral\`, \`fidelity.julich-regions\`, valid in \`show\`/\`labels\`/\`selection\`/\`cascade\`/\`hemispheres.entities\`/\`entityNotes\` (notes validate cleanly, though detail cards are currently populated only on the ${inspectableCount} inspectables). Custom \`fibreFilter\`-eligible alongside the ${defaultRegionCount} default regions in Section 5.3 (all ${totalRegionCount} Jülich regions total).`,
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
    '| ID | Label | Description |',
    '|---|---|---|',
  );

  for (const sel of specialSelectors) {
    push(`| \`${sel.id}\` | ${mdCell(sel.label)} | ${mdCell(sel.description)} |`);
  }

  push(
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
