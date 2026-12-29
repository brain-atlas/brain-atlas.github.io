# Browser verification

The checked-in Atlas, Lesson, and workspace tests exercise the development-only
`window.__lesson` and `window.__view` inspection ports. They intentionally use an external Playwright
harness rather than adding browser-test dependencies to the application. The harness needs
`@playwright/test`; `hardening.spec.cjs` also needs `axe-core` for automated WCAG checks.

```bash
mkdir -p /tmp/brain-atlas-playwright && cd /tmp/brain-atlas-playwright
npm init -y
npm install @playwright/test axe-core
```

Start a clean development server:

```bash
npm run dev -- --host 127.0.0.1 --port 5199
```

From a temporary harness containing `@playwright/test`, run Firefox:

```bash
NODE_PATH="$PWD/node_modules" \
BRAIN_ATLAS_URL=http://127.0.0.1:5199/ \
BROWSER=firefox \
npx playwright test \
  --config=/absolute/path/to/brain-atlas/scripts/browser/playwright.config.cjs
```

For a system Chromium build:

```bash
NODE_PATH="$PWD/node_modules" \
BRAIN_ATLAS_URL=http://127.0.0.1:5199/ \
BROWSER=chromium \
PLAYWRIGHT_EXECUTABLE_PATH="/Applications/Chromium.app/Contents/MacOS/Chromium" \
npx playwright test \
  --config=/absolute/path/to/brain-atlas/scripts/browser/playwright.config.cjs
```

For `npm run build && npm run preview`, set `PRODUCTION_PREVIEW=1` and run
`scripts/browser/home-production.spec.cjs`; those checks require production debug hooks
to be absent.

