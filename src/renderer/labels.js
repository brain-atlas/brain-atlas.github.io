import * as THREE from 'three';
import { CSS2DRenderer, CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { splitEntityHemiRef } from '../shared/utils.js';
import { layoutLabels } from '../ui/label-layout.js';

const BOX_EDGES = [
  [0, 1], [2, 3], [4, 5], [6, 7],
  [0, 2], [1, 3], [4, 6], [5, 7],
  [0, 4], [1, 5], [2, 6], [3, 7],
];

export function getCachedGeometryBounds(geometry, cache) {
  const position = geometry?.attributes?.position;
  if (!position) return null;
  const index = geometry.index;
  const start = geometry.drawRange.start;
  const available = index ? index.count : position.count;
  const count = Math.min(Math.max(0, available - start), geometry.drawRange.count);
  if (count === 0) return null;
  const indexVersion = index ? index.version : -1;
  let cached = cache.get(geometry);
  if (
    !cached
    || cached.version !== position.version
    || cached.indexVersion !== indexVersion
    || cached.start !== start
    || cached.count !== count
  ) {
    let bounds;
    if (start === 0 && count === available) {
      if (!geometry.boundingBox || cached?.version !== position.version) geometry.computeBoundingBox();
      bounds = geometry.boundingBox ? geometry.boundingBox.clone() : null;
    } else if (index) {
      bounds = new THREE.Box3();
      const point = new THREE.Vector3();
      const indexArray = index.array;
      for (let i = start; i < start + count; i++) {
        bounds.expandByPoint(point.fromBufferAttribute(position, indexArray[i]));
      }
    } else {
      bounds = new THREE.Box3();
      const point = new THREE.Vector3();
      for (let i = start; i < start + count; i++) {
        bounds.expandByPoint(point.fromBufferAttribute(position, i));
      }
    }
    if (!bounds || bounds.isEmpty()) return null;
    cached = { version: position.version, indexVersion, start, count, bounds };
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
  getHighlightedHemi = () => null,
  getBrainState,
  getOwnerObjects,
  getFocusObjects,
  objectIsRendered,
  onLabelHover = () => {},
  onLabelActivate = () => {},
  getHoveredLabelId = () => null,
  requestRender,
}) {
  const labelRenderer = new CSS2DRenderer();
  labelRenderer.domElement.className = 'label-layer';
  stage.appendChild(labelRenderer.domElement);

  const labelGroup = new THREE.Group();
  labelGroup.visible = false;
  mniGroup.add(labelGroup);

  const dynamicLabelGroup = new THREE.Group();
  dynamicLabelGroup.visible = false;
  mniGroup.add(dynamicLabelGroup);

  const labelLeaders = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  labelLeaders.classList.add('label-leaders');
  labelLeaders.setAttribute('aria-hidden', 'true');
  labelLeaders.style.display = 'none';
  const labelLeaderLines = document.createElementNS('http://www.w3.org/2000/svg', 'g');
  const labelLeaderDots = document.createElementNS('http://www.w3.org/2000/svg', 'g');
  labelLeaders.append(labelLeaderLines, labelLeaderDots);
  labelRenderer.domElement.appendChild(labelLeaders);

  const labelText = document.createElement('ul');
  labelText.id = 'anatomical-label-text';
  labelText.className = 'sr-only';
  labelText.setAttribute('aria-label', 'Enabled anatomical labels');
  labelText.hidden = true;
  labelRenderer.domElement.appendChild(labelText);

  const labelSizesByDiv = new WeakMap();
  const labelSizeObserver = typeof ResizeObserver !== 'undefined'
    ? new ResizeObserver((entries) => {
      let changed = false;
      for (const entry of entries) {
        const box = entry.borderBoxSize?.[0];
        const width = box ? box.inlineSize : entry.contentRect.width;
        const height = box ? box.blockSize : entry.contentRect.height;
        const prev = labelSizesByDiv.get(entry.target);
        if (!prev || prev.width !== width || prev.height !== height) {
          labelSizesByDiv.set(entry.target, { width, height });
          changed = true;
        }
      }
      if (changed) {
        labelGeometryRevision++;
        if (labelGroup.visible || dynamicLabels.length > 0 || transientLabels.length > 0) requestRender();
      }
    })
    : null;

  function createLabelElements(spec, { isDynamic = false, isTransient = false, tract = false } = {}) {
    const div = document.createElement('div');
    div.className = isTransient
      ? 'lbl3d lbl3d-dynamic lbl3d-transient'
      : (isDynamic ? 'lbl3d lbl3d-dynamic' : 'lbl3d');
    div.textContent = spec.t;
    div.dataset.labelId = spec.id;
    div.setAttribute('aria-hidden', 'true');
    div.style.visibility = 'hidden';
    div.style.pointerEvents = 'none';
    if (tract) {
      div.style.color = '#ffc27a';
      div.style.borderColor = 'rgba(255,176,74,.5)';
    }
    labelSizeObserver?.observe(div);
    const anchor = new CSS2DObject(div);
    anchor.position.set(...spec.p);
    (isDynamic ? dynamicLabelGroup : labelGroup).add(anchor);
    const line = document.createElementNS(labelLeaders.namespaceURI, 'line');
    line.style.display = 'none';
    if (isDynamic) line.classList.add('is-dynamic');
    if (isTransient) line.classList.add('is-transient');
    labelLeaderLines.appendChild(line);
    const dot = document.createElementNS(labelLeaders.namespaceURI, 'circle');
    dot.classList.add('label-anchor-dot');
    if (isDynamic) dot.classList.add('is-dynamic');
    if (isTransient) dot.classList.add('is-transient');
    dot.setAttribute('r', '3');
    dot.style.display = 'none';
    labelLeaderDots.appendChild(dot);
    const text = document.createElement('li');
    text.textContent = spec.t;
    labelText.appendChild(text);
    const entry = {
      ...spec,
      isDynamic,
      isTransient,
      anchor,
      div,
      line,
      dot,
      text,
      world: new THREE.Vector3(),
      screen: new THREE.Vector3(),
      lastVisible: false,
      lastTextHidden: false,
      measuredFallback: false,
    };
    div.addEventListener('pointerenter', (event) => {
      if (event.pointerType === 'mouse' && entry.lastVisible) onLabelHover(entry);
    });
    div.addEventListener('pointerleave', (event) => {
      if (event.pointerType === 'mouse' && getHoveredLabelId() === entry.id) onLabelHover(null);
    });
    div.addEventListener('click', (event) => {
      if (!entry.lastVisible) return;
      event.stopPropagation();
      onLabelActivate(entry);
    });
    return entry;
  }

  const anatomicalLabels = landmarks.map((lb) => createLabelElements(lb, { isDynamic: false, tract: Boolean(lb.tract) }));

  let dynamicLabels = [];
  let transientLabels = [];
  let cascadeActiveTargets = new Set();
  let labelSelection = { selected: null, emphasized: [] };
  let labelPlacements = [];
  let labelPlacementsById = new Map();
  let lastLayoutState = null;
  let lastGroupVisible = false;
  let layoutDomDirty = true;
  let labelGeometryRevision = 0;
  let labelLayoutAt = -Infinity;
  let labelLayoutTimer = null;
  let labelLayoutCount = 0;
  let labelLayoutMs = 0;
  let labelLayoutMaxMs = 0;
  let labelViewport = { width: 0, height: 0 };
  const labelRaycaster = new THREE.Raycaster();
  const scratchView = new THREE.Vector3();
  const scratchBox = new THREE.Box3();
  const scratchCorners = Array.from({ length: 8 }, () => new THREE.Vector3());
  const scratchClipped = new THREE.Vector3();

  function layoutStaticInputsMatch(prev, width, height, brain, highlightedId, highlightedHemi) {
    if (!prev) return false;
    if (
      prev.width !== width
      || prev.height !== height
      || prev.geometryRevision !== labelGeometryRevision
      || prev.brainOpacity !== brain.opacity
      || prev.brainVisible !== brain.visible
      || prev.brainClip !== brain.clipConstant
      || prev.hemiClipKey !== brain.hemiClipKey
      || prev.highlightedId !== highlightedId
      || prev.highlightedHemi !== highlightedHemi
      || prev.selected !== labelSelection.selected
      || prev.emphasized.length !== labelSelection.emphasized.length
    ) return false;
    for (let i = 0; i < prev.emphasized.length; i++) {
      if (prev.emphasized[i] !== labelSelection.emphasized[i]) return false;
    }
    const mw = camera.matrixWorld.elements;
    const pm = camera.projectionMatrix.elements;
    for (let i = 0; i < 16; i++) {
      if (Math.abs(prev.matrixWorld[i] - mw[i]) > 1e-6) return false;
      if (prev.projectionMatrix[i] !== pm[i]) return false;
    }
    return true;
  }

  function layoutInputsMatch(prev, width, height, brain, highlightedId, highlightedHemi, projected) {
    if (!layoutStaticInputsMatch(prev, width, height, brain, highlightedId, highlightedHemi)) return false;
    if (prev.projected.length !== projected.length) return false;
    for (let i = 0; i < projected.length; i++) {
      const a = prev.projected[i];
      const b = projected[i];
      if (a.visible !== b.visible || a.width !== b.width || a.height !== b.height || a.roots.length !== b.roots.length) {
        return false;
      }
      for (let j = 0; j < b.roots.length; j++) {
        const root = b.roots[j];
        const indexVersion = root.geometry?.index?.version ?? -1;
        if (
          a.roots[j].id !== root.id
          || a.roots[j].version !== root.geometry?.attributes?.position?.version
          || a.roots[j].indexVersion !== indexVersion
        ) {
          return false;
        }
      }
    }
    return true;
  }

  function snapshotLayoutInputs(width, height, brain, highlightedId, highlightedHemi, projected) {
    return {
      width,
      height,
      geometryRevision: labelGeometryRevision,
      brainOpacity: brain.opacity,
      brainVisible: brain.visible,
      brainClip: brain.clipConstant,
      hemiClipKey: brain.hemiClipKey,
      highlightedId,
      highlightedHemi,
      selected: labelSelection.selected,
      emphasized: [...labelSelection.emphasized],
      matrixWorld: Float64Array.from(camera.matrixWorld.elements),
      projectionMatrix: Float64Array.from(camera.projectionMatrix.elements),
      projected: projected.map((l) => ({
        visible: l.visible,
        width: l.width,
        height: l.height,
        roots: l.roots.map((o) => ({
          id: o.id,
          version: o.geometry?.attributes?.position?.version,
          indexVersion: o.geometry?.index?.version ?? -1,
        })),
      })),
    };
  }

  function projectLabelBounds(roots) {
    const rectangles = [];
    const nearZ = -camera.near;
    const halfW = labelViewport.width / 2;
    const halfH = labelViewport.height / 2;
    const pushViewPoint = (vx, vy, vz, state) => {
      scratchClipped.set(vx, vy, vz).applyMatrix4(camera.projectionMatrix);
      if (!Number.isFinite(scratchClipped.x) || !Number.isFinite(scratchClipped.y) || scratchClipped.z > 1) return;
      const sx = (scratchClipped.x + 1) * halfW;
      const sy = (1 - scratchClipped.y) * halfH;
      if (sx < state.minX) state.minX = sx;
      if (sy < state.minY) state.minY = sy;
      if (sx > state.maxX) state.maxX = sx;
      if (sy > state.maxY) state.maxY = sy;
      state.count++;
    };
    for (const root of new Set(roots)) {
      const box = new THREE.Box3();
      root.traverse((object) => {
        if ((!object.isMesh && !object.isLineSegments) || !objectIsRendered(object)) return;
        const bounds = getCachedGeometryBounds(object.geometry, boundsCache);
        if (bounds) box.union(scratchBox.copy(bounds).applyMatrix4(object.matrixWorld));
      });
      if (box.isEmpty()) continue;
      let ci = 0;
      for (const x of [box.min.x, box.max.x]) {
        for (const y of [box.min.y, box.max.y]) {
          for (const z of [box.min.z, box.max.z]) {
            scratchCorners[ci++].set(x, y, z).applyMatrix4(camera.matrixWorldInverse);
          }
        }
      }
      const state = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity, count: 0 };
      let anyBehind = false;
      for (let i = 0; i < 8; i++) {
        const c = scratchCorners[i];
        if (c.z <= nearZ) pushViewPoint(c.x, c.y, c.z, state);
        else anyBehind = true;
      }
      if (anyBehind) {
        for (const [i, j] of BOX_EDGES) {
          const a = scratchCorners[i];
          const b = scratchCorners[j];
          if ((a.z <= nearZ) === (b.z <= nearZ)) continue;
          const denom = b.z - a.z;
          if (Math.abs(denom) < 1e-9) continue;
          const t = (nearZ - a.z) / denom;
          pushViewPoint(
            a.x + (b.x - a.x) * t,
            a.y + (b.y - a.y) * t,
            nearZ,
            state,
          );
        }
      }
      if (state.count === 0) continue;
      rectangles.push({
        x: state.minX,
        y: state.minY,
        width: state.maxX - state.minX,
        height: state.maxY - state.minY,
      });
    }
    return rectangles;
  }

  function hideLabelVisuals(label) {
    if (label.lastVisible) {
      label.div.style.visibility = 'hidden';
      label.div.style.pointerEvents = 'none';
      label.line.style.display = 'none';
      label.dot.style.display = 'none';
      label.lastVisible = false;
    }
    label.div.classList.remove('is-highlighted', 'is-cascade-active');
    label.line.classList.remove('is-highlighted', 'is-cascade-active');
    label.dot.classList.remove('is-highlighted', 'is-cascade-active');
    if (!label.lastTextHidden) {
      label.text.hidden = true;
      label.lastTextHidden = true;
    }
  }

  function labelDedupeKeys(spec) {
    const keys = [];
    if (spec.dedupeKey) keys.push(`k:${spec.dedupeKey}`);
    if (spec.target) keys.push(`t:${spec.target}`);
    if (spec.owner !== undefined && spec.owner !== null) {
      keys.push(`o:${spec.owner}:${spec.hemi ?? ''}`);
    }
    return keys;
  }

  function labelMatchesCascadeActive(label, activeSet) {
    if (!activeSet.size) return false;
    if (label.markerId && activeSet.has(label.markerId)) return true;
    if (label.target && activeSet.has(label.target)) return true;
    if (label.hemi && activeSet.has(`${label.owner}:${label.hemi}`)) return true;
    if (label.inspectable && activeSet.has(label.inspectable)) return true;
    if (label.owner && activeSet.has(label.owner)) return true;
    return false;
  }

  function labelMatchesHighlight(label, highlightedId, highlightedHemi, hoveredLabelId) {
    if (hoveredLabelId) return label.id === hoveredLabelId;
    if (!highlightedId) return false;
    if (label.hemi && `${label.owner}:${label.hemi}` === highlightedId) return true;
    const ownerMatched = label.inspectable === highlightedId || label.owner === highlightedId;
    if (!ownerMatched) return false;
    if (highlightedHemi && label.hemi) return label.hemi === highlightedHemi;
    return true;
  }

  function syncHighlightClasses(activeLabels) {
    const highlightedId = getHighlightedInspectableId();
    const highlightedHemi = getHighlightedHemi();
    const hoveredLabelId = getHoveredLabelId();
    let anyHighlighted = false;
    for (const label of activeLabels) {
      const matched = label.lastVisible && labelMatchesHighlight(label, highlightedId, highlightedHemi, hoveredLabelId);
      const cascadeMatched = label.lastVisible && labelMatchesCascadeActive(label, cascadeActiveTargets);
      if (matched) anyHighlighted = true;
      label.div.classList.toggle('is-highlighted', matched);
      label.line.classList.toggle('is-highlighted', matched);
      label.dot.classList.toggle('is-highlighted', matched);
      label.div.classList.toggle('is-cascade-active', cascadeMatched);
      label.line.classList.toggle('is-cascade-active', cascadeMatched);
      label.dot.classList.toggle('is-cascade-active', cascadeMatched);
    }
    labelRenderer.domElement.classList.toggle('has-label-highlight', anyHighlighted);
  }

  function removeDynamicLabelList(list) {
    const hoveredId = getHoveredLabelId();
    if (hoveredId && list.some((label) => label.id === hoveredId)) {
      onLabelHover(null);
    }
    for (const label of list) {
      dynamicLabelGroup.remove(label.anchor);
      labelSizeObserver?.unobserve(label.div);
      label.div.remove();
      label.line.remove();
      label.dot.remove();
      label.text.remove();
    }
  }

  function clearTransientLabels() {
    removeDynamicLabelList(transientLabels);
    transientLabels = [];
    dynamicLabelGroup.visible = dynamicLabels.length > 0;
  }

  function clearDynamicLabels() {
    removeDynamicLabelList(dynamicLabels);
    dynamicLabels = [];
    removeDynamicLabelList(transientLabels);
    transientLabels = [];
    dynamicLabelGroup.visible = false;
  }

  function setDynamicLabels(specs = []) {
    clearDynamicLabels();
    for (const spec of specs) {
      dynamicLabels.push(createLabelElements(spec, { isDynamic: true, isTransient: false, tract: false }));
    }
    dynamicLabelGroup.visible = dynamicLabels.length > 0 || transientLabels.length > 0;
    lastLayoutState = null;
    layoutDomDirty = true;
    labelGeometryRevision++;
    requestRender();
  }

  function setTransientLabels(specs = []) {
    clearTransientLabels();
    const seenKeys = new Set();
    for (const existing of dynamicLabels) {
      for (const key of labelDedupeKeys(existing)) seenKeys.add(key);
    }
    for (const spec of specs) {
      if (!spec || !spec.p) continue;
      const keys = labelDedupeKeys(spec);
      if (keys.some((key) => seenKeys.has(key))) continue;
      for (const key of keys) seenKeys.add(key);
      transientLabels.push(createLabelElements(spec, { isDynamic: true, isTransient: true, tract: false }));
    }
    dynamicLabelGroup.visible = dynamicLabels.length > 0 || transientLabels.length > 0;
    lastLayoutState = null;
    layoutDomDirty = true;
    labelGeometryRevision++;
    requestRender();
  }

  function setCascadeActiveTargets(refs = []) {
    const nextSet = new Set();
    if (refs) {
      for (const ref of refs) {
        if (typeof ref === 'string' && ref) nextSet.add(ref);
      }
    }
    if (nextSet.size === cascadeActiveTargets.size) {
      let same = true;
      for (const ref of nextSet) {
        if (!cascadeActiveTargets.has(ref)) {
          same = false;
          break;
        }
      }
      if (same) return;
    }
    cascadeActiveTargets = nextSet;
    const activeLabels = labelGroup.visible
      ? [...anatomicalLabels, ...dynamicLabels, ...transientLabels]
      : [...dynamicLabels, ...transientLabels];
    syncHighlightClasses(activeLabels);
    requestRender();
  }

  function update(timestamp) {
    const staticVisible = labelGroup.visible;
    const anyVisible = staticVisible || dynamicLabels.length > 0 || transientLabels.length > 0;
    const groupVisibilityChanged = anyVisible !== lastGroupVisible;
    if (groupVisibilityChanged) {
      labelText.hidden = !anyVisible;
      labelLeaders.style.display = anyVisible ? '' : 'none';
      lastGroupVisible = anyVisible;
    }
    if (!anyVisible) {
      if (
        groupVisibilityChanged
        || lastLayoutState !== null
        || labelPlacements.length > 0
        || anatomicalLabels.some((label) => label.lastVisible)
      ) {
        lastLayoutState = null;
        labelPlacements = [];
        labelPlacementsById = new Map();
        layoutDomDirty = true;
        for (const label of [...anatomicalLabels, ...dynamicLabels, ...transientLabels]) {
          hideLabelVisuals(label);
        }
        labelRenderer.domElement.classList.remove('has-label-highlight');
      }
      if (labelLayoutTimer !== null) {
        clearTimeout(labelLayoutTimer);
        labelLayoutTimer = null;
      }
      return;
    }
    if (!staticVisible) {
      for (const label of anatomicalLabels) hideLabelVisuals(label);
    }
    const activeLabels = staticVisible
      ? [...anatomicalLabels, ...dynamicLabels, ...transientLabels]
      : [...dynamicLabels, ...transientLabels];
    const { width, height } = labelViewport;
    const highlightedId = getHighlightedInspectableId();
    const highlightedHemi = getHighlightedHemi();
    const layoutHighlightId = getHoveredLabelId() ? (lastLayoutState?.highlightedId ?? null) : highlightedId;
    const layoutHighlightHemi = getHoveredLabelId() ? (lastLayoutState?.highlightedHemi ?? null) : highlightedHemi;
    const brain = getBrainState();
    if (!layoutDomDirty && layoutStaticInputsMatch(lastLayoutState, width, height, brain, layoutHighlightId, layoutHighlightHemi)) {
      syncHighlightClasses(activeLabels);
      return;
    }
    const emphasizedOwners = new Set(
      labelSelection.emphasized.map((ref) => splitEntityHemiRef(ref).entityId),
    );
    const projected = activeLabels.map((label) => {
      label.anchor.getWorldPosition(label.world);
      label.screen.copy(label.world).project(camera);
      const roots = getOwnerObjects(label);
      const visible = roots.length > 0;
      const textHidden = !visible;
      if (label.lastTextHidden !== textHidden) {
        label.text.hidden = textHidden;
        label.lastTextHidden = textHidden;
      }
      const priority = label.isDynamic
        ? (label.priority ?? 4)
        : (labelSelection.selected === label.owner || layoutHighlightId === (label.inspectable ?? label.owner)
          ? 3
          : emphasizedOwners.has(label.owner) ? 2 : 0);
      let measured = labelSizesByDiv.get(label.div);
      if (!measured || !(measured.width > 0 && measured.height > 0)) {
        if (!label.measuredFallback) {
          label.measuredFallback = true;
          measured = { width: label.div.offsetWidth, height: label.div.offsetHeight };
          if (measured.width > 0 && measured.height > 0) labelSizesByDiv.set(label.div, measured);
        } else {
          measured = { width: 0, height: 0 };
        }
      }
      return {
        id: label.id,
        x: (label.screen.x + 1) * width / 2,
        y: (1 - label.screen.y) * height / 2,
        z: label.screen.z,
        depth: -scratchView.copy(label.world).applyMatrix4(camera.matrixWorldInverse).z,
        width: measured.width,
        height: measured.height,
        priority,
        visible,
        roots,
      };
    });
    const inputsMatch = layoutInputsMatch(lastLayoutState, width, height, brain, layoutHighlightId, layoutHighlightHemi, projected);
    if (!inputsMatch) {
      layoutDomDirty = true;
      if (timestamp - labelLayoutAt >= 50) {
        const started = performance.now();
        const opaque = [];
        scene.traverse((o) => {
          if (o.isMesh && objectIsRendered(o) && !o.material.isShaderMaterial && o.material.opacity >= 0.95) opaque.push(o);
        });
        for (let i = 0; i < projected.length; i++) {
          const item = projected[i];
          const label = activeLabels[i];
          if (!item.visible || item.depth <= 0 || Math.abs(item.z) > 1) continue;
          labelRaycaster.setFromCamera(label.screen, camera);
          const distance = camera.position.distanceTo(label.world);
          item.occluded = label.isDynamic
            ? false
            : labelRaycaster.intersectObjects(opaque.filter((o) => !item.roots.includes(o)), false)
              .some((hit) => hit.distance < distance - 0.5
                && !(hit.object.material.clippingPlanes ?? []).some((plane) => plane.distanceToPoint(hit.point) < 0));
        }
        const catalog = getAnatomyCatalog();
        const focus = [
          labelSelection.selected,
          ...labelSelection.emphasized.map((ref) => splitEntityHemiRef(ref).entityId),
        ].filter((id) => id && id !== 'layer.labels' && id !== 'layer.cortex');
        const focusRoots = focus.flatMap((id) => (catalog?.entitiesById[id] ? getFocusObjects(catalog.entitiesById[id]) : []));
        const obstacles = projectLabelBounds(focusRoots.length ? focusRoots : projected.flatMap((l) => l.roots));
        labelPlacements = layoutLabels({ labels: projected, width, height, obstacles, previous: labelPlacements });
        labelPlacementsById = new Map(labelPlacements.map((p) => [p.id, p]));
        lastLayoutState = snapshotLayoutInputs(width, height, brain, layoutHighlightId, layoutHighlightHemi, projected);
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
    } else if (!layoutDomDirty) {
      syncHighlightClasses(activeLabels);
      return;
    }
    for (let i = 0; i < activeLabels.length; i++) {
      const label = activeLabels[i];
      const point = projected[i];
      const placement = labelPlacementsById.get(label.id);
      const visible = Boolean(
        placement && point.visible && point.depth > 0 && Math.abs(point.z) <= 1
        && point.x >= 0 && point.x <= width && point.y >= 0 && point.y <= height
        && placement.x + placement.width <= width && placement.y + placement.height <= height,
      );
      if (label.lastVisible !== visible) {
        label.div.style.visibility = visible ? 'visible' : 'hidden';
        label.div.style.pointerEvents = visible ? 'auto' : 'none';
        label.line.style.display = visible ? '' : 'none';
        label.dot.style.display = visible ? '' : 'none';
        label.lastVisible = visible;
      }
      if (!visible) continue;
      const dx = placement.x + placement.width / 2 - point.x;
      const dy = placement.y + placement.height / 2 - point.y;
      label.div.style.translate = `${dx}px ${dy}px`;
      label.line.setAttribute('x1', point.x);
      label.line.setAttribute('y1', point.y);
      label.line.setAttribute('x2', Math.max(placement.x, Math.min(placement.x + placement.width, point.x)));
      label.line.setAttribute('y2', Math.max(placement.y, Math.min(placement.y + placement.height, point.y)));
      label.dot.setAttribute('cx', point.x);
      label.dot.setAttribute('cy', point.y);
    }
    syncHighlightClasses(activeLabels);
    layoutDomDirty = false;
  }

  return {
    group: labelGroup,
    renderer: labelRenderer,
    setDynamicLabels,
    setTransientLabels,
    setCascadeActiveTargets,
    setSelection(value) { labelSelection = value; },
    bumpGeometryRevision() { labelGeometryRevision++; },
    refreshHighlights() {
      const activeLabels = labelGroup.visible
        ? [...anatomicalLabels, ...dynamicLabels, ...transientLabels]
        : [...dynamicLabels, ...transientLabels];
      syncHighlightClasses(activeLabels);
    },
    setSize(width, height) {
      labelRenderer.setSize(width, height);
      labelViewport = { width, height };
    },
    render() {
      if (!labelGroup.visible && dynamicLabels.length === 0 && transientLabels.length === 0) return;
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
