function isPrimitiveObject(object) {
  return Boolean(object && (object.isMesh || object.isLineSegments || object.isLine || object.isPoints));
}

function minPrimitiveVertexCount(object) {
  if (object?.isPoints) return 1;
  if (object?.isLineSegments || object?.isLine) return 2;
  return 3;
}

function materialIsRendered(material) {
  if (!material || material.visible === false) return false;
  if (material.uniforms?.uOpacity) return material.uniforms.uOpacity.value > 0.01;
  return material.opacity === undefined || material.opacity > 0.01;
}

function effectiveDrawRange(object) {
  const geometry = object?.geometry;
  const index = geometry?.index;
  const position = geometry?.attributes?.position;
  const available = index ? index.count : (position?.count ?? 0);
  const start = Math.max(0, geometry?.drawRange?.start ?? 0);
  const rawCount = geometry?.drawRange?.count ?? available;
  const count = Math.min(Math.max(0, available - start), Math.max(0, rawCount));
  return {
    start,
    count,
    minVertices: minPrimitiveVertexCount(object),
  };
}

function groupOverlapCount(group, rangeStart, rangeEnd) {
  const gStart = Math.max(0, group?.start ?? 0);
  const gCount = Math.max(0, group?.count ?? 0);
  const gEnd = gStart + gCount;
  const overlapStart = Math.max(rangeStart, gStart);
  const overlapEnd = Math.min(rangeEnd, gEnd);
  return Math.max(0, overlapEnd - overlapStart);
}

export function hasDrawableGeometry(object) {
  if (!object || !isPrimitiveObject(object)) return true;
  const geometry = object.geometry;
  if (!geometry) return true;
  const { start, count, minVertices } = effectiveDrawRange(object);
  if (count < minVertices) return false;
  if (Array.isArray(object.material) && geometry.groups?.length > 0) {
    const rangeEnd = start + count;
    return geometry.groups.some(
      (group) => groupOverlapCount(group, start, rangeEnd) >= minVertices,
    );
  }
  return true;
}

export function objectIsRendered(object, { root = null } = {}) {
  if (!object) return false;
  for (let current = object; current; current = current.parent) {
    if (!current.visible) return false;
    if (root && current === root) break;
  }
  if (!hasDrawableGeometry(object)) return false;
  if (isPrimitiveObject(object) && Array.isArray(object.material) && object.geometry?.groups?.length > 0) {
    const { start, count, minVertices } = effectiveDrawRange(object);
    const rangeEnd = start + count;
    return object.geometry.groups.some((group) => (
      groupOverlapCount(group, start, rangeEnd) >= minVertices
      && materialIsRendered(object.material[group.materialIndex])
    ));
  }
  const materials = Array.isArray(object.material) ? object.material : [object.material];
  const active = materials.filter(Boolean);
  if (!active.length) return true;
  return active.some(materialIsRendered);
}

export function isHemisphereVisible(hemiState, entityHemi, hemi) {
  if (hemi !== 'L' && hemi !== 'R') return false;
  return Boolean(hemiState?.[hemi] && (entityHemi?.[hemi] ?? true));
}

export function hasActiveHemisphere(hemiState, entityHemi) {
  return isHemisphereVisible(hemiState, entityHemi, 'L')
    || isHemisphereVisible(hemiState, entityHemi, 'R');
}

function defaultIsOptionalRegion(reg) {
  return reg?.catalogStatus === 'atlas-available';
}