Set `HEADED=1` for visual review. `fibre-endpoint-filter.spec.cjs` verifies accessible
preset/custom controls, all/within/touches/unordered-between semantics, explicit
unknown/ambiguous handling, L/R inheritance, canonical Atlas projection, count summaries,
coherent association/SWM geometry/activity masks, and the development `lastRebuildMs` diagnostic against the 120 ms bound. `animation-continuity.spec.cjs` audits every playing
entry/instructional view after camera settlement in wide and compact layouts, including
model clocks, draw ranges/checksums, in-frame motion, changing settled-stage pixels,
V1-proximal optic events and caps, selected association groups, and distinct
Skip/Pause/Play/reduced-motion semantics.
`home-persistence.spec.cjs` covers origin-local last-global-Atlas restoration, complete
filters and actual camera across wide/compact reloads, camera-only page-hide flush,
inline **Unlock 3D** isolation from Atlas Home, keyboard Reset Atlas versus camera reset,
lesson-close retention of persistent Atlas Home, malformed/denied/quota storage, checked
routes and reduced-motion precedence. Each test uses its own browser context so saved
settings cannot contaminate another test.
`home-local-lesson-library.spec.cjs` covers the simplified minimal-chrome 2-mode journeys:
lazy loading of `src/ui/assistant-panel.js` and `src/llm/*` on first `#assistant-trigger`
click or inline Edit-mode composer open (including toggle-cancel and modal-Escape
cancellation race checks with gated route interception), single-prompt Atlas creation
directly into multi-slide auto-saved `[DRAFT]` lessons in **Edit mode** (including opaque
`custom-<12hex>` URLs, reload persistence, and ambiguous best-effort drafts), symmetric
Read ↔ Edit mode (`Done` / `Edit` and drawer **Edit lesson**) with inline **Edit slide**
and multi-slide **Insert slides** preserving active scene ID/card/snapshot, persisting
`localStorage` overrides and 1-step **Undo** (including cold-start Undo preserving existing
saved lessons and drawer reset), keyboard-only inline composer Escape/retry error handling,
inline **Unlock 3D** reversibility (including active cue-click relock), `[×]` close-to-base,
lesson-actions rename and download, unified `Lessons` drawer delete, external-image host
disclosure on fresh custom and base-override routes, non-destructive quarantine, **Full reset**
scope options, responsive `>= 44×44` px targets (including footer links and zero
sticky-stage occlusion on scrolled compact viewports in Edit mode), zero cookies, and
`?no-webgl=1` parity.
`home-labels.spec.cjs` covers the nine responsive annotations at 1440/390px,
camera presets/zoom, owner and hemisphere filtering, semantic text, opaque/behind-camera
culling, stationary late-cortex arrival, every-frame orbit separation, ≤20Hz layout,
activity-independent/paused counts, measured solve cost, and saved-toggle versus
reference-lesson defaults. Stage screenshots accompany both sizes. The development
`window.__view.labels` timings cover placement/occlusion/bounds work, not total frame
cost; desktop results do not certify phone GPU performance.
The broader matrix covers the 2-mode minimal-chrome shell (`Atlas` and `Lesson`),
floating Atlas controls opening the single retained `<dialog id="viewer-controls-dialog">`
(non-modal wide, modal compact) with Quick controls plus one native Full controls
disclosure and Custom-query focus handoff, the unified responsive Lessons drawer
(base lessons, saved local lessons, `Import .md`, author pack, and **Full reset**),
checked and local activation, direct/static routes, Back/Forward and reload recovery,
persistent Atlas Home across `[×]` lesson closeout, inline reversible **Unlock 3D**,
every canonical viewer axis, semantic and pointer camera controls, repeated one-canvas
cycles, stage aspect, compact and short-wide layouts, live reduced motion, no-WebGL, and
renderer-import failure. `hardening.spec.cjs` adds settled-state axe scans,
keyboard focus/announcement traversal, a complete expanded-Viewer inventory of 44 px
effective targets (including shared panel-close, import, brand, skip, and standalone footer
navigation controls without inflating inline citations), selective reduced-motion
CSS and settled-playback checks, parsed semantic theme-token coverage, semantic typography
roles, 1rem compact prose, 40–65ch wide reading measure, resilient long headings, tabular
instrument values, font-asset absence, one-copy Quick/Full Viewer topology and custom-query
focus, compact-only primary Next hierarchy with Atlas-retained local import, explicit
lesson completion/review/**Go to Atlas →** closeout plus no-WebGL closeout, 200%-equivalent layout
checks, supplementary-image creation/error/retry/removal lifecycle, and canonical
visibility-driven asset requests—including tract metadata readiness,
tract-hidden lesson deferral, first-visible geometry loading, and complete Atlas loading. `power-rendering.spec.cjs` uses the
development diagnostics to verify hidden/offscreen suspension, explicit Pause, reduced
motion, accessible status, frozen model clocks, and event-driven paused render counts.
The Chromium run also injects real touch input to verify Lesson scrolling versus Atlas
camera capture. `hardening-visuals.spec.cjs` audits declared atlas/image/split layouts,
metadata, activation-only/no-referrer requests, keyboard selection, compact/short-frame
error recovery, touch selection/Retry, reduced motion, and no-WebGL rendering. Its images
are intercepted test fixtures, not scientific figures or new public lesson content. `home-companion-assets.spec.cjs` covers memory-only local companion image validation (unattached, `<script>`, and tab-obfuscated `image-set` SVG rejection), `blob:` URL retention across Explore/Return and revocation on Exit, Back/Forward isolation against checked-in lessons, bfcache `pagehide`/`pageshow` recovery, `?no-webgl=1` rendering without Three.js requests, failed `pushState` Atlas-origin rollback restoring **Model & sources**, and compact `44×44` **Copy camera pose** with clipboard-denial YAML fallback (safe on both development and production preview). `home-make-lesson.spec.cjs` covers the `?make-lesson` shareable route opening `#lesson-drawer` focused on `#lesson-author-copy` at 390px and 1280px under `?no-webgl=1` (zero Three.js/external requests, 44px targets, zero overflow, clipboard copy and close reset, plus clipboard-denial textarea fallback and same-origin `#lesson-author-download` response).

## Mobile performance profile

`performance.spec.cjs` is opt-in because it applies 4× CPU and mobile-network throttling
and opens fresh direct-Lesson and complete-Atlas contexts. Run it against a static preview:

```bash
NODE_PATH=/tmp/brain-atlas-playwright/node_modules \
BRAIN_ATLAS_URL=http://127.0.0.1:5180/ \
BROWSER=chromium \
PERFORMANCE_PROFILE=1 \
DEVICE_SCALE_FACTOR=3 \
PLAYWRIGHT_EXECUTABLE_PATH="/Applications/Chromium.app/Contents/MacOS/Chromium" \
/tmp/brain-atlas-playwright/node_modules/.bin/playwright test \
  --config=/absolute/path/to/brain-atlas/scripts/browser/playwright.config.cjs \
  /absolute/path/to/brain-atlas/scripts/browser/performance.spec.cjs --repeat-each=3
```

The test prints and attaches JSON evidence. [`docs/PERFORMANCE.md`](../../docs/PERFORMANCE.md)
records the current production measurements and explains why desktop-hosted emulation does
not substitute for physical iOS and Android testing.
