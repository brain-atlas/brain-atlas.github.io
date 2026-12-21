# Repository instructions

`brain-atlas` is an interactive 3D WebGL/Three.js viewer of the human **visual
system**, rendered as animated flow inside a real translucent cortical surface.
Everything posterior to the optic chiasm is real atlas/template data interpreted
in one runtime MNI/ICBM RAS-millimetre frame; only the anterior
eye→chiasm→LGN segment is schematic. `src/bootstrap.js` owns the lesson shell and WebGL gate; `src/main.js` remains the single Three.js renderer.

## The two rules that matter most

### 1. One coordinate frame, one runtime transform
The cortical surface and region shells are authored in
**MNI152NLin2009cAsym RAS millimetres**. Association tracts are verified **ICBM
2009a Nonlinear Asymmetric**; the OR/SWM FIB source is verified **nonlinear
ICBM152 2009a**, with its asymmetric variant indicated by the release-companion
T1 but not directly bound by a retained FIB build record. All fibre JSON retains
the decoded source RAS+ world frame through resampling; no 2009a→2009c template
warp was applied, and do not claim the fibres were authored on the 2009c grid.
Every layer is parented to one `mniGroup` whose matrix (`sceneFromMni`) is the
ONLY runtime transform: a proper −90° rotation about the R axis (determinant +1,
so left/right and chirality are preserved), uniform mm scale, and recentering
translation. See `docs/TRACT_SPACE_PROVENANCE.md` for source hashes, affines,
recovered derivations, correspondence checks, numeric methods, and residual
unknowns.

- Do not add a second runtime transform, per-dataset fitting, or marker-based
  alignment. If later source evidence establishes a geometric mismatch, convert or
  regenerate the asset offline, record the derivation, and keep the single runtime
  transform.
- Jülich MPM right label = left label + 1000. Render real bilateral region meshes;
  do not introduce new mirroring. The optic-radiation dataset remains the one
  documented legacy exception until real right-side streamlines replace it.

### 2. Honesty of representation — never imply structure the data lacks
This is the project's defining constraint.

- **Direction.** Draw directed travel only when biology or an explicitly
  disclosed activity model supplies direction. Retina→LGN→V1 is biologically
  directed. Named long association tracts use modeled stochastic code events:
  source→endpoint probability comes from cited evidence where defensible and
  otherwise from a labelled 50/50 assumption. Never use streamline array order
  as measured polarity. Short-range tractography contours (legacy SWM layer) remain a static tangent grain
  with zero-mean along-contour vibration and no net travel.
- **Fibre orientation is undirected.** Never average fibre direction vectors
  (average structure tensors if you must combine them).
- **Amplitude/frequency channels** must map to real structure (e.g. vibration
  amplitude ∝ local fibre length) or be clearly illustrative — never presented as
  measured firing rate or axonal transmission.
- **Label real vs schematic** in the legend. Approximate elements are acceptable
  only when labelled and the overall anatomy reads correctly.

Public copy calls the legacy SWM layer **Short-range tractography contours**
(compact: **Short-range contours**). Historical whole-volume GM/WM selection does
not certify superficial cerebral white matter or U-fibre identity; coarse
source-compartment screening is not anatomical validation. Preserve legacy IDs,
filenames, geometry, filters, and zero-mean activity when updating presentation.

## Data provenance
- Surface/region space: MNI152NLin2009cAsym (TemplateFlow), 1 mm grid.
- Fibre space: association tracts are verified ICBM 2009a Nonlinear Asymmetric;
  OR/SWM use the exact HCP-1065 nonlinear ICBM152 2009a FIB, whose asymmetric
  variant is strongly indicated but lacks a retained direct build binding.
  All outputs use decoded RAS+ world millimetres with no template warp. Keep the
  mixed-release, common-world, and variant-evidence distinctions explicit.
- Regions: Jülich-Brain v3.0.3 Maximum Probability Map (winner-take-all).
- Association tracts: selected and resampled bilateral streamlines from the
  HCP-1065 population-averaged tractography atlas.
