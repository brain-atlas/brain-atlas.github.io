// DOM/SVG renderer for the neuroscience methods-explorer demo.

import {
  METHODS_AXES,
  NEURO_METHODS,
  evaluateMethodsExplorer,
} from '../../ui/demos/methods-explorer.js';
import { DEMO_PALETTE } from '../../ui/demos/palette.js';
import { node } from '../dom.js';
import { makeDetailRow, svgEl } from './shared.js';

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

export function renderMethodsExplorerDemo(demo, {
  interactiveWrap,
  setStatus,
}) {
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
}
