import { ownGet } from '../shared/utils.js';
import { createDiagnostic } from './diagnostics.js';
import { validateMarkdownFragment } from './markdown-checks.js';
import { validateCalloutDirective, validateDemoDirective } from './schemas.js';
import { parseYamlDirective } from './yaml-locator.js';

export const MAX_DEMOS_PER_SCENE = 8;
export const MAX_DEMOS_PER_LESSON = 32;

export const DEMO_CUE_FIELDS_BY_KIND = Object.freeze({
  'image-flip': Object.freeze(['cueUpright', 'cueInverted']),
  'cortical-column': Object.freeze(['cueMagnocellular', 'cueParvocellular', 'cueKoniocellular']),
  'eye-optics-8ch': Object.freeze(['cueLeftHemifield', 'cueRightHemifield', 'cueMeyersLoop']),
  'retinotopic-v1-warp': Object.freeze(['cueLeftHemifield', 'cueRightHemifield']),
  'gabor-filter': Object.freeze(['cueLsf', 'cueHsf']),
});

export function parseCalloutNode(node, { objectiveIds, validVisuals, globalDefinitions }) {
  const parsed = parseYamlDirective(node, 'callout', validateCalloutDirective);
  const diagnostics = [...parsed.diagnostics];
  if (!parsed.ok) return { callout: null, fragments: [], diagnostics };
  const { yaml } = parsed;

  const calloutObjectives = [];
  (yaml.value.objectives ?? []).forEach((id, index) => {
    if (!objectiveIds.has(id)) {
      const path = `/objectives/${index}`;
      diagnostics.push(createDiagnostic(
        'callout.semantic.unknown-objective',
        `unknown learning objective ID: ${id}`,
        { ...(yaml.locate(path) ?? yaml.origin), path },
      ));
    } else {
      calloutObjectives.push(id);
    }
  });

  diagnostics.push(...validateMarkdownFragment(yaml.value.prompt, '/prompt', yaml, validVisuals, {
    objectiveIds,
    externalDefinitions: globalDefinitions,
  }));
  if (yaml.value.answer !== undefined) {
    diagnostics.push(...validateMarkdownFragment(yaml.value.answer, '/answer', yaml, validVisuals, {
      objectiveIds,
      externalDefinitions: globalDefinitions,
    }));
  }

  const promptLine = (yaml.locate('/prompt') ?? yaml.origin).line;
  const answerLine = yaml.value.answer !== undefined ? (yaml.locate('/answer') ?? yaml.origin).line : null;
  return {
    callout: {
      type: 'callout',
      kind: yaml.value.kind,
      title: yaml.value.title,
      objectives: calloutObjectives,
      promptMarkdown: yaml.value.prompt.trim(),
      answerMarkdown: yaml.value.answer ? yaml.value.answer.trim() : null,
    },
    fragments: [
      { markdown: yaml.value.prompt, line: promptLine, path: '/prompt' },
      ...(yaml.value.answer !== undefined
        ? [{ markdown: yaml.value.answer, line: answerLine, path: '/answer' }]
        : []),
    ],
    diagnostics,
  };
}

function buildDemoVariant(value) {
  const normalizeZero = (num) => (num === 0 ? 0 : num);
  if (value.kind === 'image-flip') {
    return {
      visual: value.visual,
      uprightLabel: value.uprightLabel ?? 'Upright (holistic face configuration)',
      invertedLabel: value.invertedLabel ?? '180° Inverted (serial part inspection)',
      cueUpright: value.cueUpright ?? null,
      cueInverted: value.cueInverted ?? null,
    };
  }
  if (value.kind === 'composite-face') {
    return {
      topVisual: value.topVisual,
      bottomVisual: value.bottomVisual,
      alignedLabel: value.alignedLabel ?? 'Aligned halves — fused chimeric identity',
      offsetLabel: value.offsetLabel ?? 'Offset halves — holistic fusion broken',
    };
  }
  if (value.kind === 'receptive-field') {
    return {
      defaultCellType: value.defaultCellType ?? 'on-center',
    };
  }
  if (value.kind === 'methods-explorer') {
    return {
      defaultMethod: value.defaultMethod ?? 'fmri',
      highlightUniversalBrain: value.highlightUniversalBrain ?? false,
    };
  }
  if (value.kind === 'cortical-column') {
    return {
      defaultChannel: value.defaultChannel ?? 'all',
      defaultLayer: value.defaultLayer ?? 'all',
      cueMagnocellular: value.cueMagnocellular ?? null,
      cueParvocellular: value.cueParvocellular ?? null,
      cueKoniocellular: value.cueKoniocellular ?? null,
    };
  }
  if (value.kind === 'eye-optics-8ch') {
    return {
      defaultEye: value.defaultEye ?? 'both',
      defaultQuadrant: value.defaultQuadrant ?? 'UL',
      cueLeftHemifield: value.cueLeftHemifield ?? null,
      cueRightHemifield: value.cueRightHemifield ?? null,
      cueMeyersLoop: value.cueMeyersLoop ?? null,
    };
  }
  if (value.kind === 'retinotopic-v1-warp') {
    return {
      visual: value.visual ?? null,
      defaultFixationX: normalizeZero(value.defaultFixationX ?? 0),
      defaultFixationY: normalizeZero(value.defaultFixationY ?? 0),
      cueLeftHemifield: value.cueLeftHemifield ?? null,
      cueRightHemifield: value.cueRightHemifield ?? null,
    };
  }
  if (value.kind === 'gabor-filter') {
    return {
      visual: value.visual ?? null,
      defaultBand: value.defaultBand ?? 'lsf',
      defaultOrientationDeg: normalizeZero(value.defaultOrientationDeg ?? 90),
      cueLsf: value.cueLsf ?? null,
      cueHsf: value.cueHsf ?? null,
    };
  }
  return {
    sites: value.sites.map((site) => ({
      id: site.id,
      label: site.label,
      syndrome: site.syndrome,
      leftEyeLoss: site.leftEyeLoss,
      rightEyeLoss: site.rightEyeLoss,
      summary: site.summary,
      cue: site.cue ?? null,
    })),
  };
}

