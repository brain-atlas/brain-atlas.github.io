// DOM renderers for image-based interactive demos (image-flip, composite-face).

import { node } from '../dom.js';
import { createVisualReferenceImg } from './shared.js';

export function renderImageFlipDemo(demo, {
  interactiveWrap,
  setStatus,
  triggerCueIfActive,
  sceneIndex,
  findLessonVisual,
  resolveVisualUrl,
  registerDemoCueSyncer,
}) {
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
}

export function renderCompositeFaceDemo(demo, {
  demoUid,
  interactiveWrap,
  setStatus,
  findLessonVisual,
  resolveVisualUrl,
}) {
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
}
