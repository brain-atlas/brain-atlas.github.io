# Lesson Presentation Models

## Purpose

`src/ui/` contains renderer-independent presentation and interaction models used by
`src/bootstrap.js` to turn a validated lesson into a responsive reading experience.
It owns semantic Markdown view data, scene-navigation hysteresis, fidelity aggregation,
scene-controller state, camera-transition math, pure lesson-scroll-surface math, and canonical Atlas/workspace snapshots. It does not own the DOM, Three.js,
scientific catalogs, authored lesson state, or anatomical coordinates.

## Core Mechanism

1. `parseLesson` and `createLessonCatalog` establish trusted frozen input under
   `src/lesson/SPEC.md`.
2. `markdownToViewModel` converts validated Markdown into an allowlisted frozen plain
   tree. `src/bootstrap.js` creates elements and inserts text; author content never
   becomes an HTML string.
3. `createLessonPresentation` separates an optional authored entry scene from numbered
   instructional scenes and projects explicit lifecycle `status` plus its visible label
   without parsing the title or prose. `createSceneNavigationState`, `updateSceneFromScroll`, and
   `moveScene` use index `-1` only for that pre-scroll entry view, then apply directional
   hysteresis and bounded explicit movement across numbered scenes.
4. `createLessonSceneController` waits for renderer readiness, initializes from the
   current navigation index if reading advanced during renderer loading, applies complete
   authored entry/scene snapshots through one adapter, and derives transient
   reduced-motion/Restart/Skip variants without mutating the lesson.
5. `createFidelityViewModel` resolves only curated fidelity records and keeps geometry
   and activity statuses separate.
