---
title: "From Eyes to Personhood: How the Brain Recognizes Faces"
schema: 1
status: draft
entryScene: orientation
summary: Trace face processing from foveal retinal sampling through core occipitotemporal face networks into limbic familiarity, biographical memory, mentalizing, and proper-name retrieval.
glossary:
  use: [lgn, v1, optic-radiation]
  terms:
    - id: ofa
      term: OFA
      aliases: [Occipital Face Area]
      definition: A functionally defined face-selective region in inferior and lateral occipital cortex that analyzes facial parts and early face configurations in recurrent interaction with fusiform cortex.
    - id: ffa
      term: FFA
      aliases: [Fusiform Face Area]
      definition: A functionally defined face-selective complex on the lateral fusiform gyrus (typically divided into posterior pFus-faces and mid-fusiform mFus-faces) that integrates facial features into holistic identity representations.
    - id: mid-fusiform-sulcus
      term: mid-fusiform sulcus
      aliases: [MFS]
      definition: A shallow longitudinal sulcus on the ventral temporal surface that reliably divides medial fusiform cytoarchitectonic areas (FG1, FG3) from lateral face-biased areas (FG2, FG4).
    - id: holistic-processing
      term: holistic processing
      aliases: [configural processing]
      definition: Encoding facial parts and their spatial relationships as a unified whole rather than as an independent checklist of features.
    - id: psts
      term: pSTS
      aliases: [posterior superior temporal sulcus]
      definition: "Posterior superior temporal sulcus: a lateral visual-social hub sensitive to changeable facial cues such as eye gaze, dynamic facial expressions, and speech-related mouth motion."
    - id: prosopagnosia
      term: prosopagnosia
      aliases: [acquired prosopagnosia, developmental prosopagnosia]
      definition: Selective impairment in recognizing familiar faces despite intact basic vision; it can arise from brain injury (acquired) or atypical development without focal lesions (developmental).
    - id: capgras-delusion
      term: Capgras delusion
      aliases: [Capgras syndrome]
      definition: A neuropsychiatric syndrome in which a person visually identifies a familiar loved one yet believes they have been replaced by an identical impostor, linked to disrupted affective familiarity signaling together with impaired belief evaluation.
    - id: anterior-temporal-lobe
      term: anterior temporal lobe
      aliases: [ATL, temporal pole]
      definition: Anterior ventral and polar temporal cortex that links viewpoint-invariant face representations to multimodal person identity and biographical semantic knowledge.
    - id: person-identity-node
      term: person identity node
      aliases: [person identity nodes, PIN, PINs]
      definition: A cognitive stage in face-recognition models where modality-independent identity integrates cues from face, voice, and name to unlock biographical knowledge about a specific individual.
    - id: concept-cells
      term: concept cells
      aliases: [concept cell]
      definition: Neurons recorded in the human medial temporal lobe (hippocampus, entorhinal cortex, and amygdala) that fire selectively to a specific familiar person across different photographs, caricatures, and written or spoken names.
    - id: proper-name-anomia
      term: proper-name anomia
      aliases: [anomia for proper names]
      definition: Selective difficulty retrieving people's names despite recognizing their faces and accurately recalling their biographical details, most often linked to left anterior temporal or left frontotemporal disruption.
---

# From Eyes to Personhood: How the Brain Recognizes Faces

Recognizing someone across a crowded room feels instantaneous, yet it is one of the
most demanding computations the human brain performs. Every face shares the same basic
layout—two eyes above a nose above a mouth—and constantly shifts in lighting, angle,
expression, and age. Worse still, visually recognizing a face is only half the story:
a fraction of a second after sight, a familiar face unlocks gut emotional warmth,
shared memories, social expectations, and a name.

> **Predict before you begin:** Consider two neurological patients:
>
> - **Patient A** cannot recognize her spouse's face in a photograph or on the street,
>   yet recognizes him immediately by voice. Surprisingly, her skin conductance still
>   rises subtly when she views his photograph compared with a stranger's.
> - **Patient B** accurately identifies his mother's face and reads her facial
>   expressions normally, yet insists she is an identical-looking impostor because
>   looking at her feels emotionally hollow.
>
> Can a single "face recognition center" explain both patients? Predict which stages
> are disrupted—and which remain intact—in each case. We will test your model in
> Scenes 6 and 9.

By the end of nine scenes, you should be able to:

1. **trace** facial visual input from foveal retinal sampling through the optic chiasm,
   LGN, optic radiation, and V1 into face-selective occipitotemporal cortex;
2. **distinguish** the computational roles of the core face network—occipital face
   territory (OFA), lateral fusiform face territory (FFA in FG2/FG4), and the lateral
   STS route for changeable social cues;
3. **explain** how long-range white-matter pathways connect core face perception to the
   extended network supporting affective familiarity, biographical semantics, episodic
   autobiographical recall, mentalizing, and proper-name retrieval;
4. **predict** how lesions at different sites dissociate face perception, covert
   autonomic familiarity, biographical knowledge, and proper naming; and
5. **distinguish** population cytoarchitectonic shells and tractography from individual
   functional localizers, unparcellated cortical territory, and illustrative display
   activity.

The lesson progresses in three arcs: **early visual encoding** (Scene 1), the **core
face-perception network** (Scenes 2–4), and the **extended cognitive and memory
network beyond the FFA** (Scenes 5–9).

