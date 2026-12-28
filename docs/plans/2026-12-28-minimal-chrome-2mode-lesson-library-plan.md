# Minimal-Chrome 2-Mode UX, Inline 3D Unlock, AI Slide Target Control, and Persistent Local Lesson Library

- **Status:** Approved (executing on `main`)
- **Date:** 2026-12-28
- **Governance issue:** [brain-atlas#66](https://github.com/brain-atlas/brain-atlas.github.io/issues/66)
- **Supersedes:** [2026-12-28-local-ai-mobile-lesson-ux-plan.md](2026-12-28-local-ai-mobile-lesson-ux-plan.md)
- **Related docs:** [PRODUCT.md](../../PRODUCT.md) · [DESIGN.md](../../DESIGN.md) · [AGENT_REFERENCE.md](../AGENT_REFERENCE.md) · [SECURITY_REVIEW.md](../SECURITY_REVIEW.md)

## Goal & Problem

The previous 4-state workspace model (`Atlas Home`, `Curated Lesson`, `Temp Lesson Atlas`, `Draft Lesson`) made it hard to tell which mode was active, hid `Lessons` inside Lesson mode, jumped `AI Assistant` across desktop/mobile positions, split draft controls across three locations, and silently wiped saved Atlas Home settings on lesson exit.

This plan collapses the UI into **2 unmistakable modes (`Atlas` and `Lesson`)** with minimal viewport chrome (`>= 44×44` icon triggers opening modals/drawers), adds inline **Unlock 3D** inside Lesson scenes, gives the Lesson AI drawer an explicit **`Ask | Refine slide | Insert slide`** selector, and introduces a bounded, fail-closed browser-local **Lesson Library** (`brain-atlas.custom-lessons`) so imported lessons, AI-created lessons (with editable titles), and base-lesson overrides auto-save locally without touching checked-in files.

## Scope & Non-Goals

**In scope:**
- Pure, fail-closed `src/ui/lesson-storage.js` (`brain-atlas.custom-lessons`, `schemaVersion: 1`, max 20 lessons, 2 MiB UTF-8 cap before `JSON.parse`, `validateLessonImport()` re-validation, AI draft boundary callout contract).
- `src/llm/lesson-composer.js` upgrades (`generateDraftLessonTitle`, `updateLessonTitleMarkdown`, `insert-scene-after`, `refine-scene`) keeping imports strictly `../lesson/fidelity.js` and `../shared/utils.js`.
- `src/llm/assistant-session.js` & `src/ui/assistant-panel.js`: 3-way `Ask | Refine slide | Insert slide` control, editable lesson title on save, slim monochrome SVG header icons, `resetLessonContext()`, Undo synced with `brain-atlas.custom-lessons`.
- `index.html`, `src/style.css`, `src/ui/workspace-session.js`, `src/app/workspace-controller.js`, `src/app/lesson-presenter.js`, `src/app/panels-dom.js`, `src/app/dialogs-dom.js`, `src/bootstrap.js`:
  - 2-mode topbar (`Atlas` | `<Active Lesson> ×`), `⋯` Lesson actions modal, always-available `Lessons` modal (Base lessons + Your lessons + Import `.md` + Author pack + Full reset), always-fixed `AI Assistant` icon.
  - Edge-to-edge Atlas stage with floating top-right icon rail (`Viewer controls`, `Model & sources`) and compact bottom-left `Inspect anatomy` icon.
  - `#viewer-console` retained inside `<dialog id="viewer-controls-dialog">` with all existing child IDs unchanged so `src/renderer/panel-bridge.js`, `src/main.js`, and `src/app/saved-views-dom.js` stay untouched.
  - Inline **Unlock 3D** on the Lesson stage with reversible Reset and zero mutation of Atlas Home.
  - Unified `Lessons` modal with base-lesson override badges, per-lesson Rename / Download `.md` / Reset to default / Delete, and **Full reset** confirmation (optional unchecked checkbox to also reset Atlas Home & Saved Views).
  - `[×]` closes the active lesson slot back to persistent Atlas Home without wiping Atlas Home or deleting auto-saved lessons.
- Docs reconciliation, unit/integration tests, live Chromium E2E, standalone Go checks, and cross-provider 3-lens review.

**Non-goals:**
- No CSP changes (`index.html` and `internal/standalone/handler.go` remain byte-identical).
- No expansion of the 10-command AI allowlist.
- No persistence of AI chat threads, prompts, explanations, model preferences, or Undo stacks.
- No mutation of checked-in `src/lessons/*.md`, `public/data/entities.json`, `public/data/fidelity.json`, or `docs/lessons/*-validation.md`.
- No changes to the single `mniGroup` coordinate transform or renderer adapter contract.

## Design & Decisions

Recorded in [brain-atlas#66](https://github.com/brain-atlas/brain-atlas.github.io/issues/66):
1. **Browser-local Lesson Library (`brain-atlas.custom-lessons`):** Bounded `schemaVersion: 1` `localStorage` envelope (20 lessons, 2 MiB UTF-8 pre-parse cap), fail-closed re-validation through `validateLessonImport()`, AI draft contract check (`status: draft` + intro boundary callout). Bundled `public/media/` images persist across reload; user-attached local companion files remain tab-only with explicit notice.
2. **2-Mode Minimal-Chrome Shell:** `Temp Lesson Atlas` (`inspect:` history mode) and destructive `Exit lesson` resets are retired. `Atlas` is always the persistent base case; `[×]` exits the active lesson slot cleanly; inline **Unlock 3D** keeps scene exploration local and reversible; `Open lesson` folds into `Lessons`.
3. **Storage sync on Undo:** Undoing an AI lesson edit restores the prior checkpoint in `brain-atlas.custom-lessons` (or removes the override/custom record if returning to an unmodified base lesson or Atlas).
4. **Bundle split preserved:** Initial Atlas boot without `?lesson=` keeps `src/ui/lesson-runtime.js` lazy-loaded on demand when opening `Lessons`, `Import`, saving an AI lesson, or navigating directly to `/?lesson=<id>`.

## Follow-Up Triage (`.agents/FOLLOWUPS.md`)

| ID | Summary | Disposition | Notes |
|---|---|---|---|
| `FU-022` | M2 minor test & fidelity-ordering polish | **Incorporate** | Address cleanup items where touching `workspace-controller.js` / `test/assistant-panel.test.js`. |
| `FU-019` | Legacy Playwright spec drift & `axe-core` | **Defer** | Separate legacy Playwright audit. |
| `FU-023` | M3 renderer retention & GLB disposal | **Defer** | `src/main.js` and `src/renderer/` are untouched here. |
| `FU-021` | M1 AI View low-priority phrasing | **Defer** | Unrelated phrasing tweaks. |

## Milestones

1. **Milestone 0 — Governance & Plan Gate:** Issue #66, route lock, durable plan doc gated via `agent-kit plan-gate check` and committed to `main`.
2. **Milestone 1 — Fail-Closed Lesson Store & Composer Upgrades:** `src/ui/lesson-storage.js`, `src/llm/lesson-composer.js`, `test/lesson-storage.test.js`, `test/llm-lesson-composer.test.js`.
3. **Milestone 2 — AI Slide Target Selector & Editable Title Flow:** `src/llm/assistant-session.js` and `src/ui/assistant-panel.js`.
4. **Milestone 3 — Minimal-Chrome 2-Mode Shell & Unified Lessons Modal:** `src/ui/workspace-session.js`, `index.html`, `src/style.css`, `src/app/workspace-controller.js`, `src/app/lesson-presenter.js`, `src/app/panels-dom.js`, `src/app/dialogs-dom.js`, `src/bootstrap.js`.
5. **Milestone 4 — Docs, Tests, Verification, E2E, & 3-Lens Review:** Reconcile `docs/AGENT_REFERENCE.md`, `docs/SECURITY_REVIEW.md`, `docs/ARCHITECTURE.md`, `src/ui/SPEC.md`, `PRODUCT.md`, `README.md`; update tests; run full suite + live Chromium E2E; run cross-provider 3-lens review; fix P0–P2 findings; commit and push to `origin/main`.

## Verification

```bash
npm test
npm run check:lessons
npm run build:publish
rg -uu '__view|__lesson|_brain-atlas/lifecycle' dist/assets
find dist -type f -name '*.map' -o -type l
direnv exec . npm run build:standalone
direnv exec . sh -c 'CGO_ENABLED=0 go test ./... && go test -race ./internal/standalone && go vet ./...'
direnv exec . npm run test:assets
```

Plus live Chromium E2E (`playwright-cli` against `npm run preview`) at desktop (`1280×800`) and mobile (`390×844`, `320×568`) covering mode switching, persistent Atlas Home, inline Unlock 3D + Reset, `Refine slide` + `Insert slide` positioning, reload persistence, `[×]` close-to-base, Rename, Download `.md`, base-lesson Reset to default, Full reset (lessons-only and with Atlas), zero console/CSP errors, zero overflow across breakpoints, zero AI thread/prompt storage keys, and `>= 44px` hit targets.

## Risks & Re-plan Triggers

- Moving `#viewer-console` into `<dialog id="viewer-controls-dialog">` must preserve every child ID read by `src/renderer/panel-bridge.js` and `src/app/saved-views-dom.js`.
- Re-plan if CSP changes, AI allowlist expansion, or `src/main.js` / renderer-adapter contract changes become necessary, or if `localStorage` quota conflicts with existing required test contracts.
