---
id: motion-mt-spike
title: "Visual Motion: From V1 Direction Selectivity to MT/V5 and Optic Flow"
schema: 2
status: draft
entryScene: orientation
summary: Trace visual motion signals from transient retinogeniculate inputs through V1 and V2 to MT/V5 and dorsal parietal optic-flow regions without external media.
objectives:
  - id: A
    text: Trace how transient luminance contrast travels from schematic anterior pathways through LGN and optic radiation into V1 before cortical direction extraction.
  - id: B
    text: Localize MT/V5 (hOc5) relative to V1, V2, and V3A while distinguishing modeled 50/50 association-tract flow and zero-mean short-range contours from measured polarity.
  - id: C
    text: Explain how dorsal parietal areas (V6, hIP1, and hIP4 alongside optional PGp) integrate optic-flow context and state which atlas labels remain approximate population boundaries.
glossary:
  use: [lgn, v1, optic-radiation]
  terms:
    - id: mt-v5
      term: MT/V5
      aliases: [hOc5, middle temporal area]
      definition: Extrastriate cortical region strongly sensitive to visual motion direction and speed, represented here by the population Jülich-Brain hOc5 maximum-probability shell.
    - id: optic-flow
      term: optic flow
      aliases: [visual flow field]
      definition: Apparent global pattern of motion across the visual field produced by relative motion between an observer and the surrounding scene.
---

# Visual Motion: From V1 Direction Selectivity to MT/V5 and Optic Flow

*Draft research-spike lesson created strictly under Workflow 1 (Schema v2 Markdown, zero repository code edits, zero external images or `asset:` paths).*

Suppose a person can identify stationary objects and read printed words normally, yet moving traffic looks like a series of frozen snapshots (akinetopsia) `[VERIFY CITATION: Zihl et al. 1983]`. Motion perception is not read directly from raw retinal brightness—it is computed across a rapid cascade linking early transient channels, primary visual cortex, lateral motion cortex (`MT/V5`), and dorsal parietal networks.

```atlas-callout
kind: predict
title: Predict where motion selectivity is built
objectives: [A, B]
prompt: |
  If retinal photoreceptors respond only to local photon flux at one point in space and time, why does losing a small patch of lateral occipitotemporal cortex impair **motion perception** while leaving visual acuity and color largely intact?
```

```atlas-scene
id: orientation
title: Overview of the motion pathway
visual: atlas
camera:
  position: [165, 58, -145]
  target: [0, -4, 0]
  transition: { kind: ease, durationMs: 900 }
caption: Whole-brain bilateral overview highlighting the schematic anterior segment, LGN, optic radiation, V1, V2, V3A, MT/V5, V6, and hIP1.
legend: [region.lgn, region.v1, region.mt, region.v6, region.hip1]
show: [layer.cortex, pathway.anterior, pathway.optic-radiation, region.lgn, region.v1, region.v2, region.v3a, region.mt, region.v6, region.hip1]
hemispheres:
  global: { L: true, R: true }
selection:
  selected: null
  emphasized: [region.mt, region.v6]
  strength: 0.7
turntable:
  speedDegPerSec: 3
cutaway: 0
tissueOpacity: 0.14
playback: { playing: true, speed: 70, settled: false }
fidelity: [fidelity.cortex, fidelity.anterior-pathway, fidelity.optic-radiation, fidelity.julich-regions]
controls: { mode: look }
layout: dominant
```

```atlas-scene
id: early-motion-relay
title: "Transient input: Retina through LGN to V1"
visual: atlas
camera:
  position: [178, 22, 42]
  target: [19, -6, 36]
  transition: { kind: ease, durationMs: 850 }
caption: "Right hemisphere (midsagittal cortex clipped automatically): schematic anterior input, mirrored right optic radiation, V1, V2, and local short-range contours touching V1, V2, or MT/V5."
legend: [region.lgn, region.v1, region.v2, region.mt]
show: [layer.cortex, pathway.anterior, pathway.optic-radiation, layer.swm, region.lgn, region.v1, region.v2, region.mt]
hemispheres:
  global: { L: false, R: true }
fibreFilter:
  preset: null
  mode: touches-any
  setA: [region.v1, region.v2, region.mt]
  setB: []
selection:
  selected: null
  emphasized: [region.lgn:R, region.v1:R, region.v2:R]
  strength: 0.75
labels:
  - target: region.lgn:R
    text: Right LGN (CGL)
  - target: region.v1:R
    text: Right V1 (hOc1)
  - target: region.v2:R
    text: Right V2 (hOc2)
turntable:
  speedDegPerSec: 0
cutaway: 0
tissueOpacity: 0.13
playback: { playing: true, speed: 70, settled: false }
fidelity: [fidelity.cortex, fidelity.anterior-pathway, fidelity.optic-radiation, fidelity.superficial-white-matter, fidelity.julich-regions, fidelity.lesson-demos]
controls: { mode: look }
layout: dominant
```

## Transient input: Retina through LGN to V1

