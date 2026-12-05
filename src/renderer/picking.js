import * as THREE from 'three';
import {
  anatomyPointerNdc,
  anatomyTapIntent,
  nearestAnatomyHit,
} from '../ui/anatomy-inspector.js';
import { getCachedGeometryBounds } from './labels.js';

export function createAnatomyPicker({
  domElement,
  scene,
  camera,
  boundsCache,
  objectIsRendered,
  isSuspended,
  getInspectableObjects,
  getInspectableGeometryIds,
  setMaterialFactor,
  requestRender,
}) {
  const raycaster = new THREE.Raycaster();
  raycaster.params.Line.threshold = 5;
  raycaster.params.Points.threshold = 6;
  const pickWorldBox = new THREE.Box3();
  const pickTempBox = new THREE.Box3();

  let anatomyCatalog = null;
  let anatomyIntentHandler = null;
  let anatomyGeometryChanged = () => {};
  let highlightedInspectableId = null;
  let hoveredInspectableId = null;
  let pointerStart = null;
  let hoverFrame = null;
  let hoverPosition = null;

  function cancelHover() {
    if (hoverFrame !== null) cancelAnimationFrame(hoverFrame);
    hoverFrame = null;
    hoverPosition = null;
  }

  function rootIntersectsPickRay(root, ray, padding) {
    pickWorldBox.makeEmpty();
    root.traverse((object) => {
      if ((!object.isMesh && !object.isLineSegments && !object.isPoints) || !objectIsRendered(object)) return;
      const bounds = getCachedGeometryBounds(object.geometry, boundsCache);
      if (!bounds) return;
      pickTempBox.copy(bounds).applyMatrix4(object.matrixWorld);
      pickWorldBox.union(pickTempBox);
    });
    if (pickWorldBox.isEmpty()) return false;
    if (padding > 0) pickWorldBox.expandByScalar(padding);
    return ray.intersectsBox(pickWorldBox);
  }

  function pickAt(clientX, clientY) {
    if (!anatomyCatalog) return null;
    const rect = domElement.getBoundingClientRect();
    if (!(rect.width > 0 && rect.height > 0)) return null;
    const ndc = anatomyPointerNdc({ clientX, clientY, rect });
    scene.updateMatrixWorld();
    camera.updateMatrixWorld();
    raycaster.setFromCamera(ndc, camera);
    const hits = [];
    for (const id of anatomyCatalog.inspectableIds) {
      const inspectable = anatomyCatalog.inspectablesById[id];
      const padding = inspectable.renderer.kind === 'region' || inspectable.renderer.kind === 'landmark'
        ? 0
        : Math.max(raycaster.params.Line.threshold, raycaster.params.Points.threshold);
      let nearest = Infinity;
      for (const root of getInspectableObjects(inspectable, anatomyCatalog)) {
        if (!objectIsRendered(root)) continue;
        if (!rootIntersectsPickRay(root, raycaster.ray, padding)) continue;
        const intersection = raycaster.intersectObject(root, true)
          .find(({ object }) => objectIsRendered(object));
        if (intersection) nearest = Math.min(nearest, intersection.distance);
      }
      if (Number.isFinite(nearest)) hits.push({ id, distance: nearest });
    }
    return nearestAnatomyHit(hits);
  }

  function emitIntent(intent) {
    if (anatomyIntentHandler) anatomyIntentHandler(Object.freeze({ ...intent }));
  }

  function updateHover(clientX, clientY) {
    const id = pickAt(clientX, clientY)?.id ?? null;
    domElement.style.cursor = id ? 'pointer' : '';
    if (id === hoveredInspectableId) return;
    if (hoveredInspectableId) emitIntent({ type: 'clear', input: 'pointer' });
    hoveredInspectableId = id;
    if (id) emitIntent({ type: 'preview', id, input: 'pointer' });
  }

  domElement.addEventListener('pointermove', (event) => {
    if (event.pointerType !== 'mouse' || event.buttons !== 0 || isSuspended()) {
      cancelHover();
      return;
    }
    hoverPosition = { x: event.clientX, y: event.clientY };
    if (hoverFrame !== null) return;
    hoverFrame = requestAnimationFrame(() => {
      const { x, y } = hoverPosition;
      hoverFrame = null;
      hoverPosition = null;
      updateHover(x, y);
    });
  });

  domElement.addEventListener('pointerleave', (event) => {
    if (event.pointerType !== 'mouse') return;
    cancelHover();
    domElement.style.cursor = '';
    hoveredInspectableId = null;
    emitIntent({ type: 'clear', input: 'pointer' });
  });

  domElement.addEventListener('pointerdown', (event) => {
    cancelHover();
    if (!event.isPrimary || event.button !== 0) return;
    pointerStart = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
  });

  domElement.addEventListener('pointercancel', () => {
    cancelHover();
    pointerStart = null;
  });

  domElement.addEventListener('pointerup', (event) => {
    const start = pointerStart;
    pointerStart = null;
    if (!start || start.pointerId !== event.pointerId || !event.isPrimary || event.button !== 0) return;
    if (!anatomyTapIntent({
      startX: start.x,
      startY: start.y,
      endX: event.clientX,
      endY: event.clientY,
    })) return;
    const hit = pickAt(event.clientX, event.clientY);
    if (!hit) {
      emitIntent({ type: 'reset' });
      return;
    }
    if (event.pointerType === 'touch') emitIntent({ type: 'touch', id: hit.id });
    else emitIntent({ type: 'activate', id: hit.id, input: 'pointer' });
  });

  function setHighlight(id) {
    if (id !== null && !anatomyCatalog?.inspectablesById?.[id]) {
      throw new RangeError(`unknown inspectable highlight: ${id}`);
    }
    if (highlightedInspectableId === id) return;
    const apply = (inspectableId, active) => {
      if (!inspectableId) return;
      const inspectable = anatomyCatalog.inspectablesById[inspectableId];
      for (const object of getInspectableObjects(inspectable, anatomyCatalog)) {
        setMaterialFactor(object, 'inspection', active ? 3.2 : 1);
        if (inspectable.renderer.kind === 'landmark') {
          const materials = Array.isArray(object.material) ? object.material : [object.material];
          for (const material of materials.filter(Boolean)) {
            material.color?.setHex(active ? 0x43dccb : material.userData.inspectionBaseColor);
          }
        }
      }
    };
    apply(highlightedInspectableId, false);
    highlightedInspectableId = id;
    apply(highlightedInspectableId, true);
    requestRender();
  }

  function configure(catalog) {
    cancelHover();
    setHighlight(null);
    anatomyCatalog = catalog;
    anatomyIntentHandler = null;
    anatomyGeometryChanged = () => {};
    hoveredInspectableId = null;
    domElement.style.cursor = '';
  }

  return {
    get catalog() { return anatomyCatalog; },
    get highlightedId() { return highlightedInspectableId; },
    configure,
    cancelHover,
    setHighlight,
    pickAt,
    getGeometryIds() { return getInspectableGeometryIds(anatomyCatalog); },
    setIntentHandler(handler) {
      if (handler !== null && typeof handler !== 'function') {
        throw new TypeError('Anatomy intent handler must be a function or null');
      }
      cancelHover();
      anatomyIntentHandler = handler;
    },
    setGeometryHandler(handler) {
      if (handler !== null && typeof handler !== 'function') {
        throw new TypeError('Anatomy geometry handler must be a function or null');
      }
      anatomyGeometryChanged = handler ?? (() => {});
    },
    notifyGeometryChanged() {
      anatomyGeometryChanged();
    },
    diagnostics: {
      get candidateIds() { return Object.freeze([...(anatomyCatalog?.inspectableIds ?? [])]); },
      get highlightedId() { return highlightedInspectableId; },
      pickAt(clientX, clientY) { return pickAt(clientX, clientY); },
    },
  };
}
