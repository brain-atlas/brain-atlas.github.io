# LLM-Assisted Lesson Authoring Spike

- **Date:** 2026-12-19
- **Status:** Graduated research spike — findings and kits promoted into shipping code, docs, CLI, and CI under `.pi/plans/2026-12-19-llm-lesson-workflows-plan.md` (M1 `6a48982`, M2 `595b4f6`, M3 `61bba40`, and M4). Retained as historical provenance; use `docs/LLM_LESSON_AUTHOR_PACK.md`, `CONTRIBUTING.md`, `skills/write-lesson.md`, and `skills/extend-lesson.md` as the current authoritative references.
- **Artifacts:**
  - [workflow-1-constrained-kit.md](workflow-1-constrained-kit.md) — self-contained single-file author kit for Workflow 1 (43,744 bytes).
  - [workflow-2-unconstrained-kit.md](workflow-2-unconstrained-kit.md) — coding-agent playbook, 6-tier extension ladder, demo protocol, and PR template for Workflow 2 (16,967 bytes).
  - [smoke-test-lesson.md](smoke-test-lesson.md) — 3-scene (+ `entryScene`) Schema v2 draft lesson authored and validated strictly under Workflow 1 constraints (14,360 bytes).

---

## 1. Persona & Two-Workflow Comparison

The target persona wants to use an LLM to author interactive 3D visual-neuroscience lessons in `brain-atlas`:

| Dimension | Workflow 1: Constrained (Zero Code Edits) | Workflow 2: Unconstrained (Extension + PR) |
|---|---|---|
| **Goal** | Produce one valid Schema v2 Markdown lesson (`lesson.md`) running in existing `brain-atlas` | Extend `brain-atlas` with new assets, presets, demos, or 3D capabilities + ship a locally running demo and mergeable PR |
| **LLM environment** | Any web LLM (ChatGPT, Claude, Gemini) or coding agent with **no repo checkout** | Coding agent inside a fork/clone of `brain-atlas.github.io` |
| **Inputs needed** | Single attached file ([workflow-1-constrained-kit.md](workflow-1-constrained-kit.md)) | Full repo checkout + `AGENTS.md`, `SPEC.md` files, `skills/`, `docs/` |
| **Media path** | Built-in offline demos (`receptive-field`, `visual-field-lesion`), 3D markers/cascades, or credential-free `https://` images with `src` + `source` (**never** invent `asset:` paths) | Packaged offline assets under `public/media/lessons/<slug>/` (SVG `<= 200 KiB`, raster `<= 750 KiB`), `git add`-ed before build |
| **Validation loop** | Hosted viewer / standalone binary → **Open lesson** → Paste → **Validate lesson** → feed diagnostics back to LLM → **Download lesson** | `npm run check:lessons` + `npm test` + `npm run build:publish` + debug-hook grep + Go test/race/vet + HMR-free preview (`npm run preview`) |
| **Persistence / delivery** | Memory-only in browser (`?lesson=local` lost on reload); saved locally via **Download lesson** (`lesson.md`) | Checked-in `src/lessons/<slug>.md`, `src/lessons/library.json`, `docs/lessons/<slug>-validation.md`, and code/tests via normal PR |
| **Output authority** | Draft (`status: draft`) local lesson; no scientific review implied | Still requires human maintainer review of scientific claims, provenance, licensing, and accessibility before merge |

---

## 2. Evidence-Backed Gap, Drift & Trap Audit

### Workflow 1 (Constrained Authoring)

