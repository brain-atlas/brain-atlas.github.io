# Face Recognition Lesson Validation

Status: curriculum-reviewed and released lesson evidence record for
[`src/lessons/face-recognition.md`](../../src/lessons/face-recognition.md)
(initial draft created 2026-12-17; upgraded to Lesson Schema v2 and approved for non-draft
static publication on 2026-12-17).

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
visual assets (`5` PNGs + `1` SVG), and explicit `fidelity.lesson-annotations` / `fidelity.lesson-demos` disclosures for every schematic
sulcus curve, functional patch locus, and schematic lesion marker.

The lesson remains valid only with its explicit representational boundaries: schematic
anterior eye-to-LGN topology, mirrored right optic-radiation source geometry,
population cytoarchitectonic Jülich-Brain v3.0.3 maximum-probability shells (not
individual functional face localizers, and lacking separate shells for the anterior
temporal pole, perirhinal cortex, posterior STS face peak, posterior cingulate cortex,
and retrosplenial cortex), schematic lesson annotations (`fidelity.lesson-annotations`)
for the mid-fusiform sulcus traces, pSTS/ATL face loci, and clinical lesion markers,
illustrative cumulative-distance and 50/50 modeled association-tract activity, zero-mean
short-range contour vibration without U-fibre certification, and categorical geometric
endpoint filtering in Scene 2 that makes no biological termination or connectivity claim.

## Packaged supplementary visuals (`public/media/lessons/face-recognition/`)

All six packaged visual files are stored locally under AGPL-3.0-only, generate zero
external network requests, and declare non-empty alt text, captions, and credits in
`src/lessons/library.json` and lesson frontmatter (synthetic Portrait A/B generation
prompts and the offline NumPy/SciPy compositing/filtering scripts are not retained in the
repository):

| Visual ID | Packaged path | Method and empirical basis |
|---|---|---|
| `hemifield-split-diagram` | `media/lessons/face-recognition/hemifield-split-v1.png` | Programmatically composited dark-mode diagram over generated studio Portrait A illustrating nasal-bridge fixation (Peterson & Eckstein 2012) and chiasmatic left/right hemifield sorting into contralateral V1/V2. |
| `spatial-frequency-channels` | `media/lessons/face-recognition/spatial-frequency-v1-v2.png` | Deterministic NumPy/SciPy filtering of Portrait A: isotropic Gaussian LSF (`sigma = 10.5`), Difference-of-Gaussians HSF, and 8-orientation 2D Gabor energy & junction map illustrating early M/P and V1->V2 decomposition (Nassi & Callaway 2009; Vuilleumier et al. 2003). |
| `face-upright-portrait` | `media/lessons/face-recognition/face-upright-a.png` | Clean, text-free dark-studio crop of Portrait A used inside the interactive `image-flip` `atlas-demo` in Scene 3 (`Yin 1969`; `Yovel & Kanwisher 2005`). |
| `composite-top-a` & `composite-bottom-b` | `media/lessons/face-recognition/composite-top-a.png`, `composite-bottom-b.png` | Head-width, eye-level, and skin-luminance normalized upper half (Portrait A eyes) and lower half (Portrait B jaw) cleanly cropped at the upper nasal bridge so the interactive `composite-face` `atlas-demo` lets learners slide halves continuously between aligned chimeric fusion and horizontal offset (`Young et al. 1987`). |
| `core-extended-schematic` | `media/lessons/face-recognition/core-to-extended-architecture.svg` | Self-contained dark-mode vector schematic (no `<script>`, no external URIs) with approximate chronometric onset windows (`~30–50 ms` LGN through `~400–600 ms` social/naming hubs) summarizing Core vs. Extended face systems after Haxby et al. (2000) and Duchaine & Yovel (2015). |

## Schematic lesion & landmark markers (`fidelity.lesson-annotations`)

