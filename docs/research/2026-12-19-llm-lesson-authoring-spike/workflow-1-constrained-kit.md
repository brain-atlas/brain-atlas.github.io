# Brain Atlas — Workflow 1 Constrained Lesson-Authoring Kit (Schema v2)

> **Status:** Research spike artifact (2026-12-19) — attach or paste this **single file** into any web LLM (ChatGPT, Claude, Gemini) or coding agent with **no repository checkout**. Everything in the catalog tables below is extracted directly from `public/data/*.json` and `src/lesson/glossary.json`.
>
> **Scope:** Zero code edits. Produce one valid Schema v2 Markdown lesson (`lesson.md`) that runs directly in the hosted viewer (`https://brain-atlas.github.io/`) or the standalone local binary via **Open lesson**.

---

## 1. Prompt Starter & User Loop

### Copy-paste prompt template

```text
Using the attached brain-atlas Workflow 1 kit, write a single complete Schema v2
Brain Atlas lesson as one Markdown document inside a downloadable/copyable file.

Topic: <e.g., How visual motion travels from V1 to MT/V5 and optic flow>
Audience: <e.g., advanced undergraduates with no neuroscience prerequisite>
Scene count: <e.g., 1 unnumbered entryScene + 4–6 teaching scenes>
Learning objectives: <3–5 observable objectives, IDs A..E>
Visual policy: <no external images — use 3D scenes, markers, cascades, and built-in demos only
               OR: only verified credential-free HTTPS URLs with src + source>
Status: draft
Scientific citations: Only include citations you are certain of; mark any unverified
reference with [VERIFY CITATION] so I can check it at the primary source.

Strict rules:
- Output ONLY valid Schema v2 Markdown (no raw HTML, no `asset:` paths, no YAML aliases).
- Use ONLY IDs from the attached catalog tables.
- Quote any YAML string containing `: `.
- Put every visible entity's fidelity ID in that scene's `fidelity` list, plus
  `fidelity.lesson-annotations` for `markers`, `fidelity.chronometric-cascade` for
  non-null `cascade`, and `fidelity.lesson-demos` for any `atlas-demo`.
- Compute `camera.position` and `camera.target` in Three.js scene mm using the
  `sceneFromMni` formula; keep `markers` in MNI RAS mm.
- Never use `:L`/`:R` on `global` or `none` entities (`layer.swm`,
  `pathway.optic-radiation`, `layer.cortex`, `layer.labels`, `pathway.anterior`).
- Restrict custom `fibreFilter` selectors to the 45 endpoint-filterable default regions
  plus `endpoint.unknown` / `endpoint.ambiguous`.
```

### End-to-end user loop (no repo checkout required)

1. Attach this file and send the filled-in prompt above to your LLM.
2. Open `https://brain-atlas.github.io/` (or run your local `./brain-atlas` standalone binary).
3. Click **Open lesson** in the header (on narrow viewports outside an active lesson: **Lessons → Open lesson Markdown**).
4. Paste the Markdown (or select the `.md` file) and click **Validate lesson**.
   - Local source stays memory-only (never uploaded, persisted, or sent anywhere). Reloading returns to Atlas Home and discards the local lesson.
5. If validation fails, copy the positioned diagnostics (`line:col code path: message`) verbatim back to the LLM and ask for targeted fixes. Repeat until **Validate lesson** succeeds.
6. Review the import preview (title, **Draft** badge, scene count, image count, external HTTPS hosts). Click **Open lesson** only after accepting any listed external image hosts.
7. Inspect visually:
   - Desktop wide layout (every scene, cue, marker, cascade, and demo).
   - Compact viewport (`<= 700 px` / ~`390×844`).
   - Reduced motion (`prefers-reduced-motion: reduce`).
   - No-WebGL fallback (`?no-webgl=1`) to verify prose, callouts, glossary, and figures remain readable.
8. Return to **Open lesson Markdown**, re-validate if edited, and click **Download lesson** to save `lesson.md` (UTF-8).

---

## 2. Hard Workflow 1 Constraints & Parser Traps

| Constraint | Exact rule & failure mode |
|---|---|
| **Schema & lifecycle** | Frontmatter MUST set `schema: 2`. `status` is optional and accepts **only** `status: draft` (values like `reviewed` or `published` fail schema validation). `status: draft` is curriculum lifecycle metadata, **not** scientific fidelity. |
| **Image trap (`asset:`)** | **Do NOT invent `asset: lessons/...` paths in Workflow 1.** `validateLessonImport` checks only path *syntax* (`src/lesson/https-formats.js`), not file existence — so a nonexistent `asset:` path passes validation cleanly and then **404s at runtime**. Use credential-free `https://` URLs with **both** `src` and `source` attribution (plus `alt`, `caption`, `credit`), OR omit external images and rely on 3D scenes, markers, cascades, and built-in demos (`receptive-field`, `visual-field-lesion`). |
| **Exact inline image `alt`** | Any inline Markdown image `![alt](url)` MUST match a frontmatter `visuals[]` entry's `url` **and** `alt` byte-for-byte (`src/lesson/parse-lesson.js`, `src/app/markdown-dom.js`). |
| **Size & Markdown safety** | Maximum source size is **512 KiB** (UTF-8 bytes). **NO raw HTML** (not even `<br>`, `<sub>`, `<sup>`, `<details>`). NO `javascript:`, `data:`, or credentialed URLs. Non-directive fenced code blocks stay inert text. |
| **Strict YAML** | Exactly one leading `--- ... ---` frontmatter block. **NO YAML aliases/anchors** (`&`/`*`), NO duplicate keys. **Quote any YAML string containing `: `** (colon followed by space). |
| **Complete `show` per scene** | Every `atlas-scene` defines a complete scene snapshot: omitted catalog entities are **hidden**. Include `layer.cortex` if you want the translucent cortical shell. |
| **Mandatory `fidelity` completeness** | Enforced by `src/ui/lesson-import.js`: every scene (and any cue that supplies its own non-empty `fidelity` list) MUST declare the `fidelity` ID of **every visible entity** in `show`, **PLUS**: `fidelity.lesson-annotations` when `markers` is non-empty, `fidelity.chronometric-cascade` when `cascade` is non-null, and `fidelity.lesson-demos` when the scene contains any `atlas-demo` block. |
| **Hemisphere mode rule** | `:L` / `:R` suffixes (in `selection.emphasized`, `labels`, `cascade`) and entries in `hemispheres.entities` are **ONLY** allowed on `bilateral` entities (all 157 Jülich regions and the 8 association tracts). **Never** use them on `global` (`layer.swm`, `pathway.optic-radiation`) or `none` (`layer.cortex`, `layer.labels`, `pathway.anterior`). |
| **Fibre-filter boundary** | Custom `fibreFilter.setA` / `setB` accept **only** the **45 endpoint-filterable default regions** (Table 5.6) plus `endpoint.unknown` and `endpoint.ambiguous`. Using any of the 112 optional Jülich regions (Table 5.7) in `fibreFilter` fails validation. |
| **Production camera pose** | The `window.__view` and `window.__lesson` hooks are stripped from production builds. Use the `sceneFromMni` formula in Section 4 to compute initial camera poses; refine visually in dev mode (`npm run dev`) only if you move to Workflow 2. |

