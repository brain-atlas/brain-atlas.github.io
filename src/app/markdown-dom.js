import { assetUrl } from '../asset-fetch.js';
import { byId, createExternalLink, node } from './dom.js';

export function resolveDeclaredVisualUrl(visual) {
  return visual.asset ? assetUrl(`media/${visual.asset}`) : visual.src;
}

export function createDeclaredImageFigure(visual, className = 'lesson-inline-visual') {
  const visualUrl = resolveDeclaredVisualUrl(visual);
  const figure = document.createElement('figure');
  figure.className = className;
  const frame = node('div', 'lesson-inline-image-frame');
  frame.style.aspectRatio = String(visual.aspectRatio ?? (16 / 9));
  const image = document.createElement('img');
  image.alt = visual.alt;
  image.loading = 'lazy';
  image.decoding = 'async';
  image.referrerPolicy = 'no-referrer';
  const failure = node('div', 'lesson-inline-image-failure');
  failure.setAttribute('role', 'status');
  failure.setAttribute('aria-live', 'polite');
  failure.hidden = true;
  const retry = node('button', '', 'Retry image');
  retry.type = 'button';
  failure.append(
    node('strong', '', visual.alt),
    node('span', '', visual.source ? 'Image unavailable. Use the source link below.' : 'Image unavailable.'),
    retry,
  );
  image.addEventListener('error', () => {
    image.hidden = true;
    failure.hidden = false;
  });
  image.addEventListener('load', () => {
    image.hidden = false;
    failure.hidden = true;
  });
  retry.addEventListener('click', () => {
    image.hidden = false;
    failure.hidden = true;
    image.removeAttribute('src');
    image.src = visualUrl;
  });
  frame.append(image, failure);
  const caption = document.createElement('figcaption');
  caption.append(
    node('span', '', visual.caption),
    node('span', '', `Credit: ${visual.credit}`),
  );
  if (visual.source) caption.append(createExternalLink('Open image source', visual.source));
  figure.append(frame, caption);
  image.src = visualUrl;
  return figure;
}

export function renderMarkdownNode(model, { renderGlossaryTerm, renderObjectiveRef, getLesson, isLessonMode }) {
  const context = { renderGlossaryTerm, renderObjectiveRef, getLesson, isLessonMode };
  switch (model.type) {
    case 'root': {
      const fragment = document.createDocumentFragment();
      for (const child of model.children) fragment.append(renderMarkdownNode(child, context));
      return fragment;
    }
    case 'text':
      return document.createTextNode(model.value);
    case 'glossaryTerm':
      return renderGlossaryTerm(model);
    case 'objectiveRef':
      return renderObjectiveRef
        ? renderObjectiveRef(model)
        : document.createTextNode(`[LO: ${model.ids.join(', ')}]`);
    case 'paragraph':
    case 'blockquote':
    case 'strong':
    case 'emphasis': {
      const tags = { paragraph: 'p', blockquote: 'blockquote', strong: 'strong', emphasis: 'em' };
      const element = document.createElement(tags[model.type]);
      for (const child of model.children) element.append(renderMarkdownNode(child, context));
      return element;
    }
    case 'heading': {
      const element = document.createElement(`h${model.depth}`);
      for (const child of model.children) element.append(renderMarkdownNode(child, context));
      return element;
    }
    case 'list': {
      const element = document.createElement(model.ordered ? 'ol' : 'ul');
      if (model.ordered && model.start !== 1) element.start = model.start;
      for (const child of model.children) element.append(renderMarkdownNode(child, context));
      return element;
    }
    case 'listItem': {
      const element = document.createElement('li');
      for (const child of model.children) element.append(renderMarkdownNode(child, context));
      return element;
    }
    case 'inlineCode':
      return node('code', '', model.value);
    case 'code': {
      const pre = document.createElement('pre');
      const code = node('code', '', model.value);
      if (model.lang) code.dataset.language = model.lang;
      pre.append(code);
      return pre;
    }
    case 'break':
      return document.createElement('br');
    case 'thematicBreak':
      return document.createElement('hr');
    case 'link': {
      const element = document.createElement('a');
      element.href = model.url;
      if (!model.url.startsWith('#')) {
        element.target = '_blank';
        element.rel = 'noopener noreferrer';
      }
      if (model.title) element.title = model.title;
      for (const child of model.children) element.append(renderMarkdownNode(child, context));
      return element;
    }
    case 'image': {
      const lesson = getLesson();
      const visual = lesson.visuals.find(({ src, asset, alt }) => (
        (asset ? `asset:${asset}` === model.url : src === model.url) && alt === model.alt
      ));
      if (!visual) throw new Error(`undeclared lesson image: ${model.url}`);
      return isLessonMode()
        ? createDeclaredImageFigure(visual)
        : document.createTextNode(visual.alt);
    }
    default:
      throw new Error(`unsupported presentation node: ${model.type}`);
  }
}

