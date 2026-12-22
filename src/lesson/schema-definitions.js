export const CATALOG_SCHEMA_VERSION = 1;
export const LESSON_SCHEMA_VERSION = 2;

export const ANTERIOR_SUBPART_IDS = Object.freeze([
  'anterior.optics',
  'anterior.retina',
  'anterior.crossing',
  'anterior.uncrossed',
  'anterior.left-hemifield',
  'anterior.right-hemifield',
  'anterior.right-nasal-to-left-lgn',
  'anterior.left-temporal-to-left-lgn',
  'anterior.left-nasal-to-right-lgn',
  'anterior.right-temporal-to-right-lgn',
]);

const stableId = {
  type: 'string',
  minLength: 1,
  pattern: '^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*$',
};

const stableIdArray = {
  type: 'array',
  uniqueItems: true,
  items: stableId,
};

const entityOrHemiRef = {
  type: 'string',
  minLength: 1,
  pattern: '^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*(?::[LR])?$',
};

const objectiveId = {
  type: 'string',
  pattern: '^[A-Z]$',
};

const nonEmptyText = { type: 'string', minLength: 1 };
const shortLabelSchema = { type: 'string', minLength: 1, maxLength: 96 };
const shortTitleSchema = { type: 'string', minLength: 1, maxLength: 120 };
const captionSchema = { type: 'string', minLength: 1, maxLength: 280 };
const httpsUrl = { type: 'string', format: 'https-url' };
const lessonAssetPath = { type: 'string', format: 'lesson-asset-path' };
const cutawaySchema = { type: 'number', minimum: 0, maximum: 100 };
const tissueOpacitySchema = { type: 'number', minimum: 0, maximum: 1 };
const vec3Schema = {
  type: 'array',
  minItems: 3,
  maxItems: 3,
  items: { type: 'number' },
};
const mniCoordSchema = {
  type: 'array',
  minItems: 3,
  maxItems: 3,
  items: { type: 'number', minimum: -250, maximum: 250 },
};

const hemisphereFilter = {
  type: 'object',
  additionalProperties: false,
  required: ['L', 'R'],
  properties: {
    L: { type: 'boolean' },
    R: { type: 'boolean' },
  },
};

const fibreFilterMode = { enum: ['all', 'touches-any', 'connects-within', 'connects-between'] };
const fibreFilterQueryProperties = {
  mode: fibreFilterMode,
  setA: stableIdArray,
  setB: stableIdArray,
};
const fibreFilterQuerySchema = {
  type: 'object',
  additionalProperties: false,
  required: ['mode', 'setA', 'setB'],
  properties: fibreFilterQueryProperties,
};
const fibreFilterRuleSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['mode', 'setA', 'setB'],
  properties: {
    target: { anyOf: [stableId, { type: 'null' }] },
    ...fibreFilterQueryProperties,
  },
};
const fibreFilterStateSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['preset', 'mode', 'setA', 'setB'],
  properties: {
    preset: { anyOf: [stableId, { type: 'null' }] },
    ...fibreFilterQueryProperties,
    display: { enum: ['isolate', 'highlight'] },
    contextOpacity: { type: 'number', minimum: 0, maximum: 0.5 },
    combine: { enum: ['or', 'and'] },
    rules: {
      type: 'array',
      maxItems: 12,
      items: fibreFilterRuleSchema,
    },
  },
};

const visualTailProperties = {
  alt: nonEmptyText,
  caption: nonEmptyText,
  credit: nonEmptyText,
  source: httpsUrl,
  aspectRatio: { type: 'number', exclusiveMinimum: 0 },
};

const visualSchema = {
  oneOf: [
    {
      type: 'object',
      additionalProperties: false,
      required: ['id', 'type', 'src', 'alt', 'caption', 'credit', 'source'],
      properties: {
        id: stableId,
        type: { const: 'image' },
        src: httpsUrl,
        ...visualTailProperties,
      },
    },
    {
      type: 'object',
      additionalProperties: false,
      required: ['id', 'type', 'asset', 'alt', 'caption', 'credit'],
      properties: {
        id: stableId,
        type: { const: 'image' },
        asset: lessonAssetPath,
        ...visualTailProperties,
      },
    },
  ],
};