---

## 3. Schema v2 Directive Reference

### 3.1 Frontmatter YAML (leading `--- ... ---`)

- **Required:** `title` (non-empty string), `schema: 2`.
- **Optional:**
  - `id`: lowercase hyphenated slug (`^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*$`).
  - `summary`: one-sentence description shown in import preview / drawer.
  - `status`: `draft` (only accepted value; omit to make no lifecycle claim).
  - `entryScene`: ID of one authored `atlas-scene` shown as the unnumbered entry view before scrolling.
  - `objectives`: 1..12 items, each `{ id: "A".."Z", text: string (1..300 chars) }`.
  - `glossary`: `{ use?: [globalIds (max 64)], terms?: [{ id, term, aliases?: [max 8], definition (max 600 chars) }] (max 64) }`. Spellings max 80 chars, no outer whitespace or control chars, no case-insensitive collisions.
  - `visuals`: array of external HTTPS image declarations (Workflow 1):
    - Required: `id`, `type: image`, `src` (credential-free `https://`), `alt`, `caption`, `credit`, `source` (credential-free `https://`).
    - Optional: `aspectRatio` (number `> 0`).

### 3.2 `atlas-scene` fence (complete scene state)

- **Required:** `id`, `visual` (`atlas` or declared visual ID), `camera`, `show` (unique entity IDs), `controls: { mode }`, `layout`.
- **Optional:**
  - `title`: display heading string.
  - `caption`: 1..280 chars (put view orientation and spatial keys here).
  - `legend`: `off` | `auto` | array of 1..16 unique entity IDs.
  - `camera`: preset ID string (Table 5.3) **OR** `{ position: [x,y,z], target: [x,y,z], transition?: { kind: "instant"|"ease", durationMs: 0..30000 } }` in **Three.js scene mm**.
  - `fidelity`: unique fidelity IDs (see mandatory completeness rule in Section 2).
  - `hemispheres`: `{ global?: { L: bool, R: bool }, entities?: { "<bilateralId>": { L: bool, R: bool } } }`.
  - `fibreFilter`: preset ID string (Table 5.5) **OR** `{ preset: string|null, mode, setA: [...], setB: [...] }`:
    - `mode: "all"` -> `setA: []`, `setB: []`
    - `mode: "touches-any"` or `"connects-within"` -> non-empty `setA`, empty `setB: []`
    - `mode: "connects-between"` -> non-empty `setA`, non-empty `setB` (unordered geometric membership)
    - If `preset` is non-null, `mode`/`setA`/`setB` must exactly match that preset's catalog definition.
  - `cutaway`: `0..100` (**`0` = full translucent cortex** with automatic midsagittal clipping when only one global hemisphere is visible; `100` = cortical shell removed).
  - `tissueOpacity`: `0..1` (typical range `0.11–0.16`).
  - `playback`: `{ playing?: bool, speed?: 15..160, settled?: bool }` (default `speed: 70` = 40 MNI mm/display s).
  - `selection`: `{ selected?: entityId|null, emphasized?: [entityOrHemiRef], subparts?: [anteriorSubpartId], strength?: 0..1 }`.
  - `labels`: 0..8 items, each either `entityOrHemiRef` or `{ target: entityOrHemiRef|inspectableId|markerId, text?: string (1..48 chars) }`. Keep to 2–4 concise labels (`<= 28` chars).
  - `markers`: 0..6 schematic overlays in **MNI RAS mm** (requires `fidelity.lesson-annotations`; IDs must not collide with catalog entities/inspectables):
    - Point markers (`lesion` | `locus` | `landmark`): `{ id, kind, label (1..64), mni: [x,y,z], radiusMm?: 3..24, note?: (1..240) }`.
    - Curve marker (`sulcus`): `{ id, kind: "sulcus", label (1..64), pointsMni: 2..8 [x,y,z] points, note?: (1..240) }`.
  - `cascade`: `null` OR `{ cycleMs: 1000..15000, speedNote?: (1..64), stages: 2..8 items }` (requires `fidelity.chronometric-cascade`):
    - Each stage: `{ label (1..64), atMs: 0..2000, targets: 1..12 unique refs, bridges?: 0..8 unique refs }`.
    - `atMs` values MUST be non-decreasing. Omit `speedNote` to use the runtime-computed slowdown label.
  - `turntable`: `{ speedDegPerSec: -20..20 }`. Normalized to `0` when `controls.mode === "explore"` (`src/lesson/scene-state.js`); runtime also pauses rotation on `prefers-reduced-motion`, pointer drag, active transitions, or suspended/lost WebGL (`src/main.js`). Reserve `3–5` deg/s for unannotated `entryScene` overviews; use `0` on labeled/detailed scenes.
  - `controls`: `{ mode: "guided" | "look" | "explore" }`.
  - `layout`: `"dominant"` | `"split"` | `"detail"` (prefer `dominant` for stable 3D framing).

### 3.3 `atlas-cue` fence (mid-scene progressive delta)

Place immediately *above* the paragraph that explains the visual transition. Inherits every omitted axis from its enclosing `atlas-scene` (**not** sequentially from the previous cue).
- **Required:** `id` (unique within scene), `label` (1..120 chars).
- **Optional:** `caption`, `legend`, `camera`, `showAdd`, `showRemove`, `hemispheres`, `fibreFilter`, `cutaway`, `tissueOpacity`, `playback`, `selection`, `labels`, `markers`, `cascade` (use `cascade: null` to clear an inherited wave), `visual`, `layout`, `turntable`, `fidelity`.

### 3.4 `atlas-callout` fence (glass pedagogical card)

- **Required:** `kind` (`predict` | `check` | `transfer` | `retrieval` | `boundary` | `note`), `title` (1..120 chars), `prompt` (Markdown body).
- **Optional:** `objectives` (array of LO letters, e.g. `[A, C]`), `answer` (collapsible Markdown explanation).

### 3.5 `atlas-demo` fence (CSP-safe interactive 2D widgets)

**All scenes containing any `atlas-demo` MUST include `fidelity.lesson-demos`.**

1. **`receptive-field`** (no external images required — works 100% offline in Workflow 1):
   - Required: `kind: receptive-field`, `title` (1..120), `caption` (1..280).
   - Optional: `prompt`, `defaultCellType` (`on-center` | `off-center`).
2. **`visual-field-lesion`** (no external images required — works 100% offline in Workflow 1):
   - Required: `kind: visual-field-lesion`, `title` (1..120), `caption` (1..280), `sites` (2..6 items).
   - Optional: `prompt`.
   - Each site: required `id`, `label` (1..64), `syndrome` (1..96), `leftEyeLoss`, `rightEyeLoss`, `summary` (1..240); optional `cue` (cue ID in same scene).
   - `leftEyeLoss` / `rightEyeLoss` enum: `none`, `full`, `nasal`, `temporal`, `left-half`, `right-half`, `upper-left`, `upper-right`, `lower-left`, `lower-right`.
