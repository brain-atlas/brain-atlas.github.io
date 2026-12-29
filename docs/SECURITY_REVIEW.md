# Pre-publication security review

**Date:** 2026-07-20; local-import boundary updated 2026-07-21; standalone
loopback-server boundary added 2026-07-22; binary release pipeline added
2026-07-23; explicit local lesson export added 2026-10-15;
private-source development/publication guards and bounded glossary metadata added 2026-10-16;
opt-in local browser-LLM security review and sharded model mirror added 2026-12-21

**Scope:** Static viewer, optional standalone workstation executable, local
lesson-import boundary, declared supplementary images, tracked/deployed assets,
npm and Go build chains, GitHub Actions Pages deployment, standalone artifact
and release publication, and repository/organization controls.

**Tracking:** GitHub Issues and PRs (historical decisions: `brain-atlas-7zf`, `brain-atlas-qjh`, `brain-atlas-is9`; release-channel decision `brain-atlas-3mw`)

## System boundary and trust model

The public production deployment has no server application, accounts, cookies,
or personal-data collection. Local paste and file controls parse lesson source
only in the browser; they do not submit or upload it. GitHub Actions converts the
reviewed Git tree into a static `dist/` artifact; GitHub Pages serves it; an
untrusted browser parses the HTML, JavaScript, JSON, OBJ, and GLB files.

The optional workstation executable adds an ephemeral local server, not a public
backend. It embeds the reviewed static artifact, binds an OS-assigned loopback
port, and uses one process-random HttpOnly session cookie solely to authenticate
a held page-lifecycle request. It stores no application or personal data.

A second Actions workflow turns that reviewed embed into six unsigned platform
archives. Its read-only build job hands one checksum/provenance-validated
artifact to separate write-scoped publication jobs. Successful `main` builds may
advance one mutable nightly prerelease; deliberate `v*` tags may create stable
releases that the workflow never mutates after publication.

```text
maintainer -> Git/GitHub -> Actions build -> Pages artifact -> visitor browser
                         npm registry ----^                  ^  ^
                         GitHub actions ---------------------|  |
local Markdown file/paste -> strict in-browser parser ----------|
declared HTTPS image host <--- explicit lesson activation ------|

reviewed Git tree -> standalone Vite build -> CGO-free Go embed -> local executable
                         |                         |                   |          ^
                         v                         v                   v          |
               six normalized archives -> checksums/provenance -> GitHub release
                                                                    |
                                                                    v
                                                      loopback static files + authenticated
                                                            page-lifecycle stream
```

Trust boundaries exist at maintainer authentication, GitHub repository writes,
npm package retrieval, reusable GitHub Actions, the Pages deployment artifact,
standalone binary build/distribution, the Actions artifact handoff, write-scoped
nightly/stable publication, the workstation loopback listener, browser parsing
of published and user-supplied lesson data, and the optional HTTPS image
hosts disclosed by an imported lesson.

## Security losses and hazardous states

| ID | Loss to prevent | Hazardous state |
|---|---|---|
| L-1 | Visitors execute unauthorized code | An unreviewed or tampered artifact is deployed |
| L-2 | Private or unlicensed material becomes public | The artifact contains secrets, ignored experiments, or unintended assets |
| L-3 | Viewer availability is materially degraded | Malformed or unbounded data exhausts browser resources |
| L-4 | Scientific or attribution integrity is lost | Code, anatomy, provenance, or notices are altered without review |
| L-5 | Local source or browsing context is disclosed unexpectedly | A staged lesson uploads data or contacts an image host before explicit activation, or sends a referrer |
| L-6 | A local launcher is exposed or controlled beyond its intended page lifetime | The standalone server binds a non-loopback interface, accepts an unauthenticated lifecycle request, serves unreviewed adjacent files, or leaves an orphan process |
| L-7 | Users receive a binary that does not match its reviewed source/channel | A stale run advances nightly, a partial/mixed asset set is exposed without commit labels, a checksum/provenance mismatch is ignored, or a stable tag/release is overwritten |
| L-8 | Local browser-LLM integration expands code-execution or network authority beyond intended scope | Runtime CSP enables JS `eval`/`new Function` or `blob:` scripts, loads executable WASM from a remote origin, falls back to unallowlisted hosts, or fetches weights before explicit opt-in |
| L-9 | Private URLs, tokens, or prompts leak into browser storage or off-device hosts | Signed/authenticated model URLs or query-string tokens persist in Wllama OPFS metadata/filenames, or user prompts/local lesson source leave the browser |
| L-10 | Model weights or GPU allocation degrade viewer stability or cloud spend | Concurrent WebGL + LLM GPU allocation triggers `webglcontextlost` or tab crashes, OPFS retains unmanageable cached shards with no clear control, or unbounded egress exceeds budget |
| L-11 | Unreviewed AI output is mistaken for curated scientific evidence | LLM explanations lack prominent mistake disclosure, ad-hoc commands bypass schema/entity/coordinate validation, or generated prose modifies curated atlas/lesson traceability records |

