# Architecture

`brain-atlas` is a static Three.js application. Vite bundles the UI and renderer;
large anatomical datasets stay in `public/` and load at runtime. GitHub Pages
serves the ordinary static artifact. An optional CGO-free Go executable embeds a
standalone-mode copy of the same reviewed artifact and serves it only on the
workstation loopback interface. A separate least-privilege Actions workflow
cross-builds, verifies, and packages that executable for the supported desktop
platforms; it publishes one mutable nightly channel and immutable-by-policy
versioned releases.

## Private source and publication boundary

`vite.config.js` defaults development/preview to IPv4 loopback. Its shared
`private-source-protection` plugin rejects reserved private paths before dev HTTP
serving (including `public/`, `/@fs/`, and resolved symlink targets), during module
loading, and when emitting assets with private original filenames. The predicate
and publication filesystem check live in `scripts/check-publish.mjs`; every Vite
build runs the check, not only publication wrappers. `public/` must contain only
tracked non-private files, without symlinks; Git-ignored files also fail.

`data-local/` is reserved and ignored, not auto-created or populated. No runtime
renderer, data transform, asset generator or standalone server interface changes.
These are filename-based safeguards for trusted source, not a sandbox against
custom build code or forced HTML/CSS inlining. Exact reserved paths, verification
and operational limits live in [the security review](SECURITY_REVIEW.md).

## Standalone delivery boundary

`npm run build:standalone` runs the existing publication guard, enables a
conditional Vite HTML plugin, writes the complete artifact under
`internal/site/dist/`, and compiles `cmd/brain-atlas` with `CGO_ENABLED=0`. The
plugin adds only `src/standalone/lifecycle.js` and writes generated chunks under
`standalone-assets/`; ordinary production/Pages output keeps `assets/` and
contains neither that module nor its endpoint marker. `internal/site/embed.go`
requires embedded `index.html`, so a supported binary never falls back to files
beside the executable.

`internal/standalone` owns the local process boundary. It validates a
loopback-only address, listens on an OS-assigned port by default, prints the
actual URL, and optionally hands that URL to the platform default browser without
a shell. Browser-launch failure leaves the printed URL usable. The HTTP handler
serves GET/HEAD static files with explicit model/data MIME types, requires
revalidation for every embedded response so fixed ports cannot retain an older
executable's code, adds response security headers, and returns 404 instead of
inventing an SPA fallback.

The root response sets a process-random `HttpOnly; SameSite=Strict` session
cookie. The standalone browser module uses that cookie on one held same-origin
GET to `/_brain-atlas/lifecycle`. An authenticated stream joins a
concurrency-safe page count until request cancellation. Automatic shutdown arms
only after the first valid page, waits ten seconds after the last page leaves,
and cancels stale timers when a page reconnects; `-stay-open` disables this
trigger. SIGINT/SIGTERM and lifecycle expiry cancel active request contexts and
converge on bounded `http.Server.Shutdown`. The server has no global write
timeout because the held response represents page lifetime. This boundary stores
no lesson, anatomy, account, or personal data and exposes no general API or
explicit shutdown endpoint. See [`internal/standalone/SPEC.md`](../internal/standalone/SPEC.md).

## Standalone release boundary

