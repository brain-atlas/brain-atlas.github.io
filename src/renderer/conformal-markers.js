// Pure-JS geodesic cortical patch, CSR mesh graph, tapered sulcus ribbon, and
// order-independent polyline mean utilities. Zero Three.js and zero DOM imports.

import { sampleCentripetalSplineFrames } from './anterior-ribbons.js';

const EPS = 1e-6;

function clamp01(x) {
  return x <= 0 ? 0 : x >= 1 ? 1 : x;
}

function smoothstep(edge0, edge1, x) {
  const span = edge1 - edge0;
  if (Math.abs(span) < EPS) return x >= edge1 ? 1 : 0;
  const t = clamp01((x - edge0) / span);
  return t * t * (3 - 2 * t);
}

function isFinitePoint3(x, y, z) {
  return Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z);
}

function readPoint3(pt) {
  if (!pt) return null;
  const x = Array.isArray(pt) || ArrayBuffer.isView(pt) ? pt[0] : pt.x;
  const y = Array.isArray(pt) || ArrayBuffer.isView(pt) ? pt[1] : pt.y;
  const z = Array.isArray(pt) || ArrayBuffer.isView(pt) ? pt[2] : pt.z;
  return isFinitePoint3(x, y, z) ? [x, y, z] : null;
}

// Insertion sort for small CSR neighbor slices (typical cortical vertex degree ~6-8).
function sortUint32Slice(arr, start, end) {
  for (let i = start + 1; i < end; i++) {
    const val = arr[i];
    let j = i - 1;
    while (j >= start && arr[j] > val) {
      arr[j + 1] = arr[j];
      j--;
    }
    arr[j + 1] = val;
  }
}

/**
 * Build a compact, deterministic CSR undirected edge graph over an indexed triangle mesh.
 * Skips non-finite vertices, out-of-range indices, and self-loops; deduplicates shared edges.
 */
