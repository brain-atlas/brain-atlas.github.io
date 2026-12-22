# Brain Atlas — Workflow 2 Unconstrained Lesson Extension Playbook

> **Status:** Research spike artifact (2026-12-19) — a practical playbook for a persona driving a coding agent (Claude Code, Codex, Antigravity, Cursor, etc.) inside a fork or clone of `brain-atlas.github.io` to build a lesson that extends the viewer beyond existing capabilities, run a local demonstration, and open a mergeable pull request.
>
> **Scope:** Applies when Workflow 1 (zero code edits, Schema v2 Markdown only) cannot honestly teach the topic. Always choose the **lowest extension tier** in Section 2 that solves the teaching job.

---

## 1. Repository Onboarding & Authoritative Reading List

### Local setup

```bash
# Option A: Nix + direnv (preferred; loads Node 22 + Go + git and runs npm install)
direnv allow

# Option B: Nix without direnv
nix develop

# Option C: System Node 22 and Go 1.23+
npm ci --ignore-scripts
```

> **Go PATH gotcha:** If `go` is not on your host `PATH`, invoke Go verification through `direnv exec . sh -c 'CGO_ENABLED=0 go test ./...'` (or `CI=1 nix develop --command sh -c 'CGO_ENABLED=0 go test ./...'` if `.envrc` is not allowed).

### Mandatory reading before editing

Read these files in order before designing or editing code:

1. `AGENTS.md` — non-negotiable scientific invariants, single-transform rule, documentation/traceability lifecycle, and review expectations.
2. `src/lesson/SPEC.md` — versioned lesson contract, canonical snapshot shape, invariants (`INV-1`..`INV-17`), and failure modes.
3. `src/ui/SPEC.md` — workspace/Explore/Return/Exit state machine, local import, library registry, accessibility, and responsive invariants.
4. `docs/ARCHITECTURE.md` — runtime boundaries (publication guard, standalone Go server, release pipeline).
5. `docs/SCIENTIFIC_TRACEABILITY.md` — authoritative runtime geometry/activity statuses and claims.
6. `skills/write-lesson.md` — lesson pedagogy, visual composition, and editorial conventions (note the minor drift items documented in the spike `README.md`).
7. `skills/user.md` — driving the running viewer with `window.__view` and `window.__lesson` in dev mode.

### External contributor vs. maintainer boundary

- **External fork PRs:** Do **not** fabricate `.beads/issues.jsonl` entries or mark `.pi/plans/*.md` documents as "Approved". Those artifacts belong to the maintainer's decision workflow. If your lesson needs a new invariant exception, schema version bump, or asset replacement, open/reference a GitHub issue and record the design rationale, alternatives, and scientific limits directly in your PR description for maintainer review.
- **Maintainer / Beads-backed work:** Follow `.pi/plans/README.md` and `AGENTS.md`'s closeout checklist before closing the owning Bead.
- **Do not touch release or signing settings:** Never push `v*` tags, modify release assets, or add signing credentials.

---

## 2. The 6-Tier Extension Decision Ladder

Always pick the **lowest tier** that satisfies the learning goal without weakening honesty or maintainability:

