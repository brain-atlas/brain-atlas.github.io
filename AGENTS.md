# Repository instructions

`brain-atlas` is an interactive 3D WebGL/Three.js viewer of the human **visual system**, rendered as animated flow inside a real translucent cortical surface. Everything posterior to the optic chiasm is real atlas/template data interpreted in one runtime MNI/ICBM RAS-mm frame; only the anterior eye→chiasm→LGN segment is schematic. `src/bootstrap.js` owns the lesson shell and WebGL gate; `src/main.js` owns the single Three.js renderer.

## The two rules that matter most

### 1. One coordinate frame, one runtime transform
- Cortical surface and region shells are **MNI152NLin2009cAsym RAS mm**; association tracts are verified **ICBM 2009a Nonlinear Asymmetric**; OR/SWM FIB is **nonlinear ICBM152 2009a** (asymmetric variant indicated, not directly bound). All fibre JSON retains decoded source RAS+ world mm with no 2009a→2009c warp.
- Every layer parents to one `mniGroup` (`matrixAutoUpdate = false`) with the **only** runtime transform (`sceneFromMni`, det +1). Never add a second runtime transform, per-dataset fitting, or marker alignment.
- Jülich MPM right label = left + 1000. Render real bilateral region meshes; no new mirroring (OR remains the single documented legacy exception).

### 2. Honesty of representation — never imply structure the data lacks
- **Direction:** Draw directed travel only when biology (`Retina→LGN→V1`) or an explicitly disclosed model (`50/50` association tracts) supplies it. Never treat streamline array order as polarity.
- **Orientation & channels:** Fibre orientation is undirected (average structure tensors, never vectors). Vibration/frequency channels must map to real structure or be labelled illustrative.
- **Public copy:** Call the legacy SWM layer **Short-range tractography contours** (**Short-range contours** compact), keeping legacy IDs, filenames, geometry, filters, and zero-mean vibration.
- **Boundaries & security:** Dynamic-import `src/llm/runtime.js` only on explicit opt-in, keep JS `eval`/`new Function`/`blob:` scripts forbidden, keep `@wllama/wllama` pinned to `"4.1.0"`, and render text-only DOM (zero `innerHTML`) with permanent AI disclosure. Never run DSI Studio from an agent shell (blocked by harness).

## Progressive disclosure (read before touching the area)

| Area | Read |
|---|---|
| Full provenance, artifact lifecycle, offline pipeline, & subsystem invariants | [docs/AGENT_REFERENCE.md](docs/AGENT_REFERENCE.md) |
| Runtime architecture & template/source provenance | [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/TRACT_SPACE_PROVENANCE.md](docs/TRACT_SPACE_PROVENANCE.md) |
| Lesson contract & CSP-safe schema validator | [src/lesson/SPEC.md](src/lesson/SPEC.md) |
| Offline asset regeneration (never writes to `public/`) | [tools/assets/SPEC.md](tools/assets/SPEC.md) |
| Standalone Go binary & release packaging | [internal/standalone/SPEC.md](internal/standalone/SPEC.md), [internal/releasepack/SPEC.md](internal/releasepack/SPEC.md), [docs/RELEASES.md](docs/RELEASES.md) |
| Security, CSP & private-source guards | [docs/SECURITY_REVIEW.md](docs/SECURITY_REVIEW.md) |
| Dev diagnostics (`window.__view`, `window.__lesson`) | [skills/user.md](skills/user.md) |
| Future plans (archived historical plans live in `.pi/plans/`) | `docs/plans/` |

If an implementation would conflict with an invariant here or in `docs/AGENT_REFERENCE.md`, stop and record the decision in a GitHub Issue/PR before changing docs and code separately.

## Run and verify
```bash
npm test                            # focused JS state, lesson, and activity tests
npm run check:lessons               # registered library, schema, media & review checks
npm run build && npm run preview    # static, HMR-free — preferred for visual checks
CGO_ENABLED=0 go test ./...         # standalone server/embed/launcher/release tests
npm run test:assets                 # offline Python asset-contract fixtures (uv cache)
npm run build:standalone            # reviewed Vite artifact + CGO-free local binary
```
For visual verification, load the static preview, check console cleanliness, inspect via `window.__view`, and capture a screenshot.

## Review expectations
- Prioritize coordinate/transform correctness, honest labelling (real vs schematic, no implied direction), provenance, and GPU/bundle weight over style.
- Remove superseded render paths once their replacement is verified.
- Preserve unrelated working-tree changes; stage only owned files.
- Distinguish pre-existing issues from regressions and report what you actually ran.
