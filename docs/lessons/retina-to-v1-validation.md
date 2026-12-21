# Early Vision Lesson Validation

Status: current lesson-specific review record for `src/lessons/retina-to-v1.md`,
maintained under `brain-atlas-zmq.25`, with displayed relationship limits reconciled
under `brain-atlas-zmq.10`, endpoint filtering implemented under
`brain-atlas-zmq.21`, scene-specific filtering revised under `brain-atlas-zmq.31`,
cumulative-distance directed activity implemented under `brain-atlas-yum.10`
(2026-07-23), and upgraded to Lesson Schema v2 parity alongside the structured schematic
3D eye, retinal landmarks, optical inversion rays, packaged dark-mode SVG diagrams, and
interactive center-surround and visual-field lesion widgets on 2026-12-17.

This record owns the lesson's teaching-claim evidence, section-level scientific and
pedagogical review, visual-asset provenance, and curriculum-specific representation
limits. It does not own runtime geometry, transforms, activity models, dataset
provenance, or data terms. Those remain in [`../SCIENTIFIC_TRACEABILITY.md`](../SCIENTIFIC_TRACEABILITY.md),
[`../TRACT_SPACE_PROVENANCE.md`](../TRACT_SPACE_PROVENANCE.md),
[`../TRACT_REGION_MAPPING.md`](../TRACT_REGION_MAPPING.md), and
[`../../DATA_LICENSES.md`](../../DATA_LICENSES.md). A citation here supports the
teaching explanation; it does not upgrade the fidelity of a displayed shell, tract,
marker, or animation.

## Review outcome

The human curriculum review authorized removal of the optional `status: draft`
metadata and approved the title **Early Vision: Retina to the Cortical Streams**
(`brain-atlas-zmq.25`, `d768782`, 2026-07-22). On 2026-12-17, the lesson was upgraded
to `schema: 2` to match the instructional fidelity of `src/lessons/face-recognition.md`:
five observable learning objectives (`A`–`E`) with inline `[LO: X]` anchors, structured
glass pedagogical callouts (`predict`, `check`, `retrieval`, `transfer`, `boundary`),
14 mid-scene `atlas-cue` transitions, `:L`/`:R` and anterior-subpart selection states
(`anterior.optics`, `anterior.retina`, `anterior.left-hemifield`, `anterior.crossing`),
stage captions and entity legends, temporary focus labels, `cutaway: 0` hemisphere-clipped
cortical framing across all scenes, four packaged offline dark-mode SVG figures,
interactive `receptive-field` and `visual-field-lesion` `atlas-demo` widgets,
chronometric `cascade` timing waves (`fidelity.chronometric-cascade`), schematic Meyer's
loop, calcarine sulcus, and clinical lesion markers (`fidelity.lesson-annotations`), and
an expanded 13-term opt-in glossary (`use` + 10 local terms).

The lesson remains valid only with its explicit boundaries: incomplete schematic
anterior geometry (including translucent eye globes, cornea, iris, lens, split
hemiretinas, fovea, optic disc, optical inversion rays, and optic chiasm under
`fidelity.anterior-pathway`), mirrored right optic-radiation source geometry,
population-atlas region shells, illustrative cumulative-distance activity and slowed
(`~10×`) chronometric cascades, only low-confidence qualified endpoint proximity for a
subset of association-bundle/displayed-shell pairs, and categorical geometric endpoint
filters that make no biological connection claim.

### Short-range contour naming review — 2026-09-07

