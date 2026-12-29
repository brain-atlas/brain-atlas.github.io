# Brain Atlas — Product & UX Invariants

Durable product definition, target personas, interaction modality rules, and agentic UX invariants for **Brain Atlas**. Visual tokens and typography live in [DESIGN.md](DESIGN.md). *(Superseded by the 2026-12-29 T3 Focused Local AI simplification; prior architecture notes in `docs/plans/2026-12-28-local-ai-mobile-lesson-ux-plan.md` are historical.)*

## Purpose & Audience

`brain-atlas` is a static, account-free interactive 3D viewer and spatial-lesson system for the human **visual system** and whole-brain template anatomy in one shared MNI/ICBM RAS-mm frame. Everything posterior to the optic chiasm uses atlas/template data; only the anterior eye → chiasm → LGN pathway is schematic.

### Targeted Personas

| ID | Persona | Context & Expertise | Core Jobs |
|---|---|---|---|
| **P1** | **Self-Directed Vision / Neuroscience Student** *(existing)* | Desktop or tablet; learning retinotopy, chiasmatic decussation, LGN, optic radiation, and cortical streams alongside notes. Medium domain curiosity, low–medium tool expertise. | Complete structured Schema v2 lessons via scroll or transport; inspect cited anatomy cards; temporarily jump into Atlas to orbit/filter and return to the exact reading position. |
| **P2** | **External-LLM Lesson Author / Educator** *(existing)* | Desktop with checkout or chat LLM; builds reusable curricula, clinical cases, or lecture walkthroughs. High domain expertise, variable coding skill. | Copy the starter pack (`docs/LLM_LESSON_AUTHOR_PACK.md`), author strict Schema v2 Markdown/YAML lessons, validate locally with line/column diagnostics, attach memory-only companion images, capture scene-mm poses, and download/share `lesson.md`. |
| **P3** | **Mobile / Casual Exploratory Learner** *(local AI)* | Phone (`320–430px` portrait or `844×390` landscape) on limited memory/bandwidth, often Safari/iOS or Android Chromium. Low tool expertise; expects immediate visual + plain-language feedback without dead ends or surprise downloads. | Run deterministic view updates with zero download; opt in to ask natural-language questions about what is shown with grounded plain-language feedback; inspect the brain above a compact bottom sheet or expand to read. |
| **P4** | **Comparative / Clinical / Cross-Domain Inquirer** *(local AI)* | Desktop or mobile; compares regions across visual, memory, face, language, or auditory networks, tests "what if" views, and turns exploratory prompts into shareable draft lessons. High domain expertise, low patience for brittle prompts or silent failures. | Run deterministic view updates and grounded explanations; compile a single prompt atomically in memory into a validated `[DRAFT]` Schema v2 lesson with Undo and `.md` export — never mutating curated lessons. |

## Capabilities and Constraints

