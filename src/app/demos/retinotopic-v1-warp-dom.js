// DOM/SVG renderer for the retinotopic-v1-warp complex-log map demo.

import { DEMO_PALETTE } from '../../ui/demos/palette.js';
import {
  evaluateRetinotopicV1Warp,
  projectRetinotopicV1Point,
} from '../../ui/demos/retinotopic-v1-warp.js';
import { node } from '../dom.js';
import {
  createVisualReferenceImg,
  formatSigned,
  polylinePoints,
  svgEl,
} from './shared.js';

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

export function renderRetinotopicV1WarpDemo(demo, {
  demoUid,
  interactiveWrap,
  setStatus,
  triggerCueIfActive,
  sceneIndex,
  findLessonVisual,
  resolveVisualUrl,
  registerDemoCueSyncer,
}) {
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
}
