function roundCoord(value, name, index) {
  const rounded = Math.round(value * 10) / 10;
  if (!Number.isFinite(rounded)) {
    throw new TypeError(`${name}[${index}] must remain finite after rounding.`);
  }
  return Object.is(rounded, -0) ? 0 : rounded;
}

function normalizeVec3(value, name) {
  if (!Array.isArray(value) || value.length !== 3) {
    throw new TypeError(`${name} must be an array of 3 finite numbers.`);
  }
  const normalized = new Array(3);
  for (let i = 0; i < 3; i++) {
    if (!(i in value) || !Number.isFinite(value[i])) {
      throw new TypeError(`${name}[${i}] must be a finite number.`);
    }
    normalized[i] = roundCoord(value[i], name, i);
  }
  return normalized;
}

export function formatCameraPoseYaml({ position, target } = {}) {
  const pos = normalizeVec3(position, 'position');
  const tgt = normalizeVec3(target, 'target');
  return [
    'camera:',
    `  position: [${pos.join(', ')}]`,
    `  target: [${tgt.join(', ')}]`,
  ].join('\n');
}
