# Plan: Deep-Module Structural Refactor (M0–M4)

- **Status:** **Implemented (M0–M4)** — All five ordered milestones (`M0`–`M4`) completed per `D1`–`D11`; `.pi/` is deprecated, so durable plans live under `docs/plans/`.
- **Date:** 2026-12-22
- **Branch:** `main`
- **Integrity Mode:** `development`
- **Checkpoint Cadence:** `autonomous` (gated per milestone by independent cross-provider Critic + Challenger audits and Final Success Audit)

## Goal & Problem Statement

A four-slice read-only audit of `brain-atlas.github.io` (36,197 source lines across `src/`) identified literal and structural duplication, shallow extraction boundaries with large callback/dependency bags, overlapping state ownership, and brittle source-regex tests. In the AI View feature specifically, validating command *legality* without validating *user intent* let small local models (`LFM2.5-1.2B`, `Qwen3-1.7B`) emit unrequested `cutaway=50`, mis-map eye/dorsal-stream/ventral-stream requests to optic radiation or cerebellar nuclei, truncate JSON output, and race async submissions during model download. Five renderer state-ownership defects and a contradictory hemisphere-visibility explanation were also reproduced directly.

This plan executes five ordered milestones (`M0` prerequisite + `M1`–`M4`) to replace narrow patches with deep modules, single state owners, shared grounding/fidelity/utility seams, and behavioral closure tests.

## Scope & Explicit Non-Goals

- **In Scope:**
  - `M0`: Extract zero-dependency `src/shared/utils.js` + `test/helpers/catalog.js`; replace source-scraping and fake-controller tests with behavioral tests; keep all CSP/security/coordinate-frame checks.
  - `M1`: Rebuild AI View around `src/llm/atlas-grounding.js`, `src/llm/scene-projection.js`, `src/llm/view-intent.js` (typed intent contract, request-scoped grammar, deterministic scene compiler, postcondition verifier), transactional `src/llm/assistant-session.js`, `src/llm/capabilities.js`, `src/llm/abort.js`, and resource-owned runtime submodules (`model-source.js`, `model-cache.js`, `inference-session.js`) behind the unchanged `src/llm/runtime.js` facade.
  - `M2`: Single `src/lesson/fidelity.js` derived-fidelity owner; single `commitAtlasView` transaction and unified workspace state machine in `src/app/workspace-controller.js`; extract `src/app/lesson-presenter.js` with shared `resolveCueTarget`; consolidate `createDeclaredImage` (`no-referrer`), split `src/app/demos-dom.js` into per-kind modules under `src/app/demos/`, and clean up small UI duplications.
  - `M3`: `src/renderer/material-controller.js` (independent axes), `src/renderer/visibility-registry.js` (effective hemisphere visibility + non-empty draw-range check), `src/renderer/fibre-layer.js` + atomic `src/renderer/asset-loader.js` prepare-then-publish, `src/renderer/camera-controller.js`, shared overlay/pathway helpers, and retirement of dead `writeFiltered*` writers.
  - `M4`: Split `src/lesson/parse-lesson.js` into focused modules (`yaml-locator.js`, `markdown-checks.js`, `visual-overlays.js`, `cue-parser.js`, `demo-parser.js`), deduplicate `schema-definitions.js` / `scene-state.js` / `renderer-adapter.js`, extract `scripts/_lesson-cli-utils.mjs` and remove double-parse in `scripts/validate-lesson.mjs`, relax remaining brittle prose/count tests, and reconcile current docs (`docs/ARCHITECTURE.md`, `src/lesson/SPEC.md`, `src/ui/SPEC.md`, `AGENTS.md`).
- **Explicit Non-Goals:**
  - Do **not** delete or mutate `public/data/regions.json` or any provenance-pinned public dataset asset.
  - Do **not** change `FU-013` wavefront aesthetics, resting 50/50 association-tract direction, or strictly zero-mean `layer.swm` motion.
  - Do **not** modify `internal/standalone`, `internal/releasepack`, `cmd/`, or binary release workflows beyond verifying `CGO_ENABLED=0 go test ./...` stays green.
  - Do **not** add runtime npm dependencies, change `@wllama/wllama` pin (`"4.1.0"`), relax CSP, or push to any git remote.

## Hard Invariants (`AGENTS.md`)

1. **Single coordinate frame & transform:** One `mniGroup` (`matrixAutoUpdate = false`) with `sceneFromMni` and exact 12-child add order: `brainGroup`, `anteriorGroup`, `markerGroup`, `visualOverlayGroup`, `labelGroup`, `dynamicLabelGroup`, `regionGroup`, `fibreGroup`, `tractGroup`, `swmGroup`, `cascadeBridgePoints`, `cascadeWavePoints`.
2. **Real bilateral data:** Right label = left label + 1000; optic radiation right-side mirror remains the sole documented legacy exception.
3. **Scientific honesty:** Anterior pathway schematic; OR modeled illustrative LGN→V1; association tracts modeled 50/50; `layer.swm` = Short-range tractography contours with strictly zero-mean vibration and no net travel; `Draft` lifecycle never a fidelity category; AI output permanently under `AI-generated · may contain mistakes · unreviewed`, text-only (`zero innerHTML`).
4. **Security & CSP:** Zero `eval`/`new Function`, zero `blob:` scripts, zero static imports of `src/llm/runtime.js` or `@wllama/wllama` outside opt-in dynamic import, zero `_`-prefixed runtime test options outside `src/llm/runtime.js`, `wllama.setCompat(null)`, zero assistant persistence in web storage, fail-closed 10-command allowlist banning `scene.replace`/`visual.set`/`controls.set`/`annotations.set`, `no-referrer` on declared lesson images, `unloadForContextLoss()` on `webglcontextlost`, zero `__view`/`__lesson` in production `dist/`.