```atlas-scene
id: orientation
title: Map the distributed face-processing network
visual: atlas
camera:
  position: [205, 68, -190]
  target: [0, 0, 0]
  transition: { kind: ease, durationMs: 900 }
show:
  - layer.cortex
  - pathway.anterior
  - pathway.optic-radiation
  - region.lgn
  - region.v1
  - region.lop
  - region.fg2
  - region.fg4
  - region.julich-093
  - region.sts2
  - region.julich-066
  - region.julich-027
  - region.julich-025
  - region.ofc
  - region.julich-020
  - region.julich-060
  - tract.ilf
  - tract.ifof
fidelity:
  - fidelity.cortex
  - fidelity.julich-regions
  - fidelity.anterior-pathway
  - fidelity.optic-radiation
  - fidelity.association-tracts
cutaway: 0
tissueOpacity: 0.12
playback:
  playing: true
  speed: 65
  settled: false
selection:
  selected: null
  emphasized: [pathway.anterior, region.lgn, pathway.optic-radiation, region.v1, region.fg2, region.fg4, region.julich-066, region.julich-027, region.julich-020, region.julich-060, tract.ilf, tract.ifof]
  strength: 0.72
controls:
  mode: look
layout: dominant
```

## Overview of the distributed face-processing network

Face recognition spans the entire brain: early visual pathways deliver retinotopic
contrast from eyes to V1; core occipitotemporal areas extract facial parts, holistic
identity, and dynamic expressions; and extended limbic, temporal, parietal, and frontal
hubs attach emotional familiarity, biographical history, social traits, and names.

```atlas-scene
id: eyes-to-v1
title: "From eyes to V1: foveal sampling and early visual channels"
visual: atlas
camera:
  position: [168, 80, -172]
  target: [0, -10, 12]
  transition: { kind: ease, durationMs: 900 }
show:
  - layer.cortex
  - pathway.anterior
  - pathway.optic-radiation
  - region.lgn
  - region.v1
  - region.v2
fidelity:
  - fidelity.cortex
  - fidelity.julich-regions
  - fidelity.anterior-pathway
  - fidelity.optic-radiation
cutaway: 0
tissueOpacity: 0.11
playback:
  playing: true
  speed: 65
  settled: false
selection:
  selected: pathway.anterior
  emphasized: [pathway.anterior, region.lgn, pathway.optic-radiation, region.v1, region.v2]
  strength: 0.85
controls:
  mode: look
layout: dominant
```

## From eyes to V1: foveal sampling and early visual channels

Face recognition begins with how the eyes sample a face. Rather than scanning randomly,
human observers spontaneously fixate just below the eyes and near the bridge of the
nose—the diagnostic center that packs the eyes, brows, and upper nose onto the
**fovea**. Because central vision receives disproportionately large cortical territory
in primary visual cortex (**cortical magnification**), fixating the upper face gives
downstream areas dense spatial resolution for subtle differences in eye spacing and
feature shape.

Before signals ever reach face-selective cortex, early vision splits and reorganizes
them in two consequential ways:

- **Hemifield splitting at the optic chiasm:** Nasal retinal fibres cross the midline
  while temporal fibres remain uncrossed. When you look straight at the bridge of
  someone's nose, the **left half of their face** (your left visual hemifield) projects
  through the right optic tract, right LGN, and right optic radiation to **right V1**,
  while the **right half of their face** projects to **left V1**. A single fixated face
  therefore enters the cortex split down the vertical midline and must be stitched
  together across hemispheres in higher visual areas.
- **Parallel spatial-frequency channels in retina and LGN:** **Magnocellular (M)**
  channels carry rapid, coarse, low-spatial-frequency information (global shading, head
  outline, and broad expression contrast), whereas **parvocellular (P)** channels carry
  slower, finer high-spatial-frequency detail (sharp contours, eyelashes, and subtle
  local texture). In **V1** and **V2**, neurons combine these inputs into oriented edges,
  local contrast, spatial scale, and binocular depth—not yet a "face," only the raw
  building blocks of one.

> **Predict, then check:** You fixate directly on the tip of a friend's nose. Which
> hemisphere's V1 initially receives the side of her face to your left, and why is rapid
> low-spatial-frequency information still useful before fine detail finishes arriving?
>
> *Check:* Your **right V1** receives the left visual hemifield from both eyes. Coarse
> low-spatial-frequency signals already preserve the broad dark-eye/light-cheek geometry
> of a face and gross emotional expressions, allowing rapid face detection and early
> top-down guidance while finer parvocellular detail refines identity.

> **Scene boundaries and limitations:** The anterior eye-to-LGN strands are **schematic**
> teaching geometry showing hemidecussation topology rather than measured orbital anatomy
> or retinotopy. Left optic-radiation streamlines derive from HCP-1065 population
> tractography, whereas the displayed **right optic radiation is mirrored from the left**
> at runtime. LGN, V1, and V2 are population Jülich-Brain shells, and all moving dots and
> tracer timings are **illustrative** rather than recorded neural firing.

```atlas-scene
id: early-extrastriate-ofa
title: Early extrastriate cortex and the occipital face territory
visual: atlas
camera:
  position: [118, -6, 114]
  target: [29, -8, 64]
  transition: { kind: ease, durationMs: 900 }
show:
  - layer.cortex
  - layer.swm
  - region.v1
  - region.v2
  - region.v3v
  - region.v4v
  - region.lop
  - region.loa
  - tract.vof
fibreFilter:
  preset: null
  mode: touches-any
  setA: [region.v1, region.v2, region.v3v, region.v4v, region.loa, region.lop]
  setB: []
fidelity:
  - fidelity.cortex
  - fidelity.julich-regions
  - fidelity.association-tracts
  - fidelity.superficial-white-matter
hemispheres:
  global: { L: false, R: true }
cutaway: 0
tissueOpacity: 0.12
playback:
  playing: true
  speed: 65
  settled: false
selection:
  selected: region.lop
  emphasized: [region.v3v, region.v4v, region.lop, region.loa, tract.vof]
  strength: 0.85
controls:
  mode: look
layout: detail
```

