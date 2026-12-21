/**
 * Pure geometry helpers for snapping anatomical label anchors onto real
 * surface vertices (zero Three.js / DOM dependencies).
 */

function isFinitePoint3(point) {
  return Boolean(
    point
    && typeof point.length === 'number'
    && point.length >= 3
    && Number.isFinite(point[0])
    && Number.isFinite(point[1])
    && Number.isFinite(point[2]),
  );
}

function quantizeTargetKey(targetPoint, version = 0) {
  return `${version}|${Math.round(targetPoint[0] * 100)},${Math.round(targetPoint[1] * 100)},${Math.round(targetPoint[2] * 100)}`;
}

function squaredDistance3(ax, ay, az, bx, by, bz) {
  const dx = ax - bx;
  const dy = ay - by;
  const dz = az - bz;
  return dx * dx + dy * dy + dz * dz;
}

function findNearestFiniteVertex(positions, targetPoint) {
  if (!isFinitePoint3(targetPoint)) return null;
  if (!positions || typeof positions.length !== 'number' || positions.length < 3) {
    return null;
  }

  const tx = targetPoint[0];
  const ty = targetPoint[1];
  const tz = targetPoint[2];
  let bestDistSq = Infinity;
  let bestX = tx;
  let bestY = ty;
  let bestZ = tz;
  let found = false;

  for (let i = 0; i + 2 < positions.length; i += 3) {
    const x = positions[i];
    const y = positions[i + 1];
    const z = positions[i + 2];
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
    const distSq = squaredDistance3(x, y, z, tx, ty, tz);
    if (distSq < bestDistSq) {
      bestDistSq = distSq;
      bestX = x;
      bestY = y;
      bestZ = z;
      found = true;
    }
  }

  return found ? [bestX, bestY, bestZ] : null;
}

/**
 * Return `[x, y, z]` of the closest finite vertex in a flat position array
 * (`[x0, y0, z0, ...]`) to `targetPoint` by squared Euclidean distance.
 * Falls back to `[...targetPoint]` when inputs are empty or invalid.
 */
export function snapAnchorToPositionArray(positions, targetPoint) {
  const fallback = targetPoint && typeof targetPoint.length === 'number'
    ? [targetPoint[0], targetPoint[1], targetPoint[2]]
    : null;
  return findNearestFiniteVertex(positions, targetPoint) ?? fallback;
}

function collectMeshGeometries(root, out = []) {
  if (!root || typeof root !== 'object') return out;
  if (root.geometry?.attributes?.position?.array) {
    out.push(root.geometry);
  }
  if (Array.isArray(root.children)) {
    for (const child of root.children) {
      collectMeshGeometries(child, out);
    }
  }
  return out;
}

/**
 * Resolve a snapped MNI anchor `[x, y, z]` on a loaded Mesh or Group by
 * inspecting `geometry.attributes.position.array` directly (all atlas region
 * meshes share the MNI coordinate frame). Optionally caches `{ attr, key, point }`
 * per `geometry` in the supplied `WeakMap`.
 */
export function resolveSnappedMeshAnchorMni(mesh, fallbackCentroid, cache = null) {
  const fallback = fallbackCentroid && typeof fallbackCentroid.length === 'number'
    ? [fallbackCentroid[0], fallbackCentroid[1], fallbackCentroid[2]]
    : null;
  if (!isFinitePoint3(fallbackCentroid) || !mesh) return fallback;

  const geometries = collectMeshGeometries(mesh);
  if (geometries.length === 0) return fallback;

  const canCache = Boolean(cache && typeof cache.get === 'function' && typeof cache.set === 'function');
  let bestPoint = null;
  let bestDistSq = Infinity;

  for (const geometry of geometries) {
    const positionAttr = geometry.attributes.position;
    const positions = positionAttr.array;
    const version = Number.isFinite(positionAttr.version) ? positionAttr.version : 0;
    const key = quantizeTargetKey(fallbackCentroid, version);

    let candidate = null;
    if (canCache) {
      const cached = cache.get(geometry);
      if (cached && cached.attr === positionAttr && cached.key === key && isFinitePoint3(cached.point)) {
        candidate = cached.point;
      }
    }
    if (!candidate) {
      candidate = findNearestFiniteVertex(positions, fallbackCentroid);
      if (canCache && candidate) {
        cache.set(geometry, { attr: positionAttr, key, point: [...candidate] });
      }
    }
    if (!isFinitePoint3(candidate)) continue;

    const distSq = squaredDistance3(
      candidate[0],
      candidate[1],
      candidate[2],
      fallbackCentroid[0],
      fallbackCentroid[1],
      fallbackCentroid[2],
    );
    if (distSq < bestDistSq) {
      bestDistSq = distSq;
      bestPoint = candidate;
    }
  }

  return bestPoint ? [bestPoint[0], bestPoint[1], bestPoint[2]] : fallback;
}