| Tier | What you need | Files touched | Key contracts & tests |
|---|---|---|---|
| **Tier 0** | Pure Schema v2 lesson using existing entities, presets, markers, cascades, and demos | None in repo (local `lesson.md`) | Use [Workflow 1 kit](workflow-1-constrained-kit.md) first. Validate via **Open lesson**. |
| **Tier 1** | Checked-in library lesson with offline packaged visuals | `src/lessons/<slug>.md`, `public/media/lessons/<slug>/*.{svg,png,webp,jpg}`, `src/lessons/library.json`, `docs/lessons/<slug>-validation.md` | Prose license MUST be `AGPL-3.0-only` (other terms need a publication design change). SVG `<= 200 KiB` with zero `<script>`, `on*=`, `https:`, `javascript:`, or `data:` URIs. Raster `<= 750 KiB`. Register every visual's `{ id, license }` in `library.json`. **`git add` new `public/` files before building.** Run `npm run check:lessons`. |
| **Tier 2** | New fibre-filter preset, inspectable/relationship record, fidelity record, or global glossary term | `public/data/fibre_filter_presets.json`, `public/data/entities.json`, `public/data/fidelity.json`, `src/lesson/glossary.json`, matching traceability docs (`docs/SCIENTIFIC_TRACEABILITY.md`, `docs/TRACT_REGION_MAPPING.md` if applicable) | Presets resolve only to the **45 default endpoint-classified regions** plus `endpoint.unknown` / `endpoint.ambiguous`. Inspectables derive fidelity from their owner entity. Undirected relationships are authored once and projected reciprocally. Verify with `test/catalog.test.js`, `test/glossary.test.js`, `test/fibre-endpoint-filter.test.js`, and `test/anatomy-inspector.test.js`. |
| **Tier 3** | New CSP-safe `atlas-demo` widget or pure UI presentation feature | `src/lesson/schema-definitions.js`, `src/lesson/parse-lesson.js`, pure logic module in `src/ui/<demo>.js`, DOM binding in `src/bootstrap.js` (or `src/app/`), styles in `src/style.css`, `public/data/fidelity.json` (`fidelity.lesson-demos`), `src/lesson/SPEC.md`, `src/ui/SPEC.md` | Stay strictly within `src/lesson/schema-validator.js`'s 21 supported JSON Schema keywords (checked against Ajv parity in `test/generated-validators.test.js`). No `eval`, `new Function`, raw HTML, inline scripts, or unapproved external fetches. Keep no-WebGL readable, reduced-motion safe, keyboard operable, and `>= 44×44 px` effective touch targets. Update `test/lesson-schema.test.js`, `test/lesson-parser.test.js`, `test/generated-validators.test.js`, plus focused UI/browser tests. |
| **Tier 4** | New 3D schematic geometry, canonical snapshot axis, or renderer capability | `src/lesson/schema-definitions.js`, `src/lesson/scene-state.js`, `src/lesson/commands.js`, `src/lesson/renderer-adapter.js`, `src/main.js` / `src/renderer/*`, `src/ui/atlas-storage.js`, `src/ui/atlas-saved-views.js` (if snapshot shape changes), `public/data/fidelity.json`, `docs/SCIENTIFIC_TRACEABILITY.md`, `docs/ARCHITECTURE.md`, `src/lesson/SPEC.md` | Parent **all** anatomy under the single `mniGroup` (`sceneFromMni`) transform — **never** add a second runtime transform, per-dataset fitting, second `<canvas>`, or second WebGL context. Implement both `apply` and `capture` for any new adapter axis (`renderer-adapter.js`). Add backward-compatible upgrade logic in `atlas-storage.js` if `SCENE_SNAPSHOT_VERSION` changes (currently `4` in `src/lesson/scene-state.js`). Update `test/scene-state.test.js`, `test/scene-commands.test.js`, `test/renderer-adapter.test.js`, and `test/atlas-storage.test.js`. |
| **Tier 5** | New offline anatomical dataset, mesh, or tractography bundle | Offline tooling under `tools/assets/`, `scripts/pack-binary-assets.mjs`, `DATA_LICENSES.md`, `docs/TRACT_SPACE_PROVENANCE.md`, `README.md` (and `public/data/` / `public/models/` only with separate maintainer approval) | Read `tools/assets/SPEC.md` first. Inputs must be explicit and hash-checked; output roots must be new and empty; tooling never writes directly into `public/`. Keep source world-frame provenance explicit (no silent 2009a→2009c warps). **DSI Studio cannot run from an agent shell.** Never replace public OR/SWM replay assets without explicit maintainer approval. Run `npm run test:assets` (offline cached Python 3.13.1 + `uv`). |

---

## 3. Critical Build, Security & CI Traps

