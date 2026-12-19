# Write a Brain Atlas Lesson (`schema: 2`)

This skill helps you write a validated, interactive 3D visual-neuroscience lesson for Brain Atlas using Lesson Schema v2 (`schema: 2`). The author writes readable Markdown interspersed with strict declarative YAML directives; the runtime turns those directives into validated canonical scene snapshots (`schemaVersion: 4`), progressive mid-scene cues, glassmorphic callout panes, temporary focus labels, and schematic anatomical overlays without any inline scripts, raw HTML, or binary dumps.

Always check current entity IDs, camera presets, fibre filter presets, and fidelity IDs against the repository catalogs (`public/data/entities.json`, `public/data/julich_regions.json`, `public/data/fibre_filter_presets.json`, `public/data/fidelity.json`) before writing.

## File Structure

1. **Frontmatter YAML** (`--- ... ---`): metadata, learning objectives, declared visual assets (HTTPS or packaged repo assets), optional glossary definitions.
2. **Introduction prose & opening callouts**: concise hook (<= 150 words), optional `atlas-callout` (typically `predict` before you begin), and an optional overview `atlas-scene` registered via `entryScene`. Note: `objectives` from frontmatter automatically render inside a glass **Lesson objectives** card right beneath the introduction.
3. **Numbered teaching scenes**: each starts with a fenced ```` ```atlas-scene ```` YAML block, followed by a heading (`## ...`), concise prose citing objectives via `[LO: A]`, optional ```` ```atlas-callout ```` cards, optional ```` ```atlas-cue ```` mid-scene state deltas interleaved with the paragraphs that discuss them, and optional ```` ```atlas-demo ```` interactive perceptual widgets (`receptive-field`, `visual-field-lesion`, `image-flip`, `composite-face`).

## Frontmatter Schema (`schema: 2`)

```yaml
---
id: my-topic
title: Clear descriptive lesson title
schema: 2
status: draft              # omit once peer-reviewed & approved; optional on local/draft lessons
summary: One-sentence description for the library drawer and import summary.
entryScene: overview       # optional; ID of an atlas-scene whose copy stays hidden or opens the stage
objectives:                # 1..12 items; IDs A..Z
  - id: A
    text: Trace the neural pathway from retina to ...
  - id: B
    text: Distinguish ventral identity computations from ...
visuals:                   # optional; up to 16 declared supplementary images
  - id: my-figure
    type: image
    asset: lessons/my-topic/my-figure.png   # packaged local repo media under public/media/
    alt: Full accessible description of the figure content.
    caption: Short figure caption shown below the image or visual tab.
    credit: Brain Atlas contributors (derived portrait diagram)
    aspectRatio: 1.667
  - id: external-diagram   # OR credential-free HTTPS URL with required source attribution
    type: image
    src: https://upload.wikimedia.org/.../diagram.png
    alt: ...
    caption: ...
    credit: ...
    source: https://commons.wikimedia.org/wiki/File:...
    aspectRatio: 1.5
glossary:
  terms:
    - id: prosopagnosia
      term: prosopagnosia
      aliases: [face blindness]
      definition: Selective impairment in recognizing familiar faces despite intact low-level vision and object perception.
---
```

### Authoring Aids (Workflow 1 — zero code edits)
- **Self-contained author pack:** Attach [`docs/LLM_LESSON_AUTHOR_PACK.md`](../docs/LLM_LESSON_AUTHOR_PACK.md) to any LLM session for the full live catalog dump of entity IDs, camera presets, fibre filter presets, fidelity IDs, and glossary IDs. Regenerate it after catalog edits via `npm run generate:author-pack`.
- **Standalone CLI validator:** Inside a checkout, validate any draft Markdown lesson (and optional local companion image directory) without launching the browser:
  ```bash
  npm run validate:lesson -- <lesson.md> [--assets-dir <dir>] [--json]
  ```
