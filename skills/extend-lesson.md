---
name: extend-lesson
description: Workflow 2 playbook for coding agents extending brain-atlas to build a lesson, run a local demonstration, and open a mergeable PR.
---

# Extending brain-atlas for a lesson (Workflow 2)

Use this skill when a lesson cannot be completed through Workflow 1 alone (zero-edit Markdown authoring via `docs/LLM_LESSON_AUTHOR_PACK.md`) and requires repository changes: checking a lesson into the library, extending catalogs/presets/glossary, adding a CSP-safe `atlas-demo` or UI control, adding schematic geometry/snapshot state, or regenerating offline assets.

For pure Markdown authoring syntax, prose-hygiene rules, and `entityNotes`, read `skills/write-lesson.md` and `docs/LLM_LESSON_AUTHOR_PACK.md`. For driving and inspecting the running viewer, read `skills/user.md`.

## Quick Navigation & Decision Ladder Summary

Choose the **lowest tier** that satisfies your teaching goal:

| Tier | Scope | PR / Issue? | Primary Files |
|---|---|---|---|
| **Tier 0** | External local draft lesson (`status: draft`) | No PR | `<slug>.md` + optional companion images |
| **Tier 1** | Checked-in library lesson + `entityNotes` / M2 authoring metadata | PR | `src/lessons/<slug>.md`, `library.json`, `docs/lessons/<slug>-validation.md` |
| **Tier 2** | Catalog, `entityNotes` targets, preset, fidelity, or global glossary | PR | `public/data/*.json`, `src/lesson/glossary.json`, `LLM_LESSON_AUTHOR_PACK.md` |
| **Tier 3** | CSP-safe `atlas-demo` (9 kinds), presentation, storyboarding, prose refs, or UI wiring | PR | `src/lesson/schema-definitions.js`, `src/ui/demos/`, `src/app/demos-dom.js`, `src/bootstrap.js` |
| **Tier 4** | 3D schematic geometry or canonical snapshot axis | Issue + PR | `src/pathways.js`, `src/lesson/scene-state.js`, `src/main.js` |
| **Tier 5** | Offline anatomical dataset / tractography asset | Approval + PR | `tools/assets/`, `scripts/pack-binary-assets.mjs`, `public/data/*` |