`brain-atlas-yum.14.8`, approved by `brain-atlas-iof0`, replaces public
“superficial” contour names with **Short-range tractography contours** (compact:
**Short-range contours**). The historical SWM seed/ribbon used whole-volume GM/WM
maps without a cerebral-only exclusion. Selection does not certify superficial
white matter or U-fibre identity. The [source-compartment screening record](../TRACT_SPACE_PROVENANCE.md#swm-source-compartment-screening)
is evidence for this limitation, not anatomical validation of any contour.
Lesson endpoint subsets do not independently validate anatomy. Opening and closing
prose disclose this boundary; Model & sources retains it for every applicable scene.

## Packaged supplementary visuals (`public/media/lessons/retina-to-v1/`)

All four packaged SVG files are stored locally under AGPL-3.0-only, generate zero
external network requests, contain zero `<script>`, event handlers, or external/data
URIs, and declare non-empty alt text, captions, and credits in `src/lessons/library.json`
and lesson frontmatter:

| Visual ID | Packaged path | Method and empirical basis |
|---|---|---|
| `eye-optics-layers` | `media/lessons/retina-to-v1/eye-optics-and-retinal-layers.svg` | Self-contained dark-mode vector diagram pairing a horizontal left-eye schematic of lens inversion onto nasal/temporal hemiretinas, fovea, and nasal optic disc with an enlarged inverted retinal stack (photoreceptors, horizontal, bipolar, amacrine, ganglion cells; Wässle 2004; Masland 2012). |
| `receptor-lgn-channels` | `media/lessons/retina-to-v1/retinal-photoreceptor-and-lgn-channels.svg` | Self-contained dark-mode dual plate comparing schematic human foveal cone vs. peripheral rod eccentricity topography and the zero-photoreceptor optic disc blind spot (Curcio et al. 1990) against the six-layer LGN segregating contralateral nasal (1, 4, 6) and ipsilateral temporal (2, 3, 5) inputs across M, P, and K channels with V1 feedback (Nassi & Callaway 2009; Sherman & Koch 1986). |
| `v1-retinotopy-plate` | `media/lessons/retina-to-v1/v1-retinotopy-magnification.svg` | Self-contained dark-mode schematic mapping upper/lower contralateral visual quadrants across the calcarine sulcus onto log-magnified V1 cortical territory alongside a compact V1 orientation-tuning inset (Benson et al. 2012; Hubel & Wiesel 1962). |
| `early-vision-circuit` | `media/lessons/retina-to-v1/early-vision-architecture.svg` | Self-contained dark-mode recurrent systems diagram summarizing staged transformation and feedback from Eye/Retina through Chiasm/LGN (`~30–50 ms`) and V1/V2/V3 (`~50–80 ms`) into branching Dorsal (`~65–115 ms`) and Ventral (`~85–130 ms`) networks linked by `VOF` (Felleman & Van Essen 1991; Schmolesky et al. 1998; Foxe & Simpson 2002). |

## Schematic lesion & landmark markers (`fidelity.lesson-annotations`)

Scenes 4, 5, and 9 display schematic 3D annotations inside the single `mniGroup`
RAS-millimetre coordinate frame and declare `fidelity.lesson-annotations`:

| Scene | Marker ID | Kind & MNI mm | Scientific basis & limit |
|---|---|---|---|
| Scene 4 (`optic-radiation`) | `meyers-loop-locus` | `locus` `[-35, -26, -6]`, `radiusMm: 8` | Approximate left temporal-lobe anterior sweep of Meyer's loop carrying inferior-retinal upper-field fibres around the temporal horn (Maciag et al. 2024); schematic annotation alongside population streamlines. |
| Scene 5 (`v1-arrival`) | `calcarine-sulcus-l` | `sulcus` trace `[[-7, -100, -1.5] ... [-12.5, -60, 3]]` | Schematic centerline along Left Jülich V1 separating the upper calcarine bank (lower visual field) from the lower calcarine bank (upper visual field); illustrative centerline rather than individual sulcal segmentation. |
| Scene 9 (`conclusion` cues) | `lesion-nerve-r`, `lesion-chiasm-c`, `lesion-tract-r`, `lesion-meyer-r` | `lesion` spheres `[22, 38, -26]` (r=7), `[0, 2, -12]` (r=7), `[14, -12, -10]` (r=7), `[35, -26, -6]` (r=8) | Pedagogical lesion approximations illustrating monocular right blindness, bitemporal hemianopia, left homonymous hemianopia, and left superior quadrantanopia; not patient MRI scans. |

## Section and scene review

| Section | Review conclusion |
|---|---|
| Title, intro & objectives (`A`–`E`) | Frames vision as active optical, retinal, and cortical transformation; poses an opening `predict` callout (`left homonymous hemianopia`); states five observable objectives (`A`–`E`); discloses short-range contour boundaries up front. |
| Topic entry (`orientation`) | Unnumbered orbiting entry (`mode: look`, `turntable: 3.5`, `legend: off`, no labels, `cutaway: 0`) displaying bilateral eyes, chiasm, LGN, optic radiation, V1, V2, V3v, V3d, and 794 shared-early short-range contours (with 445 matching association contours hidden). |
| Scene 1 (`eye-and-retina`) | Splits out dedicated eye & retinal coverage using the upgraded translucent 3D eye globes, cornea, iris, lens, split hemiretina cups, fovea, RNFL arcs, and nasal optic discs; activates `anterior.optics` shared-bar inversion rays (`retinal-optics-inversion`) and retinal focus (`fovea-to-optic-disc`), pairs `eye-optics-layers` inline, declares `fidelity.lesson-demos`, and embeds the illustrative `receptive-field` `atlas-demo` plus `boundary` callout. |
| Scene 2 (`nasal-crossing`) | Focuses strictly on partial decussation at the translucent optic chiasm with left-hemifield optical sorting cue (`left-hemifield-sort`), crossing-axon isolation cue (`crossing-vs-uncrossed`), and collapsible `check` callout contrasting optic nerve vs. optic tract lesions. |
| Scene 3 (`lgn-relay`) | Presents bilateral LGN with 22 adjacent short-range contours, incoming anterior context, and outgoing optic radiation; pairs `receptor-lgn-channels` inline; adds `lgn-to-v1-timing` cascade cue (`~35 → 55 ms`) and `retrieval` check on hemifield convergence across layers. |
| Scene 4 (`optic-radiation`) | Left-only full-hemisphere cortex (`cutaway: 0`) framing the independently tracked left optic radiation, `meyers-loop-locus`, `meyers-loop-focus` cue, and `predict` callout on right Meyer's loop → left superior quadrantanopia while disclosing mirrored right OR limits. |
| Scene 5 (`v1-arrival`) | Left-only `cutaway: 0` medial view along `calcarine-sulcus-l` with 259 short-range and 138 association (`67` ILF, `71` IFOF) contours touching V1, `~35 → 58 ms` cascade, `v1-retinotopy-plate` inline diagram, `v1-local-outputs` `connects-between` cue (`109` short-range contours bridging V1↔V2/V3), and `check` callout reconstructing conserved vs. transformed features. |
| Scene 6 (`extrastriate-branching`) | Opens with a clean left-only `connects-within` handoff (`148` short-range + `10` VOF, zero dangling strands) and `~55 → 88 ms` cascade; pairs `early-vision-circuit` inline; Cue 1 (`extrastriate-long-bridges`) expands to `399` short-range and `376` association contours (`133` ILF, `140` IFOF, `103` VOF); pairs `transfer` callout and exact `boundary` callout disclosing 2 mm/0.5 mm endpoint classification and 50/50 / zero-mean activity limits. |
| Scene 7 (`ventral-stream`) | Left-only `cutaway: 0` ventral stream (`fibre-filter.ventral`: `511` short-range + `381` association; `~60 → 125 ms` cascade) and settled `ventral-fusiform-focus` `connects-within` cue (`167` short-range, `9` VOF, `1` ILF), framing object quality and vision for perception. |
| Scene 8 (`dorsal-stream`) | Left-only `cutaway: 0` dorsal stream (`fibre-filter.dorsal`: `940` short-range + `559` association; `~55 → 115 ms` cascade), `dorsal-visuomotor-focus` `connects-within` cue (`342` short-range, `3` VOF), and `check` callout contrasting vision for action with stream interaction. |
| Scene 9 (`conclusion`) | Reprises opening bilateral overview (`mode: look`, `794` short-range contours, `~15 → 80 ms` cascade, `fidelity.lesson-demos`), resolves the opening left-hemianopia puzzle, embeds the interactive `visual-field-lesion` `atlas-demo` synchronized with 4 schematic 3D lesion cues (`lesion-optic-nerve`, `lesion-optic-chiasm`, `lesion-right-tract`, `lesion-meyers-loop`), and closes with a cumulative `retrieval` check and mixed-fidelity disclosure. |

## Teaching-claim evidence

The records below were verified during the original lesson review (2026-07-22) and the
2026-12-17 Schema v2 expansion. Species, method, and population limits remain part of
the supported scope.

| Lesson claim area | Evidence and scope |
|---|---|
| Human photoreceptor eccentricity topography (foveal cones vs. peripheral rods and optic disc) | [Curcio et al. 1990](https://doi.org/10.1002/cne.902920402) (*J Comp Neurol* 292(4):497–523) maps human rod and cone topography across eccentricity, establishing the sharp central foveal cone peak, peripheral rod ring, and receptor-free optic disc. |
| Inverted retinal laminar organization and parallel bipolar/ganglion circuits | [Wässle 2004](https://doi.org/10.1038/nrn1497) (*Nat Rev Neurosci* 5(10):747–757) and [Masland 2012](https://doi.org/10.1016/j.neuron.2012.10.002) review parallel retinal processing across photoreceptors, horizontal, bipolar, amacrine, and ganglion cells. [Kuffler 1953](https://doi.org/10.1152/jn.1953.16.1.37) established concentric center-surround organization in mammalian retinal ganglion cells. |
| Partial decussation and hemifield organization | [Jeffery 2001](https://doi.org/10.1152/physrev.2001.81.4.1393) reviews optic-chiasm architecture and development, supporting nasal crossing and temporal non-crossing (not the schematic 3D curve coordinates). |
| LGN layering and parallel M/P/K channels | [Nassi & Callaway 2009](https://doi.org/10.1038/nrn2619) reviews parallel primate pathways from retina through six-layer LGN to V1. [Hendry & Reid 2000](https://doi.org/10.1146/annurev.neuro.23.1.127) reviews the heterogeneous koniocellular pathway. |
| LGN as a regulated relay | [Sherman & Koch 1986](https://doi.org/10.1007/BF00235642) reviews state-dependent cortical and brainstem modulation of retinogeniculate transmission. |
| Optic-radiation organization and clinical visual-field localization | [Maciag et al. 2024](https://doi.org/10.1148/rg.230081) (*RadioGraphics* 44(2)) reviews visual-pathway anatomy and radiologic/clinical visual-field correlations across optic nerve, chiasm, tract, and Meyer's loop. Individual fibre course and lesion expression vary. |
| V1 receptive fields, orientation selectivity, and binocular interaction | [Hubel & Wiesel 1962](https://doi.org/10.1113/jphysiol.1962.sp006837) reports foundational cat V1 orientation and simple/complex physiology; cited explicitly as animal physiology rather than human single-cell recording. |
| Human V1 retinotopy and foveal cortical magnification | [Benson et al. 2012](https://doi.org/10.1016/j.cub.2012.09.014) links human V1 retinotopic organization and cortical magnification to calcarine surface topology; displayed V1 shells remain population boundaries rather than an individual's functional map. |
| Distributed extrastriate processing, VOF, and chronometric onset windows | [Felleman & Van Essen 1991](https://doi.org/10.1093/cercor/1.1.1-a) synthesizes distributed recurrent cortical hierarchy; [Yeatman et al. 2014](https://doi.org/10.1073/pnas.1418503111) (*PNAS* 111(48):E5214–E5223) characterizes the human Vertical Occipital Fasciculus (`VOF`); [Schmolesky et al. 1998](https://doi.org/10.1152/jn.1998.79.6.3272) (*J Neurophysiol* 79(6):3272–3278) and [Foxe & Simpson 2002](https://doi.org/10.1007/s00221-001-0906-7) (*Exp Brain Res* 142(1):139–150) establish rapid onset timing progression across early visual areas while underscoring parallel overlap rather than a strict serial relay. |
| Ventral-stream object quality & dorsal-stream visuomotor frameworks | [Kravitz et al. 2013](https://doi.org/10.1016/j.tics.2012.10.011), [Grill-Spector & Weiner 2014](https://doi.org/10.1038/nrn3747), [Born & Bradley 2005](https://doi.org/10.1146/annurev.neuro.26.041002.131052), [Kravitz et al. 2011](https://doi.org/10.1038/nrn3008), [Mishkin, Ungerleider & Macko 1983](https://doi.org/10.1016/0166-2236%2883%2990190-X), and [Goodale & Milner 1992](https://doi.org/10.1016/0166-2236(92)90344-8) support evolving perception-vs.-action network frameworks without one-region/one-function claims. |

## Glossary teaching-claim check — 2026-12-17

The lesson reuses the three project-authored global glossary terms (`lgn`, `v1`, and
`optic-radiation`, documented from the 2026-10-16 check) and defines 10 original local
plain-text terms (`photoreceptors`, `fovea`, `optic-disc`, `receptive-field`,
`optic-chiasm`, `magnocellular`, `parvocellular`, `meyers-loop`, `retinotopy`,
`cortical-magnification`). All local definitions are concise paraphrases grounded in
the verified primary reviews above; they add no geometry, functional maps, or
physiological parameter claims.

## Representation dependencies and publication limits

- The anterior schematic draws translucent eye globes (cornea, iris, lens, split
  nasal/temporal hemiretina cups, fovea, RNFL arcs, nasal optic disc), a translucent
  optic chiasm, four hemifield-colored neural strands, and optional `anterior.optics`
  inversion rays (`fidelity.anterior-pathway`); coordinates, dimensions, strand
  separation, and dot timing remain illustrative.
- Optic-radiation, V1, extrastriate, ventral, and dorsal teaching scenes show the
  independently derived left-hemisphere geometry under `cutaway: 0` hemisphere-matched
  midsagittal cortical clipping; the atlas's mirrored right optic radiation remains
  documented and hidden in Scenes 4–8 (visible only in bilateral overviews/conclusion).
- Checked endpoint counts (`fibre_endpoints.json`, 157 Jülich-Brain v3.0.3 MPM regions):
  - bilateral shared-early overview & conclusion (`touches-any` `[V1, V2, V3d, V3v]`):
    445 association (hidden) and 794 short-range contours (960 known, 10 unknown, 269
    ambiguous);
  - bilateral LGN query: 0 association and 22 short-range contours (14 known, 7 unknown,
    1 ambiguous);
  - left-only V1 query: 138 association (`67` ILF, `71` IFOF) and 259 short-range contours
    (328 known, 3 unknown, 66 ambiguous); `connects-between` V1↔`[V2, V3v, V3d]`: 109
    short-range contours (109 known);
  - left-only 8-region extrastriate opening (`connects-within`): 10 VOF and 148
    short-range contours (158 known); Cue 1 (`touches-any`): 376 association (`133` ILF,
    `140` IFOF, `103` VOF) and 399 short-range contours (621 known, 4 unknown, 150
    ambiguous);
  - left-only ventral preset: 381 association (`114` ILF, `137` IFOF, `130` VOF) and 511
    short-range contours (703 known, 3 unknown, 186 ambiguous); Cue 1 (`connects-within`):
    10 association (`1` ILF, `9` VOF) and 167 short-range contours (177 known);
  - left-only dorsal preset: 559 association (`122` ILF, `135` IFOF, `32` SLF1, `15` SLF2,
    `6` SLF3, `98` VOF, `151` MdLF) and 940 short-range contours (1,200 known, 6 unknown,
    293 ambiguous); Cue 1 (`connects-within`): 3 VOF and 342 short-range contours (345 known).

## M1 Lesson-Note Log — 2026-12-20

- **Starter `entityNotes` (6 frontmatter entries):** concise contextual card notes for `landmark.optic-chiasm`, `region.lgn`, `pathway.optic-radiation`, `region.v1`, `region.mt`, and `region.fg4`, grounded in the verified primary sources above (Jeffery 2001; Nassi & Callaway 2009; Sherman & Koch 1986; Maciag et al. 2024; Benson et al. 2012; Hubel & Wiesel 1962; Born & Bradley 2005; Kravitz et al. 2013; Grill-Spector & Weiner 2014). `region.fg4` is scoped as a participating lateral fusiform node in distributed ventral-stream networks rather than an isolated module.

## Maintenance rule

When lesson prose changes a scientific, clinical, functional, or historical claim,
update this record and verify the exact source before merging. When the displayed
representation or its limitation changes, update both this record and the applicable
core traceability and fidelity records. Keep work status and approval evidence in the
GitHub Issue/PR rather than presenting an approved plan as shipped behavior.