3. **`image-flip`** (needs a declared frontmatter `visual`):
   - Required: `kind: image-flip`, `title`, `visual`, `caption`.
   - Optional: `prompt`, `uprightLabel` (1..96), `invertedLabel` (1..96), `cueUpright` (cue ID in same scene), `cueInverted` (cue ID in same scene).
4. **`composite-face`** (needs two declared frontmatter `visual` IDs):
   - Required: `kind: composite-face`, `title`, `topVisual`, `bottomVisual`, `caption`.
   - Optional: `prompt`, `alignedLabel` (1..96), `offsetLabel` (1..96).

### 3.6 Inline Learning Objective References

Cite objectives anywhere in prose, lists, or callout bodies as `[LO: A]` or `[LO: A, B]`. Every cited letter must exist in frontmatter `objectives`.

---

## 4. Coordinate & Camera Framing Math

The viewer uses **one** runtime transform (`sceneFromMni` in `src/main.js:135-140`): a proper −90° rotation about the R axis (determinant +1, preserving left/right and chirality) plus recentering by `MNI_CENTER = (0, -17.5, 5)` with `MNI_SCALE = 1.0`:

| Field | Frame | Axes |
|---|---|---|
| `markers[].mni`, `markers[].pointsMni` | **MNI/ICBM RAS mm** | `+x` = Right, `+y` = Anterior, `+z` = Superior |
| `camera.position`, `camera.target` | **Three.js scene mm** | `+x` = Right, `+y` = Superior, `+z` = Posterior (`-z` = Anterior) |

```text
scene_x =  mni_x
scene_y =  mni_z - 5
scene_z = -(mni_y + 17.5)
```

Inverse (scene -> MNI): `mni_x = scene_x`, `mni_y = -scene_z - 17.5`, `mni_z = scene_y + 5`.

### Worked camera-framing example: Right MT/V5 (`region.mt:R`)

1. Look up Right MT/V5 MNI centroid in Table 5.6: `[49.1, -65.9, 3.8]`.
2. Convert to scene mm:
   - `scene_x = 49.1`
   - `scene_y = 3.8 - 5 = -1.2`
   - `scene_z = -(-65.9 + 17.5) = 48.4`
   - So `camera.target: [49.1, -1.2, 48.4]` (or midpoint with co-taught areas like Right V1 `[14.3, -3.5, 62.8]` -> `[32, -2, 56]`).
3. Choose an **oblique** camera offset 120–240 mm away so depth separates overlapping structures:
   - Right-posterolateral-slightly-superior: add `[+150, +35, +95]` -> `position: [182, 33, 151]`.
4. Framing checklist:
   - Separate **teaching geometry** (fit bounds to these) from **context geometry** (cortex shell, broad SWM cloud).
   - Keep source, path, and destination simultaneously in frame whenever animation teaches directed travel.
   - Pair every displayed tract with both endpoint regions (or explicit `locus` markers + `fidelity.lesson-annotations`), or narrow with `fibreFilter` so no streamlines dangle in empty space.
   - Use `cutaway: 0` + `hemispheres.global: { L: false, R: true }` for clean single-hemisphere views (cortex clips automatically at the midsagittal plane).
   - Keep `turntable.speedDegPerSec: 0` on labeled/detailed scenes.

---

## 5. Verified Compact Catalog Tables

*Generated programmatically from `public/data/entities.json`, `public/data/julich_regions.json`, `public/data/regions.json`, `public/data/fibre_filter_presets.json`, `public/data/fidelity.json`, and `src/lesson/glossary.json`.*

### 5.1 Layers & Pathways (5)

| Entity ID | Type | Label | Hemisphere mode | Fidelity ID |
|---|---|---|---|---|
| `layer.cortex` | layer | Cortical surface | `none` | `fidelity.cortex` |
| `layer.labels` | layer | Labels | `none` | `fidelity.display-labels` |
| `layer.swm` | layer | Short-range tractography contours | `global` | `fidelity.superficial-white-matter` |
| `pathway.anterior` | pathway | Anterior eye to LGN pathway | `none` | `fidelity.anterior-pathway` |
| `pathway.optic-radiation` | pathway | Optic radiation | `global` | `fidelity.optic-radiation` |

### 5.2 Association Tracts (8, bilateral — modeled 50/50 direction)

| Entity ID | Label | Hemisphere mode | Fidelity ID |
|---|---|---|---|
| `tract.ilf` | ILF | `bilateral` | `fidelity.association-tracts` |
| `tract.ifof` | IFOF | `bilateral` | `fidelity.association-tracts` |
| `tract.slf1` | SLF I | `bilateral` | `fidelity.association-tracts` |
| `tract.slf2` | SLF II | `bilateral` | `fidelity.association-tracts` |
| `tract.slf3` | SLF III | `bilateral` | `fidelity.association-tracts` |
| `tract.vof` | VOF | `bilateral` | `fidelity.association-tracts` |
| `tract.af` | Arcuate | `bilateral` | `fidelity.association-tracts` |
| `tract.mdlf` | MdLF | `bilateral` | `fidelity.association-tracts` |

### 5.3 Camera Presets (6, Three.js scene mm)

| Preset ID | Position | Target |
|---|---|---|
| `anterior` | [0, 30, -350] | [0, 0, 0] |
| `dorsal` | [0, 350, 0] | [0, 0, 0] |
| `home` | [210, 75, -195] | [0, 0, 0] |
| `lateral` | [300, 15, 0] | [0, 0, 0] |
| `posterior` | [0, 30, 350] | [0, 0, 0] |
| `top` | [0, 350, 0] | [0, 0, 0] |

### 5.4 Anterior Subparts (`selection.subparts`, requires `pathway.anterior`)

`anterior.optics`, `anterior.retina`, `anterior.crossing`, `anterior.uncrossed`, `anterior.left-hemifield`, `anterior.right-hemifield`, `anterior.right-nasal-to-left-lgn`, `anterior.left-temporal-to-left-lgn`, `anterior.left-nasal-to-right-lgn`, `anterior.right-temporal-to-right-lgn`

### 5.5 Fidelity Records (10), Global Glossary (3), Fibre Filter Presets (4) & Special Selectors (2)

**Fidelity IDs:**

