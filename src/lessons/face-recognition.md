---
id: face-recognition
title: "From Photons to Familiar People: How the Brain Recognizes Faces"
schema: 2
glossary:
  use:
    - lgn
    - v1
    - optic-radiation
    - photoreceptors
    - fovea
    - optic-chiasm
    - receptive-field
    - magnocellular
    - parvocellular
    - retinotopy
    - cortical-magnification
    - saccade
    - extrastriate
    - ipsilateral
    - contralateral
    - corpus-callosum
    - evoked-potential
    - n170
    - m170
    - n250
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
    note: Splits a fixated face down the vertical midline by crossing nasal-retinal axons while keeping temporal axons uncrossed, routing neural signals for each half-face to the opposite hemisphere.
  - entity: region.lgn
    note: Thalamic relay organizing contralateral half-face inputs into parallel magnocellular (coarse global contour) and parvocellular (fine facial detail) streams on the way to V1.
  - entity: pathway.optic-radiation
    note: Carries contralateral half-face signals from the LGN through internal-capsule white matter toward calcarine primary visual cortex.
  - entity: region.v1
    note: Receives only one contralateral half of a fixated face at arrival, expanding foveal detail around the eyes and nose and extracting local edge orientations and spatial frequencies.
  - entity: region.v2
    note: Extrastriate belt around V1 that groups oriented local edges into extended contours, angles, and surface border ownership.
  - entity: region.loa
    note: Anatomical proxy neighborhood for the occipital face area (OFA), where TMS studies implicate early ~60–100 ms encoding of facial parts alongside parallel ventral routes.
  - entity: tract.vof
    note: Dorsoventral occipitotemporal bundle bridging ventral extrastriate cortex (including V4v and LOC-p) with dorsal area V3A alongside broader occipital–parietal terminations, adjacent to MT/V5 and FG2 landmarks.
  - entity: region.fg1
    note: Medial to the mid-fusiform sulcus; part of the ventral territory preferentially engaged by scenes, places, and large non-face objects rather than face patches.
  - entity: region.fg2
    note: Lateral to the mid-fusiform sulcus; probabilistically corresponds with posterior fusiform face cortex (pFus-faces / FFA-1) supporting early fusiform holistic face processing.
  - entity: region.fg3
    note: Anterior medial fusiform territory beside the collateral sulcus; contrasts with lateral face-selective cortex across the mid-fusiform sulcus.
  - entity: region.fg4
    note: Lateral to the mid-fusiform sulcus; probabilistically corresponds with middle fusiform face cortex (mFus-faces / FFA-2), a core ventral node associated with holistic face processing.
  - entity: region.mt
    note: Motion-sensitive lateral occipitotemporal area relaying dynamic gaze, lip, and expression kinematics toward superior temporal social cortex.
  - entity: region.sts2
    note: Superior temporal sulcus cortex contributing to changeable social signals such as gaze shifts, speech-related motion, and facial expression.
  - entity: region.julich-013
    note: Temporo-parietal junction (TPJ), linking dynamic facial cues to social attention and mental-state inference about others' intentions.
  - entity: region.pga
    note: Angular gyrus territory cooperating with TPJ and superior temporal cortex during social-context evaluation and familiar-person recall.
  - entity: tract.ilf
    note: Major ventral white-matter corridor running between occipital-fusiform and anterior/medial temporal territories; reduced right-ventral structural integrity is associated with developmental prosopagnosia.
  - entity: tract.ifof
    note: Long occipito-frontal white-matter corridor spanning posterior visual and orbitofrontal/prefrontal cortex; proposed as a structural corridor linking visual recognition networks with affective and evaluative regions.
  - entity: region.julich-066
    note: Laterobasal amygdala complex; central to evaluating facial threat, fear, and social salience and guiding spontaneous fixation toward the eye region.
  - entity: region.julich-062
    note: Anterior insular cortex (Area Id7), participating with adjoining insular and basal-ganglia circuitry in interoceptive salience and facial disgust processing.
  - entity: region.julich-141
    note: Lateral nucleus accumbens in the ventral striatum, contributing to affective valuation and motivational salience for socially rewarding faces.
  - entity: region.ofc
    note: Orbitofrontal cortex (Area Fo4), tracking facial warmth, attractiveness, and positive social value alongside prefrontal appraisal circuits.
  - entity: region.fp1
    note: Right-hemisphere frontal pole contributing to belief evaluation and monitoring anomalous familiarity experiences in two-factor models of Capgras delusion.
  - entity: region.julich-025
    note: Entorhinal cortex, the primary cortical gateway relaying anterior temporal identity representations into hippocampal episodic memory circuits.
  - entity: region.julich-026
    note: Dentate gyrus of the hippocampus, supporting sparse pattern separation when encoding distinct encounters with familiar individuals.
  - entity: region.julich-027
    note: Hippocampal CA1 subfield, participating in invariant episodic binding that links a familiar face to when and where you last met.
  - entity: region.julich-067
    note: Subiculum, the major hippocampal output structure sending integrated episodic identity signals back toward cortical and limbic targets.
  - entity: region.julich-020
    note: Perigenual anterior cingulate / medial prefrontal cortex (Area p32), engaged by personal traits, trustworthiness, and familiar-person knowledge.
  - entity: region.julich-060
    note: Medial precuneus (Area 7M), consistently active during retrieval of personally familiar faces and autobiographical context.
  - entity: region.broca
    note: Left posterior inferior frontal gyrus (Area 44), supporting phonological assembly and spoken output during proper-name retrieval.
  - entity: region.julich-001
    note: Left anterior inferior frontal gyrus (Area 45), supporting controlled lexical selection when linking a recognized person to an arbitrary proper name.
  - entity: tract.af
    note: Arcuate fasciculus bridging posterior temporal semantics with inferior frontal speech areas during left-biased proper-name retrieval.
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