- **Memory-only local Companion images:** When testing a draft in **Open lesson**, attach local image files for unbundled `asset:` visuals via **Companion images** (`<= 200 KiB` strict static UTF-8 SVG, `<= 750 KiB` PNG/WebP/JPG/JPEG). Files stay strictly in memory (never uploaded or saved across reloads). Any unbundled and unattached `asset:` reference fails with `import.visual.unbundled-asset`.
- **Production-safe camera capture:** Use **Copy camera pose** (`#copy-camera-pose` under Atlas **Viewer controls → Camera**) to copy the exact current rendered pose as ready-to-paste Schema v2 `camera:` YAML without development debug hooks.

### Packaged Assets vs. Remote HTTPS Visuals
- Prefer **packaged assets** under `public/media/lessons/<slug>/<file>.(png|jpg|jpeg|webp|svg)` referenced via `asset: lessons/<slug>/<file>.ext`. They work completely offline, trigger no external host consent prompts in the browser, and stay fast and dark-mode cohesive.
- Never put base64 or `data:` image URIs inside YAML or Markdown.
- When linking a packaged asset or external visual inline inside Markdown prose, `![alt](url)` must match the frontmatter `visuals[]` entry **byte-for-byte** on both `alt` and URL (`asset:lessons/<slug>/<file>.ext` for packaged/companion assets, or `visual.src` for HTTPS).
- Remote visuals MUST use credential-free `https://` `src` AND `source` attribution URLs. Any SVG packaged under `public/media/` or attached as a local companion image MUST be self-contained with zero `<script>`, `on*=` attributes, or external/`data:` URIs (`<= 200 KiB` SVG, `<= 750 KiB` raster).

### Frontmatter `entryScene` & Mandatory `fidelity` Completeness
- If `entryScene` is specified, it must reference one authored `atlas-scene` ID **and** leave at least `>= 1` remaining instructional scene (the entry scene cannot be the only scene in the lesson).
- Every scene and cue must declare a non-empty `fidelity` list covering:
  - every visible entity's curated `fidelity` ID from `public/data/entities.json`,
  - `fidelity.lesson-annotations` whenever `markers` is non-empty,
  - `fidelity.chronometric-cascade` whenever `cascade` is non-null, and
  - `fidelity.lesson-demos` whenever any `atlas-demo` block appears in the scene.

## Optional inline glossary

Opt into project-owned global terms with `glossary.use` and/or define lesson-local records with `glossary.terms`:

```yaml
glossary:
  use: [lgn, v1, optic-radiation]   # built-in IDs from src/lesson/glossary.json
  terms:
    - id: prosopagnosia
      term: prosopagnosia
      aliases: [face blindness]
      definition: Selective impairment in recognizing familiar faces despite intact low-level vision and object perception.
```

- **Built-in global IDs (`glossary.use`):** `lgn`, `v1`, and `optic-radiation` (defined in `src/lesson/glossary.json`). Nothing is selected implicitly.
- **Local precedence:** A local record in `glossary.terms` with the same `id` replaces the selected global definition **only in this lesson**; global records are never mutated.
- **Bounds & validation:**
  - At most **64** entries in `use`, at most **64** entries in `terms`, and at most **64** effective terms combined.
  - At most **8** `aliases` per record.
  - At most **80** Unicode code points per `id`, `term`, or alias spelling (no outer whitespace, line breaks, or ASCII control characters).
  - At most **600** Unicode code points per plain-text `definition` (ordinary whitespace allowed; no other ASCII control characters).
  - Unknown global IDs, duplicate local IDs, blank text, unknown keys, and **case-insensitive Unicode spelling collisions** (across `term` and all `aliases`) reject the whole lesson.
- **Inert plain-text rendering:** Definitions render strictly as inert plain text—markup-looking characters appear literally and are never parsed as HTML or Markdown. Only the first eligible prose occurrence of each term becomes an interactive glossary button.

## Directives

### 1. `atlas-scene` (Complete Scene State)
Defines a scene's initial camera, visible structures, fidelity disclosures, and stage chrome:

