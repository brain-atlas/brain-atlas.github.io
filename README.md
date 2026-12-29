# brain-atlas

Interactive 3D viewer of the human **visual pathway** (retina → optic chiasm →
LGN → optic radiations → V1), combining hemifield-coded animated flow along the schematic anterior segment with real posterior atlas/template pathways (including the amber optic radiation) **inside a real translucent cortical surface**. WebGL (Three.js), so it stays
smooth with tens of thousands of vertices — unlike the Canvas-2D prototype it
replaces.

## Use Brain Atlas

### Open the hosted viewer

**[Open Brain Atlas in your browser](https://brain-atlas.github.io/)** — no
installation, account, or download is required. The hosted GitHub Pages app is
the simplest and recommended way to use the atlas.

### Download a standalone binary

The standalone download contains the same reviewed atlas and opens it from one
local executable. It needs neither Node nor files beside the executable at
runtime.

- **Stable versions:** [Brain Atlas releases](https://github.com/brain-atlas/brain-atlas.github.io/releases)
- **Latest successful `main` build:** [mutable nightly prerelease](https://github.com/brain-atlas/brain-atlas.github.io/releases/tag/nightly)

Nightly is a preview channel: its tag and assets move after a newer `main` build
passes. Stable `v*` releases are versioned and are not replaced. Each release
provides these unsigned archives:

| Platform | Intel/AMD 64-bit | ARM 64-bit |
|---|---|---|
| Linux | `linux-amd64.tar.gz` | `linux-arm64.tar.gz` |
| macOS | `darwin-amd64.tar.gz` | `darwin-arm64.tar.gz` |
| Windows | `windows-amd64.zip` | `windows-arm64.zip` |

Download the archive, its commit-matched `SHA256SUMS`, and `PROVENANCE.json` from
the same release. Compare the archive's SHA-256 before extracting it. On macOS,
for example:

```bash
shasum -a 256 brain-atlas-<label>-darwin-arm64.tar.gz
# Compare with the matching line in brain-atlas-<label>-SHA256SUMS.
tar -xzf brain-atlas-<label>-darwin-arm64.tar.gz
./brain-atlas
```

On Linux, use `sha256sum` and extract the `.tar.gz`; on Windows, use
`Get-FileHash -Algorithm SHA256`, extract the `.zip`, and run
`brain-atlas.exe`. The archives also carry the project license, data-license
record, third-party notices, and citation file for inspection; they are not
runtime dependencies.

At runtime the executable:

- listens on an OS-assigned `127.0.0.1` port and rejects non-loopback `-addr`
  values;
- prints the URL and asks the operating system to open the default browser;
- exits ten seconds after the last authenticated Brain Atlas page disconnects,
  while allowing reloads or another tab to reconnect; and
- still accepts Ctrl+C or SIGTERM for immediate graceful shutdown.

Use `-no-open` to copy the printed URL yourself, `-stay-open` to run until
interrupted, or `-shutdown-grace 30s` to change the reconnect window. If browser
launch fails, the server remains available at the printed URL and does not arm
automatic shutdown until a page connects. This is a local web launcher, not a
native WebView or LAN server. Imported lessons may still contact the
supplementary HTTPS image hosts shown in their activation preview.

#### Opening the unsigned binary on macOS

The project does not yet sign or notarize macOS binaries. After verifying the
archive checksum, try to open `brain-atlas` once. If macOS blocks it, follow
Apple's one-time [Privacy & Security **Open Anyway**
procedure](https://support.apple.com/guide/mac-help/open-a-mac-app-from-an-unknown-developer-mh40616/mac).

If that control is unavailable and you trust the verified release, an advanced
command-line fallback removes quarantine from this executable only:

```bash
xattr -d com.apple.quarantine /path/to/brain-atlas
```

Do not use `sudo`, disable Gatekeeper, or recursively clear quarantine from
Downloads or another directory. Windows may likewise show a SmartScreen warning
because its binaries are unsigned. See [`docs/RELEASES.md`](docs/RELEASES.md)
for channel, checksum, provenance, and maintainer details.

### Local AI Assistant (opt-in)

Brain Atlas includes an optional, client-side **AI Assistant** button in the
header for two narrow tasks:

1. **Single-prompt lesson creation & scope-matched planning:** in Atlas mode,
   submit one prompt and click **Create lesson**. The assistant plans `1–5`
   slides matched to the scope of the request (`src/llm/lesson-planner.js` —
   for example 1 slide for a single view or synthesis, 2 slides for a region
   plus connected tracts such as Broca's area, 3 slides for comparisons or
   grouped networks, and 3–4+ for multi-stage pathways or explicit slide
   counts), opens an auto-saved `[DRAFT]` Schema v2 Markdown lesson directly in
   **Edit mode** with a preliminary live view, and generates each slide
   sequentially in a fresh context under the persistent badge
   **`AI-generated · may contain mistakes · unreviewed`**. Ambiguous or
   out-of-catalog prompts still enter an honest best-effort `[DRAFT]` lesson
   instead of hitting a dead end.
2. **Symmetric Lesson Read ↔ Edit mode & per-slide authoring:** opening any
   lesson from **Lessons**, direct URL, or `Import .md` starts in clean **Read
   mode** with an **Edit** button. AI workflows start in **Edit mode** with
   **Done** to exit to clean Read mode (always keeping `[DRAFT]` status and the
   AI boundary callout). In Edit mode, each slide (and the overview when an
   entry scene exists) displays its own bottom footer with **Edit slide**,
   **Insert slide**, and a scoped **Undo** button (`Undo edit` on the edited
   slide, `Undo insert` on inserted slides; `Undo draft lesson` stays in the
   top edit bar). Clicking **Edit slide** or **Insert slide** opens the focused
   inline input (`#lesson-inline-composer`) directly inside that slide's
   footer, and **Insert slide** passes the lesson title, in-memory initial
   intent, previous slides, and covered anatomy into planning and generation so
   follow-ups like *"show it all together"* produce 1 combined slide on the
   lesson's topic. Every draft and revision is compiled deterministically and
   gated fail-closed by `validateLessonImport()`; curated lessons on disk are
   never modified.

Opening the AI Assistant drawer (or the inline Edit-mode composer) dynamically
imports the same-origin assistant JS chunks; no external model weights download
until you explicitly submit a prompt or click **Download & enable model** inside
**Model & storage settings** (opened via the header gear icon). A quiet 1-line
pre-download footer (`LICENSE`, `CHANGES.txt`, and the `<$10M` cap where
applicable) appears before an uncached download (including automatic fallback),
auto-collapses after 10 s in-tab with zero cookies/storage keys, never hides
while focused, and stays hidden once the selected model is loaded, completely
cached in OPFS, or in instant mode (full links remain permanently in Settings).
Checking or clearing the cache or loading local `.gguf` file(s) loads the
same-origin local runtime JS/WASM without fetching external weights. Raw
prompts, chat threads, model preferences, footer collapse state, and Undo
history remain strictly in memory for the current tab and are never sent to any
server; validated lesson Markdown (including grounded AI prose inside created
or edited lessons) auto-saves locally in `brain-atlas.custom-lessons` (`<= 20`
lessons, `<= 2 MiB`).

- **Smart environment defaults & mobile fallbacks:** opening the drawer runs a
  zero-network, read-only capability probe (WebAssembly features, mobile/RAM
  hints, WebGPU adapter limits, and OPFS availability/quota). It selects
  `qwen3-1.7b` + `shared-gpu` on capable desktop Chromium (`> 4 GB` RAM),
  `lfm2.5-1.2b` + `shared-gpu` on Firefox WebGPU or lower-RAM desktops, and
  `lfm2.5-1.2b` + CPU with reduced context (`1024`, `q8_0` KV cache) on mobile
  phones (iOS/Android) to protect memory alongside 3D WebGL. Safari/iOS and
  browsers missing JSPI or relaxed SIMD automatically use a same-origin
  `@wllama/wllama-compat` WASM build (zero CDN fetches). If local weights are
  blocked (e.g., Private Browsing OPFS restrictions, low storage quota, or
  missing WASM SIMD/exceptions) or exhaust the multi-step load fallback chain,
  the assistant falls back cleanly to a zero-download built-in instant mode
  for single-view Atlas queries and single-slide edits (creating or inserting
  multi-slide lessons requires a downloaded local AI model)
  using atlas grounding (also selectable manually via the mode toggle).
- **Opt-in CloudFront mirror vs. local `.gguf` files:** mirror downloads
  request the selected model's path from read-only
  `https://d1cnhgeb5miioy.cloudfront.net/models/*`, verify SHA-256 digests and
  `GGUF` headers in the browser before loading, and cache shards in OPFS until
  cleared. You can instead load local `.gguf` file(s) from disk with zero
  external weight traffic (same-origin runtime JS/WASM still loads locally).
- **Model choices (not bundled with the viewer or binary):**
  - `qwen3-1.7b` (~1,056 MB, 16 shards): **Apache License 2.0**
    (`Copyright 2024 Alibaba Cloud`).
  - `lfm2.5-1.2b` (**CPU / compact default**, ~697 MB, 11 shards): **LFM Open
    License v1.0** (`Liquid AI, Inc.`) — commercial use is capped at
    **`<$10,000,000 USD`** annual revenue across the Legal Entity (non-profit
    research exemption in §5(c); see [`DATA_LICENSES.md`](DATA_LICENSES.md)).
- **OPFS cache & standalone tip:** use **Check cache** and **Clear cached
  models** inside the drawer to inspect or remove cached shards. In the
  standalone desktop binary, the default `-addr 127.0.0.1:0` usually picks an
  unused ephemeral port on each launch, typically creating a separate origin
  and OPFS cache. Pass a fixed address such as `-addr 127.0.0.1:<port>` for
  persistent OPFS caching (`127.0.0.1` and `localhost` are distinct origins,
  and any other local server later bound to that same port shares the OPFS
  cache).

### Make a lesson with an LLM

Turn a neuroanatomy topic, clinical case, or lecture into an interactive 3D walkthrough
with your favorite LLM or coding agent:

- **Any chat LLM (zero setup, no checkout):**
  1. Open **[Make a lesson in Brain Atlas](https://brain-atlas.github.io/?make-lesson)**
     (or **Lessons → Make a lesson → Copy starter prompt**), copy the self-contained
     starter prompt with the live anatomy catalog (or grab
     [`docs/LLM_LESSON_AUTHOR_PACK.md`](docs/LLM_LESSON_AUTHOR_PACK.md) directly), paste
     it into Claude, Codex, ChatGPT, or Gemini, and describe your topic and audience.
  2. Choose **Open lesson** in the header (or **Lessons → Open lesson Markdown**), paste
     the generated Markdown or load your `.md` file, and attach any local **Companion
     images** (`asset:` figures, kept in memory only).
  3. Choose **Validate lesson** to catch any line/column diagnostics, **Download lesson**
     to save the validated `.md`, and **Open lesson** to explore it in 3D. To capture
     custom framing, orbit in Atlas and use **Viewer controls → Camera → Copy camera
     pose** to paste exact Schema v2 YAML into a scene.
- **Coding agent or repository contribution (fork & PR):**
  Point your agent at [`CONTRIBUTING.md`](CONTRIBUTING.md),
  [`skills/write-lesson.md`](skills/write-lesson.md), and
  [`skills/extend-lesson.md`](skills/extend-lesson.md), validate offline with
  `npm run validate:lesson`, and see [Contribute a lesson](#contribute-a-lesson) to
  propose inclusion in the repository.

Validation confirms structure and safety only; check scientific claims against primary
sources before sharing or submitting a pull request.

## Scientific scope

**Everything posterior to the chiasm uses real atlas/template data in one runtime
MNI/ICBM RAS-millimetre frame.** The cortical surface and LGN/V1 shells are
MNI152NLin2009cAsym. Association tracts are verified ICBM 2009a Nonlinear
Asymmetric. The optic-radiation and SWM source is the exact HCP-1065 nonlinear
ICBM152 2009a FIB; its asymmetric variant is indicated by the release-companion
T1, but a direct FIB build binding was not retained. Fibre manifests and binary buffers keep the decoded
source RAS+ world frame through resampling rather than claiming authorship on the
2009c voxel grid. The official releases describe the same anatomy with different
sampling. The app performs no per-dataset
fitting and applies one runtime transform. Only the anterior eye → chiasm → LGN
segment is schematic. The cited anatomy inspector separates literature-curated,
schematic, and displayed-dataset relationships. Association links are only
undirected, low-confidence endpoint proximity for the checked display sample—not
terminations, strengths, functions, or input/output direction. A separate categorical
endpoint filter can subset association and short-range contours by all 157 endpoint-classified Jülich-Brain v3.0.3 MPM regions (314 bilateral labels);
it makes no connectivity or polarity claim. See “What's real vs schematic” and the
scientific traceability inventory below.

**Short-range tractography contours** (compact control: **Short-range contours**)
is the public name for the legacy `swm` layer. Historical selection used whole-volume
GM/WM maps without a cerebral-only exclusion; it does not certify superficial white
matter or U-fibre identity. Coarse source-map screening is not anatomical validation.
Model & sources explains these limits; endpoint subsets remain geometric context.

### Loading and mobile limits

No-WebGL sessions load neither Three.js nor anatomical geometry. After the WebGL gate,
without a saved view, Atlas Home requests the complete authored default: the established 45 bilateral Jülich
region pairs (bundled into a single `public/data/regions_default.glb` request of 90 meshes on first default-region appearance) plus binary-backed fibre layers. Another 112 bilateral Jülich regions are indexed but hidden;
their individual GLB pairs (`public/data/regions/*.glb`, 224 meshes) are requested only when explicitly enabled. A direct checked lesson loads
only the `regions_default.glb` bundle (when any default region is visible), independently packaged fibre layers, and any optional regions in its active view, deferring association tractography (`tracts.json` + `tracts.bin`) and the 224 optional Jülich `.glb` meshes (not individual default regions); each
deferred asset loads at most once through the canonical visibility path. A checked 1.4 kB
projection supplies association names, grouping, colors, and point counts for readiness
and the Viewer panel. The `tracts.json` + `tracts.bin` geometry and activity metadata load
only when a canonical snapshot first makes a named tract visible; the complete Atlas
default requests them immediately. A restored view requests its saved visible entities.

As a **historical pre-packing metric** (prior to `.glb` and `.bin` packing), a throttled 390×844 Chromium production profile reduced the direct lesson's initial
encoded anatomical/catalog transfer by 74.7% relative to Atlas Home. This desktop-hosted
emulation does not prove physical-phone GPU, battery, thermal, or mobile-Safari behavior.
See [`docs/PERFORMANCE.md`](docs/PERFORMANCE.md) for the method, measurements, replay
command, and deferred device matrix.

## Coordinate handling

There is exactly one runtime coordinate transform in the app. The cortical and
region assets are MNI152NLin2009cAsym RAS millimetres. Association tracts are
verified ICBM-2009a Nonlinear Asymmetric; OR/SWM use the exact nonlinear ICBM152
2009a HCP FIB with the variant limitation above. All fibre assets remain in their
decoded source RAS+ world frame through resampling, with no 2009a→2009c template
warp. `src/main.js` parents every layer to one `mniGroup` whose matrix maps that
shared stereotaxic world frame into the scene:

- scene `+x` = right, `+y` = up (MNI superior), `+z` = posterior (MNI −anterior);
- that is a proper −90° rotation about the R axis (determinant +1), so left/right
  **and** chirality are preserved (Meyer's loop hooks the anatomical way);
- uniform scale (`MNI_SCALE`, 1 = millimetres) and a recentring translation
  (`MNI_CENTER`).

The renderer derives camera aspect from the stage's exact CSS rectangle rather than
integer client dimensions, so fractional and zoomed layouts do not stretch one screen
axis. The WebGL drawing buffer may round to whole pixels, but projection remains matched
to the displayed box.

No dataset receives runtime fitting. The source releases use different voxel grids,
so the project never copies 2009a voxel indices into 2009c. Established parsers decode TrackVis voxel-mm vertices through voxel size,
half-voxel offset, orientation, and voxel-to-RAS metadata into RAS+ world
millimetres; adding a second
scene transform would be incorrect. The cortical surface and Jülich regions share the declared 2009c grid. Checked
offline pipelines under [`tools/assets/`](tools/assets/) reproduce the cortical,
region, and association assets from exact upstream sources and reproduce current OR
and SWM JSON from registered recovered TrackVis intermediates. Manual OR/SWM DSI
replays diverged and are retained as evidence, not replacement candidates. Detailed
fibre hashes, affines, derivations, replay classes, and numeric checks are in
[`docs/TRACT_SPACE_PROVENANCE.md`](docs/TRACT_SPACE_PROVENANCE.md). The separate
[`docs/TRACT_REGION_MAPPING.md`](docs/TRACT_REGION_MAPPING.md) record documents the
offline nearest-surface screen, input hashes, qualified/sensitive/rejected outcomes,
and interpretation limits without adding a runtime transform.

## Layout

```
flake.nix            Nix devShell (Node 22 + Go + git); blocks bare `nix develop`
.envrc / .envrc.d/   direnv: `use flake`, then npm install on entry
index.html           semantic Atlas/Lesson shell, drawer, shared stage, and viewer controls
cmd/brain-atlas/     standalone executable flags and process lifecycle
cmd/package-standalone/ six-target release build orchestrator
internal/site/       standalone Vite embed boundary
internal/standalone/ loopback HTTP, browser handoff, and tab-lifecycle shutdown
internal/releasepack/ deterministic archives, checksums, provenance, and validation
src/standalone/      standalone-only browser lifecycle client
src/bootstrap.js     workspace/history, lesson/import, navigation, disclosure, and fallback
src/main.js          lazy Three.js scene, data loading, activity, adapter, and panel bridge
src/activity/        renderer-independent physical travel, seeded impulse, vibration, and timing math
src/lesson/          versioned lesson parsing, catalogs, scene state, and adapter port
src/lessons/         checked-in Obsidian-style lesson content
src/app/             safe DOM/SVG renderers for demos, dialogs, glossary, Markdown, and panels
src/ui/              renderer-independent presentation, workspace, scroll, camera, and demos/ models
src/pathways.js      schematic anterior-pathway control points
src/style.css        responsive editorial UI plus semantic interface color and typography tokens
test/                 focused Node tests for extracted pure behavior
scripts/browser/      replayable Firefox/Chromium UX, accessibility, and performance checks
.github/workflows/standalone-binaries.yml  artifact/nightly/stable release gates
tools/assets/         offline hash-bound anatomical generators, replay printer, and verifier
public/models/       licensed runtime GLB assets, including brain_mni.glb
public/data/entities.json / fidelity.json   stable scene/inspectable IDs and disclosure records
.workbench/           ignored, non-deployed local asset experiments
```

## Lesson contract foundation

The checked-in foundation parses Obsidian-style Markdown: one leading YAML
frontmatter block for metadata (`schema: 2`, optional learning `objectives`,
glossary opt-ins, and declared HTTPS or packaged `asset:` visuals) plus explicit
inert `atlas-scene`, `atlas-cue`, `atlas-callout`, and `atlas-demo` YAML fences as the
domain-specific Markdown extension:

````markdown
---
title: How visual fields cross
schema: 2
status: draft
---

# How visual fields cross

```atlas-scene
id: chiasm
title: Crossing at the chiasm
visual: atlas
camera: lateral
show: [pathway.anterior, region.lgn]
fidelity: [fidelity.anterior-pathway, fidelity.julich-regions]
controls: { mode: look }
layout: dominant
```
````

Headings, lists, and other code fences remain ordinary prose; they never imply
camera or renderer behavior. Inline `[LO: A]` badges link prose claims back to declared
frontmatter learning objectives via interactive popovers, `[[entity:region.fg4|FG4]]`
(or `:R`/`:L` on bilateral entities) links prose mentions to transient 3D highlights and
pills (with optional `autoLabelProse: true` for up to 4 viewport-aware pills),
`atlas-callout` blocks render translucent glass pedagogical panes, `atlas-cue` blocks
choreograph progressive camera, `:L`/`:R`, anterior-subpart, temporary-label,
schematic-marker, conformal overlay, caption, legend, and turntable updates with
optional `trigger` (`scroll|click|both`), segmented `group` bars, and `steps` (`2..8`
ordered storyboard deltas), and `cascade` adds an interactive stage scrubber with
Play/Pause/Prev/Next controls and illustrative traveling-dot wavefronts
(`fidelity.chronometric-cascade`, while `layer.swm` remains strictly zero-mean in place
and Atlas/non-cascade association impulses stay 50/50). Nine CSP-safe `atlas-demo`
widgets (`receptive-field`, `visual-field-lesion`, `image-flip`, `composite-face`,
`methods-explorer`, `cortical-column`, `eye-optics-8ch`, `retinotopic-v1-warp`, and
`gabor-filter`) run from pure zero-DOM modules in `src/ui/demos/` via
`src/app/demos-dom.js` and support **Expand** / **Zoom 2×** inside the interactive
lightbox (`#visual-lightbox-demo-host`). Strict Markdown/YAML/schema validation
rejects raw HTML, unsafe URLs, unknown IDs/actions/versions, and malformed fields with
line/column diagnostics. V2 optionally accepts only `status: draft`; the parsed
lifecycle marker is separate from scientific representation status and cannot be used
to claim that imported content is reviewed or published. Valid scenes normalize to
complete immutable canonical v5 JSON snapshots (upgrading legacy v2–v4 Atlas snapshots
in local storage). Dual-tier endpoint filtering supports all **157 Jülich-Brain v3.0.3
MPM regions** (314 bilateral labels) plus `endpoint.unknown`/`endpoint.ambiguous`, with
`display: isolate | highlight` (dimmed `contextLines` at `contextOpacity: 0..0.5`) and
compound/per-tract `combine: or | and` `rules`. Stable bindings live in
`public/data/entities.json`; geometry and activity status remain separate in
`public/data/fidelity.json` (including `fidelity.lesson-annotations` whenever a scene
or cue draws schematic markers, `surfacePatches`, `streamlineHighlights`, or exact
`labels[].anchorMni` pins). See [`src/lesson/SPEC.md`](src/lesson/SPEC.md) for
the contract.

Lessons can opt into a small global glossary and add validated local definitions.
Dotted-underlined terms offer help at their first eligible prose occurrence: hover
or focus to read, click/tap/Enter/Space to pin or toggle, Escape/Tab/outside activation
to dismiss. Definitions work without WebGL and do not change source downloads.
Long definitions scroll with pointer/touch or Arrow/Page/Home/End while the term is
focused. The checked lesson selects LGN, V1 and optic radiation. No stemming,
cross-format phrase matching or glossary search is provided; automated semantics
checks do not certify every screen reader/device. See
[glossary author guidance](skills/write-lesson.md#optional-inline-glossary) for
selection, local precedence and limits.

The app opens in the exploratory Atlas, restoring its last valid global view when available, not inside a lesson. The retained Viewer
shows **Atlas** edge-to-edge with compact corner icon controls (**Viewer controls**,
**Inspect anatomy**, and **Model & sources**) opening clean dialogs/popovers.
The topbar keeps a persistent 2-mode switcher (**Atlas** | active **Lesson** pill with
**×** close), **Lesson options (`⋯`)**, **Lessons**, and **AI Assistant** across desktop
and mobile. Inside **Lessons**, checked-in **Base lessons** can always be restored to
their shipped defaults, while imported `.md` lessons, AI-created lessons (with editable
titles), and base-lesson edits auto-save in this browser (`brain-atlas.custom-lessons`,
up to 20 lessons / 2 MiB UTF-8, re-validated fail-closed on read/write). **Full reset**
clears local lesson edits/custom lessons, with an unchecked option to also reset Atlas
Home and Saved views. Switching to **Atlas** or closing a lesson with **×** always
preserves your saved Atlas Home view; free scene inspection inside a lesson uses the
inline **Unlock 3D** button right on the stage header without modifying Atlas Home.
Every lesson opens in clean Read mode with an **Edit** button (AI-created
lessons start directly in **Edit mode**, and clicking **Done** exits back to
Read mode while keeping `[DRAFT]` and the unreviewed boundary callout). In
Edit mode, the bottom of each slide displays **Edit slide**, **Insert slide**,
and scoped **Undo** controls (`Undo draft lesson` stays in the top edit bar),
opening a focused inline input inside that slide's footer that updates the
targeted slide or plans and inserts context-aware slides (`1–5`, matched to
scope) with one-step **Undo** and clean **Stop** cancellation.

Global Atlas edits save automatically in this browser's `localStorage` (`brain-atlas.atlas-state`): visible layers,
hemisphere and endpoint filters, actual camera/target, cutaway, tissue, playback request,
and canonical display/selection settings. **Full controls → Reset Atlas** restores and saves
the complete default; **Reset camera** only restores the entry camera. Leaving or closing
a lesson never resets your saved Atlas view. AI prompts, conversation threads, model
preferences, Undo stacks, tab-only companion images, particle queues, and model time are
never saved. A checked or custom lesson URL (`?lesson=<id>`) opens that lesson;
reduced-motion preferences always take precedence.

Storage is local to the browser profile and origin (scheme, host, and port), with no cookies
or network transmission. Changing a standalone server's port means a different storage
origin. Clearing site data removes the saved view; private browsing may discard it. Multiple
tabs use the last successful save, without live synchronization. Unsupported or malformed
records fall back to defaults. If storage is blocked or full, Viewer controls report that
changes may be lost, while exploration remains usable. Saves are debounced and flushed on
page hide or lesson entry; abrupt browser termination can lose recent edits.

**Full controls → Saved views** keeps up to 20 named global Atlas views separately from
last-view autosave. Enter a **View name**, then **Save current** to capture the actual
camera and complete Atlas settings. Select a **Saved view** and choose **Restore** to
make it the current, autosaved Atlas; later edits do not change the named copy. Edit
View name and choose **Rename**, or **Delete** then **Confirm delete**. Cancel deletion
or Escape keeps the view. Reset Atlas and Exit lesson keep named views.

Names are trimmed and Unicode-normalized, limited to 80 UTF-16 code units, and must be
nonempty, without control characters or case-insensitive duplicates. The collection is
limited to 1 MiB of UTF-8 JSON. Invalid/incompatible collections are discarded with a
notice. Storage failures keep changes for this session only; reload may restore older
views, including views whose deletion could not be saved. Multiple tabs can overwrite
one another's collection on the last successful save; there is no live synchronization.
The same profile/origin/port and site-data-clearing limits above apply. These controls
are unavailable during lessons, temporary lesson exploration, or without the 3D viewer.
Named views contain no lesson source, resume state, model time, or particle queues;
there is no upload, sharing, export, or account.

The library registry is `src/lessons/library.json`; it currently contains two lessons.
Each drawer card shows its source summary and scene count, with links to bundled
Markdown, the prose license, and the repository review/citation record (requires
internet). A registry entry or passing validator is not scientific approval or permission
to publish. Existing review-record limitations still apply; no Reviewed badge is inferred.
Lessons declaring external images disclose hosts and media terms in the drawer before
**Start lesson**. Fresh image-bearing routes return to Atlas for that disclosure instead
of making image requests automatically. Neither checked-in lesson declares external images.

For maintainers: add `src/lessons/<id>.md` and one registry record with a unique lowercase
hyphenated ID (not `local`), `license: "AGPL-3.0-only"`, an existing
`docs/lessons/<name>-validation.md` review record, and `media: []` or one `{ id, license }`
record per declared image. Each lesson needs a frontmatter summary. Other prose-license
terms require an explicit publication design change. Verify citations and media rights
in the review record; nonempty metadata alone cannot establish either.
`npm run check:lessons` checks every registered source with the same bounded import
parser/presentation contract. Vite also checks on development startup and every build,
including publication and standalone builds; malformed sources report filename,
line, column, code, and field path. Missing/unregistered sources, duplicate IDs, and
missing license/review metadata fail the check. Review content is human evidence, not
machine certification. No backend, accounts, or content persistence are involved.

The primary checked-in lesson, **Early Vision: Retina to the Cortical Streams** (`src/lessons/retina-to-v1.md`, `schema: 2`), traces vision from optical inversion inside translucent eyes (`cornea`, `iris`, `lens`, `fovea`, nasal `optic disc`, `RNFL` arcs, and split nasal/temporal hemiretinas under toggleable `anterior.optics` rays) across partial chiasmatic decussation and the six-layer LGN to V1, shared extrastriate hubs, and interacting ventral/dorsal cortical streams across an unnumbered orbiting entry (`orientation`, `look` mode) and nine instructional scenes (`cutaway: 0`, explicit short focus labels, schematic `fidelity.lesson-annotations` markers/overlays and chronometric cascades, four packaged dark-mode SVG plates under `public/media/lessons/retina-to-v1/`, five interactive `atlas-demo` widgets — `receptive-field`, `eye-optics-8ch`, `retinotopic-v1-warp`, `cortical-column`, and `visual-field-lesion` — under `fidelity.lesson-demos`, and 18 covered glossary terms). The final `conclusion` scene provides an elevated bilateral closing overview alongside interactive lesion localization; its evidence
and representation limits are recorded separately in
[`docs/lessons/retina-to-v1-validation.md`](docs/lessons/retina-to-v1-validation.md).

The second checked-in lesson, **From Photons to Familiar People: How the Brain
Recognizes Faces** (`src/lessons/face-recognition.md`, `schema: 2`), uses learning
objectives (`A`–`E`) with inline `[LO: X]` badges, glass pedagogical callouts, progressive
mid-scene cues, `:L`/`:R` and anterior-subpart selection, stage captions and legends,
temporary focus labels, schematic `fidelity.lesson-annotations` markers (mid-fusiform
sulcus traces, pSTS/ATL face loci, and clinical lesion markers (in-place halos, subtle 3D rings, and pinpoints)), gentle turntable drift (`look` mode),
six packaged local dark-mode visuals under `public/media/lessons/face-recognition/`, five interactive `atlas-demo` widgets (`retinotopic-v1-warp`, `gabor-filter`, `methods-explorer`, `image-flip`, and `composite-face`, under `fidelity.lesson-demos`), and
optional Jülich-Brain region shells; its evidence and representation limits are recorded
in [`docs/lessons/face-recognition-validation.md`](docs/lessons/face-recognition-validation.md).
The optional Draft marker was removed after curriculum review on 2026-12-17; absence of
`status` makes no machine-readable reviewed or published claim. `src/bootstrap.js` parses
the lesson through the same contract used for local content. Each checked-in lesson opens with an unnumbered topic entry view
before scrolling activates its nine instructional scenes. The LGN view keeps schematic incoming context, the optic radiation, V1, and 22
short-range contours with at least one unordered geometric endpoint assigned to LGN in
frame. The optic-radiation, V1, ventral, and dorsal
scenes use `cutaway: 0` hemisphere-matched cortical clipping and hide right-hemisphere objects to reduce
duplicate visual load; directed LGN→V1 motion remains visible on the independently
derived left contours.

V1 and the three cortical-stream scenes add endpoint-filtered SWM and every named tract
group with a nonzero match under each scene's endpoint and hemisphere policy. The
shared-early query selects 445 association and 794 short-range contours bilaterally;
the left-only V1, ventral, and dorsal views select 138/259, 381/511, and 559/940
association/short-range contours. The filter tests unordered geometric endpoint
membership against all 157 endpoint-classified Jülich-Brain v3.0.3 MPM regions; it does not prove termination or connection
among highlighted regions. Long-tract impulses still use the disclosed 50/50 direction
assumption, and SWM keeps zero-mean vibration.
Fixed-position Previous/Next actions traverse the same sequence and can return to that
entry view. On the final scene, transport announces **Lesson complete**, offers **Review
prediction** for the checked lesson (generic local lessons use **Review opening**), and uses
**Explore in Atlas** to preserve the final rendered camera and canonical filters in the same
lesson-derived Atlas branch. Returning to the lesson retains this completion state and can
still review the exact unnumbered entry view. No-WebGL completion keeps review available and
labels unavailable Atlas exploration without implying it can open. At 700px and below,
enabled **Next** is the one Neural Cyan transport action;
**Explore this scene** and **Model & sources** remain accessible as quieter stage actions,
and active lessons remove local import from the compact topbar. Local Markdown remains
available after **Back to atlas** through **Lessons → Open lesson Markdown**. Wide lesson
headers and controls are unchanged. One
3D stage is shared throughout. The browser root remains fixed; the named, keyboard-
focusable `#page-scroll` region is the sole vertical lesson surface and retains the
native scrollbar. Wide layouts pair a roughly 45–65ch reading rail with a still-dominant pinned stage,
compact layouts keep lesson prose at the 1rem body floor while using a shorter pinned
stage plus a bottom transport bar, and 601–950 px-tall wide layouts reduce canvas height
to preserve the complete model box and a 20 px lower gutter. Long localized or scientific
headings wrap instead of creating horizontal travel; changing instrument values use
tabular numerals. Very short viewports retain the normal-flow fallback.
Changed source/destination filters remain eligible while their anatomy cross-fades
during the first half of a quintic-eased transition. The scene header owns scene
identity and progress. The persistent **Model & sources** control opens the sole
geometry/activity status and provenance surface; the canvas and stage do not duplicate
those records. **Inspect anatomy → Search anatomy** browses the catalog or searches
existing names, abbreviations, descriptions, stable IDs (such as `region.v1`), and
Jülich area identifiers (such as `hOc1` or `CGL`). Hidden entries stay listed but cannot
be selected; use Atlas Viewer controls to enable them. Entries without curated inspector
content say **Anatomy details not yet available**. Geometry status is separate: **Geometry
pending or unavailable** includes deferred, partial, and failed loads; **Geometry loaded**
does not promise visibility through cutaway, endpoint filtering, or occlusion. No-WebGL
results say **3D unavailable; text details only**. Search stays in memory and uses no backend.
Hover or keyboard focus on available anatomy shows the same transient highlight and short
label; mouse click, Enter, or the revealed label opens cited details. A first raw-canvas touch previews and a second activation opens.
Wide details are nonmodal; compact details use a focus-contained bottom sheet. Anatomy cards lead with optional lesson-contextual **In this lesson** notes and **What it does**, placing detailed statuses, limitations, relationships, citations, and licenses inside a collapsed **Representation, limits & sources** disclosure (with inline `(schematic)`/`(mirrored)` status hints in its summary when applicable), and lesson scene cards omit raw stage entity footers. Both close
without changing camera, filters, playback, lesson position, or canonical scene selection.
Close restores focus and the exact lesson-surface position.

Within a lesson, every Atlas entry uses the same top-level surface and temporary
lesson-derived branch with the active filters and exact rendered camera. It grants full
controls without overwriting the persistent global Atlas. **Return to lesson** restores
the stable token and discards temporary edits. **Exit lesson** clears that token and resets
Atlas Home to the authored complete default. No second renderer, canvas, WebGL context,
filter path, or coordinate transform is created. Returning to the same lesson also retains
its reading content rather than rebuilding it. In Atlas, tissue, cutaway, and speed edits
do not restart activity; unchanged **Model & sources** records keep their expanded state.

Library entries use static-safe `?lesson=<id>` routes; the checked-in lessons are
`?lesson=retina-to-v1` and `?lesson=face-recognition`. Atlas uses the base URL.
Browser Back/Forward uses the same 2-mode workspace transition path as visible controls.
Validated imported lessons, AI-created lessons, and customizations to shipped base
lessons auto-save in this browser (`brain-atlas.custom-lessons`, up to 20 lessons /
2 MiB UTF-8) using opaque `custom-<hex>` URL IDs so titles and prompt text never
enter URLs or history. If browser storage is unavailable, full, or holding
quarantined data, `?lesson=local` marks a session-only tab copy that cannot survive
reload; reload returns to Atlas and announces that local content was not retained.

Three.js is dynamically imported only after a WebGL2 probe. If WebGL is unavailable or
renderer initialization fails, Atlas orientation, sources, Lessons, local import, and the
semantic cited anatomy inspector remain usable. Checked or local lessons retain prose,
navigation, fidelity records, and supplementary images without downloading the renderer;
only canvas raycasting and visual highlighting are unavailable.

**Lessons → Import .md** accepts a local `.md` file or pasted source up to 512 KiB
plus optional tab-only local **Companion images** (strict static UTF-8 SVGs `<= 200 KiB`
or raster images `<= 750 KiB`) for unbundled `asset:` visuals.
Validation is non-destructive and uses the same strict contract as the checked-in lesson;
the preview reports title, Draft state, scene/image counts, and external image hosts before
**Open & save lesson** is enabled. Explicit opening replaces the active lesson slot through
the same controller and renderer adapter, auto-saves the validated Markdown (never image
bytes) in this browser's **Lessons** menu, and never uploads anything. After a reload,
unattached companion images show accessible failure UI without issuing `/media/` fallback
requests. A declared HTTPS supplementary image element is created only while its validated
visual is active, after opening (and fresh `?lesson=` routes for base, overridden, or
custom lessons with external hosts return to Atlas for host disclosure first). It remains a semantic DOM figure—not a
WebGL texture—with alt text, caption, credit, source link, no-referrer loading, and an
accessible retry state. When space is tight, the image-error explanation scrolls within
its frame; keyboard users can focus it and scroll to **Retry image**. The caption,
credit, and source link remain outside that scrolling region.
Local imports accept credential-free HTTPS image sources only; checked-in library lessons may also bundle approved `asset:lessons/...` figures under `public/media/lessons/` checked by `npm run check:lessons`. Scripts, styles, frames, raw HTML, unsafe URL
schemes, arbitrary fetches, and undeclared images remain forbidden.

### Contribute a lesson

For self-contained lesson authoring with zero code edits (Workflow 1), attach
[`docs/LLM_LESSON_AUTHOR_PACK.md`](docs/LLM_LESSON_AUTHOR_PACK.md) (regenerated via
`npm run generate:author-pack`) to any LLM session, capture exact scene-mm camera poses
with **Copy camera pose** under Atlas **Viewer controls → Camera**, attach local
**Companion images** in **Open lesson**, and validate offline with
`npm run validate:lesson -- <lesson.md> [--assets-dir <dir>] [--json]`. For repository
contributions and code-level extension guides (Workflow 2), see
[`CONTRIBUTING.md`](CONTRIBUTING.md) and [`skills/extend-lesson.md`](skills/extend-lesson.md).

In **Open lesson Markdown**, validate your pasted or file-loaded lesson, then select
**Download lesson**. The browser downloads `lesson.md` as UTF-8 containing the exact
validated schema-v2 Markdown: prose, comments, citations, scene/cue/callout/demo directives, and image
credits/source links remain intact. This is not an export of your current Atlas camera
or filters, and image files are not bundled. File decoding and the text area's line-ending
normalization happen before validation. Edits or file-load failures require revalidation.
If no download appears, copy the Markdown into a local `.md` file. Downloading does not
open the lesson, contact image hosts, or retain source across reloads.

To propose inclusion in the [repository](https://github.com/brain-atlas/brain-atlas.github.io):

1. Review the file for private information. Check teaching claims against primary
   sources and preserve citations, captions, credits, source URLs, and evidence limits.
2. Fork the repository and add the downloaded source under `src/lessons/` with a
   descriptive filename. Add its teaching-claim/review record under `docs/lessons/`.
3. Propose a matching `src/lessons/library.json` entry using the existing registry
   format. Original prose uses the repository's AGPL-3.0-only terms; confirm you can
   contribute under those terms. Document each image's separate license/permission
   evidence in the registry and review record; credits alone do not establish rights.
4. Run `npm run check:lessons`, `npm test`, and `npm run build:publish`; review the lesson
   visually, including a narrow viewport and the no-WebGL reading path.
5. Submit a normal pull request with the source, registry entry, evidence and test results.
   Maintainers review scientific claims, representation limits, accessibility and rights
   before inclusion. Validation or a registry entry does not certify scientific review
   or authorize publication.

The viewer does not sign in to GitHub, store tokens, submit files, or create pull requests.
The contribution link contains no lesson source. Keep the downloaded file as your local
fallback; GitHub contribution is optional and happens outside the viewer.

## Controls

Use **Lessons** to start/resume the checked reference lesson or open the local workflow. Use
**Open lesson** directly to stage local Markdown by paste or `.md` file, correct positioned
validation errors without losing the active lesson, review the preview/privacy summary,
and explicitly activate it. In compact active lessons, return to Atlas and use **Lessons →
Open lesson Markdown** instead; this keeps continuation dominant without removing local
import. Scroll or use Previous/Next to activate a scene. At completion, review the opening
prediction or carry the final authored scene into Atlas through the same temporary inspection
branch. The reference lesson omits Restart
because its scenes do not yet define replay timelines; **Skip transition** appears on the
stage only while camera motion is active, jumps to the authored destination camera, and
settles activity without accelerating model time.
Pointer drag rotates only when the scene control policy permits it. In normal Lesson
mode, touch swipes scroll `#page-scroll` without rotating the camera. Atlas Home and the
lesson-derived Atlas view grant full orbit, wheel/pinch zoom, right-drag/two-finger pan,
and canonical viewer-filter editing. Use **Inspect anatomy** for an equivalent named keyboard/screen-reader path to each
currently visible reviewed canvas target; focus previews, and activation opens the same
cited detail view. Relationship details show direction, source class, method, status,
confidence, and sources. Association records always say **Undirected · Displayed dataset ·
Qualified · Low confidence**; endpoint filtering creates no new relationship records.
Reduced-motion preference makes authored camera changes
instant, settles activity, disables Play, removes the Skip action, and replaces smooth page
travel with immediate scrolling. Brief color, border, and background transitions remain as
non-spatial state feedback rather than being erased by a blanket CSS override. The renderer also
suspends draws and model clocks while the tab is hidden or the 3D stage is fully
offscreen, preserving explicit Play/Pause intent; visible paused or settled views redraw
only when controls, state, layout, or assets change.

The **Viewer controls** dock keeps global hemispheres, endpoint preset/status, Play/Pause,
activity speed, and Side/Top/Back/Front in **Quick controls**. One **Full controls** disclosure
reveals layer filters, custom all/touches/within/between endpoint queries, **Cutaway**,
**Tissue**, camera actions, Auto-rotate, and Reset. Choosing **Custom query** opens that
disclosure and focuses Query mode. Closing the outer dock on a wide screen returns its space
to the atlas while leaving a keyboard-accessible reopen control; compact screens keep the
bounded stacked panel. Viewer actions, filters,
ranges, label-backed checkboxes, panel close actions, the local-file picker, and
standalone brand/skip/footer navigation links expose at least 44×44 CSS-pixel effective
targets. Inline scientific citations remain ordinary text links within prose.
Structure disclosures, focus, and scroll remain stable while L/R filters change. **Search
Jülich regions** finds all 157 source regions by name, atlas ID, or licensed hierarchy path.
The established 45 remain grouped by teaching stream and enabled by default; 112 optional
atlas regions are grouped by source hierarchy, start hidden, and have no bulk-enable control.
Every structure row names its L/R controls in context and provides a keyboard-operable
combined-hemisphere toggle. Failed hemisphere loads expose keyboard-accessible retry
controls even in guided lessons. Optional region meshes beyond a bounded 16-entry
hidden LRU GPU disposal cache are evicted and disposed automatically when hidden, while
`webglcontextlost`/`webglcontextrestored` listeners suspend and recover active rendering
(and short-range vibration runs in a vertex shader via a `1024×118` RGBA32F
`DataTexture` with dynamic `Uint16` index buffers for dots and indexed `LineSegments`
for endpoint filtering). Prefer a few optional regions at once on constrained devices;
physical phone GPU limits remain unverified. See [performance measurements](docs/PERFORMANCE.md).
Selecting no visualizations is a
valid, labelled state, and any layer can be re-enabled without reloading. Counts and
known/unknown/ambiguous assignment quality update in an accessible status summary.
Lesson mode keeps the fieldset disabled so panel clicks cannot bypass authored state.
Atlas projects its active canonical snapshot into the same panel; filter and display
changes use the same renderer adapter, and keyboard-operable Zoom/Pan actions supplement
pointer and touch camera input. Auto-rotate stays off and hidden in Atlas.
**Full controls → Scene → Labels** enables nine landmark/pathway annotations in
Atlas. Labels follow visible owners and hemisphere filters, avoid one another and
viewport edges, and use leader lines when displaced. Leaders are annotations—not
fibres or biological connections. Transparent shells remain see-through; opaque
geometry and offscreen anchors suppress labels. Dense views may omit labels;
screen-reader text retains enabled-owner names, and **Inspect anatomy** remains
available. Labels stay off by default and in the reference lesson. The two legacy
optic-radiation annotations use left-side anchors only; they do not label measured
right-side anatomy.

## What's real vs schematic

Approximate/schematic elements are fine **as long as they're labelled and the
overall anatomy reads correctly**:

- **Real data — placed in a shared MNI/ICBM RAS-millimetre world frame (without template warping):** the cortical surface (template
  shell); the amber **optic radiation** (HCP-1065 streamlines, re-tracked so they
  terminate at the LGN — sampled tractography, not measured anatomical fibre density); and the
  **LGN** and **V1** region shells (Jülich-Brain).
- **Modeled activity on data-derived geometry:** all eight named association
  bundles carry seeded, inhibited code-like impulses in both directions.
  Diffusion MRI does not measure polarity, so direction is sampled per accepted
  event from an explicit 50/50 assumption for each tract and hemisphere. Each event
  traverses cumulative MNI arc length at 40 mm per display second when the activity
  speed control is 70, so shorter contours finish sooner. This common speed, playback
  scaling, event rate, and refractory timing are illustrative display algorithms—not
  measured spikes, tract-specific physiology, or universal axonal conduction velocity.
  Separately, a qualified inspector link means
  at least 18/180 sampled streamlines in each hemisphere had an unordered endpoint
  nearest to that displayed region shell within both 3 mm and 5 mm. It remains a
  low-confidence proximity observation—not a termination, connection strength,
  function, or direction. “Inhibition” means per-channel refractory self-inhibition
  and recovery, not inhibition between anatomical tracts.
- **Schematic (labelled in the legend):** the anterior pathway (glass-brain
  sculpted sclera-and-cornea shell with iris, biconvex Fresnel lens, hairline optical
  rays, and multi-strand fibrous ribbons weaving through a translucent saddle-shaped
  chiasm sheath to LGN), its flow dots, and the eye markers, plus opt-in conformal
  lesson overlays (`markers[].surface: true`, `surfacePatches`,
  `streamlineHighlights`, and exact `labels[].anchorMni` pins — never patient MRI masks
  or measured tractography disconnections). Anterior and LGN→V1 dots share the same
  cumulative-distance travel contract as long-tract impulses: 40 MNI mm per display
  second at activity speed 70. LGN→V1 event timing remains a physiologically patterned
  but illustrative firing model (superposition + thinning, with refractoriness and
  bursts), not recorded spikes. Biological time is dilated for legibility; the common
  travel speed is not a measured or universal conduction velocity.
- **Undirected activity:** dots on short-range contours follow bounded sinusoids
  around fixed homes on real bilateral contours. Amplitude derives from local
  fibre-length structure, random phase prevents coherent travel, and no endpoint
  clipping biases the contour-parameter mean or assigns a travel direction.
- **Geometric endpoint classes:** `fibre_endpoints.json` assigns both stored ends of
  every association and SWM contour to a supported Jülich MPM label, an explicit
  ambiguous class, or an explicit unknown class. The classifier chooses the nearest
  nonzero MPM label. If its centre is within 2 mm and the label belongs to one of the
  157 endpoint-classified Jülich-Brain v3.0.3 MPM regions (314 bilateral labels), the endpoint is known; a second label within a 0.5 mm distance margin makes
  it ambiguous. The 2009a fibres and 2009c labels share
  RAS millimetres but no template warp or voxel-grid equivalence. Filters preserve
  unordered geometry and cannot establish polarity, termination, connectivity,
  strength, function, probability, or individual anatomy.
- **Mirrored:** the right optic radiation is a sagittal mirror of the left until
  independently generated right-side streamlines replace it. Region,
  association-tract, and short-range contour geometry are real bilateral data.

## Development

The development environment is a Nix flake wired through direnv. From a source
checkout:

```bash
direnv allow      # loads Node 22 + Go + git, then installs npm packages
npm run dev       # Vite development server → http://localhost:5180
```

Without direnv:

```bash
nix develop       # or have Node 22 and Go 1.23+ on PATH
npm ci --ignore-scripts
npm run dev
```

Run the renderer-independent and standalone tests, then build the ordinary
static publication:

```bash
npm test                  # JS renderer-independent state, lesson, and activity tests
npm run check:lessons     # validate checked-in library lessons and registry metadata
npm run validate:lesson -- <lesson.md> [--assets-dir <dir>] [--json]  # validate a draft lesson
npm run generate:author-pack  # regenerate docs/LLM_LESSON_AUTHOR_PACK.md from live catalogs
npm run test:assets       # offline Python asset-contract fixtures (requires cached uv wheels)
CGO_ENABLED=0 go test ./...
go test -race ./internal/standalone
npm run build             # → dist/ for local development
npm run build:publish     # publication guard, then ordinary production build
npm run preview           # serve dist/ on :5180
```

`npm run test:assets` (also included in `npm run test:all`) runs portable asset-contract
fixtures requiring `python3`, `uv`, and offline-cached CPython 3.13.1 with
`tools/assets/requirements.lock` packages. It does not certify the historical byte-exact
asset environment. Before asset regeneration, run `npm run test:assets:environment`; a
host mismatch must fail. See [asset pipeline testing](tools/assets/SPEC.md#testing).

Vite's HMR full reloads can churn the GPU context on this heavy WebGL page. For
stable viewing, use the HMR-free preview:

```bash
npm run build && npm run preview
```

Use `npm run dev` only while editing. If a tab misbehaves after a restart,
hard-reload or reopen it once the server is back. The cortical and region meshes are
decimated specifically to reduce GPU memory pressure.

For GitHub Pages or another public deployment, build from a clean checkout with
`npm run build:publish`. Vite copies every file under `public/`; the publication
guard rejects untracked files (including ignored files), symlinks, and reserved
private-source paths under `public/`. Every ordinary and standalone Vite build
runs that guard, including `npm run build`.

Development and preview default to `127.0.0.1`, not LAN interfaces. Development
HTTP denies `data-local/`, `.pi/`, `.workbench/`, and the three retained
root source ZIPs, including resolved symlink targets. Vite's built-in secret-file
denies remain unchanged. Restart existing servers to adopt configuration changes.
`data-local/` is ignored and reserved for private inputs; no source migration or
backup is performed automatically. Never serve the repository root with a generic
file server. Review authored imports/assets and build plugins: these guards are
not a sandbox for arbitrary source-reading or forced asset inlining. See
[`docs/SECURITY_REVIEW.md`](docs/SECURITY_REVIEW.md) for the precise boundary.

### Build standalone binaries from source

Build one host executable containing the reviewed production page, anatomical
assets, licenses, and notices:

```bash
npm run build:standalone
./build/brain-atlas           # Windows: .\\build\\brain-atlas.exe
```

The build forces `CGO_ENABLED=0`; Node and Go are build-time requirements only.
To reproduce all six release archives, checksums, and provenance:

```bash
npm run build:release -- --label ci-local
npm run verify:release -- --label ci-local
```

The release workflow and maintainer procedure are documented in
[`docs/RELEASES.md`](docs/RELEASES.md). Do not manually move `nightly`, publish a
`v*` tag, or alter an existing stable release without the repository's approval
and verification gates.

## AI-assisted development

Generative AI coding assistants supported software implementation, test creation,
documentation, research organization, and code review. Their suggestions were
human-directed and treated as drafts. The human maintainer made the scientific
and product decisions, reviewed and tested changes, verified cited sources, and
remains responsible for the software and its claims. AI systems are not credited
as authors.

The deployed viewer downloads and runs no generative AI model unless you
explicitly opt into the on-device **AI Assistant**. The viewer never sends
prompts, lesson content, imported Markdown, anatomy data, or other user content
to a server-side AI service.

## Citing the viewer

Use [`CITATION.cff`](CITATION.cff) to cite the software, including the release or
commit used. Academic work that uses the anatomical content should also cite the
relevant source datasets and methods listed in [`DATA_LICENSES.md`](DATA_LICENSES.md).
Citing this viewer does not replace the required dataset citations or the WU-Minn
HCP acknowledgment.

## Data sources and licensing

This viewer is intended for **noncommercial** research, education, and personal
use. Its Jülich-Brain-derived region surfaces are licensed under
[CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/), which
does not permit commercial use.

Principal sources:

- Cortical surface (`public/models/brain_mni.glb`): marching-cubes shell of the
  **MNI152NLin2009cAsym** 1 mm brain mask, distributed through
  [TemplateFlow](https://www.templateflow.org/) and decimated for the web.
- Optic radiation (`public/data/or_fibres.json` + `public/data/or_fibres.bin`): left streamlines re-tracked with
  **DSI Studio** on the official **HCP-1065 1 mm nonlinear ICBM152-2009a FIB**,
  using 2009c Jülich V1/LGN masks with matched qform/sform world matrices, then
  resampled; three streamlines were removed by the project's >18 mm V1-centroid
  rule.
- Association tracts (`public/data/tracts.json` + `public/data/tracts.bin`): selected and resampled from the
  **HCP-1065 Population-Averaged Tractography Atlas** (Yeh 2022), in ICBM 2009a
  Nonlinear Asymmetric RAS+ world millimetres. The geometry-free
  `public/data/tracts_metadata.json` is an exact checked projection used to defer the
  full geometry until a named tract is visible. `tools/map_tract_regions.py` compares
  their unordered display endpoints with the shipped Jülich shell triangles offline;
  `docs/data/tract_region_mapping.json` freezes the descriptive result.
- Short-range tractography contours (legacy SWM, `public/data/swm_fibres.json` + `public/data/swm_fibres.bin`): short bilateral
  contours re-tracked on the same HCP-1065 FIB from a 2009c TemplateFlow-derived
  historically named superficial-WM seed with matched qform/sform world matrices, filtered by
  GM-ribbon endpoints, deterministically sampled, and resampled. The seed/ribbon
  used whole-volume GM/WM maps, not a cerebral-only exclusion. A pinned offline
  coarse-compartment audit found 3,447 of 15,000 contours touching the combined
  source “Cerebellum and Midbrain” compartment; this is screening evidence, not
  certified anatomy. Public geometry and endpoint filters remain unchanged.
  See [audit scope and limits](docs/TRACT_SPACE_PROVENANCE.md#swm-source-compartment-screening).
- Region shells (`public/data/regions_default.glb` and `public/data/regions/*.glb`): 314 bilateral meshes (90 default, 224 optional) adapted from all
  157 base regions in the **Jülich-Brain v3.0.3** maximum probability map. The checked
  `public/data/julich_regions.json` binds source XML identities, bilateral labels, six
  GapMaps, and licensed hierarchy paths; six identities absent from that hierarchy stay
  explicitly unresolved. Legacy `public/data/regions.json` retains the original 45-region
  teaching/default projection for endpoint-artifact compatibility.
- Fibre endpoint classes (`public/data/fibre_endpoints.json`): deterministically
  generated from the same exact Jülich MPM plus the checked association/SWM order and
  preset catalog. The source NIfTI is hash-verified during offline generation and is
  not redistributed. `public/data/fibre_filter_presets.json` defines four strict
  unordered geometric queries: two (`fibre-filter.ventral` and `fibre-filter.dorsal`) are
  referenced directly in the shipped lesson, while `fibre-filter.extrastriate` (matching
  Scene 5's eight-region query) and `fibre-filter.integrated-stream` are available in the
  Atlas explorer.
- Rendering: [three.js](https://threejs.org/) (MIT).

The checked offline tooling never downloads sources implicitly or overwrites
`public/`. Pre-packing cortex, region, and association outputs (`generatorOutput`
identities) regenerate byte-for-byte from hash-registered upstream files, while
`scripts/pack-binary-assets.mjs` deterministically produces the packed `.glb` and
`.bin` runtime assets checked by `verify-current`. OR and SWM preparation and post-processing are also
byte-exact, but the surviving DSI Studio execution is not replay-deterministic for
the registered legacy runs: OR remained class 4 (`216→215`, with a clean repeat of
`234→233`, versus recovered `223→220`), and SWM remained class 3 despite producing
the required `200,000→15,000` shape. Current OR/SWM assets therefore remain tied to
their exact recovered TrackVis intermediates. No replay output replaced public data.

See [`DATA_LICENSES.md`](DATA_LICENSES.md) for source links, citations, license
terms, modification disclosures, and the required WU-Minn HCP acknowledgment.
See [`docs/SCIENTIFIC_TRACEABILITY.md`](docs/SCIENTIFIC_TRACEABILITY.md) for the
layer-by-layer separation of anatomical data, derivation, modeled activity,
display choices, assumptions, and known fidelity gaps, and
[`docs/TRACT_SPACE_PROVENANCE.md`](docs/TRACT_SPACE_PROVENANCE.md) for fibre source
hashes, affines, recovered processing, and numeric coordinate-correspondence checks.
See [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md) for software and model
notices.

Copyright © 2026 Steve Hay. Original project code and documentation are
licensed under the [GNU Affero General Public License v3.0](LICENSE)
(`AGPL-3.0-only`). Modified
versions made available over a network must offer their corresponding source as
required by the AGPL. This license does not relicense third-party software, data,
or models, which remain under their respective terms.

## Project status

The viewer currently renders the MNI cortical shell, real bilateral Jülich region
meshes, optic-radiation streamlines, association tracts, and short-range
tractography contours. The biologically directed visual pathway retains one-way
travel; every named long association tract uses disclosed stochastic 50/50
population impulses; short-range contours retain direction-neutral vibration.
Atlas and lesson scenes can filter association/SWM lines, endpoints, and eligible
activity through one categorical unordered-endpoint query without adding a transform.

See [`docs/FUTURE_FEATURES.md`](docs/FUTURE_FEATURES.md) for researched future
directions and [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for the current
design and architectural review. Actionable work belongs in GitHub Issues;
approved implementation plans belong in [`docs/plans/`](docs/plans/).
