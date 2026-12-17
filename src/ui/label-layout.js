const MARGIN = 8;
const DIRECTIONS = [[1, 0], [-1, 0], [0, -1], [0, 1], [1, -1], [-1, -1], [1, 1], [-1, 1]];
const GAPS = [8, 32, 80, 160];
const LEADER_CROSS_PENALTY = 600;
const LEADER_BOX_CROSS_PENALTY = 320;
const MAX_UNTANGLE_CANDIDATES = 12;
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

function overlap(a, b, padding = 0) {
  return Math.max(0, Math.min(a.x + a.width, b.x + b.width + padding) - Math.max(a.x, b.x - padding))
    * Math.max(0, Math.min(a.y + a.height, b.y + b.height + padding) - Math.max(a.y, b.y - padding));
}

function samePoint(a, b, eps = 1e-3) {
  return Math.abs(a[0] - b[0]) <= eps && Math.abs(a[1] - b[1]) <= eps;
}

export function segmentsIntersect(a1, a2, b1, b2) {
  if (samePoint(a1, b1) || samePoint(a1, b2) || samePoint(a2, b1) || samePoint(a2, b2)) return false;
  const dxA = a2[0] - a1[0];
  const dyA = a2[1] - a1[1];
  const dxB = b2[0] - b1[0];
  const dyB = b2[1] - b1[1];
  if (Math.hypot(dxA, dyA) < 1e-6 || Math.hypot(dxB, dyB) < 1e-6) return false;
  const denom = dxA * dyB - dyA * dxB;
  if (Math.abs(denom) <= 1e-6) return false;
  const t = ((b1[0] - a1[0]) * dyB - (b1[1] - a1[1]) * dxB) / denom;
  const u = ((b1[0] - a1[0]) * dyA - (b1[1] - a1[1]) * dxA) / denom;
  return t >= -1e-4 && t <= 1 + 1e-4 && u >= -1e-4 && u <= 1 + 1e-4;
}

export function segmentIntersectsRect(p1, p2, rect, pad = 2) {
  const rx1 = rect.x - pad;
  const ry1 = rect.y - pad;
  const rx2 = rect.x + rect.width + pad;
  const ry2 = rect.y + rect.height + pad;
  const dx = p2[0] - p1[0];
  const dy = p2[1] - p1[1];
  if (Math.hypot(dx, dy) < 1e-6) {
    return p1[0] >= rx1 && p1[0] <= rx2 && p1[1] >= ry1 && p1[1] <= ry2;
  }
  let t0 = 0;
  let t1 = 1;
  const checks = [
    [-dx, p1[0] - rx1],
    [dx, rx2 - p1[0]],
    [-dy, p1[1] - ry1],
    [dy, ry2 - p1[1]],
  ];
  for (const [p, q] of checks) {
    if (p === 0) {
      if (q < 0) return false;
    } else {
      const r = q / p;
      if (p < 0) {
        if (r > t1) return false;
        if (r > t0) t0 = r;
      } else {
        if (r < t0) return false;
        if (r < t1) t1 = r;
      }
    }
  }
  return t0 <= t1;
}

function pairCrossingScore(a, b) {
  let score = 0;
  if (segmentsIntersect(a.leader.from, a.leader.to, b.leader.from, b.leader.to)) {
    score += LEADER_CROSS_PENALTY;
  }
  if (segmentIntersectsRect(a.leader.from, a.leader.to, b)) {
    score += LEADER_BOX_CROSS_PENALTY;
  }
  if (segmentIntersectsRect(b.leader.from, b.leader.to, a)) {
    score += LEADER_BOX_CROSS_PENALTY;
  }
  return score;
}

function interactionCost(candidate, peers) {
  let cost = 0;
  for (const other of peers) cost += pairCrossingScore(candidate, other);
  return cost;
}