export function createVisibilityRegistry({
  scene = null,
  layers = {},
  regionsById = {},
  regionMetadataById = {},
  regionHemi = {},
  tractsById = {},
  tractHemi = {},
  orLines = {},
  orCaps = {},
  swmLines = {},
  swmContextLines = {},
  landmarkMarkersById = {},
  getMarkerObjectsById = () => ({}),
  hemiState,
  lessonAllows = () => true,
  isHighlightFibreFilterActive = () => false,
  isRegionMeshLoading = () => false,
  isOptionalRegion = defaultIsOptionalRegion,
  touchOptionalRegion = () => {},
  markTractImpulsesDirty = () => {},
  syncBrainClipPlanes = () => {},
  syncMarkerSurfaceState = () => {},
  rebuildVisualOverlayMeshes = () => {},
  bumpLabelGeometryRevision = () => {},
  requestRender = () => {},
} = {}) {
  function layerGroup(id) {
    return layers[id] || null;
  }

  function resolveEntityObjects(entity) {
    const binding = entity?.renderer;
    if (!binding) return [];
    const { kind, id } = binding;
    if (kind === 'layer') return [layerGroup(id)].filter(Boolean);
    if (kind === 'region') return [regionsById[id]].filter(Boolean);
    if (kind === 'tract') return tractsById[id]?.group ? [tractsById[id].group] : [];
    return [];
  }

  function isRendered(object) {
    return objectIsRendered(object, { root: scene });
  }

  function hasRenderedPrimitiveDescendant(object) {
    if (!object || !object.visible) return false;
    if (isPrimitiveObject(object)) return isRendered(object);
    for (const child of object.children ?? []) {
      if (hasRenderedPrimitiveDescendant(child)) return true;
    }
    return false;
  }

  function isDrawableLabelOwner(object) {
    if (!object || !isRendered(object)) return false;
    if (isPrimitiveObject(object)) return true;
    return hasRenderedPrimitiveDescendant(object);
  }

  function regionHasActiveHemi(id) {
    return hasActiveHemisphere(hemiState, regionHemi[id]);
  }

  function regionIsEffectivelyVisible(id) {
    return Boolean(lessonAllows('region', id) && regionHasActiveHemi(id));
  }

  function getLabelOwnerObjects(label, catalog) {
    if (!label) return [];
    const markers = getMarkerObjectsById();
    if (label.markerId) return [markers[label.markerId]].filter((o) => o && isDrawableLabelOwner(o));
    const inspectable = label.inspectable ? catalog?.inspectablesById?.[label.inspectable] : null;
    if (inspectable?.renderer?.kind === 'landmark') {
      return [landmarkMarkersById[inspectable.renderer.id]].filter((o) => o && isDrawableLabelOwner(o));
    }
    const entityId = inspectable?.entity ?? label.owner;
    const entity = catalog?.entitiesById?.[entityId];
    if (!entity) return [];
    const allowHemi = (h) => !label.hemi || h === label.hemi;
    if (entity.renderer.id === 'or') {
      return ['L', 'R'].filter(allowHemi).map((h) => orLines[h]).filter((o) => o && isDrawableLabelOwner(o));
    }
    if (entity.renderer.id === 'swm') {
      return ['L', 'R'].filter(allowHemi).map((h) => swmLines[h]).filter((o) => o && isDrawableLabelOwner(o));
    }
    if (entity.renderer.id === 'anterior') {
      const anterior = layerGroup('anterior');
      return anterior && isDrawableLabelOwner(anterior) ? [anterior] : [];
    }
    if (entity.renderer.kind === 'tract') {
      return ['L', 'R']
        .filter(allowHemi)
        .map((h) => tractsById[entity.renderer.id]?.lines?.[h])
        .filter((o) => o && isDrawableLabelOwner(o));
    }
    return (regionsById[entity.renderer.id]?.children ?? [])
      .filter((o) => o.isMesh && allowHemi(o.userData?.hemi) && isDrawableLabelOwner(o));
  }

  function getInspectableObjects(target, catalog) {
    if (!target?.renderer) return [];
    if (target.renderer.kind === 'landmark') {
      return [landmarkMarkersById[target.renderer.id]].filter(Boolean);
    }
    const owner = catalog?.entitiesById?.[target.entity ?? target.id];
    return owner ? resolveEntityObjects(owner) : [];
  }

  function getInspectableGeometryIds(catalog) {
    if (!catalog) return [];
    const extraRegions = (catalog.entityIds ?? []).filter((id) => (
      !Object.hasOwn(catalog.inspectablesById, id)
      && catalog.entitiesById[id]?.type === 'region'
    ));
    return [...catalog.inspectableIds, ...extraRegions].filter((id) => {
      const target = Object.hasOwn(catalog.inspectablesById, id)
        ? catalog.inspectablesById[id]
        : catalog.entitiesById[id];
      const binding = target?.renderer;
      if (!binding) return false;
      if (binding.kind === 'landmark') return Boolean(landmarkMarkersById[binding.id]);
      if (binding.kind === 'region') {
        const group = regionsById[binding.id];
        const meta = regionMetadataById[binding.id];
        if (!group || !meta?.meshes) return false;
        return Object.keys(meta.meshes).every((hemi) => (
          group.children.some((mesh) => mesh.isMesh && mesh.userData?.hemi === hemi)
        ));
      }
      const lines = binding.kind === 'tract' ? tractsById[binding.id]?.lines
        : binding.id === 'or' ? orLines : binding.id === 'swm' ? swmLines : null;
      return Boolean(lines?.L && lines?.R);
    });
  }

  function applyRegionMesh(id) {
    const grp = regionsById[id];
    const rh = regionHemi[id] || { L: true, R: true };
    if (!grp) return;
    const nextVisible = lessonAllows('region', id);
    grp.visible = nextVisible;
    grp.traverse((node) => {
      const h = node.userData?.hemi;
      if (node.isMesh && (h === 'L' || h === 'R')) {
        node.visible = isHemisphereVisible(hemiState, rh, h);
      }
    });
    if (nextVisible && regionHasActiveHemi(id) && isOptionalRegion(regionMetadataById[id])) {
      const hasAny = grp.children.some((c) => c.isMesh)
        || isRegionMeshLoading(id, 'L')
        || isRegionMeshLoading(id, 'R');
      if (hasAny) touchOptionalRegion(id);
    }
    requestRender();
  }

  function applyTractMesh(id) {
    const t = tractsById[id];
    const th = tractHemi[id] || { L: true, R: true };
    if (!t) return;
    const nextGroupVisible = lessonAllows('tract', id);
    const highlightActive = isHighlightFibreFilterActive();
    let changed = t.group.visible !== nextGroupVisible;
    t.group.visible = nextGroupVisible;
    for (const h of ['L', 'R']) {
      const vis = isHemisphereVisible(hemiState, th, h);
      if (t.lines[h] && t.lines[h].visible !== vis) {
        t.lines[h].visible = vis;
        changed = true;
      }
      if (t.caps?.[h] && t.caps[h].visible !== vis) {
        t.caps[h].visible = vis;
      }
      if (t.contextLines?.[h]) {
        const ctxVis = vis && highlightActive && (t.contextLines[h].geometry?.drawRange?.count ?? 0) > 0;
        if (t.contextLines[h].visible !== ctxVis) t.contextLines[h].visible = ctxVis;
      }
    }
    if (changed) markTractImpulsesDirty();
    requestRender();
  }

  function applyHemi() {
    for (const id in regionsById) applyRegionMesh(id);
    for (const id in tractsById) applyTractMesh(id);
    const highlightActive = isHighlightFibreFilterActive();
    for (const h of ['L', 'R']) {
      const orVisible = lessonAllows('layer', 'or') && Boolean(hemiState?.[h]);
      const swmVisible = lessonAllows('layer', 'swm') && Boolean(hemiState?.[h]);
      if (orLines[h]) orLines[h].visible = orVisible;
      if (orCaps[h]) orCaps[h].visible = orVisible;
      if (swmLines[h]) swmLines[h].visible = swmVisible;
      if (swmContextLines[h]) {
        swmContextLines[h].visible = swmVisible
          && highlightActive
          && (swmContextLines[h].geometry?.drawRange?.count ?? 0) > 0;
      }
    }
    syncBrainClipPlanes();
    syncMarkerSurfaceState();
    rebuildVisualOverlayMeshes();
    bumpLabelGeometryRevision();
  }

  return {
    layerGroup,
    resolveEntityObjects,
    objectIsRendered: isRendered,
    regionHasActiveHemi,
    regionIsEffectivelyVisible,
    getLabelOwnerObjects,
    getInspectableObjects,
    getInspectableGeometryIds,
    applyRegionMesh,
    applyTractMesh,
    applyHemi,
  };
}