## Early extrastriate cortex and the occipital face territory

Moving anteriorly from V1 through **V2**, **V3v**, and **V4v** into lateral and
inferior occipital cortex (**LOC-p** and **LOC-a**), receptive fields expand and begin
integrating local edges across larger patches of visual space. It is in this inferior
and lateral occipital neighborhood that functional MRI reliably identifies the earliest
face-selective node of the core network: the **Occipital Face Area (OFA)**.

What computational job changes here?

- **From edges to facial parts:** Whereas V1 responds to isolated oriented bars,
  neurons in the OFA territory respond strongly to recognizable **facial components**
  (eyes, nose, mouth) and coarse first-order face-like layouts, even when parts are
  rearranged.
- **Fast, recurrent—not strictly one-way—processing:** Transcranial magnetic
  stimulation (TMS) studies show that disrupting right OFA around 60–100 milliseconds
  after stimulus onset impairs discrimination of individual face parts. Yet the visual
  system is not a rigid assembly line: patients with focal right OFA damage can still
  show face-selective activation further downstream in the fusiform gyrus via parallel
  extrastriate routes, and fusiform areas continuously send feedback to refine occipital
  representations.
- **Bridging ventral and lateral visual streams:** The **Vertical Occipital Fasciculus
  (VOF)** runs vertically between ventral occipital-temporal cortex and dorsal/lateral
  visual areas, supplying an anatomical corridor alongside dense local short-range
  fibres for cross-talk early in the visual hierarchy.

This view isolates the **right hemisphere**, where face-selective responses are on
average larger and stronger, though early occipital face processing operates
bilaterally.

> **Self-explanation:** Why does evidence that the fusiform gyrus can still activate
> after right OFA damage challenge a strictly serial "V1 → OFA → FFA" chain? Pause and
> formulate your explanation before checking below.
>
> *Check:* If the FFA could receive face information only through the OFA, destroying
> right OFA would silence downstream fusiform face responses. Preserved fusiform
> activation shows that early extrastriate areas feed fusiform cortex through multiple
> parallel routes, while recurrent feedback between fusiform and occipital regions
> refines fine part analysis.

> **Scene boundaries and limitations:** **LOC-p** and **LOC-a** are population
> cytoarchitectonic Jülich-Brain maximum-probability shells representing the approximate
> anatomical neighborhood of functional OFA—they are **not** an individual subject's
> fMRI face-localizer mask. The right-hemisphere endpoint query retains 590 short-range
> contours and 153 VOF streamlines with at least one unordered geometric endpoint
> assigned to V1, V2, V3v, V4v, LOC-a, or LOC-p. Historical whole-volume GM/WM selection
> does not certify superficial white matter or U-fibre identity, and geometric proximity
> does not prove biological termination, connection strength, or travel direction. VOF
> events use a disclosed 50/50 modeled direction assumption; short-range contour dots
> vibrate with zero mean and no net travel.

```atlas-scene
id: fusiform-ffa
title: "The fusiform face territory (FG2 and FG4): holistic identity"
visual: atlas
camera:
  position: [-14, -210, -40]
  target: [0, -18, 34]
  transition: { kind: ease, durationMs: 900 }
show:
  - layer.cortex
  - region.fg1
  - region.fg2
  - region.fg3
  - region.fg4
  - region.julich-134
  - region.julich-135
  - region.julich-136
  - region.julich-137
fidelity:
  - fidelity.cortex
  - fidelity.julich-regions
cutaway: 0
tissueOpacity: 0.11
playback:
  playing: false
  speed: 70
  settled: true
selection:
  selected: region.fg4
  emphasized: [region.fg2, region.fg4]
  strength: 0.9
controls:
  mode: look
layout: dominant
```

## The fusiform face territory (FG2 and FG4): holistic identity

Viewed from beneath the brain, the bilateral ventral occipitotemporal surface reveals
the best-known hub of the core face system: the **Fusiform Face Area (FFA)**. Modern
cytoarchitectonic and functional-MRI mapping shows that the FFA is neither a single
undifferentiated patch nor randomly placed on the fusiform gyrus:

- **The mid-fusiform sulcus landmark:** The shallow **mid-fusiform sulcus** divides the
  fusiform gyrus into a **medial** pair of cytoarchitectonic areas (**FG1** posteriorly
  and **FG3** anteriorly) and a **lateral** pair (**FG2** posteriorly and **FG4**
  anteriorly). Functional face-selective patches—posterior **pFus-faces (FFA-1)** and
  anterior **mFus-faces (FFA-2)**—map predominantly onto **lateral areas FG2 and FG4**
  (highlighted here). Immediately medial to FG1 and FG3, across the collateral sulcus
  (**Area CoS1**), lie **parahippocampal areas Ph1–Ph3**, a territory biased toward
  scenes, landmarks, and peripheral spatial layout rather than foveated faces.
- **Holistic processing of facial identity:** Whereas the occipital face territory
  emphasizes local features, fusiform face circuits bind eyes, nose, mouth, and their
  exact spatial spacing into an integrated whole (**holistic processing**). Two classic
  behavioral signatures reveal this specialization:
  1. **The face inversion effect:** Turning a face upside down impairs recognition far
     more severely than turning a house or airplane upside down, because inversion
     disrupts upright holistic templates and forces slow, feature-by-feature inspection.
  2. **The composite face illusion:** Aligning the top half of one person's face with the
     bottom half of another makes it almost impossible to judge the top half
     independently—the brain automatically fuses both halves into a single new face
     unless the halves are misaligned.
