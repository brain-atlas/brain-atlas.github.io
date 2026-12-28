# Contributing to brain-atlas

Thank you for contributing to `brain-atlas`, an interactive 3D WebGL/Three.js viewer of the human visual system built around a single MNI/ICBM RAS-millimetre frame.

Work status, decisions, blockers, and approvals live in **GitHub Issues and Pull Requests**. Longer-horizon design and execution notes live in `docs/plans/` with explicit draft/approval status. Authoritative contributor rules and scientific invariants live in [`AGENTS.md`](AGENTS.md).

## Two contribution workflows

Choose the lightest workflow that accomplishes your goal:

### Workflow 1 — Author a lesson with zero code edits

For standalone teaching lessons using existing entities, camera presets, fidelity records, and demos, you do **not** need to edit application code:

1. Attach [`docs/LLM_LESSON_AUTHOR_PACK.md`](docs/LLM_LESSON_AUTHOR_PACK.md) (generated from the live catalogs) to your writing workflow or draft a Schema v2 Markdown file directly.
2. Open the viewer, choose **Open lesson** in the header (or **Lessons → Open lesson Markdown**), paste Markdown or select your `.md` file, and attach any local `asset:` files under **Companion images** (memory-only; never uploaded or persisted).
3. Click **Validate lesson** to inspect positioned diagnostics (`line`, `column`, `path`, `code`), then **Download lesson** to save the validated `.md` before opening or reloading.
4. Capture exact Three.js camera poses from Atlas **Viewer controls → Camera → Copy camera pose** (`#copy-camera-pose`) and paste the emitted Schema v2 YAML into your scene directive.
5. Inspect the lesson across wide desktop, compact/narrow, `prefers-reduced-motion: reduce`, and `?no-webgl=1`.

Optional local CLI validation inside a checkout:

```bash
npm run validate:lesson -- <path/to/lesson.md> [--assets-dir <dir>] [--json]
```

Passing validation confirms structural and safety compliance only—it does not establish scientific accuracy or media licensing clearance.

### Workflow 2 — Fork and PR extension (6-tier decision ladder)

When your work belongs in the repository or needs new vocabulary, UI, geometry, or data, pick the lowest sufficient tier:

| Tier | Scope | Typical files | Key gate |
|---|---|---|---|
| **Tier 0** | Local/external lesson (`status: draft`) | External `.md` + optional companion media | Workflow 1 only; no PR required unless sharing externally. |
| **Tier 1** | Checked-in library lesson | `src/lessons/<slug>.md`, `src/lessons/library.json`, `public/media/lessons/<slug>/*`, `docs/lessons/<slug>-validation.md` | Prose licensed `AGPL-3.0-only`, per-asset media license recorded in `library.json`, human-reviewed validation record, `npm run check:lessons`. |
| **Tier 2** | Catalog, endpoint preset, fidelity, or glossary addition | `public/data/entities.json`, `public/data/fibre_filter_presets.json`, `public/data/fidelity.json`, `src/lesson/glossary.json`, `docs/LLM_LESSON_AUTHOR_PACK.md` | Regenerate author pack (`npm run generate:author-pack`), cite primary sources in `docs/SCIENTIFIC_TRACEABILITY.md`, update `DATA_LICENSES.md` if source data changes. |
| **Tier 3** | CSP-safe `atlas-demo` or UI presentation | `src/lesson/schema-definitions.js`, `src/lesson/parse-lesson.js`, `src/ui/`, `src/bootstrap.js` | Stay within the 21-keyword CSP-safe schema interpreter, keep `src/lesson/` free of Three.js/DOM, declare `fidelity.lesson-demos` where required. |
| **Tier 4** | 3D schematic geometry or canonical snapshot axis | `src/pathways.js`, `src/lesson/scene-state.js`, `src/lesson/commands.js`, `src/lesson/renderer-adapter.js`, `src/main.js` | Open a GitHub Issue first if changing schema version or invariants; keep the single `mniGroup` / `sceneFromMni` transform and single renderer adapter port. |
| **Tier 5** | Offline anatomical dataset / tractography asset | `tools/assets/`, `public/data/*`, `public/models/*`, `docs/TRACT_SPACE_PROVENANCE.md`, `DATA_LICENSES.md` | Follow [`tools/assets/SPEC.md`](tools/assets/SPEC.md): explicit hash-checked inputs, new empty output root, never overwrite `public/` directly from tooling, separate approval before replacing public assets. |