```yaml
```atlas-scene
id: fusiform-ventral
title: Fusiform face areas and the mid-fusiform sulcus
visual: atlas              # 'atlas' or declared visual ID
camera:
  position: [72, -138, 108]
  target: [20, -22, 38]
  transition: { kind: ease, durationMs: 900 }
caption: Inferolateral view under right ventral temporal cortex; gold lines trace the mid-fusiform sulcus.
legend: [region.fg1, region.fg2, region.fg3, region.fg4]   # 'off', 'auto', or explicit entity ID array
show: [layer.cortex, region.fg1, region.fg2, region.fg3, region.fg4]
hemispheres:
  global: { L: true, R: true }
  entities:
    tract.ilf: { L: true, R: true }
selection:
  selected: null
  emphasized: [region.fg2:R, region.fg4:R]   # supports :L / :R on bilateral regions & tracts
  subparts: []                               # anterior subparts when pathway.anterior is visible
  strength: 0.7
labels:
  - target: mfs-right
    text: Mid-fusiform sulcus (R)
  - target: region.fg4:R
    text: mFus-faces / FFA-2 (FG4 R)
markers:                   # schematic lesson annotations (MUST declare fidelity.lesson-annotations!)
  - id: mfs-right
    kind: sulcus
    label: Mid-fusiform sulcus (R)
    pointsMni: [[38, -68, -14], [37.5, -58, -16], [37.5, -48, -18.5], [38.5, -39, -20]]
turntable:
  speedDegPerSec: 0        # keep 0 on detailed labeled views; reserve 3–5 deg/s for unannotated overviews!
cutaway: 0
tissueOpacity: 0.14
playback: { playing: false, speed: 65, settled: true }
fidelity: [fidelity.cortex, fidelity.julich-regions, fidelity.lesson-annotations]
controls: { mode: look }   # 'guided' | 'look' | 'explore'
layout: dominant           # 'dominant' | 'split' | 'detail'
```
```

#### Anterior Subpart IDs (`selection.subparts`)
When `pathway.anterior` is active, target schematic eye, optical, or optic nerve/tract subsets via:
- `anterior.optics`, `anterior.retina`
- `anterior.crossing`, `anterior.uncrossed`
- `anterior.left-hemifield`, `anterior.right-hemifield`
- `anterior.left-nasal-to-right-lgn`, `anterior.right-temporal-to-right-lgn`, `anterior.right-nasal-to-left-lgn`, `anterior.left-temporal-to-left-lgn`

#### Coordinate Spaces (`sceneFromMni` — MNI RAS mm vs. Scene mm)
- **`markers[].mni` and `markers[].pointsMni`** use **MNI/ICBM RAS millimetres** `[R, A, S]` (`+R` right, `+A` anterior, `+S` superior) under the single `mniGroup` transform.
- **`camera.position` and `camera.target`** use **Three.js scene millimetres** mapped by `sceneFromMni`: `scene_x = mni_x`, `scene_y = mni_z - 5`, `scene_z = -(mni_y + 17.5)` (`+x` right, `+y` superior, **`+z` posterior**).
- Never copy MNI coordinates directly into `camera.position`/`target` (or vice versa); use **Copy camera pose** (`#copy-camera-pose`) in Atlas **Viewer controls → Camera** to capture scene-mm YAML directly from the running viewer.

#### Fibre Endpoint Filters (`fibreFilter`) — 45-Region Boundary
- `fibreFilter` accepts either a named preset ID from `public/data/fibre_filter_presets.json` or a custom query object with **`preset: null`**, `mode` (`all` | `touches-any` | `connects-within` | `connects-between`, where `connects-between` tests unordered geometric membership), `setA`, and `setB`.
- Custom selectors (`setA` / `setB`) may reference **only the 45 default endpoint-filterable Jülich regions** plus explicit `endpoint.unknown` and `endpoint.ambiguous`. The **112 optional visualization-only Jülich regions** are **NOT** `fibreFilter`-eligible.

