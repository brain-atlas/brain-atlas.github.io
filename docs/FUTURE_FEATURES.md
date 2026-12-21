# Future features (researched, not yet built)

This file is the canonical home for researched ideas that are not yet committed
work. Open a GitHub Issue when an idea becomes actionable; store any approved
execution plan in `.pi/plans/<date-or-issue>-<topic>.md`. Keep `README.md`
focused on current capabilities and public status.

The first three directions include feasibility verdicts and sources. They are
**parallel sub-projects**, not small additions.

---

## 1. Flattened-cortex view mode (pycortex / Gallant-lab style)

Add an alternate "unfolded/flat" view of cortex, like the 2D flatmaps used for fMRI
visualization, with a morph between the 3D surface and the flat layout.

**Verdict: feasible and worthwhile — but as a *separate surface-based scene*, not a
morph of our current volumetric region meshes.**

- **How the flattening works:** pycortex orchestrates FreeSurfer — reconstruct the
  cortical surface, inflate it (spring energy preserving inter-vertex distances),
  cut it (medial-wall + relaxation incisions along the calcarine etc.), then flatten
  with `mris_flatten` (metric-distortion minimization / spring relaxation, *not*
  conformal). Each vertex gets a 2D coord sharing the surface's vertex indexing, so
  any per-vertex value renders identically on folded / inflated / flat.
- **You don't have to hand-cut:** pycortex/FreeSurfer ship **pre-flattened
  `fsaverage` surfaces**. The inflated↔flat morph is a one-uniform GPU morph-target,
  and pycortex's own viewer is Three.js — so the mechanic is proven and low-effort.
- **The real blocker (surface vs volume):** our regions are *volumetric* Jülich
  isosurfaces with no vertex correspondence to a cortical surface — there is nothing
  to morph them *to*. The fix is how pycortex puts volume data on surfaces: **offline,
  ribbon-sample the Jülich MNI volume onto a standard surface's vertices → a
  per-vertex region-label attribute**, which colours and morphs the flatmap correctly.
