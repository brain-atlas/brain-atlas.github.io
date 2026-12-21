// Pure zero-DOM model for canonical primate V1 laminar cortical-column routing.

import { DEMO_PALETTE } from './palette.js';

export const CORTICAL_LAYERS = Object.freeze([
  Object.freeze({
    id: 'L1',
    label: 'Layer 1 (molecular)',
    shortLabel: 'L1',
    depthStart: 0.0,
    depthEnd: 0.1,
    cellTypes: 'Sparse GABAergic interneurons, apical dendritic tufts',
    inputs: 'Cortical feedback, sparse koniocellular (K) axons',
    outputs: 'Modulates apical tufts of L2/3 and L5 pyramidal cells',
    activeChannels: Object.freeze(['koniocellular']),
    summary: 'Integrates top-down feedback and modulatory K-channel inputs onto pyramidal tufts.',
  }),
  Object.freeze({
    id: 'L2-3',
    label: 'Layers 2/3 (superficial)',
    shortLabel: 'L2/3',
    depthStart: 0.1,
    depthEnd: 0.34,
    cellTypes: 'Pyramidal neurons; cytochrome-oxidase blobs and interblobs',
    inputs: 'P-biased relay via L4Cβ → interblobs; K-biased inputs → blobs; horizontal & M/P-mixed intralaminar links',
    outputs: 'Ventral extrastriate areas (V2, V4, IT) and cross-talk with dorsal pathways',
    activeChannels: Object.freeze(['parvocellular', 'koniocellular']),
    summary: 'Blobs receive koniocellular (K) blue-yellow inputs alongside mixed M/P drive; interblobs carry strong parvocellular (P) form and red-green contrast with substantial intermixing.',
  }),
  Object.freeze({
    id: 'L4A',
    label: 'Layer 4A',
    shortLabel: 'L4A',
    depthStart: 0.34,
    depthEnd: 0.42,
    cellTypes: 'Stellate and small pyramidal neurons',
    inputs: 'Minor parvocellular (P) LGN input and local L4C projections',
    outputs: 'Superficial layers 2/3',
    activeChannels: Object.freeze(['parvocellular']),
    summary: 'Thin primate-specialized band carrying sparse parvocellular signals toward L2/3.',
  }),
  Object.freeze({
    id: 'L4B',
    label: 'Layer 4B',
    shortLabel: 'L4B',
    depthStart: 0.42,
    depthEnd: 0.54,
    cellTypes: 'Direction-selective pyramidal and spiny stellate neurons',
    inputs: 'Magnocellular-biased relay from L4Cα (with converging L4Cβ/P mixing)',
    outputs: 'Dorsal stream (MT/V5, V2 thick stripes) and feedback to L2/3',
    activeChannels: Object.freeze(['magnocellular']),
    summary: 'Major launchpad for fast magnocellular-biased motion signals to dorsal MT; intermixed with parvocellular inputs rather than strictly isolated.',
  }),
  Object.freeze({
    id: 'L4Ca',
    label: 'Layer 4Cα',
    shortLabel: 'L4Cα',
    depthStart: 0.54,
    depthEnd: 0.66,
    cellTypes: 'Spiny stellate neurons (large, fast-adapting receptive fields)',
    inputs: 'LGN magnocellular layers 1–2',
    outputs: 'Layer 4B (→ dorsal MT)',
    activeChannels: Object.freeze(['magnocellular']),
    summary: 'Main thalamic recipient zone for the magnocellular (M) motion and luminance channel.',
  }),
  Object.freeze({
    id: 'L4Cb',
    label: 'Layer 4Cβ',
    shortLabel: 'L4Cβ',
    depthStart: 0.66,
    depthEnd: 0.78,
    cellTypes: 'Spiny stellate neurons (small, sustained, color-opponent fields)',
    inputs: 'LGN parvocellular layers 3–6',
    outputs: 'Layers 2/3 interblobs (→ ventral stream)',
    activeChannels: Object.freeze(['parvocellular']),
    summary: 'Main thalamic recipient zone for the parvocellular (P) high-acuity form and red-green channel.',
  }),
  Object.freeze({
    id: 'L5',
    label: 'Layer 5 (internal pyramidal)',
    shortLabel: 'L5',
    depthStart: 0.78,
    depthEnd: 0.89,
    cellTypes: 'Large subcortically projecting pyramidal neurons',
    inputs: 'Integrated activity from L2/3, L4B, and L4C',
    outputs: 'Subcortical nuclei: superior colliculus (SC) and pulvinar',
    activeChannels: Object.freeze([]),
    summary: 'Broadcasts visual motor and attentional outputs downward to subcortical SC and pulvinar.',
  }),
  Object.freeze({
    id: 'L6',
    label: 'Layer 6 (multiform / feedback)',
    shortLabel: 'L6',
    depthStart: 0.89,
    depthEnd: 1.0,
    cellTypes: 'Corticogeniculate pyramidal neurons',
    inputs: 'L4, L5, and sparse direct LGN collaterals',
    outputs: 'Reciprocal feedback to LGN (and claustrum)',
    activeChannels: Object.freeze([]),
    summary: 'Closes the thalamocortical loop with gain-controlling feedback back to LGN.',
  }),
]);