#### Schematic Lesson Markers (`markers`) & `fidelity.lesson-annotations`
- Marker kinds: `lesion` (crimson Fresnel volume inside a subtle geodesic wireframe cage, default radius 10 mm), `locus` (translucent Fresnel glow with a crisp central beacon, default radius 10 mm), `landmark` (point sphere, default 5 mm), and `sulcus` (open 3D curve `pointsMni: [[x,y,z], ...]`). Coordinates are MNI/ICBM RAS millimetres; markers stay strictly under the single `mniGroup` transform.
- Any scene or cue containing one or more `markers` **MUST** include `fidelity.lesson-annotations` in its `fidelity` list so learners know those loci/sulci are schematic teaching approximations rather than atlas meshes.
- Marker IDs must be unique within the scene and must not collide with catalog entity or inspectable IDs. Markers can be targeted in `labels` and `cascade`, while `selection.emphasized` accepts entity IDs (and `:L`/`:R` only on `bilateral` regions/tracts—not `pathway.optic-radiation` or `layer.swm`, which is `global`). Quote any YAML string containing `: `.

#### Chronometric Stage Wave (`cascade`) & `fidelity.chronometric-cascade`
Use `cascade` (on `atlas-scene` or `atlas-cue`, or `cascade: null` on a cue to turn off an inherited scene wave during steady anatomical inspection) when a step teaches millisecond temporal sequence across stages:

```yaml
cascade:
  cycleMs: 4400
  stages:
    - label: V1 & V2 contour grouping
      atMs: 60
      targets: [region.v1:R, region.v2:R]
      bridges: [layer.swm]
    - label: OFA part gateway
      atMs: 90
      targets: [region.lop:R, region.loa:R]
```

- Any scene or cue specifying a non-null `cascade` **MUST** include `fidelity.chronometric-cascade` in its `fidelity` list.
- Any scene specifying an interactive `atlas-demo` block **MUST** include `fidelity.lesson-demos` in its `fidelity` list.
- Stage `atMs` values must be non-decreasing (`0..2000`), and every target/bridge ID must resolve cleanly in catalog/markers (never qualify `global` entities like `layer.swm` with `:L`/`:R`).
- Omit `speedNote` unless authoring a custom qualitative string: the runtime computes and displays the real cycle slowdown multiplier (`~N× slowed`, or `order only · not to scale` when stage latencies coincide), and do not present inter-stage `bridges` as measured unidirectional axonal polarity.

### 2. `atlas-cue` (Mid-Scene Progressive Focus Delta)
Interleave `atlas-cue` blocks inside a scene's prose! As the learner scrolls past a cue anchor—or clicks its pill button—the 3D stage smoothly updates camera framing, `:L`/`:R` highlighting, temporary focus labels, markers, caption, legend, or split visual panel without duplicating prose headings or breaking scene flow.

```yaml
```atlas-cue
id: right-dominance
label: Highlight right lateral FFA dominance
caption: Right-lateral FG2 and FG4 respond more strongly and consistently to face identity than left homologs.
legend: [region.fg2, region.fg4]
camera:
  position: [112, -112, 82]
  target: [34, -22, 34]
  transition: { kind: ease, durationMs: 650 }
selection:
  selected: null
  emphasized: [region.fg2:R, region.fg4:R]
  strength: 0.85
labels:
  - target: region.fg4:R
    text: Right mFus-faces (FG4)
  - target: region.fg2:R
    text: Right pFus-faces (FG2)
```
```

Cues inherit every unspecified axis from their parent `atlas-scene` (not sequentially from previous cues), and can declare `showAdd`, `showRemove`, `hemispheres`, `fibreFilter`, `cutaway`, `tissueOpacity`, `playback`, `selection`, `labels`, `markers`, `cascade` (including `cascade: null` to settle steady comparisons), `turntable`, `visual`, `layout`, and extra `fidelity` IDs.

### 3. `atlas-callout` (Glass Pedagogical Panes)
Structured pedagogical callouts render in distinct translucent glass cards:
- `kind`: `predict` | `check` | `retrieval` | `transfer` | `boundary` | `note`
- `title`: concise heading (1–120 chars)
- `objectives`: optional list of referenced LO letters (`[A, C]`)
- `prompt`: Markdown body
- `answer`: optional collapsible explanation (`<details>Reveal explanation</details>`)

