// Shared safe DOM/SVG/2D-Canvas helpers for atlas-demo renderers.

import { DEMO_PALETTE } from '../../ui/demos/palette.js';
import { node } from '../dom.js';
import { createDeclaredImage } from '../markdown-dom.js';

export const SVG_NS = 'http://www.w3.org/2000/svg';

export function svgEl(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== null && v !== undefined) el.setAttribute(k, String(v));
  }
  return el;
}

function parseHexRgb(hex) {
  const clean = String(hex).replace('#', '');
  const n = Number.parseInt(clean, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

const STAGE_RGB = parseHexRgb(DEMO_PALETTE.bgStage);
const CYAN_RGB = parseHexRgb(DEMO_PALETTE.cyan);
const CORAL_RGB = parseHexRgb(DEMO_PALETTE.coral);

export function paintGrayscaleCanvas(canvas, gridSize, values) {
  if (!canvas) return;
  canvas.width = gridSize;
  canvas.height = gridSize;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const img = ctx.createImageData(gridSize, gridSize);
  const data = img.data;
  for (let i = 0; i < values.length; i++) {
    const v = Math.max(0, Math.min(1, values[i]));
    const c = Math.round(v * 238);
    const offset = i * 4;
    data[offset] = c;
    data[offset + 1] = Math.round(Math.min(255, c * 1.02));
    data[offset + 2] = Math.round(Math.min(255, c * 1.06));
    data[offset + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
}

export function paintDivergingCanvas(canvas, gridSize, values) {
  if (!canvas) return;
  canvas.width = gridSize;
  canvas.height = gridSize;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const img = ctx.createImageData(gridSize, gridSize);
  const data = img.data;
  for (let i = 0; i < values.length; i++) {
    const v = Math.max(-1, Math.min(1, values[i]));
    const mag = Math.abs(v);
    const target = v >= 0 ? CYAN_RGB : CORAL_RGB;
    const offset = i * 4;
    data[offset] = Math.round(STAGE_RGB[0] + (target[0] - STAGE_RGB[0]) * mag);
    data[offset + 1] = Math.round(STAGE_RGB[1] + (target[1] - STAGE_RGB[1]) * mag);
    data[offset + 2] = Math.round(STAGE_RGB[2] + (target[2] - STAGE_RGB[2]) * mag);
    data[offset + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
}

export function createVisualReferenceImg(visual, altFallback, resolveVisualUrl, className) {
  return createDeclaredImage(visual, {
    className,
    altFallback,
    src: visual ? resolveVisualUrl(visual) : '',
  });
}

export function makeDetailRow(label, value, { mono = false } = {}) {
  const row = node('div', 'lesson-demo-detail-row');
  row.append(
    node('dt', 'lesson-demo-detail-term', label),
    node('dd', mono ? 'lesson-demo-detail-value is-mono' : 'lesson-demo-detail-value', value),
  );
  return row;
}

export function polylinePoints(points, mapX, mapY) {
  return points.map((pt) => `${mapX(pt).toFixed(1)},${mapY(pt).toFixed(1)}`).join(' ');
}

export function formatSigned(value) {
  const rounded = Math.round(value * 100) / 100;
  const clean = rounded === 0 ? 0 : rounded;
  return `${clean > 0 ? '+' : ''}${clean.toFixed(2)}`;
}
