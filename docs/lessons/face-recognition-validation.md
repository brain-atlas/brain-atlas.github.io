# Face Recognition Lesson Validation

Status: curriculum-reviewed and released lesson evidence record for
[`src/lessons/face-recognition.md`](../../src/lessons/face-recognition.md)
(initial draft created 2026-12-17; upgraded to Lesson Schema v2 and approved for non-draft
static publication on 2026-12-17; M1 lesson notes added 2026-12-20; M5 interactive demo,
M2–M4 storyboarding/overlay/tier overhaul, prose hygiene pass, and full `region.julich-*`
audit completed 2026-12-20).

This record owns the lesson's teaching-claim evidence, section-level scientific and
pedagogical review, visual-asset provenance, and curriculum-specific representation
limits. It does not own runtime geometry, transforms, activity models, dataset
provenance, or data terms. Those remain in
[`../SCIENTIFIC_TRACEABILITY.md`](../SCIENTIFIC_TRACEABILITY.md),
[`../TRACT_SPACE_PROVENANCE.md`](../TRACT_SPACE_PROVENANCE.md),
[`../TRACT_REGION_MAPPING.md`](../TRACT_REGION_MAPPING.md), and
[`../../DATA_LICENSES.md`](../../DATA_LICENSES.md). A citation here supports the
teaching explanation; it does not upgrade the fidelity of a displayed shell, tract,
marker, or animation.

## Review outcome

Maintainer review on 2026-12-17 approved removing `status: draft` from
`src/lessons/face-recognition.md` upon upgrading the lesson to `schema: 2`, adding
explicit observable learning objectives (`A`–`E`) with inline `[LO: X]` anchors,
structured glass pedagogical callouts (`predict`, `check`, `boundary`, `transfer`,
`retrieval`), mid-scene `atlas-cue` choreography, bilateral/`:L`/`:R` and anterior-subpart
selection states, stage captions/legends, temporary 3D labels, six packaged dark-mode
visual assets (`5` PNGs + `1` SVG), and explicit `fidelity.lesson-annotations` /
`fidelity.lesson-demos` disclosures for schematic annotations and interactive widgets.

The lesson remains valid only with its explicit representational boundaries: schematic
anterior eye-to-LGN topology, mirrored right optic-radiation source geometry,
population cytoarchitectonic Jülich-Brain v3.0.3 maximum-probability shells (not
individual functional face localizers, and lacking separate shells for the anterior
temporal pole, perirhinal cortex, posterior STS face peak, posterior cingulate cortex,
and retrosplenial cortex), schematic lesson annotations (`fidelity.lesson-annotations`)
for the mid-fusiform sulcus traces, pSTS/ATL face loci, `anchorMni` pins, `region.fg4:R`
sub-region patch, `tract.ilf:R` disconnection highlight, and clinical lesion markers,
illustrative cumulative-distance and 50/50 modeled association-tract activity, zero-mean
short-range contour vibration without U-fibre certification, schematic 2D demo models
(`fidelity.lesson-demos`), and categorical geometric endpoint filtering that makes no
biological termination or connectivity claim.

## Packaged supplementary visuals (`public/media/lessons/face-recognition/`)

All six packaged visual files are stored locally under AGPL-3.0-only, generate zero
external network requests, and declare non-empty alt text, captions, and credits in
`src/lessons/library.json` and lesson frontmatter (synthetic Portrait A/B generation
prompts and the offline NumPy/SciPy compositing/filtering scripts are not retained in the
repository):

