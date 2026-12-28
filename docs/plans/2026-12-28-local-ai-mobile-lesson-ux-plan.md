# Local AI Multi-Turn Recovery, Mobile UX, and AI-Native Lesson Integration Plan

- **Status:** Completed & superseded by [2026-12-28-minimal-chrome-2mode-lesson-library-plan.md](2026-12-28-minimal-chrome-2mode-lesson-library-plan.md)
- **Date:** 2026-12-28
- **Related docs:** [PRODUCT.md](../../PRODUCT.md) · [DESIGN.md](../../DESIGN.md) · [AGENT_REFERENCE.md](../AGENT_REFERENCE.md) · [SECURITY_REVIEW.md](../SECURITY_REVIEW.md)

## Problem Statement & Verified Root Causes

On mobile, the opt-in local LLM loaded (`lfm2.5-1.2b` on CPU) but appeared to abort with `"Clarification needed — view unchanged."` — showing no actual clarifying question (or only a brief first-step stub) and offering no way to reply, continue, or start a new session.

Verified root causes in the baseline (`eabe17d`):

1. **Dropped `intent.reason` (`src/llm/command-agent.js`, `src/llm/assistant-session.js`):** When `CommandAgent.plan()` returned `noChangeReason: 'clarify'`, it forwarded only `parsed.explanation` and dropped `parsed.intent.reason`. Small models frequently place the question in `intent.reason` and leave `explanation` empty or stubbed.
2. **Over-aggressive `forceClarify` (`src/llm/view-intent.js`):** Unmatched conversational clauses (e.g. `"Show V1 and explain what it does"`, `"Walk me through face recognition"`) tripped `hasUnmatchedAnatomyAction = true`, locking GBNF decoding to `clarify` only even when valid catalog structures matched.
3. **Rigid single-phase routing (`src/llm/assistant-session.js`):** Every submission ran *either* `runCreateView` (no grounded prose stream) *or* `runExplainView` (no 3D view change), never both.
4. **No multi-turn memory or session lifecycle:** Every request sent `[system, user]` only, overwrote `explanationText`, cleared prose on manual orbit (`clearUndo()`), and had no **New session** reset control.

## Scope & Non-Goals

**In scope:**
- Fix dual view + textual response, clarification recovery, multi-turn follow-ups, and **New session** across all 4 model variants (`qwen3-1.7b`, `lfm2.5-1.2b`, `local-gguf`, `builtin-deterministic`).
- Incorporate `"sliced"` cutaway synonym from `FU-021`.
- Mobile UX/UI audit and targeted fixes (bottom-sheet ergonomics, `model-status` overlap, glossary popover width, viewport-bounded anatomy search, compact sticky stage budget, safe-area insets, touch copy).
- Persona-driven AI-native Lesson integration: deterministic Schema v2 YAML lesson compilation from exploration threads + in-browser follow-up lesson revisions (`append-scene`, `update-scene-view`, `update-scene-prose`, `append-callout`) with Undo and `.md` download.

**Non-goals:**
- No CSP changes (`index.html` and `internal/standalone/handler.go` remain byte-identical).
- No expansion of the 10-command allowlist or weakening of `validateAtlasAssistantCommands`.
- No browser persistence of prompts, threads, Undo stacks, or AI-generated lessons.
- No mutation of checked-in curated lessons or scientific traceability files.
- No freehand raw YAML generation by `1.2B`/`1.7B` models.

## Target Personas & UX Requirements

Full persona definitions live in [PRODUCT.md](../../PRODUCT.md):
- **P1 — Self-Directed Vision / Neuroscience Student** *(existing)*
- **P2 — External-LLM Lesson Author / Educator** *(existing)*
- **P3 — Mobile / Casual Exploratory Learner** *(new — local AI)*
- **P4 — Comparative / Clinical / Cross-Domain Inquirer** *(new — local AI)*

### YAML-Lesson Architectural Decision

Freehand Schema v2 Markdown/YAML generation by `1.2B`/`1.7B` local models is slow and fragile under Brain Atlas's strict parser (`src/lesson/parse-lesson.js` + `validateLessonImport`). Instead, **`src/llm/lesson-composer.js`** compiles:
- **View state** from validated canonical v5 snapshots (produced via the fail-closed `ViewIntent` + 10-command pipeline),
- **Fidelity arrays** deterministically from `deriveFidelityIds()`,
- **Prose / callouts** sanitized against HTML/XSS/unsafe URLs/undeclared images/raw fidelity IDs, and
- **Safety metadata** (`status: draft` + mandatory `AI-generated · may contain mistakes · unreviewed` boundary callout).

Every compiled or revised Markdown document passes through the existing `validateLessonImport()` gate before activation. Curated lessons fork cleanly into an unsaved local `[DRAFT]` copy; **Undo lesson edit** restores the prior draft or unmodified curated lesson.

## Delegation, Failure, and Trust Design

- **Delegation & checkpoints:** Atlas `Ask` runs Phase 1 (view) then Phase 2 (grounded explanation). Only genuine catalog gaps or hemisphere conflicts pause the view (`clarify`), preserving `intent.reason`, saving `pendingClarification`, asking one concrete question, and offering tappable reply chips. Lesson revisions always fork curated content and never overwrite disk files.
- **Failure choreography:**
  - *Preserved:* Applied Phase 1 3D view + Phase 1 summary survive Phase 2 errors/aborts; conversation thread survives manual orbit (`clearUndo()` clears Undo stack only when idle).
  - *Lost:* Unsubmitted prompt draft if tab closes (zero persistence invariant).
  - *Uncertain:* Failed rollback pauses Explain view until resynchronized via Undo retry, manual control, Reset Atlas, or workspace switch.
  - *Context overflow:* Automatic one-shot retry with empty history and `compact: true`.
