// Pure zero-DOM scotoma geometry helper for the visual-field-lesion demo.

export function scotomaRectForLoss(loss, eyeSide, cx, cy, r) {
  let normalized = loss;
  if (loss === 'nasal') normalized = eyeSide === 'L' ? 'right-half' : 'left-half';
  else if (loss === 'temporal') normalized = eyeSide === 'L' ? 'left-half' : 'right-half';
  switch (normalized) {
    case 'full': return { x: cx - r, y: cy - r, width: r * 2, height: r * 2 };
    case 'left-half': return { x: cx - r, y: cy - r, width: r, height: r * 2 };
    case 'right-half': return { x: cx, y: cy - r, width: r, height: r * 2 };
    case 'upper-left': return { x: cx - r, y: cy - r, width: r, height: r };
    case 'upper-right': return { x: cx, y: cy - r, width: r, height: r };
    case 'lower-left': return { x: cx - r, y: cy, width: r, height: r };
    case 'lower-right': return { x: cx, y: cy, width: r, height: r };
    default: return null;
  }
}