| Visual ID | Packaged path | Method and empirical basis |
|---|---|---|
| `hemifield-split-diagram` | `media/lessons/face-recognition/hemifield-split-v1.png` | Programmatically composited dark-mode diagram over generated studio Portrait A illustrating nasal-bridge fixation (Peterson & Eckstein 2012) and chiasmatic left/right hemifield sorting into contralateral V1/V2. |
| `spatial-frequency-channels` | `media/lessons/face-recognition/spatial-frequency-v1-v2.png` | Deterministic NumPy/SciPy filtering of Portrait A: isotropic Gaussian LSF (`sigma = 10.5`), Difference-of-Gaussians HSF, and 8-orientation 2D Gabor energy & junction map illustrating early M/P and V1→V2 decomposition (Nassi & Callaway 2009; Vuilleumier et al. 2003). |
| `face-upright-portrait` | `media/lessons/face-recognition/face-upright-a.png` | Clean, text-free dark-studio crop of Portrait A used inside the interactive `image-flip` `atlas-demo` in Scene 3 (`Yin 1969`; `Yovel & Kanwisher 2005`), as fixation-pad background in Scene 1's `retinotopic-v1-warp`, and as reference stimulus thumbnail beside Scene 2's procedural `gabor-filter` template. |
| `composite-top-a` & `composite-bottom-b` | `media/lessons/face-recognition/composite-top-a.png`, `composite-bottom-b.png` | Head-width, eye-level, and skin-luminance normalized upper half (Portrait A eyes) and lower half (Portrait B jaw) cleanly cropped at the upper nasal bridge so the interactive `composite-face` `atlas-demo` lets learners slide halves continuously between aligned chimeric fusion and horizontal offset (`Young et al. 1987`). |
| `core-extended-schematic` | `media/lessons/face-recognition/core-to-extended-architecture.svg` | Self-contained dark-mode vector schematic (no `<script>`, no external URIs) with approximate chronometric onset windows (`~30–50 ms` LGN through `~400–600 ms` social/naming hubs) summarizing Core vs. Extended face systems after Haxby et al. (2000) and Duchaine & Yovel (2015). |

## Schematic overlays & landmark markers (`fidelity.lesson-annotations`)

Scenes 1 (cue `v1-split-arrival`), 3, 4, 5, 7, 8, and 9 display schematic 3D annotations
inside the single `mniGroup` RAS-millimetre coordinate frame and declare
`fidelity.lesson-annotations`:

| Scene | Overlay ID | Kind & MNI mm | Scientific basis & limit |
|---|---|---|---|
| Scene 1 (`eyes-to-v1`, cue `v1-split-arrival`) | `region.v1:R` label pin | `anchorMni` `[14, -84, 2]` | Pins Right V1 label near calcarine centroid for clean split-hemifield arrival readability; illustrative label pin. |
| Scene 3 (`fusiform-ffa`) | `mfs-right`, `mfs-left` | `sulcus` traces between `x≈±37..±38.5`, `y=-68..-39`, `z=-14..-20` | Traces the longitudinal separation between medial Jülich FG1/FG3 and lateral FG2/FG4 shells (Weiner et al. 2017); illustrative centerline rather than individual sulcal segmentation. |
| Scene 3 (`fusiform-ffa`) | `ffa2-patch-r` (+ `region.fg4:R` pin) | `surfacePatch` `[41, -48, -19]`, `radiusMm: 9`, `normalAxis: [0, 0, -1]`, `normalMinDot: 0.1` | Conformal inferior-surface teaching patch approximating mFus-faces / FFA-2 on lateral right FG4 (Weiner et al. 2017); not an individual fMRI localizer. |
| Scene 4 (`sts-dynamic-route`) | `psts-faces` | `locus` `[53, -46, 8]`, `radiusMm: 9` | Approximate location of the posterior STS face patch between `MT` and `TPJ`, which lacks a separate Jülich v3.0.3 MPM shell. |
| Scene 5 (`ventral-highways-to-extended`) | `atl-ventral-r` | `locus` `[36, 4, -36]`, `radiusMm: 9` | Approximate right ventral anterior temporal locus adjacent to anterior `ILF` streamlines and unparcellated temporal pole cortex. |
| Scene 7 (`biographical-semantic-episodic`) | `atl-face-patch` | `locus` `[-36, 4, -36]`, `radiusMm: 9` | Approximate ventral anterior temporal face patch adjacent to entorhinal cortex (ATL pole unparcellated in Jülich v3.0.3). |
| Scene 8 (`person-knowledge-naming-social`) | `atl-left-pole` | `locus` `[-36, 4, -36]`, `radiusMm: 9` | Approximate left anterior temporal lexical bridge into Arcuate/IFOF proper-name retrieval circuits. |
| Scene 9 (`synthesis-network`) | `lesion-ventral-r`, `lesion-amygdala-r`, `lesion-ventral-limbic` | `lesion` markers `[41, -52, -19]` (r=10), `[25, -3, -24]` (r=7), `[38, -24, -18]` (r=8), in-place (`surface: false` default) | Pedagogical lesion approximations illustrating right fusiform apperceptive prosopagnosia, amygdala salience deficits, and right ventral-limbic tract disconnection; real strokes/trauma rarely respect exact cytoarchitectonic borders. |
| Scene 9 (`synthesis-network`, cue `compare-clinical-loci`) | `ilf-r-disconnect` | `streamlineHighlight` (`kind: disconnection`) on `tract.ilf:R`, `[40, -24, -11]`, `radiusMm: 15` | Centered on the actual right ILF population centerline near `y = -24` (mean `[40.1, -24.0, -10.8]` mm in `public/data/tracts.bin`) to illustrate ventral white-matter disconnection; not a patient tractography mask. |

