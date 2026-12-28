import { LESSON_SCHEMA_VERSION } from '../lesson/schema-definitions.js';
import { SCENE_SNAPSHOT_VERSION } from '../lesson/scene-state.js';

export function buildLlmLessonPrompt(packText) {
  if (typeof packText !== 'string' || packText.trim().length === 0) {
    throw new TypeError('packText must be a non-empty string.');
  }
  const normalizedPack = packText.replaceAll('\r\n', '\n').replaceAll('\r', '\n').trimEnd();
  const preamble = [
    `You are authoring an interactive 3D lesson for Brain Atlas using the Schema v${LESSON_SCHEMA_VERSION} reference pack below.`,
    '',
    'First, ask me for my topic, audience, and learning goals if I have not already stated them — or write the lesson right away if I have.',
    '',
    'Requirements:',
    `- Output one self-contained Markdown file targeting Schema v${LESSON_SCHEMA_VERSION} (Snapshot v${SCENE_SNAPSHOT_VERSION}) with \`status: draft\` inside a single fenced \`\`\`markdown block.`,
    '- Teach neuroscience in lesson prose, captions, and `check` answers; leave atlas provenance, dataset gaps, streamline counts, filter mechanics, and model assumptions to **Model & sources** (no raw fidelity IDs, filter operators, streamline counts, or atlas-gap excuses in main prose).',
    '- Unpack specialist terms and abbreviations on first use (or link via `glossary.use` / `glossary.terms`), establish segregated baseline anatomy before integration, and keep entry/closing hero scenes uncluttered.',
    '- Use optional `entityNotes: [{ entity, note }]` on frontmatter or `atlas-scene` to add concise "In this lesson" context at the top of anatomy pop-up cards.',
    '- Tag anatomical mentions in intro, scenes, and callouts with `[[entity:region.fg4|FG4]]` or `[[entity:region.fg4:R]]` (skipped in code blocks; hover/focus/tap reveals a transient 3D highlight and label pill). Set optional `autoLabelProse: true | false` on frontmatter or `atlas-scene` for up to 4 viewport-aware `priority: 1` pills inside the collision cap.',
    '- Storyboard dense scenes with `atlas-cue` `trigger: scroll | click | both` (default `both`), `group: <stableId>` (segmented cue controls), and `steps: [{ id, label, ...delta }]` (2..8 ordered steps inheriting the parent cue\'s merged directive).',
    '- Configure interactive `cascade` playback with optional `mode: loop | once | manual` and `trigger: auto | scroll | click` (steady stage scrubber plus Play/Pause/Prev/Next controls, `.is-cascade-active` active-stage pill highlight, and no "cycle reset" flash). Active `cascade` drives an illustrative continuous traveling-dot wavefront under `fidelity.chronometric-cascade`; `layer.swm` stays strictly in-place zero-mean, and Atlas / non-cascade association impulses stay 50/50.',
    `- Express graded bilateral asymmetry (\`R > L\` or \`L > R\`) with \`selection.secondary: [...]\` alongside primary \`selection.emphasized: [...]\` on visible bilateral hemispheres (disjoint from primary selection (selected/emphasized) per effective hemisphere, \`:L\`/\`:R\` on \`bilateral\` entities only; stored outside canonical snapshot v${SCENE_SNAPSHOT_VERSION} along with prose refs, \`autoLabelProse\`, cue storyboards, and cascade \`mode\`/\`trigger\`).`,
    '- Custom `fibreFilter` accepts all 157 Jülich-Brain v3.0.3 MPM regions (45 default + 112 optional) plus `endpoint.unknown` and `endpoint.ambiguous`. Use dual-tier `display: isolate | highlight` (`contextOpacity`: `0..0.5`, default `0.14`) to keep non-matching fibres dimmed in context, and optional compound/per-tract `combine: or | and` with `rules: [{ target, mode, setA, setB }]` (`target`: `null`, `layer.swm`, or `tract.*`, with `preset: null` and top-level `mode: all` when `rules` is non-empty).',
    '- Use ONLY entity IDs, camera preset IDs, anterior subparts, `fibreFilter` presets/selectors, fidelity IDs, and glossary IDs listed in the pack below.',
    '- Use optional `labels: [{ target, text?, anchorMni: [x, y, z] }]` (`[-250, 250]` mm) for exact MNI label pins (e.g., separating upper vs. lower calcarine banks on `region.v1:L`/`R`). Add optional `surfacePatches: [{ id, target, centerMni, radiusMm, normalAxis?, normalMinDot?, color?, intensity? }]` (max 8 per scene/cue/step, max 4 per `(region.*, hemi)`; `target`: `layer.cortex` without `:L`/`:R` [hidden when cortex is excluded, snap gate `max(24, 1.6*r)` mm] or `region.*[:L/R]`; `centerMni` in `[-250, 250]`; `radiusMm: 2..40`; optional unit-normalized `normalAxis` + `normalMinDot` `-1..1` [default `0.15`] facing-direction filter; `intensity: 0.1..1` [default `0.85`]) and `streamlineHighlights: [{ id, target, centerMni, radiusMm, color?, kind? }]` (max 6 per scene/cue/step; `target`: `pathway.optic-radiation` without `:L`/`:R` [mirrored R OR exception] or `tract.*[:L/R]`; `centerMni` in `[-250, 250]`; `radiusMm: 4..50`; `kind: highlight | disconnection`). `locus`/`lesion` markers default to in-place halos, 3D rings, and pinpoints; optional `surface: true` projects a soft-edged cortical patch (~1.68× nominal radius) when `layer.cortex` is visible and within `max(20, 1.5*r)` mm. All overlay metadata lives in frozen `visualOverlays` outside canonical snapshot v' + SCENE_SNAPSHOT_VERSION + '.',
    '- Declare every scene\'s complete `show` list and complete `fidelity` list (including `fidelity.lesson-annotations` when `markers`, `surfacePatches`, `streamlineHighlights`, or `labels[].anchorMni` is non-empty, `fidelity.chronometric-cascade` when `cascade` is non-null, and `fidelity.lesson-demos` when any `atlas-demo` appears in the scene).',
    '- Embed interactive 2D figures with any of the 9 CSP-safe `atlas-demo` kinds (pure zero-DOM `src/ui/demos/` models): `receptive-field`, `visual-field-lesion`, `image-flip`, `composite-face`, `methods-explorer`, `cortical-column`, `eye-optics-8ch`, `retinotopic-v1-warp`, and `gabor-filter` (all share `kind`, `title`, `caption`, optional `prompt`, and support Expand/Zoom 2× in the lightbox).',
    '- Preserve honesty rules: distinguish atlas-derived geometry, mirrored right optic radiation, modeled 50/50 association-tract polarity, undirected zero-mean short-range contours, and schematic anterior optics/eye/chiasm markers.',
    '- Do not use raw HTML or YAML anchors/aliases, and quote any YAML string containing ": ".',
    '- If you are running inside a Brain Atlas repository checkout, validate offline with `npm run validate:lesson -- <lesson.md>` and follow `CONTRIBUTING.md` and `skills/extend-lesson.md` before proposing repository changes.',
    '',
    '---',
    '',
    '',
  ].join('\n');

  return `${preamble}${normalizedPack}\n`;
}