export function createSupplementaryVisualController({
  getWorkspace,
  getLesson,
  getActiveScene,
  isRendererUnavailable,
  onLayoutChange = () => {},
}) {
  let selectedVisualId = 'atlas';

  function createSupplementaryImage() {
    const image = node('img', 'supplementary-image');
    image.id = 'supplementary-image';
    image.loading = 'lazy';
    image.decoding = 'async';
    image.referrerPolicy = 'no-referrer';
    byId('supplementary-image-frame').prepend(image);
    return image;
  }

  function reset() {
    const image = byId('supplementary-image');
    if (image) {
      image.onload = null;
      image.onerror = null;
      image.removeAttribute('src');
      image.remove();
    }
    byId('supplementary-image-failure').hidden = true;
    delete byId('supplementary-visual').dataset.state;
  }

  function show(visualId, layout, { announce = false } = {}) {
    const workspace = getWorkspace();
    if (workspace.phase === 'booting' && workspace.mode !== 'lesson') visualId = 'atlas';
    const lesson = getLesson();
    const visual = visualId === 'atlas'
      ? null
      : lesson.visuals.find(({ id }) => id === visualId);
    if (visualId !== 'atlas' && !visual) throw new RangeError(`unknown lesson visual: ${visualId}`);

    selectedVisualId = visualId;
    const surface = byId('visual-surface');
    const atlasSurface = byId('atlas-surface');
    const figure = byId('supplementary-visual');
    const rendererUnavailable = isRendererUnavailable();
    surface.dataset.visual = visualId;
    surface.dataset.layout = layout;
    surface.classList.toggle('is-split', Boolean(visual && layout === 'split'));
    atlasSurface.hidden = Boolean(visual && layout !== 'split');
    figure.hidden = !visual;
    byId('stage').hidden = rendererUnavailable;
    byId('stage-fallback').hidden = !rendererUnavailable;
    onLayoutChange();

    for (const button of byId('visual-selector').querySelectorAll('button')) {
      button.setAttribute('aria-pressed', String(button.dataset.visualId === visualId));
    }

    if (visual) {
      const visualUrl = resolveDeclaredVisualUrl(visual);
      const image = byId('supplementary-image') || createSupplementaryImage();
      const failure = byId('supplementary-image-failure');
      const sourceEl = byId('supplementary-source');
      image.alt = visual.alt;
      byId('supplementary-image-alt').textContent = visual.alt;
      byId('supplementary-caption').textContent = visual.caption;
      byId('supplementary-credit').textContent = visual.credit;
      if (visual.source) {
        sourceEl.hidden = false;
        sourceEl.href = visual.source;
      } else {
        sourceEl.hidden = true;
        sourceEl.removeAttribute('href');
      }
      image.onload = () => {
        image.hidden = false;
        failure.hidden = true;
        figure.dataset.state = 'loaded';
      };
      image.onerror = () => {
        image.hidden = true;
        failure.hidden = false;
        figure.dataset.state = 'error';
      };
      if (image.dataset.src !== visualUrl) {
        image.dataset.src = visualUrl;
        image.hidden = false;
        failure.hidden = true;
        figure.dataset.state = 'loading';
        image.src = visualUrl;
      }
    } else {
      reset();
    }

    if (announce) {
      byId('announcer').textContent = visual
        ? `Showing lesson visual: ${visual.caption}`
        : 'Showing interactive 3D atlas';
    }
  }

  function renderSelector() {
    const lesson = getLesson();
    const selector = byId('visual-selector');
    const visuals = [{ id: 'atlas', caption: '3D atlas', alt: 'Interactive 3D atlas' }, ...lesson.visuals];
    selector.hidden = lesson.visuals.length === 0;
    const fragment = document.createDocumentFragment();
    for (const visual of visuals) {
      const button = node('button', '', visual.caption);
      button.type = 'button';
      button.dataset.visualId = visual.id;
      button.title = visual.alt;
      button.setAttribute('aria-pressed', String(visual.id === selectedVisualId));
      button.addEventListener('click', () => {
        const scene = getActiveScene();
        show(visual.id, scene.snapshot.visual.layout, { announce: true });
      });
      fragment.append(button);
    }
    selector.replaceChildren(fragment);
  }

  function retry() {
    const visual = getLesson()?.visuals.find(({ id }) => id === selectedVisualId);
    if (!visual) return;
    reset();
    show(visual.id, byId('visual-surface').dataset.layout);
  }

  function bind() {
    byId('supplementary-image-retry').addEventListener('click', retry);
  }

  return {
    get selectedVisualId() { return selectedVisualId; },
    setSelectedVisualId(id) { selectedVisualId = id; },
    show,
    reset,
    renderSelector,
    bind,
  };
}