## Full `region.julich-*` audit — 2026-12-20

All **25** distinct `region.julich-*` IDs referenced in `src/lessons/face-recognition.md`
were programmatically audited against `public/data/julich_regions.json` (Jülich-Brain v3.0.3).
Three critical mislabeling/swap bugs identified prior to M5 were corrected:

1. **Scene 6 (`emotion-salience-valuation`) Anterior Insula (`Id7`):** replaced `region.julich-101` (`CM (Amygdala)`) in `legend`, `emphasized`, and `"Anterior Insula (Id7)"` label with **`region.julich-062`** (`Area Id7 (Insula)`). `region.julich-101` remains in `show:` correctly as part of the amygdala triad (`LB` = `066`, `SF` = `065`, `CM` = `101`).
2. **Scene 6 ↔ Scene 7 swap (`AcbL` vs. `Subiculum`):**
   - Scene 6 (`emotion-salience-valuation`, affective/ventral striatum) now uses **`region.julich-141`** (`Lateral Accumbens, ventral Striatum [AcbL]`) instead of `region.julich-067` (`Subiculum (Hippocampus)`).
   - Scene 7 (`biographical-semantic-episodic`, hippocampal episodic memory) now uses **`region.julich-067`** (`Subiculum (Hippocampus)`) instead of `region.julich-141` (`AcbL`).
3. **Scene 7 Cue `atl-concept-neurons` Dentate Gyrus (`DG`):** replaced `region.julich-023:L` (`CA2 (Hippocampus)`) in `legend`, `emphasized`, and `"Dentate Gyrus"` label with **`region.julich-026:L`** (`DG (Hippocampus)`). `region.julich-023` remains in Scene 7 `show:` accurately as `CA2` alongside `CA1` (`027`) and `CA3` (`024`).

Verified mapping of all 25 referenced `region.julich-*` IDs:

`001` Area 45 (IFG) · `003` Area Fo1 (OFC) · `013` Area TPJ (STG/SMG) · `019` Area s32 (sACC) ·
`020` Area p32 (pACC) · `023` CA2 (Hippocampus) · `024` CA3 (Hippocampus) · `025` Entorhinal Cortex ·
`026` DG (Hippocampus) · `027` CA1 (Hippocampus) · `028` HATA (Hippocampus) · `060` Area 7M (SPL) ·
`062` Area Id7 (Insula) · `065` SF (Amygdala) · `066` LB (Amygdala) · `067` Subiculum (Hippocampus) ·
`070` Area Fp2 (FPole) · `093` Area STS1 (STS) · `101` CM (Amygdala) · `135` Area Ph2 (PhG) ·
`137` Area CoS1 (CoS) · `138` AcbM (ventral Striatum) · `141` AcbL (ventral Striatum) ·
`149` Area Id8 (Insula) · `150` Area Id10 (Insula).

## Section and scene review

