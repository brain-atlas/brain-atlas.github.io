// DOM/SVG/2D-Canvas renderer for all 9 interactive atlas-demo widgets.
// Pure neuroscience/math logic stays in src/ui/demos/.

import { node } from './dom.js';
import {
  CORTICAL_CHANNELS,
  CORTICAL_LAYERS,
  DEMO_PALETTE,
  GABOR_BANDS,
  GABOR_ORIENTATIONS,
  METHODS_AXES,
  NEURO_METHODS,
  OPTICS_EYES,
  OPTICS_QUADRANTS,
  evaluateCorticalColumn,
  evaluateGaborFilter,
  evaluateMethodsExplorer,
  evaluateReceptiveField,
  evaluateRetinotopicV1Warp,
  projectRetinotopicV1Point,
  traceEyeOptics8Channels,
} from '../ui/demos/index.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const ILLUSTRATIVE_DEMO_KINDS = new Set([
  'receptive-field',
  'methods-explorer',
  'cortical-column',
  'eye-optics-8ch',
  'retinotopic-v1-warp',
  'gabor-filter',
]);

let demoInstanceCounter = 0;

function svgEl(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== null && v !== undefined) el.setAttribute(k, String(v));
  }
  return el;
}

function scotomaRectForLoss(loss, eyeSide, cx, cy, r) {
  let normalized = loss;
  if (loss === 'nasal') normalized = eyeSide === 'L' ? 'right-half' : 'left-half';
  else if (loss === 'temporal') normalized = eyeSide === 'L' ? 'left-half' : 'right-half';
  switch (normalized) {
    case 'full': return { x: cx - r, y: cy - r, width: r * 2, height: r * 2 };
    case 'left-half': return { x: cx - r, y: cy - r, width: r, height: r * 2 };
    case 'right-half': return { x: cx, y: cy - r, width: r, height: r * 2 };
    case 'upper-left': return { x: cx - r, y: cy - r, width: r, height: r };
    case 'upper-right': return { x: cx, y: cy - r, width: r, height: r };
    case 'lower-left': return { x: cx - r, y: cy, width: r, height: r };
    case 'lower-right': return { x: cx, y: cy, width: r, height: r };
    default: return null;
  }
}

