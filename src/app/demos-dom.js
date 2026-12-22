// Dispatch shell for all 9 interactive atlas-demo widgets.
// Per-kind DOM/SVG/2D-Canvas renderers live in src/app/demos/;
// pure neuroscience/math logic stays in src/ui/demos/.

import { ownGet } from '../shared/utils.js';
import { node } from './dom.js';
import { renderCorticalColumnDemo } from './demos/cortical-column-dom.js';
import { renderEyeOptics8ChDemo } from './demos/eye-optics-8ch-dom.js';
import { renderGaborFilterDemo } from './demos/gabor-filter-dom.js';
import {
  renderCompositeFaceDemo,
  renderImageFlipDemo,
} from './demos/image-demos.js';
import { renderMethodsExplorerDemo } from './demos/methods-explorer-dom.js';
import { renderReceptiveFieldDemo } from './demos/receptive-field-dom.js';
import { renderRetinotopicV1WarpDemo } from './demos/retinotopic-v1-warp-dom.js';
import { renderVisualFieldLesionDemo } from './demos/visual-field-lesion-dom.js';

const ILLUSTRATIVE_DEMO_KINDS = new Set([
  'receptive-field',
  'methods-explorer',
  'cortical-column',
  'eye-optics-8ch',
  'retinotopic-v1-warp',
  'gabor-filter',
]);

const DEMO_RENDERERS = Object.freeze({
  'image-flip': renderImageFlipDemo,
  'composite-face': renderCompositeFaceDemo,
  'receptive-field': renderReceptiveFieldDemo,
  'visual-field-lesion': renderVisualFieldLesionDemo,
  'methods-explorer': renderMethodsExplorerDemo,
  'cortical-column': renderCorticalColumnDemo,
  'eye-optics-8ch': renderEyeOptics8ChDemo,
  'retinotopic-v1-warp': renderRetinotopicV1WarpDemo,
  'gabor-filter': renderGaborFilterDemo,
});

let demoInstanceCounter = 0;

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

    const renderer = ownGet(DEMO_RENDERERS, demo.kind);
    if (renderer) {
      renderer(demo, {
        demoUid,
        interactiveWrap,
        setStatus,
        triggerCueIfActive,
        sceneIndex,
        findLessonVisual,
        resolveVisualUrl,
        registerDemoCueSyncer,
      });
    }

    box.append(interactiveWrap, node('p', 'lesson-demo-caption', demo.caption));
    return box;
  };
}
