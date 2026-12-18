// Visual-pathway landmarks, authored in MNI152NLin2009cAsym RAS millimetres.
//   +x = right, +y = anterior, +z = superior   (standard MNI/RAS)
// The 2009c landmarks and decoded HCP-1065 2009a fibre world points share the
// runtime RAS-mm frame; src/main.js applies ONE proper transform to that frame.
// The posterior pathway (LGN -> V1) is real FIB-derived optic-radiation streamline
// data; only the anterior segment below (eye/retina -> chiasm -> LGN) is schematic.

// LGN and V1 endpoints/anchors align to mesh-vertex centroids derived from the
// Jülich-Brain v3.0.3 MPM in public/data/regions.json. Anterior visual tract and
// eye/retina geometry (globes, cornea, lens, hemiretinas, optical rays, chiasm,
// optic-nerve and optic-tract control points) remains schematic.
const LE = [-31, 63, -34], RE = [31, 63, -34];        // orbits (inferior to orbital frontal cortex)
const CHI = [0, 2, -12];                               // optic chiasm (midline, suprasellar)
const LGNL = [-23.7, -24.3, -7.9], LGNR = [23.6, -22.5, -7.7];
const V1L = [-9.4, -83.8, 1.9], V1R = [14.3, -80.3, 1.5];

export const EYE_ANATOMY = Object.freeze({
  radiusMm: 10,
  corneaRadiusMm: 5.4,
  corneaOffsetY: 6.4,
  irisInnerRadiusMm: 2.0,
  irisOuterRadiusMm: 4.4,
  irisOffsetY: 7.4,
  lensRadiusMm: 3.4,
  lensScaleY: 0.48,
  lensOffsetY: 5.5,
  retinaRadiusMm: 9.0,
  photoreceptorRadiusMm: 9.45,
  foveaOffset: Object.freeze([0, -8.9, 0]),
  opticDiscOffsetX: 2.3,
  opticDiscOffsetY: -8.65,
  eyes: Object.freeze([
    Object.freeze({ id: 'eye-left', side: 'L', center: Object.freeze([...LE]), nasalSign: 1 }),
    Object.freeze({ id: 'eye-right', side: 'R', center: Object.freeze([...RE]), nasalSign: -1 }),
  ]),
});

// Schematic anterior pathway depicting partial decussation (hemidecussation) at
// the optic chiasm, colored by visual hemifield:
//   - '#b678ea' (right visual hemifield -> left optic tract -> left LGN):
//       * right-eye nasal (medial) retina exits optic disc & crosses at CHI -> LGNL
//       * left-eye temporal (lateral) retina exits optic disc & stays ipsilateral -> LGNL
//   - '#ff5d54' (left visual hemifield -> right optic tract -> right LGN):
//       * left-eye nasal (medial) retina exits optic disc & crosses at CHI -> LGNR
//       * right-eye temporal (lateral) retina exits optic disc & stays ipsilateral -> LGNR
// Control points begin on each matching inner hemiretina cup, converge through the
// nasally shifted optic disc exit, and separate cleanly inside each nerve/tract.
// Crossing topology is biological (Jeffery 2001); coordinates, curvature, and
// separation are illustrative. There is intentionally no posterior schematic here —
// real streamlines carry the signal from LGN back to V1.
export const ANT_PATHS = [
  {
    id: 'right-nasal-to-left-lgn',
    hemifield: 'right',
    eye: 'R',
    retina: 'nasal',
    crossing: true,
    targetLgn: 'L',
    color: '#b678ea',
    cp: [[24.5, 57.5, -34], [28.0, 53.6, -34], [27.0, 48.0, -32.2], [16.5, 30, -21.5], CHI, [-13.5, -11, -10.2], LGNL],
  },
  {
    id: 'left-temporal-to-left-lgn',
    hemifield: 'right',
    eye: 'L',
    retina: 'temporal',
    crossing: false,
    targetLgn: 'L',
    color: '#b678ea',
    cp: [[-37.5, 57.5, -34], [-29.6, 53.6, -34], [-29.8, 48.0, -32.2], [-20.5, 30, -21.5], [-6.5, 2, -12], [-16.5, -11, -10.2], LGNL],
  },
  {
    id: 'left-nasal-to-right-lgn',
    hemifield: 'left',
    eye: 'L',
    retina: 'nasal',
    crossing: true,
    targetLgn: 'R',
    color: '#ff5d54',
    cp: [[-24.5, 57.5, -34], [-28.0, 53.6, -34], [-27.0, 48.0, -32.2], [-16.5, 30, -21.5], CHI, [13.5, -11, -10.2], LGNR],
  },
  {
    id: 'right-temporal-to-right-lgn',
    hemifield: 'left',
    eye: 'R',
    retina: 'temporal',
    crossing: false,
    targetLgn: 'R',
    color: '#ff5d54',
    cp: [[37.5, 57.5, -34], [29.6, 53.6, -34], [29.8, 48.0, -32.2], [20.5, 30, -21.5], [6.5, 2, -12], [16.5, -11, -10.2], LGNR],
  },
];

// Shared midline-split hemifield object bars at y = 122 mm (coral LVF on left,
// violet RVF on right) and schematic binocular optical inversion rays passing
// from matching object points through each eye's lens nodal point ([eyeX, 68.5, -34])
// onto the horizontally and vertically inverted quadrant of the posterior retina.
export const OPTICAL_FIELD_BARS = Object.freeze([
  Object.freeze({
    hemifield: 'left',
    color: '#ff5d54',
    points: Object.freeze([[-52, 122, -34], [-28, 122, -34], [-4, 122, -34]]),
  }),
  Object.freeze({
    hemifield: 'right',
    color: '#b678ea',
    points: Object.freeze([[4, 122, -34], [28, 122, -34], [52, 122, -34]]),
  }),
]);