### 4. `atlas-demo` (CSP-Safe Interactive Demonstrations)
Embed interactive 2D figures directly inside a scene when learners should test a phenomenon themselves without writing scripts or raw HTML:

- **`kind: image-flip`**: toggles a declared frontmatter `visual` (`asset:` or HTTPS) between upright and `180°` rotated states, optionally synced with `cueUpright` and `cueInverted` cue IDs in the same scene so toggling updates both the portrait and the 3D cortex without hijacking scroll.
- **`kind: composite-face`**: stacks `topVisual` above `bottomVisual` across an aligned seam with an **Align / Offset** toggle and smooth horizontal misalignment slider.
- **`kind: receptive-field`**: interactive ON/OFF-center vs. surround ganglion-cell explorer (`spot` or `edge` stimulus slider + qualitative spike raster), computing deterministic contrast response in `src/ui/receptive-field-demo.js`.
- **`kind: visual-field-lesion`**: interactive binocular perimetry chart (`sites` array with `leftEyeLoss` / `rightEyeLoss` patterns and optional `cue` IDs) synchronizing left/right visual-field defects with 3D pathway lesion cues.

### 5. Inline Learning Objective References (`[LO: A]`)
Cite learning objectives anywhere in normal paragraphs, lists, or callouts using `[LO: A]` or `[LO: A, B]`. Every cited ID must exist in frontmatter `objectives`, and renders as an interactive superscript/badge with hover & keyboard-accessible popover definitions.

## Pedagogical & Editorial Standards

1. **Predict before explaining:** Open with an empirical puzzle or `predict` callout before naming anatomy.
2. **Show, don't narrate the viewport:** Never write *"in this view"*, *"as shown on the right"*, or *"notice how the camera zooms here"*. Put view orientation in scene `caption`, structure keys in `legend`, active highlights in `selection` / `labels` / `atlas-cue`, and write crisp scientific prose about the brain itself.
3. **Trace every dead-end & limitation honestly:**
   - Eye -> chiasm -> LGN anterior segment is schematic; label it honestly.
   - Association tracts use modeled 50/50 bidirectional travel (not empirically measured direction); cortical lesions and functional face patches (FFA sub-peaks, pSTS, ATL pole) are schematic `fidelity.lesson-annotations` approximations rather than cytoarchitectonic parcellations unless represented directly by Jülich-Brain v3.0.3 MPM meshes.
   - Never treat `status: draft` as a scientific fidelity status; lifecycle maturity is separate from anatomical accuracy.
4. **Scientific traceability & library registration:**
   - Checked-in lessons live in `src/lessons/<slug>.md`, are registered in `src/lessons/library.json` (with complete `media` provenance & license entries for any local assets), and pair with a primary-citation validation document at `docs/lessons/<slug>-validation.md`.
   - Always run `npm run validate:lesson -- src/lessons/<slug>.md`, `npm run check:lessons`, `npm test`, and `npm run build:publish` before considering a lesson ready.

## Visual Composition & Learner UX Playbook

Design every lesson around the learner's real reading workflow: reading down the left text column while glancing right at one sticky, unoccluded 3D stage.

1. **Keep figures graphic-first (never bake prose into pixels):**
   - Treat PNG/SVG diagrams as pure visual evidence (portraits, filtered channels, anatomical cross-sections, clean schematic circuit graphs). Keep embedded labels to minimal bold high-contrast tags (`>= 22–28 px` in raster figures, `>= 15 px` in SVGs) placed outside faces/structures in dedicated margins or corner badges.
   - Put ALL multi-sentence explanations in normal Markdown prose, DOM `caption`s, and `atlas-callout` panes. Readers can click any figure or its **Expand** button to inspect it in the zoomable Lightbox (`2×`) where crisp caption/credit text always stays sharp.