6. `createCameraTransition` samples either a linear pose or an orbit path with a quintic smootherstep spline, giving velocity and acceleration zero endpoints. Lesson camera bindings use the orbit path so the current camera offset rotates around the interpolated target; interrupted forward/back motion begins at the current pose.
7. `createVisibilityTransition` keeps the source/destination filter union logically eligible during the first half of a scene transition while cross-fading changed entities; at halfway, only the destination set remains. `src/main.js` preserves each outgoing layer's prior fibre-filter mask through `pendingDeferredFibreFilter` while fading out so visibility transitions do not flash unfiltered fibres. Interruption begins from current rendered opacity.
8. Scroll-surface helpers translate viewport rectangles into the one explicit lesson surface's coordinate system and identify only those standard page-scroll keys that need bridging from the fixed shell. They do not read the DOM or schedule scrolling.
9. `validateLessonImport` bounds untrusted local source, composes the same strict parser and presentation path used by checked-in content, and returns either frozen diagnostics or a frozen candidate plus a host-disclosing preview. It never activates a lesson or reads a file. `createLessonRuntimeCatalog` immutably extends only the base visual-ID allowlist so a validated imported snapshot can pass the same renderer-adapter boundary.
10. Explore helpers derive either a scene snapshot with the actual rendered camera (used for inline Lesson **Unlock 3D**) or the complete-atlas default, apply allowlisted command batches only after synchronizing that camera, project truthful panel state by stable entity ID inside `<dialog id="viewer-controls-dialog">`, include the canonical endpoint-filter query plus catalog presets/selectors, and resolve fidelity records from visible entities plus approved context records.
11. Workspace helpers project checked/custom drawer records, validate static-safe 2-mode (`atlas` / `lesson`, retiring `inspect` per [Issue #66](https://github.com/brain-atlas/brain-atlas.github.io/issues/66)) query/history intent (supporting `checkedLessonId`, `customLessonId`, and opaque `sessionKey`), synchronize persistent Atlas cameras, and create complete lesson-resume tokens. `lesson-storage.js` persists validated Schema v2 base overrides and custom lessons in `brain-atlas.custom-lessons` (max 20 entries, 2 MiB UTF-8 pre-parse cap, fail-closed `validateLessonImport()` on read/write). Bootstrap alone owns candidate/asset maps, History API effects, DOM moves, transition epochs, `[×]` close-to-base, and Full Reset (`#full-reset-dialog`).
12. Anatomy-inspector helpers filter strict inspectables through canonical owner visibility/hemispheres, compose anatomy explanations with owner fidelity, reduce input-equivalent transient selection state, reject drags as taps, and normalize exact canvas coordinates without importing Three.js or the DOM.
13. Viewer-power helpers derive automatic suspension and continuous-frame eligibility from document/stage observability, requested playback, settled state, and reduced motion. They deliberately accept no interaction-idle timer. `src/main.js` alone owns DOM observers, frame invalidation, transition-clock shifting, and renderer/model execution.
14. `assistant-panel.js` (dynamically imported alongside `src/llm/view-commands.js` by `src/bootstrap.js` on first `#assistant-trigger` click, keeping all `src/llm/*` out of the initial `index` bundle) manages the slim non-modal docked `#assistant-drawer` side panel (peek/expanded bottom sheet on compact viewports via `#assistant-sheet-expand`) backed by zero-DOM/zero-storage `src/llm/assistant-session.js` (plus `src/llm/{catalog,view-commands,explainer,draft-lesson}.js` and lazy `src/llm/runtime.js`), with text-only DOM, zero cookies and zero AI chat/prompt/Undo persistence, permanent `AI-generated · may contain mistakes · unreviewed` disclosure above responses, deterministic single-pass view commands gated by the 10-command allowlist + `applySceneCommands` dry-run (never asking the 1.7B model to emit 3D commands), single-model Apache-2.0 CPU runtime (`qwen3-1.7b`, same-origin Wllama + compat WASM, pinned CloudFront mirror with capped manifest & detached-Blob SHA-256/GGUF verification), atomic in-memory 1–3 slide Schema v2 `[DRAFT]` lesson compilation (`openDraftLesson()` called once on completion, single Undo checkpoint, zero placeholders or inline per-slide edit composers), gear-only `#assistant-settings` (Load/Unload/Clear cache + license links), and immediate `unloadForContextLoss()` on WebGL context loss.

**Key files:**

- `src/shared/utils.js` — shared zero-dependency structural utilities (`deepFreeze`, `isPlainObject`, `exactKeys`, `compareCodeUnit`, `splitEntityHemiRef`).
- `src/lesson/fidelity.js` — single derived-fidelity owner (`hasVisualOverlays`, `deriveFidelityIds`) consumed by `explore-session.js`, `lesson-import.js`, `explainer.js`, and `lesson-presenter.js`.
- `lesson-presentation.js` — entry-view and numbered-scene projection.
- `scene-navigation.js` — pure entry restoration, directional hysteresis, and Previous/Next state.
- `lesson-scene-controller.js` — entry/scene readiness, activation, Restart/Skip, reduced motion, and shared `resolveCueTarget(scene, cueId, stepId)`.
- `camera-transition.js` — deterministic easing and pivot-preserving orbit sampling.
- `display-transition.js` — deterministic quintic smoothing for cutaway, tissue opacity, markers, and selection emphasis factors.
- `visibility-transition.js` — deterministic filter-union and opacity cross-fade sampling.
- `scroll-surface.js` — pure surface-relative coordinates, cue activation thresholds, and fixed-shell keyboard intent.
- `lesson-library.js` — strict repository-owned library metadata, source matching, and frozen candidates via the shared import contract; filesystem evidence checks and single-pass CLI validation live in `scripts/check-lessons.mjs` and `scripts/validate-lesson.mjs` sharing `scripts/_lesson-cli-utils.mjs`.
- `lesson-import.js` — bounded all-or-nothing local-source validation, preview metadata, and lesson-scoped renderer catalog derivation.
- `explore-session.js` — canonical scene/global Atlas snapshots, camera-first command batching, panel projection, and fidelity aggregation (via `src/lesson/fidelity.js`).
- `workspace-session.js` — checked/custom drawer records, 2-mode (`atlas` / `lesson`) query/history validation (`customLessonId`, no `inspect` mode), Atlas capture, and lesson resume tokens.
- `lesson-storage.js` — bounded origin-local `brain-atlas.custom-lessons` store (max 20 lessons, 2 MiB UTF-8 pre-parse cap, fail-closed `validateLessonImport()` on read/write) for shipped base overrides and custom lessons.
- `atlas-storage.js` — strict shared Atlas snapshot validation and last-view storage.
- `atlas-saved-views.js` — bounded immutable named global views and separate local collection storage.
- `assistant-panel.js` — accessible opt-in local browser-LLM drawer UI backed by transactional `src/llm/assistant-session.js` (zero static runtime imports, text-only DOM, zero AI persistence).
- `markdown-view-model.js` — allowlisted semantic Markdown plain data.
- `fidelity-view-model.js` — scene fidelity status/detail projection.
- `anatomy-inspector.js` — inspectable availability/detail projection, modality state, tap threshold, exact-canvas NDC, and nearest-hit choice.
- `viewer-power.js` — pure observability/playback power policy and continuous-frame decision.
- `label-layout.js` — bounded screen-space annotation placement; no anatomical transform, DOM or Three.js.
- `chronometric-cascade.js` — pure slowed (`10×`) Gaussian stage-timing wave sampler, steady scrubber/control state without `"cycle reset"` flashes, and compact readout formatter; no DOM or Three.js.
- `src/renderer/material-controller.js` & `src/renderer/lesson-material-bindings.js` — independent renderer material axes (`selection`, `visibility`, `inspection` with `picker`/`labelHover`/`prose` composed by `max`, and `cascade`) and per-axis eased display transitions.
- `src/renderer/visibility-registry.js` — effective hemisphere visibility, non-empty `drawRange` checks (`hasDrawableGeometry` / `objectIsRendered`), and entity/label/inspectable resolution.
- `src/renderer/fibre-layer.js` & `src/renderer/asset-loader.js` — atomic prepare-then-publish builders and loaders with rollback/disposal on failure (preserving the right OR mirror exception and strictly zero-mean SWM).
- `src/renderer/camera-controller.js` — `createSceneFromMniMatrix()`, `OrbitControls` + `bindOrbitUserCameraEdit`, camera/turntable transitions, and `isCascadeAdvancing`.
- `src/renderer/anchor-snap.js` — renderer-side nearest-vertex mesh surface snapping for concave/curved region label anchors under the single `mniGroup` transform.
- `src/renderer/wavefront.js` — renderer-side continuous traveling-dot cascade wavefront (`cascadeBridgePoints`, `cascadeWavePoints`, `bridgeTransits`, `regionWaves`) under `fidelity.chronometric-cascade`; keeps `layer.swm` strictly in-place zero-mean (temporal envelope only) and Atlas / non-cascade association impulses 50/50.
- `src/renderer/anterior-ribbons.js` — renderer-side fine multi-strand fibrous anterior ribbons weaving through a translucent saddle-shaped chiasm sheath under `mniGroup`, replacing thick flat tubes.
- `src/renderer/conformal-markers.js` — pure (zero Three.js/DOM imports) CSR surface graph, bounded geodesic patch math (~1.68× nominal radius extent, opt-in `surface: true` for `locus`/`lesion` markers, gated on `layer.cortex`), facing-direction filter for sub-region surface patches, tapered sulcal trough ribbons, and order-independent polyline means.
- `src/renderer/streamline-highlight.js` — pure (zero Three.js/DOM imports) uncapped local radial neighborhood selection (with deterministic two-pass uniform striding if a finite cap is passed and smooth zero taper at `radiusMm`) for streamline-segment `highlight | disconnection` overlays along displayed template streamlines.
- `demos/*` — pure (zero DOM/Three.js imports) multi-scale `atlas-demo` widget models (`receptive-field.js`, `visual-field-lesion.js`, `methods-explorer.js`, `cortical-column.js`, `eye-optics-8ch.js`, `retinotopic-v1-warp.js`, `gabor-filter.js`), geometry/layout math, and shared SVG encoding palette (`palette.js`).
- `src/app/demos-dom.js` & `src/app/demos/*` — safe per-kind DOM/SVG renderers for all 9 CSP-safe `atlas-demo` kinds (using `createElement`/`createElementNS`/`textContent` only) and interactive demo lightbox host integration (`#visual-lightbox-demo-host`).
- `src/app/lesson-presenter.js`, `src/app/workspace-controller.js`, & `src/app/markdown-dom.js` — extracted lesson presenter, transactional `commitAtlasView` workspace state machine, and shared `createDeclaredImage` (`no-referrer`) helper.
- `region-catalog.js` — frozen Jülich discovery groups and source-name/atlas-ID/hierarchy search; no visibility or geometry effects.
- `src/bootstrap.js` — DOM entry point, WebGL gate, focus, scrolling, responsive disclosure.
- `src/main.js#createLessonRendererAdapter` — the only concrete Three.js consumer.

## Public Interface

| Export | Used by | Contract |
|---|---|---|
| `createLessonPresentation(lesson)` | bootstrap/tests | Separates a validated optional entry scene from at least one numbered instructional scene and exposes `status` plus `[DRAFT]` label data. |
| `createSceneNavigationState(count, initial?)` | bootstrap/tests | Frozen state with one bounded numbered index, or `-1` only when initialized with an entry view. |
| `updateSceneFromScroll(state, metrics)` | bootstrap/tests | Applies forward/back thresholds and hysteresis; records scroll direction without restarting unchanged scenes. |
| `moveScene(state, delta)` | bootstrap/tests | Accepts only `-1`/`1`; clamps at lesson bounds and returns the same object at a boundary. |
| `createLessonSceneController(options)` | bootstrap/tests | Applies complete snapshots only after readiness; exposes frozen state and explicit activate/restart/skip/motion-preference methods. Initial activation, navigation, and Restart pass transient `{ restartActivity: true }` through the existing concrete adapter; synchronization does not. `restore(snapshot, { activeIndex?, reducedMotion?, reason? })` restores token position and current motion preference in one application without replacing the controller. |
| `createCameraTransition(options)` | main/tests | Copies/freeze poses and timing; supports `linear` or `orbit` paths. |
| `sampleCameraTransition(transition, time)` | main/tests | Returns deterministic position, target, progress, and completion with no scheduler or renderer dependency. |
| `createDisplayTransition(options)` / `sampleDisplayTransition(transition, time)` | main/tests | Smoothly interpolates `cutawayPosition`, `tissueOpacity`, `markerOpacity`, and `selectionFactors` using quintic easing and reduced-motion shortcuts. |
| `createVisibilityTransition(options)` | main/tests | Freezes current entity opacities, destination IDs, and timing for a first-half cross-fade. |
| `sampleVisibilityTransition(transition, time)` | main/tests | Returns destination/union eligibility and per-entity opacity; completion occurs at transition halfway. |
| `relativeAnchorTops(tops, surfaceTop)` | bootstrap/tests | Converts viewport-relative scene-anchor rectangles into the explicit scroll surface's viewport coordinates. |
| `targetScrollTop(metrics)` / `cueActivationLine(metrics)` / `cueTargetScrollTop(metrics)` | bootstrap/tests | Computes clamped explicit-navigation and cue-click scroll destinations aligned with the scroll cue-activation line. |
| `pageScrollKeyAction(input)` | bootstrap/tests | Bridges standard page-scroll intent only from fixed-shell/page context; yields to native scroll contexts, controls, modifiers, and modals. |
| `validateLessonImport(source, catalog)` | bootstrap/tests | Enforces the 512 KiB source limit, runs strict lesson and presentation validation, and returns frozen diagnostics or a frozen candidate with exact validated `source` plus summary with external image hosts; it performs no activation, file I/O, or network request. |
| `createLessonRuntimeCatalog(catalog, lesson)` | bootstrap/tests | Returns a deeply frozen catalog view whose visual IDs are the sorted union of the base allowlist and already-validated lesson declarations; it does not mutate the shared catalog. |
| `createSceneExploreSnapshot(snapshot, camera, catalog)` | bootstrap/tests | Returns a complete frozen scene-derived working snapshot with actual rendered camera and full Explore controls. |
| `createAtlasExploreSnapshot(catalog)` | bootstrap/tests | Returns the versioned complete-atlas default from `atlasDefaultEntityIds`: 45 established regions (not the 112 optional Jülich additions), other base entities except labels, home camera, bilateral visibility, no cutaway/selection, requested activity, and full controls. |
| `applyExploreCommands(snapshot, commands, camera, catalog)` | bootstrap/tests | Synchronizes actual camera first, then applies an allowlisted command batch without mutating the input. |
| `createExplorePanelModel(snapshot, catalog)` | bootstrap/tests | Projects frozen layer/hemisphere/display/playback/endpoint-filter state keyed by stable entity ID and renderer binding, with strict preset and selector records for the retained controls. |
| `exploreFidelityIds(snapshot, catalog, included?)` | bootstrap/tests | Returns the validated sorted union of visible-entity and context fidelity records. |
| `createLessonLibrary(records, sources, catalog)` | bootstrap/build/tests | Returns a frozen ordered array of registry metadata, validated candidates, and drawer entries; throws on invalid exact fields, duplicate/reserved IDs, source drift, missing summaries, unsupported prose license, invalid review path, or incomplete per-image license metadata. Uses `validateLessonImport`; no scientific approval is inferred. |
| `createCheckedLessonEntry(input)` | bootstrap/tests | Projects one frozen drawer record from validated checked candidate metadata without retaining lesson source/data. |
| `parseWorkspaceLocation(input)` / `workspaceUrl(input)` / `createHistoryIntent(input)` | bootstrap/tests | Validate small static-safe 2-mode (`atlas`/`lesson`) navigation intent with `checkedLessonId`, `customLessonId`, or opaque `sessionKey` (retired `inspect` mode per Issue #66); source and snapshots never enter URL/history. |
| `readStoredLessons` / `writeStoredLessons` / `upsertStoredLesson` / `renameStoredLesson` / `removeStoredLesson` / `clearStoredLessons` | bootstrap/tests | Pure bounded `brain-atlas.custom-lessons` persistence (`CUSTOM_LESSONS_KEY`, max 20 entries, 2 MiB UTF-8 pre-parse cap); fail-closed `validateLessonImport()` on read/write, quarantining invalid entries without discarding valid ones; no AI chat/prompt/Undo persistence. |
| `captureAtlasSnapshot(snapshot, camera, catalog)` | bootstrap/tests | Substitutes the actual rendered camera into complete canonical Atlas state without mutating it. |
| `readAtlasState(getStorage, catalog)` / `writeAtlasState(getStorage, snapshot, catalog)` | bootstrap/tests | Read/write only `brain-atlas.atlas-state`; strict envelope v1 and canonical v5 validation (with strict upgrade from legacy v2/v3/v4 Atlas snapshots), Atlas-only instant state and bounded camera. Read returns `{ status, snapshot }`; write returns status. Storage exceptions never escape. |
| `validateAtlasSnapshot(value, catalog)` | Atlas storage helpers/tests | Returns normalized frozen instant Atlas/explore state after canonical/catalog and bounded finite camera validation; throws on invalid data. |
| `changeSavedViews(views, action, catalog)` | bootstrap/tests | Pure immutable `save`/`rename`/`delete` of named snapshots; rejects empty, overlong, duplicate or missing names, invalid snapshots and count/byte overflow. |
| `readSavedViews(getStorage, catalog)` / `writeSavedViews(getStorage, views, catalog)` | bootstrap/tests | Read `{ status, views }` or write status for only `brain-atlas.saved-views`, strict v1 collection with current canonical snapshots; storage exceptions are contained. |
| `createLessonResumeToken(input, catalog)` | bootstrap/tests | Validates and freezes the single stable in-memory lesson restoration token; excludes transient particles and source. |
| `markdownToViewModel(source, { glossary = [], seen = new Set() } = {})` | bootstrap/tests | Frozen allowlisted plain tree; rejects raw HTML and unsafe URLs defensively. Validated resolved glossary records annotate first eligible occurrences; shared caller-owned `seen` tracks IDs across displayed fragments. |
| `createFidelityViewModel(input, catalog)` | bootstrap/tests | Frozen scene records with separate ordered geometry/activity statuses; unknown records fail. |
| `availableInspectableIds(snapshot, catalog)` | bootstrap/tests | Returns sorted inspectable IDs whose canonical owner is visible under effective global/per-entity hemispheres; unresolved owners fail. |
| `createAnatomyCatalogViewModel({ query, snapshot, catalog, geometryIds })` | bootstrap/tests | Frozen alphabetic catalog results from entity/inspectable records, existing names/descriptions/IDs and optional `atlasId`; hidden/missing-content states are explicit. Renderer-supplied complete-geometry IDs affect only geometry copy; null means no WebGL. |
| `createAnatomyDetailViewModel(id, catalog, { lessonNote }?)` | bootstrap/tests | Composes one frozen model with optional trimmed plain-text `lessonNote` (null when absent/blank), curated functional anatomy, reciprocal supported/qualified relationships, readable direction/evidence/method/status/confidence labels, relationship sources, owner fidelity, material limitations, citations, and licenses; unknown records fail. |
| `createAnatomySelectionState()` / `applyAnatomySelectionIntent(state, intent)` | bootstrap/tests | Frozen transient hover/focus/touch/details state. Preview is nonsticky; touch stages; explicit activation alone opens details. |
| `anatomyTapIntent(input)` | main/tests | Distinguishes a bounded tap from orbit/scroll drag movement. |
| `sampleChronometricCascade(cascade, elapsedMs, options?)` | main/bootstrap/tests | Samples smooth Gaussian stage envelopes, inter-stage bridge swells, and formatted timing readouts while settling cleanly under pause or reduced motion. |
| `anatomyPointerNdc(input)` / `nearestAnatomyHit(hits)` | main/tests | Converts the exact renderer-canvas rectangle to NDC and deterministically selects the nearest hit. |
| `deriveViewerPowerState(input)` / `needsContinuousViewerFrames(input)` | main/tests | Preserve requested playback while deriving hidden/offscreen suspension, reduced-motion-safe resume eligibility, active model clocks, and whether another renderer frame is justified. Unknown interaction-idle inputs fail. |

## Inline glossary presentation

`markdownToViewModel` matches selected spellings literally, case-insensitively with
Unicode letter/number/mark/underscore boundaries. At a shared start the longest
spelling wins; a previously seen longest spelling is not reinterpreted as a shorter
term. Plurals require aliases. Heading, link, image, code and existing annotation
nodes are excluded. Matches never span text/formatting nodes, but adjacent inline
text still constrains word boundaries (`axon**s**` is not a match for `axon`).
Source, original displayed spelling and normal reading order remain unchanged.
Bootstrap creates one `seen` set per full render, processing displayed introduction
then numbered scenes; undisplayed entry-scene prose never consumes a term.

Bootstrap renders native inline buttons and separate hidden plain-text descriptions,
linked through `aria-describedby` and `aria-controls`. Dotted underlines mark terms;
buttons inherit typography rather than the shell's 44px control floor (inline-text
target exception). Hover/focus shows one hoverable tooltip; click/tap/Enter/Space
pins or toggles it. Escape, Tab, outside activation and workspace change dismiss it;
transient pointer/focus departure also dismisses. Clicking/selecting inside a pinned
definition does not close it. Definitions sit outside copied lesson prose. Keyboard
focus clears sticky stage/transport; popup placement respects visual viewport,
topbar and compact transport. Overflow scrolls with pointer/touch, or Arrow/Page/
Home/End keys while the term holds focus. There is no focus trap or animation.
No-WebGL uses the same DOM path; no renderer, persistence, source export or CSP changes.
Browser accessible-name/description tests do not certify physical screen readers;
matching is literal, not linguistic stemming or cross-format phrase recognition.

## Responsive label placement

`layoutLabels({ labels, width, height, obstacles = [], previous = [] })` is consumed
by `main.js` and tests. Each label supplies stable `id`, screen anchor `x/y`, NDC `z`,
positive camera `depth`, measured `width/height`, owner-derived `visible`, optional
`occluded` and numeric `priority`. Output rectangles carry `id`, `slot` and leader
endpoints. Invalid/offscreen/behind-camera/occluded anchors are omitted; unusable
viewport dimensions return an empty list. Inputs are internal renderer projections,
not a new lesson or storage format.

Priority is selected/transient-highlighted owner (3), emphasized owner (2), viewport-aware prose auto-labels (`priority: 1`, up to 4 pills when `autoLabelProse: true`), then others (0), with stable ID tie-breaks. Eight directions × four gaps (8, 32, 80,
160 CSS px) give 32 candidates per label. Candidates clamp to an 8px viewport inset;
label collisions including a 4px gap are forbidden. Remaining cost adds occupancy
penalty (`200 × summed occupancy overlap / label area`), leader length (`0.03 × len`),
clamp distance (`0.1 × shift`), crossing penalties (`+600` per crossing leader-leader
pair excluding shared anchors, `+320` per leader-box crossing), and slot-retention
hysteresis (`−8`), followed by a bounded two-pass pairwise untangle step that swaps
conflicting pairs only when crossing cost drops cleanly without overlap. No fitting
candidate means omission, never overlapping fallback. These are display heuristics, not
anatomical measurements or a global optimality guarantee.

`main.js` owns actual projection under `mniGroup`, nearest-vertex mesh surface snapping for concave/curved region anchors via `src/renderer/anchor-snap.js`, rendered owner/hemisphere checks,
non-shader mesh opacity ≥0.95 ray occlusion (excluding own geometry and clipped hits),
geometry-bound caches, and CSS2D/SVG application (including transient dynamic label slots `lbl3d-transient` for prose-reference hover/focus/tap and `.is-cascade-active` highlighting for active cascade-stage pills). The two OR anchors are left-only;
anterior markers follow their schematic owner's existing hemisphere-independent
visibility. Fresnel shells and translucent cortex are deliberately see-through.
Bounds are conservative projected boxes, not pixel masks. Expensive placement and
occlusion run only for changed inputs, no faster than every 50ms with one trailing
invalidation. Late geometry and filtered occupancy invalidate even at rest. Between
solves, rectangles remain fixed while leaders track current anchors; a resize may
briefly hide boxes that no longer fit. Suspension does not start a render loop.
The label toggle gates an owner-filtered semantic list, independently of screen
crowding/depth. Default Atlas keeps labels off; Schema v2 lessons keep entry overviews
unannotated while displaying scoped dynamic focus labels on active scenes. Development
`window.__view.labels` exposes count, last/max solve time and plain placements;
production strips the hook.

## M2/M3 Storyboarding, Prose References, Bilateral Tiers, Filter v5 & Wavefront

M2 extends Schema v2 lesson authoring and presentation without changing canonical
snapshot axes, while M3 bumps canonical snapshot serialization to **v5** (with strict
v2/v3/v4→v5 storage upgrade) to add dual-tier dimmed context and compound/per-tract
`fibreFilter` rules across all 157 Jülich-Brain v3.0.3 MPM regions:

- **Inline prose entity references & viewport auto-labeling:** `[[entity:region.fg4|FG4]]`
  and `[[entity:region.fg4:R]]` are validated across introduction, scene prose, and
  `atlas-callout` bodies (skipped in code blocks/spans). Hover, keyboard focus, or tap
  drives a transient 3D highlight and `lbl3d-transient` dynamic label pill without
  mutating canonical state. Optional `autoLabelProse: true | false` on frontmatter or
  `atlas-scene` (scene overrides frontmatter) surfaces up to 4 viewport-aware
  `priority: 1` pills inside `label-layout.js`'s collision cap.
- **Granular `atlas-cue` storyboarding:** cues accept `trigger: scroll | click | both`
  (default `both`; `scroll` activates on scroll while keeping an accessible
  click/keyboard jump-to-checkpoint pill override shared with `both`, whereas
  `click` ignores scroll and yields only to later scroll-eligible cues),
  `group: <stableId>` (grouped segmented cue controls), and
  `steps: [{ id, label, ...delta }]` (`2..8` ordered storyboard steps inheriting the
  parent cue's merged directive).
- **Interactive `cascade` controls:** optional `mode: loop | once | manual` and
  `trigger: auto | scroll | click` drive a wrapping stage scrubber plus
  Play/Pause/Prev/Next controls near `#stage-cascade` (`manual` hides Play; `scroll`
  starts paused and scrubs stages across scene scroll progress; `click` starts paused
  on stage 1; Play is disabled whenever effective playback forbids motion—`playback.playing: false`,
  `playback.settled: true`, Skip, or reduced motion—while manual stepping stays
  available, and seeking commits the clock phase on resume). Active-stage 3D label pills receive `.is-cascade-active` styling,
  cycle wrap-around eliminates any `"cycle reset"` readout flash, and clearing to
  `cascade: null` clears active highlights immediately.
- **Graded bilateral asymmetry:** optional `selection.secondary: [...]` pairs with
  primary `selection.emphasized: [...]` to convey `R > L` / `L > R` dominance on
  visible bilateral hemispheres without overriding visibility or hemisphere filters.
  `secondary` is disjoint from primary selection (`selection.selected` and
  `selection.emphasized`) per effective hemisphere, restricts
  `:L`/`:R` qualifiers to `bilateral` entities, and lives outside canonical snapshot v5.
- **M3 `fibreFilter` v5 & continuous cascade wavefront:** canonical snapshot v5 adds
  optional `fibreFilter` fields `display: 'isolate' | 'highlight'`, `contextOpacity`
  (`0..0.5`, default `0.14`), `combine: 'or' | 'and'`, and
  `rules: [{ target, mode, setA, setB }]` (`target`: `null`, `'layer.swm'`, or `tract.*`;
  `preset: null` and top-level `mode: all` when `rules` is non-empty) across **all 157
  Jülich-Brain v3.0.3 MPM regions** (314 bilateral labels) plus `endpoint.unknown` /
  `endpoint.ambiguous`. In `'highlight'` mode (`#fibre-filter-display`), non-matching
  visible fibres stay rendered as dimmed shared-vertex `contextLines`. Active `cascade`
  also drives the continuous traveling-dot wavefront in `src/renderer/wavefront.js`
  (`cascadeBridgePoints`, `cascadeWavePoints`, `bridgeTransits`, `regionWaves`) under
  `fidelity.chronometric-cascade`, while `layer.swm` remains strictly in-place zero-mean
  (temporal envelope only) and Atlas / non-cascade association impulses stay 50/50.
- **Renderer polish boundaries:** `src/renderer/anchor-snap.js` snaps curved/concave
  region label anchors to the nearest loaded mesh vertex (still under the single
  `mniGroup` transform); `pendingDeferredFibreFilter` preserves each outgoing layer's
  fibre-filter mask during visibility fade-outs to eliminate transition flashes; and
  `lbl3d-transient` isolates transient hover/focus/tap pills from authored scene labels.
- **Snapshot-v5 boundary:** `entityNotes`, `autoLabelProse`, inline prose entity refs,
  cue `trigger`/`group`/`steps`, cascade `mode`/`trigger`, `selection.secondary`, and
  M4 `visualOverlays` (`labels[].anchorMni`, `markerSurface`, `surfacePatches`, `streamlineHighlights`)
  are frozen UI/storyboarding metadata outside canonical snapshot v5.
- **M4 glass-brain visual modality & conformal overlays:** Replacing thick flat tubes,
  faceted wireframe cages, and solid inner spheres, M4 renders fine multi-strand fibrous
  anterior ribbons weaving through a translucent saddle-shaped chiasm sheath
  (`src/renderer/anterior-ribbons.js`), a sculpted continuous sclera-and-cornea shell
  with a biconvex Fresnel lens and batched hairline optical rays and retinal nerve fibre
  fans (`src/renderer/eye-anatomy.js`), tapered sulcal trough ribbons, and in-place
  halos, subtle 3D rings, and pinpoints by default for `locus`/`lesion` markers (opting
  into `surface: true` projects a soft-edged cortical patch ~1.68× nominal radius onto
  `brain_mni.glb` when `layer.cortex` is visible and within `max(20, 1.5 * radiusMm)` mm).
  Pure zero-Three.js/DOM helpers (`src/renderer/conformal-markers.js`,
  `src/renderer/streamline-highlight.js`) supply sub-region surface patches (max 8 per
  scene/cue/step, max 4 per `(region.*, hemi)`, `layer.cortex` snap gate
  `max(24, 1.6 * radiusMm)` mm, optional unit-normalized `normalAxis` + `normalMinDot`
  `-1..1` [default `0.15`] facing-direction filter, `intensity: 0.1..1` [default `0.85`])
  and uncapped streamline-segment highlights (max 6, `kind: highlight | disconnection`,
  smooth taper to `0` at `radiusMm`, right optic radiation mirrored legacy exception),
  plus exact `labels[].anchorMni` pins (`[-250, 250]` mm). All geometry and overlays
  (`markerGroup`, `visualOverlayGroup`, plus M3 `cascadeBridgePoints` / `cascadeWavePoints`)
  stay parented under the single `mniGroup` transform and require honest `schematic`
  disclosure under `fidelity.lesson-annotations` whenever `markers`, `surfacePatches`,
  `streamlineHighlights`, or `labels[].anchorMni` is present.

## M5 Multi-Scale `atlas-demo` Suite & Demo Lightbox

M5 modularizes interactive `atlas-demo` widgets into pure zero-DOM/Three.js modules under
`src/ui/demos/` (with a shared SVG encoding palette in `src/ui/demos/palette.js`) paired
with the safe per-kind DOM/SVG renderers under `src/app/demos/` behind `src/app/demos-dom.js`. All **9** CSP-safe `atlas-demo`
kinds require `fidelity.lesson-demos` on the owning scene, share required `kind`, `title`
(`1..120`), `caption` (`1..280`), and optional `prompt`, preserve full `?no-webgl=1`
parity, and render without raw HTML, inline scripts, or extra WebGL contexts:

- **Original 4 kinds:** `receptive-field` (`defaultCellType?`), `visual-field-lesion`
  (`sites` `2..6`), `image-flip` (`visual`, optional labels/cues), and `composite-face`
  (`topVisual`, `bottomVisual`, optional labels).
- **`methods-explorer`:** optional `defaultMethod`
  (`single-unit|two-photon|ecog|meg|eeg|fnirs|fmri|dmri|lesion-tms`), `highlightUniversalBrain`
  (`boolean`). Log-log spatial × temporal methods explorer across 9 modalities highlighting
  the 5 `universal-brain`-aligned modalities (`ecog` [iEEG/ECoG], `meg`, `eeg`, `fnirs`,
  `fmri`).
- **`cortical-column`:** optional `defaultChannel`
  (`all|magnocellular|parvocellular|koniocellular`), `defaultLayer`
  (`all|L1|L2-3|L4A|L4B|L4Ca|L4Cb|L5|L6`), `cueMagnocellular`, `cueParvocellular`,
  `cueKoniocellular` (`stableId`).
- **`eye-optics-8ch`:** optional `defaultEye` (`both|left|right`), `defaultQuadrant`
  (`UL|UR|LL|LR`), `cueLeftHemifield`, `cueRightHemifield`, `cueMeyersLoop` (`stableId`).
  Traces all 8 channels (L/R eye × 4 visual-field quadrants) through horizontal+vertical
  inversion, chiasm, Meyer's loop vs. parietal split, and inverted contralateral calcarine
  banks.
- **`retinotopic-v1-warp`:** optional `visual` (`stableId`), `defaultFixationX` (`-1..1`),
  `defaultFixationY` (`-1..1`), `cueLeftHemifield`, `cueRightHemifield` (`stableId`).
  Schwartz complex-log conformal warp with draggable fixation crosshair and radial
  acuity/chroma falloff.
- **`gabor-filter`:** optional `visual` (`stableId`, displayed only as an unfiltered
  reference thumbnail), `defaultBand` (`lsf|msf|hsf`), `defaultOrientationDeg`
  (`0|45|90|135`), `cueLsf`, `cueHsf` (`stableId`). 2D oriented Gabor kernel, 1D slice, and
  response always convolved over a synthetic procedural frontal-face luminance template.

**Interactive demo lightbox (`#visual-lightbox-demo-host`):** every `atlas-demo` card
exposes **Expand** to mount an enlarged interactive view inside `#visual-lightbox`
(`#visual-lightbox-demo-host`) with **Zoom 2×** inspection, preserving keyboard focus
containment and focus restoration on close without mutating canonical lesson state.

## Invariants

| ID | Invariant | Enforcement | Why it matters |
|---|---|---|---|
| INV-1 | `src/ui/` imports neither Three.js nor DOM globals and performs no coordinate transform. | structural search + tests | Presentation scales to future tutorials without duplicating the renderer or MNI transform. |
| INV-2 | Author text is plain data; raw HTML, executable URLs, and serialized HTML output are forbidden. | Markdown tests + bootstrap review | Validated lessons cannot become an injection path. |
| INV-3 | Exactly one numbered scene is active after entry; the explicit `-1` entry state activates no numbered card. Ordinary scroll never moves focus; explicit navigation scrolls and focuses the destination heading below any sticky compact stage. | presentation/navigation tests + browser checks | The topic view is not misrepresented as lesson content, while scroll and keyboard/touch controls remain equivalent and visible. |
| INV-4 | Hysteresis is directional: a next anchor must cross the forward threshold, while a current anchor must cross a separate backward threshold. Bootstrap rebases the last scroll position after scene-presentation reflow so native scroll anchoring is not mistaken for reading input. | navigation tests + compact rapid Next/Skip browser regression | Minor reverse motion and heading reflow do not flicker or restart a scene. |
| INV-5 | Unchanged activation never reapplies/restarts a scene. Re-entry applies the complete authored snapshot. | controller tests | No hidden state leaks between scenes. |
| INV-6 | Controller Restart and Skip variants never mutate lesson data or move lesson position. The reference shell omits Restart until a scene has an authored replay timeline and exposes Skip only during an active transition; Skip applies the authored destination camera instantly and settles activity. Reduced motion does the same for every activation, and live preference changes reapply the latest authored playback state. | controller tests + reduced-motion/browser smoke | Controls remain truthful and motion behavior stays predictable when system preferences change. |
| INV-7 | Geometry and activity statuses remain separate inside **Model & sources**; `None` is explicit when a scene has no activity. Unknown fidelity IDs fail. Canvas badges, persistent stage rows, and global progress/status strips must not duplicate that disclosure. | fidelity tests + browser shell checks | Data-derived anatomy cannot falsely validate modeled physiology, and redundant chrome cannot compete with the spatial lesson. |
| INV-8 | Orbit transitions rotate around the interpolated target, use a zero-endpoint-velocity/acceleration quintic spline, and initialize from the current rendered pose in either direction. OrbitControls damping is disabled while the lesson adapter owns the camera so residual momentum cannot move an authored endpoint. | camera tests + browser frame sampling | Camera motion stays centered and starts/stops without a visible velocity jolt or post-transition drift. |
| INV-9 | The DOM shell remains usable before/without WebGL; Three.js loads only after a successful probe. | no-WebGL browser smoke | Scientific content and disclosures do not depend on GPU capability. |
| INV-10 | Compact disclosure is modal: background/skip-link content is inert, `#page-scroll` is locked, visible focusables cycle inside, and wide↔compact breakpoint changes resynchronize semantics and focus. Wide disclosure is nonmodal. Close restores exact surface position and trigger focus. | bootstrap review + browser checks | Progressive disclosure remains accessible without resetting spatial context or leaking keyboard/touch input. |
| INV-11 | Changed source/destination filters remain logically eligible as a union while their opacity crosses during the first half; at halfway only destination filters remain. Reverse/interrupted motion starts at current opacity. | visibility tests + browser instrumentation | New anatomy does not pop in, old anatomy does not disappear at transition start, and rapid navigation does not reset fades. |
| INV-12 | An optional entry scene supplies the pre-scroll topic view without appearing in scene count/progress; crossing the first anchor starts scene 1, and reverse scroll/Previous restores the exact entry snapshot. | presentation, navigation, controller, and browser tests | The lesson starts with content rather than a meta scene while preserving a relevant default atlas view. |
| INV-13 | Non-Explore policies set canvas touch behavior to vertical `#page-scroll` movement and disable touch pan/zoom/rotation; `look` may still accept mouse/trackpad orbit. Only explicit `explore` may capture touch gestures. | renderer binding review + compact touch browser check | Swiping the visible stage never traps lesson reading or moves the camera accidentally. |
| INV-14 | Explicit lesson lifecycle `draft` projects to textual `[DRAFT]` identity in the document title, global lesson header, and introduction in rendered and no-WebGL paths; it is never merged with geometry/activity fidelity. | presentation/reference tests + wide/compact/no-WebGL browser checks | Learners can distinguish unfinished curriculum from model/data limitations, and future Home/library surfaces receive stable status data. |
| INV-15 | One named, focusable below-header lesson surface owns vertical scrolling. Scene anchors, explicit destinations, focus settlement, and compact disclosure restoration use its `scrollTop` and viewport, while browser-root scroll remains zero. | scroll-surface tests + Firefox/Chromium browser checks | Root-scroll compositing cannot displace the fixed shell, and every navigation source shares one coordinate system. |
| INV-16 | Standard PageDown/PageUp/Home/End/Space intent from fixed-shell page context reaches the lesson surface, while native scroll contexts, interactive/editable controls, modifiers, and modal state retain their own keyboard behavior. | scroll-surface tests + keyboard browser checks | Replacing root scroll must not remove ordinary keyboard reading or hijack controls. |
| INV-17 | Local import validation is bounded, pure, all-or-nothing, and uses the same parser/presentation path as checked-in lessons; a preview discloses lifecycle, scene/image counts, and external image hosts without activating content or making requests. A lesson-scoped catalog extends only validated visual IDs before the same renderer adapter applies a snapshot. | import-model tests + browser network/adapter checks | Untrusted source cannot mutate the active lesson during correction, bypass canonical adapter validation, or contact a remote host before explicit opening. |
| INV-18 | Paste/file source validation runs bounded, all-or-nothing, and fail-closed in-browser. Optional local companion images (`#lesson-import-assets`) stay strictly memory-only/tab-only (checked by `src/ui/lesson-media-safety.js`: `.svg`/`.png`/`.webp`/`.jpg`/`.jpeg`, 200 KiB SVG / 750 KiB raster caps, strict UTF-8 decoding, XML-aware static SVG screening, scoped per session key, staged atomically with rollback on failure, revoked on replacement/close/reference/pagehide, recreated on pageshow). After activation succeeds, validated Schema v2 Markdown (never image bytes) auto-saves in `brain-atlas.custom-lessons` (`schemaVersion: 1`, max 20 entries, 2 MiB UTF-8 pre-parse cap, opaque `custom-<hex>` IDs, non-destructive read-only quarantine, `allowDeferredLocalAssets: true` for reload without issuing `/media/` fallback requests). If storage is unavailable, full, or quarantined, the lesson falls back cleanly to a tab-only `local:<n>` session (`?lesson=local`) with unsaved-close confirmation. Explicit **Download lesson** / **Download .md** writes the frozen validated Markdown as UTF-8 `<safe-title-slug>.md` via a temporary Blob URL. | import, storage & media-safety tests + `scripts/browser/home-lesson-export.spec.cjs` | Local authoring stays account-free and backend-free while preserving auto-saved Markdown across reloads, strict companion-image safety, and honest fallback notices. |
| INV-19 | Declared HTTPS images are semantic DOM figures, never WebGL textures: alt, caption, credit, source, no-referrer lazy loading, reserved presentation space, accessible error/retry, and host disclosure travel together. Wide `split` may show atlas+image; compact shows one selected visual; manual selection does not mutate scene state. Stage resizing is observed and keeps camera aspect equal to the visible CSS stage. | parser/import tests + wide/compact/image-failure browser checks | Supplementary media cannot distort anatomy, leak referrers, silently fetch before consent, trap a failed state, or create a second renderer path. |
| INV-20 | Atlas owns one complete active canonical working snapshot. Scene inspection substitutes the actual rendered camera into effective lesson state; global Atlas restores validated saved settings or starts from one project-authored complete default, then persists learner edits. Both use the existing adapter, renderer, canvas, context, transform, and filter path. | Explore/workspace model tests + repeated-entry browser checks | Exploration cannot fork anatomical state or GPU ownership. |
| INV-21 | Every noncamera Atlas command first synchronizes the actual camera, then applies an allowlisted batch and reprojects the retained panel by stable entity ID. Auto-rotate remains off and outside canonical state. | Explore model tests + camera/filter browser checks | A filter edit cannot snap an orbiting camera or drift from the displayed control state. |
| INV-22 | Bootstrap follows one guarded 2-mode (`Atlas` / `Lesson`) transition path (Issue #66). Switching to `Atlas` reparents existing surfaces, resets any temporary inline Unlock 3D, captures the authored resume token, and always preserves persistent Atlas Home (`brain-atlas.atlas-state`). | lifecycle review + unit & live Chromium E2E checks | Workspace switches remain deterministic and cannot wipe Atlas Home or duplicate GPU ownership. |
| INV-23 | Atlas and scene inspection grant orbit, zoom, pan, full viewer filters, and at least 44 px semantic camera buttons (including `#copy-camera-pose` inside `#explore-camera-controls`, which reads `rendererAdapter.captureRenderedCamera()` via `src/ui/camera-pose.js` to copy scene-mm Schema v2 YAML without mutating canonical state or moving the camera, displays a selectable `<code>` fallback when clipboard access is unavailable/denied, clears its status on mode transitions/fallback, stays disabled inside Lesson mode, and stays hidden in no-WebGL); Lesson retains its authored policy and one-finger vertical scrolling. Reduced-motion changes synchronize back to the lesson controller on Return. | renderer policy review + `test/camera-pose.test.js` + compact/touch/reduced-motion browser checks | Permission elevation stays explicit, accessible, and scoped to Atlas, while production authors can read exact camera poses without debug hooks. |
| INV-24 | Model & sources follows visible Atlas entities and stays independent of top-level workspace history. Imported lessons use their runtime visual catalog; no-WebGL and renderer-failure paths expose no scene-inspection action. | fidelity/model tests + imported/fallback/browser checks | Disclosure, local content, and failure paths cannot create stale-catalog or unusable-control states. |
| INV-25 | Atlas is the default top-level workspace. A frozen checked-entry list feeds the responsive Lessons drawer; all checked/local activation uses the existing validated presentation/controller/adapter path and one shared stage. The drawer's **Make a lesson** section exposes `#lesson-author-copy` (which copies the bootstrapping preamble plus the static `docs/LLM_LESSON_AUTHOR_PACK.md` asset, with a readonly selectable textarea fallback if clipboard access fails) and `#lesson-author-download` (same-origin `.md` download); `?make-lesson` opens the drawer focused on `#lesson-author-copy` once on initial Atlas load (including no-WebGL) without overriding `?lesson=<id>`. | workspace tests + default/drawer browser checks | Lessons remain deliberate experiences and future static records can reuse entry navigation without a second runtime. |
| INV-26 | The persistent global Atlas snapshot synchronizes the actual rendered camera before leaving or applying commands. Inline Lesson **Unlock 3D** is completely isolated from persistent Atlas Home and reverts via `force: true` activation on lock/reset or scene/cue navigation. Only explicit **Reset Atlas** (or **Full reset** with the Atlas checkbox checked) resets global Atlas defaults. | workspace/controller tests + live Chromium E2E checks | Temporary lesson exploration cannot pollute Atlas Home, while deliberate resets stay explicit and reversible. |
| INV-27 | Exactly one resumable lesson token stores source key, scene index, surface scroll, selected visual, canonical state, rendered camera, requested playback, and reciprocal focus. Controller `restore` uses that snapshot as a transient base until Start, Restart, or navigation resumes authored ownership. | workspace/controller tests + exact-return browser checks | Atlas/Lesson switching preserves the learner's stable place without serializing transient particles or forking authored state. |
| INV-28 | Atlas, Lesson, and scene inspection reparent one stage, viewer panel, disclosure, canvas, renderer, context, and project-links navigation. Every move forces stage aspect synchronously before the next snapshot; narrow global Atlas framing changes camera distance only. | repeated-cycle/aspect/visual browser checks | Workspace composition cannot duplicate GPU state or stretch anatomy. |
| INV-29 | `/` is Atlas, `?lesson=<checked-or-opaque-custom-id>` addresses a base/override or saved custom lesson, and `?lesson=local` is only a tab-only fallback marker. History stores small versioned 2-mode intent with opaque `custom-<hex>` IDs (never titles, prompts, source, or snapshots); missing sessions normalize to Atlas with an announcement. | workspace route tests + reload checks | Static hosting and browser history work without leaking titles/prompts or false recovery claims. |
| INV-30 | The modal Lessons drawer has one checked Start/Resume/Start-over surface, local-import entry, shared project links, native focus restoration, 44 px targets, and contained wide/compact layouts. | drawer/zoom/short-wide browser checks | Atlas Home remains primary while lesson discovery stays accessible and future-library-ready. |
| INV-31 | No-WebGL and renderer-import failure preserve semantic Atlas Home, Lessons, import, project links, readable lessons, images, and Model & sources; only renderer controls and scene inspection disappear. | fallback resource/browser checks | GPU failure cannot erase the product's learning and provenance paths. |
| INV-32 | Reduced motion settles active Atlas/Lesson playback and camera changes without altering requested canonical state. Atlas/Lesson Return replays the latest preference and auto-rotate stays off. | controller/reduced-motion browser checks | Motion preference remains truthful across workspace switches. |
| INV-33 | Normal camera-transition completion never changes a playing scene's requested activity. After the authored camera settles, every expected visible engine keeps advancing and produces changing settled-stage pixels as well as nonzero in-frame point motion; transparent pathway surfaces cannot depth-occlude their centerline activity, dynamic point pools cannot be culled by stale zero-initialized bounds, and V1-directed views retain visible endpoint caps and endpoint-proximal events. Skip applies the authored settled state; Pause freezes model clocks without becoming settled; Play resumes; reduced motion settles and disables Play. | `animation-continuity.spec.cjs` in wide/compact Firefox and Chromium | A technically live model cannot silently read as stopped, and learner/system motion controls remain semantically distinct. |
| INV-34 | Switching between `Atlas` and `Lesson` via `#workspace-mode-switch` preserves both Atlas Home and the active lesson resume token. Clicking **`[×]`** (`#lesson-close-btn`) clears the active lesson slot back to base-case `Atlas` without resetting Atlas Home or deleting auto-saved lessons; tab-only unsaved sessions open `#lesson-exit-dialog` first. | workspace tests + live Chromium E2E checks | Leaving or closing a lesson cannot silently wipe saved work or leave ambiguous session chrome. |
| INV-35 | The strict project catalog exposes exactly the reviewed early-visual, association-bundle, robust qualifying-region, and non-relationship-SWM inspectables with stable owner/fidelity/renderer bindings; selection-only landmarks do not enter canonical scene entity IDs. Rendered non-curated `region.*` entities also support 3D hover/highlight/preview, search, and pedagogical inspection from `public/data/region_guides.json` (`119` entries validated via `indexRegionGuides`, completing `157 / 157` Jülich region writeups) with a single quiet population-atlas footnote and `Representation, limits & sources` disclosure (`availablePickableAnatomyIds`, `createEntityAtlasDetailViewModel`) without expanding the 51 curated `catalog.inspectableIds`. | catalog + tract-region mapping + anatomy-inspector tests | Selection and future search reuse domain IDs without forking visibility state, while runtime records cannot drift from offline evidence. |
| INV-36 | Inspectable availability follows canonical owner visibility plus effective hemisphere state and clears a hidden selection. | anatomy model + browser filter tests | DOM actions and canvas targets cannot describe anatomy that the current view has removed. |
| INV-37 | Cited detail models visibly separate literature-curated, displayed-dataset, and schematic relationship evidence—including method, status, confidence, direction, and per-relationship sources—from displayed geometry/activity status, material limitations, anatomy citations, dataset/method sources, and licenses. Unknown data fails. | anatomy model + no-WebGL/browser tests | A low-confidence endpoint-proximity link cannot become a measured termination, functional direction, or fidelity upgrade. |
| INV-38 | Mouse hover and DOM focus produce the same transient highlight plus short label; neither opens details. Mouse/keyboard semantic activation is explicit and preserves canonical scene state. | anatomy model + wide browser tests | Discoverability remains quiet, input-equivalent, and non-destructive. |
| INV-39 | First raw-canvas touch creates a sticky preview; a second tap on the same target or the revealed semantic label opens details. | anatomy model + real-touch Chromium test | Touch does not accidentally open citation-length content. |
| INV-40 | Raycasting uses the renderer canvas's exact CSS rectangle, current world matrices under the one `mniGroup`, rendered roots only, and deterministic nearest distance. Drag movement is not a tap. | pure geometry helpers + browser diagnostics | Selection cannot introduce coordinate fitting, stale aspect math, or orbit-triggered disclosure. |
| INV-41 | One shared **Inspect anatomy** disclosure exposes a semantic DOM button for every available canvas target; one transient short-label button is the canvas invoker. | wide browser test | Keyboard and screen-reader users never depend on raw WebGL hit targets. |
| INV-42 | Wide anatomy details are nonmodal. Compact details live outside the inert app, own a named page lock, cycle visible focus, support Escape/Close, and restore the connected invoker or stage fallback. | compact browser test | Details preserve context without leaking focus or stranding it on a removed control. |
| INV-43 | No-WebGL retains the same semantic names, anatomy copy, statuses, limitations, citations, and licenses; only raycast/highlight is absent. | no-WebGL browser test | GPU capability does not gate scientific inspection. |
| INV-44 | Inspection highlight is a transient material factor composed with canonical visibility/authored-selection factors; it never dispatches `selection.set`, changes camera/filter/playback, mutates geometry, or enters resume/history state. | main/bootstrap review + canonical snapshot browser assertion | Inspection remains an overlay on the one renderer rather than another scene/filter system. |
| INV-45 | Canonical visibility starts independently packaged region OBJ pairs, SWM data, and full association geometry/activity. Successful region hemispheres load once; failed hemispheres remain retryable outside the disabled lesson fieldset. Direct lesson entry requests only assets used by its current and visited snapshots; Atlas Home realizes saved visibility when restored, otherwise the complete authored default. | `scripts/browser/hardening.spec.cjs` request inventory + mobile production profile | Lesson routes avoid unrelated geometry without creating a second loader, renderer, filter path, or transform. |
| INV-46 | Atlas endpoint controls edit the canonical v5 `fibreFilter` axis (`display: 'isolate' | 'highlight'` via `#fibre-filter-display`, `contextOpacity: 0..0.5` [default `0.14`], `combine: 'or' | 'and'`, and `rules: [{ target, mode, setA, setB }]`) through camera-first commands. Preset, mode, two accessible multi-select region sets covering all **157 Jülich-Brain v3.0.3 MPM regions** (314 bilateral labels), explicit unknown/ambiguous selectors, and a polite selected/population quality summary project from the active snapshot; Lesson disables the retained fieldset. In `'highlight'` mode, non-matching visible fibres render as dimmed shared-vertex `contextLines`. The same mask controls association/SWM geometry and eligible activity (including after activity Restart/reset reinitializes the seeded association engine), while `layer.swm` stays strictly in-place zero-mean (temporal envelope only). | Explore/query/reference tests + `fibre-endpoint-filter.spec.cjs` in Chromium/Firefox | Filter copy and controls cannot imply polarity/connectivity, drift from lesson/Return state, or leave activity on hidden contours. |
| INV-47 | `visibility.entities=[]` is a valid Atlas state. Viewer controls remain enabled, both Viewer and Model & sources name the empty state, and re-enabling any layer restores it through the canonical command path. Lesson fidelity records retain their nonempty validation contract. | `scripts/browser/explore-edge.spec.cjs` empty-state recovery in Chromium/Firefox | A learner can inspect and recover from an intentionally blank atlas without turning valid state into renderer fallback. |
| INV-48 | Catalog-bound layer-panel topology stays mounted across canonical edits. Stable semantic subgroup buttons own `aria-expanded`/`aria-controls`; projections update L/R, leaf, and parent states in place while preserving expansion, logical focus, and panel scroll. | `scripts/browser/explore-edge.spec.cjs` repeated region/tract keyboard toggles | Filter truth remains canonical without converting every edit into a destructive DOM navigation event. |
| INV-49 | `<dialog id="viewer-controls-dialog">` houses the single retained `#viewer-console` for both Atlas and inline Lesson **Unlock 3D**, opening as a non-modal docked panel on wide screens (`> 700px`, matching `Model & sources` / `Inspect anatomy`) and as a modal bottom sheet on compact screens (`<= 700px`). | unit tests + desktop/mobile live Chromium checks | Minimal viewport chrome preserves one control surface, canvas, and aspect observer without duplicating controls. |
| INV-50 | Numbered lesson prose remains fully opaque whether or not its scene is active; the rail and scene number carry current-position emphasis. Every retained layer row exposes entity-specific L/R names plus one keyboard-operable combined-hemisphere toggle whose pressed state synchronizes with canonical projection. | `scripts/browser/hardening.spec.cjs` contrast and retained-control checks | Reading order cannot reduce prose below WCAG contrast, and repeated hemisphere controls remain distinguishable and operable without a pointer. |
| INV-51 | Hidden documents and fully offscreen stages automatically suspend renderer draws and all model clocks without changing explicit Play/Pause intent. Returning visibility resumes only requested, non-settled playback and never overrides reduced motion. Visible paused/settled views render only on invalidation; active playback, authored transitions, damping/input, and auto-rotate retain continuous frames. Power status uses explicit ownership and cannot clear another model-status producer. No interaction-idle timer classifies passive reading. | `test/viewer-power.test.js` + `scripts/browser/power-rendering.spec.cjs` clock/render/status checks | Unobserved or unchanged views do not spend continuous CPU/GPU budget, while user intent, lesson timing, assistive-technology reading, status ownership, and visible interaction remain predictable. |
| INV-52 | Every visible enabled Viewer interaction has an effective target of at least 44×44 CSS pixels in compact layouts. Checkbox glyphs may remain visually small only inside a semantic label target; group-parent checkboxes own a dedicated label wrapper. Entity toggles, L/R pills, selects, ranges, and camera buttons meet the same bound without changing canonical bindings. | `scripts/browser/hardening.spec.cjs` expanded compact Viewer target inventory + containment checks | Dense anatomical controls remain usable by touch and motor-impaired users without enlarging or duplicating the underlying state model. |
| INV-53 | Reduced motion disables spatial/continuous motion at its owning boundary: renderer/controller policy settles camera and activity, while CSS changes only smooth `#page-scroll` travel to immediate scrolling. Brief color, border, and background transitions remain as non-spatial state feedback; no universal selector rewrites all transition or animation timing. | `scripts/browser/hardening.spec.cjs` reduced-motion CSSOM, computed-style, Play, and activity-state checks + existing controller/browser coverage | Motion-sensitive users avoid travel and continuous movement without losing perceivable hover, focus, pressed, or active-state feedback. |
| INV-54 | `src/style.css` declares interface colors only as semantic `:root` theme tokens covering text, panels, overlays, controls, accent/danger states, backdrops, shadows, and fallback gradients. Every non-root interface rule consumes tokens; renderer/catalog scientific colors stay outside this stylesheet and are not reclassified as UI theme values. | `scripts/browser/hardening.spec.cjs` parsed CSSOM literal inventory + screenshots/axe checks | The established dark identity can be maintained or rethemed without hidden interface literals or accidental changes to anatomical meaning. |
| INV-55 | The 44×44 CSS-pixel effective-target floor applies beyond the Viewer inventory to shared shell actions. In particular, the wide Model & sources close control is 44 px in both axes and the native local-file picker is at least 44 px high inside its semantic label. | `scripts/browser/hardening.spec.cjs` rendered wide Model/import target checks + compact modal coverage | Repeated close/import actions do not become precision targets merely because they sit outside the Viewer fieldset. |
| INV-56 | Renderer readiness and tract-panel topology use a checked geometry-free projection of `tracts.json`. Full association geometry/activity loads once only after canonical visibility requests a named tract; its metadata must match the projection before binding. Placeholder tract groups retain current visibility, hemisphere, selection, and inspection factors for late geometry. | `test/tract-metadata.test.js` exact projection + `scripts/browser/hardening.spec.cjs` direct/Atlas request inventories + endpoint/activity browser suites | Tract-hidden lessons avoid association transfer, parsing, and geometry construction without forking renderer state or allowing metadata/geometry drift. |
| INV-57 | Standalone shell navigation—the topbar brand, focused skip link, and footer navigation links—uses at least 44×44 CSS-pixel effective targets in compact and wide layouts. Inline scientific citations retain ordinary inline flow rather than receiving block target sizing. | `scripts/browser/hardening.spec.cjs` compact/wide target geometry and computed citation display | Repeated global navigation remains forgiving by touch without distorting cited prose or footer containment. |
| INV-58 | No supplementary `<img>` exists in Atlas or while an atlas visual is active. Activating a validated declared image creates one semantic element, assigns alt/loading/decoding/no-referrer and load/error behavior before `src`, preserves complete caption/credit/source failure recovery, and removes the element on atlas/reset; Retry recreates it only after explicit activation. The bounded failure region scrolls and accepts keyboard focus so its explanation and Retry remain reachable in compact/short frames. | `scripts/browser/hardening.spec.cjs` lifecycle + `scripts/browser/hardening-visuals.spec.cjs` layout/metadata/recovery/keyboard/touch/no-WebGL matrix in Chromium/Firefox + detector | An empty-src placeholder cannot be mistaken for broken content or fetch before visual activation, while a failed declared image remains understandable and recoverable. |
| INV-59 | Semantic `:root` typography roles preserve the system sans/monospace pairing without font downloads. Display, headline, title, body, support, control, label, and micro roles remain distinguishable; compact lesson prose stays at least 1rem; wide and 200%-equivalent prose targets roughly 45–65ch while the stage stays dominant; dynamic headings wrap; instrument numbers use tabular forms. | `scripts/browser/hardening.spec.cjs` computed typography, resource, measure, compact/zoom, long-heading, and numeric-feature checks in Chromium/Firefox + screenshots | The editorial lesson and scientific console remain readable, stable, localizable, and visually related without font reflow or arbitrary role drift. |
| INV-60 | Atlas Viewer exposes one compact Quick controls layer containing the existing global hemisphere, fibre-preset/status, activity/speed, and fixed-view elements. One native **Full controls** disclosure contains every retained layer, custom-query, cutaway/tissue, camera, and reset element. Selecting **Custom query** opens and focuses Query mode. Each control exists once and continues to edit the one canonical snapshot. | `scripts/browser/hardening.spec.cjs` wide/compact quick/full topology, focus, target, and canonical-control checks in Chromium/Firefox | Progressive disclosure reduces the default Atlas decision surface without hiding capability, duplicating controls, or creating another filter/state path. |
| INV-61 | At 700px and below, the fixed topbar keeps the hugging 2-mode pill (`Atlas` / active lesson + `[×]`), `⋯`, `Lessons`, and `AI Assistant` icons at `>= 44×44` px with zero horizontal overflow down to 320px; enabled **Next** remains the sole primary accent in the Lesson transport bar, and **Import .md** stays inside the always-available `Lessons` drawer. | live Chromium responsive checks across 320–1280px | Compact viewports stay uncluttered and touch-accessible across both modes without relocating topbar buttons. |
| INV-62 | The final numbered scene is an explicit completion state: status/announcement say **Lesson complete**, the previous transport action reviews the exact authored entry/opening, and the primary action (`Go to Atlas →`) opens the persistent global Atlas workspace. Resume navigation retains authored-entry capability independently of its restored index. Generic local lessons say **Review opening**; no-WebGL disables and labels Atlas exploration while preserving review. | `test/scene-navigation.test.js` resumed-entry/validation cases + `scripts/browser/hardening.spec.cjs` completion/review/Atlas/no-WebGL checks in Chromium/Firefox | Lesson closeout has a clear next step without gamification, state duplication, an invented renderer path, or a dead end when 3D is unavailable. |
| INV-63 | Endpoint membership depends only on canonical query and global hemispheres. Unchanged inputs and opacity samples do not rescan or rewrite fibre geometry; late geometry consumes retained masks and its own group's material factors. | `explore-reconciliation.spec.cjs` buffer versions and delayed tract checks | Removing repeated work must not reveal stale masks or lose late-loaded emphasis. |
| INV-64 | Complete snapshot synchronization does not imply activity replay. Authored activation/Restart requests replay explicitly; unrelated edits and speed/Pause/Play preserve clocks. Instant Skip completes any outstanding visibility fade even when destination IDs are unchanged. Panel projection writes DOM, not renderer state. | controller intent tests + reconciliation/animation browser checks | Canonical completeness cannot cause incidental resets or leave Skip half-applied. |
| INV-65 | Same-candidate Return, drawer Resume, and history reuse retained lesson DOM/controller/adapter through the guarded activation transaction; restore combines token index and current motion preference in one snapshot application. Replacement and Start over still activate afresh; stage images follow active-visual lifecycle. | reconciliation identity/history/image/no-WebGL checks + workspace suites | Resume avoids rebuilding stable content without introducing a second session or weakening restoration. |
| INV-66 | Atlas fidelity content is rebuilt only when its catalog, visible entity IDs, or resolved fidelity IDs change. Native disclosure state survives unrelated controls; inspector availability still follows hemispheres independently. | reconciliation disclosure identity + empty-Atlas checks | Continuous controls cannot erase reading position in unchanged sources. |
| INV-67 | Mouse hover consumes latest coordinates at most once per frame. Leave, drag start/cancel, snapshot/handler replacement, and suspension cancel pending work; activation picks synchronously. | reconciliation pointer-burst + anatomy/power browser checks | Input frequency cannot multiply unnecessary picks or emit stale hover after a workspace switch. |
| INV-68 | One repository registry feeds library cards, source/license/review links, candidate selection, and checked query/history IDs. Development/build validation uses the same bounded import contract plus source/evidence-file checks. Library membership makes no reviewed/published claim. Fresh image-bearing routes require drawer host disclosure and explicit Start; Atlas preparation creates no declared images. | `test/lesson-library.test.js`, `test/build-config.test.js`, `scripts/browser/home-library.spec.cjs` | More lessons cannot fork parsing, silently misroute to the first candidate, bypass source/media evidence, or contact image hosts before consent. |
| INV-69 | Catalog search and browsing reuse entity/inspectable metadata and the existing transient selection/inspector path. Hidden and missing-content entries remain explicit and nonactivating. Complete geometry presence is reported separately from canonical eligibility and is not a visibility claim; pending, partial, and failed loads share an explicit unavailable state. Search/list state is memory-only. | anatomy unit/browser tests + catalog atlas-ID drift check | Search cannot invent anatomy, content, geometry readiness, or another renderer/filter path. |
| INV-70 | Origin-local `localStorage` stores only three bounded v1 envelopes: `brain-atlas.atlas-state` (global canonical v5 Atlas view, never temporary Unlock 3D), `brain-atlas.saved-views` (named global Atlas views), and `brain-atlas.custom-lessons` (validated Schema v2 custom lessons and base overrides, max 20 / 2 MiB UTF-8, non-destructive read-only quarantine, opaque `custom-<hex>` IDs). AI chat threads, prompts, standalone Atlas explanations, model choices, Undo stacks, companion image bytes, and resume tokens stay strictly memory-only (only sanitized prose embedded inside validated draft lessons persists in `brain-atlas.custom-lessons`). Storage failures never crash exploration or falsely report destructive success. | `test/atlas-storage.test.js`, `test/lesson-storage.test.js`, `test/workspace-lesson-library.test.js` | Persistence stays bounded, fail-closed, private (zero prompt/title URL leakage), and honest on failure. |
| INV-72 | Glossary definitions annotate only the first eligible whole-word occurrence per selected term across displayed prose, preserve spelling/source/copy order, remain plain text, and support pointer/focus/keyboard/touch without WebGL. Popup state is ephemeral and clears across workspace/lesson changes. | `test/glossary.test.js` + `scripts/browser/home-glossary.spec.cjs` | Jargon help cannot change meaning, require hover, execute imported content or pollute saved Atlas/source state. |
| INV-71 | Nine explicit-owner labels retain unchanged anchors under the one transform; deterministic bounded screen placement rejects collisions/edges and honors rendered owner/hemisphere/frustum/opaque-depth state. Selection/highlight priorities and retained candidate slots stabilize assignment. Geometry/filter/viewport/camera changes, not activity-event density, drive ≤20Hz solves; screen boxes stay separated between solves while leaders track anchors. Owner-filtered semantic text survives visual omission; labels-off defaults and canonical/storage contracts are unchanged. | `test/label-layout.test.js` + `scripts/browser/home-labels.spec.cjs` | Annotations cannot imply hidden anatomy, introduce another coordinate system, obscure each other during orbit, or make spatial labels the sole accessible text. |
| INV-73 | Named views persist only explicit renderer-ready global Atlas captures, separately from last-view autosave. Full controls provides native labelled name/selector, Save current, Restore, Rename, and confirmed Delete with keyboard/focus/44px targets. Save captures actual camera; restore uses the existing complete adapter/panel/fidelity/global-save path without responsive refitting. Named snapshots do not change on later edits and survive Reset/Exit. Lesson/temporary/no-WebGL controls remain hidden or disabled across direct and history transitions, with handler guards. No lesson source, tokens, clocks, queues, cookies or upload are added. | `test/atlas-saved-views.test.js` + `scripts/browser/home-saved-views.spec.cjs` | Named convenience cannot fork renderer ownership, leak local lessons, silently overwrite snapshots or imply unavailable actions. |

Jülich Viewer discovery is distinct from the nonactivating anatomy inspector search:
`createRegionCatalogGroups(regions, streamLabels, query)` groups the 45 established
regions by current stream and 112 optional regions by licensed hierarchy root,
retains explicit unresolved/GapMap labels, and searches without loading geometry.
Explicit row activation uses the existing visibility command; optional groups offer
no bulk activation. Search may replace result rows; canonical edits synchronize them
in place. `test/region-catalog.test.js` and `scripts/browser/julich-performance.cjs`
cover grouping and the 90→92→314 request boundary. `scripts/browser/region-recovery.cjs`
forces a failed hemisphere in a guided lesson and verifies keyboard retry without
reloading its successful sibling.

## Failure Modes

| ID | Symptom | Cause | Required response |
|---|---|---|---|
| FAIL-1 | Scene oscillates near a boundary | One threshold or position-only activation replaced directional hysteresis | Restore `updateSceneFromScroll`; add a dwell-zone regression test. |
| FAIL-2 | Activity restarts while dwelling | UI calls controller for an unchanged index | Preserve identity/count checks before `activate`. |
| FAIL-3 | Camera flips near an overhead view | Destination crosses the OrbitControls polar/azimuth seam | Use a dorsal-oblique endpoint and pivot-preserving orbit; do not patch with an arbitrary final-frame rotation. |
| FAIL-4 | Camera rotates around empty space | Position and orientation are interpolated independently | Orbit current offset around the canonical target and keep look direction on that pivot. |
| FAIL-5 | Renderer applies a partial/old scene | UI bypasses the renderer adapter or simulates legacy control events | Apply one complete canonical snapshot; surface adapter diagnostics. |
| FAIL-6 | Browser CSP reports `unsafe-eval` | Runtime imported compiling Ajv instead of standalone validators | Follow `src/lesson/SPEC.md` INV-11; do not relax CSP. |
| FAIL-7 | No-WebGL page is blank or downloads Three.js | Bootstrap imports renderer before capability detection | Keep lesson rendering before `probeWebGL2` and dynamic import afterward. |
| FAIL-8 | Compact sheet leaks focus/surface scroll or loses focus across a breakpoint | Hidden `<details>` links counted as focusable, background not inert, or modal semantics applied only at open time | Trap visible focusables only, inert/lock the background, resynchronize on media-query change, and restore `#page-scroll` plus `#model-sources-trigger` on close. |
| FAIL-9 | Anatomy pops at scene activation or during reverse navigation | Destination visibility applied atomically or fade restarts at opacity 0/1 | Sample current opacity, apply the source/destination union, and remove source-only filters at halfway. |
| FAIL-10 | Topic overview appears as scene 1 or disappears on reverse scroll | UI numbers every authored scene or controller lacks entry state | Project `entrySceneId` before navigation and preserve `-1` through presentation/controller boundaries. |
| FAIL-11 | Prose advances while loading but anatomy opens on another scene | Controller always initializes at entry/scene 0 after navigation already changed | Pass the validated current navigation index into controller construction before `setReady`. |
| FAIL-12 | Vertical touch scroll also rotates or traps the camera | OrbitControls retains its default touch rotation/capture in `guided` or `look` | Map non-Explore one-finger touch to disabled pan and use `touch-action: pan-y`; reserve rotation/dolly touch mappings for `explore`. |
| FAIL-13 | Draft lesson appears final or Draft is shown as a fidelity badge | Shell ignores parsed lifecycle metadata or reuses geometry/activity status surfaces | Render presentation `statusLabel` as lesson identity text in every capability path; leave **Model & sources** unchanged. |
| FAIL-14 | The whole Firefox pane shifts sideways or the header jumps at first scroll | Browser root remains the scroll surface or surface coordinates are mixed with `window.scrollY` | Keep root scroll locked; route all lesson scroll operations through `#page-scroll` and verify root x/y stay zero. |
| FAIL-15 | Page keys do nothing or activate/scroll the wrong control | Nested surface is unfocused or the fixed-shell bridge captures native/control/modal input | Keep the region focusable and bridge only `pageScrollKeyAction` results; test both bridged and yielded cases. |
| FAIL-16 | Empty, oversized, malformed, or unsafe local source reaches runtime state | Import UI bypassed the bounded pure validator or accepted a partial parse | Return frozen positioned diagnostics, preserve source/current lesson, and keep **Open lesson** disabled. |
| FAIL-17 | A schema-valid lesson cannot produce a complete instructional presentation | The entry scene consumes the only scene, or a presented scene omits a fidelity record or any visible entity's curated fidelity record required by **Model & sources** | Return positioned `import.presentation.invalid`; do not activate, infer a numbered scene, or let disclosure rendering fail after replacement. |
| FAIL-18 | Imported image scene sends the renderer to fallback with an unknown visual | Renderer adapter validates against the base catalog instead of a lesson-scoped visual allowlist | Derive the immutable runtime catalog from the already-validated lesson before rebuilding the controller/adapter; retain canonical snapshot validation. |
| FAIL-19 | A split image crops, stretches anatomy, or leaves the camera at the old aspect | DOM visual changes stage width without renderer resize observation, or the image ignores its containing frame | Keep image media contained in the fixed visual surface and observe the actual stage rectangle; verify wide, compact, manual atlas return, and 200%-equivalent layouts. |
| FAIL-20 | A failed external image becomes a dead end or loses its description | Error handling hides the image without semantic fallback/retry metadata | Preserve alt/caption/credit/source, announce the error, and retry only after an explicit learner action. |
| FAIL-21 | Atlas/Lesson switching creates another canvas/context or duplicates filters | A workspace is reimplemented instead of reparented, or the panel mutates Three.js outside canonical commands | Move the existing stage/panel/disclosure and apply one complete snapshot through the existing adapter. |
| FAIL-22 | First filter edit snaps the Atlas camera | Working state stores a requested camera while OrbitControls changed the rendered pose | Capture and merge `camera.position`/`controls.target` before every command batch. |
| FAIL-23 | Return lands on the wrong scene, scroll position, or focus target | Pending scroll/focus callbacks survive entry, or restoration infers state from current DOM | Cancel pending work and restore the immutable lesson token through one epoch-guarded path. |
| FAIL-24 | Disclosure or drawer releases another surface's lock/focus | Modal/disclosure paths share anonymous lock state or restore a disappearing trigger | Release locks by owner; close transient surfaces before workspace changes and focus only the committed destination. |
| FAIL-25 | Imported/fallback Atlas shows stale anatomy or dead controls | Runtime catalog was replaced without rebuilding the wrapper, or renderer-only actions appear in fallback | Rebuild stable renderer mappings for the active catalog and expose scene inspection only when renderer-ready. |
| FAIL-26 | Reload implies a local lesson can be recovered | Session-only history lacks an available opaque key | Normalize `?lesson=local` to Atlas, remove the marker, and announce that source was not retained. |
| FAIL-27 | Invalid route/history/token data reaches bootstrap | Pure workspace validation is bypassed | Reject malformed mode/key/index/scroll/visual/camera data before DOM, renderer, or history effects. |
| FAIL-28 | Reduced motion, Skip, or Return snaps a resumed lesson to authored camera/filter state | Controller lacks a transient resume base | Restore one complete validated snapshot as the effective base until Start, Restart, or navigation clears it. |
| FAIL-29 | Renderer failure leaves a blank Home or inaccessible lessons | Atlas shell assumes an adapter/controller exists | Keep the workspace/history/candidate state machine active in semantic fallback; remove only renderer controls. |
| FAIL-30 | Unknown checked or stale session route leaves URL and UI inconsistent | Recovery changes one without the other | Replace the current history entry with Atlas and announce the specific recovery. |
| FAIL-31 | A playing lesson view appears frozen after its camera settles | Model clock stopped, expected layer is hidden, stochastic events are temporarily sparse, teaching geometry is clipped/occluded, a transparent pathway writes depth over centerline points, stale dynamic-buffer bounds cull live points, or visibility/selection factors dim events and endpoint caps | Compare settled-stage frames with canonical playback, model clocks, draw ranges and position checksums, in-frame events, dynamic-point culling/depth state, endpoint proximity/cap opacity, and selected renderer groups before changing an activity engine. Correct the failing layer only. |
| FAIL-32 | Back snaps to an unrelated Atlas, Return dominates the header, or Exit leaves stale resume/local history | Lesson-origin actions selected global state, visible copy included the full title/position, or closeout cleared only part of bootstrap-owned state | Derive one actual-camera lesson branch, keep title/position in Return's accessible name, confirm unsaved local loss, then atomically clear token/maps/session chrome and apply the complete default Atlas; stale local history normalizes with the not-retained announcement. |
| FAIL-33 | Canvas hit and short label disagree or change during a drag | Picking used stale/non-canvas coordinates, hidden objects, array order, or treated OrbitControls movement as a tap | Use `anatomyPointerNdc`, `nearestAnatomyHit`, rendered-root filtering, and the tested movement threshold; never add a fitting transform. |
| FAIL-34 | Hover erases authored emphasis or persists after the owner is hidden | Transient inspection overwrote canonical selection or availability was not reconciled | Multiply a separate inspection factor, then clear through owner visibility without dispatching a scene command. |
| FAIL-35 | Unknown anatomy record appears with generic copy/status | Detail projection guessed a record or fidelity fallback | Throw before DOM rendering; built-in catalog failure is an application error. |
| FAIL-36 | First touch opens details or an orbit/scroll drag selects anatomy | Pointer type/staging or movement threshold was bypassed | Route raw intents through the pure reducer and require a bounded tap before emitting touch. |
| FAIL-37 | Compact sheet leaks focus/scroll or close returns to a removed button | Inspector was placed inside the inert app, shared another lock owner, or trusted a disconnected invoker | Keep the sheet external, lock by `anatomy-inspector`, filter visible focusables, and fall back to the connected preview/summary. |
| FAIL-38 | Direct lesson entry downloads every region and SWM, or a deferred object appears with stale state | Heavy loaders run before the first snapshot, repeat after re-entry, or late geometry bypasses existing group factors | Start region/SWM loads from canonical visibility, guard each asset once, and reapply visibility/hemisphere/material state through the retained groups. |
| FAIL-39 | Endpoint controls show one query while geometry/dots/events use another, a Restart/reset restores unfiltered event pools, or a filter edit snaps the camera | UI mutated draw ranges directly, omitted the canonical query from panel projection/Return, rebuilt association pools without the retained mask, or bypassed camera-first commands | Dispatch `fibre-filter.set`, reproject the complete snapshot, and derive every geometry/activity eligibility mask—including reinitialized association pools—from the one validated endpoint result. |
| FAIL-40 | Turning off the final visualization enters fallback and hides the recovery controls | Atlas passed an empty fidelity-ID list into the lesson-only nonempty fidelity view model | Render explicit Atlas empty-state copy before that model boundary; keep the canonical snapshot, stage, and controls active. |
| FAIL-41 | An L/R edit collapses its subgroup, drops focus, or moves panel scroll | Canonical panel projection rebuilt the complete `#layers` subtree with every group closed | Build after stable catalog binding, then synchronize controls in place and leave disclosure/focus/scroll as DOM presentation state. |
| FAIL-42 | Closing Viewer controls leaves a full-height blank sidebar or distorts the stage | Native details hid content while the workspace retained a fixed second grid track, or resizing bypassed the stage observer | Remove the wide grid track in the closed state, overlay only the reopen summary, retain compact stacking, and verify exact camera aspect. |
| FAIL-43 | Upcoming lesson prose is faded or a screen reader announces many context-free “L”/“R” controls | Scene-level opacity de-emphasizes readable content, or layer buttons omit entity context/use a pointer-only text shortcut | Keep prose opacity at one; use rail/number styling for active emphasis; expose entity-specific button names and synchronize semantic pressed state in place. |
| FAIL-44 | Hidden/offscreen activity advances, a paused view keeps drawing, returning visibility overrides Pause/reduced motion or jumps an authored transition, or power notifications clear another status | The unconditional frame loop survived, suspension mutated requested playback, the first resumed delta included hidden time, transition start times stayed wall-clock based, or resume cleared the shared status without checking ownership | Measure initial visibility, consume the latest queued intersection, cancel scheduled frames on suspension, preserve canonical/requested playback, zero the first resumed delta, shift active transition clocks, invalidate from resize/controls/assets/state, and restore power status only while it still owns the surface. |
| FAIL-45 | Compact Viewer controls require precise taps or a checkbox appears enlarged but its actual label target remains small | Interactive dimensions were applied only to selected camera buttons or visible glyphs instead of every effective target | Measure rendered buttons/selects/ranges and associated checkbox labels after expanding all groups; keep wrappers semantic; preserve 44px width and height without overlap or horizontal overflow. |
| FAIL-46 | Reduced motion removes all transition timing, including useful color/focus/active feedback, or leaves smooth page travel enabled | A universal reduced-motion selector overrides every element instead of assigning each motion class to its owner | Keep renderer/controller settling authoritative, override only `.page-scroll` in CSS, and inspect active reduced-motion CSS rules plus computed transition and playback state in both browsers. |
| FAIL-47 | A theme edit misses a panel/overlay/error color or changes a scientific layer color under the guise of UI tokenization | Interface literals remain scattered outside `:root`, or renderer/catalog colors are moved into the CSS theme | Walk parsed stylesheet rules and reject non-root color literals; review screenshots/contrast separately; leave `src/main.js` and data/catalog color ownership unchanged. |
| FAIL-48 | The Viewer passes its target inventory while an adjacent panel close or native import picker remains 36 px | Touch-target verification stops at `#viewer-console` or measures only custom buttons | Open the actual wide Model panel and import dialog, measure rendered close and file-input rectangles, and keep compact containment/focus tests green. |
| FAIL-49 | A tract-hidden lesson still downloads association geometry, a late tract appears with stale emphasis/hemisphere/filter state, or panel metadata differs from geometry | Geometry starts at module load, lazy children bypass retained placeholder groups, or the checked projection drifted from `tracts.json` | Resolve readiness from the exact projected metadata, start geometry only from canonical tract visibility, compare metadata before binding, and reapply masks/material state through retained groups. |
| FAIL-50 | Brand/footer navigation remains a narrow text-height target or inline citations expand into 44 px blocks | Target sizing stopped at buttons/forms or used a global anchor selector | Size only `.brand`, `.skip-link`, and `.site-footer nav a`; measure both viewports and assert fidelity citations remain `display: inline`. |
| FAIL-51 | Detector reports a broken empty image, an inactive visual retains a fetchable `<img>`, or Retry loses metadata/recovery | Base markup owns a source-less placeholder or reset only clears `src` without removing the element | Keep the stable figure/failure frame in markup, create the image after validated activation, attach complete metadata and handlers before `src`, and remove/recreate it through reset and Retry. Bound the failure region to its frame with keyboard-accessible scrolling rather than clipping its content. |
| FAIL-52 | Compact prose shrinks below the ordinary body floor, wide lesson lines become cramped, an eyebrow reads like body copy, a localized/scientific heading overflows, or changing values jitter | Breakpoint-specific font literals and unstyled inherited roles bypass semantic tokens; dynamic headings lack resilient wrapping; proportional numerals remain on instrumentation | Resolve recurring roles through the root typography scale, retain the system stacks, preserve a 45–65ch wide/zoom measure and 1rem compact body, apply `overflow-wrap: anywhere` only to dynamic headings/links, and use tabular numerals on changing values. |
| FAIL-53 | Atlas Home again exposes every control simultaneously, an advanced control becomes unreachable, or Quick and Full controls drift | The dock was visually hidden rather than structurally disclosed, controls were cloned into a second toolbar, or Custom query did not reveal its editor | Keep each existing control node in exactly one Quick or Full group, use the native disclosure, open/focus the retained query controls from Custom query, and verify canonical edits plus compact/wide target inventory. |
| FAIL-54 | Compact lesson entry gives local import or stage disclosures the same weight as continuation, hides a required disclosure, or removes local authoring entirely | Responsive CSS lacks explicit workspace-mode hierarchy or hides controls globally instead of only in active compact lessons | Project workspace mode on the app shell, reserve the primary accent for enabled Next below 700px, keep stage disclosures secondary and reachable, and verify local import through the Atlas Lessons drawer plus unchanged wide behavior. |
| FAIL-55 | Final Next remains a disabled dead end, Review skips the entry after Return, completion opens a default/global Atlas, or no-WebGL implies unavailable exploration | Transport treats the final index as only a bound, navigation infers entry capability from the current index, or completion bypasses `switchToAtlas` | Preserve authored-entry capability when creating/resuming navigation, project final transport from active index plus renderer availability, reuse the explicit navigation/controller and 2-mode Atlas transition paths, and test Return plus no-WebGL. |
| FAIL-56 | Opacity frames rebuild masks, or lazy children miss emphasis | Visibility and filter invalidation share effects, or factors are reapplied from the wrong parent | Separate query inputs from visibility sampling; reapply retained factors from each owning tract group. |
| FAIL-57 | Tissue/speed edits reset clocks, or Skip leaves a fade running | Snapshot synchronization implies replay, or equality ignores an active transition | Use explicit transient replay intent; instant reconciliation must settle existing fades. |
| FAIL-58 | Return rebuilds lesson content or uses stale motion/index | Resume is routed through fresh construction or motion/index are restored separately | Reuse same-candidate objects and atomically restore the validated token and current preference. |
| FAIL-59 | Sources collapse on unrelated edits or show stale subjects | Disclosure redraw is unconditional or keyed only by fidelity records | Include visible entities and catalog identity; refresh only changed content and keep inspector availability separate. |
| FAIL-60 | Hover floods raycasts or reappears after leave | Picking follows raw event frequency or pending work survives ownership changes | Coalesce latest coordinates and cancel pending frame at input/lifecycle changes; retain immediate activation. |
| FAIL-61 | A library entry opens another lesson, malformed/unregistered source ships, or fresh entry contacts image hosts before disclosure | Hardcoded candidate/route IDs, bypassed build validation, or premature image creation | Derive all checked paths from the validated registry; fail with file/position diagnostics; return fresh image routes to Atlas and require explicit drawer opening after host disclosure. |
| FAIL-62 | Search claims missing geometry exists, drops focus on late load, or activates hidden anatomy | Eligibility was mistaken for geometry presence, loader notifications rebuilt the focused result without restoration, or activation bypassed the shared availability guard | Keep geometry and eligibility separate, preserve logical focus/invoker/query/scroll, and route activation through existing anatomy intents. |
| FAIL-63 | Saved Atlas is malformed, oversized, version/catalog-incompatible, or browser storage throws | Untrusted/stale local data, privacy policy, quota or origin change | Bound input to 131,072 code units before JSON parsing; validate exact envelope/current canonical/catalog and finite bounded camera before use. Discard invalid data only at the app key; catch getter/read/write/remove errors, retain usable in-memory viewer and disclose failure. Never guess a migration or persist temporary/local lesson state. |
| FAIL-65 | A glossary match lands inside a longer formatted word, consumes an excluded occurrence, or a definition disappears on internal selection/is clipped by fixed chrome | Per-node boundaries ignore adjacent inline text, caller loses shared seen IDs, blur overrides popup ownership, or placement ignores reading clearance | Match eligible text with surrounding displayed characters; share IDs only across displayed lesson prose; preserve internal popup interaction and clear external lifecycle; test compact focus, copy, touch, hover and dismissal. |
| FAIL-64 | Labels collide, drift outside the viewport, remain after owner hiding or late opaque geometry, or repeat layout on activity-only frames | Missing eligibility/invalidation, anchor-relative motion between throttled solves, or unbounded/event-coupled placement | Reject unusable anchors/candidates, invalidate on geometry arrival/filter changes, retain screen rectangles between solves, and keep semantic names independent of visual omission. Verify every-frame orbit collisions plus stationary late-cortex arrival, not only eventual placement. |
| FAIL-66 | Named views silently overwrite, accept hostile/stale storage, lose changes without warning, or expose inert actions in temporary/fallback state | Missing collection/name bounds, validation, storage containment or workspace projection | Enforce exact v1 envelope/entries, current shared Atlas validation, 20 views, trimmed NFC names of 1–80 UTF-16 units without control characters, lowercase-normalized uniqueness and 1 MiB UTF-8 before parse/write. Discard invalid collections only at their key; catch storage errors and retain session edits with explicit reload/older-data warning. Require explicit deletion confirmation, restore logical focus, refresh availability on history changes, and guard all actions by global renderer-ready ownership. |

## Decision Framework

| Situation | Action | Spec item |
|---|---|---|
| Add a tutorial | Author contract-valid Markdown/catalog references; reuse these models and bootstrap surfaces. | INV-1–INV-7 |
| Add a scene activation source | Convert it to an index/reason and call the same controller; do not add a renderer path. | INV-3, INV-5 |
| Change camera motion | Preserve target-centered current-pose initialization and add forward/back/pole tests. | INV-8, FAIL-3/4 |
| Add rendered Markdown syntax | Add a plain view-model node and safe DOM mapping together; never use `innerHTML`. | INV-2 |
| Add disclosure data | Update scientific traceability and curated fidelity records; do not place citations in directives. | INV-7 |
| Change lifecycle status | Use validated lesson metadata and the same identity surface in Lesson/Home/library views; do not infer status from title text or fidelity records. | INV-14 |
| Add free exploration | Use the Atlas workspace and canonical working snapshot; do not create another renderer/filter surface. Keep lesson-derived inspection temporary and explicit Exit as the only reset to default Home. | INV-20–INV-34 |
| Add an inspectable | Extend the strict project catalog and traceability, inherit owner fidelity, provide a DOM-equivalent action, and bind only an existing renderer root or explicit schematic landmark. Association relationships require the checked offline mapping contract and explicit low-confidence undirected semantics. | INV-35–INV-44 |
| Add an endpoint preset or control | Extend the strict preset catalog/canonical command, preserve unordered endpoint and unknown/ambiguous semantics, reproject the retained panel, and reuse the single runtime mask. Do not create inspector relationships from a query. | INV-46, FAIL-39 |

## Testing

```bash
node --test test/scene-navigation.test.js test/lesson-scene-controller.test.js \
  test/camera-transition.test.js test/visibility-transition.test.js \
  test/markdown-view-model.test.js test/fidelity-view-model.test.js \
  test/lesson-presentation.test.js test/reference-lesson.test.js \
  test/explore-session.test.js test/workspace-session.test.js \
  test/anatomy-inspector.test.js test/fibre-endpoint-filter.test.js \
  test/viewer-power.test.js
```

| Spec item | Verification |
|---|---|
| INV-2 | `test/markdown-view-model.test.js` + structural `rg` |
| INV-3, INV-4, INV-12 | `test/lesson-presentation.test.js`, `test/scene-navigation.test.js` + wide/compact browser navigation |
| INV-5, INV-6 | `test/lesson-scene-controller.test.js` + Restart/Skip/reduced-motion smoke |
| INV-7 | `test/fidelity-view-model.test.js` + disclosure browser checks |
| INV-8 | `test/camera-transition.test.js`, reference camera-seam test, frame sampling |
| INV-9 | forced `?no-webgl=1` browser check and resource inventory |
| INV-11 | `test/visibility-transition.test.js` + rendered opacity/reverse browser sampling |
| INV-10 | wide/compact disclosure focus checks |
| INV-13 | compact touch gesture starts on canvas, scrolls the page, and leaves camera pose unchanged |
| INV-14 | `test/lesson-presentation.test.js`, `test/reference-lesson.test.js`, and rendered/no-WebGL Draft identity checks |
| INV-15, INV-16 | `test/scroll-surface.test.js` + Firefox/Chromium root/surface/keyboard checks |
| INV-17, INV-18, INV-19, FAIL-16–FAIL-20 | `test/lesson-import.test.js` + paste/file/network/repeated-import/image-failure/responsive browser checks |
| INV-20–INV-32, FAIL-21–FAIL-30 | `test/explore-session.test.js`, `test/workspace-session.test.js`, controller tests, and `scripts/browser/{explore,home}-*.spec.cjs` in Firefox and Chromium |
| INV-33, FAIL-31 | `scripts/browser/animation-continuity.spec.cjs` in wide/compact Firefox and Chromium plus settled stage-only visual review |
| INV-34, FAIL-32 | `scripts/browser/explore-lifecycle.spec.cjs`, `home-workspace.spec.cjs`, `home-edge.spec.cjs`, and `home-production.spec.cjs` in Firefox and Chromium |
| INV-35–INV-40, FAIL-33–FAIL-36 | `test/catalog.test.js`, `test/anatomy-inspector.test.js`, `test/tract-region-mapping.test.js` |
| INV-41–INV-44, FAIL-37 | `scripts/browser/anatomy-inspector.spec.cjs` in Firefox/Chromium, including real Chromium touch and no-WebGL |
| INV-45, FAIL-38 | `scripts/browser/hardening.spec.cjs` request inventory plus `scripts/browser/performance.spec.cjs` under the documented mobile emulation |
| INV-46, FAIL-39 | `test/fibre-endpoint-filter.test.js`, `test/explore-session.test.js`, `test/reference-lesson.test.js`, and `scripts/browser/fibre-endpoint-filter.spec.cjs` in Firefox/Chromium |
| INV-47–INV-49, FAIL-40–FAIL-42 | `scripts/browser/explore-edge.spec.cjs` empty recovery, retained keyboard disclosure/focus/scroll, and wide/compact dock/aspect checks in Firefox/Chromium |
| INV-50, FAIL-43 | `scripts/browser/hardening.spec.cjs` full-opacity lesson prose plus entity-specific keyboard layer toggles in Chromium/Firefox |
| INV-51, FAIL-44 | `test/viewer-power.test.js` + `scripts/browser/power-rendering.spec.cjs` hidden/offscreen, explicit Pause, reduced-motion, model-clock, render-count, and accessible-status checks |
| INV-52, FAIL-45 | `scripts/browser/hardening.spec.cjs` expands every retained group and measures effective compact Viewer target rectangles plus existing overflow/200%-equivalent checks |
| INV-53, FAIL-46 | `scripts/browser/hardening.spec.cjs` rejects universal reduced-motion selectors, requires immediate page scrolling, preserves non-spatial transition timing, and verifies disabled Play plus settled activity |
| INV-54, FAIL-47 | `scripts/browser/hardening.spec.cjs` walks browser-parsed CSS rules, requires the semantic interface token families, and rejects color literals outside `:root`; screenshot and axe checks guard visual/contrast parity |
| INV-55, FAIL-48 | `scripts/browser/hardening.spec.cjs` opens the wide Model panel and local import dialog, then measures the close button and native file picker against the shared 44 px floor |
| INV-56–INV-58, FAIL-49–FAIL-51 | `scripts/browser/hardening.spec.cjs`, tract metadata unit tests, production route checks, and supplementary-image lifecycle coverage |
| INV-59, FAIL-52 | `scripts/browser/hardening.spec.cjs` verifies semantic role tokens, zero font downloads, compact/wide/200%-equivalent reading metrics, dynamic heading wrapping, and tabular instrumentation in Chromium/Firefox |
| INV-60, FAIL-53 | `scripts/browser/hardening.spec.cjs` verifies one Quick/Full control topology, initial disclosure, custom-query focus, uniqueness, 44px targets, and retained canonical bindings in Chromium/Firefox |
| INV-61, FAIL-54 | `scripts/browser/hardening.spec.cjs` verifies compact-only import demotion, primary Next styling, secondary stage actions, wide parity, local-import reachability, 44px targets, and zero overflow in Chromium/Firefox |
| INV-62, FAIL-55 | `test/scene-navigation.test.js` verifies resumed entry capability and invalid state; `scripts/browser/hardening.spec.cjs` verifies final status/actions, review focus, final camera/filter Explore, Return, and no-WebGL completion in Chromium/Firefox |
| INV-68, FAIL-61 | `test/lesson-library.test.js`, `test/build-config.test.js`, and `scripts/browser/home-library.spec.cjs` multi-candidate route/history/resume, no-WebGL, external-host consent, and 44px source-link checks |
| INV-71, FAIL-64 | `test/label-layout.test.js` deterministic order, priority, occupancy, hysteresis, edges/crowding; `scripts/browser/home-labels.spec.cjs` wide/compact cameras, hidden owners, depth/opaque geometry, late cortex, every-frame orbit collision, performance and saved-toggle/reference-lesson checks |
| INV-70, FAIL-63 | `test/atlas-storage.test.js` exact envelope/canonical roundtrip, bad versions/references/limits and storage exceptions; `scripts/browser/home-persistence.spec.cjs` wide/compact reload/camera, filters, temporary-branch isolation, Reset/Exit, blocked/quota storage and reduced motion |
| INV-73, FAIL-66 | `test/atlas-saved-views.test.js` immutable CRUD, normalization/collisions, strict envelope/snapshot/count/byte bounds and storage exceptions; `scripts/browser/home-saved-views.spec.cjs` keyboard CRUD/reload/actual camera, compact targets, literal names, temporary/history/fallback guards, Reset/Exit retention, quota/denial and reduced motion |
| INV-63–INV-67, FAIL-56–FAIL-60 | `scripts/browser/explore-reconciliation.spec.cjs`, controller tests, and existing endpoint, anatomy, power, workspace, and animation suites |

Full repository verification remains `npm test && npm run build:publish` plus
wide, compact, reduced-motion, no-WebGL, accessibility, production-hook, and mobile-profile browser checks.

## Dependencies

| Dependency | Type | Contract |
|---|---|---|
| `src/lesson/SPEC.md` | internal | Validated frozen lesson/catalog/snapshot inputs and one renderer port. |
| `remark-parse`, `unified` | external | Markdown AST consumed by the plain view-model converter. |
| `src/bootstrap.js` | internal consumer | Semantic DOM, focus, responsive states, WebGL gate. |
| `src/main.js` | renderer consumer | One Three.js adapter and shared animation frame. |
| `docs/SCIENTIFIC_TRACEABILITY.md` | authority | Fidelity wording, assumptions, limitations, and gap owners. |
| `brain-atlas-zmq.15` (archived in git history) | design | Approved journeys, responsive behavior, and accessibility baseline. |