Scenes 3, 4, 7, and 9 display schematic 3D annotations inside the single `mniGroup`
RAS-millimetre coordinate frame and declare `fidelity.lesson-annotations`:

| Scene | Marker ID | Kind & MNI mm | Scientific basis & limit |
|---|---|---|---|
| Scene 3 (`fusiform-ffa`) | `mfs-right`, `mfs-left` | `sulcus` traces between `x≈±37..±38.5`, `y=-68..-39`, `z=-14..-20` | Traces the longitudinal separation between medial Jülich FG1/FG3 and lateral FG2/FG4 shells (Weiner et al. 2017); illustrative centerline rather than individual sulcal segmentation. |
| Scene 4 (`sts-dynamic-route`) | `psts-faces` | `locus` `[53, -46, 8]`, `radiusMm: 9` | Approximate location of the posterior STS face patch between `MT` and `TPJ`, which lacks a separate Jülich v3.0.3 MPM shell. |
| Scene 5 (`ventral-highways-to-extended`) | `atl-ventral-r` | `locus` `[36, 4, -36]`, `radiusMm: 9` | Approximate right ventral anterior temporal locus where ventral `ILF` streamlines terminate adjacent to unparcellated temporal pole cortex. |
| Scene 7 (`biographical-semantic-episodic`) | `atl-face-patch` | `locus` `[-36, 4, -36]`, `radiusMm: 9` | Approximate ventral anterior temporal face patch adjacent to entorhinal cortex (ATL pole unparcellated in Jülich v3.0.3). |
| Scene 8 (`person-knowledge-naming-social`) | `atl-left-pole` | `locus` `[-36, 4, -36]`, `radiusMm: 9` | Approximate left anterior temporal lexical bridge into Arcuate/IFOF proper-name retrieval circuits. |
| Scene 9 (`synthesis-network`) | `lesion-ventral-r`, `lesion-amygdala-r`, `lesion-ventral-limbic` | `lesion` markers `[41, -52, -19]` (r=10), `[25, -3, -24]` (r=7), `[38, -24, -18]` (r=8) | Pedagogical lesion approximations illustrating right fusiform apperceptive prosopagnosia, amygdala salience deficits, and right ventral-limbic tract disconnection; not individual patient lesion masks. |

## Section and scene review