- **Trust calibration:** Permanent `AI-generated · may contain mistakes · unreviewed` disclosure above `#assistant-thread` and inside every AI-created/AI-revised `[DRAFT]` lesson. Deterministic host status and announcements never interpolate raw LLM output.

## Follow-Up Triage (`.agents/FOLLOWUPS.md`)

| ID | Summary | Disposition | Notes |
|---|---|---|---|
| `FU-021` | M1 AI View phrasing (`"sliced"` cutaway synonym) | **Incorporate** | Milestone 1 (`src/llm/view-intent.js`). |
| `FU-020` | Run `CGO_ENABLED=0 go test ./...` when Go is installed | **Incorporate (conditional)** | Run in final verification if `command -v go` succeeds. |
| `FU-019` | Legacy Playwright spec drift & `axe-core` | **Defer** | Revisit during dedicated legacy Playwright audit; verify `browser-llm-assistant.spec.cjs`. |
| `FU-022` | M2 minor fidelity-ordering polish | **Defer** | Revisit on next `workspace-controller` fidelity change. |
| `FU-023` | M3 renderer retention / GLB disposal | **Defer** | Revisit on next `src/main.js` / `src/renderer/` change. |
| `FU-013` | M3 wavefront visual refinement | **Defer** | Unchanged. |

## Milestones & Verification Criteria

### Milestone 1 — Dual View + Text, Multi-Turn Follow-Ups, Clarification Recovery, New Session
- New `src/llm/conversation.js` (`MAX_CONVERSATION_TURNS`, `isNewSessionRequest`, `resolveFollowUpRequest`, `extractExploratoryViewQuery`, `formatConversationHistory`, `buildFollowUpSuggestions`).
- Edit `src/llm/view-intent.js` (`"sliced"` synonym), `src/llm/command-agent.js` (`conversationHistory`, `intentReason`, `intent`), `src/llm/atlas-assistant.js` (`conversationHistory`, `maxTokens`), `src/llm/explainer.js` (`history`, `viewOutcome`, `lessonContext`, `compact`, non-empty fallback), `src/llm/deterministic-assistant.js` (dual-phase `viewOutcome` + clarification guidance), `src/llm/assistant-session.js` (in-memory thread, dual-phase `submit`, `startNewSession`, overflow retry, `clearUndo` thread preservation), `src/ui/assistant-panel.js` (`#assistant-thread`, `#assistant-new-session`, dynamic follow-up chips), and `src/style.css`.
- Tests: `test/llm-conversation.test.js` + updated `test/assistant-panel.test.js`, `test/llm-command-agent.test.js`, `test/llm-explainer.test.js`, `test/llm-deterministic-assistant.test.js`.
- Gate: `npm test && npm run check:lessons && npm run build:publish`, leak checks, Playwright `browser-llm-assistant.spec.cjs`, push to `origin/main`.

### Milestone 2 — Mobile UX & UI Audit and Refinements
- Playwright baseline + post-fix audit at `320×568`, `375×667`, `390×844`, `430×932`, and `844×390` across Atlas, Assistant, Viewer controls, Lesson, and Temporary Atlas.
- Bottom-sheet expand/compact toggle (`#assistant-sheet-expand`), coarse-pointer chip focus restraint, compact `.model-status` repositioning, `.glossary-definition` `min(360px, calc(100vw - 24px))`, viewport-bounded `.anatomy-catalog`, single-row scrollable `.stage-legend`, tighter `.stage-cascade`/`.stage-caption`, `env(safe-area-inset-*)` padding, device-neutral `#fibre-filter-selection-help`, compact `#lesson-import-source`.
- Gate: `npm test && npm run build:publish`, Playwright sweep + visual screenshot review, push to `origin/main`.

### Milestone 3 — Persona-Driven AI-Native Lesson Integration
- New pure `src/llm/lesson-composer.js` (`serializeSnapshotToSceneYaml`, `sanitizeLessonProse`, `composeLessonFromTurns`, `classifyLessonIntent`, `reviseLessonMarkdown`).
- Wire `updateLocalLessonDraft` in `src/app/workspace-controller.js`, `getLessonContext` / `openDraftLesson` / `restoreLessonCheckpoint` in `src/bootstrap.js`, `lessonUndoStack` / `openAsDraftLesson` / `undoLessonRevision` / `getDownloadableDraftSource` in `src/llm/assistant-session.js`, and `#assistant-open-lesson` / `#assistant-undo-lesson` / `#assistant-download-lesson` in `src/ui/assistant-panel.js`.
- Tests: `test/llm-lesson-composer.test.js` + expanded `test/assistant-panel.test.js` + Playwright E2E assertions.
- Docs: update `README.md`, `docs/ARCHITECTURE.md`, `src/ui/SPEC.md`, and `docs/SECURITY_REVIEW.md`.
- Gate: full verification suite, non-author `three-lens-review` (when available), fixes, push to `origin/main`.

## Assumptions & Re-Plan Triggers

- Assumes `src/llm/lesson-composer.js` imports zero `yaml`/`remark-*`/parser packages to avoid inflating the initial Atlas bundle.
- Re-plan if CSP changes, command-allowlist expansion, or AI persistence become necessary; if surgical Markdown splicing breaks on checked-in lessons (`retina-to-v1.md` / `face-recognition.md`); if mobile layout conflicts require top-level shell redesign; or if `git push origin main` fails due to branch protection/divergence.
