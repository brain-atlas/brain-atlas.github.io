# Brain Atlas — LLM Lesson Author Pack

> **Auto-generated.** Schema **v2** · Snapshot **v5** · Regenerate with `npm run generate:author-pack` (do not hand-edit).

Attach this file to any LLM session to author a validator-ready Brain Atlas lesson (Workflow 1, zero code edits).

**Contents:** [1. Prompt Starter & Loop](#1-copy-paste-llm-prompt-starter--workflow-1-loop) · [2. Hard Constraints](#2-hard-constraints--parser-traps) · [3. Directive Reference](#3-schema-v2-directive-reference) · [4. Minimal Template](#4-minimal-valid-lesson-template) · [5. Live Catalogs](#5-complete-live-catalog-reference)

---

## 1. Copy-Paste LLM Prompt Starter & Workflow 1 Loop

```text
Author ONE self-contained Brain Atlas lesson.md (Schema v2, Snapshot v5, status: draft).
Topic & audience: [INSERT TOPIC, LEVEL, AND LEARNING GOALS]
Rules:
- Prose, captions, and check answers teach neuroscience ONLY; Model & sources owns provenance, dataset gaps, streamline counts, filter syntax, and model assumptions.
- No raw fidelity IDs, filter operators (touches-any/connects-within/connects-between), streamline counts, or atlas-gap excuses in student-facing prose.
- Unpack specialist terms/abbreviations (e.g., N170, TMS, Gabor, decussation, saccades, hemifield) on first use or via glossary.use / glossary.terms.
- Scaffold segregated baseline anatomy before integration; keep entry/closing hero scenes uncluttered with a clear whole-system takeaway.
- Optional entityNotes ([{ entity, note }] for "In this lesson" cards), inline prose refs ([[entity:region.fg4|FG4]], [[entity:region.fg4:R]]; autoLabelProse: true|false, max 4 priority-1 pills), atlas-cue trigger/group/steps, cascade mode/trigger, selection.secondary, and visualOverlays (labels anchorMni, surfacePatches, streamlineHighlights) stay outside snapshot v5.
- Use ONLY IDs listed in Section 5; declare complete show and fidelity lists per scene (add fidelity.lesson-annotations for markers, surfacePatches, streamlineHighlights, or labels[].anchorMni; fidelity.chronometric-cascade for cascade traveling-dot wavefronts; fidelity.lesson-demos for atlas-demo). Keep layer.swm strictly zero-mean in place; Atlas/non-cascade association impulses stay 50/50.
- Qualify :L/:R and hemispheres.entities ONLY on bilateral entities; quote YAML strings containing ": "; no raw HTML or YAML anchors/aliases.
- Custom fibreFilter allows ALL 157 Jülich regions (45 default in 5.3 + 112 optional in 5.4) plus endpoint.unknown and endpoint.ambiguous; optional v5 fields add display: isolate|highlight, contextOpacity (0..0.5, default 0.14), combine: or|and, and rules: [{ target, mode, setA, setB }] (target: null, layer.swm, or tract.*; preset: null and mode: all when rules is non-empty).
- Output the full lesson.md in one fenced markdown block, plus any required companion images or https:// sources.
```

### Workflow 1 loop
1. Open **Lessons → Open lesson Markdown** in Brain Atlas, paste or select `lesson.md`, and attach any local `asset:` files under **Companion images** (memory-only).
2. Click **Validate lesson**, fix any line/column diagnostics, **Download lesson** to keep a copy, then click **Open lesson**.
3. Inspect on desktop, compact (`390×844`, single `#page-scroll`), reduced-motion, and `?no-webgl=1` fallback.
4. *(CLI check in a checkout)*: `npm run validate:lesson -- <lesson.md> [--assets-dir <dir>] [--json]`

> Passing validation confirms contract compliance only—not scientific approval or publication clearance.

---

## 2. Hard Constraints & Parser Traps

- **Prose vs. Model & sources:** Student-facing prose, captions, `check` answers, and `entityNotes` teach neuroscience. Never cite raw fidelity IDs, filter operators, streamline counts, or atlas-gap excuses in teaching prose; disclose limits in plain conceptual language only when needed to prevent misconception, keeping technical caveats in **Model & sources**.
- **Schema, lifecycle & size:** Require `schema: 2` (v1 rejected); set `status: draft` (lifecycle only, never fidelity). File must be non-empty and `<= 512 KiB` (`524288` UTF-8 bytes).
- **YAML & HTML safety:** Exactly one leading `--- ... ---` block, unique keys, **no anchors/aliases**, quote strings with `: ` or leading `@ # [ { ! * &`. No raw HTML; external links/images must be credential-free `https://` (`#fragment` allowed).
- **Visuals:** External HTTPS needs `id, type: image, src, alt, caption, credit, source` (`aspectRatio?`). Local companion asset needs `id, type: image, asset: lessons/<slug>/<file>.(svg|png|webp|jpg|jpeg)` (lowercase, no `..`), `alt, caption, credit` (`source?, aspectRatio?`). Limits: `<= 200 KiB` strict static UTF-8 SVG (no scripts/`on*`/external or `data:` URIs/`<!DOCTYPE>`), `<= 750 KiB` raster. Inline `![alt](url)` must match `visuals[]` byte-for-byte.
- **Complete `show` & `fidelity`:** Each `atlas-scene` declares full `show` and non-empty `fidelity`. Each `atlas-cue` uses `showAdd`/`showRemove`, inherits parent scene `fidelity`, and only needs extra `fidelity` IDs when adding new entities, `markers`, `cascade`, or `atlas-demo` coverage.
- **Hemispheres & filter scope:** `:L`/`:R` and `hemispheres.entities` apply ONLY to `bilateral` entities—never `global` (`layer.swm`, `pathway.optic-radiation`) or `none` (`layer.cortex`, `layer.labels`, `pathway.anterior`). Custom `fibreFilter` accepts **all 157 Jülich regions** (45 default in Section 5.3 + 112 optional in Section 5.4) + `endpoint.unknown` / `endpoint.ambiguous`. Dual-tier `display: isolate|highlight` dims non-matching fibres at `contextOpacity` (`0..0.5`, default `0.14`); compound `combine: or|and` + `rules: [{ target, mode, setA, setB }]` (`target`: `null`, `layer.swm`, or `tract.*`) require `preset: null` and top-level `mode: all` when `rules` is non-empty.
- **Coordinates:** `markers[].mni` / `pointsMni`, `labels[].anchorMni`, and overlay `centerMni` use **MNI RAS mm** `[R, A, S]`. `camera.position` / `target` use **Three.js scene mm**: `scene_x = mni_x`, `scene_y = mni_z - 5`, `scene_z = -(mni_y + 17.5)` (`+z` posterior). Capture poses via **Copy camera pose** (`#copy-camera-pose`).
- **Directives & turntable:** `atlas-scene`, `atlas-cue`, `atlas-callout`, `atlas-demo` must be root-level (`atlas-cue`/`atlas-demo` inside a scene). `turntable.speedDegPerSec` (`-20..20`) auto-zeroes in `explore` mode and pauses on reduced-motion, drag, transitions, or lost WebGL.
- **Honesty rules:** Anterior eye→chiasm→LGN is schematic. Optic radiation is data-derived on L with **R mirrored at runtime**. Association tracts (ICBM 2009a RAS+) use **modeled 50/50 direction** (streamline order ≠ measured polarity). `layer.swm` (short-range tractography contours) uses **zero-mean undirected vibration** with no U-fibre certification. Display speeds (40 MNI mm/s at speed 70) are illustrative, not firing rates.

---

## 3. Schema v2 Directive Reference

Stable ID: `^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*$`. LO ID: `^[A-Z]$` (cite as `[LO: A]` or `[LO: A, B]`).

### 3.1 YAML Frontmatter

| Key | Req | Notes |
|---|---|---|
| `title`, `schema` | yes | Non-empty title; `schema: 2` |
| `id`, `status`, `summary` | no | Stable ID; `status` only `draft`; short summary |
| `entryScene` | no | Scene ID shown pre-scroll (requires `>= 1` remaining scene) |
| `objectives` | no | `1..12` items: `{ id: "A", text }` (`<= 300` chars) |
| `glossary` | no | `{ use: [globalId...], terms: [{ id, term, aliases?, definition }] }` (`<= 64` effective; term/alias `<= 80`; def `<= 600` plain text) |
| `entityNotes` | no | `<= 64` items: `{ entity, note }` (`1..600` plain text) for "In this lesson" cards (5.2–5.4); scene overrides frontmatter; outside snapshot v5 |
| `autoLabelProse` | no | `true\|false` (default `false`); up to 4 viewport-aware `priority: 1` pills from prose refs (outside snapshot v5) |
| `visuals` | no | Recommended `<= 16` HTTPS or companion `asset:` image records (not schema-capped) |

### 3.2 `atlas-scene` (required, `>= 1` block)

| Key | Req | Type / Constraints |
|---|---|---|
| `id`, `visual`, `controls`, `layout` | yes | Unique ID; `atlas` or visual ID; `{ mode: guided\|look\|explore }`; `dominant\|split\|detail` |
| `camera` | yes | Preset ID (5.1) OR `{ position: [x,y,z], target: [x,y,z], transition?: { kind: instant\|ease, durationMs?: 0..30000 } }` (scene mm) |
| `show`, `fidelity` | yes | Complete entity ID list (5.3–5.4); unique fidelity IDs (5.6) |
| `title`, `caption`, `legend` | no | Non-empty title; caption `<= 280`; legend `off\|auto\|[1..16 ids]` |
| `hemispheres` | no | `{ global?: { L, R }, entities?: { "<bilateralId>": { L, R } } }` |
| `fibreFilter` | no | Preset ID (5.5) OR `{ preset: id\|null, mode: all\|touches-any\|connects-within\|connects-between, setA, setB, display?: isolate\|highlight, contextOpacity?: 0..0.5, combine?: or\|and, rules?: [{ target, mode, setA, setB }] }` (`preset: null` for custom; `contextOpacity` default `0.14`; `target`: `null`, `layer.swm`, or `tract.*`, with `mode: all` when `rules` is non-empty) |
| `cutaway`, `tissueOpacity` | no | `0..100` (`0` = intact hemisphere-clipped cortex); `0..1` (default `0.16`) |
| `playback`, `turntable` | no | `{ playing?, speed?: 15..160, settled? }`; `{ speedDegPerSec: -20..20 }` |
| `selection` | no | `{ selected?, emphasized?, secondary?, subparts?, strength?: 0..1 }` (`secondary`: bilateral `:L`/`:R` emphasis tier on visible bilateral hemispheres, disjoint from primary `selected`/`emphasized` per effective hemisphere; does not override visibility/hemispheres; outside snapshot v5) |
| `labels` | no | `0..8` items: `id`/`:L`/`:R` or `{ target, text?, anchorMni?: [x,y,z] }` (`<= 48` chars; exact MNI pin in `[-250, 250]`, requires `fidelity.lesson-annotations`) |
| `markers` | no | `0..6` MNI RAS mm items (requires `fidelity.lesson-annotations`). `lesion\|locus`: `{ id, kind, label (<=64), mni, radiusMm?: 3..24, surface?: bool, note? (<=240) }` (default in-place halo/3D rings/pinpoint; `surface: true` projects a soft-edged cortical patch ~1.68× nominal radius when cortex is visible and within `max(20, 1.5*r)` mm). `landmark`: `{ id, kind: landmark, label (<=64), mni, radiusMm?: 3..24, note? (<=240) }` (no `surface`). `sulcus`: `{ id, kind: sulcus, label, pointsMni (2..8), note? }` (tapered sulcal trough ribbon) |
| `surfacePatches` | no | `0..8` patches, max `4` per `(region.*, hemi)` (requires `fidelity.lesson-annotations`; frozen `visualOverlays` outside snapshot v5): `{ id, target, centerMni, radiusMm: 2..40, normalAxis?, normalMinDot?: -1..1, color?, intensity?: 0.1..1 }` (`target`: `layer.cortex` [no `:L`/`:R`, snap gate `max(24, 1.6*r)` mm, hidden when cortex is excluded] or `region.*[:L/R]`; `centerMni` in `[-250, 250]`; `normalAxis` facing-direction filter, `normalMinDot` default `0.15`, `intensity` default `0.85`) |
| `streamlineHighlights` | no | `0..6` local radial neighborhoods (requires `fidelity.lesson-annotations`; frozen `visualOverlays` outside snapshot v5): `{ id, target, centerMni, radiusMm: 4..50, color?, kind?: highlight\|disconnection }` (`centerMni` in `[-250, 250]`; `target`: `pathway.optic-radiation` [no `:L`/`:R`, mirrored R OR exception] or `tract.*[:L/R]`) |
| `cascade` | no | `null` OR `{ cycleMs: 1000..15000, mode?: loop\|once\|manual, trigger?: auto\|scroll\|click, speedNote? (<=64), stages (2..8): [{ label, atMs: 0..2000, targets (1..12), bridges? (0..8) }] }` (traveling-dot wavefront; `layer.swm` zero-mean in place only; Atlas/non-cascade 50/50; `manual`: stepped only, Play hidden; `scroll`: scroll-synced; Play disabled when playback forbids motion; `.is-cascade-active`; no `"cycle reset"` flash; `mode`/`trigger` outside snapshot v5) |
| `autoLabelProse` | no | Optional scene override (`true\|false`); max 4 viewport-aware `priority: 1` pills (outside snapshot v5) |
| `entityNotes` | no | Optional scene-level `{ entity, note }` overrides (`<= 64`, `1..600` plain text; outside snapshot v5) |

### 3.3 `atlas-cue`, Inline Prose Refs, `atlas-callout`, & `atlas-demo`

- **`atlas-cue`:** required `id` (unique in scene), `label` (`<= 120`). Optional: `trigger` (`scroll|click|both`, default `both`; `scroll` activates on scroll with accessible pill jump-to-checkpoint override; active `click` cue yields once scrolling past a later scroll-eligible cue), `group` (`<stableId>` segmented controls), `steps` (`2..8` `{ id (unique in cue), label (<=96), ...delta }` inheriting parent cue), plus deltas `caption`, `legend`, `camera`, `showAdd`, `showRemove`, `hemispheres`, `fibreFilter`, `cutaway`, `tissueOpacity`, `playback`, `selection` (`secondary?`), `labels` (`anchorMni?`), `markers`, `surfacePatches`, `streamlineHighlights` (all three overlays live in frozen `visualOverlays` outside snapshot v5), `cascade` (`null` clears), `visual`, `layout`, `turntable`, `fidelity`.
- **Inline prose refs:** `[[entity:region.fg4|FG4]]` or `[[entity:region.fg4:R]]` (validated in intro, scenes, callouts, demo prompts; skipped in code, headings, links, images; rejects bidi/control chars; hidden/no-WebGL-only refs disable honestly; hover/focus/pin reveals transient 3D highlight + pill outside snapshot v5).
- **`atlas-callout`:** required `kind` (`predict|check|transfer|retrieval|boundary|note`), `title` (`1..120`), `prompt` (Markdown). Optional `objectives` (`<= 12` LO IDs), `answer` (collapsible Markdown).
- **`atlas-demo`** *(requires `fidelity.lesson-demos`, 9 kinds)*: shared `kind`, `title` (`1..120`), `caption` (`1..280`), `prompt?`. Expand/Zoom 2× inside `#visual-lightbox-demo-host`.
  - `receptive-field`: optional `defaultCellType` (`on-center|off-center`).
  - `visual-field-lesion`: `sites` (`2..6`): `{ id, label, syndrome, leftEyeLoss, rightEyeLoss, summary, cue? }`; loss patterns: `none|full|nasal|temporal|left-half|right-half|upper-left|upper-right|lower-left|lower-right`.
  - `image-flip`: `visual`, optional `uprightLabel`, `invertedLabel`, `cueUpright`, `cueInverted`.
  - `composite-face`: `topVisual`, `bottomVisual`, optional `alignedLabel`, `offsetLabel`.
  - `methods-explorer`: optional `defaultMethod` (`single-unit|two-photon|ecog|meg|eeg|fnirs|fmri|dmri|lesion-tms`), `highlightUniversalBrain` (`bool`). Highlights 5 `universal-brain`-aligned modalities (`iEEG/ECoG`, `MEG`, `EEG`, `fNIRS`, `fMRI`).
  - `cortical-column`: optional `defaultChannel` (`all|magnocellular|parvocellular|koniocellular`), `defaultLayer` (`all|L1|L2-3|L4A|L4B|L4Ca|L4Cb|L5|L6`), `cueMagnocellular`, `cueParvocellular`, `cueKoniocellular`.
  - `eye-optics-8ch`: optional `defaultEye` (`both|left|right`), `defaultQuadrant` (`UL|UR|LL|LR`), `cueLeftHemifield`, `cueRightHemifield`, `cueMeyersLoop`. 8-channel eye×quadrant optics to calcarine banks.
  - `retinotopic-v1-warp`: optional `visual`, `defaultFixationX` (`-1..1`), `defaultFixationY` (`-1..1`), `cueLeftHemifield`, `cueRightHemifield`. Schwartz complex-log warp.
  - `gabor-filter`: optional `visual` (unfiltered reference thumbnail only), `defaultBand` (`lsf|msf|hsf`), `defaultOrientationDeg` (`0|45|90|135`), `cueLsf`, `cueHsf`. 2D Gabor kernel, 1D slice, procedural face luminance response.

---

## 4. Minimal Valid Lesson Template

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
caption: "Schematic anterior optics with atlas-derived LGN, optic radiation, and V1."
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

### 5.1 Camera Presets (6)

Scene mm (`scene_x = mni_x`, `scene_y = mni_z - 5`, `scene_z = -(mni_y + 17.5)`).

| ID | Position `[x, y, z]` | Target `[x, y, z]` |
|---|---|---|
| `anterior` | `[0, 30, -350]` | `[0, 0, 0]` |
| `dorsal` | `[0, 350, 0.01]` | `[0, 0, 0]` |
| `home` | `[210, 75, -195]` | `[0, 0, 0]` |
| `lateral` | `[300, 15, 0]` | `[0, 0, 0]` |
| `posterior` | `[0, 30, 350]` | `[0, 0, 0]` |
| `top` | `[0, 350, 0.01]` | `[0, 0, 0]` |

### 5.2 Anterior Subpart IDs (10) & Inspectable-Only Landmarks (3)

Subparts (`selection.subparts`): `anterior.crossing`, `anterior.left-hemifield`, `anterior.left-nasal-to-right-lgn`, `anterior.left-temporal-to-left-lgn`, `anterior.optics`, `anterior.retina`, `anterior.right-hemifield`, `anterior.right-nasal-to-left-lgn`, `anterior.right-temporal-to-right-lgn`, `anterior.uncrossed`

Inspectable-only landmarks (valid in `labels` and `entityNotes`, **not** `show` or `selection`; inherit visibility/fidelity from canonical owner):

| ID | Label | Canonical Owner | Fidelity |
|---|---|---|---|
| `landmark.eye-left` | Left eye marker | `pathway.anterior` | `fidelity.anterior-pathway` |
| `landmark.eye-right` | Right eye marker | `pathway.anterior` | `fidelity.anterior-pathway` |
| `landmark.optic-chiasm` | Optic chiasm | `pathway.anterior` | `fidelity.anterior-pathway` |

### 5.3 Base Entities (58: 5 layers/pathways, 8 tracts, 45 default Atlas regions)

All **157** Jülich regions (**45** default here + **112** optional in Section 5.4) plus `endpoint.unknown`/`endpoint.ambiguous` are custom `fibreFilter`-eligible. Only `bilateral` accepts `:L`/`:R`. `Card`: `yes` = own inspector card, `landmarks` = supplies fallback notes to the 3 inspectable-only landmarks in 5.2 (`pathway.anterior`), `no` = no inspector card (notes validate cleanly without card display).

| ID | Label | Hemi | Card | Fidelity |
|---|---|---|---|---|
| `layer.cortex` | Cortical surface | `none` | `no` | `fidelity.cortex` |
| `layer.labels` | Labels | `none` | `no` | `fidelity.display-labels` |
| `layer.swm` | Short-range tractography contours | `global` | `yes` | `fidelity.superficial-white-matter` |
| `pathway.anterior` | Anterior eye to LGN pathway | `none` | `landmarks` | `fidelity.anterior-pathway` |
| `pathway.optic-radiation` | Optic radiation | `global` | `yes` | `fidelity.optic-radiation` |
| `region.broca` | Broca 44 | `bilateral` | `yes` | `fidelity.julich-regions` |
| `region.dlpfc` | DLPFC | `bilateral` | `no` | `fidelity.julich-regions` |
| `region.fg1` | FG1 | `bilateral` | `yes` | `fidelity.julich-regions` |
| `region.fg2` | FG2 | `bilateral` | `yes` | `fidelity.julich-regions` |
| `region.fg3` | FG3 | `bilateral` | `yes` | `fidelity.julich-regions` |
| `region.fg4` | FG4 | `bilateral` | `yes` | `fidelity.julich-regions` |
| `region.fp1` | Fp1 (pole) | `bilateral` | `yes` | `fidelity.julich-regions` |
| `region.gap-fi` | Frontal (unparc.) | `bilateral` | `yes` | `fidelity.julich-regions` |
| `region.gap-fii` | Frontal-II (unparc.) | `bilateral` | `yes` | `fidelity.julich-regions` |
| `region.gap-fo` | Fronto-occipital (unparc.) | `bilateral` | `yes` | `fidelity.julich-regions` |
| `region.gap-tp` | Temporo-parietal (unparc.) | `bilateral` | `yes` | `fidelity.julich-regions` |
| `region.hip1` | hIP1 | `bilateral` | `yes` | `fidelity.julich-regions` |
| `region.hip2` | hIP2 | `bilateral` | `yes` | `fidelity.julich-regions` |
| `region.hip3` | hIP3 | `bilateral` | `yes` | `fidelity.julich-regions` |
| `region.hip4` | hIP4 | `bilateral` | `yes` | `fidelity.julich-regions` |
| `region.hip5` | hIP5 | `bilateral` | `yes` | `fidelity.julich-regions` |
| `region.hip6` | hIP6 | `bilateral` | `yes` | `fidelity.julich-regions` |
| `region.hip7` | hIP7 | `bilateral` | `yes` | `fidelity.julich-regions` |
| `region.hip8` | hIP8 | `bilateral` | `yes` | `fidelity.julich-regions` |
| `region.hpo1` | hPO1 | `bilateral` | `no` | `fidelity.julich-regions` |
| `region.lgn` | LGN | `bilateral` | `yes` | `fidelity.julich-regions` |
| `region.loa` | LOC-a | `bilateral` | `yes` | `fidelity.julich-regions` |
| `region.lop` | LOC-p | `bilateral` | `yes` | `fidelity.julich-regions` |
| `region.mt` | MT/V5 | `bilateral` | `yes` | `fidelity.julich-regions` |
| `region.ofc` | OFC | `bilateral` | `no` | `fidelity.julich-regions` |
| `region.op6` | Op6 (operc.) | `bilateral` | `yes` | `fidelity.julich-regions` |
| `region.pcg6` | 6d1 (premotor) | `bilateral` | `no` | `fidelity.julich-regions` |
| `region.pf` | PF | `bilateral` | `yes` | `fidelity.julich-regions` |
| `region.pfm` | PFm | `bilateral` | `yes` | `fidelity.julich-regions` |
| `region.pft` | PFt | `bilateral` | `no` | `fidelity.julich-regions` |
| `region.pga` | PGa | `bilateral` | `no` | `fidelity.julich-regions` |
| `region.presma` | preSMA | `bilateral` | `yes` | `fidelity.julich-regions` |
| `region.sfg8` | 8d1 (SFG) | `bilateral` | `no` | `fidelity.julich-regions` |
| `region.spl5l` | 5L | `bilateral` | `yes` | `fidelity.julich-regions` |
| `region.spl5m` | 5M | `bilateral` | `yes` | `fidelity.julich-regions` |
| `region.spl7a` | 7A | `bilateral` | `yes` | `fidelity.julich-regions` |
| `region.spl7p` | 7P | `bilateral` | `yes` | `fidelity.julich-regions` |
| `region.sts2` | STS2 | `bilateral` | `yes` | `fidelity.julich-regions` |
| `region.v1` | V1 | `bilateral` | `yes` | `fidelity.julich-regions` |
| `region.v2` | V2 | `bilateral` | `yes` | `fidelity.julich-regions` |
| `region.v3a` | V3A | `bilateral` | `yes` | `fidelity.julich-regions` |
| `region.v3d` | V3d | `bilateral` | `yes` | `fidelity.julich-regions` |
| `region.v3v` | V3v | `bilateral` | `yes` | `fidelity.julich-regions` |
| `region.v4v` | V4v | `bilateral` | `yes` | `fidelity.julich-regions` |
| `region.v6` | V6 | `bilateral` | `yes` | `fidelity.julich-regions` |
| `tract.af` | Arcuate | `bilateral` | `yes` | `fidelity.association-tracts` |
| `tract.ifof` | IFOF | `bilateral` | `yes` | `fidelity.association-tracts` |
| `tract.ilf` | ILF | `bilateral` | `yes` | `fidelity.association-tracts` |
| `tract.mdlf` | MdLF | `bilateral` | `yes` | `fidelity.association-tracts` |
| `tract.slf1` | SLF I | `bilateral` | `yes` | `fidelity.association-tracts` |
| `tract.slf2` | SLF II | `bilateral` | `yes` | `fidelity.association-tracts` |
| `tract.slf3` | SLF III | `bilateral` | `yes` | `fidelity.association-tracts` |
| `tract.vof` | VOF | `bilateral` | `yes` | `fidelity.association-tracts` |

### 5.4 Optional Jülich Regions (112, loaded on request)

All `bilateral`, `fidelity.julich-regions`, valid in `show`/`labels`/`selection`/`cascade`/`hemispheres.entities`/`entityNotes` (notes validate cleanly, though detail cards are currently populated only on the 51 inspectables). Custom `fibreFilter`-eligible alongside the 45 default regions in Section 5.3 (all 157 Jülich regions total).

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

| ID | Label | Description |
|---|---|---|
| `endpoint.ambiguous` | Ambiguous endpoint | Endpoints whose two nearest distinct MPM labels fall within the frozen ambiguity margin. |
| `endpoint.unknown` | Unknown endpoint | Endpoints outside the supported local MPM assignment or nearest to an atlas label outside the 157 endpoint-classified Jülich-Brain v3.0.3 MPM regions. |

| ID | Label | Mode | `setA` | `setB` |
|---|---|---|---|---|
| `fibre-filter.dorsal` | Dorsal visual stream | `touches-any` | `region.hip1`, `region.hip2`, `region.hip3`, `region.hip4`, `region.hip5`, `region.hip6`, `region.hip7`, `region.hip8`, `region.mt`, `region.spl5l`, `region.spl5m`, `region.spl7a`, `region.spl7p`, `region.v1`, `region.v2`, `region.v3a`, `region.v3d`, `region.v6` | — |
| `fibre-filter.extrastriate` | Early & extrastriate visual cortex | `touches-any` | `region.mt`, `region.v1`, `region.v2`, `region.v3a`, `region.v3d`, `region.v3v`, `region.v4v`, `region.v6` | — |
| `fibre-filter.integrated-stream` | Integrated ventral–dorsal streams | `connects-between` | `region.fg1`, `region.fg2`, `region.fg3`, `region.fg4`, `region.loa`, `region.lop`, `region.v3v`, `region.v4v` | `region.hip1`, `region.hip2`, `region.hip3`, `region.hip4`, `region.hip5`, `region.hip6`, `region.hip7`, `region.hip8`, `region.mt`, `region.spl5l`, `region.spl5m`, `region.spl7a`, `region.spl7p`, `region.v3a`, `region.v3d`, `region.v6` |
| `fibre-filter.ventral` | Ventral visual stream | `touches-any` | `region.fg1`, `region.fg2`, `region.fg3`, `region.fg4`, `region.loa`, `region.lop`, `region.v1`, `region.v2`, `region.v3v`, `region.v4v` | — |

### 5.6 Curated Fidelity Records (10)

| ID | Geometry | Activity | Summary |
|---|---|---|---|
| `fidelity.anterior-pathway` | schematic | illustrative, modeled; direction: directed | Hand-authored translucent schematic eye globes (sculpted continuous sclera-and-cornea shell, iris, biconvex Fresnel lens, split nasal and temporal hemiretina cups, fovea centralis, retinal nerve fibre fans, and nasal optic disc), batched hairline optical rays, and fine multi-strand fibrous anterior ribbons weaving through a translucent saddle-shaped chiasm sheath colored by visual hemifield; LGN endpoints align to mesh-vertex centroids derived from the Jülich MPM. Activity: Dots spaced by cumulative arc length travel along the schematic crossing and uncrossed fibrous neural ribbons (and optional visual-space optical rays through each lens nodal point) at the shared illustrative physical-distance display speed. |
| `fidelity.association-tracts` | data-derived, derived | illustrative, modeled; direction: modeled | Selected and resampled bilateral ICBM-2009a RAS+ streamlines from the HCP-1065 population tractography atlas, with unordered endpoints categorically assigned against the Jülich-Brain v3.0.3 maximum-probability map for optional filtering. Activity: Seeded refractory code-like events choose one of two endpoint directions and traverse cumulative MNI arc length at a common illustrative display speed. |
| `fidelity.chronometric-cascade` | display-only | illustrative; direction: modeled | Chronometric timing overlays modulate display illumination of visible atlas regions, fibre corridors, and schematic markers and render additive display-only point overlays (traveling bridge packets and cortical surface wave dots) inside the shared MNI/ICBM transform without altering underlying anatomical meshes. Activity: Illustrative Gaussian stage-timing wave ordering author-declared millisecond stage latencies across visible targets and corridors, paired with traveling-dot packets along visible declared tract bridges (oriented solely by resolved region, marker, or landmark stage centroids—never tract streamlines, cortex, SWM, or raw streamline array order—and skipped when anchors are unresolved or tied), cortical region surface wave dots, and a temporary cascade-time global temporal envelope boost to short-range contour (layer.swm) vibration amplitude (up to ~1.24x, clamped to each contour's symmetric safe headroom so dots never clip at endpoints) and brightness (up to ~1.55x) with zero net travel. Display slowdown is derived from cycle duration, latency span, and playback speed (or shown as order-only when stage latencies coincide). |
| `fidelity.cortex` | data-derived, derived | none; direction: none | A decimated marching-cubes shell derived from the TemplateFlow MNI152NLin2009cAsym brain mask. Activity: The cortical shell has no activity model. |
| `fidelity.display-labels` | display-only | none; direction: none | Text labels and viewer-authored stream groupings annotate other represented entities. Activity: Labels have no activity model. |
| `fidelity.julich-regions` | data-derived, derived | none; direction: none | Bilateral shells extracted and simplified from the Jülich-Brain v3.0.3 maximum-probability map. Activity: Region shells have no activity model. |
| `fidelity.lesson-annotations` | schematic | none; direction: none | Author-placed schematic overlays positioned in MNI RAS millimetres under the single shared MNI/ICBM transform: locus and lesion markers default to an in-place translucent halo, subtle 3D rings, and pinpoint; opting into surface: true (while the cortex layer is visible) projects a soft-edged patch along the template cortical surface (extending to roughly 1.68x the nominal radius when within reach). Authors can also add soft-edged sub-region surface patches with an optional facing-direction filter to curb bleed across nearby folds, local radial streamline-segment highlights along displayed template streamlines (the right optic radiation remains the documented mirrored legacy exception), tapered sulcal trough ribbons, and exact MNI label pins. Activity: Schematic lesson annotations have no activity model. |
| `fidelity.lesson-demos` | schematic | illustrative; direction: none | 2D interactive demonstration widgets rendered alongside lesson prose — image-flip and composite-face displays, center-surround receptive-field plots, idealized visual-field lesion diagrams, a neuroscience methods spatial/temporal resolution chart, a stylized V1 cortical-column laminar diagram, an 8-channel eye-to-V1 optics tracer, a complex-log retinotopic V1 warp schematic, and an oriented Gabor spatial-frequency filter over a procedural face template — without altering 3D atlas geometry. Activity: Stylized behavioral, physiological, and signal-processing readouts (center-surround response curves, synthetic spike rasters, laminar M/P/K pathway highlights, 8-channel retinal-to-calcarine traces, approximate cortical magnification contours, and convolved 2D Gabor responses) computed from fixed pedagogical parameters rather than patient recordings or measured individual data. |
| `fidelity.optic-radiation` | data-derived, derived, mirrored | illustrative, modeled; direction: directed | Left LGN-to-V1 streamlines tracked on the HCP-1065 nonlinear ICBM152-2009a FIB in decoded RAS+ millimetres; the displayed right side is mirrored at runtime. Activity: Directed LGN-to-V1 events use a stochastic refractory display model and cumulative-distance travel on the streamline contours. |
| `fidelity.superficial-white-matter` | data-derived, derived | illustrative, modeled; direction: undirected | Data-derived bilateral short-range tractography contours tracked on the HCP-1065 nonlinear ICBM152-2009a FIB. Historical seed/ribbon selection used whole-volume GM/WM maps from TemplateFlow 2009c. Unordered endpoint classes use the Jülich-Brain v3.0.3 maximum-probability map in decoded RAS+ millimetres. Activity: Independently phased bounded vibration moves around fixed contour homes with no assigned travel direction. |

### 5.7 Built-In Global Glossary Entries (23)

Reference by ID under frontmatter `glossary.use: [...]`.

| ID | Term | Aliases | Definition |
|---|---|---|---|
| `contralateral` | contralateral | — | On the opposite side of the body or brain from the reference eye, hemisphere, or lesion. |
| `corpus-callosum` | corpus callosum | callosal fibres | Thick midline bundle of white-matter fibres linking corresponding areas of the left and right cerebral hemispheres. |
| `cortical-magnification` | cortical magnification | foveal magnification | Disproportionately large share of visual cortex devoted to each degree of central foveal vision compared with the outer periphery. |
| `evoked-potential` | evoked potential | ERP, event-related potential, evoked response | Averaged EEG voltage wave time-locked to a stimulus (N = negative deflection, P = positive, followed by peak latency in ms). Distinct from MEG magnetic event-related fields (M prefix, indicating modality rather than polarity). |
| `extrastriate` | extrastriate | extrastriate cortex | Visual cortical areas beyond V1 (such as V2, V3, V4, and MT) that extract contours, color, motion, and object structure. |
| `fovea` | fovea | fovea centralis | Tiny central pit of the retina packed with cones and cleared of overlying layers, providing the sharpest vision where you gaze. |
| `ipsilateral` | ipsilateral | — | On the same side of the body or brain as the reference eye, hemisphere, or lesion. |
| `koniocellular` | koniocellular | K pathway, koniocellular pathway | Small-cell channel between the main LGN layers; a subset carries blue-yellow color signals from S-cones to primary visual cortex. |
| `lgn` | LGN | lateral geniculate nucleus | Lateral geniculate nucleus: a visual relay in the thalamus. It receives signals from retinal ganglion cells and sends signals through the optic radiation to primary visual cortex. |
| `m170` | M170 | — | Magnetic event-related field recorded with MEG peaking around 170 ms after stimulus onset, reflecting face-sensitive occipitotemporal neural currents analogous to (though biophysically distinct from) the EEG N170. |
| `magnocellular` | magnocellular | M pathway, magnocellular pathway | Fast visual channel through LGN layers 1–2 with large receptive fields tuned to motion, flicker, and low-contrast luminance changes. |
| `meyers-loop` | Meyer's loop | temporal loop | Anterior sweep of optic-radiation fibres into the temporal lobe carrying upper visual-field signals to the lower bank of V1. |
| `n170` | N170 | — | Negative-going EEG event-related potential peaking around 170 ms after stimulus onset over occipitotemporal scalp sites, strongly enhanced by faces during early structural encoding. |
| `n250` | N250 | — | Later negative-going EEG component emerging around 250 ms over temporal scalp sites that is sensitive to face repetition, familiarity, and individual identity recognition. |
| `optic-chiasm` | optic chiasm | chiasm | Midline junction below the brain where nasal-retina axons cross to the opposite hemisphere while temporal-retina axons stay on the same side. |
| `optic-disc` | optic disc | blind spot | Nasal retinal exit where ganglion-cell axons leave to form the optic nerve. Lacking photoreceptors, it creates a natural blind spot. |
| `optic-radiation` | optic radiation | optic radiations | The bundle of nerve fibres carrying signals from the LGN to primary visual cortex on the same side of the brain. |
| `parvocellular` | parvocellular | P pathway, parvocellular pathway | Fine-detail visual channel through LGN layers 3–6 with sustained responses and sensitivity to red-green color differences. |
| `photoreceptors` | photoreceptors | photoreceptor, rods and cones | Light-sensitive retinal cells (rods for dim light, cones for daylight detail and color) that convert photons into electrical signals. |
| `receptive-field` | receptive field | center-surround receptive field, receptive fields | Patch of visual space where light alters a neuron's firing. Many retinal and LGN cells compare a center spot against an opposing surround ring. |
| `retinotopy` | retinotopy | retinotopic map, retinotopic | Neighbor-preserving layout of visual space carried from the retina through the LGN and optic radiation onto V1 and nearby visual areas. |
| `saccade` | saccade | saccades | Rapid, jerky eye movement that jumps the fovea from one fixation point to another so high-resolution sampling covers a scene. |
| `v1` | V1 | primary visual cortex | Primary visual cortex: a cortical area that receives visual input from the LGN and recombines those inputs into signals sent to other visual areas. |
