---
id: retina-to-v1
title: "Early Vision: Retina to the Cortical Streams"
schema: 2
entryScene: orientation
summary: Trace how light is optically inverted, encoded by retinal circuits, sorted by visual hemifield across the chiasm and LGN, and transformed through V1 into interacting dorsal and ventral streams.
entityNotes:
  - entity: landmark.optic-chiasm
    note: Midline junction where nasal-retinal axons cross to the opposite hemisphere while temporal axons stay uncrossed, regrouping vision by hemifield rather than by eye; central compression causes bitemporal hemianopia.
  - entity: region.lgn
    note: Six-layer thalamic relay keeping left-eye and right-eye inputs segregated across parallel magnocellular, parvocellular, and koniocellular channels while gating transmission via V1 feedback.
  - entity: pathway.optic-radiation
    note: Fan of LGN-to-V1 axons splitting upper visual-field fibres anteriorly through temporal Meyer's loop and lower visual-field fibres directly through parietal white matter.
  - entity: region.v1
    note: Calcarine primary visual cortex preserving an inverted, foveally magnified contralateral visual map while transforming circular LGN inputs into local orientation and binocular-disparity detectors.
  - entity: region.mt
    note: Motion-selective dorsal hub receiving fast visual motion and optic-flow inputs to help guide eye movements, spatial tracking, and reaching.
  - entity: region.fg4
    note: Lateral fusiform territory within the ventral visual stream, participating in distributed occipitotemporal object-perception networks rather than acting as a single isolated module.
objectives:
  - id: A
    text: Explain how optical inversion, photoreceptor topography, and center-surround retinal circuits convert light into parallel contrast-coded neural signals.
  - id: B
    text: Trace either visual hemifield from both retinas through partial chiasmatic decussation, the LGN, and the optic radiation to contralateral V1.
  - id: C
    text: Relate V1 retinotopy, foveal cortical magnification, and local orientation selectivity to how visual space is reorganized in cortex.
  - id: D
    text: Contrast the overlapping computational biases of the dorsal (vision for action) and ventral (vision for perception) extrastriate networks without treating them as isolated streams.
  - id: E
    text: Predict visual-field defects from lesions at optic nerve, chiasm, optic tract, and Meyer's loop while separating biological claims from schematic and illustrative models.
glossary:
  use: [lgn, v1, optic-radiation]
  terms:
    - id: photoreceptors
      term: photoreceptors
      aliases: [photoreceptor, rods and cones]
      definition: Specialized retinal sensory neurons (rods for dim-light sensitivity and cones for central daylight acuity and color opponency) that transduce absorbed photons into graded electrical changes.
    - id: fovea
      term: fovea
      aliases: [fovea centralis]
      definition: Central retinal pit near 0° eccentricity densely packed with cones and cleared of overlying inner retinal layers to support peak spatial acuity at fixation.
    - id: optic-disc
      term: optic disc
      aliases: [blind spot]
      definition: Nasal retinal exit zone roughly 15° from the fovea where retinal ganglion-cell axons leave the eye to form the optic nerve, creating a physiological blind spot devoid of photoreceptors.
    - id: receptive-field
      term: receptive field
      aliases: [center-surround receptive field, receptive fields]
      definition: Specific region of visual space within which light alters a neuron's firing; many retinal ganglion cells compare a center disk against an opposing surround ring.
    - id: optic-chiasm
      term: optic chiasm
      aliases: [chiasm]
      definition: Midline junction below the brain where nasal-retinal axons cross to the opposite hemisphere while temporal-retinal axons remain on the same side.
    - id: magnocellular
      term: magnocellular
      aliases: [M pathway, magnocellular pathway]
      definition: Retinogeniculate channel projecting via LGN layers 1–2 with larger receptive fields and high sensitivity to rapid luminance change, flicker, and low contrast.
    - id: parvocellular
      term: parvocellular
      aliases: [P pathway, parvocellular pathway]
      definition: Retinogeniculate channel projecting via LGN layers 3–6 with finer spatial resolution, sustained responses, and red-green color opponency.
    - id: meyers-loop
      term: Meyer's loop
      aliases: [temporal loop]
      definition: Anterior sweep of inferior-retinal optic-radiation fibres into the temporal lobe carrying upper visual-field signals before turning posteriorly toward the lower calcarine bank of V1.
    - id: retinotopy
      term: retinotopy
      aliases: [retinotopic map, retinotopic]
      definition: Systematic spatial mapping preserving neighborhood relationships from the retina through the LGN and optic radiation onto V1 and extrastriate cortex.
    - id: cortical-magnification
      term: cortical magnification
      aliases: [foveal magnification]
      definition: Disproportionately large cortical surface area devoted per degree of central foveal vision compared with the far visual periphery.
visuals:
  - id: eye-optics-layers
    type: image
    asset: lessons/retina-to-v1/eye-optics-and-retinal-layers.svg
    alt: Horizontal left-eye optical cross-section showing left visual field rays (coral) focusing on nasal retina and right visual field rays (violet) focusing on temporal retina, paired with an enlarged inverted retinal stack from photoreceptors through bipolar and horizontal cells to ganglion-cell axons.
    caption: Eye optics, hemiretinal inversion, and inverted retinal microcircuit (Wässle 2004; Masland 2012)
    credit: Brain Atlas contributors (schematic diagram summarizing Wässle 2004; Masland 2012)
    aspectRatio: 1.724
  - id: receptor-lgn-channels
    type: image
    asset: lessons/retina-to-v1/retinal-photoreceptor-and-lgn-channels.svg
    alt: Dual plate comparing human retinal cone peak at the fovea and rod ring with the zero-photoreceptor optic disc blind spot (left) against the six-layer LGN segregating contralateral nasal and ipsilateral temporal inputs across M, P, and K channels with V1 feedback (right).
    caption: Photoreceptor eccentricity topography and six-layer LGN channel segregation (Curcio et al. 1990; Nassi & Callaway 2009)
    credit: Brain Atlas contributors (schematic diagram after Curcio et al. 1990; Nassi & Callaway 2009; Sherman & Koch 1986)
    aspectRatio: 1.724
  - id: v1-retinotopy-plate
    type: image
    asset: lessons/retina-to-v1/v1-retinotopy-magnification.svg
    alt: Contralateral visual hemifield dartboard split into upper amber and lower cyan quadrants mapped onto flattened V1 calcarine cortex showing disproportionate posterior foveal cortical magnification and local orientation-tuning badges.
    caption: Calcarine V1 retinotopic mapping, cortical magnification, and orientation selectivity (Benson et al. 2012; Hubel & Wiesel 1962)
    credit: Brain Atlas contributors (schematic diagram after Benson et al. 2012; Hubel & Wiesel 1962)
    aspectRatio: 1.724
  - id: early-vision-circuit
    type: image
    asset: lessons/retina-to-v1/early-vision-architecture.svg
    alt: Recurrent systems diagram from eye and retina through chiasm and LGN (~30-50 ms) to V1 and V2/V3 (~50-80 ms), bridging via VOF into interacting dorsal (~65-115 ms, vision for action) and ventral (~85-130 ms, vision for perception) networks.
    caption: Early vision recurrent hierarchy, approximate onset windows, and interacting streams (Felleman & Van Essen 1991; Schmolesky et al. 1998)
    credit: Brain Atlas contributors (conceptual circuit schematic after Felleman & Van Essen 1991; Schmolesky et al. 1998; Foxe & Simpson 2002)
    aspectRatio: 1.724
---

# Early Vision: Retina to the Cortical Streams

Early vision is not a camera streaming an unprocessed photograph into the brain. At every stage—starting inside the eye before an action potential ever leaves the orbit—neural circuits invert optics, compress raw luminance into local contrast, sort visual space by hemifield, and transform what survives into specialized cortical descriptions.

```atlas-callout
kind: predict
title: Predict before you begin
objectives: [B, E]
prompt: |
  A patient loses the **left half of visual space in both eyes**, while central acuity on the preserved right side remains intact.

  1. Is the damaged site more likely located **before** or **after** the optic chiasm?
  2. On which side of the brain (`left` or `right`) does the lesion lie, and why does damage to one eye alone never produce this exact pattern?
```