| Fidelity ID | Geometry status | Activity status (direction) | Summary |
|---|---|---|---|
| `fidelity.cortex` | data-derived, derived | none (none) | A decimated marching-cubes shell derived from the TemplateFlow MNI152NLin2009cAsym brain mask. |
| `fidelity.julich-regions` | data-derived, derived | none (none) | Bilateral shells extracted and simplified from the Jülich-Brain v3.0.3 maximum-probability map. |
| `fidelity.anterior-pathway` | schematic | modeled, illustrative (directed) | Hand-authored translucent schematic eye globes (cornea, iris, biconvex lens, split nasal/temporal hemiretina cups, fovea centralis, RNFL convergence arcs, nasal optic disc), translucent optic chiasm, optional optical inversion ray lines, and eye-to-chiasm-to-LGN teaching curves colored by visual hemifield; LGN endpoints align to mesh-vertex centroids derived from the Jülich MPM. |
| `fidelity.optic-radiation` | data-derived, derived, mirrored | modeled, illustrative (directed) | Left LGN-to-V1 streamlines tracked on the HCP-1065 nonlinear ICBM152-2009a FIB in decoded RAS+ millimetres; the displayed right side is mirrored at runtime. |
| `fidelity.association-tracts` | data-derived, derived | modeled, illustrative (modeled) | Selected and resampled bilateral ICBM-2009a RAS+ streamlines from the HCP-1065 population tractography atlas, with unordered endpoints categorically assigned against the Jülich-Brain v3.0.3 maximum-probability map for optional filtering. |
| `fidelity.superficial-white-matter` | data-derived, derived | modeled, illustrative (undirected) | Data-derived bilateral short-range tractography contours tracked on the HCP-1065 nonlinear ICBM152-2009a FIB. Historical seed/ribbon selection used whole-volume GM/WM maps from TemplateFlow 2009c. Unordered endpoint classes use the Jülich-Brain v3.0.3 maximum-probability map in decoded RAS+ millimetres. |
| `fidelity.display-labels` | display-only | none (none) | Text labels and viewer-authored stream groupings annotate other represented entities. |
| `fidelity.lesson-annotations` | schematic | none (none) | Author-placed schematic markers, sulcal traces, or approximate clinical lesion zones positioned in MNI RAS millimetres under the shared runtime transform. |
| `fidelity.chronometric-cascade` | display-only | illustrative (modeled) | Chronometric timing overlays modulate display illumination of visible atlas regions, fibre corridors, and schematic markers without adding geometry. |
| `fidelity.lesson-demos` | schematic | illustrative (none) | 2D interactive demonstration widgets rendered alongside lesson prose (stylized visual-field diagrams, center-surround receptive-field plots, or declared lesson images) without altering 3D atlas geometry. |

**Global glossary IDs (`glossary.use`):**

| ID | Term | Aliases | Definition |
|---|---|---|---|
| `lgn` | LGN | lateral geniculate nucleus | Lateral geniculate nucleus: a visual relay in the thalamus. It receives signals from retinal ganglion cells and sends signals through the optic radiation to primary visual cortex. |
| `v1` | V1 | primary visual cortex | Primary visual cortex: a cortical area that receives visual input from the LGN and recombines those inputs into signals sent to other visual areas. |
| `optic-radiation` | optic radiation | optic radiations | The bundle of nerve fibres carrying signals from the LGN to primary visual cortex on the same side of the brain. |

**Special endpoint selectors (for custom `fibreFilter`):**

| Selector ID | Label | Description |
|---|---|---|
| `endpoint.unknown` | Unknown endpoint | Endpoints outside the supported local MPM assignment or nearest to an atlas label outside the 45 endpoint-classified Jülich regions in the default atlas set (including the 112 visualization-only optional Jülich areas). |
| `endpoint.ambiguous` | Ambiguous endpoint | Endpoints whose two nearest distinct MPM labels fall within the frozen ambiguity margin. |

**Fibre filter presets (`fibreFilter: <preset-id>`):**

| Preset ID | Label | Mode | `setA` | `setB` |
|---|---|---|---|---|
| `fibre-filter.extrastriate` | Early & extrastriate visual cortex | `touches-any` | `region.v1`, `region.v2`, `region.v3v`, `region.v3d`, `region.v4v`, `region.v3a`, `region.v6`, `region.mt` | — |
| `fibre-filter.ventral` | Ventral visual stream | `touches-any` | `region.v1`, `region.v2`, `region.v3v`, `region.v4v`, `region.loa`, `region.lop`, `region.fg1`, `region.fg2`, `region.fg3`, `region.fg4` | — |
| `fibre-filter.dorsal` | Dorsal visual stream | `touches-any` | `region.v1`, `region.v2`, `region.v3d`, `region.v3a`, `region.v6`, `region.mt`, `region.hip1`, `region.hip2`, `region.hip3`, `region.hip4`, `region.hip5`, `region.hip6`, `region.hip7`, `region.hip8`, `region.spl7a`, `region.spl7p`, `region.spl5l`, `region.spl5m` | — |
| `fibre-filter.integrated-stream` | Integrated ventral–dorsal streams | `connects-between` | `region.v3v`, `region.v4v`, `region.loa`, `region.lop`, `region.fg1`, `region.fg2`, `region.fg3`, `region.fg4` | `region.v3d`, `region.v3a`, `region.v6`, `region.mt`, `region.hip1`, `region.hip2`, `region.hip3`, `region.hip4`, `region.hip5`, `region.hip6`, `region.hip7`, `region.hip8`, `region.spl7a`, `region.spl7p`, `region.spl5l`, `region.spl5m` |

### 5.6 Default 45 Jülich Regions — **endpoint-filterable** (bilateral, `fidelity.julich-regions`)

All 45 rows below may be used in `show`, `selection`, `labels`, `cascade`, **AND** custom `fibreFilter.setA`/`setB`. Centroids are MNI/ICBM RAS mm.