function parseHexRgb(hex) {
  const clean = String(hex).replace('#', '');
  const n = Number.parseInt(clean, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

const STAGE_RGB = parseHexRgb(DEMO_PALETTE.bgStage);
const CYAN_RGB = parseHexRgb(DEMO_PALETTE.cyan);
const CORAL_RGB = parseHexRgb(DEMO_PALETTE.coral);

function paintGrayscaleCanvas(canvas, gridSize, values) {
  if (!canvas) return;
  canvas.width = gridSize;
  canvas.height = gridSize;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const img = ctx.createImageData(gridSize, gridSize);
  const data = img.data;
  for (let i = 0; i < values.length; i++) {
    const v = Math.max(0, Math.min(1, values[i]));
    const c = Math.round(v * 238);
    const offset = i * 4;
    data[offset] = c;
    data[offset + 1] = Math.round(Math.min(255, c * 1.02));
    data[offset + 2] = Math.round(Math.min(255, c * 1.06));
    data[offset + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
}

function paintDivergingCanvas(canvas, gridSize, values) {
  if (!canvas) return;
  canvas.width = gridSize;
  canvas.height = gridSize;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const img = ctx.createImageData(gridSize, gridSize);
  const data = img.data;
  for (let i = 0; i < values.length; i++) {
    const v = Math.max(-1, Math.min(1, values[i]));
    const mag = Math.abs(v);
    const target = v >= 0 ? CYAN_RGB : CORAL_RGB;
    const offset = i * 4;
    data[offset] = Math.round(STAGE_RGB[0] + (target[0] - STAGE_RGB[0]) * mag);
    data[offset + 1] = Math.round(STAGE_RGB[1] + (target[1] - STAGE_RGB[1]) * mag);
    data[offset + 2] = Math.round(STAGE_RGB[2] + (target[2] - STAGE_RGB[2]) * mag);
    data[offset + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
}

function createVisualReferenceImg(visual, altFallback, resolveVisualUrl, className) {
  const img = document.createElement('img');
  img.className = className;
  img.alt = visual?.alt ?? altFallback;
  img.loading = 'lazy';
  img.decoding = 'async';
  img.referrerPolicy = 'no-referrer';
  if (visual?.asset) img.dataset.declaredAsset = visual.asset;
  if (visual) {
    const url = resolveVisualUrl(visual);
    if (url) img.src = url;
  }
  return img;
}

function createProceduralWarpTargetSvg(className) {
  const svg = svgEl('svg', {
    class: className,
    viewBox: '0 0 200 200',
    'aria-hidden': 'true',
  });
  svg.append(svgEl('rect', { x: 0, y: 0, width: 200, height: 200, fill: DEMO_PALETTE.bgDeep }));
  const wedges = [
    ['M 100 100 L 0 100 L 0 0 L 100 0 Z', DEMO_PALETTE.textMuted, 0.1],
    ['M 100 100 L 100 0 L 200 0 L 200 100 Z', DEMO_PALETTE.textMuted, 0.05],
    ['M 100 100 L 0 100 L 0 200 L 100 200 Z', DEMO_PALETTE.textMuted, 0.05],
    ['M 100 100 L 200 100 L 200 200 L 100 200 Z', DEMO_PALETTE.textMuted, 0.1],
  ];
  for (const [d, fill, opacity] of wedges) {
    svg.append(svgEl('path', { d, fill, 'fill-opacity': opacity }));
  }
  for (let i = 0; i < 12; i++) {
    const angle = (i * Math.PI) / 6;
    const x2 = 100 + Math.cos(angle) * 140;
    const y2 = 100 + Math.sin(angle) * 140;
    svg.append(svgEl('line', {
      x1: 100, y1: 100, x2: x2.toFixed(1), y2: y2.toFixed(1),
      stroke: i % 2 === 0 ? DEMO_PALETTE.textPrimary : DEMO_PALETTE.textMuted,
      'stroke-width': i % 2 === 0 ? 1.2 : 0.8,
      'stroke-opacity': 0.34,
    }));
  }
  const rings = [
    [12, DEMO_PALETTE.textPrimary, 1.4, 0.72],
    [22, DEMO_PALETTE.amber, 1.5, 0.65],
    [34, DEMO_PALETTE.emerald, 1.6, 0.6],
    [48, DEMO_PALETTE.blue, 1.5, 0.55],
    [62, DEMO_PALETTE.amberSignal, 1.5, 0.52],
    [76, DEMO_PALETTE.mint, 1.4, 0.48],
    [90, DEMO_PALETTE.blue, 1.4, 0.45],
    [108, DEMO_PALETTE.amber, 1.4, 0.4],
  ];
  for (const [r, stroke, sw, op] of rings) {
    svg.append(svgEl('circle', {
      cx: 100, cy: 100, r, fill: 'none', stroke, 'stroke-width': sw, 'stroke-opacity': op,
      'stroke-dasharray': r % 24 === 0 ? '4 3' : null,
    }));
  }
  for (let pos = 12; pos < 192; pos += 16) {
    if (Math.abs(pos - 100) < 10) continue;
    const alt = ((pos - 12) / 16) % 2 === 0;
    svg.append(
      svgEl('rect', {
        x: pos - 3, y: 97, width: 6, height: 6,
        fill: alt ? DEMO_PALETTE.textPrimary : DEMO_PALETTE.amber,
        'fill-opacity': 0.58,
      }),
      svgEl('rect', {
        x: 97, y: pos - 3, width: 6, height: 6,
        fill: alt ? DEMO_PALETTE.textPrimary : DEMO_PALETTE.amber, 'fill-opacity': 0.58,
      }),
    );
  }
  const corners = [
    [18, 18],
    [154, 18],
    [18, 154],
    [154, 154],
  ];
  for (const [ox, oy] of corners) {
    for (let k = 0; k < 5; k++) {
      svg.append(svgEl('rect', {
        x: ox + k * 6, y: oy, width: 2.5, height: 28,
        fill: k % 2 === 0 ? DEMO_PALETTE.textPrimary : DEMO_PALETTE.amber,
        'fill-opacity': k % 2 === 0 ? 0.42 : 0.48,
      }));
    }
  }
  return svg;
}

function makeDetailRow(label, value, { mono = false } = {}) {
  const row = node('div', 'lesson-demo-detail-row');
  row.append(
    node('dt', 'lesson-demo-detail-term', label),
    node('dd', mono ? 'lesson-demo-detail-value is-mono' : 'lesson-demo-detail-value', value),
  );
  return row;
}

function polylinePoints(points, mapX, mapY) {
  return points.map((pt) => `${mapX(pt).toFixed(1)},${mapY(pt).toFixed(1)}`).join(' ');
}

function formatSigned(value) {
  const rounded = Math.round(value * 100) / 100;
  const clean = rounded === 0 ? 0 : rounded;
  return `${clean > 0 ? '+' : ''}${clean.toFixed(2)}`;
}

const METHOD_LABEL_OFFSETS = Object.freeze({
  'single-unit': { dx: 15, dy: -8, anchor: 'start' },
  'two-photon': { dx: 11, dy: 4, anchor: 'start' },
  ecog: { dx: -15, dy: -7, anchor: 'end' },
  meg: { dx: 0, dy: -16, anchor: 'middle' },
  eeg: { dx: 14, dy: -10, anchor: 'start' },
  fnirs: { dx: -15, dy: -8, anchor: 'end' },
  fmri: { dx: -16, dy: 4, anchor: 'end' },
  dmri: { dx: 12, dy: 4, anchor: 'start' },
  'lesion-tms': { dx: -14, dy: 12, anchor: 'end' },
});

export function createDemoBlockRenderer({
  markdownFragment,
  findLessonVisual,
  resolveVisualUrl,
  isLessonInteractive = () => false,
  activateSceneCue = () => {},
  registerDemoCueSyncer = () => {},
  onExpandDemo = null,
} = {}) {
  return function renderDemoBlock(demo, seen, { sceneIndex = null, markers = [] } = {}) {
    const demoUid = ++demoInstanceCounter;
    const box = node('aside', 'lesson-callout lesson-demo');
    box.dataset.kind = 'demo';
    box.dataset.demoKind = demo.kind;

    const header = node('div', 'lesson-callout-header');
    header.append(
      node(
        'span',
        'lesson-callout-kicker',
        ILLUSTRATIVE_DEMO_KINDS.has(demo.kind) ? 'Illustrative model · Interactive demo' : 'Interactive demo',
      ),
    );
    const headerActions = node('div', 'lesson-demo-header-actions');
    const statusPill = node('span', 'lesson-demo-status');
    statusPill.setAttribute('aria-live', 'polite');
    headerActions.append(statusPill);

    const interactiveWrap = node('div', 'lesson-demo-interactive');
    const lightboxStatus = node('span', 'lesson-demo-status lesson-demo-lightbox-status');
    lightboxStatus.setAttribute('aria-hidden', 'true');
    interactiveWrap.append(lightboxStatus);

    const setStatus = (text) => {
      statusPill.textContent = text;
      lightboxStatus.textContent = text;
    };

    if (onExpandDemo) {
      const expandBtn = node('button', 'lesson-demo-expand', 'Expand');
      expandBtn.type = 'button';
      expandBtn.setAttribute('aria-label', `Expand ${demo.title} demo`);
      expandBtn.addEventListener('click', () => {
        if (interactiveWrap.classList.contains('is-in-lightbox')) return;
        statusPill.removeAttribute('aria-live');
        statusPill.setAttribute('aria-hidden', 'true');
        lightboxStatus.removeAttribute('aria-hidden');
        lightboxStatus.setAttribute('aria-live', 'polite');
        onExpandDemo({
          title: demo.title,
          caption: demo.caption,
          element: interactiveWrap,
          onClose: () => {
            lightboxStatus.removeAttribute('aria-live');
            lightboxStatus.setAttribute('aria-hidden', 'true');
            statusPill.removeAttribute('aria-hidden');
            statusPill.setAttribute('aria-live', 'polite');
          },
        }, expandBtn);
      });
      headerActions.append(expandBtn);
    }

    header.append(headerActions);
    box.append(header);
    box.append(node('h3', 'lesson-callout-title', demo.title));

    if (demo.promptMarkdown) {
      const body = node('div', 'lesson-callout-body');
      body.append(markdownFragment(demo.promptMarkdown, seen, { markers }));
      box.append(body);
    }

    const triggerCueIfActive = (cueId) => {
      if (cueId && sceneIndex !== null && isLessonInteractive()) {
        activateSceneCue(sceneIndex, cueId, { reason: 'demo', demoElement: box });
      }
    };

    if (demo.kind === 'image-flip') {
      const visual = findLessonVisual(demo.visual);
      const frame = node('div', 'lesson-demo-stage lesson-demo-flip-stage');
      const img = createVisualReferenceImg(visual, demo.title, resolveVisualUrl, 'lesson-demo-flip-img');

      const toggle = node('button', 'lesson-demo-btn', 'Invert 180°');
      toggle.type = 'button';
      toggle.setAttribute('aria-pressed', 'false');
      setStatus(demo.uprightLabel);

      let inverted = false;
      const sync = ({ triggerCue = false } = {}) => {
        img.classList.toggle('is-inverted', inverted);
        toggle.setAttribute('aria-pressed', String(inverted));
        toggle.textContent = inverted ? 'Restore upright' : 'Invert 180°';
        setStatus(inverted ? demo.invertedLabel : demo.uprightLabel);
        if (triggerCue) triggerCueIfActive(inverted ? demo.cueInverted : demo.cueUpright);
      };
      toggle.addEventListener('click', () => {
        inverted = !inverted;
        sync({ triggerCue: true });
      });
      if (sceneIndex !== null && (demo.cueUpright || demo.cueInverted)) {
        registerDemoCueSyncer({
          sceneIndex,
          sync(cueId) {
            if (demo.cueInverted && cueId === demo.cueInverted) {
              if (!inverted) {
                inverted = true;
                sync({ triggerCue: false });
              }
            } else if (demo.cueUpright && cueId === demo.cueUpright) {
              if (inverted) {
                inverted = false;
                sync({ triggerCue: false });
              }
            }
          },
        });
      }

      const controls = node('div', 'lesson-demo-controls');
      controls.append(toggle);
      frame.append(img);
      interactiveWrap.append(frame, controls);
    } else if (demo.kind === 'composite-face') {
      const topVisual = findLessonVisual(demo.topVisual);
      const bottomVisual = findLessonVisual(demo.bottomVisual);
      const frame = node('div', 'lesson-demo-stage lesson-demo-composite-stage');
      const stack = node('div', 'lesson-demo-composite-stack');
      const topImg = createVisualReferenceImg(topVisual, 'Upper face half', resolveVisualUrl, 'lesson-demo-composite-half lesson-demo-composite-top');
      const seam = node('div', 'lesson-demo-composite-seam');
      seam.setAttribute('aria-hidden', 'true');
      const bottomImg = createVisualReferenceImg(bottomVisual, 'Lower face half', resolveVisualUrl, 'lesson-demo-composite-half lesson-demo-composite-bottom');

      stack.append(topImg, seam, bottomImg);
      frame.append(stack);

      const sliderId = `demo-offset-${demoUid}`;
      const toggle = node('button', 'lesson-demo-btn', 'Offset halves');
      toggle.type = 'button';
      toggle.setAttribute('aria-pressed', 'false');

      const label = document.createElement('label');
      label.className = 'lesson-demo-range-label';
      label.htmlFor = sliderId;
      label.textContent = 'Misalignment';
      const slider = document.createElement('input');
      slider.id = sliderId;
      slider.type = 'range';
      slider.min = '0';
      slider.max = '100';
      slider.value = '0';

      const syncOffset = (pct) => {
        const clamped = Math.max(0, Math.min(100, Number(pct) || 0));
        const isOffset = clamped >= 25;
        stack.style.setProperty('--composite-shift', String(clamped));
        slider.value = String(clamped);
        toggle.setAttribute('aria-pressed', String(isOffset));
        toggle.textContent = isOffset ? 'Align halves' : 'Offset halves';
        setStatus(isOffset ? demo.offsetLabel : demo.alignedLabel);
        frame.classList.toggle('is-offset', isOffset);
      };
      syncOffset(0);

      toggle.addEventListener('click', () => {
        syncOffset(Number(slider.value) >= 25 ? 0 : 78);
      });
      slider.addEventListener('input', () => {
        syncOffset(slider.value);
      });

      const controls = node('div', 'lesson-demo-controls');
      controls.append(toggle, label, slider);
      interactiveWrap.append(frame, controls);
    } else if (demo.kind === 'receptive-field') {
      let cellType = demo.defaultCellType ?? 'on-center';
      let stimulus = 'spot';
      let levelPct = 38;

      const frame = node('div', 'lesson-demo-stage lesson-demo-rf-stage');
      const clipId = `rf-aperture-clip-${demoUid}`;
      const svg = svgEl('svg', {
        class: 'lesson-demo-rf-svg',
        viewBox: '0 0 240 184',
        role: 'img',
        'aria-label': 'Center-surround retinal ganglion receptive field diagram',
      });
      const defs = svgEl('defs');
      const clip = svgEl('clipPath', { id: clipId });
      clip.append(svgEl('circle', { cx: 120, cy: 92, r: 74 }));
      defs.append(clip);
      svg.append(defs);

      const cx = 120;
      const cy = 92;
      const rOuter = 74;
      const rSurround = Math.round(rOuter * 0.92);
      const rCenter = Math.round(rOuter * 0.38);

      svg.append(svgEl('circle', {
        cx, cy, r: rOuter, fill: DEMO_PALETTE.bgDeep, stroke: 'rgba(148, 181, 215, 0.3)', 'stroke-width': 1.4,
      }));
      const surroundRing = svgEl('circle', {
        cx, cy, r: rSurround, fill: 'rgba(255, 139, 131, 0.08)', stroke: DEMO_PALETTE.coralSoft,
        'stroke-width': 1.6, 'stroke-dasharray': '5 4',
      });
      const centerDisc = svgEl('circle', {
        cx, cy, r: rCenter, fill: 'rgba(67, 220, 203, 0.14)', stroke: DEMO_PALETTE.cyan,
        'stroke-width': 1.8, 'stroke-dasharray': '4 3',
      });

      const stimGroup = svgEl('g', { 'clip-path': `url(#${clipId})` });
      const spotBeam = svgEl('circle', {
        cx, cy, r: 28, fill: 'rgba(255, 220, 140, 0.38)', stroke: DEMO_PALETTE.amber, 'stroke-width': 1.8,
      });
      const edgeBeam = svgEl('rect', {
        x: cx - rOuter, y: cy - rOuter, width: 0, height: rOuter * 2, fill: 'rgba(255, 220, 140, 0.38)',
      });
      const edgeLine = svgEl('line', {
        x1: cx - rOuter, y1: cy - rOuter, x2: cx - rOuter, y2: cy + rOuter,
        stroke: DEMO_PALETTE.amber, 'stroke-width': 2,
      });
      stimGroup.append(spotBeam, edgeBeam, edgeLine);

      const centerSign = svgEl('text', {
        x: cx, y: cy + 5, 'text-anchor': 'middle', fill: DEMO_PALETTE.textAccent,
        'font-family': 'ui-monospace, SFMono-Regular, monospace', 'font-size': 15, 'font-weight': 700,
      });
      const surroundSign = svgEl('text', {
        x: cx, y: cy - rCenter - 16, 'text-anchor': 'middle', fill: DEMO_PALETTE.textDanger,
        'font-family': 'ui-monospace, SFMono-Regular, monospace', 'font-size': 13, 'font-weight': 700,
      });
      svg.append(surroundRing, centerDisc, stimGroup, centerSign, surroundSign);

      const readoutRow = node('div', 'lesson-demo-rf-readout');
      const meterWrap = node('div', 'lesson-demo-rf-meter');
      const meterFill = node('div', 'lesson-demo-rf-meter-fill');
      meterWrap.append(meterFill);
      const rateLabel = node('span', 'lesson-demo-rf-rate', '100% drive');
      readoutRow.append(node('span', 'lesson-demo-rf-label', 'Relative firing (illustrative)'), meterWrap, rateLabel);

      const rasterSvg = svgEl('svg', {
        class: 'lesson-demo-rf-raster',
        viewBox: '0 0 260 28',
        'aria-hidden': 'true',
      });
      rasterSvg.append(svgEl('rect', {
        x: 1, y: 1, width: 258, height: 26, rx: 4, fill: DEMO_PALETTE.bgDeep, stroke: 'rgba(148, 181, 215, 0.2)',
      }));
      const rasterTicksGroup = svgEl('g');
      rasterSvg.append(rasterTicksGroup);

      frame.append(svg, readoutRow, rasterSvg);

      const cellToggle = node('button', 'lesson-demo-btn', 'ON-center');
      cellToggle.type = 'button';
      const stimToggle = node('button', 'lesson-demo-btn', 'Spot stimulus');
      stimToggle.type = 'button';
      const presetDark = node('button', 'lesson-demo-btn', 'Dark');
      presetDark.type = 'button';
      const presetCenter = node('button', 'lesson-demo-btn', 'Center spot');
      presetCenter.type = 'button';
      const presetFull = node('button', 'lesson-demo-btn', 'Full light');
      presetFull.type = 'button';

      const sliderId = `demo-rf-${demoUid}`;
      const sliderLabel = document.createElement('label');
      sliderLabel.className = 'lesson-demo-range-label';
      sliderLabel.htmlFor = sliderId;
      const slider = document.createElement('input');
      slider.id = sliderId;
      slider.type = 'range';
      slider.min = '0';
      slider.max = '100';
      slider.value = String(levelPct);

      const syncRf = () => {
        const res = evaluateReceptiveField({ cellType, stimulus, levelPct });
        const isOn = cellType === 'on-center';
        centerDisc.setAttribute('fill', isOn ? 'rgba(67, 220, 203, 0.14)' : 'rgba(255, 139, 131, 0.14)');
        centerDisc.setAttribute('stroke', isOn ? DEMO_PALETTE.cyan : DEMO_PALETTE.coralSoft);
        surroundRing.setAttribute('fill', isOn ? 'rgba(255, 139, 131, 0.08)' : 'rgba(67, 220, 203, 0.08)');
        surroundRing.setAttribute('stroke', isOn ? DEMO_PALETTE.coralSoft : DEMO_PALETTE.cyan);
        centerSign.textContent = isOn ? '+' : '−';
        centerSign.setAttribute('fill', isOn ? DEMO_PALETTE.textAccent : DEMO_PALETTE.textDanger);
        surroundSign.textContent = isOn ? '− surround' : '+ surround';
        surroundSign.setAttribute('fill', isOn ? DEMO_PALETTE.textDanger : DEMO_PALETTE.textAccent);

        if (stimulus === 'spot') {
          const beamR = (res.levelPct / 100) * rOuter;
          spotBeam.setAttribute('r', beamR.toFixed(1));
          spotBeam.style.display = res.levelPct > 0 ? '' : 'none';
          edgeBeam.style.display = 'none';
          edgeLine.style.display = 'none';
        } else {
          const beamW = (res.levelPct / 100) * (rOuter * 2);
          const edgeX = cx - rOuter + beamW;
          edgeBeam.setAttribute('width', beamW.toFixed(1));
          edgeBeam.style.display = res.levelPct > 0 ? '' : 'none';
          edgeLine.setAttribute('x1', edgeX.toFixed(1));
          edgeLine.setAttribute('x2', edgeX.toFixed(1));
          edgeLine.style.display = res.levelPct > 0 && res.levelPct < 100 ? '' : 'none';
          spotBeam.style.display = 'none';
        }

        meterFill.style.width = `${res.ratePct}%`;
        meterFill.dataset.drive = res.ratePct >= 60 ? 'high' : (res.ratePct <= 18 ? 'low' : 'mid');
        rateLabel.textContent = `${res.ratePct}%`;
        setStatus(res.stateLabel);

        const tickColor = res.ratePct >= 60 ? DEMO_PALETTE.cyan : (res.ratePct <= 18 ? DEMO_PALETTE.coralSoft : DEMO_PALETTE.textMuted);
        rasterTicksGroup.replaceChildren(...res.spikeTicks.map((xPct) => {
          const x = 6 + (xPct / 100) * 248;
          return svgEl('line', {
            x1: x.toFixed(1), y1: 5, x2: x.toFixed(1), y2: 23,
            stroke: tickColor, 'stroke-width': 2.2, 'stroke-linecap': 'round',
          });
        }));

        cellToggle.textContent = isOn ? 'Cell: ON-center' : 'Cell: OFF-center';
        cellToggle.setAttribute('aria-pressed', String(!isOn));
        stimToggle.textContent = stimulus === 'spot' ? 'Stimulus: Spot' : 'Stimulus: Edge';
        stimToggle.setAttribute('aria-pressed', String(stimulus === 'edge'));
        presetCenter.textContent = stimulus === 'spot' ? 'Center spot' : 'Edge at center';
        sliderLabel.textContent = stimulus === 'spot' ? 'Spot size' : 'Edge position';
        slider.value = String(res.levelPct);
      };

      cellToggle.addEventListener('click', () => {
        cellType = cellType === 'on-center' ? 'off-center' : 'on-center';
        syncRf();
      });
      stimToggle.addEventListener('click', () => {
        stimulus = stimulus === 'spot' ? 'edge' : 'spot';
        levelPct = stimulus === 'spot' ? 38 : 50;
        syncRf();
      });
      presetDark.addEventListener('click', () => { levelPct = 0; syncRf(); });
      presetCenter.addEventListener('click', () => { levelPct = stimulus === 'spot' ? 38 : 50; syncRf(); });
      presetFull.addEventListener('click', () => { levelPct = 100; syncRf(); });
      slider.addEventListener('input', () => { levelPct = Number(slider.value); syncRf(); });

      syncRf();
      const controls = node('div', 'lesson-demo-controls');
      controls.append(cellToggle, stimToggle, presetDark, presetCenter, presetFull, sliderLabel, slider);
      interactiveWrap.append(frame, controls);
    } else if (demo.kind === 'visual-field-lesion') {
      let activeSiteIdx = 0;
      const frame = node('div', 'lesson-demo-stage lesson-demo-vf-stage');
      const svg = svgEl('svg', {
        class: 'lesson-demo-vf-svg',
        viewBox: '0 0 360 162',
        role: 'img',
        'aria-label': 'Binocular patient visual-field loss charts for left and right eyes',
      });
      const defs = svgEl('defs');
      const leftClipId = `vf-clip-l-${demoUid}`;
      const rightClipId = `vf-clip-r-${demoUid}`;
      const r = 52;
      const leftCenter = { x: 92, y: 84 };
      const rightCenter = { x: 268, y: 84 };
      for (const [id, c] of [[leftClipId, leftCenter], [rightClipId, rightCenter]]) {
        const clip = svgEl('clipPath', { id });
        clip.append(svgEl('circle', { cx: c.x, cy: c.y, r }));
        defs.append(clip);
      }
      svg.append(defs);

      const scotomaLayers = {};
      for (const [eyeSide, titleText, c, clipId, leftTag, rightTag] of [
        ['L', 'Left eye field', leftCenter, leftClipId, 'Temp', 'Nas'],
        ['R', 'Right eye field', rightCenter, rightClipId, 'Nas', 'Temp'],
      ]) {
        const title = svgEl('text', {
          x: c.x, y: 18, 'text-anchor': 'middle', fill: DEMO_PALETTE.textPrimary,
          'font-family': 'ui-monospace, SFMono-Regular, monospace', 'font-size': 12, 'font-weight': 700,
        });
        title.textContent = titleText;
        svg.append(title);
        svg.append(svgEl('circle', {
          cx: c.x, cy: c.y, r, fill: DEMO_PALETTE.bgDeep, stroke: 'rgba(148, 181, 215, 0.36)', 'stroke-width': 1.4,
        }));
        const scotoma = svgEl('rect', {
          x: 0, y: 0, width: 0, height: 0,
          fill: 'rgba(255, 107, 107, 0.56)', stroke: DEMO_PALETTE.coralSoft, 'stroke-width': 1.5,
          'clip-path': `url(#${clipId})`,
        });
        scotomaLayers[eyeSide] = scotoma;
        svg.append(scotoma);
        svg.append(svgEl('line', {
          x1: c.x - r, y1: c.y, x2: c.x + r, y2: c.y,
          stroke: 'rgba(148, 181, 215, 0.35)', 'stroke-width': 1, 'stroke-dasharray': '3 3',
        }));
        svg.append(svgEl('line', {
          x1: c.x, y1: c.y - r, x2: c.x, y2: c.y + r,
          stroke: 'rgba(148, 181, 215, 0.35)', 'stroke-width': 1, 'stroke-dasharray': '3 3',
        }));
        const tL = svgEl('text', {
          x: c.x - r - 6, y: c.y + 4, 'text-anchor': 'end', fill: DEMO_PALETTE.textMuted,
          'font-family': 'ui-monospace, SFMono-Regular, monospace', 'font-size': 10,
        });
        tL.textContent = leftTag;
        const tR = svgEl('text', {
          x: c.x + r + 6, y: c.y + 4, 'text-anchor': 'start', fill: DEMO_PALETTE.textMuted,
          'font-family': 'ui-monospace, SFMono-Regular, monospace', 'font-size': 10,
        });
        tR.textContent = rightTag;
        svg.append(tL, tR);
      }

      const siteSummary = node('p', 'lesson-demo-vf-summary');
      frame.append(svg, siteSummary);

      const controls = node('div', 'lesson-demo-controls');
      const siteButtons = demo.sites.map((site, idx) => {
        const btn = node('button', 'lesson-demo-btn', site.label);
        btn.type = 'button';
        btn.dataset.siteId = site.id;
        btn.setAttribute('aria-pressed', String(idx === 0));
        btn.addEventListener('click', () => syncSite(idx, { triggerCue: true }));
        controls.append(btn);
        return btn;
      });

      function syncSite(idx, { triggerCue = false } = {}) {
        activeSiteIdx = idx;
        const site = demo.sites[idx];
        setStatus(site.syndrome);
        siteSummary.textContent = site.summary;
        for (const [eyeSide, loss, c] of [
          ['L', site.leftEyeLoss, leftCenter],
          ['R', site.rightEyeLoss, rightCenter],
        ]) {
          const rect = scotomaRectForLoss(loss, eyeSide, c.x, c.y, r);
          const el = scotomaLayers[eyeSide];
          if (!rect) {
            el.style.display = 'none';
          } else {
            el.style.display = '';
            el.setAttribute('x', rect.x);
            el.setAttribute('y', rect.y);
            el.setAttribute('width', rect.width);
            el.setAttribute('height', rect.height);
          }
        }
        siteButtons.forEach((btn, i) => btn.setAttribute('aria-pressed', String(i === idx)));
        if (triggerCue) triggerCueIfActive(site.cue);
      }

      syncSite(activeSiteIdx, { triggerCue: false });
      if (sceneIndex !== null && demo.sites.some((site) => site.cue)) {
        registerDemoCueSyncer({
          sceneIndex,
          sync(cueId) {
            if (!cueId) return;
            const matchIdx = demo.sites.findIndex((site) => site.cue === cueId);
            if (matchIdx >= 0 && matchIdx !== activeSiteIdx) {
              syncSite(matchIdx, { triggerCue: false });
            }
          },
        });
      }
      interactiveWrap.append(frame, controls);
    } else if (demo.kind === 'methods-explorer') {
      let selectedMethod = demo.defaultMethod ?? 'fmri';
      let highlightUniversalBrain = Boolean(demo.highlightUniversalBrain);

      const frame = node('div', 'lesson-demo-stage lesson-demo-methods-stage');
      const padLeft = 58;
      const padRight = 22;
      const padTop = 20;
      const padBottom = 42;
      const width = 420;
      const height = 250;
      const plotW = width - padLeft - padRight;
      const plotH = height - padTop - padBottom;

      const svg = svgEl('svg', {
        class: 'lesson-demo-methods-svg',
        viewBox: `0 0 ${width} ${height}`,
        role: 'img',
        'aria-label': 'Spatial versus temporal resolution chart of nine neuroscience methods',
      });
      svg.append(svgEl('rect', {
        x: padLeft, y: padTop, width: plotW, height: plotH, rx: 4,
        fill: DEMO_PALETTE.bgStage, stroke: DEMO_PALETTE.borderStrong, 'stroke-width': 1,
      }));

      const { minLog10: xMin, maxLog10: xMax } = METHODS_AXES.spatial;
      const { minLog10: yMin, maxLog10: yMax } = METHODS_AXES.temporal;
      for (const tick of METHODS_AXES.spatial.ticks) {
        const x = padLeft + plotW * ((tick.value - xMin) / (xMax - xMin));
        svg.append(svgEl('line', {
          x1: x.toFixed(1), y1: padTop, x2: x.toFixed(1), y2: padTop + plotH,
          stroke: DEMO_PALETTE.gridLine, 'stroke-width': 1,
        }));
        const lbl = svgEl('text', {
          x: x.toFixed(1), y: padTop + plotH + 15, 'text-anchor': 'middle', fill: DEMO_PALETTE.textDim,
          'font-family': 'ui-monospace, SFMono-Regular, monospace', 'font-size': 9.5,
        });
        lbl.textContent = tick.label;
        svg.append(lbl);
      }
      for (const tick of METHODS_AXES.temporal.ticks) {
        const y = padTop + plotH * (1 - (tick.value - yMin) / (yMax - yMin));
        svg.append(svgEl('line', {
          x1: padLeft, y1: y.toFixed(1), x2: padLeft + plotW, y2: y.toFixed(1),
          stroke: DEMO_PALETTE.gridLine, 'stroke-width': 1,
        }));
        const lbl = svgEl('text', {
          x: padLeft - 7, y: (y + 3).toFixed(1), 'text-anchor': 'end', fill: DEMO_PALETTE.textDim,
          'font-family': 'ui-monospace, SFMono-Regular, monospace', 'font-size': 9,
        });
        lbl.textContent = tick.label;
        svg.append(lbl);
      }

      const xAxisTitle = svgEl('text', {
        x: padLeft + plotW / 2, y: height - 8, 'text-anchor': 'middle', fill: DEMO_PALETTE.textMuted,
        'font-family': 'ui-monospace, SFMono-Regular, monospace', 'font-size': 10,
      });
      xAxisTitle.textContent = 'Spatial scale (fine → whole brain)';
      svg.append(xAxisTitle);

      const yAxisTitle = svgEl('text', {
        x: 14, y: padTop + plotH / 2, 'text-anchor': 'middle', fill: DEMO_PALETTE.textMuted,
        'font-family': 'ui-monospace, SFMono-Regular, monospace', 'font-size': 10,
        transform: `rotate(-90 14 ${padTop + plotH / 2})`,
      });
      yAxisTitle.textContent = 'Temporal scale (fast → slow)';
      svg.append(yAxisTitle);

      const nodeGroups = new Map();
      const plotLayer = svgEl('g');
      svg.append(plotLayer);
      for (const method of NEURO_METHODS) {
        const g = svgEl('g', {
          class: 'lesson-demo-method-node',
          'aria-hidden': 'true',
        });
        const x = padLeft + plotW * ((method.spatialLog10 - xMin) / (xMax - xMin));
        const y = padTop + plotH * (1 - (method.temporalLog10 - yMin) / (yMax - yMin));
        const halo = svgEl('circle', {
          cx: x.toFixed(1), cy: y.toFixed(1), r: 12,
          fill: 'none', stroke: DEMO_PALETTE.cyan, 'stroke-width': 1.5, 'stroke-dasharray': '3 2',
          opacity: 0,
        });
        const ring = svgEl('circle', {
          cx: x.toFixed(1), cy: y.toFixed(1), r: 9.5,
          fill: 'none', stroke: DEMO_PALETTE.textPrimary, 'stroke-width': 2, opacity: 0,
        });
        const dot = svgEl('circle', {
          cx: x.toFixed(1), cy: y.toFixed(1), r: 6,
          fill: method.color, stroke: DEMO_PALETTE.bgDeep, 'stroke-width': 1.4,
        });
        const off = METHOD_LABEL_OFFSETS[method.id] ?? { dx: 9, dy: 4, anchor: 'start' };
        const txt = svgEl('text', {
          x: (x + off.dx).toFixed(1), y: (y + off.dy).toFixed(1), 'text-anchor': off.anchor,
          fill: DEMO_PALETTE.textPrimary, 'font-family': 'ui-monospace, SFMono-Regular, monospace', 'font-size': 9.5,
        });
        txt.textContent = method.shortLabel;
        g.append(halo, ring, dot, txt);
        plotLayer.append(g);
        nodeGroups.set(method.id, { g, halo, ring, dot, txt });
      }

      const detailCard = node('div', 'lesson-demo-detail-card');
      const controls = node('div', 'lesson-demo-controls');
      const methodButtons = NEURO_METHODS.map((method) => {
        const btn = node('button', 'lesson-demo-btn', method.shortLabel);
        btn.type = 'button';
        btn.dataset.methodId = method.id;
        btn.addEventListener('click', () => {
          selectedMethod = method.id;
          syncMethods();
        });
        controls.append(btn);
        return btn;
      });
      const ubToggle = node('button', 'lesson-demo-btn', 'Highlight universal-brain (5)');
      ubToggle.type = 'button';
      ubToggle.dataset.universalBrainToggle = 'true';
      ubToggle.title = 'Highlight the 5 modalities covered by the open multi-modal universal-brain foundation model (EEG, MEG, iEEG/ECoG, fMRI, fNIRS)';
      ubToggle.addEventListener('click', () => {
        highlightUniversalBrain = !highlightUniversalBrain;
        syncMethods();
      });
      controls.append(ubToggle);

      function syncMethods() {
        const res = evaluateMethodsExplorer({ selectedMethod, highlightUniversalBrain });
        setStatus(res.selected.shortLabel);
        ubToggle.setAttribute('aria-pressed', String(res.highlightUniversalBrain));
        ubToggle.textContent = `Highlight universal-brain (${res.universalBrainCount})`;

        for (const item of res.items) {
          const refs = nodeGroups.get(item.id);
          if (refs) {
            refs.g.style.opacity = item.dimmed ? '0.28' : '1';
            refs.g.setAttribute('aria-pressed', String(item.isSelected));
            refs.halo.setAttribute('opacity', res.highlightUniversalBrain && item.isUniversalBrain ? '0.95' : '0');
            refs.ring.setAttribute('opacity', item.isSelected ? '1' : '0');
            refs.dot.setAttribute('r', item.isSelected ? '7' : '5.5');
          }
        }
        methodButtons.forEach((btn) => {
          btn.setAttribute('aria-pressed', String(btn.dataset.methodId === res.selectedMethod));
        });

        const headingRow = node('div', 'lesson-demo-detail-heading');
        headingRow.append(node('strong', '', res.selected.label));
        if (res.selected.isUniversalBrain) {
          headingRow.append(node('span', 'lesson-demo-badge', 'universal-brain modality'));
        }
        const dl = node('dl', 'lesson-demo-detail-grid');
        dl.append(
          makeDetailRow('Spatial', res.selected.spatialLabel, { mono: true }),
          makeDetailRow('Temporal', res.selected.temporalLabel, { mono: true }),
          makeDetailRow('Access', res.selected.invasiveness),
          makeDetailRow('Signal', res.selected.signal),
          makeDetailRow('Strength', res.selected.strengths),
          makeDetailRow('Limit', res.selected.limits),
        );
        detailCard.replaceChildren(headingRow, dl);
      }

      syncMethods();
      frame.append(svg, detailCard);
      interactiveWrap.append(frame, controls);
    } else if (demo.kind === 'cortical-column') {
      let channel = demo.defaultChannel ?? 'all';
      let selectedLayer = demo.defaultLayer ?? 'all';

      const frame = node('div', 'lesson-demo-stage lesson-demo-column-stage');
      const colLeft = 54;
      const colWidth = 204;
      const colTop = 26;
      const colHeight = 222;
      const svg = svgEl('svg', {
        class: 'lesson-demo-column-svg',
        viewBox: '0 0 448 268',
        role: 'img',
        'aria-label': 'Canonical primate V1 cortical column showing layers 1 through 6 and M, P, K streams',
      });

      const titleL = svgEl('text', {
        x: colLeft + colWidth / 2, y: 15, 'text-anchor': 'middle', fill: DEMO_PALETTE.textMuted,
        'font-family': 'ui-monospace, SFMono-Regular, monospace', 'font-size': 10,
      });
      titleL.textContent = 'Pia (surface) → White matter';
      svg.append(titleL);

      const layerEls = new Map();
      const layerYCenter = new Map();
      for (const layer of CORTICAL_LAYERS) {
        const y = colTop + layer.depthStart * colHeight;
        const h = Math.max(16, (layer.depthEnd - layer.depthStart) * colHeight);
        layerYCenter.set(layer.id, y + h / 2);

        const g = svgEl('g', {
          class: 'lesson-demo-layer-band',
          'aria-hidden': 'true',
        });
        const rect = svgEl('rect', {
          x: colLeft, y: y.toFixed(1), width: colWidth, height: (h - 2).toFixed(1), rx: 3,
          fill: DEMO_PALETTE.bgPanel, stroke: DEMO_PALETTE.borderStrong, 'stroke-width': 1,
        });
        const label = svgEl('text', {
          x: colLeft - 8, y: (y + h / 2 + 3).toFixed(1), 'text-anchor': 'end', fill: DEMO_PALETTE.textPrimary,
          'font-family': 'ui-monospace, SFMono-Regular, monospace', 'font-size': 10, 'font-weight': 700,
        });
        label.textContent = layer.shortLabel;
        const inner = svgEl('text', {
          x: colLeft + 10, y: (y + h / 2 + 3).toFixed(1), 'text-anchor': 'start', fill: DEMO_PALETTE.textMuted,
          'font-family': 'ui-monospace, SFMono-Regular, monospace', 'font-size': 8.8,
        });
        if (layer.id === 'L2-3') inner.textContent = 'Blobs (K) · Interblobs (P)';
        else if (layer.id === 'L4Ca') inner.textContent = 'LGN M (1–2) input';
        else if (layer.id === 'L4Cb') inner.textContent = 'LGN P (3–6) input';
        else if (layer.id === 'L4B') inner.textContent = 'Motion / direction hub';
        else if (layer.id === 'L5') inner.textContent = 'SC / pulvinar output';
        else if (layer.id === 'L6') inner.textContent = 'LGN gain feedback';
        else if (layer.id === 'L4A') inner.textContent = 'Minor P band';
        else if (layer.id === 'L1') inner.textContent = 'Apical tufts / feedback';
        g.append(rect, label, inner);
        svg.append(g);
        layerEls.set(layer.id, { g, rect, label, inner });
      }

      const defs = svgEl('defs');
      for (const [id, color] of [
        ['col-m', DEMO_PALETTE.amber],
        ['col-p', DEMO_PALETTE.coral],
        ['col-k', DEMO_PALETTE.blue],
        ['col-sub', DEMO_PALETTE.textMuted],
      ]) {
        const marker = svgEl('marker', {
          id: `${id}-${demoUid}`, viewBox: '0 0 8 8', refX: 6, refY: 4, markerWidth: 5, markerHeight: 5, orient: 'auto-start-reverse',
        });
        marker.append(svgEl('path', { d: 'M 0 0 L 8 4 L 0 8 z', fill: color }));
        defs.append(marker);
      }
      svg.append(defs);

      const outX = colLeft + colWidth + 10;
      const makeRoute = (d, color, markerKey, labelText, lx, ly) => {
        const g = svgEl('g');
        g.append(svgEl('path', {
          d, fill: 'none', stroke: color, 'stroke-width': 2.2, 'stroke-linecap': 'round',
          'marker-end': `url(#${markerKey}-${demoUid})`,
        }));
        const t = svgEl('text', {
          x: lx, y: ly, fill: color, 'font-family': 'ui-monospace, SFMono-Regular, monospace', 'font-size': 9.2, 'font-weight': 600,
        });
        t.textContent = labelText;
        g.append(t);
        svg.append(g);
        return g;
      };

      const mRoute = makeRoute(
        `M ${outX} ${layerYCenter.get('L4Ca')} L ${outX + 18} ${layerYCenter.get('L4Ca')} L ${outX + 18} ${layerYCenter.get('L4B')} L ${outX + 36} ${layerYCenter.get('L4B')}`,
        DEMO_PALETTE.amber, 'col-m', 'M → MT/V5', outX + 41, layerYCenter.get('L4B') + 3,
      );
      const pRoute = makeRoute(
        `M ${outX} ${layerYCenter.get('L4Cb')} L ${outX + 30} ${layerYCenter.get('L4Cb')} L ${outX + 30} ${layerYCenter.get('L2-3') - 5} L ${outX + 44} ${layerYCenter.get('L2-3') - 5}`,
        DEMO_PALETTE.coral, 'col-p', 'P → V2/V4/IT', outX + 48, layerYCenter.get('L2-3') - 2,
      );
      const kRoute = makeRoute(
        `M ${outX} ${layerYCenter.get('L1')} L ${outX + 14} ${layerYCenter.get('L1')} L ${outX + 14} ${layerYCenter.get('L2-3') + 12} L ${outX + 44} ${layerYCenter.get('L2-3') + 12}`,
        DEMO_PALETTE.blue, 'col-k', 'K → Blobs', outX + 48, layerYCenter.get('L2-3') + 15,
      );
      const subRoute = makeRoute(
        `M ${outX} ${layerYCenter.get('L5')} L ${outX + 36} ${layerYCenter.get('L5')}`,
        DEMO_PALETTE.textMuted, 'col-sub', 'SC / pulvinar', outX + 41, layerYCenter.get('L5') + 3,
      );
      const fbRoute = makeRoute(
        `M ${outX} ${layerYCenter.get('L6')} L ${outX + 36} ${layerYCenter.get('L6')}`,
        DEMO_PALETTE.textMuted, 'col-sub', 'LGN feedback', outX + 41, layerYCenter.get('L6') + 3,
      );

      const detailCard = node('div', 'lesson-demo-detail-card');
      const controls = node('div', 'lesson-demo-controls');
      const channelOrder = ['all', 'magnocellular', 'parvocellular', 'koniocellular'];
      const channelButtons = channelOrder.map((ch) => {
        const info = CORTICAL_CHANNELS[ch];
        const btn = node('button', 'lesson-demo-btn', ch === 'all' ? 'All streams' : info.label);
        btn.type = 'button';
        btn.dataset.channel = ch;
        btn.addEventListener('click', () => {
          channel = ch;
          syncColumn({ triggerCue: true });
        });
        controls.append(btn);
        return btn;
      });

      const layerControls = node('div', 'lesson-demo-controls lesson-demo-controls-secondary');
      const layerButtons = [{ id: 'all', shortLabel: 'All layers' }, ...CORTICAL_LAYERS].map((layer) => {
        const btn = node('button', 'lesson-demo-btn lesson-demo-btn-compact', layer.shortLabel);
        btn.type = 'button';
        btn.dataset.layer = layer.id;
        btn.addEventListener('click', () => {
          selectedLayer = layer.id;
          syncColumn();
        });
        layerControls.append(btn);
        return btn;
      });

      const cueForChannel = (ch) => {
        if (ch === 'magnocellular') return demo.cueMagnocellular;
        if (ch === 'parvocellular') return demo.cueParvocellular;
        if (ch === 'koniocellular') return demo.cueKoniocellular;
        return null;
      };

      function syncColumn({ triggerCue = false } = {}) {
        const res = evaluateCorticalColumn({ channel, selectedLayer });
        const chColor = res.channelInfo.color;
        setStatus(res.activeLayer ? `${res.channelInfo.shortLabel} · ${res.activeLayer.shortLabel}` : res.channelInfo.label);

        for (const layer of res.layers) {
          const els = layerEls.get(layer.id);
          if (!els) continue;
          const active = layer.isSelected || (channel !== 'all' && layer.isHighlighted);
          els.g.style.opacity = layer.isDimmed ? '0.32' : '1';
          els.rect.setAttribute('fill', layer.isSelected ? DEMO_PALETTE.bgSelect : (active ? `${chColor}22` : DEMO_PALETTE.bgPanel));
          els.rect.setAttribute('stroke', layer.isSelected ? DEMO_PALETTE.textPrimary : (active ? chColor : DEMO_PALETTE.borderStrong));
          els.rect.setAttribute('stroke-width', layer.isSelected ? '2' : (active ? '1.6' : '1'));
          els.label.setAttribute('fill', active || layer.isSelected ? DEMO_PALETTE.textPrimary : DEMO_PALETTE.textMuted);
        }

        mRoute.style.opacity = (channel === 'all' || channel === 'magnocellular') ? '1' : '0.2';
        pRoute.style.opacity = (channel === 'all' || channel === 'parvocellular') ? '1' : '0.2';
        kRoute.style.opacity = (channel === 'all' || channel === 'koniocellular') ? '1' : '0.2';
        subRoute.style.opacity = (channel === 'all' || selectedLayer === 'L5') ? '0.95' : '0.35';
        fbRoute.style.opacity = (channel === 'all' || selectedLayer === 'L6') ? '0.95' : '0.35';

        channelButtons.forEach((btn) => btn.setAttribute('aria-pressed', String(btn.dataset.channel === channel)));
        layerButtons.forEach((btn) => btn.setAttribute('aria-pressed', String(btn.dataset.layer === selectedLayer)));

        const dl = node('dl', 'lesson-demo-detail-grid');
        if (res.activeLayer) {
          dl.append(
            makeDetailRow('Layer', res.activeLayer.label),
            makeDetailRow('Cells', res.activeLayer.cellTypes),
            makeDetailRow('Inputs', res.activeLayer.inputs),
            makeDetailRow('Outputs', res.activeLayer.outputs),
            makeDetailRow('Role', res.activeLayer.summary),
          );
        } else {
          dl.append(
            makeDetailRow('LGN source', res.channelInfo.lgnLayers, { mono: true }),
            makeDetailRow('V1 route', res.channelInfo.v1Target, { mono: true }),
            makeDetailRow('Downstream', res.channelInfo.downstreamStream),
            makeDetailRow('Profile', res.channelInfo.responseProfile),
            makeDetailRow('Deep layers', res.outputSummary),
          );
        }
        dl.append(makeDetailRow('Columns', res.columnOrganization));
        detailCard.replaceChildren(dl);

        if (triggerCue) triggerCueIfActive(cueForChannel(channel));
      }

      if (sceneIndex !== null && (demo.cueMagnocellular || demo.cueParvocellular || demo.cueKoniocellular)) {
        registerDemoCueSyncer({
          sceneIndex,
          sync(cueId) {
            if (!cueId) return;
            if (demo.cueMagnocellular && cueId === demo.cueMagnocellular && channel !== 'magnocellular') {
              channel = 'magnocellular';
              syncColumn();
            } else if (demo.cueParvocellular && cueId === demo.cueParvocellular && channel !== 'parvocellular') {
              channel = 'parvocellular';
              syncColumn();
            } else if (demo.cueKoniocellular && cueId === demo.cueKoniocellular && channel !== 'koniocellular') {
              channel = 'koniocellular';
              syncColumn();
            }
          },
        });
      }

      syncColumn();
      frame.append(svg, detailCard);
      interactiveWrap.append(frame, controls, layerControls);
    } else if (demo.kind === 'eye-optics-8ch') {
      let eye = demo.defaultEye ?? 'both';
      let quadrant = demo.defaultQuadrant ?? 'UL';

      const frame = node('div', 'lesson-demo-stage lesson-demo-optics-stage');
      const svg = svgEl('svg', {
        class: 'lesson-demo-optics-svg',
        viewBox: '0 0 420 296',
        role: 'img',
        'aria-label': 'Eight-channel dorsal schematic of eye optics, optic chiasm, LGN layers, and optic radiations to V1',
      });

      const vfLabel = svgEl('text', {
        x: 210, y: 12, 'text-anchor': 'middle', fill: DEMO_PALETTE.textMuted,
        'font-family': 'ui-monospace, SFMono-Regular, monospace', 'font-size': 9.5,
      });
      vfLabel.textContent = 'Visual field (4 quadrants)';
      svg.append(vfLabel);

      const qRects = new Map();
      const qSpecs = [
        ['UL', 154, 18, 56, 22, DEMO_PALETTE.coral],
        ['UR', 210, 18, 56, 22, DEMO_PALETTE.violet],
        ['LL', 154, 40, 56, 22, DEMO_PALETTE.coral],
        ['LR', 210, 40, 56, 22, DEMO_PALETTE.violet],
      ];
      for (const [qId, x, y, w, h, color] of qSpecs) {
        const g = svgEl('g', { 'aria-hidden': 'true', class: 'lesson-demo-optics-q' });
        const rect = svgEl('rect', {
          x, y, width: w, height: h, fill: DEMO_PALETTE.bgPanel, stroke: DEMO_PALETTE.borderStrong, 'stroke-width': 1,
        });
        const text = svgEl('text', {
          x: x + w / 2, y: y + 14.5, 'text-anchor': 'middle', fill: color,
          'font-family': 'ui-monospace, SFMono-Regular, monospace', 'font-size': 10, 'font-weight': 700,
        });
        text.textContent = qId;
        g.append(rect, text);
        svg.append(g);
        qRects.set(qId, { rect, color });
      }

      // Background landmark shapes go BEHIND pathsGroup so active paths & bank dots stay visible.
      const landmarks = [
        [126, 102, 24, 'L eye'],
        [294, 102, 24, 'R eye'],
      ];
      const fgLabelsGroup = svgEl('g');
      for (const [cx, cy, r, lbl] of landmarks) {
        svg.append(svgEl('circle', {
          cx, cy, r, fill: 'rgba(10, 18, 28, 0.72)', stroke: DEMO_PALETTE.borderStrong, 'stroke-width': 1.4,
        }));
        const t = svgEl('text', {
          x: cx, y: cy - r - 6, 'text-anchor': 'middle', fill: DEMO_PALETTE.textPrimary,
          'font-family': 'ui-monospace, SFMono-Regular, monospace', 'font-size': 9.5, 'font-weight': 700,
        });
        t.textContent = lbl;
        fgLabelsGroup.append(t);
      }

      svg.append(svgEl('ellipse', {
        cx: 210, cy: 158, rx: 28, ry: 12, fill: 'rgba(10, 18, 28, 0.85)', stroke: DEMO_PALETTE.borderStrong, 'stroke-width': 1.2,
      }));
      const chiasmTxt = svgEl('text', {
        x: 210, y: 179, 'text-anchor': 'middle', fill: DEMO_PALETTE.textMuted,
        'font-family': 'ui-monospace, SFMono-Regular, monospace', 'font-size': 8.8,
      });
      chiasmTxt.textContent = 'Optic chiasm';
      fgLabelsGroup.append(chiasmTxt);

      const lgnNodes = {};
      for (const [side, cx, lbl] of [['left', 132, 'L LGN'], ['right', 288, 'R LGN']]) {
        const el = svgEl('ellipse', {
          cx, cy: 198, rx: 22, ry: 11, fill: DEMO_PALETTE.bgPanel, stroke: DEMO_PALETTE.borderStrong, 'stroke-width': 1.3,
        });
        const t = svgEl('text', {
          x: cx, y: 201, 'text-anchor': 'middle', fill: DEMO_PALETTE.textPrimary,
          'font-family': 'ui-monospace, SFMono-Regular, monospace', 'font-size': 8.5, 'font-weight': 700,
        });
        t.textContent = lbl;
        svg.append(el);
        fgLabelsGroup.append(t);
        lgnNodes[side] = el;
      }

      const v1Nodes = {};
      for (const [side, cx, lbl] of [['left', 152, 'L V1'], ['right', 268, 'R V1']]) {
        const el = svgEl('rect', {
          x: cx - 32, y: 254, width: 64, height: 26, rx: 6,
          fill: DEMO_PALETTE.bgPanel, stroke: DEMO_PALETTE.borderStrong, 'stroke-width': 1.4,
        });
        const t = svgEl('text', {
          x: cx, y: 270, 'text-anchor': 'middle', fill: DEMO_PALETTE.textPrimary,
          'font-family': 'ui-monospace, SFMono-Regular, monospace', 'font-size': 9, 'font-weight': 700,
        });
        t.textContent = lbl;
        const upperTag = svgEl('text', {
          x: cx, y: 249, 'text-anchor': 'middle',
          fill: DEMO_PALETTE.textDim, 'font-family': 'ui-monospace, SFMono-Regular, monospace', 'font-size': 7.5,
        });
        upperTag.textContent = 'Upper bank';
        const lowerTag = svgEl('text', {
          x: cx, y: 290, 'text-anchor': 'middle',
          fill: DEMO_PALETTE.textDim, 'font-family': 'ui-monospace, SFMono-Regular, monospace', 'font-size': 7.5,
        });
        lowerTag.textContent = 'Lower bank';
        svg.append(el);
        fgLabelsGroup.append(t, upperTag, lowerTag);
        v1Nodes[side] = el;
      }

      const pathsGroup = svgEl('g');
      const dotsGroup = svgEl('g');
      svg.append(pathsGroup, dotsGroup, fgLabelsGroup);

      const meyerLblL = svgEl('text', { x: 16, y: 244, fill: DEMO_PALETTE.textDim, 'font-family': 'ui-monospace, SFMono-Regular, monospace', 'font-size': 8.4 });
      meyerLblL.textContent = "Meyer's loop";
      const meyerLblR = svgEl('text', { x: 404, y: 244, 'text-anchor': 'end', fill: DEMO_PALETTE.textDim, 'font-family': 'ui-monospace, SFMono-Regular, monospace', 'font-size': 8.4 });
      meyerLblR.textContent = "Meyer's loop";
      const dorsalLbl = svgEl('text', { x: 210, y: 232, 'text-anchor': 'middle', fill: DEMO_PALETTE.textDim, 'font-family': 'ui-monospace, SFMono-Regular, monospace', 'font-size': 8.2 });
      dorsalLbl.textContent = 'Parietal dorsal';
      svg.append(meyerLblL, meyerLblR, dorsalLbl);

      const summaryP = node('p', 'lesson-demo-vf-summary');
      const chipsRow = node('div', 'lesson-demo-chip-row');

      const eyeControls = node('div', 'lesson-demo-controls');
      const eyeLabels = { both: 'Both eyes', left: 'Left eye', right: 'Right eye' };
      const eyeButtons = OPTICS_EYES.map((eId) => {
        const btn = node('button', 'lesson-demo-btn', eyeLabels[eId]);
        btn.type = 'button';
        btn.dataset.eye = eId;
        btn.addEventListener('click', () => {
          eye = eId;
          syncOptics();
        });
        eyeControls.append(btn);
        return btn;
      });

      const qControls = node('div', 'lesson-demo-controls lesson-demo-controls-secondary');
      const qButtons = OPTICS_QUADRANTS.map((qId) => {
        const btn = node('button', 'lesson-demo-btn lesson-demo-btn-compact', qId);
        btn.type = 'button';
        btn.dataset.quadrant = qId;
        btn.addEventListener('click', () => {
          quadrant = qId;
          syncOptics({ triggerCue: true });
        });
        qControls.append(btn);
        return btn;
      });

      if (demo.cueMeyersLoop) {
        const meyersBtn = node('button', 'lesson-demo-btn lesson-demo-btn-compact', "Focus Meyer's loop");
        meyersBtn.type = 'button';
        meyersBtn.dataset.focusMeyersLoop = 'true';
        meyersBtn.addEventListener('click', () => {
          if (quadrant === 'LL') quadrant = 'UL';
          else if (quadrant === 'LR') quadrant = 'UR';
          syncOptics({ triggerCue: false });
          triggerCueIfActive(demo.cueMeyersLoop);
        });
        qControls.append(meyersBtn);
      }

      const channelEndpoints = (ch) => {
        const fieldX = ch.hemifield === 'left' ? 154 : 266;
        const fieldY = ch.verticalField === 'upper' ? 29 : 51;
        const v1X = ch.v1Hemisphere === 'left' ? 152 : 268;
        const v1Y = ch.calcarineBank === 'lower-calcarine' ? 277 : 257;
        return { fieldX, fieldY, v1X, v1Y };
      };

      const channelPathD = (ch) => {
        const eyeX = ch.eye === 'left' ? 126 : 294;
        const retinaX = ch.eye === 'left'
          ? (ch.retinalHemifield === 'nasal' ? eyeX + 12 : eyeX - 12)
          : (ch.retinalHemifield === 'nasal' ? eyeX - 12 : eyeX + 12);
        const retinaY = ch.retinalVertical === 'inferior' ? 117 : 112;
        const chiasmEntryX = ch.eye === 'left' ? 196 : 224;
        const chiasmExitX = ch.opticTract === 'left' ? 192 : 228;
        const lgnX = ch.opticTract === 'left' ? 132 : 288;
        const { fieldX, fieldY, v1X, v1Y } = channelEndpoints(ch);
        const radX = ch.radiationBranch === 'meyers-loop'
          ? (ch.opticTract === 'left' ? 88 : 332)
          : (ch.opticTract === 'left' ? 174 : 246);
        const radY = ch.radiationBranch === 'meyers-loop' ? 210 : 228;
        const midX = ch.hemifield === 'left' ? 122 : 298;
        return `M ${fieldX} ${fieldY} Q ${midX} ${fieldY + 8} ${retinaX} ${retinaY} Q ${chiasmEntryX} 145 ${chiasmExitX} 162 L ${lgnX} 192 C ${radX} ${radY} ${radX} 252 ${v1X} ${v1Y}`;
      };

      function syncOptics({ triggerCue = false } = {}) {
        const res = traceEyeOptics8Channels({ eye, quadrant });
        const branchTag = res.radiationBranch === 'meyers-loop' ? "Meyer's loop" : 'Parietal dorsal';
        setStatus(`${res.quadrant} → ${res.v1Hemisphere === 'left' ? 'L' : 'R'} V1 (${branchTag})`);
        summaryP.textContent = res.summary;

        for (const [qId, meta] of qRects.entries()) {
          const isActive = qId === res.quadrant;
          meta.rect.setAttribute('fill', isActive ? `${meta.color}36` : DEMO_PALETTE.bgPanel);
          meta.rect.setAttribute('stroke', isActive ? meta.color : DEMO_PALETTE.borderStrong);
          meta.rect.setAttribute('stroke-width', isActive ? '2' : '1');
        }

        const inactiveEls = [];
        const activeEls = [];
        const activeDots = [];
        for (const ch of res.channels) {
          const path = svgEl('path', {
            d: channelPathD(ch),
            fill: 'none',
            stroke: ch.active ? ch.color : DEMO_PALETTE.borderStrong,
            'stroke-width': ch.active ? 2.8 : 1.1,
            'stroke-opacity': ch.active ? 0.96 : 0.25,
            'stroke-linecap': 'round',
            'stroke-dasharray': ch.active && ch.crossing === 'uncrossed' ? '6 3' : null,
          });
          if (ch.active) {
            activeEls.push(path);
            const { fieldX, fieldY, v1X, v1Y } = channelEndpoints(ch);
            activeDots.push(
              svgEl('circle', { cx: fieldX, cy: fieldY, r: 3.4, fill: ch.color, stroke: DEMO_PALETTE.bgDeep, 'stroke-width': 1 }),
              svgEl('circle', { cx: v1X, cy: v1Y, r: 3.8, fill: ch.color, stroke: DEMO_PALETTE.bgDeep, 'stroke-width': 1.2 }),
            );
          } else {
            inactiveEls.push(path);
          }
        }
        pathsGroup.replaceChildren(...inactiveEls, ...activeEls);
        dotsGroup.replaceChildren(...activeDots);

        const activeHemi = res.v1Hemisphere;
        for (const side of ['left', 'right']) {
          const stroke = side === activeHemi
            ? (res.hemifield === 'left' ? DEMO_PALETTE.coral : DEMO_PALETTE.violet)
            : DEMO_PALETTE.borderStrong;
          lgnNodes[side].setAttribute('stroke', stroke);
          lgnNodes[side].setAttribute('stroke-width', side === activeHemi ? '2.2' : '1.2');
          v1Nodes[side].setAttribute('stroke', stroke);
          v1Nodes[side].setAttribute('stroke-width', side === activeHemi ? '2.2' : '1.2');
        }

        chipsRow.replaceChildren(...res.activeChannels.map((ch) => {
          const eyeText = ch.eye === 'left' ? 'Left eye' : 'Right eye';
          const chip = node(
            'span',
            'lesson-demo-chip',
            `${eyeText}: ${ch.retinalHemifield} (${ch.crossing}) → LGN ${ch.lgnLayers.join(',')}`,
          );
          chip.dataset.crossing = ch.crossing;
          return chip;
        }));

        eyeButtons.forEach((btn) => btn.setAttribute('aria-pressed', String(btn.dataset.eye === eye)));
        qButtons.forEach((btn) => btn.setAttribute('aria-pressed', String(btn.dataset.quadrant === quadrant)));

        if (triggerCue) {
          if (res.hemifield === 'left' && demo.cueLeftHemifield) triggerCueIfActive(demo.cueLeftHemifield);
          else if (res.hemifield === 'right' && demo.cueRightHemifield) triggerCueIfActive(demo.cueRightHemifield);
          else if (res.radiationBranch === 'meyers-loop' && demo.cueMeyersLoop) triggerCueIfActive(demo.cueMeyersLoop);
        }
      }

      if (sceneIndex !== null && (demo.cueLeftHemifield || demo.cueRightHemifield || demo.cueMeyersLoop)) {
        registerDemoCueSyncer({
          sceneIndex,
          sync(cueId) {
            if (!cueId) return;
            if (demo.cueLeftHemifield && cueId === demo.cueLeftHemifield) {
              if (quadrant !== 'UL' && quadrant !== 'LL') {
                quadrant = 'UL';
                syncOptics();
              }
            } else if (demo.cueRightHemifield && cueId === demo.cueRightHemifield) {
              if (quadrant !== 'UR' && quadrant !== 'LR') {
                quadrant = 'UR';
                syncOptics();
              }
            } else if (demo.cueMeyersLoop && cueId === demo.cueMeyersLoop) {
              if (quadrant === 'LL') {
                quadrant = 'UL';
                syncOptics();
              } else if (quadrant === 'LR') {
                quadrant = 'UR';
                syncOptics();
              }
            }
          },
        });
      }

      syncOptics();
      frame.append(svg, summaryP, chipsRow);
      interactiveWrap.append(frame, eyeControls, qControls);
    } else if (demo.kind === 'retinotopic-v1-warp') {
      let fixationX = demo.defaultFixationX ?? 0;
      let fixationY = demo.defaultFixationY ?? 0;
      const visual = demo.visual ? findLessonVisual(demo.visual) : null;

      const frame = node('div', 'lesson-demo-stage lesson-demo-warp-stage');
      const gridWrap = node('div', 'lesson-demo-warp-grid');

      const padPanel = node('div', 'lesson-demo-warp-panel');
      padPanel.append(node('span', 'lesson-demo-panel-label', 'Visual field (drag fixation crosshair)'));
      const padBox = node('div', 'lesson-demo-warp-pad');
      padBox.tabIndex = 0;
      padBox.setAttribute('role', 'group');
      padBox.setAttribute('aria-label', 'Fixation crosshair pad; drag or press arrow keys to shift fixation');
      if (visual) {
        padBox.append(
          createVisualReferenceImg(visual, demo.title, resolveVisualUrl, 'lesson-demo-warp-bg-img is-peripheral'),
          createVisualReferenceImg(visual, '', resolveVisualUrl, 'lesson-demo-warp-bg-img is-foveal'),
        );
      } else {
        padBox.append(
          createProceduralWarpTargetSvg('lesson-demo-warp-bg-pattern is-peripheral'),
          createProceduralWarpTargetSvg('lesson-demo-warp-bg-pattern is-foveal'),
        );
      }
      const padSvg = svgEl('svg', {
        class: 'lesson-demo-warp-pad-svg',
        viewBox: '0 0 200 200',
        'aria-hidden': 'true',
      });
      const padDefs = svgEl('defs');
      const vignetteId = `warp-vignette-${demoUid}`;
      const vignetteGrad = svgEl('radialGradient', {
        id: vignetteId,
        gradientUnits: 'userSpaceOnUse',
        cx: 100,
        cy: 100,
        r: 135,
      });
      vignetteGrad.append(
        svgEl('stop', { offset: '0%', 'stop-color': DEMO_PALETTE.bgStage, 'stop-opacity': '0' }),
        svgEl('stop', { offset: '26%', 'stop-color': DEMO_PALETTE.bgStage, 'stop-opacity': '0.06' }),
        svgEl('stop', { offset: '62%', 'stop-color': DEMO_PALETTE.bgStage, 'stop-opacity': visual ? '0.46' : '0.32' }),
        svgEl('stop', { offset: '100%', 'stop-color': DEMO_PALETTE.bgDeep, 'stop-opacity': visual ? '0.78' : '0.62' }),
      );
      padDefs.append(vignetteGrad);
      padSvg.append(
        padDefs,
        svgEl('rect', { x: 0, y: 0, width: 200, height: 200, fill: `url(#${vignetteId})` }),
        svgEl('circle', { cx: 100, cy: 100, r: 30, fill: 'none', stroke: DEMO_PALETTE.gridLine, 'stroke-dasharray': '3 3' }),
        svgEl('circle', { cx: 100, cy: 100, r: 65, fill: 'none', stroke: DEMO_PALETTE.gridLine, 'stroke-dasharray': '3 3' }),
        svgEl('line', { x1: 100, y1: 0, x2: 100, y2: 200, stroke: DEMO_PALETTE.borderStrong, 'stroke-dasharray': '4 3' }),
        svgEl('line', { x1: 0, y1: 100, x2: 200, y2: 100, stroke: DEMO_PALETTE.borderStrong, 'stroke-dasharray': '4 3' }),
      );
      let leftFieldTint = null;
      let rightFieldTint = null;
      if (!visual) {
        leftFieldTint = svgEl('rect', {
          class: 'lesson-demo-warp-hemifield is-left',
          x: 0, y: 0, width: 100, height: 200,
          fill: DEMO_PALETTE.coral, 'fill-opacity': 0.14,
        });
        rightFieldTint = svgEl('rect', {
          class: 'lesson-demo-warp-hemifield is-right',
          x: 100, y: 0, width: 100, height: 200,
          fill: DEMO_PALETTE.violet, 'fill-opacity': 0.14,
        });
        padSvg.append(leftFieldTint, rightFieldTint);
      }
      const fixVLine = svgEl('line', { x1: 100, y1: 0, x2: 100, y2: 200, stroke: DEMO_PALETTE.amber, 'stroke-width': 1.2, 'stroke-opacity': 0.6 });
      const fixHLine = svgEl('line', { x1: 0, y1: 100, x2: 200, y2: 100, stroke: DEMO_PALETTE.amber, 'stroke-width': 1.2, 'stroke-opacity': 0.6 });
      const fixDot = svgEl('circle', { cx: 100, cy: 100, r: 7, fill: DEMO_PALETTE.amber, stroke: DEMO_PALETTE.bgDeep, 'stroke-width': 2 });
      const fixHalo = svgEl('circle', { cx: 100, cy: 100, r: 22, fill: 'rgba(255, 209, 102, 0.12)', stroke: DEMO_PALETTE.amber, 'stroke-width': 1.2 });
      padSvg.append(fixVLine, fixHLine, fixHalo, fixDot);
      padBox.append(padSvg);
      padPanel.append(padBox);

      const cortexPanel = node('div', 'lesson-demo-warp-panel');
      cortexPanel.append(node('span', 'lesson-demo-panel-label', 'Split V1 complex-log map (Schwartz)'));
      const cortexSvg = svgEl('svg', {
        class: 'lesson-demo-warp-cortex-svg',
        viewBox: '0 0 360 220',
        role: 'img',
        'aria-label': 'Split bilateral V1 cortical map showing magnified foveal pole and inverted calcarine banks',
      });
      cortexSvg.append(
        svgEl('rect', { x: 8, y: 34, width: 164, height: 158, rx: 6, fill: DEMO_PALETTE.bgStage, stroke: 'rgba(255, 93, 84, 0.35)' }),
        svgEl('rect', { x: 188, y: 34, width: 164, height: 158, rx: 6, fill: DEMO_PALETTE.bgStage, stroke: 'rgba(182, 120, 234, 0.35)' }),
        svgEl('line', { x1: 12, y1: 113, x2: 168, y2: 113, stroke: DEMO_PALETTE.gridLine, 'stroke-dasharray': '3 3' }),
        svgEl('line', { x1: 192, y1: 113, x2: 348, y2: 113, stroke: DEMO_PALETTE.gridLine, 'stroke-dasharray': '3 3' }),
      );
      const rTitle = svgEl('text', { x: 90, y: 16, 'text-anchor': 'middle', fill: DEMO_PALETTE.coral, 'font-family': 'ui-monospace, SFMono-Regular, monospace', 'font-size': 12, 'font-weight': 700 });
      rTitle.textContent = 'Right V1 (Left visual field)';
      const lTitle = svgEl('text', { x: 270, y: 16, 'text-anchor': 'middle', fill: DEMO_PALETTE.violet, 'font-family': 'ui-monospace, SFMono-Regular, monospace', 'font-size': 12, 'font-weight': 700 });
      lTitle.textContent = 'Left V1 (Right visual field)';
      const upperBankLbl = svgEl('text', { x: 180, y: 29, 'text-anchor': 'middle', fill: DEMO_PALETTE.textDim, 'font-family': 'ui-monospace, SFMono-Regular, monospace', 'font-size': 9.5 });
      upperBankLbl.textContent = 'Upper bank (lower VF)';
      const lowerBankLbl = svgEl('text', { x: 180, y: 207, 'text-anchor': 'middle', fill: DEMO_PALETTE.textDim, 'font-family': 'ui-monospace, SFMono-Regular, monospace', 'font-size': 9.5 });
      lowerBankLbl.textContent = 'Lower bank (upper VF)';
      const foveaLbl = svgEl('text', { x: 180, y: 116, 'text-anchor': 'middle', fill: DEMO_PALETTE.amber, 'font-family': 'ui-monospace, SFMono-Regular, monospace', 'font-size': 9.5, 'font-weight': 700 });
      foveaLbl.textContent = 'F';
      const warpLinesGroup = svgEl('g');
      cortexSvg.append(rTitle, lTitle, upperBankLbl, lowerBankLbl, warpLinesGroup, foveaLbl);
      const invNote = node('p', 'lesson-demo-micro-note', 'Upper field → lower calcarine bank · Lower field → upper bank · F = foveal pole (illustrative radial acuity/chroma falloff on pad)');
      cortexPanel.append(cortexSvg, invNote);

      gridWrap.append(padPanel, cortexPanel);

      const telemetry = node('div', 'lesson-demo-telemetry');
      const telFix = node('span', 'lesson-demo-telemetry-item');
      const telFovea = node('span', 'lesson-demo-telemetry-item');
      const telComp = node('span', 'lesson-demo-telemetry-item');
      const telFalloff = node('span', 'lesson-demo-telemetry-item');
      telemetry.append(telFix, telFovea, telComp, telFalloff);

      const controls = node('div', 'lesson-demo-controls');
      const xId = `demo-warp-x-${demoUid}`;
      const yId = `demo-warp-y-${demoUid}`;
      const xLabel = document.createElement('label');
      xLabel.className = 'lesson-demo-range-label';
      xLabel.htmlFor = xId;
      xLabel.textContent = 'Fixation X';
      const xSlider = document.createElement('input');
      xSlider.id = xId;
      xSlider.type = 'range';
      xSlider.min = '-1';
      xSlider.max = '1';
      xSlider.step = '0.05';
      const yLabel = document.createElement('label');
      yLabel.className = 'lesson-demo-range-label';
      yLabel.htmlFor = yId;
      yLabel.textContent = 'Fixation Y';
      const ySlider = document.createElement('input');
      ySlider.id = yId;
      ySlider.type = 'range';
      ySlider.min = '-1';
      ySlider.max = '1';
      ySlider.step = '0.05';

      const presetWrap = node('div', 'lesson-demo-controls lesson-demo-controls-secondary');
      const presetLeft = node('button', 'lesson-demo-btn lesson-demo-btn-compact', 'Fixate left (−0.5, 0)');
      const presetCenter = node('button', 'lesson-demo-btn lesson-demo-btn-compact', 'Center (0, 0)');
      const presetRight = node('button', 'lesson-demo-btn lesson-demo-btn-compact', 'Fixate right (+0.5, 0)');
      presetLeft.type = presetCenter.type = presetRight.type = 'button';

      const clampFix = (v) => {
        const rounded = Math.max(-1, Math.min(1, Math.round(v * 100) / 100));
        return rounded === 0 ? 0 : rounded;
      };

      const applyFixation = (nx, ny, { triggerCue = false } = {}) => {
        fixationX = clampFix(nx);
        fixationY = clampFix(ny);
        const res = evaluateRetinotopicV1Warp({ fixationX, fixationY, gridSize: 10 });
        fixationX = res.fixation.x;
        fixationY = res.fixation.y;

        const px = 100 + fixationX * 100;
        const py = 100 - fixationY * 100;
        if (leftFieldTint && rightFieldTint) {
          const splitX = Math.max(0, Math.min(200, px));
          leftFieldTint.setAttribute('width', splitX.toFixed(1));
          rightFieldTint.setAttribute('x', splitX.toFixed(1));
          rightFieldTint.setAttribute('width', Math.max(0, 200 - splitX).toFixed(1));
        }
        fixVLine.setAttribute('x1', px.toFixed(1));
        fixVLine.setAttribute('x2', px.toFixed(1));
        fixHLine.setAttribute('y1', py.toFixed(1));
        fixHLine.setAttribute('y2', py.toFixed(1));
        fixDot.setAttribute('cx', px.toFixed(1));
        fixDot.setAttribute('cy', py.toFixed(1));
        fixHalo.setAttribute('cx', px.toFixed(1));
        fixHalo.setAttribute('cy', py.toFixed(1));
        vignetteGrad.setAttribute('cx', px.toFixed(1));
        vignetteGrad.setAttribute('cy', py.toFixed(1));
        padBox.style.setProperty('--fix-x', `${(px / 2).toFixed(1)}%`);
        padBox.style.setProperty('--fix-y', `${(py / 2).toFixed(1)}%`);

        xSlider.value = String(fixationX);
        ySlider.value = String(fixationY);
        presetLeft.setAttribute('aria-pressed', String(fixationX <= -0.4 && Math.abs(fixationY) < 0.1));
        presetCenter.setAttribute('aria-pressed', String(Math.abs(fixationX) < 0.05 && Math.abs(fixationY) < 0.05));
        presetRight.setAttribute('aria-pressed', String(fixationX >= 0.4 && Math.abs(fixationY) < 0.1));

        const lines = [];
        // Left visual field -> Right V1 (x: 162 -> 18, upper field -> lower bank at bottom via inverted y)
        const rightProj = { hemisphere: 'right', xPole: 162, xSpan: 144, yTop: 42, ySpan: 142 };
        const mapRight = (pt) => projectRetinotopicV1Point(pt, rightProj);
        const mapRx = (pt) => mapRight(pt).x;
        const mapRy = (pt) => mapRight(pt).y;
        for (const row of res.leftHemifieldToRightV1.horizontalLines) {
          lines.push(svgEl('polyline', {
            points: polylinePoints(row, mapRx, mapRy), fill: 'none', stroke: DEMO_PALETTE.coral, 'stroke-width': 1, 'stroke-opacity': 0.72,
          }));
        }
        for (const col of res.leftHemifieldToRightV1.verticalLines) {
          lines.push(svgEl('polyline', {
            points: polylinePoints(col, mapRx, mapRy), fill: 'none', stroke: DEMO_PALETTE.coral, 'stroke-width': 1, 'stroke-opacity': 0.48,
          }));
        }
        // Right visual field -> Left V1 (x: 198 -> 342, upper field -> lower bank at bottom via inverted y)
        const leftProj = { hemisphere: 'left', xPole: 198, xSpan: 144, yTop: 42, ySpan: 142 };
        const mapLeft = (pt) => projectRetinotopicV1Point(pt, leftProj);
        const mapLx = (pt) => mapLeft(pt).x;
        const mapLy = (pt) => mapLeft(pt).y;
        for (const row of res.rightHemifieldToLeftV1.horizontalLines) {
          lines.push(svgEl('polyline', {
            points: polylinePoints(row, mapLx, mapLy), fill: 'none', stroke: DEMO_PALETTE.violet, 'stroke-width': 1, 'stroke-opacity': 0.72,
          }));
        }
        for (const col of res.rightHemifieldToLeftV1.verticalLines) {
          lines.push(svgEl('polyline', {
            points: polylinePoints(col, mapLx, mapLy), fill: 'none', stroke: DEMO_PALETTE.violet, 'stroke-width': 1, 'stroke-opacity': 0.48,
          }));
        }
        warpLinesGroup.replaceChildren(...lines);

        telFix.textContent = `Fixation: (${formatSigned(fixationX)}, ${formatSigned(fixationY)})`;
        telFovea.textContent = `Foveal share (r ≤ 0.3): ${res.fovealMagnificationPct}%`;
        telComp.textContent = `Compression (r = 0 vs 1): ${res.peripheralCompressionRatio}×`;
        telFalloff.textContent = `Relative acuity/chroma at r=1: ${Math.round(res.edgeAcuity * 100)}% / ${Math.round(res.edgeChroma * 100)}%`;
        setStatus(`Fixation (${formatSigned(fixationX)}, ${formatSigned(fixationY)}) · ${res.fovealMagnificationPct}% fovea`);

        if (triggerCue) {
          if (fixationX >= 0.25 && demo.cueLeftHemifield) triggerCueIfActive(demo.cueLeftHemifield);
          else if (fixationX <= -0.25 && demo.cueRightHemifield) triggerCueIfActive(demo.cueRightHemifield);
        }
      };

      const updateFromPointer = (event) => {
        const rect = padBox.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return;
        const nx = ((event.clientX - rect.left) / rect.width - 0.5) * 2;
        const ny = (0.5 - (event.clientY - rect.top) / rect.height) * 2;
        applyFixation(nx, ny, { triggerCue: false });
      };

      let dragging = false;
      padBox.addEventListener('pointerdown', (event) => {
        dragging = true;
        padBox.setPointerCapture?.(event.pointerId);
        updateFromPointer(event);
      });
      padBox.addEventListener('pointermove', (event) => {
        if (dragging) updateFromPointer(event);
      });
      padBox.addEventListener('pointerup', (event) => {
        if (!dragging) return;
        dragging = false;
        padBox.releasePointerCapture?.(event.pointerId);
        applyFixation(fixationX, fixationY, { triggerCue: true });
      });
      padBox.addEventListener('pointercancel', () => { dragging = false; });
      padBox.addEventListener('keydown', (event) => {
        const step = event.shiftKey ? 0.2 : 0.1;
        if (event.key === 'ArrowLeft') { event.preventDefault(); applyFixation(fixationX - step, fixationY, { triggerCue: true }); }
        else if (event.key === 'ArrowRight') { event.preventDefault(); applyFixation(fixationX + step, fixationY, { triggerCue: true }); }
        else if (event.key === 'ArrowUp') { event.preventDefault(); applyFixation(fixationX, fixationY + step, { triggerCue: true }); }
        else if (event.key === 'ArrowDown') { event.preventDefault(); applyFixation(fixationX, fixationY - step, { triggerCue: true }); }
        else if (event.key === 'Home') { event.preventDefault(); applyFixation(0, 0, { triggerCue: false }); }
      });

      xSlider.addEventListener('input', () => applyFixation(Number(xSlider.value), fixationY, { triggerCue: false }));
      xSlider.addEventListener('change', () => applyFixation(Number(xSlider.value), fixationY, { triggerCue: true }));
      ySlider.addEventListener('input', () => applyFixation(fixationX, Number(ySlider.value), { triggerCue: false }));
      presetLeft.addEventListener('click', () => applyFixation(-0.5, 0, { triggerCue: true }));
      presetCenter.addEventListener('click', () => applyFixation(0, 0, { triggerCue: false }));
      presetRight.addEventListener('click', () => applyFixation(0.5, 0, { triggerCue: true }));

      if (sceneIndex !== null && (demo.cueLeftHemifield || demo.cueRightHemifield)) {
        registerDemoCueSyncer({
          sceneIndex,
          sync(cueId) {
            if (!cueId) return;
            if (demo.cueLeftHemifield && cueId === demo.cueLeftHemifield && fixationX < 0.25) {
              applyFixation(0.5, 0, { triggerCue: false });
            } else if (demo.cueRightHemifield && cueId === demo.cueRightHemifield && fixationX > -0.25) {
              applyFixation(-0.5, 0, { triggerCue: false });
            }
          },
        });
      }

      applyFixation(fixationX, fixationY, { triggerCue: false });
      const xPair = node('div', 'lesson-demo-slider-pair');
      xPair.append(xLabel, xSlider);
      const yPair = node('div', 'lesson-demo-slider-pair');
      yPair.append(yLabel, ySlider);
      controls.append(xPair, yPair);
      presetWrap.append(presetLeft, presetCenter, presetRight);
      frame.append(gridWrap, telemetry);
      interactiveWrap.append(frame, controls, presetWrap);
    } else if (demo.kind === 'gabor-filter') {
      let band = demo.defaultBand ?? 'lsf';
      let orientationDeg = demo.defaultOrientationDeg ?? 90;
      const visual = demo.visual ? findLessonVisual(demo.visual) : null;

      const frame = node('div', 'lesson-demo-stage lesson-demo-gabor-stage');
      const cols = node('div', 'lesson-demo-gabor-grid');

      const inputPanel = node('div', 'lesson-demo-gabor-panel');
      inputPanel.append(node('span', 'lesson-demo-panel-label', 'Procedural face template'));
      const faceCanvas = document.createElement('canvas');
      faceCanvas.className = 'lesson-demo-gabor-canvas';
      faceCanvas.setAttribute('aria-label', 'Procedural frontal-face luminance grid');
      inputPanel.append(faceCanvas);
      if (visual) {
        const refWrap = node('div', 'lesson-demo-gabor-ref');
        refWrap.append(
          createVisualReferenceImg(visual, 'Reference face stimulus', resolveVisualUrl, 'lesson-demo-gabor-ref-img'),
          node('span', 'lesson-demo-gabor-ref-label', 'Reference stimulus'),
        );
        inputPanel.append(refWrap);
      }

      const kernelPanel = node('div', 'lesson-demo-gabor-panel');
      kernelPanel.append(node('span', 'lesson-demo-panel-label', '2D Gabor kernel & 1D slice'));
      const kernelCanvas = document.createElement('canvas');
      kernelCanvas.className = 'lesson-demo-gabor-canvas';
      kernelCanvas.setAttribute('aria-label', '2D oriented Gabor filter kernel');
      const sliceSvg = svgEl('svg', {
        class: 'lesson-demo-gabor-slice',
        viewBox: '0 0 120 44',
        'aria-hidden': 'true',
      });
      sliceSvg.append(svgEl('line', { x1: 0, y1: 22, x2: 120, y2: 22, stroke: DEMO_PALETTE.gridLine, 'stroke-width': 1 }));
      const slicePath = svgEl('polyline', { fill: 'none', stroke: DEMO_PALETTE.cyan, 'stroke-width': 1.8 });
      sliceSvg.append(slicePath);
      kernelPanel.append(kernelCanvas, sliceSvg);

      const responsePanel = node('div', 'lesson-demo-gabor-panel');
      responsePanel.append(node('span', 'lesson-demo-panel-label', 'Convolved response'));
      const responseCanvas = document.createElement('canvas');
      responseCanvas.className = 'lesson-demo-gabor-canvas';
      responseCanvas.setAttribute('aria-label', 'Normalized signed Gabor convolution response');
      responsePanel.append(responseCanvas);

      cols.append(inputPanel, kernelPanel, responsePanel);

      const summaryP = node('p', 'lesson-demo-vf-summary');
      const telemetry = node('div', 'lesson-demo-telemetry');
      const telRms = node('span', 'lesson-demo-telemetry-item');
      const telActive = node('span', 'lesson-demo-telemetry-item');
      const telPeak = node('span', 'lesson-demo-telemetry-item');
      telemetry.append(telRms, telActive, telPeak);

      const bandControls = node('div', 'lesson-demo-controls');
      const bandButtons = Object.keys(GABOR_BANDS).map((bId) => {
        const info = GABOR_BANDS[bId];
        const btn = node('button', 'lesson-demo-btn', info.shortLabel);
        btn.type = 'button';
        btn.dataset.band = bId;
        btn.addEventListener('click', () => {
          band = bId;
          syncGabor({ triggerCue: true });
        });
        bandControls.append(btn);
        return btn;
      });

      const oriControls = node('div', 'lesson-demo-controls lesson-demo-controls-secondary');
      const oriButtons = GABOR_ORIENTATIONS.map((deg) => {
        const btn = node('button', 'lesson-demo-btn lesson-demo-btn-compact', `${deg}°`);
        btn.type = 'button';
        btn.dataset.orientation = String(deg);
        btn.addEventListener('click', () => {
          orientationDeg = deg;
          syncGabor();
        });
        oriControls.append(btn);
        return btn;
      });

      function syncGabor({ triggerCue = false } = {}) {
        const res = evaluateGaborFilter({ band, orientationDeg, gridSize: 24 });
        setStatus(`${res.bandInfo.shortLabel} · ${res.orientationDeg}°`);
        paintGrayscaleCanvas(faceCanvas, res.face.gridSize, res.face.values);
        paintDivergingCanvas(kernelCanvas, res.kernel.size, res.kernel.values);
        paintDivergingCanvas(responseCanvas, res.response.gridSize, res.response.values);

        const slicePts = res.centerSlice.map((val, idx) => {
          const x = (idx / Math.max(1, res.centerSlice.length - 1)) * 116 + 2;
          const y = 22 - val * 18;
          return `${x.toFixed(1)},${y.toFixed(1)}`;
        }).join(' ');
        slicePath.setAttribute('points', slicePts);

        summaryP.textContent = res.bandInfo.description;
        telRms.textContent = `Norm RMS ([-1,1]): ${res.energySummary.rms.toFixed(2)}`;
        telActive.textContent = `Active (≥25% peak): ${Math.round(res.energySummary.activeRatio * 100)}%`;
        telPeak.textContent = `Raw peak (conv): ${res.energySummary.peakAbs.toFixed(3)}`;

        bandButtons.forEach((btn) => btn.setAttribute('aria-pressed', String(btn.dataset.band === band)));
        oriButtons.forEach((btn) => btn.setAttribute('aria-pressed', String(Number(btn.dataset.orientation) === orientationDeg)));

        if (triggerCue) {
          if (band === 'lsf' && demo.cueLsf) triggerCueIfActive(demo.cueLsf);
          else if (band === 'hsf' && demo.cueHsf) triggerCueIfActive(demo.cueHsf);
        }
      }

      if (sceneIndex !== null && (demo.cueLsf || demo.cueHsf)) {
        registerDemoCueSyncer({
          sceneIndex,
          sync(cueId) {
            if (!cueId) return;
            if (demo.cueLsf && cueId === demo.cueLsf && band !== 'lsf') {
              band = 'lsf';
              syncGabor();
            } else if (demo.cueHsf && cueId === demo.cueHsf && band !== 'hsf') {
              band = 'hsf';
              syncGabor();
            }
          },
        });
      }

      syncGabor();
      frame.append(cols, summaryP, telemetry);
      interactiveWrap.append(frame, bandControls, oriControls);
    }

    box.append(interactiveWrap, node('p', 'lesson-demo-caption', demo.caption));
    return box;
  };
}
