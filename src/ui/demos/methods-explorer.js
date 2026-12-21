// Pure zero-DOM model for the neuroscience methods spatial/temporal resolution explorer.

import { DEMO_PALETTE } from './palette.js';

function clamp01(value) {
  return Math.max(0, Math.min(1, value));
}

function round3(value) {
  return Math.round(value * 1000) / 1000;
}

export const METHODS_AXES = Object.freeze({
  spatial: Object.freeze({
    label: 'Spatial resolution (log₁₀ mm)',
    minLog10: -3,
    maxLog10: 2.5,
    ticks: Object.freeze([
      Object.freeze({ value: -3, label: '1 µm' }),
      Object.freeze({ value: -2, label: '10 µm' }),
      Object.freeze({ value: -1, label: '100 µm' }),
      Object.freeze({ value: 0, label: '1 mm' }),
      Object.freeze({ value: 1, label: '1 cm' }),
      Object.freeze({ value: 2, label: '10 cm' }),
    ]),
  }),
  temporal: Object.freeze({
    label: 'Temporal resolution (log₁₀ ms)',
    minLog10: -0.5,
    maxLog10: 9.5,
    ticks: Object.freeze([
      Object.freeze({ value: 0, label: '1 ms' }),
      Object.freeze({ value: 1, label: '10 ms' }),
      Object.freeze({ value: 2, label: '100 ms' }),
      Object.freeze({ value: 3, label: '1 s' }),
      Object.freeze({ value: 4, label: '10 s' }),
      Object.freeze({ value: 6, label: '15 min' }),
      Object.freeze({ value: 8, label: '1 day' }),
      Object.freeze({ value: 9, label: 'weeks+' }),
    ]),
  }),
});

