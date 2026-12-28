# Data sources, licenses, and citations

The [GNU Affero General Public License v3.0](LICENSE), identified by SPDX as
`AGPL-3.0-only`, applies only to original project code and documentation. It
does **not** replace the licenses and data-use terms below. This inventory is
project documentation, not legal advice.

The hosted viewer is intended for noncommercial research, education, and
personal use. Its Jülich-Brain-derived assets are licensed for noncommercial
use only. Contact the relevant rights holders before any commercial use.
Scientific interpretation and model limitations are inventoried separately in
[`docs/SCIENTIFIC_TRACEABILITY.md`](docs/SCIENTIFIC_TRACEABILITY.md).

## License map

| Project files | Source | Terms |
|---|---|---|
| `src/lessons/retina-to-v1.md`, `src/lessons/face-recognition.md`, `src/lessons/library.json` | Original project lesson prose and library metadata; citations, teaching claims, and review limits in `docs/lessons/retina-to-v1-validation.md` and `docs/lessons/face-recognition-validation.md` | [AGPL-3.0-only](LICENSE); displayed atlas assets and lesson media retain their separate terms below |
| `public/media/lessons/retina-to-v1/*.svg` (4 plates) | Original self-contained SVG instructional schematics authored for the Early Vision lesson (optics, photoreceptor/LGN layers, V1 retinotopy, early streams) | [AGPL-3.0-only](LICENSE) |
| `public/media/lessons/face-recognition/*` (`core-to-extended-architecture.svg`, `face-upright-a.png`, `composite-top-a.png`, `composite-bottom-b.png`, `hemifield-split-v1.png`, `spatial-frequency-v1-v2.png`) | Original vector schematic (`core-to-extended-architecture.svg`) plus synthetically generated studio face portraits (`Portrait A`/`Portrait B`) and offline NumPy/SciPy filtered derivatives documented in `docs/lessons/face-recognition-validation.md` (exact image-generation prompts and offline Python filtering/compositing scripts are not checked into this repository) | [AGPL-3.0-only](LICENSE) |
| `public/models/brain_mni.glb` | MNI152NLin2009cAsym brain mask via TemplateFlow | MNI notice reproduced below |
| `public/data/regions.json`, `public/data/julich_regions.json`, `public/data/regions_default.glb` (90 meshes), `public/data/regions/*.glb` (224 optional meshes) | Jülich-Brain Atlas v3.0.3 maximum probability map plus licensed XML identities and terminology hierarchy | [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/) |
| `public/data/tracts.json`, `public/data/tracts.bin`, `public/data/tracts_metadata.json` | HCP-1065 population-averaged tractography atlas and its geometry-free runtime projection | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) and WU-Minn HCP Open Access Data Use Terms |
| `public/data/tract_activity.json`, `public/data/fibre_filter_presets.json` | Project-authored activity assumptions, source links, and endpoint-query presets; no anatomical geometry | [AGPL-3.0-only](LICENSE) |
| `public/data/fibre_endpoints.json` | Categorical assignments combining the Jülich-Brain v3.0.3 MPM with HCP-1065 association/SWM contour endpoints | [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/), [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/), and WU-Minn HCP Open Access Data Use Terms |
| `public/data/entities.json`, `public/data/fidelity.json` | Project-authored stable bindings and scientific-disclosure metadata; no anatomical geometry | [AGPL-3.0-only](LICENSE) |
| `public/data/or_fibres.json`, `public/data/or_fibres.bin`, `public/data/swm_fibres.json`, `public/data/swm_fibres.bin` | HCP-1065 population template processed with DSI Studio | WU-Minn HCP Open Access Data Use Terms |
| `docs/assets/org-avatar.png`, `public/favicon.ico`, `public/favicon-32x32.png`, `public/apple-touch-icon.png` | Viewer-derived rendering of the MNI cortical surface and HCP-derived tracts | Source terms above; adapted artwork under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) and HCP terms |

## Viewer icon and favicon artwork