In-browser AI-generated/AI-revised lessons (`src/llm/lesson-composer.js`)
preserve L-8, L-9, and L-11: scene geometry/controls serialize deterministically
from validated canonical v5 snapshots (never raw LLM YAML), prose is sanitized
before Markdown assembly (stripping HTML/scripts, unsafe URI schemes, undeclared
image embeds, code fences, and raw `fidelity.*` tokens), every AI draft is forced
to `status: draft` with a mandatory `AI-generated · may contain mistakes ·
unreviewed` boundary callout, activation passes fail-closed through
`validateLessonImport()`, curated checked-in lessons are never modified on disk,
and threads, prompts, standalone Atlas explanations, model choices, and Undo
stacks stay strictly in memory (only sanitized prose embedded inside validated
draft lessons is saved in browser storage). As approved in [brain-atlas#66](https://github.com/brain-atlas/brain-atlas.github.io/issues/66),
validated user/imported lessons, AI-created lessons, and base-lesson overrides
auto-save in bounded `localStorage` key `brain-atlas.custom-lessons`
(`src/ui/lesson-storage.js`: `schemaVersion: 1`, max 20 lessons, 2 MiB UTF-8
pre-parse cap, exact-key envelope/record checks, fail-closed re-validation via
`validateLessonImport()` with AI draft boundary enforcement, quarantine of
invalid entries, no upload/backend/CSP expansion, and tab-only companion images).

The primary adversaries are opportunistic web attackers, malicious local
software or pages probing loopback, a compromised maintainer account, and a
compromised npm package or reusable Action. The main unsafe control actions are
deploying from an unauthorized ref, building code that does not match the
lockfile, granting build steps a deployment token, publishing more than the
reviewed artifact, promoting a stale/partial release, mutating a stable release,
or relaxing the standalone loopback/authentication boundary.

## Controls verified

- Browser-visible author content is projected through an allowlisted view model and
  inserted with `createElement`/`textContent`; author HTML, unsafe URL schemes,
  undeclared images, scripts, styles, and frames are rejected.
- The repository-owned static lesson registry uses that same bounded validator at
  development startup and build time. Exact registry fields, safe nonreserved IDs,
  source membership, prose/media-license metadata and local review-record existence
  are checked; metadata does not certify rights or scientific review. Library Markdown
  links resolve to bundled inert source; review/citation links explicitly open GitHub.
  Fresh image-bearing routes return to Atlas for host disclosure before explicit Start,
  and initial Atlas preparation creates no declared image elements. No new network
  API, persistence, script authority, dependency, or CSP permission is introduced.
- Local source is bounded to 512 KiB and validated all-or-nothing through the same
  strict parser/presentation path as checked-in content. Editing invalidates a valid
  preview; only explicit **Open & save lesson** activation replaces the active lesson
  slot. Validated imported, AI-created, and overridden base lessons auto-save in
  `localStorage` key `brain-atlas.custom-lessons` (`schemaVersion: 1`, max 20 entries,
  2 MiB UTF-8 pre-parse cap, non-destructive read-only quarantine on unrecognized/invalid
  entries, fail-closed `validateLessonImport()` on every read and write with
  `allowDeferredLocalAssets: true` for previously validated safe `asset:` paths — never
  storing image bytes or AI chat/prompts/model choices/Undo stacks; raw prompts,
  threads, model choices, and Undo stacks stay in memory, while validated
  saved lesson Markdown includes sanitized grounded prose).
  History and URLs store only a versioned mode, checked base ID, opaque random
  `custom-<hex>` ID (never lesson titles or prompts), or opaque tab-local `local:<n>`
  key. Fresh `?lesson=` routes across shipped base, overridden base, and custom lessons
  with external image hosts return to Atlas for host disclosure and explicit Start. When
  storage is unavailable, full, or holding quarantined data, `?lesson=local` marks a
  tab-only session that returns to Atlas on reload. This path adds no upload, backend,
  messaging, or credential handling.
- Optional glossary metadata passes the same standalone schema/parser before activation.
  Global IDs are opt-in; local replacements are lesson-scoped. Lists/effective terms
  are bounded to 64, aliases to eight, spellings to 80 Unicode code points and
  definitions to 600; the 512 KiB source limit remains. Unknown references, duplicate
  IDs and Unicode case-insensitive spelling collisions fail closed. Escaped literal
  matching never interprets author regexes; DOM buttons/descriptions use text nodes,
  including markup-looking definitions. Glossary content creates no URL, HTML,
  external request, persistence, dependency, or CSP exception. Browser tests exercise
  hostile-looking definitions, all-or-nothing import and no external traffic.
  This validates shape/safety, not the scientific truth of local definitions.
- Last global Atlas settings use `localStorage` key `brain-atlas.atlas-state`, with
  envelope version 1 around canonical snapshot v2. `src/ui/atlas-storage.js` treats
  storage as untrusted: a 131,072-code-unit limit precedes JSON parsing, exact envelope
  keys/version and existing canonical shape/catalog validation precede use, and only
  instant `atlas`/`dominant`/`explore` state with bounded finite camera coordinates is
  accepted. Invalid/unknown records are removed only at this key; no guessed migration
  or arbitrary object application occurs. Getter/read/write/remove exceptions become
  explicit persistence notices, not renderer failures. Only global Atlas edits save;
  lesson source, temporary inspection, history/resume tokens, particle queues and clocks
  remain excluded. Reset Atlas and Exit replace this record with defaults. No cookie,
  network API, CSP change, dependency or server-side storage is added. Stored settings
  are not encrypted or secret from other same-origin scripts. Browser clearing/private
  mode, origin/standalone port changes and failed writes can prevent restoration;
  concurrent tabs are last-successful-save with no live synchronization. See
  `test/atlas-storage.test.js` and `scripts/browser/home-persistence.spec.cjs`.
- Named global Atlas views use a separate exact v1 `brain-atlas.saved-views` envelope
  with only `{ schemaVersion, views: [{ name, snapshot }] }`. The shared Atlas validator
  enforces the same canonical/catalog/camera boundary. Collection input is capped at
  1 MiB UTF-8 before JSON parsing; output has the same cap. At most 20 records carry
  trimmed NFC plain-text names of 1–80 UTF-16 code units, no control characters, and
  no lowercase-normalized duplicates. Unknown fields (including lesson source), versions,
  references or invalid records reject the whole collection; removal affects only this
  key. Names render through text nodes/options, never HTML or URLs. Workspace/readiness
  guards prohibit capture/restore/mutation from lessons and temporary exploration;
  no-WebGL hides/disables these actions. Inline named confirmation precedes deletion.
  Failed writes retain session-only changes and warn that reload may restore older data.
  Reset Atlas/Exit do not delete the named collection. It shares the unencrypted,
  origin/profile/port, clearing and last-successful-save cross-tab limits above; no
  new network transmission, cookie, CSP permission, dependency or source storage is
  introduced. Tests: `test/atlas-saved-views.test.js` and
  `scripts/browser/home-saved-views.spec.cjs` (including history/fallback transitions).
- Explicit **Download lesson** / **Download .md** exports only the frozen validated
  source as UTF-8 `<safe-title-slug>.md` (sanitized lowercase ASCII slug capped at 48
  characters, falling back to `ai-draft-lesson.md` / `lesson.md`) using a temporary Blob
  URL. No HTML rendering, image fetching, source-bearing URL, upload, token or
  extra storage capability is added. Edits, file-read starts and failures invalidate
  the candidate; failed download retains source for manual copy/retry. Browser download
  completion cannot be attested by the app. The repository contribution link is fixed,
  opens with `noopener noreferrer`, and preserves manual rights/scientific review.
  Downloaded source can contain private prose/comments: users must inspect it before
  sharing. This export neither certifies content nor changes CSP or GitHub permissions.
- Anatomical geometry/data requests and executable WASM remain same-origin and use established JSON, OBJ, and GLB
  parsers. Imported supplementary media may request only declared credential-free
  HTTPS image/source URLs after activation. Images use semantic DOM rather than
  WebGL textures, `referrerpolicy="no-referrer"`, lazy loading, complete attribution,
  and accessible failure/retry handling; there is no arbitrary `fetch`, `eval`,
  dynamic script insertion, or third-party runtime code.
- Tracer and short-range contour GPU buffers have explicit upper bounds. Canonical
  visibility starts each bilateral region mesh pair and the SWM dataset at most once,
  so a direct lesson does not parse unrelated independently packaged geometry.
- A restrictive Content Security Policy limits scripts to same-origin plus
  `'wasm-unsafe-eval'` (keeping JS `eval`/`new Function` and `blob:` scripts
  forbidden), limits workers to `'self' blob:`, limits connections to
  same-origin plus the single pinned read-only model mirror
  (`https://d1cnhgeb5miioy.cloudfront.net`), permits general external HTTPS hosts
  only in `img-src` (plus the single pinned CloudFront mirror origin in
  `connect-src`), and
  disables objects, base-URL changes, and form submission.
- `window.__view` is guarded by `import.meta.env.DEV`; verification ensures the
  production bundle does not contain the debug interface.
- `npm audit` reports zero known vulnerabilities. The lockfile resolves packages
  only from `https://registry.npmjs.org/` and records integrity hashes.
- The Pages build uses `npm ci --ignore-scripts`, audits dependencies, and runs
  the repository's publication guard.
- Reusable Actions are pinned to full commit SHAs. The build job has only
  `contents: read`; only the dependent deployment job receives `pages: write`
  and `id-token: write`.
- The Pages workflow triggers only on `main` or manual dispatch, does not deploy
  pull requests, uploads only `dist/`, and uses the protected `github-pages`
  environment.
- The standalone workflow builds on pull requests, `main`, `v*` tags, and manual
  dispatch, but its build job has only `contents: read`. It installs locked Node
  dependencies, uses the Go version contract from `go.mod`, runs dependency audit,
  Node-driven build/publication-isolation checks, and Go tests/race/vet checks,
  verifies ordinary/standalone production separation, repeats deterministic
  six-target packaging, requires a clean source state (also recorded in
  provenance), smoke-tests the extracted static Linux executable, and retains
  the exact artifact for 14 days. Application `npm test` remains a required local
  gate, not a workflow step.
- Only ref-gated dependent publication jobs receive `contents: write` and the
  job-scoped GitHub token. Pull requests and manual dispatches cannot publish.
  Every reusable Action is GitHub-owned and pinned to a full SHA; checkout never
  persists credentials.
- Release archives use `CGO_ENABLED=0` and standard-library normalized writers.
  Each archive contains the executable and reviewed notice files; exact
  provenance records commit, timestamp, clean/dirty source state, toolchains,
  targets, sizes, and digests; sorted SHA-256 checksums cover all six archives.
- Nightly uses draft-aware release discovery so a verified pending draft cannot
  be mistaken for an absent channel by GitHub's published-only REST endpoint. It
  uploads commit-scoped names without `--clobber`, verifies GitHub's
  server-reported size/digest, rechecks current `main` before promotion, rereads
  tag/release/main state before cleanup, and cleans only complete managed-nightly
  names after the new set is usable. Stable publication verifies
  the pre-existing version tag, validates a complete draft, and re-resolves the
  tag after publication. Published releases are read-only; any retry or final
  state mismatch fails visibly.
- Dependabot monitors npm and GitHub Actions dependencies; CODEOWNERS identifies
  the maintainer for review.
- The repository permits only GitHub-owned reusable Actions, requires full
  commit-SHA pinning, defaults workflow tokens to read-only, disables unused
  Projects, and enables vulnerability alerts and automated security fixes.
- Secret-pattern scans found no credentials in tracked files or the private
  development history. The production build emits no source maps or symlinks.
- `scripts/check-publish.mjs` rejects untracked files (including ignored files),
  symlinks and reserved private-source paths under `public/`. The shared Vite
  plugin runs this check for every ordinary/standalone build, rejects private
  module loads, and checks emitted assets' original filenames before writing.
  Reserved paths are `data-local/`, `.pi/`, `.t3/`, `.workbench/`,
  `10.12751_g-node.be5e62.zip`, `hcp1065_avg_tracts_trk.zip`, and
  `mni_icbm152_nlin_asym_09a_nifti.zip`. Both fresh publication trees were checked
  for these paths and symlinks; source files remain outside publication outputs.
- Development and preview default to IPv4 loopback. Development middleware denies
  reserved paths before Vite handles direct, encoded, `/@fs/`, query-bearing, or
  trailing-slash requests; it checks both repository/public paths and resolved
  symlink targets. Vite's built-in secret-file denies are not replaced. Synthetic
  HTTP regressions cover GET/HEAD, and real-root HEAD checks verify root archives
  are denied while the app and public entity catalog remain available.
- The standalone build runs the same publication guard, adds lifecycle code only
  under its explicit build flag while retaining Vite production mode, embeds the
  complete output with `go:embed`, and
  forces `CGO_ENABLED=0`. The ordinary Pages artifact contains no lifecycle
  module or endpoint marker. The Go module has no third-party modules; the
  executable's Go runtime/standard-library license is reproduced in
  `THIRD_PARTY_NOTICES.md`.
- The executable accepts only explicit loopback hosts and defaults to
  `127.0.0.1:0`; wildcard, LAN, empty-host, and public DNS addresses fail before
  listen. Static delivery allows GET/HEAD only, exposes no directory outside the
  embedded artifact, requires revalidation for every response to prevent stale
  fixed-port code, and adds CSP (including `frame-ancestors 'none'`), no-sniff,
  no-referrer, and frame-denial response headers.
- The root response sets a process-random `HttpOnly; SameSite=Strict` session
  cookie. Only a same-origin request with that value can join the held lifecycle
  stream. There is no CORS grant or explicit shutdown API. Auto-shutdown remains
  unarmed until a valid page connects; multiple pages are counted, reconnects
  cancel stale grace timers, and OS cancellation closes active request contexts.
- Browser launch uses fixed GOOS commands with argument arrays rather than a
  shell. Launch failure is nonfatal and helper-process exit never determines
  server lifetime.

## Residual risks and operational requirements

- Private-source protection assumes trusted authored source and build plugins.
  It is not a filesystem sandbox or content classifier: renamed/copied bytes,
  custom plugin reads and forced HTML/CSS asset inlining can bypass filename-based
  emission checks. Never reference private inputs from application HTML/CSS/JS;
  review artifact contents before publication. Source acquisition/migration and
  independent backup verification remain separate operations. Git ignore is not
  access control. Do not use a generic repository-root file server or expose Vite
  with `--host`; restart existing servers after changing this configuration.

- GitHub account and organization security remain the highest-value controls.
  Require two-factor authentication for organization members before adding
  collaborators, use least-privilege roles, and review repository access.
- GitHub Pages does not provide project-controlled response headers. The meta CSP
  provides useful browser enforcement but cannot set every header directive,
  including `frame-ancestors`. The standalone server adds those headers locally;
  this does not change the Pages limitation.
- Standalone binaries are not signed, notarized, or installed by this project.
  Users must obtain archive, checksum, and provenance from the project release
  or build from source. Checksums detect corruption/mismatch but do not replace
  code signing or protect against a compromised release account. macOS guidance
  requires checksum verification first, prefers Apple's one-time Privacy &
  Security override, scopes any `xattr -d` fallback to the verified executable,
  and never disables Gatekeeper or recommends recursive quarantine removal.
- The nightly tag and release are intentionally mutable. Commit-scoped names,
  provenance, server-reported digests, stale-main checks, serialized promotion,
  and cleanup-last ordering limit mixed/stale publication, but consumers who
  need a permanent record must use a versioned stable release. Repository-wide
  immutable-release enforcement remains off because it would freeze nightly;
  stable immutability depends on workflow and maintainer policy. A concurrent
  privileged tag move can still create a brief mismatch between the last check
  and a GitHub state transition; final-state checks detect it but cannot make
  separate GitHub API operations atomic. Treat such a failure as an account/
  repository release-security incident, not as a normal retry to edit away.
- Loopback HTTP is intentionally unencrypted because the embedded viewer has no
  account or confidential server state. Other software running with local-user
  privileges can still probe localhost. The random strict cookie, dynamic port,
  embedded-only filesystem, absent CORS grant, and lack of privileged APIs limit
  that boundary; this is not a sandbox against a compromised workstation.
- Browser page teardown is an operational signal, not a browser-process API.
  Reloads and transient disconnects receive a grace period, and `-stay-open` or
  Ctrl+C provides an explicit fallback. A browser or OS defect could delay
  disconnect detection and leave the local process running until interrupted.
- The browser necessarily receives the complete public anatomical datasets.
  They provide no confidentiality boundary and must remain suitable for public
  redistribution.
- Large but bounded public data files can cause slow loading or memory pressure
  on low-resource devices. Direct lessons defer unrelated region meshes and SWM.
  Association metadata loads separately from geometry; the complete association
  geometry loads when a named tract first becomes visible. Atlas Home deliberately
  requests the complete authored default, including association geometry. This is
  an availability/performance limitation, not a server compromise path. See
  [`PERFORMANCE.md`](PERFORMANCE.md) for measured emulation and unverified physical-device limits.
- Opening a lesson that declares external images reveals the learner's IP address
  and ordinary transport metadata to the listed hosts. The import preview discloses
  those hosts before activation and requests omit the page referrer, but the static
  meta CSP cannot generate a per-lesson host allowlist. Learners may decline to open
  the lesson; text, attribution, image-error fallback, and no-WebGL use remain usable.
- A declared image host controls response size and may serve a very large or slow image,
  consuming learner bandwidth or browser decode memory. The semantic `<img>` boundary
  prevents it from becoming executable lesson code, but the app intentionally does not
  prefetch through a privileged client to inspect content length. Host disclosure,
  explicit activation, browser image handling, lazy loading, and accessible failure are
  the current mitigations; untrusted lessons should use appropriately sized media.
- Dependency major versions are intentionally not upgraded during this review.
  Zero known vulnerabilities were reported; Dependabot and future focused
  compatibility testing remain required.
- The Ubuntu standalone release job does not rerun `npm test`; decision
  `brain-atlas-ek3` chose not to run a partial Node suite in release CI.
  Maintainers must run the complete portable application/asset-contract suite
  locally before integration, with its cached Python scientific dependencies.
  Historical byte-exact host certification is now the separate
  `npm run test:assets:environment` gate, mandatory before asset regeneration
  and still enforced inside regeneration commands. The remote release job
  independently keeps dependency audit, publication isolation, Go/race/vet,
  deterministic packaging, bundle validation, and extracted-binary smoke
  controls. This local-only Node gate remains a residual process dependency,
  not an enforced GitHub status check.
- A compromised maintainer or GitHub organization owner could authorize a
  malicious deployment. The organization does not currently require two-factor
  authentication; require it before adding collaborators. Before publication,
  enable Pages from GitHub Actions and private vulnerability reporting, then
  protect `main` against deletion and force pushes after the clean-root push.

## Opt-in local browser-LLM assistant and sharded model mirror (implemented — 2026-12-21)

This section documents the implemented security, CSP, AWS mirror, and
scientific-honesty boundary for the opt-in in-browser LLM assistant
(historical plan `2026-12-21-local-browser-llm-assistant-plan.md`,
tracked in [Issue #60](https://github.com/brain-atlas/brain-atlas.github.io/issues/60)).
Runtime CSP, standalone cross-origin isolation headers, `.wasm` MIME mapping,
same-origin `wllama.wasm` bundling, integrity verification, scoped OPFS cache
controls, fail-closed command validation, and text-only UI rendering are
implemented and verified in source; release publication and E2E evidence are
tracked in [Issue #60](https://github.com/brain-atlas/brain-atlas.github.io/issues/60).

### Implemented CSP and runtime controls

- **CSP (verified in [`index.html`](../index.html) and [`internal/standalone/handler.go`](../internal/standalone/handler.go)):**
  - `index.html:5`: `default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; connect-src 'self' https://d1cnhgeb5miioy.cloudfront.net; object-src 'none'; base-uri 'none'; form-action 'none'`
  - `internal/standalone/handler.go:15`: identical, plus `; frame-ancestors 'none'`.
- **Directive semantics:**
  - `script-src 'self' 'wasm-unsafe-eval'` — permits WebAssembly compilation
    only. JavaScript `eval`/`new Function` and `blob:` scripts stay forbidden;
    the CSP-safe recursive interpreter in `src/lesson/schema-validator.js`
    remains unchanged.
  - `worker-src 'self' blob:` — **residual risk note:** `@wllama/wllama@4.1.0`
    constructs `blob:` Web Worker URLs from bundled JS worker strings
    (`LLAMA_CPP_WORKER_CODE`, `OPFS_UTILS_WORKER_CODE`,
    `RPC_TRANSPORT_WORKER_CODE`) and Emscripten WASM glue inside the pinned
    same-origin package, then instantiates same-origin `wllama.wasm` inside
    those workers. This expands `worker-src` only (`script-src` still forbids
    `blob:` scripts, `eval`, and `new Function`).
  - `connect-src 'self' https://d1cnhgeb5miioy.cloudfront.net` — single pinned
    read-only CloudFront OAC mirror origin. No Hugging Face fallback is allowed.
    Optional user-supplied `localModelBlobs` loading makes zero external weight requests (same-origin runtime JS/WASM still loads locally).
  - **Executable WASM stays same-origin (`'self'`):** `wllama.wasm`,
    `@wllama/wllama-compat/wasm/wllama.wasm` (for Safari/iOS or browsers missing
    JSPI/relaxed SIMD), and `src/llm/blood-core/browser_llm_core.wasm` are
    bundled inside the reviewed Vite build artifact with
    `wllama.setCompat({ wasm: DEFAULT_COMPAT_WASM_URL })`, custom `wasmUrl`,
    `compatWasmUrl`, and `bloodWasmUrl` overrides are rejected, and both
    `@wllama/wllama` and `@wllama/wllama-compat` are pinned exactly to
    `"4.1.0"` in `package.json`. Executable `.wasm` is never loaded from S3,
    CloudFront, or jsDelivr.
- **Implemented runtime & UI controls verified:**
  - Two-stage lazy dynamic loading: `src/bootstrap.js` dynamically imports
    `src/ui/assistant-panel.js` and `src/llm/atlas-grounding.js` (pulling in
    `src/llm/assistant-session.js`, `src/llm/slide-builder.js`,
    `src/llm/lesson-planner.js`, and `src/llm/lesson-composer.js`) only on
    first click of `#assistant-trigger` OR opening the inline Edit-mode composer
    (`button[data-slide-action="edit"|"insert"]` inside `.scene-edit-footer`), keeping all
    `src/llm/*` code out of the initial `index` bundle. Opening Lessons or
    loading a lesson route separately fetches the lazy
    `src/ui/lesson-runtime.js` chunk, which shares pure
    `src/llm/lesson-composer.js` for lesson title updates. Lazy dynamic import
    of `src/llm/runtime.js` occurs only after an explicit user action
    (submitting a prompt or clicking a control inside **Model & storage
    settings** toggled by the header gear icon); first open fetches same-origin
    lazy JS chunks only, editing the prompt performs zero imports or network
    requests, and the shared focus-safe 1-line pre-download footer
    (`src/ui/footer-disclosure.js`, showing `LICENSE`, `CHANGES.txt`, and
    `<$10M` cap when applicable) shows before first uncached download and on
    automatic model fallback, auto-collapses after 10 s in-tab with zero
    cookies/storage keys, hides only when the selected model is completely
    cached in OPFS (via single-deadline, read-only `probeOpfsCachedModels()`),
    loaded, or in instant mode, and remains permanently reachable inside
    **Model & storage settings**.
  - Client-side SHA-256 verification checks the capped `manifest.json`
    (`<= 65,536` bytes) plus every shard's byte length, `GGUF` magic header, and
    SHA-256 digest on plain detached `Blob` slices (stripping Wllama's OPFS
    `WeakMap` path association) before calling `wllama.loadModel`.
  - Scoped OPFS `getCacheSummary()` / `clearCache()` preserve unrelated `cache/`
    files and clean known orphan metadata keys (`__metadata__` /
    `__metadata____partial__` prefixes for known shard URLs).
  - Synchronous load and clear cancellation (`loadToken`, abort wiring, and
    `clearQueueTail` barrier) prevent stale loads or workers from surviving
    cancellation or cache clears.
  - `webglcontextlost` invokes `unloadForContextLoss()` immediately to release
    worker/WASM memory and avoid competing with WebGL recovery.
  - Fail-closed 10-command allowlist in `src/llm/atlas-assistant.js` explicitly
    bans `scene.replace`, `visual.set`, `controls.set`, and `annotations.set`
    and dry-runs every batch through `applySceneCommands`.
  - Text-only DOM in `src/ui/assistant-panel.js` (zero `innerHTML`,
    `outerHTML`, or `insertAdjacentHTML`).
  - **No external weight fetch before opt-in:** checking/clearing cache or
    loading local `.gguf` files fetches same-origin JS/WASM only; downloading
    a mirror model requests that model's path from CloudFront and caches shards
    in OPFS until cleared.
  - Ephemeral vs. saved data boundary: raw prompts, conversation threads, model
    preferences, footer dismissal state, and Undo history stay strictly in
    memory and are never written to `localStorage`, `sessionStorage`, or
    cookies. When the user creates or edits a `[DRAFT]` lesson, the validated
    lesson Markdown (including grounded sanitized AI prose, excluding raw prompt
    titles/text) auto-saves in `brain-atlas.custom-lessons` (`<= 20` lessons,
    `<= 2 MiB`).
  - Mandatory persistent disclosure badge **`AI-generated · may contain mistakes · unreviewed`**
    (`AI_DISCLOSURE_LABEL`) permanently heads `#assistant-explanation-section`.

### Cross-origin isolation (`COOP`/`COEP`) and `.wasm` MIME boundary

- **Standalone Go binary (implemented in [`internal/standalone/handler.go`](../internal/standalone/handler.go)):**
  emits `Cross-Origin-Opener-Policy: same-origin`,
  `Cross-Origin-Embedder-Policy: credentialless`, and maps `.wasm` to
  `application/wasm`. It deliberately does **not** set unconditional
  `COEP: require-corp`, which would block declared external HTTPS lesson `<img>`
  hosts that omit `Cross-Origin-Resource-Policy`.
- **Standalone origin/cache caveat (`D-007`):** the default `-addr 127.0.0.1:0`
  usually picks an unused ephemeral port on each launch, typically creating a
  separate origin and OPFS cache. Using a fixed port
  (`-addr 127.0.0.1:<port>`) enables persistent OPFS caching, with two caveats:
  `127.0.0.1` and `localhost` are distinct browser origins, and any other local
  server later bound to that same port shares the OPFS cache.
- **GitHub Pages:** cannot emit project-controlled response headers and stays
  non-isolated (single-thread CPU WASM or `shared-gpu` WebGPU). Do not add a
  `coi-serviceworker` shim without a separate security review.

### Read-only S3/CloudFront model mirror (deployed 2026-12-21)

Template: [`docs/deployment/s3-models-stack.yaml`](deployment/s3-models-stack.yaml)
(`us-east-1`, account `758968332207`, CloudFormation stack
`agent-brain-atlas-models`, Resource Group `agent-project-brain-atlas`, tagged
`ManagedBy=agent`, `Project=brain-atlas`, `Environment=prod`,
`CreatedBy=t3-antigravity`, `Owner=hays`, `TTL=persistent`). The existing
`agent-browser-llm-wasm-models` stack (`EWBHF0EU0W2NP`) was left untouched.

- **Bucket:** `agent-brain-atlas-models-758968332207` — all four
  `PublicAccessBlockConfiguration` flags enabled, `AES256` default encryption,
  `BucketOwnerEnforced`, 7-day `AbortIncompleteMultipartUploads` lifecycle.
- **Distribution:** `E2N2QBV5FZPOD5` (`https://d1cnhgeb5miioy.cloudfront.net/models`)
  — HTTP/2+3, `PriceClass_100`, `redirect-to-https`, `GET`/`HEAD`/`OPTIONS`
  only, `Managed-CachingOptimized` (`658327ea-f89d-4fab-a63d-7e88639e58f6`),
  `Managed-CORS-S3Origin` (`88a5eaf4-2fd4-4709-b370-b4c650ea3fcf`), OAC SigV4.
- **Least-privilege bucket policy:** grants `cloudfront.amazonaws.com`
  `s3:GetObject` **only** on
  `arn:aws:s3:::agent-brain-atlas-models-758968332207/models/*` conditioned on
  `AWS:SourceArn` matching `E2N2QBV5FZPOD5`. `/assets/*` and `s3:ListBucket` are
  intentionally omitted/denied.
- **Response headers policy (`agent-brain-atlas-cors-corp`):**
  `Access-Control-Allow-Origin: *`, `Access-Control-Allow-Credentials: false`,
  `Access-Control-Allow-Methods: GET, HEAD, OPTIONS`,
  `Access-Control-Allow-Headers: Range, If-None-Match, If-Modified-Since`,
  `Access-Control-Expose-Headers: ETag, Content-Length, Content-Range, Accept-Ranges`,
  `Access-Control-Max-Age: 86400`,
  `Cross-Origin-Resource-Policy: cross-origin` (`Override: true`), and
  `SecurityHeadersConfig.ContentTypeOptions.Override: true`
  (`X-Content-Type-Options: nosniff`).
- **Live verification (2026-12-21):** both `manifest.json` endpoints returned
  HTTP `200` with matching SHA-256 digests (`max-age=300`); shard 1 `HEAD` and
  `Range: bytes=0-63` requests returned `200`/`206` with `ETag`,
  `Content-Range`, `max-age=31536000, immutable`, `CORP: cross-origin`,
  `X-Content-Type-Options: nosniff`, `Access-Control-Allow-Origin: *`,
  `Access-Control-Expose-Headers`, and `GGUF` magic (`47475546`) for both
  `https://brain-atlas.github.io` and `http://127.0.0.1:5180`; `OPTIONS`
  preflight returned `200`. All four license/modification-notice files
  (`models/{qwen3-1.7b,lfm2.5-1.2b}/{LICENSE,CHANGES.txt}`) returned HTTP `200`
  with matching SHA-256 digests (`text/plain; charset=utf-8`, `max-age=86400`),
  `nosniff`, `CORP: cross-origin`, and `ACAO: *`. Negative checks returned `403`
  for `POST` on `manifest.json`, direct S3 URL GET, and CloudFront root (`/`).
- **Client integrity verification (implemented):** the opt-in loader verifies
  `manifest.json` SHA-256 and every shard's byte length, `GGUF` magic, and
  SHA-256 digest on plain detached `Blob` slices against pinned catalog digests
  before loading into Wllama.

| Model ID | Verified license & notice files | Shards | Total bytes | `firstShard` | `manifest.json` SHA-256 |
|---|---|---:|---:|---|---|
| `qwen3-1.7b` | Apache License 2.0 (`unsloth/Qwen3-1.7B-GGUF`, source SHA-256 `b139949c5bd74937ad8ed8c8cf3d9ffb1e99c866c823204dc42c0d91fa181897`; `LICENSE` `832dd9e00a68dd83b3c3fb9f5588dad7dcf337a0db50f7d9483f310cd292e92e`, `CHANGES.txt` `e006152a44e6f54f5a6699b0d2221f3695568c6e553ae5dc88e1f393d902a1bf`) | 16 | `1107411424` | `Qwen3-1.7B-Q4_K_M-00001-of-00016.gguf` | `57ab97232dbc671791adca36584ebc832544f39f051f0d31eb704eb8f339889f` |
| `lfm2.5-1.2b` | LFM Open License v1.0 (`LiquidAI/LFM2.5-1.2B-Instruct-GGUF`; `$10M` commercial cap, see below; `LICENSE` `5188f2b355da20647257a3156db5834c794e5fb5e6d8dc4d4cdbb3180e75b85b`, `CHANGES.txt` `33f6c6064ad976c9c7733b50ac6caf17007e79ec89f532df9474e31e36fa6516`) | 11 | `730896448` | `LFM2.5-1.2B-Instruct-Q4_K_M-00001-of-00011.gguf` | `57f92f3064f8f76c6f0ff78596ef797aeaa36e01d82cbb087fc7ece9ea6208d9` |

### OPFS storage, WebGL coexistence, cost guardrails, and verified licenses

- **Wllama 4.1.0 OPFS caveat:** URL and Hugging Face loads can persist full
  transport URLs in OPFS metadata JSON and expose query strings (including
  `hfToken`) in cache filenames even with `useCache: false`. Brain Atlas must
  fetch only public, credential-free URLs (never signed URLs or tokens) and
  provide an explicit one-click OPFS cache-clear control showing used storage.
- **WebGL coexistence:** never download or compile weights until the user opts
  in. Constrain inference to `shared-gpu` or `cpu-only`, `n_parallel: 1`, and
  bounded `idleUnloadMs`, and unload the LLM session immediately on
  `webglcontextlost`.
- **Egress cost guardrails and fallback:**
  - **Live CloudWatch daily-egress alarm:** `agent-brain-atlas-daily-egress-alarm`
    (`AWS/CloudFront`, `BytesDownloaded` `Sum` over `86400` s > `32212254720`
    bytes / `30 GiB/day` ≈ `900 GiB/mo`), notifying SNS topic
    `agent-brain-atlas-cdn-alerts` (`arn:aws:sns:us-east-1:758968332207:agent-brain-atlas-cdn-alerts`)
    ahead of the 1 TB/mo always-free tier and `$5/mo` paid overage. The SNS
    email subscription is **confirmed** (verified 2026-12-21).
  - **Dollar-denominated `$5/mo` AWS Budget (live and verified 2026-12-21):**
    `agent-brain-atlas-cloudfront-cost` (`Service: Amazon CloudFront`, `$5.00`
    USD monthly, `ACTUAL > 50%/80%/100%` and `FORECASTED > 100%`, `HEALTHY`,
    actual `$0.00`, tagged with all six mandatory keys). Created from an AWS
    admin session because `AgentWorkloadBoundary` explicitly denies
    `budgets:ModifyBudget` to prevent agent budget tampering; keep
    `EnableCloudFrontBudget=false` in `docs/deployment/s3-models-stack.yaml` so
    stack updates do not collide with the live budget. The account-wide
    `$50/mo` `agent-monthly-cost-guardrail` budget remains active.
  - **Cost allocation tags:** `aws-agent activate-cost-tags` reported all six
    tags (`ManagedBy`, `Project`, `Environment`, `CreatedBy`, `Owner`, `TTL`)
    as `Pending ingestion` on 2026-12-21; re-run after ~24h once AWS Billing
    ingests them.
  - **R2 fallback:** CloudFront includes a 1 TB/mo always-free egress tier
    (reference estimate `~$136/mo` for 1,000 × 2.6 GB downloads of a 4B model,
    vs. `~1.11 GB` for `qwen3-1.7b` and `~0.73 GB` for `lfm2.5-1.2b`). Cloudflare
    R2 (`$0` egress, S3-compatible, paired with a `$5/mo` Cloudflare Dashboard
    billing alert if migrated later) is the documented fallback mirror if egress
    approaches `$5/mo`.
- **Primary-source verified licenses (2026-12-21):**
  - `qwen3-1.7b`: **Apache License 2.0** (`Copyright 2024 Alibaba Cloud`,
    `Qwen/Qwen3-1.7B/blob/main/LICENSE`, no upstream `NOTICE`). FSF-compatible
    with `AGPL-3.0-only`. Verbatim `LICENSE` and §4(b) `CHANGES.txt` (sharding
    notice) are hosted beside the shards on CloudFront.
  - `lfm2.5-1.2b`: **LFM Open License v1.0** (`Liquid AI, Inc.`,
    `LiquidAI/LFM2.5-1.2B-Instruct-GGUF/blob/main/LICENSE`, no upstream
    `NOTICE`). Apache-2.0-derived, **not** OSI-open-source due to Section 5's
    `$10,000,000 USD` annual revenue cap for Commercial Use across a Legal
    Entity (including parent/affiliates connected through management power, ≥50%
    voting or equity ownership, or beneficial ownership); Section 5(c)
    exempts Qualified Non-Profit Organizations for Non-Commercial/Research
    Purposes. Section 1 excludes separable or interface-linked works, so
    separately hosted weights remain distinct from Brain Atlas's `AGPL-3.0-only`
    code (same boundary as `DATA_LICENSES.md`). Section 4(a)–(b) and Section 11
    (automatic termination on non-compliance) are satisfied on the mirror via
    the uploaded `LICENSE` and `CHANGES.txt`; the `$10M` threshold is also
    disclosed in [`DATA_LICENSES.md`](../DATA_LICENSES.md) and the opt-in model
    selector (`#assistant-model-select` / `#assistant-model-license-note`).
  - `@wllama/wllama@4.1.0`, `@wllama/wllama-compat@4.1.0`, & `llama.cpp`: **MIT** (`ngxson/wllama` tag `4.1.0`,
    commit `334dd6b449006215d73f6597d35143a486aac088`, `LICENCE`,
    `Copyright (c) 2024 Xuan Son NGUYEN`; pinned `ggml-org/llama.cpp` submodule
    commit `08c00f2becc85024ef5cb4d705e402bf9a65b0a0`, `LICENSE`,
    `Copyright (c) 2023-2026 The ggml authors`). Compatible with `AGPL-3.0-only`.
    Reproduced verbatim in [`THIRD_PARTY_NOTICES.md`](../THIRD_PARTY_NOTICES.md)
    (upstream uses British spelling `LICENCE`, which is included in the
    installed `@wllama/wllama` 4.1.0 npm package and reproduced verbatim in
    [`THIRD_PARTY_NOTICES.md`](../THIRD_PARTY_NOTICES.md); `@wllama/wllama-compat@4.1.0`
    declares `MIT` in `package.json` with no separate license file in the npm tarball).
  - Vendored primitives and freestanding Blood WASM core from
    `browser-llm-wasm@a0b2015` (originally `25fd058`;
    `src/llm/blood-core/browser_llm_core.wasm`, 725,053 B, SHA-256
    `428bbf88290d06eab9ece03380ae0468c324236303f45f97c88600c2e7856070`,
    3 pure-JS `env.bllm_host_*` imports, zero WASI/network/eval): **MIT**
    (`Copyright (c) 2026 Steve Hay`, root `LICENSE` and `packages/sdk/LICENSE`),
    reproduced verbatim in [`THIRD_PARTY_NOTICES.md`](../THIRD_PARTY_NOTICES.md).
    Custom `bloodWasmUrl` overrides are rejected and `src/llm/blood-core/` is
    imported strictly by lazy `src/llm/runtime.js`.

### Scientific honesty boundary and mistake disclosure

- **Scoped role:** the implemented assistant focuses on **ad-hoc visualizations**
  (GBNF-constrained, fail-closed `CommandAgent` commands mapped strictly onto
  existing canonical entity IDs and the single `mniGroup` transform) and **basic
  grounded explanations** of what the viewer currently shows.
- **Mandatory mistake disclosure:** every LLM-generated explanation must carry
  a prominent, persistent inline label:
  **`AI-generated · may contain mistakes · unreviewed`**.
- **Quarantine from curated records:** LLM output is ephemeral session content.
  It must never mutate or claim parity with `public/data/entities.json`,
  `public/data/fidelity.json`, `docs/SCIENTIFIC_TRACEABILITY.md`, or
  `docs/lessons/*-validation.md`, and must never introduce fabricated polarity,
  implied firing rates, unlabelled schematic anatomy, or a second coordinate
  transform. `Draft` lifecycle state remains separate from geometry/activity
  fidelity categories.

## Verification

```bash
npm audit
npm ci --ignore-scripts
npm run build:publish
# Confirm no production debug hook, standalone lifecycle code, source maps,
# symlinks, or unintended files (`-uu` because `dist/` is gitignored;
# `/usr/bin/grep -rnE` works identically).
rg -uu '__view|__lesson|_brain-atlas/lifecycle' dist/assets
find dist -type f -name '*.map' -o -type l

npm run build:standalone
CGO_ENABLED=0 go test ./...
go test -race ./internal/standalone
go vet ./...

npm run build:release -- --label ci-local
npm run verify:release -- --label ci-local
node --test test/standalone-workflow.test.js test/standalone-release-publish.test.js
# Compare a repeated build's SHA256SUMS, inspect every archive, then move the
# platform-native executable to an empty directory and request /,
# /data/entities.json, and /models/brain_mni.glb.

# Sharded GGUF CloudFront mirror read-only checks (when auditing model hosting):
CF="https://d1cnhgeb5miioy.cloudfront.net"
curl -sS -D - -o /dev/null -H "Origin: https://brain-atlas.github.io" \
  "$CF/models/qwen3-1.7b/manifest.json"
curl -sS -D - -o /dev/null -H "Origin: https://brain-atlas.github.io" \
  -H "Range: bytes=0-63" \
  "$CF/models/qwen3-1.7b/Qwen3-1.7B-Q4_K_M-00001-of-00016.gguf"
curl -sS -o /dev/null -w 'POST=%{http_code}\n' -X POST "$CF/models/qwen3-1.7b/manifest.json"
curl -sS -o /dev/null -w 'S3=%{http_code}\n' \
  "https://agent-brain-atlas-models-758968332207.s3.us-east-1.amazonaws.com/models/qwen3-1.7b/manifest.json"
curl -sS -o /dev/null -w 'ROOT=%{http_code}\n' "$CF/"
```

The expected result is a clean audit and both web builds, no matches or files
from the two Pages-artifact searches, passing Go/release-policy/workflow tests,
a complete reproducible six-target bundle with valid checksums/provenance, and
successful moved-binary root/data/model requests. (Note: the lazy `dist/assets/runtime-*.js` chunk retains two unreachable
upstream `@wllama/wllama` string constants — `https://huggingface.co` and
`cdn.jsdelivr.net/npm/@wllama/wllama-compat@4.1.0/wasm/wllama.wasm` — neither of
which is reachable at runtime because
`wllama.setCompat({ wasm: DEFAULT_COMPAT_WASM_URL })`, custom
`wasmUrl`/`compatWasmUrl`/`bloodWasmUrl` rejection, and
`connect-src 'self' https://d1cnhgeb5miioy.cloudfront.net` block them.) Publication dry runs must show
no remote call; any real tag/release rehearsal requires separate approval.
Browser verification must also cover reload during the
grace period, two open Atlas pages, and final-page shutdown.
