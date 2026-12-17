# Face Recognition Lesson Validation

Status: initial lesson-specific review and evidence record for
`src/lessons/face-recognition.md` (created 2026-12-17).

This record owns the lesson's teaching-claim evidence, section-level scientific and
pedagogical review, and curriculum-specific representation limits. It does not own
runtime geometry, transforms, activity models, dataset provenance, or data terms.
Those remain in [`../SCIENTIFIC_TRACEABILITY.md`](../SCIENTIFIC_TRACEABILITY.md),
[`../TRACT_SPACE_PROVENANCE.md`](../TRACT_SPACE_PROVENANCE.md),
[`../TRACT_REGION_MAPPING.md`](../TRACT_REGION_MAPPING.md), and
[`../../DATA_LICENSES.md`](../../DATA_LICENSES.md). A citation here supports the
teaching explanation; it does not upgrade the fidelity of a displayed shell, tract,
or animation.

## Review outcome

`src/lessons/face-recognition.md` retains explicit `status: draft` lifecycle metadata
pending formal human curriculum sign-off on this claim-and-evidence record. Passing the
schema/import validator and being registered in `src/lessons/library.json` does not
certify scientific approval or remove the `[DRAFT]` lifecycle marker.

The lesson remains valid only with its explicit representational boundaries: schematic
anterior eye-to-LGN topology, mirrored right optic-radiation source geometry,
population cytoarchitectonic Jülich-Brain v3.0.3 maximum-probability shells (not
individual functional face localizers, and lacking separate shells for the anterior
temporal pole, perirhinal cortex, posterior STS face peak, posterior cingulate cortex,
and retrosplenial cortex), illustrative cumulative-distance and 50/50 modeled
association-tract activity, zero-mean short-range contour vibration without U-fibre
certification, and categorical geometric endpoint filtering in Scene 2 that makes no
biological termination or connectivity claim.

## Section and scene review

