import * as THREE from 'three';
import { rawStartIsEndpointA } from '../activity/association-impulses.js';
import {
  createContourDistanceProfile,
  createContourDistanceProfileFromFlat,
} from '../activity/physical-contour-travel.js';
import { createSwmVibration } from '../activity/swm-vibration.js';

export function writeFlatFibrePoint(coords, fibreIndex, np, t, target, offset) {
  const clamped = Math.max(0, Math.min(1, t)) * (np - 1);
  const i = Math.min(np - 2, Math.floor(clamped));
  const f = clamped - i;
  const a = (fibreIndex * np + i) * 3;
  const b = a + 3;
  target[offset] = coords[a] + (coords[b] - coords[a]) * f;
  target[offset + 1] = coords[a + 1] + (coords[b + 1] - coords[a + 1]) * f;
  target[offset + 2] = coords[a + 2] + (coords[b + 2] - coords[a + 2]) * f;
}

/**
 * Collect unique geometries, materials, and explicitly passed textures across
 * one or more Object3D subtrees and extra resource collections, then dispose
 * each unique resource exactly once. Material textures (such as shared
 * spriteTexture maps) are never traversed or disposed implicitly.
 */
export function disposeCollectedResources(
  objects = [],
  { skipMaterials = null, extraGeometries = null, extraMaterials = null, extraTextures = null } = {},
) {
  const geometries = new Set();
  const materials = new Set();
  const textures = new Set();

  const addMaterial = (mat) => {
    if (mat && (!skipMaterials || !skipMaterials.has(mat))) {
      materials.add(mat);
    }
  };

  const visit = (node) => {
    if (!node) return;
    if (node.geometry) geometries.add(node.geometry);
    if (node.material) {
      const list = Array.isArray(node.material) ? node.material : [node.material];
      for (const mat of list) {
        addMaterial(mat);
      }
    }
  };

  if (objects) {
    for (const object of objects) {
      if (!object) continue;
      if (typeof object.traverse === 'function') object.traverse(visit);
      else visit(object);
    }
  }

  if (extraGeometries) {
    for (const geometry of extraGeometries) {
      if (geometry) geometries.add(geometry);
    }
  }
  if (extraMaterials) {
    for (const material of extraMaterials) {
      addMaterial(material);
    }
  }
  if (extraTextures) {
    for (const texture of extraTextures) {
      if (texture) textures.add(texture);
    }
  }

  for (const geometry of geometries) {
    if (typeof geometry.dispose === 'function') geometry.dispose();
  }
  for (const material of materials) {
    if (typeof material.dispose === 'function') material.dispose();
  }
  for (const texture of textures) {
    if (typeof texture.dispose === 'function') texture.dispose();
  }
}

/**
 * Collect unique geometries and materials inside an Object3D subtree and dispose
 * each once. Textures (such as shared spriteTexture maps) are never disposed.
 */
export function disposeObject3DResources(object, { skipMaterials = null } = {}) {
  if (!object) return;
  disposeCollectedResources([object], { skipMaterials });
}

function detachChildren(group) {
  if (!group) return [];
  const children = [...group.children];
  for (const child of children) {
    group.remove(child);
  }
  return children;
}

function removeAndDisposeChildren(group, options) {
  const children = detachChildren(group);
  if (children.length) {
    disposeCollectedResources(children, options);
  }
}

