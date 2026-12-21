# Write a Brain Atlas Lesson (`schema: 2`)

This skill helps you author a validated, interactive 3D visual-neuroscience lesson for Brain Atlas using Lesson Schema v2 (`schema: 2`). You write readable Markdown with strict declarative YAML directives; the runtime turns those directives into validated canonical scene snapshots (`schemaVersion: 5`), progressive mid-scene cues and multi-step storyboards, interactive cascade controls and traveling-dot wavefronts, dual-tier compound endpoint filters, inline prose entity references, glassmorphic callout panes, temporary focus labels, graded bilateral asymmetry, pop-up anatomy notes, and schematic overlays—with no inline scripts, raw HTML, or binary dumps.

Always verify entity IDs, camera presets, fibre filter presets, fidelity IDs, and global glossary IDs against [`docs/LLM_LESSON_AUTHOR_PACK.md`](../docs/LLM_LESSON_AUTHOR_PACK.md) or the live catalogs (`public/data/entities.json`, `public/data/julich_regions.json`, `public/data/fibre_filter_presets.json`, `public/data/fidelity.json`, `src/lesson/glossary.json`) before writing.

## Quick-Start Rules at a Glance

> **Core Editorial Invariant (#1):** **Lesson prose, captions, and check answers teach neuroscience. `Model & sources` owns atlas provenance, dataset gaps, streamline counts, filter mechanics, and model assumptions.**

| Rule | Do | Avoid |
|---|---|---|
| **Audience focus (#1)** | Teach visual neuroscience in prose, captions, and `check` answers. | Putting raw `fidelity.*` IDs, `touches-any`/`connects-within`/`connects-between` syntax, streamline/contour counts, or *"unparcellated in Jülich v3.0.3"* excuses in student-facing copy. |
| **Anatomy pop-up context** | Attach concise role notes via `entityNotes: [{ entity, note }]` on frontmatter or `atlas-scene` (shown under **In this lesson**). | Dumping region-by-region viewer guidance into main prose. |
| **Prose entity refs & auto-labels** | Tag mentioned structures with `[[entity:region.fg4|FG4]]` or `[[entity:region.fg4:R]]` and optionally set `autoLabelProse: true`. | Expecting untagged prose names to trigger 3D pills or tagging inside code blocks. |
| **Storyboarding & bilateral tiers** | Use `atlas-cue` `trigger`/`group`/`steps`, `cascade` `mode`/`trigger`, and `selection.secondary` for `R > L` / `L > R` dominance. | Clipping away the contralateral hemisphere just to express graded asymmetry. |
| **Newcomer jargon (#6)** | Unpack ERP/MEG abbreviations, clinical signs, and technical terms on first use or link via `glossary.use` / `glossary.terms`. | Dropping `N170/M170`, `N250`, `TMS`, `Gabor`, `decussation`, `saccades`, `hemifield`, or `quadrantanopia` unexplained. |
| **Split-world scaffolding (#14)** | Establish baseline segregated anatomy (and why the brain must recombine it) before interhemispheric or recurrent loops. | Jumping straight to distributed integration on Scene 1. |
| **Hero & closing scenes (#8)** | Filter clutter, show only lesson-relevant structures, keep clean framing, and deliver a readable whole-system takeaway. | Cluttered default overlays or repeated identical camera poses. |
| **Scientific honesty** | Disclose limits in plain conceptual terms only when needed to avoid a clinical/anatomical misconception; put technical caveats in `Model & sources` and `docs/lessons/<slug>-validation.md`. | Claiming modeled 50/50 direction, mirrored right optic radiation, zero-mean contours, or schematic markers are measured patient anatomy. |
| **Strict Schema v2** | Set `schema: 2`, declare complete `show` + `fidelity` lists, quote YAML strings containing `: `, and capture poses via **Copy camera pose**. | Raw HTML, YAML anchors/aliases, unbundled `asset:` files, or mixing MNI mm with scene mm. |

## Contents

1. [Prose Hygiene & Editorial Checklists](#prose-hygiene--editorial-checklists)
2. [File Structure & Frontmatter](#file-structure--frontmatter-schema-2)
3. [Authoring Aids & Asset Safety](#authoring-aids--asset-safety)
4. [Optional Inline Glossary](#optional-inline-glossary)
5. [Anatomy Card Notes (`entityNotes`)](#anatomy-card-notes-entitynotes)
6. [Inline Prose Entity References](#inline-prose-entity-references)
7. [Directives Reference](#directives-reference)
8. [Visual Composition & Learner UX Playbook](#visual-composition--learner-ux-playbook)

---

## Prose Hygiene & Editorial Checklists

### 1. Teaching Prose vs. `Model & sources` (#1)
- **Main flow (prose, captions, `check`/`retrieval`/`predict` answers, and `entityNotes`):** teach brain anatomy, physiology, computation, and clinical dissociations directly. Do **not** narrate the viewer (*"in this view"*, *"as shown on the right"*, *"notice how the camera zooms"*).
- **Explicitly banned in student-facing prose, captions, and `check` answers:**
  - raw `fidelity.*` identifiers,
  - filter operator names (`touches-any`, `connects-within`, `connects-between`),
  - streamline or contour counts (e.g., *"62 short-range contours and 153 VOF streamlines"*), and
  - atlas-gap excuses such as *"unparcellated in Jülich v3.0.3"*.
- **How to disclose limits cleanly:** when a limitation could otherwise create a false anatomical or clinical takeaway, state it in one plain conceptual sentence (for example, *"this pathway is drawn as a schematic summary rather than an individual scan"* or *"the arrow order illustrates typical timing, not measured single-axon direction"*). Record all technical caveats, dataset gaps, counts, and citations inside **`Model & sources`** (via `fidelity.json` / `entities.json`) and `docs/lessons/<slug>-validation.md`.
- **Lifecycle vs. fidelity:** `status: draft` tracks curriculum review maturity only—never treat or describe `Draft` as a geometry or activity fidelity category.

### 2. Newcomer Jargon & Plain-Language Audit (#6)
Before finalizing a draft, scan every heading, paragraph, caption, and callout for unexplained specialist terms:
- **Unpack on first use** in plain English (what it measures, what it stands for, or what it looks like clinically), or link via `glossary.use` / `glossary.terms`.
- Common audit targets include ERP/MEG components (`N170/M170`, `N250`), stimulation/signal methods (`TMS`, `Gabor` filters, `BOLD`), and anatomical/clinical vocabulary (`decussation`, `saccades`, `hemifield`, `quadrantanopia`, `hemianopia`, `fovea`, `sulcus`, `contralateral` / `ipsilateral`).
- Keep glosses brief and functional; avoid piling three undefined abbreviations into a single sentence.

### 3. Prerequisite / Split-World Scaffolding (#14)
- **Predict before explaining:** open with an empirical puzzle or `predict` callout before naming anatomy.
- **Segregate before integrating:** never jump straight to interhemispheric integration, recurrent feedback, or multi-network loops before first establishing the baseline segregated anatomy (e.g., left vs. right visual hemifields, separate cortical streams, or parallel channels) and explaining *why* the brain must recombine them.
- **Lookup keys vs. stored knowledge:** when teaching category-selective deficits (e.g., prosopagnosia, pure alexia), explicitly distinguish a broken modality-specific visual **lookup key** from intact **supramodal storage** reachable via voice or name keys.

### 4. Hero & Synthesis Composition (#8)
- **Entry hero (`entryScene`):** filter out irrelevant regions and overlays, frame the headline pathway cleanly with unoccluded silhouette breathing room, and optionally use gentle `turntable` (`speedDegPerSec: 3–5`) only when unannotated (`controls: { mode: look }`).
- **Closing synthesis scene:** avoid repeating the entry camera angle verbatim; pull back to a clear whole-system view showing only the structures earned during the lesson, paired with a concise takeaway connecting back to the opening puzzle and `[LO: A]`–`[LO: Z]`.

---

## File Structure & Frontmatter (`schema: 2`)

1. **Frontmatter YAML** (`--- ... ---`): metadata, learning objectives, declared visual assets (packaged repo assets or HTTPS), optional `glossary`, and optional lesson-wide `entityNotes`.
2. **Introduction prose & opening callouts**: concise hook (`<= 150` words), optional `atlas-callout` (typically `predict`), and an optional overview `atlas-scene` registered via `entryScene`. Frontmatter `objectives` render automatically inside a glass **Lesson objectives** card beneath the introduction.
3. **Numbered teaching scenes**: each starts with a fenced ```` ```atlas-scene ```` YAML block, followed by a heading (`## ...`), concise prose citing objectives via `[LO: A]`, optional ```` ```atlas-callout ```` cards, optional ```` ```atlas-cue ```` mid-scene state deltas interleaved right above the paragraphs they illustrate, and optional ```` ```atlas-demo ```` interactive widgets.

```yaml
---
id: my-topic
title: Clear descriptive lesson title
schema: 2
status: draft              # omit once peer-reviewed & approved; optional on local/draft lessons
summary: One-sentence description for the library drawer and import summary.
entryScene: overview       # optional; ID of an atlas-scene (requires >= 1 remaining instructional scene)
objectives:                # 1..12 items; IDs A..Z
  - id: A
    text: Trace the neural pathway from retina to ...
  - id: B
    text: Distinguish ventral identity computations from ...
visuals:                   # optional; <= 16 declared supplementary images recommended (not schema-capped)
  - id: my-figure
    type: image
    asset: lessons/my-topic/my-figure.png   # packaged local media under public/media/
    alt: Full accessible description of the figure content.
    caption: Short figure caption shown below the image or visual tab.
    credit: Brain Atlas contributors (derived diagram)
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
  use: [lgn, v1, optic-radiation]
  terms:
    - id: prosopagnosia
      term: prosopagnosia
      aliases: [face blindness]
      definition: Selective impairment in recognizing familiar faces despite intact low-level vision and object perception.
entityNotes:               # optional; lesson-wide "In this lesson" anatomy pop-up notes (Schema v2)
  - entity: region.v1
    note: Primary cortical landing zone where left and right visual hemifields first arrive separately.
autoLabelProse: false      # optional; true enables up to 4 viewport-aware priority-1 pills from tagged prose refs
---
```

### Mandatory `entryScene` & `fidelity` Completeness
- If `entryScene` is specified, it must reference an authored `atlas-scene` ID **and** leave at least `>= 1` remaining instructional scene.
- Every `atlas-scene` must declare a non-empty `fidelity` list. An `atlas-cue` inherits its parent scene's `fidelity` and only needs extra `fidelity` IDs when adding new entities, `markers`, `cascade`, or `atlas-demo` coverage:
  - every visible entity's curated `fidelity` ID from `public/data/entities.json`,
  - `fidelity.lesson-annotations` whenever `markers`, `surfacePatches`, `streamlineHighlights`, or `labels[].anchorMni` is non-empty,
  - `fidelity.chronometric-cascade` whenever `cascade` is non-null, and
  - `fidelity.lesson-demos` whenever any `atlas-demo` block appears in the scene.

---

## Authoring Aids & Asset Safety

### Authoring Aids (Workflow 1 — zero code edits)
- **Self-contained author pack:** attach [`docs/LLM_LESSON_AUTHOR_PACK.md`](../docs/LLM_LESSON_AUTHOR_PACK.md) to any LLM session for the full live catalog dump (entities, camera presets, fibre filter presets, fidelity IDs, glossary IDs). Regenerate after catalog edits via `npm run generate:author-pack`.
- **Standalone CLI validator:** validate any draft Markdown lesson (and optional local companion image directory) without launching the browser:
  ```bash
  npm run validate:lesson -- <lesson.md> [--assets-dir <dir>] [--json]
  ```
- **Memory-only Companion images:** when testing a draft in **Open lesson**, attach local files for unbundled `asset:` visuals via **Companion images** (`<= 200 KiB` strict static UTF-8 SVG, `<= 750 KiB` PNG/WebP/JPG/JPEG). Files stay strictly in memory (never uploaded or persisted). Unbundled and unattached `asset:` references fail with `import.visual.unbundled-asset`.
- **Production-safe camera capture:** use **Copy camera pose** (`#copy-camera-pose` under Atlas **Viewer controls → Camera**) to copy the exact current rendered pose as ready-to-paste Schema v2 `camera:` YAML without development debug hooks.

### Packaged Assets vs. Remote HTTPS Visuals & Safety Caps
- **Markdown limit:** `<= 512 KiB` (`524288` UTF-8 bytes), no raw HTML, no YAML anchors/aliases, and no base64/`data:` image URIs.
- **Prefer packaged assets** under `public/media/lessons/<slug>/<file>.(png|jpg|jpeg|webp|svg)` referenced via `asset: lessons/<slug>/<file>.ext`. They work offline with zero external host consent prompts.
- **Exact inline image matching:** every `![alt](url)` in Markdown prose must match its frontmatter `visuals[]` entry **byte-for-byte** on both `alt` and URL (`asset:lessons/<slug>/<file>.ext` or `visual.src`).
- **Remote HTTPS visuals:** must use credential-free `https://` URLs for both `src` and `source`. External hosts are disclosed before activation and fetched with `no-referrer` only after opening.
- **SVG & raster caps:** packaged or companion SVGs must be strict static UTF-8 (`<= 200 KiB`, zero `<script>`, `on*=` attributes, `href`/`xlink:href`/`src`, external/`data:`/`blob:` URIs, CSS `@import`/`image-set`, or `<!DOCTYPE>`). Rasters (`.png`, `.jpg`, `.jpeg`, `.webp`) must be `<= 750 KiB`.

---

## Optional Inline Glossary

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

- **Built-in global IDs (`glossary.use`):** defined in `src/lesson/glossary.json` (see [`docs/LLM_LESSON_AUTHOR_PACK.md`](../docs/LLM_LESSON_AUTHOR_PACK.md) Section 5.7 for the live 23-term vocabulary, including separate `evoked-potential`, `n170`, `m170`, and `n250` entries). Nothing is selected implicitly.
- **Local precedence:** a local record in `glossary.terms` with the same `id` overrides the selected global definition **only in this lesson**; global records are never mutated.
- **Bounds & validation:** at most **64** entries in `use`, **64** in `terms`, and **64** effective terms combined; at most **8** `aliases` per record; at most **80** Unicode code points per `id`, `term`, or alias (no outer whitespace, line breaks, or ASCII control chars); at most **600** Unicode code points per plain-text `definition`. Unknown global IDs, duplicate local IDs, blank text, unknown keys, and **case-insensitive Unicode spelling collisions** reject the lesson.
- **Inert plain-text rendering:** definitions render strictly as inert plain text—markup characters appear literally. Only the first eligible prose occurrence of each term becomes an interactive glossary button.

---

## Anatomy Card Notes (`entityNotes`)

Schema v2 adds an optional `entityNotes` array on both **frontmatter** (lesson-wide context) and **`atlas-scene`** (scene-specific context) to supply learner-facing context shown under **In this lesson** at the top of anatomy pop-up cards:

```yaml
entityNotes:
  - entity: region.fg4
    note: Lateral to the mid-fusiform sulcus; probabilistically corresponds with middle fusiform face cortex (mFus-faces) in ventral visual processing.
  - entity: landmark.optic-chiasm
    note: Midline sorting junction where nasal-retina axons cross so each hemisphere receives one visual hemifield.
```

- **Shape:** array of `{ entity, note }` objects (`additionalProperties: false`).
- **Bounds:** max **64** entries per array; `note` is **1..600** inert plain-text characters (no HTML or Markdown parsing).
- **Accepted targets:** any accepted catalog entity or inspectable ID (base entities, optional Jülich regions, and inspectable-only landmarks from `public/data/entities.json`). Scene entries override frontmatter; exact ID beats canonical owner ID. Cards currently display **In this lesson** notes on the curated inspectables (notes on base or optional entities without cards validate cleanly).
- **Snapshot boundary:** `entityNotes` is presentation metadata **frozen outside canonical snapshot v5**—it never alters renderer state, camera, visibility, or `scene-state.js` serialization.
- **Tone rule:** follow Invariant #1—write concise neuroscience role explanations (why this structure matters *in this lesson*), not filter mechanics, streamline counts, or atlas-gap apologies.

---

## Inline Prose Entity References

Link anatomical mentions directly in teaching prose to transient 3D highlights and label pills without mutating canonical scene state:

- **Syntax:** `[[entity:region.fg4|FG4]]` (custom display text after `|`) or `[[entity:region.fg4:R]]` (optional `:L`/`:R` hemisphere suffix on `bilateral` entities only; omitted display text falls back to the catalog label).
- **Where allowed:** validated in the introduction, scene prose, `atlas-callout` prompts/answers, and `atlas-demo` prompts. References inside fenced code blocks, inline code spans, headings, links, and images are skipped verbatim (avoid putting `[[entity:...]]` in headings or link text, where it renders literally). Display labels reject control and Unicode bidi override characters.
- **Interaction:** hover, keyboard focus, or tap reveals a transient 3D highlight and label pill (`lbl3d-transient` slot) for visible targets without changing canonical camera, visibility, or selection state. Click opens the anatomy card for available inspectables (including `:L`/`:R` refs) or pins/unpins the 3D highlight for visible non-inspectable targets. Refs whose targets are hidden in the current view (or non-inspectable without WebGL) render disabled honestly.
- **Viewport-aware auto-labeling:** set optional `autoLabelProse: true | false` on frontmatter or `atlas-scene` (scene overrides frontmatter; default `false`). When enabled, up to **4** currently visible prose-referenced structures receive viewport-aware `priority: 1` label pills inside `src/ui/label-layout.js`'s collision cap.
- **Snapshot boundary:** inline prose entity references and `autoLabelProse` stay **outside canonical snapshot v5**.

---

## Directives Reference

### 1. `atlas-scene` (Complete Scene State)
Defines a scene's initial camera, visible structures, fidelity disclosures, pop-up notes, and stage chrome:

````yaml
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
  emphasized: [region.fg2:R, region.fg4:R]   # primary tier; supports :L / :R on bilateral regions & tracts
  secondary: [region.fg2:L, region.fg4:L]    # optional graded bilateral tier (disjoint from primary selection: selected/emphasized)
  subparts: []                               # anterior subparts when pathway.anterior is visible
  strength: 0.7
autoLabelProse: true       # optional per-scene override (true | false); default false / frontmatter value
labels:
  - target: mfs-right
    text: Mid-fusiform sulcus (R)
  - target: region.fg4:R
    text: mFus-faces / FFA-2 (FG4 R)
    anchorMni: [41, -48, -19]  # optional exact MNI label pin in [-250, 250] (e.g., upper vs. lower calcarine banks on region.v1:L/R)
markers:                   # schematic annotations (MUST declare fidelity.lesson-annotations!)
  - id: mfs-right
    kind: sulcus
    label: Mid-fusiform sulcus (R)
    pointsMni: [[38, -68, -14], [37.5, -58, -16], [37.5, -48, -18.5], [38.5, -39, -20]]
entityNotes:               # optional scene-specific "In this lesson" card notes
  - entity: region.fg4
    note: Lateral to the mid-fusiform sulcus; probabilistically corresponds with middle fusiform face-selective territory.
turntable:
  speedDegPerSec: 0        # keep 0 on detailed labeled views; reserve 3–5 deg/s for unannotated overviews
cutaway: 0
tissueOpacity: 0.14
playback: { playing: false, speed: 65, settled: true }
fidelity: [fidelity.cortex, fidelity.julich-regions, fidelity.lesson-annotations]
controls: { mode: look }   # 'guided' | 'look' | 'explore'
layout: dominant           # 'dominant' | 'split' | 'detail'
```
````

#### Anterior Subpart IDs (`selection.subparts`)
When `pathway.anterior` is active, target schematic eye, optical, or optic nerve/tract subsets via:
- `anterior.optics`, `anterior.retina`
- `anterior.crossing`, `anterior.uncrossed`
- `anterior.left-hemifield`, `anterior.right-hemifield`
- `anterior.left-nasal-to-right-lgn`, `anterior.right-temporal-to-right-lgn`, `anterior.right-nasal-to-left-lgn`, `anterior.left-temporal-to-left-lgn`

#### Coordinate Spaces (`sceneFromMni` — MNI RAS mm vs. Scene mm)
- **`markers[].mni` and `markers[].pointsMni`** use **MNI/ICBM RAS millimetres** `[R, A, S]` (`+R` right, `+A` anterior, `+S` superior) under the single `mniGroup` transform.
- **`camera.position` and `camera.target`** use **Three.js scene millimetres** mapped by `sceneFromMni`: `scene_x = mni_x`, `scene_y = mni_z - 5`, `scene_z = -(mni_y + 17.5)` (`+x` right, `+y` superior, **`+z` posterior**).
- Never copy MNI coordinates directly into `camera.position`/`target` (or vice versa); use **Copy camera pose** (`#copy-camera-pose`) in Atlas **Viewer controls → Camera**.

#### Fibre Endpoint Filters (`fibreFilter`) — All 157 Jülich Regions & Snapshot v5 Controls
- `fibreFilter` accepts either a named preset ID from `public/data/fibre_filter_presets.json` or a custom query object with **`preset: null`**, `mode` (`all` | `touches-any` | `connects-within` | `connects-between`, where `connects-between` tests unordered geometric membership), `setA`, and `setB`.
- Custom selectors (`setA` / `setB`) accept **all 157 Jülich-Brain v3.0.3 MPM regions** (the 45 default regions + all 112 optional regions, 314 bilateral labels) plus `endpoint.unknown` and `endpoint.ambiguous`.
- **Dual-tier display (`display` & `contextOpacity`):** set optional `display: isolate | highlight` (default `'isolate'`). `'highlight'` keeps non-matching visible fibres on screen as dimmed shared-vertex context at `contextOpacity` (`0..0.5`, default `0.14`) so target pathways remain legible inside their surrounding anatomy.
- **Compound / per-tract rules (`combine` & `rules`):** optionally combine multiple sub-queries with `combine: or | and` (default `'or'`) and `rules: [{ target, mode, setA, setB }]`, where `target` is `null` (all eligible layers), `'layer.swm'`, or a `tract.*` entity ID. When `rules` is non-empty, set `preset: null` and top-level `mode: all`.
- **Prose hygiene:** remember Core Editorial Invariant #1—keep `fibreFilter` syntax, operator names, `rules`, and streamline counts out of student-facing prose, captions, and `check` answers.

#### Schematic Lesson Markers (`markers`), Conformal Overlays & `fidelity.lesson-annotations`
- Marker kinds: `lesion` and `locus` (default to an in-place translucent halo, subtle crossed 3D rings, and pinpoint; opt into `surface: true` to project a soft-edged cortical surface patch ~1.68× nominal radius when `layer.cortex` is visible and within `max(20, 1.5 * radiusMm)` mm; default radius `10` mm, range `3..24`), `landmark` (small point marker, default `5` mm), and `sulcus` (tapered sulcal trough ribbon through `pointsMni: [[x,y,z], ...]`, `2..8` points). Max **6** markers per scene/cue; unique IDs not colliding with catalog entity or inspectable IDs; `label` `<= 64` chars, optional `note` `<= 240` chars.
- Exact MNI label pins (`labels`): `labels: [{ target, text?, anchorMni: [x, y, z] }]` (`[-250, 250]` mm) pins a label to a specific MNI RAS mm coordinate (requires `fidelity.lesson-annotations`).
- Conformal sub-region patches (`surfacePatches`): `[{ id, target, centerMni, radiusMm, normalAxis?, normalMinDot?, color?, intensity? }]` — max **8** on scene/cue/step and max **4** per `(region.*, hemi)`; `target`: `layer.cortex` (no `:L`/`:R`, snap gate `max(24, 1.6 * radiusMm)` mm, hidden when `layer.cortex` is excluded) or `region.*[:L/R]` (e.g., upper vs. lower calcarine banks on `region.v1:L`/`R`, never `layer.cortex`); `centerMni` in `[-250, 250]`; `radiusMm: 2..40`; optional overflow-safe unit-normalized `normalAxis` + `normalMinDot` (`-1..1`, default `0.15`) facing-direction filter; `intensity: 0.1..1` (default `0.85`).
- Local streamline neighborhoods (`streamlineHighlights`): `[{ id, target, centerMni, radiusMm, color?, kind? }]` — max **6** on scene/cue/step; `centerMni` in `[-250, 250]`; `target`: `pathway.optic-radiation` (no `:L`/`:R`, mirrored right OR exception) or `tract.*[:L/R]`; `radiusMm: 4..50`; `kind: highlight | disconnection`.
- **Snapshot boundary:** `anchorMni`, `markerSurface` (`markers[].surface`), `surfacePatches`, and `streamlineHighlights` live together in frozen `visualOverlays` **outside canonical snapshot v5**; coordinates are MNI/ICBM RAS mm under the single `mniGroup` transform.
- Any scene or cue with non-empty `markers`, `surfacePatches`, `streamlineHighlights`, or `labels[].anchorMni` **MUST** include `fidelity.lesson-annotations` (schematic MNI teaching overlays—never patient MRI lesion masks, subject fMRI probability maps, measured functional borders, or clinical tractography disconnections). `selection.emphasized` accepts entity IDs (`:L`/`:R` only on `bilateral` regions/tracts—never `pathway.optic-radiation` or `layer.swm`, which is `global`). Quote any YAML string containing `: `.
- **Graded bilateral asymmetry (`selection.secondary`):** pair optional `selection.secondary: [...]` alongside primary `selection.emphasized: [...]` to express `R > L` or `L > R` dominance **on visible bilateral hemispheres** (it does not override visibility or hemisphere filters). `secondary` must be **disjoint** from primary selection (`selection.selected` and `selection.emphasized`) per effective hemisphere, accepts `:L`/`:R` on `bilateral` entities only, and is stored **outside canonical snapshot v5**.

#### Chronometric Stage Wave (`cascade`) & `fidelity.chronometric-cascade`
Use `cascade` (on `atlas-scene` or `atlas-cue`, or `cascade: null` on a cue to settle an inherited wave) when teaching millisecond temporal sequence:

```yaml
cascade:
  cycleMs: 4400            # 1000..15000
  mode: loop               # optional: 'loop' (default) | 'once' | 'manual'
  trigger: auto            # optional: 'auto' (default) | 'scroll' | 'click'
  stages:                  # 2..8 items
    - label: V1 & V2 contour grouping   # <= 64 chars
      atMs: 60             # 0..2000, non-decreasing
      targets: [region.v1:R, region.v2:R]   # 1..12 refs
      bridges: [layer.swm]                  # 0..8 refs
    - label: OFA part gateway
      atMs: 90
      targets: [region.lop:R, region.loa:R]
```

- Any scene or cue with non-null `cascade` **MUST** include `fidelity.chronometric-cascade`.
- Any scene with an `atlas-demo` block **MUST** include `fidelity.lesson-demos`.
- Every target/bridge ID must resolve in catalogs or scene markers (never qualify `global` entities like `layer.swm` with `:L`/`:R`).
- **Interactive cascade controls:** optional `mode: loop | once | manual` and `trigger: auto | scroll | click` drive the steady stage scrubber plus **Play/Pause/Prev/Next** controls near `#stage-cascade`. `mode: manual` hides Play (stepped Prev/Next and stage dots only); `trigger: scroll` starts paused and maps scene scroll progress across stages until the user presses Play; `trigger: click` starts paused on stage 1; Play is disabled whenever effective playback forbids motion (`playback.playing: false`, `playback.settled: true`, Skip, or reduced motion) while manual stepping stays available. Active-stage 3D label pills receive `.is-cascade-active` highlighting, cycle wrap-around avoids any `"cycle reset"` readout flash, and clearing to `cascade: null` clears active highlights immediately. `mode` and `trigger` remain playback-control metadata **outside canonical snapshot v5**.
- **Continuous traveling-dot wavefront (`fidelity.chronometric-cascade`):** when a scene or cue activates `cascade`, the renderer drives illustrative continuous traveling-dot pulses along declared `bridges` (`src/renderer/wavefront.js`: `cascadeBridgePoints`, `cascadeWavePoints`, `bridgeTransits`, `regionWaves`). `layer.swm` remains **strictly in-place zero-mean** (temporal envelope modulation only—no net travel), and Atlas / non-cascade association impulses keep their explicit **50/50** bidirectional assumption. Do not present cascade waves or inter-stage `bridges` as measured single-axon polarity or real-time conduction velocity.
- Omit `speedNote` unless supplying a custom qualitative label (`<= 64` chars): the runtime computes and displays the real cycle slowdown multiplier (`~N× slowed`, or `order only · not to scale`).

### 2. `atlas-cue` (Mid-Scene Progressive Focus Delta & Storyboards)
Interleave `atlas-cue` blocks inside a scene's prose so scrolling past a cue anchor—or clicking its pill button—smoothly updates camera framing, `:L`/`:R` highlighting, focus labels, markers, caption, legend, or visual panel without breaking reading flow.

````yaml
```atlas-cue
id: right-dominance
label: Highlight right lateral FFA dominance
trigger: both              # optional: 'scroll' | 'click' | 'both' (default 'both')
group: lateralization      # optional stable ID grouping sibling cues as segmented controls
caption: Face-selective cortex overlapping probabilistically with pFus (FG2) and mFus (FG4) often shows stronger, more consistent right-hemisphere responses.
legend: [region.fg2, region.fg4]
camera:
  position: [112, -112, 82]
  target: [34, -22, 34]
  transition: { kind: ease, durationMs: 650 }
selection:
  selected: null
  emphasized: [region.fg2:R, region.fg4:R]
  secondary: [region.fg2:L, region.fg4:L]
  strength: 0.85
labels:
  - target: region.fg4:R
    text: Right mFus-faces (FG4)
  - target: region.fg2:R
    text: Right pFus-faces (FG2)
steps:                     # optional 2..8 ordered storyboard steps inheriting the parent cue's merged directive
  - id: bilateral-base
    label: Both hemispheres
    selection: { selected: null, emphasized: [region.fg4:R, region.fg4:L] }
  - id: right-dominant
    label: R > L asymmetry
    selection: { selected: null, emphasized: [region.fg4:R], secondary: [region.fg4:L] }
```
````

Cues inherit every unspecified axis from their parent `atlas-scene` (not sequentially from previous cues), and accept: `trigger` (`scroll | click | both`, default `both`; `scroll` activates automatically on scroll while its pill button stays an accessible click/keyboard jump-to-checkpoint override shared with `both`, whereas `click` ignores scroll and yields only to later scroll-eligible cues), `group` (`<stableId>` for segmented cue controls), `steps` (`2..8` `{ id, label, ...delta }` items inheriting the parent cue's merged directive), `showAdd`, `showRemove`, `hemispheres`, `fibreFilter`, `cutaway`, `tissueOpacity`, `playback`, `selection` (including `secondary`), `labels` (including `anchorMni`), `markers`, `surfacePatches`, `streamlineHighlights`, `cascade` (including `cascade: null`), `turntable`, `visual`, `layout`, and extra `fidelity` IDs. `trigger`, `group`, `steps`, `selection.secondary`, and `visualOverlays` (`anchorMni`, `markerSurface`, `surfacePatches`, `streamlineHighlights`) stay outside canonical snapshot v5.

### 3. `atlas-callout` (Glass Pedagogical Panes)
- `kind`: `predict` | `check` | `retrieval` | `transfer` | `boundary` | `note`
- `title`: concise heading (`1–120` chars)
- `objectives`: optional unique list of declared LO letters (`[A, C]`, `<= 12`)
- `prompt`: non-empty Markdown body (no raw HTML or unsafe URLs)
- `answer`: optional collapsible explanation (`<details>Reveal explanation</details>`)

### 4. `atlas-demo` (CSP-Safe Interactive Demonstrations)
Embed any of the **9** interactive 2D widgets directly inside a scene without scripts or raw HTML (all require `fidelity.lesson-demos` in the scene's `fidelity` list, plus shared required `kind`, `title` `1..120`, `caption` `1..280`, and optional `prompt`). Every demo card supports **Expand** and **Zoom 2×** inside the interactive lightbox (`#visual-lightbox-demo-host`):
- **`kind: image-flip`**: toggles a declared `visual` (`asset:` or HTTPS) between upright and `180°` rotated states, optionally synced with `cueUpright` and `cueInverted` cue IDs in the same scene.
- **`kind: composite-face`**: stacks `topVisual` above `bottomVisual` across an aligned seam with **Align / Offset** toggle and smooth horizontal misalignment slider.
- **`kind: receptive-field`**: interactive ON/OFF-center vs. surround ganglion-cell explorer (`defaultCellType?`: `on-center|off-center`; `spot` or `edge` stimulus slider + qualitative spike raster), driven by `src/ui/receptive-field-demo.js`.
- **`kind: visual-field-lesion`**: interactive binocular perimetry chart (`sites` array of `2..6` items with `leftEyeLoss` / `rightEyeLoss` patterns and optional `cue` IDs) syncing visual-field defects with 3D pathway lesion cues.
- **`kind: methods-explorer`**: log-log spatial × temporal resolution chart across 9 modalities highlighting the 5 `universal-brain`-aligned modalities (`ecog` [iEEG/ECoG], `meg`, `eeg`, `fnirs`, `fmri`). Optional `defaultMethod` (`single-unit|two-photon|ecog|meg|eeg|fnirs|fmri|dmri|lesion-tms`), `highlightUniversalBrain` (`boolean`).
- **`kind: cortical-column`**: interactive laminar microcircuit explorer across M/P/K channels and V1 layers. Optional `defaultChannel` (`all|magnocellular|parvocellular|koniocellular`), `defaultLayer` (`all|L1|L2-3|L4A|L4B|L4Ca|L4Cb|L5|L6`), `cueMagnocellular`, `cueParvocellular`, `cueKoniocellular` (`stableId`).
- **`kind: eye-optics-8ch`**: traces all 8 channels (L/R eye × 4 visual-field quadrants) through horizontal+vertical inversion, chiasm, Meyer's loop vs. parietal split, and inverted contralateral calcarine banks. Optional `defaultEye` (`both|left|right`), `defaultQuadrant` (`UL|UR|LL|LR`), `cueLeftHemifield`, `cueRightHemifield`, `cueMeyersLoop` (`stableId`).
- **`kind: retinotopic-v1-warp`**: Schwartz complex-log conformal V1 warp with draggable fixation crosshair and radial acuity/chroma falloff. Optional `visual` (`stableId`), `defaultFixationX` (`-1..1`), `defaultFixationY` (`-1..1`), `cueLeftHemifield`, `cueRightHemifield` (`stableId`).
- **`kind: gabor-filter`**: 2D oriented Gabor kernel, 1D slice, and response always convolved over a synthetic procedural frontal-face luminance template. Optional `visual` (`stableId`, displayed only as an unfiltered reference thumbnail), `defaultBand` (`lsf|msf|hsf`), `defaultOrientationDeg` (`0|45|90|135`), `cueLsf`, `cueHsf` (`stableId`).

### 5. Inline Learning Objective References (`[LO: X]`)
Cite learning objectives anywhere in prose, lists, or callouts using `[LO: A]` or `[LO: A, B]`. Every cited ID must exist in frontmatter `objectives`, and renders as an interactive hover/keyboard-accessible badge with the objective definition.

---

## Visual Composition & Learner UX Playbook

Design every lesson around reading down the left prose column while glancing right at one sticky, unoccluded 3D stage.

1. **Keep figures graphic-first (never bake prose into pixels):** treat PNG/SVG diagrams as pure visual evidence. Keep embedded tags minimal and high-contrast (`>= 22–28 px` raster, `>= 15 px` SVG) in margins or corner badges outside faces/structures. Put multi-sentence explanations in Markdown prose, DOM `caption`s, and `atlas-callout` panes. Readers can click any figure or **Expand** to inspect it in the zoomable Lightbox (`2×`).
2. **Prefer `layout: dominant` + inline figures over abrupt `split` stage jumps:** keep `visual: atlas` and `layout: dominant` as your baseline so the WebGL stage keeps consistent proportions. Embed declared diagrams inline via `![alt matching visual.alt](asset:lessons/<slug>/<file>)` beside the paragraph discussing them; reserve `layout: split` for scenes needing continuous side-by-side 3D + 2D inspection on wide viewports.
3. **Anchor `atlas-cue` checkpoints cleanly to reading flow:** place each ```` ```atlas-cue ```` block immediately *above* the paragraph explaining that transition. Limit scenes to `1–3` crisp cues with smooth `ease` durations (`600–900 ms`). Use `trigger: scroll | click | both` (default `both`), `group: <stableId>` for segmented cue bars, and `steps` (`2..8` deltas) when stepping learners through a dense multi-part comparison.
4. **Label restraint, prose refs & hemisphere-specific highlighting:** keep `2–4` concise explicit labels per scene/cue (`<= 28` chars recommended, `<= 48` max) spread across separated regions so leader lines stay short and untangled. Tag inline anatomical mentions with `[[entity:region.fg4|FG4]]` (or `:R`/`:L` on bilateral entities) and enable `autoLabelProse: true` only where up to 4 viewport-aware `priority: 1` pills reinforce comprehension. Use `selection.secondary` alongside `selection.emphasized` to show `R > L` / `L > R` asymmetry on visible bilateral hemispheres. Hover highlights isolate `:L` vs `:R` across both 3D meshes and pills while clicking opens shared anatomy details.
5. **Turntable restraint:** reserve gentle `turntable` (`speedDegPerSec: 3–5`) strictly for unannotated establishing overviews (`entryScene`) with `controls: { mode: look }`. Speed auto-zeroes in `explore` mode and pauses on `prefers-reduced-motion`, user drag, transitions, or lost WebGL. Set `speedDegPerSec: 0` on all labeled, sulcal, or comparative scenes.
6. **Purposeful rendering & scene-to-scene handoff (zero dangling fiber bundles):** every displayed tract must show both its posterior and anterior target regions (or explicitly declared `locus` markers accompanied by `fidelity.lesson-annotations`), or narrow streamlines via `fibreFilter`. Open consecutive cortical scenes with a handoff filter linking the prior territory to the new target, then strip upstream context with a mid-scene `atlas-cue` for focused inspection. *(Remember: keep filter syntax and streamline counts out of student-facing prose!)*
7. **Cortical shell & hemisphere parity (`cutaway: 0` is full cortex):** `cutaway: 0` shows the intact translucent cortical surface (automatically clipped at the midsagittal plane for single-hemisphere `L`/`R` views), whereas `cutaway: 100` removes the shell completely. Pair single-hemisphere views with `cutaway: 0` (or light resection `15–30`) and `tissueOpacity: 0.11–0.14`.
8. **Scientific traceability & library registration:** checked-in lessons live in `src/lessons/<slug>.md`, are registered in `src/lessons/library.json` (with complete `media` provenance & license entries for local assets), and pair with `docs/lessons/<slug>-validation.md`. Run `npm run validate:lesson -- src/lessons/<slug>.md`, `npm run check:lessons`, `npm test`, and `npm run build:publish` before considering a lesson ready.
