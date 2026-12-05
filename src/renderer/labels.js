import * as THREE from 'three';
import { CSS2DRenderer, CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { layoutLabels } from '../ui/label-layout.js';

export function getCachedGeometryBounds(geometry, cache) {
  const position = geometry?.attributes?.position;
  if (!position) return null;
  const count = Math.min(position.count, geometry.drawRange.count);
  if (count === 0) return null;
  let cached = cache.get(geometry);
  if (!cached || cached.version !== position.version || cached.count !== count) {
    let bounds;
    if (geometry.drawRange.start === 0 && count === position.count) {
      if (!geometry.boundingBox || cached?.version !== position.version) geometry.computeBoundingBox();
      bounds = geometry.boundingBox.clone();
    } else {
      bounds = new THREE.Box3();
      const point = new THREE.Vector3();
      for (let i = geometry.drawRange.start; i < geometry.drawRange.start + count; i++) {
        bounds.expandByPoint(point.fromBufferAttribute(position, i));
      }
    }
    cached = { version: position.version, count, bounds };
    cache.set(geometry, cached);
  }
  return cached.bounds;
}

export function createLabelLayer({
  stage,
  scene,
  camera,
  mniGroup,
  landmarks,
  boundsCache,
  getAnatomyCatalog,
  getHighlightedInspectableId,
  getBrainState,
  getOwnerObjects,
  getFocusObjects,
  objectIsRendered,
  requestRender,
}) {
  const labelRenderer = new CSS2DRenderer();
  labelRenderer.domElement.className = 'label-layer';
  stage.appendChild(labelRenderer.domElement);

  const labelGroup = new THREE.Group();
  mniGroup.add(labelGroup);

  const labelLeaders = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  labelLeaders.classList.add('label-leaders');
  labelLeaders.setAttribute('aria-hidden', 'true');
  labelRenderer.domElement.appendChild(labelLeaders);

  const labelText = document.createElement('ul');
  labelText.id = 'anatomical-label-text';
  labelText.className = 'sr-only';
  labelText.setAttribute('aria-label', 'Enabled anatomical labels');
  labelRenderer.domElement.appendChild(labelText);

  const labelSizesByDiv = new WeakMap();
  const labelSizeObserver = typeof ResizeObserver !== 'undefined'
    ? new ResizeObserver((entries) => {
      for (const entry of entries) {
        const box = entry.borderBoxSize?.[0];
        const width = box ? box.inlineSize : entry.contentRect.width;
        const height = box ? box.blockSize : entry.contentRect.height;
        labelSizesByDiv.set(entry.target, { width, height });
      }
      if (labelGroup.visible) requestRender();
    })
    : null;

  const anatomicalLabels = landmarks.map((lb) => {
    const div = document.createElement('div');
    div.className = 'lbl3d';
    div.textContent = lb.t;
    div.dataset.labelId = lb.id;
    div.setAttribute('aria-hidden', 'true');
    div.style.visibility = 'hidden';
    div.style.pointerEvents = 'none';
    if (lb.tract) {
      div.style.color = '#ffc27a';
      div.style.borderColor = 'rgba(255,176,74,.5)';
    }
    labelSizeObserver?.observe(div);
    const anchor = new CSS2DObject(div);
    anchor.position.set(...lb.p);
    labelGroup.add(anchor);
    const line = document.createElementNS(labelLeaders.namespaceURI, 'line');
    labelLeaders.appendChild(line);
    const text = document.createElement('li');
    text.textContent = lb.t;
    labelText.appendChild(text);
    return { ...lb, anchor, div, line, text, world: new THREE.Vector3(), screen: new THREE.Vector3() };
  });

  let labelSelection = { selected: null, emphasized: [] };
  let labelPlacements = [];
  let labelSignature = '';
  let labelGeometryRevision = 0;
  let labelLayoutAt = -Infinity;
  let labelLayoutTimer = null;
  let labelLayoutCount = 0;
  let labelLayoutMs = 0;
  let labelLayoutMaxMs = 0;
  let labelViewport = { width: 0, height: 0 };
  const labelRaycaster = new THREE.Raycaster();

  function projectLabelBounds(roots) {
    const rectangles = [];
    for (const root of new Set(roots)) {
      const box = new THREE.Box3();
      root.traverse((object) => {
        if ((!object.isMesh && !object.isLineSegments) || !objectIsRendered(object)) return;
        const bounds = getCachedGeometryBounds(object.geometry, boundsCache);
        if (bounds) box.union(bounds.clone().applyMatrix4(object.matrixWorld));
      });
      if (box.isEmpty()) continue;
      const projected = [];
      for (const x of [box.min.x, box.max.x]) {
        for (const y of [box.min.y, box.max.y]) {
          for (const z of [box.min.z, box.max.z]) {
            const p = new THREE.Vector3(x, y, z).project(camera);
            if (p.z >= -1 && p.z <= 1) {
              projected.push({
                x: (p.x + 1) * labelViewport.width / 2,
                y: (1 - p.y) * labelViewport.height / 2,
              });
            }
          }
        }
      }
      if (!projected.length) continue;
      const x = Math.min(...projected.map((p) => p.x));
      const y = Math.min(...projected.map((p) => p.y));
      rectangles.push({
        x,
        y,
        width: Math.max(...projected.map((p) => p.x)) - x,
        height: Math.max(...projected.map((p) => p.y)) - y,
      });
    }
    return rectangles;
  }

  function update(timestamp) {
    labelText.hidden = !labelGroup.visible;
    labelLeaders.style.display = labelGroup.visible ? '' : 'none';
    if (!labelGroup.visible) {
      labelSignature = '';
      labelPlacements = [];
      clearTimeout(labelLayoutTimer);
      labelLayoutTimer = null;
      return;
    }
    const { width, height } = labelViewport;
    const highlightedId = getHighlightedInspectableId();
    const projected = anatomicalLabels.map((label) => {
      label.anchor.getWorldPosition(label.world);
      label.screen.copy(label.world).project(camera);
      const roots = getOwnerObjects(label);
      const visible = roots.length > 0;
      label.text.hidden = !visible;
      const priority = labelSelection.selected === label.owner || highlightedId === (label.inspectable ?? label.owner)
        ? 3
        : labelSelection.emphasized.includes(label.owner) ? 2 : 0;
      let measured = labelSizesByDiv.get(label.div);
      if (!measured || !(measured.width > 0 && measured.height > 0)) {
        measured = { width: label.div.offsetWidth, height: label.div.offsetHeight };
        if (measured.width > 0 && measured.height > 0) labelSizesByDiv.set(label.div, measured);
      }
      return {
        id: label.id,
        x: (label.screen.x + 1) * width / 2,
        y: (1 - label.screen.y) * height / 2,
        z: label.screen.z,
        depth: -label.world.clone().applyMatrix4(camera.matrixWorldInverse).z,
        width: measured.width,
        height: measured.height,
        priority,
        visible,
        roots,
      };
    });
    const brain = getBrainState();
    const signature = JSON.stringify([
      width, height,
      camera.matrixWorld.elements.map((n) => +n.toFixed(6)),
      camera.projectionMatrix.elements,
      labelGeometryRevision, brain.opacity, brain.visible, brain.clipConstant,
      labelSelection, highlightedId,
      projected.map((l) => [l.id, l.visible, l.width, l.height, l.roots.map((o) => [o.id, o.geometry?.attributes.position.version])]),
    ]);
    if (signature !== labelSignature) {
      if (timestamp - labelLayoutAt >= 50) {
        const started = performance.now();
        const opaque = [];
        scene.traverse((o) => {
          if (o.isMesh && objectIsRendered(o) && !o.material.isShaderMaterial && o.material.opacity >= 0.95) opaque.push(o);
        });
        for (let i = 0; i < projected.length; i++) {
          const item = projected[i];
          const label = anatomicalLabels[i];
          if (!item.visible || item.depth <= 0 || Math.abs(item.z) > 1) continue;
          labelRaycaster.setFromCamera(label.screen, camera);
          const distance = camera.position.distanceTo(label.world);
          item.occluded = labelRaycaster.intersectObjects(opaque.filter((o) => !item.roots.includes(o)), false)
            .some((hit) => hit.distance < distance - 0.5
              && !(hit.object.material.clippingPlanes ?? []).some((plane) => plane.distanceToPoint(hit.point) < 0));
        }
        const catalog = getAnatomyCatalog();
        const focus = [labelSelection.selected, ...labelSelection.emphasized]
          .filter((id) => id && id !== 'layer.labels' && id !== 'layer.cortex');
        const focusRoots = focus.flatMap((id) => (catalog?.entitiesById[id] ? getFocusObjects(catalog.entitiesById[id]) : []));
        const obstacles = projectLabelBounds(focusRoots.length ? focusRoots : projected.flatMap((l) => l.roots));
        labelPlacements = layoutLabels({ labels: projected, width, height, obstacles, previous: labelPlacements });
        labelSignature = signature;
        labelLayoutAt = timestamp;
        labelLayoutCount++;
        labelLayoutMs = performance.now() - started;
        labelLayoutMaxMs = Math.max(labelLayoutMaxMs, labelLayoutMs);
        clearTimeout(labelLayoutTimer);
        labelLayoutTimer = null;
      } else if (labelLayoutTimer === null) {
        labelLayoutTimer = setTimeout(() => {
          labelLayoutTimer = null;
          requestRender();
        }, 50 - (timestamp - labelLayoutAt));
      }
    }
    for (let i = 0; i < anatomicalLabels.length; i++) {
      const label = anatomicalLabels[i];
      const point = projected[i];
      const placement = labelPlacements.find((p) => p.id === label.id);
      const visible = placement && point.visible && point.depth > 0 && Math.abs(point.z) <= 1
        && point.x >= 0 && point.x <= width && point.y >= 0 && point.y <= height
        && placement.x + placement.width <= width && placement.y + placement.height <= height;
      label.div.style.visibility = visible ? 'visible' : 'hidden';
      label.line.style.display = visible ? '' : 'none';
      if (!visible) continue;
      const dx = placement.x + placement.width / 2 - point.x;
      const dy = placement.y + placement.height / 2 - point.y;
      label.div.style.translate = `${dx}px ${dy}px`;
      label.line.setAttribute('x1', point.x);
      label.line.setAttribute('y1', point.y);
      label.line.setAttribute('x2', Math.max(placement.x, Math.min(placement.x + placement.width, point.x)));
      label.line.setAttribute('y2', Math.max(placement.y, Math.min(placement.y + placement.height, point.y)));
    }
  }

  return {
    group: labelGroup,
    renderer: labelRenderer,
    setSelection(value) { labelSelection = value; },
    bumpGeometryRevision() { labelGeometryRevision++; },
    setSize(width, height) {
      labelRenderer.setSize(width, height);
      labelViewport = { width, height };
    },
    render() {
      labelRenderer.render(scene, camera);
    },
    update,
    diagnostics: {
      get layoutCount() { return labelLayoutCount; },
      get lastLayoutMs() { return labelLayoutMs; },
      get maxLayoutMs() { return labelLayoutMaxMs; },
      get placements() { return structuredClone(labelPlacements); },
    },
  };
}
