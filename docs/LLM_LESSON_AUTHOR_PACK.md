# Brain Atlas — LLM Lesson Author Pack

> **Auto-generated artifact.** Generated from live `public/data/*.json` catalogs and `src/lesson/glossary.json` via `npm run generate:author-pack`. Do not hand-edit; regenerate and verify with `node scripts/generate-author-pack.mjs --check`.
> **Targets:** Lesson Schema **v2** · Scene Snapshot **v4** · Zero repository code edits required (Workflow 1).

Attach this single file to any LLM session—no repository checkout needed—to author a complete, validator-ready Brain Atlas lesson in Markdown.

---

## 1. Copy-Paste LLM Prompt Starter & Workflow 1 Loop

### Prompt starter

```text
You are authoring a Brain Atlas interactive 3D lesson using the attached LLM Lesson Author Pack.
Write ONE self-contained Markdown file targeting Schema v2 (Snapshot v4) with status: draft.
Topic & audience: [INSERT TOPIC, LEVEL, AND LEARNING GOALS]
Strict rules:
- Use ONLY entity IDs, camera preset IDs, anterior subparts, fibreFilter presets/selectors, fidelity IDs, and glossary IDs listed in this pack.
- Set status: draft (curriculum lifecycle only, never scientific fidelity).
- Declare every scene's complete show list and complete fidelity list (every visible entity's fidelity ID + fidelity.lesson-annotations if markers are used + fidelity.chronometric-cascade if cascade is non-null + fidelity.lesson-demos if any atlas-demo appears in the scene).
- Use :L/:R qualifiers and hemispheres.entities ONLY on bilateral entities.
- For custom fibreFilter, use ONLY the 45 default endpoint-filterable regions plus endpoint.unknown and endpoint.ambiguous (never the 112 optional visualization-only Jülich regions).
- Visuals must be credential-free https:// URLs with src + source, OR local companion asset: lessons/<slug>/<file>.(svg|png|webp|jpg|jpeg) matching inline ![alt](url) byte-for-byte.
- No raw HTML, no YAML anchors/aliases, and quote any YAML string containing ": ".
- Keep science honest: distinguish atlas-derived geometry, mirrored optic radiation (R mirrored from L), modeled 50/50 association-tract polarity, undirected zero-mean short-range contours, and schematic anterior optics/eye/chiasm markers.
- Output the complete lesson.md in a single fenced markdown block, followed by a brief list of any companion image files or https:// sources required.
```

### Workflow 1 author loop (zero code edits)

1. Open the Brain Atlas viewer (`Lessons → Open lesson Markdown`).
2. Paste the generated Markdown or choose your local `.md` file.
3. If the lesson references local `asset:` visuals, select those files under **Companion images (optional, for local `asset:` visuals)** (memory-only; never uploaded).
4. Click **Validate lesson**. Fix any reported diagnostics (exact line/column/code) until validation passes.
5. Click **Download lesson** to save the validated `lesson.md` before opening or reloading (companion image files are not bundled in the downloaded `.md`; opening closes the import dialog and `?no-webgl=1` reloads the page, discarding memory-only local state).
6. Click **Open lesson** and inspect across:
   - **Desktop** viewport (framing, prose-to-stage balance, legend/caption honesty, cues, demos).
   - **Compact / narrow** viewport (drawer disclosure, single vertical `#page-scroll`, zero horizontal scroll).
   - **Reduced motion** (`prefers-reduced-motion: reduce` — camera cuts settle, turntable pauses, activity settles cleanly).
   - **No-WebGL fallback** (`?no-webgl=1` — full readable lesson, navigation, lifecycle badge, images, and demos without WebGL).
7. *(Optional local CLI check inside a checkout)*:
   ```bash
   npm run validate:lesson -- <path/to/lesson.md> [--assets-dir <dir>] [--json]
   ```
   *(`--assets-dir` rejects symlinks and private repo source paths such as `data-local`, `.pi`, `.t3`, and `.workbench`.)*

> **Honesty reminder:** Passing schema/presentation validation confirms contract compliance only—not scientific approval, clinical accuracy, or publication clearance.

---

## 2. Hard Constraints & Parser Traps

