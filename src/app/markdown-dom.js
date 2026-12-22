import { assetUrl } from '../asset-fetch.js';
import { byId, createExternalLink, node } from './dom.js';

export function resolveDeclaredVisualUrl(visual, localAssetUrls = null, {
  isLocalLesson = false,
  bundledAssets = null,
} = {}) {
  if (!visual) return '';
  if (visual.asset) {
    if (localAssetUrls?.has(visual.asset)) return localAssetUrls.get(visual.asset);
    if (isLocalLesson && bundledAssets && !bundledAssets.has(visual.asset)) return '';
    return assetUrl(`media/${visual.asset}`);
  }
  return visual.src ?? '';
}

export function createDeclaredImage(visual = null, {
  className = '',
  id = '',
  altFallback = '',
  src = '',
} = {}) {
  const image = document.createElement('img');
  if (className) image.className = className;
  if (id) image.id = id;
  image.alt = visual?.alt ?? altFallback;
  image.loading = 'lazy';
  image.decoding = 'async';
  image.referrerPolicy = 'no-referrer';
  if (visual?.asset) image.dataset.declaredAsset = visual.asset;
  if (src) image.src = src;
  return image;
}

export function createDeclaredImageFigure(visual, className = 'lesson-inline-visual', {
  onExpand = null,
  localAssetUrls = null,
  getLocalAssetUrls = null,
  isLocalLesson = false,
  getBundledAssets = null,
} = {}) {
  const resolveUrl = () => resolveDeclaredVisualUrl(
    visual,
    getLocalAssetUrls ? getLocalAssetUrls() : localAssetUrls,
    {
      isLocalLesson: typeof isLocalLesson === 'function' ? isLocalLesson() : Boolean(isLocalLesson),
      bundledAssets: getBundledAssets ? getBundledAssets() : null,
    },
  );
  const figure = document.createElement('figure');
  figure.className = className;
  const frame = node('div', 'lesson-inline-image-frame');
  frame.style.aspectRatio = String(visual.aspectRatio ?? (16 / 9));
  const expand = node('button', 'visual-expand-trigger', 'Expand');
  expand.type = 'button';
  expand.setAttribute('aria-label', `Expand figure: ${visual.caption}`);
  const image = createDeclaredImage(visual);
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
  const applyImageSrc = (url) => {
    if (!url) {
      image.removeAttribute('src');
      image.hidden = true;
      expand.hidden = true;
      failure.hidden = false;
      return;
    }
    image.hidden = false;
    expand.hidden = !onExpand;
    failure.hidden = true;
    image.src = url;
  };
  image.addEventListener('error', () => {
    image.hidden = true;
    expand.hidden = true;
    failure.hidden = false;
  });
  image.addEventListener('load', () => {
    image.hidden = false;
    expand.hidden = !onExpand;
    failure.hidden = true;
  });
  if (onExpand) {
    expand.addEventListener('click', (event) => {
      event.stopPropagation();
      onExpand(visual, expand);
    });
    image.addEventListener('click', () => onExpand(visual, expand));
  } else {
    expand.hidden = true;
  }
  retry.addEventListener('click', () => {
    image.removeAttribute('src');
    applyImageSrc(resolveUrl());
  });
  frame.append(image, expand, failure);
  const caption = document.createElement('figcaption');
  caption.append(
    node('span', '', visual.caption),
    node('span', '', `Credit: ${visual.credit}`),
  );
  if (visual.source) caption.append(createExternalLink('Open image source', visual.source));
  figure.append(frame, caption);
  applyImageSrc(resolveUrl());
  return figure;
}

export function renderMarkdownNode(model, {
  renderGlossaryTerm,
  renderObjectiveRef,
  renderEntityRef = null,
  getLesson,
  isLessonMode,
  onExpandImage = null,
  getLocalAssetUrls = () => null,
  getIsLocalLesson = () => false,
  getBundledAssets = () => null,
}) {
  const context = {
    renderGlossaryTerm,
    renderObjectiveRef,
    renderEntityRef,
    getLesson,
    isLessonMode,
    onExpandImage,
    getLocalAssetUrls,
    getIsLocalLesson,
    getBundledAssets,
  };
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
    case 'entityRef':
      return renderEntityRef
        ? renderEntityRef(model)
        : document.createTextNode(model.label);
    case 'paragraph': {
      if (model.children?.length === 1 && model.children[0].type === 'image') {
        return renderMarkdownNode(model.children[0], context);
      }
      const element = document.createElement('p');
      for (const child of model.children) element.append(renderMarkdownNode(child, context));
      return element;
    }
    case 'blockquote':
    case 'strong':
    case 'emphasis': {
      const tags = { blockquote: 'blockquote', strong: 'strong', emphasis: 'em' };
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
        ? createDeclaredImageFigure(visual, 'lesson-inline-visual', {
          onExpand: onExpandImage,
          getLocalAssetUrls,
          isLocalLesson: getIsLocalLesson,
          getBundledAssets,
        })
        : document.createTextNode(visual.alt);
    }
    default:
      throw new Error(`unsupported presentation node: ${model.type}`);
  }
}

