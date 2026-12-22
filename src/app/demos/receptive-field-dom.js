// DOM/SVG renderer for the center-surround receptive-field demo.

import { DEMO_PALETTE } from '../../ui/demos/palette.js';
import {
  CENTER_RADIUS,
  SURROUND_RADIUS,
  evaluateReceptiveField,
} from '../../ui/demos/receptive-field.js';
import { node } from '../dom.js';
import { svgEl } from './shared.js';

export function renderReceptiveFieldDemo(demo, {
  demoUid,
  interactiveWrap,
  setStatus,
}) {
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
  const rSurround = Math.round(rOuter * SURROUND_RADIUS);
  const rCenter = Math.round(rOuter * CENTER_RADIUS);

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
}
