// Pure zero-DOM 8-channel eye-to-V1 optical inversion & hemidecussation tracer.

import { DEMO_PALETTE } from './palette.js';

export const OPTICS_EYES = Object.freeze(['both', 'left', 'right']);
export const OPTICS_QUADRANTS = Object.freeze(['UL', 'UR', 'LL', 'LR']);

const QUADRANT_META = Object.freeze({
  UL: Object.freeze({ label: 'Upper left', hemifield: 'left', vertical: 'upper' }),
  UR: Object.freeze({ label: 'Upper right', hemifield: 'right', vertical: 'upper' }),
  LL: Object.freeze({ label: 'Lower left', hemifield: 'left', vertical: 'lower' }),
  LR: Object.freeze({ label: 'Lower right', hemifield: 'right', vertical: 'lower' }),
});

const CHANNEL_DEFS = Object.freeze(
  ['left', 'right'].flatMap((eye) => OPTICS_QUADRANTS.map((quadrant) => {
    const meta = QUADRANT_META[quadrant];
    const verticalRetina = meta.vertical === 'upper' ? 'inferior' : 'superior';
    // Simultaneous horizontal + vertical inversion onto each retina:
    // left visual field falls on the right half of each retina (nasal in left eye, temporal in right eye);
    // right visual field falls on the left half of each retina (temporal in left eye, nasal in right eye).
    const horizontalRetina = meta.hemifield === 'left'
      ? (eye === 'left' ? 'nasal' : 'temporal')
      : (eye === 'left' ? 'temporal' : 'nasal');
    const crossing = horizontalRetina === 'nasal' ? 'crossed' : 'uncrossed';
    const opticTract = meta.hemifield === 'left' ? 'right' : 'left';
    const lgnLayers = crossing === 'crossed'
      ? Object.freeze([1, 4, 6])
      : Object.freeze([2, 3, 5]);
    const radiationBranch = verticalRetina === 'inferior' ? 'meyers-loop' : 'parietal-dorsal';
    const v1Hemisphere = opticTract;
    const calcarineBank = meta.vertical === 'upper' ? 'lower-calcarine' : 'upper-calcarine';
    const color = meta.hemifield === 'left' ? DEMO_PALETTE.coral : DEMO_PALETTE.violet;

    return Object.freeze({
      channelId: `${eye}-${quadrant}`,
      eye,
      quadrant,
      quadrantLabel: meta.label,
      hemifield: meta.hemifield,
      verticalField: meta.vertical,
      retinalQuadrant: `${verticalRetina}-${horizontalRetina}`,
      retinalHemifield: horizontalRetina,
      retinalVertical: verticalRetina,
      crossing,
      opticTract,
      lgnLayers,
      radiationBranch,
      v1Hemisphere,
      calcarineBank,
      color,
    });
  })),
);

export function traceEyeOptics8Channels({
  eye = 'both',
  quadrant = 'UL',
} = {}) {
  if (!OPTICS_EYES.includes(eye)) {
    throw new RangeError(`unsupported eye: ${eye}`);
  }
  if (!OPTICS_QUADRANTS.includes(quadrant)) {
    throw new RangeError(`unsupported quadrant: ${quadrant}`);
  }

  const channels = CHANNEL_DEFS.map((channel) => {
    const active = channel.quadrant === quadrant && (eye === 'both' || channel.eye === eye);
    return Object.freeze({
      ...channel,
      active,
    });
  });

  const activeChannels = Object.freeze(channels.filter((channel) => channel.active));
  const sample = activeChannels[0];
  const branchText = sample.radiationBranch === 'meyers-loop'
    ? "Meyer's loop (temporal lobe)"
    : 'parietal dorsal radiation';
  const bankText = sample.calcarineBank === 'lower-calcarine'
    ? 'lower calcarine bank'
    : 'upper calcarine bank';
  const eyeText = eye === 'both' ? 'Both eyes' : `${eye} eye`;

  return Object.freeze({
    eye,
    quadrant,
    channels: Object.freeze(channels),
    activeChannels,
    hemifield: sample.hemifield,
    v1Hemisphere: sample.v1Hemisphere,
    radiationBranch: sample.radiationBranch,
    calcarineBank: sample.calcarineBank,
    summary: `${eyeText} · ${sample.quadrantLabel} field → ${sample.retinalVertical} retina → ${sample.opticTract} optic tract & LGN → ${branchText} → ${sample.v1Hemisphere} V1 ${bankText}.`,
  });
}
