/**
 * Data-driven Brain Atlas vocabulary grounding, concept resolution, and
 * structured entity/preset/camera lookup for the local LLM assistant.
 *
 * Pure JS only: zero dynamic code execution, zero DOM/browser globals,
 * zero browser storage, zero 3D or inference-engine imports.
 */

import { deepFreeze, ownGet, sortedUnique } from '../shared/utils.js';

export const FACE_ATLAS_CAVEAT =
  'Jülich-Brain v3.0.3 maps population cytoarchitectonic areas rather than individual fMRI face localizers (FG4 ≈ mFus-faces/FFA-2, FG2 ≈ pFus-faces/FFA-1, LOC-a ≈ OFA neighborhood, STS2 ≈ pSTS-faces)';

const ANTERIOR_EYE_CAVEAT =
  'Anterior eye->chiasm->LGN pathway uses schematic geometry with illustrative directed travel (not measured orbital anatomy or measured physiology)';

const MAX_VOCAB_ITEMS = 16;
const MAX_CANDIDATE_ENTITIES = 24;

const FALLBACK_DORSAL_TRACTS = Object.freeze([
  'tract.slf1',
  'tract.slf2',
  'tract.slf3',
  'tract.vof',
  'tract.af',
  'tract.mdlf',
]);

const FALLBACK_VENTRAL_TRACTS = Object.freeze([
  'tract.ilf',
  'tract.ifof',
]);

const KNOWN_CEREBELLAR_IDS = new Set([
  'region.julich-072',
  'region.julich-080',
  'region.julich-081',
  'region.julich-090',
]);

const CEREBELLAR_TEXT_RE = /metencephalon|cerebell|dentate|fastigial|interposed/i;
const CEREBELLAR_QUERY_RE =
  /metencephalon|cerebell|dentate\s+nucle(?:us|i)|(?:dorsal|ventral)\s+dentate|fastigial|interposed/i;

const GENERIC_SINGLE_WORD_SKIP = new Set([
  'dorsal',
  'ventral',
  'anterior',
  'posterior',
  'lateral',
  'medial',
  'superior',
  'inferior',
  'cortex',
  'nucleus',
  'nuclei',
  'gyrus',
  'gyri',
  'sulcus',
  'sulci',
  'lobe',
  'lobes',
  'middle',
  'central',
  'primary',
  'secondary',
  'tertiary',
  'first',
  'second',
  'seconds',
  'third',
  'fast',
  'faster',
  'slow',
  'slower',
  'slowly',
  'long',
  'longer',
  'short',
  'shorter',
  'superficial',
  'deep',
  'internal',
  'external',
  'upper',
  'lower',
  'front',
  'back',
  'speed',
  'degree',
  'degrees',
  'percent',
  'edit',
  'step',
  'change',
  'unchanged',
  'normal',
  'default',
  'reset',
  'clear',
  'pause',
  'paused',
  'play',
  'playing',
  'playback',
  'stop',
  'stopped',
  'spin',
  'spinning',
  'rotate',
  'rotation',
  'turntable',
  'camera',
  'cutaway',
  'slice',
  'opacity',
  'opaque',
  'transparent',
  'translucent',
  'filter',
  'preset',
  'select',
  'selected',
  'selection',
  'emphasize',
  'emphasis',
  'highlight',
  'hide',
  'remove',
  'disable',
  'enable',
  'also',
  'plus',
  'keep',
  'leave',
  'without',
  'never',
  'still',
  'current',
  'currently',
  'already',
  'home',
  'above',
  'below',
  'around',
  'zoom',
  'closer',
  'away',
  'more',
  'less',
  'half',
  'full',
  'whole',
  'all',
  'none',
  'zero',
  'both',
  'only',
  'just',
  'very',
  'quite',
  'slightly',
  'mostly',
  'fully',
  'completely',
  'view',
  'views',
  'scene',
  'visual',
]);

const SIDE_AND_MARKER_SKIP = new Set([
  'left',
  'right',
  'marker',
  'markers',
  'hemisphere',
  'hemispheres',
  'bilateral',
  'side',
  'sides',
]);

const GENERIC_STRIPPED_LABEL_SKIP = new Set([
  'frontal',
  'temporal',
  'parietal',
  'occipital',
  'cerebellum',
  'hippocampus',
  'amygdala',
  'insula',
  'thalamus',
  'cortex',
]);

const STOPWORDS = new Set([
  'a', 'an', 'and', 'are', 'area', 'areas', 'as', 'at', 'be', 'brain', 'by',
  'can', 'could', 'do', 'does', 'encode', 'encodes', 'encoding', 'for', 'from',
  'function', 'functions', 'get', 'give', 'how', 'i', 'in', 'into', 'is', 'it',
  'make', 'me', 'my', 'of', 'on', 'only', 'or', 'our', 'part', 'parts', 'please',
  'process', 'processes', 'processing', 'region', 'regions', 'see', 'set', 'show',
  'some', 'structure', 'structures', 'system', 'tell', 'that', 'the', 'their',
  'them', 'there', 'these', 'they', 'this', 'to', 'turn', 'up', 'us', 'use',
  'view', 'visualize', 'want', 'what', 'where', 'which', 'who', 'why', 'with',
  'work', 'works', 'would', 'you', 'your',
]);

const ALLOWED_CORTEX_MODIFIERS = new Set([
  'a', 'an', 'the', 'this', 'that', 'of', 'on', 'in', 'to', 'for', 'with', 'without',
  'show', 'hide', 'display', 'focus', 'isolate', 'add', 'also', 'remove', 'keep',
  'make', 'turn', 'set', 'fade', 'transparent', 'translucent', 'opaque', 'glass',
  'outer', 'whole', 'full', 'entire', 'cerebral', 'brain', 'pial', 'left', 'right',
  'bilateral', 'both', 'only', 'just', 'my', 'our', 'please', 'see', 'view',
]);

const SINGULAR_MAP = Object.freeze({
  areas: 'area',
  faces: 'face',
  eyes: 'eye',
  streams: 'stream',
  regions: 'region',
  tracts: 'tract',
  cortices: 'cortex',
  nuclei: 'nucleus',
  gyri: 'gyrus',
  sulci: 'sulcus',
  lobes: 'lobe',
  pathways: 'pathway',
  fibres: 'fibre',
  fibers: 'fiber',
  contours: 'contour',
  hemispheres: 'hemisphere',
  memories: 'memory',
  emotions: 'emotion',
  expressions: 'expression',
  labels: 'label',
  signals: 'signal',
  radiations: 'radiation',
  nerves: 'nerve',
  structures: 'structure',
  endpoints: 'endpoint',
  filters: 'filter',
  presets: 'preset',
  markers: 'marker',
  landmarks: 'landmark',
});

const PROTECTED_TRAILING_S = new Set([
  'atlas', 'lens', 'chiasm', 'thalamus', 'hippocampus', 'subiculum', 'precuneus',
  'cuneus', 'gyrus', 'sulcus', 'nucleus', 'corpus', 'callosum', 'fasciculus',
  'pons', 'basis', 'axis', 'status', 'focus', 'plus', 'radius', 'sinus',
  'fusiform', 'process', 'across', 'glass', 'less', 'mass', 'pass', 'cross',
]);

const DOMAIN_ALIASES = Object.freeze({
  'layer.cortex': ['cortical surface', 'cortical shell', 'pial surface'],
  'layer.labels': ['labels', 'annotations', 'text labels'],
  'layer.swm': ['swm', 'short-range contours', 'short-range tractography contours', 'short range'],
  'pathway.anterior': ['eye', 'eyes', 'eyeball', 'ocular', 'retina', 'retinal', 'optic nerve', 'optic chiasm', 'chiasm', 'optic tract', 'anterior pathway', 'anterior visual pathway'],
  'pathway.optic-radiation': ['optic radiation', 'meyer loop', "meyer's loop", 'geniculocalcarine'],
  'region.lgn': ['lateral geniculate nucleus', 'thalamus', 'cgl', 'lgn'],
  'region.v1': ['primary visual cortex', 'striate cortex', 'calcarine', 'hoc1', 'ba17', 'ba 17', 'visual area 1', 'area v1'],
  'region.v2': ['secondary visual cortex', 'extrastriate', 'hoc2', 'ba18', 'ba 18', 'visual area 2', 'area v2'],
  'region.v3v': ['visual area 3v', 'area v3v'],
  'region.v3d': ['visual area 3d', 'area v3d'],
  'region.v3a': ['visual area 3a', 'area v3a'],
  'region.v4v': ['visual area 4v', 'area v4v'],
  'region.v6': ['visual area 6', 'area v6'],
  'region.mt': ['v5', 'visual area 5', 'area v5', 'motion area', 'middle temporal', 'hoc5'],
  'region.fg4': ['FFA-2 / mFus-faces', 'fusiform face area', 'FFA', 'FFA-2', 'FFA2', 'mFus-faces', 'mFus', 'fusiform gyrus'],
  'region.fg2': ['FFA-1 / pFus-faces', 'fusiform face area', 'FFA', 'FFA-1', 'FFA1', 'pFus-faces', 'pFus', 'fusiform gyrus'],
  'region.loa': ['OFA neighborhood', 'occipital face area', 'OFA', 'lateral occipital cortex'],
  'region.sts2': ['pSTS-faces', 'pSTS', 'posterior superior temporal sulcus', 'superior temporal sulcus'],
  'region.julich-013': ['TPJ', 'temporoparietal junction'],
  'region.julich-026': ['dentate gyrus'],
  'region.julich-066': ['laterobasal amygdala', 'amygdala'],
  'region.julich-070': ['frontal pole', 'frontopolar cortex', 'fp2'],
  'region.fp1': ['frontal pole', 'frontopolar cortex', 'fp1'],
  'region.ofc': ['orbitofrontal cortex', 'Area Fo4'],
  'region.broca': ["Broca's area (44)", 'inferior frontal gyrus', 'Area 44', 'ba44', 'ba 44'],
  'region.julich-001': ["Broca's area (45)", 'inferior frontal gyrus', 'Area 45', 'ba45', 'ba 45'],
  'region.julich-011': ['A1 (primary auditory)', 'Heschl gyrus', 'Area TE 1.0', 'a1', 'ba41', 'ba 41'],
  'region.julich-015': ['auditory association', 'Wernicke-adjacent STG', 'Area TE 3'],
  'region.julich-048': ['M1 (posterior)', 'primary motor cortex', 'Area 4p'],
  'region.julich-049': ['M1 (anterior)', 'primary motor cortex', 'Area 4a'],
  'region.julich-051': ['S1 (Area 3a)', 'primary somatosensory cortex', 'Area 3a'],
  'region.julich-052': ['S1 (Area 3b)', 'primary somatosensory cortex', 'Area 3b'],
  'region.julich-109': ['SMA', 'supplementary motor area', 'Area 6mp'],
  'region.julich-138': ['NAc (medial)', 'nucleus accumbens'],
  'region.julich-141': ['NAc (lateral)', 'nucleus accumbens'],
  'region.julich-144': ['MGN', 'medial geniculate body', 'auditory thalamus'],
  'region.julich-145': ['STN', 'subthalamic nucleus', 'subthalamus'],
  'region.julich-151': ['BNST', 'bed nucleus of the stria terminalis'],
  'tract.ilf': ['inferior longitudinal fasciculus', 'ventral tract'],
  'tract.ifof': ['inferior fronto-occipital fasciculus', 'fronto-occipital'],
  'tract.vof': ['vertical occipital fasciculus'],
  'tract.af': ['arcuate fasciculus'],
  'tract.mdlf': ['middle longitudinal fasciculus'],
  'tract.slf1': ['superior longitudinal fasciculus 1', 'slf i'],
  'tract.slf2': ['superior longitudinal fasciculus 2', 'slf ii'],
  'tract.slf3': ['superior longitudinal fasciculus 3', 'slf iii'],
});