export function parseDemoNode(node, parentDirective, {
  visualIds,
  validVisuals,
  objectiveIds,
  globalDefinitions,
}) {
  const parsed = parseYamlDirective(node, 'demo', validateDemoDirective);
  const diagnostics = [...parsed.diagnostics];
  if (!parsed.ok) return { demo: null, fragments: [], diagnostics };
  const { yaml } = parsed;

  if (!parentDirective) {
    diagnostics.push(createDiagnostic(
      'lesson.directive.order',
      'atlas-demo directives must appear inside a scene section',
      { ...yaml.origin, path: '' },
    ));
    return { demo: null, fragments: [], diagnostics };
  }

  const visualKeys = yaml.value.kind === 'image-flip'
    ? [['visual', yaml.value.visual]]
    : yaml.value.kind === 'composite-face'
      ? [['topVisual', yaml.value.topVisual], ['bottomVisual', yaml.value.bottomVisual]]
      : (yaml.value.kind === 'retinotopic-v1-warp' || yaml.value.kind === 'gabor-filter')
        && yaml.value.visual !== undefined
        ? [['visual', yaml.value.visual]]
        : [];
  let missingVisual = false;
  for (const [key, visualId] of visualKeys) {
    if (!visualIds.has(visualId)) {
      missingVisual = true;
      const path = `/${key}`;
      diagnostics.push(createDiagnostic(
        'demo.semantic.unknown-visual',
        `unknown demo visual ID: ${visualId}`,
        { ...(yaml.locate(path) ?? yaml.origin), path },
      ));
    }
  }
  if (missingVisual) return { demo: null, fragments: [], diagnostics };

  if (yaml.value.kind === 'visual-field-lesion') {
    const seenSiteIds = new Set();
    let duplicateSite = false;
    yaml.value.sites.forEach((site, idx) => {
      if (seenSiteIds.has(site.id)) {
        duplicateSite = true;
        const path = `/sites/${idx}/id`;
        diagnostics.push(createDiagnostic(
          'demo.semantic.duplicate-site',
          `duplicate visual-field lesion site ID: ${site.id}`,
          { ...(yaml.locate(path) ?? yaml.origin), path },
        ));
      }
      seenSiteIds.add(site.id);
    });
    if (duplicateSite) return { demo: null, fragments: [], diagnostics };
  }

  if (yaml.value.prompt !== undefined) {
    diagnostics.push(...validateMarkdownFragment(yaml.value.prompt, '/prompt', yaml, validVisuals, {
      objectiveIds,
      externalDefinitions: globalDefinitions,
    }));
  }

  const demoVariant = buildDemoVariant(yaml.value);
  return {
    demo: {
      type: 'demo',
      kind: yaml.value.kind,
      title: yaml.value.title,
      caption: yaml.value.caption,
      promptMarkdown: yaml.value.prompt ? yaml.value.prompt.trim() : null,
      ...demoVariant,
      source: {
        line: node.position.start.line,
        column: node.position.start.column,
      },
    },
    fragments: yaml.value.prompt !== undefined
      ? [{ markdown: yaml.value.prompt, line: (yaml.locate('/prompt') ?? yaml.origin).line, path: '/prompt' }]
      : [],
    diagnostics,
  };
}

export function validateDemoCueRefs(blocks, seenCueIds) {
  const diagnostics = [];
  for (const block of blocks) {
    if (block.type !== 'demo') continue;
    const cueFields = ownGet(DEMO_CUE_FIELDS_BY_KIND, block.kind);
    if (cueFields) {
      for (const field of cueFields) {
        const cueRef = block[field];
        if (cueRef && !seenCueIds.has(cueRef)) {
          diagnostics.push(createDiagnostic(
            'demo.semantic.unknown-cue',
            `unknown demo cue ID in scene: ${cueRef}`,
            { ...block.source, path: `/${field}` },
          ));
        }
      }
    } else if (block.kind === 'visual-field-lesion') {
      block.sites.forEach((site, idx) => {
        if (site.cue && !seenCueIds.has(site.cue)) {
          diagnostics.push(createDiagnostic(
            'demo.semantic.unknown-cue',
            `unknown demo cue ID in scene: ${site.cue}`,
            { ...block.source, path: `/sites/${idx}/cue` },
          ));
        }
      });
    }
  }
  return diagnostics;
}
