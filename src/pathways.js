// Visual-pathway landmarks, authored in MNI152NLin2009cAsym RAS millimetres.
//   +x = right, +y = anterior, +z = superior   (standard MNI/RAS)
// The 2009c landmarks and decoded HCP-1065 2009a fibre world points share the
// runtime RAS-mm frame; src/main.js applies ONE proper transform to that frame.
// The posterior pathway (LGN -> V1) is real FIB-derived optic-radiation streamline
// data; only the anterior segment below (retina -> chiasm -> LGN) is schematic.

// LGN and V1 endpoints/anchors align to mesh-vertex centroids derived from the
// Jülich-Brain v3.0.3 MPM in public/data/regions.json. Anterior visual tract geometry
// (eyes, chiasm, optic-nerve and optic-tract control points) remains schematic.
const LE = [-30, 62, -30], RE = [30, 62, -30];        // orbits (anterior, inferior)
const CHI = [0, 2, -12];                               // optic chiasm (midline, suprasellar)
const LGNL = [-23.7, -24.3, -7.9], LGNR = [23.6, -22.5, -7.7];
const V1L = [-9.4, -83.8, 1.9], V1R = [14.3, -80.3, 1.5];

// Schematic anterior pathway depicting partial decussation (hemidecussation) at
// the optic chiasm, colored by visual hemifield:
//   - '#b678ea' (right visual hemifield -> left optic tract -> left LGN):
//       * right-eye nasal (medial) retina crosses midline at CHI -> LGNL
//       * left-eye temporal (lateral) retina stays ipsilateral past left chiasm -> LGNL
//   - '#ff5d54' (left visual hemifield -> right optic tract -> right LGN):
//       * left-eye nasal (medial) retina crosses midline at CHI -> LGNR
//       * right-eye temporal (lateral) retina stays ipsilateral past right chiasm -> LGNR
// Small medial/lateral offsets keep parallel nasal and temporal strands legible
// inside each optic nerve and optic tract. The crossing topology is biological
// (Jeffery 2001); coordinates, curvature, and separation are illustrative.
// There is intentionally no posterior schematic here — real streamlines carry
// the signal from LGN back to V1.
export const ANT_PATHS = [
  {
    id: 'right-nasal-to-left-lgn',
    hemifield: 'right',
    eye: 'R',
    retina: 'nasal',
    crossing: true,
    targetLgn: 'L',
    color: '#b678ea',
    cp: [[28, 62, -30], [16.5, 32, -20], CHI, [-13.5, -11, -10.2], LGNL],
  },
  {
    id: 'left-temporal-to-left-lgn',
    hemifield: 'right',
    eye: 'L',
    retina: 'temporal',
    crossing: false,
    targetLgn: 'L',
    color: '#b678ea',
    cp: [[-32, 62, -30], [-20.5, 32, -20], [-6.5, 2, -12], [-16.5, -11, -10.2], LGNL],
  },
  {
    id: 'left-nasal-to-right-lgn',
    hemifield: 'left',
    eye: 'L',
    retina: 'nasal',
    crossing: true,
    targetLgn: 'R',
    color: '#ff5d54',
    cp: [[-28, 62, -30], [-16.5, 32, -20], CHI, [13.5, -11, -10.2], LGNR],
  },
  {
    id: 'right-temporal-to-right-lgn',
    hemifield: 'left',
    eye: 'R',
    retina: 'temporal',
    crossing: false,
    targetLgn: 'R',
    color: '#ff5d54',
    cp: [[32, 62, -30], [20.5, 32, -20], [6.5, 2, -12], [16.5, -11, -10.2], LGNR],
  },
];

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

// Only the schematic anterior landmarks get marker spheres; the LGN and V1 now
// have real region shells, so their dots are removed.
export const SPHERES = [
  { id: 'eye-left', p: LE, r: 5.5 },
  { id: 'eye-right', p: RE, r: 5.5 },
  { id: 'optic-chiasm', p: CHI, r: 4 },
];