| Entity ID | Label | Atlas ID | Stream | L MNI centroid | R MNI centroid |
|---|---|---|---|---|---|
| `region.lgn` | LGN | `CGL` | subcortical | [-23.7, -24.3, -7.9] | [23.6, -22.5, -7.7] |
| `region.v1` | V1 | `hOc1` | early | [-9.4, -83.8, 1.9] | [14.3, -80.3, 1.5] |
| `region.v2` | V2 | `hOc2` | early | [-10.1, -87.7, 4] | [15.4, -85.8, 3.2] |
| `region.v3v` | V3v | `hOc3v` | early | [-20.9, -85.9, -8.7] | [25.2, -82.6, -8.9] |
| `region.v3d` | V3d | `hOc3d` | early | [-14.4, -91.5, 21.5] | [14.9, -87.1, 23.6] |
| `region.v4v` | V4v | `hOc4v` | ventral | [-26.7, -79.1, -12.1] | [32.6, -77.6, -11.5] |
| `region.loa` | LOC-a | `hOc4la` | ventral | [-45, -79.2, 0] | [48.1, -74.6, -0.9] |
| `region.lop` | LOC-p | `hOc4lp` | ventral | [-34.1, -89.2, 6.8] | [36.8, -86.6, 6.8] |
| `region.fg1` | FG1 | `FG1` | ventral | [-30, -69.2, -10.9] | [33.1, -65.9, -10.6] |
| `region.fg2` | FG2 | `FG2` | ventral | [-42.6, -67.2, -15.9] | [42.7, -63.4, -17] |
| `region.fg3` | FG3 | `FG3` | ventral | [-30.9, -46.6, -15.7] | [31.7, -46.3, -15.5] |
| `region.fg4` | FG4 | `FG4` | ventral | [-43.2, -47.8, -19.5] | [43.2, -45.2, -21.5] |
| `region.v3a` | V3A | `hOc4d` | dorsal | [-17.8, -88.3, 25.9] | [20.3, -86.6, 26] |
| `region.v6` | V6 | `hOc6` | dorsal | [-17.3, -72.2, 15.4] | [18.3, -68.5, 18.2] |
| `region.mt` | MT/V5 | `hOc5` | dorsal | [-42.3, -73.9, 0.8] | [49.1, -65.9, 3.8] |
| `region.hip1` | hIP1 | `hIP1` | dorsal | [-36.6, -50.4, 41] | [38.2, -48.1, 40.8] |
| `region.hip2` | hIP2 | `hIP2` | dorsal | [-45.6, -42.2, 43.9] | [44.7, -37.9, 45.9] |
| `region.hip3` | hIP3 | `hIP3` | dorsal | [-31, -50.3, 46.6] | [33.8, -49.5, 50.5] |
| `region.hip4` | hIP4 | `hIP4` | dorsal | [-31.4, -80.5, 24.4] | [37.8, -75.2, 22.6] |
| `region.hip5` | hIP5 | `hIP5` | dorsal | [-28.9, -73.5, 36.6] | [34, -68.7, 34.7] |
| `region.hip6` | hIP6 | `hIP6` | dorsal | [-31.4, -66.4, 46.3] | [36.9, -61.8, 46] |
| `region.hip7` | hIP7 | `hIP7` | dorsal | [-23.6, -80.2, 30] | [30.6, -78, 27.1] |
| `region.hip8` | hIP8 | `hIP8` | dorsal | [-18.8, -73.5, 42.9] | [26.2, -70.4, 41] |
| `region.spl7a` | 7A | `7A` | dorsal | [-20, -59.4, 62.1] | [22.9, -59.6, 60.7] |
| `region.spl7p` | 7P | `7P` | dorsal | [-8.4, -75.6, 51.9] | [14.7, -72.5, 55.3] |
| `region.spl5l` | 5L | `5L` | dorsal | [-17.4, -43.8, 66.8] | [14.4, -47.4, 68.4] |
| `region.spl5m` | 5M | `5M` | dorsal | [-6.9, -40.7, 56.5] | [7.1, -42.6, 58.8] |
| `region.sts2` | STS2 | `STS2` | temporal | [-57.2, -9.6, -14.7] | [58, -9.3, -14.9] |
| `region.pf` | PF | `PF` | parietal | [-59.5, -37.6, 40.8] | [62.9, -31.1, 32.4] |
| `region.pft` | PFt | `PFt` | parietal | [-55.1, -26.6, 39.2] | [54.9, -22.3, 41] |
| `region.pfm` | PFm | `PFm` | parietal | [-54, -53.2, 41.5] | [56.3, -42.5, 40.8] |
| `region.pga` | PGa | `PGa` | parietal | [-47.6, -61.8, 42.3] | [54.7, -53.4, 35.1] |
| `region.hpo1` | hPO1 | `hPO1` | parietal | [-16.7, -82.4, 36.5] | [22.8, -81.9, 37.2] |
| `region.ofc` | OFC | `Fo4` | frontal | [-28.9, 53, -14.7] | [33, 54.5, -15.6] |
| `region.presma` | preSMA | `6ma` | frontal | [-4.1, 5.6, 57.8] | [5.2, 4.2, 58] |
| `region.dlpfc` | DLPFC | `IFS3` | frontal | [-40.7, 19.6, 28.6] | [37.5, 21.7, 31] |
| `region.broca` | Broca 44 | `44` | frontal | [-52.3, 11.5, 16.4] | [55.3, 14.7, 15.2] |
| `region.fp1` | Fp1 (pole) | `Fp1` | frontal | [-17.6, 64.5, -2.3] | [16.7, 65.4, -1.8] |
| `region.sfg8` | 8d1 (SFG) | `8d1` | frontal | [-14.9, 24.8, 60.3] | [15.2, 26.5, 60.1] |
| `region.op6` | Op6 (operc.) | `Op6` | frontal | [-51.5, 4.4, 5.2] | [53.7, 6.9, 3.8] |
| `region.pcg6` | 6d1 (premotor) | `6d1` | frontal | [-19.8, -13, 67.8] | [20.7, -11.8, 66.2] |
| `region.gap-fi` | Frontal (unparc.) | `Frontal-I` | — | — | — |
| `region.gap-fii` | Frontal-II (unparc.) | `Frontal-II` | — | — | — |
| `region.gap-fo` | Fronto-occipital (unparc.) | `Frontal-to-Occipital` | — | — | — |
| `region.gap-tp` | Temporo-parietal (unparc.) | `Temporal-to-Parietal` | — | — | — |

### 5.7 Optional 112 Jülich Regions — **visualization-only (NOT endpoint-filterable)** (bilateral, `fidelity.julich-regions`)

All 112 rows below may be used in `show`, `selection`, `labels`, and `cascade` (loaded lazily per hemisphere). They **cannot** be used in `fibreFilter.setA`/`setB`. Centroids are MNI/ICBM RAS mm.