export function buildSurfaceMeshGraph(positions, indices) {
  const vertexCount = positions ? Math.floor(positions.length / 3) : 0;
  const indexCount = indices ? Math.floor(indices.length / 3) * 3 : 0;
  if (vertexCount <= 0 || indexCount <= 0) {
    return {
      vertexCount: Math.max(0, vertexCount),
      positions: positions ?? new Float32Array(0),
      indices: indices ?? new Uint32Array(0),
      offsets: new Uint32Array(Math.max(1, vertexCount + 1)),
      neighbors: new Uint32Array(0),
      weights: new Float32Array(0),
    };
  }

  const finite = new Uint8Array(vertexCount);
  for (let v = 0; v < vertexCount; v++) {
    const o = v * 3;
    if (isFinitePoint3(positions[o], positions[o + 1], positions[o + 2])) {
      finite[v] = 1;
    }
  }

  // Pass 1: count raw directed half-edges per vertex.
  const counts = new Uint32Array(vertexCount);
  for (let i = 0; i < indexCount; i += 3) {
    const a = indices[i];
    const b = indices[i + 1];
    const c = indices[i + 2];
    if (a >= vertexCount || b >= vertexCount || c >= vertexCount) continue;
    if (!finite[a] || !finite[b] || !finite[c]) continue;
    if (a !== b) {
      counts[a]++;
      counts[b]++;
    }
    if (b !== c) {
      counts[b]++;
      counts[c]++;
    }
    if (c !== a) {
      counts[c]++;
      counts[a]++;
    }
  }

  const rawOffsets = new Uint32Array(vertexCount + 1);
  for (let v = 0; v < vertexCount; v++) {
    rawOffsets[v + 1] = rawOffsets[v] + counts[v];
  }
  const totalRaw = rawOffsets[vertexCount];
  const rawNeighbors = new Uint32Array(totalRaw);
  const cursor = new Uint32Array(rawOffsets.subarray(0, vertexCount));

  // Pass 2: fill raw half-edges.
  for (let i = 0; i < indexCount; i += 3) {
    const a = indices[i];
    const b = indices[i + 1];
    const c = indices[i + 2];
    if (a >= vertexCount || b >= vertexCount || c >= vertexCount) continue;
    if (!finite[a] || !finite[b] || !finite[c]) continue;
    if (a !== b) {
      rawNeighbors[cursor[a]++] = b;
      rawNeighbors[cursor[b]++] = a;
    }
    if (b !== c) {
      rawNeighbors[cursor[b]++] = c;
      rawNeighbors[cursor[c]++] = b;
    }
    if (c !== a) {
      rawNeighbors[cursor[c]++] = a;
      rawNeighbors[cursor[a]++] = c;
    }
  }

  // Pass 3: sort each vertex's small slice in-place and deduplicate into final CSR arrays.
  const offsets = new Uint32Array(vertexCount + 1);
  let uniqueTotal = 0;
  for (let v = 0; v < vertexCount; v++) {
    const start = rawOffsets[v];
    const end = rawOffsets[v + 1];
    if (end - start > 1) sortUint32Slice(rawNeighbors, start, end);
    let prev = 0xffffffff;
    for (let k = start; k < end; k++) {
      const nb = rawNeighbors[k];
      if (nb !== prev) {
        uniqueTotal++;
        prev = nb;
      }
    }
    offsets[v + 1] = uniqueTotal;
  }

  const neighbors = new Uint32Array(uniqueTotal);
  const weights = new Float32Array(uniqueTotal);
  let write = 0;
  for (let v = 0; v < vertexCount; v++) {
    const start = rawOffsets[v];
    const end = rawOffsets[v + 1];
    const vo = v * 3;
    const vx = positions[vo];
    const vy = positions[vo + 1];
    const vz = positions[vo + 2];
    let prev = 0xffffffff;
    for (let k = start; k < end; k++) {
      const nb = rawNeighbors[k];
      if (nb === prev) continue;
      prev = nb;
      const no = nb * 3;
      const dx = positions[no] - vx;
      const dy = positions[no + 1] - vy;
      const dz = positions[no + 2] - vz;
      neighbors[write] = nb;
      weights[write] = Math.sqrt(dx * dx + dy * dy + dz * dz);
      write++;
    }
  }

  return {
    vertexCount,
    positions,
    indices,
    offsets,
    neighbors,
    weights,
  };
}

// Compact binary min-heap keyed by float distance for bounded Dijkstra.
class MinHeap {
  constructor(initialCapacity = 256) {
    this.verts = new Uint32Array(initialCapacity);
    this.keys = new Float32Array(initialCapacity);
    this.size = 0;
  }

  _grow() {
    const nextCap = this.verts.length * 2;
    const nextVerts = new Uint32Array(nextCap);
    const nextKeys = new Float32Array(nextCap);
    nextVerts.set(this.verts);
    nextKeys.set(this.keys);
    this.verts = nextVerts;
    this.keys = nextKeys;
  }

  push(vertex, key) {
    if (this.size >= this.verts.length) this._grow();
    let i = this.size++;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.keys[p] <= key) break;
      this.verts[i] = this.verts[p];
      this.keys[i] = this.keys[p];
      i = p;
    }
    this.verts[i] = vertex;
    this.keys[i] = key;
  }

  pop() {
    const topV = this.verts[0];
    const topK = this.keys[0];
    const last = --this.size;
    if (last > 0) {
      const v = this.verts[last];
      const k = this.keys[last];
      let i = 0;
      const half = last >> 1;
      while (i < half) {
        let c = (i << 1) + 1;
        const r = c + 1;
        if (r < last && this.keys[r] < this.keys[c]) c = r;
        if (this.keys[c] >= k) break;
        this.verts[i] = this.verts[c];
        this.keys[i] = this.keys[c];
        i = c;
      }
      this.verts[i] = v;
      this.keys[i] = k;
    }
    return [topV, topK];
  }
}