| Gap / Drift / Trap | Evidence (`path:line`) | Impact on LLM Persona |
|---|---|---|
| **No single-file LLM context pack** | Raw catalogs total **292,700 bytes** (`entities.json` 90,275 + `julich_regions.json` 175,443 + `fibre_filter_presets.json` 3,618 + `fidelity.json` 22,577 + `glossary.json` 787), or **322,195 bytes** with `regions.json` (29,495) for the 45 default centroids. | Web LLM users cannot cheaply discover valid IDs, hemisphere modes, presets, or MNI centroids without a compact generated table. |
| **Undocumented `sceneFromMni` transform in authoring docs** | `src/main.js:135-140` (`MNI_CENTER = (0, -17.5, 5)`, `MNI_SCALE = 1.0`, −90° rotation about X); omitted from `skills/write-lesson.md`. | LLMs routinely mix MNI RAS mm (`markers`) with Three.js scene mm (`camera.position`/`target`), putting cameras backwards or off-target. |
| **No production camera-pose readout** | `window.__view` and `window.__lesson` are stripped in production builds (`src/main.js:125`, `.github/workflows/standalone-binaries.yml:47-50`). | Workflow 1 authors on the hosted viewer cannot copy exact orbited camera coordinates back into their Markdown lesson. |
| **Silent `asset:` 404 trap on local import** | `src/lesson/https-formats.js:1,13-15,28-30` validates path syntax only; `src/ui/lesson-import.js` performs no file-existence check; `src/app/markdown-dom.js:150-154` renders `<img src="./media/...">`. | An LLM inventing `asset: lessons/my-topic/fig.png` passes **Validate lesson** cleanly and then fails with a broken image at runtime. |
| **No standalone CLI validator for arbitrary `.md` files** | `scripts/check-lessons.mjs:7-55` checks only registered entries in `src/lessons/library.json`. | Authors validating a draft file without a browser UI (or in an automated eval) must import `createLessonCatalog` + `validateLessonImport` directly in Node. |
| **`skills/write-lesson.md` drift & omissions** | `skills/write-lesson.md:3` says `schemaVersion: 3` (runtime `src/lesson/scene-state.js:5` is `4`); line `11` lists only 2 of 4 `atlas-demo` kinds (omits `receptive-field` and `visual-field-lesion` from intro summary); omits exact demo/callout/cue schemas, preset/fidelity tables, the 45-region `fibreFilter` boundary, exact byte-for-byte inline `alt` match (`src/lesson/parse-lesson.js:100-105`), and mandatory fidelity completeness (`src/ui/lesson-import.js:68-86`); lines `218` and `220` both start with `7.`. | Even coding agents reading `skills/write-lesson.md` hit avoidable validation failures unless they also read `schema-definitions.js` and `lesson-import.js`. |
| **Minor `src/lesson/SPEC.md` drift** | `src/lesson/SPEC.md:27,33,65,87` still refer to canonical snapshot `v3` while line `153` (`INV-15`) and `src/lesson/scene-state.js:5` use `4`. Line `101` states turntable is auto-zeroed when `settled`, whereas `src/lesson/scene-state.js:365` zeroes only when `controls.mode === 'explore'` (and `src/main.js:1768-1774` pauses on reduced motion, pointer drag, transition, or suspended/lost WebGL). | Causes minor confusion for agents authoring `turntable` or inspecting snapshot serialization. |

### Workflow 2 (Unconstrained Extension + Mergeable PR)

| Gap / Drift / Trap | Evidence (`path:line`) | Impact on Coding Agent |
|---|---|---|
| **No `CONTRIBUTING.md` or PR template** | Neither `CONTRIBUTING.md` nor `.github/PULL_REQUEST_TEMPLATE.md` exists at repo root / `.github/`. | External contributors have to synthesize PR requirements from `AGENTS.md`, `README.md`, and workflow YAML files. |
| **Historical local ledger vs. external fork PRs** | At spike time, `AGENTS.md` and `.pi/plans/README.md` centered on a local internal issue ledger and approved `.pi/plans/*.md` docs (since retired in favor of GitHub Issues and PRs). | Coding agents working on external PRs risked fabricating internal tracker IDs or "Approved" plan headers instead of opening GitHub Issues and recording a clean rationale for maintainer review. |
| **No single extension seam map** | Contracts span `src/lesson/SPEC.md`, `src/ui/SPEC.md`, `tools/assets/SPEC.md`, and `docs/ARCHITECTURE.md`. | Agents may over-engineer (e.g., adding a second canvas, transform, or runtime filter) or miss `atlas-storage.js` migration / `renderer-adapter.js` `capture` parity. |
| **Untracked `public/` files fail every Vite build** | `scripts/check-publish.mjs:15-22` rejects any untracked (including ignored) file under `public/`; invoked in `vite.config.js:33-35`. | First-time contributors drop a PNG/SVG into `public/media/lessons/<slug>/`, run `npm run build`, and hit an immediate publication-guard failure until they `git add` it. |
| **Literal debug/lifecycle grep fails PR CI** | `.github/workflows/standalone-binaries.yml:47-50` greps `dist/assets/*.js` for `__view|__lesson|_brain-atlas/lifecycle|standalone/lifecycle`. | Mentioning those literal strings in bundled prose or UI copy fails CI even with zero code leaks. |
| **`npm test` is absent from PR CI** | `.github/workflows/deploy-pages.yml` and `.github/workflows/standalone-binaries.yml` run `build:publish` (which runs `check:lessons`) and Go checks, but **never** run `npm test`. | A PR can pass green CI while breaking JS unit tests (e.g., `generated-validators.test.js` or `catalog.test.js`) unless run locally. |
| **CSP schema interpreter keyword subset** | `src/lesson/schema-validator.js:4-26` supports 21 JSON Schema keywords (no `patternProperties`, `$ref`, `if`/`then`/`else`, etc.); `test/generated-validators.test.js:30` asserts `Object.keys(lessonValidators).length === 22`. | Agents adding new directive/demo schemas using unsupported JSON Schema keywords break runtime validation. |
| **Go toolchain not always on host `PATH`** | Session environment note; Go checks must run through `direnv exec . sh -c 'CGO_ENABLED=0 go test ./...'` (or `CI=1 nix develop --command ...`). | Bare `go test ./...` can fail with "command not found" despite a working flake. |
| **Scientific & media-rights gate** | `src/ui/lesson-library.js` enforces `AGPL-3.0-only` prose, `docs/lessons/<id>-validation.md`, and per-image `{ id, license }`; `scripts/check-lessons.mjs:39-44` blocks `<script>`, `on*=`, `https:`, `javascript:`, `data:` in SVGs. | Passing schema checks does not guarantee mergeability — citations and media rights require human primary-source verification. |