The core pathway follows **retina → optic nerve → optic chiasm → optic tract → LGN → optic radiation → V1 → V2/V3**, before branching into interacting dorsal and ventral networks. Keep your own left and right separate from the patient's left and right, and remember that the cornea and lens invert light across both horizontal and vertical axes.

> **Reading the contours:** Pale short-range tractography contours supply local geometric context rather than measured biological connections. Historical selection used whole-volume GM/WM maps without a cerebral-only exclusion and does not certify superficial white matter or U-fibre identity; **Model & sources** documents these boundaries for every scene.

```atlas-scene
id: orientation
title: Organize the early visual system
visual: atlas
camera:
  position: [152, 54, -142]
  target: [0, -6, 0]
  transition: { kind: ease, durationMs: 900 }
caption: Bilateral early visual pathway from translucent eyes and optic chiasm through LGN and optic radiation to V1, V2, and V3.
legend: off
show:
  - layer.cortex
  - layer.swm
  - pathway.anterior
  - pathway.optic-radiation
  - region.lgn
  - region.v1
  - region.v2
  - region.v3v
  - region.v3d
fibreFilter:
  preset: null
  mode: touches-any
  setA: [region.v1, region.v2, region.v3d, region.v3v]
  setB: []
fidelity:
  - fidelity.cortex
  - fidelity.julich-regions
  - fidelity.anterior-pathway
  - fidelity.optic-radiation
  - fidelity.superficial-white-matter
turntable:
  speedDegPerSec: 3.5
cutaway: 0
tissueOpacity: 0.13
playback:
  playing: true
  speed: 70
  settled: false
selection:
  selected: null
  emphasized: [layer.swm, pathway.anterior, pathway.optic-radiation, region.lgn, region.v1, region.v2, region.v3v, region.v3d]
  strength: 0.5
controls:
  mode: look
layout: dominant
```

---

```atlas-scene
id: eye-and-retina
title: Optics, Photoreceptors, and the Retinal Circuit
visual: atlas
camera:
  position: [54, 18, -158]
  target: [0, -34, -68]
  transition: { kind: ease, durationMs: 900 }
caption: Translucent anterior eye globes showing cornea, iris, lens, golden foveal pit, nasal optic disc, and hemifield-coded inner retinas under optical rays.
legend: [pathway.anterior]
show: [layer.cortex, pathway.anterior]
fidelity: [fidelity.cortex, fidelity.anterior-pathway, fidelity.lesson-demos]
cutaway: 0
tissueOpacity: 0.08
playback:
  playing: true
  speed: 60
  settled: false
selection:
  selected: null
  emphasized: [pathway.anterior]
  subparts: [anterior.optics, anterior.retina]
  strength: 0.85
labels:
  - target: landmark.eye-left
    text: Left eye (cornea & retina)
  - target: landmark.eye-right
    text: Right eye (fovea & disc)
controls:
  mode: look
layout: dominant
```

## Scene 1: Optics, Photoreceptors, and the Retinal Circuit

