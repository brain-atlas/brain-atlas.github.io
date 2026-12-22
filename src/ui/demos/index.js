// Barrel exports for pure zero-DOM pedagogical demo models.

export { DEMO_PALETTE } from './palette.js';
export {
  METHODS_AXES,
  NEURO_METHODS,
  evaluateMethodsExplorer,
} from './methods-explorer.js';
export {
  CORTICAL_LAYERS,
  CORTICAL_CHANNELS,
  evaluateCorticalColumn,
} from './cortical-column.js';
export {
  OPTICS_EYES,
  OPTICS_QUADRANTS,
  traceEyeOptics8Channels,
} from './eye-optics-8ch.js';
export {
  evaluateRetinotopicV1Warp,
  projectRetinotopicV1Point,
} from './retinotopic-v1-warp.js';
export {
  GABOR_BANDS,
  GABOR_ORIENTATIONS,
  buildProceduralFaceLuminance,
  evaluateGaborFilter,
} from './gabor-filter.js';
export {
  evaluateReceptiveField,
  CENTER_RADIUS,
  SURROUND_RADIUS,
} from './receptive-field.js';
export { scotomaRectForLoss } from './visual-field-lesion.js';