- **Bilateral network with right-hemisphere predominance:** Both hemispheres contain
  FG2 and FG4 and respond to faces, yet face selectivity is typically stronger and more
  extensive in the **right hemisphere**. Correspondingly, unilateral right ventral
  occipitotemporal lesions produce **acquired prosopagnosia** far more often than
  isolated left-hemisphere lesions, while bilateral ventral lesions cause the most
  profound apperceptive face-recognition deficits.

> **Check your model:** Why does shifting the top and bottom halves of a composite face
> out of alignment by a few millimeters suddenly make it much easier to recognize the
> top half? Pause before checking below.
>
> *Check:* Misalignment breaks the upright whole-face template that engages holistic
> binding in FG2/FG4, allowing the visual system to inspect the top half's features
> without automatic interference from the bottom half.

> **Scene boundaries and limitations:** This stable structural view displays bilateral
> population cytoarchitectonic Jülich-Brain maximum-probability shells (**FG1–FG4**,
> **CoS1**, and **Ph1–Ph3**). Although human cytoarchitectonic-functional studies show
> strong probabilistic overlap between pFus-faces/FFA-1 and **FG2**, and between
> mFus-faces/FFA-2 and **FG4**, these shells are **not** individual fMRI face-localizer
> boundaries, nor do they separate intermingled body- or word-selective subregions within
> the lateral fusiform gyrus.

```atlas-scene
id: sts-dynamic-route
title: "The lateral STS route: gaze, expression, and dynamic social cues"
visual: atlas
camera:
  position: [215, -4, 42]
  target: [46, -10, 28]
  transition: { kind: ease, durationMs: 900 }
show:
  - layer.cortex
  - region.mt
  - region.lop
  - region.loa
  - region.fg2
  - region.fg4
  - region.julich-013
  - region.julich-093
  - region.sts2
  - tract.vof
  - tract.mdlf
  - tract.ilf
fidelity:
  - fidelity.cortex
  - fidelity.julich-regions
  - fidelity.association-tracts
hemispheres:
  global: { L: false, R: true }
cutaway: 0
tissueOpacity: 0.12
playback:
  playing: true
  speed: 65
  settled: false
selection:
  selected: region.sts2
  emphasized: [region.mt, region.julich-013, region.julich-093, region.sts2, tract.vof, tract.mdlf]
  strength: 0.85
controls:
  mode: look
layout: dominant
```

## The lateral STS route: gaze, expression, and dynamic social cues

A face delivers two fundamentally different kinds of visual information at the same
time. One stays relatively stable over seconds and years: **who this person is**
(invariant identity). The other changes from moment to moment: **where they are
looking, what they feel, and what they are saying** (changeable social signals).

To solve both problems without one interfering with the other, the core face system
splits into interacting ventral and lateral streams (often described alongside a
dedicated lateral visual pathway for social perception):

- **The ventral identity route (LOC → FG2/FG4):** Builds view- and expression-tolerant
  representations of **who** a face belongs to, generalizing across a smile, a frown,
  or a head turn.
- **The lateral dynamic route (MT/V5 → pSTS → STS1/STS2 → TPJ):** Integrates
  motion-sensitive input from **MT/V5** into the **posterior superior temporal sulcus
  (pSTS)** and forward along mid-to-anterior STS (**STS1**, **STS2**) and the adjacent
  **temporoparietal junction (TPJ)**. Posterior STS responds far more strongly to
  **moving faces** than static photographs and tracks eye-gaze shifts, dynamic facial
  expressions, and lip movements during speech. Further anteriorly along STS, dynamic
  visual signals converge with auditory voice and speech cues to infer communicative
  intent.
- **Cross-talk, not isolation:** The two core routes remain anatomically and
  functionally coupled (with vertical occipital white matter such as the **VOF** and
  temporal bundles such as **ILF** and **MdLF** coursing through the shared
  occipitotemporal territory). In everyday life, knowing *who* someone is shapes how
  you read their subtle eyebrow raise, and seeing a person's characteristic facial
  mannerisms can help identify them in poor lighting.

> **Retrieval and comparison:** Without rereading Scene 3, contrast what is preserved
> and what is impaired if a lesion selectively damages right **FG2/FG4** versus right
> **pSTS**. Why can some patients with prosopagnosia still read whether a stranger looks
> angry or is glancing to the left?
>
> *Check:* Selective ventral **FG2/FG4** damage impairs holistic identity recognition
> while leaving the lateral **MT/V5 → pSTS** route largely available to track dynamic
> gaze direction and facial expression. Selective **pSTS** disruption shows the reverse
> bias: impaired gaze-direction and dynamic expression reading with relatively preserved
> static identity matching.

> **Scene boundaries and limitations:** Functional **pSTS-faces** typically peaks in
> posterior superior temporal sulcus between **MT/V5** and **TPJ**; Jülich-Brain v3.0.3
> parcellates **MT/V5**, **TPJ**, and mid-to-anterior **STS1/STS2**, leaving parts of
> posterior STS unparcellated. The displayed right-hemisphere **VOF**, **MdLF**, and
> **ILF** streamlines are HCP-1065 population bundle samples (180 contours each) shown
> for macrostructural context. Diffusion MRI does not measure axonal polarity or
> synaptic terminations; bright tract events use a disclosed 50/50 modeled direction
> assumption with illustrative timing.

