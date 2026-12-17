# Write a Brain Atlas Lesson (`schema: 2`)

This skill helps you write a validated, interactive 3D visual-neuroscience lesson for Brain Atlas using Lesson Schema v2 (`schema: 2`). The author writes readable Markdown interspersed with strict declarative YAML directives; the runtime turns those directives into validated canonical scene snapshots (`schemaVersion: 3`), progressive mid-scene cues, glassmorphic callout panes, temporary focus labels, and schematic anatomical overlays without any inline scripts, raw HTML, or binary dumps.

Always check current entity IDs, camera presets, fibre filter presets, and fidelity IDs against the repository catalogs (`public/data/entities.json`, `public/data/julich_regions.json`, `public/data/fibre_filter_presets.json`, `public/data/fidelity.json`) before writing.

## File Structure

1. **Frontmatter YAML** (`--- ... ---`): metadata, learning objectives, declared visual assets (HTTPS or packaged repo assets), optional glossary definitions.
2. **Introduction prose & opening callouts**: concise hook (<= 150 words), optional `atlas-callout` (typically `predict` before you begin), and an optional overview `atlas-scene` registered via `entryScene`. Note: `objectives` from frontmatter automatically render inside a glass **Lesson objectives** card right beneath the introduction.
3. **Numbered teaching scenes**: each starts with a fenced ```` ```atlas-scene ```` YAML block, followed by a heading (`## ...`), concise prose citing objectives via `[LO: A]`, optional ```` ```atlas-callout ```` cards, and optional ```` ```atlas-cue ```` mid-scene state deltas interleaved with the paragraphs that discuss them.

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

### Packaged Assets vs. Remote HTTPS Visuals
- Prefer **packaged assets** under `public/media/lessons/<slug>/<file>.(png|jpg|jpeg|webp|svg)` referenced via `asset: lessons/<slug>/<file>.ext`. They work completely offline, trigger no external host consent prompts in the browser, and stay fast and dark-mode cohesive.
- Never put base64 or `data:` image URIs inside YAML or Markdown.
- When linking a packaged asset inline inside Markdown prose, use `![alt matching visual.alt](asset:lessons/<slug>/<file>.ext)`.
- Remote visuals MUST use credential-free `https://` `src` AND `source` attribution URLs. Any SVG packaged under `public/media/` MUST be self-contained with zero `<script>`, `on*=` attributes, or external/`data:` URIs (`<= 200 KiB` SVG, `<= 750 KiB` raster).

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
  speedDegPerSec: 5        # gentle orbital drift (-20..20 deg/s); auto-yields on user drag / reduced motion
cutaway: 85
tissueOpacity: 0.14
playback: { playing: false, speed: 65, settled: true }
fidelity: [fidelity.cortex, fidelity.julich-regions, fidelity.lesson-annotations]
controls: { mode: look }   # 'guided' | 'look' | 'explore'
layout: dominant           # 'dominant' | 'split' | 'detail'
```
```

#### Anterior Subpart IDs (`selection.subparts`)
When `pathway.anterior` is active, target individual schematic optic nerve/tract streams via:
- `anterior.crossing`, `anterior.uncrossed`
- `anterior.left-hemifield`, `anterior.right-hemifield`
- `anterior.left-nasal-to-right-lgn`, `anterior.right-temporal-to-right-lgn`, `anterior.right-nasal-to-left-lgn`, `anterior.left-temporal-to-left-lgn`

#### Schematic Lesson Markers (`markers`) & `fidelity.lesson-annotations`
- Marker kinds: `lesion` (sphere, default radius 10 mm), `locus` (haloed sphere, default radius 10 mm), `landmark` (point sphere, default 5 mm), and `sulcus` (open 3D curve `pointsMni: [[x,y,z], ...]`). Coordinates are MNI/ICBM RAS millimetres; markers stay strictly under the single `mniGroup` transform.
- Any scene or cue containing one or more `markers` **MUST** include `fidelity.lesson-annotations` in its `fidelity` list so learners know those loci/sulci are schematic teaching approximations rather than atlas meshes.
- Marker IDs must be unique within the scene and must not collide with catalog entity or inspectable IDs. Markers can be targeted in `labels`, while `selection.emphasized` accepts entity IDs (and `:L`/`:R` only on `bilateral` regions/tracts—not `pathway.optic-radiation`). Quote any YAML string containing `: `.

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

Cues inherit every unspecified axis from their parent `atlas-scene` (not sequentially from previous cues), and can declare `showAdd`, `showRemove`, `hemispheres`, `fibreFilter`, `cutaway`, `tissueOpacity`, `playback`, `selection`, `labels`, `markers`, `turntable`, `visual`, `layout`, and extra `fidelity` IDs.

### 3. `atlas-callout` (Glass Pedagogical Panes)
Structured pedagogical callouts render in distinct translucent glass cards:
- `kind`: `predict` | `check` | `retrieval` | `transfer` | `boundary` | `note`
- `title`: concise heading (1–120 chars)
- `objectives`: optional list of referenced LO letters (`[A, C]`)
- `prompt`: Markdown body
- `answer`: optional collapsible explanation (`<details>Reveal explanation</details>`)

### 4. Inline Learning Objective References (`[LO: A]`)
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
   - Always run `npm run check:lessons`, `npm test`, and `npm run build:publish` before considering a lesson ready.