function emptyPatchResult(nearestDistMm = Infinity) {
  return {
    matched: false,
    nearestDistMm,
    positions: new Float32Array(0),
    weights: new Float32Array(0),
    distancesMm: new Float32Array(0),
    indices: new Uint32Array(0),
    vertexCount: 0,
    triangleCount: 0,
  };
}

/**
 * Extract a local geodesic cortical patch centered near centerMni using bounded
 * binary-heap Dijkstra along mesh edges (never jumping across sulcal gaps).
 */
export function extractGeodesicCorticalPatch(
  graph,
  {
    centerMni,
    radiusMm,
    normalAxis = null,
    normalMinDot = 0.15,
    vertexNormals = null,
    maxSnapDistanceMm = null,
  } = {},
) {
  const center = readPoint3(centerMni);
  if (!graph || !graph.vertexCount || !center || !Number.isFinite(radiusMm) || radiusMm <= 0) {
    return emptyPatchResult(Infinity);
  }

  const { vertexCount, positions, indices, offsets, neighbors, weights: edgeWeights } = graph;
  const cx = center[0];
  const cy = center[1];
  const cz = center[2];

  // Nearest finite mesh vertex.
  let seed = -1;
  let bestDistSq = Infinity;
  for (let v = 0; v < vertexCount; v++) {
    const o = v * 3;
    const x = positions[o];
    const y = positions[o + 1];
    const z = positions[o + 2];
    if (!isFinitePoint3(x, y, z)) continue;
    const dx = x - cx;
    const dy = y - cy;
    const dz = z - cz;
    const dSq = dx * dx + dy * dy + dz * dz;
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      seed = v;
    }
  }

  const nearestDistMm = seed >= 0 ? Math.sqrt(bestDistSq) : Infinity;
  if (seed < 0) return emptyPatchResult(Infinity);
  if (maxSnapDistanceMm !== null && (!Number.isFinite(maxSnapDistanceMm) || maxSnapDistanceMm < 0)) {
    return emptyPatchResult(Infinity);
  }
  if (maxSnapDistanceMm !== null && nearestDistMm > maxSnapDistanceMm) {
    return emptyPatchResult(nearestDistMm);
  }

  const cutoffMm = radiusMm * 2.6;
  const sigma = radiusMm * 0.58;
  const invTwoSigmaSq = 1 / (2 * sigma * sigma);

  // Bounded Dijkstra along mesh edges.
  const dist = new Float32Array(vertexCount);
  dist.fill(Infinity);
  dist[seed] = 0;
  const heap = new MinHeap(512);
  heap.push(seed, 0);
  const visited = [];

  while (heap.size > 0) {
    const [u, d] = heap.pop();
    if (d > dist[u]) continue;
    if (d > cutoffMm) break;
    visited.push(u);

    const start = offsets[u];
    const end = offsets[u + 1];
    for (let e = start; e < end; e++) {
      const v = neighbors[e];
      const nd = d + edgeWeights[e];
      if (nd <= cutoffMm && nd < dist[v]) {
        dist[v] = nd;
        heap.push(v, nd);
      }
    }
  }

  // Optional normal half-space guard to prevent cross-bank bleed.
  let guardAxis = null;
  if (normalAxis && vertexNormals && vertexNormals.length >= vertexCount * 3) {
    const raw = readPoint3(normalAxis);
    if (raw) {
      const len = Math.sqrt(raw[0] * raw[0] + raw[1] * raw[1] + raw[2] * raw[2]);
      if (len > EPS) guardAxis = [raw[0] / len, raw[1] / len, raw[2] / len];
    }
  }

  const vertWeight = new Float32Array(vertexCount);
  const threshold = 0.015;
  for (let i = 0; i < visited.length; i++) {
    const v = visited[i];
    const d = dist[v];
    let w = Math.exp(-d * d * invTwoSigmaSq);
    if (guardAxis) {
      const no = v * 3;
      const nx = vertexNormals[no];
      const ny = vertexNormals[no + 1];
      const nz = vertexNormals[no + 2];
      const nLen = Math.sqrt(nx * nx + ny * ny + nz * nz);
      if (Number.isFinite(nLen) && nLen > EPS) {
        if (normalMinDot > -0.999) {
          const dot = (nx * guardAxis[0] + ny * guardAxis[1] + nz * guardAxis[2]) / nLen;
          const lo = Math.max(-1, normalMinDot - 0.12);
          const hi = Math.max(lo + 1e-4, Math.min(1, normalMinDot + 0.12));
          w *= smoothstep(lo, hi, dot);
        }
      } else {
        w = 0;
      }
    }
    vertWeight[v] = w;
  }

  // Extract local triangles where at least one vertex meets threshold.
  const remap = new Int32Array(vertexCount);
  remap.fill(-1);
  const outVerts = [];
  const outIndices = [];
  const indexCount = Math.floor(indices.length / 3) * 3;

  for (let i = 0; i < indexCount; i += 3) {
    const a = indices[i];
    const b = indices[i + 1];
    const c = indices[i + 2];
    if (a >= vertexCount || b >= vertexCount || c >= vertexCount) continue;
    if (vertWeight[a] < threshold && vertWeight[b] < threshold && vertWeight[c] < threshold) {
      continue;
    }
    const ao = a * 3;
    const bo = b * 3;
    const co = c * 3;
    if (
      !isFinitePoint3(positions[ao], positions[ao + 1], positions[ao + 2])
      || !isFinitePoint3(positions[bo], positions[bo + 1], positions[bo + 2])
      || !isFinitePoint3(positions[co], positions[co + 1], positions[co + 2])
    ) {
      continue;
    }

    let ra = remap[a];
    if (ra === -1) {
      ra = outVerts.length;
      remap[a] = ra;
      outVerts.push(a);
    }
    let rb = remap[b];
    if (rb === -1) {
      rb = outVerts.length;
      remap[b] = rb;
      outVerts.push(b);
    }
    let rc = remap[c];
    if (rc === -1) {
      rc = outVerts.length;
      remap[c] = rc;
      outVerts.push(c);
    }
    outIndices.push(ra, rb, rc);
  }

  const outVertCount = outVerts.length;
  const packedPositions = new Float32Array(outVertCount * 3);
  const packedWeights = new Float32Array(outVertCount);
  const packedDistances = new Float32Array(outVertCount);

  for (let i = 0; i < outVertCount; i++) {
    const src = outVerts[i];
    const so = src * 3;
    const doff = i * 3;
    packedPositions[doff] = positions[so];
    packedPositions[doff + 1] = positions[so + 1];
    packedPositions[doff + 2] = positions[so + 2];
    packedWeights[i] = vertWeight[src];
    packedDistances[i] = Number.isFinite(dist[src]) ? dist[src] : cutoffMm;
  }

  const seedOff = seed * 3;
  return {
    matched: true,
    nearestDistMm,
    seedMni: [positions[seedOff], positions[seedOff + 1], positions[seedOff + 2]],
    positions: packedPositions,
    weights: packedWeights,
    distancesMm: packedDistances,
    indices: new Uint32Array(outIndices),
    vertexCount: outVertCount,
    triangleCount: Math.floor(outIndices.length / 3),
  };
}