const FROM_SIDE_ANATOMY_AFTER_RE =
  /^(?:[-\s]+hemispheres?\b|\s+(?:side\s+of\s+(?:the\s+)?(?:brain|cortex|cerebrum)\b|(?:posterior|anterior|lateral|medial|dorsal|ventral|superior|inferior)\s+(?:parietal|temporal|occipital|frontal|superior|inferior|cingulate|insula|insular|motor|visual|geniculate|prefrontal|orbitofrontal|stream|pathway|cortex|lobe|gyrus|sulcus|nucleus|area|areas|region|regions|damage|lesion|stroke)\b|(?:(?:region|tract|pathway|layer)\.[a-z0-9-]+|ba\s*[ps]?\d+[a-z0-9]*|v\d+[a-z]?|m1|s1|a1|mt\+?|lgn|ffa\d?|ofa|psts|sma|presma|stn|mgn|bnst|tpj|nac|ofc|dlpfc|ilf|ifof|vof|af|slf\d?|mdlf|fg\d|fp\d|sts\d|hip\d|area\s+\d+[a-z0-9]*|broca(?:'s)?|wernicke(?:'s)?|hemispheric|pca|mca|aca|putamen|caudate|accumbens|pallidum|globus|subthalamus|subthalamic|angular|supramarginal|lingual|parahippocampal|entorhinal|subiculum|dentate|pulvinar|primary|secondary|extrastriate|premotor|supplementary|middle|precentral|postcentral|prefrontal|orbitofrontal|visual\s+(?:cortex|area|areas|region|regions|pathway|system|stream)|motor\s+(?:cortex|area|areas|region|regions|system|strip)|somatosensory|auditory|language|memory|reward|limbic|(?:occipital|parietal|temporal|frontal)(?!\s+(?:(?:lobe\s+)?(?:view|angle|perspective|camera)|side)\b)|insular|insula|cerebellar|cerebellum|thalamic|thalamus|striatal|striatum|hippocampal|hippocampus|amygdaloid|amygdala|fusiform|calcarine|striate|cingulate|cuneus|precuneus|operculum|planum|optic\s+radiation|arcuate|fasciculus|cortex|cortical|lobe|gyrus|sulcus|nucleus|nuclei|tract|tracts|pathway|network|brain|cerebrum|damage|lesion|stroke|injury|infarct|hemorrhage|bleed|tumor|tumour)\b|(?!(?:visual\s+)?(?:hemi)?fields?\b|eyes?\b|retinas?\b|space\b|body\b|faces?\b|hands?\b|arms?\b|legs?\b|limbs?\b)(?:(?!(?:to|for|of|in|on|at|by|with|without|before|after|during|when|while|if|that|and|or|but|where|which|who|whose|what|how|why|see|seeing|view|viewing|show|showing|inspect|inspecting|check|checking|look|looking|a|an|the|my|our|your|this|these|those|please|now|again|instead)\b)[a-z0-9'-]+\s+){0,3}(?:damage|lesion|stroke|injury|infarct|hemorrhage|bleed|tumor|tumour|resection|ablation|occlusion|ischemia|ischaemia)\b))/i;

const RAW_FROM_SIDE_RE = /\bfrom\s+(?:the\s+)?(?:left|right)\b/gi;

export function isCameraFromSideMatch(afterText) {
  const after = String(afterText ?? '');
  if (/^\s*(?:and|&|\/|or|vs\.?|versus)\s+(?:the\s+)?(?:left|right)\b/i.test(after)) {
    return false;
  }
  if (/^\s+(?!side\s+of\s+(?:the\s+)?(?:brain|cortex|cerebrum)\b)(?:[a-z0-9'-]+\s+){0,3}(?:view|viewpoint|angle|perspective|camera|side)\b/i.test(after)) {
    return true;
  }
  if (/^\s+(?:because|so|since|as|where|when|while|if|before|after|until|unless|although|though|whether|to|for|please|now|again|instead|first|next|too|also|then|and|or|but)\b/i.test(after)) {
    return true;
  }
  return !FROM_SIDE_ANATOMY_AFTER_RE.test(after);
}

export function hasCameraFromSidePhrase(text) {
  const raw = String(text ?? '');
  for (const m of raw.matchAll(RAW_FROM_SIDE_RE)) {
    if (isCameraFromSideMatch(raw.slice(m.index + m[0].length))) return true;
  }
  return false;
}

export function stripCameraFromSidePhrases(text) {
  const raw = String(text ?? '');
  return raw.replace(RAW_FROM_SIDE_RE, (full, offset) => (
    isCameraFromSideMatch(raw.slice(offset + full.length)) ? ' ' : full
  ));
}

const CAMERA_EXPLICIT_PHRASES = Object.freeze({
  home: ['home view', 'home camera', 'default view', 'reset view', 'reset camera', 'overview'],
  anterior: ['anterior view', 'front view', 'frontal view', 'from the front', 'from front'],
  posterior: ['posterior view', 'back view', 'rear view', 'from the back', 'from behind', 'from rear'],
  lateral: [
    'lateral view',
    'side view',
    'profile view',
    'profile',
    'from the side',
    'from side',
  ],
  dorsal: ['dorsal view', 'superior view'],
  top: ['top view', 'from above', 'from the top', 'from top'],
});

const CAMERA_STANDALONE_ALIASES = Object.freeze({
  home: ['home', 'default', 'overview'],
  anterior: ['front', 'frontal'],
  posterior: ['back', 'rear', 'posterior'],
  lateral: ['side', 'profile'],
  dorsal: ['superior'],
  top: ['top', 'above'],
});

const CAMERA_ANATOMY_GUARD_RE =
  /\b(?:anterior\s+(?:pathway|visual|cingulate|orbital|temporal|insula|motor|part)|posterior\s+(?:superior|inferior|parietal|temporal|cingulate|motor|gyrus|visual|thalamocortical)|dorsal\s+(?:stream|visual|pathway|area|areas|region|regions|dentate|premotor|attention)|lateral\s+(?:geniculate|occipital|prefrontal|frontal|temporal|orbitofrontal|nucleus|accumbens))\b/i;

const CAMERA_CUE_RE =
  /\b(?:camera|angle|view|viewpoint|perspective|look\s+from|view\s+from|from\s+(?:the\s+)?(?:front|back|rear|side|top|above|left|right)|profile|overview|reset\s+(?:view|camera)|camera\s+preset)\b/i;

const DEFAULT_GROUNDING_CACHE = new WeakMap();

export function normalizeWord(word) {
  if (typeof word !== 'string') return '';
  const lower = word.toLowerCase();
  if (!lower) return '';
  const mapped = ownGet(SINGULAR_MAP, lower);
  if (mapped) return mapped;
  if (lower.length < 4 || !/^[a-z]+$/.test(lower)) return lower;
  if (PROTECTED_TRAILING_S.has(lower)) return lower;
  if (lower.endsWith('ies') && lower.length >= 5) {
    return `${lower.slice(0, -3)}y`;
  }
  if (
    lower.endsWith('s') &&
    !lower.endsWith('ss') &&
    !lower.endsWith('us') &&
    !lower.endsWith('is') &&
    !lower.endsWith('ics')
  ) {
    return lower.slice(0, -1);
  }
  return lower;
}

function normalizePhrase(text) {
  if (typeof text !== 'string') return '';
  return text
    .toLowerCase()
    .replace(/[a-z]+/g, (word) => normalizeWord(word))
    .replace(/\s+/g, ' ')
    .trim();
}

function splitWords(text) {
  if (typeof text !== 'string') return [];
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

function tokenizeQuery(text) {
  if (typeof text !== 'string') return [];
  const lower = text.toLowerCase().trim();
  if (!lower) return [];
  const rawTokens = lower.split(/[^a-z0-9.-]+/).filter(Boolean);
  const tokens = new Set();
  for (const tok of rawTokens) {
    if (/^\d+(?:\.\d+)?$/.test(tok)) continue;
    const norm = /^[a-z]+$/.test(tok) ? normalizeWord(tok) : tok;
    if (tok.length >= 2 && !STOPWORDS.has(tok) && !STOPWORDS.has(norm)) {
      tokens.add(tok);
      if (norm !== tok) tokens.add(norm);
    }
    if (tok.includes('.') || tok.includes('-')) {
      for (const part of tok.split(/[.-]+/)) {
        if (/^\d+(?:\.\d+)?$/.test(part)) continue;
        const normPart = /^[a-z]+$/.test(part) ? normalizeWord(part) : part;
        if (part.length >= 2 && !STOPWORDS.has(part) && !STOPWORDS.has(normPart)) {
          tokens.add(part);
          if (normPart !== part) tokens.add(normPart);
        }
      }
    }
  }
  return [...tokens];
}

function containsWholePhrase(haystack, phrase) {
  if (!haystack || !phrase) return false;
  const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`).test(haystack);
}

function matchesPhrase(queryLower, queryNorm, phrase) {
  if (!phrase) return false;
  const pLower = phrase.toLowerCase().trim();
  if (!pLower) return false;
  if (containsWholePhrase(queryLower, pLower)) return true;
  const pNorm = normalizePhrase(pLower);
  return Boolean(pNorm && containsWholePhrase(queryNorm, pNorm));
}

function hasStandaloneCortexReference(queryLower) {
  if (!containsWholePhrase(queryLower, 'cortex')) return false;
  const words = splitWords(queryLower);
  for (let i = 0; i < words.length; i += 1) {
    if (words[i] !== 'cortex' && words[i] !== 'cortices') continue;
    if (i === 0) return true;
    const prev = words[i - 1];
    if (ALLOWED_CORTEX_MODIFIERS.has(prev)) {
      return true;
    }
  }
  return false;
}

function summarizeFidelityCaveat(fidelityRecord, entityType) {
  if (!fidelityRecord || typeof fidelityRecord !== 'object') return undefined;
  const id = fidelityRecord.id;
  if (id === 'fidelity.anterior-pathway') {
    return 'schematic geometry; illustrative directed travel (eye->chiasm->LGN)';
  }
  if (id === 'fidelity.optic-radiation') {
    return 'data-derived left hemisphere, right side mirrored at runtime; illustrative directed LGN->V1 model';
  }
  if (id === 'fidelity.association-tracts') {
    return 'data-derived bilateral streamlines; modeled 50/50 stochastic direction (not measured polarity)';
  }
  if (id === 'fidelity.superficial-white-matter') {
    return 'short-range tractography contours; undirected zero-mean vibration with no net travel (not certified U-fibres)';
  }
  if (entityType === 'region' && id === 'fidelity.julich-regions') {
    return undefined;
  }
  const geomStatuses = Array.isArray(fidelityRecord.geometry?.statuses)
    ? fidelityRecord.geometry.statuses.join('/')
    : '';
  const actStatuses = Array.isArray(fidelityRecord.activity?.statuses)
    ? fidelityRecord.activity.statuses.join('/')
    : '';
  const dir = fidelityRecord.activity?.direction;
  const parts = [];
  if (geomStatuses) parts.push(`${geomStatuses} geometry`);
  if (actStatuses && actStatuses !== 'none') {
    parts.push(`${actStatuses} activity${dir && dir !== 'none' ? ` (${dir})` : ''}`);
  }
  return parts.length > 0 ? parts.join('; ') : undefined;
}

function isCerebellarRecord(entityId, entity, julichRecord) {
  if (KNOWN_CEREBELLAR_IDS.has(entityId)) return true;
  if (julichRecord) {
    if (typeof julichRecord.stream === 'string' && CEREBELLAR_TEXT_RE.test(julichRecord.stream)) {
      return true;
    }
    if (
      (typeof julichRecord.name === 'string' && CEREBELLAR_TEXT_RE.test(julichRecord.name)) ||
      (typeof julichRecord.sourceName === 'string' && CEREBELLAR_TEXT_RE.test(julichRecord.sourceName))
    ) {
      return true;
    }
    if (Array.isArray(julichRecord.hierarchyPaths)) {
      for (const path of julichRecord.hierarchyPaths) {
        if (Array.isArray(path) && path.some((seg) => typeof seg === 'string' && CEREBELLAR_TEXT_RE.test(seg))) {
          return true;
        }
      }
    }
  }
  if (entity && typeof entity.label === 'string' && CEREBELLAR_TEXT_RE.test(entity.label)) {
    return true;
  }
  if (entity && typeof entity.atlasId === 'string' && CEREBELLAR_TEXT_RE.test(entity.atlasId)) {
    return true;
  }
  return false;
}

function deriveStreamEntities({ catalog, julichRegions, tractsMeta, cerebellarIds }) {
  const entitiesById = catalog?.entitiesById ?? {};
  const filterValid = (ids) => {
    const out = [];
    const seen = new Set();
    for (const id of ids) {
      if (typeof id !== 'string' || seen.has(id)) continue;
      if (!ownGet(entitiesById, id)) continue;
      if (cerebellarIds.has(id)) continue;
      seen.add(id);
      out.push(id);
    }
    return out;
  };

  let dorsalRegions;
  let ventralRegions;
  const regionsList = Array.isArray(julichRegions?.regions) ? julichRegions.regions : null;
  if (regionsList && regionsList.length > 0) {
    dorsalRegions = filterValid(
      regionsList
        .filter((r) => r?.stream === 'dorsal')
        .map((r) => r.entityId ?? (r.id ? `region.${r.id}` : '')),
    );
    ventralRegions = filterValid(
      regionsList
        .filter((r) => r?.stream === 'ventral')
        .map((r) => r.entityId ?? (r.id ? `region.${r.id}` : '')),
    );
  } else {
    const dorsalPresetSet = catalog?.fibreFilterPresetsById?.['fibre-filter.dorsal']?.query?.setA ?? [];
    const ventralPresetSet = catalog?.fibreFilterPresetsById?.['fibre-filter.ventral']?.query?.setA ?? [];
    dorsalRegions = filterValid(
      dorsalPresetSet.filter((id) => id !== 'region.v1' && id !== 'region.v2'),
    );
    ventralRegions = filterValid(
      ventralPresetSet.filter((id) => id !== 'region.v1' && id !== 'region.v2'),
    );
  }

  let dorsalTracts;
  let ventralTracts;
  const tractsList = Array.isArray(tractsMeta?.tracts) ? tractsMeta.tracts : null;
  if (tractsList && tractsList.length > 0) {
    dorsalTracts = filterValid(
      tractsList
        .filter((t) => t?.stream === 'dorsal' && t?.id)
        .map((t) => (t.id.startsWith('tract.') ? t.id : `tract.${t.id}`)),
    );
    ventralTracts = filterValid(
      tractsList
        .filter((t) => t?.stream === 'ventral' && t?.id)
        .map((t) => (t.id.startsWith('tract.') ? t.id : `tract.${t.id}`)),
    );
  } else {
    dorsalTracts = filterValid(FALLBACK_DORSAL_TRACTS);
    ventralTracts = filterValid(FALLBACK_VENTRAL_TRACTS);
  }

  // Order dorsal stream so core visual/parietal regions and tracts appear first
  const preferredDorsalOrder = [
    'region.mt',
    'region.v3a',
    'region.v6',
    'region.spl7a',
    'region.spl7p',
    'region.hip1',
    'region.hip2',
    'region.hip3',
    'tract.vof',
    'tract.slf1',
    'tract.slf2',
    'tract.slf3',
    'tract.af',
    'tract.mdlf',
  ];
  const dorsalAll = filterValid([...dorsalRegions, ...dorsalTracts]);
  const dorsalSet = new Set(dorsalAll);
  const dorsalOrdered = [
    ...preferredDorsalOrder.filter((id) => dorsalSet.has(id)),
    ...dorsalAll.filter((id) => !preferredDorsalOrder.includes(id)),
  ];

  const preferredVentralOrder = [
    'region.v4v',
    'region.fg4',
    'region.fg2',
    'region.loa',
    'region.lop',
    'region.fg1',
    'region.fg3',
    'tract.ilf',
    'tract.ifof',
  ];
  const ventralAll = filterValid([...ventralRegions, ...ventralTracts]);
  const ventralSet = new Set(ventralAll);
  const ventralOrdered = [
    ...preferredVentralOrder.filter((id) => ventralSet.has(id)),
    ...ventralAll.filter((id) => !preferredVentralOrder.includes(id)),
  ];

  const dualCorePreferred = [
    'region.v4v',
    'region.fg4',
    'region.fg2',
    'region.loa',
    'region.mt',
    'region.v3a',
    'region.v6',
    'region.spl7a',
    'region.hip1',
    'tract.ilf',
    'tract.ifof',
    'tract.vof',
    'tract.slf2',
  ];
  const dualEntities = filterValid([
    ...dualCorePreferred.filter((id) => dorsalSet.has(id) || ventralSet.has(id)),
    ...ventralOrdered.slice(0, 4),
    ...dorsalOrdered.slice(0, 4),
  ]);

  return {
    dorsalRegions,
    dorsalTracts,
    dorsalEntities: dorsalOrdered,
    ventralRegions,
    ventralTracts,
    ventralEntities: ventralOrdered,
    dualEntities,
  };
}

function buildCuratedConcepts({ catalog, streams }) {
  const entitiesById = catalog?.entitiesById ?? {};
  const presetsById = catalog?.fibreFilterPresetsById ?? {};
  const onlyValid = (ids) => ids.filter((id) => Boolean(ownGet(entitiesById, id)));
  const validPreset = (id) => (ownGet(presetsById, id) ? id : null);

  return [
    {
      id: 'concept.eye-anterior',
      label: 'Anterior eye-to-LGN pathway',
      keywords: [
        'eye', 'eyes', 'eyeball', 'ocular', 'retina', 'retinal',
        'optic nerve', 'optic chiasm', 'chiasm', 'optic tract',
        'parts of the eye', 'anterior pathway', 'anterior visual pathway',
      ],
      excludeIf: ['frontal eye field', 'frontal eye fields'],
      entities: onlyValid(['pathway.anterior']),
      recommendedCamera: 'anterior',
      isSpecific: true,
      caveat: ANTERIOR_EYE_CAVEAT,
    },
    {
      id: 'concept.dual-streams',
      label: 'Dorsal and ventral visual streams',
      keywords: [
        'dorsal and ventral',
        'dorsal and the ventral',
        'dorsal stream and ventral stream',
        'dorsal stream and the ventral stream',
        'ventral and dorsal',
        'ventral and the dorsal',
        'ventral stream and dorsal stream',
        'ventral stream and the dorsal stream',
        'both streams',
        'integrated stream',
        'integrated ventral',
        'dual stream',
        'dual streams',
      ],
      entities: streams.dualEntities,
      presetId: validPreset('fibre-filter.integrated-stream'),
      suppressCerebellar: true,
    },
    {
      id: 'concept.dorsal-stream',
      label: 'Dorsal visual stream',
      keywords: [
        'dorsal stream', 'dorsal visual', 'dorsal visual stream', 'dorsal pathway',
        'dorsal area', 'dorsal areas', 'dorsal region', 'dorsal regions',
        'where pathway', 'how pathway', 'parietal visual',
      ],
      excludeIf: [
        'dorsal and ventral',
        'dorsal and the ventral',
        'dorsal stream and ventral stream',
        'dorsal stream and the ventral stream',
        'ventral and dorsal',
        'ventral and the dorsal',
        'ventral stream and dorsal stream',
        'ventral stream and the dorsal stream',
        'both streams',
        'integrated stream',
        'dorsal dentate',
        'cerebell',
      ],
      entities: streams.dorsalEntities,
      presetId: validPreset('fibre-filter.dorsal'),
      suppressCerebellar: true,
    },
    {
      id: 'concept.ventral-stream',
      label: 'Ventral visual stream',
      keywords: [
        'ventral stream', 'ventral visual', 'ventral visual stream', 'ventral pathway',
        'ventral area', 'ventral areas', 'ventral region', 'ventral regions',
        'what pathway',
      ],
      excludeIf: [
        'dorsal and ventral',
        'dorsal and the ventral',
        'dorsal stream and ventral stream',
        'dorsal stream and the ventral stream',
        'ventral and dorsal',
        'ventral and the dorsal',
        'ventral stream and dorsal stream',
        'ventral stream and the dorsal stream',
        'both streams',
        'integrated stream',
        'ventral dentate',
        'cerebell',
      ],
      entities: streams.ventralEntities,
      presetId: validPreset('fibre-filter.ventral'),
      suppressCerebellar: true,
    },
    {
      id: 'concept.ffa-1',
      label: 'FFA-1 / pFus-faces (cytoarchitectonic FG2 neighborhood)',
      keywords: ['ffa-1', 'ffa1', 'pfus-faces', 'pfus'],
      entities: onlyValid(['region.fg2']),
      isSpecific: true,
      caveat: FACE_ATLAS_CAVEAT,
    },
    {
      id: 'concept.ffa-2',
      label: 'FFA-2 / mFus-faces (cytoarchitectonic FG4 neighborhood)',
      keywords: ['ffa-2', 'ffa2', 'mfus-faces', 'mfus'],
      entities: onlyValid(['region.fg4']),
      isSpecific: true,
      caveat: FACE_ATLAS_CAVEAT,
    },
    {
      id: 'concept.ffa',
      label: 'Fusiform face area (cytoarchitectonic neighborhood)',
      keywords: [
        'fusiform face', 'fusiform face area', 'fusiform face areas', 'ffa',
      ],
      excludeIf: ['ffa-1', 'ffa-2', 'ffa1', 'ffa2', 'pfus-faces', 'mfus-faces', 'pfus', 'mfus'],
      entities: onlyValid(['region.fg4', 'region.fg2']),
      isSpecific: true,
      caveat: FACE_ATLAS_CAVEAT,
    },
    {
      id: 'concept.ofa',
      label: 'Occipital face area (cytoarchitectonic neighborhood)',
      keywords: ['occipital face', 'occipital face area', 'occipital face areas', 'ofa'],
      entities: onlyValid(['region.loa']),
      isSpecific: true,
      caveat: FACE_ATLAS_CAVEAT,
    },
    {
      id: 'concept.psts',
      label: 'Posterior STS face-selective neighborhood',
      keywords: ['psts', 'psts-faces'],
      entities: onlyValid(['region.sts2']),
      isSpecific: true,
      caveat: FACE_ATLAS_CAVEAT,
    },
    {
      id: 'concept.face-network',
      label: 'Face perception & recognition network',
      keywords: [
        'face', 'faces', 'facial', 'face area', 'face areas',
        'face perception', 'face recognition', 'face processing',
        'prosopagnosia', 'capgras', 'expression', 'expressions', 'gaze',
      ],
      excludeIf: [
        'fusiform face', 'occipital face', 'ffa', 'ffa-1', 'ffa-2', 'ffa1', 'ffa2',
        'mfus-faces', 'pfus-faces', 'mfus', 'pfus', 'ofa', 'psts', 'psts-faces',
      ],
      entities: onlyValid([
        'region.fg4',
        'region.fg2',
        'region.loa',
        'region.sts2',
        'region.julich-066',
        'region.ofc',
        'tract.ilf',
        'tract.ifof',
      ]),
      caveat: FACE_ATLAS_CAVEAT,
    },
    {
      id: 'concept.memory',
      label: 'Medial temporal / hippocampal memory network',
      keywords: [
        'memory', 'memories', 'episodic', 'hippocampal', 'hippocampus',
        'medial temporal', 'consolidation', 'recall', 'spatial memory', 'spatial navigation', 'navigation',
        'amnesia', 'mtl', 'entorhinal', 'subiculum', 'dentate gyrus',
      ],
      excludeIf: ['dorsal dentate', 'ventral dentate', 'dentate nucleus', 'dentate nuclei', 'cerebell'],
      entities: onlyValid([
        'region.julich-027',
        'region.julich-025',
        'region.julich-026',
        'region.julich-067',
        'region.julich-023',
        'region.julich-024',
        'region.julich-134',
        'region.julich-135',
        'region.julich-066',
        'tract.ilf',
      ]),
      caveat:
        'population-template medial temporal/hippocampal regions (Jülich-Brain v3.0.3); does not model live memory-encoding activity or unmodeled subcortical tracts such as the fornix',
    },
    {
      id: 'concept.dentate-nucleus',
      label: 'Cerebellar dentate nuclei (dorsal and ventral)',
      keywords: ['dentate nucleus', 'dentate nuclei'],
      excludeIf: ['dorsal dentate', 'ventral dentate', 'dorsal stream', 'ventral stream'],
      entities: onlyValid(['region.julich-080', 'region.julich-081']),
      isSpecific: true,
      caveat:
        'Jülich-Brain v3.0.3 includes population-template deep cerebellar nuclei shells only (dorsal and ventral dentate nuclei), not full cerebellar cortex, with no activity model',
    },
    {
      id: 'concept.cerebellar-nuclei',
      label: 'Deep cerebellar nuclei',
      keywords: [
        'cerebellum',
        'cerebellar',
        'cerebellar nuclei',
        'cerebellar nucleus',
        'fastigial',
        'interposed',
      ],
      excludeIf: [
        'dorsal stream',
        'dorsal visual',
        'dorsal pathway',
        'ventral stream',
        'ventral visual',
        'ventral pathway',
        'dorsal dentate',
        'ventral dentate',
        'dentate nucleus',
        'dentate nuclei',
        'fastigial nucleus',
        'interposed nucleus',
      ],
      entities: onlyValid([...KNOWN_CEREBELLAR_IDS].sort()),
      isSpecific: true,
      caveat:
        'Jülich-Brain v3.0.3 includes population-template deep cerebellar nuclei shells only (fastigial, dorsal/ventral dentate, interposed), not full cerebellar cortex, with no activity model',
    },
    {
      id: 'concept.emotion',
      label: 'Limbic & affective regions',
      keywords: [
        'emotion', 'emotional', 'limbic', 'fear', 'threat',
        'anxiety', 'salience', 'disgust', 'affect', 'mood',
      ],
      entities: onlyValid([
        'region.julich-066',
        'region.julich-065',
        'region.julich-101',
        'region.julich-062',
        'region.julich-018',
        'region.julich-019',
        'region.julich-020',
        'region.ofc',
        'region.julich-151',
        'region.julich-138',
      ]),
      caveat: 'population-template limbic/affective regions (Jülich-Brain v3.0.3); static shells with no activity model',
    },
    {
      id: 'concept.reward',
      label: 'Reward & ventral striatal regions',
      keywords: [
        'reward', 'motivation', 'striatum', 'accumbens',
        'basal ganglia', 'dopamine', 'putamen', 'caudate',
      ],
      entities: onlyValid([
        'region.julich-138',
        'region.julich-141',
        'region.julich-139',
        'region.julich-140',
        'region.ofc',
        'region.julich-003',
      ]),
      caveat: 'population-template ventral striatal/orbitofrontal regions; no dopamine or reward activity modeled',
    },
    {
      id: 'concept.broca',
      label: "Broca's area (Areas 44 & 45)",
      keywords: ['broca', "broca's", 'broca area', "broca's area", 'broca region', "broca's region"],
      excludeIf: ['broca 44', 'language network', 'language system', 'speech network'],
      entities: onlyValid(['region.broca', 'region.julich-001']),
      isSpecific: true,
    },
    {
      id: 'concept.language',
      label: 'Language network',
      keywords: [
        'language', 'speech', 'reading', 'wernicke',
        'naming', 'semantic', 'words', 'aphasia',
      ],
      entities: onlyValid([
        'region.broca',
        'region.julich-001',
        'tract.af',
        'tract.slf3',
        'tract.ifof',
        'tract.ilf',
        'region.julich-012',
        'region.julich-015',
        'region.julich-013',
        'region.fg2',
        'region.fg4',
      ]),
    },
    {
      id: 'concept.auditory',
      label: 'Auditory pathway & cortex',
      keywords: ['auditory', 'hearing', 'sound', 'music', 'acoustic', 'heschl'],
      entities: onlyValid([
        'region.julich-011',
        'region.julich-014',
        'region.julich-016',
        'region.julich-012',
        'region.julich-015',
        'region.julich-144',
        'tract.mdlf',
        'tract.af',
      ]),
    },
    {
      id: 'concept.v3',
      label: 'V3 (V3v & V3d)',
      keywords: ['v3', 'visual area 3', 'area v3', 'hoc3'],
      excludeIf: ['v3.0', 'v3.0.3'],
      entities: onlyValid(['region.v3v', 'region.v3d']),
      isSpecific: true,
    },
    {
      id: 'concept.v4',
      label: 'V4 (ventral V4v)',
      keywords: ['v4', 'visual area 4', 'area v4', 'hoc4v'],
      excludeIf: ['v4.0'],
      entities: onlyValid(['region.v4v']),
      caveat: 'Jülich-Brain v3.0.3 includes ventral V4 (V4v / hOc4v) only, not dorsal V4',
      isSpecific: true,
    },
    {
      id: 'concept.visual-pathway',
      label: 'Visual system & pathway',
      keywords: ['vision', 'visual', 'visual system', 'visual pathway', 'optic pathway', 'sight'],
      excludeIf: [
        'eye', 'eyes', 'eyeball', 'ocular', 'retina', 'retinal',
        'optic nerve', 'optic chiasm', 'chiasm', 'optic tract',
        'anterior pathway', 'anterior visual',
        'dorsal stream', 'dorsal visual', 'dorsal pathway', 'dorsal area', 'dorsal areas', 'dorsal region', 'dorsal regions',
        'ventral stream', 'ventral visual', 'ventral pathway', 'ventral area', 'ventral areas', 'ventral region', 'ventral regions',
        'dorsal and ventral', 'dorsal and the ventral', 'dorsal stream and ventral stream', 'dorsal stream and the ventral stream',
        'ventral and dorsal', 'ventral and the dorsal', 'ventral stream and dorsal stream', 'ventral stream and the dorsal stream',
        'both streams', 'integrated stream',
        'primary visual', 'secondary visual', 'optic radiation', 'extrastriate',
        'ventral filter', 'dorsal filter',
      ],
      entities: onlyValid([
        'pathway.anterior',
        'pathway.optic-radiation',
        'region.lgn',
        'region.v1',
        'region.v2',
        'region.v3d',
        'region.v3v',
        'region.v4v',
        'region.mt',
        'region.fg2',
        'region.fg4',
        'tract.ilf',
        'tract.ifof',
        'tract.vof',
      ]),
    },
    {
      id: 'concept.m1',
      label: 'Primary motor cortex (M1)',
      keywords: ['m1', 'primary motor cortex', 'primary motor', 'ba4', 'ba 4', 'area 4'],
      entities: onlyValid(['region.julich-048', 'region.julich-049']),
      isSpecific: true,
    },
    {
      id: 'concept.s1',
      label: 'Primary somatosensory cortex (S1)',
      keywords: ['s1', 'primary somatosensory cortex', 'primary somatosensory'],
      entities: onlyValid(['region.julich-050', 'region.julich-051', 'region.julich-052', 'region.julich-091']),
      isSpecific: true,
    },
    {
      id: 'concept.ba3',
      label: 'Area 3 (3a & 3b, PostCG)',
      keywords: ['ba3', 'ba 3', 'area 3'],
      entities: onlyValid(['region.julich-051', 'region.julich-052']),
      isSpecific: true,
    },
    {
      id: 'concept.ba5',
      label: 'Area 5 (5L, 5M & 5Ci, SPL)',
      keywords: ['ba5', 'ba 5', 'area 5'],
      entities: onlyValid(['region.spl5l', 'region.spl5m', 'region.julich-061']),
      isSpecific: true,
    },
    {
      id: 'concept.ba6',
      label: 'Area 6 (premotor & SMA)',
      keywords: ['ba6', 'ba 6', 'area 6'],
      entities: onlyValid(['region.pcg6', 'region.julich-099', 'region.julich-100', 'region.julich-109', 'region.presma']),
      isSpecific: true,
    },
    {
      id: 'concept.ba7',
      label: 'Area 7 (7A, 7P, 7PC & 7M, SPL)',
      keywords: ['ba7', 'ba 7', 'area 7'],
      entities: onlyValid(['region.spl7a', 'region.spl7p', 'region.julich-057', 'region.julich-060']),
      isSpecific: true,
    },
    {
      id: 'concept.ba8',
      label: 'Area 8 (8d1, 8d2, 8v1 & 8v2)',
      keywords: ['ba8', 'ba 8', 'area 8'],
      entities: onlyValid(['region.sfg8', 'region.julich-119', 'region.julich-121', 'region.julich-120']),
      isSpecific: true,
    },
    {
      id: 'concept.ba24',
      label: 'Area 24 (s24, p24ab & p24c, ACC)',
      keywords: ['ba24', 'ba 24', 'area 24'],
      entities: onlyValid(['region.julich-063', 'region.julich-074', 'region.julich-075']),
      isSpecific: true,
    },
    {
      id: 'concept.ba32',
      label: 'Area 32 (s32 & p32, ACC)',
      keywords: ['ba32', 'ba 32', 'area 32'],
      entities: onlyValid(['region.julich-019', 'region.julich-020']),
      isSpecific: true,
    },
    {
      id: 'concept.motor',
      label: 'Motor system',
      keywords: ['motor', 'movement', 'premotor', 'sma', 'coordination'],
      entities: onlyValid([
        'region.julich-048',
        'region.julich-049',
        'region.pcg6',
        'region.presma',
        'region.julich-109',
        'region.julich-080',
        'region.julich-081',
        'region.julich-072',
      ]),
    },
    {
      id: 'concept.somatosensory',
      label: 'Somatosensory & interoceptive system',
      keywords: ['somatosensory', 'touch', 'tactile', 'body', 'pain', 'insula', 'interoception'],
      entities: onlyValid([
        'region.julich-050',
        'region.julich-051',
        'region.julich-052',
        'region.julich-091',
        'region.julich-029',
        'region.julich-030',
        'region.julich-062',
        'region.julich-041',
      ]),
    },
    {
      id: 'concept.executive',
      label: 'Executive control & prefrontal network',
      keywords: ['executive', 'working memory', 'attention', 'decision', 'planning', 'prefrontal', 'cognitive'],
      entities: onlyValid([
        'region.dlpfc',
        'region.fp1',
        'region.julich-070',
        'region.ofc',
        'region.sfg8',
        'region.hip1',
        'region.hip2',
        'region.spl7a',
        'tract.slf1',
        'tract.slf2',
        'tract.ifof',
      ]),
    },
    {
      id: 'concept.cholinergic',
      label: 'Basal forebrain cholinergic nuclei',
      keywords: ['cholinergic', 'arousal', 'basal forebrain', 'acetylcholine'],
      entities: onlyValid(['region.julich-092', 'region.julich-097']),
    },
  ];
}

/**
 * Builds an immutable grounding index from a validated lesson catalog plus
 * optional Atlas metadata manifests (`julichRegions`, `tractsMeta`, `regionGuides`).
 *
 * Works gracefully with `{ catalog }` alone and enriches automatically when
 * optional manifests are provided.
 *
 * @param {{
 *   catalog?: object,
 *   julichRegions?: object,
 *   tractsMeta?: object,
 *   regionGuides?: object,
 * }} [sources]
 */
export function createAtlasGrounding({
  catalog,
  julichRegions,
  tractsMeta,
  regionGuides,
} = {}) {
  const entitiesById = catalog?.entitiesById ?? {};
  const fidelityById = catalog?.fidelityById ?? {};
  const inspectablesById = catalog?.inspectablesById ?? {};
  const presetsById = catalog?.fibreFilterPresetsById ?? {};
  const selectorsById = catalog?.fibreFilterSelectorsById ?? {};
  const cameraPresets = catalog?.cameraPresets ?? {};

  const julichByEntityId = new Map();
  if (Array.isArray(julichRegions?.regions)) {
    for (const r of julichRegions.regions) {
      const entityId = r?.entityId ?? (r?.id ? `region.${r.id}` : null);
      if (entityId) julichByEntityId.set(entityId, r);
    }
  }

  const tractMetaByEntityId = new Map();
  if (Array.isArray(tractsMeta?.tracts)) {
    for (const t of tractsMeta.tracts) {
      if (!t?.id) continue;
      const entityId = t.id.startsWith('tract.') ? t.id : `tract.${t.id}`;
      tractMetaByEntityId.set(entityId, t);
    }
  }

  const guideByEntityId = new Map();
  if (Array.isArray(regionGuides?.guides)) {
    for (const g of regionGuides.guides) {
      if (g?.id && typeof g.description === 'string') {
        guideByEntityId.set(g.id, g.description);
      }
    }
  }

  // Index inspectables by owner entity (e.g. landmark.eye-left -> pathway.anterior)
  const inspectableAliasesByEntityId = new Map();
  const inspectableOwnerById = new Map();
  const inspectableIds = Array.isArray(catalog?.inspectableIds)
    ? catalog.inspectableIds
    : Object.keys(inspectablesById).sort();
  for (const inspId of inspectableIds) {
    const insp = ownGet(inspectablesById, inspId);
    if (!insp) continue;
    let ownerId = insp.entity;
    if (!ownerId || !ownGet(entitiesById, ownerId)) {
      if (inspId === 'landmark.lgn-left' || inspId === 'landmark.lgn-right') {
        ownerId = ownGet(entitiesById, 'region.lgn') ? 'region.lgn' : null;
      } else if (
        inspId === 'landmark.eye-left' ||
        inspId === 'landmark.eye-right' ||
        inspId === 'landmark.optic-chiasm'
      ) {
        ownerId = ownGet(entitiesById, 'pathway.anterior') ? 'pathway.anterior' : null;
      }
    }
    if (!ownerId || !ownGet(entitiesById, ownerId)) continue;
    inspectableOwnerById.set(inspId, ownerId);
    let bucket = inspectableAliasesByEntityId.get(ownerId);
    if (!bucket) {
      bucket = [];
      inspectableAliasesByEntityId.set(ownerId, bucket);
    }
    if (inspId !== ownerId) bucket.push(inspId);
    if (insp.shortLabel) bucket.push(insp.shortLabel);
    if (insp.label) bucket.push(insp.label);
  }

  const entityIds = Array.isArray(catalog?.entityIds)
    ? [...catalog.entityIds]
    : Object.keys(entitiesById).sort();

  const cerebellarIds = new Set();
  const entityRecords = [];
  const entityRecordById = new Map();

  for (const id of entityIds) {
    const entity = ownGet(entitiesById, id);
    if (!entity) continue;
    const julichRec = julichByEntityId.get(id) ?? null;
    const tractRec = tractMetaByEntityId.get(id) ?? null;
    const guideDescription = guideByEntityId.get(id) ?? null;

    if (isCerebellarRecord(id, entity, julichRec)) {
      cerebellarIds.add(id);
    }

    const strongAliases = [];
    const allAliases = new Set();
    const domainAliases = ownGet(DOMAIN_ALIASES, id) ?? [];
    for (const a of domainAliases) {
      strongAliases.push(a);
      allAliases.add(a);
    }
    for (const a of inspectableAliasesByEntityId.get(id) ?? []) {
      strongAliases.push(a);
      allAliases.add(a);
    }
    if (entity.atlasId) allAliases.add(entity.atlasId);
    if (entity.renderer?.id && entity.renderer.id !== id) allAliases.add(entity.renderer.id);
    if (julichRec?.atlasId) allAliases.add(julichRec.atlasId);
    if (julichRec?.sourceName && julichRec.sourceName !== entity.label) {
      allAliases.add(julichRec.sourceName);
    }
    if (julichRec?.name && julichRec.name !== entity.label) {
      allAliases.add(julichRec.name);
    }
    if (tractRec?.name && tractRec.name !== entity.label) {
      allAliases.add(tractRec.name);
    }

    // Strip parenthetical qualifiers (e.g. "Dorsal Dentate Nucleus (Cerebellum)" -> "Dorsal Dentate Nucleus")
    for (const rawName of [entity.label, julichRec?.name, julichRec?.sourceName]) {
      if (typeof rawName !== 'string' || !rawName.includes('(')) continue;
      const stripped = rawName
        .replace(/\s*\([^)]*\)\s*/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      const strippedLower = stripped.toLowerCase();
      if (
        stripped &&
        stripped !== rawName.trim() &&
        strippedLower.length >= 3 &&
        !STOPWORDS.has(strippedLower) &&
        !GENERIC_STRIPPED_LABEL_SKIP.has(strippedLower)
      ) {
        allAliases.add(stripped);
        if (strippedLower.includes(' ') || strippedLower.length >= 4) {
          strongAliases.push(stripped);
        }
      }
    }

    // Auto-derive Brodmann (BA) aliases from catalog "Area N" and leading subdivision labels
    // (e.g. Area 3b -> ba3b, Area p24ab -> bap24ab, 5L -> ba5l, 8d1 (SFG) -> ba8d1)
    for (const rawName of [entity.label, julichRec?.name, julichRec?.sourceName]) {
      if (typeof rawName !== 'string') continue;
      for (const areaMatch of rawName.matchAll(/\bArea\s+([ps]?\d+[a-z0-9]*)\b/gi)) {
        const code = areaMatch[1].toLowerCase();
        const compactBa = `ba${code}`;
        const spacedBa = `ba ${code}`;
        allAliases.add(compactBa);
        allAliases.add(spacedBa);
        strongAliases.push(compactBa);
        strongAliases.push(spacedBa);
        if (code.length >= 3 && /[a-z]/i.test(code)) {
          allAliases.add(code);
          strongAliases.push(code);
        }
      }
      const leadingCode = /^([5678][a-z][a-z0-9]*)\b/i.exec(rawName.trim())?.[1];
      if (leadingCode) {
        const code = leadingCode.toLowerCase();
        const compactBa = `ba${code}`;
        const spacedBa = `ba ${code}`;
        allAliases.add(compactBa);
        allAliases.add(spacedBa);
        strongAliases.push(compactBa);
        strongAliases.push(spacedBa);
      }
    }

    const suffix = id.includes('.') ? id.slice(id.indexOf('.') + 1) : '';
    if (suffix) allAliases.add(suffix);

    const fidelityRecord = ownGet(fidelityById, entity.fidelity);
    const caveat = summarizeFidelityCaveat(fidelityRecord, entity.type);

    const labelLower = String(entity.label ?? '').toLowerCase();
    const compactAliases = [];
    const seenCompact = new Set();
    for (const a of allAliases) {
      const aLower = String(a).toLowerCase().trim();
      if (!aLower || aLower === suffix.toLowerCase() || aLower === labelLower) continue;
      if (aLower.startsWith('landmark.')) continue;
      if (labelLower.includes(aLower.replaceAll('-', ' '))) continue;
      if (seenCompact.has(aLower)) continue;
      seenCompact.add(aLower);
      compactAliases.push(a);
    }

    const labelWords = new Set();
    for (const w of splitWords(entity.label)) {
      if (/^\d+$/.test(w) || SIDE_AND_MARKER_SKIP.has(w)) continue;
      labelWords.add(w);
      const nw = normalizeWord(w);
      if (!SIDE_AND_MARKER_SKIP.has(nw)) labelWords.add(nw);
    }
    if (julichRec?.sourceName) {
      for (const w of splitWords(julichRec.sourceName)) {
        if (/^\d+$/.test(w) || SIDE_AND_MARKER_SKIP.has(w)) continue;
        labelWords.add(w);
        const nw = normalizeWord(w);
        if (!SIDE_AND_MARKER_SKIP.has(nw)) labelWords.add(nw);
      }
    }

    const idWords = new Set();
    for (const w of splitWords(id)) {
      if (/^\d+$/.test(w) || SIDE_AND_MARKER_SKIP.has(w)) continue;
      idWords.add(w);
      const nw = normalizeWord(w);
      if (!SIDE_AND_MARKER_SKIP.has(nw)) idWords.add(nw);
    }

    const aliasPhrases = [...allAliases]
      .map((a) => String(a).toLowerCase().trim())
      .filter(Boolean);
    const strongAliasPhrases = strongAliases
      .map((a) => String(a).toLowerCase().trim())
      .filter(Boolean);
    const aliasWords = new Set();
    for (const phrase of aliasPhrases) {
      if (phrase.startsWith('landmark.')) continue;
      for (const w of splitWords(phrase)) {
        if (w.length < 2 || /^\d+$/.test(w) || SIDE_AND_MARKER_SKIP.has(w)) continue;
        aliasWords.add(w);
        const nw = normalizeWord(w);
        if (!SIDE_AND_MARKER_SKIP.has(nw)) aliasWords.add(nw);
      }
    }

    const stream = julichRec?.stream ?? tractRec?.stream ?? null;
    const hierarchyPaths = Array.isArray(julichRec?.hierarchyPaths)
      ? julichRec.hierarchyPaths
      : [];

    const record = {
      id,
      type: entity.type,
      label: String(entity.label ?? id),
      suffix,
      stream,
      cerebellar: cerebellarIds.has(id),
      hemisphereMode: entity.hemisphereMode ?? 'none',
      hierarchyPaths,
      guideDescription,
      compactAliases,
      aliasPhrases,
      strongAliasPhrases,
      labelWords,
      idWords,
      aliasWords,
      caveat,
    };
    entityRecords.push(record);
    entityRecordById.set(id, record);
  }

  const streams = deriveStreamEntities({
    catalog,
    julichRegions,
    tractsMeta,
    cerebellarIds,
  });

  const concepts = buildCuratedConcepts({ catalog, streams });
  const conceptById = Object.create(null);
  for (const concept of concepts) {
    conceptById[concept.id] = concept;
  }

  const presetIds = Array.isArray(catalog?.fibreFilterPresetIds)
    ? [...catalog.fibreFilterPresetIds]
    : Object.keys(presetsById).sort();
  const presetRecords = presetIds
    .map((id) => {
      const preset = ownGet(presetsById, id);
      if (!preset) return null;
      return {
        id,
        label: String(preset.label ?? id),
        mode: preset.query?.mode ?? 'all',
        setA: [...(preset.query?.setA ?? [])],
        setB: [...(preset.query?.setB ?? [])],
        aliases: ['fibre filter', 'fiber filter', 'filter', 'preset', String(preset.label ?? id)],
      };
    })
    .filter(Boolean);

  const selectorIds = Array.isArray(catalog?.fibreFilterSelectorIds)
    ? [...catalog.fibreFilterSelectorIds]
    : Object.keys(selectorsById).sort();
  const specialSelectorRecords = selectorIds
    .filter((id) => !ownGet(entitiesById, id))
    .map((id) => {
      const sel = ownGet(selectorsById, id);
      if (!sel) return null;
      return {
        id,
        label: String(sel.label ?? id),
        aliases: ['fibre filter', 'fiber filter', 'endpoint', 'selector', String(sel.label ?? id)],
      };
    })
    .filter(Boolean);

  const cameraPresetIds = Object.keys(cameraPresets).sort();

  return Object.freeze({
    catalog: catalog ?? null,
    entityRecords,
    entityRecordById,
    cerebellarIds,
    streams: deepFreeze(streams),
    concepts: deepFreeze(concepts),
    conceptById: deepFreeze(conceptById),
    presetRecords: deepFreeze(presetRecords),
    specialSelectorRecords: deepFreeze(specialSelectorRecords),
    cameraPresetIds: deepFreeze(cameraPresetIds),
    inspectableOwnerById,
  });
}

export function getDefaultAtlasGrounding(catalog) {
  if (!catalog || typeof catalog !== 'object') {
    return createAtlasGrounding({});
  }
  let cached = DEFAULT_GROUNDING_CACHE.get(catalog);
  if (!cached) {
    cached = createAtlasGrounding({ catalog });
    DEFAULT_GROUNDING_CACHE.set(catalog, cached);
  }
  return cached;
}

function getOrCreateGrounding(catalog) {
  return getDefaultAtlasGrounding(catalog);
}

function matchesNonVisualAreaPhrase(queryLower, queryNorm, phrase) {
  if (/^area\s+\d+[a-z0-9]*$/i.test(phrase)) {
    const escaped = phrase.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
    return new RegExp(`(?<!\\bvisual(?:\\s+cortical)?\\s+)(?<![a-z0-9])${escaped}(?![a-z0-9])`, 'i').test(queryLower);
  }
  return matchesPhrase(queryLower, queryNorm, phrase);
}

function isSuppressedVisualToken(phrase, suppressedVisualCodes) {
  if (!suppressedVisualCodes || suppressedVisualCodes.size === 0) return false;
  const norm = String(phrase ?? '').toLowerCase().trim().replace(/\s+/g, ' ');
  if (suppressedVisualCodes.has(norm)) return true;
  const stripped = norm.replace(/^(?:ba|area|visual(?:\s+cortical)?\s+area)\s*/i, '').trim();
  return Boolean(stripped && suppressedVisualCodes.has(stripped));
}

function scoreEntityDirect(
  record,
  queryLower,
  queryNorm,
  scoringTokens,
  rawQuery,
  { suppressBareFfa = false, suppressedVisualCodes = null } = {},
) {
  let score = 0;
  let isSpecific = false;
  const isFrontalEyeField = /\bfrontal\s+eye\s+fields?\b/i.test(queryLower);
  const blockVisualCodes = Boolean(
    suppressedVisualCodes &&
    suppressedVisualCodes.size > 0 &&
    !record.id.startsWith('region.v') &&
    record.id !== 'region.mt',
  );

  const idLower = record.id.toLowerCase();
  if (idLower.length >= 2 && containsWholePhrase(queryLower, idLower)) {
    score += 100;
    isSpecific = true;
  }

  const suffixLower = record.suffix.toLowerCase();
  if (
    record.id !== 'layer.cortex' &&
    suffixLower.length >= 2 &&
    !STOPWORDS.has(suffixLower) &&
    !SIDE_AND_MARKER_SKIP.has(suffixLower) &&
    !GENERIC_SINGLE_WORD_SKIP.has(suffixLower) &&
    !suffixLower.startsWith('julich-') &&
    scoringTokens.includes(suffixLower)
  ) {
    score += 65;
    isSpecific = true;
  }

  // Exact full label match
  const labelLower = record.label.toLowerCase().trim();
  if (
    labelLower.length >= 2 &&
    !STOPWORDS.has(labelLower) &&
    !(blockVisualCodes && isSuppressedVisualToken(labelLower, suppressedVisualCodes)) &&
    matchesNonVisualAreaPhrase(queryLower, queryNorm, labelLower)
  ) {
    score += labelLower.includes(' ') ? 60 : 50;
    isSpecific = true;
  }

  // Strong curated aliases & inspectables
  for (const phrase of record.strongAliasPhrases) {
    if (phrase.length < 2 || STOPWORDS.has(phrase) || SIDE_AND_MARKER_SKIP.has(phrase)) continue;
    if (!phrase.includes(' ') && GENERIC_SINGLE_WORD_SKIP.has(phrase)) continue;
    if (isFrontalEyeField && (phrase === 'eye' || phrase === 'eyes')) continue;
    if (suppressBareFfa && phrase === 'ffa') continue;
    if (blockVisualCodes && isSuppressedVisualToken(phrase, suppressedVisualCodes)) continue;
    if (matchesNonVisualAreaPhrase(queryLower, queryNorm, phrase)) {
      const multi = phrase.includes(' ') || phrase.includes('-');
      score += multi ? 65 : 50;
      isSpecific = true;
    }
  }

  // Other aliases (atlasId, sourceName, renderer id)
  for (const phrase of record.aliasPhrases) {
    if (phrase.length < 2 || STOPWORDS.has(phrase) || SIDE_AND_MARKER_SKIP.has(phrase)) continue;
    if (!phrase.includes(' ') && GENERIC_SINGLE_WORD_SKIP.has(phrase)) continue;
    if (isFrontalEyeField && (phrase === 'eye' || phrase === 'eyes')) continue;
    if (suppressBareFfa && phrase === 'ffa') continue;
    if (blockVisualCodes && isSuppressedVisualToken(phrase, suppressedVisualCodes)) continue;
    if (record.strongAliasPhrases.includes(phrase)) continue;
    if (phrase === suffixLower) continue;
    if (matchesNonVisualAreaPhrase(queryLower, queryNorm, phrase)) {
      score += phrase.includes(' ') || phrase.includes('-') ? 50 : 35;
      if (
        phrase.includes(' ') ||
        phrase.length >= 4 ||
        (phrase.length >= 2 && /[a-z]/i.test(phrase) && /\d/.test(phrase))
      ) {
        isSpecific = true;
      }
    }
  }

  // Special case: layer.cortex only matches bare/safe "cortex" (NOT "<unknown> cortex")
  if (record.id === 'layer.cortex') {
    if (hasStandaloneCortexReference(queryLower)) {
      score += 45;
      isSpecific = true;
    }
    if (
      /\b(?:hide|show|transparent|translucent|opaque|fade|cutaway|cut away)\s+(?:the\s+)?brain\b/i.test(
        rawQuery,
      )
    ) {
      score += 45;
      isSpecific = true;
    }
  }

  // Standalone uppercase "OR" explicitly refers to optic radiation
  if (record.id === 'pathway.optic-radiation' && /\bOR\b/.test(rawQuery)) {
    score += 65;
    isSpecific = true;
  }

  // Word-level scoring (skip generic directional, positional, ordinal, side, numeric, and UI/control tokens)
  for (const tok of scoringTokens) {
    if (tok.length < 2 || /^\d+(?:\.\d+)?$/.test(tok) || SIDE_AND_MARKER_SKIP.has(tok)) continue;
    if (isFrontalEyeField && (tok === 'eye' || tok === 'eyes')) continue;
    if (suppressBareFfa && tok === 'ffa') continue;
    if (blockVisualCodes && isSuppressedVisualToken(tok, suppressedVisualCodes)) continue;
    if (record.id === 'layer.cortex' && (tok === 'cortex' || tok === 'cortical')) continue;
    if (GENERIC_SINGLE_WORD_SKIP.has(tok)) continue;

    const normTok = normalizeWord(tok);
    if (SIDE_AND_MARKER_SKIP.has(normTok) || GENERIC_SINGLE_WORD_SKIP.has(normTok)) continue;
    const matchIn = (wordSet) => {
      if (wordSet.has(tok) || (normTok && wordSet.has(normTok))) return 'exact';
      if (tok.length >= 6) {
        for (const w of wordSet) {
          if (w.startsWith(tok)) return 'prefix';
        }
      }
      return null;
    };

    const idHit = matchIn(record.idWords);
    const labelHit = matchIn(record.labelWords);
    const aliasHit = matchIn(record.aliasWords);
    if (idHit === 'exact') score += 35;
    else if (idHit === 'prefix') score += 18;
    if (labelHit === 'exact') score += 30;
    else if (labelHit === 'prefix') score += 16;
    if (aliasHit === 'exact') score += 26;
    else if (aliasHit === 'prefix') score += 14;
  }

  return { score, isSpecific };
}

function matchCameraPresets(grounding, queryLower, queryNorm) {
  const matched = [];
  const hasExplicitAnatomyPhrase = CAMERA_ANATOMY_GUARD_RE.test(queryLower);
  const hasCameraCue = CAMERA_CUE_RE.test(queryLower);

  for (const presetId of grounding.cameraPresetIds) {
    const explicitPhrases = ownGet(CAMERA_EXPLICIT_PHRASES, presetId) ?? [];
    if (
      explicitPhrases.some((p) => matchesPhrase(queryLower, queryNorm, p))
      || (presetId === 'lateral' && hasCameraFromSidePhrase(queryLower))
    ) {
      matched.push(presetId);
      continue;
    }
    if (hasCameraCue) {
      const standalone = ownGet(CAMERA_STANDALONE_ALIASES, presetId) ?? [presetId];
      const candidates = [presetId, ...standalone];
      const hit = candidates.some((word) => {
        if (!matchesPhrase(queryLower, queryNorm, word)) return false;
        if (
          hasExplicitAnatomyPhrase &&
          (word === 'dorsal' || word === 'anterior' || word === 'posterior' || word === 'lateral')
        ) {
          return false;
        }
        return true;
      });
      if (hit) {
        matched.push(presetId);
      }
    }
  }
  return sortedUnique(matched);
}

const GENERIC_PRESET_TOKENS = new Set([
  'filter',
  'filters',
  'fibre',
  'fibres',
  'fiber',
  'fibers',
  'visual',
  'stream',
  'streams',
  'cortex',
  'cortices',
  'early',
  'area',
  'areas',
  'region',
  'regions',
  'preset',
  'presets',
  'contour',
  'contours',
]);

const FILTER_CLAUSE_SPLIT_RE =
  /[,;]+|\b(?:while|but)\b|\band\s+(?=(?:also|add|show|hide|remove|focus|isolate|set|make|turn|apply|filter|disable|enable|pause|play|resume|stop|select|deselect|leave|keep|don'?t|do\s+not|reset|clear|switch|use|change|cut\s*away|cutaway|opacity|transparent|translucent|opaque)\b)/i;

const FILTER_WORD_RE =
  /\b(?:filter|filters|fib(?:re|er)s?|contour|contours|swm|endpoint|endpoints|connects?|connecting|touches?|touching|preset)\b|\bfibre-filter\.[a-z0-9-]+/i;

function extractFilterScopeText(queryLower) {
  const parts = queryLower
    .split(FILTER_CLAUSE_SPLIT_RE)
    .map((s) => s.trim())
    .filter(Boolean);
  const filterParts = parts.filter((part) => FILTER_WORD_RE.test(part));
  return filterParts.length > 0 ? filterParts.join(' ') : '';
}

function matchFibrePresets(grounding, queryLower, queryNorm, tokens, matchedConcepts) {
  const hasFilterWord = FILTER_WORD_RE.test(queryLower);
  const filterScopeLower = hasFilterWord ? extractFilterScopeText(queryLower) || queryLower : '';
  const filterScopeNorm = filterScopeLower ? normalizePhrase(filterScopeLower) : '';
  const filterScopeTokens = filterScopeLower ? tokenizeQuery(filterScopeLower) : [];

  const explicit = [];
  const seenExplicit = new Set();

  // 1. Always evaluate explicit preset IDs first across the full query
  for (const preset of grounding.presetRecords) {
    const idLower = preset.id.toLowerCase();
    if (containsWholePhrase(queryLower, idLower)) {
      seenExplicit.add(preset.id);
      explicit.push(preset);
    }
  }

  // 2. Evaluate explicit preset labels/suffixes within the filter clause (or full query when filter words present)
  if (hasFilterWord) {
    const hasDualInFilter =
      (containsWholePhrase(filterScopeLower, 'dorsal') && containsWholePhrase(filterScopeLower, 'ventral')) ||
      matchesPhrase(filterScopeLower, filterScopeNorm, 'integrated stream') ||
      matchesPhrase(filterScopeLower, filterScopeNorm, 'both streams') ||
      matchesPhrase(filterScopeLower, filterScopeNorm, 'dual stream');
    const integratedPreset = grounding.presetRecords.find(
      (p) => p.id === 'fibre-filter.integrated-stream',
    );
    if (hasDualInFilter && integratedPreset && !seenExplicit.has(integratedPreset.id)) {
      seenExplicit.add(integratedPreset.id);
      explicit.push(integratedPreset);
    }

    for (const preset of grounding.presetRecords) {
      if (seenExplicit.has(preset.id)) continue;
      if (
        hasDualInFilter &&
        (preset.id === 'fibre-filter.dorsal' || preset.id === 'fibre-filter.ventral')
      ) {
        continue;
      }
      if (matchesPhrase(filterScopeLower, filterScopeNorm, preset.label)) {
        seenExplicit.add(preset.id);
        explicit.push(preset);
        continue;
      }
      const idLower = preset.id.toLowerCase();
      const suffix = idLower.includes('.') ? idLower.slice(idLower.indexOf('.') + 1) : idLower;
      const suffixTokens = splitWords(suffix).filter(
        (st) => st.length >= 3 && !STOPWORDS.has(st) && !GENERIC_PRESET_TOKENS.has(st),
      );
      const skipIntegratedSingleSide = preset.id === 'fibre-filter.integrated-stream';
      const labelWords = new Set(
        splitWords(preset.label)
          .map(normalizeWord)
          .filter(
            (lw) =>
              lw.length >= 4 &&
              !STOPWORDS.has(lw) &&
              !GENERIC_PRESET_TOKENS.has(lw) &&
              (!skipIntegratedSingleSide || (lw !== 'dorsal' && lw !== 'ventral')),
          ),
      );
      const directHit =
        suffixTokens.some((st) => filterScopeTokens.includes(st)) ||
        filterScopeTokens.some(
          (t) =>
            t.length >= 4 &&
            !STOPWORDS.has(t) &&
            !GENERIC_PRESET_TOKENS.has(t) &&
            labelWords.has(normalizeWord(t)),
        );
      if (directHit) {
        seenExplicit.add(preset.id);
        explicit.push(preset);
      }
    }
  } else {
    for (const preset of grounding.presetRecords) {
      if (seenExplicit.has(preset.id)) continue;
      if (matchesPhrase(queryLower, queryNorm, preset.label)) {
        seenExplicit.add(preset.id);
        explicit.push(preset);
      }
    }
  }

  if (explicit.length > 0) {
    return explicit;
  }

  // 3. Fall back to concept-derived presetId only when no preset was explicitly named
  //    (and when a filter clause exists, only if that concept's keywords appear in the filter clause)
  const fallback = [];
  const seenFallback = new Set();
  for (const concept of matchedConcepts) {
    if (!concept.presetId || seenFallback.has(concept.presetId)) continue;
    if (
      hasFilterWord &&
      filterScopeLower &&
      !concept.keywords.some((kw) => matchesPhrase(filterScopeLower, filterScopeNorm, kw))
    ) {
      continue;
    }
    const rec = grounding.presetRecords.find((p) => p.id === concept.presetId);
    if (rec) {
      seenFallback.add(rec.id);
      fallback.push(rec);
    }
  }
  return fallback;
}

function matchSpecialSelectors(grounding, queryLower, queryNorm, tokens) {
  const matched = [];
  for (const sel of grounding.specialSelectorRecords) {
    const idLower = sel.id.toLowerCase();
    const suffix = idLower.includes('.') ? idLower.slice(idLower.indexOf('.') + 1) : idLower;
    if (
      containsWholePhrase(queryLower, idLower) ||
      matchesPhrase(queryLower, queryNorm, sel.label) ||
      (suffix.length >= 4 && tokens.includes(suffix))
    ) {
      matched.push(sel);
    }
  }
  return matched;
}

/**
 * Expands numeric ranges and plural separator variants of "visual area(s)"
 * into individual "visual area <N>" phrases so grounding and coverage checks
 * stay identical.
 *
 * @param {string} text
 * @returns {string}
 */
export function expandPluralVisualAreas(text) {
  const raw = String(text ?? '');
  const TO_NON_RANGE_CUE_RE =
    /\b(?:compar(?:e|ed|es|ing|ison)|contrast(?:ed|s|ing)?|relat(?:e|es|ed|ing|ive)|similar(?:it(?:y|ies))?|differ(?:s|ent|ences?)?|distinguish(?:ed|es|ing)?|match(?:ed|es|ing)?|distance|versus|vs\.?|next|alongside|against|connect(?:s|ed|ing|ions?)?|link(?:s|ed|ing)?|project(?:s|ed|ing|ions?)?)\b/i;
  const isToRangeAllowedAt = (source, matchOffset) => {
    const before = source.slice(Math.max(0, matchOffset - 60), matchOffset);
    const clauseBefore = before.split(/[,;.?!]/).at(-1) ?? '';
    return !TO_NON_RANGE_CUE_RE.test(clauseBefore);
  };
  const expandIntRange = (full, startStr, endStr) => {
    const start = Number.parseInt(startStr, 10);
    const end = Number.parseInt(endStr, 10);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || end - start > 10) {
      return full;
    }
    const parts = [];
    for (let n = start; n <= end; n += 1) parts.push(String(n));
    return parts.join(', ');
  };
  // 1a. Expand V-code ranges like "V1-V3", "V1–V3", "V1—V3", "V1 through V3", and "V1 to V3" (only outside local comparison/relation cues)
  let withVRanges = raw.replace(
    /\bv(\d+)\s*([-–—]|\bto\b|\bthrough\b|\bthru\b)\s*v(\d+)\b/gi,
    (full, startStr, sep, endStr, offset) => {
      if (/^to$/i.test(sep) && !isToRangeAllowedAt(raw, offset)) return full;
      const expanded = expandIntRange(full, startStr, endStr);
      return expanded === full ? full : expanded.split(', ').map((n) => `V${n}`).join(', ');
    },
  );
  // 1b. Expand tight shorthand V-code ranges (e.g. "V1-3", "V1–3") unconditionally, and explicit "V1 through 3" outside count-noun phrases (never bare "to" or spaced "V1 - 5 facts")
  withVRanges = withVRanges.replace(
    /\bv(\d+)[-–—](\d+)\b/gi,
    (full, startStr, endStr) => {
      const expanded = expandIntRange(full, startStr, endStr);
      return expanded === full ? full : expanded.split(', ').map((n) => `V${n}`).join(', ');
    },
  );
  withVRanges = withVRanges.replace(
    /\bv(\d+)\s+\b(?:through|thru)\b\s+(\d+)\b(?!\s+(?:[a-z]+\s+){0,2}(?:slides?|scenes?|facts?|points?|ideas?|steps?|cards?|students?|people|years?|minutes?|percent|%)\b)/gi,
    (full, startStr, endStr) => {
      const expanded = expandIntRange(full, startStr, endStr);
      return expanded === full ? full : expanded.split(', ').map((n) => `V${n}`).join(', ');
    },
  );
  // 2. Expand "visual (cortical) area(s) <spec>" handling mixed lists, ranges ("1 to 3" outside local comparison cues, "1 through 3", "1—3", "1, 2-4"), and subdivision ranges ("3a-3b")
  const specRe = /\b(visual(?:\s+cortical)?)\s+areas?\s+(\d+[a-z]?(?:\s*(?:,\s*(?:and\/or|and|or)\b|[;,\/&]|[-–—]|\b(?:and\/or|and|or|to|through|thru)\b)\s*\d+[a-z]?)+)\b/gi;
  return withVRanges.replace(specRe, (_, prefix, rawSpec, offset) => {
    const allowToHere = isToRangeAllowedAt(withVRanges, offset);
    const rangeSep = allowToHere
      ? '(?:[-–—]|\\bto\\b|\\bthrough\\b|\\bthru\\b)'
      : '(?:[-–—]|\\bthrough\\b|\\bthru\\b)';
    const numRangeRe = new RegExp(`\\b(\\d+)\\s*${rangeSep}\\s*(\\d+)\\b`, 'gi');
    const subRangeRe = new RegExp(`\\b(\\d+)([a-z])\\s*${rangeSep}\\s*\\1([a-z])\\b`, 'gi');
    let spec = rawSpec.replace(numRangeRe, expandIntRange);
    spec = spec.replace(subRangeRe, (full, num, startCh, endCh) => {
      const startCode = startCh.toLowerCase().charCodeAt(0);
      const endCode = endCh.toLowerCase().charCodeAt(0);
      if (endCode <= startCode || endCode - startCode > 8) return full;
      const parts = [];
      for (let c = startCode; c <= endCode; c += 1) parts.push(`${num}${String.fromCharCode(c)}`);
      return parts.join(', ');
    });
    return spec.replace(/\b(\d+[a-z]?)\b/gi, (n) => `${prefix} area ${n}`);
  });
}

/**
 * Grounds a natural-language user query against the Atlas catalog and concepts.
 *
 * Returns structured matches with explicit `specificEntityIds` precedence and
 * `unmatched: true` whenever nothing grounded (zero blind fallback).
 *
 * @param {object} grounding
 * @param {string} query
 * @param {{ snapshot?: object }} [options]
 */
export function groundAtlasRequest(grounding, query, { snapshot } = {}) {
  const activeGrounding = grounding?.entityRecords
    ? grounding
    : getOrCreateGrounding(grounding?.catalog ?? grounding);

  const rawQuery = typeof query === 'string' ? query.trim() : '';
  const queryLower = rawQuery.toLowerCase();
  const queryNorm = normalizePhrase(queryLower);

  if (!rawQuery) {
    const emptyResult = {
      query: '',
      matchedConcepts: [],
      matchedEntities: [],
      specificEntityIds: [],
      matchedPresets: [],
      matchedCameraPresets: [],
      matchedSpecialSelectors: [],
      candidateEntityIds: [],
      caveats: [],
      unmatched: true,
    };
    Object.defineProperty(emptyResult, 'catalog', {
      value: activeGrounding.catalog,
      enumerable: false,
    });
    Object.defineProperty(emptyResult, 'index', {
      value: activeGrounding,
      enumerable: false,
    });
    return emptyResult;
  }

  const tokens = tokenizeQuery(queryLower);
  const specificFfa1 =
    matchesPhrase(queryLower, queryNorm, 'ffa-1') ||
    matchesPhrase(queryLower, queryNorm, 'ffa1') ||
    matchesPhrase(queryLower, queryNorm, 'pfus-faces') ||
    matchesPhrase(queryLower, queryNorm, 'pfus');
  const specificFfa2 =
    matchesPhrase(queryLower, queryNorm, 'ffa-2') ||
    matchesPhrase(queryLower, queryNorm, 'ffa2') ||
    matchesPhrase(queryLower, queryNorm, 'mfus-faces') ||
    matchesPhrase(queryLower, queryNorm, 'mfus');
  const hasBareFfa = /(?:^|[^a-z0-9-])ffa(?![- ]?[12]\b)(?:$|[^a-z0-9-])/i.test(queryLower);
  const suppressBareFfa = (specificFfa1 || specificFfa2) && !hasBareFfa;

  const specificFaceLocalizer =
    specificFfa1 ||
    specificFfa2 ||
    matchesPhrase(queryLower, queryNorm, 'fusiform face') ||
    matchesPhrase(queryLower, queryNorm, 'occipital face') ||
    matchesPhrase(queryLower, queryNorm, 'ffa') ||
    matchesPhrase(queryLower, queryNorm, 'ofa') ||
    matchesPhrase(queryLower, queryNorm, 'psts') ||
    matchesPhrase(queryLower, queryNorm, 'psts-faces');
  let scoringTokens = specificFaceLocalizer
    ? tokens.filter((t) => t !== 'face' && t !== 'faces')
    : tokens;
  if (suppressBareFfa) {
    scoringTokens = scoringTokens.filter((t) => t !== 'ffa');
  }

  const explicitCerebellarQuery = CEREBELLAR_QUERY_RE.test(queryLower);
  const isDentateGyrusQuery =
    matchesPhrase(queryLower, queryNorm, 'dentate gyrus') && !explicitCerebellarQuery;

  // 1. Match curated concepts
  const expandedQueryLower = expandPluralVisualAreas(queryLower);
  const expandedQueryNorm = expandedQueryLower === queryLower ? queryNorm : normalizePhrase(expandedQueryLower);
  const effectiveScoringTokens = expandedQueryLower === queryLower
    ? scoringTokens
    : tokenizeQuery(expandedQueryLower).filter((t) => (
        (!specificFaceLocalizer || (t !== 'face' && t !== 'faces'))
        && (!suppressBareFfa || t !== 'ffa')
      ));

  const visAreaSpanRe = /\bvisual(?:\s+cortical)?\s+areas?\s+(?:v?\d+[a-z]?(?:\s*(?:,\s*(?:and\/or|and|or)\b|[;,\/&]|\band\/or\b|\band\b|\bor\b)\s*v?\d+[a-z]?)*)\b/gi;
  const hasNumberedVisualArea = visAreaSpanRe.test(expandedQueryLower);
  visAreaSpanRe.lastIndex = 0;
  const nonVisualAreaLower = hasNumberedVisualArea
    ? expandedQueryLower.replace(visAreaSpanRe, ' ')
    : expandedQueryLower;
  const nonVisualAreaNorm = hasNumberedVisualArea ? normalizePhrase(nonVisualAreaLower) : expandedQueryNorm;

  const suppressedVisualCodes = new Set();
  if (hasNumberedVisualArea) {
    for (const m of expandedQueryLower.matchAll(/\bvisual(?:\s+cortical)?\s+areas?\s+(\d+[a-z0-9]*)\b/gi)) {
      const code = m[1].toLowerCase();
      const escaped = code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (!new RegExp(`(?<![a-z0-9])${escaped}(?![a-z0-9])`, 'i').test(nonVisualAreaLower)) {
        suppressedVisualCodes.add(code);
      }
    }
  }

  let matchedConcepts = [];
  let suppressCerebellar = isDentateGyrusQuery;
  for (const concept of activeGrounding.concepts) {
    const kwLower = concept.id === 'concept.visual-pathway' ? nonVisualAreaLower : expandedQueryLower;
    const kwNorm = concept.id === 'concept.visual-pathway' ? nonVisualAreaNorm : expandedQueryNorm;
    const hit = concept.keywords.some((kw) => matchesNonVisualAreaPhrase(kwLower, kwNorm, kw));
    if (!hit) continue;
    const excluded =
      Array.isArray(concept.excludeIf) &&
      concept.excludeIf.some((kw) => matchesPhrase(expandedQueryLower, expandedQueryNorm, kw));
    if (excluded) continue;
    if (concept.suppressCerebellar) suppressCerebellar = true;
    matchedConcepts.push(concept);
  }

  // Drop broad concepts triggered solely by a substring inside a matched specific concept keyword
  // (e.g. "primary motor cortex" keeps concept.m1 only, while "primary motor cortex and premotor" keeps both).
  const matchedSpecifics = matchedConcepts.filter((c) => Boolean(c.isSpecific));
  const hasBroadMatch = matchedConcepts.some((c) => !c.isSpecific);
  if (matchedSpecifics.length > 0 && hasBroadMatch) {
    const specificPhrases = matchedSpecifics
      .flatMap((c) => c.keywords.filter((kw) => matchesNonVisualAreaPhrase(expandedQueryLower, expandedQueryNorm, kw)))
      .sort((a, b) => b.length - a.length);
    let remainingLower = expandedQueryLower;
    for (const phrase of specificPhrases) {
      const escaped = phrase.toLowerCase().trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
      if (!escaped) continue;
      remainingLower = remainingLower.replace(new RegExp(`(?<![a-z0-9])${escaped}(?![a-z0-9])`, 'gi'), ' ');
    }
    const remainingNorm = normalizePhrase(remainingLower);
    matchedConcepts = matchedConcepts.filter((concept) => {
      if (concept.isSpecific) return true;
      return concept.keywords.some((kw) => matchesNonVisualAreaPhrase(remainingLower, remainingNorm, kw));
    });
  }

  // 2. Score direct entity matches first
  const visibleSet = new Set(
    Array.isArray(snapshot?.visibility?.entities) ? snapshot.visibility.entities : [],
  );

  const directResults = [];
  const specificEntitySet = new Set();
  for (const record of activeGrounding.entityRecords) {
    if (record.cerebellar && suppressCerebellar && !explicitCerebellarQuery) {
      continue;
    }
    const { score: directScore, isSpecific } = scoreEntityDirect(
      record,
      expandedQueryLower,
      expandedQueryNorm,
      effectiveScoringTokens,
      rawQuery,
      { suppressBareFfa, suppressedVisualCodes },
    );
    if (directScore > 0) {
      directResults.push({ record, directScore, isSpecific });
      if (isSpecific) {
        specificEntitySet.add(record.id);
      }
    }
  }

  // Specific sub-concepts (e.g. eye-anterior, ffa, ofa, psts) also populate specificEntitySet
  for (const concept of matchedConcepts) {
    if (concept.isSpecific) {
      for (const id of concept.entities) {
        specificEntitySet.add(id);
      }
    }
  }

  // Concept boost map
  const conceptBoostById = new Map();
  const conceptOrderIndex = new Map();
  let orderCounter = 0;
  for (const concept of matchedConcepts) {
    concept.entities.forEach((entityId, idx) => {
      const rankBoost = Math.max(12, 32 - idx);
      const prev = conceptBoostById.get(entityId) ?? 0;
      if (rankBoost > prev) conceptBoostById.set(entityId, rankBoost);
      if (!conceptOrderIndex.has(entityId)) {
        conceptOrderIndex.set(entityId, orderCounter);
        orderCounter += 1;
      }
    });
  }

  // Combine direct + concept scores
  const scoredById = new Map();
  for (const item of directResults) {
    scoredById.set(item.record.id, {
      record: item.record,
      directScore: item.directScore,
      conceptBoost: conceptBoostById.get(item.record.id) ?? 0,
      isSpecific: item.isSpecific || specificEntitySet.has(item.record.id),
    });
  }
  for (const [entityId, boost] of conceptBoostById.entries()) {
    const rec = activeGrounding.entityRecordById.get(entityId);
    if (!rec) continue;
    if (rec.cerebellar && suppressCerebellar && !explicitCerebellarQuery) continue;
    if (!scoredById.has(entityId)) {
      scoredById.set(entityId, {
        record: rec,
        directScore: 0,
        conceptBoost: boost,
        isSpecific: specificEntitySet.has(entityId),
      });
    }
  }

  const hasNonSpecificConcept = matchedConcepts.some((c) => !c.isSpecific);
  const scoredList = [...scoredById.values()]
    .map((entry) => {
      const totalScore =
        entry.directScore +
        entry.conceptBoost +
        (entry.isSpecific ? 25 : 0);
      const priority =
        entry.record.type === 'layer' ||
        entry.record.type === 'pathway' ||
        entry.record.type === 'tract'
          ? 3
          : visibleSet.has(entry.record.id)
            ? 2
            : 1;
      return {
        ...entry,
        score: totalScore,
        priority,
      };
    })
    .sort((a, b) => {
      // When a broad concept matched without specific entity hits, preserve concept ranking cleanly
      if (hasNonSpecificConcept && a.isSpecific === b.isSpecific && b.score === a.score) {
        const aIdx = conceptOrderIndex.get(a.record.id) ?? 999;
        const bIdx = conceptOrderIndex.get(b.record.id) ?? 999;
        if (aIdx !== bIdx) return aIdx - bIdx;
      }
      return (
        b.score - a.score ||
        b.priority - a.priority ||
        a.record.id.localeCompare(b.record.id)
      );
    });

  // If specific entities matched directly AND no broad concept matched, filter out weak incidental word-only hits
  let filteredEntities = scoredList;
  if (specificEntitySet.size > 0 && !hasNonSpecificConcept) {
    const specificOnly = scoredList.filter((item) => item.isSpecific);
    if (specificOnly.length > 0) {
      filteredEntities = specificOnly;
    }
  }

  const matchedEntities = filteredEntities.map((item) => ({
    id: item.record.id,
    label: item.record.label,
    ...(item.record.compactAliases.length > 0 ? { aliases: [...item.record.compactAliases] } : {}),
    ...(item.record.caveat ? { caveat: item.record.caveat } : {}),
    score: item.score,
    directScore: item.directScore,
    isSpecific: item.isSpecific,
  }));

  const specificEntityIds = matchedEntities
    .filter((e) => e.isSpecific)
    .map((e) => e.id);

  // 3. Match camera presets, fibre-filter presets, and special selectors
  const matchedCameraPresets = matchCameraPresets(activeGrounding, queryLower, queryNorm);
  const matchedPresets = matchFibrePresets(
    activeGrounding,
    queryLower,
    queryNorm,
    tokens,
    matchedConcepts,
  );
  const matchedSpecialSelectors = matchSpecialSelectors(
    activeGrounding,
    queryLower,
    queryNorm,
    tokens,
  );

  // 4. Candidate entity IDs (bounded & deduplicated)
  const candidateEntityIds = [];
  const seenCandidates = new Set();
  for (const ent of matchedEntities) {
    if (candidateEntityIds.length >= MAX_CANDIDATE_ENTITIES) break;
    if (seenCandidates.has(ent.id)) continue;
    seenCandidates.add(ent.id);
    candidateEntityIds.push(ent.id);
  }
  for (const concept of matchedConcepts) {
    for (const id of concept.entities) {
      if (candidateEntityIds.length >= MAX_CANDIDATE_ENTITIES) break;
      if (seenCandidates.has(id)) continue;
      if (activeGrounding.cerebellarIds.has(id) && suppressCerebellar && !explicitCerebellarQuery) {
        continue;
      }
      seenCandidates.add(id);
      candidateEntityIds.push(id);
    }
  }

  // 5. Deduplicated caveats
  const caveats = [];
  const seenCaveats = new Set();
  for (const concept of matchedConcepts) {
    if (concept.caveat && !seenCaveats.has(concept.caveat)) {
      seenCaveats.add(concept.caveat);
      caveats.push(concept.caveat);
    }
  }

  const unmatched =
    matchedConcepts.length === 0 &&
    matchedEntities.length === 0 &&
    matchedPresets.length === 0 &&
    matchedCameraPresets.length === 0 &&
    matchedSpecialSelectors.length === 0;

  const result = {
    query: rawQuery,
    matchedConcepts: matchedConcepts.map((c) => ({
      id: c.id,
      label: c.label,
      entities: [...c.entities],
      ...(c.presetId ? { presetId: c.presetId } : {}),
      ...(c.recommendedCamera ? { recommendedCamera: c.recommendedCamera } : {}),
      ...(c.caveat ? { caveat: c.caveat } : {}),
      ...(c.isSpecific ? { isSpecific: true } : {}),
    })),
    matchedEntities,
    specificEntityIds,
    matchedPresets: matchedPresets.map((p) => ({
      id: p.id,
      label: p.label,
      mode: p.mode,
      setA: [...p.setA],
      setB: [...p.setB],
    })),
    matchedCameraPresets,
    matchedSpecialSelectors: matchedSpecialSelectors.map((s) => ({
      id: s.id,
      label: s.label,
    })),
    candidateEntityIds,
    caveats,
    unmatched,
  };
  Object.defineProperty(result, 'catalog', {
    value: activeGrounding.catalog,
    enumerable: false,
  });
  Object.defineProperty(result, 'conceptById', {
    value: activeGrounding.conceptById,
    enumerable: false,
  });
  Object.defineProperty(result, 'index', {
    value: activeGrounding,
    enumerable: false,
  });
  return result;
}

/**
 * Resolves concept-level scientific caveats for a query.
 *
 * @param {string} userQuery
 * @param {object} [grounding]
 * @returns {string[]}
 */
export function resolveConceptCaveats(userQuery, grounding) {
  const rawQuery = typeof userQuery === 'string' ? userQuery.trim() : '';
  if (!rawQuery) return [];
  const activeGrounding = grounding?.concepts
    ? grounding
    : createAtlasGrounding({ catalog: grounding?.catalog });
  const queryLower = rawQuery.toLowerCase();
  const queryNorm = normalizePhrase(queryLower);
  const seen = new Set();
  const caveats = [];
  for (const concept of activeGrounding.concepts) {
    if (!concept.caveat || seen.has(concept.caveat)) continue;
    const hit = concept.keywords.some((kw) => matchesPhrase(queryLower, queryNorm, kw));
    if (!hit) continue;
    const excluded =
      Array.isArray(concept.excludeIf) &&
      concept.excludeIf.some((kw) => matchesPhrase(queryLower, queryNorm, kw));
    if (excluded) continue;
    seen.add(concept.caveat);
    caveats.push(concept.caveat);
  }
  return caveats;
}

/**
 * Resolves a bounded list of relevant valid Atlas vocabulary entries (entities,
 * camera presets, and fibre-filter presets/selectors) for a user query.
 *
 * Compatible with existing callers expecting `{ id, label, aliases?, caveat? }`.
 *
 * @param {string} userQuery
 * @param {{ snapshot?: object, catalog?: object, grounding?: object, includeDefaultFallback?: boolean }} [state]
 * @returns {Array<{ id: string, label: string, aliases?: string[], caveat?: string }>}
 */
export function resolveAtlasVocabulary(
  userQuery,
  { snapshot, catalog, grounding, includeDefaultFallback = false } = {},
) {
  const activeGrounding = grounding?.entityRecords
    ? grounding
    : catalog && typeof catalog === 'object'
      ? getOrCreateGrounding(catalog)
      : null;

  if (!activeGrounding || !activeGrounding.catalog) return [];

  const grounded = groundAtlasRequest(activeGrounding, userQuery, { snapshot });
  const selected = [];
  const seen = new Set();

  const pushEntry = (entry) => {
    if (selected.length >= MAX_VOCAB_ITEMS) return;
    if (seen.has(entry.id)) return;
    seen.add(entry.id);
    selected.push(entry);
  };

  // Reserve slots so explicitly matched cameras, fibre presets, and special selectors are never squeezed out by long entity lists
  const extras = [];
  for (const presetId of grounded.matchedCameraPresets) {
    extras.push({
      id: presetId,
      label: `Camera preset: ${presetId}`,
      aliases: [...(ownGet(CAMERA_STANDALONE_ALIASES, presetId) ?? [])],
    });
  }
  for (const preset of grounded.matchedPresets) {
    extras.push({
      id: preset.id,
      label: `Fibre filter preset: ${preset.label} (${preset.mode})`,
      aliases: ['fibre filter', preset.label],
    });
  }
  for (const sel of grounded.matchedSpecialSelectors) {
    extras.push({
      id: sel.id,
      label: `Fibre filter selector: ${sel.label}`,
      aliases: ['fibre filter', 'endpoint'],
    });
  }

  const maxEntities = Math.max(0, MAX_VOCAB_ITEMS - extras.length);
  for (const ent of grounded.matchedEntities.slice(0, maxEntities)) {
    pushEntry({
      id: ent.id,
      label: ent.label,
      ...(ent.aliases && ent.aliases.length > 0 ? { aliases: ent.aliases } : {}),
      ...(ent.caveat ? { caveat: ent.caveat } : {}),
    });
  }
  for (const extra of extras) {
    pushEntry(extra);
  }

  if (selected.length === 0 && includeDefaultFallback) {
    const visibleSet = new Set(
      Array.isArray(snapshot?.visibility?.entities) ? snapshot.visibility.entities : [],
    );
    const defaults = [...activeGrounding.entityRecords]
      .sort((a, b) => {
        const aPri = a.type === 'layer' || a.type === 'pathway' || a.type === 'tract' ? 3 : visibleSet.has(a.id) ? 2 : 1;
        const bPri = b.type === 'layer' || b.type === 'pathway' || b.type === 'tract' ? 3 : visibleSet.has(b.id) ? 2 : 1;
        return bPri - aPri || Number(visibleSet.has(b.id)) - Number(visibleSet.has(a.id)) || a.id.localeCompare(b.id);
      });
    for (const rec of defaults) {
      if (selected.length >= 4) break;
      pushEntry({
        id: rec.id,
        label: rec.label,
        ...(rec.compactAliases.length > 0 ? { aliases: [...rec.compactAliases] } : {}),
        ...(rec.caveat ? { caveat: rec.caveat } : {}),
      });
    }
  }

  return selected;
}