## Ordered Milestones & Exit Gates

| Milestone | Scope | Key Exit Checks |
| :--- | :--- | :--- |
| **M0** | Shared `src/shared/utils.js`, `test/helpers/catalog.js`, behavioral replacements for source-scraping tests | `npm test && npm run check:lessons && npm run test:assets && npm run build:publish` + Critic/Challenger `PASS` |
| **M1** | Deep AI View (`atlas-grounding`, `scene-projection`, `view-intent`, `assistant-session`, `capabilities`, `abort`, runtime submodules) | Unit/closure tests + **Live `LFM2.5-1.2B` & `Qwen3-1.7B` exact-scene verification** + real-WebGL Playwright assistant UI check + `npm run build:publish` + Critic/Challenger `PASS` |
| **M2** | `src/lesson/fidelity.js`, `commitAtlasView` + unified workspace state machine, `LessonPresenter`, `createDeclaredImage`, per-kind `demos/` | `npm test && npm run check:lessons && npm run build:publish` + Playwright Atlas/Lesson/Explore/Demos specs + Critic/Challenger `PASS` |
| **M3** | `material-controller`, `visibility-registry`, `fibre-layer`, atomic `asset-loader`, `camera-controller`, slim `main.js` | Closure tests for all 5 reproduced renderer bugs + Playwright animation/filter/labels/power/production specs + `npm run build:publish` + Critic/Challenger `PASS` |
| **M4** | Split `parse-lesson.js`, deduplicate schemas/adapter, `scripts/_lesson-cli-utils.mjs`, eliminate CLI double-parse, doc reconciliation | Full matrix (`npm test`, `npm run check:lessons`, `npm run generate:author-pack -- --check`, `npm run test:assets`, `npm run build:publish`, `CGO_ENABLED=0 go test ./...`, live LLM + WebGL smoke) + Final Success Audit `PASS` |

## Follow-Up Triage (from `.agents/FOLLOWUPS.md`)

| ID | Summary | Disposition | Rationale |
| :--- | :--- | :--- | :--- |
| `FU-013` | Interactive visual refinement pass on the M3 dot-wavefront visualization | `Defer` | Out of scope for structural refactor; preserve resting 50/50 association direction, zero-mean `layer.swm`, and `fidelity.chronometric-cascade`. Revisit after M0–M4 close. |

## Settled Design Notes & Re-Plan Triggers

- Durable plans live in `docs/plans/` rather than deprecated `.pi/plans/`. Existing historical `.pi/plans/` files remain untouched in this initiative.
- **Completion Summary (M0–M4):**
  - `M0`: Consolidated shared utilities in `src/shared/utils.js` and `test/helpers/catalog.js`; replaced brittle source-scraping tests with behavioral tests.
  - `M1`: Delivered grounded AI View (`atlas-grounding.js`, `scene-projection.js`, `view-intent.js`, `assistant-session.js`, `capabilities.js`, `abort.js`) and resource-owned runtime submodules (`model-source.js`, `model-cache.js`, `inference-session.js`) behind `src/llm/runtime.js` while keeping `@wllama/wllama` pinned to `"4.1.0"` and zero persistence/CSP boundaries intact.
  - `M2`: Consolidated derived fidelity in `src/lesson/fidelity.js`, extracted `src/app/lesson-presenter.js`, `createDeclaredImage` (`src/app/markdown-dom.js`), per-kind `src/app/demos/*` and `src/ui/demos/*`, and unified `src/app/workspace-controller.js` around `commitAtlasView`.
  - `M3`: Extracted `src/renderer/{material-controller,lesson-material-bindings,visibility-registry,fibre-layer,camera-controller}.js` and atomic prepare-then-publish `asset-loader.js`, closed all five reproduced renderer bugs, and retired dead `writeFiltered*` writers.
  - `M4`: Split `src/lesson/parse-lesson.js` into `yaml-locator.js`, `markdown-checks.js`, `visual-overlays.js`, `cue-parser.js`, and `demo-parser.js`; deduplicated `schema-definitions.js` and retired legacy `scene-state.js` helper re-exports; extracted `scripts/_lesson-cli-utils.mjs` and eliminated double-parse in `scripts/validate-lesson.mjs`; relaxed brittle prompt/drift assertions; and reconciled `docs/ARCHITECTURE.md`, `src/lesson/SPEC.md`, and `src/ui/SPEC.md` (`AGENTS.md` and `docs/AGENT_REFERENCE.md` preserved untouched).
- **Re-plan if:** any milestone hits 2 consecutive audit rounds of same-surface churn or dual-invariant recoil; any `AGENTS.md` invariant conflicts with a planned consolidation; live `LFM2.5-1.2B` or `Qwen3-1.7B` fails exact-scene assertions or Wllama GBNF compilation; or `CGO_ENABLED=0 go test ./...`, `npm run build:publish`, or Playwright verification surfaces an unexpected regression.