export function prepareOrLayerObjects({
  n,
  np,
  coords,
  orCapBaseSize = 2.5,
  spriteTexture,
  renderOrder,
  hemiState,
}) {
  const fib = { L: [], R: [] };
  const profiles = [];
  const lines = { L: null, R: null };
  const caps = { L: null, R: null };
  const SPLINE_N = 128;
  const linePos = {
    L: new Float32Array(n * SPLINE_N * 2 * 3),
    R: new Float32Array(n * SPLINE_N * 2 * 3),
  };
  const capPos = {
    L: new Float32Array(n * 2 * 3),
    R: new Float32Array(n * 2 * 3),
  };
  let lineOff = 0;
  let capOff = 0;
  const raw = Array.from({ length: np }, () => new THREE.Vector3());
  for (let f = 0; f < n; f++) {
    const base = f * np * 3;
    const forward = coords[base + 1] >= coords[base + (np - 1) * 3 + 1];
    for (let p = 0; p < np; p++) {
      const idx = forward ? p : (np - 1 - p);
      const o = base + idx * 3;
      raw[p].set(coords[o], coords[o + 1], coords[o + 2]);
    }
    const L = new THREE.CatmullRomCurve3(raw, false, 'centripetal').getSpacedPoints(SPLINE_N);
    // Documented legacy exception: right optic radiation is mirrored across x = 0.
    const R = L.map((v) => new THREE.Vector3(-v.x, v.y, v.z));
    profiles.push([L, createContourDistanceProfile(L)]);
    profiles.push([R, createContourDistanceProfile(R)]);
    fib.L.push(L);
    fib.R.push(R);
    for (let i = 0; i < L.length - 1; i++) {
      const aL = L[i];
      const bL = L[i + 1];
      linePos.L[lineOff] = aL.x; linePos.L[lineOff + 1] = aL.y; linePos.L[lineOff + 2] = aL.z;
      linePos.L[lineOff + 3] = bL.x; linePos.L[lineOff + 4] = bL.y; linePos.L[lineOff + 5] = bL.z;
      linePos.R[lineOff] = -aL.x; linePos.R[lineOff + 1] = aL.y; linePos.R[lineOff + 2] = aL.z;
      linePos.R[lineOff + 3] = -bL.x; linePos.R[lineOff + 4] = bL.y; linePos.R[lineOff + 5] = bL.z;
      lineOff += 6;
    }
    const lgnL = L[0];
    const v1L = L[L.length - 1];
    capPos.L[capOff] = lgnL.x; capPos.L[capOff + 1] = lgnL.y; capPos.L[capOff + 2] = lgnL.z;
    capPos.L[capOff + 3] = v1L.x; capPos.L[capOff + 4] = v1L.y; capPos.L[capOff + 5] = v1L.z;
    capPos.R[capOff] = -lgnL.x; capPos.R[capOff + 1] = lgnL.y; capPos.R[capOff + 2] = lgnL.z;
    capPos.R[capOff + 3] = -v1L.x; capPos.R[capOff + 4] = v1L.y; capPos.R[capOff + 5] = v1L.z;
    capOff += 6;
  }

  const allocatedGeometries = new Set();
  const allocatedMaterials = new Set();
  try {
    const lineMat = new THREE.LineBasicMaterial({
      color: 0xffb060,
      transparent: true,
      opacity: 0.07,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    allocatedMaterials.add(lineMat);
    const orCapMat = new THREE.PointsMaterial({
      color: 0xffd373,
      size: orCapBaseSize,
      sizeAttenuation: false,
      map: spriteTexture,
      transparent: true,
      opacity: 0.5,
      depthWrite: false,
    });
    allocatedMaterials.add(orCapMat);
    for (const h of ['L', 'R']) {
      const hemiLineMat = h === 'L' ? lineMat : lineMat.clone();
      allocatedMaterials.add(hemiLineMat);
      const hemiCapMat = h === 'L' ? orCapMat : orCapMat.clone();
      allocatedMaterials.add(hemiCapMat);
      const lg = new THREE.BufferGeometry();
      allocatedGeometries.add(lg);
      lg.setAttribute('position', new THREE.BufferAttribute(linePos[h], 3));
      const hemiLines = new THREE.LineSegments(lg, hemiLineMat);
      hemiLines.visible = Boolean(hemiState[h]);
      hemiLines.renderOrder = renderOrder.OR_LINES;
      hemiLines.userData = { hemi: h };
      lines[h] = hemiLines;

      const cg = new THREE.BufferGeometry();
      allocatedGeometries.add(cg);
      cg.setAttribute('position', new THREE.BufferAttribute(capPos[h], 3));
      const hemiCaps = new THREE.Points(cg, hemiCapMat);
      hemiCaps.visible = Boolean(hemiState[h]);
      hemiCaps.renderOrder = renderOrder.ENDPOINT_CAPS;
      hemiCaps.userData = { hemi: h, pickable: false };
      caps[h] = hemiCaps;
    }
    return { fib, profiles, lines, caps };
  } catch (error) {
    disposeCollectedResources([lines.L, lines.R, caps.L, caps.R], {
      extraGeometries: allocatedGeometries,
      extraMaterials: allocatedMaterials,
    });
    throw error;
  }
}

export function disposePreparedOrObjects(staged) {
  if (!staged) return;
  disposeCollectedResources([
    staged.lines?.L,
    staged.lines?.R,
    staged.caps?.L,
    staged.caps?.R,
  ]);
}

export function publishOrLayerObjects(staged, {
  fibreGroup,
  orLines,
  orCaps,
  opticRadiationProfiles,
}) {
  const replaced = [];
  for (const h of ['L', 'R']) {
    if (orLines[h]) {
      orLines[h].parent?.remove(orLines[h]);
      fibreGroup?.remove(orLines[h]);
      replaced.push(orLines[h]);
      orLines[h] = null;
    }
    if (orCaps[h]) {
      orCaps[h].parent?.remove(orCaps[h]);
      fibreGroup?.remove(orCaps[h]);
      replaced.push(orCaps[h]);
      orCaps[h] = null;
    }
  }
  if (replaced.length) {
    disposeCollectedResources(replaced);
  }
  for (const [polyline, profile] of staged.profiles) {
    opticRadiationProfiles.set(polyline, profile);
  }
  for (const h of ['L', 'R']) {
    fibreGroup.add(staged.lines[h]);
    orLines[h] = staged.lines[h];
    fibreGroup.add(staged.caps[h]);
    orCaps[h] = staged.caps[h];
  }
  return staged.fib;
}

export function rollbackOrLayerObjects(staged, {
  fibreGroup,
  orLines,
  orCaps,
} = {}) {
  const toDispose = [];
  for (const h of ['L', 'R']) {
    const stagedLine = staged?.lines?.[h];
    if (stagedLine) {
      stagedLine.parent?.remove(stagedLine);
      fibreGroup?.remove(stagedLine);
      toDispose.push(stagedLine);
    }
    if (
      orLines
      && ((stagedLine && orLines[h] === stagedLine)
        || (orLines[h] && fibreGroup && !fibreGroup.children.includes(orLines[h])))
    ) {
      orLines[h] = null;
    }

    const stagedCap = staged?.caps?.[h];
    if (stagedCap) {
      stagedCap.parent?.remove(stagedCap);
      fibreGroup?.remove(stagedCap);
      toDispose.push(stagedCap);
    }
    if (
      orCaps
      && ((stagedCap && orCaps[h] === stagedCap)
        || (orCaps[h] && fibreGroup && !fibreGroup.children.includes(orCaps[h])))
    ) {
      orCaps[h] = null;
    }
  }
  disposeCollectedResources(toDispose);
}

export function prepareTractLayerObjects({
  tracts,
  activity,
  tractsById,
  tractHemi,
  hemiState,
  tractCapBaseSize = 2.2,
  spriteTexture,
  renderOrder,
}) {
  if (!activity || !Array.isArray(activity.tracts)) {
    throw new Error('tract activity manifest is invalid: missing tracts array');
  }
  if (!Array.isArray(tracts)) {
    throw new Error('tract geometry payload is invalid: missing tracts array');
  }
  if (!tractsById || typeof tractsById !== 'object') {
    throw new Error('tractsById map is required');
  }

  const activityById = new Map();
  for (const item of activity.tracts) {
    if (!item || typeof item.id !== 'string') {
      throw new Error('tract activity manifest contains an entry without a valid id');
    }
    activityById.set(item.id, item);
  }

  for (const tr of tracts) {
    if (!tr || typeof tr.id !== 'string' || !Object.hasOwn(tractsById, tr.id) || !tractsById[tr.id]?.group) {
      throw new Error(`tract geometry references unknown tract id: ${String(tr?.id)}`);
    }
    for (const h of ['L', 'R']) {
      const hemi = tr[h];
      if (!hemi || !Number.isInteger(hemi.count) || !Number.isInteger(hemi.np) || !(hemi.coords instanceof Float32Array)) {
        throw new Error(`tract geometry entry ${tr.id}.${h} is malformed`);
      }
    }
  }

  const entries = [];
  const allocatedGeometries = new Set();
  const allocatedMaterials = new Set();
  try {
    for (const tr of tracts) {
      const baseColor = new THREE.Color(tr.color);
      const mat = new THREE.LineBasicMaterial({
        color: baseColor,
        transparent: true,
        opacity: 0.06,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      allocatedMaterials.add(mat);
      const capColor = baseColor.clone().multiplyScalar(1.3);
      capColor.r = Math.min(1, capColor.r);
      capColor.g = Math.min(1, capColor.g);
      capColor.b = Math.min(1, capColor.b);
      const capMat = new THREE.PointsMaterial({
        color: capColor,
        size: tractCapBaseSize,
        sizeAttenuation: false,
        map: spriteTexture,
        transparent: true,
        opacity: 0.6,
        depthWrite: false,
      });
      allocatedMaterials.add(capMat);
      const record = {
        id: tr.id,
        rgb: [baseColor.r, baseColor.g, baseColor.b],
        hemiData: { L: null, R: null },
        profiles: { L: [], R: [] },
        startIsA: [],
        lines: { L: null, R: null },
        contextLines: { L: null, R: null },
        caps: { L: null, R: null },
      };
      entries.push(record);
      const classifier = activityById.get(tr.id)?.endpointA?.classifier;
      for (const h of ['L', 'R']) {
        const hemiMat = h === 'L' ? mat : mat.clone();
        allocatedMaterials.add(hemiMat);
        const hemiCapMat = h === 'L' ? capMat : capMat.clone();
        allocatedMaterials.add(hemiCapMat);
        const { count, np, coords } = tr[h];
        record.hemiData[h] = { count, np, coords };
        for (let f = 0; f < count; f++) {
          const profile = createContourDistanceProfileFromFlat(coords, f * np * 3, np);
          record.profiles[h].push(profile);
          if (classifier) {
            record.startIsA.push([profile, rawStartIsEndpointA(profile, classifier)]);
          }
        }
        const maxIndices = count * Math.max(0, np - 1) * 2;
        const IndexArray = count * np > 65535 ? Uint32Array : Uint16Array;
        const capPos = new Float32Array(count * 2 * 3);
        const vis = Boolean(hemiState[h] && (tractHemi?.[tr.id]?.[h] ?? true));

        const g = new THREE.BufferGeometry();
        allocatedGeometries.add(g);
        g.setAttribute('position', new THREE.BufferAttribute(coords, 3));
        g.setIndex(new THREE.BufferAttribute(new IndexArray(maxIndices), 1).setUsage(THREE.DynamicDrawUsage));
        g.setDrawRange(0, 0);
        const lines = new THREE.LineSegments(g, hemiMat);
        lines.userData = { tractId: tr.id, hemi: h };
        lines.visible = vis;
        lines.renderOrder = renderOrder.TRACT_LINES;
        record.lines[h] = lines;

        const ctxGeo = new THREE.BufferGeometry();
        allocatedGeometries.add(ctxGeo);
        ctxGeo.setAttribute('position', g.attributes.position);
        ctxGeo.setIndex(new THREE.BufferAttribute(new IndexArray(maxIndices), 1).setUsage(THREE.DynamicDrawUsage));
        ctxGeo.setDrawRange(0, 0);
        const ctxMat = new THREE.LineBasicMaterial({
          color: baseColor,
          transparent: true,
          opacity: 0.06 * 0.14,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        });
        allocatedMaterials.add(ctxMat);
        const contextLines = new THREE.LineSegments(ctxGeo, ctxMat);
        contextLines.userData = { tractId: tr.id, hemi: h, pickable: false, isContextLines: true };
        contextLines.visible = false;
        contextLines.renderOrder = renderOrder.TRACT_LINES;
        record.contextLines[h] = contextLines;

        const cg = new THREE.BufferGeometry();
        allocatedGeometries.add(cg);
        cg.setAttribute('position', new THREE.BufferAttribute(capPos, 3).setUsage(THREE.DynamicDrawUsage));
        cg.setDrawRange(0, 0);
        const caps = new THREE.Points(cg, hemiCapMat);
        caps.userData = { tractId: tr.id, hemi: h, pickable: false };
        caps.visible = vis;
        caps.renderOrder = renderOrder.ENDPOINT_CAPS;
        record.caps[h] = caps;
      }
    }
    return { entries };
  } catch (error) {
    const stagedObjects = [];
    for (const record of entries) {
      for (const h of ['L', 'R']) {
        if (record.lines?.[h]) stagedObjects.push(record.lines[h]);
        if (record.contextLines?.[h]) stagedObjects.push(record.contextLines[h]);
        if (record.caps?.[h]) stagedObjects.push(record.caps[h]);
      }
    }
    disposeCollectedResources(stagedObjects, {
      extraGeometries: allocatedGeometries,
      extraMaterials: allocatedMaterials,
    });
    throw error;
  }
}

export function disposePreparedTractObjects(staged) {
  if (!staged?.entries) return;
  const toDispose = [];
  for (const record of staged.entries) {
    for (const h of ['L', 'R']) {
      if (record.lines?.[h]) toDispose.push(record.lines[h]);
      if (record.contextLines?.[h]) toDispose.push(record.contextLines[h]);
      if (record.caps?.[h]) toDispose.push(record.caps[h]);
    }
  }
  disposeCollectedResources(toDispose);
}

export function publishTractLayerObjects(staged, { tractsById, tractStartIsAByProfile }) {
  for (const record of staged.entries) {
    const entry = tractsById[record.id];
    removeAndDisposeChildren(entry.group);
    entry.rgb = record.rgb;
    entry.lines = {};
    entry.contextLines = {};
    entry.caps = {};
    for (const h of ['L', 'R']) {
      entry[h] = record.hemiData[h];
      if (!Array.isArray(entry.profiles[h])) entry.profiles[h] = [];
      entry.profiles[h].length = 0;
      entry.profiles[h].push(...record.profiles[h]);
      entry.group.add(record.lines[h]);
      entry.lines[h] = record.lines[h];
      entry.group.add(record.contextLines[h]);
      entry.contextLines[h] = record.contextLines[h];
      entry.group.add(record.caps[h]);
      entry.caps[h] = record.caps[h];
    }
    for (const [profile, isStartA] of record.startIsA) {
      tractStartIsAByProfile.set(profile, isStartA);
    }
  }
}

export function rollbackTractLayerObjects(staged, { tractsById } = {}) {
  if (!staged?.entries) return;
  const toDispose = [];
  for (const record of staged.entries) {
    const entry = tractsById && Object.hasOwn(tractsById, record.id) ? tractsById[record.id] : null;
    if (entry?.group) {
      toDispose.push(...detachChildren(entry.group));
    }
    for (const h of ['L', 'R']) {
      for (const obj of [record.lines?.[h], record.contextLines?.[h], record.caps?.[h]]) {
        if (!obj) continue;
        obj.parent?.remove(obj);
        entry?.group?.remove(obj);
        toDispose.push(obj);
      }
    }
    if (entry) {
      entry.lines = {};
      entry.contextLines = {};
      entry.caps = {};
      entry.profiles = { L: [], R: [] };
      entry.L = [];
      entry.R = [];
      entry.rgb = null;
    }
  }
  disposeCollectedResources(toDispose);
}

export function prepareSwmLayerObjects({
  decoded,
  maxSwm = 15000,
  swmTexContoursPerRow = 128,
  renderOrder,
  hemiState,
}) {
  const { n, np, coords, len: lens, lloc } = decoded;
  const stride = np * 3;
  const hemis = new Uint8Array(n); // 0 = L, 1 = R
  let countL = 0;
  let countR = 0;
  for (let idx = 0; idx < n; idx++) {
    let mx = 0;
    const base = idx * stride;
    for (let p = 0; p < np; p++) mx += coords[base + p * 3];
    if (mx / np >= 0) { hemis[idx] = 1; countR++; }
    else { countL++; }
  }
  const coordsL = new Float32Array(countL * stride);
  const coordsR = new Float32Array(countR * stride);
  const texWidth = swmTexContoursPerRow * np;
  const texHeight = Math.max(1, Math.ceil(n / swmTexContoursPerRow));
  const texData = new Float32Array(texWidth * texHeight * 4);
  const pointCount = Math.min(n, maxSwm);
  const homePositions = new Float32Array(pointCount * 3);
  const paramsArr = new Float32Array(pointCount * 4);
  const srcIdxArr = new Float32Array(pointCount);
  const dots = [];
  const sourceIndices = { L: [], R: [] };
  let writeL = 0;
  let writeR = 0;
  for (let idx = 0; idx < n; idx++) {
    const base = idx * stride;
    const isRight = hemis[idx] === 1;
    const h = isRight ? 'R' : 'L';
    sourceIndices[h].push(idx);
    if (isRight) {
      coordsR.set(coords.subarray(base, base + stride), writeR);
      writeR += stride;
    } else {
      coordsL.set(coords.subarray(base, base + stride), writeL);
      writeL += stride;
    }
    const row = Math.floor(idx / swmTexContoursPerRow);
    const colBase = (idx - row * swmTexContoursPerRow) * np;
    for (let p = 0; p < np; p++) {
      const so = base + p * 3;
      const to = (row * texWidth + colBase + p) * 4;
      texData[to] = coords[so];
      texData[to + 1] = coords[so + 1];
      texData[to + 2] = coords[so + 2];
      texData[to + 3] = 1;
    }
    const Lown = (lens && lens[idx]) || 25;
    const Ll = (lloc && lloc[idx]) || Lown;
    const vib = createSwmVibration({ ownLength: Lown, localMeanLength: Ll });
    dots.push({ hemi: h, sourceIndex: idx, ...vib });
    if (idx < maxSwm) {
      writeFlatFibrePoint(coords, idx, np, vib.home, homePositions, idx * 3);
      const po = idx * 4;
      paramsArr[po] = vib.home;
      paramsArr[po + 1] = vib.amplitude;
      paramsArr[po + 2] = vib.frequency;
      paramsArr[po + 3] = vib.phase;
      srcIdxArr[idx] = idx;
    }
  }

  const lines = { L: null, R: null };
  const contextLines = { L: null, R: null };
  const allocatedGeometries = new Set();
  const allocatedMaterials = new Set();
  const allocatedTextures = new Set();
  const swmData = {
    L: { count: countL, np, coords: coordsL },
    R: { count: countR, np, coords: coordsR },
  };
  try {
    const coordsTex = new THREE.DataTexture(texData, texWidth, texHeight, THREE.RGBAFormat, THREE.FloatType);
    allocatedTextures.add(coordsTex);
    coordsTex.minFilter = THREE.NearestFilter;
    coordsTex.magFilter = THREE.NearestFilter;
    coordsTex.generateMipmaps = false;
    coordsTex.needsUpdate = true;

    const grainMat = new THREE.LineBasicMaterial({
      color: 0x9a90c0,
      transparent: true,
      opacity: 0.08,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    allocatedMaterials.add(grainMat);
    for (const h of ['L', 'R']) {
      const { count, coords: hemiCoords } = swmData[h];
      const maxIndices = count * Math.max(0, np - 1) * 2;
      const IndexArray = count * np > 65535 ? Uint32Array : Uint16Array;

      const g = new THREE.BufferGeometry();
      allocatedGeometries.add(g);
      g.setAttribute('position', new THREE.BufferAttribute(hemiCoords, 3));
      g.setIndex(new THREE.BufferAttribute(new IndexArray(maxIndices), 1).setUsage(THREE.DynamicDrawUsage));
      g.setDrawRange(0, 0);
      const hemiGrainMat = h === 'L' ? grainMat : grainMat.clone();
      allocatedMaterials.add(hemiGrainMat);
      const hemiLines = new THREE.LineSegments(g, hemiGrainMat);
      hemiLines.visible = Boolean(hemiState[h]);
      hemiLines.userData = { hemi: h };
      hemiLines.renderOrder = renderOrder.SWM_LINES;
      lines[h] = hemiLines;

      const ctxGeo = new THREE.BufferGeometry();
      allocatedGeometries.add(ctxGeo);
      ctxGeo.setAttribute('position', g.attributes.position);
      ctxGeo.setIndex(new THREE.BufferAttribute(new IndexArray(maxIndices), 1).setUsage(THREE.DynamicDrawUsage));
      ctxGeo.setDrawRange(0, 0);
      const ctxMat = new THREE.LineBasicMaterial({
        color: 0x9a90c0,
        transparent: true,
        opacity: 0.08 * 0.14,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      allocatedMaterials.add(ctxMat);
      const hemiContextLines = new THREE.LineSegments(ctxGeo, ctxMat);
      hemiContextLines.visible = false;
      hemiContextLines.userData = { hemi: h, pickable: false, isContextLines: true };
      hemiContextLines.renderOrder = renderOrder.SWM_LINES;
      contextLines[h] = hemiContextLines;
    }

    return {
      allCoords: coords,
      np,
      texWidth,
      texHeight,
      coordsTex,
      homePositions,
      paramsArr,
      srcIdxArr,
      dots,
      sourceIndices,
      swmData,
      lines,
      contextLines,
    };
  } catch (error) {
    disposeCollectedResources(
      [...Object.values(lines), ...Object.values(contextLines)],
      {
        extraGeometries: allocatedGeometries,
        extraMaterials: allocatedMaterials,
        extraTextures: allocatedTextures,
      },
    );
    throw error;
  }
}

export function disposePreparedSwmObjects(staged) {
  if (!staged) return;
  disposeCollectedResources(
    [
      staged.lines?.L,
      staged.lines?.R,
      staged.contextLines?.L,
      staged.contextLines?.R,
    ],
    {
      extraTextures: staged.coordsTex ? [staged.coordsTex] : null,
    },
  );
}

export function publishSwmLayerObjects(staged, {
  swmGroup,
  SWM,
  swmSourceIndices,
  swmLines,
  swmContextLines,
  swmDots,
  swmGeo,
  swmPointsMat,
}) {
  const replaced = [];
  for (const h of ['L', 'R']) {
    if (swmLines[h]) {
      swmLines[h].parent?.remove(swmLines[h]);
      swmGroup?.remove(swmLines[h]);
      replaced.push(swmLines[h]);
      swmLines[h] = null;
    }
    if (swmContextLines[h]) {
      swmContextLines[h].parent?.remove(swmContextLines[h]);
      swmGroup?.remove(swmContextLines[h]);
      replaced.push(swmContextLines[h]);
      swmContextLines[h] = null;
    }
  }
  if (replaced.length) {
    disposeCollectedResources(replaced);
  }

  swmDots.length = 0;
  swmDots.push(...staged.dots);
  for (const h of ['L', 'R']) {
    swmSourceIndices[h].length = 0;
    swmSourceIndices[h].push(...staged.sourceIndices[h]);
  }

  swmGeo.attributes.position.array.set(staged.homePositions);
  swmGeo.attributes.aParams.array.set(staged.paramsArr);
  swmGeo.attributes.aSourceIndex.array.set(staged.srcIdxArr);

  const prevTex = swmPointsMat.uniforms.uCoords.value;
  if (prevTex && prevTex !== staged.coordsTex) {
    prevTex.dispose?.();
  }
  swmPointsMat.uniforms.uCoords.value = staged.coordsTex;
  swmPointsMat.uniforms.uTexSize.value.set(staged.texWidth, staged.texHeight);
  swmPointsMat.uniforms.uNp.value = staged.np;
  swmGeo.attributes.position.needsUpdate = true;
  swmGeo.attributes.aParams.needsUpdate = true;
  swmGeo.attributes.aSourceIndex.needsUpdate = true;

  SWM.L = staged.swmData.L;
  SWM.R = staged.swmData.R;

  for (const h of ['L', 'R']) {
    swmGroup.add(staged.lines[h]);
    swmLines[h] = staged.lines[h];
    swmGroup.add(staged.contextLines[h]);
    swmContextLines[h] = staged.contextLines[h];
  }
}

export function rollbackSwmLayerObjects(staged, {
  swmGroup,
  SWM,
  swmSourceIndices,
  swmLines,
  swmContextLines,
  swmDots,
  swmGeo,
  swmPointsMat,
} = {}) {
  const toDispose = [];
  for (const h of ['L', 'R']) {
    const stagedLine = staged?.lines?.[h];
    if (stagedLine) {
      stagedLine.parent?.remove(stagedLine);
      swmGroup?.remove(stagedLine);
      toDispose.push(stagedLine);
    }
    if (
      swmLines
      && ((stagedLine && swmLines[h] === stagedLine)
        || (swmLines[h] && swmGroup && !swmGroup.children.includes(swmLines[h])))
    ) {
      swmLines[h] = null;
    }

    const stagedContext = staged?.contextLines?.[h];
    if (stagedContext) {
      stagedContext.parent?.remove(stagedContext);
      swmGroup?.remove(stagedContext);
      toDispose.push(stagedContext);
    }
    if (
      swmContextLines
      && ((stagedContext && swmContextLines[h] === stagedContext)
        || (swmContextLines[h] && swmGroup && !swmGroup.children.includes(swmContextLines[h])))
    ) {
      swmContextLines[h] = null;
    }

    if (Array.isArray(swmSourceIndices?.[h])) {
      swmSourceIndices[h].length = 0;
    }
    if (SWM) {
      SWM[h] = null;
    }
  }

  if (Array.isArray(swmDots)) {
    swmDots.length = 0;
  }

  swmGeo?.setDrawRange?.(0, 0);
  if (swmPointsMat?.uniforms) {
    if (swmPointsMat.uniforms.uNp) swmPointsMat.uniforms.uNp.value = 0;
    swmPointsMat.uniforms.uTexSize?.value?.set?.(0, 0);
    if (swmPointsMat.uniforms.uCoords && swmPointsMat.uniforms.uCoords.value === staged?.coordsTex) {
      swmPointsMat.uniforms.uCoords.value = null;
    }
  }

  disposeCollectedResources(toDispose, {
    extraTextures: staged?.coordsTex ? [staged.coordsTex] : null,
  });
}