const glossaryText = { type: 'string', minLength: 1, pattern: '\\S' };
const glossarySpelling = {
  ...glossaryText,
  maxLength: 80,
  pattern: '^(?!.*[\\u0000-\\u001f\\u007f])\\S(?:.*\\S)?$',
};
const glossaryDefinitionText = {
  ...glossaryText,
  maxLength: 600,
  pattern: '^(?![\\s\\S]*[\\u0000-\\u0008\\u000b\\u000c\\u000e-\\u001f\\u007f])[\\s\\S]*\\S[\\s\\S]*$',
};
const entityNotesSchema = {
  type: 'array',
  maxItems: 64,
  items: {
    type: 'object',
    additionalProperties: false,
    required: ['entity', 'note'],
    properties: {
      entity: stableId,
      note: glossaryDefinitionText,
    },
  },
};
const glossarySchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    use: { type: 'array', maxItems: 64, uniqueItems: true, items: stableId },
    terms: {
      type: 'array',
      maxItems: 64,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'term', 'definition'],
        properties: {
          id: { ...stableId, maxLength: 80 },
          term: glossarySpelling,
          aliases: { type: 'array', maxItems: 8, uniqueItems: true, items: glossarySpelling },
          definition: glossaryDefinitionText,
        },
      },
    },
  },
};

const objectivesSchema = {
  type: 'array',
  minItems: 1,
  maxItems: 12,
  items: {
    type: 'object',
    additionalProperties: false,
    required: ['id', 'text'],
    properties: {
      id: objectiveId,
      text: { type: 'string', minLength: 1, maxLength: 300 },
    },
  },
};

export const lessonMetadataSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['title', 'schema'],
  properties: {
    id: stableId,
    title: nonEmptyText,
    summary: nonEmptyText,
    objectives: objectivesSchema,
    glossary: glossarySchema,
    entityNotes: entityNotesSchema,
    autoLabelProse: { type: 'boolean' },
    entryScene: stableId,
    status: { const: 'draft' },
    schema: { const: LESSON_SCHEMA_VERSION },
    visuals: {
      type: 'array',
      items: visualSchema,
    },
  },
};

const cameraSchema = {
  oneOf: [
    stableId,
    {
      type: 'object',
      additionalProperties: false,
      required: ['position', 'target'],
      properties: {
        position: vec3Schema,
        target: vec3Schema,
        transition: {
          type: 'object',
          additionalProperties: false,
          required: ['kind'],
          properties: {
            kind: { enum: ['instant', 'ease'] },
            durationMs: { type: 'integer', minimum: 0, maximum: 30000 },
          },
        },
      },
    },
  ],
};

const cameraPresetSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['position', 'target'],
  properties: {
    position: vec3Schema,
    target: vec3Schema,
  },
};

const inspectableRendererSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['kind', 'id'],
  properties: {
    kind: { enum: ['layer', 'region', 'tract', 'landmark'] },
    id: nonEmptyText,
  },
};

const sourceRecord = {
  type: 'object',
  additionalProperties: false,
  required: ['label', 'url'],
  properties: {
    label: nonEmptyText,
    url: httpsUrl,
  },
};

const inspectableRelationshipSchema = {
  type: 'object',
  additionalProperties: false,
  required: [
    'target', 'direction', 'evidence', 'method', 'status', 'confidence',
    'summary', 'sources',
  ],
  properties: {
    target: stableId,
    direction: { enum: ['directed', 'undirected', 'unknown'] },
    evidence: { enum: ['literature-curated', 'displayed-dataset', 'schematic-teaching'] },
    method: { enum: ['literature-review', 'displayed-endpoint-proximity', 'schematic-teaching'] },
    status: { enum: ['supported', 'qualified', 'illustrative'] },
    confidence: { enum: ['high', 'moderate', 'low', 'not-applicable'] },
    summary: nonEmptyText,
    sources: {
      type: 'array',
      minItems: 1,
      items: sourceRecord,
    },
  },
};

