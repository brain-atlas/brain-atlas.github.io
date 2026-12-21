---
id: face-recognition
title: "From Photons to Familiar People: How the Brain Recognizes Faces"
schema: 2
glossary:
  use: [lgn, v1, optic-radiation]
  terms:
    - id: ofa
      term: occipital face area
      aliases: [OFA]
      definition: Face-selective region in the lateral inferior occipital gyrus that contributes to early structural encoding of facial parts (~60–100 ms), operating alongside parallel routes into ventral temporal cortex.
    - id: ffa
      term: fusiform face area
      aliases: [FFA]
      definition: Face-selective patches on the lateral fusiform gyrus—typically posterior (pFus-faces / FG2) and middle (mFus-faces / FG4) clusters lateral to the mid-fusiform sulcus—supporting invariant holistic facial identity representations.
    - id: mid-fusiform-sulcus
      term: mid-fusiform sulcus
      aliases: [MFS]
      definition: Longitudinal sulcus bisecting the human fusiform gyrus into medial (FG1/FG3) and lateral (FG2/FG4) cytoarchitectonic territories, forming a consistent anatomical landmark separating scene/tool/word zones from lateral face patches.
    - id: holistic-processing
      term: holistic processing
      aliases: [holistic perception, configural processing]
      definition: Rapid integration of facial features and their spatial geometry into a unified perceptual template rather than independent parts, indexed by the face inversion effect and composite face illusion.
    - id: psts
      term: posterior superior temporal sulcus
      aliases: [pSTS]
      definition: Lateral temporal node of the core face network specialized for changeable dynamic social cues—eye gaze shifts, speech lip movements, and expressive kinematics—rather than invariant identity.
    - id: prosopagnosia
      term: prosopagnosia
      aliases: [apperceptive prosopagnosia, associative prosopagnosia]
      definition: Selective impairment in recognizing familiar faces despite intact low-level acuity; apperceptive deficits disrupt structural facial encoding, whereas associative/amnestic forms disconnect intact perception from person identity memory.
    - id: capgras-delusion
      term: Capgras delusion
      aliases: [Capgras]
      definition: Delusional belief that a familiar loved one has been replaced by an impostor, linked in two-factor models to lost covert autonomic familiarity alongside impaired right-frontal belief evaluation.
    - id: anterior-temporal-lobe
      term: anterior temporal lobe
      aliases: [ATL]
      definition: Multimodal anterior temporal association cortex (with an anterior temporal face patch) that binds viewpoint-invariant facial identity to biographical semantics, occupation, and personal context.
    - id: person-identity-node
      term: person identity node
      aliases: [person identity nodes, PIN]
      definition: Theoretical supramodal convergence hub linking visual facial appearance, voice recognition, and biographical knowledge to a specific individual before lexical name retrieval.
    - id: concept-cells
      term: concept cells
      aliases: [MTL concept cells]
      definition: Neurons in human hippocampus, entorhinal cortex, and amygdala that respond selectively to a specific familiar individual across distinct photographs, views, and written or spoken names.
    - id: proper-name-anomia
      term: proper-name anomia
      aliases: [anomia]
      definition: Difficulty retrieving a familiar person's proper name despite intact visual recognition and biographical knowledge, classically following left temporal or frontotemporal disconnection.
entryScene: orientation
summary: Trace facial perception from retinal hemifield splitting through V1/V2, OFA, and fusiform cortex to STS dynamics, limbic affect, ATL biography, and clinical syndromes.
entityNotes:
  - entity: landmark.optic-chiasm
    note: Splits a fixated face down the vertical midline by crossing nasal-retinal axons while keeping temporal axons uncrossed, routing each half-face to the opposite hemisphere.
  - entity: region.lgn
    note: Thalamic relay organizing contralateral half-face inputs into parallel magnocellular (coarse global contour) and parvocellular (fine facial detail) streams on the way to V1.
  - entity: region.v1
    note: Receives only one contralateral half of a fixated face at arrival, expanding foveal detail around the eyes and nose and extracting local edge orientations and spatial frequencies.
  - entity: region.loa
    note: Anatomical proxy neighborhood for the occipital face area (OFA), where TMS studies implicate early ~60–100 ms encoding of facial parts alongside parallel ventral routes.
  - entity: region.fg2
    note: Lateral to the mid-fusiform sulcus; probabilistically corresponds with posterior fusiform face cortex (pFus-faces / FFA-1) supporting early fusiform holistic face processing.
  - entity: region.fg4
    note: Lateral to the mid-fusiform sulcus; probabilistically corresponds with middle fusiform face cortex (mFus-faces / FFA-2), a core ventral node associated with holistic face processing.
  - entity: tract.ilf
    note: Major ventral white-matter corridor running between occipital-fusiform and anterior/medial temporal territories; reduced right-ventral structural integrity is associated with congenital/developmental prosopagnosia (network-level hypothesis, not direct synaptic proof).
  - entity: tract.ifof
    note: Long occipito-frontal white-matter corridor spanning posterior visual and orbitofrontal/prefrontal cortex; proposed as a structural corridor linking visual recognition networks with affective and evaluative regions.
objectives:
  - id: A
    text: Trace how foveal fixation splits a face down the vertical midline and routes each half-face from retina through optic chiasm, LGN, and optic radiation to contralateral V1.
  - id: B
    text: Explain how early visual channels (LSF, HSF, V1 orientations, V2 contours) and occipital face cortex (OFA) connect via VOF and ventral white matter to lateral fusiform cortex.
  - id: C
    text: Account for right-biased holistic face configuration in lateral fusiform cortex (FG2/FG4 across the mid-fusiform sulcus) versus changeable dynamic social cues in pSTS.
  - id: D
    text: Trace how ILF and IFOF carry invariant identity forward into amygdala/OFC affective salience and ATL/hippocampal/mPFC biographical and episodic recall.
  - id: E
    text: Predict and differentiate apperceptive prosopagnosia, associative face-recognition failure, Capgras delusion, and left-biased proper-name anomia from network disconnection.
visuals:
  - id: hemifield-split-diagram
    type: image
    asset: lessons/face-recognition/hemifield-split-v1.png
    alt: Studio portrait split at a nasal-bridge fixation cross showing left visual field (LVF, teal) routing via optic chiasm and right LGN to Right V1, and right visual field (RVF, amber) routing to Left V1.
    caption: Midline hemifield splitting at fixation (Peterson & Eckstein 2012)
    credit: Brain Atlas contributors (derived studio portrait diagram; empirical paradigm Peterson & Eckstein 2012)
    aspectRatio: 1.667
  - id: spatial-frequency-channels
    type: image
    asset: lessons/face-recognition/spatial-frequency-v1-v2.png
    alt: Three-panel decomposition of one portrait into low spatial frequency (LSF) global gradients, high spatial frequency (HSF) fine borders, and multi-orientation V1/V2 Gabor contour energy.
    caption: Early V1/V2 spatial-frequency and Gabor contour channels (Nassi & Callaway 2009; Vuilleumier et al. 2003)
    credit: Brain Atlas contributors (derived portrait filtering illustrating Nassi & Callaway 2009; Vuilleumier et al. 2003)
    aspectRatio: 2.172
  - id: face-upright-portrait
    type: image
    asset: lessons/face-recognition/face-upright-a.png
    alt: Centered studio portrait of Person A against a dark background for the interactive face inversion test.
    caption: Portrait A (upright vs. inverted face perception stimulus)
    credit: Brain Atlas contributors (derived studio portrait stimulus for Yin 1969 paradigm)
    aspectRatio: 1.074
  - id: composite-top-a
    type: image
    asset: lessons/face-recognition/composite-top-a.png
    alt: Upper face half (forehead and eyes) of Person A sliced horizontally across the nasal bridge.
    caption: Upper face half (Person A eyes) for composite face demonstration
    credit: Brain Atlas contributors (derived studio portrait half for Young et al. 1987 paradigm)
    aspectRatio: 2.311
  - id: composite-bottom-b
    type: image
    asset: lessons/face-recognition/composite-bottom-b.png
    alt: Lower face half (lower nose, mouth, and jaw) of Person B matched across the nasal bridge seam.
    caption: Lower face half (Person B jaw) for composite face demonstration
    credit: Brain Atlas contributors (derived studio portrait half for Young et al. 1987 paradigm)
    aspectRatio: 2.008
  - id: core-extended-schematic
    type: image
    asset: lessons/face-recognition/core-to-extended-architecture.svg
    alt: Conceptual circuit diagram with approximate onset latencies (~30-50 ms LGN, ~50-70 ms V1/V2, ~60-100 ms OFA, ~130-200 ms FFA/pSTS, ~250-400 ms ATL/MTL, ~400-600 ms mPFC/IFG) linking Early Vision through Core face areas and ILF/IFOF/AF white-matter bundles into Extended limbic, memory, and naming networks.
    caption: Core and extended face-processing architecture with chronometric latencies (Haxby et al. 2000; Duchaine & Yovel 2015)
    credit: Brain Atlas contributors (conceptual schematic after Haxby et al. 2000; Duchaine & Yovel 2015)
    aspectRatio: 1.724