```atlas-scene
id: ventral-highways-to-extended
title: "Beyond the FFA: white-matter highways to the extended network"
visual: atlas
camera:
  position: [252, -44, -84]
  target: [34, -16, -18]
  transition: { kind: ease, durationMs: 900 }
show:
  - layer.cortex
  - region.fg2
  - region.fg4
  - region.julich-066
  - region.julich-025
  - region.ofc
  - region.julich-003
  - region.julich-001
  - tract.ilf
  - tract.ifof
fidelity:
  - fidelity.cortex
  - fidelity.julich-regions
  - fidelity.association-tracts
hemispheres:
  global: { L: false, R: true }
cutaway: 0
tissueOpacity: 0.12
playback:
  playing: true
  speed: 65
  settled: false
selection:
  selected: tract.ilf
  emphasized: [tract.ilf, tract.ifof, region.fg2, region.fg4, region.julich-066, region.julich-025, region.ofc, region.julich-001]
  strength: 0.85
controls:
  mode: look
layout: dominant
```

## Beyond the FFA: white-matter highways to the extended network

Perceiving a face accurately in the FFA still does **not** tell you who the person is,
how you feel about them, or where you met them. Even an unfamiliar face activates FG2
and FG4 strongly. True **person recognition** requires propagating perceptual codes
forward out of occipitotemporal cortex into a distributed **extended face network**
spanning limbic, anterior temporal, medial temporal, parietal, and frontal cortex.

Two major ventral long-range association tracts form the principal macrostructural
corridors from posterior visual-face cortex toward the front of the brain:

- **Inferior Longitudinal Fasciculus (ILF):** Sweeps anteriorly from occipital and
  fusiform territory along the inferior temporal lobe toward the **anterior temporal
  lobe**, **entorhinal cortex**, and **amygdala** (shown here in the right hemisphere).
  Diffusion-MRI studies show that microstructural integrity along ventral temporal
  white matter including the ILF correlates with individual differences in face
  recognition and is frequently reduced in **developmental prosopagnosia**.
- **Inferior Fronto-Occipital Fasciculus (IFOF):** Courses directly from occipital and
  posterior temporal territory through the temporal stem into **orbitofrontal cortex
  (OFC, Fo1)** and **inferior frontal gyrus (Area 45)**, providing a long-range corridor
  linking visual face analysis with rapid affective valuation and frontal executive
  control.

> **Predict, then check:** Suppose an individual with lifelong **developmental
> prosopagnosia** shows nearly normal fMRI activation to faces inside the FFA (FG2/FG4),
> yet still cannot recognize close colleagues outside expected contexts. How does the
> architecture in this scene explain that paradox?
>
> *Check:* Normal local FFA responses only show that early holistic face perception is
> engaged. If communication between occipitotemporal face patches and anterior temporal
> or frontal hubs along ventral white-matter tracts (such as the ILF and IFOF) is
> weakened or disrupted, perceptual face descriptions fail to activate downstream person
> identity and familiarity networks reliably.

> **Scene boundaries and limitations:** The displayed right **ILF** and **IFOF** are
> 180-streamline HCP-1065 population-averaged bundle samples, not direct monosynaptic
> face-patch-to-target axons. Diffusion tractography cannot determine afferent versus
> efferent direction or exact cortical terminations; moving events follow the disclosed
> 50/50 modeled direction assumption and illustrative speed.

```atlas-scene
id: emotion-salience-valuation
title: Emotion, visceral familiarity, and social valuation
visual: atlas
camera:
  position: [178, -28, -134]
  target: [26, -17, -28]
  transition: { kind: ease, durationMs: 900 }
show:
  - layer.cortex
  - region.fg4
  - region.julich-066
  - region.julich-065
  - region.julich-101
  - region.julich-062
  - region.julich-149
  - region.julich-150
  - region.julich-003
  - region.ofc
  - region.julich-138
  - region.julich-141
  - tract.ilf
  - tract.ifof
fidelity:
  - fidelity.cortex
  - fidelity.julich-regions
  - fidelity.association-tracts
hemispheres:
  global: { L: false, R: true }
cutaway: 0
tissueOpacity: 0.11
playback:
  playing: true
  speed: 60
  settled: false
selection:
  selected: region.julich-066
  emphasized: [region.julich-066, region.julich-065, region.julich-101, region.julich-062, region.julich-149, region.julich-150, region.ofc, region.julich-003, region.julich-138, region.julich-141]
  strength: 0.88
controls:
  mode: look
layout: detail
```

## Emotion, visceral familiarity, and social valuation

When you spot someone you love—or someone you dread—your body reacts almost as fast
as you consciously know their name. That immediate affective coloring comes from the
**limbic and evaluative arm** of the extended face network:

- **Amygdala (LB, SF, and CM divisions):** Sits deep in the anterior medial temporal
  lobe. Its **laterobasal group (LB)** receives dense cortical visual input from ventral
  temporal and STS pathways, its **superficial group (SF)** contributes to socially
  salient sensory processing, and its **centromedial group (CM)** projects to
  hypothalamus and brainstem nuclei to drive autonomic arousal (heart-rate and
  skin-conductance responses). Beyond detecting fear or trustworthiness, the amygdala
  actively directs gaze toward the eyes: patients with selective bilateral amygdala
  damage (such as classic patient S.M.) fail to spontaneously fixate the eye region and
  miss fearful expressions until explicitly instructed to look at the eyes.
- **Anterior Insula (Area Id7, Id8, Id10):** Maps visceral and interoceptive feeling
  states and plays a prominent role in recognizing facial **disgust**, pain, and
  empathic emotional resonance. Focal anterior-insula lesions selectively impair
  recognizing disgusted expressions while sparing identity recognition.