**Contents:** [Mandatory reading list](#mandatory-reading-list-read-before-editing) · [6-tier extension ladder](#6-tier-extension-decision-ladder) · [Critical traps](#critical-build-ci-csp-and-svg-traps) · [Two-pass demo protocol](#two-pass-local-running-demo-protocol) · [PR verification checklist](#mergeable-pr-verification--closeout-checklist)

## Mandatory reading list (read before editing)

1. `AGENTS.md` — non-negotiable scientific honesty, single-transform (`mniGroup` / `sceneFromMni`), provenance, and traceability rules.
2. `CONTRIBUTING.md` — Workflow 1 vs Workflow 2, local setup, PR norms, CI gates, and documentation impact matrix.
3. `src/lesson/SPEC.md` — lesson Schema v2, canonical snapshot v3/v4/v5 boundaries, 21-keyword CSP-safe validator, and invariants (`INV-1`–`INV-18`).
4. `src/ui/SPEC.md` — presentation, controller, import, workspace, and transition contracts.
5. `docs/SCIENTIFIC_TRACEABILITY.md` and `docs/TRACT_SPACE_PROVENANCE.md` — whenever touching scientific claims, entities, fidelity, or data.
6. `tools/assets/SPEC.md` — mandatory before touching Tier 5 offline asset generation.
7. `docs/SECURITY_REVIEW.md` — trust boundaries, bundle-clean verification, and standalone boundary.

Check existing GitHub Issues/PRs and `docs/plans/` before starting. If the change conflicts with an invariant in `AGENTS.md`, bumps a schema version, or replaces a public asset, stop and record the decision in a GitHub Issue before implementing. Never self-mark a `docs/plans/` file as approved.

## 6-tier extension decision ladder

Always choose the lowest tier that satisfies the teaching goal.

### Tier 0 — Local lesson (`status: draft`, no PR required)
- **Use when:** Existing entities, presets, fidelity records, demos, and camera poses suffice and you are prototyping or sharing an external `.md`.
- **Files:** External `<slug>.md` + optional companion image directory (outside `public/`).
- **Invariants:** Keep `status: draft`; respect `<= 512 KiB` Markdown, `<= 200 KiB` static UTF-8 SVG, `<= 750 KiB` raster limits; exact `alt` + URL match between `visuals[]` and inline images.
- **Test command:**
  ```bash
  npm run validate:lesson -- <path/to/lesson.md> [--assets-dir <dir>] [--json]
  ```

### Tier 1 — Checked-in library lesson
- **Use when:** Publishing a reviewed or draft teaching module directly in the viewer's Lessons drawer.
- **Files:**
  - `src/lessons/<slug>.md`
  - `src/lessons/library.json` (`id`, `license: "AGPL-3.0-only"`, `review: "docs/lessons/<slug>-validation.md"`, explicit per-asset `media[]` licenses)
  - `public/media/lessons/<slug>/*` (optional packaged assets; stage with `git add` before `build:publish`)
  - `docs/lessons/<slug>-validation.md` (teaching claims, primary citations, evidence gaps, review state)
  - Unit test matching `test/reference-lesson.test.js` or `test/face-recognition-lesson.test.js`
- **Invariants:** `AGPL-3.0-only` prose; explicit verified rights for every packaged image; follow `skills/write-lesson.md` Invariant #1 (teaching prose vs. **Model & sources**, plus optional `entityNotes` for pop-up card context); human primary-source review required before omitting `status: draft`; no symlinks or private paths under `public/`.
- **Test commands:**
  ```bash
  npm run check:lessons
  npm run validate:lesson -- src/lessons/<slug>.md --assets-dir public/media --json
  node --test test/lesson-library.test.js test/lesson-media-safety.test.js
  ```

### Tier 2 — Catalog, endpoint preset, fidelity, or glossary extension
- **Use when:** Adding a curated `entities.json` entry/inspectable/relationship, a `fibre_filter_presets.json` preset, a `fidelity.json` disclosure record, or a global `src/lesson/glossary.json` term.
- **Files:** `public/data/entities.json`, `public/data/fibre_filter_presets.json`, `public/data/fidelity.json`, `src/lesson/glossary.json`, `docs/SCIENTIFIC_TRACEABILITY.md`, `DATA_LICENSES.md` (if source data changes), and regenerated `docs/LLM_LESSON_AUTHOR_PACK.md`.
- **Invariants:** All **157 Jülich-Brain v3.0.3 MPM regions** (45 default Atlas regions + 112 optional on-demand regions) plus `endpoint.unknown`/`endpoint.ambiguous` are custom `fibreFilter`-eligible under snapshot v5, while `atlasDefaultEntityIds` keeps the established 45-region Atlas default (`INV-15`, `INV-16`). Preserve separate geometry vs activity fidelity statuses (`INV-8`). Keep glossary definitions inert plain text within bounds (`INV-17`) and `entityNotes` targets aligned with accepted entity/inspectable IDs outside snapshot v5 (`INV-18`). Always regenerate `docs/LLM_LESSON_AUTHOR_PACK.md`—never hand-edit it.
- **Test commands:**
  ```bash
  npm run generate:author-pack
  npm run generate:author-pack -- --check
  node --test test/catalog.test.js test/author-pack-drift.test.js test/glossary.test.js test/fibre-endpoint-filter.test.js test/tract-region-mapping.test.js
  ```

### Tier 3 — CSP-safe `atlas-demo` or UI presentation
- **Use when:** Adding a new interactive perceptual/multi-scale neurophysiology widget (`atlas-demo`, currently **9** kinds: `receptive-field`, `visual-field-lesion`, `image-flip`, `composite-face`, `methods-explorer`, `cortical-column`, `eye-optics-8ch`, `retinotopic-v1-warp`, `gabor-filter`), callout style, or presentation feature that stays inside existing renderer state axes.
- **Files:** `src/lesson/schema-definitions.js`, `src/lesson/parse-lesson.js`, `src/ui/` (including pure zero-DOM `src/ui/demos/` + `palette.js` and `src/ui/receptive-field-demo.js`), `src/app/demos-dom.js` (safe DOM/SVG renderer + `#visual-lightbox-demo-host` expand/zoom), `src/bootstrap.js`, `src/ui/SPEC.md`, `src/lesson/SPEC.md`, regenerated `docs/LLM_LESSON_AUTHOR_PACK.md`.
- **Invariants:** Zero `eval` / `new Function` / runtime schema compilation (`INV-11`). Stay within the 21 supported keywords in `src/lesson/schema-validator.js` (or update the interpreter + parity tests explicitly). Keep `src/lesson/` free of Three.js and DOM imports (`INV-7`). Keep UI/storyboarding metadata frozen **outside canonical snapshot v5**—including `entityNotes`, `autoLabelProse: true | false` (up to 4 viewport-aware `priority: 1` pills inside `label-layout.js`'s collision cap), inline prose entity refs (`[[entity:region.fg4|FG4]]` / `[[entity:region.fg4:R]]`, validated in intro/scenes/callouts, skipped in code blocks, driving hover/focus/tap `lbl3d-transient` pills + highlights), `atlas-cue` `trigger: scroll | click | both` (default `both`), `group: <stableId>`, and `steps: [{ id, label, ...delta }]` (`2..8` steps inheriting the parent cue's merged directive), `cascade` `mode: loop | once | manual` and `trigger: auto | scroll | click` (steady stage scrubber + Play/Pause/Prev/Next controls, `.is-cascade-active` active-stage pill highlight, no `"cycle reset"` flash), graded bilateral `selection.secondary` (disjoint from primary selection `selected`/`emphasized` per effective hemisphere; `:L`/`:R` on `bilateral` entities only; does not override visibility/hemispheres), and M4 `visualOverlays` (`labels[].anchorMni` exact MNI label pins in `[-250, 250]`; `markers[].surface` opt-in boolean on `locus`/`lesion`; `surfacePatches` [max 8, max 4 per `(region.*, hemi)`, `layer.cortex` without `:L`/`:R` with snap gate `max(24, 1.6 * radiusMm)` mm or `region.*[:L/R]`, `centerMni` in `[-250, 250]`, `radiusMm: 2..40`, optional unit-normalized `normalAxis` + `normalMinDot` `-1..1` default `0.15` facing-direction filter, `intensity: 0.1..1` default `0.85`]; and `streamlineHighlights` [max 6, `pathway.optic-radiation` without `:L`/`:R` or `tract.*[:L/R]`, `centerMni` in `[-250, 250]`, `radiusMm: 4..50`, `kind: highlight | disconnection`] — all requiring `fidelity.lesson-annotations`). Renderer polish, M3, and M4 subsystems (`src/renderer/anchor-snap.js` nearest-vertex mesh snapping, `src/renderer/wavefront.js` continuous traveling-dot cascade wavefront [`cascadeBridgePoints`, `cascadeWavePoints`, `bridgeTransits`, `regionWaves`] under `fidelity.chronometric-cascade` with `layer.swm` strictly zero-mean in place and Atlas 50/50 intact, `src/renderer/anterior-ribbons.js` multi-strand fibrous anterior ribbons weaving through a translucent saddle-shaped chiasm sheath, sculpted `src/renderer/eye-anatomy.js` continuous sclera-and-cornea shell / biconvex Fresnel lens / batched hairline optical rays, pure zero-Three.js/DOM `src/renderer/conformal-markers.js` opt-in `surface: true` cortical patches [~1.68× nominal radius] + default in-place halos/3D rings/pinpoints + facing-direction filter, pure zero-Three.js/DOM `src/renderer/streamline-highlight.js` uncapped local radial streamline neighborhoods with zero taper at `radiusMm`, dual-tier shared-vertex `contextLines` with `#fibre-filter-display` / `contextOpacity`, `pendingDeferredFibreFilter` outgoing fade preservation, and `lbl3d-transient` slots) stay strictly inside the single `mniGroup` renderer boundary. Render author strings with `createElement`/`textContent` only—never raw HTML (`INV-6`). Require `fidelity.lesson-demos` for scenes using `atlas-demo`. Maintain full readable `?no-webgl=1` parity and 44 px compact targets.
- **Test commands:**
  ```bash
  npm run generate:author-pack -- --check
  node --test test/lesson-schema.test.js test/generated-validators.test.js test/lesson-parser.test.js test/markdown-view-model.test.js test/receptive-field-demo.test.js test/lesson-presentation.test.js
  ```

### Tier 4 — 3D schematic geometry or canonical snapshot axis
- **Use when:** Adding new schematic geometry (e.g. anterior pathway detail), a new canonical snapshot field, or a new renderer control axis.
- **Files:** `src/pathways.js`, `src/lesson/schema-definitions.js`, `src/lesson/scene-state.js`, `src/lesson/commands.js`, `src/lesson/renderer-adapter.js`, `src/main.js`, `docs/ARCHITECTURE.md`, `src/lesson/SPEC.md`, `docs/SCIENTIFIC_TRACEABILITY.md`, regenerated `docs/LLM_LESSON_AUTHOR_PACK.md`.
- **Invariants:** Single `mniGroup` (`matrixAutoUpdate = false`) and single `sceneFromMni` transform (det `+1`). Single `<canvas>` / WebGL context. Canonical snapshot v5 adds optional `fibreFilter` `display: 'isolate' | 'highlight'`, `contextOpacity` (`0..0.5`, default `0.14`), `combine: 'or' | 'and'`, and `rules: [{ target, mode, setA, setB }]` (with strict v2/v3/v4→v5 storage upgrade). Every canonical axis has explicit defaults, deterministic ordering, pure allowlisted command support, and verified adapter capture (`INV-3`, `INV-7`). Label schematic elements honestly; never invent measured anatomy or polarity. Open a GitHub Issue before bumping canonical snapshot or lesson schema versions.
- **Test commands:**
  ```bash
  npm run generate:author-pack -- --check
  node --test test/scene-state.test.js test/scene-commands.test.js test/renderer-adapter.test.js test/camera-pose.test.js test/camera-transition.test.js test/visibility-transition.test.js
  ```

### Tier 5 — Offline anatomical dataset / tractography asset
- **Use when:** Regenerating meshes, tractography streamlines, endpoint maps, or binary bundles from upstream sources.
- **Files:** `tools/assets/`, `scripts/pack-binary-assets.mjs`, `public/data/*`, `public/models/*`, `docs/TRACT_SPACE_PROVENANCE.md`, `DATA_LICENSES.md`, `README.md`.
- **Invariants:** Strictly follow `tools/assets/SPEC.md`: explicit hash-checked inputs, new empty output root, never write into or replace `public/` directly from tooling. DSI Studio cannot be executed from an agent shell (`dsi-command` emits a wrapper for human execution). Separate approval is required before replacing any public asset. Keep mixed-release ICBM 2009a vs MNI152 2009c provenance explicit; no template warp claimed unless performed and documented.
- **Test commands:**
  ```bash
  npm run test:assets
  npm run test:assets:environment
  ```

## Critical build, CI, CSP, and SVG traps

1. **Untracked `public/` files break `build:publish`.** `scripts/check-publish.mjs` refuses untracked (even ignored) files, symlinks, and private source paths (`data-local`, `.pi`, `.t3`, `.workbench`, raw dataset zips) inside `public/`. Always run `git add public/...` before `npm run build:publish`.
2. **Author pack drift fails CI.** Any edit to `public/data/entities.json`, `public/data/fidelity.json`, `public/data/fibre_filter_presets.json`, `public/data/julich_regions.json`, `src/lesson/glossary.json`, or schema/media limits requires running `npm run generate:author-pack` and committing the updated `docs/LLM_LESSON_AUTHOR_PACK.md`.
3. **CI workflow split is intentional.**
   - `.github/workflows/deploy-pages.yml` (`build` job) runs `npm ci --ignore-scripts`, `npm audit --audit-level=high`, `npm run check:lessons`, `npm run generate:author-pack -- --check`, `npm test`, and `npm run build:publish`.
   - `.github/workflows/standalone-binaries.yml` remains separate and intentionally does **not** rerun `npm test` (enforced by `test/standalone-workflow.test.js` and documented in `docs/RELEASES.md` and `docs/SECURITY_REVIEW.md`). Do **not** edit `standalone-binaries.yml` to duplicate `npm test`.
4. **CSP-safe schema validator limit.** `src/lesson/schema-validator.js` implements exactly 21 JSON Schema keywords without `eval` or `new Function`. Adding an unsupported keyword (such as `if`/`then`/`else`, `$ref`, or `patternProperties`) throws at compile time. Test both the recursive validator and Ajv parity via `test/generated-validators.test.js`.
5. **SVG strictness & size limits.** `src/ui/lesson-media-safety.js` enforces `<= 200 KiB` (`204800` bytes) strict static UTF-8 SVGs (no NUL bytes, UTF-16/UTF-32 BOM, `<script>`, `on*`, `href`/`xlink:href`/`src`, external/`data:`/`blob:` URIs, CSS `@import`/`image-set`, or `<!DOCTYPE>`), `<= 750 KiB` (`768000` bytes) rasters (`.png`, `.webp`, `.jpg`, `.jpeg`), and `<= 512 KiB` (`524288` bytes) lesson Markdown.
6. **Production bundle cleanliness.** Never remove `import.meta.env.DEV` guards around development hooks, and never import `src/standalone/` into the ordinary Pages build. After `npm run build:publish`, run the bundle-clean grep and source-map/symlink search from `docs/SECURITY_REVIEW.md#verification` and confirm zero matches.
7. **Coordinate space confusion.** Scene markers (`markers[].mni`, `markers[].pointsMni`) use **MNI/ICBM RAS mm** (`[R, A, S]`), whereas `camera.position` and `camera.target` use **Three.js scene mm** under `sceneFromMni`. Always capture camera poses from **Copy camera pose** (`#copy-camera-pose`) or `window.__view` in dev mode rather than guessing coordinates.
8. **Nix shell non-interactive guard.** `flake.nix` blocks bare non-interactive `nix develop`. Use `direnv exec . sh -c '...'` (or `CI=1 nix develop --command sh -c '...'` as fallback) for Go commands.

## Two-pass local running demo protocol

Always demonstrate and verify the running app in two distinct passes:

### Pass 1 — Development server (interactive debugging & diagnostics)
```bash
npm run dev    # http://127.0.0.1:5180 (dev hooks window.__view and window.__lesson enabled)
```
- Verify zero console errors (a harmless `favicon.ico` 404 is acceptable).
- Inspect `window.__lesson` (`workspaceState`, `navigation`, `controllerState`, `exploreState`) and `window.__view` (`camera.aspect`, the single `mniGroup` found via `window.__view.scene` (`o.isGroup && o.matrixAutoUpdate === false`), `activity`, `fibreFilter`, `labels`, `inspector`).
- Exercise the full lesson flow: entry view, every scene and cue, every `atlas-demo`, **Model & sources**, **Explore this scene** → **Return to lesson** → **Exit lesson**, verifying canvas count stays exactly `1`.

### Pass 2 — HMR-free production preview (stability, cleanliness & fallback)
```bash
npm run build:publish && npm run preview    # http://127.0.0.1:5180
```
- Verify `window.__view` and `window.__lesson` are absent in production.
- Check four viewports/modes:
  1. **Wide desktop** (e.g. `1440×900`): stage framing, prose measure, callouts, split visuals.
  2. **Compact / narrow** (e.g. `390×844`): drawer disclosure, single vertical `#page-scroll`, zero horizontal scroll, 44 px targets.
  3. **Reduced motion** (`prefers-reduced-motion: reduce`): settled camera cuts, paused turntable, calm transitions.
  4. **No-WebGL fallback** (`?no-webgl=1`): full readable prose, lifecycle badge, images, demos, and navigation with zero Three.js requests.
- *(Optional, when touching standalone/Go/packaging code)* Build and launch the standalone workstation binary:
  ```bash
  npm run build:standalone && ./build/brain-atlas
  ```
  Verify `/`, `/data/entities.json`, and `/models/brain_mni.glb` load cleanly over loopback and the process exits cleanly after tab close.

## Mergeable PR verification & closeout checklist

Before handing off or opening a PR:

1. **Stage new `public/` assets first** (`git add public/...`) and confirm no unintended or private files are staged (`git status --short`).
2. **Run full automated gates:**
   ```bash
   npm run check:lessons
   npm run generate:author-pack -- --check
   npm test
   npm run build:publish
   find dist -type f -name '*.map' -o -type l
   ```
   Plus the bundle-clean grep in `docs/SECURITY_REVIEW.md#verification` (expect zero matches).
3. **Run standalone/Go checks when touching Go, standalone, packaging, or build scripts:**
   ```bash
   npm run build:standalone
   direnv exec . sh -c 'CGO_ENABLED=0 go test ./... && go test -race ./internal/standalone && go vet ./...'
   ```
4. **Run browser specs when touching viewer, lesson, filter, animation, or visual code** (see `scripts/browser/README.md`).
5. **Reconcile documentation and traceability** using the matrix in `CONTRIBUTING.md` (and `docs/lessons/<slug>-validation.md` for Tier 1 lesson claims, `DATA_LICENSES.md` / `docs/SCIENTIFIC_TRACEABILITY.md` / `docs/TRACT_SPACE_PROVENANCE.md` for data/representation changes, `docs/ARCHITECTURE.md` / `SPEC.md` for architecture changes).
6. **Complete `.github/PULL_REQUEST_TEMPLATE.md`**, listing exact extension tier, commands run, visual verification evidence, and explicit no-impact rationales for untouched doc categories.
7. **Report remaining human review gates honestly:** never claim a draft lesson is scientifically approved or that automated validation certifies clinical accuracy or media rights.