export function createVisualLightboxController({
  getLocalAssetUrls = () => null,
  getIsLocalLesson = () => false,
  getBundledAssets = () => null,
} = {}) {
  let returnFocus = null;
  let zoomed = false;
  let activeDemo = null;

  function syncZoom() {
    const stage = byId('visual-lightbox-stage');
    const zoomButton = byId('visual-lightbox-zoom');
    if (!stage || !zoomButton) return;
    stage.classList.toggle('is-zoomed', zoomed);
    zoomButton.setAttribute('aria-pressed', String(zoomed));
    zoomButton.textContent = zoomed ? 'Fit view' : 'Zoom 2×';
    if (!zoomed) {
      stage.scrollTop = 0;
      stage.scrollLeft = 0;
    }
  }

  function restoreActiveDemo() {
    if (!activeDemo) return;
    const { element, placeholder, onClose } = activeDemo;
    activeDemo = null;
    element?.classList.remove('is-in-lightbox');
    if (element && placeholder?.isConnected && placeholder.parentNode) {
      placeholder.parentNode.insertBefore(element, placeholder);
    }
    placeholder?.remove();
    const demoHost = byId('visual-lightbox-demo-host');
    if (demoHost) {
      demoHost.replaceChildren();
      demoHost.hidden = true;
    }
    onClose?.();
  }

  function close({ restoreFocus = true } = {}) {
    const dialog = byId('visual-lightbox');
    if (!dialog) return;
    restoreActiveDemo();
    const image = byId('visual-lightbox-image');
    if (image) {
      delete image.dataset.declaredAsset;
      image.removeAttribute('src');
    }
    if (dialog.open) dialog.close();
    dialog.hidden = true;
    zoomed = false;
    syncZoom();
    const target = returnFocus;
    returnFocus = null;
    if (restoreFocus && target?.isConnected) target.focus({ preventScroll: true });
  }

  function open(visual, trigger = null) {
    const dialog = byId('visual-lightbox');
    if (!dialog || !visual) return;
    restoreActiveDemo();
    returnFocus = trigger?.isConnected ? trigger : (document.activeElement instanceof Element ? document.activeElement : null);
    zoomed = false;
    syncZoom();
    const demoHost = byId('visual-lightbox-demo-host');
    if (demoHost) {
      demoHost.replaceChildren();
      demoHost.hidden = true;
    }
    const image = byId('visual-lightbox-image');
    const url = resolveDeclaredVisualUrl(visual, getLocalAssetUrls?.() ?? null, {
      isLocalLesson: getIsLocalLesson(),
      bundledAssets: getBundledAssets(),
    });
    image.hidden = false;
    image.alt = visual.alt;
    image.referrerPolicy = 'no-referrer';
    if (visual.asset) image.dataset.declaredAsset = visual.asset;
    else delete image.dataset.declaredAsset;
    if (url) image.src = url;
    else image.removeAttribute('src');
    const kicker = byId('visual-lightbox-kicker');
    if (kicker) kicker.textContent = 'Figure view';
    byId('visual-lightbox-close')?.setAttribute('aria-label', 'Close figure');
    byId('visual-lightbox-title').textContent = visual.caption;
    byId('visual-lightbox-caption').textContent = visual.alt;
    byId('visual-lightbox-credit').textContent = `Credit: ${visual.credit}`;
    const sourceLink = byId('visual-lightbox-source');
    if (visual.source) {
      sourceLink.hidden = false;
      sourceLink.href = visual.source;
    } else {
      sourceLink.hidden = true;
      sourceLink.removeAttribute('href');
    }
    dialog.hidden = false;
    if (!dialog.open) dialog.showModal();
    byId('visual-lightbox-close').focus({ preventScroll: true });
  }

  function openDemo({
    title,
    caption,
    credit = 'Illustrative interactive model · See Model & sources for fidelity details.',
    element,
    onClose = null,
  } = {}, trigger = null) {
    const dialog = byId('visual-lightbox');
    const demoHost = byId('visual-lightbox-demo-host');
    if (!dialog || !element || !demoHost) return;
    restoreActiveDemo();
    returnFocus = trigger?.isConnected ? trigger : (document.activeElement instanceof Element ? document.activeElement : null);
    zoomed = false;
    syncZoom();
    const image = byId('visual-lightbox-image');
    if (image) {
      image.hidden = true;
      delete image.dataset.declaredAsset;
      image.removeAttribute('src');
    }
    const placeholder = document.createComment('lesson-demo-lightbox-placeholder');
    if (element.parentNode) {
      element.parentNode.insertBefore(placeholder, element);
    }
    element.classList.add('is-in-lightbox');
    demoHost.replaceChildren(element);
    demoHost.hidden = false;
    activeDemo = { element, placeholder, onClose };
    const kicker = byId('visual-lightbox-kicker');
    if (kicker) kicker.textContent = 'Interactive demo';
    byId('visual-lightbox-close')?.setAttribute('aria-label', 'Close demo');
    byId('visual-lightbox-title').textContent = title ?? 'Interactive demo';
    byId('visual-lightbox-caption').textContent = caption ?? '';
    byId('visual-lightbox-credit').textContent = credit;
    const sourceLink = byId('visual-lightbox-source');
    if (sourceLink) {
      sourceLink.hidden = true;
      sourceLink.removeAttribute('href');
    }
    dialog.hidden = false;
    if (!dialog.open) dialog.showModal();
    byId('visual-lightbox-close').focus({ preventScroll: true });
  }

  function bind() {
    const dialog = byId('visual-lightbox');
    if (!dialog) return;
    byId('visual-lightbox-close').addEventListener('click', () => close());
    byId('visual-lightbox-zoom').addEventListener('click', () => {
      zoomed = !zoomed;
      syncZoom();
    });
    byId('visual-lightbox-image').addEventListener('click', () => {
      zoomed = !zoomed;
      syncZoom();
    });
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) close();
    });
    dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      close();
    });
  }

  return { open, openDemo, close, bind };
}