| Entity ID | Name | Atlas ID | Parent | L MNI centroid | R MNI centroid |
|---|---|---|---|---|---|
| `region.julich-001` | Area 45 (IFG) | `Area-45` | inferior frontal gyrus | [-53.8, 26.8, 12.8] | [53.3, 28, 12.8] |
| `region.julich-003` | Area Fo1 (OFC) | `Area-Fo1` | medial orbitofrontal cortex | [-8.1, 42.1, -25] | [7.3, 42.7, -24.4] |
| `region.julich-004` | Area Fo2 (OFC) | `Area-Fo2` | medial orbitofrontal cortex | [-8.8, 21.9, -22.2] | [7.5, 22, -22.3] |
| `region.julich-005` | Area Fo3 (OFC) | `Area-Fo3` | medial orbitofrontal cortex | [-23.1, 33.1, -21.4] | [21.8, 34.6, -21] |
| `region.julich-011` | Area TE 1.0 (HESCHL) | `Area-TE-1.0` | Heschl's gyrus | [-47.3, -19, 8.6] | [50.3, -12.1, 5.6] |
| `region.julich-012` | Area TE 2.1 (STG) | `Area-TE-2.1` | superior temporal gyrus | [-54.3, -17.2, 5.5] | [56.8, -10.5, 1.4] |
| `region.julich-013` | Area TPJ (STG/SMG) | `Area-TPJ` | temporo-parietal junction | [-60.2, -39.7, 17.4] | [61.6, -29.3, 15.8] |
| `region.julich-014` | Area TE 1.2 (HESCHL) | `Area-TE-1.2` | Heschl's gyrus | [-51.9, -4.7, 2.2] | [53.8, -1.3, -0.6] |
| `region.julich-015` | Area TE 3 (STG) | `Area-TE-3` | superior temporal gyrus | [-63.6, -10.6, 0.8] | [64.3, -8.9, -0.6] |
| `region.julich-016` | Area TE 1.1 (HESCHL) | `Area-TE-1.1` | Heschl's gyrus | [-38.9, -28.4, 11.7] | [40.5, -24.7, 11.4] |
| `region.julich-017` | Area TE 2.2 (STG) | `Area-TE-2.2` | superior temporal gyrus | [-53.1, -30.9, 10.1] | [53.8, -23.3, 10.6] |
| `region.julich-018` | Area 33 (ACC) | `Area-33` | cingulate gyrus, frontal part | [-4.5, 18, 14.9] | [4.4, 20.8, 14.3] |
| `region.julich-019` | Area s32 (sACC) | `Area-s32` | cingulate gyrus, frontal part | [-6.6, 35.5, -15.3] | [3.4, 34.9, -15.8] |
| `region.julich-020` | Area p32 (pACC) | `Area-p32` | cingulate gyrus, frontal part | [-7.5, 49.9, 9.3] | [7.3, 49.8, 8.9] |
| `region.julich-021` | Area Id2 (Insula) | `Area-Id2` | dysgranular insula | [-41, -12, 5.4] | [42, -10, 3.9] |
| `region.julich-022` | Area Id3 (Insula) | `Area-Id3` | dysgranular insula | [-40.6, -9.2, -8.2] | [40, -6.2, -9.2] |
| `region.julich-023` | CA2 (Hippocampus) | `CA2` | hippocampal formation | [-24, -24.8, -8.8] | [27.6, -25.4, -7.5] |
| `region.julich-024` | CA3 (Hippocampus) | `CA3` | hippocampal formation | [-21, -29.8, -3.4] | [22.6, -27.8, -3.7] |
| `region.julich-025` | Entorhinal Cortex | `Entorhinal-Cortex` | hippocampal formation | [-22.8, -11.4, -31.5] | [21.1, -7.2, -32.8] |
| `region.julich-026` | DG (Hippocampus) | `DG` | hippocampal formation | [-26.2, -27.9, -9.9] | [26.9, -25.2, -11.3] |
| `region.julich-027` | CA1 (Hippocampus) | `CA1` | hippocampal formation | [-27.5, -27.7, -13.1] | [28.5, -25.3, -12.7] |
| `region.julich-028` | HATA (Hippocampus) | `HATA` | hippocampal formation | [-13.7, -12.1, -19.5] | [13.3, -10.6, -18.8] |
| `region.julich-029` | Area OP4 (POperc) | `Area-OP4` | parietal operculum | [-59.8, -11, 17.2] | [61.6, -6.9, 13.5] |
| `region.julich-030` | Area OP1 (POperc) | `Area-OP1` | parietal operculum | [-51.8, -23.3, 18.8] | [52.9, -17.8, 18.7] |
| `region.julich-031` | Area OP2 (POperc) | `Area-OP2` | parietal operculum | [-35.2, -23.9, 19.6] | [35.2, -21, 19.2] |
| `region.julich-032` | Area OP3 (POperc) | `Area-OP3` | parietal operculum | [-41.1, -12.9, 18.4] | [41.4, -9.3, 18.6] |
| `region.julich-035` | Area PGp (IPL) | `Area-PGp` | inferior parietal lobule | [-43.6, -74.5, 32] | [47.1, -68.9, 34.9] |
| `region.julich-038` | Area PFop (IPL) | `Area-PFop` | inferior parietal lobule | [-60.1, -24.8, 26.2] | [58, -18.4, 27] |
| `region.julich-040` | Area PFcm (IPL) | `Area-PFcm` | inferior parietal lobule | [-51.6, -37.7, 24.1] | [52, -29, 25.8] |
| `region.julich-041` | Area Ig2 (Insula) | `Area-Ig2` | granular insula | [-37.4, -19, 6] | [38, -16.4, 5.9] |
| `region.julich-042` | Area Ig1 (Insula) | `Area-Ig1` | granular insula | [-33.8, -25.6, 8.8] | [34.3, -23.7, 9.3] |
| `region.julich-043` | Area Id1 (Insula) | `Area-Id1` | dysgranular insula | [-40.8, -19.6, -4.8] | [39.4, -17.1, -4.9] |
| `region.julich-048` | Area 4p (PreCG) | `Area-4p` | precentral gyrus | [-32.9, -21.5, 50.2] | [34.1, -18.3, 48.7] |
| `region.julich-049` | Area 4a (PreCG) | `Area-4a` | precentral gyrus | [-20, -24.2, 65.8] | [20.4, -24.5, 64.5] |
| `region.julich-050` | Area 1 (PostCG) | `Area-1` | postcentral gyrus | [-44.1, -25.5, 59.2] | [48.1, -20.8, 54] |
| `region.julich-051` | Area 3a (PostCG) | `Area-3a` | postcentral gyrus | [-32.3, -24.5, 44.6] | [34.4, -20.2, 40.8] |
| `region.julich-052` | Area 3b (PostCG) | `Area-3b` | postcentral gyrus | [-37.7, -23.4, 51.1] | [38.3, -21.6, 49.6] |
| `region.julich-057` | Area 7PC (SPL) | `Area-7PC` | superior parietal lobule | [-35, -46.3, 62] | [32.1, -42.4, 58.6] |
| `region.julich-060` | Area 7M (SPL) | `Area-7M` | superior parietal lobule | [-2, -77.2, 37.4] | [2.8, -75.8, 39.5] |
| `region.julich-061` | Area 5Ci (SPL) | `Area-5Ci` | superior parietal lobule | [-15.5, -34.6, 43] | [12.7, -36.1, 47.1] |
| `region.julich-062` | Area Id7 (Insula) | `Area-Id7` | dysgranular insula | [-31.3, 24.1, 5.5] | [33.1, 27.9, 3.1] |
| `region.julich-063` | Area s24 (sACC) | `Area-s24` | cingulate gyrus, frontal part | [-4, 25.1, -11.4] | [3, 25.4, -10.1] |
| `region.julich-064` | Area 25 (sACC) | `Area-25` | cingulate gyrus, frontal part | [-4.3, 13.3, -11.3] | [2.5, 12.8, -11.8] |
| `region.julich-065` | SF (Amygdala) | `SF` | amygdaloid groups | [-16.5, -2.3, -20.4] | [17.6, -0.3, -20.4] |
| `region.julich-066` | LB (Amygdala) | `LB` | amygdaloid groups | [-25.2, -3.8, -23.6] | [24.8, -2.2, -23.9] |
| `region.julich-067` | Subiculum (Hippocampus) | `Subiculum` | hippocampal formation | [-19.8, -26.1, -16.5] | [21.5, -22.2, -18] |
| `region.julich-070` | Area Fp2 (FPole) | `Area-Fp2` | frontal pole | [-5.8, 58.8, -4.6] | [4.5, 60, -4.8] |
| `region.julich-072` | Fastigial Nucleus (Cerebellum) | `Fastigial-Nucleus` | fastigial nucleus | [-4.4, -54.1, -30.3] | [1.5, -54.3, -29.9] |
| `region.julich-073` | VTM (Amygdala) | `VTM` | fiber masses | [-24.4, -10.4, -15.8] | [23, -9.1, -18.3] |
| `region.julich-074` | Area p24ab (pACC) | `Area-p24ab` | cingulate gyrus, frontal part | [-3.1, 39.1, 4.9] | [3.7, 37.8, 9.4] |
| `region.julich-075` | Area p24c (pACC) | `Area-p24c` | cingulate gyrus, frontal part | [-10, 42, 10.1] | [9.5, 42.7, 9.7] |
| `region.julich-076` | MF (Amygdala) | `MF` | fiber masses | [-19.5, -8.4, -15.7] | [20.1, -6.5, -15.1] |
| `region.julich-077` | IF (Amygdala) | `IF` | fiber masses | [-28, -1.6, -19] | [27.3, -0.2, -18.6] |
| `region.julich-080` | Dorsal Dentate Nucleus (Cerebellum) | `Dorsal-Dentate-Nucleus` | dentate nucleus | [-16, -59.1, -38.1] | [13.8, -60, -37.2] |
| `region.julich-081` | Ventral Dentate Nucleus (Cerebellum) | `Ventral-Dentate-Nucleus` | dentate nucleus | [-13.1, -59.2, -31] | [10.1, -58.8, -31.4] |
| `region.julich-082` | Area TeI (STG) | `Area-TeI` | temporal-insula | [-49.1, -5.6, -3.5] | [49.2, -2.1, -5.4] |
| `region.julich-083` | Area TI (STG) | `Area-TI` | temporal-insula | [-46.7, -2.9, -10.3] | [45.5, 0.1, -12.5] |
| `region.julich-084` | Area IFS1 (IFS) | `Area-IFS1` | inferior frontal sulcus | [-40.7, 25.3, 22.7] | [38.4, 25.3, 24.5] |
| `region.julich-085` | Area IFS2 (IFS) | `Area-IFS2` | inferior frontal sulcus | [-45.5, 24.3, 19.3] | [44.1, 23.6, 22.8] |
| `region.julich-087` | Area IFS4 (IFS) | `Area-IFS4` | inferior frontal sulcus | [-43.5, 18.6, 24.2] | [41.6, 20.1, 27.8] |
| `region.julich-088` | Area IFJ1 (IFS,PreCS) | `Area-IFJ1` | inferior frontal sulcus | [-39.5, 14.8, 27.9] | [43.4, 16.1, 28.6] |
| `region.julich-089` | Area IFJ2 (IFS,PreCS) | `Area-IFJ2` | inferior frontal sulcus | [-40.4, 7.5, 29.3] | [43.8, 12.3, 24.1] |
| `region.julich-090` | Interposed Nucleus (Cerebellum) | `Interposed-Nucleus` | globose nucleus | [-8.3, -56.2, -31.1] | [5.7, -56.6, -31.4] |
| `region.julich-091` | Area 2 (PostCS) | `Area-2` | postcentral gyrus | [-42.2, -31.1, 52] | [40, -30.3, 53.7] |
| `region.julich-092` | Ch 4 (Basal Forebrain) | `Ch-4` | hippocampal formation | [-18.1, -4.2, -11.5] | [18.8, -3.6, -10.7] |
| `region.julich-093` | Area STS1 (STS) | `Area-STS1` | superior temporal sulcus | [-54.9, -17.5, -6.3] | [54.6, -16.6, -5.6] |
| `region.julich-095` | Area Op8 (Frontal Operculum) | `Area-Op8` | frontal operculum | [-41.4, 17.8, 6.3] | [43, 16.9, 6] |
| `region.julich-096` | Area Op9 (Frontal Operculum) | `Area-Op9` | frontal operculum | [-44.8, 26.9, 4.6] | [41.9, 28.3, 2.1] |
| `region.julich-097` | Ch 123 (Basal Forebrain) | `Ch-123` | magnocellular group | [-3.5, 2.3, -10.5] | [2.3, 4.2, -8.8] |
| `region.julich-099` | Area 6d2 (PreCG) | `Area-6d2` | dorsal precentral gyrus | [-15.7, 4.1, 67.8] | [15.2, 6.3, 67.3] |
| `region.julich-100` | Area 6d3 (SFS) | `Area-6d3` | superior frontal sulcus | [-23.5, 1.4, 52.8] | [24.5, 3.1, 54.1] |
| `region.julich-101` | CM (Amygdala) | `CM` | amygdaloid groups | [-21.7, -5.5, -13] | [21.3, -4.6, -12.9] |
| `region.julich-109` | Area 6mp (SMA, mesial SFG) | `Area-6mp` | mesial precentral gyrus | [-4.1, -11.9, 59] | [4.8, -12.7, 56.9] |
| `region.julich-111` | HC-Transsubiculum (Hippocampus) | `HC-Transsubiculum` | hippocampal formation | [-15.9, -39, -11.2] | [17.1, -34.5, -12.6] |
| `region.julich-112` | Tuberculum (Basal Forebrain) | `Tuberculum` | olfactory cortex | [-10, 6.3, -15] | [11.4, 6, -15] |
| `region.julich-113` | Terminal islands (Basal Forebrain) | `Terminal-islands` | olfactory cortex | [-12.5, 4.9, -12.7] | [12.3, 6, -12.8] |
| `region.julich-115` | Area Fo5 (OFC) | `Area-Fo5` | lateral orbitofrontal cortex | [-38.6, 57.3, -10.5] | [38.2, 59.8, -5.1] |
| `region.julich-116` | Area Fo6 (OFC) | `Area-Fo6` | lateral orbitofrontal cortex | [-44.7, 43, -14.8] | [46.1, 41.6, -14.7] |
| `region.julich-117` | Area Fo7 (OFC) | `Area-Fo7` | lateral orbitofrontal cortex | [-36.3, 38.3, -13.1] | [36.1, 39.7, -13.4] |
| `region.julich-119` | Area 8d2 (SFG) | `Area-8d2` | superior frontal gyrus | [-23.1, 26.2, 44.3] | [22, 26.4, 45.8] |
| `region.julich-120` | Area 8v2 (MFG) | `Area-8v2` | middle frontal gyrus | [-35.5, 26.4, 39] | [32.2, 23.9, 42.6] |
| `region.julich-121` | Area 8v1 (MFG) | `Area-8v1` | middle frontal gyrus | [-34.2, 23.8, 52.5] | [34.3, 23.1, 53.9] |
| `region.julich-122` | Area Ig3 (Insula) | `Area-Ig3` | granular insula | [-38.4, -14.1, 14] | [38.2, -13, 14.3] |
| `region.julich-123` | Area Id4 (Insula) | `Area-Id4` | dysgranular insula | [-37.3, -4.6, 11] | [37.5, -3.2, 10.5] |
| `region.julich-124` | Area Id5 (Insula) | `Area-Id5` | dysgranular insula | [-38.8, -4.5, 0.6] | [38.6, -2, 0.2] |
| `region.julich-125` | Area Ia1 (Insula) | `Area-Ia1` | agranular insula | [-40.7, -3.9, -6.8] | [40.9, -0.4, -7.3] |
| `region.julich-126` | Area Id6 (Insula) | `Area-Id6` | dysgranular insula | [-36.1, 9.9, 3.6] | [35.9, 11.8, 4.7] |
| `region.julich-127` | Area SFS1 (SFS) | `Area-SFS1` | superior frontal sulcus | [-25.7, 48.1, 21] | [25.3, 54.5, 21.2] |
| `region.julich-128` | Area SFS2 (SFS) | `Area-SFS2` | superior frontal sulcus | [-31, 46.9, 26.1] | [28.5, 51, 22] |
| `region.julich-129` | Area MFG1 (MFG) | `Area-MFG1` | middle frontal gyrus | [-37.5, 51.6, 22.4] | [38.6, 53.1, 20.2] |
| `region.julich-130` | Area MFG2 (MFG) | `Area-MFG2` | fronto-marginal sulcus | [-26.4, 52.1, 16.3] | [30.1, 56.6, 11.4] |
| `region.julich-131` | Area Op5 (Frontal Operculum) | `Area-Op5` | frontal operculum | [-44.4, -4.5, 13.5] | [45.6, -0.6, 10.9] |
| `region.julich-133` | Area Op7 (Frontal Operculum) | `Area-Op7` | frontal operculum | [-39.7, 8.9, 9.2] | [37.3, 14, 10.7] |
| `region.julich-134` | Area Ph1 (PhG) | `Area-Ph1` | parahippocampal gyrus | [-23.7, -54.3, -7.1] | [25.4, -53.7, -10.2] |
| `region.julich-135` | Area Ph2 (PhG) | `Area-Ph2` | parahippocampal gyrus | [-27.9, -40, -13.3] | [30.9, -38.3, -12.7] |
| `region.julich-136` | Area Ph3 (PhG) | `Area-Ph3` | parahippocampal gyrus | [-17.2, -53.1, -9.5] | [18.4, -50.6, -9.5] |
| `region.julich-137` | Area CoS1 (CoS) | `Area-CoS1` | collateral sulcus | [-38.8, -28.5, -20.1] | [36.7, -31.5, -19.4] |
| `region.julich-138` | Medial Accumbens, ventral Striatum (Basal Ganglia) | `AcbM` | Unresolved hierarchy | [-7.6, 8.1, -8.1] | [6.4, 8.8, -7.6] |
| `region.julich-139` | Fundus of Caudate Nucleus, ventral Striatum (Basal Ganglia) | `FuCd` | Unresolved hierarchy | [-11.8, 15.6, -4.7] | [11, 17.1, -4.8] |
| `region.julich-140` | Fundus of Putamen, Ventral Striatum (Basal Ganglia) | `FuP` | Unresolved hierarchy | [-23.6, 7.1, -8.5] | [23.2, 8.4, -7.7] |
| `region.julich-141` | Lateral Accumbens, ventral Striatum (Basal Ganglia) | `AcbL` | Unresolved hierarchy | [-11.9, 10.9, -11.7] | [11.3, 11.4, -11.7] |
| `region.julich-142` | VP, ventral Pallidum (Basal Ganglia) | `VP` | Unresolved hierarchy | [-12.8, 1.5, -8.1] | [12.5, 1.6, -8.1] |
| `region.julich-144` | CGM (Metathalamus) | `CGM` | medial geniculate body | [-12.3, -28.3, -6.8] | [12.1, -27.5, -8.1] |
| `region.julich-145` | STN (Subthalamus) | `STN` | Unresolved hierarchy | [-8.5, -14.6, -11.2] | [8.4, -13.8, -11.9] |
| `region.julich-146` | Area Id9 (Insula) | `Area-Id9` | dysgranular insula | [-40.7, 6.8, -8.7] | [41.4, 10.5, -8.4] |
| `region.julich-147` | Area Ia3 (Insula) | `Area-Ia3` | agranular insula | [-39.3, 1.4, -14.4] | [39.3, 4.3, -14.8] |
| `region.julich-148` | Area Ia2 (Insula) | `Area-Ia2` | agranular insula | [-42.2, 1.3, -21] | [40.1, 2.7, -20.7] |
| `region.julich-149` | Area Id8 (Insula) | `Area-Id8` | dysgranular insula | [-34.6, 19.5, -5.9] | [35.4, 23.8, -4.6] |
| `region.julich-150` | Area Id10 (Insula) | `Area-Id10` | dysgranular insula | [-29.1, 18.2, -13.1] | [29, 19.4, -14.8] |
| `region.julich-151` | BST (Bed Nucleus) | `BST` | bed nucleus | [-5.6, -1.7, 1.3] | [5.2, -0.2, -0.2] |
| `region.julich-156` | Frontal-to-Temporal-I (GapMap) | `Frontal-to-Temporal-I` | Frontal-to-Temporal | [-40.9, 26.4, -9.4] | [41.2, 26.6, -12.8] |
| `region.julich-157` | Frontal-to-Temporal-II (GapMap) | `Frontal-to-Temporal-II` | Frontal-to-Temporal | [-26.9, -13.1, -13.6] | [20, -12.6, -10.3] |