- Optic radiation and short-range contours (legacy SWM): tracked with DSI Studio on the official
  HCP-1065 `ICBM152_adult.1mm.fz`. A recovered OR trial reports header-srow
  alignment for the differing 2009c ROI grid; final OR masks and the SWM seed have
  identical qform/sform code 4 matrices. Manual legacy replays did not recreate the
  recovered intermediates: OR is frozen class 4 and SWM class 3 under decision
  `brain-atlas-3ct`. Current JSON is byte-reproducible only from the registered
  recovered TrackVis files and deterministic post-processing. Never describe this
  as full upstream regeneration or voxel-index equivalence, and never replace a
  public asset with replay output without separate approval.
- Parse structured/binary data (NIfTI, `.trk` streamlines, JSON, OBJ/GLB) with
  established parsers (nibabel, the three.js loaders) — never ad-hoc byte or text
  matching. DSI Studio writes **gzipped** `.trk` under a plain `.trk` name; detect
  the `1f 8b` magic and gunzip.

## Documentation and traceability lifecycle

Keep future intent, current behavior, work status, and scientific evidence in
their proper artifacts:

| Artifact | Authority |
|---|---|
| GitHub Issues & PRs | Work status, dependencies, decisions, approvals, blockers, and closeout evidence. |
| `.pi/plans/` | Git-committed future design and execution guidance with explicit draft/approval status. A plan is not evidence that behavior has shipped. |
| `README.md` and user docs | Current public capabilities, controls, setup, and limitations. |
| `docs/ARCHITECTURE.md` and subsystem `SPEC.md` files | Current implemented structure, interfaces, invariants, and failure modes. Label future opportunities as future work. |
| `docs/FUTURE_FEATURES.md` | Researched ideas and deferred research items that are not committed work. Move actionable work into GitHub Issues. |
| `docs/RELEASES.md` | Current binary channels, supported artifacts, checksums/provenance, workflow behavior, maintainer procedure, and unsigned limitations. |
| `AGENTS.md` | Durable contributor rules, scientific invariants, and repository workflow. Do not use it as a backlog. |
| Core public traceability records and `DATA_LICENSES.md` | Runtime geometry and behavior claims, provenance, derivations, assumptions, uncertainty, dataset/method citations, and data terms. |
| `docs/lessons/*-validation.md` | Lesson-specific teaching claims, scientific citations and evidence limits, pedagogical/scientific review, representation dependencies, and validation dates. |
| `CITATION.cff` | The software citation for the released viewer. |
| `THIRD_PARTY_NOTICES.md` | Notices for shipped third-party software and models. |

Repository invariants in `AGENTS.md` remain operative until deliberately changed.
An Issue, PR, or approved plan may propose a future exception, but it does not
override these instructions or make public/current documentation true. If
implementation would conflict with an invariant, stop: record the decision and
approval in a GitHub Issue/PR, reconcile `AGENTS.md` and the relevant
architecture, provenance, and user documentation, then implement through a
separate accepted change.

Review documentation impact whenever behavior or evidence changes:

| Change | Review and update |
|---|---|
| User-visible behavior, controls, accessibility, or limitations | `README.md` or user documentation; keep screenshots and examples truthful. |
| Runtime architecture, state ownership, interfaces, or technical invariants | `docs/ARCHITECTURE.md` and the nearest `SPEC.md`; update `AGENTS.md` when the contributor rule itself changes. |
| Scientific representation, label, activity model, or disclosed model limitation | Core public traceability records and entity/model metadata; update public copy and `AGENTS.md` when its honesty rules change. |
| Lesson teaching claim, clinical explanation, historical statement, learning sequence, or curriculum limitation | The lesson's `docs/lessons/*-validation.md` record; also update core traceability/fidelity metadata only when the displayed representation or its limitation changes. |
| Dataset, asset, atlas/template version, generator, transform, mirroring, derivation, or data license | `DATA_LICENSES.md`, traceability records, source/generator metadata, and the `README.md` source summary. |
| Shipped dependency, model, or license | Lockfiles and `THIRD_PARTY_NOTICES.md`; revisit security documentation when the trust boundary changes. |
| Release title, version, authorship, repository URL, or public URL | `CITATION.cff` and matching public documentation. |
| Security, hosting, CSP, or publication workflow | `docs/SECURITY_REVIEW.md`, deployment documentation, and verification commands. |