export function createSupplementaryVisualController({
  getWorkspace,
  getLesson,
  getActiveScene,
  isRendererUnavailable,
  onLayoutChange = () => {},
  onExpandVisual = null,
  getLocalAssetUrls = () => null,
  getIsLocalLesson = () => false,
  getBundledAssets = () => null,
}) {
  let selectedVisualId = 'atlas';

  function createSupplementaryImage() {
    const image = createDeclaredImage(null, {
      className: 'supplementary-image',
      id: 'supplementary-image',
    });
    if (onExpandVisual) {
      image.addEventListener('click', () => {
        const visual = getLesson()?.visuals.find(({ id }) => id === selectedVisualId);
        if (visual) onExpandVisual(visual, byId('supplementary-image-expand'));
      });
    }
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
    const expand = byId('supplementary-image-expand');
    if (expand) expand.hidden = true;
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

    const expand = byId('supplementary-image-expand');
    if (visual) {
      const visualUrl = resolveDeclaredVisualUrl(visual, getLocalAssetUrls?.() ?? null, {
        isLocalLesson: getIsLocalLesson(),
        bundledAssets: getBundledAssets(),
      });
      const image = byId('supplementary-image') || createSupplementaryImage();
      const failure = byId('supplementary-image-failure');
      const sourceEl = byId('supplementary-source');
      image.alt = visual.alt;
      if (visual.asset) image.dataset.declaredAsset = visual.asset;
      else delete image.dataset.declaredAsset;
      byId('supplementary-image-alt').textContent = visual.alt;
      byId('supplementary-caption').textContent = visual.caption;
      byId('supplementary-credit').textContent = visual.credit;
      if (expand) {
        expand.setAttribute('aria-label', `Expand figure: ${visual.caption}`);
        expand.hidden = !onExpandVisual;
      }
      if (visual.source) {
        sourceEl.hidden = false;
        sourceEl.href = visual.source;
      } else {
        sourceEl.hidden = true;
        sourceEl.removeAttribute('href');
      }
      image.onload = () => {
        image.hidden = false;
        if (expand) expand.hidden = !onExpandVisual;
        failure.hidden = true;
        figure.dataset.state = 'loaded';
      };
      image.onerror = () => {
        image.hidden = true;
        if (expand) expand.hidden = true;
        failure.hidden = false;
        figure.dataset.state = 'error';
      };
      if (!visualUrl) {
        delete image.dataset.src;
        image.removeAttribute('src');
        image.hidden = true;
        if (expand) expand.hidden = true;
        failure.hidden = false;
        figure.dataset.state = 'error';
      } else if (image.dataset.src !== visualUrl) {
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
    byId('supplementary-image-expand')?.addEventListener('click', () => {
      const visual = getLesson()?.visuals.find(({ id }) => id === selectedVisualId);
      if (visual && onExpandVisual) onExpandVisual(visual, byId('supplementary-image-expand'));
    });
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