| Section | Review conclusion |
|---|---|
| Title and introduction | Frames face recognition as a multi-stage perceptual, affective, semantic, episodic, and lexical problem; elicits predictions for Patient A (prosopagnosia with covert autonomic familiarity) and Patient B (Capgras delusion); states five observable objectives and previews the three-arc structure. |
| Topic entry (`orientation`) | Unnumbered whole-brain overview displaying cortex, schematic anterior pathway, optic radiation, LGN, V1, LOC-p, FG2/FG4, STS1/STS2, LB amygdala, CA1/entorhinal cortex, OFC, p32, Area 7M, ILF, and IFOF so the full distributed hierarchy is oriented before scrolling. |
| Scene 1 (`eyes-to-v1`) | Explains optimal upper-face foveal fixation, cortical magnification, chiasmatic hemifield splitting across V1 hemispheres, and parallel M/P spatial-frequency channels. Preserves schematic anterior and mirrored right optic-radiation disclosures. |
| Scene 2 (`early-extrastriate-ofa`) | Right-only occipital-extrastriate view covering V1–V4v, LOC-p/LOC-a (OFA neighborhood), VOF, and endpoint-filtered short-range contours (590 SWM contours; 153 right VOF streamlines shown out of 309 matching association contours). Rejects a strictly serial V1 → OFA → FFA feed via parallel and recurrent evidence. |
| Scene 3 (`fusiform-ffa`) | Stable settled inferior view (`playing: false`, `settled: true`) centered on bilateral ventral occipitotemporal cortex showing the mid-fusiform sulcus division (medial FG1/FG3 vs. lateral face-biased FG2/FG4) alongside collateral sulcus CoS1 and parahippocampal Ph1–Ph3. Explains holistic processing via the face inversion effect and composite face illusion. |
| Scene 4 (`sts-dynamic-route`) | Right-hemisphere lateral view contrasting invariant ventral identity (LOC → FG2/FG4) with changeable social cues along MT/V5 → pSTS → STS1/STS2 → TPJ, with VOF, MdLF, and ILF as macrostructural bundle context. Discloses that Jülich-Brain v3.0.3 does not separately parcellate the posterior STS face peak between MT/V5 and TPJ. |
| Scene 5 (`ventral-highways-to-extended`) | Right-hemisphere ventral view highlighting ILF and IFOF linking fusiform cortex to amygdala, entorhinal cortex, OFC/Fo1, and Area 45; explains developmental prosopagnosia cases with preserved local FFA responses via disrupted long-range connectivity. |
| Scene 6 (`emotion-salience-valuation`) | Right-hemisphere anterior-limbic view showing amygdala divisions (LB, SF, CM), anterior insula (Id7, Id8, Id10), OFC/Fo1, and ventral striatum (AcbM, AcbL). Resolves Patient A (covert autonomic familiarity) and Patient B (Capgras delusion under two-factor neurocognitive models). |
| Scene 7 (`biographical-semantic-episodic`) | Left-hemisphere midsagittal cutaway (`cutaway: 50`) contrasting viewpoint-invariant multimodal person identity and biographical semantics in the anterior temporal lobe (ATL / person identity node) with episodic autobiographical memory in entorhinal cortex and hippocampus (DG, CA1–CA3, Subiculum, HATA) plus human MTL concept cells. Explicitly discloses that ATL pole and perirhinal cortex lack separate Jülich shells. |
| Scene 8 (`person-knowledge-naming-social`) | Left-hemisphere midsagittal cutaway (`cutaway: 50`) showing medial precuneus (`Area 7M`), angular gyrus (`PGa`), mPFC/ACC (`p32`, `s32`, `Fp2`), `TPJ`, `Broca 44`, `Area 45`, `DLPFC`, `Arcuate`, and `IFOF`. Covers autobiographical familiarity, mentalizing/trait attribution, left-lateralized proper-name retrieval and anomia transfer, and working-memory control; discloses unparcellated PCC/RSC and ATL pole. |
| Scene 9 (`synthesis-network`) | Whole-brain closing synthesis reprising the distributed network (adding `Broca 44`), summarizing all tiers, distinguishing the four clinical breakdown syndromes (apperceptive prosopagnosia, associative/person-semantic prosopagnosia, Capgras delusion, proper-name anomia), and ending with a timed cumulative retrieval check. |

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
| Holistic face processing (inversion effect and composite face illusion) | [Yin 1969](https://doi.org/10.1037/h0027474) (*J Exp Psychol* 81(1):141–145) established the disproportionate face inversion effect. [Young, Hellawell & Hay 1987](https://doi.org/10.1068/p160747) (*Perception* 16(6):747–759) demonstrated the composite face illusion and its disruption by misalignment or inversion. |
| Distributed core and extended face network; invariant identity vs. changeable social cues | [Haxby, Hoffman & Gobbini 2000](https://doi.org/10.1016/S1364-6613(00)01482-0) (*Trends Cogn Sci* 4(6):223–233) proposed the core/extended model separating invariant fusiform identity from changeable STS cues. [Duchaine & Yovel 2015](https://doi.org/10.1146/annurev-vision-082114-035518) (*Annu Rev Vis Sci* 1:393–416) updates this into interacting ventral and dorsal/lateral streams; [Pitcher & Ungerleider 2021](https://doi.org/10.1016/j.tics.2020.11.006) (*Trends Cogn Sci* 25(2):100–110) synthesizes the lateral MT → pSTS visual pathway for dynamic social perception. |
| Long-range ventral white-matter corridors (ILF/IFOF) and developmental prosopagnosia | [Thomas et al. 2009](https://doi.org/10.1038/nn.2224) (*Nat Neurosci* 12(1):29–31) reports reduced structural integrity along ventral temporal association pathways (including ILF and IFOF) in congenital/developmental prosopagnosia despite intact core occipital/fusiform regions in many cases. |
| Affective and evaluative arm: amygdala eye-gaze orienting, anterior insula disgust, and OFC social reward | [Adolphs et al. 2005](https://doi.org/10.1038/nature03086) (*Nature* 433:68–72) shows bilateral amygdala damage (patient S.M.) impairs spontaneous fixation on the eye region during fear recognition. [Calder et al. 2000](https://doi.org/10.1038/80586) (*Nat Neurosci* 3:1077–1078) links human insula damage to impaired facial disgust recognition. [O'Doherty et al. 2003](https://doi.org/10.1016/s0028-3932(02)00145-8) (*Neuropsychologia* 41(2):147–155) demonstrates medial orbitofrontal modulation by facial attractiveness and smiling. |
| Covert autonomic familiarity in prosopagnosia vs. two-factor Capgras delusion | [Tranel & Damasio 1985](https://doi.org/10.1126/science.4012303) (*Science* 228(4706):1453–1454) demonstrated elevated skin-conductance responses to familiar faces without overt recognition in prosopagnosia. [Ellis & Young 1990](https://doi.org/10.1192/bjp.157.2.239) (*Br J Psychiatry* 157(2):239–248) proposed disrupted covert affective familiarity in Capgras delusion; [Coltheart 2007](https://doi.org/10.1080/17470210701338071) (*Q J Exp Psychol* 60(8):1041–1062) formalizes the two-factor model requiring both missing autonomic familiarity and impaired right-frontal belief evaluation. |
| Cognitive person-recognition architecture (PINs) and extended familiar-face systems | [Bruce & Young 1986](https://doi.org/10.1111/j.2044-8295.1986.tb02199.x) (*Br J Psychol* 77(3):305–327) established the sequential-interactive stage model separating structural encoding, face recognition units, person identity nodes (PINs), biographical semantics, and name generation. [Gobbini & Haxby 2007](https://doi.org/10.1016/j.neuropsychologia.2006.04.015) (*Neuropsychologia* 45(1):32–41) and [Visconti di Oleggio Castello et al. 2017](https://doi.org/10.1038/s41598-017-12559-1) (*Sci Rep* 7:12237) map familiar-face responses across precuneus, mPFC, TPJ, ATL, amygdala, and insula. |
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

## Representation dependencies and publication limits

- **Scene 2 right-only `touches-any` endpoint query:**
  Queries `[region.v1, region.v2, region.v3v, region.v4v, region.loa, region.lop]` with
  `hemispheres.global = { L: false, R: true }`. Against `public/data/fibre_endpoints.json`,
  this selects 899 right-hemisphere contours: 590 short-range contours and 309
  association contours (153 VOF, 123 IFOF, 33 ILF; quality summary across selected
  contours: 626 known, 50 unknown, 223 ambiguous). Scene 2 displays `layer.swm` (590) and
  `tract.vof` (153) while keeping `tract.ilf` and `tract.ifof` hidden to prevent ventral
  distraction from the occipital face territory.
- **Unparcellated cortical territories in Jülich-Brain v3.0.3:**
  The complete 157-region Jülich-Brain v3.0.3 maximum-probability catalog does not
  include separate cytoarchitectonic shells for the anterior temporal pole (ATL),
  perirhinal cortex, the posterior STS face peak (between MT/V5 and TPJ), posterior
  cingulate cortex (PCC), or retrosplenial cortex (RSC). Scenes 4, 7, 8, and 9 use
  adjacent parcellated shells as anatomical landmarks and disclose these boundary gaps
  explicitly in scene prose.
- **Core representation invariants:**
  All anterior eye-to-LGN strands remain **schematic**; right **optic radiation**
  streamlines remain **mirrored** from left tractography; all region shells are
  population cytoarchitectonic MPM surfaces (not individual functional face localizers);
  named association tracts use HCP-1065 population streamlines with the disclosed 50/50
  modeled direction assumption; short-range contours use zero-mean vibration and
  historical whole-volume GM/WM selection without U-fibre certification; all event
  rates/timings are illustrative; `cutaway: 50` in Scenes 7 and 8 is display-only
  midsagittal clipping; and the lesson declares no external supplementary images
  (`media: []`).

## Maintenance rule

When lesson prose changes a scientific, clinical, functional, or historical claim,
update this record and verify the exact source before merging. When the displayed
representation or its limitation changes, update both this record and the applicable
core traceability and fidelity records. Keep work status and approval evidence in the
lesson Bead rather than presenting an approved plan as shipped behavior.