- **Schema & lifecycle:** Frontmatter must set `schema: 2` (v1 is rejected) and should set `status: draft`. `Draft` is a curriculum review lifecycle marker, **never** a geometry/activity fidelity rating.
- **Source size limit:** Lesson Markdown must be non-empty and `<= 512 KiB` (`524288` UTF-8 bytes).
- **YAML strictness:** Exactly one leading YAML frontmatter block (`--- ... ---`). Strict unique keys; **no YAML aliases/anchors** (`&anchor` / `*alias`, `maxAliasCount: 0`). Quote any YAML string containing `: `, leading special characters (`@`, `#`, `[`, `{`, `!`, `*`, `&`), or trailing whitespace.
- **No raw HTML & safe URLs:** Raw HTML blocks/tags fail `markdown.raw-html`. Links and external visuals must use credential-free `https://` URLs (no `http:`, `javascript:`, `data:`, `user:pass@`, or `file:`); in-page `#fragment` links are allowed.
- **Visuals (two allowed forms):**
  - **External HTTPS:** Requires `id`, `type: image`, `src` (credential-free `https://`), `alt`, `caption`, `credit`, and `source` (credential-free `https://`). Optional `aspectRatio` (`> 0`). External hosts are disclosed before activation and fetched with `no-referrer` only after opening.
  - **Local companion asset:** Requires `id`, `type: image`, `asset: lessons/<slug>/<file>.(svg|png|webp|jpg|jpeg)` (lowercase `a-z0-9-` segments, no `..`), `alt`, `caption`, `credit`. Optional `source` (`https://`) and `aspectRatio` (`> 0`). Attach files in **Open lesson → Companion images** (memory-only; never persisted). Limits: **`<= 200 KiB`** (`204800` bytes) strict static UTF-8 SVG (no `<script>`, `on*`, `href`/`xlink:href`/`src`, external/`data:` URIs, or `<!DOCTYPE>`) or **`<= 750 KiB`** (`768000` bytes) PNG/WebP/JPG/JPEG. An unbundled and unattached `asset:` fails with `import.visual.unbundled-asset`.
- **Exact inline image matching:** Every Markdown image `![alt](url)` (or reference image) must match a frontmatter `visuals[]` entry **byte-for-byte** on both `alt` and URL (`visual.src` for HTTPS, or `asset:<visual.asset>` for local companion assets).
- **Complete `show` per scene:** Each `atlas-scene` declares its complete visible entity list (`show: [...]`). Scenes never inherit `show` from earlier scenes; `atlas-cue` adjusts its parent scene via `showAdd` and `showRemove`.
- **Mandatory `fidelity` completeness:** Every scene must declare at least one curated `fidelity` ID, and the declared set (for the scene and every cue) **must** cover:
  - Every visible entity's `fidelity` ID (from Section 5.3 below).
  - `fidelity.lesson-annotations` whenever `markers` is non-empty.
  - `fidelity.chronometric-cascade` whenever `cascade` is non-null.
  - `fidelity.lesson-demos` whenever the scene contains any `atlas-demo` block.
- **Hemisphere qualifiers (`:L` / `:R`) & `hemispheres.entities`:** Allowed **ONLY** on entities with `hemisphereMode: bilateral` (regions and association tracts). **Never** qualify `global` (`layer.swm`, `pathway.optic-radiation`) or `none` (`layer.cortex`, `layer.labels`, `pathway.anterior`) entities with `:L`/`:R` or list them in `hemispheres.entities`.
- **Custom `fibreFilter` selector scope:** `setA` / `setB` may use **ONLY** the **45 default endpoint-filterable Jülich regions** (Section 5.3) plus `endpoint.unknown` and `endpoint.ambiguous`. The **112 optional visualization-only Jülich regions** (Section 5.4) are NOT `fibreFilter`-eligible.
- **Coordinate spaces (critical!):**
  - `markers[].mni` and `markers[].pointsMni` use **MNI/ICBM RAS millimetres** `[R, A, S]` (`+R` right, `+A` anterior, `+S` superior).
  - `camera.position` and `camera.target` use **Three.js scene millimetres** under the single runtime transform `sceneFromMni`: `scene_x = mni_x`, `scene_y = mni_z - 5`, `scene_z = -(mni_y + 17.5)` (`+x` right, `+y` superior, **`+z` posterior**).
  - To capture an exact camera pose in production without debug hooks, use **Copy camera pose** (`#copy-camera-pose` under Atlas **Viewer controls → Camera**) and paste the emitted Schema v2 YAML.
- **Turntable & control policy:** `turntable.speedDegPerSec` (range `-20` to `20`) auto-zeroes when `controls.mode` is `explore`. It also pauses automatically on `prefers-reduced-motion: reduce`, user pointer drag (`turntableYielded`), camera transitions, or suspended/lost WebGL context.
- **Directives must be top-level:** `atlas-scene`, `atlas-cue`, `atlas-callout`, and `atlas-demo` fenced YAML blocks must appear at the Markdown root level (never nested inside blockquotes or lists). `atlas-cue` and `atlas-demo` must appear inside (after) an `atlas-scene`.
- **Honesty of representation (core project rule):**
  - **Anterior eye→chiasm→LGN** is schematic geometry with directed illustrative travel.
  - **Optic radiation** is LGN→V1 data-derived (left tracked, **right sagittally mirrored at runtime**) with directed stochastic refractory display firing.
  - **Named association tracts** are bilateral HCP-1065 samples (ICBM 2009a RAS+, no 2009a→2009c warp) with **modeled 50/50 direction** per accepted event; streamline order is **never** measured polarity.
  - **Short-range tractography contours** (`layer.swm`, legacy SWM) have **static tangent grain and zero-mean undirected vibration** with no net travel; historical whole-volume GM/WM selection does not certify U-fibre or superficial white-matter identity.
  - **Activity speeds/rates** (40 MNI mm/display-s at speed 70) are illustrative display scaling, never measured firing rates or axonal conduction velocities.