## Local setup

This project uses Nix flakes and `direnv` for Go/tooling reproducibility (see `flake.nix` and `.envrc`), plus locked Node.js 22 dependencies.

```bash
# 1. Enable the flake devShell (provides go, git, jq)
direnv allow
# (Or open an interactive shell with: nix develop)

# 2. Install locked JS dependencies without lifecycle scripts
npm ci --ignore-scripts
```

To run Go checks (standalone server, embed, launcher, and release packaging) using the flake shell:

```bash
direnv exec . sh -c 'CGO_ENABLED=0 go test ./...'
# Fallback when direnv is not allowed in the current shell:
CI=1 nix develop --command sh -c 'CGO_ENABLED=0 go test ./...'
```

For offline Python asset-contract verification, use `uv` as documented in [`AGENTS.md`](AGENTS.md) (`npm run test:assets` and `npm run test:assets:environment`).

## Core repository invariants

Every PR must preserve these constraints (full details in [`AGENTS.md`](AGENTS.md)):

1. **One coordinate frame, one runtime transform.** Every anatomical layer is parented to `mniGroup` (`matrixAutoUpdate = false`) with `sceneFromMni` as the sole runtime transform (proper −90° rotation about R, determinant `+1`, uniform mm scale, recentering translation). Never add a second transform, per-dataset fitting, or new mirroring.
2. **One `<canvas>` / WebGL context.** Workspace transitions (Atlas, Lesson, temporary lesson-derived Atlas inspection, Return/Exit) reparent the existing stage and controls; never create a second canvas, renderer, or filter system.
3. **Honesty of representation.** Distinguish real atlas/template geometry from schematic elements. Never present streamline array order as measured polarity, average undirected fibre direction vectors, or present illustrative amplitude/frequency channels as measured firing rates. Keep the legacy SWM layer labelled **Short-range tractography contours** (compact: **Short-range contours**).
4. **CSP-safe schema validation.** Browser lesson validation evaluates declarative schemas in `src/lesson/schema-definitions.js` through the recursive interpreter in `src/lesson/schema-validator.js` (21 supported keywords, no `eval` or `new Function`). Do not introduce unsupported keywords without updating the interpreter and tests together.
5. **Packaged lesson media limits & static safety.** Lesson Markdown is bounded to `<= 512 KiB` (`524288` UTF-8 bytes). Local companion assets under `public/media/` (or attached at runtime) must be:
   - **SVG:** `<= 200 KiB` (`204800` bytes), strict static UTF-8 (no NUL bytes, UTF-16/UTF-32 BOM, `<script>`, `on*`, `href`/`xlink:href`/`src`, external/`data:` URIs, or `<!DOCTYPE>`).
   - **Raster (PNG/WebP/JPG/JPEG):** `<= 750 KiB` (`768000` bytes).
   - Never commit symlinks or private sources (`data-local`, `.pi`, `.t3`, `.workbench`, raw dataset zips) under `public/`.
