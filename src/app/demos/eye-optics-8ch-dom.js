// DOM/SVG renderer for the eight-channel eye-optics-8ch demo.

import {
  OPTICS_EYES,
  OPTICS_QUADRANTS,
  traceEyeOptics8Channels,
} from '../../ui/demos/eye-optics-8ch.js';
import { DEMO_PALETTE } from '../../ui/demos/palette.js';
import { node } from '../dom.js';
import { svgEl } from './shared.js';

export function renderEyeOptics8ChDemo(demo, {
  interactiveWrap,
  setStatus,
  triggerCueIfActive,
  sceneIndex,
  registerDemoCueSyncer,
}) {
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
}