---

# From Photons to Familiar People: How the Brain Recognizes Faces

Recognizing a friend across a crowded street feels instantaneous, yet no eye sends an intact "face" to the cerebral cortex. Photoreceptors only encode local luminance contrasts; the brain must split a fixated face at the midline, recombine spatial scales, build an invariant three-dimensional identity template, evaluate emotional significance, retrieve shared biographical memories, and finally fetch a proper name.

Consider three clinical puzzles that fracture this cascade in opposite ways. **Patient A** looks at a photograph of a parent and honestly reports seeing only an unfamiliar stranger, yet electrodes on the palm record a normal autonomic spike whenever a loved one appears. **Patient B** perceives every feature accurately and recognizes a spouse's face at once—yet insists the spouse has been replaced by an identical impostor. **Patient C** knows exactly which classmate is standing across the room, remembers every conversation they ever shared, and simply cannot pull the name from memory.

```atlas-callout
kind: predict
title: Predict how one cascade can fracture three ways
objectives: [A, D, E]
prompt: |
  Before tracing the anatomy, commit to a mechanistic hypothesis:

  1. If Patient A's cortex builds no conscious sense of familiarity, what anatomical pathway could still trigger an autonomic response (`Patient A`)?
  2. Why might Patient B perceive an exact visual match yet conclude "that is an impostor," whereas Patient C recognizes the friend's biography cleanly but fails on naming?
```

```atlas-scene
id: orientation
title: Distributed human face-processing architecture
visual: atlas
camera:
  position: [198, 68, -182]
  target: [4, -6, 0]
  transition: { kind: instant, durationMs: 0 }
caption: Whole-brain overview from anterior optic pathways across Core visual cortex to Extended limbic, hippocampal, and prefrontal hubs.
legend: off
show:
  - layer.cortex
  - pathway.anterior
  - pathway.optic-radiation
  - region.lgn
  - region.v1
  - region.lop
  - region.fg2
  - region.fg4
  - region.sts2
  - region.julich-093
  - region.julich-066
  - region.julich-027
  - region.julich-025
  - region.ofc
  - region.fp1
  - region.julich-001
  - region.julich-020
  - region.julich-060
  - tract.ilf
  - tract.ifof
selection:
  selected: null
  emphasized: [region.v1, region.fg4, region.julich-066, region.julich-027, region.ofc]
  strength: 0.65
turntable:
  speedDegPerSec: 3.5
cutaway: 0
tissueOpacity: 0.13
playback: { playing: true, speed: 60, settled: false }
fidelity:
  - fidelity.cortex
  - fidelity.anterior-pathway
  - fidelity.optic-radiation
  - fidelity.julich-regions
  - fidelity.association-tracts
controls: { mode: look }
layout: dominant
```

---

```atlas-scene
id: eyes-to-v1
title: Foveal Fixation and Hemifield Splitting
visual: atlas
camera:
  position: [126, 36, -138]
  target: [0, -10, -10]
  transition: { kind: ease, durationMs: 850 }
caption: Anterior visual sorting at the optic chiasm routing left and right visual hemifields to contralateral LGN and primary visual cortex (V1).
legend: [pathway.anterior, region.lgn, pathway.optic-radiation, region.v1]
show:
  - layer.cortex
  - pathway.anterior
  - region.lgn
  - pathway.optic-radiation
  - region.v1
hemispheres:
  global: { L: true, R: true }
selection:
  selected: null
  emphasized: [pathway.anterior]
  strength: 0.72
labels:
  - target: landmark.optic-chiasm
    text: Optic Chiasm (midline sort)
  - target: region.lgn:R
    text: Right LGN
  - target: region.v1:R
    text: Right V1
cutaway: 0
tissueOpacity: 0.11
playback: { playing: true, speed: 70, settled: false }
fidelity:
  - fidelity.cortex
  - fidelity.anterior-pathway
  - fidelity.julich-regions
  - fidelity.optic-radiation
controls: { mode: look }
layout: dominant
```

## Scene 1: Foveal Fixation and Retinotopic Splitting

When observers inspect an upright face, saccades do not land randomly across the cheeks: eye-tracking shows a robust preferred landing position just below eye level along the upper nasal bridge [LO: A] (Peterson & Eckstein 2012). That placement centers high-acuity foveal photoreceptors over the eyes and upper nose—maximizing identity diagnosticity in a single glance—while simultaneously bisecting the face vertically down the center of the visual field.

![Studio portrait split at a nasal-bridge fixation cross showing left visual field (LVF, teal) routing via optic chiasm and right LGN to Right V1, and right visual field (RVF, amber) routing to Left V1.](asset:lessons/face-recognition/hemifield-split-v1.png)

```atlas-cue
id: nasal-crossing
label: Highlight crossed vs. uncrossed fibers
caption: Nasal-retina fibers from each eye cross at the optic chiasm so all left-visual-field photons unite at Right LGN.
legend: [pathway.anterior, region.lgn]
camera:
  position: [82, 42, -96]
  target: [0, -14, -18]
  transition: { kind: ease, durationMs: 650 }
selection:
  selected: null
  emphasized: [pathway.anterior, region.lgn:R]
  subparts: [anterior.left-hemifield, anterior.crossing]
  strength: 0.85
labels:
  - target: landmark.optic-chiasm
    text: Crossed nasal axons
  - target: region.lgn:R
    text: Right LGN (LVF)
  - target: region.lgn:L
    text: Left LGN (RVF)
```

Because retinal temporal axons stay ipsilateral while nasal axons cross at the chiasm (Jeffery 2001), the chiasm reorganizes visual input by **visual hemifield** rather than by eye. Every photon from the left side of the face—falling on the left eye's nasal retina (which crosses at the optic chiasm) and right eye's temporal retina (which stays uncrossed)—converges on the right LGN (`LGN`) and marches posteriorly along the optic radiation to **right primary visual cortex (`V1`)**. Every photon from the right side of the face routes symmetrically (right eye's nasal retina crossing and left eye's temporal retina uncrossed) to **left `V1`** [LO: A].

```atlas-cue
id: v1-split-arrival
label: Follow optic radiation to V1 poles
caption: Right V1 initially encodes only the left visual half-face; Left V1 receives only the right half-face.
legend: [pathway.optic-radiation, region.v1]
camera:
  position: [112, 22, 152]
  target: [12, -4, 48]
  transition: { kind: ease, durationMs: 750 }
selection:
  selected: null
  emphasized: [pathway.optic-radiation, region.v1:R]
  subparts: []
  strength: 0.8
labels:
  - target: pathway.optic-radiation
    text: Optic radiation (R)
  - target: region.v1:R
    text: Right V1 (LVF)
  - target: region.v1:L
    text: Left V1 (RVF)
```

Even within `V1`, the cortical representation is radically warped: **cortical magnification** devotes vastly more cortical surface area per degree near the fovea than in the periphery (Benson et al. 2012). Notice the clinical consequence before leaving early cortex: neither occipital pole sees an intact two-eyed face on its own. Reassembling one unified person requires interhemispheric callosal transfer alongside fast extrastriate integration.

```atlas-callout
kind: check
title: Check your prediction on cortical arrival
objectives: [A]
prompt: Why does fixing gaze between a speaker's eyes temporarily send the left eye into one cerebral hemisphere and the right eye into the other?
answer: |
  Fixation places the vertical visual midline down the nasal bridge. Photons from the left side of the face strike the left eye's nasal retina (crossing at the chiasm) and right eye's temporal retina (staying uncrossed), uniting in **Right V1**, while the right side of the face travels symmetrically (right eye's nasal retina crossing, left eye's temporal retina uncrossed) to **Left V1** [LO: A]. Anterior retinal strands and right optic-radiation streamlines here remain schematic/mirrored summaries of that sorting logic.
```

---