| Section | Review conclusion |
|---|---|
| Title, intro & objectives (`A`–`E`) | Sets up three clinical dissociations (Patients A, B, and C), presents an opening `predict` glass callout, defines five observable learning objectives (`A`–`E`), and introduces the distributed atlas via gently orbiting `orientation` (`mode: look`, `turntable: 3.5`). |
| Scene 1 (`eyes-to-v1`) | Clarifies optical inversion followed by phototransduction before axonal hemidecussation (`FU-008`), combines anterior subpart cues (`anterior.crossing`, `anterior.left-hemifield`), posterior V1/OR transition cue with `anchorMni` pin (`[14, -84, 2]`, `fidelity.lesson-annotations`), inline `hemifield-split-diagram`, split-world `corpus callosum` integration note, interactive **`retinotopic-v1-warp`** `atlas-demo` (`visual: face-upright-portrait`, `fidelity.lesson-demos`), and `check` callout. |
| Scene 2 (`early-extrastriate-ofa`) | Starts with Right LGN → Optic Radiation → V1/V2 continuity + inline `spatial-frequency-channels`; embeds interactive **`gabor-filter`** (`visual: face-upright-portrait`, `defaultBand: lsf`, `defaultOrientationDeg: 90`) and **`methods-explorer`** (`defaultMethod: fmri`, `highlightUniversalBrain: true`) `atlas-demo` widgets (`fidelity.lesson-demos`); Cue 1 (`v1-v2-to-ofa`, `display: highlight`, `contextOpacity: 0.12`, `cascade: loop/auto`) and Cue 2 (`vof-target-hand-off`, `display: highlight`, `contextOpacity: 0.10`, `cascade: loop/click`). Filter syntax and streamline counts removed from student-facing copy. |
| Scene 3 (`fusiform-ffa`) | Opens with bilateral occipital-to-fusiform handoff (`display: highlight`, `contextOpacity: 0.14`, `cascade: loop/scroll`), `R > L` `selection.secondary` (`FG2:L`/`FG4:L`), conformal `ffa2-patch-r` `surfacePatch` + `anchorMni` on `region.fg4:R`, inline `[[entity:...]]` refs, and `mfs-right`/`mfs-left` sulcus traces. Grouped `inversion-comparison` cues sync with `image-flip`; `composite-face` completes the dual holistic perception demos (`fidelity.lesson-demos`). |
| Scene 4 (`sts-dynamic-route`) | Right-hemisphere lateral view (`cutaway: 0`) with dual-tier `fibreFilter` (`display: highlight`, `contextOpacity: 0.12`), `cascade` (`loop/auto` on scene, `once/click` on `psts-to-tpj`), schematic `psts-faces` locus (`fidelity.lesson-annotations`), and unused `fidelity.lesson-demos` removed. |
| Scene 5 (`ventral-highways-to-extended`) | Right ventral `ILF`/`IFOF` streamlines with `cascade` (`loop/auto`), inline `core-extended-schematic`, lookup-key framing, `ILF` developmental prosopagnosia cue (Thomas et al. 2009), and unused `fidelity.lesson-demos` removed. |
| Scene 6 (`emotion-salience-valuation`) | Fixed `region.julich-062` (`Area Id7`) and `region.julich-141` (`AcbL`, replacing `067`); clarifies Calder et al. (2000) left anterior insula + adjoining basal ganglia mechanism (`FU-008`) and vascular/structural injury in Patient A. Adds `autoLabelProse: true`, inline `[[entity:...]]` refs, and grouped `limbic-storyboard` multi-step cues (`affect-pathway-storyboard`: 3 steps; `capgras-dissociation-spotlight`: 2 steps). |
| Scene 7 (`biographical-semantic-episodic`) | Fixed `region.julich-067` (`Subiculum`, replacing `141`) and `region.julich-026:L` (`DG`, replacing `023` in `atl-concept-neurons` label/emphasis/legend). Adds `autoLabelProse: true` with 10 inline `[[entity:...]]` refs and unpacks `N250` on first use. |
| Scene 8 (`person-knowledge-naming-social`) | Switched to bilateral `hemispheres.global: { L: true, R: true }` so `selection.secondary` visibly encodes `L > R` asymmetry on both the scene (`PGa:R`, `TPJ:R`) and `left-lexical-naming` (`Broca 44:R`, `Area 45:R`, `AF:R`). Adds `autoLabelProse: true` and inline `[[entity:...]]` refs. |
| Scene 9 (`synthesis-network`) | Closing bilateral distributed recap (`cascade: loop/auto`) noting that real strokes/trauma rarely respect cytoarchitectonic borders (`FU-008`); keeps deep/limbic lesions in-place (`surface: false` default) and adds `streamlineHighlights` (`kind: disconnection`) on `tract.ilf:R` (`[40, -24, -11]`, `radiusMm: 15`) in `compare-clinical-loci`. |

## Teaching-claim evidence

The primary sources and reviews below were verified on 2026-12-17, with the M5
demo references verified on 2026-12-20. Species, method, and population limits
remain part of the supported scope.