export const OPTICAL_RAYS = Object.freeze([
  Object.freeze({
    id: 'left-upper-to-left-nasal-inf',
    hemifield: 'left',
    eye: 'L',
    retina: 'nasal',
    crossing: true,
    pathId: 'left-nasal-to-right-lgn',
    color: '#ff5d54',
    points: Object.freeze([[-40, 122, -22], [-31, 68.5, -34], [-28.6, 54.4, -37.2]]),
  }),
  Object.freeze({
    id: 'left-lower-to-left-nasal-sup',
    hemifield: 'left',
    eye: 'L',
    retina: 'nasal',
    crossing: true,
    pathId: 'left-nasal-to-right-lgn',
    color: '#ff5d54',
    points: Object.freeze([[-40, 122, -46], [-31, 68.5, -34], [-28.6, 54.4, -30.8]]),
  }),
  Object.freeze({
    id: 'left-upper-to-right-temporal-inf',
    hemifield: 'left',
    eye: 'R',
    retina: 'temporal',
    crossing: false,
    pathId: 'right-temporal-to-right-lgn',
    color: '#ff5d54',
    points: Object.freeze([[-40, 122, -22], [31, 68.5, -34], [40.2, 61.6, -35.6]]),
  }),
  Object.freeze({
    id: 'left-lower-to-right-temporal-sup',
    hemifield: 'left',
    eye: 'R',
    retina: 'temporal',
    crossing: false,
    pathId: 'right-temporal-to-right-lgn',
    color: '#ff5d54',
    points: Object.freeze([[-40, 122, -46], [31, 68.5, -34], [40.2, 61.6, -32.4]]),
  }),
  Object.freeze({
    id: 'right-upper-to-right-nasal-inf',
    hemifield: 'right',
    eye: 'R',
    retina: 'nasal',
    crossing: true,
    pathId: 'right-nasal-to-left-lgn',
    color: '#b678ea',
    points: Object.freeze([[40, 122, -22], [31, 68.5, -34], [28.6, 54.4, -37.2]]),
  }),
  Object.freeze({
    id: 'right-lower-to-right-nasal-sup',
    hemifield: 'right',
    eye: 'R',
    retina: 'nasal',
    crossing: true,
    pathId: 'right-nasal-to-left-lgn',
    color: '#b678ea',
    points: Object.freeze([[40, 122, -46], [31, 68.5, -34], [28.6, 54.4, -30.8]]),
  }),
  Object.freeze({
    id: 'right-upper-to-left-temporal-inf',
    hemifield: 'right',
    eye: 'L',
    retina: 'temporal',
    crossing: false,
    pathId: 'left-temporal-to-left-lgn',
    color: '#b678ea',
    points: Object.freeze([[40, 122, -22], [-31, 68.5, -34], [-40.2, 61.6, -35.6]]),
  }),
  Object.freeze({
    id: 'right-lower-to-left-temporal-sup',
    hemifield: 'right',
    eye: 'L',
    retina: 'temporal',
    crossing: false,
    pathId: 'left-temporal-to-left-lgn',
    color: '#b678ea',
    points: Object.freeze([[40, 122, -46], [-31, 68.5, -34], [-40.2, 61.6, -32.4]]),
  }),
]);

export const LANDMARKS = [
  { id: 'eye-left', owner: 'pathway.anterior', inspectable: 'landmark.eye-left', hemi: null, p: LE, t: 'Left eye' },
  { id: 'eye-right', owner: 'pathway.anterior', inspectable: 'landmark.eye-right', hemi: null, p: RE, t: 'Right eye' },
  { id: 'optic-chiasm', owner: 'pathway.anterior', inspectable: 'landmark.optic-chiasm', hemi: null, p: CHI, t: 'Optic chiasm' },
  { id: 'lgn-left', owner: 'region.lgn', hemi: 'L', p: LGNL, t: 'LGN (L)' },
  { id: 'lgn-right', owner: 'region.lgn', hemi: 'R', p: LGNR, t: 'LGN (R)' },
  { id: 'v1-left', owner: 'region.v1', hemi: 'L', p: V1L, t: 'V1 (L)' },
  { id: 'v1-right', owner: 'region.v1', hemi: 'R', p: V1R, t: 'V1 (R)' },
  // These two legacy anchors describe only the left optic radiation, not a bilateral measurement.
  { id: 'optic-radiation-left', owner: 'pathway.optic-radiation', hemi: 'L', p: [-30, -60, 5], t: 'Optic radiation', tract: true },
  { id: 'meyers-loop-left', owner: 'pathway.optic-radiation', hemi: 'L', p: [-32, -38, -12], t: "Meyer's loop", tract: true },
];

// Schematic anterior landmarks: eye centers use r=10 mm translucent globes with
// cornea, iris, lens, split hemiretinas, fovea, and optic disc; chiasm uses r=4.2 mm.
export const SPHERES = [
  { id: 'eye-left', p: LE, r: EYE_ANATOMY.radiusMm },
  { id: 'eye-right', p: RE, r: EYE_ANATOMY.radiusMm },
  { id: 'optic-chiasm', p: CHI, r: 4.2 },
];