For scientific sources, prefer canonical dataset records and primary methods.
Verify the cited record and license terms at their source before adding or
changing them; do not copy an unverified citation from a plan or model output.
Record versions, stable URLs or DOIs, licenses, transformations, generator/source
paths, assumptions, uncertainty, and known limitations. Never infer provenance
from a filename. A scientific claim needs a citation or an explicit evidence gap;
do not guess. Keep lesson claim validation separate from core model/asset
traceability, and cross-link them where a lesson depends on a representation.
Change data/model behavior and its provenance, citations, and user-visible
disclosure together.

Before closing a change PR or Issue:

1. compare the implementation with its approved design and record material
   deviations or obtain renewed approval;
2. update current/public docs only for behavior that has landed;
3. update citations, licenses, traceability records, and notices affected by the
   change, or record a specific no-impact rationale in the PR/Issue;
4. mark replaced plans or docs as superseded and link their replacement rather
   than leaving two apparently authoritative designs; and
5. record the documentation and verification evidence in the PR/Issue.

See `.pi/plans/README.md` for the design-document lifecycle. Core scientific
inventories and per-lesson validation records own their respective claim-level
evidence; do not duplicate those inventories in `AGENTS.md`.

## Offline data pipeline (heavy generation is NOT in the app)
Meshing and tractography run offline and emit compact binary GLB meshes (`public/models/brain_mni.glb`, `public/data/regions_default.glb`, `public/data/regions/*.glb`) and JSON+binary fibre assets (`public/data/*.json` + `*.bin`) into `public/data` and `public/models`. `scripts/pack-binary-assets.mjs` deterministically packs OBJ/JSON source outputs into indexed glTF 2.0 `.glb` bundles and lossless little-endian `Int16`/`Uint16` `.bin` buffers verified against source SHA-256 digests. `tools/assets/SPEC.md` is the normative contract for upstream regeneration: inputs are explicit and hash-checked, output roots are new and empty, and tooling never writes into or replaces `public/` assets.

- Invoke checked asset tools with `uv run --python 3.13.1 --offline
  --with-requirements tools/assets/requirements.lock python -m tools.assets …`.
- The **DSI Studio binary cannot be launched from an agent shell** — the harness
  blocks it. `dsi-command` may print a hash-checking wrapper for the user to run via
  `!`; agent code may only validate retained output. A user-run replay is evidence,
  not automatic replacement authority.
- Author outputs in MNI mm, resample fibres to a fixed point count, round
  coordinates, and keep files web-light (decimate meshes, sample fibres). GPU
  memory is the binding constraint, not disk.

## Architecture
- `src/bootstrap.js` opens to the full Atlas workspace, validates the checked-in lesson/catalogs, renders the responsive Lessons drawer, stages bounded local Markdown paste/file imports without persistence, and activates only complete validated lessons through the same presentation/controller/renderer path. It owns the top-level Atlas/Lesson state machine, static-safe query/history intent, one in-memory resumable lesson, validated origin-local persistent global-atlas state (default when absent/invalid), temporary lesson-derived Atlas inspection, explicit session closeout, DOM reparenting, focus/scroll restoration, and failure fallback. The existing stage, Viewer controls, Model & sources panel, canvas, and context move between workspaces; do not recreate them. In Lesson mode it projects the optional unnumbered `entryScene`, semantic prose, lifecycle, supplementary HTTPS images, scene fidelity, scroll navigation, and responsive disclosure. Imported images remain semantic DOM figures—not WebGL textures—and must disclose hosts before activation, load without referrers only after activation, retain complete caption/credit/source metadata and accessible failure recovery, and never permit scripts, styles, frames, arbitrary fetches, or undeclared media. `html`/`body` do not scroll in Lesson mode: the named focusable `#page-scroll` below the fixed topbar is the sole vertical lesson surface, so scene thresholds, explicit navigation, keyboard/touch reading, and compact disclosure restoration must use its coordinates. The native vertical scrollbar remains; horizontal travel is forbidden. The no-WebGL path must retain semantic Atlas orientation/sources plus complete readable lessons, lifecycle, navigation, import, and supplementary figures without fetching Three.js. Local **Open lesson** also supports optional memory-only companion image attachment (`#lesson-import-assets`, validated via `src/ui/lesson-media-safety.js`), and Atlas **Viewer controls → Camera** exposes production-safe **Copy camera pose** (`#copy-camera-pose`, via `src/ui/camera-pose.js`). Lifecycle `Draft` is not a geometry/activity fidelity category and must never be presented as one.
- `src/main.js` owns the one Three.js scene and exports the renderer-readiness/lesson-adapter boundary. Lesson and Atlas state reaches it only as complete canonical snapshots—never prose or synthetic DOM events. Its wrapper may expose the actual rendered camera, stable catalog-to-renderer panel projection, temporary command callback, responsive global-atlas camera fit, reset pose, and semantic camera actions; do not add another renderer adapter or filter path. Camera aspect must follow the stage's exact CSS rectangle; force a synchronous renderer resize after reparenting and before the next snapshot, while retaining `ResizeObserver` for later layout changes. Responsive framing may move the camera uniformly away from its target; never compensate with nonuniform scene, model, or canvas scaling.
- `mniGroup` (`matrixAutoUpdate = false`) parents every anatomical layer and overlay group, in add order:
  `brainGroup`, `anteriorGroup`, `markerGroup`, `visualOverlayGroup`, `labelGroup`,
  `dynamicLabelGroup`, `regionGroup`, `fibreGroup` (optic radiation), `tractGroup`,
  `swmGroup`, `cascadeBridgePoints`, `cascadeWavePoints`.