export const entityCatalogSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['schemaVersion', 'cameraPresets', 'inspectables', 'entities'],
  properties: {
    schemaVersion: { const: CATALOG_SCHEMA_VERSION },
    cameraPresets: {
      type: 'object',
      minProperties: 1,
      additionalProperties: cameraPresetSchema,
    },
    inspectables: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: [
          'id', 'entity', 'label', 'shortLabel', 'renderer', 'description',
          'relationships', 'sources',
        ],
        properties: {
          id: stableId,
          entity: stableId,
          label: nonEmptyText,
          shortLabel: nonEmptyText,
          renderer: inspectableRendererSchema,
          description: nonEmptyText,
          relationships: {
            type: 'array',
            items: inspectableRelationshipSchema,
          },
          sources: {
            type: 'array',
            minItems: 1,
            items: sourceRecord,
          },
        },
      },
    },
    entities: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'type', 'label', 'renderer', 'hemisphereMode', 'fidelity'],
        properties: {
          id: stableId,
          type: { enum: ['layer', 'pathway', 'region', 'tract'] },
          atlasId: nonEmptyText,
          label: nonEmptyText,
          renderer: {
            type: 'object',
            additionalProperties: false,
            required: ['kind', 'id'],
            properties: {
              kind: { enum: ['layer', 'region', 'tract'] },
              id: nonEmptyText,
            },
          },
          hemisphereMode: { enum: ['none', 'global', 'bilateral'] },
          fidelity: stableId,
        },
      },
    },
  },
};

const fidelityStatuses = [
  'data-derived', 'derived', 'mirrored', 'modeled', 'schematic',
  'illustrative', 'display-only', 'none',
];
const statusSection = {
  type: 'object',
  additionalProperties: false,
  required: ['statuses', 'summary'],
  properties: {
    statuses: {
      type: 'array',
      minItems: 1,
      uniqueItems: true,
      items: { enum: fidelityStatuses },
    },
    summary: nonEmptyText,
  },
};

export const fibreFilterPresetCatalogSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['schemaVersion', 'specialSelectors', 'presets'],
  properties: {
    schemaVersion: { const: CATALOG_SCHEMA_VERSION },
    specialSelectors: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'label', 'description'],
        properties: {
          id: stableId,
          label: nonEmptyText,
          description: nonEmptyText,
        },
      },
    },
    presets: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'label', 'description', 'hemispherePolicy', 'query'],
        properties: {
          id: stableId,
          label: nonEmptyText,
          description: nonEmptyText,
          hemispherePolicy: { const: 'inherit-scene' },
          query: fibreFilterQuerySchema,
        },
      },
    },
  },
};

export const fidelityCatalogSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['schemaVersion', 'records'],
  properties: {
    schemaVersion: { const: CATALOG_SCHEMA_VERSION },
    records: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: [
          'id', 'geometry', 'activity', 'supports', 'assumptions', 'uncertainties',
          'limitations', 'sources', 'licenses', 'reviewed',
        ],
        properties: {
          id: stableId,
          geometry: statusSection,
          activity: {
            ...statusSection,
            required: ['statuses', 'summary', 'direction'],
            properties: {
              ...statusSection.properties,
              direction: { enum: ['directed', 'undirected', 'modeled', 'none', 'unknown'] },
            },
          },
          supports: { type: 'array', items: nonEmptyText },
          assumptions: { type: 'array', items: nonEmptyText },
          uncertainties: { type: 'array', items: nonEmptyText },
          limitations: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['summary', 'material'],
              properties: {
                summary: nonEmptyText,
                material: { type: 'boolean' },
              },
            },
          },
          sources: { type: 'array', items: sourceRecord },
          licenses: { type: 'array', items: sourceRecord },
          reviewed: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
        },
      },
    },
  },
};

const selectionCoreProperties = {
  selected: { anyOf: [stableId, { type: 'null' }] },
  emphasized: {
    type: 'array',
    uniqueItems: true,
    items: entityOrHemiRef,
  },
  subparts: {
    type: 'array',
    uniqueItems: true,
    items: { enum: [...ANTERIOR_SUBPART_IDS] },
  },
  strength: { type: 'number', minimum: 0, maximum: 1 },
};

const selectionSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    selected: selectionCoreProperties.selected,
    emphasized: selectionCoreProperties.emphasized,
    secondary: {
      type: 'array',
      uniqueItems: true,
      items: entityOrHemiRef,
    },
    subparts: selectionCoreProperties.subparts,
    strength: selectionCoreProperties.strength,
  },
};

const hexColorSchema = {
  type: 'string',
  pattern: '^#[0-9a-fA-F]{6}$',
};

const labelItemSchema = {
  oneOf: [
    entityOrHemiRef,
    {
      type: 'object',
      additionalProperties: false,
      required: ['target'],
      properties: {
        target: entityOrHemiRef,
        text: { type: 'string', minLength: 1, maxLength: 48 },
        anchorMni: mniCoordSchema,
      },
    },
  ],
};

const surfacePatchSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['id', 'target', 'centerMni', 'radiusMm'],
  properties: {
    id: stableId,
    target: entityOrHemiRef,
    centerMni: mniCoordSchema,
    radiusMm: { type: 'number', minimum: 2, maximum: 40 },
    normalAxis: vec3Schema,
    normalMinDot: { type: 'number', minimum: -1, maximum: 1 },
    color: hexColorSchema,
    intensity: { type: 'number', minimum: 0.1, maximum: 1 },
  },
};

const streamlineHighlightSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['id', 'target', 'centerMni', 'radiusMm'],
  properties: {
    id: stableId,
    target: entityOrHemiRef,
    centerMni: mniCoordSchema,
    radiusMm: { type: 'number', minimum: 4, maximum: 50 },
    color: hexColorSchema,
    kind: { enum: ['highlight', 'disconnection'] },
  },
};

const surfacePatchesListSchema = {
  type: 'array',
  maxItems: 8,
  items: surfacePatchSchema,
};

const streamlineHighlightsListSchema = {
  type: 'array',
  maxItems: 6,
  items: streamlineHighlightSchema,
};

const markerLabel = { type: 'string', minLength: 1, maxLength: 64 };
const markerNote = { type: 'string', minLength: 1, maxLength: 240 };
const markerRadiusSchema = { type: 'number', minimum: 3, maximum: 24 };
const pointMarkerCoreProperties = {
  label: markerLabel,
  mni: mniCoordSchema,
  radiusMm: markerRadiusSchema,
};

const markerItemSchema = {
  oneOf: [
    {
      type: 'object',
      additionalProperties: false,
      required: ['id', 'kind', 'label', 'mni'],
      properties: {
        id: stableId,
        kind: { enum: ['lesion', 'locus'] },
        ...pointMarkerCoreProperties,
        surface: { type: 'boolean' },
        note: markerNote,
      },
    },
    {
      type: 'object',
      additionalProperties: false,
      required: ['id', 'kind', 'label', 'mni'],
      properties: {
        id: stableId,
        kind: { const: 'landmark' },
        ...pointMarkerCoreProperties,
        note: markerNote,
      },
    },
    {
      type: 'object',
      additionalProperties: false,
      required: ['id', 'kind', 'label', 'pointsMni'],
      properties: {
        id: stableId,
        kind: { const: 'sulcus' },
        label: markerLabel,
        pointsMni: {
          type: 'array',
          minItems: 2,
          maxItems: 8,
          items: mniCoordSchema,
        },
        note: markerNote,
      },
    },
  ],
};

const labelsListSchema = {
  type: 'array',
  maxItems: 8,
  items: labelItemSchema,
};

const markersListSchema = {
  type: 'array',
  maxItems: 6,
  items: markerItemSchema,
};

const cascadeTargetListSchema = {
  type: 'array',
  minItems: 1,
  maxItems: 12,
  uniqueItems: true,
  items: entityOrHemiRef,
};

const cascadeBridgeListSchema = {
  type: 'array',
  maxItems: 8,
  uniqueItems: true,
  items: entityOrHemiRef,
};

const cascadeStageSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['label', 'atMs', 'targets'],
  properties: {
    label: { type: 'string', minLength: 1, maxLength: 64 },
    atMs: { type: 'number', minimum: 0, maximum: 2000 },
    targets: cascadeTargetListSchema,
    bridges: cascadeBridgeListSchema,
  },
};

const cascadeSchema = {
  anyOf: [
    {
      type: 'object',
      additionalProperties: false,
      required: ['cycleMs', 'stages'],
      properties: {
        cycleMs: { type: 'number', minimum: 1000, maximum: 15000 },
        speedNote: { type: 'string', minLength: 1, maxLength: 64 },
        mode: { enum: ['loop', 'once', 'manual'] },
        trigger: { enum: ['auto', 'scroll', 'click'] },
        stages: {
          type: 'array',
          minItems: 2,
          maxItems: 8,
          items: cascadeStageSchema,
        },
      },
    },
    { type: 'null' },
  ],
};

const turntableSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['speedDegPerSec'],
  properties: {
    speedDegPerSec: { type: 'number', minimum: -20, maximum: 20 },
  },
};

const legendSchema = {
  oneOf: [
    { enum: ['off', 'auto'] },
    { type: 'array', minItems: 1, maxItems: 16, uniqueItems: true, items: stableId },
  ],
};

const hemispheresSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    global: hemisphereFilter,
    entities: {
      type: 'object',
      additionalProperties: hemisphereFilter,
    },
  },
};

const fibreFilterDirectiveSchema = {
  oneOf: [stableId, fibreFilterStateSchema],
};

const playbackSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    playing: { type: 'boolean' },
    speed: { type: 'number', minimum: 15, maximum: 160 },
    settled: { type: 'boolean' },
  },
};

const layoutSchema = { enum: ['dominant', 'split', 'detail'] };
const controlModeSchema = { enum: ['guided', 'look', 'explore'] };

const sharedSceneLayerProperties = {
  hemispheres: hemispheresSchema,
  fibreFilter: fibreFilterDirectiveSchema,
  cutaway: cutawaySchema,
  tissueOpacity: tissueOpacitySchema,
  playback: playbackSchema,
  selection: selectionSchema,
  labels: labelsListSchema,
  markers: markersListSchema,
  surfacePatches: surfacePatchesListSchema,
  streamlineHighlights: streamlineHighlightsListSchema,
  cascade: cascadeSchema,
};

const cueDeltaProperties = {
  caption: captionSchema,
  legend: legendSchema,
  camera: cameraSchema,
  showAdd: stableIdArray,
  showRemove: stableIdArray,
  ...sharedSceneLayerProperties,
  visual: stableId,
  layout: layoutSchema,
  turntable: turntableSchema,
  fidelity: stableIdArray,
};

export const sceneDirectiveSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['id', 'visual', 'camera', 'show', 'controls', 'layout'],
  properties: {
    id: stableId,
    title: nonEmptyText,
    caption: captionSchema,
    legend: legendSchema,
    visual: stableId,
    camera: cameraSchema,
    show: stableIdArray,
    fidelity: stableIdArray,
    ...sharedSceneLayerProperties,
    turntable: turntableSchema,
    entityNotes: entityNotesSchema,
    autoLabelProse: { type: 'boolean' },
    controls: {
      type: 'object',
      additionalProperties: false,
      required: ['mode'],
      properties: {
        mode: controlModeSchema,
      },
    },
    layout: layoutSchema,
  },
};

export const calloutDirectiveSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['kind', 'title', 'prompt'],
  properties: {
    kind: { enum: ['predict', 'check', 'transfer', 'retrieval', 'boundary', 'note'] },
    title: shortTitleSchema,
    objectives: {
      type: 'array',
      maxItems: 12,
      uniqueItems: true,
      items: objectiveId,
    },
    prompt: nonEmptyText,
    answer: nonEmptyText,
  },
};

const visualFieldLossPattern = {
  enum: [
    'none',
    'full',
    'nasal',
    'temporal',
    'left-half',
    'right-half',
    'upper-left',
    'upper-right',
    'lower-left',
    'lower-right',
  ],
};

const lesionSiteSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['id', 'label', 'syndrome', 'leftEyeLoss', 'rightEyeLoss', 'summary'],
  properties: {
    id: stableId,
    label: markerLabel,
    syndrome: shortLabelSchema,
    leftEyeLoss: visualFieldLossPattern,
    rightEyeLoss: visualFieldLossPattern,
    summary: markerNote,
    cue: stableId,
  },
};

function demoVariantSchema(kind, {
  required = ['caption'],
  beforeCaption = {},
  properties = {},
} = {}) {
  return {
    type: 'object',
    additionalProperties: false,
    required: ['kind', 'title', ...required],
    properties: {
      kind: { const: kind },
      title: shortTitleSchema,
      ...beforeCaption,
      caption: captionSchema,
      prompt: nonEmptyText,
      ...properties,
    },
  };
}