`.github/workflows/standalone-binaries.yml` is independent of the Pages
deployment workflow. Its read-only Ubuntu build job runs for pull requests,
`main`, semantic-version tags, and manual dispatches. It stages one production
standalone Vite tree, audits locked Node dependencies, verifies ordinary/standalone
bundle separation, runs Go/release checks, and calls `cmd/package-standalone` to
cross-build Linux, macOS, and Windows for amd64 and arm64 with `CGO_ENABLED=0`.
The build job receives no release credential. It does not run the Node suite:
decision `brain-atlas-ek3` retains the complete `npm test` suite as a required
local gate rather than selecting a partial Ubuntu subset. The suite covers
portable application/asset contracts and still needs cached Python scientific
packages. Historical host certification is separate:
`npm run test:assets:environment` must pass before byte-exact regeneration;
regeneration commands also enforce it internally. See
[asset pipeline testing](../tools/assets/SPEC.md#testing).

`internal/releasepack` owns the deterministic distribution contract. It writes
normalized tar/gzip or ZIP archives containing one executable plus the required
license, data-license, notice, and citation files. It records the exact source
commit/timestamp, clean/dirty state, and Node/npm/Go versions, writes sorted
SHA-256 checksums, and
rejects missing, duplicate, unexpected, or mismatched targets/files. Generated
site, binary, and release directories remain ignored; a tracked
`internal/site/dist/.gitkeep` lets a clean checkout compile Go tests without
weakening `internal/site.FS()`'s requirement for a real staged `index.html` at
runtime. See [`internal/releasepack/SPEC.md`](../internal/releasepack/SPEC.md).

The build job reproduces the complete bundle, compares checksums, smoke-tests the
extracted Linux amd64 executable, and uploads the exact release directory as a
14-day Actions artifact. Separate jobs download that immutable handoff and alone
receive `contents: write`:

- a serialized current-`main` job uses GitHub CLI's draft-aware release lookup
  rather than the published-only REST lookup, uploads commit-scoped assets
  without clobber, checks GitHub's server-reported SHA-256 digests, rechecks
  `main`, publishes or advances the `nightly` prerelease, then deletes only the
  previous managed nightly names;
- a `v*` tag job requires the remote tag to resolve to the bundle commit, stages
  a complete draft, and publishes once. Existing published stable releases are
  read/verified only; any metadata or digest mismatch fails.

`scripts/publish-standalone-release.mjs` implements both state machines with
shell-free `gh` argument arrays. Repository-wide immutable-release enforcement
is intentionally not enabled because it would also freeze the approved mutable
nightly prerelease. Stable immutability is enforced by workflow behavior and
maintainer policy. See [`docs/RELEASES.md`](RELEASES.md).

## Runtime shape

`src/style.css` owns the dark interface theme through semantic `:root` tokens for text, panels, overlays, controls, accent/danger states, backdrops, shadows, fallback gradients, and typography roles. Interface rules consume those tokens rather than embedding color literals or maintaining near-duplicate type scales; scientific and renderer data colors remain owned by their catalogs and `src/main.js` bindings, outside the UI theme boundary. The typography boundary intentionally uses system sans and monospace stacks with no font download: editorial display/headline/body roles remain distinct from instrument label/micro roles, compact lesson prose stays at 1rem, wide/zoom-equivalent lesson prose targets roughly 45–65ch while the stage remains dominant, dynamic headings wrap safely, and changing values use tabular numerals.

`src/shared/utils.js` is the single zero-dependency owner of shared structural helpers (`deepFreeze`, `ownGet`, `compareCodeUnit`, `sortedUnique`, `escapePointer`, `codePointLength`, `isPlainObject`, `exactKeys`, `splitEntityHemiRef`, and `entityEffectiveHemispheres`; legacy `src/lesson/scene-state.js` re-exports are retired).

`src/bootstrap.js` is the page entry point, delegating focused DOM and orchestration controllers to `src/app/` (`dom.js`, `lesson-presenter.js`, `demos-dom.js` + per-kind modules under `src/app/demos/`, `glossary-dom.js`, `markdown-dom.js` [including shared `createDeclaredImage` enforcing `loading="lazy"`, `decoding="async"`, `referrerPolicy="no-referrer"`, and `dataset.declaredAsset`], `panels-dom.js`, `dialogs-dom.js`, `saved-views-dom.js`, and transactional `workspace-controller.js` with a single `commitAtlasView` boundary and 2-mode workspace state machine). It loads the legacy entity, fidelity, small fibre-filter-preset, and complete Jülich region catalogs, lazy-loads the checked-in lesson library and Markdown/YAML runtime (`src/ui/lesson-runtime.js`) on demand, and opens the edge-to-edge **Atlas** workspace as Home using validated origin-local global state when available. Following [Issue #66](https://github.com/brain-atlas/brain-atlas.github.io/issues/66), the shell exposes exactly **2 unmistakable modes** (`Atlas` and `Lesson`) in a minimal topbar (`#workspace-mode-switch`: `Atlas` tab + active lesson pill with `[×]` close-to-base, `⋯` lesson actions modal `#lesson-actions-dialog`, `Lessons` drawer, and `AI Assistant` drawer), with no permanent Atlas sidebar. In Atlas, a compact right-edge floating icon dock (`#atlas-icon-dock`: `Viewer controls`, `Model & sources`, and `Inspect anatomy`, each `>= 44×44` px) opens `<dialog id="viewer-controls-dialog">` (housing the single retained `#viewer-console` fieldset) and `#fidelity-panel`. A unified **Lessons** drawer (`#lesson-drawer`) launches shipped base lessons, auto-saved local lessons and base overrides (`src/ui/lesson-storage.js`, `brain-atlas.custom-lessons`, max 20 entries, 2 MiB UTF-8 pre-parse cap, fail-closed `validateLessonImport()` on read/write), **Import .md**, collapsible **Make a lesson** external-AI pack, and **Full reset** (`#full-reset-dialog`, optional unchecked Atlas reset checkbox). Switching to `Atlas` always preserves saved Atlas Home; clicking `[×]` exits the active lesson slot back to base-case `Atlas` without resetting Atlas Home or deleting auto-saved lessons. Inside `Lesson`, **Unlock 3D** (`#scene-unlock-trigger`) toggles temporary inline 3D exploration right on the lesson stage using the same `#viewer-controls-dialog`, never mutating Atlas Home or saved lessons. Bootstrap owns one guarded Atlas/Lesson workspace record, in-memory candidate/asset maps (tab-only user-attached companion images), static-safe History API intent (`?lesson=<base-or-custom-id>`), DOM reparenting, focus/scroll restoration, transactional fallback, and transient anatomy-inspector presentation state. Source text, candidates, snapshots, inspector state, and DOM objects never enter URLs or history. The existing stage, viewer panel, Model & sources surface, canvas, and WebGL context move between Atlas and Lesson rather than being copied; native `<dialog>` elements serve Viewer controls, Model & sources, Lesson actions, and the external anatomy detail panel across both workspaces (non-modal `.show()` on wide layouts and modal `.showModal()` with native focus trapping and `cancel` handling on compact layouts), while glossary definitions use top-layer `popover="manual"` with fixed-position fallback. Browser-root scrolling remains disabled. In Lesson mode, one named focusable `#page-scroll` below the fixed topbar owns vertical scrolling, native scrollbar behavior, scene coordinates, explicit destinations, focus settlement, and compact-disclosure restoration. `src/ui/scroll-surface.js` supplies pure coordinate and keyboard-intent helpers. No-WebGL Atlas retains orientation, sources, Lessons, local import, and semantic anatomy inspection without downloading Three.js; no-WebGL Lesson retains prose, navigation, summaries, declared images, fidelity records, and cited anatomy details.

`src/main.js` is the page's scene, renderer integration, and concrete bindings for the single lesson renderer adapter, delegating focused renderer subsystems to `src/renderer/` (`material-controller.js`, `lesson-material-bindings.js`, `visibility-registry.js`, `fibre-layer.js`, atomic prepare-then-publish `asset-loader.js`, `camera-controller.js`, `fibre-activity.js`, `visual-overlays.js`, `cascade-wavefront.js`, `anchor-snap.js`, `anterior-ribbons.js`, `conformal-markers.js`, `eye-anatomy.js`, `optic-radiation-firing.js`, `labels.js`, `picking.js`, `panel-bridge.js`, `streamline-highlight.js`, and `wavefront.js`). `conformal-markers.js` and `streamline-highlight.js` remain pure modules with zero Three.js or DOM imports. `material-controller.js` owns the four independent material axes (`selection`, `visibility`, `inspection` with `picker`/`labelHover`/`prose` composed by `max`, and `cascade`) plus per-axis eased display transitions; `visibility-registry.js` owns effective hemisphere visibility and non-empty `drawRange` checks (`hasDrawableGeometry` / `objectIsRendered`); `fibre-layer.js` and `asset-loader.js` own atomic prepare-then-publish builders with rollback/disposal on mid-load failure (preserving the documented right optic-radiation mirror exception and strictly zero-mean SWM); and `camera-controller.js` owns `createSceneFromMniMatrix()`, `OrbitControls` + `bindOrbitUserCameraEdit`, camera/turntable transitions, and `isCascadeAdvancing`. Its wrapper adds ports for actual camera capture, canonical command dispatch, stable catalog-to-renderer panel projection, reset pose, semantic camera actions, and plain stable-ID anatomy intents/highlights; the generic canonical adapter remains the only binding path. Once catalog bindings are available, the layer-panel topology remains mounted: canonical projections synchronize stable entity, hemisphere, leaf, and parent controls in place, while semantic subgroup disclosures retain their DOM-owned expansion, focus, and scroll state. Every region/tract row exposes entity-specific L/R names plus a semantic combined-hemisphere toggle; label-backed checkboxes, row toggles, ranges, selects, and camera actions expose at least 44×44 CSS-pixel effective targets. The shared shell applies the same floor to panel-close controls, visual lightbox expand/zoom triggers, the local lesson file picker, and standalone brand/skip/footer navigation links while leaving inline scientific citations in normal text flow. Cortical surface clipping pairs the lateral cutaway `clipPlane` with a hemisphere-synchronized midsagittal `hemiClipPlane` so single-hemisphere views clip away the opposite cortical shell. Smooth quintic `display-transition.js` interpolation eases cutaway planes, tissue opacity, lesson marker fade-in, and selection emphasis factors across scenes and cues (instant under reduced motion and Explore sliders), while `pendingDeferredFibreFilter` preserves each outgoing layer's prior fibre-filter mask during visibility fade-outs to avoid unfiltered flashes. The lesson rail and scene number mark active position without fading readable prose. Canonical visibility also starts independently packaged optional assets: the cortical surface (`models/brain_mni.glb`), optic radiation (`data/or_fibres.json` + `or_fibres.bin`), default 45-region indexed GLB bundle (`data/regions_default.glb`), individual optional Jülich region GLB pairs (`data/regions/<id>_{L,R}.glb`), short-range contour geometry (`data/swm_fibres.json` + `swm_fibres.bin`), and full association geometry/activity (`data/tracts.json` + `tracts.bin` + `tract_activity.json`) load when first requested. `src/fibre-binary.js` decodes the lossless little-endian `Int16`/`Uint16` RAS+ mm fibre buffers directly into flat `Float32Array` storage. Successful region hemisphere loads are retained; failed hemispheres remain retryable through accessible recovery controls outside the lesson-disabled fieldset. A checked geometry-free association metadata projection supplies readiness and panel topology; retained placeholder tract groups preserve visibility, hemisphere, selection, and inspection factors until their unchanged geometry children arrive. Late geometry inherits current endpoint filters and playback state through the same loader/adapter path. Raycasting (`src/renderer/picking.js`) uses the renderer canvas's exact CSS rectangle, cached world-space `Box3` broadphase culling, and existing world matrices under `mniGroup`, tracking intersected hemisphere metadata so hovering bilateral structures or their labels isolates only the pointed L or R side while preserving shared anatomy details. In addition to the 51 curated `catalog.inspectableIds`, rendered non-curated `region.*` entities (such as the 112 additional Jülich-Brain v3.0.3 regions) are pickable via `availablePickableAnatomyIds` and present verified pedagogical writeups loaded from `public/data/region_guides.json` (`119` entries, validated fail-closed via `indexRegionGuides`, bringing total Jülich regional coverage to `157 / 157`) with a single quiet population-atlas footnote (`.anatomy-atlas-footnote`) and collapsed `Representation, limits & sources` disclosure (`createEntityAtlasDetailViewModel`) without expanding `catalog.inspectableIds` or `LLM_LESSON_AUTHOR_PACK.md`. Its transient inspection and `chronometric-cascade.js` wave material factors (plus continuous traveling-dot wavefronts from `src/renderer/wavefront.js`: `cascadeBridgePoints`, `cascadeWavePoints`, `bridgeTransits`, `regionWaves` under `fidelity.chronometric-cascade`, with `layer.swm` strictly in-place zero-mean and Atlas / non-cascade association impulses 50/50) compose cleanly alongside authored selection and visibility factors without mutating canonical snapshots. Window resize and a stage `ResizeObserver` derive camera aspect from the stage's fractional `getBoundingClientRect()` dimensions. The renderer wrapper also forces this resize synchronously after every workspace reparent and before applying the next snapshot, so no frame can use the previous workspace's projection. On narrow global-Atlas stages, default entry/reset uniformly increases camera distance from the same target so the complete brain stays in frame; it never rescales anatomy. The drawing buffer may round to pixels, but CSS display, responsive atlas/image split changes, and projection stay matched without axis stretch. `src/pathways.js` contains schematic anterior-pathway coordinates and the nine retained annotation anchors with explicit stable owner/hemisphere bindings. `src/ui/label-layout.js` deterministically assigns bounded screen-space rectangles, prioritizing selected/highlighted (3), emphasized (2), then viewport-aware prose auto-label (1, up to 4 when `autoLabelProse` is enabled) owners, avoiding leader-leader and leader-box crossings, and rejecting collisions/viewport overflow. `src/renderer/anchor-snap.js` snaps concave/curved region label anchors to the nearest loaded mesh vertex under `mniGroup`. `src/renderer/labels.js` retains CSS2D anchors under `mniGroup` (including transient dynamic label slots `lbl3d-transient` for inline prose hover/focus/tap and `.is-cascade-active` highlighting for active cascade-stage pills), renders SVG anchor dots alongside leader lines, supports pointer-stable bidirectional hover/focus reciprocity and inspectable activation between label pills and 3D anatomy, projects actual rendered owner eligibility and camera depth, checks opaque mesh occlusion with clipping, caches measured label dimensions outside `rAF`, and supplies cached projected geometry bounds as conservative occupancy costs. Transparent cortex and fresnel shells intentionally do not occlude labels. Geometry arrivals, filters, selection, camera and viewport changes invalidate placement at at most 20 Hz; activity-event density does not. Collision-free screen rectangles stay fixed between solves while SVG leaders follow current anchors. No annotation offset enters anatomical coordinates, canonical snapshots or storage. An owner-filtered screen-reader list remains available when visual labels are crowded or occluded; reference-lesson/default labels stay off. See `src/ui/SPEC.md` INV-71 for the cost, hysteresis and failure contract. `src/activity/physical-contour-travel.js` validates plain contours, precomputes cumulative MNI arc length, and samples positions by physical distance without importing Three.js. `src/activity/association-impulses.js` owns the renderer-independent seeded event engine, inhibition math, canonical endpoint mapping, and plain-data pool adapter. `src/activity/swm-vibration.js` owns bounded home/amplitude sampling and analytic zero-mean contour motion. `src/fibre-endpoint-filter.js` validates and indexes compact endpoint tuples, executes strict unordered queries with hemisphere masks, formats count/quality summaries, and writes stable filtered index/endpoint buffers (`writeFilteredFlatEndpointPositions`, `writeFilteredFlatLineIndices`, `writeComplementFlatLineIndices`; unused legacy `writeFiltered*` writers retired) without importing Three.js or the DOM. `src/activity/frame-time.js` adapts `THREE.Timer` to the render loop's first-frame-zero and 50 ms clamp contract. `src/ui/viewer-power.js` derives the renderer-independent observability/playback policy. `src/main.js` cancels scheduled frames and freezes model clocks while the document is hidden or the stage is fully offscreen, shifts in-progress transition clocks across suspension, and zeros the first resumed model delta without mutating requested playback. Visible paused/settled views draw only after resize, controls, state, inspection, or asset invalidation; active playback, authored transitions, damping/input, and auto-rotate retain continuous frames. The policy intentionally has no interaction-idle timeout because passive reading and assistive technology do not produce reliable activity signals. Three.js objects and the one MNI transform stay in `src/main.js` and `src/renderer/`; renderer-independent presentation, navigation, fidelity, workspace tokens, Atlas snapshots, orbit-camera math, and power policy live under `src/ui/`.

Every anatomical layer and overlay group is a child of `mniGroup` (in add order):

1. `brainGroup`
2. `anteriorGroup`
3. `markerGroup`
4. `visualOverlayGroup`
5. `labelGroup`
6. `dynamicLabelGroup`
7. `regionGroup`
8. `fibreGroup`
9. `tractGroup`
10. `swmGroup`
11. `cascadeBridgePoints`
12. `cascadeWavePoints`

`sceneFromMni`, assigned to `mniGroup`, is the only runtime coordinate transform. Cortical and region assets are MNI152NLin2009cAsym. Association tracts are verified ICBM 2009a Nonlinear Asymmetric; OR/SWM use the exact nonlinear ICBM152 2009a HCP FIB, with its asymmetric variant indicated by the release-companion T1 but not directly bound by a retained FIB build record. Nibabel decodes TrackVis voxel-mm vertices through voxel size, half-voxel offset, orientation, and voxel-to-RAS metadata into RAS+ world millimetres. Resampling retains that frame; no offline 2009a→2009c template warp exists. Do not add dataset-specific runtime transforms or fitting: any future geometric correction belongs in the offline asset pipeline. `TRACT_SPACE_PROVENANCE.md` records source hashes, effective affine semantics, recovered processing, correspondence, numeric methods, and residual unknowns.

Canonical visibility snapshots drive layer visibility (`lessonRendererVisibility`). `hemiState` combines with per-region and per-tract hemisphere state. One canonical v5 `fibreFilter` axis selects all contours, contours touching either endpoint set, contours with both endpoints in one set, or contours split between two sets across **all 157 Jülich-Brain v3.0.3 MPM regions** (314 bilateral labels; `entities: 158`, `candidateSets: 651`) plus `endpoint.unknown`/`endpoint.ambiguous`. Optional v5 fields add dual-tier display (`display: 'isolate' | 'highlight'` via `#fibre-filter-display`, `contextOpacity: 0..0.5` [default `0.14`], rendering non-matching visible fibres as dimmed shared-vertex `contextLines`) and compound/per-tract filtering (`combine: 'or' | 'and'`, `rules: [{ target, mode, setA, setB }]`, with `target`: `null`, `'layer.swm'`, or `tract.*`). The runtime index preserves source contour order and returns one mask used to rebuild association/SWM lines, shared-vertex `contextLines`, and endpoint caps and to limit association-event contour pools and SWM dots. Association activity Restart/reset reinitializes the seeded engine but reapplies the retained per-group masks before any event can choose a contour. Global hemisphere state participates in the same query; per-tract visibility remains its separate canonical axis. The render loop updates three distinct activity models:

- directed anterior and optic-radiation flow;
- seeded inhibited association-tract impulses, with direction sampled per event
  from explicit bilateral 50/50 metadata; and
- zero-mean short-range contour vibration.

Every directed contour uses a precomputed cumulative-distance profile. Anterior,
optic-radiation, and association dots travel at the common base rate of 40 MNI mm
per display second when the activity speed control is 70; the control scales display
time. The one proper `mniGroup` transform preserves these distances because it uses
uniform scale. Equal configured velocity therefore gives shorter contours lower
transit latency. The common rate and playback scaling are illustrative display
choices, not measured or universal axonal conduction velocity.

`public/data/tract_activity.json` separates association model provenance from
`tracts.json` + `tracts.bin` geometry. `createAssociationImpulseEngine().advanceTo()` produces
plain logical events on an absolute model clock; `updateAssociationEventPool`
handles deterministic visibility, cap, physical-length-dependent expiration, and
profile selection before `updateTractImpulses` uploads positions and colours.
Endpoint-only geometric heuristics orient A/B labels independently of source array
order. Equal channel counts keep JSON sampling density from becoming an
activity-rate claim.
Short-range contour vibration remains separate. Each selected dot's structural
amplitude is sampled with a home interval that keeps the complete sinusoid inside
contour margins, so `updateSwm` needs no asymmetric endpoint clipping; reduced
motion settles each dot at its fixed home. Filtering changes contour eligibility but
never event direction, rate parameters, or vibration semantics.

## Lesson glossary

Optional lesson-v2 `glossary` metadata selects stable records from bundled
`src/lesson/glossary.json` and/or defines local records. The strict generated schema
and `src/lesson/glossary.js` resolve bounded, collision-free, deeply frozen terms;
local same-ID replacements never mutate the global vocabulary. This is an explicit
additive metadata extension, not canonical scene state or persistence.
`markdownToViewModel` emits `glossaryTerm` data only for first eligible whole-word
matches, using a render-local ID set shared across displayed lesson fragments.
`bootstrap.js` alone owns inline buttons, accessible descriptions, hover/focus/touch
popup state, fixed-chrome-aware placement and dismissal. Definition text never
becomes HTML, Markdown or a network request. Source export and no-WebGL parity use
the existing paths. See lesson/UI SPECs and [author guidance](../skills/write-lesson.md#optional-inline-glossary).

## Lesson contract foundation

`src/lesson/` is a renderer-independent ESM subsystem governed by
[`src/lesson/SPEC.md`](../src/lesson/SPEC.md). Its parser orchestrator (`parse-lesson.js`) delegates to focused submodules (`yaml-locator.js`, `markdown-checks.js`, `visual-overlays.js`, `cue-parser.js`, and `demo-parser.js`) and shares derived fidelity aggregation (`fidelity.js`: `hasVisualOverlays`, `deriveFidelityIds`) across `explore-session.js`, `lesson-import.js`, `scene-projection.js`, and `lesson-presenter.js`. It parses Obsidian-style Markdown:
one leading YAML frontmatter block for metadata and top-level `atlas-scene`, `atlas-callout`, `atlas-cue`, and `atlas-demo` YAML
fences as the domain-specific content extensions,
then validates catalog references and normalizes every scene and cue to complete frozen
plain-data snapshots. Headings, lists, and ordinary code fences carry no runtime
semantics. Raw HTML, unsafe URLs, unknown IDs/actions/versions, and malformed fields
produce positioned diagnostics and no partial lesson.

`public/data/entities.json` maps stable prefixed domain IDs for the original 45-region teaching/filter boundary to current layer/region/tract renderer IDs and camera presets. `public/data/julich_regions.json` adds 112 source-bound region entities at catalog construction, while `atlasDefaultEntityIds` and endpoint selectors retain the original 45. `public/data/fibre_filter_presets.json` adds four strict authored endpoint queries over those region IDs plus explicit unknown/ambiguous selectors; the large generated endpoint tuple artifact remains renderer data. Its strict 51-record `inspectables` projection
covers the early visual starters (3 anterior landmarks, optic radiation, and LGN), all eight association bundles, 37 additional cortical region shells (the 19
that pass the approved bilateral endpoint-proximity screen plus 18 additional lesson-displayed regions), and short-range tractography contours (legacy SWM).
Selection-only landmark IDs inherit availability and fidelity from `pathway.anterior`
but do not enter canonical scene `entityIds` or visibility snapshots. Curated anatomy
copy, relationship evidence, and HTTPS citations live with those stable records; every
relationship requires direction, evidence class, method, status, confidence, summary,
and sources. Undirected tract→region records are authored once and `createLessonCatalog`
derives the reciprocal region view after rejecting duplicate/reversed pairs. Literature-
curated, displayed-dataset, and schematic-teaching links remain visibly distinct.
`public/data/fidelity.json` supplies separate geometry/activity disclosure records
reconciled with `SCIENTIFIC_TRACEABILITY.md`; a relationship cannot upgrade owner fidelity.
Pure commands create new snapshots without mutation. The lesson-source schema is v2, and the canonical snapshot schema is v5 (with strict tested upgrade from legacy v2, v3, and v4 Atlas snapshots at the storage boundary). `createRendererAdapter` defines the only snapshot-to-renderer port and requires explicit bindings for every state axis. `src/main.js#createLessonRendererAdapter` maps stable catalog records to layer/region/tract visibility, hemispheres, endpoint filtering, clipping, tissue, playback, emphasis, camera, visual, and control-policy state without simulating panel events.

`src/ui/anatomy-inspector.js` derives visible inspectable IDs from canonical owner
visibility and effective hemispheres, composes frozen cited detail models from
inspectable, optional lesson/scene `lessonNote` text (via `createPanelsController`'s
`getActiveEntityNote(id, ownerEntityId)` seam, null in Atlas/Explore), and fidelity
records, projects readable relationship evidence/method/status/confidence labels and
per-relationship sources, reduces hover/focus/touch/activation state, distinguishes
taps from drags, and normalizes exact-canvas pointer coordinates. It imports neither
DOM nor Three.js. Bootstrap renders equivalent semantic buttons and the short label,
leads the detail card with conditional **In this lesson** → **What it does**, and
groups **Shown here**, **What not to infer**, **Relationship evidence**, citations,
licenses, and review date inside a native collapsed-by-default
`<details class="anatomy-inspector-provenance">` disclosure (**Representation, limits
& sources**), owns wide/compact panel and focus behavior, and retains the same details
without WebGL. Lesson scene cards omit the legacy raw entity-list footer dump so
provenance and visible layer inventories stay inside **Model & sources** and the
inspector disclosure. Compact details inert the background and use their own page-lock owner;
wide details remain nonmodal. Canvas and DOM input feed the same reducer. The expanded
selection still follows canonical owner visibility. The searchable catalog additionally
lists hidden inspectables and canonical entities without curated details, explicitly disabled.
`createAnatomyCatalogViewModel` projects these records from the same catalog; optional entity
`atlasId` values reproduce the legacy region manifest's `area` identifiers for current entities and source IDs from the complete catalog for additions under drift tests.
Search is an in-memory substring match over existing text/IDs, not a second metadata source.
The renderer wrapper exposes `getInspectableGeometryIds` and `setAnatomyGeometryHandler`:
existing loader completion calls refresh geometry presence without polling, fetching, or
changing canonical state. Region/tract/layer presence requires both authored hemispheres;
this is not pixel visibility. Deferred, partial, and failed loads share an explicit pending/
unavailable label. Bootstrap preserves result focus, invoker, query, and list scroll across
load notifications. No filter, transform, or renderer adapter is added.

`src/ui/explore-session.js` derives complete immutable Atlas snapshots. Atlas Home restores the last validated global view or starts from the project-authored complete-atlas default; explicit **Reset Atlas** (or **Full reset** with the optional Atlas checkbox enabled) restores that default. Every command batch merges the latest rendered camera, applies an allowlisted command batch, and sends one complete snapshot through the same adapter. Inside `<dialog id="viewer-controls-dialog">`, one Quick controls layer owns the existing global hemisphere, fibre-preset/status, activity/speed, and fixed-view elements; one native **Full controls** disclosure contains the retained layer, custom-query, cutaway/tissue, camera, and reset elements. Selecting **Custom query** opens and focuses that same query UI. This is DOM organization only: every control still projects the one canonical snapshot and no duplicate toolbar or filter path exists. The same single `#viewer-console` serves temporary inline Lesson **Unlock 3D** without altering Atlas Home or saving to the lesson; leaving the scene or clicking Reset snaps back to the authored view. `src/ui/workspace-session.js` validates small query/history intents (`atlas` or `lesson` with `checkedLessonId`, `customLessonId`, or opaque `sessionKey`; retired `inspect` mode per [Issue #66](https://github.com/brain-atlas/brain-atlas.github.io/issues/66)), checked drawer records, persistent Atlas capture, and resumable lesson tokens without importing the DOM or Three.js. `src/ui/lesson-storage.js` owns the bounded origin-local `brain-atlas.custom-lessons` store (max 20 lessons, 2 MiB UTF-8 pre-parse cap, fail-closed `validateLessonImport()` on read/write, supporting shipped base lesson overrides and custom lessons with editable titles). Closing a lesson via `[×]` clears the active lesson slot and returns to base-case Atlas without wiping `brain-atlas.atlas-state` or deleting auto-saved lessons. Auto-rotate remains excluded; Atlas and unlocked Lesson scenes grant full orbit/zoom/pan and semantic camera controls.

`src/ui/atlas-storage.js` owns the origin-local `brain-atlas.atlas-state` record: exact envelope version 1, canonical snapshot v5 (with bounded upgrade helpers from legacy v2/v3/v4 Atlas shapes before normalization; malformed/mixed-version/unrecognized records are cleanly discarded and reset), a 128 Ki-code-unit pre-parse bound, strict current-catalog validation, Atlas-only instant visual/control policy, empty annotations/zero turntable, and finite bounded camera coordinates. Unknown or corrupted records are discarded rather than migrated by inference. Bootstrap reads before workspace preparation but never applies stored Atlas state to a checked lesson route. Global canonical edits and the renderer wrapper's `onCameraChange` callback schedule one 250 ms debounced save; hidden/pagehide and lesson-entry flush capture the actual rendered camera without reapplying state or restarting activity. Storage errors update local control-help text without entering renderer fallback. Initial restored cameras bypass default responsive fitting; reset uses authored default fitting once. The existing camera Reset remains distinct from global Reset Atlas, which is hidden in temporary lesson exploration. Only the global canonical snapshot persists: no source, resume/history state, temporary lesson branch, model clocks or queues. Same-origin tabs are last-successful-save, not live-synchronized; abrupt termination may lose pending edits. Storage does not cross browser profiles, schemes, hosts or ports (including changing standalone ports).

`src/ui/atlas-saved-views.js` reuses the exported `validateAtlasSnapshot` boundary for a separate `brain-atlas.saved-views` v1 envelope containing only `views: [{ name, snapshot }]`. Its pure immutable save/rename/delete operations enforce 20 entries, trimmed NFC names of 1–80 UTF-16 code units without control characters, lowercase-normalized uniqueness, exact envelope/entry fields, and a 1 MiB UTF-8 pre-parse/serialized limit. Reads discard invalid collections only at their own key; storage exceptions never reach renderer fallback. Bootstrap owns the native Saved views controls and inline deletion confirmation under Full controls. Both presentation and action guards require renderer-ready global Atlas; history restoration refreshes availability, and no-WebGL hides/disables actions. Save captures the actual rendered camera. Restore and global Reset share `applyGlobalAtlasSnapshot`: one adapter application, camera reset-pose update, panel/fidelity projection, and global autosave flush; only Reset requests responsive fitting. Named copies stay immutable during exploration and survive Reset/Exit. Failed writes retain session edits with an explicit warning that reload may recover older stored data. The collection uses last-successful-save across tabs without live synchronization; no lesson source, temporary branch, history, model clocks or queues enter it.

The checked-in `src/lessons/retina-to-v1.md` exercises that contract through one unnumbered topic entry view (`look` mode with slow turntable orbit and zero focus labels) and nine instructional scenes (`cutaway: 0`, progressive `atlas-cue` checkpoints, short focus labels, five interactive `atlas-demo` widgets — `receptive-field`, `eye-optics-8ch`, `retinotopic-v1-warp`, `cortical-column`, and `visual-field-lesion` — four inline SVG plates, 18 global glossary terms, and schematic markers/overlays/cascades) centered on eye/retina optics and retina-to-V1 processing, followed by extrastriate/ventral/dorsal scenes and an early-vision conclusion predicting clinical lesions. Final-scene transport is an explicit completion state: it announces **Lesson complete**, reviews the exact opening prediction through the same entry-scene navigation/controller path, or opens the persistent global Atlas workspace (**Go to Atlas →**). Resume navigation retains whether the lesson authored an entry view even when restored at a numbered scene. Generic local lessons label review as **Review opening**; no-WebGL completion keeps review but disables and labels Atlas exploration as unavailable. Explicit human content review removed its optional `status: draft` metadata; absence makes no machine-readable reviewed or published claim. `src/ui/lesson-presentation.js` still projects textual `[DRAFT]` identity for any lesson that explicitly carries the validated lifecycle marker, independently of scientific geometry/activity fidelity. Optional frontmatter `entryScene` names a complete authored scene that supplies the pre-scroll viewer state but is excluded from progress numbering by the same presentation model. `src/ui/scene-navigation.js` supplies directional hysteresis, entry-view restoration, and bounded explicit movement; `lesson-scene-controller.js` initializes from the live navigation index and active cue if reading advanced during renderer loading, then applies complete snapshots and transient Restart/Skip, reduced-motion, or workspace-resume variants. `camera-transition.js` rotates the current camera offset around the interpolated target with a quintic smootherstep spline and starts interrupted forward/back transitions from the current rendered pose. Reference scenes orbit their explicit authored targets under `sceneFromMni`: the title view centers the complete brain with shared V1/V2/V3 regions and endpoint-filtered SWM, cortical-stream views frame projected teaching geometry rather than the cortex/SWM envelope, and the LGN-dominant view keeps incoming context plus the LGN→optic-radiation→V1 visual sentence and its small LGN-filtered SWM subset in frame. Optic-radiation, V1, extrastriate, ventral, and dorsal scenes preserve their approved cameras while using global `L=true/R=false` filters plus hemisphere-matched midsagittal `cutaway: 0` clipping; the scene-frame center clip hides the inactive half of the one cortical shell while hemisphere filters remove right-side regions and fibres. The orbit therefore stays centered on the taught anatomy rather than drifting along an independently interpolated quaternion. `visibility-transition.js` keeps source and destination filters eligible as a union while changed entities cross-fade during the first half, then commits the destination set; reverse or interrupted fades begin at current rendered opacity. Material selection and visibility factors compose instead of overwriting one another, including meshes that finish loading after a snapshot is applied. Camera controls are suspended during the orbit; lesson ownership disables OrbitControls damping so residual input cannot move an authored endpoint. Non-Explore control policies map touch to vertical `#page-scroll` movement without camera manipulation, while `look` retains mouse/trackpad orbit. Live reduced-motion changes reapply the latest authored playback request. The reduced-motion stylesheet selectively disables smooth page travel while retaining brief non-spatial color, border, and background state feedback; renderer/controller policy remains responsible for settling continuous activity and spatial camera motion. The reference LGN camera uses an oblique pose away from the OrbitControls vertical-pole seam and remains compositionally distinct from the balanced optic-radiation scene. Its anterior, optic-radiation, and zero-mean SWM activity remain enabled after camera settlement. The V1-arrival scene keeps LGN, optic radiation, V1, endpoint-filtered SWM, ILF, and IFOF emphasized together so selection does not dim endpoint caps, active tracers, or the requested white-matter context. Camera-transition completion never changes the canonical playback request: normal entry and all eight playing scenes retain their expected anterior, optic-radiation, association-impulse, or SWM clocks after the camera settles; the conclusion returns to the opening anterior, optic-radiation, and filtered zero-mean SWM activity rather than restoring downstream association activity. Transparent schematic anterior ribbons do not write depth over their centerline activity sprites. The zero-initialized optic-radiation, association-impulse, and SWM point pools update positions in place and therefore disable automatic frustum culling rather than treating their initial bounds as authoritative. Skip intentionally applies the authored settled state, Pause freezes model time without claiming a settled scene, and reduced motion settles activity and disables Play. Development-only `window.__view.activity` names anterior and optic-radiation point sets and reports stable clock/state/endpoint diagnostics; the checked Firefox/Chromium animation-continuity test combines those diagnostics with changing settled-stage screenshots so live-but-depth-occluded or incorrectly culled activity cannot masquerade as visible motion, and production builds remove the hook. The topic entry, LGN, V1, shared-early, ventral, dorsal, and closing views activate endpoint-filtered SWM through ordinary canonical visibility/playback snapshots. V1 and Scenes 5–7 also show every named tract group with a nonzero match under the scene's query and hemisphere policy. The overview, LGN, V1, and shared-early views use strict custom `touches-any` queries; ventral and dorsal retain their audited presets. The same result masks named-tract geometry/caps, eligible association contours, SWM grain, and SWM dots. Their prose and fidelity records separate categorical unordered endpoint membership, the 50/50 long-tract activity assumption, low-confidence inspector proximity, and illustrative zero-mean SWM motion. Lesson-specific claim evidence and curriculum review live in `docs/lessons/retina-to-v1-validation.md`; `docs/SCIENTIFIC_TRACEABILITY.md` remains the runtime model/asset authority.

`src/lessons/library.json` is the repository-owned static library registry. `src/ui/lesson-library.js` validates exact registry fields, unique nonreserved IDs, matching Markdown sources, summaries, prose/media-license metadata, and review-record paths; it composes `validateLessonImport` rather than adding a parser. Bootstrap imports Markdown through Vite's raw glob, retains frozen candidate records in registry order, and derives drawer cards, candidate selection, and checked query/history IDs from those records. Vite's URL glob separately emits linked Markdown source assets; review/citation links open the repository record on GitHub, not an incomplete copy of its relative evidence links. Original prose and packaged media under `public/media/` use the existing AGPL-3.0-only terms. Registry membership and successful schema checks do not assert scientific approval, clear review limitations, or grant publication authority. `scripts/_lesson-cli-utils.mjs` shares strict symlink-safe catalog loading and CLI path utilities across `scripts/check-lessons.mjs`, single-pass `scripts/validate-lesson.mjs`, and `scripts/generate-author-pack.mjs`. `scripts/check-lessons.mjs` verifies filesystem sources, packaged media size/safety/symlink invariants, and nonempty license/review files using the same helper; `npm run check:lessons` runs it directly, and the Vite plugin runs it on development startup, relevant hot updates, and every ordinary/standalone build. Invalid sources retain filename and parser diagnostics. Fresh external-image-bearing routes return to Atlas for the drawer's host disclosure and explicit Start; Atlas preparation never creates declared image elements. The shipped registry contains Early Vision (`retina-to-v1`) and Face Recognition (`face-recognition`), both using zero external image hosts. Multi-entry/external-media browser coverage uses test-only intercepted fixtures.

`src/ui/lesson-import.js` composes the existing strict parser and presentation path for local sources up to 512 KiB. Validation returns frozen diagnostics or one frozen candidate with title, lifecycle, scene/image counts, and sorted external hosts (checking scene and mid-scene cue entities plus `fidelity.lesson-annotations` when schematic markers are declared and `fidelity.chronometric-cascade` when `cascade` waves are declared); it cannot activate content or make requests. The frozen candidate also retains the exact validated schema-v2 `source`. Explicit **Download lesson** writes that text as UTF-8 `<title-slug>.md` through a temporary Blob URL, without reconstructing YAML/prose from snapshots, fetching images, activating a lesson, or using browser storage. Bootstrap releases the URL after browser handoff and keeps source available with copy/retry guidance if download fails. Source edits, file-read starts and failures invalidate both Open and Download; download confirmation only reports a request, not successful saving. Manual contribution instructions preserve repository review and send no source in URLs. Source changes invalidate the candidate. Explicit **Open & save lesson** atomically activates presentation/navigation/controller state, derives an immutable runtime catalog that extends only the already-validated visual IDs, reuses the existing renderer and canvas, and only after activation persists the validated Markdown in `brain-atlas.custom-lessons` (`src/ui/lesson-storage.js`, opaque `custom-<hex>` IDs, non-destructive read-only quarantine, deferred safe `asset:` validation for reloads without storing image bytes). If storage is unavailable, full, or quarantined, it downgrades cleanly to a tab-only `?lesson=local` session that returns to Atlas on reload. `<dialog id="viewer-controls-dialog">` renders as a non-modal docked panel on wide screens (`> 700px`, matching `Model & sources` and `Inspect anatomy`) and as a modal bottom sheet on compact screens (`<= 700px`).

`src/bootstrap.js` converts validated Markdown and `schema: 2` constructs (frontmatter `objectives`, `[LO: X]` popover badges, `atlas-callout` glass cards, and `atlas-cue` scroll/click focus triggers) to allowlisted plain view models and DOM nodes with `createElement`/`textContent`; it never inserts author HTML. Interactive `atlas-demo` blocks are delegated to `src/app/demos-dom.js` (routing to per-kind DOM renderers under `src/app/demos/`) backed by pure zero-DOM/Three.js models under `src/ui/demos/` (all **9** CSP-safe kinds: `image-flip`, `composite-face`, `receptive-field`, `visual-field-lesion`, `methods-explorer`, `cortical-column`, `eye-optics-8ch`, `retinotopic-v1-warp`, and `gabor-filter`), with Expand/Zoom 2× mounting live interactive widgets inside `#visual-lightbox-demo-host` and restoring placeholder order and focus on close. Declared HTTPS or packaged repo `asset:` images render through shared `createDeclaredImage` (`src/app/markdown-dom.js`) as semantic DOM figures only after lesson activation (external HTTPS images load with `no-referrer`, and `asset:` images load locally under `media/`). The image element itself exists only while its validated visual is active; bootstrap assigns alt text, lazy decoding, no-referrer policy, load/error handlers, caption, credit, and optional source metadata before assigning `src`, removes the element on atlas/reset, and recreates it for explicit retry. Live chronometric stage readouts (`#stage-cascade`, with steady stage scrubber plus Play/Pause/Prev/Next controls driven by optional `cascade` `mode: loop | once | manual` and `trigger: auto | scroll | click`, `.is-cascade-active` active-stage pill highlighting, and no `"cycle reset"` flash), stage captions (`#stage-caption`), and entity color-keyed legends (`#stage-legend`) update from the active scene or cue snapshot, while inline and stage figures open in the modal `#visual-lightbox` (`Zoom 2×`) and `atlas-cue` clicks/storyboards (`trigger: scroll | click | both`, `group: <stableId>`, and `2..8` ordered `steps` inheriting the parent cue's merged directive) synchronize `#page-scroll` smoothly to the cue's activation threshold via `cueActivationLine` / `cueTargetScrollTop`. Inline prose entity refs (`[[entity:region.fg4|FG4]]` / `[[entity:region.fg4:R]]`, validated in intro/scenes/callouts and skipped in code blocks) drive transient 3D highlights and `lbl3d-transient` pills (plus optional `autoLabelProse: true | false`, up to 4 `priority: 1` pills), and optional `selection.secondary` expresses graded bilateral asymmetry alongside `selection.emphasized` on visible bilateral hemispheres without overriding visibility or hemisphere filters. All M2 authoring/UI fields (`entityNotes`, `autoLabelProse`, inline prose refs, cue `trigger`/`group`/`steps`, cascade `mode`/`trigger`, `selection.secondary`, and M4 `visualOverlays` — `labels[].anchorMni`, `surfacePatches`, and `streamlineHighlights`) remain strictly outside canonical snapshot v5. Under `src/main.js`, schematic anterior anatomy (`src/renderer/anterior-ribbons.js` fine multi-strand fibrous anterior ribbons weaving through a translucent saddle-shaped chiasm sheath plus sculpted `src/renderer/eye-anatomy.js` continuous sclera-and-cornea shell, biconvex Fresnel lens, and batched hairline optical rays and retinal nerve fibre fans, replacing thick flat tubes), schematic lesson annotations (`markerGroup` and `visualOverlayGroup`, alongside M3 `cascadeBridgePoints` / `cascadeWavePoints` directly on `mniGroup`: `locus`/`lesion` markers default to in-place halos/3D rings/pinpoints and opt into `surface: true` soft-edged cortical patches when `layer.cortex` is visible, plus tapered sulcal trough ribbons, sub-region surface patches [max 4 per region hemisphere] with optional facing-direction filter, and uncapped radial streamline-segment highlights via pure zero-Three.js/DOM `src/renderer/conformal-markers.js` and `src/renderer/streamline-highlight.js`, replacing faceted wireframe cages and solid inner spheres), and temporary dynamic focus labels (`dynamicLabelGroup`, supporting exact `anchorMni` pins within `[-250, 250]` mm) stay strictly parented under the single `mniGroup` transform alongside per-hemisphere `:L`/`:R` selection materials, anterior subpart emphasis, and pointer-yielding turntable orbit. Geometry and activity fidelity statuses come from `public/data/fidelity.json` and appear inside the persistent **Model & sources** disclosure rather than in duplicate canvas badges, stage rows, or the global header. Scene identity/progress remains in the stage header and transport. The wide disclosure is nonmodal. The compact lesson sheet inerts background/skip-link content, locks `#page-scroll`, cycles visible focusables, and resynchronizes focus/semantics when a breakpoint changes; close restores exact surface position and trigger focus. In Atlas, the same disclosure stays within the top-level workspace and follows visible entities, unioned with the originating scene's records for stage-local inspection. The separate cited anatomy inspector composes those fidelity records with curated anatomy explanations; it does not redefine provenance or add lesson-authored claims. Its wide panel is nonmodal, its external compact sheet contains focus while the app is inert, and close restores the exact semantic invoker or a connected stage fallback. Opening either detail surface closes the other without changing workspace history, camera, filters, playback, or the resumable lesson. The fixed static label layer retains its labels-off default; `retina-to-v1` and `face-recognition` keep entry overviews clean and show temporary scene-scoped dynamic focus labels inside numbered teaching scenes (`brain-atlas-zmq.20` responsive layout).

## Runtime reconciliation

Complete snapshots still validate and round-trip through the single adapter; completeness
is not a request to repeat every effect. The concrete renderer compares visibility,
hemisphere, cutaway, material, and selection inputs before updating their derived state.
Camera application still reconciles the actual OrbitControls pose. An instant application
also completes a pending visibility fade even when its destination IDs are unchanged.

Endpoint membership is recalculated only for changed query/global-hemisphere inputs.
Opacity samples apply visibility and material factors without rebuilding fibre buffers or
clearing association events. Late tract/SWM geometry consumes the retained result; each
tract's new children also inherit its own placeholder group's material factors. This is
one retained result, not a multi-query cache or another filter path.

The concrete `apply(snapshot, { restartActivity = false })` wrapper distinguishes ordinary
synchronization from authored scene activation/Restart. The controller requests replay
explicitly; unrelated Atlas edits, speed changes, and ordinary Pause/Play do not reset
model clocks. Settled/reduced-motion transitions retain their existing behavior. Panel
projection updates DOM only; controls derive edits from the canonical panel model.

Same-candidate Return, drawer Resume, and history restoration retain lesson DOM, adapter,
and controller inside the existing guarded activation transaction. Controller `restore`
accepts the token index and current motion preference together and applies one snapshot.
Replacement and Start over still activate afresh. Stage images remain governed by active
visual ownership rather than retained with the lesson tree.

Atlas Model & sources retains its native disclosure nodes while catalog, visible entity
IDs, and resolved fidelity IDs are unchanged; inspector hemisphere availability updates
independently. Hover picking consumes only the latest mouse position once per animation
frame. Leave, drag start/cancel, snapshot/handler replacement, and viewer suspension cancel
pending hover work; click/touch activation still picks synchronously.

`explore-reconciliation.spec.cjs` checks these update boundaries, late geometry, Skip,
retained resume/history/images, disclosure identity, and hover bursts. They establish
avoided work and preserved behavior, not a measured frame-rate or battery improvement.

## Data loading and build

After the WebGL gate, the renderer eagerly loads the cortical GLB, optic-radiation binary-backed manifest (`or_fibres.json` + `or_fibres.bin`), compact endpoint tuples, 45-region teaching manifest, complete 157-region Jülich catalog, and the 1.4 kB checked geometry-free association metadata projection. Renderer readiness resolves after region and projected tract metadata bind; a manifest or renderer failure returns the page to readable lesson fallback. `src/lesson/catalog.js` validates and merges the 112 additions into canonical entity state while retaining the legacy 45 as Atlas defaults (`public/data/fibre_endpoints.json` classifies endpoints against **all 157 Jülich-Brain v3.0.3 MPM regions**, 314 bilateral labels, while the 112 optional region meshes remain deferred until requested). Search/group projection in `src/ui/region-catalog.js` covers source name, atlas ID, and licensed hierarchy paths without geometry access; source-root groups expose no bulk-enable action. The first canonical visibility snapshot then starts the indexed default region GLB bundle (`regions_default.glb`, 90 meshes) or individual optional bilateral region GLB pairs (`regions/*.glb`, 224 meshes), the independently packaged SWM binary-backed manifest (`swm_fibres.json` + `swm_fibres.bin`) when visible, and the association binary-backed geometry/activity payload (`tracts.json` + `tracts.bin` + `tract_activity.json`) when any named tract becomes visible. Runtime loading verifies the geometry's identity/order/color/group/point-count fields against the checked projection before binding it. A direct checked lesson therefore starts with LGN, V1, V2, V3v, V3d, and SWM because the opening snapshot uses the shared-early endpoint query, while its tract-hidden opening scenes avoid association transfer, parsing, and geometry construction. The first tract-bearing scene loads that payload once. Without a saved view, Atlas Home requests the established 45 bilateral pairs, tracts, and SWM; the other 112 pairs remain hidden until explicit activation. A restored global view instead requests its saved visible entities. [`PERFORMANCE.md`](PERFORMANCE.md) records production-profile evidence and device limits.

Offline tools must produce web-sized assets placed in a shared MNI/ICBM RAS-millimetre world frame (without template warping); runtime fitting and heavy data processing do not belong in the viewer. `tools/map_tract_regions.py` supports both the historical pre-packing inline-JSON/`.obj` inputs (whose hashes remain frozen in `docs/data/tract_region_mapping.json`) and current packed `.bin`/`.glb` runtime bundles (`tracts.json` + `tracts.bin`, `regions_default.glb`), checking the scientific payload in `--check` mode while explicitly distinguishing the pre-packing vs packed input boundary. The browser does not fetch that evidence file: regression tests bind its robust relationship set to the strict entity catalog. `SCIENTIFIC_TRACEABILITY.md` records each asset's geometry and model provenance, while `docs/lessons/*-validation.md` records lesson teaching claims and review. `TRACT_REGION_MAPPING.md` owns relationship derivation and interpretation limits; `TRACT_SPACE_PROVENANCE.md` owns fibre source space, conversion history, and replay limits.

`tools/assets/` is the offline anatomical-build boundary. Its schema-validated manifest binds source, intermediate, tool, environment, coordinate, output, rights, and limitation records. A pinned Python 3.13 environment generates cortex, region, association, and fibre-endpoint assets and prepares or post-processes OR/SWM data only in explicit empty output roots; it never downloads implicitly, writes into `public/`, or launches DSI Studio. The region builder parses the exact Jülich MPM plus licensed XML/hierarchy sources, preserves duplicate hierarchy occurrences and six unresolved identities, emits the unchanged legacy manifest plus complete catalog, and verifies 314 meshes. The endpoint builder remains pinned to historical region/entity inputs, not the current presentation catalog, and emits exact preset/quality audits; the raw NIfTI is not retained. The printer emits a hash-checking v2 shell wrapper for human execution, and the verifier applies frozen TrackVis equality classes. Current OR/SWM JSON remains byte-exact only from recovered intermediates because accepted legacy DSI replays produced class 4 OR and class 3 SWM results. Exact-scope decision `brain-atlas-3ct` permits pipeline closeout without promoting either class or authorizing replacement; source/build-bound deterministic retracking remains separate work.

Declarative JSON schemas in `src/lesson/schema-definitions.js` are evaluated directly at runtime by the CSP-safe recursive interpreter in `src/lesson/schema-validator.js`. This preserves the script/connect CSP without JS `eval`/`new Function`, `blob:` scripts, arbitrary fetches, or generated Ajv boilerplate (`'wasm-unsafe-eval'` permits WebAssembly compilation only, and `connect-src` allows only `'self'` and the pinned read-only model mirror `https://d1cnhgeb5miioy.cloudfront.net`). The image policy intentionally permits HTTPS sources only for validated declared lesson images; external hosts are disclosed before activation and requests use no referrer.

## Opt-in local browser-LLM assistant boundary

`src/ui/assistant-panel.js` and `src/llm/` provide an optional, zero-persistence
local AI Assistant drawer (`#assistant-drawer`) wired from `src/bootstrap.js`:

- **Two-stage lazy loading, session controller, capability probing & non-modal UI:** `src/bootstrap.js` dynamically imports `src/ui/assistant-panel.js` and `src/llm/atlas-grounding.js` (and transitively `src/llm/assistant-session.js`, `src/llm/slide-builder.js`, `src/llm/lesson-planner.js`, and `src/llm/lesson-composer.js`) only on first click of `#assistant-trigger` OR opening the inline Edit-mode composer (`button[data-slide-action="edit"|"insert"]` inside each slide's `.scene-edit-footer`) so zero `src/llm/*` or assistant-drawer code ships in the initial `index` chunk (cancelling the pending drawer open on second click, Escape, workspace switch, or when another panel or modal dialog opens while loading). `src/llm/lesson-composer.js` is shared across two lazy chunks: `src/ui/lesson-runtime.js` (loaded when the Lessons drawer or a lesson route opens, for lesson title updates) and `src/ui/assistant-panel.js`. First open performs same-origin dynamic JS chunk imports only; zero `src/llm/runtime.js`, WASM, or CloudFront requests occur before the explicit user opt-in (submitting a prompt or clicking a control inside gear-toggled **Model & storage settings**). `src/ui/assistant-panel.js` opens as a non-modal docked side panel (bottom sheet on compact viewports) leaving the 3D stage crisp and interactive, delegates transactional lifecycle and immutable submission tokens to zero-DOM/zero-storage `src/llm/assistant-session.js` (with multi-slide transactional execution in `src/llm/slide-builder.js`, sharing `src/llm/capabilities.js` and `src/llm/abort.js`), runs zero-network read-only upfront capability probing (`probeLlmCapabilities()` and per-model bounded `probeOpfsCachedModels()`), recommends a model/device profile and multi-step fallback chain via `recommendAssistantProfile()` / `buildAssistantFallbackChain()` (`src/llm/catalog.js`), falls back cleanly to zero-download deterministic grounding (`src/llm/deterministic-assistant.js`) when local weights cannot run, compiles/revises auto-saved (or tab-only fallback) Schema v2 `[DRAFT]` lessons deterministically via pure `src/llm/lesson-composer.js` (importing only `../lesson/fidelity.js` and `../shared/utils.js`, never raw YAML from small models, always gated fail-closed by `validateLessonImport()` with version-checked incremental saves, storage-only cleanup on superseded/forced Stop, and 1-step atomic Undo), shares the pure memory-only `src/ui/footer-disclosure.js` controller across the drawer and inline composer/working banner (focus-safe 10 s auto-collapse, zero cookies/storage keys, resetting per model and during automatic fallback, hidden when the selected model is loaded, completely cached in OPFS, or in instant mode), moves status and advanced options into `#assistant-settings` toggled solely by the header gear icon, provides a single Atlas input (`Create lesson`) directly into symmetric Lesson **Edit mode** (with **Edit lesson** shown inside the drawer during Read mode), and has zero static imports of `src/llm/runtime.js`, `src/llm/blood-core/`, `@wllama/wllama`, or `@wllama/wllama-compat`.
- **Same-origin WASM & mirror pin:** `src/llm/runtime.js` remains the sole
  static importer of `@wllama/wllama` (pinned to exact version `"4.1.0"`),
  `@wllama/wllama-compat` (pinned to exact version `"4.1.0"`, lazy-fetched only
  on Safari/iOS or browsers missing JSPI/relaxed SIMD), and the vendored
  freestanding Blood WASM core (`src/llm/blood-core/`, adapted from
  `browser-llm-wasm@a0b2015` with 3 pure-JS `env.bllm_host_*` imports for
  RegExp/URL, used lazily for 3-way shard URL parity and pre-load local GGUF
  header inspection), and
  coordinates resource-owned submodules (`src/llm/model-source.js`,
  `src/llm/model-cache.js`, `src/llm/inference-session.js`). It bundles
  `wllama.wasm`, `@wllama/wllama-compat/wasm/wllama.wasm`, and
  `browser_llm_core.wasm` same-origin, configures
  `wllama.setCompat({ wasm: DEFAULT_COMPAT_WASM_URL })` (never CDN compat), and
  rejects custom `wasmUrl`, `compatWasmUrl`, or `bloodWasmUrl` overrides. Mirror URLs
  are restricted to `MODELS_ORIGIN` (`https://d1cnhgeb5miioy.cloudfront.net`)
  with zero Hugging Face fallback; `localModelBlobs` loads local `.gguf` files
  with zero external weight requests (same-origin runtime JS/WASM still loads
  locally).
- **Integrity & scoped OPFS storage:** `src/llm/integrity.js` verifies capped
  `manifest.json` (`<= 65,536` B) SHA-256 plus every shard's byte length, `GGUF`
  magic header, and SHA-256 digest on plain detached `Blob` slices (stripping
  Wllama's OPFS `WeakMap` path association) before `wllama.loadModel`.
  `getCacheSummary()` and `clearCache()` (implemented via `src/llm/model-cache.js`)
  are scoped to known mirror shard keys and metadata (`__metadata__` /
  `__metadata____partial__`), preserving unrelated `cache/` entries and cleaning
  known orphan metadata.
- **Grounded intent compiler & fail-closed command agent:** `src/llm/atlas-grounding.js`,
  `src/llm/scene-projection.js`, and `src/llm/view-intent.js` provide canonical
  atlas grounding, typed `ViewIntent` request-scoped GBNF grammar, deterministic
  compilation into the strict 10-command allowlist, and postcondition
  verification before applying. `src/llm/atlas-assistant.js` wraps
  `src/llm/command-agent.js` with that allowlist (`camera.set`,
  `visibility.set`, `hemispheres.set-global`, `hemispheres.set-entity`,
  `fibre-filter.set`, `cutaway.set`, `material.set`, `playback.set`,
  `selection.set`, `turntable.set`), explicitly banning `scene.replace`,
  `visual.set`, `controls.set`, and `annotations.set`. Every batch is dry-run
  through `applySceneCommands` before applying; Undo history is bounded and
  memory-only.
- **Grounded explainer & disclosure:** `src/llm/explainer.js` builds compact
  read-only state/fidelity summaries via `src/llm/scene-projection.js` and
  `src/lesson/fidelity.js`, streaming plain-text explanations permanently headed
  by **`AI-generated · may contain mistakes · unreviewed`**
  (`AI_DISCLOSURE_LABEL`). All drawer DOM uses `createElement`/`textContent`
  (zero `innerHTML`).
- **Ephemeral vs. saved data & WebGL coexistence:** raw prompts, conversation
  threads, model selections, footer dismissal state, and Undo history never
  enter `localStorage` or `sessionStorage`; created or edited validated `[DRAFT]`
  lesson Markdown (including sanitized grounded prose) auto-saves in
  `brain-atlas.custom-lessons`. `webglcontextlost` calls
  `unloadForContextLoss()` immediately to tear down active or initializing
  Wllama workers.

### Wllama `4.1.0` upgrade checklist

`@wllama/wllama` is pinned to exact `"4.1.0"` because `src/llm/runtime.js`
integrates with these internal Wllama members:

1. `wllama.getWorkerResources` — wrapped before `loadModel` to abort before
   worker creation / WASM fetch if cancelled during `prepareBlobs()`.
2. `inst.proxy` — inspected by `hasLiveWllamaResource()` during teardown guards.
3. `manager.cacheManager.download` — wrapped to track in-flight shard downloads
   and abort sibling requests on internal download failure.
4. `manager.cacheManager.sb` — accessed (`list`/`delete`) by
   `cleanupKnownRawKeys()` to remove known orphan metadata entries without
   wiping unrelated OPFS `cache/` files.
5. `manager.cacheManager.getNameFromURL` — used to scope cache summaries and
   deletes strictly to known mirror shard payload/metadata keys.

Before changing the `"4.1.0"` pin (for both `@wllama/wllama` and
`@wllama/wllama-compat`), verify each member's contract, confirm
`wllama.setCompat({ wasm: DEFAULT_COMPAT_WASM_URL })` still keeps compat WASM
strictly same-origin with zero CDN fetches, confirm `LICENCE` matches
`THIRD_PARTY_NOTICES.md`, and re-run `npm test` (including `test/llm-*.test.js`)
plus CSP/E2E checks.

Vite uses native Rolldown `codeSplitting.groups` to keep Three.js and its addons in
a deliberate cacheable `three` chunk. The 650 kB warning threshold sits just above
that known dependency; it is a regression signal, not a claim that chunking reduces
total bytes or first-render cost.

## Architecture review

The current design uses deep, single-owner modules without unnecessary service, state-management, or component layers. Extract modules only when a subsystem gains an independent interface or testable lifecycle; the M0–M4 structural refactor consolidated shared utilities (`src/shared/utils.js`), deep AI View grounding/runtime submodules (`src/llm/*`), single derived-fidelity and lesson/workspace presentation boundaries (`src/lesson/fidelity.js`, `src/app/lesson-presenter.js`, `src/app/workspace-controller.js`, per-kind `src/app/demos/*`), focused renderer owners (`src/renderer/{material-controller,lesson-material-bindings,visibility-registry,fibre-layer,asset-loader,camera-controller}.js`), lesson parser submodules (`src/lesson/{yaml-locator,markdown-checks,visual-overlays,cue-parser,demo-parser}.js`), and shared CLI utilities (`scripts/_lesson-cli-utils.mjs`) while preserving one scene, one transform, and DEV-only diagnostics.

### Applied simplifications

- Removed an unused 13 MB legacy cortical model from the public asset tree.
- Removed unused JavaScript symbols and retired dead `writeFiltered*` line writers in `src/fibre-endpoint-filter.js` and legacy `scene-state.js` helper re-exports.
- Reused caller-owned typed arrays for fibre interpolation instead of allocating a temporary array for every animated dot on every frame.
- Marked frequently updated GPU attributes as dynamic.
- Deferred optional bilateral region GLB pairs and binary-backed SWM/association payloads until canonical visibility first requests them.
- Packed the 90 default region meshes into `public/data/regions_default.glb`, the 224 optional region meshes into `public/data/regions/*.glb`, and fibre coordinates/metrics into lossless little-endian `Int16`/`Uint16` `.bin` buffers (`or_fibres.bin`, `tracts.bin`, `swm_fibres.bin`) via `scripts/pack-binary-assets.mjs`.
- Moved short-range contour vibration into a GPU vertex shader driven by a `1024×118` RGBA32F `DataTexture` and a dynamic `Uint16` index buffer (`src/renderer/fibre-activity.js`), preserving the undirected representation and analytically zero-mean waveform (`src/activity/swm-vibration.js`).
- Switched association and SWM endpoint filtering to indexed `LineSegments` draw-range updates instead of regenerating line vertex buffers.
- Added a bounded 16-entry hidden-optional-region LRU GPU disposal cache and explicit `webglcontextlost`/`webglcontextrestored` handling.
- Replaced unconditional rendering with observability-aware suspension and event-driven paused/settled redraws while preserving requested playback.
- Eliminated duplicate lesson parsing in `scripts/validate-lesson.mjs` and unified CLI catalog/symlink helpers in `scripts/_lesson-cli-utils.mjs`.

### High-value future opportunities

Future structural work should be scoped through a GitHub Issue/PR and a durable plan in `docs/plans/` (see [`docs/plans/2026-12-22-deep-module-structural-refactor-plan.md`](plans/2026-12-22-deep-module-structural-refactor-plan.md) for the completed M0–M4 deep-module refactor). Further splits of `src/main.js` or `src/bootstrap.js` should wait for a concrete lifecycle or testability seam.

### Findings not adopted

- A runtime asset manifest would not simplify loading: manifests already exist where metadata is needed, and independent top-level fetches correctly run in parallel.
- Event delegation would save little for the small retained panel and would make its explicit stable-control bindings less clear.
- Splitting the existing Three.js vendor group further would add requests without reducing total dependency bytes; do so only after measured loading evidence.