- **Orbitofrontal Cortex (Fo1, OFC/Fo4) and Ventral Striatum (Medial and Lateral
  Accumbens):** Evaluate the **social reward and motivational value** of a face—rapidly
  encoding attractiveness, smiling warmth, and interpersonal salience in interaction
  with the amygdala.

---

### Revisit the opening prediction: covert familiarity vs. Capgras delusion

This affective arm splits the clinical paradox from the introduction wide open:

- **Patient A (acquired prosopagnosia with covert autonomic familiarity):** Ventral
  occipitotemporal damage prevents conscious visual identity recognition, yet residual
  signaling to affective-autonomic circuits (involving the amygdala and dorsal/limbic
  routes) can still trigger a measurable skin-conductance spike to her spouse's face
  without conscious awareness.
- **Patient B (Capgras delusion):** Visual identity processing (FG2/FG4 and ventral
  identity matching) remains **intact**, so he recognizes every facial feature of his
  mother. However, disconnection or dysfunction in the **affective familiarity route**
  linking visual face identity to limbic-autonomic arousal removes the expected gut
  sense of emotional warmth. Under two-factor neurocognitive models, when that missing
  visceral signal coincides with impaired right-frontal belief evaluation, the brain
  rationalizes the uncanny mismatch as *"She looks identical, so she must be an
  impostor."*

> **Check your model:** Why is a disrupted affective-familiarity signal alone
> insufficient to explain why Patient B persists in the impostor belief even after his
> mother reminds him of shared family memories? Pause before checking below.
>
> *Check:* Patients with focal ventromedial frontal lesions can lose autonomic skin-
> conductance responses to familiar faces yet recognize that their brain feels odd
> rather than concluding their relatives are impostors. Fixed Capgras delusion requires
> a **second factor**—impaired right-frontal belief evaluation that fails to reject the
> implausible impostor hypothesis despite contradicting biographical evidence.

> **Scene boundaries and limitations:** All highlighted subcortical and cortical shells
> (**LB/SF/CM Amygdala**, **Id7/Id8/Id10 Insula**, **Fo1/OFC**, **AcbM/AcbL**, and
> **FG4**) are population Jülich-Brain maximum-probability surfaces shown in the right
> hemisphere for clarity; affective face valuation is bilateral with task-dependent
> hemispheric asymmetries. **ILF** and **IFOF** display population bundle geometry with
> 50/50 modeled direction and illustrative timing, not measured amygdalofugal or
> striatal projections.

```atlas-scene
id: biographical-semantic-episodic
title: "From face to biography: anterior temporal hub and hippocampal memory"
visual: atlas
camera:
  position: [88, -22, -32]
  target: [-26, -20, 8]
  transition: { kind: ease, durationMs: 900 }
show:
  - layer.cortex
  - region.fg4
  - region.julich-137
  - region.julich-135
  - region.julich-025
  - region.julich-027
  - region.julich-023
  - region.julich-024
  - region.julich-026
  - region.julich-067
  - region.julich-028
  - region.julich-066
  - tract.ilf
fidelity:
  - fidelity.cortex
  - fidelity.julich-regions
  - fidelity.association-tracts
hemispheres:
  global: { L: true, R: false }
cutaway: 50
tissueOpacity: 0.14
playback:
  playing: true
  speed: 60
  settled: false
selection:
  selected: region.julich-027
  emphasized: [region.julich-025, region.julich-027, region.julich-026, region.julich-067, region.fg4, tract.ilf]
  strength: 0.9
controls:
  mode: look
layout: dominant
```

## From face to biography: anterior temporal hub and hippocampal memory

Recognizing a friend's face does far more than trigger familiarity: it unlocks an
entire **dossier of personal knowledge**. Cognitive and neural models (building on
Bruce & Young's classic framework and Haxby & Gobbini's extended system) show that
this biographical retrieval depends on two distinct, cooperating temporal-lobe systems
downstream of the FFA:

1. **The Anterior Temporal Lobe (ATL) and multimodal biographical semantics:**
   Anterior to **FG4** and the collateral sulcus (**Area CoS1**), ventral anterior
   temporal cortex and the temporal pole abstract away from specific lighting, camera
   angles, and facial expressions to establish **viewpoint-invariant identity**. Here,
   visual face descriptions converge with voice and contextual cues at a
   **person identity node** that accesses **biographical semantic facts**—who someone
   is, their profession, their family ties, and where they live. Patients with anterior
   temporal degeneration (such as right-predominant semantic dementia) often perceive
   and match unfamiliar faces accurately yet suffer **associative person agnosia**:
   they cannot recall *who* a familiar individual is from either their face or their
   voice.
2. **The Medial Temporal Lobe (Entorhinal Cortex and Hippocampus) and episodic
   autobiographical memory:**
   Biographical facts (*"She is a marine biologist"*) differ from **episodic
   autobiographical memories** (*"We talked on the ferry in Seattle last autumn"*).
   Ventral-stream identity information funnels through **parahippocampal cortex (Ph2)**
   and **Entorhinal Cortex** into the **Hippocampus** (**DG**, **CA3**, **CA2**,
   **CA1**, **Subiculum**, and the hippocampal-amygdaloid transition area **HATA**),
   which binds a face to a specific place, time, and narrative episode. Remarkably,
   intracranial single-neuron recordings in human patients reveal **concept cells** in
   the hippocampus, entorhinal cortex, and amygdala that fire selectively to one
   familiar person across wildly different photographs, drawings, and even their
   written or spoken name—a sparse, abstract neural bridge between face perception
   and declarative memory.