Recognizing a friend across a crowded street feels instantaneous, yet no eye sends an intact "face" to the cerebral cortex. Retinal photoreceptors only convert local light contrasts into electrical signals; the brain must split a fixated face at the midline, recombine spatial scales, build an invariant three-dimensional identity template, evaluate emotional significance, retrieve shared biographical memories, and finally fetch a proper name.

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
caption: Whole-brain overview from anterior optic pathways across core visual cortex to extended limbic, hippocampal, and prefrontal hubs.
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
caption: Anterior visual sorting at the optic chiasm routing left and right visual hemifields separately to contralateral LGN and primary visual cortex (V1).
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
    text: Optic Chiasm (sort)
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
  - fidelity.lesson-demos
controls: { mode: look }
layout: dominant
```

## Scene 1: Foveal Fixation and Retinotopic Splitting

When observers inspect an upright face, rapid eye jumps called saccades do not land randomly across the cheeks: eye-tracking shows a robust preferred landing position just below eye level along the upper nasal bridge [LO: A] (Peterson & Eckstein 2012). That placement centers the high-acuity fovea over the eyes and upper nose—maximizing identity diagnosticity in a single glance—while simultaneously bisecting the face vertically down the center of the visual field.

![Studio portrait split at a nasal-bridge fixation cross showing left visual field (LVF, teal) routing via optic chiasm and right LGN to Right V1, and right visual field (RVF, amber) routing to Left V1.](asset:lessons/face-recognition/hemifield-split-v1.png)

```atlas-cue
id: nasal-crossing
label: Highlight crossed vs. uncrossed fibers
caption: Nasal-retina axons from each eye cross at the optic chiasm so left-visual-field signals unite at Right LGN.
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

Optical inversion in each eye flips the image horizontally and vertically onto the retina before photoreceptors transduce light into electrical signals. From there, retinal ganglion-cell axons from each temporal hemiretina stay ipsilateral while nasal-retina axons cross at the optic chiasm (Jeffery 2001). That partial crossing reorganizes input by **visual hemifield** (left vs. right side of gaze) rather than by eye. Signals from the left half of the face—captured by the left eye's nasal retina (crossing at the chiasm) and right eye's temporal retina (staying uncrossed)—converge on the right LGN and travel posteriorly along the optic radiation to **right** primary visual cortex (V1). Signals from the right half of the face route symmetrically (right eye's nasal retina crossing, left eye's temporal retina uncrossed) to **left** V1 [LO: A].

```atlas-cue
id: v1-split-arrival
label: Follow optic radiation to V1 poles
caption: Right V1 initially encodes only the left visual half-face; Left V1 receives only the right half-face.
legend: [pathway.optic-radiation, region.v1]
fidelity: [fidelity.lesson-annotations]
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
    anchorMni: [14, -84, 2]
  - target: region.v1:L
    text: Left V1 (RVF)
```

Inside V1, visual space preserves neighbor relationships (**retinotopy**) yet undergoes dramatic warping: cortical magnification devotes vastly more cortical surface area per degree near the fovea than in the periphery (Benson et al. 2012). Drag the fixation crosshair below to see why foveating just beneath the eyes gives the eyes and nasal bridge disproportionate cortical real estate while splitting the two sides of the face into separate hemispheres:

```atlas-demo
kind: retinotopic-v1-warp
title: Interactive retinotopic V1 warp
visual: face-upright-portrait
defaultFixationX: 0
defaultFixationY: 0.1
prompt: Drag the fixation crosshair across the portrait (or use arrow keys) to watch the split complex-log map expand whichever facial region sits on the fovea while compressing the periphery into contralateral V1.
caption: Qualitative Schwartz complex-log conformal mapping illustrating foveal cortical magnification and upper/lower calcarine-bank inversion (Schwartz 1980; Benson et al. 2012).
```

Before leaving early cortex, notice the architectural consequence of this split-world arrival: neither occipital pole sees an intact two-eyed face on its own. Reassembling one unified person requires interhemispheric transfer across the corpus callosum alongside fast extrastriate integration.

```atlas-callout
kind: check
title: Check your prediction on cortical arrival
objectives: [A]
prompt: Why does fixing gaze between a speaker's eyes temporarily send the left half of the face to one hemisphere and the right half to the other?
answer: |
  Fixation places the vertical visual midline down the nasal bridge. Optical inversion projects the left half of the face onto the left eye's nasal retina and the right eye's temporal retina; after phototransduction, nasal ganglion-cell axons cross at the optic chiasm while temporal axons stay uncrossed, uniting left-field signals in **Right V1**. Right-field signals route symmetrically to **Left V1** [LO: A]. The anterior eye-to-LGN pathways are drawn as schematic summaries, and the right optic radiation is shown as a mirrored template projection.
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
  - fidelity.lesson-demos
controls: { mode: look }
layout: dominant
```

## Scene 2: Spatial Frequencies, Gabor Edges, and Occipital Face Gateways

V1 neurons do not detect noses, eyes, or mouths. Retinogeniculate streams segregate early facial visual signals into parallel magnocellular (fast, coarse luminance) and parvocellular (fine detail, sustained) channels (Nassi & Callaway 2009) carrying complementary **spatial-frequency bands** [LO: B]:

- **Low spatial frequencies (LSF):** coarse luminance gradients conveying global head shape, eye-socket shadows, and brow posture—fast signals that bias emotional salience even before fine detail resolves (Vuilleumier et al. 2003).
- **High spatial frequencies (HSF):** sharp fine luminance transitions encoding pupil margins, eyelashes, skin texture, and lip borders within central foveal vision.
- **Oriented edges to V2 contours:** each V1 simple cell owns a localized receptive field tuned to edge orientation and spatial scale—closely modeled mathematically as a 2D **Gabor filter** (a Gaussian window multiplying a striped wave)—feeding V2 circuits that group collinear segments, angles, and border ownership into bounded surface contours.

![Three-panel decomposition of one portrait into low spatial frequency (LSF) global gradients, high spatial frequency (HSF) fine borders, and multi-orientation V1/V2 Gabor contour energy.](asset:lessons/face-recognition/spatial-frequency-v1-v2.png)

Explore how changing spatial scale and orientation transforms what an early visual neuron extracts from a face:

```atlas-demo
kind: gabor-filter
title: Interactive 2D Gabor spatial-frequency filter
visual: face-upright-portrait
defaultBand: lsf
defaultOrientationDeg: 90
prompt: Switch spatial-frequency band (LSF, MSF, HSF) and filter orientation (0°–135°) to inspect the 2D Gabor receptive-field kernel, its 1D cross-section, and the normalized response over a procedural frontal-face luminance template (with Portrait A shown as an unfiltered reference thumbnail).
caption: Qualitative 2D oriented Gabor filtering illustrating V1 simple-cell orientation and spatial-frequency tuning (Daugman 1985; Jones & Palmer 1987).
```

```atlas-cue
id: v1-v2-to-ofa
label: Advance along local fibers to V3v/V4v and OFA
caption: Hypothesized progression from V1/V2 through V3v/V4v into lateral OFA (~60–100 ms), shown beside static undirected short-range occipital contours and VOF macrostructure over faint whole-brain context.
legend: [region.v1, region.v2, region.v3v, region.v4v, region.lop, region.loa, layer.swm]
showRemove: [pathway.optic-radiation, region.lgn]
showAdd: [tract.vof, layer.swm]
fidelity: [fidelity.association-tracts, fidelity.superficial-white-matter, fidelity.chronometric-cascade]
fibreFilter:
  preset: null
  mode: connects-within
  setA: [region.v1, region.v2, region.v3v, region.v4v, region.loa, region.lop]
  setB: []
  display: highlight
  contextOpacity: 0.12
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
  mode: loop
  trigger: auto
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

Early visual processing advances through V2 and ventral extrastriate areas **`V3v`** and **`V4v`** toward lateral inferior occipital cortex around **`LOC-p`** and **`LOC-a`**—the approximate neighborhood of the **occipital face area (OFA)** [LO: B]; the displayed short-range occipital contours provide static, undirected local white-matter context rather than measured physiological wiring. Brief focal disruption with **transcranial magnetic stimulation (TMS)**—which delivers a targeted magnetic pulse to temporarily perturb nearby cortex—shows that right OFA contributes between roughly **60 and 100 ms** to discriminating individual facial parts (such as eye or mouth shape), without impairing inter-feature spacing judgments (Pitcher et al. 2007).

Yet the occipito-temporal hierarchy is not a strict one-way relay. Even after focal right OFA lesions, downstream fusiform cortex can still respond selectively to faces, demonstrating parallel direct extrastriate inputs and recurrent feedback across visual areas (Rossion et al. 2003).

```atlas-cue
id: vof-target-hand-off
label: Reveal VOF, V3A/MT, and FFA targets
caption: Right occipital-dorsal view highlighting short-range contours and VOF streamlines with at least one endpoint in early occipital cortex (V1–V4v, LOC)—including V4v–V3A and LOC-p–V3A VOF pairs alongside adjacent or unresolved endpoints—next to nearby FG2 and MT/V5 landmarks.
legend: [region.loa, tract.vof, region.v3a, region.mt, region.fg2, layer.swm]
showRemove: [pathway.optic-radiation, region.lgn]
showAdd: [tract.vof, region.fg2, region.mt, region.v3a, region.v3d, layer.swm]
fidelity: [fidelity.association-tracts, fidelity.superficial-white-matter, fidelity.chronometric-cascade]
fibreFilter:
  preset: null
  mode: touches-any
  setA: [region.v1, region.v2, region.v3v, region.v4v, region.loa, region.lop]
  setB: []
  display: highlight
  contextOpacity: 0.10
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
  mode: loop
  trigger: click
  stages:
    - label: V1/V2 & V4v onset
      atMs: 65
      targets: [region.v1:R, region.v2:R, region.v4v:R]
      bridges: [layer.swm]
    - label: OFA part gateway
      atMs: 90
      targets: [region.lop:R, region.loa:R]
      bridges: [tract.vof:R]
    - label: Illustrative route → MT & FG2
      atMs: 145
      targets: [region.mt:R, region.fg2:R]
```

Notice how occipital wiring bridges onward toward explicit dorsal targets: static **short-range tractography contours** trace local orientation between neighboring folds, and **Vertical Occipital Fasciculus (VOF)** streamlines are highlighted wherever at least one endpoint touches early occipital cortex—including right VOF pairs between ventral extrastriate `V4v` or `LOC-p` and dorsal **`V3A`** (near **`V3d`**) alongside adjacent or unresolved endpoints—while **`FG2`** and motion-sensitive **`MT/V5`** sit adjacent as nearby processing landmarks within the broader dorsoventral territory described by Yeatman et al. (2014) [LO: B].

Because no single non-invasive whole-brain recording method combines millimetre cortical maps with millisecond timing—intracranial iEEG/ECoG achieves both locally only through neurosurgical electrodes with limited coverage—cognitive neuroscientists combine complementary tools:

```atlas-demo
kind: methods-explorer
title: How face-recognition evidence is measured
defaultMethod: fmri
highlightUniversalBrain: true
prompt: Use the method buttons below to inspect each modality on the log-log spatial versus temporal resolution chart—and toggle the Universal Brain highlight (an open multi-modal foundation-model project spanning EEG, MEG, iEEG/ECoG, fMRI, and fNIRS)—to compare whole-brain coverage, invasiveness, and spatiotemporal trade-offs across the face-processing timeline.
caption: Approximate spatial and temporal resolution ranges across major neuroscience modalities (after Churchland & Sejnowski 1988).
```

```atlas-callout
kind: boundary
title: Reading tractography corridors honestly
objectives: [B]
prompt: Why should the displayed VOF and short-range contours be read as macrostructural corridor geometry rather than measured face-cell axons?
answer: |
  Diffusion tractography groups population-averaged fiber orientations near cortical regions, but it cannot resolve individual synapses, monosynaptic face wiring, or the direction signals travel along an axon. Short-range contours summarize local orientation grain rather than certified U-fibres.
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
caption: Bilateral ventral surface framing V4v, OFA (LOC-a), and FG1–FG4 across the gold mid-fusiform sulcus (highlighting right-lateral asymmetry), beside static undirected ventral short-range contours.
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
  display: highlight
  contextOpacity: 0.14