| Trap | Exact behavior & source | How to avoid breaking CI |
|---|---|---|
| **Untracked files in `public/` fail builds** | `scripts/check-publish.mjs` runs `git ls-files --others -z -- public` and throws on **any** untracked (including git-ignored) file or symlink. `vite.config.js` invokes it on every build (`npm run build` and `npm run build:publish`). | Run `git add public/media/lessons/<slug>/...` **before** running `npm run build` or `npm run build:publish`. Keep local scratch experiments outside `public/` (e.g., `.workbench/`). |
| **Literal debug/lifecycle strings fail PR CI** | `.github/workflows/standalone-binaries.yml` runs on every PR and executes `grep -nE '__view|__lesson|_brain-atlas/lifecycle|standalone/lifecycle' dist/assets/*.js`. | Keep debug hooks strictly behind `import.meta.env.DEV`, and **never** include those literal tokens in lesson prose, UI copy, comments that survive bundling, or test fixtures imported into `src/`. |
| **PR CI does NOT run `npm test`** | Neither `.github/workflows/deploy-pages.yml` nor `.github/workflows/standalone-binaries.yml` runs `npm test` (the JS unit suite). | Always run `npm test` (and `npm run check:lessons`) locally and paste the summary into your PR description. |
| **CSP-safe schema validator subset** | `src/lesson/schema-validator.js` supports exactly 21 JSON Schema keywords (`type`, `const`, `enum`, `minLength`, `maxLength`, `pattern`, `format`, `minimum`, `maximum`, `exclusiveMinimum`, `exclusiveMaximum`, `minItems`, `maxItems`, `uniqueItems`, `items`, `minProperties`, `required`, `properties`, `additionalProperties`, `anyOf`, `oneOf`) — no `patternProperties`, `$ref`, `if`/`then`/`else`, etc. | Check `src/lesson/schema-validator.js:4-26` before editing `schema-definitions.js`, and run `node --test test/generated-validators.test.js` (verifies parity with Ajv). Note: if you add a schema entry, update the expected `Object.keys(lessonValidators).length` assertion (currently `22`). |
| **Vite chunk limit & private paths** | `vite.config.js` sets `chunkSizeWarningLimit: 675` (Three.js ~655 kB) and blocks `data-local/`, `.pi/`, `.beads/`, `.workbench/`, and the three retained root source ZIPs. | Avoid heavy new runtime dependencies; check bundle output during `npm run build:publish`. |
| **SVG asset sanitizer in `check-lessons.mjs`** | `scripts/check-lessons.mjs` rejects any packaged `.svg` containing `<script`, `on*=`, `https:`, `javascript:`, or `data:` (after stripping `xmlns="http://www.w3.org/2000/svg"`). | Write pure self-contained dark-mode SVGs (no remote fonts, external links, or embedded base64 images). |
| **Go toolchain not on host `PATH`** | Some environments expose Go only inside the Nix shell. | Run Go checks via `direnv exec . sh -c 'CGO_ENABLED=0 go test ./...'` (fallback: `CI=1 nix develop --command sh -c '...'`). |
| **Existing `test:assets` environment gate** | `npm run test:assets` requires offline-cached Python 3.13.1 + `uv` wheels matching `tools/assets/requirements.lock`; `npm run test:assets:environment` fails on non-matching hosts. | Do not alter `tools/assets/` manifests just to appease a host mismatch; report pre-existing environment limits separately. |

---

## 4. Local Running Demonstration Protocol

Use this two-pass workflow to refine framing interactively and then verify a stable HMR-free demo:

1. **Interactive framing & diagnostics (dev mode):**
   ```bash
   npm run dev   # http://127.0.0.1:5180/?lesson=<slug>
   ```
   Follow `skills/user.md` using `window.__view` (camera pose, aspect parity against `#stage canvas`, `mniGroup` determinant/basis lengths, `activity`, `fibreFilter`, `labels`, `inspector`) and `window.__lesson` (controller/navigation/workspace state).
   - Tune oblique camera angles so teaching geometry fills the frame without cropping endpoints, burying targets inside shells, or dimming active tracers.
   - Verify `selection` emphasis does not dim directed flow when teaching direction.
   - Confirm zero console errors (a harmless `favicon.ico` 404 may appear depending on setup).

2. **Stable HMR-free preview (mandatory before PR):**
   ```bash
   git add public/media/lessons/<slug>/   # if Tier 1+ added public files
   npm run build && npm run preview       # http://127.0.0.1:5180
   ```
   Inspect and capture screenshots across:
   - **Wide desktop** (every scene, cue, callout, marker, cascade, demo, lightbox expand, and **Model & sources**).
   - **Compact viewport** (`<= 700 px` and `390×844`): verify single dominant **Next** button, readable `1rem` prose, no horizontal overflow, and `>= 44×44 px` touch targets.
   - **Reduced motion** (`prefers-reduced-motion: reduce`): instant camera moves, settled activity, no Skip button, no turntable rotation.
   - **No-WebGL fallback** (`?no-webgl=1`): full readable prose, objectives, callouts, glossary, demos, and figures with **zero** Three.js bundle fetched.
   - **Explore / Return / Exit round-trip**: confirm one `<canvas>` throughout, exact camera/filter preservation into Atlas, and clean restoration of `#page-scroll.scrollTop` and focus on **Return to lesson**.

3. **Optional standalone local binary demo:**
   ```bash
   npm run build:standalone
   ./build/brain-atlas
   ```
   Opens the embedded production build on an OS-assigned `127.0.0.1` port with zero Node runtime dependency.

---

## 5. Mergeable PR Verification Commands

Run these before opening your PR and record the actual results:

```bash
# 1. Stage any new packaged assets under public/ (required by check-publish.mjs)
git add public/media/lessons/<slug>/

# 2. Lesson contract, library registry, media limits, SVG safety, and review files
npm run check:lessons

# 3. Full JS pure unit test suite (NOT currently run in PR CI — run locally!)
npm test

# 4. Production Pages build (includes public/ publication guard)
npm run build:publish

# 5. Replicate PR CI debug/lifecycle leak check
if grep -nE '__view|__lesson|_brain-atlas/lifecycle|standalone/lifecycle' dist/assets/*.js; then
  echo "FAIL: debug or standalone lifecycle token leaked into dist/assets" >&2
  exit 1
fi
find dist \( -type f -name '*.map' -o -type l \) -print

# 6. Replicate standalone production site + Go verification (Tier 3/4/5 or full check)
npm run build:standalone:site
grep -l '_brain-atlas/lifecycle' internal/site/dist/standalone-assets/*.js >/dev/null
direnv exec . sh -c 'CGO_ENABLED=0 go test ./... && go test -race ./internal/standalone && go vet ./...'

# 7. Asset contract tests (Tier 2/5 or if public/data/ or tools/assets/ changed)
npm run test:assets
```

### Documentation & traceability impact matrix (from `AGENTS.md`)

| If your PR changes… | Update these files together |
|---|---|
| User-visible behavior, controls, accessibility, or limits | `README.md` (and screenshots/examples if affected) |
| Runtime architecture, state ownership, interfaces, or invariants | `docs/ARCHITECTURE.md` and nearest `SPEC.md` (`src/lesson/SPEC.md`, `src/ui/SPEC.md`, etc.) |
| Scientific representation, label, activity model, or disclosed limit | `docs/SCIENTIFIC_TRACEABILITY.md`, `public/data/fidelity.json`, `public/data/entities.json` |
| Lesson teaching claim, clinical explanation, sequence, or curriculum limit | `docs/lessons/<slug>-validation.md` (primary sources verified at source; date; section review; asset provenance) |
| Dataset, asset, atlas/template version, generator, transform, mirroring, or license | `DATA_LICENSES.md`, `docs/TRACT_SPACE_PROVENANCE.md`, `tools/assets/` metadata, `README.md` source summary |
| Shipped dependency, model, or license | `package-lock.json` / `go.mod`, `THIRD_PARTY_NOTICES.md`, `docs/SECURITY_REVIEW.md` if trust boundary changed |
| Security, hosting, CSP, or CI workflow | `docs/SECURITY_REVIEW.md`, deployment docs, verification commands |

---

## 6. Draft PR Description Template

```markdown
## Summary
- Lesson / feature: <title and `?lesson=<slug>` route>
- Extension tier: <Tier 1 | Tier 2 | Tier 3 | Tier 4 | Tier 5> (lowest tier needed because …)
- Local demo: `npm run build && npm run preview` → `http://127.0.0.1:5180/?lesson=<slug>`

## Architecture & Invariants
- Single runtime transform (`mniGroup` / `sceneFromMni`): <unchanged | explain how preserved>
- Single `<canvas>` / WebGL context & canonical snapshot path: <unchanged | explain changes>
- CSP & security (no `eval`, `new Function`, raw HTML, unsafe URLs, or untracked `public/` files): <verified>
- External contributor note: <no `.beads/` or `.pi/plans/` approvals fabricated; maintainer review requested for any new invariant/schema decision>

## Scientific Claims & Licensing
- Validation record: `docs/lessons/<slug>-validation.md`
- Primary sources verified at source on `<YYYY-MM-DD>`: <yes / list any `[VERIFY CITATION]` gaps>
- Representation disclosures (real vs. schematic, mirrored right OR, 50/50 association direction, zero-mean short-range contours, population MPM limits): <preserved>
- Prose license: `AGPL-3.0-only`
- Packaged/external media rights: <every `library.json` media ID with source/license evidence>

## Verification Run
- `npm run check:lessons`: <pass/output>
- `npm test`: <pass count / failures>
- `npm run build:publish`: <pass>
- `dist/assets/*.js` debug/lifecycle grep: <clean>
- Standalone site + `CGO_ENABLED=0 go test ./...` / `-race` / `go vet`: <pass / N/A>
- Visual checks (wide, `<=700px`/`390×844`, `prefers-reduced-motion`, `?no-webgl=1`, Explore/Return/Exit, console errors): <summary + screenshots>

## Known Limits & Open Review Items
- <e.g., physical mobile Safari/GPU untested; screen-reader check pending; unparcellated cortex approximated with `fidelity.lesson-annotations`>
```