| Lesson claim area | Evidence and scope |
|---|---|
| Optimal gaze fixation just below the eyes for facial identification | [Peterson & Eckstein 2012](https://doi.org/10.1073/pnas.1214269109) (*PNAS* 109(48):E3314–E3323) demonstrates that human observers spontaneously fixate just below the eyes across face-recognition tasks and that this position maximizes visual information extraction. |
| Partial decussation at the optic chiasm and hemifield organization | [Jeffery 2001](https://doi.org/10.1152/physrev.2001.81.4.1393) (*Physiol Rev* 81(4):1393–1414) reviews optic-chiasm organization: nasal retinal fibres cross while temporal fibres remain uncrossed, splitting a fixated face down the vertical midline across V1 hemispheres. |
| Parallel M/P pathways and spatial-frequency sensitivities in face processing | [Nassi & Callaway 2009](https://doi.org/10.1038/nrn2619) (*Nat Rev Neurosci* 10:360–372) reviews primate parallel M/P retinogeniculate channels. [Vuilleumier et al. 2003](https://doi.org/10.1038/nn1057) (*Nat Neurosci* 6:624–631) shows distinct low- vs. high-spatial-frequency sensitivities for coarse emotional/global cues versus fine identity detail in human face circuits. |
| Human V1 retinotopy and cortical magnification | [Benson et al. 2012](https://doi.org/10.1016/j.cub.2012.09.014) (*Curr Biol* 22:2081–2085) links human V1 retinotopy and foveal cortical magnification to cortical surface topology; displayed V1 shells represent population anatomy rather than an individual retinotopic map. |
| Complex-log conformal retinotopic V1 warp (`retinotopic-v1-warp` demo) | [Schwartz 1980](https://doi.org/10.1016/0042-6989(80)90090-5) (*Vision Research* 20(8):645–669) introduces the complex-log `w = log(z + a)` conformal mapping of primate striate cortex (used here as an idealized qualitative model alongside verified human retinotopy in Benson et al. 2012). |
| 2D oriented Gabor receptive-field model (`gabor-filter` demo) | [Daugman 1985](https://doi.org/10.1364/josaa.2.001160) (*J Opt Soc Am A* 2(7):1160–1169) derives the optimal joint space–frequency–orientation uncertainty property of 2D Gabor filters; [Jones & Palmer 1987](https://doi.org/10.1152/jn.1987.58.6.1233) (*J Neurophysiol* 58(6):1233–1258) evaluates the 2D Gabor model on cat striate simple cells (qualitative teaching model; note cat physiology for Jones & Palmer 1987). |
| Spatial vs. temporal resolution trade-offs across neuroscience modalities (`methods-explorer` demo) | [Churchland & Sejnowski 1988](https://doi.org/10.1126/science.3055294) (*Science* 242(4879):741–745) frames spatial versus temporal resolution trade-offs across cognitive neuroscience methods (approximate log-scale modality plot in `src/ui/demos/methods-explorer.js`). Separately, the highlighted **Universal Brain** subset (`ecog` [iEEG/ECoG], `meg`, `eeg`, `fnirs`, `fmri`) reflects the upstream [facebookresearch/universal-brain](https://github.com/facebookresearch/universal-brain) and [universal-brain-base model card](https://huggingface.co/facebook/universal-brain-base) (accessed 2026-12-21; Churchland & Sejnowski is historical context only, not evidence for that model's inputs). |
| OFA early part analysis (~60–100 ms) and non-serial recurrent organization | [Pitcher, Walsh, Yovel & Duchaine 2007](https://doi.org/10.1016/j.cub.2007.07.063) (*Curr Biol* 17(18):1568–1573) uses TMS to show right OFA involvement around 60–100 ms in face-part discrimination. [Rossion et al. 2003](https://doi.org/10.1093/brain/awg241) (*Brain* 126:2381–2395) documents preserved fusiform face-selective activation despite right occipital face-area damage, supporting parallel and recurrent routes over a strict serial chain. |
| Vertical Occipital Fasciculus (VOF) linking ventral and dorsal/lateral visual cortex | [Yeatman et al. 2014](https://doi.org/10.1073/pnas.1418503111) (*PNAS* 111(48):E5214–E5223) characterizes the human VOF bridging ventral and dorsolateral visual cortex in vivo; tractography does not establish monosynaptic face-patch wiring. |
| Fusiform Face Area (FFA) specialization and cytoarchitectonic localization in FG2/FG4 | [Kanwisher, McDermott & Chun 1997](https://doi.org/10.1523/JNEUROSCI.17-11-04302.1997) (*J Neurosci* 17(11):4302–4311) established face-selective activation in the human fusiform gyrus (FFA). [Weiner et al. 2017](https://doi.org/10.1093/cercor/bhw361) (*Cerebral Cortex* 27(1):146–161) maps the mid-fusiform sulcus separating medial FG1/FG3 from lateral FG2/FG4 and demonstrates probabilistic correspondence of pFus-faces/FFA-1 with FG2 and mFus-faces/FFA-2 with FG4. |
| Holistic face processing (inversion effect, FFA vs. LOC shift, and composite illusion) | [Yin 1969](https://doi.org/10.1037/h0027474) (*J Exp Psychol* 81(1):141–145) established the disproportionate face inversion effect. [Yovel & Kanwisher 2005](https://doi.org/10.1016/j.cub.2005.10.072) (*Curr Biol* 15(24):2256–2262) linked face inversion to reduced FFA selectivity alongside lateral occipital recruitment. [Young, Hellawell & Hay 1987](https://doi.org/10.1068/p160747) (*Perception* 16(6):747–759) demonstrated the composite face illusion and its disruption by misalignment or inversion. |
| Distributed core and extended face network; invariant identity vs. changeable social cues | [Haxby, Hoffman & Gobbini 2000](https://doi.org/10.1016/S1364-6613(00)01482-0) (*Trends Cogn Sci* 4(6):223–233) proposed the core/extended model separating invariant fusiform identity from changeable STS cues. [Duchaine & Yovel 2015](https://doi.org/10.1146/annurev-vision-082114-035518) (*Annu Rev Vis Sci* 1:393–416) updates this into interacting ventral and dorsal/lateral streams; [Pitcher & Ungerleider 2021](https://doi.org/10.1016/j.tics.2020.11.006) (*Trends Cogn Sci* 25(2):100–110) synthesizes the lateral MT → pSTS visual pathway for dynamic social perception. |
| Long-range ventral white-matter corridors (ILF/IFOF) and developmental prosopagnosia | [Thomas et al. 2009](https://doi.org/10.1038/nn.2224) (*Nat Neurosci* 12(1):29–31) reports reduced structural integrity along ventral temporal association pathways (including ILF and IFOF) in congenital/developmental prosopagnosia despite intact core occipital/fusiform regions in many cases. |
| Affective and evaluative arm: amygdala eye-gaze orienting, anterior insula disgust, and OFC social reward | [Adolphs et al. 2005](https://doi.org/10.1038/nature03086) (*Nature* 433:68–72) shows bilateral amygdala damage (patient S.M.) impairs spontaneous fixation on the eye region during fear recognition. [Calder et al. 2000](https://doi.org/10.1038/80586) (*Nat Neurosci* 3:1077–1078) links left anterior insula and adjoining basal-ganglia damage to impaired facial disgust recognition. [O'Doherty et al. 2003](https://doi.org/10.1016/s0028-3932(02)00145-8) (*Neuropsychologia* 41(2):147–155) demonstrates medial orbitofrontal modulation by facial attractiveness and smiling. |
| Covert autonomic familiarity in prosopagnosia vs. two-factor Capgras delusion | [Tranel & Damasio 1985](https://doi.org/10.1126/science.4012303) (*Science* 228(4706):1453–1454) demonstrated elevated skin-conductance responses to familiar faces without overt recognition in prosopagnosia. [Ellis & Young 1990](https://doi.org/10.1192/bjp.157.2.239) (*Br J Psychiatry* 157(2):239–248) proposed disrupted covert affective familiarity in Capgras delusion; [Coltheart 2007](https://doi.org/10.1080/17470210701338071) (*Q J Exp Psychol* 60(8):1041–1062) formalizes the two-factor model requiring both missing autonomic familiarity and impaired right-frontal belief evaluation. |
| Cognitive person-recognition architecture, visual lookup key vs. PIN store, and extended familiar-face systems | [Bruce & Young 1986](https://doi.org/10.1111/j.2044-8295.1986.tb02199.x) (*Br J Psychol* 77(3):305–327) established the sequential-interactive stage model separating structural encoding, face recognition units, person identity nodes (PINs), biographical semantics, and name generation; [Burton, Bruce & Johnston 1990](https://doi.org/10.1111/j.2044-8295.1990.tb02367.x) (*Br J Psychol* 81(3):361–380) formalized interactive activation between visual face keys and supramodal PIN memory. [Gobbini & Haxby 2007](https://doi.org/10.1016/j.neuropsychologia.2006.04.015) (*Neuropsychologia* 45(1):32–41) and [Visconti di Oleggio Castello et al. 2017](https://doi.org/10.1038/s41598-017-12559-1) (*Sci Rep* 7:12237) map familiar-face responses across precuneus, mPFC, TPJ, ATL, amygdala, and insula. |
| Chronometric latency progression (V1 → OFA → N170/FFA/pSTS → ATL/MTL & fast subcortical salience) | [Allison et al. 1994](https://doi.org/10.1152/jn.1994.71.2.821) (*J Neurophysiol* 71(2):821–825) recorded human intracranial face-specific N200/P180 responses on ventral temporal cortex; [Bentin et al. 1996](https://doi.org/10.1162/jocn.1996.8.6.551) (*J Cogn Neurosci* 8(6):551–565) characterized the ~170 ms N170 structural-encoding component; [Schweinberger et al. 2002](https://doi.org/10.1016/s0926-6410(02)00142-8) (*Cogn Brain Res* 14(3):398–409) established ~250 ms+ inferior/anterior temporal familiarity sensitivity; [Méndez-Bértolo et al. 2016](https://doi.org/10.1038/nn.4324) (*Nat Neurosci* 19(8):1041–1049) recorded rapid (~74 ms) LSF amygdala responses preceding detailed cortical discrimination. |
| Anterior temporal lobe in viewpoint-invariant identity and biographical semantics | [Collins & Olson 2014](https://doi.org/10.1016/j.neuropsychologia.2014.06.005) (*Neuropsychologia* 61:65–79) reviews human and primate evidence linking ventral anterior temporal cortex to viewpoint-invariant face representations and biographical person knowledge. |
| Human medial temporal lobe concept cells | [Quiroga et al. 2005](https://doi.org/10.1038/nature03687) (*Nature* 435:1102–1107) recorded human MTL single neurons (hippocampus, entorhinal cortex, amygdala) firing selectively to specific familiar individuals across visual formats and written names; [Quiroga et al. 2009](https://doi.org/10.1016/j.cub.2009.06.060) (*Curr Biol* 19(15):1308–1313, PMID `19631538`) extends this to explicit multimodal invariance including spoken names. |
| Left-biased proper-name retrieval and proper-name anomia vs. right-biased visual familiarity | [Damasio et al. 1996](https://doi.org/10.1038/380499a0) (*Nature* 380:499–505) and [Gainotti 2007](https://doi.org/10.1016/j.neuropsychologia.2006.12.013) (*Neuropsychologia* 45(8):1591–1607) link left temporal/frontotemporal damage to selective proper-name retrieval deficits (proper-name anomia) with preserved biographical knowledge, contrasting with right anterior temporal associative person-recognition impairments. |

## Glossary teaching-claim check — 2026-12-20

The lesson reuses **20** project-authored global glossary terms from `src/lesson/glossary.json`
(`lgn`, `v1`, `optic-radiation`, `photoreceptors`, `fovea`, `optic-chiasm`, `receptive-field`,
`magnocellular`, `parvocellular`, `retinotopy`, `cortical-magnification`, `saccade`,
`extrastriate`, `ipsilateral`, `contralateral`, `corpus-callosum`, `evoked-potential`, `n170`,
`m170`, `n250`) and defines **11** local terms (`ofa`, `ffa`, `mid-fusiform-sulcus`,
`holistic-processing`, `psts`, `prosopagnosia`, `capgras-delusion`, `anterior-temporal-lobe`,
`person-identity-node`, `concept-cells`, `proper-name-anomia`), totaling **31** effective
glossary entries with zero ID or spelling collisions and 100% rendered prose matching.
Local glossary entries are author-supplied curriculum aids and do not represent
independent project scientific certification or validate displayed geometries or animations.

## M1 Lesson-Note & Correction Log — 2026-12-20

- **Scene 1 hemiretina fix:** corrected swapped retinal sides so the left visual field maps to the **left eye's nasal retina** (crossing at the optic chiasm) and **right eye's temporal retina** (uncrossed) → right LGN/V1, and symmetrically for the right visual field → left LGN/V1, matching Jeffery (2001), `hemifield-split-v1.png`, and `retina-to-v1.md`.
- **Starter `entityNotes` (8 frontmatter entries):** concise contextual card notes for `landmark.optic-chiasm`, `region.lgn`, `region.v1`, `region.loa`, `region.fg2`, `region.fg4`, `tract.ilf`, and `tract.ifof`, qualified to match the cited primary sources above.

## M5 Overhaul & Audit Log — 2026-12-20

- **3 critical `region.julich-*` anatomy errors fixed** (see Full `region.julich-*` audit above): `julich-101` → `julich-062` (`Area Id7`) in Scene 6, `julich-067` ↔ `julich-141` swap between Scenes 6 and 7, and `julich-023:L` → `julich-026:L` (`DG`) in Scene 7 cue `atl-concept-neurons`.
- **3 new interactive `atlas-demo` widgets embedded (total = 5):** `retinotopic-v1-warp` (Scene 1), `gabor-filter` (Scene 2), and `methods-explorer` (`highlightUniversalBrain: true`, Scene 2), alongside retained `image-flip` and `composite-face` (Scene 3). `fidelity.lesson-demos` added to Scenes 1 and 2 and removed from demo-free Scenes 4 and 5.
- **Glossary & `entityNotes` (M1):** expanded `glossary.use` to 20 built-in terms (including `evoked-potential`, `n170`, `m170`, `n250`, `receptive-field`, `corpus-callosum`) and expanded `entityNotes` to 31 concise plain-text role notes (max 215 chars).
- **Prose hygiene (`FU-008`):** removed raw `fidelity.*` IDs, filter operator names, streamline/contour counts, and `"unparcellated in Jülich v3.0.3"` phrasing from student-facing prose/captions/notes; replaced loose photon-travel phrasing in Scenes 1–2 with optical inversion + phototransduction + axonal crossing; clarified Calder et al. (2000) insula + basal ganglia disgust evidence and representative vascular/structural lesion limits in Scenes 6 and 9.
- **M2–M4 polish:** added dual-tier `fibreFilter` (`display: highlight`, `contextOpacity: 0.10–0.14`) across Scenes 2–4; `selection.secondary` bilateral asymmetry on Scene 3 (`R > L`) and Scene 8 (`L > R`, now bilateral); grouped multi-step storyboards on Scene 6 (`affect-pathway-storyboard` 3 steps, `capgras-dissociation-spotlight` 2 steps) and Scene 3 (`inversion-comparison`); `autoLabelProse: true` and inline `[[entity:...]]` refs across Scenes 3, 6, 7, and 8; interactive `cascade` `mode`/`trigger` controls with computed slowdown (`speedNote: null`); and M4 overlays (`ffa2-patch-r` `surfacePatch` on `region.fg4:R`, `ilf-r-disconnect` `streamlineHighlight` on `tract.ilf:R` at `[40, -24, -11]`, and `anchorMni` pins on `region.v1:R` and `region.fg4:R`).
- **Verified demo citations (2026-12-20) & Refine Cycle 1 (2026-12-21):** verified DOIs for Schwartz (1980, primate scope), Daugman (1985), Jones & Palmer (1987), Churchland & Sejnowski (1988), and Quiroga et al. (2009, spoken-name concept cells); corrected Jeffery (2001) pages (`1393–1414`); corrected `universal-brain` modalities to `EEG`, `MEG`, `iEEG/ECoG`, `fMRI`, and `fNIRS` with upstream repo citations; removed 4 unsupported demo→cue bindings (`retinotopic-v1-warp` and `gabor-filter`); fixed Pitcher et al. (2007) OFA wording to parts (not spacing); and separated hypothesized progression from static undirected short-range contour context.

## Maintenance rule

When lesson prose changes a scientific, clinical, functional, or historical claim,
update this record and verify the exact source before merging. When the displayed
representation or its limitation changes, update both this record and the applicable
core traceability and fidelity records. Keep work status and approval evidence in the
GitHub Issue/PR rather than presenting an approved plan as shipped behavior.
