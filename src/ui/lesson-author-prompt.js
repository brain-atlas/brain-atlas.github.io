import { LESSON_SCHEMA_VERSION } from '../lesson/index.js';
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
    '- Use ONLY entity IDs, camera preset IDs, anterior subparts, `fibreFilter` presets/selectors, fidelity IDs, and glossary IDs listed in the pack below.',
    '- Declare every scene\'s complete `show` list and complete `fidelity` list (including `fidelity.lesson-annotations` when `markers` is non-empty, `fidelity.chronometric-cascade` when `cascade` is non-null, and `fidelity.lesson-demos` when any `atlas-demo` appears in the scene).',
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