---

## 3. Schema v2 Directive Reference

Stable ID pattern: `^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*$`. Learning objective ID: single uppercase letter `^[A-Z]$` (reference in prose as `[LO: A]` or `[LO: A, B]`).

### 3.1 YAML Frontmatter

| Key | Required | Notes |
|---|---|---|
| `title` | yes | Non-empty lesson title string |
| `schema` | yes | Must be `2` |
| `id` | no | Stable ID |
| `status` | no | Only allowed value: `draft` (curriculum lifecycle, not scientific fidelity) |
| `summary` | no | Non-empty short description |
| `entryScene` | no | Scene ID shown before scrolling (excluded from progress numbering; at least one instructional scene must remain alongside `entryScene`, so a 1-scene lesson cannot set `entryScene` to its only scene) |
| `objectives` | no | 1–12 items: `{ id: "A", text: "..." }` (`text` ≤ 300 chars) |
| `glossary` | no | `{ use: [globalId...], terms: [{ id, term, aliases?, definition }] }` (≤ 64 effective terms; `term`/alias ≤ 80 chars; `definition` ≤ 600 chars) |
| `visuals` | no | Array of HTTPS (`id, type: image, src, alt, caption, credit, source, aspectRatio?`) or companion asset (`id, type: image, asset, alt, caption, credit, source?, aspectRatio?`) records |

### 3.2 `atlas-scene` (required, ≥ 1 top-level block)

| Key | Required | Type / Constraints |
|---|---|---|
| `id` | yes | Unique stable ID |
| `visual` | yes | `atlas` or a declared `visuals[].id` |
| `camera` | yes | Preset ID (Section 5.1) OR `{ position: [x,y,z], target: [x,y,z], transition?: { kind: instant\|ease, durationMs?: 0..30000 } }` (scene mm) |
| `show` | yes | Complete unique list of entity IDs (Sections 5.3–5.4) |
| `controls` | yes | `{ mode: guided \| look \| explore }` |
| `layout` | yes | `dominant` \| `split` \| `detail` |
| `fidelity` | yes* | Unique list of fidelity IDs (Section 5.6). *Required by import validator for every scene.* |
| `title`, `caption` | no | `title` non-empty; `caption` ≤ 280 chars |
| `legend` | no | `off` (default) \| `auto` \| array of 1–16 entity IDs |
| `hemispheres` | no | `{ global?: { L: bool, R: bool }, entities?: { "<bilateralId>": { L: bool, R: bool } } }` |
| `fibreFilter` | no | Preset ID (Section 5.5) OR `{ preset: id\|null, mode: all\|touches-any\|connects-within\|connects-between, setA: [...], setB: [...] }` (set `preset: null` for custom queries; a non-null `preset` must match its catalog `mode`, `setA`, and `setB` exactly; `all`: both empty; `touches-any`/`connects-within`: `setA` non-empty, `setB` empty; `connects-between`: both non-empty) |
| `cutaway` | no | Number `0..100` (`0` = full translucent cortex with automatic midsagittal clip in single-hemisphere views; `100` = cortical shell removed) |
| `tissueOpacity` | no | Number `0..1` (default `0.16`) |
| `playback` | no | `{ playing?: bool, speed?: 15..160, settled?: bool }` (default `{ true, 70, false }`) |
| `selection` | no | `{ selected?: id\|null, emphasized?: [id\|id:L\|id:R], subparts?: [...], strength?: 0..1 }` (`subparts` from Section 5.2) |
| `labels` | no | 0–8 items: `id` / `id:L` / `id:R` OR `{ target, text? }` (`text` ≤ 48 chars; target may be entity, inspectable, or scene marker ID) |
| `markers` | no | 0–6 items (MNI RAS mm; unique IDs not colliding with catalog IDs). Point: `{ id, kind: lesion\|locus\|landmark, label (≤64), mni: [R,A,S], radiusMm?: 3..24, note? (≤240) }`. Sulcus: `{ id, kind: sulcus, label, pointsMni: [[R,A,S], ...] (2–8 pts), note? }` |
| `cascade` | no | `null` OR `{ cycleMs: 1000..15000, speedNote? (≤64), stages: 2–8 items }` where each stage has `{ label (≤64), atMs: 0..2000 (non-decreasing), targets: 1–12 refs, bridges?: 0–8 refs }` |
| `turntable` | no | `{ speedDegPerSec: -20..20 }` (auto-zeroed in `explore` mode) |

### 3.3 `atlas-cue` (optional progressive step inside a scene)

Required: `id` (unique within parent scene), `label` (≤ 120 chars).
Optional overrides merged over the parent scene: `caption`, `legend`, `camera`, `showAdd`, `showRemove`, `hemispheres`, `fibreFilter`, `cutaway`, `tissueOpacity`, `playback`, `selection`, `labels`, `markers`, `cascade`, `visual`, `layout`, `turntable`, `fidelity`.
(`fidelity` in a cue is merged with parent scene fidelity; keep cue-added entities/markers/cascades covered.)