Before direction of motion is extracted in cortex, parallel magnocellular (`M`) and parvocellular (`P`) retinogeniculate pathways segregate rapid luminance change from slower spatial detail (Nassi & Callaway 2009) [LO: A]. Signals from the eyes enter the lateral geniculate nucleus (LGN) and travel along the optic radiation to primary visual cortex (V1), where local spatio-temporal orientation and direction tuning emerge.

Remember what the viewer represents honestly: the anterior eye-to-chiasm-to-LGN geometry is **schematic**, the right optic radiation is a **sagittal mirror** of left HCP-1065 streamlines, and the pale short-range tractography contours carry **zero-mean vibration** with no net travel direction and no U-fibre certification.

```atlas-demo
kind: receptive-field
title: Illustrative center-surround contrast response
caption: Qualitative model of retinal ganglion-cell contrast sensitivity (not a recorded single-unit trace).
prompt: "Slide the stimulus across the receptive field to see how an opposing surround cancels uniform illumination and emphasizes moving edges [LO: A]."
defaultCellType: on-center
```

```atlas-cue
id: v1-arrival-focus
label: Focus on V1 arrival and right optic radiation
caption: "Right hemisphere: directed LGN-to-V1 flow arrives inside V1 (hOc1) with V2 (hOc2) immediately adjacent."
legend: [region.v1, region.v2, pathway.optic-radiation]
camera:
  position: [158, 16, 108]
  target: [15, -3, 64]
  transition: { kind: ease, durationMs: 700 }
selection:
  selected: null
  emphasized: [region.v1:R, region.v2:R]
  strength: 0.85
labels:
  - target: region.v1:R
    text: V1 arrival (hOc1)
  - target: region.v2:R
    text: V2 surround (hOc2)
```

Even with fast magnocellular delivery, individual LGN neurons rarely discriminate full directional motion vectors on their own; V1 integrates delayed and shifted inputs across space and time to build the first cortical direction-selective signals [LO: A].

```atlas-scene
id: mt-v5-corridor
title: "Integrating motion: V1 and V2 to MT/V5"
visual: atlas
camera:
  position: [182, 33, 151]
  target: [32, -2, 56]
  transition: { kind: ease, durationMs: 850 }
caption: "Right posterolateral view: V1, V2, V3A, and MT/V5 linked by VOF and short-range contours passing an unordered connects-between filter (V1/V2 to MT/V5 or V3A)."
legend: [region.v1, region.v2, region.v3a, region.mt, tract.vof]
show: [layer.cortex, layer.swm, tract.vof, region.v1, region.v2, region.v3a, region.mt]
hemispheres:
  global: { L: false, R: true }
fibreFilter:
  preset: null
  mode: connects-between
  setA: [region.v1, region.v2]
  setB: [region.mt, region.v3a]
selection:
  selected: null
  emphasized: [region.mt:R, tract.vof:R]
  strength: 0.8
labels:
  - target: region.v1:R
    text: Right V1
  - target: region.mt:R
    text: Right MT/V5 (hOc5)
  - target: region.v3a:R
    text: Right V3A (hOc4d)
cascade:
  cycleMs: 4200
  stages:
    - label: V1/V2 local direction cues
      atMs: 55
      targets: [region.v1:R, region.v2:R]
      bridges: [layer.swm]
    - label: MT/V5 & V3A integration
      atMs: 85
      targets: [region.mt:R, region.v3a:R]
      bridges: [tract.vof:R]
turntable:
  speedDegPerSec: 0
cutaway: 0
tissueOpacity: 0.13
playback: { playing: true, speed: 65, settled: false }
fidelity: [fidelity.cortex, fidelity.superficial-white-matter, fidelity.association-tracts, fidelity.julich-regions, fidelity.chronometric-cascade]
controls: { mode: look }
layout: dominant
```

## Integrating motion: V1 and V2 to MT/V5

Because V1 receptive fields are tiny, a single neuron looking at a moving edge behind a small window cannot solve the global object direction—the classic aperture problem `[VERIFY CITATION: Adelson & Movshon 1982]`. MT/V5 combines local V1 and V2 component signals across larger receptive fields to recover coherent pattern motion (Felleman & Van Essen 1991; Nassi & Callaway 2009) [LO: B].

The Vertical Occipital Fasciculus (`tract.vof`) bridges ventral and dorsolateral visual cortex (Yeatman et al. 2014). Its animated impulses use an explicit **modeled 50/50 direction assumption** because diffusion MRI cannot determine afferent versus efferent polarity. Likewise, the `connects-between` filter tests only unordered geometric proximity between 2009a tractography endpoints and 2009c Jülich maximum-probability labels—never confirmed synaptic terminations [LO: B].

```atlas-cue
id: mt-focus
label: Inspect MT/V5 and approximate adjacent MST locus
caption: "Settled right lateral close-up: schematic locus approximates adjacent MST/motion-complex cortex outside the hOc5 maximum-probability shell."
legend: [region.mt, tract.vof]
camera:
  position: [156, 20, 118]
  target: [49, -1, 48]
  transition: { kind: ease, durationMs: 650 }
cascade: null
markers:
  - id: mst-approx-r
    kind: locus
    label: Approx. MST+ neighborhood (R)
    mni: [51, -60, 6]
    radiusMm: 7
    note: Schematic teaching locus marking motion-complex cortex adjacent to Jülich hOc5; not a separate atlas shell.
labels:
  - target: region.mt:R
    text: Right MT/V5 (hOc5)
  - target: mst-approx-r
    text: Approx. MST+ (schematic)
fidelity: [fidelity.cortex, fidelity.superficial-white-matter, fidelity.association-tracts, fidelity.julich-regions, fidelity.lesson-annotations]
```