The organization avatar and favicons are cropped and resized from a lateral
render made by this viewer. The render contains `brain_mni.glb`, selected fibres
from `tracts.json`, and `or_fibres.json`; region meshes and schematic anterior
elements are not shown. The project adjusted framing, contrast, and output size
for legibility but did not alter the underlying anatomical geometry.

Because the composite incorporates HCP-1065 atlas material, the icon files are
distributed under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)
and the WU-Minn HCP terms, with the MNI notice and source acknowledgments below.

## MNI152NLin2009cAsym cortical surface

`public/models/brain_mni.glb` is a marching-cubes shell generated from the
1 mm MNI152NLin2009cAsym brain mask distributed through
[TemplateFlow](https://github.com/templateflow/tpl-MNI152NLin2009cAsym). The
project converted the mask to a surface, converted that surface to glTF, and
decimated it for browser rendering.

Citations:

- Fonov V, Evans AC, Botteron K, Almli CR, McKinstry RC, Collins DL. Unbiased
  average age-appropriate atlases for pediatric studies. *NeuroImage*.
  2011;54(1):313–327. <https://doi.org/10.1016/j.neuroimage.2010.07.033>
- Ciric R, Thompson WH, Lorenz R, et al. TemplateFlow: FAIR-sharing of
  multi-scale, multi-species brain models. *Nature Methods*.
  2022;19(12):1568–1571. <https://doi.org/10.1038/s41592-022-01681-2>

The source template carries this notice:

> Copyright (C) 1993–2004 Louis Collins, McConnell Brain Imaging Centre,
> Montreal Neurological Institute, McGill University.
>
> Permission to use, copy, modify, and distribute this software and its
> documentation for any purpose and without fee is hereby granted, provided
> that the above copyright notice appear in all copies. The authors and McGill
> University make no representations about the suitability of this software
> for any purpose. It is provided “as is” without express or implied warranty.
> The authors are not responsible for any data loss, equipment damage,
> property loss, or injury to subjects or patients resulting from the use or
> misuse of this software package.

## Jülich-Brain region surfaces

`public/data/regions.json`, `public/data/julich_regions.json`,
`public/data/regions_default.glb` (90 meshes), and `public/data/regions/*.glb`
(224 optional meshes) are adapted from the **Jülich-Brain Atlas,
cytoarchitectonic maps v3.0.3** maximum probability map and its licensed XML and
terminology hierarchy. The project extracted all 157 base regions as 314 real
left/right marching-cubes surfaces and simplified them for web rendering. The
complete catalog retains source XML IDs/names, bilateral MPM labels, six
GapMaps, and all 155 licensed hierarchy path occurrences. Six XML identities have
no hierarchy leaf and are marked unresolved rather than assigned invented edges.
The legacy 45-region manifest remains unchanged for default Atlas presentation, while `public/data/fibre_endpoints.json` classifies contour endpoints against all 157 Jülich-Brain v3.0.3 MPM regions (314 bilateral labels).
These files are modified data, not original atlas files.

Source and citation:

- Dataset: <https://search.kg.ebrains.eu/instances/d69b70e2-3002-4eaf-9c61-9c56f019bbc8>
- Amunts K, Mohlberg H, Bludau S, Zilles K. Julich-Brain: A 3D probabilistic
  atlas of the human brain’s cytoarchitecture. *Science*.
  2020;369(6506):988–992. <https://doi.org/10.1126/science.abb4588>

The source dataset and these adapted region assets are licensed under
[Creative Commons Attribution-NonCommercial-ShareAlike 4.0 International](https://creativecommons.org/licenses/by-nc-sa/4.0/).
Redistribution must preserve attribution, identify modifications, remain
noncommercial, and license adapted material under compatible ShareAlike terms.
No endorsement by the atlas authors or EBRAINS is implied.

## HCP-1065 tractography atlas

`public/data/tracts.json` (with binary coordinates in `public/data/tracts.bin`) contains selected, range-extracted, and resampled
streamlines from the **HCP-1065 Population-Averaged Tractography Atlas** release
`hcp1065`. `public/data/tracts_metadata.json` is a geometry-free projection of that
file's source/space fields and each displayed tract's identity, presentation group,
color, and point count; it retains the same attribution and terms. The source and
retained world coordinates are ICBM 2009a Nonlinear Asymmetric, RAS+ millimetres;
no 2009a→2009c point conversion was applied. These files are modified data, not the
original atlas distribution.

Source and citation:

- Dataset record: <https://brain.labsolver.org/hcp_trk_atlas.html>
- Exact source release: <https://github.com/data-others/atlas/releases/download/hcp1065/hcp1065_avg_tracts_trk.zip>
- Yeh F-C. Population-based tract-to-region connectome of the human brain and
  its hierarchical topology. *Nature Communications*. 2022;13:4933.
  <https://doi.org/10.1038/s41467-022-32595-4>

The atlas and these adapted tract data are licensed under
[Creative Commons Attribution-ShareAlike 4.0 International](https://creativecommons.org/licenses/by-sa/4.0/).
They also derive from WU-Minn HCP data and remain subject to the
[WU-Minn HCP Consortium Open Access Data Use Terms](https://www.humanconnectome.org/study/hcp-young-adult/document/wu-minn-hcp-consortium-open-access-data-use-terms).

`public/data/tract_activity.json` is separate project-authored metadata. It does
not add direction to the atlas data: it records the viewer's explicit 50/50
assumption, endpoint-label heuristics, illustrative event parameters, and the
scientific sources reviewed for each displayed bundle.

`public/data/entities.json` and `public/data/fidelity.json` are project-authored
lesson/disclosure metadata. Their stable renderer bindings, status terms, summaries,
and source links do not relicense or add anatomy to the referenced MNI, Jülich, or
HCP-derived assets; those assets remain governed by their source terms above.

## Fibre endpoint classifications and presets

`public/data/fibre_endpoints.json` (`504,780` bytes, SHA-256 `718db2b4b757a0af0d1b6ce8c0db59070066483c0af4d97a0c9866b8f962b6dd`) is an adapted data artifact generated from the exact Jülich-Brain v3.0.3 maximum-probability NIfTI, `tracts.json`, and `swm_fibres.json` (GitHub [Issue #59](https://github.com/brain-atlas/brain-atlas.github.io/issues/59)). The project classifies each of the 35,760 stored geometric endpoints against **all 157 Jülich-Brain v3.0.3 MPM areas** (314 bilateral labels; `entities: 158` = `null` + 157 regions, `candidateSets: 651`) as a supported atlas label, ambiguous, or unknown and records method, source-grid, hash, distance, candidate, fibre-quality, and preset-count metadata. It redistributes no source NIfTI. The exact NIfTI source, citation, and CC BY-NC-SA 4.0 terms are the same as for the region surfaces above and cover **all 157 classified Jülich-Brain v3.0.3 MPM areas**. The association input retains CC BY-SA 4.0 and WU-Minn HCP obligations; the SWM input retains the WU-Minn HCP terms. The combined artifact therefore remains noncommercial, requires attribution and ShareAlike treatment covering all 157 classified areas, and remains subject to the WU-Minn HCP terms.

`public/data/fibre_filter_presets.json` is project-authored query metadata distributed
under AGPL-3.0-only. Its region IDs refer to the adapted data but add no geometry. The
runtime's all/touches/within/between subsets are views of the combined source data and
do not change the underlying licenses or establish anatomical connectivity.

## HCP-1065-template-derived fibres

`public/data/or_fibres.json` (with binary coordinates in `public/data/or_fibres.bin`) was generated with DSI Studio from the exact official
HCP-1065 1 mm `ICBM152_adult.1mm.fz`, whose source record identifies nonlinear
ICBM152 2009a. The release-companion T1 indicates the asymmetric variant, but a
direct FIB build binding was not retained. Tracking used thresholded
Jülich-Brain V1 and LGN ROI NIfTIs from the 2009c grid with identical qform/sform
code 4 world matrices. The project arc-length resampled each fibre and removed
three streamlines under its >18 mm V1-centroid rule. The viewer mirrors the
resulting left-hemisphere fibres at runtime to depict the right optic radiation.

`public/data/swm_fibres.json` (with binary coordinates and length metrics in `public/data/swm_fibres.bin`) was generated from the same FIB using a 2009c
historically named superficial-WM seed derived from TemplateFlow GM/WM probability maps with matched
qform/sform world matrices. The project retained short streamlines with both
unrounded endpoints in a dilated whole-volume GM ribbon, deterministically sampled and
resampled contours, and stored original and local-neighbour mean length measures
used by the activity texture. These are real bilateral data and are not mirrored.
Neither FIB-derived asset underwent a 2009a→2009c template warp; its decoded
RAS+ coordinate frame was retained through resampling. The SWM GM/WM seed and
ribbon used whole-volume maps, not a cerebral-only exclusion; ribbon retention is
not certification of superficial cerebral white matter. Public presentation calls
this unchanged asset **Short-range tractography contours** (compact: **Short-range
contours**); `swm` filenames and IDs retain their historical meaning. Renaming does
not change geometry, derivation, data terms, or redistribution scope.

### Local-only anatomical screening reference

The offline `audit swm-domains` command additionally uses the TemplateFlow carpet
map at repository revision `15d7c02160f79f5218d2545b4febebeecc11531d`,
[OSF record](https://api.osf.io/v2/files/5bc6475753cec40019ade131/), 451,304 bytes,
SHA-256 `52eded597985fee7806699dfd276d32b1d53293dff04326773e4fe84864752c7`.
It performs categorical lookup on existing displayed points only. The
[published repository notice](https://raw.githubusercontent.com/templateflow/tpl-MNI152NLin2009cAsym/15d7c02160f79f5218d2545b4febebeecc11531d/LICENSE)
is retained with local inputs. Exact upstream segmentation construction and rights
remain unresolved; approval `brain-atlas-n401` permits bounded local screening,
not a third-party rights waiver. Neither the carpet volume nor its per-contour
classifications/overlays are distributed. This source does not generate or replace
any shipped geometry, and the public asset terms remain unchanged. Source label
255 remains combined Cerebellum and Midbrain, not anatomical ground truth.
[Methods and limitations](docs/TRACT_SPACE_PROVENANCE.md#swm-source-compartment-screening)
distinguish descriptive counts from validated tissue membership.

### Recovered FIB-derived asset reproducibility

Checked offline preparation and post-processing reproduce the pre-packing
OR and SWM `generatorOutput` JSON identities byte-for-byte from exact, non-redistributed recovered TrackVis
intermediates, and `scripts/pack-binary-assets.mjs` losslessly packs them into the runtime `.json` + `.bin` assets. User-run DSI replays with the registered private executable did not
recreate those intermediates: OR remained class 4 (`216` raw/`215` retained, with
a clean repeat of `234`/`233`, versus recovered `223`/`220`), and SWM remained
class 3 after producing `200,000` raw tracts and the required `15,000`-fibre output
shape with different geometry and bytes. Decision `brain-atlas-3ct` preserves these
classes and authorizes no replacement. The DSI executable, HCP FIB, recovered
intermediates, replay outputs, and full logs remain private, access-controlled, and
outside the distributed repository. These reproducibility records do not alter the
source terms, attribution, or redistribution obligations below.

Source and methods citations:

- HCP-1065 Young Adult Fiber Templates:
  <https://brain.labsolver.org/hcp_template.html>
- Exact 1 mm FIB release:
  <https://github.com/data-others/atlas/releases/download/hcp1065/ICBM152_adult.1mm.fz>
- Exact Jülich-Brain v3.0.3 left [hOc1/V1](https://raw.githubusercontent.com/canlab/Neuroimaging_Pattern_Masks/master/Atlases_and_parcellations/2020_JulichBrain_v3.0.3/probabilistic_maps_pmaps_157areas/Area-hOc1/Area-hOc1_pmap_l_N10_nlin2ICBM152asym2009c_4.2_public_258e8c1d846f92be76922b20287344ae.nii.gz)
  and [CGL/LGN](https://raw.githubusercontent.com/canlab/Neuroimaging_Pattern_Masks/master/Atlases_and_parcellations/2020_JulichBrain_v3.0.3/probabilistic_maps_pmaps_157areas/CGL/CGL_pmap_l_N10_nlin2ICBM152asym2009c_10.0_public_5958c3f5255df1271eaa5a8672e39510.nii.gz)
  probability-map files used to derive the OR masks. Their Jülich terms remain
  CC BY-NC-SA 4.0 as stated above.
- Exact TemplateFlow 2009c [GM](https://templateflow.s3.amazonaws.com/tpl-MNI152NLin2009cAsym/tpl-MNI152NLin2009cAsym_res-01_label-GM_probseg.nii.gz)
  and [WM](https://templateflow.s3.amazonaws.com/tpl-MNI152NLin2009cAsym/tpl-MNI152NLin2009cAsym_res-01_label-WM_probseg.nii.gz)
  probability maps used to derive the SWM seed and endpoint ribbon. Their MNI
  terms are reproduced above.
- Yeh F-C. Population-based tract-to-region connectome of the human brain and
  its hierarchical topology. *Nature Communications*. 2022;13:4933.
  <https://doi.org/10.1038/s41467-022-32595-4>
- Yeh F-C, Tseng W-YI. NTU-90: A high angular resolution brain atlas
  constructed by q-space diffeomorphic reconstruction. *NeuroImage*.
  2011;58(1):91–99. <https://doi.org/10.1016/j.neuroimage.2011.06.021>
- Yeh F-C. DSI Studio: an integrated tractography platform and fiber data hub
  for accelerating brain research. *Nature Methods*. 2025;22(8):1617–1619.
  <https://doi.org/10.1038/s41592-025-02762-8>

These derived files are distributed under the
[WU-Minn HCP Consortium Open Access Data Use Terms](https://www.humanconnectome.org/study/hcp-young-adult/document/wu-minn-hcp-consortium-open-access-data-use-terms).
Recipients must:

- not attempt to identify or contact HCP subjects;
- comply with applicable institutional rules and human-subject requirements;
- redistribute original or derived HCP data only under the same terms;
- acknowledge WU-Minn HCP in public results or algorithms that benefited from
  the data; and
- cite the relevant HCP acquisition and processing publications.

Consult the linked terms for the complete conditions. Exact source hashes,
affines, recovered tracking commands, output correspondence, and numeric
coordinate-correspondence checks are recorded in
[`docs/TRACT_SPACE_PROVENANCE.md`](docs/TRACT_SPACE_PROVENANCE.md).

## Required HCP acknowledgment and citations

Public presentations and distributions using HCP-derived data should include
the acknowledgment prescribed by the WU-Minn HCP Consortium:

> Data were provided [in part] by the Human Connectome Project, WU-Minn
> Consortium (Principal Investigators: David Van Essen and Kamil Ugurbil;
> 1U54MH091657) funded by the 16 NIH Institutes and Centers that support the
> NIH Blueprint for Neuroscience Research; and by the McDonnell Center for
> Systems Neuroscience at Washington University.

For this viewer’s diffusion-derived assets, the HCP’s
[citation guidance](https://www.humanconnectome.org/study/hcp-young-adult/document/hcp-citations)
supports citing the overview and relevant diffusion-method publications:

- Van Essen DC, Smith SM, Barch DM, Behrens TEJ, Yacoub E, Ugurbil K, for the
  WU-Minn HCP Consortium. The WU-Minn Human Connectome Project: An overview.
  *NeuroImage*. 2013;80:62–79.
  <https://doi.org/10.1016/j.neuroimage.2013.05.041>
- Sotiropoulos SN, Jbabdi S, Xu J, et al. Advances in diffusion MRI acquisition
  and processing in the Human Connectome Project. *NeuroImage*.
  2013;80:125–143. <https://doi.org/10.1016/j.neuroimage.2013.05.057>

No source institution or contributor endorses this project.

## Optional local browser-LLM model weights (opt-in CloudFront mirror, not bundled)

These optional quantized model weights are **not** bundled with the repository,
the GitHub Pages static artifact, or the standalone executable, and they are
distinct from the neuroanatomical atlas datasets above. No external model
weights are downloaded unless a user explicitly opens **AI Assistant** and
clicks **Download & enable model** (mirror requests include the selected model
path on CloudFront and shards cache in OPFS until cleared). Users may instead
load local `.gguf` file(s) from disk with zero external weight traffic
(same-origin runtime JS/WASM still loads locally, as do cache checks/clears).

Mirror origin: `https://d1cnhgeb5miioy.cloudfront.net/models` (read-only OAC
CloudFront distribution over S3 prefix `/models/*`). Client code verifies each
pinned `manifest.json` SHA-256 and every shard's byte length, `GGUF` magic, and
SHA-256 digest before passing detached `Blob` slices to Wllama. Software
runtime notices (`@wllama/wllama` `4.1.0`, `llama.cpp`, and vendored
`browser-llm-wasm@a0b2015` primitives including the Blood WASM core) appear in
[`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).

| Model ID | Source & holder | License | Shards | Total bytes | Pinned digests | Hosted notice URLs |
|---|---|---|---:|---:|---|---|
| `qwen3-1.7b` (default) | `unsloth/Qwen3-1.7B-GGUF` (`Copyright 2024 Alibaba Cloud`) | Apache License 2.0 (`Apache-2.0`; permissive, FSF-compatible with `AGPL-3.0-only`) | 16 | `1107411424` | `sourceSha256`: `b139949c5bd74937ad8ed8c8cf3d9ffb1e99c866c823204dc42c0d91fa181897`; `manifestSha256`: `57ab97232dbc671791adca36584ebc832544f39f051f0d31eb704eb8f339889f` | [`LICENSE`](https://d1cnhgeb5miioy.cloudfront.net/models/qwen3-1.7b/LICENSE), [`CHANGES.txt`](https://d1cnhgeb5miioy.cloudfront.net/models/qwen3-1.7b/CHANGES.txt) |
| `lfm2.5-1.2b` | `LiquidAI/LFM2.5-1.2B-Instruct-GGUF` (`Liquid AI, Inc.`) | LFM Open License v1.0 (`LFM-1.0`; commercial cap below) | 11 | `730896448` | `manifestSha256`: `57f92f3064f8f76c6f0ff78596ef797aeaa36e01d82cbb087fc7ece9ea6208d9` | [`LICENSE`](https://d1cnhgeb5miioy.cloudfront.net/models/lfm2.5-1.2b/LICENSE), [`CHANGES.txt`](https://d1cnhgeb5miioy.cloudfront.net/models/lfm2.5-1.2b/CHANGES.txt) |

Key terms verified from primary sources (2026-12-21):

- **`qwen3-1.7b` (Apache License 2.0):** `Copyright 2024 Alibaba Cloud`; no
  upstream `NOTICE` file. The mirror hosts the verbatim `LICENSE` and a §4(b)
  `CHANGES.txt` sharding notice alongside the 16 shards.
- **`lfm2.5-1.2b` (LFM Open License v1.0):** `Liquid AI, Inc.`; Apache-2.0-derived,
  **not** OSI-open-source. Commercial Use is capped at **`<$10,000,000 USD`**
  annual revenue across the **Legal Entity** as defined in §1 (including parent
  and affiliated entities connected through management power, ≥50% voting or
  equity ownership, or beneficial ownership). **§5(c)** exempts Qualified
  Non-Profit Organizations for Non-Commercial/Research purposes. **§1**
  separability excludes separable or interface-linked works, keeping these
  separately hosted external weights distinct from Brain Atlas's `AGPL-3.0-only`
  code. **§4(a)–(b)** notice requirements are satisfied via the hosted
  [`LICENSE`](https://d1cnhgeb5miioy.cloudfront.net/models/lfm2.5-1.2b/LICENSE)
  and
  [`CHANGES.txt`](https://d1cnhgeb5miioy.cloudfront.net/models/lfm2.5-1.2b/CHANGES.txt)
  files. **§11** provides for automatic termination on non-compliance.

## How to cite this viewer

Use [`CITATION.cff`](CITATION.cff) for the software citation. Cite the exact
release or commit used so the rendered code and data can be identified. A
publication using the anatomical content should also cite the relevant source
datasets and methods above; citing this viewer does not replace those citations.
