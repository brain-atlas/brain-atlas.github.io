# LLM Lesson Authoring Workflows & Trap Remediation Plan

- **Status:** **Implemented**
- **Approved by / date:** Repository owner in chat, 2026-12-19
- **Created:** 2026-12-19
- **Branch:** `main`
- **Implementation commits:** M1 `6a48982`, M2 `595b4f6`, M3 `61bba40`, M4 (this commit)
- **Source research:** `.pi/research/2026-12-19-llm-lesson-authoring-spike/`

## Goal

Remediate the concrete traps, documentation drifts, and workflow gaps surfaced by
the 2026-12-19 LLM lesson-authoring spike so both target personas work cleanly:

1. **Workflow 1 (Constrained, zero code edits):** Author validated Schema v2
   lessons using a single generated compact catalog pack, attach optional
   memory-only local companion images for `asset:` visuals in **Open lesson**,
   copy exact Three.js camera pose YAML in production Atlas, and validate any
   `.md` lesson locally from the CLI.
2. **Workflow 2 (Unconstrained, extension + mergeable PR):** Work from a clear
   `CONTRIBUTING.md`, `.github/PULL_REQUEST_TEMPLATE.md`, `skills/extend-lesson.md`,
   synced `skills/`/`SPEC.md`/`README.md`, and PR CI running `npm run check:lessons`
   and `npm test`.
3. **Repository governance:** Retire `.beads/` completely after preserving
   deferred/blocked institutional memory in `docs/FUTURE_FEATURES.md`.

## Scope & Non-Goals

- **In scope:** Milestones `M1`–`M4` below.
- **Non-goals:** No zip bundle export in **Download lesson** (remains UTF-8
  `lesson.md`); no persistence of local Markdown or attached companion images
  across reload; no modifications to `.github/workflows/standalone-binaries.yml`;
  no new coordinate transform, canvas, WebGL context, or dataset regeneration;
  no remote pushes or release mutations.

## Settled Design Decisions

1. **Complete `.beads/` retirement:** Migrate the 12 deferred and 1 blocked
   non-closed records from `.beads/issues.jsonl` (omitting `brain-atlas-9876`,
   already shipped in `0ec6f05`) into `docs/FUTURE_FEATURES.md`; delete `.beads/`;
   remove `.beads.gate.lock` from `.gitignore` (and add `.t3/`); remove `.beads`
   from `scripts/check-publish.mjs`, `test/private-data.test.js`, and
   `docs/SECURITY_REVIEW.md`; update active governance docs to GitHub Issues/PRs
   and `.pi/plans/`. Historical scientific/release decision IDs remain factual
   context in provenance records.
2. **Memory-only local companion images (`src/ui/lesson-media-safety.js`):**
   Extract pure browser+Node validation matching `scripts/check-lessons.mjs`
   size limits (`200 KiB` SVG, `750 KiB` raster) and strict SVG safety rules
   (blocking scripts, event handlers, external/`data:` URIs, `<foreignObject>`,
   `<iframe>`, `<object>`, `<embed>`). Keep 2-arg `validateLessonImport(source, catalog)`
   and its exact `result.value.summary` keys unchanged for `createLessonLibrary`
   and existing tests; pass optional `{ availableAssets, assetDiagnostics }` from
   `dialogs-dom.js` and `scripts/validate-lesson.mjs` so unbundled, unattached
   `asset:` paths fail cleanly with `import.visual.unbundled-asset`. Serve
   attached files via memory-only `URL.createObjectURL` entries revoked on
   replace, Exit lesson, and `pagehide`.
3. **Production-safe Copy camera pose (`#copy-camera-pose`):** Add a `>= 44×44` px
   control inside `#explore-camera-controls` (`#viewer-full-controls`), backed by
   `src/ui/camera-pose.js` and `rendererAdapter.captureRenderedCamera()`
   (`src/main.js:2863-2865`), emitting Schema v2 YAML in Three.js scene mm with
   clipboard-denial fallback and zero camera/state mutation.
4. **PR CI tests in `deploy-pages.yml` only:** `test/standalone-workflow.test.js`
   explicitly forbids `npm test` inside `standalone-binaries.yml` (historical
   decision `brain-atlas-ek3`). Add `npm run check:lessons` and `npm test` to
   `.github/workflows/deploy-pages.yml`'s `build` job before `npm run build:publish`.
5. **Compact author pack under `docs/`:** Generate tracked
   `docs/LLM_LESSON_AUTHOR_PACK.md` (`<= 50 KiB`) via
   `scripts/generate-author-pack.mjs` (`--check` verified by
   `test/author-pack-drift.test.js`), keeping it outside `public/`.

## Milestones & Verification

- **M1 — Retire `.beads/` + migrate deferred backlog:**
  - Verify `test ! -e .beads`, active-path `.beads` grep clean,
    `npm run check:lessons`, `npm test`, `npm run build:publish`.
- **M2 — Workflow 1 runtime upgrades (companion assets + Copy camera pose):**
  - Verify new unit tests (`lesson-media-safety`, `camera-pose`, extended
    `lesson-import`), `npm run check:lessons`, `npm test`, `npm run build:publish`,
    `dist/assets/*.js` debug/lifecycle grep, and browser preview checks (`390×844`
    touch targets, unattached rejection, malicious SVG rejection, valid SVG across
    Explore/Return/Exit, and `?no-webgl=1`).
- **M3 — Standalone CLI validator + drift-tested author pack:**
  - Verify `npm run validate:lesson -- .pi/research/2026-12-19-llm-lesson-authoring-spike/smoke-test-lesson.md`,
    `npm run generate:author-pack -- --check`, `npm run check:lessons`,
    `npm test`, and `npm run build:publish`.
- **M4 — Workflow 2 contributor kit, docs/skills/SPEC sync & PR CI:**
  - Verify full JS test suite (including `release-docs.test.js` and
    `standalone-workflow.test.js`), `npm run check:lessons`,
    `npm run generate:author-pack -- --check`, `npm run build:publish`,
    debug-hook grep, `npm run build:standalone:site`, and Go test/race/vet.

## Residual Risks & Re-Plan Triggers

- If `isSafeSvgContent` rejects any checked-in SVG under `public/media/lessons/`,
  reconcile before enforcing.
- Any conflict with `test/release-docs.test.js`, `test/standalone-workflow.test.js`,
  or `scripts/browser/hardening.spec.cjs` (`INV-52`/`INV-60`) must be fixed without
  weakening invariants.
- Physical iOS/Android/screen-reader validation remains deferred (documented in
  `docs/FUTURE_FEATURES.md`).