| Section | Review conclusion |
|---|---|
| Title, intro & objectives (`A`–`E`) | Sets up three clinical dissociations (Patients A, B, and C), presents an opening `predict` glass callout, defines five observable learning objectives (`A`–`E`), and introduces the distributed atlas via gently orbiting `orientation`. |
| Scene 1 (`eyes-to-v1`) | Combines anterior subpart cues (`anterior.crossing`, `anterior.left-hemifield`), posterior V1/OR transition cue, inline expandable `hemifield-split-diagram` figure, and `check` callout while keeping the 3D stage full-width. Preserves schematic anterior and mirrored right OR disclosures. |
| Scene 2 (`early-extrastriate-ofa`) | Starts with Right LGN -> Optic Radiation -> V1/V2 continuity + inline `spatial-frequency-channels` figure; Cue 1 advances across local right short-range (`62`) + `VOF` (`7`) `connects-within` contours with an illustrative `~60 → 90 ms` chronometric `cascade`; Cue 2 reveals downstream `tract.vof` (`153` R), `region.fg2`, `region.v3a`, `region.v3d`, `region.mt`, and `590` R short-range contours anchored at both ends, bounding geometric filtering in the `boundary` callout. |
| Scene 3 (`fusiform-ffa`) | Opens with a bilateral occipital-to-fusiform handoff bridging `V4v` & `LOC-a` across `50` real short-range `connects-between` contours (`20 L`, `30 R`, `~90 → 170 ms` `cascade`), then Cue 1 settles (`turntable: 0`, `cascade: null`) onto clear ventral cortex to contrast medial `FG1`/`FG3` against lateral `FG2`/`FG4` across `mfs-right`/`mfs-left`. Pairs interactive `image-flip` (`face-upright-portrait` synced with upright vs. inverted cortical shift cues per Yovel & Kanwisher 2005) and `composite-face` (`composite-top-a` / `composite-bottom-b`) `atlas-demo` widgets beside prose. |
| Scene 4 (`sts-dynamic-route`) | Right-hemisphere lateral view with matched right-hemisphere cortical shell (`cutaway: 0`), using `connects-within` (`67 swm + 88 vof`, zero dangling streams) and an illustrative `~75 → 240 ms` `cascade` (`V4v/LOC-p → MT/V5 & V3A → pSTS → STS1/STS2 & TPJ`), plus Cue 1 local temporo-parietal `touches-any` contours (`115 swm`). |
| Scene 5 (`ventral-highways-to-extended`) | Pairs right ventral `ILF`/`IFOF` streamlines (with occipital `V1`/`V2` and anterior `ATL`/`Fp1`/`OFC`/`Area 45` endpoints), an illustrative `~170 → 290 ms` `cascade`, inline expandable `core-extended-schematic` with timing badges, lookup-key framing, and `ILF` developmental prosopagnosia cue (Thomas et al. 2009). |
| Scene 6 (`emotion-salience-valuation`) | Right anterior-limbic view with matched right cortical shell (`cutaway: 0`), posterior `ILF`/`IFOF` roots, amygdala (`LB`, `SF`, `CM`), anterior insula (`Id7`, `Id8`, `Id10`), `OFC`/`Fo1`, frontal pole (`Fp1`/`Fp2`), and `AcbM`/`AcbL`; includes `check` callout resolving Patient A vs. two-factor Capgras delusion (`Patient B`). |
| Scene 7 (`biographical-semantic-episodic`) | Left-hemisphere view (`L: true, R: false`, `cutaway: 0`) connecting `LOC-a`/`FG2`/`FG4` along Left `ILF` into `atl-face-patch` and entorhinal-hippocampal concept-cell circuitry (`CA1`–`CA3`, `DG`, subiculum, amygdala), clearly distinguishing visual lookup-key failure (prosopagnosia with preserved voice/name lookup) from supramodal person-store degradation (bilateral `ATL` degeneration / semantic dementia). |
| Scene 8 (`person-knowledge-naming-social`) | Left-hemisphere familiar-person and lexical network (`L: true, R: false`, `cutaway: 0`) spanning mPFC/precuneus/PGa/TPJ into `Broca 44:L`, `Area 45:L`, `DLPFC:L`, `Arcuate:L`, and `IFOF:L`, with `transfer` callout contrasting right vs. left anterior temporal loss (`Patient C`). |
| Scene 9 (`synthesis-network`) | Closing bilateral distributed recap pairing full-stage 3D pathways (`ILF`, `IFOF`, `Arcuate` with complete endpoints), an illustrative `~70 → 450 ms` whole-hierarchy `cascade`, three comparative schematic clinical lesion markers (`lesion-ventral-r`, `lesion-ventral-limbic`, `lesion-amygdala-r`) in settled Cue 1, plus collapsible `retrieval` synthesis check linked to `[LO: A]`–`[LO: E]`. |

## Teaching-claim evidence

The primary sources and reviews below were verified on 2026-12-17. Species, method,
and population limits remain part of the supported scope.