6. **Track `public/` files before building.** `npm run build:publish` runs `scripts/check-publish.mjs`, which refuses to publish untracked (including ignored) files, symlinks, or private paths under `public/`. Stage new assets with `git add public/...` before running `build:publish`.
7. **Keep production bundles clean of dev and standalone hooks.** Production Pages artifacts (`dist/assets/*.js`) must not contain development-only debug globals or standalone-only page-lifecycle endpoints, source maps, or symlinks. Run the verification check from [`docs/SECURITY_REVIEW.md`](docs/SECURITY_REVIEW.md#verification) after `npm run build:publish` without weakening the `import.meta.env.DEV` guards or adding those tokens to production code.

## External PR norms

- **Open a GitHub Issue first** before proposing invariant exceptions, schema-version bumps, new standalone endpoints, or replacements of public anatomical assets.
- **Human primary-source review is required** for scientific teaching claims, clinical explanations, anatomical relationships, citations, and media/license rights. Structural validation checks format and safety only; it never substitutes for review.
- **Do not self-approve plans.** Contributors may propose drafts in `docs/plans/`, but must not mark a plan as approved on their own.
- **Stage only files your change owns.** Preserve unrelated working-tree changes and keep diffs focused on the declared tier.

## CI workflows

- **`.github/workflows/deploy-pages.yml`** runs on `push` to `main`, `pull_request`, and `workflow_dispatch`. Its read-only `build` job installs locked dependencies (`npm ci --ignore-scripts`), runs `npm audit --audit-level=high`, validates lessons and the generated author pack (`npm run check:lessons` and `npm run generate:author-pack -- --check`), runs the JS unit suite (`npm test`), and builds the Pages artifact (`npm run build:publish`). Deployment runs only outside pull requests.
- **`.github/workflows/standalone-binaries.yml`** runs separately for the CGO-free standalone workstation executable and six-target release packaging (build, race tests, `go vet`, packaging verification). By design, it does not rerun `npm test`; see [`docs/RELEASES.md`](docs/RELEASES.md) and [`docs/SECURITY_REVIEW.md`](docs/SECURITY_REVIEW.md).

## Local verification commands

Run the checks relevant to your change (full suite before opening a PR):

```bash
# Lessons, author pack, and unit tests
npm run check:lessons
npm run generate:author-pack -- --check
npm test

# Production Pages build (stage new public/ files first)
npm run build:publish

# Confirm no source maps or symlinks in dist/ (also run the bundle-clean grep in docs/SECURITY_REVIEW.md)
find dist -type f -name '*.map' -o -type l

# Standalone build and Go verification (when touching Go, standalone, packaging, or build scripts)
direnv exec . npm run build:standalone
direnv exec . sh -c 'CGO_ENABLED=0 go test ./... && go test -race ./internal/standalone && go vet ./...'

# Asset contract tests (when touching offline pipeline or public data/models)
npm run test:assets
```

Automated tests do not replace visual verification. Build and inspect the static, HMR-free preview across wide desktop, compact/narrow, `prefers-reduced-motion: reduce`, and `?no-webgl=1`:

```bash
npm run build && npm run preview    # http://127.0.0.1:5180
```

Confirm a clean browser console, verify layer/scene honesty and single-canvas behavior (see [`skills/user.md`](skills/user.md)), and run relevant specs from [`scripts/browser/README.md`](scripts/browser/README.md) when modifying viewer/lesson behavior.

## Documentation and traceability impact matrix

Review and update matching docs in the same PR whenever behavior or evidence changes:

| Change | Review and update |
|---|---|
| User-visible behavior, controls, accessibility, or limitations | `README.md` or user documentation; keep examples truthful. |
| Runtime architecture, state ownership, interfaces, or technical invariants | `docs/ARCHITECTURE.md` and the nearest `SPEC.md`; update `AGENTS.md` when a contributor rule changes. |
| Scientific representation, label, activity model, or disclosed model limitation | `docs/SCIENTIFIC_TRACEABILITY.md` and entity/fidelity metadata; update public copy and `AGENTS.md` if honesty rules change. |
| Lesson teaching claim, clinical explanation, historical statement, or learning sequence | `docs/lessons/<slug>-validation.md`; update core traceability/fidelity only if the displayed representation or limitation changes. |
| Dataset, asset, atlas/template version, generator, transform, mirroring, derivation, or data license | `DATA_LICENSES.md`, `docs/TRACT_SPACE_PROVENANCE.md` / traceability records, source metadata, and `README.md` source summary. |
| Shipped dependency, model, or license | Lockfiles and `THIRD_PARTY_NOTICES.md`; revisit `docs/SECURITY_REVIEW.md` if the trust boundary changes. |
| Release title, version, authorship, repository URL, or public URL | `CITATION.cff` and matching public documentation. |
| Security, hosting, CSP, or publication workflow | `docs/SECURITY_REVIEW.md`, deployment documentation, and verification commands. |

## Licensing

By contributing to `brain-atlas`, you agree that your code and checked-in lesson prose are licensed under [`LICENSE`](LICENSE) (`AGPL-3.0-only`). Checked-in lesson media assets must carry explicit per-asset license metadata in `src/lessons/library.json` matching your verified rights.