> **Self-explanation:** Contrast two patients: one has bilateral **hippocampal** damage
> (severe anterograde amnesia), while the other has progressive **anterior temporal**
> degeneration. Which patient can still recognize childhood friends and recall old
> biographical facts yet cannot remember meeting their neurologist ten minutes ago—and
> which patient gradually loses biographical knowledge of even longtime acquaintances
> across both faces and voices? Pause before checking below.
>
> *Check:* The **hippocampal** patient retains consolidated remote biographical
> knowledge stored across neocortical networks (recognizing lifelong relatives) but
> cannot bind newly encountered faces to fresh episodic events. The **anterior temporal**
> patient loses multimodal semantic person knowledge itself, progressively failing to
> identify longtime acquaintances whether by face or by voice.

> **Scene boundaries and limitations:** This midsagittal cutaway reveals the **left
> medial temporal lobe** cleanly without right-hemisphere occlusion; functionally,
> visual-to-biographical person identity is bilateral with a right-hemisphere advantage
> for visual face access and a left-hemisphere bias for verbal semantic/name links.
> Crucially, **Jülich-Brain v3.0.3 does not provide separate cytoarchitectonic shells
> for the anterior temporal pole or perirhinal cortex**—the scene displays the
> surrounding parcellated landmarks (**FG4**, **CoS1**, **Ph2**, **Entorhinal Cortex**,
> **Hippocampus**, and **LB Amygdala**) and the anterior course of the **ILF**, which
> points directly into that unparcellated anterior temporal territory. ILF direction
> and timing remain modeled (50/50) and illustrative.

```atlas-scene
id: person-knowledge-naming-social
title: Midline person knowledge, mentalizing, and proper-name retrieval
visual: atlas
camera:
  position: [232, 20, -56]
  target: [-26, 6, -10]
  transition: { kind: ease, durationMs: 900 }
show:
  - layer.cortex
  - region.julich-060
  - region.julich-020
  - region.julich-070
  - region.julich-019
  - region.julich-013
  - region.pga
  - region.broca
  - region.julich-001
  - region.dlpfc
  - tract.ifof
  - tract.af
fidelity:
  - fidelity.cortex
  - fidelity.julich-regions
  - fidelity.association-tracts
hemispheres:
  global: { L: true, R: false }
cutaway: 50
tissueOpacity: 0.13
playback:
  playing: true
  speed: 60
  settled: false
selection:
  selected: region.julich-020
  emphasized: [region.julich-060, region.julich-020, region.julich-070, region.julich-013, region.pga, region.broca, region.julich-001, tract.ifof, tract.af]
  strength: 0.85
controls:
  mode: look
layout: dominant
```

## Midline person knowledge, mentalizing, and proper-name retrieval

Once a familiar face activates anterior and medial temporal memory hubs, a broader
cortical social-cognitive network rapidly brings that person to life in working
thought. Three higher-order processes unfold in parallel:

- **Autobiographical familiarity and context in medial parietal cortex (Area 7M):**
  The **medial precuneus** (**Area 7M**, bordering posterior cingulate and
  retrosplenial cortex) is among the most consistent hubs activated more strongly by
  personally familiar faces than unfamiliar faces. Together with the **angular gyrus
  (PGa)**, it integrates recalled episodic scenes and biographical context around the
  recognized individual.
- **Social traits and mentalizing (Area p32, s32, Fp2, and TPJ):**
  Medial prefrontal and perigenual anterior cingulate regions (**p32**, **s32**,
  **Fp2**) working with the **temporoparietal junction (TPJ)** retrieve **personality
  traits, social roles, and mental states** (Theory of Mind). Seeing a familiar face
  automatically calls up not just facts (*"my former advisor"*) but predictions about
  what they know, value, and expect in conversation.
- **Proper-name retrieval as a separable, left-lateralized lexical stage (Broca 44,
  Area 45, Arcuate, IFOF)—plus frontal working memory (DLPFC):**
  Everyone has experienced knowing *everything* about someone's face and biography
  while drawing a complete blank on their **name**. Unlike occupations or shared
  memories, a person's proper name is an **arbitrary phonological label** with no rich
  semantic web supporting it. Retrieving that label occurs at a late, disproportionately
  **left-hemisphere** stage linking left anterior temporal identity hubs with **left
  inferior frontal language cortex (Broca 44, Area 45)** via perisylvian and ventral
  language pathways (**Arcuate** and **IFOF**). Meanwhile, lateral prefrontal regions
  including **DLPFC** and inferior frontal cortex support holding faces in working
  memory, searching crowds, and disambiguating degraded or partially hidden faces.

> **Clinical transfer:** A patient suffers a focal stroke affecting the **left anterior
> temporal and left inferior frontal** territory while sparing the right fusiform gyrus,
> right anterior temporal lobe, and bilateral amygdalae. When shown photographs of
> close friends and public figures, predict performance on four tasks:
>
> 1. matching two photographs of an unfamiliar person taken from different angles;
> 2. feeling normal emotional warmth toward a close friend's photo;
> 3. stating the person's profession and how the patient knows them; and
> 4. speaking the person's proper name.
>
> *Check:* Tasks **1, 2, and 3 remain largely intact**—holistic visual perception
> (right-biased FG2/FG4), limbic familiarity, and right/bilateral biographical
> semantics are spared. Task **4 fails**, producing **proper-name anomia**. This
> dissociation demonstrates that knowing *who* a person is and recalling their
> biography are anatomically separable from retrieving their arbitrary name.