| Lesson claim area | Evidence and scope |
|---|---|
| Optimal gaze fixation just below the eyes for facial identification | [Peterson & Eckstein 2012](https://doi.org/10.1073/pnas.1214269109) (*PNAS* 109(48):E3314–E3323) demonstrates that human observers spontaneously fixate just below the eyes across face-recognition tasks and that this position maximizes visual information extraction. |
| Partial decussation at the optic chiasm and hemifield organization | [Jeffery 2001](https://doi.org/10.1152/physrev.2001.81.4.1393) (*Physiol Rev* 81(4):1393–1422) reviews optic-chiasm organization: nasal retinal fibres cross while temporal fibres remain uncrossed, splitting a fixated face down the vertical midline across V1 hemispheres. |
| Parallel M/P pathways and spatial-frequency sensitivities in face processing | [Nassi & Callaway 2009](https://doi.org/10.1038/nrn2619) (*Nat Rev Neurosci* 10:360–372) reviews primate parallel M/P retinogeniculate channels. [Vuilleumier et al. 2003](https://doi.org/10.1038/nn1057) (*Nat Neurosci* 6:624–631) shows distinct low- vs. high-spatial-frequency sensitivities for coarse emotional/global cues versus fine identity detail in human face circuits. |
| Human V1 retinotopy and cortical magnification | [Benson et al. 2012](https://doi.org/10.1016/j.cub.2012.09.014) (*Curr Biol* 22:2081–2085) links human V1 retinotopy and foveal cortical magnification to cortical surface topology; displayed V1 shells represent population anatomy rather than an individual retinotopic map. |
| OFA early part analysis (~60–100 ms) and non-serial recurrent organization | [Pitcher, Walsh, Yovel & Duchaine 2007](https://doi.org/10.1016/j.cub.2007.07.063) (*Curr Biol* 17(18):1568–1573) uses TMS to show right OFA involvement around 60–100 ms in face-part discrimination. [Rossion et al. 2003](https://doi.org/10.1093/brain/awg241) (*Brain* 126:2381–2395) documents preserved fusiform face-selective activation despite right occipital face-area damage, supporting parallel and recurrent routes over a strict serial chain. |
| Vertical Occipital Fasciculus (VOF) linking ventral and dorsal/lateral visual cortex | [Yeatman et al. 2014](https://doi.org/10.1073/pnas.1418503111) (*PNAS* 111(48):E5214–E5223) characterizes the human VOF bridging ventral and dorsolateral visual cortex in vivo; tractography does not establish monosynaptic face-patch wiring. |
| Fusiform Face Area (FFA) specialization and cytoarchitectonic localization in FG2/FG4 | [Kanwisher, McDermott & Chun 1997](https://doi.org/10.1523/JNEUROSCI.17-11-04302.1997) (*J Neurosci* 17(11):4302–4311) established face-selective activation in the human fusiform gyrus (FFA). [Weiner et al. 2017](https://doi.org/10.1093/cercor/bhw361) (*Cerebral Cortex* 27(1):146–161) maps the mid-fusiform sulcus separating medial FG1/FG3 from lateral FG2/FG4 and demonstrates probabilistic correspondence of pFus-faces/FFA-1 with FG2 and mFus-faces/FFA-2 with FG4. |
| Holistic face processing (inversion effect, FFA vs. LOC shift, and composite illusion) | [Yin 1969](https://doi.org/10.1037/h0027474) (*J Exp Psychol* 81(1):141–145) established the disproportionate face inversion effect. [Yovel & Kanwisher 2005](https://doi.org/10.1016/j.cub.2005.10.072) (*Curr Biol* 15(24):2256–2262) linked face inversion to reduced FFA selectivity alongside lateral occipital recruitment. [Young, Hellawell & Hay 1987](https://doi.org/10.1068/p160747) (*Perception* 16(6):747–759) demonstrated the composite face illusion and its disruption by misalignment or inversion. |
| Distributed core and extended face network; invariant identity vs. changeable social cues | [Haxby, Hoffman & Gobbini 2000](https://doi.org/10.1016/S1364-6613(00)01482-0) (*Trends Cogn Sci* 4(6):223–233) proposed the core/extended model separating invariant fusiform identity from changeable STS cues. [Duchaine & Yovel 2015](https://doi.org/10.1146/annurev-vision-082114-035518) (*Annu Rev Vis Sci* 1:393–416) updates this into interacting ventral and dorsal/lateral streams; [Pitcher & Ungerleider 2021](https://doi.org/10.1016/j.tics.2020.11.006) (*Trends Cogn Sci* 25(2):100–110) synthesizes the lateral MT -> pSTS visual pathway for dynamic social perception. |
| Long-range ventral white-matter corridors (ILF/IFOF) and developmental prosopagnosia | [Thomas et al. 2009](https://doi.org/10.1038/nn.2224) (*Nat Neurosci* 12(1):29–31) reports reduced structural integrity along ventral temporal association pathways (including ILF and IFOF) in congenital/developmental prosopagnosia despite intact core occipital/fusiform regions in many cases. |
| Affective and evaluative arm: amygdala eye-gaze orienting, anterior insula disgust, and OFC social reward | [Adolphs et al. 2005](https://doi.org/10.1038/nature03086) (*Nature* 433:68–72) shows bilateral amygdala damage (patient S.M.) impairs spontaneous fixation on the eye region during fear recognition. [Calder et al. 2000](https://doi.org/10.1038/80586) (*Nat Neurosci* 3:1077–1078) links human insula damage to impaired facial disgust recognition. [O'Doherty et al. 2003](https://doi.org/10.1016/s0028-3932(02)00145-8) (*Neuropsychologia* 41(2):147–155) demonstrates medial orbitofrontal modulation by facial attractiveness and smiling. |
| Covert autonomic familiarity in prosopagnosia vs. two-factor Capgras delusion | [Tranel & Damasio 1985](https://doi.org/10.1126/science.4012303) (*Science* 228(4706):1453–1454) demonstrated elevated skin-conductance responses to familiar faces without overt recognition in prosopagnosia. [Ellis & Young 1990](https://doi.org/10.1192/bjp.157.2.239) (*Br J Psychiatry* 157(2):239–248) proposed disrupted covert affective familiarity in Capgras delusion; [Coltheart 2007](https://doi.org/10.1080/17470210701338071) (*Q J Exp Psychol* 60(8):1041–1062) formalizes the two-factor model requiring both missing autonomic familiarity and impaired right-frontal belief evaluation. |
| Cognitive person-recognition architecture, visual lookup key vs. PIN store, and extended familiar-face systems | [Bruce & Young 1986](https://doi.org/10.1111/j.2044-8295.1986.tb02199.x) (*Br J Psychol* 77(3):305–327) established the sequential-interactive stage model separating structural encoding, face recognition units, person identity nodes (PINs), biographical semantics, and name generation; [Burton, Bruce & Johnston 1990](https://doi.org/10.1111/j.2044-8295.1990.tb02367.x) (*Br J Psychol* 81(3):361–380) formalized interactive activation between visual face keys and supramodal PIN memory. [Gobbini & Haxby 2007](https://doi.org/10.1016/j.neuropsychologia.2006.04.015) (*Neuropsychologia* 45(1):32–41) and [Visconti di Oleggio Castello et al. 2017](https://doi.org/10.1038/s41598-017-12559-1) (*Sci Rep* 7:12237) map familiar-face responses across precuneus, mPFC, TPJ, ATL, amygdala, and insula. |
| Chronometric latency progression (V1 -> OFA -> N170/FFA/pSTS -> ATL/MTL & fast subcortical salience) | [Allison et al. 1994](https://doi.org/10.1152/jn.1994.71.2.821) (*J Neurophysiol* 71(2):821–825) recorded human intracranial face-specific N200/P180 responses on ventral temporal cortex; [Bentin et al. 1996](https://doi.org/10.1162/jocn.1996.8.6.551) (*J Cogn Neurosci* 8(6):551–565) characterized the ~170 ms N170 structural-encoding component; [Schweinberger et al. 2002](https://doi.org/10.1016/s0926-6410(02)00142-8) (*Cogn Brain Res* 14(3):398–409) established ~250 ms+ inferior/anterior temporal familiarity sensitivity; [Méndez-Bértolo et al. 2016](https://doi.org/10.1038/nn.4324) (*Nat Neurosci* 19(8):1041–1049) recorded rapid (~74 ms) LSF amygdala responses preceding detailed cortical discrimination. |
| Anterior temporal lobe in viewpoint-invariant identity and biographical semantics | [Collins & Olson 2014](https://doi.org/10.1016/j.neuropsychologia.2014.06.005) (*Neuropsychologia* 61:65–79) reviews human and primate evidence linking ventral anterior temporal cortex to viewpoint-invariant face representations and biographical person knowledge. |
| Human medial temporal lobe concept cells | [Quiroga et al. 2005](https://doi.org/10.1038/nature03687) (*Nature* 435:1102–1107) recorded human MTL single neurons (hippocampus, entorhinal cortex, amygdala) firing selectively to specific familiar individuals across visual formats and written/spoken names. |
| Left-biased proper-name retrieval and proper-name anomia vs. right-biased visual familiarity | [Damasio et al. 1996](https://doi.org/10.1038/380499a0) (*Nature* 380:499–505) and [Gainotti 2007](https://doi.org/10.1016/j.neuropsychologia.2006.12.013) (*Neuropsychologia* 45(8):1591–1607) link left temporal/frontotemporal damage to selective proper-name retrieval deficits (proper-name anomia) with preserved biographical knowledge, contrasting with right anterior temporal associative person-recognition impairments. |

## Glossary teaching-claim check — 2026-12-17

The lesson reuses the three project-authored global glossary terms (`lgn`, `v1`, and
`optic-radiation`, documented in
[`retina-to-v1-validation.md`](retina-to-v1-validation.md#glossary-teaching-claim-check--2026-10-16))
and defines 11 original local terms (`ofa`, `ffa`, `mid-fusiform-sulcus`,
`holistic-processing`, `psts`, `prosopagnosia`, `capgras-delusion`,
`anterior-temporal-lobe`, `person-identity-node`, `concept-cells`, `proper-name-anomia`).
All local definitions are concise plain-text paraphrases grounded in the cited primary
papers above. Local glossary entries are author-supplied curriculum aids and do not
represent independent project scientific certification or validate displayed geometries
or animations.

## M1 Lesson-Note & Correction Log — 2026-12-20

- **Scene 1 hemiretina fix (`src/lessons/face-recognition.md:266,299`):** corrected swapped retinal sides so the left visual field maps to the **left eye's nasal retina** (crossing at the optic chiasm) and **right eye's temporal retina** (uncrossed) → right LGN/V1, and symmetrically for the right visual field → left LGN/V1, matching Jeffery (2001), `hemifield-split-v1.png`, and `retina-to-v1.md`.
- **Starter `entityNotes` (8 frontmatter entries):** concise contextual card notes for `landmark.optic-chiasm`, `region.lgn`, `region.v1`, `region.loa`, `region.fg2`, `region.fg4`, `tract.ilf`, and `tract.ifof`, qualified to match the cited primary sources above (Jeffery 2001; Nassi & Callaway 2009; Benson et al. 2012; Pitcher et al. 2007; Weiner et al. 2017; Thomas et al. 2009; Haxby et al. 2000). OFA proxy status, probabilistic FG2/FG4 correspondence (Weiner et al. 2017, mapping evidence rather than parcel-wide identity selectivity), congenital/developmental prosopagnosia scope for ILF (Thomas et al. 2009), and network-level ILF/IFOF hypotheses remain explicitly qualified; unverified apperceptive/associative clinical subtype clauses were removed from the `region.fg4` and `tract.ilf` starter notes.

## Maintenance rule

When lesson prose changes a scientific, clinical, functional, or historical claim,
update this record and verify the exact source before merging. When the displayed
representation or its limitation changes, update both this record and the applicable
core traceability and fidelity records. Keep work status and approval evidence in the
GitHub Issue/PR rather than presenting an approved plan as shipped behavior.
