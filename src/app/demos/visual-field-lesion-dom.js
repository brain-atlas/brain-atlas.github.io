// DOM/SVG renderer for the binocular visual-field-lesion demo.

import { DEMO_PALETTE } from '../../ui/demos/palette.js';
import { scotomaRectForLoss } from '../../ui/demos/visual-field-lesion.js';
import { node } from '../dom.js';
import { svgEl } from './shared.js';

export function renderVisualFieldLesionDemo(demo, {
  demoUid,
  interactiveWrap,
  setStatus,
  triggerCueIfActive,
  sceneIndex,
  registerDemoCueSyncer,
}) {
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
}