### 3.4 `atlas-callout` (optional learning prompt block)

| Key | Required | Constraints |
|---|---|---|
| `kind` | yes | `predict` \| `check` \| `transfer` \| `retrieval` \| `boundary` \| `note` |
| `title` | yes | 1–120 chars |
| `prompt` | yes | Non-empty Markdown (no raw HTML or unsafe URLs) |
| `objectives` | no | Unique array (≤ 12) of declared objective IDs (`A`–`Z`) |
| `answer` | no | Optional collapsible reveal Markdown |

### 3.5 `atlas-demo` (optional 2D interactive widget inside a scene)

Remember: **any** `atlas-demo` in a scene requires `fidelity.lesson-demos` in that scene's `fidelity` list. All four variants share `kind`, `title` (≤ 120 chars), `caption` (≤ 280 chars), and optional `prompt` (Markdown).

1. **`receptive-field`** — Center-surround retinal ganglion cell playground.
   - Required: `kind: receptive-field`, `title`, `caption`.
   - Optional: `prompt`, `defaultCellType` (`on-center` | `off-center`, default `on-center`).
2. **`visual-field-lesion`** — Interactive binocular scotoma/quadrant localizer.
   - Required: `kind: visual-field-lesion`, `title`, `caption`, `sites` (2–6 unique-ID items).
   - Each site: `id`, `label` (≤ 64), `syndrome` (≤ 96), `leftEyeLoss`, `rightEyeLoss`, `summary` (≤ 240), optional `cue` (must match a cue ID in the same scene).
   - Allowed loss patterns: `none`, `full`, `nasal`, `temporal`, `left-half`, `right-half`, `upper-left`, `upper-right`, `lower-left`, `lower-right`.
3. **`image-flip`** — Upright vs 180° inverted image comparison.
   - Required: `kind: image-flip`, `title`, `visual` (declared `visuals[].id`), `caption`.
   - Optional: `prompt`, `uprightLabel` (≤ 96), `invertedLabel` (≤ 96), `cueUpright` (cue ID in same scene), `cueInverted` (cue ID in same scene).
4. **`composite-face`** — Aligned vs offset top/bottom face halves comparison.
   - Required: `kind: composite-face`, `title`, `topVisual`, `bottomVisual` (declared `visuals[].id`), `caption`.
   - Optional: `prompt`, `alignedLabel` (≤ 96), `offsetLabel` (≤ 96).

---

## 4. Minimal Valid Lesson Template

Copy this skeleton to verify structure quickly (passes `validateLessonImport` as-is):

````markdown
---
id: minimal-example
title: "Minimal Visual Pathway Example"
status: draft
schema: 2
summary: "A minimal valid lesson template showing V1 and optic radiation."
objectives:
  - id: A
    text: "Identify the optic radiation carrying signals from LGN to V1."
glossary:
  use:
    - lgn
    - v1
    - optic-radiation
---

```atlas-scene
id: overview
title: "Retina to V1 Overview"
caption: "Schematic anterior optics with real-atlas LGN, optic radiation (R mirrored from L), and V1."
legend: auto
visual: atlas
camera: home
show:
  - layer.cortex
  - pathway.anterior
  - region.lgn
  - pathway.optic-radiation
  - region.v1
fidelity:
  - fidelity.cortex
  - fidelity.anterior-pathway
  - fidelity.julich-regions
  - fidelity.optic-radiation
controls:
  mode: look
layout: dominant
```

The retina converts light into neural signals. The LGN relays visual signals through the optic radiation to V1 [LO: A].
````

---

## 5. Complete Live Catalog Reference

All tables below are deterministically sorted and generated directly from the repository JSON catalogs.

### 5.1 Camera Presets (6)

Positions and targets are in **Three.js scene mm** (`scene_x = mni_x`, `scene_y = mni_z - 5`, `scene_z = -(mni_y + 17.5)`).

| ID | Position `[x, y, z]` | Target `[x, y, z]` |
|---|---|---|
| `anterior` | `[0, 30, -350]` | `[0, 0, 0]` |
| `dorsal` | `[0, 350, 0.01]` | `[0, 0, 0]` |
| `home` | `[210, 75, -195]` | `[0, 0, 0]` |
| `lateral` | `[300, 15, 0]` | `[0, 0, 0]` |
| `posterior` | `[0, 30, 350]` | `[0, 0, 0]` |
| `top` | `[0, 350, 0.01]` | `[0, 0, 0]` |

### 5.2 Anterior Subpart IDs (10)

Valid values for `selection.subparts` (targeting schematic segments of `pathway.anterior`).

`anterior.crossing`, `anterior.left-hemifield`, `anterior.left-nasal-to-right-lgn`, `anterior.left-temporal-to-left-lgn`, `anterior.optics`, `anterior.retina`, `anterior.right-hemifield`, `anterior.right-nasal-to-left-lgn`, `anterior.right-temporal-to-right-lgn`, `anterior.uncrossed`

### 5.3 Base Entities (58: 5 layers/pathways, 8 association tracts, 45 default endpoint-filterable Jülich regions)