```atlas-scene
id: early-extrastriate-ofa
title: Early Cortical Extraction and Occipital Face Gateways
visual: atlas
camera:
  position: [115, 22, 165]
  target: [18, -2, 60]
  transition: { kind: ease, durationMs: 900 }
caption: Right early visual cortex receiving optic-radiation input from Right LGN into V1, V2, V3v, V4v, and lateral occipital cortex.
legend: [region.lgn, pathway.optic-radiation, region.v1, region.v2, region.lop, region.loa]
show:
  - layer.cortex
  - region.lgn
  - pathway.optic-radiation
  - region.v1
  - region.v2
  - region.v3v
  - region.v4v
  - region.lop
  - region.loa
hemispheres:
  global: { L: false, R: true }
selection:
  selected: null
  emphasized: [pathway.optic-radiation, region.v1:R, region.v2:R]
  strength: 0.72
labels:
  - target: region.lgn:R
    text: Right LGN
  - target: region.v1:R
    text: Right V1
  - target: region.v2:R
    text: Right V2
cutaway: 0
tissueOpacity: 0.12
playback: { playing: true, speed: 75, settled: false }
fidelity:
  - fidelity.cortex
  - fidelity.optic-radiation
  - fidelity.julich-regions
controls: { mode: look }
layout: dominant
```

## Scene 2: Spatial Frequencies, Gabor Edges, and Occipital Face Gateways

`V1` neurons do not detect noses, eyes, or mouths. Retinogeniculate streams segregate early facial photons into parallel **magnocellular** and **parvocellular** channels (Nassi & Callaway 2009) carrying complementary **spatial-frequency bands** [LO: B]:

- **Low spatial frequencies (LSF):** coarse luminance gradients conveying global head shape, eye-socket shadows, and brow posture—fast subcortical and magnocellular signals that bias emotional salience even before fine detail resolves (Vuilleumier et al. 2003).
- **High spatial frequencies (HSF):** fine sharp luminance transitions encoding pupil margins, eyelashes, skin texture, and lip borders within central foveal vision.
- **Oriented edges to V2 contours:** `V1` simple and complex cells fire to local edge orientation (akin to multi-angle Gabor filters), feeding `V2` circuits that group collinear segments, angles, and border ownership into bounded surface contours.

![Three-panel decomposition of one portrait into low spatial frequency (LSF) global gradients, high spatial frequency (HSF) fine borders, and multi-orientation V1/V2 Gabor contour energy.](asset:lessons/face-recognition/spatial-frequency-v1-v2.png)

```atlas-cue
id: v1-v2-to-ofa
label: Advance along local fibers to V3v/V4v and OFA
caption: Short-range occipital contours (62 right contours) and local VOF strands (7 streamlines) connect V1/V2 through V3v/V4v into lateral OFA (~60-100 ms).
legend: [region.v1, region.v2, region.v3v, region.v4v, region.lop, region.loa, layer.swm]
showRemove: [pathway.optic-radiation, region.lgn]
showAdd: [tract.vof, layer.swm]
fidelity: [fidelity.association-tracts, fidelity.superficial-white-matter, fidelity.chronometric-cascade]
fibreFilter:
  preset: null
  mode: connects-within
  setA: [region.v1, region.v2, region.v3v, region.v4v, region.loa, region.lop]
  setB: []
camera:
  position: [122, 18, 150]
  target: [28, -4, 58]
  transition: { kind: ease, durationMs: 650 }
selection:
  selected: null
  emphasized: [region.v3v:R, region.v4v:R, region.lop:R, region.loa:R, layer.swm]
  strength: 0.78
labels:
  - target: region.v2:R
    text: V2
  - target: region.v4v:R
    text: V4v
  - target: region.lop:R
    text: LOC-p
  - target: region.loa:R
    text: OFA / LOC-a
cascade:
  cycleMs: 4200
  stages:
    - label: V1 & V2 contour grouping
      atMs: 60
      targets: [region.v1:R, region.v2:R]
      bridges: [layer.swm]
    - label: V3v / V4v mid-level features
      atMs: 75
      targets: [region.v3v:R, region.v4v:R]
      bridges: [layer.swm, tract.vof:R]
    - label: OFA (LOC-p / LOC-a) face parts
      atMs: 90
      targets: [region.lop:R, region.loa:R]
```

From `V2` through ventral extrastriate areas **`V3v`** and **`V4v`**, local occipital contours carry signals into lateral inferior occipital cortex around **`LOC-p`** and **`LOC-a`**—the anatomical territory of the **occipital face area (`OFA`)** [LO: B]. Chronometric TMS studies demonstrate that right `OFA` disruption between roughly **60 and 100 ms** impairs discrimination of individual facial parts such as eye spacing or mouth shape (Pitcher et al. 2007).

Yet the occipito-temporal hierarchy is not a strict one-way relay. Even after focal right `OFA` lesions, downstream fusiform cortex can still respond selectively to faces, demonstrating parallel direct extrastriate inputs and recurrent feedback across visual areas (Rossion et al. 2003).

```atlas-cue
id: vof-target-hand-off
label: Reveal VOF, V3A/MT, and FFA targets
caption: Short-range occipital contours and the Vertical Occipital Fasciculus (VOF) link ventral extrastriate/FG2 cortex with dorsal V3A/V3d and MT/V5.
legend: [region.loa, tract.vof, region.v3a, region.mt, region.fg2, layer.swm]
showRemove: [pathway.optic-radiation, region.lgn]
showAdd: [tract.vof, region.fg2, region.mt, region.v3a, region.v3d, layer.swm]
fidelity: [fidelity.association-tracts, fidelity.superficial-white-matter, fidelity.chronometric-cascade]
fibreFilter:
  preset: null
  mode: touches-any
  setA: [region.v1, region.v2, region.v3v, region.v4v, region.loa, region.lop]
  setB: []
camera:
  position: [132, 24, 126]
  target: [34, -2, 52]
  transition: { kind: ease, durationMs: 700 }
selection:
  selected: null
  emphasized: [region.loa:R, tract.vof:R, region.fg2:R, region.mt:R]
  strength: 0.8
labels:
  - target: region.loa:R
    text: OFA / LOC-a
  - target: tract.vof:R
    text: VOF bridge
  - target: region.fg2:R
    text: pFus / FG2 (R)
  - target: region.mt:R
    text: MT / V5 (dorsal)
cascade:
  cycleMs: 4400
  stages:
    - label: V1/V2 & V4v onset
      atMs: 65
      targets: [region.v1:R, region.v2:R, region.v4v:R]
      bridges: [layer.swm]
    - label: OFA part gateway
      atMs: 90
      targets: [region.lop:R, region.loa:R]
      bridges: [tract.vof:R]
    - label: Dorsoventral handoff (MT & FG2)
      atMs: 145
      targets: [region.mt:R, region.fg2:R]
```

Notice how occipital wiring bridges onward to explicit cortical targets without dead-ending: dense **short-range tractography contours** link adjacent occipital sulci and gyri locally, while the **Vertical Occipital Fasciculus (`VOF`)** creates a structural dorsoventral elevator connecting ventral extrastriate cortex (`V4v`/`LOC-p`/`FG2`) with dorsal-extrastriate **`V3A`**, **`V3d`**, and motion-sensitive **`MT/V5`** (Yeatman et al. 2014) [LO: B].

```atlas-callout
kind: boundary
title: Boundary on endpoint filtering and short-range contours
objectives: [B]
prompt: Why must the displayed `VOF` and short-range contours be read as macrostructural corridor geometry rather than measured face-cell axons?
answer: |
  The `touches-any` preset filters streamlines intersecting `[V1, V2, V3v, V4v, LOC-a, LOC-p]` endpoints geometrically (yielding 590 right short-range contours and 153 right `VOF` streamlines out of 309 matching association contours). It does not certify monosynaptic face wiring, and short-range contours depict static zero-mean orientation grain without U-fibre certification.
```

---