> **Scene boundaries and limitations:** This midsagittal cutaway displays the **left
> hemisphere** so both midline social-memory hubs (**Area 7M**, **p32**, **s32**,
> **Fp2**) and left-lateralized language/naming structures (**Broca 44**, **Area 45**,
> **PGa**, **TPJ**, **Arcuate**, **IFOF**) are visible together; right-hemisphere
> homologs contribute strongly to visual familiarity, mentalizing, and frontal face
> attention. **Jülich-Brain v3.0.3 does not separately parcellate posterior cingulate
> cortex, retrosplenial cortex, or the anterior temporal pole**—**Area 7M** represents
> the adjacent medial precuneus. **Arcuate** and **IFOF** display HCP-1065 population
> trajectories with 50/50 modeled direction and illustrative timing.

```atlas-scene
id: synthesis-network
title: "The complete face network: resolving the clinical paradox"
visual: atlas
camera:
  position: [205, 68, -190]
  target: [0, 0, 0]
  transition: { kind: ease, durationMs: 900 }
show:
  - layer.cortex
  - pathway.anterior
  - pathway.optic-radiation
  - region.lgn
  - region.v1
  - region.lop
  - region.fg2
  - region.fg4
  - region.julich-093
  - region.sts2
  - region.julich-066
  - region.julich-027
  - region.julich-025
  - region.ofc
  - region.julich-020
  - region.julich-060
  - region.broca
  - tract.ilf
  - tract.ifof
fidelity:
  - fidelity.cortex
  - fidelity.julich-regions
  - fidelity.anterior-pathway
  - fidelity.optic-radiation
  - fidelity.association-tracts
cutaway: 0
tissueOpacity: 0.12
playback:
  playing: true
  speed: 65
  settled: false
selection:
  selected: null
  emphasized: [pathway.anterior, region.lgn, pathway.optic-radiation, region.v1, region.fg2, region.fg4, region.julich-066, region.julich-027, region.julich-020, region.julich-060, region.broca, tract.ilf, tract.ifof]
  strength: 0.72
controls:
  mode: look
layout: dominant
```

## Conclusion: from retinal contrast to a known person

Face recognition is not performed by a single cortical module. It emerges from a
coordinated hierarchy and web of specialized, interacting systems:

1. **Early vision (Eyes → Chiasm → LGN → Optic Radiation → V1):** Foveal sampling
   captures diagnostic upper-face detail; hemidecussation splits a fixated face across
   both hemispheres; M and P channels separate rapid coarse face layout from fine
   feature detail.
2. **Core face-perception system (OFA / LOC → FFA / FG2–FG4 and MT/V5 →
   pSTS/STS/TPJ):** Ventral lateral-fusiform circuits build holistic, invariant facial
   identity while lateral STS circuits decode dynamic gaze, expression, and audiovisual
   speech cues.
3. **Ventral white-matter highways (ILF, IFOF):** Carry face codes beyond the FFA
   toward temporal, limbic, and frontal hubs; disrupting these corridors can impair
   recognition even when local FFA activity survives.
4. **Extended affective, biographical, and lexical systems (Amygdala, Anterior Insula,
   OFC, Ventral Striatum, ATL, Entorhinal/Hippocampus, Precuneus 7M, mPFC p32/Fp2,
   TPJ/PGa, and left IFG):** Attach gut familiarity, social value, semantic biography,
   episodic shared memories, mental-state inference, and arbitrary proper names to the
   face.

That distributed architecture directly resolves both opening clinical cases and
distinguishes four classic patterns of breakdown:

- **Apperceptive prosopagnosia (Patient A):** Primary disruption of right or bilateral
  ventral occipitotemporal cortex (**FG2/FG4** and **OFA**). Voice recognition and
  often covert autonomic familiarity via limbic pathways survive, while conscious
  holistic face perception and identity matching break down.
- **Associative / person-semantic prosopagnosia:** Primary disruption of right or
  bilateral **anterior temporal lobe** or ventral temporal connectivity (**ILF**).
  Unfamiliar face matching survives, while multimodal biographical recall ("who this
  person is") breaks down across face and often voice.
- **Capgras delusion (Patient B):** Disrupted affective familiarity signaling
  (**amygdala** and limbic-autonomic pathways) paired with impaired right-frontal
  belief evaluation. Visual identity matching and expression perception survive, while
  the missing visceral feeling of familiarity is rationalized as an "impostor."
- **Proper-name anomia:** Disruption of the **left anterior temporal** and **left IFG**
  lexical interface (**Broca 44**, **Area 45**). Face perception, warmth/familiarity,
  and detailed biographical recall survive, while retrieving the person's arbitrary
  spoken or written name selectively fails.

> **Final retrieval:** Without looking back, trace what happens in the 500 milliseconds
> after you lock eyes with an old friend across a cafe. Name at least one contribution
> at each tier: (1) retina to V1, (2) OFA and FG2/FG4 vs. STS, (3) amygdala/insula/OFC,
> (4) anterior temporal lobe vs. hippocampus, and (5) precuneus/mPFC vs. left IFG.

> **Scene boundaries and limitations:** This closing whole-brain reprise mixes
> representational fidelities deliberately documented in **Model & sources**: the
> anterior eye-to-LGN pathway is **schematic**, the right **optic radiation** is
> **mirrored** from left tractography, all region shells are population **Jülich-Brain
> v3.0.3** cytoarchitectonic maximum-probability boundaries (not individual functional
> face localizers, and omitting unparcellated anterior temporal pole and PCC/RSC), and
> **ILF/IFOF** use population HCP-1065 streamlines with a disclosed 50/50 modeled
> direction assumption. All displayed event rates and timings are illustrative.