Light entering each eye is bent by the **cornea**, restricted by the **iris** pupil, and focused by the **lens** onto the curved posterior **retina** [LO: A]. Because light rays cross at the lens nodal point, the retinal image is **inverted both horizontally and vertically**: objects in the left visual field fall on the right (medial/**nasal**) retina of the left eye and the right (lateral/**temporal**) retina of the right eye, while upper visual space projects onto the inferior retina.

![Horizontal left-eye optical cross-section showing left visual field rays (coral) focusing on nasal retina and right visual field rays (violet) focusing on temporal retina, paired with an enlarged inverted retinal stack from photoreceptors through bipolar and horizontal cells to ganglion-cell axons.](asset:lessons/retina-to-v1/eye-optics-and-retinal-layers.svg)

```atlas-cue
id: retinal-optics-inversion
label: Trace left-visual-field optical inversion
caption: Coral rays from the left visual field cross through each lens to strike the left eye's nasal hemiretina and the right eye's temporal hemiretina.
legend: [pathway.anterior]
camera:
  position: [48, 42, -176]
  target: [-4, -30, -76]
  transition: { kind: ease, durationMs: 700 }
selection:
  selected: null
  emphasized: [pathway.anterior]
  subparts: [anterior.optics, anterior.left-hemifield]
  strength: 0.9
labels:
  - target: landmark.eye-left
    text: Left nasal retina (LVF)
  - target: landmark.eye-right
    text: Right temporal retina (LVF)
```

Human retina is also built inside-out: photons pass through transparent inner neurons to reach outer **photoreceptors** backed by the light-absorbing retinal pigment epithelium (Wässle 2004; Masland 2012) [LO: A]. Two receptor classes divide labor across retinal eccentricity (Curcio et al. 1990):
- **Cones** peak sharply inside the tiny central **fovea** (~0° eccentricity), where overlying ganglion and bipolar cell bodies part aside so fine daylight detail and color opponency suffer minimal optical scatter.
- **Rods** dominate the surrounding parafoveal and peripheral retina (~15–20° eccentricity), pooling across larger circuits for extreme dim-light sensitivity at the cost of spatial acuity.

```atlas-cue
id: fovea-to-optic-disc
label: Focus foveal pit, RNFL convergence, and optic disc
caption: Golden foveal targets mark central high-acuity cones, while retinal nerve-fibre arcs converge nasally into each pale optic disc exit.
legend: [pathway.anterior]
camera:
  position: [-52, 8, -138]
  target: [-26, -34, -60]
  transition: { kind: ease, durationMs: 700 }
selection:
  selected: null
  emphasized: [pathway.anterior]
  subparts: [anterior.retina]
  strength: 0.9
labels:
  - target: landmark.eye-left
    text: Fovea (gold) & optic disc
```

Inside the retinal circuit, photoreceptors hyperpolarize to light and pass graded signals through **bipolar**, **horizontal**, and **amacrine cells** to **retinal ganglion cells** (`RGCs`), whose axons sweep across the inner retinal surface and bundle out through the **optic disc** [LO: A]. Because photoreceptors cannot occupy that axonal exit hole (~15° nasal), each eye carries a natural physiological blind spot that the brain routinely fills in from context.

Crucially, `RGCs` do not report raw brightness like camera pixels. Horizontal lateral inhibition builds an antagonistic **receptive field** with a central disk and opposing surround ring (Kuffler 1953) [LO: A]. Test how an ON-center or OFF-center ganglion cell responds to spot size, uniform illumination, and luminance edges below:

```atlas-demo
kind: receptive-field
title: Interactive Center-Surround Retinal Ganglion Cell Explorer
defaultCellType: on-center
prompt: "Adjust stimulus size or switch to a luminance edge while toggling **ON-center** versus **OFF-center** polarity to compare firing rate and qualitative spike bursts [LO: A]."
caption: Center-surround antagonism cancels uniform illumination while amplifying local luminance borders (after Kuffler 1953).
```

```atlas-callout
kind: boundary
title: Boundary on the schematic 3D eye model
objectives: [E]
prompt: Why are the 3D globes, optical rays, and retinal layers classified as schematic teaching geometry rather than patient orbital anatomy?
answer: |
  The eye globes, cornea domes, lenses, split hemiretinas, golden foveal markers, nasal optic discs, retinal fibre arcs, and optical ray segments are hand-authored in MNI RAS millimetres (`fidelity.anterior-pathway`) to reveal optical inversion and nasal/temporal exits without fitting to individual orbital MRI scans or resolving cellular receptor layers.
```

---

```atlas-scene
id: nasal-crossing
title: Partial Crossing at the Optic Chiasm
visual: atlas
camera:
  position: [22, 48, -156]
  target: [0, -24, -42]
  transition: { kind: ease, durationMs: 900 }
caption: Bilateral optic nerves converging at the translucent optic chiasm and regrouping by visual hemifield into left and right optic tracts toward LGN.
legend: [pathway.anterior, region.lgn]
show: [layer.cortex, pathway.anterior, region.lgn]
fidelity: [fidelity.cortex, fidelity.anterior-pathway, fidelity.julich-regions]
cutaway: 0
tissueOpacity: 0.08
playback:
  playing: true
  speed: 60
  settled: false
selection:
  selected: pathway.anterior
  emphasized: [pathway.anterior, region.lgn]
  strength: 0.85
labels:
  - target: landmark.eye-left
    text: Left eye & nerve
  - target: landmark.optic-chiasm
    text: Optic chiasm
  - target: region.lgn:R
    text: Right LGN
controls:
  mode: look
layout: dominant
```

## Scene 2: Partial Crossing at the Optic Chiasm

At the midline **optic chiasm**, the visual system executes its foundational anatomical sort: **nasal-retinal axons cross to the opposite hemisphere, whereas temporal-retinal axons remain uncrossed on the same side** (Jeffery 2001) [LO: B]. Because optical inversion already placed each hemifield on opposite retinal halves of the two eyes, partial decussation regroups signals by **visual hemifield** rather than by eye.

```atlas-cue
id: left-hemifield-sort
label: Trace left visual hemifield into Right LGN
caption: Optical rays from the left visual field (coral) strike left nasal and right temporal retinas, uniting at Right LGN.
legend: [pathway.anterior, region.lgn]
camera:
  position: [38, 46, -172]
  target: [4, -22, -40]
  transition: { kind: ease, durationMs: 700 }
selection:
  selected: null
  emphasized: [pathway.anterior, region.lgn:R]
  subparts: [anterior.optics, anterior.left-hemifield]
  strength: 0.9
labels:
  - target: landmark.optic-chiasm
    text: Left nasal crosses (LVF)
  - target: region.lgn:R
    text: Right LGN (LVF)
```

Follow either side of visual space through the chiasm [LO: B]:
- The **left visual hemifield** falls on the **nasal retina** of the left eye (crossing at the chiasm) and the **temporal retina** of the right eye (staying uncrossed). Both streams therefore unite inside the **right optic tract** bound for the right `LGN`.
- The **right visual hemifield** falls on the **nasal retina** of the right eye (crossing) and the **temporal retina** of the left eye (uncrossed), uniting inside the **left optic tract** toward the left `LGN`.

```atlas-cue
id: crossing-vs-uncrossed
label: Isolate crossing nasal vs. uncrossed temporal axons
caption: Only nasal-retinal strands cross the midline inside the optic chiasm; temporal strands course laterally without crossing.
legend: [pathway.anterior, region.lgn]
camera:
  position: [14, 58, -126]
  target: [0, -16, -24]
  transition: { kind: ease, durationMs: 700 }
selection:
  selected: null
  emphasized: [pathway.anterior]
  subparts: [anterior.crossing]
  strength: 0.9
labels:
  - target: landmark.optic-chiasm
    text: Crossed nasal axons
  - target: region.lgn:L
    text: Left LGN
  - target: region.lgn:R
    text: Right LGN
```

This single midline rule explains why pre-chiasmal and post-chiasmal injuries produce sharply different deficits: each **optic nerve** carries one entire eye (both hemifields), whereas each **optic tract** carries one contralateral visual hemifield sampled from both eyes [LO: B, E].

```atlas-callout
kind: check
title: Check your anatomical model before continuing
objectives: [B, E]
prompt: Why does severing one optic nerve abolish vision in only one eye, whereas damaging one optic tract removes half of visual space across both eyes?
answer: |
  Prior to the **optic chiasm**, nasal and temporal axons from the same eye still travel together inside one optic nerve. Once nasal axons cross at the chiasm, each optic tract holds nasal axons from the opposite eye paired with temporal axons from the same eye—both looking at the same contralateral visual hemifield [LO: B, E].
```

---

```atlas-scene
id: lgn-relay
title: The LGN Organizes Channels and Regulates Transmission
visual: atlas
camera:
  position: [-68, 26, -78]
  target: [-16, -12, 20]
  transition: { kind: ease, durationMs: 900 }
caption: Anterolateral view of bilateral LGN receiving schematic optic tracts and projecting via left/right optic radiations to V1, with 22 LGN-adjacent short-range contours.
legend: [pathway.anterior, region.lgn, pathway.optic-radiation, region.v1, layer.swm]
show: [layer.cortex, layer.swm, pathway.anterior, pathway.optic-radiation, region.lgn, region.v1]
fibreFilter:
  preset: null
  mode: touches-any
  setA: [region.lgn]
  setB: []
fidelity:
  - fidelity.anterior-pathway
  - fidelity.cortex
  - fidelity.julich-regions
  - fidelity.optic-radiation
  - fidelity.superficial-white-matter
cutaway: 0
tissueOpacity: 0.11
playback:
  playing: true
  speed: 70
  settled: false
selection:
  selected: region.lgn
  emphasized: [layer.swm, region.lgn, region.v1, pathway.anterior, pathway.optic-radiation]
  strength: 0.9
labels:
  - target: landmark.optic-chiasm
    text: Optic chiasm
  - target: region.lgn:L
    text: Left LGN (6 layers)
  - target: region.v1:L
    text: Left V1
controls:
  mode: look
layout: dominant
```

## Scene 3: The LGN Organizes Channels and Regulates Transmission

Each lateral geniculate nucleus (`LGN`) represents the **contralateral visual hemifield** using input from both eyes [LO: B]. Neighboring points in visual space stay systematically aligned, yet eye-of-origin signals are not smeared together: contralateral nasal fibres terminate in layers 1, 4, and 6, while ipsilateral temporal fibres terminate in layers 2, 3, and 5 (Nassi & Callaway 2009).

![Dual plate comparing human retinal cone peak at the fovea and rod ring with the zero-photoreceptor optic disc blind spot (left) against the six-layer LGN segregating contralateral nasal and ipsilateral temporal inputs across M, P, and K channels with V1 feedback (right).](asset:lessons/retina-to-v1/retinal-photoreceptor-and-lgn-channels.svg)

Parallel retinal ganglion channels remain largely segregated as they synapse inside the `LGN` (Nassi & Callaway 2009; Hendry & Reid 2000) [LO: A, B]:
- **Magnocellular (`M`) pathways** (ventral layers 1–2) carry transient, fast responses tuned to rapid luminance changes, flicker, and low contrast rather than fine spatial detail.
- **Parvocellular (`P`) pathways** (dorsal layers 3–6) preserve fine spatial acuity, sustained patterns, and red-green color opponency.
- **Koniocellular (`K`) neurons** occupy thinner interlaminar zones between the principal layers; this heterogeneous family includes short-wavelength blue-yellow opponent signals and modulatory projections rather than one uniform color stream.

```atlas-cue
id: lgn-to-v1-timing
label: Step LGN → V1 relay wave (~35 → 55 ms)
caption: Slowed (~10x) illustrative onset wave linking Left LGN (~35 ms) through the optic radiation to Left V1 (~55 ms).
legend: [region.lgn, pathway.optic-radiation, region.v1]
camera:
  position: [-94, 24, -44]
  target: [-20, -10, 26]
  transition: { kind: ease, durationMs: 700 }
fidelity: [fidelity.chronometric-cascade]
cascade:
  cycleMs: 3600
  stages:
    - label: LGN thalamic relay (~35 ms)
      atMs: 35
      targets: [region.lgn:L]
      bridges: [pathway.optic-radiation]
    - label: V1 cortical arrival (~55 ms)
      atMs: 55
      targets: [region.v1:L]
```

Although called a *relay*, the `LGN` is an active gate rather than a passive cable junction: local inhibitory interneurons, thalamic reticular feedback, brainstem arousal inputs, and heavy descending feedback from `V1` continuously regulate which retinal spikes reach cortex (Sherman & Koch 1986) [LO: B].

```atlas-callout
kind: retrieval
title: Retrieval check on chiasmatic sorting
objectives: [B]
prompt: Without scrolling back to scene 2, explain how one LGN receives signals from both eyes while representing only a single visual hemifield.
answer: |
  Nasal retinal ganglion cells from the opposite eye cross at the chiasm and meet uncrossed temporal ganglion cells from the same-side eye. Because optical inversion maps the opposite hemifield onto those exact two hemiretinas, both eyes supply matching hemifield coordinates to segregated layers inside one `LGN` [LO: B].
```

> **Scene boundary:** The `LGN` mesh is a population Jülich-Brain boundary that does not resolve the six cellular layers, parallel `M`/`P`/`K` channels, or cortical feedback synapses. The 22 retained short-range contours touching `region.lgn` supply categorical spatial context rather than measured thalamic connections; right optic radiation remains mirrored from the left, and all dot speeds and cascade timings are illustrative.

---

```atlas-scene
id: optic-radiation
title: The Optic Radiation and Meyer's Loop
visual: atlas
camera:
  position: [-122, 16, 12]
  target: [-22, -8, 38]
  transition: { kind: ease, durationMs: 900 }
caption: Left-hemisphere lateral view showing independently tracked left optic-radiation streamlines sweeping from LGN anteriorly into Meyer's loop and posteriorly into V1.
legend: [region.lgn, pathway.optic-radiation, region.v1]
show: [layer.cortex, pathway.optic-radiation, region.lgn, region.v1]
fidelity: [fidelity.cortex, fidelity.julich-regions, fidelity.optic-radiation, fidelity.lesson-annotations]
hemispheres:
  global: { L: true, R: false }
cutaway: 0
tissueOpacity: 0.12
playback:
  playing: true
  speed: 72
  settled: false
selection:
  selected: pathway.optic-radiation
  emphasized: [pathway.optic-radiation, region.lgn:L, region.v1:L]
  strength: 0.8
labels:
  - target: region.lgn:L
    text: Left LGN
  - target: meyers-loop-locus
    text: Meyer's loop (approx.)
  - target: region.v1:L
    text: Left V1
markers:
  - id: meyers-loop-locus
    kind: locus
    label: Meyer's loop temporal sweep (approx.)
    mni: [-35, -26, -6]
    radiusMm: 8
    note: Schematic locus highlighting the anterior temporal-lobe sweep carrying upper visual-field fibres around the temporal horn.
controls:
  mode: look
layout: dominant
```

## Scene 4: The Optic Radiation and Meyer's Loop

Relay-cell axons exiting the `LGN` pass through the retrolenticular internal capsule and fan out as the **optic radiation** toward `V1` [LO: B]. This white-matter sheet maintains retinotopic order all the way to the calcarine cortex, yet upper-field and lower-field fibres follow distinct anatomical corridors (Maciag et al. 2024):
- Fibres carrying the **upper visual field** (originating from inferior retina) sweep anteriorly and laterally into the temporal lobe as **Meyer's loop** before curving back toward the lower bank of the calcarine sulcus.
- Fibres carrying the **lower visual field** (originating from superior retina) take a shorter, more direct parietal route toward the upper calcarine bank.

```atlas-cue
id: meyers-loop-focus
label: Inspect Meyer's loop anterior temporal sweep
caption: Close-up on the left temporal sweep where inferior-retinal optic-radiation streamlines bend forward before turning toward V1.
legend: [region.lgn, pathway.optic-radiation, region.v1]
camera:
  position: [-106, -6, -18]
  target: [-28, -14, 18]
  transition: { kind: ease, durationMs: 700 }
selection:
  selected: null
  emphasized: [pathway.optic-radiation, region.lgn:L]
  strength: 0.88
labels:
  - target: region.lgn:L
    text: Left LGN
  - target: meyers-loop-locus
    text: Meyer's loop sweep
```

Because **Meyer's loop** passes near the anterior temporal horn—a common target in anterior temporal-lobe resection for refractory epilepsy—individual variability in how far anteriorly those fibres reach carries direct clinical stakes [LO: E].

```atlas-callout
kind: predict
title: "Predict, then check: temporal-lobe optic radiation lesion"
objectives: [B, E]
prompt: Selective damage to **Meyer's loop** inside the **right temporal lobe** interrupts which quarter of visual space, and in which eyes?
answer: |
  It produces a **left superior quadrantanopia** ("pie in the sky") affecting **both eyes**: loss of the upper-left quarter of the visual field [LO: E]. Right post-chiasmal fibres represent the left visual hemifield, and **Meyer's loop** selectively carries its upper quadrant. Real patient lesions vary in anterior extent and boundary sharpness, so partial or asymmetric defects are common.
```

> **Scene boundaries:** The displayed left optic radiation represents population tractography from the HCP-1065 template (`220` streamlines) rather than separated retinotopic lanes or a patient-specific Meyer's loop; elsewhere in the atlas, the right side is mirrored from the left and is hidden here. The glowing `Meyer's loop` locus is a schematic teaching annotation (`fidelity.lesson-annotations`). Moving dots advance along the biologically supported LGN-to-V1 direction, while event rates, bursts, and speeds remain illustrative.

---

```atlas-scene
id: v1-arrival
title: V1 Builds a Magnified Retinotopic Map
visual: atlas
camera:
  position: [98, 38, 108]
  target: [-8, -2, 56]
  transition: { kind: ease, durationMs: 900 }
caption: Left medial-posterior view of Left V1 along the gold calcarine sulcus trace receiving optic-radiation input, alongside 259 short-range and 138 ILF/IFOF contours touching V1.
legend: [region.lgn, pathway.optic-radiation, region.v1, tract.ilf, tract.ifof, layer.swm]
show:
  - layer.cortex
  - layer.swm
  - pathway.optic-radiation
  - region.lgn
  - region.v1
  - tract.ilf
  - tract.ifof
fibreFilter:
  preset: null
  mode: touches-any
  setA: [region.v1]
  setB: []
fidelity:
  - fidelity.association-tracts
  - fidelity.cortex
  - fidelity.julich-regions
  - fidelity.optic-radiation
  - fidelity.superficial-white-matter
  - fidelity.lesson-annotations
  - fidelity.chronometric-cascade
hemispheres:
  global: { L: true, R: false }
cutaway: 0
tissueOpacity: 0.14
playback:
  playing: true
  speed: 70
  settled: false
selection:
  selected: region.v1
  emphasized: [layer.swm, pathway.optic-radiation, region.lgn:L, region.v1:L, tract.ilf:L, tract.ifof:L]
  strength: 0.9
labels:
  - target: pathway.optic-radiation
    text: Optic radiation (L)
  - target: region.v1:L
    text: Left V1 (calcarine)
  - target: calcarine-sulcus-l
    text: Calcarine sulcus (approx.)
markers:
  - id: calcarine-sulcus-l
    kind: sulcus
    label: Left calcarine sulcus (approx.)
    pointsMni: [[-7, -100, -1.5], [-5.5, -90, 0.5], [-7, -80, 4.5], [-9, -70, 5.5], [-12.5, -60, 3]]
    note: Schematic centerline along Left V1 separating upper bank (lower visual field) from lower bank (upper visual field).
cascade:
  cycleMs: 3800
  stages:
    - label: LGN thalamic drive (~35 ms)
      atMs: 35
      targets: [region.lgn:L]
      bridges: [pathway.optic-radiation]
    - label: V1 calcarine arrival (~58 ms)
      atMs: 58
      targets: [region.v1:L]
      bridges: [layer.swm]
controls:
  mode: look
layout: dominant
```

## Scene 5: V1 Builds a Magnified Retinotopic Map

Optic-radiation axons terminate primarily in the middle input layer (layer 4) of primary visual cortex (`V1`), folded around the calcarine sulcus on the medial occipital wall [LO: C]. Each hemisphere's `V1` maps the **contralateral visual hemifield** in systematic **retinotopy** (Benson et al. 2012):
- **Vertical inversion continues:** the **upper calcarine bank** encodes the lower visual field, while the **lower calcarine bank** encodes the upper visual field.
- **Cortical magnification:** central vision near the occipital pole commands a vast cortical territory per degree of visual angle because foveal cones feed densely packed ganglion cells and cortical columns, whereas peripheral eccentricities compress anteriorly along the sulcus.

![Contralateral visual hemifield dartboard split into upper amber and lower cyan quadrants mapped onto flattened V1 calcarine cortex showing disproportionate posterior foveal cortical magnification and local orientation-tuning badges.](asset:lessons/retina-to-v1/v1-retinotopy-magnification.svg)

```atlas-cue
id: v1-local-outputs
label: Bridge V1 into shared V2 and V3 cortex
caption: 109 left short-range contours with one geometric endpoint in V1 and the other in V2, V3v, or V3d frame local early cortical exchange.
legend: [region.v1, region.v2, region.v3v, region.v3d, layer.swm]
showRemove: [pathway.optic-radiation, region.lgn, tract.ilf, tract.ifof]
showAdd: [region.v2, region.v3v, region.v3d]
cascade: null
fibreFilter:
  preset: null
  mode: connects-between
  setA: [region.v1]
  setB: [region.v2, region.v3d, region.v3v]
camera:
  position: [88, 30, 134]
  target: [-10, -2, 66]
  transition: { kind: ease, durationMs: 700 }
selection:
  selected: null
  emphasized: [region.v1:L, region.v2:L, region.v3v:L, region.v3d:L, layer.swm]
  strength: 0.85
labels:
  - target: calcarine-sulcus-l
    text: Calcarine sulcus
  - target: region.v1:L
    text: V1 (calcarine)
  - target: region.v2:L
    text: V2 border
  - target: region.v3d:L
    text: V3d
```

Beyond organizing visual space, `V1` transforms what neural activity signals [LO: C]. Hubel & Wiesel (1962) showed in classic cat physiology—and subsequent primate and human neuroimaging extended—that `V1` simple and complex cells align circular `LGN` inputs to detect **local edge orientation**, **spatial frequency**, **motion direction**, and **binocular disparity** across the two eyes. Local lateral wiring and dense feedback from extrastriate areas then forward these local feature maps into neighboring **`V2`** and **`V3`**.

```atlas-callout
kind: check
title: Reconstruct the early pathway transformations
objectives: [A, B, C]
prompt: Without looking back, trace the route from retina to `V1`, naming at each step **what is preserved** and **what changes** (retina → optic chiasm → LGN → optic radiation → V1).
answer: |
  1. **Retina:** preserves spatial layout across the photoreceptor sheet while converting raw luminance into center-surround contrast and parallel M/P/K channels [LO: A].
  2. **Optic chiasm:** preserves binocular eye-specific fibres without blending them while regrouping axons by contralateral visual hemifield [LO: B].
  3. **LGN:** preserves retinotopic order and eye-segregated layers while actively gating transmission via cortical and brainstem state [LO: B].
  4. **Optic radiation:** preserves topography while splitting upper vs. lower field quadrants through Meyer's loop and parietal routes [LO: B].
  5. **V1:** preserves contralateral retinotopy while magnifying central foveal space and extracting oriented edges, spatial scales, and binocular disparity [LO: C].
```

> **Scene boundaries:** `V1`, `V2`, and `V3` are population Jülich-Brain maximum-probability shells rather than individual fMRI retinotopy, ocular-dominance columns, or orientation pinwheels. The gold calcarine trace is a schematic sulcus annotation (`fidelity.lesson-annotations`), and the `259` short-range and `138` `ILF`/`IFOF` contours touching `V1` (`109` bridging `V1`↔`V2`/`V3`) reflect unordered geometric endpoint proximity rather than validated cortical terminations or travel direction.

---

```atlas-scene
id: extrastriate-branching
title: Extrastriate Cortex Expands Into a Recurrent Network
visual: atlas
camera:
  position: [94, 34, 154]
  target: [-16, 0, 56]
  transition: { kind: ease, durationMs: 900 }
caption: Left extrastriate network bridging V1, V2, V3v/V3d, V4v, V3A, V6, and MT/V5 via 148 short-range and 10 VOF internal contours.
legend: [region.v1, region.v2, region.v3v, region.v3d, region.v4v, region.v3a, region.mt, tract.vof, layer.swm]
show:
  - layer.cortex
  - region.v1
  - region.v2
  - region.v3v
  - region.v3d
  - region.v4v
  - region.v3a
  - region.v6
  - region.mt
  - layer.swm
  - tract.vof
fibreFilter:
  preset: null
  mode: connects-within
  setA: [region.v1, region.v2, region.v3d, region.v3v, region.v4v, region.v3a, region.v6, region.mt]
  setB: []
fidelity:
  - fidelity.cortex
  - fidelity.julich-regions
  - fidelity.association-tracts
  - fidelity.superficial-white-matter
  - fidelity.chronometric-cascade
hemispheres:
  global: { L: true, R: false }
cutaway: 0
tissueOpacity: 0.13
playback:
  playing: true
  speed: 70
  settled: false
selection:
  selected: region.v2
  emphasized: [region.v1:L, region.v2:L, region.v3v:L, region.v3d:L, region.v4v:L, region.v3a:L, region.v6:L, region.mt:L, tract.vof:L]
  strength: 0.8
labels:
  - target: region.v2:L
    text: V2 (contour hub)
  - target: region.v4v:L
    text: V4v (ventral bias)
  - target: region.mt:L
    text: MT / V5 (motion)
  - target: tract.vof:L
    text: VOF bridge
cascade:
  cycleMs: 4200
  stages:
    - label: V1 & V2 early contours (~55 ms)
      atMs: 55
      targets: [region.v1:L, region.v2:L]
      bridges: [layer.swm]
    - label: V3v / V3d & VOF cross-talk (~68 ms)
      atMs: 68
      targets: [region.v3v:L, region.v3d:L]
      bridges: [tract.vof:L, layer.swm]
    - label: MT / V5, V3A & V4v expansion (~88 ms)
      atMs: 88
      targets: [region.mt:L, region.v3a:L, region.v6:L, region.v4v:L]
controls:
  mode: look
layout: dominant
```

## Scene 6: Extrastriate Cortex Expands Into a Recurrent Network

Visual signals do not march through one rigid assembly line [LO: D]. Multiple parallel feedforward pathways project from `V1` and `V2` into extrastriate cortex while dense horizontal and feedback connections return predictions back to earlier areas—forming a distributed **recurrent hierarchy** (Felleman & Van Essen 1991; Schmolesky et al. 1998; Foxe & Simpson 2002).

![Recurrent systems diagram from eye and retina through chiasm and LGN (~30-50 ms) to V1 and V2/V3 (~50-80 ms), bridging via VOF into interacting dorsal (~65-115 ms, vision for action) and ventral (~85-130 ms, vision for perception) networks.](asset:lessons/retina-to-v1/early-vision-architecture.svg)

```atlas-cue
id: extrastriate-long-bridges
label: Reveal long ILF, IFOF, and full VOF corridors
caption: Adding touches-any matches over all eight left extrastriate areas expands display to 399 short-range and 376 ILF/IFOF/VOF association contours.
legend: [region.v1, region.v4v, region.mt, tract.vof, tract.ilf, tract.ifof, layer.swm]
showAdd: [tract.ilf, tract.ifof]
fibreFilter:
  preset: null
  mode: touches-any
  setA: [region.v1, region.v2, region.v3d, region.v3v, region.v4v, region.v3a, region.v6, region.mt]
  setB: []
camera:
  position: [122, 26, 134]
  target: [-18, -4, 42]
  transition: { kind: ease, durationMs: 750 }
selection:
  selected: null
  emphasized: [region.v4v:L, region.mt:L, tract.vof:L, tract.ilf:L, tract.ifof:L]
  strength: 0.8
labels:
  - target: tract.vof:L
    text: VOF (103 L strands)
  - target: tract.ilf:L
    text: ILF (133 L strands)
  - target: tract.ifof:L
    text: IFOF (140 L strands)
```

Along this transition, **`V2`** and **`V3`** contribute to multiple routes while the **Vertical Occipital Fasciculus (`VOF`)** creates a vertical structural bridge connecting ventral occipital cortex (`V4v`) with dorsolateral areas (`V3A`, `MT/V5`) (Yeatman et al. 2014) [LO: D]. Receptive fields grow progressively larger across extrastriate stages while still retaining coarse retinotopic maps—allowing neurons to analyze shape, surface borders, motion, and depth over broader scenes without losing track of spatial location.

```atlas-callout
kind: transfer
title: Why keep retinotopy while enlarging receptive fields?
objectives: [C, D]
prompt: Why does visual cortex keep coarse **retinotopic** position maps even as higher extrastriate neurons pool inputs over much wider receptive fields?
answer: |
  Larger receptive fields let neurons integrate object contours, surface textures, and optic-flow motion across parts, while preserving retinotopic topography keeps features anchored to *where* each object sits so reaching, saccades, and figure-ground binding stay spatially coordinated [LO: C, D].
```

```atlas-callout
kind: boundary
title: Method limits on endpoint classification & tract activity
objectives: [E]
prompt: What exact geometric rule determines which contours appear in the `extrastriate` queries, and why do displayed impulses not prove biological connectivity?
answer: |
  1. **Endpoint classification:** compares 2009a tractography coordinates with 2009c Jülich maximum-probability labels in common RAS millimetres (no warp). An endpoint is *known* only if its nearest nonzero voxel centre lies within `2 mm` and belongs to the `45` endpoint-classified default regions (excluding the `112` optional areas); a second distinct label within `0.5 mm` marks it *ambiguous*, and everything else stays *unknown* and excluded unless requested. The `connects-within` opening filter yields `148` short-range + `10` `VOF` contours, while `touches-any` retains `399` short-range + `376` association (`133` ILF, `140` IFOF, `103` VOF).
  2. **Activity & proximity:** inspector links report only qualified low-confidence proximity; association impulses sample an evidence-absent `50/50` direction assumption at `40 MNI mm/display-s`; short-range contours vibrate with zero cycle mean (amplitude scaled by local-to-own fibre length); and chronometric cascades pace population onset windows across a normalized illustrative cycle rather than measuring single-subject spikes or unidirectional tractography polarity.
```

---

```atlas-scene
id: ventral-stream
title: "Preview: The Ventral Stream for Object Quality and Perception"
visual: atlas
camera:
  position: [168, -42, 112]
  target: [-18, -10, 30]
  transition: { kind: ease, durationMs: 900 }
caption: Left inferior-lateral ventral view highlighting V1, V2, V3v, V4v, LOC-a/p, and fusiform FG1–FG4 with 511 short-range and 381 ILF/IFOF/VOF contours.
legend: [region.v4v, region.loa, region.fg2, region.fg4, tract.ilf, tract.ifof, tract.vof, layer.swm]
show:
  - layer.cortex
  - region.v1
  - region.v2
  - region.v3v
  - region.v4v
  - region.loa
  - region.lop
  - region.fg1
  - region.fg2
  - region.fg3
  - region.fg4
  - layer.swm
  - tract.ilf
  - tract.ifof
  - tract.vof
fibreFilter: fibre-filter.ventral
fidelity:
  - fidelity.cortex
  - fidelity.julich-regions
  - fidelity.association-tracts
  - fidelity.superficial-white-matter
  - fidelity.chronometric-cascade
hemispheres:
  global: { L: true, R: false }
cutaway: 0
tissueOpacity: 0.13
playback:
  playing: true
  speed: 70
  settled: false
selection:
  selected: region.v4v
  emphasized: [region.v3v:L, region.v4v:L, region.loa:L, region.lop:L, region.fg1:L, region.fg2:L, region.fg3:L, region.fg4:L, tract.ilf:L, tract.ifof:L, tract.vof:L]
  strength: 0.86
labels:
  - target: region.v4v:L
    text: V4v (surface & color)
  - target: region.loa:L
    text: LOC-a (object form)
  - target: region.fg4:L
    text: FG4 (ventral temporal)
  - target: tract.ilf:L
    text: ILF corridor
cascade:
  cycleMs: 4200
  stages:
    - label: V1 / V2 & V3v occipital takeoff (~60 ms)
      atMs: 60
      targets: [region.v1:L, region.v2:L, region.v3v:L]
      bridges: [layer.swm]
    - label: V4v & LOC shape integration (~85 ms)
      atMs: 85
      targets: [region.v4v:L, region.lop:L, region.loa:L]
      bridges: [tract.vof:L, tract.ilf:L]
    - label: Fusiform FG1–FG4 quality & identity (~125 ms)
      atMs: 125
      targets: [region.fg1:L, region.fg2:L, region.fg3:L, region.fg4:L]
controls:
  mode: look
layout: dominant
```

## Scene 7: Preview of the Ventral Stream — Vision for Perception

Extending ventrally from occipital cortex across lateral occipital (`LOC-p`, `LOC-a`) and fusiform cortex (`FG1`–`FG4`), the **ventral stream** progressively builds descriptions of **object quality**—surface color, material texture, shape, and invariant identity across shifts in scale, lighting, or viewpoint (Kravitz et al. 2013; Grill-Spector & Weiner 2014) [LO: D].

```atlas-cue
id: ventral-fusiform-focus
label: Isolate internal ventral occipitotemporal bridges
caption: Filtering connects-within across the ventral set retains 167 short-range, 9 VOF, and 1 ILF contour bridging directly inside this territory.
legend: [region.v4v, region.loa, region.fg1, region.fg2, region.fg3, region.fg4, layer.swm]
showRemove: [tract.ifof]
cascade: null
fibreFilter:
  preset: null
  mode: connects-within
  setA: [region.v1, region.v2, region.v3v, region.v4v, region.loa, region.lop, region.fg1, region.fg2, region.fg3, region.fg4]
  setB: []
camera:
  position: [132, -56, 94]
  target: [-26, -12, 22]
  transition: { kind: ease, durationMs: 700 }
selection:
  selected: null
  emphasized: [region.v4v:L, region.loa:L, region.fg2:L, region.fg4:L, layer.swm]
  strength: 0.88
labels:
  - target: region.v4v:L
    text: V4v
  - target: region.loa:L
    text: LOC-a
  - target: region.fg2:L
    text: FG2
  - target: region.fg4:L
    text: FG4
```

Originally framed as the **"what"** pathway (Mishkin, Ungerleider & Macko 1983), Goodale & Milner (1992) sharpened this characterization as **vision for perception**: transforming early local edges into stable representations suitable for conscious recognition, categorization, and memory storage rather than real-time motor calibration [LO: D]. The left-hemisphere ventral preset retains `381` association (`114` ILF, `137` IFOF, `130` VOF) and `511` short-range contours with unordered endpoints in these regions; shells locate territories without asserting pairwise synaptic wiring.

---

```atlas-scene
id: dorsal-stream
title: "Preview: The Dorsal Stream for Space and Action"
visual: atlas
camera:
  position: [176, 78, -76]
  target: [-14, 10, 18]
  transition: { kind: ease, durationMs: 900 }
caption: Left dorsolateral parietal view highlighting V3d, V3A, V6, MT/V5, intraparietal hIP1–8, and superior parietal SPL7/5 areas with 940 short-range and 559 association contours.
legend: [region.v3d, region.v3a, region.v6, region.mt, region.hip1, region.spl7a, tract.slf1, tract.mdlf, layer.swm]
show:
  - layer.cortex
  - region.v1
  - region.v2
  - region.v3d
  - region.v3a
  - region.v6
  - region.mt
  - region.hip1
  - region.hip2
  - region.hip3
  - region.hip4
  - region.hip5
  - region.hip6
  - region.hip7
  - region.hip8
  - region.spl7a
  - region.spl7p
  - region.spl5l
  - region.spl5m
  - layer.swm
  - tract.ilf
  - tract.ifof
  - tract.slf1
  - tract.slf2
  - tract.slf3
  - tract.vof
  - tract.mdlf
fibreFilter: fibre-filter.dorsal
fidelity:
  - fidelity.cortex
  - fidelity.julich-regions
  - fidelity.association-tracts
  - fidelity.superficial-white-matter
  - fidelity.chronometric-cascade
hemispheres:
  global: { L: true, R: false }
cutaway: 0
tissueOpacity: 0.13
playback:
  playing: true
  speed: 70
  settled: false
selection:
  selected: region.mt
  emphasized: [region.v3d:L, region.v3a:L, region.v6:L, region.mt:L, region.hip1:L, region.hip2:L, region.spl7a:L, tract.slf1:L, tract.slf2:L, tract.vof:L, tract.mdlf:L]
  strength: 0.84
labels:
  - target: region.mt:L
    text: MT / V5 (motion)
  - target: region.v3a:L
    text: V3A & V6 (optic flow)
  - target: region.hip2:L
    text: Intraparietal (IPS)
  - target: region.spl7a:L
    text: Superior Parietal (SPL)
cascade:
  cycleMs: 4200
  stages:
    - label: V1 / V2 & V3d early dorsal drive (~55 ms)
      atMs: 55
      targets: [region.v1:L, region.v2:L, region.v3d:L]
      bridges: [tract.vof:L]
    - label: MT / V5, V3A & V6 motion/depth (~78 ms)
      atMs: 78
      targets: [region.mt:L, region.v3a:L, region.v6:L]
      bridges: [layer.swm, tract.slf1:L]
    - label: IPS & SPL sensorimotor coordinates (~115 ms)
      atMs: 115
      targets: [region.hip1:L, region.hip2:L, region.spl7a:L, region.spl7p:L]
controls:
  mode: look
layout: dominant
```

## Scene 8: Preview of the Dorsal Stream — Vision for Action

Sweeping dorsally from occipital cortex toward posterior parietal cortex, the **dorsal stream** links visual motion and depth to immediate **sensorimotor control** (Born & Bradley 2005; Kravitz et al. 2011) [LO: D]. Motion-selective **`MT/V5`** alongside **`V3A`** and **`V6`** process optic flow, speed, and binocular depth cues, feeding **intraparietal (`hIP1`–`hIP8`)** and **superior parietal (`SPL`)** subnetworks specialized for eye movements, spatial attention, reaching, and hand preshaping.

```atlas-cue
id: dorsal-visuomotor-focus
label: Isolate local parietal-occipital dorsal contours
caption: Filtering connects-within across the dorsal set retains 342 short-range and 3 VOF contours inside left occipitoparietal cortex.
legend: [region.v3a, region.v6, region.mt, region.hip1, region.spl7a, layer.swm]
showRemove: [tract.ilf, tract.ifof, tract.slf1, tract.slf2, tract.slf3, tract.mdlf]
cascade: null
fibreFilter:
  preset: null
  mode: connects-within
  setA: [region.v1, region.v2, region.v3d, region.v3a, region.v6, region.mt, region.hip1, region.hip2, region.hip3, region.hip4, region.hip5, region.hip6, region.hip7, region.hip8, region.spl7a, region.spl7p, region.spl5l, region.spl5m]
  setB: []
camera:
  position: [148, 86, -42]
  target: [-18, 18, 34]
  transition: { kind: ease, durationMs: 700 }
selection:
  selected: null
  emphasized: [region.mt:L, region.v3a:L, region.v6:L, region.hip1:L, region.spl7a:L, layer.swm]
  strength: 0.88
labels:
  - target: region.mt:L
    text: MT / V5
  - target: region.hip1:L
    text: IPS (hIP1–8)
  - target: region.spl7a:L
    text: SPL (7A)
```

Rather than merely labeling *"where"* an object sits, **vision for action** requires continuously transforming retinal coordinates into effector-centered coordinates relative to the eyes, head, torso, and moving hand (Goodale & Milner 1992) [LO: D]. Yet dorsal and ventral streams continuously exchange information through `VOF`, subcortical loops, and parietal-temporal links: recognizing a fragile glass vs. a heavy hammer (ventral) immediately calibrates grip force and wrist posture (dorsal) (Nassi & Callaway 2009).

```atlas-callout
kind: check
title: Distinguish perception from action
objectives: [D]
prompt: Why is "vision for perception" vs. "vision for action" more accurate than calling the ventral and dorsal streams simply "what" and "where"?
answer: |
  Both streams encode both identity-related geometry and spatial metrics: the ventral stream uses relative spatial relations among parts to recognize objects independently of observer pose, whereas the dorsal stream computes continuously updated egocentric coordinates and surface orientation to guide reaching, grasping, and eye movements in real time [LO: D].
```

---

```atlas-scene
id: conclusion
title: Follow the Hemifield & Clinical Lesion Synthesis
visual: atlas
camera:
  position: [152, 54, -142]
  target: [0, -6, 0]
  transition: { kind: ease, durationMs: 900 }
caption: Bilateral overview reprising the complete early visual route from inverted eyes and optic chiasm through LGN and optic radiation to V1–V3, with 794 shared-early short-range contours.
legend: [pathway.anterior, region.lgn, pathway.optic-radiation, region.v1, region.v2]
show:
  - layer.cortex
  - layer.swm
  - pathway.anterior
  - pathway.optic-radiation
  - region.lgn
  - region.v1
  - region.v2
  - region.v3v
  - region.v3d
fibreFilter:
  preset: null
  mode: touches-any
  setA: [region.v1, region.v2, region.v3d, region.v3v]
  setB: []
fidelity:
  - fidelity.cortex
  - fidelity.julich-regions
  - fidelity.anterior-pathway
  - fidelity.optic-radiation
  - fidelity.superficial-white-matter
  - fidelity.chronometric-cascade
  - fidelity.lesson-demos
cascade:
  cycleMs: 4200
  stages:
    - label: Retina & chiasm sort (~15 ms)
      atMs: 15
      targets: [pathway.anterior]
    - label: LGN thalamic gate (~35 ms)
      atMs: 35
      targets: [region.lgn]
      bridges: [pathway.optic-radiation]
    - label: V1 arrival & V2/V3 broadcast (~55–80 ms)
      atMs: 65
      targets: [region.v1, region.v2, region.v3v, region.v3d]
cutaway: 0
tissueOpacity: 0.13
playback:
  playing: true
  speed: 70
  settled: false
selection:
  selected: null
  emphasized: [layer.swm, pathway.anterior, pathway.optic-radiation, region.lgn, region.v1, region.v2, region.v3v, region.v3d]
  strength: 0.55
labels:
  - target: landmark.eye-right
    text: Right eye & retina
  - target: landmark.optic-chiasm
    text: Optic chiasm
  - target: region.lgn:R
    text: Right LGN
  - target: region.v1:R
    text: Right V1
controls:
  mode: look
layout: dominant
```

## Scene 9: Follow the Hemifield & Clinical Lesion Synthesis

Return to the opening clinical prediction [LO: E]. Losing the **left half of visual space in both eyes** is a **left homonymous hemianopia**. The lesion must lie **after the optic chiasm on the right**—along the right optic tract, right `LGN`, right optic radiation, or right `V1`—because every structure after the chiasm on the right represents the left visual hemifield sampled from both retinas.

```atlas-cue
id: lesion-optic-nerve
label: "1. Pre-chiasmal: Right optic nerve lesion"
caption: Schematic right optic-nerve lesion removing all nasal and temporal fibres from the right eye alone (monocular right blindness).
legend: [pathway.anterior, region.lgn]
showRemove: [layer.swm, pathway.optic-radiation, region.v1, region.v2, region.v3v, region.v3d]
cascade: null
fidelity: [fidelity.lesson-annotations]
camera:
  position: [46, 34, -156]
  target: [8, -28, -40]
  transition: { kind: ease, durationMs: 650 }
selection:
  selected: null
  emphasized: [pathway.anterior]
  subparts: [anterior.right-nasal-to-left-lgn, anterior.right-temporal-to-right-lgn]
  strength: 0.9
markers:
  - id: lesion-nerve-r
    kind: lesion
    label: Right optic nerve lesion (approx.)
    mni: [22, 38, -26]
    radiusMm: 7
    note: Schematic lesion interrupting both nasal and temporal fibres of the right optic nerve before the chiasm.
labels:
  - target: lesion-nerve-r
    text: Right optic nerve lesion
  - target: landmark.eye-right
    text: Right eye affected
```

```atlas-cue
id: lesion-optic-chiasm
label: "2. Midline: Central optic chiasm lesion"
caption: Schematic central optic-chiasm lesion selectively interrupting crossing nasal-retinal axons from both eyes (bitemporal hemianopia).
legend: [pathway.anterior, region.lgn]
showRemove: [layer.swm, pathway.optic-radiation, region.v1, region.v2, region.v3v, region.v3d]
cascade: null
fidelity: [fidelity.lesson-annotations]
camera:
  position: [24, 42, -148]
  target: [0, -18, -18]
  transition: { kind: ease, durationMs: 650 }
selection:
  selected: null
  emphasized: [pathway.anterior]
  subparts: [anterior.crossing]
  strength: 0.9
markers:
  - id: lesion-chiasm-c
    kind: lesion
    label: Central chiasmal lesion (approx.)
    mni: [0, 2, -12]
    radiusMm: 7
    note: Schematic midline chiasmal lesion disrupting crossing nasal retinal fibres from both eyes.
labels:
  - target: lesion-chiasm-c
    text: Crossing nasal fibres cut
```

```atlas-cue
id: lesion-right-tract
label: "3. Post-chiasmal: Right optic tract lesion"
caption: Schematic right optic-tract lesion interrupting left-hemifield signals from both eyes (left homonymous hemianopia).
legend: [pathway.anterior, region.lgn, pathway.optic-radiation, region.v1]
showRemove: [layer.swm, region.v2, region.v3v, region.v3d]
cascade: null
fidelity: [fidelity.lesson-annotations]
camera:
  position: [74, 34, -128]
  target: [12, -14, -10]
  transition: { kind: ease, durationMs: 650 }
selection:
  selected: null
  emphasized: [pathway.anterior, region.lgn:R, pathway.optic-radiation, region.v1:R]
  subparts: [anterior.left-hemifield]
  strength: 0.9
markers:
  - id: lesion-tract-r
    kind: lesion
    label: Right optic tract lesion (approx.)
    mni: [14, -12, -10]
    radiusMm: 7
    note: Schematic right optic-tract lesion removing all left-visual-field inputs to Right LGN and V1.
labels:
  - target: lesion-tract-r
    text: Right optic tract lesion
  - target: region.lgn:R
    text: Right LGN
  - target: region.v1:R
    text: Right V1
```

```atlas-cue
id: lesion-meyers-loop
label: "4. Temporal sweep: Right Meyer's loop lesion"
caption: Schematic right temporal-lobe Meyer's loop lesion interrupting only inferior-retinal optic-radiation fibres (left superior quadrantanopia).
legend: [region.lgn, pathway.optic-radiation, region.v1]
showRemove: [layer.swm, pathway.anterior, region.v2, region.v3v, region.v3d]
cascade: null
fidelity: [fidelity.lesson-annotations]
camera:
  position: [128, 22, -26]
  target: [26, -8, 24]
  transition: { kind: ease, durationMs: 650 }
selection:
  selected: null
  emphasized: [pathway.optic-radiation, region.lgn:R, region.v1:R]
  strength: 0.9
markers:
  - id: lesion-meyer-r
    kind: lesion
    label: Right Meyer's loop lesion (approx.)
    mni: [35, -26, -6]
    radiusMm: 8
    note: Schematic right anterior temporal Meyer's loop lesion (over mirrored right optic radiation).
labels:
  - target: lesion-meyer-r
    text: Right Meyer's loop lesion
  - target: region.lgn:R
    text: Right LGN
  - target: region.v1:R
    text: Right V1
```

Inspect each classic localization rule directly below—clicking any lesion site updates both the patient's perimetry visual fields and the crimson 3D lesion marker along the pathway [LO: B, E]:

```atlas-demo
kind: visual-field-lesion
title: Interactive Visual-Pathway Lesion Localizer
prompt: "Select a damage site along the early visual pathway to compare **left-eye vs. right-eye** visual-field deficits in patient perspective alongside the synchronized 3D lesion locus [LO: B, E]."
caption: Idealized visual-field defect signatures across optic nerve, chiasm, optic tract, and Meyer's loop (Maciag et al. 2024; clinical lesions vary).
sites:
  - id: right-optic-nerve
    label: Right optic nerve
    syndrome: Monocular right blindness
    leftEyeLoss: none
    rightEyeLoss: full
    summary: Pre-chiasmal damage removes both nasal and temporal fibres from the right eye alone; left eye remains intact.
    cue: lesion-optic-nerve
  - id: optic-chiasm
    label: Central chiasm
    syndrome: Bitemporal hemianopia
    leftEyeLoss: temporal
    rightEyeLoss: temporal
    summary: Midline chiasmal compression severs crossing nasal fibres from both eyes, removing both temporal visual fields.
    cue: lesion-optic-chiasm
  - id: right-optic-tract
    label: Right optic tract
    syndrome: Left homonymous hemianopia
    leftEyeLoss: left-half
    rightEyeLoss: left-half
    summary: Post-chiasmal damage on the right interrupts left-visual-field signals from both left nasal and right temporal retinas.
    cue: lesion-right-tract
  - id: right-meyers-loop
    label: Right Meyer's loop
    syndrome: Left superior quadrantanopia
    leftEyeLoss: upper-left
    rightEyeLoss: upper-left
    summary: Temporal-lobe optic radiation damage selectively interrupts inferior-retinal fibres representing the upper-left quadrant.
    cue: lesion-meyers-loop
```

Across the whole pathway, every stage contributes a distinct computation [LO: A, B, C, D]:
- The **retina** optically inverts light onto rods and cones and extracts center-surround contrast across parallel pathways rather than transmitting raw pixels.
- The **optic chiasm** sorts axons by visual hemifield; the **LGN** preserves retinotopy across eye-specific layers while actively regulating thalamic gain.
- The **optic radiation** preserves visual topography along split temporal (**Meyer's loop**) and parietal bundles into **V1**, where **cortical magnification** expands central vision and columns extract local orientation and binocular features.
- **V2** and **V3** bridge forward into recurrent extrastriate cortex, feeding interacting ventral (**vision for perception**) and dorsal (**vision for action**) networks rather than two isolated highways.

```atlas-callout
kind: retrieval
title: Final synthesis check
objectives: [A, B, C, D, E]
prompt: Trace the **right visual hemifield** from external light rays through both eyes to cortical streams without scrolling up—naming one conserved feature and one transformation at each stage.
answer: |
  1. **Eyes & retinas:** external right-side photons invert through each lens onto the **right eye's nasal retina** and **left eye's temporal retina**; photoreceptors and center-surround ganglion cells transform raw intensity into parallel M/P/K contrast spikes [LO: A].
  2. **Optic chiasm → Left LGN:** right nasal axons cross while left temporal axons stay uncrossed, uniting the right hemifield in the left optic tract and segregated LGN layers under state-dependent modulation [LO: B].
  3. **Left optic radiation → Left V1:** Meyer's loop carries the upper-right quadrant and parietal fibres carry the lower-right quadrant to lower/upper calcarine banks, magnifying the central fovea and building orientation/disparity selectivity [LO: B, C].
  4. **V2/V3 → Ventral & Dorsal streams:** recurrent extrastriate areas expand receptive fields toward ventral object quality and dorsal visuomotor coordinates linked via VOF [LO: D].
```

> **Scene boundaries and mixed-fidelity disclosure:** This closing scene reprises the opening mixed-fidelity overview (`794` short-range contours touching `V1`, `V2`, `V3v`, or `V3d`). Cortical and Jülich shells are population-template anatomy; left optic radiation is population tractography while the displayed right optic radiation is mirrored; the anterior eye, retina, optical rays, and chiasm are schematic teaching geometry (`fidelity.anterior-pathway`); the four clinical lesion cues display schematic `fidelity.lesson-annotations` spheres rather than patient MRI scans; short-range contours carry historical whole-volume GM/WM selection limits with zero-mean vibration; and all moving-dot speeds and cascade timings are illustrative.