2. **Prefer `layout: dominant` + inline figures over abrupt `split` stage jumps:**
   - Keep `visual: atlas` and `layout: dominant` as your baseline across scenes and `atlas-cue` steps so the 3D WebGL stage keeps consistent proportions and never shrinks in half mid-lesson.
   - Embed declared diagrams inline with `![alt matching visual.alt](asset:lessons/<slug>/<file>)` right next to the paragraph discussing them. Reserve `layout: split` only when an entire standalone scene depends on continuous side-by-side 3D + 2D inspection on wide desktop viewports.
3. **Anchor `atlas-cue` checkpoints cleanly to the reading flow:**
   - Place each ```` ```atlas-cue ```` block immediately *above* the paragraph that explains that visual transition. When learners click a cue button, the reader scrolls that cue smoothly into position above the activation threshold so subsequent scrolling never snaps backward.
   - Limit scenes to `1–3` crisp cues and prefer smooth `ease` durations (`600–900 ms`). Camera focus, visibility fades, selection emphasis, cutaway planes, and lesion markers all interpolate smoothly together.
4. **Label restraint & hemisphere-specific highlighting:**
   - Keep `2–4` concise labels per scene or cue (`<= 28` characters each) spread across well-separated spatial regions so leader lines stay short and never cross. The renderer draws explicit endpoint anchor dots, untangles crossing leaders, and isolates hover highlights per hemisphere (`:L` vs `:R`) across both 3D meshes and label pills (while clicking still opens shared anatomy details).
5. **Turntable restraint:**
   - Reserve gentle `turntable` (`speedDegPerSec: 3–5`) strictly for unannotated establishing overview scenes (`entryScene`) authored with `controls: { mode: look }`. `turntable.speedDegPerSec` auto-zeroes when `controls.mode === 'explore'`; user orbit/zoom yields (stops) rotation until the next scene loads, and the runtime pauses rotation on `prefers-reduced-motion`, active transitions, or suspended/lost WebGL.
   - Always set `speedDegPerSec: 0` on detailed labeled scenes, sulcal inspections, or comparative cues—continuous rotation blurs fine spatial labels and fights focused reading. Use deliberate eased `camera`, `atlas-cue`, or `cascade` timing waves instead.
6. **Purposeful rendering & scene-to-scene handoff (zero dangling fiber bundles):**
   - Every displayed tract (`pathway.optic-radiation`, `tract.vof`, `tract.ilf`, `tract.ifof`, `tract.af`, etc.) MUST show both its posterior and anterior target regions (or explicitly declared `locus` markers when an endpoint zone is unparcellated in Jülich v3.0.3, accompanied by `fidelity.lesson-annotations`), or narrow streamlines with `fibreFilter` (`touches-any`, `connects-within`, `connects-between`).
   - When transitioning from one cortical territory to the next across consecutive scenes, prefer an opening handoff filter (`connects-between` or `connects-within`) showing real short-range/VOF bridges linking the prior region to the new scene's target, then use a mid-scene `atlas-cue` to strip away upstream context for clear detailed focus. Never show truncated axons terminating in empty space.
7. **Cognitive mechanism clarity (lookup keys vs. stored knowledge):**
   - When explaining category-selective deficits (e.g., prosopagnosia, pure alexia), distinguish explicitly between a broken modality-specific visual **lookup key** (perceptual formation or visual-to-semantic access) and intact **supramodal storage** accessible via voice or name keys.
8. **Cortical shell & hemisphere parity (`cutaway: 0` is full cortex):**
   - Remember `cutaway: 0` displays the intact translucent cortical surface (and the renderer automatically clips the cortex at the midsagittal plane to match `hemispheres.global` when showing `L`-only or `R`-only!), whereas `cutaway: 100` erases the cortical shell completely.
   - Pair single-hemisphere views (`hemispheres.global: { L: false, R: true }` or `{ L: true, R: false }`) with `cutaway: 0` (or light lateral resection `15–30`) and `tissueOpacity: 0.11–0.14` so the translucent cortex frames only the active hemisphere without floating or dangling opposite-hemisphere shells.