---

## 3. Empirical Measurements & Smoke-Test Result

### Context-pack size comparison

| Payload | Bytes | Relative to raw JSON |
|---|---|---|
| Raw 5 catalog JSONs (`entities`, `julich_regions`, `fibre_filter_presets`, `fidelity`, `glossary`) | 292,700 B (~285.8 KiB) | 100.0% |
| Raw 6 files (+ `regions.json` for 45 default centroids) | 322,195 B (~314.6 KiB) | 110.1% |
| [workflow-1-constrained-kit.md](workflow-1-constrained-kit.md) (all 157 regions + centroids + presets + fidelity + glossary + full Schema v2 guide + transform math) | **43,744 B (~42.7 KiB)** | **13.6% of 6-file total** (86.4% smaller) |

### Smoke test: `smoke-test-lesson.md`

Drafted strictly under Workflow 1 rules (**Visual Motion: From V1 Direction Selectivity to MT/V5 and Optic Flow**, `id: motion-mt-spike`, `status: draft`, 1 unnumbered `entryScene` + 3 instructional scenes, 0 external images, 0 `asset:` paths, `receptive-field` demo, MNI `locus` marker, `cascade` + `cascade: null` cue, default + optional `region.julich-035` region, default-only `fibreFilter`, `[LO: A]`–`[LO: C]`, `glossary`, and `sceneFromMni`-derived camera poses).

1. **First run of live `validateLessonImport`:** caught a realistic LLM trap immediately — an unquoted `[LO: A]` inside `atlas-demo` `prompt:` YAML:
   ```text
   118:9 demo.yaml.parse: Nested mappings are not allowed in compact mappings
   ```
   This empirically validated the YAML `: `-quoting warning in `workflow-1-constrained-kit.md`.
2. **After quoting `prompt:` (second run):**
   ```json
   {
     "ok": true,
     "summary": {
       "title": "Visual Motion: From V1 Direction Selectivity to MT/V5 and Optic Flow",
       "status": "draft",
       "statusLabel": "[DRAFT]",
       "sceneCount": 3,
       "imageCount": 0,
       "externalHosts": []
     },
     "diagnostics": []
   }
   ```

*Note:* Visual WebGL rendering of `smoke-test-lesson.md` in a browser was intentionally **not** performed as part of this non-invasive spike; its `camera` positions/targets are computed analytically from `sceneFromMni` and would be refined visually in Workflow 1 preview or Workflow 2 `npm run dev`.

---

## 4. Concrete Graduation Candidates (Optional Follow-Ups)

Priorities 1–4 below have graduated into shipping code, docs, CLI, and CI via `.pi/plans/2026-12-19-llm-lesson-workflows-plan.md`; priority 5 (skill evals) remains an optional follow-up tracked via GitHub Issues and Pull Requests:

| Priority | Size | Candidate | Concrete files / change |
|---|---|---|---|
| **1** | **XS** | Standalone CLI lesson validator | Add `scripts/validate-lesson.mjs` (thin wrapper over `createLessonCatalog` + `validateLessonImport`) so Workflow 1 authors and CI evals can validate any `.md` file without a browser. Optionally flag `asset:` paths missing from `public/media/` during CLI checks (or add a warning in `lesson-import.js` preview). |
| **2** | **S** | Sync `skills/write-lesson.md` & `src/lesson/SPEC.md` + generate compact author pack | Fix `schemaVersion: 4`, list all 4 `atlas-demo` kinds, fix duplicate step `7.`, document `sceneFromMni`, mandatory fidelity completeness, 45-region `fibreFilter` limit, exact inline `alt` match, and turntable `explore`/runtime pause wording. Add a script generating a tracked compact Workflow 1 catalog pack verified by a drift test. |
| **3** | **S** | Add `npm test` to PR CI + `CONTRIBUTING.md` + PR template | Add `npm test` step to `.github/workflows/deploy-pages.yml` or `standalone-binaries.yml`, and graduate `workflow-2-unconstrained-kit.md` into `CONTRIBUTING.md`, `.github/PULL_REQUEST_TEMPLATE.md`, and `skills/extend-brain-atlas-lesson.md`. |
| **4** | **S** | Optional Atlas "Copy camera pose" UI action | Expose a small production-safe control in **Full controls** that copies `{ position, target }` in Three.js scene mm (plus optional MNI note) so Workflow 1 authors can dial in exact camera poses inside the hosted viewer without `window.__view`. |
| **5** | **M** | Add Workflow 1 & Workflow 2 evals under `.pi/skill-evals/` | Test both constrained single-file authoring (zero invented `asset:` paths, valid YAML quoting, valid fidelity & `sceneFromMni` poses) and Workflow 2 extension tier selection across multiple models. |