---

## 6. Scientific Honesty & Pedagogy Guardrails

- **Real vs. schematic:** The anterior eye → chiasm → LGN segment is **schematic**; right optic radiation is **mirrored** from left streamlines. Say so plainly; never imply they are independently measured subject anatomy.
- **Direction & polarity:** Retina → LGN → V1 is biologically directed (illustrative 40 MNI mm/display s timing at speed 70). The 8 named association tracts use **modeled 50/50 direction** — diffusion MRI does not measure polarity, and streamline array order is never polarity.
- **Short-range contours (`layer.swm`):** Public name is **Short-range tractography contours** (compact: **Short-range contours**). Dots show **zero-mean along-contour vibration with no net travel**. Do **not** certify superficial white matter or U-fibre identity; historical GM/WM selection lacked a cerebral-only exclusion.
- **Atlas boundaries & filtering:** Jülich-Brain v3.0.3 MPM shells are population maximum-probability regions, not individual functional localizers. Endpoint filters measure unordered geometric proximity (2009a fibres vs. 2009c labels in common RAS mm, no template warp) — never call a filter hit a confirmed termination, connection strength, or pathway polarity.
- **Markers & demos:** `markers` are schematic approximations (`fidelity.lesson-annotations`), `cascade` waves are illustrative timing orderings (`fidelity.chronometric-cascade`), and `atlas-demo` widgets are pedagogical models (`fidelity.lesson-demos`).
- **Pedagogical prose:**
  - Open with an empirical puzzle or `predict` callout before naming anatomy.
  - Show, don't narrate the viewport (avoid *"in this view"* or *"on the right"* — put orientation in `caption` and keys in `legend`).
  - Cite verified primary sources or insert `[VERIFY CITATION]` placeholders for human verification; never invent DOIs.