- **One stage, one coordinate frame, one runtime transform:** Atlas Home, Lessons, inline Lesson 3D Unlock, and AI-driven views share the single Three.js canvas, `mniGroup` transform (`det +1`), and canonical v5 snapshot model.
- **No backend, accounts, or AI chat persistence:** Prompts, responses, model status, and Undo stacks remain strictly in memory for the current tab. Global Atlas settings persist in `brain-atlas.atlas-state`, and validated custom/imported lessons plus base-lesson overrides auto-save in `brain-atlas.custom-lessons` (`<= 20` lessons, `<= 2 MiB` UTF-8, fail-closed `validateLessonImport()`; see [brain-atlas#66](https://github.com/brain-atlas/brain-atlas.github.io/issues/66)). Checked-in base lessons remain immutable on disk and can always be restored.
- **Zero eager heavy downloads:** Three.js loads only after the WebGL2 probe. `src/llm/runtime.js`, Wllama WASM, compat WASM, and external weights load only after explicit user opt-in. `src/llm/view-commands.js` and `src/llm/draft-lesson.js` stay pure and free of `yaml`/`remark-*`/parser dependencies.
- **Strict CSP & text-only DOM:** `index.html` and `internal/standalone/handler.go` keep byte-identical CSP directives (no JS `eval`, `new Function`, or `blob:` scripts). Assistant UI renders strictly via `createElement`/`textContent` with zero `innerHTML`.
- **Fail-closed command allowlist:** AI view mutations pass strictly through the 10 allowlisted canonical commands (`camera.set`, `visibility.set`, `hemispheres.set-global`, `hemispheres.set-entity`, `fibre-filter.set`, `cutaway.set`, `material.set`, `playback.set`, `selection.set`, `turntable.set`). Banned commands (`scene.replace`, `visual.set`, `controls.set`, `annotations.set`) never run through AI planning.
- **Curated record quarantine:** Curated checked-in lessons, `public/data/entities.json`, `public/data/fidelity.json`, `docs/SCIENTIFIC_TRACEABILITY.md`, and `docs/lessons/*-validation.md` are never mutated on disk by AI output. Revising a curated lesson creates a local `[DRAFT]` override (or tab-only `local:` copy if storage is full, unavailable, or quarantined) with an explicit `AI-generated · may contain mistakes · unreviewed` boundary disclosure.
- **Mobile & CPU memory protection:** Local inference uses the single pinned Apache-2.0 `qwen3-1.7b` model on CPU (`n_gpu_layers: 0`, `n_parallel: 1`, `warmup: false`) via same-origin Wllama / compat WASM when needed, falling back cleanly to zero-download deterministic view commands and grounded scene summaries when hardware/storage/OPFS blocks local weights.
- **Accessible targets & safe areas:** Standalone controls maintain at least `44 × 44` CSS px targets; compact layouts respect `env(safe-area-inset-*)`, keep lesson prose at `1rem`, and prevent overlap between topbars, stage controls, anatomy search, and bottom sheets.

## Product Principles

### Interaction Modality
- **Single-prompt atomic draft lesson creation:** In the AI Assistant drawer, one prompt input serves deterministic view commands (**Update view**), grounded explanations (**Ask**), and atomic in-memory compilation of `1–3` slide `[DRAFT]` Schema v2 lessons (**Create draft lesson**). Drafts validate via `validateLessonImport()` before opening once in clean Read mode with `[DRAFT]` and the unreviewed boundary callout; **Lesson options (`⋯`)** handles Rename, Download `.md`, and `Undo draft lesson`.
- **Compiled Schema v2, not freehand LLM YAML:** The small on-device `qwen3-1.7b` model emits typed slide-plan JSON and short grounded prose. Pure deterministic code (`src/llm/draft-lesson.js`) compiles validated snapshots + sanitized prose into strict Schema v2 Markdown/YAML lessons that pass `validateLessonImport()`.
- **No inline slide editor:** Curated and draft lessons share one clean Read mode. Revisions happen by editing or re-importing `.md` or creating a new draft lesson.

### Delegation & Oversight
- **Best-effort drafts without dead ends:** Ambiguous or out-of-catalog Atlas prompts still produce an honest 1-slide best-effort `[DRAFT]` lesson explaining what the atlas actually covers and what was outside catalog scope, rather than stalling in a dead end.
- **Clean Read mode:** Curated lessons, imported lessons, and AI-created `[DRAFT]` lessons all open in Read mode with no inline per-slide editor. AI drafts keep `[DRAFT]` status and the unreviewed boundary callout.
- **Explicit reset:** View commands and atomic draft lesson creation each provide 1-step **Undo**; **Stop** cancels in-flight generation or draft compilation before anything is saved.

### Failure Choreography
- **Load or generation errors degrade safely:** If the local model fails to load, returns empty output, or throws during generation, explanations and drafts fall back cleanly to deterministic grounded summaries while preserving cancellation (`AbortError`).
- **Uncertain rollback pauses explanation honestly:** If a viewer update fails and rollback cannot be confirmed, explanation pauses until resynchronized via Undo retry, manual control, Reset Atlas, or workspace switch.
- **No dead-end fallbacks:** When local model weights are unloaded or unavailable, deterministic view commands and grounded scene summaries work immediately with zero download.

### Trust Calibration
- **Permanent unreviewed AI badge:** Every generated response and AI-created `[DRAFT]` lesson carries **`AI-generated · may contain mistakes · unreviewed`**.
- **Host status purity:** Host status lines and screen-reader announcements remain strictly deterministic (e.g., `Applied 1 view command.`, `Undid last AI view change.`); raw LLM prose never leaks into host status chrome.
- **Real vs. schematic honesty:** Every explanation and composed lesson preserves distinctions between MNI/ICBM template anatomy, schematic anterior eye→chiasm→LGN geometry, runtime-mirrored right optic radiation, modeled 50/50 association-tract impulses, and undirected zero-mean short-range contours (`layer.swm`). Draft lifecycle status is editorial only, never a scientific fidelity rating.