Only the **45 `region.*` entities in this table** are eligible for custom `fibreFilter` queries. Only `bilateral` entities accept `:L`/`:R` qualifiers or `hemispheres.entities`.

| ID | Label | Hemisphere | Fidelity |
|---|---|---|---|
| `layer.cortex` | Cortical surface | `none` | `fidelity.cortex` |
| `layer.labels` | Labels | `none` | `fidelity.display-labels` |
| `layer.swm` | Short-range tractography contours | `global` | `fidelity.superficial-white-matter` |
| `pathway.anterior` | Anterior eye to LGN pathway | `none` | `fidelity.anterior-pathway` |
| `pathway.optic-radiation` | Optic radiation | `global` | `fidelity.optic-radiation` |
| `region.broca` | Broca 44 | `bilateral` | `fidelity.julich-regions` |
| `region.dlpfc` | DLPFC | `bilateral` | `fidelity.julich-regions` |
| `region.fg1` | FG1 | `bilateral` | `fidelity.julich-regions` |
| `region.fg2` | FG2 | `bilateral` | `fidelity.julich-regions` |
| `region.fg3` | FG3 | `bilateral` | `fidelity.julich-regions` |
| `region.fg4` | FG4 | `bilateral` | `fidelity.julich-regions` |
| `region.fp1` | Fp1 (pole) | `bilateral` | `fidelity.julich-regions` |
| `region.gap-fi` | Frontal (unparc.) | `bilateral` | `fidelity.julich-regions` |
| `region.gap-fii` | Frontal-II (unparc.) | `bilateral` | `fidelity.julich-regions` |
| `region.gap-fo` | Fronto-occipital (unparc.) | `bilateral` | `fidelity.julich-regions` |
| `region.gap-tp` | Temporo-parietal (unparc.) | `bilateral` | `fidelity.julich-regions` |
| `region.hip1` | hIP1 | `bilateral` | `fidelity.julich-regions` |
| `region.hip2` | hIP2 | `bilateral` | `fidelity.julich-regions` |
| `region.hip3` | hIP3 | `bilateral` | `fidelity.julich-regions` |
| `region.hip4` | hIP4 | `bilateral` | `fidelity.julich-regions` |
| `region.hip5` | hIP5 | `bilateral` | `fidelity.julich-regions` |
| `region.hip6` | hIP6 | `bilateral` | `fidelity.julich-regions` |
| `region.hip7` | hIP7 | `bilateral` | `fidelity.julich-regions` |
| `region.hip8` | hIP8 | `bilateral` | `fidelity.julich-regions` |
| `region.hpo1` | hPO1 | `bilateral` | `fidelity.julich-regions` |
| `region.lgn` | LGN | `bilateral` | `fidelity.julich-regions` |
| `region.loa` | LOC-a | `bilateral` | `fidelity.julich-regions` |
| `region.lop` | LOC-p | `bilateral` | `fidelity.julich-regions` |
| `region.mt` | MT/V5 | `bilateral` | `fidelity.julich-regions` |
| `region.ofc` | OFC | `bilateral` | `fidelity.julich-regions` |
| `region.op6` | Op6 (operc.) | `bilateral` | `fidelity.julich-regions` |
| `region.pcg6` | 6d1 (premotor) | `bilateral` | `fidelity.julich-regions` |
| `region.pf` | PF | `bilateral` | `fidelity.julich-regions` |
| `region.pfm` | PFm | `bilateral` | `fidelity.julich-regions` |
| `region.pft` | PFt | `bilateral` | `fidelity.julich-regions` |
| `region.pga` | PGa | `bilateral` | `fidelity.julich-regions` |
| `region.presma` | preSMA | `bilateral` | `fidelity.julich-regions` |
| `region.sfg8` | 8d1 (SFG) | `bilateral` | `fidelity.julich-regions` |
| `region.spl5l` | 5L | `bilateral` | `fidelity.julich-regions` |
| `region.spl5m` | 5M | `bilateral` | `fidelity.julich-regions` |
| `region.spl7a` | 7A | `bilateral` | `fidelity.julich-regions` |
| `region.spl7p` | 7P | `bilateral` | `fidelity.julich-regions` |
| `region.sts2` | STS2 | `bilateral` | `fidelity.julich-regions` |
| `region.v1` | V1 | `bilateral` | `fidelity.julich-regions` |
| `region.v2` | V2 | `bilateral` | `fidelity.julich-regions` |
| `region.v3a` | V3A | `bilateral` | `fidelity.julich-regions` |
| `region.v3d` | V3d | `bilateral` | `fidelity.julich-regions` |
| `region.v3v` | V3v | `bilateral` | `fidelity.julich-regions` |
| `region.v4v` | V4v | `bilateral` | `fidelity.julich-regions` |
| `region.v6` | V6 | `bilateral` | `fidelity.julich-regions` |
| `tract.af` | Arcuate | `bilateral` | `fidelity.association-tracts` |
| `tract.ifof` | IFOF | `bilateral` | `fidelity.association-tracts` |
| `tract.ilf` | ILF | `bilateral` | `fidelity.association-tracts` |
| `tract.mdlf` | MdLF | `bilateral` | `fidelity.association-tracts` |
| `tract.slf1` | SLF I | `bilateral` | `fidelity.association-tracts` |
| `tract.slf2` | SLF II | `bilateral` | `fidelity.association-tracts` |
| `tract.slf3` | SLF III | `bilateral` | `fidelity.association-tracts` |
| `tract.vof` | VOF | `bilateral` | `fidelity.association-tracts` |