selection:
  selected: null
  emphasized: [region.loa:R, region.fg2:R, region.fg4:R, layer.swm]
  secondary: [region.fg2:L, region.fg4:L]
  strength: 0.78
labels:
  - target: region.loa:R
    text: OFA input (LOC-a R)
  - target: mfs-right
    text: Right MFS divide
  - target: region.fg2:R
    text: FG2 / FFA-1 (R)
  - target: region.fg4:R
    text: FG4 / FFA-2 (R)
    anchorMni: [41, -48, -19]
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
surfacePatches:
  - id: ffa2-patch-r
    target: region.fg4:R
    centerMni: [41, -48, -19]
    radiusMm: 9
    normalAxis: [0, 0, -1]
    normalMinDot: 0.1
    color: "#ff9b54"
    intensity: 0.85
cascade:
  cycleMs: 3800
  mode: loop
  trigger: scroll
  stages:
    - label: OFA & V4v occipital input
      atMs: 90
      targets: [region.v4v, region.loa]
      bridges: [layer.swm]
    - label: FFA (FG2 & FG4) holistic step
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

Short-range ventral occipito-temporal fibers bridge occipital **`V4v`** and **`OFA` (`LOC-a`)** onto the fusiform gyrus, where the **fusiform face area (FFA)** (Kanwisher et al. 1997) integrates facial features into a **viewpoint-tolerant representation of invariant identity** (~130–200 ms) [LO: C]. Across scalp recordings, this structural-encoding window aligns with a classic evoked potential—the **N170** recorded with EEG and its magnetic counterpart **M170** recorded with MEG. Across individuals, human cytoarchitectonics divides this ventral territory sharply along one landmark groove: the **mid-fusiform sulcus (MFS)** (Weiner et al. 2017).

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
  secondary: [region.fg2:R, region.fg4:R]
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

Medial to the MFS lie [[entity:region.fg1:R|FG1]] and [[entity:region.fg3:R|FG3]] alongside collateral-sulcus area [[entity:region.julich-137:R|CoS1]] and parahippocampal [[entity:region.julich-135:R|Ph2]], supporting scenes, places, and large objects. Directly lateral to the MFS sit [[entity:region.fg2:R|FG2]]—probabilistically predicting posterior **`pFus-faces` (FFA-1)**—and [[entity:region.fg4:R|FG4]]—predicting middle **`mFus-faces` (FFA-2)**, highlighted by the schematic ventral patch, while left [[entity:region.fg4:L|FG4]] also overlaps visual word selectivity (Weiner et al. 2017) [LO: C].

```atlas-cue
id: right-ffa-inversion
group: inversion-comparison
label: "Upright: R > L FG2/FG4"
caption: Upright faces drive holistic right-lateral FG2 and FG4 dominance over weaker left homologs and early occipital part regions (Yovel & Kanwisher 2005).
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
  secondary: [region.fg2:L, region.fg4:L]
  strength: 0.88
labels:
  - target: region.fg2:R
    text: Right FG2 (FFA-1)
  - target: region.fg4:R
    text: Right FG4 (FFA-2)
    anchorMni: [41, -48, -19]
  - target: mfs-right
    text: Right MFS landmark
```

```atlas-cue
id: inverted-part-fallback
group: inversion-comparison
label: "Inverted: LOC/V4v fallback"
caption: "Inversion effect: flipping a face reduces right FG2/FG4 selectivity while elevating part-processing recruitment in V4v and LOC-p / LOC-a (Yovel & Kanwisher 2005)."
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
  secondary: [region.fg2:R, region.fg4:R]
  strength: 0.84
labels:
  - target: region.lop:R
    text: LOC-p (part fallback)
  - target: region.loa:R
    text: LOC-a / OFA
  - target: region.fg4:R
    text: FG4 (reduced)
```

While both hemispheres contain fusiform face patches, **right-hemisphere FG2 and FG4** consistently show stronger, more reliable face-selective responses and greater specialization for **holistic processing** than their left-hemisphere counterparts [LO: C]. Test two classic behavioral demonstrations interactively:

1. **Face Inversion Effect (Yin 1969; Yovel & Kanwisher 2005):** Flipping a face upside down leaves every local contrast intact, yet identity recognition collapses disproportionately because upright holistic templates fail to engage lateral fusiform cortex normally, shifting effort toward serial part inspection in lateral occipital cortex:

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
  secondary: [region.fg4:L, region.fg2:L]
  strength: 0.9
labels:
  - target: region.fg4:R
    text: Right FG4 (holistic)
    anchorMni: [41, -48, -19]
  - target: mfs-right
    text: MFS landmark
```

2. **Composite Face Illusion (Young et al. 1987):** When Portrait A's upper half aligns cleanly with Portrait B's jaw across the nasal bridge, right-hemisphere holistic processing automatically binds both halves into a perceptually unfamiliar third person. Slide the lower half horizontally to break that alignment and feel recognition of the upper half snap back immediately [LO: C]:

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
caption: Right lateral hemisphere showing V4v, LOC-p, V3A/V3d, MT/V5, the schematic pSTS face locus, STS1/STS2, and TPJ alongside highlighted occipital VOF and short-range contours (selected endpoints sit in V4v, LOC-p, V3A, and V3d).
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
  display: highlight
  contextOpacity: 0.12
selection:
  selected: null
  emphasized: [region.mt:R, region.sts2:R, region.julich-093:R, tract.vof:R, layer.swm]
  strength: 0.72
labels:
  - target: tract.vof:R
    text: VOF bridge
  - target: region.mt:R
    text: MT / V5 (motion)
  - target: psts-faces
    text: pSTS locus (approx.)
  - target: region.fg4:R
    text: FG4 (invariant)
markers:
  - id: psts-faces
    kind: locus
    label: Posterior STS face locus (approx.)
    mni: [53, -46, 8]
    radiusMm: 9
    note: Schematic literature-derived pSTS face patch placed between MT/V5 and TPJ.
cascade:
  cycleMs: 4800
  mode: loop
  trigger: auto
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
controls: { mode: look }
layout: dominant
```

## Scene 4: Changeable Social Signals Along the Lateral STS Stream

