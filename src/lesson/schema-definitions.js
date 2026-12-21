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
const httpsUrl = { type: 'string', format: 'https-url' };
const lessonAssetPath = { type: 'string', format: 'lesson-asset-path' };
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
const fibreFilterSelectors = {
  type: 'array',
  uniqueItems: true,
  items: stableId,
};
const fibreFilterQueryProperties = {
  mode: fibreFilterMode,
  setA: fibreFilterSelectors,
  setB: fibreFilterSelectors,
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
    mode: fibreFilterMode,
    setA: fibreFilterSelectors,
    setB: fibreFilterSelectors,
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
        alt: nonEmptyText,
        caption: nonEmptyText,
        credit: nonEmptyText,
        source: httpsUrl,
        aspectRatio: { type: 'number', exclusiveMinimum: 0 },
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
        alt: nonEmptyText,
        caption: nonEmptyText,
        credit: nonEmptyText,
        source: httpsUrl,
        aspectRatio: { type: 'number', exclusiveMinimum: 0 },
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
      type: 'array', maxItems: 64,
      items: {
        type: 'object', additionalProperties: false,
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

const inspectableSourceSchema = {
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
      items: inspectableSourceSchema,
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
            items: inspectableSourceSchema,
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
const sourceRecord = {
  type: 'object',
  additionalProperties: false,
  required: ['label', 'url'],
  properties: {
    label: nonEmptyText,
    url: httpsUrl,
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

const selectionSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    selected: { anyOf: [stableId, { type: 'null' }] },
    emphasized: {
      type: 'array',
      uniqueItems: true,
      items: entityOrHemiRef,
    },
    secondary: {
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

const markerItemSchema = {
  oneOf: [
    {
      type: 'object',
      additionalProperties: false,
      required: ['id', 'kind', 'label', 'mni'],
      properties: {
        id: stableId,
        kind: { enum: ['lesion', 'locus'] },
        label: markerLabel,
        mni: mniCoordSchema,
        radiusMm: { type: 'number', minimum: 3, maximum: 24 },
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
        label: markerLabel,
        mni: mniCoordSchema,
        radiusMm: { type: 'number', minimum: 3, maximum: 24 },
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
const captionSchema = { type: 'string', minLength: 1, maxLength: 280 };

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
    show: {
      type: 'array',
      uniqueItems: true,
      items: stableId,
    },
    fidelity: {
      type: 'array',
      uniqueItems: true,
      items: stableId,
    },
    hemispheres: hemispheresSchema,
    fibreFilter: fibreFilterDirectiveSchema,
    cutaway: { type: 'number', minimum: 0, maximum: 100 },
    tissueOpacity: { type: 'number', minimum: 0, maximum: 1 },
    playback: playbackSchema,
    selection: selectionSchema,
    labels: labelsListSchema,
    markers: markersListSchema,
    surfacePatches: surfacePatchesListSchema,
    streamlineHighlights: streamlineHighlightsListSchema,
    cascade: cascadeSchema,
    turntable: turntableSchema,
    entityNotes: entityNotesSchema,
    autoLabelProse: { type: 'boolean' },
    controls: {
      type: 'object',
      additionalProperties: false,
      required: ['mode'],
      properties: {
        mode: { enum: ['guided', 'look', 'explore'] },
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
    title: { type: 'string', minLength: 1, maxLength: 120 },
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
    label: { type: 'string', minLength: 1, maxLength: 64 },
    syndrome: { type: 'string', minLength: 1, maxLength: 96 },
    leftEyeLoss: visualFieldLossPattern,
    rightEyeLoss: visualFieldLossPattern,
    summary: { type: 'string', minLength: 1, maxLength: 240 },
    cue: stableId,
  },
};

export const demoDirectiveSchema = {
  oneOf: [
    {
      type: 'object',
      additionalProperties: false,
      required: ['kind', 'title', 'visual', 'caption'],
      properties: {
        kind: { const: 'image-flip' },
        title: { type: 'string', minLength: 1, maxLength: 120 },
        visual: stableId,
        caption: { type: 'string', minLength: 1, maxLength: 280 },
        prompt: nonEmptyText,
        uprightLabel: { type: 'string', minLength: 1, maxLength: 96 },
        invertedLabel: { type: 'string', minLength: 1, maxLength: 96 },
        cueUpright: stableId,
        cueInverted: stableId,
      },
    },
    {
      type: 'object',
      additionalProperties: false,
      required: ['kind', 'title', 'topVisual', 'bottomVisual', 'caption'],
      properties: {
        kind: { const: 'composite-face' },
        title: { type: 'string', minLength: 1, maxLength: 120 },
        topVisual: stableId,
        bottomVisual: stableId,
        caption: { type: 'string', minLength: 1, maxLength: 280 },
        prompt: nonEmptyText,
        alignedLabel: { type: 'string', minLength: 1, maxLength: 96 },
        offsetLabel: { type: 'string', minLength: 1, maxLength: 96 },
      },
    },
    {
      type: 'object',
      additionalProperties: false,
      required: ['kind', 'title', 'caption'],
      properties: {
        kind: { const: 'receptive-field' },
        title: { type: 'string', minLength: 1, maxLength: 120 },
        caption: { type: 'string', minLength: 1, maxLength: 280 },
        prompt: nonEmptyText,
        defaultCellType: { enum: ['on-center', 'off-center'] },
      },
    },
    {
      type: 'object',
      additionalProperties: false,
      required: ['kind', 'title', 'caption', 'sites'],
      properties: {
        kind: { const: 'visual-field-lesion' },
        title: { type: 'string', minLength: 1, maxLength: 120 },
        caption: { type: 'string', minLength: 1, maxLength: 280 },
        prompt: nonEmptyText,
        sites: {
          type: 'array',
          minItems: 2,
          maxItems: 6,
          items: lesionSiteSchema,
        },
      },
    },
    {
      type: 'object',
      additionalProperties: false,
      required: ['kind', 'title', 'caption'],
      properties: {
        kind: { const: 'methods-explorer' },
        title: { type: 'string', minLength: 1, maxLength: 120 },
        caption: { type: 'string', minLength: 1, maxLength: 280 },
        prompt: nonEmptyText,
        defaultMethod: {
          enum: ['single-unit', 'two-photon', 'ecog', 'meg', 'eeg', 'fnirs', 'fmri', 'dmri', 'lesion-tms'],
        },
        highlightUniversalBrain: { type: 'boolean' },
      },
    },
    {
      type: 'object',
      additionalProperties: false,
      required: ['kind', 'title', 'caption'],
      properties: {
        kind: { const: 'cortical-column' },
        title: { type: 'string', minLength: 1, maxLength: 120 },
        caption: { type: 'string', minLength: 1, maxLength: 280 },
        prompt: nonEmptyText,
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
    },
    {
      type: 'object',
      additionalProperties: false,
      required: ['kind', 'title', 'caption'],
      properties: {
        kind: { const: 'eye-optics-8ch' },
        title: { type: 'string', minLength: 1, maxLength: 120 },
        caption: { type: 'string', minLength: 1, maxLength: 280 },
        prompt: nonEmptyText,
        defaultEye: { enum: ['both', 'left', 'right'] },
        defaultQuadrant: { enum: ['UL', 'UR', 'LL', 'LR'] },
        cueLeftHemifield: stableId,
        cueRightHemifield: stableId,
        cueMeyersLoop: stableId,
      },
    },
    {
      type: 'object',
      additionalProperties: false,
      required: ['kind', 'title', 'caption'],
      properties: {
        kind: { const: 'retinotopic-v1-warp' },
        title: { type: 'string', minLength: 1, maxLength: 120 },
        caption: { type: 'string', minLength: 1, maxLength: 280 },
        prompt: nonEmptyText,
        visual: stableId,
        defaultFixationX: { type: 'number', minimum: -1, maximum: 1 },
        defaultFixationY: { type: 'number', minimum: -1, maximum: 1 },
        cueLeftHemifield: stableId,
        cueRightHemifield: stableId,
      },
    },
    {
      type: 'object',
      additionalProperties: false,
      required: ['kind', 'title', 'caption'],
      properties: {
        kind: { const: 'gabor-filter' },
        title: { type: 'string', minLength: 1, maxLength: 120 },
        caption: { type: 'string', minLength: 1, maxLength: 280 },
        prompt: nonEmptyText,
        visual: stableId,
        defaultBand: { enum: ['lsf', 'msf', 'hsf'] },
        defaultOrientationDeg: { enum: [0, 45, 90, 135] },
        cueLsf: stableId,
        cueHsf: stableId,
      },
    },
  ],
};

const cueStepSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['id', 'label'],
  properties: {
    id: stableId,
    label: { type: 'string', minLength: 1, maxLength: 96 },
    caption: captionSchema,
    legend: legendSchema,
    camera: cameraSchema,
    showAdd: { type: 'array', uniqueItems: true, items: stableId },
    showRemove: { type: 'array', uniqueItems: true, items: stableId },
    hemispheres: hemispheresSchema,
    fibreFilter: fibreFilterDirectiveSchema,
    cutaway: { type: 'number', minimum: 0, maximum: 100 },
    tissueOpacity: { type: 'number', minimum: 0, maximum: 1 },
    playback: playbackSchema,
    selection: selectionSchema,
    labels: labelsListSchema,
    markers: markersListSchema,
    surfacePatches: surfacePatchesListSchema,
    streamlineHighlights: streamlineHighlightsListSchema,
    cascade: cascadeSchema,
    visual: stableId,
    layout: layoutSchema,
    turntable: turntableSchema,
    fidelity: {
      type: 'array',
      uniqueItems: true,
      items: stableId,
    },
  },
};

export const cueDirectiveSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['id', 'label'],
  properties: {
    id: stableId,
    label: { type: 'string', minLength: 1, maxLength: 120 },
    trigger: { enum: ['scroll', 'click', 'both'] },
    group: stableId,
    caption: captionSchema,
    legend: legendSchema,
    camera: cameraSchema,
    showAdd: { type: 'array', uniqueItems: true, items: stableId },
    showRemove: { type: 'array', uniqueItems: true, items: stableId },
    hemispheres: hemispheresSchema,
    fibreFilter: fibreFilterDirectiveSchema,
    cutaway: { type: 'number', minimum: 0, maximum: 100 },
    tissueOpacity: { type: 'number', minimum: 0, maximum: 1 },
    playback: playbackSchema,
    selection: selectionSchema,
    labels: labelsListSchema,
    markers: markersListSchema,
    surfacePatches: surfacePatchesListSchema,
    streamlineHighlights: streamlineHighlightsListSchema,
    cascade: cascadeSchema,
    visual: stableId,
    layout: layoutSchema,
    turntable: turntableSchema,
    fidelity: {
      type: 'array',
      uniqueItems: true,
      items: stableId,
    },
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
  'hemispheres.set-global': { L: { type: 'boolean' }, R: { type: 'boolean' } },
  'hemispheres.set-entity': { entity: stableId, L: { type: 'boolean' }, R: { type: 'boolean' } },
  'fibre-filter.set': fibreFilterStateSchema.properties,
  'cutaway.set': { position: { type: 'number', minimum: 0, maximum: 100 } },
  'material.set': { tissueOpacity: { type: 'number', minimum: 0, maximum: 1 } },
  'playback.set': {
    playing: { type: 'boolean' },
    speed: { type: 'number', minimum: 15, maximum: 160 },
    settled: { type: 'boolean' },
  },
  'selection.set': {
    selected: { anyOf: [stableId, { type: 'null' }] },
    emphasized: { type: 'array', uniqueItems: true, items: entityOrHemiRef },
    subparts: { type: 'array', uniqueItems: true, items: { enum: [...ANTERIOR_SUBPART_IDS] } },
    strength: { type: 'number', minimum: 0, maximum: 1 },
  },
  'visual.set': { visual: stableId, layout: layoutSchema },
  'controls.set': { mode: { enum: ['guided', 'look', 'explore'] } },
  'annotations.set': {
    labels: labelsListSchema,
    markers: markersListSchema,
    cascade: cascadeSchema,
  },
  'turntable.set': {
    speedDegPerSec: { type: 'number', minimum: -20, maximum: 20 },
  },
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