### 5.4 Optional Visualization-Only Jülich Regions (112)

All 112 optional Jülich-Brain v3.0.3 regions below are `hemisphereMode: bilateral`, use `fidelity.julich-regions`, and may appear in `show`, `labels`, `selection`, `cascade`, and `hemispheres.entities`. **They are NOT `fibreFilter`-eligible** (endpoints whose unambiguous nearest MPM label is an optional region classify as `endpoint.unknown`; ties within the ambiguity margin classify as `endpoint.ambiguous`).

| ID | Label |
|---|---|
| `region.julich-001` | Area 45 (IFG) |
| `region.julich-003` | Area Fo1 (OFC) |
| `region.julich-004` | Area Fo2 (OFC) |
| `region.julich-005` | Area Fo3 (OFC) |
| `region.julich-011` | Area TE 1.0 (HESCHL) |
| `region.julich-012` | Area TE 2.1 (STG) |
| `region.julich-013` | Area TPJ (STG/SMG) |
| `region.julich-014` | Area TE 1.2 (HESCHL) |
| `region.julich-015` | Area TE 3 (STG) |
| `region.julich-016` | Area TE 1.1 (HESCHL) |
| `region.julich-017` | Area TE 2.2 (STG) |
| `region.julich-018` | Area 33 (ACC) |
| `region.julich-019` | Area s32 (sACC) |
| `region.julich-020` | Area p32 (pACC) |
| `region.julich-021` | Area Id2 (Insula) |
| `region.julich-022` | Area Id3 (Insula) |
| `region.julich-023` | CA2 (Hippocampus) |
| `region.julich-024` | CA3 (Hippocampus) |
| `region.julich-025` | Entorhinal Cortex |
| `region.julich-026` | DG (Hippocampus) |
| `region.julich-027` | CA1 (Hippocampus) |
| `region.julich-028` | HATA (Hippocampus) |
| `region.julich-029` | Area OP4 (POperc) |
| `region.julich-030` | Area OP1 (POperc) |
| `region.julich-031` | Area OP2 (POperc) |
| `region.julich-032` | Area OP3 (POperc) |
| `region.julich-035` | Area PGp (IPL) |
| `region.julich-038` | Area PFop (IPL) |
| `region.julich-040` | Area PFcm (IPL) |
| `region.julich-041` | Area Ig2 (Insula) |
| `region.julich-042` | Area Ig1 (Insula) |
| `region.julich-043` | Area Id1 (Insula) |
| `region.julich-048` | Area 4p (PreCG) |
| `region.julich-049` | Area 4a (PreCG) |
| `region.julich-050` | Area 1 (PostCG) |
| `region.julich-051` | Area 3a (PostCG) |
| `region.julich-052` | Area 3b (PostCG) |
| `region.julich-057` | Area 7PC (SPL) |
| `region.julich-060` | Area 7M (SPL) |
| `region.julich-061` | Area 5Ci (SPL) |
| `region.julich-062` | Area Id7 (Insula) |
| `region.julich-063` | Area s24 (sACC) |
| `region.julich-064` | Area 25 (sACC) |
| `region.julich-065` | SF (Amygdala) |
| `region.julich-066` | LB (Amygdala) |
| `region.julich-067` | Subiculum (Hippocampus) |
| `region.julich-070` | Area Fp2 (FPole) |
| `region.julich-072` | Fastigial Nucleus (Cerebellum) |
| `region.julich-073` | VTM (Amygdala) |
| `region.julich-074` | Area p24ab (pACC) |
| `region.julich-075` | Area p24c (pACC) |
| `region.julich-076` | MF (Amygdala) |
| `region.julich-077` | IF (Amygdala) |
| `region.julich-080` | Dorsal Dentate Nucleus (Cerebellum) |
| `region.julich-081` | Ventral Dentate Nucleus (Cerebellum) |
| `region.julich-082` | Area TeI (STG) |
| `region.julich-083` | Area TI (STG) |
| `region.julich-084` | Area IFS1 (IFS) |
| `region.julich-085` | Area IFS2 (IFS) |
| `region.julich-087` | Area IFS4 (IFS) |
| `region.julich-088` | Area IFJ1 (IFS,PreCS) |
| `region.julich-089` | Area IFJ2 (IFS,PreCS) |
| `region.julich-090` | Interposed Nucleus (Cerebellum) |
| `region.julich-091` | Area 2 (PostCS) |
| `region.julich-092` | Ch 4 (Basal Forebrain) |
| `region.julich-093` | Area STS1 (STS) |
| `region.julich-095` | Area Op8 (Frontal Operculum) |
| `region.julich-096` | Area Op9 (Frontal Operculum) |
| `region.julich-097` | Ch 123 (Basal Forebrain) |
| `region.julich-099` | Area 6d2 (PreCG) |
| `region.julich-100` | Area 6d3 (SFS) |
| `region.julich-101` | CM (Amygdala) |
| `region.julich-109` | Area 6mp (SMA, mesial SFG) |
| `region.julich-111` | HC-Transsubiculum (Hippocampus) |
| `region.julich-112` | Tuberculum (Basal Forebrain) |
| `region.julich-113` | Terminal islands (Basal Forebrain) |
| `region.julich-115` | Area Fo5 (OFC) |
| `region.julich-116` | Area Fo6 (OFC) |
| `region.julich-117` | Area Fo7 (OFC) |
| `region.julich-119` | Area 8d2 (SFG) |
| `region.julich-120` | Area 8v2 (MFG) |
| `region.julich-121` | Area 8v1 (MFG) |
| `region.julich-122` | Area Ig3 (Insula) |
| `region.julich-123` | Area Id4 (Insula) |
| `region.julich-124` | Area Id5 (Insula) |
| `region.julich-125` | Area Ia1 (Insula) |
| `region.julich-126` | Area Id6 (Insula) |
| `region.julich-127` | Area SFS1 (SFS) |
| `region.julich-128` | Area SFS2 (SFS) |
| `region.julich-129` | Area MFG1 (MFG) |
| `region.julich-130` | Area MFG2 (MFG) |
| `region.julich-131` | Area Op5 (Frontal Operculum) |
| `region.julich-133` | Area Op7 (Frontal Operculum) |
| `region.julich-134` | Area Ph1 (PhG) |
| `region.julich-135` | Area Ph2 (PhG) |
| `region.julich-136` | Area Ph3 (PhG) |
| `region.julich-137` | Area CoS1 (CoS) |
| `region.julich-138` | Medial Accumbens, ventral Striatum (Basal Ganglia) |
| `region.julich-139` | Fundus of Caudate Nucleus, ventral Striatum (Basal Ganglia) |
| `region.julich-140` | Fundus of Putamen, Ventral Striatum (Basal Ganglia) |
| `region.julich-141` | Lateral Accumbens, ventral Striatum (Basal Ganglia) |
| `region.julich-142` | VP, ventral Pallidum (Basal Ganglia) |
| `region.julich-144` | CGM (Metathalamus) |
| `region.julich-145` | STN (Subthalamus) |
| `region.julich-146` | Area Id9 (Insula) |
| `region.julich-147` | Area Ia3 (Insula) |
| `region.julich-148` | Area Ia2 (Insula) |
| `region.julich-149` | Area Id8 (Insula) |
| `region.julich-150` | Area Id10 (Insula) |
| `region.julich-151` | BST (Bed Nucleus) |
| `region.julich-156` | Frontal-to-Temporal-I (GapMap) |
| `region.julich-157` | Frontal-to-Temporal-II (GapMap) |