- Visibility: `hemiState` (global L/R) ANDs with per-item L/R (`regionHemi`,
  `tractHemi`); `applyHemi()`, `applyRegionMesh`, `applyTractMesh` enforce it.
- Visibility: canonical lesson snapshots are authoritative in Lesson mode. Atlas Home owns one persistent complete canonical snapshot and full orbit/zoom/pan/filter control. Only global Atlas settings may enter versioned localStorage after strict canonical/catalog validation; never persist lesson source, resume tokens, temporary exploration, model time, or queues. Restore the actual saved camera without repeated responsive fitting; Reset Atlas and Exit lesson replace saved global state with the authored default. Storage failures must not disable exploration. From an active lesson, **Back to atlas**, the brand link, browser Back, and **Explore this scene** all create the same temporary lesson-derived Atlas branch: preserve the actual rendered camera plus complete lesson filters, project them into the retained Viewer controls by stable entity ID, synchronize the camera before allowlisted command batches, and discard temporary edits on Return. **Return to lesson** restores the exact stable token. **Exit lesson** clears the resumable session and inspection keys, removes Return/Exit, and resets the authored complete Atlas default; a local unsaved lesson requires explicit confirmation. Lesson mode must disable the fieldset. None of these modes may create another canvas, context, transform, or filter system. Geometry/activity status and source detail belong in **Model & sources**; do not duplicate them as in-canvas badges, persistent stage rows, or global progress/status chrome.
- Activity: LGN→V1 firing is a superposition+thinning inhomogeneous-Poisson model
  (`initFiring` / `generateFiring` / `updateTracers`). Named association tracts
  use the seeded inhibited event engine in `src/activity/association-impulses.js`
  plus the thin `updateTractImpulses` renderer adapter; v1 samples direction per
  accepted event from explicit bilateral 50/50 metadata in
  `public/data/tract_activity.json`. SWM keeps its separate analytically
  zero-mean vibration model in `src/activity/swm-vibration.js`; `updateSwm`
  remains the thin renderer adapter.
- Region material is a fresnel rim-fade shader (near-transparent interior, bright
  silhouette) so overlapping shells read as outlines.
