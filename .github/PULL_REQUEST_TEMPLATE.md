## Summary

- What changed and why:
- Related GitHub Issue (required for invariant exceptions, schema bumps, or public asset replacements):

## Extension tier

Select the highest tier touched (see [`CONTRIBUTING.md`](https://github.com/brain-atlas/brain-atlas.github.io/blob/main/CONTRIBUTING.md)):

- [ ] Tier 0 — Local/external lesson (`status: draft`, no repo code changes)
- [ ] Tier 1 — Checked-in library lesson (`src/lessons/`, `public/media/`, `docs/lessons/<slug>-validation.md`)
- [ ] Tier 2 — Catalog, endpoint preset, fidelity, or glossary (`public/data/*.json`, `src/lesson/glossary.json`, regenerated `docs/LLM_LESSON_AUTHOR_PACK.md`)
- [ ] Tier 3 — CSP-safe `atlas-demo` or UI presentation (`src/lesson/`, `src/ui/`, `src/bootstrap.js`)
- [ ] Tier 4 — 3D schematic geometry or canonical snapshot axis (`src/pathways.js`, `src/main.js`, `src/lesson/renderer-adapter.js`)
- [ ] Tier 5 — Offline anatomical dataset / tractography asset (`tools/assets/`, `public/data/`, `public/models/`)

## Scientific honesty & traceability

- [ ] Geometry vs activity fidelity statuses remain distinct; no streamline array order presented as polarity, no averaged undirected fibre vectors, and illustrative channels clearly labelled.
- [ ] Real vs schematic layers accurately labelled (legacy SWM named **Short-range tractography contours** / **Short-range contours**).
- [ ] Lesson teaching claims and primary sources updated in `docs/lessons/<slug>-validation.md` (if applicable; human primary-source review required before removing `status: draft`).
- [ ] Core representation/provenance/dataset changes updated in `docs/SCIENTIFIC_TRACEABILITY.md`, `docs/TRACT_SPACE_PROVENANCE.md`, and `DATA_LICENSES.md` (if applicable).
- [ ] Checked-in lesson prose is `AGPL-3.0-only`, and every packaged asset in `public/media/` has verified rights and explicit per-asset license metadata in `src/lessons/library.json`.

## Repository invariants

- [ ] Single runtime transform (`mniGroup` / `sceneFromMni`, determinant `+1`); no second transform, per-dataset fitting, or new mirroring.
- [ ] Single `<canvas>` / WebGL context preserved across Atlas, Lesson, temporary Explore, Return, and Exit.
- [ ] CSP-safe 21-keyword schema interpreter (`src/lesson/schema-validator.js`); no `eval`, `new Function`, or raw HTML/unsafe URLs.
- [ ] Packaged media meets strict limits (lesson Markdown `<= 512 KiB`, static UTF-8 SVG `<= 200 KiB`, raster `<= 750 KiB`) with no symlinks or private sources under `public/`.
- [ ] New/updated files under `public/` staged with `git add public/...` before `npm run build:publish`.
- [ ] Production bundle check (`dist/assets/*.js` debug/lifecycle grep and `find dist -type f -name '*.map' -o -type l` per `docs/SECURITY_REVIEW.md`) returned no matches.
- [ ] No `docs/plans/` document self-marked as approved.

## Verification

Report the exact commands run and results below:

- [ ] `npm run check:lessons`
- [ ] `npm run generate:author-pack -- --check`
- [ ] `npm test`
- [ ] `npm run build:publish`
- [ ] Standalone / Go checks (when applicable): `npm run build:standalone`, `CGO_ENABLED=0 go test ./...`, `go test -race ./internal/standalone`, `go vet ./...`
- [ ] Asset contract tests (when applicable): `npm run test:assets`
- [ ] HMR-free visual inspection (`npm run build && npm run preview`) with clean console across:
  - [ ] Wide desktop viewport
  - [ ] Compact / narrow viewport
  - [ ] Reduced motion (`prefers-reduced-motion: reduce`)
  - [ ] No-WebGL fallback (`?no-webgl=1`)

## Documentation impact

List updated docs (`README.md`, `docs/ARCHITECTURE.md`, subsystem `SPEC.md`, `docs/SCIENTIFIC_TRACEABILITY.md`, `docs/TRACT_SPACE_PROVENANCE.md`, `DATA_LICENSES.md`, `THIRD_PARTY_NOTICES.md`, `CITATION.cff`, `docs/SECURITY_REVIEW.md`, `docs/RELEASES.md`), or state a specific no-impact rationale:

-
