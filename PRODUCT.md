# Brain Atlas — Product & UX Invariants

Durable product definition, target personas, interaction modality rules, and agentic UX invariants for **Brain Atlas**. Visual tokens and typography live in [DESIGN.md](DESIGN.md); the current local-AI, mobile, and lesson-integration implementation plan lives in [docs/plans/2026-12-28-local-ai-mobile-lesson-ux-plan.md](docs/plans/2026-12-28-local-ai-mobile-lesson-ux-plan.md).

## Purpose & Audience

`brain-atlas` is a static, account-free interactive 3D viewer and spatial-lesson system for the human **visual system** and whole-brain template anatomy in one shared MNI/ICBM RAS-mm frame. Everything posterior to the optic chiasm uses atlas/template data; only the anterior eye → chiasm → LGN pathway is schematic.

### Targeted Personas

| ID | Persona | Context & Expertise | Core Jobs |
|---|---|---|---|
| **P1** | **Self-Directed Vision / Neuroscience Student** *(existing)* | Desktop or tablet; learning retinotopy, chiasmatic decussation, LGN, optic radiation, and cortical streams alongside notes. Medium domain curiosity, low–medium tool expertise. | Complete structured Schema v2 lessons via scroll or transport; inspect cited anatomy cards; temporarily jump into Atlas to orbit/filter and return to the exact reading position. |
| **P2** | **External-LLM Lesson Author / Educator** *(existing)* | Desktop with checkout or chat LLM; builds reusable curricula, clinical cases, or lecture walkthroughs. High domain expertise, variable coding skill. | Copy the starter pack (`docs/LLM_LESSON_AUTHOR_PACK.md`), author strict Schema v2 Markdown/YAML lessons, validate locally with line/column diagnostics, attach memory-only companion images, capture scene-mm poses, and download/share `lesson.md`. |
| **P3** | **Mobile / Casual Exploratory Learner** *(new — local AI)* | Phone (`320–430px` portrait or `844×390` landscape) on limited memory/bandwidth, often Safari/iOS or Android Chromium. Low tool expertise; expects immediate visual + plain-language feedback without dead ends or surprise downloads. | Ask natural-language questions about what is shown or what to look at; always receive **both** a 3D view update (when valid) and a grounded plain-language response; tap one-hand follow-up or clarification chips; inspect the brain above a compact bottom sheet or expand to read; start a new session cleanly without reloading. |
| **P4** | **Comparative / Clinical / Cross-Domain Inquirer** *(new — local AI)* | Desktop or mobile; compares regions across visual, memory, face, language, or auditory networks, tests "what if" views, and turns exploratory threads into shareable draft lessons. High domain expertise, low patience for brittle prompts or silent failures. | Ask multi-turn follow-up questions with elliptical references (`"just the left side"`, `"from the back"`, `"hide it"`); promote an Atlas exploration thread directly into a validated `[DRAFT]` Schema v2 lesson; iteratively revise lesson views, prose, or check callouts inside the Lesson UI with Undo and `.md` export — never mutating curated lessons. |

## Capabilities and Constraints