/**
 * Pure Catmull-Rom + parallel-transport tapered sulcus tube/ribbon geometry data.
 * Radius tapers smoothly to minRadiusMm at both ends via sin(pi * u)^0.6.
 */
export function buildTaperedSulcusRibbonData(
  pointsMni,
  {
    segments = 48,
    maxRadiusMm = 0.78,
    minRadiusMm = 0.18,
    radialSegments = 8,
  } = {},
) {
  const safeSegments = Math.max(1, Math.floor(Number.isFinite(segments) ? segments : 48));
  const safeRadial = Math.max(3, Math.floor(Number.isFinite(radialSegments) ? radialSegments : 8));
  const rMin = Math.max(0.01, Number.isFinite(minRadiusMm) ? minRadiusMm : 0.18);
  const rMax = Math.max(rMin, Number.isFinite(maxRadiusMm) ? maxRadiusMm : 0.78);

  const sampled = sampleCentripetalSplineFrames(pointsMni, safeSegments);
  if (sampled.points.length < 2 || !(sampled.lengthMm > 1e-6)) {
    return {
      positions: new Float32Array(0),
      normals: new Float32Array(0),
      uParams: new Float32Array(0),
      indices: new Uint32Array(0),
    };
  }

  const rows = safeSegments + 1;
  const cols = safeRadial + 1;
  const vertCount = rows * cols;
  const positions = new Float32Array(vertCount * 3);
  const normals = new Float32Array(vertCount * 3);
  const uParams = new Float32Array(vertCount);

  for (let i = 0; i < rows; i++) {
    const p = sampled.points[i];
    const n = sampled.normals[i];
    const b = sampled.binormals[i];
    const u = sampled.uParams[i];
    const taper = Math.pow(Math.max(0, Math.sin(Math.PI * u)), 0.6);
    const radius = rMin + (rMax - rMin) * taper;

    for (let j = 0; j < cols; j++) {
      const angle = ((j % safeRadial) / safeRadial) * Math.PI * 2;
      const cosA = Math.cos(angle);
      const sinA = Math.sin(angle);
      const nx = cosA * n[0] + sinA * b[0];
      const ny = cosA * n[1] + sinA * b[1];
      const nz = cosA * n[2] + sinA * b[2];

      const v = i * cols + j;
      const vo = v * 3;
      positions[vo] = p[0] + radius * nx;
      positions[vo + 1] = p[1] + radius * ny;
      positions[vo + 2] = p[2] + radius * nz;
      normals[vo] = nx;
      normals[vo + 1] = ny;
      normals[vo + 2] = nz;
      uParams[v] = u;
    }
  }

  const indices = new Uint32Array(safeSegments * safeRadial * 6);
  let w = 0;
  for (let i = 0; i < safeSegments; i++) {
    for (let j = 0; j < safeRadial; j++) {
      const a = i * cols + j;
      const b = (i + 1) * cols + j;
      const c = (i + 1) * cols + (j + 1);
      const d = i * cols + (j + 1);
      // Outward CCW winding relative to parallel-transport tangent T.
      indices[w++] = a;
      indices[w++] = c;
      indices[w++] = b;
      indices[w++] = a;
      indices[w++] = d;
      indices[w++] = c;
    }
  }

  return { positions, normals, uParams, indices };
}