function buildCandidates(label, width, height, obstacles, priorSlot) {
  const candidates = [];
  for (let slot = 0; slot < GAPS.length * DIRECTIONS.length; slot++) {
    const [dx, dy] = DIRECTIONS[slot % DIRECTIONS.length];
    const gap = GAPS[Math.floor(slot / DIRECTIONS.length)];
    const rawX = label.x + dx * (label.width / 2 + gap) - label.width / 2;
    const rawY = label.y + dy * (label.height / 2 + gap) - label.height / 2;
    const rect = {
      x: clamp(rawX, MARGIN, width - MARGIN - label.width),
      y: clamp(rawY, MARGIN, height - MARGIN - label.height),
      width: label.width,
      height: label.height,
    };
    const end = [clamp(label.x, rect.x, rect.x + rect.width), clamp(label.y, rect.y, rect.y + rect.height)];
    const length = Math.hypot(end[0] - label.x, end[1] - label.y);
    const occupancy = obstacles.reduce((sum, obstacle) => sum + overlap(rect, obstacle), 0) / (rect.width * rect.height);
    const edgeShift = Math.hypot(rawX - rect.x, rawY - rect.y);
    const baseCost = 200 * occupancy + 0.03 * length + 0.1 * edgeShift - (priorSlot === slot ? 8 : 0);
    candidates.push({
      id: label.id,
      ...rect,
      slot,
      leader: { from: [label.x, label.y], to: end },
      baseCost,
    });
  }
  candidates.sort((a, b) => a.baseCost - b.baseCost || a.slot - b.slot);
  return candidates;
}

function untanglePlacedLabels(placed, candidatesById) {
  if (placed.length < 2) return;
  for (let pass = 0; pass < 2; pass++) {
    let improved = false;
    for (let i = 0; i < placed.length; i++) {
      for (let j = i + 1; j < placed.length; j++) {
        const curCross = pairCrossingScore(placed[i], placed[j]);
        if (curCross === 0) continue;
        const peers = placed.filter((_, k) => k !== i && k !== j);
        const curScore = placed[i].baseCost + placed[j].baseCost + curCross
          + interactionCost(placed[i], peers) + interactionCost(placed[j], peers);
        const candsI = candidatesById.get(placed[i].id).slice(0, MAX_UNTANGLE_CANDIDATES);
        const candsJ = candidatesById.get(placed[j].id).slice(0, MAX_UNTANGLE_CANDIDATES);
        let bestPair = null;
        let bestScore = curScore;
        for (const ci of candsI) {
          if (peers.some((other) => overlap(ci, other, 4) > 0)) continue;
          const peerCrossI = interactionCost(ci, peers);
          for (const cj of candsJ) {
            if (overlap(ci, cj, 4) > 0) continue;
            if (peers.some((other) => overlap(cj, other, 4) > 0)) continue;
            const total = ci.baseCost + cj.baseCost + pairCrossingScore(ci, cj)
              + peerCrossI + interactionCost(cj, peers);
            if (total + 1e-6 < bestScore) {
              bestScore = total;
              bestPair = [ci, cj];
            }
          }
        }
        if (bestPair) {
          [placed[i], placed[j]] = bestPair;
          improved = true;
        }
      }
    }
    if (!improved) break;
  }
}

// Screen-space only. Coordinates and owner/depth eligibility come from the one renderer.
export function layoutLabels({ labels, width, height, obstacles = [], previous = [] }) {
  if (![width, height].every(Number.isFinite) || width <= 2 * MARGIN || height <= 2 * MARGIN) return [];
  const prior = new Map(previous.map(label => [label.id, label.slot]));
  const placed = [];
  const candidatesById = new Map();
  const eligible = labels.filter(l => l.visible && !l.occluded
    && [l.x, l.y, l.z, l.depth, l.width, l.height].every(Number.isFinite)
    && l.depth > 0 && Math.abs(l.z) <= 1 && l.x >= 0 && l.x <= width && l.y >= 0 && l.y <= height
    && l.width > 0 && l.height > 0 && l.width <= width - 2 * MARGIN && l.height <= height - 2 * MARGIN);
  eligible.sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const label of eligible) {
    const candidates = buildCandidates(label, width, height, obstacles, prior.get(label.id));
    candidatesById.set(label.id, candidates);
    let best = null;
    let bestCost = Infinity;
    for (const candidate of candidates) {
      // Collision/edge overflow are hard constraints; no unreadable fallback stacking.
      if (placed.some(other => overlap(candidate, other, 4) > 0)) continue;
      const cost = candidate.baseCost + interactionCost(candidate, placed);
      if (cost < bestCost) {
        bestCost = cost;
        best = candidate;
      }
    }
    if (best) placed.push(best);
  }
  untanglePlacedLabels(placed, candidatesById);
  return placed.map(({ baseCost: _baseCost, ...item }) => item);
}