export const NEURO_METHODS = Object.freeze([
  Object.freeze({
    id: 'single-unit',
    label: 'Single-unit electrophysiology',
    shortLabel: 'Single-unit',
    spatialLog10: -2.3,
    temporalLog10: 0.0,
    spatialLabel: '~5 µm (individual neuron)',
    temporalLabel: '~1 ms (action potentials)',
    invasiveness: 'Invasive (microelectrode)',
    universalBrain: false,
    signal: 'Extracellular action potentials and spike timing from individual neurons.',
    strengths: 'Unmatched millisecond precision at single-cell resolution.',
    limits: 'Sparse spatial sampling; typically limited to non-human species or rare clinical implants.',
    color: DEMO_PALETTE.amber,
  }),
  Object.freeze({
    id: 'two-photon',
    label: 'Two-photon calcium imaging',
    shortLabel: '2P imaging',
    spatialLog10: -2.8,
    temporalLog10: 1.7,
    spatialLabel: '~1–2 µm (dendrites & somata)',
    temporalLabel: '~50 ms (calcium indicator kinetics)',
    invasiveness: 'Invasive (optical window)',
    universalBrain: false,
    signal: 'Fluorescence changes driven by intracellular calcium transients.',
    strengths: 'Tracks hundreds of identified cells simultaneously in intact cortical layers.',
    limits: 'Shallow optical depth and slower indicator dynamics than direct spiking.',
    color: DEMO_PALETTE.mint,
  }),
  Object.freeze({
    id: 'ecog',
    label: 'iEEG / ECoG (intracranial EEG)',
    shortLabel: 'iEEG / ECoG',
    spatialLog10: 0.4,
    temporalLog10: 0.3,
    spatialLabel: '~2–3 mm (local cortical patch)',
    temporalLabel: '~2 ms (local field potentials)',
    invasiveness: 'Invasive (subdural/depth electrodes)',
    universalBrain: true,
    signal: 'Summed postsynaptic field potentials recorded directly from cortex (ECoG is a subset of iEEG alongside sEEG and DBS).',
    strengths: 'Combines millimetre localization with high-gamma millisecond timing in humans.',
    limits: 'Available only in neurosurgical patients with limited coverage.',
    color: DEMO_PALETTE.coral,
  }),
  Object.freeze({
    id: 'meg',
    label: 'Magnetoencephalography (MEG)',
    shortLabel: 'MEG',
    spatialLog10: 0.85,
    temporalLog10: 0.0,
    spatialLabel: '~5–10 mm (sulcal cortical sources)',
    temporalLabel: '~1 ms (electromagnetic fields)',
    invasiveness: 'Non-invasive',
    universalBrain: true,
    signal: 'Weak magnetic fields produced by synchronous postsynaptic currents.',
    strengths: 'Millisecond timing with minimal skull distortion compared to scalp EEG.',
    limits: 'Reduced sensitivity to deep or purely radial sources; requires inverse modeling.',
    color: DEMO_PALETTE.cyan,
  }),
  Object.freeze({
    id: 'eeg',
    label: 'Electroencephalography (EEG)',
    shortLabel: 'EEG',
    spatialLog10: 1.4,
    temporalLog10: 0.0,
    spatialLabel: '~2–3 cm (broad scalp topography)',
    temporalLabel: '~1 ms (voltage oscillations & ERPs)',
    invasiveness: 'Non-invasive',
    universalBrain: true,
    signal: 'Scalp electrical potentials smeared by skull and CSF conductance.',
    strengths: 'Portable, affordable, whole-head millisecond chronometry.',
    limits: 'Coarse spatial localization due to volume conduction and the inverse problem.',
    color: DEMO_PALETTE.blue,
  }),
  Object.freeze({
    id: 'fnirs',
    label: 'Functional NIRS (fNIRS)',
    shortLabel: 'fNIRS',
    spatialLog10: 1.35,
    temporalLog10: 3.1,
    spatialLabel: '~1–2 cm (superficial cortex)',
    temporalLabel: '~1–5 s (hemodynamic lag; fast optical sampling)',
    invasiveness: 'Non-invasive',
    universalBrain: true,
    signal: 'Near-infrared optical absorption tracking cortical hemoglobin oxygenation.',
    strengths: 'Portable, motion-tolerant non-invasive hemodynamic recording.',
    limits: 'Shallow optical penetration (~1–2 cm); cannot sample deep nuclei or ventral fusiform cortex.',
    color: DEMO_PALETTE.emerald,
  }),
  Object.freeze({
    id: 'fmri',
    label: 'Functional MRI (BOLD fMRI)',
    shortLabel: 'fMRI',
    spatialLog10: 0.35,
    temporalLog10: 3.3,
    spatialLabel: '~2 mm (voxel grid; sub-mm ultra-high field)',
    temporalLabel: '~2 s (hemodynamic BOLD lag)',
    invasiveness: 'Non-invasive',
    universalBrain: true,
    signal: 'Blood-oxygen-level-dependent vascular response coupled to neural demand.',
    strengths: 'Whole-brain 3D coverage reaching deep nuclei and ventral cortex.',
    limits: 'Indirect vascular signal; slow temporal blurring limits millisecond ordering.',
    color: DEMO_PALETTE.violet,
  }),
  Object.freeze({
    id: 'dmri',
    label: 'Diffusion MRI tractography (dMRI)',
    shortLabel: 'dMRI',
    spatialLog10: 0.3,
    temporalLog10: 9.0,
    spatialLabel: '~2 mm (macroscopic white-matter bundles)',
    temporalLabel: 'Structural (static anatomy)',
    invasiveness: 'Non-invasive',
    universalBrain: false,
    signal: 'Anisotropic water diffusion along coherent myelinated axon orientations.',
    strengths: 'Maps population-level long-range white-matter corridors in living humans.',
    limits: 'Cannot measure axonal direction/polarity, synapses, or live neural activity.',
    color: DEMO_PALETTE.amberSignal,
  }),
  Object.freeze({
    id: 'lesion-tms',
    label: 'Lesion mapping & TMS',
    shortLabel: 'Lesion / TMS',
    spatialLog10: 1.1,
    temporalLog10: 2.3,
    spatialLabel: '~1–2 cm (focal disruption zone)',
    temporalLabel: 'ms (TMS) to chronic (lesions)',
    invasiveness: 'Non-invasive / clinical',
    universalBrain: false,
    signal: 'Causal behavioral perturbation via focal magnetic pulse or tissue loss.',
    strengths: 'Tests causal necessity rather than purely correlational activation.',
    limits: 'Network diaschisis, cortical reorganization, and variable lesion extents.',
    color: DEMO_PALETTE.coralSoft,
  }),
]);

const METHODS_BY_ID = new Map(NEURO_METHODS.map((method) => [method.id, method]));

export function evaluateMethodsExplorer({
  selectedMethod = 'fmri',
  highlightUniversalBrain = false,
} = {}) {
  const method = METHODS_BY_ID.get(selectedMethod);
  if (!method) {
    throw new RangeError(`unsupported method: ${selectedMethod}`);
  }
  const highlight = Boolean(highlightUniversalBrain);
  const { minLog10: xMin, maxLog10: xMax } = METHODS_AXES.spatial;
  const { minLog10: yMin, maxLog10: yMax } = METHODS_AXES.temporal;

  const items = NEURO_METHODS.map((entry) => {
    const xNorm = round3(clamp01((entry.spatialLog10 - xMin) / (xMax - xMin)));
    const yNorm = round3(clamp01((entry.temporalLog10 - yMin) / (yMax - yMin)));
    const isSelected = entry.id === selectedMethod;
    const emphasized = highlight ? entry.universalBrain : true;
    return Object.freeze({
      ...entry,
      xNorm,
      yNorm,
      isSelected,
      isUniversalBrain: entry.universalBrain,
      emphasized,
      dimmed: highlight && !entry.universalBrain,
    });
  });

  const selected = items.find((entry) => entry.isSelected);
  const universalBrainCount = NEURO_METHODS.filter((entry) => entry.universalBrain).length;

  return Object.freeze({
    selectedMethod,
    highlightUniversalBrain: highlight,
    selected,
    items: Object.freeze(items),
    universalBrainCount,
    axes: METHODS_AXES,
  });
}
