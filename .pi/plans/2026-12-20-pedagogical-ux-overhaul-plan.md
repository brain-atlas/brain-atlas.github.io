# Pedagogical & Visual UX Overhaul Plan (M1–M5)

- **Owning GitHub Issue / PR:** [brain-atlas/brain-atlas.github.io#59](https://github.com/brain-atlas/brain-atlas.github.io/issues/59) (M3 `INV-15` 45→157 Jülich endpoint expansion, canonical snapshot `v4 → v5`, and continuous traveling-dot cascade wavefront)
- **Status:** **Implemented** (`2026-12-21`; M1 `df2961b`, M2 `0f8024f`, M3 `b5acdc5` / Issue `#59` closed, M4 `8e60080`, M5 `854d152`, plus M5 closeout pass)
- **Approval record:** T3 Code planning session (`2026-12-20`): endpoint expansion approved, Option A traveling-dot signal wavefront, Option A prose-linked dynamic labels, M1–M5 with per-milestone sign-offs, `Noema` + `universal-brain` post-M5 virtual perturbation lab track, and progressive-disclosure Markdown standard. M1 signed off (`df2961b`); M2 (`0f8024f`), M3 (`b5acdc5`), M4 (`8e60080`), and M5 (`854d152`) shipped and pushed to `origin/main`.
- **Created / Latest amendment:** `2026-12-21` (marked Implemented after M5 sign-off and closeout pass)
- **Branch:** `main`

> **How to read this plan (progressive disclosure):** Start with the Executive Summary, Settled Decisions, and Milestone Index below. Open only the specific milestone section or appendix you are executing.

## Contents

1. [Executive Summary & UX Observation Mapping](#executive-summary--ux-observation-mapping)
2. [Settled Design Decisions](#settled-design-decisions)
3. [Follow-Up Triage](#follow-up-triage)
4. [Milestone Index](#milestone-index)
5. [Milestone Details (M1–M5)](#milestone-details-m1m5)
6. [Invariants, Honesty & Future Track](#invariants-honesty--future-track)

---

## Executive Summary & UX Observation Mapping

Review of the `face-recognition` lesson surfaced 14 generalizable pedagogical and UX gaps spanning authoring instructions, YAML expressiveness, atlas visualization, fibre filtering, animation continuity, and multi-scale explanation. This plan delivers those improvements across **five vertically verifiable milestones (M1–M5)** with per-milestone user sign-off and independent cross-provider review gates.

| # | User UX Observation | Target Milestone | Primary Approach |
|---|---|---|---|
| 1 | Lesson prose talks about Brain Atlas mechanics, Jülich gaps, streamline counts, and dataset caveats | **M1** (+ applied in M5) | Strict separation: prose teaches neuroscience; **Model & sources** owns atlas/dataset provenance, counts, and caveats; remove raw `Stage: ...` footer dump |
| 2 | Anatomy pop-up cards bury functional explanations beneath data limits and sources | **M1** | Enrich `public/data/entities.json` functional descriptions, add lesson/scene `entityNotes`, lead with **In this lesson** → **What it does**, collapse provenance/limits/sources into `<details>` |
| 3 | Brain areas mentioned in prose are inconsistently labeled on the 3D diagram | **M2** (+ applied in M5) | Validated inline prose entity refs driving transient 3D pills & highlights on hover/focus/tap plus optional viewport-aware auto-labeling inside `label-layout.js`'s collision cap |
| 4 | Fibres dead-end into invisible areas or highlight entire bundles instead of filtered subsets | **M3** (+ applied in M5) | Expand offline endpoint classification from 45 → all 157 Jülich regions; add dual-tier `isolate \| highlight` dimmed-bundle + bright-subset rendering and compound/per-tract rules |
| 5 | Cascade animation flashes brain areas instead of showing continuous signal travel | **M3** (+ applied in M5) | Synchronized traveling burst packets along filtered contours (`physical-contour-travel.js`) + traveling additive dot-sparkle wave over region mesh vertices upon arrival; SWM stays in-place zero-mean |
| 6 | Advanced labels (`N170/M170`, `N250`, `TMS`, `Gabor`, `decussation`, etc.) lack plain-language explanations | **M1** (+ applied in M5) | Expand shared `src/lesson/glossary.json`, add mandatory newcomer jargon audit in `skills/write-lesson.md`, unpack terms inline in M5 lesson overhaul |
| 7 | Animations need paragraph-level granularity and interactive vs. scroll/time trigger control | **M2** (+ applied in M5) | Add `atlas-cue` `trigger` (`scroll \| click \| both`), segmented `group`, multi-step `steps` storyboards, and `cascade` controls (`mode`, `trigger`, scrubber, Prev/Next stepper) within the 21-keyword CSP-safe validator |
| 8 | Entry/closing hero scenes carry excessive clutter or identical framing | **M5** (rules in **M1**) | Codify hero/synthesis composition rules in M1; redesign `orientation` and closing hero scenes in both default lessons with purposeful filtering and hierarchy |
| 9 | Labels for sub-regions point to whole-area centroids or use floating uncertainty spheres | **M4** | Shader-driven conformal surface patches (with normal half-space guard for calcarine banks), streamline-segment highlighting, and exact `anchorMni` label pins |
| 10 | Primitive spheres, cages, and thick tubes clash with the translucent glass-brain aesthetic | **M4** | Multi-strand additive anterior fibre ribbons + woven translucent chiasm sheath; sculpted `LatheGeometry` eye/cornea/Fresnel lens + hairline optical rays; soft hatched/conformal markers |
| 11 | Multi-scale explanations need cohesive cortical column, eye optics, and log-log methods visuals | **M5** | Refactor demos into `src/ui/demos/`, add shared `DESIGN.md` SVG palette kit + demo lightbox zoom, ship 3 cue-synced `atlas-demo` widgets (Methods Explorer, Cortical Column, 4-Quadrant Double-Cross Eye Optics) |
| 12 | Hemifield diagrams omit the 2D "double-cross" (horizontal + vertical inversion + chiasm + Meyer's loop) | **M5** (+ bugfix in **M1**) | Fix swapped-retina text in `face-recognition.md` immediately in M1; deliver unified 4-quadrant (UL/UR/LL/LR) double-cross interactive mapper + visual plate in M5 |
| 13 | Single-hemisphere clipping hides right/left asymmetry (e.g., R > L faces, L > R naming) | **M2** (+ applied in M5) | Add graded bilateral `:L`/`:R` emphasis tiers so both hemispheres remain visible while expressing literature-supported lateralization |
| 14 | Face Recognition jumps straight to interhemispheric integration without establishing segregation | **M5** (rules in **M1**) | Codify prerequisite/split-world scaffolding in M1; rewrite Scene 1 and opening `predict` hook of `face-recognition.md` in M5 |

---

## Settled Design Decisions

1. **Endpoint expansion (45 → 157 Jülich regions):** Approved. Fetch the pinned public EBRAINS Jülich-Brain v3.0.3 MPM (`julich-mpm`, 335,280 bytes, SHA-256 pinned in `tools/assets/manifest.json`, `acceptanceRequired: false`) into `data-local/` (no GUI expected; pause and ask user only if the public bucket blocks automated download). Regenerate `public/data/fibre_endpoints.json` offline via `tools/assets/endpoints.py` and reconcile `INV-15`, `tools/assets/SPEC.md`, `src/lesson/SPEC.md`, `docs/SCIENTIFIC_TRACEABILITY.md`, and `DATA_LICENSES.md` in M3 after presenting the before/after endpoint report.
2. **Continuous signal wavefront (Option A + traveling-dot aesthetic):** Preserve the resting 50/50 modeled direction on association tracts and strictly zero-mean vibration on short-range contours (`layer.swm`) in Atlas Explore and non-cascade scenes. During authored lesson `cascade` animations, run synchronized traveling burst packets along filtered bridge contours + **traveling additive dot-sparkle waves sampled across target region mesh vertices** (matching the viewer's `SPR` particle aesthetic) with a subtle Fresnel rim swell, explicitly disclosed under `fidelity.chronometric-cascade`. Short-range contours modulate only local brightness/amplitude envelope in place (zero net travel).
3. **Prose-linked dynamic labels (Option A):** Support validated inline prose entity references that drive **transient 3D pills & highlights on hover/focus/tap**, plus optional viewport-aware auto-labeling of currently visible tagged terms bounded by `src/ui/label-layout.js`'s collision cap—without mutating canonical snapshots.
4. **Multi-scale visualization scope (no new full-brain datasets):** Keep M1–M5 purely client-side/CSP-safe with zero extra WebGL contexts and full `?no-webgl=1` parity. Extend the existing inline `atlas-demo` architecture with 3 cue-synced widgets: (a) **4-Quadrant Double-Cross Eye Optics & Visual-Field Mapper**, (b) **Cortical Column & Laminar Microcircuit**, and (c) **Spatial × Temporal Resolution Log-Log Methods Explorer** (referencing `facebookresearch/universal-brain`'s 5-modality alignment as contemporary context).
5. **End-to-end AI perception models (`PPWangyc/Noema` + `facebookresearch/universal-brain`):** Out of scope for M1–M5 runtime (static GitHub Pages / standalone Go app cannot host PyTorch weights or live inference, and fMRI BOLD is slow hemodynamic signal rather than spikes). Documented in `docs/FUTURE_FEATURES.md` during M5 as a **Virtual Perturbation Lab** post-M5 research track using tiny offline precomputed Jülich-parcel-averaged stimulus × virtual-lesion tables (explicitly disclosed as *in-silico model-predicted relative BOLD / decoded latent output*, CC BY-NC 4.0 weights).
6. **Progressive-disclosure Markdown:** All revised Markdown docs (`skills/write-lesson.md`, `skills/extend-lesson.md`, `docs/LLM_LESSON_AUTHOR_PACK.md`, this plan, and both default lessons) front-load scannable summaries/rules/TOCs and push deep contracts/reference tables below.
7. **Execution governance:** `development` integrity mode, **M1–M5 with per-milestone sign-offs**, and durable `.t3/teamwork/pedagogical-ux-overhaul/` state (untracked) plus independent cross-provider Critic + Challenger audits at every milestone.

---

## Follow-Up Triage

From `.agents/FOLLOWUPS.md` (local untracked log):

| ID | Item | Disposition | Rationale / Trigger |
|---|---|---|---|
| `FU-004` | Verify first remote CI run of `deploy-pages.yml` | **Defer** | Triggers on next remote push to `main`; independent of local M1–M5 execution. |
| `FU-005` | Refresh `.impeccable/design.json` from newer `DESIGN.md` | **Defer** | Revisit after M5 visual tokens and multi-scale SVG kit settle (or next `/impeccable document`). |

---

## Milestone Index

| Milestone | Scope | Schema / Asset Impact | Sign-Off Gate |
|---|---|---|---|
| **M1** *(signed off `df2961b`)* | Authoring ethos, prose hygiene rules, global glossary, `entityNotes`, pop-up card redesign, hemiretina bugfix | Additive Schema v2 `entityNotes` (snapshot stays v4); `glossary.json`; `entities.json` descriptions | `check:lessons`, `generate:author-pack -- --check`, `npm test`, `build:publish`, Critic + Challenger, **User sign-off** (`done`) |
| **M2** *(signed off `0f8024f`)* | Granular YAML storyboarding (`trigger`/`group`/`steps`, `cascade` controls/scrubber), prose-linked dynamic labels, graded bilateral asymmetry | Additive Schema v2 cue/cascade metadata + inline entity ref syntax; transient `labels.js` slot; bilateral emphasis tier | Schema/Ajv parity, parser/controller/label tests, `build:publish`, browser check, Critic + Challenger, **User sign-off** (`done`) |
| **M3** *(signed off `b5acdc5`)* | 45→157 Jülich endpoint expansion, dual-tier dimmed-bundle + highlighted-subset `fibreFilter`, continuous traveling-dot wavefront | Offline `public/data/fibre_endpoints.json` regeneration (`INV-15`); canonical snapshot v4 → v5 with bounded storage upgrade; GitHub Issue `#59` closed | `test:assets`, `npm test`, endpoint coverage diff, `build:publish`, animation-continuity browser check, Critic + Challenger, **User sign-off** (`done`) |
| **M4** *(signed off `8e60080`)* | Glass-brain modality (fibrous anterior ribbons, sculpted eye, hatched/conformal markers) & conformal sub-region highlighting | Zero new assets; single `mniGroup` transform preserved; `fidelity.lesson-annotations` kept explicit | `npm test`, `build:publish`, bundle-clean & single-`mniGroup` checks, visual inspection, Critic + Challenger, **User sign-off** (`done`) |
| **M5** *(signed off `854d152`)* | Multi-scale `atlas-demo` suite (`src/ui/demos/` + lightbox zoom + 5 widgets) & full overhaul of `retina-to-v1.md` and `face-recognition.md` | Modular `src/ui/demos/`; updated `docs/lessons/*-validation.md`; `docs/FUTURE_FEATURES.md` Noema/Universal Brain track | Full `check:lessons`, author-pack check, `npm test`, `build:publish`, two-pass browser verification (wide/compact/reduced-motion/`?no-webgl=1`), **Final Success Audit**, **User sign-off** (`done`) |

---

## Milestone Details (M1–M5)

### M1 — Authoring Ethos, Prose Hygiene, Jargon & Pop-Up Cards
- **Addresses:** `#1`, `#2`, `#6`, `#14` (rules) + hemiretina anatomical bugfix (`face-recognition.md:249,282`).
- **Deliverables:**
  1. Rewrite `skills/write-lesson.md` and refine `skills/extend-lesson.md` with progressive disclosure, separating student-facing neuroscience prose from **Model & sources**, banning raw `fidelity.*` IDs / filter syntax / streamline counts / *"unparcellated in Jülich v3.0.3"* excuses in main flow, and adding checklists for newcomer jargon, prerequisite split-world scaffolding, and hero composition.
  2. Update `scripts/generate-author-pack.mjs` and `src/ui/lesson-author-prompt.js`; regenerate `docs/LLM_LESSON_AUTHOR_PACK.md` (`<= 51,200` bytes).
  3. Expand `src/lesson/glossary.json` with shared core visual-neuroscience terms (all `INV-17` bounds respected; zero spelling collisions; clean ID alignment with existing lesson local terms for M5 migration).
  4. Add additive Schema v2 `entityNotes` array (`[{ entity, note }]`, 21-keyword CSP-safe — no `patternProperties`) on frontmatter and `atlas-scene`, validated in `src/lesson/parse-lesson.js` and frozen outside canonical snapshot v4. Update `src/lesson/SPEC.md` and parity tests.
  5. Enrich functional `description` copy across `public/data/entities.json` (preserving `thalamocortical projection` on `pathway.optic-radiation` and existing relationship/citation invariants).
  6. Update `createAnatomyDetailViewModel(id, catalog, { lessonNote })` in `src/ui/anatomy-inspector.js` and redesign `renderAnatomyDetail` in `src/app/panels-dom.js` + `src/style.css`: Header → **In this lesson** (conditional) → **What it does** → collapsed `<details class="anatomy-inspector-provenance">` (`Shown here`, `What not to infer`, `Relationship evidence`, sources, licenses, review date). Pass active lesson/scene `entityNotes` from `src/bootstrap.js`.
  7. Remove raw `<p class="scene-data-summary">Stage: ...</p>` footer from `src/bootstrap.js` and update `scripts/browser/anatomy-inspector.spec.cjs`, `src/ui/SPEC.md`, and `docs/ARCHITECTURE.md`.
  8. Fix swapped left/right hemiretina text in `src/lessons/face-recognition.md:249,282` (sync `docs/lessons/face-recognition-validation.md` if needed) and seed starter `entityNotes` in both checked-in lessons to prove the feature end-to-end.
- **Verification:** `npm run generate:author-pack -- --check`, `npm run check:lessons`, `npm test`, `npm run build:publish`, bundle-clean & source-map check, `anatomy-inspector.spec.cjs` (when Playwright browser available), Critic (`codex/gpt-6.3-astra`) + Challenger (`claudeAgent/claude-opus-5-5`).

### M2 — Granular YAML Storyboarding, Prose-Linked Dynamic Labels & Bilateral Asymmetry
- **Addresses:** `#3`, `#7`, `#13`.
- **Deliverables:**
  1. `atlas-cue` `trigger: scroll | click | both`, segmented `group`, and ordered multi-step `steps` storyboards (within the 21-keyword CSP-safe validator; UI metadata stays outside canonical snapshot or cleanly isolated).
  2. `cascade` playback metadata (`mode: loop | once | manual`, `trigger: auto | scroll | click`, compact stage scrubber & Prev/Next stepper controls near `#stage-cascade`, transient seek/pause bindings in `src/main.js`).
  3. Validated inline prose entity refs in `src/lesson/parse-lesson.js` + AST pass in `src/ui/markdown-view-model.js` + DOM bindings in `src/app/markdown-dom.js`/`src/bootstrap.js` + additive transient label slot in `src/renderer/labels.js` (hover/focus/tap 3D pills & highlights + optional viewport-aware auto-labeling inside `src/ui/label-layout.js` collision cap).
  4. Graded bilateral `:L`/`:R` emphasis tiers (`primary` vs. `secondary` or weighted strength) so bilateral scenes render asymmetric R > L or L > R dominance without hiding the contralateral hemisphere.
  5. Preserve each outgoing fibre layer's previous filter mask while fading out during scene/cue transitions (`src/main.js`, `src/ui/visibility-transition.js`), eliminating whole-brain fibre flashes on backward and forward transitions.
  6. Eliminate the `"cycle reset"` readout flash in `src/ui/chronometric-cascade.js` and visually highlight matching 3D label pills (`.is-cascade-active`) for the currently active cascade stage.
  7. Snap curved/concave region label anchors to the nearest actual vertex on loaded mesh geometry (`src/renderer/anchor-snap.js`, `src/main.js`), preventing leader lines from pointing into empty space.

### M3 — 157-Region Endpoint Expansion, Dual-Tier Fibre Filtering & Continuous Dot-Wavefront
- **Addresses:** `#4`, `#5`.
- **Prerequisite:** Open/record a GitHub Issue covering the `INV-15` expansion and canonical snapshot v4 → v5 transition before replacing `public/data/fibre_endpoints.json`.
- **Deliverables:**
  1. Fetch SHA-256-verified public `julich-mpm` to `data-local/` (zero GUI expected; pause only if blocked), update `tools/assets/endpoints.py` & `tools/assets/SPEC.md` (`45` → `157` Jülich regions), regenerate `public/data/fibre_endpoints.json`, verify before/after resolution of the 8,673 `unknown-unsupported-label` endpoints, and reconcile `src/lesson/catalog.js`, `src/lesson/SPEC.md` (`INV-15`), `docs/SCIENTIFIC_TRACEABILITY.md`, and `DATA_LICENSES.md`.
  2. Dual-tier `fibreFilter` (`display: isolate | highlight`, background dimmed opacity, reusing existing GPU coordinate `BufferAttribute`s) plus compound/per-tract endpoint rules (`AND`/`OR`); bump canonical snapshot v4 → v5 with strict bounded upgrade from v2/v3/v4 in `src/ui/atlas-storage.js` and `src/ui/atlas-saved-views.js`.
  3. Continuous traveling-dot wavefront in `src/ui/chronometric-cascade.js` + `src/main.js`: emit normalized inter-stage transit progress `u ∈ [0, 1]`, run synchronized burst packets along filtered bridge contours via `src/activity/physical-contour-travel.js`, ignite a **traveling additive dot-sparkle wave** across target region mesh vertices on arrival (`u >= arrivalWindow`) with a subtle Fresnel rim swell, and launch downstream outgoing bursts as the cortical wave exits. Keep `layer.swm` strictly in-place zero-mean (local brightness/amplitude envelope only) and keep Atlas/non-cascade association activity at 50/50.

### M4 — Glass-Brain Visual Modality & Conformal Sub-Region Highlighting
- **Addresses:** `#9`, `#10`.
- **Deliverables:**
  1. Replace the 4 thick flat `TubeGeometry` anterior strands and ellipsoid `chiasmMesh` with fine multi-strand additive fibre ribbons (~24–40 strands/route) weaving through a translucent saddle-shaped chiasm sheath (`src/main.js`, `src/pathways.js`).
  2. Sculpt `src/renderer/eye-anatomy.js` using `LatheGeometry` sclera+cornea, Fresnel biconvex lens, and hairline optical rays (fewer draw calls, cohesive translucent glass aesthetic).
  3. Add shader-driven conformal surface patch highlights on `makeRegionMaterial` and `brainMat` (local MNI mm distance + optional normal half-space guard preventing cross-sulcal bleed on upper/lower calcarine banks), streamline-segment highlighting (Meyer's loop / tract disconnections), soft hatched/contour markers replacing faceted `IcosahedronGeometry` cages and solid inner spheres, tapered sulcal trough ribbons, and exact `anchorMni` label pins. Render `locus`/`lesion` uncertainty markers as **conformal cortical-surface geodesic Gaussian probability patches** projected onto `brain_mni.glb` (confirmed by user; no extra functional atlas import). Preserve single `mniGroup` and `fidelity.lesson-annotations` (`schematic`) disclosures.

### M5 — Multi-Scale Visual System & Full Default Lessons Overhaul
- **Addresses:** `#8`, `#11`, `#12` + full application of M1–M4 capabilities across both default lessons.
- **Deliverables:**
  1. Extract inline `renderDemoBlock` builders from `src/bootstrap.js` into `src/ui/demos/` with a shared `DESIGN.md` SVG palette helper and lightbox expand/zoom support for interactive demo figures.
  2. Ship 5 cue-synced, CSP-safe `atlas-demo` widgets (full `?no-webgl=1` parity, 44 px targets, `fidelity.lesson-demos`):
     - **Spatial × Temporal Resolution Log-Log Methods Explorer** (`µm→cm` × `ms→days`, citing `universal-brain`'s 5-modality alignment),
     - **Cortical Column & Laminar Microcircuit** (V1 layers 1–6, M/P/K inputs, feedforward/feedback, orientation/ocular dominance),
     - **4-Quadrant Double-Cross Eye Optics & Visual-Field Mapper** tracing all **8 channels** (`Left Eye` & `Right Eye` × 4 quadrants: simultaneous horizontal + vertical inversion → chiasm → Meyer's loop vs. parietal split → inverted contralateral calcarine banks),
     - **V1 Retinotopic Warp & Gaze-Shift Simulator** (`retinotopic-v1-warp`: draggable fixation crosshair + real-time Schwartz complex-log Left/Right V1 warp + radial foveal acuity/color falloff),
     - **Gabor Filter Breakout** (`gabor-filter`: orientation & spatial-frequency LSF↔HSF kernel + filtered portrait response).
  3. Overhaul `src/lessons/retina-to-v1.md` and `src/lessons/face-recognition.md`: clean neuroscience prose (zero meta/dataset jargon in main flow), shared global glossary terms, jargon unpacked, Scene 1 split-world scaffolding in `face-recognition.md`, curated entry/closing heroes, granular one-at-a-time step breakouts for **Amygdala / Anterior Insula / Orbitofrontal Cortex** (Scene 5/6) and **Covert Recognition vs. Capgras** (Scene 6), **supramodal temporal & MTL memory** revealed via prose-linked dynamic labels in Scene 7, fix the `region.julich-023` (`CA2`) → `region.julich-026` (`DG`) label ID bug and audit all `region.julich-*` IDs across both lessons, bilateral R>L / L>R asymmetry, 157-region dual-tier fibre filtering, traveling dot-wavefronts, and conformal sub-region patches.
  4. Update `docs/lessons/retina-to-v1-validation.md`, `docs/lessons/face-recognition-validation.md`, `README.md`, `DESIGN.md`, and add the **Virtual Perturbation Lab (`Noema` + `universal-brain` offline precomputed BOLD/decoder episodes)** entry to `docs/FUTURE_FEATURES.md`.
  5. Full two-pass browser verification (wide, compact, reduced-motion, `?no-webgl=1`) and cross-provider **Final Success Audit**.

---

## Invariants, Honesty & Future Track

- **Single coordinate frame (`AGENTS.md` §1):** All layers, markers, patches, and cortical wavefront dots stay parented to `mniGroup` (`sceneFromMni`, det `+1`). No second runtime transform or marker fitting.
- **Honesty of representation (`AGENTS.md` §2):** Keep geometry and activity fidelity separate. Never present illustrative cascade order, 50/50 modeled association polarity, mirrored right optic radiation, zero-mean short-range contours, or schematic overlays as measured subject anatomy, spiking rates, or axonal direction.
- **CSP & trust boundary (`src/lesson/SPEC.md` `INV-6`, `INV-7`, `INV-11`):** Zero `eval` / `new Function`; stay strictly inside the 21 supported JSON Schema keywords in `src/lesson/schema-validator.js`; keep `src/lesson/` free of DOM/Three.js imports; render author text via `createElement`/`textContent` only.
- **Publication hygiene (`scripts/check-publish.mjs`):** Track all `public/` assets in git before `build:publish`; never commit `.t3/` or `.agents/FOLLOWUPS.md`; keep `docs/LLM_LESSON_AUTHOR_PACK.md` regenerated and `<= 50 KiB`.
- **Noema + Universal Brain (`docs/FUTURE_FEATURES.md` target):** Post-M5 concept pairs Noema's image→fMRI encoder with Universal Brain's multi-modality decoder over tiny offline precomputed Jülich-parcel-averaged tables (stimulus × intact/lesioned state) for interactive virtual-lesion demonstrations—strictly disclosed as *in-silico model-predicted relative BOLD / decoded latent output*.
