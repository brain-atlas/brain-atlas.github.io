// DOM/SVG renderer for the primate V1 cortical-column demo.

import {
  CORTICAL_CHANNELS,
  CORTICAL_LAYERS,
  evaluateCorticalColumn,
} from '../../ui/demos/cortical-column.js';
import { DEMO_PALETTE } from '../../ui/demos/palette.js';
import { node } from '../dom.js';
import { makeDetailRow, svgEl } from './shared.js';

export function renderCorticalColumnDemo(demo, {
  demoUid,
  interactiveWrap,
  setStatus,
  triggerCueIfActive,
  sceneIndex,
  registerDemoCueSyncer,
}) {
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
}