- **One stage, one coordinate frame, one runtime transform:** Atlas Home, Lessons, inline Lesson 3D Unlock, and AI-driven views share the single Three.js canvas, `mniGroup` transform (`det +1`), and canonical v5 snapshot model.
- **No backend, accounts, or AI chat persistence:** Prompts, conversation threads, clarification states, model selections, and Undo stacks remain strictly in memory for the current tab. Global Atlas settings persist in `brain-atlas.atlas-state`, and validated custom/imported lessons plus base-lesson overrides auto-save in `brain-atlas.custom-lessons` (`<= 20` lessons, `<= 2 MiB` UTF-8, fail-closed `validateLessonImport()`; see [brain-atlas#66](https://github.com/brain-atlas/brain-atlas.github.io/issues/66)). Checked-in base lessons remain immutable on disk and can always be restored.
- **Zero eager heavy downloads:** Three.js loads only after the WebGL2 probe. `src/llm/runtime.js`, Wllama WASM, compat WASM, Blood WASM, and external weights load only after explicit user opt-in. `src/llm/lesson-composer.js` stays pure and free of `yaml`/`remark-*`/parser dependencies.
- **Strict CSP & text-only DOM:** `index.html` and `internal/standalone/handler.go` keep byte-identical CSP directives (no JS `eval`, `new Function`, or `blob:` scripts). Assistant UI renders strictly via `createElement`/`textContent` with zero `innerHTML`.
- **Fail-closed command allowlist:** AI view mutations pass strictly through the 10 allowlisted canonical commands (`camera.set`, `visibility.set`, `hemispheres.set-global`, `hemispheres.set-entity`, `fibre-filter.set`, `cutaway.set`, `material.set`, `playback.set`, `selection.set`, `turntable.set`). Banned commands (`scene.replace`, `visual.set`, `controls.set`, `annotations.set`) never run through AI planning.
- **Curated record quarantine:** Curated checked-in lessons, `public/data/entities.json`, `public/data/fidelity.json`, `docs/SCIENTIFIC_TRACEABILITY.md`, and `docs/lessons/*-validation.md` are never mutated by AI output. Revising a curated lesson creates an unsaved `[DRAFT]` local copy with an explicit `AI-generated · may contain mistakes · unreviewed` boundary disclosure.
- **Mobile memory protection:** Mobile devices default to `lfm2.5-1.2b` on CPU (`ctx: 1024`, `q8_0` KV cache) via same-origin compat WASM when needed, falling back cleanly to zero-download built-in instant mode when hardware/storage/OPFS blocks local weights.
- **Accessible targets & safe areas:** Standalone controls maintain at least `44 × 44` CSS px targets; compact layouts respect `env(safe-area-inset-*)`, keep lesson prose at `1rem`, and prevent overlap between topbars, stage controls, anatomy search, and bottom sheets.

## Product Principles

### Interaction Modality
- **Dual modality for Ask (Operate + Read):** Natural-language exploration works best when the viewer **acts on the 3D scene and explains what it shows together**. Every Atlas `Ask` turn attempts a safe view update (Phase 1) and then streams a grounded textual answer against the resulting view (Phase 2). Explicit **Explain view** stays strictly read-only.
- **Direct manipulation + conversational steering:** Users can orbit, filter, or tap anatomy directly at any time without breaking their conversation thread; manual changes clear only the Atlas Undo stack while preserving dialogue context.
- **Compiled Schema v2, not freehand LLM YAML:** Small on-device models (`1.2B`/`1.7B`) emit typed `ViewIntent` JSON and short grounded prose. Pure deterministic code compiles validated snapshots + sanitized prose into strict Schema v2 Markdown/YAML lessons that pass `validateLessonImport`.

### Delegation & Oversight
- **Clarify only when genuinely blocked:** Never trap users in a silent clarification dead-end. Mixed conversational prompts extract grounded structures where unambiguous. Genuine catalog gaps or hemisphere conflicts leave the view unchanged, explain *why*, state what *is* available, ask **one** concrete question, and supply tappable reply chips.
- **Context preservation across handoffs:** Multi-turn follow-ups resolve pending clarifications and elliptical pronouns (`"left"`, `"hide it"`, `"from the back"`). Promoting an Atlas thread to a `[DRAFT]` lesson or revising a lesson in-browser keeps the conversation thread live.
- **Explicit session reset:** Starting over is always one tap (`New session` or typing `"new session"` / `"start over"`) and resets dialogue context without unloading already-cached model weights.

### Failure Choreography
- **Partial success is surfaced, never discarded:** If Phase 1 updates the 3D view and Phase 2 hits a timeout, abort, or context overflow, the applied view and Phase 1 summary remain intact (with Undo enabled). Context overflow retries once automatically with empty history and compact scene context.
- **Uncertain rollback pauses explanation honestly:** If a viewer update fails and rollback cannot be confirmed, Explain view pauses until resynchronized via Undo retry, manual control, Reset Atlas, or workspace switch.
- **No dead-end fallbacks:** Every local model failure steps down through GPU → CPU → compact `1.2B` → reduced memory (`ctx 1024`, `q8_0`) → zero-download built-in instant mode, preserving the exact same dual view+text, clarification, follow-up, and lesson-draft capabilities.

### Trust Calibration
- **Permanent unreviewed AI badge:** Every generated response, thread log, and AI-created/AI-revised `[DRAFT]` lesson carries **`AI-generated · may contain mistakes · unreviewed`**.
- **Host status purity:** Host status lines and screen-reader announcements remain strictly deterministic (e.g., `Applied 2 view commands.`, `View unchanged — clarification requested below.`); raw LLM prose never leaks into host status chrome.
- **Real vs. schematic honesty:** Every explanation and composed lesson preserves distinctions between MNI/ICBM template anatomy, schematic anterior eye→chiasm→LGN geometry, runtime-mirrored right optic radiation, modeled 50/50 association-tract impulses, and undirected zero-mean short-range contours (`layer.swm`). Draft lifecycle status is editorial only, never a scientific fidelity rating.