```atlas-scene
id: fusiform-ffa
title: Fusiform Face Areas, the Mid-Fusiform Sulcus & Holistic Integration
visual: atlas
camera:
  position: [82, -138, 120]
  target: [14, -28, 38]
  transition: { kind: ease, durationMs: 900 }
caption: Bilateral ventral surface bridging V4v and OFA (LOC-a) via 50 short-range contours into FG2/FG4 across the gold mid-fusiform sulcus.
legend: [region.v4v, region.loa, region.fg1, region.fg2, region.fg3, region.fg4, layer.swm]
show:
  - layer.cortex
  - region.v4v
  - region.loa
  - region.fg1
  - region.fg2
  - region.fg3
  - region.fg4
  - region.julich-135
  - region.julich-137
  - layer.swm
hemispheres:
  global: { L: true, R: true }
fibreFilter:
  preset: null
  mode: connects-between
  setA: [region.v1, region.v2, region.v3v, region.v4v, region.loa, region.lop]
  setB: [region.fg1, region.fg2, region.fg3, region.fg4]
selection:
  selected: null
  emphasized: [region.loa:R, region.fg2:R, region.fg4:R, layer.swm]
  strength: 0.74
labels:
  - target: region.loa:R
    text: OFA input (LOC-a R)
  - target: mfs-right
    text: Right MFS divide
  - target: region.fg2:R
    text: FG2 / FFA-1 (R)
  - target: region.fg4:R
    text: FG4 / FFA-2 (R)
markers:
  - id: mfs-right
    kind: sulcus
    label: Mid-fusiform sulcus (R)
    pointsMni: [[38, -68, -14], [37.5, -58, -16], [37.5, -48, -18.5], [38.5, -39, -20]]
    note: Schematic MNI trace between medial FG1/FG3 and lateral FG2/FG4 (Weiner et al. 2017).
  - id: mfs-left
    kind: sulcus
    label: Mid-fusiform sulcus (L)
    pointsMni: [[-36.5, -68, -13.5], [-37, -58, -15.5], [-37, -48, -17.5], [-37.5, -39, -19.5]]
    note: Schematic contralateral mid-fusiform sulcus trace.
cascade:
  cycleMs: 3800
  stages:
    - label: OFA & V4v occipital input
      atMs: 90
      targets: [region.v4v, region.loa]
      bridges: [layer.swm]
    - label: FFA (FG2 & FG4) holistic configural step
      atMs: 170
      targets: [region.fg2:R, region.fg4:R, region.fg2:L, region.fg4:L]
turntable:
  speedDegPerSec: 0
cutaway: 0
tissueOpacity: 0.12
playback: { playing: true, speed: 60, settled: false }
fidelity:
  - fidelity.cortex
  - fidelity.julich-regions
  - fidelity.superficial-white-matter
  - fidelity.lesson-annotations
  - fidelity.chronometric-cascade
  - fidelity.lesson-demos
controls: { mode: look }
layout: dominant
```

## Scene 3: Fusiform Face Areas, the Mid-Fusiform Sulcus & Holistic Integration

Short-range ventral occipito-temporal fibers bridge occipital **`V4v`** and **`OFA` (`LOC-a`)** straight onto the fusiform gyrus, where the **fusiform face area (`FFA`)** (Kanwisher et al. 1997) integrates facial features into a **viewpoint-tolerant representation of invariant identity** (~130–200 ms, matching the N170/M170 window) [LO: C]. Across individuals, human cytoarchitectonics divides this ventral territory sharply along one landmark groove: the **mid-fusiform sulcus (`MFS`)** (Weiner et al. 2017).

```atlas-cue
id: medial-vs-lateral-mfs
label: Compare medial FG1/FG3 vs. lateral FG2/FG4 across MFS
caption: The right mid-fusiform sulcus separates medial FG1/FG3 (and collateral sulcus CoS1 / Ph2) from lateral FG2/FG4 face patches.
legend: [region.fg1, region.fg3, region.fg2, region.fg4, region.julich-137]
showRemove: [region.v4v, region.loa, layer.swm]
cascade: null
playback: { playing: false, speed: 60, settled: true }
camera:
  position: [68, -120, 74]
  target: [32, -22, 34]
  transition: { kind: ease, durationMs: 650 }
selection:
  selected: null
  emphasized: [region.fg1:R, region.fg3:R, region.julich-137:R, region.julich-135:R]
  strength: 0.72
labels:
  - target: mfs-right
    text: Right MFS divide
  - target: region.fg1:R
    text: FG1 (medial)
  - target: region.fg3:R
    text: FG3 (medial)
  - target: region.julich-137:R
    text: CoS1 (collateral)
```

Medial to the `MFS` lie **`FG1`** and **`FG3`** alongside collateral-sulcus area **`CoS1`** and parahippocampal **`Ph2`**, supporting scenes, places, and large objects. Directly lateral to the `MFS` sit **`FG2`**—predicting posterior **`pFus-faces` (FFA-1)**—and **`FG4`**—predicting middle **`mFus-faces` (FFA-2)**, with left **`FG4`** overlapping visual word selectivity (Weiner et al. 2017) [LO: C].

```atlas-cue
id: right-ffa-inversion
label: "Upright baseline: right FG2/FG4 dominance"
caption: Upright faces strongly drive holistic right-lateral FG2 and FG4 dominance over early occipital part regions (Yovel & Kanwisher 2005).
legend: [region.fg2, region.fg4]
showRemove: [region.v4v, region.loa, region.lop, layer.swm]
cascade: null
playback: { playing: false, speed: 60, settled: true }
camera:
  position: [98, -110, 78]
  target: [35, -22, 35]
  transition: { kind: ease, durationMs: 650 }
selection:
  selected: null
  emphasized: [region.fg2:R, region.fg4:R]
  strength: 0.88
labels:
  - target: region.fg2:R
    text: Right FG2 (FFA-1)
  - target: region.fg4:R
    text: Right FG4 (FFA-2)
  - target: mfs-right
    text: Right MFS landmark
```

```atlas-cue
id: inverted-part-fallback
label: "Inverted shift: reduced FFA, heightened LOC parts"
caption: "Literature-derived inversion effect: flipping a face reduces right FG2/FG4 selectivity while elevating part-processing recruitment in V4v and LOC-p / LOC-a (Yovel & Kanwisher 2005)."
legend: [region.fg2, region.fg4, region.v4v, region.lop, region.loa]
showAdd: [region.v4v, region.lop, region.loa]
showRemove: [layer.swm]
cascade: null
playback: { playing: false, speed: 60, settled: true }
camera:
  position: [118, -88, 128]
  target: [32, -16, 46]
  transition: { kind: ease, durationMs: 650 }
selection:
  selected: null
  emphasized: [region.lop:R, region.loa:R, region.v4v:R]
  strength: 0.84
labels:
  - target: region.lop:R
    text: LOC-p (part fallback)
  - target: region.loa:R
    text: LOC-a / OFA
  - target: region.fg4:R
    text: FG4 (reduced selectivity)
```

While both hemispheres contain fusiform face patches, **right-hemisphere `FG2` and `FG4`** consistently exhibit larger, more reliable identity-selective responses and stronger specialization for **holistic processing** [LO: C]. Test two classic demonstrations interactively right here:

1. **Face Inversion Effect (Yin 1969; Yovel & Kanwisher 2005):** Flipping a face upside down leaves every local contrast intact, yet identity recognition collapses disproportionately because upright holistic templates fail to engage lateral fusiform cortex normally, shifting effort toward serial part inspection in lateral occipital cortex. Toggle the flip below and watch the cortical emphasis shift from right `FG2`/`FG4` back toward `V4v` and `LOC`:

```atlas-demo
kind: image-flip
title: Interactive face inversion test
visual: face-upright-portrait
uprightLabel: Upright — Right FFA configural dominance
invertedLabel: 180° Inverted — LOC/V4v part fallback
cueUpright: right-ffa-inversion
cueInverted: inverted-part-fallback
prompt: Toggle between upright and 180°-inverted orientations to compare immediate holistic familiarity against slowed serial inspection of eyes and mouth, synced with the literature-derived right cortical shift.
caption: Face inversion effect demonstration (Yin 1969; Yovel & Kanwisher 2005 cortical pattern).
```

```atlas-cue
id: composite-face-holistic
label: Highlight holistic fusion locus in right FFA
caption: Obligatory holistic integration in right lateral fusiform cortex binds aligned upper and lower facial halves into a new identity (Young et al. 1987).
legend: [region.fg2, region.fg4]
showRemove: [region.v4v, region.loa, region.lop, layer.swm]
cascade: null
playback: { playing: false, speed: 60, settled: true }
camera:
  position: [98, -110, 78]
  target: [35, -22, 35]
  transition: { kind: ease, durationMs: 500 }
selection:
  selected: null
  emphasized: [region.fg4:R, region.fg2:R]
  strength: 0.9
labels:
  - target: region.fg4:R
    text: Right FG4 (holistic hub)
  - target: mfs-right
    text: MFS landmark
```

2. **Composite Face Illusion (Young et al. 1987):** When Portrait A's upper half aligns cleanly with Portrait B's jaw across the nasal bridge, right-hemisphere holistic processing automatically binds both halves into a perceptually unfamiliar third person. Use the control or slider below to break that spatial alignment horizontally and feel recognition of the upper half snap back immediately [LO: C]:

```atlas-demo
kind: composite-face
title: Interactive composite face alignment test
topVisual: composite-top-a
bottomVisual: composite-bottom-b
alignedLabel: Aligned — holistic fusion masks Person A's eyes
offsetLabel: Misaligned — Holistic fusion broken
prompt: Compare Person A's eyes at 0% misalignment (fused with Person B's jaw) against sliding the lower half sideways to isolate the upper half cleanly.
caption: Composite face illusion demonstration combining Portrait A eyes with Portrait B jaw (Young, Hellawell & Hay 1987).
```

---

```atlas-scene
id: sts-dynamic-route
title: "Changeable Social Signals: The Dynamic STS Pathway"
visual: atlas
camera:
  position: [195, 22, 42]
  target: [42, -4, 16]
  transition: { kind: ease, durationMs: 900 }
caption: Right lateral hemisphere showing V4v/LOC-p bridged via VOF (88 streamlines) and short-range contours (67 contours) to MT/V5, pSTS face locus, STS1/STS2, and TPJ.
legend: [region.v4v, tract.vof, layer.swm, region.mt, region.sts2, region.julich-093, region.julich-013, region.fg4]
show:
  - layer.cortex
  - region.v4v
  - region.lop
  - region.v3a
  - region.v3d
  - region.mt
  - region.sts2
  - region.julich-093
  - region.julich-013
  - region.pga
  - region.fg4
  - tract.vof
  - layer.swm
hemispheres:
  global: { L: false, R: true }
fibreFilter:
  preset: null
  mode: connects-within
  setA: [region.v4v, region.lop, region.v3a, region.v3d, region.mt, region.sts2, region.pga, region.fg4]
  setB: []
selection:
  selected: null
  emphasized: [region.mt:R, region.sts2:R, region.julich-093:R, tract.vof:R, layer.swm]
  strength: 0.72
labels:
  - target: tract.vof:R
    text: VOF dorsoventral bridge
  - target: region.mt:R
    text: MT / V5 (motion)
  - target: psts-faces
    text: pSTS face locus (approx.)
  - target: region.fg4:R
    text: FG4 (invariant contrast)
markers:
  - id: psts-faces
    kind: locus
    label: Posterior STS face locus (approx.)
    mni: [53, -46, 8]
    radiusMm: 9
    note: Schematic literature-derived pSTS face patch between MT/V5 and TPJ (unparcellated in Jülich v3.0.3).
cascade:
  cycleMs: 4800
  stages:
    - label: V4v / LOC-p ventral takeoff
      atMs: 75
      targets: [region.v4v:R, region.lop:R]
      bridges: [tract.vof:R]
    - label: MT / V5 & V3A motion signals
      atMs: 95
      targets: [region.mt:R, region.v3a:R]
      bridges: [layer.swm]
    - label: pSTS dynamic face locus
      atMs: 170
      targets: [psts-faces]
      bridges: [layer.swm]
    - label: STS1 / STS2 & TPJ social orienting
      atMs: 240
      targets: [region.julich-093:R, region.sts2:R, region.julich-013:R, region.pga:R]
cutaway: 0
tissueOpacity: 0.13
playback: { playing: true, speed: 65, settled: false }
fidelity:
  - fidelity.cortex
  - fidelity.julich-regions
  - fidelity.association-tracts
  - fidelity.superficial-white-matter
  - fidelity.lesson-annotations
  - fidelity.chronometric-cascade
  - fidelity.lesson-demos
controls: { mode: look }
layout: dominant
```

## Scene 4: Changeable Social Signals Along the Lateral STS Stream

In Haxby, Hoffman & Gobbini (2000), the **Core Face System** bifurcates by computational problem (Duchaine & Yovel 2015; Pitcher & Ungerleider 2021) [LO: C]:

- **Ventral pathway (`OFA` -> `FG2`/`FG4`):** computes **invariant structure**—who a person is across changes in lighting, smile, or viewpoint.
- **Lateral/dorsal pathway (`V4v`/`V3A` & `MT/V5` -> `pSTS` -> `STS1`/`STS2`):** computes **changeable dynamic social signals**—moment-to-moment gaze direction, eyebrow raises, lip-speech kinematics, and fleeting facial expressions.

```atlas-cue
id: psts-to-tpj
label: Trace local temporo-parietal wave from MT -> pSTS -> TPJ
caption: Local temporo-parietal short-range contours (115 contours touching MT, STS2, and PGa) bridge dynamic pSTS face signals into STS1/STS2 and TPJ (~95 -> 240 ms).
legend: [region.mt, layer.swm, region.sts2, region.julich-093, region.julich-013, region.pga]
showRemove: [tract.vof, region.v4v, region.lop, region.v3a, region.v3d, region.fg4]
fibreFilter:
  preset: null
  mode: touches-any
  setA: [region.mt, region.sts2, region.pga]
  setB: []
camera:
  position: [188, 30, 8]
  target: [48, -2, 8]
  transition: { kind: ease, durationMs: 650 }
selection:
  selected: null
  emphasized: [region.julich-093:R, region.sts2:R, region.julich-013:R, region.pga:R, layer.swm]
  strength: 0.8
labels:
  - target: region.mt:R
    text: MT / V5 (motion)
  - target: psts-faces
    text: pSTS face locus
  - target: region.sts2:R
    text: STS2
  - target: region.julich-013:R
    text: TPJ (social attention)
cascade:
  cycleMs: 4200
  stages:
    - label: MT / V5 motion input
      atMs: 95
      targets: [region.mt:R]
      bridges: [layer.swm]
    - label: pSTS dynamic face integration
      atMs: 170
      targets: [psts-faces]
      bridges: [layer.swm]
    - label: STS1 / STS2 & TPJ attention broadcast
      atMs: 240
      targets: [region.julich-093:R, region.sts2:R, region.julich-013:R, region.pga:R]
```

Connected ventrodorsally through **`VOF`** between ventral `V4v`/`LOC-p` and dorsal `V3A`/`MT/V5`, motion-sensitive visual signals stream along local temporo-parietal white matter into the **posterior superior temporal sulcus (`pSTS`)** (shown here as a glowing translucent focus because Jülich-Brain v3.0.3 does not separately parcellate the face-selective peak between `MT` and `TPJ`). From there, superior temporal cortex (`STS1`, `STS2`) engages adjacent **temporoparietal junction (`TPJ`)** and angular gyrus (`PGa`), letting a shift in gaze or expression steer social attention before conscious naming completes.

---

```atlas-scene
id: ventral-highways-to-extended
title: White-Matter Highways Connecting Core Vision to Memory and Affect
visual: atlas
camera:
  position: [178, -24, -92]
  target: [28, -16, 4]
  transition: { kind: ease, durationMs: 900 }
caption: Right ventral ILF and IFOF bridges linking occipital-fusiform cortex to anterior temporal locus (ATL), amygdala, entorhinal cortex, OFC, and frontal pole.
legend: [region.v1, region.fg4, tract.ilf, tract.ifof, region.julich-066, region.ofc, region.fp1]
show:
  - layer.cortex
  - region.v1
  - region.v2
  - region.loa
  - region.fg2
  - region.fg4
  - tract.ilf
  - tract.ifof
  - region.julich-066
  - region.julich-025
  - region.ofc
  - region.julich-001
  - region.fp1
hemispheres:
  global: { L: false, R: true }
selection:
  selected: null
  emphasized: [tract.ilf:R, tract.ifof:R, region.fg4:R]
  strength: 0.72
labels:
  - target: region.fg4:R
    text: FFA (FG4 R)
  - target: tract.ilf:R
    text: ILF (to ATL/MTL)
  - target: tract.ifof:R
    text: IFOF (to OFC/Fp1)
  - target: atl-ventral-r
    text: ATL face locus (approx.)
markers:
  - id: atl-ventral-r
    kind: locus
    label: Right ATL face locus (approx.)
    mni: [36, 4, -36]
    radiusMm: 9
    note: Schematic right ventral anterior temporal locus where ILF terminates (ATL pole unparcellated in Jülich v3.0.3).
cascade:
  cycleMs: 4800
  stages:
    - label: FFA (FG2 / FG4) visual identity key
      atMs: 170
      targets: [region.fg2:R, region.fg4:R]
      bridges: [tract.ilf:R, tract.ifof:R]
    - label: Amygdala & OFC salience evaluation
      atMs: 220
      targets: [region.julich-066:R, region.ofc:R, region.fp1:R]
      bridges: [tract.ilf:R]
    - label: ATL & Entorhinal person lookup
      atMs: 290
      targets: [atl-ventral-r, region.julich-025:R]
cutaway: 0
tissueOpacity: 0.13
playback: { playing: true, speed: 60, settled: false }
fidelity:
  - fidelity.cortex
  - fidelity.julich-regions
  - fidelity.association-tracts
  - fidelity.lesson-annotations
  - fidelity.chronometric-cascade
  - fidelity.lesson-demos
controls: { mode: look }
layout: dominant
```