// Shewchuk exact floating-point expansion accumulator for bit-exact order-independent sums.
function growExpansion(expansion, b) {
  const out = [];
  let q = b;
  for (let i = 0; i < expansion.length; i++) {
    const a = expansion[i];
    const x = q + a;
    const bv = x - q;
    const av = x - bv;
    const err = (a - bv) + (q - av);
    if (err !== 0) out.push(err);
    q = x;
  }
  if (q !== 0) out.push(q);
  return out;
}

function exactSum(values) {
  let exp = [];
  for (let i = 0; i < values.length; i++) {
    exp = growExpansion(exp, values[i]);
  }
  let total = 0;
  for (let i = 0; i < exp.length; i++) total += exp[i];
  return total;
}

/**
 * Compute the order-independent exact arithmetic mean [mx, my, mz] of finite
 * 3D points (accepts [x, y, z] tuples or { x, y, z } objects). Returns null if none.
 */
export function computePolylineMeanMni(pointsMni) {
  if (!pointsMni || typeof pointsMni[Symbol.iterator] !== 'function') return null;
  const xs = [];
  const ys = [];
  const zs = [];
  for (const raw of pointsMni) {
    const p = readPoint3(raw);
    if (!p) continue;
    xs.push(p[0]);
    ys.push(p[1]);
    zs.push(p[2]);
  }
  const n = xs.length;
  if (n === 0) return null;
  return [exactSum(xs) / n, exactSum(ys) / n, exactSum(zs) / n];
}