```atlas-callout
kind: boundary
title: Atlas shell vs. functional motion complex
objectives: [B]
prompt: |
  The Jülich-Brain `hOc5` shell represents a **population cytoarchitectonic maximum-probability boundary**, not an individual subject's fMRI motion localizer. Adjacent optic-flow territory (`MST`) has no separate shell here, so the golden locus marker above is flagged as a schematic annotation (`fidelity.lesson-annotations`).
```

```atlas-scene
id: optic-flow-parietal
title: "Optic flow and dorsal parietal integration"
visual: atlas
camera:
  position: [186, 86, 132]
  target: [38, 19, 45]
  transition: { kind: ease, durationMs: 900 }
caption: "Right posterodorsal view: MT/V5, V6, hIP1, hIP4, and optional visualization-only PGp (Area-PGp), with short-range contours filtered strictly over default regions."
legend: [region.mt, region.v6, region.hip1, region.hip4, region.julich-035]
show: [layer.cortex, layer.swm, tract.vof, region.mt, region.v6, region.hip1, region.hip4, region.julich-035]
hemispheres:
  global: { L: false, R: true }
fibreFilter:
  preset: null
  mode: touches-any
  setA: [region.mt, region.v6, region.hip1, region.hip4]
  setB: []
selection:
  selected: null
  emphasized: [region.v6:R, region.hip1:R, region.julich-035:R]
  strength: 0.78
labels:
  - target: region.mt:R
    text: MT/V5 (hOc5)
  - target: region.v6:R
    text: V6 (hOc6)
  - target: region.hip1:R
    text: hIP1 (IPS)
  - target: region.julich-035:R
    text: PGp (optional shell)
cascade:
  cycleMs: 4600
  stages:
    - label: MT/V5 motion pooling
      atMs: 80
      targets: [region.mt:R]
      bridges: [tract.vof:R]
    - label: V6 optic-flow context
      atMs: 105
      targets: [region.v6:R, region.hip4:R]
      bridges: [layer.swm]
    - label: IPS/IPL sensorimotor integration
      atMs: 130
      targets: [region.hip1:R, region.julich-035:R]
turntable:
  speedDegPerSec: 0
cutaway: 0
tissueOpacity: 0.13
playback: { playing: true, speed: 65, settled: false }
fidelity: [fidelity.cortex, fidelity.superficial-white-matter, fidelity.association-tracts, fidelity.julich-regions, fidelity.chronometric-cascade]
controls: { mode: look }
layout: dominant
```

## Optic flow and dorsal parietal integration

Heading through a room generates expanding optic flow across the retina. Medial-dorsal `V6` (`hOc6`) and intraparietal areas (`hIP1`, `hIP4`) participate in wide-field motion and spatial action guidance `[VERIFY CITATION: Pitzalis et al. 2006]`, alongside inferior parietal cortex (`PGp`, loaded lazily here from the optional 112-region Jülich visualization vocabulary) [LO: C].

Notice a key catalog boundary: `region.julich-035` (`Area-PGp`) can be **displayed, emphasized, labeled, and targeted in a cascade**, yet the scene's `fibreFilter` intentionally lists only default endpoint-classified regions (`region.mt`, `region.v6`, `region.hip1`, `region.hip4`). Optional Jülich areas are visualization-only and excluded from endpoint classification [LO: C].

```atlas-cue
id: parietal-settle
label: Settle overview for retrieval check
caption: "Settled right posterodorsal view comparing default dorsal regions (MT/V5, V6, hIP1, hIP4) against optional Area-PGp."
legend: [region.mt, region.v6, region.hip1, region.julich-035]
cascade: null
selection:
  selected: null
  emphasized: [region.mt:R, region.v6:R, region.hip1:R, region.julich-035:R]
  strength: 0.8
```

```atlas-callout
kind: retrieval
title: Check your mental model of motion processing
objectives: [A, B, C]
prompt: |
  1. Why do `layer.swm` contours show no traveling dots even when filtered to touch `region.mt`?
  2. Why is `region.julich-035` absent from the `fibreFilter.setA` list even though it is visible in the scene?
  3. Which two parts of the early motion pathway displayed here are schematic or mirrored rather than independently tracked bilateral data?
answer: |
  1. Short-range tractography contours represent undirected local orientation with analytically zero-mean vibration and no certified U-fibre identity or measured polarity.
  2. Endpoint classification covers only the 45 default Jülich regions; the 112 optional Jülich regions are visualization-only.
  3. The anterior eye-to-chiasm-to-LGN segment is **schematic**, and the right optic radiation is a **sagittal mirror** of left HCP-1065 streamlines.
```