### 5.5 Fibre Filter Presets (4) & Special Selectors (2)

**Special selectors** (allowed in custom `fibreFilter.setA` / `setB` alongside the 45 default regions in Section 5.3):

| ID | Label | Description |
|---|---|---|
| `endpoint.ambiguous` | Ambiguous endpoint | Endpoints whose two nearest distinct MPM labels fall within the frozen ambiguity margin. |
| `endpoint.unknown` | Unknown endpoint | Endpoints outside the supported local MPM assignment or nearest to an atlas label outside the 45 endpoint-classified Jülich regions in the default atlas set (including the 112 visualization-only optional Jülich areas). |

**Presets** (pass preset ID directly to `fibreFilter:`):

| ID | Label | Mode | `setA` | `setB` |
|---|---|---|---|---|
| `fibre-filter.dorsal` | Dorsal visual stream | `touches-any` | `region.hip1`, `region.hip2`, `region.hip3`, `region.hip4`, `region.hip5`, `region.hip6`, `region.hip7`, `region.hip8`, `region.mt`, `region.spl5l`, `region.spl5m`, `region.spl7a`, `region.spl7p`, `region.v1`, `region.v2`, `region.v3a`, `region.v3d`, `region.v6` | — |
| `fibre-filter.extrastriate` | Early & extrastriate visual cortex | `touches-any` | `region.mt`, `region.v1`, `region.v2`, `region.v3a`, `region.v3d`, `region.v3v`, `region.v4v`, `region.v6` | — |
| `fibre-filter.integrated-stream` | Integrated ventral–dorsal streams | `connects-between` | `region.fg1`, `region.fg2`, `region.fg3`, `region.fg4`, `region.loa`, `region.lop`, `region.v3v`, `region.v4v` | `region.hip1`, `region.hip2`, `region.hip3`, `region.hip4`, `region.hip5`, `region.hip6`, `region.hip7`, `region.hip8`, `region.mt`, `region.spl5l`, `region.spl5m`, `region.spl7a`, `region.spl7p`, `region.v3a`, `region.v3d`, `region.v6` |
| `fibre-filter.ventral` | Ventral visual stream | `touches-any` | `region.fg1`, `region.fg2`, `region.fg3`, `region.fg4`, `region.loa`, `region.lop`, `region.v1`, `region.v2`, `region.v3v`, `region.v4v` | — |