In Haxby, Hoffman & Gobbini (2000), the **Core Face System** bifurcates by computational problem (Duchaine & Yovel 2015; Pitcher & Ungerleider 2021) [LO: C]:

- **Ventral pathway (`OFA` → `FG2`/`FG4`):** computes **invariant structure**—who a person is across changes in lighting, smile, or viewpoint.
- **Lateral/dorsal pathway (`V4v`/`V3A` & `MT/V5` → `pSTS` → `STS1`/`STS2`):** computes **changeable dynamic social signals**—moment-to-moment gaze direction, eyebrow raises, lip-speech kinematics, and fleeting facial expressions.

```atlas-cue
id: psts-to-tpj
label: Trace temporo-parietal wave from MT to TPJ
caption: Hypothesized dynamic progression from pSTS into STS1/STS2 and TPJ (~95 → 240 ms), framed beside static undirected temporo-parietal tractography contours over dimmed cortical wiring.
legend: [region.mt, layer.swm, region.sts2, region.julich-093, region.julich-013, region.pga]
showRemove: [tract.vof, region.v4v, region.lop, region.v3a, region.v3d, region.fg4]
fibreFilter:
  preset: null
  mode: touches-any
  setA: [region.mt, region.sts2, region.pga]
  setB: []
  display: highlight
  contextOpacity: 0.12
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
  mode: once
  trigger: click
  stages:
    - label: MT / V5 motion input
      atMs: 95
      targets: [region.mt:R]
      bridges: [layer.swm]
    - label: pSTS dynamic face integration
      atMs: 170
      targets: [psts-faces]
      bridges: [layer.swm]
    - label: STS1 / STS2 & TPJ broadcast
      atMs: 240
      targets: [region.julich-093:R, region.sts2:R, region.julich-013:R, region.pga:R]
```

Beside the dorsoventral **`VOF`** corridor linking ventral `V4v`/`LOC-p` with dorsal `V3A`/`V3d`, adjacent motion-sensitive **`MT/V5`** relays dynamic visual cues toward the **posterior superior temporal sulcus (pSTS)**—marked schematically as a translucent focus between **`MT`** and **`TPJ`**, since standard cytoarchitectonic boundaries do not isolate this functional peak on their own. From there, superior temporal cortex (`STS1`, `STS2`) engages adjacent **temporoparietal junction (TPJ)** and angular gyrus (`PGa`), letting a shift in gaze or expression steer social attention before conscious naming completes.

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
    text: ATL locus (approx.)
markers:
  - id: atl-ventral-r
    kind: locus
    label: Right ATL face locus (approx.)
    mni: [36, 4, -36]
    radiusMm: 9
    note: Schematic right ventral anterior temporal locus adjacent to ILF anterior terminations.
cascade:
  cycleMs: 4800
  mode: loop
  trigger: auto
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
controls: { mode: look }
layout: dominant
```

## Scene 5: Long-Range White-Matter Corridors into the Extended System

Even a textbook-normal FFA cannot remind you who someone is or how you feel about them unless its structural code—functioning as a **modality-specific visual lookup key** rather than the memory archive itself—reaches the **Extended System** (Haxby et al. 2000; Gobbini & Haxby 2007) [LO: D]. Two long ventral white-matter highways supply that broadcast:

- **Inferior Longitudinal Fasciculus (ILF):** runs along the ventral occipito-temporal floor from occipital cortex (`V1`/`V2`/`LOC-a`) and `FG2`/`FG4` forward into the **anterior temporal lobe (ATL)**, **entorhinal cortex**, and **amygdala** (`LB Amygdala`).
- **Inferior Fronto-Occipital Fasciculus (IFOF):** travels deeper above the temporal stem from occipital-fusiform cortex straight into **orbitofrontal cortex (OFC)**, **frontal pole (Fp1)**, and ventrolateral prefrontal cortex (`Area 45`).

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

Crucially, **developmental (congenital) prosopagnosia** often shows normal early activation inside OFA and FFA yet measurably reduced structural integrity along right ventral **ILF** and **IFOF** fibers (Thomas et al. 2009) [LO: D, E]. Identity perception fails when perceptual fusiform nodes are disconnected from downstream memory and affective hubs. *(The traveling pulses along these long bundles illustrate typical timing and reciprocal communication rather than measured single-axon direction.)*

---

```atlas-scene
id: emotion-salience-valuation
title: Affective Salience, Gaze Orienting, and Covert Familiarity
visual: atlas
autoLabelProse: true
camera:
  position: [142, -16, -138]
  target: [22, -16, -12]
  transition: { kind: ease, durationMs: 900 }
caption: Right anterior limbic-evaluative hubs—amygdala (LB/SF/CM), anterior insula (Id7/Id8/Id10), OFC/Fp1, and nucleus accumbens (AcbM/AcbL)—supplied via IFOF and ILF.
legend: [region.julich-066, region.julich-062, region.ofc, region.julich-141, region.fp1, tract.ilf, tract.ifof]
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
  - region.julich-101
  - region.julich-062
  - region.julich-149
  - region.julich-150
  - region.ofc
  - region.julich-003
  - region.julich-019
  - region.fp1
  - region.julich-138
  - region.julich-141
hemispheres:
  global: { L: false, R: true }
selection:
  selected: null
  emphasized: [region.julich-066:R, region.julich-062:R, region.ofc:R, region.julich-141:R]
  strength: 0.78
labels:
  - target: region.julich-066:R
    text: Amygdala (LB/SF/CM)
  - target: region.julich-062:R
    text: Anterior Insula (Id7)
  - target: region.ofc:R
    text: OFC (valence)
  - target: region.julich-141:R
    text: AcbL (ventral striatum)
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

