# Plan: Structural refactor of `src/main.js` into focused renderer modules

- **Owning GitHub Issue/PR:** [Issue #60](https://github.com/brain-atlas/brain-atlas.github.io/issues/60)
- **Status:** **Implemented** — Milestone 1 (`f6a237a`, [Issue #60](https://github.com/brain-atlas/brain-atlas.github.io/issues/60); zero behavior change)
- **Decision / approval record:** Approved by user on 2026-12-21 alongside [`.pi/plans/2026-12-21-local-browser-llm-assistant-plan.md`](2026-12-21-local-browser-llm-assistant-plan.md)
- **Date:** 2026-12-21
- **Branch:** `main`

## Goal and invariants

Split `src/main.js` (4,219 lines) along four already-natural renderer boundaries so scene orchestration, asset I/O, fibre activity, visual overlays, and cascade wavefront rendering remain navigable and independently inspectable — with **zero runtime behavior change**.

Mandatory invariants preserved unchanged:
- One Three.js `Scene`, `WebGLRenderer`, `PerspectiveCamera`, `OrbitControls`, and `createLessonRendererAdapter`.
- One `mniGroup` (`matrixAutoUpdate = false`) with exact 12-child add order:
  `brainGroup`, `anteriorGroup`, `markerGroup`, `visualOverlayGroup`, `labelGroup`, `dynamicLabelGroup`, `regionGroup`, `fibreGroup`, `tractGroup`, `swmGroup`, `cascadeBridgePoints`, `cascadeWavePoints`.
- All `import.meta.env.DEV`-guarded `window.__view` hooks (`cascadeWavefront`, `m4Overlays`, `activity`, camera/layer diagnostics) preserved and stripped from production bundles.
- No new runtime dependencies, no `FU-013` visual tuning changes, no global registries or framework abstractions.

## Extracted module seams (under `src/renderer/`)

1. **`src/renderer/asset-loader.js`**: cortical surface loading (`loadBrain`, `syncBrainClipPlanes`, `syncBrainTransparency`), region GLB bundle & optional-region LRU (`makeRegionMaterial`, `loadRegionGlbMeshes`, `loadRegionMeshes`, `loadRegions`, `ensureVisibleOptionalRegionsLoaded`, `disposeOptionalRegion`, `evictOptionalRegions`), `loadFibres`, `loadTractMetadata`, `loadTracts`, `loadSwm`, and `ensureFibreEndpointIndex`.
2. **`src/renderer/fibre-activity.js`**: `initTractImpulses`, `updateTractImpulses`, `tractGroupHemisphereVisible`, `tractImpulseOpacity`, `anyTractGroupVisible`, `updateSwm`, `updateAnteriorFlow`, `writeFilteredGeometry`, `writeContextLines`, and `recalculateFibreFilter`.
3. **`src/renderer/visual-overlays.js`**: `clearMarkerGroup`, `syncMarkerMaterialOpacity`, `syncOverlayMaterialOpacity`, `applyMarkerGroupOpacity`, `createCorticalPatchMaterial`, `createPinpointSprite`, `clearVisualOverlayGroup`, `applyRegionSurfacePatches`, `computeVisualOverlayBuildKey`, `rebuildVisualOverlayMeshes`, `computeMarkerSurfaceKey`, `syncMarkerSurfaceState`, and `rebuildLessonMarkers`.
4. **`src/renderer/cascade-wavefront.js`**: `cascadeBridgePoints` + `cascadeWavePoints` construction and registration into `mniGroup`, `clearCascadeWavefront`, `getCachedCascadeVertexSample`, `getCachedCascadeProjection`, `resolveCascadeColorRgb`, and wavefront buffer updates used by `updateLessonCascade`.

## Explicit non-goals

- Do **not** alter `FU-013` wavefront aesthetics, shader formulas, colors, sizes, or timing.
- Do **not** split `src/bootstrap.js`, `src/lesson/`, or `three` vendor chunks.
- Do **not** change public asset formats, loading order, or `panel-bridge.js` semantics.

## Verification

- Pure unit test: `test/renderer-module-boundaries.test.js` asserting module exports/helpers and verifying `src/main.js` preserves the exact 12-child `mniGroup` registration order.
- Existing automated suite: `npm test`, `npm run check:lessons`, `npm run build:publish` (zero `__view`, `__lesson`, `_brain-atlas/lifecycle`, `.map`, symlinks in `dist/`).
- Browser regression: Playwright Chromium checks (`anatomy-inspector.spec.cjs`, `m2-storyboarding-labels.spec.cjs`, `m5-demos-lessons.spec.cjs` on static preview `:5180`; `animation-continuity.spec.cjs`, `m4-glass-brain-conformal.spec.cjs` on dev `:5199`).
- Cross-provider Critic (`codex/gpt-6.3-astra`) + Challenger (`antigravity/claude-opus-5-5`) audit `PASS` before committing M1.