export const demoDirectiveSchema = {
  oneOf: [
    demoVariantSchema('image-flip', {
      required: ['visual', 'caption'],
      beforeCaption: { visual: stableId },
      properties: {
        uprightLabel: shortLabelSchema,
        invertedLabel: shortLabelSchema,
        cueUpright: stableId,
        cueInverted: stableId,
      },
    }),
    demoVariantSchema('composite-face', {
      required: ['topVisual', 'bottomVisual', 'caption'],
      beforeCaption: { topVisual: stableId, bottomVisual: stableId },
      properties: {
        alignedLabel: shortLabelSchema,
        offsetLabel: shortLabelSchema,
      },
    }),
    demoVariantSchema('receptive-field', {
      properties: {
        defaultCellType: { enum: ['on-center', 'off-center'] },
      },
    }),
    demoVariantSchema('visual-field-lesion', {
      required: ['caption', 'sites'],
      properties: {
        sites: {
          type: 'array',
          minItems: 2,
          maxItems: 6,
          items: lesionSiteSchema,
        },
      },
    }),
    demoVariantSchema('methods-explorer', {
      properties: {
        defaultMethod: {
          enum: ['single-unit', 'two-photon', 'ecog', 'meg', 'eeg', 'fnirs', 'fmri', 'dmri', 'lesion-tms'],
        },
        highlightUniversalBrain: { type: 'boolean' },
      },
    }),
    demoVariantSchema('cortical-column', {
      properties: {
        defaultChannel: {
          enum: ['all', 'magnocellular', 'parvocellular', 'koniocellular'],
        },
        defaultLayer: {
          enum: ['all', 'L1', 'L2-3', 'L4A', 'L4B', 'L4Ca', 'L4Cb', 'L5', 'L6'],
        },
        cueMagnocellular: stableId,
        cueParvocellular: stableId,
        cueKoniocellular: stableId,
      },
    }),
    demoVariantSchema('eye-optics-8ch', {
      properties: {
        defaultEye: { enum: ['both', 'left', 'right'] },
        defaultQuadrant: { enum: ['UL', 'UR', 'LL', 'LR'] },
        cueLeftHemifield: stableId,
        cueRightHemifield: stableId,
        cueMeyersLoop: stableId,
      },
    }),
    demoVariantSchema('retinotopic-v1-warp', {
      properties: {
        visual: stableId,
        defaultFixationX: { type: 'number', minimum: -1, maximum: 1 },
        defaultFixationY: { type: 'number', minimum: -1, maximum: 1 },
        cueLeftHemifield: stableId,
        cueRightHemifield: stableId,
      },
    }),
    demoVariantSchema('gabor-filter', {
      properties: {
        visual: stableId,
        defaultBand: { enum: ['lsf', 'msf', 'hsf'] },
        defaultOrientationDeg: { enum: [0, 45, 90, 135] },
        cueLsf: stableId,
        cueHsf: stableId,
      },
    }),
  ],
};

const cueStepSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['id', 'label'],
  properties: {
    id: stableId,
    label: shortLabelSchema,
    ...cueDeltaProperties,
  },
};

export const cueDirectiveSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['id', 'label'],
  properties: {
    id: stableId,
    label: shortTitleSchema,
    trigger: { enum: ['scroll', 'click', 'both'] },
    group: stableId,
    ...cueDeltaProperties,
    steps: {
      type: 'array',
      minItems: 2,
      maxItems: 8,
      items: cueStepSchema,
    },
  },
};

const commandProperties = {
  'scene.replace': { snapshot: { type: 'object' } },
  'camera.set': { camera: cameraSchema },
  'visibility.set': { entity: stableId, visible: { type: 'boolean' } },
  'hemispheres.set-global': hemisphereFilter.properties,
  'hemispheres.set-entity': { entity: stableId, ...hemisphereFilter.properties },
  'fibre-filter.set': fibreFilterStateSchema.properties,
  'cutaway.set': { position: cutawaySchema },
  'material.set': { tissueOpacity: tissueOpacitySchema },
  'playback.set': playbackSchema.properties,
  'selection.set': selectionCoreProperties,
  'visual.set': { visual: stableId, layout: layoutSchema },
  'controls.set': { mode: controlModeSchema },
  'annotations.set': {
    labels: labelsListSchema,
    markers: markersListSchema,
    cascade: cascadeSchema,
  },
  'turntable.set': turntableSchema.properties,
};

const optionalCommandProperties = {
  'fibre-filter.set': ['display', 'contextOpacity', 'combine', 'rules'],
  'selection.set': ['subparts'],
  'annotations.set': ['cascade'],
};

export const commandSchemas = Object.fromEntries(
  Object.entries(commandProperties).map(([type, properties]) => {
    const optional = new Set(optionalCommandProperties[type] ?? []);
    return [type, {
      type: 'object',
      additionalProperties: false,
      required: ['type', ...Object.keys(properties).filter((key) => !optional.has(key))],
      properties: {
        type: { const: type },
        ...properties,
      },
    }];
  }),
);