- Development mode exposes `window.__view` for renderer, camera, and activity diagnostics and `window.__lesson` for plain lesson/navigation/controller state — see `skills/user.md`. Vite removes both guarded hooks from production builds; verify that before a public release.
- `src/pathways.js` holds the schematic anterior-pathway control points.
- `src/lesson/` holds the versioned renderer-independent lesson contract: strict Markdown/YAML validation, stable entity/fidelity catalogs, complete immutable scene snapshots, pure allowlisted commands, and the single renderer-adapter port. Browser validation evaluates the declarative JSON schemas in `src/lesson/schema-definitions.js` directly through the CSP-safe recursive interpreter in `src/lesson/schema-validator.js`; never restore runtime `new Function`/`eval` compilation. Read `src/lesson/SPEC.md` before changing this subsystem. It must not import Three.js/DOM state, infer behavior from prose, execute lesson code, or introduce another coordinate transform. Presentation models live in `src/ui/`; DOM orchestration lives in `src/bootstrap.js`; actual Three.js bindings stay in `src/main.js`.
- `cmd/brain-atlas`, `internal/site`, `internal/standalone`, and `src/standalone` form the optional workstation-binary runtime boundary. Read `internal/standalone/SPEC.md` before changing it. The ordinary Pages build must contain no lifecycle client. The standalone build embeds the reviewed publication artifact, uses only the Go standard library with `CGO_ENABLED=0`, accepts loopback addresses only (preserving the `-addr 127.0.0.1:0` default), emits `COOP: same-origin` / `COEP: credentialless` / `.wasm` MIME headers, authenticates held page-lifecycle requests with a process-random strict HttpOnly cookie, and never treats the browser-launch helper as browser lifetime. Do not add LAN serving, a native WebView/tray, cgo, runtime adjacent-file loading, or a general local API without a separate approved security/design change.
- `src/llm/` and `src/ui/assistant-panel.js` (`#assistant-drawer`) form the opt-in local browser-LLM boundary. Dynamically import `src/llm/runtime.js` only on explicit user opt-in (zero static imports from `src/ui/assistant-panel.js` or `src/bootstrap.js`). Keep JS `eval`/`new Function` and `blob:` scripts forbidden under `script-src` (`'wasm-unsafe-eval'` permits WASM compilation only, while `worker-src 'self' blob:` allows Wllama's same-origin bundled worker JS strings and Emscripten WASM glue); bundle `wllama.wasm` same-origin with `wllama.setCompat(null)`; keep `@wllama/wllama` pinned exactly to `"4.1.0"`; forbid any `src/` caller outside `src/llm/runtime.js` from passing or referencing `_`-prefixed runtime test options; enforce the fail-closed 10-command allowlist banning `scene.replace`, `visual.set`, `controls.set`, and `annotations.set`; render text-only DOM (zero `innerHTML`) with permanent `AI-generated · may contain mistakes · unreviewed` disclosure; persist zero prompts, explanations, model choices, or Undo history; and invoke `unloadForContextLoss()` on `webglcontextlost`.
- `internal/releasepack`, `cmd/package-standalone`, `scripts/publish-standalone-release.mjs`, and `.github/workflows/standalone-binaries.yml` form the binary release boundary. Read `internal/releasepack/SPEC.md` and `docs/RELEASES.md` before changing it. Keep build jobs read-only; isolate release write permission; use full-SHA-pinned GitHub-owned Actions; preserve six-target CGO-free deterministic archives, notices, checksums, and provenance. Nightly may move only after commit-scoped upload, remote digest verification, and a current-main check; never clobber assets. Published `v*` releases and tags are immutable by policy: retries verify or fail, never edit, overwrite, move, or delete them. Do not push a tag, publish/mutate a release, change release settings, or add signing credentials without explicit approval.

## Run and verify
```bash
npm test                            # focused JS state, lesson, and activity tests
npm run check:lessons               # registered library, schema, media & review checks
npm run validate:lesson -- <lesson.md> [--assets-dir <dir>] [--json]
npm run generate:author-pack -- --check
npm run test:assets                 # offline Python asset-contract fixtures (uv cache)
npm run dev                         # Vite dev server → http://localhost:5180
npm run build && npm run preview    # static, HMR-free — use for stable viewing
npm run build:standalone            # reviewed Vite artifact + CGO-free local binary
CGO_ENABLED=0 go test ./...         # standalone server/embed/launcher/release tests
npm run build:release -- --label ci-local
npm run verify:release -- --label ci-local
```
The automated suite covers only extracted pure behavior; it does not replace
visual verification. Load the page, confirm the browser console is error-free,
drive the scene through the development-only `window.__view` hook and layer panel
(see `skills/user.md`), and capture a screenshot. HMR full-reloads can churn the
WebGL context, so prefer the static preview when inspecting.

## Review expectations
- Prioritise coordinate/transform correctness, honest labelling (real vs
  schematic, no implied direction), data provenance, and GPU/bundle weight over
  stylistic preferences.
- Treat simplification as part of the work: remove superseded render paths once
  their replacement is verified (e.g. the schematic U-fibre tubes were excised
  after the SWM texture replaced them).
- Preserve unrelated working-tree changes; stage only the files your change owns.
- Distinguish pre-existing issues from ones you introduce, and report what you
  actually ran.