export const CORTICAL_CHANNELS = Object.freeze({
  all: Object.freeze({
    id: 'all',
    label: 'All laminar streams',
    shortLabel: 'All',
    color: DEMO_PALETTE.cyan,
    lgnLayers: 'M (1–2), P (3–6), K (interlaminar)',
    v1Target: '4Cα → 4B, 4Cβ → 2/3 interblobs, K → 2/3 blobs',
    downstreamStream: 'Dorsal MT, ventral V4/IT, subcortical SC/pulvinar, LGN feedback',
    highlightedLayers: Object.freeze(['L1', 'L2-3', 'L4A', 'L4B', 'L4Ca', 'L4Cb', 'L5', 'L6']),
    pathwaySummary: 'Canonical primate V1 column showing dominant M/P/K thalamic entries (with substantial intermixing across layers), L5 subcortical outputs (SC/pulvinar), and L6 LGN feedback.',
    responseProfile: 'Combined broadband contrast, motion, color, and feedback modulation.',
  }),
  magnocellular: Object.freeze({
    id: 'magnocellular',
    label: 'Magnocellular (M)',
    shortLabel: 'M',
    color: DEMO_PALETTE.amber,
    lgnLayers: 'LGN layers 1–2',
    v1Target: '4Cα → 4B (intermixed with P downstream)',
    downstreamStream: 'Dorsal-biased → MT/V5 (plus substantial V2/ventral mixing)',
    highlightedLayers: Object.freeze(['L4Ca', 'L4B']),
    pathwaySummary: 'M → 4Cα → 4B (predominantly dorsal MT): large, fast-conducting transient neurons sensitive to low luminance contrast and motion, intermixing downstream with P signals.',
    responseProfile: 'High temporal frequency, low spatial frequency, high contrast sensitivity, achromatic.',
  }),
  parvocellular: Object.freeze({
    id: 'parvocellular',
    label: 'Parvocellular (P)',
    shortLabel: 'P',
    color: DEMO_PALETTE.coral,
    lgnLayers: 'LGN layers 3–6',
    v1Target: '4Cβ → 2/3 interblobs & sparse 4A (plus L4B mixing)',
    downstreamStream: 'Ventral-biased → V2/V4/IT (with dorsal cross-talk)',
    highlightedLayers: Object.freeze(['L4Cb', 'L4A', 'L2-3']),
    pathwaySummary: 'P → 4Cβ → 2/3 interblobs (predominantly ventral stream): small, sustained neurons encoding fine detail, edges, and red–green opponency, mixing with M/K signals in extrastriate cortex.',
    responseProfile: 'High spatial frequency, lower temporal frequency, sustained response, L–M chromatic.',
  }),
  koniocellular: Object.freeze({
    id: 'koniocellular',
    label: 'Koniocellular (K)',
    shortLabel: 'K',
    color: DEMO_PALETTE.blue,
    lgnLayers: 'Interlaminar K1–K6 bands',
    v1Target: '2/3 blobs (and sparse L1)',
    downstreamStream: 'Ventral / modulatory (blue–yellow color, contrast gain)',
    highlightedLayers: Object.freeze(['L2-3', 'L1']),
    pathwaySummary: 'K → 2/3 blobs (plus sparse L1): diverse interlaminar neurons conveying S-cone blue–yellow signals and modulatory gain.',
    responseProfile: 'Blue–yellow (S vs L+M) opponency and heterogeneous contrast/state modulation.',
  }),
});

const LAYERS_BY_ID = new Map(CORTICAL_LAYERS.map((layer) => [layer.id, layer]));

export function evaluateCorticalColumn({
  channel = 'all',
  selectedLayer = 'all',
} = {}) {
  if (!Object.hasOwn(CORTICAL_CHANNELS, channel)) {
    throw new RangeError(`unsupported channel: ${channel}`);
  }
  if (selectedLayer !== 'all' && !LAYERS_BY_ID.has(selectedLayer)) {
    throw new RangeError(`unsupported layer: ${selectedLayer}`);
  }

  const channelInfo = CORTICAL_CHANNELS[channel];
  const highlightedSet = new Set(channelInfo.highlightedLayers);

  const layers = CORTICAL_LAYERS.map((layer) => {
    const isHighlighted = highlightedSet.has(layer.id);
    const isSelected = selectedLayer === layer.id;
    const isDimmed = channel !== 'all' && !isHighlighted && !isSelected;
    return Object.freeze({
      ...layer,
      isHighlighted,
      isSelected,
      isDimmed,
    });
  });

  const activeLayer = selectedLayer === 'all'
    ? null
    : layers.find((layer) => layer.id === selectedLayer);

  const outputSummary = activeLayer
    ? `${activeLayer.label}: ${activeLayer.outputs}`
    : 'L5 → subcortical (SC/pulvinar) · L6 → LGN feedback';

  const columnOrganization = 'Tangential hypercolumn (~0.5–1 mm): alternating ocular-dominance stripes intersect pinwheel orientation columns across L2/3–L4 (schematic; M/P/K channels intermix beyond entry layers).';

  return Object.freeze({
    channel,
    selectedLayer,
    channelInfo,
    activeLayer,
    layers: Object.freeze(layers),
    outputSummary,
    columnOrganization,
  });
}