- **Honest limits:** cortex-only (subcortical nuclei, LGN, and *all* tracts cannot
  appear on a flatmap); areal distortion is large and non-uniform (needs a "not to
  scale" note / distortion overlay).
- **Recommended shape:** a parallel scene using fsLR-32k or fsaverage surfaces with
  three precomputed position sets (folded / inflated / flat) + per-vertex atlas
  labels from ribbon sampling; blend inflated↔flat with a shader uniform. ~a few
  days for the cortical part; the real work is the offline atlas→surface resampling
  and the distortion legend.

Sources: pycortex (Gao, Huth, Lescroart, Gallant 2015, *Front. Neuroinformatics*,
<https://www.ncbi.nlm.nih.gov/pmc/articles/PMC4586273/>); pycortex segmentation/
flattening guide (<https://gallantlab.org/pycortex/segmentation_guide.html>);
Fischl, Sereno, Dale 1999 (inflation/flatten energy,
<https://www.nmr.mgh.harvard.edu/~fischl/reprints/recon2.pdf>); Ju et al. 2005
(flattening-method comparison, <https://surfer.nmr.mgh.harvard.edu/ftp/articles/ju_l_28p869_2005.pdf>).

---

## 2. Drive the viewer from real fMRI (region activity + tract "transmission")

Map a whole-brain fMRI into our space and use it to drive region activity and tract
flow.

**Verdict: region *glow* from fMRI is honest and easy; per-region "firing rate" and
directed per-tract "transmission rate" are NOT recoverable from fMRI — only as
clearly-labelled approximations.**

- **Routine & real:** normalize any whole-brain fMRI to MNI152 (fMRIPrep) →
  parcel-average into Jülich regions → per-region time series → map to **region
  brightness** as *"relative BOLD activity"* (indirect, ~seconds resolution).
- **BOLD → firing rate: no.** BOLD is slow (~5 s HRF) and reflects synaptic input
  (LFP), not spiking (Logothetis 2008). Deconvolution gives a low-pass proxy, never
  Hz. Do not label it "firing rate."
- **Directed per-tract transmission: the weakest link.** fMRI directionality is
  known-unreliable (Smith et al. 2011 — lag methods "perform very poorly"). Best
  honest move: a **lagged cross-correlation of the two endpoint regions, gated on a
  real structural tract existing** — a *stylized functional-coupling* animation, not
  measured axonal flow.
- **Cleaner path to genuine firing + directed transmission:** run a **connectome-
  based whole-brain simulation** — **The Virtual Brain** or **neurolib** — on the
  HCP-1065 connectome. It produces biophysically-grounded regional rates and *real
  directed* inter-region transmission with conduction delays by construction; can be
  fit loosely to a subject's fMRI and converted to BOLD to validate. Simulated, not
  measured — but this is the principled version of our current synthetic spike model.
- **UI honesty rule:** region glow = BOLD-derived activity (indirect); any tract flow
  driven this way = stylized coupling heuristic, *not* measured transmission or
  direction. Never imply sub-second dynamics.

Sources: fMRIPrep (<https://fmriprep.org/en/stable/outputs.html>); Logothetis 2008,
*Nature* (<https://www.nature.com/articles/nature06976>); Smith et al. 2011,
*NeuroImage* network-modelling (<https://pubmed.ncbi.nlm.nih.gov/20817103/>);
Buxton hemodynamic model (<https://fmri.ucsd.edu/tliu/pdf/buxton04_model.pdf>);
The Virtual Brain (<https://www.thevirtualbrain.org/>); neurolib
(<https://github.com/neurolib-dev/neurolib>).

---

## 3. Virtual Perturbation Lab (`Noema` + `universal-brain` offline precomputed BOLD/decoder episodes)

Pair an image-to-fMRI encoding model ([`PPWangyc/Noema`](https://github.com/PPWangyc/Noema)) with a multi-modality
neural decoder ([`facebookresearch/universal-brain`](https://github.com/facebookresearch/universal-brain), aligned across `EEG`,
`MEG`, `iEEG`, `fMRI`, and `fNIRS` — accessed 2026-12-21) in offline experiments that perturb visual
stimuli or silence specific atlas parcels, then replay precomputed episodes inside
the static viewer. Cross-model feature and time-series compatibility between Noema
and universal-brain has not yet been tested or verified.

**Verdict: feasible as *offline precomputed lookup episodes* on static hosting —
this is Brain Atlas's chosen deployment constraint rather than live PyTorch
inference.**

- **Closed encoding/decoding concept:** Offline, run a small curated stimulus set
  through the encoder under intact vs. virtually lesioned cortical masks (e.g.,
  zeroing/attenuating a Jülich region's predicted representation) and pass the
  resulting predicted responses into the decoder to obtain predicted latent or
  category-readout changes. This connects directly to the viewer's existing
  perceptual lessons without requiring live user uploads or server-side GPUs.
- **Static-site deployment choice (zero browser PyTorch inference):** Static GitHub
  Pages and the `CGO_ENABLED=0` standalone Go binary are kept free of multi-hundred-MB
  PyTorch weights (note that `Noema` separately links an in-browser project). For
  Brain Atlas, precomputing compact, immutable **Jülich-parcel-averaged lookup
  tables** (small stimulus × intact/lesioned-parcel matrices with hashed provenance
  metadata) offline and shipping them as static JSON/binary episode assets keeps
  bundle weight and CSP boundaries minimal. At runtime the viewer simply
  interpolates and displays the precomputed episode using the existing single
  `mniGroup` frame and disclosure boundary.
- **Weight & data licensing note (separate per upstream project):**
  - **`facebookresearch/universal-brain`:** code is **MIT**, and released weights
    on [Hugging Face `universal-brain-base`](https://huggingface.co/facebook/universal-brain-base)
    carry **CC BY-NC 4.0** terms (accessed 2026-12-21).
  - **`PPWangyc/Noema`:** repository code is **MIT** and dataset terms are
    documented separately, while the public [Hugging Face `Noema` model card](https://huggingface.co/PPWangyc/Noema)
    declares **no weight license** (accessed 2026-12-21) — treat Noema weight
    redistribution/derived-table licensing as an **unresolved evidence gap** to
    verify directly before generating or bundling any derived episode table.
  - Keep any noncommercial terms explicit alongside the viewer's existing
    noncommercial Jülich region terms.
- **Mandatory honesty & disclosure rule:** Every view driven by precomputed
  encoder/decoder tables must be prominently labeled as **in-silico
  model-predicted relative BOLD / decoded latent output** — **never** as
  measured spikes, firing rates, real-time physiology, directed axonal
  transmission, or clinical patient prognosis/prediction. Any runtime adoption
  requires a separate approved GitHub Issue, episode schema, `fidelity.json`
  record, and primary-source validation before implementation.

Upstream sources (accessed 2026-12-21; pin exact commit hashes before any
implementation): [PPWangyc/Noema](https://github.com/PPWangyc/Noema),
[Hugging Face Noema](https://huggingface.co/PPWangyc/Noema),
[facebookresearch/universal-brain](https://github.com/facebookresearch/universal-brain),
and [Hugging Face universal-brain-base](https://huggingface.co/facebook/universal-brain-base).

---

## Candidate backlog

The approved spatial-lesson roadmap, including tract-to-region endpoint mapping,
was tracked under historical roadmap `brain-atlas-zmq` and
[the approved UX plan](../.pi/plans/brain-atlas-zmq-ux-requirements-roadmap.md).
Scientific-fidelity and model-traceability cleanup was tracked under historical
audit `brain-atlas-yum`.
The remaining ideas below need focused research and a GitHub Issue before
implementation:

- Replace the schematic anterior pathway with licensed optic-nerve, chiasm,
  optic-tract, and eye meshes. Keep any approximation clearly labelled.
- Add a schematic six-lamina LGN inset. Standard-space data does not resolve the
  laminae, so the view must remain explicitly demonstrative.
- Add retinotopic eye inputs and labels that track visual-field information before
  and after the chiasm.
- Add a lesion tool that clips a tract and explains the expected visual-field
  deficit.
- Refine the M3 traveling-dot chronometric cascade wavefront aesthetics and visual
  hierarchy (`src/main.js`, `src/renderer/cascade-wavefront.js`,
  `src/ui/chronometric-cascade.js`) while preserving resting 50/50
  association-tract direction, strictly zero-mean `layer.swm` motion, and
  `fidelity.chronometric-cascade` disclosure.

Performance and design opportunities found during the 2026 architecture review
are recorded in [`ARCHITECTURE.md`](ARCHITECTURE.md#high-value-future-opportunities).

---

## Deferred research and validation backlog

Migrated from the retired tracker (omitting `brain-atlas-9876`, which
shipped in commit `0ec6f05`). These items are **not** active implementation
commitments, MVP gates, or waivers of existing scientific/release disclosures;
move an item into a GitHub Issue and an approved plan in `.pi/plans/` before
starting work.

### Manual physical-device & assistive-technology validation (blocked; ref `brain-atlas-g3zb`)

Automated Node, build, release, Go, Chromium, Firefox, axe, keyboard, and
touch-emulation checks pass, but do not certify physical hardware or human
assistive-technology traversal. Blocked pending device access and human
observation (follow [`PERFORMANCE.md`](PERFORMANCE.md) and
[`scripts/browser/README.md`](../scripts/browser/README.md)):

- At least one current physical **iOS Safari** device and one mid-range
  **Android Chromium** device: cold-cache transfer/parse, WebGL memory pressure
  and context loss, sustained pacing/battery/thermal behavior, real touch and
  browser-toolbar resizes, and background/screen-lock recovery.
- Ordinary visible non-fingerprinted supported desktop browser: independently
  confirm backend, translucent layering and moving activity in Atlas and a
  filtered lesson, orbit/resize/Pause/Play, native keyboard focus, and real
  background/resume/occlusion.
- Representative physical screen-reader / assistive-technology traversal
  (automated axe results remain distinct).

### Independently tracked right optic-radiation streamlines (deferred; ref `brain-atlas-yum.7`)

The viewer currently mirrors left optic-radiation streamlines across `x` at
runtime to depict the right hemisphere. Replacing that disclosed legacy
exception requires independently sourced or tracked right LGN→V1 streamlines
in the declared MNI frame with verified source coordinates, provenance, and
data rights, passing LGN/V1 endpoint, anatomical-shape, and Meyer's-loop
chirality checks, single-transform compliance, and separately approved
replacement and disclosure updates. No contributor contact is authorized.
(Historical research notes lived under the untracked
`.pi/research/2026-09-06-right-optic-radiation/` directory; parent deferral
umbrella was `brain-atlas-6q6n`.)

### Complete *siibra* (2026) multilevel-atlas paper review (deferred; ref `brain-atlas-yum.12`)

Critical review of Dickscheid et al., *"Siibra: a software tool suite for
realizing a Multilevel Human Brain Atlas from complex data resources,"* *Nature
Methods* (2026), DOI `10.1038/s41592-026-03159-x`. A quick practical assessment
already informed the project's decision to use pinned offline same-grid files
rather than a network-lazy runtime dependency or unvalidated 2009a→2009c warp.
The complete paper/methods/supplement citation-grounded evidence table and
synthesis remain deferred until a concrete publication or design need arises
(never relabel the partial assessment as a completed formal review).

### Hierarchical whole-brain fibre accounting (deferred; refs `brain-atlas-yum.14`, `.14.5`, `.14.6`, `.14.7`, `.14.10`)

The categorical MPM endpoint expansion from 45 to all **157 Jülich-Brain
v3.0.3 MPM regions** (314 bilateral labels; `unknown-unsupported-label`
`8,673 → 0`) landed under GitHub Issue `#59`. The remaining post-MVP items
below cover further accounting across all 17,880 fibres (2,880 association +
15,000 broad SWM contours) and 35,760 endpoints without implying biological
termination, connectivity, or streamline polarity (grouped historically under
`brain-atlas-6q6n`):

- **Probabilistic endpoint alternatives and uncertainty (`brain-atlas-yum.14.5`):**
  A private offline evaluation over 314 Jülich probabilistic maps (157 areas,
  12 GapMap volumes) and 27 fixed ±0.5 mm sensitivity probes retained diagnostic
  tied map leaders only; anatomical domain/status remained unresolved
  (`primary = null`) because no validated domain authority exists. See
  [`.pi/research/2026-09-07-endpoint-probabilities/report.md`](../.pi/research/2026-09-07-endpoint-probabilities/report.md).
  Policy for primaries, alternatives, ties, GapMaps, domain-only/unresolved
  outcomes, schema/query/UI migration, and runtime adoption remain deferred.
- **Cerebellar and deep-structure domain atlases (`brain-atlas-yum.14.6`):**
  Select and validate primary-source whole-brain domain, cerebellar
  cortex/lobule, cerebellar nuclei, brainstem, deep-gray, ventricular, and
  white-matter atlases. Do not substitute a functional cerebellar atlas or a
  distant nearest Jülich label as anatomical truth.
- **SWM retained-index GM-parent lineage comparison (`brain-atlas-yum.14.7`):**
  Optional unrounded-versus-rounded assignment comparison against recovered
  `swm_fibres3.trk` and current SWM bytes once the manifest-pinned
  `templateflow-gm` parent is recovered (no nearest-match join, DSI launch, or
  public asset replacement).
- **Private CerebrA conversion candidate (`brain-atlas-yum.14.10`):**
  An isolated ANTsPy 0.6.3 / CPython 3.13.1 ANTs SyN conversion candidate
  (`method-v3.json` retained validation) **failed frozen numerical gates**:
  roundtrip maxima (`0.8517` mm and `0.5511` mm) exceeded the `0.5` mm budget,
  15/143 interval cells were uncertified, 74 topology-proxy changes remained
  unresolved, and no replay ran. See
  [`.pi/research/2026-09-07-cerebra-conversion/report.md`](../.pi/research/2026-09-07-cerebra-conversion/report.md).
  No threshold relaxation, anatomical validation, or runtime adoption is
  authorized.

### Behavior-driven white-matter activity episodes (deferred; ref `brain-atlas-xho7`)

Unapproved conceptual draft at
[`.pi/plans/brain-atlas-zmq.22-behavior-driven-white-matter-activity-concept.md`](../.pi/plans/brain-atlas-zmq.22-behavior-driven-white-matter-activity-concept.md)
for state/behavior episodes (visual behavior, action, awake rest, sleep).
Before any design approval or runtime animation: audit every empirical claim and
number against primary human sources; distinguish anatomical connectivity,
effective connectivity, functional association, modeled priors, and illustrative
narrative timing; preserve the resting 50/50 association fallback unless
condition-specific evidence and separate approval justify a scoped override;
never map fMRI amplitude directly to spikes, correlation to causality, or
endpoint order to direction; and define versioned episode contracts separate
from geometry and renderer adapters.

### Short-range contour dot-size usability evaluation (deferred; ref `brain-atlas-zbzb`)

Current short-range contour vibration points use `PointsMaterial` size
`s_d = 0.85` while moving association-tract impulse points use `t_d = 2.0`
(`sizeAttenuation = true`). Candidate midpoint: `s_d' = 0.5 * (t_d + s_d) = 1.425`.
Defer unless an observed usability issue warrants a matched-depth wide/compact
comparison that preserves zero-mean motion, opacity, geometry, tract direction
models, and 15,000-point performance.

### Deferred historical atlas source-pin recovery (deferred; ref `brain-atlas-kifl`)

Eight manifest-pinned inputs were unlocated in audited local roots:
`templateflow-brain-mask`, `templateflow-gm`, `templateflow-wm`,
`julich-v1-left`, `julich-lgn-left`, `julich-mpm`, `julich-terminology-xml`, and
`julich-hierarchy` (only the HCP tract ZIP, HCP FIB, and TemplateFlow carpet
were located and hash-matched). Recover exact bytes through manifest-recorded
locations only when concrete regeneration needs them (coordinating GM recovery
with `brain-atlas-yum.14.7`); never silently update pins to newer same-name
files. Reference
[`.pi/research/2026-09-08-data-foundation/source-register.md`](../.pi/research/2026-09-08-data-foundation/source-register.md)
and [`tools/assets/manifest.json`](../tools/assets/manifest.json).