### 5.6 Curated Fidelity Records (10)

Declare every required fidelity ID in each scene's `fidelity: [...]` list (and cover any cue additions).

| ID | Geometry | Activity | Summary |
|---|---|---|---|
| `fidelity.anterior-pathway` | schematic | illustrative, modeled; direction: directed | Hand-authored translucent schematic eye globes (cornea, iris, biconvex lens, split nasal/temporal hemiretina cups, fovea centralis, RNFL convergence arcs, nasal optic disc), translucent optic chiasm, optional optical inversion ray lines, and eye-to-chiasm-to-LGN teaching curves colored by visual hemifield; LGN endpoints align to mesh-vertex centroids derived from the Jülich MPM. Activity: Dots spaced by cumulative arc length travel along the schematic crossing and uncrossed neural strands (and optional anterior.optics visual-space rays through each lens nodal point) at the shared illustrative physical-distance display speed. |
| `fidelity.association-tracts` | data-derived, derived | illustrative, modeled; direction: modeled | Selected and resampled bilateral ICBM-2009a RAS+ streamlines from the HCP-1065 population tractography atlas, with unordered endpoints categorically assigned against the Jülich-Brain v3.0.3 maximum-probability map for optional filtering. Activity: Seeded refractory code-like events choose one of two endpoint directions and traverse cumulative MNI arc length at a common illustrative display speed. |
| `fidelity.chronometric-cascade` | display-only | illustrative; direction: modeled | Chronometric timing overlays modulate display illumination of visible atlas regions, fibre corridors, and schematic markers without adding geometry. Activity: Illustrative Gaussian stage-timing wave ordering author-declared millisecond stage latencies across visible targets and corridors; display slowdown is derived from cycle duration, latency span, and playback speed (or shown as order-only when stage latencies coincide). |
| `fidelity.cortex` | data-derived, derived | none; direction: none | A decimated marching-cubes shell derived from the TemplateFlow MNI152NLin2009cAsym brain mask. Activity: The cortical shell has no activity model. |
| `fidelity.display-labels` | display-only | none; direction: none | Text labels and viewer-authored stream groupings annotate other represented entities. Activity: Labels have no activity model. |
| `fidelity.julich-regions` | data-derived, derived | none; direction: none | Bilateral shells extracted and simplified from the Jülich-Brain v3.0.3 maximum-probability map. Activity: Region shells have no activity model. |
| `fidelity.lesson-annotations` | schematic | none; direction: none | Author-placed schematic markers, sulcal traces, or approximate clinical lesion zones positioned in MNI RAS millimetres under the shared runtime transform. Activity: Schematic lesson annotations have no activity model. |
| `fidelity.lesson-demos` | schematic | illustrative; direction: none | 2D interactive demonstration widgets rendered alongside lesson prose (stylized visual-field diagrams, center-surround receptive-field plots, or declared lesson images) without altering 3D atlas geometry. Activity: Stylized behavioral and physiological readouts (such as center-surround receptive-field response curves, relative firing meters, and deterministic synthetic spike rasters) constructed from fixed pedagogical parameters rather than recorded neural firing. |
| `fidelity.optic-radiation` | data-derived, derived, mirrored | illustrative, modeled; direction: directed | Left LGN-to-V1 streamlines tracked on the HCP-1065 nonlinear ICBM152-2009a FIB in decoded RAS+ millimetres; the displayed right side is mirrored at runtime. Activity: Directed LGN-to-V1 events use a stochastic refractory display model and cumulative-distance travel on the streamline contours. |
| `fidelity.superficial-white-matter` | data-derived, derived | illustrative, modeled; direction: undirected | Data-derived bilateral short-range tractography contours tracked on the HCP-1065 nonlinear ICBM152-2009a FIB. Historical seed/ribbon selection used whole-volume GM/WM maps from TemplateFlow 2009c. Unordered endpoint classes use the Jülich-Brain v3.0.3 maximum-probability map in decoded RAS+ millimetres. Activity: Independently phased bounded vibration moves around fixed contour homes with no assigned travel direction. |

### 5.7 Built-In Global Glossary Entries (3)

Reference by ID under frontmatter `glossary.use: [...]`.

| ID | Term | Aliases | Definition |
|---|---|---|---|
| `lgn` | LGN | lateral geniculate nucleus | Lateral geniculate nucleus: a visual relay in the thalamus. It receives signals from retinal ganglion cells and sends signals through the optic radiation to primary visual cortex. |
| `optic-radiation` | optic radiation | optic radiations | The bundle of nerve fibres carrying signals from the LGN to primary visual cortex on the same side of the brain. |
| `v1` | V1 | primary visual cortex | Primary visual cortex: a cortical area that receives visual input from the LGN and recombines those inputs into signals sent to other visual areas. |
