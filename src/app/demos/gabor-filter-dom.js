// DOM/SVG/2D-Canvas renderer for the gabor-filter spatial-frequency demo.

import {
  GABOR_BANDS,
  GABOR_ORIENTATIONS,
  evaluateGaborFilter,
} from '../../ui/demos/gabor-filter.js';
import { DEMO_PALETTE } from '../../ui/demos/palette.js';
import { node } from '../dom.js';
import {
  createVisualReferenceImg,
  paintDivergingCanvas,
  paintGrayscaleCanvas,
  svgEl,
} from './shared.js';

export function renderGaborFilterDemo(demo, {
  interactiveWrap,
  setStatus,
  triggerCueIfActive,
  sceneIndex,
  findLessonVisual,
  resolveVisualUrl,
  registerDemoCueSyncer,
}) {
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