- **Amygdala ([[entity:region.julich-066:R|LB]], [[entity:region.julich-065:R|SF]], [[entity:region.julich-101:R|CM]]):** evaluates threat, fear, and social salience while actively driving eye-gaze orienting toward diagnostic eye regions; rare bilateral amygdala calcification (Patient S.M.) abolishes spontaneous eye-region fixation and impairs fear recognition unless instructed to look at the eyes (Adolphs et al. 2005).
- **Anterior insula ([[entity:region.julich-062:R|Id7]], [[entity:region.julich-149:R|Id8]], [[entity:region.julich-150:R|Id10]]):** lesions encompassing the left anterior insula and adjoining basal ganglia disproportionately disrupt recognition of facial disgust (Calder et al. 2000).
- **Orbitofrontal cortex ([[entity:region.ofc:R|OFC]], [[entity:region.julich-003:R|Fo1]]), frontal pole ([[entity:region.fp1:R|Fp1]]), and nucleus accumbens ([[entity:region.julich-138:R|AcbM]], [[entity:region.julich-141:R|AcbL]]):** track facial attractiveness, positive warmth, social reward, and prefrontal belief appraisal (O'Doherty et al. 2003).

```atlas-cue
id: affect-pathway-storyboard
group: limbic-storyboard
label: Step through limbic affect hubs
caption: Step through each affective stage from amygdala eye-gaze orienting through anterior insula salience to OFC and ventral-striatal valuation.
legend: [region.julich-066, region.julich-062, region.ofc, region.julich-141, region.fp1]
camera:
  position: [138, -12, -138]
  target: [20, -14, -10]
  transition: { kind: ease, durationMs: 600 }
steps:
  - id: amygdala-salience
    label: "1. Amygdala (LB/SF/CM)"
    caption: Laterobasal, superficial, and centromedial amygdala nuclei evaluate threat, fear, and eye-gaze salience.
    camera:
      position: [148, -16, -98]
      target: [22, -18, -14]
      transition: { kind: ease, durationMs: 600 }
    selection:
      selected: null
      emphasized: [region.julich-066:R, region.julich-065:R, region.julich-101:R]
      strength: 0.88
    labels:
      - target: region.julich-066:R
        text: LB Amygdala
      - target: region.julich-065:R
        text: SF Amygdala
      - target: region.julich-101:R
        text: CM Amygdala
  - id: anterior-insula-disgust
    label: "2. Anterior Insula (Id7)"
    caption: Area Id7 and adjoining anterior insular cortex support interoceptive salience and facial disgust processing alongside basal ganglia.
    camera:
      position: [136, 4, -104]
      target: [28, -4, -36]
      transition: { kind: ease, durationMs: 600 }
    selection:
      selected: null
      emphasized: [region.julich-062:R, region.julich-149:R, region.julich-150:R]
      strength: 0.88
    labels:
      - target: region.julich-062:R
        text: Area Id7 (Insula)
      - target: region.julich-149:R
        text: Area Id8 (Insula)
      - target: region.julich-150:R
        text: Area Id10 (Insula)
  - id: ofc-striatum-reward
    label: "3. OFC, Fp1 & AcbL"
    caption: Orbitofrontal cortex, frontal pole, and lateral nucleus accumbens (AcbL) encode social reward, warmth, and belief appraisal.
    camera:
      position: [128, -10, -148]
      target: [18, -12, -48]
      transition: { kind: ease, durationMs: 600 }
    selection:
      selected: null
      emphasized: [region.ofc:R, region.julich-003:R, region.fp1:R, region.julich-141:R, region.julich-138:R]
      strength: 0.88
    labels:
      - target: region.ofc:R
        text: OFC (Area Fo4)
      - target: region.fp1:R
        text: Frontal Pole (Fp1)
      - target: region.julich-141:R
        text: AcbL (ventral striatum)
```

```atlas-cue
id: capgras-dissociation-spotlight
group: limbic-storyboard
label: Compare Patient A vs. Patient B
caption: Spared limbic routes preserve skin conductance in Patient A's prosopagnosia; lost autonomic warmth plus frontal appraisal failure yields Patient B's Capgras delusion.
legend: [region.fg4, region.julich-066, region.ofc, region.fp1, tract.ifof]
camera:
  position: [132, -8, -142]
  target: [20, -14, -8]
  transition: { kind: ease, durationMs: 650 }
steps:
  - id: covert-recognition
    label: "Patient A: Covert link"
    caption: In prosopagnosia, ventral injury impairs conscious recognition while spared limbic routes to amygdala preserve autonomic skin conductance.
    selection:
      selected: null
      emphasized: [region.julich-066:R, tract.ilf:R]
      secondary: [region.fg4:R]
      strength: 0.86
    labels:
      - target: region.julich-066:R
        text: Spared limbic warmth
      - target: region.fg4:R
        text: Impaired overt route
  - id: capgras-two-factor
    label: "Patient B: Capgras"
    caption: Disrupted autonomic familiarity combined with compromised right-frontal belief appraisal (OFC / Fp1) yields the impostor belief.
    selection:
      selected: null
      emphasized: [region.ofc:R, region.fp1:R, tract.ifof:R]
      secondary: [region.julich-066:R]
      strength: 0.86
    labels:
      - target: region.julich-066:R
        text: Missing autonomic link
      - target: tract.ifof:R
        text: Right IFOF bridge
      - target: region.fp1:R
        text: Right Fp1 appraisal
```

These parallel routes directly explain **Patient A** and **Patient B** from our opening prediction [LO: E]:
- **Covert recognition in prosopagnosia (Patient A):** Even when bilateral or right occipitotemporal damage (commonly from posterior cerebral artery stroke or structural injury) prevents conscious identity matching, preserved subcortical and spared ventral-limbic projections to amygdala can still evoke elevated skin-conductance responses to familiar faces (Tranel & Damasio 1985).
- **Capgras delusion (Patient B):** Disconnecting overt fusiform recognition from autonomic familiarity produces an uncanny percept—*someone who looks identical to my spouse yet evokes zero emotional warmth* (Ellis & Young 1990). Under Coltheart (2007)'s **two-factor model**, losing autonomic resonance supplies the anomalous experience ("a stranger feels wrong"), while compromised right-frontal belief evaluation (`OFC` / `Fp1`) fails to reject the impostor hypothesis.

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
autoLabelProse: true
camera:
  position: [-168, 22, -108]
  target: [-20, -14, -4]
  transition: { kind: ease, durationMs: 900 }
caption: Left medial and anterior temporal memory network—ILF bridging LOC-a/FG2/FG4 to the schematic ATL face locus, entorhinal cortex, hippocampus (CA1–CA3, DG, Subiculum), and amygdala.
legend: [region.fg4, tract.ilf, region.julich-025, region.julich-027, region.julich-067, region.julich-026]
show:
  - layer.cortex
  - region.loa
  - region.fg2
  - region.fg4
  - tract.ilf
  - region.julich-135
  - region.julich-025
  - region.julich-067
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
  emphasized: [tract.ilf:L, region.julich-025:L, region.julich-027:L, region.julich-067:L]
  strength: 0.74
labels:
  - target: atl-face-patch
    text: ATL face patch (approx.)
  - target: region.julich-025:L
    text: Entorhinal Cortex (L)
  - target: region.julich-027:L
    text: CA1 Hippocampus (L)
  - target: region.julich-067:L
    text: Subiculum (L)
markers:
  - id: atl-face-patch
    kind: locus
    label: Anterior temporal face patch (approx.)
    mni: [-36, 4, -36]
    radiusMm: 9
    note: Schematic anterior temporal locus adjacent to entorhinal and polar temporal cortex.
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

Recognizing someone in real life means recovering *who* they are—their occupation, personality, shared history, and last conversation [LO: D]. Notice why losing visual recognition in prosopagnosia does **not** erase those stored memories. In Bruce & Young (1986) and interactive-activation accounts (Burton, Bruce & Johnston 1990), a face acts strictly like a **modality-specific visual lookup hash (index key)** pointing into a **supramodal person identity node (PIN)**—the convergence hub where sight, voice, name, and biographical knowledge meet:

- In **apperceptive prosopagnosia** ([[entity:region.fg2:L|FG2]]/[[entity:region.fg4:L|FG4]] structural damage), the visual system fails to compute an invariant facial lookup key from incoming features.
- In **associative prosopagnosia** ([[entity:tract.ilf:L|ILF]] or right-ATL disconnection), the visual perceptual key is computed normally, yet its query fails to trigger the downstream PIN.
- In **both** syndromes, the stored biographical record remains intact inside supramodal temporal and MTL memory: hearing that person's **voice** or reading their **name** enters the exact same PIN via an auditory or lexical key and unlocks every memory at once. By contrast, **bilateral anterior temporal degeneration** (such as semantic dementia; Gainotti 2007) erodes the underlying supramodal person store itself, sparing neither faces, voices, nor names.

```atlas-cue
id: atl-concept-neurons
label: Focus ATL semantics vs. MTL concept cells
caption: Left ventral ATL builds semantic person-identity abstractions while entorhinal-hippocampal concept cells bind faces to episodic events.
legend: [region.fg4, region.julich-025, region.julich-027, region.julich-067, region.julich-026]
camera:
  position: [-142, 14, -76]
  target: [-26, -18, 4]
  transition: { kind: ease, durationMs: 650 }
selection:
  selected: null
  emphasized: [region.julich-025:L, region.julich-027:L, region.julich-067:L, region.julich-026:L]
  strength: 0.85
labels:
  - target: atl-face-patch
    text: ATL Person Semantics
  - target: region.julich-025:L
    text: Entorhinal Gateway
  - target: region.julich-027:L
    text: Hippocampus CA1
  - target: region.julich-026:L
    text: Dentate Gyrus (DG)
```

1. **Anterior temporal lobe (ATL) & person semantics:** [[entity:tract.ilf:L|ILF]] fibers sweep from `LOC-a`/[[entity:region.fg2:L|FG2]]/[[entity:region.fg4:L|FG4]] into ventral anterior temporal cortex—home to a **viewpoint-invariant anterior temporal face patch**, shown schematically at the anterior pole (Collins & Olson 2014). Here the visual facial key joins voice and lexical keys inside supramodal PIN circuits around **250–400 ms**—the window indexed by the **N250**, a later negative-going EEG familiarity component (Schweinberger et al. 2002)—to unlock stable semantic facts regardless of viewing angle.
2. **Medial temporal lobe (MTL) & episodic concept cells:** Adjacent [[entity:region.julich-025:L|entorhinal cortex]], [[entity:region.julich-067:L|subiculum]], [[entity:region.julich-027:L|CA1]]–[[entity:region.julich-023:L|CA2]]–[[entity:region.julich-024:L|CA3]], and [[entity:region.julich-026:L|dentate gyrus]] connect that accessed person identity to when and where you last met, alongside the [[entity:region.julich-066:L|amygdala]]. Single-unit microelectrode recordings in human epilepsy patients uncovered sparse, invariant **concept cells** (~300+ ms) across hippocampus, entorhinal cortex, and amygdala firing selectively to specific familiar individuals whether presented as photographs or written and spoken names (Quiroga et al. 2005, 2009) [LO: D].

---

```atlas-scene
id: person-knowledge-naming-social
title: Person Knowledge, Proper-Name Retrieval, and Social Inference
visual: atlas
autoLabelProse: true
camera:
  position: [-168, 38, -128]
  target: [-8, 2, 0]
  transition: { kind: ease, durationMs: 900 }
caption: Bilateral view emphasizing left-hemisphere familiar-person and lexical hubs (p32, 7M, PGa, TPJ, Broca 44, Area 45, Arcuate) over dimmed right-hemisphere homologs.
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
  global: { L: true, R: true }
selection:
  selected: null
  emphasized: [region.julich-020:L, region.julich-060:L, region.pga:L, region.julich-013:L]
  secondary: [region.pga:R, region.julich-013:R]
  strength: 0.74
labels:
  - target: region.julich-020:L
    text: mPFC / p32 (traits)
  - target: region.julich-060:L
    text: Precuneus 7M (familiar)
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
    note: Schematic left anterior temporal pole linking person semantics to frontal lexical retrieval.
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

- **Medial precuneus ([[entity:region.julich-060:L|Area 7M]])** and neighboring posterior cingulate and retrosplenial cortex react strongly to personal familiarity and autobiographical retrieval.
- **Medial prefrontal & anterior cingulate cortex ([[entity:region.julich-020:L|p32]], [[entity:region.julich-019:L|s32]], [[entity:region.julich-070:L|Fp2]])** alongside **[[entity:region.julich-013:L|TPJ]]** and **angular gyrus ([[entity:region.pga:L|PGa]])** encode personality traits, social relationships, and mentalizing (*"What is their intent right now?"*).

```atlas-cue
id: left-lexical-naming
label: Focus L > R lexical name retrieval
caption: Left-lateralized inferior frontal cortex (Broca 44, Area 45), DLPFC, and Arcuate/IFOF retrieve arbitrary proper names—resolving Patient C's anomia.
legend: [region.broca, region.julich-001, region.dlpfc, tract.af, tract.ifof]
camera:
  position: [-164, 34, -104]
  target: [-32, 8, -14]
  transition: { kind: ease, durationMs: 650 }
selection:
  selected: null
  emphasized: [region.broca:L, region.julich-001:L, region.dlpfc:L, tract.af:L, tract.ifof:L]
  secondary: [region.broca:R, region.julich-001:R, tract.af:R]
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

Yet **biographical knowledge and phonological name retrieval are separable**—precisely **Patient C**'s puzzle! Unlike semantic descriptions ("teacher, tall, lives downtown"), proper names are arbitrary labels lacking descriptive overlap. Retrieving a name engages left-lateralized temporal and frontotemporal lexical pathways—connecting left anterior/ventral temporal identity via [[entity:tract.af:L|Arcuate]] and [[entity:tract.ifof:L|IFOF]] into [[entity:region.broca:L|Broca 44]], [[entity:region.julich-001:L|Area 45]], and [[entity:region.dlpfc:L|DLPFC]] search control [LO: E]. Left anterior temporal or frontotemporal damage produces **proper-name anomia**: preserved facial recognition and rich biography paired with an empty tip-of-the-tongue gap (Damasio et al. 1996; Gainotti 2007).

```atlas-callout
kind: transfer
title: "Clinical lateralization: Right vs. Left temporal loss"
objectives: [D, E]
prompt: Why does **right** anterior temporal damage typically cause associative prosopagnosia ("I don't know who that face belongs to"), whereas **left** temporal/IFG damage disproportionately produces proper-name anomia?
answer: |
  Visual familiarity and nonverbal person-identity templates rely heavily on right-hemisphere occipito-temporal and anterior temporal networks (`FG4:R → ILF:R → ATL:R`). Linking a recognized person's conceptual identity to an arbitrary spoken proper noun shifts weight into left-hemisphere language/lexical retrieval circuits (`ATL:L → Arcuate/IFOF:L → Area 45/Broca 44:L`) [LO: D, E].
```

---

```atlas-scene
id: synthesis-network
title: Complete Hierarchy and Clinical Breakdown Signatures
visual: atlas
camera:
  position: [232, -24, -104]
  target: [8, -14, -8]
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
  secondary: [region.fg4:L, region.broca:L, region.julich-001:L]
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
    note: Schematic clinical locus over right FG2/FG4 representing apperceptive prosopagnosia.
  - id: lesion-amygdala-r
    kind: lesion
    label: Amygdala salience locus
    mni: [25, -3, -24]
    radiusMm: 7
    note: Schematic amygdala locus representing impaired spontaneous eye-gaze orienting and arousal.
  - id: lesion-ventral-limbic
    kind: lesion
    label: Right ventral-limbic tract disconnection
    mni: [38, -24, -18]
    radiusMm: 8
    note: Schematic white-matter corridor locus along right ILF/IFOF representing associative disconnection.
cascade:
  cycleMs: 6000
  mode: loop
  trigger: auto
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
    - label: mPFC, Precuneus & Left IFG naming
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

1. **Retinotopic Decomposition (`Scene 1–2`):** Chiasmatic sorting splits the fixated face by hemifield (V1), separating coarse LSF emotional scaffolds from HSF borders and Gabor contours (~50–70 ms) before OFA (`LOC-a`, ~60–100 ms) and VOF partition ventral vs. dynamic processing [LO: A, B].
2. **Core Perceptual Specialization (`Scene 3–4`):** Lateral to the MFS, right-biased FG2 and FG4 compute the invariant holistic visual key (~130–200 ms), while lateral pSTS/`STS1`/`STS2` track changeable expression and gaze cues [LO: C].
3. **Extended Affect, Memory & Naming (`Scene 5–8`):** Long tracts (ILF, IFOF, Arcuate) route that visual key to amygdala/OFC affective warmth, unlock intact supramodal PIN biographies in ATL/MTL (~250–400 ms, alongside preserved voice/name keys), engage mPFC/`7M` person evaluation, and feed left `Area 45`/`Broca 44` proper-name retrieval (~400–600 ms) [LO: D].

Real clinical strokes, trauma, or neurodegeneration rarely respect neat cytoarchitectonic borders; the three schematic markers below simply isolate the canonical ventral, white-matter, and limbic mechanisms contrasted in this lesson.

```atlas-cue
id: compare-clinical-loci
label: Compare schematic clinical lesion loci in 3D
caption: Schematic fusiform, right ILF disconnection segment, and amygdala/prefrontal loci contrast distinct clinical face syndromes.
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
streamlineHighlights:
  - id: ilf-r-disconnect
    target: tract.ilf:R
    centerMni: [40, -24, -11]
    radiusMm: 15
    color: "#ff6b6b"
    kind: disconnection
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
  1. **Apperceptive prosopagnosia** (structural damage affecting right FG2/FG4 impairs formation of an invariant visual lookup key; auditory keys remain intact) [LO: C, E].
  2. **Associative / amnestic prosopagnosia** (right ventral ILF / anterior temporal disconnection severs an intact visual key from the intact supramodal PIN archive, while spared voice/name keys and covert limbic routes still respond—**Patient A**) [LO: D, E].
  3. **Capgras delusion** (visuo-limbic disconnection removing affective warmth plus impaired right-frontal belief evaluation—**Patient B**) [LO: E].
  4. **Proper-name anomia** (left anterior temporal or frontotemporal lexical disruption across Arcuate/IFOF and Area 45/Broca 44—**Patient C**) [LO: E].
```