## Scene 5: Long-Range White-Matter Corridors into the Extended System

Even a textbook-normal `FFA` cannot remind you who someone is or how you feel about them unless its structural code—functioning as a **modality-specific visual lookup key** rather than the memory archive itself—reaches the **Extended System** (Haxby et al. 2000; Gobbini & Haxby 2007) [LO: D]. Two long ventral white-matter highways supply that broadcast:

- **Inferior Longitudinal Fasciculus (`ILF`):** runs along the ventral occipito-temporal floor from occipital cortex (`V1`/`V2`/`LOC-a`) and `FG2`/`FG4` forward into the **anterior temporal lobe (`ATL`)**, **entorhinal cortex**, and **amygdala** (`LB Amygdala`).
- **Inferior Fronto-Occipital Fasciculus (`IFOF`):** travels deeper above the temporal stem from occipital-fusiform cortex straight into **orbitofrontal cortex (`OFC`)**, **frontal pole (`Fp1`)**, and ventrolateral prefrontal cortex (`Area 45`).

![Conceptual circuit diagram with approximate onset latencies (~30-50 ms LGN, ~50-70 ms V1/V2, ~60-100 ms OFA, ~130-200 ms FFA/pSTS, ~250-400 ms ATL/MTL, ~400-600 ms mPFC/IFG) linking Early Vision through Core face areas and ILF/IFOF/AF white-matter bundles into Extended limbic, memory, and naming networks.](asset:lessons/face-recognition/core-to-extended-architecture.svg)

```atlas-cue
id: developmental-prosopagnosia-tracts
label: Highlight ILF disconnection corridor
caption: Disrupted right ILF/IFOF white-matter integrity can impair identity recognition even when local OFA/FFA activation remains intact (Thomas et al. 2009).
legend: [region.fg4, tract.ilf, region.julich-066, region.julich-025]
camera:
  position: [158, -18, -112]
  target: [24, -18, -6]
  transition: { kind: ease, durationMs: 650 }
selection:
  selected: null
  emphasized: [tract.ilf:R, region.fg4:R, region.julich-066:R, region.julich-025:R]
  strength: 0.85
labels:
  - target: region.fg4:R
    text: FG4 / FFA
  - target: tract.ilf:R
    text: Right ILF corridor
  - target: region.julich-066:R
    text: Amygdala (LB)
  - target: atl-ventral-r
    text: Right ATL locus
```

Crucially, **developmental (congenital) prosopagnosia** often shows normal early activation inside `OFA` and `FFA` yet measurably reduced structural integrity along right ventral **`ILF`** and **`IFOF`** fibers (Thomas et al. 2009) [LO: D, E]. Identity perception fails when perceptual fusiform nodes are severed from downstream memory and affective hubs. *(Remember: atlas tract streamlines use 50/50 modeled bidirectional travel, simplifying reciprocal feedforward and top-down prefrontal/temporal feedback.)*

---

```atlas-scene
id: emotion-salience-valuation
title: Affective Salience, Gaze Orienting, and Covert Familiarity
visual: atlas
camera:
  position: [142, -16, -138]
  target: [22, -16, -12]
  transition: { kind: ease, durationMs: 900 }
caption: Right anterior limbic-evaluative hubs—LB amygdala, anterior insula (Id7/Id8), OFC/Fp1/Fp2, and nucleus accumbens—supplied from posterior visual cortex via IFOF and ILF.
legend: [region.julich-066, region.julich-101, region.ofc, region.fp1, tract.ilf, tract.ifof]
show:
  - layer.cortex
  - region.v1
  - region.loa
  - region.fg4
  - tract.ilf
  - tract.ifof
  - region.julich-025
  - region.julich-066
  - region.julich-065
  - region.julich-067
  - region.julich-101
  - region.julich-062
  - region.julich-149
  - region.ofc
  - region.julich-003
  - region.julich-019
  - region.fp1
  - region.julich-150
  - region.julich-138
hemispheres:
  global: { L: false, R: true }
selection:
  selected: null
  emphasized: [region.julich-066:R, region.ofc:R, region.julich-101:R]
  strength: 0.78
labels:
  - target: region.julich-066:R
    text: Amygdala (LB/SF/CM)
  - target: region.julich-101:R
    text: Anterior Insula (Id7)
  - target: region.ofc:R
    text: OFC (valence)
  - target: region.fp1:R
    text: Frontal Pole (Fp1)
cutaway: 0
tissueOpacity: 0.12
playback: { playing: true, speed: 60, settled: false }
fidelity:
  - fidelity.cortex
  - fidelity.julich-regions
  - fidelity.association-tracts
controls: { mode: look }
layout: dominant
```

## Scene 6: Affective Valuation and the Autonomic Familiarity Mystery

Faces carry immediate survival value—threat, disgust, warmth, trustworthiness—coded by an interconnected anterior **limbic and paralimbic network** [LO: D]:

- **Amygdala (`LB`, `SF`, `CM`):** evaluates threat, fear, and social salience while actively driving eye-gaze orienting toward diagnostic eye regions; bilateral amygdala injury (Patient S.M.) abolishes spontaneous eye-region fixation and impairs fear recognition unless instructed to look at the eyes (Adolphs et al. 2005).
- **Anterior insula (`Id7`, `Id8`, `Id10`):** preferentially damaged in selective deficits recognizing facial disgust (Calder et al. 2000).
- **Orbitofrontal cortex (`OFC`, `Fo1`), frontal pole (`Fp1`, `Fp2`), and nucleus accumbens (`AcbM`, `AcbL`):** track facial attractiveness, positive warmth, social reward, and prefrontal belief appraisal (O'Doherty et al. 2003).

```atlas-cue
id: capgras-dissociation-spotlight
label: Resolve Patient A vs. Patient B circuits
caption: Spared limbic routes preserve skin conductance in Patient A's prosopagnosia; lost autonomic warmth plus frontal appraisal failure yields Patient B's Capgras delusion.
legend: [region.fg4, region.julich-066, region.ofc, region.fp1, tract.ifof]
camera:
  position: [132, -8, -142]
  target: [20, -14, -8]
  transition: { kind: ease, durationMs: 650 }
selection:
  selected: null
  emphasized: [region.julich-066:R, region.ofc:R, region.fp1:R, tract.ifof:R]
  strength: 0.85
labels:
  - target: region.julich-066:R
    text: Autonomic familiarity
  - target: tract.ifof:R
    text: Right IFOF bridge
  - target: region.ofc:R
    text: OFC (valence)
  - target: region.fp1:R
    text: Right Fp1 (belief eval)
```

These parallel routes directly explain **Patient A** and **Patient B** from our opening prediction [LO: E]:
- **Covert recognition in prosopagnosia (`Patient A`):** Even when ventral occipitotemporal cortex cannot support conscious identity matching, preserved subcortical/dorsal and spared ventral-limbic projections to amygdala can still evoke elevated skin-conductance responses to familiar faces (Tranel & Damasio 1985).
- **Capgras delusion (`Patient B`):** Disconnecting overt fusiform recognition from autonomic familiarity produces an uncanny percept—*someone who looks identical to my spouse yet evokes zero emotional warmth* (Ellis & Young 1990). Under Coltheart (2007)'s **two-factor model**, losing autonomic resonance supplies the anomalous experience ("a stranger feels wrong"), while compromised right-frontal belief evaluation (`OFC` / `Fp1`) fails to reject the impostor hypothesis.

```atlas-callout
kind: check
title: Check two-factor Capgras logic
objectives: [D, E]
prompt: Why is losing covert autonomic familiarity alone usually not sufficient to cause Capgras delusion?
answer: |
  Patients with autonomic hypoarousal alone notice the odd feeling without concluding someone is an impostor. According to the **two-factor model** (Coltheart 2007), Capgras requires *both* lost autonomic resonance (visuo-limbic disconnection) *and* impaired right-frontal belief monitoring [LO: E].
```

---

```atlas-scene
id: biographical-semantic-episodic
title: Biographical Person Knowledge and Episodic Memory
visual: atlas
camera:
  position: [-168, 22, -108]
  target: [-20, -14, -4]
  transition: { kind: ease, durationMs: 900 }
caption: Left medial and anterior temporal memory network—ILF bridging LOC-a/FG2/FG4 to the schematic ATL face locus, entorhinal cortex, hippocampus (CA1–CA3, DG), and amygdala.
legend: [region.fg4, tract.ilf, region.julich-025, region.julich-027, region.julich-066]
show:
  - layer.cortex
  - region.loa
  - region.fg2
  - region.fg4
  - tract.ilf
  - region.julich-135
  - region.julich-025
  - region.julich-141
  - region.julich-027
  - region.julich-024
  - region.julich-026
  - region.julich-023
  - region.julich-028
  - region.julich-066
hemispheres:
  global: { L: true, R: false }
selection:
  selected: null
  emphasized: [tract.ilf:L, region.julich-025:L, region.julich-027:L]
  strength: 0.72
labels:
  - target: atl-face-patch
    text: ATL face patch (approx.)
  - target: region.julich-025:L
    text: Entorhinal Cortex (L)
  - target: region.julich-027:L
    text: CA1 Hippocampus (L)
  - target: region.julich-066:L
    text: Amygdala (L)
markers:
  - id: atl-face-patch
    kind: locus
    label: Anterior temporal face patch (approx.)
    mni: [-36, 4, -36]
    radiusMm: 9
    note: Schematic anterior temporal locus adjacent to entorhinal/pole cortex (ATL pole unparcellated in Jülich v3.0.3).
cutaway: 0
tissueOpacity: 0.12
playback: { playing: true, speed: 60, settled: false }
fidelity:
  - fidelity.cortex
  - fidelity.julich-regions
  - fidelity.association-tracts
  - fidelity.lesson-annotations
controls: { mode: look }
layout: dominant
```

## Scene 7: Anterior Temporal Person Identity and Hippocampal Episodic Recall

Recognizing someone in real life means recovering *who* they are—their occupation, personality, shared history, and last conversation [LO: D]. Notice why losing visual recognition in `prosopagnosia` does **not** erase those stored memories. In Bruce & Young (1986) and interactive-activation accounts (Burton, Bruce & Johnston 1990), a face acts strictly like a **modality-specific visual lookup hash (index key)** pointing into a **supramodal person identity node (`PIN`)**—the convergence hub where sight, voice, name, and biographical knowledge meet:

- In **apperceptive prosopagnosia** (`FG2`/`FG4` structural damage), the visual system fails to compute an invariant facial lookup key from incoming features.
- In **associative prosopagnosia** (`ILF` or right-`ATL` disconnection), the visual perceptual key is computed normally, yet its query fails to trigger the downstream `PIN`.
- In **both** syndromes, the stored biographical record remains intact inside supramodal temporal and `MTL` memory: hearing that person's **voice** or reading their **name** enters the exact same `PIN` via an auditory or lexical key and unlocks every memory at once. By contrast, **bilateral anterior temporal degeneration** (such as semantic dementia; Gainotti 2007) erodes the underlying supramodal person store itself, sparing neither faces, voices, nor names.

```atlas-cue
id: atl-concept-neurons
label: Focus ATL person semantics vs. MTL concept cells
caption: Left ventral ATL builds semantic person-identity abstractions while entorhinal-hippocampal concept cells bind faces to episodic events.
legend: [region.fg4, region.julich-025, region.julich-027, region.julich-141, region.julich-023]
camera:
  position: [-142, 14, -76]
  target: [-26, -18, 4]
  transition: { kind: ease, durationMs: 650 }
selection:
  selected: null
  emphasized: [region.julich-025:L, region.julich-027:L, region.julich-141:L, region.julich-023:L]
  strength: 0.85
labels:
  - target: atl-face-patch
    text: ATL Person Semantics
  - target: region.julich-025:L
    text: Entorhinal Gateway
  - target: region.julich-027:L
    text: Hippocampus CA1
  - target: region.julich-023:L
    text: Dentate Gyrus
```

1. **Anterior temporal lobe (`ATL`) & person semantics:** `ILF` fibers sweep from `LOC-a`/`FG2`/`FG4` into ventral anterior temporal cortex—home to a **viewpoint-invariant anterior temporal face patch** (depicted schematically because Jülich-Brain v3.0.3 does not separate the anterior temporal pole or perirhinal cortex) (Collins & Olson 2014). Here the visual facial key joins voice and lexical keys inside supramodal **`PIN`** circuits around **250–400 ms** (~N250 window; Schweinberger et al. 2002) to unlock stable semantic facts regardless of viewing angle.
2. **Medial temporal lobe (`MTL`) & episodic concept cells:** Adjacent **entorhinal cortex**, **subiculum**, **`CA1`–`CA3`**, and **dentate gyrus** connect that accessed person identity to when and where you last met. Single-unit microelectrode recordings in human epilepsy patients uncovered sparse, invariant **concept cells** (~300+ ms) across hippocampus, entorhinal cortex, and amygdala firing selectively to specific familiar individuals whether presented as photographs or written and spoken names (Quiroga et al. 2005) [LO: D].

---

```atlas-scene
id: person-knowledge-naming-social
title: Person Knowledge, Proper-Name Retrieval, and Social Inference
visual: atlas
camera:
  position: [-168, 38, -128]
  target: [-8, 2, 0]
  transition: { kind: ease, durationMs: 900 }
caption: Left-hemisphere familiar-person network linking medial p32/7M, angular gyrus (PGa), TPJ, temporal ATL/STS2, and frontal pole via Arcuate and IFOF into IFG (Broca 44, Area 45).
legend: [region.julich-020, region.julich-060, region.pga, region.julich-013, region.broca, region.julich-001, tract.af]
show:
  - layer.cortex
  - region.v1
  - region.fg4
  - region.sts2
  - region.julich-020
  - region.julich-070
  - region.julich-019
  - region.julich-060
  - region.pga
  - region.julich-013
  - region.broca
  - region.julich-001
  - region.dlpfc
  - region.fp1
  - tract.af
  - tract.ifof
hemispheres:
  global: { L: true, R: false }
selection:
  selected: null
  emphasized: [region.julich-020:L, region.julich-060:L, region.pga:L, region.julich-013:L]
  strength: 0.7
labels:
  - target: region.julich-020:L
    text: mPFC / p32 (traits)
  - target: region.julich-060:L
    text: Precuneus 7M (familiarity)
  - target: region.pga:L
    text: Angular Gyrus PGa
  - target: region.julich-013:L
    text: TPJ (mentalizing)
markers:
  - id: atl-left-pole
    kind: locus
    label: Left ATL lexical bridge (approx.)
    mni: [-36, 4, -36]
    radiusMm: 9
    note: Schematic left anterior temporal pole linking person semantics to frontal lexical retrieval (ATL pole unparcellated in Jülich v3.0.3).
cutaway: 0
tissueOpacity: 0.13
playback: { playing: true, speed: 60, settled: false }
fidelity:
  - fidelity.cortex
  - fidelity.julich-regions
  - fidelity.association-tracts
  - fidelity.lesson-annotations
controls: { mode: look }
layout: dominant
```

## Scene 8: Familiar-Person Social Networks and Retrieving a Name

Seeing a genuinely familiar face recruits distributed midline and frontoparietal social-cognition hubs beyond visual cortex (Gobbini & Haxby 2007; Visconti di Oleggio Castello et al. 2017) [LO: D]:

- **Medial precuneus (`Area 7M`)** and adjacent posterior cingulate/retrosplenial territory (unparcellated in Jülich v3.0.3) react strongly to personal familiarity and autobiographical retrieval.
- **Medial prefrontal & anterior cingulate cortex (`p32`, `s32`, `Fp2`)** alongside **`TPJ`** and **angular gyrus (`PGa`)** encode personality traits, social relationships, and mentalizing (*"What is their intent right now?"*).

```atlas-cue
id: left-lexical-naming
label: Focus left IFG / Broca / Arcuate name retrieval
caption: Left-lateralized inferior frontal cortex (Broca 44, Area 45), DLPFC, and Arcuate/IFOF retrieve arbitrary proper names—resolving Patient C's anomia.
legend: [region.broca, region.julich-001, region.dlpfc, tract.af, tract.ifof]
camera:
  position: [-164, 34, -104]
  target: [-32, 8, -14]
  transition: { kind: ease, durationMs: 650 }
selection:
  selected: null
  emphasized: [region.broca:L, region.julich-001:L, region.dlpfc:L, tract.af:L, tract.ifof:L]
  strength: 0.85
labels:
  - target: atl-left-pole
    text: Left ATL locus
  - target: tract.af:L
    text: Left Arcuate
  - target: region.broca:L
    text: Broca 44 (L)
  - target: region.julich-001:L
    text: Area 45 (L)
```

Yet **biographical knowledge and phonological name retrieval are separable**—precisely **Patient C**'s puzzle! Unlike semantic descriptions ("teacher, tall, lives downtown"), proper names are arbitrary labels lacking descriptive overlap. Retrieving a name engages left-lateralized temporal and frontotemporal lexical pathways—connecting left anterior/ventral temporal identity via **`Arcuate`** and **`IFOF`** into **`Broca 44`**, **`Area 45`**, and **`DLPFC`** search control [LO: E]. Left anterior temporal or frontotemporal damage produces **proper-name anomia**: preserved facial recognition and rich biography paired with an empty tip-of-the-tongue gap (Damasio et al. 1996; Gainotti 2007).

```atlas-callout
kind: transfer
title: "Clinical lateralization: Right vs. Left temporal loss"
objectives: [D, E]
prompt: Why does **right** anterior temporal damage typically cause associative prosopagnosia ("I don't know who that face belongs to"), whereas **left** temporal/IFG damage disproportionately produces proper-name anomia?
answer: |
  Visual familiarity and nonverbal person-identity templates rely heavily on right-hemisphere occipito-temporal and anterior temporal networks (`FG4:R -> ILF:R -> ATL:R`). Linking a recognized person's conceptual identity to an arbitrary spoken proper noun shifts weight into left-hemisphere language/lexical retrieval circuits (`ATL:L -> Arcuate/IFOF:L -> Area 45/Broca 44:L`) [LO: D, E].
```

---

```atlas-scene
id: synthesis-network
title: Complete Hierarchy and Clinical Breakdown Signatures
visual: atlas
camera:
  position: [192, 62, -172]
  target: [6, -6, 0]
  transition: { kind: ease, durationMs: 900 }
caption: Full face-recognition circuit with schematic lesion loci differentiating apperceptive prosopagnosia, Capgras delusion, and associative disconnection.
legend: [region.v1, region.fg4, region.sts2, region.julich-066, region.julich-027, tract.ilf, tract.ifof]
show:
  - layer.cortex
  - pathway.anterior
  - pathway.optic-radiation
  - region.lgn
  - region.v1
  - region.lop
  - region.fg2
  - region.fg4
  - region.sts2
  - region.pga
  - region.julich-066
  - region.julich-027
  - region.julich-025
  - region.ofc
  - region.fp1
  - region.julich-020
  - region.julich-060
  - region.broca
  - region.julich-001
  - tract.ilf
  - tract.ifof
  - tract.af
selection:
  selected: null
  emphasized: [region.fg4:R, region.julich-066:R, region.julich-027]
  strength: 0.72
labels:
  - target: lesion-ventral-r
    text: Fusiform (Apperceptive)
  - target: lesion-amygdala-r
    text: Amygdala salience
  - target: lesion-ventral-limbic
    text: Ventral-limbic tract
markers:
  - id: lesion-ventral-r
    kind: lesion
    label: Right fusiform lesion (apperceptive)
    mni: [41, -52, -19]
    radiusMm: 10
    note: Schematic clinical locus over right FG2/FG4 producing apperceptive prosopagnosia.
  - id: lesion-amygdala-r
    kind: lesion
    label: Amygdala salience locus
    mni: [25, -3, -24]
    radiusMm: 7
    note: Schematic amygdala locus illustrating impaired spontaneous eye-gaze orienting / emotional arousal.
  - id: lesion-ventral-limbic
    kind: lesion
    label: Right ventral-limbic tract disconnection
    mni: [38, -24, -18]
    radiusMm: 8
    note: Schematic white-matter corridor locus along right ILF/IFOF (associative / autonomic disconnection).
cascade:
  cycleMs: 6000
  stages:
    - label: V1 & OFA early feature sorting
      atMs: 70
      targets: [region.v1, region.lop]
    - label: FFA & pSTS core face computations
      atMs: 170
      targets: [region.fg2, region.fg4, region.sts2]
      bridges: [tract.ilf, tract.ifof]
    - label: Amygdala salience & MTL/ATL PIN lookup
      atMs: 290
      targets: [region.julich-066, region.julich-025, region.julich-027, region.ofc]
      bridges: [tract.af]
    - label: mPFC, Precuneus & Left IFG social naming
      atMs: 450
      targets: [region.julich-020, region.julich-060, region.broca, region.julich-001, region.fp1]
cutaway: 0
tissueOpacity: 0.13
playback: { playing: true, speed: 60, settled: false }
fidelity:
  - fidelity.cortex
  - fidelity.anterior-pathway
  - fidelity.optic-radiation
  - fidelity.julich-regions
  - fidelity.association-tracts
  - fidelity.lesson-annotations
  - fidelity.chronometric-cascade
controls: { mode: look }
layout: dominant
```

## Scene 9: Network Synthesis & Clinical Localization Review

Across nine anatomical stages, facial recognition emerges from three coupled cascades rather than a single "face area":

1. **Retinotopic Decomposition (`Scene 1–2`):** Chiasmatic sorting splits the fixated face by hemifield (`V1`), separating coarse LSF emotional scaffolds from HSF borders and Gabor contours (~50–70 ms) before `OFA` (`LOC-a`, ~60–100 ms) and `VOF` partition ventral vs. dynamic processing [LO: A, B].
2. **Core Perceptual Specialization (`Scene 3–4`):** Lateral to the `MFS`, right-biased `FG2` and `FG4` compute the invariant holistic visual key (~130–200 ms), while lateral `pSTS`/`STS1`/`STS2` track changeable expression and gaze cues [LO: C].
3. **Extended Affect, Memory & Naming (`Scene 5–8`):** Long tracts (`ILF`, `IFOF`, `Arcuate`) route that visual key to amygdala/`OFC` affective warmth, unlock intact supramodal `PIN` biographies in `ATL`/`MTL` (~250–400 ms, alongside preserved voice/name keys), engage `mPFC`/`7M` person evaluation, and feed left `Area 45`/`Broca 44` proper-name retrieval (~400–600 ms) [LO: D].

```atlas-cue
id: compare-clinical-loci
label: Compare schematic clinical lesion loci in 3D
caption: Right fusiform, ventral-limbic white matter, and amygdala/prefrontal loci map directly onto distinct clinical face syndromes.
legend: [region.fg4, tract.ilf, tract.ifof, region.julich-066, region.ofc]
cascade: null
camera:
  position: [152, -26, -108]
  target: [30, -18, -12]
  transition: { kind: ease, durationMs: 650 }
selection:
  selected: null
  emphasized: [region.fg4:R, tract.ilf:R, tract.ifof:R, region.julich-066:R]
  strength: 0.85
labels:
  - target: lesion-ventral-r
    text: 1. Fusiform -> Apperceptive
  - target: lesion-ventral-limbic
    text: 2. ILF/ATL -> Associative
  - target: lesion-amygdala-r
    text: 3. Limbic + Fp -> Capgras
```

```atlas-callout
kind: retrieval
title: Cumulative clinical synthesis check
objectives: [A, B, C, D, E]
prompt: |
  Match each patient profile back to its fractured stage—without scrolling up first:

  1. Cannot match two photographs of an unfamiliar face across slight head turns, fails holistic composite tasks, yet recognizes voices effortlessly.
  2. Copies facial drawings accurately, shows elevated skin conductance to familiar loved ones, and recalls all biographical facts when given their voice or name—yet denies knowing who any face belongs to.
  3. Recognizes a parent's visual identity accurately, exhibits flat skin conductance, and insists the parent is an impostor.
  4. Recognizes an old mentor and recounts their biography in full detail, yet stalls retrieving their first and last name.
answer: |
  1. **Apperceptive prosopagnosia** (`Right FG2/FG4` disruption preventing formation of an invariant visual lookup key; auditory keys remain intact) [LO: C, E].
  2. **Associative / amnestic prosopagnosia** (`ILF / right ATL` disconnection severing the intact visual key from the intact supramodal `PIN` archive, while spared voice/name keys and covert limbic routes still fire—**Patient A**) [LO: D, E].
  3. **Capgras delusion** (visuo-limbic disconnection removing affective warmth + impaired right-frontal belief evaluation—**Patient B**) [LO: E].
  4. **Proper-name anomia** (`Left ATL -> Arcuate/IFOF -> Area 45/Broca 44` lexical disruption—**Patient C**) [LO: E].
```
